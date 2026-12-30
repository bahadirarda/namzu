import { type Stats, closeSync, fstatSync, openSync } from 'node:fs'
import { ReadStream } from 'node:tty'
import { readStdin } from '../commands/stdin.js'

/** The Windows device name of the console's input buffer. */
export const CONSOLE_INPUT_DEVICE = String.raw`\\.\CONIN$`

export interface ConsoleInput {
	readonly stream: NodeJS.ReadStream
	/** Give the console back. */
	release(): void
}

/**
 * The console's own keyboard, for a Windows process whose standard input is not it.
 *
 * Electron's executable run as a plain interpreter is a Windows-subsystem program: on
 * a pseudo-console its standard output is the console but its standard input is a null
 * device, so `process.stdin` is not a terminal and the interactive screen cannot read
 * keys or switch to raw mode. The console input device opens independently of the
 * standard handles. This returns a terminal stream on it only when that is the situation
 * (Windows, output a terminal, input not), and `undefined` everywhere else, including
 * when the device cannot be opened, so an ordinary launch is untouched.
 */
export function openConsoleInput(
	streams: {
		readonly stdin: { readonly isTTY?: boolean }
		readonly stdout: { readonly isTTY?: boolean }
	} = process,
	platform: NodeJS.Platform = process.platform,
	io: {
		open(path: string): number
		close(fd: number): void
		stream(fd: number): NodeJS.ReadStream
	} = {
		open: (path) => openSync(path, 'r+'),
		close: closeSync,
		stream: (fd) => new ReadStream(fd) as unknown as NodeJS.ReadStream,
	},
): ConsoleInput | undefined {
	if (platform !== 'win32' || streams.stdin.isTTY === true || streams.stdout.isTTY !== true)
		return undefined
	let fd: number
	try {
		fd = io.open(CONSOLE_INPUT_DEVICE)
	} catch {
		return undefined
	}
	try {
		const stream = io.stream(fd)
		return { stream, release: () => stream.destroy() }
	} catch {
		try {
			io.close(fd)
		} catch {
			/* Nothing was opened that needs closing. */
		}
		return undefined
	}
}

/** Piped text past this size is refused: a file that large is better mentioned with `@`. */
export const MAX_PIPED_BYTES = 10 * 1024 * 1024

/**
 * How long Windows input that says nothing is waited for. A pipeline and an inherited pipe nobody
 * writes to look the same there, so a producer gets this long to say its first word.
 */
const WINDOWS_FIRST_BYTE_MS = 5_000

export type PipedInput =
	| {
			readonly text: string
			/** Windows: the pipe was given up on before it said anything; it may have had more. */
			readonly late?: true
	  }
	| { readonly error: string }

/** A plain line for the person while their piped input is read, before the screen is up. */
function say(line: string): void {
	process.stderr.write(`${line}\n`)
}

/**
 * `git diff | namzu`: reads what was piped in, then makes the terminal the
 * process's standard input again, so the screen can read keys and a program
 * started from it (an editor) gets the terminal and not the spent pipe. On
 * Windows the console takes the place of `process.stdin`, whatever the pipe
 * held; a program started by Namzu still inherits the spent pipe there.
 */
export async function takePipedInput(
	platform: NodeJS.Platform = process.platform,
	/** `keys: false` reads the pipe alone, for a start that reads no key here (`--bg`). */
	options: { readonly keys?: boolean } = {},
): Promise<PipedInput> {
	const keys = options.keys !== false
	const terminal = platform === 'win32' ? CONSOLE_INPUT_DEVICE : '/dev/tty'
	// Asked before anything is read, so nothing is consumed that cannot be used.
	try {
		if (keys) closeSync(openSync(terminal, 'r+'))
	} catch {
		return {
			error:
				'Input is piped and there is no terminal to read your keys from. Run namzu -p "<prompt>" to get an answer without the screen.',
		}
	}
	const pipe = process.stdin
	let kind: Stats | undefined
	try {
		kind = fstatSync(0)
	} catch {
		kind = undefined
	}
	// A pipeline or `< file` ends by itself, however slow its producer is. Anything
	// else (an inherited socket nobody writes to) is only given a moment.
	const ends = kind?.isFile() === true || (platform !== 'win32' && kind?.isFIFO() === true)
	const slow = setTimeout(() => {
		say('Reading the piped input. Press Ctrl-C to stop.')
	}, 500)
	let text: string
	try {
		text = await readStdin({
			deadline: !ends,
			limit: MAX_PIPED_BYTES,
			...(platform === 'win32' ? { firstByteMs: WINDOWS_FIRST_BYTE_MS } : {}),
		})
	} catch (error) {
		return {
			error: `The piped input could not be read: ${error instanceof Error ? error.message : String(error)}`,
		}
	} finally {
		clearTimeout(slow)
	}
	if (Buffer.byteLength(text) > MAX_PIPED_BYTES)
		return {
			error: 'The piped input is over 10 MB. Save it to a file and mention it with @ instead.',
		}
	if (text.includes('\0'))
		return {
			error:
				'The piped input is not text, so it was not used. Save it to a file and mention it with @ instead.',
		}
	const late = platform === 'win32' && !ends && text === '' && !pipe.readableEnded
	if (late) say('Nothing arrived on the piped input, so it was not used.')
	if (!keys) return { text, ...(late ? { late: true } : {}) }
	// A file stream would close descriptor 0 later, under the terminal; it holds nothing open.
	// On Windows the pipe is let go whatever it held, so it cannot hold the process open or take keys.
	if (platform === 'win32' || kind?.isFIFO() || kind?.isSocket()) pipe.destroy()
	if (platform !== 'win32') {
		try {
			closeSync(0)
		} catch {
			// Already closed: the next open takes its place all the same.
		}
	}
	// The lowest free descriptor is the one just closed, so the terminal is descriptor 0.
	// Windows keeps descriptor 0 (closing it is ignored there) and only the stream changes.
	const stream = new ReadStream(openSync(terminal, 'r+'))
	Object.defineProperty(process, 'stdin', {
		configurable: true,
		enumerable: true,
		get: () => stream,
	})
	return { text, ...(late ? { late: true } : {}) }
}
