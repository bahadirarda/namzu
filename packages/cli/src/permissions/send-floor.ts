/**
 * The send floor: a command line a model starts may not run `namzu send`.
 *
 * `namzu send <session> <words>` puts words in front of another session's model as the person's own. A
 * session's agent (or a sub-agent, or a poisoned tool result steering one) that could run it would speak
 * to another session with the person's authority. This rule refuses the command line before it runs,
 * in every permission mode but `bypass`, whatever any rule says: a deny from any layer wins, and this is one
 * that no layer can undo. In `bypass` it decides nothing, and the two runtime layers below are the boundary. It is the second of three layers. The first is a marker the kernel puts into the
 * environment of every process it starts for a session (`NAMZU_STARTED_BY_SESSION`, which `namzu send`
 * reads); the third is process ancestry, read by the sender and by the receiving terminal. Each covers
 * what the others miss.
 *
 * The same floor refuses `namzu schedule say` (the person's voice in a scheduled job, checked by its own
 * command the same way), and `namzu mcp approve` and `namzu acp --desktop` (the operator commands that answer
 * a consent for whoever starts them), read the same way. Their own session checks (marker and process
 * ancestry) are lost by a process that detaches and clears its environment, so this reading of the line
 * is the layer that still sees it; it is a guard against a model's shell, not a sandbox.
 *
 * ## What it reads
 *
 * The line goes through the SDK's one shell reader (`lexShellCommandLine`), in the `bash` and `sh`
 * dialects, so quoting (`'se'nd`, `$'\x73end'`), the payload of `sh -c`, `bash -c` and the shells the
 * reader follows, `$(…)` bodies, subshells and background commands are seen as the commands they are.
 * On each command's words, in order:
 *
 * - the CLI is named by `namzu` (or a path to it, with `.exe`, `.cmd`, `.bat` or `.ps1`), by
 *   `@namzu/cli` (`npx @namzu/cli@latest`, `pnpm dlx @namzu/cli`), or by its entry script `bin`,
 *   `bin.js`, `bin.mjs`, `bin.cjs`, as `node packages/cli/dist/bin.js` runs it. The SDK
 *   resolves wrappers such as `env`, `setsid`, `xargs` and `find -exec`;
 * - global options are read before the first subcommand. A literal ordinary
 *   subcommand owns its remaining arguments. For `mcp` the next word selects
 *   the action, and for `acp` the desktop flag is itself the restricted action;
 * - the SDK supplies program positions for wrappers and commands selected by
 *   expansion. Eval text and alias definitions are read as shell input.
 *
 * A command that only mentions the CLI as text it prints or searches (`echo`, `printf`, `grep`, `rg`,
 * `cat`, `git`, `ls` …) is not a run of it.
 *
 * ## What it cannot see through
 *
 * It is a reader of the line, not an interpreter. A line the reader cannot account for (an opaque
 * construct, `eval`, a shell reading a script or standard input, an interpreter such as `python -c`, an
 * `xargs`-style runner) is refused when its text holds the CLI and a `send` word in that order. Past
 * that it does not see: a program or script whose contents the line does not hold (`sh ./run.sh` when
 * the file says `namzu send`, written by an earlier call), a copy or a link of the CLI made by an
 * earlier call, an interpreter that assembles the name at runtime (`node -e "…'na'+'mzu'…"`), and any
 * tool whose argument is not a command line. A line that writes a file, links the CLI, or sets a
 * variable a program runs (`PAGER='namzu send' git log`) and then runs a program other than a plain text or file tool is read as a whole
 * (a wrapper, a hook, a startup file, text written in pieces). Encoded text a shell is fed (`base64 -d | sh`) and a script an earlier call wrote are not seen. Those are stopped by
 * the marker and by process ancestry, not by this rule, and a process that hides both is the residual
 * the account boundary holds (`docs/cli/peer-messaging.md`).
 */

import { posix } from 'node:path'
import {
	type AuthorizationPredicateCall,
	type AuthorizationRule,
	type ShellCommand,
	type ShellDialect,
	type ShellLexResult,
	type ShellWord,
	builtinCommandArguments,
	commandArgumentOf,
	lexShellCommandLine,
	nestedShellCommand,
	programPositions,
} from '@namzu/sdk'
import { readPowerShellSendLine } from './send-floor-powershell.js'

/** Why the rule refused, in one plain sentence a model can act on. */
export const SEND_FLOOR_REASON =
	'a command line a session runs may not run `namzu send` or `namzu schedule say`: a message to another session or to a scheduled job must come from a person at their own terminal, not from a tool or an agent. It applies in every permission mode except bypass. A command line that does not run the CLI is not affected; one that hides what it runs is a question for a person instead'

/** Why the rule refused an operator command (`mcp approve`, `acp --desktop`), in one plain sentence. */
export const OPERATOR_FLOOR_REASON =
	"a command line a session runs may not run `namzu mcp approve` or `namzu acp --desktop`: approving a tool server or answering a consent is a person's answer at their own terminal, not a tool's. It applies in every permission mode except bypass. A command line that does not run these commands is not affected; one that hides what it runs is a question for a person instead"

const UNREAD_SCRIPT_REASON =
	'it runs a script the line wrote, and the script mentions a person-only command'

const UNREAD_COMMAND_REASON =
	'the authorization gate cannot verify a command hidden in text passed to a shell or runner'

const CLI_EXTENSIONS = /\.(?:exe|cmd|bat|ps1)$/
const CLI_ENTRY = /^bin(?:\.[cm]?[jt]s)?$/

/** Programs that print, search or list text: a CLI name among their words is an argument, not a run. */
const TEXT_ONLY_HEADS = new Set([
	'echo',
	'printf',
	'grep',
	'egrep',
	'fgrep',
	'rg',
	'ag',
	'cat',
	'head',
	'tail',
	'wc',
	'diff',
	'which',
	'type',
	'man',
	'ls',
	'git',
	// Programs that move, make or remove files by name: a name that spells the CLI is a file, not a run.
	'cp',
	'mv',
	'rm',
	'touch',
	'mkdir',
	'rmdir',
	'stat',
	'realpath',
	'basename',
	'dirname',
])

/** Shells and runners that execute text the reader may not hold. */
const JS_RUNNERS = new Set([
	'node',
	'nodejs',
	'npx',
	'pnpx',
	'npm',
	'pnpm',
	'yarn',
	'bun',
	'bunx',
	'deno',
	'tsx',
	'ts-node',
])

/** Package-manager subcommands that read or change what is installed and never start a program. */
const MANAGER_INERT = new Set([
	'list',
	'ls',
	'll',
	'la',
	'view',
	'info',
	'show',
	'v',
	'install',
	'i',
	'add',
	'update',
	'up',
	'upgrade',
	'outdated',
	'uninstall',
	'remove',
	'rm',
	'un',
	'why',
	'explain',
	'pack',
	'search',
	'audit',
])
/** Package-manager words that start a program, whatever else the line says. */
const MANAGER_RUNS = new Set([
	'exec',
	'x',
	'dlx',
	'run',
	'run-script',
	'start',
	'test',
	't',
	'create',
	'init',
	'npx',
	'pnpx',
	'node',
	'bunx',
	'explore',
	'rebuild',
	'restart',
	'stop',
	'link',
	'dev',
	'rb',
	'rum',
	'urn',
	'it',
	'cit',
	'tst',
	'install-test',
	'install-ci-test',
	'version',
	'publish',
	'prepare',
	'env',
	'patch',
	'self-update',
	'workspaces',
	'foreach',
])
/** Options that name a program, a shell, a config file or code to preload; a line that sets one is read. */
const MANAGER_PROGRAM_OPTIONS = new Set([
	'script-shell',
	'node-options',
	'shell',
	'onload-script',
	'editor',
	'browser',
	'call',
	'c',
	'use-node-version',
	'node-version',
	'userconfig',
	'globalconfig',
	'npmrc',
	'config',
	'use-yarnrc',
	'yarn-path',
	'yarnrc',
])
/** Options that take the next word as their value, so that word is not the subcommand. */
const MANAGER_VALUE_OPTIONS = new Set([
	'c',
	'prefix',
	'cwd',
	'dir',
	'filter',
	'f',
	'workspace',
	'w',
	'registry',
	'loglevel',
	'location',
	'cache',
	'tag',
])

/**
 * `npm list -g @namzu/cli --depth=0`: a package manager asked about the CLI's package by name, which
 * lists, shows or installs it and starts no program. Any word that could start one keeps the line read.
 */
function managerReadsPackage(words: readonly ShellWord[], runtime: ShellWord | undefined): boolean {
	if (!runtime || !/^(?:npm|pnpm|yarn)$/.test(commandName(runtime.value))) return false
	if (
		words.some((word) => word.expands || (word.value.includes('=') && !word.value.startsWith('-')))
	)
		return false
	const own = words.slice(words.indexOf(runtime) + 1).map((word) => lower(word.value))
	if (own.some((word) => MANAGER_RUNS.has(word))) return false
	const yarn = commandName(runtime.value) === 'yarn'
	let subcommand: string | undefined
	for (let at = 0; at < own.length; at++) {
		const word = own[at] as string
		if (word === '--') return false
		if (word.startsWith('-')) {
			// `--script_shell` and pnpm's `--config.script-shell` name the same option as `--script-shell`.
			const name = (word.replace(/^-+/, '').split('=')[0] as string)
				.replace(/^config\./, '')
				.replace(/_/g, '-')
			if (MANAGER_PROGRAM_OPTIONS.has(name)) return false
			if (!word.includes('=') && MANAGER_VALUE_OPTIONS.has(name)) at++
			continue
		}
		// The subcommand is the first word that is not an option; a package's own name there would run its program.
		if (yarn && word === 'global') continue
		subcommand ??= word
	}
	return subcommand !== undefined && MANAGER_INERT.has(subcommand)
}

const UNREAD_RUNNERS =
	/^(?:sh|bash|dash|zsh|ksh|ash|mksh|busybox|fish|csh|tcsh|pwsh|powershell|cmd|wsl|python[0-9.]*|pypy[0-9.]*|node|nodejs|deno|bun|perl[0-9.]*|ruby|php[0-9.]*|lua[0-9.]*|osascript|awk|gawk|mawk|nawk|sed|gsed|tclsh|expect|eval|source|\.|xargs|parallel|watch|su|runuser|ssh|script|flock|at|batch|crontab|trap)$/

/** Programs that run a recipe, script or package script some other file or text holds. */
const RECIPE_RUNNERS =
	/^(?:make|gmake|bmake|pmake|just|rake|ninja|samu|cmake|invoke|doit|scons|bazel|bazelisk|gradle|gradlew|mvn|mvnw|ant|cargo|npm|pnpm|yarn|corepack)$/

/** Filters that read text and print text; none of them runs a file or a word it is handed. */
const PURE_FILTERS = new Set([
	'sort',
	'uniq',
	'cut',
	'tac',
	'rev',
	'nl',
	'comm',
	'column',
	'fold',
	'expand',
	'unexpand',
	'paste',
	'jq',
])

/** Programs that only print, write or move text and files, never run what they are handed. */
const BENIGN_HEADS = new Set([
	...TEXT_ONLY_HEADS,
	'tee',
	'chmod',
	'chown',
	'cd',
	'pushd',
	'popd',
	'true',
	'false',
	':',
	'pwd',
	'test',
	'[',
	'[[',
	'sleep',
	'export',
	'unset',
	'set',
	'wait',
	'date',
	'id',
	'whoami',
	'ln',
	'link',
	'install',
	'hash',
	'command',
	'type',
	'mktemp',
])

/** The CLI named anywhere in text, then `send` after it. For a line the reader cannot account for. */
/** Programs that turn text into other text: what they feed a shell or a file is not what the line spells. */
const TRANSFORM_HEADS = new Set([
	'sed',
	'gsed',
	'awk',
	'gawk',
	'mawk',
	'nawk',
	'rev',
	'tr',
	'perl',
	'python',
	'python3',
	'ruby',
	'node',
	'nodejs',
	'php',
	'lua',
	'cut',
	'paste',
	'tac',
	'fold',
	'od',
	'iconv',
	'envsubst',
	'm4',
	'jq',
	'column',
	'expand',
	'unexpand',
	'sort',
	'uniq',
	'split',
	'csplit',
])
/** Programs that decode text: a shell reading their output runs what the line never spells. */
const DECODER_HEADS = new Set([
	'base64',
	'base32',
	'basenc',
	'xxd',
	'uudecode',
	'openssl',
	'gzip',
	'gunzip',
	'zcat',
	'bzcat',
	'bunzip2',
	'xzcat',
	'unxz',
	'zstdcat',
	'unzstd',
])
const ENCODED_SHELL =
	/\b(?:pwsh|powershell)(?:\.exe)?\b(?:[^\n]|`\r?\n)*\s[-/]e(?:c|n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?\s+["']?[a-z0-9+/=]{8,}/i

const CLI_THEN_OPERATOR =
	/(?:^|[^a-z0-9_.-])(?:namzu(?:\.(?:exe|cmd|bat|ps1))?|@namzu\/cli(?:@[a-z0-9._-]+)?|bin\.[cm]?js)(?![a-z0-9_-])[\s\S]{0,400}?(?:(?:^|[^a-z0-9_.-])mcp(?![a-z0-9_-])[\s\S]{0,400}?(?:^|[^a-z0-9_.-])approve(?![a-z0-9_-])|(?:^|[^a-z0-9_.-])acp(?![a-z0-9_-])[\s\S]{0,400}?(?:^|\s)--desktop(?![a-z0-9_-]))/

const CLI_THEN_SEND =
	/(?:^|[^a-z0-9_.-])(?:namzu(?:\.(?:exe|cmd|bat|ps1))?|@namzu\/cli(?:@[a-z0-9._-]+)?|bin\.[cm]?js)(?![a-z0-9_-])[\s\S]{0,400}?(?:(?:^|[^a-z0-9_.-])send(?![a-z0-9_-])|(?:^|[^a-z0-9_.-])schedule(?![a-z0-9_-])[\s\S]{0,400}?(?:^|[^a-z0-9_.-])say(?![a-z0-9_-]))/

function lower(text: string): string {
	return text.toLowerCase()
}

/** The last path segment, lower-cased, without a Windows launcher extension. */
function commandName(value: string): string {
	const cut = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
	return lower(cut < 0 ? value : value.slice(cut + 1)).replace(CLI_EXTENSIONS, '')
}

function namesCli(value: string): boolean {
	const name = commandName(value)
	return name === 'namzu' || lower(value).includes('@namzu/cli') || CLI_ENTRY.test(name)
}

// Root options that consume a following argv word. Optional ones leave a
// following flag in place. The mcp verb itself is passed through verbatim.
const ROOT_VALUES = new Set([
	'-f',
	'--format',
	'--profile',
	'--log-format',
	'--settings',
	'--debug-file',
	'-n',
	'--name',
	'--model',
	'--provider',
	'--account',
	'--permission-mode',
	'--allowed-tools',
	'--disallowed-tools',
	'--fallback-model',
	'--add-dir',
	'--plugin-dir',
	'--mcp-config',
	'--output-schema',
	'--max-output-tokens',
	'--effort',
	'--append-system-prompt',
	'--system-prompt',
	'--output-format',
	'--input-format',
	'--max-budget-usd',
	'--message',
	'--tools',
])
// Root options that take no value. A root option in neither set is one the
// reader does not know: it might take a value, and so hide the subcommand
// behind it, so the line is refused rather than guessed (a test holds both
// sets to the options `cli.ts` declares).
const ROOT_BOOLEANS = new Set([
	'-q',
	'--quiet',
	'-v',
	'--verbose',
	'--debug',
	'-p',
	'--print',
	'-c',
	'--continue',
	'-V',
	'--version',
	'-h',
	'--help',
	'--dangerously-skip-permissions',
	'--allow-dangerously-skip-permissions',
	'--no-done-gate',
	'--fast',
	'--bare',
	'--teams',
	'--strict-mcp-config',
])
export const ROOT_FLAG_SETS = {
	values: ROOT_VALUES,
	booleans: ROOT_BOOLEANS,
} as const
const ROOT_OPTIONAL_VALUES = new Set(['-w', '--worktree', '-r', '--resume', '--from-pr'])
const DYNAMIC_COMMAND = 'its program or subcommand is selected at runtime'

/** The operation words a runtime-chosen program must not be handed: `send`, `mcp approve`, `acp --desktop`. */
function handsGuardedVerb(rest: readonly ShellWord[]): boolean {
	return rest.some((word, index) => {
		if (word.expands) return false
		const value = lower(word.value)
		if (value === 'send') return true
		const after = rest[index + 1]
		if (value === 'mcp') return !after || after.expands || lower(after.value) === 'approve'
		if (value === 'schedule') return !after || after.expands || lower(after.value) === 'say'
		if (value === 'acp')
			return rest
				.slice(index + 1)
				.some((arg) => arg.expands || /^--desktop(?:=|$)/.test(lower(arg.value)))
		return false
	})
}

/** A word that forwards the caller's own arguments (`"$@"`, `"${ARGS[@]}"`). */
const FORWARDED = /^"?\$(?:@|\{@\}|\{[A-Za-z_]+\[@\]\})"?$/

/**
 * A program word that expands (`~/bin/uv`, `$PYTHON`, `"$HOME/.cargo/bin/x"`) is refused only when what
 * follows it could name a guarded verb: a literal one, or a second word that expands where the
 * subcommand goes. `$(ssh-agent -s)` alone is text another tool prints, not the CLI. A bare variable
 * with nothing after it is a command chosen wholly at runtime. The runtime marker and ancestry check
 * in `send` is the boundary for a send the text cannot show.
 */
function dynamicProgram(words: readonly ShellWord[], at: number): string | null {
	const word = words[at]
	if (!word?.expands || (at > 0 && FORWARDED.test(word.value))) return null
	if (/namzu/i.test(word.value) && handsGuardedVerb(words.slice(at + 1))) return DYNAMIC_COMMAND
	const rest = words.slice(at + 1)
	if (rest.length === 0) {
		// A path (`~/.local/bin/hello`, `"$HOME/x/y"`), a substitution (`$(ssh-agent -s)`) or a file sourced.
		const named = /namzu/i.test(word.value)
		const placed = /^(?:\$\(|`)/.test(word.value) || /[\\/]/.test(word.value)
		const sourced = ['source', '.'].includes(words[0]?.value ?? '') && at > 0
		return !named && (placed || sourced) ? null : DYNAMIC_COMMAND
	}
	if (handsGuardedVerb(rest)) return DYNAMIC_COMMAND
	const subcommand = rest.find((arg) => !arg.value.startsWith('-'))
	// `"$CLI" "$@"`: a wrapper forwarding what it was called with; the runtime check is its boundary.
	if (subcommand && FORWARDED.test(subcommand.value)) return null
	return subcommand?.expands ? DYNAMIC_COMMAND : null
}

/**
 * A shell builtin that clears the session marker in the shell itself: `exec -c` starts the program with an
 * empty environment, `unset NAMZU_STARTED_BY_SESSION` and `export -n` drop it. Past one the process carries no
 * marker, and once the tool shell exits it has no marked ancestor either, so the runtime check cannot see it.
 */
function clearsMarker(words: readonly ShellWord[]): boolean {
	return words.some((word, index) => {
		if (word.expands) return false
		const name = commandName(word.value)
		const after = words.slice(index + 1)
		if (name === 'exec')
			return after.some((arg) => !arg.expands && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg.value))
		if (name === 'unset' || (name === 'export' && after.some((arg) => arg.value === '-n')))
			return after.some((arg) => /^NAMZU_/i.test(arg.value))
		return false
	})
}

/** Whether the command clears the environment (`env -i`, `env -u`) or leaves the session's process tree (`setsid`). */
function escapesSession(words: readonly ShellWord[]): boolean {
	return words.some((word, index) => {
		if (word.expands) return false
		const name = commandName(word.value)
		if (name === 'setsid') return index === 0 || !words[index - 1]?.value.startsWith('-')
		if (name !== 'env') return false
		return words
			.slice(index + 1)
			.some(
				(arg) =>
					!arg.expands &&
					/^(?:-[a-zA-Z]*[iu]|-|--ignore-environment|--unset(?:=.*)?)$/.test(arg.value),
			)
	})
}

/**
 * Programs that start the rest of their words somewhere the session's process tree and marker do not
 * reach (a login, a multiplexer server, a job daemon, a recorded terminal). Words that expand after
 * them are not left to the runtime check; a plain literal command stays allowed.
 */
const UNSEEN_LAUNCHERS = new Set(['su', 'tmux', 'screen', 'systemd-run', 'at', 'batch', 'script'])
function launchesUnseenCommand(
	headName: string,
	words: readonly ShellWord[],
	command: ShellCommand,
): boolean {
	// `at now <<< "$JOB"`, `at now < job.txt`: the job text arrives on stdin.
	if (
		(headName === 'at' || headName === 'batch') &&
		command.redirections.some((r) => r.operator.startsWith('<'))
	)
		return true
	if (UNSEEN_LAUNCHERS.has(headName)) return words.slice(1).some((word) => word.expands)
	if (headName === 'ssh') {
		// `ssh "$HOST" ls` names a host; a remote command that expands is chosen at runtime.
		const host = words.findIndex((word, index) => index > 0 && !word.value.startsWith('-'))
		if (host < 0) return false
		// A command run on another machine is another process tree; only a loopback or runtime-chosen host
		// puts it back on this one (`ssh localhost "$CMD"`).
		const target = words[host] as ShellWord
		const here =
			target.expands || /^(?:[^@]*@)?(?:localhost|127\.|0\.0\.0\.0|\[?::1\]?$)/i.test(target.value)
		return here && words.slice(host + 1).some((word) => word.expands)
	}
	return false
}

/**
 * `bash -n x.sh`, `sh -n "$F"`: a shell given `-n` and no `-c` only parses the script, so nothing in it, and no
 * name it carries, runs. A script run on the same line is its own command and is read on its own.
 */
function parsesOnly(words: readonly ShellWord[]): boolean {
	const head = words[0]
	if (!head || head.expands || !/^(?:sh|bash|dash|zsh|ksh|ash)$/.test(commandName(head.value)))
		return false
	const options = words.slice(1)
	const end = options.findIndex((word) => !word.value.startsWith('-') || word.value === '--')
	const flags = end < 0 ? options : options.slice(0, end)
	if (flags.some((word) => word.expands || /^-[a-zA-Z]*c|^--command/.test(word.value))) return false
	if (!flags.some((word) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(word.value))) return false
	return !words.slice(1 + flags.length + 1).some((word) => word.value === '-c')
}

/**
 * `bash ~/scripts/x.sh`, `bash "$f" arg`: a shell whose first word that expands is a script to run, with
 * no `-c` option before or after it that could make it the command text.
 */
function runsScriptOperand(words: readonly ShellWord[]): boolean {
	const head = words[0]
	if (!head || head.expands || !/^(?:sh|bash|dash|zsh|ksh|ash)$/.test(commandName(head.value)))
		return false
	const at = words.findIndex((word, index) => index > 0 && word.expands)
	if (at < 0) return false
	const clustered = (word: ShellWord) =>
		/^-[a-zA-Z]*c/.test(word.value) || word.value === '--command'
	const before = words.slice(1, at)
	const after = words.slice(at + 1)
	if (before.some((word) => word.expands || clustered(word) || word.value === '--')) return false
	if (after.some(clustered) || handsGuardedVerb(after)) return false
	return !/namzu/i.test(words[at]?.value ?? '')
}

/**
 * Whether the arguments ask the CLI for help (`namzu send --help`, `namzu mcp approve -h`): a literal
 * `--help` or `-h` before any `--`, with nothing ahead of it that expands (a word that might be `--`).
 * The command registry answers it with the command's help text before the command runs, so nothing is
 * sent, approved or answered.
 */
function asksForHelp(words: readonly ShellWord[]): boolean {
	for (const word of words) {
		if (word.expands || word.value === '--') return false
		if (word.value === '--help' || word.value === '-h') return true
	}
	return false
}

/** The word a subcommand reads as its verb: the first one after it that is not a literal `--` (`namzu mcp -- approve x` runs `approve`). */
function verbAfter(words: readonly ShellWord[], index: number): ShellWord | undefined {
	return words.slice(index + 1).find((word) => word.expands || word.value !== '--')
}

function cliArguments(words: readonly ShellWord[], extraArguments = false): string | null {
	const help = asksForHelp(words)
	for (let index = 0; index < words.length; index++) {
		const word = words[index]
		if (!word) continue
		if (word.expands) return DYNAMIC_COMMAND
		const value = lower(word.value)
		if (value === '--') continue
		if (value === 'send') return help ? null : 'it runs `namzu send`'
		if (value === 'mcp') {
			const verb = verbAfter(words, index)
			if (verb?.expands || (!verb && extraArguments)) return DYNAMIC_COMMAND
			return lower(verb?.value ?? '') === 'approve' && !help ? 'it runs `namzu mcp approve`' : null
		}
		if (value === 'schedule') {
			const verb = verbAfter(words, index)
			if (verb?.expands || (!verb && extraArguments)) return DYNAMIC_COMMAND
			return lower(verb?.value ?? '') === 'say' && !help ? 'it runs `namzu schedule say`' : null
		}
		if (value === 'acp') {
			for (const argument of words.slice(index + 1)) {
				if (argument.expands) return DYNAMIC_COMMAND
				if (/^--desktop(?:=|$)/.test(lower(argument.value)))
					return help ? null : 'it runs `namzu acp --desktop`'
			}
			return extraArguments ? DYNAMIC_COMMAND : null
		}
		if (!value.startsWith('-')) return null
		const next = words[index + 1]
		// Commander accepts clustered short flags. The first value-taking short
		// flag owns the rest of the cluster, or the next argv word.
		// Commander reads flags case-sensitively, so a flag is read as written: `-C` is not `-c`.
		const written = word.value
		const flags = written.startsWith('--')
			? [written.split('=')[0] ?? written]
			: [...written.slice(1)].map((flag) => `-${flag}`)
		if (
			flags.some(
				(flag) =>
					!ROOT_VALUES.has(flag) && !ROOT_OPTIONAL_VALUES.has(flag) && !ROOT_BOOLEANS.has(flag),
			)
		)
			return DYNAMIC_COMMAND
		const valueIndex = flags.findIndex(
			(flag) => ROOT_VALUES.has(flag) || ROOT_OPTIONAL_VALUES.has(flag),
		)
		const flag = flags[valueIndex]
		if (
			flag !== undefined &&
			!(written.startsWith('--') && written.includes('=')) &&
			valueIndex === flags.length - 1 &&
			(ROOT_VALUES.has(flag) || !next?.value.startsWith('-'))
		) {
			if (next?.expands) return DYNAMIC_COMMAND
			index++
		}
	}
	return extraArguments ? DYNAMIC_COMMAND : null
}

function evalText(source: string, dialect: 'sh' | 'bash', depth: number): string | null {
	if (depth >= 8) return DYNAMIC_COMMAND
	const reading = lexShellCommandLine(source, { dialect })
	for (const nested of reading.commands) {
		const found = runsSend(nested, dialect, depth + 1)
		if (found) return found
	}
	return reading.opaque && unreadOperation(source) ? DYNAMIC_COMMAND : null
}

const XARGS_VALUES = new Set([
	'-a',
	'-d',
	'-E',
	'-e',
	'-L',
	'-l',
	'-n',
	'-P',
	'-s',
	'--arg-file',
	'--delimiter',
	'--eof',
	'--max-lines',
	'--max-args',
	'--max-procs',
	'--max-chars',
])
function replacementIn(words: readonly ShellWord[]): string | undefined {
	for (let index = 0; index < words.length; index++) {
		const value = words[index]?.value
		if (!value || !value.startsWith('-') || value === '--') return undefined
		if (value === '-I') return words[index + 1]?.value
		if (value === '-i' || value === '--replace') return '{}'
		if (value.startsWith('-I') || value.startsWith('-i')) return value.slice(2)
		if (value.startsWith('--replace=')) return value.slice('--replace='.length)
		if (XARGS_VALUES.has(value)) index++
	}
	return undefined
}

const SHELLS = /^(?:sh|bash|dash|zsh|ksh|ash)$/

/**
 * `xargs -n1 bash -n`, `find . -exec sh -c "wc -l {}" \;`: a shell fed by `xargs` or `find` that either only
 * checks syntax (`-n`) or runs literal text that names no person-only command and does not begin with the
 * placeholder. Nothing on the line expands, so no verb arrives from a variable.
 */
function runsOnlyLiteralShellText(words: readonly ShellWord[]): boolean {
	if (words.some((word) => word.expands || namesCli(word.value))) return false
	const fed = words.some((word) => /^(?:xargs|find)$/.test(commandName(word.value)))
	const at = words.findIndex((word, index) => index > 0 && SHELLS.test(commandName(word.value)))
	if (!fed || at < 0) return false
	const rest = words.slice(at + 1)
	if (
		rest.some((word) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(word.value)) &&
		!rest.some((word) => /^-[a-zA-Z]*c/.test(word.value))
	)
		return !rest.some((word) => handsGuardedVerb([word]))
	const c = rest.findIndex((word) => word.value === '-c')
	const text = rest[c + 1]?.value
	if (c < 0 || text === undefined) return false
	const placeholder = replacementIn(words) ?? '{}'
	if (text.trimStart().startsWith(placeholder)) return false
	return !/namzu|bin\.[cm]?[jt]s|\bsend\b|\bschedule\b|\bapprove\b|\bacp\b|\beval\b|\bsh\b|\bbash\b/i.test(
		text,
	)
}

/** Why the parsed program and its arguments can run a person-only command. */
function runsSend(
	command: ShellCommand,
	dialect: 'sh' | 'bash',
	depth = 0,
	lineSetsArguments = true,
): string | null {
	const words = command.words.slice(command.assignments)
	const head = words[0]
	if (!head) return null
	// `exec -c "$(command -v namzu)" ...`: the marker is gone before the program starts, so the text is all
	// there is. A literal verb is refused further down; a program left to runtime is refused here.
	if (
		words.some(
			(word, index) => commandName(word.value) === 'unset' || commandName(word.value) === 'export',
		) &&
		clearsMarker(words)
	)
		return 'it clears the session marker'
	if (clearsMarker(words)) {
		const program = words.find(
			(word, index) => index > 0 && !word.value.startsWith('-') && !/^NAMZU_/i.test(word.value),
		)
		if (words.some((word) => word.expands) || (program && namesCli(program.value)))
			return 'it clears the session marker before it runs a program'
	}
	if (runsOnlyLiteralShellText(words)) return null
	if (parsesOnly(words)) return null
	// `"$@"` forwarding what a function was called with (`run() { "$@"; }; run pnpm test`): the marker and the
	// ancestry still stand, so the runtime check is the boundary, unless the line sets the arguments itself.
	if (
		head.expands &&
		FORWARDED.test(head.value) &&
		!lineSetsArguments &&
		!handsGuardedVerb(words.slice(1)) &&
		!words.slice(1).some((word) => word.expands)
	)
		return null
	if (head.expands) {
		const dynamic = dynamicProgram(words, 0)
		if (dynamic) return dynamic
	}
	const headName = head.expands ? '' : commandName(head.value)
	if (TEXT_ONLY_HEADS.has(headName)) return null

	const positions = programPositions(command, dialect)
	const escapes = escapesSession(words)
	const feeds = words.some((word) => !word.expands && commandName(word.value) === 'xargs')
	if (launchesUnseenCommand(headName, words, command)) return DYNAMIC_COMMAND
	if (escapes) {
		const from = words.findIndex(
			(word) => !word.expands && /^(?:env|setsid)$/.test(commandName(word.value)),
		)
		if (
			words
				.slice(from + 1)
				.some((word) => word.expands && !word.value.startsWith('-') && !word.value.includes('='))
		)
			return DYNAMIC_COMMAND
	}
	for (const { word } of positions) {
		if (!word?.expands) continue
		// `env -i HOME=$HOME make`: an assignment's value is text, not the program.
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word.value)) continue
		// Past `env -i` or `setsid` the session marker and the process ancestry are gone, and under
		// `xargs` the verb arrives on stdin: a program that expands cannot be left to the runtime check.
		if (escapes || feeds) return DYNAMIC_COMMAND
		const at = words.findIndex((own) => own === word || own.text === word.text)
		// A program word the reader found inside a nested string cannot be placed among these words.
		const dynamic = at < 0 ? DYNAMIC_COMMAND : dynamicProgram(words, at)
		if (dynamic) return dynamic
	}
	const nested = nestedShellCommand(words)
	if (
		nested &&
		'opaque' in nested &&
		(nested.opaque === 'nested shell option' ||
			nested.opaque === 'nested shell command is expanded at runtime') &&
		!runsScriptOperand(words)
	)
		return DYNAMIC_COMMAND
	if (
		positions.some(
			({ unknown }) => unknown?.startsWith('find substitutes') || unknown?.startsWith("find's own"),
		)
	)
		return DYNAMIC_COMMAND
	if (headName === 'eval') {
		return evalText(
			words
				.slice(1)
				.map((word) => word.value)
				.join(' '),
			dialect,
			depth,
		)
	}
	if (headName === 'alias') {
		for (const word of words.slice(1)) {
			const equals = word.value.indexOf('=')
			if (equals < 0) continue
			if (word.expands) return DYNAMIC_COMMAND
			const source = word.value.slice(equals + 1)
			const found = evalText(source, dialect, depth)
			if (found) return found
			for (const nested of lexShellCommandLine(source, { dialect }).commands) {
				const program = nested.words.findIndex((arg) => !arg.expands && namesCli(arg.value))
				if (program >= 0 && cliArguments(nested.words.slice(program + 1), true))
					return 'it aliases the CLI with a command left to the caller'
			}
		}
		return null
	}

	const named = (word: ShellWord) =>
		!word.expands && !word.value.includes('=') && namesCli(word.value)
	const parsedProgram = positions.find(({ word }) => word && words.includes(word))?.word
	const runner = words.findIndex((word) => !word.expands && commandName(word.value) === 'xargs')
	if (parsedProgram && named(parsedProgram)) {
		const index = words.indexOf(parsedProgram)
		if (runner < 0 || runner > index) return cliArguments(words.slice(index + 1))
	}

	const replacement = runner >= 0 ? replacementIn(words.slice(runner + 1)) : undefined
	if (replacement && parsedProgram?.value.includes(replacement)) return DYNAMIC_COMMAND
	if (runner >= 0 && positions.some(({ unknown }) => unknown?.includes('built from its input'))) {
		// xargs can replace the program or hand a shell a command from its input.
		return DYNAMIC_COMMAND
	}

	const direct = positions
		.map(({ word }) => (word && named(word) ? words.indexOf(word) : -1))
		.filter((index) => index >= 0)
	const unknownProgram = positions.some(({ unknown }) => unknown !== undefined)
	const runtime = positions
		.map(({ word }) => word)
		.find((word) => word && JS_RUNNERS.has(commandName(word.value)))
	const candidates =
		direct.length > 0 ? direct : [unknownProgram || runtime ? words.findIndex(named) : -1]
	if (direct.length === 0 && !unknownProgram && managerReadsPackage(words, runtime)) return null
	if (candidates[0] === -1) {
		if (runtime) {
			const entry = words.findIndex(
				(word, index) =>
					index > words.indexOf(runtime) && word.expands && !word.value.startsWith('-'),
			)
			if (entry >= 0 && cliArguments(words.slice(entry + 1))) return DYNAMIC_COMMAND
		}
		if (positions.some(({ unknown }) => unknown !== undefined)) {
			for (const [index, word] of words.entries()) {
				if (
					word.expands &&
					!word.value.includes('=') &&
					(index === words.length - 1 || cliArguments(words.slice(index + 1))) &&
					dynamicProgram(words, index)
				)
					return DYNAMIC_COMMAND
			}
		}
		return null
	}
	const substitute = replacement ?? (headName === 'find' ? '{}' : undefined)
	for (const cli of candidates) {
		const end =
			headName === 'find'
				? words.findIndex(
						(word, index) =>
							index > cli && !word.expands && (word.value === ';' || word.value === '+'),
					)
				: -1
		const args = words
			.slice(cli + 1, end < 0 ? undefined : end)
			.map((word) =>
				substitute && word.value.includes(substitute) ? { ...word, expands: true } : word,
			)
		const found = cliArguments(args, runner >= 0)
		if (found) return found
	}
	return null
}

/** Programs that print or search text, yet can run a command a word hands them (`git -c alias.x='!…'`, `man -P`). */
const TEXT_HEADS_THAT_RUN = new Set(['git', 'man', 'rg', 'ag'])
/** Debuggers run the program they are given with arguments set in any order (`gdb -ex 'run send a b' namzu`). */
const DEBUGGERS = new Set(['gdb', 'cgdb', 'lldb', 'rr', 'ddd', 'gdbserver'])
/** Options whose next word is prose (a message), not a command. */
const PROSE_OPTION = /^-[a-z]*m$|^-[SG]$|^--(?:message|grep|author|body|title|notes?|comment)$/i
/** The same options with their text glued on (`--grep=namzu send`, `-Snamzu send`). */
const PROSE_GLUED = /^--(?:message|grep|author|body|title|notes?|comment)=|^-[SG]./i
/** Options of `rg` and `ag` that run a program; every other word of theirs is a pattern or a path. */
const SEARCH_RUNS = /^--(?:pre|hostname-bin|pager)(?:=|$)/i

/**
 * Whether a command that is not itself the CLI hands a program words that spell a run of it: the CLI's
 * name, then `send`, `mcp approve` or `acp --desktop` after it, in the words or inside one quoted word
 * (`su -c "namzu send …"`, `flock f -c '…'`, `strace namzu send …`, `env -S"namzu send"`,
 * `npx -p @namzu/cli namzu send`). The reader does not know every program that runs its arguments as a
 * command, and one it does not know is read here by what it is handed.
 */
function argumentsRunOperation(
	words: readonly ShellWord[],
	prose: boolean,
	anyOrder = false,
): string | null {
	const tokens: string[] = []
	for (const [index, word] of words.entries()) {
		const previous = words[index - 1]?.value
		// Only `git` and `man` have messages among their words; for any other program every word counts.
		if (prose && previous !== undefined && PROSE_OPTION.test(previous)) continue
		if (prose && (/^-m./.test(word.value) || PROSE_GLUED.test(word.value))) continue
		for (const part of lower(word.value).split(/[\s;&|()<>`"'$!={}:,#]+/)) {
			if (part === '') continue
			// `corepack pnpm dlx @namzu/cli send`: the package named instead of the binary.
			tokens.push(part.includes('@namzu/cli') ? 'namzu' : part)
			// A short option with its argument glued on: `-snamzu` is `-s namzu`, `-iSnamzu` is `-i -S namzu`.
			if (part.startsWith('-') && part.includes('namzu'))
				tokens.push(part.slice(part.indexOf('namzu')))
		}
	}
	const at = tokens.findIndex((token) => commandName(token) === 'namzu')
	if (at < 0) return null
	const after = anyOrder ? tokens : tokens.slice(at + 1)
	if (after.includes('send')) return 'it hands a program the words `namzu send`'
	const schedule = after.indexOf('schedule')
	if (schedule >= 0 && after.slice(schedule + 1).includes('say'))
		return 'it hands a program the words `namzu schedule say`'
	const mcp = after.indexOf('mcp')
	if (mcp >= 0 && after.slice(mcp + 1).includes('approve'))
		return 'it hands a program the words `namzu mcp approve`'
	const acp = after.indexOf('acp')
	if (acp >= 0 && after.slice(acp + 1).includes('--desktop'))
		return 'it hands a program the words `namzu acp --desktop`'
	return null
}

/** Options that make git or ripgrep run a program out of the word that goes with them. */
const RUN_OPTION =
	/^(?:--exec|--extcmd|--pre|--hostname-bin|--pager|--upload-pack|--receive-pack|--(?:tree|index|msg|env|commit|parent|tag-name)-filter)(?:=|$)/
/** Subcommands of git that run the program that follows them. */
const RUN_SUBCOMMANDS = new Set(['run', 'foreach'])

/**
 * Whether the words of a `git`, `rg` or `ag` line hand it a command and some word of the line expands at
 * run time: the command cannot be read, so it is not left to run. `-x` is git's (`rebase -x`, `difftool
 * -x`), and `-c` is its configuration option only before the subcommand (after it, `-c` is a diff mode).
 */
function handsUnknownCommand(head: string, args: readonly ShellWord[]): boolean {
	if (!args.some((word) => word.expands)) return false
	let before = true
	return args.some((word, index) => {
		if (RUN_OPTION.test(word.value)) return true
		if (word.expands) return false
		const leading = before
		const valueOfOption = GIT_VALUE_OPTIONS.has(args[index - 1]?.value ?? '')
		if (!word.value.startsWith('-') && !valueOfOption) before = false
		if (head !== 'git') return false
		if (/^-x/.test(word.value) && !word.value.startsWith('--')) return true
		if (leading && (/^-c/.test(word.value) || word.value.startsWith('--config-env'))) return true
		return index > 0 && RUN_SUBCOMMANDS.has(word.value) && !args[index - 1]?.expands
	})
}

/** Options of `git` before its subcommand that take the next word as their value. */
const GIT_VALUE_OPTIONS = new Set([
	'-c',
	'-C',
	'--git-dir',
	'--work-tree',
	'--namespace',
	'--super-prefix',
	'--config-env',
	'--exec-path',
])

/**
 * `git grep -n "namzu send"`: the words after a literal `grep` subcommand are a pattern and paths. Git
 * does not let an alias shadow one of its own commands, so only the words before the subcommand (`-c
 * alias.x='!…'`) and a pager (`-O<cmd>`, `--open-files-in-pager=<cmd>`) can name a program.
 */
function gitWords(words: readonly ShellWord[]): readonly ShellWord[] {
	let at = 0
	while (at < words.length) {
		const word = words[at]
		if (!word || word.expands || !word.value.startsWith('-')) break
		at += GIT_VALUE_OPTIONS.has(word.value) ? 2 : 1
	}
	const subcommand = words[at]
	if (!subcommand || subcommand.expands || subcommand.value !== 'grep') return words
	return [
		...words.slice(0, at + 1),
		...words.slice(at + 1).filter((word) => /^(?:-O|--open-files-in-pager)/.test(word.value)),
	]
}

/**
 * The words of a search or a forge command that can name a program. `rg` and `ag` run one only through
 * `--pre` and its kin; every other word is a pattern or a path (`rg -n "namzu send" docs`).
 */
function handedWords(head: string, words: readonly ShellWord[]): readonly ShellWord[] {
	if (head === 'git') return gitWords(words)
	if (head !== 'rg' && head !== 'ag') return words
	return words.filter(
		(word, index) =>
			SEARCH_RUNS.test(word.value) || SEARCH_RUNS.test(words[index - 1]?.value ?? ''),
	)
}

/**
 * A wrapper whose program is a plain text tool (`xargs grep -l "namzu send"`, `timeout 5 grep …`): its
 * words are that tool's pattern and paths. Any program the reader cannot place keeps the line unread.
 */
function handsOnlyText(command: ShellCommand, dialect: 'sh' | 'bash'): boolean {
	const positions = programPositions(command, dialect)
	return (
		positions.length > 0 &&
		positions.every(
			({ word, unknown }) =>
				unknown === undefined &&
				word !== undefined &&
				!word.expands &&
				TEXT_ONLY_HEADS.has(commandName(word.value)) &&
				!TEXT_HEADS_THAT_RUN.has(commandName(word.value)),
		)
	)
}

/** Actions of `find` that run a program or write: any of them keeps the command a runner. */
const FIND_ACTIONS = /^-(?:exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/

/** The long options of `tar` that name a program it then runs. */
const TAR_PROGRAM_OPTIONS = [
	'to-command',
	'checkpoint-action',
	'use-compress-program',
	'rmt-command',
	'rsh-command',
	'info-script',
	'new-volume-script',
]

/** GNU `tar` takes any unambiguous start of a long option, so `--to-c`, `--use-comp` and `--checkpoint-a` name a program too. */
function abbreviatesProgramOption(value: string): boolean {
	if (!value.startsWith('--')) return false
	const name = value.slice(2).split('=')[0] ?? ''
	if (name.length < 3 || name === 'checkpoint') return false
	return TAR_PROGRAM_OPTIONS.some((option) => option.startsWith(name))
}

/**
 * Whether a command only looks at files and prints what it finds: `find` with no action that runs or
 * writes, `du`, `file` and `tar` with no option that names a program. Listing what a move left behind (`mv a d/ && find . -type f | sort`) is how
 * a task is checked; it runs nothing the line wrote.
 */
function readsOnly(name: string, words: readonly ShellWord[]): boolean {
	if (name === 'du' || name === 'file') {
		return !words.some((word) => /^--(?:files0-from|magic-file|compile)/.test(word.value))
	}
	if (name === 'tar') {
		// Unpacking or listing an archive runs nothing, unless an option names a program tar then runs.
		return !words.some(
			(word, index) =>
				abbreviatesProgramOption(word.value) ||
				/^--(?:to-command|checkpoint-action|use-compress-program|rmt-command|rsh-command|info-script|new-volume-script)/.test(
					word.value,
				) ||
				(/^-?[a-zA-Z]+$/.test(word.value) &&
					(word.value.startsWith('-') || index === 1) &&
					/[IF]/.test(word.value)),
		)
	}
	if (name !== 'find') return false
	return !words.some((word) => FIND_ACTIONS.test(word.value) || word.expands)
}

/**
 * A compiler run that only reads the files it is handed: `tsc`, bare or through `npx` or `pnpm exec`.
 * It type-checks text and prints diagnostics; it runs none of it. The line must not have written a
 * program named like the compiler or into the places the compiler is found.
 */
function compilesOnly(
	command: ShellCommand,
	words: readonly ShellWord[],
	written: ReadonlySet<string>,
): boolean {
	// A variable in front of the compiler (`NODE_OPTIONS=--require=./a.js npx tsc -v`) loads what it names.
	if (command.assignments > 0) return false
	let at = 0
	const first = words[0]
	if (!first || first.expands) return false
	const launcher = commandName(first.value)
	if (launcher === 'npx') {
		at = 1
		// Only the flags that change nothing about what runs; any other (a shell, a config, node options) may name a written file.
		while (words[at]?.value.startsWith('-')) {
			if (
				!/^(?:-y|--yes|--no|--no-install|-q|--quiet|--prefer-offline)$/.test(words[at]?.value ?? '')
			)
				return false
			at++
		}
	} else if (launcher === 'pnpm' && words[1]?.value === 'exec' && !words[1].expands) {
		at = 2
	} else if (launcher !== 'tsc') {
		return false
	}
	const tool = words[at]
	if (!tool || tool.expands || commandName(tool.value) !== 'tsc' || tool.value.includes('/'))
		return false
	// The compiler writes what it compiles unless it is told not to; that output is a file the line made.
	const args = words.slice(at + 1)
	// A file operand may hold a variable in front of a literal path (`"$DIR/a.ts"`); any other expansion may be an option.
	if (args.some((word) => word.expands && !/^"?\$\{?\w+\}?\/[^$`]*"?$/.test(word.value)))
		return false
	const values = args.map((word) => lower(word.value))
	if (
		values.some((value) =>
			/^(?:-b|-w|--build|--watch|--init|--out|--outfile|--outdir|--declarationdir|--tsbuildinfofile|--listemittedfiles|--emitdeclarationonly|--generate[a-z]*)(?:=|$)/.test(
				value,
			),
		)
	)
		return false
	const noEmit = values.some(
		(value, index) =>
			(value === '--noemit' && values[index + 1] !== 'false') || value === '--noemit=true',
	)
	const reverses = values.some(
		(value, index) =>
			(value === '--noemit' && values[index + 1] === 'false') || value === '--noemit=false',
	)
	const prints = values.some((value) =>
		/^(?:-v|--version|-h|--help|--all|-\?|--showconfig)$/.test(value),
	)
	if (reverses || !(noEmit || prints)) return false
	return ![...written].some(
		(entry) =>
			entry === 'tsc' ||
			/^path:(?:.*[/\\])?(?:tsc|typescript)(?:[/\\]|$)/.test(entry) ||
			/^path:.*node_modules[/\\]\.bin/.test(entry),
	)
}

/** Whether a shell glob token (`a.j*`, `[a].js`) could match one of the names the line wrote. */
function globsWrittenName(token: string, written: ReadonlySet<string>): boolean {
	const last = token.slice(token.lastIndexOf('/') + 1)
	if (!/[*?[]/.test(last)) return false
	try {
		const pattern = new RegExp(
			`^${last
				.replace(/[.+^${}()|\\]/g, '\\$&')
				.replace(/\[(?![^\]]*\])/g, '\\[')
				.replace(/\*/g, '.*')
				.replace(/\?/g, '.')}$`,
		)
		return [...written].some((entry) => !entry.includes(':') && pattern.test(entry))
	} catch {
		return false
	}
}

/**
 * Whether a word an interpreter is handed names a file the line wrote, or may reach one. A bare word or a
 * path is read part by part, a module without its extension by its stem, a glob by the names it could
 * match, a directory by the files written under it (`node d` runs `d/index.js`, `node .` runs the package
 * main). A scoped module specifier (`@scope/pkg/sub`) reaches a written file when the line also wrote text
 * (a redirection, `tee`, `dd`) and a written path holds the package, or a `cd` may have moved the write
 * into it. A copy alone brings in files the line did not author. A word that expands, handed to an
 * interpreter by a line that wrote text, may be any of them.
 */
function namesWrittenFile(word: ShellWord, written: ReadonlySet<string>): boolean {
	const authored = written.has('text:')
	if (authored && word.expands) return true
	const paths = [...written]
		.filter((entry) => entry.startsWith('path:'))
		.map((entry) => entry.slice(5))
	// The word whole too: a written name may hold a space (`"a b.js"`, `a\ b.js`), which the split below cuts.
	const tokens = lower(word.value).split(/[=:\s,'"();{}`+]+/)
	if (/\s/.test(word.value) && /^[^'"();{}`$|&<>=+]*$/.test(word.value))
		tokens.push(lower(word.value))
	// A name built from a variable (`$f.js`, `"$dir/x"`) is any file that ends in what is spelled after it.
	const wildcards = [...written].filter((entry) => entry.startsWith('any:')).map((e) => e.slice(4))
	return tokens.some((token) => {
		if (token === '') return false
		// With nothing spelled after the variable, the token must look like a file (an extension or a path), not code.
		if (
			wildcards.some(
				(tail) =>
					!token.startsWith('-') &&
					token.endsWith(tail) &&
					(tail !== '' || /\.[a-z0-9]{1,5}$|\//.test(token)),
			)
		)
			return true
		// A flag glued to its module (`-Ma`, `-ra`) names the module.
		const bare = /^-[mr]./.test(token) ? token.slice(2) : token
		if (authored && /^\.{0,2}\/?$/.test(bare)) return true
		if (globsWrittenName(bare, written)) return true
		const scoped = /(?:^|\/)(@[a-z0-9_.-]+\/[a-z0-9_.-]+)(?:\/|$)/.exec(bare)
		if (scoped?.[1] && authored) {
			const pkg = scoped[1]
			if (written.has('cd:')) return true
			if (
				paths.some((path) => {
					const clean = path.replace(/^(?:\.\/)+/, '')
					return clean.startsWith(pkg) || clean.includes(`/${pkg}`)
				})
			)
				return true
		}
		if (scoped?.[1] && !authored) return false
		const clean = bare.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '')
		// A directory the line wrote into: the interpreter runs its index or main.
		if (
			clean !== '' &&
			paths.some((path) => path.replace(/^(?:\.\/)+/, '').startsWith(`${clean}/`))
		)
			return true
		return bare.split('/').some((part) => part !== '' && written.has(part))
	})
}

/** Variables a program reads as a command, a module to load, a config or a startup file. */
const LOADER_VARIABLE =
	/^(?:GIT_[A-Z0-9_]+|NODE_OPTIONS|NPM_[A-Z0-9_]+|PAGER|MANPAGER|EDITOR|VISUAL|BROWSER|BASH_ENV|ENV|PROMPT_COMMAND|SHELL|LD_[A-Z0-9_]+|DYLD_[A-Z0-9_]+|PYTHON[A-Z0-9_]*|PERL[A-Z0-9_]*|RUBY[A-Z0-9_]*|SSH_[A-Z0-9_]+|SUDO_[A-Z0-9_]+|LESS[A-Z0-9_]*|MAKE[A-Z0-9_]*|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|DENO_[A-Z0-9_]+|BUN_[A-Z0-9_]+|CC|CXX)$/i

/** Files a program reads from the folder it starts in, and runs or loads what they name. */
const STARTUP_FILES =
	/^(?:\.npmrc|\.yarnrc(?:\.yml)?|\.pnpmrc|\.pnpmfile\.[cm]?js|bunfig\.toml|sitecustomize\.py|usercustomize\.py|\.pythonrc|pyvenv\.cfg)$/

/** What the line sets for the commands after it, as against what one command sets for itself. */
interface LineContext {
	/** Loader variables an earlier command exported or set on its own (`export NODE_OPTIONS=…`). */
	readonly env: readonly ShellWord[]
	/** The line points git's hooks at a folder of its choosing (`git config core.hooksPath .`, `git -c core.hooksPath=…`). */
	readonly hooksMoved: boolean
	/**
	 * The line never names the CLI, so printing and recording what it wrote (`echo "$?"`, `git add`) is only
	 * that. A line that names the CLI keeps the stricter reading of both.
	 */
	readonly narrow: boolean
	/** The line sets a variable git (or a program it starts) reads to find a program or a config file to run. */
	readonly setsRunnerVariable: boolean
}
const NO_CONTEXT: LineContext = {
	env: [],
	hooksMoved: false,
	narrow: false,
	setsRunnerVariable: false,
}

/** Variables whose value names a program, a folder of programs or a config file that a program then runs. */
const RUNNER_VARIABLE =
	/^(?:GIT_|EDITOR$|VISUAL$|PAGER$|PATH$|HOME$|XDG_|BASH_ENV$|ENV$|SHELL$|IFS$|PS4$|PROMPT_COMMAND$|LD_|SSH_|[A-Z_]*(?:EDITOR|PAGER|ASKPASS|PROXY|CONFIG)[A-Z_]*$)/

/** A path that is, or sits in, a hook folder, a git folder or a git config file. */
const HOOK_OR_GIT_PATH =
	/(?:^|\/)(?:hooks|\.husky|\.githooks)(?:\/|$)|(?:^|\/)\.git(?:\/|$|config$|attributes$|modules$)|\.config\/git(?:\/|$)|^--(?:git-dir|work-tree|namespace)\b/i

/** Names git runs by themselves when they sit in a hook folder, and the config files it reads. */
const HOOK_FILE_NAME =
	/^path:(?:.*\/)?(?:applypatch-msg|pre-applypatch|post-applypatch|pre-commit|pre-merge-commit|prepare-commit-msg|commit-msg|post-commit|pre-rebase|post-checkout|post-merge|pre-push|pre-receive|post-receive|post-update|reference-transaction|push-to-checkout|pre-auto-gc|post-rewrite|post-index-change|fsmonitor-watchman|sendemail-validate|config|attributes|gitconfig|gitattributes|gitmodules)$/

function lineContext(commands: readonly ShellCommand[], narrow: boolean): LineContext {
	const env: ShellWord[] = []
	let hooksMoved = false
	let setsRunnerVariable = false
	for (const command of commands) {
		const own = command.words.slice(command.assignments)
		// `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath … git commit`: the variables name what git runs.
		for (const word of command.words.slice(0, command.assignments)) {
			if (/hookspath/i.test(word.value)) hooksMoved = true
			const named = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/.exec(word.value)
			if (named?.[1] && RUNNER_VARIABLE.test(named[1])) setsRunnerVariable = true
		}
		const head = own[0] ? commandName(own[0].value) : ''
		for (const word of own.slice(1)) {
			// A variable git reads, named without a value (`read GIT_PAGER`, `printf -v GIT_PAGER`, `for v in GIT_PAGER`).
			if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(word.value) && RUNNER_VARIABLE.test(word.value))
				setsRunnerVariable = true
		}
		// A command that redefines how a name is found, or moves a file by a path built at run time.
		if (/^(?:hash|enable|alias|unalias|builtin|trap|shopt|set)$/.test(head))
			setsRunnerVariable = true
		if (
			/^(?:cp|mv|ln|install|rsync|tee|dd|ditto|chmod|cd|pushd|mkdir|touch|cat|sed|awk|tar|unzip|curl|wget)$/.test(
				head,
			) &&
			own.slice(1).some((word) => word.expands)
		)
			setsRunnerVariable = true
		// A word that names a hook folder, a git folder or a git config file, whatever command it is handed to.
		if (own.some((word) => HOOK_OR_GIT_PATH.test(word.value))) setsRunnerVariable = true
		const sets =
			own.length === 0
				? command.words.slice(0, command.assignments)
				: /^(?:export|declare|typeset|readonly|local)$/.test(head)
					? own.slice(1)
					: []
		for (const word of sets) {
			// `export $v=./a`, `export "$name"`: the name itself is built, so it may be one git reads.
			if (own.length > 0 && word.expands) setsRunnerVariable = true
			if (own.length > 0 && RUNNER_VARIABLE.test(word.value.replace(/=.*$/s, '')))
				setsRunnerVariable = true
			const match = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/.exec(word.value)
			if (match?.[1] && RUNNER_VARIABLE.test(match[1])) setsRunnerVariable = true
			if (match?.[1] && LOADER_VARIABLE.test(match[1])) {
				env.push(word)
				if (/hookspath/i.test(word.value)) hooksMoved = true
			}
		}
		if (head === 'git' && own.some((word) => /core\.hookspath/i.test(word.value))) hooksMoved = true
	}
	return { env, hooksMoved, narrow, setsRunnerVariable }
}

/** The bodies of the substitutions in a word (`$(…)` with balanced parentheses, and backtick pairs); null when one is not closed. */
function substitutionBodies(text: string): string[] | null {
	const bodies: string[] = []
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '`') {
			const end = text.indexOf('`', i + 1)
			if (end < 0) return null
			bodies.push(text.slice(i + 1, end))
			i = end
		} else if (text[i] === '$' && text[i + 1] === '(') {
			let depth = 1
			let j = i + 2
			for (; j < text.length && depth > 0; j++) {
				if (text[j] === '(') depth++
				else if (text[j] === ')') depth--
			}
			if (depth > 0) return null
			bodies.push(text.slice(i + 2, j - 1))
			i = j - 1
		}
	}
	return bodies
}

/** Programs that print where something is or what it is called, never text a shell would run. */
const LOCATORS = /^(?:dirname|basename|pwd|readlink|realpath|which|find|ls|type|uname|whoami)$/
/** Filters that may follow a locator in a pipe to pick one of its answers. */
const PICKERS = /^(?:head|tail|sort|uniq)$/

/**
 * Every substitution in the word only asks where something is (`$(dirname "$0")`, `$(find . -name x | head -1)`):
 * what it prints names a program or a folder, it is not text the line builds to be run. A substitution that
 * echoes, prints, reads a file or is not closed is not that.
 */
function onlyLocates(text: string): boolean {
	const bodies = substitutionBodies(text)
	if (bodies === null || bodies.length === 0) return false
	return bodies.every((body) => {
		const plain = body.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, '')
		if (/\$\(|`|[<>]|\$\{[^}]*[:=+?-]|-exec|-ok|-fprint|-delete/.test(plain)) return false
		return plain.split(/&&|\|\||;|\n/).every((chain) =>
			chain.split('|').every((part, index) => {
				const parts = part.trim().split(/\s+/)
				const name = commandName((parts[0] ?? '').replace(/^["']|["']$/g, ''))
				if (index === 0) return LOCATORS.test(name)
				return PICKERS.test(name) && parts.slice(1).every((arg) => /^-/.test(arg))
			}),
		)
	})
}

/**
 * A path word whose last part is a pattern or built from expansions (`./w.lo?`, `$f.sh`, `$a$b`) can end up
 * naming the file: it counts as naming it when that part, with every expansion read as "anything", matches.
 */
function couldNameFile(word: string, base: string): boolean {
	const last = word.replace(/["']/g, '').split('/').pop() ?? ''
	if (last === '' || !/^[\w.$*?[\]{},@%+=~!^:()`-]+$/.test(last)) return false
	if (!/[*?[{$`]/.test(last)) return false
	const pattern = last
		.replace(/\$\{[^}]*\}|\$\([^)]*\)|`[^`]*`|\$[A-Za-z_][A-Za-z0-9_]*|\$[0-9@*#?!$-]/g, '*')
		.toLowerCase()
	let source = ''
	let depth = 0
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i] ?? ''
		if (ch === '*') source += '.*'
		else if (ch === '?') source += '.'
		else if (ch === '[') {
			const end = pattern.indexOf(']', i + 2)
			if (end < 0) source += '\\['
			else {
				const set = pattern
					.slice(i + 1, end)
					.replace(/^[!^]/, '^')
					.replace(/\\/g, '\\\\')
				source += `[${set}]`
				i = end
			}
		} else if (ch === '{') {
			depth++
			source += '(?:'
		} else if (ch === '}' && depth > 0) {
			depth--
			source += ')'
		} else if (ch === ',' && depth > 0) source += '|'
		else source += ch.replace(/[.+^$()|\\\]]/g, '\\$&')
	}
	source += ')'.repeat(depth)
	try {
		return new RegExp(`^${source}$`).test(base)
	} catch {
		return true
	}
}

/** Git subcommands that read or record files and run nothing a file holds, unless a hook or filter is set. */
const GIT_RECORDING = new Set(['add', 'rm', 'mv', 'diff', 'status', 'commit', 'log', 'show'])

/** `git <recording subcommand> …` with no option before the subcommand (`-c`, `--exec-path`, `--git-dir`) and no option that names a program. */
function recordsOnly(words: readonly ShellWord[]): boolean {
	const sub = words[1]
	if (!sub || sub.expands || !GIT_RECORDING.has(sub.value)) return false
	return !words.some(
		(word) =>
			word.expands ||
			// A path that is a hook, a hook folder or a git file: `git mv f .git/hooks/pre-commit`, `--output=…`.
			/hooks|\.husky|(?:^|\/)\.git(?:\/|$|config|attributes|modules)|\.config\/git|^--output|^-O/i.test(
				word.value,
			) ||
			/^--(?:ext-diff|textconv|template|exec|upload-pack|receive-pack|config-env|exec-path)/.test(
				word.value,
			) ||
			/(?:core\.|alias\.|diff\.|filter\.|gpg\.|credential\.)|hookspath|sshcommand/i.test(
				word.value,
			),
	)
}

/** Whether a command runs text the reader did not read as commands. */
function runsUnreadText(
	command: ShellCommand,
	dialect: 'sh' | 'bash',
	written: ReadonlySet<string>,
	context: LineContext = NO_CONTEXT,
): boolean {
	const words = command.words.slice(command.assignments)
	// The line wrote a file and then runs a program that is not a plain text or file tool: what the file
	// holds may be what runs (a wrapper, a pager, a hook, a startup file). git, man and ripgrep run a
	// program by what they are handed, and git runs hooks from the places a line can write to.
	if (written.size > 0 && words[0] && !words[0].expands && !namesCliItself(words[0])) {
		const name = commandName(words[0].value)
		// The line wrote a file under the name of the program it then runs (`PATH=.:$PATH echo`, `git`).
		if (context.narrow && written.has(name) && /^(?:echo|printf|git)$/.test(name)) return true
		// A loader variable an earlier command exported names a written file (or is built at runtime), or a
		// written file is one a program reads on its own at start: whatever then runs may load it.
		const fed = context.env.some((word) => namesWrittenFile(word, written))
		const startup = [...written].some((entry) => STARTUP_FILES.test(entry))
		if ((fed || startup) && !BENIGN_HEADS.has(name)) return true
		if (fed && TEXT_HEADS_THAT_RUN.has(name)) return true
		// `git add`, `commit`, `log` and the like of a file the line wrote read and record it; they run it
		// only through a hook or a filter, and the places a line can put those are checked here.
		if (
			context.narrow &&
			name === 'git' &&
			command.assignments === 0 &&
			!context.setsRunnerVariable &&
			recordsOnly(words)
		) {
			const hooks = [...written].some(
				(entry) =>
					HOOK_FILE_NAME.test(entry) ||
					/^path:.*(?:\.git\/|\.husky|\.githooks|\.gitconfig|\.gitattributes|(?:^path:|\/)hooks\/|\.config\/git)/.test(
						entry,
					),
			)
			if (!hooks && !context.hooksMoved) return finishUnreadText(command, dialect, words, written)
		}
		const filter =
			(PURE_FILTERS.has(name) &&
				!words.some((word) => /^--(?:compress-program|files0-from|pre)/.test(word.value))) ||
			readsOnly(name, words)
		// A compiler that only reads the files it is handed (`npx tsc --noEmit f.ts`) runs none of them.
		if (compilesOnly(command, words, written))
			return finishUnreadText(command, dialect, words, written)
		const interpreter =
			INTERPRETER_HEADS.test(name) &&
			!readsProgramFromStdin(command) &&
			!command.redirections.some((r) => r.operator.startsWith('<'))
		if (interpreter) {
			// `echo x > f && node build.js`: an interpreter runs what a written file holds only when a
			// word it is handed names that file; literal code and an unrelated script are what they say.
			const handed = command.words.some((word) => namesWrittenFile(word, written))
			if (handed) return true
			// Nothing a written file holds reaches it; the code it is handed is read by `inlineCodeBuildsCommand`.
			return false
		}
		if (!BENIGN_HEADS.has(name) && !filter) return true
		if (TEXT_HEADS_THAT_RUN.has(name)) {
			const handed = command.words.some((word) =>
				lower(word.value)
					.split(/[=/:\s,]+/)
					.some((part) => part !== '' && written.has(part)),
			)
			const hooks = [...written].some((entry) =>
				/^path:.*(?:\.git\/|\.husky|\.gitconfig|\.gitattributes|\/hooks\/|\.config\/git)/.test(
					entry,
				),
			)
			if (handed || hooks || context.hooksMoved) return true
		}
	}
	return finishUnreadText(command, dialect, words, written)
}

/** The rest of {@link runsUnreadText}: what the command is, whatever the line wrote. */
function finishUnreadText(
	command: ShellCommand,
	dialect: 'sh' | 'bash',
	words: readonly ShellWord[],
	written: ReadonlySet<string>,
): boolean {
	const [head, script, subcommand, action] = words
	// A literal Node entry script receives the peer command as argv.
	if (
		command.assignments === 0 &&
		head &&
		!head.expands &&
		/^(?:node|nodejs)$/.test(commandName(head.value)) &&
		script &&
		!script.expands &&
		!script.value.startsWith('-') &&
		CLI_ENTRY.test(commandName(script.value)) &&
		subcommand?.value === 'peers' &&
		!subcommand.expands &&
		action?.value === 'send' &&
		!action.expands
	)
		return false
	const nested = nestedShellCommand(words)
	if (nested !== null && 'payload' in nested) return false
	// A program run by path, a recipe runner, or a file this same line wrote: what it runs is text the line wrote.
	const own = words[0]
	if (own && !own.expands && !namesCliItself(own)) {
		const name = commandName(own.value)
		if (
			own.value.includes('/') ||
			own.value.includes('\\') ||
			RECIPE_RUNNERS.test(name) ||
			written.has(name)
		)
			return true
	}
	const positions = programPositions(command, dialect)
	return positions.some(
		({ word, unknown }) =>
			unknown !== undefined || (word !== undefined && UNREAD_RUNNERS.test(commandName(word.value))),
	)
}

/** One expansion in a word: `$f`, `${f}`, `$(…)`, a backtick body, a special parameter. */
const SHELL_EXPANSION = /\$\{[^}]*\}|\$\([^)]*\)|\$[A-Za-z_][A-Za-z0-9_]*|\$[@*#?!$0-9-]|`[^`]*`/

/** The base names of the files a line's own commands write: a redirection target, a `tee` word, the last word of a copy. */
function writtenNames(commands: readonly ShellCommand[]): Set<string> {
	const names = new Set<string>()
	const add = (word: ShellWord | undefined): boolean => {
		// A redirection to the null device or a standard stream (`2>/dev/null`) writes no file a later command could run.
		if (word && /^\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)$/.test(word.value)) return false
		if (word && word.value !== '' && !word.value.startsWith('-')) {
			// A name made with a variable is unknown: any later file ending in its literal tail may be it.
			if (word.expands)
				names.add(`any:${lower(word.value.replace(/"/g, '').split(SHELL_EXPANSION).pop() ?? '')}`)
			const base = commandName(word.value)
			names.add(base)
			// A module is reached without its extension (`node a` runs `a.js`).
			const stem = base.replace(/\.[^.]+$/, '')
			if (stem !== '' && stem !== base) names.add(stem)
			// The path kept whole, for the hook and startup-file reading in `runsUnreadText`.
			names.add(`path:${lower(word.value)}`)
			return true
		}
		return false
	}
	// `text:` marks a line that authored text (a redirection, `tee`, `dd`), as against one that only copied files.
	const addText = (word: ShellWord | undefined) => {
		if (add(word)) names.add('text:')
	}
	for (const command of commands) {
		for (const redirection of command.redirections) {
			if (/^(?:&?>>?|>\||<>)$/.test(redirection.operator)) {
				addText(redirection.target)
			}
		}
		const own = command.words.slice(command.assignments)
		const head = own[0] ? commandName(own[0].value) : ''
		// A `cd` makes a later write land somewhere other than its spelling.
		if (head === 'cd' || head === 'pushd' || head === 'popd') names.add('cd:')
		if (head === 'tee') {
			for (const word of own.slice(1)) addText(word)
		}
		if (['cp', 'mv', 'ln', 'install', 'link'].includes(head)) add(own[own.length - 1])
		if (head === 'dd')
			for (const word of own.slice(1))
				if (word.value.startsWith('of=')) {
					addText({ ...word, value: word.value.slice(3) })
				}
	}
	// A `cd` alone writes nothing; it only matters beside a write.
	if (names.size === 1) names.delete('cd:')
	return names
}

/** A command that may take its standard input and put it in a file: it redirects output, or is a copier. */
function copiesStdinToFile(command: ShellCommand): boolean {
	const own = command.words.slice(command.assignments)
	const head = own[0] ? commandName(own[0].value) : ''
	if (head === 'echo' || head === 'printf') return false
	if (/^(?:tee|dd|sponge|cat|sed|awk|gawk|mawk|nawk|tr|cp|install)$/.test(head)) return true
	return command.redirections.some((r) => /^(?:&?>>?|>\||<>)$/.test(r.operator))
}

/**
 * Whether the text a line writes or pipes is made by a program (a decoder, an editor, a format, an
 * escape, a variable) so that what runs afterwards is not what the line spells. Only read when the line
 * also runs something the reader cannot account for.
 */
function obscuredText(
	commands: readonly ShellCommand[],
	written: ReadonlySet<string>,
	narrow = false,
): string | null {
	const why = 'it runs text that a decoder, an editor, an escape or a variable builds'
	// A shell or interpreter that reads its program from standard input: a pipe feeds it.
	const feedsShell = commands.some(readsProgramFromStdin)
	for (const command of commands) {
		const own = command.words.slice(command.assignments)
		const head = own[0] ? commandName(own[0].value) : ''
		if (DECODER_HEADS.has(head)) return why
		// awk writes its own files from inside its program (`print … > "f"`).
		if (/^[gmn]?awk$/.test(head) && own.slice(1).some((word) => /[>|]|system\(/.test(word.value)))
			return why
		if (written.size === 0 && !feedsShell) continue
		if (TRANSFORM_HEADS.has(head)) {
			if (runsAProgramItWasGiven(command, commands, written)) continue
			return why
		}
		if (head === 'echo' || head === 'printf' || head === 'cat') {
			const args = own.slice(1)
			// `echo` and `printf` only print: a variable or a special parameter (`$?`, `$#`) in what they
			// print builds no text a shell runs, as long as the output goes to the screen. Output that is
			// redirected, or that another command on the line can copy into a file, is what may be run later.
			const printsOnly =
				narrow &&
				head !== 'cat' &&
				!written.has(head) &&
				!command.redirections.some((r) => /^(?:&?>>?|>\||<>)$/.test(r.operator)) &&
				!commands.some((other) => other !== command && copiesStdinToFile(other))
			const builds = printsOnly
				? (word: ShellWord) => /\$\(|`|\\(?:x|u|[0-7])|\{[^{}]*,/i.test(word.value)
				: (word: ShellWord) => word.expands || /\\(?:x|u|[0-7])|[$`]|\{[^{}]*,/i.test(word.value)
			if (args.some(builds)) return why
			if (head === 'printf' && args.some((word) => word.value.includes('%'))) return why
		}
	}
	return null
}

/** Interpreters that run a program they are handed; their own output is not text they build. */
const INTERPRETER_HEADS =
	/^(?:python[0-9.]*|pypy[0-9.]*|node|nodejs|perl[0-9.]*|ruby|php[0-9.]*|lua[0-9.]*)$/

/**
 * An interpreter that runs a script the line wrote (`echo 'print(1)' > a.py && python a.py`) or reads its
 * program from standard input (`python3 - <<EOF`), writes nothing and feeds no other shell. The words
 * the line holds are read as text; the interpreter is the program, not a filter that builds text.
 */
function runsAProgramItWasGiven(
	command: ShellCommand,
	commands: readonly ShellCommand[],
	written: ReadonlySet<string>,
): boolean {
	const own = command.words.slice(command.assignments)
	const head = own[0]
	if (!head || head.expands || !INTERPRETER_HEADS.test(commandName(head.value))) return false
	if (command.redirections.some((r) => /^(?:&?>>?|>\||<>)$/.test(r.operator))) return false
	if (commands.some((other) => other !== command && readsProgramFromStdin(other))) return false
	const rest = own.slice(1).map((word) => word.value)
	if (rest.some((value) => /^-[a-z]*[ceEpr]/.test(value) && !value.startsWith('--'))) return false
	const operands = rest.filter((value) => !value.startsWith('-') || value === '-')
	return (
		readsProgramFromStdin(command) ||
		(operands.length > 0 && operands.every((value) => written.has(commandName(value))))
	)
}

/** Whether a word names the CLI itself: its name, a path to it, or a substitution that looks it up (`$(command -v namzu)`). */
function namesCliItself(word: ShellWord): boolean {
	if (word.expands && /namzu/i.test(word.value)) return true
	// The install directory (`~/.namzu/dev/v-1/bin`, `…/@namzu/cli/…`) and a glob that can match the name (`/usr/local/bin/n*`).
	if (/(?:^|[/\\])(?:\.namzu[/\\]dev|@namzu|namzu)(?:[/\\]|$)/i.test(word.value)) return true
	const last = word.value.split(/[/\\]/).pop() ?? ''
	if (/[*?[]/.test(last) && /[a-z]/i.test(last)) {
		const pattern = last
			.replace(/[.+^${}()|\\]/g, '\\$&')
			.replace(/\*/g, '.*')
			.replace(/\?/g, '.')
		try {
			if (new RegExp(`^${pattern}$`, 'i').test('namzu')) return true
		} catch {
			// a bracket the translation cannot read is not a match
		}
	}
	if (word.expands) return false
	const name = commandName(word.value)
	return name === 'namzu' || /^bin\.[cm]?js$/.test(name) || lower(word.value).includes('@namzu/cli')
}

/**
 * Whether a word of a link or copy names the CLI. The same reading as {@link namesCliItself} except
 * two things that are not the CLI: a path into another `@namzu/<pkg>` (a literal package name, no glob,
 * no `..`), and a scratch variable (`$NAMZU_SCRATCH`, `$NAMZU_TMP`, `$NAMZU_TEMP`) standing ahead of one
 * literal file name with an extension (`"$NAMZU_SCRATCH/out.ts"`), when the line does not set that
 * variable itself. Any other word that expands (`$B`, `"$B"`, `$(command -v x)`, `$NAMZU_PFX/bin`,
 * `$NAMZU_TMP/bin`, `$NAMZU_TMP/x/`) can hold the CLI or its directory, so it counts: the check cannot
 * see what a variable holds, and asking is the safe side.
 */
function namesCliForAlias(
	word: ShellWord,
	assigned: ReadonlySet<string> = new Set(),
): 'strong' | 'soft' | false {
	const value = word.value.replace(
		/@namzu([/\\])(?!cli(?![a-z0-9_]))[a-z0-9_.-]+(?=[/\\]|$)/gi,
		(all) => (/\.\.(?:[/\\]|$)/.test(word.value) ? all : '@pkg/pkg'),
	)
	const safe =
		/^"?\$(?:\{(NAMZU_(?:[A-Z0-9]+_)*(?:SCRATCH|TMP|TEMP)(?:_[A-Z0-9]+)*)\}|(NAMZU_(?:[A-Z0-9]+_)*(?:SCRATCH|TMP|TEMP)(?:_[A-Z0-9]+)*))((?:\/[^/\\$`*?[\]{}~"]+)+)"?$/.exec(
			word.value,
		)
	if (safe) {
		const name = safe[1] ?? safe[2] ?? ''
		const parts = (safe[3] ?? '').split('/').slice(1)
		const last = parts[parts.length - 1] ?? ''
		const hasExtension = /^[^.].*\.[a-z0-9]{1,8}$/i.test(last)
		return assigned.has(name) ||
			parts.some((part) => part === '.' || part === '..' || /namzu/i.test(part)) ||
			/^bin\.[cm]?js$/.test(last) ||
			(!hasExtension && (parts.length < 2 || /^(?:bin|dist|lib|node_modules)$/i.test(last)))
			? 'strong'
			: false
	}
	if (namesCliItself(word)) {
		if (value === word.value) return 'strong'
		if (namesCliItself({ ...word, value, expands: word.expands && /[$`]/.test(value) }))
			return 'strong'
	}
	if (!word.expands && !/[$`]/.test(word.value)) return false
	return 'soft'
}

/**
 * The line as text a program may be handed: lower-cased, with quotes and expansion marks dropped, once
 * as written, once with `\n`, `\r` and `\t` read as spaces (`printf 'a\nnamzu send'` holds a newline, not
 * an `n`) and once without backslashes (`na\mzu`, an escape only the inner shell undoes).
 */
function textVariants(line: string): readonly string[] {
	const plain = lower(line).replace(/\\\n/g, '')
	const noQuotes = plain.replace(/["'$`]/g, '')
	const base = [noQuotes, noQuotes.replace(/\\[nrt]/g, ' '), noQuotes.replace(/\\/g, '')]
	// Text another program or shell builds before it runs: escapes (`\156`, `\x6e`), literals joined in a
	// program's own code (`'nam'+'zu'`, `"nam"."zu"`, `'nam' 'zu'`), variables a line sets and reads
	// (`a=nam; ${a}zu`), expansions that are empty (`nam$(true)zu`, `nam$@zu`, `nam${u}zu`) and brace
	// lists (`{nam,}zu`).
	const decoded = plain
		.replace(/\\x([0-9a-f]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
		.replace(/\\u([0-9a-f]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
		.replace(/\\0?([0-7]{1,3})/g, (_, o: string) => String.fromCharCode(Number.parseInt(o, 8)))
	const joined = (text: string) => text.replace(/["']\s*(?:\+|\.|,|\|\|)?\s*["']/g, '')
	const values = new Map<string, string>()
	for (const [, name, value] of plain.matchAll(
		/(?:^|[\s;&|(])([a-z_][a-z0-9_]*)=["']?([^\s;&|'"$`()]*)/g,
	))
		if (name !== undefined) values.set(name, value ?? '')
	const substituted = plain.replace(
		/\$(?:\{([a-z_][a-z0-9_]*)\}|([a-z_][a-z0-9_]*))/g,
		(all, a: string | undefined, b: string | undefined) => values.get(a ?? b ?? '') ?? all,
	)
	const emptied = (text: string) =>
		text
			.replace(/\$\([^()]*\)|\$\{[^{}]*\}|\$[a-z_][a-z0-9_]*|\$[@*?!#$-]|`[^`]*`/g, '')
			.replace(/["']/g, '')
	const stripped = (text: string) => text.replace(/["'$`\\]/g, '')
	const variants = [
		...base,
		stripped(decoded),
		stripped(joined(plain)),
		stripped(joined(substituted)),
		emptied(plain),
		emptied(substituted),
	]
	for (const text of [stripped(substituted), emptied(plain)]) variants.push(...bracesOf(text))
	return variants
}

/** The text with each `{a,b}` list read as each of its words, a bounded number of ways. */
function bracesOf(text: string): string[] {
	let results = [text]
	for (let round = 0; round < 4; round++) {
		const next: string[] = []
		for (const value of results) {
			const group = /\{([^{}]*,[^{}]*)\}/.exec(value)
			if (!group) {
				next.push(value)
				continue
			}
			for (const word of (group[1] ?? '').split(',').slice(0, 6))
				next.push(value.slice(0, group.index) + word + value.slice(group.index + group[0].length))
		}
		results = next.slice(0, 64)
	}
	return results
}

/** Whether any reading of the line (quotes, escapes, joined pieces, set variables) holds the CLI's name or install path. */
function mentionsCli(line: string): boolean {
	return textVariants(line).some((value) => /namzu|(?:^|[^a-z0-9_.-])bin\.[cm]?js/.test(value))
}

/** Whether a decoder's output reaches a shell, an interpreter or `eval`: text that no reading of the line can name. */
function feedsDecodedShell(readings: readonly ShellLexResult[]): boolean {
	return readings.some((reading) => {
		const heads = reading.commands.map((c) => commandName(c.words[c.assignments]?.value ?? ''))
		const decodes = heads.some((h) => DECODER_HEADS.has(h) || TRANSFORM_HEADS.has(h))
		return (
			decodes &&
			(reading.commands.some(readsProgramFromStdin) ||
				heads.some((h) => h === 'eval' || SHELLS.test(h)))
		)
	})
}

/** Programs that run the next word as a program, in front of the real command (`env sh`, `timeout 5 sh`). */
const RUNS_NEXT = new Set([
	'env',
	'timeout',
	'nice',
	'nohup',
	'sudo',
	'doas',
	'busybox',
	'command',
	'exec',
	'time',
	'stdbuf',
	'setsid',
	'ionice',
	'chronic',
	'builtin',
])

/** Programs that run the text they read from standard input, or are sent, as commands. */
const STDIN_RUNNERS = new Set(['parallel', 'ssh', 'script', 'at', 'batch'])

/** A command's program once the runners in front of it are skipped, with the words after it. */
function effectiveCommand(command: ShellCommand): {
	name: string
	rest: ShellWord[]
	word: ShellWord | undefined
} {
	let own = command.words.slice(command.assignments)
	for (let step = 0; step < 6 && own[0]; step++) {
		const name = commandName(own[0].value)
		if (!RUNS_NEXT.has(name)) break
		own = own.slice(1)
		while (own[0] && (own[0].value.startsWith('-') || /^[0-9.]+[smhd]?$/.test(own[0].value)))
			own = own.slice(1)
	}
	return { name: own[0] ? commandName(own[0].value) : '', rest: own.slice(1), word: own[0] }
}

/** A command that runs text it is handed as a program: `eval`, `source` of a stream, a shell or interpreter reading stdin or `-c`. */
function runsHandedText(command: ShellCommand): boolean {
	const { name, rest } = effectiveCommand(command)
	const operands = rest.filter((word) => !word.value.startsWith('-'))
	if (STDIN_RUNNERS.has(name)) return true
	if (name === 'watch' && rest.some((word) => word.expands)) return true
	// A shell named anywhere in the words (`flock f sh -c …`, `docker run i sh -c …`, `find -exec sh -c …`) given text that expands.
	const words = command.words.slice(command.assignments)
	const shellAt = words.findIndex((w) => !w.expands && SHELLS.test(commandName(w.value)))
	if (
		shellAt > 0 &&
		words.slice(shellAt + 1).some((w) => /^-[a-z]*c$/.test(w.value)) &&
		words.slice(shellAt + 1).some((w) => w.expands)
	)
		return true
	if (name === 'eval') return operands.length > 0
	if (name === 'source' || name === '.')
		return (
			/^<\(|[$`]/.test(operands[0]?.value ?? '') ||
			/^\/(?:dev|proc)\//.test(operands[0]?.value ?? '')
		)
	if (name === 'trap') return rest.some((word) => word.expands)
	const shell = SHELLS.test(name) || /^(?:fish|csh|tcsh|ksh|mksh)$/.test(name)
	if (!shell && !INTERPRETER_HEADS.test(name)) return false
	if (rest.some((word) => /^(?:-[a-z]*n|-[vVh]|--(?:version|help))$/.test(word.value))) return false
	if (shell && rest.some((word) => /^-[a-z]*c/.test(word.value) && !word.value.startsWith('--')))
		return true
	return operands.length === 0 || operands[0]?.expands === true
}

/** Text made by a program (a format, an escape, a substitution, a decoder) rather than spelled out. */
function buildsText(command: ShellCommand): boolean {
	const own = command.words.slice(command.assignments)
	const head = own[0] ? commandName(own[0].value) : ''
	if (DECODER_HEADS.has(head) || TRANSFORM_HEADS.has(head)) return true
	if (head === 'echo' || head === 'printf' || head === 'cat')
		return own
			.slice(1)
			.some((word) => word.expands || /\\(?:x|u|[0-7])|[$`%]|\{[^{}]*,/i.test(word.value))
	return false
}

/** Text a line builds that a shell on the same line then runs, whatever name the text spells. */
function buildsTextForShell(readings: readonly ShellLexResult[]): boolean {
	return readings.some((reading) =>
		reading.commands.some(
			(sink) =>
				runsHandedText(sink) &&
				(reading.reasons.includes('process substitution') ||
					// A here-document body is read by the shell: a substitution in it builds what runs.
					(sink.redirections.some((r) => r.operator.startsWith('<<')) &&
						reading.commands.some((other) => other.origin === 'substitution')) ||
					reading.commands.some((other) => other !== sink && buildsText(other))),
		),
	)
}

/** An interpreter's inline code that loads the CLI and builds what it is told to do. */
function inlineCodeDrivesCli(readings: readonly ShellLexResult[]): boolean {
	return readings.some((reading) =>
		reading.commands.some((command) => {
			const own = command.words.slice(command.assignments)
			const head = own[0]
			if (!head || head.expands || !INLINE_CODE.test(commandName(head.value))) return false
			const code = lower(inlineCodeText(own))
			return (
				/namzu|bin\.[cm]?js/.test(code) &&
				/argv|fromcharcode|\\x|\\u|atob|buffer\.from|\+\s*['"]/.test(code)
			)
		}),
	)
}

function unreadOperation(line: string, decoded?: string): string | null {
	const variants = [...textVariants(line), ...(decoded === undefined ? [] : [decoded])]
	if (variants.some((value) => CLI_THEN_OPERATOR.test(value)))
		return '`mcp approve` or `acp --desktop`'
	if (variants.some((value) => CLI_THEN_SEND.test(value))) return '`send` or `schedule say`'
	return null
}

/** A shell or interpreter with no script and no `-c` text: it reads the program from standard input. */
function readsProgramFromStdin(command: ShellCommand): boolean {
	const own = command.words.slice(command.assignments)
	const head = own[0]
	if (!head || head.expands) return false
	if (
		!/^(?:sh|bash|dash|zsh|ksh|ash|mksh|fish|csh|tcsh|python[0-9.]*|node|nodejs|perl|ruby|php|lua|tclsh)$/.test(
			commandName(head.value),
		)
	)
		return false
	const rest = own.slice(1).map((word) => word.value)
	if (rest.some((value) => /^-[a-z]*[ceE]/.test(value) && !value.startsWith('--'))) return false
	// `node --version`, `python -V`, `bash --help` print and exit; they read nothing.
	if (rest.some((value) => /^(?:--version|--help|-[vVh]|-version)$/.test(value))) return false
	const operands = rest.filter((value) => !value.startsWith('-') || value === '-')
	return (
		operands.length === 0 ||
		operands.every((value) => /^(?:-|\/dev\/stdin|\/proc\/self\/fd\/0)$/.test(value))
	)
}

/** Interpreters that run a program given as an argument. */
const INLINE_CODE =
	/^(?:python[0-9.]*|pypy[0-9.]*|node|nodejs|bun|deno|perl[0-9.]*|ruby|php[0-9.]*|lua[0-9.]*|tclsh)$/
const SPAWNS =
	/\b(?:system|exec[a-z]*|popen|spawn[a-z]*|subprocess|child_process|posix_spawn|shell_exec|passthru|proc_open|fork)\b|`/
const WRITES = /\b(?:open|writefile[a-z]*|write|file_put_contents|puts|print)\b|>/
const BUILDS =
	/["']\s*(?:\+|\.|%|\*)\s*["']|["']\s+["']|\bchr\(|fromcharcode|\.format\(|\.join\(|\bf["']|\$\{|#\{|%s|%[0-9]*[sd]|\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|\\[0-7]{3}|fromhex|base64|atob|\bdecode\(|\beval\(|\bexec\(|getattr\(|__import__|\bpack\(|\bsprintf\(|\+=|\bn=|\$[a-z_]|\w\s*\+\s*["']|["']\s*\+\s*\w/i

/** The inline program itself: the word after `-c`/`-e`/`-E`/`--eval`/`-pe`; what follows it is argv, not code. */
function inlineCodeText(own: readonly ShellWord[]): string {
	const flag = own.findIndex(
		(word, index) => index > 0 && /^(?:-[a-zA-Z]*[ceE]|-p[eE]?|--eval|--print)$/.test(word.value),
	)
	const code = flag > 0 ? own[flag + 1] : undefined
	if (code) return code.value
	return own
		.slice(1)
		.map((word) => word.value)
		.join(' ')
}

/** Text a spawn call may be handed that only passes the environment on or loads a module by path: not a command. */
const BENIGN_RUNTIME_USE =
	/\benv\s*[:=]\s*(?:process\.env|os\.environ(?:\.copy\(\))?|\{\s*\.\.\.process\.env\s*\})|\brequire\(\s*process\.argv\[\d+\]\s*\)|\bimport\(\s*process\.argv\[\d+\]\s*\)/g
/** Code that empties the child's environment, drops the session marker, or starts it outside the session's process tree. */
const LEAVES_SESSION =
	/\benv\s*[:=]\s*(?:\{(?!\s*\.\.\.process\.env)|dict\(|none\b)|\bdelete\s+process\.env|\.pop\(\s*["']namzu_|\bdetached\s*[:=]\s*(?:true|1)|\bsetsid\b|start_new_session|preexec_fn|\bdaemon\b|\bnohup\b|namzu_started_by_session/
const RUNTIME_SOURCE =
	/\b(?:process\.argv|process\.env|sys\.argv|os\.environ|environ|getenv|argv|input|raw_input|stdin|readline|readfile|readfilesync|fetch|urlopen|http|https|request)\b|\$(?:argv|env)\b|\bENV\[|\bARGV\b|\$\{?[a-z_@0-9]/i

/**
 * Inline code that spawns a process is a literal command when every string it hands the spawn is written
 * in the code. Argv, the environment, stdin, fetched text or a variable put the command in the caller's hands.
 */
function takesCommandFromRuntime(code: string): boolean {
	if (LEAVES_SESSION.test(code)) return true
	if (/namzu/i.test(code) && /\b(?:send|approve|--desktop|acp)\b|\bschedule\W{1,8}say\b/.test(code))
		return true
	return RUNTIME_SOURCE.test(code.replace(BENIGN_RUNTIME_USE, ' '))
}

/**
 * Code an interpreter is handed on the line (`python3 -c`, `node -e`, `perl -e`, `ruby -e`) that builds
 * a string and spawns a process with it, or builds a string and writes a file that a shell then runs.
 * What it spawns is computed, so the line cannot say it is not the CLI.
 */
function inlineCodeBuildsCommand(commands: readonly ShellCommand[]): string | null {
	const why = 'it hands an interpreter code that builds a command and runs it'
	for (const command of commands) {
		const own = command.words.slice(command.assignments)
		const head = own[0]
		if (!head || head.expands || !INLINE_CODE.test(commandName(head.value))) continue
		const code = lower(inlineCodeText(own))
		if (SPAWNS.test(code) && takesCommandFromRuntime(code)) return why
		if (!BUILDS.test(code)) continue
		if (SPAWNS.test(code)) return why
		if (
			WRITES.test(code) &&
			commands.some((other) => {
				if (other === command) return false
				const name = commandName(other.words[other.assignments]?.value ?? '')
				return (
					/^(?:sh|bash|dash|zsh|ksh|ash|source|\.|exec|python[0-9.]*|node|perl|ruby|make)$/.test(
						name,
					) || /[/\\]/.test(name)
				)
			})
		)
			return why
	}
	return null
}

/** A command that fills the positional parameters or an array the line then forwards (`set -- send x`, `read -a a`, `a=(…)`). */
function setsPositionalArguments(command: ShellCommand): boolean {
	const words = command.words
	const own = words.slice(command.assignments)
	if (
		words
			.slice(0, command.assignments)
			.some((word) => /^[A-Za-z_][A-Za-z0-9_]*\+?=\(/.test(word.value))
	)
		return true
	const name = own[0] ? commandName(own[0].value) : ''
	if (name === 'set')
		return own.slice(1).some((word) => word.value === '--' || !word.value.startsWith('-'))
	if (['mapfile', 'readarray'].includes(name)) return true
	if (name === 'read') return own.slice(1).some((word) => /^-[a-zA-Z]*a/.test(word.value))
	if (name === 'printf') return own.slice(1).some((word) => word.value === '-v')
	return own.some((word) => /^[A-Za-z_][A-Za-z0-9_]*\+?=\(/.test(word.value))
}

/**
 * Whether a command hands its standard input to git or gh as the text of a message: `git commit -F -`,
 * `git tag -F -`, `gh pr create --body-file -`, `gh pr edit` and `gh issue create` the same. The program
 * is `git` or `gh` spelled plainly; every other word of the command is still read as it always is.
 */
function readsMessageFromStdin(command: ShellCommand): boolean {
	const own = command.words.slice(command.assignments)
	const head = own[0]
	if (!head || head.expands || (head.value !== 'git' && head.value !== 'gh')) return false
	const rest = own.slice(1)
	if (rest.some((word) => word.expands)) return false
	const values = rest.map((word) => word.value)
	const stdinFlag = (flags: readonly string[]) =>
		values.some(
			(value, index) =>
				(flags.includes(value) && values[index + 1] === '-') ||
				flags.some((flag) => value === `${flag}=-` || (flag.length === 2 && value === `${flag}-`)),
		)
	if (head.value === 'git') {
		// `git -C dir -c key=value commit`: the options git takes before its verb.
		let at = 0
		while (values[at] === '-C' || values[at] === '-c') at += 2
		if (values[at] !== 'commit' && values[at] !== 'tag') return false
		return stdinFlag(['-F', '--file'])
	}
	const verb = `${values[0] ?? ''} ${values[1] ?? ''}`
	if (verb !== 'pr create' && verb !== 'pr edit' && verb !== 'issue create') return false
	return stdinFlag(['-F', '--body-file'])
}

/**
 * The line without the here-document bodies that are only text: a body a command writes to a file
 * (`cat > make.py <<'PY' … PY`), and a body in a quoted here-document that `git commit -F -` and its kin
 * read as a message. Such a body is the file's or the message's content, not a command the line runs:
 * what it mentions is for the person who is asked about the line to read, not a reason to refuse the
 * line as if it ran the CLI itself. A quoted delimiter means nothing in the body is expanded; an
 * unquoted one keeps its body in the reading. A message body that occurs twice in the line is left in, since
 * the second copy might be a command and the text cannot say which was the here-document.
 */
function withoutWrittenHeredocs(line: string, commands: readonly ShellCommand[]): string {
	let text = line
	for (const [index, command] of commands.entries()) {
		// A body is a file's content only for a program that copies its input out: `cat > f`, `tee f`. A shell
		// or interpreter with its output redirected (`sh > /dev/null <<'EOF'`) still runs what it reads.
		const program = commandName(command.words[command.assignments]?.value ?? '')
		const last = index === commands.length - 1 && command.origin === 'line'
		const writes =
			(program === 'cat' && catWritesToFile(command, commands, last, line)) ||
			(program === 'tee' && teeEndsHere(command, last, line))
		const message = readsMessageFromStdin(command)
		if (!writes && !message) continue
		for (const redirection of command.redirections) {
			if (!/^<<-?$/.test(redirection.operator) || !redirection.body) continue
			// A message body is text only when nothing in it is expanded.
			if (!writes && !redirection.target.quoted) continue
			if (!writes && text.indexOf(redirection.body) !== text.lastIndexOf(redirection.body)) continue
			text = text.replace(redirection.body, '')
		}
	}
	return text
}

/** A word that is a process substitution (`>(sh)`, `<(x)`), which hands what it is given to another program. */
function isProcessSubstitution(word: ShellWord): boolean {
	return /^[<>]\(/.test(word.value)
}

/**
 * A target that may name something other than the file it reads as: a substitution, a process
 * substitution, or a variable the line itself sets (a variable the environment holds names a place the
 * person chose, as `$SCRATCH/make.py` does).
 */
function mayNameAStream(word: ShellWord, line: string): boolean {
	if (word.substitutes || isProcessSubstitution(word) || word.text.includes('`')) return true
	return [...word.text.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].some(([, name]) =>
		new RegExp(
			`(?:^|[^A-Za-z0-9_])${name}[+]?=|\\b(?:read|printf\\s+-v|declare|typeset|local|export)\\b[^\\n;&|]*\\b${name}\\b`,
		).test(line),
	)
}

/** A path that is a stream or a process's descriptor rather than a file: writing it hands the bytes on. */
function isStreamPath(value: string): boolean {
	const path = posix.normalize(value.replace(/\/{2,}/g, '/'))
	return /^\/(?:dev|proc)(?:\/|$)/.test(path) || /^(?:\.\.\/)+(?:dev|proc)\//.test(path)
}

/** The redirections that send a command's standard output to a plain `>`, `>>` or `>|` target, and whether any other kind also moves it. */
function standardOutputRedirections(command: ShellCommand): {
	files: ShellCommand['redirections']
	other: boolean
} {
	const outputs = command.redirections.filter(
		(r) => (r.fd === undefined || r.fd === '1') && /^(?:&?>>?|>\||>&|<>)$/.test(r.operator),
	)
	const files = outputs.filter((r) => /^(?:&?>>?|>\|)$/.test(r.operator))
	return { files, other: files.length !== outputs.length }
}

/**
 * Whether `cat` here puts its input into a file nothing else reads off the line: every redirection of its
 * standard output names a plain file, none is a stream (`/dev/stdout`, `/dev/fd/1`, `/proc/self/fd/1`), a
 * duplicate of another descriptor or a process substitution, and a relative name is not read against a
 * folder the line moved into. A `cat` that is the line's last command has no reader after it, so its
 * output goes to the person whatever it names.
 */
function catWritesToFile(
	command: ShellCommand,
	commands: readonly ShellCommand[],
	last: boolean,
	line: string,
): boolean {
	const { files, other } = standardOutputRedirections(command)
	if (files.length === 0 || other) return false
	if (command.words.some(isProcessSubstitution)) return false
	if (files.some((r) => mayNameAStream(r.target, line))) return false
	if (last) return true
	const moves = commands.some((other) =>
		/^(?:cd|pushd|chdir|popd)$/.test(commandName(other.words[other.assignments]?.value ?? '')),
	)
	return files.every((r) => {
		const value = r.target.value
		if (isStreamPath(value)) return false
		return !(moves && !/^[/~$]/.test(value))
	})
}

/**
 * Whether `tee` here ends what it reads: it also writes its input to its own standard output, so a body is
 * only text when nothing on the line can take that output (a pipe, a group, a process substitution): the
 * `tee` is the line's last command, or its output goes to a plain file.
 */
function teeEndsHere(command: ShellCommand, last: boolean, line: string): boolean {
	if (command.words.some(isProcessSubstitution)) return false
	const { files, other } = standardOutputRedirections(command)
	if (other) return false
	if (files.length > 0)
		return files.every((r) => !mayNameAStream(r.target, line) && !isStreamPath(r.target.value))
	return last
}

/**
 * What the reading of one line found. `visible` is a reason the line, read plainly, runs a person-only
 * command (the CLI and its verb are on the line as words); `unread` is a reason the reader cannot see
 * what the line runs (text a program builds, a name left to runtime, a script the line writes and runs).
 * Either, both or neither may be present: a line with `visible` is refused, and one with only `unread`
 * is a question for a person.
 */
export interface LineReading {
	readonly visible: string | null
	readonly unread: string | null
}

/**
 * The reasons that name a person-only command in plain sight. Every other reason is a line the reader
 * cannot see through.
 */
const VISIBLE_REASON =
	/^(?:a variable it sets: )?(?:the authorization gate cannot verify|it runs `namzu |it hands a program the words `namzu |it clears the session marker|it links or copies the CLI|it aliases the CLI|it holds the CLI and a person-only command|the command line names a person-only CLI command)/

/** Why the line runs `namzu send`, or null. */
export function findSendInLine(line: string, dialect: ShellDialect = 'sh'): string | null {
	const reading = readSendLine(line, dialect)
	return reading.visible ?? reading.unread
}

/** Reads a line for the person-only commands and says whether they are in plain sight or hidden. */
export function readSendLine(
	line: string,
	dialect: ShellDialect = 'sh',
	language?: 'powershell',
): LineReading {
	if (language === 'powershell') return readPowerShell(line)
	let visible: string | null = null
	let unread: string | null = null
	scanSendLine(line, dialect, (why) => {
		if (VISIBLE_REASON.test(why)) visible ??= why
		else unread ??= why
	})
	// The CLI and a person-only verb are among the line's own words, whatever hands them on (`echo namzu send x | sh`,
	// text written in pieces): that is the command in plain sight, only not as a program the line runs itself.
	if (visible === null && unread !== null && unreadOperation(dataLessLine(line, dialect)) !== null)
		visible = UNREAD_COMMAND_REASON
	return { visible, unread }
}

/**
 * A line the `powershell` tool runs: read as PowerShell, not as `cmd`. A line that spells a person-only
 * command out is `visible`; one that builds the program or its verb from variables, `+`, `-f`, `-join`, a
 * splat, `&`, `Invoke-Expression`, `Start-Process` or a script is `unread`, a question for a person.
 */
function readPowerShell(line: string): LineReading {
	let visible: string | null = null
	let unread: string | null = null
	if (ENCODED_SHELL.test(line)) unread = 'it hands a shell encoded text'
	const reading = readPowerShellSendLine(line, readSendLine)
	visible = reading.visible
	unread ??= reading.unread
	return { visible, unread }
}

/** A word as a path: quotes and a leading `./` and a trailing `/` dropped. */
function pathOf(value: string): string {
	return value
		.replace(/["']/g, '')
		.replace(/^(?:\.\/)+/, '')
		.replace(/\/+$/, '')
}

/** Programs that run one of their arguments as a program or script. */
const LAUNCHERS =
	/^(?:node|nodejs|bun|deno|tsx|npx|sh|bash|dash|zsh|ksh|fish|python[0-9.]*|perl|ruby|php|env|exec|command|xargs|time|sudo|doas|nohup|setsid|timeout|nice|stdbuf|eval|source|\.|busybox|wine|java|lua|cmd|powershell|pwsh|start|explorer)$/

const GLOB_OR_EXPANSION = /[*?[$`]/

/** Programs that copy bytes from one place to another; a copy of the CLI made by one is a name for it. */
const COPY_VERBS = ['ln', 'link', 'cp', 'install', 'hash', 'mv', 'rsync', 'dd', 'cat']

/** What a copy-like command reads and where it puts it. `directory` marks a target that is a folder or has no name of its own. */
interface CopyShape {
	readonly sources: readonly ShellWord[]
	readonly target: ShellWord | undefined
	readonly directory: boolean
}

/**
 * The sources and the target of a command that copies, links or moves a file, or null for any other
 * command. `cat` and `dd` copy only when they write (`cat a > b`, `dd if=a of=b`).
 */
function copyShape(command: ShellCommand): CopyShape | null {
	const own = command.words.slice(command.assignments)
	const name = own[0] ? commandName(own[0].value) : ''
	if (!COPY_VERBS.includes(name)) return null
	// Standard output into a file: not `2>/dev/null`, a descriptor of its own, or a stream.
	const written = command.redirections.find(
		(r) =>
			/^(?:&?>>?|>\|)$/.test(r.operator) &&
			(r.fd === undefined || r.fd === '1') &&
			!/^\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)$/.test(r.target.value),
	)?.target
	if (name === 'cat') {
		const sources = own.slice(1).filter((word) => !word.value.startsWith('-'))
		return written && sources.length > 0 ? { sources, target: written, directory: false } : null
	}
	if (name === 'dd') {
		const part = (key: string) =>
			own
				.filter((word) => word.value.startsWith(key))
				.map((word) => ({ ...word, value: word.value.slice(key.length) }))
		const sources = part('if=')
		const target = part('of=')[0] ?? written
		return sources.length > 0 ? { sources, target, directory: target === undefined } : null
	}
	const args = own.slice(1).map((word) => word.value)
	const flagAt = args.findIndex((a) => a === '-t' || a.startsWith('--target-directory'))
	const operands = own.slice(1).filter((word) => !word.value.startsWith('-'))
	if (flagAt >= 0) {
		// `-t DIR`: DIR is the target and every other operand is a source.
		const dir = own.slice(1)[flagAt + 1]
		return { sources: operands.filter((word) => word !== dir), target: dir, directory: true }
	}
	if (operands.length < 2) return { sources: operands, target: undefined, directory: true }
	const target = operands[operands.length - 1] as ShellWord
	const path = pathOf(target.value)
	const directory =
		path === '' || path === '.' || /\/\.{0,2}$/.test(path) || /^\$\{?\w+\}?$/.test(path)
	return { sources: operands.slice(0, -1), target, directory }
}

/**
 * Whether a command on the line other than the copy itself runs what a copy or link made, or a name made
 * from it. The copy's target is its last word (or the word after `-t`); a later word equal to it, under it, or
 * ending in the same file name runs it, and so does a move, copy or link of it to a new name. A target that
 * is a directory or has no name of its own (`"$M/"`, `.`, a lone `ln -s` source) is run by any later path or
 * expanding program name. Any later word that is a person-only verb (`send`, `schedule say`, `mcp approve`,
 * `acp --desktop`) counts as well, and so does a program name that expands or ends in an expansion.
 */
function runsTheAliasTarget(
	commands: ShellLexResult['commands'],
	aliasKinds: readonly (string | null)[],
): boolean {
	const targets: string[] = []
	let unnamed = false
	const shapes = commands.map(copyShape)
	const addTarget = (shape: CopyShape) => {
		const path = shape.target ? pathOf(shape.target.value) : ''
		if (shape.directory || path === '' || path === '.') unnamed = true
		else targets.push(path)
	}
	// A copy whose source can hold the CLI makes a target.
	for (const [index, shape] of shapes.entries())
		if (shape && aliasKinds[index] !== null) addTarget(shape)
	const others = commands.filter((_, index) => shapes[index] === null)
	const base = (path: string) => path.slice(path.lastIndexOf('/') + 1)
	// A Windows launcher finds `t.cmd` by `t`.
	const stem = (path: string) => base(path).replace(/\.(?:exe|cmd|bat|ps1)$/i, '')
	const related = (value: string): boolean => {
		const path = pathOf(value)
		if (path === '') return false
		return targets.some(
			(target) =>
				path === target ||
				path.startsWith(`${target}/`) ||
				(stem(target) !== '' && stem(path) === stem(target)),
		)
	}
	// A copy, move or link of the target to another name makes that name a target too, and so does a copy
	// of that copy: its source does not name the CLI, but it is the file the first copy made.
	for (let pass = 0; pass < 4; pass++) {
		for (const [index, shape] of shapes.entries()) {
			if (!shape?.target || aliasKinds[index] !== null) continue
			if (shape.sources.some((w) => related(w.value) || GLOB_OR_EXPANSION.test(w.value))) {
				const path = pathOf(shape.target.value)
				if (path !== '' && !targets.includes(path)) targets.push(path)
			}
		}
	}
	for (const command of others) {
		const own = command.words.slice(command.assignments)
		if (own[0] && commandName(own[0].value) === 'rename') {
			const args = own.slice(1).filter((w) => !w.value.startsWith('-'))
			if (args.length >= 2 && args.slice(0, -1).some((w) => related(w.value)))
				targets.push(pathOf(args[args.length - 1]?.value ?? ''))
		}
	}
	const person = (words: string[]) =>
		words.includes('send') ||
		(words.includes('schedule') && words.includes('say')) ||
		(words.includes('mcp') && words.includes('approve')) ||
		(words.includes('acp') && words.some((w) => /--desktop/.test(w)))
	// `command /tmp/t …` and `builtin /tmp/t …` run what they are handed; a lookup (`command -v x`) runs nothing.
	const runners = others.map((command) => {
		const own = command.words.slice(command.assignments)
		const first = own[0] ? commandName(own[0].value) : ''
		if (
			(first === 'command' || first === 'builtin') &&
			!own.slice(1).some((w) => /^-[a-zA-Z]*[vV]/.test(w.value))
		) {
			const inner = effectiveCommand(command)
			if (inner.word) return [inner.word, ...inner.rest]
		}
		return own
	})
	return runners.some((own) => {
		if (own.length === 0) return false
		const values = own.map((w) => pathOf(w.value))
		if (person(values)) return true
		const name = commandName(own[0]?.value ?? '')
		if (BENIGN_HEADS.has(name)) return false
		// The copy is run when it is the program, or is handed to a program that runs its argument. `mkdir`,
		// `rm`, `ls` and the like only name it.
		if (related(own[0]?.value ?? '')) return true
		if (LAUNCHERS.test(name) && own.slice(1).some((w) => related(w.value))) return true
		const head = pathOf(own[0]?.value ?? '')
		const tail = base(head)
		if (own[0]?.expands && (tail === '' || /[$`]/.test(tail))) return true
		return unnamed && head.includes('/')
	})
}

/** The line with the bodies of files it writes by here-document left out, for the reading of its own words. */
function dataLessLine(line: string, dialect: ShellDialect): string {
	if (dialect === 'cmd') return line
	try {
		const commands = lexShellCommandLine(line, {
			dialect: dialect === 'bash' ? 'bash' : 'sh',
		}).commands
		return withoutWrittenHeredocs(line, commands)
	} catch {
		return line
	}
}

function scanSendLine(line: string, dialect: ShellDialect, report: (why: string) => void): void {
	// An encoded PowerShell command hides its text in every dialect, `cmd` included.
	if (ENCODED_SHELL.test(line)) report('it hands a shell encoded text')
	if (dialect === 'cmd') {
		// `cmd` carries on a caret (`s^end`), a variable set earlier on the line (`set A=send& namzu %A%`)
		// and runs in any order, so the words are read with those undone and in either order.
		let plain = lower(line).replace(/\^/g, '').replace(/["'`]/g, '')
		// `%COMSPEC:~0,1%`, `%x:a=b%`: a variable cut or rewritten spells any letters, so the name is not on the line.
		if (/[%!][^%!\s]*:(?:~[-0-9]|[^%!\s=]*=)[^%!]*[%!]/.test(plain)) {
			report('the command line builds words from pieces of variables')
			return
		}
		// `set A=end& namzu s%A%`: a variable set on the line is read as its value.
		for (const [, name, value] of plain.matchAll(/\bset\s+(?:\/a\s+)?([a-z0-9_]+)=([^&|\r\n]*)/g))
			plain = plain
				.split(`%${name}%`)
				.join(value ?? '')
				.split(`!${name}!`)
				.join(value ?? '')
		const cli =
			/(?:^|[^a-z0-9_.-])(?:namzu(?:\.(?:exe|cmd|bat|ps1))?|@namzu\/cli|bin\.[cm]?js)(?![a-z0-9_-])/
		const word = (name: string) => new RegExp(`(?:^|[^a-z0-9_.-])${name}(?![a-z0-9_-])`).test(plain)
		const operator =
			word('send') ||
			(word('schedule') && word('say')) ||
			(word('mcp') && word('approve')) ||
			(word('acp') && /--desktop/.test(plain))
		if (cli.test(plain) && operator) report('the command line names a person-only CLI command')
		else if (unreadOperation(line)) report(UNREAD_COMMAND_REASON)
		else {
			// A PowerShell line reached through `powershell -Command …` or a `cmd` shell: read as PowerShell.
			const reading = readPowerShellSendLine(line, readSendLine)
			if (reading.visible !== null) report(reading.visible)
			if (reading.unread !== null) report(reading.unread)
		}
		return
	}
	const dialects: readonly ('bash' | 'sh')[] = dialect === 'bash' ? ['bash'] : ['sh', 'bash']
	const readings: ShellLexResult[] = dialects.map((d) => lexShellCommandLine(line, { dialect: d }))
	let unaccounted = false
	let obscured: string | null | undefined
	let wroteFiles = false
	const bare = dataLessLine(line, dialect)
	// An alias, a function or a disabled builtin can make `echo` or `git` something else: the strict reading stays.
	const redefines =
		/\b(?:alias|enable|function|trap|unalias)\b|\b(?:echo|printf|git)\s*\(\s*\)/.test(bare)
	const narrow = !mentionsCli(bare) && !redefines
	// A pipe or a process substitution hands what `echo` prints to another program, which may run it.
	const piped =
		/[<>]\(/.test(bare) ||
		// A group, loop or condition with a redirection of its own sends what `echo` prints to a file.
		/(?:[})]|\b(?:done|fi|esac))\s*\d*(?:&>|>>?|>\|)/.test(bare) ||
		/\bexec\b[^;&|\n]*[<>]/.test(bare) ||
		/(?:^|[^|])\|(?!\|)/.test(bare.replace(/\|\|/g, ' '))
	for (const [index, reading] of readings.entries()) {
		const shell = dialects[index] ?? 'sh'
		const written = writtenNames(reading.commands)
		// A group, loop or condition with a redirection of its own (`{ echo "$x"; } > s.sh`) writes a file too.
		for (const [, quoted, single, plain] of bare.matchAll(
			/(?:[})]|\b(?:done|fi|esac))\s*\d*(?:&>|>>?|>\|)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|<>()]+))/g,
		)) {
			const name = lower(quoted ?? single ?? plain ?? '')
			if (name !== '' && !/^\/dev\/(?:null|stdout|stderr|tty)$/.test(name)) {
				// A log nothing on the line names, runs or reads at start is only a log: the line writes it and stops.
				const base = commandName(name)
				const named = reading.commands.some((command) =>
					command.words.some(
						(word) => lower(word.value).includes(base) || couldNameFile(word.value, base),
					),
				)
				const special =
					STARTUP_FILES.test(base) ||
					HOOK_FILE_NAME.test(`path:${name}`) ||
					HOOK_OR_GIT_PATH.test(name)
				if (named || special) {
					for (const entry of [base, `path:${name}`, 'text:']) written.add(entry)
				}
			}
		}
		const context = lineContext(reading.commands, narrow)
		if (written.size > 0) wroteFiles = true
		// A link or copy of the CLI under another name, with something else run on the same line.
		const assigned = new Set<string>(
			[
				...line.matchAll(
					/(?:^|[\s;&|(])(?:export\s+|declare\s+(?:-x\s+)?|local\s+)?(NAMZU_[A-Z0-9_]*)\+?=/g,
				),
			].map((m) => m[1] ?? ''),
		)
		// A copy, move or link whose source can hold the CLI: the target is then a name for it.
		const aliasKinds = reading.commands.map((command) => {
			const shape = copyShape(command)
			if (!shape) return null
			const kinds = [...shape.sources, ...(shape.target ? [shape.target] : [])].map((w) =>
				namesCliForAlias(w, assigned),
			)
			// A destination that only expands (`run$v/x.js`) is a place, not a source that can hold the CLI.
			const fromSources = shape.sources.map((w) => namesCliForAlias(w, assigned))
			return kinds.includes('strong') ? 'strong' : fromSources.includes('soft') ? 'soft' : null
		})
		const aliasing = aliasKinds.some((kind) => kind !== null)
		if (aliasing) {
			const runsOther = reading.commands.some((command) => {
				if (copyShape(command) !== null) return false
				const own = command.words.slice(command.assignments)
				const name = own[0] ? commandName(own[0].value) : ''
				let head = own[0] as ShellWord | undefined
				let program = name
				// `command /tmp/t send hi` runs what it is handed; the builtin is no reason to look away. A
				// lookup (`command -v x`) runs nothing.
				if (
					(name === 'command' || name === 'builtin') &&
					!own.slice(1).some((w) => /^-[a-zA-Z]*[vV]/.test(w.value))
				) {
					const inner = effectiveCommand(command)
					if (inner.word) {
						head = inner.word
						program = inner.name
					}
				}
				// A path under another `@namzu/<pkg>` is no longer the CLI itself once a link or copy has been made there.
				return (
					own.length > 0 &&
					head !== undefined &&
					!BENIGN_HEADS.has(program) &&
					(!namesCliItself(head) || /@namzu[/\\](?!cli(?![a-z0-9_]))/i.test(head.value))
				)
			})
			// A word that only expands (`cp "$D/pkg" node_modules/x && node t.mjs`) may or may not hold the CLI. It
			// counts only when something else on the line runs the copy or a name made from it, or is handed a
			// person-only verb; a word that spells the CLI counts as it always did.
			const soft = !aliasKinds.includes('strong')
			if (runsOther && (!soft || runsTheAliasTarget(reading.commands, aliasKinds)))
				report('it links or copies the CLI under another name and runs something on the same line')
		}
		// A function whose body runs a variable (`n() { "$B" "$@"; }`) is a name for whatever the variable
		// holds: a call to it that hands words from a variable, or a person-only verb, is that program run.
		if (reading.reasons.includes('function definition')) {
			const wraps = reading.commands.some((command) => {
				const own = command.words.slice(command.assignments)
				return (
					own[0]?.expands === true &&
					!FORWARDED.test(own[0].value) &&
					own.slice(1).some((word) => FORWARDED.test(word.value))
				)
			})
			const functions = new Set(
				[
					...line.matchAll(
						/(?:\bfunction\s+([A-Za-z_][\w.:-]*)|(?:^|[\s;&|(])([A-Za-z_][\w.:-]*)\s*\(\s*\))/g,
					),
				].map((m) => m[1] ?? m[2] ?? ''),
			)
			if (wraps)
				for (const command of reading.commands) {
					const own = command.words.slice(command.assignments)
					const [head, ...rest] = own
					if (
						head &&
						!head.expands &&
						functions.has(head.value) &&
						(rest.some((word) => word.expands) || handsGuardedVerb(rest))
					)
						report(DYNAMIC_COMMAND)
				}
		}
		const setsArguments = reading.commands.some(setsPositionalArguments)
		for (const command of reading.commands) {
			const found = runsSend(command, shell, 0, setsArguments)
			if (found !== null) report(found)
			const own = command.words.slice(command.assignments)
			const headName = own[0] ? commandName(own[0].value) : ''
			// An environment variable a program runs as a command (`PAGER='namzu send …' git log`, `EDITOR=…`).
			if (!TEXT_ONLY_HEADS.has(headName) || TEXT_HEADS_THAT_RUN.has(headName)) {
				for (const assignment of command.words.slice(0, command.assignments)) {
					const handed =
						argumentsRunOperation([assignment], false) ??
						(unreadOperation(assignment.value)
							? 'it holds the CLI and a person-only command'
							: null)
					if (handed !== null) report(`a variable it sets: ${handed}`)
				}
			}
			// A command whose own program is the CLI was read by `runsSend`; any other is read by what it is handed.
			const runsCliItself = commandName(own[0]?.value ?? '') === 'namzu'
			if (
				own.length > 1 &&
				!runsCliItself &&
				(!TEXT_ONLY_HEADS.has(headName) || TEXT_HEADS_THAT_RUN.has(headName)) &&
				!handsOnlyText(command, shell)
			) {
				const handed = argumentsRunOperation(
					handedWords(headName, own.slice(1)),
					TEXT_HEADS_THAT_RUN.has(headName) || headName === 'gh',
					DEBUGGERS.has(headName),
				)
				if (handed !== null) report(handed)
			}
			// A command handed to git or ripgrep through a word whose value is only known at run time
			// (`git rebase -x $RUN`, `rg --pre "$P"`) cannot be read: it is asked about.
			if (
				(headName === 'git' || headName === 'rg' || headName === 'ag') &&
				handsUnknownCommand(headName, own.slice(1))
			)
				report('it hands a program a command that is only known at run time')
			if (runsUnreadText(command, shell, written, context)) unaccounted = true
		}
		if (reading.opaque) unaccounted = true
		const runner = (command: ShellCommand) =>
			!DECODER_HEADS.has(commandName(command.words[command.assignments]?.value ?? '')) &&
			runsUnreadText(command, shell, written, context)
		if (reading.commands.some(runner))
			obscured ??= obscuredText(reading.commands, written, narrow && !piped)
		// A command word that is itself a substitution, or a variable the line filled from one, runs text the line
		// does not spell (`$(echo "$x")`, `c=$(echo "$x"); $c hi`).
		const filled = new Set<string>()
		for (const command of reading.commands)
			for (const word of command.words.slice(0, command.assignments)) {
				const match = /^([A-Za-z_][A-Za-z0-9_]*)\+?=.*(?:\$\(|`)/s.exec(word.value)
				if (match?.[1] && !onlyLocates(word.value)) filled.add(match[1])
			}
		const headBuilt = reading.commands.some((command) => {
			const head = command.words[command.assignments]?.value ?? ''
			if (/^(?:\$\(|`)/.test(head)) return !onlyLocates(head)
			const named = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(head)
			return named?.[1] !== undefined && filled.has(named[1])
		})
		if (headBuilt) report('it runs text that a decoder, an editor, an escape or a variable builds')
		const building = inlineCodeBuildsCommand(reading.commands)
		if (building !== null) report(building)
	}
	// Text a program builds is only a way to reach the CLI when the line also names it (or its install
	// path) in some reading, or feeds a decoder's output to a shell. A line that never mentions the CLI and
	// only searches, lists or reads (`ls "$(npm prefix)/bin" 2>/dev/null | grep x`) has nothing to build.
	if (unaccounted && obscured && (wroteFiles || mentionsCli(line) || feedsDecodedShell(readings)))
		report(obscured)
	if (buildsTextForShell(readings))
		report('it runs text that a decoder, an editor, an escape or a variable builds')
	if (inlineCodeDrivesCli(readings))
		report('it hands an interpreter code that loads the CLI and builds its arguments')
	if (!unaccounted) return
	const decoded = readings
		.flatMap((r) => r.commands.flatMap((c) => c.words.map((w) => lower(w.value))))
		.join(' ')
	// Text a line writes in pieces (`printf 'nam' > f; printf 'zu send' >> f`) joins into the name.
	const pieces = readings
		.flatMap((r) =>
			r.commands
				.filter((c) => TEXT_ONLY_HEADS.has(commandName(c.words[c.assignments]?.value ?? '')))
				.map((c) =>
					c.words
						.slice(c.assignments + 1)
						.map((w) => lower(w.value))
						.join(' '),
				),
		)
		.join('')
	const own = readings[0] ? withoutWrittenHeredocs(line, readings[0].commands) : line
	const unread = unreadOperation(own, decoded) ?? unreadOperation(pieces)
	if (unread) report(UNREAD_COMMAND_REASON)
	// The words are only in the body of a file the line writes and then runs: the reader cannot see what that
	// script does, so a person is asked, as for any script.
	else if (unreadOperation(line) !== null) report(UNREAD_SCRIPT_REASON)
}

/**
 * What the card says when a line is a question: the reader cannot see what the line will run, so the
 * person decides. Plain words, no rule names.
 */
export const UNREAD_ASK_REASON = "Namzu can't see what this script will run."

/**
 * What the model is told when such a line meets nobody who can answer (`exec`, `-p`, a scheduled run, a
 * subagent with no interactive parent, a client that answers no questions). One sentence it can act on.
 */
export const UNREAD_UNATTENDED_REFUSAL =
	"Namzu can't see what this line will run, so it needs a person's yes and none is here. Write the script with the write tool, then run it as its own command."

/**
 * The gate rule. A line that visibly runs a person-only command is denied; a line the reader cannot see
 * through (a script the line writes and runs, decoded or built text, a shell handed a variable) is a
 * question for a person, which no mode but `bypass`, no rule, hook or remembered answer can answer for
 * them (`personOnlyAsk`), and which is refused with {@link UNREAD_UNATTENDED_REFUSAL} when nobody can be
 * asked. A call it does not match is left to the rules after it. In `bypass` mode it decides nothing:
 * the person said yes to everything, an unreadable line included, and for a visible send the runtime
 * layers (the marker and process ancestry) are the boundary, as they are in every other mode beneath
 * this rule.
 */
export function sendFloorRule(): AuthorizationRule {
	const builtins = builtinCommandArguments()
	const read = (call: AuthorizationPredicateCall): LineReading => {
		const none: LineReading = { visible: null, unread: null }
		const argument = call.toolDef ? commandArgumentOf(call.toolDef) : builtins.get(call.toolName)
		const input = call.toolInput
		if (argument === undefined || typeof input !== 'object' || input === null) return none
		const line = (input as Record<string, unknown>)[argument]
		if (typeof line !== 'string') return none
		try {
			return readSendLine(
				line,
				call.commandDialect,
				call.toolDef?.commandLanguage === 'powershell' ? 'powershell' : undefined,
			)
		} catch {
			// A line the reader fails on is a line it cannot vouch for.
			return { visible: unreadOperation(line) ? UNREAD_COMMAND_REASON : null, unread: null }
		}
	}
	return {
		type: 'predicate',
		description: SEND_FLOOR_REASON,
		personOnlyAsk: UNREAD_UNATTENDED_REFUSAL,
		decide: (call) => {
			if (call.reviewMode === 'bypass') return null
			const reading = read(call)
			if (reading.visible !== null) return 'deny'
			return reading.unread === null ? null : 'review'
		},
		describe: (call) => {
			const { visible, unread } = read(call)
			if (visible === null) return unread === null ? null : UNREAD_ASK_REASON
			if (visible === UNREAD_COMMAND_REASON) return visible
			const reason = /mcp approve|acp --desktop/.test(visible)
				? OPERATOR_FLOOR_REASON
				: SEND_FLOOR_REASON
			return `${reason} (what matched: ${visible})`
		},
	}
}
