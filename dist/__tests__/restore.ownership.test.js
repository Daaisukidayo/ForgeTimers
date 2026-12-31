"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const discord_js_1 = require("discord.js");
const __1 = require("..");
const harness_1 = require("./support/harness");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
(0, node_test_1.describe)("ownership across processes", () => {
    (0, node_test_1.it)("runs a timer whose guild it cannot see, with nothing to share the work with", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[n]",
            duration: 1000,
            channelID: "chan-1",
            guildID: "guild-elsewhere",
        }), Date.now() + 60_000);
        await harness.ready();
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "it is not anyone else's to leave alone");
        strict_1.default.equal(harness.client.timeouts.has("n"), true, "a guild it never uses must not hold its code back");
    });
    (0, node_test_1.it)("takes only the guilds its own shards own, even if they are not in cache", async () => {
        // Use Discord's shard calculation for each guild ID
        const ours = "1234567890123456789";
        const mine = discord_js_1.ShardClientUtil.shardIdForGuildId(ours, 4);
        const theirs = "9876543210987654321";
        strict_1.default.notEqual(discord_js_1.ShardClientUtil.shardIdForGuildId(theirs, 4), mine, "both guilds landed on one shard");
        harness.client.shard = { ids: [mine], count: 4 };
        for (const [name, guildID] of [
            ["ours", ours],
            ["theirs", theirs],
        ]) {
            await (0, harness_1.persist)(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000, guildID }), Date.now() + 60_000);
        }
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("ours"), true, "its own shard's guild was passed over");
        strict_1.default.equal(harness.client.timeouts.has("theirs"), false, "it took a guild belonging to another shard");
    });
    (0, node_test_1.it)("prunes it only when asked to", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[n]",
            duration: 1000,
            channelID: "chan-1",
            guildID: "guild-elsewhere",
        }), Date.now() + 60_000);
        Object.assign(harness.ext.options, { pruneUnknownGuilds: true });
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("restores a timer whose guild this process can see", async () => {
        harness.guilds.add("guild-mine");
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[n]",
            duration: 1000,
            channelID: "chan-1",
            guildID: "guild-mine",
        }), Date.now() + 60_000);
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
});
(0, node_test_1.describe)("a timer belonging to no guild", () => {
    const guildless = (name = "n") => (0, harness_1.persist)(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000 }), Date.now() + 60_000);
    (0, node_test_1.it)("is restored on an unsharded process", async () => {
        await guildless();
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
    (0, node_test_1.it)("is restored on shard 0", async () => {
        harness.client.shard = { ids: [0] };
        await guildless();
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
    (0, node_test_1.it)("is left alone on every other shard", async () => {
        // Prevent duplicate execution across shards
        harness.client.shard = { ids: [1] };
        await guildless();
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), false, "another shard already has this one");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "and it is not that shard's to delete");
    });
    (0, node_test_1.it)("is restored once when shard 0 shares a process", async () => {
        harness.client.shard = { ids: [0, 1, 2] };
        await guildless();
        await harness.ready();
        strict_1.default.equal(harness.client.timeouts.has("n"), true);
    });
});
(0, node_test_1.describe)("wiping timers armed in another process", () => {
    const guildID = "1234567890123456789";
    const owner = discord_js_1.ShardClientUtil.shardIdForGuildId(guildID, 4);
    // Simulate a second process sharing storage with the active timer's owner
    let sibling;
    (0, node_test_1.before)(async () => {
        sibling = (0, harness_1.attach)(new __1.ForgeTimers());
        await sibling.ext.ready;
    });
    (0, node_test_1.beforeEach)(() => {
        sibling.reset();
        sibling.client.shard = { ids: [(owner + 1) % 4], count: 4, broadcastEval };
        harness.client.shard = { ids: [owner], count: 4, broadcastEval };
    });
    const arm = (kind, duration) => {
        const timer = new harness_1.Timer({ name: "n", kind, code: "$testMark[n]", duration, guildID });
        // The creation time identifies a timer, so a later one must not share it
        timer.timestamp -= 1000;
        return harness.ext.timersManager.start(timer, async () => void harness_1.marks.push("n"));
    };
    /** Evaluates the serialized callback to detect accidental closure dependencies across shards. */
    const broadcastEval = async (fn, options) => {
        const targets = [harness, sibling].filter(({ client }) => options?.shard === undefined || client.shard.ids.includes(options.shard));
        if (!targets.length)
            throw new Error(`Shard ${options?.shard} could not be found.`);
        // discord.js writes the context into the script as JSON
        const script = `return (${fn})(this,${JSON.stringify(options?.context)})`;
        const results = await Promise.all(targets.map(({ client }) => new Function(script).call(client)));
        return options?.shard === undefined ? results : results[0];
    };
    // Pause IPC at a known point to reproduce races without relying on timing
    function holdRequest(client, matches) {
        let resume;
        let notify;
        const held = new Promise((resolve) => (resume = resolve));
        const entered = new Promise((resolve) => (notify = resolve));
        client.client.shard.broadcastEval = async (fn, options) => {
            if (matches(options?.context)) {
                notify();
                await held;
            }
            return broadcastEval(fn, options);
        };
        return { entered, resume };
    }
    (0, node_test_1.it)("invalidates starts waiting for shard lookup before a wipe", { timeout: 10000 }, async () => {
        const gate = holdRequest(harness, (key) => key?.name === "n");
        const pending = arm(harness_1.TimerKind.timeout, 60_000);
        try {
            await gate.entered;
            strict_1.default.equal(String(await (0, harness_1.run)(sibling, "$wipeTimers")), "0");
        }
        finally {
            gate.resume();
        }
        await pending;
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
        await arm(harness_1.TimerKind.timeout, 60_000);
        strict_1.default.ok(harness.client.timeouts.has("n"));
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"));
    });
    (0, node_test_1.it)("rejects a stale replacement delivered after a wipe", { timeout: 10000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace");
        const pending = sibling.ext.timersManager.start(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "$testMark[old]", duration: 120_000 }), async () => undefined);
        try {
            await gate.entered;
            strict_1.default.equal(String(await (0, harness_1.run)(harness, "$wipeTimers")), "1");
        }
        finally {
            gate.resume();
        }
        await pending;
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.equal(sibling.client.intervals.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
    (0, node_test_1.it)("skips a guildless timer already running outside shard zero", async () => {
        await (0, harness_1.run)(harness, "$setInterval[hello;1h;n]");
        await sibling.ready();
        strict_1.default.ok(harness.client.intervals.has("n"));
        strict_1.default.equal(sibling.client.intervals.has("n"), false);
    });
    const saveTimeout = (name, delay) => (0, harness_1.persist)(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000, guildID }), Date.now() + delay);
    (0, node_test_1.it)("keeps trying to restore a timer until every shard responds", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000);
        await saveTimeout("overdue", -1000);
        const coordinator = harness.ext.timersManager["coordinator"];
        const original = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 100;
        const gate = holdRequest(harness, (key) => key?.name === "n");
        const restoring = harness.ready();
        try {
            strict_1.default.ok(await (0, harness_1.marked)("overdue"), "an overdue timer waited for the shard");
            strict_1.default.equal(harness.client.timeouts.has("n"), false);
        }
        finally {
            coordinator["requestTimeout"] = original;
            gate.resume();
        }
        await restoring;
        strict_1.default.ok(harness.client.timeouts.has("n"));
    });
    (0, node_test_1.it)("stops trying to restore a timer after a shutdown", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000);
        const coordinator = harness.ext.timersManager["coordinator"];
        const original = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 100;
        const gate = holdRequest(harness, (key) => key?.name === "n");
        try {
            const restoring = harness.ready();
            await gate.entered;
            harness.ext.timersManager.standDown();
            await restoring;
        }
        finally {
            coordinator["requestTimeout"] = original;
            gate.resume();
        }
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
    });
    for (const message of ["Channel closed", "write EPIPE"]) {
        (0, node_test_1.it)(`restores a timer if the process of another shard exits with "${message}"`, async () => {
            await saveTimeout("n", 60_000);
            harness.client.shard.broadcastEval = async (fn, options) => {
                if (options?.context.name)
                    throw new Error(message);
                return broadcastEval(fn, options);
            };
            await harness.ready();
            strict_1.default.ok(harness.client.timeouts.has("n"));
        });
    }
    (0, node_test_1.it)("restores a timer if its record cannot be read again", async (t) => {
        await saveTimeout("n", 60_000);
        t.mock.method(harness_1.Database, "get", async () => {
            throw new Error("Connection lost.");
        });
        await harness.ready();
        strict_1.default.ok(harness.client.timeouts.has("n"));
    });
    (0, node_test_1.it)("rejects a replacement sent to the previous owner", { timeout: 10000 }, async () => {
        await (0, harness_1.run)(harness, "$setInterval[hello;1h;n]");
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace");
        const manager = sibling.ext.timersManager;
        const pending = manager.start(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "late", duration: 60000 }), async () => undefined);
        let resumed;
        try {
            await gate.entered;
            strict_1.default.ok(await harness.ext.timersManager.pause(harness_1.TimerKind.interval, "n"));
            resumed = manager.resume(harness_1.TimerKind.interval, "n");
        }
        finally {
            gate.resume();
        }
        await strict_1.default.rejects(pending, /Could not replace/);
        strict_1.default.ok(await resumed);
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.ok(sibling.client.intervals.has("n"));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "hello");
    });
    (0, node_test_1.it)("serializes first starts with the same name across shard processes", async () => {
        await Promise.all([
            arm(harness_1.TimerKind.interval, 60_000),
            sibling.ext.timersManager.start(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.interval, duration: 7_200_000, code: "$testMark[other]" }), async () => undefined),
        ]);
        const active = [harness, sibling].filter(({ client }) => client.intervals.has("n"));
        strict_1.default.equal(active.length, 1);
        strict_1.default.equal((await harness_1.Database.getAll()).length, 1);
        strict_1.default.equal(await (0, harness_1.run)(sibling, "$clearInterval[n]"), "true");
        strict_1.default.ok(!harness.client.intervals.has("n") && !sibling.client.intervals.has("n"));
    });
    (0, node_test_1.it)("waits for a timed-out write before starting the same timer on another shard", { timeout: 5000 }, async (t) => {
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const original = coordinator["requestTimeout"];
        const save = harness_1.Database.set.bind(harness_1.Database);
        let release;
        const blocked = new Promise((resolve) => (release = resolve));
        let writing = false;
        t.mock.method(harness_1.Database, "set", async (row, insertOnly) => {
            if (row.code === "old") {
                writing = true;
                await blocked;
            }
            await save(row, insertOnly);
        });
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "old", duration: 60000 });
        coordinator["requestTimeout"] = 100;
        let retry;
        try {
            await strict_1.default.rejects(manager.start(timer, async () => undefined), /timed out/);
            strict_1.default.ok(writing);
            retry = arm(harness_1.TimerKind.timeout, 60000);
            await new Promise((resolve) => setImmediate(resolve));
        }
        finally {
            coordinator["requestTimeout"] = original;
            release();
        }
        await retry;
        await manager["scheduler"].waitForPendingWrites(timer.kind, timer.name);
        strict_1.default.equal(manager.isLive(timer.kind, timer.name), false);
        strict_1.default.ok(harness.client.timeouts.has("n"));
        strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "$testMark[n]");
    });
    for (const lost of [false, true]) {
        (0, node_test_1.it)(`keeps the previous schedule when the write acknowledgement is ${lost ? "lost" : "late"}`, { timeout: 5000 }, async (t) => {
            await arm(harness_1.TimerKind.interval, 60000);
            const manager = sibling.ext.timersManager;
            const coordinator = manager["coordinator"];
            const original = coordinator["requestTimeout"];
            const save = harness_1.Database.set.bind(harness_1.Database);
            let release;
            const blocked = new Promise((resolve) => (release = resolve));
            let saved = false;
            t.mock.method(harness_1.Database, "set", async (row) => {
                await save(row);
                saved = true;
                await blocked;
                if (lost)
                    throw new Error("Write acknowledgement lost.");
            });
            coordinator["requestTimeout"] = 150;
            try {
                const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "late", duration: 120000 });
                await strict_1.default.rejects(manager.start(timer, async () => undefined), /timed out/);
                strict_1.default.ok(saved);
            }
            finally {
                coordinator["requestTimeout"] = original;
                // A request can time out a few milliseconds before its deadline, so let the deadline pass
                await new Promise((resolve) => setTimeout(resolve, 20));
                release();
            }
            await harness.ext.timersManager["scheduler"].waitForPendingWrites(harness_1.TimerKind.interval, "n");
            strict_1.default.ok(harness.client.intervals.has("n"));
            strict_1.default.equal(sibling.client.intervals.has("n"), false);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.duration, 60000);
        });
    }
    (0, node_test_1.it)("keeps the callback active when the replacement reply is lost", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const timeout = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 250;
        sibling.client.shard.broadcastEval = async (fn, options) => {
            const result = await broadcastEval(fn, options);
            if (options?.context?.request?.action === "replace")
                return new Promise(() => undefined);
            return result;
        };
        try {
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
            await strict_1.default.rejects(manager.start(timer, async () => undefined), /timed out/);
            strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "new");
            strict_1.default.equal(harness.client.timeouts.has("n"), false);
            strict_1.default.ok(sibling.client.timeouts.has("n"));
        }
        finally {
            coordinator["requestTimeout"] = timeout;
            manager.standDown();
        }
    });
    for (const action of ["stop", "pause"]) {
        (0, node_test_1.it)(`rejects a delayed ${action} after ownership moves`, { timeout: 5000 }, async () => {
            await arm(harness_1.TimerKind.timeout, 60000);
            const manager = sibling.ext.timersManager;
            const gate = holdRequest(sibling, (data) => data?.request?.action === action);
            const pending = manager[action](harness_1.TimerKind.timeout, "n");
            try {
                await gate.entered;
                const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
                await manager.start(timer, async () => undefined);
            }
            finally {
                gate.resume();
            }
            strict_1.default.deepEqual(await pending, action === "stop" ? { cleared: false, forgotten: false } : false);
            const stored = await harness_1.Database.get(harness_1.TimerKind.timeout, "n");
            strict_1.default.equal(stored?.code, "new");
            strict_1.default.equal(stored.isPaused(), false);
            strict_1.default.ok(sibling.client.timeouts.has("n"));
            manager.standDown();
        });
    }
    (0, node_test_1.it)("rechecks a stored-only stop when another shard has since armed the timer", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        harness.ext.timersManager.clear(harness_1.TimerKind.timeout, "n");
        const gate = holdRequest(sibling, (data) => data?.request?.action === "stop");
        const manager = sibling.ext.timersManager;
        const pending = manager.stop(harness_1.TimerKind.timeout, "n");
        try {
            await gate.entered;
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
            await manager.start(timer, async () => undefined);
        }
        finally {
            gate.resume();
        }
        try {
            strict_1.default.deepEqual(await pending, { cleared: false, forgotten: false });
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))?.code, "new");
            strict_1.default.ok(sibling.client.timeouts.has("n"));
        }
        finally {
            manager.standDown();
        }
    });
    (0, node_test_1.it)("rolls back a replacement when the caller cannot receive the callback request", async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shard 0 has no active process or worker.");
        };
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
        await strict_1.default.rejects(sibling.ext.timersManager.start(timer, async () => undefined), /no active process/);
        strict_1.default.ok(harness.client.timeouts.has("n"));
        strict_1.default.equal(sibling.client.timeouts.has("n"), false);
        strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "$testMark[n]");
    });
    (0, node_test_1.it)("does not arm the callback twice when all activation replies are lost", async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        let attempts = 0;
        sibling.client.shard.broadcastEval = async (fn, options) => {
            if (typeof options?.context === "string")
                await new Promise((resolve) => setImmediate(resolve));
            return broadcastEval(fn, options);
        };
        harness.client.shard.broadcastEval = async (fn, options) => {
            attempts++;
            await broadcastEval(fn, options);
            throw new Error("Lost activation reply.");
        };
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
        let starts = 0;
        const listener = () => starts++;
        sibling.ext.emitter.on(__1.TimerEvent.timerStart, listener);
        try {
            await sibling.ext.timersManager.start(timer, async () => undefined);
            strict_1.default.ok(attempts > 0);
            strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "new");
            strict_1.default.equal(starts, 1);
            strict_1.default.equal(harness.client.timeouts.has("n"), false);
            strict_1.default.ok(sibling.client.timeouts.has("n"));
        }
        finally {
            sibling.ext.emitter.off(__1.TimerEvent.timerStart, listener);
            sibling.ext.timersManager.standDown();
        }
    });
    (0, node_test_1.it)("completes a transfer even if the separate confirmation stalls", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const timeout = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 300;
        const gate = holdRequest(sibling, (data) => typeof data === "string");
        try {
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
            await Promise.all([gate.entered, manager.start(timer, async () => undefined)]);
            strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "new");
            strict_1.default.equal(harness.client.timeouts.has("n"), false);
            strict_1.default.ok(sibling.client.timeouts.has("n"));
        }
        finally {
            gate.resume();
            coordinator["requestTimeout"] = timeout;
            manager.standDown();
        }
    });
    for (const remote of [false, true]) {
        (0, node_test_1.it)(`restores the old record after a committed ${remote ? "remote" : "local"} replacement reports an error`, async (t) => {
            await arm(harness_1.TimerKind.timeout, 60000);
            const save = harness_1.Database.set.bind(harness_1.Database);
            t.mock.method(harness_1.Database, "set", async (row) => {
                await save(row);
                throw new Error("Write acknowledgement lost.");
            });
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "new", duration: 60000 });
            await strict_1.default.rejects((remote ? sibling : harness).ext.timersManager.start(timer, async () => undefined), /acknowledgement lost/);
            strict_1.default.ok(harness.client.timeouts.has("n"));
            strict_1.default.equal(sibling.client.timeouts.has("n"), false);
            strict_1.default.equal((await harness_1.Database.get(timer.kind, timer.name))?.code, "$testMark[n]");
        });
    }
    (0, node_test_1.it)("removes the record of a start that expires while its failed write is checked", { timeout: 5000 }, async (t) => {
        const manager = harness.ext.timersManager;
        const coordinator = manager["coordinator"];
        const timeout = coordinator["requestTimeout"];
        const save = harness_1.Database.set.bind(harness_1.Database);
        const read = harness_1.Database.get.bind(harness_1.Database);
        let saved = false;
        t.mock.method(harness_1.Database, "set", async (row) => {
            await save(row);
            saved = true;
            throw new Error("Write acknowledgement lost.");
        });
        t.mock.method(harness_1.Database, "get", async (kind, name) => {
            if (saved)
                await new Promise((resolve) => setTimeout(resolve, 200));
            return read(kind, name);
        });
        coordinator["requestTimeout"] = 150;
        try {
            await strict_1.default.rejects(arm(harness_1.TimerKind.timeout, 60000), /timed out/);
        }
        finally {
            coordinator["requestTimeout"] = timeout;
        }
        await manager["scheduler"].waitForPendingWrites(harness_1.TimerKind.timeout, "n");
        strict_1.default.ok(saved);
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
        strict_1.default.equal(await read(harness_1.TimerKind.timeout, "n"), null);
    });
    /** Holds a lookup after its caller has seen that the other shard does not run the timer. */
    function holdLookup(client, number) {
        let resume;
        let notify;
        const held = new Promise((resolve) => (resume = resolve));
        const entered = new Promise((resolve) => (notify = resolve));
        let lookups = 0;
        client.client.shard.broadcastEval = async (fn, options) => {
            const result = await broadcastEval(fn, options);
            if (options?.context.name && ++lookups === number) {
                notify();
                await held;
            }
            return result;
        };
        return { entered, resume };
    }
    const startOnSibling = () => sibling.ext.timersManager.start(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "new", duration: 120_000 }), async () => undefined);
    const settle = (task) => Promise.race([task, new Promise((resolve) => setTimeout(resolve, 100))]);
    (0, node_test_1.it)("does not resume a timer that another shard is replacing", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = harness.ext.timersManager;
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        const gate = holdLookup(sibling, 1);
        const started = startOnSibling();
        await gate.entered;
        const resumed = manager.resume(harness_1.TimerKind.interval, "n");
        await settle(resumed);
        gate.resume();
        await started;
        strict_1.default.equal(await resumed, false);
        strict_1.default.equal(harness.client.intervals.has("n"), false, "two shards run the timer");
        strict_1.default.ok(sibling.client.intervals.has("n"));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
    });
    for (const action of ["stop", "pause"]) {
        (0, node_test_1.it)(`does not ${action} a timer that another shard starts meanwhile`, { timeout: 5000 }, async () => {
            await arm(harness_1.TimerKind.interval, 60_000);
            const manager = harness.ext.timersManager;
            manager.clear(harness_1.TimerKind.interval, "n");
            const gate = holdLookup(harness, 2);
            const controlled = manager[action](harness_1.TimerKind.interval, "n");
            await gate.entered;
            const started = startOnSibling();
            await settle(started);
            gate.resume();
            strict_1.default.deepEqual(await controlled, action === "stop" ? { cleared: false, forgotten: true } : true);
            await started;
            strict_1.default.ok(sibling.client.intervals.has("n"));
            const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
            strict_1.default.equal(stored?.code, "new");
            strict_1.default.equal(stored.isPaused(), false);
        });
    }
    (0, node_test_1.it)("stops a timer that this shard restores meanwhile", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000);
        const gate = holdLookup(harness, 1);
        const restoring = harness.ready();
        await gate.entered;
        const stopped = harness.ext.timersManager.stop(harness_1.TimerKind.timeout, "n");
        await settle(stopped);
        gate.resume();
        await restoring;
        strict_1.default.deepEqual(await stopped, { cleared: true, forgotten: true });
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
    /** Loses the reply after the coordinator has run a task of this shard. */
    const loseTurnReply = () => {
        const coordinator = harness.ext.timersManager["coordinator"];
        const original = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 150;
        harness.client.shard.broadcastEval = async (fn, options) => {
            const result = await broadcastEval(fn, options);
            return options?.context.origin === undefined ? result : new Promise(() => undefined);
        };
        return () => (coordinator["requestTimeout"] = original);
    };
    (0, node_test_1.it)("does not stop a timer that replaced the stored one on its shard", { timeout: 5000 }, async () => {
        const old = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "old", duration: 60_000, guildID });
        old.timestamp -= 2000;
        await (0, harness_1.persist)(old);
        const gate = holdRequest(sibling, (data) => data?.request?.action === "stop");
        const stopped = sibling.ext.timersManager.stop(harness_1.TimerKind.interval, "n");
        await gate.entered;
        await arm(harness_1.TimerKind.interval, 60_000);
        gate.resume();
        strict_1.default.deepEqual(await stopped, { cleared: false, forgotten: false });
        strict_1.default.ok(harness.client.intervals.has("n"));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "$testMark[n]");
    });
    /** Sends a control from the other shard and changes the timer before the control arrives. */
    async function controlDuring(action, control, change) {
        const gate = holdRequest(sibling, (data) => data?.request?.action === action);
        const controlled = control(sibling.ext.timersManager);
        await gate.entered;
        await change(harness.ext.timersManager);
        gate.resume();
        return controlled;
    }
    const extend = (manager) => manager.extend(harness_1.TimerKind.interval, "n", 60_000);
    const pause = (manager) => manager.pause(harness_1.TimerKind.interval, "n");
    const stop = (manager) => manager.stop(harness_1.TimerKind.interval, "n");
    const replace = async () => {
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "new", duration: 60_000, guildID });
        await harness.ext.timersManager.start(timer, async () => undefined);
    };
    (0, node_test_1.it)("applies a control after another one rescheduled the timer", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        strict_1.default.ok(await controlDuring("pause", pause, extend));
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.ok((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.isPaused());
    });
    (0, node_test_1.it)("applies a control after another one paused the timer", { timeout: 5000 }, async () => {
        const { fireAt } = await arm(harness_1.TimerKind.interval, 60_000);
        strict_1.default.ok(await controlDuring("extend", extend, pause));
        const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
        strict_1.default.ok(stored?.isPaused());
        strict_1.default.equal(stored?.fireAt, fireAt + 60_000);
    });
    (0, node_test_1.it)("does not control a timer that replaced the active one", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        strict_1.default.deepEqual(await controlDuring("stop", stop, replace), { cleared: false, forgotten: false });
        strict_1.default.ok(harness.client.intervals.has("n"));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
    });
    const replacePaused = async () => {
        await replace();
        strict_1.default.ok(await pause(harness.ext.timersManager));
    };
    (0, node_test_1.it)("does not control a paused timer that replaced the active one", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        strict_1.default.deepEqual(await controlDuring("stop", stop, replacePaused), { cleared: false, forgotten: false });
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
    });
    const execute = (manager) => manager.execute(harness_1.TimerKind.interval, "n");
    for (const [action, control, rejected] of [
        ["stop", stop, { cleared: false, forgotten: false }],
        ["execute", execute, false],
    ]) {
        (0, node_test_1.it)(`does not ${action} a paused timer that replaced the stored one`, { timeout: 5000 }, async () => {
            const old = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "old", duration: 60_000, guildID });
            old.timestamp -= 2000;
            old.pausedAt = Date.now();
            await (0, harness_1.persist)(old);
            strict_1.default.deepEqual(await controlDuring(action, control, replacePaused), rejected);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
        });
    }
    for (const [title, change, requests] of [
        ["repeats a control only once if the timer keeps changing", extend, 2],
        ["does not repeat a control that an unchanged timer rejects", async () => true, 1],
    ]) {
        (0, node_test_1.it)(title, { timeout: 5000 }, async () => {
            await arm(harness_1.TimerKind.interval, 60_000);
            let sent = 0;
            sibling.client.shard.broadcastEval = async (fn, options) => {
                if (options?.context.request) {
                    sent++;
                    strict_1.default.ok(await change(harness.ext.timersManager));
                }
                return broadcastEval(fn, options);
            };
            // A running timer cannot be resumed
            strict_1.default.equal(await sibling.ext.timersManager.resume(harness_1.TimerKind.interval, "n"), false);
            strict_1.default.equal(sent, requests);
            strict_1.default.ok(harness.client.intervals.has("n"));
        });
    }
    (0, node_test_1.it)("controls and replaces a timer while a shard that does not run it hangs", { timeout: 5000 }, async () => {
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const original = coordinator["requestTimeout"];
        await arm(harness_1.TimerKind.interval, 60_000);
        sibling.client.shard.broadcastEval = (fn, options) => options?.shard === (owner + 2) % 4 ? new Promise(() => undefined) : broadcastEval(fn, options);
        coordinator["requestTimeout"] = 150;
        try {
            strict_1.default.ok(await manager.isRunning(harness_1.TimerKind.interval, "n"));
            strict_1.default.ok(await extend(manager));
            await (0, harness_1.run)(sibling, "$setInterval[$testMark[new];2h;n]");
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.duration, 7_200_000);
            strict_1.default.deepEqual(await stop(manager), { cleared: true, forgotten: true });
        }
        finally {
            coordinator["requestTimeout"] = original;
        }
        strict_1.default.equal(harness.client.intervals.has("n"), false);
    });
    (0, node_test_1.it)("rejects an invalid duration for a timer on another shard", async () => {
        const { fireAt } = await arm(harness_1.TimerKind.interval, 60_000);
        const manager = sibling.ext.timersManager;
        for (const duration of [NaN, Infinity, -Infinity]) {
            strict_1.default.equal(await manager.reschedule(harness_1.TimerKind.interval, "n", duration), false);
            strict_1.default.equal(await manager.extend(harness_1.TimerKind.interval, "n", duration), false);
        }
        const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
        strict_1.default.equal(stored?.duration, 60_000);
        strict_1.default.equal(stored?.fireAt, fireAt);
    });
    (0, node_test_1.it)("does not control timers without a guild in a manager without shard 0", async () => {
        sibling.client.shard.ids = [2];
        for (const paused of [false, true]) {
            const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "hello", duration: 60_000 });
            if (paused)
                timer.pausedAt = Date.now();
            await (0, harness_1.persist)(timer);
            // Shard 0 of another manager can start the timer between any two reads
            for (const control of ["$resumeTimer[interval;n]", "$extendTimer[interval;n;1m]"])
                strict_1.default.equal(await (0, harness_1.run)(harness, control), "false", `${control}, paused: ${paused}`);
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.fireAt, timer.fireAt);
        }
    });
    for (const [control, result] of [
        ["$clearTimer[interval;n]", "true"],
        ["$clearInterval[n]", "true"],
        ["$clearTimers[name;n]", "1"],
    ]) {
        (0, node_test_1.it)(`deletes the record of a timer in another manager with ${control}`, async () => {
            sibling.client.shard.ids = [2];
            // Both timers belong to shard 0, which another manager runs
            for (const guildID of ["200000000000000000", undefined]) {
                await (0, harness_1.persist)(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "x", duration: 60_000, guildID }));
                strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[interval;n]"), "false");
                strict_1.default.equal(`${await (0, harness_1.run)(harness, control)}`, result, `guild: ${guildID}`);
                strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null);
            }
        });
    }
    for (const control of [
        "$pauseTimer[interval;n]",
        "$extendTimer[interval;n;1m]",
        "$rescheduleTimer[interval;n;2h]",
        "$executeTimer[interval;n]",
    ]) {
        (0, node_test_1.it)(`does not apply ${control} to the timer that replaced it in another manager`, async () => {
            await arm(harness_1.TimerKind.interval, 60_000);
            const code = "$testMark[new]";
            await (0, harness_1.persist)(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code, duration: 60_000, guildID }));
            const replacement = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
            strict_1.default.equal(await (0, harness_1.run)(harness, control), "false");
            strict_1.default.deepEqual(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), replacement);
            strict_1.default.deepEqual(harness_1.marks, []);
        });
    }
    (0, node_test_1.it)("does not delete a timer that replaces the filtered one in another manager", async () => {
        sibling.client.shard.ids = [2];
        const old = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "old", duration: 60_000 });
        const replacement = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "new", duration: 60_000 });
        replacement.timestamp = old.timestamp + 1000;
        await (0, harness_1.persist)(old);
        (0, harness_1.patchDatabase)("delete", (real) => async (...args) => {
            await harness_1.Database.set(replacement);
            return real(...args);
        });
        strict_1.default.equal(`${await (0, harness_1.run)(harness, "$clearTimers[code;old]")}`, "0");
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
    });
    const saveOverdueInterval = async (code = "$testMark[n]") => {
        harness.ext.options.intervalConfig = { restoredTicksLimit: 3 };
        const timer = new harness_1.Timer({
            kind: harness_1.TimerKind.interval,
            name: "n",
            code,
            duration: 60_000,
            guildID,
        });
        timer.timestamp -= 600_000;
        await (0, harness_1.persist)(timer, Date.now() - 300_000);
    };
    for (const action of ["deletes", "replaces"]) {
        (0, node_test_1.it)(`does not replay missed runs if another manager ${action} the timer during the startup scan`, async () => {
            await saveOverdueInterval();
            await saveTimeout("later", 60_000);
            const restored = [];
            const onRestore = ({ timer }) => void restored.push(timer.name);
            harness.ext.emitter.on(__1.TimerEvent.timerRestore, onRestore);
            const replacement = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "new", duration: 60_000 });
            // Databases can return the records in any order
            (0, harness_1.patchDatabase)("getAll", (real) => async () => (await real()).sort((a, b) => (a.name < b.name ? 1 : -1)));
            (0, harness_1.patchDatabase)("get", (real) => async (kind, name) => {
                // The scan reads "later" after it has queued the missed runs of "n"
                if (name === "later" && action === "deletes")
                    await harness_1.Database.delete(harness_1.TimerKind.interval, "n");
                else if (name === "later")
                    await harness_1.Database.set(replacement);
                return real(kind, name);
            });
            try {
                await harness.ready();
            }
            finally {
                harness.ext.emitter.off(__1.TimerEvent.timerRestore, onRestore);
            }
            strict_1.default.deepEqual(restored, ["n", "later"]);
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.equal(harness.ext.timersManager.isLive(harness_1.TimerKind.interval, "n"), false);
            const stored = await harness_1.Database.get(harness_1.TimerKind.interval, "n");
            strict_1.default.equal(stored?.fireAt, action === "deletes" ? undefined : replacement.fireAt);
        });
    }
    (0, node_test_1.it)("stops replaying missed runs after another manager deletes the timer", async () => {
        await saveOverdueInterval();
        let deletion;
        const onFire = () => void (deletion ??= harness_1.Database.delete(harness_1.TimerKind.interval, "n"));
        harness.ext.emitter.on(__1.TimerEvent.timerFire, onFire);
        (0, harness_1.patchDatabase)("get", (real) => async (kind, name) => {
            await deletion;
            return real(kind, name);
        });
        try {
            await harness.ready();
        }
        finally {
            harness.ext.emitter.off(__1.TimerEvent.timerFire, onFire);
        }
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
        strict_1.default.equal(harness.ext.timersManager.isLive(harness_1.TimerKind.interval, "n"), false);
    });
    (0, node_test_1.it)("finishes restoring while the deletion of a replayed timer hangs", { timeout: 5000 }, async () => {
        harness.client.shard = null;
        await saveOverdueInterval("$testMark[n]$wait[100]");
        let release;
        const held = new Promise((resolve) => (release = resolve));
        (0, harness_1.patchDatabase)("delete", (real) => async (...args) => {
            await held;
            return real(...args);
        });
        const restored = harness.ready().then(() => "restored");
        strict_1.default.ok(await (0, harness_1.marked)("n"));
        const stopped = harness.ext.timersManager.stop(harness_1.TimerKind.interval, "n");
        try {
            const waited = new Promise((resolve) => setTimeout(resolve, 500, "still waiting"));
            strict_1.default.equal(await Promise.race([restored, waited]), "restored");
        }
        finally {
            release();
            await Promise.all([restored, stopped]);
        }
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
    });
    (0, node_test_1.it)("keeps a replacement that is still being saved when a replayed run ends", { timeout: 5000 }, async () => {
        await saveOverdueInterval("$testMark[n]$wait[50]");
        const restored = harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("n"));
        (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
            await new Promise((resolve) => setTimeout(resolve, 300));
            return real(timer);
        });
        await Promise.all([(0, harness_1.run)(harness, "$setInterval[new;1h;n]"), restored]);
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.code, "new");
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("does not schedule a deleted timer after a replay if storage fails next", async (t) => {
        await saveOverdueInterval();
        const onRestore = () => (0, harness_1.patchDatabase)("get", () => async () => null);
        harness.ext.emitter.once(__1.TimerEvent.timerRestore, onRestore);
        t.mock.method(harness_1.Database, "saveDeadline", async () => {
            throw new Error("Connection lost.");
        });
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, []);
        strict_1.default.equal(harness.ext.timersManager.isLive(harness_1.TimerKind.interval, "n"), false);
    });
    (0, node_test_1.it)("replays missed runs if the check of the record fails", async () => {
        await saveOverdueInterval();
        const onRestore = () => (0, harness_1.patchDatabase)("get", () => async () => {
            throw new Error("Connection lost.");
        });
        harness.ext.emitter.once(__1.TimerEvent.timerRestore, onRestore);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["n", "n", "n"]);
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    for (const kind of [harness_1.TimerKind.interval, harness_1.TimerKind.timeout]) {
        (0, node_test_1.it)(`does not run a stored ${kind} after another manager deletes its record`, async () => {
            await arm(kind, 50);
            await harness_1.Database.wipe();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => !harness.ext.timersManager.isLive(kind, "n")), "the timer is still active");
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
        });
        (0, node_test_1.it)(`does not run a stored ${kind} after another manager replaces it`, async () => {
            await arm(kind, 50);
            await harness_1.Database.set(new harness_1.Timer({ kind, name: "n", code: "new", duration: 60_000 }));
            strict_1.default.ok(await (0, harness_1.waitFor)(() => !harness.ext.timersManager.isLive(kind, "n")), "the timer is still active");
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.equal((await harness_1.Database.get(kind, "n"))?.code, "new");
        });
        (0, node_test_1.it)(`runs a stored ${kind} if the check of its record fails`, async (t) => {
            await arm(kind, 50);
            t.mock.method(harness_1.Database, kind === harness_1.TimerKind.timeout ? "get" : "saveDeadline", async () => {
                throw new Error("Connection lost.");
            });
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n")));
        });
    }
    (0, node_test_1.it)("checks the record again once a failed change is repeated", async () => {
        await arm(harness_1.TimerKind.timeout, 60_000);
        const manager = harness.ext.timersManager;
        (0, harness_1.patchDatabase)("set", () => async () => {
            (0, harness_1.patchDatabase)("get", () => async () => {
                throw new Error("Connection lost.");
            });
            throw new Error("Connection lost.");
        });
        strict_1.default.equal(await manager.extend(harness_1.TimerKind.timeout, "n", 1000), false);
        (0, harness_1.restoreDatabase)();
        strict_1.default.ok(await manager.reschedule(harness_1.TimerKind.timeout, "n", 200));
        await harness_1.Database.wipe();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !manager.isLive(harness_1.TimerKind.timeout, "n")), "the timer is still active");
        strict_1.default.deepEqual(harness_1.marks, []);
    });
    (0, node_test_1.it)("starts a timer if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        const restoreTimeout = loseTurnReply();
        try {
            await arm(harness_1.TimerKind.interval, 60_000);
        }
        finally {
            restoreTimeout();
        }
        strict_1.default.ok(harness.client.intervals.has("n"));
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "n"));
    });
    (0, node_test_1.it)("reports a completed control if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = harness.ext.timersManager;
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        const restoreTimeout = loseTurnReply();
        try {
            strict_1.default.ok(await manager.resume(harness_1.TimerKind.interval, "n"));
        }
        finally {
            restoreTimeout();
        }
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("restores a timer once if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000);
        const events = [];
        const onRestore = () => void events.push("restore");
        const onReady = ({ event }) => void events.push(event);
        harness.ext.emitter.on(__1.TimerEvent.timerRestore, onRestore);
        harness.ext.emitter.on(__1.TimerEvent.timersReady, onReady);
        const restoreTimeout = loseTurnReply();
        try {
            await harness.ready();
        }
        finally {
            restoreTimeout();
            harness.ext.emitter.off(__1.TimerEvent.timerRestore, onRestore);
            harness.ext.emitter.off(__1.TimerEvent.timersReady, onReady);
        }
        strict_1.default.deepEqual(events, ["restore", { restored: 1, dropped: 0 }]);
    });
    (0, node_test_1.it)("does not resume a timer while another shard wipes storage", { timeout: 5000 }, async (t) => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = harness.ext.timersManager;
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        const wipe = harness_1.Database.wipe.bind(harness_1.Database);
        let resumed;
        t.mock.method(harness_1.Database, "wipe", async () => {
            resumed = manager.resume(harness_1.TimerKind.interval, "n");
            await settle(resumed);
            await wipe();
        });
        await sibling.ext.timersManager.wipe();
        strict_1.default.equal(await resumed, false);
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
    (0, node_test_1.it)("does not resume a timer if a wipe starts during the shard lookup", { timeout: 5000 }, async (t) => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = harness.ext.timersManager;
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        const gate = holdLookup(harness, 2);
        const resumed = manager.resume(harness_1.TimerKind.interval, "n");
        await gate.entered;
        const wipe = harness_1.Database.wipe.bind(harness_1.Database);
        t.mock.method(harness_1.Database, "wipe", async () => {
            gate.resume();
            await resumed;
            await wipe();
        });
        await sibling.ext.timersManager.wipe();
        strict_1.default.equal(await resumed, false);
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
    (0, node_test_1.it)("resumes a timer of its guild while the coordinator has no process", async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = harness.ext.timersManager;
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shard 0 has no active process or worker.");
        };
        strict_1.default.ok(await manager.resume(harness_1.TimerKind.interval, "n"));
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("executes a stored timer whose code starts the timer again", { timeout: 5000 }, async () => {
        const manager = harness.ext.timersManager;
        const code = "$setInterval[$testMark[n];1h;n]";
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code, duration: 60_000, guildID });
        await manager.start(timer, async () => undefined);
        strict_1.default.ok(await manager.pause(harness_1.TimerKind.interval, "n"));
        strict_1.default.ok(await manager.execute(harness_1.TimerKind.interval, "n"));
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("runs the replacement callback on the shard that supplied it", async () => {
        await arm(harness_1.TimerKind.timeout, 60000);
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code: "$testMark[stored]", duration: 100 });
        await sibling.ext.timersManager.start(timer, async () => void harness_1.marks.push("callback"));
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0));
        strict_1.default.deepEqual(harness_1.marks, ["callback"]);
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
    });
    (0, node_test_1.it)("releases the queue after a timeout and ignores the late reply", { timeout: 5000 }, async () => {
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const original = coordinator["requestTimeout"];
        const gate = holdRequest(sibling, (key) => key?.name === "n");
        coordinator["requestTimeout"] = 50;
        const start = (code) => manager.start(new harness_1.Timer({ kind: harness_1.TimerKind.timeout, name: "n", code, duration: 60000 }), async () => undefined);
        try {
            await strict_1.default.rejects(start("old"), /timed out/);
            strict_1.default.equal(coordinator["starts"].size, 0);
            strict_1.default.equal(coordinator["pendingStarts"].size, 0);
            sibling.client.shard.broadcastEval = broadcastEval;
            coordinator["requestTimeout"] = original;
            await start("new");
        }
        finally {
            gate.resume();
            coordinator["requestTimeout"] = original;
        }
        await new Promise((resolve) => setImmediate(resolve));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.timeout, "n"))?.code, "new");
    });
    (0, node_test_1.it)("ignores an expired replacement delivered after the caller times out", { timeout: 5000 }, async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        const manager = sibling.ext.timersManager;
        const coordinator = manager["coordinator"];
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace");
        const original = coordinator["requestTimeout"];
        coordinator["requestTimeout"] = 100;
        try {
            const start = manager.start(new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "expired", duration: 120_000 }), async () => undefined);
            await gate.entered;
            await strict_1.default.rejects(start, /timed out/);
        }
        finally {
            coordinator["requestTimeout"] = original;
            gate.resume();
        }
        await new Promise((resolve) => setImmediate(resolve));
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.duration, 60000);
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("does not start locally when coordination fails and allows a retry", async () => {
        harness.client.shard.broadcastEval = async () => {
            throw new Error("coordinator unavailable");
        };
        await strict_1.default.rejects(arm(harness_1.TimerKind.interval, 60_000), /coordinator unavailable/);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
        strict_1.default.equal(harness.client.intervals.size, 0);
        harness.client.shard.broadcastEval = broadcastEval;
        await arm(harness_1.TimerKind.interval, 60_000);
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("routes individual controls to the process holding the interval", async () => {
        sibling.client.shard.broadcastEval = broadcastEval;
        await arm(harness_1.TimerKind.interval, 60_000);
        for (const code of [
            "$timerRunning[interval;n]",
            "$pauseTimer[interval;n]",
            "$resumeTimer[interval;n]",
            "$extendTimer[interval;n;1m]",
            "$rescheduleTimer[interval;n;2m]",
            "$clearTimer[interval;n]",
        ]) {
            strict_1.default.equal(await (0, harness_1.run)(sibling, code), "true", code);
            strict_1.default.equal(sibling.client.intervals.has("n"), false);
        }
        strict_1.default.equal(harness.client.intervals.has("n"), false);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), null);
    });
    (0, node_test_1.it)("replaces a remote interval without leaving two handles", async () => {
        sibling.client.shard.broadcastEval = broadcastEval;
        await arm(harness_1.TimerKind.interval, 60_000);
        await harness_1.Database.delete(harness_1.TimerKind.interval, "n");
        await (0, harness_1.run)(sibling, "$setInterval[$testMark[replacement];2h;n]");
        strict_1.default.equal(harness.client.intervals.has("n"), true);
        strict_1.default.equal(sibling.client.intervals.has("n"), false);
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.interval, "n"))?.duration, 7_200_000);
        strict_1.default.equal(await (0, harness_1.run)(sibling, "$executeTimer[interval;n]"), "true");
        strict_1.default.deepEqual(harness_1.marks, ["replacement"]);
        strict_1.default.equal(String(await (0, harness_1.run)(sibling, "$clearTimers[name;n]")), "1");
        strict_1.default.equal(harness.client.intervals.has("n"), false);
    });
    (0, node_test_1.it)("leaves a remote timer alone when routing fails", async () => {
        await arm(harness_1.TimerKind.interval, 60_000);
        sibling.client.shard.broadcastEval = async () => {
            throw new Error("unavailable");
        };
        strict_1.default.equal(await (0, harness_1.run)(sibling, "$clearTimer[interval;n]"), "false");
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "n"));
        strict_1.default.ok(harness.client.intervals.has("n"));
    });
    (0, node_test_1.it)("delays new starts on other shards until storage is wiped", { timeout: 10000 }, async (t) => {
        const wipe = harness_1.Database.wipe.bind(harness_1.Database);
        let pending;
        t.mock.method(harness_1.Database, "wipe", async () => {
            pending = arm(harness_1.TimerKind.interval, 60_000);
            await new Promise((resolve) => setImmediate(resolve));
            strict_1.default.equal(harness.client.intervals.has("n"), false);
            await wipe();
        });
        await sibling.ext.timersManager.wipe();
        await pending;
        strict_1.default.ok(harness.client.intervals.has("n"));
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "n"));
    });
    (0, node_test_1.it)("delays new starts on the lowest shard while another shard wipes storage", { timeout: 10000 }, async (t) => {
        sibling.client.shard.ids = [2];
        const wipe = harness_1.Database.wipe.bind(harness_1.Database);
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "queued", duration: 60000 });
        let pending;
        t.mock.method(harness_1.Database, "wipe", async () => {
            pending = sibling.ext.timersManager.start(timer, async () => undefined);
            await new Promise((resolve) => setTimeout(resolve, 100));
            strict_1.default.equal(sibling.client.intervals.has("n"), false);
            await wipe();
        });
        await harness.ext.timersManager.wipe();
        await pending;
        strict_1.default.ok(sibling.client.intervals.has("n"));
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "n"));
    });
    (0, node_test_1.it)("starts a timer queued behind a wipe that failed on shard zero", { timeout: 10000 }, async (t) => {
        const zero = [harness, sibling].find(({ client }) => client.shard.ids.includes(0)) ?? harness;
        zero.client.shard.ids = [0];
        const other = zero === harness ? sibling : harness;
        t.mock.method(harness_1.Database, "wipe", async () => {
            await new Promise((resolve) => setTimeout(resolve, 100));
            throw new Error("table locked");
        });
        const wipe = strict_1.default.rejects(zero.ext.timersManager.wipe(), /table locked/);
        const timer = new harness_1.Timer({ kind: harness_1.TimerKind.interval, name: "n", code: "queued", duration: 60000 });
        await other.ext.timersManager.start(timer, async () => undefined);
        await wipe;
        strict_1.default.ok(other.client.intervals.has("n"));
        other.ext.timersManager.standDown();
    });
    (0, node_test_1.it)("wipes the timers of every shard, not only its own", async () => {
        sibling.client.shard.broadcastEval = broadcastEval;
        const cancelled = [];
        const listener = ({ timer }) => void cancelled.push(timer.id);
        harness.ext.emitter.on(__1.TimerEvent.timerCancel, listener);
        try {
            await arm(harness_1.TimerKind.interval, 100);
            await arm(harness_1.TimerKind.timeout, 60_000);
            strict_1.default.equal(`${await (0, harness_1.run)(sibling, "$wipeTimers")}`, "2", "the other shard's went uncounted");
            strict_1.default.deepEqual(cancelled.sort(), ["interval:n", "timeout:n"], "its own shard never heard of it");
        }
        finally {
            harness.ext.emitter.off(__1.TimerEvent.timerCancel, listener);
        }
        harness_1.marks.length = 0;
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 300)), "the other shard kept ticking");
        strict_1.default.deepEqual(await harness_1.Database.getAll(), [], "a tick brought its row back");
    });
    (0, node_test_1.it)("still wipes its own and the database when a shard cannot be reached", async () => {
        await arm(harness_1.TimerKind.timeout, 60_000);
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shards are still being spawned.");
        };
        strict_1.default.equal(`${await (0, harness_1.run)(harness, "$wipeTimers")}`, "1");
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
});
//# sourceMappingURL=restore.ownership.test.js.map