import { CompiledFunction, defineProperties, ErrorType, Return } from "@tryforge/forgescript"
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
 * Serializes objects as JSON to avoid returning `[object Object]`.
 * @param value Value to check.
 */
export function isStructured(value: unknown) {
    return typeof value === "object" && value !== null
}

/**
 * Returns a timer property as JSON for objects or plain text for other values.
 * @param fn Native function returning the property.
 * @param timer Timer to read.
 * @param property Property to return.
 */
export function answer(fn: Pick<CompiledFunction, "success" | "successJSON">, timer: Timer, property: TimerProperty) {
    const value = TimerProperties[property](timer)
    return isStructured(value) ? fn.successJSON(value) : fn.success(value)
}

/**
 * Converts a timer property to text for filter comparisons.
 * @param timer Timer to read.
 * @param property Property to read.
 */
export function textOf(timer: Timer, property: TimerProperty) {
    const value = TimerProperties[property](timer)

    if (value === null || value === undefined) return ""
    return typeof value === "object" ? JSON.stringify(value) : String(value)
}

/**
 * Parses alternating property names and filter values.
 * @param fn Native function processing the filters.
 * @param filters Property names followed by their expected values.
 * @returns Parsed pairs or a validation error.
 */
export function readFilters(fn: Pick<CompiledFunction, "error" | "data">, filters: string[]): IFilterResult {
    const pairs: ITimerFilter[] = []

    for (let i = 0; i < filters.length; i += 2) {
        const named = filters[i] as TimerProperty

        // Inherited keys can match every timer or throw during lookup
        if (!Object.hasOwn(TimerProperties, named)) {
            return { ok: false, error: fn.error(ErrorType.UnknownXName, "timer property", named) }
        }

        if (i + 1 === filters.length) {
            return { ok: false, error: fn.error(ErrorType.MissingArg, fn.data.name, `value for ${named}`) }
        }

        pairs.push([named, Timer.storable(filters[i + 1])])
    }

    return { ok: true, pairs }
}

/**
 * Whether a timer matches every pair.
 * @param timer Timer to check.
 * @param pairs Required property values.
 */
export function matches(timer: Timer, pairs: ITimerFilter[]) {
    return pairs.every(([named, wanted]) => textOf(timer, named) === wanted)
}

export function readProperties(timer: Timer) {
    const out: Record<string, unknown> = {}
    for (const [property, read] of Object.entries(TimerProperties)) out[property] = read(timer)

    return out
}

export const TimerProperties: Record<TimerProperty, (timer: Timer) => unknown> = defineProperties<
    typeof TimerProperty,
    Timer
>({
    [TimerProperty.id]: (t) => t?.id,
    [TimerProperty.name]: (t) => t?.name,
    [TimerProperty.kind]: (t) => t?.kind,
    [TimerProperty.code]: (t) => t?.code,
    [TimerProperty.duration]: (t) => t?.duration,
    [TimerProperty.cron]: (t) => t?.cron ?? null,
    [TimerProperty.timezone]: (t) => t?.timezone ?? null,
    [TimerProperty.timestamp]: (t) => t?.timestamp,
    [TimerProperty.fireAt]: (t) => t?.fireAt,
    [TimerProperty.timeLeft]: (t) => t?.timeLeft(),
    [TimerProperty.paused]: (t) => t?.isPaused(),
    [TimerProperty.guildID]: (t) => t?.guildID,
    [TimerProperty.channelID]: (t) => t?.channelID,
    [TimerProperty.authorID]: (t) => t?.authorID,
    [TimerProperty.messageID]: (t) => t?.messageID,
    // Properties allows only primitive results, while callers serialize objects themselves
    [TimerProperty.args]: (t) => (t?.args ?? []) as never,
    // `started` marks an overdue run and is not an override. JSON drops undefined values
    [TimerProperty.config]: (t) => ({ ...t?.config, started: undefined }) as never,
    [TimerProperty.data]: (t) => (t?.data ?? null) as never,
})
