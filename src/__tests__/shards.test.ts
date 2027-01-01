import assert from "node:assert/strict"
import { join } from "node:path"
import { it } from "node:test"
import { ShardClientUtil, ShardingManager } from "discord.js"
import type { ForgeClient } from "@tryforge/forgescript"
import type { TimerKind } from ".."
import { useTempHome, waitFor } from "./support/harness"

useTempHome("forgetimers-shards")

it("coordinates concurrent starts and remote controls in two processes", { timeout: 30_000 }, async (t) => {
    const manager = new ShardingManager(join(__dirname, "support/shard.js"), {
        totalShards: 2,
        shardList: [0, 1],
        token: "offline",
        respawn: false,
    })
    t.after(() => {
        for (const shard of manager.shards.values()) if (shard.process) shard.kill()
    })
    // Let the first process create the SQLite schema before the second opens it
    await manager.createShard(0).spawn(10_000)
    const startOnZero = () =>
        manager.broadcastEval((client) => (client as unknown as { schedule(): Promise<boolean> }).schedule(), {
            shard: 0,
        })
    await t.test("starts a timer before the other shard has spawned", async () => {
        assert.ok(await startOnZero())
        await manager.broadcastEval(
            (client) => (client as ForgeClient).timers.stop("interval" as TimerKind, "shared"),
            { shard: 0 }
        )
    })
    await manager.createShard(1).spawn(10_000)
    const started = await manager.broadcastEval((client) =>
        (client as unknown as { schedule(): Promise<boolean> }).schedule()
    )
    assert.deepEqual(started, [true, true])
    const active = () => manager.broadcastEval((client) => (client as ForgeClient).intervals.has("shared"))
    const running = await active()
    assert.deepEqual([...running].sort(), [false, true])

    await t.test("pauses from the other shard and resumes on shard zero", async () => {
        const paused = await manager.broadcastEval(
            (client) => (client as ForgeClient).timers.pause("interval" as TimerKind, "shared"),
            { shard: running.indexOf(false) }
        )
        assert.equal(paused, true)
        assert.deepEqual(await active(), [false, false])
        const resumed = await manager.broadcastEval(
            (client) => (client as ForgeClient).timers.resume("interval" as TimerKind, "shared"),
            { shard: 1 }
        )
        assert.equal(resumed, true)
        assert.deepEqual(await active(), [true, false])
    })

    await t.test("wipes the remote schedule and its shared record", async () => {
        const count = await manager.broadcastEval((client) => (client as ForgeClient).timers.wipe(), {
            shard: 1,
        })
        assert.equal(count, 1)
        assert.deepEqual(await active(), [false, false])
        const stored = await manager.broadcastEval((client) =>
            (client as ForgeClient).timers.exists("interval" as TimerKind, "shared")
        )
        assert.deepEqual(stored, [false, false])
    })

    await t.test("starts a timer after another shard exits", async () => {
        manager.shards.get(1)!.kill()
        assert.ok(await startOnZero())
    })
})

interface IShardClient extends ForgeClient {
    seen: Array<string | null>
    run(code: string, guildID: string): Promise<boolean>
}

it("keeps guild timers working across three processes", { timeout: 60_000 }, async (t) => {
    const manager = new ShardingManager(join(__dirname, "support/shard.js"), {
        totalShards: 3,
        shardList: [0, 1, 2],
        token: "offline",
        respawn: false,
    })
    t.after(() => {
        for (const shard of manager.shards.values()) if (shard.process) shard.kill()
    })
    for (const id of [0, 1, 2]) await manager.createShard(id).spawn(10_000)

    // The shard ID comes from the bits above the lowest 22
    const guilds = [3n, 4n, 5n].map((shard) => String(shard << 22n))
    assert.deepEqual(
        guilds.map((id) => ShardClientUtil.shardIdForGuildId(id, 3)),
        [0, 1, 2]
    )
    const run = (shard: number, code: string) =>
        manager.broadcastEval((client, [code, id]) => (client as IShardClient).run(code, id), {
            shard,
            context: [code, guilds[shard]] as const,
        })
    const limitRequests = async (shards: number[], limit: number) => {
        for (const shard of shards)
            await manager.broadcastEval(
                (client, limit) => void ((client as ForgeClient).timers["coordinator"]["requestTimeout"] = limit),
                { shard, context: limit }
            )
    }

    await t.test("runs a replacement from another guild in its own channel", async () => {
        await run(0, "$setTimeout[$testChannel;1h;reminder]")
        await run(1, "$setTimeout[$testChannel;100;reminder]")

        const seen = () => manager.broadcastEval((client) => (client as IShardClient).seen)
        assert.ok(await waitFor(async () => (await seen()).flat().length > 0))
        assert.deepEqual(await seen(), [[], [guilds[1]], []])
    })

    await t.test("reports a finished wipe while another shard is unresponsive", async () => {
        await run(1, "$setTimeout[$testChannel;1h;wiped]")
        await limitRequests([0, 1], 1000)
        void manager
            .broadcastEval(() => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000), { shard: 2 })
            .catch(() => undefined)

        const count = await manager.broadcastEval((client) => (client as ForgeClient).timers.wipe(), { shard: 1 })
        assert.equal(count, 1)
        const stored = await manager.broadcastEval(
            (client) => (client as ForgeClient).timers.exists("timeout" as TimerKind, "wiped"),
            { shard: 1 }
        )
        assert.equal(stored, false)
        manager.shards.get(2)!.kill()
    })

    await t.test("restores its own timers while shard zero is down", async () => {
        await limitRequests([0, 1], 15_000)
        await run(1, "$setTimeout[$testChannel;1h;kept]")
        await manager.broadcastEval((client) => (client as ForgeClient).timers.clear("timeout" as TimerKind, "kept"), {
            shard: 1,
        })
        manager.shards.get(0)!.kill()
        await manager.broadcastEval((client) => client.emit("clientReady", client as never), { shard: 1 })

        const restored = () =>
            manager.broadcastEval((client) => (client as ForgeClient).timeouts.has("kept"), { shard: 1 })
        assert.ok(await waitFor(restored, 3000), "the timer was left for the next boot")
    })
})

it("coordinates starts in a manager without shard zero", { timeout: 30_000 }, async (t) => {
    const manager = new ShardingManager(join(__dirname, "support/shard.js"), {
        totalShards: 4,
        shardList: [2, 3],
        token: "offline",
        respawn: false,
    })
    t.after(() => {
        for (const shard of manager.shards.values()) if (shard.process) shard.kill()
    })
    for (const id of [2, 3]) await manager.createShard(id).spawn(10_000)

    const started = await manager.broadcastEval((client) =>
        (client as unknown as { schedule(): Promise<boolean> }).schedule()
    )
    assert.deepEqual(started, [true, true])
    const active = () => manager.broadcastEval((client) => (client as ForgeClient).intervals.has("shared"))
    assert.deepEqual((await active()).sort(), [false, true])

    const count = await manager.broadcastEval((client) => (client as ForgeClient).timers.wipe(), { shard: 3 })
    assert.equal(count, 1)
    assert.deepEqual(await active(), [false, false])
})
