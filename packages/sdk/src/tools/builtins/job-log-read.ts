/**
 * How `read` shows a background job's own output file.
 *
 * A job's log is written as the program writes it, so it grows while the model
 * reads it and, for a download or a build, most of it is a progress meter that
 * redraws one line with carriage returns. Read as an ordinary file that is one
 * enormous line that no window fits. Here the model gets what a terminal would
 * have shown: each redrawn line at its last version, and, when no window is
 * named, the end of the log, because the end is where a running job is.
 *
 * Only the end of a large log is read from the disk, so asking again every few
 * minutes costs the same however long the job has run.
 */

import { open } from 'node:fs/promises'
import {
	DEFAULT_READ_LINES,
	MAX_READ_TOKENS,
	type ReadWindowRequest,
	type RenderedRead,
	countFileLines,
	estimateReadTokens,
	humanBytes,
	linePrefix,
	renderCappedRead,
	renderNumberedRead,
} from './read-render.js'

/** Lines an unwindowed read of a long job log returns: its last ones. */
export const JOB_LOG_TAIL_LINES = 200

/** The most of a log's end that is read from the disk in one call. */
export const JOB_LOG_TAIL_BYTES = 4 * 1024 * 1024

/** The longest line shown; a longer one keeps its end, which is the newest part. */
const MAX_LINE_CHARS = 2000

export interface JobLogText {
	readonly text: string
	/** Lines that had carriage-return updates and now show their last version. */
	readonly redrawn: number
	/** The bytes that were left unread before the window, when the log is larger than it. */
	readonly skippedBytes: number
	readonly size: number
}

/** The end of the file `path`, at most `maxBytes` of it, as text. */
export async function readLogTail(
	path: string,
	maxBytes = JOB_LOG_TAIL_BYTES,
): Promise<JobLogText> {
	const handle = await open(path, 'r')
	try {
		const { size } = await handle.stat()
		const skippedBytes = Math.max(0, size - maxBytes)
		const length = size - skippedBytes
		const buffer = Buffer.alloc(length)
		let filled = 0
		while (filled < length) {
			const { bytesRead } = await handle.read(
				buffer,
				filled,
				length - filled,
				skippedBytes + filled,
			)
			if (bytesRead === 0) break
			filled += bytesRead
		}
		let text = buffer.subarray(0, filled).toString('utf8')
		// A window that begins inside a line starts at the next whole one.
		if (skippedBytes > 0) {
			const newline = text.indexOf('\n')
			if (newline >= 0) text = text.slice(newline + 1)
		}
		const folded = foldRedrawn(text)
		return { text: folded.text, redrawn: folded.redrawn, skippedBytes, size }
	} finally {
		await handle.close()
	}
}

/**
 * `text` as a terminal would leave it: a line redrawn with `\r` is its last
 * non-empty version, and a CRLF line end is an ordinary line end.
 */
export function foldRedrawn(text: string): { text: string; redrawn: number } {
	if (!text.includes('\r')) return { text, redrawn: 0 }
	let redrawn = 0
	const lines = text.replace(/\r\n/g, '\n').split('\n')
	const out = lines.map((line) => {
		if (!line.includes('\r')) return line
		redrawn++
		const parts = line.split('\r').filter((part) => part !== '')
		return parts.length === 0 ? '' : (parts[parts.length - 1] as string)
	})
	return { text: out.join('\n'), redrawn }
}

function clip(line: string): string {
	return line.length <= MAX_LINE_CHARS ? line : `…${line.slice(line.length - MAX_LINE_CHARS)}`
}

/** What a read of a job log returns, with the notes that say what was done to it. */
export function renderJobLogRead(
	log: JobLogText,
	input: ReadWindowRequest & { readonly allow_large?: boolean | undefined },
	path: string,
	maxTokens: number = MAX_READ_TOKENS,
): { ok: true; rendered: RenderedRead } | { ok: false; message: string } {
	const notes: string[] = []
	if (log.skippedBytes > 0) {
		notes.push(
			`Only the last ${humanBytes(log.size - log.skippedBytes)} of this ${humanBytes(log.size)} log was read; line numbers count from there.`,
		)
	}
	if (log.redrawn > 0) {
		notes.push(
			`${log.redrawn} ${log.redrawn === 1 ? 'line was' : 'lines were'} redrawn with carriage returns (a progress meter); each is shown as its last version.`,
		)
	}
	const withNotes = (rendered: RenderedRead): RenderedRead =>
		notes.length === 0
			? rendered
			: { ...rendered, output: `${rendered.output}\n\n[${notes.join(' ')}]` }

	const windowed = input.readRange !== undefined || input.limit !== undefined || input.offset
	if (windowed) {
		const capped = renderCappedRead(log.text, Buffer.byteLength(log.text), input, {
			path,
			ext: '.log',
			...(input.allow_large === true ? { allowLarge: true } : {}),
			caps: { maxTokens, maxBytes: Number.MAX_SAFE_INTEGER },
		})
		return capped.ok ? { ok: true, rendered: withNotes(capped.rendered) } : capped
	}

	const total = countFileLines(log.text)
	if (log.text === '') {
		return { ok: true, rendered: withNotes(renderNumberedRead('', {})) }
	}
	const all = log.text.endsWith('\n') ? log.text.slice(0, -1).split('\n') : log.text.split('\n')
	let first = Math.max(0, total - Math.min(JOB_LOG_TAIL_LINES, DEFAULT_READ_LINES))
	const clipped = all.map(clip)
	const fits = (from: number): boolean =>
		estimateReadTokens(clipped.slice(from).join('\n'), '.log') <= maxTokens
	while (first < total - 1 && !fits(first)) first++
	const shown = clipped.slice(first)
	const body = shown.map((line, i) => `${linePrefix(first + i + 1)}${line}`).join('\n')
	if (first === 0)
		return {
			ok: true,
			rendered: withNotes({
				output: body,
				totalLines: total,
				returnedLines: total,
				partial: false,
			}),
		}
	const cut = `[The end of the log: lines ${first + 1}-${total} of ${total}. For earlier lines call read({ offset: 1, limit: N }).]`
	return {
		ok: true,
		rendered: withNotes({
			output: `${body}\n\n${cut}`,
			totalLines: total,
			returnedLines: shown.length,
			partial: true,
		}),
	}
}
