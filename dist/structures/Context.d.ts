import { Context as BaseContext, CompiledFunction, IRunnable, Return } from "@tryforge/forgescript";
import { GuildMember, User } from "discord.js";
import { Timer } from "./Timer";
import { ITimerEventData } from "../types";
declare module "@tryforge/forgescript" {
    interface IStates {
        timer: Timer;
    }
}
export interface ITimerRunnable extends IRunnable {
    /** Who scheduled it, refetched on restore. Wins over the target's own author */
    author?: User | null;
    /**
     * The same user as a guild member, when the timer has a guild.
     */
    authorMember?: GuildMember | null;
    /**
     * Timer this run is about, for `$timerData`.
     */
    timer?: Timer | null;
    /**
     * Event extras, for `$eventData`.
     */
    event?: ITimerEventData | null;
}
/**
 * Runner for a timer scheduled live. Every tick gets fresh copies of the snapshot vars.
 * @param ctx Context the timer was scheduled from.
 * @param resolve What to run, given the tick's context. Code goes through its `watch`, or no error is seen.
 * @returns Runtime the snapshot came from, the runner, and `carries` to hand it its timer.
 * The runner resolves to the error the tick stopped on, if it stopped on one.
 */
export declare function snapshotRunner(ctx: BaseContext, resolve: (tick: TimerContext) => Promise<Return | void>): {
    runtime: IRunnable;
    run: () => Promise<string | undefined>;
    carries: (timer: Timer) => undefined;
};
export declare class TimerContext extends BaseContext {
    readonly runtime: ITimerRunnable;
    /** Shared with every clone, a custom function runs on one. */
    private failed;
    constructor(runtime: ITimerRunnable);
    /**
     * The error the watched code stopped on, for `timerError`.
     */
    get failure(): string | undefined;
    /**
     * The same code, noting the error it stops on. Forgescript logs a throw without telling the context.
     * @param code Code about to run on this context.
     */
    watch<T extends {
        functions: CompiledFunction[];
    }>(code: T): T;
    get user(): User | null;
    get member(): GuildMember | null;
    cloneEmpty(): TimerContext;
    clone(props?: Partial<IRunnable>, syncVars?: boolean): BaseContext;
    get timer(): Timer | null;
    get event(): ITimerEventData | null;
}
//# sourceMappingURL=Context.d.ts.map