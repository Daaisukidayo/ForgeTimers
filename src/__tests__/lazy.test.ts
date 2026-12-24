import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"

/** Optional packages required by each storage backend. */
const BACKEND_PACKAGES = ["typeorm", "reflect-metadata", "@tryforge/forge.db", "@quoriel/db"]

/** Returns false for packages that cannot be resolved. */
const loaded = (pkg: string) => {
    try {
        return !!require.cache[require.resolve(pkg)]
    } catch {
        return false
    }
}

// Importing the harness would load ForgeDB before the test
const home = process.cwd()
const folder = mkdtempSync(join(tmpdir(), "forgetimers-lazy-"))

before(() => process.chdir(folder))

after(() => {
    process.chdir(home)
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe("what importing the package costs", () => {
    it("loads no backend's dependencies until one is picked", async () => {
        await import("..")

        for (const pkg of BACKEND_PACKAGES) {
            assert.equal(loaded(pkg), false, `${pkg} was loaded just by importing ForgeTimers`)
        }
    })

    it("loads only what the chosen backend needs", async () => {
        const { Database } = await import("../structures")
        await Database.use("quorieldb")

        assert.equal(loaded("@quoriel/db"), true, "the picked backend must be loaded")
        assert.equal(loaded("typeorm"), false, "the other backend's ORM must stay out")

        await Database.destroy()
    })

    it("refuses to open a backend whose packages are missing", async () => {
        const { Database } = await import("../structures")
        const resolve = require("node:module")._resolveFilename

        require("node:module")._resolveFilename = function (request: string, ...rest: unknown[]) {
            if (request === "@tryforge/forge.db") {
                const err = Object.assign(new Error(`Cannot find module '${request}'`), { code: "MODULE_NOT_FOUND" })
                throw err
            }
            return resolve.call(this, request, ...rest)
        }

        try {
            await assert.rejects(Database.open("forgedb"), /could not be opened/)
        } finally {
            require("node:module")._resolveFilename = resolve
        }
    })

    it("names the module that actually went missing, not just the backend", async () => {
        const { Database } = await import("../structures")
        const resolve = require("node:module")._resolveFilename

        // Simulate a missing TypeORM dependency with ForgeDB installed
        require("node:module")._resolveFilename = function (request: string, ...rest: unknown[]) {
            if (request === "typeorm") {
                throw Object.assign(new Error(`Cannot find module '${request}'`), { code: "MODULE_NOT_FOUND" })
            }
            return resolve.call(this, request, ...rest)
        }

        try {
            await assert.rejects(Database.open("forgedb"), /npm i typeorm/)
        } finally {
            require("node:module")._resolveFilename = resolve
        }
    })

    it("exports the stores the loader reaches for", async () => {
        const quoriel = await import("../structures/stores/QuorielDBStore")
        const forge = await import("../structures/stores/ForgeDBStore")

        // Check that the loader still resolves both exported class names
        assert.equal(typeof quoriel.QuorielDBStore, "function", "QuorielDBStore is what load() constructs")
        assert.equal(typeof forge.ForgeDBStore, "function", "ForgeDBStore is what load() constructs")
    })
})
