"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const timer_1 = require("../../properties/timer");
const structures_1 = require("../../structures");
exports.default = new forgescript_1.NativeFunction({
    name: "$getTimer",
    version: "1.1.0",
    description: "Gets an existing timer from the database",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to look for",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.Enum,
            enum: structures_1.TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to get",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "property",
            description: "The property to return, leave empty to return all properties as JSON",
            rest: false,
            type: forgescript_1.ArgType.Enum,
            enum: timer_1.TimerProperty,
        },
    ],
    output: [forgescript_1.ArgType.Json, forgescript_1.ArgType.Unknown],
    async execute(ctx, [kind, name, prop]) {
        if (!(await structures_1.ForgeTimers.of(ctx.client).ready))
            return this.success();
        const timer = await structures_1.Database.get(kind, name);
        if (!timer)
            return this.success();
        if (prop)
            return (0, timer_1.answer)(this, timer, prop);
        return this.successJSON((0, timer_1.readProperties)(timer));
    },
});
//# sourceMappingURL=getTimer.js.map