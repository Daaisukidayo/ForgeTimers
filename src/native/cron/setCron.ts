import { ArgType, IExtendedCompiledFunctionField, NativeFunction } from "@tryforge/forgescript"
import { ForgeTimers, Timer, TimerKind } from "../.."
import { snapshotRunner, snapshotVars } from "../../structures"
import { cronError } from "../../functions/cron"
import { overridesOf } from "../../functions/overrides"
import { nameFits, originOf, schedulingError } from "../../functions/scheduling"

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
            description: "The cron expression to run it on, such as 0 9 * * 1-5",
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
            description: "The zone to read the expression in, such as Europe/London",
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
            description: "How stale a missed occurrence may be on startup before it is skipped",
            rest: false,
            type: ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "How many occurrences missed while down to replay on startup, overriding cronConfig",
            rest: false,
            type: ArgType.Number,
            check: (limit) => limit >= 0,
        },
        {
            name: "data",
            description: "Anything to keep with this cron, read back with $timerData[data]",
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

        const { runtime, run, carries } = snapshotRunner(ctx, (tick) =>
            this["resolveCode"](tick, tick.watch(code)).catch(ctx.noop)
        )

        const timer = new Timer({
            ...originOf(ctx),
            name,
            kind: TimerKind.cron,
            code: code.rawValue!,
            cron: expression,
            timezone: zone,
            config: overridesOf({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
            vars: snapshotVars(runtime, this.fn.name),
        })

        carries(timer)
        await ForgeTimers.of(ctx.client).timersManager.start(timer, run)

        return this.success()
    },
})
