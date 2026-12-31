"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Database = void 0;
const migration_1 = require("../functions/migration");
const Timer_1 = require("./Timer");
const Logger_1 = require("./@internal/Logger");
class Database {
    static store;
    /** Active storage backend and destination for migrations. */
    static storage;
    /**
     * Opens a storage backend without changing the active store.
     * @param storage Backend to open.
     */
    static async open(storage = "forgedb") {
        const store = load(storage);
        await store.init();
        // Only a few timers of older versions need this, so a failure must not stop the restore
        await store.upgrade?.().catch((err) => Logger_1.Logger.warn(`Could not rename old timers in "${storage}":`, err));
        return store;
    }
    /**
     * Opens the specified backend and closes the previous store.
     * @param storage Backend to keep timers in.
     */
    static async use(storage = "forgedb") {
        await this.store?.destroy().catch(() => undefined);
        this.store = undefined;
        this.storage = undefined;
        this.store = await this.open(storage);
        this.storage = backendOf(storage);
        return this.store;
    }
    /**
     * Returns the extension required by the specified backend.
     * @param storage Backend to look up.
     */
    static extensionOf(storage) {
        return EXTENSION[backendOf(storage)];
    }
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
    static async migrate(from, keepSource = false, onConflict) {
        const to = this.storage;
        if (!to)
            throw new Error("Call Database.use() before migrating timers.");
        if (backendOf(from) === to) {
            Logger_1.Logger.warn(`Not migrating: "${from}" is already the storage in use.`);
            return null;
        }
        let source;
        try {
            source = (await this.open(from));
        }
        catch (err) {
            Logger_1.Logger.error(`Cannot migrate from "${from}":`, err);
            return null;
        }
        try {
            const reject = (problem, found, where) => {
                const ids = found.map(({ id }) => id).sort();
                const reason = `Migration failed. ${problem}: ${ids.join(", ")}. ` +
                    `Delete them from ${where}, or remove \`migrateFrom\` if you have already migrated.`;
                if (onConflict)
                    onConflict(reason);
                else
                    Logger_1.Logger.error(reason);
                return null;
            };
            // The originals of an earlier copy would run again
            const originals = [];
            for (const stored of await this.getAll()) {
                if (await source.hasCopy((0, migration_1.copyId)(stored)))
                    originals.push(stored);
            }
            if (originals.length) {
                const problem = `${EXTENSION[to]} still holds timers already copied to ${this.extensionOf(from)}`;
                return reject(problem, originals, EXTENSION[to]);
            }
            const timers = await source.getAll();
            if (!timers.length)
                return { moved: 0, skipped: [], drained: true };
            const plan = await this.planMigration(timers, keepSource);
            const { missing, unfinished, legacy, conflicts, skipped, copied } = plan;
            if (conflicts.length) {
                const problem = `The following timers already exist in ${EXTENSION[to]}`;
                return reject(problem, conflicts, "either database");
            }
            Logger_1.Logger.info(`Migrating ${missing.length + unfinished.length} timer(s) from "${from}" to "${to}" ` +
                `(${copied + legacy.length} copied earlier)`);
            const written = [];
            try {
                for (const timer of missing) {
                    const id = (0, migration_1.copyId)(timer);
                    // Only the database that received a timer last keeps a record of its copy
                    if (await source.hasCopy(id))
                        await source.forgetCopy(id);
                    if (keepSource) {
                        await this.activeStore.beginCopy(id);
                        // Another process may have finished this copy since the scan
                        if (await this.activeStore.hasCopy(id))
                            continue;
                    }
                    const stored = await this.get(timer.kind, timer.name);
                    if (stored)
                        throw new Error(`Cannot copy "${timer.id}": "${to}" already holds "${stored.id}".`);
                    await this.set((0, migration_1.portableTimer)(timer), true);
                    // After a failed write, the record may belong to another process and must stay
                    written.push(timer);
                    await this.verifyCopy(timer);
                }
                if (!keepSource) {
                    // A power failure must not lose the copies once their originals are deleted
                    await this.activeStore.flush();
                    if (!(0, migration_1.sameTimers)(timers, await source.getAll())) {
                        throw new Error(`The timers in "${from}" changed during migration.`);
                    }
                }
            }
            catch (err) {
                Logger_1.Logger.error("Migration stopped:", err);
                await this.undoCopies(source, written);
                return null;
            }
            // All copies are complete, so the next start can finish this part after a failure
            for (const timer of legacy)
                await this.activeStore.recordCopy((0, migration_1.copyId)(timer));
            for (const timer of [...unfinished, ...written]) {
                const id = (0, migration_1.copyId)(timer);
                // Another process may have recorded this copy and finished the timer
                if (keepSource && (await this.activeStore.hasCopy(id)))
                    continue;
                await this.ensureCopy(source, timer);
                // A failed request may still have been applied
                let affected = 1;
                try {
                    if (keepSource)
                        await this.activeStore.recordCopy(id);
                    else
                        affected = (await source.delete(timer.kind, timer.name, timer)).affected;
                }
                finally {
                    if (affected)
                        await this.ensureCopy(source, timer);
                }
                if (!affected)
                    throw new Error(`Could not confirm removal of "${timer.id}" from "${from}".`);
            }
            if (legacy.length) {
                const ids = legacy.map(({ id }) => id).join(", ");
                Logger_1.Logger.warn(`Skipped ${legacy.length} timer(s) copied to "${to}" by an older version (${ids})`);
            }
            if (skipped.length) {
                Logger_1.Logger.warn(`Left ${skipped.length} timer(s) in "${from}" due to newer schemas (${skipped.join(", ")})`);
            }
            const drained = !keepSource && !skipped.length && !copied;
            Logger_1.Logger.info(`Migrated ${written.length} timer(s) to "${to}"`);
            if (!drained) {
                Logger_1.Logger.warn(`"${from}" still holds timers, so this will run again on the next boot. ` +
                    "Remove `migrateFrom` from the options once you are done.");
            }
            return { moved: written.length, skipped, drained };
        }
        catch (err) {
            Logger_1.Logger.error("Migration stopped:", err);
            return null;
        }
        finally {
            await source.destroy().catch(() => undefined);
        }
    }
    /** Sorts the source timers by what the destination already holds. */
    static async planMigration(timers, keepSource) {
        const found = { missing: [], same: [], later: [], replaced: [], conflict: [] };
        const skipped = [];
        let copied = 0;
        for (const timer of timers) {
            if ((timer.version ?? 0) > Timer_1.Timer.SCHEMA_VERSION) {
                skipped.push(timer.id);
                continue;
            }
            const id = (0, migration_1.copyId)(timer);
            if (await this.activeStore.hasCopy(id)) {
                copied++;
                continue;
            }
            // Use the destination's key comparison rules, including database collation
            const state = (0, migration_1.compareCopy)(timer, await this.get(timer.kind, timer.name));
            // A copy that this version did not verify may be damaged
            const damaged = state === "later" && (await this.activeStore.hasCopy(id, true));
            found[damaged ? "conflict" : state].push(timer);
        }
        // Older versions kept no history. A copy that has changed since proves that one of them migrated these timers
        const legacy = keepSource && !copied && found.later.length ? [...found.later, ...found.replaced] : [];
        const conflicts = legacy.length ? found.conflict : [...found.conflict, ...found.later, ...found.replaced];
        return { missing: found.missing, unfinished: found.same, legacy, conflicts, skipped, copied };
    }
    static async verifyCopy(timer) {
        if ((0, migration_1.compareCopy)(timer, await this.get(timer.kind, timer.name)) !== "same") {
            throw new Error(`Could not verify "${timer.id}" in "${this.storage}".`);
        }
    }
    /** Verifies a copy. Writes it again if another process removed it while undoing its own migration. */
    static async ensureCopy(source, timer) {
        const { kind, name } = timer;
        try {
            if (!(await this.get(kind, name)))
                await this.set((0, migration_1.portableTimer)(timer), true);
        }
        catch (err) {
            // Another process may have written the copy first
            if (!(await this.get(kind, name).catch(() => null))) {
                // The original may already be deleted. Return it, so that the next start copies the timer again
                await source.set(timer, true).catch(() => undefined);
                await this.activeStore.forgetCopy((0, migration_1.copyId)(timer)).catch(() => undefined);
                throw err;
            }
        }
        await this.verifyCopy(timer);
    }
    /** Removes the copies written by a failed migration unless another process has completed them. */
    static async undoCopies(source, written) {
        let removed = 0;
        try {
            for (const timer of written) {
                const { kind, name } = timer;
                const completed = async () => (await this.activeStore.hasCopy((0, migration_1.copyId)(timer))) || !(await source.get(kind, name));
                const copy = await this.get(kind, name);
                // Another process may have replaced the copy
                if (copy?.timestamp !== timer.timestamp || (await completed()))
                    continue;
                let affected = 1;
                try {
                    affected = (await this.activeStore.delete(kind, name, copy)).affected;
                }
                finally {
                    // It may have relied on the copy until the deletion, which can be applied even if it fails
                    if (affected && (await completed().catch(() => true))) {
                        affected = 0;
                        await this.ensureCopy(source, timer);
                    }
                }
                removed += affected;
            }
            if (removed)
                Logger_1.Logger.warn(`Removed ${removed} new timer(s) from "${this.storage}"`);
        }
        catch (err) {
            Logger_1.Logger.error(`Could not remove the copies from "${this.storage}". The next start will continue:`, err);
        }
    }
    /** Active store. Throws if no store is open. */
    static get activeStore() {
        if (!this.store)
            throw new Error("The timer database has not been opened yet.");
        // Both built-in stores implement the optional methods
        return this.store;
    }
    /**
     * Closes the store in use.
     */
    static async destroy() {
        await this.store?.destroy();
        this.store = undefined;
        this.storage = undefined;
    }
    /**
     * Returns the stored timer or null if no record exists.
     */
    static async get(kind, name) {
        return await this.activeStore.get(kind, name);
    }
    /**
     * Returns all stored timers.
     */
    static async getAll() {
        return await this.activeStore.getAll();
    }
    /**
     * Returns stored timers of the specified kind.
     */
    static async getAllOf(kind) {
        return await this.activeStore.getAllOf(kind);
    }
    /**
     * Counts all stored timers or only those of the specified kind.
     */
    static async count(kind) {
        return await this.activeStore.count(kind);
    }
    /**
     * Saves a timer, replacing any record with the same ID.
     * @param timer Timer to write.
     * @param insertOnly Reject an existing ID instead of replacing its record.
     */
    static async set(timer, insertOnly = false) {
        await this.activeStore.set(timer, insertOnly);
    }
    /** @internal Saves only the next deadline. Returns false if the record is gone or belongs to a newer timer. */
    static async saveDeadline(timer) {
        return this.activeStore.saveDeadline(timer);
    }
    /** @internal Replaces a record unless it has changed. Returns whether it was replaced. */
    static async replace(expected, record) {
        return this.activeStore.restoreIfUnchanged?.(expected, record);
    }
    /** @internal Undoes a start that failed, expired or was refused, without replacing a later update. */
    static async rollbackStart(timer, previous) {
        if (previous)
            return this.replace(timer, previous);
        return (await this.activeStore.delete(timer.kind, timer.name, timer)).affected === 1;
    }
    /**
     * Deletes a stored timer. Repeats a failed request once after 100 ms, except when SQLite reports a lock.
     * @param timestamp Creation time that the record must have. Omit to delete any record with this name.
     * @returns The deletion result. After a successful repeat, `affected` is always 1.
     * @throws If SQLite reports a lock or the repeat fails too.
     */
    static async delete(kind, name, timestamp) {
        const remove = () => this.activeStore.delete(kind, name, timestamp);
        try {
            return await remove();
        }
        catch (error) {
            // SQLite has already waited for the lock, and a repeat would freeze the bot again
            if (error?.code === "SQLITE_BUSY")
                throw error;
            Logger_1.Logger.error(error);
            // The pool can still return the connection that the server has just closed
            await new Promise((resolve) => setTimeout(resolve, 100));
            await remove();
            // The first request may have deleted the record before it failed
            return { affected: 1 };
        }
    }
    /**
     * Deletes every stored timer.
     */
    static async wipe() {
        await this.activeStore.wipe();
    }
}
exports.Database = Database;
/** Extension required by each storage backend. */
const EXTENSION = {
    forgedb: "forge.db",
    quorieldb: "QuorielDB",
};
/** Package names used in missing dependency errors. */
const INSTALL = {
    forgedb: "@tryforge/forge.db",
    quorieldb: "@quoriel/db",
};
/**
 * Resolves the backend name and defaults to ForgeDB for unknown values.
 * @param storage Requested backend.
 */
function backendOf(storage) {
    return storage === "quorieldb" ? "quorieldb" : "forgedb";
}
/**
 * Extracts the missing module name from a loading error.
 * @param err Error thrown by `require`.
 * @returns Module name or null for other errors.
 */
function missingModule(err) {
    if (!(err instanceof Error) || err.code !== "MODULE_NOT_FOUND")
        return null;
    return /Cannot find module '([^']+)'/.exec(err.message)?.[1] ?? null;
}
/**
 * Loads dependencies only for the selected backend.
 * @param storage Backend to load.
 */
function load(storage) {
    try {
        if (backendOf(storage) === "quorieldb") {
            const { QuorielDBStore } = require("./stores/QuorielDBStore");
            return new QuorielDBStore();
        }
        const { ForgeDBStore } = require("./stores/ForgeDBStore");
        return new ForgeDBStore();
    }
    catch (err) {
        const wanted = missingModule(err) ?? INSTALL[backendOf(storage)];
        throw new Error(`storage: "${storage}" could not be opened. If ${wanted} is not installed, ` +
            `run \`npm i ${wanted}\`.\nThe loader said: ` +
            (err instanceof Error ? err.message : String(err)), { cause: err });
    }
}
//# sourceMappingURL=Database.js.map