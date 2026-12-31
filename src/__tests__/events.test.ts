import { ForgeFunction } from "@tryforge/forgescript"
import assert from "node:assert/strict"
import { before, describe, it } from "node:test"
import {
    apiError,
    Database,
    marked,
    marks,
    patchDatabase,
    persist,
    run,
    TestHarness,
    Timer,
    TimerKind,
    useHarness,
    waitFor,
} from "./support/harness"
import { TimerEvent } from "../types"

let harness: TestHarness

useHarness((booted) => (harness = booted), {
    options: { events: Object.values(TimerEvent), timeoutConfig: { maxOverdue: 1000 } },
    setup: (booted) => {
        for (const event of Object.values(TimerEvent)) {
            booted.ext.commands.add({ type: event, code: `$testMark[${event}:$timerData[name]:$timerData[kind]]` })
        }

        booted.ext.commands.add({ type: TimerEvent.timerDrop, code: "$testMark[why:$eventData[dropReason]]" })
        booted.ext.commands.add({ type: TimerEvent.timerDrop, code: "$testMark[all:$eventData]" })
    },
})

const QUIET = 250

const droppedBecause = () => marks.find((mark) => mark.startsWith("why:"))?.slice("why:".length)

/** Creates an overdue record within the configured `maxOverdue` limit. */
const overdue = (name: string, code = "$testMark[ran]", extra: Record<string, unknown> = {}) =>
    persist(
        new Timer({ name, kind: TimerKind.timeout, code, duration: 3_600_000, channelID: "chan-1", ...extra }),
        Date.now() - 100
    )

describe("an event named as a plain string", () => {
    it("is listened to, and its command runs", async () => {
        harness.ext.commands.add({ type: "timerStart", code: "$testMark[from-a-string]" })

        await run(harness, "$setTimeout[$testMark[x];1h;plain]")

        assert.ok(await marked("from-a-string"), "a command registered with a string never ran")
    })
})

describe("startup finishing", () => {
    it("counts what it kept and what it threw away", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        })

        // Within the one-second limit
        await overdue("kept")
        // One hour overdue
        await persist(
            new Timer({ name: "stale", kind: TimerKind.timeout, code: "x", duration: 3_600_000, channelID: "chan-1" }),
            Date.now() - 3_600_000
        )

        await harness.ready()

        assert.ok(await marked("ready:1:1"), `wrong tally: ${marks.filter((mark) => mark.startsWith("ready:"))}`)
    })

    it("counts a timer pruned for a guild it left as dropped", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        })
        harness.ext.options.pruneUnknownGuilds = true
        await overdue("elsewhere", "$testMark[ran]", { guildID: "g-gone" })

        await harness.ready()

        assert.ok(await marked("ready:0:1"), `wrong tally: ${marks.filter((mark) => mark.startsWith("ready:"))}`)
    })

    it("still fires when there was nothing stored at all", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        })

        await harness.ready()

        assert.ok(await marked("ready:0:0"), "a first boot has to reach the event too")
    })
})

describe("the options a timer carries", () => {
    it("reaches a listening command through $timerData", async () => {
        harness.ext.commands.add({ type: TimerEvent.timerStart, code: "$testMark[cfg:$timerData[config]]" })

        await run(harness, "$setInterval[$testMark[x];1h;beat;false;;5]")
        assert.ok(await waitFor(() => marks.some((mark) => mark.startsWith("cfg:"))), "no event carried the options")

        const cfg = marks.find((mark) => mark.startsWith("cfg:"))!.slice("cfg:".length)
        assert.deepEqual(JSON.parse(cfg), { persist: false, restoredTicksLimit: 5 })
    })
})

describe("holding a timer", () => {
    it("reports the hold and the release, each about its own timer", async () => {
        await run(harness, "$setTimeout[x;1h;held]")

        assert.equal(await run(harness, "$pauseTimer[timeout;held]"), "true")
        assert.ok(await marked(`${TimerEvent.timerPause}:held:timeout`), "pausing went unreported")

        assert.equal(await run(harness, "$resumeTimer[timeout;held]"), "true")
        assert.ok(await marked(`${TimerEvent.timerResume}:held:timeout`), "resuming went unreported")
    })

    it("reports nothing when there was nothing to hold or release", async () => {
        await run(harness, "$setTimeout[x;1h;running]")

        assert.equal(await run(harness, "$resumeTimer[timeout;running]"), "false", "it was never held")
        assert.equal(await run(harness, "$pauseTimer[timeout;missing]"), "false", "and this one does not exist")

        assert.ok(!marks.some((mark) => mark.startsWith(TimerEvent.timerResume)), `it said ${marks}`)
        assert.ok(!marks.some((mark) => mark.startsWith(TimerEvent.timerPause)), `it said ${marks}`)
    })
})

describe("$oldTimer and $newTimer", () => {
    it("show a tick moving the deadline on", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerFire,
            code: "$testMark[tick:$oldTimer[fireAt]:$newTimer[fireAt]]",
        })

        await run(harness, "$setInterval[x;60;beat]")

        assert.ok(await waitFor(() => marks.some((mark) => mark.startsWith("tick:"))), `nothing ticked: ${marks}`)

        const [, before, after] = marks.find((mark) => mark.startsWith("tick:"))!.split(":")
        assert.ok(Number(after) > Number(before), `the deadline did not move: ${before} then ${after}`)
        // A tick that is late by a whole period skips it
        assert.equal((Number(after) - Number(before)) % 60, 0, "it moved by something other than whole ticks")
    })

    it("keep showing the tick that fired while later ticks move the timer on", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerFire,
            code: "$if[$timerData[name]==late;$let[at;$timerData[fireAt]]$wait[200]$testMark[late:$get[at]:$timerData[fireAt]]]",
        })

        await run(harness, "$setInterval[x;50;late]")

        assert.ok(await waitFor(() => marks.some((mark) => mark.startsWith("late:"))), `nothing ticked: ${marks}`)
        harness.disarm()

        // Wait for pending event handlers before the next test
        const count = (prefix: string) => marks.filter((mark) => mark.startsWith(prefix)).length
        await waitFor(() => count("late:") === count(`${TimerEvent.timerFire}:late:`))

        const [, before, after] = marks.find((mark) => mark.startsWith("late:"))!.split(":")
        assert.equal(after, before, "the event's timer changed under it")
    })

    it("show a hold freezing the timer and a release starting it again", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerPause,
            code: "$testMark[held:$oldTimer[paused]:$newTimer[paused]]",
        })
        harness.ext.commands.add({
            type: TimerEvent.timerResume,
            code: "$testMark[freed:$oldTimer[paused]:$newTimer[paused]]",
        })

        await run(harness, "$setTimeout[x;1h;n]")

        await run(harness, "$pauseTimer[timeout;n]")
        assert.ok(await marked("held:false:true"), `the hold read wrong: ${marks}`)

        await run(harness, "$resumeTimer[timeout;n]")
        assert.ok(await marked("freed:true:false"), `the release read wrong: ${marks}`)
    })

    it("show no old timer for one that has just started", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerStart,
            code: "$testMark[fresh:<$oldTimer[name]>:$newTimer[name]]",
        })

        await run(harness, "$setTimeout[x;1h;born]")

        assert.ok(await marked("fresh:<>:born"), `a timer with no before read wrong: ${marks}`)
    })
})

describe("$timerData", () => {
    const readingWith = (code: string) => {
        harness.ext.commands.add({ type: TimerEvent.timerStart, code: `$testMark[read:${code}]` })
        return async () => {
            await run(harness, "$setTimeout[$testMark[x];1h;reminder]")
            await waitFor(() => marks.some((mark) => mark.startsWith("read:")))
            return marks.find((mark) => mark.startsWith("read:"))!.slice("read:".length)
        }
    }

    it("reads one property of the timer the event is about", async () => {
        assert.equal(
            await readingWith("$timerData[name]/$timerData[kind]/$timerData[channelID]")(),
            "reminder/timeout/chan-1"
        )
    })

    it("hands back every property at once when asked for none", async () => {
        const whole = JSON.parse(await readingWith("$timerData")())
        assert.equal(whole.name, "reminder")
        assert.equal(whole.kind, "timeout")
        assert.ok(whole.fireAt > Date.now(), "the deadline has to be carried too")
    })

    it("keeps the timer off the environment entirely", async () => {
        harness.ext.commands.add({ type: TimerEvent.timerStart, code: "$testMark[env:<$env[timer]>]" })

        await run(harness, "$setTimeout[$testMark[x];1h;reminder]")

        // The timer context keeps code and captured variables inaccessible through $env
        assert.ok(await marked("env:<>"), `the timer leaked into the environment: ${marks}`)
    })

    it("reads the timer while $eventData reads the reason it was dropped", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerDrop,
            code: "$testMark[both:$timerData[name]:$eventData[dropReason]]",
        })

        await persist(
            new Timer({ name: "expired", kind: TimerKind.timeout, code: "x", duration: 1000, channelID: "chan-1" }),
            Date.now() - 60_000
        )
        await harness.ready()

        assert.ok(
            await waitFor(() => marks.some((mark) => mark.startsWith("both:expired:") && mark.includes("overdue"))),
            `the timer and the reason must both come through: ${marks.filter((m) => m.startsWith("both:"))}`
        )
    })

    it("reads how late a restored timer was, alongside the timer itself", async () => {
        harness.ext.commands.add({
            type: TimerEvent.timerRestore,
            code: "$testMark[late:$timerData[name]:$eventData[overdueBy]]",
        })

        await overdue("tardy")
        await harness.ready()

        const seen = await waitFor(() => marks.some((mark) => /^late:tardy:\d+$/.test(mark)))
        assert.ok(seen, `no overdue reading came through: ${marks.filter((mark) => mark.startsWith("late:"))}`)
    })

    it("reads empty in an event that is about no single timer", async () => {
        harness.ext.commands.add({ type: TimerEvent.timersReady, code: "$testMark[noTimer:<$timerData[name]>]" })

        await harness.ready()

        assert.ok(await marked("noTimer:<>"), `timersReady carries no timer: ${marks}`)
    })
})

describe("a timer being scheduled", () => {
    it("reports the timer it just took on", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;reminder]")

        assert.ok(await marked(`${TimerEvent.timerStart}:reminder:timeout`))
    })

    it("reports an interval as an interval", async () => {
        await run(harness, "$setInterval[$testMark[ran];1h;beat]")

        assert.ok(await marked(`${TimerEvent.timerStart}:beat:interval`))
    })
})

describe("a timer going off", () => {
    it("reports a timeout that ran", async () => {
        await run(harness, "$setTimeout[$testMark[ran];50;quick]")

        assert.ok(await marked(`${TimerEvent.timerFire}:quick:timeout`))
    })

    it("reports every tick of an interval", async () => {
        await run(harness, "$setInterval[$testMark[tick];50;beat]")

        assert.ok(await waitFor(() => marks.filter((m) => m.startsWith(TimerEvent.timerFire)).length >= 2))
    })
})

describe("a timer being cancelled", () => {
    it("reports one that was running", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;reminder]")
        await run(harness, "$clearTimeout[reminder]")

        assert.ok(await marked(`${TimerEvent.timerCancel}:reminder:timeout`))
    })

    it("reports each one $wipeTimers took down", async () => {
        await run(harness, "$setTimeout[x;1h;paused]$pauseTimer[timeout;paused]")
        await run(harness, "$setTimeout[$testMark[ran];1h;first]$setInterval[$testMark[tick];1h;second]")
        marks.length = 0

        assert.equal(await run(harness, "$wipeTimers"), "2")
        assert.deepEqual(await Database.getAll(), [])

        assert.ok(await marked(`${TimerEvent.timerCancel}:first:timeout`))
        assert.ok(await marked(`${TimerEvent.timerCancel}:second:interval`))
        assert.ok(!marks.includes(`${TimerEvent.timerCancel}:paused:timeout`))
    })

    it("says nothing when there was nothing to cancel", async () => {
        await run(harness, "$clearTimeout[ghost]")

        assert.ok(!(await waitFor(() => marks.length > 0, QUIET)), `nothing was cancelled, yet: ${marks}`)
    })
})

describe("a restart", () => {
    it("reports what it picked back up", async () => {
        await persist(
            new Timer({
                name: "survivor",
                kind: TimerKind.timeout,
                code: "$testMark[ran]",
                duration: 3_600_000,
                channelID: "chan-1",
            })
        )

        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerRestore}:survivor:timeout`))
    })

    it("reports a timeout that came due while it was down as fired", async () => {
        const due = new Timer({
            name: "overdue",
            kind: TimerKind.timeout,
            code: "$testMark[ran]",
            duration: 500,
            channelID: "chan-1",
        })

        await persist(due, Date.now() - 100)
        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerRestore}:overdue:timeout`))
        assert.ok(await marked(`${TimerEvent.timerFire}:overdue:timeout`))
    })

    it("reports what it threw away, and why", async () => {
        const late = new Timer({
            name: "expired",
            kind: TimerKind.timeout,
            code: "$testMark[ran]",
            duration: 1000,
            channelID: "chan-1",
        })

        await persist(late, Date.now() - 60_000)
        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerDrop}:expired:timeout`))
        assert.ok(
            marks.some((mark) => mark.startsWith("why:") && mark.includes("overdue")),
            `the reason never reached the command: ${marks}`
        )
        assert.equal(await Database.get(TimerKind.timeout, "expired"), null)
    })
})

describe("the reason a timer was dropped", () => {
    it("says nothing about a gone target, because that one fires instead of dropping", async () => {
        await overdue("orphaned")
        harness.channelError = apiError(404, 10003, "Unknown Channel")

        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerFire}:orphaned:timeout`), "a missing channel stopped the run")
        assert.equal(droppedBecause(), undefined, `it was dropped after all: ${droppedBecause()}`)
    })

    it("says the code no longer compiles", async () => {
        await overdue("broken", "$if[")

        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerDrop}:broken:timeout`))
        assert.match(droppedBecause() ?? "", /compiles/)
    })

    it("says persist is off", async () => {
        harness.ext.options.timeoutConfig = { persist: false }
        await overdue("unwanted")

        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerDrop}:unwanted:timeout`))
        assert.match(droppedBecause() ?? "", /persist is off/)
    })

    it("says the guild is not one this process is in", async () => {
        harness.ext.options.pruneUnknownGuilds = true
        await overdue("elsewhere", "$testMark[ran]", { guildID: "g-gone" })

        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerDrop}:elsewhere:timeout`))
        assert.match(droppedBecause() ?? "", /not one this process is in/)
    })

    it("says the bot stopped while it was running", async () => {
        await overdue("interrupted", "$djsEval[ctx.client.timers.standDown()]")
        await harness.ready()
        assert.equal(droppedBecause(), undefined, `it was dropped before its run: ${droppedBecause()}`)

        harness.disarm()
        await harness.ready()

        const dropped = `${TimerEvent.timerDrop}:interrupted:timeout`
        assert.ok(await marked(dropped))
        assert.equal(marks.filter((mark) => mark === dropped).length, 1)
        assert.match(droppedBecause() ?? "", /stopped while it was running/)
    })
})

describe("a cancelled timer with no record behind it", () => {
    before(() =>
        harness.ext.commands.add({ type: TimerEvent.timerCancel, code: "$testMark[left:$timerData[timeLeft]]" })
    )

    it("hands the command every property while the row is there", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;full]")
        await run(harness, "$clearTimeout[full]")

        assert.ok(await waitFor(() => marks.some((mark) => /^left:\d+$/.test(mark))), `no timeLeft: ${marks}`)
    })

    it("reports the row a write still in flight leaves behind", async () => {
        harness.ext.commands.add({ type: TimerEvent.timerCancel, code: "$testMark[cancelled:$timerData[paused]]" })
        await run(harness, "$setTimeout[$testMark[ran];1h;slow]")

        patchDatabase("set", (real) => async (timer) => {
            await new Promise((r) => setTimeout(r, 100))
            await real(timer)
        })

        const manager = harness.ext.timersManager
        const paused = manager.pause(TimerKind.timeout, "slow")
        await manager.stop(TimerKind.timeout, "slow")
        await paused

        assert.ok(await marked("cancelled:true"), `it reported the row from before the hold: ${marks}`)
    })

    it("leaves the row of a timer scheduled again under the name while the cancel waits", async () => {
        harness.ext.commands.add({ type: TimerEvent.timerCancel, code: "$testMark[cancelled]" })
        await run(harness, "$setTimeout[$testMark[ran];1h;again]")

        patchDatabase("set", (real) => async (timer) => {
            await new Promise((r) => setTimeout(r, 100))
            await real(timer)
        })

        const manager = harness.ext.timersManager
        const paused = manager.pause(TimerKind.timeout, "again")
        const stopped = manager.stop(TimerKind.timeout, "again")
        await run(harness, "$setTimeout[$testMark[ran];2h;again]")
        await Promise.all([paused, stopped])

        assert.ok(await Database.get(TimerKind.timeout, "again"), "the cancel deleted the timer scheduled after it")
    })

    it("reports the stored timer instead of a stub when the row could not be deleted", async () => {
        harness.ext.commands.add({ type: TimerEvent.timerCancel, code: "$testMark[lost:$timerData[channelID]]" })
        await run(harness, "$setTimeout[$testMark[ran];1h;stuck]")

        patchDatabase("delete", () => async () => {
            throw new Error("the database went away")
        })
        assert.equal(await run(harness, "$clearTimeout[stuck]"), "true")

        assert.ok(
            await waitFor(() => marks.some((mark) => mark.startsWith("lost:")), 2000),
            "the cancel went unreported"
        )
        assert.ok(marks.includes("lost:chan-1"), `it reported a bare stub: ${marks}`)
    })

    it("still reports one whose row is already gone, by name alone", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;orphan]")
        await Database.delete(TimerKind.timeout, "orphan")
        marks.length = 0

        await run(harness, "$clearTimeout[orphan]")

        assert.ok(await marked(`${TimerEvent.timerCancel}:orphan:timeout`), "the cancel went unreported")
        // Only the timer identity remains available for the event
        assert.ok(await marked("left:0"), `it claimed to know a deadline it never read: ${marks}`)
    })
})

describe("a timer whose code fails", () => {
    const failed = (name: string) => marks.find((mark) => mark.startsWith(`err:${name}:`))

    before(() => {
        harness.ext.commands.add({
            type: TimerEvent.timerError,
            code: "$testMark[err:$timerData[name]:$eventData[errorMessage]]",
        })

        new ForgeFunction({ name: "testFails", code: "$sum[x;1]" }).populate()
        new ForgeFunction({ name: "testThrows", code: "$testBoom" }).populate()
    })

    const FAILING = {
        "throws, which is how a discord api error arrives": "$testBoom",
        "fails inside a custom function": "$testFails",
        "throws inside a custom function": "$testThrows",
        "fails inside a custom function, inside another function": "$if[1==1;$testFails]",
        "fails while handling an error": "$try[$testFails;$testThrows]",
        "fails while its background code goes on": "$async[$loop[300;$testMark[behind]]]$sum[x;1]",
    }

    for (const [what, code] of Object.entries(FAILING)) {
        it(`is reported when it ${what}, scheduled in this run`, async () => {
            await run(harness, `$setTimeout[${code}$testMark[went on];20;live]`)

            assert.ok(await waitFor(() => !!failed("live"), 2000), `no timerError: ${marks}`)
            assert.notEqual(failed("live"), "err:live:", "the error message was left out")
            assert.ok(!marks.includes("went on"), "the code was not stopped, so there was nothing to report")
        })

        it(`is reported when it ${what}, after a restart`, async () => {
            await overdue("restored", `${code}$testMark[went on]`)
            await harness.ready()

            assert.ok(await waitFor(() => !!failed("restored"), 2000), `no timerError: ${marks}`)
            assert.notEqual(failed("restored"), "err:restored:", "the error message was left out")
        })
    }

    const QUIETLY = {
        "was silenced": "$#sum[x;1]",
        "was caught, and the code stopped itself later": "$try[$testFails]$stop",
        "was caught, and the catch code stopped it": "$try[$testFails;$testMark[handled]$stop]",
        "was caught inside another function, and the catch code stopped it": "$if[1==1;$try[$testFails;$stop]]",
        "came from a silenced custom function": "$#testFails",
        "was thrown in the background, and the code itself went through": "$async[$testBoom]",
        "came from the background, and the code stopped itself": "$async[$sum[x;1]]$onlyIf[1==2]",
        "came from a custom function in the background, and the code stopped itself": "$async[$testFails]$onlyIf[1==2]",
        "came from a silenced custom function, inside another function": "$if[1==1;$#testFails]",
    }

    for (const [what, code] of Object.entries(QUIETLY)) {
        it(`is not reported when the error ${what}`, async () => {
            await run(harness, `$setTimeout[$testMark[live ran]${code};20;live]`)
            await overdue("restored", `$testMark[restored ran]${code}`)
            await harness.ready()

            assert.ok(await marked("live ran"), "the one from this run never ran")
            assert.ok(await marked("restored ran"), "the restored one never ran")
            assert.ok(!(await waitFor(() => !!failed("live") || !!failed("restored"), QUIET)), `it reported ${marks}`)
        })
    }

    it("is reported for a timer scheduled from another's background code", async () => {
        await run(harness, "$setTimeout[$async[$setTimeout[$testBoom;20;inner]];20;outer]")

        assert.ok(await waitFor(() => !!failed("inner"), 2000), `no timerError: ${marks}`)
        assert.equal(failed("outer"), undefined)
    })

    it("is not reported for a run made by hand, or a command retrying it would never stop", async () => {
        await run(harness, "$setTimeout[$testMark[ran]$sum[x;1];1h;byHand]")

        assert.equal(await run(harness, "$executeTimer[timeout;byHand]"), "true")
        assert.ok(await marked("ran"), "the stored code never ran")
        assert.ok(!(await waitFor(() => !!failed("byHand"), QUIET)), `it reported ${marks}`)
    })

    it("is reported for a missed tick replayed after a restart", async () => {
        const config = { restoredTicksLimit: 1 }
        await persist(
            new Timer({ name: "missed", kind: TimerKind.interval, code: "$sum[x;1]", duration: 3_600_000, config }),
            Date.now() - 100
        )
        await harness.ready()

        assert.ok(await waitFor(() => !!failed("missed"), 2000), `no timerError: ${marks}`)
    })

    it("is reported about the tick that failed, not the one the timer has moved on to", async () => {
        for (const type of [TimerEvent.timerFire, TimerEvent.timerError]) {
            harness.ext.commands.add({ type, code: `$testMark[${type} at:$timerData[fireAt]]` })
        }
        await run(harness, "$setInterval[$wait[180]$sum[x;1];50;slow]")

        const at = (type: TimerEvent) => marks.find((mark) => mark.startsWith(`${type} at:`))?.split(":")[1]
        assert.ok(await waitFor(() => !!at(TimerEvent.timerFire) && !!at(TimerEvent.timerError), 2000), "nothing came")
        harness.disarm()

        assert.equal(at(TimerEvent.timerError), at(TimerEvent.timerFire))

        // Wait for pending ticks before the next test
        await new Promise((r) => setTimeout(r, QUIET))
    })

    it("is reported with the error, when it was scheduled in this run", async () => {
        await run(harness, "$setTimeout[$sum[x;1];20;live]")

        assert.ok(await waitFor(() => !!failed("live"), 2000), `no timerError: ${marks}`)
        assert.notEqual(failed("live"), "err:live:", "the error message was left out")
    })

    it("is reported when it was picked back up after a restart", async () => {
        await overdue("restored", "$sum[x;1]")
        await harness.ready()

        assert.ok(await waitFor(() => !!failed("restored"), 2000), `no timerError: ${marks}`)
    })

    it("is not reported when the code went through", async () => {
        await run(harness, "$setTimeout[$testMark[fine];20;fine]")
        assert.ok(await waitFor(() => marks.includes("fine"), 2000), "it never ran")

        assert.ok(
            !(await waitFor(() => marks.some((mark) => mark.startsWith(TimerEvent.timerError)), QUIET)),
            `a run that went through was reported as failing: ${marks}`
        )
    })
})

describe("a timer run by hand", () => {
    it("is not reported, since nothing about the timer went off", async () => {
        await run(harness, "$setTimeout[$testMark[ran];1h;byHand]")

        assert.equal(await run(harness, "$executeTimer[timeout;byHand]"), "true")
        assert.ok(await waitFor(() => marks.includes("ran"), 2000), "the stored code never ran")

        // Allow time for asynchronous handlers before checking that no event fired
        assert.ok(
            !(await waitFor(() => marks.some((mark) => mark.startsWith(TimerEvent.timerFire)), QUIET)),
            `a hand run was reported as the timer firing: ${marks}`
        )
    })
})

describe("what an event added", () => {
    it("comes back whole as json when no property is named", async () => {
        await overdue("broken", "$if[")
        await harness.ready()

        assert.ok(await marked(`${TimerEvent.timerDrop}:broken:timeout`))

        const whole = marks.find((mark) => mark.startsWith("all:"))
        assert.ok(whole, `the bare form never marked: ${marks}`)
        assert.match(JSON.parse(whole.slice("all:".length)).dropReason, /compiles/)
    })
})
