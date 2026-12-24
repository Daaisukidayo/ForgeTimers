import assert from "node:assert/strict"
import { join } from "node:path"
import { describe, it } from "node:test"
import { DataSource } from "typeorm"
import { Database, Timer, TimerKind, useTempHome } from "./support/harness"
import type { AnyTimer, ForgeDBStore as PublicStore } from ".."
import { ForgeDBStore, MongoTimerSchema, TimerSchema } from "../structures/stores/ForgeDBStore"

const folder = useTempHome("forgetimers-forgedb")

it("exposes SQL and MongoDB columns through the public store types", () => {
    const schemas: PublicStore["entityManager"] = {
        sqlite: [TimerSchema],
        mysql: [TimerSchema],
        postgres: [TimerSchema],
        mongodb: [MongoTimerSchema],
    }
    const sql: AnyTimer = schemas.sqlite[0]
    assert.equal(sql.options.columns.id?.primary, true)
    assert.equal(sql.options.columns.authorID?.name, "hostID")
    assert.equal(schemas.mongodb[0].options.columns.mongoId?.objectId, true)
})

it("defines MongoDB entities that TypeORM accepts, checked without a server", async () => {
    const { mongodb } = new ForgeDBStore().entityManager
    await new DataSource({ type: "mongodb", entities: mongodb })["buildMetadatas"]()
})

it("rejects a MongoDB wipe without a write acknowledgement", async () => {
    const store = Object.create(ForgeDBStore.prototype, {
        type: { value: "mongodb" },
        timerRepository: { value: { deleteMany: async () => ({ acknowledged: false }) } },
    }) as ForgeDBStore
    await assert.rejects(store.wipe(), /MongoDB did not confirm/)
})

const reminder = () =>
    new Timer({
        name: "reminder",
        kind: TimerKind.timeout,
        code: "$testMark[x]",
        duration: 3_600_000,
        channelID: "chan-1",
    })

it("requires a confirmed MongoDB match even when the update changes no fields", async () => {
    const raw = { acknowledged: true, matchedCount: 1, modifiedCount: 0 }
    const store = Object.create(ForgeDBStore.prototype, {
        type: { value: "mongodb" },
        get: { value: async () => reminder() },
        timerRepository: { value: { update: async () => ({ raw, affected: 0 }) } },
    }) as ForgeDBStore
    await store.set(reminder())
    raw.matchedCount = 0
    await assert.rejects(store.set(reminder()), /MongoDB did not confirm/)
    raw.matchedCount = 1
    raw.acknowledged = false
    await assert.rejects(store.set(reminder()), /MongoDB did not confirm/)
})

describe("opening the store twice", () => {
    it("reopens a connection forge.db kept and handed back destroyed", async () => {
        await Database.use("forgedb")
        await Database.wipe()
        await Database.set(reminder())
        await Database.destroy()

        await Database.use("forgedb")

        assert.ok(await Database.get(TimerKind.timeout, "reminder"), "the reopened store reads nothing")

        await Database.wipe()
    })
})

describe("a row an older version wrote", () => {
    it("still reads back through the schema that replaced the decorators", async () => {
        await Database.use("forgedb")
        await Database.wipe()
        await Database.destroy()

        const sqlite = require("better-sqlite3")(join(folder, "forgedb", "timers.db"))

        sqlite
            .prepare(
                `INSERT INTO timer (id, name, kind, code, path, commandName, version, duration, timestamp,
                    fireAt, guildID, channelID, hostID, messageID, args, vars)
                 VALUES (@id, @name, @kind, @code, @path, @commandName, @version, @duration, @timestamp,
                    @fireAt, @guildID, @channelID, @hostID, @messageID, @args, @vars)`
            )
            .run({
                id: "timeout:legacy",
                name: "legacy",
                kind: TimerKind.timeout,
                code: "$testMark[old]",
                path: null,
                commandName: null,
                version: null,
                duration: 3_600_000,
                timestamp: 1_700_000_000_000,
                fireAt: 1_700_003_600_000,
                guildID: "guild-1",
                channelID: "chan-1",
                hostID: "user-1",
                messageID: "msg-1",
                args: JSON.stringify(["first", "second"]),
                vars: JSON.stringify({ keywords: { k: "v" }, environment: {}, localFunctions: {} }),
            })

        sqlite.close()

        await Database.use("forgedb")
        const back = await Database.get(TimerKind.timeout, "legacy")

        assert.ok(back, "an upgrade must not lose the timers already stored")
        assert.equal(back.code, "$testMark[old]")
        assert.equal(back.fireAt, 1_700_003_600_000)
        assert.equal(back.duration, 3_600_000)
        assert.equal(back.channelID, "chan-1")
        assert.equal(back.authorID, "user-1")
        assert.deepEqual(back.args, ["first", "second"])
        assert.deepEqual(back.vars?.keywords, { k: "v" })

        await Database.wipe()
    })
})

describe("the entity mongo reads", () => {
    it("preserves the missing version of a legacy MongoDB document during migration", async () => {
        const row = { ...reminder(), hostID: "author", _id: "legacy" }
        delete row.version
        const cursor = { limit: () => cursor, next: async () => row, toArray: async () => [row] }
        const repo = { createCursor: () => cursor, deleteOne: async () => ({ acknowledged: true, deletedCount: 1 }) }
        const store = Object.create(ForgeDBStore.prototype, {
            type: { value: "mongodb" },
            source: { value: { getMongoRepository: () => repo } },
        }) as ForgeDBStore
        const [snapshot] = await store.getAll()
        assert.equal(snapshot.version, undefined)
        assert.equal(snapshot.authorID, "author")
        assert.deepEqual(await store.get(snapshot.kind, snapshot.name), snapshot)
        assert.equal((await store.delete(snapshot.kind, snapshot.name, snapshot)).affected, 1)
    })

    it("renames no column, since mongo writes property names and reads column names", () => {
        const renamed = Object.entries(MongoTimerSchema.options.columns)
            .filter(([property, column]) => column?.name !== undefined && column.name !== property)
            .map(([property]) => property)

        assert.deepEqual(renamed, [], "such a column is written under the property and looked for under the column")
    })
})
