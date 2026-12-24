import type { ITimer } from "../Timer";
import type { ITimerStore } from "./ITimerStore";
/** Column metadata shared by the SQL and MongoDB timer schemas. */
export interface TimerColumn {
    type: string | Function;
    name?: string;
    nullable?: boolean;
    primary?: boolean;
    objectId?: boolean;
}
/** Public schema metadata stays available even when TypeORM is not installed. */
export interface AnyTimer {
    readonly "@instanceof": symbol;
    readonly options: {
        name: string;
        tableName?: string;
        target?: Function;
        columns: Partial<Record<keyof ITimer | "mongoId" | "hostID", TimerColumn>>;
    };
}
/** ForgeDB adapter contract for consumers with or without TypeORM installed. */
export interface IForgeDBStore extends ITimerStore {
    database: string;
    type?: "sqlite" | "mysql" | "postgres" | "mongodb" | "better-sqlite3";
    entityManager: Record<"sqlite" | "mysql" | "postgres" | "mongodb", AnyTimer[]>;
}
//# sourceMappingURL=IForgeDBStore.d.ts.map