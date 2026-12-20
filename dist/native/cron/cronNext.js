"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const cron_1 = require("../../functions/cron");
exports.default = new forgescript_1.NativeFunction({
    name: "$cronNext",
    version: "2.0.0",
    description: "Returns the next times a cron expression comes round, in unix ms",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "expression",
            description: "The cron expression to read, such as 0 9 * * 1-5",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "count",
            description: "How many to return, 1 by default and 50 at most",
            rest: false,
            type: forgescript_1.ArgType.Number,
            // listed in one go, and a rare expression takes over 20ms an occurrence with the bot held up
            check: (count) => count >= 1 && count <= 50,
        },
        {
            name: "timezone",
            description: "The zone to read the expression in, such as Europe/London",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "separator",
            description: "What to put between them, a comma and a space by default",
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
            // the parser gives up on a later occurrence too many years away
            return this.customError(`Cannot list ${count} runs of "${expression}": ${err.message}`);
        }
    },
});
//# sourceMappingURL=cronNext.js.map