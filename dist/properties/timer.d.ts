import { CompiledFunction, Return } from "@tryforge/forgescript";
import { Timer } from "../structures";
export declare enum TimerProperty {
    id = "id",
    name = "name",
    kind = "kind",
    code = "code",
    duration = "duration",
    cron = "cron",
    timezone = "timezone",
    timestamp = "timestamp",
    fireAt = "fireAt",
    timeLeft = "timeLeft",
    paused = "paused",
    guildID = "guildID",
    channelID = "channelID",
    authorID = "authorID",
    messageID = "messageID",
    args = "args",
    config = "config",
    data = "data"
}
export type ITimerFilter = [TimerProperty, string];
export type IFilterResult = {
    ok: true;
    pairs: ITimerFilter[];
} | {
    ok: false;
    error: Return;
};
/** Whether a value needs JSON to keep its structure when it is returned as text. */
export declare function isStructured(value: unknown): value is object;
/** Returns a timer property as JSON for objects or plain text for other values. */
export declare function answer(fn: Pick<CompiledFunction, "success" | "successJSON">, timer: Timer, property: TimerProperty): Return<import("@tryforge/forgescript").ReturnType.Success>;
/** Converts a timer property to text for filter comparisons. */
export declare function textOf(timer: Timer, property: TimerProperty): string;
/** Parses alternating property names and filter values. Returns the pairs or a validation error. */
export declare function readFilters(fn: Pick<CompiledFunction, "error" | "data">, filters: string[]): IFilterResult;
export declare function matches(timer: Timer, pairs: ITimerFilter[]): boolean;
export declare function readProperties(timer: Timer): Record<string, unknown>;
export declare const TimerProperties: Record<TimerProperty, (timer: Timer) => unknown>;
//# sourceMappingURL=timer.d.ts.map