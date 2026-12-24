import type { Context as BaseContext } from "@tryforge/forgescript"
import { TimerContext } from "../structures/Context"
import type { Timer } from "../structures/Timer"
import { copyVars } from "../utils/copyVars"

/**
 * Creates a runner that copies the captured variables for each tick.
 * @param ctx Context the timer was scheduled from.
 * @param resolve Executes the tick in its context. Use `trackErrors` to capture execution errors.
 * @returns The captured runtime, the runner and a `carries` callback that associates the timer with the runner.
 * The runner returns the error that stopped execution, if any.
 */
export function snapshotRunner(ctx: BaseContext, resolve: (tick: TimerContext) => Promise<unknown>) {
    const runtime = { ...ctx.cloneRuntime(), args: ctx.args.slice() }

    const vars = {
        keywords: copyVars(runtime.keywords),
        environment: copyVars(runtime.environment),
        localFunctions: copyVars(runtime.localFunctions),
    }

    const carried: { timer?: Timer } = {}

    const run = async () => {
        const tick = new TimerContext({
            ...runtime,
            container: undefined,
            keywords: copyVars(vars.keywords),
            environment: copyVars(vars.environment),
            localFunctions: copyVars(vars.localFunctions),
            args: runtime.args.slice(),
            timer: carried.timer,
        })

        const result = await resolve(tick)

        return result && typeof result === "object" && "success" in result && result.success
            ? undefined
            : tick.executionError
    }

    return { runtime, run, carries: (timer: Timer) => void (carried.timer = timer) }
}
