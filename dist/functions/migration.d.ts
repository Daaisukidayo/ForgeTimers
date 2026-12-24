import { Timer } from "../structures/Timer";
/** Copies a record without its MongoDB keys and converts values from older versions that SQL databases cannot store. */
export declare function portableTimer(timer: Timer): Timer & {
    mongoId?: unknown;
    _id?: unknown;
};
/**
 * Compares a timer in the migration source with the record stored under its name in the destination.
 * @returns `later` if the record is a copy that has changed since, or `replaced` if a newer timer uses the name.
 */
export declare function compareCopy(timer: Timer, stored: Timer | null): "missing" | "replaced" | "same" | "later" | "conflict";
export declare function copyId(timer: Timer): string;
export declare function sameTimer(expected: Timer, current?: Timer | null): boolean;
/** Compares two sets of records regardless of their order. */
export declare function sameTimers(expected: Timer[], current: Timer[]): boolean;
//# sourceMappingURL=migration.d.ts.map