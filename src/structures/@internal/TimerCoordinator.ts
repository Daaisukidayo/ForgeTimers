import type { ForgeClient } from "@tryforge/forgescript"
import { ShardClientUtil } from "discord.js"
import { randomUUID } from "node:crypto"
import type { IStopResult } from "../../managers/TimersManager"
import type { ITimerFilter } from "../../properties/timer"
import { Timer, type TimerKind } from "../Timer"
import { Logger } from "./Logger"

export async function withinDeadline<T>(request: Promise<T>, deadline: number): Promise<T> {
    let handle: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
        handle = setTimeout(
            () => reject(new Error("Timer shard request timed out.")),
            Math.max(0, deadline - Date.now())
        )
    })
    try {
        return await Promise.race([request, timeout])
    } finally {
        clearTimeout(handle)
    }
}

/**
 * Runs a request on the lowest shard of this manager. A partial `shardList` can leave out shard 0.
 * @param shard Shard client of this process.
 * @param local Handles the request if this process hosts the lowest shard.
 * @param remote Sends the request to the specified shard.
 */
export async function onLowestShard<T>(
    shard: NonNullable<ForgeClient["shard"]>,
    local: () => Promise<T>,
    remote: (id: number) => Promise<T>
) {
    for (let id = 0; !shard.ids.includes(id); id++) {
        try {
            return await remote(id)
        } catch (error) {
            if (!shardMissing(error, id)) throw error
        }
    }
    return local()
}

/** Checks for a shard that this manager has not created. Another manager can run it. */
function shardMissing(error: unknown, id: number) {
    return error instanceof Error && error.message === `Shard ${id} could not be found.`
}

interface StartRequest {
    id: string
    token: string
    origin: number
    deadline: number
}

interface Transfer {
    origin: number
    token: string
}

export type Control = {
    kind: TimerKind
    name: string
    claim?: string
    /** Creation time of the timer that the request is meant for. */
    created?: number
} & (
    | { action: "stop"; filters?: ITimerFilter[] }
    | { action: "replace"; serialized: string; revision: number; claim: string; deadline: number; transfer?: Transfer }
    | { action: "execute" | "running" | "pause" | "resume" }
    | { action: "reschedule"; duration: number }
    | { action: "extend"; delta: number }
    | { action: "cron"; expression: string; timezone?: string | null }
)

interface LocalTimers {
    getRevision(): number
    getClaim(kind: TimerKind, name: string): Promise<string | undefined>
    currentClaim(kind: TimerKind, name: string): string | undefined
    createdAt(kind: TimerKind, name: string): number | undefined
    getStoredTimer(kind: TimerKind, name: string): Promise<Timer | null | void>
    handleRequest(request: Control): Promise<IStopResult | boolean>
    cancelLocalTimers(): Promise<number>
    wipeStorage(): Promise<void>
}

/** Routes timer requests between shards. Only serializable data crosses process boundaries. */
export class TimerCoordinator {
    private readonly pendingStarts = new Map<string, () => Promise<void>>()
    private readonly transfers = new Map<string, () => Promise<boolean>>()
    private readonly confirmations = new Map<string, () => void>()
    private readonly starts = new Map<string, Promise<void>>()
    private wiping?: Promise<number>
    private requestTimeout = 15000

    public constructor(
        private readonly client: ForgeClient,
        private readonly local: LocalTimers
    ) {}

    /** Serialize starts by ID on the lowest shard while keeping callbacks on the originating shard. */
    public async coordinateStart(
        timer: Timer,
        transfer: boolean,
        isCurrent: () => boolean,
        startLocal: (deadline: number, saved: boolean) => Promise<void>
    ) {
        const start = async (deadline: number) => {
            if (!isCurrent()) return
            if (this.client.shard && this.client.shard.count > 1 && !this.local.currentClaim(timer.kind, timer.name)) {
                const owner = await this.getTimerShard(timer.kind, timer.name, deadline)
                if (!isCurrent()) return
                if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
                if (owner != null && !this.client.shard.ids.includes(owner.id)) {
                    // The current owner cannot fetch channels of a guild hosted by this shard
                    const target =
                        transfer || this.hostsGuild(timer)
                            ? { origin: this.client.shard.ids[0], token: randomUUID() }
                            : undefined
                    if (target) {
                        this.transfers.set(target.token, async () => {
                            this.transfers.delete(target.token)
                            if (!isCurrent() || Date.now() >= deadline) return false
                            await startLocal(deadline, true)
                            // Confirm independently in case the activation reply never reaches the owner
                            void withinDeadline(
                                this.client.shard!.broadcastEval(
                                    (client, token) => {
                                        const bot = client as ForgeClient
                                        bot.timers["coordinator"].confirmations.get(token)?.()
                                        return true
                                    },
                                    { shard: owner.id, context: target.token }
                                ),
                                deadline
                            ).catch(Logger.error)
                            return true
                        })
                    }
                    try {
                        const replaced = await this.sendRequest(
                            owner.id,
                            {
                                kind: timer.kind,
                                name: timer.name,
                                action: "replace",
                                serialized: JSON.stringify(timer),
                                revision: owner.revision,
                                claim: owner.claim,
                                deadline,
                                transfer: target,
                            },
                            deadline
                        )
                        if (!replaced && isCurrent())
                            throw new Error(`Could not replace ${timer.kind} "${timer.name}" on its owning shard.`)
                    } finally {
                        if (target) this.transfers.delete(target.token)
                    }
                    return
                }
            }

            await startLocal(deadline, false)
        }
        await this.coordinate(timer.id, start)
    }

    private hostsGuild({ guildID }: Timer) {
        const { ids, count } = this.client.shard!
        return !!guildID && ids.includes(ShardClientUtil.shardIdForGuildId(guildID, count))
    }

    public async activateTransfer({ origin, token }: Transfer, deadline: number) {
        const confirmed = new Promise<boolean>((resolve) => this.confirmations.set(token, () => resolve(true)))
        try {
            const reply = this.client.shard!.broadcastEval(
                async (client, data) => {
                    const start = (client as ForgeClient).timers["coordinator"].transfers.get(data.token)
                    return start ? start() : false
                },
                { shard: origin, context: { token } }
            )
            // A transport error can precede the separate confirmation
            const result = reply.catch((error) => {
                if (shardUnavailable(error)) throw error
                return confirmed
            })
            return await withinDeadline(Promise.race([confirmed, result]), deadline)
        } finally {
            this.confirmations.delete(token)
        }
    }

    public async coordinateRestore(timer: Timer, restore: (row: Timer) => Promise<boolean | undefined>) {
        const shard = this.client.shard
        if (!shard?.broadcastEval || shard.count === 1) return restore(timer)
        return this.coordinateStored(timer, async (deadline) => {
            if (await this.getTimerShard(timer.kind, timer.name, deadline)) return
            const stored = await this.local.getStoredTimer(timer.kind, timer.name)
            if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
            // A failed read does not mean that the record has changed since startup
            const current = stored === undefined ? timer : stored
            if (current && current.guildID === timer.guildID) return restore(current)
        })
    }

    /** Takes a turn among the starts of a timer to use its stored record. */
    private async coordinateStored<T>(
        { kind, name }: Pick<Timer, "kind" | "name">,
        task: (deadline: number) => Promise<T>
    ) {
        let result: Promise<T> | undefined
        try {
            await this.coordinate(Timer.idOf(kind, name), async (deadline) => void (await (result = task(deadline))))
        } catch (error) {
            // A lost reply from the coordinator does not change the outcome of the task
            if (result) return result
            if (!shardUnavailable(error)) throw error
            // New starts fail without the coordinator, so no other shard can take the name meanwhile
            Logger.warn(`${error.message} Handling ${kind} "${name}" without coordination.`)
            result = task(Date.now() + this.requestTimeout)
        }
        return result!
    }

    private async coordinate(id: string, start: (deadline: number) => Promise<void>) {
        if (this.isWiping && !(await this.waitForWipe())) throw new Error("Timer shard request timed out.")
        const shard = this.client.shard
        if (!shard || shard.count === 1) await start(Infinity)
        else {
            // Keep the live callback on its original shard while the lowest shard serializes starts
            const deadline = Date.now() + this.requestTimeout
            const request = { id, token: randomUUID(), origin: shard.ids[0], deadline }
            let finished = false
            this.pendingStarts.set(request.token, async () => {
                if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
                await start(deadline)
                finished = true
            })
            try {
                await onLowestShard(
                    shard,
                    () => this.queueStart(request),
                    async (lowest) => {
                        const ok = await withinDeadline(
                            shard.broadcastEval(
                                async (client, data) => {
                                    await (client as ForgeClient).timers["coordinator"].queueStart(data)
                                    return true
                                },
                                { shard: lowest, context: request }
                            ),
                            deadline
                        )
                        if (!ok) throw new Error("Could not coordinate the timer start.")
                    }
                )
            } catch (error) {
                // The coordinator can exit before it confirms a finished start
                if (!finished) throw error
            } finally {
                this.pendingStarts.delete(request.token)
            }
        }
    }

    private async queueStart({ id, token, origin, deadline }: StartRequest) {
        const shard = this.client.shard!
        const start = async () => {
            await this.waitForWipe()
            if (Date.now() >= deadline) throw new Error("Timer shard request timed out.")
            if (shard.ids.includes(origin)) return this.executePendingStart(token)
            const ok = await shard.broadcastEval(
                async (client, key) => {
                    await (client as ForgeClient).timers["coordinator"].executePendingStart(key)
                    return true
                },
                { shard: origin, context: token }
            )
            if (!ok) throw new Error("Could not reach the scheduling shard.")
        }
        const previous = this.starts.get(id) ?? Promise.resolve()
        const execute = () => withinDeadline(start(), deadline)
        const next = previous.then(execute, execute)
        this.starts.set(id, next)
        try {
            await next
        } finally {
            if (this.starts.get(id) === next) this.starts.delete(id)
        }
    }

    private async executePendingStart(token: string) {
        const start = this.pendingStarts.get(token)
        if (!start) throw new Error("The pending timer start is no longer available.")
        this.pendingStarts.delete(token)
        await start()
    }

    private async getTimerShard(kind: TimerKind, name: string, deadline = Date.now() + this.requestTimeout) {
        const shard = this.client.shard!
        // A broadcast to every shard fails while the manager is still spawning processes
        const lookup = async (id: number) => {
            if (shard.ids.includes(id)) {
                const claim = await this.local.getClaim(kind, name)
                if (claim === undefined) return null
                return { id, revision: this.local.getRevision(), claim, created: this.local.createdAt(kind, name) }
            }
            try {
                return await shard.broadcastEval(
                    async (client, key) => {
                        const bot = client as ForgeClient
                        const local = bot.timers?.["coordinator"].local
                        const claim = await local?.getClaim(key.kind, key.name)
                        if (claim === undefined) return null
                        const created = local.createdAt(key.kind, key.name)
                        return { id: bot.shard!.ids[0], revision: local.getRevision(), claim, created }
                    },
                    { shard: id, context: { kind, name, token: randomUUID() } }
                )
            } catch (error) {
                if (!shardUnavailable(error)) throw error
                return null
            }
        }
        const lookups = Array.from({ length: shard.count }, (_, id) => lookup(id))
        // One claim is enough. All shards have to answer only if none of them runs the timer
        const host = Promise.any(lookups.map(async (request) => (await request) ?? Promise.reject(new Error())))
        return withinDeadline(
            host.catch(() => Promise.all(lookups).then(() => undefined)),
            deadline
        )
    }

    private async sendRequest(owner: number, request: Control, deadline = Date.now() + this.requestTimeout) {
        const shard = this.client.shard!
        return withinDeadline(
            shard.broadcastEval(
                (client, context) => {
                    const bot = client as ForgeClient
                    if (Date.now() >= context.deadline) return false
                    return bot.timers["coordinator"].receiveRequest(context.request as Control, context.deadline)
                },
                { shard: owner, context: { request, deadline, token: randomUUID() } }
            ),
            deadline
        )
    }

    private async receiveRequest(request: Control, deadline: number) {
        if (request.claim !== undefined) return this.local.handleRequest(request)
        const handle = async () => {
            const revision = this.local.getRevision()
            // The first lookup can miss a handoff if the new owner was polled first
            const host = await this.getTimerShard(request.kind, request.name, deadline)
            if (host) {
                // This shard may have restored the timer meanwhile. A timer that replaced it stays unchanged
                if (!this.client.shard!.ids.includes(host.id) || host.created !== request.created) return false
                return this.local.handleRequest({ ...request, claim: host.claim })
            }
            // No shard runs a paused timer, so only its record shows that it replaced the requested one
            const row = await this.local.getStoredTimer(request.kind, request.name)
            if (row && row.timestamp !== request.created) return false
            // A wipe that starts during the lookup deletes the record after it cancels the timers of this shard
            if (Date.now() >= deadline || revision !== this.local.getRevision()) return false
            return this.local.handleRequest(request)
        }
        // Executed code can start a timer with the same name and wait for it
        if (request.action === "execute" || request.action === "running") return handle()
        return this.coordinateStored(request, handle)
    }

    public async routeRequest(request: Control): Promise<IStopResult | boolean> {
        const { kind, name, created } = request
        const shard = this.client.shard
        if (!shard || shard.count === 1) return this.local.handleRequest(request)
        const isDone = (result: IStopResult | boolean) =>
            typeof result === "boolean" ? result : result.cleared || result.forgotten
        const isReplaced = (current?: number) => created !== undefined && current !== created
        const claim = this.local.currentClaim(kind, name)
        if (claim !== undefined) {
            if (isReplaced(this.local.createdAt(kind, name))) return false
            const result = await this.local.handleRequest({ ...request, claim })
            // An earlier write on this shard may have changed the claim while the request was queued
            if (isDone(result) || this.local.currentClaim(kind, name) === claim) return result
            return this.routeRequest(request)
        }

        try {
            const deadline = Date.now() + this.requestTimeout
            const host = await this.getTimerShard(kind, name, deadline)
            if (host) {
                if (isReplaced(host.created)) return false
                const routed = { ...request, claim: host.claim }
                const result = shard.ids.includes(host.id)
                    ? await this.local.handleRequest(routed)
                    : await this.sendRequest(host.id, routed, deadline)
                if (isDone(result) || created !== undefined) return result
                // Another control may have changed the claim meanwhile. Repeat once, but only for the same timer
                const current = await this.getTimerShard(kind, name, deadline)
                if (current?.claim === host.claim) return result
                return await this.routeRequest({ ...request, created: host.created })
            }
            const row = await withinDeadline(this.local.getStoredTimer(kind, name), deadline)
            if (!row || isReplaced(row.timestamp)) return false
            const owner = row.guildID ? ShardClientUtil.shardIdForGuildId(row.guildID, shard.count) : 0
            const routed = { ...request, created: row.timestamp }
            if (shard.ids.includes(owner)) return await this.receiveRequest(routed, deadline)
            return await this.sendRequest(owner, routed, deadline).catch((error) => {
                // The timer of another manager stops once its record is gone
                if (request.action === "stop" && shardMissing(error, owner))
                    return this.receiveRequest(routed, deadline)
                throw error
            })
        } catch (error) {
            Logger.error(error)
            return false
        }
    }

    public async wipe() {
        const shard = this.client.shard
        if (shard) {
            try {
                const deadline = Date.now() + this.requestTimeout
                return await onLowestShard(
                    shard,
                    () => this.performWipe(),
                    (lowest) =>
                        withinDeadline(
                            shard.broadcastEval(
                                (client, data) => {
                                    if (Date.now() >= data.deadline) throw new Error("Timer shard request timed out.")
                                    return (client as ForgeClient).timers["coordinator"].performWipe(data.deadline)
                                },
                                { shard: lowest, context: { deadline, token: randomUUID() } }
                            ),
                            // Unresponsive shards can use up the first deadline before storage is cleared
                            deadline + this.requestTimeout
                        )
                )
            } catch (error) {
                if (!shardUnavailable(error)) throw error
                Logger.warn(`${error.message} Canceling timers from this shard.`)
            }
        }
        return this.performWipe()
    }

    /** Whether a wipe is running. Starts and controls wait only then because an extra wait changes their order. */
    public get isWiping() {
        return this.wiping !== undefined
    }

    /**
     * Waits for a running wipe. Its failure is reported to the caller that requested it.
     * @returns Whether the wipe finished in time.
     */
    public async waitForWipe() {
        if (!this.wiping) return true
        const finished = this.wiping.catch(() => undefined).then(() => true)
        return withinDeadline(finished, Date.now() + this.requestTimeout).catch(() => false)
    }

    private async performWipe(deadline = Date.now() + this.requestTimeout) {
        if (this.wiping) return this.wiping
        this.wiping = (async () => {
            const count = await this.cancelTimersOnAllShards(deadline)
            await this.local.wipeStorage()
            return count
        })()
        try {
            return await this.wiping
        } finally {
            this.wiping = undefined
        }
    }

    private async cancelTimersOnAllShards(deadline: number) {
        const shard = this.client.shard
        if (!shard) return this.local.cancelLocalTimers()
        const cancel = async (id: number) => {
            if (shard.ids.includes(id)) return 0
            try {
                return (
                    (await withinDeadline(
                        shard.broadcastEval(
                            (client, data) => {
                                if (Date.now() >= data.deadline) return 0
                                return (client as ForgeClient).timers.cancelLocalTimers()
                            },
                            { shard: id, context: { deadline, token: randomUUID() } }
                        ),
                        deadline
                    )) ?? 0
                )
            } catch (error) {
                Logger.error(error)
                Logger.warn(`Could not cancel timers on shard ${id}.`)
                return 0
            }
        }
        const counts = await Promise.all([
            this.local.cancelLocalTimers(),
            ...Array.from({ length: shard.count }, (_, id) => cancel(id)),
        ])
        return counts.reduce((total, count) => total + count, 0)
    }
}

/** Checks for a shard without a process. The channel of a process closes shortly before discord.js sees its exit. */
function shardUnavailable(error: unknown): error is Error {
    return (
        error instanceof Error &&
        /^(Channel closed|write EPIPE|(Shards are still being spawned|Shard \d+ (could not be found|has no active process or worker))\.)$/.test(
            error.message
        )
    )
}

/** Checks for an expired request. An error from another shard keeps only its message. */
export function requestTimedOut(error: unknown): error is Error {
    return error instanceof Error && error.message === "Timer shard request timed out."
}
