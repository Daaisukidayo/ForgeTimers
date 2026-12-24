import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { attach, useTempHome } from "./support/harness"
import { ForgeTimers } from ".."
import { Logger } from "../structures/@internal/Logger"
import { ITimerEventPayload, TimerEvent } from "../types"

useTempHome("forgetimers-storage")

/** Subscribe before `attach()` initializes the extension and opens storage. */
function watching(ext: ForgeTimers, event: TimerEvent) {
    const seen: ITimerEventPayload[] = []
    ext.emitter.on(event, (payload) => seen.push(payload))

    return seen
}

/**
 * Test missing dependencies first. Once ForgeDBStore is cached, blocking ForgeDB has no effect.
 */
describe("the storage being opened", () => {
    it("reports one it could not open, and why", async () => {
        const resolve = require("node:module")._resolveFilename

        require("node:module")._resolveFilename = function (request: string, ...rest: unknown[]) {
            if (request === "@tryforge/forge.db") {
                throw Object.assign(new Error(`Cannot find module '${request}'`), { code: "MODULE_NOT_FOUND" })
            }
            return resolve.call(this, request, ...rest)
        }

        const ext = new ForgeTimers()
        const connected = watching(ext, TimerEvent.databaseConnect)
        const failed = watching(ext, TimerEvent.databaseFail)
        const harness = attach(ext)

        try {
            assert.equal(await harness.ext.ready, false, "a missing backend must not reject the boot")
            assert.deepEqual(connected, [], "nothing opened, so nothing may say it did")
            assert.equal(failed.length, 1, "the failure went unreported")

            const reason = failed[0].event?.failReason
            assert.match(`${reason}`, /could not be opened/, `no reason given: ${reason}`)
        } finally {
            require("node:module")._resolveFilename = resolve
            harness.disarm()
        }
    })

    it("reports that it opened", async () => {
        const ext = new ForgeTimers()
        const connected = watching(ext, TimerEvent.databaseConnect)
        const failed = watching(ext, TimerEvent.databaseFail)
        const harness = attach(ext)

        try {
            assert.equal(await harness.ext.ready, true)
            assert.equal(connected.length, 1, "the open went unreported")
            assert.deepEqual(failed, [], "nothing failed, so nothing may say so")
        } finally {
            harness.disarm()
        }
    })

    it("opens even if it could not rename old timers", async (t) => {
        const { ForgeDBStore } = require("../structures/stores/ForgeDBStore")
        t.mock.method(ForgeDBStore.prototype, "upgrade", () => Promise.reject(new Error("the disk is full")))
        const warn = t.mock.method(Logger, "warn", () => undefined)
        const harness = attach(new ForgeTimers())

        try {
            assert.equal(await harness.ext.ready, true)
            assert.match(warn.mock.calls.map((call) => call.arguments.join(" ")).join(), /rename.*the disk is full/)
        } finally {
            harness.disarm()
        }
    })
})
