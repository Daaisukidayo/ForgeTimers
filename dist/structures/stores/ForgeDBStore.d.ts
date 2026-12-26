import { DataBaseManager } from "@tryforge/forge.db";
import { EntitySchema } from "typeorm";
import { ITimer, MongoTimer, Timer, TimerKind } from "../Timer";
import type { IDeleteResult } from "./ITimerStore";
import type { IForgeDBStore } from "./IForgeDBStore";
export declare const TimerSchema: EntitySchema<ITimer>;
export declare const MongoTimerSchema: EntitySchema<MongoTimer>;
export type AnyTimer = EntitySchema<ITimer> | EntitySchema<MongoTimer>;
/** Stores timers in the SQLite, PostgreSQL, MySQL or MongoDB database configured for ForgeDB. */
export declare class ForgeDBStore extends DataBaseManager implements IForgeDBStore {
    database: string;
    entityManager: {
        sqlite: (EntitySchema<ITimer> | EntitySchema<{
            id: string;
            pending: boolean;
        }>)[];
        mongodb: (EntitySchema<MongoTimer> | EntitySchema<{
            id: string;
            pending: boolean;
        }>)[];
        mysql: (EntitySchema<ITimer> | EntitySchema<{
            id: string;
            pending: boolean;
        }>)[];
        postgres: (EntitySchema<ITimer> | EntitySchema<{
            id: string;
            pending: boolean;
        }>)[];
    };
    private readonly connecting;
    private source;
    private entity;
    constructor();
    init(): Promise<void>;
    private enableWAL;
    upgrade(): Promise<void>;
    destroy(): Promise<void>;
    private get timerRepository();
    private mongoRows;
    private static fromMongo;
    get(kind: TimerKind, name: string): Promise<Timer | null>;
    getAll(): Promise<Timer[]>;
    getAllOf(kind: TimerKind): Promise<Timer[]>;
    count(kind?: TimerKind): Promise<number>;
    set(timer: Timer, insertOnly?: boolean): Promise<void>;
    saveDeadline({ id, timestamp, fireAt }: Timer): Promise<boolean>;
    delete(kind: TimerKind, name: string, expected?: Timer | number): Promise<IDeleteResult>;
    restoreIfUnchanged(expected: Timer, previous: Timer): Promise<boolean>;
    private changeIfUnchanged;
    flush(): Promise<void>;
    hasCopy(id: string, pending?: boolean): Promise<boolean>;
    beginCopy(id: string): Promise<void>;
    recordCopy(id: string): Promise<void>;
    forgetCopy(id: string): Promise<void>;
    wipe(): Promise<void>;
}
//# sourceMappingURL=ForgeDBStore.d.ts.map