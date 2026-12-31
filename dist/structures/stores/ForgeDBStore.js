"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForgeDBStore = exports.MongoTimerSchema = exports.TimerSchema = void 0;
const forge_db_1 = require("@tryforge/forge.db");
const migration_1 = require("../../functions/migration");
const typeorm_1 = require("typeorm");
const Timer_1 = require("../Timer");
const Logger_1 = require("../@internal/Logger");
/** Timestamps in milliseconds need bigint columns, which the MySQL and PostgreSQL drivers return as strings. */
const numeric = {
    to: (value) => value,
    from: (value) => (value === null || value === undefined ? value : Number(value)),
};
/** Shared by both entities. */
const columns = {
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
};
exports.TimerSchema = new typeorm_1.EntitySchema({
    name: "Timer",
    tableName: "timer",
    target: Timer_1.Timer,
    columns: { ...columns, authorID: { ...columns.authorID, name: "hostID" } },
});
exports.MongoTimerSchema = new typeorm_1.EntitySchema({
    name: "MongoTimer",
    tableName: "mongo_timer",
    target: Timer_1.MongoTimer,
    columns: {
        mongoId: { type: String, objectId: true },
        ...columns,
        hostID: { type: "varchar", nullable: true },
    },
});
const copies = new typeorm_1.EntitySchema({
    name: "TimerCopy",
    tableName: "timer_copy",
    columns: { id: { type: String, primary: true }, pending: { type: Boolean, default: false } },
});
const mongoCopies = new typeorm_1.EntitySchema({
    name: "MongoTimerCopy",
    tableName: "timer_copy",
    columns: { id: { type: String, objectId: true, primary: true }, pending: { type: Boolean } },
});
/** Stores timers in the SQLite, PostgreSQL, MySQL or MongoDB database configured for ForgeDB. */
class ForgeDBStore extends forge_db_1.DataBaseManager {
    database = "timers.db";
    entityManager = {
        sqlite: [exports.TimerSchema, copies],
        mongodb: [exports.MongoTimerSchema, mongoCopies],
        mysql: [exports.TimerSchema, copies],
        postgres: [exports.TimerSchema, copies],
    };
    connecting;
    source;
    entity;
    constructor() {
        super();
        this.connecting = this.getDB();
    }
    async init() {
        this.source = await this.connecting;
        // The ForgeDB cache can return a closed DataSource
        if (!this.source.isInitialized)
            await this.source.initialize();
        const driver = this.type ?? "better-sqlite3";
        const key = driver === "better-sqlite3" ? "sqlite" : driver;
        this.entity = this.entityManager[key][0];
        if (key === "sqlite")
            await this.enableWAL();
    }
    async enableWAL() {
        try {
            await this.source.query("PRAGMA journal_mode = WAL");
        }
        catch (err) {
            // Network shares and read-only directories may reject this setting
            Logger_1.Logger.warn(`Could not put ${this.database} in write-ahead mode: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    async upgrade() {
        if (this.source.options.type === "better-sqlite3") {
            // On Node.js 22, half an emoji reached SQLite unchanged, and no parameter matches such an ID.
            // GLOB reads that half as U+FFFD. The characters removed first are valid and would match as well
            const rest = "replace(replace(replace(id, '\ufffd', ''), '\ufffe', ''), '\uffff', '')";
            await this.source.query(`UPDATE timer SET id = '\ufffd' || rowid WHERE ${rest} GLOB '*\ufffd*'`);
        }
        // In reverse, the copy that an older version saved after a restart comes first and replaces the original
        for (const old of (await this.getAll()).reverse()) {
            const id = Timer_1.Timer.idOf(old.kind, old.name);
            const name = Timer_1.Timer.storable(old.name);
            // MongoDB can hold documents that are not timers. An update without an ID would change all of them
            if (!old.id || !old.name || name === old.name)
                continue;
            const other = id === old.id ? null : await this.get(old.kind, name);
            if (other && other.timestamp >= old.timestamp) {
                await this.timerRepository.delete({ id: old.id });
                continue;
            }
            if (other)
                await this.timerRepository.delete({ id, timestamp: other.timestamp });
            // Another process may have renamed or finished this timer already, so this must not add a record
            await this.timerRepository.update({ id: old.id }, { id, name });
        }
    }
    async destroy() {
        if (this.source?.isInitialized)
            await this.source.destroy();
    }
    get timerRepository() {
        return this.source.getRepository(this.entity);
    }
    mongoRows(filter) {
        return this.source.getMongoRepository(Timer_1.MongoTimer).createCursor(filter);
    }
    static fromMongo({ _id, ...row }) {
        // The constructor would give legacy documents the current variable schema version
        return Object.assign(Timer_1.Timer.from(row), { mongoId: _id });
    }
    async get(kind, name) {
        const id = Timer_1.Timer.idOf(kind, name);
        if (this.type === "mongodb") {
            const row = await this.mongoRows({ id }).limit(1).next();
            return row ? ForgeDBStore.fromMongo(row) : null;
        }
        return this.timerRepository.findOneBy({ id });
    }
    async getAll() {
        if (this.type === "mongodb")
            return (await this.mongoRows({}).toArray()).map(ForgeDBStore.fromMongo);
        return this.timerRepository.find();
    }
    async getAllOf(kind) {
        if (this.type === "mongodb")
            return (await this.mongoRows({ kind }).toArray()).map(ForgeDBStore.fromMongo);
        return this.timerRepository.findBy({ kind });
    }
    async count(kind) {
        const filter = kind ? { kind } : {};
        if (this.type === "mongodb")
            return this.source.getMongoRepository(Timer_1.MongoTimer).countDocuments(filter);
        return this.timerRepository.countBy(filter);
    }
    async set(timer, insertOnly = false) {
        // TypeORM skips undefined fields when replacing a row
        const row = Object.assign(Object.create(Object.getPrototypeOf(timer)), timer, {
            args: timer.args ?? null,
            vars: timer.vars ?? null,
        });
        if (insertOnly) {
            if (this.type === "mongodb") {
                const repo = this.source.getMongoRepository(Timer_1.MongoTimer);
                await repo.createCollectionIndex({ id: 1 }, { unique: true });
                const result = await repo.insertOne({ ...row });
                if (!result.acknowledged)
                    throw new Error(`MongoDB did not confirm the insert of "${row.id}".`);
            }
            else {
                await this.timerRepository.insert(row);
            }
            return;
        }
        if (this.type === "mongodb") {
            const existing = await this.get(timer.kind, timer.name);
            if (existing) {
                // Legacy documents also carry the author under hostID
                const update = { ...row, hostID: null };
                delete update.mongoId;
                delete update._id;
                const { raw } = await this.timerRepository.update({ id: existing.id }, update);
                // An unchanged document still matches even when modifiedCount is zero
                if (!raw?.acknowledged || raw.matchedCount === 0)
                    throw new Error(`MongoDB did not confirm the update of "${existing.id}".`);
                return;
            }
        }
        // On SQLite, a transaction here would also hold writes of other timers and lose them if the process stops
        await this.timerRepository.save(row, { transaction: false });
    }
    async saveDeadline({ id, timestamp, fireAt }) {
        const { affected, raw } = await this.timerRepository.update({ id, timestamp }, { fireAt });
        if (this.type !== "mongodb")
            return affected === 1;
        if (!raw?.acknowledged)
            throw new Error(`MongoDB did not confirm the update of "${id}".`);
        // Two processes can insert the same timer because only migrations create a unique index
        return raw.matchedCount > 0;
    }
    async delete(kind, name, expected) {
        const id = Timer_1.Timer.idOf(kind, name);
        if (typeof expected === "object")
            return { affected: id === expected.id ? Number(await this.changeIfUnchanged(expected)) : 0 };
        const result = await this.timerRepository.delete(expected === undefined ? { id } : { id, timestamp: expected });
        return { affected: result.affected ?? 0 };
    }
    async restoreIfUnchanged(expected, previous) {
        return expected.id === previous.id && this.changeIfUnchanged(expected, previous);
    }
    async changeIfUnchanged(expected, previous) {
        const { id } = expected;
        if (this.type === "mongodb") {
            const repo = this.source.getMongoRepository(Timer_1.MongoTimer);
            const row = await this.mongoRows({ id }).limit(1).next();
            if (!row || !(0, migration_1.sameTimer)(expected, ForgeDBStore.fromMongo(row)))
                return false;
            // Include missing fields in the comparison by matching the entire BSON document
            const filter = { _id: row._id, $expr: { $eq: ["$$ROOT", { $literal: row }] } };
            if (previous) {
                const replacement = { ...previous };
                delete replacement.mongoId;
                const result = await repo.replaceOne(filter, replacement);
                return result.acknowledged && result.matchedCount === 1;
            }
            const result = await repo.deleteOne(filter);
            return result.acknowledged && result.deletedCount === 1;
        }
        if (this.type !== "mysql" && this.type !== "postgres") {
            // On SQLite, a transaction would also hold writes of other timers, so the write itself compares the record
            const repo = this.source.getRepository(Timer_1.Timer);
            const query = previous
                ? repo
                    .createQueryBuilder()
                    .update()
                    .set(previous)
                : repo.createQueryBuilder().delete();
            for (const column of repo.metadata.columns) {
                const value = this.source.driver.preparePersistentValue(column.getEntityValue(expected) ?? null, column);
                query.andWhere(`"${column.databaseName}" IS :${column.propertyName}`, { [column.propertyName]: value });
            }
            return (await query.execute()).affected === 1;
        }
        return this.source.transaction(async (manager) => {
            const repo = manager.getRepository(Timer_1.Timer);
            const current = await repo.findOne({ where: { id }, lock: { mode: "pessimistic_write" } });
            if (!(0, migration_1.sameTimer)(expected, current))
                return false;
            if (previous)
                return (await repo.update({ id }, previous)).affected === 1;
            return (await repo.delete({ id })).affected === 1;
        });
    }
    async flush() {
        // Only better-sqlite3 in write-ahead mode leaves completed writes unsynced until the next checkpoint
        if (this.source.options.type === "better-sqlite3")
            await this.source.query("PRAGMA wal_checkpoint(FULL)");
    }
    async hasCopy(id, pending = false) {
        if (this.type === "mongodb") {
            const copy = await this.source
                .getMongoRepository(mongoCopies)
                .createCursor({ _id: id })
                .next();
            return !!copy && (copy.pending === true) === pending;
        }
        return this.source.getRepository(copies).existsBy({ id, pending });
    }
    async beginCopy(id) {
        if (this.type === "mongodb") {
            const result = await this.source
                .getMongoRepository(mongoCopies)
                .updateOne({ _id: id }, { $setOnInsert: { pending: true } }, { upsert: true });
            if (!result.acknowledged)
                throw new Error("MongoDB did not confirm the pending migration record.");
        }
        else {
            await this.source
                .getRepository(copies)
                .createQueryBuilder()
                .insert()
                .values({ id, pending: true })
                .orIgnore()
                .execute();
        }
    }
    async recordCopy(id) {
        if (this.type === "mongodb") {
            const result = await this.source
                .getMongoRepository(mongoCopies)
                .updateOne({ _id: id }, { $set: { pending: false } }, { upsert: true });
            if (!result.acknowledged)
                throw new Error("MongoDB did not confirm the migration record.");
        }
        else {
            await this.source.getRepository(copies).upsert({ id, pending: false }, ["id"]);
        }
    }
    async forgetCopy(id) {
        if (this.type === "mongodb") {
            const result = await this.source.getMongoRepository(mongoCopies).deleteOne({ _id: id });
            if (!result.acknowledged)
                throw new Error("MongoDB did not confirm deletion of the migration record.");
        }
        else {
            await this.source.getRepository(copies).delete({ id });
        }
    }
    async wipe() {
        // The inherited SQL deleteAll method generates a query MongoDB cannot execute
        if (this.type === "mongodb") {
            const result = await this.timerRepository.deleteMany({});
            if (!result.acknowledged)
                throw new Error("MongoDB did not confirm deletion of the timers.");
            return;
        }
        await this.timerRepository.deleteAll();
    }
}
exports.ForgeDBStore = ForgeDBStore;
//# sourceMappingURL=ForgeDBStore.js.map