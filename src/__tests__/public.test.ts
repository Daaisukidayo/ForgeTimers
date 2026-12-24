import assert from "node:assert/strict"
import { it } from "node:test"
import { Database, ForgeTimers, Timer, TimerContext, TimerEventHandler, TimerKind, TimersManager } from ".."
import { type TestHarness, useHarness } from "./support/harness"

let harness: TestHarness
useHarness((client) => (harness = client))

it("preserves the 2.0.0 distinction between clear, stop and wipe", async () => {
    const manager = harness.client.timers as TimersManager
    assert.equal(ForgeTimers.of(harness.client), harness.ext)
    const kind = TimerKind.interval
    const timer = new Timer({ kind, name: "shared", duration: 60_000, code: "hello" })
    const run = async (): Promise<void> => undefined
    await manager.start(timer, run)
    assert.equal(manager.isLive(kind, timer.name), true)
    assert.equal(manager.clear(kind, timer.name), true)
    assert.equal(await manager.exists(kind, timer.name), true)
    assert.deepEqual(await manager.stop(kind, timer.name), { cleared: false, forgotten: true })
    assert.equal(await Database.get(kind, timer.name), null)
    await Database.set(timer)
    assert.equal((await Database.delete(kind, timer.name)).affected, 1)
    await manager.start(timer, run)
    assert.equal(await manager.wipe(), 1)
    assert.deepEqual(await Database.getAll(), [])
})

it("keeps stored records when a caller uses cancelAll", async () => {
    const manager = harness.ext.timersManager
    const timer = new Timer({ kind: TimerKind.interval, name: "legacy", duration: 60000, code: "hello" })
    await manager.start(timer, async () => undefined)
    assert.equal(await manager.cancelAll(), 1)
    assert.equal(manager.isLive(timer.kind, timer.name), false)
    assert.ok(await manager.exists(timer.kind, timer.name))
})

it("has no duplicate entry points for the ForgeScript hooks", () => {
    assert.equal("loadExtension" in ForgeTimers.prototype, false)
    assert.equal("registerListener" in TimerEventHandler.prototype, false)
    assert.equal("cloneContext" in TimerContext.prototype, false)
    assert.equal("createEmptyContext" in TimerContext.prototype, false)
})
