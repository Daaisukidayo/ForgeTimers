"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerEventProperty = void 0;
/**
 * Additional properties available through `$eventData`.
 */
var TimerEventProperty;
(function (TimerEventProperty) {
    /** Reason the timer was discarded instead of running. */
    TimerEventProperty["dropReason"] = "dropReason";
    /** Why storage setup, migration or the startup read failed. */
    TimerEventProperty["failReason"] = "failReason";
    /** Error that stopped timer execution. */
    TimerEventProperty["errorMessage"] = "errorMessage";
    /** Milliseconds past the deadline at restoration. */
    TimerEventProperty["overdueBy"] = "overdueBy";
    /** Number of timers restored at startup. */
    TimerEventProperty["restored"] = "restored";
    /** Number of timers discarded at startup. */
    TimerEventProperty["dropped"] = "dropped";
})(TimerEventProperty || (exports.TimerEventProperty = TimerEventProperty = {}));
//# sourceMappingURL=event.js.map