import { win32 } from 'node:path'
import { describe, expect, it } from 'vitest'

import { canonicalWindowsPath, isWithinWindows, windowsRelativeWithin } from '../windows-path.js'

// A tiny file system: the stored (long, correctly cased) spelling of each existing path, keyed by
// every spelling the shell or the OS may report for it.
const LONG = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp'
const SHORT = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp'

function fakeRealpath(existing: readonly string[]) {
	const stored = new Map<string, string>()
	for (const entry of existing) {
		stored.set(entry.toLowerCase(), entry)
		const short = entry.replace('runneradmin', 'RUNNER~1')
		stored.set(short.toLowerCase(), entry)
	}
	return (path: string): string => {
		const found = stored.get(path.toLowerCase().replace(/\//g, '\\'))
		if (found === undefined) throw new Error(`ENOENT ${path}`)
		return found
	}
}

const env = {
	path: win32,
	realpath: fakeRealpath([
		'C:\\',
		'C:\\Users',
		'C:\\Users\\runneradmin',
		'C:\\Users\\runneradmin\\AppData',
		'C:\\Users\\runneradmin\\AppData\\Local',
		LONG,
		`${LONG}\\work`,
		`${LONG}\\work\\carried-folder`,
		'C:\\Other',
	]),
}

describe('Windows path comparison', () => {
	it('expands a short name on an existing path', () => {
		expect(canonicalWindowsPath(`${SHORT}\\work`, env)).toBe(`${LONG}\\work`)
	})

	it('keeps the part that does not exist as written, after the longest existing parent', () => {
		expect(canonicalWindowsPath(`${SHORT}\\work\\new\\file.txt`, env)).toBe(
			`${LONG}\\work\\new\\file.txt`,
		)
	})

	it('finds a long-named folder inside a root spelled with the short alias', () => {
		expect(isWithinWindows(`${SHORT}\\work`, `${LONG}\\work\\carried-folder`, env)).toBe(true)
	})

	it('finds a short-named folder inside a root spelled with the long name', () => {
		expect(isWithinWindows(`${LONG}\\work`, `${SHORT}\\work\\carried-folder`, env)).toBe(true)
	})

	it('ignores case and reads both kinds of slash', () => {
		expect(
			isWithinWindows(`${LONG}\\work`, 'c:/users/RUNNERADMIN/appdata/local/temp/WORK/x', env),
		).toBe(true)
	})

	it('accepts the root itself with an empty remainder', () => {
		expect(windowsRelativeWithin(`${SHORT}\\work`, `${LONG}\\work`, env)).toBe('')
	})

	it('refuses a sibling that shares a prefix, a parent and another drive', () => {
		expect(isWithinWindows(`${SHORT}\\work`, `${LONG}\\work-backup\\x`, env)).toBe(false)
		expect(isWithinWindows(`${SHORT}\\work`, LONG, env)).toBe(false)
		expect(isWithinWindows(`${SHORT}\\work`, 'D:\\work\\x', env)).toBe(false)
		expect(isWithinWindows(`${SHORT}\\work`, `${SHORT}\\work\\..\\..\\x`, env)).toBe(false)
	})
})
