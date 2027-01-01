import { Timer, TimerKind } from "../Timer";
import { IDeleteResult, ITimerStore } from "./ITimerStore";
/** QuorielDB record type for timers. */
export declare const QUORIEL_TYPE = "timers";
/** Stores timers under a dedicated record type in QuorielDB's LMDB database. */
export declare class QuorielDBStore implements ITimerStore {
    private db;
    private handle;
    init(): Promise<void>;
    destroy(): Promise<void>;
    upgrade(): Promise<void>;
    get(kind: TimerKind, name: string): Promise<Timer | null>;
    getAll(): Promise<Timer[]>;
    getAllOf(kind: TimerKind): Promise<Timer[]>;
    count(kind?: TimerKind): Promise<number>;
    set(timer: Timer, insertOnly?: boolean): Promise<void>;
    saveDeadline({ id, timestamp, fireAt }: Timer): Promise<boolean>;
    delete(kind: TimerKind, name: string, expected?: Timer | number): Promise<IDeleteResult>;
    restoreIfUnchanged(expected: Timer, previous: Timer): Promise<boolean>;
    flush(): Promise<void>;
    private copyStore;
    hasCopy(id: string, pending?: boolean): Promise<boolean>;
    beginCopy(id: string): Promise<void>;
    recordCopy(id: string): Promise<void>;
    forgetCopy(id: string): Promise<void>;
    wipe(): Promise<void>;
}
//# sourceMappingURL=QuorielDBStore.d.ts.map