"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const Timer_1 = require("../../structures/Timer");
const longTimers_1 = require("../../functions/longTimers");
const overrides_1 = require("../../functions/overrides");
const scheduleTimer_1 = require("../../functions/scheduleTimer");
exports.default = new forgescript_1.NativeFunction({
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
            description: "The name for this timeout",
            rest: false,
            type: forgescript_1.ArgType.String,
            check: (0, scheduleTimer_1.nameFits)(Timer_1.TimerKind.timeout),
        },
        {
            name: "persist",
            description: "Whether this timeout is re-armed on startup, overriding timeoutConfig",
            rest: false,
            type: forgescript_1.ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "The maximum delay in milliseconds before startup discards this timeout, leave empty to use timeoutConfig",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "data",
            description: "The data to store with this timeout, available through $timerData[data]",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields[0];
        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5);
        if (!this["isValidReturnType"](rt))
            return rt;
        const [time, name, persist, maxOverdue, data] = args;
        const invalid = (0, scheduleTimer_1.schedulingError)(this, ctx, code);
        if (invalid)
            return invalid;
        const duration = (0, longTimers_1.normalizeDelay)(time ?? 0);
        await (0, scheduleTimer_1.scheduleTimer)(ctx, this, code, {
            name: name || "",
            kind: Timer_1.TimerKind.timeout,
            duration,
            config: (0, overrides_1.overridesOf)({ persist, maxOverdue }),
            data: data || null,
        });
        return this.success();
    },
});
//# sourceMappingURL=setTimeout.js.map