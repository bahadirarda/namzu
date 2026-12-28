/**
 * A server's output as the model asks to read it: all of it, the lines that look like errors, or
 * the lines holding a word. Only a view: the whole log stays where it was written.
 */

import { open } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'

export const DEFAULT_LOG_LINES = 50
export const MAX_LOG_LINES = 200

/** The words the errors-only view goes by. */
export const ERROR_WORDS = ['error', 'exception', 'failed', 'fatal', 'traceback'] as const
const ERROR = new RegExp(ERROR_WORDS.join('|'), 'iu')

/** The end of a log read from its file: further back than this is not looked at. */
const MAX_READ_BYTES = 4 * 1024 * 1024
const MAX_LINE_CHARS = 1_000

export interface LogQuery {
	readonly errors?: boolean
	readonly search?: string
	readonly lines?: number
}

export interface LogView {
	/** The last of the matching lines, oldest first. */
	readonly lines: readonly string[]
	/** How many lines matched in all. */
	readonly matched: number
}

/** A line that goes on from the one above: a stack frame, or what an error wrote below it. */
const CONTINUES = /^(?:\s|at |Caused by\b|\}|\])/u
const TRACEBACK = /^Traceback /u

/**
 * The lines grouped as a program writes an error: a line with everything that goes on from it. A
 * Python traceback also takes the unindented line that names the exception.
 */
function blocks(lines: readonly string[]): string[][] {
	const found: string[][] = []
	let namesNext = false
	for (const line of lines) {
		const current = found.at(-1)
		if (current && line !== '' && CONTINUES.test(line)) {
			current.push(line)
			continue
		}
		if (current && namesNext && line !== '') {
			current.push(line)
			namesNext = false
			continue
		}
		namesNext = TRACEBACK.test(line)
		found.push([line])
	}
	return found
}

export function viewLog(text: string, query: LogQuery): LogView {
	const all = stripVTControlCharacters(text)
		.split('\n')
		// A line a program redraws in place keeps what it last showed.
		.map((line) => line.replace(/\r+$/u, '').split('\r').at(-1) as string)
	while (all.length > 0 && all.at(-1) === '') all.pop()
	let matched = query.errors
		? blocks(all)
				.filter((block) => block.some((line) => ERROR.test(line)))
				.flat()
		: all
	const word = query.search?.toLowerCase()
	if (word) matched = matched.filter((line) => line.toLowerCase().includes(word))
	const count = Math.min(Math.max(Math.trunc(query.lines ?? DEFAULT_LOG_LINES), 1), MAX_LOG_LINES)
	return {
		lines: matched
			.slice(-count)
			.map((line) =>
				line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)} [cut]` : line,
			),
		matched: matched.length,
	}
}

/** The words a line that says why a program ended is likely to hold. */
const TELLING =
	/error|exception|fatal|panic|traceback|ERR!|EADDRINUSE|already in use|not found|not recognized|missing script|permission denied/iu
const MAX_TELLING_CHARS = 300

/**
 * The line of a server's output that most likely says why it ended: the last one holding one of
 * the words above, else the last one with anything on it. A guess, which is why the whole output
 * stays one press away.
 */
export function tellingLine(text: string): string | undefined {
	const lines = viewLog(text, { lines: MAX_LOG_LINES })
		.lines.map((line) => line.trim())
		.filter(Boolean)
	const line = lines.filter((each) => TELLING.test(each)).at(-1) ?? lines.at(-1)
	return line?.slice(0, MAX_TELLING_CHARS)
}

/** The end of the file a job's output is written to; undefined when it cannot be read. */
export async function readLogFile(
	path: string,
	bytes: number = MAX_READ_BYTES,
): Promise<string | undefined> {
	try {
		const file = await open(path, 'r')
		try {
			const { size } = await file.stat()
			const length = Math.min(size, bytes)
			const buffer = Buffer.alloc(length)
			const { bytesRead } = await file.read(buffer, 0, length, size - length)
			return buffer.subarray(0, bytesRead).toString('utf8')
		} finally {
			await file.close()
		}
	} catch {
		return undefined
	}
}
