"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerRestorer = void 0;
const discord_js_1 = require("discord.js");
const promises_1 = require("node:timers/promises");
const Database_1 = require("../Database");
const Timer_1 = require("../Timer");
const TimerCoordinator_1 = require("./TimerCoordinator");
const overrides_1 = require("../../functions/overrides");
const cron_1 = require("../../functions/cron");
const Logger_1 = require("./Logger");
const types_1 = require("../../types");
const emitSafely_1 = require("../../functions/emitSafely");
/** Delays in milliseconds before each new attempt to read the stored timers at startup. */
const READ_RETRY_DELAYS = [1000, 5000, 15000];
class TimerRestorer {
    client;
    timers;
    runner;
    scheduler;
    coordinator;
    /** Resolves once the code of the last marked timeout has started. */
    lastStart = Promise.resolve();
    constructor(client, timers, runner, scheduler, coordinator) {
        this.client = client;
        this.timers = timers;
        this.runner = runner;
        this.scheduler = scheduler;
        this.coordinator = coordinator;
    }
    async discardTimer(timer, dropReason) {
        Logger_1.Logger.warn(`Dropping ${timer.kind} "${timer.name}": ${dropReason}`);
        if (!(await this.scheduler.deleteStoredTimer(timer)))
            return;
        this.scheduler.emitEvent(types_1.TimerEvent.timerDrop, timer, { dropReason });
        return false;
    }
    async restoreTimers() {
        await this.scheduler.runRestore(() => this.loadStoredTimers());
    }
    /**
     * Checks shard ownership. Shard 0 handles timers without a guild.
     * @param timer Timer to check.
     */
    isLocalTimer(timer) {
        if (!timer.guildID) {
            return !this.client.shard || this.client.shard.ids.includes(0);
        }
        if (!this.client.shard)
            return true;
        const owner = discord_js_1.ShardClientUtil.shardIdForGuildId(timer.guildID, this.client.shard.count);
        return this.client.shard.ids.includes(owner);
    }
    /**
     * Restores stored timers at startup and queues overdue runs until the scan completes or has to wait for a shard.
     */
    async loadStoredTimers() {
        if (!(await this.timers.ready))
            return;
        const timers = await this.readStoredTimers();
        if (!timers)
            return;
        const dueNow = [];
        const runs = [];
        const runOverdue = () => runs.push(...dueNow.splice(0).map((task) => task()));
        let restored = 0;
        let dropped = 0;
        for (const timer of timers) {
            // A wipe ends the scan but not the startup
            if (!this.scheduler.isRestoring)
                break;
            try {
                if (!this.isLocalTimer(timer))
                    continue;
                const kept = await this.coordinator.coordinateRestore(timer, (row) => this.restoreTimer(row, dueNow));
                if (kept)
                    restored++;
                else if (kept === false)
                    dropped++;
            }
            catch (error) {
                if (!(0, TimerCoordinator_1.requestTimedOut)(error)) {
                    Logger_1.Logger.error(`Could not restore ${timer.kind} "${timer.name}":`, error);
                    continue;
                }
                Logger_1.Logger.warn(`${error.message} Trying to restore ${timer.kind} "${timer.name}" again.`);
                // The loop reaches this timer again after the others
                timers.push(timer);
                runOverdue();
            }
        }
        if (this.scheduler.stoodDown)
            return;
        runOverdue();
        await Promise.allSettled(runs);
        const { emitter } = this.timers;
        if (!this.scheduler.stoodDown && emitter.listenerCount(types_1.TimerEvent.timersReady)) {
            (0, emitSafely_1.emitSafely)(emitter, types_1.TimerEvent.timersReady, { event: { restored, dropped } });
        }
    }
    /**
     * Reads the stored timers. Retries failed reads because a locked file or a lost connection can recover.
     * @returns The timers or undefined if every read failed. The list is empty if a wipe or `standDown` came first.
     */
    async readStoredTimers() {
        for (let attempt = 0; this.scheduler.isRestoring; attempt++) {
            try {
                return await Database_1.Database.getAll();
            }
            catch (error) {
                const delay = READ_RETRY_DELAYS[attempt];
                if (delay) {
                    Logger_1.Logger.error(`Could not read the stored timers. Trying again in ${delay}ms:`, error);
                    await new Promise((resolve) => setTimeout(resolve, delay));
                    continue;
                }
                const reason = error instanceof Error ? error.message : String(error);
                const failReason = `Could not read the stored timers (${reason}). They stay inactive until the next restart.`;
                Logger_1.Logger.error(failReason);
                (0, emitSafely_1.emitSafely)(this.timers.emitter, types_1.TimerEvent.databaseFail, { event: { failReason } });
                return;
            }
        }
        return [];
    }
    getDropReason(timer, config) {
        if (timer.guildID && this.timers.options.pruneUnknownGuilds && !this.client.guilds.cache.has(timer.guildID))
            return `guild ${timer.guildID} is not one this process is in`;
        if (config.persist === false)
            return `persist is off for ${timer.kind}s`;
        // A different deadline means the timeout was rescheduled after the interruption
        if (timer.config?.started === timer.fireAt)
            return "the bot stopped while it was running";
        return timer.kind === Timer_1.TimerKind.cron ? this.getCronError(timer) : null;
    }
    /** Returns true for restored timers, false for deleted records and undefined for skipped records. */
    async restoreTimer(timer, dueNow) {
        // A clientReady command may still be saving a new timer under this name
        await this.scheduler.waitForPendingWrites(timer.kind, timer.name);
        if (!this.scheduler.canRestoreTimer(timer)) {
            Logger_1.Logger.warn(`Skipping ${timer.kind} "${timer.name}": changed since startup`);
            return;
        }
        const version = timer.version ?? 0;
        if (version > Timer_1.Timer.SCHEMA_VERSION) {
            Logger_1.Logger.warn(`Leaving ${timer.kind} "${timer.name}" alone: it was stored under schema ${version}, and this build only understands ${Timer_1.Timer.SCHEMA_VERSION}`);
            return;
        }
        const config = this.resolveTimerOptions(timer);
        const reason = this.getDropReason(timer, config);
        if (reason)
            return this.discardTimer(timer, reason);
        const runner = this.runner.createRunner(timer);
        if (!runner.ok) {
            if (runner.gone)
                return this.discardTimer(timer, runner.reason);
            Logger_1.Logger.warn(`Keeping ${timer.kind} "${timer.name}" for the next boot: ${runner.reason}`);
            return;
        }
        if (timer.isPaused()) {
            this.scheduler.emitEvent(types_1.TimerEvent.timerRestore, timer, { overdueBy: 0 });
            return true;
        }
        const overdueBy = timer.overdueBy();
        const maxOverdue = config.maxOverdue ?? 0;
        const timing = { config, overdueBy, late: maxOverdue > 0 && overdueBy > maxOverdue };
        switch (timer.kind) {
            case Timer_1.TimerKind.timeout:
                return this.restoreTimeout(timer, timing, runner.run, dueNow);
            case Timer_1.TimerKind.interval:
            case Timer_1.TimerKind.cron:
                return this.restoreRepeatingTimer(timer, timing, runner.run, dueNow);
            default:
                this.scheduler.warnInvalidTimerKind(timer.kind, timer.name);
        }
    }
    /**
     * Applies per-timer overrides to the configuration for this kind.
     * @param timer Timer to resolve for.
     */
    resolveTimerOptions(timer) {
        const config = { ...this.timers.configOf(timer.kind), ...(0, overrides_1.readOverrides)(timer.config ?? {}) };
        // Fractional limits allow only complete ticks
        if (config.restoredTicksLimit !== undefined)
            config.restoredTicksLimit = Math.trunc(config.restoredTicksLimit);
        return config;
    }
    /**
     * Returns the cron validation error or null for a valid schedule.
     * @param timer Cron to check.
     */
    getCronError(timer) {
        if (!timer.isCron())
            return "it is a cron with no expression to run on";
        const invalid = (0, cron_1.cronError)(timer.cron, timer.timezone);
        return invalid ? `its expression "${timer.cron}" can no longer be read: ${invalid}` : null;
    }
    /**
     * Discards expired timeouts, queues overdue runs and schedules future runs.
     * @param timer Timeout being restored.
     * @param timing Time past the deadline and applicable limits.
     * @param run Timeout callback.
     * @param dueNow Runs already due, started after the scan.
     * @returns Whether the timeout counts as restored for `timersReady`.
     */
    async restoreTimeout(timer, timing, run, dueNow) {
        if (timing.late) {
            Logger_1.Logger.warn(`Discarding timeout "${timer.name}": overdue by ${timing.overdueBy}ms (max ${timing.config.maxOverdue}ms)`);
            if (!(await this.scheduler.deleteStoredTimer(timer)))
                return undefined;
            this.scheduler.emitEvent(types_1.TimerEvent.timerDrop, timer, {
                dropReason: `overdue by ${timing.overdueBy}ms, more than the ${timing.config.maxOverdue}ms allowed`,
                overdueBy: timing.overdueBy,
            });
            return false;
        }
        this.scheduler.emitEvent(types_1.TimerEvent.timerRestore, timer, { overdueBy: timing.overdueBy });
        if (!timer.isOverdue()) {
            this.scheduler.scheduleTimer(timer, run);
            return true;
        }
        dueNow.push(this.scheduler.reserveReplay(timer, (owns) => this.scheduler.runTimeout(timer, () => this.runLastTime(timer, run, owns), owns)));
        return true;
    }
    /**
     * Runs an overdue timeout and marks its record right before the code starts.
     * Code that stops the process would otherwise run again at every startup.
     * @param timer Timeout that was due before startup.
     * @param run Timeout callback.
     * @param owns Checks whether the claim is still valid.
     */
    async runLastTime(timer, run, owns) {
        const started = Timer_1.Timer.from({ ...timer, config: { ...timer.config, started: timer.fireAt } });
        const replace = (expected, record) => this.scheduler
            .queueWrite(timer.kind, timer.name, () => Database_1.Database.replace(expected, record))
            .catch(Logger_1.Logger.error);
        const outcome = await run(owns, () => {
            const turn = this.lastStart.then(async () => {
                if (owns())
                    await replace(timer, started);
            });
            // If this code stops the process, timeouts that have not started must stay unmarked.
            // Before the next mark, the second turn runs code that has finished its $wait
            this.lastStart = turn.then(() => (0, promises_1.setImmediate)()).then(() => (0, promises_1.setImmediate)());
            return turn;
        });
        // ForgeScript can block the command after the record is marked
        if (!outcome.ran)
            await replace(started, timer);
        return outcome;
    }
    /**
     * Skips expired ticks, replays missed ticks up to the limit and schedules the next run.
     * @param timer Interval or cron being restored.
     * @param timing Time past the deadline and applicable limits.
     * @param run Callback for each tick.
     * @param dueNow Replays already due, started after the scan.
     * @returns Always true because missed ticks do not invalidate a recurring timer.
     */
    async restoreRepeatingTimer(timer, timing, run, dueNow) {
        this.scheduler.emitEvent(types_1.TimerEvent.timerRestore, timer, { overdueBy: timing.overdueBy });
        if (timing.late) {
            Logger_1.Logger.warn(`${timer.kind} "${timer.name}": skipping all missed runs because the first is overdue by ${timing.overdueBy}ms ` +
                `(max ${timing.config.maxOverdue}ms), resuming schedule.`);
            await this.scheduler.reserveReplay(timer, (owns) => this.saveAndSchedule(timer.scheduleNext(), run, owns))();
            return true;
        }
        if (!timer.isOverdue()) {
            this.scheduler.scheduleTimer(timer, run);
            return true;
        }
        const missed = timer.missedTicks(timing.config.restoredTicksLimit ?? 0);
        dueNow.push(this.scheduler.reserveReplay(timer, async (owns) => {
            await this.replayMissedTicks(timer, missed, timing.config.restoredTicksLimit, run, owns);
            // The timer may have been replaced during replay
            if (!owns())
                return;
            // The replay has already saved the next deadline unless it was disabled, stopped early or slow
            if (timer.isOverdue())
                await this.saveAndSchedule(timer.advance(), run, owns);
            else
                this.scheduler.scheduleTimer(timer, run);
        }));
        return true;
    }
    /** Schedules the next run while the claim holds, even if saving it fails. */
    async saveAndSchedule(timer, run, owns) {
        await this.scheduler.saveClaimedTimer(timer, owns);
        // Scheduling acquires a new claim before replay releases its own
        if (owns())
            this.scheduler.scheduleTimer(timer, run);
    }
    /**
     * Replays missed ticks up to the limit or until the target becomes unavailable, the claim expires
     * or another manager deletes or replaces the record. Saves the next deadline before each run.
     * @param timer Interval or cron being restored.
     * @param missed Ticks missed while down.
     * @param limit Replay limit after applying per-timer overrides.
     * @param run Callback for each tick.
     * @param owns Checks whether the claim is still valid.
     */
    async replayMissedTicks(timer, missed, limit, run, owns) {
        if (!limit)
            return;
        const toRun = Math.min(missed, limit);
        if (toRun <= 0)
            return;
        const behind = timer.isCron() ? `more than ${toRun}` : `${missed}`;
        Logger_1.Logger.warn(missed > toRun
            ? `${timer.kind} "${timer.name}": replaying ${toRun} of ${behind} missed.`
            : `${timer.kind} "${timer.name}": replaying ${toRun} missed.`);
        for (let i = 0; i < toRun; i++) {
            // The check of the record would wait for the deletion of a timer that the previous run canceled
            if (!owns())
                return;
            const stored = await this.scheduler.isStored(timer);
            if (!owns())
                return;
            if (!stored)
                return void this.scheduler.clear(timer.kind, timer.name);
            // Saved before the run so a restart does not replay this tick again. The last run also skips
            // the ticks past the limit
            await this.scheduler.saveClaimedTimer(timer.advance(i < toRun - 1 ? timer.fireAt : undefined), owns);
            if (!owns())
                return;
            const outcome = await run(owns);
            if (!outcome.ran)
                return;
            this.scheduler.emitTimerError(timer, outcome);
            this.scheduler.emitEvent(types_1.TimerEvent.timerFire, timer);
        }
    }
}
exports.TimerRestorer = TimerRestorer;
//# sourceMappingURL=TimerRestorer.js.map