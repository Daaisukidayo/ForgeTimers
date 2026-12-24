import type { ForgeClient } from "@tryforge/forgescript";
import type { IStopResult } from "../../managers/TimersManager";
import type { ITimerFilter } from "../../properties/timer";
import { Timer, type TimerKind } from "../Timer";
export declare function withinDeadline<T>(request: Promise<T>, deadline: number): Promise<T>;
/**
 * Runs a request on the lowest shard of this manager. A partial `shardList` can leave out shard 0.
 * @param shard Shard client of this process.
 * @param local Handles the request if this process hosts the lowest shard.
 * @param remote Sends the request to the specified shard.
 */
export declare function onLowestShard<T>(shard: NonNullable<ForgeClient["shard"]>, local: () => Promise<T>, remote: (id: number) => Promise<T>): Promise<T>;
interface Transfer {
    origin: number;
    token: string;
}
export type Control = {
    kind: TimerKind;
    name: string;
    claim?: string;
    /** Creation time of the timer that the request is meant for. */
    created?: number;
} & ({
    action: "stop";
    filters?: ITimerFilter[];
} | {
    action: "replace";
    serialized: string;
    revision: number;
    claim: string;
    deadline: number;
    transfer?: Transfer;
} | {
    action: "execute" | "running" | "pause" | "resume";
} | {
    action: "reschedule";
    duration: number;
} | {
    action: "extend";
    delta: number;
} | {
    action: "cron";
    expression: string;
    timezone?: string | null;
});
interface LocalTimers {
    getRevision(): number;
    getClaim(kind: TimerKind, name: string): Promise<string | undefined>;
    currentClaim(kind: TimerKind, name: string): string | undefined;
    createdAt(kind: TimerKind, name: string): number | undefined;
    getStoredTimer(kind: TimerKind, name: string): Promise<Timer | null | void>;
    handleRequest(request: Control): Promise<IStopResult | boolean>;
    cancelLocalTimers(): Promise<number>;
    wipeStorage(): Promise<void>;
}
/** Routes timer requests between shards. Only serializable data crosses process boundaries. */
export declare class TimerCoordinator {
    private readonly client;
    private readonly local;
    private readonly pendingStarts;
    private readonly transfers;
    private readonly confirmations;
    private readonly starts;
    private wiping?;
    private requestTimeout;
    constructor(client: ForgeClient, local: LocalTimers);
    /** Serialize starts by ID on the lowest shard while keeping callbacks on the originating shard. */
    coordinateStart(timer: Timer, transfer: boolean, isCurrent: () => boolean, startLocal: (deadline: number, saved: boolean) => Promise<void>): Promise<void>;
    private hostsGuild;
    activateTransfer({ origin, token }: Transfer, deadline: number): Promise<boolean>;
    coordinateRestore(timer: Timer, restore: (row: Timer) => Promise<boolean | undefined>): Promise<boolean | undefined>;
    /** Takes a turn among the starts of a timer to use its stored record. */
    private coordinateStored;
    private coordinate;
    private queueStart;
    private executePendingStart;
    private getTimerShard;
    private sendRequest;
    private receiveRequest;
    routeRequest(request: Control): Promise<IStopResult | boolean>;
    wipe(): Promise<number>;
    /** Whether a wipe is running. Starts and controls wait only then because an extra wait changes their order. */
    get isWiping(): boolean;
    /**
     * Waits for a running wipe. Its failure is reported to the caller that requested it.
     * @returns Whether the wipe finished in time.
     */
    waitForWipe(): Promise<boolean>;
    private performWipe;
    private cancelTimersOnAllShards;
}
/** Checks for an expired request. An error from another shard keeps only its message. */
export declare function requestTimedOut(error: unknown): error is Error;
export {};
//# sourceMappingURL=TimerCoordinator.d.ts.map