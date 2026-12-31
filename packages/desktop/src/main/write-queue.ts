import { randomUUID } from 'node:crypto'
import {
	closeSync,
	fsyncSync,
	mkdirSync,
	openSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { copyFile, mkdir, open, stat, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { RENAME_BUDGET_MS, renameResilient, renameResilientSync } from '@namzu/sdk'
import { mainActivity } from './main-activity.js'

/** One change to a file: its whole new content, or its removal. */
export type FileStep =
	| { path: string; data: string | Buffer }
	/** `optional`: a removal that fails leaves only a file nothing reads. */
	| { path: string; remove: true; optional?: true }

/**
 * A save as the changes it makes, in order. What follows a `yield` runs once that change is on the
 * disk, so a save that stops half way remembers exactly what it did.
 */
export type FileSave = () => Generator<FileStep, void, void>

const temporaryFor = (path: string): string => `${path}.${randomUUID()}.tmp`

function remove(step: { path: string; optional?: true }): void {
	try {
		unlinkSync(step.path)
	} catch (error) {
		if (!step.optional && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
	}
}

/** Replaces a file whole and flushed, before it returns. */
export function atomicWrite(path: string, data: string | Buffer): void {
	const temporary = temporaryFor(path)
	let descriptor: number | undefined
	try {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
		descriptor = openSync(temporary, 'wx', 0o600)
		writeFileSync(descriptor, data, 'utf8')
		fsyncSync(descriptor)
		closeSync(descriptor)
		descriptor = undefined
		renameResilientSync(temporary, path, { cleanup: true })
	} finally {
		if (descriptor !== undefined) closeSync(descriptor)
		try {
			unlinkSync(temporary)
		} catch {}
	}
}

/** The same replacement off the main thread; `wanted` says whether it is still to take effect. */
export async function atomicWriteLater(
	path: string,
	data: string | Buffer,
	wanted: () => boolean,
): Promise<void> {
	const temporary = temporaryFor(path)
	try {
		await mkdir(dirname(path), { recursive: true, mode: 0o700 })
		const file = await open(temporary, 'wx', 0o600)
		try {
			await file.writeFile(data, 'utf8')
			await file.sync()
		} finally {
			await file.close()
		}
		// The waits for a held file are off the thread too. Each try asks and renames with nothing in
		// between, so a save made meanwhile by `flush` stays.
		await renameResilient(
			temporary,
			path,
			{ budgetMs: RENAME_BUDGET_MS.hot },
			{
				rename: async (from, to) => {
					if (wanted()) renameSync(from, to)
				},
				copyFile,
				unlink,
				isDirectory: async (target) => (await stat(target)).isDirectory(),
				sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			},
		)
	} finally {
		try {
			unlinkSync(temporary)
		} catch {}
	}
}

function run(save: FileSave): void {
	for (const step of save()) {
		if ('remove' in step) remove(step)
		else atomicWrite(step.path, step.data)
	}
}

interface Job {
	owner: object
	/** The name a stall line gives the work of putting it together. */
	name: string
	save: FileSave
	done: Promise<void>
	resolve: () => void
	reject: (error: unknown) => void
}

/**
 * Saves made off the main thread, one at a time and in the order they were asked for, so what has
 * to reach the disk first does. A save asked for again before it began, with nothing asked for in
 * between, is made once, as it is last.
 */
export class WriteQueue {
	private readonly jobs: Job[] = []
	/** The save on its way to the disk; a later one of its owner is not folded into it. */
	private current: Job | undefined
	/** Raised by `flush`: what the writer off the thread still holds is no longer its to finish. */
	private epoch = 0
	private writing = false
	/** The writers off the thread that still run, also one `flush` has taken the work from. */
	private readonly running = new Set<Promise<void>>()

	add(owner: object, name: string, save: FileSave): Promise<void> {
		const last = this.jobs.at(-1)
		if (last && last !== this.current && last.owner === owner) {
			last.save = save
			return last.done
		}
		const job = { owner, name, save } as Job
		job.done = new Promise<void>((resolve, reject) => {
			job.resolve = resolve
			job.reject = reject
		})
		// A failure is for whoever asks; nobody has to.
		job.done.catch(() => {})
		this.jobs.push(job)
		if (!this.writing) {
			this.writing = true
			const writer = this.write(this.epoch)
			this.running.add(writer)
			const gone = () => void this.running.delete(writer)
			void writer.then(gone, gone)
		}
		return job.done
	}

	/** Writes everything that waits before it returns: for a quit and the end of a session. */
	flush(failed?: (error: unknown, owner: object) => void): void {
		this.epoch += 1
		this.writing = false
		this.current = undefined
		for (const job of this.jobs.splice(0)) {
			try {
				run(job.save)
				job.resolve()
			} catch (error) {
				failed?.(error, job.owner)
				job.reject(error)
			}
		}
	}

	/**
	 * Resolves once nothing is written off the thread any more. A save `flush` took over is on the
	 * disk already, but its temporary file is still being made or removed until then.
	 */
	async idle(): Promise<void> {
		while (this.running.size) await Promise.allSettled(this.running)
	}

	private async write(epoch: number): Promise<void> {
		// Changes made in one turn of the loop become one save.
		await undefined
		const mine = () => epoch === this.epoch
		while (mine()) {
			const job = this.jobs[0]
			if (!job) break
			this.current = job
			try {
				const steps = job.save()
				const following = () => mainActivity.run(job.name, () => steps.next())
				for (let next = following(); !next.done; next = following()) {
					const step = next.value
					if ('remove' in step) remove(step)
					else await atomicWriteLater(step.path, step.data, mine)
					if (!mine()) return
				}
				job.resolve()
			} catch (error) {
				if (!mine()) return
				job.reject(error)
			}
			this.jobs.shift()
			this.current = undefined
		}
		if (mine()) this.writing = false
	}
}
