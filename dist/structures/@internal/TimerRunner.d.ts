import { ForgeClient } from "@tryforge/forgescript";
import { Timer } from "../Timer";
interface IRestoreFailure {
    ok: false;
    /** Whether compilation failed and the stored timer should be discarded. */
    gone: boolean;
    reason: string;
}
export interface IRunOutcome {
    /** False if target resolution failed, the timer lost its claim or ForgeScript blocked its command. */
    ran: boolean;
    /** The error that stopped execution, if any. */
    failure?: string;
}
/** Waits for `prepare`, then calls `owns` right before the code starts and skips the run if it returns false. */
export type Runner = (owns?: () => boolean, prepare?: () => Promise<void>) => Promise<IRunOutcome>;
type IRunnerResult = {
    ok: true;
    run: Runner;
} | IRestoreFailure;
export declare class TimerRunner {
    private readonly client;
    constructor(client: ForgeClient);
    /**
     * Compiles the code now and fetches the Discord target on the first run.
     * @param timer Timer to build a runner for.
     */
    createRunner(timer: Timer): IRunnerResult;
    /**
     * Looks up the command by path and name, then by path, then by name. Returns null if nothing matches.
     * @param timer Timer to look up.
     */
    private getCommand;
    /**
     * Resolves the target, the scheduling user and their guild member. Reuses the target's author when possible.
     * @param timer Timer about to run.
     */
    private resolveExecutionContext;
    /**
     * Rebuilds the interaction that scheduled a timer. ForgeScript would send its private replies to a channel target
     * as public messages. It can only send, edit and delete replies because the record has no options or custom ID.
     * @param timer Timer about to run.
     * @param stored ID and token of the interaction.
     * @param resolved Target and user found for the timer.
     */
    private rebuildInteraction;
    /**
     * Resolves the original message, its channel or the guild, in this order. Without any of them the target is empty.
     * @param timer Timer to rebuild the target for.
     * @param guild Guild where the timer was scheduled, if available.
     * @param optional Wrapper for requests that may fail without stopping the run.
     */
    private resolveTarget;
}
export {};
//# sourceMappingURL=TimerRunner.d.ts.map