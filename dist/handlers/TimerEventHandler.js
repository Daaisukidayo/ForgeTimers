"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerEventHandler = void 0;
const forgescript_1 = require("@tryforge/forgescript");
const ForgeTimers_1 = require("../structures/ForgeTimers");
class TimerEventHandler extends forgescript_1.BaseEventHandler {
    register(client) {
        ForgeTimers_1.ForgeTimers.of(client).emitter.on(this.name, this.listener.bind(client));
    }
}
exports.TimerEventHandler = TimerEventHandler;
//# sourceMappingURL=TimerEventHandler.js.map