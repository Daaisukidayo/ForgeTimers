import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "databaseConnect",
    version: "2.0.0",
    description: "This event is fired when timer storage is ready",
    listener(payload) {
        runCommands(this, "databaseConnect", payload)
    },
})
