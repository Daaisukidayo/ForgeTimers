import { CompiledFunction, Context, ErrorType, IExtendedCompiledFunctionField } from "@tryforge/forgescript"
import { ForgeTimers } from "../structures/ForgeTimers"
import { Timer, TimerKind, type ITimerStartOptions } from "../structures/Timer"
import { snapshotRunner } from "./snapshotRunner"
import { snapshotVars } from "../structures/PersistedVars"
import { setLongInterval, setLongTimeout } from "./longTimers"

/**
 * Returns a scheduling error or null if the timer can be scheduled.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code Code field with raw text available since ForgeScript 2.7.0.
 */
export function schedulingError(
    fn: Pick<CompiledFunction, "error">,
    ctx: Context,
    code: IExtendedCompiledFunctionField
) {
    if (typeof code.rawValue === "string") return null
    return fn.error(ErrorType.UnsupportedExtensionVersion, ForgeTimers.of(ctx.client).name, ctx.client.version)
}

/**
 * Checks that the timer name fits the storage key for its kind.
 */
export function nameFits(kind: TimerKind) {
    return (name: string) => name.length <= Timer.maxNameLength(kind)
}

/**
 * Captures the scheduling context shared by all timer kinds.
 * @param ctx Context of the scheduling call.
 */
export function originOf(ctx: Context) {
    return {
        path: ctx.cmd?.data.path ?? null,
        commandName: ctx.cmd?.data.name ?? null,
        guildID: ctx.guild?.id ?? null,
        channelID: ctx.channel?.id ?? null,
        authorID: ctx.user?.id ?? null,
        messageID: ctx.message?.id ?? null,
        args: ctx.args.length ? [...ctx.args] : undefined,
    }
}

export async function scheduleTimer(
    ctx: Context,
    fn: CompiledFunction,
    code: IExtendedCompiledFunctionField,
    options: ITimerStartOptions
) {
    const { runtime, run, carries } = snapshotRunner(ctx, (tick) =>
        fn["resolveCode"](tick, tick.trackErrors(code)).catch(ctx.noop)
    )
    // A cron is saved even if its name is blank
    const saved = !!options.name || options.kind === TimerKind.cron
    const vars = saved ? snapshotVars(runtime, fn.fn.name) : undefined
    if (vars && ctx.interaction) vars.interaction = { id: ctx.interaction.id, token: ctx.interaction.token }

    const timer = new Timer({
        ...originOf(ctx),
        ...options,
        code: code.rawValue!,
        vars,
    })

    if (saved || options.data) carries(timer)
    if (saved) await ctx.client.timers.start(timer, run, "stored")
    else if (options.kind === TimerKind.interval)
        setLongInterval(options.duration, () => {
            timer.advance()
            return run()
        })
    else setLongTimeout(options.duration, run)
}
