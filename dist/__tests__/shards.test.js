"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const discord_js_1 = require("discord.js");
const harness_1 = require("./support/harness");
(0, harness_1.useTempHome)("forgetimers-shards");
(0, node_test_1.it)("coordinates concurrent starts and remote controls in two processes", { timeout: 30_000 }, async (t) => {
    const manager = new discord_js_1.ShardingManager((0, node_path_1.join)(__dirname, "support/shard.js"), {
        totalShards: 2,
        shardList: [0, 1],
        token: "offline",
        respawn: false,
    });
    t.after(() => {
        for (const shard of manager.shards.values())
            if (shard.process)
                shard.kill();
    });
    // Let the first process create the SQLite schema before the second opens it
    await manager.createShard(0).spawn(10_000);
    const startOnZero = () => manager.broadcastEval((client) => client.schedule(), {
        shard: 0,
    });
    await t.test("starts a timer before the other shard has spawned", async () => {
        strict_1.default.ok(await startOnZero());
        await manager.broadcastEval((client) => client.timers.stop("interval", "shared"), { shard: 0 });
    });
    await manager.createShard(1).spawn(10_000);
    const started = await manager.broadcastEval((client) => client.schedule());
    strict_1.default.deepEqual(started, [true, true]);
    const active = () => manager.broadcastEval((client) => client.intervals.has("shared"));
    const running = await active();
    strict_1.default.deepEqual([...running].sort(), [false, true]);
    await t.test("pauses from the other shard and resumes on shard zero", async () => {
        const paused = await manager.broadcastEval((client) => client.timers.pause("interval", "shared"), { shard: running.indexOf(false) });
        strict_1.default.equal(paused, true);
        strict_1.default.deepEqual(await active(), [false, false]);
        const resumed = await manager.broadcastEval((client) => client.timers.resume("interval", "shared"), { shard: 1 });
        strict_1.default.equal(resumed, true);
        strict_1.default.deepEqual(await active(), [true, false]);
    });
    await t.test("wipes the remote schedule and its shared record", async () => {
        const count = await manager.broadcastEval((client) => client.timers.wipe(), {
            shard: 1,
        });
        strict_1.default.equal(count, 1);
        strict_1.default.deepEqual(await active(), [false, false]);
        const stored = await manager.broadcastEval((client) => client.timers.exists("interval", "shared"));
        strict_1.default.deepEqual(stored, [false, false]);
    });
    await t.test("starts a timer after another shard exits", async () => {
        manager.shards.get(1).kill();
        strict_1.default.ok(await startOnZero());
    });
});
(0, node_test_1.it)("keeps guild timers working across three processes", { timeout: 60_000 }, async (t) => {
    const manager = new discord_js_1.ShardingManager((0, node_path_1.join)(__dirname, "support/shard.js"), {
        totalShards: 3,
        shardList: [0, 1, 2],
        token: "offline",
        respawn: false,
    });
    t.after(() => {
        for (const shard of manager.shards.values())
            if (shard.process)
                shard.kill();
    });
    for (const id of [0, 1, 2])
        await manager.createShard(id).spawn(10_000);
    // The shard ID comes from the bits above the lowest 22
    const guilds = [3n, 4n, 5n].map((shard) => String(shard << 22n));
    strict_1.default.deepEqual(guilds.map((id) => discord_js_1.ShardClientUtil.shardIdForGuildId(id, 3)), [0, 1, 2]);
    const run = (shard, code) => manager.broadcastEval((client, [code, id]) => client.run(code, id), {
        shard,
        context: [code, guilds[shard]],
    });
    const limitRequests = async (shards, limit) => {
        for (const shard of shards)
            await manager.broadcastEval((client, limit) => void (client.timers["coordinator"]["requestTimeout"] = limit), { shard, context: limit });
    };
    await t.test("runs a replacement from another guild in its own channel", async () => {
        await run(0, "$setTimeout[$testChannel;1h;reminder]");
        await run(1, "$setTimeout[$testChannel;100;reminder]");
        const seen = () => manager.broadcastEval((client) => client.seen);
        strict_1.default.ok(await (0, harness_1.waitFor)(async () => (await seen()).flat().length > 0));
        strict_1.default.deepEqual(await seen(), [[], [guilds[1]], []]);
    });
    await t.test("reports a finished wipe while another shard is unresponsive", async () => {
        await run(1, "$setTimeout[$testChannel;1h;wiped]");
        await limitRequests([0, 1], 1000);
        void manager
            .broadcastEval(() => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000), { shard: 2 })
            .catch(() => undefined);
        const count = await manager.broadcastEval((client) => client.timers.wipe(), { shard: 1 });
        strict_1.default.equal(count, 1);
        const stored = await manager.broadcastEval((client) => client.timers.exists("timeout", "wiped"), { shard: 1 });
        strict_1.default.equal(stored, false);
        manager.shards.get(2).kill();
    });
    await t.test("restores its own timers while shard zero is down", async () => {
        await limitRequests([0, 1], 15_000);
        await run(1, "$setTimeout[$testChannel;1h;kept]");
        await manager.broadcastEval((client) => client.timers.clear("timeout", "kept"), {
            shard: 1,
        });
        manager.shards.get(0).kill();
        await manager.broadcastEval((client) => client.emit("clientReady", client), { shard: 1 });
        const restored = () => manager.broadcastEval((client) => client.timeouts.has("kept"), { shard: 1 });
        strict_1.default.ok(await (0, harness_1.waitFor)(restored, 3000), "the timer was left for the next boot");
    });
});
(0, node_test_1.it)("coordinates starts in a manager without shard zero", { timeout: 30_000 }, async (t) => {
    const manager = new discord_js_1.ShardingManager((0, node_path_1.join)(__dirname, "support/shard.js"), {
        totalShards: 4,
        shardList: [2, 3],
        token: "offline",
        respawn: false,
    });
    t.after(() => {
        for (const shard of manager.shards.values())
            if (shard.process)
                shard.kill();
    });
    for (const id of [2, 3])
        await manager.createShard(id).spawn(10_000);
    const started = await manager.broadcastEval((client) => client.schedule());
    strict_1.default.deepEqual(started, [true, true]);
    const active = () => manager.broadcastEval((client) => client.intervals.has("shared"));
    strict_1.default.deepEqual((await active()).sort(), [false, true]);
    const count = await manager.broadcastEval((client) => client.timers.wipe(), { shard: 3 });
    strict_1.default.equal(count, 1);
    strict_1.default.deepEqual(await active(), [false, false]);
});
//# sourceMappingURL=shards.test.js.map