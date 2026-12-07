import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { realDownloadFs } from './update-download.js'
import type { LayoutUpdaterDeps } from './update-layout-updater.js'

/** How long the feed file may take; the archive has no such cap, it resumes. */
const feedTimeoutMs = 30_000

/** The real network, files and clock for the layout updater (every test passes its own). */
export function realLayoutDeps(
	input: Pick<LayoutUpdaterDeps, 'layout' | 'feedBase' | 'resourcesPath' | 'record'>,
): LayoutUpdaterDeps & {
	hashFile: (path: string) => Promise<string | undefined>
	readSeen: (file: string) => string[]
	writeSeen: (file: string, keys: string[]) => void
} {
	return {
		...input,
		fetchText: async (url, headers) => {
			// Redirects are followed (the release asset address redirects to the file store); the
			// conditional headers go along, so an unchanged file answers 304.
			const response = await fetch(url, {
				headers,
				signal: AbortSignal.timeout(feedTimeoutMs),
			})
			if (response.status !== 200) return { status: response.status, text: '' }
			const etag = response.headers.get('etag')
			const lastModified = response.headers.get('last-modified')
			return {
				status: 200,
				text: await response.text(),
				...(etag ? { etag } : {}),
				...(lastModified ? { lastModified } : {}),
			}
		},
		download: {
			fetch: (url, init) => fetch(url, init),
			fs: realDownloadFs(),
			now: Date.now,
			dirname,
		},
		readFile: (path) => {
			try {
				return readFileSync(path, 'utf8')
			} catch {
				return undefined
			}
		},
		exists: existsSync,
		// A scratch folder that is neither the install folder nor the shortcut's: nothing here is renamed.
		cwd: tmpdir(),
		hashFile: (path) =>
			new Promise((resolve) => {
				const hash = createHash('sha256')
				createReadStream(path)
					.on('data', (chunk) => hash.update(chunk))
					.on('error', () => resolve(undefined))
					.on('end', () => resolve(hash.digest('hex')))
			}),
		readSeen: (file) => {
			try {
				const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
				return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
			} catch {
				return []
			}
		},
		writeSeen: (file, keys) => {
			try {
				mkdirSync(dirname(file), { recursive: true })
				writeFileSync(file, JSON.stringify(keys))
			} catch {
				// A note told twice is harmless.
			}
		},
	}
}
