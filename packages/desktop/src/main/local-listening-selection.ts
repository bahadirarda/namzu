import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { LISTENING_MODELS } from './local-listening-assets.js'

const FILE = 'selection.json'

/** A profile remembers a catalog id and language, never a path or download URL. */
interface ListeningSelection {
	modelId: string
	language: string
}

/** Tags a computer may report under another code than the one the model is told. */
const MODEL_CODES: Readonly<Record<string, string>> = { nb: 'no', fil: 'tl', jv: 'jw' }

/** The computer's first language where the model has it, else detection by the model itself. */
export function computerListeningLanguage(
	tags: readonly string[],
	languages: readonly string[],
): string {
	const primary = tags[0]?.split(/[-_]/u)[0]?.toLowerCase() ?? ''
	const code = MODEL_CODES[primary] ?? primary
	return languages.includes(code) ? code : 'auto'
}

/** The saved choice; nothing where none was saved or it cannot be read. */
export async function readListeningSelection(
	root: string,
): Promise<ListeningSelection | undefined> {
	try {
		const value = JSON.parse(await readFile(join(root, FILE), 'utf8'))
		const model = LISTENING_MODELS.find((candidate) => candidate.id === value?.modelId)
		if (model?.languages.includes(value.language))
			return { modelId: model.id, language: value.language }
	} catch {
		// A profile from before model selection, or an unreadable preference.
	}
	return undefined
}

export async function saveListeningSelection(
	root: string,
	selection: ListeningSelection,
): Promise<void> {
	const temporary = join(root, `selection-${randomUUID()}.tmp`)
	try {
		await mkdir(root, { recursive: true, mode: 0o700 })
		await writeFile(temporary, JSON.stringify(selection), { flag: 'wx', mode: 0o600 })
		await rename(temporary, join(root, FILE))
	} catch {
		throw new ExpectedHostAnswer(
			'The voice input selection could not be saved. Check available disk space and try again.',
		)
	} finally {
		await rm(temporary, { force: true }).catch(() => undefined)
	}
}
