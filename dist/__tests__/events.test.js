"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const types_1 = require("../types");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted), {
    options: { events: Object.values(types_1.TimerEvent), timeoutConfig: { maxOverdue: 1000 } },
    setup: (booted) => {
        for (const event of Object.values(types_1.TimerEvent)) {
            booted.ext.commands.add({ type: event, code: `$testMark[${event}:$timerData[name]:$timerData[kind]]` });
        }
        booted.ext.commands.add({ type: types_1.TimerEvent.timerDrop, code: "$testMark[why:$eventData[dropReason]]" });
        booted.ext.commands.add({ type: types_1.TimerEvent.timerDrop, code: "$testMark[all:$eventData]" });
    },
});
const QUIET = 250;
const droppedBecause = () => harness_1.marks.find((mark) => mark.startsWith("why:"))?.slice("why:".length);
/** Creates an overdue record within the configured `maxOverdue` limit. */
const overdue = (name, code = "$testMark[ran]", extra = {}) => (0, harness_1.persist)(new harness_1.Timer({ name, kind: harness_1.TimerKind.timeout, code, duration: 3_600_000, channelID: "chan-1", ...extra }), Date.now() - 100);
(0, node_test_1.describe)("an event named as a plain string", () => {
    (0, node_test_1.it)("is listened to, and its command runs", async () => {
        harness.ext.commands.add({ type: "timerStart", code: "$testMark[from-a-string]" });
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[x];1h;plain]");
        strict_1.default.ok(await (0, harness_1.marked)("from-a-string"), "a command registered with a string never ran");
    });
});
(0, node_test_1.describe)("startup finishing", () => {
    (0, node_test_1.it)("counts what it kept and what it threw away", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        });
        // Within the one-second limit
        await overdue("kept");
        // One hour overdue
        await (0, harness_1.persist)(new harness_1.Timer({ name: "stale", kind: harness_1.TimerKind.timeout, code: "x", duration: 3_600_000, channelID: "chan-1" }), Date.now() - 3_600_000);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("ready:1:1"), `wrong tally: ${harness_1.marks.filter((mark) => mark.startsWith("ready:"))}`);
    });
    (0, node_test_1.it)("counts a timer pruned for a guild it left as dropped", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        });
        harness.ext.options.pruneUnknownGuilds = true;
        await overdue("elsewhere", "$testMark[ran]", { guildID: "g-gone" });
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("ready:0:1"), `wrong tally: ${harness_1.marks.filter((mark) => mark.startsWith("ready:"))}`);
    });
    (0, node_test_1.it)("still fires when there was nothing stored at all", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timersReady,
            code: "$testMark[ready:$eventData[restored]:$eventData[dropped]]",
        });
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("ready:0:0"), "a first boot has to reach the event too");
    });
});
(0, node_test_1.describe)("the options a timer carries", () => {
    (0, node_test_1.it)("reaches a listening command through $timerData", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerStart, code: "$testMark[cfg:$timerData[config]]" });
        await (0, harness_1.run)(harness, "$setInterval[$testMark[x];1h;beat;false;;5]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("cfg:"))), "no event carried the options");
        const cfg = harness_1.marks.find((mark) => mark.startsWith("cfg:")).slice("cfg:".length);
        strict_1.default.deepEqual(JSON.parse(cfg), { persist: false, restoredTicksLimit: 5 });
    });
});
(0, node_test_1.describe)("holding a timer", () => {
    (0, node_test_1.it)("reports the hold and the release, each about its own timer", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;held]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;held]"), "true");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerPause}:held:timeout`), "pausing went unreported");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$resumeTimer[timeout;held]"), "true");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerResume}:held:timeout`), "resuming went unreported");
    });
    (0, node_test_1.it)("reports nothing when there was nothing to hold or release", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;running]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$resumeTimer[timeout;running]"), "false", "it was never held");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$pauseTimer[timeout;missing]"), "false", "and this one does not exist");
        strict_1.default.ok(!harness_1.marks.some((mark) => mark.startsWith(types_1.TimerEvent.timerResume)), `it said ${harness_1.marks}`);
        strict_1.default.ok(!harness_1.marks.some((mark) => mark.startsWith(types_1.TimerEvent.timerPause)), `it said ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("$oldTimer and $newTimer", () => {
    (0, node_test_1.it)("show a tick moving the deadline on", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerFire,
            code: "$testMark[tick:$oldTimer[fireAt]:$newTimer[fireAt]]",
        });
        await (0, harness_1.run)(harness, "$setInterval[x;60;beat]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("tick:"))), `nothing ticked: ${harness_1.marks}`);
        const [, before, after] = harness_1.marks.find((mark) => mark.startsWith("tick:")).split(":");
        strict_1.default.ok(Number(after) > Number(before), `the deadline did not move: ${before} then ${after}`);
        // A tick that is late by a whole period skips it
        strict_1.default.equal((Number(after) - Number(before)) % 60, 0, "it moved by something other than whole ticks");
    });
    (0, node_test_1.it)("keep showing the tick that fired while later ticks move the timer on", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerFire,
            code: "$if[$timerData[name]==late;$let[at;$timerData[fireAt]]$wait[200]$testMark[late:$get[at]:$timerData[fireAt]]]",
        });
        await (0, harness_1.run)(harness, "$setInterval[x;50;late]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("late:"))), `nothing ticked: ${harness_1.marks}`);
        harness.disarm();
        // Wait for pending event handlers before the next test
        const count = (prefix) => harness_1.marks.filter((mark) => mark.startsWith(prefix)).length;
        await (0, harness_1.waitFor)(() => count("late:") === count(`${types_1.TimerEvent.timerFire}:late:`));
        const [, before, after] = harness_1.marks.find((mark) => mark.startsWith("late:")).split(":");
        strict_1.default.equal(after, before, "the event's timer changed under it");
    });
    (0, node_test_1.it)("show a hold freezing the timer and a release starting it again", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerPause,
            code: "$testMark[held:$oldTimer[paused]:$newTimer[paused]]",
        });
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerResume,
            code: "$testMark[freed:$oldTimer[paused]:$newTimer[paused]]",
        });
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;n]");
        await (0, harness_1.run)(harness, "$pauseTimer[timeout;n]");
        strict_1.default.ok(await (0, harness_1.marked)("held:false:true"), `the hold read wrong: ${harness_1.marks}`);
        await (0, harness_1.run)(harness, "$resumeTimer[timeout;n]");
        strict_1.default.ok(await (0, harness_1.marked)("freed:true:false"), `the release read wrong: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("show no old timer for one that has just started", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerStart,
            code: "$testMark[fresh:<$oldTimer[name]>:$newTimer[name]]",
        });
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;born]");
        strict_1.default.ok(await (0, harness_1.marked)("fresh:<>:born"), `a timer with no before read wrong: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("$timerData", () => {
    const readingWith = (code) => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerStart, code: `$testMark[read:${code}]` });
        return async () => {
            await (0, harness_1.run)(harness, "$setTimeout[$testMark[x];1h;reminder]");
            await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("read:")));
            return harness_1.marks.find((mark) => mark.startsWith("read:")).slice("read:".length);
        };
    };
    (0, node_test_1.it)("reads one property of the timer the event is about", async () => {
        strict_1.default.equal(await readingWith("$timerData[name]/$timerData[kind]/$timerData[channelID]")(), "reminder/timeout/chan-1");
    });
    (0, node_test_1.it)("hands back every property at once when asked for none", async () => {
        const whole = JSON.parse(await readingWith("$timerData")());
        strict_1.default.equal(whole.name, "reminder");
        strict_1.default.equal(whole.kind, "timeout");
        strict_1.default.ok(whole.fireAt > Date.now(), "the deadline has to be carried too");
    });
    (0, node_test_1.it)("keeps the timer off the environment entirely", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerStart, code: "$testMark[env:<$env[timer]>]" });
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[x];1h;reminder]");
        // The timer context keeps code and captured variables inaccessible through $env
        strict_1.default.ok(await (0, harness_1.marked)("env:<>"), `the timer leaked into the environment: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("reads the timer while $eventData reads the reason it was dropped", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerDrop,
            code: "$testMark[both:$timerData[name]:$eventData[dropReason]]",
        });
        await (0, harness_1.persist)(new harness_1.Timer({ name: "expired", kind: harness_1.TimerKind.timeout, code: "x", duration: 1000, channelID: "chan-1" }), Date.now() - 60_000);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("both:expired:") && mark.includes("overdue"))), `the timer and the reason must both come through: ${harness_1.marks.filter((m) => m.startsWith("both:"))}`);
    });
    (0, node_test_1.it)("reads how late a restored timer was, alongside the timer itself", async () => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerRestore,
            code: "$testMark[late:$timerData[name]:$eventData[overdueBy]]",
        });
        await overdue("tardy");
        await harness.ready();
        const seen = await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => /^late:tardy:\d+$/.test(mark)));
        strict_1.default.ok(seen, `no overdue reading came through: ${harness_1.marks.filter((mark) => mark.startsWith("late:"))}`);
    });
    (0, node_test_1.it)("reads empty in an event that is about no single timer", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timersReady, code: "$testMark[noTimer:<$timerData[name]>]" });
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)("noTimer:<>"), `timersReady carries no timer: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("a timer being scheduled", () => {
    (0, node_test_1.it)("reports the timer it just took on", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;reminder]");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerStart}:reminder:timeout`));
    });
    (0, node_test_1.it)("reports an interval as an interval", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[ran];1h;beat]");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerStart}:beat:interval`));
    });
});
(0, node_test_1.describe)("a timer going off", () => {
    (0, node_test_1.it)("reports a timeout that ran", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];50;quick]");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerFire}:quick:timeout`));
    });
    (0, node_test_1.it)("reports every tick of an interval", async () => {
        await (0, harness_1.run)(harness, "$setInterval[$testMark[tick];50;beat]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((m) => m.startsWith(types_1.TimerEvent.timerFire)).length >= 2));
    });
});
(0, node_test_1.describe)("a timer being cancelled", () => {
    (0, node_test_1.it)("reports one that was running", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;reminder]");
        await (0, harness_1.run)(harness, "$clearTimeout[reminder]");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerCancel}:reminder:timeout`));
    });
    (0, node_test_1.it)("reports each one $wipeTimers took down", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[x;1h;paused]$pauseTimer[timeout;paused]");
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;first]$setInterval[$testMark[tick];1h;second]");
        harness_1.marks.length = 0;
        strict_1.default.equal(await (0, harness_1.run)(harness, "$wipeTimers"), "2");
        strict_1.default.deepEqual(await harness_1.Database.getAll(), []);
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerCancel}:first:timeout`));
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerCancel}:second:interval`));
        strict_1.default.ok(!harness_1.marks.includes(`${types_1.TimerEvent.timerCancel}:paused:timeout`));
    });
    (0, node_test_1.it)("says nothing when there was nothing to cancel", async () => {
        await (0, harness_1.run)(harness, "$clearTimeout[ghost]");
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, QUIET)), `nothing was cancelled, yet: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("a restart", () => {
    (0, node_test_1.it)("reports what it picked back up", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "survivor",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[ran]",
            duration: 3_600_000,
            channelID: "chan-1",
        }));
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerRestore}:survivor:timeout`));
    });
    (0, node_test_1.it)("reports a timeout that came due while it was down as fired", async () => {
        const due = new harness_1.Timer({
            name: "overdue",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[ran]",
            duration: 500,
            channelID: "chan-1",
        });
        await (0, harness_1.persist)(due, Date.now() - 100);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerRestore}:overdue:timeout`));
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerFire}:overdue:timeout`));
    });
    (0, node_test_1.it)("reports what it threw away, and why", async () => {
        const late = new harness_1.Timer({
            name: "expired",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[ran]",
            duration: 1000,
            channelID: "chan-1",
        });
        await (0, harness_1.persist)(late, Date.now() - 60_000);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerDrop}:expired:timeout`));
        strict_1.default.ok(harness_1.marks.some((mark) => mark.startsWith("why:") && mark.includes("overdue")), `the reason never reached the command: ${harness_1.marks}`);
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "expired"), null);
    });
});
(0, node_test_1.describe)("the reason a timer was dropped", () => {
    (0, node_test_1.it)("says nothing about a gone target, because that one fires instead of dropping", async () => {
        await overdue("orphaned");
        harness.channelError = (0, harness_1.apiError)(404, 10003, "Unknown Channel");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerFire}:orphaned:timeout`), "a missing channel stopped the run");
        strict_1.default.equal(droppedBecause(), undefined, `it was dropped after all: ${droppedBecause()}`);
    });
    (0, node_test_1.it)("says the code no longer compiles", async () => {
        await overdue("broken", "$if[");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerDrop}:broken:timeout`));
        strict_1.default.match(droppedBecause() ?? "", /compiles/);
    });
    (0, node_test_1.it)("says persist is off", async () => {
        harness.ext.options.timeoutConfig = { persist: false };
        await overdue("unwanted");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerDrop}:unwanted:timeout`));
        strict_1.default.match(droppedBecause() ?? "", /persist is off/);
    });
    (0, node_test_1.it)("says the guild is not one this process is in", async () => {
        harness.ext.options.pruneUnknownGuilds = true;
        await overdue("elsewhere", "$testMark[ran]", { guildID: "g-gone" });
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerDrop}:elsewhere:timeout`));
        strict_1.default.match(droppedBecause() ?? "", /not one this process is in/);
    });
    (0, node_test_1.it)("says the bot stopped while it was running", async () => {
        await overdue("interrupted", "$djsEval[ctx.client.timers.standDown()]");
        await harness.ready();
        strict_1.default.equal(droppedBecause(), undefined, `it was dropped before its run: ${droppedBecause()}`);
        harness.disarm();
        await harness.ready();
        const dropped = `${types_1.TimerEvent.timerDrop}:interrupted:timeout`;
        strict_1.default.ok(await (0, harness_1.marked)(dropped));
        strict_1.default.equal(harness_1.marks.filter((mark) => mark === dropped).length, 1);
        strict_1.default.match(droppedBecause() ?? "", /stopped while it was running/);
    });
});
(0, node_test_1.describe)("a cancelled timer with no record behind it", () => {
    (0, node_test_1.before)(() => harness.ext.commands.add({ type: types_1.TimerEvent.timerCancel, code: "$testMark[left:$timerData[timeLeft]]" }));
    (0, node_test_1.it)("hands the command every property while the row is there", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;full]");
        await (0, harness_1.run)(harness, "$clearTimeout[full]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => /^left:\d+$/.test(mark))), `no timeLeft: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("reports the row a write still in flight leaves behind", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerCancel, code: "$testMark[cancelled:$timerData[paused]]" });
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;slow]");
        (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
            await new Promise((r) => setTimeout(r, 100));
            await real(timer);
        });
        const manager = harness.ext.timersManager;
        const paused = manager.pause(harness_1.TimerKind.timeout, "slow");
        await manager.stop(harness_1.TimerKind.timeout, "slow");
        await paused;
        strict_1.default.ok(await (0, harness_1.marked)("cancelled:true"), `it reported the row from before the hold: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("leaves the row of a timer scheduled again under the name while the cancel waits", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerCancel, code: "$testMark[cancelled]" });
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;again]");
        (0, harness_1.patchDatabase)("set", (real) => async (timer) => {
            await new Promise((r) => setTimeout(r, 100));
            await real(timer);
        });
        const manager = harness.ext.timersManager;
        const paused = manager.pause(harness_1.TimerKind.timeout, "again");
        const stopped = manager.stop(harness_1.TimerKind.timeout, "again");
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];2h;again]");
        await Promise.all([paused, stopped]);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "again"), "the cancel deleted the timer scheduled after it");
    });
    (0, node_test_1.it)("reports the stored timer instead of a stub when the row could not be deleted", async () => {
        harness.ext.commands.add({ type: types_1.TimerEvent.timerCancel, code: "$testMark[lost:$timerData[channelID]]" });
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;stuck]");
        (0, harness_1.patchDatabase)("delete", () => async () => {
            throw new Error("the database went away");
        });
        strict_1.default.equal(await (0, harness_1.run)(harness, "$clearTimeout[stuck]"), "true");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith("lost:")), 2000), "the cancel went unreported");
        strict_1.default.ok(harness_1.marks.includes("lost:chan-1"), `it reported a bare stub: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("still reports one whose row is already gone, by name alone", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;orphan]");
        await harness_1.Database.delete(harness_1.TimerKind.timeout, "orphan");
        harness_1.marks.length = 0;
        await (0, harness_1.run)(harness, "$clearTimeout[orphan]");
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerCancel}:orphan:timeout`), "the cancel went unreported");
        // Only the timer identity remains available for the event
        strict_1.default.ok(await (0, harness_1.marked)("left:0"), `it claimed to know a deadline it never read: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("a timer whose code fails", () => {
    const failed = (name) => harness_1.marks.find((mark) => mark.startsWith(`err:${name}:`));
    (0, node_test_1.before)(() => {
        harness.ext.commands.add({
            type: types_1.TimerEvent.timerError,
            code: "$testMark[err:$timerData[name]:$eventData[errorMessage]]",
        });
        new forgescript_1.ForgeFunction({ name: "testFails", code: "$sum[x;1]" }).populate();
        new forgescript_1.ForgeFunction({ name: "testThrows", code: "$testBoom" }).populate();
    });
    const FAILING = {
        "throws, which is how a discord api error arrives": "$testBoom",
        "fails inside a custom function": "$testFails",
        "throws inside a custom function": "$testThrows",
        "fails inside a custom function, inside another function": "$if[1==1;$testFails]",
        "fails while handling an error": "$try[$testFails;$testThrows]",
        "fails while its background code goes on": "$async[$loop[300;$testMark[behind]]]$sum[x;1]",
    };
    for (const [what, code] of Object.entries(FAILING)) {
        (0, node_test_1.it)(`is reported when it ${what}, scheduled in this run`, async () => {
            await (0, harness_1.run)(harness, `$setTimeout[${code}$testMark[went on];20;live]`);
            strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("live"), 2000), `no timerError: ${harness_1.marks}`);
            strict_1.default.notEqual(failed("live"), "err:live:", "the error message was left out");
            strict_1.default.ok(!harness_1.marks.includes("went on"), "the code was not stopped, so there was nothing to report");
        });
        (0, node_test_1.it)(`is reported when it ${what}, after a restart`, async () => {
            await overdue("restored", `${code}$testMark[went on]`);
            await harness.ready();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("restored"), 2000), `no timerError: ${harness_1.marks}`);
            strict_1.default.notEqual(failed("restored"), "err:restored:", "the error message was left out");
        });
    }
    const QUIETLY = {
        "was silenced": "$#sum[x;1]",
        "was caught, and the code stopped itself later": "$try[$testFails]$stop",
        "was caught, and the catch code stopped it": "$try[$testFails;$testMark[handled]$stop]",
        "was caught inside another function, and the catch code stopped it": "$if[1==1;$try[$testFails;$stop]]",
        "came from a silenced custom function": "$#testFails",
        "was thrown in the background, and the code itself went through": "$async[$testBoom]",
        "came from the background, and the code stopped itself": "$async[$sum[x;1]]$onlyIf[1==2]",
        "came from a custom function in the background, and the code stopped itself": "$async[$testFails]$onlyIf[1==2]",
        "came from a silenced custom function, inside another function": "$if[1==1;$#testFails]",
    };
    for (const [what, code] of Object.entries(QUIETLY)) {
        (0, node_test_1.it)(`is not reported when the error ${what}`, async () => {
            await (0, harness_1.run)(harness, `$setTimeout[$testMark[live ran]${code};20;live]`);
            await overdue("restored", `$testMark[restored ran]${code}`);
            await harness.ready();
            strict_1.default.ok(await (0, harness_1.marked)("live ran"), "the one from this run never ran");
            strict_1.default.ok(await (0, harness_1.marked)("restored ran"), "the restored one never ran");
            strict_1.default.ok(!(await (0, harness_1.waitFor)(() => !!failed("live") || !!failed("restored"), QUIET)), `it reported ${harness_1.marks}`);
        });
    }
    (0, node_test_1.it)("is reported for a timer scheduled from another's background code", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$async[$setTimeout[$testBoom;20;inner]];20;outer]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("inner"), 2000), `no timerError: ${harness_1.marks}`);
        strict_1.default.equal(failed("outer"), undefined);
    });
    (0, node_test_1.it)("is not reported for a run made by hand, or a command retrying it would never stop", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran]$sum[x;1];1h;byHand]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$executeTimer[timeout;byHand]"), "true");
        strict_1.default.ok(await (0, harness_1.marked)("ran"), "the stored code never ran");
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => !!failed("byHand"), QUIET)), `it reported ${harness_1.marks}`);
    });
    (0, node_test_1.it)("is reported for a missed tick replayed after a restart", async () => {
        const config = { restoredTicksLimit: 1 };
        await (0, harness_1.persist)(new harness_1.Timer({ name: "missed", kind: harness_1.TimerKind.interval, code: "$sum[x;1]", duration: 3_600_000, config }), Date.now() - 100);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("missed"), 2000), `no timerError: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("is reported about the tick that failed, not the one the timer has moved on to", async () => {
        for (const type of [types_1.TimerEvent.timerFire, types_1.TimerEvent.timerError]) {
            harness.ext.commands.add({ type, code: `$testMark[${type} at:$timerData[fireAt]]` });
        }
        await (0, harness_1.run)(harness, "$setInterval[$wait[180]$sum[x;1];50;slow]");
        const at = (type) => harness_1.marks.find((mark) => mark.startsWith(`${type} at:`))?.split(":")[1];
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !!at(types_1.TimerEvent.timerFire) && !!at(types_1.TimerEvent.timerError), 2000), "nothing came");
        harness.disarm();
        strict_1.default.equal(at(types_1.TimerEvent.timerError), at(types_1.TimerEvent.timerFire));
        // Wait for pending ticks before the next test
        await new Promise((r) => setTimeout(r, QUIET));
    });
    (0, node_test_1.it)("is reported with the error, when it was scheduled in this run", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$sum[x;1];20;live]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("live"), 2000), `no timerError: ${harness_1.marks}`);
        strict_1.default.notEqual(failed("live"), "err:live:", "the error message was left out");
    });
    (0, node_test_1.it)("is reported when it was picked back up after a restart", async () => {
        await overdue("restored", "$sum[x;1]");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => !!failed("restored"), 2000), `no timerError: ${harness_1.marks}`);
    });
    (0, node_test_1.it)("is not reported when the code went through", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[fine];20;fine]");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("fine"), 2000), "it never ran");
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith(types_1.TimerEvent.timerError)), QUIET)), `a run that went through was reported as failing: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("a timer run by hand", () => {
    (0, node_test_1.it)("is not reported, since nothing about the timer went off", async () => {
        await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];1h;byHand]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$executeTimer[timeout;byHand]"), "true");
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran"), 2000), "the stored code never ran");
        // Allow time for asynchronous handlers before checking that no event fired
        strict_1.default.ok(!(await (0, harness_1.waitFor)(() => harness_1.marks.some((mark) => mark.startsWith(types_1.TimerEvent.timerFire)), QUIET)), `a hand run was reported as the timer firing: ${harness_1.marks}`);
    });
});
(0, node_test_1.describe)("what an event added", () => {
    (0, node_test_1.it)("comes back whole as json when no property is named", async () => {
        await overdue("broken", "$if[");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.marked)(`${types_1.TimerEvent.timerDrop}:broken:timeout`));
        const whole = harness_1.marks.find((mark) => mark.startsWith("all:"));
        strict_1.default.ok(whole, `the bare form never marked: ${harness_1.marks}`);
        strict_1.default.match(JSON.parse(whole.slice("all:".length)).dropReason, /compiles/);
    });
});
//# sourceMappingURL=events.test.js.map