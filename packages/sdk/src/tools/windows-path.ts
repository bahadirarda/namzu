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

const DOS_DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])$/iu

/**
 * Why a Windows path hides what it names, or undefined when it reads as it is.
 *
 * Deny rules and root checks match text, and Windows has spellings that reach the same place under a
 * different text: device and `\\?\` forms, a network share, an alternate data stream (`:` after the
 * drive), an 8.3 short name (`PROGRA~1`), a segment that ends in a dot or a space (Windows drops it),
 * a DOS device name (`CON`, `NUL.txt`) and a run of three or more dots. A path in one of those forms
 * is not passed as "inside": the person is asked. Pure text, so it runs under test on any host; callers
 * apply it only to Windows-style paths.
 */
export function hiddenWindowsPathReason(path: string): string | undefined {
	if (/^[\\/]{2}[?.][\\/]/u.test(path) || /^[\\/]\?\?[\\/]/u.test(path)) {
		return 'a device path (\\\\?\\, \\\\.\\ or \\??\\)'
	}
	if (/^[\\/]{2}[^\\/]/u.test(path)) return 'a network (UNC) path'
	const rest = path.replace(/^[A-Za-z]:/u, '')
	if (rest.includes(':')) return 'a name with ":" after the drive (an alternate data stream)'
	for (const segment of rest.split(/[\\/]/u)) {
		if (segment === '' || segment === '.' || segment === '..') continue
		if (/^\.{3,}$/u.test(segment)) return 'a segment of three or more dots'
		if (/~\d/u.test(segment)) return 'an 8.3 short name (~ followed by a digit)'
		if (/[. ]$/u.test(segment)) return 'a segment that ends in a dot or a space'
		const stem = segment.split('.')[0] ?? segment
		if (DOS_DEVICE_NAME.test(stem.replace(/ +$/u, ''))) return 'a DOS device name'
	}
	return undefined
}

/**
 * The folder a Git Bash `pwd -PW` printed (`C:/Users/me/work`) as a Windows path, or undefined when
 * it is not a drive path or hides what it names ({@link hiddenWindowsOperand}). A folder the
 * shell cannot report this way is not carried.
 */
export function windowsBashDirectory(
	reported: string,
	rules: typeof win32 = win32,
	roots: readonly string[] = [],
): string | undefined {
	if (!/^[A-Za-z]:[\\/]/u.test(reported)) return undefined
	const native = rules.normalize(reported)
	// Below a root only the part under it is read, so a session folder that itself has a short alias
	// does not stop every later folder from being carried.
	return hiddenWindowsOperand(native, roots) === undefined ? native : undefined
}

/**
 * Why a path operand written in a shell line hides what it names, read by Windows rules, or
 * undefined. Inside one of the roots only the part below the root is looked at (a root's own name,
 * such as a profile folder with a short alias, is the person's choice); anywhere else the whole path.
 * Pure text, so the shell readers run it under test on any host.
 */
export function hiddenWindowsOperand(
	operand: string,
	roots: readonly string[],
): string | undefined {
	if (win32.isAbsolute(operand) && !/^[\\/]{2}[?.]|^[\\/]\?\?/u.test(operand)) {
		const absolute = win32.resolve(operand)
		for (const root of roots) {
			const rel = win32.relative(win32.resolve(root), absolute)
			if (!rel.startsWith('..') && !win32.isAbsolute(rel)) return hiddenWindowsPathReason(rel)
		}
	}
	return hiddenWindowsPathReason(operand)
}
