import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { Database, ForgeTimers } from "../../structures"
import { matches, readFilters } from "../../properties/timer"

export default new NativeFunction({
    name: "$clearTimers",
    version: "2.0.0",
    description: "Clears matching stored timers, returns the number cleared",
    aliases: ["$stopTimers", "$deleteTimers"],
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
    output: ArgType.Number,
    async execute(ctx, [filters]) {
        const extension = ForgeTimers.of(ctx.client)
        if (!(await extension.ready)) return this.success(0)

        const read = readFilters(this, filters)
        if (!read.ok) return read.error

        const matchingTimers = (await Database.getAll()).filter((timer) => matches(timer, read.pairs))

        let cleared = 0
        for (const timer of matchingTimers) {
            const result = await ctx.client.timers.cancelMatchingTimer(timer.kind, timer.name, read.pairs)
            if (result.cleared || result.forgotten) cleared++
        }

        return this.success(cleared)
    },
})
