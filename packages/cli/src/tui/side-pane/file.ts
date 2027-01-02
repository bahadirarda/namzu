/**
 * Reading the file the side pane shows, and reading it again when it changes.
 *
 * A path is asked about every time it is read, not once: the person's rules are checked on the path
 * as written and on the file a link leads to, and the file must still be inside the working folder.
 * A file that may not be shown, or that is no text, answers with a sentence instead.
 */

import { constants, type FSWatcher, watch } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

import { isInFolder } from '../mention-file.js'
import { REFUSED_NOTICE } from '../workspace-diff.js'

/** The most of a file that is shown: a larger one is not read at all. */
export const MAX_BYTES = 1024 * 1024
export const MAX_LINES = 10_000
/** How often a file is looked at again where the system does not say that it changed. */
const POLL_MS = 3_000

export type PaneFile = { readonly text: string } | { readonly problem: string }

export interface PaneFileAccess {
	readonly cwd: string
	readonly mayRead: (path: string) => string | null
}

const problem = (text: string): PaneFile => ({ problem: text })
const REFUSED = problem(REFUSED_NOTICE)
const NO_TEXT = problem('It has no text to show here.')
const TOO_LARGE = problem('It is too large to show here.')

export async function readPaneFile(path: string, access: PaneFileAccess): Promise<PaneFile> {
	// A path the rules refuse is not looked at, so nothing is said about what is there.
	if (access.mayRead(path) !== null) return REFUSED
	try {
		const real = await realpath(path)
		if (!isInFolder(access.cwd, real)) return problem('It is outside the working folder.')
		if (access.mayRead(real) !== null) return REFUSED
		// Without waiting: a pipe put in the file's place would hold the read for good.
		const file = await open(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
		try {
			const found = await file.stat()
			if (!found.isFile()) return NO_TEXT
			if (found.size > MAX_BYTES) return TOO_LARGE
			// One byte more than is shown, so a file that grows while it is read is found out.
			const bytes = Buffer.alloc(MAX_BYTES + 1)
			let length = 0
			for (;;) {
				const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
				if (bytesRead === 0) break
				length += bytesRead
			}
			if (length > MAX_BYTES) return TOO_LARGE
			const content = bytes.subarray(0, length)
			if (content.includes(0)) return NO_TEXT
			const text = new TextDecoder('utf-8', { fatal: true }).decode(content)
			return text.split('\n', MAX_LINES + 2).length > MAX_LINES + 1 ? TOO_LARGE : { text }
		} finally {
			await file.close()
		}
	} catch (error) {
		if (error instanceof TypeError) return NO_TEXT
		const code = (error as NodeJS.ErrnoException).code
		return problem(
			code === 'ENOENT' || code === 'ENOTDIR'
				? 'It is not there any more.'
				: 'It could not be read.',
		)
	}
}

/** Calls `changed` when the file may have changed; the returned function stops it. */
export type WatchPaneFile = (path: string, changed: () => void) => () => void

/**
 * Watches the folder and not the file: an editor that saves by putting a new file in place would
 * leave a watch on the old one. A file reached through a link is watched where it really is too.
 */
export const watchPaneFile: WatchPaneFile = (path, changed) => {
	const watchers: FSWatcher[] = []
	let poll: ReturnType<typeof setInterval> | undefined
	let stopped = false
	const look = (): void => {
		if (stopped || poll) return
		poll = setInterval(changed, POLL_MS)
		poll.unref?.()
	}
	const follow = (at: string): void => {
		try {
			const name = basename(at)
			const watcher = watch(dirname(at), { persistent: false }, (_event, which) => {
				if (which === null || which === name) changed()
			})
			watcher.on('error', () => {
				watcher.close()
				look()
			})
			watchers.push(watcher)
		} catch {
			look()
		}
	}
	follow(path)
	void realpath(path).then(
		(real) => {
			if (!stopped && real !== path) follow(real)
		},
		() => undefined,
	)
	return () => {
		stopped = true
		for (const watcher of watchers) watcher.close()
		if (poll) clearInterval(poll)
	}
}

/**
 * The file now and after each change, to `show`. Changes that arrive while it is being read are one
 * more read after it, so a save in several writes ends with what the last one left.
 */
export function followPaneFile(
	path: string,
	access: PaneFileAccess,
	show: (file: PaneFile) => void,
	watchFile: WatchPaneFile = watchPaneFile,
): () => void {
	let stopped = false
	let reading = false
	let again = false
	const read = async (): Promise<void> => {
		if (reading) {
			again = true
			return
		}
		reading = true
		do {
			again = false
			const file = await readPaneFile(path, access)
			if (stopped) return
			if (!again) show(file)
		} while (again)
		reading = false
	}
	const stop = watchFile(path, () => void read())
	void read()
	return () => {
		stopped = true
		stop()
	}
}
