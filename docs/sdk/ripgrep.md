---
type: Reference
title: The bundled ripgrep
description: The ripgrep that ships with Namzu, how it is found, what grep and glob do with it, the fallback when it is missing, and the rg command in a shell.
resource: packages/sdk/src/tools/builtins/ripgrep.ts
tags: [sdk, tools, search, ripgrep, desktop]
status: stable
generated: { by: process:claude-code, at: 2026-12-08T00:00:00Z }
---

# The bundled ripgrep

Namzu ships ripgrep. The `grep` and `glob` tools run it on the host, and a shell
command can run it as `rg`. It comes as a dependency, never as "use it if the
machine has one": `@namzu/sdk` and `@namzu/cli` depend on `@vscode/ripgrep`
(1.18.0, ripgrep 15.0.0), whose per-platform packages
(`@vscode/ripgrep-<os>-<cpu>`) hold the binary. There is no install script and no
download, so an offline mirror, a proxy and `--ignore-scripts` change nothing.

## Where it is found

One resolver, `bundledRipgrep()` in `packages/sdk/src/tools/builtins/ripgrep.ts`,
answers once per process:

1. `NAMZU_RG_PATH`, an absolute path to an executable, when set. A value that is
   not one is an error, not a reason to look elsewhere.
2. The platform package of `@vscode/ripgrep`, resolved from the package's own
   entry (so a strict `pnpm` layout reaches it). Linux x64, arm64, arm, ia32,
   ppc64, s390x and riscv64, macOS x64 and arm64, and Windows x64, arm64 and ia32
   are published.

It never searches `PATH`. A `rg` the person installed has its own configuration,
and on WSL a Windows `rg.exe` under `/mnt/c` is a different program; the tools
promise one behaviour. On macOS and Linux a binary that arrived without its
execute bit (the kernel feed's archive stores every file as 0644) is given it
once.

`NAMZU_NO_BUNDLED_RG=1` turns the binary off on purpose: both tools then search
in process and say nothing about it.

## What grep and glob do with it

The decision stays with the tools, ripgrep does the finding.

- `grep` asks ripgrep which files hold a match (`--files-with-matches`,
  `--engine=auto` so look-around and back-references work, `--text` so the tool's own rule decides what is binary, `--no-config`). Only
  those files are read by the tool, which makes the same lines, counts, context
  and clipped long lines (500 columns) as before. Modes, paging, the time
  budget (20 seconds, 60 under WSL; `NAMZU_SEARCH_TIMEOUT_SECONDS`), the 250-entry page
  and the session's read rules are unchanged. ripgrep sets no file size limit, so a match
  in a large log or a bundled script is found; the files it names are read up to 64 MiB
  (the in-process search skips files over 5 MiB), and long lines are clipped as always.
- `glob` asks ripgrep for the files (`--files`) below the pattern's literal
  folders, no deeper than the pattern can match, and applies the walk's own glob
  rule to each path, so `*`, `**`, braces and hidden names mean what they always
  did.
- `.gitignore`, `.ignore` and the global ignore file apply as before.
  `include_ignored` adds `--no-ignore`, `include_hidden` adds `--hidden`, and
  version-control folders are always left out. A file name pattern narrows the
  search as a file type, never as `--glob`, because a glob would also whitelist
  files that `.gitignore` excludes.
- Results are sorted by the tool (newest first, or by path) and not left in the
  order of ripgrep's parallel threads.
- An empty result with the ignore rules on is checked once more without them; if
  an excluded file matches, the result says so and names `include_ignored`.
- A run that fails with a resource error ("Resource temporarily unavailable") before any
  output is repeated once with `-j 1`. A run that prints more than 64 MiB of paths is
  stopped and reported incomplete. Aborting a search (the budget, the user, the
  end of the turn) sends SIGTERM and kills the process after 5 seconds if it has not
  exited; what it had already found is returned, and a search whose budget ran out says
  "Search stopped early after N seconds. Results may be incomplete".
- Sandboxed sessions do not use it: they walk through the sandbox's own exec, as
  before. A search root that is a file is searched by the walk too.

## When it is missing

`--omit=optional`, a mirror that blocks `@vscode/*`, or an unsupported CPU leave
no binary. The tools then search in process and the result ends with a line
saying so and why ("Searched in process: the bundled ripgrep is not
available..."). A pattern ripgrep cannot read (JavaScript syntax the Rust engine
and PCRE2 both refuse) is searched in process without a line. `namzu doctor` has
a `runtime.bundled-ripgrep` check that runs `rg --version` and warns, with what to
do, when it cannot.

## rg in a shell command

The folder holding the binary is added to the **end** of the `PATH` of every host
shell command (`bash`, and the jobs it starts), so `rg` works there. A `rg` the
person has on `PATH` comes first; a folder already on `PATH` is not added twice.

## Delivery

| Path | How the binary arrives |
|---|---|
| `npm i -g @namzu/cli`, `install.sh`, `install.ps1`, the dev launcher | a transitive optional dependency, installed with everything else |
| Desktop installer | `@vscode/ripgrep` is in `packages/cli/scripts/externals.mjs`; the staging keeps it and only the target's platform package (Windows x64 or arm64) under `resources/cli/node_modules`, outside asar, about 5 MB. The staged-tree check asserts the file and runs `rg --version` when the machine is the target |
| Kernel feed (`kernel-latest`) | the same staging; about 2 MB more compressed. See [Desktop engine bundles](../cli/desktop-engine-bundles.md) |

The licence text of ripgrep (MIT or the Unlicense) and of the `@vscode/ripgrep`
packages is in `packages/desktop/licenses/search-ripgrep-MIT.txt` and listed in
`THIRD-PARTY-NOTICES.txt`; each platform package also carries its own `LICENSE`.

## Proof

`ripgrep-resolver.test.ts` (platforms simulated, PATH order, doctor text),
`ripgrep-runner.test.ts` (output records, the `-j 1` retry, kill on abort, byte
cap, argument construction), `ripgrep-search-agrees-with-the-walk.test.ts` (the bundled binary
and the in-process search find the same files over a folder with ignore files,
hidden files, links, version control and a binary file), and
`the-bundled-ripgrep-runs-from-the-shell.test.ts`.
