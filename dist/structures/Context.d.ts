import { Context, type CompiledFunction, type IRunnable, type Sendable } from "@tryforge/forgescript";
import type { GuildMember, User } from "discord.js";
import { errorState } from "./@internal/TimerErrorTracker";
import { Timer } from "./Timer";
import { ITimerEventData } from "../types";
declare module "@tryforge/forgescript" {
    interface IStates {
        timer: Timer;
    }
}
export interface ITimerRunnable extends IRunnable {
    /**
     * User who scheduled the timer or null if unknown. Replaces the target's own user while `obj` is still `target`.
     * Leave undefined to use the target's own user.
     */
    author?: User | null;
    /**
     * Guild member associated with the scheduling user or null if unavailable. Follows the same rules as `author`.
     */
    authorMember?: GuildMember | null;
    /**
     * Target that `author` and `authorMember` belong to. Defaults to `obj`.
     * Functions such as `$loadUserContext` and `$awaitComponent` replace `obj` with a target that has its own user.
     */
    target?: Sendable;
    /**
     * Current timer exposed through `$timerData`.
     */
    timer?: Timer | null;
    /**
     * Event properties exposed through `$eventData`.
     */
    event?: ITimerEventData | null;
}
export declare class TimerContext extends Context {
    readonly runtime: ITimerRunnable;
    /** Error state shared with cloned contexts used by custom functions. */
    private [errorState];
    constructor(runtime: ITimerRunnable);
    /**
     * The error that stopped execution, reported through `timerError`.
     */
    get executionError(): string | undefined;
    /**
     * Tracks execution errors that ForgeScript logs without forwarding to the context.
     * @param code Code about to run on this context.
     */
    trackErrors<T extends {
        functions: CompiledFunction[];
    }>(code: T): T;
    get user(): User | null;
    get member(): GuildMember | null;
    /** Creates a context that shares the current timer's error state. */
    cloneEmpty(): TimerContext;
    /** Tracks errors in replacement code when cloning the context. */
    clone(props?: Partial<IRunnable>, syncVars?: boolean): Context;
    /** Timer associated with the current execution, or null for events without a timer. */
    get timer(): Timer | null;
    /** Properties of the current event, or null when no event data was supplied. */
    get event(): ITimerEventData | null;
}
//# sourceMappingURL=Context.d.ts.map