/**
 * Says so when a git command that needs a person at the keyboard ran with no
 * one there.
 *
 * Here stdin is closed and `GIT_EDITOR` is `true`, so `git rebase -i` runs the
 * default todo list unchanged and exits 0, and `git add -p` reads end of file
 * and does nothing. Neither hangs and neither fails, so the result reads as
 * success. The command still runs as written; this only adds one line.
 */

import { basename, lexShellCommandLine } from '../../authorization/shell-lexer.js'
import type { ShellCommand } from '../../authorization/shell-lexer.js'

/** Said after `rebase -i` ran without a sequence editor. */
export const REBASE_INTERACTIVE_NOTE =
	'No editor here, so the rebase used the default list unchanged; to reorder, squash or drop, set GIT_SEQUENCE_EDITOR to a command (for example a sed script) or use non-interactive forms.'

/** Said after a patch or interactive form ran with no one to answer. */
export const PROMPT_FORM_NOTE =
	'This needs answers typed at a prompt and got none; stage by path instead.'

/** Options of git itself that take the next word as their value. */
const GIT_VALUED = new Set([
	'-C',
	'-c',
	'--git-dir',
	'--work-tree',
	'--namespace',
	'--super-prefix',
])

/** Options of a subcommand that take the next word, so a value like `-p` is not read as a flag. */
const SUB_VALUED = new Set([
	'-m',
	'-F',
	'-C',
	'-c',
	'-t',
	'-b',
	'-B',
	'--message',
	'--file',
	'--author',
	'--date',
	'--template',
	'--reuse-message',
	'--reedit-message',
	'--onto',
	'--exec',
	'-x',
	'-s',
	'--strategy',
	'-X',
	'--strategy-option',
])

const PATCH_SUBCOMMANDS = new Set(['add', 'commit', 'checkout', 'restore', 'reset', 'stash'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

function isSequenceEditorAssignment(text: string): boolean {
	return text.startsWith('GIT_SEQUENCE_EDITOR=')
}

/** What one simple command asks of a person, or undefined. */
function noteFor(command: ShellCommand): string | undefined {
	const words = command.words.map((w) => w.value)
	let sequenceEditor = words.slice(0, command.assignments).some(isSequenceEditorAssignment)
	let i = command.assignments
	if (words[i] !== undefined && basename(words[i] as string) === 'env') {
		i++
		while (i < words.length) {
			const w = words[i] as string
			if (ASSIGNMENT.test(w)) {
				if (isSequenceEditorAssignment(w)) sequenceEditor = true
			} else if (!w.startsWith('-')) break
			i++
		}
	}
	if (words[i] === undefined || basename(words[i] as string) !== 'git') return undefined
	i++
	while (i < words.length) {
		const w = words[i] as string
		if (!w.startsWith('-')) break
		if (w === '-c') {
			if (/^sequence\.editor=/i.test(words[i + 1] ?? '')) sequenceEditor = true
			i += 2
		} else if (GIT_VALUED.has(w)) i += 2
		else i++
	}
	const sub = words[i]
	if (sub === undefined) return undefined
	const flags: string[] = []
	const positionals: string[] = []
	for (let j = i + 1; j < words.length; j++) {
		const w = words[j] as string
		if (w === '--') break
		if (SUB_VALUED.has(w)) {
			j++
			continue
		}
		if (w.startsWith('-')) flags.push(w)
		else positionals.push(w)
	}
	const has = (...names: string[]): boolean => flags.some((f) => names.includes(f))
	const cluster = (letter: string): boolean =>
		flags.some((f) => /^-[A-Za-z]+$/.test(f) && f.includes(letter))
	if (sub === 'rebase') {
		return (has('--interactive') || cluster('i')) && !sequenceEditor
			? REBASE_INTERACTIVE_NOTE
			: undefined
	}
	if (sub === 'add') {
		return has('--patch', '--interactive') || cluster('p') || cluster('i')
			? PROMPT_FORM_NOTE
			: undefined
	}
	// `git stash show -p` and `git stash list -p` print a diff; only save/push (or bare) prompt.
	if (
		sub === 'stash' &&
		positionals.length > 0 &&
		!['push', 'save'].includes(positionals[0] as string)
	) {
		return undefined
	}
	if (PATCH_SUBCOMMANDS.has(sub)) {
		return has('--patch') || (sub === 'commit' && has('--interactive')) || cluster('p')
			? PROMPT_FORM_NOTE
			: undefined
	}
	return undefined
}

/** The line to add to a command's result, or undefined when nothing interactive ran. */
export function interactiveGitNote(line: string): string | undefined {
	if (!/\bgit\b/.test(line)) return undefined
	const notes = new Set<string>()
	for (const command of lexShellCommandLine(line).commands) {
		const note = noteFor(command)
		if (note !== undefined) notes.add(note)
	}
	return notes.size > 0 ? [...notes].join(' ') : undefined
}
