"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "timerCancel",
    version: "1.3.0",
    description: "This event is fired when a timer is canceled manually",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "timerCancel", payload);
    },
});
//# sourceMappingURL=timerCancel.js.map