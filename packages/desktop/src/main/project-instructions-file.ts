import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
	PROJECT_INSTRUCTIONS_LIMIT,
	type ProjectInstructionsOutcome,
	type ProjectInstructionsView,
} from '../shared/project-settings-protocol.js'
import { PROJECT_INSTRUCTIONS_FILE } from './project-instructions.js'

const MAX_READ_BYTES = 1024 * 1024

const revisionOf = (text: string | undefined): string =>
	text === undefined ? 'missing' : createHash('sha256').update(text).digest('hex').slice(0, 24)

/**
 * The project's AGENTS.md as the Memory section edits it. One writer: this module. A file that
 * is a link or a folder is never read or replaced; the view says it is locked.
 */
export async function readProjectInstructions(folder: string): Promise<ProjectInstructionsView> {
	const file = join(folder, PROJECT_INSTRUCTIONS_FILE)
	const info = await lstat(file).catch(() => undefined)
	if (!info)
		return { text: '', limit: PROJECT_INSTRUCTIONS_LIMIT, locked: false, revision: 'missing' }
	if (!info.isFile() || info.size > MAX_READ_BYTES)
		return { text: '', limit: PROJECT_INSTRUCTIONS_LIMIT, locked: true, revision: 'locked' }
	const text = await readFile(file, 'utf8')
	return { text, limit: PROJECT_INSTRUCTIONS_LIMIT, locked: false, revision: revisionOf(text) }
}

/**
 * Replaces the file's text when it is still the version the person read. Over the limit is an
 * error, not a cut: the editor keeps the whole text and does not offer to save it. An empty text
 * leaves an empty file (the file is never deleted from here).
 */
export function saveProjectInstructions(
	folder: string,
	text: string,
	revision: string,
): Promise<ProjectInstructionsOutcome> {
	// One file at a time: two windows saving from the same revision would otherwise both read it
	// before either wrote, and the first text would be gone without a word.
	let key = join(folder, PROJECT_INSTRUCTIONS_FILE)
	try {
		key = join(realpathSync.native(folder), PROJECT_INSTRUCTIONS_FILE)
	} catch {
		// A folder that is gone fails in the save itself.
	}
	const save = (saving.get(key) ?? Promise.resolve())
		.catch(() => undefined)
		.then(() => replace(folder, text, revision))
	saving.set(key, save)
	const done = () => {
		if (saving.get(key) === save) saving.delete(key)
	}
	void save.then(done, done)
	return save
}
const saving = new Map<string, Promise<ProjectInstructionsOutcome>>()
async function replace(
	folder: string,
	text: string,
	revision: string,
): Promise<ProjectInstructionsOutcome> {
	if (text.length > PROJECT_INSTRUCTIONS_LIMIT)
		throw new Error(`The instructions are longer than ${PROJECT_INSTRUCTIONS_LIMIT} characters.`)
	const current = await readProjectInstructions(folder)
	if (current.locked)
		throw new Error(`${PROJECT_INSTRUCTIONS_FILE} in this folder is not a plain file.`)
	if (current.revision !== revision) return 'changed'
	const file = join(folder, PROJECT_INSTRUCTIONS_FILE)
	const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
	const body = text.length === 0 || text.endsWith('\n') ? text : `${text}\n`
	await writeFile(temporary, body, { encoding: 'utf8', mode: 0o644, flag: 'wx' })
	await rename(temporary, file)
	return 'saved'
}
