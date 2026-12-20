import { CompiledFunction, Context, IExtendedCompiledFunctionField } from "@tryforge/forgescript";
import { TimerKind } from "../structures";
/**
 * The error a scheduling call fails with, null when it can go ahead.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code The code field. Only forgescript 2.7.0 and newer keep its raw text.
 */
export declare function schedulingError(fn: Pick<CompiledFunction, "error">, ctx: Context, code: IExtendedCompiledFunctionField): import("@tryforge/forgescript").Return<import("@tryforge/forgescript").ReturnType.Error> | null;
/**
 * Arg check that a name fits the key column of its kind.
 * @param kind Kind the name goes under.
 */
export declare function nameFits(kind: TimerKind): (name: string) => boolean;
/**
 * Where a timer was scheduled from. The same fields for every kind.
 * @param ctx Context of the scheduling call.
 */
export declare function originOf(ctx: Context): {
    path: string | null;
    commandName: string | null;
    guildID: string | null;
    channelID: string | null;
    authorID: string | null;
    messageID: string | null;
    args: string[] | undefined;
};
//# sourceMappingURL=scheduling.d.ts.map