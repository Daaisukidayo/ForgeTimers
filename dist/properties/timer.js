"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerProperties = exports.TimerProperty = void 0;
exports.isStructured = isStructured;
exports.answer = answer;
exports.textOf = textOf;
exports.readFilters = readFilters;
exports.matches = matches;
exports.readProperties = readProperties;
const forgescript_1 = require("@tryforge/forgescript");
const structures_1 = require("../structures");
var TimerProperty;
(function (TimerProperty) {
    TimerProperty["id"] = "id";
    TimerProperty["name"] = "name";
    TimerProperty["kind"] = "kind";
    TimerProperty["code"] = "code";
    TimerProperty["duration"] = "duration";
    TimerProperty["cron"] = "cron";
    TimerProperty["timezone"] = "timezone";
    TimerProperty["timestamp"] = "timestamp";
    TimerProperty["fireAt"] = "fireAt";
    TimerProperty["timeLeft"] = "timeLeft";
    TimerProperty["paused"] = "paused";
    TimerProperty["guildID"] = "guildID";
    TimerProperty["channelID"] = "channelID";
    TimerProperty["authorID"] = "authorID";
    TimerProperty["messageID"] = "messageID";
    TimerProperty["args"] = "args";
    TimerProperty["config"] = "config";
    TimerProperty["data"] = "data";
})(TimerProperty || (exports.TimerProperty = TimerProperty = {}));
/**
 * Serializes objects as JSON to avoid returning `[object Object]`.
 * @param value Value to check.
 */
function isStructured(value) {
    return typeof value === "object" && value !== null;
}
/**
 * Returns a timer property as JSON for objects or plain text for other values.
 * @param fn Native function returning the property.
 * @param timer Timer to read.
 * @param property Property to return.
 */
function answer(fn, timer, property) {
    const value = exports.TimerProperties[property](timer);
    return isStructured(value) ? fn.successJSON(value) : fn.success(value);
}
/**
 * Converts a timer property to text for filter comparisons.
 * @param timer Timer to read.
 * @param property Property to read.
 */
function textOf(timer, property) {
    const value = exports.TimerProperties[property](timer);
    if (value === null || value === undefined)
        return "";
    return typeof value === "object" ? JSON.stringify(value) : String(value);
}
/**
 * Parses alternating property names and filter values.
 * @param fn Native function processing the filters.
 * @param filters Property names followed by their expected values.
 * @returns Parsed pairs or a validation error.
 */
function readFilters(fn, filters) {
    const pairs = [];
    for (let i = 0; i < filters.length; i += 2) {
        const named = filters[i];
        // Inherited keys can match every timer or throw during lookup
        if (!Object.hasOwn(exports.TimerProperties, named)) {
            return { ok: false, error: fn.error(forgescript_1.ErrorType.UnknownXName, "timer property", named) };
        }
        if (i + 1 === filters.length) {
            return { ok: false, error: fn.error(forgescript_1.ErrorType.MissingArg, fn.data.name, `value for ${named}`) };
        }
        pairs.push([named, structures_1.Timer.storable(filters[i + 1])]);
    }
    return { ok: true, pairs };
}
/**
 * Whether a timer matches every pair.
 * @param timer Timer to check.
 * @param pairs Required property values.
 */
function matches(timer, pairs) {
    return pairs.every(([named, wanted]) => textOf(timer, named) === wanted);
}
function readProperties(timer) {
    const out = {};
    for (const [property, read] of Object.entries(exports.TimerProperties))
        out[property] = read(timer);
    return out;
}
exports.TimerProperties = (0, forgescript_1.defineProperties)({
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
    [TimerProperty.args]: (t) => (t?.args ?? []),
    // `started` marks an overdue run and is not an override. JSON drops undefined values
    [TimerProperty.config]: (t) => ({ ...t?.config, started: undefined }),
    [TimerProperty.data]: (t) => (t?.data ?? null),
});
//# sourceMappingURL=timer.js.map