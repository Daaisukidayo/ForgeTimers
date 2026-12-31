import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerDrop",
    version: "1.3.0",
    description:
        "This event is fired when a stored timer is discarded instead of running, with the reason in $eventData[dropReason]",
    listener(payload) {
        runCommands(this, "timerDrop", payload)
    },
})
