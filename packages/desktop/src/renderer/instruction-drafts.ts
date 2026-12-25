import type { ProjectInstructionsOutcome } from '../shared/project-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { registerUnsavedWork } from './unsaved-work.js'

/**
 * The project instructions being written, by project. They are kept outside the card: the panel
 * around it gives way to another tab or to a thread, and the words stay until they are saved or
 * discarded. A quit or a closing window asks about them whether or not the card is on screen.
 */
export interface InstructionDraft {
	readonly text: string
	/** The file as it was when the writing began: a save replaces that version only. */
	readonly base: string
	readonly revision: string
	readonly saving: boolean
}

const drafts = new Map<string, InstructionDraft>()
const held = new Map<string, () => void>()
const listeners = new Set<() => void>()

export function instructionDraft(projectId: string): InstructionDraft | undefined {
	return drafts.get(projectId)
}

export function subscribeInstructionDrafts(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

function put(api: DesktopApi, projectId: string, draft: InstructionDraft | undefined): void {
	if (draft) drafts.set(projectId, draft)
	else drafts.delete(projectId)
	const unsaved = draft !== undefined && draft.text !== draft.base
	const release = held.get(projectId)
	if (unsaved && !release)
		held.set(
			projectId,
			registerUnsavedWork('Unsaved project instructions', async () => {
				if ((await saveInstructionDraft(api, projectId)) === 'changed')
					throw new Error('The instructions file changed on disk.')
			}),
		)
	else if (!unsaved && release) {
		release()
		held.delete(projectId)
	}
	for (const listener of listeners) listener()
}

/** Starts writing from the file as it was read. */
export function beginInstructionDraft(
	api: DesktopApi,
	projectId: string,
	file: { text: string; revision: string },
): void {
	const { text, revision } = file
	put(api, projectId, { text, base: text, revision, saving: false })
}

export function writeInstructionDraft(api: DesktopApi, projectId: string, text: string): void {
	const draft = drafts.get(projectId)
	if (draft) put(api, projectId, { ...draft, text })
}

export function discardInstructionDraft(api: DesktopApi, projectId: string): void {
	put(api, projectId, undefined)
}

/**
 * Saves the text over the given version of the file, by default the one it was written from. The
 * text is let go only when the file holds it; `changed` and a failure both leave it here.
 */
export async function saveInstructionDraft(
	api: DesktopApi,
	projectId: string,
	over?: string,
): Promise<ProjectInstructionsOutcome | undefined> {
	const draft = drafts.get(projectId)
	if (!draft || draft.saving) return undefined
	if (!api.saveProjectInstructions) throw new Error('These instructions can’t be saved here.')
	put(api, projectId, { ...draft, saving: true })
	let outcome: ProjectInstructionsOutcome | undefined
	try {
		outcome = await api.saveProjectInstructions(projectId, draft.text, over ?? draft.revision)
	} finally {
		put(api, projectId, outcome === 'saved' ? undefined : { ...draft, saving: false })
	}
	return outcome
}
