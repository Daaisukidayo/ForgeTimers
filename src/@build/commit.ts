import { execFileSync, execSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs"
import prompt from "./prompt"
import { join } from "node:path"
import { stagedInputs } from "./staged"

const path = "./metadata"
if (!existsSync(path)) mkdirSync(path)

const version = require("../../package.json").version

async function main() {
    const inputs = stagedInputs()
    const npm = process.env.npm_execpath
    if (!npm) throw new Error("Run this script through npm.")
    for (const script of ["lint", "generate"]) {
        execFileSync(process.execPath, [npm, "run", script], { stdio: "inherit" })
    }
    let skip = false

    const msg = (await prompt("Please write the commit message: "))
        .replace(/(^|\s)--hide(?=\s|$)/gi, () => {
            skip = true
            return ""
        })
        .trim()

    if (!msg) throw new Error("Enter a commit message.")
    const flag = msg.match(/(?:^|\s)(--\w+)/)
    if (flag) throw new Error(`${flag[1]} is not a valid flag.`)

    const branch = (await prompt("Write the branch name to push to (defaults to dev): ")) || "dev"
    if (stagedInputs() !== inputs) throw new Error("Build inputs changed during generation. Run the command again.")

    const fileName = join(path, "changelogs.json")
    const original = existsSync(fileName) ? readFileSync(fileName, "utf8") : undefined
    const json: Record<string, object[]> = original === undefined ? {} : JSON.parse(original)
    json[version] ??= []
    const author = execSync("git config user.name").toString().trim()
    if (!skip) {
        json[version].unshift({
            message: msg,
            timestamp: new Date(),
            author,
        })
    }

    const generated = JSON.stringify(json)
    if (!skip) writeFileSync(fileName, generated, "utf8")
    try {
        execFileSync("git", ["add", "--", "dist", "docs", "metadata"], { stdio: "inherit" })
        execFileSync("git", ["commit", "-m", msg], { stdio: "inherit" })
    } catch (error) {
        if (!skip && existsSync(fileName) && readFileSync(fileName, "utf8") === generated) {
            if (original === undefined) unlinkSync(fileName)
            else writeFileSync(fileName, original, "utf8")
            execFileSync("git", ["add", "--", fileName], { stdio: "inherit" })
        }
        throw error
    }
    execFileSync("git", ["push", "origin", `HEAD:${branch}`], { stdio: "inherit" })
}

main()
