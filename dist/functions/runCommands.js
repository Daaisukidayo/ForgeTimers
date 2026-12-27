"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runCommands = runCommands;
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../structures");
function runCommands(client, event, payload) {
    const commands = structures_1.ForgeTimers.of(client).commands?.get(event) ?? [];
    if (!commands.length)
        return;
    const { timer, previous, event: data } = payload;
    for (const command of commands) {
        const ctx = new structures_1.TimerContext({
            client,
            command,
            data: command.compiled.code,
            obj: {},
            timer: timer ?? null,
            event: data ?? null,
            states: { timer: { old: previous ?? null, new: timer ?? null } },
        });
        forgescript_1.Interpreter.run(ctx).catch(ctx.noop);
    }
}
//# sourceMappingURL=runCommands.js.map