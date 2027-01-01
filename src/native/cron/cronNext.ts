import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { cronError, nextRuns } from "../../functions/cron"

export default new NativeFunction({
    name: "$cronNext",
    version: "2.1.0",
    description: "Returns the next run times for a cron expression in Unix milliseconds",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "expression",
            description: "The cron expression to read, e.g. 0 9 * * 1-5",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "count",
            description: "The number of runs to return (whole numbers from 1 to 50), defaults to 1",
            rest: false,
            type: ArgType.Number,
            // Limit synchronous parsing to avoid blocking the event loop
            check: (count: number) => Number.isInteger(count) && count >= 1 && count <= 50,
        },
        {
            name: "timezone",
            description:
                "The timezone to read the expression in, e.g. Europe/London, leave empty to use the one from $setTimezone or UTC",
            rest: false,
            type: ArgType.String,
        },
        {
            name: "separator",
            description: "The separator between run times, defaults to a comma and a space",
            rest: false,
            type: ArgType.String,
        },
    ],
    output: ArgType.String,
    execute(ctx, [expression, count, timezone, separator]) {
        const zone = timezone || ctx.timezone

        const invalid = cronError(expression, zone)
        if (invalid) return this.customError(`"${expression}" is not a cron expression: ${invalid}`)

        try {
            return this.success(nextRuns(expression, Date.now(), count || 1, zone).join(separator || ", "))
        } catch (err) {
            // The parser may reach its search limit before finding all occurrences
            return this.customError(`Cannot list ${count} runs of "${expression}": ${(err as Error).message}`)
        }
    },
})
