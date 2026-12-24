"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_path_1 = require("node:path");
const node_test_1 = require("node:test");
const typescript_1 = __importDefault(require("typescript"));
(0, node_test_1.it)("loads the public types without either optional driver", () => {
    const options = {
        target: typescript_1.default.ScriptTarget.ES2022,
        module: typescript_1.default.ModuleKind.Node16,
        strict: true,
        types: ["node"],
    };
    const entry = (0, node_path_1.join)(__dirname, "..", "index.d.ts");
    const host = typescript_1.default.createCompilerHost(options);
    const exists = host.fileExists;
    host.fileExists = (file) => !file.replaceAll("\\", "/").match(/\/node_modules\/(typeorm|@tryforge\/forge\.db|@quoriel\/db)\//) &&
        exists(file);
    // Check the emitted declarations from a consumer without optional drivers
    const consumer = (0, node_path_1.join)(__dirname, "consumer.ts");
    const readFile = host.readFile;
    host.readFile = (file) => (0, node_path_1.normalize)(file) === consumer
        ? `
        import { Database, ForgeTimers, Timer, TimerKind, type AnyTimer, type TimerColumn, type ForgeDBStore,
                 type ITimerStore, type IStopResult } from "../index"
        import type { ForgeClient } from "@tryforge/forgescript"
        declare const store: ForgeDBStore
        declare const schema: AnyTimer
        const mongo: AnyTimer = store.entityManager.mongodb[0]
        const sql: AnyTimer = store.entityManager.sqlite[0]
        const id: TimerColumn | undefined = sql.options.columns.id
        const primary: boolean | undefined = id?.primary
        const column: string | undefined = schema.options.columns.authorID?.name
        const objectID: boolean | undefined = mongo.options.columns.mongoId?.objectId
        async function useTimers(client: ForgeClient, timer: Timer) {
            const manager = ForgeTimers.of(client).timersManager
            const kind = TimerKind.timeout
            const saved: Timer = await client.timers.start(timer, async (): Promise<void> => {})
            const running: boolean = await manager.isRunning(kind, saved.name)
            const result: IStopResult = await manager.stop(kind, saved.name)
            const local: number = await manager.cancelAll()
            const count: number = await manager.wipe()
            const backend: ITimerStore = await Database.open("quorieldb")
            const row: Timer | null = await backend.get(kind, saved.name)
            await store.set(saved)
        }
    `
        : readFile(file);
    const program = typescript_1.default.createProgram([entry, consumer], options, host);
    strict_1.default.ok(program.getSourceFile(consumer));
    strict_1.default.ok(program.getSourceFile(entry));
    const files = program
        .getSourceFiles()
        .filter((file) => file.fileName.replaceAll("\\", "/").startsWith((0, node_path_1.join)(__dirname, "..").replaceAll("\\", "/") + "/"));
    strict_1.default.ok(files.some((file) => file.fileName.endsWith("stores/index.d.ts")));
    const entrySymbol = program.getTypeChecker().getSymbolAtLocation(program.getSourceFile(entry));
    const exports = program.getTypeChecker().getExportsOfModule(entrySymbol);
    for (const name of ["AnyTimer", "ForgeDBStore", "TimerColumn"]) {
        strict_1.default.ok(exports.some((symbol) => symbol.name === name), name);
    }
    const issues = files.flatMap((file) => [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
    ]);
    strict_1.default.deepEqual(issues.map((issue) => typescript_1.default.flattenDiagnosticMessageText(issue.messageText, " ")), []);
});
//# sourceMappingURL=declarations.test.js.map