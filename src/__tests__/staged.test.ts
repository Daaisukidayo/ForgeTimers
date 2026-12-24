import assert from "node:assert/strict"
import { it } from "node:test"
import { stagedInputs } from "../@build/staged"

it("rejects unstaged and untracked build inputs before generation", () => {
    for (const flag of ["--name-only", "--others"]) {
        assert.throws(() => stagedInputs((args) => (args.includes(flag) ? "src/new.ts" : "")), /src\/new.ts/)
    }
})

it("tracks the staged build inputs independently of generated files", () => {
    const snapshot = (id: string) =>
        stagedInputs((args) => {
            assert.ok(args.includes("src") && args.includes("README.md") && args.includes("guides"))
            assert.ok(!args.includes("dist") && !args.includes("docs"))
            return args.includes("--stage") ? id : ""
        })
    assert.notEqual(snapshot("before"), snapshot("after"))
})
