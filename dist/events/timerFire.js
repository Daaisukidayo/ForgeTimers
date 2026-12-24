"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "timerFire",
    version: "1.3.0",
    description: "This event is fired when a timeout, interval or cron timer runs its code",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "timerFire", payload);
    },
});
//# sourceMappingURL=timerFire.js.map