import { ArgType, type IExtendedCompiledFunctionField, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures/Timer"
import { normalizeDelay } from "../../functions/longTimers"
import { overridesOf } from "../../functions/overrides"
import { nameFits, scheduleTimer, schedulingError } from "../../functions/scheduleTimer"

export default new NativeFunction({
    name: "$setInterval",
    version: "1.0.0",
    description: "Executes code at the given interval until canceled",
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
            check: (ms: number) => normalizeDelay(ms) !== undefined,
        },
        {
            name: "name",
            description: "The name for this interval",
            rest: false,
            type: ArgType.String,
            check: nameFits(TimerKind.interval),
        },
        {
            name: "persist",
            description: "Whether this interval is re-armed on startup, overriding intervalConfig",
            rest: false,
            type: ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description:
                "The maximum delay in milliseconds before startup skips all missed ticks, leave empty to use intervalConfig",
            rest: false,
            type: ArgType.Time,
            check: (ms: number) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "The maximum number of missed ticks to replay on startup, leave empty to use intervalConfig",
            rest: false,
            type: ArgType.Number,
            check: (limit: number) => limit >= 0,
        },
        {
            name: "data",
            description: "The data to store with this interval, available through $timerData[data]",
            rest: false,
            type: ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields![0] as IExtendedCompiledFunctionField

        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6)
        if (!this["isValidReturnType"](rt)) return rt
        const [time, name, persist, maxOverdue, restoredTicksLimit, data] = args

        const invalid = schedulingError(this, ctx, code)
        if (invalid) return invalid

        const duration = normalizeDelay(time ?? 0)!
        await scheduleTimer(ctx, this, code, {
            name: name || "",
            kind: TimerKind.interval,
            duration,
            config: overridesOf({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
        })

        return this.success()
    },
})
