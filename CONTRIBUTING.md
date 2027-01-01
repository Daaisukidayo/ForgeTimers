# Contributing to ForgeTimers

Contributions are welcome. Use the `dev` branch for development and target `dev` when opening a pull request.

## Reporting Bugs

Include the following details in your issue.

- ForgeTimers, ForgeScript and Node.js versions.
- Database extension and driver, e.g. ForgeDB with SQLite, MySQL, PostgreSQL or MongoDB, or QuorielDB with LMDB.
- A minimal example and the steps to reproduce the problem, including any restarts.
- Expected behavior, actual output and relevant errors. Remove tokens and connection credentials.

## Development Setup

Use **Node.js 22.13+ on the 22.x line or Node.js 24+** for the development tools. ForgeTimers itself supports Node.js 22.12 and later.

```bash
git clone --branch dev https://github.com/Daaisukidayo/ForgeTimers.git
cd ForgeTimers
npm ci
```

| Command | Description |
|---|---|
| `npm test` | Compiles TypeScript and runs the test suite. External [database tests](#database-tests) require connection URLs. |
| `npm run lint` | Checks `src` with ESLint and Prettier. |
| `npm run tidy` | Applies ESLint fixes and formats `src` with Prettier. |
| `npm run build` | Builds `dist` without tests, build tools or the metadata generator. Runs before publishing. |
| `npm run compile` | Rebuilds `dist` with tests and development tools. |
| `npm run generate` | Regenerates the documentation, metadata and distribution from a compiled `dist`. Part of `docgen` and `commit`, which compile the source first. |
| `npm run docgen` | Runs `tidy`, recompiles the project and regenerates `docs` and `metadata`. Asks whether the source links in `docs` lead to `dev` or `main`. |
| `npm pack --dry-run` | Lists the contents of the current npm package without publishing it. |
| `npm run client` | Starts the [interactive test bot](#discord-tests). |
| `npm run smoke` | Runs four [restart scenarios](#discord-tests) by default. |

## Project Structure

| Path | Purpose |
|---|---|
| `src/native` | Native functions grouped by `timeout`, `interval`, `cron`, `timer`, `database` and `event`. |
| `src/events` | Timer events loaded through the extension's `events` option. |
| `src/handlers` | `TimerEventHandler` connects event listeners to ForgeScript. |
| `src/managers` | `TimersManager` delegates shard routing to `TimerCoordinator`. `TimerCommandManager` loads event commands. |
| `src/structures` | `ForgeTimers`, `Timer`, `TimerContext`, `Database` and persisted variables. |
| `src/structures/@internal` | The scheduler, shard coordinator, startup restoration, runner, error tracking and logger. |
| `src/structures/stores` | `ITimerStore` and its ForgeDB and QuorielDB implementations. |
| `src/functions` | Shared scheduling checks, long delays, cron parsing and event dispatch. |
| `src/utils` | Helpers for copying live variables between timer runs. |
| `src/properties` | Property access for timer queries and event data. |
| `src/__tests__` | Test suites, shared helpers and the Discord test bot. |
| `src/@build` and `src/docgen.ts` | Commit tooling, documentation and metadata generation. |

## Adding Native Functions

1. Create a file in `src/native/<group>` and export a single `NativeFunction` as the default export. Use [clearTimer.ts](src/native/timer/clearTimer.ts) or [setTimeout.ts](src/native/timeout/setTimeout.ts) as a starting point. The extension loads native functions automatically.
2. Start the name with `$`. Omit `version` in new functions and events. `npm run docgen` adds the version from `package.json`. Preserve the original version when updating an existing function or event.
3. Declare each argument as a multiline `IArg` object. Omit `required` for optional arguments. Avoid `Arg` factories to maintain compatibility with ForgeScript 2.7.0.
4. Access the timer manager through `ctx.client.timers`. Use `ForgeTimers.of(ctx.client)` for extension options and storage readiness.
5. For scheduling functions, validate the code with `schedulingError()` and call `scheduleTimer()` from [scheduleTimer.ts](src/functions/scheduleTimer.ts). Reuse [timer.ts](src/properties/timer.ts) for property output and filters.
6. Use `this.error(ErrorType.X, ...)` for standard ForgeScript errors and `this.customError()` for extension-specific messages.

### Storage Changes

When adding a timer field or changing persistence behavior, update all three storage paths.

- SQL databases use `TimerSchema` in [ForgeDBStore.ts](src/structures/stores/ForgeDBStore.ts).
- MongoDB uses `MongoTimerSchema` in the same file.
- QuorielDB uses [QuorielDBStore.ts](src/structures/stores/QuorielDBStore.ts).

Extend `persistenceSuite` in [databases.ts](src/__tests__/support/databases.ts) to verify that each backend restores the saved values. Check that records saved before the change still load.

### Compatibility

Keep the public API compatible with **ForgeScript 2.7.0**. Check any new ForgeScript calls against that version. CI compiles against the lockfile and tests the compiled code with 2.7.0, the latest release and the `dev` branch. A failure on `dev` does not fail the workflow.

## Testing

Run `npm test` for the full local suite. To run one compiled suite after editing the source, use

```bash
npm run compile
node --test dist/__tests__/natives.test.js
```

Compiled tests and build tools in `dist` are committed to Git. The npm package excludes them through `files` in [package.json](package.json).

### Writing Tests

Add coverage for changes in behavior. Tests use `node:test` and the [shared harness](src/__tests__/support/harness.ts). The following example belongs in a `*.test.ts` file under `src/__tests__`.

```ts
import assert from "node:assert/strict"
import { it } from "node:test"
import { Database, marks, run, type TestHarness, TimerKind, useHarness, waitFor } from "./support/harness"

let harness: TestHarness

useHarness((booted) => (harness = booted))

it("persists a named timeout", async () => {
    await run(harness, "$setTimeout[$sendMessage[$channelID;now];1h;reminder]")

    assert.ok(await Database.get(TimerKind.timeout, "reminder"))
})

it("runs a timeout that is already due", async () => {
    await run(harness, "$setTimeout[$testMark[now];-5000;n]")

    assert.ok(await waitFor(() => marks.includes("now"), 2000))
})
```

- `useHarness()` starts one test client per suite file. It uses SQLite by default, resets client state and clears the timer store before each test.
- `run(harness, code, target?)` executes ForgeScript with a simulated target. The default target supplies a channel. Pass a target to provide guild or author information.
- `$testMark[name]` appends the name to `marks`. Use `waitFor()` to check asynchronous results.
- `persist(timer)` writes a record directly to simulate a previous session.
- `patchDatabase(call, make)` temporarily replaces a `Database` method to simulate failures. The harness restores it before the next test.

### Database Tests

SQLite and QuorielDB run in temporary directories. PostgreSQL, MySQL and MongoDB tests run only when the corresponding environment variable contains a connection URL. CI runs all three against database services.

> [!WARNING]
> Use dedicated disposable databases. The suites clear the timer table or collection before tests and during cleanup.

Set the required variables in the environment that runs `npm test`. These examples use placeholder credentials.

```dotenv
FORGETIMERS_TEST_POSTGRES=postgres://user:password@127.0.0.1:5432/forgetimers
FORGETIMERS_TEST_MYSQL=mysql://user:password@127.0.0.1:3306/forgetimers
FORGETIMERS_TEST_MONGODB=mongodb://127.0.0.1:27017/forgetimers
```

### Discord Tests

For behavior that requires Discord or a real restart, add a scenario under [src/__tests__/client](src/__tests__/client). Enable the Message Content intent for the test bot. Both `npm run client` and `npm run smoke` read `TOKEN` from the process environment or a local `.env` file next to `package.json`.

```dotenv
TOKEN=your_bot_token
```

> [!WARNING]
> The interactive client enables `eval` and `js` commands. Run it only with a dedicated test bot in a private environment where only trusted developers can issue commands. Keep `.env` out of Git.

The smoke runner disables those interactive commands. Each scenario starts the bot twice in a fresh temporary directory. The first run schedules timers and the second checks restoration or migration. The runner removes the directory after the scenario. The bot logs in to Discord, but the scenarios send messages to a stand-in channel, so nothing is posted.

| Variable | Purpose |
|---|---|
| `SMOKE_ONLY` | Comma-separated scenario names. Choose from `forgedb`, `quorieldb`, `to-quorieldb` and `to-forgedb`. |
| `SMOKE_SPEED` | Scales timer delays and downtime. The default is `2`. Use `4` for a faster run. |
| `SMOKE_DOWNTIME` | Time between the two startups in milliseconds, divided by `SMOKE_SPEED`. The default is `25000`. |
| `SMOKE_BOOT_BUDGET` | Time reserved for the second login in milliseconds, not scaled. The main timeout lasts at least this long plus the downtime. The default is `25000`. |
| `SMOKE_VERBOSE` | Set to `1` to print all bot output as it arrives. By default, passing scenarios show only `[ERROR]` lines and ForgeTimers `[WARN]` lines, and failed ones show everything. |

## Code Style

- Use four spaces, no semicolons, a print width of 120 and ES5 trailing commas. Run `npm run tidy` before staging changes.
- Explain non-obvious constraints in short comments. Keep public JSDoc accurate about units, defaults and failure cases.
- Write the [README](README.md) and the [guides](guides) for ForgeScript bot authors. The [function](guides/functions.md) and [event](guides/events.md) references, as well as details that few bots need, belong in a guide. Keep development commands, test configuration and release instructions in this file.

## Pull Requests

1. Run `npm run lint` and `npm test`. Include regression coverage for bug fixes.
2. Run `npm run docgen` when updating source or API documentation. Review the generated files together with the source changes.
3. Describe the user-visible changes, the tests you ran and any database or compatibility implications.

## Maintainer Commands

Run `npm version patch --no-git-tag-version` to bump the version without creating a Git commit or tag. Replace `patch` with `minor` or `major` as needed.

**`npm run commit` creates a commit from all changes in the working tree and pushes it.** Review `git status` first, because the script also adds unstaged and untracked files. It formats and compiles the source, asks for the message and the branch, and switches to that branch if needed. Then it generates `dist`, `docs` and `metadata` and updates the changelog. Source links in `docs` lead to `main` if you commit to `main`, otherwise to `dev`. If a step before the commit fails, the script restores the changelog and the staged files and switches back to the previous branch. Formatted and generated files stay changed. Don't edit files while it runs.

The commit message becomes the changelog entry by default. The `--hide` flag omits the entry. The default push destination is `dev`.

## License

Contributions are licensed under [LGPL-3.0-or-later](LICENSE).
