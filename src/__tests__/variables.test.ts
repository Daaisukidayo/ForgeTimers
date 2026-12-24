import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Compiler, Context, FunctionManager, Logger, NativeFunction } from "@tryforge/forgescript"
import type { IPersistedLocalFunction } from "../structures"
import {
    Database,
    marked,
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

/** Values recorded by each tick in execution order. */
const ticks = () => marks.filter((mark) => mark.startsWith("saw:"))

describe("what a timer writes to its own variables", () => {
    it("never reaches the script that scheduled it", async () => {
        await run(
            harness,
            "$let[note;before]$setTimeout[$let[note;after]$testMark[saw:$get[note]];40;t]$testMark[outer:$get[note]]"
        )

        assert.ok(await marked("saw:after"), "a timer has to see its own write")
        assert.ok(marks.includes("outer:before"), `the write escaped into the scheduling script: ${marks}`)
    })

    it("never reaches the next tick of an interval", async () => {
        await run(harness, "$let[note;before]$setInterval[$testMark[saw:$get[note]]$let[note;after];50;beat]")

        assert.ok(await waitFor(() => ticks().length >= 3), "the interval never ticked enough to tell")
        assert.deepEqual(ticks().slice(0, 3), ["saw:before", "saw:before", "saw:before"], "a tick inherited a write")
    })

    it("never reaches the row the timer is stored in", async () => {
        await run(harness, "$let[note;before]$setInterval[$testMark[saw:$get[note]]$let[note;after];50;beat]")
        assert.ok(await waitFor(() => ticks().length >= 2))

        const row = await Database.get(TimerKind.interval, "beat")
        assert.equal(row!.vars!.keywords!.note, "before", "the stored snapshot was written over by a tick")
    })

    it("never reaches the next tick after a restart either", async () => {
        const beat = new Timer({
            name: "beat",
            kind: TimerKind.interval,
            code: "$testMark[saw:$get[note]]$let[note;after]",
            duration: 50,
            channelID: "chan-1",
            vars: { keywords: { note: "before" }, environment: {}, localFunctions: {} },
        })
        beat.version = Timer.SCHEMA_VERSION
        await persist(beat, Date.now() + 50)

        await harness.ready()

        assert.ok(await waitFor(() => ticks().length >= 3), "the restored interval never ticked enough to tell")
        assert.deepEqual(ticks().slice(0, 3), ["saw:before", "saw:before", "saw:before"], "a tick inherited a write")

        const row = await Database.get(TimerKind.interval, "beat")
        assert.equal(row!.vars!.keywords!.note, "before", "the stored snapshot was written over by a tick")
    })
})

describe("the local functions of a restored interval", () => {
    const tickThrice = async (code: string, localFunctions: Record<string, IPersistedLocalFunction>) => {
        await persist(
            new Timer({
                name: "beat",
                kind: TimerKind.interval,
                code,
                duration: 50,
                channelID: "chan-1",
                vars: { localFunctions },
            }),
            Date.now() - 1000
        )
        await harness.ready()

        assert.ok(await waitFor(() => ticks().length >= 3), "the restored interval never ticked enough to tell")
        harness.disarm()
    }

    it("are compiled once, not on every tick", async (t) => {
        const compile = t.mock.method(Compiler, "compile")
        const warn = t.mock.method(Logger, "warn", () => undefined)
        t.mock.method(Logger, "error", () => undefined)

        await tickThrice("$callLocalFunction[greet;you]", {
            greet: { code: "$testMark[saw:$env[name]]", args: ["name"] },
            broken: { code: "$if[", args: [] },
        })

        const compiled = compile.mock.calls.map((call) => call.arguments[0])
        assert.deepEqual(compiled, ["$callLocalFunction[greet;you]", "$testMark[saw:$env[name]]", "$if["])
        assert.equal(warn.mock.callCount(), 1, "it repeated the warning about the broken one")
    })

    it("are not changed by an earlier tick", async () => {
        await tickThrice("$callLocalFunction[greet]$localFunction[greet;$testMark[saw:after]]", {
            greet: { code: "$testMark[saw:before]", args: [] },
        })

        assert.deepEqual(ticks().slice(0, 3), ["saw:before", "saw:before", "saw:before"])
    })
})

const containers: unknown[] = []

FunctionManager.add(
    new NativeFunction({
        name: "$testContainer",
        version: "1.0.0",
        description: "Records the response container this run writes into, for the test suite",
        unwrap: false,
        execute(ctx: Context) {
            containers.push(ctx.container)
            return this.success()
        },
    })
)

describe("what a timer writes to its reply", () => {
    it("never shares the reply of the command that scheduled it, nor of another tick", async () => {
        containers.length = 0
        await run(harness, "$testContainer$setInterval[$testContainer$testMark[saw:tick];50;beat]")

        assert.ok(await waitFor(() => ticks().length >= 2), "the interval never ticked enough to tell")
        const [command, ...tickContainers] = containers

        assert.ok(!tickContainers.includes(command), "a tick wrote into the scheduling command's reply")
        assert.notEqual(tickContainers[0], tickContainers[1], "two ticks shared one reply")
    })
})
