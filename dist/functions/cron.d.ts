/**
 * Returns the next execution time for a cron expression.
 * @param expression Cron expression.
 * @param from Starting Unix timestamp in milliseconds.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns The next matching Unix timestamp in milliseconds.
 */
export declare function nextRun(expression: string, from: number, timezone?: string | null): number;
/**
 * Returns upcoming execution times for a cron expression.
 * @param expression Cron expression.
 * @param from Starting Unix timestamp in milliseconds.
 * @param count Number of occurrences to return.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns Matching Unix timestamps in milliseconds, in chronological order.
 */
export declare function nextRuns(expression: string, from: number, count: number, timezone?: string | null): number[];
/**
 * Counts missed cron occurrences, including the first one beyond the replay limit.
 * @param expression Cron expression.
 * @param from Previous deadline as a Unix timestamp in milliseconds.
 * @param limit Maximum number of occurrences to replay.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns Zero when replay is disabled, otherwise the number missed up to `limit + 1`.
 */
export declare function missedRuns(expression: string, from: number, limit: number, timezone?: string | null): number;
/**
 * Parses an expression without scheduling anything.
 * @param expression Cron expression.
 * @param timezone Time zone. Empty or null uses the process time zone.
 * @returns A validation error or null for a valid expression.
 */
export declare function cronError(expression: string, timezone?: string | null): string | null;
//# sourceMappingURL=cron.d.ts.map