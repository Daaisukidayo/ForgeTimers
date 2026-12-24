import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timersReady",
    version: "2.0.0",
    description: "This event is fired when startup has processed every stored timer",
    listener(payload) {
        runCommands(this, "timersReady", payload)
    },
})
