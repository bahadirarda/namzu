import JSZip from 'jszip'

/** A file the page will not read, with a sentence a person can be shown. */
export class ViewerRefusal extends Error {}

export const MAX_ENTRIES = 5_000
export const MAX_ENTRY_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_BYTES = 150 * 1024 * 1024

interface Declared {
	_data?: { uncompressedSize?: number }
}

/** The size an entry says it unpacks to; JSZip checks it against what it really unpacks. */
function declaredSize(entry: JSZip.JSZipObject): number {
	return (entry as unknown as Declared)._data?.uncompressedSize ?? 0
}

/** Opens a package, refusing one that holds too many entries or unpacks to far more than it weighs. */
export async function openZip(bytes: ArrayBuffer | Uint8Array): Promise<JSZip> {
	let zip: JSZip
	try {
		zip = await JSZip.loadAsync(bytes)
	} catch {
		throw new ViewerRefusal('This file is damaged, so it cannot be shown.')
	}
	let count = 0
	let total = 0
	zip.forEach((_path, entry) => {
		count += 1
		total += declaredSize(entry)
	})
	if (count > MAX_ENTRIES || total > MAX_TOTAL_BYTES)
		throw new ViewerRefusal('This file unpacks to far more than it should, so it is not shown.')
	return zip
}

/** Refuses a package that holds any one part larger than `limit` once unpacked, before a reader opens it. */
export function assertPartsFit(zip: JSZip, limit: number): void {
	zip.forEach((_path, entry) => {
		if (declaredSize(entry) > limit)
			throw new ViewerRefusal('A part of this file is too large to show here.')
	})
}

async function entryOf(
	zip: JSZip,
	name: string,
	limit: number,
): Promise<JSZip.JSZipObject | undefined> {
	const entry = zip.file(name)
	if (!entry) return undefined
	if (declaredSize(entry) > limit)
		throw new ViewerRefusal('A part of this file is too large to show here.')
	return entry
}

export async function readText(
	zip: JSZip,
	name: string,
	limit = MAX_ENTRY_BYTES,
): Promise<string | undefined> {
	const entry = await entryOf(zip, name, limit)
	return entry ? entry.async('string') : undefined
}

export async function readBytes(
	zip: JSZip,
	name: string,
	limit = MAX_ENTRY_BYTES,
): Promise<Uint8Array | undefined> {
	const entry = await entryOf(zip, name, limit)
	return entry ? entry.async('uint8array') : undefined
}

/** `base` + `target` the way a package relationship means it ('../media/a.png' beside 'ppt/slides'). */
export function resolvePart(baseFolder: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1)
	const parts = baseFolder ? baseFolder.split('/') : []
	for (const part of target.split('/')) {
		if (part === '..') parts.pop()
		else if (part !== '.' && part !== '') parts.push(part)
	}
	return parts.join('/')
}
