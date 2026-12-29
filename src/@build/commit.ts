import { execFileSync, execSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import prompt from "./prompt"

const path = "./metadata"
if (!existsSync(path)) mkdirSync(path)

async function main() {
    let skip = false

    const msg = (await prompt("Please write the commit message: "))
        .replace(/(?<!\S)--(\w\S*)\s*/g, (_, flag: string) => {
            const name = flag.toLowerCase()

            switch (name) {
                case "hide": {
                    skip = true
                    break
                }

                default: {
                    throw new Error(`--${name} is not a valid flag.`)
                }
            }

            return ""
        })
        .trim()
    if (!msg) throw new Error("Enter a commit message.")

    const branch = (await prompt("Write the branch name to push to (defaults to dev): ")).trim() || "dev"
    const author = execSync("git config user.name").toString().trim()

    const from = execSync("git branch --show-current").toString().trim()
    if (!from) throw new Error("Switch to a branch before committing.")
    if (!execSync("git status --porcelain").length) throw new Error("There is nothing to commit.")

    execSync("git fetch origin", { stdio: "inherit" })
    const refs = execFileSync("git", ["branch", "-a", "--format=%(refname)", "--list", branch, `origin/${branch}`])
        .toString()
        .split("\n")
        .filter(Boolean)
    if (refs.length > 1 && execFileSync("git", ["rev-list", "-1", `${branch}..origin/${branch}`]).length) {
        throw new Error(`Branch ${branch} is behind origin/${branch}. Pull it first.`)
    }

    if (from !== branch) {
        execFileSync("git", ["switch", ...(refs.length ? [] : ["-c"]), branch], { stdio: "inherit" })
    }

    const fileName = join(path, "changelogs.json")
    const index = execSync("git write-tree").toString().trim()
    let changelog: string | undefined

    try {
        if (from !== branch) execSync("npm run compile", { stdio: "inherit" })

        execFileSync("git", ["add", "."], { stdio: "inherit" })
        process.env.DOCS_BRANCH = branch
        execSync("npm run generate", { stdio: "inherit" })

        if (!skip) {
            const version = require("../../package.json").version
            changelog = existsSync(fileName) ? readFileSync(fileName, "utf-8") : "{}"
            const json: Record<string, object[]> = JSON.parse(changelog)
            json[version] ??= []
            json[version].unshift({
                message: msg,
                timestamp: new Date(),
                author,
            })
            writeFileSync(fileName, JSON.stringify(json), "utf-8")
        }

        execFileSync("git", ["add", "."], { stdio: "inherit" })
        execFileSync("git", ["commit", "-m", msg], { stdio: "inherit" })
    } catch (error) {
        try {
            if (changelog !== undefined) writeFileSync(fileName, changelog, "utf-8")
        } catch {
            console.error(`Could not restore ${fileName}.`)
        }

        if (spawnSync("git", ["read-tree", index]).status !== 0) console.error("Could not restore the staged files.")
        if (from !== branch) {
            if (spawnSync("git", ["switch", from]).status !== 0) console.error(`Could not switch back to ${from}.`)
            else if (!refs.length) spawnSync("git", ["branch", "-d", branch])
        }
        throw error
    }

    execFileSync("git", ["push", "-u", "origin", branch], { stdio: "inherit" })
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
})
