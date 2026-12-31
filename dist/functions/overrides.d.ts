import type { IStoredOverrides, ITimerOverrides } from "../types";
type OverrideArgs = {
    [K in keyof ITimerOverrides]: ITimerOverrides[K] | null | "";
};
/** Collects explicitly supplied timer options. Returns null if there are none. */
export declare function overridesOf(passed: OverrideArgs): IStoredOverrides | null;
/** Decodes overrides stored by {@link overridesOf}. */
export declare function readOverrides(stored: IStoredOverrides): ITimerOverrides;
export {};
//# sourceMappingURL=overrides.d.ts.map