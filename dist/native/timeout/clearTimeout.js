"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$clearTimeout",
    version: "1.0.0",
    description: "Clears a running or paused timeout, returns bool",
    aliases: ["$stopTimeout", "$deleteTimeout"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "name",
            description: "The name of the timeout",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [name]) {
        const manager = ctx.client.timers;
        const { cleared, forgotten } = await manager.stop(structures_1.TimerKind.timeout, name);
        return this.success(cleared || forgotten);
    },
});
//# sourceMappingURL=clearTimeout.js.map