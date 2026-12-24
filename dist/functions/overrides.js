"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.overridesOf = overridesOf;
exports.readOverrides = readOverrides;
/** JSON-compatible representation of `Infinity`. */
const INFINITY = "Infinity";
/** Blank arguments are empty strings. Omitted arguments are null. */
const given = (config) => Object.entries(config).filter(([, value]) => value !== undefined && value !== null && value !== "");
/**
 * Collects explicitly supplied timer options.
 * @param passed Arguments that can override timer options.
 * @returns Overrides to store or null if none were supplied.
 */
function overridesOf(passed) {
    const named = given(passed);
    if (!named.length)
        return null;
    const stored = Object.fromEntries(named);
    if (stored.restoredTicksLimit === Infinity)
        stored.restoredTicksLimit = INFINITY;
    if (stored.maxOverdue === Infinity)
        stored.maxOverdue = INFINITY;
    return stored;
}
/**
 * Decodes overrides stored by {@link overridesOf}.
 * @param stored Overrides as stored.
 */
function readOverrides(stored) {
    const config = Object.fromEntries(given(stored));
    if (stored.restoredTicksLimit === INFINITY)
        config.restoredTicksLimit = Infinity;
    if (stored.maxOverdue === INFINITY)
        config.maxOverdue = Infinity;
    return config;
}
//# sourceMappingURL=overrides.js.map