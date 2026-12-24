# ForgeTimers

A [ForgeScript](https://www.npmjs.com/package/@tryforge/forgescript) extension that saves named timeouts, intervals and cron jobs in ForgeDB or QuorielDB and restores them when your bot restarts.

<a href="https://github.com/Daaisukidayo/ForgeTimers/"><img src="https://img.shields.io/github/package-json/v/Daaisukidayo/ForgeTimers/main?label=forge.timers&color=5c16d4" alt="forge.timers"></a>
<a href="https://github.com/tryforge/ForgeScript/"><img src="https://img.shields.io/github/package-json/v/tryforge/ForgeScript/main?label=@tryforge/forgescript&color=5c16d4" alt="@tryforge/forgescript"></a>
<a href="https://discord.gg/yFW5Ju6JP8"><img src="https://img.shields.io/discord/997899472610795580?logo=discord" alt="Discord"></a>

---

## Features

- Schedule one-time reminders, recurring tasks and cron jobs in specific time zones.
- Set limits on how late a timer can run and how many missed executions to replay.
- Find, pause, resume and reschedule timers across shards.
- Monitor execution, restoration and storage errors through events.

---

## Contents

1. [Installation](#installation)
2. [Setup](#setup)
3. [Usage](#usage)
   1. [Timeouts and Intervals](#timeouts-and-intervals)
   2. [Cron Jobs](#cron-jobs)
4. [Configuration](#configuration)
   1. [Restoration](#restoration)
   2. [Per-Timer Options](#per-timer-options)
5. [Storage](#storage)
   1. [Migration](#migration)
6. [Functions](#functions)
   1. [Reading Timers](#reading-timers)
   2. [Managing Timers](#managing-timers)
   3. [Properties](#properties)
7. [Events](#events)
   1. [Event Data](#event-data)
8. [Sharding](#sharding)
9. [Credits](#credits)
10. [License](#license)

---

## Installation

ForgeTimers requires **Node.js 22** or later and **ForgeScript 2.7.0** or later.

Install ForgeTimers and one database extension. For ForgeDB with SQLite, run

```bash
npm i forge.timers @tryforge/forge.db better-sqlite3
```

For QuorielDB with LMDB, run

```bash
npm i forge.timers @quoriel/db
```

If you already use a supported database extension, install only `forge.timers`.

| Release | npm | GitHub |
|---|---|---|
| Stable | `npm i forge.timers` | `npm i github:Daaisukidayo/ForgeTimers#main` |
| Development | `npm i forge.timers@dev` | `npm i github:Daaisukidayo/ForgeTimers#dev` |

Development builds may include breaking changes.

## Setup

Register the database extension and ForgeTimers in your client's `extensions` array. This example uses ForgeDB with SQLite.

```js
const { ForgeClient } = require("@tryforge/forgescript")
const { ForgeDB } = require("@tryforge/forge.db")
const { ForgeTimers } = require("forge.timers")

const db = new ForgeDB({ type: "better-sqlite3" })
const timers = new ForgeTimers({
    timeoutConfig: { maxOverdue: 86_400_000 },
    intervalConfig: { restoredTicksLimit: 5 }
})

const client = new ForgeClient({
    intents: ["Guilds", "GuildMessages", "MessageContent"],
    events: ["messageCreate"],
    prefixes: ["!"],
    extensions: [db, timers]
})

db.variables({})

client.commands.add({
    name: "remind",
    type: "messageCreate",
    code: `$setTimeout[$sendMessage[$channelID;Time for a break!];1h;break-$authorID]`
})

client.login("YourToken")
```

Enable the Message Content intent for this prefix command. Send `!remind` to schedule a reminder in the current channel. Running the command again with the same user ID replaces that user's reminder.

To use QuorielDB, replace the ForgeDB import and the `db` and `timers` declarations with the following code. Remove `db.variables({})`.

```js
const { QuorielDB } = require("@quoriel/db")

const db = new QuorielDB()
const timers = new ForgeTimers({ storage: "quorieldb" })
```

## Usage

### Timeouts and Intervals

ForgeTimers extends ForgeScript's `$setTimeout`, `$setInterval`, `$clearTimeout` and `$clearInterval`. Existing calls still work.

```js
$setTimeout[$sendMessage[$channelID;Take a break];1h;reminder]
$setInterval[$sendMessage[$channelID;Daily check-in];24h;daily]
```

Only **named timers** survive a restart. An unnamed timeout or interval runs in memory. Names are unique within each kind, so a timeout and an interval can share a name. MySQL's default collation ignores letter case and accents in names, so starting `Daily` fails while `daily` is stored.

| Function | Aliases | Description |
|---|---|---|
| `$clearTimeout[name]` | `$stopTimeout`, `$deleteTimeout` | Cancels a timeout and returns whether a schedule or record was removed. |
| `$clearInterval[name]` | `$stopInterval`, `$deleteInterval` | Cancels an interval and returns whether a schedule or record was removed. |

Each interval tick starts with a fresh copy of the captured variables. A counter initialized to zero before scheduling and incremented with `$let` inside the interval reads `1` on every tick. Store the counter in a database to carry it across ticks.

Delays can span months. Fractional milliseconds are truncated toward zero, so `20.5` becomes `20`. Durations and deadlines must fit within JavaScript's safe integer range in milliseconds.

### Cron Jobs

Use a cron job for a fixed local time. A 24-hour interval can shift by an hour at a daylight saving transition. This cron job runs at 09:00 every weekday in Kyiv.

```js
$setCron[$sendMessage[$channelID;Standup];0 9 * * 1-5;standup;Europe/Kyiv]
$cronNext[0 9 * * 1-5;3;Europe/Kyiv]
```

| Function | Description |
|---|---|
| `$setCron[code;expression;name;timezone?;persist?;maxOverdue?;restoredTicksLimit?;data?]` | Schedules a named cron job. Aliases include `$addCron` and `$cron`. |
| `$cronNext[expression;count?;timezone?;separator?]` | Returns the next 1–50 Unix timestamps in milliseconds as text. Defaults to one occurrence and a comma followed by a space as the separator. |
| `$clearCron[name]` | Cancels a cron job and returns a boolean. Aliases include `$stopCron` and `$deleteCron`. |

Both `$setCron` and `$cronNext` use the current context's time zone if you omit `timezone`.

## Configuration

Pass these options to `new ForgeTimers()`.

| Option | Type | Default | Description |
|---|---|---|---|
| `storage` | `"forgedb"` or `"quorieldb"` | `"forgedb"` | Selects the [storage backend](#storage). |
| `migrateFrom` | `"forgedb"` or `"quorieldb"` | none | Runs a [migration](#migration) from this backend at each startup. |
| `keepSource` | `boolean` | `false` | Keeps the original records after copying them. |
| `events` | `TimerEventName[]` | none | Enables the listed [events](#events). |
| `timeoutConfig` | `ITimeoutConfig` | `{}` | Sets restoration defaults for timeouts. |
| `intervalConfig` | `IIntervalConfig` | `{}` | Sets restoration defaults for intervals. |
| `cronConfig` | `ICronConfig` | `{}` | Sets restoration defaults for cron jobs. |
| `pruneUnknownGuilds` | `boolean` | `false` | Deletes timers for guilds unavailable to the bot at startup. |

> [!WARNING]
> Leave `pruneUnknownGuilds` disabled when sharding. A guild may belong to another shard or be temporarily unavailable during a Discord outage. Deletion is permanent.

### Restoration

| Option | Applies to | Default | Description |
|---|---|---|---|
| `persist` | All timers | `true` | Set to `false` to discard the record at the next startup. Named timers are still saved while the bot runs. |
| `maxOverdue` | All timers | No limit | Maximum lateness in milliseconds, measured from the deadline. Zero disables the limit. |
| `restoredTicksLimit` | Intervals and cron jobs | `0` | Maximum missed executions to replay. Zero skips all missed runs. `Infinity` replays them all. |

A timer due next week is unaffected by a week of downtime. If a timer exceeds `maxOverdue`, ForgeTimers discards a timeout and skips all missed runs for an interval or cron job. The next interval starts a full period after startup. A cron job resumes at the next match. Otherwise, intervals retain their original schedule.

> [!WARNING]
> A one-minute interval can replay 1,440 missed runs after a day offline. Use a finite `restoredTicksLimit` to cap the number of runs and `maxOverdue` to skip an expired backlog.

ForgeTimers compiles stored code at startup and fetches the channel on the first run.

- A temporary channel error leaves a timeout in storage for the next restart. Intervals and cron jobs retry on the next tick. The same applies while `guildOnly`, `allowBots` or `restrictions` block the command.
- If the original message is unavailable, the channel becomes the target. Without a channel, the guild becomes the target.
- Missing user or member information does not prevent execution. After a temporary error, intervals and cron jobs request it again on the next tick.

### Per-Timer Options

Optional arguments are marked with `?`. Leave an option blank to inherit its default for that timer kind.

```text
$setTimeout[code;time?;name?;persist?;maxOverdue?;data?]
$setInterval[code;time?;name?;persist?;maxOverdue?;restoredTicksLimit?;data?]
$setCron[code;expression;name;timezone?;persist?;maxOverdue?;restoredTicksLimit?;data?]
```

This interval inherits `persist` and `maxOverdue` and replays all eligible missed ticks.

```js
$setInterval[$sendMessage[$channelID;Check-in];1m;example;;;Infinity]
```

Negative values for `maxOverdue` or `restoredTicksLimit` prevent scheduling when passed as arguments. In the extension configuration, they trigger a warning. A negative `maxOverdue` imposes no limit and a negative `restoredTicksLimit` disables replay.

Use `data` to save text with a timer. Read it with `$timerData[data]` inside the timer or `$getTimer[timeout;reminder;data]` from another command. Search by value with `$findTimer[data;Take out the trash]`.

```js
$setTimeout[$sendMessage[$channelID;$timerData[data]];1h;reminder;;;Take out the trash]
```

## Storage

| Backend | Supported databases | Timer location |
|---|---|---|
| [ForgeDB](https://github.com/tryforge/ForgeDB) | SQLite, MySQL, PostgreSQL, MongoDB | Uses the configured database. SQLite stores timers in `timers.db` alongside ForgeDB's database. |
| [QuorielDB](https://github.com/quoriel/db) | LMDB | Uses the `timers` record type under the configured `path` (default `database`). |

QuorielDB registers the record type at startup without modifying `config.json`. You can read a timer directly with `$getRecord[timers;timeout:reminder]`.

If the store fails to open, new timers run in memory for that session. If stored timers cannot be read at startup, ForgeTimers retries for about 20 seconds, then leaves them inactive until the next restart. New timers are still saved. A failed write preserves an existing local schedule. If a new timer cannot be written and its record cannot be read, it runs in memory and logs a warning. You can clear or replace this timer, but other controls return `false`. Its ticks and completion leave the record of another timer untouched, so that timer may return after a restart. If cancellation succeeds but deleting the record fails, the timer can return after a restart.

### Migration

Changing `storage` alone leaves existing timers in the old database. To move timers from ForgeDB to QuorielDB, register both database extensions and use the following configuration for one startup.

```js
const timers = new ForgeTimers({
    storage: "quorieldb",
    migrateFrom: "forgedb"
})
```

ForgeTimers copies every timer, verifies the copies and only then deletes the originals. Deadlines are preserved, and timers already in the new database are kept. Check the log for timers left in the old database before removing `migrateFrom` and the old extension.

> [!WARNING]
> Stop other bots that use either database before migrating. If migration stops or fails, stored timers remain inactive and new timers run in memory for that session. If an older version of ForgeTimers has already copied your timers with `keepSource`, remove `migrateFrom` before you update. Otherwise, timers that have finished since then are copied and run once more.

The [migration guide](guides/migration.md) explains how to resolve conflicts and failures, keep the originals, return to the previous database and clear a database.

## Functions

Use `timeout`, `interval` or `cron` for `kind`. A timer can be stored without running, or running without a stored record.

### Reading Timers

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

### Managing Timers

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
- **Manual execution.** `$executeTimer` leaves the record and deadline unchanged, does not count as a scheduled tick and emits no timer events. If the code runs on another shard, the function waits up to 15 seconds for it to finish, then returns `false` even if the code is still running.
- **Bulk cancellation.** Preview the matching records with `$findTimer` before using the same filters with `$clearTimers`.

> [!WARNING]
> `$wipeTimers` deletes paused records but counts only active schedules. Anonymous timers keep running. If storage never opened, `$wipeTimers` cancels active named timers in memory only. If a database wipe fails, the function reports an error and stored timers may return on restart.

### Properties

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

## Events

Enable events in the `ForgeTimers` constructor. In the [setup example](#setup), add `events: ["timerFire", "timerDrop"]` to the timer options. Register commands after creating the client and before login.

```js
timers.commands.add({
    type: "timerDrop",
    code: `
        $sendMessage[$timerData[channelID];Dropped $timerData[kind] "$timerData[name]": $eventData[dropReason]]
    `
})
```

To load event commands from a directory, use `timers.commands.load("events")`.

| Event | When it fires | Event data |
|---|---|---|
| `timerStart` | A timer was scheduled. | |
| `timerFire` | A timeout, interval or cron job ran its scheduled code. | |
| `timerError` | An error stopped execution. Recurring timers keep their schedule. | `errorMessage` |
| `timerCancel` | A timer was canceled manually. A wipe reports active timers only. | |
| `timerPause` | A timer was paused. | |
| `timerResume` | A paused timer resumed. | |
| `timerRestore` | A stored timer was restored after a restart. | `overdueBy` (ms) |
| `timerDrop` | A stored timer was discarded without running, e.g. because it expired or failed to compile. | `dropReason`, `overdueBy` when expired |
| `timersReady` | The initial scan and any replays completed. Skipped if storage setup fails or stored timers cannot be read. | `restored`, `dropped` |
| `databaseConnect` | Storage is ready for writes. | |
| `databaseFail` | Storage setup or migration failed, or stored timers could not be read at startup. | `failReason` |

### Event Data

Read [timer properties](#properties) with `$timerData` and event-specific values with `$eventData[property?]`. Omit the property to request the full JSON object. Database events and `timersReady` have no associated timer.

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

## Sharding

To run multiple shards in one process, add `shards: "auto"` to the `ForgeClient` options.

With `ShardingManager`, use the same ForgeTimers build and shared storage across all processes. Restart all shards together when upgrading because the messages used to replace timers have changed.

Each shard process runs `clientReady`. Schedule a shared named timer only on shard 0 to avoid duplicate registrations. Use an anonymous timer for independent work on each shard.

```js
$onlyIf[$shardID==0]
$setInterval[$logger[Info;Hourly check];1h;hourly]
```

The [sharding guide](guides/sharding.md) explains which shard runs a timer, how functions control timers on other shards and what happens when a shard does not respond.

---

## Credits

Thanks to [Tape](https://github.com/Tape490) for [ForgeCron](https://github.com/Tape490/ForgeCron) and for supporting cron integration in ForgeTimers.

## License

ForgeTimers is licensed under [GPL-3.0-only](LICENSE).
