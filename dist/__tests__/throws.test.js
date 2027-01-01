"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const types_1 = require("../types");
const Logger_1 = require("../structures/@internal/Logger");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
/** Registers a listener that throws and captures the resulting log output. */
async function withThrowingListener(event, work) {
    const failed = [];
    const error = Logger_1.Logger.error;
    Logger_1.Logger.error = (...args) => void failed.push(args[0]);
    harness.ext.emitter.on(event, () => {
        throw new Error("a listener blew up");
    });
    try {
        await work(failed);
    }
    finally {
        harness.ext.emitter.removeAllListeners(event);
        Logger_1.Logger.error = error;
    }
}
(0, node_test_1.describe)("an event listener that throws", () => {
    (0, node_test_1.it)("leaves the timeout that reported to it spent, rather than fired and still stored", async () => {
        await withThrowingListener(types_1.TimerEvent.timerFire, async (failed) => {
            await (0, harness_1.run)(harness, "$setTimeout[$testMark[ran];60;live]");
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran"), 2000), "the timer never ran");
            strict_1.default.ok(await (0, harness_1.waitFor)(() => failed.length > 0, 1000), "the throw was swallowed without a word");
            // A retained record would cause the timeout to run again after restart
            strict_1.default.ok(await (0, harness_1.waitFor)(async () => !(await harness_1.Database.get(harness_1.TimerKind.timeout, "live")), 1000), "the throw stopped the timeout from giving up its record");
        });
    });
    (0, node_test_1.it)("leaves a run startup picked back up spent too", async () => {
        await withThrowingListener(types_1.TimerEvent.timerFire, async (failed) => {
            await (0, harness_1.persist)(new harness_1.Timer({ name: "late", kind: harness_1.TimerKind.timeout, code: "$testMark[ran]", duration: 1000 }), Date.now() - 1000);
            await harness.ready();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran"), 2000), "the restored timer never ran");
            strict_1.default.ok(await (0, harness_1.waitFor)(() => failed.length > 0, 1000), "the throw was swallowed without a word");
            strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "late"), null, "and it kept its record");
        });
    });
    (0, node_test_1.it)("does not turn the command that scheduled a timer into an error", async () => {
        await withThrowingListener(types_1.TimerEvent.timerStart, async (failed) => {
            const said = await (0, harness_1.run)(harness, "$setTimeout[x;1h;n]");
            strict_1.default.notEqual(said, null, "the listener failed the command, though the timer was scheduled");
            strict_1.default.ok(failed.length > 0, "the throw was swallowed without a word");
            strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"));
        });
    });
});
//# sourceMappingURL=throws.test.js.map