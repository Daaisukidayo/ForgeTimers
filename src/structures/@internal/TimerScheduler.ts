import type { ForgeClient } from "@tryforge/forgescript"
import { randomUUID } from "node:crypto"
import type { ForgeTimers } from "../ForgeTimers"
import { Database } from "../Database"
import { Timer, TimerKind } from "../Timer"
import type { Runner, IRunOutcome } from "./TimerRunner"
import { Logger } from "./Logger"
import { withinDeadline } from "./TimerCoordinator"
import { TimerEvent, type ITimerEventData } from "../../types"
import { setLongTimeout } from "../../functions/longTimers"
import { emitSafely } from "../../functions/emitSafely"
import { copyId, sameTimer } from "../../functions/migration"

/** A timer callback with the timer object that its code reads. */
export interface ITimerRun {
    timer: Timer
    run: Runner
}

export class TimerScheduler {
    private changedDuringRestore?: Set<string>
    public constructor(
        private readonly client: ForgeClient,
        private readonly timers: ForgeTimers
    ) {}

    /**
     * Timers that run in memory because storage failed, with hashes of the records they may have saved anyway.
     * A timeout that starts itself again adds to the same set. Any other record belongs to another timer.
     * `null` if a stored timeout started this chain. Its record is no longer needed, so completion deletes any record.
     */
    private readonly memoryOnly = new WeakMap<Timer, Set<string> | null>()

    /** Timers whose record can be missing or wrong after a failed write. Their next tick saves the whole timer. */
    private readonly unsaved = new WeakSet<Timer>()

    /** Longest wait in ms for a record that `isStored` reads. */
    private readonly readTimeout = 5000

    private revision = 0

    /** Whether `standDown` was called. Stored timers then stay inactive until the next startup. */
    public stoodDown = false

    /** Current claim on each timer name. `executing` marks a running timeout and does not pass to its replacement. */
    private readonly activeClaims = new Map<string, { claim: string; timer: Timer; executing?: boolean }>()

    /** Callbacks of scheduled and paused timers. They keep interaction data that a record does not restore. */
    private readonly runs = new Map<string, ITimerRun>()

    /** Most recent queued write for each timer. */
    private readonly writes = new Map<string, Promise<void>>()

    public get revisionId() {
        return this.revision
    }

    public get activeClaimCount() {
        return this.activeClaims.size
    }

    public isExecuting(timer: Timer) {
        return this.activeClaims.get(timer.id)?.executing === true
    }

    public get isRestoring() {
        return this.changedDuringRestore !== undefined
    }

    public canRestoreTimer(timer: Timer) {
        return this.isRestoring && !this.changedDuringRestore?.has(timer.id) && !this.isLive(timer.kind, timer.name)
    }

    public async runRestore(scan: () => Promise<void>) {
        if (this.isRestoring || this.stoodDown) return
        this.changedDuringRestore = new Set()
        try {
            await scan()
        } finally {
            this.changedDuringRestore = undefined
        }
    }

    /**
     * Cancels the local schedule. Use `stop` to delete the stored timer as well.
     * @returns Whether the timer had a handle or an active claim.
     */
    public clear(kind: TimerKind, name: string) {
        // The map holds names in their stored form
        name = Timer.storable(name)
        this.changedDuringRestore?.add(Timer.idOf(kind, name))
        const map = this.mapOf(kind)
        const handle = map?.get(name)

        if (map && handle) {
            // clearTimeout also accepts interval handles
            clearTimeout(handle)
            map.delete(name)
        }

        // A restored timer can hold a claim before it has a handle
        const held = this.activeClaims.has(Timer.idOf(kind, name))
        this.releaseClaim(kind, name)

        return !!handle || held
    }

    /**
     * Serializes writes for each timer in request order.
     * This prevents a delayed tick from overwriting a pause.
     * @param write Operation to run after previous writes complete.
     */
    public queueWrite<T>(kind: TimerKind, name: string, write: () => Promise<T>): Promise<T> {
        const key = Timer.idOf(kind, name)
        const next = (this.writes.get(key) ?? Promise.resolve()).then(write)
        const settled = next.then(
            () => undefined,
            () => undefined
        )

        this.writes.set(key, settled)
        void settled.then(() => {
            if (this.writes.get(key) === settled) this.writes.delete(key)
        })

        return next
    }

    /**
     * Pending writes to await before reading the stored timer.
     */
    public waitForPendingWrites(kind: TimerKind, name: string) {
        return this.writes.get(Timer.idOf(kind, name)) ?? Promise.resolve()
    }

    /**
     * Queues persistence and scheduling together. A new timer can run in memory if the write fails.
     * @param timer Timer to write.
     * @param run Timer callback, or null when the calling shard will arm the replacement.
     * @param deadline Shard request deadline in Unix milliseconds.
     * @param claim Expected owner of a cross-shard replacement.
     * @param activate Arms the callback on the calling shard while local ticks wait for this write.
     */
    public saveAndScheduleTimer(
        timer: Timer,
        run: Runner | null,
        deadline = Infinity,
        claim?: string,
        activate?: () => Promise<boolean>
    ) {
        const revision = this.revisionId
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (claim !== undefined && this.getClaim(timer.kind, timer.name) !== claim) return false
            if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
            let previous: Timer | null | undefined
            try {
                // A start that expires or fails to replace a timer restores the previous record
                previous =
                    Number.isFinite(deadline) || this.hasSchedule(timer)
                        ? await this.readBeforeStart(timer, deadline)
                        : undefined
                if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
                await Database.set(timer)
                if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
                this.memoryOnly.delete(timer)
            } catch (error) {
                const replacing = claim !== undefined || this.hasSchedule(timer)
                const unreadable = (readError: unknown) => {
                    this.keepInMemory(timer)
                    Logger.error(readError)
                    Logger.warn(`Running ${timer.kind} "${timer.name}" in memory because storage is unavailable.`)
                }
                if (!replacing && Date.now() < deadline) {
                    if (Number.isFinite(deadline) && previous === undefined) unreadable(error)
                    else {
                        const stored = await Database.get(timer.kind, timer.name).catch(unreadable)
                        // The write can succeed even if its reply is lost
                        if (stored && sameTimer(timer, stored)) this.memoryOnly.delete(timer)
                        else if (stored && !this.isExecuting(timer)) throw error
                        else if (stored) this.keepInMemory(timer)
                        else if (stored === null) this.unsaved.add(timer)
                        Logger.error(error)
                    }
                }
                if (replacing || Date.now() >= deadline) {
                    // A failed acknowledgement can still mean the database committed the write
                    if (previous !== undefined) await this.undoStart(timer, previous)
                    throw error
                }
            }
            if (revision !== this.revisionId) return
            if (activate && previous !== undefined) {
                let accepted = false
                try {
                    accepted = await activate()
                } finally {
                    if (!accepted) await this.undoStart(timer, previous)
                }
                if (!accepted) return false
            }
            this.clear(timer.kind, timer.name)
            if (run) this.scheduleTimer(timer, run)
            return true
        })
    }

    /** Makes the active timer save its whole record at the next tick after a change that may have been saved. */
    public markUnsaved({ kind, name }: Timer) {
        const active = this.getActive(kind, name)
        if (active) this.unsaved.add(active)
    }

    /** Restores the record from before a start. */
    private async undoStart(timer: Timer, previous: Timer | null) {
        try {
            await Database.rollbackStart(timer, previous)
        } catch (error) {
            Logger.error(error)
            this.markUnsaved(timer)
        }
    }

    /** Checks for a schedule that a start replaces. A timeout that is already running has none left. */
    public hasSchedule(timer: Timer) {
        return this.isLive(timer.kind, timer.name) && !this.isExecuting(timer)
    }

    /** Marks a timer that could not be saved. It can replace a timeout that is still running its code. */
    private keepInMemory(timer: Timer) {
        const running = this.activeClaims.get(timer.id)
        const own = running?.executing ? this.memoryOnly.get(running.timer) : new Set<string>()
        this.memoryOnly.set(timer, own?.add(copyId(timer)) ?? null)
    }

    private async readBeforeStart(timer: Timer, deadline: number) {
        try {
            return await Database.get(timer.kind, timer.name)
        } catch (error) {
            if (Date.now() >= deadline) throw error
            // Retry the snapshot before falling back to an in-memory start
            return Database.get(timer.kind, timer.name)
        }
    }

    /** Whether another manager can run shards of this bot and change its timers in storage. */
    private get sharded() {
        return (this.client.shard?.count ?? 1) > 1
    }

    /** Whether a record with another creation time belongs to a timer that another manager started. */
    private hasOwnRecord(timer: Timer) {
        return this.sharded && !this.memoryOnly.has(timer) && !this.unsaved.has(timer)
    }

    /** Checks that another manager has not deleted or replaced a sharded timer. A failed read counts as stored. */
    public isStored(timer: Timer) {
        // Queued because a start on this shard changes the record and restores it only if it fails
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (!this.hasOwnRecord(timer) || !(await this.timers.ready)) return true
            const read = Database.get(timer.kind, timer.name)
            const stored = await withinDeadline(read, Date.now() + this.readTimeout).catch(() => undefined)
            return stored === undefined || stored?.timestamp === timer.timestamp
        })
    }

    /**
     * Skips the tick update if another operation has replaced the timer.
     * Cancels a sharded timer if another manager has deleted or replaced its record.
     * @param timer Timer to write.
     * @param owns Claim check evaluated when the queued write starts.
     */
    public saveClaimedTimer(timer: Timer, owns: () => boolean) {
        return this.queueWrite(timer.kind, timer.name, async () => {
            if (this.memoryOnly.has(timer) || !owns() || !(await this.timers.ready)) return
            if (!this.sharded || this.unsaved.has(timer)) {
                await Database.set(timer)
                this.unsaved.delete(timer)
            } else if (!(await Database.saveDeadline(timer)) && owns()) this.clear(timer.kind, timer.name)
        }).catch(Logger.error)
    }

    /**
     * Queues deletion of a timer that is not restored when storage is available.
     * @param timer Timer to delete.
     * @returns Whether the record was deleted. False if a new timer has taken the name.
     */
    public deleteStoredTimer(timer: Timer) {
        return this.queueWrite(timer.kind, timer.name, async () => {
            // A start can queue its record right before this deletion
            return this.canRestoreTimer(timer) && this.deleteRecord(timer)
        })
    }

    private async deleteRecord(timer: Timer) {
        try {
            if (!(await this.timers.ready)) return false
            const own = this.memoryOnly.get(timer)
            if (own) {
                // A record without a known hash belongs to another timer
                const stored = await Database.get(timer.kind, timer.name)
                if (!stored || !own.has(copyId(stored))) return false
            }
            // Another manager can replace the record while a timeout runs
            const created = this.hasOwnRecord(timer) ? timer.timestamp : undefined
            return ((await Database.delete(timer.kind, timer.name, created)).affected ?? 0) > 0
        } catch (error) {
            Logger.error(error)
            return false
        }
    }

    /**
     * Runs a timeout once. Blocks pause and reschedule requests during execution to prevent duplicate runs.
     * @param timer Timeout that fires.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    public async runTimeout(timer: Timer, run: Runner, owns: () => boolean) {
        const stored = await this.isStored(timer)
        if (!owns()) return
        if (!stored) return void this.clear(timer.kind, timer.name)
        const active = this.activeClaims.get(timer.id)
        if (active) active.executing = true

        const release = () => {
            if (!owns()) return false
            this.client.timeouts.delete(timer.name)
            this.releaseClaim(timer.kind, timer.name)
            return true
        }

        try {
            const outcome = await run(owns)
            this.emitTimerError(timer, outcome)
            if (!owns() || !outcome.ran) return

            // A replacement may still be saving when the callback returns
            await this.queueWrite(timer.kind, timer.name, async () => {
                if (!release()) return
                this.emitEvent(TimerEvent.timerFire, timer)
                await this.deleteRecord(timer)
            })
        } finally {
            release()
        }
    }

    /**
     * Emits the event if it has listeners. Logs errors from synchronous listeners without rethrowing them.
     * @param name Event to emit.
     * @param timer For `$timerData` and `$newTimer`.
     * @param event Extras for `$eventData`.
     * @param previous For `$oldTimer`.
     */
    public emitEvent(name: TimerEvent, timer: Timer, event?: ITimerEventData, previous?: Timer) {
        if (!this.hasEventListeners(name)) return

        // The next tick may update the timer while a listener awaits
        emitSafely(this.timers.emitter, name, { timer: this.createSnapshot(timer), event, previous })
    }

    /**
     * Reports the error that stopped execution through `timerError`.
     * @param timer Timer whose code ran.
     * @param outcome Execution result.
     */
    public emitTimerError(timer: Timer, { failure }: IRunOutcome) {
        if (failure !== undefined) this.emitEvent(TimerEvent.timerError, timer, { errorMessage: failure })
    }

    /**
     * Creates an event snapshot independent of subsequent timer updates.
     * @param timer Timer to copy.
     */
    public createSnapshot(timer: Timer) {
        return Timer.from(structuredClone(timer))
    }

    /**
     * Emits `timerCancel` with the stored timer or its identity if only a local schedule existed.
     * @param wasLive Whether to report a local timer even if its record is missing.
     * @param stored Previously stored timer.
     */
    public emitTimerCancel(kind: TimerKind, name: string, wasLive: boolean, stored: Timer | null | void) {
        if (stored) return this.emitEvent(TimerEvent.timerCancel, stored)

        if (wasLive && this.hasEventListeners(TimerEvent.timerCancel)) {
            emitSafely(this.timers.emitter, TimerEvent.timerCancel, { timer: Timer.stub(kind, name) })
        }
    }

    /**
     * Checks for listeners before reading or copying event data.
     * @param name Event to check.
     */
    public hasEventListeners(name: TimerEvent) {
        return this.timers.emitter.listenerCount(name) > 0
    }

    /**
     * Reserves the timer name during restoration before scheduling the next run.
     * Releases the claim even if restoration fails.
     * @param task Operation that receives the claim check.
     */
    public reserveReplay(timer: Timer, task: (owns: () => boolean) => Promise<void>) {
        const { kind, name } = timer
        const owns = this.acquireClaim(timer)
        return async () => {
            if (!owns()) return
            try {
                await task(owns)
            } catch (err) {
                Logger.error(err)
            } finally {
                if (owns()) this.releaseClaim(kind, name)
            }
        }
    }

    public getClaim(kind: TimerKind, name: string) {
        return this.activeClaims.get(Timer.idOf(kind, name))?.claim
    }

    public getActive(kind: TimerKind, name: string) {
        return this.activeClaims.get(Timer.idOf(kind, name))?.timer
    }

    /** Returns the creation time of the active timer, which identifies it after its claim changes. */
    public createdAt(kind: TimerKind, name: string) {
        return this.getActive(kind, name)?.timestamp
    }

    /**
     * Returns the active timer if it has no stored record. A record under its name belongs to an earlier timer.
     */
    public getMemoryOnly(kind: TimerKind, name: string) {
        const timer = this.getActive(kind, name)
        return timer && this.memoryOnly.has(timer) ? timer : undefined
    }

    /**
     * Claims the timer name and returns a check that expires when the claim changes.
     */
    private acquireClaim(timer: Timer) {
        const key = Timer.idOf(timer.kind, timer.name)
        // A restarted shard must reject requests addressed to its previous process
        const active = { claim: randomUUID(), timer }

        this.activeClaims.set(key, active)
        return () => this.activeClaims.get(key) === active
    }

    /**
     * Invalidates callbacks that still hold the current claim for this timer.
     */
    private releaseClaim(kind: TimerKind, name: string) {
        const id = Timer.idOf(kind, name)
        this.activeClaims.delete(id)
        this.runs.delete(id)
    }

    /** Returns the callback of a scheduled or paused timer unless the record belongs to another timer. */
    public getRun({ id, timestamp }: Timer) {
        const current = this.runs.get(id)
        return current?.timer.timestamp === timestamp ? current : undefined
    }

    /**
     * Applies a saved change to the schedule. A paused timer keeps only its callback.
     * @param timer Changed timer.
     * @param current Callback to keep, if any.
     */
    public updateSchedule(timer: Timer, current?: ITimerRun) {
        this.clear(timer.kind, timer.name)
        if (!current) return

        Object.assign(current.timer, timer)
        this.unsaved.delete(current.timer)
        if (timer.isPaused()) this.runs.set(timer.id, current)
        else this.scheduleTimer(current.timer, current.run)
    }

    /**
     * Returns the client's handle map for this timer kind. ForgeTimers initializes the cron map.
     */
    public mapOf(kind: TimerKind): Map<string, NodeJS.Timeout> | undefined {
        const { timeouts, intervals, crons } = this.client
        const maps = { timeout: timeouts, interval: intervals, cron: crons }

        // Newer schemas may contain unknown kinds that match inherited properties
        return Object.hasOwn(maps, kind) ? maps[kind] : undefined
    }

    /**
     * Checks for a local handle or claim without querying storage.
     */
    public isLive(kind: TimerKind, name: string) {
        return !!this.mapOf(kind)?.has(name) || this.activeClaims.has(Timer.idOf(kind, name))
    }

    /**
     * Cancels local schedules and preserves stored timers for the next startup.
     */
    public standDown() {
        this.stoodDown = true
        this.revision++
        this.changedDuringRestore = undefined
        for (const kind of Object.values(TimerKind)) {
            const map = this.mapOf(kind)
            if (!map) continue

            for (const name of [...map.keys()]) this.clear(kind, name)
        }

        this.activeClaims.clear()
        this.runs.clear()
    }

    public async cancelLocalTimers(read: (kind: TimerKind, name: string) => Promise<Timer | null | void>) {
        // Invalidate pending starts before the first await
        this.revision++
        this.changedDuringRestore = undefined
        const cleared = new Set<string>()

        const disarm = async () => {
            for (const kind of Object.values(TimerKind)) {
                const names = new Set(this.mapOf(kind)?.keys())
                // A restored timer can hold a claim before it has a handle
                for (const { timer } of this.activeClaims.values()) {
                    if (timer.kind === kind) names.add(timer.name)
                }
                for (const name of names) {
                    const id = Timer.idOf(kind, name)
                    const active = this.activeClaims.get(id)?.timer
                    if (!this.clear(kind, name) || cleared.has(id)) continue

                    cleared.add(id)
                    // A pending start may already have replaced the stored record
                    const canceled =
                        active ?? (this.hasEventListeners(TimerEvent.timerCancel) ? await read(kind, name) : null)
                    this.emitTimerCancel(kind, name, true, canceled)
                }
            }

            this.activeClaims.clear()
            this.runs.clear()
        }

        await disarm()
        if (!(await this.timers.ready)) return cleared.size

        await Promise.all(this.writes.values())

        // Pending writes may have rescheduled timers
        await disarm()
        return cleared.size
    }

    /**
     * Tracks the current timeout chunk so `clear` can cancel it.
     * Logs callback errors without changing the schedule.
     * @param delay Wait in ms.
     * @param fn Tick body.
     */
    private armTimeout(kind: TimerKind, name: string, delay: number, fn: () => unknown) {
        const map = this.mapOf(kind)

        const guarded = async () => {
            try {
                await fn()
            } catch (err) {
                Logger.error(err)
                Logger.warn(`${kind} "${name}" threw on its own tick, and was left as it was.`)
            }
        }

        setLongTimeout(delay, guarded, (handle) => map?.set(name, handle))
    }

    /**
     * Claims the name and schedules by kind.
     * @param timer Timer to arm.
     * @param run Timer callback.
     */
    public scheduleTimer(timer: Timer, run: Runner) {
        const owns = this.acquireClaim(timer)
        this.runs.set(timer.id, { timer, run })

        switch (timer.kind) {
            case TimerKind.interval:
            case TimerKind.cron:
                return this.scheduleRepeatingTimer(timer, run, owns)

            case TimerKind.timeout:
                return this.scheduleTimeout(timer, run, owns)

            default:
                return this.warnInvalidTimerKind(timer.kind, timer.name)
        }
    }

    /**
     * Schedules a timeout while its claim is valid. A skipped execution keeps the stored record.
     * @param timer Timeout to schedule.
     * @param run Timer callback.
     * @param owns Checks whether the claim is still valid.
     */
    private scheduleTimeout(timer: Timer, run: Runner, owns: () => boolean) {
        this.armTimeout(timer.kind, timer.name, timer.timeLeft(), async () => {
            if (owns()) await this.runTimeout(timer, run, owns)
        })
    }

    /**
     * Saves the next deadline and reschedules before execution. Stops if the claim expires during the write.
     * @param timer Interval or cron to schedule.
     * @param run Callback for each tick.
     * @param owns Checks whether the claim is still valid.
     */
    private scheduleRepeatingTimer(timer: Timer, run: Runner, owns: () => boolean) {
        this.armTimeout(timer.kind, timer.name, timer.timeLeft(), async () => {
            if (!owns()) return

            const needsSnapshot =
                this.hasEventListeners(TimerEvent.timerFire) || this.hasEventListeners(TimerEvent.timerError)
            const previous = needsSnapshot ? this.createSnapshot(timer) : undefined
            await this.saveClaimedTimer(timer.advance(), owns)

            if (!owns()) return

            // The next tick may advance the timer before this run finishes
            const fired = needsSnapshot ? this.createSnapshot(timer) : undefined
            this.scheduleRepeatingTimer(timer, run, owns)

            const outcome = await run(owns)
            if (!fired) return

            this.emitTimerError(fired, outcome)
            if (outcome.ran) this.emitEvent(TimerEvent.timerFire, fired, undefined, previous)
        })
    }

    /**
     * Warns and skips unknown timer kinds from newer schemas.
     * @param kind Unsupported timer kind.
     */
    public warnInvalidTimerKind(kind: never, name: string): void {
        Logger.warn(`Skipping timer "${name}": unsupported kind "${kind}"`)
    }
}
