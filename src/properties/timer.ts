import { CompiledFunction, ErrorType, Return } from "@tryforge/forgescript"
import { Timer } from "../structures"

export enum TimerProperty {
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
    data = "data",
}

export type ITimerFilter = [TimerProperty, string]

export type IFilterResult = { ok: true; pairs: ITimerFilter[] } | { ok: false; error: Return }

/**
 * Objects go back as JSON, plain text would flatten them to [object Object].
 * @param value Value to check.
 */
export function isStructured(value: unknown) {
    return typeof value === "object" && value !== null
}

/**
 * Answers with one property, JSON for objects and plain text for the rest.
 * @param fn The native answering.
 * @param timer Timer to read.
 * @param property Property to answer with.
 */
export function answer(fn: Pick<CompiledFunction, "success" | "successJSON">, timer: Timer, property: TimerProperty) {
    const value = TimerProperties[property](timer)
    return isStructured(value) ? fn.successJSON(value) : fn.success(value)
}

/**
 * A property as text, the form every filter compares against.
 * @param timer Timer to read.
 * @param property Property to read.
 */
export function textOf(timer: Timer, property: TimerProperty) {
    const value = TimerProperties[property](timer)

    if (value === null || value === undefined) return ""
    return typeof value === "object" ? JSON.stringify(value) : String(value)
}

/**
 * Reads flat property and value pairs.
 * @param fn The native reading them.
 * @param filters Arguments as given, each property followed by the value it must read as.
 * @returns The pairs, or the error they could not be read with.
 */
export function readFilters(fn: Pick<CompiledFunction, "error" | "data">, filters: string[]): IFilterResult {
    const pairs: ITimerFilter[] = []

    for (let i = 0; i < filters.length; i += 2) {
        const named = filters[i] as TimerProperty

        // "in" reaches the prototype, where toString would match every timer and __proto__ would throw
        if (!Object.hasOwn(TimerProperties, named)) {
            return { ok: false, error: fn.error(ErrorType.UnknownXName, "timer property", named) }
        }

        if (i + 1 === filters.length) {
            return { ok: false, error: fn.error(ErrorType.MissingArg, fn.data.name, `value for ${named}`) }
        }

        pairs.push([named, filters[i + 1]])
    }

    return { ok: true, pairs }
}

/**
 * Whether a timer matches every pair.
 * @param timer Timer to check.
 * @param pairs All of them have to match.
 */
export function matches(timer: Timer, pairs: ITimerFilter[]) {
    return pairs.every(([named, wanted]) => textOf(timer, named) === wanted)
}

export function readProperties(timer: Timer) {
    const out: Record<string, unknown> = {}
    for (const [property, read] of Object.entries(TimerProperties)) out[property] = read(timer)

    return out
}

export const TimerProperties: Record<TimerProperty, (timer: Timer) => unknown> = {
    [TimerProperty.id]: (t) => t.id,
    [TimerProperty.name]: (t) => t.name,
    [TimerProperty.kind]: (t) => t.kind,
    [TimerProperty.code]: (t) => t.code,
    [TimerProperty.duration]: (t) => t.duration,
    [TimerProperty.cron]: (t) => t.cron ?? null,
    [TimerProperty.timezone]: (t) => t.timezone ?? null,
    [TimerProperty.timestamp]: (t) => t.timestamp,
    [TimerProperty.fireAt]: (t) => t.fireAt,
    [TimerProperty.timeLeft]: (t) => t.timeLeft(),
    [TimerProperty.paused]: (t) => t.isPaused(),
    [TimerProperty.guildID]: (t) => t.guildID,
    [TimerProperty.channelID]: (t) => t.channelID,
    [TimerProperty.authorID]: (t) => t.authorID,
    [TimerProperty.messageID]: (t) => t.messageID,
    [TimerProperty.args]: (t) => t.args ?? [],
    [TimerProperty.config]: (t) => t.config ?? {},
    [TimerProperty.data]: (t) => t.data ?? null,
}
