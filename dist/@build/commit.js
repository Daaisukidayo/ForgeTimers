"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const prompt_1 = __importDefault(require("./prompt"));
const path = "./metadata";
if (!(0, node_fs_1.existsSync)(path))
    (0, node_fs_1.mkdirSync)(path);
async function main() {
    let skip = false;
    const msg = (await (0, prompt_1.default)("Please write the commit message: "))
        .replace(/(?<!\S)--(\w\S*)\s*/g, (_, flag) => {
        const name = flag.toLowerCase();
        switch (name) {
            case "hide": {
                skip = true;
                break;
            }
            default: {
                throw new Error(`--${name} is not a valid flag.`);
            }
        }
        return "";
    })
        .trim();
    if (!msg)
        throw new Error("Enter a commit message.");
    const branch = (await (0, prompt_1.default)("Write the branch name to push to (defaults to dev): ")).trim() || "dev";
    const author = (0, node_child_process_1.execSync)("git config user.name").toString().trim();
    const from = (0, node_child_process_1.execSync)("git branch --show-current").toString().trim();
    if (!from)
        throw new Error("Switch to a branch before committing.");
    if (!(0, node_child_process_1.execSync)("git status --porcelain").length)
        throw new Error("There is nothing to commit.");
    (0, node_child_process_1.execSync)("git fetch origin", { stdio: "inherit" });
    const refs = (0, node_child_process_1.execFileSync)("git", ["branch", "-a", "--format=%(refname)", "--list", branch, `origin/${branch}`])
        .toString()
        .split("\n")
        .filter(Boolean);
    if (refs.length > 1 && (0, node_child_process_1.execFileSync)("git", ["rev-list", "-1", `${branch}..origin/${branch}`]).length) {
        throw new Error(`Branch ${branch} is behind origin/${branch}. Pull it first.`);
    }
    if (from !== branch) {
        (0, node_child_process_1.execFileSync)("git", ["switch", ...(refs.length ? [] : ["-c"]), branch], { stdio: "inherit" });
    }
    const fileName = (0, node_path_1.join)(path, "changelogs.json");
    const index = (0, node_child_process_1.execSync)("git write-tree").toString().trim();
    let changelog;
    try {
        if (from !== branch)
            (0, node_child_process_1.execSync)("npm run compile", { stdio: "inherit" });
        (0, node_child_process_1.execFileSync)("git", ["add", "."], { stdio: "inherit" });
        process.env.DOCS_BRANCH = branch;
        (0, node_child_process_1.execSync)("npm run generate", { stdio: "inherit" });
        if (!skip) {
            const version = require("../../package.json").version;
            changelog = (0, node_fs_1.existsSync)(fileName) ? (0, node_fs_1.readFileSync)(fileName, "utf-8") : "{}";
            const json = JSON.parse(changelog);
            json[version] ??= [];
            json[version].unshift({
                message: msg,
                timestamp: new Date(),
                author,
            });
            (0, node_fs_1.writeFileSync)(fileName, JSON.stringify(json), "utf-8");
        }
        (0, node_child_process_1.execFileSync)("git", ["add", "."], { stdio: "inherit" });
        (0, node_child_process_1.execFileSync)("git", ["commit", "-m", msg], { stdio: "inherit" });
    }
    catch (error) {
        try {
            if (changelog !== undefined)
                (0, node_fs_1.writeFileSync)(fileName, changelog, "utf-8");
        }
        catch {
            console.error(`Could not restore ${fileName}.`);
        }
        if ((0, node_child_process_1.spawnSync)("git", ["read-tree", index]).status !== 0)
            console.error("Could not restore the staged files.");
        if (from !== branch) {
            if ((0, node_child_process_1.spawnSync)("git", ["switch", from]).status !== 0)
                console.error(`Could not switch back to ${from}.`);
            else if (!refs.length)
                (0, node_child_process_1.spawnSync)("git", ["branch", "-d", branch]);
        }
        throw error;
    }
    (0, node_child_process_1.execFileSync)("git", ["push", "-u", "origin", branch], { stdio: "inherit" });
}
main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
//# sourceMappingURL=commit.js.map