import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerStart",
    version: "1.3.0",
    description: "This event is fired when a timer is scheduled",
    listener(payload) {
        runCommands(this, "timerStart", payload)
    },
})
