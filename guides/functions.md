# Functions

This guide lists the functions that read and manage timers of any kind, and the timer properties. For `$setTimeout`, `$setInterval`, `$setCron` and other functions of a single kind, see [Usage](../README.md#usage) in the README.

Use `timeout`, `interval` or `cron` for `kind`. A timer can be stored without running, or running without a stored record.

1. [Reading Timers](#reading-timers)
2. [Managing Timers](#managing-timers)
3. [Properties](#properties)

## Reading Timers

| Function | Returns | Description |
|---|---|---|
| `$getTimer[kind;name;property?]` | Value or JSON object | Reads a [property](#properties) or the entire stored timer. |
| `$getAllTimers[kind?;property?;separator?]` | JSON array or text | Lists stored timers, optionally filtered by kind. Supply a property and separator to join values as text. |
| `$findTimer[property;value;...]` | JSON array | Finds stored timers matching every pair. Alias `$findTimers`. |
| `$timersCount[kind?]` | Number | Counts all stored timers or only those of the specified kind. |
| `$timerExists[kind;name]` | Boolean | Checks whether a record exists, including paused timers. |
| `$timerRunning[kind;name]` | Boolean | Checks whether the timer is active on a reachable shard. |
| `$timerData[property?]` | Value or JSON object | Reads the timer in a timer event or inside its own code. Anonymous timers must supply `data` to use this function. |

```js
$getTimer[timeout;reminder;timeLeft]
$getAllTimers[interval]
$getAllTimers[interval;name]                 // ["beat","daily"]
$getAllTimers[interval;name;, ]              // beat, daily
$findTimer[channelID;$channelID]
$findTimer[authorID;$authorID;kind;cron]     // cron jobs scheduled by this user
$findTimer[paused;true]
```

## Managing Timers

| Function | Returns | Description |
|---|---|---|
| `$rescheduleTimer[kind;name;schedule;timezone?]` | Boolean | Changes the duration of a timeout or interval, or the expression and optional time zone of a cron job. |
| `$extendTimer[kind;name;time]` | Boolean | Shifts the next execution without changing the recurring schedule. For overdue timers the delay starts now. Negative values advance timeouts and intervals. Cron jobs reject them with `false`. |
| `$pauseTimer[kind;name]` | Boolean | Pauses a timer and saves its remaining delay. |
| `$resumeTimer[kind;name]` | Boolean | Resumes a paused timer with its saved variables. |
| `$executeTimer[kind;name]` | Boolean | Runs the stored code once, even while paused. Alias `$runTimer`. |
| `$clearTimer[kind;name]` | Boolean | Returns `true` if it canceled the active schedule or deleted the record. Aliases include `$stopTimer` and `$deleteTimer`. |
| `$clearTimers[property;value;...]` | Number | Cancels stored timers matching all filters. Counts each canceled schedule or deleted record once, including deleted paused timers. Aliases include `$stopTimers` and `$deleteTimers`. |
| `$wipeTimers` | Number | Cancels active named timers on reachable shards and attempts to clear all stored records. Returns the number of active timers canceled. |

```js
$rescheduleTimer[timeout;reminder;30m]
$rescheduleTimer[cron;standup;0 17 * * 1-5]
$rescheduleTimer[cron;standup;0 9 * * 1-5;Europe/London]
$extendTimer[timeout;reminder;10m]
```

- **Pausing.** Paused timers survive restarts unless `persist` is `false`. Timeouts and intervals resume with the remaining delay. A paused cron job keeps its deadline. If it has passed, the job resumes at the next match. Extending or rescheduling a paused timer keeps it paused.
- **Manual execution.** `$executeTimer` leaves the record and deadline unchanged, does not count as a scheduled tick and emits no timer events. If the stored code uses functions such as `$interactionReply`, reply to the original interaction or call `$defer` before `$executeTimer`. Otherwise the reply fails and nothing is sent. If code on another shard takes longer than 15 seconds, the function returns `false` while the code keeps running.
- **Bulk cancellation.** Preview the matching records with `$findTimer` before using the same filters with `$clearTimers`.

> [!WARNING]
> `$wipeTimers` deletes paused records but counts only active schedules. Anonymous timers keep running. If the database never opened, stored timers remain and may return on restart. If a database wipe fails, the function reports an error and stored timers may return on restart.

## Properties

Use these names with `$getTimer`, `$timerData`, `$oldTimer`, `$newTimer` and property filters.

| Property | Type | Description |
|---|---|---|
| `id` | String | Unique storage key in the form `kind:name`. |
| `name` | String | Timer name, unique within its kind. |
| `kind` | String | `timeout`, `interval` or `cron`. |
| `code` | String | ForgeScript code to execute. |
| `duration` | Number (ms) | Timeout delay or interval length. Always `0` for cron jobs. |
| `cron` | String | Cron expression. Empty for other timer kinds. |
| `timezone` | String | Cron time zone. Empty for other timer kinds. |
| `timestamp` | Number | Creation time as a Unix timestamp in milliseconds. |
| `fireAt` | Number | Next execution time as a Unix timestamp in milliseconds. |
| `timeLeft` | Number (ms) | Remaining delay, frozen while paused and zero when due or overdue. |
| `paused` | Boolean | Whether the timer is paused. |
| `guildID` | Snowflake | Guild where the timer was scheduled, if any. |
| `channelID` | Snowflake | Original channel, if available. |
| `authorID` | Snowflake | User who scheduled the timer. |
| `messageID` | Snowflake | Original message, if available. |
| `args` | JSON array | Command arguments captured when the timer was scheduled. |
| `config` | JSON object | Explicit per-timer overrides, empty if none were provided. |
| `data` | String | Custom text supplied when scheduling the timer, empty by default. |
