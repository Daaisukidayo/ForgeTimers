import { Compiler, ForgeClient, Interpreter, Sendable } from "@tryforge/forgescript"
import {
    Collection,
    CommandInteraction,
    DiscordAPIError,
    Guild,
    GuildMember,
    InteractionType,
    InteractionWebhook,
    Message,
    User,
} from "discord.js"
import { copyVars } from "../../utils/copyVars"
import { TimerContext } from "../Context"
import { Timer } from "../Timer"
import { rehydrateLocalFunctions, restoreVars, type IPersistedInteraction } from "../PersistedVars"
import { Logger } from "./Logger"

interface IRestoreFailure {
    ok: false

    /** Whether compilation failed and the stored timer should be discarded. */
    gone: boolean
    reason: string
}

export interface IRunOutcome {
    /** False if target resolution failed, the timer lost its claim or ForgeScript blocked its command. */
    ran: boolean

    /** The error that stopped execution, if any. */
    failure?: string
}

/** Waits for `prepare`, then calls `owns` right before the code starts and skips the run if it returns false. */
export type Runner = (owns?: () => boolean, prepare?: () => Promise<void>) => Promise<IRunOutcome>

type IRunnerResult = { ok: true; run: Runner } | IRestoreFailure
type ITargetResult = { ok: true; obj: Sendable } | IRestoreFailure

interface IResolved {
    obj: Sendable
    author: User | null
    authorMember: GuildMember | null

    /** False if a request failed temporarily and the next run has to repeat it. */
    complete: boolean
}

type IResolveResult = { ok: true; resolved: IResolved } | IRestoreFailure

/** Resolves to null if the request fails. */
type Optional = <T>(request: Promise<T>) => Promise<T | null>

function isGone(err: unknown) {
    return err instanceof DiscordAPIError && err.status === 404
}

/** Checks for network errors, rate limits and server errors. Other answers, such as a missing permission, are final. */
function isTemporary(err: unknown) {
    return !(err instanceof DiscordAPIError) || err.status === 429 || err.status >= 500
}

function reasonOf(err: unknown) {
    return err instanceof Error ? err.message : String(err)
}

export class TimerRunner {
    public constructor(private readonly client: ForgeClient) {}

    /**
     * Compiles the code now and fetches the Discord target on the first run.
     * @param timer Timer to build a runner for.
     */
    public createRunner(timer: Timer): IRunnerResult {
        let compiled

        try {
            compiled = Compiler.compile(timer.code, timer.path)
        } catch (err) {
            Logger.untagged(err)
            return { ok: false, gone: true, reason: "its code no longer compiles" }
        }

        const version = timer.version ?? 0
        let keywords, environment
        try {
            keywords = restoreVars(timer.vars?.keywords, version)
            environment = restoreVars(timer.vars?.environment, version)
        } catch (error) {
            return { ok: false, gone: false, reason: reasonOf(error) }
        }

        let resolved: IResolved | null = null
        let command: ReturnType<TimerRunner["getCommand"]> = null
        let localFunctions: ReturnType<typeof rehydrateLocalFunctions> | undefined
        let blocked = false

        const run: Runner = async (owns, prepare) => {
            if (!resolved?.complete) {
                const attempt = await this.resolveExecutionContext(timer)

                if (!attempt.ok) {
                    Logger.warn(`Could not run ${timer.kind} "${timer.name}" yet: ${attempt.reason}`)
                    return { ran: false }
                }

                resolved = attempt.resolved

                // The command path remains fixed for the lifetime of the runner
                command = this.getCommand(timer)
            }

            await prepare?.()
            if (owns && !owns()) return { ran: false }

            localFunctions ??= rehydrateLocalFunctions(
                timer.vars?.localFunctions,
                timer.path,
                `${timer.kind} "${timer.name}"`
            )

            const ctx = new TimerContext({
                client: this.client,
                command,
                data: compiled,
                obj: resolved.obj,
                doNotSend: true,
                redirectErrorsToConsole: true,
                keywords: copyVars(keywords),
                environment: copyVars(environment),
                localFunctions: copyVars(localFunctions),
                args: timer.args?.slice() ?? [],
                target: resolved.obj,
                author: resolved.author,
                authorMember: resolved.authorMember,
                timer,
            })

            ctx.runtime.data = ctx.trackErrors(compiled)

            const content = await Interpreter.run(ctx).catch(ctx.noop)
            if (content !== null) return { ran: true }

            // ForgeScript checks the command before it starts the code
            if (ctx.executionTimestamp === undefined) {
                const reason = "ForgeScript blocked its command (check guildOnly, allowBots and restrictions)"
                if (!blocked) Logger.warn(`Could not run ${timer.kind} "${timer.name}" yet: ${reason}`)
                blocked = true
                return { ran: false }
            }

            // A null result indicates that execution stopped
            return { ran: true, failure: ctx.executionError }
        }

        return { ok: true, run }
    }

    /**
     * Looks up the command by path and name, then by path, then by name. Returns null if nothing matches.
     * @param timer Timer to look up.
     */
    private getCommand(timer: Timer) {
        if (!timer.path && !timer.commandName) return null

        const commands = this.client.commands?.toArray() ?? []
        // One file can export several commands
        const inFile = commands.filter((command) => timer.path && command.data.path === timer.path)
        return (
            inFile.find((command) => (command.data.name ?? null) === (timer.commandName ?? null)) ??
            inFile[0] ??
            commands.find((command) => timer.commandName && command.data.name === timer.commandName) ??
            null
        )
    }

    /**
     * Resolves the target, the scheduling user and their guild member. Reuses the target's author when possible.
     * @param timer Timer about to run.
     */
    private async resolveExecutionContext(timer: Timer): Promise<IResolveResult> {
        let complete = true
        const optional: Optional = (request) =>
            request.catch((err) => {
                if (isTemporary(err)) complete = false
                return null
            })

        const guild = timer.guildID ? this.client.guilds.cache.get(timer.guildID) : undefined
        const target = await this.resolveTarget(timer, guild, optional)
        if (!target.ok) return target

        const obj = target.obj
        const owner = obj as { author?: User | null; user?: User | null }
        const targetAuthor = owner.author ?? owner.user

        let author: User | null = null
        let authorMember: GuildMember | null = null
        if (timer.authorID) {
            // A fetched message has no member after a restart. Fetching the member first also caches the user
            authorMember = guild ? await optional(guild.members.fetch(timer.authorID)) : null
            author =
                targetAuthor?.id === timer.authorID
                    ? targetAuthor
                    : await optional(this.client.users.fetch(timer.authorID))
        }

        const resolved = { obj, author, authorMember, complete }
        if (timer.vars?.interaction) resolved.obj = this.rebuildInteraction(timer, timer.vars.interaction, resolved)
        return { ok: true, resolved }
    }

    /**
     * Rebuilds the interaction that scheduled a timer. ForgeScript would send its private replies to a channel target
     * as public messages. It can only send, edit and delete replies because the record has no options or custom ID.
     * @param timer Timer about to run.
     * @param stored ID and token of the interaction.
     * @param resolved Target and user found for the timer.
     */
    private rebuildInteraction(
        timer: Timer,
        { id, token }: IPersistedInteraction,
        { obj, author, authorMember }: IResolved
    ): Sendable {
        const applicationId = this.client.application.id
        // $interactionRawData returns all enumerable fields
        const interaction = Object.create(CommandInteraction.prototype, {
            client: { value: this.client },
            token: { value: token },
        })
        return Object.assign(interaction, {
            id,
            applicationId,
            type: InteractionType.ApplicationCommand,
            channelId: timer.channelID,
            guildId: timer.guildID,
            user: author,
            member: authorMember,
            message: obj instanceof Message ? obj : null,
            entitlements: new Collection(),
            webhook: new InteractionWebhook(this.client, applicationId, token),
            // Without a reply, Discord would have invalidated the token after three seconds
            replied: true,
        })
    }

    /**
     * Resolves the original message, its channel or the guild, in this order. Without any of them the target is empty.
     * @param timer Timer to rebuild the target for.
     * @param guild Guild where the timer was scheduled, if available.
     * @param optional Wrapper for requests that may fail without stopping the run.
     */
    private async resolveTarget(timer: Timer, guild: Guild | undefined, optional: Optional): Promise<ITargetResult> {
        // Events such as guildMemberAdd have a guild but no channel
        if (!timer.channelID) return { ok: true, obj: guild ?? {} }

        let channel
        try {
            channel = await this.client.channels.fetch(timer.channelID)
        } catch (err) {
            if (!isGone(err)) {
                return {
                    ok: false,
                    gone: false,
                    reason: `channel ${timer.channelID} could not be fetched: ${reasonOf(err)}`,
                }
            }

            channel = null
        }

        if (!channel) {
            Logger.warn(`${timer.kind} "${timer.name}" runs without its channel: ${timer.channelID} is gone`)
            return { ok: true, obj: guild ?? {} }
        }

        if (timer.messageID && "messages" in channel) {
            const message = await optional(channel.messages.fetch(timer.messageID))
            if (message) return { ok: true, obj: message as Sendable }
        }

        return { ok: true, obj: channel as Sendable }
    }
}
