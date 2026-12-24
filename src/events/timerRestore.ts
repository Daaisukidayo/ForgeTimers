import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerRestore",
    version: "1.3.0",
    description: "This event is fired when a stored timer is restored after a restart",
    listener(payload) {
        runCommands(this, "timerRestore", payload)
    },
})
