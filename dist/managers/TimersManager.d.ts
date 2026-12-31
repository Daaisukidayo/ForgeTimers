import type { ForgeClient } from "@tryforge/forgescript";
import type { ForgeTimers } from "../structures/ForgeTimers";
import { Timer, TimerKind } from "../structures/Timer";
import { type ITimerFilter } from "../properties/timer";
export interface IStopResult {
    /** Whether the timer had a local handle or an active claim. */
    cleared: boolean;
    /** Whether a stored record was deleted. */
    forgotten: boolean;
}
/** Schedules named timers and routes controls to the shard that owns each timer. */
export declare class TimersManager {
    private readonly timers;
    private readonly scheduler;
    private readonly runner;
    private readonly coordinator;
    constructor(client: ForgeClient, timers?: ForgeTimers);
    /**
     * Schedules a timer, replacing any timer of the same kind and name. Saves it when storage is available.
     * @param timer Timer to start.
     * @param run Callback bound to the scheduling context. Returns the error that stopped execution, if any.
     * @param remote Cross-shard replacements run the callback on the calling shard by default.
     * Use `"stored"` to run the saved ForgeScript code on the current owner unless the calling shard hosts the guild.
     * @returns The supplied timer, even if a wipe or shutdown canceled the start.
     * @throws If the deadline is invalid, coordination fails or an existing timer cannot be replaced.
     */
    start(timer: Timer, run: () => Promise<string | void>, remote?: "callback" | "stored"): Promise<Timer>;
    private createLocalTimer;
    /** Cancels the local schedule and keeps the stored record. Use stop to delete it. */
    clear(kind: TimerKind, name: string): boolean;
    /** Returns the local handle map for a timer kind. */
    mapOf(kind: TimerKind): Map<string, NodeJS.Timeout> | undefined;
    /** Checks for a local handle or claim, including a pending restore. */
    isLive(kind: TimerKind, name: string): boolean;
    /**
     * Invalidates pending starts and clears local schedules for shutdown.
     * Stored records survive, but this process does not restore them anymore.
     */
    standDown(): void;
    /**
     * Reads and updates a timer in one queued operation.
     * Use Database directly inside `change` because `saveAndScheduleTimer` would wait for this operation to finish.
     * @param change Callback invoked only for a supported stored timer.
     * @returns The callback result or false if the timer could not be updated.
     */
    private updateTimer;
    /** Checks whether the record belongs to a timer that replaced the active one in another manager. */
    private isReplaced;
    /**
     * Saves a changed timer and updates its schedule.
     * @param timer Changed timer.
     * @param operation Operation name for the warning if the timer cannot run. Omit to skip this check for a pause.
     * @returns Whether the change was saved.
     */
    private saveTimerChanges;
    /** Checks for an active timer on any reachable shard. Returns false if routing fails. */
    isRunning(kind: TimerKind, name: string): Promise<boolean>;
    private replaceTimer;
    private handleRequest;
    /**
     * Cancels the timer and queues deletion after pending writes.
     * @returns Whether the timer was active and whether its record was deleted.
     */
    stop(kind: TimerKind, name: string): Promise<IStopResult>;
    /** @internal Rechecks the filters inside the write queue on the owning shard. */
    cancelMatchingTimer(kind: TimerKind, name: string, filters?: ITimerFilter[]): Promise<IStopResult>;
    private cancelTimer;
    /**
     * Changes the duration without modifying other options. Rejects crons and running timeouts, and invalid code if the
     * original callback is gone.
     * @param duration New delay or tick length, in ms.
     * @returns Whether the stored schedule changed.
     */
    reschedule(kind: TimerKind, name: string, duration: number): Promise<boolean>;
    private rescheduleTimer;
    /**
     * Shifts the next deadline by `delta` without changing the schedule. Overdue timers count from now.
     * Rejects running timeouts, negative adjustments to cron timers and invalid code if the original callback is gone.
     * @param delta Adjustment in whole milliseconds. Negative values advance the deadline.
     * @returns Whether the stored schedule changed.
     */
    extend(kind: TimerKind, name: string, delta: number): Promise<boolean>;
    private extendTimer;
    /**
     * Updates a stored cron expression after validating it to preserve the schedule on failure.
     * @param name Cron name.
     * @param expression New cron expression.
     * @param timezone New time zone or null to retain the current one.
     * @returns Whether the cron schedule changed.
     */
    rescheduleCron(name: string, expression: string, timezone?: string | null): Promise<boolean>;
    private rescheduleCronTimer;
    /**
     * Pauses a timer and preserves its remaining delay. A timeout already executing cannot be paused.
     * @returns Whether the timer was paused.
     */
    pause(kind: TimerKind, name: string): Promise<boolean>;
    private pauseTimer;
    /**
     * Resumes a paused timer. A cron keeps its deadline unless it has passed, then uses the next match.
     * @returns Whether the timer resumed.
     */
    resume(kind: TimerKind, name: string): Promise<boolean>;
    private resumeTimer;
    /**
     * Executes stored code once without changing the schedule, updating the record or emitting timer events.
     * @returns Whether the code ran.
     */
    execute(kind: TimerKind, name: string): Promise<boolean>;
    private executeTimer;
    /**
     * Returns the stored timer after pending writes complete, or null if there is none or storage is unavailable.
     * Logs a failed read and returns undefined.
     */
    private getStoredTimer;
    /**
     * Cancels named timers on reachable shards and attempts to clear storage.
     * @returns The number of active timers canceled.
     * @throws If storage is ready but deleting the stored timers fails.
     */
    wipe(): Promise<number>;
    /** @deprecated Use {@link cancelLocalTimers} to cancel local schedules and keep the stored records. */
    cancelAll(): Promise<number>;
    /**
     * Cancels local schedules without deleting records. Waits for pending writes before returning.
     * @returns The number of active timers canceled.
     */
    cancelLocalTimers(): Promise<number>;
    /**
     * Checks storage for a timer regardless of its local schedule.
     */
    exists(kind: TimerKind, name: string): Promise<boolean>;
    /**
     * Creates a runner or logs a warning and returns null if the timer cannot run.
     * Records from a newer version return null without a warning.
     * @param timer Timer to build a runner for.
     * @param operation Operation name for the warning.
     */
    private resolveRunner;
}
//# sourceMappingURL=TimersManager.d.ts.map