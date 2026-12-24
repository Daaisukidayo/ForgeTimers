import type { EventEmitter } from "node:events";
import type { ITimerEventPayload, ITimerEvents, TimerEvent } from "../types";
/**
 * Emits an event and logs errors from synchronous listeners without interrupting the caller.
 * @param emitter The extension's emitter.
 * @param event Event to emit.
 * @param payload Event data.
 */
export declare function emitSafely(emitter: EventEmitter<ITimerEvents>, event: TimerEvent, payload: ITimerEventPayload): void;
//# sourceMappingURL=emitSafely.d.ts.map