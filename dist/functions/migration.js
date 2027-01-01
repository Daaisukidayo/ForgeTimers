"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.portableTimer = portableTimer;
exports.compareCopy = compareCopy;
exports.copyId = copyId;
exports.sameTimer = sameTimer;
exports.sameTimers = sameTimers;
const node_crypto_1 = require("node:crypto");
const Timer_1 = require("../structures/Timer");
const overrides_1 = require("./overrides");
/** Describes a record as text that does not depend on the database. */
function snapshotOf(timer) {
    const fields = Object.entries(timer).filter(([key, value]) => key !== "mongoId" && key !== "_id" && value != null);
    return JSON.stringify(Object.fromEntries(fields), (_, value) => {
        // Databases return half an emoji as different characters
        if (typeof value === "string")
            return Timer_1.Timer.storable(value);
        if (!value || typeof value !== "object" || Array.isArray(value))
            return value;
        // A driver may return the same document with a different key order
        return Object.fromEntries(Object.keys(value)
            .sort()
            .map((key) => [Timer_1.Timer.storable(key), value[key]]));
    });
}
/** Copies a record without its MongoDB keys and converts values from older versions that SQL databases cannot store. */
function portableTimer(timer) {
    const portable = Timer_1.Timer.from(timer);
    delete portable.mongoId;
    delete portable._id;
    portable.fireAt = Math.trunc(portable.fireAt);
    portable.duration = Math.trunc(portable.duration);
    portable.config &&= (0, overrides_1.overridesOf)((0, overrides_1.readOverrides)(portable.config));
    return portable;
}
/**
 * Compares a timer in the migration source with the record stored under its name in the destination.
 * @returns `later` if the record is a copy that has changed since, or `replaced` if a newer timer uses the name.
 */
function compareCopy(timer, stored) {
    if (!stored)
        return "missing";
    if (stored.timestamp > timer.timestamp)
        return "replaced";
    const source = portableTimer(timer);
    const copy = portableTimer(stored);
    if (sameTimer(source, copy))
        return "same";
    return isLaterCopy(source, copy) ? "later" : "conflict";
}
function isLaterCopy(source, copy) {
    if (copy.id !== source.id || copy.timestamp !== source.timestamp)
        return false;
    const delay = source.fireAt - source.timestamp;
    // Any other state is later if the source has not changed since its creation
    if (!source.isCron() && !source.isPaused() && delay === source.duration)
        return true;
    // After a new schedule or a negative extension, a later state can have an earlier deadline
    const sameSchedule = copy.duration === source.duration &&
        (copy.cron ?? null) === (source.cron ?? null) &&
        (copy.timezone ?? null) === (source.timezone ?? null);
    if (!sameSchedule || delay < source.duration)
        return false;
    // Resuming a cron can keep its deadline
    return copy.fireAt > source.fireAt || (copy.fireAt === source.fireAt && !source.isCron() && !source.isPaused());
}
function copyId(timer) {
    return (0, node_crypto_1.createHash)("sha256").update(snapshotOf(timer)).digest("hex");
}
function sameTimer(expected, current) {
    return !!current && snapshotOf(expected) === snapshotOf(current);
}
/** Compares two sets of records regardless of their order. */
function sameTimers(expected, current) {
    const byID = new Map(current.map((timer) => [timer.id, timer]));
    return byID.size === expected.length && expected.every((timer) => sameTimer(timer, byID.get(timer.id)));
}
//# sourceMappingURL=migration.js.map