/**
 * The lines a person reads when part of what the model is given was left out: an
 * instructions file or a curated memory file over its limit, or a list of stored
 * memories with more entries than it holds. The model is told inside its prompt;
 * without these the person is not told at all.
 */

import { homedir } from 'node:os'
import { isAbsolute, relative, sep } from 'node:path'

import {
	MEMORY_SECTION_MAX_CHARS,
	type MemoryContent,
	curatedMemoryCuts,
	memoryFilePath,
	projectMemoryFilePath,
	userFilePath,
} from '../memory/store.js'
import { MAX_CHARS_PER_FILE } from './project.js'

export interface ContextCutInput {
	readonly cwd: string
	readonly home?: string
	readonly instructionFiles: readonly { readonly path: string; readonly omittedChars: number }[]
	/** The curated memory that was read for the prompt. */
	readonly memory: MemoryContent
	/** Stored memories the index has no line for. */
	readonly omittedMemories: number
}

const count = (n: number): string => n.toLocaleString('en-US')

/** Inside the folder as a relative path, inside the home folder with `~`. */
function shortPath(cwd: string, path: string): string {
	for (const [root, prefix] of [
		[cwd, ''],
		[homedir(), `~${sep}`],
	] as const) {
		const rel = relative(root, path)
		if (rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
			return `${prefix}${rel}`
	}
	return path
}

const cutFile = (name: string, omitted: number, limit: number): string =>
	`${name} is over the ${count(limit)} character limit: its last ${omitted === 1 ? 'character was' : `${count(omitted)} characters were`} left out.`

export function contextCutLines(input: ContextCutInput): readonly string[] {
	const memoryPath = {
		user: () => userFilePath(input.home),
		memory: () => memoryFilePath(input.home),
		project: () => projectMemoryFilePath(input.cwd),
	}
	const lines = input.instructionFiles
		.filter((file) => file.omittedChars > 0)
		.map((file) => cutFile(shortPath(input.cwd, file.path), file.omittedChars, MAX_CHARS_PER_FILE))
	for (const cut of curatedMemoryCuts(input.memory)) {
		lines.push(
			cutFile(
				shortPath(input.cwd, memoryPath[cut.section]()),
				cut.omittedChars,
				MEMORY_SECTION_MAX_CHARS,
			),
		)
	}
	const more = input.omittedMemories
	if (more > 0) {
		lines.push(
			`The list of stored memories is over its limit: ${count(more)} ${more === 1 ? 'memory is' : 'memories are'} not in it.`,
		)
	}
	// A path is the folder's own word: no control character of it reaches the screen.
	return lines.map((line) => line.replace(/\p{Cc}/gu, ''))
}
