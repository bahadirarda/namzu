import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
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

/** The path with links resolved as far as it exists, so a link inside a root cannot lead out of it. */
function canonical(path: string): string {
	const resolved = resolve(path)
	const tail: string[] = []
	let probe = resolved
	for (;;) {
		try {
			return join(realpathSync(probe), ...tail.reverse())
		} catch {
			const parent = dirname(probe)
			if (parent === probe) return resolved
			tail.push(probe.slice(parent.length).replace(/^[\\/]+/, ''))
			probe = parent
		}
	}
}

function within(path: string, roots: readonly string[]): boolean {
	return roots.some(
		(root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep),
	)
}

function expandHome(path: string): string {
	if (path === '~') return homedir()
	if (path.startsWith('~/')) return join(homedir(), path.slice(2))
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
	const path = canonical(isAbsolute(expandHome(written)) ? expandHome(written) : join(cwd, written))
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
])
/** Interpreters: running a script file is a build or test; inline code or stdin is not readable. */
const INTERPRETERS =
	/^(python[\d.]*|node|nodejs|deno|bun|ruby|perl|php|lua|osascript|awk|gawk|mawk|nawk)$/
const INLINE_FLAGS = new Set([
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
const PERMISSION_PROGRAMS = new Set(['chmod', 'chown', 'chgrp', 'chattr', 'setfacl'])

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
			if (SHELL_PROGRAMS.has(program)) {
				return {
					decision: 'review',
					reason: `${program} runs text as commands, which cannot be read in advance; a person has to say yes.`,
				}
			}
			if (
				program === 'git' &&
				call.args.some((a) => !a.expands && ['push', 'remote'].includes(a.value))
			) {
				return {
					decision: 'review',
					reason: 'git push sends the repository off this machine; a person has to say yes.',
				}
			}
			continue
		}
		if (INTERPRETERS.test(program)) {
			const awkLike = /awk$/.test(program)
			if (
				awkLike ||
				call.args.length === 0 ||
				call.args.some((a) => a.expands || INLINE_FLAGS.has(a.value))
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
				const path = canonical(isAbsolute(named) ? named : join(cwd, named))
				if (!within(path, roots))
					return { decision: 'deny', reason: `Refused: ${outside(path, roots)}` }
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
			use.directory && 'relative' in use.directory ? join(cwd, use.directory.relative) : cwd
		const path = canonical(isAbsolute(named) ? named : join(base, named))
		if (!within(path, roots))
			return { decision: 'deny', reason: `Refused: ${outside(path, roots)}` }
	}
	if (isReadOnlyCommandLine(command, dialect, { directory: cwd })) {
		return { decision: 'allow', reason: 'The command only reads.' }
	}
	const late = unreadableRisk(reading, cwd, roots, true)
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
 * or a pipe (`python -c`, `node -e`, `awk`, `perl -e`), `find -delete` and
 * `ln`. A script file the agent runs (`node build.js`, `npm test`) is allowed
 * and may do anything its code does: this is not an operating system sandbox.
 * Pair it with a `sandboxProvider` when that matters.
 */
export function localMachineCapability(options: LocalMachineOptions = {}): LocalMachineCapability {
	const backgroundJobs = new BackgroundJobRegistry()
	const owners = new Set<string>()

	const base = dynamicCapability('namzu:local-machine', async (context) => {
		const cwd = canonical(context.workingDirectory)
		const roots = [cwd, ...(options.roots ?? []).map((root) => canonical(resolve(cwd, root)))]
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
