"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.snapshotRunner = snapshotRunner;
const Context_1 = require("../structures/Context");
const copyVars_1 = require("../utils/copyVars");
/**
 * Creates a runner that copies the captured variables for each tick.
 * @param ctx Context the timer was scheduled from.
 * @param resolve Executes the tick in its context. Use `trackErrors` to capture execution errors.
 * @returns The captured runtime, the runner and a `carries` callback that associates the timer with the runner.
 * The runner returns the error that stopped execution, if any.
 */
function snapshotRunner(ctx, resolve) {
    const runtime = { ...ctx.cloneRuntime(), args: ctx.args.slice() };
    const vars = {
        keywords: (0, copyVars_1.copyVars)(runtime.keywords),
        environment: (0, copyVars_1.copyVars)(runtime.environment),
        localFunctions: (0, copyVars_1.copyVars)(runtime.localFunctions),
    };
    const carried = {};
    const run = async () => {
        const tick = new Context_1.TimerContext({
            ...runtime,
            container: undefined,
            keywords: (0, copyVars_1.copyVars)(vars.keywords),
            environment: (0, copyVars_1.copyVars)(vars.environment),
            localFunctions: (0, copyVars_1.copyVars)(vars.localFunctions),
            args: runtime.args.slice(),
            timer: carried.timer,
        });
        const result = await resolve(tick);
        return result && typeof result === "object" && "success" in result && result.success
            ? undefined
            : tick.executionError;
    };
    return { runtime, run, carries: (timer) => void (carried.timer = timer) };
}
//# sourceMappingURL=snapshotRunner.js.map