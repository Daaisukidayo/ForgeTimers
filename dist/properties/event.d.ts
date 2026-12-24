/**
 * Additional properties available through `$eventData`.
 */
export declare enum TimerEventProperty {
    /** Reason the timer was discarded without running. */
    dropReason = "dropReason",
    /** Reason storage setup or migration failed. */
    failReason = "failReason",
    /** Error that stopped timer execution. */
    errorMessage = "errorMessage",
    /** Milliseconds past the deadline at restoration. */
    overdueBy = "overdueBy",
    /** Number of timers restored at startup. */
    restored = "restored",
    /** Number of timers discarded at startup. */
    dropped = "dropped"
}
//# sourceMappingURL=event.d.ts.map