"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const promises_1 = require("node:fs/promises");
const node_test_1 = require("node:test");
const forgescript_1 = require("@tryforge/forgescript");
const harness_1 = require("./support/harness");
const structures_1 = require("../structures");
const types_1 = require("../types");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
function configure(timeoutConfig, intervalConfig) {
    Object.assign(harness.ext.options, { timeoutConfig, intervalConfig });
}
const stored = (kind, duration, dueIn, name = "n", code = `$testMark[${name}]`) => (0, harness_1.persist)(new harness_1.Timer({ name, kind, code, duration, channelID: "chan-1" }), Date.now() + dueIn);
(0, node_test_1.describe)("restoring timeouts", () => {
    (0, node_test_1.it)("ignores a row cancelled while the startup read was pending", async () => {
        await stored(harness_1.TimerKind.timeout, 1000, -50);
        (0, harness_1.patchDatabase)("getAll", (real) => async () => {
            const rows = await real();
            await harness.ext.timersManager.stop(harness_1.TimerKind.timeout, "n");
            return rows;
        });
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, []);
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
    });
    (0, node_test_1.it)("keeps the handle when a pause cannot be saved", async () => {
        await stored(harness_1.TimerKind.timeout, 60_000, 60_000);
        await harness.ready();
        (0, harness_1.patchDatabase)("set", () => async () => {
            throw new Error("write failed");
        });
        strict_1.default.equal(await harness.ext.timersManager.pause(harness_1.TimerKind.timeout, "n"), false);
        strict_1.default.ok(harness.client.timeouts.has("n"));
    });
    (0, node_test_1.it)("re-arms one that is not due yet and keeps its record", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, 60_000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "it is not due, it must not fire");
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"));
    });
    (0, node_test_1.it)("fires one that came due while the app was down, then forgets it", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null, "a fired timeout is spent");
    });
    (0, node_test_1.it)("runs a timeout no more than twice if its code stops the process", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran]$djsEval[ctx.client.timers.standDown()];20;n]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0), "it never ran");
        for (let startup = 0; startup < 3; startup++) {
            harness.disarm();
            await harness.ready();
        }
        strict_1.default.deepEqual(harness_1.marks, ["ran", "ran"]);
    });
    (0, node_test_1.it)("saves a timer without a transaction that could undo the mark of another one", async (t) => {
        // All timers share one SQLite connection, and an open transaction is rolled back if the code stops the process
        const { source } = harness_1.Database["activeStore"];
        const { mock } = t.mock.method(source.logger, "logQuery");
        await stored(harness_1.TimerKind.timeout, 3_600_000, 60_000);
        const statements = mock.calls.map((call) => call.arguments[0].split(" ")[0]);
        strict_1.default.deepEqual(statements, ["SELECT", "INSERT"]);
    });
    (0, node_test_1.it)("starts an overdue timeout right after its mark, before other code can stop the process", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "n", "$djsEval[ctx.client.check()]");
        // Stays undefined if the timeout is never marked
        let waited;
        let late;
        harness.client.check = () => void (late = waited);
        (0, harness_1.patchDatabase)("replace", (real) => async (expected, record) => {
            const written = await real(expected, record);
            waited = false;
            setImmediate(() => (waited = true));
            return written;
        });
        await harness.ready();
        strict_1.default.equal(late, false);
    });
    (0, node_test_1.it)("does not start an overdue timeout that lost its name while it was being marked", async (t) => {
        let active;
        const start = forgescript_1.Interpreter.run;
        t.mock.method(forgescript_1.Interpreter, "run", (ctx) => {
            active = harness.client.timers.scheduler.getClaim("timeout", "n") !== undefined;
            return start.call(forgescript_1.Interpreter, ctx);
        });
        const outcomes = new Set();
        for (let turns = 0; turns < 30; turns++) {
            active = undefined;
            await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
            (0, harness_1.patchDatabase)("replace", (real) => async (expected, record) => {
                const written = await real(expected, record);
                void (async () => {
                    for (let turn = 0; turn < turns; turn++)
                        await null;
                    await harness.client.timers.stop(harness_1.TimerKind.timeout, "n");
                })();
                return written;
            });
            await harness.ready();
            (0, harness_1.restoreDatabase)();
            strict_1.default.notEqual(active, false, `canceled ${turns} turns after the mark`);
            outcomes.add(active === true);
        }
        strict_1.default.equal(outcomes.size, 2, "the cancels have to come both before and after the start");
    });
    (0, node_test_1.it)("keeps the mark of an overdue run out of the config property", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "n", "$testMark[$getTimer[timeout;n;config]]");
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["{}"]);
    });
    (0, node_test_1.it)("keeps a timeout rescheduled after its run at startup was interrupted", async () => {
        const code = "$testMark[ran]$djsEval[ctx.client.timers.standDown()]";
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "n", code);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["ran"]);
        harness.disarm();
        strict_1.default.equal(await harness.client.timers.reschedule(harness_1.TimerKind.timeout, "n", 60_000), true);
        harness.disarm();
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
    for (const when of ["at once", "a moment later"]) {
        (0, node_test_1.it)(`keeps an overdue timeout for the next startup if the one before it stops the process ${when}`, async () => {
            await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "first");
            await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "stop", "$djsEval[ctx.client.stop()]");
            await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000, "last");
            // A stopped process cannot change its records
            let stopped = false;
            (0, harness_1.patchDatabase)("replace", (real) => async (expected, record) => {
                const written = !stopped && (await real(expected, record));
                // Drivers with their own threads answer before the event loop gets to timers that are already due
                await (0, promises_1.stat)(".");
                return written;
            });
            const stop = () => {
                stopped = true;
                harness.client.timers.standDown();
            };
            harness.client.stop = () => {
                if (when === "at once")
                    return stop();
                setTimeout(stop, 1);
                const due = performance.now() + 5;
                while (performance.now() < due)
                    ;
            };
            await harness.ready();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => stopped));
            (0, harness_1.restoreDatabase)();
            harness.disarm();
            harness_1.marks.length = 0;
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, ["last"]);
        });
    }
    (0, node_test_1.it)("discards one that is later than maxOverdue allows, without running it", async () => {
        configure({ maxOverdue: 10_000 }, {});
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "too late to be worth running");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("measures lateness against the due time, not the downtime", async () => {
        configure({ maxOverdue: 10_000 }, {});
        await stored(harness_1.TimerKind.timeout, 90 * 24 * 60 * 60 * 1000, 60_000);
        await harness.ready();
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "a timer due later is never overdue");
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
    (0, node_test_1.it)("drops stored timers when persist is off", async () => {
        configure({ persist: false }, {});
        await stored(harness_1.TimerKind.timeout, 3_600_000, 60_000);
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
    });
});
(0, node_test_1.describe)("restoring intervals", () => {
    (0, node_test_1.it)("drops stored intervals when persist is off", async () => {
        configure({}, { persist: false });
        await stored(harness_1.TimerKind.interval, 10_000, 60_000);
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null);
        strict_1.default.equal(harness.client.intervals.has("n"), false);
    });
    (0, node_test_1.it)("replays nothing by default", async () => {
        await stored(harness_1.TimerKind.interval, 10_000, -35_000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "restoredTicksLimit defaults to 0");
        strict_1.default.equal(harness.client.intervals.has("n"), true, "but the schedule still resumes");
    });
    (0, node_test_1.it)("replays every missed tick at Infinity", async () => {
        configure({}, { restoredTicksLimit: Infinity });
        await stored(harness_1.TimerKind.interval, 10_000, -35_000);
        await harness.ready();
        strict_1.default.equal(harness_1.marks.length, 4, `expected 4 missed ticks, replayed ${harness_1.marks.length}`);
        strict_1.default.equal(harness.client.intervals.has("n"), true);
    });
    (0, node_test_1.it)("replays at most the configured number", async () => {
        configure({}, { restoredTicksLimit: 2 });
        await stored(harness_1.TimerKind.interval, 10_000, -35_000);
        await harness.ready();
        strict_1.default.equal(harness_1.marks.length, 2);
    });
    for (const [limit, total] of [
        [Infinity, 4],
        [1, 1],
    ]) {
        (0, node_test_1.it)(`does not repeat replayed ticks after a restart with restoredTicksLimit ${limit}`, async () => {
            configure({}, { restoredTicksLimit: limit });
            const { fireAt } = await stored(harness_1.TimerKind.interval, 10_000, -35_000);
            harness.ext.emitter.once(types_1.TimerEvent.timerFire, () => harness.disarm());
            await harness.ready();
            strict_1.default.equal(harness_1.marks.length, 1, "the restart did not stop the replay");
            await harness.ready();
            strict_1.default.equal(harness_1.marks.length, total);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.fireAt, fireAt + 40_000);
        });
    }
    (0, node_test_1.it)("stops a replay $wipeTimers reaches and counts its interval", async () => {
        configure({}, { restoredTicksLimit: Infinity });
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.interval,
            code: "$testMark[n]$testMark[wiped $wipeTimers]",
            duration: 10_000,
            channelID: "chan-1",
        }), Date.now() - 35_000);
        const canceled = [];
        const onCancel = ({ timer }) => void canceled.push(timer.id);
        harness.ext.emitter.on(types_1.TimerEvent.timerCancel, onCancel);
        try {
            await harness.ready();
        }
        finally {
            harness.ext.emitter.off(types_1.TimerEvent.timerCancel, onCancel);
        }
        strict_1.default.deepEqual(harness_1.marks, ["n", "wiped 1"], "4 ticks were due, and the wipe had to stop the rest");
        strict_1.default.deepEqual(canceled, ["interval:n"]);
        strict_1.default.equal(harness.client.intervals.has("n"), false, "a wiped interval must not be re-armed");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null, "the wiped record was written back");
    });
    for (const end of ["wipe", "standDown"]) {
        (0, node_test_1.it)(`${end === "wipe" ? "still reports" : "does not report"} timersReady if ${end} ends the scan`, async () => {
            for (const name of ["a", "b", "c"])
                await stored(harness_1.TimerKind.timeout, 1000, -50, name);
            const { coordinator } = harness.client.timers;
            const restore = coordinator.coordinateRestore.bind(coordinator);
            let ended;
            coordinator.coordinateRestore = async (...args) => {
                const kept = await restore(...args);
                ended ??= Promise.resolve(harness.client.timers[end]());
                return kept;
            };
            const reported = [];
            const onReady = ({ event }) => void reported.push(event);
            harness.ext.emitter.on(types_1.TimerEvent.timersReady, onReady);
            try {
                await harness.ready();
                await ended;
            }
            finally {
                harness.ext.emitter.off(types_1.TimerEvent.timersReady, onReady);
                delete coordinator.coordinateRestore;
            }
            strict_1.default.deepEqual(reported, end === "wipe" ? [{ restored: 1, dropped: 0 }] : []);
            strict_1.default.deepEqual(harness_1.marks, [], "a canceled timeout still ran");
        });
    }
    (0, node_test_1.it)("still reports timersReady if a wipe starts before the timers are read", async () => {
        await stored(harness_1.TimerKind.timeout, 1000, -50);
        const reported = [];
        const onReady = ({ event }) => void reported.push(event);
        harness.ext.emitter.on(types_1.TimerEvent.timersReady, onReady);
        try {
            const booted = harness.ready();
            await Promise.all([booted, harness.client.timers.wipe()]);
        }
        finally {
            harness.ext.emitter.off(types_1.TimerEvent.timersReady, onReady);
        }
        strict_1.default.deepEqual(reported, [{ restored: 0, dropped: 0 }]);
        strict_1.default.deepEqual(harness_1.marks, []);
    });
    (0, node_test_1.it)("does not run an overdue timeout if its timerRestore listener stands the timers down", async () => {
        for (const name of ["a", "b"])
            await stored(harness_1.TimerKind.timeout, 1000, -50, name);
        harness.ext.emitter.once(types_1.TimerEvent.timerRestore, () => harness.client.timers.standDown());
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, []);
    });
    (0, node_test_1.it)("does not restore timers that were stood down before the client was ready", async () => {
        await stored(harness_1.TimerKind.timeout, 1000, -50);
        harness.client.timers.standDown();
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, []);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "the record has to stay for the next startup");
    });
    (0, node_test_1.it)("stops a replay the script cancels partway through", async () => {
        configure({}, { restoredTicksLimit: Infinity });
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.interval,
            code: "$testMark[n]$clearInterval[n]",
            duration: 10_000,
            channelID: "chan-1",
        }), Date.now() - 35_000);
        await harness.ready();
        strict_1.default.equal(harness_1.marks.length, 1, `4 ticks were due, the replay ran ${harness_1.marks.length} past the cancel`);
        strict_1.default.equal(harness.client.intervals.has("n"), false, "a cancelled interval must not be re-armed");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null, "the cancelled record was written back");
    });
    (0, node_test_1.it)("resumes on the time left rather than a whole fresh tick", { timeout: 60_000 }, async () => {
        await stored(harness_1.TimerKind.interval, 30_000, 5_000);
        await harness.ready();
        const fired = await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1, 20_000);
        strict_1.default.ok(fired, "the tick was five seconds away, not 30s");
    });
    (0, node_test_1.it)("skips a stale tick past maxOverdue and carries on", async () => {
        configure({}, { maxOverdue: 1000, restoredTicksLimit: Infinity });
        await stored(harness_1.TimerKind.interval, 60_000, -60_000);
        const restoredAt = Date.now();
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "the stale tick is skipped, not replayed");
        strict_1.default.equal(harness.client.intervals.has("n"), true);
        const row = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
        strict_1.default.ok(row.fireAt > restoredAt, "the schedule was moved forward");
    });
});
(0, node_test_1.it)("resumes a late interval even if its new deadline cannot be saved", async () => {
    configure({}, { maxOverdue: 1000 });
    await stored(harness_1.TimerKind.interval, 60_000, -30_000);
    (0, harness_1.patchDatabase)("set", () => async () => {
        throw new Error("database is locked");
    });
    await harness.ready();
    strict_1.default.ok(harness.client.intervals.has("n"), "one failed write silenced it until the next restart");
    strict_1.default.deepEqual(harness_1.marks, []);
});
(0, node_test_1.describe)("a name being scheduled while startup reads the old record", () => {
    for (const kind of [harness_1.TimerKind.interval, harness_1.TimerKind.timeout]) {
        (0, node_test_1.it)(`keeps the new ${kind} rather than the late one it replaces`, async () => {
            configure({ maxOverdue: 1000 }, { maxOverdue: 1000 });
            await stored(kind, 60_000, -30_000);
            (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
                await new Promise((resolve) => setTimeout(resolve, 100));
                return real(timer);
            });
            const native = kind === harness_1.TimerKind.interval ? "$setInterval" : "$setTimeout";
            const scheduled = (0, harness_1.run)(harness, `${native}[$testMark[new];1h;n]`);
            await new Promise((resolve) => setTimeout(resolve, 20));
            await Promise.all([harness.ready(), scheduled]);
            strict_1.default.equal((await harness_1.Database.get(kind, "n"))?.code, "$testMark[new]");
            strict_1.default.ok(harness.ext.timersManager.isLive(kind, "n"));
        });
    }
    (0, node_test_1.it)("keeps the record of a timer that starts right before the late one is deleted", async (t) => {
        configure({ maxOverdue: 1000 }, { maxOverdue: 1000 });
        await stored(harness_1.TimerKind.timeout, 60_000, -30_000);
        const scheduler = harness.ext.timersManager["scheduler"];
        const wait = scheduler.waitForPendingWrites.bind(scheduler);
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60_000 });
        let started;
        t.mock.method(scheduler, "waitForPendingWrites", async (kind, name) => {
            await wait(kind, name);
            // The new record is queued after the wait but before the deletion
            started ??= scheduler.saveAndScheduleTimer(timer, async () => ({ ran: true }));
        });
        await harness.ready();
        await started;
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))?.code, "new");
        strict_1.default.ok(harness.client.timeouts.has("n"));
    });
});
(0, node_test_1.describe)("a name that is already live", () => {
    (0, node_test_1.it)("is left to the timer holding it, row and all", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[live];3600000;n]");
        // Insert the record directly to prevent scheduling from overwriting it
        const stale = new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[stored]",
            duration: 1000,
            channelID: "chan-1",
        });
        await (0, harness_1.persist)(stale, Date.now() - 60_000);
        await harness.ready();
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => harness_1.marks.includes("stored"), 300)), "the stored code ran over a live timer");
        strict_1.default.equal(harness.client.timeouts.has("n"), true, "the live timer was disarmed by the restore");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "and its row was thrown away");
    });
});
(0, node_test_1.describe)("the stored schema", () => {
    (0, node_test_1.it)("keeps a row with malformed variables and restores the remaining timers", async () => {
        const bad = await stored(harness_1.TimerKind.timeout, 1000, -1000, "bad");
        bad.vars = { environment: { count: { $forge: "bigint", value: "invalid" } } };
        await harness_1.Database.set(bad);
        await stored(harness_1.TimerKind.timeout, 1000, -1000, "good");
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["good"]);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "bad"));
    });
    (0, node_test_1.it)("leaves a row written by a newer build alone", async () => {
        const timer = await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
        timer.version = harness_1.Timer.SCHEMA_VERSION + 1;
        await harness_1.Database.set(timer);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "it must not be read with the wrong rules");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "nor thrown away");
    });
    (0, node_test_1.it)("reads a row from before the schema as plain json", async () => {
        const legacy = { $forge: "date", value: "not a date" };
        const timer = new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$env[cfg]]",
            duration: 1000,
            channelID: "chan-1",
        });
        timer.version = null;
        timer.vars = { keywords: {}, environment: { cfg: legacy }, localFunctions: {} };
        await (0, harness_1.persist)(timer, Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [JSON.stringify(legacy, null, 4)], "a row written before the envelope existed must not be read as one");
    });
    (0, node_test_1.it)("carries a date through the database and back", async () => {
        const when = new Date("2026-08-27T12:00:00.000Z");
        const timer = new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$env[when]]",
            duration: 1000,
            channelID: "chan-1",
            vars: (0, structures_1.snapshotVars)({ keywords: {}, environment: { when }, localFunctions: {} }, "test"),
        });
        await (0, harness_1.persist)(timer, Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [JSON.stringify(when)], "a Date renders quoted, a plain iso string renders bare and a raw envelope renders as an object");
    });
    // Simulate an unknown timer kind from a newer release
    (0, node_test_1.it)("leaves a kind this build has no map for alone", async () => {
        const future = new harness_1.Timer({
            name: "later",
            kind: "weekly",
            code: "$testMark[later]",
            duration: 1000,
            channelID: "chan-1",
        });
        await (0, harness_1.persist)(future, Date.now() - 1000);
        await stored(harness_1.TimerKind.timeout, 1000, -1000);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n")), "one unreadable row stopped the rest of the boot");
        strict_1.default.deepEqual(harness_1.marks, ["n"], "a kind with no map behind it must not be run");
        strict_1.default.equal(harness.client.timeouts.has("later"), false);
        strict_1.default.equal(harness.client.intervals.has("later"), false);
        strict_1.default.ok(await harness_1.Database.get("weekly", "later"), "the row was thrown away rather than left alone");
    });
});
(0, node_test_1.describe)("an interval stored with no duration", () => {
    (0, node_test_1.it)("is picked back up and keeps ticking, rather than dropped or replayed", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "spin", kind: harness_1.TimerKind.interval, code: "$testMark[tick]", duration: 0 }), Date.now() - 1000);
        await harness.ready();
        const ticked = await (0, harness_1.waitFor)(() => harness_1.marks.filter((mark) => mark === "tick").length >= 2, 2000);
        harness.disarm();
        strict_1.default.ok(ticked, `it never came back, ${harness_1.marks.length} ticks ran`);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "spin"), "its record was thrown away");
    });
});
//# sourceMappingURL=restore.test.js.map