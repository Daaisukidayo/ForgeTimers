"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const __1 = require("../..");
exports.default = new forgescript_1.NativeFunction({
    name: "$extendTimer",
    version: "2.0.0",
    description: "Moves a stored timer's next run later, keeping its schedule, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to move",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.Enum,
            enum: __1.TimerKind,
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
            description: "How far to move its next run, negative to bring it closer, which a cron refuses",
            rest: false,
            required: true,
            // a Time arg takes a minus on plain ms only, never on -10m
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [kind, name, time]) {
        const closer = /^-\d/.test(time);
        const length = this["resolveTime"](ctx, this.fn.data.args[2], closer ? time.slice(1) : time, []);
        // blank reads as 0. an endless wait would never fire, and no database stores it
        if (!time.trim() || length === undefined || !Number.isFinite(length)) {
            return this.error(forgescript_1.ErrorType.InvalidArgType, time, "time", forgescript_1.ArgType[forgescript_1.ArgType.Time]);
        }
        const delta = closer ? -length : length;
        return this.success(await __1.ForgeTimers.of(ctx.client).timersManager.extend(kind, name, delta));
    },
});
//# sourceMappingURL=extendTimer.js.map