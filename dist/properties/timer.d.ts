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
/**
 * Serializes objects as JSON to avoid returning `[object Object]`.
 * @param value Value to check.
 */
export declare function isStructured(value: unknown): value is object;
/**
 * Returns a timer property as JSON for objects or plain text for other values.
 * @param fn Native function returning the property.
 * @param timer Timer to read.
 * @param property Property to return.
 */
export declare function answer(fn: Pick<CompiledFunction, "success" | "successJSON">, timer: Timer, property: TimerProperty): Return<import("@tryforge/forgescript").ReturnType.Success>;
/**
 * Converts a timer property to text for filter comparisons.
 * @param timer Timer to read.
 * @param property Property to read.
 */
export declare function textOf(timer: Timer, property: TimerProperty): string;
/**
 * Parses alternating property names and filter values.
 * @param fn Native function processing the filters.
 * @param filters Property names followed by their expected values.
 * @returns Parsed pairs or a validation error.
 */
export declare function readFilters(fn: Pick<CompiledFunction, "error" | "data">, filters: string[]): IFilterResult;
/**
 * Whether a timer matches every pair.
 * @param timer Timer to check.
 * @param pairs Required property values.
 */
export declare function matches(timer: Timer, pairs: ITimerFilter[]): boolean;
export declare function readProperties(timer: Timer): Record<string, unknown>;
export declare const TimerProperties: Record<TimerProperty, (timer: Timer) => unknown>;
//# sourceMappingURL=timer.d.ts.map