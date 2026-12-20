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
 * Objects go back as JSON, plain text would flatten them to [object Object].
 * @param value Value to check.
 */
function isStructured(value) {
    return typeof value === "object" && value !== null;
}
/**
 * Answers with one property, JSON for objects and plain text for the rest.
 * @param fn The native answering.
 * @param timer Timer to read.
 * @param property Property to answer with.
 */
function answer(fn, timer, property) {
    const value = exports.TimerProperties[property](timer);
    return isStructured(value) ? fn.successJSON(value) : fn.success(value);
}
/**
 * A property as text, the form every filter compares against.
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
 * Reads flat property and value pairs.
 * @param fn The native reading them.
 * @param filters Arguments as given, each property followed by the value it must read as.
 * @returns The pairs, or the error they could not be read with.
 */
function readFilters(fn, filters) {
    const pairs = [];
    for (let i = 0; i < filters.length; i += 2) {
        const named = filters[i];
        // "in" reaches the prototype, where toString would match every timer and __proto__ would throw
        if (!Object.hasOwn(exports.TimerProperties, named)) {
            return { ok: false, error: fn.error(forgescript_1.ErrorType.UnknownXName, "timer property", named) };
        }
        if (i + 1 === filters.length) {
            return { ok: false, error: fn.error(forgescript_1.ErrorType.MissingArg, fn.data.name, `value for ${named}`) };
        }
        pairs.push([named, filters[i + 1]]);
    }
    return { ok: true, pairs };
}
/**
 * Whether a timer matches every pair.
 * @param timer Timer to check.
 * @param pairs All of them have to match.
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
exports.TimerProperties = {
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
};
//# sourceMappingURL=timer.js.map