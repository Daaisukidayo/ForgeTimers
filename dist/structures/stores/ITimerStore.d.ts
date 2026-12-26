import { Timer, TimerKind } from "../Timer";
/** Number of records deleted, used by `stop` to detect a successful deletion. */
export interface IDeleteResult {
    affected: number;
}
/**
 * Storage operations implemented by each backend selected through `storage`.
 */
export interface ITimerStore {
    /** Opens the timer store before the first read or write. */
    init(): Promise<void>;
    /** Repairs timers that an older version stored under names that the database misreads. */
    upgrade?(): Promise<void>;
    /** Releases the connection without deleting timers. */
    destroy(): Promise<void>;
    /** Returns the matching timer or null if its record is absent. */
    get(kind: TimerKind, name: string): Promise<Timer | null>;
    /** Returns all stored timers, including paused timers. */
    getAll(): Promise<Timer[]>;
    /** Returns all records of the requested kind. */
    getAllOf(kind: TimerKind): Promise<Timer[]>;
    /** Counts all records or only those of the requested kind without loading them. */
    count?(kind?: TimerKind): Promise<number>;
    /** Saves the full record. With insertOnly, an existing ID causes an error. */
    set(timer: Timer, insertOnly?: boolean): Promise<void>;
    /** Saves only the next deadline. Returns false if the record is gone or belongs to a newer timer. */
    saveDeadline?(timer: Timer): Promise<boolean>;
    /** Deletes one record if it matches the optional snapshot or creation time. */
    delete(kind: TimerKind, name: string, expected?: Timer | number): Promise<IDeleteResult>;
    /** Restores the previous record only while the expired start still owns the stored snapshot. */
    restoreIfUnchanged?(expected: Timer, previous: Timer): Promise<boolean>;
    /** Waits until completed writes can survive a power failure. */
    flush?(): Promise<void>;
    /** Checks for a verified copy, or an unfinished copy when pending is true. */
    hasCopy?(id: string, pending?: boolean): Promise<boolean>;
    /** Records the source fingerprint before inserting a copy. */
    beginCopy?(id: string): Promise<void>;
    /** Records a verified copy independently of the timer's lifetime. */
    recordCopy?(id: string): Promise<void>;
    /** Deletes the record of a verified or unfinished copy. */
    forgetCopy?(id: string): Promise<void>;
    /** Deletes all timer records without canceling active schedules. */
    wipe(): Promise<void>;
}
//# sourceMappingURL=ITimerStore.d.ts.map