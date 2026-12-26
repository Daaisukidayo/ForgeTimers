import type * as QuorielDB from "@quoriel/db"
import { sameTimer } from "../../functions/migration"
import { ITimer, Timer, TimerKind } from "../Timer"
import { IDeleteResult, ITimerStore } from "./ITimerStore"

/** QuorielDB record type for timers. */
export const QUORIEL_TYPE = "timers"
const COPIES = "timer_copies"

/** Uses the timer ID as the record key. */
const SCHEMA: QuorielDB.TypeSchema = { type: null, guild: false }

/** Disables QuorielDB's default cache, which never notices changes made by other processes. */
const FLAGS: QuorielDB.DatabaseFlags = { cache: false }

/** Returns the key of a timer. LMDB misreads U+0000 to U+0004 in long keys, so U+0005 and a digit replace them. */
// eslint-disable-next-line no-control-regex
const keyOf = (id: string) => id.replace(/[\u0000-\u0005]/g, (char) => `\u0005${char.charCodeAt(0)}`)

/** Stores timers under a dedicated record type in QuorielDB's LMDB database. */
export class QuorielDBStore implements ITimerStore {
    private db!: typeof QuorielDB
    private handle!: Exclude<ReturnType<typeof QuorielDB.registerDB>, false>

    public async init() {
        this.db = load()

        // Registering opens the store without changing the user's configuration
        const handle = this.db.registerDB(QUORIEL_TYPE, SCHEMA, FLAGS)
        if (!handle) {
            throw new Error(`QuorielDB refused the "${QUORIEL_TYPE}" record type.`)
        }
        this.handle = handle
    }

    public async destroy() {
        // Another store may have closed the shared connection already
        const open = this.db?.activeDB().filter((type) => type === QUORIEL_TYPE || type === COPIES)
        if (open?.length) await this.db.closeDB(open)
    }

    public async upgrade() {
        // LMDB can fail to decode a key of an older version, but it takes any key as bytes
        const bytes = this.handle.openDB(null!, { keyEncoding: "binary" })
        this.handle.transactionSync(() => {
            // In reverse, the copy that an older version saved after a restart comes first and replaces the original
            for (const key of [...bytes.getKeys({ reverse: true })]) {
                const row = this.handle.get(key) as ITimer | undefined
                if (!row) continue
                const id = Timer.idOf(row.kind, row.name)
                const name = Timer.storable(row.name)
                // A bot can keep its own records in this type
                if (Timer.storable(row.id) !== id) continue
                if (row.name === name && Buffer.from(keyOf(id)).equals(key as Uint8Array)) continue

                this.handle.removeSync(key)
                const other = this.handle.get(keyOf(id)) as ITimer | undefined
                if (!other || other.timestamp < row.timestamp) this.handle.putSync(keyOf(id), { ...row, id, name })
            }
        })
    }

    public async get(kind: TimerKind, name: string) {
        // Reads in one event turn share a snapshot that can miss changes made by other processes
        this.handle.resetReadTxn()
        // Missing records return an empty object
        const row = this.db.getRecord(QUORIEL_TYPE, keyOf(Timer.idOf(kind, name)))
        return row?.id ? Timer.from(row as ITimer) : null
    }

    public async getAll() {
        this.handle.resetReadTxn()
        return this.db.rangeDB(QUORIEL_TYPE).map((entry) => Timer.from(entry.value as ITimer))
    }

    public async getAllOf(kind: TimerKind) {
        return (await this.getAll()).filter((timer) => timer.kind === kind)
    }

    public async count(kind?: TimerKind) {
        this.handle.resetReadTxn()
        // Keys are sorted, and ";" comes right after the ":" that ends the kind
        return this.handle.getKeysCount(kind && { start: `${kind}:`, end: `${kind};` })
    }

    public async set(timer: Timer, insertOnly = false) {
        const key = keyOf(timer.id)
        if (insertOnly) {
            return this.handle.transactionSync(() => {
                if (this.handle.doesExist(key)) throw new Error(`Timer "${timer.id}" already exists.`)
                this.handle.putSync(key, { ...timer })
            })
        }
        // LMDB preserves the original object structure
        await this.db.putRecord(QUORIEL_TYPE, key, { ...timer })
    }

    public saveDeadline({ id, timestamp, fireAt }: Timer) {
        const key = keyOf(id)
        return this.handle.transaction(() => {
            const row = this.handle.get(key) as ITimer | undefined
            if (row?.timestamp !== timestamp) return false
            this.handle.putSync(key, { ...row, fireAt })
            return true
        })
    }

    public async delete(kind: TimerKind, name: string, expected?: Timer | number): Promise<IDeleteResult> {
        const key = keyOf(Timer.idOf(kind, name))
        if (typeof expected === "object") {
            return this.handle.transactionSync(() => {
                const row = this.handle.get(key)
                if (!row || !sameTimer(expected, Timer.from(row as ITimer))) return { affected: 0 }
                return { affected: Number(this.handle.removeSync(key)) }
            })
        }
        if (expected !== undefined) {
            return this.handle.transaction(() => {
                const row = this.handle.get(key) as ITimer | undefined
                return { affected: Number(row?.timestamp === expected && this.handle.removeSync(key)) }
            })
        }
        this.handle.resetReadTxn()
        if (!this.db.existsRecord(QUORIEL_TYPE, key)) return { affected: 0 }

        await this.db.removeRecord(QUORIEL_TYPE, key)
        return { affected: 1 }
    }

    public async restoreIfUnchanged(expected: Timer, previous: Timer) {
        if (expected.id !== previous.id) return false
        const key = keyOf(expected.id)
        return this.handle.transactionSync(() => {
            const row = this.handle.get(key)
            if (!row || !sameTimer(expected, Timer.from(row as ITimer))) return false
            this.handle.putSync(key, { ...previous })
            return true
        })
    }

    public async flush() {
        await this.handle.flushed
    }

    private copyStore() {
        const db = this.db.registerDB(COPIES, SCHEMA, FLAGS)
        if (!db) throw new Error("QuorielDB could not open the migration records.")
        db.resetReadTxn()
        return db
    }

    public async hasCopy(id: string, pending = false) {
        const copy = this.copyStore().get(id)
        return !!copy && copy.copied === !pending
    }

    public async beginCopy(id: string) {
        const db = this.copyStore()
        db.transactionSync(() => {
            if (!db.doesExist(id)) db.putSync(id, { copied: false })
        })
    }

    public async recordCopy(id: string) {
        await this.copyStore().put(id, { copied: true })
    }

    public async forgetCopy(id: string) {
        await this.copyStore().remove(id)
    }

    public async wipe() {
        this.handle.resetReadTxn()
        // Before lmdb 3.5.10, clearAsync damages a store that has never held a record
        await Promise.all(this.db.keysDB(QUORIEL_TYPE).map((key) => this.db.removeRecord(QUORIEL_TYPE, key)))
    }
}

function load(): typeof QuorielDB {
    try {
        return require("@quoriel/db") as typeof QuorielDB
    } catch {
        throw new Error('storage: "quorieldb" needs the QuorielDB extension. Install it with `npm i @quoriel/db lmdb`.')
    }
}
