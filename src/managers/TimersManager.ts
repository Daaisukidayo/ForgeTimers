import type { ForgeClient } from "@tryforge/forgescript"
import { Events } from "discord.js"
import { TimerCoordinator, type Control } from "../structures/@internal/TimerCoordinator"
import { Database } from "../structures/Database"
import type { ForgeTimers } from "../structures/ForgeTimers"
import { Timer, TimerKind } from "../structures/Timer"
import { TimerEvent } from "../types"
import { cronError } from "../functions/cron"
import { normalizeDelay, validDelay } from "../functions/longTimers"
import { sameTimer } from "../functions/migration"
import { TimerRestorer } from "../structures/@internal/TimerRestorer"
import { TimerScheduler } from "../structures/@internal/TimerScheduler"
import { TimerRunner, type Runner } from "../structures/@internal/TimerRunner"
import { Logger } from "../structures/@internal/Logger"
import { type ITimerFilter, matches } from "../properties/timer"

export interface IStopResult {
    /** Whether the timer had a local handle or an active claim. */
    cleared: boolean

    /** Whether a stored record was deleted. */
    forgotten: boolean
}

/** Schedules named timers and routes controls to the shard that owns each timer. */
export class TimersManager {
    private readonly scheduler: TimerScheduler
    private readonly runner: TimerRunner
    private readonly coordinator: TimerCoordinator

    public constructor(
        client: ForgeClient,
        private readonly timers: ForgeTimers = client.getExtension<typeof ForgeTimers, true>("ForgeTimers", true)
    ) {
        this.runner = new TimerRunner(client)
        this.scheduler = new TimerScheduler(client, this.timers)
        this.coordinator = new TimerCoordinator(client, {
            getRevision: () => this.scheduler.revisionId,
            getClaim: async (kind, name) => {
                // A timed-out start may still be writing on this shard
                await this.scheduler.waitForPendingWrites(kind, name)
                return this.scheduler.getClaim(kind, name)
            },
            currentClaim: (kind, name) => this.scheduler.getClaim(kind, name),
            createdAt: (kind, name) => this.scheduler.createdAt(kind, name),
            getStoredTimer: (kind, name) => this.getStoredTimer(kind, name),
            handleRequest: (request) => this.handleRequest(request),
            cancelLocalTimers: () => this.cancelLocalTimers(),
            wipeStorage: async () => {
                if (await this.timers.ready) await Database.wipe()
            },
        })
        const restorer = new TimerRestorer(client, this.timers, this.runner, this.scheduler, this.coordinator)
        client.once(Events.ClientReady, () => restorer.restoreTimers())
    }

    /**
     * Schedules a timer, replacing any timer of the same kind and name. Saves it when storage is available.
     * @param timer Timer to start.
     * @param run Callback bound to the scheduling context. Returns the error that stopped execution, if any.
     * @param remote Cross-shard replacements run the callback on the calling shard by default.
     * Use `"stored"` to run the saved ForgeScript code on the current owner unless the calling shard hosts the guild.
     * @returns The supplied timer, even if a wipe or shutdown canceled the start.
     * @throws If the deadline is invalid, coordination fails or an existing timer cannot be replaced.
     */
    public async start(timer: Timer, run: () => Promise<string | void>, remote: "callback" | "stored" = "callback") {
        const revision = this.scheduler.revisionId
        if (!validDelay(timer.duration, timer.timestamp) || !Number.isSafeInteger(timer.fireAt))
            throw new RangeError("Invalid timer deadline.")
        const storageReady = await this.timers.ready
        if (revision !== this.scheduler.revisionId) return timer

        await this.coordinator.coordinateStart(
            timer,
            remote === "callback",
            () => revision === this.scheduler.revisionId,
            (deadline, saved) => this.createLocalTimer(timer, run, storageReady && !saved, revision, deadline)
        )
        return timer
    }

    private async createLocalTimer(
        timer: Timer,
        run: () => Promise<string | void>,
        shouldSave: boolean,
        revision: number,
        deadline: number
    ) {
        if (revision !== this.scheduler.revisionId) return
        if (this.isLive(timer.kind, timer.name)) {
            Logger.warn(`Replacing existing ${timer.kind} "${timer.name}"`)
        }

        // Live timers already have their execution target
        const runner: Runner = async () => ({ ran: true, failure: (await run()) ?? undefined })

        if (shouldSave) await this.scheduler.saveAndScheduleTimer(timer, runner, deadline)
        else {
            this.clear(timer.kind, timer.name)
            this.scheduler.scheduleTimer(timer, runner)
        }

        if (revision !== this.scheduler.revisionId) return
        this.scheduler.emitEvent(TimerEvent.timerStart, timer)
    }

    /** Cancels the local schedule and keeps the stored record. Use stop to delete it. */
    public clear(kind: TimerKind, name: string) {
        return this.scheduler.clear(kind, name)
    }

    /** Returns the local handle map for a timer kind. */
    public mapOf(kind: TimerKind) {
        return this.scheduler.mapOf(kind)
    }

    /** Checks for a local handle or claim, including a pending restore. */
    public isLive(kind: TimerKind, name: string) {
        return this.scheduler.isLive(kind, name)
    }

    /**
     * Invalidates pending starts and clears local schedules for shutdown.
     * Stored records survive, but this process does not restore them anymore.
     */
    public standDown() {
        this.scheduler.standDown()
    }

    /**
     * Reads and updates a timer in one queued operation.
     * Use Database directly inside `change` because `saveAndScheduleTimer` would wait for this operation to finish.
     * @param change Callback invoked only for a supported stored timer.
     * @returns The callback result or false if the timer could not be updated.
     */
    private async updateTimer(
        kind: TimerKind,
        name: string,
        claim: string | undefined,
        change: (stored: Timer) => Promise<boolean>
    ) {
        const revision = this.scheduler.revisionId
        if (!(await this.timers.ready)) return false
        // A wipe cancels all timers before it deletes their records
        if (this.coordinator.isWiping && !(await this.coordinator.waitForWipe())) return false

        return this.scheduler.queueWrite(kind, name, async () => {
            if (claim !== undefined && this.scheduler.getClaim(kind, name) !== claim) return false
            if (this.scheduler.getMemoryOnly(kind, name)) return false
            const timer = await Database.get(kind, name).catch(Logger.error)
            if (revision !== this.scheduler.revisionId || !timer) return false
            if ((timer.version ?? 0) > Timer.SCHEMA_VERSION || this.isReplaced(timer)) return false
            return change(timer)
        })
    }

    /** Checks whether the record belongs to a timer that replaced the active one in another manager. */
    private isReplaced({ kind, name, timestamp }: Timer) {
        return (this.scheduler.createdAt(kind, name) ?? timestamp) !== timestamp
    }

    private async saveTimerChanges(timer: Timer) {
        // Older versions stored fractional milliseconds
        timer.fireAt = Math.trunc(timer.fireAt)
        timer.duration = Math.trunc(timer.duration)
        if (!Number.isSafeInteger(timer.fireAt) || !Number.isSafeInteger(timer.duration)) return false
        const revision = this.scheduler.revisionId
        try {
            await Database.set(timer)
        } catch (error) {
            Logger.error(error)
            // The write can succeed even if its reply is lost
            const stored = await Database.get(timer.kind, timer.name).catch(() => undefined)
            if (stored === undefined) this.scheduler.markUnsaved(timer)
            if (!stored || !sameTimer(timer, stored)) return false
        }
        if (revision !== this.scheduler.revisionId) return false
        this.clear(timer.kind, timer.name)
        return true
    }

    /** Checks for an active timer on any reachable shard. Returns false if routing fails. */
    public async isRunning(kind: TimerKind, name: string) {
        return (await this.coordinator.routeRequest({ kind, name, action: "running" })) === true
    }

    private async replaceTimer({
        serialized,
        revision,
        claim,
        deadline,
        transfer,
    }: Extract<Control, { action: "replace" }>) {
        if (revision !== this.scheduler.revisionId) return false
        const timer = Timer.from(JSON.parse(serialized))
        const run = transfer ? null : this.resolveRunner(timer, "replace")
        if ((!transfer && !run) || !(await this.timers.ready) || revision !== this.scheduler.revisionId) return false
        const activate = transfer ? () => this.coordinator.activateTransfer(transfer, deadline) : undefined
        if (!(await this.scheduler.saveAndScheduleTimer(timer, run, deadline, claim, activate))) return false
        if (revision !== this.scheduler.revisionId) return false
        if (!transfer) this.scheduler.emitEvent(TimerEvent.timerStart, timer)
        return true
    }

    private handleRequest(request: Control): Promise<IStopResult | boolean> {
        const { kind, name, claim } = request
        if (claim !== undefined && this.scheduler.getClaim(kind, name) !== claim) return Promise.resolve(false)
        switch (request.action) {
            case "replace":
                return this.replaceTimer(request)
            case "running":
                return Promise.resolve(this.isLive(kind, name))
            case "stop":
                return this.cancelTimer(kind, name, request.filters, claim)
            case "pause":
                return this.pauseTimer(kind, name, claim)
            case "resume":
                return this.resumeTimer(kind, name, claim)
            case "execute":
                return this.executeTimer(kind, name, claim)
            case "extend":
                return this.extendTimer(kind, name, request.delta, claim)
            case "reschedule":
                return this.rescheduleTimer(kind, name, request.duration, claim)
            case "cron":
                return this.rescheduleCronTimer(name, request.expression, request.timezone, claim)
        }
    }

    /**
     * Cancels the timer and queues deletion after pending writes.
     * @returns Whether the timer was active and whether its record was deleted.
     */
    public stop(kind: TimerKind, name: string): Promise<IStopResult> {
        return this.cancelMatchingTimer(kind, name)
    }

    /** @internal Rechecks the filters inside the write queue on the owning shard. */
    public async cancelMatchingTimer(kind: TimerKind, name: string, filters?: ITimerFilter[]): Promise<IStopResult> {
        const result = await this.coordinator.routeRequest({ kind, name, action: "stop", filters })
        return typeof result === "boolean" ? { cleared: false, forgotten: false } : result
    }

    private async cancelTimer(
        kind: TimerKind,
        name: string,
        filters?: ITimerFilter[],
        claim?: string
    ): Promise<IStopResult> {
        // Read first because clearing the timer releases the claim that identifies it
        let active = this.scheduler.getActive(kind, name)
        const inMemory = filters ? undefined : this.scheduler.getMemoryOnly(kind, name)
        let cleared = claim === undefined && !filters && this.clear(kind, name)

        const storageReady = await this.timers.ready
        const wipeTimedOut = this.coordinator.isWiping && !(await this.coordinator.waitForWipe())
        if (!storageReady || wipeTimedOut) {
            // A start requested earlier may have scheduled the timer meanwhile
            active = this.scheduler.getActive(kind, name) ?? active
            if (!filters && (claim === undefined || this.scheduler.getClaim(kind, name) === claim))
                cleared = this.clear(kind, name) || cleared
            this.scheduler.emitTimerCancel(kind, name, cleared, cleared ? active : null)
            return { cleared, forgotten: false }
        }

        // Queue the read and deletion together to protect subsequent replacements
        const { stored, result } = await this.scheduler.queueWrite(kind, name, async () => {
            if (claim !== undefined && this.scheduler.getClaim(kind, name) !== claim)
                return { stored: null, result: null }
            const current =
                filters || this.scheduler.hasEventListeners(TimerEvent.timerCancel)
                    ? await Database.get(kind, name).catch(Logger.error)
                    : null
            if (filters && (!current || !matches(current, filters))) return { stored: null, result: null }
            // The record belongs to an earlier timer if the active one ran only in memory and no replacement was saved
            const replaced = this.scheduler.getClaim(kind, name) !== undefined
            const live = this.scheduler.getMemoryOnly(kind, name) ?? (replaced ? undefined : inMemory)
            const canceled = !filters || !live || matches(live, filters)
            // A pending update may have rescheduled the timer
            active = this.scheduler.getActive(kind, name) ?? active
            if (canceled) cleared = this.clear(kind, name) || cleared

            return {
                // A failed read leaves `current` undefined
                stored: (canceled && live) || (current === undefined && cleared ? active : current),
                // Preserve the stored timer for the cancellation event even if deletion fails
                // Another manager can replace the record after the filters matched it
                result: await Database.delete(kind, name, filters && current?.timestamp).catch(Logger.error),
            }
        })

        const forgotten = (result?.affected ?? 0) > 0
        if (cleared || forgotten) this.scheduler.emitTimerCancel(kind, name, cleared, stored)
        return { cleared, forgotten }
    }

    /**
     * Changes the duration without modifying other options. Rejects crons, running timeouts and invalid code.
     * @param duration New delay or tick length, in ms.
     * @returns Whether the stored schedule changed.
     */
    public async reschedule(kind: TimerKind, name: string, duration: number) {
        return (await this.coordinator.routeRequest({ kind, name, action: "reschedule", duration })) === true
    }

    private async rescheduleTimer(kind: TimerKind, name: string, duration: number, claim?: string) {
        return this.updateTimer(kind, name, claim, async (timer) => {
            if (this.scheduler.isExecuting(timer)) return false

            if (timer.kind === TimerKind.cron) {
                Logger.warn(`Cannot give cron "${name}" a duration: its schedule is an expression.`)
                return false
            }

            const run = this.resolveRunner(timer, "reschedule")
            if (!run) return false

            const base = timer.pausedAt ?? Date.now()
            const delay = normalizeDelay(duration, base)
            if (delay === undefined) return false
            timer.duration = delay
            timer.fireAt = base + delay

            if (!(await this.saveTimerChanges(timer))) return false

            if (!timer.isPaused()) this.scheduler.scheduleTimer(timer, run)
            return true
        })
    }

    /**
     * Shifts the next deadline by `delta` without changing the schedule. Overdue timers count from now.
     * Rejects running timeouts, invalid code and negative adjustments to cron timers.
     * @param delta Adjustment in whole milliseconds. Negative values advance the deadline.
     * @returns Whether the stored schedule changed.
     */
    public async extend(kind: TimerKind, name: string, delta: number) {
        return (await this.coordinator.routeRequest({ kind, name, action: "extend", delta })) === true
    }

    private async extendTimer(kind: TimerKind, name: string, delta: number, claim?: string) {
        return this.updateTimer(kind, name, claim, async (timer) => {
            if (this.scheduler.isExecuting(timer)) return false

            // An early cron run would match the original occurrence again
            if (timer.isCron() && delta < 0) {
                Logger.warn(`Cannot bring cron "${name}" closer: it would run the same occurrence twice.`)
                return false
            }

            const run = this.resolveRunner(timer, "extend")
            if (!run) return false

            // A paused cron skips occurrences that passed during the pause
            if (timer.isCron() && timer.isPaused() && timer.fireAt <= Date.now()) timer.scheduleNext()

            // Keep pausedAt fixed to adjust the remaining delay by the same amount
            const base = Math.max(timer.fireAt, timer.pausedAt ?? Date.now())
            const adjustment = normalizeDelay(delta, base)
            if (adjustment === undefined) return false
            timer.fireAt = base + adjustment

            if (!(await this.saveTimerChanges(timer))) return false

            if (!timer.isPaused()) this.scheduler.scheduleTimer(timer, run)
            return true
        })
    }

    /**
     * Updates a stored cron expression after validating it to preserve the schedule on failure.
     * @param name Cron name.
     * @param expression New cron expression.
     * @param timezone New time zone or null to retain the current one.
     * @returns Whether the cron schedule changed.
     */
    public async rescheduleCron(name: string, expression: string, timezone?: string | null) {
        return (
            (await this.coordinator.routeRequest({
                kind: TimerKind.cron,
                name,
                action: "cron",
                expression,
                timezone,
            })) === true
        )
    }

    private async rescheduleCronTimer(name: string, expression: string, timezone?: string | null, claim?: string) {
        return this.updateTimer(TimerKind.cron, name, claim, async (timer) => {
            if (timer.kind !== TimerKind.cron) return false

            const zone = timezone ?? timer.timezone

            const invalid = cronError(expression, zone)
            if (invalid) {
                Logger.warn(`Cannot reschedule cron "${name}": "${expression}" cannot be read: ${invalid}`)
                return false
            }

            const run = this.resolveRunner(timer, "reschedule")
            if (!run) return false

            timer.cron = expression
            timer.timezone = zone
            timer.scheduleNext()

            if (!(await this.saveTimerChanges(timer))) return false

            // Preserve the paused state until the timer resumes
            if (!timer.isPaused()) this.scheduler.scheduleTimer(timer, run)
            return true
        })
    }

    /**
     * Pauses a timer and preserves its remaining delay. A timeout already executing cannot be paused.
     * @returns Whether the timer was paused.
     */
    public async pause(kind: TimerKind, name: string) {
        return (await this.coordinator.routeRequest({ kind, name, action: "pause" })) === true
    }

    private async pauseTimer(kind: TimerKind, name: string, claim?: string) {
        return this.updateTimer(kind, name, claim, async (timer) => {
            if (timer.isPaused() || this.scheduler.isExecuting(timer)) return false

            const previous = this.scheduler.createSnapshot(timer)
            timer.pausedAt = Date.now()
            if (!(await this.saveTimerChanges(timer))) return false

            this.scheduler.emitEvent(TimerEvent.timerPause, timer, undefined, previous)
            return true
        })
    }

    /**
     * Resumes a paused timer. A cron keeps its deadline unless it has passed, then uses the next match.
     * @returns Whether the timer resumed.
     */
    public async resume(kind: TimerKind, name: string) {
        return (await this.coordinator.routeRequest({ kind, name, action: "resume" })) === true
    }

    private async resumeTimer(kind: TimerKind, name: string, claim?: string) {
        return this.updateTimer(kind, name, claim, async (timer) => {
            if (!timer.isPaused()) return false

            const run = this.resolveRunner(timer, "resume")
            if (!run) return false

            const previous = this.scheduler.createSnapshot(timer)

            if (!timer.isCron()) timer.fireAt = Date.now() + timer.timeLeft()
            else if (timer.fireAt <= Date.now()) timer.scheduleNext()

            timer.pausedAt = null
            if (!(await this.saveTimerChanges(timer))) return false

            this.scheduler.scheduleTimer(timer, run)

            this.scheduler.emitEvent(TimerEvent.timerResume, timer, undefined, previous)
            return true
        })
    }

    /**
     * Executes stored code once without changing the schedule, updating the record or emitting timer events.
     * @returns Whether the code ran.
     */
    public async execute(kind: TimerKind, name: string) {
        return (await this.coordinator.routeRequest({ kind, name, action: "execute" })) === true
    }

    private async executeTimer(kind: TimerKind, name: string, claim?: string) {
        // Checked before the read because a cancel during it would hide that the record belongs to another timer
        const inMemory = this.scheduler.getMemoryOnly(kind, name)
        const timer = await this.getStoredTimer(kind, name)
        if (claim !== undefined && this.scheduler.getClaim(kind, name) !== claim) return false
        if (!timer || inMemory || this.scheduler.getMemoryOnly(kind, name) || this.isReplaced(timer)) return false

        const run = this.resolveRunner(timer, "execute")
        if (!run) return false

        const outcome = await run()
        return outcome.ran
    }

    /**
     * Returns the stored timer after pending writes complete, or null if there is none or storage is unavailable.
     * Logs a failed read and returns undefined.
     */
    private async getStoredTimer(kind: TimerKind, name: string) {
        if (!(await this.timers.ready)) return null

        await this.scheduler.waitForPendingWrites(kind, name)
        return await Database.get(kind, name).catch(Logger.error)
    }

    /**
     * Cancels named timers on reachable shards and attempts to clear storage.
     * @returns The number of active timers canceled.
     * @throws If storage is ready but deleting the stored timers fails.
     */
    public async wipe() {
        return this.coordinator.wipe()
    }

    /** @deprecated Use {@link cancelLocalTimers} to cancel local schedules and keep the stored records. */
    public cancelAll() {
        return this.cancelLocalTimers()
    }

    /**
     * Cancels local schedules without deleting records. Waits for pending writes before returning.
     * @returns The number of active timers canceled.
     */
    public async cancelLocalTimers() {
        return this.scheduler.cancelLocalTimers((kind, name) => this.getStoredTimer(kind, name))
    }

    /**
     * Checks storage for a timer regardless of its local schedule.
     */
    public async exists(kind: TimerKind, name: string) {
        return !!(await this.getStoredTimer(kind, name))
    }

    /**
     * Creates a runner or logs a warning and returns null if the timer cannot run.
     * Records from a newer version return null without a warning.
     * @param timer Timer to build a runner for.
     * @param operation Operation name for the warning.
     */
    private resolveRunner(timer: Timer, operation: string) {
        if ((timer.version ?? 0) > Timer.SCHEMA_VERSION) return null
        const runner = this.runner.createRunner(timer)
        if (runner.ok) return runner.run

        Logger.warn(`Cannot ${operation} ${timer.kind} "${timer.name}": ${runner.reason}`)
        return null
    }
}
