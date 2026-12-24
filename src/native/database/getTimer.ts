import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { answer, readProperties, TimerProperty } from "../../properties/timer"
import { Database, ForgeTimers, TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$getTimer",
    version: "1.1.0",
    description: "Gets an existing timer from the database",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to look for",
            rest: false,
            required: true,
            type: ArgType.Enum,
            enum: TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to get",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "property",
            description: "The property to return, leave empty to return all properties as JSON",
            rest: false,
            type: ArgType.Enum,
            enum: TimerProperty,
        },
    ],
    output: [ArgType.Json, ArgType.Unknown],
    async execute(ctx, [kind, name, prop]) {
        if (!(await ForgeTimers.of(ctx.client).ready)) return this.success()

        const timer = await Database.get(kind, name)
        if (!timer) return this.success()

        if (prop) return answer(this, timer, prop)
        return this.successJSON(readProperties(timer))
    },
})
