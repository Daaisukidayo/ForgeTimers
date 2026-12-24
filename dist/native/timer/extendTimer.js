"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const longTimers_1 = require("../../functions/longTimers");
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$extendTimer",
    version: "2.1.0",
    description: "Moves a stored timer's next run earlier or later, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to move",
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
            name: "time",
            description: "The time to shift the next run (negative only for timeouts and intervals)",
            rest: false,
            required: true,
            // Signed delays require plain milliseconds because the Time argument rejects -10m
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [kind, name, time]) {
        const closer = /^-\d/.test(time);
        const length = (0, longTimers_1.normalizeDelay)(this["resolveTime"](ctx, this.fn.data.args[2], closer ? time.slice(1) : time, []));
        // Blank input becomes zero and infinite delays cannot be stored
        if (!time.trim() || length === undefined) {
            return this.error(forgescript_1.ErrorType.InvalidArgType, time, "time", forgescript_1.ArgType[forgescript_1.ArgType.Time]);
        }
        const delta = closer ? -length : length;
        return this.success(await ctx.client.timers.extend(kind, name, delta));
    },
});
//# sourceMappingURL=extendTimer.js.map