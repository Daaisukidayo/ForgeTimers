"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.nextRun = nextRun;
exports.nextRuns = nextRuns;
exports.missedRuns = missedRuns;
exports.cronError = cronError;
const cron_parser_1 = require("cron-parser");
/**
 * Parses a cron expression starting at `from`. Throws on invalid input.
 * @param expression Cron expression.
 * @param from Starting Unix timestamp in milliseconds.
 * @param timezone Time zone. Empty or null uses the process time zone.
 */
function parse(expression, from, timezone) {
    // The parser reads an empty expression as every minute, but a timer without one has no schedule
    if (!expression)
        throw new Error("the expression is empty");
    return cron_parser_1.CronExpressionParser.parse(expression, {
        currentDate: new Date(from),
        tz: timezone || undefined,
        // Without a seed, H gets a new random value on every parse
        hashSeed: expression,
    });
}
/**
 * Returns the next execution time for a cron expression.
 * @param expression Cron expression.
 * @param from Starting Unix timestamp in milliseconds.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns The next matching Unix timestamp in milliseconds.
 */
function nextRun(expression, from, timezone) {
    return parse(expression, from, timezone).next().getTime();
}
/**
 * Returns upcoming execution times for a cron expression.
 * @param expression Cron expression.
 * @param from Starting Unix timestamp in milliseconds.
 * @param count Number of occurrences to return.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns Matching Unix timestamps in milliseconds, in chronological order.
 */
function nextRuns(expression, from, count, timezone) {
    const parsed = parse(expression, from, timezone);
    return Array.from({ length: count }, () => parsed.next().getTime());
}
/**
 * Counts missed cron occurrences, including the first one beyond the replay limit.
 * @param expression Cron expression.
 * @param from Previous deadline as a Unix timestamp in milliseconds.
 * @param limit Maximum number of occurrences to replay.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns Zero when replay is disabled, otherwise the number missed up to `limit + 1`.
 */
function missedRuns(expression, from, limit, timezone) {
    const now = Date.now();
    if (limit <= 0 || from > now)
        return 0;
    const parsed = parse(expression, from, timezone);
    let missed = 1;
    while (missed <= limit && parsed.next().getTime() <= now)
        missed++;
    return missed;
}
/**
 * Parses an expression without scheduling anything.
 * @param expression Cron expression.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns A validation error or null for a valid expression.
 */
function cronError(expression, timezone) {
    try {
        nextRun(expression, Date.now(), timezone);
        return null;
    }
    catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}
//# sourceMappingURL=cron.js.map