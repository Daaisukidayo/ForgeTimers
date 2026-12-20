import { ArgType, ErrorType, NativeFunction } from "@tryforge/forgescript"
import { ForgeTimers, TimerKind } from "../.."

export default new NativeFunction({
    name: "$extendTimer",
    version: "2.0.0",
    description: "Moves a stored timer's next run later, keeping its schedule, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to move",
            rest: false,
            required: true,
            type: ArgType.Enum,
            enum: TimerKind,
        },
        {
            name: "name",
            description: "The name of the timer to move",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "time",
            description: "How far to move its next run, negative to bring it closer, which a cron refuses",
            rest: false,
            required: true,
            // a Time arg takes a minus on plain ms only, never on -10m
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [kind, name, time]) {
        const closer = /^-\d/.test(time)
        const length = this["resolveTime"](ctx, this.fn.data.args![2], closer ? time.slice(1) : time, [])

        // blank reads as 0. an endless wait would never fire, and no database stores it
        if (!time.trim() || length === undefined || !Number.isFinite(length)) {
            return this.error(ErrorType.InvalidArgType, time, "time", ArgType[ArgType.Time])
        }

        const delta = closer ? -length : length
        return this.success(await ForgeTimers.of(ctx.client).timersManager.extend(kind, name, delta))
    },
})
