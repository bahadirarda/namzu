import { randomUUID } from 'node:crypto'
import {
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

/** Where crash dumps sit, under the app's data folder. Nothing in it ever leaves the computer. */
export const CRASH_FOLDER = 'crashes'
/** The note of what the person was already told about; not a dump, so pruning never counts it. */
const SEEN_FILE = 'crash-seen.json'
const DUMP_EXTENSION = '.dmp'
/** Crashpad keeps dumps one or two folders down (`completed/`, `pending/`). */
const MAX_DEPTH = 4

export interface CrashLimits {
	/** Dumps older than this are removed. */
	maxAgeMs: number
	/** The newest dumps are kept until their total size reaches this. */
	maxBytes: number
}

export const CRASH_LIMITS: CrashLimits = {
	maxAgeMs: 30 * 24 * 60 * 60 * 1000,
	maxBytes: 100 * 1024 * 1024,
}

export interface CrashDump {
	path: string
	size: number
	mtimeMs: number
}

/** Every `.dmp` under the folder. A missing or unreadable folder has none. */
export function listCrashDumps(directory: string, depth = 0): CrashDump[] {
	let names: string[]
	try {
		names = readdirSync(directory)
	} catch {
		return []
	}
	const found: CrashDump[] = []
	for (const name of names) {
		const path = join(directory, name)
		try {
			const stat = statSync(path)
			if (stat.isDirectory()) {
				if (depth < MAX_DEPTH) found.push(...listCrashDumps(path, depth + 1))
			} else if (stat.isFile() && name.toLowerCase().endsWith(DUMP_EXTENSION)) {
				found.push({ path, size: stat.size, mtimeMs: stat.mtimeMs })
			}
		} catch {
			// A file that vanished between the listing and the stat is not a dump to count.
		}
	}
	return found
}

/**
 * Removes dumps past their age, then the oldest ones until the rest fit the size cap. Only `.dmp`
 * files are touched. Returns how many were removed.
 */
export function pruneCrashDumps(
	directory: string,
	limits: CrashLimits = CRASH_LIMITS,
	now: number = Date.now(),
): number {
	const newestFirst = listCrashDumps(directory).sort((a, b) => b.mtimeMs - a.mtimeMs)
	let kept = 0
	let removed = 0
	for (const dump of newestFirst) {
		const tooOld = now - dump.mtimeMs > limits.maxAgeMs
		const tooBig = kept + dump.size > limits.maxBytes
		if (tooOld || tooBig) {
			try {
				unlinkSync(dump.path)
				removed++
			} catch {
				// Left in place; the next start tries again.
			}
		} else {
			kept += dump.size
		}
	}
	return removed
}

function readSeen(directory: string): number {
	try {
		const value: unknown = JSON.parse(readFileSync(join(directory, SEEN_FILE), 'utf8'))
		const seen =
			value && typeof value === 'object' ? (value as { seenUntil?: unknown }).seenUntil : 0
		return typeof seen === 'number' && Number.isFinite(seen) ? seen : 0
	} catch {
		return 0
	}
}

export interface CrashNotice {
	id: string
	text: string
}

/**
 * The one sentence a start shows after the app closed unexpectedly: a dump that appeared since the
 * person last acknowledged. It is handed to every window until one acknowledges it, then the
 * newest dump's time is written down so the same crash is never announced twice.
 */
export class CrashNotices {
	private pending: { notice: CrashNotice; seenUntil: number } | undefined

	constructor(
		private readonly directory: string,
		private readonly newId: () => string = randomUUID,
	) {}

	/** Looks once, at start, before the crash reporter runs again. */
	scan(): void {
		const since = readSeen(this.directory)
		const fresh = listCrashDumps(this.directory).filter((dump) => dump.mtimeMs > since)
		if (fresh.length === 0) {
			this.pending = undefined
			return
		}
		const seenUntil = Math.max(...fresh.map((dump) => dump.mtimeMs))
		this.pending = {
			seenUntil,
			notice: {
				id: this.newId(),
				text:
					fresh.length === 1
						? 'Namzu closed unexpectedly last time. A crash report was saved on this computer. Nothing was sent anywhere.'
						: 'Namzu closed unexpectedly more than once. The crash reports were saved on this computer. Nothing was sent anywhere.',
			},
		}
	}

	current(): CrashNotice | undefined {
		return this.pending ? { ...this.pending.notice } : undefined
	}

	/** True when this was the notice on offer; a stale id changes nothing. */
	acknowledge(id: unknown): boolean {
		if (!this.pending || this.pending.notice.id !== id) return false
		const { seenUntil } = this.pending
		this.pending = undefined
		try {
			mkdirSync(this.directory, { recursive: true })
			const file = join(this.directory, SEEN_FILE)
			writeFileSync(`${file}.tmp`, JSON.stringify({ seenUntil }))
			renameSync(`${file}.tmp`, file)
		} catch {
			// Not written: the next start announces it once more, which is the safe direction.
		}
		return true
	}
}
