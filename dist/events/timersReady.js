"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "timersReady",
    version: "2.0.0",
    description: "This event is fired when startup has processed every stored timer",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "timersReady", payload);
    },
});
//# sourceMappingURL=timersReady.js.map