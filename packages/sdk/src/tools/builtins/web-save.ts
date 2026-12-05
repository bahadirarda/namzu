import { mkdir, open, rm } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Saving what `web_fetch` downloaded when it is not text.
 *
 * The file lands in the session's own retained-output folder, the one the
 * `read` tool already opens, so no new approval is involved. The file name is
 * made here from the URL's last segment and the type of the bytes; nothing a
 * server says (a `Content-Disposition` name, a redirect target) can pick the
 * path.
 */

export interface SavedKind {
	/** File extension without the dot. */
	readonly ext: string
	/** A media type to report. */
	readonly mime: string
	/** What the file is, in a few words. */
	readonly label: 'pdf' | 'image' | 'office' | 'archive' | 'other'
}

const BY_MIME: Readonly<Record<string, SavedKind>> = {
	'application/pdf': { ext: 'pdf', mime: 'application/pdf', label: 'pdf' },
	'image/png': { ext: 'png', mime: 'image/png', label: 'image' },
	'image/jpeg': { ext: 'jpg', mime: 'image/jpeg', label: 'image' },
	'image/jpg': { ext: 'jpg', mime: 'image/jpeg', label: 'image' },
	'image/gif': { ext: 'gif', mime: 'image/gif', label: 'image' },
	'image/webp': { ext: 'webp', mime: 'image/webp', label: 'image' },
	'image/svg+xml': { ext: 'svg', mime: 'image/svg+xml', label: 'image' },
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
		ext: 'docx',
		mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		label: 'office',
	},
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
		ext: 'xlsx',
		mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		label: 'office',
	},
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
		ext: 'pptx',
		mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		label: 'office',
	},
	'application/msword': { ext: 'doc', mime: 'application/msword', label: 'office' },
	'application/vnd.ms-excel': { ext: 'xls', mime: 'application/vnd.ms-excel', label: 'office' },
	'application/vnd.ms-powerpoint': {
		ext: 'ppt',
		mime: 'application/vnd.ms-powerpoint',
		label: 'office',
	},
	'application/zip': { ext: 'zip', mime: 'application/zip', label: 'archive' },
	'application/gzip': { ext: 'gz', mime: 'application/gzip', label: 'archive' },
	'application/x-tar': { ext: 'tar', mime: 'application/x-tar', label: 'archive' },
	'audio/mpeg': { ext: 'mp3', mime: 'audio/mpeg', label: 'other' },
	'audio/wav': { ext: 'wav', mime: 'audio/wav', label: 'other' },
	'video/mp4': { ext: 'mp4', mime: 'video/mp4', label: 'other' },
}

const OFFICE_BY_EXT: Readonly<Record<string, SavedKind>> = {
	docx: BY_MIME[
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
	] as SavedKind,
	xlsx: BY_MIME['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as SavedKind,
	pptx: BY_MIME[
		'application/vnd.openxmlformats-officedocument.presentationml.presentation'
	] as SavedKind,
}

function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
	if (bytes.byteLength < at + signature.length) return false
	return signature.every((byte, i) => bytes[at + i] === byte)
}

/** The kind of file the first bytes show, or `undefined` when they show none we know. */
export function sniffBytes(bytes: Uint8Array): SavedKind | undefined {
	if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return BY_MIME['application/pdf']
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
		return BY_MIME['image/png']
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return BY_MIME['image/jpeg']
	if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return BY_MIME['image/gif']
	if (
		startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
		startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
	) {
		return BY_MIME['image/webp']
	}
	if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return BY_MIME['application/zip']
	if (startsWith(bytes, [0x1f, 0x8b])) return BY_MIME['application/gzip']
	return undefined
}

/** A page of HTML, whatever the server called it: a login wall or an error page sent as a file. */
export function looksLikeHtml(bytes: Uint8Array): boolean {
	const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase()
	return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head')
}

function leafOf(url: string): { stem: string; ext: string } {
	let leaf = ''
	try {
		const path = new URL(url).pathname
		leaf = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1))
	} catch {
		leaf = ''
	}
	const dot = leaf.lastIndexOf('.')
	const rawStem = dot > 0 ? leaf.slice(0, dot) : leaf
	const ext = dot > 0 ? leaf.slice(dot + 1).toLowerCase() : ''
	const stem = rawStem
		.replace(/[^A-Za-z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60)
	// A Windows device name (`CON`, `nul`, `COM1`) cannot be a file name there, with or without an extension.
	const reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem)
	return { stem: stem === '' || reserved ? 'download' : stem, ext }
}

/**
 * What the bytes are. The bytes win over the declared type (a server that
 * says `octet-stream` for a PDF is still sending a PDF); the declared type
 * names what the bytes cannot (an Office file is a zip until its type or the
 * URL says which).
 */
export function kindOf(bytes: Uint8Array, contentType: string, url: string): SavedKind {
	const type = (contentType.split(';', 1)[0] ?? '').trim().toLowerCase()
	const sniffed = sniffBytes(bytes)
	const declared = BY_MIME[type]
	if (sniffed !== undefined) {
		if (sniffed.ext === 'zip') {
			if (declared?.label === 'office') return declared
			const office = OFFICE_BY_EXT[leafOf(url).ext]
			if (office !== undefined) return office
		}
		return sniffed
	}
	if (declared !== undefined) return declared
	return { ext: 'bin', mime: type === '' ? 'application/octet-stream' : type, label: 'other' }
}

/** The name a download is saved under: `<url leaf>.<ext>`, safe on every file system. */
export function fileNameFor(url: string, kind: SavedKind): string {
	return `${leafOf(url).stem}.${kind.ext}`
}

/**
 * Writes `bytes` into `directory` under a name that is not taken yet
 * (`name.ext`, `name-2.ext`, ...), creating the directory when needed. The
 * file is created exclusively, so two fetches racing for one name cannot
 * overwrite each other. Returns the absolute path.
 */
export async function saveBinary(
	directory: string,
	name: string,
	bytes: Uint8Array,
): Promise<string> {
	await mkdir(directory, { recursive: true })
	const dot = name.lastIndexOf('.')
	const stem = dot > 0 ? name.slice(0, dot) : name
	const ext = dot > 0 ? name.slice(dot) : ''
	for (let n = 1; n < 10_000; n++) {
		const path = join(directory, n === 1 ? name : `${stem}-${n}${ext}`)
		let handle: Awaited<ReturnType<typeof open>>
		try {
			handle = await open(path, 'wx', 0o600)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
			throw error
		}
		try {
			await handle.writeFile(bytes)
		} catch (error) {
			await handle.close().catch(() => undefined)
			await rm(path, { force: true })
			throw error
		}
		await handle.close()
		return path
	}
	throw new Error('no free file name in the download folder')
}

export function sizeText(bytes: number): string {
	if (bytes < 1024) return `${bytes} bytes`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}
