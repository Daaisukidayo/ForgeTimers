import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseMessage } from "../@build/commit"

describe("the commit script", () => {
    it("reads --hide anywhere and keeps the rest of the message", () => {
        assert.deepEqual(parseMessage("  Fixed $x  --hide "), { message: "Fixed $x", hide: true })
        assert.deepEqual(parseMessage("--HIDE Fixed $x"), { message: "Fixed $x", hide: true })
        assert.deepEqual(parseMessage("Fixed a -- b and x--y"), { message: "Fixed a -- b and x--y", hide: false })
    })

    it("rejects other flags and an empty message", () => {
        assert.throws(() => parseMessage("Fixed $x --hdie"), /^Error: --hdie is not a valid flag\.$/)
        assert.throws(() => parseMessage("Fixed $x --hide."), /^Error: --hide\. is not a valid flag\.$/)
        assert.throws(() => parseMessage(" --hide "), /^Error: Enter a commit message\.$/)
    })
})
