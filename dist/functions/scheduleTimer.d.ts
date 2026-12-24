import { CompiledFunction, Context, IExtendedCompiledFunctionField } from "@tryforge/forgescript";
import { TimerKind, type ITimerStartOptions } from "../structures/Timer";
/**
 * Returns a scheduling error or null if the timer can be scheduled.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code Code field with raw text available since ForgeScript 2.7.0.
 */
export declare function schedulingError(fn: Pick<CompiledFunction, "error">, ctx: Context, code: IExtendedCompiledFunctionField): import("@tryforge/forgescript").Return<import("@tryforge/forgescript").ReturnType.Error> | null;
/**
 * Checks that the timer name fits the storage key for its kind.
 */
export declare function nameFits(kind: TimerKind): (name: string) => boolean;
/**
 * Captures the scheduling context shared by all timer kinds.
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
export declare function scheduleTimer(ctx: Context, fn: CompiledFunction, code: IExtendedCompiledFunctionField, options: ITimerStartOptions): Promise<void>;
//# sourceMappingURL=scheduleTimer.d.ts.map