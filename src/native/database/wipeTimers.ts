import { ArgType, NativeFunction } from "@tryforge/forgescript"
import { Logger } from "../../structures/@internal/Logger"

export default new NativeFunction({
    name: "$wipeTimers",
    version: "1.1.0",
    description: "Cancels named timers and clears storage, returns the number of active timers canceled",
    unwrap: true,
    output: ArgType.Number,
    async execute(ctx) {
        const manager = ctx.client.timers
        try {
            return this.success(await manager.wipe())
        } catch (error) {
            Logger.error(error)
            return this.customError("Could not clear all timers. Stored timers may return on restart.")
        }
    },
})
