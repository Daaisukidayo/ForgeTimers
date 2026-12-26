# Sharding

This guide explains how timers behave when a `ShardingManager` runs shards in separate processes. For the setup, see [Sharding](../README.md#sharding) in the README.

1. [Restoration](#restoration)
2. [Concurrent Starts](#concurrent-starts)
3. [Controls](#controls)
4. [Routing Failures](#routing-failures)
5. [Wiping Timers](#wiping-timers)
6. [Several Managers](#several-managers)

## Restoration

Guild timers restore on the shard that owns the guild. Timers without a guild restore on shard 0. If another process already runs the timer, it keeps the schedule. If shard 0 has no process, the other shards still restore their own guild timers. If only another shard restarts, the timers without a guild that it ran stay inactive until shard 0 restarts or you schedule them again, for example with `$rescheduleTimer`.

If a shard does not respond, ForgeTimers logs a warning and tries the affected timers again after the others until that shard responds or exits. The `timersReady` event waits for them.

## Concurrent Starts

The lowest shard of a `ShardingManager`, normally shard 0, coordinates its named timer starts. Requests for the same kind and name run in sequence. The first request schedules the timer on its original shard. If the coordinator is unavailable, the request fails.

## Controls

Individual controls, such as `$pauseTimer` and `$clearTimer`, locate the active timer across processes. For a stored timer without an active schedule, they use the shard that owns its guild. If it has no guild, they use shard 0. If another manager runs that shard, see [Several Managers](#several-managers). These controls take turns with starts of the same kind and name, except for `$executeTimer`.

A control sent to another shard applies only to the timer that it found. If another control changes this timer before the request arrives, ForgeTimers repeats the request once. If a new timer takes the name in the meantime, it stays unchanged and the control returns `false`.

If ForgeScript code replaces a timer that runs on another shard, the new timer starts on the calling shard when that shard owns its guild. Otherwise, it starts on the shard that ran the old one, with the new code and variables.

A JavaScript callback passed to `client.timers.start(timer, run)` runs on the calling shard. After a restart, ForgeTimers uses the stored code.

## Routing Failures

ForgeTimers skips shards whose processes have yet to start or have exited. A shard request times out after 15 seconds. If a shard does not respond and no other shard runs the timer, scheduling fails and individual controls return `false`.

If a start expires during a write, ForgeTimers attempts to undo that write before a retry proceeds. A storage failure can prevent recovery.

## Wiping Timers

The coordinator holds new starts and controls of stored timers without an active schedule until `$wipeTimers` finishes clearing storage. If it has no process, the calling shard attempts the wipe. Other shards that do not respond within 15 seconds are skipped. Their stored timers stop without running their code when the next run is due. If the coordinator is running but does not respond, the wipe fails after up to 30 seconds.

## Several Managers

A very large bot can split its shards between several managers, for example on different machines, with the `shardList` option of `ShardingManager`. A shard cannot reach timers that run in another manager, but with shared storage it can delete or replace their records. A timer checks its record before each run. If the record is gone or belongs to a new timer, the old timer stops without running its code.

| Function called from another manager | Result |
|---|---|
| `$clearTimer`, `$clearTimers`, `$clearTimeout`, `$clearInterval`, `$clearCron` | The record is deleted. The timer stops when its next run is due. |
| `$wipeTimers` | The same for all timers, but the returned number includes only those of its own manager. |
| `$setTimeout`, `$setInterval`, `$setCron` with the same name | The new timer replaces the record. The old one stops when its next run is due. |
| `$pauseTimer`, `$resumeTimer`, `$extendTimer`, `$rescheduleTimer`, `$executeTimer`, `$timerRunning` | Returns `false`. The timer does not change. |

The manager that ran the timer does not emit `timerCancel`. If a timer cannot check its record, it runs anyway.

Schedule timers without a guild only in the manager that runs shard 0. Otherwise, shard 0 also starts the timer the next time it restarts, and the code runs in both managers. Called from the manager with shard 0, `$pauseTimer`, `$resumeTimer`, `$extendTimer`, `$rescheduleTimer` and `$executeTimer` return `true` for such a timer but do not affect the copy that is already running. `$resumeTimer`, `$extendTimer` and `$rescheduleTimer` also start a second copy.
