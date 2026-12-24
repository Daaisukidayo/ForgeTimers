import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "timerFire",
    version: "1.3.0",
    description: "This event is fired when a timeout, interval or cron timer runs its code",
    listener(payload) {
        runCommands(this, "timerFire", payload)
    },
})
