"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const types_1 = require("../types");
const harness_1 = require("./support/harness");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function withSlowWrites(delay, fn) {
    (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
        await sleep(delay);
        return real(timer);
    });
    try {
        return await fn();
    }
    finally {
        (0, harness_1.restoreDatabase)();
    }
}
(0, node_test_1.describe)("cancelling while a tick is in flight", () => {
    (0, node_test_1.it)("does not let a cancelled interval come back", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];60;pulse]");
        await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1);
        await withSlowWrites(600, async () => {
            await sleep(150);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearInterval[pulse]"), "true");
        });
        harness_1.marks.length = 0;
        await sleep(500);
        strict_1.default.equal(harness_1.marks.length, 0, "a cancelled interval kept ticking");
        strict_1.default.equal(harness.client.intervals.has("pulse"), false, "and armed itself again");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "pulse"), null, "and wrote itself back");
    });
    (0, node_test_1.it)("does not leave the row behind when the write lands after the cancel", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];60;pulse]");
        await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1);
        await withSlowWrites(600, async () => {
            await sleep(150);
            await (0, harness_1.run)(harness, "$clearInterval[pulse]");
            await sleep(700);
        });
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "pulse"), null);
    });
});
(0, node_test_1.it)("rechecks filters when a matching name is reused during a scan", async () => {
    await (0, harness_1.run)(harness, "$setTimeout[old;1h;a]");
    (0, harness_1.patchDatabase)("getAll", (real) => async () => {
        const rows = await real();
        await (0, harness_1.run)(harness, "$setTimeout[new;2h;a]");
        return rows;
    });
    strict_1.default.equal(String(await (0, harness_1.run)(harness, "$clearTimers[code;old]")), "0");
    strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "a"))?.code, "new");
});
(0, node_test_1.it)("drains a pending first write without arming or counting it during a wipe", { timeout: 10000 }, async () => {
    let release;
    let notify;
    const blocked = new Promise((resolve) => (release = resolve));
    const writing = new Promise((resolve) => (notify = resolve));
    (0, harness_1.patchDatabase)("set", (save) => async (timer) => {
        notify();
        await blocked;
        return save(timer);
    });
    const manager = harness.ext.timersManager;
    const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "pending", duration: 60000, code: "test" });
    const start = manager.start(timer, async () => undefined);
    await writing;
    const wipe = manager.wipe();
    release();
    await start;
    strict_1.default.equal(await wipe, 0);
    strict_1.default.equal(manager.isLive(timer.kind, timer.name), false);
    strict_1.default.equal(await harness_1.Database.get(timer.kind, timer.name), null);
});
(0, node_test_1.it)("reports the replacement that is saved before the cancellation", { timeout: 10000 }, async () => {
    const fail = async () => {
        throw new Error("The database is not available.");
    };
    (0, harness_1.patchDatabase)("set", () => fail);
    (0, harness_1.patchDatabase)("get", () => fail);
    await (0, harness_1.run)(harness, "$setInterval[old;1h;n]");
    (0, harness_1.restoreDatabase)();
    let release;
    let notify;
    const blocked = new Promise((resolve) => (release = resolve));
    const writing = new Promise((resolve) => (notify = resolve));
    (0, harness_1.patchDatabase)("set", (save) => async (timer) => {
        notify();
        await blocked;
        return save(timer);
    });
    const events = [];
    const onStart = ({ timer }) => void events.push(["start", timer?.code]);
    const onCancel = ({ timer }) => void events.push(["cancel", timer?.code]);
    harness.ext.emitter.on(types_1.TimerEvent.timerStart, onStart);
    harness.ext.emitter.on(types_1.TimerEvent.timerCancel, onCancel);
    try {
        const started = (0, harness_1.run)(harness, "$setInterval[new;1h;n]");
        await writing;
        const cleared = (0, harness_1.run)(harness, "$clearInterval[n]");
        release();
        await started;
        strict_1.default.equal(await cleared, "true");
    }
    finally {
        harness.ext.emitter.off(types_1.TimerEvent.timerStart, onStart);
        harness.ext.emitter.off(types_1.TimerEvent.timerCancel, onCancel);
    }
    strict_1.default.deepEqual(events, [
        ["start", "new"],
        ["cancel", "new"],
    ]);
});
(0, node_test_1.it)("reports the active timer if a wipe interrupts its replacement", { timeout: 10000 }, async () => {
    await (0, harness_1.run)(harness, "$setInterval[old;1h;n]");
    let release;
    let notify;
    const blocked = new Promise((resolve) => (release = resolve));
    const writing = new Promise((resolve) => (notify = resolve));
    (0, harness_1.patchDatabase)("set", (save) => async (timer) => {
        notify();
        await blocked;
        return save(timer);
    });
    const reported = [];
    const onCancel = ({ timer }) => void reported.push(timer?.code);
    harness.ext.emitter.on(types_1.TimerEvent.timerCancel, onCancel);
    try {
        const started = (0, harness_1.run)(harness, "$setInterval[new;1h;n]");
        await writing;
        const wiped = (0, harness_1.run)(harness, "$wipeTimers");
        release();
        await Promise.all([started, wiped]);
    }
    finally {
        harness.ext.emitter.off(types_1.TimerEvent.timerCancel, onCancel);
    }
    strict_1.default.deepEqual(reported, ["old"]);
});
(0, node_test_1.it)("starts a timer that waited for a wipe that failed", async () => {
    (0, harness_1.patchDatabase)("wipe", () => async () => {
        await sleep(100);
        throw new Error("table locked");
    });
    const wipe = strict_1.default.rejects(harness.client.timers.wipe(), /table locked/);
    await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
    await wipe;
    strict_1.default.ok(harness.client.timeouts.has("n"));
    strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"));
});
for (const [hold, control] of [
    ["$pauseTimer[interval;n]", "$resumeTimer[interval;n]"],
    ["", "$rescheduleTimer[interval;n;2h]"],
]) {
    (0, node_test_1.it)(`does not arm a timer with ${control} while a wipe clears the storage`, async () => {
        await (0, harness_1.run)(harness, `$setInterval[$testMark[ran];1h;n]${hold}`);
        let result;
        (0, harness_1.patchDatabase)("wipe", (real) => async () => {
            result = (0, harness_1.run)(harness, control);
            await sleep(100);
            await real();
        });
        await (0, harness_1.run)(harness, "$wipeTimers");
        strict_1.default.equal(await result, "false");
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null);
    });
}
(0, node_test_1.it)("saves a timer that was started while a wipe clears the storage", async () => {
    let started;
    (0, harness_1.patchDatabase)("wipe", (real) => async () => {
        started = (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
        await sleep(100);
        await real();
    });
    await (0, harness_1.run)(harness, "$wipeTimers");
    await started;
    strict_1.default.ok(harness.client.timeouts.has("n"));
    strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "the wipe deleted the record of a new timer");
});
for (const [first, second, live, paused] of [
    ["start", "pause", false, true],
    ["start", "stop", false, undefined],
    ["pause", "start", true, false],
    ["stop", "start", true, false],
]) {
    (0, node_test_1.it)(`handles ${first} before ${second} if both wait for a wipe`, async () => {
        const manager = harness.ext.timersManager;
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", duration: 3_600_000, code: "x" });
        const request = (action) => action === "start" ? manager.start(timer, async () => undefined) : manager[action](timer.kind, timer.name);
        let requests;
        (0, harness_1.patchDatabase)("wipe", (real) => async () => {
            requests = Promise.all([request(first), request(second)]);
            await sleep(100);
            await real();
        });
        await manager.wipe();
        await requests;
        strict_1.default.equal(manager.isLive(timer.kind, timer.name), live);
        strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.isPaused(), paused);
    });
}
(0, node_test_1.it)("limits how long requests wait for a wipe", async () => {
    const manager = harness.ext.timersManager;
    const coordinator = manager["coordinator"];
    const timeout = coordinator["requestTimeout"];
    await (0, harness_1.run)(harness, "$setTimeout[x;1h;n]$pauseTimer[timeout;n]");
    (0, harness_1.patchDatabase)("wipe", (real) => async () => {
        await sleep(500);
        await real();
    });
    coordinator["requestTimeout"] = 50;
    const wipe = manager.wipe();
    const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", duration: 3_600_000, code: "x" });
    try {
        const start = strict_1.default.rejects(manager.start(timer, async () => undefined), /timed out/);
        strict_1.default.equal(await manager.resume(timer.kind, timer.name), false);
        strict_1.default.deepEqual(await manager.stop(timer.kind, timer.name), { cleared: false, forgotten: false });
        await start;
    }
    finally {
        coordinator["requestTimeout"] = timeout;
        await wipe;
    }
});
for (const shard of [undefined, { ids: [0], count: 1 }]) {
    (0, node_test_1.it)(`handles two requests made at once in their order${shard ? " under a manager with one shard" : ""}`, async () => {
        harness.client.shard = shard;
        const manager = harness.ext.timersManager;
        const start = (code) => manager.start(new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: `$testMark[${code}]`, duration: 3_600_000 }), async () => undefined);
        const requests = {
            start: async () => void (await start("new")),
            stop: () => manager.stop(harness_1.TimerKind.timeout, "n"),
            pause: () => manager.pause(harness_1.TimerKind.timeout, "n"),
            resume: () => manager.resume(harness_1.TimerKind.timeout, "n"),
            execute: () => manager.execute(harness_1.TimerKind.timeout, "n"),
        };
        /** Makes both requests for a paused timer and returns what came of them. */
        const outcome = async (first, second, atOnce) => {
            await start("old");
            await manager.pause(harness_1.TimerKind.timeout, "n");
            const result = requests[first]();
            if (!atOnce)
                await result;
            const results = await Promise.all([result, requests[second]()]);
            const stored = await harness_1.Database.get(harness_1.TimerKind.timeout, "n");
            const live = manager.isLive(harness_1.TimerKind.timeout, "n");
            await manager.stop(harness_1.TimerKind.timeout, "n");
            return { results, live, code: stored?.code, paused: stored?.isPaused(), ran: harness_1.marks.splice(0) };
        };
        for (const first of Object.keys(requests)) {
            for (const second of Object.keys(requests)) {
                const expected = await outcome(first, second, false);
                strict_1.default.deepEqual(await outcome(first, second, true), expected, `${first}, then ${second}`);
            }
        }
    });
}
(0, node_test_1.it)("does not arm a pending write after shutdown", async () => {
    (0, harness_1.patchDatabase)("set", (real) => async (row) => {
        harness.ext.timersManager.standDown();
        await real(row);
    });
    await (0, harness_1.run)(harness, "$setTimeout[x;1h;a]");
    strict_1.default.equal(harness.client.timeouts.has("a"), false);
});
(0, node_test_1.it)("waits for a pending pause before firing a timeout", async () => {
    await (0, harness_1.run)(harness, "$setTimeout[$testMark[late];150;pending]");
    await withSlowWrites(300, async () => {
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;pending]"), "true");
    });
    strict_1.default.deepEqual(harness_1.marks, []);
    strict_1.default.ok((await harness_1.Database.get(harness_1.TimerKind.timeout, "pending"))?.isPaused());
});
(0, node_test_1.it)("removes a spent timeout even when a timerFire listener stops the scheduler", async () => {
    const manager = harness.ext.timersManager;
    let live;
    harness.ext.emitter.once(types_1.TimerEvent.timerFire, () => {
        live = manager.isLive(harness_1.TimerKind.timeout, "job");
        manager.standDown();
    });
    await (0, harness_1.run)(harness, "$setTimeout[hello;10;job]");
    strict_1.default.ok(await (0, harness_1.waitFor)(() => live !== undefined));
    strict_1.default.equal(live, false);
    strict_1.default.equal(await manager.exists(harness_1.TimerKind.timeout, "job"), false);
});
(0, node_test_1.describe)("replacing a timer while it runs", () => {
    (0, node_test_1.it)("keeps the new timeout if the old one finishes while the new one is being saved", { timeout: 10000 }, async () => {
        const manager = harness.ext.timersManager;
        const kind = harness_1.TimerKind.timeout;
        const first = new harness_1.Timer({ kind, name: "job", code: "old", duration: 1 });
        const second = new harness_1.Timer({ kind, name: "job", code: "new", duration: 60000 });
        let finish;
        const running = new Promise((resolve) => (finish = resolve));
        let started;
        const entered = new Promise((resolve) => (started = resolve));
        await manager.start(first, async () => {
            started();
            await running;
        });
        await entered;
        (0, harness_1.patchDatabase)("set", (save) => async (timer) => {
            finish();
            await new Promise((resolve) => setImmediate(resolve));
            await save(timer);
        });
        await manager.start(second, async () => undefined);
        await manager["scheduler"].waitForPendingWrites(kind, "job");
        strict_1.default.equal(manager.isLive(kind, "job"), true);
        strict_1.default.equal((await harness_1.Database.get(kind, "job"))?.code, "new");
    });
    (0, node_test_1.it)("does not let the outgoing timeout drop its replacement", async () => {
        const manager = harness.ext.timersManager;
        const first = new harness_1.Timer({ name: "job", kind: harness_1.TimerKind.timeout, code: "a", duration: 50, channelID: "chan-1" });
        let running = false;
        await manager.start(first, async () => {
            running = true;
            await sleep(1500);
            running = false;
        });
        await (0, harness_1.waitFor)(() => running);
        const second = new harness_1.Timer({
            name: "job",
            kind: harness_1.TimerKind.timeout,
            code: "b",
            duration: 3_600_000,
            channelID: "chan-1",
        });
        await manager.start(second, async () => undefined);
        const handle = harness.client.timeouts.get("job");
        await (0, harness_1.waitFor)(() => !running);
        try {
            strict_1.default.equal(harness.client.timeouts.has("job"), true, "the replacement lost its handle and cannot be cancelled");
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "job"))?.code, "b", "and lost its record");
        }
        finally {
            clearTimeout(handle);
        }
    });
    (0, node_test_1.it)("keeps the replacement cancellable", async () => {
        const manager = harness.ext.timersManager;
        const first = new harness_1.Timer({ name: "job", kind: harness_1.TimerKind.timeout, code: "a", duration: 50, channelID: "chan-1" });
        let running = false;
        await manager.start(first, async () => {
            running = true;
            await sleep(1000);
            running = false;
        });
        await (0, harness_1.waitFor)(() => running);
        const second = new harness_1.Timer({
            name: "job",
            kind: harness_1.TimerKind.timeout,
            code: "b",
            duration: 3_600_000,
            channelID: "chan-1",
        });
        await manager.start(second, async () => undefined);
        const handle = harness.client.timeouts.get("job");
        await (0, harness_1.waitFor)(() => !running);
        try {
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimeout[job]"), "true");
            strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "job"), null);
        }
        finally {
            clearTimeout(handle);
        }
    });
});
(0, node_test_1.it)("releases a timeout when its callback rejects", async () => {
    const manager = harness.ext.timersManager;
    const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "failed", duration: 10, code: "hello" });
    await manager.start(timer, async () => {
        throw new Error("callback failed");
    });
    strict_1.default.ok(await (0, harness_1.waitFor)(() => !manager.isLive(timer.kind, timer.name)));
    strict_1.default.equal(manager["scheduler"].activeClaimCount, 0);
    strict_1.default.ok(await manager.exists(timer.kind, timer.name));
});
(0, node_test_1.describe)("the claim a name is on", () => {
    const claims = () => harness.ext.timersManager["scheduler"].activeClaimCount;
    (0, node_test_1.it)("is dropped once the name is cancelled", async () => {
        for (let i = 0; i < 20; i++)
            await (0, harness_1.run)(harness, `$setTimeout[$testMark[x];1h;t${i}]`);
        strict_1.default.equal(claims(), 20, "an armed name has to be tracked");
        for (let i = 0; i < 20; i++)
            await (0, harness_1.run)(harness, `$clearTimeout[t${i}]`);
        strict_1.default.equal(claims(), 0, "a cancelled name must not be tracked for the life of the process");
    });
    (0, node_test_1.it)("is dropped once a timeout has run", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];50;quick]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran")), "the timer never ran");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => claims() === 0), `${claims()} left behind`);
    });
    (0, node_test_1.it)("is kept while an interval is still ticking", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];50;beat]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((mark) => mark === "tick").length >= 2));
        strict_1.default.equal(claims(), 1, "an interval owns its name until it is cancelled");
        await (0, harness_1.run)(harness, "$clearInterval[beat]");
        strict_1.default.equal(claims(), 0);
    });
    for (const end of ["$clearTimeout[n]", "$wipeTimers"]) {
        (0, node_test_1.it)(`leaves no code of a paused timer behind after ${end}`, async () => {
            const runs = harness.ext.timersManager["scheduler"]["runs"];
            await (0, harness_1.run)(harness, "$setTimeout[$testMark[x];1h;n]$pauseTimer[timeout;n]");
            strict_1.default.equal(runs.size, 1, "it has to be there when the timer resumes");
            await (0, harness_1.run)(harness, end);
            strict_1.default.equal(runs.size, 0);
        });
    }
});
(0, node_test_1.describe)("cancelling while startup is writing", () => {
    (0, node_test_1.it)("takes the row back out when the restored write lands after the cancel", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "pulse", kind: harness_1.TimerKind.interval, code: "$testMark[tick]", duration: 60 }), Date.now() - 1000);
        await withSlowWrites(600, async () => {
            const booted = harness.ready();
            await sleep(150);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearInterval[pulse]"), "true");
            await booted;
        });
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "pulse"), null, "the row came back after the cancel");
        strict_1.default.equal(harness.client.intervals.has("pulse"), false, "and it armed itself again");
    });
});
/** Delays matching writes to control their completion order. */
async function withSlowWritesOf(slow, fn) {
    (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
        if (slow(timer))
            await sleep(400);
        return real(timer);
    });
    try {
        return await fn();
    }
    finally {
        (0, harness_1.restoreDatabase)();
    }
}
(0, node_test_1.describe)("holding or moving a timer while its tick is writing", () => {
    (0, node_test_1.it)("keeps a hold that lands while the tick writes, rather than losing the timer", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];60;pulse]");
        await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1);
        // The tick writes an active record while the pause writes a paused record
        await withSlowWritesOf((timer) => !timer.isPaused(), async () => {
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[interval;pulse]"), "true");
        });
        // Allow the pending tick write to complete even if the pause returns early
        await sleep(600);
        const row = await harness_1.Database.get(harness_1.TimerKind.interval, "pulse");
        strict_1.default.ok(row, "holding the timer threw it away");
        strict_1.default.equal(row.isPaused(), true, "and it came back running");
        strict_1.default.equal(harness.client.intervals.has("pulse"), false);
    });
    (0, node_test_1.it)("keeps a hold that lands first, rather than letting the tick write over it", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];60;pulse]");
        await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1);
        // Delay the pause read until a tick queues its write
        (0, harness_1.patchDatabase)("get", (real) => async (kind, name) => {
            await sleep(300);
            return real(kind, name);
        });
        try {
            strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[interval;pulse]"), "true");
        }
        finally {
            (0, harness_1.restoreDatabase)();
        }
        await sleep(200);
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "pulse")).isPaused(), true, "the tick wrote it running");
    });
    (0, node_test_1.it)("keeps a new schedule that lands while the tick writes", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];60;beat]");
        await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1);
        await withSlowWritesOf((timer) => timer.duration === 60, async () => {
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$rescheduleTimer[interval;beat;1h]"), "true");
        });
        await sleep(600);
        const row = await harness_1.Database.get(harness_1.TimerKind.interval, "beat");
        strict_1.default.equal(row.duration, 3_600_000, "the tick wrote the old schedule back");
        harness.disarm();
    });
});
(0, node_test_1.describe)("cancelling a timer while something else is arming it", () => {
    const live = (name, kind = harness_1.TimerKind.timeout) => harness.ext.timersManager.isLive(kind, name);
    (0, node_test_1.it)("wins over a move still being written", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
        await withSlowWrites(300, async () => {
            const moved = (0, harness_1.run)(harness, "$extendTimer[timeout;n;-3600000]");
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[timeout;n]"), "true");
            await moved;
        });
        strict_1.default.equal(live("n"), false, "it was cancelled and is still armed");
        await sleep(200);
        strict_1.default.ok(!harness_1.marks.includes("ran"), "a cancelled timer ran");
    });
    for (const [control, moved] of [
        ["$clearTimer[interval;n]", false],
        ["$pauseTimer[interval;n]", false],
        ["$extendTimer[interval;n;1h]", true],
    ]) {
        (0, node_test_1.it)(`applies ${control} after a move still being written in a shard process`, async () => {
            harness.client.shard = { ids: [0], count: 2, broadcastEval: async () => null };
            await (0, harness_1.run)(harness, "$setInterval[$testMark[ran];1h;n]");
            await withSlowWrites(200, async () => {
                const pending = (0, harness_1.run)(harness, "$rescheduleTimer[interval;n;2h]");
                await sleep(50);
                strict_1.default.equal(await (0, harness_1.run)(harness, control), "true");
                strict_1.default.equal(await pending, "true");
            });
            strict_1.default.equal(live("n", harness_1.TimerKind.interval), moved);
        });
    }
    (0, node_test_1.it)("deletes a timer whose pause is still being written in a shard process", async () => {
        harness.client.shard = { ids: [0], count: 2, broadcastEval: async () => null };
        await (0, harness_1.run)(harness, "$setInterval[$testMark[ran];1h;n]");
        await withSlowWrites(200, async () => {
            const pending = (0, harness_1.run)(harness, "$pauseTimer[interval;n]");
            await sleep(50);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimer[interval;n]"), "true");
            strict_1.default.equal(await pending, "true");
        });
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null);
    });
    (0, node_test_1.it)("wins over a schedule still being written", async () => {
        await withSlowWrites(300, async () => {
            const scheduled = (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimeout[n]"), "true");
            await scheduled;
        });
        strict_1.default.equal(live("n"), false, "it was cancelled and is still armed");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("wins over a replacement requested right before it", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
        const replacement = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 3_600_000 });
        const started = harness.ext.timersManager.start(replacement, async () => undefined);
        const stopped = harness.ext.timersManager.stop(harness_1.TimerKind.timeout, "n");
        strict_1.default.deepEqual(await stopped, { cleared: true, forgotten: true });
        await started;
        strict_1.default.equal(live("n"), false, "it was cancelled and is still armed");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("does not pause a replacement requested right after the pause", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
        const replacement = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 3_600_000 });
        const paused = harness.ext.timersManager.pause(harness_1.TimerKind.timeout, "n");
        await harness.ext.timersManager.start(replacement, async () => undefined);
        strict_1.default.equal(await paused, true);
        strict_1.default.equal(live("n"), true, "the pause reached the newer timer");
    });
    (0, node_test_1.it)("wins over a restore putting a late interval back on schedule", async () => {
        harness.ext.options.intervalConfig = { maxOverdue: 1000 };
        await (0, harness_1.persist)(new harness_1.Timer({ name: "pulse", kind: harness_1.TimerKind.interval, code: "$testMark[tick]", duration: 3_600_000 }), Date.now() - 60_000);
        await withSlowWrites(300, async () => {
            const booted = harness.ready();
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$clearInterval[pulse]"), "true");
            await booted;
        });
        strict_1.default.equal(live("pulse", harness_1.TimerKind.interval), false, "it was cancelled and is still armed");
    });
    (0, node_test_1.it)("leaves alone a timer scheduled under the name after the cancel", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[old];1h;n]");
        await withSlowWrites(200, async () => {
            const moved = (0, harness_1.run)(harness, "$extendTimer[timeout;n;10m]");
            await sleep(50);
            const cancelled = (0, harness_1.run)(harness, "$clearTimer[timeout;n]");
            await sleep(50);
            await Promise.all([moved, cancelled, (0, harness_1.run)(harness, "$setTimeout[$testMark[new];300;n]")]);
        });
        strict_1.default.equal(live("n"), true, "the cancel took the newer timer down");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("new"), 2000), "the newer timer never ran");
    });
    (0, node_test_1.it)("holds for $wipeTimers too, counting the timer once", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;n]");
        await withSlowWrites(300, async () => {
            const moved = (0, harness_1.run)(harness, "$extendTimer[timeout;n;10m]");
            await sleep(100);
            strict_1.default.equal(await (0, harness_1.run)(harness, "$wipeTimers"), "1");
            await moved;
        });
        strict_1.default.equal(live("n"), false, "it was wiped and is still armed");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
});
(0, node_test_1.describe)("a timeout whose code is already running", () => {
    (0, node_test_1.it)("can be neither held nor moved, since either would run it a second time", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran]$wait[300];60;n]");
        await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran"), 2000);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;n]"), "false");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$rescheduleTimer[timeout;n;1h]"), "false");
        await sleep(500);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$resumeTimer[timeout;n]"), "false");
        await sleep(200);
        strict_1.default.equal(harness_1.marks.filter((mark) => mark === "ran").length, 1, "it ran twice");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null, "and it is not spent");
    });
    (0, node_test_1.it)("does not stop its replacement from being held", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[late];1h;n]$testMark[held:$pauseTimer[timeout;n]];50;n]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0));
        strict_1.default.deepEqual(harness_1.marks, ["held:true"]);
    });
    (0, node_test_1.it)("leaves its replacement guarded when it finishes first", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$setTimeout[$testMark[second]$wait[1000]$testMark[end];50;n]$wait[200]$testMark[first];50;n]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("first")));
        await sleep(100);
        strict_1.default.deepEqual(harness_1.marks, ["second", "first"], "the replacement has to be running still");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;n]"), "false");
    });
});
(0, node_test_1.describe)("releasing a held timeout twice at once", () => {
    (0, node_test_1.it)("starts it once, whichever release comes first", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];200;n]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;n]"), "true");
        // Both resume requests could read the paused state before either writes
        let said = [];
        await withSlowWritesOf(() => true, async () => {
            said = await Promise.all([
                (0, harness_1.run)(harness, "$resumeTimer[timeout;n]"),
                (0, harness_1.run)(harness, "$resumeTimer[timeout;n]"),
            ]);
        });
        strict_1.default.deepEqual([...said].sort(), ["false", "true"], "both releases took");
        await sleep(600);
        strict_1.default.equal(harness_1.marks.filter((mark) => mark === "ran").length, 1, "it ran once per release");
    });
});
//# sourceMappingURL=races.test.js.map