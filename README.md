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
7. [Events](#events)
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

An expression has five fields, or six if it starts with seconds. ForgeTimers does not reject shorter expressions: `9 * * *` runs every minute from 9:00 to 9:59.

## Configuration

Pass these options to `new ForgeTimers()`.

| Option | Type | Default | Description |
|---|---|---|---|
| `storage` | `"forgedb"` or `"quorieldb"` | `"forgedb"` | Selects the [storage backend](#storage). |
| `migrateFrom` | `"forgedb"` or `"quorieldb"` | none | Runs a [migration](#migration) from this backend at each startup. |
| `keepSource` | `boolean` | `false` | Keeps the original records after copying them. |
| `events` | `TimerEventName[]` | none | Enables the listed [events](guides/events.md#event-list). |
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

Functions such as `$getTimer`, `$findTimer`, `$pauseTimer`, `$rescheduleTimer` and `$clearTimer` read and manage timers of any kind.

The [functions guide](guides/functions.md) lists all of them with their return values, and the timer properties you can read and search by.

## Events

Events report when timers start, run, fail or are discarded, and whether storage is available. Enable the ones you need with the `events` [option](#configuration).

The [events guide](guides/events.md) explains how to add commands for events and lists every event with its data.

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
