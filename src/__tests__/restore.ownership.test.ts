import assert from "node:assert/strict"
import { before, beforeEach, describe, it } from "node:test"
import { ShardClientUtil } from "discord.js"
import { ForgeTimers, TimerEvent } from ".."
import {
    attach,
    Database,
    ITestClient,
    marks,
    persist,
    run,
    TestHarness,
    Timer,
    TimerKind,
    useHarness,
    waitFor,
} from "./support/harness"

let harness: TestHarness

useHarness((booted) => (harness = booted))

describe("ownership across processes", () => {
    it("runs a timer whose guild it cannot see, with nothing to share the work with", async () => {
        await persist(
            new Timer({
                name: "n",
                kind: TimerKind.timeout,
                code: "$testMark[n]",
                duration: 1000,
                channelID: "chan-1",
                guildID: "guild-elsewhere",
            }),
            Date.now() + 60_000
        )
        await harness.ready()

        assert.ok(await Database.get(TimerKind.timeout, "n"), "it is not anyone else's to leave alone")
        assert.equal(harness.client.timeouts.has("n"), true, "a guild it never uses must not hold its code back")
    })

    it("takes only the guilds its own shards own, whether or not they are in cache", async () => {
        // discord hands a guild to (id >> 22) % count, ask it which shard each one is for
        const ours = "1234567890123456789"
        const mine = ShardClientUtil.shardIdForGuildId(ours, 4)

        const theirs = "9876543210987654321"
        assert.notEqual(ShardClientUtil.shardIdForGuildId(theirs, 4), mine, "both guilds landed on one shard")

        harness.client.shard = { ids: [mine], count: 4 }

        for (const [name, guildID] of [
            ["ours", ours],
            ["theirs", theirs],
        ] as const) {
            await persist(
                new Timer({ name, kind: TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000, guildID }),
                Date.now() + 60_000
            )
        }

        await harness.ready()

        assert.equal(harness.client.timeouts.has("ours"), true, "its own shard's guild was passed over")
        assert.equal(harness.client.timeouts.has("theirs"), false, "it took a guild belonging to another shard")
    })

    it("prunes it only when asked to", async () => {
        await persist(
            new Timer({
                name: "n",
                kind: TimerKind.timeout,
                code: "$testMark[n]",
                duration: 1000,
                channelID: "chan-1",
                guildID: "guild-elsewhere",
            }),
            Date.now() + 60_000
        )
        Object.assign(harness.ext.options, { pruneUnknownGuilds: true })
        await harness.ready()

        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
    })

    it("restores a timer whose guild this process can see", async () => {
        harness.guilds.add("guild-mine")
        await persist(
            new Timer({
                name: "n",
                kind: TimerKind.timeout,
                code: "$testMark[n]",
                duration: 1000,
                channelID: "chan-1",
                guildID: "guild-mine",
            }),
            Date.now() + 60_000
        )
        await harness.ready()

        assert.equal(harness.client.timeouts.has("n"), true)
    })
})

describe("a timer belonging to no guild", () => {
    const guildless = (name = "n") =>
        persist(
            new Timer({ name, kind: TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000 }),
            Date.now() + 60_000
        )

    it("is restored on an unsharded process", async () => {
        await guildless()
        await harness.ready()

        assert.equal(harness.client.timeouts.has("n"), true)
    })

    it("is restored on shard 0", async () => {
        harness.client.shard = { ids: [0] }
        await guildless()
        await harness.ready()

        assert.equal(harness.client.timeouts.has("n"), true)
    })

    it("is left alone on every other shard", async () => {
        // otherwise each shard would run it
        harness.client.shard = { ids: [1] }
        await guildless()
        await harness.ready()

        assert.equal(harness.client.timeouts.has("n"), false, "another shard already has this one")
        assert.ok(await Database.get(TimerKind.timeout, "n"), "and it is not that shard's to delete")
    })

    it("is restored once when shard 0 shares a process", async () => {
        harness.client.shard = { ids: [0, 1, 2] }
        await guildless()
        await harness.ready()

        assert.equal(harness.client.timeouts.has("n"), true)
    })
})

describe("wiping timers armed in another process", () => {
    const guildID = "1234567890123456789"
    const owner = ShardClientUtil.shardIdForGuildId(guildID, 4)

    // a second process on the same database, the harness is the one that has the timer armed
    let sibling: ITestClient

    before(async () => {
        sibling = attach(new ForgeTimers())
        await sibling.ext.ready
    })

    beforeEach(() => {
        sibling.reset()
        sibling.client.shard = { ids: [(owner + 1) % 4], count: 4 }
        harness.client.shard = { ids: [owner], count: 4 }
    })

    const arm = (kind: TimerKind.timeout | TimerKind.interval, duration: number) =>
        harness.ext.timersManager.start(
            new Timer({ name: "n", kind, code: "$testMark[n]", duration, guildID }),
            async () => void marks.push("n")
        )

    /** Goes through source text like the real one, a function leaning on its closure fails here too. */
    const broadcastEval = async (fn: unknown) =>
        Promise.all([harness, sibling].map(({ client }) => new Function(`return (${fn})(this)`).call(client)))

    it("wipes the timers of every shard, not only its own", async () => {
        sibling.client.shard.broadcastEval = broadcastEval
        const cancelled: string[] = []
        const listener = ({ timer }: { timer?: Timer }) => void cancelled.push(timer!.id)
        harness.ext.emitter.on(TimerEvent.timerCancel, listener)

        try {
            await arm(TimerKind.interval, 100)
            await arm(TimerKind.timeout, 60_000)

            assert.equal(`${await run(sibling, "$wipeTimers")}`, "2", "the other shard's went uncounted")
            assert.deepEqual(cancelled.sort(), ["interval:n", "timeout:n"], "its own shard never heard of it")
        } finally {
            harness.ext.emitter.off(TimerEvent.timerCancel, listener)
        }

        marks.length = 0
        assert.ok(!(await waitFor(() => marks.length > 0, 300)), "the other shard kept ticking")
        assert.deepEqual(await Database.getAll(), [], "a tick brought its row back")
    })

    it("still wipes its own and the database when a shard cannot be reached", async () => {
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shards are still being spawned.")
        }
        await arm(TimerKind.timeout, 60_000)

        assert.equal(`${await run(harness, "$wipeTimers")}`, "1")
        assert.equal(harness.client.timeouts.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })
})
