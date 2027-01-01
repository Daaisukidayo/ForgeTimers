import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, it, type TestContext } from "node:test"
import { Logger } from "../structures/@internal/Logger"
import { TimerEvent, type ITimerEventPayload } from "../types"
import {
    Database,
    marks,
    patchDatabase,
    restoreDatabase,
    persist,
    run,
    TestHarness,
    Timer,
    GapKind,
    TimerKind,
    useHarness,
    waitFor,
} from "./support/harness"

let harness: TestHarness

useHarness((booted) => (harness = booted))

/** Simulates a lost connection by making a storage operation fail after startup. */
function breaks(...calls: Parameters<typeof patchDatabase>[0][]) {
    for (const call of calls) {
        patchDatabase(call, () => async () => {
            throw new Error(`the database went away (${call})`)
        })
    }
}

/** Simulates a connection lost right after a write, so the record is saved but the write reports an error. */
function losesReplies() {
    patchDatabase("set", (real) => async (row) => {
        await real(row)
        throw new Error("the reply was lost")
    })
}

const timer = (name: string, kind: GapKind = TimerKind.timeout, duration = 50) =>
    new Timer({ name, kind, code: `$testMark[${name}]`, duration, channelID: "chan-1" })

/** Simulates a connection reset during the first deletion, before or after the record is deleted. */
function resetsFirstDeletion(t: TestContext, afterDeleting = false) {
    const store = Database["activeStore"]
    const real = store.delete.bind(store)
    let failures = 1
    t.mock.method(store, "delete", async (...args: Parameters<typeof real>) => {
        const fails = failures-- > 0
        if (fails && !afterDeleting) throw new Error("the connection was reset")
        const result = await real(...args)
        if (fails) throw new Error("the connection was reset")
        return result
    })
}

/** Returns the data of each timer that `timerCancel` reports during the task. */
async function canceledData(task: () => Promise<unknown>) {
    const canceled: unknown[] = []
    const onCancel = ({ timer }: { timer?: Timer }) => void canceled.push(timer?.data)
    harness.ext.emitter.on(TimerEvent.timerCancel, onCancel)
    try {
        await task()
    } finally {
        harness.ext.emitter.off(TimerEvent.timerCancel, onCancel)
    }
    return canceled
}

describe("a database that never opened", () => {
    it("runs timers without writing a tick or a spent timeout down", async () => {
        const writes: string[] = []
        patchDatabase("set", () => async (t) => void writes.push(`set:${t.name}`))
        patchDatabase("delete", () => async (_kind, name) => (writes.push(`delete:${name}`), { affected: 0 }))

        const ready = harness.ext.ready
        harness.ext.ready = Promise.resolve(false)

        try {
            await run(harness, "$setInterval[$testMark[tick];50;beat]$setTimeout[$testMark[once];50;once]")

            assert.ok(await waitFor(() => marks.filter((m) => m === "tick").length >= 2), "the interval stopped")
            assert.ok(await waitFor(() => marks.includes("once")), "the timeout never ran")
            assert.deepEqual(writes, [], "it wrote to a storage that is not open")
        } finally {
            harness.ext.ready = ready
        }
    })

    it("reports the data of a canceled timer", async () => {
        const ready = harness.ext.ready
        harness.ext.ready = Promise.resolve(false)

        try {
            const canceled = await canceledData(async () => {
                await run(harness, "$setTimeout[x;1h;a;;;payload]")
                assert.equal(await run(harness, "$clearTimer[timeout;a]"), "true")
                assert.equal(await run(harness, "$clearTimer[timeout;a]"), "false")
            })
            assert.deepEqual(canceled, ["payload"])
        } finally {
            harness.ext.ready = ready
        }
    })

    it("cancels a timer requested right before the cancel", async () => {
        const manager = harness.ext.timersManager
        const ready = harness.ext.ready
        harness.ext.ready = Promise.resolve(false)

        try {
            const requested = timer("a", TimerKind.timeout, 60_000)
            requested.data = "payload"
            const canceled = await canceledData(async () => {
                const started = manager.start(requested, async () => undefined)
                assert.deepEqual(await manager.stop(TimerKind.timeout, "a"), { cleared: true, forgotten: false })
                await started
            })
            assert.equal(manager.isLive(TimerKind.timeout, "a"), false)
            assert.deepEqual(canceled, ["payload"])

            await manager.start(timer("a", TimerKind.timeout, 60_000), async () => undefined)
            assert.deepEqual(await manager.stop(TimerKind.timeout, "a"), { cleared: true, forgotten: false })
        } finally {
            harness.ext.ready = ready
        }
    })
})

it("deletes a finished timeout if the first attempt fails, so that it does not run again", async (t) => {
    const log = t.mock.method(Logger, "error", () => undefined)
    resetsFirstDeletion(t)
    await run(harness, "$setTimeout[$testMark[once];20;a]")

    assert.ok(await waitFor(() => marks.includes("once")))
    assert.ok(await waitFor(async () => !(await Database.get(TimerKind.timeout, "a")), 1000), "the record is left")
    assert.deepEqual(marks, ["once"])
    assert.match(String(log.mock.calls[0]?.arguments[0]), /connection was reset/)
})

it("deletes the record of a canceled timer if the first attempt fails", async (t) => {
    t.mock.method(Logger, "error", () => undefined)
    await run(harness, "$setTimeout[x;1h;a]")
    resetsFirstDeletion(t)

    assert.equal(await run(harness, "$clearTimer[timeout;a]"), "true")
    assert.equal(await Database.get(TimerKind.timeout, "a"), null)
})

it("deletes the record if the pool still returns the closed connection right after the failure", async (t) => {
    t.mock.method(Logger, "error", () => undefined)
    await run(harness, "$setTimeout[x;1h;a]")
    const store = Database["activeStore"]
    const real = store.delete.bind(store)
    let closed: Promise<void> | undefined
    let dropped = false
    t.mock.method(store, "delete", async (...args: Parameters<typeof real>) => {
        closed ??= new Promise((resolve) => setTimeout(resolve, 10)).then(() => void (dropped = true))
        if (!dropped) throw new Error("the server closed the connection")
        return real(...args)
    })

    assert.equal(await run(harness, "$clearTimer[timeout;a]"), "true")
    await closed
    assert.equal(await Database.get(TimerKind.timeout, "a"), null)
})

it("reports the data of a canceled timer if its record cannot be read", async (t) => {
    t.mock.method(Logger, "error", () => undefined)
    await run(harness, "$setTimeout[x;1h;a;;;payload]")
    breaks("get")

    const canceled = await canceledData(() => run(harness, "$clearTimer[timeout;a]"))
    assert.deepEqual(canceled, ["payload"])
})

it("reports a dropped timer if the reply to its deletion is lost", async (t) => {
    t.mock.method(Logger, "error", () => undefined)
    const expired = timer("a")
    expired.config = { maxOverdue: 10 }
    await persist(expired, Date.now() - 1000)
    resetsFirstDeletion(t, true)
    const reported: unknown[] = []
    const onDrop = ({ timer }: { timer?: Timer }) => void reported.push(timer?.name)
    const onReady = ({ event }: { event?: unknown }) => void reported.push(event)
    harness.ext.emitter.on(TimerEvent.timerDrop, onDrop).on(TimerEvent.timersReady, onReady)
    try {
        await harness.ready()
    } finally {
        harness.ext.emitter.off(TimerEvent.timerDrop, onDrop).off(TimerEvent.timersReady, onReady)
    }

    assert.deepEqual(reported, ["a", { restored: 0, dropped: 1 }])
})

it("does not repeat a deletion after SQLite has waited for a lock", async (t) => {
    t.mock.method(Logger, "error", () => undefined)
    let attempts = 0
    t.mock.method(Database["activeStore"], "delete", async () => {
        attempts++
        throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" })
    })
    await run(harness, "$setTimeout[$testMark[once];20;a]")

    assert.ok(await waitFor(() => attempts > 0 && !harness.client.timeouts.has("a")))
    await harness.client.timers.scheduler.waitForPendingWrites(TimerKind.timeout, "a")
    assert.equal(attempts, 1)
})

it("keeps the previous schedule when a replacement fails", async () => {
    await run(harness, "$setTimeout[old;1h;a]")
    const original = harness.client.timeouts.get("a")
    breaks("set")
    await assert.rejects(harness.ext.timersManager.start(timer("a"), async () => undefined))
    assert.equal(harness.client.timeouts.get("a"), original)
    assert.equal((await Database.get(TimerKind.timeout, "a"))?.code, "old")
})

it("keeps the previous record when a replacement is saved but reports an error", async () => {
    await run(harness, "$setTimeout[old;1h;a]")
    const original = harness.client.timeouts.get("a")
    losesReplies()
    await assert.rejects(
        harness.ext.timersManager.start(timer("a"), async () => undefined),
        /reply was lost/
    )
    assert.equal(harness.client.timeouts.get("a"), original)
    assert.equal((await Database.get(TimerKind.timeout, "a"))?.code, "old")
})

for (const paused of [false, true]) {
    it(`starts a timer that is saved but reports an error${paused ? ", replacing a paused one" : ""}`, async () => {
        if (paused) {
            const previous = timer("a")
            previous.pausedAt = Date.now()
            await persist(previous)
        }
        losesReplies()
        await run(harness, "$setTimeout[new;1h;a]")
        restoreDatabase()

        assert.ok(harness.client.timeouts.has("a"))
        assert.equal((await Database.get(TimerKind.timeout, "a"))?.code, "new")
    })
}

it("leaves a paused timer alone if its replacement cannot be saved", async () => {
    const previous = timer("a")
    previous.pausedAt = Date.now()
    await persist(previous)
    breaks("set")
    await assert.rejects(harness.ext.timersManager.start(timer("a"), async () => undefined))
    assert.equal(harness.client.timeouts.has("a"), false)
    assert.ok((await Database.get(TimerKind.timeout, "a"))?.isPaused())
})

it("controls a timer that ran in memory before it was saved", async () => {
    const manager = harness.ext.timersManager
    const reused = timer("a", TimerKind.timeout, 60_000)
    breaks("set", "get")
    await manager.start(reused, async () => undefined)
    manager.clear(TimerKind.timeout, "a")
    restoreDatabase()
    losesReplies()
    await manager.start(reused, async () => undefined)
    restoreDatabase()
    assert.equal(await run(harness, "$pauseTimer[timeout;a]"), "true")
})

for (const [control, duration, live] of [
    ["$pauseTimer[interval;a]", 3_600_000, false],
    ["$rescheduleTimer[interval;a;2h]", 7_200_000, true],
] as const) {
    it(`applies ${control} if the change is saved but reports an error`, async () => {
        await run(harness, "$setInterval[x;1h;a]")
        losesReplies()

        assert.equal(await run(harness, control), "true")
        const stored = await Database.get(TimerKind.interval, "a")
        assert.equal(stored?.duration, duration)
        assert.equal(stored?.isPaused(), !live)
        assert.equal(harness.client.intervals.has("a"), live)
    })

    it(`refuses ${control} if the change cannot be saved`, async () => {
        await run(harness, "$setInterval[x;1h;a]")
        const original = harness.client.intervals.get("a")
        breaks("set")

        assert.equal(await run(harness, control), "false")
        assert.equal(harness.client.intervals.get("a"), original)
    })
}

it("reports neither a drop nor a cancellation when a paused row survives", async () => {
    const row = timer("a")
    row.pausedAt = Date.now()
    row.config = { persist: false }
    await persist(row)
    const events: string[] = []
    const cancel = () => {
        events.push("cancel")
    }
    const drop = () => {
        events.push("drop")
    }
    const { emitter } = harness.ext
    emitter.on("timerCancel", cancel)
    emitter.on("timerDrop", drop)
    try {
        breaks("delete")
        await harness.ready()
        assert.equal(await run(harness, "$clearTimer[timeout;a]"), "false")
        assert.deepEqual(events, [])
    } finally {
        emitter.off("timerCancel", cancel)
        emitter.off("timerDrop", drop)
    }
})

describe("a database that fails for a sharded bot", () => {
    beforeEach(() => (harness.client.shard = { ids: [0], count: 2 }))
    afterEach(() => (harness.client.shard = null))

    const start = (timer: Timer, whileRunning?: () => Promise<unknown>) =>
        harness.ext.timersManager["scheduler"].saveAndScheduleTimer(timer, async () => {
            await whileRunning?.()
            return { ran: !!marks.push(timer.name) }
        })

    it("runs a timeout it could not write down", async () => {
        breaks("set")
        await start(timer("n"))
        assert.ok(await waitFor(() => marks.includes("n")), "the timer never ran")
    })

    it("saves an interval it could not write down at a later tick", async () => {
        breaks("set")
        await start(timer("n", TimerKind.interval))
        assert.ok(await waitFor(() => marks.length >= 2), "the interval stopped")
        restoreDatabase()
        assert.ok(
            await waitFor(async () => !!(await Database.get(TimerKind.interval, "n"))),
            "no tick saved the record"
        )
    })

    it("restores the record of an interval if its failed replacement could not be undone", async (t) => {
        const first = timer("n", TimerKind.interval)
        const second = timer("n", TimerKind.interval, 60_000)
        second.timestamp = first.timestamp + 1
        await start(first)
        losesReplies()
        const undo = t.mock.method(Database, "rollbackStart", async () => {
            throw new Error("the database went away (rollbackStart)")
        })
        await assert.rejects(start(second))
        undo.mock.restore()
        restoreDatabase()

        const saved = async () => (await Database.get(TimerKind.interval, "n"))?.timestamp === first.timestamp
        assert.ok(await waitFor(saved), "the record of the failed start stayed")
        assert.ok(harness.client.intervals.has("n"), "the interval stopped")
    })

    it("restores the record of an interval if a pause was saved but reported a failure", async () => {
        const manager = harness.ext.timersManager
        await start(timer("n", TimerKind.interval))
        patchDatabase("set", (real) => async (row) => {
            await real(row)
            breaks("get")
            throw new Error("the reply was lost")
        })
        assert.equal(await manager["pauseTimer"](TimerKind.interval, "n"), false)
        restoreDatabase()
        assert.equal((await Database.get(TimerKind.interval, "n"))?.isPaused(), true)

        const active = async () => (await Database.get(TimerKind.interval, "n"))?.isPaused() === false
        assert.ok(await waitFor(active), "the record stayed paused")
    })

    for (const outcome of ["can", "cannot"]) {
        it(`keeps a record that another manager saves while a timeout runs if it ${outcome} be read`, async () => {
            const manager = harness.ext.timersManager
            const replacement = timer("n", TimerKind.timeout, 60_000)
            replacement.timestamp += 1000
            await start(timer("n"), async () => {
                await Database.set(replacement)
                if (outcome === "cannot") breaks("get")
            })
            assert.ok(await waitFor(() => marks.includes("n") && !manager.isLive(TimerKind.timeout, "n")))
            await manager["scheduler"].waitForPendingWrites(TimerKind.timeout, "n")
            restoreDatabase()
            assert.equal((await Database.get(TimerKind.timeout, "n"))?.timestamp, replacement.timestamp)
        })
    }

    it("runs a timeout if its record is not read in time", async () => {
        const scheduler = harness.ext.timersManager["scheduler"]
        const { readTimeout } = scheduler as unknown as { readTimeout: number }
        Object.assign(scheduler, { readTimeout: 50 })
        let reply!: (record: null) => void
        const pending = new Promise<null>((resolve) => (reply = resolve))
        try {
            await start(timer("n"))
            patchDatabase("get", () => () => pending)
            assert.ok(await waitFor(() => marks.includes("n")), "the timer never ran")
        } finally {
            reply(null)
            Object.assign(scheduler, { readTimeout })
        }
    })
})

describe("a database that fails after startup", () => {
    it("keeps running a timer it could not write down", async () => {
        breaks("set")

        assert.equal(await run(harness, "$setTimeout[$testMark[unsaved];50;n]"), "")
        assert.ok(harness.client.timeouts.has("n"), "a failed write must not cost the live timer")
        assert.ok(await waitFor(() => marks.includes("unsaved")), "the timer never ran")
    })

    for (const [outcome, fail] of [
        ["fails", () => breaks("set")],
        ["and the next read fail", () => breaks("set", "get")],
        ["loses its reply", losesReplies],
    ] as const) {
        it(`runs a timeout that starts itself again if the write ${outcome}`, async () => {
            await run(harness, "$setTimeout[$setTimeout[$testMark[again];50;n];50;n]")
            fail()

            assert.ok(await waitFor(() => marks.includes("again")), "the timeout did not start again")
            restoreDatabase()
            assert.ok(
                await waitFor(async () => !(await Database.get(TimerKind.timeout, "n"))),
                "a spent timeout stayed in storage"
            )
        })
    }

    it("deletes a finished timeout whose write lost its reply and could not be checked", async () => {
        losesReplies()
        breaks("get")
        await run(harness, "$setTimeout[$testMark[ran];50;n]")
        restoreDatabase()

        assert.ok(await waitFor(() => marks.includes("ran")), "the timeout never ran")
        assert.ok(
            await waitFor(async () => !(await Database.get(TimerKind.timeout, "n"))),
            "a spent timeout stayed in storage"
        )
    })

    const unsaved = () => breaks("set", "get")
    const unconfirmed = () => {
        losesReplies()
        breaks("get")
    }
    for (const [title, first, second] of [
        ["saved but unconfirmed, then not saved", unconfirmed, () => breaks("set")],
        ["saved but unconfirmed, then neither saved nor read", unconfirmed, unsaved],
        ["neither saved nor read, then saved but unconfirmed", unsaved, unconfirmed],
    ] as const) {
        it(`deletes the record of a timeout that starts itself again: ${title}`, async () => {
            first()
            await run(harness, "$setTimeout[$setTimeout[$testMark[again];50;n]$testMark[first];50;n]")
            restoreDatabase()
            second()
            assert.ok(await waitFor(() => marks.includes("first")), "the timeout never ran")
            restoreDatabase()

            assert.ok(await waitFor(() => marks.includes("again")), "the timeout did not start again")
            assert.ok(
                await waitFor(async () => !(await Database.get(TimerKind.timeout, "n"))),
                "a spent timeout stayed in storage"
            )
        })
    }

    it("deletes the record of a timeout that was created before the one it replaces", async () => {
        const manager = harness.ext.timersManager
        const second = timer("n")
        const first = timer("n", TimerKind.timeout, 60)
        unsaved()
        await manager.start(first, async () => {
            unconfirmed()
            await manager.start(second, async () => void marks.push("again"))
            restoreDatabase()
        })
        restoreDatabase()

        assert.ok(await waitFor(() => marks.includes("again")), "the timeout did not start again")
        assert.ok(
            await waitFor(async () => !(await Database.get(TimerKind.timeout, "n"))),
            "a spent timeout stayed in storage"
        )
    })

    it("keeps an unread record that was created after the timeout in memory", async () => {
        const manager = harness.ext.timersManager
        const paused = timer("n")
        paused.timestamp += 1000
        paused.pausedAt = Date.now()
        await persist(paused)
        unsaved()
        await run(harness, "$setTimeout[$testMark[ran];50;n]")
        restoreDatabase()

        assert.ok(await waitFor(() => marks.includes("ran") && !manager.isLive(TimerKind.timeout, "n")))
        assert.ok(await manager.exists(TimerKind.timeout, "n"), "the record of another timer was deleted")
    })

    for (const moment of ["starts", "is cancelled"]) {
        it(`does not run the code of another timer while a timer in memory ${moment}`, async () => {
            const manager = harness.ext.timersManager
            const paused = timer("n")
            paused.pausedAt = Date.now()
            await persist(paused)
            breaks("set")
            let reads = 0
            patchDatabase("get", (read) => async (...args) => {
                if (!reads++) throw new Error("the database went away (get)")
                return read(...args)
            })
            const started = manager.start(timer("n", TimerKind.timeout, 60_000), async () => undefined)
            if (moment === "is cancelled") await started

            const executed = manager.execute(TimerKind.timeout, "n")
            if (moment === "is cancelled") await manager.stop(TimerKind.timeout, "n")
            assert.equal(await executed, false)
            assert.deepEqual(marks, [])
        })
    }

    it("does not pause the old record of a timeout that started itself again", async () => {
        await run(harness, "$setTimeout[$setTimeout[$testMark[again];1h;n]$testMark[first];50;n]")
        breaks("set")
        assert.ok(await waitFor(() => marks.includes("first")), "the timeout never ran")
        restoreDatabase()

        assert.equal(await run(harness, "$pauseTimer[timeout;n]"), "false")
        assert.ok(harness.client.timeouts.has("n"), "the new timeout was cancelled")
    })

    it("keeps an unread record when a timeout in memory starts itself again", async () => {
        const manager = harness.ext.timersManager
        const paused = timer("n")
        paused.pausedAt = Date.now()
        await persist(paused)
        breaks("set", "get")
        await run(harness, "$setTimeout[$setTimeout[$testMark[again];50;n];50;n]")
        restoreDatabase()
        breaks("set")

        assert.ok(await waitFor(() => marks.includes("again") && !manager.isLive(TimerKind.timeout, "n")))
        assert.ok(await manager.exists(TimerKind.timeout, "n"), "the record of another timer was deleted")
    })

    it("keeps an unread record while an interval in memory ticks", async () => {
        const paused = timer("n", TimerKind.interval)
        paused.pausedAt = Date.now()
        await persist(paused)
        breaks("set", "get")
        await run(harness, "$setInterval[$testMark[tick];50;n]")
        restoreDatabase()

        assert.ok(await waitFor(() => marks.filter((m) => m === "tick").length >= 2), "the interval stopped")
        assert.ok((await Database.get(TimerKind.interval, "n"))?.isPaused(), "a tick replaced another timer")
    })

    it("keeps ticking an interval it could not write down", async () => {
        breaks("set")

        assert.equal(await run(harness, "$setInterval[$testMark[tick];50;n]"), "")
        assert.ok(await waitFor(() => marks.filter((m) => m === "tick").length >= 2), "the interval stopped")
    })

    it("still fires a timeout whose row it cannot delete afterwards", async () => {
        await harness.ext.timersManager.start(timer("n"), async () => void marks.push("fired"))
        breaks("delete")

        assert.ok(await waitFor(() => marks.includes("fired")), "the timer never ran")
        assert.equal(harness.client.timeouts.has("n"), false, "the live handle outlived the run")
    })

    it("cancels a timer it cannot forget, and says the row is still there", async () => {
        await harness.ext.timersManager.start(timer("n", TimerKind.timeout, 60_000), async () => void 0)
        breaks("delete")

        assert.deepEqual(
            await harness.ext.timersManager.stop(TimerKind.timeout, "n"),
            { cleared: true, forgotten: false },
            "a failed delete must not be reported as a forgotten timer"
        )
        assert.equal(harness.client.timeouts.has("n"), false, "the live timer was left armed")
    })

    it("reports a clear as done when only the live timer could be cancelled", async () => {
        await run(harness, "$setTimeout[$testMark[cleared];60000;n]")
        breaks("delete")

        assert.equal(await run(harness, "$clearTimeout[n]"), "true")
        assert.equal(harness.client.timeouts.has("n"), false)
    })

    it("cancels every live timer even when the table cannot be emptied", async () => {
        await run(harness, "$setTimeout[$testMark[a];60000;a]")
        await run(harness, "$setInterval[$testMark[b];60000;b]")
        breaks("wipe")

        await run(harness, "$wipeTimers$testMark[success]")
        assert.deepEqual(marks, [])
        assert.equal((await Database.getAll()).length, 2)
        await assert.rejects(harness.ext.timersManager.wipe(), /database went away/)
        assert.equal(harness.client.timeouts.size, 0)
        assert.equal(harness.client.intervals.size, 0)
    })
})

describe("a database that cannot be read at startup", () => {
    let reasons: unknown[]
    const onFail = ({ event }: ITimerEventPayload) => void reasons.push(event?.failReason)

    beforeEach(() => {
        reasons = []
        harness.ext.emitter.on("databaseFail", onFail)
    })
    afterEach(() => void harness.ext.emitter.off("databaseFail", onFail))

    /** Makes the first reads fail and starts up without waiting for the delays between them. Counts the reads. */
    async function startWithFailures(t: TestContext, failures: number, onFailure?: () => void) {
        let reads = 0
        patchDatabase("getAll", (read) => async () => {
            if (reads++ >= failures) return read()
            onFailure?.()
            throw new Error("the database went away")
        })

        t.mock.timers.enable({ apis: ["setTimeout"] })
        let started = false
        void harness.ready().then(() => (started = true))
        for (let i = 0; i < 100 && !started; i++) {
            await new Promise((resolve) => setImmediate(resolve))
            t.mock.timers.runAll()
        }
        t.mock.timers.reset()

        assert.ok(started, "startup never finished")
        return reads
    }

    it("restores its timers as soon as a read succeeds", async (t) => {
        await persist(timer("n"), Date.now() - 1000)

        assert.equal(await startWithFailures(t, 2), 3)
        assert.deepEqual(marks, ["n"])
        assert.deepEqual(reasons, [])
    })

    it("restores nothing and reports the failure if no read succeeds", async (t) => {
        await persist(timer("n"), Date.now() - 1000)

        await startWithFailures(t, Infinity)
        assert.deepEqual(marks, [], "a timer was restored out of a read that failed")
        assert.equal(harness.client.timeouts.size, 0)
        assert.ok(await Database.get(TimerKind.timeout, "n"), "the record was dropped over a failed read")

        assert.equal(reasons.length, 1)
        assert.match(String(reasons[0]), /the database went away/)
    })

    it("is not read again after a shutdown", async (t) => {
        assert.equal(await startWithFailures(t, Infinity, () => harness.ext.timersManager.standDown()), 1)
        assert.deepEqual(reasons, [])
    })
})

it("runs a new timer in memory when both reads and writes fail", async () => {
    breaks("set", "get")
    assert.equal(await run(harness, "$setTimeout[$testMark[offline];30;offline]"), "")
    assert.ok(await waitFor(() => marks.includes("offline")))
})

it("keeps a live schedule when a replacement cannot read or write", async () => {
    await run(harness, "$setInterval[old;1h;active]")
    const original = harness.client.intervals.get("active")
    breaks("set", "get")
    await assert.rejects(harness.ext.timersManager.start(timer("active", TimerKind.interval), async () => undefined))
    assert.equal(harness.client.intervals.get("active"), original)
})

it("leaves an unreadable paused record intact after storage recovers", async () => {
    const original = timer("shared", TimerKind.timeout, 60_000)
    original.pausedAt = Date.now()
    await persist(original)
    breaks("set", "get")
    await harness.ext.timersManager.start(timer("shared"), async () => {
        restoreDatabase()
        marks.push("recovered")
    })
    assert.ok(await waitFor(() => marks.includes("recovered")))
    assert.equal((await Database.get(TimerKind.timeout, "shared"))?.pausedAt, original.pausedAt)
})

/** Leaves the previous record in storage and starts a timer under the same name in memory. */
async function startInMemory(previous: Timer) {
    await persist(previous)
    breaks("set", "get")
    await run(harness, "$setInterval[$testMark[new];1h;shared]")
    restoreDatabase()
    return harness.client.intervals.get("shared")
}

for (const [control, code] of [
    ["pause", "$pauseTimer[interval;shared]"],
    ["resume", "$resumeTimer[interval;shared]"],
    ["extend", "$extendTimer[interval;shared;1m]"],
    ["reschedule", "$rescheduleTimer[interval;shared;2m]"],
    ["execute", "$executeTimer[interval;shared]"],
]) {
    it(`does not ${control} the previous record of a timer running in memory`, async () => {
        const previous = timer("shared", TimerKind.interval, 60_000)
        if (control === "resume") previous.pausedAt = Date.now()
        const active = await startInMemory(previous)
        const stored = await Database.get(TimerKind.interval, "shared")

        assert.equal(await run(harness, code), "false")
        assert.equal(harness.client.intervals.get("shared"), active, "the active timer was replaced")
        assert.deepEqual(marks, [])
        assert.deepEqual(await Database.get(TimerKind.interval, "shared"), stored)

        assert.equal(await run(harness, "$clearInterval[shared]"), "true")
        assert.equal(harness.client.intervals.has("shared"), false)
        assert.equal(await Database.get(TimerKind.interval, "shared"), null)
    })
}

it("keeps a timer running in memory when a filter matches its previous record", async () => {
    const previous = timer("shared", TimerKind.interval, 60_000)
    previous.data = "old"
    const active = await startInMemory(previous)

    assert.equal(await run(harness, "$clearTimers[data;old]"), "1")
    assert.equal(harness.client.intervals.get("shared"), active, "the active timer was canceled")
    assert.equal(await Database.get(TimerKind.interval, "shared"), null)
})

it("cancels a timer running in memory when the filter matches it as well", async () => {
    await startInMemory(timer("shared", TimerKind.interval, 60_000))

    assert.equal(await run(harness, "$clearTimers[name;shared]"), "1")
    assert.equal(harness.client.intervals.has("shared"), false, "the active timer kept running")
    assert.equal(await Database.get(TimerKind.interval, "shared"), null)
})

for (const [code, canceled] of [
    ["$clearInterval[shared]", "$testMark[new]"],
    ["$clearTimers[name;shared]", "$testMark[new]"],
    ["$wipeTimers", "$testMark[new]"],
    ["$clearTimers[data;old]", "$testMark[shared]"],
]) {
    it(`reports the timer that ${code} cancels while another one is stored`, async () => {
        const previous = timer("shared", TimerKind.interval, 60_000)
        previous.data = "old"
        await startInMemory(previous)
        const reported: unknown[] = []
        const onCancel = ({ timer }: ITimerEventPayload) => void reported.push(timer?.code)
        harness.ext.emitter.on("timerCancel", onCancel)
        try {
            await run(harness, code)
        } finally {
            harness.ext.emitter.off("timerCancel", onCancel)
        }
        assert.deepEqual(reported, [canceled])
    })
}
