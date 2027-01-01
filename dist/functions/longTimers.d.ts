export declare const MAX_DELAY = 2147483647;
/**
 * Schedules a timeout in chunks for delays longer than {@link MAX_DELAY}.
 * @param delay Wait in ms.
 * @param fn Callback invoked after the full delay.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
export declare function setLongTimeout(delay: number, fn: () => void, onArm?: (handle: NodeJS.Timeout) => void): NodeJS.Timeout;
/**
 * Schedules a recurring callback and starts the next delay before each invocation.
 * @param duration Tick length in ms.
 * @param fn Callback invoked on each tick.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
export declare function setLongInterval(duration: number, fn: () => unknown, onArm?: (handle: NodeJS.Timeout) => void): NodeJS.Timeout;
/** Checks that the delay and deadline are safe integers in milliseconds. */
export declare function validDelay(ms: number, from?: number): boolean;
/** Truncates fractional milliseconds before checking the delay and its deadline. */
export declare function normalizeDelay(ms: number | null | undefined, from?: number): number | undefined;
//# sourceMappingURL=longTimers.d.ts.map