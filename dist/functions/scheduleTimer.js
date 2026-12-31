"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.schedulingError = schedulingError;
exports.nameFits = nameFits;
exports.originOf = originOf;
exports.scheduleTimer = scheduleTimer;
const forgescript_1 = require("@tryforge/forgescript");
const ForgeTimers_1 = require("../structures/ForgeTimers");
const Timer_1 = require("../structures/Timer");
const snapshotRunner_1 = require("./snapshotRunner");
const PersistedVars_1 = require("../structures/PersistedVars");
const longTimers_1 = require("./longTimers");
/**
 * Returns a scheduling error or null if the timer can be scheduled.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code Code field with raw text available since ForgeScript 2.7.0.
 */
function schedulingError(fn, ctx, code) {
    if (typeof code.rawValue === "string")
        return null;
    return fn.error(forgescript_1.ErrorType.UnsupportedExtensionVersion, ForgeTimers_1.ForgeTimers.of(ctx.client).name, ctx.client.version);
}
/**
 * Checks that the timer name fits the storage key for its kind.
 */
function nameFits(kind) {
    return (name) => name.length <= Timer_1.Timer.maxNameLength(kind);
}
/**
 * Captures the scheduling context shared by all timer kinds.
 * @param ctx Context of the scheduling call.
 */
function originOf(ctx) {
    return {
        path: ctx.cmd?.data.path ?? null,
        commandName: ctx.cmd?.data.name ?? null,
        guildID: ctx.guild?.id ?? null,
        channelID: ctx.channel?.id ?? null,
        authorID: ctx.user?.id ?? null,
        messageID: ctx.message?.id ?? null,
        args: ctx.args.length ? [...ctx.args] : undefined,
    };
}
async function scheduleTimer(ctx, fn, code, options) {
    const { runtime, run, carries } = (0, snapshotRunner_1.snapshotRunner)(ctx, (tick) => fn["resolveCode"](tick, tick.trackErrors(code)).catch(ctx.noop));
    // A cron is saved even if its name is blank
    const saved = !!options.name || options.kind === Timer_1.TimerKind.cron;
    const vars = saved ? (0, PersistedVars_1.snapshotVars)(runtime, fn.fn.name) : undefined;
    if (vars && ctx.interaction)
        vars.interaction = { id: ctx.interaction.id, token: ctx.interaction.token };
    const timer = new Timer_1.Timer({
        ...originOf(ctx),
        ...options,
        code: code.rawValue,
        vars,
    });
    if (saved || options.data)
        carries(timer);
    if (saved)
        await ctx.client.timers.start(timer, run, "stored");
    else if (options.kind === Timer_1.TimerKind.interval)
        (0, longTimers_1.setLongInterval)(options.duration, () => {
            timer.advance();
            return run();
        });
    else
        (0, longTimers_1.setLongTimeout)(options.duration, run);
}
//# sourceMappingURL=scheduleTimer.js.map