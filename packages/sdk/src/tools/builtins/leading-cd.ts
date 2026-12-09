/**
 * A shell line that starts with a `cd` to the folder the call already runs in
 * (`cd /work/app && npm test`, `cd /work/app 2>/dev/null; ls`) says nothing the
 * folder does not: the `cd` is dropped before the line is reviewed or run, so it
 * neither asks about a compound that is not one nor sends the model a second
 * path to keep in step with the first. A `cd` to any other folder is left alone:
 * it moves the shell, and the carried folder follows.
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

// `cd`, an optional `--`, one literal folder (bare, or in single or double quotes with no
// expansion in it), an optional discarded stderr, then `&&` or `;`.
const LEADING_CD =
	/^\s*cd\s+(?:--\s+)?(?:'([^']*)'|"([^"$`\\]*)"|([^\s;&|<>$`()\\'"~*?[\]{}]+))(?:\s+2>\s*\/dev\/null)?\s*(?:&&|;)\s*/

function physical(path: string): string {
	try {
		return realpathSync(path)
	} catch {
		return resolve(path)
	}
}

/** The line without its leading `cd`s to `directory`, and whether any was dropped. */
export function withoutCdToCurrent(
	command: string,
	directory: string | undefined,
): { readonly command: string; readonly dropped: boolean } {
	if (directory === undefined || process.platform === 'win32') return { command, dropped: false }
	const here = physical(directory)
	let rest = command
	let dropped = false
	for (;;) {
		const found = LEADING_CD.exec(rest)
		if (found === null) break
		const target = found[1] ?? found[2] ?? found[3] ?? ''
		if (target === '' || physical(resolve(directory, target)) !== here) break
		const after = rest.slice(found[0].length)
		if (after.trim() === '') break
		rest = after
		dropped = true
	}
	return dropped ? { command: rest, dropped } : { command, dropped: false }
}

export const DROPPED_CD_NOTICE =
	'The leading `cd` was dropped: the command already runs in that folder. Leave it off.'

// A `cd` in command position: at the start of the line, or after `;`, `&`, `|`, `(` or a newline.
const CD_IN_COMMAND = /(?:^|[;&|(\n])\s*cd\s+\S/

/** Whether the line runs a `cd` of its own (one that was not dropped as redundant). */
export function usesCd(command: string): boolean {
	return CD_IN_COMMAND.test(command)
}

export const CD_ELSEWHERE_NOTICE =
	'Note: this line used `cd` to reach another folder, and a `cd` in a compound command can need approval. Next time pass `workdir` or an absolute path instead of `cd`.'
