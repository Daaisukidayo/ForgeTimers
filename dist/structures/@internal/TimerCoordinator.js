"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerCoordinator = void 0;
exports.withinDeadline = withinDeadline;
exports.onLowestShard = onLowestShard;
const discord_js_1 = require("discord.js");
const node_crypto_1 = require("node:crypto");
const Logger_1 = require("./Logger");
async function withinDeadline(request, deadline) {
    let handle;
    const timeout = new Promise((_, reject) => {
        handle = setTimeout(() => reject(new Error("Timer shard request timed out.")), Math.max(0, deadline - Date.now()));
    });
    try {
        return await Promise.race([request, timeout]);
    }
    finally {
        clearTimeout(handle);
    }
}
/**
 * Runs a request on the lowest shard of this manager. A partial `shardList` can leave out shard 0.
 * @param shard Shard client of this process.
 * @param local Handles the request if this process hosts the lowest shard.
 * @param remote Sends the request to the specified shard.
 */
async function onLowestShard(shard, local, remote) {
    for (let id = 0; !shard.ids.includes(id); id++) {
        try {
            return await remote(id);
        }
        catch (error) {
            if (!(error instanceof Error) || error.message !== `Shard ${id} could not be found.`)
                throw error;
        }
    }
    return local();
}
/** Routes timer requests between shards. Only serializable data crosses process boundaries. */
class TimerCoordinator {
    client;
    local;
    pendingStarts = new Map();
    transfers = new Map();
    confirmations = new Map();
    starts = new Map();
    wiping;
    requestTimeout = 15000;
    constructor(client, local) {
        this.client = client;
        this.local = local;
    }
    /** Serialize starts by ID on the lowest shard while keeping callbacks on the originating shard. */
    async coordinateStart(timer, transfer, isCurrent, startLocal) {
        const start = async (deadline) => {
            if (!isCurrent())
                return;
            if (this.client.shard && this.client.shard.count > 1 && !this.local.currentClaim(timer.kind, timer.name)) {
                const owner = await this.getTimerShard(timer.kind, timer.name, deadline);
                if (!isCurrent())
                    return;
                if (Date.now() >= deadline)
                    throw new Error("Timer shard request timed out.");
                if (owner != null && !this.client.shard.ids.includes(owner.id)) {
                    // The current owner cannot fetch channels of a guild hosted by this shard
                    const target = transfer || this.hostsGuild(timer)
                        ? { origin: this.client.shard.ids[0], token: (0, node_crypto_1.randomUUID)() }
                        : undefined;
                    if (target) {
                        this.transfers.set(target.token, async () => {
                            this.transfers.delete(target.token);
                            if (!isCurrent() || Date.now() >= deadline)
                                return false;
                            await startLocal(deadline, true);
                            // Confirm independently in case the activation reply never reaches the owner
                            void withinDeadline(this.client.shard.broadcastEval((client, token) => {
                                const bot = client;
                                bot.timers["coordinator"].confirmations.get(token)?.();
                                return true;
                            }, { shard: owner.id, context: target.token }), deadline).catch(Logger_1.Logger.error);
                            return true;
                        });
                    }
                    try {
                        const replaced = await this.sendRequest(owner.id, {
                            kind: timer.kind,
                            name: timer.name,
                            action: "replace",
                            serialized: JSON.stringify(timer),
                            revision: owner.revision,
                            claim: owner.claim,
                            deadline,
                            transfer: target,
                        }, deadline);
                        if (!replaced && isCurrent())
                            throw new Error(`Could not replace ${timer.kind} "${timer.name}" on its owning shard.`);
                    }
                    finally {
                        if (target)
                            this.transfers.delete(target.token);
                    }
                    return;
                }
            }
            await startLocal(deadline, false);
        };
        await this.coordinate(timer.id, start);
    }
    hostsGuild({ guildID }) {
        const { ids, count } = this.client.shard;
        return !!guildID && ids.includes(discord_js_1.ShardClientUtil.shardIdForGuildId(guildID, count));
    }
    async activateTransfer({ origin, token }, deadline) {
        const confirmed = new Promise((resolve) => this.confirmations.set(token, () => resolve(true)));
        try {
            const reply = this.client.shard.broadcastEval(async (client, data) => {
                const start = client.timers["coordinator"].transfers.get(data.token);
                return start ? start() : false;
            }, { shard: origin, context: { token } });
            // A transport error can precede the separate confirmation
            const result = reply.catch((error) => {
                if (shardUnavailable(error))
                    throw error;
                return confirmed;
            });
            return await withinDeadline(Promise.race([confirmed, result]), deadline);
        }
        finally {
            this.confirmations.delete(token);
        }
    }
    async coordinateRestore(timer, restore) {
        const shard = this.client.shard;
        if (!shard?.broadcastEval || shard.count === 1)
            return restore(timer);
        let kept;
        const start = async (deadline) => {
            if (await this.getTimerShard(timer.kind, timer.name, deadline))
                return;
            const current = await this.local.getStoredTimer(timer.kind, timer.name);
            if (Date.now() >= deadline)
                throw new Error("Timer shard request timed out.");
            if (current && current.guildID === timer.guildID)
                kept = await restore(current);
        };
        try {
            await this.coordinate(timer.id, start);
        }
        catch (error) {
            if (!shardUnavailable(error))
                throw error;
            // New starts fail without the coordinator, so no other shard can take the name meanwhile
            Logger_1.Logger.warn(`${error.message} Restoring ${timer.kind} "${timer.name}" without coordination.`);
            await start(Date.now() + this.requestTimeout);
        }
        return kept;
    }
    async coordinate(id, start) {
        if (this.isWiping && !(await this.waitForWipe()))
            throw new Error("Timer shard request timed out.");
        const shard = this.client.shard;
        if (!shard || shard.count === 1)
            await start(Infinity);
        else {
            // Keep the live callback on its original shard while the lowest shard serializes starts
            const deadline = Date.now() + this.requestTimeout;
            const request = { id, token: (0, node_crypto_1.randomUUID)(), origin: shard.ids[0], deadline };
            this.pendingStarts.set(request.token, () => {
                if (Date.now() >= deadline)
                    throw new Error("Timer shard request timed out.");
                return start(deadline);
            });
            try {
                await onLowestShard(shard, () => this.queueStart(request), async (lowest) => {
                    const ok = await withinDeadline(shard.broadcastEval(async (client, data) => {
                        await client.timers["coordinator"].queueStart(data);
                        return true;
                    }, { shard: lowest, context: request }), deadline);
                    if (!ok)
                        throw new Error("Could not coordinate the timer start.");
                });
            }
            finally {
                this.pendingStarts.delete(request.token);
            }
        }
    }
    async queueStart({ id, token, origin, deadline }) {
        const shard = this.client.shard;
        const start = async () => {
            await this.waitForWipe();
            if (Date.now() >= deadline)
                throw new Error("Timer shard request timed out.");
            if (shard.ids.includes(origin))
                return this.executePendingStart(token);
            const ok = await shard.broadcastEval(async (client, key) => {
                await client.timers["coordinator"].executePendingStart(key);
                return true;
            }, { shard: origin, context: token });
            if (!ok)
                throw new Error("Could not reach the scheduling shard.");
        };
        const previous = this.starts.get(id) ?? Promise.resolve();
        const execute = () => withinDeadline(start(), deadline);
        const next = previous.then(execute, execute);
        this.starts.set(id, next);
        try {
            await next;
        }
        finally {
            if (this.starts.get(id) === next)
                this.starts.delete(id);
        }
    }
    async executePendingStart(token) {
        const start = this.pendingStarts.get(token);
        if (!start)
            throw new Error("The pending timer start is no longer available.");
        this.pendingStarts.delete(token);
        await start();
    }
    async getTimerShard(kind, name, deadline = Date.now() + this.requestTimeout) {
        const shard = this.client.shard;
        // A broadcast to every shard fails while the manager is still spawning processes
        const lookup = async (id) => {
            if (shard.ids.includes(id)) {
                const claim = await this.local.getClaim(kind, name);
                return claim === undefined ? null : { id, claim, revision: this.local.getRevision() };
            }
            try {
                return await shard.broadcastEval(async (client, key) => {
                    const bot = client;
                    const local = bot.timers?.["coordinator"].local;
                    const claim = await local?.getClaim(key.kind, key.name);
                    if (claim === undefined)
                        return null;
                    return { id: bot.shard.ids[0], revision: local.getRevision(), claim };
                }, { shard: id, context: { kind, name, token: (0, node_crypto_1.randomUUID)() } });
            }
            catch (error) {
                if (!shardUnavailable(error))
                    throw error;
                return null;
            }
        };
        const hosts = await withinDeadline(Promise.all(Array.from({ length: shard.count }, (_, id) => lookup(id))), deadline);
        return hosts.find((host) => host != null);
    }
    async sendRequest(owner, request, deadline = Date.now() + this.requestTimeout) {
        const shard = this.client.shard;
        return withinDeadline(shard.broadcastEval((client, context) => {
            const bot = client;
            if (Date.now() >= context.deadline)
                return false;
            return bot.timers["coordinator"].receiveRequest(context.request, context.deadline);
        }, { shard: owner, context: { request, deadline, token: (0, node_crypto_1.randomUUID)() } }), deadline);
    }
    async receiveRequest(request, deadline) {
        // The first lookup can miss a handoff if the new owner was polled first
        if (request.claim === undefined && (await this.getTimerShard(request.kind, request.name, deadline)))
            return false;
        if (Date.now() >= deadline)
            return false;
        return this.local.handleRequest(request);
    }
    async routeRequest(request) {
        const { kind, name } = request;
        const shard = this.client.shard;
        if (!shard || shard.count === 1)
            return this.local.handleRequest(request);
        const claim = this.local.currentClaim(kind, name);
        if (claim !== undefined) {
            const result = await this.local.handleRequest({ ...request, claim });
            const done = typeof result === "boolean" ? result : result.cleared || result.forgotten;
            // An earlier write on this shard may have changed the claim while the request was queued
            if (done || this.local.currentClaim(kind, name) === claim)
                return result;
            return this.routeRequest(request);
        }
        try {
            const deadline = Date.now() + this.requestTimeout;
            const host = await this.getTimerShard(kind, name, deadline);
            if (host) {
                const routed = { ...request, claim: host.claim };
                if (shard.ids.includes(host.id))
                    return this.local.handleRequest(routed);
                return await this.sendRequest(host.id, routed, deadline);
            }
            const row = await withinDeadline(this.local.getStoredTimer(kind, name), deadline);
            if (!row)
                return false;
            const owner = row.guildID ? discord_js_1.ShardClientUtil.shardIdForGuildId(row.guildID, shard.count) : 0;
            if (shard.ids.includes(owner))
                return await this.receiveRequest(request, deadline);
            return await this.sendRequest(owner, request, deadline);
        }
        catch (error) {
            Logger_1.Logger.error(error);
            return false;
        }
    }
    async wipe() {
        const shard = this.client.shard;
        if (shard) {
            try {
                const deadline = Date.now() + this.requestTimeout;
                return await onLowestShard(shard, () => this.performWipe(), (lowest) => withinDeadline(shard.broadcastEval((client, data) => {
                    if (Date.now() >= data.deadline)
                        throw new Error("Timer shard request timed out.");
                    return client.timers["coordinator"].performWipe(data.deadline);
                }, { shard: lowest, context: { deadline, token: (0, node_crypto_1.randomUUID)() } }), 
                // Unresponsive shards can use up the first deadline before storage is cleared
                deadline + this.requestTimeout));
            }
            catch (error) {
                if (!shardUnavailable(error))
                    throw error;
                Logger_1.Logger.warn(`${error.message} Canceling timers from this shard.`);
            }
        }
        return this.performWipe();
    }
    /** Whether a wipe is running. Starts and controls wait only then because an extra wait changes their order. */
    get isWiping() {
        return this.wiping !== undefined;
    }
    /**
     * Waits for a running wipe. Its failure is reported to the caller that requested it.
     * @returns Whether the wipe finished in time.
     */
    async waitForWipe() {
        if (!this.wiping)
            return true;
        const finished = this.wiping.catch(() => undefined).then(() => true);
        return withinDeadline(finished, Date.now() + this.requestTimeout).catch(() => false);
    }
    async performWipe(deadline = Date.now() + this.requestTimeout) {
        if (this.wiping)
            return this.wiping;
        this.wiping = (async () => {
            const count = await this.cancelTimersOnAllShards(deadline);
            await this.local.wipeStorage();
            return count;
        })();
        try {
            return await this.wiping;
        }
        finally {
            this.wiping = undefined;
        }
    }
    async cancelTimersOnAllShards(deadline) {
        const shard = this.client.shard;
        if (!shard)
            return this.local.cancelLocalTimers();
        const cancel = async (id) => {
            if (shard.ids.includes(id))
                return 0;
            try {
                return ((await withinDeadline(shard.broadcastEval((client, data) => {
                    if (Date.now() >= data.deadline)
                        return 0;
                    return client.timers.cancelLocalTimers();
                }, { shard: id, context: { deadline, token: (0, node_crypto_1.randomUUID)() } }), deadline)) ?? 0);
            }
            catch (error) {
                Logger_1.Logger.error(error);
                Logger_1.Logger.warn(`Could not cancel timers on shard ${id}.`);
                return 0;
            }
        };
        const counts = await Promise.all([
            this.local.cancelLocalTimers(),
            ...Array.from({ length: shard.count }, (_, id) => cancel(id)),
        ]);
        return counts.reduce((total, count) => total + count, 0);
    }
}
exports.TimerCoordinator = TimerCoordinator;
function shardUnavailable(error) {
    return (error instanceof Error &&
        /^(Shards are still being spawned|Shard \d+ (could not be found|has no active process or worker))\.$/.test(error.message));
}
//# sourceMappingURL=TimerCoordinator.js.map