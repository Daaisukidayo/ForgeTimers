import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { Database, ForgeTimers, TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$timersCount",
    version: "2.0.0",
    description: "Returns the number of stored timers",
    unwrap: true,
    brackets: false,
    args: [
        {
            name: "kind",
            description: "The timer kind to count, leave empty to count all kinds",
            rest: false,
            type: ArgType.Enum,
            enum: TimerKind,
        },
    ],
    output: ArgType.Number,
    async execute(ctx, [kind]) {
        if (!(await ForgeTimers.of(ctx.client).ready)) return this.success(0)

        return this.success(await Database.count(kind ?? undefined))
    },
})
