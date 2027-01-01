# Events

This guide explains how to handle timer and database events, and lists the data they provide.

1. [Enabling Events](#enabling-events)
2. [Event List](#event-list)
3. [Event Data](#event-data)

## Enabling Events

Enable events in the `ForgeTimers` constructor. In the [setup example](../README.md#setup), add `events: ["timerFire", "timerDrop"]` to the timer options. Register commands after creating the client and before login.

```js
timers.commands.add({
    type: "timerDrop",
    code: `
        $sendMessage[$timerData[channelID];Dropped $timerData[kind] "$timerData[name]": $eventData[dropReason]]
    `
})
```

To load event commands from a directory, use `timers.commands.load("events")`.

## Event List

| Event | When it fires | Event data |
|---|---|---|
| `timerStart` | A timer was scheduled. | |
| `timerFire` | A timeout, interval or cron job ran its scheduled code. | |
| `timerError` | An error stopped execution. Recurring timers keep their schedule. | `errorMessage` |
| `timerCancel` | A timer was canceled manually. A wipe reports active timers only. | |
| `timerPause` | A timer was paused. | |
| `timerResume` | A paused timer resumed. | |
| `timerRestore` | A stored timer was restored after a restart. | `overdueBy` (ms) |
| `timerDrop` | A stored timer was discarded instead of running, e.g. because it expired, failed to compile or was interrupted while running at the previous startup. | `dropReason`, `overdueBy` when expired |
| `timersReady` | The initial scan and any replays completed. Skipped if storage setup fails or stored timers cannot be read. | `restored`, `dropped` |
| `databaseConnect` | Storage is ready for writes. | |
| `databaseFail` | Storage setup or migration failed, or stored timers could not be read at startup. | `failReason` |

## Event Data

Read [timer properties](functions.md#properties) with `$timerData` and event-specific values with `$eventData[property?]`. Omit the property to request the full JSON object. Database events and `timersReady` have no associated timer.

```js
$timerData[channelID]
$timerData
$eventData[dropReason]
$eventData
```

Compare snapshots with `$oldTimer[property]` and `$newTimer[property]` during `timerPause`, `timerResume` and regular interval and cron ticks. Startup replays and timeout executions have no `$oldTimer`.

```js
$oldTimer[fireAt]
$newTimer[fireAt]
```
