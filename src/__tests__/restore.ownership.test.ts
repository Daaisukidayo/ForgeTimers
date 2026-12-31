import assert from "node:assert/strict"
import { before, beforeEach, describe, it } from "node:test"
import { ShardClientUtil } from "discord.js"
import { ForgeTimers, TimerEvent } from ".."
import {
    attach,
    Database,
    ITestClient,
    marked,
    marks,
    patchDatabase,
    persist,
    restoreDatabase,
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

    it("takes only the guilds its own shards own, even if they are not in cache", async () => {
        // Use Discord's shard calculation for each guild ID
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
        // Prevent duplicate execution across shards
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

    // Simulate a second process sharing storage with the active timer's owner
    let sibling: ITestClient

    before(async () => {
        sibling = attach(new ForgeTimers())
        await sibling.ext.ready
    })

    beforeEach(() => {
        sibling.reset()
        sibling.client.shard = { ids: [(owner + 1) % 4], count: 4, broadcastEval }
        harness.client.shard = { ids: [owner], count: 4, broadcastEval }
    })

    const arm = (kind: TimerKind.timeout | TimerKind.interval, duration: number) => {
        const timer = new Timer({ name: "n", kind, code: "$testMark[n]", duration, guildID })
        // The creation time identifies a timer, so a later one must not share it
        timer.timestamp -= 1000
        return harness.ext.timersManager.start(timer, async () => void marks.push("n"))
    }

    /** Evaluates the serialized callback to detect accidental closure dependencies across shards. */
    const broadcastEval = async (fn: unknown, options?: { context: unknown; shard?: number }) => {
        const targets = [harness, sibling].filter(
            ({ client }) => options?.shard === undefined || client.shard.ids.includes(options.shard)
        )
        if (!targets.length) throw new Error(`Shard ${options?.shard} could not be found.`)
        // discord.js writes the context into the script as JSON
        const script = `return (${fn})(this,${JSON.stringify(options?.context)})`
        const results = await Promise.all(targets.map(({ client }) => new Function(script).call(client)))
        return options?.shard === undefined ? results : results[0]
    }

    // Pause IPC at a known point to reproduce races without relying on timing
    function holdRequest(
        client: ITestClient,
        matches: (context?: { name?: string; request?: { action?: string } }) => boolean
    ) {
        let resume!: () => void
        let notify!: () => void
        const held = new Promise<void>((resolve) => (resume = resolve))
        const entered = new Promise<void>((resolve) => (notify = resolve))
        client.client.shard.broadcastEval = async (fn: unknown, options?: { context: unknown; shard?: number }) => {
            if (matches(options?.context as Parameters<typeof matches>[0])) {
                notify()
                await held
            }
            return broadcastEval(fn, options)
        }
        return { entered, resume }
    }

    it("invalidates starts waiting for shard lookup before a wipe", { timeout: 10000 }, async () => {
        const gate = holdRequest(harness, (key) => key?.name === "n")
        const pending = arm(TimerKind.timeout, 60_000)
        try {
            await gate.entered
            assert.equal(String(await run(sibling, "$wipeTimers")), "0")
        } finally {
            gate.resume()
        }
        await pending
        assert.equal(harness.client.timeouts.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
        await arm(TimerKind.timeout, 60_000)
        assert.ok(harness.client.timeouts.has("n"))
        assert.ok(await Database.get(TimerKind.timeout, "n"))
    })

    it("rejects a stale replacement delivered after a wipe", { timeout: 10000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace")
        const pending = sibling.ext.timersManager.start(
            new Timer({ kind: TimerKind.interval, name: "n", code: "$testMark[old]", duration: 120_000 }),
            async () => undefined
        )
        try {
            await gate.entered
            assert.equal(String(await run(harness, "$wipeTimers")), "1")
        } finally {
            gate.resume()
        }
        await pending
        assert.equal(harness.client.intervals.has("n"), false)
        assert.equal(sibling.client.intervals.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })

    it("skips a guildless timer already running outside shard zero", async () => {
        await run(harness, "$setInterval[hello;1h;n]")
        await sibling.ready()
        assert.ok(harness.client.intervals.has("n"))
        assert.equal(sibling.client.intervals.has("n"), false)
    })

    const saveTimeout = (name: string, delay: number) =>
        persist(
            new Timer({ name, kind: TimerKind.timeout, code: `$testMark[${name}]`, duration: 1000, guildID }),
            Date.now() + delay
        )

    it("keeps trying to restore a timer until every shard responds", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000)
        await saveTimeout("overdue", -1000)
        const coordinator = harness.ext.timersManager["coordinator"]
        const original = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 100
        const gate = holdRequest(harness, (key) => key?.name === "n")
        const restoring = harness.ready()
        try {
            assert.ok(await marked("overdue"), "an overdue timer waited for the shard")
            assert.equal(harness.client.timeouts.has("n"), false)
        } finally {
            coordinator["requestTimeout"] = original
            gate.resume()
        }
        await restoring
        assert.ok(harness.client.timeouts.has("n"))
    })

    it("stops trying to restore a timer after a shutdown", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000)
        const coordinator = harness.ext.timersManager["coordinator"]
        const original = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 100
        const gate = holdRequest(harness, (key) => key?.name === "n")
        try {
            const restoring = harness.ready()
            await gate.entered
            harness.ext.timersManager.standDown()
            await restoring
        } finally {
            coordinator["requestTimeout"] = original
            gate.resume()
        }
        assert.equal(harness.client.timeouts.has("n"), false)
    })

    for (const message of ["Channel closed", "write EPIPE"]) {
        it(`restores a timer if the process of another shard exits with "${message}"`, async () => {
            await saveTimeout("n", 60_000)
            harness.client.shard.broadcastEval = async (fn: unknown, options?: { context: { name?: string } }) => {
                if (options?.context.name) throw new Error(message)
                return broadcastEval(fn, options)
            }
            await harness.ready()
            assert.ok(harness.client.timeouts.has("n"))
        })
    }

    it("restores a timer if its record cannot be read again", async (t) => {
        await saveTimeout("n", 60_000)
        t.mock.method(Database, "get", async () => {
            throw new Error("Connection lost.")
        })
        await harness.ready()
        assert.ok(harness.client.timeouts.has("n"))
    })

    it("rejects a replacement sent to the previous owner", { timeout: 10000 }, async () => {
        await run(harness, "$setInterval[hello;1h;n]")
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace")
        const manager = sibling.ext.timersManager
        const pending = manager.start(
            new Timer({ kind: TimerKind.interval, name: "n", code: "late", duration: 60000 }),
            async () => undefined
        )
        let resumed!: Promise<boolean>
        try {
            await gate.entered
            assert.ok(await harness.ext.timersManager.pause(TimerKind.interval, "n"))
            resumed = manager.resume(TimerKind.interval, "n")
        } finally {
            gate.resume()
        }
        await assert.rejects(pending, /Could not replace/)
        assert.ok(await resumed)
        assert.equal(harness.client.intervals.has("n"), false)
        assert.ok(sibling.client.intervals.has("n"))
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "hello")
    })

    it("serializes first starts with the same name across shard processes", async () => {
        await Promise.all([
            arm(TimerKind.interval, 60_000),
            sibling.ext.timersManager.start(
                new Timer({ name: "n", kind: TimerKind.interval, duration: 7_200_000, code: "$testMark[other]" }),
                async () => undefined
            ),
        ])
        const active = [harness, sibling].filter(({ client }) => client.intervals.has("n"))
        assert.equal(active.length, 1)
        assert.equal((await Database.getAll()).length, 1)
        assert.equal(await run(sibling, "$clearInterval[n]"), "true")
        assert.ok(!harness.client.intervals.has("n") && !sibling.client.intervals.has("n"))
    })

    it("waits for a timed-out write before starting the same timer on another shard", { timeout: 5000 }, async (t) => {
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const original = coordinator["requestTimeout"]
        const save = Database.set.bind(Database)
        let release!: () => void
        const blocked = new Promise<void>((resolve) => (release = resolve))
        let writing = false
        t.mock.method(Database, "set", async (row: Timer, insertOnly?: boolean) => {
            if (row.code === "old") {
                writing = true
                await blocked
            }
            await save(row, insertOnly)
        })
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "old", duration: 60000 })
        coordinator["requestTimeout"] = 100
        let retry: Promise<Timer>
        try {
            await assert.rejects(
                manager.start(timer, async () => undefined),
                /timed out/
            )
            assert.ok(writing)
            retry = arm(TimerKind.timeout, 60000)
            await new Promise<void>((resolve) => setImmediate(resolve))
        } finally {
            coordinator["requestTimeout"] = original
            release()
        }
        await retry
        await manager["scheduler"].waitForPendingWrites(timer.kind, timer.name)
        assert.equal(manager.isLive(timer.kind, timer.name), false)
        assert.ok(harness.client.timeouts.has("n"))
        assert.equal((await Database.get(timer.kind, timer.name))?.code, "$testMark[n]")
    })

    for (const lost of [false, true]) {
        it(
            `keeps the previous schedule when the write acknowledgement is ${lost ? "lost" : "late"}`,
            { timeout: 5000 },
            async (t) => {
                await arm(TimerKind.interval, 60000)
                const manager = sibling.ext.timersManager
                const coordinator = manager["coordinator"]
                const original = coordinator["requestTimeout"]
                const save = Database.set.bind(Database)
                let release!: () => void
                const blocked = new Promise<void>((resolve) => (release = resolve))
                let saved = false
                t.mock.method(Database, "set", async (row: Timer) => {
                    await save(row)
                    saved = true
                    await blocked
                    if (lost) throw new Error("Write acknowledgement lost.")
                })
                coordinator["requestTimeout"] = 150
                try {
                    const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "late", duration: 120000 })
                    await assert.rejects(
                        manager.start(timer, async () => undefined),
                        /timed out/
                    )
                    assert.ok(saved)
                } finally {
                    coordinator["requestTimeout"] = original
                    // A request can time out a few milliseconds before its deadline, so let the deadline pass
                    await new Promise((resolve) => setTimeout(resolve, 20))
                    release()
                }
                await harness.ext.timersManager["scheduler"].waitForPendingWrites(TimerKind.interval, "n")
                assert.ok(harness.client.intervals.has("n"))
                assert.equal(sibling.client.intervals.has("n"), false)
                assert.equal((await Database.get(TimerKind.interval, "n"))?.duration, 60000)
            }
        )
    }

    it("keeps the callback active when the replacement reply is lost", { timeout: 5000 }, async () => {
        await arm(TimerKind.timeout, 60000)
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const timeout = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 250
        sibling.client.shard.broadcastEval = async (fn: unknown, options?: { context: unknown; shard?: number }) => {
            const result = await broadcastEval(fn, options)
            if ((options?.context as { request?: { action: string } })?.request?.action === "replace")
                return new Promise(() => undefined)
            return result
        }
        try {
            const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
            await assert.rejects(
                manager.start(timer, async () => undefined),
                /timed out/
            )
            assert.equal((await Database.get(timer.kind, timer.name))?.code, "new")
            assert.equal(harness.client.timeouts.has("n"), false)
            assert.ok(sibling.client.timeouts.has("n"))
        } finally {
            coordinator["requestTimeout"] = timeout
            manager.standDown()
        }
    })

    for (const action of ["stop", "pause"] as const) {
        it(`rejects a delayed ${action} after ownership moves`, { timeout: 5000 }, async () => {
            await arm(TimerKind.timeout, 60000)
            const manager = sibling.ext.timersManager
            const gate = holdRequest(sibling, (data) => data?.request?.action === action)
            const pending = manager[action](TimerKind.timeout, "n")
            try {
                await gate.entered
                const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
                await manager.start(timer, async () => undefined)
            } finally {
                gate.resume()
            }
            assert.deepEqual(await pending, action === "stop" ? { cleared: false, forgotten: false } : false)
            const stored = await Database.get(TimerKind.timeout, "n")
            assert.equal(stored?.code, "new")
            assert.equal(stored.isPaused(), false)
            assert.ok(sibling.client.timeouts.has("n"))
            manager.standDown()
        })
    }

    it("rechecks a stored-only stop when another shard has since armed the timer", { timeout: 5000 }, async () => {
        await arm(TimerKind.timeout, 60000)
        harness.ext.timersManager.clear(TimerKind.timeout, "n")
        const gate = holdRequest(sibling, (data) => data?.request?.action === "stop")
        const manager = sibling.ext.timersManager
        const pending = manager.stop(TimerKind.timeout, "n")
        try {
            await gate.entered
            const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
            await manager.start(timer, async () => undefined)
        } finally {
            gate.resume()
        }
        try {
            assert.deepEqual(await pending, { cleared: false, forgotten: false })
            assert.equal((await Database.get(TimerKind.timeout, "n"))?.code, "new")
            assert.ok(sibling.client.timeouts.has("n"))
        } finally {
            manager.standDown()
        }
    })

    it("rolls back a replacement when the caller cannot receive the callback request", async () => {
        await arm(TimerKind.timeout, 60000)
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shard 0 has no active process or worker.")
        }
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
        await assert.rejects(
            sibling.ext.timersManager.start(timer, async () => undefined),
            /no active process/
        )
        assert.ok(harness.client.timeouts.has("n"))
        assert.equal(sibling.client.timeouts.has("n"), false)
        assert.equal((await Database.get(timer.kind, timer.name))?.code, "$testMark[n]")
    })

    it("does not arm the callback twice when all activation replies are lost", async () => {
        await arm(TimerKind.timeout, 60000)
        let attempts = 0
        sibling.client.shard.broadcastEval = async (fn: unknown, options?: { context: unknown; shard?: number }) => {
            if (typeof options?.context === "string") await new Promise<void>((resolve) => setImmediate(resolve))
            return broadcastEval(fn, options)
        }
        harness.client.shard.broadcastEval = async (fn: unknown, options?: { context: unknown; shard?: number }) => {
            attempts++
            await broadcastEval(fn, options)
            throw new Error("Lost activation reply.")
        }
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
        let starts = 0
        const listener = () => starts++
        sibling.ext.emitter.on(TimerEvent.timerStart, listener)
        try {
            await sibling.ext.timersManager.start(timer, async () => undefined)
            assert.ok(attempts > 0)
            assert.equal((await Database.get(timer.kind, timer.name))?.code, "new")
            assert.equal(starts, 1)
            assert.equal(harness.client.timeouts.has("n"), false)
            assert.ok(sibling.client.timeouts.has("n"))
        } finally {
            sibling.ext.emitter.off(TimerEvent.timerStart, listener)
            sibling.ext.timersManager.standDown()
        }
    })

    it("completes a transfer even if the separate confirmation stalls", { timeout: 5000 }, async () => {
        await arm(TimerKind.timeout, 60000)
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const timeout = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 300
        const gate = holdRequest(sibling, (data) => typeof data === "string")
        try {
            const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
            await Promise.all([gate.entered, manager.start(timer, async () => undefined)])
            assert.equal((await Database.get(timer.kind, timer.name))?.code, "new")
            assert.equal(harness.client.timeouts.has("n"), false)
            assert.ok(sibling.client.timeouts.has("n"))
        } finally {
            gate.resume()
            coordinator["requestTimeout"] = timeout
            manager.standDown()
        }
    })

    for (const remote of [false, true]) {
        it(`restores the old record after a committed ${remote ? "remote" : "local"} replacement reports an error`, async (t) => {
            await arm(TimerKind.timeout, 60000)
            const save = Database.set.bind(Database)
            t.mock.method(Database, "set", async (row: Timer) => {
                await save(row)
                throw new Error("Write acknowledgement lost.")
            })
            const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60000 })
            await assert.rejects(
                (remote ? sibling : harness).ext.timersManager.start(timer, async () => undefined),
                /acknowledgement lost/
            )
            assert.ok(harness.client.timeouts.has("n"))
            assert.equal(sibling.client.timeouts.has("n"), false)
            assert.equal((await Database.get(timer.kind, timer.name))?.code, "$testMark[n]")
        })
    }

    it("removes the record of a start that expires while its failed write is checked", { timeout: 5000 }, async (t) => {
        const manager = harness.ext.timersManager
        const coordinator = manager["coordinator"]
        const timeout = coordinator["requestTimeout"]
        const save = Database.set.bind(Database)
        const read = Database.get.bind(Database)
        let saved = false
        t.mock.method(Database, "set", async (row: Timer) => {
            await save(row)
            saved = true
            throw new Error("Write acknowledgement lost.")
        })
        t.mock.method(Database, "get", async (kind: TimerKind, name: string) => {
            if (saved) await new Promise((resolve) => setTimeout(resolve, 200))
            return read(kind, name)
        })
        coordinator["requestTimeout"] = 150
        try {
            await assert.rejects(arm(TimerKind.timeout, 60000), /timed out/)
        } finally {
            coordinator["requestTimeout"] = timeout
        }
        await manager["scheduler"].waitForPendingWrites(TimerKind.timeout, "n")
        assert.ok(saved)
        assert.equal(harness.client.timeouts.has("n"), false)
        assert.equal(await read(TimerKind.timeout, "n"), null)
    })

    /** Holds a lookup after its caller has seen that the other shard does not run the timer. */
    function holdLookup(client: ITestClient, number: number) {
        let resume!: () => void
        let notify!: () => void
        const held = new Promise<void>((resolve) => (resume = resolve))
        const entered = new Promise<void>((resolve) => (notify = resolve))
        let lookups = 0
        client.client.shard.broadcastEval = async (fn: unknown, options?: { context: { name?: string } }) => {
            const result = await broadcastEval(fn, options)
            if (options?.context.name && ++lookups === number) {
                notify()
                await held
            }
            return result
        }
        return { entered, resume }
    }

    const startOnSibling = () =>
        sibling.ext.timersManager.start(
            new Timer({ kind: TimerKind.interval, name: "n", code: "new", duration: 120_000 }),
            async () => undefined
        )
    const settle = (task: Promise<unknown>) => Promise.race([task, new Promise((resolve) => setTimeout(resolve, 100))])

    it("does not resume a timer that another shard is replacing", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        const manager = harness.ext.timersManager
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        const gate = holdLookup(sibling, 1)
        const started = startOnSibling()
        await gate.entered
        const resumed = manager.resume(TimerKind.interval, "n")
        await settle(resumed)
        gate.resume()

        await started
        assert.equal(await resumed, false)
        assert.equal(harness.client.intervals.has("n"), false, "two shards run the timer")
        assert.ok(sibling.client.intervals.has("n"))
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
    })

    for (const action of ["stop", "pause"] as const) {
        it(`does not ${action} a timer that another shard starts meanwhile`, { timeout: 5000 }, async () => {
            await arm(TimerKind.interval, 60_000)
            const manager = harness.ext.timersManager
            manager.clear(TimerKind.interval, "n")
            const gate = holdLookup(harness, 2)
            const controlled = manager[action](TimerKind.interval, "n")
            await gate.entered
            const started = startOnSibling()
            await settle(started)
            gate.resume()

            assert.deepEqual(await controlled, action === "stop" ? { cleared: false, forgotten: true } : true)
            await started
            assert.ok(sibling.client.intervals.has("n"))
            const stored = await Database.get(TimerKind.interval, "n")
            assert.equal(stored?.code, "new")
            assert.equal(stored.isPaused(), false)
        })
    }

    it("stops a timer that this shard restores meanwhile", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000)
        const gate = holdLookup(harness, 1)
        const restoring = harness.ready()
        await gate.entered
        const stopped = harness.ext.timersManager.stop(TimerKind.timeout, "n")
        await settle(stopped)
        gate.resume()

        await restoring
        assert.deepEqual(await stopped, { cleared: true, forgotten: true })
        assert.equal(harness.client.timeouts.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })

    /** Loses the reply after the coordinator has run a task of this shard. */
    const loseTurnReply = () => {
        const coordinator = harness.ext.timersManager["coordinator"]
        const original = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 150
        harness.client.shard.broadcastEval = async (fn: unknown, options?: { context: { origin?: number } }) => {
            const result = await broadcastEval(fn, options)
            return options?.context.origin === undefined ? result : new Promise(() => undefined)
        }
        return () => (coordinator["requestTimeout"] = original)
    }

    it("does not stop a timer that replaced the stored one on its shard", { timeout: 5000 }, async () => {
        const old = new Timer({ kind: TimerKind.interval, name: "n", code: "old", duration: 60_000, guildID })
        old.timestamp -= 2000
        await persist(old)
        const gate = holdRequest(sibling, (data) => data?.request?.action === "stop")
        const stopped = sibling.ext.timersManager.stop(TimerKind.interval, "n")
        await gate.entered
        await arm(TimerKind.interval, 60_000)
        gate.resume()

        assert.deepEqual(await stopped, { cleared: false, forgotten: false })
        assert.ok(harness.client.intervals.has("n"))
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "$testMark[n]")
    })

    /** Sends a control from the other shard and changes the timer before the control arrives. */
    async function controlDuring<T>(
        action: string,
        control: (manager: ForgeTimers["timersManager"]) => Promise<T>,
        change: (manager: ForgeTimers["timersManager"]) => Promise<unknown>
    ) {
        const gate = holdRequest(sibling, (data) => data?.request?.action === action)
        const controlled = control(sibling.ext.timersManager)
        await gate.entered
        await change(harness.ext.timersManager)
        gate.resume()
        return controlled
    }
    const extend = (manager: ForgeTimers["timersManager"]) => manager.extend(TimerKind.interval, "n", 60_000)
    const pause = (manager: ForgeTimers["timersManager"]) => manager.pause(TimerKind.interval, "n")
    const stop = (manager: ForgeTimers["timersManager"]) => manager.stop(TimerKind.interval, "n")
    const replace = async () => {
        const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "new", duration: 60_000, guildID })
        await harness.ext.timersManager.start(timer, async () => undefined)
    }

    it("applies a control after another one rescheduled the timer", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        assert.ok(await controlDuring("pause", pause, extend))
        assert.equal(harness.client.intervals.has("n"), false)
        assert.ok((await Database.get(TimerKind.interval, "n"))?.isPaused())
    })

    it("applies a control after another one paused the timer", { timeout: 5000 }, async () => {
        const { fireAt } = await arm(TimerKind.interval, 60_000)
        assert.ok(await controlDuring("extend", extend, pause))
        const stored = await Database.get(TimerKind.interval, "n")
        assert.ok(stored?.isPaused())
        assert.equal(stored?.fireAt, fireAt + 60_000)
    })

    it("does not control a timer that replaced the active one", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        assert.deepEqual(await controlDuring("stop", stop, replace), { cleared: false, forgotten: false })
        assert.ok(harness.client.intervals.has("n"))
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
    })

    const replacePaused = async () => {
        await replace()
        assert.ok(await pause(harness.ext.timersManager))
    }

    it("does not control a paused timer that replaced the active one", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        assert.deepEqual(await controlDuring("stop", stop, replacePaused), { cleared: false, forgotten: false })
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
    })

    const execute = (manager: ForgeTimers["timersManager"]) => manager.execute(TimerKind.interval, "n")
    for (const [action, control, rejected] of [
        ["stop", stop, { cleared: false, forgotten: false }],
        ["execute", execute, false],
    ] as const) {
        it(`does not ${action} a paused timer that replaced the stored one`, { timeout: 5000 }, async () => {
            const old = new Timer({ kind: TimerKind.interval, name: "n", code: "old", duration: 60_000, guildID })
            old.timestamp -= 2000
            old.pausedAt = Date.now()
            await persist(old)

            assert.deepEqual(await controlDuring<unknown>(action, control, replacePaused), rejected)
            assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
        })
    }

    for (const [title, change, requests] of [
        ["repeats a control only once if the timer keeps changing", extend, 2],
        ["does not repeat a control that an unchanged timer rejects", async () => true, 1],
    ] as const) {
        it(title, { timeout: 5000 }, async () => {
            await arm(TimerKind.interval, 60_000)
            let sent = 0
            sibling.client.shard.broadcastEval = async (
                fn: unknown,
                options?: { context: { request?: { action?: string } } }
            ) => {
                if (options?.context.request) {
                    sent++
                    assert.ok(await change(harness.ext.timersManager))
                }
                return broadcastEval(fn, options)
            }
            // A running timer cannot be resumed
            assert.equal(await sibling.ext.timersManager.resume(TimerKind.interval, "n"), false)
            assert.equal(sent, requests)
            assert.ok(harness.client.intervals.has("n"))
        })
    }

    it("controls and replaces a timer while a shard that does not run it hangs", { timeout: 5000 }, async () => {
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const original = coordinator["requestTimeout"]
        await arm(TimerKind.interval, 60_000)
        sibling.client.shard.broadcastEval = (fn: unknown, options?: { context: unknown; shard?: number }) =>
            options?.shard === (owner + 2) % 4 ? new Promise(() => undefined) : broadcastEval(fn, options)
        coordinator["requestTimeout"] = 150
        try {
            assert.ok(await manager.isRunning(TimerKind.interval, "n"))
            assert.ok(await extend(manager))
            await run(sibling, "$setInterval[$testMark[new];2h;n]")
            assert.equal((await Database.get(TimerKind.interval, "n"))?.duration, 7_200_000)
            assert.deepEqual(await stop(manager), { cleared: true, forgotten: true })
        } finally {
            coordinator["requestTimeout"] = original
        }
        assert.equal(harness.client.intervals.has("n"), false)
    })

    it("rejects an invalid duration for a timer on another shard", async () => {
        const { fireAt } = await arm(TimerKind.interval, 60_000)
        const manager = sibling.ext.timersManager
        for (const duration of [NaN, Infinity, -Infinity]) {
            assert.equal(await manager.reschedule(TimerKind.interval, "n", duration), false)
            assert.equal(await manager.extend(TimerKind.interval, "n", duration), false)
        }
        const stored = await Database.get(TimerKind.interval, "n")
        assert.equal(stored?.duration, 60_000)
        assert.equal(stored?.fireAt, fireAt)
    })

    it("does not control timers without a guild in a manager without shard 0", async () => {
        sibling.client.shard.ids = [2]
        for (const paused of [false, true]) {
            const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "hello", duration: 60_000 })
            if (paused) timer.pausedAt = Date.now()
            await persist(timer)

            // Shard 0 of another manager can start the timer between any two reads
            for (const control of ["$resumeTimer[interval;n]", "$extendTimer[interval;n;1m]"])
                assert.equal(await run(harness, control), "false", `${control}, paused: ${paused}`)
            assert.equal((await Database.get(TimerKind.interval, "n"))?.fireAt, timer.fireAt)
        }
    })

    for (const [control, result] of [
        ["$clearTimer[interval;n]", "true"],
        ["$clearInterval[n]", "true"],
        ["$clearTimers[name;n]", "1"],
    ]) {
        it(`deletes the record of a timer in another manager with ${control}`, async () => {
            sibling.client.shard.ids = [2]
            // Both timers belong to shard 0, which another manager runs
            for (const guildID of ["200000000000000000", undefined]) {
                await persist(new Timer({ kind: TimerKind.interval, name: "n", code: "x", duration: 60_000, guildID }))
                assert.equal(await run(harness, "$pauseTimer[interval;n]"), "false")
                assert.equal(`${await run(harness, control)}`, result, `guild: ${guildID}`)
                assert.equal(await Database.get(TimerKind.interval, "n"), null)
            }
        })
    }

    for (const control of [
        "$pauseTimer[interval;n]",
        "$extendTimer[interval;n;1m]",
        "$rescheduleTimer[interval;n;2h]",
        "$executeTimer[interval;n]",
    ]) {
        it(`does not apply ${control} to the timer that replaced it in another manager`, async () => {
            await arm(TimerKind.interval, 60_000)
            const code = "$testMark[new]"
            await persist(new Timer({ kind: TimerKind.interval, name: "n", code, duration: 60_000, guildID }))
            const replacement = await Database.get(TimerKind.interval, "n")

            assert.equal(await run(harness, control), "false")
            assert.deepEqual(await Database.get(TimerKind.interval, "n"), replacement)
            assert.deepEqual(marks, [])
        })
    }

    it("does not delete a timer that replaces the filtered one in another manager", async () => {
        sibling.client.shard.ids = [2]
        const old = new Timer({ kind: TimerKind.interval, name: "n", code: "old", duration: 60_000 })
        const replacement = new Timer({ kind: TimerKind.interval, name: "n", code: "new", duration: 60_000 })
        replacement.timestamp = old.timestamp + 1000
        await persist(old)
        patchDatabase("delete", (real) => async (...args) => {
            await Database.set(replacement)
            return real(...args)
        })

        assert.equal(`${await run(harness, "$clearTimers[code;old]")}`, "0")
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
    })

    const saveOverdueInterval = async (code = "$testMark[n]") => {
        harness.ext.options.intervalConfig = { restoredTicksLimit: 3 }
        const timer = new Timer({
            kind: TimerKind.interval,
            name: "n",
            code,
            duration: 60_000,
            guildID,
        })
        timer.timestamp -= 600_000
        await persist(timer, Date.now() - 300_000)
    }

    for (const action of ["deletes", "replaces"]) {
        it(`does not replay missed runs if another manager ${action} the timer during the startup scan`, async () => {
            await saveOverdueInterval()
            await saveTimeout("later", 60_000)
            const restored: string[] = []
            const onRestore = ({ timer }: { timer?: Timer }) => void restored.push(timer!.name)
            harness.ext.emitter.on(TimerEvent.timerRestore, onRestore)
            const replacement = new Timer({ kind: TimerKind.interval, name: "n", code: "new", duration: 60_000 })
            // Databases can return the records in any order
            patchDatabase("getAll", (real) => async () => (await real()).sort((a, b) => (a.name < b.name ? 1 : -1)))
            patchDatabase("get", (real) => async (kind, name) => {
                // The scan reads "later" after it has queued the missed runs of "n"
                if (name === "later" && action === "deletes") await Database.delete(TimerKind.interval, "n")
                else if (name === "later") await Database.set(replacement)
                return real(kind, name)
            })
            try {
                await harness.ready()
            } finally {
                harness.ext.emitter.off(TimerEvent.timerRestore, onRestore)
            }

            assert.deepEqual(restored, ["n", "later"])
            assert.deepEqual(marks, [])
            assert.equal(harness.ext.timersManager.isLive(TimerKind.interval, "n"), false)
            const stored = await Database.get(TimerKind.interval, "n")
            assert.equal(stored?.fireAt, action === "deletes" ? undefined : replacement.fireAt)
        })
    }

    it("stops replaying missed runs after another manager deletes the timer", async () => {
        await saveOverdueInterval()
        let deletion: Promise<unknown> | undefined
        const onFire = () => void (deletion ??= Database.delete(TimerKind.interval, "n"))
        harness.ext.emitter.on(TimerEvent.timerFire, onFire)
        patchDatabase("get", (real) => async (kind, name) => {
            await deletion
            return real(kind, name)
        })
        try {
            await harness.ready()
        } finally {
            harness.ext.emitter.off(TimerEvent.timerFire, onFire)
        }

        assert.deepEqual(marks, ["n"])
        assert.equal(harness.ext.timersManager.isLive(TimerKind.interval, "n"), false)
    })

    it("finishes restoring while the deletion of a replayed timer hangs", { timeout: 5000 }, async () => {
        harness.client.shard = null
        await saveOverdueInterval("$testMark[n]$wait[100]")
        let release!: () => void
        const held = new Promise<void>((resolve) => (release = resolve))
        patchDatabase("delete", (real) => async (...args) => {
            await held
            return real(...args)
        })
        const restored = harness.ready().then(() => "restored")
        assert.ok(await marked("n"))
        const stopped = harness.ext.timersManager.stop(TimerKind.interval, "n")
        try {
            const waited = new Promise((resolve) => setTimeout(resolve, 500, "still waiting"))
            assert.equal(await Promise.race([restored, waited]), "restored")
        } finally {
            release()
            await Promise.all([restored, stopped])
        }
        assert.deepEqual(marks, ["n"])
    })

    it("keeps a replacement that is still being saved when a replayed run ends", { timeout: 5000 }, async () => {
        await saveOverdueInterval("$testMark[n]$wait[50]")
        const restored = harness.ready()
        assert.ok(await marked("n"))
        patchDatabase("set", (real) => async (timer) => {
            await new Promise((resolve) => setTimeout(resolve, 300))
            return real(timer)
        })
        await Promise.all([run(harness, "$setInterval[new;1h;n]"), restored])

        assert.deepEqual(marks, ["n"])
        assert.equal((await Database.get(TimerKind.interval, "n"))?.code, "new")
        assert.ok(harness.client.intervals.has("n"))
    })

    it("does not schedule a deleted timer after a replay if storage fails next", async (t) => {
        await saveOverdueInterval()
        const onRestore = () => patchDatabase("get", () => async () => null)
        harness.ext.emitter.once(TimerEvent.timerRestore, onRestore)
        t.mock.method(Database, "saveDeadline", async () => {
            throw new Error("Connection lost.")
        })
        await harness.ready()

        assert.deepEqual(marks, [])
        assert.equal(harness.ext.timersManager.isLive(TimerKind.interval, "n"), false)
    })

    it("replays missed runs if the check of the record fails", async () => {
        await saveOverdueInterval()
        const onRestore = () =>
            patchDatabase("get", () => async () => {
                throw new Error("Connection lost.")
            })
        harness.ext.emitter.once(TimerEvent.timerRestore, onRestore)
        await harness.ready()

        assert.deepEqual(marks, ["n", "n", "n"])
        assert.ok(harness.client.intervals.has("n"))
    })

    for (const kind of [TimerKind.interval, TimerKind.timeout] as const) {
        it(`does not run a stored ${kind} after another manager deletes its record`, async () => {
            await arm(kind, 50)
            await Database.wipe()

            assert.ok(await waitFor(() => !harness.ext.timersManager.isLive(kind, "n")), "the timer is still active")
            assert.deepEqual(marks, [])
            assert.deepEqual(await Database.getAll(), [])
        })

        it(`does not run a stored ${kind} after another manager replaces it`, async () => {
            await arm(kind, 50)
            await Database.set(new Timer({ kind, name: "n", code: "new", duration: 60_000 }))

            assert.ok(await waitFor(() => !harness.ext.timersManager.isLive(kind, "n")), "the timer is still active")
            assert.deepEqual(marks, [])
            assert.equal((await Database.get(kind, "n"))?.code, "new")
        })

        it(`runs a stored ${kind} if the check of its record fails`, async (t) => {
            await arm(kind, 50)
            t.mock.method(Database, kind === TimerKind.timeout ? "get" : "saveDeadline", async () => {
                throw new Error("Connection lost.")
            })
            assert.ok(await waitFor(() => marks.includes("n")))
        })
    }

    it("checks the record again once a failed change is repeated", async () => {
        await arm(TimerKind.timeout, 60_000)
        const manager = harness.ext.timersManager
        patchDatabase("set", () => async () => {
            patchDatabase("get", () => async () => {
                throw new Error("Connection lost.")
            })
            throw new Error("Connection lost.")
        })
        assert.equal(await manager.extend(TimerKind.timeout, "n", 1000), false)
        restoreDatabase()

        assert.ok(await manager.reschedule(TimerKind.timeout, "n", 200))
        await Database.wipe()
        assert.ok(await waitFor(() => !manager.isLive(TimerKind.timeout, "n")), "the timer is still active")
        assert.deepEqual(marks, [])
    })

    it("starts a timer if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        const restoreTimeout = loseTurnReply()
        try {
            await arm(TimerKind.interval, 60_000)
        } finally {
            restoreTimeout()
        }
        assert.ok(harness.client.intervals.has("n"))
        assert.ok(await Database.get(TimerKind.interval, "n"))
    })

    it("reports a completed control if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        const manager = harness.ext.timersManager
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        const restoreTimeout = loseTurnReply()
        try {
            assert.ok(await manager.resume(TimerKind.interval, "n"))
        } finally {
            restoreTimeout()
        }
        assert.ok(harness.client.intervals.has("n"))
    })

    it("restores a timer once if the coordinator's reply is lost", { timeout: 5000 }, async () => {
        await saveTimeout("n", 60_000)
        const events: unknown[] = []
        const onRestore = () => void events.push("restore")
        const onReady = ({ event }: { event?: unknown }) => void events.push(event)
        harness.ext.emitter.on(TimerEvent.timerRestore, onRestore)
        harness.ext.emitter.on(TimerEvent.timersReady, onReady)
        const restoreTimeout = loseTurnReply()
        try {
            await harness.ready()
        } finally {
            restoreTimeout()
            harness.ext.emitter.off(TimerEvent.timerRestore, onRestore)
            harness.ext.emitter.off(TimerEvent.timersReady, onReady)
        }
        assert.deepEqual(events, ["restore", { restored: 1, dropped: 0 }])
    })

    it("does not resume a timer while another shard wipes storage", { timeout: 5000 }, async (t) => {
        await arm(TimerKind.interval, 60_000)
        const manager = harness.ext.timersManager
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        const wipe = Database.wipe.bind(Database)
        let resumed!: Promise<boolean>
        t.mock.method(Database, "wipe", async () => {
            resumed = manager.resume(TimerKind.interval, "n")
            await settle(resumed)
            await wipe()
        })
        await sibling.ext.timersManager.wipe()
        assert.equal(await resumed, false)
        assert.equal(harness.client.intervals.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })

    it("does not resume a timer if a wipe starts during the shard lookup", { timeout: 5000 }, async (t) => {
        await arm(TimerKind.interval, 60_000)
        const manager = harness.ext.timersManager
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        const gate = holdLookup(harness, 2)
        const resumed = manager.resume(TimerKind.interval, "n")
        await gate.entered
        const wipe = Database.wipe.bind(Database)
        t.mock.method(Database, "wipe", async () => {
            gate.resume()
            await resumed
            await wipe()
        })
        await sibling.ext.timersManager.wipe()
        assert.equal(await resumed, false)
        assert.equal(harness.client.intervals.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })

    it("resumes a timer of its guild while the coordinator has no process", async () => {
        await arm(TimerKind.interval, 60_000)
        const manager = harness.ext.timersManager
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shard 0 has no active process or worker.")
        }
        assert.ok(await manager.resume(TimerKind.interval, "n"))
        assert.ok(harness.client.intervals.has("n"))
    })

    it("executes a stored timer whose code starts the timer again", { timeout: 5000 }, async () => {
        const manager = harness.ext.timersManager
        const code = "$setInterval[$testMark[n];1h;n]"
        const timer = new Timer({ kind: TimerKind.interval, name: "n", code, duration: 60_000, guildID })
        await manager.start(timer, async () => undefined)
        assert.ok(await manager.pause(TimerKind.interval, "n"))
        assert.ok(await manager.execute(TimerKind.interval, "n"))
        assert.ok(harness.client.intervals.has("n"))
    })

    it("runs the replacement callback on the shard that supplied it", async () => {
        await arm(TimerKind.timeout, 60000)
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "$testMark[stored]", duration: 100 })
        await sibling.ext.timersManager.start(timer, async () => void marks.push("callback"))
        assert.ok(await waitFor(() => marks.length > 0))
        assert.deepEqual(marks, ["callback"])
        assert.equal(harness.client.timeouts.has("n"), false)
    })

    it("releases the queue after a timeout and ignores the late reply", { timeout: 5000 }, async () => {
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const original = coordinator["requestTimeout"]
        const gate = holdRequest(sibling, (key) => key?.name === "n")
        coordinator["requestTimeout"] = 50
        const start = (code: string) =>
            manager.start(
                new Timer({ kind: TimerKind.timeout, name: "n", code, duration: 60000 }),
                async () => undefined
            )
        try {
            await assert.rejects(start("old"), /timed out/)
            assert.equal(coordinator["starts"].size, 0)
            assert.equal(coordinator["pendingStarts"].size, 0)
            sibling.client.shard.broadcastEval = broadcastEval
            coordinator["requestTimeout"] = original
            await start("new")
        } finally {
            gate.resume()
            coordinator["requestTimeout"] = original
        }
        await new Promise<void>((resolve) => setImmediate(resolve))
        assert.equal((await Database.get(TimerKind.timeout, "n"))?.code, "new")
    })

    it("ignores an expired replacement delivered after the caller times out", { timeout: 5000 }, async () => {
        await arm(TimerKind.interval, 60_000)
        const manager = sibling.ext.timersManager
        const coordinator = manager["coordinator"]
        const gate = holdRequest(sibling, (data) => data?.request?.action === "replace")
        const original = coordinator["requestTimeout"]
        coordinator["requestTimeout"] = 100
        try {
            const start = manager.start(
                new Timer({ kind: TimerKind.interval, name: "n", code: "expired", duration: 120_000 }),
                async () => undefined
            )
            await gate.entered
            await assert.rejects(start, /timed out/)
        } finally {
            coordinator["requestTimeout"] = original
            gate.resume()
        }
        await new Promise<void>((resolve) => setImmediate(resolve))
        assert.equal((await Database.get(TimerKind.interval, "n"))?.duration, 60000)
        assert.ok(harness.client.intervals.has("n"))
    })

    it("does not start locally when coordination fails and allows a retry", async () => {
        harness.client.shard.broadcastEval = async () => {
            throw new Error("coordinator unavailable")
        }
        await assert.rejects(arm(TimerKind.interval, 60_000), /coordinator unavailable/)
        assert.deepEqual(await Database.getAll(), [])
        assert.equal(harness.client.intervals.size, 0)
        harness.client.shard.broadcastEval = broadcastEval
        await arm(TimerKind.interval, 60_000)
        assert.ok(harness.client.intervals.has("n"))
    })

    it("routes individual controls to the process holding the interval", async () => {
        sibling.client.shard.broadcastEval = broadcastEval
        await arm(TimerKind.interval, 60_000)
        for (const code of [
            "$timerRunning[interval;n]",
            "$pauseTimer[interval;n]",
            "$resumeTimer[interval;n]",
            "$extendTimer[interval;n;1m]",
            "$rescheduleTimer[interval;n;2m]",
            "$clearTimer[interval;n]",
        ]) {
            assert.equal(await run(sibling, code), "true", code)
            assert.equal(sibling.client.intervals.has("n"), false)
        }
        assert.equal(harness.client.intervals.has("n"), false)
        assert.equal(await Database.get(TimerKind.interval, "n"), null)
    })

    it("replaces a remote interval without leaving two handles", async () => {
        sibling.client.shard.broadcastEval = broadcastEval
        await arm(TimerKind.interval, 60_000)
        await Database.delete(TimerKind.interval, "n")
        await run(sibling, "$setInterval[$testMark[replacement];2h;n]")
        assert.equal(harness.client.intervals.has("n"), true)
        assert.equal(sibling.client.intervals.has("n"), false)
        assert.equal((await Database.get(TimerKind.interval, "n"))?.duration, 7_200_000)
        assert.equal(await run(sibling, "$executeTimer[interval;n]"), "true")
        assert.deepEqual(marks, ["replacement"])
        assert.equal(String(await run(sibling, "$clearTimers[name;n]")), "1")
        assert.equal(harness.client.intervals.has("n"), false)
    })

    it("leaves a remote timer alone when routing fails", async () => {
        await arm(TimerKind.interval, 60_000)
        sibling.client.shard.broadcastEval = async () => {
            throw new Error("unavailable")
        }
        assert.equal(await run(sibling, "$clearTimer[interval;n]"), "false")
        assert.ok(await Database.get(TimerKind.interval, "n"))
        assert.ok(harness.client.intervals.has("n"))
    })

    it("delays new starts on other shards until storage is wiped", { timeout: 10000 }, async (t) => {
        const wipe = Database.wipe.bind(Database)
        let pending!: Promise<Timer>
        t.mock.method(Database, "wipe", async () => {
            pending = arm(TimerKind.interval, 60_000)
            await new Promise<void>((resolve) => setImmediate(resolve))
            assert.equal(harness.client.intervals.has("n"), false)
            await wipe()
        })
        await sibling.ext.timersManager.wipe()
        await pending
        assert.ok(harness.client.intervals.has("n"))
        assert.ok(await Database.get(TimerKind.interval, "n"))
    })

    it("delays new starts on the lowest shard while another shard wipes storage", { timeout: 10000 }, async (t) => {
        sibling.client.shard.ids = [2]
        const wipe = Database.wipe.bind(Database)
        const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "queued", duration: 60000 })
        let pending!: Promise<Timer>
        t.mock.method(Database, "wipe", async () => {
            pending = sibling.ext.timersManager.start(timer, async () => undefined)
            await new Promise((resolve) => setTimeout(resolve, 100))
            assert.equal(sibling.client.intervals.has("n"), false)
            await wipe()
        })
        await harness.ext.timersManager.wipe()
        await pending
        assert.ok(sibling.client.intervals.has("n"))
        assert.ok(await Database.get(TimerKind.interval, "n"))
    })

    it("starts a timer queued behind a wipe that failed on shard zero", { timeout: 10000 }, async (t) => {
        const zero = [harness, sibling].find(({ client }) => client.shard.ids.includes(0)) ?? harness
        zero.client.shard.ids = [0]
        const other = zero === harness ? sibling : harness
        t.mock.method(Database, "wipe", async () => {
            await new Promise((resolve) => setTimeout(resolve, 100))
            throw new Error("table locked")
        })
        const wipe = assert.rejects(zero.ext.timersManager.wipe(), /table locked/)
        const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "queued", duration: 60000 })
        await other.ext.timersManager.start(timer, async () => undefined)
        await wipe
        assert.ok(other.client.intervals.has("n"))
        other.ext.timersManager.standDown()
    })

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
        await arm(TimerKind.timeout, 60_000)
        harness.client.shard.broadcastEval = async () => {
            throw new Error("Shards are still being spawned.")
        }

        assert.equal(`${await run(harness, "$wipeTimers")}`, "1")
        assert.equal(harness.client.timeouts.has("n"), false)
        assert.deepEqual(await Database.getAll(), [])
    })
})
