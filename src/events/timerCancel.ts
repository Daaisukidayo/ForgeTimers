import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerCancel",
    version: "1.3.0",
    description: "This event is fired when a timer is canceled manually",
    listener(payload) {
        runCommands(this, "timerCancel", payload)
    },
})
