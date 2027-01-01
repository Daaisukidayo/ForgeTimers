# Sharding

This guide explains how timers behave when a `ShardingManager` runs shards in separate processes. For the setup, see [Sharding](../README.md#sharding) in the README.

1. [Restoration](#restoration)
2. [Controls](#controls)
3. [Unresponsive Shards](#unresponsive-shards)
4. [Wiping Timers](#wiping-timers)
5. [Several Managers](#several-managers)

## Restoration

Guild timers restore on the shard that owns the guild. Timers without a guild restore on shard 0. If only another shard restarts, the timers without a guild that it ran stay inactive until shard 0 restarts or you schedule them again, for example with `$rescheduleTimer`.

If a shard does not respond, ForgeTimers logs a warning and tries the affected timers again after the others until that shard responds or exits. The `timersReady` event waits for them.

## Controls

Functions such as `$pauseTimer` and `$clearTimer` work from any shard of the same `ShardingManager`, even if the timer runs on another one. For timers in another manager, see [Several Managers](#several-managers).

If a new timer takes the name while a function is controlling the old one, the new timer stays unchanged and the function returns `false`.

A JavaScript callback passed to `client.timers.start(timer, run)` runs on the calling shard. After a restart, ForgeTimers uses the stored code.

## Unresponsive Shards

A request to another shard times out after 15 seconds. If a shard does not respond and no other shard runs the timer, scheduling fails and functions such as `$pauseTimer` return `false`.

Starting a named timer also requires a response from the lowest shard of the `ShardingManager`, normally shard 0. Without it, the start fails.

## Wiping Timers

`$wipeTimers` works on all shards of the `ShardingManager`. Shards that do not respond within 15 seconds are skipped. Their stored timers stop without running their code when the next run is due. If the lowest shard, normally shard 0, is running but does not respond, the wipe fails after up to 30 seconds.

## Several Managers

A very large bot can split its shards between several managers, for example on different machines, with the `shardList` option of `ShardingManager`. A shard cannot reach timers that run in another manager, but with shared storage it can delete or replace their records. A timer checks its record before each run. If the record is gone or belongs to a new timer, the old timer stops without running its code.

| Function called from another manager | Result |
|---|---|
| `$clearTimer`, `$clearTimers`, `$clearTimeout`, `$clearInterval`, `$clearCron` | The record is deleted. The timer stops when its next run is due. |
| `$wipeTimers` | The same for all timers, but the returned number includes only those of its own manager. |
| `$setTimeout`, `$setInterval`, `$setCron` with the same name | The new timer replaces the record. The old one stops when its next run is due. |
| `$pauseTimer`, `$resumeTimer`, `$extendTimer`, `$rescheduleTimer`, `$executeTimer`, `$timerRunning` | Returns `false`. The timer does not change. |

The manager that ran the timer does not emit `timerCancel`. If a timer cannot check its record, it runs anyway.

Schedule timers without a guild only in the manager that runs shard 0. Otherwise, the code can run in both managers.
