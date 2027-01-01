"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$clearInterval",
    version: "1.0.0",
    description: "Clears a running or paused interval, returns bool",
    aliases: ["$stopInterval", "$deleteInterval"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "name",
            description: "The name of the interval",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [name]) {
        const manager = ctx.client.timers;
        const { cleared, forgotten } = await manager.stop(structures_1.TimerKind.interval, name);
        return this.success(cleared || forgotten);
    },
});
//# sourceMappingURL=clearInterval.js.map