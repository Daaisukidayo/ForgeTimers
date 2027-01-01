"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerContext = void 0;
const forgescript_1 = require("@tryforge/forgescript");
const TimerErrorTracker_1 = require("./@internal/TimerErrorTracker");
class TimerContext extends forgescript_1.Context {
    runtime;
    /** Error state shared with cloned contexts used by custom functions. */
    [TimerErrorTracker_1.errorState] = {};
    constructor(runtime) {
        super(runtime);
        this.runtime = runtime;
    }
    /**
     * The error that stopped execution, reported through `timerError`.
     */
    get executionError() {
        return this[TimerErrorTracker_1.errorState].message;
    }
    /**
     * Tracks execution errors that ForgeScript logs without forwarding to the context.
     * @param code Code about to run on this context.
     */
    trackErrors(code) {
        return (0, TimerErrorTracker_1.watchField)(code);
    }
    get user() {
        const { author, obj, target = obj } = this.runtime;
        return (author !== undefined && obj === target ? author : super.user) ?? null;
    }
    get member() {
        const { authorMember, obj, target = obj } = this.runtime;
        return (authorMember !== undefined && obj === target ? authorMember : super.member) ?? null;
    }
    /** Creates a context that shares the current timer's error state. */
    cloneEmpty() {
        const empty = new TimerContext({ ...this.runtime });
        empty[TimerErrorTracker_1.errorState] = this[TimerErrorTracker_1.errorState];
        return empty;
    }
    /** Tracks errors in replacement code when cloning the context. */
    clone(props, syncVars) {
        return super.clone(props?.data ? { ...props, data: this.trackErrors(props.data) } : props, syncVars);
    }
    /** Timer associated with the current execution, or null for events without a timer. */
    get timer() {
        return this.runtime.timer ?? null;
    }
    /** Properties of the current event, or null when no event data was supplied. */
    get event() {
        return this.runtime.event ?? null;
    }
}
exports.TimerContext = TimerContext;
//# sourceMappingURL=Context.js.map