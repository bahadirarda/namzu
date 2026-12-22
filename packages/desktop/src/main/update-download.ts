import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import * as fsp from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'

/**
 * Downloads one file for the layout updater: resumable (a `.partial` file and a Range request),
 * checked against the SHA-512 and size the feed gave, and moved to its name only when whole. The
 * network and the file system come in through `deps` so every branch is testable without either.
 */
export interface DownloadFs {
	size(path: string): Promise<number | undefined>
	open(path: string, flags: 'a' | 'w'): Promise<FileHandle>
	rename(from: string, to: string): Promise<void>
	remove(path: string): Promise<void>
	mkdir(path: string): Promise<void>
	/** SHA-512 of a file, lower-case hex. */
	sha512(path: string): Promise<string>
	/** Free bytes on the volume of `path`, undefined when it cannot be read. */
	freeBytes(path: string): Promise<number | undefined>
}

export interface DownloadInput {
	url: string
	/** The final file; `<dest>.partial` is where it grows. */
	dest: string
	size: number
	sha512: string
	onProgress?: (percent: number, bytesPerSecond: number) => void
}

export interface DownloadDeps {
	fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>
	fs: DownloadFs
	now: () => number
	dirname: (path: string) => string
}

export type DownloadFailure =
	| 'no-space'
	| 'http'
	| 'network'
	| 'size-mismatch'
	| 'hash-mismatch'
	| 'no-body'
	| 'access'

/** A failure of this computer's own disk, by its OS code; undefined for anything else. */
export function localFailure(error: unknown): 'access' | 'no-space' | undefined {
	const code = (error as { code?: unknown } | null)?.code
	if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'access'
	return code === 'ENOSPC' ? 'no-space' : undefined
}

export class DownloadError extends Error {
	constructor(
		readonly reason: DownloadFailure,
		readonly status?: number,
	) {
		super(`download failed: ${reason}${status === undefined ? '' : ` ${status}`}`)
	}
}

/** Twice the size must be free: the archive and the unpacked tree of a version. */
export const spaceFactor = 2

export async function downloadFile(input: DownloadInput, deps: DownloadDeps): Promise<void> {
	const { fs } = deps
	const partial = `${input.dest}.partial`
	await fs.mkdir(deps.dirname(input.dest))
	// A whole, checked file from an earlier run is the answer.
	if ((await fs.size(input.dest)) === input.size && (await fs.sha512(input.dest)) === input.sha512)
		return
	const free = await fs.freeBytes(deps.dirname(input.dest))
	if (free !== undefined && free < input.size * spaceFactor) throw new DownloadError('no-space')

	let have = (await fs.size(partial)) ?? 0
	if (have > input.size) {
		await fs.remove(partial)
		have = 0
	}
	if (have < input.size) have = await fetchInto(input, partial, have, deps)
	if (have !== input.size) {
		await fs.remove(partial)
		throw new DownloadError('size-mismatch')
	}
	if ((await fs.sha512(partial)) !== input.sha512) {
		await fs.remove(partial)
		throw new DownloadError('hash-mismatch')
	}
	await fs.rename(partial, input.dest)
}

async function fetchInto(
	input: DownloadInput,
	partial: string,
	startAt: number,
	deps: DownloadDeps,
): Promise<number> {
	const { fs } = deps
	let from = startAt
	for (let attempt = 0; attempt < 2; attempt++) {
		let response: Response
		try {
			response = await deps.fetch(input.url, {
				headers: from > 0 ? { Range: `bytes=${from}-` } : {},
			})
		} catch {
			throw new DownloadError('network')
		}
		// A server that ignores Range sends the whole file again; one that cannot satisfy it (the
		// partial is longer than the file now) means starting over once.
		if (response.status === 416 && from > 0) {
			await fs.remove(partial)
			from = 0
			continue
		}
		const resumed = response.status === 206
		if (!resumed && response.status !== 200) throw new DownloadError('http', response.status)
		if (!response.body) throw new DownloadError('no-body')
		const offset = resumed ? from : 0
		const handle = await fs.open(partial, offset === 0 ? 'w' : 'a')
		let written = offset
		const began = deps.now()
		let lastPercent = -1
		try {
			const reader = response.body.getReader()
			for (;;) {
				let chunk: ReadableStreamReadResult<Uint8Array>
				try {
					chunk = await reader.read()
				} catch {
					// Cut off mid-way: what arrived stays in the partial file for the next try.
					await handle.close()
					throw new DownloadError('network')
				}
				if (chunk.done) break
				await handle.write(chunk.value)
				written += chunk.value.byteLength
				const percent = Math.min(100, Math.floor((written / input.size) * 100))
				if (percent !== lastPercent) {
					lastPercent = percent
					const seconds = Math.max(0.001, (deps.now() - began) / 1000)
					input.onProgress?.(percent, (written - offset) / seconds)
				}
			}
			await handle.close()
		} catch (error) {
			if (error instanceof DownloadError) throw error
			await handle.close().catch(() => undefined)
			throw new DownloadError(localFailure(error) ?? 'network')
		}
		return written
	}
	throw new DownloadError('http', 416)
}

/** The real file operations. */
export function realDownloadFs(): DownloadFs {
	return {
		size: async (path) => {
			try {
				return (await fsp.stat(path)).size
			} catch {
				return undefined
			}
		},
		open: (path, flags) => fsp.open(path, flags),
		rename: (from, to) => fsp.rename(from, to),
		remove: (path) => fsp.rm(path, { force: true }),
		mkdir: async (path) => {
			await fsp.mkdir(path, { recursive: true })
		},
		sha512: (path) =>
			new Promise((resolve) => {
				const hash = createHash('sha512')
				createReadStream(path)
					.on('data', (chunk) => hash.update(chunk))
					.on('error', () => resolve(''))
					.on('end', () => resolve(hash.digest('hex')))
			}),
		freeBytes: async (path) => {
			try {
				const stats = await fsp.statfs(path)
				return Number(stats.bavail) * Number(stats.bsize)
			} catch {
				return undefined
			}
		},
	}
}
