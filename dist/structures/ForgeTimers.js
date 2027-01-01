"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForgeTimers = void 0;
const validateOptions_1 = require("../functions/validateOptions");
const forgescript_1 = require("@tryforge/forgescript");
const node_events_1 = require("node:events");
const managers_1 = require("../managers");
const Database_1 = require("./Database");
const types_1 = require("../types");
const Logger_1 = require("./@internal/Logger");
const TimerCoordinator_1 = require("./@internal/TimerCoordinator");
const emitSafely_1 = require("../functions/emitSafely");
const package_json_1 = require("../../package.json");
const node_path_1 = require("node:path");
class ForgeTimers extends forgescript_1.ForgeExtension {
    options;
    name = "ForgeTimers";
    description = package_json_1.description;
    version = package_json_1.version;
    timersManager;
    commands;
    emitter = new node_events_1.EventEmitter();
    /**
     * Resolves to true when storage is ready for writes and startup restoration.
     * A missing migration source skips migration. A failed connection or transfer resolves to false.
     */
    ready;
    constructor(options = {}) {
        super();
        this.options = options;
        this.requireExtensions = [Database_1.Database.extensionOf(options.storage ?? "forgedb")];
    }
    /**
     * Returns the client's ForgeTimers extension. Throws if the extension is missing.
     * @param client Client to inspect.
     */
    static of(client) {
        return client.getExtension(ForgeTimers, true);
    }
    /**
     * Returns the configuration for a timer kind or an empty object if none was provided.
     */
    configOf(kind) {
        const { timeoutConfig, intervalConfig, cronConfig } = this.options;
        const configs = { timeout: timeoutConfig, interval: intervalConfig, cron: cronConfig };
        // Unknown timer kinds can match inherited properties
        return (Object.hasOwn(configs, kind) && configs[kind]) || {};
    }
    init(client) {
        (0, validateOptions_1.validateOptions)(this);
        this.load((0, node_path_1.join)(__dirname, "..", "native"));
        this.commands = new managers_1.TimerCommandManager(client);
        if (this.options.events?.length) {
            forgescript_1.EventManager.load(managers_1.HANDLER, (0, node_path_1.join)(__dirname, "..", "events"));
            client.events.load(managers_1.HANDLER, this.options.events);
        }
        this.ready = this.connectDatabase(client);
        client.crons = new Map();
        this.timersManager = new managers_1.TimersManager(client, this);
        client.timers = this.timersManager;
    }
    waitForMigration(shard, id) {
        const { storage = "forgedb", migrateFrom, keepSource } = this.options;
        const result = shard.broadcastEval(async (bot, options) => {
            const ext = bot.getExtension("ForgeTimers");
            if (!ext ||
                (ext.options.storage ?? "forgedb") !== options.storage ||
                ext.options.migrateFrom !== options.migrateFrom ||
                !!ext.options.keepSource !== options.keepSource)
                return false;
            return await ext.ready;
        }, { shard: id, context: { storage, migrateFrom, keepSource: !!keepSource } });
        return (0, TimerCoordinator_1.withinDeadline)(result, Date.now() + 60000);
    }
    async connectDatabase(client) {
        const storage = this.options.storage ?? "forgedb";
        try {
            await Database_1.Database.use(storage);
        }
        catch (err) {
            Logger_1.Logger.error(err);
            const reason = err instanceof Error ? err.message : String(err);
            (0, emitSafely_1.emitSafely)(this.emitter, types_1.TimerEvent.databaseFail, { event: { failReason: reason } });
            return false;
        }
        const { migrateFrom, keepSource } = this.options;
        const needed = migrateFrom && Database_1.Database.extensionOf(migrateFrom);
        // Unknown backend names resolve to ForgeDB
        if (migrateFrom && needed !== Database_1.Database.extensionOf(storage)) {
            if (client.options.extensions?.some((extension) => extension.name === needed)) {
                let failReason = `Migration from "${migrateFrom}" to "${storage}" failed. Restore is disabled for this boot.`;
                const migrate = async () => !!(await Database_1.Database.migrate(migrateFrom, keepSource, (reason) => {
                    failReason = reason;
                }));
                const shard = client.shard;
                const moved = shard
                    ? await (0, TimerCoordinator_1.onLowestShard)(shard, migrate, (id) => this.waitForMigration(shard, id)).catch(Logger_1.Logger.error)
                    : await migrate();
                if (!moved) {
                    Logger_1.Logger.error(failReason);
                    (0, emitSafely_1.emitSafely)(this.emitter, types_1.TimerEvent.databaseFail, { event: { failReason } });
                    return false;
                }
            }
            else {
                Logger_1.Logger.error(`Cannot migrate from "${migrateFrom}": the ${needed} extension is not loaded. ` +
                    "Keep it in `extensions` for one boot, then remove it.");
            }
        }
        (0, emitSafely_1.emitSafely)(this.emitter, types_1.TimerEvent.databaseConnect, {});
        return true;
    }
}
exports.ForgeTimers = ForgeTimers;
//# sourceMappingURL=ForgeTimers.js.map