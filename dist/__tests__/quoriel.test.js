"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_events_1 = require("node:events");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const __1 = require("..");
const structures_1 = require("../structures");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted), { target: "quoriel" });
const store = () => (0, node_path_1.join)(process.cwd(), "database");
(0, node_test_1.describe)("choosing a backend", () => {
    (0, node_test_1.it)("defaults to ForgeDB", () => {
        strict_1.default.deepEqual(new __1.ForgeTimers().requireExtensions, ["forge.db"]);
    });
    (0, node_test_1.it)("requires QuorielDB instead when asked for it", () => {
        strict_1.default.deepEqual(new __1.ForgeTimers({ storage: "quorieldb" }).requireExtensions, ["QuorielDB"]);
    });
    (0, node_test_1.it)("opened the store the option asked for", async () => {
        strict_1.default.ok((await harness_1.Database.use("quorieldb")) instanceof structures_1.QuorielDBStore);
    });
});
(0, node_test_1.describe)("the record type", () => {
    (0, node_test_1.it)("keeps its records in QuorielDB's own store", () => {
        strict_1.default.ok((0, node_fs_1.existsSync)((0, node_path_1.join)(store(), "types", structures_1.QUORIEL_TYPE)), "the timers went somewhere else");
    });
    (0, node_test_1.it)("is one QuorielDB's own functions can read", () => {
        const { types } = require("@quoriel/db");
        strict_1.default.equal(structures_1.QUORIEL_TYPE, "timers");
        strict_1.default.deepEqual(types.get(structures_1.QUORIEL_TYPE), { type: null, guild: false });
    });
    (0, node_test_1.it)("leaves the config file alone", async () => {
        const file = (0, node_path_1.join)(store(), "config.json");
        const original = JSON.stringify({ types: { user: { type: "user", guild: false } } }, null, 4);
        (0, node_fs_1.writeFileSync)(file, original, "utf8");
        await harness_1.Database.use("quorieldb");
        strict_1.default.equal((0, node_fs_1.readFileSync)(file, "utf8"), original, "the config was rewritten");
    });
    (0, node_test_1.it)("keeps the timers when the store is opened again", async () => {
        await harness_1.Database.set(new harness_1.Timer({ name: "kept", kind: harness_1.TimerKind.timeout, code: "$testMark[x]", duration: 3_600_000 }));
        await harness_1.Database.use("quorieldb");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "kept"));
    });
});
(0, node_test_1.describe)("timers on lmdb", () => {
    (0, node_test_1.it)("persists a timer scheduled from a script", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[x];1h;reminder]");
        const row = await harness_1.Database.get(harness_1.TimerKind.timeout, "reminder");
        strict_1.default.ok(row);
        strict_1.default.equal(row.code, "$testMark[x]");
        strict_1.default.equal(row.duration, 3_600_000);
    });
    (0, node_test_1.it)("runs a timeout and clears its record", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[fired];60;quick]");
        await (0, harness_1.waitFor)(async () => (await harness_1.Database.get(harness_1.TimerKind.timeout, "quick")) === null);
        strict_1.default.deepEqual(harness_1.marks, ["fired"]);
    });
    (0, node_test_1.it)("restores a stored timer on startup", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "survivor",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[restored]",
            duration: 60_000,
            channelID: "chan-1",
        }), Date.now() - 1000);
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.includes("restored"));
        strict_1.default.deepEqual(harness_1.marks, ["restored"]);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "survivor"), null);
    });
    (0, node_test_1.it)("resumes an interval on the time left rather than a fresh tick", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "beat",
            kind: harness_1.TimerKind.interval,
            code: "$testMark[tick]",
            duration: 3_600_000,
            channelID: "chan-1",
        }), Date.now() + 3_000);
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 20_000);
        strict_1.default.deepEqual(harness_1.marks, ["tick"]);
        const row = await harness_1.Database.get(harness_1.TimerKind.interval, "beat");
        strict_1.default.ok(row.timeLeft() > 3_000_000, "the next tick was not a full duration away");
    });
    (0, node_test_1.it)("keeps variables through a restart", async () => {
        await (0, harness_1.run)(harness, "$let[note;kept]$setTimeout[$testMark[$get[note]];60;vars]");
        harness.disarm();
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["kept"]);
    });
    (0, node_test_1.it)("runs a timeout with half an emoji in its name only once", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[fired];60;$cropText[Party 🎉;0;7]]");
        harness.disarm();
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        await (0, harness_1.waitFor)(async () => (await harness_1.Database.count()) === 0);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["fired"]);
    });
    (0, node_test_1.it)("keeps apart names with different control characters", async () => {
        // The key of the first name looks like the last name
        const names = ["\u0001", "\u0002", "\u00051"].map((end) => "x".repeat(60) + end);
        for (const name of names) {
            await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 3_600_000 }));
        }
        strict_1.default.deepEqual((await harness_1.Database.getAll()).map(({ name }) => name).sort(), names);
    });
    (0, node_test_1.it)("undoes an expired start of a timer with a control character in its name", async () => {
        const timer = new harness_1.Timer({ name: `${"x".repeat(60)}\u0001y`, kind: harness_1.TimerKind.timeout, duration: 3_600_000 });
        await harness_1.Database.set(timer);
        const previous = await harness_1.Database.get(timer.kind, timer.name);
        timer.pausedAt = Date.now();
        await harness_1.Database.set(timer);
        strict_1.default.equal(await harness_1.Database.rollbackStart(timer, previous), true);
        strict_1.default.equal(await harness_1.Database.rollbackStart(previous, null), true);
        strict_1.default.equal(await harness_1.Database.count(), 0);
    });
});
(0, node_test_1.describe)("changes made by another process", () => {
    const { config } = require("@quoriel/db");
    const { open } = require("lmdb");
    const elsewhere = (type) => open({ path: (0, node_path_1.join)(store(), "types", type) });
    (0, node_test_1.before)(async () => {
        // A bot gets this flag from the default config of QuorielDB
        config.flags.cache = true;
        await harness_1.Database.use("quorieldb");
    });
    (0, node_test_1.after)(() => delete config.flags.cache);
    (0, node_test_1.it)("appear in timers that were already read", async (t) => {
        const other = elsewhere(structures_1.QUORIEL_TYPE);
        t.after(() => other.close());
        const timer = new harness_1.Timer({ name: "shared", kind: harness_1.TimerKind.timeout, code: "first", duration: 60_000 });
        await harness_1.Database.set(timer);
        strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "first");
        other.putSync(timer.id, { ...timer, code: "second" });
        strict_1.default.deepEqual((await harness_1.Database.getAll()).map(({ code }) => code), ["second"]);
        other.putSync(timer.id, { ...timer, code: "third" });
        strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "third");
    });
    (0, node_test_1.it)("are deleted right after they were made", async (t) => {
        const other = elsewhere(structures_1.QUORIEL_TYPE);
        t.after(() => other.close());
        const timer = new harness_1.Timer({ name: "shared", kind: harness_1.TimerKind.timeout, duration: 60_000 });
        for (const remove of [() => harness_1.Database.delete(timer.kind, timer.name), () => harness_1.Database.wipe()]) {
            await harness_1.Database.get(timer.kind, timer.name);
            other.putSync(timer.id, { ...timer });
            await remove();
            strict_1.default.equal(await harness_1.Database.count(), 0);
        }
    });
    (0, node_test_1.it)("appear in the history of copies", async (t) => {
        const copies = harness_1.Database["activeStore"];
        await copies.beginCopy("shared");
        const other = elsewhere("timer_copies");
        t.after(() => other.close());
        strict_1.default.equal(await copies.hasCopy("shared"), false);
        other.putSync("shared", { copied: true });
        strict_1.default.equal(await copies.hasCopy("shared"), true);
    });
});
(0, node_test_1.describe)("wiping the storage", () => {
    (0, node_test_1.it)("reports every timer to the recordRemove event of QuorielDB", async (t) => {
        const { config, setupEvents } = require("@quoriel/db/src/db");
        const removed = [];
        setupEvents(new node_events_1.EventEmitter().on("recordRemove", ({ key }) => removed.push(key)), ["recordRemove"]);
        t.after(() => (config.events.recordRemove = false));
        for (const name of ["first", "second"]) {
            await harness_1.Database.set(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, duration: 3_600_000 }));
        }
        await harness_1.Database.wipe();
        strict_1.default.deepEqual(removed.sort(), ["timeout:first", "timeout:second"]);
        strict_1.default.equal(await harness_1.Database.count(), 0);
    });
});
const { putRecord, existsRecord } = require("@quoriel/db");
/** Creates a record the way older versions did, with the name as it was given. */
const older = (name, changes = {}) => {
    const timer = new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, code: "$testMark[fired]", duration: 3_600_000 });
    return { ...timer, id: `timeout:${name}`, name, channelID: "chan-1", ...changes };
};
(0, node_test_1.describe)("a record that is not a timer", () => {
    (0, node_test_1.it)("keeps its key and does not stop the timers from being read", async () => {
        await putRecord(structures_1.QUORIEL_TYPE, "foreign", { id: 5 });
        await putRecord(structures_1.QUORIEL_TYPE, "Party \ud83c", { id: "5", name: "Party \ud83c" });
        await harness_1.Database.set(new harness_1.Timer({ name: "Party \ud83c", kind: harness_1.TimerKind.timeout, duration: 3_600_000 }));
        await harness_1.Database.use("quorieldb");
        strict_1.default.equal((await harness_1.Database.getAll()).length, 3);
        strict_1.default.ok(existsRecord(structures_1.QUORIEL_TYPE, "foreign"));
        strict_1.default.ok(existsRecord(structures_1.QUORIEL_TYPE, "Party \ud83c"));
    });
});
(0, node_test_1.describe)("a record an older version wrote", () => {
    (0, node_test_1.it)("still reads back its author, which went under hostID before 2.0.0", async () => {
        await harness_1.Database.wipe();
        const now = Date.now();
        await putRecord(structures_1.QUORIEL_TYPE, "timeout:legacy", {
            id: "timeout:legacy",
            name: "legacy",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[old]",
            duration: 3_600_000,
            timestamp: now,
            fireAt: now + 3_600_000,
            channelID: "chan-1",
            hostID: "user-1",
        });
        const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "legacy");
        strict_1.default.ok(back, "an upgrade must not lose the timers already stored");
        strict_1.default.equal(back.authorID, "user-1");
        strict_1.default.equal(back.hostID, undefined, "and the old field is not carried on");
        await harness_1.Database.wipe();
    });
    (0, node_test_1.it)("is found if its name has a control character", async () => {
        // LMDB cannot decode the key of the last one. The first two must not take each other's key
        const names = ["\u0001", "\u00051", "\u0001\u0010abcdefghijkl"].map((end) => "x".repeat(56) + end);
        for (const name of names)
            await putRecord(structures_1.QUORIEL_TYPE, `timeout:${name}`, older(name));
        await strict_1.default.rejects(harness_1.Database.getAll());
        await harness_1.Database.use("quorieldb");
        strict_1.default.deepEqual((await harness_1.Database.getAll()).map(({ name }) => name).sort(), names.sort());
        for (const name of names)
            strict_1.default.equal((await harness_1.Database.delete(harness_1.TimerKind.timeout, name)).affected, 1);
        strict_1.default.equal(await harness_1.Database.count(), 0);
    });
    for (const name of ["Party \ud83c", `${"x".repeat(59)}\ud83c`]) {
        (0, node_test_1.it)(`is found by its original name of ${name.length} characters with half an emoji`, async () => {
            await putRecord(structures_1.QUORIEL_TYPE, `timeout:${name}`, older(name));
            await harness_1.Database.use("quorieldb");
            await harness.ready();
            strict_1.default.equal(await (0, harness_1.run)(harness, `$clearTimeout[${name}]`), "true");
            strict_1.default.equal(harness.client.timeouts.size, 0);
            strict_1.default.equal(await harness_1.Database.count(), 0);
        });
        (0, node_test_1.it)(`runs only once if its name of ${name.length} characters ends with half an emoji`, async () => {
            await putRecord(structures_1.QUORIEL_TYPE, `timeout:${name}`, older(name, { fireAt: Date.now() }));
            await harness_1.Database.use("quorieldb");
            await harness.ready();
            await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
            await (0, harness_1.waitFor)(async () => (await harness_1.Database.count()) === 0);
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, ["fired"]);
        });
    }
    (0, node_test_1.it)("is merged with the one that an older version saved after a restart", async () => {
        const name = "Party \ud83c";
        // Half an emoji came back as three characters, so the timer was saved under a second key
        const restored = "Party \ufffd\ufffd\ufffd";
        for (const [code, difference] of [
            ["saved later", 0],
            ["created again", 1],
        ]) {
            const first = older(name, { code: "created again" });
            await putRecord(structures_1.QUORIEL_TYPE, first.id, { ...first, timestamp: first.timestamp + difference });
            await putRecord(structures_1.QUORIEL_TYPE, `timeout:${restored}`, {
                ...first,
                id: `timeout:${restored}`,
                name: restored,
                code: "saved later",
            });
            await harness_1.Database.use("quorieldb");
            strict_1.default.equal(await harness_1.Database.count(), 1);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, name))?.code, code);
        }
    });
});
//# sourceMappingURL=quoriel.test.js.map