import { Snowflake } from "discord.js"
import { IPersistedVars, VARS_SCHEMA_VERSION } from "./PersistedVars"
import { missedRuns, nextRun } from "../functions/cron"
import { overridesOf, readOverrides } from "../functions/overrides"
import { IStoredOverrides } from "../types"

export enum TimerKind {
    timeout = "timeout",
    interval = "interval",
    cron = "cron",
}

/**
 * Timer kinds with a fixed delay or interval.
 */
export type GapKind = TimerKind.timeout | TimerKind.interval

/**
 * Scheduling options shared by all timer kinds.
 */
export interface IBaseTimerOptions {
    /**
     * Timer name, unique within its kind.
     */
    name: string

    /**
     * The ForgeScript code to run.
     */
    code?: string
    path?: string | null

    /**
     * Name of the command that scheduled the timer.
     */
    commandName?: string | null

    guildID?: Snowflake | null
    channelID?: Snowflake | null
    authorID?: Snowflake | null
    messageID?: Snowflake | null

    /**
     * The command arguments present when the timer was scheduled.
     */
    args?: string[]

    /**
     * Options explicitly set when scheduling the timer.
     */
    config?: IStoredOverrides | null

    /**
     * Custom data associated with the timer.
     */
    data?: string | null

    vars?: IPersistedVars
}

/**
 * A timeout that runs once after a specified delay.
 */
export interface ITimeoutStartOptions extends IBaseTimerOptions {
    kind: TimerKind.timeout

    /**
     * Delay in milliseconds. Fractional milliseconds are truncated toward zero.
     */
    duration: number
}

/**
 * A timer that runs every `duration` until it is cleared.
 */
export interface IIntervalStartOptions extends IBaseTimerOptions {
    kind: TimerKind.interval

    /**
     * Time between ticks in milliseconds. Fractional milliseconds are truncated toward zero.
     */
    duration: number
}

/**
 * A timer scheduled by a cron expression.
 */
export interface ICronStartOptions extends IBaseTimerOptions {
    kind: TimerKind.cron

    /**
     * The cron expression that determines the schedule.
     */
    cron: string

    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone?: string | null
}

/**
 * Scheduling options for any timer kind.
 */
export type ITimerStartOptions = ITimeoutStartOptions | IIntervalStartOptions | ICronStartOptions

/**
 * A persisted timer record.
 */
export interface ITimer extends IBaseTimerOptions {
    id: string
    kind: TimerKind
    code: string
    timestamp: number

    /**
     * Variable schema version used to store this timer.
     */
    version?: number | null

    /**
     * Delay for timeouts, tick length for intervals, in ms. Always 0 for a cron.
     */
    duration: number

    /**
     * The cron expression that determines the schedule.
     */
    cron?: string | null

    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone?: string | null

    /**
     * Next execution time as a Unix timestamp in milliseconds.
     */
    fireAt: number

    /**
     * When it was paused, or null while it is running.
     */
    pausedAt?: number | null
}

export class Timer implements ITimer {
    /**
     * Variable schema version used for new records.
     */
    public static readonly SCHEMA_VERSION = VARS_SCHEMA_VERSION

    /**
     * Maximum ID length supported by the MySQL `varchar(255)` primary key.
     */
    public static readonly MAX_ID_LENGTH = 255

    /**
     * Primary key, `kind:name`.
     */
    public id: string

    /**
     * The registered timer name.
     */
    public name: string

    /**
     * Timeout, interval or cron.
     */
    public kind: TimerKind

    /**
     * ForgeScript code it runs.
     */
    public code: string

    /**
     * Path of the command that scheduled the timer.
     */
    public path?: string | null

    /**
     * Name of the command that scheduled the timer.
     */
    public commandName?: string | null

    /**
     * Variable schema version used to store this timer.
     * A null version identifies legacy records using version 0.
     */
    public version?: number | null

    /**
     * Delay of a timeout or tick length of an interval, in ms. Always 0 for a cron.
     */
    public duration: number

    /**
     * Cron expression for cron timers.
     */
    public cron?: string | null

    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    public timezone?: string | null

    /**
     * Creation time as a Unix timestamp in milliseconds.
     */
    public timestamp: number

    /**
     * Next execution time as a Unix timestamp in milliseconds.
     */
    public fireAt: number

    /**
     * When it was paused, null while running.
     */
    public pausedAt?: number | null

    /**
     * Guild it was scheduled in.
     */
    public guildID?: Snowflake | null

    /**
     * Channel it was scheduled in, if any.
     */
    public channelID?: Snowflake | null

    /**
     * User who scheduled it.
     */
    public authorID?: Snowflake | null

    /**
     * Message it was scheduled from.
     */
    public messageID?: Snowflake | null

    /**
     * Command arguments at scheduling time.
     */
    public args?: string[]

    /**
     * Options explicitly set when scheduling the timer.
     */
    public config?: IStoredOverrides | null

    /**
     * Custom data associated with the timer.
     */
    public data?: string | null

    /**
     * Serializable variables captured when the timer was scheduled.
     */
    public vars?: IPersistedVars

    constructor(options?: ITimerStartOptions) {
        this.name = Timer.storable(options?.name ?? "")
        this.kind = options?.kind ?? TimerKind.timeout
        this.id = Timer.idOf(this.kind, this.name)
        this.code = options?.code ?? ""
        this.path = options?.path ?? null
        this.commandName = options?.commandName ?? null
        this.version = Timer.SCHEMA_VERSION
        this.guildID = options?.guildID ?? null
        this.channelID = options?.channelID ?? null
        this.authorID = options?.authorID ?? null
        this.messageID = options?.messageID ?? null
        this.args = options?.args
        // JSON turns Infinity into null
        this.config = overridesOf(readOverrides(options?.config ?? {}))
        this.data = options?.data == null ? null : Timer.storable(options.data)
        this.vars = options?.vars
        this.timestamp = Date.now()
        this.pausedAt = null

        if (options?.kind === TimerKind.cron) {
            this.cron = options.cron
            this.timezone = options.timezone ?? null
            this.duration = 0
            this.fireAt = nextRun(this.cron, this.timestamp, this.timezone)
        } else {
            this.cron = null
            this.timezone = null
            this.duration = Math.trunc(options?.duration ?? 0)
            this.fireAt = this.timestamp + this.duration
        }
    }

    /**
     * Creates an identity-only timer for events after the original record is gone.
     */
    public static stub(kind: TimerKind, name: string) {
        const now = Date.now()

        return Timer.from({
            id: Timer.idOf(kind, name),
            name: Timer.storable(name),
            kind,
            code: "",
            duration: 0,
            version: Timer.SCHEMA_VERSION,
            timestamp: now,
            fireAt: now,
            pausedAt: null,
        })
    }

    /**
     * Whether the timer uses a cron expression.
     */
    public isCron(): this is Timer & { cron: string } {
        return this.kind === TimerKind.cron && typeof this.cron === "string" && this.cron.length > 0
    }

    /**
     * Whether the timer is paused.
     */
    public isPaused() {
        return typeof this.pausedAt === "number"
    }

    /**
     * Restores a timer from a plain record and maps the legacy `hostID` field from versions before 2.0.0 to `authorID`.
     * @param data Row to rebuild.
     */
    public static from(data: ITimer) {
        const timer = Object.assign(Object.create(Timer.prototype), data) as Timer & { hostID?: Snowflake | null }

        timer.authorID ??= timer.hostID ?? null
        delete timer.hostID

        return timer as Timer
    }

    /**
     * Builds the primary key for a timer.
     */
    public static idOf(kind: TimerKind, name: string) {
        return Timer.storable(`${kind}:${name}`)
    }

    /**
     * @internal Replaces half an emoji, which natives such as `$cropText` can leave, with one U+FFFD.
     * Databases return it as one or three of these characters, so several in a row become one too.
     */
    public static storable(text: string) {
        return String(text).replace(/[\p{Cs}\ufffd]+/gu, "\ufffd")
    }

    /**
     * Maximum name length after accounting for the kind and separator in the primary key.
     */
    public static maxNameLength(kind: TimerKind) {
        return Timer.MAX_ID_LENGTH - Timer.idOf(kind, "").length
    }

    /**
     * Returns the remaining delay in milliseconds, frozen while paused and clamped to zero.
     */
    public timeLeft() {
        return Math.max(this.fireAt - (this.pausedAt ?? Date.now()), 0)
    }

    /**
     * Milliseconds past the deadline, or zero for paused timers and timers that are not overdue.
     */
    public overdueBy() {
        if (this.isPaused()) return 0
        return Math.max(Date.now() - this.fireAt, 0)
    }

    /**
     * Returns true when the deadline has arrived and the timer is not paused.
     */
    public isOverdue() {
        if (this.isPaused()) return false
        return this.fireAt <= Date.now()
    }

    /**
     * Counts missed occurrences including the due tick. Paused timers and timeouts return zero.
     * @param limit Cron replay limit. Counting stops after the first occurrence beyond this limit.
     */
    public missedTicks(limit = Infinity) {
        if (!this.isOverdue()) return 0

        // Cron schedules require counting individual occurrences up to the limit
        if (this.isCron()) return missedRuns(this.cron, this.fireAt, limit, this.timezone)

        if (this.kind !== TimerKind.interval || this.duration <= 0) return 0
        return Math.floor(this.overdueBy() / this.duration) + 1
    }

    /**
     * Schedules the next cron match or starts a full delay from now after a skipped tick.
     */
    public scheduleNext() {
        this.fireAt = this.isCron() ? nextRun(this.cron, Date.now(), this.timezone) : Date.now() + this.duration
        return this
    }

    /**
     * Advances by whole ticks to preserve the original schedule even after a slow run.
     * @param from Unix timestamp in milliseconds that the new deadline must follow. Defaults to the current time.
     * Pass `fireAt` to advance by one tick.
     */
    public advance(from = Date.now()) {
        if (this.isCron()) {
            this.fireAt = nextRun(this.cron, Math.max(this.fireAt, from), this.timezone)
            return this
        }

        if (this.duration <= 0) return this.scheduleNext()

        const ticks = Math.max(1, Math.floor((from - this.fireAt) / this.duration) + 1)
        this.fireAt += ticks * this.duration
        return this
    }
}

export class MongoTimer extends Timer {
    /**
     * The MongoDB object ID.
     */
    public mongoId?: string

    /**
     * Legacy MongoDB author field used before 2.0.0 and read alongside {@link Timer.authorID}.
     */
    public hostID?: Snowflake | null
}
