import { normalizeDelay } from "../../functions/longTimers"
import { ArgType, ErrorType, NativeFunction } from "@tryforge/forgescript"
import { TimerKind } from "../../structures"
import { cronError } from "../../functions/cron"

export default new NativeFunction({
    name: "$rescheduleTimer",
    version: "2.0.0",
    description: "Changes a stored timer's schedule, returns bool",
    unwrap: true,
    brackets: true,
    args: [
        {
            name: "kind",
            description: "The kind of the timer to reschedule",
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
            name: "schedule",
            description: "The new timeout delay, interval duration or cron expression",
            rest: false,
            required: true,
            type: ArgType.String,
        },
        {
            name: "timezone",
            description: "The timezone for the cron expression, leave empty to keep the current timezone",
            rest: false,
            type: ArgType.String,
        },
    ],
    output: ArgType.Boolean,
    async execute(ctx, [kind, name, schedule, timezone]) {
        const manager = ctx.client.timers

        if (kind === TimerKind.cron) {
            const invalid = cronError(schedule, timezone || null)
            if (invalid) return this.customError(`"${schedule}" is not a cron expression: ${invalid}`)

            return this.success(await manager.rescheduleCron(name, schedule, timezone || null))
        }

        const duration = normalizeDelay(this["resolveTime"](ctx, this.fn.data.args![2], schedule, []))

        if (!schedule.trim() || duration === undefined) {
            return this.error(ErrorType.InvalidArgType, schedule, "schedule", ArgType[ArgType.Time])
        }

        return this.success(await manager.reschedule(kind, name, duration))
    },
})
