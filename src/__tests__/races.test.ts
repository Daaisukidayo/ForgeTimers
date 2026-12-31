import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { type ITimerEventPayload, TimerEvent } from "../types"
import {
    Database,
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function withSlowWrites<T>(delay: number, fn: () => Promise<T>) {
    patchDatabase("set", (real) => async (timer) => {
        await sleep(delay)
        return real(timer)
    })

    try {
        return await fn()
    } finally {
        restoreDatabase()
    }
}

describe("cancelling while a tick is in flight", () => {
    it("does not let a cancelled interval come back", async () => {
        await run(harness, "$setInterval[$testMark[tick];60;pulse]")

        await waitFor(() => marks.length >= 1)

        await withSlowWrites(600, async () => {
            await sleep(150)
            assert.equal(await run(harness, "$clearInterval[pulse]"), "true")
        })

        marks.length = 0
        await sleep(500)

        assert.equal(marks.length, 0, "a cancelled interval kept ticking")
        assert.equal(harness.client.intervals.has("pulse"), false, "and armed itself again")
        assert.equal(await Database.get(TimerKind.interval, "pulse"), null, "and wrote itself back")
    })

    it("does not leave the row behind when the write lands after the cancel", async () => {
        await run(harness, "$setInterval[$testMark[tick];60;pulse]")

        await waitFor(() => marks.length >= 1)

        await withSlowWrites(600, async () => {
            await sleep(150)
            await run(harness, "$clearInterval[pulse]")
            await sleep(700)
        })

        assert.equal(await Database.get(TimerKind.interval, "pulse"), null)
    })
})

it("rechecks filters when a matching name is reused during a scan", async () => {
    await run(harness, "$setTimeout[old;1h;a]")
    patchDatabase("getAll", (real) => async () => {
        const rows = await real()
        await run(harness, "$setTimeout[new;2h;a]")
        return rows
    })
    assert.equal(String(await run(harness, "$clearTimers[code;old]")), "0")
    assert.equal((await Database.get(TimerKind.timeout, "a"))?.code, "new")
})

it("drains a pending first write without arming or counting it during a wipe", { timeout: 10000 }, async () => {
    let release!: () => void
    let notify!: () => void
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const writing = new Promise<void>((resolve) => (notify = resolve))
    patchDatabase("set", (save) => async (timer) => {
        notify()
        await blocked
        return save(timer)
    })
    const manager = harness.ext.timersManager
    const timer = new Timer({ kind: TimerKind.timeout, name: "pending", duration: 60000, code: "test" })
    const start = manager.start(timer, async () => undefined)
    await writing
    const wipe = manager.wipe()
    release()
    await start
    assert.equal(await wipe, 0)
    assert.equal(manager.isLive(timer.kind, timer.name), false)
    assert.equal(await Database.get(timer.kind, timer.name), null)
})

it("reports the replacement that is saved before the cancellation", { timeout: 10000 }, async () => {
    const fail = async () => {
        throw new Error("The database is not available.")
    }
    patchDatabase("set", () => fail)
    patchDatabase("get", () => fail)
    await run(harness, "$setInterval[old;1h;n]")
    restoreDatabase()

    let release!: () => void
    let notify!: () => void
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const writing = new Promise<void>((resolve) => (notify = resolve))
    patchDatabase("set", (save) => async (timer) => {
        notify()
        await blocked
        return save(timer)
    })
    const events: unknown[] = []
    const onStart = ({ timer }: ITimerEventPayload) => void events.push(["start", timer?.code])
    const onCancel = ({ timer }: ITimerEventPayload) => void events.push(["cancel", timer?.code])
    harness.ext.emitter.on(TimerEvent.timerStart, onStart)
    harness.ext.emitter.on(TimerEvent.timerCancel, onCancel)
    try {
        const started = run(harness, "$setInterval[new;1h;n]")
        await writing
        const cleared = run(harness, "$clearInterval[n]")
        release()
        await started
        assert.equal(await cleared, "true")
    } finally {
        harness.ext.emitter.off(TimerEvent.timerStart, onStart)
        harness.ext.emitter.off(TimerEvent.timerCancel, onCancel)
    }
    assert.deepEqual(events, [
        ["start", "new"],
        ["cancel", "new"],
    ])
})

it("reports the active timer if a wipe interrupts its replacement", { timeout: 10000 }, async () => {
    await run(harness, "$setInterval[old;1h;n]")
    let release!: () => void
    let notify!: () => void
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const writing = new Promise<void>((resolve) => (notify = resolve))
    patchDatabase("set", (save) => async (timer) => {
        notify()
        await blocked
        return save(timer)
    })
    const reported: unknown[] = []
    const onCancel = ({ timer }: ITimerEventPayload) => void reported.push(timer?.code)
    harness.ext.emitter.on(TimerEvent.timerCancel, onCancel)
    try {
        const started = run(harness, "$setInterval[new;1h;n]")
        await writing
        const wiped = run(harness, "$wipeTimers")
        release()
        await Promise.all([started, wiped])
    } finally {
        harness.ext.emitter.off(TimerEvent.timerCancel, onCancel)
    }
    assert.deepEqual(reported, ["old"])
})

it("starts a timer that waited for a wipe that failed", async () => {
    patchDatabase("wipe", () => async () => {
        await sleep(100)
        throw new Error("table locked")
    })
    const wipe = assert.rejects(harness.client.timers.wipe(), /table locked/)
    await run(harness, "$setTimeout[$testMark[ran];1h;n]")
    await wipe

    assert.ok(harness.client.timeouts.has("n"))
    assert.ok(await Database.get(TimerKind.timeout, "n"))
})

for (const [hold, control] of [
    ["$pauseTimer[interval;n]", "$resumeTimer[interval;n]"],
    ["", "$rescheduleTimer[interval;n;2h]"],
]) {
    it(`does not arm a timer with ${control} while a wipe clears the storage`, async () => {
        await run(harness, `$setInterval[$testMark[ran];1h;n]${hold}`)
        let result!: Promise<unknown>
        patchDatabase("wipe", (real) => async () => {
            result = run(harness, control)
            await sleep(100)
            await real()
        })
        await run(harness, "$wipeTimers")

        assert.equal(await result, "false")
        assert.equal(harness.client.intervals.has("n"), false)
        assert.equal(await Database.get(TimerKind.interval, "n"), null)
    })
}

it("saves a timer that was started while a wipe clears the storage", async () => {
    let started!: Promise<unknown>
    patchDatabase("wipe", (real) => async () => {
        started = run(harness, "$setTimeout[$testMark[ran];1h;n]")
        await sleep(100)
        await real()
    })
    await run(harness, "$wipeTimers")
    await started

    assert.ok(harness.client.timeouts.has("n"))
    assert.ok(await Database.get(TimerKind.timeout, "n"), "the wipe deleted the record of a new timer")
})

for (const [first, second, live, paused] of [
    ["start", "pause", false, true],
    ["start", "stop", false, undefined],
    ["pause", "start", true, false],
    ["stop", "start", true, false],
] as const) {
    it(`handles ${first} before ${second} if both wait for a wipe`, async () => {
        const manager = harness.ext.timersManager
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", duration: 3_600_000, code: "x" })
        const request = (action: "start" | "pause" | "stop") =>
            action === "start" ? manager.start(timer, async () => undefined) : manager[action](timer.kind, timer.name)
        let requests!: Promise<unknown>
        patchDatabase("wipe", (real) => async () => {
            requests = Promise.all([request(first), request(second)])
            await sleep(100)
            await real()
        })
        await manager.wipe()
        await requests

        assert.equal(manager.isLive(timer.kind, timer.name), live)
        assert.equal((await Database.get(timer.kind, timer.name))?.isPaused(), paused)
    })
}

it("limits how long requests wait for a wipe", async () => {
    const manager = harness.ext.timersManager
    const coordinator = manager["coordinator"]
    const timeout = coordinator["requestTimeout"]
    await run(harness, "$setTimeout[x;1h;n]$pauseTimer[timeout;n]")
    patchDatabase("wipe", (real) => async () => {
        await sleep(500)
        await real()
    })
    coordinator["requestTimeout"] = 50
    const wipe = manager.wipe()
    const timer = new Timer({ kind: TimerKind.timeout, name: "n", duration: 3_600_000, code: "x" })
    try {
        const start = assert.rejects(
            manager.start(timer, async () => undefined),
            /timed out/
        )
        assert.equal(await manager.resume(timer.kind, timer.name), false)
        assert.deepEqual(await manager.stop(timer.kind, timer.name), { cleared: false, forgotten: false })
        await start
    } finally {
        coordinator["requestTimeout"] = timeout
        await wipe
    }
})

for (const shard of [undefined, { ids: [0], count: 1 }]) {
    it(`handles two requests made at once in their order${shard ? " under a manager with one shard" : ""}`, async () => {
        harness.client.shard = shard
        const manager = harness.ext.timersManager
        const start = (code: string) =>
            manager.start(
                new Timer({ kind: TimerKind.timeout, name: "n", code: `$testMark[${code}]`, duration: 3_600_000 }),
                async () => undefined
            )
        const requests = {
            start: async () => void (await start("new")),
            stop: () => manager.stop(TimerKind.timeout, "n"),
            pause: () => manager.pause(TimerKind.timeout, "n"),
            resume: () => manager.resume(TimerKind.timeout, "n"),
            execute: () => manager.execute(TimerKind.timeout, "n"),
        }
        type Request = keyof typeof requests

        /** Makes both requests for a paused timer and returns what came of them. */
        const outcome = async (first: Request, second: Request, atOnce: boolean) => {
            await start("old")
            await manager.pause(TimerKind.timeout, "n")
            const result = requests[first]()
            if (!atOnce) await result
            const results = await Promise.all([result, requests[second]()])

            const stored = await Database.get(TimerKind.timeout, "n")
            const live = manager.isLive(TimerKind.timeout, "n")
            await manager.stop(TimerKind.timeout, "n")
            return { results, live, code: stored?.code, paused: stored?.isPaused(), ran: marks.splice(0) }
        }

        for (const first of Object.keys(requests) as Request[]) {
            for (const second of Object.keys(requests) as Request[]) {
                const expected = await outcome(first, second, false)
                assert.deepEqual(await outcome(first, second, true), expected, `${first}, then ${second}`)
            }
        }
    })
}

it("does not arm a pending write after shutdown", async () => {
    patchDatabase("set", (real) => async (row) => {
        harness.ext.timersManager.standDown()
        await real(row)
    })
    await run(harness, "$setTimeout[x;1h;a]")
    assert.equal(harness.client.timeouts.has("a"), false)
})

it("waits for a pending pause before firing a timeout", async () => {
    await run(harness, "$setTimeout[$testMark[late];150;pending]")
    await withSlowWrites(300, async () => {
        assert.equal(await run(harness, "$pauseTimer[timeout;pending]"), "true")
    })
    assert.deepEqual(marks, [])
    assert.ok((await Database.get(TimerKind.timeout, "pending"))?.isPaused())
})

it("removes a spent timeout even when a timerFire listener stops the scheduler", async () => {
    const manager = harness.ext.timersManager
    let live: boolean | undefined
    harness.ext.emitter.once(TimerEvent.timerFire, () => {
        live = manager.isLive(TimerKind.timeout, "job")
        manager.standDown()
    })
    await run(harness, "$setTimeout[hello;10;job]")
    assert.ok(await waitFor(() => live !== undefined))
    assert.equal(live, false)
    assert.equal(await manager.exists(TimerKind.timeout, "job"), false)
})

describe("replacing a timer while it runs", () => {
    it(
        "keeps the new timeout if the old one finishes while the new one is being saved",
        { timeout: 10000 },
        async () => {
            const manager = harness.ext.timersManager
            const kind = TimerKind.timeout
            const first = new Timer({ kind, name: "job", code: "old", duration: 1 })
            const second = new Timer({ kind, name: "job", code: "new", duration: 60000 })
            let finish!: () => void
            const running = new Promise<void>((resolve) => (finish = resolve))
            let started!: () => void
            const entered = new Promise<void>((resolve) => (started = resolve))
            await manager.start(first, async () => {
                started()
                await running
            })
            await entered

            patchDatabase("set", (save) => async (timer) => {
                finish()
                await new Promise<void>((resolve) => setImmediate(resolve))
                await save(timer)
            })
            await manager.start(second, async () => undefined)
            await manager["scheduler"].waitForPendingWrites(kind, "job")

            assert.equal(manager.isLive(kind, "job"), true)
            assert.equal((await Database.get(kind, "job"))?.code, "new")
        }
    )

    it("does not let the outgoing timeout drop its replacement", async () => {
        const manager = harness.ext.timersManager

        const first = new Timer({ name: "job", kind: TimerKind.timeout, code: "a", duration: 50, channelID: "chan-1" })
        let running = false
        await manager.start(first, async () => {
            running = true
            await sleep(1500)
            running = false
        })
        await waitFor(() => running)

        const second = new Timer({
            name: "job",
            kind: TimerKind.timeout,
            code: "b",
            duration: 3_600_000,
            channelID: "chan-1",
        })
        await manager.start(second, async () => undefined)
        const handle = harness.client.timeouts.get("job")

        await waitFor(() => !running)

        try {
            assert.equal(
                harness.client.timeouts.has("job"),
                true,
                "the replacement lost its handle and cannot be cancelled"
            )
            assert.equal((await Database.get(TimerKind.timeout, "job"))?.code, "b", "and lost its record")
        } finally {
            clearTimeout(handle)
        }
    })

    it("keeps the replacement cancellable", async () => {
        const manager = harness.ext.timersManager

        const first = new Timer({ name: "job", kind: TimerKind.timeout, code: "a", duration: 50, channelID: "chan-1" })
        let running = false
        await manager.start(first, async () => {
            running = true
            await sleep(1000)
            running = false
        })
        await waitFor(() => running)

        const second = new Timer({
            name: "job",
            kind: TimerKind.timeout,
            code: "b",
            duration: 3_600_000,
            channelID: "chan-1",
        })
        await manager.start(second, async () => undefined)
        const handle = harness.client.timeouts.get("job")
        await waitFor(() => !running)

        try {
            assert.equal(await run(harness, "$clearTimeout[job]"), "true")
            assert.equal(await Database.get(TimerKind.timeout, "job"), null)
        } finally {
            clearTimeout(handle)
        }
    })
})

it("releases a timeout when its callback rejects", async () => {
    const manager = harness.ext.timersManager
    const timer = new Timer({ kind: TimerKind.timeout, name: "failed", duration: 10, code: "hello" })
    await manager.start(timer, async () => {
        throw new Error("callback failed")
    })
    assert.ok(await waitFor(() => !manager.isLive(timer.kind, timer.name)))
    assert.equal(manager["scheduler"].activeClaimCount, 0)
    assert.ok(await manager.exists(timer.kind, timer.name))
})

describe("the claim a name is on", () => {
    const claims = () => harness.ext.timersManager["scheduler"].activeClaimCount

    it("is dropped once the name is cancelled", async () => {
        for (let i = 0; i < 20; i++) await run(harness, `$setTimeout[$testMark[x];1h;t${i}]`)
        assert.equal(claims(), 20, "an armed name has to be tracked")

        for (let i = 0; i < 20; i++) await run(harness, `$clearTimeout[t${i}]`)
        assert.equal(claims(), 0, "a cancelled name must not be tracked for the life of the process")
    })

    it("is dropped once a timeout has run", async () => {
        await run(harness, "$setTimeout[$testMark[ran];50;quick]")
        assert.ok(await waitFor(() => marks.includes("ran")), "the timer never ran")

        assert.ok(await waitFor(() => claims() === 0), `${claims()} left behind`)
    })

    it("is kept while an interval is still ticking", async () => {
        await run(harness, "$setInterval[$testMark[tick];50;beat]")
        assert.ok(await waitFor(() => marks.filter((mark) => mark === "tick").length >= 2))

        assert.equal(claims(), 1, "an interval owns its name until it is cancelled")

        await run(harness, "$clearInterval[beat]")
        assert.equal(claims(), 0)
    })

    for (const end of ["$clearTimeout[n]", "$wipeTimers"]) {
        it(`leaves no code of a paused timer behind after ${end}`, async () => {
            const runs = harness.ext.timersManager["scheduler"]["runs"]
            await run(harness, "$setTimeout[$testMark[x];1h;n]$pauseTimer[timeout;n]")
            assert.equal(runs.size, 1, "it has to be there when the timer resumes")

            await run(harness, end)
            assert.equal(runs.size, 0)
        })
    }
})

describe("cancelling while startup is writing", () => {
    it("takes the row back out when the restored write lands after the cancel", async () => {
        await persist(
            new Timer({ name: "pulse", kind: TimerKind.interval, code: "$testMark[tick]", duration: 60 }),
            Date.now() - 1000
        )

        await withSlowWrites(600, async () => {
            const booted = harness.ready()
            await sleep(150)

            assert.equal(await run(harness, "$clearInterval[pulse]"), "true")
            await booted
        })

        assert.equal(await Database.get(TimerKind.interval, "pulse"), null, "the row came back after the cancel")
        assert.equal(harness.client.intervals.has("pulse"), false, "and it armed itself again")
    })
})

/** Delays matching writes to control their completion order. */
async function withSlowWritesOf<T>(slow: (timer: Timer) => boolean, fn: () => Promise<T>) {
    patchDatabase("set", (real) => async (timer) => {
        if (slow(timer)) await sleep(400)
        return real(timer)
    })

    try {
        return await fn()
    } finally {
        restoreDatabase()
    }
}

describe("holding or moving a timer while its tick is writing", () => {
    it("keeps a hold that lands while the tick writes, rather than losing the timer", async () => {
        await run(harness, "$setInterval[$testMark[tick];60;pulse]")
        await waitFor(() => marks.length >= 1)

        // The tick writes an active record while the pause writes a paused record
        await withSlowWritesOf(
            (timer) => !timer.isPaused(),
            async () => {
                await sleep(100)
                assert.equal(await run(harness, "$pauseTimer[interval;pulse]"), "true")
            }
        )

        // Allow the pending tick write to complete even if the pause returns early
        await sleep(600)

        const row = await Database.get(TimerKind.interval, "pulse")
        assert.ok(row, "holding the timer threw it away")
        assert.equal(row.isPaused(), true, "and it came back running")
        assert.equal(harness.client.intervals.has("pulse"), false)
    })

    it("keeps a hold that lands first, rather than letting the tick write over it", async () => {
        await run(harness, "$setInterval[$testMark[tick];60;pulse]")
        await waitFor(() => marks.length >= 1)

        // Delay the pause read until a tick queues its write
        patchDatabase("get", (real) => async (kind, name) => {
            await sleep(300)
            return real(kind, name)
        })

        try {
            assert.equal(await run(harness, "$pauseTimer[interval;pulse]"), "true")
        } finally {
            restoreDatabase()
        }

        await sleep(200)
        assert.equal((await Database.get(TimerKind.interval, "pulse"))!.isPaused(), true, "the tick wrote it running")
    })

    it("keeps a new schedule that lands while the tick writes", async () => {
        await run(harness, "$setInterval[$testMark[tick];60;beat]")
        await waitFor(() => marks.length >= 1)

        await withSlowWritesOf(
            (timer) => timer.duration === 60,
            async () => {
                await sleep(100)
                assert.equal(await run(harness, "$rescheduleTimer[interval;beat;1h]"), "true")
            }
        )

        await sleep(600)

        const row = await Database.get(TimerKind.interval, "beat")
        assert.equal(row!.duration, 3_600_000, "the tick wrote the old schedule back")
        harness.disarm()
    })
})

describe("cancelling a timer while something else is arming it", () => {
    const live = (name: string, kind = TimerKind.timeout) => harness.ext.timersManager.isLive(kind, name)

    it("wins over a move still being written", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;n]")

        await withSlowWrites(300, async () => {
            const moved = run(harness, "$extendTimer[timeout;n;-3600000]")
            await sleep(100)

            assert.equal(await run(harness, "$clearTimer[timeout;n]"), "true")
            await moved
        })

        assert.equal(live("n"), false, "it was cancelled and is still armed")
        await sleep(200)
        assert.ok(!marks.includes("ran"), "a cancelled timer ran")
    })

    for (const [control, moved] of [
        ["$clearTimer[interval;n]", false],
        ["$pauseTimer[interval;n]", false],
        ["$extendTimer[interval;n;1h]", true],
    ] as const) {
        it(`applies ${control} after a move still being written in a shard process`, async () => {
            harness.client.shard = { ids: [0], count: 2, broadcastEval: async () => null }
            await run(harness, "$setInterval[$testMark[ran];1h;n]")

            await withSlowWrites(200, async () => {
                const pending = run(harness, "$rescheduleTimer[interval;n;2h]")
                await sleep(50)

                assert.equal(await run(harness, control), "true")
                assert.equal(await pending, "true")
            })

            assert.equal(live("n", TimerKind.interval), moved)
        })
    }

    it("deletes a timer whose pause is still being written in a shard process", async () => {
        harness.client.shard = { ids: [0], count: 2, broadcastEval: async () => null }
        await run(harness, "$setInterval[$testMark[ran];1h;n]")

        await withSlowWrites(200, async () => {
            const pending = run(harness, "$pauseTimer[interval;n]")
            await sleep(50)

            assert.equal(await run(harness, "$clearTimer[interval;n]"), "true")
            assert.equal(await pending, "true")
        })

        assert.equal(await Database.get(TimerKind.interval, "n"), null)
    })

    it("wins over a schedule still being written", async () => {
        await withSlowWrites(300, async () => {
            const scheduled = run(harness, "$setTimeout[$testMark[ran];1h;n]")
            await sleep(100)

            assert.equal(await run(harness, "$clearTimeout[n]"), "true")
            await scheduled
        })

        assert.equal(live("n"), false, "it was cancelled and is still armed")
        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
    })

    it("wins over a replacement requested right before it", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;n]")
        const replacement = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 3_600_000 })

        const started = harness.ext.timersManager.start(replacement, async () => undefined)
        const stopped = harness.ext.timersManager.stop(TimerKind.timeout, "n")

        assert.deepEqual(await stopped, { cleared: true, forgotten: true })
        await started
        assert.equal(live("n"), false, "it was cancelled and is still armed")
        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
    })

    it("does not pause a replacement requested right after the pause", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;n]")
        const replacement = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 3_600_000 })

        const paused = harness.ext.timersManager.pause(TimerKind.timeout, "n")
        await harness.ext.timersManager.start(replacement, async () => undefined)

        assert.equal(await paused, true)
        assert.equal(live("n"), true, "the pause reached the newer timer")
    })

    it("wins over a restore putting a late interval back on schedule", async () => {
        harness.ext.options.intervalConfig = { maxOverdue: 1000 }
        await persist(
            new Timer({ name: "pulse", kind: TimerKind.interval, code: "$testMark[tick]", duration: 3_600_000 }),
            Date.now() - 60_000
        )

        await withSlowWrites(300, async () => {
            const booted = harness.ready()
            await sleep(100)

            assert.equal(await run(harness, "$clearInterval[pulse]"), "true")
            await booted
        })

        assert.equal(live("pulse", TimerKind.interval), false, "it was cancelled and is still armed")
    })

    it("leaves alone a timer scheduled under the name after the cancel", async () => {
        await run(harness, "$setTimeout[$testMark[old];1h;n]")

        await withSlowWrites(200, async () => {
            const moved = run(harness, "$extendTimer[timeout;n;10m]")
            await sleep(50)
            const cancelled = run(harness, "$clearTimer[timeout;n]")
            await sleep(50)

            await Promise.all([moved, cancelled, run(harness, "$setTimeout[$testMark[new];300;n]")])
        })

        assert.equal(live("n"), true, "the cancel took the newer timer down")
        assert.ok(await waitFor(() => marks.includes("new"), 2000), "the newer timer never ran")
    })

    it("holds for $wipeTimers too, counting the timer once", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;n]")

        await withSlowWrites(300, async () => {
            const moved = run(harness, "$extendTimer[timeout;n;10m]")
            await sleep(100)

            assert.equal(await run(harness, "$wipeTimers"), "1")
            await moved
        })

        assert.equal(live("n"), false, "it was wiped and is still armed")
        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
    })
})

describe("a timeout whose code is already running", () => {
    it("can be neither held nor moved, since either would run it a second time", async () => {
        await run(harness, "$setTimeout[$testMark[ran]$wait[300];60;n]")
        await waitFor(() => marks.includes("ran"), 2000)

        assert.equal(await run(harness, "$pauseTimer[timeout;n]"), "false")
        assert.equal(await run(harness, "$rescheduleTimer[timeout;n;1h]"), "false")

        await sleep(500)
        assert.equal(await run(harness, "$resumeTimer[timeout;n]"), "false")
        await sleep(200)

        assert.equal(marks.filter((mark) => mark === "ran").length, 1, "it ran twice")
        assert.equal(await Database.get(TimerKind.timeout, "n"), null, "and it is not spent")
    })

    it("does not stop its replacement from being held", async () => {
        await run(harness, "$setTimeout[$setTimeout[$testMark[late];1h;n]$testMark[held:$pauseTimer[timeout;n]];50;n]")
        assert.ok(await waitFor(() => marks.length > 0))
        assert.deepEqual(marks, ["held:true"])
    })

    it("leaves its replacement guarded when it finishes first", async () => {
        await run(
            harness,
            "$setTimeout[$setTimeout[$testMark[second]$wait[1000]$testMark[end];50;n]$wait[200]$testMark[first];50;n]"
        )
        assert.ok(await waitFor(() => marks.includes("first")))
        await sleep(100)

        assert.deepEqual(marks, ["second", "first"], "the replacement has to be running still")
        assert.equal(await run(harness, "$pauseTimer[timeout;n]"), "false")
    })
})

describe("releasing a held timeout twice at once", () => {
    it("starts it once, whichever release comes first", async () => {
        await run(harness, "$setTimeout[$testMark[ran];200;n]")
        assert.equal(await run(harness, "$pauseTimer[timeout;n]"), "true")

        // Both resume requests could read the paused state before either writes
        let said: unknown[] = []
        await withSlowWritesOf(
            () => true,
            async () => {
                said = await Promise.all([
                    run(harness, "$resumeTimer[timeout;n]"),
                    run(harness, "$resumeTimer[timeout;n]"),
                ])
            }
        )

        assert.deepEqual([...said].sort(), ["false", "true"], "both releases took")

        await sleep(600)
        assert.equal(marks.filter((mark) => mark === "ran").length, 1, "it ran once per release")
    })
})
