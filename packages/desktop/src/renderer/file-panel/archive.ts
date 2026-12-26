/**
 * The names and entries of a ZIP, read in memory for the Files pane. Nothing is unpacked onto the
 * disk and nothing in an entry runs. The archive is bounded in entries, names and depth, and one
 * entry is read only up to the bound its viewer asks for, whatever size it claims.
 */
import type JSZip from 'jszip'
import type { ProjectFileEntry } from '../../shared/protocol.js'

export const ARCHIVE_MAX_ENTRIES = 10_000
export const ARCHIVE_MAX_DEPTH = 64
export const ARCHIVE_NAME_MAX = 4_096

/** A sentence a person can be shown about an archive or an entry that is not read. */
export class ArchiveRefusal extends Error {}
/** An entry larger than its viewer takes. */
export class EntryTooLarge extends Error {
	constructor(
		readonly size: number,
		readonly limit: number,
	) {
		super('too large')
	}
}

export interface Archive {
	/** Every file, as paths from the top of the archive. */
	paths: string[]
	/** One folder's entries, folders first; '' is the top. */
	list: (folder: string) => ProjectFileEntry[]
	read: (path: string, limit: number) => Promise<Uint8Array>
}

interface Stored {
	/** The name as the archive wrote it, where the reader had to change it. */
	unsafeOriginalName?: string
	unixPermissions?: number | string | null
	_data?: { uncompressedSize?: number }
}

const DAMAGED = 'This file is damaged, so it cannot be shown.'
const TOO_MANY = 'This file unpacks to far more than it should, so it is not shown.'
const LOCKED = 'This file is protected with a password, so it cannot be previewed.'

/** A name that stays a plain path inside the archive; anything else is left out. */
function plainPath(name: string): string | undefined {
	if (name.length > ARCHIVE_NAME_MAX || name.startsWith('/') || name.includes('\\')) return
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
	if (/[\u0000-\u001f\u007f]/.test(name)) return
	// Some writers begin every name with "./", which names the same place.
	const parts = name
		.replace(/\/$/, '')
		.split('/')
		.filter((part) => part !== '.')
	if (parts.length === 0 || parts.length > ARCHIVE_MAX_DEPTH) return
	if (parts.some((part) => part === '' || part === '..')) return
	return parts.join('/')
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' })

/** The stream of one entry, stopped as soon as it gives more than `limit`. */
function inflate(entry: JSZip.JSZipObject, limit: number): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const chunks: Uint8Array[] = []
		let total = 0
		const stream = (
			entry as unknown as {
				internalStream: (type: 'uint8array') => JSZip.JSZipStreamHelper<Uint8Array>
			}
		).internalStream('uint8array')
		stream
			.on('data', (chunk) => {
				total += chunk.length
				if (total > limit) {
					stream.pause()
					reject(new EntryTooLarge(total, limit))
				} else chunks.push(chunk)
			})
			.on('error', () => reject(new ArchiveRefusal(DAMAGED)))
			.on('end', () => {
				const whole = new Uint8Array(total)
				let at = 0
				for (const chunk of chunks) {
					whole.set(chunk, at)
					at += chunk.length
				}
				resolve(whole)
			})
			.resume()
	})
}

const signature = (bytes: Uint8Array, at: number, third: number, fourth: number) =>
	bytes[at] === 0x50 &&
	bytes[at + 1] === 0x4b &&
	bytes[at + 2] === third &&
	bytes[at + 3] === fourth

/** How many records the archive's own directory holds; undefined where its end does not say. */
function directoryRecords(bytes: Uint8Array): number | undefined {
	// The last end record in the file, which is the one the reader takes.
	let end = bytes.length - 4
	while (end >= 0 && !signature(bytes, end, 5, 6)) end--
	if (end < 0 || end + 22 > bytes.length) return undefined
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const size = view.getUint32(end + 12, true)
	const offset = view.getUint32(end + 16, true)
	// A field at its largest sends the reader to a second end record: nothing is counted then.
	if (
		[4, 6, 8, 10].some((at) => view.getUint16(end + at, true) === 0xffff) ||
		size === 0xffffffff ||
		offset === 0xffffffff
	)
		return undefined
	const walked = (start: number) => {
		let records = 0
		let at = start
		while (at >= 0 && at + 46 <= bytes.length && signature(bytes, at, 1, 2)) {
			records++
			at +=
				46 +
				view.getUint16(at + 28, true) +
				view.getUint16(at + 30, true) +
				view.getUint16(at + 32, true)
		}
		return records
	}
	// The reader starts where the end record says, or, with bytes before the archive, `size` back
	// from the end record: whichever holds more.
	return Math.max(walked(offset), walked(end - size))
}

/**
 * Whether the directory holds more records than the limit, counted before the reader builds them;
 * the reader would keep only one of two with one name. Each record starts with the same four bytes,
 * so as few of those as the limit settles it; a stored archive inside has them too, and then the
 * directory itself is walked.
 */
function crowded(bytes: Uint8Array): boolean {
	let found = 0
	for (let at = bytes.indexOf(0x50); at !== -1; at = bytes.indexOf(0x50, at + 1))
		if (signature(bytes, at, 1, 2) && ++found > ARCHIVE_MAX_ENTRIES) {
			const records = directoryRecords(bytes)
			return records === undefined || records > ARCHIVE_MAX_ENTRIES
		}
	return false
}

export async function openArchive(bytes: Uint8Array): Promise<Archive> {
	if (crowded(bytes)) throw new ArchiveRefusal(TOO_MANY)
	const { default: Zip } = await import('jszip')
	let zip: JSZip
	try {
		zip = await Zip.loadAsync(bytes)
	} catch (error) {
		throw new ArchiveRefusal(/encrypted/i.test(String(error)) ? LOCKED : DAMAGED)
	}
	const entries = Object.values(zip.files)
	const files = new Map<string, JSZip.JSZipObject>()
	const folders = new Map<string, Map<string, ProjectFileEntry>>([['', new Map()]])
	const add = (path: string, kind: 'file' | 'directory') => {
		const parts = path.split('/')
		for (let depth = 0; depth < parts.length; depth++) {
			const parent = parts.slice(0, depth).join('/')
			const at = parts.slice(0, depth + 1).join('/')
			const folder = depth < parts.length - 1 || kind === 'directory'
			const held = folders.get(parent) ?? new Map<string, ProjectFileEntry>()
			folders.set(parent, held)
			held.set(at, {
				name: parts[depth] as string,
				path: at,
				kind: folder ? 'directory' : 'file',
			})
			if (folder && !folders.has(at)) folders.set(at, new Map())
		}
	}
	for (const entry of entries) {
		const stored = entry as unknown as Stored
		const path = plainPath(stored.unsafeOriginalName ?? entry.name)
		if (!path) continue
		// A link entry names somewhere else; there is nothing of its own to show.
		if (
			typeof stored.unixPermissions === 'number' &&
			(stored.unixPermissions & 0o170000) === 0o120000
		)
			continue
		if (!entry.dir) files.set(path, entry)
		add(path, entry.dir ? 'directory' : 'file')
	}
	return {
		paths: [...files.keys()].filter((path) => !folders.has(path)),
		list: (folder) =>
			[...(folders.get(folder)?.values() ?? [])].sort(
				(left, right) =>
					Number(left.kind === 'file') - Number(right.kind === 'file') ||
					byName.compare(left.name, right.name),
			),
		read: async (path, limit) => {
			const entry = files.get(path)
			if (!entry) throw new ArchiveRefusal(DAMAGED)
			const declared = (entry as unknown as Stored)._data?.uncompressedSize ?? 0
			if (declared > limit) throw new EntryTooLarge(declared, limit)
			return inflate(entry, limit)
		},
	}
}
