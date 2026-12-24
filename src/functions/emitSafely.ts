import type { EventEmitter } from "node:events"
import type { ITimerEventPayload, ITimerEvents, TimerEvent } from "../types"
import { Logger } from "../structures/@internal/Logger"

/**
 * Emits an event and logs errors from synchronous listeners without interrupting the caller.
 * @param emitter The extension's emitter.
 * @param event Event to emit.
 * @param payload Event data.
 */
export function emitSafely(emitter: EventEmitter<ITimerEvents>, event: TimerEvent, payload: ITimerEventPayload) {
    try {
        emitter.emit(event, payload)
    } catch (err) {
        Logger.error(err)
    }
}
