"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
(0, harness_1.useTempHome)("forgetimers-upgrade");
/** Accesses the private connection to recreate an older schema for the upgrade test. */
const sourceOf = (store) => store.source;
const columnsOf = async (store) => {
    const columns = (await sourceOf(store).query("PRAGMA table_info(timer)"));
    return columns.map((column) => column.name);
};
/** Gives a timer the name that Node.js 22 stored: SQLite kept the bytes of half an emoji, which no text can match. */
const cutName = (store, name) => {
    const bytes = (text) => Buffer.from(`${text}\xed\xa0\xbc`, "latin1");
    return sourceOf(store).query("UPDATE timer SET id = CAST(? AS TEXT), name = CAST(? AS TEXT) WHERE name = ?", [
        bytes("timeout:Party "),
        bytes("Party "),
        name,
    ]);
};
/**
 * Tests upgrades from an existing database with fewer columns.
 */
(0, node_test_1.describe)("opening a database an older build left behind", () => {
    (0, node_test_1.it)("adds the columns it is missing, and keeps the rows", async () => {
        const store = await harness_1.Database.use("forgedb");
        await harness_1.Database.set(new harness_1.Timer({
            name: "beat",
            kind: harness_1.TimerKind.interval,
            code: "$testMark[beat]",
            duration: 60_000,
            channelID: "chan-1",
            config: { restoredTicksLimit: "Infinity" },
        }));
        // Remove columns introduced after the legacy schema
        for (const column of ["config", "pausedAt", "data"]) {
            await sourceOf(store).query(`ALTER TABLE timer DROP COLUMN ${column}`);
        }
        strict_1.default.equal((await columnsOf(store)).includes("config"), false, "nothing was dropped, so this proves nothing");
        await harness_1.Database.destroy();
        const reopened = await harness_1.Database.use("forgedb");
        const names = await columnsOf(reopened);
        strict_1.default.ok(names.includes("config"), "config was never added back");
        strict_1.default.ok(names.includes("pausedAt"), "pausedAt was never added back");
        strict_1.default.ok(names.includes("data"), "data was never added back");
        const back = await harness_1.Database.get(harness_1.TimerKind.interval, "beat");
        strict_1.default.ok(back, "the stored timer did not survive the upgrade");
        strict_1.default.equal(back.duration, 60_000);
        strict_1.default.equal(back.code, "$testMark[beat]");
        strict_1.default.equal(typeof back.fireAt, "number", "its deadline has to come back as a number");
    });
    (0, node_test_1.it)("reads a row written before those columns existed as having neither", async () => {
        const store = await harness_1.Database.use("forgedb");
        await harness_1.Database.wipe();
        await sourceOf(store).query("ALTER TABLE timer DROP COLUMN config");
        const now = Date.now();
        await sourceOf(store).query(`INSERT INTO timer (id, name, kind, code, duration, timestamp, fireAt)
             VALUES ('timeout:old', 'old', 'timeout', '$testMark[old]', 60000, ${now}, ${now + 60_000})`);
        await harness_1.Database.destroy();
        await harness_1.Database.use("forgedb");
        const back = await harness_1.Database.get(harness_1.TimerKind.timeout, "old");
        strict_1.default.ok(back, "the row from the older build was lost");
        strict_1.default.equal(back.config, null, "it never named any options, so it has none");
        strict_1.default.equal(back.pausedAt, null, "and it was never paused");
        strict_1.default.equal(back.isPaused(), false, "so it must not read as on hold");
    });
    (0, node_test_1.it)("finds a timer that Node.js 22 stored with half an emoji in its name", async () => {
        const store = await harness_1.Database.use("forgedb");
        await harness_1.Database.wipe();
        await harness_1.Database.set(new harness_1.Timer({ name: "party", kind: harness_1.TimerKind.timeout, duration: 60_000 }));
        await harness_1.Database.set(new harness_1.Timer({ name: "plain", kind: harness_1.TimerKind.timeout, duration: 60_000 }));
        await cutName(store, "party");
        await harness_1.Database.destroy();
        await harness_1.Database.use("forgedb");
        const timer = await harness_1.Database.get(harness_1.TimerKind.timeout, "Party \ud83c");
        strict_1.default.ok(timer, "the timer is not found by its original name");
        strict_1.default.equal((await harness_1.Database.delete(harness_1.TimerKind.timeout, timer.name)).affected, 1);
        strict_1.default.deepEqual((await harness_1.Database.getAll()).map(({ id }) => id), ["timeout:plain"]);
    });
    (0, node_test_1.it)("keeps the pause that an older version saved for such a timer after a restart", async () => {
        const store = await harness_1.Database.use("forgedb");
        await harness_1.Database.wipe();
        const timer = new harness_1.Timer({ name: "party", kind: harness_1.TimerKind.timeout, duration: 60_000 });
        await harness_1.Database.set(timer);
        await cutName(store, "party");
        // The older version got three characters for half an emoji, so it saved a second record
        const name = "Party \ufffd\ufffd\ufffd";
        await harness_1.Database.set(harness_1.Timer.from({ ...timer, id: `timeout:${name}`, name, pausedAt: 1 }));
        await harness_1.Database.destroy();
        await harness_1.Database.use("forgedb");
        strict_1.default.equal(await harness_1.Database.count(), 1);
        strict_1.default.ok((await harness_1.Database.get(harness_1.TimerKind.timeout, "Party \ud83c"))?.isPaused());
    });
});
//# sourceMappingURL=upgrade.test.js.map