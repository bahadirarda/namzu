import { copyFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { copyFile, rename, stat, unlink } from 'node:fs/promises'

/**
 * Rename a file into place and ride out the lock Windows puts on a file that
 * another program has open.
 *
 * On Windows, replacing an existing file fails with `EPERM`, `EACCES` or
 * `EBUSY` for as long as another process (an antivirus scan, the search
 * indexer, a cloud-sync client, another Namzu process) holds the target
 * without delete sharing. Those locks clear in milliseconds to a few seconds,
 * so one failed call is not a reason to fail the work. This helper asks again
 * with a growing, jittered pause until a time budget is spent, then throws the
 * original error. Copying over the target is opt-in (`copyFallback`): a copy
 * is not atomic, so a crash mid-copy would leave a torn file, which a lease,
 * a credential or a checkpoint must never be.
 *
 * A genuine permission problem is not transient: it takes the whole budget
 * and then throws the original error, so a clear failure stays a failure.
 */

/**
 * The longest the synchronous form may block the thread, whatever budget is
 * asked for: it sleeps with `Atomics.wait`, which freezes an Electron main
 * process or an engine loop. Callers that can wait longer use the async form.
 */
export const RENAME_SYNC_MAX_BUDGET_MS = 750

/** Errors a held file produces while the holder is still there. */
const CONTENDED = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Time budgets, in milliseconds, for the two kinds of caller. */
export const RENAME_BUDGET_MS = {
	/** A path something is waiting on, such as a session lease renewal. */
	hot: 2_000,
	/** A save a person asked for: settings, a conversation, a credential. */
	save: 10_000,
} as const

export interface ResilientRenameOptions {
	/** Total time to keep asking, in milliseconds. Defaults to `RENAME_BUDGET_MS.save`. */
	readonly budgetMs?: number
	/** First pause, in milliseconds. Doubles up to `maxDelayMs`. Default 25. */
	readonly initialDelayMs?: number
	/** Longest single pause, in milliseconds. Default 400. */
	readonly maxDelayMs?: number
	/**
	 * Copy over the target when renaming keeps failing and the target is a plain file. Default
	 * false: the copy can tear, so only a caller that can tolerate a half-written target opts in.
	 */
	readonly copyFallback?: boolean
	/** Remove `from` when giving up. Default false; write-then-rename callers set it. */
	readonly cleanup?: boolean
	/** Called with each contended attempt, for a log line. */
	readonly onRetry?: (info: { readonly attempt: number; readonly code: string }) => void
	/** Test seam: clock, randomness and the file operations. */
	readonly now?: () => number
	readonly random?: () => number
}

export interface ResilientRenameIo {
	readonly rename: (from: string, to: string) => Promise<void>
	readonly copyFile: (from: string, to: string) => Promise<void>
	readonly unlink: (path: string) => Promise<void>
	readonly isDirectory: (path: string) => Promise<boolean>
	readonly sleep: (ms: number) => Promise<void>
}

export interface ResilientRenameSyncIo {
	readonly rename: (from: string, to: string) => void
	readonly copyFile: (from: string, to: string) => void
	readonly unlink: (path: string) => void
	readonly isDirectory: (path: string) => boolean
	readonly sleep: (ms: number) => void
}

const REAL_IO: ResilientRenameIo = {
	rename,
	copyFile: (from, to) => copyFile(from, to),
	unlink,
	isDirectory: async (path) => (await stat(path)).isDirectory(),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

const REAL_SYNC_IO: ResilientRenameSyncIo = {
	rename: renameSync,
	copyFile: (from, to) => copyFileSync(from, to),
	unlink: unlinkSync,
	isDirectory: (path) => statSync(path).isDirectory(),
	sleep: (ms) => {
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
	},
}

function codeOf(error: unknown): string {
	return (error as NodeJS.ErrnoException | undefined)?.code ?? ''
}

/** Pause for attempt `n` (1-based): doubling, capped, with up to half taken off at random. */
function pauseFor(attempt: number, options: ResilientRenameOptions): number {
	const initial = options.initialDelayMs ?? 25
	const cap = options.maxDelayMs ?? 400
	const base = Math.min(cap, initial * 2 ** (attempt - 1))
	const random = options.random ?? Math.random
	return Math.max(1, Math.round(base * (1 - random() * 0.5)))
}

/** Rename `from` over `to`, retrying while Windows reports the target held. */
export async function renameResilient(
	from: string,
	to: string,
	options: ResilientRenameOptions = {},
	io: ResilientRenameIo = REAL_IO,
): Promise<void> {
	const now = options.now ?? Date.now
	const deadline = now() + (options.budgetMs ?? RENAME_BUDGET_MS.save)
	let last: unknown
	for (let attempt = 1; ; attempt++) {
		try {
			await io.rename(from, to)
			return
		} catch (error) {
			const code = codeOf(error)
			if (!CONTENDED.has(code)) {
				if (options.cleanup) await io.unlink(from).catch(() => undefined)
				throw error
			}
			last = error
			options.onRetry?.({ attempt, code })
			const wait = Math.min(pauseFor(attempt, options), deadline - now())
			if (wait <= 0) break
			await io.sleep(wait)
		}
	}
	if (options.copyFallback ?? false) {
		try {
			const directory = await io.isDirectory(to).catch(() => false)
			if (!directory) {
				await io.copyFile(from, to)
				await io.unlink(from).catch(() => undefined)
				return
			}
		} catch {
			// The copy is refused the same way; report the rename's error.
		}
	}
	if (options.cleanup) await io.unlink(from).catch(() => undefined)
	throw last
}

/** The synchronous form of {@link renameResilient}, for code that cannot await. */
export function renameResilientSync(
	from: string,
	to: string,
	options: ResilientRenameOptions = {},
	io: ResilientRenameSyncIo = REAL_SYNC_IO,
): void {
	const now = options.now ?? Date.now
	const deadline =
		now() + Math.min(options.budgetMs ?? RENAME_SYNC_MAX_BUDGET_MS, RENAME_SYNC_MAX_BUDGET_MS)
	const drop = () => {
		try {
			io.unlink(from)
		} catch {
			// Already gone.
		}
	}
	let last: unknown
	for (let attempt = 1; ; attempt++) {
		try {
			io.rename(from, to)
			return
		} catch (error) {
			const code = codeOf(error)
			if (!CONTENDED.has(code)) {
				if (options.cleanup) drop()
				throw error
			}
			last = error
			options.onRetry?.({ attempt, code })
			const wait = Math.min(pauseFor(attempt, options), deadline - now())
			if (wait <= 0) break
			io.sleep(wait)
		}
	}
	if (options.copyFallback ?? false) {
		try {
			let directory = false
			try {
				directory = io.isDirectory(to)
			} catch {
				// Nothing there to protect.
			}
			if (!directory) {
				io.copyFile(from, to)
				drop()
				return
			}
		} catch {
			// The copy is refused the same way; report the rename's error.
		}
	}
	if (options.cleanup) drop()
	throw last
}
