import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import type { DataSource } from "typeorm"
import {
    boot,
    DATABASE_ENV,
    Database,
    marks,
    persist,
    SqlDatabase,
    TestDatabase,
    Timer,
    TimerKind,
    waitFor,
} from "./harness"

const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000

/** Databases can misread these names because of control characters or half an emoji. */
const ODD_NAMES = [
    `${"x".repeat(60)}\u0001y`,
    `${"x".repeat(56)}\u0001\u0010abcdefghijkl`,
    "Party \ud83c",
    "Movie \u0001\ud83c",
    `${"x".repeat(59)}\ud83c`,
    `${"x".repeat(60)}\u0001\ud83c`,
]

const sample = () =>
    new Timer({
        name: "reminder",
        kind: TimerKind.timeout,
        code: "$sendMessage[$channelID;now]",
        duration: NINETY_DAYS,
        channelID: "chan-1",
        guildID: "guild-1",
        authorID: "user-1",
        messageID: "msg-1",
        args: ["first", "second"],
        // Custom text can end with half an emoji too
        data: "payload \ud83c",
        path: "commands/test.js",
        commandName: "test",
        config: { persist: false, maxOverdue: "Infinity", restoredTicksLimit: "Infinity" },
        vars: {
            keywords: { k: "v" },
            environment: { n: 1, nested: { deep: true } },
            localFunctions: {},
            interaction: { id: "5", token: "t" },
        },
    })

export function persistenceSuite(target: TestDatabase) {
    if (target !== "sqlite" && target !== "quoriel" && !process.env[DATABASE_ENV[target]]) {
        describe(`persistence on ${target}`, () => {
            it(`requires ${DATABASE_ENV[target as SqlDatabase]}`, { skip: true }, () => undefined)
        })
        return
    }

    describe(`persistence on ${target}`, () => {
        const storage = target === "quoriel" ? "quorieldb" : "forgedb"
        const reopen = () => Database.use(storage)
        let harness: Awaited<ReturnType<typeof boot>>

        before(async () => (harness = await boot({}, target)))
        beforeEach(async () => await Database.wipe())
        after(async () => {
            harness.disarm()
            await harness.cleanup()
        })

        it("preserves concurrent changes at both ends of a migration", async () => {
            const store = Database["activeStore"]
            const original = sample()
            await store.set(original, true)
            const snapshot = await store.get(original.kind, original.name)
            assert.ok(snapshot)
            original.code = "updated"
            await store.set(original)
            await assert.rejects(store.set(snapshot, true))
            assert.equal((await store.delete(original.kind, original.name, snapshot)).affected, 0)
            const current = await store.get(original.kind, original.name)
            assert.equal(current?.code, "updated")
            assert.equal((await store.delete(original.kind, original.name, current!)).affected, 1)
        })

        it("persists a sharded start after one failed snapshot read", async (t) => {
            const timer = sample()
            t.mock.method(
                Database,
                "get",
                async () => {
                    throw new Error("Temporary read failure.")
                },
                { times: 1 }
            )
            const manager = harness.ext.timersManager
            try {
                await manager["scheduler"].saveAndScheduleTimer(timer, async () => ({ ran: true }), Date.now() + 5000)
                assert.equal((await Database.get(timer.kind, timer.name))?.code, timer.code)
                assert.ok(manager.isLive(timer.kind, timer.name))
            } finally {
                manager.clear(timer.kind, timer.name)
            }
        })

        it("runs a sharded timer until its record is deleted", async () => {
            const { client } = harness
            const manager = harness.ext.timersManager
            const timer = new Timer({ kind: TimerKind.interval, name: "n", code: "x", duration: 20 })
            let runs = 0
            client.shard = { ids: [0], count: 2 }
            try {
                await manager["scheduler"].saveAndScheduleTimer(timer, async () => ({ ran: !!++runs }))
                assert.ok(await waitFor(() => runs > 2), "the timer does not recognize its record")
                await Database.wipe()
                assert.ok(await waitFor(() => !manager.isLive(timer.kind, timer.name)), "the timer is still active")
                assert.equal(await Database.count(), 0)
            } finally {
                manager.clear(timer.kind, timer.name)
                client.shard = null
            }
        })

        it("does not run an overdue timeout again if its code stops the process", async () => {
            harness.reset()
            const timer = sample()
            timer.code = "$testMark[$timerExists[timeout;reminder]]$djsEval[ctx.client.timers.standDown()]"
            timer.config = { maxOverdue: "Infinity" }
            await persist(timer, Date.now() - 1000)

            for (let startup = 0; startup < 3; startup++) {
                harness.disarm()
                await harness.ready()
            }
            assert.deepEqual(marks, ["true"])
            assert.equal(await Database.count(), 0)
        })

        it("saves the next deadline only if the record still belongs to the timer", async () => {
            const timer = sample()
            await Database.set(timer)
            const previous = await Database.get(timer.kind, timer.name)
            timer.fireAt += 60_000
            assert.equal(await Database.saveDeadline(timer), true)
            const saved = await Database.get(timer.kind, timer.name)
            assert.deepEqual({ ...saved }, { ...previous, fireAt: timer.fireAt })

            const replacement = Object.assign(sample(), { timestamp: timer.timestamp + 1 })
            await Database.set(replacement)
            assert.equal(await Database.saveDeadline(timer), false)
            assert.equal((await Database.get(timer.kind, timer.name))?.fireAt, replacement.fireAt)

            await Database.delete(timer.kind, timer.name)
            assert.equal(await Database.saveDeadline(timer), false)
            assert.equal(await Database.count(), 0)
        })

        it("deletes a record only if it has the given creation time", async () => {
            const timer = sample()
            const { kind, name, timestamp } = timer
            await Database.set(timer)
            assert.equal((await Database.delete(kind, name, timestamp - 1)).affected, 0)
            assert.equal(await Database.count(), 1)
            assert.equal((await Database.delete(kind, name, timestamp)).affected, 1)
            assert.equal(await Database.count(), 0)
            assert.equal((await Database.delete(kind, name, timestamp)).affected, 0)
        })

        it("undoes an expired start only if its write is still current", async () => {
            const timer = sample()
            await Database.set(timer)
            const previous = await Database.get(timer.kind, timer.name)
            assert.ok(previous)
            timer.code = "replacement"
            timer.pausedAt = Date.now()
            await Database.set(timer)
            assert.equal(await Database.rollbackStart(timer, previous), true)
            assert.deepEqual(await Database.get(timer.kind, timer.name), previous)
            assert.equal(await Database.rollbackStart(timer, null), false)
            assert.equal(await Database.rollbackStart(timer, previous), false)
            assert.equal(await Database.rollbackStart(previous, null), true)
        })

        it("keeps copy history separate from timer records", async () => {
            const store = Database["activeStore"]
            const id = crypto.randomUUID()
            assert.equal(await store.hasCopy!(id), false)
            await store.beginCopy!(id)
            assert.equal(await store.hasCopy!(id, true), true)
            assert.equal(await store.hasCopy!(id), false)
            await store.recordCopy!(id)
            await store.beginCopy!(id)
            assert.equal(await store.hasCopy!(id, true), false)
            assert.deepEqual(await store.getAll(), [])
            await store.wipe()
            assert.equal(await store.hasCopy!(id), true)
        })

        it("forgets unfinished and verified copies", async () => {
            const store = Database["activeStore"]
            for (const pending of [true, false]) {
                const id = crypto.randomUUID()
                await store.beginCopy!(id)
                if (!pending) await store.recordCopy!(id)
                await store.forgetCopy!(id)
                assert.equal(await store.hasCopy!(id, pending), false)
                await store.forgetCopy!(id)
            }
        })

        it("clears omitted arguments and variables on replacement", async () => {
            await Database.set(sample())
            await Database.set(
                new Timer({ name: "reminder", kind: TimerKind.timeout, duration: 500, channelID: "chan-1" })
            )
            const row = await Database.get(TimerKind.timeout, "reminder")
            assert.ok(row)
            assert.equal(row.args ?? null, null)
            assert.equal(row.vars ?? null, null)
        })

        it("preserves a paused cron and its timezone", async () => {
            const timer = new Timer({
                name: "paused",
                kind: TimerKind.cron,
                cron: "0 9 * * *",
                timezone: "Europe/Warsaw",
                channelID: "chan-1",
            })
            timer.pausedAt = Date.now()
            await Database.set(timer)
            const row = await Database.get(timer.kind, timer.name)
            assert.ok(row)
            assert.equal(row.cron, timer.cron)
            assert.equal(row.timezone, timer.timezone)
            assert.equal(row.pausedAt, timer.pausedAt)
        })

        it("round-trips every column except the schedule", async () => {
            const original = sample()
            await Database.set(original)

            const back = await Database.get(TimerKind.timeout, "reminder")
            assert.ok(back)
            assert.equal(back.id, "timeout:reminder")
            assert.equal(back.name, "reminder")
            assert.equal(back.data, original.data)
            assert.equal(back.version, Timer.SCHEMA_VERSION)
            assert.equal(back.path, original.path)
            assert.equal(back.commandName, original.commandName)
            assert.equal(back.kind, TimerKind.timeout)
            assert.equal(back.code, "$sendMessage[$channelID;now]")
            assert.equal(back.channelID, "chan-1")
            assert.equal(back.guildID, "guild-1")
            assert.equal(back.authorID, "user-1")
            assert.equal(back.messageID, "msg-1")
            assert.deepEqual(back.args, ["first", "second"])
            assert.deepEqual(back.config, original.config)
            assert.deepEqual(back.vars, original.vars)
        })

        if (target === "mongodb") {
            it("reads the author an older build wrote under hostID", async () => {
                // Reproduce the original MongoDB field names from version 1.x
                const legacy = sample() as Timer & { hostID?: string | null }
                legacy.authorID = null
                legacy.hostID = "user-1"

                await Database.set(legacy)

                const back = await Database.get(TimerKind.timeout, "reminder")
                assert.equal(back?.authorID, "user-1", "an upgrade must not lose who scheduled the timer")
                await Database.set(
                    new Timer({ kind: TimerKind.timeout, name: "reminder", duration: 1000, channelID: "chan-1" })
                )
                assert.equal((await Database.get(TimerKind.timeout, "reminder"))?.authorID, null)
            })

            const documents = () =>
                (Database["activeStore"] as unknown as { source: DataSource }).source.getMongoRepository("MongoTimer")

            it("saves the next deadline if two processes inserted the timer at the same moment", async () => {
                const timer = sample()
                // Migrations create a unique index that a store without them does not have
                await documents().dropCollectionIndexes()
                await documents().insertMany([{ ...timer }, { ...timer }])
                assert.equal(await Database.saveDeadline(timer), true)
            })

            it("leaves documents that are not timers alone", async () => {
                await Database.set(sample())
                const name = "Party \ufffd\ufffd\ufffd"
                await documents().insertMany([{ id: "note" }, { kind: TimerKind.timeout, name }])
                const before = await documents().createCursor({}).toArray()
                await reopen()

                assert.deepEqual(await documents().createCursor({}).toArray(), before)
            })
        }

        it("keeps epoch timestamps intact instead of overflowing an int32", async () => {
            const original = sample()
            await Database.set(original)

            const back = await Database.get(TimerKind.timeout, "reminder")
            assert.equal(typeof back!.duration, "number")
            assert.equal(typeof back!.fireAt, "number")
            assert.equal(typeof back!.timestamp, "number")
            assert.equal(back!.duration, NINETY_DAYS)
            assert.equal(back!.fireAt, original.fireAt)
            assert.equal(back!.timestamp, original.timestamp)
            assert.ok(back!.fireAt > 2 ** 31)
        })

        it("hydrates into a Timer, not a plain row", async () => {
            await Database.set(sample())
            const back = await Database.get(TimerKind.timeout, "reminder")
            assert.ok(back instanceof Timer)
            assert.ok(back!.timeLeft() > 0)
            assert.equal(back!.isOverdue(), false)
        })

        it("keeps a timeout and an interval of the same name apart", async () => {
            await Database.set(new Timer({ name: "shared", kind: TimerKind.timeout, duration: 1000, channelID: "c" }))
            await Database.set(new Timer({ name: "shared", kind: TimerKind.interval, duration: 2000, channelID: "c" }))

            assert.equal((await Database.getAll()).length, 2)
            assert.equal((await Database.get(TimerKind.timeout, "shared"))!.duration, 1000)
            assert.equal((await Database.get(TimerKind.interval, "shared"))!.duration, 2000)
        })

        it("overwrites a timer reused under the same name", async () => {
            await Database.set(new Timer({ name: "n", kind: TimerKind.timeout, duration: 1000, channelID: "c" }))
            await Database.set(new Timer({ name: "n", kind: TimerKind.timeout, duration: 5000, channelID: "c" }))

            assert.equal((await Database.getAll()).length, 1)
            assert.equal((await Database.get(TimerKind.timeout, "n"))!.duration, 5000)
        })

        it("filters by kind", async () => {
            await Database.set(
                new Timer({ name: "a", kind: TimerKind.timeout, duration: 1, channelID: "c", guildID: "g1" })
            )
            await Database.set(
                new Timer({ name: "b", kind: TimerKind.interval, duration: 1, channelID: "c", guildID: "g1" })
            )
            await Database.set(
                new Timer({ name: "c", kind: TimerKind.interval, duration: 1, channelID: "c", guildID: "g2" })
            )

            assert.equal((await Database.getAllOf(TimerKind.interval)).length, 2)
            assert.equal((await Database.getAllOf(TimerKind.timeout)).length, 1)
        })

        it("counts all timers or only one kind", async () => {
            assert.equal(await Database.count(), 0)
            for (const [kind, name] of [
                [TimerKind.timeout, "a"],
                // This name starts like the key of an interval
                [TimerKind.timeout, "interval:a"],
                [TimerKind.timeout, ODD_NAMES[0]],
                [TimerKind.interval, "a"],
            ] as const) {
                await Database.set(new Timer({ name, kind, duration: 1, channelID: "c" }))
            }

            assert.equal(await Database.count(), 4)
            assert.equal(await Database.count(TimerKind.timeout), 3)
            assert.equal(await Database.count(TimerKind.interval), 1)
            assert.equal(await Database.count(TimerKind.cron), 0)
        })

        it("deletes one timer and wipes the rest", async () => {
            for (const name of ["a", ...ODD_NAMES]) {
                await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 1, channelID: "c" }))
            }

            await Database.delete(TimerKind.timeout, "a")
            assert.equal(await Database.get(TimerKind.timeout, "a"), null)
            assert.equal((await Database.getAll()).length, ODD_NAMES.length)

            await Database.wipe()
            assert.equal((await Database.getAll()).length, 0)
        })

        it("recognizes a timer by its original name and the one it was restored with", async () => {
            for (const name of ODD_NAMES) {
                await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 1, channelID: "c" }))
                assert.ok(await Database.get(TimerKind.timeout, name))
            }

            for (const timer of await Database.getAll()) {
                await Database.set(timer)
                assert.equal((await Database.get(timer.kind, timer.name))?.name, timer.name)
                assert.equal((await Database.delete(timer.kind, timer.name)).affected, 1)
            }
            assert.equal(await Database.count(), 0)
        })

        it("finds every timer after the storage is opened again", async () => {
            // The upgrade searches for half an emoji with GLOB in SQLite, which also matches U+FFFE and U+FFFF
            const names = [...ODD_NAMES, "end \ufffe", "end \uffff"]
            for (const name of names) {
                await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 1, channelID: "c" }))
            }
            await reopen()

            for (const name of names) assert.ok(await Database.get(TimerKind.timeout, name), JSON.stringify(name))
        })

        describe("a timer that an older version stored with half an emoji in its name", () => {
            const long = "x".repeat(59)
            const older = (id: string, name: string, timestamp = Date.now()) =>
                Timer.from({ ...sample(), id: `timeout:${id}`, name, code: "older", timestamp })

            // QuorielDB returned three characters for half an emoji in a short text and one in a long text
            for (const [original, id, name] of [
                ["Party \ud83c", "Party \ufffd\ufffd\ufffd", "Party \ufffd\ufffd\ufffd"],
                [`${long}\ud83c`, `${long}\ufffd`, `${long}\ufffd\ufffd\ufffd`],
            ]) {
                it(`is found by its original name of ${original.length} characters`, async () => {
                    await Database.set(older(id, name))
                    await reopen()

                    // The older version reported this name
                    assert.ok(await Database.get(TimerKind.timeout, name))
                    const timer = await Database.get(TimerKind.timeout, original)
                    assert.equal(timer?.name, original.replace("\ud83c", "\ufffd"))
                    assert.equal((await Database.delete(TimerKind.timeout, timer.name)).affected, 1)
                    assert.equal(await Database.count(), 0)
                })
            }

            it("is renamed once even if several processes open the storage together", async () => {
                const stores = [await Database.open(storage), await Database.open(storage)]
                const name = "Party \ufffd\ufffd\ufffd"
                await Database.set(older(name, name))
                await Promise.all(stores.map((store) => store.upgrade?.()))

                assert.equal(await Database.count(), 1)
            })

            it("replaces a timer of this name only if it was created later", async () => {
                for (const [stays, difference] of [
                    ["older", 1],
                    ["current", -1],
                ] as const) {
                    const name = "Party \ufffd\ufffd\ufffd"
                    const current = Timer.from({ ...older("Party \ufffd", "Party \ufffd"), code: "current" })
                    await Database.set(older(name, name, current.timestamp + difference))
                    await Database.set(current)
                    await reopen()

                    const timers = await Database.getAll()
                    assert.deepEqual(
                        timers.map(({ id, code }) => [id, code]),
                        [[current.id, stays]]
                    )
                    await Database.wipe()
                }
            })
        })

        it("stores a name of the maximum allowed length", async () => {
            const name = "x".repeat(Timer.maxNameLength(TimerKind.timeout))
            await Database.set(new Timer({ name, kind: TimerKind.timeout, duration: 1, channelID: "c" }))
            assert.ok(await Database.get(TimerKind.timeout, name))
        })

        it("returns null for a timer that was never stored", async () => {
            assert.equal(await Database.get(TimerKind.timeout, "no such timer"), null)
        })

        it("stores null for the optional columns", async () => {
            await Database.set(new Timer({ name: "bare", kind: TimerKind.timeout, duration: 1, channelID: "c" }))

            const back = await Database.get(TimerKind.timeout, "bare")
            assert.equal(back!.guildID, null)
            assert.equal(back!.authorID, null)
            assert.equal(back!.messageID, null)
            assert.equal(back!.path, null)
        })
    })
}
