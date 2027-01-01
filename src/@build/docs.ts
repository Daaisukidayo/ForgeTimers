import { execSync } from "node:child_process"
import prompt from "./prompt"

async function main() {
    let input = process.env.DOCS_BRANCH ?? ""
    if (!input && process.stdin.isTTY) {
        input = await prompt("Write the branch name to use for docs (defaults to dev): ")
    }
    const branch = input.trim() === "main" ? "main" : "dev"

    execSync(`npx typedoc --gitRevision ${branch}`, { stdio: "inherit" })
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
})
