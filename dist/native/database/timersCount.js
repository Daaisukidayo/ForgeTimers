"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$timersCount",
    version: "2.0.0",
    description: "Returns the number of stored timers",
    unwrap: true,
    brackets: false,
    args: [
        {
            name: "kind",
            description: "The timer kind to count, leave empty to count all kinds",
            rest: false,
            type: forgescript_1.ArgType.Enum,
            enum: structures_1.TimerKind,
        },
    ],
    output: forgescript_1.ArgType.Number,
    async execute(ctx, [kind]) {
        if (!(await structures_1.ForgeTimers.of(ctx.client).ready))
            return this.success(0);
        return this.success(await structures_1.Database.count(kind ?? undefined));
    },
});
//# sourceMappingURL=timersCount.js.map