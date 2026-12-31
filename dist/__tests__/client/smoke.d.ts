export declare const green: (text: string) => string;
export declare const red: (text: string) => string;
export declare const yellow: (text: string) => string;
export declare const cyan: (text: string) => string;
export declare const grey: (text: string) => string;
export declare const bold: (text: string) => string;
export declare const SEEDED = "SMOKE:SEEDED";
export declare const PASS = "SMOKE:PASS";
export declare const FAIL = "SMOKE:FAIL";
/** Marks that start a check line, read back by the runner. */
export declare const CHECK_OK = "\u2713";
export declare const CHECK_FAILED = "\u2717";
export declare const TIMEOUT_NAME = "smoke-timeout";
export declare const INTERVAL_NAME = "smoke-interval";
export declare const OVERDUE_NAME = "smoke-overdue";
export declare const CRON_NAME = "smoke-cron";
export declare const PAUSED_NAME = "smoke-paused";
export declare const REPLY_NAME = "smoke-reply";
/** Stand-in channel and the message ID it returns, so the checks post nothing to Discord. */
export declare const CHANNEL = "100000000000000001";
export declare const MESSAGE = "100000000000000002";
/** Message ID that the stand-in interaction returns. A reply sent to the channel returns `MESSAGE` instead. */
export declare const REPLY = "100000000000000003";
export declare const SPEED: number;
/** Downtime between the two startups in milliseconds, already divided by `SMOKE_SPEED`. */
export declare const DOWNTIME: number;
/** Allows enough time for the downtime and the second login even at higher test speeds. */
export declare const TIMEOUT_DELAY: string;
export declare const INTERVAL_TICK: string;
/**
 * Interval in seconds between cron runs. A divisor of 60 keeps matches aligned with the minute boundary
 * for verification after restart.
 */
export declare const CRON_SECONDS: number;
export declare const CRON_EXPRESSION: string;
/** Short delay to verify that the countdown resumes only after the timer is resumed. */
export declare const PAUSED_DELAY: string;
/** Delay shorter than the downtime to produce an overdue timer. */
export declare const OVERDUE_DELAY: string;
/** Value captured before scheduling and checked after restart. */
export declare const CARRIED = "carried-across";
export declare const TOLERANCE = 3000;
export interface ISmokePlan {
    timeoutDueAt: number;
    overdueDueAt: number;
    seededAt: number;
}
export declare function readPlan(): ISmokePlan | null;
export declare function clearPlan(): void;
export declare const TIMEOUT_CODE = "$smokeReport[timeout]$let[sent;$sendMessage[100000000000000001;ForgeTimers restart check;true]]$smokeReport[sent:$get[sent]]";
export declare const SEED_CODE: string;
/** Code of the stand-in button press. Its timer is due during the downtime, so the second startup has to reply. */
export declare const PRESS_CODE: string;
/**
 * Checks the paused state after restart before testing whether the timer resumes.
 */
export declare const VERIFY_CODE: string;
/** Builds the command code that reports an event with its timer's name. */
export declare const eventCode: (event: string) => string;
/** Sends a message when the smoke timeout fires, from an event command without a target. */
export declare const EVENT_MESSAGE_CODE: string;
export declare const reports: Array<{
    label: string;
    at: number;
}>;
export declare function report(label: string): void;
export declare function runSmoke(plan: ISmokePlan | null): Promise<void>;
//# sourceMappingURL=smoke.d.ts.map