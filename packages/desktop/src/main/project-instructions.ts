import { appendFile, lstat, open } from 'node:fs/promises'
import { join } from 'node:path'

/** The file the engine reads a folder's instructions from. */
export const PROJECT_INSTRUCTIONS_FILE = 'AGENTS.md'
/** The longest text the new-project form accepts for the instructions. */
export const PROJECT_INSTRUCTIONS_LIMIT = 2000

/**
 * Saves what the person wrote under "What do you want to work on?" as the folder's instructions.
 * An empty text writes nothing. A file that already exists is never replaced: the text is added
 * after what it holds, under a blank line. A link in the file's place is refused, so the text
 * never lands somewhere else. Returns true when something was written.
 */
export async function writeProjectInstructions(folder: string, text: string): Promise<boolean> {
	const body = text.trim()
	if (!body) return false
	if (body.length > PROJECT_INSTRUCTIONS_LIMIT) throw new Error('The instructions are too long.')
	const file = join(folder, PROJECT_INSTRUCTIONS_FILE)
	const existing = await lstat(file).catch(() => undefined)
	if (!existing) {
		// `wx`: a file made between the check and the write is kept, not replaced.
		try {
			const handle = await open(file, 'wx', 0o644)
			try {
				await handle.writeFile(`${body}\n`, 'utf8')
			} finally {
				await handle.close()
			}
			return true
		} catch (failure) {
			if ((failure as NodeJS.ErrnoException).code !== 'EEXIST') throw failure
		}
	} else if (!existing.isFile()) {
		throw new Error(`${PROJECT_INSTRUCTIONS_FILE} in this folder is not a plain file.`)
	}
	const current = await open(file, 'r').then(async (handle) => {
		try {
			return await handle.readFile('utf8')
		} finally {
			await handle.close()
		}
	})
	const gap = current.length === 0 ? '' : current.endsWith('\n') ? '\n' : '\n\n'
	await appendFile(file, `${gap}${body}\n`, 'utf8')
	return true
}
