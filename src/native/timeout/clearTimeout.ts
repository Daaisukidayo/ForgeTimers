import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$clearTimeout",
    version: "1.0.0",
    description: "Clears a running or paused timeout, returns bool",
    aliases: ["$stopTimeout", "$deleteTimeout"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "name",
            description: "The name of the timeout",
            rest: false,
            required: true,
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [name]) {
        const manager = ctx.client.timers
        const { cleared, forgotten } = await manager.stop(TimerKind.timeout, name)
        return this.success(cleared || forgotten)
    },
})
