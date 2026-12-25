import {
	constants,
	type Dirent,
	closeSync,
	fstatSync,
	openSync,
	opendirSync,
	readSync,
	realpathSync,
	statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { sniffImageFormat } from '../integrations/clipboard/image-fit.js'

/** Shared by every file in one composed message, including failed partial reads. */
export interface MentionReadBudget {
	bytes: number
}

const MAX_SCAN_BYTES = 8 * 1024 * 1024
const CHUNK_BYTES = 16 * 1024

/** A mentioned file that is not text: what it is, told from its own bytes. */
export interface MentionMedia {
	readonly media: 'image' | 'pdf' | 'binary'
}

function mediaOf(head: Buffer): MentionMedia['media'] | undefined {
	const image = sniffImageFormat(head)
	// Two letters alone would make a picture of a text file, so a BMP's zero bytes are asked for too.
	if (image && (image !== 'image/bmp' || head.readUInt32LE(6) === 0)) return 'image'
	return head.subarray(0, 5).toString('latin1') === '%PDF-' ? 'pdf' : undefined
}

/** Text has none of the control bytes below a space but the ones that lay it out, and ESC for colour. */
function isBinary(chunk: Buffer): boolean {
	return chunk.some((byte) => byte < 0x20 && !(byte >= 0x07 && byte <= 0x0d) && byte !== 0x1b)
}

/** `~` and `~/…` (and `~\…` on Windows) as the person's home folder, as their shell reads them. */
export function expandHome(path: string): string {
	const home =
		path === '~' ||
		path.startsWith('~/') ||
		(process.platform === 'win32' && path.startsWith('~\\'))
	return home ? join(homedir(), path.slice(2)) : path
}

/** Whether `path` is `root` or below it, as the two are written. */
export function isWithin(root: string, path: string): boolean {
	return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** Whether a path already resolved is in `folder`, wherever a link puts that folder. */
export function isInFolder(folder: string, realPath: string): boolean {
	try {
		return isWithin(realpathSync(folder), realPath)
	} catch {
		return false
	}
}

/**
 * How many entries of one folder are looked at. A folder is read while the screen waits, so the
 * work on a very large one is cut here and said to be cut.
 */
const MAX_SCANNED_ENTRIES = 20_000

/**
 * The first entries of a folder whose names `keep` takes, and whether there are more. Throws when
 * it cannot be read.
 */
export function scanFolder(
	abs: string,
	keep?: (name: string) => boolean,
): { readonly entries: Dirent[]; readonly more: boolean } {
	const folder = opendirSync(abs, { bufferSize: 256 })
	try {
		const entries: Dirent[] = []
		for (let entry = folder.readSync(); entry !== null; entry = folder.readSync()) {
			if (keep && !keep(entry.name)) continue
			if (entries.length === MAX_SCANNED_ENTRIES) return { entries, more: true }
			entries.push(entry)
		}
		return { entries, more: false }
	} finally {
		folder.closeSync()
	}
}

/**
 * Whether `path`, as it is written, goes through the folder `root`. The disk is asked which folder
 * each part of it is, since it knows which spellings (upper or lower case) are one folder.
 */
function namedWithin(root: string, path: string): boolean {
	if (isWithin(root, path)) return true
	const own = statSync(root, { bigint: true })
	// A file system without file numbers cannot tell one folder from another.
	if (own.ino === 0n) return false
	for (let at = path; ; at = dirname(at)) {
		try {
			const found = statSync(at, { bigint: true })
			if (found.dev === own.dev && found.ino === own.ino) return true
		} catch {
			// A part that is not there is no folder.
		}
		if (dirname(at) === at) return false
	}
}

/** What a mentioned path points at: its real path, and whether that is inside the working folder. */
export interface MentionTargetPath {
	readonly abs: string
	readonly inside: boolean
	/** It is named by a path in the working folder, and a link takes it outside. */
	readonly linkedOut: boolean
	readonly folder: boolean
}

/** Null when there is no regular file or folder there. */
export function mentionTargetPath(cwd: string, path: string): MentionTargetPath | null {
	try {
		const root = realpathSync(resolve(cwd))
		const abs = realpathSync(resolve(root, expandHome(path)))
		const found = statSync(abs)
		if (!found.isFile() && !found.isDirectory()) return null
		const inside = isWithin(root, abs)
		return {
			abs,
			inside,
			linkedOut:
				!inside &&
				(isWithin(resolve(cwd), resolve(cwd, expandHome(path))) ||
					namedWithin(root, resolve(root, expandHome(path)))),
			folder: found.isDirectory(),
		}
	} catch {
		return null
	}
}

/** The real path of a mentioned file: a regular file, inside the working folder unless `outside`. */
export function mentionedFilePath(cwd: string, rel: string, outside = false): string | null {
	const found = mentionTargetPath(cwd, rel)
	return found && !found.folder && (found.inside || outside) ? found.abs : null
}

/** How many entries of a named folder go with a message. */
const MAX_FOLDER_ENTRIES = 200

/**
 * What a mentioned folder holds, one name a line, folders with a `/`. Entries
 * `mayName` refuses are left out. Null when the folder cannot be read.
 */
export function folderListing(abs: string, mayName: (path: string) => boolean): string | null {
	try {
		const scanned = scanFolder(abs)
		const names = scanned.entries
			.map((entry) => ({ entry, name: entry.isDirectory() ? `${entry.name}/` : entry.name }))
			.sort((a, b) => a.name.localeCompare(b.name))
		// Rules are asked only for names that would be shown.
		const shown: string[] = []
		let looked = 0
		for (const { entry, name } of names) {
			if (shown.length === MAX_FOLDER_ENTRIES) break
			looked++
			if (mayName(join(abs, entry.name))) shown.push(name)
		}
		const more = names.length - looked
		if (scanned.more) shown.push('… (more, not counted)')
		else if (more > 0) shown.push(`… (${more} more)`)
		return shown.length === 0 ? '(empty)' : shown.join('\n')
	} catch {
		return null
	}
}

/** Read only bounded chunks; a line range never requires retaining its preceding lines. */
export function readMentionFile(
	cwd: string,
	rel: string,
	range: { readonly start: number; readonly end: number } | undefined,
	maxChars: number,
	budget: MentionReadBudget,
	/** The person named a file outside the working folder and it may be read. */
	outside = false,
): string | MentionMedia | null {
	let fd: number | undefined
	try {
		const root = realpathSync(resolve(cwd))
		const abs = realpathSync(resolve(root, expandHome(rel)))
		const inside = (path: string): boolean => outside || isWithin(root, path)
		if (!inside(abs)) return null
		const before = statSync(abs)
		if (!before.isFile()) return null
		// Never block on a replacement FIFO or follow a replacement final symlink.
		fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
		const opened = fstatSync(fd)
		if (
			!opened.isFile() ||
			opened.dev !== before.dev ||
			opened.ino !== before.ino ||
			!inside(realpathSync(abs))
		) {
			return null
		}
		// Snapshot the byte ceiling, not the file's contents: later growth cannot extend the read.
		const scanLimit = Math.min(opened.size, MAX_SCAN_BYTES, budget.bytes)
		let remaining = scanLimit
		let eof = false
		if (remaining <= 0 && opened.size > 0) return null
		const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, remaining))
		let decoder = new StringDecoder('utf8')
		let wide = false
		let first = true
		let line = 1
		let content = ''
		let done = false
		const consume = (chunk: string): void => {
			for (const char of chunk) {
				if (range && line > range.end) {
					done = true
					break
				}
				if (!range || line >= range.start) {
					// The newline after the last selected line is not part of the range.
					if (!(range && line === range.end && char === '\n')) content += char
					if (content.length > maxChars) {
						done = true
						break
					}
				}
				if (char === '\n') line++
			}
		}
		while (remaining > 0 && !done) {
			const count = readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null)
			if (count === 0) {
				eof = true
				break
			}
			remaining -= count
			budget.bytes -= count
			let chunk = buffer.subarray(0, count)
			if (first) {
				first = false
				const media = mediaOf(chunk)
				if (media) return { media }
				// UTF-16 with its byte order mark, as Windows PowerShell writes a redirected file.
				if (chunk[0] === 0xff && chunk[1] === 0xfe) {
					wide = true
					decoder = new StringDecoder('utf16le')
					chunk = chunk.subarray(2)
				}
			}
			if (!wide && isBinary(chunk)) return { media: 'binary' }
			consume(decoder.write(chunk))
		}
		if (!done) consume(decoder.end())
		if (range && line < range.start) return null
		const rangeComplete = range !== undefined && line > range.end
		const truncated =
			content.length > maxChars || (!eof && !rangeComplete && scanLimit < opened.size)
		return truncated ? `${content.slice(0, maxChars)}\n… (truncated)` : content
	} catch {
		return null
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd)
			} catch {
				// A failed path must not stop message submission.
			}
		}
	}
}
