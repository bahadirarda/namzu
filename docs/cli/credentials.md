---
type: Reference
title: Provider credentials and private state
description: How Namzu discovers existing provider sessions, how the picker groups them into one row per vendor and offers each way to authenticate it, and how private credential and CLI state storage is verified on Windows and POSIX systems.
resource: packages/cli/src/integrations/providers/credential-store.ts
tags: [cli, providers, credentials, windows, storage]
status: stable
---

# Provider credentials and private state

Namzu discovers usable sessions independently of whether the corresponding
external CLI executable is installed. `/setup` reports installation and
credential availability separately. `namzu doctor --category providers`
reports discovered source kinds and paths without printing credential values.
When it finds no Anthropic credential, it also names the Claude Code file paths
it checked, even if another provider such as Codex is available.

## Choosing a provider, and entering a credential

The provider picker draws **one row per vendor**, and the ways to authenticate
that vendor are offered inside it. Every vendor this build can construct and take
a typed credential for is on the list — not only the ones discovery found on the
machine. The rows it detected come first, each naming the source it came from
(`Claude session · this device`, `env · GEMINI_API_KEY`, `local ·
localhost:11434`). The rest follow under `Not detected — enter a credential to
use these:`, and each names the environment variable it needs (`needs
OPENROUTER_API_KEY`), because that variable is both what makes the vendor work
now and what keeps it working after a restart.

A vendor is a product, not a registry id. OpenAI is one row whether the machine
has the subscription signed in, the API key exported, or neither: the row's
third column says what is there (`Codex session · this device`) or what is
missing, and the row does not pick between them for you. Entering such a row
offers its ways in, the detected subscription first, then the API key, then — where
nothing works yet — a sign-in. Picking one leads where that way in has always
led: a detected session opens the vendor's models, a credential opens the paste
field, and a sign-in starts the same device-code or browser flow `l` starts.
The paste field feeds the session-credential path. A pasted API key, for any
provider that takes one, is saved privately after that provider starts
successfully, and both the key and the selected provider are available on the
next launch without asking again: the Google key goes to `gemini-api-key.json`, every
other provider's to `api-keys.json` (below). The one exception is a pasted
subscription token, which lapses in hours with nothing to renew it; it stays in
memory for that session and the screen says so. The Desktop's **Settings ▸ Models** saves a
pasted key for any provider that takes one in `api-keys.json` beside the other credential files
(`{ "version": 1, "keys": { "<provider id>": "<key>" } }`, created `0600` in a `0700` directory and
read back and verified like them, refused rather than stored unprotected); discovery reads it after
the environment, names it `saved API key · this device`, and every Namzu surface then uses it.
The Microsoft 365 Copilot proxy row takes an optional proxy key the same way
(`providers` id `m365copilot`, or `NAMZU_M365_PROXY_KEY`): it is the key you started the proxy with,
not a Microsoft credential, and it is sent only to the proxy on this computer
([details](m365-copilot-proxy.md)). Removing the last key deletes the file. The terminal picker writes the same file, so a key
entered in one surface is found by the others.

A key added with `/auth` lives in `accounts.json` with its label, and only there: startup reads it
from the account when `api-keys.json` (Google: `gemini-api-key.json`) names no key for the provider, so
the key is stored once. An account aimed at a custom endpoint is not used for startup. Removing an
account removes its key with it, including a key you typed in the picker that is identical to it, since
that copy is retired. `/logout <provider>` removes the saved key and only the plain `/auth` accounts
that hold that same key; accounts with other keys stay (the oldest then becomes the startup key). Their
last-use records go with them. If an account cannot be removed, the saved key is kept and the error is
shown. A key file in `accounts.json` that others can read or write is not trusted for startup. An earlier build also copied an account's key into
`api-keys.json`; at the first start of a build with this behaviour a copy that is byte for byte the
account's key is removed, after the account file is read and the removal re-checks the value under the
store lock, with a one-line notice. If the account is removed by another process
meanwhile, the copy is written back. This runs at the start of the terminal app; Desktop and the
non-interactive commands already read the account, so the retired copy only disappears at the next
terminal start. A key that differs from the account's, or any file that cannot be read, is left alone.
An older build started afterwards does not find a retired key in `api-keys.json` and shows the provider
as not detected; the key is still in the account.

**The choice follows the ways, not the ids.** What makes a row worth asking
about is that it has more than one way in — a machine that found a session *and*
can take an API key has two, whether or not they were declared on the same
registry entry. So an Anthropic row with a Claude session on the device offers
both: keep using that session, or enter a key of one's own. A key discovery already
hands over ONE way: the row went
and found it, and entering another is that way twice, so that row goes straight
on.

Enter asks a question only where there is more than one answer. A row with one
way in keeps the keystroke it always had — an unconfigured row opens its paste
field, a detected one opens its models — and nothing stands between an operator
and their model list when there is nothing to choose. `k` opens the paste field
for whichever row the cursor is on. A row whose vendor takes no typed credential
leaves `k` addressing the saved provider the picker was opened for, which is the
provider whose key is missing, and `l` starts a Namzu-owned sign-in from any
screen in the picker.

Two vendors that look like one keep two rows, because they are two products
rather than two credentials for one. Zen and Zen Go have separate catalogues,
separate billing routes and keys that do not open each other, so a merged row
would ask which catalogue to run on under a heading about credentials; Ollama
and LM Studio are two different local servers. Nine vendors is the most this
list can draw — the seven that can be set up with a typed credential plus the
two local servers discovery can add — so the digit shortcut reaches every row
there can be, one keystroke each, and the arrows reach the rest of what fits.

### What a first run starts with

With nothing saved, the terminal app and Desktop do not stop at the picker when something usable
is on the computer. They start on the best thing found, in this order: a sign-in Namzu already
reuses (Claude Code, Codex), an API key in the environment, a local server (Ollama, LM Studio; each
probe waits at most 300 ms and all run together), and nothing else: with none of these there is no automatic model. `discoverProviders`
returns the list already in that order, so the first entry is the default for `exec`, the ACP host
and Desktop too. The terminal app says what it picked in one line ("Using your Claude sign-in, found
on this computer."), saves nothing, and `/model` changes it; the picker still opens first when nothing
at all is available, or when the automatic start cannot run.

### The free Zen models were removed

Zen needs its own API key (`OPENCODE_API_KEY`, `OPENCODE_ZEN_API_KEY`, or the OpenCode key store). With
no key, Zen is not offered, `OPENCODE_API_KEY=public` is treated as no key, and
`--provider zen --model <id>` fails with the missing-credential message. A saved choice that named a
free Zen model with no Zen key behind it is cleared once, at the next start, and the person reads
"The free models were removed. Connect a model to continue." `OPENCODE_GO_API_KEY` is separate and
does not authorize Zen requests.

On a terminal too short for the whole screen, the list is scrolled rather than
drawn past the bottom of it: the rows that do not fit are reached with the arrow
keys, and the window follows the cursor. What stays put is the notice at the top
— the sentence saying why this screen is open and what to do about it — then the
title, the heading above the not-detected block, and the keys at the foot. The
one line that gives way when there is still not enough room is the
`N detected · …` summary, which says nothing the rows below it do not. A row
whose source column is longer than the space beside its name wraps under it
rather than being cut, and the `← current` mark does the same when sharing the
line would leave the source too narrow to read.

The footer says what `esc` does on the screen it is on, because those are two
different things: with a session running behind the picker it returns to that
session (`esc cancel`), and on the startup screen, where there is nothing to
return to, it closes namzu (`esc exit namzu`).

Four providers are deliberately absent from that second block, each for a
reason the screen would otherwise have to explain after the fact. AWS Bedrock
needs a credential chain — an access key, a secret, a region, or a role the SDK
assumes — which one field cannot express. `http` is an endpoint whose base URL
is half the credential. LM Studio is not constructible in this build. Ollama is
never listed there either: what it needs is a running server, and a running
server is how discovery finds it.

## A key from a command

A key that has to be fetched when it is needed (a vault, a password manager, a
short-lived token) can come from a command instead of an environment variable.
Name one per provider in your own config file or the managed one:

```yaml
apiKeyHelper:
  anthropic: vault kv get -field=key secret/anthropic
  openai: [pass, show, openai]
```

A string runs through the shell; a list runs the program with those arguments
and no shell. The command must print the key and exit 0. The output is trimmed
and must be one line without control characters (a key goes into a request
header). Namzu stops a command that has not answered in 30 seconds or printed
more than 64 KB.

- **When it runs.** At the start of a session, then again before a turn once the
  kept key is five minutes old. `NAMZU_API_KEY_HELPER_TTL_MS` sets that age in
  milliseconds (`0` runs the command before every turn). When the service
  refuses a call with 401 or 403 before sending anything back, the command runs
  once more and, if it prints a different key, the call is made again with it.
- **When it fails.** A key already kept stays in use, with a warning in the log;
  with none, the provider has no credential and the refusal says that the key
  helper failed and how (exit status, timeout, could not start). What the
  command printed, on either stream, is never shown or logged.
- **Order.** A key in the provider's environment variable still wins, and the
  command is not run. The helper outranks a sign-in found on the machine and a
  key saved by Namzu. Listing and status screens do not run it.
- **Where it may be set.** Only your own config file and the managed file. A
  project's `namzu.config.json`, `.namzu/settings.json`, the local files, and a
  profile in them, are read without it, so a repository cannot make Namzu run
  its command. It has no Settings row in Desktop: a command is written in the
  file by hand.

## Existing Claude sessions

The default Claude session file is `~/.claude/.credentials.json` on Linux and
`%USERPROFILE%\.claude\.credentials.json` on native Windows, including when
Namzu is launched from Command Prompt, PowerShell or Git Bash. The default
macOS session is read from Claude's Keychain entry. These storage locations follow
[Claude's credential documentation](https://code.claude.com/docs/en/authentication#credential-management).

Installing or signing in to Claude Desktop does not guarantee a Claude Code
CLI session for Namzu to reuse. The Desktop app includes a Code tab, and
[Anthropic documents the terminal CLI as a separate installation](https://code.claude.com/docs/en/desktop-quickstart).
If `namzu doctor --category providers` reports no Claude Code session, sign in
from Namzu with `namzu auth login claude` (see [Signing in from a shell that cannot paste](#signing-in-from-a-shell-that-cannot-paste)), or install the standalone `claude` CLI
and use its `/login` command. A detected Codex session says nothing about
Claude Code's separate credential file. Namzu does not inspect the Desktop
app's own OAuth storage.

`CLAUDE_CONFIG_DIR` selects the directory containing `.credentials.json`.
Relative values are resolved against Namzu's working directory; paths with
spaces are read directly without a shell. When this variable selects a
profile, a missing or unusable file does not cause Namzu to read the default
Claude profile, a paired Windows home from WSL, or the default macOS Keychain
entry. Custom macOS Keychain entries are not currently discovered.

Without a directory override, WSL may also reuse a session from its paired
Windows home. That home is `%USERPROFILE%` as `cmd.exe` reports it. Both
`cmd.exe` and the home are found under the drive mount root
(`[automount] root` in `/etc/wsl.conf`, `/mnt/` by default), and `cmd.exe` is
started by that absolute path, never through `PATH`. The lookup is one shared,
asynchronous step for provider discovery, the shared Namzu Desktop sign-in and
the network roster's secret; nothing waits on Windows with the event loop
stopped. It starts as soon as the interactive start begins, in parallel with
module loading. The answer is kept in `<Namzu home>/cache/windows-home.json`,
keyed by the distro name and the Linux user: the next start has it before
anything is asked, and a moment after start it is asked again in the background,
so a profile that moved heals on the start after. With no cache yet, discovery
waits at most 300 ms for the first answer and goes on without it; the answer
still lands in memory and in the cache, so a later discovery in the same process
and the next start see it. Discovery is not run again when that answer lands late, so on a
first-ever start with a slow interop the sessions kept only under the Windows profile
appear from the next start. The cache is keyed by distro and Linux user, so a profile that
moved is read at its old path for that one start, until the background check corrects it. A probe that times out (one second) or fails is
remembered for the process and for a minute on disk, so a broken interop is paid
for once. `namzu doctor` waits for the lookup like discovery does.
Discovery records
the exact file it selected. Subsequent reads and a rotating Claude refresh use
that same file, preserving its other fields.
Namzu does not copy borrowed sessions into its own credential store.

Before renewing a subscription, Namzu checks its credential source for a
rotation. If the server rejects a grant, Namzu checks again and uses any fresh
credential it finds. If the newer credential also needs renewal, Namzu tries its
replacement grant once. A refusal for an older credential does not affect a
later sign-in. Borrowed read-only credentials are renewed by their owner and
picked up from the same source on the next operation.

## Claude Code and Codex signed in inside WSL (Windows only)

When the Windows account has no usable Claude Code sign-in (the file is missing, or holds a blank access token), or no Codex one, Namzu on native Windows also looks in WSL (`integrations/providers/wsl-credentials.ts`):

1. The installed distributions come from the registry, `HKCU\Software\Microsoft\Windows\CurrentVersion\Lxss` (`DistributionName`, `DefaultUid`).
2. Only distributions that `wsl.exe --list --running --quiet` names are read, each step with a two-second limit. Namzu never starts a stopped distribution to look inside it. If the running list cannot be asked, nothing is read.
3. The default user's home is the `/etc/passwd` line whose uid is `DefaultUid`, read through `\\wsl.localhost\<distro>`. The files are `<home>/.claude/.credentials.json` and `<home>/.codex/auth.json`.
4. Candidates are chosen like the Windows ones: the newest valid sign-in wins. A Windows sign-in that is usable is always used and WSL is not asked.

The file is read, and a refreshed token is written back, at that same path with the same atomic write and the same refusal of a blank access token as the Windows path. A WSL credential is never copied into a Windows file or into Namzu's own store. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are environment of the process that owns the files and cannot be seen across the boundary, so only the default `.claude` and `.codex` folders are read, and naming either variable on Windows turns the WSL lookup off for that family. Settings, under Models, then reads "Using Claude Code's sign-in from WSL (Ubuntu)". A stopped distribution is only a hint on a provider with no sign-in: "Claude Code in WSL (Ubuntu) may be signed in; start it and press Retry."

Reaching a file under `\\wsl.localhost` starts a stopped distribution, so the running list is asked again, without the shared 30-second answer, before a WSL sign-in file is read for a refresh and again before a rotating refresh grant is spent. A distribution that stopped since the last look is neither read nor refreshed: the held sign-in is used as it is and the grant stays unspent. Off Windows none of this runs. The scheduled-run record names such a sign-in by its distribution ("in WSL Ubuntu"), not by the home folder.

## Sign in from Desktop

In **Settings ▸ Models**, choose **Sign in** on a supported provider and follow the
browser instructions in its row. The CLI host finishes the exchange and writes to the
same private `credentials.json` used by `namzu auth login`. Desktop receives the sign-in
instructions and status, and the stored credentials stay on the host. Unfinished
attempts expire after five minutes. See [Connecting a provider](desktop.md#connecting-a-provider)
for the steps in the window.

Microsoft 365 Copilot signs in from the same place: the row's **Sign in with Microsoft** opens a
sign-in window of Namzu's own and needs no paste, and **Sign out** removes it. Its tokens live in
their own file, `secrets/m365-credential.json`; see [Microsoft 365 Copilot sign-in](m365-copilot.md).

## A sign-in made in Namzu Desktop on Windows

Namzu Desktop on Windows and a terminal inside WSL are two Namzu homes on one
machine: `%USERPROFILE%\.namzu` and `/home/<you>/.namzu`. A Claude or Codex
sign-in Namzu itself made (`credentials.json`) used to stay in the home where it
was made, so the other side did not see it.

Inside WSL, the terminal now reads Desktop's `credentials.json` in place through
the mounted drive when its own home has no sign-in for that provider. Nothing is
copied. A subscription's refresh token rotates, so a copy would die the first
time either side refreshed; instead there is one record, and a refresh the
terminal makes is written back to that file under the same lock the Windows side
uses (`credentials.json.lock`, then an atomic rename). A rotation Desktop made
meanwhile is taken as it stands and never overwritten.

- **Own first.** A sign-in in the terminal's own home always wins, per provider.
  Two different accounts on the two sides are never mixed: the terminal uses its
  own and the sources line names it.
- **Where it comes from.** The provider list and `/model` say "Signed in with
  Namzu Desktop on Windows" for a shared sign-in. The Windows home is found the
  documented way (`cmd.exe /c echo %USERPROFILE%` under the drive mount root),
  never guessed from a user name. A failed lookup is remembered for a minute and
  means no shared sign-in.
- **Only the default home.** `NAMZU_HOME`, an explicit home, or a Windows
  `credentials.json` that is a link or not a regular file, or a `.namzu` folder that
  is a link or junction (or resolves outside the Windows home), turns it off for
  that lookup.
- **Permissions.** The mounted drive reports every file as mode 0777, so the
  owner-only proof used for the terminal's own file cannot be made there; the
  file is protected by the Windows profile's access list, which Desktop set.
- **Locked or unreadable.** An unreadable or corrupt file reads as no sign-in.
  A lock the Windows side holds refuses the refresh with a sentence naming
  Desktop; the current access token keeps working until it expires.
- **Signing out.** `namzu auth logout` in the terminal never removes Desktop's
  sign-in (that would sign Desktop out); it says so, including when the terminal's
  own sign-in was hiding Desktop's and Desktop's is now the one in use. Signing out in Desktop
  removes the file, and the terminal then sees none. Signing in on the terminal
  makes a separate sign-in of its own that is used from then on.
- **Turn it off.** `shareDesktopSignIn: false` in your own config file, or
  `NAMZU_SHARE_DESKTOP_SIGNIN=0` (the variable wins), keeps the terminal to its
  own sign-ins. Project files cannot set it.

Not covered: the reverse direction (Desktop reading the WSL home) and a Windows
`NAMZU_HOME` that differs from `%USERPROFILE%\.namzu`.

## Where sign-ins are stored

Every sign-in and key Namzu stores itself goes through one small interface, the credential vault
(`packages/cli/src/integrations/credentials/`). The vault holds entries of six kinds: the Claude and
Codex subscription sign-ins, the Microsoft 365 Copilot sign-in, a typed API key (by provider), the
Google key, and one tool server's sign-in (by address). A caller asks the vault to get, put,
remove, swap or list an entry and to say where it lives; it never opens a file for that itself, and a test
(`credentials/entry-points.test.ts`) fails when a caller reads one of the stores behind the vault directly.

This build keeps them in the plain owner-only file by default, can keep them in the operating system's own store when you choose it, and has one way to keep nothing:

| Choice | What it does |
|---|---|
| `auto` (the default) | Namzu picks. In this build that is the plain file. |
| `file` | The plain file, chosen on purpose. |
| `os` | The operating system's own store: Windows data protection through the Windows helper, the macOS Keychain, or the Linux Secret Service. It never falls back to a plain file: where there is no store to use (no helper, the command is missing, no Secret Service running, or another platform) `os` says so and keeps nothing. |
| `none` | Nothing is stored and nothing stored is read. |

Set it with the `NAMZU_CREDENTIAL_STORE` variable or the `credentialStore` setting (Desktop: **Settings,
Models, Where sign-ins are kept**). The variable wins over the setting. A value that is not one of the four
words is refused at start-up with a plain message. The setting is read before any project is trusted, so a
project file does not decide where your sign-ins go.

**The plain file.** Each entry is the same file as before, at the same path, under the same lock and
proved private the same way: `credentials.json` (the Claude and Codex sign-ins), `secrets/m365-credential.json`,
`api-keys.json`, `gemini-api-key.json` and `mcp-oauth/<hash>.json`, in the Namzu home. Older builds read the
same files. The file is plain text: it is not encrypted, and only your account can open it (mode `0600` in a
`0700` folder, or an access list that names only your account on Windows). Nothing here protects a sign-in
from other programs that run as you.

**The operating system store (`os`).** `auto` stays the plain file in this build; `os` is only for those who
choose it, and it is one choice with a different store on each system. It never falls back to a plain file: when
the store cannot be used, Namzu says so in plain words and keeps nothing, and a read finds nothing. To use a plain
file instead, set `NAMZU_CREDENTIAL_STORE=file` (or back to `auto`). Sign-ins already in the plain files are not
moved: reading them into the store and removing the files is a separate, later step, so with `os` set an existing
plain sign-in is not found until you sign in again.

*Windows.* Each entry is encrypted with Windows data protection
(DPAPI) for the current Windows account by the Windows helper (`namzu-native.exe`, built from
`crates/namzu-native`), and the encrypted blob is kept as one small file in the private `secrets` folder of the
Namzu home: `secrets/dpapi-<kind>.json`, and `secrets/dpapi-api-key-<hash>.json` or `dpapi-mcp-oauth-<hash>.json`
for an entry told apart by a name (the provider id or server address is readable in the file; the sign-in
or key never is). A blob opens only for the same Windows account on the same machine and only with the fixed
value Namzu adds (`namzu-credential-vault/1`), so a copy of the file is useless elsewhere. No prompt is ever
shown. The files are written like the plain ones (a work folder, the store lock, a temporary file moved into place by one
rename, a compare-and-swap for the rotating tokens). Because the protection is the encryption, a failed
access-list proof of the folder or the file is a logged warning and the write goes on; a plain file still refuses.
Older builds do not know these files: they find no sign-in and ask to sign in again.

*macOS and Linux.* Nothing is installed for it: on macOS Namzu runs the system `security` command, on Linux
`secret-tool` (libsecret, from the `libsecret-tools` package). A secret is never put on a command line,
where any program that lists processes could read it: `security` is driven through its command mode and
`secret-tool` reads from standard input.

All the entries are kept as one item in the store (service `namzu-credentials`, account `vault`). A
document too large for the store (about 1,200 bytes on the Keychain, 3,000 on the Secret Service, or any size the
store refuses) is encrypted into `secrets/os-vault.enc` in the Namzu home with AES-256-GCM (a fresh 12-byte IV for
each write, a 16-byte tag), written atomically; the item then holds only the key and a pointer, so the file is
useless without the store. Every write is read back from the store and compared, and a store that keeps something
else than what was written is reported, not trusted. The sentences name the cause: the command is not installed,
there is no Secret Service running (normal in WSL, over SSH and on servers), the store is locked, it did not allow
the access, it did not answer in time, or it would not take an item that large.

*Any other platform* has no store in this build: `os` says so, reads find nothing and nothing is written.

In every case `namzu auth status` ends with the sentence that says why the store could not be used, and a sign-in
that finishes while it is unavailable says it was not kept.

What `os` does not cover. MCP server sign-ins are not held by the store yet: with `os` chosen, saving one is
refused ("nothing was kept, no plain file was written") rather than written as a plain file; choose `file` to keep
it. Keys added with `/auth` are accounts in `accounts.json`; they stay in that plain file, and a key found there is
still read when `os` is set. Reads that cannot reach the store find nothing rather than falling back, so a locked
store looks like "signed out" until it is unlocked.

The helper is found through `NAMZU_NATIVE_HELPER` (the older name `NAMZU_WIN_HELPER` is read when it is blank),
which Namzu Desktop sets to the copy it installs at `<resources>\native\namzu-native.exe`. The npm package
does not carry the helper and does not download one for this. With no helper (the terminal on Windows without
Desktop, or `NAMZU_NATIVE_HELPER=off`), `os` says plainly "the Windows helper (namzu-native.exe) that protects
sign-ins is missing, so nothing was stored", reads find nothing, and no plain file is written; choose `file` to
keep a plain one. A helper from before this was added reports no `dpapi` capability and is called too old. The
adapter is `integrations/credentials/dpapi-helper.ts`; the wire lines are in
[the native helper](../sdk/native-helper.md#protect-and-unprotect). `auto` is still the plain file: making the
system store the default, and moving files already stored, is a later change.

What is proved where. On macOS and Linux every test runs against a fake store and a fake command runner, so CI
proves the vault contract, the overflow encryption (round-trip, key reuse, a tampered file, a read-back mismatch)
and how each store answer is classed. It cannot prove what the real `security` and `secret-tool` commands print:
the exact error text and exit codes that sort an answer into locked, denied, no bus or too large, the length
`security`'s command mode accepts, and whether a prompt appears are checked only on a real Mac and a real Linux
desktop session. Until that is done on both, treat an unexpected answer as "gave an answer Namzu does not know
(exit code N)".

**Storage off (`none`).** Reads find nothing, so a credential can only come from an environment variable
such as `ANTHROPIC_API_KEY`: a CI job or a shared machine leaves nothing behind. A sign-in that finishes says so in plain
words ("Signed in, but it was not stored because credential storage is turned off ...") and keeps nothing. A
refresh stores nothing, and signing out does not touch files an earlier run left on disk: they are neither
read nor deleted. This covers what the vault holds, listed above. It does not cover keys added with `/auth`
(those are accounts in `accounts.json`, and are not read when storage is off), nor sessions other programs
keep (Claude Code, Codex, Google's own sign-in tool, OpenCode): those are not Namzu's store, and Namzu still finds them.

**Saying where a sign-in lives.** `namzu auth status` prints a `stored in:` line under each sign-in or key Namzu
stores, such as `stored in: plain file, owner-only (/home/ada/.namzu/credentials.json)` or
`stored in: Windows credential protection (DPAPI), file C:\Users\ada\.namzu\secrets\dpapi-claude-sign-in.json`, and ends
with one note that this build keeps sign-ins in a plain file only your account can open (only when a row is a plain file).
With `os` the line reads `stored in: Windows credential protection (DPAPI), file <path>`, `stored in: macOS Keychain`
or `stored in: Secret Service`, and the note says the operating system's store was your choice. A sign-in read in place from Namzu
Desktop's file on Windows says so. An environment variable or another program's session has no line, since
Namzu does not store it. With storage off the status ends with a note that says so. In Desktop, Settings,
Models shows the same words as a **Stored in:** line under a connected row. An older engine does not send it,
and the row then has no line.

## Private local storage

Namzu-owned sign-ins live in `credentials.json` under the application home
(`~/.namzu`, or `NAMZU_HOME`). Generated CLI state partitions use the same
privacy check before session startup. See [project and session state](project-state.md)
for the directory layout.

A Microsoft 365 Copilot sign-in lives in the separate `secrets/m365-credential.json`, written the same way,
so an older Namzu that rewrites `credentials.json` cannot erase it.

No credential store proves the Namzu home private on Windows. Proving a folder private changes its
access list and Windows pushes that change through everything below it, which on a home with many
sessions can outlast the ten seconds each helper is given. So every store works in the small `secrets`
folder beside its file: the store lock and the temporary file are made there (the folder is proved
private before anything opens in it), the temporary file is proved private empty and again once
written, and the finished file is renamed to its old path (`credentials.json`, `api-keys.json`,
`gemini-api-key.json`, `identity.json`, `user.json` stay where an older Namzu reads them). A rename on one
volume keeps the file's own protected access list, and the file at its old path is proved private again
on the file itself. Before the rename, on Windows, the document being replaced is kept in the `secrets` folder
(a hard link to the old file, made only after the old file itself is proved private, or a private copy), and
it is removed once the write is final; a leftover is cleaned by the next writer, like a temporary file. If the
last proof does not answer (a helper times out, the list cannot be read, the account is not known), it is tried
again a bounded number of times; still unanswered, the new file is kept (it was proved private as a temporary
file and a rename keeps its list), the engine log records the reason `acl-unconfirmed`, and the next read proves
it again. Only a positive finding (another account granted, inheritance on, not a regular file) removes the new
file and puts the earlier document back; the sign-in or key then reports that the new one was not kept and that
the earlier ones are intact.
A read proves the file itself, never its folder, so a file an older Namzu wrote (which inherits the home's
list) is tightened in place the first time it is read. Because an older Namzu still locks
`<file>.lock` in the home, a write takes that old lock first and the new one in `secrets` second, so an
old and a new build never write the same file at once. The tool-server sign-ins (`mcp-oauth/`) are proved in
their own folder, and the settings save narrows its own small folder; neither proves the home. On POSIX
nothing else changes: the same `0600` files and a `0700` `secrets` folder.

A sign-in (a subscription sign-in or Microsoft 365 Copilot) that was obtained but could not be stored says which
kind of cause stopped it, in the terminal and in Desktop: Windows did not finish securing the folder in
time, Windows would not confirm it is private, another account can open it, a sign-in is already being
saved, or the file could not be written. The engine log keeps a fixed reason code beside it.

A Google API key pasted into the provider picker lives in the separate
`gemini-api-key.json` in that application home. It is created through the same
checked private write and atomic replacement as the subscription credential
store. An explicit `GEMINI_API_KEY` or `GOOGLE_API_KEY` environment variable
takes priority over it; the saved key takes priority over the installed Google
session. Internal discovery callers can skip Namzu-owned stores with
`skipStored`. Run `/logout gemini` in the TUI or `namzu auth logout gemini` in a
shell to remove it; `/logout <provider>` (for example `/logout deepseek`, or
`/logout anthropic-key` for an Anthropic API key, since `/logout anthropic`
removes the subscription) and `namzu auth logout <provider>` remove another
provider's key from `api-keys.json`. `/logout all` and `namzu auth logout all` remove
every saved key along with Namzu-owned subscriptions, including keys the Desktop's Settings > Models saved in the same file (remove single providers instead to keep them). Removing an `/auth` account leaves a key already kept for startup; use `/logout <provider>` for that. `/auth` accounts are not
touched by any of them. These commands remove the saved key for future
launches; an already-running Namzu session may continue using its in-memory
copy until it exits. Neither command changes environment variables or the
installed CLI's account session.

On POSIX systems, credentials must have no group or other access and generated
state directories are restricted to mode `0700`. On Windows, Namzu removes
inherited permissions, grants the current account access, and reads the
resulting protected discretionary ACL back from Windows. Before creating an
atomic credential file, Namzu also proves that its parent directory is private;
an account that opened a file under a broad inherited ACL could otherwise keep
that read handle after the file ACL was tightened.

A directory is proved private once per process and per directory. The proof costs three Windows
processes (`whoami`, `icacls`, `icacls /save`), and opening a Pal or a conversation meets the same
state folders several times, so a folder this process already proved is not proved again while
it keeps the same device, file id and creation time. A folder deleted and created again under the
same path has a different identity and is proved afresh. The account's security identifier is
also read once per process. Only a successful proof is remembered, never a refusal. The trade is
stated: an access-list edit made to that same folder while Namzu runs is noticed at the next start,
not at the next open. Credential files, and the directories that hold them, are proved at every read and write.
A credential file that does not exist is answered without a proof: looking its name up opens no
handle to any data, and provider discovery asks about several such files at every start. Discovery
also reads the saved API keys once for all providers instead of once per provider, so on Windows a
start with no saved keys runs no `icacls` at all for them.

Windows ACL mutation and verification pass extended absolute paths to `icacls`.
This permits private state under long project paths without changing its stored
directory names or weakening the read-back check. A native 291-character state
path reproduced ordinary-path failure and passed with the extended form.

Directory grants include inheritance for child files and directories. Otherwise,
a new partition below a protected parent can receive the creator's default ACL
instead, including an explicit Administrators grant. Securing a named private
directory removes that group grant and installs inheritable current-user access;
the group is not accepted as private. This also permits startup after the older
non-inheritable directory grant caused a failed launch. This is not a recursive
migration of old files: explicit permissions on existing descendants are not
removed by repairing their parent alone.

An existing grant to Windows LocalSystem is accepted alongside access for the
current account. Windows may serialize this account as `SY` or `S-1-5-18`;
`SY` denotes the operating system, as documented in Microsoft's
[SDDL SID reference](https://learn.microsoft.com/en-us/windows/win32/secauthz/sid-strings).
SYSTEM-only access does not establish access for the current user. Grants to
Everyone, Users, Authenticated Users, CREATOR OWNER, or another user or group remain refused.
The built-in Administrator account is written `LA` in SDDL (and the built-in Guest `LG`). When that
account is the one running namzu, which is the case for a runner or a single-user machine on a fresh
install, `LA` names the current account itself and is accepted as such; it is refused only when the
current account is another one. Before this, the Pal folders of such an account were refused as
"another account", and the Desktop sidebar showed "Couldn’t load your Pals".
Securing a credential file removes the built-in Administrators group the same way it does for a
directory: a new file in a folder with nothing to inherit receives the creating account's default
list, which names that group explicitly. That list can also carry the logon session or other
groups; after the grant namzu removes every explicit allow entry on the file other than your
account and SYSTEM, reads the list again, and refuses if any remains. As a last resort, if the
Administrators group is still present on a file after that removal (a policy put it back), it is
accepted only as a plain, non-inheriting entry with rights, on a protected list, and namzu prints one
line naming the path, once per path per run. Members of that group can take ownership of any file,
so refusing it protected nothing. The directory keeps refusing it. The file's owner is not
examined. The same plain entry is accepted for the domain and enterprise administrator groups
(`DA`, `EA`, or a `-512` or `-519` identifier) and for TrustedInstaller, which every company profile
already trusts.
The refusal message names the account in words, such as `Everyone (WD)`, and the remedy
refers to the file or folder. The folder that holds the installation identity is secured before the
identity file is created.
Unsupported or malformed ACL entries cause refusal.

The settings file `config.yaml` is not a credential file. On Windows Namzu narrows its small `secrets`
folder, writes the new file there and renames it into place, and proves it, but a folder that lists other accounts Namzu cannot
remove (a backup agent, a policy, a deny rule on changing permissions) no longer stops a setting
from saving: the setting is written and the narrowing is skipped. When the file holds a literal key
(a setting named like `apiKey`, `token`, `secret` or `password`, not a `${VAR}` reference) and the
narrowing failed, Namzu prints one line per path per run saying so and pointing at the credential
store. Keys belong in the credential store, whose strict proof above is unchanged.

A startup error naming `state/` or `cli/` and a Windows account is a
local state-permission failure. It can occur after a provider credential has
already been found. Earlier versions incorrectly rejected an explicit `SY`
grant as another user's access; signing in to Claude again does not repair
that local ACL interpretation.

The fixes must be installed before retrying startup. On native Windows, CLI
23.0.0's own `namzu update` can fail with `spawn EINVAL` because it tries to
launch npm's command shim directly. Install the update once from PowerShell
or Git Bash with `npm.cmd install --global @namzu/cli@latest`, using the same
Node installation and adding `--prefix "<existing-prefix>"` for a custom
global installation. Restart Namzu after installation; another provider login
is not needed to fix this updater failure.

## Signing in from a shell that cannot paste

`namzu auth login claude` in a terminal prints the address and waits for you to paste the code the browser shows. A shell whose standard input closes at once (a chat tool's shell prefix, a script) cannot take that paste, and the one-time verifier would die with the process. Namzu therefore keeps the waiting sign-in (verifier, state, redirect address, start time) in `login-pending/anthropic.json` under the Namzu home, a file readable only by your account in an owner-only folder. It is never printed or logged. The command prints the address and one line, and exits 0 meaning "waiting for the code":

```text
Finish with `namzu auth login claude --code <code>` within 10 minutes.
```

Open the address, sign in, then run `namzu auth login claude --code <value>`, where the value is the bare code, `code#state`, or the finished address. Namzu refuses a sign-in that is missing, older than 10 minutes, or whose state does not match, says so in a sentence, and stores nothing. After the exchange has been tried, whether it worked or not, the waiting file is deleted, so a second `--code` says no sign-in is waiting. Exit codes: 0 signed in or waiting, 1 the sign-in failed, 2 the command was used wrongly. A terminal that can paste keeps the interactive flow, and the Codex sign-in is unchanged.

## After a restart

A provider whose sign-in or key is stored is never reported as "not configured" because one read
of its file failed. A credential file that is locked or caught mid-rename (another process, a scan)
is read again up to three times, 15, 40 and 100 ms apart, before it counts as unreadable. The engine
behind Desktop keeps one discovery per connection; when a request names a provider that discovery
did not list (a model list, the message settings, a model choice, or the first message with a saved
model), it makes the discovery again, twice, 250 and 750 ms apart, before it answers. A provider
still missing is not looked for again for five seconds. Only a provider with no stored credential at
all is answered with "This provider is not configured. Set it up in Namzu first."; a stored
subscription sign-in that exists but cannot be read says that the sign-in could not be read right now,
with "Try again, or sign in again." The files `credentials.json` and `api-keys.json` are read this way.
