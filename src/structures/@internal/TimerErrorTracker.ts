import type { CompiledFunction, Context as BaseContext, IExtendedCompiledFunctionField } from "@tryforge/forgescript"
import { AsyncLocalStorage } from "node:async_hooks"

export const errorState = Symbol("timerError")
type ErrorState = { message?: string }
type TrackedContext = BaseContext & { [errorState]?: ErrorState }

/** Tracks errors from `$async` separately for each timer, including nested timers. */
const background = new AsyncLocalStorage<ErrorState>()

/** A cached function copy records errors on the active context. */
const trackedFunctions = new WeakMap<CompiledFunction, CompiledFunction>()

export function watchField<T extends Pick<IExtendedCompiledFunctionField, "functions">>(field: T): T {
    return { ...field, functions: field.functions.map(watchFunction) }
}

/**
 * Copies the function and its nested calls to capture errors that stop execution.
 * @param fn Original function to copy.
 */
function watchFunction(fn: CompiledFunction): CompiledFunction {
    const known = trackedFunctions.get(fn)
    if (known) return known

    const fields =
        fn.data.fields?.map((field) =>
            "op" in field
                ? { ...field, lhs: watchField(field.lhs), rhs: field.rhs && watchField(field.rhs) }
                : watchField(field)
        ) ?? null

    const copy: CompiledFunction = Object.assign(Object.create(fn), {
        data: { ...fn.data, fields },
        async execute(ctx: TrackedContext) {
            const state = ctx[errorState]
            const recordError = (err?: unknown) => {
                if (!state) return
                // Asynchronous calls do not affect the parent execution result
                if (background.getStore() === state) return
                // Ignore errors from silent functions
                state.message = err instanceof Error && !fn.data.silent ? err.message : undefined
            }

            // Execution can continue after a catch branch handles an error
            recordError()

            try {
                const execute = () => fn.execute.call(copy, ctx)
                const isAsync = state && fn.fn.name === "$async"
                const result = await (isAsync ? background.run(state, execute) : execute())

                if (result.error) recordError(result.value)
                // Preserve errors raised inside a custom function that returns a plain stop
                else if (result.success || fn.data.silent) recordError()

                return result
            } catch (err) {
                recordError(err)
                throw err
            }
        },
    })

    trackedFunctions.set(fn, copy)
    // Nested timers may receive an already instrumented function
    trackedFunctions.set(copy, copy)
    return copy
}
