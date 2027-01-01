"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "timerDrop",
    version: "1.3.0",
    description: "This event is fired when a stored timer is discarded instead of running, with the reason in $eventData[dropReason]",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "timerDrop", payload);
    },
});
//# sourceMappingURL=timerDrop.js.map