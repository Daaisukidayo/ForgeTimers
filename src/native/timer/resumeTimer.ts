import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$resumeTimer",
    version: "2.0.0",
    description: "Resumes a paused timer, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to resume",
            rest: false,
            required: true,
            type: ArgType.Enum,
            enum: TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to resume",
            rest: false,
            required: true,
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [kind, name]) {
        const manager = ctx.client.timers
        return this.success(await manager.resume(kind, name))
    },
})
