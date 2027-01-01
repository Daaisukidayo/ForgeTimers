"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "timerError",
    version: "2.1.0",
    description: "This event is fired when an error stops a timer's code, with the error in $eventData[errorMessage]",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "timerError", payload);
    },
});
//# sourceMappingURL=timerError.js.map