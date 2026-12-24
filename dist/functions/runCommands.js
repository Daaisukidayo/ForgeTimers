"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runCommands = runCommands;
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../structures");
const Logger_1 = require("../structures/@internal/Logger");
function runCommands(client, event, payload) {
    const commands = structures_1.ForgeTimers.of(client).commands?.get(event) ?? [];
    if (!commands.length)
        return;
    const { timer, previous, event: data } = payload;
    for (const command of commands) {
        forgescript_1.Interpreter.run(new structures_1.TimerContext({
            client,
            command,
            data: command.compiled.code,
            obj: {},
            timer: timer ?? null,
            event: data ?? null,
            states: { timer: { old: previous ?? null, new: timer ?? null } },
        })).catch(Logger_1.Logger.error);
    }
}
//# sourceMappingURL=runCommands.js.map