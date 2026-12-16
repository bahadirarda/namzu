# AGENTS.md

Canonical instructions for AI agents working in this repository. `CLAUDE.md` imports this file. A nested `AGENTS.md` in a package directory overrides this one for work inside that package.

## Project

Namzu is an agent engine: the whole agent stack in one repository. Its TypeScript SDK exposes the runtime; the CLI is an application built on it. The monorepo ships:

- `@namzu/sdk` — core runtime (agents, tools, providers, stores, compaction)
- `@namzu/cli` — the operator application
- `@namzu/analysis`, `@namzu/browser`, `@namzu/computer-use`, `@namzu/decision`, `@namzu/files`, `@namzu/live`, `@namzu/lsp`, `@namzu/sandbox` — optional capability packages
- `@namzu/telemetry` — optional observability package
- `@namzu/ag-ui` — optional AG-UI protocol adapter
- `@namzu/evals` — the eval suites
- `@namzu/<provider>` — one driver package per service

<dependency_direction>
```
sdk  ←  { ag-ui | analysis | browser | computer-use | decision | live | lsp | sandbox | telemetry | evals | providers }
{ sdk | analysis | browser | computer-use | files | selected providers }  ←  cli
files  (standalone)
```

No circular dependencies. Leaf packages do not import one another; the CLI is
the composition root and may import the leaves it ships with. No package
imports the CLI. If this list and `packages/` ever disagree, the directory is
right.
</dependency_direction>

## Build & Test

```bash
pnpm typecheck    # TypeScript across workspace
pnpm lint         # Biome lint + format check
pnpm test         # vitest
pnpm build        # Build all packages
```

Use `pnpm --filter <pkg>` to scope commands to a single package. SDK tests run
through `pnpm --filter @namzu/sdk test -- <file>`, never bare `vitest`.
CLI tests run from `packages/cli` with `pnpm exec vitest run <file>`; `pnpm
--filter @namzu/cli test -- <file> -t x` does not narrow anything and runs the
whole suite.

**A test must not decide its outcome by racing real time.** `Promise.race`
against a real `setTimeout`, a labelled sentinel like `'hung'`/`'timed out'`,
or a `while (...) { await sleep(n) }` poll with a wall-clock deadline all read
as "prove this doesn't hang" but actually measure how fast the machine is: on
a loaded CI runner the real work can legitimately outlast the guard with
nothing broken, and the guard trips first. Use `vi.useFakeTimers()` and
advance the clock deterministically, or await the real promise/event directly
and let Vitest's own per-test timeout catch a genuine hang (raising it, with a
comment saying why, only when the operation is legitimately slow — real
subprocess, socket or filesystem I/O). Either way, nothing in the test should
depend on how fast the host happens to be.

The Rust workspace (`Cargo.toml`, `crates/`, `rust-toolchain.toml`) is separate from the pnpm one: `crates/namzu-native-core` is plain Rust that tests on any platform, `crates/namzu-native` is the native Windows helper, and `conformance/namzu-native/*.json` is the data both it and `@namzu/computer-use` are held to. On a machine, run cargo with `CARGO_HOME` and `CARGO_TARGET_DIR` outside the checkout; `/target/` is ignored. The workspace's `Cargo.lock` is committed and every CI cargo call is `--locked`.

Four packages are **local-only**: `packages/contracts`, `packages/agents`,
`packages/api` and `packages/docs`. They are absent from a fresh checkout by
design — `.gitignore` lists them under "Local-only packages" and
`pnpm-workspace.yaml` excludes the same four from the workspace — so nothing
in Git carries them and CI never sees them. Where one does exist, it is what a
root script can run through `tsx`: `packages/api` is what `api` and `api:dev`
run, and only a working copy that has the package can. A root script whose
entry point is one of those paths runs
`node scripts/check-local-entry.mjs <path>` first, which says that in one line
rather than leaving `tsx` to report a bare `ERR_MODULE_NOT_FOUND`.

<ci_gates>
Those four are a **subset**. CI is one lean workflow, `ci.yml`, in the shape opencode uses. It runs on a ready (non-draft) pull request to `main` and on every push to `main`; a draft runs nothing until `ready_for_review`. A pull request run is cancelled by the next push to it; a push to `main` is never cancelled, so every commit on `main` gets a verdict. Everything runs on Linux, in jobs that run side by side:

- `check` (Node 24): lint, the script gates in the table below, typecheck, build, every package's tests except `@namzu/sdk` and `@namzu/cli`, and the evals.
- `test-sdk` (Node 22): the SDK suite and its process-level tests.
- `test-cli` (Node 24, three vitest shards): the CLI suite.
- `publish-shape`: publish metadata, signature types, publint.
- `consumer-install`: the pre-publish consumer install check, only on the version PR (head branch `changeset-release/main`).
- `rust`: `cargo fmt`, `clippy`, `cargo test`, only when `crates/`, Cargo files, `conformance/` or `rust-toolchain` changed (always on a push to `main`).

**What CI does not run.** No Desktop e2e (it is a local suite, see below), no SDK coverage floor, no nightly or scheduled suite, no merge queue tier, no Windows helper build, and the consumer install check only on the version PR. `check-test-coverage-union.mjs` fails if a package with a `test` script is in none of the jobs above.

**Releases.** `release.yml` runs on a push to `main`: install, build, then `changesets/action` (version PR, or publish). The merged `chore(release): version packages` commit publishes straight after Install and Build: CI already ran the gates and the consumer install check on the version PR's tree. A push that could publish with no version PR and no pending changeset still runs lint, typecheck, `pnpm -r test` and the consumer install check first. Other workflows: `desktop-release.yml` (by hand; builds the installer and runs the install smoke on clean Windows before it publishes), `kernel-release.yml`, `typecheck-cache.yml` (seeds the typecheck cache from `main`), `sandbox-smoke.yml` (Docker, only when the sandbox changes), `macos.yml` and `desktop-install-smoke.yml` (on demand), `guard-malicious-commands.yml`.

| CI step | Run it locally |
|---|---|
| Lint | `pnpm lint` |
| Project references match workspace dependencies | `node .github/scripts/check-project-references.mjs` |
| Toolchain pins are complete and agree | `node --test scripts/__tests__/check-toolchain-pins.test.mjs && node .github/scripts/check-toolchain-pins.mjs` |
| Every workspace test script is scheduled | `node --test scripts/__tests__/check-test-coverage-union.test.mjs && node .github/scripts/check-test-coverage-union.mjs` |
| Type check | `pnpm typecheck` |
| Build | `pnpm -r build` |
| Test | `pnpm -r test` |
| Process-level regression tests | `pnpm --filter @namzu/sdk test:proc` |
| External-name audit | `node --import tsx --test scripts/__tests__/audit-external-names.test.ts && node scripts/audit-external-names.mjs` |
| Log standard gate | `node --import tsx --test scripts/__tests__/check-log-standard.test.ts && node scripts/check-log-standard.mjs` |
| Local entry-point check | `node --import tsx --test scripts/__tests__/check-local-entry.test.ts` |
| Model price catalogue matches its source | `node scripts/generate-model-prices.mjs --check` |
| Zen snapshot generator tests | `node --import tsx --test scripts/__tests__/generate-zen-models.test.ts` |
| Startup and resume budget gate | `node --import tsx --test scripts/__tests__/bench-startup-budgets.test.ts && node scripts/bench-startup.mjs --check` |
| Installer parses as POSIX sh | `sh -n install.sh && dash -n install.sh` |
| SDK test-presence gate | `node .github/scripts/check-sdk-test-presence.mjs` |
| Publish-metadata gate | `node .github/scripts/check-publish-metadata.mjs` |
| Signature types are exported | `node .github/scripts/check-signature-types-exported.mjs` |
| publint (package.json shape) | `npx -y publint@latest packages/<pkg>` |
| Evals | `node packages/cli/dist/bin.js eval --dir packages/evals --out eval-report.json` |
| Rust format | `cargo fmt --all --check` |
| Rust lint | `cargo clippy --workspace --all-targets --locked -- -D warnings` |
| Rust tests (also run the conformance vectors the TypeScript codec reads) | `cargo test --workspace --locked`, then `pnpm --filter @namzu/computer-use test -- native-protocol` |

Run only by hand, never in CI:

| Suite | How |
|---|---|
| Desktop end-to-end flows (real Electron through Playwright; on Linux needs `xvfb-run` and the Electron runtime libraries) | `pnpm -r build && pnpm --filter @namzu/desktop test:e2e` (add `--test-shard=1/4` to split it) |
| SDK coverage and its floor | `pnpm --filter @namzu/sdk test:coverage && node .github/scripts/check-sdk-module-coverage.mjs` |
| Pre-publish consumer install check (ci.yml runs it on the version PR; release.yml only for a publish no version PR checked) | `node --import tsx --test scripts/__tests__/verify-consumer-install-snapshot.test.ts && bash .github/scripts/verify-consumer-install.sh` |
| Windows helper builds | `cargo build --release --locked --target x86_64-pc-windows-msvc -p namzu-native` on a Windows machine; `desktop-release.yml` builds the helper it ships. Never run the exe on a developer's own desktop. |
| Installer installs, the app starts and logs `window_shown`, `cli_started` and `engine_ready`, uninstall is clean | Windows only: `powershell.exe -File packages/desktop/scripts/install-smoke.ps1 -Installer <Namzu-Setup-x.exe> -Out <dir>` in a throwaway Windows user or Sandbox; `desktop-release.yml` runs it before it publishes, and `desktop-install-smoke.yml` runs it with the upgrade and update scenarios on demand. |

**Why the short list is not enough.** A job stops at its first failing step, and every step after it is reported `skipped`, not `failure`. Green on lint, typecheck, build and test establishes four steps and nothing about the rest.

**A worktree is not a working checkout until `pnpm install && pnpm -r build` has run in it.** Several gates read build output, and they name the source when they fail. `pnpm lint` checks each package's whole source tree, never your diff: check `git diff --name-only origin/main...HEAD` before you accept a hit as yours.
</ci_gates>

## Working flow

1. Read the neighbouring code before a non-trivial change.
2. After implementation: `pnpm typecheck && pnpm lint && pnpm test`, then the rest of the `<ci_gates>` table before pushing.
3. A change to a publishable package adds a `.changeset/<slug>.md`.
4. Commit when a change is coherent. Uncommitted work is the only kind that has ever been lost here.

## Hard rules

<git_identity>
Required author: `bahadirarda <bahadirarda@users.noreply.github.com>`. Verify `git config --show-origin user.email` before any commit. Identity contamination has previously required filter-branch remediation.
</git_identity>

<commit_format>
Conventional Commits: `<type>(<scope>): <subject>`, types `feat|fix|refactor|docs|test|chore|build|ci|perf`, scope the package or area. No AI co-author trailers.
</commit_format>

<releases>
Releases are driven by [Changesets](https://github.com/changesets/changesets). Every PR that touches a publishable package adds a `.changeset/<slug>.md` declaring bump intent; on merge to `main`, `changesets/action` opens a "chore(release): version packages" PR; merging that PR publishes every bumped package to npm via `pnpm changeset publish` under `.github/workflows/release.yml`. Never hand-edit `package.json#version`, never `npm unpublish`, and never run `npm publish` yourself: releases go through changesets. When the hosted workflows cannot run, `pnpm release local` (npm) and `pnpm release desktop` (the installer) are the only allowed manual path. They run the same checks as the workflows and refuse on the first that fails; run them only with the owner's go for that specific release.

**Bump intent is a claim about the consumer, not about effort.** [SemVer rule 8](https://semver.org/) admits no exception: `major` for *any* backward-incompatible change to the public API — a removed or renamed export, a narrowed union, a changed default, a widened peer range. Rewriting the whole kernel without touching the public surface is `patch`. An additive public field or export is `minor`; a changed default or a removed export is `major`.

**Deprecate before you remove.** Renaming an exported identifier ⇒ ship the new name plus the old one marked `@deprecated` in a `minor`, remove the old name in a later `major`. Removing a declaration that provably does nothing may go straight to `major`; say so in the changeset. Changing a default ⇒ `major`, naming the value that changed and what a caller does to keep the old behaviour.

A changeset body is read by a stranger deciding whether to take the upgrade. Name what breaks and what to do about it, not what the work was.

**A version PR is a snapshot.** Before merging `chore(release): version packages`, every changeset file present on `main` must appear in that PR's deleted files; otherwise the publish step sees pending changesets and opens a fresh version PR instead of publishing.

**A green release run is not a publish.** Confirming a release means asking the registry: `npm view <pkg> version`.

**The Desktop app's number moves in small steps.** `@namzu/desktop` is private and is released by hand (`desktop-release.yml`). Its number is what a person reads in About, so it says how finished the app is, not what changed in an interface. A changeset for it declares `patch`, whatever the change; a `minor` or a `major` for the app is the owner's decision, made in so many words. The updater never installs a lower number, so the number cannot go below the newest released installer.
</releases>

<workflow_safety>
- Never push without explicit user approval. Approval for one push does not extend to the next.
- Never run destructive ops (`git reset --hard`, `git push --force`, `rm -rf`, `npm unpublish`) without explicit approval.
- Never skip hooks or checks (`--no-verify`, `--no-gpg-sign`) unless the user explicitly asks.
- File-scoped operations (lint, unit tests) may run freely. Risky operations (installs, pushes, infrastructure changes) require approval.
- Stage explicit paths. Never `git add -A` or `git add .`.
- Never check out a branch in a worktree you did not create; git carries the occupant's uncommitted files across the switch. If you need another branch, create your own directory.
</workflow_safety>
