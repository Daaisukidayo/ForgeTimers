# Contributing to ForgeTimers

Thanks for helping out. Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an issue with:

- the ForgeScript, ForgeTimers and Node.js versions,
- where the timers are kept: ForgeDB with SQLite, MySQL, Postgres or MongoDB, or QuorielDB,
- the smallest code that shows the bug, and whether the bot was restarted in between,
- what you expected, and the output or error you got.

## Setting up

You need **Node.js 22** or newer.

```bash
git clone https://github.com/Daaisukidayo/ForgeTimers.git
cd ForgeTimers
npm i
```

| Script | What it does |
|---|---|
| `npm test` | Builds and runs every test. |
| `npm run lint` | Checks the code with ESLint and Prettier. |
| `npm run tidy` | Fixes what ESLint and Prettier can. |
| `npm run build` | Builds `dist` without the tests. |
| `npm run client` | Starts the test bot. |
| `npm run smoke` | Boots the test bot twice and checks that the timers come back after the restart. |
| `npm run commit` | Regenerates `dist`, `docs` and `metadata`, adds the message to the changelog, commits and pushes. |
| `npm run checkpack` | Lists the files `npm publish` would ship, without publishing. |
| `npm run version:patch` | Raises the version in `package.json`, as do `version:minor` and `version:major`. Commits and tags nothing. |

The test bot and the restart checks need a `.env` file next to `package.json`:

```
TOKEN=your bot token
SMOKE_CHANNEL=id of a text channel the bot can see
```

`SMOKE_ONLY=forgedb,to-quorieldb` runs only the scenarios you name (`forgedb`, `quorieldb`, `to-quorieldb`, `to-forgedb`). `SMOKE_SPEED=4` makes the timers and the downtime shorter.

### Database tests

SQLite and QuorielDB tests always run, in temporary folders. The Postgres, MySQL and MongoDB ones are skipped unless these hold a connection URL:

```
FORGETIMERS_TEST_POSTGRES=postgres://user:password@127.0.0.1:5432/forgetimers
FORGETIMERS_TEST_MYSQL=mysql://user:password@127.0.0.1:3306/forgetimers
FORGETIMERS_TEST_MONGODB=mongodb://127.0.0.1:27017/forgetimers
```

CI runs them against real servers.

## Where things are

| Folder | What's in it |
|---|---|
| `src/native` | The functions, one per file: `timeout`, `interval`, `cron`, `timer`, `database` and `event`. |
| `src/events` | The timer events. Each one loads only when the bot lists it in `events`. |
| `src/managers` | `TimersManager`, which arms, fires, pauses and restores timers. |
| `src/structures` | `Timer`, `Database`, the timer context and the variables a timer keeps. |
| `src/structures/stores` | Where timers are saved: `ForgeDBStore` (SQL and MongoDB) and `QuorielDBStore`. |
| `src/functions` | The checks shared by `$setTimeout`, `$setInterval` and `$setCron`, long delays, cron parsing, logging. |
| `src/properties` | What `$getTimer` and the event functions return for each property. |
| `src/__tests__` | The tests, the test harness and the test bot. |

## Writing a function

- Export a `NativeFunction` as `default` from a file in `src/native/<group>`. It's loaded on its own. Copying a function next to it is the quickest start.
- A new function gets `version` set to the version in `package.json`. Existing ones keep theirs.
- Declare args as plain multi-line `IArg` objects, not with the `Arg` class. Leave `required` out when the arg is optional.
- Reach the timers with `ForgeTimers.of(ctx.client).timersManager`.
- A function that schedules a timer checks its input with `schedulingError()` and `originOf()` from `src/functions/scheduling`. Property output goes through `src/properties/timer.ts`. Don't write these checks again.
- Return errors with `this.customError()`, written the way the others are.

## Adding to a timer

A new field or behaviour has to reach every store: `TimerSchema` and `MongoTimerSchema` in `src/structures/stores/ForgeDBStore.ts`, `QuorielDBStore`, and the round trip in `persistenceSuite` (`src/__tests__/support/databases.ts`). A field that only one store saves comes back empty after a restart on the others.

## Compatibility

ForgeTimers works with every ForgeScript release from **2.7.0**. Before using something from ForgeScript that the code doesn't use yet, check that 2.7.0 has it too. CI runs the tests on 2.7.0 and the latest release.

## Tests

Every change comes with tests. They use `node:test` and the bot in `src/__tests__/support/harness.ts`:

```ts
import assert from "node:assert/strict"
import { it } from "node:test"
import { Database, marks, run, TestHarness, TimerKind, useHarness, waitFor } from "./support/harness"

let harness: TestHarness

useHarness((booted) => (harness = booted))

it("persists a named timeout", async () => {
    await run(harness, "$setTimeout[$sendMessage[now];1h;reminder]")

    assert.ok(await Database.get(TimerKind.timeout, "reminder"))
})

it("runs a timeout that is already due", async () => {
    await run(harness, "$setTimeout[$testMark[now];-5000;n]")

    assert.ok(await waitFor(() => marks.includes("now"), 2000))
})
```

- `useHarness()` boots one bot for the file, on SQLite unless told otherwise, and wipes the database before every test.
- `run(harness, code, target?)` runs code as if it came from `target`, a fake message with a channel, guild and author.
- `$testMark[name]` pushes `name` to `marks`, and `waitFor()` waits until a condition holds.
- `persist(timer)` writes a timer straight to the database, as if an earlier run had left it there.
- `patchDatabase(call, make)` swaps one `Database` call, for example to make it throw. It's undone before the next test.

If the change can only be seen in Discord or across a restart, add a case to the test bot in `src/__tests__/client` too.

## Style

- Prettier settles the formatting: 4 spaces, no semicolons, 120 columns. Run `npm run tidy` before committing.
- Leave obvious code without comments. A line that looks arbitrary gets a short comment saying why.
- The README is for people who already know ForgeScript. Describe what ForgeTimers adds or does differently, and don't mention other extensions.

## Pull requests

1. Branch from `dev`, and open the pull request against `dev`.
2. Make sure `npm run lint` and `npm test` pass.
3. Describe what changes for someone using ForgeTimers. The commit message goes into the changelog as it is.
4. New functions or options bump the minor version, fixes bump the patch one.

## License

By contributing, you agree that your work is licensed under [GPL-3.0](LICENSE), like the rest of ForgeTimers.
