import { execFileSync } from "node:child_process"

const inputs = ["src", "README.md", "guides", "package.json", "package-lock.json", "tsconfig*.json", "typedoc.json"]

export function stagedInputs(git = (args: string[]) => execFileSync("git", args, { encoding: "utf8" })) {
    const changed = git(["diff", "--name-only", "--", ...inputs])
    const untracked = git(["ls-files", "--others", "--exclude-standard", "--", ...inputs])
    if (changed || untracked) {
        throw new Error(`Stage or set aside changes to build inputs before committing.\n${changed}${untracked}`)
    }
    return git(["ls-files", "--stage", "--", ...inputs])
}
