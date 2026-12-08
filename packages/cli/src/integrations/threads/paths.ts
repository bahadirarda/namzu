/**
 * The paths a thread says it will change, and when two threads' paths meet. A path is a file or a
 * folder relative to the project's folder; "." (or nothing but a star) means the whole folder.
 */

import { posix } from 'node:path'

const WHOLE = new Set(['', '.', '*', '**', '/'])

/**
 * One spelling for a path: forward slashes, no `./`, no `a/../b` detours, and, when the project's folder
 * is known, a path written from the folder's root made relative to it, so `/work/site/src/a.ts` and
 * `src/a.ts` are the same file to the same-files rule.
 */
export function normalizeThreadPath(path: string, root?: string): string {
	let text = path.trim().replace(/\\/gu, '/')
	if (root !== undefined && root.trim().length > 0) {
		const base = root.trim().replace(/\\/gu, '/').replace(/\/+$/u, '')
		const sameDrive = (a: string, b: string) =>
			/^[a-z]:\//iu.test(a) && a.toLowerCase() === b.toLowerCase()
		if (text === base || sameDrive(text, base)) text = '.'
		else if (text.startsWith(`${base}/`)) text = text.slice(base.length + 1)
		else if (/^[a-z]:\//iu.test(base) && text.toLowerCase().startsWith(`${base.toLowerCase()}/`))
			text = text.slice(base.length + 1)
	}
	text = posix.normalize(text === '' ? '.' : text)
	while (text.startsWith('./')) text = text.slice(2)
	text = text.replace(/\/+/gu, '/').replace(/\/(?:\*\*?)?$/u, '')
	return WHOLE.has(text) ? '' : text
}

export function normalizeThreadPaths(
	paths: readonly string[] | undefined,
	root?: string,
): string[] {
	const out = new Set<string>()
	for (const path of paths ?? []) {
		if (typeof path !== 'string') continue
		const text = path.trim()
		if (text.length === 0 || text.length > 500) continue
		out.add(normalizeThreadPath(text, root))
	}
	// One whole-folder claim covers every other.
	return out.has('') ? [''] : [...out].sort()
}

/** True when one path is, or is inside, the other. */
function meets(a: string, b: string): boolean {
	if (a === '' || b === '') return true
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

/** True when any path of one claim meets any path of the other. A thread that declared nothing changes nothing. */
export function pathsOverlap(a: readonly string[], b: readonly string[]): boolean {
	return a.some((left) => b.some((right) => meets(left, right)))
}
