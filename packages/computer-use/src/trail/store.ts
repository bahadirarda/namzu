import {
	appendFile,
	mkdir,
	readFile,
	readdir,
	rename,
	stat,
	unlink,
	writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import type { TrailPicture, TrailRow, TrailSink } from './types.js'

export const TRAIL_FILE = 'trail.jsonl'
export const TRAIL_OLDER_FILE = 'trail.1.jsonl'
export const TRAIL_PICTURE_DIR = 'pictures'

export interface TrailLimits {
	/** Rows in the live file before it rolls over to the older file. */
	readonly maxRows: number
	/** Bytes in the live file before it rolls over. */
	readonly maxBytes: number
	/** Pictures kept; the oldest is deleted first. */
	readonly maxPictures: number
	/** A picture larger than this is not kept. */
	readonly maxPictureBytes: number
}

export const DEFAULT_TRAIL_LIMITS: TrailLimits = {
	maxRows: 500,
	maxBytes: 256 * 1024,
	maxPictures: 40,
	maxPictureBytes: 200 * 1024,
}

/**
 * Appends rows to `<dir>/trail.jsonl`. When the file reaches a limit it
 * becomes `trail.1.jsonl` (replacing the one before), so a long run keeps its
 * newest rows and the disk use stays bounded. Writes are serialised.
 */
export function createTrailStore(directory: string, limits: Partial<TrailLimits> = {}): TrailSink {
	const cap: TrailLimits = { ...DEFAULT_TRAIL_LIMITS, ...limits }
	let queue: Promise<void> = Promise.resolve()
	let rows = -1
	let counter = 0

	const live = join(directory, TRAIL_FILE)

	async function countRows(): Promise<number> {
		try {
			const text = await readFile(live, 'utf8')
			return text === '' ? 0 : text.split('\n').filter((line) => line !== '').length
		} catch {
			return 0
		}
	}

	async function keepPicture(picture: TrailPicture): Promise<string | undefined> {
		if (picture.data.byteLength > cap.maxPictureBytes) return undefined
		const folder = join(directory, TRAIL_PICTURE_DIR)
		await mkdir(folder, { recursive: true, mode: 0o700 })
		counter += 1
		const name = `${Date.now().toString(36)}-${counter.toString(36)}.png`
		await writeFile(join(folder, name), picture.data, { mode: 0o600 })
		const names = (await readdir(folder)).filter((n) => n.endsWith('.png')).sort()
		for (const old of names.slice(0, Math.max(0, names.length - cap.maxPictures)))
			await unlink(join(folder, old)).catch(() => {})
		return name
	}

	async function write(row: TrailRow, picture?: TrailPicture): Promise<void> {
		await mkdir(directory, { recursive: true, mode: 0o700 })
		if (rows < 0) rows = await countRows()
		const size = await stat(live).then(
			(s) => s.size,
			() => 0,
		)
		if (rows >= cap.maxRows || size >= cap.maxBytes) {
			await rename(live, join(directory, TRAIL_OLDER_FILE)).catch(() => {})
			rows = 0
		}
		const name = picture ? await keepPicture(picture).catch(() => undefined) : undefined
		const stored: TrailRow = name ? { ...row, picture: name } : row
		await appendFile(live, `${JSON.stringify(stored)}\n`, { mode: 0o600 })
		rows += 1
	}

	return {
		record(row, picture) {
			const next = queue.then(() => write(row, picture))
			queue = next.catch(() => {})
			return next
		},
	}
}

/** The rows in a trail folder, oldest first (the rolled-over file, then the live one). */
export async function readTrail(directory: string): Promise<TrailRow[]> {
	const out: TrailRow[] = []
	for (const file of [TRAIL_OLDER_FILE, TRAIL_FILE]) {
		let text: string
		try {
			text = await readFile(join(directory, file), 'utf8')
		} catch {
			continue
		}
		for (const line of text.split('\n')) {
			if (line === '') continue
			try {
				const row = JSON.parse(line) as TrailRow
				if (typeof row.at === 'string' && typeof row.action === 'string') out.push(row)
			} catch {
				// A half-written line is skipped, not fatal.
			}
		}
	}
	return out
}

const VERDICT_WORDS: Record<TrailRow['verdict'], string> = {
	confirmed: 'done, checked',
	sent: 'sent',
	not_sent: 'not sent',
	failed: 'failed',
	looked: 'looked',
}

/** One readable line per row, for the terminal and for a card's plain text. */
export function formatTrailRow(row: TrailRow): string {
	const time = row.at.length >= 19 ? row.at.slice(11, 19) : row.at
	const where = [row.app, row.window].filter((part) => part !== undefined && part !== '')
	const target = row.control ? ` "${row.control}"${row.role ? ` (${row.role})` : ''}` : ''
	const place = where.length > 0 ? ` in ${where.join(' - ')}` : ''
	const note = row.note ? ` - ${row.note}` : ''
	return `${time}  ${row.action}${target}${place}: ${VERDICT_WORDS[row.verdict]}${note}`
}
