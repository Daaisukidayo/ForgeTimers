import { validateOptions } from "../functions/validateOptions"
import { EventManager, type ForgeClient, ForgeExtension } from "@tryforge/forgescript"
import { EventEmitter } from "node:events"
import { HANDLER, TimerCommandManager, TimersManager } from "../managers"
import { Database } from "./Database"
import { TimerKind } from "./Timer"
import { type IForgeTimersOptions, type ITimerEvents, type ITimerOverrides, TimerEvent } from "../types"
import { Logger } from "./@internal/Logger"
import { onLowestShard, withinDeadline } from "./@internal/TimerCoordinator"
import { emitSafely } from "../functions/emitSafely"
import { description, version } from "../../package.json"
import { join } from "node:path"

export class ForgeTimers extends ForgeExtension {
    name = "ForgeTimers"
    description = description
    version = version

    public timersManager!: TimersManager
    public commands!: TimerCommandManager
    public readonly emitter = new EventEmitter<ITimerEvents>()

    /**
     * Resolves to true when storage is ready for writes and startup restoration.
     * A missing migration source skips migration. A failed connection or transfer resolves to false.
     */
    public ready!: Promise<boolean>

    public constructor(public readonly options: IForgeTimersOptions = {}) {
        super()
        this.requireExtensions = [Database.extensionOf(options.storage ?? "forgedb")]
    }

    /**
     * Returns the client's ForgeTimers extension. Throws if the extension is missing.
     * @param client Client to inspect.
     */
    public static of(client: ForgeClient) {
        return client.getExtension(ForgeTimers, true)
    }

    /**
     * Returns the configuration for a timer kind or an empty object if none was provided.
     */
    public configOf(kind: TimerKind): ITimerOverrides {
        const { timeoutConfig, intervalConfig, cronConfig } = this.options
        const configs = { timeout: timeoutConfig, interval: intervalConfig, cron: cronConfig }

        // Unknown timer kinds can match inherited properties
        return (Object.hasOwn(configs, kind) && configs[kind]) || {}
    }

    public override init(client: ForgeClient) {
        validateOptions(this)
        this.load(join(__dirname, "..", "native"))
        this.commands = new TimerCommandManager(client)

        if (this.options.events?.length) {
            EventManager.load(HANDLER, join(__dirname, "..", "events"))
            client.events.load(HANDLER, this.options.events)
        }

        this.ready = this.connectDatabase(client)

        client.crons = new Map()
        this.timersManager = new TimersManager(client, this)
        client.timers = this.timersManager
    }

    private waitForMigration(shard: NonNullable<ForgeClient["shard"]>, id: number) {
        const { storage = "forgedb", migrateFrom, keepSource } = this.options
        const result = shard.broadcastEval(
            async (bot, options) => {
                const ext = (bot as ForgeClient).getExtension("ForgeTimers") as ForgeTimers | null
                if (
                    !ext ||
                    (ext.options.storage ?? "forgedb") !== options.storage ||
                    ext.options.migrateFrom !== options.migrateFrom ||
                    !!ext.options.keepSource !== options.keepSource
                )
                    return false
                return await ext.ready
            },
            { shard: id, context: { storage, migrateFrom, keepSource: !!keepSource } }
        )
        return withinDeadline(result, Date.now() + 60000)
    }

    private async connectDatabase(client: ForgeClient) {
        const storage = this.options.storage ?? "forgedb"

        try {
            await Database.use(storage)
        } catch (err) {
            Logger.error(err)
            const reason = err instanceof Error ? err.message : String(err)

            emitSafely(this.emitter, TimerEvent.databaseFail, { event: { failReason: reason } })
            return false
        }

        const { migrateFrom, keepSource } = this.options
        const needed = migrateFrom && Database.extensionOf(migrateFrom)
        // Unknown backend names resolve to ForgeDB
        if (migrateFrom && needed !== Database.extensionOf(storage)) {
            if (client.options.extensions?.some((extension) => extension.name === needed)) {
                let failReason = `Migration from "${migrateFrom}" to "${storage}" failed. Restore is disabled for this boot.`
                const migrate = async () =>
                    !!(await Database.migrate(migrateFrom, keepSource, (reason) => {
                        failReason = reason
                    }))
                const shard = client.shard
                const moved = shard
                    ? await onLowestShard(shard, migrate, (id) => this.waitForMigration(shard, id)).catch(Logger.error)
                    : await migrate()
                if (!moved) {
                    Logger.error(failReason)
                    emitSafely(this.emitter, TimerEvent.databaseFail, { event: { failReason } })
                    return false
                }
            } else {
                Logger.error(
                    `Cannot migrate from "${migrateFrom}": the ${needed} extension is not loaded. ` +
                        "Keep it in `extensions` for one boot, then remove it."
                )
            }
        }
        emitSafely(this.emitter, TimerEvent.databaseConnect, {})
        return true
    }
}

declare module "@tryforge/forgescript" {
    interface ForgeClient {
        timers: TimersManager
        crons: Map<string, NodeJS.Timeout>
    }
}
