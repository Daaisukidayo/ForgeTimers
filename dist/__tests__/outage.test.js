"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const Logger_1 = require("../structures/@internal/Logger");
const types_1 = require("../types");
const harness_1 = require("./support/harness");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
/** Simulates a lost connection by making a storage operation fail after startup. */
function breaks(...calls) {
    for (const call of calls) {
        (0, harness_1.patchDatabase)(call, () => async () => {
            throw new Error(`the database went away (${call})`);
        });
    }
}
/** Simulates a connection lost right after a write, so the record is saved but the write reports an error. */
function losesReplies() {
    (0, harness_1.patchDatabase)("set", (real) => async (row) => {
        await real(row);
        throw new Error("the reply was lost");
    });
}
const timer = (name, kind = harness_1.TimerKind.timeout, duration = 50) => new harness_1.Timer({ name, kind, code: `$testMark[${name}]`, duration, channelID: "chan-1" });
/** Simulates a connection reset during the first deletion, before or after the record is deleted. */
function resetsFirstDeletion(t, afterDeleting = false) {
    const store = harness_1.Database["activeStore"];
    const real = store.delete.bind(store);
    let failures = 1;
    t.mock.method(store, "delete", async (...args) => {
        const fails = failures-- > 0;
        if (fails && !afterDeleting)
            throw new Error("the connection was reset");
        const result = await real(...args);
        if (fails)
            throw new Error("the connection was reset");
        return result;
    });
}
/** Returns the data of each timer that `timerCancel` reports during the task. */
async function canceledData(task) {
    const canceled = [];
    const onCancel = ({ timer }) => void canceled.push(timer?.data);
    harness.ext.emitter.on(types_1.TimerEvent.timerCancel, onCancel);
    try {
        await task();
    }
    finally {
        harness.ext.emitter.off(types_1.TimerEvent.timerCancel, onCancel);
    }
    return canceled;
}
(0, node_test_1.describe)("a database that never opened", () => {
    (0, node_test_1.it)("runs timers without writing a tick or a spent timeout down", async () => {
        const writes = [];
        (0, harness_1.patchDatabase)("set", () => async (t) => void writes.push(`set:${t.name}`));
        (0, harness_1.patchDatabase)("delete", () => async (_kind, name) => (writes.push(`delete:${name}`), { affected: 0 }));
        const ready = harness.ext.ready;
        harness.ext.ready = Promise.resolve(false);
        try {
            await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];50;beat]$setTimeout[$testMark[once];50;once]");
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((m) => m === "tick").length >= 2), "the interval stopped");
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("once")), "the timeout never ran");
            strict_1.default.deepEqual(writes, [], "it wrote to a storage that is not open");
        }
        finally {
            harness.ext.ready = ready;
        }
    });
    (0, node_test_1.it)("reports the data of a canceled timer", async () => {
        const ready = harness.ext.ready;
        harness.ext.ready = Promise.resolve(false);
        try {
            const canceled = await canceledData(async () => {
                await (0, harness_1.run)(harness, "$setTimeout[x;1h;a;;;payload]");
                strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;a]"), "true");
                strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;a]"), "false");
            });
            strict_1.default.deepEqual(canceled, ["payload"]);
        }
        finally {
            harness.ext.ready = ready;
        }
    });
    (0, node_test_1.it)("cancels a timer requested right before the cancel", async () => {
        const manager = harness.ext.timersManager;
        const ready = harness.ext.ready;
        harness.ext.ready = Promise.resolve(false);
        try {
            const requested = timer("a", harness_1.TimerKind.timeout, 60_000);
            requested.data = "payload";
            const canceled = await canceledData(async () => {
                const started = manager.start(requested, async () => undefined);
                strict_1.default.deepEqual(await manager.stop(harness_1.TimerKind.timeout, "a"), { cleared: true, forgotten: false });
                await started;
            });
            strict_1.default.equal(manager.isLive(harness_1.TimerKind.timeout, "a"), false);
            strict_1.default.deepEqual(canceled, ["payload"]);
            await manager.start(timer("a", harness_1.TimerKind.timeout, 60_000), async () => undefined);
            strict_1.default.deepEqual(await manager.stop(harness_1.TimerKind.timeout, "a"), { cleared: true, forgotten: false });
        }
        finally {
            harness.ext.ready = ready;
        }
    });
});
(0, node_test_1.it)("deletes a finished timeout if the first attempt fails, so that it does not run again", async (t) => {
    const log = t.mock.method(Logger_1.Logger, "error", () => undefined);
    resetsFirstDeletion(t);
    await (0, harness_1.run)(harness, "$setTimeout[$testMark[once];20;a]");
    strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("once")));
    strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "a")), 1000), "the record is left");
    strict_1.default.deepEqual(harness_1.marks, ["once"]);
    strict_1.default.match(String(log.mock.calls[0]?.arguments[0]), /connection was reset/);
});
(0, node_test_1.it)("deletes the record of a canceled timer if the first attempt fails", async (t) => {
    t.mock.method(Logger_1.Logger, "error", () => undefined);
    await (0, harness_1.run)(harness, "$setTimeout[x;1h;a]");
    resetsFirstDeletion(t);
    strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;a]"), "true");
    strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "a"), null);
});
(0, node_test_1.it)("deletes the record if the pool still returns the closed connection right after the failure", async (t) => {
    t.mock.method(Logger_1.Logger, "error", () => undefined);
    await (0, harness_1.run)(harness, "$setTimeout[x;1h;a]");
    const store = harness_1.Database["activeStore"];
    const real = store.delete.bind(store);
    let closed;
    let dropped = false;
    t.mock.method(store, "delete", async (...args) => {
        closed ??= new Promise((resolve) => setTimeout(resolve, 10)).then(() => void (dropped = true));
        if (!dropped)
            throw new Error("the server closed the connection");
        return real(...args);
    });
    strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;a]"), "true");
    await closed;
    strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "a"), null);
});
(0, node_test_1.it)("reports the data of a canceled timer if its record cannot be read", async (t) => {
    t.mock.method(Logger_1.Logger, "error", () => undefined);
    await (0, harness_1.run)(harness, "$setTimeout[x;1h;a;;;payload]");
    breaks("get");
    const canceled = await canceledData(() => (0, harness_1.run)(harness, "$clearTimer[timeout;a]"));
    strict_1.default.deepEqual(canceled, ["payload"]);
});
(0, node_test_1.it)("reports a dropped timer if the reply to its deletion is lost", async (t) => {
    t.mock.method(Logger_1.Logger, "error", () => undefined);
    const expired = timer("a");
    expired.config = { maxOverdue: 10 };
    await (0, harness_1.persist)(expired, Date.now() - 1000);
    resetsFirstDeletion(t, true);
    const reported = [];
    const onDrop = ({ timer }) => void reported.push(timer?.name);
    const onReady = ({ event }) => void reported.push(event);
    harness.ext.emitter.on(types_1.TimerEvent.timerDrop, onDrop).on(types_1.TimerEvent.timersReady, onReady);
    try {
        await harness.ready();
    }
    finally {
        harness.ext.emitter.off(types_1.TimerEvent.timerDrop, onDrop).off(types_1.TimerEvent.timersReady, onReady);
    }
    strict_1.default.deepEqual(reported, ["a", { restored: 0, dropped: 1 }]);
});
(0, node_test_1.it)("does not repeat a deletion after SQLite has waited for a lock", async (t) => {
    t.mock.method(Logger_1.Logger, "error", () => undefined);
    let attempts = 0;
    t.mock.method(harness_1.Database["activeStore"], "delete", async () => {
        attempts++;
        throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
    });
    await (0, harness_1.run)(harness, "$setTimeout[$testMark[once];20;a]");
    strict_1.default.ok(await (0, harness_1.waitFor)(() => attempts > 0 && !harness.client.timeouts.has("a")));
    await harness.client.timers.scheduler.waitForPendingWrites(harness_1.TimerKind.timeout, "a");
    strict_1.default.equal(attempts, 1);
});
(0, node_test_1.it)("keeps the previous schedule when a replacement fails", async () => {
    await (0, harness_1.run)(harness, "$setTimeout[old;1h;a]");
    const original = harness.client.timeouts.get("a");
    breaks("set");
    await strict_1.default.rejects(harness.ext.timersManager.start(timer("a"), async () => undefined));
    strict_1.default.equal(harness.client.timeouts.get("a"), original);
    strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "a"))?.code, "old");
});
(0, node_test_1.it)("keeps the previous record when a replacement is saved but reports an error", async () => {
    await (0, harness_1.run)(harness, "$setTimeout[old;1h;a]");
    const original = harness.client.timeouts.get("a");
    losesReplies();
    await strict_1.default.rejects(harness.ext.timersManager.start(timer("a"), async () => undefined), /reply was lost/);
    strict_1.default.equal(harness.client.timeouts.get("a"), original);
    strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "a"))?.code, "old");
});
for (const paused of [false, true]) {
    (0, node_test_1.it)(`starts a timer that is saved but reports an error${paused ? ", replacing a paused one" : ""}`, async () => {
        if (paused) {
            const previous = timer("a");
            previous.pausedAt = Date.now();
            await (0, harness_1.persist)(previous);
        }
        losesReplies();
        await (0, harness_1.run)(harness, "$setTimeout[new;1h;a]");
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(harness.client.timeouts.has("a"));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "a"))?.code, "new");
    });
}
(0, node_test_1.it)("leaves a paused timer alone if its replacement cannot be saved", async () => {
    const previous = timer("a");
    previous.pausedAt = Date.now();
    await (0, harness_1.persist)(previous);
    breaks("set");
    await strict_1.default.rejects(harness.ext.timersManager.start(timer("a"), async () => undefined));
    strict_1.default.equal(harness.client.timeouts.has("a"), false);
    strict_1.default.ok((await harness_1.Database.get(harness_1.TimerKind.timeout, "a"))?.isPaused());
});
(0, node_test_1.it)("controls a timer that ran in memory before it was saved", async () => {
    const manager = harness.ext.timersManager;
    const reused = timer("a", harness_1.TimerKind.timeout, 60_000);
    breaks("set", "get");
    await manager.start(reused, async () => undefined);
    manager.clear(harness_1.TimerKind.timeout, "a");
    (0, harness_1.restoreDatabase)();
    losesReplies();
    await manager.start(reused, async () => undefined);
    (0, harness_1.restoreDatabase)();
    strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;a]"), "true");
});
for (const [control, duration, live] of [
    ["$pauseTimer[interval;a]", 3_600_000, false],
    ["$rescheduleTimer[interval;a;2h]", 7_200_000, true],
]) {
    (0, node_test_1.it)(`applies ${control} if the change is saved but reports an error`, async () => {
        await (0, harness_1.run)(harness, "$setInterval[x;1h;a]");
        losesReplies();
        strict_1.default.equal(await (0, harness_1.run)(harness, control), "true");
        const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "a");
        strict_1.default.equal(stored?.duration, duration);
        strict_1.default.equal(stored?.isPaused(), !live);
        strict_1.default.equal(harness.client.intervals.has("a"), live);
    });
    (0, node_test_1.it)(`refuses ${control} if the change cannot be saved`, async () => {
        await (0, harness_1.run)(harness, "$setInterval[x;1h;a]");
        const original = harness.client.intervals.get("a");
        breaks("set");
        strict_1.default.equal(await (0, harness_1.run)(harness, control), "false");
        strict_1.default.equal(harness.client.intervals.get("a"), original);
    });
}
(0, node_test_1.it)("reports neither a drop nor a cancellation when a paused row survives", async () => {
    const row = timer("a");
    row.pausedAt = Date.now();
    row.config = { persist: false };
    await (0, harness_1.persist)(row);
    const events = [];
    const cancel = () => {
        events.push("cancel");
    };
    const drop = () => {
        events.push("drop");
    };
    const { emitter } = harness.ext;
    emitter.on("timerCancel", cancel);
    emitter.on("timerDrop", drop);
    try {
        breaks("delete");
        await harness.ready();
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;a]"), "false");
        strict_1.default.deepEqual(events, []);
    }
    finally {
        emitter.off("timerCancel", cancel);
        emitter.off("timerDrop", drop);
    }
});
(0, node_test_1.describe)("a database that fails for a sharded bot", () => {
    (0, node_test_1.beforeEach)(() => (harness.client.shard = { ids: [0], count: 2 }));
    (0, node_test_1.afterEach)(() => (harness.client.shard = null));
    const start = (timer, whileRunning) => harness.ext.timersManager["scheduler"].saveAndScheduleTimer(timer, async () => {
        await whileRunning?.();
        return { ran: !!harness_1.marks.push(timer.name) };
    });
    (0, node_test_1.it)("runs a timeout it could not write down", async () => {
        breaks("set");
        await start(timer("n"));
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n")), "the timer never ran");
    });
    (0, node_test_1.it)("saves an interval it could not write down at a later tick", async () => {
        breaks("set");
        await start(timer("n", harness_1.TimerKind.interval));
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 2), "the interval stopped");
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await (0, harness_1.waitFor)(async () => !!(await harness_1.Database.get(harness_1.TimerKind.interval, "n"))), "no tick saved the record");
    });
    (0, node_test_1.it)("restores the record of an interval if its failed replacement could not be undone", async (t) => {
        const first = timer("n", harness_1.TimerKind.interval);
        const second = timer("n", harness_1.TimerKind.interval, 60_000);
        second.timestamp = first.timestamp + 1;
        await start(first);
        losesReplies();
        const undo = t.mock.method(harness_1.Database, "rollbackStart", async () => {
            throw new Error("the database went away (rollbackStart)");
        });
        await strict_1.default.rejects(start(second));
        undo.mock.restore();
        (0, harness_1.restoreDatabase)();
        const saved = async () => (await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.timestamp === first.timestamp;
        strict_1.default.ok(await (0, harness_1.waitFor)(saved), "the record of the failed start stayed");
        strict_1.default.ok(harness.client.intervals.has("n"), "the interval stopped");
    });
    (0, node_test_1.it)("restores the record of an interval if a pause was saved but reported a failure", async () => {
        const manager = harness.ext.timersManager;
        await start(timer("n", harness_1.TimerKind.interval));
        (0, harness_1.patchDatabase)("set", (real) => async (row) => {
            await real(row);
            breaks("get");
            throw new Error("the reply was lost");
        });
        strict_1.default.equal(await manager["pauseTimer"](harness_1.TimerKind.interval, "n"), false);
        (0, harness_1.restoreDatabase)();
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.isPaused(), true);
        const active = async () => (await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.isPaused() === false;
        strict_1.default.ok(await (0, harness_1.waitFor)(active), "the record stayed paused");
    });
    for (const outcome of ["can", "cannot"]) {
        (0, node_test_1.it)(`keeps a record that another manager saves while a timeout runs if it ${outcome} be read`, async () => {
            const manager = harness.ext.timersManager;
            const replacement = timer("n", harness_1.TimerKind.timeout, 60_000);
            replacement.timestamp += 1000;
            await start(timer("n"), async () => {
                await harness_1.Database.set(replacement);
                if (outcome === "cannot")
                    breaks("get");
            });
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n") && !manager.isLive(harness_1.TimerKind.timeout, "n")));
            await manager["scheduler"].waitForPendingWrites(harness_1.TimerKind.timeout, "n");
            (0, harness_1.restoreDatabase)();
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))?.timestamp, replacement.timestamp);
        });
    }
    (0, node_test_1.it)("runs a timeout if its record is not read in time", async () => {
        const scheduler = harness.ext.timersManager["scheduler"];
        const { readTimeout } = scheduler;
        Object.assign(scheduler, { readTimeout: 50 });
        let reply;
        const pending = new Promise((resolve) => (reply = resolve));
        try {
            await start(timer("n"));
            (0, harness_1.patchDatabase)("get", () => () => pending);
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n")), "the timer never ran");
        }
        finally {
            reply(null);
            Object.assign(scheduler, { readTimeout });
        }
    });
});
(0, node_test_1.describe)("a database that fails after startup", () => {
    (0, node_test_1.it)("keeps running a timer it could not write down", async () => {
        breaks("set");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$setTimeout[$testMark[unsaved];50;n]"), "");
        strict_1.default.ok(harness.client.timeouts.has("n"), "a failed write must not cost the live timer");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("unsaved")), "the timer never ran");
    });
    for (const [outcome, fail] of [
        ["fails", () => breaks("set")],
        ["and the next read fail", () => breaks("set", "get")],
        ["loses its reply", losesReplies],
    ]) {
        (0, node_test_1.it)(`runs a timeout that starts itself again if the write ${outcome}`, async () => {
            await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[again];50;n];50;n]");
            fail();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("again")), "the timeout did not start again");
            (0, harness_1.restoreDatabase)();
            strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))), "a spent timeout stayed in storage");
        });
    }
    (0, node_test_1.it)("deletes a finished timeout whose write lost its reply and could not be checked", async () => {
        losesReplies();
        breaks("get");
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];50;n]");
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran")), "the timeout never ran");
        strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))), "a spent timeout stayed in storage");
    });
    const unsaved = () => breaks("set", "get");
    const unconfirmed = () => {
        losesReplies();
        breaks("get");
    };
    for (const [title, first, second] of [
        ["saved but unconfirmed, then not saved", unconfirmed, () => breaks("set")],
        ["saved but unconfirmed, then neither saved nor read", unconfirmed, unsaved],
        ["neither saved nor read, then saved but unconfirmed", unsaved, unconfirmed],
    ]) {
        (0, node_test_1.it)(`deletes the record of a timeout that starts itself again: ${title}`, async () => {
            first();
            await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[again];50;n]$testMark[first];50;n]");
            (0, harness_1.restoreDatabase)();
            second();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("first")), "the timeout never ran");
            (0, harness_1.restoreDatabase)();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("again")), "the timeout did not start again");
            strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))), "a spent timeout stayed in storage");
        });
    }
    (0, node_test_1.it)("deletes the record of a timeout that was created before the one it replaces", async () => {
        const manager = harness.ext.timersManager;
        const second = timer("n");
        const first = timer("n", harness_1.TimerKind.timeout, 60);
        unsaved();
        await manager.start(first, async () => {
            unconfirmed();
            await manager.start(second, async () => void harness_1.marks.push("again"));
            (0, harness_1.restoreDatabase)();
        });
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("again")), "the timeout did not start again");
        strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))), "a spent timeout stayed in storage");
    });
    (0, node_test_1.it)("keeps an unread record that was created after the timeout in memory", async () => {
        const manager = harness.ext.timersManager;
        const paused = timer("n");
        paused.timestamp += 1000;
        paused.pausedAt = Date.now();
        await (0, harness_1.persist)(paused);
        unsaved();
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];50;n]");
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran") && !manager.isLive(harness_1.TimerKind.timeout, "n")));
        strict_1.default.ok(await manager.exists(harness_1.TimerKind.timeout, "n"), "the record of another timer was deleted");
    });
    for (const moment of ["starts", "is cancelled"]) {
        (0, node_test_1.it)(`does not run the code of another timer while a timer in memory ${moment}`, async () => {
            const manager = harness.ext.timersManager;
            const paused = timer("n");
            paused.pausedAt = Date.now();
            await (0, harness_1.persist)(paused);
            breaks("set");
            let reads = 0;
            (0, harness_1.patchDatabase)("get", (read) => async (...args) => {
                if (!reads++)
                    throw new Error("the database went away (get)");
                return read(...args);
            });
            const started = manager.start(timer("n", harness_1.TimerKind.timeout, 60_000), async () => undefined);
            if (moment === "is cancelled")
                await started;
            const executed = manager.execute(harness_1.TimerKind.timeout, "n");
            if (moment === "is cancelled")
                await manager.stop(harness_1.TimerKind.timeout, "n");
            strict_1.default.equal(await executed, false);
            strict_1.default.deepEqual(harness_1.marks, []);
        });
    }
    (0, node_test_1.it)("does not pause the old record of a timeout that started itself again", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[again];1h;n]$testMark[first];50;n]");
        breaks("set");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("first")), "the timeout never ran");
        (0, harness_1.restoreDatabase)();
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;n]"), "false");
        strict_1.default.ok(harness.client.timeouts.has("n"), "the new timeout was cancelled");
    });
    (0, node_test_1.it)("keeps an unread record when a timeout in memory starts itself again", async () => {
        const manager = harness.ext.timersManager;
        const paused = timer("n");
        paused.pausedAt = Date.now();
        await (0, harness_1.persist)(paused);
        breaks("set", "get");
        await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[again];50;n];50;n]");
        (0, harness_1.restoreDatabase)();
        breaks("set");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("again") && !manager.isLive(harness_1.TimerKind.timeout, "n")));
        strict_1.default.ok(await manager.exists(harness_1.TimerKind.timeout, "n"), "the record of another timer was deleted");
    });
    (0, node_test_1.it)("keeps an unread record while an interval in memory ticks", async () => {
        const paused = timer("n", harness_1.TimerKind.interval);
        paused.pausedAt = Date.now();
        await (0, harness_1.persist)(paused);
        breaks("set", "get");
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];50;n]");
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((m) => m === "tick").length >= 2), "the interval stopped");
        strict_1.default.ok((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.isPaused(), "a tick replaced another timer");
    });
    (0, node_test_1.it)("keeps ticking an interval it could not write down", async () => {
        breaks("set");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];50;n]"), "");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((m) => m === "tick").length >= 2), "the interval stopped");
    });
    (0, node_test_1.it)("still fires a timeout whose row it cannot delete afterwards", async () => {
        await harness.ext.timersManager.start(timer("n"), async () => void harness_1.marks.push("fired"));
        breaks("delete");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("fired")), "the timer never ran");
        strict_1.default.equal(harness.client.timeouts.has("n"), false, "the live handle outlived the run");
    });
    (0, node_test_1.it)("cancels a timer it cannot forget, and says the row is still there", async () => {
        await harness.ext.timersManager.start(timer("n", harness_1.TimerKind.timeout, 60_000), async () => void 0);
        breaks("delete");
        strict_1.default.deepEqual(await harness.ext.timersManager.stop(harness_1.TimerKind.timeout, "n"), { cleared: true, forgotten: false }, "a failed delete must not be reported as a forgotten timer");
        strict_1.default.equal(harness.client.timeouts.has("n"), false, "the live timer was left armed");
    });
    (0, node_test_1.it)("reports a clear as done when only the live timer could be cancelled", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[cleared];60000;n]");
        breaks("delete");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimeout[n]"), "true");
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
    });
    (0, node_test_1.it)("cancels every live timer even when the table cannot be emptied", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[a];60000;a]");
        await (0, harness_1.run)(harness, "$setInterval[$testMark[b];60000;b]");
        breaks("wipe");
        await (0, harness_1.run)(harness, "$wipeTimers$testMark[success]");
        strict_1.default.deepEqual(harness_1.marks, []);
        strict_1.default.equal((await harness_1.Database.getAll()).length, 2);
        await strict_1.default.rejects(harness.ext.timersManager.wipe(), /database went away/);
        strict_1.default.equal(harness.client.timeouts.size, 0);
        strict_1.default.equal(harness.client.intervals.size, 0);
    });
});
(0, node_test_1.describe)("a database that cannot be read at startup", () => {
    let reasons;
    const onFail = ({ event }) => void reasons.push(event?.failReason);
    (0, node_test_1.beforeEach)(() => {
        reasons = [];
        harness.ext.emitter.on("databaseFail", onFail);
    });
    (0, node_test_1.afterEach)(() => void harness.ext.emitter.off("databaseFail", onFail));
    /** Makes the first reads fail and starts up without waiting for the delays between them. Counts the reads. */
    async function startWithFailures(t, failures, onFailure) {
        let reads = 0;
        (0, harness_1.patchDatabase)("getAll", (read) => async () => {
            if (reads++ >= failures)
                return read();
            onFailure?.();
            throw new Error("the database went away");
        });
        t.mock.timers.enable({ apis: ["setTimeout"] });
        let started = false;
        void harness.ready().then(() => (started = true));
        for (let i = 0; i < 100 && !started; i++) {
            await new Promise((resolve) => setImmediate(resolve));
            t.mock.timers.runAll();
        }
        t.mock.timers.reset();
        strict_1.default.ok(started, "startup never finished");
        return reads;
    }
    (0, node_test_1.it)("restores its timers as soon as a read succeeds", async (t) => {
        await (0, harness_1.persist)(timer("n"), Date.now() - 1000);
        strict_1.default.equal(await startWithFailures(t, 2), 3);
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
        strict_1.default.deepEqual(reasons, []);
    });
    (0, node_test_1.it)("restores nothing and reports the failure if no read succeeds", async (t) => {
        await (0, harness_1.persist)(timer("n"), Date.now() - 1000);
        await startWithFailures(t, Infinity);
        strict_1.default.deepEqual(harness_1.marks, [], "a timer was restored out of a read that failed");
        strict_1.default.equal(harness.client.timeouts.size, 0);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "the record was dropped over a failed read");
        strict_1.default.equal(reasons.length, 1);
        strict_1.default.match(String(reasons[0]), /the database went away/);
    });
    (0, node_test_1.it)("is not read again after a shutdown", async (t) => {
        strict_1.default.equal(await startWithFailures(t, Infinity, () => harness.ext.timersManager.standDown()), 1);
        strict_1.default.deepEqual(reasons, []);
    });
});
(0, node_test_1.it)("runs a new timer in memory when both reads and writes fail", async () => {
    breaks("set", "get");
    strict_1.default.equal(await (0, harness_1.run)(harness, "$setTimeout[$testMark[offline];30;offline]"), "");
    strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("offline")));
});
(0, node_test_1.it)("keeps a live schedule when a replacement cannot read or write", async () => {
    await (0, harness_1.run)(harness, "$setInterval[old;1h;active]");
    const original = harness.client.intervals.get("active");
    breaks("set", "get");
    await strict_1.default.rejects(harness.ext.timersManager.start(timer("active", harness_1.TimerKind.interval), async () => undefined));
    strict_1.default.equal(harness.client.intervals.get("active"), original);
});
(0, node_test_1.it)("leaves an unreadable paused record intact after storage recovers", async () => {
    const original = timer("shared", harness_1.TimerKind.timeout, 60_000);
    original.pausedAt = Date.now();
    await (0, harness_1.persist)(original);
    breaks("set", "get");
    await harness.ext.timersManager.start(timer("shared"), async () => {
        (0, harness_1.restoreDatabase)();
        harness_1.marks.push("recovered");
    });
    strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("recovered")));
    strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "shared"))?.pausedAt, original.pausedAt);
});
/** Leaves the previous record in storage and starts a timer under the same name in memory. */
async function startInMemory(previous) {
    await (0, harness_1.persist)(previous);
    breaks("set", "get");
    await (0, harness_1.run)(harness, "$setInterval[$testMark[new];1h;shared]");
    (0, harness_1.restoreDatabase)();
    return harness.client.intervals.get("shared");
}
for (const [control, code] of [
    ["pause", "$pauseTimer[interval;shared]"],
    ["resume", "$resumeTimer[interval;shared]"],
    ["extend", "$extendTimer[interval;shared;1m]"],
    ["reschedule", "$rescheduleTimer[interval;shared;2m]"],
    ["execute", "$executeTimer[interval;shared]"],
]) {
    (0, node_test_1.it)(`does not ${control} the previous record of a timer running in memory`, async () => {
        const previous = timer("shared", harness_1.TimerKind.interval, 60_000);
        if (control === "resume")
            previous.pausedAt = Date.now();
        const active = await startInMemory(previous);
        const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "shared");
        strict_1.default.equal(await (0, harness_1.run)(harness, code), "false");
        strict_1.default.equal(harness.client.intervals.get("shared"), active, "the active timer was replaced");
        strict_1.default.deepEqual(harness_1.marks, []);
        strict_1.default.deepEqual(await harness_1.Database.get(harness_1.TimerKind.interval, "shared"), stored);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearInterval[shared]"), "true");
        strict_1.default.equal(harness.client.intervals.has("shared"), false);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "shared"), null);
    });
}
(0, node_test_1.it)("keeps a timer running in memory when a filter matches its previous record", async () => {
    const previous = timer("shared", harness_1.TimerKind.interval, 60_000);
    previous.data = "old";
    const active = await startInMemory(previous);
    strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimers[data;old]"), "1");
    strict_1.default.equal(harness.client.intervals.get("shared"), active, "the active timer was canceled");
    strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "shared"), null);
});
(0, node_test_1.it)("cancels a timer running in memory when the filter matches it as well", async () => {
    await startInMemory(timer("shared", harness_1.TimerKind.interval, 60_000));
    strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimers[name;shared]"), "1");
    strict_1.default.equal(harness.client.intervals.has("shared"), false, "the active timer kept running");
    strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "shared"), null);
});
for (const [code, canceled] of [
    ["$clearInterval[shared]", "$testMark[new]"],
    ["$clearTimers[name;shared]", "$testMark[new]"],
    ["$wipeTimers", "$testMark[new]"],
    ["$clearTimers[data;old]", "$testMark[shared]"],
]) {
    (0, node_test_1.it)(`reports the timer that ${code} cancels while another one is stored`, async () => {
        const previous = timer("shared", harness_1.TimerKind.interval, 60_000);
        previous.data = "old";
        await startInMemory(previous);
        const reported = [];
        const onCancel = ({ timer }) => void reported.push(timer?.code);
        harness.ext.emitter.on("timerCancel", onCancel);
        try {
            await (0, harness_1.run)(harness, code);
        }
        finally {
            harness.ext.emitter.off("timerCancel", onCancel);
        }
        strict_1.default.deepEqual(reported, [canceled]);
    });
}
//# sourceMappingURL=outage.test.js.map