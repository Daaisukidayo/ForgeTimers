import { ForgeClient, ForgeExtension, LogPriority, FunctionManager } from "@tryforge/forgescript"
import { config } from "dotenv"
import { ButtonInteraction, Events, InteractionType, InteractionWebhook, TextChannel } from "discord.js"
import { ForgeTimers } from "../../index"
import { TimerEvent } from "../../types"
import { TimerStorage } from "../../structures"
import { join } from "node:path"
import { ForgeDB } from "@tryforge/forge.db"
import {
    CHANNEL,
    eventCode,
    EVENT_MESSAGE_CODE,
    MESSAGE,
    PRESS_CODE,
    readPlan,
    REPLY,
    runSmoke,
    SEED_CODE,
    VERIFY_CODE,
} from "./smoke"
config({ quiet: true })

/** Enables restart checks in the interactive test client. */
const smoke = process.env.SMOKE === "1"

/** Storage backend for this run. Interactive sessions use ForgeDB. */
const storage = smoke ? ((process.env.SMOKE_STORAGE as TimerStorage) ?? "forgedb") : "forgedb"

/** Source backend for a migration on this startup. */
const migrateFrom = smoke ? (process.env.SMOKE_MIGRATE_FROM as TimerStorage) || undefined : undefined

/** Events enabled only during restart checks. */
const WATCHED = [TimerEvent.timerStart, TimerEvent.timerFire, TimerEvent.timerRestore]

const timer = new ForgeTimers({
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
})

function quorielDB(): ForgeExtension {
    const { QuorielDB } = require("@quoriel/db") as { QuorielDB: new () => ForgeExtension }
    return new QuorielDB()
}

const databaseFor = (which: TimerStorage) =>
    which === "quorieldb" ? quorielDB() : new ForgeDB({ type: "better-sqlite3" })

// Migration requires the source extension to read existing records
const databases =
    migrateFrom && migrateFrom !== storage ? [databaseFor(storage), databaseFor(migrateFrom)] : [databaseFor(storage)]

const client = new ForgeClient({
    logLevel: LogPriority.High,
    intents: ["Guilds", "MessageContent", "GuildMessages", "DirectMessages"],
    events: ["clientReady", "messageCreate", "interactionCreate"],
    extensions: [...databases, timer],
    mobile: true,
    prefixes: ["!", "<@$botID>"],
    token: process.env.TOKEN,
})

for (const database of databases) if (database instanceof ForgeDB) database.variables({})

client.commands.add({
    type: Events.ClientReady,
    code: `
    $logger[Info;Ready on client $username[$botID]]
    $setStatus[online;Custom;Testing ForgeTimers]
    `,
})

if (!smoke) {
    client.commands.add({
        name: "eval",
        aliases: ["e"],
        type: Events.MessageCreate,
        code: `
    $let[text;$eval[$message;false]]
    $if[$charCount[$get[text]]>1950;$attachment[$get[text];result.json;true];$codeBlock[$get[text];JSON]]
    `,
    })

    client.commands.add({
        name: "js",
        type: Events.MessageCreate,
        code: `
        $let[text;$replace[$djsEval[$message];<ref *1> ;;1]]
        $if[$charCount[$get[text]]>1950;$attachment[$get[text];result.json;true];$codeBlock[$get[text];JSON]]
    `,
    })
}
FunctionManager.load(join(__dirname, "custom"))

if (smoke) {
    const plan = readPlan()

    client.commands.add({
        type: Events.ClientReady,
        code: plan ? VERIFY_CODE : SEED_CODE,
    })

    for (const event of WATCHED) timer.commands.add({ type: event, code: eventCode(event) })

    timer.commands.add({ type: TimerEvent.timerFire, code: EVENT_MESSAGE_CODE })

    // $sendMessage finds the channel in the cache and needs a real channel class
    client.channels.cache.set(
        CHANNEL,
        Object.assign(Object.create(TextChannel.prototype), {
            id: CHANNEL,
            messages: {},
            send: async () => ({ id: MESSAGE }),
        })
    )

    // Discord sends an interaction only after a click, so stand-ins press the button and receive the reply
    client.commands.add({ type: Events.InteractionCreate, code: PRESS_CODE })
    Object.assign(InteractionWebhook.prototype, { editMessage: async () => ({ id: REPLY }) })

    client.once(Events.ClientReady, () => {
        const press = Object.assign(Object.create(ButtonInteraction.prototype), {
            client,
            id: "1",
            token: "smoke",
            type: InteractionType.MessageComponent,
            channelId: CHANNEL,
        })
        if (!plan) client.emit(Events.InteractionCreate, press)
        void runSmoke(plan)
    })
}

client.login()
