"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const dotenv_1 = require("dotenv");
const discord_js_1 = require("discord.js");
const index_1 = require("../../index");
const types_1 = require("../../types");
const node_path_1 = require("node:path");
const forge_db_1 = require("@tryforge/forge.db");
const smoke_1 = require("./smoke");
(0, dotenv_1.config)({ quiet: true });
/** Enables restart checks in the interactive test client. */
const smoke = process.env.SMOKE === "1";
/** Storage backend for this run. Interactive sessions use ForgeDB. */
const storage = smoke ? (process.env.SMOKE_STORAGE ?? "forgedb") : "forgedb";
/** Source backend for a migration on this startup. */
const migrateFrom = smoke ? process.env.SMOKE_MIGRATE_FROM || undefined : undefined;
/** Events enabled only during restart checks. */
const WATCHED = [types_1.TimerEvent.timerStart, types_1.TimerEvent.timerFire, types_1.TimerEvent.timerRestore];
const timer = new index_1.ForgeTimers({
    storage,
    migrateFrom,
    events: smoke ? WATCHED : undefined,
    timeoutConfig: {
    // maxOverdue: 5_000
    },
    intervalConfig: {
        // Restart checks count live ticks only, so they skip replays
        restoredTicksLimit: smoke ? 0 : Infinity,
        // maxOverdue: 30_000
    },
});
function quorielDB() {
    const { QuorielDB } = require("@quoriel/db");
    return new QuorielDB();
}
const databaseFor = (which) => which === "quorieldb" ? quorielDB() : new forge_db_1.ForgeDB({ type: "better-sqlite3" });
// Migration requires the source extension to read existing records
const databases = migrateFrom && migrateFrom !== storage ? [databaseFor(storage), databaseFor(migrateFrom)] : [databaseFor(storage)];
const client = new forgescript_1.ForgeClient({
    logLevel: forgescript_1.LogPriority.High,
    intents: ["Guilds", "MessageContent", "GuildMessages", "DirectMessages"],
    events: ["clientReady", "messageCreate", "interactionCreate"],
    extensions: [...databases, timer],
    mobile: true,
    prefixes: ["!", "<@$botID>"],
    token: process.env.TOKEN,
});
for (const database of databases)
    if (database instanceof forge_db_1.ForgeDB)
        database.variables({});
client.commands.add({
    type: discord_js_1.Events.ClientReady,
    code: `
    $logger[Info;Ready on client $username[$botID]]
    $setStatus[online;Custom;Testing ForgeTimers]
    `,
});
if (!smoke) {
    client.commands.add({
        name: "eval",
        aliases: ["e"],
        type: discord_js_1.Events.MessageCreate,
        code: `
    $let[text;$eval[$message;false]]
    $if[$charCount[$get[text]]>1950;$attachment[$get[text];result.json;true];$codeBlock[$get[text];JSON]]
    `,
    });
    client.commands.add({
        name: "js",
        type: discord_js_1.Events.MessageCreate,
        code: `
        $let[text;$replace[$djsEval[$message];<ref *1> ;;1]]
        $if[$charCount[$get[text]]>1950;$attachment[$get[text];result.json;true];$codeBlock[$get[text];JSON]]
    `,
    });
}
forgescript_1.FunctionManager.load((0, node_path_1.join)(__dirname, "custom"));
if (smoke) {
    const plan = (0, smoke_1.readPlan)();
    client.commands.add({
        type: discord_js_1.Events.ClientReady,
        code: plan ? smoke_1.VERIFY_CODE : smoke_1.SEED_CODE,
    });
    for (const event of WATCHED)
        timer.commands.add({ type: event, code: (0, smoke_1.eventCode)(event) });
    timer.commands.add({ type: types_1.TimerEvent.timerFire, code: smoke_1.EVENT_MESSAGE_CODE });
    // $sendMessage finds the channel in the cache and needs a real channel class
    client.channels.cache.set(smoke_1.CHANNEL, Object.assign(Object.create(discord_js_1.TextChannel.prototype), {
        id: smoke_1.CHANNEL,
        messages: {},
        send: async () => ({ id: smoke_1.MESSAGE }),
    }));
    // Discord sends an interaction only after a click, so stand-ins press the button and receive the reply
    client.commands.add({ type: discord_js_1.Events.InteractionCreate, code: smoke_1.PRESS_CODE });
    Object.assign(discord_js_1.InteractionWebhook.prototype, { editMessage: async () => ({ id: smoke_1.REPLY }) });
    client.once(discord_js_1.Events.ClientReady, () => {
        const press = Object.assign(Object.create(discord_js_1.ButtonInteraction.prototype), {
            client,
            id: "1",
            token: "smoke",
            type: discord_js_1.InteractionType.MessageComponent,
            channelId: smoke_1.CHANNEL,
        });
        if (!plan)
            client.emit(discord_js_1.Events.InteractionCreate, press);
        void (0, smoke_1.runSmoke)(plan);
    });
}
client.login();
//# sourceMappingURL=client.js.map