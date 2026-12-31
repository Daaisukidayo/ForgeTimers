"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.persistenceSuite = persistenceSuite;
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./harness");
const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000;
/** Databases can misread these names because of control characters or half an emoji. */
const ODD_NAMES = [
    `${"x".repeat(60)}\u0001y`,
    `${"x".repeat(56)}\u0001\u0010abcdefghijkl`,
    "Party \ud83c",
    "Movie \u0001\ud83c",
    `${"x".repeat(59)}\ud83c`,
    `${"x".repeat(60)}\u0001\ud83c`,
];
const sample = () => new harness_1.Timer({
    name: "reminder",
    kind: harness_1.TimerKind.timeout,
    code: "$sendMessage[$channelID;now]",
    duration: NINETY_DAYS,
    channelID: "chan-1",
    guildID: "guild-1",
    authorID: "user-1",
    messageID: "msg-1",
    args: ["first", "second"],
    // Custom text can end with half an emoji too
    data: "payload \ud83c",
    path: "commands/test.js",
    commandName: "test",
    config: { persist: false, maxOverdue: "Infinity", restoredTicksLimit: "Infinity" },
    vars: {
        keywords: { k: "v" },
        environment: { n: 1, nested: { deep: true } },
        localFunctions: {},
        interaction: { id: "5", token: "t" },
    },
});
function persistenceSuite(target) {
    if (target !== "sqlite" && target !== "quoriel" && !process.env[harness_1.DATABASE_ENV[target]]) {
        (0, node_test_1.describe)(`persistence on ${target}`, () => {
            (0, node_test_1.it)(`requires ${harness_1.DATABASE_ENV[target]}`, { skip: true }, () => undefined);
        });
        return;
    }
    (0, node_test_1.describe)(`persistence on ${target}`, () => {
        const storage = target === "quoriel" ? "quorieldb" : "forgedb";
        const reopen = () => harness_1.Database.use(storage);
        let harness;
        (0, node_test_1.before)(async () => (harness = await (0, harness_1.boot)({}, target)));
        (0, node_test_1.beforeEach)(async () => await harness_1.Database.wipe());
        (0, node_test_1.after)(async () => {
            harness.disarm();
            await harness.cleanup();
        });
        (0, node_test_1.it)("preserves concurrent changes at both ends of a migration", async () => {
            const store = harness_1.Database["activeStore"];
            const original = sample();
            await store.set(original, true);
            const snapshot = await store.get(original.kind, original.name);
            strict_1.default.ok(snapshot);
            original.code = "updated";
            await store.set(original);
            await strict_1.default.rejects(store.set(snapshot, true));
            strict_1.default.equal((await store.delete(original.kind, original.name, snapshot)).affected, 0);
            const current = await store.get(original.kind, original.name);
            strict_1.default.equal(current?.code, "updated");
            strict_1.default.equal((await store.delete(original.kind, original.name, current)).affected, 1);
        });
        (0, node_test_1.it)("persists a sharded start after one failed snapshot read", async (t) => {
            const timer = sample();
            t.mock.method(harness_1.Database, "get", async () => {
                throw new Error("Temporary read failure.");
            }, { times: 1 });
            const manager = harness.ext.timersManager;
            try {
                await manager["scheduler"].saveAndScheduleTimer(timer, async () => ({ ran: true }), Date.now() + 5000);
                strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, timer.code);
                strict_1.default.ok(manager.isLive(timer.kind, timer.name));
            }
            finally {
                manager.clear(timer.kind, timer.name);
            }
        });
        (0, node_test_1.it)("runs a sharded timer until its record is deleted", async () => {
            const { client } = harness;
            const manager = harness.ext.timersManager;
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "x", duration: 20 });
            let runs = 0;
            client.shard = { ids: [0], count: 2 };
            try {
                await manager["scheduler"].saveAndScheduleTimer(timer, async () => ({ ran: !!++runs }));
                strict_1.default.ok(await (0, harness_1.waitFor)(() => runs > 2), "the timer does not recognize its record");
                await harness_1.Database.wipe();
                strict_1.default.ok(await (0, harness_1.waitFor)(() => !manager.isLive(timer.kind, timer.name)), "the timer is still active");
                strict_1.default.equal(await harness_1.Database.count(), 0);
            }
            finally {
                manager.clear(timer.kind, timer.name);
                client.shard = null;
            }
        });
        (0, node_test_1.it)("does not run an overdue timeout again if its code stops the process", async () => {
            harness.reset();
            const timer = sample();
            timer.code = "$testMark[$timerExists[timeout;reminder]]$djsEval[ctx.client.timers.standDown()]";
            timer.config = { maxOverdue: "Infinity" };
            await (0, harness_1.persist)(timer, Date.now() - 1000);
            for (let startup = 0; startup < 3; startup++) {
                harness.disarm();
                await harness.ready();
            }
            strict_1.default.deepEqual(harness_1.marks, ["true"]);
            strict_1.default.equal(await harness_1.Database.count(), 0);
        });
        (0, node_test_1.it)("saves the next deadline only if the record still belongs to the timer", async () => {
            const timer = sample();
            await harness_1.Database.set(timer);
            const previous = await harness_1.Database.get(timer.kind, timer.name);
            timer.fireAt += 60_000;
            strict_1.default.equal(await harness_1.Database.saveDeadline(timer), true);
            const saved = await harness_1.Database.get(timer.kind, timer.name);
            strict_1.default.deepEqual({ ...saved }, { ...previous, fireAt: timer.fireAt });
            const replacement = Object.assign(sample(), { timestamp: timer.timestamp + 1 });
            await harness_1.Database.set(replacement);
            strict_1.default.equal(await harness_1.Database.saveDeadline(timer), false);
            strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.fireAt, replacement.fireAt);
            await harness_1.Database.delete(timer.kind, timer.name);
            strict_1.default.equal(await harness_1.Database.saveDeadline(timer), false);
            strict_1.default.equal(await harness_1.Database.count(), 0);
        });
        (0, node_test_1.it)("deletes a record only if it has the given creation time", async () => {
            const timer = sample();
            const { kind, name, timestamp } = timer;
            await harness_1.Database.set(timer);
            strict_1.default.equal((await harness_1.Database.delete(kind, name, timestamp - 1)).affected, 0);
            strict_1.default.equal(await harness_1.Database.count(), 1);
            strict_1.default.equal((await harness_1.Database.delete(kind, name, timestamp)).affected, 1);
            strict_1.default.equal(await harness_1.Database.count(), 0);
            strict_1.default.equal((await harness_1.Database.delete(kind, name, timestamp)).affected, 0);
        });
        (0, node_test_1.it)("undoes an expired start only if its write is still current", async () => {
            const timer = sample();
            await harness_1.Database.set(timer);
            const previous = await harness_1.Database.get(timer.kind, timer.name);
            strict_1.default.ok(previous);
            timer.code = "replacement";
            timer.pausedAt = Date.now();
            await harness_1.Database.set(timer);
            strict_1.default.equal(await harness_1.Database.rollbackStart(timer, previous), true);
            strict_1.default.deepEqual(await harness_1.Database.get(timer.kind, timer.name), previous);
            strict_1.default.equal(await harness_1.Database.rollbackStart(timer, null), false);
            strict_1.default.equal(await harness_1.Database.rollbackStart(timer, previous), false);
            strict_1.default.equal(await harness_1.Database.rollbackStart(previous, null), true);
        });
        (0, node_test_1.it)("keeps copy history separate from timer records", async () => {
            const store = harness_1.Database["activeStore"];
            const id = crypto.randomUUID();
            strict_1.default.equal(await store.hasCopy(id), false);
            await store.beginCopy(id);
            strict_1.default.equal(await store.hasCopy(id, true), true);
            strict_1.default.equal(await store.hasCopy(id), false);
            await store.recordCopy(id);
            await store.beginCopy(id);
            strict_1.default.equal(await store.hasCopy(id, true), false);
            strict_1.default.deepEqual(await store.getAll(), []);
            await store.wipe();
            strict_1.default.equal(await store.hasCopy(id), true);
        });
        (0, node_test_1.it)("forgets unfinished and verified copies", async () => {
            const store = harness_1.Database["activeStore"];
            for (const pending of [true, false]) {
                const id = crypto.randomUUID();
                await store.beginCopy(id);
                if (!pending)
                    await store.recordCopy(id);
                await store.forgetCopy(id);
                strict_1.default.equal(await store.hasCopy(id, pending), false);
                await store.forgetCopy(id);
            }
        });
        (0, node_test_1.it)("clears omitted arguments and variables on replacement", async () => {
            await harness_1.Database.set(sample());
            await harness_1.Database.set(new harness_1.Timer({ name: "reminder", kind: harness_1.TimerKind.timeout, duration: 500, channelID: "chan-1" }));
            const row = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
            strict_1.default.ok(row);
            strict_1.default.equal(row.args ?? null, null);
            strict_1.default.equal(row.vars ?? null, null);
        });
        (0, node_test_1.it)("preserves a paused cron and its timezone", async () => {
            const timer = new harness_1.Timer({
                name: "paused",
                kind: harness_1.TimerKind.cron,
                cron: "0 9 * * *",
                timezone: "Europe/Warsaw",
                channelID: "chan-1",
            });
            timer.pausedAt = Date.now();
            await harness_1.Database.set(timer);
            const row = await harness_1.Database.get(timer.kind, timer.name);
            strict_1.default.ok(row);
            strict_1.default.equal(row.cron, timer.cron);
            strict_1.default.equal(row.timezone, timer.timezone);
            strict_1.default.equal(row.pausedAt, timer.pausedAt);
        });
        (0, node_test_1.it)("round-trips every column except the schedule", async () => {
            const original = sample();
            await harness_1.Database.set(original);
            const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
            strict_1.default.ok(back);
            strict_1.default.equal(back.id, "timeout:reminder");
            strict_1.default.equal(back.name, "reminder");
            strict_1.default.equal(back.data, original.data);
            strict_1.default.equal(back.version, harness_1.Timer.SCHEMA_VERSION);
            strict_1.default.equal(back.path, original.path);
            strict_1.default.equal(back.commandName, original.commandName);
            strict_1.default.equal(back.kind, harness_1.TimerKind.timeout);
            strict_1.default.equal(back.code, "$sendMessage[$channelID;now]");
            strict_1.default.equal(back.channelID, "chan-1");
            strict_1.default.equal(back.guildID, "guild-1");
            strict_1.default.equal(back.authorID, "user-1");
            strict_1.default.equal(back.messageID, "msg-1");
            strict_1.default.deepEqual(back.args, ["first", "second"]);
            strict_1.default.deepEqual(back.config, original.config);
            strict_1.default.deepEqual(back.vars, original.vars);
        });
        if (target === "mongodb") {
            (0, node_test_1.it)("reads the author an older build wrote under hostID", async () => {
                // Reproduce the original MongoDB field names from version 1.x
                const legacy = sample();
                legacy.authorID = null;
                legacy.hostID = "user-1";
                await harness_1.Database.set(legacy);
                const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
                strict_1.default.equal(back?.authorID, "user-1", "an upgrade must not lose who scheduled the timer");
                await harness_1.Database.set(new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "reminder", duration: 1000, channelID: "chan-1" }));
                strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder"))?.authorID, null);
            });
            const documents = () => harness_1.Database["activeStore"].source.getMongoRepository("MongoTimer");
            (0, node_test_1.it)("saves the next deadline if two processes inserted the timer at the same moment", async () => {
                const timer = sample();
                // Migrations create a unique index that a store without them does not have
                await documents().dropCollectionIndexes();
                await documents().insertMany([{ ...timer }, { ...timer }]);
                strict_1.default.equal(await harness_1.Database.saveDeadline(timer), true);
            });
            (0, node_test_1.it)("leaves documents that are not timers alone", async () => {
                await harness_1.Database.set(sample());
                const name = "Party \ufffd\ufffd\ufffd";
                await documents().insertMany([{ id: "note" }, { kind: harness_1.TimerKind.timeout, name }]);
                const before = await documents().createCursor({}).toArray();
                await reopen();
                strict_1.default.deepEqual(await documents().createCursor({}).toArray(), before);
            });
        }
        (0, node_test_1.it)("keeps epoch timestamps intact instead of overflowing an int32", async () => {
            const original = sample();
            await harness_1.Database.set(original);
            const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
            strict_1.default.equal(typeof back.duration, "number");
            strict_1.default.equal(typeof back.fireAt, "number");
            strict_1.default.equal(typeof back.timestamp, "number");
            strict_1.default.equal(back.duration, NINETY_DAYS);
            strict_1.default.equal(back.fireAt, original.fireAt);
            strict_1.default.equal(back.timestamp, original.timestamp);
            strict_1.default.ok(back.fireAt > 2 ** 31);
        });
        (0, node_test_1.it)("hydrates into a Timer, not a plain row", async () => {
            await harness_1.Database.set(sample());
            const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
            strict_1.default.ok(back instanceof harness_1.Timer);
            strict_1.default.ok(back.timeLeft() > 0);
            strict_1.default.equal(back.isOverdue(), false);
        });
        (0, node_test_1.it)("keeps a timeout and an interval of the same name apart", async () => {
            await harness_1.Database.set(new harness_1.Timer({ name: "shared", kind: harness_1.TimerKind.timeout, duration: 1000, channelID: "c" }));
            await harness_1.Database.set(new harness_1.Timer({ name: "shared", kind: harness_1.TimerKind.interval, duration: 2000, channelID: "c" }));
            strict_1.default.equal((await harness_1.Database.getAll()).length, 2);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "shared")).duration, 1000);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "shared")).duration, 2000);
        });
        (0, node_test_1.it)("overwrites a timer reused under the same name", async () => {
            await harness_1.Database.set(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.timeout, duration: 1000, channelID: "c" }));
            await harness_1.Database.set(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.timeout, duration: 5000, channelID: "c" }));
            strict_1.default.equal((await harness_1.Database.getAll()).length, 1);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "n")).duration, 5000);
        });
        (0, node_test_1.it)("filters by kind", async () => {
            await harness_1.Database.set(new harness_1.Timer({ name: "a", kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c", guildID: "g1" }));
            await harness_1.Database.set(new harness_1.Timer({ name: "b", kind: harness_1.TimerKind.interval, duration: 1, channelID: "c", guildID: "g1" }));
            await harness_1.Database.set(new harness_1.Timer({ name: "c", kind: harness_1.TimerKind.interval, duration: 1, channelID: "c", guildID: "g2" }));
            strict_1.default.equal((await harness_1.Database.getAllOf(harness_1.TimerKind.interval)).length, 2);
            strict_1.default.equal((await harness_1.Database.getAllOf(harness_1.TimerKind.timeout)).length, 1);
        });
        (0, node_test_1.it)("counts all timers or only one kind", async () => {
            strict_1.default.equal(await harness_1.Database.count(), 0);
            for (const [kind, name] of [
                [harness_1.TimerKind.timeout, "a"],
                // This name starts like the key of an interval
                [harness_1.TimerKind.timeout, "interval:a"],
                [harness_1.TimerKind.timeout, ODD_NAMES[0]],
                [harness_1.TimerKind.interval, "a"],
            ]) {
                await harness_1.Database.set(new harness_1.Timer({ name, kind, duration: 1, channelID: "c" }));
            }
            strict_1.default.equal(await harness_1.Database.count(), 4);
            strict_1.default.equal(await harness_1.Database.count(harness_1.TimerKind.timeout), 3);
            strict_1.default.equal(await harness_1.Database.count(harness_1.TimerKind.interval), 1);
            strict_1.default.equal(await harness_1.Database.count(harness_1.TimerKind.cron), 0);
        });
        (0, node_test_1.it)("deletes one timer and wipes the rest", async () => {
            for (const name of ["a", ...ODD_NAMES]) {
                await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c" }));
            }
            await harness_1.Database.delete(harness_1.TimerKind.timeout, "a");
            strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "a"), null);
            strict_1.default.equal((await harness_1.Database.getAll()).length, ODD_NAMES.length);
            await harness_1.Database.wipe();
            strict_1.default.equal((await harness_1.Database.getAll()).length, 0);
        });
        (0, node_test_1.it)("recognizes a timer by its original name and the one it was restored with", async () => {
            for (const name of ODD_NAMES) {
                await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c" }));
                strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, name));
            }
            for (const timer of await harness_1.Database.getAll()) {
                await harness_1.Database.set(timer);
                strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.name, timer.name);
                strict_1.default.equal((await harness_1.Database.delete(timer.kind, timer.name)).affected, 1);
            }
            strict_1.default.equal(await harness_1.Database.count(), 0);
        });
        (0, node_test_1.it)("finds every timer after the storage is opened again", async () => {
            // The upgrade searches for half an emoji with GLOB in SQLite, which also matches U+FFFE and U+FFFF
            const names = [...ODD_NAMES, "end \ufffe", "end \uffff"];
            for (const name of names) {
                await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c" }));
            }
            await reopen();
            for (const name of names)
                strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, name), JSON.stringify(name));
        });
        (0, node_test_1.describe)("a timer that an older version stored with half an emoji in its name", () => {
            const long = "x".repeat(59);
            const older = (id, name, timestamp = Date.now()) => harness_1.Timer.from({ ...sample(), id: `timeout:${id}`, name, code: "older", timestamp });
            // QuorielDB returned three characters for half an emoji in a short text and one in a long text
            for (const [original, id, name] of [
                ["Party \ud83c", "Party \ufffd\ufffd\ufffd", "Party \ufffd\ufffd\ufffd"],
                [`${long}\ud83c`, `${long}\ufffd`, `${long}\ufffd\ufffd\ufffd`],
            ]) {
                (0, node_test_1.it)(`is found by its original name of ${original.length} characters`, async () => {
                    await harness_1.Database.set(older(id, name));
                    await reopen();
                    // The older version reported this name
                    strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, name));
                    const timer = await harness_1.Database.get(harness_1.TimerKind.timeout, original);
                    strict_1.default.equal(timer?.name, original.replace("\ud83c", "\ufffd"));
                    strict_1.default.equal((await harness_1.Database.delete(harness_1.TimerKind.timeout, timer.name)).affected, 1);
                    strict_1.default.equal(await harness_1.Database.count(), 0);
                });
            }
            (0, node_test_1.it)("is renamed once even if several processes open the storage together", async () => {
                const stores = [await harness_1.Database.open(storage), await harness_1.Database.open(storage)];
                const name = "Party \ufffd\ufffd\ufffd";
                await harness_1.Database.set(older(name, name));
                await Promise.all(stores.map((store) => store.upgrade?.()));
                strict_1.default.equal(await harness_1.Database.count(), 1);
            });
            (0, node_test_1.it)("replaces a timer of this name only if it was created later", async () => {
                for (const [stays, difference] of [
                    ["older", 1],
                    ["current", -1],
                ]) {
                    const name = "Party \ufffd\ufffd\ufffd";
                    const current = harness_1.Timer.from({ ...older("Party \ufffd", "Party \ufffd"), code: "current" });
                    await harness_1.Database.set(older(name, name, current.timestamp + difference));
                    await harness_1.Database.set(current);
                    await reopen();
                    const timers = await harness_1.Database.getAll();
                    strict_1.default.deepEqual(timers.map(({ id, code }) => [id, code]), [[current.id, stays]]);
                    await harness_1.Database.wipe();
                }
            });
        });
        (0, node_test_1.it)("stores a name of the maximum allowed length", async () => {
            const name = "x".repeat(harness_1.Timer.maxNameLength(harness_1.TimerKind.timeout));
            await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c" }));
            strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, name));
        });
        (0, node_test_1.it)("returns null for a timer that was never stored", async () => {
            strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "no such timer"), null);
        });
        (0, node_test_1.it)("stores null for the optional columns", async () => {
            await harness_1.Database.set(new harness_1.Timer({ name: "bare", kind: harness_1.TimerKind.timeout, duration: 1, channelID: "c" }));
            const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "bare");
            strict_1.default.equal(back.guildID, null);
            strict_1.default.equal(back.authorID, null);
            strict_1.default.equal(back.messageID, null);
            strict_1.default.equal(back.path, null);
        });
    });
}
//# sourceMappingURL=databases.js.map