import assert from "node:assert/strict"
import { join, normalize } from "node:path"
import { it } from "node:test"
import ts from "typescript"

it("loads the public types without either optional driver", () => {
    const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.Node16,
        strict: true,
        types: ["node"],
    }
    const entry = join(__dirname, "..", "index.d.ts")
    const host = ts.createCompilerHost(options)
    const exists = host.fileExists
    host.fileExists = (file) =>
        !file.replaceAll("\\", "/").match(/\/node_modules\/(typeorm|@tryforge\/forge\.db|@quoriel\/db)\//) &&
        exists(file)
    // Check the emitted declarations from a consumer without optional drivers
    const consumer = join(__dirname, "consumer.ts")
    const readFile = host.readFile
    host.readFile = (file) =>
        normalize(file) === consumer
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
            : readFile(file)
    const program = ts.createProgram([entry, consumer], options, host)
    assert.ok(program.getSourceFile(consumer))
    assert.ok(program.getSourceFile(entry))
    const files = program
        .getSourceFiles()
        .filter((file) =>
            file.fileName.replaceAll("\\", "/").startsWith(join(__dirname, "..").replaceAll("\\", "/") + "/")
        )
    assert.ok(files.some((file) => file.fileName.endsWith("stores/index.d.ts")))
    const entrySymbol = program.getTypeChecker().getSymbolAtLocation(program.getSourceFile(entry)!)!
    const exports = program.getTypeChecker().getExportsOfModule(entrySymbol)
    for (const name of ["AnyTimer", "ForgeDBStore", "TimerColumn"]) {
        assert.ok(
            exports.some((symbol) => symbol.name === name),
            name
        )
    }
    const issues = files.flatMap((file) => [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
    ])
    assert.deepEqual(
        issues.map((issue) => ts.flattenDiagnosticMessageText(issue.messageText, " ")),
        []
    )
})
