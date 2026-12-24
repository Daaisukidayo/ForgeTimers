import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$pauseTimer",
    version: "2.0.0",
    description: "Puts a stored timer on pause, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to pause",
            rest: false,
            required: true,
            type: ArgType.Enum,
            enum: TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to pause",
            rest: false,
            required: true,
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [kind, name]) {
        const manager = ctx.client.timers
        return this.success(await manager.pause(kind, name))
    },
})
