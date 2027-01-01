import { TimerEventHandler } from "../handlers"
import { runCommands } from "../functions/runCommands"

export default new TimerEventHandler({
    name: "databaseFail",
    version: "2.0.0",
    description:
        "This event is fired when timer storage cannot be opened, migrated or read at startup, with the reason in $eventData[failReason]",
    listener(payload) {
        runCommands(this, "databaseFail", payload)
    },
})
