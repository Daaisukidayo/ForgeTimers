import type { IStoredOverrides, ITimerOverrides } from "../types"

/** JSON-compatible representation of `Infinity`. */
const INFINITY = "Infinity"

type OverrideArgs = { [K in keyof ITimerOverrides]: ITimerOverrides[K] | null | "" }

/** Blank arguments are empty strings. Omitted arguments are null. */
const given = (config: OverrideArgs | IStoredOverrides) =>
    Object.entries(config).filter(([, value]) => value !== undefined && value !== null && value !== "")

/**
 * Collects explicitly supplied timer options.
 * @param passed Arguments that can override timer options.
 * @returns Overrides to store or null if none were supplied.
 */
export function overridesOf(passed: OverrideArgs): IStoredOverrides | null {
    const named = given(passed)
    if (!named.length) return null

    const stored: IStoredOverrides = Object.fromEntries(named)
    if (stored.restoredTicksLimit === Infinity) stored.restoredTicksLimit = INFINITY
    if (stored.maxOverdue === Infinity) stored.maxOverdue = INFINITY

    return stored
}

/**
 * Decodes overrides stored by {@link overridesOf}.
 * @param stored Overrides as stored.
 */
export function readOverrides(stored: IStoredOverrides): ITimerOverrides {
    const config: ITimerOverrides = Object.fromEntries(given(stored))
    if (stored.restoredTicksLimit === INFINITY) config.restoredTicksLimit = Infinity
    if (stored.maxOverdue === INFINITY) config.maxOverdue = Infinity

    return config
}
