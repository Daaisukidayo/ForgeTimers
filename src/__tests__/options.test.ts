import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"
import { attach, Database, ITestClient, marks, Timer, TimerKind, useTempHome, waitFor } from "./support/harness"
import { ForgeTimers } from ".."
import { IForgeTimersOptions, TimerEvent } from "../types"
import { Logger } from "../structures/@internal/Logger"

useTempHome("forgetimers-options")

beforeEach(async () => {
    marks.length = 0
    await Database.wipe().catch(() => undefined)
})

/** Starts an extension and restores the timers that `seed` stores. `said` holds the warnings logged while it opened. */
async function boots(
    options: IForgeTimersOptions,
    seed: (harness: ITestClient) => Promise<void> = async () => undefined
) {
    const said: string[] = []
    const warn = Logger.warn

    Logger.warn = (...args: unknown[]) => said.push(args.join(" "))

    let harness: ITestClient
    try {
        harness = attach(new ForgeTimers(options))
        assert.equal(await harness.ext.ready, true, "the extension refused to open at all")
    } finally {
        Logger.warn = warn
    }

    harness.channels.set("chan-1", { id: "chan-1" })
    await Database.wipe()
    await seed(harness)
    await harness.ready()

    return { said, harness }
}

const late = (name: string, lateBy: number) =>
    Object.assign(
        new Timer({ name, kind: TimerKind.timeout, code: `$testMark[${name}]`, duration: 60_000, channelID: "chan-1" }),
        { fireAt: Date.now() - lateBy }
    )

const behind = (name: string, duration: number, lateBy: number) =>
    Object.assign(
        new Timer({ name, kind: TimerKind.interval, code: "$testMark[tick]", duration, channelID: "chan-1" }),
        { fireAt: Date.now() - lateBy }
    )

const ticks = () => marks.filter((mark) => mark === "tick").length

describe("a config nobody meant to write", () => {
    it("names the backends when asked for one that does not exist", async () => {
        const { said, harness } = await boots({ storage: "postgres" as never })

        assert.ok(
            said.some((line) => line.includes("postgres") && line.includes("not a backend")),
            `nothing was said about it: ${said}`
        )
        harness.disarm()
    })

    for (const options of [{ migrateFrom: "sqlite" }, { storage: "sqlite", migrateFrom: "forgedb" }]) {
        it(`keeps timers persistent with ${JSON.stringify(options)}`, async () => {
            const { said } = await boots(options as never)

            assert.ok(said.some((line) => line.includes("sqlite") && line.includes("not a backend")))
        })
    }

    it("says a negative maxOverdue is ignored, and runs the late timer", async () => {
        const { said, harness } = await boots({ timeoutConfig: { maxOverdue: -5 } }, async () => {
            await Database.set(late("n", 1000))
        })

        assert.ok(
            said.some((line) => line.includes("timeoutConfig.maxOverdue") && line.includes("ignored")),
            `nothing was said about it: ${said}`
        )
        assert.ok(await waitFor(() => marks.includes("n")), "a limit nobody can mean dropped the timer")

        harness.disarm()
    })

    it("leaves a zero maxOverdue alone, which is the documented no limit", async () => {
        const { said, harness } = await boots({ timeoutConfig: { maxOverdue: 0 } }, async () => {
            await Database.set(late("n", 1000))
        })

        assert.deepEqual(said, [], `0 is a real setting, not a mistake: ${said}`)
        assert.ok(await waitFor(() => marks.includes("n")), "a timer past a limit of none was dropped")

        harness.disarm()
    })

    it("points a negative tick limit at Infinity, and replays nothing meanwhile", async () => {
        const { said, harness } = await boots({ intervalConfig: { restoredTicksLimit: -1 } }, async () => {
            await Database.set(behind("b", 1000, 4500))
        })

        assert.ok(
            said.some((line) => line.includes("restoredTicksLimit") && line.includes("Infinity")),
            `nothing was said about it: ${said}`
        )
        assert.ok(!(await waitFor(() => ticks() > 0, 200)), "a negative limit replayed ticks")

        harness.disarm()
    })

    it("reviews a cron's config too, which it used to skip over entirely", async () => {
        const { said, harness } = await boots({ cronConfig: { maxOverdue: -5, restoredTicksLimit: -1 } })

        assert.ok(
            said.some((line) => line.includes("cronConfig.maxOverdue") && line.includes("ignored")),
            `a negative maxOverdue went unmentioned: ${said}`
        )
        assert.ok(
            said.some((line) => line.includes("cronConfig.restoredTicksLimit") && line.includes("Infinity")),
            `a negative tick limit went unmentioned: ${said}`
        )

        harness.disarm()
    })

    it("replays every missed tick at Infinity", async () => {
        const { harness } = await boots({ intervalConfig: { restoredTicksLimit: Infinity } }, async () => {
            await Database.set(behind("b", 1000, 4500))
        })

        assert.ok(await waitFor(() => ticks() >= 5), `replayed ${ticks()} of the 5 missed ticks`)
        harness.disarm()
    })

    it("drops the fraction of a limit that is not a whole number", async () => {
        const { harness } = await boots({ intervalConfig: { restoredTicksLimit: 2.7 } }, async () => {
            await Database.set(behind("b", 1000, 4500))
        })

        // Check before the next live tick can be mistaken for a replay
        assert.equal(ticks(), 2, "2.7 replays 2")

        harness.disarm()
    })

    it("names an event nobody emits, and ForgeScript stops the boot over it", () => {
        const said: string[] = []
        const warn = Logger.warn

        Logger.warn = (...args: unknown[]) => said.push(args.join(" "))

        try {
            assert.throws(() => attach(new ForgeTimers({ events: ["timerFires" as TimerEvent] })), /not supported/)
        } finally {
            Logger.warn = warn
        }

        assert.ok(
            said.some((line) => line.includes("timerFires") && line.includes("not a timer event")),
            `the boot died without saying which event was wrong: ${said}`
        )
    })

    it("takes persist as written, so a string is not an off switch", async () => {
        const { harness } = await boots({ timeoutConfig: { persist: "false" as never } }, async () => {
            await Database.set(late("n", 1000))
        })

        assert.ok(await waitFor(() => marks.includes("n")), 'persist: "false" is a truthy string, not false')
        harness.disarm()
    })
})
