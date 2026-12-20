import { execFileSync, execSync } from "child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import prompt from "../functions/prompt"
import { join } from "path"

const path = "./metadata"
if (!existsSync(path)) mkdirSync(path)

const version = require("../../package.json").version

async function main() {
    let skip = false

    const msg = (await prompt("Please write the commit message: "))
        .replace(/(^|\s)--hide(?=\s|$)/gi, () => {
            skip = true
            return ""
        })
        .trim()

    const flag = msg.match(/(?:^|\s)(--\w+)/)
    if (flag) throw new Error(`${flag[1]} is not a valid flag.`)

    const branch = (await prompt("Write the branch name to push to (defaults to dev): ")) || "dev"

    const fileName = join(path, "changelogs.json")
    const json: Record<string, object[]> = existsSync(fileName) ? JSON.parse(readFileSync(fileName, "utf-8")) : {}
    json[version] ??= []
    const author = execSync("git config user.name").toString().trim()
    if (!skip) {
        json[version].unshift({
            message: msg,
            timestamp: new Date(),
            author,
        })
        writeFileSync(fileName, JSON.stringify(json), "utf-8")
    }

    execFileSync("git", ["add", "."], { stdio: "inherit" })
    execFileSync("git", ["commit", "-m", msg], { stdio: "inherit" })
    execFileSync("git", ["push", "origin", `HEAD:${branch}`], { stdio: "inherit" })
}

main()
