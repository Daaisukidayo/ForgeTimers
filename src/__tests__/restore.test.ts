import assert from "node:assert/strict"
import { stat } from "node:fs/promises"
import { describe, it } from "node:test"
import { Interpreter, IRunnable } from "@tryforge/forgescript"
import {
    Database,
    GapKind,
    marks,
    persist,
    patchDatabase,
    restoreDatabase,
    run,
    TestHarness,
    Timer,
    TimerKind,
    useHarness,
    waitFor,
} from "./support/harness"
import { snapshotVars } from "../structures"
import { IIntervalConfig, ITimeoutConfig, TimerEvent } from "../types"

let harness: TestHarness

useHarness((booted) => (harness = booted))

function configure(timeoutConfig: ITimeoutConfig, intervalConfig: IIntervalConfig) {
    Object.assign(harness.ext.options, { timeoutConfig, intervalConfig })
}

const stored = (kind: GapKind, duration: number, dueIn: number, name = "n", code = `$testMark[${name}]`) =>
    persist(new Timer({ name, kind, code, duration, channelID: "chan-1" }), Date.now() + dueIn)

describe("restoring timeouts", () => {
    it("ignores a row cancelled while the startup read was pending", async () => {
        await stored(TimerKind.timeout, 1000, -50)
        patchDatabase("getAll", (real) => async () => {
            const rows = await real()
            await harness.ext.timersManager.stop(TimerKind.timeout, "n")
            return rows
        })
        await harness.ready()
        assert.deepEqual(marks, [])
        assert.equal(harness.client.timeouts.has("n"), false)
    })

    it("keeps the handle when a pause cannot be saved", async () => {
        await stored(TimerKind.timeout, 60_000, 60_000)
        await harness.ready()
        patchDatabase("set", () => async () => {
            throw new Error("write failed")
        })
        assert.equal(await harness.ext.timersManager.pause(TimerKind.timeout, "n"), false)
        assert.ok(harness.client.timeouts.has("n"))
    })

    it("re-arms one that is not due yet and keeps its record", async () => {
        await stored(TimerKind.timeout, 3_600_000, 60_000)
        await harness.ready()

        assert.deepEqual(marks, [], "it is not due, it must not fire")
        assert.equal(harness.client.timeouts.has("n"), true)
        assert.ok(await Database.get(TimerKind.timeout, "n"))
    })

    it("fires one that came due while the app was down, then forgets it", async () => {
        await stored(TimerKind.timeout, 3_600_000, -60_000)
        await harness.ready()

        assert.deepEqual(marks, ["n"])
        assert.equal(await Database.get(TimerKind.timeout, "n"), null, "a fired timeout is spent")
    })

    it("runs a timeout no more than twice if its code stops the process", async () => {
        await run(harness, "$setTimeout[$testMark[ran]$djsEval[ctx.client.timers.standDown()];20;n]")
        assert.ok(await waitFor(() => marks.length > 0), "it never ran")

        for (let startup = 0; startup < 3; startup++) {
            harness.disarm()
            await harness.ready()
        }
        assert.deepEqual(marks, ["ran", "ran"])
    })

    it("saves a timer without a transaction that could undo the mark of another one", async (t) => {
        // All timers share one SQLite connection, and an open transaction is rolled back if the code stops the process
        const { source } = Database["activeStore"] as unknown as { source: { logger: { logQuery(sql: string): void } } }
        const { mock } = t.mock.method(source.logger, "logQuery")
        await stored(TimerKind.timeout, 3_600_000, 60_000)

        const statements = mock.calls.map((call) => call.arguments[0].split(" ")[0])
        assert.deepEqual(statements, ["SELECT", "INSERT"])
    })

    it("starts an overdue timeout right after its mark, before other code can stop the process", async () => {
        await stored(TimerKind.timeout, 3_600_000, -60_000, "n", "$djsEval[ctx.client.check()]")
        // Stays undefined if the timeout is never marked
        let waited: boolean | undefined
        let late: boolean | undefined
        harness.client.check = () => void (late = waited)
        patchDatabase("replace", (real) => async (expected, record) => {
            const written = await real(expected, record)
            waited = false
            setImmediate(() => (waited = true))
            return written
        })
        await harness.ready()
        assert.equal(late, false)
    })

    it("does not start an overdue timeout that lost its name while it was being marked", async (t) => {
        let active: boolean | undefined
        const start = Interpreter.run
        t.mock.method(Interpreter, "run", (ctx: IRunnable) => {
            active = harness.client.timers.scheduler.getClaim("timeout", "n") !== undefined
            return start.call(Interpreter, ctx)
        })

        const outcomes = new Set<boolean>()
        for (let turns = 0; turns < 30; turns++) {
            active = undefined
            await stored(TimerKind.timeout, 3_600_000, -60_000)
            patchDatabase("replace", (real) => async (expected, record) => {
                const written = await real(expected, record)
                void (async () => {
                    for (let turn = 0; turn < turns; turn++) await null
                    await harness.client.timers.stop(TimerKind.timeout, "n")
                })()
                return written
            })
            await harness.ready()
            restoreDatabase()
            assert.notEqual(active, false, `canceled ${turns} turns after the mark`)
            outcomes.add(active === true)
        }
        assert.equal(outcomes.size, 2, "the cancels have to come both before and after the start")
    })

    it("keeps the mark of an overdue run out of the config property", async () => {
        await stored(TimerKind.timeout, 3_600_000, -60_000, "n", "$testMark[$getTimer[timeout;n;config]]")
        await harness.ready()
        assert.deepEqual(marks, ["{}"])
    })

    it("keeps a timeout rescheduled after its run at startup was interrupted", async () => {
        const code = "$testMark[ran]$djsEval[ctx.client.timers.standDown()]"
        await stored(TimerKind.timeout, 3_600_000, -60_000, "n", code)
        await harness.ready()
        assert.deepEqual(marks, ["ran"])

        harness.disarm()
        assert.equal(await harness.client.timers.reschedule(TimerKind.timeout, "n", 60_000), true)
        harness.disarm()
        await harness.ready()
        assert.equal(harness.client.timeouts.has("n"), true)
    })

    for (const when of ["at once", "a moment later"]) {
        it(`keeps an overdue timeout for the next startup if the one before it stops the process ${when}`, async () => {
            await stored(TimerKind.timeout, 3_600_000, -60_000, "first")
            await stored(TimerKind.timeout, 3_600_000, -60_000, "stop", "$djsEval[ctx.client.stop()]")
            await stored(TimerKind.timeout, 3_600_000, -60_000, "last")

            // A stopped process cannot change its records
            let stopped = false
            patchDatabase("replace", (real) => async (expected, record) => {
                const written = !stopped && (await real(expected, record))
                // Drivers with their own threads answer before the event loop gets to timers that are already due
                await stat(".")
                return written
            })
            const stop = () => {
                stopped = true
                harness.client.timers.standDown()
            }
            harness.client.stop = () => {
                if (when === "at once") return stop()
                setTimeout(stop, 1)
                const due = performance.now() + 5
                while (performance.now() < due);
            }
            await harness.ready()
            assert.ok(await waitFor(() => stopped))

            restoreDatabase()
            harness.disarm()
            marks.length = 0
            await harness.ready()
            assert.deepEqual(marks, ["last"])
        })
    }

    it("discards one that is later than maxOverdue allows, without running it", async () => {
        configure({ maxOverdue: 10_000 }, {})
        await stored(TimerKind.timeout, 3_600_000, -60_000)
        await harness.ready()

        assert.deepEqual(marks, [], "too late to be worth running")
        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
    })

    it("measures lateness against the due time, not the downtime", async () => {
        configure({ maxOverdue: 10_000 }, {})
        await stored(TimerKind.timeout, 90 * 24 * 60 * 60 * 1000, 60_000)
        await harness.ready()

        assert.ok(await Database.get(TimerKind.timeout, "n"), "a timer due later is never overdue")
        assert.equal(harness.client.timeouts.has("n"), true)
    })

    it("drops stored timers when persist is off", async () => {
        configure({ persist: false }, {})
        await stored(TimerKind.timeout, 3_600_000, 60_000)
        await harness.ready()

        assert.equal(await Database.get(TimerKind.timeout, "n"), null)
        assert.equal(harness.client.timeouts.has("n"), false)
    })
})

describe("restoring intervals", () => {
    it("drops stored intervals when persist is off", async () => {
        configure({}, { persist: false })
        await stored(TimerKind.interval, 10_000, 60_000)
        await harness.ready()

        assert.equal(await Database.get(TimerKind.interval, "n"), null)
        assert.equal(harness.client.intervals.has("n"), false)
    })

    it("replays nothing by default", async () => {
        await stored(TimerKind.interval, 10_000, -35_000)
        await harness.ready()

        assert.deepEqual(marks, [], "restoredTicksLimit defaults to 0")
        assert.equal(harness.client.intervals.has("n"), true, "but the schedule still resumes")
    })

    it("replays every missed tick at Infinity", async () => {
        configure({}, { restoredTicksLimit: Infinity })
        await stored(TimerKind.interval, 10_000, -35_000)
        await harness.ready()

        assert.equal(marks.length, 4, `expected 4 missed ticks, replayed ${marks.length}`)
        assert.equal(harness.client.intervals.has("n"), true)
    })

    it("replays at most the configured number", async () => {
        configure({}, { restoredTicksLimit: 2 })
        await stored(TimerKind.interval, 10_000, -35_000)
        await harness.ready()

        assert.equal(marks.length, 2)
    })

    for (const [limit, total] of [
        [Infinity, 4],
        [1, 1],
    ]) {
        it(`does not repeat replayed ticks after a restart with restoredTicksLimit ${limit}`, async () => {
            configure({}, { restoredTicksLimit: limit })
            const { fireAt } = await stored(TimerKind.interval, 10_000, -35_000)
            harness.ext.emitter.once(TimerEvent.timerFire, () => harness.disarm())
            await harness.ready()
            assert.equal(marks.length, 1, "the restart did not stop the replay")

            await harness.ready()
            assert.equal(marks.length, total)
            assert.equal((await Database.get(TimerKind.interval, "n"))?.fireAt, fireAt + 40_000)
        })
    }

    it("stops a replay $wipeTimers reaches and counts its interval", async () => {
        configure({}, { restoredTicksLimit: Infinity })
        await persist(
            new Timer({
                name: "n",
                kind: TimerKind.interval,
                code: "$testMark[n]$testMark[wiped $wipeTimers]",
                duration: 10_000,
                channelID: "chan-1",
            }),
            Date.now() - 35_000
        )
        const canceled: string[] = []
        const onCancel = ({ timer }: { timer?: Timer }) => void canceled.push(timer!.id)
        harness.ext.emitter.on(TimerEvent.timerCancel, onCancel)
        try {
            await harness.ready()
        } finally {
            harness.ext.emitter.off(TimerEvent.timerCancel, onCancel)
        }

        assert.deepEqual(marks, ["n", "wiped 1"], "4 ticks were due, and the wipe had to stop the rest")
        assert.deepEqual(canceled, ["interval:n"])
        assert.equal(harness.client.intervals.has("n"), false, "a wiped interval must not be re-armed")
        assert.equal(await Database.get(TimerKind.interval, "n"), null, "the wiped record was written back")
    })

    for (const end of ["wipe", "standDown"] as const) {
        it(`${end === "wipe" ? "still reports" : "does not report"} timersReady if ${end} ends the scan`, async () => {
            for (const name of ["a", "b", "c"]) await stored(TimerKind.timeout, 1000, -50, name)
            const { coordinator } = harness.client.timers
            const restore = coordinator.coordinateRestore.bind(coordinator)
            let ended: Promise<unknown> | undefined
            coordinator.coordinateRestore = async (...args: unknown[]) => {
                const kept = await restore(...args)
                ended ??= Promise.resolve(harness.client.timers[end]())
                return kept
            }
            const reported: unknown[] = []
            const onReady = ({ event }: { event?: unknown }) => void reported.push(event)
            harness.ext.emitter.on(TimerEvent.timersReady, onReady)
            try {
                await harness.ready()
                await ended
            } finally {
                harness.ext.emitter.off(TimerEvent.timersReady, onReady)
                delete coordinator.coordinateRestore
            }

            assert.deepEqual(reported, end === "wipe" ? [{ restored: 1, dropped: 0 }] : [])
            assert.deepEqual(marks, [], "a canceled timeout still ran")
        })
    }

    it("still reports timersReady if a wipe starts before the timers are read", async () => {
        await stored(TimerKind.timeout, 1000, -50)
        const reported: unknown[] = []
        const onReady = ({ event }: { event?: unknown }) => void reported.push(event)
        harness.ext.emitter.on(TimerEvent.timersReady, onReady)
        try {
            const booted = harness.ready()
            await Promise.all([booted, harness.client.timers.wipe()])
        } finally {
            harness.ext.emitter.off(TimerEvent.timersReady, onReady)
        }

        assert.deepEqual(reported, [{ restored: 0, dropped: 0 }])
        assert.deepEqual(marks, [])
    })

    it("does not run an overdue timeout if its timerRestore listener stands the timers down", async () => {
        for (const name of ["a", "b"]) await stored(TimerKind.timeout, 1000, -50, name)
        harness.ext.emitter.once(TimerEvent.timerRestore, () => harness.client.timers.standDown())
        await harness.ready()
        assert.deepEqual(marks, [])
    })

    it("does not restore timers that were stood down before the client was ready", async () => {
        await stored(TimerKind.timeout, 1000, -50)
        harness.client.timers.standDown()
        await harness.ready()
        assert.deepEqual(marks, [])
        assert.ok(await Database.get(TimerKind.timeout, "n"), "the record has to stay for the next startup")
    })

    it("stops a replay the script cancels partway through", async () => {
        configure({}, { restoredTicksLimit: Infinity })
        await persist(
            new Timer({
                name: "n",
                kind: TimerKind.interval,
                code: "$testMark[n]$clearInterval[n]",
                duration: 10_000,
                channelID: "chan-1",
            }),
            Date.now() - 35_000
        )
        await harness.ready()

        assert.equal(marks.length, 1, `4 ticks were due, the replay ran ${marks.length} past the cancel`)
        assert.equal(harness.client.intervals.has("n"), false, "a cancelled interval must not be re-armed")
        assert.equal(await Database.get(TimerKind.interval, "n"), null, "the cancelled record was written back")
    })

    it("resumes on the time left rather than a whole fresh tick", { timeout: 60_000 }, async () => {
        await stored(TimerKind.interval, 30_000, 5_000)
        await harness.ready()

        const fired = await waitFor(() => marks.length >= 1, 20_000)
        assert.ok(fired, "the tick was five seconds away, not 30s")
    })

    it("skips a stale tick past maxOverdue and carries on", async () => {
        configure({}, { maxOverdue: 1000, restoredTicksLimit: Infinity })
        await stored(TimerKind.interval, 60_000, -60_000)

        const restoredAt = Date.now()
        await harness.ready()

        assert.deepEqual(marks, [], "the stale tick is skipped, not replayed")
        assert.equal(harness.client.intervals.has("n"), true)

        const row = await Database.get(TimerKind.interval, "n")
        assert.ok(row!.fireAt > restoredAt, "the schedule was moved forward")
    })
})

it("resumes a late interval even if its new deadline cannot be saved", async () => {
    configure({}, { maxOverdue: 1000 })
    await stored(TimerKind.interval, 60_000, -30_000)
    patchDatabase("set", () => async () => {
        throw new Error("database is locked")
    })
    await harness.ready()

    assert.ok(harness.client.intervals.has("n"), "one failed write silenced it until the next restart")
    assert.deepEqual(marks, [])
})

describe("a name being scheduled while startup reads the old record", () => {
    for (const kind of [TimerKind.interval, TimerKind.timeout] as const) {
        it(`keeps the new ${kind} rather than the late one it replaces`, async () => {
            configure({ maxOverdue: 1000 }, { maxOverdue: 1000 })
            await stored(kind, 60_000, -30_000)
            patchDatabase("set", (real) => async (timer) => {
                await new Promise((resolve) => setTimeout(resolve, 100))
                return real(timer)
            })
            const native = kind === TimerKind.interval ? "$setInterval" : "$setTimeout"
            const scheduled = run(harness, `${native}[$testMark[new];1h;n]`)
            await new Promise((resolve) => setTimeout(resolve, 20))
            await Promise.all([harness.ready(), scheduled])

            assert.equal((await Database.get(kind, "n"))?.code, "$testMark[new]")
            assert.ok(harness.ext.timersManager.isLive(kind, "n"))
        })
    }

    it("keeps the record of a timer that starts right before the late one is deleted", async (t) => {
        configure({ maxOverdue: 1000 }, { maxOverdue: 1000 })
        await stored(TimerKind.timeout, 60_000, -30_000)
        const scheduler = harness.ext.timersManager["scheduler"]
        const wait = scheduler.waitForPendingWrites.bind(scheduler)
        const timer = new Timer({ kind: TimerKind.timeout, name: "n", code: "new", duration: 60_000 })
        let started: Promise<unknown> | undefined
        t.mock.method(scheduler, "waitForPendingWrites", async (kind: TimerKind, name: string) => {
            await wait(kind, name)
            // The new record is queued after the wait but before the deletion
            started ??= scheduler.saveAndScheduleTimer(timer, async () => ({ ran: true }))
        })
        await harness.ready()
        await started

        assert.equal((await Database.get(TimerKind.timeout, "n"))?.code, "new")
        assert.ok(harness.client.timeouts.has("n"))
    })
})

describe("a name that is already live", () => {
    it("is left to the timer holding it, row and all", async () => {
        await run(harness, "$setTimeout[$testMark[live];3600000;n]")

        // Insert the record directly to prevent scheduling from overwriting it
        const stale = new Timer({
            name: "n",
            kind: TimerKind.timeout,
            code: "$testMark[stored]",
            duration: 1000,
            channelID: "chan-1",
        })
        await persist(stale, Date.now() - 60_000)

        await harness.ready()

        assert.ok(!(await waitFor(() => marks.includes("stored"), 300)), "the stored code ran over a live timer")
        assert.equal(harness.client.timeouts.has("n"), true, "the live timer was disarmed by the restore")
        assert.ok(await Database.get(TimerKind.timeout, "n"), "and its row was thrown away")
    })
})

describe("the stored schema", () => {
    it("keeps a row with malformed variables and restores the remaining timers", async () => {
        const bad = await stored(TimerKind.timeout, 1000, -1000, "bad")
        bad.vars = { environment: { count: { $forge: "bigint", value: "invalid" } } }
        await Database.set(bad)
        await stored(TimerKind.timeout, 1000, -1000, "good")
        await harness.ready()
        assert.deepEqual(marks, ["good"])
        assert.ok(await Database.get(TimerKind.timeout, "bad"))
    })

    it("leaves a row written by a newer build alone", async () => {
        const timer = await stored(TimerKind.timeout, 3_600_000, -60_000)
        timer.version = Timer.SCHEMA_VERSION + 1
        await Database.set(timer)

        await harness.ready()

        assert.deepEqual(marks, [], "it must not be read with the wrong rules")
        assert.ok(await Database.get(TimerKind.timeout, "n"), "nor thrown away")
    })

    it("reads a row from before the schema as plain json", async () => {
        const legacy = { $forge: "date", value: "not a date" }
        const timer = new Timer({
            name: "n",
            kind: TimerKind.timeout,
            code: "$testMark[$env[cfg]]",
            duration: 1000,
            channelID: "chan-1",
        })
        timer.version = null
        timer.vars = { keywords: {}, environment: { cfg: legacy }, localFunctions: {} }
        await persist(timer, Date.now() - 1000)

        await harness.ready()

        assert.deepEqual(
            marks,
            [JSON.stringify(legacy, null, 4)],
            "a row written before the envelope existed must not be read as one"
        )
    })

    it("carries a date through the database and back", async () => {
        const when = new Date("2026-08-27T12:00:00.000Z")
        const timer = new Timer({
            name: "n",
            kind: TimerKind.timeout,
            code: "$testMark[$env[when]]",
            duration: 1000,
            channelID: "chan-1",
            vars: snapshotVars({ keywords: {}, environment: { when }, localFunctions: {} }, "test"),
        })
        await persist(timer, Date.now() - 1000)

        await harness.ready()

        assert.deepEqual(
            marks,
            [JSON.stringify(when)],
            "a Date renders quoted, a plain iso string renders bare and a raw envelope renders as an object"
        )
    })

    // Simulate an unknown timer kind from a newer release
    it("leaves a kind this build has no map for alone", async () => {
        const future = new Timer({
            name: "later",
            kind: "weekly" as never,
            code: "$testMark[later]",
            duration: 1000,
            channelID: "chan-1",
        })
        await persist(future, Date.now() - 1000)
        await stored(TimerKind.timeout, 1000, -1000)

        await harness.ready()

        assert.ok(await waitFor(() => marks.includes("n")), "one unreadable row stopped the rest of the boot")
        assert.deepEqual(marks, ["n"], "a kind with no map behind it must not be run")

        assert.equal(harness.client.timeouts.has("later"), false)
        assert.equal(harness.client.intervals.has("later"), false)
        assert.ok(await Database.get("weekly" as never, "later"), "the row was thrown away rather than left alone")
    })
})

describe("an interval stored with no duration", () => {
    it("is picked back up and keeps ticking, rather than dropped or replayed", async () => {
        await persist(
            new Timer({ name: "spin", kind: TimerKind.interval, code: "$testMark[tick]", duration: 0 }),
            Date.now() - 1000
        )

        await harness.ready()

        const ticked = await waitFor(() => marks.filter((mark) => mark === "tick").length >= 2, 2000)
        harness.disarm()

        assert.ok(ticked, `it never came back, ${marks.length} ticks ran`)
        assert.ok(await Database.get(TimerKind.interval, "spin"), "its record was thrown away")
    })
})
