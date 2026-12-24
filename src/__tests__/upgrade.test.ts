import assert from "node:assert/strict"
import { DataSource } from "typeorm"
import { describe, it } from "node:test"
import { Database, Timer, TimerKind, useTempHome } from "./support/harness"

useTempHome("forgetimers-upgrade")

/** Accesses the private connection to recreate an older schema for the upgrade test. */
const sourceOf = (store: unknown) => (store as { source: DataSource }).source

const columnsOf = async (store: unknown): Promise<string[]> => {
    const columns = (await sourceOf(store).query("PRAGMA table_info(timer)")) as Array<{ name: string }>
    return columns.map((column) => column.name)
}

/** Gives a timer the name that Node.js 22 stored: SQLite kept the bytes of half an emoji, which no text can match. */
const cutName = (store: unknown, name: string) => {
    const bytes = (text: string) => Buffer.from(`${text}\xed\xa0\xbc`, "latin1")
    return sourceOf(store).query("UPDATE timer SET id = CAST(? AS TEXT), name = CAST(? AS TEXT) WHERE name = ?", [
        bytes("timeout:Party "),
        bytes("Party "),
        name,
    ])
}

/**
 * Tests upgrades from an existing database with fewer columns.
 */
describe("opening a database an older build left behind", () => {
    it("adds the columns it is missing, and keeps the rows", async () => {
        const store = await Database.use("forgedb")
        await Database.set(
            new Timer({
                name: "beat",
                kind: TimerKind.interval,
                code: "$testMark[beat]",
                duration: 60_000,
                channelID: "chan-1",
                config: { restoredTicksLimit: "Infinity" },
            })
        )

        // Remove columns introduced after the legacy schema
        for (const column of ["config", "pausedAt", "data"]) {
            await sourceOf(store).query(`ALTER TABLE timer DROP COLUMN ${column}`)
        }
        assert.equal((await columnsOf(store)).includes("config"), false, "nothing was dropped, so this proves nothing")

        await Database.destroy()
        const reopened = await Database.use("forgedb")

        const names = await columnsOf(reopened)
        assert.ok(names.includes("config"), "config was never added back")
        assert.ok(names.includes("pausedAt"), "pausedAt was never added back")
        assert.ok(names.includes("data"), "data was never added back")

        const back = await Database.get(TimerKind.interval, "beat")
        assert.ok(back, "the stored timer did not survive the upgrade")
        assert.equal(back.duration, 60_000)
        assert.equal(back.code, "$testMark[beat]")
        assert.equal(typeof back.fireAt, "number", "its deadline has to come back as a number")
    })

    it("reads a row written before those columns existed as having neither", async () => {
        const store = await Database.use("forgedb")
        await Database.wipe()
        await sourceOf(store).query("ALTER TABLE timer DROP COLUMN config")

        const now = Date.now()
        await sourceOf(store).query(
            `INSERT INTO timer (id, name, kind, code, duration, timestamp, fireAt)
             VALUES ('timeout:old', 'old', 'timeout', '$testMark[old]', 60000, ${now}, ${now + 60_000})`
        )

        await Database.destroy()
        await Database.use("forgedb")

        const back = await Database.get(TimerKind.timeout, "old")
        assert.ok(back, "the row from the older build was lost")
        assert.equal(back.config, null, "it never named any options, so it has none")
        assert.equal(back.pausedAt, null, "and it was never paused")
        assert.equal(back.isPaused(), false, "so it must not read as on hold")
    })

    it("finds a timer that Node.js 22 stored with half an emoji in its name", async () => {
        const store = await Database.use("forgedb")
        await Database.wipe()
        await Database.set(new Timer({ name: "party", kind: TimerKind.timeout, duration: 60_000 }))
        await Database.set(new Timer({ name: "plain", kind: TimerKind.timeout, duration: 60_000 }))
        await cutName(store, "party")

        await Database.destroy()
        await Database.use("forgedb")

        const timer = await Database.get(TimerKind.timeout, "Party \ud83c")
        assert.ok(timer, "the timer is not found by its original name")
        assert.equal((await Database.delete(TimerKind.timeout, timer.name)).affected, 1)
        assert.deepEqual(
            (await Database.getAll()).map(({ id }) => id),
            ["timeout:plain"]
        )
    })

    it("keeps the pause that an older version saved for such a timer after a restart", async () => {
        const store = await Database.use("forgedb")
        await Database.wipe()
        const timer = new Timer({ name: "party", kind: TimerKind.timeout, duration: 60_000 })
        await Database.set(timer)
        await cutName(store, "party")
        // The older version got three characters for half an emoji, so it saved a second record
        const name = "Party \ufffd\ufffd\ufffd"
        await Database.set(Timer.from({ ...timer, id: `timeout:${name}`, name, pausedAt: 1 }))

        await Database.destroy()
        await Database.use("forgedb")

        assert.equal(await Database.count(), 1)
        assert.ok((await Database.get(TimerKind.timeout, "Party \ud83c"))?.isPaused())
    })
})
