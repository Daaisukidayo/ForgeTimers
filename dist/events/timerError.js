"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const managers_1 = require("../managers");
exports.default = new managers_1.TimerEventHandler({
    name: "timerError",
    version: "2.0.0",
    description: "Triggered when a timer's code stops on an error, with the error in $eventData[errorMessage]",
    listener(environment) {
        (0, managers_1.runCommands)(this, "timerError", environment);
    },
});
//# sourceMappingURL=timerError.js.map