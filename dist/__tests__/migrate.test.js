"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const migration_1 = require("../functions/migration");
const Logger_1 = require("../structures/@internal/Logger");
const __1 = require("..");
(0, harness_1.useTempHome)("forgetimers-migrate");
const clientWith = (...extensions) => ({ options: { extensions: extensions.map((name) => ({ name })) } });
(0, node_test_1.beforeEach)(async () => {
    for (const storage of ["forgedb", "quorieldb"]) {
        await harness_1.Database.use(storage);
        await harness_1.Database.wipe();
    }
});
const timer = (name, dueIn = 3_600_000, kind = harness_1.TimerKind.timeout) => new harness_1.Timer({ name, kind, code: `$testMark[${name}]`, duration: dueIn, channelID: "chan-1" });
/** Creates a timer scheduled the given number of milliseconds ago. */
const aged = (age, ...args) => {
    const created = timer(...args);
    created.timestamp -= age;
    created.fireAt -= age;
    return created;
};
const tick = (interval) => harness_1.Timer.from({ ...interval, fireAt: interval.fireAt + interval.duration });
/** Populates the source backend and opens the destination for migration. */
async function seed(from, to, timers) {
    await harness_1.Database.use(from);
    for (const t of timers)
        await harness_1.Database.set(t);
    await harness_1.Database.use(to);
}
const disconnected = async () => {
    throw new Error("connection lost");
};
/** Fails the second write to the destination after the given step of another process. */
function failSecondWrite(t, meanwhile = async () => undefined) {
    const write = harness_1.Database.set.bind(harness_1.Database);
    let writes = 0;
    t.mock.method(harness_1.Database, "set", async (row, insertOnly) => {
        if (++writes === 2) {
            await meanwhile();
            throw new Error("write interrupted");
        }
        await write(row, insertOnly);
    });
}
(0, node_test_1.describe)("moving timers between backends", () => {
    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ]) {
        (0, node_test_1.it)(`moves them from ${from} to ${to}`, async () => {
            const original = timer("reminder");
            await seed(from, to, [original, timer("beat", 60_000, harness_1.TimerKind.interval)]);
            const result = await harness_1.Database.migrate(from);
            strict_1.default.deepEqual(result, { moved: 2, skipped: [], drained: true });
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["interval:beat", "timeout:reminder"]);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), [], "the source was not drained");
        });
        (0, node_test_1.it)(`keeps the deadline intact from ${from} to ${to}`, async () => {
            const original = timer("reminder");
            await seed(from, to, [original]);
            await harness_1.Database.migrate(from);
            const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
            strict_1.default.equal(back.fireAt, original.fireAt);
            strict_1.default.equal(back.duration, original.duration);
            strict_1.default.equal(back.code, "$testMark[reminder]");
            strict_1.default.ok(back.timeLeft() > 3_000_000, "a moved timer must not restart its wait");
        });
    }
    (0, node_test_1.it)("rounds down the fractional milliseconds an older build stored", async () => {
        // BIGINT columns in PostgreSQL and MySQL cannot hold the original value
        const original = timer("fractional", 60_000, harness_1.TimerKind.interval);
        original.duration = 333333.33;
        original.fireAt = original.timestamp + original.duration;
        await seed("quorieldb", "forgedb", [original]);
        strict_1.default.equal((await harness_1.Database.migrate("quorieldb"))?.moved, 1);
        const back = await harness_1.Database.get(harness_1.TimerKind.interval, "fractional");
        strict_1.default.equal(back.duration, 333333);
        strict_1.default.equal(back.fireAt, original.timestamp + 333333);
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), [], "the source was not drained");
    });
    (0, node_test_1.it)("finishes a move of fractional milliseconds that an older version started", async () => {
        const original = timer("fractional", 60_000, harness_1.TimerKind.interval);
        original.duration = 333333.33;
        original.fireAt = original.timestamp + original.duration;
        await seed("quorieldb", "forgedb", [original]);
        await harness_1.Database.set(original);
        strict_1.default.deepEqual(await harness_1.Database.migrate("quorieldb"), { moved: 0, skipped: [], drained: true });
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), [], "the source was not drained");
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["interval:fractional"]);
    });
    (0, node_test_1.it)("moves an unlimited maxOverdue that an older version stored as a number", async () => {
        // JSON columns in SQL databases turn the original value into null
        const original = timer("unlimited");
        original.config = { maxOverdue: Infinity };
        await seed("quorieldb", "forgedb", [original]);
        strict_1.default.equal((await harness_1.Database.migrate("quorieldb"))?.moved, 1);
        const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "unlimited");
        strict_1.default.deepEqual(back.config, { maxOverdue: "Infinity" });
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), [], "the source was not drained");
    });
    (0, node_test_1.it)("recognizes a copy that an older version made of a timer with half an emoji in its name", async () => {
        const original = timer("cut");
        const named = (name) => harness_1.Timer.from({ ...original, id: `timeout:${name}`, name });
        // The older version copied the first timer under the name that QuorielDB returned
        await seed("forgedb", "quorieldb", [named("Party \ufffd\ufffd\ufffd")]);
        await seed("quorieldb", "forgedb", [named("Party \ud83c"), named(`${"x".repeat(59)}\ud83c`)]);
        strict_1.default.deepEqual(await harness_1.Database.migrate("quorieldb"), { moved: 1, skipped: [], drained: true });
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), [], "the source was not drained");
        strict_1.default.equal(await harness_1.Database.count(), 2);
    });
    (0, node_test_1.it)("recognizes a copy whose fields are in another order", () => {
        const original = timer("order");
        const reversed = Object.fromEntries(Object.entries(original).reverse());
        strict_1.default.equal((0, migration_1.copyId)(harness_1.Timer.from(reversed)), (0, migration_1.copyId)(original));
    });
    (0, node_test_1.it)("moves the later one of two records that an older version kept for one timer", async () => {
        const original = timer("cut");
        const named = (name, code) => harness_1.Timer.from({ ...original, id: `timeout:${name}`, name, code });
        await seed("quorieldb", "forgedb", [
            named("Party \ud83c", "before a restart"),
            named("Party \ufffd\ufffd\ufffd", "after a restart"),
        ]);
        strict_1.default.deepEqual(await harness_1.Database.migrate("quorieldb"), { moved: 1, skipped: [], drained: true });
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "Party \ud83c"))?.code, "after a restart");
    });
    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ]) {
        (0, node_test_1.it)(`moves half an emoji in arguments and variables from ${from}`, async () => {
            const original = timer("reminder");
            original.args = ["Party \ud83c"];
            original.vars = {
                keywords: { "Party \ud83c": "Party \ud83c", list: ["\udf89"] },
                environment: {},
                localFunctions: {},
            };
            await seed(from, to, [original]);
            strict_1.default.deepEqual(await harness_1.Database.migrate(from), { moved: 1, skipped: [], drained: true });
        });
    }
    (0, node_test_1.it)("carries every field across", async () => {
        const original = new harness_1.Timer({
            name: "full",
            kind: harness_1.TimerKind.timeout,
            code: "$sendMessage[hi]",
            path: "/cmd.js",
            commandName: "cmd",
            duration: 90 * 24 * 60 * 60 * 1000,
            guildID: "guild-1",
            channelID: "chan-1",
            authorID: "user-1",
            messageID: "msg-1",
            args: ["a", "b"],
            data: "payload",
            config: { persist: false, maxOverdue: "Infinity", restoredTicksLimit: "Infinity" },
            vars: { keywords: { k: "v" }, environment: { n: 1 }, localFunctions: {} },
        });
        Object.assign(original, { pausedAt: Date.now(), cron: "0 9 * * 1-5", timezone: "Europe/Kyiv" });
        await seed("forgedb", "quorieldb", [original]);
        await harness_1.Database.migrate("forgedb");
        const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "full");
        for (const [field, value] of Object.entries(original)) {
            strict_1.default.deepEqual(back[field], value, `${field} was lost`);
        }
    });
});
for (const from of ["forgedb", "quorieldb"]) {
    const to = from === "forgedb" ? "quorieldb" : "forgedb";
    for (const keepSource of [false, true]) {
        (0, node_test_1.it)(`rejects all conflicts before a ${keepSource ? "copy" : "move"} from ${from}`, async () => {
            await seed(from, to, [timer("free"), timer("shared"), timer("other", 60000, harness_1.TimerKind.interval)]);
            await harness_1.Database.set(timer("shared", 5000));
            await harness_1.Database.set(timer("other", 90000, harness_1.TimerKind.interval));
            const extension = new __1.ForgeTimers({ storage: to, migrateFrom: from, keepSource });
            const failures = [];
            extension.emitter.on("databaseFail", ({ event }) => failures.push(event.failReason));
            strict_1.default.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), false);
            strict_1.default.equal(failures.length, 1);
            strict_1.default.match(failures[0], /timeout:shared/);
            strict_1.default.match(failures[0], /interval:other/);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["interval:other", "timeout:shared"]);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["interval:other", "timeout:free", "timeout:shared"]);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "shared"))?.duration, 5000);
            await harness_1.Database.use(from);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "shared"))?.duration, 3_600_000);
        });
    }
}
for (const from of ["forgedb", "quorieldb"]) {
    const to = from === "forgedb" ? "quorieldb" : "forgedb";
    const original = timer("concurrent");
    for (const [change, saved] of [
        ["an update made", harness_1.Timer.from({ ...original, code: "updated" })],
        ["a timer created", timer("created")],
    ]) {
        (0, node_test_1.it)(`keeps ${change} in ${from} while the destination is saving`, async (t) => {
            const timers = [timer("another"), original];
            await seed(from, to, timers);
            const source = await harness_1.Database.open(from);
            const write = harness_1.Database.set.bind(harness_1.Database);
            t.mock.method(harness_1.Database, "open", async () => source);
            t.mock.method(harness_1.Database, "set", async (row, insertOnly) => {
                await write(row, insertOnly);
                await source.set(saved);
            });
            strict_1.default.equal(await harness_1.Database.migrate(from), null);
            t.mock.restoreAll();
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
            const originals = await (0, harness_1.contentsOf)(from);
            strict_1.default.deepEqual(originals, [...new Set([...timers, saved].map(({ id }) => id))].sort());
            strict_1.default.equal((await harness_1.Database.migrate(from))?.moved, originals.length);
            strict_1.default.equal((await harness_1.Database.get(saved.kind, saved.name))?.code, saved.code);
        });
    }
}
(0, node_test_1.it)("finishes a move that stopped before a confirmed deletion", async (t) => {
    await seed("forgedb", "quorieldb", [timer("deleted"), timer("missing")]);
    const source = await harness_1.Database.open("forgedb");
    const remove = source.delete.bind(source);
    t.mock.method(source, "delete", async (kind, name, expected) => name === "missing" ? { affected: 0 } : await remove(kind, name, expected));
    t.mock.method(harness_1.Database, "open", async () => source);
    strict_1.default.equal(await harness_1.Database.migrate("forgedb"), null);
    t.mock.restoreAll();
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["timeout:missing"]);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:deleted", "timeout:missing"]);
    strict_1.default.deepEqual(await harness_1.Database.migrate("forgedb"), { moved: 0, skipped: [], drained: true });
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), []);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:deleted", "timeout:missing"]);
});
(0, node_test_1.it)("keeps the original if another process replaces its copy before the deletion", async (t) => {
    await seed("forgedb", "quorieldb", [timer("only")]);
    const source = await harness_1.Database.open("forgedb");
    const read = source.getAll.bind(source);
    let reads = 0;
    t.mock.method(harness_1.Database, "open", async () => source);
    t.mock.method(source, "getAll", async () => {
        if (++reads === 2)
            await harness_1.Database.set(timer("only", 5000));
        return await read();
    });
    strict_1.default.equal(await harness_1.Database.migrate("forgedb"), null);
    t.mock.restoreAll();
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["timeout:only"]);
});
(0, node_test_1.it)("logs the lost connection that stopped the last step", async (t) => {
    await seed("forgedb", "quorieldb", [timer("only")]);
    const store = harness_1.Database["activeStore"];
    const log = t.mock.method(Logger_1.Logger, "error", () => undefined);
    // All copies are complete before the flush
    t.mock.method(store, "flush", async () => void t.mock.method(store, "get", disconnected));
    strict_1.default.equal(await harness_1.Database.migrate("forgedb"), null);
    strict_1.default.match(String(log.mock.calls[0].arguments[1]), /connection lost/);
});
(0, node_test_1.it)("moves copies from the write-ahead log to the database file before deleting the originals", async (t) => {
    await seed("quorieldb", "forgedb", [timer("only")]);
    const source = await harness_1.Database.open("quorieldb");
    const remove = source.delete.bind(source);
    let saved;
    t.mock.method(harness_1.Database, "open", async () => source);
    t.mock.method(source, "delete", async (...args) => {
        // A power failure can lose the log
        (0, node_fs_1.copyFileSync)((0, node_path_1.join)("forgedb", "timers.db"), "recovered.db");
        const recovered = require("better-sqlite3")("recovered.db");
        saved = recovered.prepare("SELECT id FROM timer").all();
        recovered.close();
        return await remove(...args);
    });
    strict_1.default.equal((await harness_1.Database.migrate("quorieldb"))?.moved, 1);
    strict_1.default.deepEqual(saved, [{ id: "timeout:only" }]);
});
(0, node_test_1.it)("rejects a move if the copy of a timer has changed", async () => {
    const beat = timer("beat", 60_000, harness_1.TimerKind.interval);
    await seed("forgedb", "quorieldb", [beat]);
    await harness_1.Database.set(tick(beat));
    strict_1.default.equal(await harness_1.Database.migrate("forgedb"), null);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["interval:beat"]);
});
(0, node_test_1.it)("uses the destination collation before writing any timers", async (t) => {
    await seed("quorieldb", "forgedb", [timer("first"), timer("shared")]);
    await harness_1.Database.set(timer("SHARED"));
    const get = harness_1.Database.get.bind(harness_1.Database);
    t.mock.method(harness_1.Database, "get", (kind, name) => get(kind, name.toUpperCase()));
    const writes = t.mock.method(harness_1.Database, "set");
    strict_1.default.equal(await harness_1.Database.migrate("quorieldb"), null);
    strict_1.default.equal(writes.mock.callCount(), 0);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:first", "timeout:shared"]);
});
(0, node_test_1.it)("names the timer that holds the ID when the destination ignores case", async (t) => {
    await seed("quorieldb", "forgedb", [timer("NAME"), timer("name")]);
    const get = harness_1.Database.get.bind(harness_1.Database);
    t.mock.method(harness_1.Database, "get", (kind, name) => get(kind, name.toUpperCase()));
    const log = t.mock.method(Logger_1.Logger, "error", () => undefined);
    strict_1.default.equal(await harness_1.Database.migrate("quorieldb"), null);
    strict_1.default.match(String(log.mock.calls[0].arguments[1]), /"timeout:name".+"timeout:NAME"/);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), []);
});
(0, node_test_1.it)("leaves a newer schema in the source even if its name is taken", async () => {
    const newer = Object.assign(timer("newer"), { version: harness_1.Timer.SCHEMA_VERSION + 1 });
    await seed("forgedb", "quorieldb", [newer, timer("known")]);
    await harness_1.Database.set(timer("newer", 5000));
    strict_1.default.deepEqual(await harness_1.Database.migrate("forgedb"), { moved: 1, skipped: ["timeout:newer"], drained: false });
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["timeout:newer"]);
    strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "newer"))?.duration, 5000);
});
(0, node_test_1.describe)("undoing a failed migration", () => {
    for (const from of ["forgedb", "quorieldb"]) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb";
        for (const keepSource of [false, true]) {
            const transfer = `${keepSource ? "copy" : "move"} from ${from}`;
            (0, node_test_1.it)(`removes the copies when a write fails during a ${transfer}`, async (t) => {
                await seed(from, to, [timer("first"), timer("second")]);
                await harness_1.Database.set(timer("local"));
                failSecondWrite(t);
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:local"]);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:first", "timeout:second"]);
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 2);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:local", "timeout:second"]);
            });
            (0, node_test_1.it)(`removes a copy that lost a field during a ${transfer}`, async (t) => {
                await seed(from, to, [timer("fragile")]);
                const set = harness_1.Database.set.bind(harness_1.Database);
                t.mock.method(harness_1.Database, "set", (row) => set(harness_1.Timer.from({ ...row, code: "changed" })));
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:fragile"]);
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 1);
            });
            (0, node_test_1.it)(`continues with a ${transfer} if the copies could not be removed`, async (t) => {
                // The remaining timer is older than the copied one and has not finished
                await seed(from, to, [timer("first"), aged(1000, "second")]);
                failSecondWrite(t);
                t.mock.method(harness_1.Database["activeStore"], "delete", async () => {
                    throw new Error("connection lost");
                });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first"]);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:first", "timeout:second"]);
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 1);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
        }
        (0, node_test_1.it)(`keeps a timer that replaced a copy from ${from}`, async (t) => {
            await seed(from, to, [timer("first"), timer("second")]);
            const store = harness_1.Database["activeStore"];
            failSecondWrite(t, () => store.set(aged(1000, "first", 5000)));
            strict_1.default.equal(await harness_1.Database.migrate(from), null);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "first"))?.duration, 5000);
        });
    }
});
(0, node_test_1.describe)("sharing the databases with another migration", () => {
    /** Fails the second write and runs a step of another process right before the rollback deletes a copy. */
    function interruptRollback(t, step) {
        const store = harness_1.Database["activeStore"];
        const remove = store.delete.bind(store);
        t.mock.method(store, "delete", async (...args) => {
            await step();
            return await remove(...args);
        });
        failSecondWrite(t);
    }
    for (const from of ["forgedb", "quorieldb"]) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb";
        for (const keepSource of [false, true]) {
            const transfer = `${keepSource ? "copy" : "move"} from ${from}`;
            /** Populates the source and returns the steps that the other migration performs on the first timer. */
            async function share(first) {
                await seed(from, to, [first, timer("second")]);
                const source = await harness_1.Database.open(from);
                const store = harness_1.Database["activeStore"];
                const complete = async () => {
                    if (keepSource)
                        await store.recordCopy((0, migration_1.copyId)(first));
                    else
                        await source.delete(first.kind, first.name);
                };
                return { source, store, complete };
            }
            (0, node_test_1.it)(`keeps a timer that another ${transfer} wrote`, async (t) => {
                const second = timer("second");
                await seed(from, to, [timer("first"), second]);
                const store = harness_1.Database["activeStore"];
                failSecondWrite(t, () => store.set(second));
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:second"]);
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 1);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            (0, node_test_1.it)(`keeps a timer that another ${transfer} completed and changed`, async (t) => {
                const first = timer("first");
                const { store, complete } = await share(first);
                failSecondWrite(t, async () => {
                    await complete();
                    await store.set(harness_1.Timer.from({ ...first, data: "changed" }));
                });
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                strict_1.default.equal((await harness_1.Database.get(first.kind, first.name))?.data, "changed");
            });
            (0, node_test_1.it)(`keeps a timer that another ${transfer} completes during the rollback`, async (t) => {
                const { complete } = await share(timer("first"));
                interruptRollback(t, complete);
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first"]);
            });
            (0, node_test_1.it)(`keeps a timer that another ${transfer} changes during the rollback`, async (t) => {
                const first = timer("first");
                const { store, complete } = await share(first);
                interruptRollback(t, async () => {
                    await complete();
                    await store.set(harness_1.Timer.from({ ...first, data: "changed" }));
                });
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                strict_1.default.equal((await harness_1.Database.get(first.kind, first.name))?.data, "changed");
            });
            (0, node_test_1.it)(`does not write a timer again if another ${transfer} finishes it during the rollback`, async (t) => {
                const { store, complete } = await share(timer("first"));
                const finish = store.delete.bind(store, harness_1.TimerKind.timeout, "first");
                interruptRollback(t, async () => {
                    await complete();
                    await finish();
                });
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
            });
            (0, node_test_1.it)(`writes a copy again if the rollback of a ${transfer} loses the reply to its deletion`, async (t) => {
                const { store, complete } = await share(timer("first"));
                const remove = store.delete.bind(store);
                const loseReply = async (...args) => {
                    await complete();
                    await remove(...args);
                    return await disconnected();
                };
                t.mock.method(store, "delete", loseReply, { times: 1 });
                failSecondWrite(t);
                strict_1.default.equal(await harness_1.Database.migrate(from, keepSource), null);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first"]);
            });
            (0, node_test_1.it)(`writes a copy again if another ${transfer} removed it`, async (t) => {
                const { store } = await share(timer("first"));
                const write = harness_1.Database.set.bind(harness_1.Database);
                t.mock.method(harness_1.Database, "set", async (row, insertOnly) => {
                    await write(row, insertOnly);
                    if (row.name === "second")
                        await store.delete(harness_1.TimerKind.timeout, "first");
                });
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 2);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            (0, node_test_1.it)(`writes a copy again if another ${transfer} removes it during the last step`, async (t) => {
                const { source, store } = await share(timer("first"));
                t.mock.method(harness_1.Database, "open", async () => source);
                const undo = () => store.delete(harness_1.TimerKind.timeout, "first");
                const record = store.recordCopy.bind(store);
                const recordAfterUndo = async (id) => {
                    await undo();
                    await record(id);
                };
                const remove = source.delete.bind(source);
                const removeAfterUndo = async (...args) => {
                    await undo();
                    return await remove(...args);
                };
                if (keepSource)
                    t.mock.method(store, "recordCopy", recordAfterUndo, { times: 1 });
                else
                    t.mock.method(source, "delete", removeAfterUndo, { times: 1 });
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 2);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            // A copy never deletes the original
            if (keepSource) {
                (0, node_test_1.it)(`repeats a ${transfer} whose recorded copy could not be written again`, async (t) => {
                    const { store } = await share(timer("first"));
                    const record = store.recordCopy.bind(store);
                    const recordAfterUndo = async (id) => {
                        await store.delete(harness_1.TimerKind.timeout, "first");
                        t.mock.method(store, "set", disconnected);
                        await record(id);
                    };
                    t.mock.method(store, "recordCopy", recordAfterUndo, { times: 1 });
                    strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
                    t.mock.restoreAll();
                    strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 1);
                    strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
                });
                continue;
            }
            (0, node_test_1.it)(`writes a copy again if the reply to a deletion from ${from} is lost`, async (t) => {
                const { source, store } = await share(timer("first"));
                t.mock.method(harness_1.Database, "open", async () => source);
                const remove = source.delete.bind(source);
                const loseReply = async (...args) => {
                    await store.delete(harness_1.TimerKind.timeout, "first");
                    await remove(...args);
                    return await disconnected();
                };
                t.mock.method(source, "delete", loseReply, { times: 1 });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            (0, node_test_1.it)(`does not write a timer from ${from} again after another process moved and finished it`, async (t) => {
                const { source, store, complete } = await share(timer("first"));
                t.mock.method(harness_1.Database, "open", async () => source);
                const remove = source.delete.bind(source);
                const removeTooLate = async (...args) => {
                    await complete();
                    await store.delete(harness_1.TimerKind.timeout, "first");
                    return await remove(...args);
                };
                t.mock.method(source, "delete", removeTooLate, { times: 1 });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:second"]);
            });
            (0, node_test_1.it)(`does not return a timer to ${from} if another process writes its copy first`, async (t) => {
                const { store, complete } = await share(timer("first"));
                const write = store.set.bind(store);
                const writeSecond = async (row, insertOnly) => {
                    await write(row);
                    await write(row, insertOnly);
                };
                interruptRollback(t, async () => {
                    await complete();
                    t.mock.method(store, "set", writeSecond, { times: 1 });
                });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:second"]);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first"]);
            });
            (0, node_test_1.it)(`returns a timer to ${from} if the rollback cannot write its copy again`, async (t) => {
                const { store, complete } = await share(timer("first"));
                interruptRollback(t, async () => {
                    await complete();
                    t.mock.method(store, "set", disconnected);
                });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:first", "timeout:second"]);
                strict_1.default.equal((await harness_1.Database.migrate(from))?.moved, 2);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            (0, node_test_1.it)(`returns a timer to ${from} if the last step loses the connection to ${to}`, async (t) => {
                const { source, store } = await share(timer("first"));
                t.mock.method(harness_1.Database, "open", async () => source);
                const remove = source.delete.bind(source);
                const removeAfterUndo = async (...args) => {
                    await store.delete(harness_1.TimerKind.timeout, "first");
                    t.mock.method(store, "get", disconnected);
                    return await remove(...args);
                };
                t.mock.method(source, "delete", removeAfterUndo, { times: 1 });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:first", "timeout:second"]);
                strict_1.default.equal((await harness_1.Database.migrate(from))?.moved, 1);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first", "timeout:second"]);
            });
            (0, node_test_1.it)(`writes a copy again if the rollback loses the connection to ${from}`, async (t) => {
                const { source, complete } = await share(timer("first"));
                t.mock.method(harness_1.Database, "open", async () => source);
                interruptRollback(t, async () => {
                    await complete();
                    t.mock.method(source, "get", disconnected);
                });
                strict_1.default.equal(await harness_1.Database.migrate(from), null);
                t.mock.restoreAll();
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:first"]);
            });
        }
        (0, node_test_1.it)(`does not write a timer from ${from} again after another process copied and finished it`, async (t) => {
            const first = timer("first");
            await seed(from, to, [first, timer("second")]);
            await harness_1.Database.set(first);
            const store = harness_1.Database["activeStore"];
            const write = harness_1.Database.set.bind(harness_1.Database);
            t.mock.method(harness_1.Database, "set", async (row, insertOnly) => {
                await store.recordCopy((0, migration_1.copyId)(first));
                await store.delete(first.kind, first.name);
                await write(row, insertOnly);
            });
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 1);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:second"]);
        });
    }
});
(0, node_test_1.describe)("running it more than once", () => {
    (0, node_test_1.it)("does nothing the second time", async () => {
        await seed("forgedb", "quorieldb", [timer("once")]);
        await harness_1.Database.migrate("forgedb");
        const again = await harness_1.Database.migrate("forgedb");
        strict_1.default.deepEqual(again, { moved: 0, skipped: [], drained: true });
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:once"]);
    });
    (0, node_test_1.it)("cannot resurrect a timer that already fired", async () => {
        await seed("forgedb", "quorieldb", [timer("spent")]);
        await harness_1.Database.migrate("forgedb");
        // Simulate a restored timeout completing and deleting its record
        await harness_1.Database.delete(harness_1.TimerKind.timeout, "spent");
        await harness_1.Database.migrate("forgedb");
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), []);
    });
});
(0, node_test_1.it)("allows the same name under different timer kinds", async () => {
    await seed("forgedb", "quorieldb", [timer("shared")]);
    await harness_1.Database.set(timer("shared", 60000, harness_1.TimerKind.interval));
    strict_1.default.equal((await harness_1.Database.migrate("forgedb"))?.moved, 1);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["interval:shared", "timeout:shared"]);
});
(0, node_test_1.it)("waits for the migration result from shard zero without migrating again", async (t) => {
    const options = { storage: "quorieldb", migrateFrom: "forgedb" };
    const leader = new __1.ForgeTimers(options);
    const migrate = t.mock.method(harness_1.Database, "migrate");
    const client = clientWith("forge.db", "QuorielDB");
    Object.assign(client, {
        shard: {
            ids: [1],
            broadcastEval: async (fn, request) => {
                strict_1.default.equal(request.shard, 0);
                return new Function("context", `return (${fn})(this, context)`).call({ getExtension: () => leader }, request.context);
            },
        },
    });
    for (const ready of [true, false]) {
        leader.ready = Promise.resolve(ready);
        const ext = new __1.ForgeTimers(options);
        strict_1.default.equal(await ext["connectDatabase"](client), ready);
    }
    strict_1.default.equal(migrate.mock.callCount(), 0);
});
(0, node_test_1.it)("migrates on the lowest shard of a manager without shard zero", async () => {
    await seed("forgedb", "quorieldb", [timer("hosted")]);
    const client = clientWith("forge.db", "QuorielDB");
    Object.assign(client, {
        shard: {
            ids: [2],
            broadcastEval: async (_, { shard }) => {
                throw new Error(`Shard ${shard} could not be found.`);
            },
        },
    });
    const ext = new __1.ForgeTimers({ storage: "quorieldb", migrateFrom: "forgedb" });
    strict_1.default.equal(await ext["connectDatabase"](client), true);
    strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:hosted"]);
});
(0, node_test_1.describe)("copying instead of moving", () => {
    for (const from of ["quorieldb", "forgedb"]) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb";
        (0, node_test_1.it)(`recovers a verified copy from ${from} when recording its history failed`, async (t) => {
            await seed(from, to, [timer("interrupted")]);
            const store = harness_1.Database["activeStore"];
            const history = t.mock.method(store, "recordCopy", async () => {
                throw new Error("interrupted");
            });
            strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
            history.mock.restore();
            await harness_1.Database.use(to);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:interrupted"]);
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            await harness_1.Database.delete(harness_1.TimerKind.timeout, "interrupted");
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:interrupted"]);
        });
        (0, node_test_1.it)(`skips a copy from ${from} completed by another process during the scan`, async (t) => {
            await seed(from, to, [timer("completed")]);
            const store = harness_1.Database["activeStore"];
            const begin = store.beginCopy.bind(store);
            t.mock.method(store, "beginCopy", async (id) => {
                await store.recordCopy(id);
                await begin(id);
            });
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
        });
        (0, node_test_1.it)(`recognizes copies an older version made from ${from}`, async () => {
            const beat = timer("beat", 60_000, harness_1.TimerKind.interval);
            const later = timer("later");
            const held = timer("held");
            await seed(from, to, [beat, later, held]);
            // Older versions left no copy history, and the bot has ticked one copy and paused another since
            await harness_1.Database.set(tick(beat));
            await harness_1.Database.set(harness_1.Timer.from({ ...held, pausedAt: held.timestamp }));
            await harness_1.Database.set(later);
            const extension = new __1.ForgeTimers({ storage: to, migrateFrom: from, keepSource: true });
            strict_1.default.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), true);
            strict_1.default.equal((await harness_1.Database.get(beat.kind, beat.name))?.fireAt, tick(beat).fireAt);
            strict_1.default.equal((await harness_1.Database.get(held.kind, held.name))?.pausedAt, held.timestamp);
            await harness_1.Database.wipe();
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), [], "a finished timer came back");
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["interval:beat", "timeout:held", "timeout:later"]);
        });
        (0, node_test_1.it)(`allows names from ${from} reused after an older version copied the timers`, async () => {
            const beat = timer("beat", 60_000, harness_1.TimerKind.interval);
            await seed(from, to, [beat, aged(1000, "reused"), timer("missing")]);
            await harness_1.Database.set(tick(beat));
            await harness_1.Database.set(timer("reused", 5000));
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 1);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["interval:beat", "timeout:missing", "timeout:reused"]);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "reused"))?.duration, 5000);
            await harness_1.Database.wipe();
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0, "the earlier copies were not recorded");
        });
        (0, node_test_1.it)(`rejects reused names if no copy from ${from} has changed since`, async () => {
            const waiting = timer("waiting");
            await seed(from, to, [waiting, aged(1000, "reused")]);
            // The destination can also hold the original of a timer that was copied to the source
            await harness_1.Database.set(waiting);
            await harness_1.Database.set(timer("reused", 5000));
            strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
        });
        const behind = timer("behind", 60_000, harness_1.TimerKind.interval);
        for (const [conflict, original, stored] of [
            ["an older timer under the same name", timer("taken"), aged(1000, "taken", 5000)],
            ["an earlier state of a timer", tick(behind), behind],
        ]) {
            (0, node_test_1.it)(`rejects ${conflict} even if an older version copied timers from ${from}`, async () => {
                const beat = timer("beat", 60_000, harness_1.TimerKind.interval);
                await seed(from, to, [beat, original]);
                await harness_1.Database.set(tick(beat));
                await harness_1.Database.set(stored);
                strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
            });
        }
        (0, node_test_1.it)(`rejects a changed copy once a migration from ${from} was recorded`, async () => {
            const beat = tick(timer("beat", 60_000, harness_1.TimerKind.interval));
            await seed(from, to, [beat, timer("waiting")]);
            await harness_1.Database.migrate(from, true);
            await harness_1.Database.set(tick(tick(beat)));
            // The bot returned to the source without migrating back
            await harness_1.Database.use(from);
            await harness_1.Database.set(tick(beat));
            await harness_1.Database.use(to);
            strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
        });
        (0, node_test_1.it)(`rejects an unverified copy from ${from} that differs from the original`, async (t) => {
            await seed(from, to, [timer("lossy")]);
            const set = harness_1.Database.set.bind(harness_1.Database);
            t.mock.method(harness_1.Database, "set", (row) => set(harness_1.Timer.from({ ...row, code: "changed" })));
            // The process stopped before it could remove the copy
            t.mock.method(harness_1.Database["activeStore"], "delete", async () => {
                throw new Error("connection lost");
            });
            strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
            t.mock.restoreAll();
            strict_1.default.equal(await harness_1.Database.migrate(from, true), null);
        });
        (0, node_test_1.it)(`leaves timers copied from ${from} alone after keepSource is removed`, async () => {
            await seed(from, to, [aged(1000, "finished"), aged(1000, "replaced"), timer("waiting")]);
            await harness_1.Database.migrate(from, true);
            await harness_1.Database.delete(harness_1.TimerKind.timeout, "finished");
            await harness_1.Database.set(timer("replaced", 5000));
            strict_1.default.deepEqual(await harness_1.Database.migrate(from), { moved: 0, skipped: [], drained: false });
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:replaced", "timeout:waiting"]);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:finished", "timeout:replaced", "timeout:waiting"]);
        });
        (0, node_test_1.it)(`does not copy the same timeout twice from ${from} after a restart`, async () => {
            await seed(from, to, [timer("once")]);
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 1);
            await harness_1.Database.use(to);
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            await harness_1.Database.delete(harness_1.TimerKind.timeout, "once");
            await harness_1.Database.use(to);
            strict_1.default.equal((await harness_1.Database.migrate(from, true))?.moved, 0);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), []);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:once"]);
        });
    }
    (0, node_test_1.it)("leaves the source untouched", async () => {
        await seed("forgedb", "quorieldb", [timer("kept")]);
        const result = await harness_1.Database.migrate("forgedb", true);
        strict_1.default.equal(result.moved, 1);
        strict_1.default.equal(result.drained, false);
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("forgedb"), ["timeout:kept"]);
        strict_1.default.deepEqual(await (0, harness_1.contentsOf)("quorieldb"), ["timeout:kept"]);
    });
});
(0, node_test_1.describe)("telling a changed copy from an earlier state of its source", () => {
    const reminder = timer("reminder");
    const beat = timer("beat", 60_000, harness_1.TimerKind.interval);
    const daily = new harness_1.Timer({ name: "daily", kind: harness_1.TimerKind.cron, code: "", cron: "0 9 * * *", timezone: "UTC" });
    const state = (of, change) => harness_1.Timer.from({ ...of, ...change });
    const ticked = tick(beat);
    const paused = { pausedAt: beat.timestamp + 1000 };
    const recognized = [
        ["extended", reminder, state(reminder, { fireAt: reminder.fireAt + 60_000 })],
        ["brought forward", reminder, state(reminder, { fireAt: reminder.fireAt - 60_000 })],
        ["given a shorter delay", reminder, state(reminder, { duration: 1000, fireAt: reminder.timestamp + 2000 })],
        ["paused", reminder, state(reminder, paused)],
        ["resumed", state(reminder, paused), state(reminder, { fireAt: reminder.fireAt + 5000 })],
        ["run once more", ticked, tick(ticked)],
        ["paused after a tick", ticked, state(ticked, paused)],
        ["run on schedule", daily, state(daily, { fireAt: daily.fireAt + 86_400_000 })],
    ];
    // The records do not show which of these states came first
    const ambiguous = [
        ["given a shorter interval", ticked, state(beat, { duration: 1000, fireAt: beat.fireAt + 2000 })],
        ["given another expression", daily, state(daily, { cron: "0 8 * * *", fireAt: daily.fireAt - 3_600_000 })],
        ["given another time zone", daily, state(daily, { timezone: "Asia/Tokyo", fireAt: daily.fireAt - 32_400_000 })],
        ["resumed before its next match", state(daily, paused), daily],
    ];
    // Wiping the timers keeps the copy history, so every test needs records of its own
    for (const [change, earlier, later] of recognized) {
        (0, node_test_1.it)(`keeps a copy that was ${change}`, async () => {
            const data = `kept, ${change}`;
            await seed("forgedb", "quorieldb", [state(earlier, { data })]);
            await harness_1.Database.set(state(later, { data }));
            strict_1.default.equal((await harness_1.Database.migrate("forgedb", true))?.moved, 0);
        });
    }
    for (const [change, earlier, later] of [...recognized, ...ambiguous]) {
        (0, node_test_1.it)(`stops if the source was ${change}`, async () => {
            const data = `stopped, ${change}`;
            await seed("forgedb", "quorieldb", [state(later, { data })]);
            await harness_1.Database.set(state(earlier, { data }));
            strict_1.default.equal(await harness_1.Database.migrate("forgedb", true), null);
        });
    }
});
(0, node_test_1.describe)("going back to the previous database", () => {
    for (const from of ["forgedb", "quorieldb"]) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb";
        for (const keepSource of [false, true]) {
            const transfer = keepSource ? "copy" : "move";
            (0, node_test_1.it)(`rejects a ${transfer} to ${from} while it holds copied timers`, async () => {
                await seed(from, to, [timer("finished"), timer("waiting")]);
                await harness_1.Database.migrate(from, true);
                await harness_1.Database.delete(harness_1.TimerKind.timeout, "finished");
                await harness_1.Database.use(from);
                await harness_1.Database.set(timer("local"));
                const extension = new __1.ForgeTimers({ storage: from, migrateFrom: to, keepSource });
                const failures = [];
                extension.emitter.on("databaseFail", ({ event }) => failures.push(event.failReason));
                strict_1.default.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), false);
                strict_1.default.equal(failures.length, 1);
                strict_1.default.match(failures[0], /: timeout:finished, timeout:waiting\./);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:finished", "timeout:local", "timeout:waiting"]);
                strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:waiting"]);
            });
            (0, node_test_1.it)(`allows a ${transfer} to ${from} once its copied timers are deleted`, async () => {
                await seed(from, to, [timer("waiting")]);
                await harness_1.Database.migrate(from, true);
                await harness_1.Database.use(from);
                await harness_1.Database.wipe();
                strict_1.default.equal((await harness_1.Database.migrate(to, keepSource))?.moved, 1);
                strict_1.default.equal((await harness_1.Database.migrate(to, keepSource))?.moved, 0, "the next start was rejected");
                await harness_1.Database.use(to);
                await harness_1.Database.wipe();
                strict_1.default.equal((await harness_1.Database.migrate(from, keepSource))?.moved, 1, "the first copy was remembered");
            });
        }
        (0, node_test_1.it)(`rejects a move to ${from} after all copies of its timers have finished`, async () => {
            await seed(from, to, [timer("finished")]);
            await harness_1.Database.migrate(from, true);
            await harness_1.Database.wipe();
            await harness_1.Database.use(from);
            strict_1.default.equal(await harness_1.Database.migrate(to), null);
        });
    }
});
(0, node_test_1.describe)("a target that loses a write", () => {
    (0, node_test_1.it)("stops without dropping anything from the source", async () => {
        await seed("forgedb", "quorieldb", [timer("fragile"), timer("fine")]);
        const real = harness_1.Database.get;
        // Simulate a successful write that fails read-back verification
        harness_1.Database.get = (async (kind, name) => name === "fragile" ? null : await real.call(harness_1.Database, kind, name));
        try {
            strict_1.default.equal(await harness_1.Database.migrate("forgedb"), null);
        }
        finally {
            harness_1.Database.get = real;
        }
        strict_1.default.ok((await (0, harness_1.contentsOf)("forgedb")).includes("timeout:fragile"), "the source lost a timer the target never kept");
    });
});
(0, node_test_1.describe)("refusing to run", () => {
    (0, node_test_1.it)("blocks restore if migration cannot verify the destination", async (t) => {
        t.mock.method(harness_1.Database, "migrate", async () => null);
        const ext = new __1.ForgeTimers({ storage: "quorieldb", migrateFrom: "forgedb" });
        const events = [];
        ext.emitter.on("databaseFail", () => {
            events.push("failed");
        });
        ext.emitter.on("databaseConnect", () => {
            events.push("connected");
        });
        strict_1.default.equal(await ext["connectDatabase"](clientWith("QuorielDB", "forge.db")), false);
        strict_1.default.deepEqual(events, ["failed"]);
    });
    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ]) {
        (0, node_test_1.it)(`restores only ${to} when the ${from} extension is missing`, async (t) => {
            await seed(from, to, [timer("stranded")]);
            await harness_1.Database.set(timer("local"));
            await harness_1.Database.destroy();
            const log = t.mock.method(Logger_1.Logger, "error", () => undefined);
            const migrate = t.mock.method(harness_1.Database, "migrate");
            const extension = new __1.ForgeTimers({ storage: to, migrateFrom: from });
            const events = [];
            extension.emitter.on("databaseConnect", () => void events.push("connected"));
            extension.emitter.on("databaseFail", () => void events.push("failed"));
            const harness = (0, harness_1.attach)(extension, [harness_1.Database.extensionOf(to)]);
            t.after(() => harness.disarm());
            strict_1.default.equal(await extension.ready, true);
            harness.channels.set("chan-1", { id: "chan-1" });
            await harness.ready();
            strict_1.default.deepEqual(events, ["connected"]);
            strict_1.default.equal(migrate.mock.callCount(), 0);
            strict_1.default.ok(log.mock.calls.some(({ arguments: args }) => String(args[0]).includes(harness_1.Database.extensionOf(from))));
            strict_1.default.deepEqual([...harness.client.timeouts.keys()], ["local"]);
            await harness_1.Database.set(timer("new"));
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(to), ["timeout:local", "timeout:new"]);
            strict_1.default.deepEqual(await (0, harness_1.contentsOf)(from), ["timeout:stranded"]);
        });
    }
    (0, node_test_1.it)("returns null when both ends are the same backend", async () => {
        await harness_1.Database.use("quorieldb");
        strict_1.default.equal(await harness_1.Database.migrate("quorieldb"), null);
    });
});
//# sourceMappingURL=migrate.test.js.map