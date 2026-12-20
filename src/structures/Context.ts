import {
    Context as BaseContext,
    CompiledFunction,
    IExtendedCompiledFunctionField,
    IRunnable,
    Return,
} from "@tryforge/forgescript"
import { GuildMember, User } from "discord.js"
import { AsyncLocalStorage } from "node:async_hooks"
import { Timer } from "./Timer"
import { ITimerEventData } from "../types"

declare module "@tryforge/forgescript" {
    interface IStates {
        timer: Timer
    }
}

export interface ITimerRunnable extends IRunnable {
    /** Who scheduled it, refetched on restore. Wins over the target's own author */
    author?: User | null

    /**
     * The same user as a guild member, when the timer has a guild.
     */
    authorMember?: GuildMember | null

    /**
     * Timer this run is about, for `$timerData`.
     */
    timer?: Timer | null

    /**
     * Event extras, for `$eventData`.
     */
    event?: ITimerEventData | null
}

/**
 * Runner for a timer scheduled live. Every tick gets fresh copies of the snapshot vars.
 * @param ctx Context the timer was scheduled from.
 * @param resolve What to run, given the tick's context. Code goes through its `watch`, or no error is seen.
 * @returns Runtime the snapshot came from, the runner, and `carries` to hand it its timer.
 * The runner resolves to the error the tick stopped on, if it stopped on one.
 */
export function snapshotRunner(ctx: BaseContext, resolve: (tick: TimerContext) => Promise<Return | void>) {
    const runtime = ctx.cloneRuntime()

    const vars = {
        keywords: { ...runtime.keywords },
        environment: { ...runtime.environment },
        localFunctions: { ...runtime.localFunctions },
    }

    const carried: { timer?: Timer } = {}

    const run = async () => {
        const tick = new TimerContext({
            ...runtime,
            container: undefined,
            keywords: { ...vars.keywords },
            environment: { ...vars.environment },
            localFunctions: { ...vars.localFunctions },
            timer: carried.timer,
        })

        const rt = await resolve(tick)

        // code that went through stopped on nothing
        return rt?.success ? undefined : tick.failure
    }

    return { runtime, run, carries: (timer: Timer) => void (carried.timer = timer) }
}

/** Where the timer whose `$async` is running notes its errors. A timer scheduled in there has its own. */
const background = new AsyncLocalStorage<TimerContext["failed"]>()

/** A copy per function is enough, it notes on whatever context it runs on. */
const watched = new WeakMap<CompiledFunction, CompiledFunction>()

function watchField<T extends Pick<IExtendedCompiledFunctionField, "functions">>(field: T): T {
    return { ...field, functions: field.functions.map(watchFunction) }
}

/**
 * Copy of a function that notes the error it stops on, along with every function in its fields.
 * @param fn Function to copy, left as it was.
 */
function watchFunction(fn: CompiledFunction): CompiledFunction {
    const known = watched.get(fn)
    if (known) return known

    const fields =
        fn.data.fields?.map((field) =>
            "op" in field
                ? { ...field, lhs: watchField(field.lhs), rhs: field.rhs && watchField(field.rhs) }
                : watchField(field)
        ) ?? null

    const copy: CompiledFunction = Object.assign(Object.create(fn), {
        data: { ...fn.data, fields },
        async execute(ctx: BaseContext) {
            const note = (err?: unknown) => {
                if (!(ctx instanceof TimerContext)) return
                // nothing in $async stops the code, nor does it get past what stopped it
                if (background.getStore() === ctx["failed"]) return
                // a silent function asked for its error to go unseen
                ctx["failed"].on = err instanceof Error && !fn.data.silent ? err.message : undefined
            }

            // code went on past whatever failed before, a catch branch say
            note()

            try {
                const execute = () => fn.execute.call(copy, ctx)
                const aside = ctx instanceof TimerContext && fn.fn.name === "$async"
                const rt = await (aside ? background.run(ctx["failed"], execute) : execute())

                if (rt.error) note(rt.value)
                // a plain stop may come from a custom function that failed inside, its error stays noted
                else if (rt.success || fn.data.silent) note()

                return rt
            } catch (err) {
                note(err)
                throw err
            }
        },
    })

    watched.set(fn, copy)
    // a timer scheduled inside a timer gets code that is a copy already
    watched.set(copy, copy)
    return copy
}

export class TimerContext extends BaseContext {
    /** Shared with every clone, a custom function runs on one. */
    private failed: { on?: string } = {}

    public constructor(public readonly runtime: ITimerRunnable) {
        super(runtime)
    }

    /**
     * The error the watched code stopped on, for `timerError`.
     */
    public get failure() {
        return this.failed.on
    }

    /**
     * The same code, noting the error it stops on. Forgescript logs a throw without telling the context.
     * @param code Code about to run on this context.
     */
    public watch<T extends { functions: CompiledFunction[] }>(code: T): T {
        return watchField(code)
    }

    public override get user() {
        return this.runtime.author ?? super.user ?? null
    }

    public override get member() {
        return this.runtime.authorMember ?? super.member ?? null
    }

    public override cloneEmpty() {
        const empty = new TimerContext({ ...this.runtime })
        empty.failed = this.failed
        return empty
    }

    public override clone(props?: Partial<IRunnable>, syncVars?: boolean) {
        return super.clone(props?.data ? { ...props, data: this.watch(props.data) } : props, syncVars)
    }

    public get timer() {
        return this.runtime.timer ?? null
    }

    public get event() {
        return this.runtime.event ?? null
    }
}
