import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerPause",
    version: "2.0.0",
    description: "This event is fired when a timer is paused",
    listener(payload) {
        runCommands(this, "timerPause", payload)
    },
})
