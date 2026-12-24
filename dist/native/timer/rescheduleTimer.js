"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const longTimers_1 = require("../../functions/longTimers");
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
const cron_1 = require("../../functions/cron");
exports.default = new forgescript_1.NativeFunction({
    name: "$rescheduleTimer",
    version: "2.0.0",
    description: "Changes a stored timer's schedule, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to reschedule",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.Enum,
            enum: structures_1.TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to move",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "schedule",
            description: "The new timeout delay, interval duration or cron expression",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "timezone",
            description: "The timezone for the cron expression, leave empty to keep the current timezone",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [kind, name, schedule, timezone]) {
        const manager = ctx.client.timers;
        if (kind === structures_1.TimerKind.cron) {
            const invalid = (0, cron_1.cronError)(schedule, timezone || null);
            if (invalid)
                return this.customError(`"${schedule}" is not a cron expression: ${invalid}`);
            return this.success(await manager.rescheduleCron(name, schedule, timezone || null));
        }
        const duration = (0, longTimers_1.normalizeDelay)(this["resolveTime"](ctx, this.fn.data.args[2], schedule, []));
        if (!schedule.trim() || duration === undefined) {
            return this.error(forgescript_1.ErrorType.InvalidArgType, schedule, "schedule", forgescript_1.ArgType[forgescript_1.ArgType.Time]);
        }
        return this.success(await manager.reschedule(kind, name, duration));
    },
});
//# sourceMappingURL=rescheduleTimer.js.map