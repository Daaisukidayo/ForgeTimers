"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = require("node:path");
const managers_1 = require("./managers");
// The metadata keeps the order in which files are read, and Windows and Linux order them differently
const { readdirSync } = node_fs_1.default;
node_fs_1.default.readdirSync = ((path) => readdirSync(path).sort());
(0, forgescript_1.generateMetadata)((0, node_path_1.join)(__dirname, "..", "dist", "native"), "native", managers_1.HANDLER, undefined, undefined, (0, node_path_1.join)(__dirname, "..", "dist", "events"));
//# sourceMappingURL=docgen.js.map