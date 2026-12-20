import { ArgType, IExtendedCompiledFunctionField, NativeFunction } from "@tryforge/forgescript"
import { ForgeTimers, Timer, TimerKind } from "../.."
import { snapshotRunner, snapshotVars } from "../../structures"
import { setLongTimeout } from "../../functions/schedule"
import { overridesOf } from "../../functions/overrides"
import { nameFits, originOf, schedulingError } from "../../functions/scheduling"

export default new NativeFunction({
    name: "$setTimeout",
    version: "1.0.0",
    description: "Executes code after given duration",
    unwrap: false,
    brackets: true,
    args: [
        {
            name: "code",
            description: "The code to execute",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "time",
            description: "How long to wait for before running this code",
            rest: false,
            type: ArgType.Time,
            check: Number.isFinite,
        },
        {
            name: "name",
            description: "The name for this timeout",
            rest: false,
            type: ArgType.String,
            check: nameFits(TimerKind.timeout),
        },
        {
            name: "persist",
            description: "Whether this timeout is re-armed on startup, overriding timeoutConfig",
            rest: false,
            type: ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "How late this timeout may be on startup before it is discarded, overriding timeoutConfig",
            rest: false,
            type: ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "data",
            description: "Anything to keep with this timeout, read back with $timerData[data]",
            rest: false,
            type: ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields![0] as IExtendedCompiledFunctionField

        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5)
        if (!this["isValidReturnType"](rt)) return rt
        const [time, name, persist, maxOverdue, data] = args

        const invalid = schedulingError(this, ctx, code)
        if (invalid) return invalid

        const duration = time || 0
        const { runtime, run, carries } = snapshotRunner(ctx, (tick) =>
            this["resolveCode"](tick, tick.watch(code)).catch(ctx.noop)
        )

        const timer = new Timer({
            ...originOf(ctx),
            name: name || "",
            kind: TimerKind.timeout,
            code: code.rawValue!,
            duration,
            config: overridesOf({ persist, maxOverdue }),
            data: data || null,
            // only a record needs them, and it warns about the ones it cannot keep
            vars: name ? snapshotVars(runtime, this.fn.name) : undefined,
        })

        // an unnamed one has no record for its code to read, only the data it was given
        if (name || data) carries(timer)

        if (!name) {
            setLongTimeout(duration, run)
            return this.success()
        }

        await ForgeTimers.of(ctx.client).timersManager.start(timer, run)

        return this.success()
    },
})
