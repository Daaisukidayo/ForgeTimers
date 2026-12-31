import type { ForgeClient } from "@tryforge/forgescript";
import type { ForgeTimers } from "../ForgeTimers";
import type { TimerScheduler } from "./TimerScheduler";
import { type TimerCoordinator } from "./TimerCoordinator";
import type { TimerRunner } from "./TimerRunner";
export declare class TimerRestorer {
    private readonly client;
    private readonly timers;
    private readonly runner;
    private readonly scheduler;
    private readonly coordinator;
    /** Resolves once the code of the last marked timeout has started. */
    private lastStart;
    constructor(client: ForgeClient, timers: ForgeTimers, runner: TimerRunner, scheduler: TimerScheduler, coordinator: TimerCoordinator);
    private discardTimer;
    restoreTimers(): Promise<void>;
    /**
     * Checks shard ownership. Shard 0 handles timers without a guild.
     * @param timer Timer to check.
     */
    private isLocalTimer;
    /**
     * Restores stored timers at startup and queues overdue runs until the scan completes or has to wait for a shard.
     */
    private loadStoredTimers;
    /**
     * Reads the stored timers. Retries failed reads because a locked file or a lost connection can recover.
     * @returns The timers or undefined if every read failed. The list is empty if a wipe or `standDown` came first.
     */
    private readStoredTimers;
    private getDropReason;
    /** Returns true for restored timers, false for deleted records and undefined for skipped records. */
    private restoreTimer;
    /**
     * Applies per-timer overrides to the configuration for this kind.
     * @param timer Timer to resolve for.
     */
    private resolveTimerOptions;
    /**
     * Returns the cron validation error or null for a valid schedule.
     * @param timer Cron to check.
     */
    private getCronError;
    /**
     * Discards expired timeouts, queues overdue runs and schedules future runs.
     * @param timer Timeout being restored.
     * @param timing Time past the deadline and applicable limits.
     * @param run Timeout callback.
     * @param dueNow Runs already due, started after the scan.
     * @returns Whether the timeout counts as restored for `timersReady`.
     */
    private restoreTimeout;
    /**
     * Runs an overdue timeout and marks its record right before the code starts.
     * Code that stops the process would otherwise run again at every startup.
     * @param timer Timeout that was due before startup.
     * @param run Timeout callback.
     * @param owns Checks whether the claim is still valid.
     */
    private runLastTime;
    /**
     * Skips expired ticks, replays missed ticks up to the limit and schedules the next run.
     * @param timer Interval or cron being restored.
     * @param timing Time past the deadline and applicable limits.
     * @param run Callback for each tick.
     * @param dueNow Replays already due, started after the scan.
     * @returns Always true because missed ticks do not invalidate a recurring timer.
     */
    private restoreRepeatingTimer;
    /** Schedules the next run while the claim holds, even if saving it fails. */
    private saveAndSchedule;
    /**
     * Replays missed ticks up to the limit or until the target becomes unavailable, the claim expires
     * or another manager deletes or replaces the record. Saves the next deadline before each run.
     * @param timer Interval or cron being restored.
     * @param missed Ticks missed while down.
     * @param limit Replay limit after applying per-timer overrides.
     * @param run Callback for each tick.
     * @param owns Checks whether the claim is still valid.
     */
    private replayMissedTicks;
}
//# sourceMappingURL=TimerRestorer.d.ts.map