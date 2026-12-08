/**
 * Path comparison for Windows, where one folder has several spellings.
 *
 * A profile folder with a long name, a space or a non-ASCII letter also has an 8.3 alias
 * (`C:\Users\RUNNER~1`), and a shell, a temp folder lookup and a tool argument can each report a
 * different one of them for the same place. Case does not matter either, and both slash kinds
 * separate folders. Comparing the strings then calls one folder "outside" itself.
 *
 * Both sides are therefore brought to one form before they are compared: the native `realpath`
 * (which expands 8.3 names and takes the case the file system stores) when the path exists,
 * otherwise the longest existing parent plus the rest as written. The comparison itself is the
 * `win32` one, which ignores case and reads both slashes.
 *
 * Nothing here is used on other systems; callers go through it only when `process.platform` is
 * `win32`, so POSIX behaviour stays as it was. The `path` and `realpath` are injectable so the
 * rules run under test on any host.
 */

import { realpathSync } from 'node:fs'
import { win32 } from 'node:path'

export interface WindowsPathEnvironment {
	readonly path?: typeof win32
	/** Resolves an existing path to its canonical spelling; throws when it does not exist. */
	readonly realpath?: (path: string) => string
}

/** True on a host whose paths need this treatment. */
export function usesWindowsPaths(): boolean {
	return process.platform === 'win32'
}

/** The canonical spelling of `path`: existing part resolved by the file system, the rest as written. */
export function canonicalWindowsPath(path: string, env: WindowsPathEnvironment = {}): string {
	const rules = env.path ?? win32
	const real = env.realpath ?? ((value: string) => realpathSync.native(value))
	const absolute = rules.resolve(path)
	let existing = absolute
	let rest = ''
	for (;;) {
		try {
			const found = real(existing)
			return rest === '' ? found : rules.join(found, rest)
		} catch {
			// Not there, or not readable: look one folder up.
		}
		const parent = rules.dirname(existing)
		if (parent === existing) return absolute
		const name = rules.basename(existing)
		rest = rest === '' ? name : rules.join(name, rest)
		existing = parent
	}
}

/** The path of `candidate` below `root` after both are canonical, or undefined when it is not below. */
export function windowsRelativeWithin(
	root: string,
	candidate: string,
	env: WindowsPathEnvironment = {},
): string | undefined {
	const rules = env.path ?? win32
	const below = rules.relative(
		canonicalWindowsPath(root, env),
		canonicalWindowsPath(candidate, env),
	)
	if (below.startsWith('..') || rules.isAbsolute(below)) return undefined
	return below
}

/** Whether `candidate` is `root` or lies below it, whatever spelling either one uses. */
export function isWithinWindows(
	root: string,
	candidate: string,
	env: WindowsPathEnvironment = {},
): boolean {
	return windowsRelativeWithin(root, candidate, env) !== undefined
}
