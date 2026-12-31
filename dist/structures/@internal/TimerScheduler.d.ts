import type { ForgeClient } from "@tryforge/forgescript";
import type { ForgeTimers } from "../ForgeTimers";
import { Timer, TimerKind } from "../Timer";
import type { Runner, IRunOutcome } from "./TimerRunner";
import { TimerEvent, type ITimerEventData } from "../../types";
/** A timer callback with the timer object that its code reads. */
export interface ITimerRun {
    timer: Timer;
    run: Runner;
}
export declare class TimerScheduler {
    private readonly client;
    private readonly timers;
    private changedDuringRestore?;
    constructor(client: ForgeClient, timers: ForgeTimers);
    /**
     * Timers that run in memory because storage failed, with hashes of the records they may have saved anyway.
     * A timeout that starts itself again adds to the same set. Any other record belongs to another timer.
     * `null` if a stored timeout started this chain. Its record is no longer needed, so completion deletes any record.
     */
    private readonly memoryOnly;
    /** Timers whose record can be missing or wrong after a failed write. Their next tick saves the whole timer. */
    private readonly unsaved;
    /** Longest wait in ms for a record that `isStored` reads. */
    private readonly readTimeout;
    private revision;
    /** Whether `standDown` was called. Stored timers then stay inactive until the next startup. */
    stoodDown: boolean;
    /** Current claim on each timer name. `executing` marks a running timeout and does not pass to its replacement. */
    private readonly activeClaims;
    /** Callbacks of scheduled and paused timers. They keep interaction data that a record does not restore. */
    private readonly runs;
    /** Most recent queued write for each timer. */
    private readonly writes;
    get revisionId(): number;
    get activeClaimCount(): number;
    isExecuting(timer: Timer): boolean;
    get isRestoring(): boolean;
    canRestoreTimer(timer: Timer): boolean;
    runRestore(scan: () => Promise<void>): Promise<void>;
    /**
     * Cancels the local schedule. Use `stop` to delete the stored timer as well.
     * @returns Whether the timer had a handle or an active claim.
     */
    clear(kind: TimerKind, name: string): boolean;
    /**
     * Serializes writes for each timer in request order.
     * This prevents a delayed tick from overwriting a pause.
     * @param write Operation to run after previous writes complete.
     */
    queueWrite<T>(kind: TimerKind, name: string, write: () => Promise<T>): Promise<T>;
    /**
     * Pending writes to await before reading the stored timer.
     */
    waitForPendingWrites(kind: TimerKind, name: string): Promise<void>;
    /**
     * Queues persistence and scheduling together. A new timer can run in memory if the write fails.
     * @param timer Timer to write.
     * @param run Timer callback, or null when the calling shard will arm the replacement.
     * @param deadline Shard request deadline in Unix milliseconds.
     * @param claim Expected owner of a cross-shard replacement.
     * @param activate Arms the callback on the calling shard while local ticks wait for this write.
     */
    saveAndScheduleTimer(timer: Timer, run: Runner | null, deadline?: number, claim?: string, activate?: () => Promise<boolean>): Promise<boolean | undefined>;
    /** Makes the active timer save its whole record at the next tick after a change that may have been saved. */
    markUnsaved({ kind, name }: Timer): void;
    /** Restores the record from before a start. */
    private undoStart;
    /** Checks for a schedule that a start replaces. A timeout that is already running has none left. */
    hasSchedule(timer: Timer): boolean;
    /** Marks a timer that could not be saved. It can replace a timeout that is still running its code. */
    private keepInMemory;
    private readBeforeStart;
    /** Whether another manager can run shards of this bot and change its timers in storage. */
    private get sharded();
    /** Whether a record with another creation time belongs to a timer that another manager started. */
    private hasOwnRecord;
    /** Checks that another manager has not deleted or replaced a sharded timer. A failed read counts as stored. */
    isStored(timer: Timer): Promise<boolean>;
    /**
     * Skips the tick update if another operation has replaced the timer.
     * Cancels a sharded timer if another manager has deleted or replaced its record.
     * @param timer Timer to write.
     * @param owns Claim check evaluated when the queued write starts.
     */
    saveClaimedTimer(timer: Timer, owns: () => boolean): Promise<void>;
    /**
     * Queues deletion of a timer that is not restored when storage is available.
     * @param timer Timer to delete.
     * @returns Whether the record was deleted. False if a new timer has taken the name.
     */
    deleteStoredTimer(timer: Timer): Promise<boolean>;
    private deleteRecord;
    /**
     * Runs a timeout once. Blocks pause and reschedule requests during execution to prevent duplicate runs.
     * @param timer Timeout that fires.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    runTimeout(timer: Timer, run: Runner, owns: () => boolean): Promise<undefined>;
    /**
     * Emits the event if it has listeners. Logs errors from synchronous listeners without rethrowing them.
     * @param name Event to emit.
     * @param timer For `$timerData` and `$newTimer`.
     * @param event Extras for `$eventData`.
     * @param previous For `$oldTimer`.
     */
    emitEvent(name: TimerEvent, timer: Timer, event?: ITimerEventData, previous?: Timer): void;
    /**
     * Reports the error that stopped execution through `timerError`.
     * @param timer Timer whose code ran.
     * @param outcome Execution result.
     */
    emitTimerError(timer: Timer, { failure }: IRunOutcome): void;
    /**
     * Creates an event snapshot independent of subsequent timer updates.
     * @param timer Timer to copy.
     */
    createSnapshot(timer: Timer): Timer;
    /**
     * Emits `timerCancel` with the stored timer or its identity if only a local schedule existed.
     * @param wasLive Whether to report a local timer even if its record is missing.
     * @param stored Previously stored timer.
     */
    emitTimerCancel(kind: TimerKind, name: string, wasLive: boolean, stored: Timer | null | void): void;
    /**
     * Checks for listeners before reading or copying event data.
     * @param name Event to check.
     */
    hasEventListeners(name: TimerEvent): boolean;
    /**
     * Reserves the timer name during restoration before scheduling the next run.
     * Releases the claim even if restoration fails.
     * @param task Operation that receives the claim check.
     */
    reserveReplay(timer: Timer, task: (owns: () => boolean) => Promise<void>): () => Promise<void>;
    getClaim(kind: TimerKind, name: string): string | undefined;
    getActive(kind: TimerKind, name: string): Timer | undefined;
    /** Returns the creation time of the active timer, which identifies it after its claim changes. */
    createdAt(kind: TimerKind, name: string): number | undefined;
    /**
     * Returns the active timer if it has no stored record. A record under its name belongs to an earlier timer.
     */
    getMemoryOnly(kind: TimerKind, name: string): Timer | undefined;
    /**
     * Claims the timer name and returns a check that expires when the claim changes.
     */
    private acquireClaim;
    /**
     * Invalidates callbacks that still hold the current claim for this timer.
     */
    private releaseClaim;
    /** Returns the callback of a scheduled or paused timer unless the record belongs to another timer. */
    getRun({ id, timestamp }: Timer): ITimerRun | undefined;
    /**
     * Applies a saved change to the schedule. A paused timer keeps only its callback.
     * @param timer Changed timer.
     * @param current Callback to keep, if any.
     */
    updateSchedule(timer: Timer, current?: ITimerRun): void;
    /**
     * Returns the client's handle map for this timer kind. ForgeTimers initializes the cron map.
     */
    mapOf(kind: TimerKind): Map<string, NodeJS.Timeout> | undefined;
    /**
     * Checks for a local handle or claim without querying storage.
     */
    isLive(kind: TimerKind, name: string): boolean;
    /**
     * Cancels local schedules and preserves stored timers for the next startup.
     */
    standDown(): void;
    cancelLocalTimers(read: (kind: TimerKind, name: string) => Promise<Timer | null | void>): Promise<number>;
    /**
     * Tracks the current timeout chunk so `clear` can cancel it.
     * Logs callback errors without changing the schedule.
     * @param delay Wait in ms.
     * @param fn Tick body.
     */
    private armTimeout;
    /**
     * Claims the name and schedules by kind.
     * @param timer Timer to arm.
     * @param run Timer callback.
     */
    scheduleTimer(timer: Timer, run: Runner): void;
    /**
     * Schedules a timeout while its claim is valid. A skipped execution keeps the stored record.
     * @param timer Timeout to schedule.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    private scheduleTimeout;
    /**
     * Saves the next deadline and reschedules before execution. Stops if the claim expires during the write.
     * @param timer Interval or cron to schedule.
     * @param run Callback for each tick.
     * @param owns Checks whether the claim is still valid.
     */
    private scheduleRepeatingTimer;
    /**
     * Warns and skips unknown timer kinds from newer schemas.
     * @param kind Unsupported timer kind.
     */
    warnInvalidTimerKind(kind: never, name: string): void;
}
//# sourceMappingURL=TimerScheduler.d.ts.map