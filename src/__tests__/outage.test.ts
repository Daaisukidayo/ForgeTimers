import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
    Database,
    marks,
    patchDatabase,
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

/** Takes a call away the way a connection dropped after startup would. */
function breaks(...calls: Parameters<typeof patchDatabase>[0][]) {
    for (const call of calls) {
        patchDatabase(call, () => async () => {
            throw new Error(`the database went away (${call})`)
        })
    }
}

const timer = (name: string, kind: GapKind = TimerKind.timeout, duration = 50) =>
    new Timer({ name, kind, code: `$testMark[${name}]`, duration, channelID: "chan-1" })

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
})

describe("a database that fails after startup", () => {
    it("keeps running a timer it could not write down", async () => {
        breaks("set")

        assert.equal(await run(harness, "$setTimeout[$testMark[unsaved];50;n]"), "")
        assert.ok(harness.client.timeouts.has("n"), "a failed write must not cost the live timer")
        assert.ok(await waitFor(() => marks.includes("unsaved")), "the timer never ran")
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

        assert.equal(await run(harness, "$wipeTimers"), "2")
        assert.equal(harness.client.timeouts.size, 0)
        assert.equal(harness.client.intervals.size, 0)
    })

    it("boots without restoring anything when the timers cannot be read", async () => {
        await persist(timer("n", TimerKind.timeout, 60_000), Date.now() - 1000)
        breaks("getAll")

        await harness.ready()

        assert.deepEqual(marks, [], "a timer was restored out of a read that failed")
        assert.equal(harness.client.timeouts.size, 0)

        assert.ok(await Database.get(TimerKind.timeout, "n"), "the record was dropped over a failed read")
    })
})
