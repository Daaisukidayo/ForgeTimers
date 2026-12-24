import type { IStoredOverrides, ITimerOverrides } from "../types";
type OverrideArgs = {
    [K in keyof ITimerOverrides]: ITimerOverrides[K] | null | "";
};
/**
 * Collects explicitly supplied timer options.
 * @param passed Arguments that can override timer options.
 * @returns Overrides to store or null if none were supplied.
 */
export declare function overridesOf(passed: OverrideArgs): IStoredOverrides | null;
/**
 * Decodes overrides stored by {@link overridesOf}.
 * @param stored Overrides as stored.
 */
export declare function readOverrides(stored: IStoredOverrides): ITimerOverrides;
export {};
//# sourceMappingURL=overrides.d.ts.map