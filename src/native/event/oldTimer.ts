import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { answer, TimerProperty } from "../../properties/timer"

export default new NativeFunction({
    name: "$oldTimer",
    version: "2.0.0",
    description: "Retrieves old data from an event whose context was a timer instance",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "property",
            description: "The property to pull",
            rest: false,
            required: true,
            type: ArgType.Enum,
            enum: TimerProperty,
        },
    ],
    output: [ArgType.Json, ArgType.Unknown],
    execute(ctx, [property]) {
        const old = ctx.states?.timer?.old
        if (!old) return this.success()
        return answer(this, old, property)
    },
})
