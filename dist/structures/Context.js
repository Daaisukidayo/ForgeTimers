"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerContext = void 0;
exports.snapshotRunner = snapshotRunner;
const forgescript_1 = require("@tryforge/forgescript");
const node_async_hooks_1 = require("node:async_hooks");
/**
 * Runner for a timer scheduled live. Every tick gets fresh copies of the snapshot vars.
 * @param ctx Context the timer was scheduled from.
 * @param resolve What to run, given the tick's context. Code goes through its `watch`, or no error is seen.
 * @returns Runtime the snapshot came from, the runner, and `carries` to hand it its timer.
 * The runner resolves to the error the tick stopped on, if it stopped on one.
 */
function snapshotRunner(ctx, resolve) {
    const runtime = ctx.cloneRuntime();
    const vars = {
        keywords: { ...runtime.keywords },
        environment: { ...runtime.environment },
        localFunctions: { ...runtime.localFunctions },
    };
    const carried = {};
    const run = async () => {
        const tick = new TimerContext({
            ...runtime,
            container: undefined,
            keywords: { ...vars.keywords },
            environment: { ...vars.environment },
            localFunctions: { ...vars.localFunctions },
            timer: carried.timer,
        });
        const rt = await resolve(tick);
        // code that went through stopped on nothing
        return rt?.success ? undefined : tick.failure;
    };
    return { runtime, run, carries: (timer) => void (carried.timer = timer) };
}
/** Where the timer whose `$async` is running notes its errors. A timer scheduled in there has its own. */
const background = new node_async_hooks_1.AsyncLocalStorage();
/** A copy per function is enough, it notes on whatever context it runs on. */
const watched = new WeakMap();
function watchField(field) {
    return { ...field, functions: field.functions.map(watchFunction) };
}
/**
 * Copy of a function that notes the error it stops on, along with every function in its fields.
 * @param fn Function to copy, left as it was.
 */
function watchFunction(fn) {
    const known = watched.get(fn);
    if (known)
        return known;
    const fields = fn.data.fields?.map((field) => "op" in field
        ? { ...field, lhs: watchField(field.lhs), rhs: field.rhs && watchField(field.rhs) }
        : watchField(field)) ?? null;
    const copy = Object.assign(Object.create(fn), {
        data: { ...fn.data, fields },
        async execute(ctx) {
            const note = (err) => {
                if (!(ctx instanceof TimerContext))
                    return;
                // nothing in $async stops the code, nor does it get past what stopped it
                if (background.getStore() === ctx["failed"])
                    return;
                // a silent function asked for its error to go unseen
                ctx["failed"].on = err instanceof Error && !fn.data.silent ? err.message : undefined;
            };
            // code went on past whatever failed before, a catch branch say
            note();
            try {
                const execute = () => fn.execute.call(copy, ctx);
                const aside = ctx instanceof TimerContext && fn.fn.name === "$async";
                const rt = await (aside ? background.run(ctx["failed"], execute) : execute());
                if (rt.error)
                    note(rt.value);
                // a plain stop may come from a custom function that failed inside, its error stays noted
                else if (rt.success || fn.data.silent)
                    note();
                return rt;
            }
            catch (err) {
                note(err);
                throw err;
            }
        },
    });
    watched.set(fn, copy);
    // a timer scheduled inside a timer gets code that is a copy already
    watched.set(copy, copy);
    return copy;
}
class TimerContext extends forgescript_1.Context {
    runtime;
    /** Shared with every clone, a custom function runs on one. */
    failed = {};
    constructor(runtime) {
        super(runtime);
        this.runtime = runtime;
    }
    /**
     * The error the watched code stopped on, for `timerError`.
     */
    get failure() {
        return this.failed.on;
    }
    /**
     * The same code, noting the error it stops on. Forgescript logs a throw without telling the context.
     * @param code Code about to run on this context.
     */
    watch(code) {
        return watchField(code);
    }
    get user() {
        return this.runtime.author ?? super.user ?? null;
    }
    get member() {
        return this.runtime.authorMember ?? super.member ?? null;
    }
    cloneEmpty() {
        const empty = new TimerContext({ ...this.runtime });
        empty.failed = this.failed;
        return empty;
    }
    clone(props, syncVars) {
        return super.clone(props?.data ? { ...props, data: this.watch(props.data) } : props, syncVars);
    }
    get timer() {
        return this.runtime.timer ?? null;
    }
    get event() {
        return this.runtime.event ?? null;
    }
}
exports.TimerContext = TimerContext;
//# sourceMappingURL=Context.js.map