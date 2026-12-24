import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { Database, ForgeTimers, TimerKind } from "../../structures"
import { isStructured, readProperties, TimerProperties, TimerProperty } from "../../properties/timer"

export default new NativeFunction({
    name: "$getAllTimers",
    version: "1.1.0",
    description: "Returns stored timers as a JSON array or joined property values",
    unwrap: true,
    brackets: false,
    args: [
        {
            name: "kind",
            description: "The timer kind to include, leave empty to include all kinds",
            rest: false,
            type: ArgType.Enum,
            enum: TimerKind,
        },
        {
            name: "property",
            description: "The property to return for each timer, leave empty to return all properties",
            rest: false,
            type: ArgType.Enum,
            enum: TimerProperty,
        },
        {
            name: "separator",
            description: "The separator between values, leave empty to return a JSON array",
            rest: false,
            type: ArgType.String,
        },
    ],
    output: [ArgType.Json, ArgType.Unknown],
    async execute(ctx, [kind, prop, sep]) {
        if (!(await ForgeTimers.of(ctx.client).ready)) return this.successJSON([])

        const timers = kind ? await Database.getAllOf(kind) : await Database.getAll()
        if (!prop) return this.successJSON(timers.map(readProperties))

        const values = timers.map((timer) => TimerProperties[prop](timer))
        if (!sep) return this.successJSON(values)

        // Joining objects directly would turn args and config into [object Object]
        const flat = values.map((value) => (isStructured(value) ? JSON.stringify(value) : value))
        return this.success(flat.join(sep))
    },
})
