import { CompiledFunction, Context, ErrorType, IExtendedCompiledFunctionField } from "@tryforge/forgescript"
import { ForgeTimers } from ".."
import { Timer, TimerKind } from "../structures"

/**
 * The error a scheduling call fails with, null when it can go ahead.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code The code field. Only forgescript 2.7.0 and newer keep its raw text.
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
 * Arg check that a name fits the key column of its kind.
 * @param kind Kind the name goes under.
 */
export function nameFits(kind: TimerKind) {
    return (name: string) => name.length <= Timer.maxNameLength(kind)
}

/**
 * Where a timer was scheduled from. The same fields for every kind.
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
