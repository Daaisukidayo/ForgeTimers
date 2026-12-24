"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.snapshotRunner = exports.VARS_SCHEMA_VERSION = exports.rehydrateLocalFunctions = exports.restoreVars = exports.snapshotVars = exports.TimerContext = void 0;
__exportStar(require("./Database"), exports);
__exportStar(require("./Timer"), exports);
var Context_1 = require("./Context");
Object.defineProperty(exports, "TimerContext", { enumerable: true, get: function () { return Context_1.TimerContext; } });
__exportStar(require("./stores"), exports);
var PersistedVars_1 = require("./PersistedVars");
Object.defineProperty(exports, "snapshotVars", { enumerable: true, get: function () { return PersistedVars_1.snapshotVars; } });
Object.defineProperty(exports, "restoreVars", { enumerable: true, get: function () { return PersistedVars_1.restoreVars; } });
Object.defineProperty(exports, "rehydrateLocalFunctions", { enumerable: true, get: function () { return PersistedVars_1.rehydrateLocalFunctions; } });
Object.defineProperty(exports, "VARS_SCHEMA_VERSION", { enumerable: true, get: function () { return PersistedVars_1.VARS_SCHEMA_VERSION; } });
__exportStar(require("./ForgeTimers"), exports);
var snapshotRunner_1 = require("../functions/snapshotRunner");
Object.defineProperty(exports, "snapshotRunner", { enumerable: true, get: function () { return snapshotRunner_1.snapshotRunner; } });
//# sourceMappingURL=index.js.map