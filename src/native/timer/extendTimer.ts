import { normalizeDelay } from "../../functions/longTimers"
import { ArgType, ErrorType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"

export default new NativeFunction({
    name: "$extendTimer",
    version: "2.1.0",
    description: "Moves a stored timer's next run earlier or later, returns bool",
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
            description: "The time to shift the next run (negative only for timeouts and intervals)",
            rest: false,
            required: true,
            // Signed delays require plain milliseconds because the Time argument rejects -10m
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [kind, name, time]) {
        const closer = /^-\d/.test(time)
        const length = normalizeDelay(
            this["resolveTime"](ctx, this.fn.data.args![2], closer ? time.slice(1) : time, [])
        )

        // Blank input becomes zero and infinite delays cannot be stored
        if (!time.trim() || length === undefined) {
            return this.error(ErrorType.InvalidArgType, time, "time", ArgType[ArgType.Time])
        }

        const delta = closer ? -length : length
        return this.success(await ctx.client.timers.extend(kind, name, delta))
    },
})
