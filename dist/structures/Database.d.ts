import { Timer, TimerKind } from "./Timer";
import { ITimerStore } from "./stores";
/** Storage backends supported by ForgeTimers. */
export type TimerStorage = "forgedb" | "quorieldb";
/** The result of a storage migration. */
export interface IMigrationResult {
    moved: number;
    /** Records with newer schemas left in the source. */
    skipped: string[];
    /** Whether the source was empty or all records were moved. */
    drained: boolean;
}
export declare class Database {
    private static store?;
    /** Active storage backend and destination for migrations. */
    private static storage?;
    /**
     * Opens a storage backend without changing the active store.
     * @param storage Backend to open.
     */
    static open(storage?: TimerStorage): Promise<ITimerStore>;
    /**
     * Opens the specified backend and closes the previous store.
     * @param storage Backend to keep timers in.
     */
    static use(storage?: TimerStorage): Promise<ITimerStore>;
    /**
     * Returns the extension required by the specified backend.
     * @param storage Backend to look up.
     */
    static extensionOf(storage: TimerStorage): string;
    /**
     * Migrates eligible timers to the active store. Deletes the originals only after every copy is verified.
     * Stops before the first write if another timer has the same kind and name, or if the destination
     * still holds timers already copied to the source. Removes the new copies if copying fails.
     * The source extension must be loaded before migration.
     * @param from Source backend.
     * @param keepSource Retain the originals and record their copies. Recorded timers are not migrated again.
     * @param onConflict Receives an error message listing the timers that prevent migration.
     * @returns Migration results or null if migration was skipped or failed.
     * @throws If no destination store is open.
     */
    static migrate(from: TimerStorage, keepSource?: boolean, onConflict?: (reason: string) => void): Promise<IMigrationResult | null>;
    /** Sorts the source timers by what the destination already holds. */
    private static planMigration;
    private static verifyCopy;
    /** Verifies a copy. Writes it again if another process removed it while undoing its own migration. */
    private static ensureCopy;
    /** Removes the copies written by a failed migration unless another process has completed them. */
    private static undoCopies;
    /** Active store. Throws if no store is open. */
    private static get activeStore();
    /**
     * Closes the store in use.
     */
    static destroy(): Promise<void>;
    /**
     * Returns the stored timer or null if no record exists.
     */
    static get(kind: TimerKind, name: string): Promise<Timer | null>;
    /**
     * Returns all stored timers.
     */
    static getAll(): Promise<Timer[]>;
    /**
     * Returns stored timers of the specified kind.
     */
    static getAllOf(kind: TimerKind): Promise<Timer[]>;
    /**
     * Counts all stored timers or only those of the specified kind.
     */
    static count(kind?: TimerKind): Promise<number>;
    /**
     * Saves a timer, replacing any record with the same ID.
     * @param timer Timer to write.
     * @param insertOnly Reject an existing ID instead of replacing its record.
     */
    static set(timer: Timer, insertOnly?: boolean): Promise<void>;
    /** @internal Saves only the next deadline. Returns false if the record is gone or belongs to a newer timer. */
    static saveDeadline(timer: Timer): Promise<boolean>;
    /** @internal Replaces a record unless it has changed. Returns whether it was replaced. */
    static replace(expected: Timer, record: Timer): Promise<boolean>;
    /** @internal Undoes a start that failed, expired or was refused, without replacing a later update. */
    static rollbackStart(timer: Timer, previous: Timer | null): Promise<boolean>;
    /**
     * Deletes a stored timer. Repeats a failed request once after 100 ms, except when SQLite reports a lock.
     * @param timestamp Creation time that the record must have. Omit to delete any record with this name.
     * @returns The deletion result. After a successful repeat, `affected` is always 1.
     * @throws If SQLite reports a lock or the repeat fails too.
     */
    static delete(kind: TimerKind, name: string, timestamp?: number): Promise<import("./stores").IDeleteResult>;
    /**
     * Deletes every stored timer.
     */
    static wipe(): Promise<void>;
}
//# sourceMappingURL=Database.d.ts.map