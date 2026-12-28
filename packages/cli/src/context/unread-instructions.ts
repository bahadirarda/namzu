/**
 * An instruction file written for another agent program that nothing read: Namzu reads `AGENTS.md`,
 * so that file is here and unused. It is said where the other instruction files left out are said.
 */

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import {
	INSTRUCTIONS_FILENAME,
	type SkippedInstructionFile,
	instructionSearchPath,
} from './project.js'

const exists = (path: string): boolean => {
	try {
		lstatSync(path)
		return true
	} catch {
		return false
	}
}

const realOf = (path: string): string => {
	try {
		return realpathSync(path)
	} catch {
		return path
	}
}

const within = (path: string, folder: string): boolean => {
	const rest = relative(folder, path)
	return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
}

/**
 * Whether the file says nothing that is not already read: it only names files that were, or repeats
 * the `AGENTS.md` beside it.
 */
function saysNothingNew(path: string, text: string, folder: string, taken: Set<string>): boolean {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line !== '')
	if (
		lines.every(
			(line) => line.startsWith('@') && taken.has(realOf(resolve(dirname(path), line.slice(1)))),
		)
	)
		return true
	try {
		return readFileSync(join(folder, INSTRUCTIONS_FILENAME), 'utf8').trim() === text.trim()
	} catch {
		return false
	}
}

/**
 * One entry for each folder from the repository's root to `cwd` that has such a file nothing read:
 * no instruction file pulls it in, and it says more than they do.
 */
export function unreadInstructionFiles(
	cwd: string,
	read: readonly string[],
): readonly SkippedInstructionFile[] {
	const taken = new Set(read.map(realOf))
	const found: SkippedInstructionFile[] = []
	const folders = instructionSearchPath(cwd)
	const root = realOf(folders[0] ?? cwd)
	for (const folder of folders) {
		const agents = exists(join(folder, INSTRUCTIONS_FILENAME))
		for (const name of ['CLAUDE.md', '.claude/CLAUDE.md']) {
			const path = join(folder, name)
			if (taken.has(realOf(path))) continue
			try {
				// A link out of the repository is named without being opened.
				if (within(realpathSync(path), root)) {
					const text = readFileSync(path, 'utf8')
					if (text.trim() === '') continue
					if (saysNothingNew(path, text, folder, taken)) continue
				} else if (statSync(path).size === 0) continue
			} catch {
				continue
			}
			found.push({
				path,
				reason: agents
					? `Namzu reads ${INSTRUCTIONS_FILENAME}. To use it, add the line @${name} to the ${INSTRUCTIONS_FILENAME} beside it`
					: `Namzu reads ${INSTRUCTIONS_FILENAME}. To use it, add an ${INSTRUCTIONS_FILENAME} beside it with the line @${name}`,
			})
			break
		}
	}
	return found
}
