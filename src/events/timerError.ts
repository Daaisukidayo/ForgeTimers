import { TimerEventHandler, runCommands } from "../managers"

export default new TimerEventHandler({
    name: "timerError",
    version: "2.0.0",
    description: "Triggered when a timer's code stops on an error, with the error in $eventData[errorMessage]",
    listener(environment) {
        runCommands(this, "timerError", environment)
    },
})
