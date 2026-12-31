"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerScheduler = void 0;
const node_crypto_1 = require("node:crypto");
const Database_1 = require("../Database");
const Timer_1 = require("../Timer");
const Logger_1 = require("./Logger");
const TimerCoordinator_1 = require("./TimerCoordinator");
const types_1 = require("../../types");
const longTimers_1 = require("../../functions/longTimers");
const emitSafely_1 = require("../../functions/emitSafely");
const migration_1 = require("../../functions/migration");
class TimerScheduler {
    client;
    timers;
    changedDuringRestore;
    constructor(client, timers) {
        this.client = client;
        this.timers = timers;
    }
    /**
     * Timers that run in memory because storage failed, with hashes of the records they may have saved anyway.
     * A timeout that starts itself again adds to the same set. Any other record belongs to another timer.
     * `null` if a stored timeout started this chain. Its record is no longer needed, so completion deletes any record.
     */
    memoryOnly = new WeakMap();
    /** Timers whose record can be missing or wrong after a failed write. Their next tick saves the whole timer. */
    unsaved = new WeakSet();
    /** Longest wait in ms for a record that `isStored` reads. */
    readTimeout = 5000;
    revision = 0;
    /** Whether `standDown` was called. Stored timers then stay inactive until the next startup. */
    stoodDown = false;
    /** Current claim on each timer name. `executing` marks a running timeout and does not pass to its replacement. */
    activeClaims = new Map();
    /** Callbacks of scheduled and paused timers. They keep interaction data that a record does not restore. */
    runs = new Map();
    /** Most recent queued write for each timer. */
    writes = new Map();
    get revisionId() {
        return this.revision;
    }
    get activeClaimCount() {
        return this.activeClaims.size;
    }
    isExecuting(timer) {
        return this.activeClaims.get(timer.id)?.executing === true;
    }
    get isRestoring() {
        return this.changedDuringRestore !== undefined;
    }
    canRestoreTimer(timer) {
        return this.isRestoring && !this.changedDuringRestore?.has(timer.id) && !this.isLive(timer.kind, timer.name);
    }
    async runRestore(scan) {
        if (this.isRestoring || this.stoodDown)
            return;
        this.changedDuringRestore = new Set();
        try {
            await scan();
        }
        finally {
            this.changedDuringRestore = undefined;
        }
    }
    /**
     * Cancels the local schedule. Use `stop` to delete the stored timer as well.
     * @returns Whether the timer had a handle or an active claim.
     */
    clear(kind, name) {
        // The map holds names in their stored form
        name = Timer_1.Timer.storable(name);
        this.changedDuringRestore?.add(Timer_1.Timer.idOf(kind, name));
        const map = this.mapOf(kind);
        const handle = map?.get(name);
        if (map && handle) {
            // clearTimeout also accepts interval handles
            clearTimeout(handle);
            map.delete(name);
        }
        // A restored timer can hold a claim before it has a handle
        const held = this.activeClaims.has(Timer_1.Timer.idOf(kind, name));
        this.releaseClaim(kind, name);
        return !!handle || held;
    }
    /**
     * Serializes writes for each timer in request order.
     * This prevents a delayed tick from overwriting a pause.
     * @param write Operation to run after previous writes complete.
     */
    queueWrite(kind, name, write) {
        const key = Timer_1.Timer.idOf(kind, name);
        const next = (this.writes.get(key) ?? Promise.resolve()).then(write);
        const settled = next.then(() => undefined, () => undefined);
        this.writes.set(key, settled);
        void settled.then(() => {
            if (this.writes.get(key) === settled)
                this.writes.delete(key);
        });
        return next;
    }
    /**
     * Pending writes to await before reading the stored timer.
     */
    waitForPendingWrites(kind, name) {
        return this.writes.get(Timer_1.Timer.idOf(kind, name)) ?? Promise.resolve();
    }
    /**
     * Queues persistence and scheduling together. A new timer can run in memory if the write fails.
     * @param timer Timer to write.
     * @param run Timer callback, or null when the calling shard will arm the replacement.
     * @param deadline Shard request deadline in Unix milliseconds.
     * @param claim Expected owner of a cross-shard replacement.
     * @param activate Arms the callback on the calling shard while local ticks wait for this write.
     */
    saveAndScheduleTimer(timer, run, deadline = Infinity, claim, activate) {
        const revision = this.revisionId;
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (claim !== undefined && this.getClaim(timer.kind, timer.name) !== claim)
                return false;
            if (Date.now() >= deadline)
                throw new Error("Timer shard request timed out.");
            let previous;
            try {
                // A start that expires or fails to replace a timer restores the previous record
                previous =
                    Number.isFinite(deadline) || this.hasSchedule(timer)
                        ? await this.readBeforeStart(timer, deadline)
                        : undefined;
                if (Date.now() >= deadline)
                    throw new Error("Timer shard request timed out.");
                await Database_1.Database.set(timer);
                if (Date.now() >= deadline)
                    throw new Error("Timer shard request timed out.");
                this.memoryOnly.delete(timer);
            }
            catch (error) {
                const replacing = claim !== undefined || this.hasSchedule(timer);
                const unreadable = (readError) => {
                    this.keepInMemory(timer);
                    Logger_1.Logger.error(readError);
                    Logger_1.Logger.warn(`Running ${timer.kind} "${timer.name}" in memory because storage is unavailable.`);
                };
                if (!replacing && Date.now() < deadline) {
                    if (Number.isFinite(deadline) && previous === undefined)
                        unreadable(error);
                    else {
                        const stored = await Database_1.Database.get(timer.kind, timer.name).catch(unreadable);
                        // The write can succeed even if its reply is lost
                        if (stored && (0, migration_1.sameTimer)(timer, stored))
                            this.memoryOnly.delete(timer);
                        else if (stored && !this.isExecuting(timer))
                            throw error;
                        else if (stored)
                            this.keepInMemory(timer);
                        else if (stored === null)
                            this.unsaved.add(timer);
                        Logger_1.Logger.error(error);
                    }
                }
                if (replacing || Date.now() >= deadline) {
                    // A failed acknowledgement can still mean the database committed the write
                    if (previous !== undefined)
                        await this.undoStart(timer, previous);
                    throw error;
                }
            }
            if (revision !== this.revisionId)
                return;
            if (activate && previous !== undefined) {
                let accepted = false;
                try {
                    accepted = await activate();
                }
                finally {
                    if (!accepted)
                        await this.undoStart(timer, previous);
                }
                if (!accepted)
                    return false;
            }
            this.clear(timer.kind, timer.name);
            if (run)
                this.scheduleTimer(timer, run);
            return true;
        });
    }
    /** Makes the active timer save its whole record at the next tick after a change that may have been saved. */
    markUnsaved({ kind, name }) {
        const active = this.getActive(kind, name);
        if (active)
            this.unsaved.add(active);
    }
    /** Restores the record from before a start. */
    async undoStart(timer, previous) {
        try {
            await Database_1.Database.rollbackStart(timer, previous);
        }
        catch (error) {
            Logger_1.Logger.error(error);
            this.markUnsaved(timer);
        }
    }
    /** Checks for a schedule that a start replaces. A timeout that is already running has none left. */
    hasSchedule(timer) {
        return this.isLive(timer.kind, timer.name) && !this.isExecuting(timer);
    }
    /** Marks a timer that could not be saved. It can replace a timeout that is still running its code. */
    keepInMemory(timer) {
        const running = this.activeClaims.get(timer.id);
        const own = running?.executing ? this.memoryOnly.get(running.timer) : new Set();
        this.memoryOnly.set(timer, own?.add((0, migration_1.copyId)(timer)) ?? null);
    }
    async readBeforeStart(timer, deadline) {
        try {
            return await Database_1.Database.get(timer.kind, timer.name);
        }
        catch (error) {
            if (Date.now() >= deadline)
                throw error;
            // Retry the snapshot before falling back to an in-memory start
            return Database_1.Database.get(timer.kind, timer.name);
        }
    }
    /** Whether another manager can run shards of this bot and change its timers in storage. */
    get sharded() {
        return (this.client.shard?.count ?? 1) > 1;
    }
    /** Whether a record with another creation time belongs to a timer that another manager started. */
    hasOwnRecord(timer) {
        return this.sharded && !this.memoryOnly.has(timer) && !this.unsaved.has(timer);
    }
    /** Checks that another manager has not deleted or replaced a sharded timer. A failed read counts as stored. */
    isStored(timer) {
        // Queued because a start on this shard changes the record and restores it only if it fails
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (!this.hasOwnRecord(timer) || !(await this.timers.ready))
                return true;
            const read = Database_1.Database.get(timer.kind, timer.name);
            const stored = await (0, TimerCoordinator_1.withinDeadline)(read, Date.now() + this.readTimeout).catch(() => undefined);
            return stored === undefined || stored?.timestamp === timer.timestamp;
        });
    }
    /**
     * Skips the tick update if another operation has replaced the timer.
     * Cancels a sharded timer if another manager has deleted or replaced its record.
     * @param timer Timer to write.
     * @param owns Claim check evaluated when the queued write starts.
     */
    saveClaimedTimer(timer, owns) {
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (this.memoryOnly.has(timer) || !owns() || !(await this.timers.ready))
                return;
            if (!this.sharded || this.unsaved.has(timer)) {
                await Database_1.Database.set(timer);
                this.unsaved.delete(timer);
            }
            else if (!(await Database_1.Database.saveDeadline(timer)) && owns())
                this.clear(timer.kind, timer.name);
        }).catch(Logger_1.Logger.error);
    }
    /**
     * Queues deletion of a timer that is not restored when storage is available.
     * @param timer Timer to delete.
     * @returns Whether the record was deleted. False if a new timer has taken the name.
     */
    deleteStoredTimer(timer) {
        return this.queueWrite(timer.kind, timer.name, async () => {
            // A start can queue its record right before this deletion
            return this.canRestoreTimer(timer) && this.deleteRecord(timer);
        });
    }
    async deleteRecord(timer) {
        try {
            if (!(await this.timers.ready))
                return false;
            const own = this.memoryOnly.get(timer);
            if (own) {
                // A record without a known hash belongs to another timer
                const stored = await Database_1.Database.get(timer.kind, timer.name);
                if (!stored || !own.has((0, migration_1.copyId)(stored)))
                    return false;
            }
            // Another manager can replace the record while a timeout runs
            const created = this.hasOwnRecord(timer) ? timer.timestamp : undefined;
            return ((await Database_1.Database.delete(timer.kind, timer.name, created)).affected ?? 0) > 0;
        }
        catch (error) {
            Logger_1.Logger.error(error);
            return false;
        }
    }
    /**
     * Runs a timeout once. Blocks pause and reschedule requests during execution to prevent duplicate runs.
     * @param timer Timeout that fires.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    async runTimeout(timer, run, owns) {
        const stored = await this.isStored(timer);
        if (!owns())
            return;
        if (!stored)
            return void this.clear(timer.kind, timer.name);
        const active = this.activeClaims.get(timer.id);
        if (active)
            active.executing = true;
        const release = () => {
            if (!owns())
                return false;
            this.client.timeouts.delete(timer.name);
            this.releaseClaim(timer.kind, timer.name);
            return true;
        };
        try {
            const outcome = await run(owns);
            this.emitTimerError(timer, outcome);
            if (!owns() || !outcome.ran)
                return;
            // A replacement may still be saving when the callback returns
            await this.queueWrite(timer.kind, timer.name, async () => {
                if (!release())
                    return;
                this.emitEvent(types_1.TimerEvent.timerFire, timer);
                await this.deleteRecord(timer);
            });
        }
        finally {
            release();
        }
    }
    /**
     * Emits the event if it has listeners. Logs errors from synchronous listeners without rethrowing them.
     * @param name Event to emit.
     * @param timer For `$timerData` and `$newTimer`.
     * @param event Extras for `$eventData`.
     * @param previous For `$oldTimer`.
     */
    emitEvent(name, timer, event, previous) {
        if (!this.hasEventListeners(name))
            return;
        // The next tick may update the timer while a listener awaits
        (0, emitSafely_1.emitSafely)(this.timers.emitter, name, { timer: this.createSnapshot(timer), event, previous });
    }
    /**
     * Reports the error that stopped execution through `timerError`.
     * @param timer Timer whose code ran.
     * @param outcome Execution result.
     */
    emitTimerError(timer, { failure }) {
        if (failure !== undefined)
            this.emitEvent(types_1.TimerEvent.timerError, timer, { errorMessage: failure });
    }
    /**
     * Creates an event snapshot independent of subsequent timer updates.
     * @param timer Timer to copy.
     */
    createSnapshot(timer) {
        return Timer_1.Timer.from(structuredClone(timer));
    }
    /**
     * Emits `timerCancel` with the stored timer or its identity if only a local schedule existed.
     * @param wasLive Whether to report a local timer even if its record is missing.
     * @param stored Previously stored timer.
     */
    emitTimerCancel(kind, name, wasLive, stored) {
        if (stored)
            return this.emitEvent(types_1.TimerEvent.timerCancel, stored);
        if (wasLive && this.hasEventListeners(types_1.TimerEvent.timerCancel)) {
            (0, emitSafely_1.emitSafely)(this.timers.emitter, types_1.TimerEvent.timerCancel, { timer: Timer_1.Timer.stub(kind, name) });
        }
    }
    /**
     * Checks for listeners before reading or copying event data.
     * @param name Event to check.
     */
    hasEventListeners(name) {
        return this.timers.emitter.listenerCount(name) > 0;
    }
    /**
     * Reserves the timer name during restoration before scheduling the next run.
     * Releases the claim even if restoration fails.
     * @param task Operation that receives the claim check.
     */
    reserveReplay(timer, task) {
        const { kind, name } = timer;
        const owns = this.acquireClaim(timer);
        return async () => {
            if (!owns())
                return;
            try {
                await task(owns);
            }
            catch (err) {
                Logger_1.Logger.error(err);
            }
            finally {
                if (owns())
                    this.releaseClaim(kind, name);
            }
        };
    }
    getClaim(kind, name) {
        return this.activeClaims.get(Timer_1.Timer.idOf(kind, name))?.claim;
    }
    getActive(kind, name) {
        return this.activeClaims.get(Timer_1.Timer.idOf(kind, name))?.timer;
    }
    /** Returns the creation time of the active timer, which identifies it after its claim changes. */
    createdAt(kind, name) {
        return this.getActive(kind, name)?.timestamp;
    }
    /**
     * Returns the active timer if it has no stored record. A record under its name belongs to an earlier timer.
     */
    getMemoryOnly(kind, name) {
        const timer = this.getActive(kind, name);
        return timer && this.memoryOnly.has(timer) ? timer : undefined;
    }
    /**
     * Claims the timer name and returns a check that expires when the claim changes.
     */
    acquireClaim(timer) {
        const key = Timer_1.Timer.idOf(timer.kind, timer.name);
        // A restarted shard must reject requests addressed to its previous process
        const active = { claim: (0, node_crypto_1.randomUUID)(), timer };
        this.activeClaims.set(key, active);
        return () => this.activeClaims.get(key) === active;
    }
    /**
     * Invalidates callbacks that still hold the current claim for this timer.
     */
    releaseClaim(kind, name) {
        const id = Timer_1.Timer.idOf(kind, name);
        this.activeClaims.delete(id);
        this.runs.delete(id);
    }
    /** Returns the callback of a scheduled or paused timer unless the record belongs to another timer. */
    getRun({ id, timestamp }) {
        const current = this.runs.get(id);
        return current?.timer.timestamp === timestamp ? current : undefined;
    }
    /**
     * Applies a saved change to the schedule. A paused timer keeps only its callback.
     * @param timer Changed timer.
     * @param current Callback to keep, if any.
     */
    updateSchedule(timer, current) {
        this.clear(timer.kind, timer.name);
        if (!current)
            return;
        Object.assign(current.timer, timer);
        this.unsaved.delete(current.timer);
        if (timer.isPaused())
            this.runs.set(timer.id, current);
        else
            this.scheduleTimer(current.timer, current.run);
    }
    /**
     * Returns the client's handle map for this timer kind. ForgeTimers initializes the cron map.
     */
    mapOf(kind) {
        const { timeouts, intervals, crons } = this.client;
        const maps = { timeout: timeouts, interval: intervals, cron: crons };
        // Newer schemas may contain unknown kinds that match inherited properties
        return Object.hasOwn(maps, kind) ? maps[kind] : undefined;
    }
    /**
     * Checks for a local handle or claim without querying storage.
     */
    isLive(kind, name) {
        return !!this.mapOf(kind)?.has(name) || this.activeClaims.has(Timer_1.Timer.idOf(kind, name));
    }
    /**
     * Cancels local schedules and preserves stored timers for the next startup.
     */
    standDown() {
        this.stoodDown = true;
        this.revision++;
        this.changedDuringRestore = undefined;
        for (const kind of Object.values(Timer_1.TimerKind)) {
            const map = this.mapOf(kind);
            if (!map)
                continue;
            for (const name of [...map.keys()])
                this.clear(kind, name);
        }
        this.activeClaims.clear();
        this.runs.clear();
    }
    async cancelLocalTimers(read) {
        // Invalidate pending starts before the first await
        this.revision++;
        this.changedDuringRestore = undefined;
        const cleared = new Set();
        const disarm = async () => {
            for (const kind of Object.values(Timer_1.TimerKind)) {
                const names = new Set(this.mapOf(kind)?.keys());
                // A restored timer can hold a claim before it has a handle
                for (const { timer } of this.activeClaims.values()) {
                    if (timer.kind === kind)
                        names.add(timer.name);
                }
                for (const name of names) {
                    const id = Timer_1.Timer.idOf(kind, name);
                    const active = this.activeClaims.get(id)?.timer;
                    if (!this.clear(kind, name) || cleared.has(id))
                        continue;
                    cleared.add(id);
                    // A pending start may already have replaced the stored record
                    const canceled = active ?? (this.hasEventListeners(types_1.TimerEvent.timerCancel) ? await read(kind, name) : null);
                    this.emitTimerCancel(kind, name, true, canceled);
                }
            }
            this.activeClaims.clear();
            this.runs.clear();
        };
        await disarm();
        if (!(await this.timers.ready))
            return cleared.size;
        await Promise.all(this.writes.values());
        // Pending writes may have rescheduled timers
        await disarm();
        return cleared.size;
    }
    /**
     * Tracks the current timeout chunk so `clear` can cancel it.
     * Logs callback errors without changing the schedule.
     * @param delay Wait in ms.
     * @param fn Tick body.
     */
    armTimeout(kind, name, delay, fn) {
        const map = this.mapOf(kind);
        const guarded = async () => {
            try {
                await fn();
            }
            catch (err) {
                Logger_1.Logger.error(err);
                Logger_1.Logger.warn(`${kind} "${name}" threw on its own tick, and was left as it was.`);
            }
        };
        (0, longTimers_1.setLongTimeout)(delay, guarded, (handle) => map?.set(name, handle));
    }
    /**
     * Claims the name and schedules by kind.
     * @param timer Timer to arm.
     * @param run Timer callback.
     */
    scheduleTimer(timer, run) {
        const owns = this.acquireClaim(timer);
        this.runs.set(timer.id, { timer, run });
        switch (timer.kind) {
            case Timer_1.TimerKind.interval:
            case Timer_1.TimerKind.cron:
                return this.scheduleRepeatingTimer(timer, run, owns);
            case Timer_1.TimerKind.timeout:
                return this.scheduleTimeout(timer, run, owns);
            default:
                return this.warnInvalidTimerKind(timer.kind, timer.name);
        }
    }
    /**
     * Schedules a timeout while its claim is valid. A skipped execution keeps the stored record.
     * @param timer Timeout to schedule.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    scheduleTimeout(timer, run, owns) {
        this.armTimeout(timer.kind, timer.name, timer.timeLeft(), async () => {
            if (owns())
                await this.runTimeout(timer, run, owns);
        });
    }
    /**
     * Saves the next deadline and reschedules before execution. Stops if the claim expires during the write.
     * @param timer Interval or cron to schedule.
     * @param run Callback for each tick.
     * @param owns Checks whether the claim is still valid.
     */
    scheduleRepeatingTimer(timer, run, owns) {
        this.armTimeout(timer.kind, timer.name, timer.timeLeft(), async () => {
            if (!owns())
                return;
            const needsSnapshot = this.hasEventListeners(types_1.TimerEvent.timerFire) || this.hasEventListeners(types_1.TimerEvent.timerError);
            const previous = needsSnapshot ? this.createSnapshot(timer) : undefined;
            await this.saveClaimedTimer(timer.advance(), owns);
            if (!owns())
                return;
            // The next tick may advance the timer before this run finishes
            const fired = needsSnapshot ? this.createSnapshot(timer) : undefined;
            this.scheduleRepeatingTimer(timer, run, owns);
            const outcome = await run(owns);
            if (!fired)
                return;
            this.emitTimerError(fired, outcome);
            if (outcome.ran)
                this.emitEvent(types_1.TimerEvent.timerFire, fired, undefined, previous);
        });
    }
    /**
     * Warns and skips unknown timer kinds from newer schemas.
     * @param kind Unsupported timer kind.
     */
    warnInvalidTimerKind(kind, name) {
        Logger_1.Logger.warn(`Skipping timer "${name}": unsupported kind "${kind}"`);
    }
}
exports.TimerScheduler = TimerScheduler;
//# sourceMappingURL=TimerScheduler.js.map