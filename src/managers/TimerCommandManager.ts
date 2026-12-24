import { BaseCommandManager } from "@tryforge/forgescript"
import type { TimerEventName } from "../types"

export const HANDLER = "ForgeTimersEvents"

export class TimerCommandManager extends BaseCommandManager<TimerEventName> {
    public handlerName = HANDLER
}
