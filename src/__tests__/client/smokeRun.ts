import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { stripVTControlCharacters } from "node:util"
import {
    bold,
    CHECK_FAILED,
    CHECK_OK,
    DOWNTIME,
    CRON_SECONDS,
    FAIL,
    green,
    grey,
    INTERVAL_TICK,
    OVERDUE_DELAY,
    PASS,
    red,
    SEEDED,
    SPEED,
    TIMEOUT_DELAY,
    yellow,
} from "./smoke"

const BOT = join(__dirname, "client.js")

const BOOT_TIMEOUT = 60_000
const VERIFY_TIMEOUT = 180_000

/** Prints all bot output as it arrives instead of only after a failure. */
const VERBOSE = process.env.SMOKE_VERBOSE === "1"

/** Redraws the current status in place, which only a terminal supports. */
const LIVE = !VERBOSE && process.stdout.isTTY

/** Storage backends for the two startups. Timers migrate if they differ. */
interface IScenario {
    /** Scenario name matched exactly by `SMOKE_ONLY`. */
    id: string
    label: string
    seed: string
    verify: string
}

const SCENARIOS: IScenario[] = [
    { id: "forgedb", label: "forgedb", seed: "forgedb", verify: "forgedb" },
    { id: "quorieldb", label: "quorieldb", seed: "quorieldb", verify: "quorieldb" },
    { id: "to-quorieldb", label: "forgedb → quorieldb", seed: "forgedb", verify: "quorieldb" },
    { id: "to-forgedb", label: "quorieldb → forgedb", seed: "quorieldb", verify: "forgedb" },
]

/** Output collected from both startups of a scenario. */
interface IRun {
    label: string
    startedAt: number
    status: string
    checks: Array<{ ok: boolean; what: string }>
    warnings: string[]
    log: string[]
}

interface IPhase {
    /** Sentinel the bot printed or null if it stopped without one. */
    matched: string | null
    code: number | null
    timedOut: boolean
}

const elapsed = (since: number) => {
    const total = Math.round((Date.now() - since) / 1000)
    return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`
}

function drawStatus(run: IRun) {
    // A wrapped line can't be cleared on the next redraw
    const text = `… ${run.label.padEnd(24)} ${elapsed(run.startedAt).padStart(6)}  ${run.status}`
    process.stdout.write(`\r\u001b[2K${grey(text.slice(0, process.stdout.columns - 1))}`)
}

function record(run: IRun, line: string) {
    if (VERBOSE) console.log(line)

    const text = stripVTControlCharacters(line).trim()
    if (text.startsWith(`${CHECK_OK} `) || text.startsWith(`${CHECK_FAILED} `)) {
        run.checks.push({ ok: text.startsWith(CHECK_OK), what: text.slice(2) })
        return
    }

    run.log.push(line)
    if (text.startsWith("waiting ")) run.status = text
    // Errors in timer code carry no ForgeTimers prefix
    if (text.includes("[ERROR]") || (text.includes("[WARN]") && text.includes("[ForgeTimers]"))) run.warnings.push(text)
}

/**
 * Runs the bot until it prints one of `sentinels` or exits on its own.
 * @param run Scenario that collects the output.
 * @param cwd Temporary folder shared by the two boots.
 * @param env Environment overrides for the child process.
 * @param label Phase name for the log.
 * @param sentinels Lines that end the phase.
 * @param timeout Maximum phase duration in milliseconds.
 * @param killOnMatch Stop the bot on a match instead of waiting for it to exit.
 */
function phase(
    run: IRun,
    cwd: string,
    env: Record<string, string>,
    label: string,
    sentinels: string[],
    timeout: number,
    killOnMatch: boolean
) {
    return new Promise<IPhase>((resolve) => {
        run.status = label
        record(run, bold(`${run.label}: ${label}`))

        const bot = spawn(process.execPath, [BOT], {
            cwd,
            env: {
                ...process.env,
                SMOKE_MIGRATE_FROM: "",
                // Node warns when both color variables are set
                ...(process.env.NO_COLOR ? {} : { FORCE_COLOR: "1" }),
                SMOKE: "1",
                SMOKE_SPEED: String(SPEED),
                ...env,
            },
            stdio: ["ignore", "pipe", "pipe"],
        })

        let matched: string | null = null
        let timedOut = false
        let settled = false

        const done = (code: number | null) => {
            if (settled) return
            settled = true
            clearTimeout(guard)
            resolve({ matched, code, timedOut })
        }

        const guard = setTimeout(() => {
            timedOut = true
            stop()
        }, timeout)

        function stop() {
            if (bot.exitCode !== null) return
            bot.kill()
            // Force termination if the child ignores the shutdown request
            setTimeout(() => bot.kill("SIGKILL"), 5000).unref()
        }

        function read(line: string) {
            record(run, line)

            const found = sentinels.find((s) => line.includes(s))
            if (!found || matched) return

            matched = found
            if (killOnMatch) stop()
        }

        for (const stream of [bot.stdout, bot.stderr]) {
            // A line may span two output chunks
            let rest = ""

            stream.setEncoding("utf8")
            stream.on("data", (chunk: string) => {
                const lines = (rest + chunk).split(/\r?\n/)
                rest = lines.pop() ?? ""
                lines.forEach(read)
            })
            stream.on("end", () => {
                if (rest) read(rest)
            })
        }

        // Unlike "exit", "close" waits for the remaining output
        bot.on("close", (code) => done(code))
        bot.on("error", (err) => {
            record(run, red(String(err instanceof Error ? err.stack : err)))
            done(1)
        })
    })
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Schedules on one boot and checks on the next.
 * @param scenario Scenario to run in its own temporary folder.
 * @returns Whether the scenario passed.
 */
async function check(scenario: IScenario) {
    const run: IRun = {
        label: scenario.label,
        startedAt: Date.now(),
        status: "",
        checks: [],
        warnings: [],
        log: [],
    }

    const folder = mkdtempSync(join(tmpdir(), "forgetimers-smoke-"))
    const redraw = LIVE ? setInterval(() => drawStatus(run), 250) : undefined
    let problem: string | null
    try {
        problem = await runScenario(run, scenario, folder)
    } finally {
        clearInterval(redraw)
        if (LIVE) process.stdout.write("\r\u001b[2K")
        rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    }

    printResult(run, problem)
    return !problem
}

function printResult(run: IRun, problem: string | null) {
    const failed = run.checks.filter(({ ok }) => !ok)
    const total = run.checks.length
    const count = failed.length ? `${total - failed.length}/${total} checks` : `${total} checks`
    const drift = run.checks.map(({ what }) => /drift -?\d+ms/.exec(what)?.[0]).find(Boolean) ?? ""

    const mark = problem ? red(CHECK_FAILED) : green(CHECK_OK)
    const details = `${count.padEnd(14)} ${elapsed(run.startedAt).padStart(6)}   ${drift}`.trimEnd()
    console.log(`${mark} ${run.label.padEnd(24)} ${grey(details)}`)

    if (problem) console.log(red(`    ${problem}`))
    for (const { what } of failed) console.log(`    ${red(CHECK_FAILED)} ${what}`)
    if (VERBOSE) return

    if (!problem) {
        for (const line of run.warnings) console.log(yellow(`    ${line}`))
        return
    }

    console.log(grey("    --- bot output ---"))
    for (const line of run.log) console.log(`    ${line}`)
}

/** Returns what went wrong or null if the scenario passed. */
async function runScenario(run: IRun, scenario: IScenario, folder: string) {
    const first = await phase(run, folder, { SMOKE_STORAGE: scenario.seed }, "scheduling", [SEEDED], BOOT_TIMEOUT, true)
    if (first.matched !== SEEDED) {
        return first.timedOut
            ? `Scheduling timed out after ${BOOT_TIMEOUT / 1000}s.`
            : "The bot never scheduled its timers, so there is nothing to restart into."
    }

    run.status = `staying down ${Math.round(DOWNTIME / 1000)}s`
    record(run, grey(run.status))
    await wait(DOWNTIME)

    // Migrate before restoration when the backend changes
    const moving = scenario.seed !== scenario.verify
    const env: Record<string, string> = { SMOKE_STORAGE: scenario.verify }
    if (moving) env.SMOKE_MIGRATE_FROM = scenario.seed

    const label = moving ? "migrating and verifying" : "verifying"
    const second = await phase(run, folder, env, label, [PASS, FAIL], VERIFY_TIMEOUT, false)
    if (second.matched === PASS && second.code === 0) return null

    if (second.timedOut) return `The restart check timed out after ${VERIFY_TIMEOUT / 1000}s.`
    return second.matched === FAIL ? "The restart check failed." : "The bot stopped before it could report."
}

async function main() {
    // Run every scenario unless SMOKE_ONLY selects some
    const only = process.env.SMOKE_ONLY?.split(",")
        .map((id) => id.trim())
        .filter(Boolean)

    const wanted = only?.length ? only : SCENARIOS.map((s) => s.id)
    const scenarios = SCENARIOS.filter((s) => wanted.includes(s.id))

    if (!scenarios.length) {
        console.error(
            red(`No scenario called "${wanted.join(", ")}". Pick from: ${SCENARIOS.map((s) => s.id).join(", ")}`)
        )
        process.exit(1)
    }

    console.log(
        grey(
            `smoke x${SPEED}: ${TIMEOUT_DELAY} deadline, ${INTERVAL_TICK} tick, ${CRON_SECONDS}s cron, ` +
                `${OVERDUE_DELAY} overdue, ${Math.round(DOWNTIME / 1000)}s down, ` +
                `${scenarios.length} of ${SCENARIOS.length} scenarios\n`
        )
    )

    const startedAt = Date.now()
    let failed = 0

    for (const scenario of scenarios) {
        if (!(await check(scenario))) failed++
    }

    const passed = `${scenarios.length - failed} passed`
    console.log(`\n${failed ? red(`${passed}, ${failed} failed`) : green(passed)} ${grey(`in ${elapsed(startedAt)}`)}`)

    process.exit(failed ? 1 : 0)
}

void main()
