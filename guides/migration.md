# Migration

This guide covers conflicts, failures and other special cases of moving timers between ForgeDB and QuorielDB. For the configuration, see [Migration](../README.md#migration) in the README.

The old database, or source, is the one set in `migrateFrom`. The new database, or destination, is the one set in `storage`.

1. [Conflicts](#conflicts)
2. [Failures](#failures)
3. [Other Writers](#other-writers)
4. [Keeping the Originals](#keeping-the-originals)
5. [Going Back](#going-back)
6. [Sharding](#sharding)
7. [Missing Source Extension](#missing-source-extension)
8. [Clearing a Database](#clearing-a-database)

## Conflicts

Migration stops before the first write if the new database holds a different timer with the same kind and name. The log and `databaseFail` list these timers. Delete them from either database and restart the bot. To delete them from the new database, start the bot once without `migrateFrom` and use `$clearTimer`.

If an older version of ForgeTimers has already completed the migration, remove `migrateFrom` instead.

## Failures

If a timer cannot be copied or verified, ForgeTimers removes the new copies and leaves the old database unchanged. After a crash, a lost connection or a failed deletion, both databases can hold the same timers. Keep `migrateFrom` and restart the bot to finish the migration.

`databaseFail` reports the failure. Stored timers remain inactive and new timers run in memory for that session.

## Other Writers

Stop other bots that use either database. Migration stops if timers in the old database change while they are being moved. It can also stop if another process migrates them at the same time.

## Keeping the Originals

With `keepSource: true`, the old database keeps its timers and the new one records the copies it received. Unchanged originals are not copied again, even after their copies finish or `$wipeTimers` deletes those copies. Removing `keepSource` does not change this. Remove `migrateFrom` after copying.

Older versions of ForgeTimers kept no such record. If one of them has already copied your timers, remove `migrateFrom` before you update. Otherwise, timers that have finished since then are copied and run once more.

## Going Back

Swap `storage` and `migrateFrom` to return to the previous database. If you used `keepSource`, that database still holds the originals, which would run again. [Clear it](#clearing-a-database) first. Otherwise, migration stops and lists them. Nothing warns you if you change only `storage` or if an older version of ForgeTimers made the copies.

## Sharding

Shard 0 runs the migration. If a `ShardingManager` does not host shard 0, its lowest shard does. Other processes wait up to 60 seconds for its result and report failures without listing conflicts.

Use the same storage and migration settings on every shard. If several managers share the databases, let one finish the migration before you start the others.

## Missing Source Extension

If the destination opens but the source extension is absent from `extensions`, ForgeTimers logs an error and skips migration. It leaves the source untouched, emits `databaseConnect` and restores timers from the destination. New timers use the destination. Register both extensions and restart to retry migration.

## Clearing a Database

To clear a database, stop the bot and delete its timers together with the record of copies. If the record remains, unchanged originals are not copied again.

| Database | What to delete |
|---|---|
| SQLite | The `timers.db` file |
| MySQL, PostgreSQL | All rows in the `timer` and `timer_copy` tables |
| MongoDB | The `mongo_timer` and `timer_copy` collections |
| QuorielDB | The `types/timers` and `types/timer_copies` folders under the configured `path` |
