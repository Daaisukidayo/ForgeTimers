import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerError",
    version: "2.1.0",
    description: "This event is fired when an error stops a timer's code, with the error in $eventData[errorMessage]",
    listener(payload) {
        runCommands(this, "timerError", payload)
    },
})
