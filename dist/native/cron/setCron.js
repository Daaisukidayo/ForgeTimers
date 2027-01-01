"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const Timer_1 = require("../../structures/Timer");
const cron_1 = require("../../functions/cron");
const overrides_1 = require("../../functions/overrides");
const scheduleTimer_1 = require("../../functions/scheduleTimer");
exports.default = new forgescript_1.NativeFunction({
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
            type: forgescript_1.ArgType.String,
        },
        {
            name: "expression",
            description: "The cron expression to run it on, e.g. 0 9 * * 1-5",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "name",
            description: "The name for this cron",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
            check: (0, scheduleTimer_1.nameFits)(Timer_1.TimerKind.cron),
        },
        {
            name: "timezone",
            description: "The timezone to read the expression in, e.g. Europe/London, leave empty to use the one from $setTimezone or UTC",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "persist",
            description: "Whether this cron is re-armed on startup, overriding cronConfig",
            rest: false,
            type: forgescript_1.ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "The maximum delay in milliseconds before startup skips all missed occurrences, leave empty to use cronConfig",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "The maximum number of missed occurrences to replay on startup, leave empty to use cronConfig",
            rest: false,
            type: forgescript_1.ArgType.Number,
            check: (limit) => limit >= 0,
        },
        {
            name: "data",
            description: "The data to store with this cron, available through $timerData[data]",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields[0];
        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6, 7);
        if (!this["isValidReturnType"](rt))
            return rt;
        const [expression, name, timezone, persist, maxOverdue, restoredTicksLimit, data] = args;
        const invalid = (0, scheduleTimer_1.schedulingError)(this, ctx, code);
        if (invalid)
            return invalid;
        const zone = timezone || ctx.timezone;
        const invalidCron = (0, cron_1.cronError)(expression, zone);
        if (invalidCron)
            return this.customError(`"${expression}" is not a cron expression: ${invalidCron}`);
        await (0, scheduleTimer_1.scheduleTimer)(ctx, this, code, {
            name,
            kind: Timer_1.TimerKind.cron,
            cron: expression,
            timezone: zone,
            config: (0, overrides_1.overridesOf)({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
        });
        return this.success();
    },
});
//# sourceMappingURL=setCron.js.map