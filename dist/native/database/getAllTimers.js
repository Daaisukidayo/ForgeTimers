"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../../structures");
const timer_1 = require("../../properties/timer");
exports.default = new forgescript_1.NativeFunction({
    name: "$getAllTimers",
    version: "1.1.0",
    description: "Returns stored timers as a JSON array or joined property values",
    unwrap: true,
    brackets: false,
    args: [
        {
            name: "kind",
            description: "The timer kind to include, leave empty to include all kinds",
            rest: false,
            type: forgescript_1.ArgType.Enum,
            enum: structures_1.TimerKind,
        },
        {
            name: "property",
            description: "The property to return for each timer, leave empty to return all properties",
            rest: false,
            type: forgescript_1.ArgType.Enum,
            enum: timer_1.TimerProperty,
        },
        {
            name: "separator",
            description: "The separator between values, leave empty to return a JSON array",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    output: [forgescript_1.ArgType.Json, forgescript_1.ArgType.Unknown],
    async execute(ctx, [kind, prop, sep]) {
        if (!(await structures_1.ForgeTimers.of(ctx.client).ready))
            return this.successJSON([]);
        const timers = kind ? await structures_1.Database.getAllOf(kind) : await structures_1.Database.getAll();
        if (!prop)
            return this.successJSON(timers.map(timer_1.readProperties));
        const values = timers.map((timer) => timer_1.TimerProperties[prop](timer));
        if (!sep)
            return this.successJSON(values);
        // Joining objects directly would turn args and config into [object Object]
        const flat = values.map((value) => ((0, timer_1.isStructured)(value) ? JSON.stringify(value) : value));
        return this.success(flat.join(sep));
    },
});
//# sourceMappingURL=getAllTimers.js.map