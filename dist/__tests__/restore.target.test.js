"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const discord_js_1 = require("discord.js");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const harness_1 = require("./support/harness");
const structures_1 = require("../structures");
let harness;
(0, harness_1.useHarness)((booted) => (harness = booted));
const stored = (kind, duration, dueIn, name = "n") => (0, harness_1.persist)(new harness_1.Timer({ name, kind, code: `$testMark[${name}]`, duration, channelID: "chan-1" }), Date.now() + dueIn);
(0, node_test_1.describe)("when a timer cannot be rebuilt", () => {
    (0, node_test_1.it)("does not execute after cancellation during a Discord fetch", async () => {
        await stored(harness_1.TimerKind.timeout, 1000, -1000);
        const channels = harness.client.channels;
        const fetch = channels.fetch;
        try {
            channels.fetch = async () => {
                await harness.ext.timersManager.stop(harness_1.TimerKind.timeout, "n");
                return { id: "chan-1" };
            };
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
        }
        finally {
            channels.fetch = fetch;
        }
    });
    (0, node_test_1.it)("runs at the next startup if the process stops during a Discord fetch", async () => {
        await stored(harness_1.TimerKind.timeout, 1000, -1000);
        const channels = harness.client.channels;
        const fetch = channels.fetch;
        let left = null;
        try {
            channels.fetch = async () => {
                left = await harness_1.Database.get(harness_1.TimerKind.timeout, "n");
                harness.disarm();
                return { id: "chan-1" };
            };
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, []);
        }
        finally {
            channels.fetch = fetch;
        }
        // A stopped process cannot clean up, so the next one reads the record as it was during the request
        await harness_1.Database.set(left);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["n"]);
    });
    (0, node_test_1.it)("keeps the record when Discord is merely unreachable", async () => {
        for (const err of [
            (0, harness_1.apiError)(500, 0, "Internal Server Error"),
            (0, harness_1.apiError)(429, 0, "You are being rate limited"),
            (0, harness_1.apiError)(403, 50001, "Missing Access"),
            new Error("getaddrinfo ENOTFOUND discord.com"),
        ]) {
            await harness_1.Database.wipe();
            await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
            harness.channelError = err;
            await harness.ready();
            strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), `a timer was destroyed by a transient failure: ${err.message}`);
            strict_1.default.deepEqual(harness_1.marks, []);
        }
    });
    (0, node_test_1.it)("runs a due timer whose channel is gone, rather than throwing its code away", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, -60_000);
        harness.channelError = (0, harness_1.apiError)(404, 10003, "Unknown Channel");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("n"), 2000), "a missing channel stopped code that never used it");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null, "and a spent timeout still gives up its record");
    });
    (0, node_test_1.it)("drops the record when the code no longer compiles", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.timeout, code: "$if[", duration: 1000, channelID: "chan-1" }), Date.now() + 60_000);
        await harness.ready();
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("keeps an interval ticking once its target is gone, since the code decides what it needs", async () => {
        await stored(harness_1.TimerKind.interval, 60, -1000);
        harness.channelError = (0, harness_1.apiError)(404, 10003, "Unknown Channel");
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 2, 2000), `it ticked ${harness_1.marks.length} times`);
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.interval, "n"), "its record was thrown away anyway");
        strict_1.default.equal(harness.client.intervals.has("n"), true, "it was stood down anyway");
    });
    (0, node_test_1.it)("runs a guildOnly command whose channel is gone", async () => {
        harness.guilds.add("guild-1");
        harness.commands = [{ data: { name: "remind", path: "/commands/remind.js", guildOnly: true } }];
        harness.channelError = (0, harness_1.apiError)(404, 10003, "Unknown Channel");
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$guildID]",
            duration: 1000,
            channelID: "chan-1",
            guildID: "guild-1",
            path: "/commands/remind.js",
            commandName: "remind",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["guild-1"]);
    });
    (0, node_test_1.it)("keeps the record when ForgeScript does not let the command run", async () => {
        const fired = [];
        const onFire = () => void fired.push("fired");
        harness.ext.emitter.on("timerFire", onFire);
        harness.client.options.restrictions = { userIDs: ["owner"] };
        harness.users.set("user-1", { id: "user-1" });
        try {
            await (0, harness_1.persist)(new harness_1.Timer({
                name: "n",
                kind: harness_1.TimerKind.timeout,
                code: "$testMark[ran]",
                duration: 1000,
                authorID: "user-1",
            }), Date.now() - 1000);
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.deepEqual(fired, [], "it was reported as fired");
            strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "it was deleted without having run");
        }
        finally {
            delete harness.client.options.restrictions;
            harness.ext.emitter.off("timerFire", onFire);
        }
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["ran"], "the next startup did not run it");
    });
    (0, node_test_1.it)("warns about a blocked interval once and runs it as soon as it is allowed", async (t) => {
        const warn = t.mock.method(forgescript_1.Logger, "warn", () => undefined);
        harness.client.options.restrictions = { userIDs: ["owner"] };
        harness.users.set("user-1", { id: "user-1" });
        try {
            await (0, harness_1.persist)(new harness_1.Timer({
                name: "n",
                kind: harness_1.TimerKind.interval,
                code: "$testMark[ran]",
                duration: 50,
                authorID: "user-1",
            }), Date.now() - 1000);
            await harness.ready();
            await new Promise((resolve) => setTimeout(resolve, 300));
            strict_1.default.deepEqual(harness_1.marks, []);
            strict_1.default.equal(warn.mock.callCount(), 1, "it repeated the warning on every tick");
        }
        finally {
            delete harness.client.options.restrictions;
        }
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.includes("ran")), "the interval stopped");
    });
});
(0, node_test_1.describe)("rebuilding lazily", () => {
    (0, node_test_1.it)("touches nothing at boot for a timer that is not due", async () => {
        for (let i = 0; i < 20; i++)
            await stored(harness_1.TimerKind.timeout, 3_600_000, 60_000, `t${i}`);
        harness.fetches.channels = 0;
        await harness.ready();
        strict_1.default.equal(harness.fetches.channels, 0, "a boot must not cost a request per stored timer");
        strict_1.default.equal(harness.client.timeouts.size, 20, "they are still armed");
        strict_1.default.equal((await harness_1.Database.getAll()).length, 20);
    });
    (0, node_test_1.it)("keeps a distant timer whose channel is already gone", async () => {
        await stored(harness_1.TimerKind.timeout, 3_600_000, 60_000);
        harness.channelError = (0, harness_1.apiError)(404, 10003, "Unknown Channel");
        await harness.ready();
        strict_1.default.ok(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), "it is not due, so nothing was asked of Discord yet");
    });
    (0, node_test_1.it)("resolves the target once, not on every tick", async () => {
        await stored(harness_1.TimerKind.interval, 60, -1000);
        harness.fetches.channels = 0;
        await harness.ready();
        const reached = await (0, harness_1.waitFor)(() => harness_1.marks.length >= 3);
        harness.disarm();
        strict_1.default.ok(reached, `only ${harness_1.marks.length} ticks ran`);
        strict_1.default.equal(harness.fetches.channels, 1, `resolved ${harness.fetches.channels} times`);
    });
});
(0, node_test_1.describe)("timers with no channel", () => {
    (0, node_test_1.it)("restores and runs one scheduled outside of a channel", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.timeout, code: "$testMark[ready]", duration: 1000 }), Date.now() - 1000);
        harness.fetches.channels = 0;
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["ready"], "a clientReady timer must survive a restart like any other");
        strict_1.default.equal(harness.fetches.channels, 0, "there is no channel to ask for");
        strict_1.default.equal(await harness_1.Database.get(harness_1.TimerKind.timeout, "n"), null);
    });
    (0, node_test_1.it)("keeps ticking an interval that has no channel", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.interval, code: "$testMark[tick]", duration: 60 }), Date.now() - 1000);
        await harness.ready();
        const reached = await (0, harness_1.waitFor)(() => harness_1.marks.length >= 3);
        harness.disarm();
        strict_1.default.ok(reached, `only ${harness_1.marks.length} ticks ran`);
        strict_1.default.equal(harness.fetches.channels, 0);
    });
    (0, node_test_1.it)("is not affected by a channel outage", async () => {
        await (0, harness_1.persist)(new harness_1.Timer({ name: "n", kind: harness_1.TimerKind.timeout, code: "$testMark[ready]", duration: 1000 }), Date.now() - 1000);
        harness.channelError = (0, harness_1.apiError)(500, 0, "Internal Server Error");
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["ready"]);
    });
    (0, node_test_1.it)("still knows the guild of an event such as guildMemberAdd", async () => {
        harness.guilds.add("guild-1");
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$guildID]",
            duration: 1000,
            guildID: "guild-1",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["guild-1"]);
    });
});
(0, node_test_1.describe)("the command a timer came from", () => {
    (0, node_test_1.it)("is looked up once, not on every tick", async () => {
        harness.commands = [{ data: { name: "reminder", path: "/commands/reminder.js" } }];
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "beat",
            kind: harness_1.TimerKind.interval,
            code: "$testMark[tick]",
            duration: 50,
            channelID: "chan-1",
            path: "/commands/reminder.js",
        }), Date.now() + 50);
        await harness.ready();
        strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.filter((mark) => mark === "tick").length >= 3), "the interval never ticked");
        strict_1.default.equal(harness.fetches.commands, 1, `scanned the command list ${harness.fetches.commands} times`);
    });
    (0, node_test_1.it)("is handed back to the restored run", async () => {
        harness.commands = [
            { name: "other", data: { name: "remind", path: "/commands/other.js" } },
            { name: "remind", data: { name: "remind", path: "/commands/remind.js" } },
        ];
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$commandName]",
            duration: 1000,
            channelID: "chan-1",
            path: "/commands/remind.js",
            commandName: "remind",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["remind"], "$commandName must read the same command it did when scheduled");
    });
    for (const [which, name] of [
        ["a named", "remind"],
        ["an unnamed", undefined],
    ]) {
        (0, node_test_1.it)(`tells ${which} command from the others in its file`, async () => {
            harness.commands = [
                { name: "first", data: { name: "first", path: "/commands/pack.js" } },
                { name, data: { name, path: "/commands/pack.js" } },
            ];
            await (0, harness_1.persist)(new harness_1.Timer({
                name: "n",
                kind: harness_1.TimerKind.timeout,
                code: "$testMark[command:$commandName]",
                duration: 1000,
                channelID: "chan-1",
                path: "/commands/pack.js",
                commandName: name,
            }), Date.now() - 1000);
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, [`command:${name ?? ""}`]);
        });
    }
    (0, node_test_1.it)("is matched by name when the file has moved", async () => {
        harness.commands = [{ name: "remind", data: { name: "remind", path: "/commands/moved.js" } }];
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$commandName]",
            duration: 1000,
            channelID: "chan-1",
            path: "/commands/remind.js",
            commandName: "remind",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["remind"]);
    });
    (0, node_test_1.it)("is left null when the command is gone", async () => {
        harness.commands = [];
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[gone:$commandName]",
            duration: 1000,
            channelID: "chan-1",
            path: "/commands/removed.js",
            commandName: "removed",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["gone:"], "a missing command must not stop the timer from running");
    });
});
(0, node_test_1.describe)("the message a timer was scheduled from", () => {
    const withMessage = (messageID, code = "$testMark[$authorID]", authorID = "user-1") => (0, harness_1.persist)(new harness_1.Timer({
        name: "n",
        kind: harness_1.TimerKind.timeout,
        code,
        duration: 1000,
        channelID: "chan-msg",
        messageID,
        authorID,
    }), Date.now() - 1000);
    (0, node_test_1.beforeEach)(() => {
        harness.channels.set("chan-msg", {
            id: "chan-msg",
            messages: { fetch: async (id) => (id === "msg-1" ? { id, author: { id: "author-1" } } : null) },
        });
    });
    (0, node_test_1.it)("is fetched again and becomes the target", async () => {
        // The scheduling user's message identifies the original prefix command target
        await withMessage("msg-1", "$testMark[$authorID]", "author-1");
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["author-1"], "the run should be answering on the message, not on the channel");
    });
    (0, node_test_1.it)("does not hand the run its author, who only wrote the message a component sat on", async () => {
        harness.users.set("user-1", { id: "user-1" });
        await withMessage("msg-1");
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["user-1"], "a button's message belongs to whoever posted it, not to who clicked it");
    });
    (0, node_test_1.it)("falls back to the channel once the message is gone", async () => {
        harness.users.set("user-1", { id: "user-1" });
        await withMessage("msg-gone");
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["user-1"], "a deleted message must not cost the timer its run");
    });
    for (const [scheduler, authorID] of [
        ["is unknown, as with a reaction", null],
        ["is gone", "user-gone"],
    ]) {
        (0, node_test_1.it)(`leaves out the bot that wrote the message when the scheduling user ${scheduler}`, async () => {
            harness.commands = [{ data: { path: "/commands/panel.js" } }];
            harness.channels.set("chan-msg", {
                id: "chan-msg",
                messages: { fetch: async (id) => ({ id, author: { id: "bot-1", bot: true } }) },
            });
            await (0, harness_1.persist)(new harness_1.Timer({
                name: "n",
                kind: harness_1.TimerKind.timeout,
                code: "$testMark[author:$authorID]",
                duration: 1000,
                channelID: "chan-msg",
                messageID: "msg-1",
                path: "/commands/panel.js",
                authorID,
            }), Date.now() - 1000);
            await harness.ready();
            strict_1.default.deepEqual(harness_1.marks, ["author:"]);
        });
    }
});
(0, node_test_1.describe)("a timer scheduled from an interaction", () => {
    const press = (code, origin = {}) => (0, harness_1.run)(harness, `$setTimeout[${code};1h;n]`, Object.create(discord_js_1.ButtonInteraction.prototype, {
        id: { value: "click-1" },
        token: { value: "token-1" },
        user: { value: { id: "user-1" } },
        channel: { value: origin.channel ?? { id: "chan-1" } },
        guild: { value: origin.guild ?? null },
        message: { value: origin.message ?? null },
    }));
    const restart = async () => {
        const timer = await harness_1.Database.get(harness_1.TimerKind.timeout, "n");
        harness.disarm();
        await (0, harness_1.persist)(timer, Date.now() - 1000);
        await harness.ready();
    };
    const recordReplies = ({ mock }) => {
        const replies = [];
        const record = (webhook, kind, { content, flags }) => void replies.push([webhook.id, webhook.token, kind, content, Number(flags ?? 0)]);
        mock.method(discord_js_1.InteractionWebhook.prototype, "send", async function (options) {
            record(this, "follow-up", options);
        });
        mock.method(discord_js_1.InteractionWebhook.prototype, "editMessage", async function (id, options) {
            record(this, id, options);
        });
        return replies;
    };
    (0, node_test_1.it)("answers the interaction after a restart", async (t) => {
        const replies = recordReplies(t);
        await press("$interactionReply[reply]$ephemeral$interactionFollowUp[secret]");
        await restart();
        strict_1.default.deepEqual(replies, [
            ["app-1", "token-1", "@original", "reply", 0],
            ["app-1", "token-1", "follow-up", "secret", discord_js_1.MessageFlags.Ephemeral],
        ]);
    });
    (0, node_test_1.it)("answers the interaction when $executeTimer runs it", async (t) => {
        const replies = recordReplies(t);
        await press("$interactionReply[reply]");
        strict_1.default.equal(await (0, harness_1.run)(harness, "$executeTimer[timeout;n]"), "true");
        strict_1.default.deepEqual(replies, [["app-1", "token-1", "@original", "reply", 0]]);
    });
    (0, node_test_1.it)("still knows its message, channel, guild and user after a restart", async () => {
        const message = Object.create(discord_js_1.Message.prototype, { id: { value: "msg-1" } });
        const channel = { id: "chan-msg", messages: { fetch: async () => message } };
        harness.channels.set("chan-msg", channel);
        harness.guilds.add("guild-1");
        harness.users.set("user-1", { id: "user-1" });
        await press("$testMark[$messageID $channelID $guildID $authorID]", {
            channel,
            guild: { id: "guild-1" },
            message,
        });
        await restart();
        strict_1.default.deepEqual(harness_1.marks, ["msg-1 chan-msg guild-1 user-1"]);
    });
    (0, node_test_1.it)("runs code that reads missing interaction data after a restart", async () => {
        harness.client.applicationCommands = new forgescript_1.ApplicationCommandManager(harness.client);
        await press("$testMark[$hasEntitlement[1]|$applicationCommandDisplay]");
        await restart();
        strict_1.default.deepEqual(harness_1.marks, ["false|"]);
    });
    (0, node_test_1.it)("passes the interaction on to a timer that the restored code starts", async () => {
        await press("$setTimeout[$testMark[next];1h;next]");
        await restart();
        const next = await harness_1.Database.get(harness_1.TimerKind.timeout, "next");
        strict_1.default.deepEqual(next?.vars?.interaction, { id: "click-1", token: "token-1" });
    });
    (0, node_test_1.it)("keeps the token out of $interactionRawData", async () => {
        await press("$testMark[$interactionRawData]");
        await restart();
        strict_1.default.match(harness_1.marks[0], /click-1/);
        strict_1.default.doesNotMatch(harness_1.marks[0], /client|token/);
    });
});
(0, node_test_1.describe)("the user who scheduled a timer", () => {
    const hosted = (guildID = null) => (0, harness_1.persist)(new harness_1.Timer({
        name: "n",
        kind: harness_1.TimerKind.timeout,
        code: "$testMark[$authorID]",
        duration: 1000,
        channelID: "chan-1",
        authorID: "user-1",
        guildID,
    }), Date.now() - 1000);
    (0, node_test_1.it)("stands in as the author when the target has none", async () => {
        harness.users.set("user-1", { id: "user-1" });
        await hosted();
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["user-1"]);
    });
    (0, node_test_1.it)("stands in as the author of a timer in a guild too", async () => {
        harness.guilds.add("guild-1");
        harness.users.set("user-1", { id: "user-1" });
        harness.members.set("user-1", { id: "user-1", nickname: "scheduler" });
        await hosted("guild-1");
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0);
        strict_1.default.deepEqual(harness_1.marks, ["user-1"]);
    });
    (0, node_test_1.it)("stands in as the member too when the target has none", () => {
        const member = { id: "user-1", nickname: "scheduler" };
        // A restored channel target lacks the member provided by a message
        const ctx = new structures_1.TimerContext({ client: {}, data: {}, obj: {}, authorMember: member });
        strict_1.default.equal(ctx.member, member, "a run with no member of its own must borrow the scheduler's");
        const alone = new structures_1.TimerContext({ client: {}, data: {}, obj: {} });
        strict_1.default.equal(alone.member, null, "and with nobody to borrow from it stays empty");
    });
    (0, node_test_1.it)("leaves the run without an author when the user is gone", async () => {
        await hosted();
        await harness.ready();
        await (0, harness_1.waitFor)(() => harness_1.marks.length > 0, 2000);
        strict_1.default.deepEqual(harness_1.marks, [""], "a deleted user must not stop the timer running");
    });
    (0, node_test_1.it)("is looked up as a member even when the original message is theirs", async () => {
        harness.guilds.add("guild-1");
        harness.members.set("user-1", { id: "user-1", displayName: "scheduler" });
        // Discord leaves the member out of a fetched message, and the cache is empty after a restart
        harness.channels.set("chan-1", {
            id: "chan-1",
            messages: { fetch: async (id) => ({ id, author: { id: "user-1" }, member: null }) },
        });
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: "$testMark[$memberDisplayName]",
            duration: 1000,
            channelID: "chan-1",
            messageID: "msg-1",
            authorID: "user-1",
            guildID: "guild-1",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["scheduler"]);
    });
    (0, node_test_1.it)("gives way to a user the code loads itself", async () => {
        const other = "200000000000000002";
        harness.users.set("user-1", { id: "user-1" });
        harness.users.set(other, Object.assign(Object.create(discord_js_1.User.prototype), { id: other }));
        await (0, harness_1.persist)(new harness_1.Timer({
            name: "n",
            kind: harness_1.TimerKind.timeout,
            code: `$testMark[$authorID]$loadUserContext[${other}]$testMark[$authorID]`,
            duration: 1000,
            channelID: "chan-1",
            authorID: "user-1",
        }), Date.now() - 1000);
        await harness.ready();
        strict_1.default.deepEqual(harness_1.marks, ["user-1", other]);
    });
    (0, node_test_1.it)("gives way to the user of a component the code awaits", () => {
        const target = { id: "chan-1" };
        const ctx = new structures_1.TimerContext({ client: {}, data: {}, obj: target, target, author: { id: "user-1" } });
        strict_1.default.equal(ctx.user?.id, "user-1");
        // $awaitComponent runs its code in such a clone
        strict_1.default.equal(ctx.clone({ obj: { user: { id: "user-2" } } }).user?.id, "user-2");
    });
    /** Runs an interval whose author request fails at first. Returns what the ticks saw and the number of requests. */
    async function tickWithFailure(error) {
        const users = harness.client.users;
        const fetch = users.fetch;
        let requests = 0;
        users.fetch = async (id) => {
            if (requests++ === 0)
                throw error;
            return { id };
        };
        try {
            await (0, harness_1.persist)(new harness_1.Timer({
                name: "n",
                kind: harness_1.TimerKind.interval,
                code: "$testMark[author:$authorID]",
                duration: 50,
                channelID: "chan-1",
                authorID: "user-1",
            }), Date.now() - 1000);
            await harness.ready();
            strict_1.default.ok(await (0, harness_1.waitFor)(() => harness_1.marks.length >= 3), "the interval stopped");
            harness.disarm();
            return { ticks: harness_1.marks.slice(0, 3), requests };
        }
        finally {
            users.fetch = fetch;
        }
    }
    for (const [failure, error] of [
        ["an API error", (0, harness_1.apiError)(500, 0, "Internal Server Error")],
        ["a network error", new Error("getaddrinfo ENOTFOUND discord.com")],
    ]) {
        (0, node_test_1.it)(`is asked for again after ${failure}, but only until Discord answers`, async () => {
            strict_1.default.deepEqual(await tickWithFailure(error), {
                ticks: ["author:", "author:user-1", "author:user-1"],
                requests: 2,
            });
        });
    }
    (0, node_test_1.it)("is not asked for again once Discord says there is no such user", async () => {
        strict_1.default.deepEqual(await tickWithFailure((0, harness_1.apiError)(404, 10013, "Unknown User")), {
            ticks: ["author:", "author:", "author:"],
            requests: 1,
        });
    });
});
//# sourceMappingURL=restore.target.test.js.map