import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { answer, TimerProperty } from "../../properties/timer"

export default new NativeFunction({
    name: "$newTimer",
    version: "2.0.0",
    description: "Retrieves new data from an event whose context was a timer instance",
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
        const fresh = ctx.states?.timer?.new
        if (!fresh) return this.success()
        return answer(this, fresh, property)
    },
})
