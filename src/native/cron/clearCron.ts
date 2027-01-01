import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$clearCron",
    version: "2.0.0",
    description: "Clears a running or paused cron, returns bool",
    aliases: ["$stopCron", "$deleteCron"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "name",
            description: "The name of the cron",
            rest: false,
            required: true,
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [name]) {
        const manager = ctx.client.timers
        const { cleared, forgotten } = await manager.stop(TimerKind.cron, name)

        return this.success(cleared || forgotten)
    },
})
