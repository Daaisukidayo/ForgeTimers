"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.schedulingError = schedulingError;
exports.nameFits = nameFits;
exports.originOf = originOf;
const forgescript_1 = require("@tryforge/forgescript");
const __1 = require("..");
const structures_1 = require("../structures");
/**
 * The error a scheduling call fails with, null when it can go ahead.
 * @param fn The scheduling native.
 * @param ctx Context of the scheduling call.
 * @param code The code field. Only forgescript 2.7.0 and newer keep its raw text.
 */
function schedulingError(fn, ctx, code) {
    if (typeof code.rawValue === "string")
        return null;
    return fn.error(forgescript_1.ErrorType.UnsupportedExtensionVersion, __1.ForgeTimers.of(ctx.client).name, ctx.client.version);
}
/**
 * Arg check that a name fits the key column of its kind.
 * @param kind Kind the name goes under.
 */
function nameFits(kind) {
    return (name) => name.length <= structures_1.Timer.maxNameLength(kind);
}
/**
 * Where a timer was scheduled from. The same fields for every kind.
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
//# sourceMappingURL=scheduling.js.map