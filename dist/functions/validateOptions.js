"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateOptions = validateOptions;
const Timer_1 = require("../structures/Timer");
const Logger_1 = require("../structures/@internal/Logger");
const types_1 = require("../types");
function validateOptions(extension) {
    const { storage, migrateFrom, events } = extension.options;
    const backends = ["forgedb", "quorieldb"];
    for (const [option, value] of Object.entries({ storage, migrateFrom })) {
        if (value !== undefined && !backends.includes(value)) {
            Logger_1.Logger.warn(`${option}: "${value}" is not a backend. ForgeDB is used instead. Pick one of: ${backends.join(", ")}`);
        }
    }
    for (const kind of Object.values(Timer_1.TimerKind)) {
        const config = extension.configOf(kind);
        const max = config.maxOverdue;
        if (max !== undefined && max < 0) {
            Logger_1.Logger.warn(`${kind}Config.maxOverdue cannot be negative. The value ${max} is ignored. Use 0, or leave it out, for no limit.`);
        }
        if (kind === Timer_1.TimerKind.timeout)
            continue;
        const limit = config.restoredTicksLimit;
        if (limit !== undefined && limit < 0) {
            Logger_1.Logger.warn(`${kind}Config.restoredTicksLimit is ${limit}, which replays nothing. Use Infinity to replay everything it missed.`);
        }
    }
    for (const event of events ?? []) {
        if (!Object.hasOwn(types_1.TimerEvent, event)) {
            Logger_1.Logger.warn(`"${event}" is not a timer event.`);
        }
    }
}
//# sourceMappingURL=validateOptions.js.map