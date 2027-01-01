"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerEvent = void 0;
var TimerEvent;
(function (TimerEvent) {
    /** A timer was scheduled. */
    TimerEvent["timerStart"] = "timerStart";
    /** A timeout, interval or cron executed its code. */
    TimerEvent["timerFire"] = "timerFire";
    /** An error stopped execution. Read the message with `$eventData[errorMessage]`. */
    TimerEvent["timerError"] = "timerError";
    /** A timer was canceled manually. */
    TimerEvent["timerCancel"] = "timerCancel";
    /** A timer was paused with its remaining delay preserved. */
    TimerEvent["timerPause"] = "timerPause";
    /** A paused timer resumed. */
    TimerEvent["timerResume"] = "timerResume";
    /** A stored timer was restored at startup. Read its delay with `$eventData[overdueBy]`. */
    TimerEvent["timerRestore"] = "timerRestore";
    /** A stored timer was discarded instead of running. Read the reason with `$eventData[dropReason]`. */
    TimerEvent["timerDrop"] = "timerDrop";
    /**
     * Restoration completed. Read the counts with `$eventData[restored]` and `$eventData[dropped]`.
     * Requires successful storage setup and an initial read.
     */
    TimerEvent["timersReady"] = "timersReady";
    /** Timer storage is ready for writes. */
    TimerEvent["databaseConnect"] = "databaseConnect";
    /**
     * Storage setup or migration failed, so new timers run in memory for this boot.
     * Also emitted if stored timers cannot be read at startup. They stay inactive until the next restart.
     */
    TimerEvent["databaseFail"] = "databaseFail";
})(TimerEvent || (exports.TimerEvent = TimerEvent = {}));
//# sourceMappingURL=types.js.map