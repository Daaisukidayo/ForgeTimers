"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const typeorm_1 = require("typeorm");
const harness_1 = require("./support/harness");
const ForgeDBStore_1 = require("../structures/stores/ForgeDBStore");
const folder = (0, harness_1.useTempHome)("forgetimers-forgedb");
(0, node_test_1.it)("exposes SQL and MongoDB columns through the public store types", () => {
    const schemas = {
        sqlite: [ForgeDBStore_1.TimerSchema],
        mysql: [ForgeDBStore_1.TimerSchema],
        postgres: [ForgeDBStore_1.TimerSchema],
        mongodb: [ForgeDBStore_1.MongoTimerSchema],
    };
    const sql = schemas.sqlite[0];
    strict_1.default.equal(sql.options.columns.id?.primary, true);
    strict_1.default.equal(sql.options.columns.authorID?.name, "hostID");
    strict_1.default.equal(schemas.mongodb[0].options.columns.mongoId?.objectId, true);
});
(0, node_test_1.it)("defines MongoDB entities that TypeORM accepts, checked without a server", async () => {
    const { mongodb } = new ForgeDBStore_1.ForgeDBStore().entityManager;
    await new typeorm_1.DataSource({ type: "mongodb", entities: mongodb })["buildMetadatas"]();
});
(0, node_test_1.it)("rejects a MongoDB wipe without a write acknowledgement", async () => {
    const store = Object.create(ForgeDBStore_1.ForgeDBStore.prototype, {
        type: { value: "mongodb" },
        timerRepository: { value: { deleteMany: async () => ({ acknowledged: false }) } },
    });
    await strict_1.default.rejects(store.wipe(), /MongoDB did not confirm/);
});
const reminder = () => new harness_1.Timer({
    name: "reminder",
    kind: harness_1.TimerKind.timeout,
    code: "$testMark[x]",
    duration: 3_600_000,
    channelID: "chan-1",
});
(0, node_test_1.it)("requires a confirmed MongoDB match even when the update changes no fields", async () => {
    const raw = { acknowledged: true, matchedCount: 1, modifiedCount: 0 };
    const store = Object.create(ForgeDBStore_1.ForgeDBStore.prototype, {
        type: { value: "mongodb" },
        get: { value: async () => reminder() },
        timerRepository: { value: { update: async () => ({ raw, affected: 0 }) } },
    });
    await store.set(reminder());
    raw.matchedCount = 0;
    await strict_1.default.rejects(store.set(reminder()), /MongoDB did not confirm/);
    raw.matchedCount = 1;
    raw.acknowledged = false;
    await strict_1.default.rejects(store.set(reminder()), /MongoDB did not confirm/);
});
(0, node_test_1.describe)("opening the store twice", () => {
    (0, node_test_1.it)("reopens a connection forge.db kept and handed back destroyed", async () => {
        await harness_1.Database.use("forgedb");
        await harness_1.Database.wipe();
        await harness_1.Database.set(reminder());
        await harness_1.Database.destroy();
        await harness_1.Database.use("forgedb");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder"), "the reopened store reads nothing");
        await harness_1.Database.wipe();
    });
});
(0, node_test_1.describe)("a row an older version wrote", () => {
    (0, node_test_1.it)("still reads back through the schema that replaced the decorators", async () => {
        await harness_1.Database.use("forgedb");
        await harness_1.Database.wipe();
        await harness_1.Database.destroy();
        const sqlite = require("better-sqlite3")((0, node_path_1.join)(folder, "forgedb", "timers.db"));
        sqlite
            .prepare(`INSERT INTO timer (id, name, kind, code, path, commandName, version, duration, timestamp,
                    fireAt, guildID, channelID, hostID, messageID, args, vars)
                 VALUES (@id, @name, @kind, @code, @path, @commandName, @version, @duration, @timestamp,
                    @fireAt, @guildID, @channelID, @hostID, @messageID, @args, @vars)`)
            .run({
            id: "timeout:legacy",
            name: "legacy",
            kind: harness_1.TimerKind.timeout,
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
        });
        sqlite.close();
        await harness_1.Database.use("forgedb");
        const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "legacy");
        strict_1.default.ok(back, "an upgrade must not lose the timers already stored");
        strict_1.default.equal(back.code, "$testMark[old]");
        strict_1.default.equal(back.fireAt, 1_700_003_600_000);
        strict_1.default.equal(back.duration, 3_600_000);
        strict_1.default.equal(back.channelID, "chan-1");
        strict_1.default.equal(back.authorID, "user-1");
        strict_1.default.deepEqual(back.args, ["first", "second"]);
        strict_1.default.deepEqual(back.vars?.keywords, { k: "v" });
        await harness_1.Database.wipe();
    });
});
(0, node_test_1.describe)("the entity mongo reads", () => {
    (0, node_test_1.it)("preserves the missing version of a legacy MongoDB document during migration", async () => {
        const row = { ...reminder(), hostID: "author", _id: "legacy" };
        delete row.version;
        const cursor = { limit: () => cursor, next: async () => row, toArray: async () => [row] };
        const repo = { createCursor: () => cursor, deleteOne: async () => ({ acknowledged: true, deletedCount: 1 }) };
        const store = Object.create(ForgeDBStore_1.ForgeDBStore.prototype, {
            type: { value: "mongodb" },
            source: { value: { getMongoRepository: () => repo } },
        });
        const [snapshot] = await store.getAll();
        strict_1.default.equal(snapshot.version, undefined);
        strict_1.default.equal(snapshot.authorID, "author");
        strict_1.default.deepEqual(await store.get(snapshot.kind, snapshot.name), snapshot);
        strict_1.default.equal((await store.delete(snapshot.kind, snapshot.name, snapshot)).affected, 1);
    });
    (0, node_test_1.it)("renames no column, since mongo writes property names and reads column names", () => {
        const renamed = Object.entries(ForgeDBStore_1.MongoTimerSchema.options.columns)
            .filter(([property, column]) => column?.name !== undefined && column.name !== property)
            .map(([property]) => property);
        strict_1.default.deepEqual(renamed, [], "such a column is written under the property and looked for under the column");
    });
});
//# sourceMappingURL=forgedb.test.js.map