import { ArgType, type IExtendedCompiledFunctionField, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures/Timer"
import { cronError } from "../../functions/cron"
import { overridesOf } from "../../functions/overrides"
import { nameFits, scheduleTimer, schedulingError } from "../../functions/scheduleTimer"

export default new NativeFunction({
    name: "$setCron",
    version: "2.0.0",
    description: "Executes code on a cron expression",
    aliases: ["$addCron", "$cron"],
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
            name: "expression",
            description: "The cron expression to run it on, e.g. 0 9 * * 1-5",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "name",
            description: "The name for this cron",
            rest: false,
            required: true,
            type: ArgType.String,
            check: nameFits(TimerKind.cron),
        },
        {
            name: "timezone",
            description:
                "The timezone to read the expression in, e.g. Europe/London, leave empty to use the one from $setTimezone or UTC",
            rest: false,
            type: ArgType.String,
        },
        {
            name: "persist",
            description: "Whether this cron is re-armed on startup, overriding cronConfig",
            rest: false,
            type: ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description:
                "The maximum delay in milliseconds before startup skips all missed occurrences, leave empty to use cronConfig",
            rest: false,
            type: ArgType.Time,
            check: (ms: number) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "The maximum number of missed occurrences to replay on startup, leave empty to use cronConfig",
            rest: false,
            type: ArgType.Number,
            check: (limit: number) => limit >= 0,
        },
        {
            name: "data",
            description: "The data to store with this cron, available through $timerData[data]",
            rest: false,
            type: ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields![0] as IExtendedCompiledFunctionField

        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6, 7)
        if (!this["isValidReturnType"](rt)) return rt
        const [expression, name, timezone, persist, maxOverdue, restoredTicksLimit, data] = args

        const invalid = schedulingError(this, ctx, code)
        if (invalid) return invalid

        const zone = timezone || ctx.timezone

        const invalidCron = cronError(expression, zone)
        if (invalidCron) return this.customError(`"${expression}" is not a cron expression: ${invalidCron}`)

        await scheduleTimer(ctx, this, code, {
            name,
            kind: TimerKind.cron,
            cron: expression,
            timezone: zone,
            config: overridesOf({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
        })

        return this.success()
    },
})
