"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_child_process_1 = require("node:child_process");
const prompt_1 = __importDefault(require("./prompt"));
async function main() {
    let input = process.env.DOCS_BRANCH ?? "";
    if (!input && process.stdin.isTTY) {
        input = await (0, prompt_1.default)("Write the branch name to use for docs (defaults to dev): ");
    }
    const branch = input.trim() === "main" ? "main" : "dev";
    (0, node_child_process_1.execSync)(`npx typedoc --gitRevision ${branch}`, { stdio: "inherit" });
}
main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
//# sourceMappingURL=docs.js.map