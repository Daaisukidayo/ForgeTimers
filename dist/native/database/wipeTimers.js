"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const Logger_1 = require("../../structures/@internal/Logger");
exports.default = new forgescript_1.NativeFunction({
    name: "$wipeTimers",
    version: "1.1.0",
    description: "Cancels named timers and clears storage, returns the number of active timers canceled",
    unwrap: true,
    output: forgescript_1.ArgType.Number,
    async execute(ctx) {
        const manager = ctx.client.timers;
        try {
            return this.success(await manager.wipe());
        }
        catch (error) {
            Logger_1.Logger.error(error);
            return this.customError("Could not clear all timers. Stored timers may return on restart.");
        }
    },
});
//# sourceMappingURL=wipeTimers.js.map