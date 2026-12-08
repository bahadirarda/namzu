/**
 * Commands a person has named as always running on the host.
 *
 * `sandbox.excludedCommands` lists command prefixes (`git fetch`, `npm install`).
 * A shell line is covered only when EVERY command in it begins with a listed
 * prefix, read word by word by the shell lexer. Anything the lexer cannot vouch
 * for is not covered and so stays in the sandbox: a line that does not parse,
 * any substitution, a nested `sh -c` payload, a leading variable assignment, a
 * wrapper such as `env`, `xargs` or `sudo` in front of the program (its first
 * word is the wrapper, which no prefix names), and a prefix word that expands.
 *
 * Covering a line does not run it. The caller routes a covered call through the
 * same approval as a call that asked to leave the sandbox.
 */

import { lexShellCommandLine } from '../authorization/shell-lexer.js'

/** `git fetch`, `git fetch *`, `git fetch:*` and `git fetch*` all name the prefix `git fetch`. */
export function excludedPrefixWords(entry: string): readonly string[] {
	const trimmed = entry.trim().replace(/(?::\*|\s\*|\*)$/, '')
	return trimmed.split(/\s+/).filter((word) => word.length > 0)
}

export function isExcludedCommandLine(
	line: string,
	entries: readonly string[] | undefined,
): boolean {
	if (entries === undefined || entries.length === 0) return false
	const prefixes = entries.map(excludedPrefixWords).filter((words) => words.length > 0)
	if (prefixes.length === 0) return false
	const lexed = lexShellCommandLine(line)
	if (!lexed.complete || lexed.opaque || lexed.commands.length === 0) return false
	return lexed.commands.every((command) => {
		if (command.origin !== 'line' || command.assignments > 0) return false
		return prefixes.some(
			(prefix) =>
				command.words.length >= prefix.length &&
				prefix.every((word, index) => {
					const given = command.words[index]
					return given !== undefined && !given.expands && given.value === word
				}),
		)
	})
}
