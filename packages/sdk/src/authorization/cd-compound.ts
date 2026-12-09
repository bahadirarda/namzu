/**
 * A line that moves the shell to another folder and then does something other
 * than read, such as `cd packages/b && npm test`, `cd out; rm -r tmp` or
 * `cd docs && echo x > notes.md`.
 *
 * A `cd` inside one line changes where the rest of the line runs, and a
 * pattern written for a program (`npm test`) says nothing about which folder
 * it ran in. So such a line is asked about as a whole instead of being let
 * through by a rule for one of its parts. A line that only reads after the
 * `cd` (`cd src && ls`) is not one, and neither is a `cd` that stays where the
 * line starts.
 */

import type { ShellDialect } from '../types/tool/index.js'
import { isReadOnlyCommandLine, staysInFolder } from './readonly-commands.js'
import { lexShellCommandLine } from './shell-lexer.js'
import { currentShellDirectory } from './shell-session-state.js'

const WRITING_OPERATORS: ReadonlySet<string> = new Set(['>', '>>', '>|', '&>', '&>>', '<>'])

export interface CdCompound {
	/** The folder the line moves to, as written, or undefined when it names none a person could read. */
	readonly folder: string | undefined
	/** What runs there: the program of the first command that is not a read, or `a redirect`. */
	readonly program: string
}

/** The move and the first non-read after it, or undefined when the line is not that shape. */
export function cdCompoundWrite(
	line: string,
	dialect: ShellDialect,
	directory?: string,
): CdCompound | undefined {
	if (dialect === 'cmd' || !/\b(?:cd|pushd)\b/.test(line)) return undefined
	try {
		const lexed = lexShellCommandLine(line, { dialect })
		const start = directory ?? currentShellDirectory()
		let moved = false
		let folder: string | undefined
		for (const command of lexed.commands) {
			if (command.origin !== 'line') continue
			let at = command.assignments
			// `builtin cd x` and `command cd x` are the same move.
			while (
				command.words[at] !== undefined &&
				(command.words[at]?.value === 'builtin' || command.words[at]?.value === 'command') &&
				['cd', 'pushd'].includes(command.words[at + 1]?.value ?? '')
			) {
				at += 1
			}
			const head = command.words[at]
			if (head === undefined) continue
			if (head.value === 'cd' || head.value === 'pushd') {
				const argv = command.words.slice(at).map((word) => word.value)
				if (!staysInFolder(argv, start, moved)) {
					moved = true
					const target = argv.length === 2 ? argv[1] : undefined
					folder = target !== undefined && !/[$`]/.test(target) ? target : undefined
				}
				continue
			}
			if (!moved) continue
			const redirected = command.redirections.some(
				(redirection) =>
					WRITING_OPERATORS.has(redirection.operator) && redirection.target.value !== '/dev/null',
			)
			if (redirected) return { folder, program: 'a redirect' }
			if (!isReadOnlyCommandLine(command.text, dialect)) return { folder, program: head.value }
		}
		if (moved) {
			const redirected = lexed.redirections.some(
				(redirection) =>
					WRITING_OPERATORS.has(redirection.operator) && redirection.target.value !== '/dev/null',
			)
			if (redirected) return { folder, program: 'a redirect' }
		}
	} catch {
		return undefined
	}
	return undefined
}

/** The one sentence the approval prompt shows for {@link cdCompoundWrite}. */
export function cdCompoundReason(found: CdCompound): string {
	const where = found.folder === undefined ? 'another folder' : `\`${shorten(found.folder)}\``
	const what =
		found.program === 'a redirect' ? 'writes to a file' : `runs \`${shorten(found.program)}\``
	return `It moves to ${where} and then ${what} in the same line; a \`cd\` inside one line changes where the rest runs, so the whole line is asked about. The workdir option or an absolute path avoids this.`
}

function shorten(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim()
	return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat
}
