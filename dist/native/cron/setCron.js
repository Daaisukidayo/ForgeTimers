"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const __1 = require("../..");
const structures_1 = require("../../structures");
const cron_1 = require("../../functions/cron");
const overrides_1 = require("../../functions/overrides");
const scheduling_1 = require("../../functions/scheduling");
exports.default = new forgescript_1.NativeFunction({
    name: "$setCron",
    version: "2.0.0",
    description: "Executes code on a cron expression",
    aliases: ["$addCron", "$cron"],
    unwrap: false,
    brackets: true,
    args: [
        {
            name: "code",
            description: "The code to execute",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "expression",
            description: "The cron expression to run it on, such as 0 9 * * 1-5",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "name",
            description: "The name for this cron",
            rest: false,
            required: true,
            type: forgescript_1.ArgType.String,
            check: (0, scheduling_1.nameFits)(__1.TimerKind.cron),
        },
        {
            name: "timezone",
            description: "The zone to read the expression in, such as Europe/London",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
        {
            name: "persist",
            description: "Whether this cron is re-armed on startup, overriding cronConfig",
            rest: false,
            type: forgescript_1.ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "How stale a missed occurrence may be on startup before it is skipped",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "How many occurrences missed while down to replay on startup, overriding cronConfig",
            rest: false,
            type: forgescript_1.ArgType.Number,
            check: (limit) => limit >= 0,
        },
        {
            name: "data",
            description: "Anything to keep with this cron, read back with $timerData[data]",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields[0];
        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6, 7);
        if (!this["isValidReturnType"](rt))
            return rt;
        const [expression, name, timezone, persist, maxOverdue, restoredTicksLimit, data] = args;
        const invalid = (0, scheduling_1.schedulingError)(this, ctx, code);
        if (invalid)
            return invalid;
        const zone = timezone || ctx.timezone;
        const invalidCron = (0, cron_1.cronError)(expression, zone);
        if (invalidCron)
            return this.customError(`"${expression}" is not a cron expression: ${invalidCron}`);
        const { runtime, run, carries } = (0, structures_1.snapshotRunner)(ctx, (tick) => this["resolveCode"](tick, tick.watch(code)).catch(ctx.noop));
        const timer = new __1.Timer({
            ...(0, scheduling_1.originOf)(ctx),
            name,
            kind: __1.TimerKind.cron,
            code: code.rawValue,
            cron: expression,
            timezone: zone,
            config: (0, overrides_1.overridesOf)({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
            vars: (0, structures_1.snapshotVars)(runtime, this.fn.name),
        });
        carries(timer);
        await __1.ForgeTimers.of(ctx.client).timersManager.start(timer, run);
        return this.success();
    },
});
//# sourceMappingURL=setCron.js.map