"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QuorielDBStore = exports.QUORIEL_TYPE = void 0;
const migration_1 = require("../../functions/migration");
const Timer_1 = require("../Timer");
/** QuorielDB record type for timers. */
exports.QUORIEL_TYPE = "timers";
const COPIES = "timer_copies";
/** Uses the timer ID as the record key. */
const SCHEMA = { type: null, guild: false };
/** Disables QuorielDB's default cache, which never notices changes made by other processes. */
const FLAGS = { cache: false };
/** Returns the key of a timer. LMDB misreads U+0000 to U+0004 in long keys, so U+0005 and a digit replace them. */
// eslint-disable-next-line no-control-regex
const keyOf = (id) => id.replace(/[\u0000-\u0005]/g, (char) => `\u0005${char.charCodeAt(0)}`);
/** Stores timers under a dedicated record type in QuorielDB's LMDB database. */
class QuorielDBStore {
    db;
    handle;
    async init() {
        this.db = load();
        // Registering opens the store without changing the user's configuration
        const handle = this.db.registerDB(exports.QUORIEL_TYPE, SCHEMA, FLAGS);
        if (!handle) {
            throw new Error(`QuorielDB refused the "${exports.QUORIEL_TYPE}" record type.`);
        }
        this.handle = handle;
    }
    async destroy() {
        // Another store may have closed the shared connection already
        const open = this.db?.activeDB().filter((type) => type === exports.QUORIEL_TYPE || type === COPIES);
        if (open?.length)
            await this.db.closeDB(open);
    }
    async upgrade() {
        // LMDB can fail to decode a key of an older version, but it takes any key as bytes
        const bytes = this.handle.openDB(null, { keyEncoding: "binary" });
        this.handle.transactionSync(() => {
            // In reverse, the copy that an older version saved after a restart comes first and replaces the original
            for (const key of [...bytes.getKeys({ reverse: true })]) {
                const row = this.handle.get(key);
                if (!row)
                    continue;
                const id = Timer_1.Timer.idOf(row.kind, row.name);
                const name = Timer_1.Timer.storable(row.name);
                // A bot can keep its own records in this type
                if (Timer_1.Timer.storable(row.id) !== id)
                    continue;
                if (row.name === name && Buffer.from(keyOf(id)).equals(key))
                    continue;
                this.handle.removeSync(key);
                const other = this.handle.get(keyOf(id));
                if (!other || other.timestamp < row.timestamp)
                    this.handle.putSync(keyOf(id), { ...row, id, name });
            }
        });
    }
    async get(kind, name) {
        // Reads in one event turn share a snapshot that can miss changes made by other processes
        this.handle.resetReadTxn();
        // Missing records return an empty object
        const row = this.db.getRecord(exports.QUORIEL_TYPE, keyOf(Timer_1.Timer.idOf(kind, name)));
        return row?.id ? Timer_1.Timer.from(row) : null;
    }
    async getAll() {
        this.handle.resetReadTxn();
        return this.db.rangeDB(exports.QUORIEL_TYPE).map((entry) => Timer_1.Timer.from(entry.value));
    }
    async getAllOf(kind) {
        return (await this.getAll()).filter((timer) => timer.kind === kind);
    }
    async count(kind) {
        this.handle.resetReadTxn();
        // Keys are sorted, and ";" comes right after the ":" that ends the kind
        return this.handle.getKeysCount(kind && { start: `${kind}:`, end: `${kind};` });
    }
    async set(timer, insertOnly = false) {
        const key = keyOf(timer.id);
        if (insertOnly) {
            return this.handle.transactionSync(() => {
                if (this.handle.doesExist(key))
                    throw new Error(`Timer "${timer.id}" already exists.`);
                this.handle.putSync(key, { ...timer });
            });
        }
        // LMDB preserves the original object structure
        await this.db.putRecord(exports.QUORIEL_TYPE, key, { ...timer });
    }
    saveDeadline({ id, timestamp, fireAt }) {
        const key = keyOf(id);
        return this.handle.transaction(() => {
            const row = this.handle.get(key);
            if (row?.timestamp !== timestamp)
                return false;
            this.handle.putSync(key, { ...row, fireAt });
            return true;
        });
    }
    async delete(kind, name, expected) {
        const key = keyOf(Timer_1.Timer.idOf(kind, name));
        if (typeof expected === "object") {
            return this.handle.transactionSync(() => {
                const row = this.handle.get(key);
                if (!row || !(0, migration_1.sameTimer)(expected, Timer_1.Timer.from(row)))
                    return { affected: 0 };
                return { affected: Number(this.handle.removeSync(key)) };
            });
        }
        if (expected !== undefined) {
            return this.handle.transaction(() => {
                const row = this.handle.get(key);
                return { affected: Number(row?.timestamp === expected && this.handle.removeSync(key)) };
            });
        }
        this.handle.resetReadTxn();
        if (!this.db.existsRecord(exports.QUORIEL_TYPE, key))
            return { affected: 0 };
        await this.db.removeRecord(exports.QUORIEL_TYPE, key);
        return { affected: 1 };
    }
    async restoreIfUnchanged(expected, previous) {
        if (expected.id !== previous.id)
            return false;
        const key = keyOf(expected.id);
        return this.handle.transactionSync(() => {
            const row = this.handle.get(key);
            if (!row || !(0, migration_1.sameTimer)(expected, Timer_1.Timer.from(row)))
                return false;
            this.handle.putSync(key, { ...previous });
            return true;
        });
    }
    async flush() {
        await this.handle.flushed;
    }
    copyStore() {
        const db = this.db.registerDB(COPIES, SCHEMA, FLAGS);
        if (!db)
            throw new Error("QuorielDB could not open the migration records.");
        db.resetReadTxn();
        return db;
    }
    async hasCopy(id, pending = false) {
        const copy = this.copyStore().get(id);
        return !!copy && copy.copied === !pending;
    }
    async beginCopy(id) {
        const db = this.copyStore();
        db.transactionSync(() => {
            if (!db.doesExist(id))
                db.putSync(id, { copied: false });
        });
    }
    async recordCopy(id) {
        await this.copyStore().put(id, { copied: true });
    }
    async forgetCopy(id) {
        await this.copyStore().remove(id);
    }
    async wipe() {
        this.handle.resetReadTxn();
        // Before lmdb 3.5.10, clearAsync damages a store that has never held a record
        await Promise.all(this.db.keysDB(exports.QUORIEL_TYPE).map((key) => this.db.removeRecord(exports.QUORIEL_TYPE, key)));
    }
}
exports.QuorielDBStore = QuorielDBStore;
function load() {
    try {
        return require("@quoriel/db");
    }
    catch {
        throw new Error('storage: "quorieldb" needs the QuorielDB extension. Install it with `npm i @quoriel/db lmdb`.');
    }
}
//# sourceMappingURL=QuorielDBStore.js.map