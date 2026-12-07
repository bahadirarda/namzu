/**
 * The paths a thread says it will change, and when two threads' paths meet. A path is a file or a
 * folder relative to the project's folder; "." (or nothing but a star) means the whole folder.
 */

const WHOLE = new Set(['', '.', '*', '**', '/'])

export function normalizeThreadPath(path: string): string {
	let text = path.trim().replace(/\\/gu, '/')
	while (text.startsWith('./')) text = text.slice(2)
	text = text.replace(/\/+/gu, '/').replace(/\/(?:\*\*?)?$/u, '')
	return WHOLE.has(text) ? '' : text
}

export function normalizeThreadPaths(paths: readonly string[] | undefined): string[] {
	const out = new Set<string>()
	for (const path of paths ?? []) {
		if (typeof path !== 'string') continue
		const text = path.trim()
		if (text.length === 0 || text.length > 500) continue
		out.add(normalizeThreadPath(text))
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
