"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorState = void 0;
exports.watchField = watchField;
const node_async_hooks_1 = require("node:async_hooks");
exports.errorState = Symbol("timerError");
/** Error state of the timer whose `$async` code is running. Timers scheduled by that code have their own. */
const background = new node_async_hooks_1.AsyncLocalStorage();
/** Maps each function to a copy that records errors on the context running it, so all timers can share the copy. */
const trackedFunctions = new WeakMap();
function watchField(field) {
    return { ...field, functions: field.functions.map(watchFunction) };
}
/** Copies the function and its nested calls to capture errors that stop execution. */
function watchFunction(fn) {
    const known = trackedFunctions.get(fn);
    if (known)
        return known;
    const fields = fn.data.fields?.map((field) => "op" in field
        ? { ...field, lhs: watchField(field.lhs), rhs: field.rhs && watchField(field.rhs) }
        : watchField(field)) ?? null;
    const copy = Object.assign(Object.create(fn), {
        data: { ...fn.data, fields },
        async execute(ctx) {
            const state = ctx[exports.errorState];
            const recordError = (err) => {
                if (!state)
                    return;
                // Asynchronous calls do not affect the parent execution result
                if (background.getStore() === state)
                    return;
                state.message = err instanceof Error && !fn.data.silent ? err.message : undefined;
            };
            // Execution can continue after a catch branch handles an error
            recordError();
            try {
                const execute = () => fn.execute.call(copy, ctx);
                const isAsync = state && fn.fn.name === "$async";
                const result = await (isAsync ? background.run(state, execute) : execute());
                if (result.error)
                    recordError(result.value);
                // Preserve errors raised inside a custom function that returns a plain stop
                else if (result.success || fn.data.silent)
                    recordError();
                return result;
            }
            catch (err) {
                recordError(err);
                throw err;
            }
        },
    });
    trackedFunctions.set(fn, copy);
    // Nested timers may receive an already instrumented function
    trackedFunctions.set(copy, copy);
    return copy;
}
//# sourceMappingURL=TimerErrorTracker.js.map