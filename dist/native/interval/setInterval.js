"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const Timer_1 = require("../../structures/Timer");
const longTimers_1 = require("../../functions/longTimers");
const overrides_1 = require("../../functions/overrides");
const scheduleTimer_1 = require("../../functions/scheduleTimer");
exports.default = new forgescript_1.NativeFunction({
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
            type: forgescript_1.ArgType.String,
        },
        {
            name: "time",
            description: "How long to wait for before running this code",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => (0, longTimers_1.normalizeDelay)(ms) !== undefined,
        },
        {
            name: "name",
            description: "The name for this interval",
            rest: false,
            type: forgescript_1.ArgType.String,
            check: (0, scheduleTimer_1.nameFits)(Timer_1.TimerKind.interval),
        },
        {
            name: "persist",
            description: "Whether this interval is re-armed on startup, overriding intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "The maximum delay in milliseconds before startup skips all missed ticks, leave empty to use intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "The maximum number of missed ticks to replay on startup, leave empty to use intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Number,
            check: (limit) => limit >= 0,
        },
        {
            name: "data",
            description: "The data to store with this interval, available through $timerData[data]",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields[0];
        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6);
        if (!this["isValidReturnType"](rt))
            return rt;
        const [time, name, persist, maxOverdue, restoredTicksLimit, data] = args;
        const invalid = (0, scheduleTimer_1.schedulingError)(this, ctx, code);
        if (invalid)
            return invalid;
        const duration = (0, longTimers_1.normalizeDelay)(time ?? 0);
        await (0, scheduleTimer_1.scheduleTimer)(ctx, this, code, {
            name: name || "",
            kind: Timer_1.TimerKind.interval,
            duration,
            config: (0, overrides_1.overridesOf)({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
        });
        return this.success();
    },
});
//# sourceMappingURL=setInterval.js.map