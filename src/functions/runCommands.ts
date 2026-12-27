import { type ForgeClient, Interpreter } from "@tryforge/forgescript"
import { ForgeTimers, TimerContext } from "../structures"
import type { ITimerEventPayload, TimerEventName } from "../types"

export function runCommands(client: ForgeClient, event: TimerEventName, payload: ITimerEventPayload) {
    const commands = ForgeTimers.of(client).commands?.get(event) ?? []
    if (!commands.length) return

    const { timer, previous, event: data } = payload

    for (const command of commands) {
        const ctx = new TimerContext({
            client,
            command,
            data: command.compiled.code,
            obj: {},
            timer: timer ?? null,
            event: data ?? null,
            states: { timer: { old: previous ?? null, new: timer ?? null } },
        })
        Interpreter.run(ctx).catch(ctx.noop)
    }
}
