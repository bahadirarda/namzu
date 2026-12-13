import { existsSync, lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, sep } from 'node:path'
import {
	describeDangerousFinding,
	findDangerousCommand,
} from '../authorization/dangerous-commands.js'
import { isProtectedPath } from '../authorization/protected-paths.js'
import { isReadOnlyCommandLine } from '../authorization/readonly-commands.js'
import { type ShellReading, readShellLine, shellPathAccess } from '../authorization/shell-paths.js'
import type { CompactionConfig } from '../config/runtime.js'
import { BackgroundJobRegistry } from '../runtime/jobs/registry.js'
import { createReviewPolicy } from '../runtime/query/review-policy.js'
import { resolveNamzuHome } from '../session/home.js'
import { ensureProject } from '../session/paths.js'
import { MarkdownMemoryStore } from '../store/memory/markdown.js'
import { getBuiltinTools } from '../tools/builtins/index.js'
import { buildMemoryTools } from '../tools/memory/index.js'
import { toolset } from '../toolsets/toolset.js'
import type { Toolset } from '../toolsets/types.js'
import type {
	AuthorizationGateConfig,
	AuthorizationRule,
	GateDecision,
} from '../types/authorization/index.js'
import type { ResumeHandler } from '../types/hitl/index.js'
import type { MemoryStore } from '../types/memory/index.js'
import { type DynamicCapability, dynamicCapability } from './index.js'

/** A call the permission boundary does not settle by itself, put to the host. */
export interface LocalMachineQuestion {
	readonly tool: string
	readonly input: unknown
	/** Plain words for why the call was not simply allowed. */
	readonly reason: string
}

export interface LocalMachineOptions {
	/**
	 * Folders besides the working directory where `write`, `edit` and shell
	 * commands may change files. Relative entries resolve against the working
	 * directory.
	 */
	readonly roots?: readonly string[]
	/**
	 * What stands between the agent and the machine.
	 *
	 * - `'workspace'` (default): reads anywhere; changes only inside the working
	 *   directory and `roots`; shell commands are read through the
	 *   authorization engine, so read-only and in-workspace commands run and
	 *   destructive or out-of-workspace ones are refused with a reason. A call
	 *   the engine cannot classify (including network tools and inline code)
	 *   is refused too, unless `ask` is given.
	 * - `'allow-all'`: no gate. Every call runs.
	 */
	readonly permissions?: 'workspace' | 'allow-all'
	/**
	 * Asked about a call the boundary neither allows nor refuses outright (a
	 * shell command it cannot classify, an install, a write to a protected
	 * file). Resolve `true` to run it. A call the boundary refuses (a write
	 * outside the roots, a destructive command) is never asked about.
	 */
	readonly ask?: (question: LocalMachineQuestion) => boolean | Promise<boolean>
	/** Owner of background jobs. Default: the session id, so a job outlives the turn that started it. */
	readonly jobOwner?: 'session' | 'turn'
	/**
	 * Remembered notes (`search_memory`, `read_memory`, `save_memory`,
	 * `update_memory`, `delete_memory`). Default: Markdown files under the
	 * project's folder in the Namzu home (`NAMZU_HOME`). Pass a store of your own,
	 * or `false` for an agent that remembers nothing between runs.
	 */
	readonly memory?: MemoryStore | false
	/** Context compaction. Default {@link LOCAL_MACHINE_COMPACTION}; `false` turns it off. */
	readonly compaction?: CompactionConfig | false
}

/** The capability, plus the means to end what it started. */
export interface LocalMachineCapability extends DynamicCapability {
	/** The registry behind `job` and `wait_for_job`. */
	readonly backgroundJobs: BackgroundJobRegistry
	/** Stop every job this capability's runs started. Call it when the host is done with the agent. */
	readonly close: () => Promise<void>
}

/**
 * Compaction an agent that runs for a long time needs: the salience strategy,
 * the trigger derived from the model's own context window, stale tool output
 * cleared before anything is summarized, and the compacted history recorded.
 * It is the strategy the Namzu command line runs with.
 */
export const LOCAL_MACHINE_COMPACTION: CompactionConfig = {
	strategy: 'salience',
	circuitBreaker: true,
	recordShedHistory: true,
	resetThreshold: 0.4,
	keepRecentMessages: 6,
	clearToolResults: true,
	keepRecentToolResults: 3,
	minToolResultCharsToClear: 1_000,
	maxToolResults: 30,
	maxListSize: 25,
	keepFirstEntries: 3,
	llmVerification: false,
	llmVerificationMaxTokens: 2048,
	richStateThreshold: 15,
	convoTextBudget: 12_000,
	maxSentencesPerTurn: 5,
	maxCharsPerNote: 500,
	maxCharsPerRequirement: 300,
	maxCharsPerTask: 400,
	softTargetHeadroom: 0.05,
}

const WRITE_TOOLS: Readonly<Record<string, string>> = {
	write: 'path',
	edit: 'path',
	notebook_edit: 'notebook_path',
}
const ALWAYS_ALLOWED = [
	'job',
	'wait_for_job',
	'verify_outputs',
	'search_memory',
	'read_memory',
	'save_memory',
	'update_memory',
	'delete_memory',
]
const HARMLESS_TARGETS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty'])

/**
 * The path as the operating system would reach it: each folder component is
 * resolved before the next one is read, so `link/..` is the parent of where the
 * link leads, not the folder the link sits in. Links that point nowhere are
 * followed too, since a write through one creates its target. Whatever does not
 * exist yet is taken as written. A relative `path` starts at `base`.
 */
function canonical(path: string, base: string = process.cwd(), depth = 0): string {
	const raw = isAbsolute(path) ? path : `${base}${sep}${path}`
	let current = parse(raw).root
	for (const part of raw.slice(current.length).split(/[\\/]+/)) {
		if (part === '' || part === '.') continue
		if (part === '..') {
			current = dirname(current)
			continue
		}
		const next = join(current, part)
		try {
			current = realpathSync.native(next)
			continue
		} catch {
			// Not there, or a link to nothing.
		}
		try {
			if (depth < 40 && lstatSync(next).isSymbolicLink()) {
				current = canonical(readlinkSync(next), current, depth + 1)
				continue
			}
		} catch {
			// Not there at all.
		}
		current = next
	}
	return current
}

function within(path: string, roots: readonly string[]): boolean {
	return roots.some(
		(root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep),
	)
}

function expandHome(path: string): string {
	if (path === '~') return homedir()
	if (path.startsWith('~/')) return join(homedir(), path.slice(2))
	// `~user`, `~+`, `~-`: the shell expands them to a place this function cannot name.
	if (path.startsWith('~')) return join(sep, '~unresolved', path.slice(1))
	return path
}

interface Verdict {
	readonly decision: GateDecision
	readonly reason: string
}

function outside(path: string, roots: readonly string[]): string {
	return `${path} is outside the folders this agent may change (${roots.join(', ')}). Work inside one of them, or ask the person to widen the roots.`
}

function judgeFileWrite(
	toolName: string,
	input: unknown,
	cwd: string,
	roots: readonly string[],
): Verdict | null {
	const argument = WRITE_TOOLS[toolName]
	if (argument === undefined || typeof input !== 'object' || input === null) return null
	const written = (input as Record<string, unknown>)[argument]
	if (typeof written !== 'string' || written === '') return null
	const path = canonical(expandHome(written), cwd)
	if (!within(path, roots)) return { decision: 'deny', reason: outside(path, roots) }
	if (isProtectedPath(path) || isProtectedPath(written)) {
		return {
			decision: 'review',
			reason: `${path} is a protected file (version-control internals, credentials or tool settings); a person has to say yes.`,
		}
	}
	return { decision: 'allow', reason: `${path} is inside the working folders.` }
}

/** Programs that send data off the machine; a person has to say yes. */
const NETWORK_PROGRAMS = new Set([
	'curl',
	'wget',
	'nc',
	'ncat',
	'netcat',
	'socat',
	'ssh',
	'scp',
	'sftp',
	'rsync',
	'ftp',
	'tftp',
	'telnet',
	'gh',
	'aria2c',
	'openssl',
	'mail',
	'sendmail',
	'dig',
	'nslookup',
	'host',
	'ping',
])
/** Programs that run text they are handed as code, whatever that code does. */
const SHELL_PROGRAMS = new Set([
	'sh',
	'bash',
	'zsh',
	'dash',
	'ksh',
	'fish',
	'eval',
	'source',
	'.',
	'xargs',
	'parallel',
	// Builtins and wrappers that run text or another program the line does not show.
	'trap',
	'enable',
	'alias',
	'builtin',
	'coproc',
	'exec',
	'busybox',
	'script',
	'expect',
	'tmux',
	'screen',
	'at',
	'batch',
	'crontab',
	'systemd-run',
	'docker',
	'podman',
	'sudo',
	'doas',
	'su',
	'chroot',
	'unshare',
	'nsenter',
	'watch',
	'entr',
	'gdb',
	'lldb',
	'strace',
	'ltrace',
	// Programs with a shell escape or a command of their own.
	'dc',
	'm4',
	'ed',
	'ex',
	'vi',
	'vim',
	'nvim',
	'emacs',
	'sqlite3',
	'psql',
	'mysql',
	// Run code fetched by name.
	'npx',
	'bunx',
	'pnpx',
])
/** Programs that write wherever a patch or an archive says; what they name is inside the input, not the line. */
const INPUT_NAMED_WRITERS = new Set(['patch', 'cpio', 'pax', '7z', '7za', '7zr', 'unrar', 'unar'])
/** Package-manager subcommands that fetch and run a package, or publish one. */
const PACKAGE_RUNNERS = new Set(['publish', 'exec', 'x', 'dlx', 'init', 'create'])
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
/** Version-control subcommands that reach a remote. */
const GIT_NETWORK = new Set([
	'push',
	'remote',
	'clone',
	'fetch',
	'pull',
	'ls-remote',
	'submodule',
	'send-email',
	'send-pack',
	'fetch-pack',
])
/** Version-control subcommands that run a program the line does not name. */
const GIT_RUNNERS = new Set([
	'difftool',
	'mergetool',
	'filter-branch',
	'instaweb',
	'daemon',
	'fast-import',
	'bisect',
	'for-each-repo',
])
/** Subcommands that write files wherever they are told to. */
const GIT_WRITERS = new Set([
	'format-patch',
	'archive',
	'bundle',
	'worktree',
	'init',
	'checkout-index',
	'apply',
	'am',
])
/** Config keys that name a program git then runs. */
const GIT_PROGRAM_KEYS =
	/^(alias\.|core\.(hookspath|fsmonitor|sshcommand|pager|editor|gitproxy|askpass)|credential\.|filter\.|diff\..*(command|textconv)|merge\..*driver|sequence\.editor|gpg\.|url\.|include)/i
/** Dangerous environment variables: they load code into, or redirect, the programs that follow. */
const RISKY_ENVIRONMENT =
	/(^|[\s;&|(`{])(?:export\s+|declare\s+(?:-\w+\s+)?|typeset\s+(?:-\w+\s+)?|env\s+(?:-\S+\s+)*)?(?:PATH|LD_[A-Z_]+|DYLD_[A-Z_]+|BASH_ENV|ENV|SHELLOPTS|BASHOPTS|PROMPT_COMMAND|IFS|CDPATH|PYTHON[A-Z_]*|NODE_OPTIONS|NODE_PATH|PERL5?[A-Z]*|RUBY[A-Z]*|GCONV_PATH|HOSTALIASES|GIT_(?!AUTHOR|COMMITTER)[A-Z_]+)=/
const RISKY_ENVIRONMENT_NAMES = /\b(?:expand_aliases|unset\s+-f|command_not_found_handle)\b/
/** Interpreters: running a script file is a build or test; inline code or stdin is not readable. */
const INTERPRETERS =
	/^(python[\d.]*|node|nodejs|deno|bun|ruby|perl|php|lua|osascript|awk|gawk|mawk|nawk|Rscript|julia|groovy|tclsh|jshell|pwsh|powershell)$/
const INLINE_FLAGS = new Set([
	'eval',
	'repl',
	'-c',
	'-e',
	'-E',
	'-p',
	'-r',
	'-x',
	'-',
	'--eval',
	'--print',
	'--command',
])
/** Programs the engine reads for what they touch, or that only read what they are handed. */
const PATH_AWARE = new Set([
	'cp',
	'mv',
	'install',
	'mkdir',
	'touch',
	'rm',
	'rmdir',
	'tee',
	'truncate',
	'dd',
	'sed',
	'ln',
	'cd',
	'pushd',
	'popd',
	'git',
	'cat',
	'head',
	'tail',
	'less',
	'more',
	'grep',
	'egrep',
	'fgrep',
	'rg',
	'ls',
	'diff',
	'cmp',
	'wc',
	'file',
	'stat',
	'find',
	'echo',
	'printf',
	'test',
	'[',
	'true',
	'false',
	'readlink',
	'realpath',
	'basename',
	'dirname',
	'du',
	'df',
	'tree',
	'jq',
	'md5sum',
	'sha1sum',
	'sha256sum',
	'chmod',
	'chown',
	'chgrp',
	'chattr',
	'setfacl',
])
const SAFE_INTERPRETER_FLAGS = new Set(['-v', '-V', '--version', '-h', '--help'])
const PERMISSION_PROGRAMS = new Set(['chmod', 'chown', 'chgrp', 'chattr', 'setfacl'])

/** `-c`, `-e`, `-pe`, `-Sc`, `--eval=...`, `--print=...`: the code is on the command line. */
function inlineCode(value: string): boolean {
	if (INLINE_FLAGS.has(value)) return true
	if (/^--(eval|print|command|execute|exec)(=|$)/.test(value)) return true
	return /^-[A-Za-z]+$/.test(value) && /[ceEpx]/.test(value)
}

/** A `sed` script that writes a file (`w`, `W`, the `w` flag of `s`) or runs a command (`e`). */
const SED_WRITES_OR_RUNS = /(^|[\s;{}!\d,$/=])[wWe](\s|;|$)|\/[gpIiMm0-9]*[we](\s|;|\}|$)/

/** Why a call of the line's `git`, `sed`, `sort`, `tar` or `rg` reaches past what it appears to do. */
function toolOptionRisk(
	program: string,
	args: readonly { value: string; expands: boolean }[],
	cwd: string,
	roots: readonly string[],
): string | null {
	const values = args.map((a) => a.value)
	switch (program) {
		case 'sed':
			if (values.some((v) => v === '-f' || v === '--file' || v.startsWith('--file='))) {
				return 'sed reads its script from a file, which can write or run anything'
			}
			if (values.some((v) => SED_WRITES_OR_RUNS.test(v))) {
				return 'a sed script with a w or e command writes a file or runs a command'
			}
			return null
		case 'sort':
			return values.some((v) => v.startsWith('--compress-program'))
				? 'sort --compress-program runs a program'
				: null
		case 'rg':
			return values.some(
				(v) => v === '--pre' || v.startsWith('--pre=') || v.startsWith('--hostname-bin'),
			)
				? 'rg --pre runs a program on every file'
				: null
		case 'tar':
			return values.some(
				(v) =>
					/^--(checkpoint-action|to-command|use-compress-program|info-script|new-volume-script|rsh-command|rmt-command)/.test(
						v,
					) ||
					v === '-I' ||
					v === '-F' ||
					/^-[IF]./.test(v),
			)
				? 'tar can be told to run a program'
				: null
		case 'git':
			return gitRisk(values, cwd, roots)
		default:
			return null
	}
}

function gitRisk(values: readonly string[], cwd: string, roots: readonly string[]): string | null {
	let subcommand: string | undefined
	let rest: string[] = []
	for (let i = 0; i < values.length; i += 1) {
		const v = values[i] as string
		if (
			v === '-C' ||
			v === '-c' ||
			/^--(git-dir|work-tree|exec-path|config-env|super-prefix|namespace)(=|$)/.test(v) ||
			/^-[Cc]./.test(v)
		) {
			return 'git -C, -c, --git-dir and --work-tree change which repository or program git uses'
		}
		if (v.startsWith('-')) continue
		subcommand = v
		rest = values.slice(i + 1)
		break
	}
	if (subcommand === undefined) return null
	if (GIT_NETWORK.has(subcommand)) return `git ${subcommand} reaches another machine`
	if (GIT_RUNNERS.has(subcommand)) return `git ${subcommand} runs a program the line does not name`
	if (
		rest.some((v) =>
			/^--(output|output-directory|exec|upload-pack|receive-pack|ext-diff|prefix)(=|$)/.test(v),
		)
	) {
		return 'a git option here writes to, or runs, something the line does not show'
	}
	if (GIT_WRITERS.has(subcommand)) {
		for (const value of rest) {
			const outside = outsidePathArgument(value, cwd, roots)
			if (outside !== null)
				return `git ${subcommand} writes to ${outside}, outside the working folders`
		}
	}
	if (
		subcommand === 'grep' &&
		rest.some((v) => v === '-O' || v.startsWith('-O') || v.startsWith('--open-files-in-pager'))
	) {
		return 'git grep -O runs a program on the matches'
	}
	if (subcommand === 'rebase' && rest.some((v) => v === '-x' || v.startsWith('--exec'))) {
		return 'git --exec runs a program'
	}
	if (
		subcommand === 'config' &&
		!rest.some((v) => /^(--get|--list|-l$|--show|--name-only)/.test(v))
	) {
		const key = rest.find((v) => !v.startsWith('-'))
		if (key !== undefined && GIT_PROGRAM_KEYS.test(key)) {
			return `git config ${key} names a program git will run`
		}
		if (
			rest.some(
				(v) =>
					v === '--global' ||
					v === '--system' ||
					v === '--file' ||
					v === '-f' ||
					v === '--edit' ||
					v === '-e',
			)
		) {
			return 'git config changes settings outside this repository'
		}
	}
	return null
}

/** Why a line that passed the path check still cannot be shown to stay in the working folders. */
function unreadableRisk(
	reading: ShellReading,
	cwd: string,
	roots: readonly string[],
	afterReadOnly: boolean,
): Verdict | null {
	for (const call of reading.invocations) {
		const program = call.program
		if (!afterReadOnly) {
			if (NETWORK_PROGRAMS.has(program)) {
				return {
					decision: 'review',
					reason: `${program} can send files off this machine; a person has to say yes.`,
				}
			}
			if (INPUT_NAMED_WRITERS.has(program)) {
				return {
					decision: 'review',
					reason: `${program} writes the paths its input names, which cannot be read in advance; a person has to say yes.`,
				}
			}
			if (SHELL_PROGRAMS.has(program)) {
				return {
					decision: 'review',
					reason: `${program} runs text as commands, which cannot be read in advance; a person has to say yes.`,
				}
			}
			if (
				PACKAGE_MANAGERS.has(program) &&
				call.args.some((a) => !a.expands && PACKAGE_RUNNERS.has(a.value))
			) {
				return {
					decision: 'review',
					reason: `${program} here fetches and runs a package, or publishes one; a person has to say yes.`,
				}
			}
			const option = toolOptionRisk(program, call.args, cwd, roots)
			if (option) {
				return {
					decision: 'review',
					reason: `${option}, which cannot be read in advance; a person has to say yes.`,
				}
			}
			continue
		}
		if (INTERPRETERS.test(program)) {
			const awkLike = /awk$/.test(program)
			// No script file named, and not just asking for a version: the code comes from stdin.
			const noScript =
				!call.args.some((a) => !a.value.startsWith('-')) &&
				!call.args.every((a) => SAFE_INTERPRETER_FLAGS.has(a.value))
			if (
				awkLike ||
				noScript ||
				call.args.length === 0 ||
				call.args.some((a) => a.expands || inlineCode(a.value))
			) {
				return {
					decision: 'review',
					reason: `${program} with inline code or input from a pipe can write or send anywhere, which cannot be read in advance; a person has to say yes.`,
				}
			}
		}
		if (
			program === 'find' &&
			call.args.some((a) => ['-delete', '-fprint', '-fprintf', '-fls'].includes(a.value))
		) {
			return {
				decision: 'review',
				reason:
					'find with -delete or -fprint changes files by a rule that cannot be read in advance; a person has to say yes.',
			}
		}
		if (program === 'ln') {
			return {
				decision: 'review',
				reason:
					'ln can plant a link that leads out of the working folders; a person has to say yes.',
			}
		}
		if (PERMISSION_PROGRAMS.has(program)) {
			const targets = call.args.filter((a) => !a.value.startsWith('-'))
			// The first word is a mode or an owner for all of them but chattr's flags and setfacl's spec.
			for (const target of targets.slice(1)) {
				if (target.expands) {
					return {
						decision: 'deny',
						reason: `Refused: ${program} changes a path that is decided when the command runs (${target.value}). Name the path.`,
					}
				}
				const named = expandHome(target.value)
				const path = canonical(named, cwd)
				if (!within(path, roots))
					return { decision: 'deny', reason: `Refused: ${outside(path, roots)}` }
			}
		}
	}
	return null
}

/** The path a word names, resolved from `directory`, or null when the shell decides it at run time. */
function resolveWord(word: { value: string; expands: boolean }, base: string): string | null {
	if (word.expands) return null
	const named = expandHome(word.value)
	return canonical(named, base)
}

/** An argument that reaches for a place outside the folders: `/x`, `~/x`, `..`, `../x`, `--out=/x`. */
function outsidePathArgument(value: string, cwd: string, roots: readonly string[]): string | null {
	const optionValue = /^--?[A-Za-z][\w-]*=(.+)$/.exec(value)
	const text = optionValue ? (optionValue[1] as string) : value
	if (!/^(\/|~|\.\.(\/|$))/.test(text) && !text.includes('/../')) return null
	const named = expandHome(text)
	const path = canonical(named, cwd)
	if (within(path, roots) || HARMLESS_TARGETS.has(path)) return null
	// A bare pattern such as `/foo/d` has no folder to land in; an option value always counts.
	if (!optionValue && !existsSync(dirname(path))) return null
	return path
}

/** Subcommands that rewrite the whole work tree of a repository, not only the folder they run in. */
const GIT_TREE_WIDE = new Set([
	'reset',
	'stash',
	'merge',
	'rebase',
	'pull',
	'cherry-pick',
	'revert',
	'am',
	'switch',
	'checkout',
])

/** The folder holding `.git` above `from`, or null outside a repository. */
function gitTopLevel(from: string): string | null {
	let dir = from
	for (;;) {
		if (existsSync(join(dir, '.git'))) return dir
		const parent = dirname(dir)
		if (parent === dir) return null
		dir = parent
	}
}

/** What a line that is not read-only does beyond the paths the engine can see. */
function stagedRisk(reading: ShellReading, cwd: string, roots: readonly string[]): Verdict | null {
	// Where the shell stands after each `cd`: once it leaves the folders, no later command is readable.
	let here = cwd
	let left = false
	const written = new Set<string>()
	for (const use of shellPathAccess(reading).uses) {
		if (use.access !== 'write' || use.unresolved) continue
		const base =
			use.directory && 'relative' in use.directory ? `${cwd}${sep}${use.directory.relative}` : cwd
		const named = expandHome(use.path)
		written.add(canonical(named, base))
	}
	for (const call of reading.invocations) {
		const program = call.program
		if (program === 'chmod') {
			for (const target of call.args.slice(1)) {
				if (!target.value.startsWith('-') && !target.expands) {
					written.add(canonical(expandHome(target.value), here))
				}
			}
		}
		if (program === 'cd' || program === 'chdir' || program === 'pushd' || program === 'popd') {
			const target = call.args.find((a) => !a.value.startsWith('-'))
			const path =
				target && !target.expands && target.value !== '-' ? resolveWord(target, here) : null
			if (path === null || program === 'popd' || !within(path, roots)) left = true
			else here = path
			continue
		}
		if (left) {
			return {
				decision: 'review',
				reason:
					'The line moves the shell outside the working folders and then runs commands there; a person has to say yes.',
			}
		}
		// A file this very line wrote, then run: the code is not in the line.
		if ([...written].some((path) => basename(path) === program)) {
			return {
				decision: 'review',
				reason: `The line writes ${program} and then runs it; a person has to say yes.`,
			}
		}
		for (const arg of call.args) {
			if (arg.expands) continue
			const path = canonical(expandHome(arg.value), here)
			if (
				written.has(path) &&
				(INTERPRETERS.test(program) || program === 'make' || program === 'ruby')
			) {
				return {
					decision: 'review',
					reason: `The line writes ${arg.value} and then runs it; a person has to say yes.`,
				}
			}
		}
		if (program === 'git') {
			const subcommand = call.args.find((a) => !a.value.startsWith('-'))?.value
			const top = gitTopLevel(here)
			if (
				subcommand !== undefined &&
				GIT_TREE_WIDE.has(subcommand) &&
				top !== null &&
				!within(canonical(top), roots)
			) {
				return {
					decision: 'review',
					reason: `git ${subcommand} rewrites the whole repository at ${top}, which reaches outside the folders this agent may change; a person has to say yes.`,
				}
			}
		}
		if (PATH_AWARE.has(program)) continue
		for (const arg of call.args) {
			if (arg.expands) continue
			const outside = outsidePathArgument(arg.value, here, roots)
			if (outside !== null) {
				return {
					decision: 'review',
					reason: `${program} may change files and names ${outside}, outside the folders this agent may change; a person has to say yes.`,
				}
			}
		}
	}
	return null
}

function judgeShell(
	input: unknown,
	dialect: 'bash' | 'sh' | 'cmd',
	cwd: string,
	roots: readonly string[],
): Verdict | null {
	if (typeof input !== 'object' || input === null) return null
	const command = (input as Record<string, unknown>).command
	if (typeof command !== 'string' || command.trim() === '') return null

	const finding = findDangerousCommand(command, { dialect })
	if (finding) {
		return {
			decision: finding.tier === 'stop' ? 'deny' : 'review',
			reason: `Refused: ${describeDangerousFinding(finding)}`,
		}
	}
	if (dialect === 'cmd') {
		return {
			decision: 'review',
			reason: 'This command is for a shell the boundary cannot read; a person has to say yes.',
		}
	}
	const reading = readShellLine(command, dialect)
	if (!reading.complete) {
		return {
			decision: 'review',
			reason: 'The command line is incomplete or too dynamic to read; a person has to say yes.',
		}
	}
	if (RISKY_ENVIRONMENT.test(command) || RISKY_ENVIRONMENT_NAMES.test(command)) {
		return {
			decision: 'review',
			reason:
				'The line sets an environment variable (PATH, LD_PRELOAD, BASH_ENV, NODE_OPTIONS, a git program ...) that changes which code the next command runs; a person has to say yes.',
		}
	}
	const early = unreadableRisk(reading, cwd, roots, false)
	if (early) return early
	for (const use of shellPathAccess(reading).uses) {
		if (use.access !== 'write' || HARMLESS_TARGETS.has(use.path)) continue
		if (use.unresolved || (use.directory !== undefined && 'unknown' in use.directory)) {
			return {
				decision: 'deny',
				reason: `Refused: ${use.via} changes a path that is decided when the command runs (${use.path}), so it cannot be shown to stay inside the working folders. Name the path.`,
			}
		}
		const named = expandHome(use.path)
		const base =
			use.directory && 'relative' in use.directory ? `${cwd}${sep}${use.directory.relative}` : cwd
		const path = canonical(named, base)
		if (!within(path, roots))
			return { decision: 'deny', reason: `Refused: ${outside(path, roots)}` }
	}
	if (isReadOnlyCommandLine(command, dialect, { directory: cwd })) {
		return { decision: 'allow', reason: 'The command only reads.' }
	}
	const late = unreadableRisk(reading, cwd, roots, true) ?? stagedRisk(reading, cwd, roots)
	if (late) return late
	return { decision: 'allow', reason: 'The command changes nothing outside the working folders.' }
}

function boundary(cwd: string, roots: readonly string[]): AuthorizationGateConfig {
	const rules: AuthorizationRule[] = [
		{
			type: 'predicate',
			description: 'file changes stay inside the working folders',
			decide: (call) => judgeFileWrite(call.toolName, call.toolInput, cwd, roots)?.decision ?? null,
			describe: (call) => judgeFileWrite(call.toolName, call.toolInput, cwd, roots)?.reason ?? null,
		},
		{
			type: 'predicate',
			description: 'shell commands are read before they run',
			decide: (call) =>
				call.toolName === 'bash'
					? (judgeShell(call.toolInput, call.commandDialect, cwd, roots)?.decision ?? null)
					: null,
			describe: (call) =>
				call.toolName === 'bash'
					? (judgeShell(call.toolInput, call.commandDialect, cwd, roots)?.reason ?? null)
					: null,
		},
		{ type: 'allow_by_name', toolNames: ALWAYS_ALLOWED },
	]
	return {
		enabled: true,
		rules,
		allowReadOnlyTools: true,
		allowReadOnlyExcludeCategories: ['network'],
		denyDangerousPatterns: false,
		logDecisions: false,
	}
}

function approvals(ask: LocalMachineOptions['ask']): ResumeHandler {
	if (!ask) return createReviewPolicy({ mode: 'strict' }).handler
	return createReviewPolicy({
		mode: 'prompt',
		prompt: async (request) => {
			for (const call of request.toolCalls) {
				const yes = await ask({
					tool: call.name,
					input: call.input,
					reason: call.authorization?.reason ?? request.reason ?? 'This call needs a yes.',
				})
				if (!yes) {
					return { kind: 'reject', feedback: `The host declined ${call.name}.` }
				}
			}
			return { kind: 'approve' }
		},
	}).handler
}

/**
 * An agent that runs on this machine: it gets the abilities of the place it
 * runs, and keeps going until the work is done.
 *
 * ```ts
 * await runAgent({ provider, model, prompt, capabilities: [localMachineCapability()] })
 * ```
 *
 * What it adds to the turn:
 *
 * - the file and shell tools (`read`, `write`, `edit`, `glob`, `grep`, `bash`,
 *   `job`, `wait_for_job`, `verify_outputs`) and the memory tools;
 * - a background job registry, so `job`, `wait_for_job` and `bash
 *   run_in_background` work, with jobs owned by the session;
 * - context compaction, on, so a long job does not fill the window;
 * - a permission boundary: writes and edits only inside the working directory
 *   and `roots`; shell commands read by the authorization engine, refusing
 *   destructive commands and writes outside those folders with a plain reason.
 *
 * The boundary reads what a command line says. Lines it cannot read in
 * advance go to `ask` (refused when there is none): network tools (`curl`,
 * `nc`, `ssh`, `git push`), shells and `xargs`, interpreters given inline code
 * or a pipe (`python -c`, `node -pe`, `awk`, `perl -ne`), `find -delete`,
 * `ln`, `sed` scripts that write or run, tools told to run a program
 * (`tar --checkpoint-action`, `rg --pre`, `git -c`, `git config` of a program
 * key), environment variables that load code (`PATH`, `LD_PRELOAD`,
 * `BASH_ENV`), a script the same line wrote and then runs, a `cd` out of the
 * folders, and a path outside them handed to a program the engine cannot
 * read. Paths are followed the way the system follows them: `link/..` is the
 * parent of where the link leads. A script file the agent runs (`node build.js`, `npm test`) is allowed
 * and may do anything its code does: this is not an operating system sandbox.
 * Pair it with a `sandboxProvider` when that matters.
 */
export function localMachineCapability(options: LocalMachineOptions = {}): LocalMachineCapability {
	const backgroundJobs = new BackgroundJobRegistry()
	const owners = new Set<string>()

	const base = dynamicCapability('namzu:local-machine', async (context) => {
		const cwd = canonical(context.workingDirectory)
		const roots = [cwd, ...(options.roots ?? []).map((root) => canonical(root, cwd))]
		const owner = options.jobOwner === 'turn' ? undefined : context.sessionId
		if (owner !== undefined) owners.add(owner)

		const tools: Toolset[] = [toolset('local-machine', getBuiltinTools())]
		if (options.memory !== false) {
			const store =
				options.memory ??
				new MarkdownMemoryStore({
					directory: join(
						(await ensureProject({ home: resolveNamzuHome(), cwd })).projectDir,
						'memory',
					),
				})
			tools.push(toolset('local-machine-memory', buildMemoryTools(store)))
		}

		const gated = options.permissions !== 'allow-all'
		return {
			id: 'namzu:local-machine',
			toolsets: tools,
			runtime: {
				backgroundJobs,
				additionalDirectories: roots.slice(1),
				...(owner !== undefined ? { backgroundJobOwner: owner } : {}),
				...(options.compaction === false
					? {}
					: { compactionConfig: options.compaction ?? LOCAL_MACHINE_COMPACTION }),
				...(gated
					? {
							authorizationGate: boundary(cwd, roots),
							resumeHandler: approvals(options.ask),
						}
					: {}),
			},
		}
	})

	return Object.freeze({
		...base,
		backgroundJobs,
		close: async () => {
			for (const owner of owners) await backgroundJobs.killOwner(owner)
			owners.clear()
		},
	})
}
