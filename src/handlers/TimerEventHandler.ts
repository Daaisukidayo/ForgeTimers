import { BaseEventHandler, type ForgeClient } from "@tryforge/forgescript"
import { ForgeTimers } from "../structures/ForgeTimers"
import type { ITimerEvents, TimerEventName } from "../types"

export class TimerEventHandler extends BaseEventHandler<ITimerEvents, TimerEventName> {
    public override register(client: ForgeClient) {
        ForgeTimers.of(client).emitter.on(this.name, this.listener.bind(client))
    }
}
