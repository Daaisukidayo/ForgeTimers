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
    /** Checks shard ownership. Shard 0 handles timers without a guild. */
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
    /** Applies per-timer overrides to the configuration for this kind. */
    private resolveTimerOptions;
    private getCronError;
    /** Discards expired timeouts, queues overdue runs and schedules future runs. */
    private restoreTimeout;
    /**
     * Runs an overdue timeout and marks its record right before the code starts.
     * Code that stops the process would otherwise run again at every startup.
     */
    private runLastTime;
    /**
     * Skips expired ticks, replays missed ticks up to the limit and schedules the next run.
     * @returns Always true because missed ticks do not invalidate a recurring timer.
     */
    private restoreRepeatingTimer;
    /** Schedules the next run while the claim holds, even if saving it fails. */
    private saveAndSchedule;
    /**
     * Replays missed ticks up to the limit or until the target becomes unavailable, the claim expires
     * or another manager deletes or replaces the record. Saves the next deadline before each run.
     */
    private replayMissedTicks;
}
//# sourceMappingURL=TimerRestorer.d.ts.map