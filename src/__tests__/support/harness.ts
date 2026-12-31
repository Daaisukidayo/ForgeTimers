import { DataBaseManager } from "@tryforge/forge.db"
import {
    ArgType,
    Compiler,
    Context,
    EventManager,
    FunctionManager,
    ForgeClient,
    Interpreter,
    Logger,
    NativeFunction,
} from "@tryforge/forgescript"
import { DiscordAPIError, Guild } from "discord.js"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, beforeEach } from "node:test"
import { ForgeTimers } from "../.."
import { Database, Timer, TimerKind, TimerStorage } from "../../structures"

export class ConfigSeed extends DataBaseManager {
    public database = "seed"
    public entityManager = { sqlite: [], mongodb: [], mysql: [], postgres: [] }
}

export type TestDatabase = "sqlite" | "postgres" | "mysql" | "mongodb" | "quoriel"

export type SqlDatabase = Exclude<TestDatabase, "sqlite" | "quoriel">

export type TestConnection =
    | { type: "better-sqlite3" | "quoriel"; folder: string }
    | { type: "postgres" | "mysql" | "mongodb"; url: string; extra?: object }

export const DATABASE_ENV: Record<SqlDatabase, string> = {
    postgres: "FORGETIMERS_TEST_POSTGRES",
    mysql: "FORGETIMERS_TEST_MYSQL",
    mongodb: "FORGETIMERS_TEST_MONGODB",
}

export function connectionFor(target: TestDatabase): TestConnection | null {
    if (target === "sqlite" || target === "quoriel") {
        const folder = mkdtempSync(join(tmpdir(), "forgetimers-test-"))
        return { type: target === "quoriel" ? "quoriel" : "better-sqlite3", folder }
    }

    const url = process.env[DATABASE_ENV[target]]
    if (!url) return null
    if (target !== "mysql") return { type: target, url }

    // Without TLS, mysql2 requests the public key that a MySQL 8 login needs only if this is set
    return { type: target, url, extra: { allowPublicKeyRetrieval: true } }
}

export interface IFakeTarget {
    id?: string
    channel?: { id: string; partial?: boolean } | null
    guild?: { id: string } | null
    author?: { id: string } | null
}

export interface ITestClient {
    client: any
    ext: ForgeTimers

    channels: Map<string, unknown>
    users: Map<string, unknown>
    members: Map<string, unknown>

    fetches: { channels: number; commands: number }
    commands: unknown[]

    channelError?: unknown

    guilds: Set<string>

    ready(): Promise<void>

    disarm(): void

    reset(): void
}

let seeded = false

export const marks: string[] = []

/** Waits for the condition to become true. */
export async function waitFor(condition: () => boolean | Promise<boolean>, timeout = 5000) {
    const deadline = Date.now() + timeout

    while (Date.now() < deadline) {
        if (await condition()) return true
        await new Promise((r) => setTimeout(r, 10))
    }

    return await condition()
}

let nativesLoaded = false
let markRegistered = false

function quietly(work: () => void) {
    const warn = Logger.warn
    Logger.warn = () => undefined

    try {
        work()
    } finally {
        Logger.warn = warn
    }
}

function registerMark() {
    if (markRegistered) return
    markRegistered = true

    FunctionManager.add(
        new NativeFunction({
            name: "$testMark",
            version: "1.0.0",
            description: "Records that this point was reached, for the test suite",
            unwrap: true,
            brackets: true,
            args: [{ name: "label", description: "What to record", rest: false, required: true, type: ArgType.String }],
            execute(ctx, [label]) {
                marks.push(label as string)
                return this.success()
            },
        })
    )

    // Simulate an unexpected error in a user command
    FunctionManager.add(
        new NativeFunction({
            name: "$testBoom",
            version: "1.0.0",
            description: "Throws, for the test suite",
            unwrap: true,
            execute() {
                throw new Error("the command blew up")
            },
        })
    )
}

/** ForgeDB leaves this interval active after disconnect. Unref it to allow the test process to exit. */
const FORGE_DB_WATCHDOG = 10_000

const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = ((handler: never, ms?: number, ...rest: never[]) => {
    const handle = realSetTimeout(handler, ms as never, ...rest)
    if (ms === FORGE_DB_WATCHDOG) handle.unref?.()
    return handle
}) as typeof globalThis.setTimeout

/** Creates a minimal client for extension tests without running `boot()`. */
export function attach(ext: ForgeTimers, extensions = ["forge.db", "QuorielDB"]): ITestClient {
    const booted = structuredClone({
        timeoutConfig: ext.options.timeoutConfig,
        intervalConfig: ext.options.intervalConfig,
        cronConfig: ext.options.cronConfig,
        pruneUnknownGuilds: ext.options.pruneUnknownGuilds,
    })
    const channels = new Map<string, unknown>()
    const users = new Map<string, unknown>()
    const members = new Map<string, unknown>()
    const guilds = new Set<string>()
    const handlers: Array<() => unknown> = []

    const fetches = { channels: 0, commands: 0 }

    const harness: ITestClient = {
        ext,
        channels,
        users,
        members,
        fetches,
        commands: [],
        guilds,
        client: undefined,
        async ready() {
            for (const handler of handlers) await handler()
        },
        disarm() {
            // Release claims as well as scheduled handles between tests
            ext.timersManager?.standDown()
            // The next test restores timers in the same process
            if (ext.timersManager) ext.timersManager["scheduler"].stoodDown = false
        },
        reset() {
            harness.disarm()
            marks.length = 0

            harness.channelError = undefined
            harness.commands = []
            harness.client.shard = null
            harness.fetches.channels = 0
            harness.fetches.commands = 0

            guilds.clear()
            users.clear()
            members.clear()

            // Prevent channel lookups from resolving data from the previous test
            channels.clear()
            channels.set("chan-1", { id: "chan-1" })

            ext.options.timeoutConfig = structuredClone(booted.timeoutConfig)
            ext.options.intervalConfig = structuredClone(booted.intervalConfig)
            ext.options.cronConfig = structuredClone(booted.cronConfig)
            ext.options.pruneUnknownGuilds = booted.pruneUnknownGuilds
        },
    }

    harness.client = {
        // Migration looks up the source extension on the client
        options: { extensions: extensions.map((name) => ({ name })) },
        canRespondToBots: ForgeClient.prototype.canRespondToBots,
        timeouts: new Map<string, NodeJS.Timeout>(),
        intervals: new Map<string, NodeJS.Timeout>(),
        shard: null,
        guilds: {
            cache: {
                has: (id: string) => guilds.has(id),
                // Member lookups require a visible guild. ForgeScript recognizes a guild target by its class
                get: (id: string) =>
                    guilds.has(id)
                        ? Object.assign(Object.create(Guild.prototype), {
                              id,
                              members: { fetch: async (userID: string) => members.get(userID) ?? null },
                          })
                        : undefined,
            },
        },
        application: { id: "app-1" },
        users: { fetch: async (id: string) => users.get(id) ?? null },
        channels: {
            cache: channels,
            fetch: async (id: string) => {
                fetches.channels++
                if (harness.channelError) throw harness.channelError
                return channels.get(id) ?? null
            },
        },
        commands: {
            toArray: () => {
                fetches.commands++
                return harness.commands
            },
        },
        getExtension: () => ext,
        once: (_event: string, handler: () => unknown) => handlers.push(handler),
    }

    harness.client.events = new EventManager(harness.client as unknown as ForgeClient)

    quietly(() => {
        ext.init(harness.client as unknown as ForgeClient)

        if (!nativesLoaded) {
            FunctionManager.loadNative()
            nativesLoaded = true
        }
    })

    registerMark()

    return harness
}

export async function boot(
    options: ConstructorParameters<typeof ForgeTimers>[0] = {},
    target: TestDatabase = "sqlite"
) {
    const connection = connectionFor(target)
    if (!connection) throw new Error(`${DATABASE_ENV[target as SqlDatabase]} is not set`)

    const folder = "folder" in connection ? connection.folder : undefined
    const home = process.cwd()

    if (target === "quoriel") {
        // The QuorielDB store path depends on the working directory
        options = { ...options, storage: "quorieldb" }
        process.chdir(folder!)
    } else if (!seeded) {
        new ConfigSeed(connection as never)
        seeded = true
    }

    const harness = attach(new ForgeTimers(options))

    await harness.ext.ready
    await Database.wipe().catch(() => undefined)

    async function cleanup() {
        await Database.wipe().catch(() => undefined)
        await Database.destroy().catch(() => undefined)

        process.chdir(home)
        if (!folder) return

        try {
            rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        } catch {
            void 0
        }
    }

    return Object.assign(harness, { folder, cleanup })
}

export async function run(harness: ITestClient, code: string, target: IFakeTarget = { channel: { id: "chan-1" } }) {
    return await Interpreter.run(
        new Context({
            client: harness.client,
            data: Compiler.compile(code),
            command: null,
            obj: target as never,
            doNotSend: true,
            redirectErrorsToConsole: true,
        })
    )
}

export type TestHarness = Awaited<ReturnType<typeof boot>>

export interface IHarnessSetup {
    options?: ConstructorParameters<typeof ForgeTimers>[0]

    target?: TestDatabase

    setup?(harness: TestHarness): void | Promise<void>
}

export function useHarness(assign: (harness: TestHarness) => void, config: IHarnessSetup = {}) {
    let harness: TestHarness

    before(async () => {
        harness = await boot(config.options ?? {}, config.target ?? "sqlite")
        harness.reset()

        assign(harness)
        await config.setup?.(harness)
    })

    beforeEach(async () => {
        restoreDatabase()
        harness.reset()
        await Database.wipe()
    })

    after(async () => {
        restoreDatabase()
        harness.disarm()
        await harness.cleanup()
    })
}

export function useTempHome(prefix: string) {
    const home = process.cwd()
    const folder = mkdtempSync(join(tmpdir(), `${prefix}-`))

    before(() => {
        process.chdir(folder)
        new ConfigSeed({ type: "better-sqlite3", folder: "forgedb" } as never)
    })

    after(async () => {
        await Database.destroy().catch(() => undefined)
        process.chdir(home)

        try {
            // A second backend may still hold the directory open
            rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        } catch {
            void 0
        }
    })

    return folder
}

export const marked = (mark: string) => waitFor(() => marks.includes(mark))

export const apiError = (status: number, code: number, message: string) =>
    new DiscordAPIError({ message, code } as never, code, status, "GET", "/channels/x", {})

export async function contentsOf(storage: TimerStorage) {
    // Closing this shared handle would disconnect the active store
    const store = await Database.open(storage)
    const all = await store.getAll()

    return all.map((timer) => timer.id).sort()
}

type DatabaseCall = "set" | "delete" | "get" | "getAll" | "replace" | "wipe"

const patched = new Map<DatabaseCall, unknown>()

export function patchDatabase<K extends DatabaseCall>(
    call: K,
    make: (real: (typeof Database)[K]) => (typeof Database)[K]
) {
    const real = Database[call]
    if (!patched.has(call)) patched.set(call, real)

    Database[call] = make(real.bind(Database) as (typeof Database)[K])
}

export function restoreDatabase() {
    for (const [call, real] of patched) Database[call] = real as never
    patched.clear()
}

export async function persist(timer: Timer, fireAt = timer.fireAt) {
    timer.fireAt = fireAt
    await Database.set(timer)
    return timer
}

export { Database, Timer, TimerKind }
export type { GapKind } from "../../structures/Timer"
