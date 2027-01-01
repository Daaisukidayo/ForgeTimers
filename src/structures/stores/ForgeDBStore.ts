import { DataBaseManager } from "@tryforge/forge.db"
import { sameTimer } from "../../functions/migration"
import { DataSource, EntitySchema, EntitySchemaColumnOptions, MongoRepository } from "typeorm"
import { ITimer, MongoTimer, Timer, TimerKind } from "../Timer"
import type { IDeleteResult } from "./ITimerStore"
import type { IForgeDBStore } from "./IForgeDBStore"
import { Logger } from "../@internal/Logger"

/** Timestamps in milliseconds need bigint columns, which the MySQL and PostgreSQL drivers return as strings. */
const numeric = {
    to: (value?: number) => value,
    from: (value?: string | number | null) => (value === null || value === undefined ? value : Number(value)),
}

/** Shared by both entities. */
const columns: Record<string, EntitySchemaColumnOptions> = {
    id: { type: String, primary: true },
    name: { type: String },
    kind: { type: "varchar" },
    code: { type: "text" },
    path: { type: "text", nullable: true },
    commandName: { type: "text", nullable: true },
    version: { type: "int", nullable: true },
    duration: { type: "bigint", transformer: numeric },
    cron: { type: "text", nullable: true },
    timezone: { type: "varchar", nullable: true },
    timestamp: { type: "bigint", transformer: numeric },
    fireAt: { type: "bigint", transformer: numeric },
    pausedAt: { type: "bigint", nullable: true, transformer: numeric },
    guildID: { type: "varchar", nullable: true },
    channelID: { type: "varchar", nullable: true },
    authorID: { type: "varchar", nullable: true },
    messageID: { type: "varchar", nullable: true },
    args: { type: "simple-json", nullable: true },
    config: { type: "simple-json", nullable: true },
    data: { type: "text", nullable: true },
    vars: { type: "simple-json", nullable: true },
}

export const TimerSchema = new EntitySchema<ITimer>({
    name: "Timer",
    tableName: "timer",
    target: Timer,
    columns: { ...columns, authorID: { ...columns.authorID, name: "hostID" } },
})

export const MongoTimerSchema = new EntitySchema<MongoTimer>({
    name: "MongoTimer",
    tableName: "mongo_timer",
    target: MongoTimer,
    columns: {
        mongoId: { type: String, objectId: true },
        ...columns,
        hostID: { type: "varchar", nullable: true },
    },
})

export type AnyTimer = EntitySchema<ITimer> | EntitySchema<MongoTimer>

const copies = new EntitySchema<{ id: string; pending: boolean }>({
    name: "TimerCopy",
    tableName: "timer_copy",
    columns: { id: { type: String, primary: true }, pending: { type: Boolean, default: false } },
})

const mongoCopies = new EntitySchema<{ id: string; pending: boolean }>({
    name: "MongoTimerCopy",
    tableName: "timer_copy",
    columns: { id: { type: String, objectId: true, primary: true }, pending: { type: Boolean } },
})

/** Stores timers in the SQLite, PostgreSQL, MySQL or MongoDB database configured for ForgeDB. */
export class ForgeDBStore extends DataBaseManager implements IForgeDBStore {
    public database = "timers.db"

    public entityManager = {
        sqlite: [TimerSchema, copies],
        mongodb: [MongoTimerSchema, mongoCopies],
        mysql: [TimerSchema, copies],
        postgres: [TimerSchema, copies],
    }

    private readonly connecting: Promise<DataSource>

    private source!: DataSource
    private entity!: AnyTimer

    constructor() {
        super()
        this.connecting = this.getDB()
    }

    public async init() {
        this.source = await this.connecting

        // The ForgeDB cache can return a closed DataSource
        if (!this.source.isInitialized) await this.source.initialize()

        const driver = this.type ?? "better-sqlite3"
        const key = driver === "better-sqlite3" ? "sqlite" : driver
        this.entity = this.entityManager[key][0]

        if (key === "sqlite") await this.enableWAL()
    }

    private async enableWAL() {
        try {
            await this.source.query("PRAGMA journal_mode = WAL")
        } catch (err) {
            // Network shares and read-only directories may reject this setting
            Logger.warn(
                `Could not put ${this.database} in write-ahead mode: ${err instanceof Error ? err.message : String(err)}`
            )
        }
    }

    public async upgrade() {
        if (this.source.options.type === "better-sqlite3") {
            // On Node.js 22, half an emoji reached SQLite unchanged, and no parameter matches such an ID.
            // GLOB reads that half as U+FFFD. The characters removed first are valid and would match as well
            const rest = "replace(replace(replace(id, '\ufffd', ''), '\ufffe', ''), '\uffff', '')"
            await this.source.query(`UPDATE timer SET id = '\ufffd' || rowid WHERE ${rest} GLOB '*\ufffd*'`)
        }

        // In reverse, the copy that an older version saved after a restart comes first and replaces the original
        for (const old of (await this.getAll()).reverse()) {
            const id = Timer.idOf(old.kind, old.name)
            const name = Timer.storable(old.name)
            // MongoDB can hold documents that are not timers. An update without an ID would change all of them
            if (!old.id || !old.name || name === old.name) continue

            const other = id === old.id ? null : await this.get(old.kind, name)
            if (other && other.timestamp >= old.timestamp) {
                await this.timerRepository.delete({ id: old.id })
                continue
            }
            if (other) await this.timerRepository.delete({ id, timestamp: other.timestamp })
            // Another process may have renamed or finished this timer already, so this must not add a record
            await this.timerRepository.update({ id: old.id }, { id, name })
        }
    }

    public async destroy() {
        if (this.source?.isInitialized) await this.source.destroy()
    }

    private get timerRepository() {
        return this.source.getRepository(this.entity)
    }

    private mongoRows(filter: { id?: string; kind?: TimerKind }) {
        return this.source.getMongoRepository(MongoTimer).createCursor<ITimer & { _id: unknown }>(filter)
    }

    private static fromMongo({ _id, ...row }: ITimer & { _id: unknown }) {
        // The constructor would give legacy documents the current variable schema version
        return Object.assign(Timer.from(row), { mongoId: _id })
    }

    public async get(kind: TimerKind, name: string) {
        const id = Timer.idOf(kind, name)
        if (this.type === "mongodb") {
            const row = await this.mongoRows({ id }).limit(1).next()
            return row ? ForgeDBStore.fromMongo(row) : null
        }
        return this.timerRepository.findOneBy({ id }) as Promise<Timer | null>
    }

    public async getAll() {
        if (this.type === "mongodb") return (await this.mongoRows({}).toArray()).map(ForgeDBStore.fromMongo)
        return this.timerRepository.find() as Promise<Timer[]>
    }

    public async getAllOf(kind: TimerKind) {
        if (this.type === "mongodb") return (await this.mongoRows({ kind }).toArray()).map(ForgeDBStore.fromMongo)
        return this.timerRepository.findBy({ kind }) as Promise<Timer[]>
    }

    public async count(kind?: TimerKind) {
        const filter = kind ? { kind } : {}
        if (this.type === "mongodb") return this.source.getMongoRepository(MongoTimer).countDocuments(filter)
        return this.timerRepository.countBy(filter)
    }

    public async set(timer: Timer, insertOnly = false) {
        // TypeORM skips undefined fields when replacing a row
        const row = Object.assign(Object.create(Object.getPrototypeOf(timer)), timer, {
            args: timer.args ?? null,
            vars: timer.vars ?? null,
        }) as Timer
        if (insertOnly) {
            if (this.type === "mongodb") {
                const repo = this.source.getMongoRepository(MongoTimer)
                await repo.createCollectionIndex({ id: 1 }, { unique: true })
                const result = await repo.insertOne({ ...row })
                if (!result.acknowledged) throw new Error(`MongoDB did not confirm the insert of "${row.id}".`)
            } else {
                await this.timerRepository.insert(row as never)
            }
            return
        }
        if (this.type === "mongodb") {
            const existing = await this.get(timer.kind, timer.name)

            if (existing) {
                // Legacy documents also carry the author under hostID
                const update = { ...row, hostID: null } as Partial<MongoTimer> & { _id?: unknown }
                delete update.mongoId
                delete update._id
                const { raw } = await this.timerRepository.update({ id: existing.id }, update as never)
                // An unchanged document still matches even when modifiedCount is zero
                if (!raw?.acknowledged || raw.matchedCount === 0)
                    throw new Error(`MongoDB did not confirm the update of "${existing.id}".`)
                return
            }
        }

        // On SQLite, a transaction here would also hold writes of other timers and lose them if the process stops
        await this.timerRepository.save(row, { transaction: false })
    }

    public async saveDeadline({ id, timestamp, fireAt }: Timer) {
        const { affected, raw } = await this.timerRepository.update({ id, timestamp }, { fireAt })
        if (this.type !== "mongodb") return affected === 1
        if (!raw?.acknowledged) throw new Error(`MongoDB did not confirm the update of "${id}".`)
        // Two processes can insert the same timer because only migrations create a unique index
        return raw.matchedCount > 0
    }

    public async delete(kind: TimerKind, name: string, expected?: Timer | number): Promise<IDeleteResult> {
        const id = Timer.idOf(kind, name)
        if (typeof expected === "object")
            return { affected: id === expected.id ? Number(await this.changeIfUnchanged(expected)) : 0 }
        const result = await this.timerRepository.delete(expected === undefined ? { id } : { id, timestamp: expected })
        return { affected: result.affected ?? 0 }
    }

    public async restoreIfUnchanged(expected: Timer, previous: Timer) {
        return expected.id === previous.id && this.changeIfUnchanged(expected, previous)
    }

    private async changeIfUnchanged(expected: Timer, previous?: Timer): Promise<boolean> {
        const { id } = expected
        if (this.type === "mongodb") {
            const repo = this.source.getMongoRepository(MongoTimer)
            const row = await this.mongoRows({ id }).limit(1).next()
            if (!row || !sameTimer(expected, ForgeDBStore.fromMongo(row))) return false
            // Include missing fields in the comparison by matching the entire BSON document
            const filter = { _id: row._id, $expr: { $eq: ["$$ROOT", { $literal: row }] } }
            if (previous) {
                const replacement = { ...previous } as Partial<MongoTimer>
                delete replacement.mongoId
                const result = await repo.replaceOne(filter, replacement)
                return result.acknowledged && result.matchedCount === 1
            }
            const result = await repo.deleteOne(filter)
            return result.acknowledged && result.deletedCount === 1
        }
        if (this.type !== "mysql" && this.type !== "postgres") {
            // On SQLite, a transaction would also hold writes of other timers, so the write itself compares the record
            const repo = this.source.getRepository(Timer)
            const query = previous
                ? repo
                      .createQueryBuilder()
                      .update()
                      .set(previous as never)
                : repo.createQueryBuilder().delete()
            for (const column of repo.metadata.columns) {
                const value = this.source.driver.preparePersistentValue(column.getEntityValue(expected) ?? null, column)
                query.andWhere(`"${column.databaseName}" IS :${column.propertyName}`, { [column.propertyName]: value })
            }
            return (await query.execute()).affected === 1
        }
        return this.source.transaction(async (manager) => {
            const repo = manager.getRepository(Timer)
            const current = await repo.findOne({ where: { id }, lock: { mode: "pessimistic_write" } })
            if (!sameTimer(expected, current)) return false
            if (previous) return (await repo.update({ id }, previous as never)).affected === 1
            return (await repo.delete({ id })).affected === 1
        })
    }

    public async flush() {
        // Only better-sqlite3 in write-ahead mode leaves completed writes unsynced until the next checkpoint
        if (this.source.options.type === "better-sqlite3") await this.source.query("PRAGMA wal_checkpoint(FULL)")
    }

    public async hasCopy(id: string, pending = false) {
        if (this.type === "mongodb") {
            const copy = await this.source
                .getMongoRepository(mongoCopies)
                .createCursor<{ pending?: boolean }>({ _id: id } as never)
                .next()
            return !!copy && (copy.pending === true) === pending
        }
        return this.source.getRepository(copies).existsBy({ id, pending })
    }

    public async beginCopy(id: string) {
        if (this.type === "mongodb") {
            const result = await this.source
                .getMongoRepository(mongoCopies)
                .updateOne({ _id: id }, { $setOnInsert: { pending: true } }, { upsert: true })
            if (!result.acknowledged) throw new Error("MongoDB did not confirm the pending migration record.")
        } else {
            await this.source
                .getRepository(copies)
                .createQueryBuilder()
                .insert()
                .values({ id, pending: true })
                .orIgnore()
                .execute()
        }
    }

    public async recordCopy(id: string) {
        if (this.type === "mongodb") {
            const result = await this.source
                .getMongoRepository(mongoCopies)
                .updateOne({ _id: id }, { $set: { pending: false } }, { upsert: true })
            if (!result.acknowledged) throw new Error("MongoDB did not confirm the migration record.")
        } else {
            await this.source.getRepository(copies).upsert({ id, pending: false }, ["id"])
        }
    }

    public async forgetCopy(id: string) {
        if (this.type === "mongodb") {
            const result = await this.source.getMongoRepository(mongoCopies).deleteOne({ _id: id })
            if (!result.acknowledged) throw new Error("MongoDB did not confirm deletion of the migration record.")
        } else {
            await this.source.getRepository(copies).delete({ id })
        }
    }

    public async wipe() {
        // The inherited SQL deleteAll method generates a query MongoDB cannot execute
        if (this.type === "mongodb") {
            const result = await (this.timerRepository as unknown as MongoRepository<ITimer>).deleteMany({})
            if (!result.acknowledged) throw new Error("MongoDB did not confirm deletion of the timers.")
            return
        }

        await this.timerRepository.deleteAll()
    }
}
