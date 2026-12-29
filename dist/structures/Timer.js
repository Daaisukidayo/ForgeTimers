"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MongoTimer = exports.Timer = exports.TimerKind = void 0;
const PersistedVars_1 = require("./PersistedVars");
const cron_1 = require("../functions/cron");
const overrides_1 = require("../functions/overrides");
var TimerKind;
(function (TimerKind) {
    TimerKind["timeout"] = "timeout";
    TimerKind["interval"] = "interval";
    TimerKind["cron"] = "cron";
})(TimerKind || (exports.TimerKind = TimerKind = {}));
class Timer {
    /**
     * Variable schema version used for new records.
     */
    static SCHEMA_VERSION = PersistedVars_1.VARS_SCHEMA_VERSION;
    /**
     * Maximum ID length supported by the MySQL `varchar(255)` primary key.
     */
    static MAX_ID_LENGTH = 255;
    /**
     * Primary key, `kind:name`.
     */
    id;
    /**
     * The registered timer name.
     */
    name;
    /**
     * Timeout, interval or cron.
     */
    kind;
    /**
     * ForgeScript code it runs.
     */
    code;
    /**
     * Path of the command that scheduled the timer.
     */
    path;
    /**
     * Name of the command that scheduled the timer.
     */
    commandName;
    /**
     * Variable schema version used to store this timer.
     * A null version identifies legacy records using version 0.
     */
    version;
    /**
     * Delay of a timeout or tick length of an interval, in ms. Always 0 for a cron.
     */
    duration;
    /**
     * Cron expression for cron timers.
     */
    cron;
    /**
     * Time zone for the cron expression, or null for the process time zone.
     */
    timezone;
    /**
     * Creation time as a Unix timestamp in milliseconds.
     */
    timestamp;
    /**
     * Next execution time as a Unix timestamp in milliseconds.
     */
    fireAt;
    /**
     * When it was paused, null while running.
     */
    pausedAt;
    /**
     * Guild it was scheduled in.
     */
    guildID;
    /**
     * Channel it was scheduled in, if any.
     */
    channelID;
    /**
     * User who scheduled it.
     */
    authorID;
    /**
     * Message it was scheduled from.
     */
    messageID;
    /**
     * Command arguments at scheduling time.
     */
    args;
    /**
     * Options explicitly set when scheduling the timer.
     */
    config;
    /**
     * Custom data associated with the timer.
     */
    data;
    /**
     * Serializable variables captured when the timer was scheduled.
     */
    vars;
    constructor(options) {
        this.name = Timer.storable(options?.name ?? "");
        this.kind = options?.kind ?? TimerKind.timeout;
        this.id = Timer.idOf(this.kind, this.name);
        this.code = options?.code ?? "";
        this.path = options?.path ?? null;
        this.commandName = options?.commandName ?? null;
        this.version = Timer.SCHEMA_VERSION;
        this.guildID = options?.guildID ?? null;
        this.channelID = options?.channelID ?? null;
        this.authorID = options?.authorID ?? null;
        this.messageID = options?.messageID ?? null;
        this.args = options?.args;
        // JSON turns Infinity into null
        this.config = (0, overrides_1.overridesOf)((0, overrides_1.readOverrides)(options?.config ?? {}));
        this.data = options?.data == null ? null : Timer.storable(options.data);
        this.vars = options?.vars;
        this.timestamp = Date.now();
        this.pausedAt = null;
        if (options?.kind === TimerKind.cron) {
            this.cron = options.cron;
            this.timezone = options.timezone ?? null;
            this.duration = 0;
            this.fireAt = (0, cron_1.nextRun)(this.cron, this.timestamp, this.timezone);
        }
        else {
            this.cron = null;
            this.timezone = null;
            this.duration = Math.trunc(options?.duration ?? 0);
            this.fireAt = this.timestamp + this.duration;
        }
    }
    /**
     * Creates an identity-only timer for events after the original record is gone.
     */
    static stub(kind, name) {
        const now = Date.now();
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
        });
    }
    /**
     * Whether the timer uses a cron expression.
     */
    isCron() {
        return this.kind === TimerKind.cron && typeof this.cron === "string" && this.cron.length > 0;
    }
    /**
     * Whether the timer is paused.
     */
    isPaused() {
        return typeof this.pausedAt === "number";
    }
    /**
     * Restores a timer from a plain record and maps the legacy `hostID` field from versions before 2.0.0 to `authorID`.
     * @param data Row to rebuild.
     */
    static from(data) {
        const timer = Object.assign(Object.create(Timer.prototype), data);
        timer.authorID ??= timer.hostID ?? null;
        delete timer.hostID;
        return timer;
    }
    /**
     * Builds the primary key for a timer.
     */
    static idOf(kind, name) {
        return Timer.storable(`${kind}:${name}`);
    }
    /**
     * @internal Replaces half an emoji, which natives such as `$cropText` can leave, with one U+FFFD.
     * Databases return it as one or three of these characters, so several in a row become one too.
     */
    static storable(text) {
        return String(text).replace(/[\p{Cs}\ufffd]+/gu, "\ufffd");
    }
    /**
     * Maximum name length after accounting for the kind and separator in the primary key.
     */
    static maxNameLength(kind) {
        return Timer.MAX_ID_LENGTH - Timer.idOf(kind, "").length;
    }
    /**
     * Returns the remaining delay in milliseconds, frozen while paused and clamped to zero.
     */
    timeLeft() {
        return Math.max(this.fireAt - (this.pausedAt ?? Date.now()), 0);
    }
    /**
     * Milliseconds past the deadline, or zero for paused timers and timers that are not overdue.
     */
    overdueBy() {
        if (this.isPaused())
            return 0;
        return Math.max(Date.now() - this.fireAt, 0);
    }
    /**
     * Returns true when the deadline has arrived and the timer is not paused.
     */
    isOverdue() {
        if (this.isPaused())
            return false;
        return this.fireAt <= Date.now();
    }
    /**
     * Counts missed occurrences including the due tick. Paused timers and timeouts return zero.
     * @param limit Cron replay limit. Counting stops after the first occurrence beyond this limit.
     */
    missedTicks(limit = Infinity) {
        if (!this.isOverdue())
            return 0;
        // Cron schedules require counting individual occurrences up to the limit
        if (this.isCron())
            return (0, cron_1.missedRuns)(this.cron, this.fireAt, limit, this.timezone);
        if (this.kind !== TimerKind.interval || this.duration <= 0)
            return 0;
        return Math.floor(this.overdueBy() / this.duration) + 1;
    }
    /**
     * Schedules the next cron match or starts a full delay from now after a skipped tick.
     */
    scheduleNext() {
        this.fireAt = this.isCron() ? (0, cron_1.nextRun)(this.cron, Date.now(), this.timezone) : Date.now() + this.duration;
        return this;
    }
    /**
     * Advances by whole ticks to preserve the original schedule even after a slow run.
     * @param from Unix timestamp in milliseconds that the new deadline must follow. Defaults to the current time.
     * Pass `fireAt` to advance by one tick.
     */
    advance(from = Date.now()) {
        if (this.isCron()) {
            this.fireAt = (0, cron_1.nextRun)(this.cron, Math.max(this.fireAt, from), this.timezone);
            return this;
        }
        if (this.duration <= 0)
            return this.scheduleNext();
        const ticks = Math.max(1, Math.floor((from - this.fireAt) / this.duration) + 1);
        this.fireAt += ticks * this.duration;
        return this;
    }
}
exports.Timer = Timer;
class MongoTimer extends Timer {
    /**
     * The MongoDB object ID.
     */
    mongoId;
    /**
     * Legacy MongoDB author field used before 2.0.0 and read alongside {@link Timer.authorID}.
     */
    hostID;
}
exports.MongoTimer = MongoTimer;
//# sourceMappingURL=Timer.js.map