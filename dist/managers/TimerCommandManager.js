"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerCommandManager = exports.HANDLER = void 0;
const forgescript_1 = require("@tryforge/forgescript");
exports.HANDLER = "ForgeTimersEvents";
class TimerCommandManager extends forgescript_1.BaseCommandManager {
    handlerName = exports.HANDLER;
}
exports.TimerCommandManager = TimerCommandManager;
//# sourceMappingURL=TimerCommandManager.js.map