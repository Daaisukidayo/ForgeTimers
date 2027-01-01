import { Context, type CompiledFunction, type IRunnable, type Sendable } from "@tryforge/forgescript"
import type { GuildMember, User } from "discord.js"
import { errorState, watchField } from "./@internal/TimerErrorTracker"
import { Timer } from "./Timer"
import { ITimerEventData } from "../types"

declare module "@tryforge/forgescript" {
    interface IStates {
        timer: Timer
    }
}

export interface ITimerRunnable extends IRunnable {
    /**
     * User who scheduled the timer or null if unknown. Replaces the target's own user while `obj` is still `target`.
     * Leave undefined to use the target's own user.
     */
    author?: User | null

    /**
     * Guild member associated with the scheduling user or null if unavailable. Follows the same rules as `author`.
     */
    authorMember?: GuildMember | null

    /**
     * Target that `author` and `authorMember` belong to. Defaults to `obj`.
     * Functions such as `$loadUserContext` and `$awaitComponent` replace `obj` with a target that has its own user.
     */
    target?: Sendable

    /**
     * Current timer exposed through `$timerData`.
     */
    timer?: Timer | null

    /**
     * Event properties exposed through `$eventData`.
     */
    event?: ITimerEventData | null
}

export class TimerContext extends Context {
    /** Error state shared with cloned contexts used by custom functions. */
    private [errorState]: { message?: string } = {}

    public constructor(public readonly runtime: ITimerRunnable) {
        super(runtime)
    }

    /**
     * The error that stopped execution, reported through `timerError`.
     */
    public get executionError() {
        return this[errorState].message
    }

    /**
     * Tracks execution errors that ForgeScript logs without forwarding to the context.
     * @param code Code about to run on this context.
     */
    public trackErrors<T extends { functions: CompiledFunction[] }>(code: T): T {
        return watchField(code)
    }

    public override get user() {
        const { author, obj, target = obj } = this.runtime
        return (author !== undefined && obj === target ? author : super.user) ?? null
    }

    public override get member() {
        const { authorMember, obj, target = obj } = this.runtime
        return (authorMember !== undefined && obj === target ? authorMember : super.member) ?? null
    }

    /** Creates a context that shares the current timer's error state. */
    public override cloneEmpty() {
        const empty = new TimerContext({ ...this.runtime })
        empty[errorState] = this[errorState]
        return empty
    }

    /** Tracks errors in replacement code when cloning the context. */
    public override clone(props?: Partial<IRunnable>, syncVars?: boolean) {
        return super.clone(props?.data ? { ...props, data: this.trackErrors(props.data) } : props, syncVars)
    }

    /** Timer associated with the current execution, or null for events without a timer. */
    public get timer() {
        return this.runtime.timer ?? null
    }

    /** Properties of the current event, or null when no event data was supplied. */
    public get event() {
        return this.runtime.event ?? null
    }
}
