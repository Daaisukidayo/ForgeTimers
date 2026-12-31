import { ILocalFunctionData } from "@tryforge/forgescript";
export interface IPersistedLocalFunction {
    code: string;
    args: string[];
}
/** Interaction that scheduled the timer. Discord accepts replies with its token for 15 minutes. */
export interface IPersistedInteraction {
    id: string;
    token: string;
}
export interface IPersistedVars {
    keywords?: Record<string, unknown>;
    environment?: Record<string, unknown>;
    localFunctions?: Record<string, IPersistedLocalFunction>;
    interaction?: IPersistedInteraction;
}
/**
 * Version 0 used plain JSON. Version 1 tags dates, maps, sets, regular expressions and big integers
 * and skips individual unsupported values.
 */
export declare const VARS_SCHEMA_VERSION = 1;
/**
 * Serializes timer variables for restoration after a restart.
 * Preserves JSON values, dates, maps, sets, regular expressions and big integers.
 * Logs and skips unsupported values, including functions, custom class instances and Discord objects.
 * @param runtime Variables to serialize.
 * @param label Prefix for log messages, such as the name of the scheduling function.
 */
export declare function snapshotVars(runtime: {
    keywords?: Record<string, unknown>;
    environment?: Record<string, unknown>;
    localFunctions?: Record<string, ILocalFunctionData>;
}, label: string): IPersistedVars;
/**
 * Reads back a record written by {@link snapshotVars}.
 * @param source Stored record.
 * @param version Schema it was written under.
 */
export declare function restoreVars(source: Record<string, unknown> | undefined, version: number): Record<string, unknown>;
/**
 * Restores `localFunctions` by recompiling the stored code and skipping functions that fail to compile.
 * @param stored Local functions as stored.
 * @param path Command path to compile against.
 * @param label Timer identifier for log messages.
 */
export declare function rehydrateLocalFunctions(stored: Record<string, IPersistedLocalFunction> | undefined, path: string | null | undefined, label: string): Record<string, ILocalFunctionData>;
//# sourceMappingURL=PersistedVars.d.ts.map