"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const structures_1 = require("../structures");
const longTimers_1 = require("../functions/longTimers");
const harness_1 = require("./support/harness");
const make = (duration, kind = structures_1.TimerKind.interval) => new structures_1.Timer({ name: "t", kind, duration, channelID: "c" });
(0, node_test_1.describe)("Timer arithmetic", () => {
    (0, node_test_1.it)("starts due one duration out", () => {
        const t = make(1000);
        strict_1.default.equal(t.fireAt, t.timestamp + 1000);
        strict_1.default.ok(t.timeLeft() > 900 && t.timeLeft() <= 1000);
        strict_1.default.equal(t.overdueBy(), 0);
        strict_1.default.equal(t.isOverdue(), false);
    });
    (0, node_test_1.it)("reports how far past due it is", () => {
        const t = make(1000);
        t.fireAt = Date.now() - 2500;
        strict_1.default.ok(t.overdueBy() >= 2500);
        strict_1.default.equal(t.isOverdue(), true);
        strict_1.default.equal(t.timeLeft(), 0, "time left never goes negative");
    });
    (0, node_test_1.it)("counts the tick due now among the missed ones", () => {
        const t = make(1000);
        t.fireAt = Date.now() + 60_000;
        strict_1.default.equal(t.missedTicks(), 0);
        t.fireAt = Date.now();
        strict_1.default.equal(t.missedTicks(), 1);
        t.fireAt = Date.now() - 2500;
        strict_1.default.equal(t.missedTicks(), 3);
    });
    (0, node_test_1.it)("never reports missed ticks for a timeout", () => {
        const t = make(1000, structures_1.TimerKind.timeout);
        t.fireAt = Date.now() - 10_000;
        strict_1.default.equal(t.missedTicks(), 0);
    });
    (0, node_test_1.it)("advance() keeps the phase instead of drifting", () => {
        const t = make(1000);
        const due = t.fireAt;
        t.advance();
        strict_1.default.equal(t.fireAt, due + 1000, "one whole tick, measured from the old due time");
    });
    (0, node_test_1.it)("advance() catches up by whole ticks after a slow run", () => {
        const t = make(1000);
        t.fireAt = Date.now() - 2500;
        t.advance();
        const ahead = t.fireAt - Date.now();
        strict_1.default.ok(ahead > 0 && ahead <= 1000, `landed ${ahead}ms out, expected within one tick`);
    });
    (0, node_test_1.it)("advance(fireAt) moves an overdue timer by one tick", () => {
        const interval = make(1000);
        interval.fireAt = 5000;
        strict_1.default.equal(interval.advance(interval.fireAt).fireAt, 6000);
        const cron = new structures_1.Timer({ name: "t", kind: structures_1.TimerKind.cron, cron: "0 * * * *", timezone: "UTC" });
        cron.fireAt = 3_600_000;
        strict_1.default.equal(cron.advance(cron.fireAt).fireAt, 7_200_000);
    });
    (0, node_test_1.it)("advance() terminates on a zero duration", () => {
        const t = make(0);
        t.advance();
        strict_1.default.ok(t.fireAt >= Date.now() - 5);
    });
    (0, node_test_1.it)("scheduleNext() abandons the phase and waits a full duration", () => {
        const t = make(1000);
        t.fireAt = Date.now() - 5000;
        t.scheduleNext();
        strict_1.default.ok(t.fireAt - Date.now() > 900);
    });
});
(0, node_test_1.describe)("name and id limits", () => {
    (0, node_test_1.it)("gives a canceled timer without a record the same name as the timer had", () => {
        const name = "Party \ud83c";
        const timer = new structures_1.Timer({ name, kind: structures_1.TimerKind.timeout, duration: 1 });
        strict_1.default.equal(structures_1.Timer.stub(structures_1.TimerKind.timeout, name).name, timer.name);
    });
    (0, node_test_1.it)("keeps a whole emoji in the name", () => {
        strict_1.default.equal(new structures_1.Timer({ name: "Party 🎉", kind: structures_1.TimerKind.timeout, duration: 1 }).name, "Party 🎉");
    });
    (0, node_test_1.it)("turns a number that JavaScript passed as the name into text", () => {
        strict_1.default.equal(new structures_1.Timer({ name: 5, kind: structures_1.TimerKind.timeout, duration: 1 }).name, "5");
    });
    (0, node_test_1.it)("builds ids as kind:name", () => {
        strict_1.default.equal(structures_1.Timer.idOf(structures_1.TimerKind.timeout, "x"), "timeout:x");
    });
    (0, node_test_1.it)("leaves room for the kind inside the 255 character key", () => {
        for (const kind of [structures_1.TimerKind.timeout, structures_1.TimerKind.interval]) {
            const longest = "x".repeat(structures_1.Timer.maxNameLength(kind));
            strict_1.default.equal(structures_1.Timer.idOf(kind, longest).length, structures_1.Timer.MAX_ID_LENGTH);
            strict_1.default.ok(structures_1.Timer.idOf(kind, longest + "x").length > structures_1.Timer.MAX_ID_LENGTH);
        }
    });
});
(0, node_test_1.describe)("long delays", () => {
    (0, node_test_1.it)("does not collapse a delay past the Node.js cap", async () => {
        let fired = false;
        let live;
        let arms = 0;
        (0, longTimers_1.setLongTimeout)(90 * 24 * 60 * 60 * 1000, () => (fired = true), (h) => {
            live = h;
            arms++;
        });
        await new Promise((r) => setTimeout(r, 150));
        clearTimeout(live);
        strict_1.default.equal(fired, false, "a 90 day timeout fired immediately, the 32-bit cap is back");
        strict_1.default.equal(arms, 1, `re-armed ${arms} times in 150ms, the delay is not being capped`);
    });
    (0, node_test_1.it)("does not tick an interval whose tick is past the cap", async () => {
        let ticks = 0;
        let live;
        let arms = 0;
        (0, longTimers_1.setLongInterval)(90 * 24 * 60 * 60 * 1000, () => {
            ticks++;
        }, (h) => {
            live = h;
            arms++;
        });
        await new Promise((r) => setTimeout(r, 150));
        clearInterval(live);
        strict_1.default.equal(ticks, 0);
        strict_1.default.equal(arms, 1, `re-armed ${arms} times in 150ms`);
    });
    (0, node_test_1.it)("still fires a short delay on time", { timeout: 10_000 }, async () => {
        const started = Date.now();
        const fired = await new Promise((resolve) => {
            (0, longTimers_1.setLongTimeout)(120, () => resolve(Date.now() - started));
        });
        strict_1.default.ok(fired >= 110, `fired after ${fired}ms, before it was due`);
    });
    (0, node_test_1.it)("ticks a short interval repeatedly", { timeout: 10_000 }, async () => {
        let ticks = 0;
        let live;
        (0, longTimers_1.setLongInterval)(50, () => {
            ticks++;
        }, (h) => (live = h));
        const reached = await (0, harness_1.waitFor)(() => ticks >= 3);
        clearInterval(live);
        strict_1.default.ok(reached, `only ${ticks} ticks`);
    });
    (0, node_test_1.it)("hands the first chunk to onArm so it stays cancellable", async () => {
        const handles = [];
        (0, longTimers_1.setLongTimeout)(longTimers_1.MAX_DELAY + 50, () => undefined, (h) => handles.push(h));
        strict_1.default.equal(handles.length, 1, "the first chunk is reported straight away");
        clearTimeout(handles[0]);
    });
});
//# sourceMappingURL=timer.test.js.map