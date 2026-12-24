import { ArgType, type IExtendedCompiledFunctionField, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures/Timer"
import { normalizeDelay } from "../../functions/longTimers"
import { overridesOf } from "../../functions/overrides"
import { nameFits, scheduleTimer, schedulingError } from "../../functions/scheduleTimer"

export default new NativeFunction({
    name: "$setTimeout",
    version: "1.0.0",
    description: "Executes code after the given delay",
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
            description:
                "The maximum delay in milliseconds before startup discards this timeout, leave empty to use timeoutConfig",
            rest: false,
            type: ArgType.Time,
            check: (ms: number) => ms >= 0,
        },
        {
            name: "data",
            description: "The data to store with this timeout, available through $timerData[data]",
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

        const duration = normalizeDelay(time ?? 0)!
        await scheduleTimer(ctx, this, code, {
            name: name || "",
            kind: TimerKind.timeout,
            duration,
            config: overridesOf({ persist, maxOverdue }),
            data: data || null,
        })

        return this.success()
    },
})
