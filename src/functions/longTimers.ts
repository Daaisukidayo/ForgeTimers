export const MAX_DELAY = 2_147_483_647

/**
 * Schedules a timeout in chunks for delays longer than {@link MAX_DELAY}.
 * @param delay Wait in ms.
 * @param fn Callback invoked after the full delay.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
export function setLongTimeout(delay: number, fn: () => void, onArm?: (handle: NodeJS.Timeout) => void) {
    const deadline = Date.now() + delay

    const arm = (ms: number): NodeJS.Timeout => {
        const handle = setTimeout(
            () => {
                const left = deadline - Date.now()
                if (left > 1) return arm(left)
                fn()
            },
            Math.min(ms, MAX_DELAY)
        )

        onArm?.(handle)
        return handle
    }

    return arm(delay)
}

/**
 * Schedules a recurring callback and starts the next delay before each invocation.
 * @param duration Tick length in ms.
 * @param fn Callback invoked on each tick.
 * @param onArm Receives each chunk's handle. Use the latest handle to cancel the timer.
 * @returns First chunk's handle.
 */
export function setLongInterval(duration: number, fn: () => unknown, onArm?: (handle: NodeJS.Timeout) => void) {
    const arm = (): NodeJS.Timeout =>
        setLongTimeout(
            duration,
            () => {
                arm()
                void fn()
            },
            onArm
        )

    return arm()
}

/** Checks that the delay and deadline are safe integers in milliseconds. */
export function validDelay(ms: number, from = Date.now()) {
    return Number.isSafeInteger(ms) && Number.isSafeInteger(from + ms)
}

/** Truncates fractional milliseconds before checking the delay and its deadline. */
export function normalizeDelay(ms: number | null | undefined, from = Date.now()) {
    // Requests between shards turn NaN and Infinity into null
    if (ms == null) return undefined
    const delay = Math.trunc(ms)
    return validDelay(delay, from) ? delay : undefined
}
