/**
 * Whether a dropped or picked file is one the conversation can already reach. One that is stays
 * that file: naming it in the message gives nothing the folders did not give already.
 */
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { imageMediaType, isHeifPicture } from '../shared/attachment-limits.js'
import type { LocatedFile } from '../shared/protocol.js'

function canonical(path: string): string | undefined {
	try {
		return realpathSync.native(path)
	} catch {
		return undefined
	}
}

function insideAny(target: string, roots: readonly string[]): boolean {
	return roots.some((root) => {
		const real = canonical(root)
		if (real === undefined) return false
		const rest = relative(real, target)
		return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
	})
}

/** A picture is sent as a picture: the model is shown it, not told where it is. */
function isPicture(path: string): boolean {
	const header = Buffer.alloc(12)
	const file = openSync(path, 'r')
	try {
		const read = header.subarray(0, readSync(file, header, 0, header.length, 0))
		return Boolean(imageMediaType(read)) || isHeifPicture(read)
	} finally {
		closeSync(file)
	}
}

export function locateFile(path: unknown, roots: readonly string[]): LocatedFile {
	if (typeof path !== 'string' || !isAbsolute(path) || /[\r\n]/.test(path)) return { kind: 'other' }
	const target = canonical(path)
	if (target === undefined) return { kind: 'other' }
	try {
		const info = statSync(target)
		const inside = insideAny(target, roots)
		if (info.isDirectory())
			return inside
				? { kind: 'inside', path: target, folder: true }
				: { kind: 'outsideFolder', name: basename(target) }
		if (!info.isFile() || !inside || isPicture(target)) return { kind: 'other' }
		return { kind: 'inside', path: target, folder: false }
	} catch {
		// A file that cannot be read takes the copy's way, which says why.
		return { kind: 'other' }
	}
}

/** Whether a path a message names is still there and still inside the conversation's folders. */
export function stillReachable(path: string, roots: readonly string[]): boolean {
	const target = canonical(path)
	return target !== undefined && insideAny(target, roots)
}
