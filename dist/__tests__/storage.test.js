"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const __1 = require("..");
const Logger_1 = require("../structures/@internal/Logger");
const types_1 = require("../types");
(0, harness_1.useTempHome)("forgetimers-storage");
/** Subscribe before `attach()` initializes the extension and opens storage. */
function watching(ext, event) {
    const seen = [];
    ext.emitter.on(event, (payload) => seen.push(payload));
    return seen;
}
/**
 * Test missing dependencies first. Once ForgeDBStore is cached, blocking ForgeDB has no effect.
 */
(0, node_test_1.describe)("the storage being opened", () => {
    (0, node_test_1.it)("reports one it could not open, and why", async () => {
        const resolve = require("node:module")._resolveFilename;
        require("node:module")._resolveFilename = function (request, ...rest) {
            if (request === "@tryforge/forge.db") {
                throw Object.assign(new Error(`Cannot find module '${request}'`), { code: "MODULE_NOT_FOUND" });
            }
            return resolve.call(this, request, ...rest);
        };
        const ext = new __1.ForgeTimers();
        const connected = watching(ext, types_1.TimerEvent.databaseConnect);
        const failed = watching(ext, types_1.TimerEvent.databaseFail);
        const harness = (0, harness_1.attach)(ext);
        try {
            strict_1.default.equal(await harness.ext.ready, false, "a missing backend must not reject the boot");
            strict_1.default.deepEqual(connected, [], "nothing opened, so nothing may say it did");
            strict_1.default.equal(failed.length, 1, "the failure went unreported");
            const reason = failed[0].event?.failReason;
            strict_1.default.match(`${reason}`, /could not be opened/, `no reason given: ${reason}`);
        }
        finally {
            require("node:module")._resolveFilename = resolve;
            harness.disarm();
        }
    });
    (0, node_test_1.it)("reports that it opened", async () => {
        const ext = new __1.ForgeTimers();
        const connected = watching(ext, types_1.TimerEvent.databaseConnect);
        const failed = watching(ext, types_1.TimerEvent.databaseFail);
        const harness = (0, harness_1.attach)(ext);
        try {
            strict_1.default.equal(await harness.ext.ready, true);
            strict_1.default.equal(connected.length, 1, "the open went unreported");
            strict_1.default.deepEqual(failed, [], "nothing failed, so nothing may say so");
        }
        finally {
            harness.disarm();
        }
    });
    (0, node_test_1.it)("opens even if it could not rename old timers", async (t) => {
        const { ForgeDBStore } = require("../structures/stores/ForgeDBStore");
        t.mock.method(ForgeDBStore.prototype, "upgrade", () => Promise.reject(new Error("the disk is full")));
        const warn = t.mock.method(Logger_1.Logger, "warn", () => undefined);
        const harness = (0, harness_1.attach)(new __1.ForgeTimers());
        try {
            strict_1.default.equal(await harness.ext.ready, true);
            strict_1.default.match(warn.mock.calls.map((call) => call.arguments.join(" ")).join(), /rename.*the disk is full/);
        }
        finally {
            harness.disarm();
        }
    });
});
//# sourceMappingURL=storage.test.js.map