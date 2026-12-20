"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const forgescript_1 = require("@tryforge/forgescript");
const __1 = require("../..");
const structures_1 = require("../../structures");
const schedule_1 = require("../../functions/schedule");
const overrides_1 = require("../../functions/overrides");
const scheduling_1 = require("../../functions/scheduling");
exports.default = new forgescript_1.NativeFunction({
    name: "$setInterval",
    version: "1.0.0",
    description: "Executes code after given duration until canceled",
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
            name: "time",
            description: "How long to wait for before running this code",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: Number.isFinite,
        },
        {
            name: "name",
            description: "The name for this interval",
            rest: false,
            type: forgescript_1.ArgType.String,
            check: (0, scheduling_1.nameFits)(__1.TimerKind.interval),
        },
        {
            name: "persist",
            description: "Whether this interval is re-armed on startup, overriding intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Boolean,
        },
        {
            name: "maxOverdue",
            description: "How stale a missed tick may be on startup before it is skipped, overriding intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Time,
            check: (ms) => ms >= 0,
        },
        {
            name: "restoredTicksLimit",
            description: "How many ticks missed while down to replay on startup, overriding intervalConfig",
            rest: false,
            type: forgescript_1.ArgType.Number,
            check: (limit) => limit >= 0,
        },
        {
            name: "data",
            description: "Anything to keep with this interval, read back with $timerData[data]",
            rest: false,
            type: forgescript_1.ArgType.String,
        },
    ],
    async execute(ctx) {
        const code = this.data.fields[0];
        const { args, return: rt } = await this["resolveMultipleArgs"](ctx, 1, 2, 3, 4, 5, 6);
        if (!this["isValidReturnType"](rt))
            return rt;
        const [time, name, persist, maxOverdue, restoredTicksLimit, data] = args;
        const invalid = (0, scheduling_1.schedulingError)(this, ctx, code);
        if (invalid)
            return invalid;
        const duration = time || 0;
        const { runtime, run, carries } = (0, structures_1.snapshotRunner)(ctx, (tick) => this["resolveCode"](tick, tick.watch(code)).catch(ctx.noop));
        const timer = new __1.Timer({
            ...(0, scheduling_1.originOf)(ctx),
            name: name || "",
            kind: __1.TimerKind.interval,
            code: code.rawValue,
            duration,
            config: (0, overrides_1.overridesOf)({ persist, maxOverdue, restoredTicksLimit }),
            data: data || null,
            // only a record needs them, and it warns about the ones it cannot keep
            vars: name ? (0, structures_1.snapshotVars)(runtime, this.fn.name) : undefined,
        });
        // an unnamed one has no record for its code to read, only the data it was given
        if (name || data)
            carries(timer);
        if (!name) {
            (0, schedule_1.setLongInterval)(duration, () => {
                timer.advance();
                return run();
            });
            return this.success();
        }
        await __1.ForgeTimers.of(ctx.client).timersManager.start(timer, run);
        return this.success();
    },
});
//# sourceMappingURL=setInterval.js.map