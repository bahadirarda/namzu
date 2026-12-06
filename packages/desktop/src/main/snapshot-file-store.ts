import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'

/**
 * A picture the page draws on its first frame, kept in one file beside the other per-profile files
 * (owner read and write only). The page reports a new one when its content settles; writes are
 * gathered into one atomic replace, and `flush` writes whatever is waiting on the way out. A
 * missing or damaged file reads as no snapshot. `read` returns the clamped value or undefined.
 */
export class SnapshotFileStore<T> {
	private snapshot: T | undefined
	private waiting: T | undefined
	private timer: ReturnType<typeof setTimeout> | undefined
	constructor(
		private readonly file: string,
		private readonly read: (value: unknown) => T | undefined,
		private readonly options: {
			delayMs?: number
			onError?: (error: unknown) => void
		} = {},
	) {
		try {
			this.snapshot = read(JSON.parse(readFileSync(file, 'utf8')))
		} catch {
			// A first run has no file yet; a damaged one is replaced by the next write.
		}
	}
	get(): T | undefined {
		return this.snapshot
	}
	/** Takes a snapshot; false when it is not one. */
	set(value: unknown): boolean {
		const next = this.read(value)
		if (next === undefined) return false
		if (JSON.stringify(next) === JSON.stringify(this.waiting ?? this.snapshot)) return true
		this.snapshot = next
		this.waiting = next
		if (!this.timer) this.timer = setTimeout(() => this.flush(), this.options.delayMs ?? 750)
		return true
	}
	flush(throwOnError = false): void {
		if (this.timer) clearTimeout(this.timer)
		this.timer = undefined
		const pending = this.waiting
		this.waiting = undefined
		if (pending === undefined) return
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(temporary, JSON.stringify(pending), { mode: 0o600 })
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			if (throwOnError) throw error
			this.options.onError?.(error)
		}
	}
}
