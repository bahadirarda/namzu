/**
 * The PowerShell commands that are refused in every mode.
 *
 * Only acts that cannot be undone or that switch off the machine's own
 * protection; a person's call (`Start-Process`, `Invoke-WebRequest`) is a
 * question, not a refusal, and the reviewer decides it. The line is read word
 * by word when {@link lexPowerShellLine} read all of it; a line it could not
 * read is scanned loosely, split at `;`, `|`, `&` and line ends, so a command
 * built with a variable or a script block does not slip past by being opaque.
 */

import { existsSync } from 'node:fs'
import * as nodePath from 'node:path'

import { lexPowerShellLine } from './powershell-lexer.js'

export interface PowerShellDangerOptions {
	/** The folder the command starts in. */
	readonly directory?: string
	/** The person's home folder. */
	readonly home?: string
	/** Whether a path exists; a test seam. */
	readonly exists?: (path: string) => boolean
	/** `win32` compares paths without case. Default: this host. */
	readonly platform?: NodeJS.Platform
}

const REMOVERS = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir'])

const DISK_COMMANDS = new Set([
	'format-volume',
	'clear-disk',
	'initialize-disk',
	'remove-partition',
])

const SHELL_WRAPPERS = new Set(['cmd', 'powershell', 'pwsh'])

const POWER_COMMANDS = new Set(['stop-computer', 'restart-computer', 'shutdown', 'shutdown.exe'])

const WINDOWS_PROTECTED = new Set([
	'c:\\windows',
	'c:\\windows\\system32',
	'c:\\program files',
	'c:\\program files (x86)',
	'c:\\programdata',
	'c:\\users',
])

const POSIX_PROTECTED = new Set([
	'/',
	'/bin',
	'/boot',
	'/dev',
	'/etc',
	'/home',
	'/lib',
	'/lib64',
	'/opt',
	'/proc',
	'/root',
	'/sbin',
	'/sys',
	'/usr',
	'/var',
])

function isRecurse(word: string): boolean {
	const lower = word.toLowerCase()
	// Any prefix of -Recurse binds it; `/s` is cmd's spelling for `rd` and `del`.
	return (
		(lower.length >= 2 && lower.startsWith('-') && '-recurse'.startsWith(lower)) || lower === '/s'
	)
}

function strip(word: string): string {
	return word.replace(/^["'`]+|["'`]+$/gu, '')
}

/** The program name of a word: no folder, no `.exe`, lower case. */
function programName(word: string): string {
	return strip(word)
		.replace(/^.*[\\/]/u, '')
		.replace(/\.exe$/iu, '')
		.toLowerCase()
}

function normalize(text: string, windows: boolean): string {
	let value = strip(text).replace(/[\\/]+$/u, '')
	// `C:\\Windows`, `C:\Windows\.` and `C:\x\..\Windows` are the same folder.
	if (windows) {
		value = value.replace(/\//gu, '\\')
		if (value !== '' && !/^[A-Za-z]:$/u.test(value)) value = nodePath.win32.normalize(value)
		value = value.replace(/\\+$/u, '')
	}
	value = value.replace(/[\\/]\*$/u, '')
	return windows ? value.toLowerCase() : value
}

/**
 * What a variable (or the current location) names as a removal target, whatever machine this is: the
 * home folder, a Windows folder, a drive, or the folder the session works in. Only the folder itself
 * counts, optionally followed by `\\` or `\\*`; a path under it is an ordinary path.
 */
function variableTarget(
	target: string,
): 'home' | 'windows' | 'drive' | 'programs' | 'cwd' | undefined {
	const text = target.toLowerCase().replace(/^["'(]+|["')]+$/gu, '')
	if (/^(?:get-location|gl|pwd)$/u.test(text)) return 'cwd'
	const found = /^\$(?:\{([^}]*)\}?|([a-z_][a-z0-9_:]*))[\\/]*\*?$/u.exec(text)
	const name = found?.[1] ?? found?.[2]
	if (name === undefined) return undefined
	if (/^(?:home|env:userprofile|env:homepath)$/u.test(name)) return 'home'
	if (/^env:(?:windir|systemroot)$/u.test(name)) return 'windows'
	if (name === 'env:systemdrive' || name === 'env:homedrive') return 'drive'
	if (/^env:(?:programfiles|programfiles\(x86\)|programdata)$/u.test(name)) return 'programs'
	if (/^(?:pwd|psscriptroot|psscriptroot)$/u.test(name)) return 'cwd'
	return undefined
}

function removalReason(
	words: readonly string[],
	options: PowerShellDangerOptions,
): string | undefined {
	if (!words.some((word) => isRecurse(word))) return undefined
	const platform = options.platform ?? process.platform
	const windows = platform === 'win32'
	const path = windows ? nodePath.win32 : nodePath.posix
	const exists = options.exists ?? existsSync
	const home = options.home === undefined ? undefined : normalize(options.home, windows)
	for (const raw of words.slice(1)) {
		if (raw.startsWith('-') || (windows && /^\/[a-z]$/iu.test(raw))) continue
		const target = strip(raw)
		if (target === '' || (target.startsWith('-') && target.length > 1)) continue
		const variable = variableTarget(raw)
		if (variable === 'home') return 'it removes the home folder'
		if (variable === 'windows') return 'it removes a Windows system folder'
		if (variable === 'drive') return 'it removes a whole drive'
		if (variable === 'programs') return 'it removes a Windows system folder'
		if (variable === 'cwd') return 'it removes the folder this session works in'
		const bare = normalize(target, windows)
		// `\` or `/` alone is the root of the current drive.
		if (windows && /^[\\/]+$/u.test(target)) return 'it removes a whole drive'
		if (windows && /^[a-z]:$/u.test(bare)) return 'it removes a whole drive'
		if (windows && WINDOWS_PROTECTED.has(bare)) return 'it removes a Windows system folder'
		if (!windows && POSIX_PROTECTED.has(bare === '' ? '/' : bare))
			return 'it removes a system folder'
		if (bare === '~' || (home !== undefined && bare === home)) return 'it removes the home folder'
		if (options.directory !== undefined) {
			const resolved = normalize(path.resolve(options.directory, target), windows)
			const here = normalize(options.directory, windows)
			if (
				target === '*' ||
				target === '.' ||
				target === '.\\*' ||
				target === './*' ||
				resolved === here
			)
				return 'it removes the folder this session works in'
			// A folder above the one the session works in holds it.
			if (here.startsWith(`${resolved}${windows ? '\\' : '/'}`))
				return 'it removes a folder that holds the folder this session works in'
			for (const guarded of ['.git', '.claude']) {
				if (exists(path.join(resolved, guarded))) return `it removes a folder that holds ${guarded}`
			}
		}
	}
	return undefined
}

function commandReason(
	words: readonly string[],
	options: PowerShellDangerOptions,
	depth = 0,
): string | undefined {
	const head = words[0]
	if (head === undefined) return undefined
	const name = programName(head)
	const rest = words.slice(1).map((word) => strip(word).toLowerCase())
	if (REMOVERS.has(name)) return removalReason(words, options)
	// A shell handed the code to run: the code is read as a line of its own.
	if (SHELL_WRAPPERS.has(name) && depth < 3) {
		const at = rest.findIndex((word) => /^[-/](?:c|command|k|r)$/iu.test(word))
		if (at >= 0) {
			const inner = findDangerousPowerShell(
				words
					.slice(at + 2)
					.map((word) => strip(word))
					.join(' '),
				options,
				depth + 1,
			)
			if (inner !== undefined) return inner
		}
	}
	if ((name === 'format' || name === 'format.com') && rest.some((word) => /^[a-z]:$/u.test(word)))
		return 'it erases a disk'
	if (DISK_COMMANDS.has(name)) return 'it erases or repartitions a disk'
	if (name === 'set-executionpolicy') return 'it changes the PowerShell execution policy'
	if (name === 'set-mppreference' && rest.some((word) => word.startsWith('-disable')))
		return 'it switches off Windows Defender protection'
	if (name === 'add-mppreference' && rest.some((word) => word.startsWith('-exclusion')))
		return 'it excludes places from Windows Defender'
	if (name === 'uninstall-windowsfeature' && rest.includes('windows-defender'))
		return 'it removes Windows Defender'
	if (name === 'vssadmin' && rest.includes('delete') && rest.includes('shadows'))
		return 'it deletes the volume shadow copies'
	if (name === 'wbadmin' && rest.includes('delete')) return 'it deletes the backups'
	if (name === 'bcdedit') return 'it changes the boot configuration'
	if (name === 'cipher' && rest.some((word) => word.startsWith('/w')))
		return 'it overwrites free disk space'
	if (name === 'diskpart') return 'it partitions disks'
	if (name === 'reg' && rest.includes('delete')) {
		const key = rest.find((word) => /^hk(?:lm|ey_local_machine)/u.test(word))
		if (key !== undefined && /\\(?:sam|security|system)(?:\\|$)/u.test(key))
			return 'it deletes a system registry hive'
	}
	if ((name === 'net' || name === 'net1') && rest.includes('/add')) {
		if (rest.includes('user')) return 'it adds a user account'
		if (rest.includes('localgroup') && rest.includes('administrators'))
			return 'it adds a member to the Administrators group'
	}
	if (POWER_COMMANDS.has(name)) return 'it shuts the computer down or restarts it'
	return undefined
}

/** Loose words for a line the lexer could not read: split at separators, then at spaces. */
function looseStatements(line: string): string[][] {
	return line
		.split(/[;|&\n\r]+/u)
		.map((statement) =>
			statement
				.split(/\s+/u)
				.map((word) => word.replace(/^[({@]+|[)}]+$/gu, ''))
				.filter((word) => word !== ''),
		)
		.filter((words) => words.length > 0)
}

/**
 * Why `line` is refused in every mode, in the words "it ...", or `undefined`.
 */
export function findDangerousPowerShell(
	line: string,
	options: PowerShellDangerOptions = {},
	depth = 0,
): string | undefined {
	const lexed = lexPowerShellLine(line, { edition: '7' })
	const statements: string[][] =
		lexed.complete && !lexed.opaque
			? lexed.commands.map((command) => command.words.map((word) => word.value))
			: looseStatements(line)
	for (const words of statements) {
		const found = commandReason(words, options, depth)
		if (found !== undefined) return found
	}
	// A line that could not be read may hide the command in a script block or a variable:
	// every word of it is tried as the start of a command.
	if (!(lexed.complete && !lexed.opaque)) {
		for (const words of looseStatements(line.replace(/[{}()[\]]/gu, ' '))) {
			for (let at = 0; at < words.length; at++) {
				const found = commandReason(words.slice(at), options, depth)
				if (found !== undefined) return found
			}
		}
	}
	return undefined
}
