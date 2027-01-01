/**
 * Says so when a search started at the top of a disk: `find /`, `find ~`,
 * `du -a $HOME`, `ls -R /mnt`, `grep -r x /`, `rg x ~`. Such a walk reads every file the machine has, took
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

/**
 * The options of each search program that take a value. In a cluster of short ones the first
 * such letter has the rest of the word as its value (`-tmd`), and only a word that ends on it
 * takes the next word, which is then not read as a folder.
 */
interface ValuedOptions {
	/** The first short letter that takes a value, and what follows it in the word. */
	readonly short: RegExp
	readonly long: RegExp
}
const GREP_VALUED: ValuedOptions = {
	short: /^-[A-Za-z]*?([efmABCdD])(.*)$/,
	long: /^--(?:regexp|file|max-count|context)$/,
}
const RG_VALUED: ValuedOptions = {
	short: /^-[A-Za-z]*?([efgtTmABCdMjEr])(.*)$/,
	long: /^--(?:regexp|file|glob|type|type-not|max-count|context)$/,
}
/** A long option after which the first plain word is a folder and not the pattern; `-e` and `-f` are the short ones. */
const PATTERN_GIVEN = /^--(?:regexp|file|files)(?:=.*)?$/

/** The folders a `grep` or `rg` line names: its plain words, less the pattern. */
function searchedPaths(args: readonly string[], valued: ValuedOptions): string[] {
	const plain: string[] = []
	let patternGiven = false
	for (let index = 0; index < args.length; index += 1) {
		const word = args[index] as string
		if (word === '--') {
			plain.push(...args.slice(index + 1))
			break
		}
		if (!word.startsWith('-') || word === '-') {
			plain.push(word)
			continue
		}
		const short = valued.short.exec(word)
		if (short?.[1] === 'e' || short?.[1] === 'f' || PATTERN_GIVEN.test(word)) patternGiven = true
		if (short?.[2] === '' || valued.long.test(word)) index += 1
	}
	return patternGiven ? plain : plain.slice(1)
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
	if (name === 'grep' || name === 'egrep' || name === 'fgrep') {
		const recursive = args.some((word) =>
			/^(?:-[A-Za-z]*[rR]|--(?:dereference-)?recursive$)/.test(word),
		)
		return recursive && searchedPaths(args, GREP_VALUED).some(isBroadRoot)
	}
	// `rg` searches folders without being told to.
	if (name === 'rg') return searchedPaths(args, RG_VALUED).some(isBroadRoot)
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
