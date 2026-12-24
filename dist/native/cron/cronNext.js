"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const cron_1 = require("../../functions/cron");
exports.default = new forgescript_1.NativeFunction({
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
            type: forgescript_1.ArgType.String,
        },
        {
            name: "count",
            description: "The number of runs to return (whole numbers from 1 to 50), defaults to 1",
            rest: false,
            type: forgescript_1.ArgType.Number,
            // Limit synchronous parsing to avoid blocking the event loop
            check: (count) => Number.isInteger(count) && count >= 1 && count <= 50,
        },
        {
            name: "timezone",
            description: "The timezone to read the expression in, e.g. Europe/London, leave empty to use the one from $setTimezone or UTC",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "separator",
            description: "The separator between run times, defaults to a comma and a space",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.String,
    execute(ctx, [expression, count, timezone, separator]) {
        const zone = timezone || ctx.timezone;
        const invalid = (0, cron_1.cronError)(expression, zone);
        if (invalid)
            return this.customError(`"${expression}" is not a cron expression: ${invalid}`);
        try {
            return this.success((0, cron_1.nextRuns)(expression, Date.now(), count || 1, zone).join(separator || ", "));
        }
        catch (err) {
            // The parser may reach its search limit before finding all occurrences
            return this.customError(`Cannot list ${count} runs of "${expression}": ${err.message}`);
        }
    },
});
//# sourceMappingURL=cronNext.js.map