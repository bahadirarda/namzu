/**
 * Unpacks the runtime's `.tar.gz` into a new folder, with Node's own zlib, so that nothing on the
 * machine is needed for it. Nothing the archive says can reach outside that folder:
 *
 * - a name that is absolute or holds `..` is refused;
 * - links are made after every folder and file, so nothing is ever written through one;
 * - a link target is relative, may go up only at its start and never above the folder, and the
 *   folder a link sits in must be a real one. With that, every link ends inside the folder.
 */

import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'

/** The file functions unpacking uses; `node:fs/promises` in a real install. */
export interface ArchiveFiles {
	readonly mkdir: typeof import('node:fs/promises').mkdir
	readonly open: typeof import('node:fs/promises').open
	readonly lstat: typeof import('node:fs/promises').lstat
	readonly symlink: typeof import('node:fs/promises').symlink
	readonly link: typeof import('node:fs/promises').link
}

export class ArchiveError extends Error {
	override readonly name = 'ArchiveError'
}

const BLOCK = 512
const CHUNK = 1 << 20
/** A long name or a pax header larger than this is not one a runtime needs. */
const MAX_HEADER_DATA = 64 * 1024

/** A pull reader over a stream of buffers. */
class Bytes {
	private readonly iterator: AsyncIterator<Buffer>
	private pending: Buffer = Buffer.alloc(0)
	private ended = false

	constructor(source: AsyncIterable<Buffer>) {
		this.iterator = source[Symbol.asyncIterator]()
	}

	/** Up to `count` bytes; fewer only at the end of the stream. */
	async take(count: number): Promise<Buffer> {
		// Joined once, however many pieces the stream hands over.
		const pieces = [this.pending]
		let held = this.pending.length
		while (held < count && !this.ended) {
			const next = await this.iterator.next()
			if (next.done) this.ended = true
			else {
				pieces.push(next.value)
				held += next.value.length
			}
		}
		const all = pieces.length === 1 ? this.pending : Buffer.concat(pieces, held)
		const out = all.subarray(0, count)
		this.pending = all.subarray(out.length)
		return out
	}

	async exactly(count: number): Promise<Buffer> {
		const out = await this.take(count)
		if (out.length < count) throw new ArchiveError('The archive is cut short.')
		return out
	}
}

function text(field: Buffer): string {
	const end = field.indexOf(0)
	return field.subarray(0, end < 0 ? field.length : end).toString('utf8')
}

function octal(field: Buffer): number {
	const digits = text(field).trim()
	if (!/^[0-7]+$/.test(digits))
		throw new ArchiveError('The archive has a header with a bad number.')
	return Number.parseInt(digits, 8)
}

function paxRecords(data: Buffer): Map<string, string> {
	const records = new Map<string, string>()
	let at = 0
	while (at < data.length) {
		const space = data.indexOf(0x20, at)
		const length = space < 0 ? 0 : Number(data.subarray(at, space).toString('latin1'))
		if (!Number.isInteger(length) || length < 1 || at + length > data.length)
			throw new ArchiveError('The archive has a malformed pax header.')
		const record = data.subarray(space + 1, at + length - 1).toString('utf8')
		const equals = record.indexOf('=')
		if (equals > 0) records.set(record.slice(0, equals), record.slice(equals + 1))
		at += length
	}
	return records
}

/** The parts of an entry's name, none for the folder itself. */
function partsOf(name: string, platform: NodeJS.Platform): string[] {
	const parts = name.split('/').filter((part) => part !== '' && part !== '.')
	if (
		name.startsWith('/') ||
		parts.some((part) => part === '..') ||
		(platform === 'win32' && /[\\:]/.test(name))
	)
		throw new ArchiveError(`The archive has an entry that leaves its folder: ${name}`)
	return parts
}

/** Refuse a link target that could end outside the folder. `depth` is the link's folder depth. */
function checkTarget(target: string, depth: number, platform: NodeJS.Platform): void {
	const parts = target.split('/').filter((part) => part !== '' && part !== '.')
	let up = 0
	while (parts[up] === '..') up += 1
	if (
		target === '' ||
		target.startsWith('/') ||
		(platform === 'win32' && /[\\:]/.test(target)) ||
		up > depth ||
		parts.slice(up).includes('..')
	)
		throw new ArchiveError(`The archive has a link that leaves its folder: ${target}`)
}

async function writeEntry(
	bytes: Bytes,
	size: number,
	path: string,
	mode: number,
	files: ArchiveFiles,
): Promise<void> {
	await files.mkdir(dirname(path), { recursive: true })
	const handle = await files.open(path, 'wx', (mode & 0o777) | 0o600)
	try {
		let remaining = size
		while (remaining > 0) {
			const chunk = await bytes.exactly(Math.min(remaining, CHUNK))
			await handle.writeFile(chunk)
			remaining -= chunk.length
		}
	} finally {
		await handle.close()
	}
}

async function readEntries(
	bytes: Bytes,
	into: string,
	files: ArchiveFiles,
	platform: NodeJS.Platform,
): Promise<void> {
	const written = new Set<string>()
	const links: { parts: string[]; target: string }[] = []
	let longName: string | undefined
	let longTarget: string | undefined
	for (;;) {
		const header = await bytes.exactly(BLOCK)
		if (header.every((byte) => byte === 0)) break
		const type = String.fromCharCode(header[156] ?? 0)
		const size = octal(header.subarray(124, 136))
		const padding = (BLOCK - (size % BLOCK)) % BLOCK
		// The long name extensions of GNU tar and of pax describe the entry that follows.
		if (type === 'L' || type === 'K' || type === 'x' || type === 'g') {
			if (size > MAX_HEADER_DATA)
				throw new ArchiveError('The archive has an oversized name header.')
			const data = await bytes.exactly(size)
			await bytes.exactly(padding)
			if (type === 'L') longName = text(data)
			else if (type === 'K') longTarget = text(data)
			else if (type === 'x') {
				const records = paxRecords(data)
				if (records.has('size'))
					throw new ArchiveError('The archive has a file too large to unpack.')
				longName = records.get('path') ?? longName
				longTarget = records.get('linkpath') ?? longTarget
			}
			continue
		}
		// Only the POSIX form keeps a name prefix there; GNU tar keeps times in the same bytes.
		const prefix =
			header.subarray(257, 263).toString('latin1') === 'ustar\0'
				? text(header.subarray(345, 500))
				: ''
		const short = text(header.subarray(0, 100))
		const name = longName ?? (prefix ? `${prefix}/${short}` : short)
		const target = longTarget ?? text(header.subarray(157, 257))
		longName = undefined
		longTarget = undefined
		const parts = partsOf(name, platform)
		const path = join(into, ...parts)
		if (type === '5') {
			await files.mkdir(path, { recursive: true })
		} else if (parts.length === 0) {
			throw new ArchiveError('The archive has a file without a name.')
		} else if (type === '0' || type === '\0' || type === '7') {
			await writeEntry(bytes, size, path, octal(header.subarray(100, 108)), files)
			await bytes.exactly(padding)
			written.add(parts.join('/'))
		} else if (type === '1') {
			const source = partsOf(target, platform)
			if (!written.has(source.join('/')))
				throw new ArchiveError(`The archive has a link to a file it does not hold: ${target}`)
			await files.mkdir(dirname(path), { recursive: true })
			await files.link(join(into, ...source), path)
			written.add(parts.join('/'))
		} else if (type === '2') {
			links.push({ parts, target })
		} else {
			throw new ArchiveError(`The archive has an entry that is not a file or a folder: ${name}`)
		}
	}
	// What follows the end block is padding.
	while ((await bytes.take(CHUNK)).length > 0) {}

	for (const { parts, target } of links) {
		checkTarget(target, parts.length - 1, platform)
		let folder = into
		for (const part of parts.slice(0, -1)) {
			folder = join(folder, part)
			await files.mkdir(folder, { recursive: true })
			if ((await files.lstat(folder)).isSymbolicLink())
				throw new ArchiveError('The archive has a link inside a linked folder.')
		}
		await files.symlink(target, join(into, ...parts))
	}
}

/** Unpack the gzipped tar read from `source` into `into`, an existing empty folder. */
export async function unpackTarGz(
	source: AsyncIterable<Buffer>,
	into: string,
	files: ArchiveFiles,
	platform: NodeJS.Platform = process.platform,
): Promise<void> {
	await pipeline(source, createGunzip(), async (unzipped: AsyncIterable<Buffer>) => {
		await readEntries(new Bytes(unzipped), into, files, platform)
	})
}
