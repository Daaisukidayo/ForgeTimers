import { Compiler, Context, ForgeClient, FunctionManager, Interpreter, NativeFunction } from "@tryforge/forgescript"
import { Guild } from "discord.js"
import { ForgeDB } from "@tryforge/forge.db"
import { ForgeTimers, Timer, TimerKind } from "../.."

if (!process.send) throw new Error("Run this fixture through the shard test.")

const timers = new ForgeTimers()
const client = new ForgeClient({
    intents: ["Guilds"],
    extensions: [new ForgeDB({ type: "better-sqlite3" }), timers],
})

/** Channel seen by each run of `$testChannel`, or null if the run has no channel. */
const seen: Array<string | null> = []

FunctionManager.add(
    new NativeFunction({
        name: "$testChannel",
        version: "1.0.0",
        description: "Records the channel this code runs in, for the test suite",
        unwrap: true,
        execute(ctx: Context) {
            seen.push(ctx.channel?.id ?? null)
            return this.success()
        },
    })
)

// Every channel shares its guild's ID. discord.js still hides channels of guilds missing from this shard
client.rest.get = async (route) => {
    const id = route.split("/").pop()
    return { id, guild_id: id, type: 0, name: "general" }
}

Object.assign(client, {
    seen,
    async run(code: string, id: string) {
        const guild: Guild =
            client.guilds.cache.get(id) ?? Reflect.construct(Guild, [client, { id, name: "guild", channels: [] }])
        client.guilds.cache.set(id, guild)
        await Interpreter.run(
            new Context({
                client,
                data: Compiler.compile(code),
                command: null,
                obj: { guild, channel: await client.channels.fetch(id) } as never,
                doNotSend: true,
            })
        )
        return true
    },
    async schedule() {
        const timer = new Timer({ kind: TimerKind.interval, name: "shared", duration: 60_000, code: "hello" })
        await client.timers.start(timer, async () => undefined)
        return true
    },
})

// Signal IPC readiness without connecting to Discord
void timers.ready.then((ready) => {
    if (!ready) throw new Error("Could not open the shared test database.")
    process.send!({ _ready: true })
})
