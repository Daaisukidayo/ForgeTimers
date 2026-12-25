"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const cron_1 = require("../functions/cron");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
/** A cron expression that runs every second. */
const EVERY_SECOND = "* * * * * *";
/** Creates a one-second cron with a deadline `secondsAgo` seconds in the past. */
function overdueCron(name, secondsAgo) {
    const timer = new harness_1.Timer({
        name,
        kind: harness_1.TimerKind.cron,
        code: "$testMark[caught-up]",
        cron: EVERY_SECOND,
        channelID: "chan-1",
    });
    timer.fireAt = Date.now() - secondsAgo * 1000;
    return timer;
}
(0, node_test_1.describe)("$setCron", () => {
    (0, node_test_1.it)("stores the expression rather than a duration", async () => {
        await (0, harness_1.run)(harness, "$setCron[$testMark[ran];0 9 * * 1-5;daily]");
        const row = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily"));
        strict_1.default.ok(row, "no row was written");
        strict_1.default.equal(row.cron, "0 9 * * 1-5");
        strict_1.default.equal(row.duration, 0, "a cron keeps no gap");
        strict_1.default.ok(row.fireAt > Date.now(), "its first run has to come from the expression");
    });
    (0, node_test_1.it)("reads the expression in the zone it was given", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;moscow;Europe/Moscow]");
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;utc;UTC]");
        const moscow = (await harness_1.Database.get(harness_1.TimerKind.cron, "moscow"));
        const utc = (await harness_1.Database.get(harness_1.TimerKind.cron, "utc"));
        strict_1.default.equal(moscow.timezone, "Europe/Moscow");
        strict_1.default.notEqual(moscow.fireAt, utc.fireAt, "09:00 in Moscow is not 09:00 in UTC");
    });
    (0, node_test_1.it)("falls back to the context's zone when the slot is left empty, not to a zone named nothing", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;blank;;false]");
        const row = await harness_1.Database.get(harness_1.TimerKind.cron, "blank");
        strict_1.default.ok(row, "leaving the zone out to reach a later argument threw the whole call away");
        strict_1.default.equal(row.timezone, "UTC", "an unnamed zone has to be written down, or a rehost moves the cron");
    });
    (0, node_test_1.it)("refuses an expression it cannot read, before anything is stored", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;not a cron;bad]");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.cron, "bad"), null, "a bad expression must not reach the database");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerExists[cron;bad]"), "false");
    });
    (0, node_test_1.it)("refuses an empty expression, which the parser reads as every minute", async () => {
        strict_1.default.equal(await (0, harness_1.run)(harness, "$setCron[x;;hollow]"), null);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.cron, "hollow"), null);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$cronNext[;1]"), null);
        strict_1.default.throws(() => new harness_1.Timer({ kind: harness_1.TimerKind.cron, name: "hollow", cron: "" }), /empty/);
    });
    (0, node_test_1.it)("runs on the expression, and keeps running", async () => {
        await (0, harness_1.run)(harness, `$setCron[$testMark[tick];${EVERY_SECOND};beat]`);
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 2, 4000), `it ticked ${harness_1.marks.length} times`);
    });
    (0, node_test_1.it)("moves its own deadline on rather than drifting", async () => {
        await (0, harness_1.run)(harness, `$setCron[$testMark[tick];${EVERY_SECOND};beat]`);
        const first = (await harness_1.Database.get(harness_1.TimerKind.cron, "beat")).fireAt;
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 1, 3000), "it never ticked");
        await (0, harness_1.waitFor)(async () => ((await harness_1.Database.get(harness_1.TimerKind.cron, "beat"))?.fireAt ?? 0) > first, 3000);
        const next = (await harness_1.Database.get(harness_1.TimerKind.cron, "beat")).fireAt;
        strict_1.default.ok(next > first, "the stored deadline never moved");
        strict_1.default.equal((next - first) % 1000, 0, "it landed off the expression's own beat");
    });
});
(0, node_test_1.it)("requires a whole number of cron occurrences", async () => {
    strict_1.default.ok(!/^\d/.test(String(await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;1.8]"))));
});
(0, node_test_1.describe)("$cronNext", () => {
    (0, node_test_1.it)("keeps the time that H picks for an expression", () => {
        const first = (0, cron_1.nextRun)("H H * * *", Date.now(), "UTC");
        for (let day = 1, last = first; day <= 5; day++) {
            const next = (0, cron_1.nextRun)("H H * * *", last, "UTC");
            strict_1.default.equal(next - last, 86_400_000);
            last = next;
        }
    });
    (0, node_test_1.it)("lists the next occurrences in order", async () => {
        const listed = (await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;3;UTC]")).split(", ").map(Number);
        strict_1.default.equal(listed.length, 3);
        strict_1.default.equal(listed[0], (0, cron_1.nextRun)("0 9 * * *", Date.now(), "UTC"));
        strict_1.default.equal(listed[1] - listed[0], 86_400_000, "a daily expression comes round a day apart");
        strict_1.default.equal(listed[2] - listed[1], 86_400_000);
    });
    (0, node_test_1.it)("gives one by default, joined by the separator asked for", async () => {
        const one = (await (0, harness_1.run)(harness, "$cronNext[0 9 * * *]"));
        strict_1.default.ok(/^\d+$/.test(one), `expected one timestamp, got ${one}`);
        const two = (await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;2;;|]"));
        strict_1.default.equal(two.split("|").length, 2);
    });
    (0, node_test_1.it)("refuses an expression it cannot read", async () => {
        strict_1.default.ok(!/^\d/.test(String(await (0, harness_1.run)(harness, "$cronNext[banana]"))), "it listed times for nonsense");
    });
    (0, node_test_1.it)("answers with an error $try can catch when a later occurrence is out of reach", async () => {
        // A fifth Monday in February requires a leap year starting February on a Monday
        const rare = "0 0 * 2 1#5";
        strict_1.default.match(String(await (0, harness_1.run)(harness, `$cronNext[${rare};1;UTC]`)), /^\d+$/);
        await (0, harness_1.run)(harness, `$try[$cronNext[${rare};2;UTC];$testMark[$env[why]];why]$testMark[went on]`);
        strict_1.default.match(harness_1.marks[0] ?? "", /loop limit/);
        strict_1.default.equal(harness_1.marks[1], "went on");
    });
    (0, node_test_1.it)("refuses a count it could never finish listing", async () => {
        strict_1.default.ok(!/^\d/.test(String(await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;Infinity]"))), "it listed endless times");
    });
    (0, node_test_1.it)("refuses a count long enough to hold up the bot, and takes the longest one allowed", async () => {
        strict_1.default.ok(!/^\d/.test(String(await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;51]"))), "it listed 51 times");
        const most = (await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;50]"));
        strict_1.default.equal(most.split(", ").length, 50);
    });
    (0, node_test_1.it)("refuses a count below one rather than answering nothing", async () => {
        for (const count of ["0", "-3"]) {
            strict_1.default.equal(await (0, harness_1.run)(harness, `$cronNext[0 9 * * *;${count}]`), null, `${count} went through`);
        }
    });
    (0, node_test_1.it)("gives one when the count is skipped over for the zone", async () => {
        strict_1.default.match(String(await (0, harness_1.run)(harness, "$cronNext[0 9 * * *;;UTC]")), /^\d+$/);
    });
});
(0, node_test_1.describe)("reading a cron back", () => {
    (0, node_test_1.it)("hands back the expression and the zone it was given", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * 1-5;daily;Europe/Moscow]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$getTimer[cron;daily;cron]"), "0 9 * * 1-5");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$getTimer[cron;daily;timezone]"), "Europe/Moscow");
    });
    (0, node_test_1.it)("says nothing for a timeout, which keeps to a gap and has no expression", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;later]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$getTimer[timeout;later;cron]"), "");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$getTimer[timeout;later;timezone]"), "");
    });
});
(0, node_test_1.describe)("a cron across a change of the clocks", () => {
    const ZONE = "America/New_York";
    /** Local times of upcoming occurrences in the specified time zone. */
    const localRuns = (expression, from, count = 3) => {
        const hits = [];
        let at = Date.parse(from);
        for (let i = 0; i < count; i++) {
            at = (0, cron_1.nextRun)(expression, at, ZONE);
            hits.push(new Date(at).toLocaleString("sv-SE", { timeZone: ZONE }));
        }
        return hits;
    };
    (0, node_test_1.it)("runs the hour the clocks skip over, rather than missing that day", () => {
        // Clocks in New York skip 02:00 when daylight saving time starts
        strict_1.default.deepEqual(localRuns("0 2 * * *", "2027-03-13T12:00:00Z"), [
            "2027-03-14 03:00:00",
            "2027-03-15 02:00:00",
            "2027-03-16 02:00:00",
        ]);
    });
    (0, node_test_1.it)("runs the hour the clocks repeat only once", () => {
        // 01:00 occurs twice when daylight saving time ends
        strict_1.default.deepEqual(localRuns("0 1 * * *", "2027-11-06T12:00:00Z"), [
            "2027-11-07 01:00:00",
            "2027-11-08 01:00:00",
            "2027-11-09 01:00:00",
        ]);
    });
    (0, node_test_1.it)("keeps to the wall clock either side, which is the whole point of a zone", () => {
        const spring = localRuns("0 9 * * *", "2027-03-12T12:00:00Z", 4);
        strict_1.default.ok(spring.every((at) => at.endsWith("09:00:00")), `nine in the morning drifted: ${spring}`);
    });
});
(0, node_test_1.describe)("$clearCron", () => {
    (0, node_test_1.it)("stops it and forgets the row", async () => {
        await (0, harness_1.run)(harness, `$setCron[$testMark[tick];${EVERY_SECOND};beat]`);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearCron[beat]"), "true");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.cron, "beat"), null);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerExists[cron;beat]"), "false");
        harness_1.marks.length = 0;
        strict_1.default.equal(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 1500), false, "a cleared cron kept ticking");
    });
    (0, node_test_1.it)("says no for a name nothing was scheduled under", async () => {
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearCron[never]"), "false");
    });
});
(0, node_test_1.describe)("a cron across a restart", () => {
    (0, node_test_1.it)("is picked back up and keeps its expression", async () => {
        await harness_1.Database.set(new harness_1.Timer({
            name: "daily",
            kind: harness_1.TimerKind.cron,
            code: "$testMark[ran]",
            cron: "0 9 * * *",
            timezone: "UTC",
            channelID: "chan-1",
        }));
        await harness.ready();
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerRunning[cron;daily]"), "true", "it was never re-armed");
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).cron, "0 9 * * *");
    });
    (0, node_test_1.it)("keeps its variables even if its name was blank", async () => {
        await (0, harness_1.run)(harness, `$let[word;kept]$setCron[$testMark[$get[word]-$timerData[kind]];${EVERY_SECOND};$get[missing]]`);
        strict_1.default.ok(await (0, harness_1.marked)("kept-cron"), "it could not read its own timer");
        harness.disarm();
        harness_1.marks.length = 0;
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("kept-cron"), "the restart cost it its variables");
    });
    (0, node_test_1.it)("is thrown away when its expression no longer reads, rather than throwing on its first tick", async () => {
        const stored = new harness_1.Timer({
            name: "rotten",
            kind: harness_1.TimerKind.cron,
            code: "$testMark[ran]",
            cron: "0 9 * * *",
            channelID: "chan-1",
        });
        // Simulate a stored expression rejected by a stricter parser
        stored.cron = "garbage";
        await harness_1.Database.set(stored);
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.cron, "rotten"), null, "an unreadable cron must be dropped");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerExists[cron;rotten]"), "false");
    });
    (0, node_test_1.it)("is thrown away when its expression is missing, rather than spinning on a zero gap", async () => {
        const hollow = new harness_1.Timer({ name: "hollow", kind: harness_1.TimerKind.timeout, duration: 0, channelID: "chan-1" });
        hollow.kind = harness_1.TimerKind.cron;
        hollow.id = harness_1.Timer.idOf(harness_1.TimerKind.cron, "hollow");
        await harness_1.Database.set(hollow);
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.cron, "hollow"), null, "a cron with no expression must be dropped");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerExists[cron;hollow]"), "false");
    });
    (0, node_test_1.it)("replays nothing by default", async () => {
        await harness_1.Database.set(overdueCron("quiet", 10));
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, [], "restoredTicksLimit defaults to 0");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerRunning[cron;quiet]"), "true", "but it still resumes");
    });
    (0, node_test_1.it)("replays what it slept through, up to the limit", async () => {
        harness.ext.options.cronConfig = { restoredTicksLimit: 3 };
        await harness_1.Database.set(overdueCron("busy", 10));
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 3, 3000), `replayed ${harness_1.marks.length} of the 3 allowed`);
        strict_1.default.equal(harness_1.marks.length, 3, `it ran past its limit: ${harness_1.marks.length}`);
    });
    (0, node_test_1.it)("replays on the limit its own call set, over whatever cronConfig says", async () => {
        harness.ext.options.cronConfig = { restoredTicksLimit: 0 };
        const timer = overdueCron("busy", 10);
        timer.config = { restoredTicksLimit: 2 };
        await harness_1.Database.set(timer);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 2, 3000), `the config's 0 won: replayed ${harness_1.marks.length}`);
        strict_1.default.equal(harness_1.marks.length, 2, `it ran past its own limit: ${harness_1.marks.length}`);
    });
    (0, node_test_1.it)("counts no further than the limit, however long it was down", async () => {
        // Stop at the replay limit instead of scanning all 86,400 occurrences
        const day = overdueCron("ancient", 86_400);
        const started = Date.now();
        // Count one extra occurrence to detect an exceeded limit
        strict_1.default.equal(day.missedTicks(2), 3, "it counted past what anything would replay");
        strict_1.default.ok(Date.now() - started < 500, "counting took long enough to be walking the whole day");
    });
    (0, node_test_1.it)("comes back on its next occurrence after a pause, not on what was left of a gap", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;daily;UTC]");
        const due = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).fireAt;
        await (0, harness_1.run)(harness, "$pauseTimer[cron;daily]");
        await (0, harness_1.run)(harness, "$resumeTimer[cron;daily]");
        const woken = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).fireAt;
        strict_1.default.equal(new Date(woken).getUTCHours(), 9, `it woke at ${new Date(woken).toISOString()}, not at 09:00`);
        strict_1.default.equal(woken, due, "nothing moved on, so it should still be the same occurrence");
    });
    (0, node_test_1.it)("refuses a duration, since a gap is not a schedule it could keep", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;daily;UTC]");
        const due = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).fireAt;
        strict_1.default.notEqual(await (0, harness_1.run)(harness, "$rescheduleTimer[cron;daily;30m]"), "true");
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).fireAt, due, "its schedule was moved anyway");
    });
    (0, node_test_1.it)("takes a new expression, keeping everything it was scheduled with", async () => {
        await (0, harness_1.run)(harness, "$setCron[$testMark[ran];0 9 * * *;daily;UTC]");
        const before = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily"));
        strict_1.default.equal(await (0, harness_1.run)(harness, "$rescheduleTimer[cron;daily;0 17 * * *]"), "true");
        const after = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily"));
        strict_1.default.equal(after.cron, "0 17 * * *");
        strict_1.default.equal(new Date(after.fireAt).getUTCHours(), 17, "its next run did not come off the new expression");
        strict_1.default.equal(after.timezone, "UTC", "the zone it was given should survive being left out");
        strict_1.default.equal(after.code, before.code, "it was rebuilt instead of moved");
        strict_1.default.equal(after.channelID, before.channelID, "it lost the channel it answers in");
    });
    (0, node_test_1.it)("takes a new zone alongside the expression", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;daily;UTC]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$rescheduleTimer[cron;daily;0 9 * * *;Europe/Moscow]"), "true");
        const moved = (await harness_1.Database.get(harness_1.TimerKind.cron, "daily"));
        strict_1.default.equal(moved.timezone, "Europe/Moscow");
        strict_1.default.notEqual(new Date(moved.fireAt).getUTCHours(), 9, "09:00 in Moscow is not 09:00 in UTC");
    });
    (0, node_test_1.it)("refuses an expression it cannot read, leaving the old one alone", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;daily;UTC]");
        for (const expression of ["not a cron", ""]) {
            strict_1.default.notEqual(await (0, harness_1.run)(harness, `$rescheduleTimer[cron;daily;${expression}]`), "true");
            strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).cron, "0 9 * * *");
        }
    });
    (0, node_test_1.it)("refuses one the manager is handed directly, without standing the cron down first", async () => {
        await (0, harness_1.run)(harness, "$setCron[x;0 9 * * *;daily;UTC]");
        // Direct callers bypass native argument validation
        for (const expression of ["garbage", ""]) {
            strict_1.default.equal(await harness.ext.timersManager.rescheduleCron("daily", expression), false);
        }
        strict_1.default.equal((await harness_1.Database.get(harness_1.TimerKind.cron, "daily")).cron, "0 9 * * *");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$timerRunning[cron;daily]"), "true", "it was cancelled by a refused call");
    });
    (0, node_test_1.it)("can be paused and resumed like any other kind", async () => {
        await (0, harness_1.run)(harness, `$setCron[$testMark[tick];${EVERY_SECOND};beat]`);
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[cron;beat]"), "true");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$getTimer[cron;beat;paused]"), "true");
        harness_1.marks.length = 0;
        strict_1.default.equal(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 1500), false, "a paused cron kept ticking");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$resumeTimer[cron;beat]"), "true");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 4000), "it never ticked again");
    });
});
//# sourceMappingURL=cron.test.js.map