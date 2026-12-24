import type { ForgeTimers } from "../structures/ForgeTimers"
import type { TimerStorage } from "../structures/Database"
import { TimerKind } from "../structures/Timer"
import { Logger } from "../structures/@internal/Logger"
import { TimerEvent } from "../types"

export function validateOptions(extension: ForgeTimers) {
    const { storage, migrateFrom, events } = extension.options
    const backends: TimerStorage[] = ["forgedb", "quorieldb"]

    for (const [option, value] of Object.entries({ storage, migrateFrom })) {
        if (value !== undefined && !backends.includes(value)) {
            Logger.warn(
                `${option}: "${value}" is not a backend. ForgeDB is used instead. Pick one of: ${backends.join(", ")}`
            )
        }
    }

    for (const kind of Object.values(TimerKind)) {
        const config = extension.configOf(kind)

        const max = config.maxOverdue
        if (max !== undefined && max < 0) {
            Logger.warn(
                `${kind}Config.maxOverdue cannot be negative. The value ${max} is ignored. Use 0, or leave it out, for no limit.`
            )
        }

        if (kind === TimerKind.timeout) continue

        const limit = config.restoredTicksLimit
        if (limit !== undefined && limit < 0) {
            Logger.warn(
                `${kind}Config.restoredTicksLimit is ${limit}, which replays nothing. Use Infinity to replay everything it missed.`
            )
        }
    }

    for (const event of events ?? []) {
        if (!Object.hasOwn(TimerEvent, event)) {
            Logger.warn(`"${event}" is not a timer event.`)
        }
    }
}
