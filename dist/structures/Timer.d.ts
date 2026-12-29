import { Snowflake } from "discord.js";
import { IPersistedVars } from "./PersistedVars";
import { IStoredOverrides } from "../types";
export declare enum TimerKind {
    timeout = "timeout",
    interval = "interval",
    cron = "cron"
}
/**
 * Timer kinds with a fixed delay or interval.
 */
export type GapKind = TimerKind.timeout | TimerKind.interval;
/**
 * Scheduling options shared by all timer kinds.
 */
export interface IBaseTimerOptions {
    /**
     * Timer name, unique within its kind.
     */
    name: string;
    /**
     * The ForgeScript code to run.
     */
    code?: string;
    path?: string | null;
    /**
     * Name of the command that scheduled the timer.
     */
    commandName?: string | null;
    guildID?: Snowflake | null;
    channelID?: Snowflake | null;
    authorID?: Snowflake | null;
    messageID?: Snowflake | null;
    /**
     * The command arguments present when the timer was scheduled.
     */
    args?: string[];
    /**
     * Options explicitly set when scheduling the timer.
     */
    config?: IStoredOverrides | null;
    /**
     * Custom data associated with the timer.
     */
    data?: string | null;
    vars?: IPersistedVars;
}
/**
 * A timeout that runs once after a specified delay.
 */
export interface ITimeoutStartOptions extends IBaseTimerOptions {
    kind: TimerKind.timeout;
    /**
     * Delay in milliseconds. Fractional milliseconds are truncated toward zero.
     */
    duration: number;
}
/**
 * A timer that runs every `duration` until it is cleared.
 */
export interface IIntervalStartOptions extends IBaseTimerOptions {
    kind: TimerKind.interval;
    /**
     * Time between ticks in milliseconds. Fractional milliseconds are truncated toward zero.
     */
    duration: number;
}
/**
 * A timer scheduled by a cron expression.
 */
export interface ICronStartOptions extends IBaseTimerOptions {
    kind: TimerKind.cron;
    /**
     * The cron expression that determines the schedule.
     */
    cron: string;
    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone?: string | null;
}
/**
 * Scheduling options for any timer kind.
 */
export type ITimerStartOptions = ITimeoutStartOptions | IIntervalStartOptions | ICronStartOptions;
/**
 * A persisted timer record.
 */
export interface ITimer extends IBaseTimerOptions {
    id: string;
    kind: TimerKind;
    code: string;
    timestamp: number;
    /**
     * Variable schema version used to store this timer.
     */
    version?: number | null;
    /**
     * Delay for timeouts, tick length for intervals, in ms. Always 0 for a cron.
     */
    duration: number;
    /**
     * The cron expression that determines the schedule.
     */
    cron?: string | null;
    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone?: string | null;
    /**
     * Next execution time as a Unix timestamp in milliseconds.
     */
    fireAt: number;
    /**
     * When it was paused, or null while it is running.
     */
    pausedAt?: number | null;
}
export declare class Timer implements ITimer {
    /**
     * Variable schema version used for new records.
     */
    static readonly SCHEMA_VERSION = 1;
    /**
     * Maximum ID length supported by the MySQL `varchar(255)` primary key.
     */
    static readonly MAX_ID_LENGTH = 255;
    /**
     * Primary key, `kind:name`.
     */
    id: string;
    /**
     * The registered timer name.
     */
    name: string;
    /**
     * Timeout, interval or cron.
     */
    kind: TimerKind;
    /**
     * ForgeScript code it runs.
     */
    code: string;
    /**
     * Path of the command that scheduled the timer.
     */
    path?: string | null;
    /**
     * Name of the command that scheduled the timer.
     */
    commandName?: string | null;
    /**
     * Variable schema version used to store this timer.
     * A null version identifies legacy records using version 0.
     */
    version?: number | null;
    /**
     * Delay of a timeout or tick length of an interval, in ms. Always 0 for a cron.
     */
    duration: number;
    /**
     * Cron expression for cron timers.
     */
    cron?: string | null;
    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone?: string | null;
    /**
     * Creation time as a Unix timestamp in milliseconds.
     */
    timestamp: number;
    /**
     * Next execution time as a Unix timestamp in milliseconds.
     */
    fireAt: number;
    /**
     * When it was paused, null while running.
     */
    pausedAt?: number | null;
    /**
     * Guild it was scheduled in.
     */
    guildID?: Snowflake | null;
    /**
     * Channel it was scheduled in, if any.
     */
    channelID?: Snowflake | null;
    /**
     * User who scheduled it.
     */
    authorID?: Snowflake | null;
    /**
     * Message it was scheduled from.
     */
    messageID?: Snowflake | null;
    /**
     * Command arguments at scheduling time.
     */
    args?: string[];
    /**
     * Options explicitly set when scheduling the timer.
     */
    config?: IStoredOverrides | null;
    /**
     * Custom data associated with the timer.
     */
    data?: string | null;
    /**
     * Serializable variables captured when the timer was scheduled.
     */
    vars?: IPersistedVars;
    constructor(options?: ITimerStartOptions);
    /**
     * Creates an identity-only timer for events after the original record is gone.
     */
    static stub(kind: TimerKind, name: string): Timer;
    /**
     * Whether the timer uses a cron expression.
     */
    isCron(): this is Timer & {
        cron: string;
    };
    /**
     * Whether the timer is paused.
     */
    isPaused(): boolean;
    /**
     * Restores a timer from a plain record and maps the legacy `hostID` field from versions before 2.0.0 to `authorID`.
     * @param data Row to rebuild.
     */
    static from(data: ITimer): Timer;
    /**
     * Builds the primary key for a timer.
     */
    static idOf(kind: TimerKind, name: string): string;
    /**
     * @internal Replaces half an emoji, which natives such as `$cropText` can leave, with one U+FFFD.
     * Databases return it as one or three of these characters, so several in a row become one too.
     */
    static storable(text: string): string;
    /**
     * Maximum name length after accounting for the kind and separator in the primary key.
     */
    static maxNameLength(kind: TimerKind): number;
    /**
     * Returns the remaining delay in milliseconds, frozen while paused and clamped to zero.
     */
    timeLeft(): number;
    /**
     * Milliseconds past the deadline, or zero for paused timers and timers that are not overdue.
     */
    overdueBy(): number;
    /**
     * Returns true when the deadline has arrived and the timer is not paused.
     */
    isOverdue(): boolean;
    /**
     * Counts missed occurrences including the due tick. Paused timers and timeouts return zero.
     * @param limit Cron replay limit. Counting stops after the first occurrence beyond this limit.
     */
    missedTicks(limit?: number): number;
    /**
     * Schedules the next cron match or starts a full delay from now after a skipped tick.
     */
    scheduleNext(): this;
    /**
     * Advances by whole ticks to preserve the original schedule even after a slow run.
     * @param from Unix timestamp in milliseconds that the new deadline must follow. Defaults to the current time.
     * Pass `fireAt` to advance by one tick.
     */
    advance(from?: number): this;
}
export declare class MongoTimer extends Timer {
    /**
     * The MongoDB object ID.
     */
    mongoId?: string;
    /**
     * Legacy MongoDB author field used before 2.0.0 and read alongside {@link Timer.authorID}.
     */
    hostID?: Snowflake | null;
}
//# sourceMappingURL=Timer.d.ts.map