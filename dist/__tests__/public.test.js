"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const __1 = require("..");
const harness_1 = require("./support/harness");
let harness;
(0, harness_1.useHarness)((client) => (harness = client));
(0, node_test_1.it)("preserves the 2.0.0 distinction between clear, stop and wipe", async () => {
    const manager = harness.client.timers;
    strict_1.default.equal(__1.ForgeTimers.of(harness.client), harness.ext);
    const kind = __1.TimerKind.interval;
    const timer = new __1.Timer({ kind, name: "shared", duration: 60_000, code: "hello" });
    const run = async () => undefined;
    await manager.start(timer, run);
    strict_1.default.equal(manager.isLive(kind, timer.name), true);
    strict_1.default.equal(manager.clear(kind, timer.name), true);
    strict_1.default.equal(await manager.exists(kind, timer.name), true);
    strict_1.default.deepEqual(await manager.stop(kind, timer.name), { cleared: false, forgotten: true });
    strict_1.default.equal(await __1.Database.get(kind, timer.name), null);
    await __1.Database.set(timer);
    strict_1.default.equal((await __1.Database.delete(kind, timer.name)).affected, 1);
    await manager.start(timer, run);
    strict_1.default.equal(await manager.wipe(), 1);
    strict_1.default.deepEqual(await __1.Database.getAll(), []);
});
(0, node_test_1.it)("keeps stored records when a caller uses cancelAll", async () => {
    const manager = harness.ext.timersManager;
    const timer = new __1.Timer({ kind: __1.TimerKind.interval, name: "legacy", duration: 60000, code: "hello" });
    await manager.start(timer, async () => undefined);
    strict_1.default.equal(await manager.cancelAll(), 1);
    strict_1.default.equal(manager.isLive(timer.kind, timer.name), false);
    strict_1.default.ok(await manager.exists(timer.kind, timer.name));
});
(0, node_test_1.it)("has no duplicate entry points for the ForgeScript hooks", () => {
    strict_1.default.equal("loadExtension" in __1.ForgeTimers.prototype, false);
    strict_1.default.equal("registerListener" in __1.TimerEventHandler.prototype, false);
    strict_1.default.equal("cloneContext" in __1.TimerContext.prototype, false);
    strict_1.default.equal("createEmptyContext" in __1.TimerContext.prototype, false);
});
//# sourceMappingURL=public.test.js.map