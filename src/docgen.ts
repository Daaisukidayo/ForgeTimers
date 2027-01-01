import { generateMetadata } from "@tryforge/forgescript"
import fs from "node:fs"
import { join } from "node:path"
import { HANDLER } from "./managers"

// The metadata keeps the order in which files are read, and Windows and Linux order them differently
const { readdirSync } = fs
fs.readdirSync = ((path: string) => readdirSync(path).sort()) as typeof readdirSync

generateMetadata(
    join(__dirname, "..", "dist", "native"),
    "native",
    HANDLER,
    undefined,
    undefined,
    join(__dirname, "..", "dist", "events")
)
