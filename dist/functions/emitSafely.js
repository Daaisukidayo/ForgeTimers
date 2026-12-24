"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitSafely = emitSafely;
const Logger_1 = require("../structures/@internal/Logger");
/**
 * Emits an event and logs errors from synchronous listeners without interrupting the caller.
 * @param emitter The extension's emitter.
 * @param event Event to emit.
 * @param payload Event data.
 */
function emitSafely(emitter, event, payload) {
    try {
        emitter.emit(event, payload);
    }
    catch (err) {
        Logger_1.Logger.error(err);
    }
}
//# sourceMappingURL=emitSafely.js.map