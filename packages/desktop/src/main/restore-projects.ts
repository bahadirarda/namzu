import { stat } from 'node:fs/promises'

/** How many projects start their runtime at the same time while the app opens. */
export const RESTORE_CONCURRENCY = 3

/**
 * The longest a request waits for a folder that is being brought back. A folder on a drive that does
 * not answer may never settle, and what the person asked for has to end all the same.
 */
export const RESTORE_ANSWER_MS = 30_000

export interface RestoreOptions {
	paths: readonly string[]
	limit?: number
	/** True once the app is quitting: nothing new is started. */
	stopped: () => boolean
	/** What this path waits for before it is started, when it has to. */
	after?: (path: string) => Promise<void> | undefined
	open: (path: string) => Promise<unknown>
	/** Runs for every path that was started, whether it opened or not. */
	settle: (path: string) => void
	failed: (error: unknown) => void
}

/**
 * Looks which of these folders are gone, so that a start says so before its first frame is drawn
 * and not when the turn of the folder comes. One after another: a drive that does not answer holds
 * one look, and its folder is left to the restore.
 */
export async function lookForGone(
	paths: readonly string[],
	gone: (path: string) => void,
	stopped: () => boolean,
): Promise<void> {
	for (const path of paths) {
		const code = await stat(path).then(
			() => undefined,
			(error: NodeJS.ErrnoException) => error.code,
		)
		if (stopped()) return
		if (code === 'ENOENT' || code === 'ENOTDIR') gone(path)
	}
}

/**
 * The order saved projects are started in: those of the first set, then those of the next, then the
 * rest, each in the order they had. With more projects than start at once, the one on screen does
 * not wait behind projects nobody is looking at.
 */
export function onScreenFirst(paths: readonly string[], ...sets: ReadonlySet<string>[]): string[] {
	const rank = (path: string) => {
		const at = sets.findIndex((set) => set.has(path))
		return at < 0 ? sets.length : at
	}
	return [...paths].sort((a, b) => rank(a) - rank(b))
}

/**
 * Opens the saved projects a few at a time. Each project is a runtime process of its own that
 * costs a cold start, so one after another makes opening take their sum; a small pool takes
 * about the time of the slowest. Paths are started in the given order, and a failure in one
 * never stops the others, even when recording it throws; the failure carries the reason
 * `desktopFailure` gives it (a missing, unreadable or not-a-folder path). A path that waits keeps
 * its place in the pool, so the ones to start at once come first. Resolves when every started path
 * has settled.
 */
export async function restoreProjects(options: RestoreOptions): Promise<void> {
	const limit = Math.max(1, options.limit ?? RESTORE_CONCURRENCY)
	let next = 0
	const worker = async (): Promise<void> => {
		while (next < options.paths.length) {
			if (options.stopped()) return
			const path = options.paths[next]
			next += 1
			if (path === undefined) return
			const wait = options.after?.(path)
			if (wait) {
				await wait
				if (options.stopped()) return
			}
			try {
				await options.open(path)
			} catch (error) {
				try {
					options.failed(error)
				} catch {
					/* A broken diagnostic sink must not stop the restore. */
				}
			} finally {
				options.settle(path)
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, options.paths.length) }, worker))
}
