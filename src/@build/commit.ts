import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import prompt from "./prompt"

const fileName = "./metadata/changelogs.json"

/** Returns the output of a Git command, or null if it fails. */
function git(...args: string[]) {
    const run = spawnSync("git", args, { encoding: "utf8" })
    return run.status === 0 ? run.stdout.trim() : null
}

const shown = (...args: string[]) => execFileSync("git", args, { stdio: "inherit" })

const npm = (script: string) =>
    execFileSync(process.execPath, [process.env.npm_execpath!, "run", script], { stdio: "inherit" })

export function parseMessage(input: string) {
    let hide = false
    const message = input
        .trim()
        .split(/\s+/)
        .filter((word) => {
            if (!/^--\w/.test(word)) return true
            if (word.toLowerCase() !== "--hide") throw new Error(`${word} is not a valid flag.`)
            hide = true
            return false
        })
        .join(" ")

    if (!message) throw new Error("Enter a commit message.")
    return { message, hide }
}

async function main() {
    if (!process.env.npm_execpath) throw new Error("Run this script through npm.")

    const { message, hide } = parseMessage(await prompt("Please write the commit message: "))
    const input = (await prompt("Write the branch name to push to (defaults to dev): ")).trim() || "dev"

    const branch = git("check-ref-format", "--branch", input)
    if (!branch) throw new Error(`${input} is not a valid branch name.`)

    const author = git("config", "user.name")
    if (!author) throw new Error("Set user.name in the Git config.")
    if (!git("status", "--porcelain")) throw new Error("There is nothing to commit.")
    if (git("fetch", "origin") === null) throw new Error("Could not fetch origin.")

    const local = git("rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)
    const remote = git("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`)
    if (local && remote && git("merge-base", "--is-ancestor", remote, local) === null) {
        throw new Error(`Branch ${branch} is behind origin/${branch}. Pull it first.`)
    }

    const from = git("branch", "--show-current")
    if (from !== branch) shown("switch", ...(local || remote ? [branch] : ["-c", branch]))

    const changelog = readFileSync(fileName, "utf8")
    const index = git("write-tree")
    try {
        if (!index) throw new Error("Resolve the merge conflicts first.")
        // TypeDoc links only the files that Git knows, so new files are added before the generation
        shown("add", ".")
        // Another branch can have other natives than the compiled ones
        if (from !== branch) npm("compile")
        npm("generate")

        if (!hide) {
            const { version } = require("../../package.json")
            const json: Record<string, object[]> = JSON.parse(changelog)
            json[version] = [{ message, timestamp: new Date(), author }, ...(json[version] ?? [])]
            writeFileSync(fileName, JSON.stringify(json), "utf8")
        }

        // The generation also writes the version into new natives and events
        shown("add", ".")
        shown("commit", "-m", message)
    } catch (error) {
        writeFileSync(fileName, changelog, "utf8")
        if (index) git("read-tree", index)
        if (from && from !== branch) {
            if (git("switch", from) === null) console.error(`Could not switch back to ${from}.`)
            else if (!local) git("branch", "-d", branch)
        }
        throw error
    }

    try {
        shown("push", "-u", "origin", branch)
    } catch {
        throw new Error(
            `The commit is made, but the push to origin/${branch} failed. Run only the push again: git push -u origin ${branch}`
        )
    }
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : error)
        process.exitCode = 1
    })
}
