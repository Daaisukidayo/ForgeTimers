"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$executeTimer",
    version: "2.0.0",
    description: "Runs a stored timer's code now without touching the timer itself, returns bool",
    aliases: ["$runTimer"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to run",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.Enum,
            enum: structures_1.TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to run",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Boolean,
    async execute(ctx, [kind, name]) {
        const manager = ctx.client.timers;
        return this.success(await manager.execute(kind, name));
    },
});
//# sourceMappingURL=executeTimer.js.map