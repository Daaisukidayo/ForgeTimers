import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerResume",
    version: "2.0.0",
    description: "This event is fired when a paused timer is resumed",
    listener(payload) {
        runCommands(this, "timerResume", payload)
    },
})
