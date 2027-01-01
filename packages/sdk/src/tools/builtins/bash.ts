import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { z } from 'zod'
import { findDangerousCommand } from '../../authorization/dangerous-commands.js'
import { isReadOnlyCommandLine } from '../../authorization/readonly-commands.js'
import { recordShellCommand } from '../../authorization/shell-session.js'
import { STOPPED_CALL_ADVICE } from '../../compaction/dangling.js'
import { SANDBOX_KILL_GRACE_MS } from '../../constants/sandbox/index.js'
import {
	EXIT_OUTPUT_DRAIN_MS,
	afterExitDrain,
	holdsOutput,
	ignoreError,
	keepDraining,
} from '../../process/exit-drain.js'
import { killTree } from '../../process/kill-tree.js'
import { genericLabel } from '../../registry/tool/presentation.js'
import { JOB_OUTPUT_FILE_MAX_BYTES } from '../../runtime/jobs/registry.js'
import { commandMentionsPip, recordAddedPackages } from '../../runtime/python-env.js'
import {
	presentPythonRuntime,
	pythonRuntimeChecked,
	readyPythonLayer,
	settledPythonLayer,
	startPythonRuntimeCheck,
} from '../../runtime/python-state.js'
import { TerminalUnavailableError } from '../../sandbox/terminal.js'
import type { TerminalCommand } from '../../types/job/index.js'
import { cancelCauseOf, keepsCommands } from '../../types/session/cancel-cause.js'
import type {
	ToolContext,
	ToolDefinition,
	ToolOutputWindow,
	ToolProgressDetails,
	ToolResult,
} from '../../types/tool/index.js'
import type { ToolFacts } from '../../types/tool/presentation.js'
import { subscribeToAbort } from '../../utils/abort.js'
import { readPositiveIntEnv } from '../../utils/env.js'
import { startLoginPathRead } from '../../utils/login-path.js'
import { offerPrintedOutput } from '../../utils/printed-output.js'
import {
	type CommandShell,
	type HeldHostOutput,
	bashToolDialect,
	describeSpawnFailure,
	holdHostOutput,
	hostCommandShell,
	isWindowsBash,
	isWindowsPosixShell,
	isWindowsShell,
	rewriteWindowsNullRedirect,
	sandboxShellSpawn,
	spawnHostShell,
	windowsShellGuidance,
	withoutBashStartup,
} from '../command-shell.js'
import { defineTool } from '../defineTool.js'
import { scrubInheritedEnv, withheldEnvNoticeText } from '../env-scrub.js'
import { createHostOutputDecoder, incompleteUtf8Tail } from '../host-output.js'
import { shellEnvironment } from '../shell-env.js'
import { ShellOutputWindow } from '../shell-output-window.js'
import { looksBinary, windowText } from '../text-window.js'
import {
	bashWorkingDirectoryForExecution,
	cwdGoneNotice,
	newCwdFile,
	physicalWorkdir,
	recordDirectory,
	resolveWorkdir,
	reviewedBashWorkdir,
	takeGoneDirectory,
	withCwdCapture,
} from './bash-cwd.js'
import { dataImageResult } from './data-image-output.js'
import { bareRepositoryHint, commandNotFoundHint, judgeExit } from './exit-semantics.js'
import { FAST_GREP_NOTE, hasFastGrep, withFastGrep } from './fast-grep.js'
import { interactiveGitNote } from './git-interactive.js'
import { jsonStringEscapes } from './json-string-hint.js'
import { CD_ELSEWHERE_NOTICE, DROPPED_CD_NOTICE, usesCd, withoutCdToCurrent } from './leading-cd.js'
import { bundledToolDirectories } from './ripgrep.js'
import { modelShellText } from './shell-model-text.js'
import { creditShellReads } from './shell-read-credit.js'
import { cappedSignIn, cappedSignInRefusal } from './sleep-guard.js'
import { DEFAULT_TERMINAL_OUTPUT_TOKENS, terminalModelText } from './terminal-output.js'

// Namzu owns its own bash timeout knob — `NAMZU_BASH_TIMEOUT_MS` — and
// reads no consumer's env name. A consumer that wants one knob aliases
// its own variable to `NAMZU_BASH_TIMEOUT_MS` at deploy time.
// Two minutes, not an hour. The old default meant a wedged command held
// the turn — and, before per-tool deadlines existed, the whole turn — for
// up to 3600s while ignoring Stop entirely. The model can still ask for
// longer via the tool's own `timeout` argument when it knows a build is
// slow; the point is that the DEFAULT is survivable.
export const DEFAULT_BASH_TIMEOUT_MS = readPositiveIntEnv('NAMZU_BASH_TIMEOUT_MS', 2 * 60 * 1000)
export const DEFAULT_BASH_MAX_BUFFER_BYTES = readPositiveIntEnv(
	'NAMZU_BASH_MAX_BUFFER_BYTES',
	100 * 1024 * 1024,
)
// The far-off stop: once a stream passes the in-memory limit it goes on into a
// file, and only a command that prints more than this into one file is stopped.
const DEFAULT_BASH_MAX_OUTPUT_FILE_BYTES = readPositiveIntEnv(
	'NAMZU_BASH_MAX_OUTPUT_FILE_BYTES',
	JOB_OUTPUT_FILE_MAX_BYTES,
)
/** What a stream that passed the in-memory limit keeps of its start and of its end. */
const SPILLED_HEAD_BYTES = 16 * 1024
const SPILLED_TAIL_BYTES = 12 * 1024

function describeStreamBytes(bytes: number): string {
	const mib = 1024 * 1024
	return bytes >= mib && bytes % mib === 0 ? `${bytes / mib} MiB` : `${bytes} bytes`
}

/** A stream that outgrew the in-memory limit and went on into a file. */
export interface SpilledStream {
	stream: 'stdout' | 'stderr'
	path: string
	/** Bytes written to the file: everything the stream printed, up to the stop. */
	bytes: number
	/** The command printed past the file limit and was stopped. */
	stopped: boolean
	/** The command was handed to the job registry and still runs; the file holds what it printed until then. */
	stillRunning?: boolean
}

interface SpillState {
	path: string
	fd: number
	written: number
	/** The last bytes the stream printed past the in-memory limit. */
	tail: Buffer[]
	tailBytes: number
	stopped?: boolean
}

/** Said at the end of a result the model reads for itself, so ids and paths stay out of its reply. */
const FOR_YOU_ALONE =
	'This note is for you: do not repeat its ids, paths or folder names to the person unless they need them.'

/** The one line that tells the model where the whole stream is. */
export function spillNotice(spill: SpilledStream): string {
	if (spill.stillRunning === true) {
		return `[${spill.stream}: the middle is omitted. The command printed ${describeStreamBytes(spill.bytes)} so far and still runs; what it printed until now is saved to ${spill.path}] ${FOR_YOU_ALONE}`
	}
	return spill.stopped
		? `[${spill.stream}: the middle is omitted. The command printed more than ${describeStreamBytes(spill.bytes)} and was stopped; what it printed before that is saved to ${spill.path}] ${FOR_YOU_ALONE}`
		: `[${spill.stream}: the middle is omitted. The command printed ${describeStreamBytes(spill.bytes)}; the whole stream is saved to ${spill.path}] ${FOR_YOU_ALONE}`
}

/**
 * The longest deadline this tool will accept from the model.
 *
 * There are two clocks on a bash call and until now only one of them was
 * declared. This tool enforces `input.timeout` itself; the EXECUTOR enforces
 * a separate per-tool deadline, and with none declared here it fell back to
 * its own generic default — also two minutes. The two agreed by coincidence,
 * so a model that asked for five minutes because it knew the build was slow
 * got two, from a clock it had not been told about, reported as an abandoned
 * tool rather than as a command that ran out of time.
 *
 * So the tool declares a ceiling and the executor is given a deadline above
 * it (see `timeoutMs` on the definition), which makes this the only clock
 * that can fire in practice. A request past the ceiling is CLAMPED to it: the command still runs, and a timeout reports
 * the deadline that was actually applied, so the number the model sees on a
 * timeout is the one that fired.
 */
export const MAX_BASH_TIMEOUT_MS = readPositiveIntEnv('NAMZU_BASH_MAX_TIMEOUT_MS', 10 * 60 * 1000)

/**
 * Background work switched off for this process: a command that outruns its
 * timeout is killed, as it was before it could be moved to the background, and
 * `run_in_background` is refused. Read at each call so a host can flip it.
 */
export const DISABLE_BACKGROUND_TASKS_ENV = 'NAMZU_DISABLE_BACKGROUND_TASKS'

export function backgroundTasksDisabled(): boolean {
	const value = process.env[DISABLE_BACKGROUND_TASKS_ENV]?.trim().toLowerCase()
	return value !== undefined && value !== '' && value !== '0' && value !== 'false'
}

/**
 * What the model is told when a foreground command outran its timeout and was
 * moved to the background instead of being stopped. Exported so the test
 * states the same words.
 */
export const COMMAND_HAS_NO_INPUT =
	'Stdin is closed and there is no terminal, so a prompt for input or a password cannot be answered: use a non-interactive flag, put the answer in the command, or ask the person.'

/**
 * What the model reads when a command started as a background job. The job
 * outlives the turn and its exit wakes the session, so the model is told to
 * stop watching it; where an output file exists it is the ordinary `read`
 * tool's, not a job reader's.
 */
export function backgroundStartedMessage(jobId: string, outputFile: string | undefined): string {
	if (outputFile === undefined) {
		return `Command running in background with ID: ${jobId}. It is running now: do not start a second copy while it runs. You will be notified when it completes; do not poll while waiting. ${FOR_YOU_ALONE}`
	}
	return `Command running in background with ID: ${jobId}. Output is being written to: ${outputFile}. It is running now: do not start a second copy while it runs. You will be notified when it completes; do not poll that file or sleep while waiting. Read the file only if the user asks for progress, or if you need a line it prints before you can go on, such as a server's ready line or port: read shows a progress meter's redrawn line as its last version and, for a long log, its last lines. A program that buffers its output, or a pipe into one such as tail, can keep the file empty until the command finishes. ${FOR_YOU_ALONE}`
}

/**
 * The one line a judged non-zero exit adds to what the model reads, so a
 * `grep` that matched nothing is not an unexplained "(no output)".
 */
export function exitCodeLine(exitCode: number, note: string | undefined): string {
	return note ? `[Exit code ${exitCode}: ${note}]` : `[Exit code ${exitCode}]`
}

/** What the model reads when a signal ended the command. */
export function killedBySignalMessage(signal: string): string {
	return `Command was killed by ${signal}${signal === 'SIGKILL' ? ' (possibly out of memory)' : ''}`
}

/**
 * Stands where the output of a command moved to the background would, when it
 * has printed nothing: silence is not a sign of where the command stands.
 */
export const NOTHING_PRINTED_YET =
	'(no output yet) A program that buffers its output, or a pipe into one such as tail, can print nothing until the command finishes.'

export function movedToBackgroundMessage(jobId: string, timeoutMs: number): string {
	const seconds = Math.max(1, Math.round(timeoutMs / 1000))
	return `Command did not complete within its ${seconds}s timeout and was moved to the background as job ${jobId}; it was not stopped. It is running now: do not start a second copy while it runs. You will be notified when it completes; do not poll or sleep while waiting. Its output so far is above. ${COMMAND_HAS_NO_INPUT} ${FOR_YOU_ALONE}`
}

/**
 * How long a foreground command runs before it is offered for hand-over to
 * the background. A command that ends sooner is never interrupted by a stray
 * key press, and a host that shows a hint shows it from this moment.
 */
export const FOREGROUND_HANDOFF_AFTER_MS = 2_000

/**
 * What the model is told when the person moved a running foreground command to
 * the background instead of stopping it. Exported so the test states the same
 * words.
 */
export function handedOffMessage(jobId: string, reason: 'user' | 'message' | 'interrupt'): string {
	const why =
		reason === 'user'
			? "at the person's request"
			: reason === 'message'
				? 'so a message from the person could reach you'
				: 'because the person interrupted the turn'
	return `Command was moved to the background as job ${jobId} ${why}; it was not stopped. It is running now: do not start a second copy while it runs. You will be notified when it completes; do not poll or sleep while waiting. Its output so far is above. ${COMMAND_HAS_NO_INPUT} ${FOR_YOU_ALONE}`
}

/** What the model reads when a command line holds a NUL byte; the line itself is not repeated. */
export const NUL_BYTE_REFUSAL =
	'The command contains a NUL byte, which a shell cannot take. Nothing ran. Write binary data to a file with the write tool.'

const inputSchema = z.object({
	command: z
		.string()
		.min(1)
		// Git Bash on Windows: a model that writes `>nul` meant the null device.
		// Rewritten here, before the permission rules read the line and before
		// it runs, so the two see the same text.
		.transform((command) =>
			isWindowsPosixShell(hostCommandShell()) ? rewriteWindowsNullRedirect(command) : command,
		)
		.describe(
			'The bash command to execute. Chain steps with `&&` / `;`, with no echo labels between them. Large file content belongs in `write`, not in a heredoc.',
		),
	timeout: z
		.preprocess(
			(v) => (typeof v === 'string' ? Number(v) : v),
			z
				.number()
				.positive()
				.default(DEFAULT_BASH_TIMEOUT_MS)
				.transform((ms) => Math.min(ms, MAX_BASH_TIMEOUT_MS)),
		)
		.describe(
			`Command timeout in milliseconds. Leave it out for the default (${DEFAULT_BASH_TIMEOUT_MS}); maximum ${MAX_BASH_TIMEOUT_MS}. For longer work set run_in_background and end your turn; you are told when it exits. A foreground command still running at the timeout moves to a background job (reported), where the host has them.`,
		),
	description: z
		.string()
		.max(200)
		.optional()
		.describe(
			'Clear, short description of what this command does, in active voice, in the person\'s language: "Run the tests", "Show working tree status", "Delete all .tmp files recursively". Do not repeat the command, its flags or file paths. It titles the step and a background job. For a script you wrote, say what it creates or changes.',
		),
	workdir: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Folder to run this call in, for this call only: absolute, or relative to the session folder. For git, or outside the session folders, it asks like `cd`. Use it instead of `cd`.',
		),
	run_in_background: z
		.boolean()
		.optional()
		.describe(
			'Start the command as a background job and return its id at once. You are told when it exits; do not poll. A command that waits for a person (it prints a sign-in URL) goes here too, with no `timeout` wrapper: tell them the step and end your turn. Use this parameter, not `cmd &`, which is not a registered job. Port in use: stop its listener only if it is yours, else use another. An interactive application may belong to a dedicated computer only when that computer explicitly supports application lifetime; its launch result is not a registered job or proof the application has finished.',
		),
	dangerously_disable_sandbox: z
		.boolean()
		.optional()
		.describe(
			'Run this one command on the host, outside the sandbox. Only for a command that cannot work inside a sandbox (it needs the network, a path the sandbox does not mount, a host tool). The user is asked every time, whatever else is approved (plan and strict refuse it; bypass mode runs it unasked); with nobody to ask it is refused. Never set it to get around a permission refusal, and never with run_in_background.',
		),
})

type BashInput = z.infer<typeof inputSchema>

/**
 * Whether this exact call only reads. A background job, or a command that
 * leaves the sandbox, is never read-only whatever its line says.
 */
function bashInputIsReadOnly(input: BashInput | undefined): boolean {
	// Asked with no input to describe the tool in general (a roster, an export).
	if (typeof input?.command !== 'string') return false
	if (input.run_in_background === true || input.dangerously_disable_sandbox === true) return false
	try {
		// A `workdir` is read as the `cd` it stands for, so a git command started in another folder
		// is not read-only, exactly as `cd <folder> && git ...` is not: that folder may be a planted repository.
		// The trailing `/.` keeps a `.` (or the folder the shell is in) from reading as a cd that stays
		// where the shell was: a workdir names a folder against the session folder, which is not
		// where an earlier cd may have left the shell.
		const folder = `${input.workdir?.startsWith('-') ? './' : ''}${input.workdir}/.`
		const line =
			input.workdir === undefined
				? input.command
				: `cd '${folder.replace(/'/g, `'\\''`)}' && ${input.command}`
		return isReadOnlyCommandLine(line, hostCommandShell().dialect)
	} catch {
		return false
	}
}

const MAX_SHELL_PROGRESS_CHARS = 160

/**
 * The last `max` characters of `text`, moved back to the start of an escape
 * sequence the cut would land inside: a progress line is shown as text, and the
 * tail of `ESC [ 38;2;255;106;0 m` is not a colour but `;2;255;106;0m`.
 */
function tailWhole(text: string, max: number): string {
	if (text.length <= max) return text
	let from = text.length - max
	const esc = text.lastIndexOf('\u001b', from)
	if (esc >= 0 && from - esc <= 64) {
		const kind = text.charCodeAt(esc + 1)
		let open = false
		if (kind === 0x5b) {
			// CSI: parameter and intermediate bytes (0x20-0x3f), then a final byte.
			open = true
			for (let i = esc + 2; i < from; i++) {
				const code = text.charCodeAt(i)
				if (code < 0x20 || code > 0x3f) {
					open = false
					break
				}
			}
		} else if (kind === 0x5d) {
			// OSC: open until BEL or ST.
			open = true
			for (let i = esc + 2; i < from; i++) {
				const code = text.charCodeAt(i)
				if (code === 0x07 || code === 0x9c || (code === 0x1b && text.charCodeAt(i + 1) === 0x5c)) {
					open = false
					break
				}
			}
		}
		if (open) from = esc
	}
	return text.slice(from)
}

/** Keep a bounded tail even when a process never writes a newline. */
function appendProgressTail(previous: string, chunk: string, start: number, end: number): string {
	return tailWhole(
		previous + tailWhole(chunk.slice(start, end), MAX_SHELL_PROGRESS_CHARS),
		MAX_SHELL_PROGRESS_CHARS,
	)
}

/** Clipping a UTF-16 string must not display half of a surrogate pair. */
function progressLine(value: string): string {
	let line = value.trim()
	const first = line.charCodeAt(0)
	if (first >= 0xdc00 && first <= 0xdfff) line = line.slice(1)
	const last = line.charCodeAt(line.length - 1)
	if (last >= 0xd800 && last <= 0xdbff) line = line.slice(0, -1)
	return line
}

/**
 * Recent output and the latest progress line, independent of transport chunk boundaries.
 * Reports stay synchronous: the executor owns coalescing and backpressure.
 * Only the rolling window and the current partial lines are held.
 */
export function shellProgress(
	report?: (message: string, fraction?: number, details?: ToolProgressDetails) => void,
	/** The call's abort signal: what is printed can then be told to the model if it is stopped. */
	signal?: AbortSignal,
) {
	if (!report) return undefined
	const partial = { stdout: '', stderr: '' }
	const window = new ShellOutputWindow()
	let lastMessage = ''
	// Lines of output so far, both streams: every line feed seen. Counted here, on
	// every chunk, because the reports below are coalesced and a viewer counting
	// the messages it received would undercount a fast command.
	let outputLines = 0

	let printed: ToolOutputWindow | undefined
	if (signal) offerPrintedOutput(signal, () => printed)

	const output = ({ stream, data }: { stream: 'stdout' | 'stderr'; data: string }): void => {
		let line = partial[stream]
		let latest = ''
		let start = 0
		for (let at = data.indexOf('\n'); at >= 0; at = data.indexOf('\n', at + 1)) outputLines++
		// Scan delimiters without allocating an array for arbitrarily chatty output.
		for (const match of data.matchAll(/[\r\n]/g)) {
			line = appendProgressTail(line, data, start, match.index)
			latest = progressLine(line) || latest
			line = ''
			start = match.index + 1
		}
		line = appendProgressTail(line, data, start, data.length)
		partial[stream] = line
		const message = progressLine(line) || latest
		if (message) lastMessage = message
		const latestOutput = window.append(stream, data)
		printed = latestOutput
		if (!lastMessage) return
		try {
			report(lastMessage, undefined, { outputLines, output: latestOutput })
		} catch {
			// A diagnostic observer cannot break the process output reader.
		}
	}
	return Object.assign(output, {
		/** The command's process is over; what it printed last is said again with that. */
		ended(failed: boolean): void {
			try {
				report(lastMessage, undefined, {
					outputLines,
					...(printed ? { output: printed } : {}),
					ended: { failed },
				})
			} catch {
				// As above.
			}
		},
	})
}

/** A progress callback for {@link execHostShell}: one line, per stream, coalesced. */
export type ExecHostShellProgress = (report: {
	stream: 'stdout' | 'stderr'
	data: string
}) => void

/**
 * Keep the shell's process group until inherited pipes close. Node's exec
 * timeout/AbortSignal kills only the wrapper and closes its pipes immediately,
 * leaving the command and its descendants running after the promise settles.
 *
 * Exported so a host running a command line OUTSIDE a live turn — a
 * scheduled job's own script — gets the exact same spawn, dialect,
 * grace-period kill and capped-output behaviour the `bash` tool gives a
 * model's call, rather than a second, drifting copy of it.
 */
export function execHostShell(
	command: string,
	options: {
		cwd: string
		env: NodeJS.ProcessEnv
		/**
		 * The deadline in milliseconds. Absent, the command has none: it runs until it
		 * ends, the caller's signal stops it or its output passes the file limit.
		 */
		timeout?: number
		maxBuffer: number
		/**
		 * Where a stream that passes `maxBuffer` goes on being written, instead of
		 * stopping the command. Absent, a folder of the system temp folder.
		 */
		spillDirectory?: string
		/**
		 * `false` keeps the old limit: a stream that passes `maxBuffer` stops the
		 * command with `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` and nothing is written
		 * to a file. For a caller that must not leave files behind, or that treats
		 * too much output as a failure (a schedule gate). Default `true`.
		 */
		spill?: boolean
		/** Bytes one stream may write to its file before the command is stopped. */
		maxOutputFileBytes?: number
		/**
		 * One ordered stream: a POSIX shell writes stderr to the stdout pipe, and a shell
		 * that cannot (cmd, PowerShell) has its stderr chunks captured as stdout in arrival
		 * order. `stderr` of the result is then empty. Default `false`.
		 */
		mergeStderr?: boolean
		/** An interpreter selected and verified by the host for this command. */
		shell?: CommandShell
		signal?: AbortSignal
		onOutput?: ExecHostShellProgress
		/**
		 * Asked once, at the deadline, instead of killing the command. Given the
		 * LIVE child and what it has written so far, it may take the process over
		 * and return a job id; the command then keeps running, this call settles
		 * with `backgroundedJobId` set, and nothing here touches the process
		 * again (not on a later Stop, not on its exit). Returning `undefined`, or
		 * throwing, leaves the deadline to kill the command as it always did.
		 */
		onTimeout?: (running: {
			child: ReturnType<typeof spawnHostShell>
			initialOutput: readonly { stream: 'stdout' | 'stderr'; text: string }[]
		}) => string | undefined
		/**
		 * Takes the live process over for a hand-over the person asked for
		 * (a key press, a message that must reach the model, or an interrupt
		 * when `adoptOnInterrupt` or the abort reason says so), with the same
		 * contract as `onTimeout`.
		 */
		adopt?: (running: {
			child: ReturnType<typeof spawnHostShell>
			initialOutput: readonly { stream: 'stdout' | 'stderr'; text: string }[]
		}) => string | undefined
		/**
		 * An interrupt the person caused (Esc, Ctrl+C) hands the command to
		 * `adopt` instead of killing it. Any other abort, a parent stopping a
		 * child or a budget stop, still kills it. The `bash` and `powershell`
		 * tools do not set it: there, stopping stops the command. An abort
		 * whose reason carries `keepCommands` hands it over with or without
		 * this: that one is not a stop.
		 */
		adoptOnInterrupt?: boolean
		/**
		 * Called once, right after the process is spawned, with the means to
		 * hand it over later. `background` returns whether the process was
		 * taken over; it settles the call with `backgroundedJobId` set.
		 */
		onRunning?: (control: {
			background(reason: 'user' | 'message'): boolean
		}) => void
	},
): Promise<{
	/** Set when the process was taken over; the command was not stopped. */
	backgroundedJobId?: string
	/** Why it was taken over. */
	backgroundedBy?: 'timeout' | 'user' | 'message' | 'interrupt'
	stdout: string
	stderr: string
	/** Bytes captured on each stream, before decoding; absent from a runner that does not count them. */
	stdoutBytes?: number
	stderrBytes?: number
	/** Streams that passed the in-memory limit; `stdout`/`stderr` then hold the start and the end only. */
	spilled?: SpilledStream[]
	/**
	 * The shell exited but a program it started still holds its output pipes
	 * (a window opened with `start`, a server forked with `&`). The call
	 * settled at the exit; that program was not stopped, and what it prints
	 * from then on is read and dropped.
	 */
	leftRunning?: boolean
}> {
	options.signal?.throwIfAborted()
	return new Promise((resolve, reject) => {
		// bash where the host has it, `/bin/sh` where it does not; the
		// permission rules read the line in the matching dialect. See
		// `../command-shell.ts`.
		const child = spawnHostShell(command, {
			cwd: options.cwd,
			env: options.env,
			...(options.shell === undefined ? {} : { shell: options.shell }),
			...(options.mergeStderr === true ? { mergeStderr: true } : {}),
		})
		const captures = {
			stdout: {
				chunks: [] as Buffer[],
				bytes: 0,
				truncated: false,
				decoder: createHostOutputDecoder(),
				spill: undefined as SpillState | undefined,
			},
			stderr: {
				chunks: [] as Buffer[],
				bytes: 0,
				truncated: false,
				decoder: createHostOutputDecoder(),
				spill: undefined as SpillState | undefined,
			},
		}
		const fileCap = options.maxOutputFileBytes ?? DEFAULT_BASH_MAX_OUTPUT_FILE_BYTES
		const openSpill = (stream: 'stdout' | 'stderr', head: Buffer[]): SpillState | undefined => {
			if (options.spill === false) return undefined
			try {
				const folder = options.spillDirectory ?? joinPath(tmpdir(), 'namzu-bash-output')
				mkdirSync(folder, { recursive: true, mode: 0o700 })
				const path = joinPath(folder, `bash-${randomUUID()}-${stream}.txt`)
				const fd = openSync(path, 'wx', 0o600)
				for (const chunk of head) writeSync(fd, chunk)
				// The end of what the command printed so far is in memory, not in `rest`.
				const tail: Buffer[] = []
				let tailBytes = 0
				for (let i = head.length - 1; i >= 0 && tailBytes < SPILLED_TAIL_BYTES; i--) {
					const chunk = head[i] as Buffer
					tail.unshift(chunk)
					tailBytes += chunk.length
				}
				return { path, fd, written: head.reduce((n, c) => n + c.length, 0), tail, tailBytes }
			} catch {
				// No place to write: the command is stopped at the limit, as it always was.
				return undefined
			}
		}
		let cause: 'caller' | 'timeout' | 'maxBuffer' | undefined
		let failure: (Error & { code?: string | number }) | undefined
		let escalation: ReturnType<typeof setTimeout> | undefined
		let disposeAbort: (() => void) | undefined
		let closed = false
		let cancelDrain: (() => void) | undefined
		let exited = false
		let leftRunning = false
		const cancel = (origin: NonNullable<typeof cause>) => {
			if (closed || cause !== undefined) return
			cause = origin
			escalation = setTimeout(() => {
				escalation = undefined
				killTree(child, 'SIGKILL')
				// A descendant can deliberately start a separate session. It is
				// outside this group, but its inherited pipes must not hold the
				// cancelled call forever. Keep what was captured during grace.
				child.stdin?.destroy()
				child.stdout?.destroy()
				child.stderr?.destroy()
			}, SANDBOX_KILL_GRACE_MS)
			escalation.unref?.()
			killTree(child, 'SIGTERM')
		}
		// What each pipe last read of a character it has not finished.
		const unfinished: HeldHostOutput = {}
		// `source` is the pipe the bytes came from: with `mergeStderr` they are kept in the stdout
		// capture (one ordered stream) but still decoded and reported per pipe, so a character or a
		// line half written on one pipe is not joined to the other pipe's text.
		// Past a limit the command is stopped. One that has already exited is not:
		// there is nothing of it left to stop, and what it left running is not
		// killed for what arrived while its output was taken in.
		const stopForOutput = () => {
			if (!exited) cancel('maxBuffer')
		}
		const capture = (
			stream: 'stdout' | 'stderr',
			chunk: Buffer,
			source: 'stdout' | 'stderr' = stream,
		) => {
			const state = captures[stream]
			const before = unfinished[source]
			unfinished[source] = Buffer.from(
				incompleteUtf8Tail(
					chunk.length >= 3 || before === undefined ? chunk : Buffer.concat([before, chunk]),
				),
			)
			const kept = Math.min(chunk.length, options.maxBuffer - state.bytes)
			if (kept > 0) {
				state.chunks.push(Buffer.from(chunk.subarray(0, kept)))
				state.bytes += kept
			}
			if (kept < chunk.length) {
				state.truncated = true
				if (cause === undefined) {
					// Past the in-memory limit the stream goes on into a file; the
					// command is not stopped for printing a lot.
					state.spill ??= openSpill(stream, state.chunks)
					const spill = state.spill
					if (spill === undefined) {
						failure = Object.assign(new RangeError(`${stream} maxBuffer length exceeded`), {
							code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
						})
						stopForOutput()
					} else {
						const rest = chunk.subarray(kept)
						const room = Math.max(0, fileCap - spill.written)
						try {
							if (room > 0) writeSync(spill.fd, rest.subarray(0, room))
							spill.written += Math.min(room, rest.length)
							if (rest.length > room && !spill.stopped) {
								// The far-off stop: a runaway cannot fill the disk.
								const because = `it printed more than ${describeStreamBytes(fileCap)}`
								writeSync(spill.fd, `\n[stopped: ${because}]\n`)
								spill.stopped = true
								failure = Object.assign(new RangeError(`${stream} output file limit exceeded`), {
									code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
								})
								stopForOutput()
							}
						} catch {
							// A full disk or a vanished folder: the same stop as no file at all.
							failure = Object.assign(new RangeError(`${stream} maxBuffer length exceeded`), {
								code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
							})
							stopForOutput()
						}
						// Only what the file holds: the tail shown is the end of the file.
						const stored = Buffer.from(rest.subarray(0, Math.min(room, rest.length)))
						spill.tail.push(stored)
						spill.tailBytes += stored.length
						while (
							spill.tail.length > 1 &&
							spill.tailBytes - (spill.tail[0]?.length ?? 0) >= SPILLED_TAIL_BYTES
						) {
							spill.tailBytes -= spill.tail.shift()?.length ?? 0
						}
					}
				}
			}
			if (options.onOutput) {
				const data = captures[source].decoder.write(chunk)
				if (data) options.onOutput({ stream: source, data })
			}
		}
		const onStdout = (chunk: Buffer) => capture('stdout', chunk)
		const onStderr = (chunk: Buffer) =>
			capture(options.mergeStderr === true ? 'stdout' : 'stderr', chunk, 'stderr')
		child.stdout?.on('data', onStdout)
		child.stderr?.on('data', onStderr)
		let spawned = false
		const onSpawn = () => {
			spawned = true
		}
		child.once('spawn', onSpawn)
		const onError = (error: NodeJS.ErrnoException) => {
			// Same words as a background job that cannot start.
			failure ??= spawned
				? error
				: Object.assign(
						new Error(describeSpawnFailure(error, options.cwd), {
							cause: error,
						}),
						error.code === undefined ? {} : { code: error.code },
					)
		}
		child.once('error', onError)
		// `moving`: the process is being handed over, so a character half read is
		// not over yet. It is left out here and reported in `cut`.
		const decodeCapture = (
			stream: 'stdout' | 'stderr',
			moving = false,
			cut?: Set<'stdout' | 'stderr'>,
		) => {
			const state = captures[stream]
			if (state.spill !== undefined) {
				// The start and the end of what it printed; the whole stream is in the file.
				const head = Buffer.concat(state.chunks, state.bytes).subarray(0, SPILLED_HEAD_BYTES)
				// Never repeat what the start already holds (a small in-memory limit).
				const tailRoom = Math.min(
					SPILLED_TAIL_BYTES,
					Math.max(0, state.spill.written - head.length),
				)
				let tail = Buffer.concat(state.spill.tail).subarray(
					tailRoom === 0 ? Number.POSITIVE_INFINITY : -tailRoom,
				)
				// Do not start on the middle of a character.
				let skip = 0
				while (skip < tail.length && skip < 4 && ((tail[skip] ?? 0) & 0xc0) === 0x80) skip++
				tail = tail.subarray(skip)
				const contiguous = state.spill.written <= head.length + tail.length
				const rest = createHostOutputDecoder()
				const end = rest.write(tail)
				// A character begun before the tail leaves the decoder nothing to hold; the pipe knows.
				const begunBefore = skip > 0 && tail.length === 0 && (unfinished[stream]?.length ?? 0) > 0
				if (moving && (rest.end() !== '' || begunBefore)) cut?.add(stream)
				return `${createHostOutputDecoder().write(head)}${contiguous ? '' : '\n[... omitted ...]\n'}${end}`
			}
			const bytes = Buffer.concat(state.chunks, state.bytes)
			// Do not flush an incomplete character cut by our byte cap.
			const decoder = createHostOutputDecoder()
			const text = decoder.write(bytes)
			if (state.truncated) return text
			const rest = decoder.end()
			if (!moving || rest === '') return text + rest
			cut?.add(stream)
			return text
		}
		const spilledStreams = (): SpilledStream[] =>
			(['stdout', 'stderr'] as const).flatMap((stream) => {
				const spill = captures[stream].spill
				return spill === undefined
					? []
					: [{ stream, path: spill.path, bytes: spill.written, stopped: spill.stopped === true }]
			})
		const closeSpills = () => {
			for (const stream of ['stdout', 'stderr'] as const) {
				const spill = captures[stream].spill
				if (spill === undefined) continue
				try {
					closeSync(spill.fd)
				} catch {
					// Already closed.
				}
			}
		}
		const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
			if (closed) return
			closed = true
			closeSpills()
			cancelDrain?.()
			disposeAbort?.()
			clearTimeout(deadline)
			if (escalation !== undefined) {
				clearTimeout(escalation)
				// Pipes closing can precede a descendant which closed its copies.
				// Force the owned group now instead of retaining its PID in a timer.
				killTree(child, 'SIGKILL')
			}
			child.stdout?.off('data', onStdout)
			child.stderr?.off('data', onStderr)
			for (const stream of ['stdout', 'stderr'] as const) {
				const data = captures[stream].decoder.end()
				if (data) options.onOutput?.({ stream, data })
			}
			const stdout = decodeCapture('stdout')
			const stderr = decodeCapture('stderr')
			if (!failure && cause === undefined && code === 0 && signal === null) {
				resolve({
					stdout,
					stderr,
					stdoutBytes: captures.stdout.bytes,
					stderrBytes: captures.stderr.bytes,
					...(spilledStreams().length > 0 ? { spilled: spilledStreams() } : {}),
					...(leftRunning ? { leftRunning: true } : {}),
				})
				return
			}
			const error =
				failure ??
				(cause === 'caller'
					? Object.assign(
							new Error('The operation was aborted', {
								cause: options.signal?.reason,
							}),
							{
								name: 'AbortError',
								code: 'ABORT_ERR',
							},
						)
					: new Error(`Command failed: ${command}\n${stderr}`))
			reject(
				Object.assign(error, {
					stdout,
					stderr,
					stdoutBytes: captures.stdout.bytes,
					stderrBytes: captures.stderr.bytes,
					stdoutTruncated: captures.stdout.truncated,
					stderrTruncated: captures.stderr.truncated,
					spilled: spilledStreams(),
					code: failure?.code ?? (cause === 'caller' ? 'ABORT_ERR' : code),
					killed: cause !== undefined,
					signal,
					timedOut: cause === 'timeout',
					leftRunning,
				}),
			)
		}
		child.once('close', onClose)
		// `close` waits for every holder of the output pipes, so a program the
		// command launched and left open (`start notepad`, `code .`, `cmd &`)
		// would hold the call until it closed. The call is the command's own
		// process: once that has exited, take in what is already in the pipes and
		// settle, whether or not something else still writes to them.
		const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
			exited = true
			// A cancelled call has its own escalation; only a normal end drains here.
			if (closed || cause !== undefined) return
			// The command ran to its end: its deadline has nothing left to stop,
			// and what it left running must not be killed for it.
			clearTimeout(deadline)
			cancelDrain = afterExitDrain(() => {
				// A stop that arrived meanwhile settles on `close`, as a stop does.
				if (closed || cause !== undefined) return
				leftRunning = holdsOutput(child.stdout, child.stderr)
				for (const pipe of [child.stdout, child.stderr]) {
					pipe?.off('data', onStdout)
					pipe?.off('data', onStderr)
					keepDraining(pipe)
				}
				child.unref?.()
				child.off('close', onClose)
				child.off('error', onError)
				child.on('error', ignoreError)
				onClose(code, signal)
				captures.stdout.chunks = []
				captures.stderr.chunks = []
			})
		}
		child.once('exit', onExit)
		// Hands the live process to the host's job registry, once. `onTimeout`
		// answers for the deadline; every other reason goes to `adopt`.
		const takeOver = (reason: 'timeout' | 'user' | 'message' | 'interrupt'): boolean => {
			const adopter =
				reason === 'timeout' ? options.onTimeout : (options.adopt ?? options.onTimeout)
			if (!adopter || closed || exited || cause !== undefined) return false
			let jobId: string | undefined
			try {
				const cut = new Set<'stdout' | 'stderr'>()
				const initialOutput = (['stdout', 'stderr'] as const)
					.map((stream) => ({ stream, text: decodeCapture(stream, true, cut) }))
					.filter((part) => part.text !== '')
				// With stderr merged, both pipes' text is in the stdout capture.
				const merged = options.mergeStderr === true && cut.has('stdout')
				holdHostOutput(child, {
					...(cut.has('stdout') ? { stdout: unfinished.stdout } : {}),
					...(cut.has('stderr') || merged ? { stderr: unfinished.stderr } : {}),
				})
				jobId = adopter({ child, initialOutput })
			} catch {
				// A host that cannot take the process over leaves the process where it is.
			}
			if (jobId === undefined) return false
			// The registry owns the process from here: stop listening to it,
			// so a later Stop or its exit is not this call's business.
			closed = true
			closeSpills()
			disposeAbort?.()
			clearTimeout(deadline)
			child.stdout?.off('data', onStdout)
			child.stderr?.off('data', onStderr)
			child.off('close', onClose)
			child.off('exit', onExit)
			child.off('error', onError)
			child.off('spawn', onSpawn)
			resolve({
				backgroundedJobId: jobId,
				backgroundedBy: reason,
				stdout: decodeCapture('stdout', true),
				stderr: decodeCapture('stderr', true),
				...(spilledStreams().length > 0
					? { spilled: spilledStreams().map((one) => ({ ...one, stillRunning: true })) }
					: {}),
			})
			return true
		}
		const deadline =
			options.timeout === undefined
				? undefined
				: setTimeout(() => {
						if (takeOver('timeout')) return
						cancel('timeout')
					}, options.timeout)
		deadline?.unref?.()
		if (options.signal) {
			const signal = options.signal
			const onAbort = () => {
				// Only where the reason says the command is to carry on, or the
				// caller asked to keep one its person interrupted; every other
				// stop ends the process tree.
				if (keepsCommands(signal.reason)) {
					// One that has already exited has nothing to hand over or to stop.
					if (takeOver('message') || exited) return
				} else if (
					options.adoptOnInterrupt === true &&
					cancelCauseOf(signal.reason) === 'user' &&
					takeOver('interrupt')
				)
					return
				cancel('caller')
			}
			disposeAbort = subscribeToAbort(signal, onAbort)
			if (signal.aborted) onAbort()
		}
		options.onRunning?.({ background: (reason) => takeOver(reason) })
	})
}

/**
 * Why `command` is one this tool refuses to run, or `undefined`. Only the
 * irreversible acts the gate refuses in every mode: a command the gate let
 * through as a question (`sudo`, `ssh user@host`) was a person's call, and this
 * check must not take it back.
 */
export function dangerousCommandReason(command: string): string | undefined {
	const found = findDangerousCommand(command)
	return found?.tier === 'stop' ? found.reason : undefined
}

/** The dangerous-pattern check `bash` applies, shared so the `monitor` tool refuses the same lines. */
export function isDangerousCommand(command: string): boolean {
	return dangerousCommandReason(command) !== undefined
}

/** The refusal when a sandbox cannot host a detached process; exported so the test states the same words. */
export const SANDBOX_CANNOT_DETACH =
	'run_in_background is unavailable: this sandbox cannot start a detached process, and the job will not be run on the host to get around it. Run the command in the foreground, or raise `timeout` up to the tool maximum.'

/**
 * The refusal when a call asks to leave the sandbox without a confirmed
 * approval; exported so the test states the same words.
 */
export const SANDBOX_ESCAPE_NOT_APPROVED =
	'dangerously_disable_sandbox was not approved for this call, so the command did not run. Leaving the sandbox needs the user to confirm it each time, and this turn either cannot ask or does not allow it. Run the command inside the sandbox, or tell the user what it needs and let them run it.'

/**
 * How long after the shell has exited the call still takes in what is already in
 * the output, when a program that holds the pipes keeps them open. New output
 * does not start the wait again.
 */
export const HELD_OUTPUT_GRACE_MS = EXIT_OUTPUT_DRAIN_MS

// A Windows host does not carry the folder from one call to the next (the shell reports a
// path in its own spelling, and turning that back into a Windows one is not done), so the
// description does not promise it there: each call starts in the session folder.
const CWD_CARRIED =
	'The working directory persists between calls, shell state does not. Keep it with absolute paths, `workdir` or a folder flag (`git -C <absolute path>`, `--filter`), not `cd`; use `cd` only when the user asks, and never `cd` to the folder you are in. A `cd <folder> &&` before git, a write or a build makes the call need approval.'

const CWD_NOT_CARRIED =
	"Each call starts in the session's working directory, so a `cd` lasts only within its own call, and shell state does not persist. Keep it with absolute paths, `workdir` or a folder flag (`git -C <absolute path>`, `--filter`), not `cd`; use `cd` only when the user asks. A `cd <folder> &&` before git, a write or a build makes the call need approval."

const WAIT_POSIX = 'use monitor with an until-loop (`until <check>; do sleep 2; done`)'
const WAIT_CMD =
	'use monitor with a command that checks it and exits when it holds (cmd has no `until` or `sleep`)'

const bashDescription = (cwd: string, wait: string = WAIT_POSIX): string =>
	`Runs a command line in the execution shell named in the system context and returns its output, stderr merged in order. ${cwd} Prefer read over cat/head/tail/sed -n, edit over sed -i/awk, write over echo >/heredocs, grep/glob over grep/rg/find: reviewable. Shell: programs, builds, tests, git. In \`find -regex\`, put the longest alternative first (\`tsx|ts\`). Run a check on its own, not piped: its output is already trimmed, and a pipe hides the exit status. Output too long for the result and the output of a background job are saved to a file whose path you are given: do not redirect output into files of your own. run_in_background keeps the command running across turns and wakes you when it exits; do not poll its output file. Fill in \`description\` on every call of this tool only. Do not wait with a long foreground sleep; to wait for a condition, ${wait}. Write a script with the \`write\` tool, then run it as its own command: Namzu cannot read a line doing both, so it needs a person's yes. ${COMMAND_HAS_NO_INPUT}`

const BASH_DESCRIPTION = bashDescription(CWD_CARRIED)

/** How long a call waits on a command in a terminal before it keeps it as a job. */
const TERMINAL_YIELD_MS = { min: 250, default: 10_000, max: 30_000 } as const

const optionalNumber = z.preprocess(
	(value) => (typeof value === 'string' ? Number(value) : value),
	z.number().positive().optional(),
)

const terminalInputSchema = inputSchema.extend({
	tty: z
		.boolean()
		.optional()
		.describe(
			'Run the command in a terminal, so it can ask questions and you can answer them with write_stdin: a project generator, a REPL, a dev server you will stop with Ctrl-C. False or omitted: stdin is closed. `timeout` does not apply to it: it runs until it ends or is stopped.',
		),
	yield_time_ms: optionalNumber.describe(
		`With tty: how long to wait for the command before this call returns, in milliseconds (${TERMINAL_YIELD_MS.min}-${TERMINAL_YIELD_MS.max}, default ${TERMINAL_YIELD_MS.default}). A command still running then is kept as a background job.`,
	),
	max_output_tokens: optionalNumber.describe(
		`With tty: the most output to return, in tokens (default ${DEFAULT_TERMINAL_OUTPUT_TOKENS}); past it the middle is cut.`,
	),
})

export type TerminalBashInput = z.infer<typeof terminalInputSchema>

/** Said in `TerminalBashTool`'s description where the plain one says stdin is always closed. */
const COMMAND_INPUT_WITH_TERMINAL =
	'Stdin is closed unless `tty` is true: set it for a command that asks questions or that you will type into, then use write_stdin; a `cd` inside a tty command does not carry to later calls. Never type a password or another secret: ask the person to run that step themselves.'

/** The refusal where no terminal can be offered; exported so the test states the same words. */
export const TERMINAL_UNAVAILABLE_HERE =
	'tty is not available here: this host cannot open a terminal for a command, so stdin stays closed. Nothing ran. Run it without tty, with a non-interactive flag or the answers in the command, or ask the person.'

/** The refusal in a sandboxed turn; exported so the test states the same words. */
export const TERMINAL_UNAVAILABLE_SANDBOXED =
	'tty is not available in a sandboxed run: the terminal would be opened outside the sandbox. Nothing ran. Run the command without tty.'

/** Why this call cannot have a terminal, or `undefined`. */
function terminalRefusal(context: ToolContext): string | undefined {
	if (context.sandbox !== undefined) return TERMINAL_UNAVAILABLE_SANDBOXED
	if (backgroundTasksDisabled()) {
		return `tty keeps a running command as a background job, and background jobs are switched off here (${DISABLE_BACKGROUND_TASKS_ENV}). Nothing ran.`
	}
	return context.backgroundJobs?.openTerminal ? undefined : TERMINAL_UNAVAILABLE_HERE
}

/**
 * What the model reads under the output of a command still running in a
 * terminal. Exported so the test states the same words.
 */
export function terminalRunningMessage(
	jobId: string,
	outputFile: string | undefined,
	movedBy?: 'user' | 'message',
): string {
	const why =
		movedBy === 'user'
			? ' The person asked for it to go on in the background.'
			: movedBy === 'message'
				? ' A message from the person is waiting for you.'
				: ''
	const file = outputFile === undefined ? '' : ` Its output is also written to: ${outputFile}.`
	return `Command is still running in a terminal as job ${jobId}; it was not stopped. It is running now: do not start a second copy while it runs.${why} Type into it with write_stdin, or pass empty chars there to read what it prints next; \\u0003 interrupts it. You are told when it exits.${file} If it asks for a password, do not answer: interrupt it and ask the person. ${FOR_YOU_ALONE}`
}

type TerminalWait = 'exited' | 'yield' | 'user' | 'message' | 'stopped'

/** Wait for the command to end, the wait to run out, a hand-over or a stop. */
function waitForTerminal(
	terminal: TerminalCommand,
	command: string,
	waitMs: number,
	context: ToolContext,
): Promise<TerminalWait> {
	return new Promise((resolve) => {
		let done = false
		let offerTimer: ReturnType<typeof setTimeout> | undefined
		let withdraw: (() => void) | undefined
		let dispose: (() => void) | undefined
		const finish = (how: TerminalWait): boolean => {
			if (done) return false
			done = true
			clearTimeout(timer)
			clearTimeout(offerTimer)
			withdraw?.()
			dispose?.()
			resolve(how)
			return true
		}
		const timer = setTimeout(() => finish('yield'), waitMs)
		void terminal.exited.then(() => finish('exited'))
		const offer = context.backgroundJobs?.registerForeground?.bind(context.backgroundJobs)
		if (offer && waitMs > FOREGROUND_HANDOFF_AFTER_MS) {
			offerTimer = setTimeout(() => {
				withdraw = offer({ command, background: (reason) => finish(reason) })
			}, FOREGROUND_HANDOFF_AFTER_MS)
		}
		const signal = context.abortSignal
		if (signal) {
			const stop = (): void => {
				finish(keepsCommands(signal.reason) ? 'message' : 'stopped')
			}
			dispose = subscribeToAbort(signal, stop)
			if (signal.aborted) stop()
		}
	})
}

async function runTerminalCommand(
	input: TerminalBashInput,
	context: ToolContext,
	directory: string,
): Promise<ToolResult> {
	const refusal = terminalRefusal(context)
	const open = context.backgroundJobs?.openTerminal
	if (refusal !== undefined || open === undefined) {
		return { success: false, output: '', error: refusal ?? TERMINAL_UNAVAILABLE_HERE }
	}
	let terminal: TerminalCommand
	try {
		terminal = await open.call(context.backgroundJobs, {
			command: input.command,
			workingDirectory: directory,
			...(context.abortSignal ? { signal: context.abortSignal } : {}),
		})
	} catch (err) {
		if (context.abortSignal?.aborted) throw context.abortSignal.reason
		if (err instanceof TerminalUnavailableError) {
			const why =
				err.details.reason === 'absent'
					? 'node-pty is not installed'
					: `node-pty could not be loaded: ${err.details.cause ?? 'no detail'}`
			return {
				success: false,
				output: '',
				error: `No terminal could be opened (${why}). Nothing ran. Commands still run without tty, with stdin closed.`,
			}
		}
		return { success: false, output: '', error: err instanceof Error ? err.message : String(err) }
	}

	const waitMs = input.run_in_background
		? 0
		: Math.min(
				TERMINAL_YIELD_MS.max,
				Math.max(TERMINAL_YIELD_MS.min, input.yield_time_ms ?? TERMINAL_YIELD_MS.default),
			)
	const progress = shellProgress(context.report, context.abortSignal)
	const unhear = progress
		? terminal.onOutput((data) => progress({ stream: 'stdout', data }))
		: undefined
	const waited = await waitForTerminal(terminal, input.command, waitMs, context)
	unhear?.()

	if (waited === 'stopped') {
		await terminal.kill()
		// A stop is the caller's, not a command failure.
		throw context.abortSignal?.reason ?? new Error('The command was stopped.')
	}

	const printed = terminal.takeOutput()
	const text = terminalModelText(printed, input.max_output_tokens)
	const ending = terminal.ending
	if (ending !== undefined) {
		const { exitCode, signal } = ending
		const judged = exitCode === undefined ? undefined : judgeExit(input.command, exitCode)
		const answered = judged !== undefined && !judged.isError
		progress?.ended(!answered)
		return {
			success: answered,
			output: [
				text || '(no output)',
				answered && exitCode !== 0 ? exitCodeLine(exitCode as number, judged?.note) : '',
			]
				.filter(Boolean)
				.join('\n'),
			data: {
				...(exitCode !== undefined ? { exitCode } : {}),
				...(judged?.note ? { exitNote: judged.note } : {}),
			},
			...(answered
				? {}
				: {
						error:
							signal !== undefined
								? killedBySignalMessage(signal)
								: `Command exited with code ${exitCode}`,
					}),
			facts: commandFacts({
				command: input.command,
				...(exitCode !== undefined ? { exitCode } : {}),
				...(judged?.note ? { exitNote: judged.note } : {}),
				...(signal !== undefined ? { signal } : {}),
				stdout: printed,
				stderr: '',
			}),
		}
	}

	// Kept in the same tick as the check above, so no output and no exit falls between.
	const label = input.description?.replace(/\s+/gu, ' ').trim() || undefined
	const job = terminal.keep({
		...(label !== undefined ? { description: label } : {}),
		shown: printed,
	})
	const movedBy = waited === 'user' || waited === 'message' ? waited : undefined
	return {
		success: true,
		output: [text || NOTHING_PRINTED_YET, terminalRunningMessage(job.id, job.outputFile, movedBy)]
			.filter(Boolean)
			.join('\n\n'),
		data: {
			jobId: job.id,
			background: true,
			...(job.outputFile === undefined ? {} : { outputFile: job.outputFile }),
		},
		facts: {
			kind: 'command',
			command: input.command,
			background: true,
			continued: true,
			jobId: job.id,
		},
	}
}

const BashToolBase = defineTool({
	name: 'bash',
	description: BASH_DESCRIPTION,
	inputSchema,
	// A command carries quotes and backslashes of its own, and a heredoc
	// carries newlines: copied into the JSON string raw, they end it.
	malformedInputHint: `Required shape: {"command":"..."}. ${jsonStringEscapes('"command"')}`,
	// The same advice the description gives up front, for the call that did
	// not take it: a heredoc is the long bash call, and a file tool writes the
	// same content in parts.
	truncatedInputHint:
		'To create a long file, do not use a heredoc: write a short opening with the write tool, then add the rest in parts with edit and insertLine: "end".',
	category: 'shell',
	// This tool's own description tells the model to chain with `&&` and `;`,
	// so a permission rule about it is a rule about several commands more often
	// than not. Naming the argument is what lets the gate read it that way.
	commandArgument: 'command',
	// The classifier judges the command line, not the surrounding options.
	classifierInput: (input: BashInput) =>
		`${input.dangerously_disable_sandbox === true ? '[outside the sandbox] ' : ''}${input.command}`,
	// The shell that runs it, so the rules read the line as that shell will.
	commandDialect: bashToolDialect,
	// The kernel reviews a call that sets it under a sandbox every time and
	// confirms it only by id; see `ToolDefinition.sandboxEscapeArgument`.
	sandboxEscapeArgument: 'dangerously_disable_sandbox',
	// A call the tool is going to refuse when it runs is refused here, before a
	// person is asked to approve a command that would be blocked the moment they
	// said yes.
	refuseBeforeReview: async (input: BashInput, context) => {
		if (input.command.includes('\0')) return { error: NUL_BYTE_REFUSAL }
		if (input.workdir !== undefined) {
			const found = await resolveWorkdir(
				input.workdir,
				context,
				input.dangerously_disable_sandbox === true,
			)
			if ('error' in found) return { error: found.error }
		}
		if ((input as TerminalBashInput).tty === true) {
			// A command in a terminal is not held under this call's time cap; a `timeout`
			// written around a sign-in still ends it.
			const why = terminalRefusal(context)
			if (why !== undefined) return { error: why }
			const cappedTty = cappedSignIn(input.command)
			return cappedTty === null ? undefined : { error: cappedSignInRefusal(cappedTty) }
		}
		if (!context.backgroundJobs || backgroundTasksDisabled()) return undefined
		if (input.run_in_background) {
			const cappedBg = cappedSignIn(input.command)
			return cappedBg === null ? undefined : { error: cappedSignInRefusal(cappedBg, true) }
		}
		const capped = cappedSignIn(input.command)
		return capped === null ? undefined : { error: cappedSignInRefusal(capped) }
	},
	permissions: ['shell_execute'],
	// A line made only of vetted read-only commands (`ls`, `cat`, `git status`,
	// `git diff`, ...) needs no prompt and may run beside other reads; see
	// `authorization/readonly-commands.ts`. Anything else is not read-only.
	readOnly: (input: BashInput) => bashInputIsReadOnly(input),
	destructive: (input: BashInput) => findDangerousCommand(input.command) !== undefined,
	concurrencySafe: (input: BashInput) => bashInputIsReadOnly(input),
	// Above the ceiling the input schema accepts, so the executor's deadline
	// is a backstop rather than a second clock racing this tool's own. It used
	// to be undefined, which meant the executor's generic default applied —
	// the same two minutes as this tool's DEFAULT, so they agreed by accident
	// and diverged the moment a model asked for longer.
	timeoutMs: MAX_BASH_TIMEOUT_MS + 30_000,

	// The same one-line label every tool without an opinion gets, plus the
	// command itself as a field so a host can headline and tooltip it whole.
	presentCall(input) {
		if (typeof input.command !== 'string') return undefined
		return {
			kind: 'generic',
			label: genericLabel(input),
			facts: {
				kind: 'command',
				command: input.command,
				...(typeof input.description === 'string' && input.description.trim()
					? { description: input.description.replace(/\s+/gu, ' ').trim() }
					: {}),
			},
		}
	},

	async execute(call, context) {
		if (call.command.includes('\0')) {
			return { success: false, output: '', error: NUL_BYTE_REFUSAL }
		}
		let startDirectory = bashWorkingDirectoryForExecution(context)
		// A folder the last call ended in that has since been removed: this call starts at the base.
		const goneDirectory =
			typeof context.sessionId === 'string' ? takeGoneDirectory(context.sessionId) : undefined
		if (call.workdir !== undefined) {
			const found = await resolveWorkdir(
				call.workdir,
				context,
				call.dangerously_disable_sandbox === true,
			)
			if ('error' in found) return { success: false, output: '', error: found.error }
			// Run where the folder leads now, and only if that is where it led when the call was
			// reviewed: a link moved while the question was open must not be followed.
			const physical = physicalWorkdir(context.workingDirectory, call.workdir)
			const reviewed = reviewedBashWorkdir(context)
			if (physical === null || (reviewed !== undefined && reviewed !== physical)) {
				return {
					success: false,
					output: '',
					error: `workdir ${found.dir} changed after this call was reviewed. Nothing ran. Retry the call so its folder can be checked again.`,
				}
			}
			startDirectory = physical
		}
		// A leading `cd` to the folder this call starts in is dropped; the result says so.
		const stripped =
			context.sandbox === undefined ? withoutCdToCurrent(call.command, startDirectory) : undefined
		const input = stripped?.dropped === true ? { ...call, command: stripped.command } : call
		// Names this line gives the integer attribute to are remembered for the
		// session: a later line that stores a subscript into one is arithmetic.
		recordShellCommand(
			typeof context.sessionId === 'string' ? context.sessionId : undefined,
			input.command,
		)
		const refused = dangerousCommandReason(input.command)
		if (refused !== undefined) {
			return {
				success: false,
				output: '',
				error: `Dangerous command blocked: "${input.command}". Why: ${refused}. Nothing ran. Do not retry it or a reworded form; tell the user what you were trying to do and let them run it or decide.`,
				facts: {
					kind: 'failure',
					reason: 'blocked',
					subject: 'bash',
					note: `This command ${refused.replace(/^it /, '')}.`,
				},
			}
		}

		// Only `TerminalBashTool`'s input has the field; the plain schema drops it.
		if ((input as TerminalBashInput).tty === true) {
			const cappedTty = cappedSignIn(input.command)
			if (cappedTty !== null) {
				return { success: false, output: '', error: cappedSignInRefusal(cappedTty) }
			}
			return await runTerminalCommand(input as TerminalBashInput, context, startDirectory)
		}

		if (input.run_in_background && context.backgroundJobs && !backgroundTasksDisabled()) {
			const cappedBg = cappedSignIn(input.command)
			if (cappedBg !== null) {
				return {
					success: false,
					output: '',
					error: cappedSignInRefusal(cappedBg, true),
				}
			}
		}

		// Where a job can be waited on, a sign-in held under a short cap is
		// refused: it would end before the person finished.
		if (!input.run_in_background && context.backgroundJobs && !backgroundTasksDisabled()) {
			const capped = cappedSignIn(input.command)
			if (capped !== null) {
				return {
					success: false,
					output: '',
					error: cappedSignInRefusal(capped),
				}
			}
		}

		// Asked to leave the sandbox. Honoured only on the executor's word that
		// a reviewer confirmed THIS call (`sandboxEscapeApproved`); the input
		// alone is the model's request, never the permission. Without a
		// sandbox there is nothing to leave and the flag changes nothing.
		const leaveSandbox = input.dangerously_disable_sandbox === true && context.sandbox !== undefined
		if (leaveSandbox && context.sandboxEscapeApproved !== true) {
			return {
				success: false,
				output: '',
				error: SANDBOX_ESCAPE_NOT_APPROVED,
			}
		}
		if (leaveSandbox && input.run_in_background) {
			return {
				success: false,
				output: '',
				error:
					'dangerously_disable_sandbox cannot be combined with run_in_background: a job started on the host would outlive the approval given for this one call. Run it in the foreground.',
			}
		}

		if (input.run_in_background && backgroundTasksDisabled()) {
			return {
				success: false,
				output: '',
				error: `Background jobs are switched off here (${DISABLE_BACKGROUND_TASKS_ENV}). Run the command in the foreground, or raise \`timeout\` up to the tool maximum.`,
			}
		}

		if (input.run_in_background) {
			// A sandboxed turn gets a registry only when its sandbox can start a
			// detached process inside the boundary (`Sandbox.spawnDetached`);
			// the executor withholds it otherwise. This check is for direct
			// tool callers, who could hand a host registry and a sandbox to the
			// same context: the boolean is never an escape from the boundary.
			if (context.sandbox && context.sandbox.spawnDetached === undefined) {
				return {
					success: false,
					output: '',
					error: SANDBOX_CANNOT_DETACH,
				}
			}
			// Refused, not degraded to `cmd &`. The fallback is not a lesser
			// version of this: under the local sandbox's `linux-namespace` tier
			// the wrapping `sh` is PID 1 of a fresh PID namespace, so the
			// backgrounded grandchild dies the moment that shell exits — on the
			// successful path, in milliseconds, looking like it worked. Telling
			// the model its watcher is running when it is already dead is worse
			// than telling it backgrounding is unavailable here.
			if (!context.backgroundJobs) {
				return {
					success: false,
					output: '',
					error:
						'run_in_background was requested, but this host provides no background job registry. Run the command in the foreground, or raise `timeout` up to the tool maximum.',
				}
			}
			const jobLabel = input.description?.replace(/\s+/gu, ' ').trim() || undefined
			try {
				const job = context.backgroundJobs.start({
					command: input.command,
					workingDirectory: startDirectory,
					...(jobLabel !== undefined ? { description: jobLabel } : {}),
				})
				// `start` returns before the process exists, and a spawn that
				// fails (no such shell, bad directory) reports a tick later.
				// Wait for that one event so "Started" is never said of a job
				// that could not start. No timer: it settles on spawn or error.
				const startup = await context.backgroundJobs.awaitStarted?.(job.id)
				if (startup?.error !== undefined) {
					return {
						success: false,
						output: '',
						error: `${startup.error} (job ${job.id} did not run).`,
						data: { jobId: job.id, background: true, startFailed: true },
					}
				}
				return {
					success: true,
					output: backgroundStartedMessage(job.id, job.outputFile),
					data: {
						jobId: job.id,
						background: true,
						...(job.outputFile === undefined ? {} : { outputFile: job.outputFile }),
					},
					facts: {
						kind: 'command',
						command: input.command,
						background: true,
						jobId: job.id,
					},
					// Only started: what the job does is told by its own exit notice.
					launched: true,
				}
			} catch (err) {
				// The per-owner cap, most likely. A refusal that names the limit
				// is actionable; a generic failure sends the model round again.
				return {
					success: false,
					output: '',
					error: err instanceof Error ? err.message : String(err),
				}
			}
		}

		// Sandbox-aware: route through sandbox.exec() when available.
		//
		// `context.workingDirectory` is the HOST-side workspace path the
		// SDK consumer chose for the turn (e.g. `/var/lib/<host>/sessions/<task>`),
		// which is meaningless inside the sandbox container. Forwarding
		// it as `cwd` would either land on a path that doesn't exist
		// (and the worker would `mkdir -p` it inside the container,
		// silently divorcing the model's filesystem view from where its
		// deliverables actually need to land) or, in the case of the
		// `container:docker` worker, fail the workspace-confinement
		// guard outright. The right behaviour is to let the worker
		// fall through to its own default (`NAMZU_SANDBOX_WORKSPACE`
		// → the per-task mount root the host configured at provider
		// construction time). Tools that need a sub-cwd inside the
		// sandbox can be added later as an explicit
		// `SandboxExecOptions.workspaceRelativeCwd` field; the bash
		// builtin doesn't have that requirement today.
		const onOutput = shellProgress(context.report, context.abortSignal)
		if (context.sandbox && !leaveSandbox) {
			// bash if the guest has it, `/bin/sh` if not; read in the `sh`
			// dialect, which holds for both.
			const launch = sandboxShellSpawn(input.command, true)
			const result = await context.sandbox.exec(launch.file, launch.args, {
				timeout: input.timeout,
				...(context.env ? { env: withoutBashStartup(context.env) } : {}),
				// Same reason as the host path below: a Stop must reach the
				// process, not just the promise waiting on it.
				signal: context.abortSignal,
				// The worker has always streamed its output; nothing asked for
				// it, so a command that ran for minutes said nothing until it
				// exited. `report` is ephemeral by design — it answers "is it
				// still working?" for a live view and is excluded from the
				// durable transcript — so this is a progress signal, not a
				// second copy of the output. `result.stdout` remains the
				// answer the model is given.
				onOutput,
			})

			// The sandbox reports when IT clipped a stream. Dropping those
			// flags meant the model saw a complete-looking result that had
			// silently lost its tail — and the kernel's own convention is
			// that it does not truncate silently.
			const clipped = [
				result.stdoutTruncated ? 'stdout' : '',
				result.stderrTruncated ? 'stderr' : '',
			].filter(Boolean)

			const output = [
				formatShellOutput(result.stdout, result.stderr),
				clipped.length > 0
					? `[${clipped.join(' and ')} was truncated by the sandbox output cap. The omitted output is unavailable in this result. Use a saved artifact or a read-only observation; do not repeat a state-changing action to recover its output.]`
					: '',
				result.attribution ? `[${result.attribution.message}]` : '',
				commandNotFoundHint(result.exitCode, mergedOutput(result.stdout, result.stderr)) ?? '',
				bareRepositoryHint(mergedOutput(result.stdout, result.stderr)) ?? '',
				interactiveGitNote(input.command) ?? '',
				(await broadSearch(input.command)) ?? '',
			]
				.filter(Boolean)
				.join('\n\n')

			onOutput?.ended(
				result.timedOut ||
					judgeExit(input.command, result.exitCode).isError ||
					result.attribution?.kind === 'runner-failure',
			)

			if (
				result.exitCode === 0 &&
				!result.timedOut &&
				!result.attribution &&
				clipped.length === 0 &&
				result.stderr === ''
			) {
				const picture = await dataImageResult(result.stdout, context.abortSignal)
				if (picture) {
					return {
						...picture,
						data: { ...(picture.data as object), sandboxed: true },
						facts: commandFacts({
							command: input.command,
							exitCode: 0,
							stdout: picture.output,
							stderr: '',
						}),
					}
				}
			}
			const judged = result.timedOut ? undefined : judgeExit(input.command, result.exitCode)
			const answered =
				judged !== undefined && !judged.isError && result.attribution?.kind !== 'runner-failure'
			const exitLine =
				answered && result.exitCode !== 0 ? exitCodeLine(result.exitCode, judged?.note) : ''
			return {
				success: answered,
				output: [output || '(no output)', exitLine].filter(Boolean).join('\n'),
				data: {
					exitCode: result.exitCode,
					...(judged?.note ? { exitNote: judged.note } : {}),
					sandboxed: true,
					timedOut: result.timedOut,
					stdoutTruncated: result.stdoutTruncated ?? false,
					stderrTruncated: result.stderrTruncated ?? false,
					...(result.attribution ? { sandboxAttribution: result.attribution.kind } : {}),
				},
				error: result.timedOut
					? `Command timed out after ${input.timeout}ms. Any captured output before the deadline is above.${timeLimitNote(input)}`
					: result.attribution?.kind === 'runner-failure'
						? 'The sandbox launcher failed before the command ran (runner failure, not a command failure).'
						: !answered
							? result.attribution?.kind === 'denial'
								? `Command exited with code ${result.exitCode}; looks like a sandbox denial`
								: result.attribution?.kind === 'network-cut'
									? `Command exited with code ${result.exitCode}; the sandbox has no network`
									: `Command exited with code ${result.exitCode}`
							: undefined,
				facts: commandFacts({
					command: input.command,
					exitCode: result.exitCode,
					...(judged?.note ? { exitNote: judged.note } : {}),
					timedOut: result.timedOut,
					stdout: result.stdout,
					stderr: result.stderr,
				}),
			}
		}

		// The owned runner retains stdout/stderr on non-zero exit and timeout,
		// so a failed command still returns the evidence explaining its failure.
		// The inherited half is scrubbed; `context.env` is not. Inheritance is
		// implicit — nobody decided this command should see `process.env` — while
		// a `context.env` key is one a host wrote on purpose. See
		// `../env-scrub.ts` for why this is a denylist here and an allowlist in
		// the sandbox, and for what it therefore does not catch.
		const inherited = scrubInheritedEnv()

		// Where a job registry can take the process over, running out of time
		// moves the command to the background instead of killing it: a build
		// stopped at two minutes loses everything it did, and a wait loses its
		// wait. Nowhere else (no registry, a sandboxed turn, a one-off sandbox
		// escape) is there anything to hand the process to, so those keep the kill.
		const adopt = context.backgroundJobs?.adopt?.bind(context.backgroundJobs)
		const adoptLabel = input.description?.replace(/\s+/gu, ' ').trim() || undefined
		const canHandOff =
			adopt !== undefined && context.sandbox === undefined && !backgroundTasksDisabled()
		const adoptRunning = (running: {
			child: Parameters<NonNullable<typeof adopt>>[0]['child']
			initialOutput: Parameters<NonNullable<typeof adopt>>[0]['initialOutput']
		}) =>
			adopt?.({
				command: input.command,
				...(adoptLabel !== undefined ? { description: adoptLabel } : {}),
				child: running.child,
				workingDirectory: context.workingDirectory,
				initialOutput: running.initialOutput,
			}).id
		// Offered for hand-over once it has run long enough to be worth moving.
		let offerTimer: ReturnType<typeof setTimeout> | undefined
		let withdrawOffer: (() => void) | undefined
		const offer = context.backgroundJobs?.registerForeground?.bind(context.backgroundJobs)

		// The directory carries over between calls of a session on a POSIX host
		// shell or Git Bash on Windows; the shell records where it ended, read back in `finally`.
		const hostShell = hostCommandShell()
		const carryDirectory =
			context.sandbox === undefined &&
			typeof context.sessionId === 'string' &&
			hostShell.path !== undefined &&
			(hostShell.windows !== true || isWindowsBash(hostShell))
		const cwdFile = carryDirectory && input.workdir === undefined ? newCwdFile() : undefined
		let settled = false
		const settle = async (): Promise<string | undefined> => {
			const gone =
				goneDirectory === undefined
					? undefined
					: cwdGoneNotice(
							context.workingDirectory,
							goneDirectory.directory,
							goneDirectory.redirected,
						)
			// A `cd` that stays is the model's own move: the result points at `workdir` and absolute
			// paths. Nothing is asked or refused because of it.
			const dropped =
				stripped?.dropped === true
					? DROPPED_CD_NOTICE
					: context.sandbox === undefined && usesCd(input.command)
						? CD_ELSEWHERE_NOTICE
						: undefined
			if (cwdFile === undefined) return [gone, dropped].filter(Boolean).join('\n') || undefined
			settled = true
			const reset = await recordDirectory(
				context.sessionId,
				cwdFile,
				context,
				context.workingDirectoryChanged,
				{ windowsBash: isWindowsBash(hostShell) },
			)
			return [gone, dropped, reset].filter(Boolean).join('\n') || undefined
		}

		// The person's login PATH (version managers, Homebrew) is read once per process by a short
		// background shell; the first command waits for it at most the read's own limit.
		// A test run is hermetic and never asks the machine's shell.
		if (process.env.VITEST === undefined) {
			await startLoginPathRead({ debug: (message) => context.log('info', message) })
		}
		// Found once per process by a file check (a valid runtime.json and the interpreter file), no
		// process is started and nothing is timed: a runtime that is present goes on PATH, as any
		// bundled runtime does. A machine without the runtime changes nothing.
		const pythonChecking = startPythonRuntimeCheck()
		if (!pythonRuntimeChecked()) await pythonChecking
		const pythonRuntime = presentPythonRuntime()
		// A command that installs a library makes (on first use) and waits for the writable layer, so the install lands in it
		// and not in the read-only base; any other command takes the layer only when it is ready.
		const mentionsPip = pythonRuntime !== undefined && commandMentionsPip(input.command)
		const pythonLayer = mentionsPip ? await settledPythonLayer() : readyPythonLayer()

		try {
			const {
				stdout,
				stderr,
				stdoutBytes,
				stderrBytes,
				backgroundedJobId,
				backgroundedBy,
				leftRunning,
				spilled,
			} = await execHostShell(
				// A recursive grep is answered by the bundled ripgrep; see `fast-grep.ts`.
				withFastGrep(
					cwdFile === undefined
						? input.command
						: withCwdCapture(input.command, cwdFile, { windowsBash: isWindowsBash(hostShell) }),
				),
				{
					cwd: startDirectory,
					timeout: input.timeout,
					mergeStderr: true,
					// Last: a folder the model wrote that looks like a repository must not
					// get git to run the program its config names (see git-config-env.ts).
					env: shellEnvironment(
						{ ...inherited.env, ...context.env },
						{
							python: { runtime: pythonRuntime, layer: pythonLayer },
							pluginBinDirs: [...(context.pluginBinDirs?.() ?? []), ...bundledToolDirectories()],
						},
					),
					maxBuffer: DEFAULT_BASH_MAX_BUFFER_BYTES,
					...(context.toolOutputDirectory !== undefined
						? { spillDirectory: context.toolOutputDirectory }
						: {}),
					signal: context.abortSignal,
					onOutput,
					...(canHandOff
						? {
								onTimeout: adoptRunning,
								// For the person's own "move this to the background", and for a
								// turn ended so their message can go first. A stop is neither:
								// it kills the command and what it started.
								adopt: adoptRunning,
								...(offer
									? {
											onRunning: (control: {
												background(reason: 'user' | 'message'): boolean
											}) => {
												offerTimer = setTimeout(() => {
													withdrawOffer = offer({
														command: input.command,
														background: (reason) => control.background(reason),
													})
												}, FOREGROUND_HANDOFF_AFTER_MS)
												offerTimer.unref?.()
											},
										}
									: {}),
							}
						: {}),
				},
			)
			if (backgroundedJobId !== undefined) {
				const timedOut = backgroundedBy === 'timeout'
				return {
					success: true,
					output: [
						formatShellOutput(stdout, stderr) || NOTHING_PRINTED_YET,
						...(spilled ?? []).map(spillNotice),
						timedOut || backgroundedBy === undefined
							? movedToBackgroundMessage(backgroundedJobId, input.timeout)
							: handedOffMessage(backgroundedJobId, backgroundedBy),
						// Still searching, so said now: no later result of this call will.
						(await broadSearch(input.command)) ?? '',
					]
						.filter(Boolean)
						.join('\n\n'),
					data: {
						jobId: backgroundedJobId,
						background: true,
						...(timedOut || backgroundedBy === undefined ? { timedOut: true } : {}),
						movedToBackground: true,
						...(backgroundedBy ? { backgroundedBy } : {}),
						...(spilled !== undefined
							? { outputFiles: spilled.map(({ stream, path }) => ({ stream, path })) }
							: {}),
					},
					facts: {
						kind: 'command',
						command: input.command,
						background: true,
						continued: true,
						jobId: backgroundedJobId,
						...(timedOut || backgroundedBy === undefined ? { timeLimitMs: input.timeout } : {}),
					},
				}
			}
			onOutput?.ended(false)
			const reset = await settle()
			await creditShellReads(input.command, context, startDirectory)
			// A command whose whole output is one data:image block gave a picture.
			if (
				spilled === undefined &&
				!leftRunning &&
				!reset &&
				(stdoutBytes ?? stdout.length) <= stdout.length
			) {
				const picture = await dataImageResult(stdout, context.abortSignal)
				if (picture) {
					return {
						...picture,
						facts: commandFacts({
							command: input.command,
							exitCode: 0,
							stdout: picture.output,
							stderr: '',
						}),
					}
				}
			}
			return {
				success: true,
				output: withResetNotice(
					withLeftRunningNotice(
						withSpillNotices(
							[
								formatShellOutput(stdout, stderr, stdoutBytes, stderrBytes) || '(no output)',
								interactiveGitNote(input.command) ?? '',
								(await broadSearch(input.command)) ?? '',
							]
								.filter(Boolean)
								.join('\n\n'),
							spilled,
						),
						leftRunning,
					),
					reset,
				),
				data: {
					exitCode: 0,
					...(spilled !== undefined
						? { outputFiles: spilled.map(({ stream, path }) => ({ stream, path })) }
						: {}),
					...(leftRunning === true ? { leftRunning: true } : {}),
					...(leaveSandbox ? { sandboxed: false, sandboxEscape: true } : {}),
				},
				facts: commandFacts({
					command: input.command,
					exitCode: 0,
					stdout,
					stderr,
					stdoutBytes,
					stderrBytes,
				}),
			}
		} catch (err) {
			const failure = err as NodeJS.ErrnoException & {
				stdout?: string
				stderr?: string
				stdoutBytes?: number
				stderrBytes?: number
				stdoutTruncated?: boolean
				stderrTruncated?: boolean
				code?: number | string
				killed?: boolean
				signal?: string
				timedOut?: boolean
				leftRunning?: boolean
				spilled?: SpilledStream[]
			}

			// A caller-owned Stop is the caller's, not a command failure.
			if (context.abortSignal?.aborted) throw err

			// A maxBuffer stop or an ordinary signal is not a deadline. The
			// runner latches the first cancellation cause before signalling.
			const timedOut = failure.timedOut === true
			const exitCode = typeof failure.code === 'number' ? failure.code : undefined
			const spilledNotices = (failure.spilled ?? []).map(spillNotice)
			const spilledStreamNames = new Set((failure.spilled ?? []).map((one) => one.stream))
			const clipped = [
				failure.stdoutTruncated && !spilledStreamNames.has('stdout') ? 'stdout' : '',
				failure.stderrTruncated && !spilledStreamNames.has('stderr') ? 'stderr' : '',
			].filter(Boolean)
			// Only the failure path reports removed variables (in `data`, for the
			// kernel's notice). A successful command did not need to know; a failing
			// one is where "authentication failed" has to be distinguishable from
			// "the variable was withheld".
			// A status the command uses to answer (no match, files differ) is a
			// result, not a failure; the model sees it as an ordinary call.
			const judged =
				!timedOut && exitCode !== undefined ? judgeExit(input.command, exitCode) : undefined
			const answered = judged !== undefined && !judged.isError
			onOutput?.ended(!answered)
			const reset = await settle()
			const output = [
				formatShellOutput(failure.stdout, failure.stderr, failure.stdoutBytes, failure.stderrBytes),
				...spilledNotices,
				clipped.length > 0
					? `[${clipped.join(' and ')} ${clipped.length === 1 ? 'was' : 'were'} truncated by the host output cap. The omitted output is unavailable in this result.]`
					: '',
				failure.leftRunning === true ? LEFT_RUNNING_NOTICE : '',
				commandNotFoundHint(exitCode, mergedOutput(failure.stdout, failure.stderr)) ?? '',
				bareRepositoryHint(mergedOutput(failure.stdout, failure.stderr)) ?? '',
				interactiveGitNote(input.command) ?? '',
				(await broadSearch(input.command)) ?? '',
			]
				.filter(Boolean)
				.join('\n\n')

			return {
				success: answered,
				output: withResetNotice(
					[
						output || '(no output)',
						answered && exitCode !== undefined && exitCode !== 0
							? exitCodeLine(exitCode, judged?.note)
							: '',
					]
						.filter(Boolean)
						.join('\n'),
					reset,
				),
				data: {
					...(exitCode !== undefined ? { exitCode } : {}),
					...(judged?.note ? { exitNote: judged.note } : {}),
					// How many variables were removed, for the kernel's own notice; the
					// model's result stays what the command printed.
					...(!answered && inherited.dropped.length > 0
						? { withheldEnv: inherited.dropped.length }
						: {}),
					...(leaveSandbox ? { sandboxed: false, sandboxEscape: true } : {}),
					timedOut,
					...(failure.spilled !== undefined && failure.spilled.length > 0
						? { outputFiles: failure.spilled.map(({ stream, path }) => ({ stream, path })) }
						: {}),
					stdoutTruncated: failure.stdoutTruncated ?? false,
					stderrTruncated: failure.stderrTruncated ?? false,
					...(failure.signal ? { signal: failure.signal } : {}),
				},
				error: answered
					? undefined
					: timedOut
						? `Command timed out after ${input.timeout}ms. Any output it produced before the deadline is above.${timeLimitNote(input)}`
						: exitCode !== undefined
							? `Command exited with code ${exitCode}`
							: failure.message.startsWith('Command failed')
								? failure.signal
									? killedBySignalMessage(failure.signal)
									: failure.message
								: `Command failed: ${failure.message}`,
				facts: commandFacts({
					command: input.command,
					...(exitCode !== undefined ? { exitCode } : {}),
					...(judged?.note ? { exitNote: judged.note } : {}),
					timedOut,
					...(failure.signal ? { signal: failure.signal } : {}),
					stdout: failure.stdout ?? '',
					stderr: failure.stderr ?? '',
					...(failure.stdoutBytes !== undefined ? { stdoutBytes: failure.stdoutBytes } : {}),
					...(failure.stderrBytes !== undefined ? { stderrBytes: failure.stderrBytes } : {}),
				}),
			}
		} finally {
			if (cwdFile !== undefined && !settled) await rm(cwdFile, { force: true })
			if (offerTimer !== undefined) clearTimeout(offerTimer)
			withdrawOffer?.()
			// What a pip command added is written down, so a newer runtime gets it back.
			if (pythonRuntime !== undefined && pythonLayer !== undefined && mentionsPip) {
				void recordAddedPackages(pythonRuntime).catch(() => undefined)
			}
		}
	},
})

/**
 * What a finished command did, as typed fields for the person's view: the exit
 * code, each stream on its own as a head-and-tail window, and whether the
 * output was bytes rather than text. The model's text (labels, the withheld
 * environment note) is not an input here and is never reproduced.
 */
export function commandFacts(input: {
	command: string
	exitCode?: number
	exitNote?: string
	timedOut?: boolean
	signal?: string
	stdout: string
	stderr: string
	stdoutBytes?: number
	stderrBytes?: number
	shell?: 'powershell'
}): ToolFacts {
	const outBinary = looksBinary(input.stdout)
	const errBinary = looksBinary(input.stderr)
	const outBytes = input.stdoutBytes ?? Buffer.byteLength(input.stdout, 'utf8')
	const errBytes = input.stderrBytes ?? Buffer.byteLength(input.stderr, 'utf8')
	const binaryBytes = (outBinary ? outBytes : 0) + (errBinary ? errBytes : 0)
	return {
		kind: 'command',
		command: input.command,
		...(input.shell !== undefined ? { shell: input.shell } : {}),
		...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
		...(input.exitNote ? { exitNote: input.exitNote } : {}),
		...(input.timedOut ? { timedOut: true } : {}),
		...(input.signal ? { signal: input.signal } : {}),
		...(input.stdout && !outBinary ? { stdout: windowText(input.stdout, outBytes) } : {}),
		...(input.stderr && !errBinary ? { stderr: windowText(input.stderr, errBytes) } : {}),
		...(outBinary || errBinary ? { binary: { bytes: binaryBytes } } : {}),
	}
}

/**
 * The command's output as the model reads it: no labels, one stream. The shell
 * writes stderr to the stdout pipe (see `MERGE_STDERR_PREFIX`), so what is here
 * is in the order it was written; a second stream, where a shell could not be
 * merged, follows the first. Binary bytes, redrawn lines and escape sequences
 * are reduced (see `shell-model-text.ts`); the person's view keeps the raw text.
 *
 * Shared by the success and failure paths so a command tells the model the
 * same shape either way.
 */
export function formatShellOutput(
	stdout: string | undefined,
	stderr: string | undefined,
	stdoutBytes?: number,
	stderrBytes?: number,
): string {
	return [
		stdout ? modelShellText(stdout, stdoutBytes) : '',
		stderr ? modelShellText(stderr, stderrBytes) : '',
	]
		.filter(Boolean)
		.join('\n')
}

/** The note on a search from the top of a disk; its reading of the line is loaded by the first command. */
async function broadSearch(command: string): Promise<string | undefined> {
	// The command has run: a file that no longer loads (the package was replaced under an open
	// session) costs the note, never the command's result.
	const loaded = await import('./search-root-note.js').catch(() => undefined)
	return loaded?.broadSearchNote(command)
}

/** Everything the command printed, for the hints that look for a phrase in it. */
function mergedOutput(stdout: string | undefined, stderr: string | undefined): string {
	return [stdout, stderr].filter(Boolean).join('\n')
}

function withSpillNotices(output: string, spilled: SpilledStream[] | undefined): string {
	return spilled === undefined || spilled.length === 0
		? output
		: [output, ...spilled.map(spillNotice)].join('\n\n')
}

/** Said when the shell is done and a program it started is still running. */
export const LEFT_RUNNING_NOTICE = 'Started; a program it launched is still running.'

export function withLeftRunningNotice(output: string, leftRunning: boolean | undefined): string {
	return leftRunning === true ? `${output}\n\n${LEFT_RUNNING_NOTICE}` : output
}

/** The result text with the directory-reset line, when there is one, on its own last line. */
export function withResetNotice(output: string, notice: string | undefined): string {
	return notice === undefined ? output : `${output}\n${notice}`
}

/**
 * The notice text for the credential-shaped variables left out of a command's
 * environment (see {@link withheldEnvNoticeText}). It is sent as a notice after
 * the tool batch, never written into the command's result.
 */
export function describeWithheldEnv(dropped: readonly string[]): string {
	return withheldEnvNoticeText(dropped.length)
}

/** What a command the time limit killed adds: what it had done stands, unless it only reads. */
function timeLimitNote(input: BashInput): string {
	return bashInputIsReadOnly(input) ? '' : ` ${STOPPED_CALL_ADVICE}`
}

/**
 * The same tool, whose description gains the Windows guidance when the host
 * shell is Git Bash. Resolved on first read, not at import: finding Git Bash
 * runs `where.exe`, which a program that only imports the SDK must not pay.
 */
export const BashTool: typeof BashToolBase = Object.defineProperty(
	{ ...BashToolBase },
	'description',
	{
		enumerable: true,
		configurable: true,
		get: () => {
			const shell = hostCommandShell()
			return isWindowsShell(shell)
				? `${bashDescription(CWD_NOT_CARRIED, shell.dialect === 'cmd' ? WAIT_CMD : WAIT_POSIX)} ${windowsShellGuidance(shell)}`
				: hasFastGrep()
					? `${BASH_DESCRIPTION} ${FAST_GREP_NOTE}`
					: BASH_DESCRIPTION
		},
	},
)

/**
 * {@link BashTool} with a terminal mode: `tty: true` runs the command in a
 * pseudo-terminal that `write_stdin` types into. Offered by a host whose job
 * registry can open terminals (`BackgroundJobRegistry`'s `ptyLoader`); it
 * replaces `BashTool` under the same name. The same call without `tty` is
 * `BashTool`'s own.
 */
export const TerminalBashTool: ToolDefinition<TerminalBashInput> = Object.defineProperty(
	// Everything `bash` does with a call it does with this input's extra fields beside it.
	{
		...(BashToolBase as unknown as ToolDefinition<TerminalBashInput>),
		inputSchema: terminalInputSchema,
	},
	'description',
	{
		enumerable: true,
		configurable: true,
		get: () => BashTool.description.replace(COMMAND_HAS_NO_INPUT, COMMAND_INPUT_WITH_TERMINAL),
	},
)
