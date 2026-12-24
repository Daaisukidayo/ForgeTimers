import assert from "node:assert/strict"
import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, it, type TestContext } from "node:test"
import { ForgeClient } from "@tryforge/forgescript"
import { attach, contentsOf, Database, GapKind, Timer, TimerKind, useTempHome } from "./support/harness"
import { copyId } from "../functions/migration"
import { Logger } from "../structures/@internal/Logger"
import { ForgeTimers, type ITimerStore, TimerStorage } from ".."

useTempHome("forgetimers-migrate")

const clientWith = (...extensions: string[]) =>
    ({ options: { extensions: extensions.map((name) => ({ name })) } }) as unknown as ForgeClient

beforeEach(async () => {
    for (const storage of ["forgedb", "quorieldb"] as TimerStorage[]) {
        await Database.use(storage)
        await Database.wipe()
    }
})

const timer = (name: string, dueIn = 3_600_000, kind: GapKind = TimerKind.timeout) =>
    new Timer({ name, kind, code: `$testMark[${name}]`, duration: dueIn, channelID: "chan-1" })

/** Creates a timer scheduled the given number of milliseconds ago. */
const aged = (age: number, ...args: Parameters<typeof timer>) => {
    const created = timer(...args)
    created.timestamp -= age
    created.fireAt -= age
    return created
}

const tick = (interval: Timer) => Timer.from({ ...interval, fireAt: interval.fireAt + interval.duration })

/** Populates the source backend and opens the destination for migration. */
async function seed(from: TimerStorage, to: TimerStorage, timers: Timer[]) {
    await Database.use(from)
    for (const t of timers) await Database.set(t)

    await Database.use(to)
}

const disconnected = async () => {
    throw new Error("connection lost")
}

/** Fails the second write to the destination after the given step of another process. */
function failSecondWrite(t: TestContext, meanwhile: () => Promise<unknown> = async () => undefined) {
    const write = Database.set.bind(Database)
    let writes = 0
    t.mock.method(Database, "set", async (row: Timer, insertOnly: boolean) => {
        if (++writes === 2) {
            await meanwhile()
            throw new Error("write interrupted")
        }
        await write(row, insertOnly)
    })
}

describe("moving timers between backends", () => {
    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ] as Array<[TimerStorage, TimerStorage]>) {
        it(`moves them from ${from} to ${to}`, async () => {
            const original = timer("reminder")
            await seed(from, to, [original, timer("beat", 60_000, TimerKind.interval)])

            const result = await Database.migrate(from)

            assert.deepEqual(result, { moved: 2, skipped: [], drained: true })
            assert.deepEqual(await contentsOf(to), ["interval:beat", "timeout:reminder"])
            assert.deepEqual(await contentsOf(from), [], "the source was not drained")
        })

        it(`keeps the deadline intact from ${from} to ${to}`, async () => {
            const original = timer("reminder")
            await seed(from, to, [original])

            await Database.migrate(from)

            const back = await Database.get(TimerKind.timeout, "reminder")
            assert.equal(back!.fireAt, original.fireAt)
            assert.equal(back!.duration, original.duration)
            assert.equal(back!.code, "$testMark[reminder]")
            assert.ok(back!.timeLeft() > 3_000_000, "a moved timer must not restart its wait")
        })
    }

    it("rounds down the fractional milliseconds an older build stored", async () => {
        // BIGINT columns in PostgreSQL and MySQL cannot hold the original value
        const original = timer("fractional", 60_000, TimerKind.interval)
        original.duration = 333333.33
        original.fireAt = original.timestamp + original.duration
        await seed("quorieldb", "forgedb", [original])

        assert.equal((await Database.migrate("quorieldb"))?.moved, 1)
        const back = await Database.get(TimerKind.interval, "fractional")
        assert.equal(back!.duration, 333333)
        assert.equal(back!.fireAt, original.timestamp + 333333)
        assert.deepEqual(await contentsOf("quorieldb"), [], "the source was not drained")
    })

    it("finishes a move of fractional milliseconds that an older version started", async () => {
        const original = timer("fractional", 60_000, TimerKind.interval)
        original.duration = 333333.33
        original.fireAt = original.timestamp + original.duration
        await seed("quorieldb", "forgedb", [original])
        await Database.set(original)

        assert.deepEqual(await Database.migrate("quorieldb"), { moved: 0, skipped: [], drained: true })
        assert.deepEqual(await contentsOf("quorieldb"), [], "the source was not drained")
        assert.deepEqual(await contentsOf("forgedb"), ["interval:fractional"])
    })

    it("moves an unlimited maxOverdue that an older version stored as a number", async () => {
        // JSON columns in SQL databases turn the original value into null
        const original = timer("unlimited")
        original.config = { maxOverdue: Infinity }
        await seed("quorieldb", "forgedb", [original])

        assert.equal((await Database.migrate("quorieldb"))?.moved, 1)
        const back = await Database.get(TimerKind.timeout, "unlimited")
        assert.deepEqual(back!.config, { maxOverdue: "Infinity" })
        assert.deepEqual(await contentsOf("quorieldb"), [], "the source was not drained")
    })

    it("recognizes a copy that an older version made of a timer with half an emoji in its name", async () => {
        const original = timer("cut")
        const named = (name: string) => Timer.from({ ...original, id: `timeout:${name}`, name })
        // The older version copied the first timer under the name that QuorielDB returned
        await seed("forgedb", "quorieldb", [named("Party \ufffd\ufffd\ufffd")])
        await seed("quorieldb", "forgedb", [named("Party \ud83c"), named(`${"x".repeat(59)}\ud83c`)])

        assert.deepEqual(await Database.migrate("quorieldb"), { moved: 1, skipped: [], drained: true })
        assert.deepEqual(await contentsOf("quorieldb"), [], "the source was not drained")
        assert.equal(await Database.count(), 2)
    })

    it("recognizes a copy whose fields are in another order", () => {
        const original = timer("order")
        const reversed = Object.fromEntries(Object.entries(original).reverse()) as unknown as Timer
        assert.equal(copyId(Timer.from(reversed)), copyId(original))
    })

    it("moves the later one of two records that an older version kept for one timer", async () => {
        const original = timer("cut")
        const named = (name: string, code: string) => Timer.from({ ...original, id: `timeout:${name}`, name, code })
        await seed("quorieldb", "forgedb", [
            named("Party \ud83c", "before a restart"),
            named("Party \ufffd\ufffd\ufffd", "after a restart"),
        ])

        assert.deepEqual(await Database.migrate("quorieldb"), { moved: 1, skipped: [], drained: true })
        assert.equal((await Database.get(TimerKind.timeout, "Party \ud83c"))?.code, "after a restart")
    })

    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ] as Array<[TimerStorage, TimerStorage]>) {
        it(`moves half an emoji in arguments and variables from ${from}`, async () => {
            const original = timer("reminder")
            original.args = ["Party \ud83c"]
            original.vars = {
                keywords: { "Party \ud83c": "Party \ud83c", list: ["\udf89"] },
                environment: {},
                localFunctions: {},
            }
            await seed(from, to, [original])

            assert.deepEqual(await Database.migrate(from), { moved: 1, skipped: [], drained: true })
        })
    }

    it("carries every field across", async () => {
        const original = new Timer({
            name: "full",
            kind: TimerKind.timeout,
            code: "$sendMessage[hi]",
            path: "/cmd.js",
            commandName: "cmd",
            duration: 90 * 24 * 60 * 60 * 1000,
            guildID: "guild-1",
            channelID: "chan-1",
            authorID: "user-1",
            messageID: "msg-1",
            args: ["a", "b"],
            data: "payload",
            config: { persist: false, maxOverdue: "Infinity", restoredTicksLimit: "Infinity" },
            vars: { keywords: { k: "v" }, environment: { n: 1 }, localFunctions: {} },
        })

        Object.assign(original, { pausedAt: Date.now(), cron: "0 9 * * 1-5", timezone: "Europe/Kyiv" })
        await seed("forgedb", "quorieldb", [original])
        await Database.migrate("forgedb")

        const back = await Database.get(TimerKind.timeout, "full")
        for (const [field, value] of Object.entries(original)) {
            assert.deepEqual(back![field as keyof Timer], value, `${field} was lost`)
        }
    })
})

for (const from of ["forgedb", "quorieldb"] as const) {
    const to = from === "forgedb" ? "quorieldb" : "forgedb"
    for (const keepSource of [false, true]) {
        it(`rejects all conflicts before a ${keepSource ? "copy" : "move"} from ${from}`, async () => {
            await seed(from, to, [timer("free"), timer("shared"), timer("other", 60000, TimerKind.interval)])
            await Database.set(timer("shared", 5000))
            await Database.set(timer("other", 90000, TimerKind.interval))

            const extension = new ForgeTimers({ storage: to, migrateFrom: from, keepSource })
            const failures: string[] = []
            extension.emitter.on("databaseFail", ({ event }) => failures.push(event!.failReason!))
            assert.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), false)
            assert.equal(failures.length, 1)
            assert.match(failures[0], /timeout:shared/)
            assert.match(failures[0], /interval:other/)
            assert.deepEqual(await contentsOf(to), ["interval:other", "timeout:shared"])
            assert.deepEqual(await contentsOf(from), ["interval:other", "timeout:free", "timeout:shared"])
            assert.equal((await Database.get(TimerKind.timeout, "shared"))?.duration, 5000)
            await Database.use(from)
            assert.equal((await Database.get(TimerKind.timeout, "shared"))?.duration, 3_600_000)
        })
    }
}

for (const from of ["forgedb", "quorieldb"] as const) {
    const to = from === "forgedb" ? "quorieldb" : "forgedb"
    const original = timer("concurrent")
    for (const [change, saved] of [
        ["an update made", Timer.from({ ...original, code: "updated" })],
        ["a timer created", timer("created")],
    ] as const) {
        it(`keeps ${change} in ${from} while the destination is saving`, async (t) => {
            const timers = [timer("another"), original]
            await seed(from, to, timers)
            const source = await Database.open(from)
            const write = Database.set.bind(Database)
            t.mock.method(Database, "open", async () => source)
            t.mock.method(Database, "set", async (row: Timer, insertOnly: boolean) => {
                await write(row, insertOnly)
                await source.set(saved)
            })
            assert.equal(await Database.migrate(from), null)
            t.mock.restoreAll()
            assert.deepEqual(await contentsOf(to), [])
            const originals = await contentsOf(from)
            assert.deepEqual(originals, [...new Set([...timers, saved].map(({ id }) => id))].sort())

            assert.equal((await Database.migrate(from))?.moved, originals.length)
            assert.equal((await Database.get(saved.kind, saved.name))?.code, saved.code)
        })
    }
}

it("finishes a move that stopped before a confirmed deletion", async (t) => {
    await seed("forgedb", "quorieldb", [timer("deleted"), timer("missing")])
    const source = await Database.open("forgedb")
    const remove = source.delete.bind(source)
    t.mock.method(source, "delete", async (kind: TimerKind, name: string, expected: Timer) =>
        name === "missing" ? { affected: 0 } : await remove(kind, name, expected)
    )
    t.mock.method(Database, "open", async () => source)
    assert.equal(await Database.migrate("forgedb"), null)
    t.mock.restoreAll()
    assert.deepEqual(await contentsOf("forgedb"), ["timeout:missing"])
    assert.deepEqual(await contentsOf("quorieldb"), ["timeout:deleted", "timeout:missing"])

    assert.deepEqual(await Database.migrate("forgedb"), { moved: 0, skipped: [], drained: true })
    assert.deepEqual(await contentsOf("forgedb"), [])
    assert.deepEqual(await contentsOf("quorieldb"), ["timeout:deleted", "timeout:missing"])
})

it("keeps the original if another process replaces its copy before the deletion", async (t) => {
    await seed("forgedb", "quorieldb", [timer("only")])
    const source = await Database.open("forgedb")
    const read = source.getAll.bind(source)
    let reads = 0
    t.mock.method(Database, "open", async () => source)
    t.mock.method(source, "getAll", async () => {
        if (++reads === 2) await Database.set(timer("only", 5000))
        return await read()
    })
    assert.equal(await Database.migrate("forgedb"), null)
    t.mock.restoreAll()
    assert.deepEqual(await contentsOf("forgedb"), ["timeout:only"])
})

it("logs the lost connection that stopped the last step", async (t) => {
    await seed("forgedb", "quorieldb", [timer("only")])
    const store = Database["activeStore"]
    const log = t.mock.method(Logger, "error", () => undefined)
    // All copies are complete before the flush
    t.mock.method(store, "flush", async () => void t.mock.method(store, "get", disconnected))
    assert.equal(await Database.migrate("forgedb"), null)
    assert.match(String(log.mock.calls[0].arguments[1]), /connection lost/)
})

it("moves copies from the write-ahead log to the database file before deleting the originals", async (t) => {
    await seed("quorieldb", "forgedb", [timer("only")])
    const source = await Database.open("quorieldb")
    const remove = source.delete.bind(source)
    let saved: unknown
    t.mock.method(Database, "open", async () => source)
    t.mock.method(source, "delete", async (...args: Parameters<typeof remove>) => {
        // A power failure can lose the log
        copyFileSync(join("forgedb", "timers.db"), "recovered.db")
        const recovered = require("better-sqlite3")("recovered.db")
        saved = recovered.prepare("SELECT id FROM timer").all()
        recovered.close()
        return await remove(...args)
    })
    assert.equal((await Database.migrate("quorieldb"))?.moved, 1)
    assert.deepEqual(saved, [{ id: "timeout:only" }])
})

it("rejects a move if the copy of a timer has changed", async () => {
    const beat = timer("beat", 60_000, TimerKind.interval)
    await seed("forgedb", "quorieldb", [beat])
    await Database.set(tick(beat))
    assert.equal(await Database.migrate("forgedb"), null)
    assert.deepEqual(await contentsOf("forgedb"), ["interval:beat"])
})

it("uses the destination collation before writing any timers", async (t) => {
    await seed("quorieldb", "forgedb", [timer("first"), timer("shared")])
    await Database.set(timer("SHARED"))
    const get = Database.get.bind(Database)
    t.mock.method(Database, "get", (kind: TimerKind, name: string) => get(kind, name.toUpperCase()))
    const writes = t.mock.method(Database, "set")
    assert.equal(await Database.migrate("quorieldb"), null)
    assert.equal(writes.mock.callCount(), 0)
    assert.deepEqual(await contentsOf("quorieldb"), ["timeout:first", "timeout:shared"])
})

it("names the timer that holds the ID when the destination ignores case", async (t) => {
    await seed("quorieldb", "forgedb", [timer("NAME"), timer("name")])
    const get = Database.get.bind(Database)
    t.mock.method(Database, "get", (kind: TimerKind, name: string) => get(kind, name.toUpperCase()))
    const log = t.mock.method(Logger, "error", () => undefined)
    assert.equal(await Database.migrate("quorieldb"), null)
    assert.match(String(log.mock.calls[0].arguments[1]), /"timeout:name".+"timeout:NAME"/)
    assert.deepEqual(await contentsOf("forgedb"), [])
})

it("leaves a newer schema in the source even if its name is taken", async () => {
    const newer = Object.assign(timer("newer"), { version: Timer.SCHEMA_VERSION + 1 })
    await seed("forgedb", "quorieldb", [newer, timer("known")])
    await Database.set(timer("newer", 5000))
    assert.deepEqual(await Database.migrate("forgedb"), { moved: 1, skipped: ["timeout:newer"], drained: false })
    assert.deepEqual(await contentsOf("forgedb"), ["timeout:newer"])
    assert.equal((await Database.get(TimerKind.timeout, "newer"))?.duration, 5000)
})

describe("undoing a failed migration", () => {
    for (const from of ["forgedb", "quorieldb"] as const) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb"
        for (const keepSource of [false, true]) {
            const transfer = `${keepSource ? "copy" : "move"} from ${from}`

            it(`removes the copies when a write fails during a ${transfer}`, async (t) => {
                await seed(from, to, [timer("first"), timer("second")])
                await Database.set(timer("local"))
                failSecondWrite(t)
                assert.equal(await Database.migrate(from, keepSource), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:local"])
                assert.deepEqual(await contentsOf(from), ["timeout:first", "timeout:second"])

                assert.equal((await Database.migrate(from, keepSource))?.moved, 2)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:local", "timeout:second"])
            })

            it(`removes a copy that lost a field during a ${transfer}`, async (t) => {
                await seed(from, to, [timer("fragile")])
                const set = Database.set.bind(Database)
                t.mock.method(Database, "set", (row: Timer) => set(Timer.from({ ...row, code: "changed" })))
                assert.equal(await Database.migrate(from, keepSource), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), [])
                assert.deepEqual(await contentsOf(from), ["timeout:fragile"])

                assert.equal((await Database.migrate(from, keepSource))?.moved, 1)
            })

            it(`continues with a ${transfer} if the copies could not be removed`, async (t) => {
                // The remaining timer is older than the copied one and has not finished
                await seed(from, to, [timer("first"), aged(1000, "second")])
                failSecondWrite(t)
                t.mock.method(Database["activeStore"], "delete", async () => {
                    throw new Error("connection lost")
                })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:first"])
                assert.deepEqual(await contentsOf(from), ["timeout:first", "timeout:second"])

                assert.equal((await Database.migrate(from, keepSource))?.moved, 1)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })
        }

        it(`keeps a timer that replaced a copy from ${from}`, async (t) => {
            await seed(from, to, [timer("first"), timer("second")])
            const store = Database["activeStore"]
            failSecondWrite(t, () => store.set(aged(1000, "first", 5000)))
            assert.equal(await Database.migrate(from), null)
            assert.equal((await Database.get(TimerKind.timeout, "first"))?.duration, 5000)
        })
    }
})

describe("sharing the databases with another migration", () => {
    /** Fails the second write and runs a step of another process right before the rollback deletes a copy. */
    function interruptRollback(t: TestContext, step: () => Promise<unknown>) {
        const store = Database["activeStore"]
        const remove = store.delete.bind(store)
        t.mock.method(store, "delete", async (...args: Parameters<typeof remove>) => {
            await step()
            return await remove(...args)
        })
        failSecondWrite(t)
    }

    for (const from of ["forgedb", "quorieldb"] as const) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb"
        for (const keepSource of [false, true]) {
            const transfer = `${keepSource ? "copy" : "move"} from ${from}`

            /** Populates the source and returns the steps that the other migration performs on the first timer. */
            async function share(first: Timer) {
                await seed(from, to, [first, timer("second")])
                const source = await Database.open(from)
                const store = Database["activeStore"]
                const complete = async () => {
                    if (keepSource) await store.recordCopy(copyId(first))
                    else await source.delete(first.kind, first.name)
                }
                return { source, store, complete }
            }

            it(`keeps a timer that another ${transfer} wrote`, async (t) => {
                const second = timer("second")
                await seed(from, to, [timer("first"), second])
                const store = Database["activeStore"]
                failSecondWrite(t, () => store.set(second))
                assert.equal(await Database.migrate(from, keepSource), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:second"])

                assert.equal((await Database.migrate(from, keepSource))?.moved, 1)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            it(`keeps a timer that another ${transfer} completed and changed`, async (t) => {
                const first = timer("first")
                const { store, complete } = await share(first)
                failSecondWrite(t, async () => {
                    await complete()
                    await store.set(Timer.from({ ...first, data: "changed" }))
                })
                assert.equal(await Database.migrate(from, keepSource), null)
                assert.equal((await Database.get(first.kind, first.name))?.data, "changed")
            })

            it(`keeps a timer that another ${transfer} completes during the rollback`, async (t) => {
                const { complete } = await share(timer("first"))
                interruptRollback(t, complete)
                assert.equal(await Database.migrate(from, keepSource), null)
                assert.deepEqual(await contentsOf(to), ["timeout:first"])
            })

            it(`keeps a timer that another ${transfer} changes during the rollback`, async (t) => {
                const first = timer("first")
                const { store, complete } = await share(first)
                interruptRollback(t, async () => {
                    await complete()
                    await store.set(Timer.from({ ...first, data: "changed" }))
                })
                assert.equal(await Database.migrate(from, keepSource), null)
                assert.equal((await Database.get(first.kind, first.name))?.data, "changed")
            })

            it(`does not write a timer again if another ${transfer} finishes it during the rollback`, async (t) => {
                const { store, complete } = await share(timer("first"))
                const finish = store.delete.bind(store, TimerKind.timeout, "first")
                interruptRollback(t, async () => {
                    await complete()
                    await finish()
                })
                assert.equal(await Database.migrate(from, keepSource), null)
                assert.deepEqual(await contentsOf(to), [])
            })

            it(`writes a copy again if the rollback of a ${transfer} loses the reply to its deletion`, async (t) => {
                const { store, complete } = await share(timer("first"))
                const remove = store.delete.bind(store)
                const loseReply = async (...args: Parameters<typeof remove>) => {
                    await complete()
                    await remove(...args)
                    return await disconnected()
                }
                t.mock.method(store, "delete", loseReply, { times: 1 })
                failSecondWrite(t)
                assert.equal(await Database.migrate(from, keepSource), null)
                assert.deepEqual(await contentsOf(to), ["timeout:first"])
            })

            it(`writes a copy again if another ${transfer} removed it`, async (t) => {
                const { store } = await share(timer("first"))
                const write = Database.set.bind(Database)
                t.mock.method(Database, "set", async (row: Timer, insertOnly: boolean) => {
                    await write(row, insertOnly)
                    if (row.name === "second") await store.delete(TimerKind.timeout, "first")
                })
                assert.equal((await Database.migrate(from, keepSource))?.moved, 2)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            it(`writes a copy again if another ${transfer} removes it during the last step`, async (t) => {
                const { source, store } = await share(timer("first"))
                t.mock.method(Database, "open", async () => source)
                const undo = () => store.delete(TimerKind.timeout, "first")
                const record = store.recordCopy.bind(store)
                const recordAfterUndo = async (id: string) => {
                    await undo()
                    await record(id)
                }
                const remove = source.delete.bind(source)
                const removeAfterUndo = async (...args: Parameters<typeof remove>) => {
                    await undo()
                    return await remove(...args)
                }
                if (keepSource) t.mock.method(store, "recordCopy", recordAfterUndo, { times: 1 })
                else t.mock.method(source, "delete", removeAfterUndo, { times: 1 })
                assert.equal((await Database.migrate(from, keepSource))?.moved, 2)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            // A copy never deletes the original
            if (keepSource) {
                it(`repeats a ${transfer} whose recorded copy could not be written again`, async (t) => {
                    const { store } = await share(timer("first"))
                    const record = store.recordCopy.bind(store)
                    const recordAfterUndo = async (id: string) => {
                        await store.delete(TimerKind.timeout, "first")
                        t.mock.method(store, "set", disconnected)
                        await record(id)
                    }
                    t.mock.method(store, "recordCopy", recordAfterUndo, { times: 1 })
                    assert.equal(await Database.migrate(from, true), null)
                    t.mock.restoreAll()
                    assert.equal((await Database.migrate(from, true))?.moved, 1)
                    assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
                })
                continue
            }

            it(`writes a copy again if the reply to a deletion from ${from} is lost`, async (t) => {
                const { source, store } = await share(timer("first"))
                t.mock.method(Database, "open", async () => source)
                const remove = source.delete.bind(source)
                const loseReply = async (...args: Parameters<typeof remove>) => {
                    await store.delete(TimerKind.timeout, "first")
                    await remove(...args)
                    return await disconnected()
                }
                t.mock.method(source, "delete", loseReply, { times: 1 })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            it(`does not write a timer from ${from} again after another process moved and finished it`, async (t) => {
                const { source, store, complete } = await share(timer("first"))
                t.mock.method(Database, "open", async () => source)
                const remove = source.delete.bind(source)
                const removeTooLate = async (...args: Parameters<typeof remove>) => {
                    await complete()
                    await store.delete(TimerKind.timeout, "first")
                    return await remove(...args)
                }
                t.mock.method(source, "delete", removeTooLate, { times: 1 })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:second"])
            })

            it(`does not return a timer to ${from} if another process writes its copy first`, async (t) => {
                const { store, complete } = await share(timer("first"))
                const write = store.set.bind(store)
                const writeSecond = async (row: Timer, insertOnly?: boolean) => {
                    await write(row)
                    await write(row, insertOnly)
                }
                interruptRollback(t, async () => {
                    await complete()
                    t.mock.method(store, "set", writeSecond, { times: 1 })
                })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(from), ["timeout:second"])
                assert.deepEqual(await contentsOf(to), ["timeout:first"])
            })

            it(`returns a timer to ${from} if the rollback cannot write its copy again`, async (t) => {
                const { store, complete } = await share(timer("first"))
                interruptRollback(t, async () => {
                    await complete()
                    t.mock.method(store, "set", disconnected)
                })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(from), ["timeout:first", "timeout:second"])

                assert.equal((await Database.migrate(from))?.moved, 2)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            it(`returns a timer to ${from} if the last step loses the connection to ${to}`, async (t) => {
                const { source, store } = await share(timer("first"))
                t.mock.method(Database, "open", async () => source)
                const remove = source.delete.bind(source)
                const removeAfterUndo = async (...args: Parameters<typeof remove>) => {
                    await store.delete(TimerKind.timeout, "first")
                    t.mock.method(store, "get", disconnected)
                    return await remove(...args)
                }
                t.mock.method(source, "delete", removeAfterUndo, { times: 1 })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(from), ["timeout:first", "timeout:second"])

                assert.equal((await Database.migrate(from))?.moved, 1)
                assert.deepEqual(await contentsOf(to), ["timeout:first", "timeout:second"])
            })

            it(`writes a copy again if the rollback loses the connection to ${from}`, async (t) => {
                const { source, complete } = await share(timer("first"))
                t.mock.method(Database, "open", async () => source)
                interruptRollback(t, async () => {
                    await complete()
                    t.mock.method(source, "get", disconnected)
                })
                assert.equal(await Database.migrate(from), null)
                t.mock.restoreAll()
                assert.deepEqual(await contentsOf(to), ["timeout:first"])
            })
        }

        it(`does not write a timer from ${from} again after another process copied and finished it`, async (t) => {
            const first = timer("first")
            await seed(from, to, [first, timer("second")])
            await Database.set(first)
            const store = Database["activeStore"]
            const write = Database.set.bind(Database)
            t.mock.method(Database, "set", async (row: Timer, insertOnly: boolean) => {
                await store.recordCopy(copyId(first))
                await store.delete(first.kind, first.name)
                await write(row, insertOnly)
            })
            assert.equal((await Database.migrate(from, true))?.moved, 1)
            assert.deepEqual(await contentsOf(to), ["timeout:second"])
        })
    }
})

describe("running it more than once", () => {
    it("does nothing the second time", async () => {
        await seed("forgedb", "quorieldb", [timer("once")])
        await Database.migrate("forgedb")

        const again = await Database.migrate("forgedb")

        assert.deepEqual(again, { moved: 0, skipped: [], drained: true })
        assert.deepEqual(await contentsOf("quorieldb"), ["timeout:once"])
    })

    it("cannot resurrect a timer that already fired", async () => {
        await seed("forgedb", "quorieldb", [timer("spent")])
        await Database.migrate("forgedb")

        // Simulate a restored timeout completing and deleting its record
        await Database.delete(TimerKind.timeout, "spent")
        await Database.migrate("forgedb")

        assert.deepEqual(await contentsOf("quorieldb"), [])
    })
})

it("allows the same name under different timer kinds", async () => {
    await seed("forgedb", "quorieldb", [timer("shared")])
    await Database.set(timer("shared", 60000, TimerKind.interval))
    assert.equal((await Database.migrate("forgedb"))?.moved, 1)
    assert.deepEqual(await contentsOf("quorieldb"), ["interval:shared", "timeout:shared"])
})

it("waits for the migration result from shard zero without migrating again", async (t) => {
    const options = { storage: "quorieldb", migrateFrom: "forgedb" } as const
    const leader = new ForgeTimers(options)
    const migrate = t.mock.method(Database, "migrate")
    const client = clientWith("forge.db", "QuorielDB")
    Object.assign(client, {
        shard: {
            ids: [1],
            broadcastEval: async (fn: unknown, request: { shard: number; context: unknown }) => {
                assert.equal(request.shard, 0)
                return new Function("context", `return (${fn})(this, context)`).call(
                    { getExtension: () => leader },
                    request.context
                )
            },
        },
    })
    for (const ready of [true, false]) {
        leader.ready = Promise.resolve(ready)
        const ext = new ForgeTimers(options)
        assert.equal(await ext["connectDatabase"](client), ready)
    }
    assert.equal(migrate.mock.callCount(), 0)
})

it("migrates on the lowest shard of a manager without shard zero", async () => {
    await seed("forgedb", "quorieldb", [timer("hosted")])
    const client = clientWith("forge.db", "QuorielDB")
    Object.assign(client, {
        shard: {
            ids: [2],
            broadcastEval: async (_: unknown, { shard }: { shard: number }) => {
                throw new Error(`Shard ${shard} could not be found.`)
            },
        },
    })
    const ext = new ForgeTimers({ storage: "quorieldb", migrateFrom: "forgedb" })
    assert.equal(await ext["connectDatabase"](client), true)
    assert.deepEqual(await contentsOf("quorieldb"), ["timeout:hosted"])
})

describe("copying instead of moving", () => {
    for (const from of ["quorieldb", "forgedb"] as const) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb"

        it(`recovers a verified copy from ${from} when recording its history failed`, async (t) => {
            await seed(from, to, [timer("interrupted")])
            const store = Database["activeStore"]
            const history = t.mock.method(store as Required<typeof store>, "recordCopy", async () => {
                throw new Error("interrupted")
            })
            assert.equal(await Database.migrate(from, true), null)
            history.mock.restore()
            await Database.use(to)
            assert.deepEqual(await contentsOf(to), ["timeout:interrupted"])
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            await Database.delete(TimerKind.timeout, "interrupted")
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            assert.deepEqual(await contentsOf(to), [])
            assert.deepEqual(await contentsOf(from), ["timeout:interrupted"])
        })

        it(`skips a copy from ${from} completed by another process during the scan`, async (t) => {
            await seed(from, to, [timer("completed")])
            const store = Database["activeStore"] as Required<ITimerStore>
            const begin = store.beginCopy.bind(store)
            t.mock.method(store, "beginCopy", async (id: string) => {
                await store.recordCopy(id)
                await begin(id)
            })
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            assert.deepEqual(await contentsOf(to), [])
        })

        it(`recognizes copies an older version made from ${from}`, async () => {
            const beat = timer("beat", 60_000, TimerKind.interval)
            const later = timer("later")
            const held = timer("held")
            await seed(from, to, [beat, later, held])
            // Older versions left no copy history, and the bot has ticked one copy and paused another since
            await Database.set(tick(beat))
            await Database.set(Timer.from({ ...held, pausedAt: held.timestamp }))
            await Database.set(later)

            const extension = new ForgeTimers({ storage: to, migrateFrom: from, keepSource: true })
            assert.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), true)
            assert.equal((await Database.get(beat.kind, beat.name))?.fireAt, tick(beat).fireAt)
            assert.equal((await Database.get(held.kind, held.name))?.pausedAt, held.timestamp)

            await Database.wipe()
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            assert.deepEqual(await contentsOf(to), [], "a finished timer came back")
            assert.deepEqual(await contentsOf(from), ["interval:beat", "timeout:held", "timeout:later"])
        })

        it(`allows names from ${from} reused after an older version copied the timers`, async () => {
            const beat = timer("beat", 60_000, TimerKind.interval)
            await seed(from, to, [beat, aged(1000, "reused"), timer("missing")])
            await Database.set(tick(beat))
            await Database.set(timer("reused", 5000))

            assert.equal((await Database.migrate(from, true))?.moved, 1)
            assert.deepEqual(await contentsOf(to), ["interval:beat", "timeout:missing", "timeout:reused"])
            assert.equal((await Database.get(TimerKind.timeout, "reused"))?.duration, 5000)

            await Database.wipe()
            assert.equal((await Database.migrate(from, true))?.moved, 0, "the earlier copies were not recorded")
        })

        it(`rejects reused names if no copy from ${from} has changed since`, async () => {
            const waiting = timer("waiting")
            await seed(from, to, [waiting, aged(1000, "reused")])
            // The destination can also hold the original of a timer that was copied to the source
            await Database.set(waiting)
            await Database.set(timer("reused", 5000))
            assert.equal(await Database.migrate(from, true), null)
        })

        const behind = timer("behind", 60_000, TimerKind.interval)
        for (const [conflict, original, stored] of [
            ["an older timer under the same name", timer("taken"), aged(1000, "taken", 5000)],
            ["an earlier state of a timer", tick(behind), behind],
        ] as const) {
            it(`rejects ${conflict} even if an older version copied timers from ${from}`, async () => {
                const beat = timer("beat", 60_000, TimerKind.interval)
                await seed(from, to, [beat, original])
                await Database.set(tick(beat))
                await Database.set(stored)
                assert.equal(await Database.migrate(from, true), null)
            })
        }

        it(`rejects a changed copy once a migration from ${from} was recorded`, async () => {
            const beat = tick(timer("beat", 60_000, TimerKind.interval))
            await seed(from, to, [beat, timer("waiting")])
            await Database.migrate(from, true)
            await Database.set(tick(tick(beat)))

            // The bot returned to the source without migrating back
            await Database.use(from)
            await Database.set(tick(beat))
            await Database.use(to)
            assert.equal(await Database.migrate(from, true), null)
        })

        it(`rejects an unverified copy from ${from} that differs from the original`, async (t) => {
            await seed(from, to, [timer("lossy")])
            const set = Database.set.bind(Database)
            t.mock.method(Database, "set", (row: Timer) => set(Timer.from({ ...row, code: "changed" })))
            // The process stopped before it could remove the copy
            t.mock.method(Database["activeStore"], "delete", async () => {
                throw new Error("connection lost")
            })
            assert.equal(await Database.migrate(from, true), null)
            t.mock.restoreAll()
            assert.equal(await Database.migrate(from, true), null)
        })

        it(`leaves timers copied from ${from} alone after keepSource is removed`, async () => {
            await seed(from, to, [aged(1000, "finished"), aged(1000, "replaced"), timer("waiting")])
            await Database.migrate(from, true)
            await Database.delete(TimerKind.timeout, "finished")
            await Database.set(timer("replaced", 5000))

            assert.deepEqual(await Database.migrate(from), { moved: 0, skipped: [], drained: false })
            assert.deepEqual(await contentsOf(to), ["timeout:replaced", "timeout:waiting"])
            assert.deepEqual(await contentsOf(from), ["timeout:finished", "timeout:replaced", "timeout:waiting"])
        })

        it(`does not copy the same timeout twice from ${from} after a restart`, async () => {
            await seed(from, to, [timer("once")])
            assert.equal((await Database.migrate(from, true))?.moved, 1)
            await Database.use(to)
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            await Database.delete(TimerKind.timeout, "once")
            await Database.use(to)
            assert.equal((await Database.migrate(from, true))?.moved, 0)
            assert.deepEqual(await contentsOf(to), [])
            assert.deepEqual(await contentsOf(from), ["timeout:once"])
        })
    }

    it("leaves the source untouched", async () => {
        await seed("forgedb", "quorieldb", [timer("kept")])

        const result = await Database.migrate("forgedb", true)

        assert.equal(result!.moved, 1)
        assert.equal(result!.drained, false)
        assert.deepEqual(await contentsOf("forgedb"), ["timeout:kept"])
        assert.deepEqual(await contentsOf("quorieldb"), ["timeout:kept"])
    })
})

describe("telling a changed copy from an earlier state of its source", () => {
    const reminder = timer("reminder")
    const beat = timer("beat", 60_000, TimerKind.interval)
    const daily = new Timer({ name: "daily", kind: TimerKind.cron, code: "", cron: "0 9 * * *", timezone: "UTC" })
    const state = (of: Timer, change: Partial<Timer>) => Timer.from({ ...of, ...change })
    const ticked = tick(beat)
    const paused = { pausedAt: beat.timestamp + 1000 }

    type States = Array<[change: string, earlier: Timer, later: Timer]>
    const recognized: States = [
        ["extended", reminder, state(reminder, { fireAt: reminder.fireAt + 60_000 })],
        ["brought forward", reminder, state(reminder, { fireAt: reminder.fireAt - 60_000 })],
        ["given a shorter delay", reminder, state(reminder, { duration: 1000, fireAt: reminder.timestamp + 2000 })],
        ["paused", reminder, state(reminder, paused)],
        ["resumed", state(reminder, paused), state(reminder, { fireAt: reminder.fireAt + 5000 })],
        ["run once more", ticked, tick(ticked)],
        ["paused after a tick", ticked, state(ticked, paused)],
        ["run on schedule", daily, state(daily, { fireAt: daily.fireAt + 86_400_000 })],
    ]
    // The records do not show which of these states came first
    const ambiguous: States = [
        ["given a shorter interval", ticked, state(beat, { duration: 1000, fireAt: beat.fireAt + 2000 })],
        ["given another expression", daily, state(daily, { cron: "0 8 * * *", fireAt: daily.fireAt - 3_600_000 })],
        ["given another time zone", daily, state(daily, { timezone: "Asia/Tokyo", fireAt: daily.fireAt - 32_400_000 })],
        ["resumed before its next match", state(daily, paused), daily],
    ]

    // Wiping the timers keeps the copy history, so every test needs records of its own
    for (const [change, earlier, later] of recognized) {
        it(`keeps a copy that was ${change}`, async () => {
            const data = `kept, ${change}`
            await seed("forgedb", "quorieldb", [state(earlier, { data })])
            await Database.set(state(later, { data }))
            assert.equal((await Database.migrate("forgedb", true))?.moved, 0)
        })
    }

    for (const [change, earlier, later] of [...recognized, ...ambiguous]) {
        it(`stops if the source was ${change}`, async () => {
            const data = `stopped, ${change}`
            await seed("forgedb", "quorieldb", [state(later, { data })])
            await Database.set(state(earlier, { data }))
            assert.equal(await Database.migrate("forgedb", true), null)
        })
    }
})

describe("going back to the previous database", () => {
    for (const from of ["forgedb", "quorieldb"] as const) {
        const to = from === "forgedb" ? "quorieldb" : "forgedb"
        for (const keepSource of [false, true]) {
            const transfer = keepSource ? "copy" : "move"

            it(`rejects a ${transfer} to ${from} while it holds copied timers`, async () => {
                await seed(from, to, [timer("finished"), timer("waiting")])
                await Database.migrate(from, true)
                await Database.delete(TimerKind.timeout, "finished")
                await Database.use(from)
                await Database.set(timer("local"))

                const extension = new ForgeTimers({ storage: from, migrateFrom: to, keepSource })
                const failures: string[] = []
                extension.emitter.on("databaseFail", ({ event }) => failures.push(event!.failReason!))
                assert.equal(await extension["connectDatabase"](clientWith("QuorielDB", "forge.db")), false)
                assert.equal(failures.length, 1)
                assert.match(failures[0], /: timeout:finished, timeout:waiting\./)
                assert.deepEqual(await contentsOf(from), ["timeout:finished", "timeout:local", "timeout:waiting"])
                assert.deepEqual(await contentsOf(to), ["timeout:waiting"])
            })

            it(`allows a ${transfer} to ${from} once its copied timers are deleted`, async () => {
                await seed(from, to, [timer("waiting")])
                await Database.migrate(from, true)
                await Database.use(from)
                await Database.wipe()
                assert.equal((await Database.migrate(to, keepSource))?.moved, 1)
                assert.equal((await Database.migrate(to, keepSource))?.moved, 0, "the next start was rejected")

                await Database.use(to)
                await Database.wipe()
                assert.equal((await Database.migrate(from, keepSource))?.moved, 1, "the first copy was remembered")
            })
        }

        it(`rejects a move to ${from} after all copies of its timers have finished`, async () => {
            await seed(from, to, [timer("finished")])
            await Database.migrate(from, true)
            await Database.wipe()
            await Database.use(from)
            assert.equal(await Database.migrate(to), null)
        })
    }
})

describe("a target that loses a write", () => {
    it("stops without dropping anything from the source", async () => {
        await seed("forgedb", "quorieldb", [timer("fragile"), timer("fine")])

        const real = Database.get
        // Simulate a successful write that fails read-back verification
        Database.get = (async (kind: TimerKind, name: string) =>
            name === "fragile" ? null : await real.call(Database, kind, name)) as typeof Database.get

        try {
            assert.equal(await Database.migrate("forgedb"), null)
        } finally {
            Database.get = real
        }

        assert.ok(
            (await contentsOf("forgedb")).includes("timeout:fragile"),
            "the source lost a timer the target never kept"
        )
    })
})

describe("refusing to run", () => {
    it("blocks restore if migration cannot verify the destination", async (t) => {
        t.mock.method(Database, "migrate", async () => null)
        const ext = new ForgeTimers({ storage: "quorieldb", migrateFrom: "forgedb" })
        const events: string[] = []
        ext.emitter.on("databaseFail", () => {
            events.push("failed")
        })
        ext.emitter.on("databaseConnect", () => {
            events.push("connected")
        })
        assert.equal(await ext["connectDatabase"](clientWith("QuorielDB", "forge.db")), false)
        assert.deepEqual(events, ["failed"])
    })

    for (const [from, to] of [
        ["forgedb", "quorieldb"],
        ["quorieldb", "forgedb"],
    ] as const) {
        it(`restores only ${to} when the ${from} extension is missing`, async (t) => {
            await seed(from, to, [timer("stranded")])
            await Database.set(timer("local"))
            await Database.destroy()
            const log = t.mock.method(Logger, "error", () => undefined)
            const migrate = t.mock.method(Database, "migrate")
            const extension = new ForgeTimers({ storage: to, migrateFrom: from })
            const events: string[] = []
            extension.emitter.on("databaseConnect", () => void events.push("connected"))
            extension.emitter.on("databaseFail", () => void events.push("failed"))
            const harness = attach(extension, [Database.extensionOf(to)])
            t.after(() => harness.disarm())
            assert.equal(await extension.ready, true)
            harness.channels.set("chan-1", { id: "chan-1" })
            await harness.ready()
            assert.deepEqual(events, ["connected"])
            assert.equal(migrate.mock.callCount(), 0)
            assert.ok(
                log.mock.calls.some(({ arguments: args }) => String(args[0]).includes(Database.extensionOf(from)))
            )
            assert.deepEqual([...harness.client.timeouts.keys()], ["local"])
            await Database.set(timer("new"))
            assert.deepEqual(await contentsOf(to), ["timeout:local", "timeout:new"])
            assert.deepEqual(await contentsOf(from), ["timeout:stranded"])
        })
    }

    it("returns null when both ends are the same backend", async () => {
        await Database.use("quorieldb")
        assert.equal(await Database.migrate("quorieldb"), null)
    })
})
