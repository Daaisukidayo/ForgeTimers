"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const handlers_1 = require("../handlers");
const runCommands_1 = require("../functions/runCommands");
exports.default = new handlers_1.TimerEventHandler({
    name: "databaseFail",
    version: "2.0.0",
    description: "This event is fired when timer storage cannot be opened, migrated or read at startup, with the reason in $eventData[failReason]",
    listener(payload) {
        (0, runCommands_1.runCommands)(this, "databaseFail", payload);
    },
});
//# sourceMappingURL=databaseFail.js.map