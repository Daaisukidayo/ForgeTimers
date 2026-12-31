"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerRunner = void 0;
const forgescript_1 = require("@tryforge/forgescript");
const discord_js_1 = require("discord.js");
const copyVars_1 = require("../../utils/copyVars");
const Context_1 = require("../Context");
const PersistedVars_1 = require("../PersistedVars");
const Logger_1 = require("./Logger");
function isGone(err) {
    return err instanceof discord_js_1.DiscordAPIError && err.status === 404;
}
/** Checks for network errors, rate limits and server errors. Other answers, such as a missing permission, are final. */
function isTemporary(err) {
    return !(err instanceof discord_js_1.DiscordAPIError) || err.status === 429 || err.status >= 500;
}
function reasonOf(err) {
    return err instanceof Error ? err.message : String(err);
}
class TimerRunner {
    client;
    constructor(client) {
        this.client = client;
    }
    /**
     * Compiles the code now and fetches the Discord target on the first run.
     * @param timer Timer to build a runner for.
     */
    createRunner(timer) {
        let compiled;
        try {
            compiled = forgescript_1.Compiler.compile(timer.code, timer.path);
        }
        catch (err) {
            Logger_1.Logger.untagged(err);
            return { ok: false, gone: true, reason: "its code no longer compiles" };
        }
        const version = timer.version ?? 0;
        let keywords, environment;
        try {
            keywords = (0, PersistedVars_1.restoreVars)(timer.vars?.keywords, version);
            environment = (0, PersistedVars_1.restoreVars)(timer.vars?.environment, version);
        }
        catch (error) {
            return { ok: false, gone: false, reason: reasonOf(error) };
        }
        let resolved = null;
        let command = null;
        let localFunctions;
        let blocked = false;
        const run = async (owns, prepare) => {
            if (!resolved?.complete) {
                const attempt = await this.resolveExecutionContext(timer);
                if (!attempt.ok) {
                    Logger_1.Logger.warn(`Could not run ${timer.kind} "${timer.name}" yet: ${attempt.reason}`);
                    return { ran: false };
                }
                resolved = attempt.resolved;
                // The command path remains fixed for the lifetime of the runner
                command = this.getCommand(timer);
            }
            await prepare?.();
            if (owns && !owns())
                return { ran: false };
            localFunctions ??= (0, PersistedVars_1.rehydrateLocalFunctions)(timer.vars?.localFunctions, timer.path, `${timer.kind} "${timer.name}"`);
            const ctx = new Context_1.TimerContext({
                client: this.client,
                command,
                data: compiled,
                obj: resolved.obj,
                doNotSend: true,
                redirectErrorsToConsole: true,
                keywords: (0, copyVars_1.copyVars)(keywords),
                environment: (0, copyVars_1.copyVars)(environment),
                localFunctions: (0, copyVars_1.copyVars)(localFunctions),
                args: timer.args?.slice() ?? [],
                target: resolved.obj,
                author: resolved.author,
                authorMember: resolved.authorMember,
                timer,
            });
            ctx.runtime.data = ctx.trackErrors(compiled);
            const content = await forgescript_1.Interpreter.run(ctx).catch(ctx.noop);
            if (content !== null)
                return { ran: true };
            // ForgeScript checks the command before it starts the code
            if (ctx.executionTimestamp === undefined) {
                const reason = "ForgeScript blocked its command (check guildOnly, allowBots and restrictions)";
                if (!blocked)
                    Logger_1.Logger.warn(`Could not run ${timer.kind} "${timer.name}" yet: ${reason}`);
                blocked = true;
                return { ran: false };
            }
            // A null result indicates that execution stopped
            return { ran: true, failure: ctx.executionError };
        };
        return { ok: true, run };
    }
    /**
     * Looks up the command by path and name, then by path, then by name. Returns null if nothing matches.
     * @param timer Timer to look up.
     */
    getCommand(timer) {
        if (!timer.path && !timer.commandName)
            return null;
        const commands = this.client.commands?.toArray() ?? [];
        // One file can export several commands
        const inFile = commands.filter((command) => timer.path && command.data.path === timer.path);
        return (inFile.find((command) => (command.data.name ?? null) === (timer.commandName ?? null)) ??
            inFile[0] ??
            commands.find((command) => timer.commandName && command.data.name === timer.commandName) ??
            null);
    }
    /**
     * Resolves the target, the scheduling user and their guild member. Reuses the target's author when possible.
     * @param timer Timer about to run.
     */
    async resolveExecutionContext(timer) {
        let complete = true;
        const optional = (request) => request.catch((err) => {
            if (isTemporary(err))
                complete = false;
            return null;
        });
        const guild = timer.guildID ? this.client.guilds.cache.get(timer.guildID) : undefined;
        const target = await this.resolveTarget(timer, guild, optional);
        if (!target.ok)
            return target;
        const obj = target.obj;
        const owner = obj;
        const targetAuthor = owner.author ?? owner.user;
        let author = null;
        let authorMember = null;
        if (timer.authorID) {
            // A fetched message has no member after a restart. Fetching the member first also caches the user
            authorMember = guild ? await optional(guild.members.fetch(timer.authorID)) : null;
            author =
                targetAuthor?.id === timer.authorID
                    ? targetAuthor
                    : await optional(this.client.users.fetch(timer.authorID));
        }
        const resolved = { obj, author, authorMember, complete };
        if (timer.vars?.interaction)
            resolved.obj = this.rebuildInteraction(timer, timer.vars.interaction, resolved);
        return { ok: true, resolved };
    }
    /**
     * Rebuilds the interaction that scheduled a timer. ForgeScript would send its private replies to a channel target
     * as public messages. It can only send, edit and delete replies because the record has no options or custom ID.
     * @param timer Timer about to run.
     * @param stored ID and token of the interaction.
     * @param resolved Target and user found for the timer.
     */
    rebuildInteraction(timer, { id, token }, { obj, author, authorMember }) {
        const applicationId = this.client.application.id;
        // $interactionRawData returns all enumerable fields
        const interaction = Object.create(discord_js_1.CommandInteraction.prototype, {
            client: { value: this.client },
            token: { value: token },
        });
        return Object.assign(interaction, {
            id,
            applicationId,
            type: discord_js_1.InteractionType.ApplicationCommand,
            channelId: timer.channelID,
            guildId: timer.guildID,
            user: author,
            member: authorMember,
            message: obj instanceof discord_js_1.Message ? obj : null,
            entitlements: new discord_js_1.Collection(),
            webhook: new discord_js_1.InteractionWebhook(this.client, applicationId, token),
            // Without a reply, Discord would have invalidated the token after three seconds
            replied: true,
        });
    }
    /**
     * Resolves the original message, its channel or the guild, in this order. Without any of them the target is empty.
     * @param timer Timer to rebuild the target for.
     * @param guild Guild where the timer was scheduled, if available.
     * @param optional Wrapper for requests that may fail without stopping the run.
     */
    async resolveTarget(timer, guild, optional) {
        // Events such as guildMemberAdd have a guild but no channel
        if (!timer.channelID)
            return { ok: true, obj: guild ?? {} };
        let channel;
        try {
            channel = await this.client.channels.fetch(timer.channelID);
        }
        catch (err) {
            if (!isGone(err)) {
                return {
                    ok: false,
                    gone: false,
                    reason: `channel ${timer.channelID} could not be fetched: ${reasonOf(err)}`,
                };
            }
            channel = null;
        }
        if (!channel) {
            Logger_1.Logger.warn(`${timer.kind} "${timer.name}" runs without its channel: ${timer.channelID} is gone`);
            return { ok: true, obj: guild ?? {} };
        }
        if (timer.messageID && "messages" in channel) {
            const message = await optional(channel.messages.fetch(timer.messageID));
            if (message)
                return { ok: true, obj: message };
        }
        return { ok: true, obj: channel };
    }
}
exports.TimerRunner = TimerRunner;
//# sourceMappingURL=TimerRunner.js.map