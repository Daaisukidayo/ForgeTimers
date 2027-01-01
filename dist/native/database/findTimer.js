"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
const timer_1 = require("../../properties/timer");
exports.default = new forgescript_1.NativeFunction({
    name: "$findTimer",
    version: "2.0.0",
    description: "Returns matching stored timers as a JSON array",
    aliases: ["$findTimers"],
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
    output: forgescript_1.ArgType.Json,
    async execute(ctx, [filters]) {
        if (!(await structures_1.ForgeTimers.of(ctx.client).ready))
            return this.successJSON([]);
        const read = (0, timer_1.readFilters)(this, filters);
        if (!read.ok)
            return read.error;
        const timers = await structures_1.Database.getAll();
        const found = timers.filter((timer) => (0, timer_1.matches)(timer, read.pairs));
        return this.successJSON(found.map(timer_1.readProperties));
    },
});
//# sourceMappingURL=findTimer.js.map