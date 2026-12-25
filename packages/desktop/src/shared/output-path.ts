/**
 * The spelling of a file path as the project's Files pane wants it. A file a turn made arrives
 * as the engine wrote it down: with backslashes or forward slashes, a `\\?\` prefix, a lower-case
 * drive letter, doubled separators, dot segments, or (an engine running in WSL) `/mnt/c/...`.
 * This only tidies the text; the host still resolves links on disk before it reads anything.
 */

import { splitScratchPath } from './conversation-files.js'

export type OutputPathPlatform = 'win32' | 'posix'

const DRIVE = /^([A-Za-z]):(?:\/|$)/

/** The same path with one separator, no `\\?\` prefix, no dot segments and an upper-case drive letter. */
export function tidyOutputPath(path: string, platform: OutputPathPlatform): string {
	let text = path.trim()
	// The extended-length and UNC-extended prefixes name the same drive path.
	text = text.replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, '//').replace(/^[\\/]{2}[?.][\\/]/, '')
	const unc = /^[\\/]{2}[^\\/]/.test(text)
	text = text.replace(/\\/g, '/')
	if (platform === 'win32') {
		// An engine in WSL names the drive `/mnt/c/...`.
		const mount = /^\/mnt\/([A-Za-z])(?:\/|$)/.exec(text)
		if (mount) text = `${(mount[1] as string).toUpperCase()}:/${text.slice(mount[0].length)}`
	}
	const prefix = unc ? '//' : text.startsWith('/') ? '/' : ''
	const drive = DRIVE.exec(text)
	const head = drive ? `${(drive[1] as string).toUpperCase()}:` : ''
	const rest = drive ? text.slice(2) : text
	const kept: string[] = []
	for (const part of rest.split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') {
			if (kept.length > 0 && kept[kept.length - 1] !== '..') kept.pop()
			else if (!prefix && !head) kept.push('..')
			continue
		}
		kept.push(part)
	}
	const joined = kept.join('/')
	if (head) return `${head}/${joined}`
	return `${prefix}${joined}` || (prefix ? '/' : '')
}

/** True for a path that names a place on the machine rather than a place inside the project. */
export function isAbsoluteOutputPath(tidy: string): boolean {
	return tidy.startsWith('/') || /^[A-Za-z]:\//.test(tidy)
}

/**
 * The project-relative path for `path` when it lies inside one of `roots` (as text), else the tidied
 * path. Windows compares without regard to case.
 */
export function outputToProjectPath(
	path: string,
	roots: readonly string[],
	platform: OutputPathPlatform,
): string {
	const tidy = tidyOutputPath(path, platform)
	if (!isAbsoluteOutputPath(tidy)) return tidy
	const fold = (value: string) => (platform === 'win32' ? value.toLowerCase() : value)
	for (const root of roots) {
		const base = tidyOutputPath(root, platform).replace(/\/+$/, '')
		if (base === '') continue
		if (fold(tidy).startsWith(`${fold(base)}/`)) return tidy.slice(base.length + 1)
	}
	return tidy
}

/**
 * One name for one file of a conversation, however it was written: the path below the folder the
 * conversation works in when the file is inside it, else the tidied whole path. A relative path is
 * one written from that folder. `ownFolder`: a conversation with no project, whose folder the path
 * itself names.
 */
export function outputKey(path: string, workFolder?: string, ownFolder = false): string {
	const platform = /^[A-Za-z]:|^[\\/]{2}/.test(workFolder ?? '') ? 'win32' : 'posix'
	const own = ownFolder ? splitScratchPath(path) : undefined
	if (own?.relative) return tidyOutputPath(own.relative, platform)
	return outputToProjectPath(path, workFolder ? [workFolder] : [], platform)
}
