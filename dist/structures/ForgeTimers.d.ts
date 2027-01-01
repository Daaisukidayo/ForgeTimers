import { type ForgeClient, ForgeExtension } from "@tryforge/forgescript";
import { EventEmitter } from "node:events";
import { TimerCommandManager, TimersManager } from "../managers";
import { TimerKind } from "./Timer";
import { type IForgeTimersOptions, type ITimerEvents, type ITimerOverrides } from "../types";
export declare class ForgeTimers extends ForgeExtension {
    readonly options: IForgeTimersOptions;
    name: string;
    description: string;
    version: string;
    timersManager: TimersManager;
    commands: TimerCommandManager;
    readonly emitter: EventEmitter<ITimerEvents>;
    /**
     * Resolves to true when storage is ready for writes and startup restoration.
     * A missing migration source skips migration. A failed connection or transfer resolves to false.
     */
    ready: Promise<boolean>;
    constructor(options?: IForgeTimersOptions);
    /**
     * Returns the client's ForgeTimers extension. Throws if the extension is missing.
     * @param client Client to inspect.
     */
    static of(client: ForgeClient): ForgeTimers;
    /**
     * Returns the configuration for a timer kind or an empty object if none was provided.
     */
    configOf(kind: TimerKind): ITimerOverrides;
    init(client: ForgeClient): void;
    private waitForMigration;
    private connectDatabase;
}
declare module "@tryforge/forgescript" {
    interface ForgeClient {
        timers: TimersManager;
        crons: Map<string, NodeJS.Timeout>;
    }
}
//# sourceMappingURL=ForgeTimers.d.ts.map