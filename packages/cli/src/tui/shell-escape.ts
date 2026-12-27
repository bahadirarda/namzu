/**
 * `!command` — the operator's own shell command, run without the model.
 *
 * What other coding agents call bash mode: a line that starts with `!` is
 * not a prompt, it is a command the operator wants run right now, with the
 * output in the transcript where the model will see it on the next turn.
 * It runs on the host with the operator's authority, exactly as typing it
 * in another terminal would — so it is not the model's `bash`, it does not
 * pass the authorization gate, and it does not enter the sandbox. That is
 * the point: the operator is not a tool call.
 *
 * It has no time limit, as in a terminal: it ends by itself or when the person
 * stops it, and then its whole process group goes. The transcript and the
 * conversation keep the END of long output; the whole of it is in a file, up to
 * the shell runner's file limit, past which the command is stopped.
 *
 * In the terminal it runs in the person's own shell with their aliases and
 * functions (`shell-snapshot.ts`), where that can be had.
 */

import { execHostShell, hostCommandShell } from '@namzu/sdk'

import type { PersonShell, PersonShellLine } from './shell-snapshot.js'

export const SHELL_ESCAPE_MAX_OUTPUT_CHARS = 20_000
/**
 * Past this many bytes the whole output is written to a file too. Below what the
 * conversation's record keeps, so whatever is cut anywhere is in that file.
 */
const SHELL_ESCAPE_FILE_BYTES = 6_000

export interface ShellEscapeResult {
	readonly output: string
	readonly exitCode: number | null
	readonly timedOut: boolean
	readonly truncated: boolean
	readonly durationMs: number
	/** The operator stopped it (the signal fired); nothing about it is worth a turn. */
	readonly interrupted?: boolean
	/** It was stopped because it printed more than can be kept. */
	readonly overflow?: boolean
	/** The file that holds what it printed, when that was too long to keep here. */
	readonly fullOutputPath?: string
}

/** The command behind a `!` line, or null when the line is not one. */
export function shellEscapeCommand(line: string): string | null {
	if (!line.startsWith('!')) return null
	const command = line.slice(1).trim()
	return command.length > 0 ? command : null
}

/** Said when a second `!` command is entered while one still runs; it stays in the box. */
export const SHELL_BUSY_NOTICE = 'A command is still running. Wait for it, or stop it with Esc.'

/**
 * A message that starts with `!` and is not a command keeps one space before it
 * in the prompt history, so recalling it never enters shell mode.
 */
export function proseHistoryLine(text: string): string {
	return text.startsWith('!') ? ` ${text}` : text
}

/** A line that only changes folder: `cd`, `pushd` or `popd` with its arguments and nothing after. */
const FOLDER_CHANGE_ONLY =
	/^\s*(?:cd|pushd|popd)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|<>()`"']+))*\s*$/u

export async function runShellEscape(
	command: string,
	options: {
		readonly cwd: string
		/** A deadline for a caller that wants one; a person's own command has none. */
		readonly timeoutMs?: number
		readonly signal?: AbortSignal
		/** Called as output arrives, with what is kept of it and the line breaks seen so far. */
		readonly onOutput?: (output: string, lineBreaks: number) => void
		/** The person's shell; without it, or when it gives nothing, the line runs as the model's would. */
		readonly personShell?: PersonShell
	},
): Promise<ShellEscapeResult> {
	const startedAt = Date.now()
	let output = ''
	let truncated = false
	let lineBreaks = 0
	const append = (data: string) => {
		for (let at = data.indexOf('\n'); at >= 0; at = data.indexOf('\n', at + 1)) lineBreaks++
		output += data
		if (output.length > SHELL_ESCAPE_MAX_OUTPUT_CHARS) {
			output = output.slice(-SHELL_ESCAPE_MAX_OUTPUT_CHARS).replace(/^[\uDC00-\uDFFF]/u, '')
			truncated = true
		}
		options.onOutput?.(output, lineBreaks)
	}
	let exitCode: number | null = 0
	let timedOut = false
	let overflow = false
	let fullOutputPath: string | undefined
	let own: PersonShellLine | undefined
	try {
		own = await options.personShell?.(command, options.signal)
		const done = await execHostShell(own?.line ?? command, {
			cwd: options.cwd,
			// No keyboard either way: git must not open an editor and wait.
			env: own ? { ...process.env, GIT_EDITOR: 'true' } : process.env,
			...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
			maxBuffer: SHELL_ESCAPE_FILE_BYTES,
			// One stream, so the file holds both in the order they were printed.
			mergeStderr: true,
			// Without the person's shell, the one the model's own `bash` tool runs in:
			// bash where the machine has it (arrays, `[[ ]]`, process substitution
			// work), the POSIX shell where it does not, and on Windows Git Bash, or cmd
			// without it.
			shell: own?.shell ?? hostCommandShell(),
			signal: options.signal,
			onOutput: ({ data }) => append(data),
		})
		fullOutputPath = done.spilled?.[0]?.path
	} catch (error) {
		const failure = error as Error & {
			code?: number | string
			timedOut?: boolean
			stdoutTruncated?: boolean
			stderrTruncated?: boolean
			spilled?: readonly { readonly path: string; readonly stopped?: boolean }[]
		}
		exitCode = options.signal?.aborted
			? null
			: typeof failure.code === 'number'
				? failure.code
				: null
		timedOut = failure.timedOut === true
		fullOutputPath = failure.spilled?.[0]?.path
		overflow =
			failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ||
			failure.spilled?.some((spill) => spill.stopped) === true
		// Output that went on into a file is whole; only without one is the rest lost.
		truncated ||=
			overflow ||
			(fullOutputPath === undefined &&
				(failure.stdoutTruncated === true || failure.stderrTruncated === true))
		// A spawn failure otherwise looks like an empty command result.
		// The runner's words quote what it ran: show the person's line, not the lines around it.
		if (!output && !timedOut && !overflow && !options.signal?.aborted)
			append(own ? failure.message.replace(own.line, () => command) : failure.message)
	}
	// Each command starts afresh, so a change of folder alone is put back: the person is told.
	if (exitCode === 0 && !options.signal?.aborted && FOLDER_CHANGE_ONLY.test(command))
		append(
			`${output && !output.endsWith('\n') ? '\n' : ''}The folder is unchanged: each ! command starts in ${options.cwd}\n`,
		)
	return {
		output,
		exitCode,
		timedOut,
		truncated,
		durationMs: Date.now() - startedAt,
		...(options.signal?.aborted ? { interrupted: true } : {}),
		...(overflow ? { overflow: true } : {}),
		...(fullOutputPath !== undefined ? { fullOutputPath } : {}),
	}
}

/** The line that stands for what is not shown, naming the file that holds it. */
function shellCutNote(result: ShellEscapeResult): string {
	const file = result.fullOutputPath ? ` Full output: ${result.fullOutputPath}` : ''
	return `… (output cut)${file}`
}

/** The output as the command's row shows it, its cut start said in the first line. */
export function shellEscapeRowLines(result: ShellEscapeResult): readonly string[] | undefined {
	const body = result.output.replace(/\n$/u, '')
	if (body.length === 0) return undefined
	const lines = body.split('\n')
	return result.truncated ? [shellCutNote(result), ...lines] : lines
}

/**
 * A command as one plain block of text. The terminal sends the model
 * {@link shellEscapeRecord} instead.
 */
export function describeShellEscapeForModel(command: string, result: ShellEscapeResult): string {
	const body = result.output.replace(/\n$/u, '')
	const cut =
		body.length > SHELL_ESCAPE_MODEL_CHARS
			? `${body.slice(0, SHELL_ESCAPE_MODEL_CHARS)}\n… (output cut)`
			: body
	return `$ ${command}\n${cut.length > 0 ? `${cut}\n` : ''}(${shellEscapeState(result)})`
}

export const SHELL_ESCAPE_MODEL_CHARS = 8_000

/** How a `!` command ended, in words: `exit 0`, `exit 2`, `stopped`, with `output cut` when shortened. */
function shellEscapeState(result: ShellEscapeResult): string {
	const state = result.interrupted
		? 'stopped'
		: result.overflow
			? 'stopped, too much output'
			: result.timedOut
				? `killed after ${Math.round((result.durationMs ?? 0) / 1000)}s`
				: result.exitCode === 0
					? 'exit 0'
					: `exit ${result.exitCode ?? '?'}`
	return `${state}${result.truncated ? ' · output cut' : ''}`
}

const SHELL_ROW_COMMAND_CHARS = 60

/**
 * The transcript row for a finished `!` command: `ls finished (exit 0, output
 * shortened)`, `make failed (exit 2)`, `sleep 99 was stopped`.
 */
export function describeShellEscape(command: string, result: ShellEscapeResult): string {
	const flat = command.trim().split('\n')[0]?.replace(/\s+/gu, ' ') ?? ''
	const label =
		flat.length > SHELL_ROW_COMMAND_CHARS ? `${flat.slice(0, SHELL_ROW_COMMAND_CHARS - 1)}…` : flat
	const shortened = result.truncated ? ', output shortened' : ''
	if (result.interrupted)
		return `${label} was stopped${shortened ? ` (${shortened.slice(2)})` : ''}`
	if (result.overflow) return `${label} was stopped: it printed too much`
	if (result.timedOut) {
		return `${label} was stopped after ${Math.round((result.durationMs ?? 0) / 1000)}s${shortened ? ` (${shortened.slice(2)})` : ''}`
	}
	if (result.exitCode === 0) return `${label} finished (exit 0${shortened})`
	return `${label} failed (exit ${result.exitCode ?? '?'}${shortened})`
}

/**
 * Text that could close or forge one of the record's own tags is defused: a
 * backslash goes after the `<`, whatever the case and however it is spaced
 * (`</shell-output>`, `</SHELL-Output>`, `< / shell-exit>`).
 */
function defuseShellTags(text: string): string {
	return text.replace(/<(\s*\/?\s*shell-)/giu, '<\\$1')
}

/** The inverse of {@link defuseShellTags}, for reading a recorded command back. */
function restoreShellTags(text: string): string {
	return text.replace(/<\\(\s*\/?\s*shell-)/giu, '<$1')
}

/** The longest command a record carries; the rest of the 8,000 characters is for the output. */
const SHELL_RECORD_COMMAND_CHARS = 1_000

/**
 * The `!` command as part of the conversation: what was run, what it printed
 * and how it ended, as one message. Unlike the one-turn context block, this is
 * a message, so it is in the history of every later request and comes back on
 * a resume. The whole record, tags included, stays within
 * {@link SHELL_ESCAPE_MODEL_CHARS}: the command is shortened first, then the
 * output takes what is left, its END kept.
 */
export function shellEscapeRecord(command: string, result: ShellEscapeResult): string {
	const shortCommand =
		command.length > SHELL_RECORD_COMMAND_CHARS
			? `${command.slice(0, SHELL_RECORD_COMMAND_CHARS - 1)}…`
			: command
	const input = `<shell-input>${defuseShellTags(shortCommand)}</shell-input>`
	// Sized with the longest exit line, so a cut never needs more room than was kept.
	const exitLine = (state: ShellEscapeResult) =>
		`<shell-exit>${shellEscapeState(state)}</shell-exit>`
	const frame = `${input}\n<shell-output></shell-output>\n${exitLine({ ...result, truncated: true })}`
	const room = Math.max(0, SHELL_ESCAPE_MODEL_CHARS - frame.length)
	const body = defuseShellTags(result.output.replace(/\n$/u, ''))
	const cut = body.length > room || result.truncated
	const note = `${shellCutNote(result)}\n`
	const keep = Math.max(0, room - note.length)
	const shown = cut
		? `${note}${keep === 0 ? '' : body.slice(-keep).replace(/^[\uDC00-\uDFFF]/u, '')}`
		: body
	return [
		input,
		`<shell-output>${shown}</shell-output>`,
		exitLine(cut ? { ...result, truncated: true } : result),
	].join('\n')
}

/** What a recorded `!` command holds, read back from its message. */
export interface ShellRecordParts {
	readonly command: string
	readonly output: string
	/** The result as the operator's row draws it. */
	readonly result: ShellEscapeResult
}

const SHELL_RECORD_SHAPE =
	/^<shell-input>([\s\S]*)<\/shell-input>\n<shell-output>([\s\S]*)<\/shell-output>\n<shell-exit>([^\n]*)<\/shell-exit>$/u

/** The parts of a `!` command's record, or `undefined` when the text is not one. */
export function parseShellRecord(content: string): ShellRecordParts | undefined {
	const match = SHELL_RECORD_SHAPE.exec(content)
	if (!match) return undefined
	const [, command = '', output = '', state = ''] = match
	const head = state.split(' · ')[0] ?? ''
	const killed = /^killed after (\d+)s$/u.exec(head)
	const exit = /^exit (\d+)$/u.exec(head)
	return {
		command: restoreShellTags(command),
		output: restoreShellTags(output),
		result: {
			output: output.length > 0 ? `${restoreShellTags(output)}\n` : '',
			exitCode: exit ? Number(exit[1]) : null,
			timedOut: killed !== null,
			truncated: state.includes('output cut'),
			durationMs: killed ? Number(killed[1]) * 1000 : 0,
			...(head === 'stopped' ? { interrupted: true as const } : {}),
			...(head === 'stopped, too much output' ? { overflow: true as const } : {}),
		},
	}
}

/**
 * Whether a finished `!` command starts a model turn by itself. Only where the
 * person asked for that (`tui.respondToShellCommands`, off by default), and never
 * for a command they stopped. A turn that is already running is not a reason to
 * skip: the record waits in the queue and goes out when the reply ends.
 */
export function shellEscapeStartsTurn(result: ShellEscapeResult, enabled: boolean): boolean {
	return enabled && result.interrupted !== true
}
