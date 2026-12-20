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
    (0, node_test_1.it)("takes only the guilds its own shards own, whether or not they are in cache", async () => {
        // discord hands a guild to (id >> 22) % count, ask it which shard each one is for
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
        // otherwise each shard would run it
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
    // a second process on the same database, the harness is the one that has the timer armed
    let sibling;
    (0, node_test_1.before)(async () => {
        sibling = (0, harness_1.attach)(new __1.ForgeTimers());
        await sibling.ext.ready;
    });
    (0, node_test_1.beforeEach)(() => {
        sibling.reset();
        sibling.client.shard = { ids: [(owner + 1) % 4], count: 4 };
        harness.client.shard = { ids: [owner], count: 4 };
    });
    const arm = (kind, duration) => harness.ext.timersManager.start(new harness_1.Timer({ name: "n", kind, code: "$testMark[n]", duration, guildID }), async () => void harness_1.marks.push("n"));
    /** Goes through source text like the real one, a function leaning on its closure fails here too. */
    const broadcastEval = async (fn) => Promise.all([harness, sibling].map(({ client }) => new Function(`return (${fn})(this)`).call(client)));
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
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shards are still being spawned.");
        };
        await arm(harness_1.TimerKind.timeout, 60_000);
        strict_1.default.equal(`${await (0, harness_1.run)(harness, "$wipeTimers")}`, "1");
        strict_1.default.equal(harness.client.timeouts.has("n"), false);
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
    });
});
//# sourceMappingURL=restore.ownership.test.js.map