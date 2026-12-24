"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const discord_js_1 = require("discord.js");
const forge_db_1 = require("@tryforge/forge.db");
const __1 = require("../..");
if (!process.send)
    throw new Error("Run this fixture through the shard test.");
const timers = new __1.ForgeTimers();
const client = new forgescript_1.ForgeClient({
    intents: ["Guilds"],
    extensions: [new forge_db_1.ForgeDB({ type: "better-sqlite3" }), timers],
});
/** Channel seen by each run of `$testChannel`, or null if the run has no channel. */
const seen = [];
forgescript_1.FunctionManager.add(new forgescript_1.NativeFunction({
    name: "$testChannel",
    version: "1.0.0",
    description: "Records the channel this code runs in, for the test suite",
    unwrap: true,
    execute(ctx) {
        seen.push(ctx.channel?.id ?? null);
        return this.success();
    },
}));
// Every channel shares its guild's ID. discord.js still hides channels of guilds missing from this shard
client.rest.get = async (route) => {
    const id = route.split("/").pop();
    return { id, guild_id: id, type: 0, name: "general" };
};
Object.assign(client, {
    seen,
    async run(code, id) {
        const guild = client.guilds.cache.get(id) ?? Reflect.construct(discord_js_1.Guild, [client, { id, name: "guild", channels: [] }]);
        client.guilds.cache.set(id, guild);
        await forgescript_1.Interpreter.run(new forgescript_1.Context({
            client,
            data: forgescript_1.Compiler.compile(code),
            command: null,
            obj: { guild, channel: await client.channels.fetch(id) },
            doNotSend: true,
        }));
        return true;
    },
    async schedule() {
        const timer = new __1.Timer({ kind: __1.TimerKind.interval, name: "shared", duration: 60_000, code: "hello" });
        await client.timers.start(timer, async () => undefined);
        return true;
    },
});
// Signal IPC readiness without connecting to Discord
void timers.ready.then((ready) => {
    if (!ready)
        throw new Error("Could not open the shared test database.");
    process.send({ _ready: true });
});
//# sourceMappingURL=shard.js.map