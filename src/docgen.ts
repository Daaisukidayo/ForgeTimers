import { generateMetadata } from "@tryforge/forgescript"
import { join } from "node:path"
import { HANDLER } from "./managers"

generateMetadata(
    join(__dirname, "..", "dist", "native"),
    "native",
    HANDLER,
    undefined,
    undefined,
    join(__dirname, "..", "dist", "events")
)
