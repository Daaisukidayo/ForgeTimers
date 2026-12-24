import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"
import { Database, marks, persist, run, TestHarness, Timer, TimerKind, useHarness, waitFor } from "./support/harness"
import { ForgeTimers } from ".."
import { QUORIEL_TYPE, QuorielDBStore } from "../structures"

let harness: TestHarness

useHarness((booted) => (harness = booted), { target: "quoriel" })

const store = () => join(process.cwd(), "database")

describe("choosing a backend", () => {
    it("defaults to ForgeDB", () => {
        assert.deepEqual(new ForgeTimers().requireExtensions, ["forge.db"])
    })

    it("requires QuorielDB instead when asked for it", () => {
        assert.deepEqual(new ForgeTimers({ storage: "quorieldb" }).requireExtensions, ["QuorielDB"])
    })

    it("opened the store the option asked for", async () => {
        assert.ok((await Database.use("quorieldb")) instanceof QuorielDBStore)
    })
})

describe("the record type", () => {
    it("keeps its records in QuorielDB's own store", () => {
        assert.ok(existsSync(join(store(), "types", QUORIEL_TYPE)), "the timers went somewhere else")
    })

    it("is one QuorielDB's own functions can read", () => {
        const { types } = require("@quoriel/db") as { types: Map<string, unknown> }

        assert.equal(QUORIEL_TYPE, "timers")
        assert.deepEqual(types.get(QUORIEL_TYPE), { type: null, guild: false })
    })

    it("leaves the config file alone", async () => {
        const file = join(store(), "config.json")
        const original = JSON.stringify({ types: { user: { type: "user", guild: false } } }, null, 4)
        writeFileSync(file, original, "utf8")

        await Database.use("quorieldb")

        assert.equal(readFileSync(file, "utf8"), original, "the config was rewritten")
    })

    it("keeps the timers when the store is opened again", async () => {
        await Database.set(
            new Timer({ name: "kept", kind: TimerKind.timeout, code: "$testMark[x]", duration: 3_600_000 })
        )
        await Database.use("quorieldb")

        assert.ok(await Database.get(TimerKind.timeout, "kept"))
    })
})

describe("timers on lmdb", () => {
    it("persists a timer scheduled from a script", async () => {
        await run(harness, "$setTimeout[$testMark[x];1h;reminder]")

        const row = await Database.get(TimerKind.timeout, "reminder")
        assert.ok(row)
        assert.equal(row.code, "$testMark[x]")
        assert.equal(row.duration, 3_600_000)
    })

    it("runs a timeout and clears its record", async () => {
        await run(harness, "$setTimeout[$testMark[fired];60;quick]")
        await waitFor(async () => (await Database.get(TimerKind.timeout, "quick")) === null)

        assert.deepEqual(marks, ["fired"])
    })

    it("restores a stored timer on startup", async () => {
        await persist(
            new Timer({
                name: "survivor",
                kind: TimerKind.timeout,
                code: "$testMark[restored]",
                duration: 60_000,
                channelID: "chan-1",
            }),
            Date.now() - 1000
        )

        await harness.ready()
        await waitFor(() => marks.includes("restored"))

        assert.deepEqual(marks, ["restored"])
        assert.equal(await Database.get(TimerKind.timeout, "survivor"), null)
    })

    it("resumes an interval on the time left rather than a fresh tick", async () => {
        await persist(
            new Timer({
                name: "beat",
                kind: TimerKind.interval,
                code: "$testMark[tick]",
                duration: 3_600_000,
                channelID: "chan-1",
            }),
            Date.now() + 3_000
        )

        await harness.ready()
        await waitFor(() => marks.length > 0, 20_000)

        assert.deepEqual(marks, ["tick"])
        const row = await Database.get(TimerKind.interval, "beat")
        assert.ok(row!.timeLeft() > 3_000_000, "the next tick was not a full duration away")
    })

    it("keeps variables through a restart", async () => {
        await run(harness, "$let[note;kept]$setTimeout[$testMark[$get[note]];60;vars]")
        harness.disarm()

        await harness.ready()
        await waitFor(() => marks.length > 0)

        assert.deepEqual(marks, ["kept"])
    })

    it("runs a timeout with half an emoji in its name only once", async () => {
        await run(harness, "$setTimeout[$testMark[fired];60;$cropText[Party 🎉;0;7]]")
        harness.disarm()

        await harness.ready()
        await waitFor(() => marks.length > 0)
        await waitFor(async () => (await Database.count()) === 0)
        await harness.ready()

        assert.deepEqual(marks, ["fired"])
    })

    it("keeps apart names with different control characters", async () => {
        // The key of the first name looks like the last name
        const names = ["\u0001", "\u0002", "\u00051"].map((end) => "x".repeat(60) + end)
        for (const name of names) {
            await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 3_600_000 }))
        }

        assert.deepEqual((await Database.getAll()).map(({ name }) => name).sort(), names)
    })

    it("undoes an expired start of a timer with a control character in its name", async () => {
        const timer = new Timer({ name: `${"x".repeat(60)}\u0001y`, kind: TimerKind.timeout, duration: 3_600_000 })
        await Database.set(timer)
        const previous = await Database.get(timer.kind, timer.name)
        timer.pausedAt = Date.now()
        await Database.set(timer)

        assert.equal(await Database.rollbackStart(timer, previous), true)
        assert.equal(await Database.rollbackStart(previous!, null), true)
        assert.equal(await Database.count(), 0)
    })
})

describe("changes made by another process", () => {
    const { config } = require("@quoriel/db") as typeof import("@quoriel/db")
    const { open } = require("lmdb") as typeof import("lmdb")
    const elsewhere = (type: string) => open({ path: join(store(), "types", type) })

    before(async () => {
        // A bot gets this flag from the default config of QuorielDB
        config.flags.cache = true
        await Database.use("quorieldb")
    })

    after(() => delete config.flags.cache)

    it("appear in timers that were already read", async (t) => {
        const other = elsewhere(QUORIEL_TYPE)
        t.after(() => other.close())
        const timer = new Timer({ name: "shared", kind: TimerKind.timeout, code: "first", duration: 60_000 })
        await Database.set(timer)
        assert.equal((await Database.get(timer.kind, timer.name))?.code, "first")

        other.putSync(timer.id, { ...timer, code: "second" })
        assert.deepEqual(
            (await Database.getAll()).map(({ code }) => code),
            ["second"]
        )
        other.putSync(timer.id, { ...timer, code: "third" })
        assert.equal((await Database.get(timer.kind, timer.name))?.code, "third")
    })

    it("are deleted right after they were made", async (t) => {
        const other = elsewhere(QUORIEL_TYPE)
        t.after(() => other.close())
        const timer = new Timer({ name: "shared", kind: TimerKind.timeout, duration: 60_000 })
        for (const remove of [() => Database.delete(timer.kind, timer.name), () => Database.wipe()]) {
            await Database.get(timer.kind, timer.name)
            other.putSync(timer.id, { ...timer })
            await remove()
            assert.equal(await Database.count(), 0)
        }
    })

    it("appear in the history of copies", async (t) => {
        const copies = Database["activeStore"]
        await copies.beginCopy("shared")
        const other = elsewhere("timer_copies")
        t.after(() => other.close())
        assert.equal(await copies.hasCopy("shared"), false)

        other.putSync("shared", { copied: true })
        assert.equal(await copies.hasCopy("shared"), true)
    })
})

describe("wiping the storage", () => {
    it("reports every timer to the recordRemove event of QuorielDB", async (t) => {
        const { config, setupEvents } = require("@quoriel/db/src/db")
        const removed: string[] = []
        setupEvents(
            new EventEmitter().on("recordRemove", ({ key }) => removed.push(key)),
            ["recordRemove"]
        )
        t.after(() => (config.events.recordRemove = false))
        for (const name of ["first", "second"]) {
            await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 3_600_000 }))
        }

        await Database.wipe()

        assert.deepEqual(removed.sort(), ["timeout:first", "timeout:second"])
        assert.equal(await Database.count(), 0)
    })
})

const { putRecord, existsRecord } = require("@quoriel/db") as {
    putRecord: (type: string, key: string, value: unknown) => Promise<unknown>
    existsRecord: (type: string, key: string) => boolean
}

/** Creates a record the way older versions did, with the name as it was given. */
const older = (name: string, changes: Partial<Timer> = {}) => {
    const timer = new Timer({ name, kind: TimerKind.timeout, code: "$testMark[fired]", duration: 3_600_000 })
    return { ...timer, id: `timeout:${name}`, name, channelID: "chan-1", ...changes }
}

describe("a record that is not a timer", () => {
    it("keeps its key and does not stop the timers from being read", async () => {
        await putRecord(QUORIEL_TYPE, "foreign", { id: 5 })
        await putRecord(QUORIEL_TYPE, "Party \ud83c", { id: "5", name: "Party \ud83c" })
        await Database.set(new Timer({ name: "Party \ud83c", kind: TimerKind.timeout, duration: 3_600_000 }))
        await Database.use("quorieldb")

        assert.equal((await Database.getAll()).length, 3)
        assert.ok(existsRecord(QUORIEL_TYPE, "foreign"))
        assert.ok(existsRecord(QUORIEL_TYPE, "Party \ud83c"))
    })
})

describe("a record an older version wrote", () => {
    it("still reads back its author, which went under hostID before 2.0.0", async () => {
        await Database.wipe()

        const now = Date.now()
        await putRecord(QUORIEL_TYPE, "timeout:legacy", {
            id: "timeout:legacy",
            name: "legacy",
            kind: TimerKind.timeout,
            code: "$testMark[old]",
            duration: 3_600_000,
            timestamp: now,
            fireAt: now + 3_600_000,
            channelID: "chan-1",
            hostID: "user-1",
        })

        const back = await Database.get(TimerKind.timeout, "legacy")

        assert.ok(back, "an upgrade must not lose the timers already stored")
        assert.equal(back.authorID, "user-1")
        assert.equal((back as Timer & { hostID?: string }).hostID, undefined, "and the old field is not carried on")

        await Database.wipe()
    })

    it("is found if its name has a control character", async () => {
        // LMDB cannot decode the key of the last one. The first two must not take each other's key
        const names = ["\u0001", "\u00051", "\u0001\u0010abcdefghijkl"].map((end) => "x".repeat(56) + end)
        for (const name of names) await putRecord(QUORIEL_TYPE, `timeout:${name}`, older(name))
        await assert.rejects(Database.getAll())
        await Database.use("quorieldb")

        assert.deepEqual((await Database.getAll()).map(({ name }) => name).sort(), names.sort())
        for (const name of names) assert.equal((await Database.delete(TimerKind.timeout, name)).affected, 1)
        assert.equal(await Database.count(), 0)
    })

    for (const name of ["Party \ud83c", `${"x".repeat(59)}\ud83c`]) {
        it(`is found by its original name of ${name.length} characters with half an emoji`, async () => {
            await putRecord(QUORIEL_TYPE, `timeout:${name}`, older(name))
            await Database.use("quorieldb")

            await harness.ready()
            assert.equal(await run(harness, `$clearTimeout[${name}]`), "true")

            assert.equal(harness.client.timeouts.size, 0)
            assert.equal(await Database.count(), 0)
        })

        it(`runs only once if its name of ${name.length} characters ends with half an emoji`, async () => {
            await putRecord(QUORIEL_TYPE, `timeout:${name}`, older(name, { fireAt: Date.now() }))
            await Database.use("quorieldb")

            await harness.ready()
            await waitFor(() => marks.length > 0)
            await waitFor(async () => (await Database.count()) === 0)
            await harness.ready()

            assert.deepEqual(marks, ["fired"])
        })
    }

    it("is merged with the one that an older version saved after a restart", async () => {
        const name = "Party \ud83c"
        // Half an emoji came back as three characters, so the timer was saved under a second key
        const restored = "Party \ufffd\ufffd\ufffd"
        for (const [code, difference] of [
            ["saved later", 0],
            ["created again", 1],
        ] as const) {
            const first = older(name, { code: "created again" })
            await putRecord(QUORIEL_TYPE, first.id, { ...first, timestamp: first.timestamp + difference })
            await putRecord(QUORIEL_TYPE, `timeout:${restored}`, {
                ...first,
                id: `timeout:${restored}`,
                name: restored,
                code: "saved later",
            })
            await Database.use("quorieldb")

            assert.equal(await Database.count(), 1)
            assert.equal((await Database.get(TimerKind.timeout, name))?.code, code)
        }
    })
})
