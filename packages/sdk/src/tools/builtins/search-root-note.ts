/**
 * Says so when a search started at the top of a disk: `find /`, `find ~`,
 * `du -a $HOME`, `ls -R /mnt`. Such a walk reads every file the machine has, took
 * minutes in a measured run, and answers a question the project's own search tools
 * answer in a moment. The command still runs as written; this only adds one line.
 */

import { basename, lexShellCommandLine } from '../../authorization/shell-lexer.js'
import type { ShellCommand } from '../../authorization/shell-lexer.js'

export const BROAD_SEARCH_NOTE =
	'That searched from the top of a disk. To search the project, use the grep and glob tools; they are faster and stay in the folders you work in.'

const BROAD_ROOTS = new Set([
	'/',
	'~',
	'~/',
	'$HOME',
	'${HOME}',
	'$HOME/',
	'${HOME}/',
	'/mnt',
	'/mnt/',
])

function isBroadRoot(word: string): boolean {
	if (BROAD_ROOTS.has(word)) return true
	// A whole Windows drive on WSL: /mnt/c
	return /^\/mnt\/[A-Za-z]\/?$/.test(word)
}

/** The words after the command name, up to a `;` `&&` or pipe (the lexer already split those). */
function broadSearch(command: ShellCommand): boolean {
	const words = command.words.slice(command.assignments).map((w) => w.value)
	const name = words[0] === undefined ? undefined : basename(words[0])
	const args = words.slice(1)
	if (name === 'find') {
		// Starting points come first, before the first `-`, `(` or `!` word.
		for (const word of args) {
			if (word.startsWith('-') || word === '(' || word === '!') break
			if (isBroadRoot(word)) return true
		}
		return false
	}
	if (name === 'du') {
		return args.some((word) => !word.startsWith('-') && isBroadRoot(word))
	}
	if (name === 'ls') {
		const recursive = args.some(
			(word) => word === '--recursive' || (/^-[A-Za-z]+$/.test(word) && word.includes('R')),
		)
		return recursive && args.some((word) => !word.startsWith('-') && isBroadRoot(word))
	}
	return false
}

/** One line for a command line that walks a whole disk, or undefined. */
export function broadSearchNote(command: string): string | undefined {
	try {
		const found = lexShellCommandLine(command).commands.some(
			(one) => one.origin === 'line' && broadSearch(one),
		)
		return found ? BROAD_SEARCH_NOTE : undefined
	} catch {
		return undefined
	}
}
