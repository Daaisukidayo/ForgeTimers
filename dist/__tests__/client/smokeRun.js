"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_child_process_1 = require("node:child_process");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const smoke_1 = require("./smoke");
const BOT = (0, node_path_1.join)(__dirname, "client.js");
const BOOT_TIMEOUT = 60_000;
const VERIFY_TIMEOUT = 180_000;
/** Prints all bot output as it arrives instead of only after a failure. */
const VERBOSE = process.env.SMOKE_VERBOSE === "1";
/** Redraws the current status in place, which only a terminal supports. */
const LIVE = !VERBOSE && process.stdout.isTTY;
const SCENARIOS = [
    { id: "forgedb", label: "forgedb", seed: "forgedb", verify: "forgedb" },
    { id: "quorieldb", label: "quorieldb", seed: "quorieldb", verify: "quorieldb" },
    { id: "to-quorieldb", label: "forgedb → quorieldb", seed: "forgedb", verify: "quorieldb" },
    { id: "to-forgedb", label: "quorieldb → forgedb", seed: "quorieldb", verify: "forgedb" },
];
const elapsed = (since) => {
    const total = Math.round((Date.now() - since) / 1000);
    return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
};
function drawStatus(run) {
    // A wrapped line can't be cleared on the next redraw
    const text = `… ${run.label.padEnd(24)} ${elapsed(run.startedAt).padStart(6)}  ${run.status}`;
    process.stdout.write(`\r\u001b[2K${(0, smoke_1.grey)(text.slice(0, process.stdout.columns - 1))}`);
}
function record(run, line) {
    if (VERBOSE)
        console.log(line);
    const text = (0, node_util_1.stripVTControlCharacters)(line).trim();
    if (text.startsWith(`${smoke_1.CHECK_OK} `) || text.startsWith(`${smoke_1.CHECK_FAILED} `)) {
        run.checks.push({ ok: text.startsWith(smoke_1.CHECK_OK), what: text.slice(2) });
        return;
    }
    run.log.push(line);
    if (text.startsWith("waiting "))
        run.status = text;
    // Errors in timer code carry no ForgeTimers prefix
    if (text.includes("[ERROR]") || (text.includes("[WARN]") && text.includes("[ForgeTimers]")))
        run.warnings.push(text);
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
function phase(run, cwd, env, label, sentinels, timeout, killOnMatch) {
    return new Promise((resolve) => {
        run.status = label;
        record(run, (0, smoke_1.bold)(`${run.label}: ${label}`));
        const bot = (0, node_child_process_1.spawn)(process.execPath, [BOT], {
            cwd,
            env: {
                ...process.env,
                SMOKE_MIGRATE_FROM: "",
                // Node warns when both color variables are set
                ...(process.env.NO_COLOR ? {} : { FORCE_COLOR: "1" }),
                SMOKE: "1",
                SMOKE_SPEED: String(smoke_1.SPEED),
                ...env,
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        let matched = null;
        let timedOut = false;
        let settled = false;
        const done = (code) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(guard);
            resolve({ matched, code, timedOut });
        };
        const guard = setTimeout(() => {
            timedOut = true;
            stop();
        }, timeout);
        function stop() {
            if (bot.exitCode !== null)
                return;
            bot.kill();
            // Force termination if the child ignores the shutdown request
            setTimeout(() => bot.kill("SIGKILL"), 5000).unref();
        }
        function read(line) {
            record(run, line);
            const found = sentinels.find((s) => line.includes(s));
            if (!found || matched)
                return;
            matched = found;
            if (killOnMatch)
                stop();
        }
        for (const stream of [bot.stdout, bot.stderr]) {
            // A line may span two output chunks
            let rest = "";
            stream.setEncoding("utf8");
            stream.on("data", (chunk) => {
                const lines = (rest + chunk).split(/\r?\n/);
                rest = lines.pop() ?? "";
                lines.forEach(read);
            });
            stream.on("end", () => {
                if (rest)
                    read(rest);
            });
        }
        // Unlike "exit", "close" waits for the remaining output
        bot.on("close", (code) => done(code));
        bot.on("error", (err) => {
            record(run, (0, smoke_1.red)(String(err instanceof Error ? err.stack : err)));
            done(1);
        });
    });
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Schedules on one boot and checks on the next.
 * @param scenario Scenario to run in its own temporary folder.
 * @returns Whether the scenario passed.
 */
async function check(scenario) {
    const run = {
        label: scenario.label,
        startedAt: Date.now(),
        status: "",
        checks: [],
        warnings: [],
        log: [],
    };
    const folder = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), "forgetimers-smoke-"));
    const redraw = LIVE ? setInterval(() => drawStatus(run), 250) : undefined;
    let problem;
    try {
        problem = await runScenario(run, scenario, folder);
    }
    finally {
        clearInterval(redraw);
        if (LIVE)
            process.stdout.write("\r\u001b[2K");
        (0, node_fs_1.rmSync)(folder, { recursive: true, force: true, maxRetries: 5 });
    }
    printResult(run, problem);
    return !problem;
}
function printResult(run, problem) {
    const failed = run.checks.filter(({ ok }) => !ok);
    const total = run.checks.length;
    const count = failed.length ? `${total - failed.length}/${total} checks` : `${total} checks`;
    const drift = run.checks.map(({ what }) => /drift -?\d+ms/.exec(what)?.[0]).find(Boolean) ?? "";
    const mark = problem ? (0, smoke_1.red)(smoke_1.CHECK_FAILED) : (0, smoke_1.green)(smoke_1.CHECK_OK);
    const details = `${count.padEnd(14)} ${elapsed(run.startedAt).padStart(6)}   ${drift}`.trimEnd();
    console.log(`${mark} ${run.label.padEnd(24)} ${(0, smoke_1.grey)(details)}`);
    if (problem)
        console.log((0, smoke_1.red)(`    ${problem}`));
    for (const { what } of failed)
        console.log(`    ${(0, smoke_1.red)(smoke_1.CHECK_FAILED)} ${what}`);
    if (VERBOSE)
        return;
    if (!problem) {
        for (const line of run.warnings)
            console.log((0, smoke_1.yellow)(`    ${line}`));
        return;
    }
    console.log((0, smoke_1.grey)("    --- bot output ---"));
    for (const line of run.log)
        console.log(`    ${line}`);
}
/** Returns what went wrong or null if the scenario passed. */
async function runScenario(run, scenario, folder) {
    const first = await phase(run, folder, { SMOKE_STORAGE: scenario.seed }, "scheduling", [smoke_1.SEEDED], BOOT_TIMEOUT, true);
    if (first.matched !== smoke_1.SEEDED) {
        return first.timedOut
            ? `Scheduling timed out after ${BOOT_TIMEOUT / 1000}s.`
            : "The bot never scheduled its timers, so there is nothing to restart into.";
    }
    run.status = `staying down ${Math.round(smoke_1.DOWNTIME / 1000)}s`;
    record(run, (0, smoke_1.grey)(run.status));
    await wait(smoke_1.DOWNTIME);
    // Migrate before restoration when the backend changes
    const moving = scenario.seed !== scenario.verify;
    const env = { SMOKE_STORAGE: scenario.verify };
    if (moving)
        env.SMOKE_MIGRATE_FROM = scenario.seed;
    const label = moving ? "migrating and verifying" : "verifying";
    const second = await phase(run, folder, env, label, [smoke_1.PASS, smoke_1.FAIL], VERIFY_TIMEOUT, false);
    if (second.matched === smoke_1.PASS && second.code === 0)
        return null;
    if (second.timedOut)
        return `The restart check timed out after ${VERIFY_TIMEOUT / 1000}s.`;
    return second.matched === smoke_1.FAIL ? "The restart check failed." : "The bot stopped before it could report.";
}
async function main() {
    // Run every scenario unless SMOKE_ONLY selects some
    const only = process.env.SMOKE_ONLY?.split(",")
        .map((id) => id.trim())
        .filter(Boolean);
    const wanted = only?.length ? only : SCENARIOS.map((s) => s.id);
    const scenarios = SCENARIOS.filter((s) => wanted.includes(s.id));
    if (!scenarios.length) {
        console.error((0, smoke_1.red)(`No scenario called "${wanted.join(", ")}". Pick from: ${SCENARIOS.map((s) => s.id).join(", ")}`));
        process.exit(1);
    }
    console.log((0, smoke_1.grey)(`smoke x${smoke_1.SPEED}: ${smoke_1.TIMEOUT_DELAY} deadline, ${smoke_1.INTERVAL_TICK} tick, ${smoke_1.CRON_SECONDS}s cron, ` +
        `${smoke_1.OVERDUE_DELAY} overdue, ${Math.round(smoke_1.DOWNTIME / 1000)}s down, ` +
        `${scenarios.length} of ${SCENARIOS.length} scenarios\n`));
    const startedAt = Date.now();
    let failed = 0;
    for (const scenario of scenarios) {
        if (!(await check(scenario)))
            failed++;
    }
    const passed = `${scenarios.length - failed} passed`;
    console.log(`\n${failed ? (0, smoke_1.red)(`${passed}, ${failed} failed`) : (0, smoke_1.green)(passed)} ${(0, smoke_1.grey)(`in ${elapsed(startedAt)}`)}`);
    process.exit(failed ? 1 : 0);
}
void main();
//# sourceMappingURL=smokeRun.js.map