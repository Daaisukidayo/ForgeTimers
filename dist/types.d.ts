import type { Timer } from "./structures/Timer";
import type { TimerStorage } from "./structures/Database";
export interface IForgeTimersOptions {
    timeoutConfig?: ITimeoutConfig;
    intervalConfig?: IIntervalConfig;
    cronConfig?: ICronConfig;
    /**
     * Deletes timers for guilds unavailable to this process at startup. Disabled by default.
     * Use only without sharding. A guild may be temporarily unavailable or assigned to another shard.
     */
    pruneUnknownGuilds?: boolean;
    /**
     * Storage backend, either `"forgedb"` (default) or `"quorieldb"`.
     */
    storage?: TimerStorage;
    /**
     * Moves stored timers from this backend into {@link storage} on each startup while configured.
     * If the source extension is missing, startup skips migration and uses the destination.
     * A different timer with the same kind and name blocks migration. If copying fails, the new copies are removed.
     */
    migrateFrom?: TimerStorage;
    /**
     * Preserves source records during migration.
     * The destination records each copy, so later starts skip unchanged originals.
     * Migrating back is blocked while the source still holds them.
     */
    keepSource?: boolean;
    /**
     * Timer events to listen for.
     */
    events?: TimerEventName[];
}
export interface IBaseTimerConfig {
    /**
     * Whether persisted timers of this kind are re-armed on startup.
     * Defaults to `true`. Setting this to `false` discards stored timers of this kind on startup.
     */
    persist?: boolean;
    /**
     * Maximum delay in milliseconds allowed during restoration. Omit or set to zero or less for no limit.
     * Timeouts beyond this limit are discarded.
     * Intervals and crons skip the entire backlog. Intervals restart from now and crons resume at the next match.
     */
    maxOverdue?: number;
}
export type ITimeoutConfig = IBaseTimerConfig;
/** Cron and interval timers support the same replay limits. */
export type ICronConfig = IIntervalConfig;
export interface IIntervalConfig extends IBaseTimerConfig {
    /** Maximum missed ticks to replay at startup. Infinity replays all ticks. Zero (default) or less disables replay. */
    restoredTicksLimit?: number;
}
/**
 * Per-timer overrides for the options configured by kind.
 */
export type ITimerOverrides = IIntervalConfig;
export type IStoredOverrides = Omit<ITimerOverrides, "restoredTicksLimit" | "maxOverdue"> & {
    maxOverdue?: number | "Infinity";
    restoredTicksLimit?: number | "Infinity";
    /** @internal Deadline of an overdue timeout that has started its code. The next startup discards the record. */
    started?: number;
};
export declare enum TimerEvent {
    /** A timer was scheduled. */
    timerStart = "timerStart",
    /** A timeout, interval or cron executed its code. */
    timerFire = "timerFire",
    /** An error stopped execution. Read the message with `$eventData[errorMessage]`. */
    timerError = "timerError",
    /** A timer was canceled manually. */
    timerCancel = "timerCancel",
    /** A timer was paused with its remaining delay preserved. */
    timerPause = "timerPause",
    /** A paused timer resumed. */
    timerResume = "timerResume",
    /** A stored timer was restored at startup. Read its delay with `$eventData[overdueBy]`. */
    timerRestore = "timerRestore",
    /** A stored timer was discarded instead of running. Read the reason with `$eventData[dropReason]`. */
    timerDrop = "timerDrop",
    /**
     * Restoration completed. Read the counts with `$eventData[restored]` and `$eventData[dropped]`.
     * Requires successful storage setup and an initial read.
     */
    timersReady = "timersReady",
    /** Timer storage is ready for writes. */
    databaseConnect = "databaseConnect",
    /**
     * Storage setup or migration failed, so new timers run in memory for this boot.
     * Also emitted if stored timers cannot be read at startup. They stay inactive until the next restart.
     */
    databaseFail = "databaseFail"
}
export type TimerEventName = `${TimerEvent}`;
/**
 * Data passed to a timer event listener.
 */
export interface ITimerEventPayload {
    /**
     * Timer available through `$timerData`. Startup events have no associated timer.
     */
    timer?: Timer;
    /**
     * Timer snapshot before the change, available through `$oldTimer`.
     */
    previous?: Timer;
    /**
     * Additional event properties.
     */
    event?: ITimerEventData;
}
export type ITimerEvents = Record<TimerEventName, [payload: ITimerEventPayload]>;
/**
 * Additional properties available through `$eventData`.
 */
export interface ITimerEventData {
    /** Reason the timer was discarded instead of running. */
    dropReason?: string;
    /** Why storage setup, migration or the startup read failed. */
    failReason?: string;
    /** Error that stopped timer execution. */
    errorMessage?: string;
    /** Milliseconds past the deadline at restoration. */
    overdueBy?: number;
    /** Number of timers restored at startup. */
    restored?: number;
    /** Number of timers discarded at startup. */
    dropped?: number;
}
//# sourceMappingURL=types.d.ts.map