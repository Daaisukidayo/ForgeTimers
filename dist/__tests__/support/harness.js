"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerKind = exports.Timer = exports.Database = exports.apiError = exports.marked = exports.marks = exports.DATABASE_ENV = exports.ConfigSeed = void 0;
exports.connectionFor = connectionFor;
exports.waitFor = waitFor;
exports.attach = attach;
exports.boot = boot;
exports.run = run;
exports.useHarness = useHarness;
exports.useTempHome = useTempHome;
exports.contentsOf = contentsOf;
exports.patchDatabase = patchDatabase;
exports.restoreDatabase = restoreDatabase;
exports.persist = persist;
const forge_db_1 = require("@tryforge/forge.db");
const forgescript_1 = require("@tryforge/forgescript");
const discord_js_1 = require("discord.js");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const __1 = require("../..");
const structures_1 = require("../../structures");
Object.defineProperty(exports, "Database", { enumerable: true, get: function () { return structures_1.Database; } });
Object.defineProperty(exports, "Timer", { enumerable: true, get: function () { return structures_1.Timer; } });
Object.defineProperty(exports, "TimerKind", { enumerable: true, get: function () { return structures_1.TimerKind; } });
class ConfigSeed extends forge_db_1.DataBaseManager {
    database = "seed";
    entityManager = { sqlite: [], mongodb: [], mysql: [], postgres: [] };
}
exports.ConfigSeed = ConfigSeed;
exports.DATABASE_ENV = {
    postgres: "FORGETIMERS_TEST_POSTGRES",
    mysql: "FORGETIMERS_TEST_MYSQL",
    mongodb: "FORGETIMERS_TEST_MONGODB",
};
function connectionFor(target) {
    if (target === "sqlite" || target === "quoriel") {
        const folder = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), "forgetimers-test-"));
        return { type: target === "quoriel" ? "quoriel" : "better-sqlite3", folder };
    }
    const url = process.env[exports.DATABASE_ENV[target]];
    if (!url)
        return null;
    if (target !== "mysql")
        return { type: target, url };
    // Without TLS, mysql2 requests the public key that a MySQL 8 login needs only if this is set
    return { type: target, url, extra: { allowPublicKeyRetrieval: true } };
}
let seeded = false;
exports.marks = [];
/** Waits for the condition to become true. */
async function waitFor(condition, timeout = 5000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await condition())
            return true;
        await new Promise((r) => setTimeout(r, 10));
    }
    return await condition();
}
let nativesLoaded = false;
let markRegistered = false;
function quietly(work) {
    const warn = forgescript_1.Logger.warn;
    forgescript_1.Logger.warn = () => undefined;
    try {
        work();
    }
    finally {
        forgescript_1.Logger.warn = warn;
    }
}
function registerMark() {
    if (markRegistered)
        return;
    markRegistered = true;
    forgescript_1.FunctionManager.add(new forgescript_1.NativeFunction({
        name: "$testMark",
        version: "1.0.0",
        description: "Records that this point was reached, for the test suite",
        unwrap: true,
        brackets: true,
        args: [{ name: "label", description: "What to record", rest: false, required: true, type: forgescript_1.ArgType.String }],
        execute(ctx, [label]) {
            exports.marks.push(label);
            return this.success();
        },
    }));
    // Simulate an unexpected error in a user command
    forgescript_1.FunctionManager.add(new forgescript_1.NativeFunction({
        name: "$testBoom",
        version: "1.0.0",
        description: "Throws, for the test suite",
        unwrap: true,
        execute() {
            throw new Error("the command blew up");
        },
    }));
}
/** ForgeDB leaves this interval active after disconnect. Unref it to allow the test process to exit. */
const FORGE_DB_WATCHDOG = 10_000;
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((handler, ms, ...rest) => {
    const handle = realSetTimeout(handler, ms, ...rest);
    if (ms === FORGE_DB_WATCHDOG)
        handle.unref?.();
    return handle;
});
/** Creates a minimal client for extension tests without running `boot()`. */
function attach(ext, extensions = ["forge.db", "QuorielDB"]) {
    const booted = structuredClone({
        timeoutConfig: ext.options.timeoutConfig,
        intervalConfig: ext.options.intervalConfig,
        cronConfig: ext.options.cronConfig,
        pruneUnknownGuilds: ext.options.pruneUnknownGuilds,
    });
    const channels = new Map();
    const users = new Map();
    const members = new Map();
    const guilds = new Set();
    const handlers = [];
    const fetches = { channels: 0, commands: 0 };
    const harness = {
        ext,
        channels,
        users,
        members,
        fetches,
        commands: [],
        guilds,
        client: undefined,
        async ready() {
            for (const handler of handlers)
                await handler();
        },
        disarm() {
            // Release claims as well as scheduled handles between tests
            ext.timersManager?.standDown();
            // The next test restores timers in the same process
            if (ext.timersManager)
                ext.timersManager["scheduler"].stoodDown = false;
        },
        reset() {
            harness.disarm();
            exports.marks.length = 0;
            harness.channelError = undefined;
            harness.commands = [];
            harness.client.shard = null;
            harness.fetches.channels = 0;
            harness.fetches.commands = 0;
            guilds.clear();
            users.clear();
            members.clear();
            // Prevent channel lookups from resolving data from the previous test
            channels.clear();
            channels.set("chan-1", { id: "chan-1" });
            ext.options.timeoutConfig = structuredClone(booted.timeoutConfig);
            ext.options.intervalConfig = structuredClone(booted.intervalConfig);
            ext.options.cronConfig = structuredClone(booted.cronConfig);
            ext.options.pruneUnknownGuilds = booted.pruneUnknownGuilds;
        },
    };
    harness.client = {
        // Migration looks up the source extension on the client
        options: { extensions: extensions.map((name) => ({ name })) },
        canRespondToBots: forgescript_1.ForgeClient.prototype.canRespondToBots,
        timeouts: new Map(),
        intervals: new Map(),
        shard: null,
        guilds: {
            cache: {
                has: (id) => guilds.has(id),
                // Member lookups require a visible guild. ForgeScript recognizes a guild target by its class
                get: (id) => guilds.has(id)
                    ? Object.assign(Object.create(discord_js_1.Guild.prototype), {
                        id,
                        members: { fetch: async (userID) => members.get(userID) ?? null },
                    })
                    : undefined,
            },
        },
        application: { id: "app-1" },
        users: { fetch: async (id) => users.get(id) ?? null },
        channels: {
            cache: channels,
            fetch: async (id) => {
                fetches.channels++;
                if (harness.channelError)
                    throw harness.channelError;
                return channels.get(id) ?? null;
            },
        },
        commands: {
            toArray: () => {
                fetches.commands++;
                return harness.commands;
            },
        },
        getExtension: () => ext,
        once: (_event, handler) => handlers.push(handler),
    };
    harness.client.events = new forgescript_1.EventManager(harness.client);
    quietly(() => {
        ext.init(harness.client);
        if (!nativesLoaded) {
            forgescript_1.FunctionManager.loadNative();
            nativesLoaded = true;
        }
    });
    registerMark();
    return harness;
}
async function boot(options = {}, target = "sqlite") {
    const connection = connectionFor(target);
    if (!connection)
        throw new Error(`${exports.DATABASE_ENV[target]} is not set`);
    const folder = "folder" in connection ? connection.folder : undefined;
    const home = process.cwd();
    if (target === "quoriel") {
        // The QuorielDB store path depends on the working directory
        options = { ...options, storage: "quorieldb" };
        process.chdir(folder);
    }
    else if (!seeded) {
        new ConfigSeed(connection);
        seeded = true;
    }
    const harness = attach(new __1.ForgeTimers(options));
    await harness.ext.ready;
    await structures_1.Database.wipe().catch(() => undefined);
    async function cleanup() {
        await structures_1.Database.wipe().catch(() => undefined);
        await structures_1.Database.destroy().catch(() => undefined);
        process.chdir(home);
        if (!folder)
            return;
        try {
            (0, node_fs_1.rmSync)(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
        catch {
            void 0;
        }
    }
    return Object.assign(harness, { folder, cleanup });
}
async function run(harness, code, target = { channel: { id: "chan-1" } }) {
    return await forgescript_1.Interpreter.run(new forgescript_1.Context({
        client: harness.client,
        data: forgescript_1.Compiler.compile(code),
        command: null,
        obj: target,
        doNotSend: true,
        redirectErrorsToConsole: true,
    }));
}
function useHarness(assign, config = {}) {
    let harness;
    (0, node_test_1.before)(async () => {
        harness = await boot(config.options ?? {}, config.target ?? "sqlite");
        harness.reset();
        assign(harness);
        await config.setup?.(harness);
    });
    (0, node_test_1.beforeEach)(async () => {
        restoreDatabase();
        harness.reset();
        await structures_1.Database.wipe();
    });
    (0, node_test_1.after)(async () => {
        restoreDatabase();
        harness.disarm();
        await harness.cleanup();
    });
}
function useTempHome(prefix) {
    const home = process.cwd();
    const folder = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), `${prefix}-`));
    (0, node_test_1.before)(() => {
        process.chdir(folder);
        new ConfigSeed({ type: "better-sqlite3", folder: "forgedb" });
    });
    (0, node_test_1.after)(async () => {
        await structures_1.Database.destroy().catch(() => undefined);
        process.chdir(home);
        try {
            // A second backend may still hold the directory open
            (0, node_fs_1.rmSync)(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
        catch {
            void 0;
        }
    });
    return folder;
}
const marked = (mark) => waitFor(() => exports.marks.includes(mark));
exports.marked = marked;
const apiError = (status, code, message) => new discord_js_1.DiscordAPIError({ message, code }, code, status, "GET", "/channels/x", {});
exports.apiError = apiError;
async function contentsOf(storage) {
    // Closing this shared handle would disconnect the active store
    const store = await structures_1.Database.open(storage);
    const all = await store.getAll();
    return all.map((timer) => timer.id).sort();
}
const patched = new Map();
function patchDatabase(call, make) {
    const real = structures_1.Database[call];
    if (!patched.has(call))
        patched.set(call, real);
    structures_1.Database[call] = make(real.bind(structures_1.Database));
}
function restoreDatabase() {
    for (const [call, real] of patched)
        structures_1.Database[call] = real;
    patched.clear();
}
async function persist(timer, fireAt = timer.fireAt) {
    timer.fireAt = fireAt;
    await structures_1.Database.set(timer);
    return timer;
}
//# sourceMappingURL=harness.js.map