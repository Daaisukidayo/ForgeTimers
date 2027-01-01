import type { Context as BaseContext } from "@tryforge/forgescript";
import { TimerContext } from "../structures/Context";
import type { Timer } from "../structures/Timer";
/**
 * Creates a runner that copies the captured variables for each tick.
 * @param ctx Context the timer was scheduled from.
 * @param resolve Executes the tick in its context. Use `trackErrors` to capture execution errors.
 * @returns The captured runtime, the runner and a `carries` callback that associates the timer with the runner.
 * The runner returns the error that stopped execution, if any.
 */
export declare function snapshotRunner(ctx: BaseContext, resolve: (tick: TimerContext) => Promise<unknown>): {
    runtime: {
        args: string[];
        client: import("@tryforge/forgescript").ForgeClient;
        data: import("@tryforge/forgescript").IExtendedCompilationResult;
        allowTopLevelReturn?: boolean;
        obj: import("@tryforge/forgescript").Sendable;
        command: import("@tryforge/forgescript").BaseCommand<unknown> | null;
        doNotSend?: boolean;
        disableConsoleErrors?: boolean;
        extras?: unknown;
        redirectErrorsToConsole?: boolean;
        states?: import("@tryforge/forgescript").States;
        keywords?: Record<string, unknown>;
        environment?: Record<string, unknown>;
        localFunctions?: Record<string, import("@tryforge/forgescript").ILocalFunctionData>;
        container?: import("@tryforge/forgescript").Container;
    };
    run: () => Promise<string | undefined>;
    carries: (timer: Timer) => undefined;
};
//# sourceMappingURL=snapshotRunner.d.ts.map