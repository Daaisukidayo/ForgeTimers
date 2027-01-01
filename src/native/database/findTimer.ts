import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { Database, ForgeTimers } from "../../structures"
import { matches, readFilters, readProperties } from "../../properties/timer"

export default new NativeFunction({
    name: "$findTimer",
    version: "2.0.0",
    description: "Returns matching stored timers as a JSON array",
    aliases: ["$findTimers"],
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "filters",
            description: "The property and value pairs a timer must match",
            rest: true,
            required: true,
            type: ArgType.String,
        },
    ],
    output: ArgType.Json,
    async execute(ctx, [filters]) {
        if (!(await ForgeTimers.of(ctx.client).ready)) return this.successJSON([])

        const read = readFilters(this, filters)
        if (!read.ok) return read.error

        const timers = await Database.getAll()
        const found = timers.filter((timer) => matches(timer, read.pairs))

        return this.successJSON(found.map(readProperties))
    },
})
