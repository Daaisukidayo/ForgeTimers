"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
const timer_1 = require("../../properties/timer");
exports.default = new forgescript_1.NativeFunction({
    name: "$clearTimers",
    version: "2.0.0",
    description: "Clears matching stored timers, returns the number cleared",
    aliases: ["$stopTimers", "$deleteTimers"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "filters",
            description: "The property and value pairs a timer must match",
            rest: true,
            required: true,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: forgescript_1.ArgType.Number,
    async execute(ctx, [filters]) {
        const extension = structures_1.ForgeTimers.of(ctx.client);
        if (!(await extension.ready))
            return this.success(0);
        const read = (0, timer_1.readFilters)(this, filters);
        if (!read.ok)
            return read.error;
        const matchingTimers = (await structures_1.Database.getAll()).filter((timer) => (0, timer_1.matches)(timer, read.pairs));
        let cleared = 0;
        for (const timer of matchingTimers) {
            const result = await ctx.client.timers.cancelMatchingTimer(timer.kind, timer.name, read.pairs);
            if (result.cleared || result.forgotten)
                cleared++;
        }
        return this.success(cleared);
    },
});
//# sourceMappingURL=clearTimers.js.map