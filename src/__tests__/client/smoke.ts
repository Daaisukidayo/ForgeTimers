import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Database, TimerKind } from "../../structures"
import { config } from "dotenv"
config({ quiet: true })

const paint = (codes: string) => (text: string) => (process.env.NO_COLOR ? text : `\u001b[${codes}m${text}\u001b[0m`)

export const green = paint("32")
export const red = paint("31")
export const yellow = paint("33")
export const cyan = paint("36")
export const grey = paint("90")
export const bold = paint("1")

export const SEEDED = "SMOKE:SEEDED"
export const PASS = "SMOKE:PASS"
export const FAIL = "SMOKE:FAIL"

/** Marks that start a check line, read back by the runner. */
export const CHECK_OK = "✓"
export const CHECK_FAILED = "✗"

export const TIMEOUT_NAME = "smoke-timeout"
export const INTERVAL_NAME = "smoke-interval"
export const OVERDUE_NAME = "smoke-overdue"
export const CRON_NAME = "smoke-cron"
export const PAUSED_NAME = "smoke-paused"
export const REPLY_NAME = "smoke-reply"

/** Stand-in channel and the message ID it returns, so the checks post nothing to Discord. */
export const CHANNEL = "100000000000000001"
export const MESSAGE = "100000000000000002"

/** Message ID that the stand-in interaction returns. A reply sent to the channel returns `MESSAGE` instead. */
export const REPLY = "100000000000000003"

export const SPEED = Math.max(1, Number(process.env.SMOKE_SPEED ?? 2))

/** Time in milliseconds reserved for the second login, including possible Discord rate limits. */
const BOOT_BUDGET = Number(process.env.SMOKE_BOOT_BUDGET ?? 25_000)

/** Downtime between the two startups in milliseconds, already divided by `SMOKE_SPEED`. */
export const DOWNTIME = Math.round(Number(process.env.SMOKE_DOWNTIME ?? 25_000) / SPEED)

const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s`

/** Allows enough time for the downtime and the second login even at higher test speeds. */
export const TIMEOUT_DELAY = seconds(Math.max(60_000 / SPEED, DOWNTIME + BOOT_BUDGET))

export const INTERVAL_TICK = seconds(20_000 / SPEED)

/**
 * Interval in seconds between cron runs. A divisor of 60 keeps matches aligned with the minute boundary
 * for verification after restart.
 */
export const CRON_SECONDS = [30, 20, 15, 10, 5, 2, 1].find((n) => n <= Math.max(1, 20 / SPEED)) ?? 1

export const CRON_EXPRESSION = `*/${CRON_SECONDS} * * * * *`

/** Short delay to verify that the countdown resumes only after the timer is resumed. */
export const PAUSED_DELAY = seconds(Math.max(5_000, 10_000 / SPEED))

/** Delay shorter than the downtime to produce an overdue timer. */
export const OVERDUE_DELAY = seconds(Math.min(10_000 / SPEED, DOWNTIME * 0.4))

/** Value captured before scheduling and checked after restart. */
export const CARRIED = "carried-across"

export const TOLERANCE = 3000

const MARKER = join(process.cwd(), ".forgetimers-smoke.json")

export interface ISmokePlan {
    timeoutDueAt: number
    overdueDueAt: number
    seededAt: number
}

export function readPlan(): ISmokePlan | null {
    if (!existsSync(MARKER)) return null

    try {
        return JSON.parse(readFileSync(MARKER, "utf8")) as ISmokePlan
    } catch {
        return null
    }
}

export function clearPlan() {
    rmSync(MARKER, { force: true })
}

export const TIMEOUT_CODE = `$smokeReport[timeout]$let[sent;$sendMessage[${CHANNEL};ForgeTimers restart check;true]]$smokeReport[sent:$get[sent]]`

export const SEED_CODE =
    `$let[carried;${CARRIED}]` +
    `$setTimeout[${TIMEOUT_CODE};${TIMEOUT_DELAY};${TIMEOUT_NAME}]` +
    `$setTimeout[$smokeReport[overdue:$get[carried]];${OVERDUE_DELAY};${OVERDUE_NAME}]` +
    `$setInterval[$smokeReport[interval];${INTERVAL_TICK};${INTERVAL_NAME}]` +
    `$setCron[$smokeReport[cron];${CRON_EXPRESSION};${CRON_NAME}]` +
    `$setTimeout[$smokeReport[woken];${PAUSED_DELAY};${PAUSED_NAME}]$pauseTimer[timeout;${PAUSED_NAME}]` +
    `$smokeReport[seeded]`

/** Code of the stand-in button press. Its timer is due during the downtime, so the second startup has to reply. */
export const PRESS_CODE =
    `$setTimeout[$let[id;$interactionReply[ForgeTimers reply check;true]]$smokeReport[replied:$get[id]];${OVERDUE_DELAY};${REPLY_NAME}]` +
    `$smokeReport[pressed]`

/**
 * Checks the paused state after restart before testing whether the timer resumes.
 */
export const VERIFY_CODE =
    `$smokeReport[booted]` +
    `$smokeReport[still-held:$getTimer[timeout;${PAUSED_NAME};paused]]` +
    `$smokeReport[left-alone:$timerRunning[timeout;${PAUSED_NAME}]]` +
    `$smokeReport[let-go:$resumeTimer[timeout;${PAUSED_NAME}]]`

/** Builds the command code that reports an event with its timer's name. */
export const eventCode = (event: string) => `$smokeReport[event-${event}:$timerData[name]]`

/** Sends a message when the smoke timeout fires, from an event command without a target. */
export const EVENT_MESSAGE_CODE =
    `$if[$timerData[name]==${TIMEOUT_NAME};` +
    `$let[sent;$sendMessage[${CHANNEL};ForgeTimers event check;true]]$smokeReport[event-message:$get[sent]]]`

export const reports: Array<{ label: string; at: number }> = []

export function report(label: string) {
    reports.push({ label, at: Date.now() })
}

const bootedAt = Date.now()

// Labels can carry a value after a colon
const seen = (label: string, after = 0) =>
    reports.find((r) => (r.label === label || r.label.startsWith(`${label}:`)) && r.at >= after)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)))

export async function runSmoke(plan: ISmokePlan | null) {
    try {
        if (plan) await verify(plan)
        else await seed()
    } catch (err) {
        console.error(red(String(err instanceof Error ? err.stack : err)))
        console.log(red(FAIL))
        process.exit(1)
    }
}

async function seed() {
    const scheduled = await until(() => seen("seeded") && seen("pressed"), 30_000)
    if (!scheduled) throw new Error("The commands never scheduled the smoke timers.")

    const row = await Database.get(TimerKind.timeout, TIMEOUT_NAME)
    if (!row) throw new Error(`${TIMEOUT_NAME} was scheduled but never persisted.`)

    const overdue = await Database.get(TimerKind.timeout, OVERDUE_NAME)
    if (!overdue) throw new Error(`${OVERDUE_NAME} was scheduled but never persisted.`)

    const cron = await Database.get(TimerKind.cron, CRON_NAME)
    if (!cron) throw new Error(`${CRON_NAME} was scheduled but never persisted.`)
    if (cron.cron !== CRON_EXPRESSION) throw new Error(`${CRON_NAME} stored "${cron.cron}", not its expression.`)

    const held = await Database.get(TimerKind.timeout, PAUSED_NAME)
    if (!held) throw new Error(`${PAUSED_NAME} was scheduled but never persisted.`)
    if (!held.isPaused()) throw new Error(`${PAUSED_NAME} was paused, but its record does not say so.`)

    const announced = await until(() => seen(`event-timerStart:${TIMEOUT_NAME}`), 5_000)
    if (!announced) throw new Error(`${TIMEOUT_NAME} was scheduled, but timerStart never reached its command.`)

    writeFileSync(
        MARKER,
        JSON.stringify(
            { timeoutDueAt: row.fireAt, overdueDueAt: overdue.fireAt, seededAt: Date.now() } satisfies ISmokePlan,
            null,
            2
        ),
        "utf8"
    )

    console.log(grey(`due at ${new Date(row.fireAt).toISOString()}, ${Math.round(row.timeLeft() / 1000)}s from now`))
    console.log(cyan(SEEDED))
}

async function waitForTheBeat() {
    if (seen("interval", bootedAt)) return

    const beat = await Database.get(TimerKind.interval, INTERVAL_NAME)
    const untilTick = (beat?.fireAt ?? 0) - Date.now()
    if (untilTick <= 0) return

    console.log(grey(`waiting ${Math.round(untilTick / 1000)}s more for the interval's first tick`))
    await wait(untilTick + TOLERANCE)
}

/** Waits for the paused timer to run after the second startup resumes it. */
async function waitForTheWoken() {
    if (seen("woken", bootedAt)) return

    const held = await Database.get(TimerKind.timeout, PAUSED_NAME)
    const untilRun = (held?.fireAt ?? 0) - Date.now()
    if (untilRun <= 0) return

    console.log(grey(`waiting ${Math.round(untilRun / 1000)}s more for the timer that was let go of`))
    await wait(untilRun + TOLERANCE)
}

/** Waits for the cron's first run after the restart. */
async function waitForTheCron() {
    if (seen("cron", bootedAt)) return

    const due = await Database.get(TimerKind.cron, CRON_NAME)
    const untilRun = (due?.fireAt ?? 0) - Date.now()
    if (untilRun <= 0) return

    console.log(grey(`waiting ${Math.round(untilRun / 1000)}s more for the cron's next occurrence`))
    await wait(untilRun + TOLERANCE)
}

async function verify(plan: ISmokePlan) {
    const left = plan.timeoutDueAt - Date.now()
    console.log(grey(`waiting ${Math.round(left / 1000)}s for the deadline set before the restart`))

    await wait(left + TOLERANCE + 1000)
    await waitForTheBeat()
    await waitForTheCron()
    await waitForTheWoken()

    const fired = seen("timeout", bootedAt)
    const drift = fired ? fired.at - plan.timeoutDueAt : null
    const ticked = seen("interval", bootedAt)
    const row = await Database.get(TimerKind.timeout, TIMEOUT_NAME)

    const late = seen("overdue", bootedAt)
    const lateBy = late ? late.at - plan.overdueDueAt : null
    const carried = late?.label.split(":")[1]
    const overdueRow = await Database.get(TimerKind.timeout, OVERDUE_NAME)

    const ran = seen("cron", bootedAt)
    const cronRow = await Database.get(TimerKind.cron, CRON_NAME)

    // Verify alignment with the cron expression rather than a delay relative to startup
    const nextRun = cronRow ? new Date(cronRow.fireAt) : null
    const onTheBeat = !!nextRun && nextRun.getMilliseconds() === 0 && nextRun.getSeconds() % CRON_SECONDS === 0

    const stillHeld = seen("still-held", bootedAt)?.label.split(":")[1]
    const leftAlone = seen("left-alone", bootedAt)?.label.split(":")[1]
    const letGo = seen("let-go", bootedAt)?.label.split(":")[1]
    const woken = seen("woken", bootedAt)
    const heldRow = await Database.get(TimerKind.timeout, PAUSED_NAME)

    const restoreEvent = seen(`event-timerRestore:${TIMEOUT_NAME}`, bootedAt)
    const fireEvent = seen(`event-timerFire:${TIMEOUT_NAME}`, bootedAt)

    // The stand-in channel's message ID confirms that $sendMessage reached it
    const sent = seen("sent", bootedAt)?.label.split(":")[1]
    const eventSent = seen("event-message", bootedAt)?.label.split(":")[1]
    const replied = seen("replied", bootedAt)?.label.split(":")[1]

    const checks = [
        ["the timeout ran after the restart", !!fired],
        [`it ran on its original deadline (drift ${drift ?? "n/a"}ms)`, drift !== null && Math.abs(drift) <= TOLERANCE],
        ["the interval kept ticking", !!ticked],
        ["the held timer came back held", stillHeld === "true"],
        ["and the restart armed nothing for it", leftAlone === "false"],
        ["letting it go worked", letGo === "true"],
        ["and then it ran, with its record spent", !!woken && heldRow === null],
        ["the cron ran after the restart", !!ran],
        [
            `its next run came off the expression, not off a leftover gap (${nextRun?.toISOString() ?? "no row"})`,
            onTheBeat,
        ],
        ["the spent timeout was deleted", row === null],
        [`the timeout that came due while it was down ran (${lateBy ?? "n/a"}ms late)`, !!late],
        [`its variables came back with it (${carried ?? "nothing"})`, carried === CARRIED],
        ["it was deleted too", overdueRow === null],
        ["the restart reported the timer it picked up", !!restoreEvent],
        ["the run was reported as well", !!fireEvent],
        ["it sent its message", sent === MESSAGE],
        ["the event command sent one too", eventSent === MESSAGE],
        ["the timer from a button press replied to its interaction", replied === REPLY],
    ] as const

    for (const [what, ok] of checks) console.log(`${ok ? green(CHECK_OK) : red(CHECK_FAILED)} ${what}`)

    clearPlan()
    await Database.delete(TimerKind.timeout, TIMEOUT_NAME).catch(() => undefined)
    await Database.delete(TimerKind.timeout, OVERDUE_NAME).catch(() => undefined)
    await Database.delete(TimerKind.interval, INTERVAL_NAME).catch(() => undefined)
    await Database.delete(TimerKind.cron, CRON_NAME).catch(() => undefined)
    await Database.delete(TimerKind.timeout, PAUSED_NAME).catch(() => undefined)
    await Database.delete(TimerKind.timeout, REPLY_NAME).catch(() => undefined)

    const passed = checks.every(([, ok]) => ok)
    console.log(passed ? green(PASS) : red(FAIL))
    process.exit(passed ? 0 : 1)
}

async function until(condition: () => unknown, timeout: number) {
    const deadline = Date.now() + timeout

    while (Date.now() < deadline) {
        if (condition()) return true
        await wait(50)
    }

    return !!condition()
}
