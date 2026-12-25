"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_DELAY = void 0;
exports.setLongTimeout = setLongTimeout;
exports.setLongInterval = setLongInterval;
exports.validDelay = validDelay;
exports.normalizeDelay = normalizeDelay;
exports.MAX_DELAY = 2_147_483_647;
/**
 * Schedules a timeout in chunks for delays longer than {@link MAX_DELAY}.
 * @param delay Wait in ms.
 * @param fn Callback invoked after the full delay.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
function setLongTimeout(delay, fn, onArm) {
    const deadline = Date.now() + delay;
    const arm = (ms) => {
        const handle = setTimeout(() => {
            const left = deadline - Date.now();
            if (left > 1)
                return arm(left);
            fn();
        }, Math.min(ms, exports.MAX_DELAY));
        onArm?.(handle);
        return handle;
    };
    return arm(delay);
}
/**
 * Schedules a recurring callback and starts the next delay before each invocation.
 * @param duration Tick length in ms.
 * @param fn Callback invoked on each tick.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
function setLongInterval(duration, fn, onArm) {
    const arm = () => setLongTimeout(duration, () => {
        arm();
        void fn();
    }, onArm);
    return arm();
}
/** Checks that the delay and deadline are safe integers in milliseconds. */
function validDelay(ms, from = Date.now()) {
    return Number.isSafeInteger(ms) && Number.isSafeInteger(from + ms);
}
/** Truncates fractional milliseconds before checking the delay and its deadline. */
function normalizeDelay(ms, from = Date.now()) {
    // Requests between shards turn NaN and Infinity into null
    if (ms == null)
        return undefined;
    const delay = Math.trunc(ms);
    return validDelay(delay, from) ? delay : undefined;
}
//# sourceMappingURL=longTimers.js.map