import { NOT_ARCHIVED_ANSWER } from '../shared/expected-host-answer.js'
import type { ConversationView, ProjectView } from '../shared/protocol.js'

/** The titles a result names before it only counts the rest. */
const NAMED = 3

/** What the question before deleting several archived conversations says, and what comes after. */
export function deleteManyTitle(count: number): string {
	return count === 1 ? 'Delete 1 archived conversation?' : `Delete ${count} archived conversations?`
}

export function deleteManyBody(
	rows: readonly ConversationView[],
	/** How many of the chosen ones stay because they cannot be deleted here. */
	kept: number,
	projects: readonly Pick<ProjectView, 'id' | 'isChat' | 'scratch'>[],
): string {
	// A conversation with no project of its own keeps its files in a folder Namzu made for it.
	const own = (row: ConversationView) => {
		const owner = projects.find((item) => item.id === row.projectId)
		return !owner || Boolean(owner.isChat) || Boolean(owner.scratch)
	}
	return [
		`${rows.length === 1 ? 'It' : 'They'} will be deleted from this computer for good. This cannot be undone.`,
		'Conversations that are not archived stay.',
		rows.some((row) => !own(row))
			? 'Files in your projects are not touched; a separate copy Namzu made for one of these goes only if nothing in it would be lost.'
			: '',
		rows.some(own) ? 'Working files Namzu made for a conversation without a project go too.' : '',
		'Anything written in them and not sent is deleted too.',
		kept === 0 ? '' : `${kept} more cannot be deleted here and ${kept === 1 ? 'stays' : 'stay'}.`,
	]
		.filter(Boolean)
		.join(' ')
}

export function deleteManyResult(
	deleted: number,
	failed: number,
	/** Titles of the ones left because they are not archived any more. */
	restored: readonly string[] = [],
): string {
	const done = deleted === 1 ? 'Deleted 1 conversation' : `Deleted ${deleted} conversations`
	const result = failed ? `${done}, ${failed} could not be deleted.` : `${done}.`
	if (restored.length === 0) return result
	const names = restored.slice(0, NAMED).map((title) => `“${title}”`)
	if (restored.length > NAMED) names.push(`${restored.length - NAMED} more`)
	const last = names.pop() as string
	const list = names.length ? `${names.join(', ')} and ${last}` : last
	return `${result} ${list} ${restored.length === 1 ? 'is' : 'are'} no longer in the archive.`
}

/**
 * Deletes the chosen ones in turn. One that cannot be deleted does not stop the others, and one the
 * host kept because it was restored meanwhile is named apart from a failure.
 */
export async function deleteEach(
	rows: readonly ConversationView[],
	remove: (row: ConversationView) => Promise<void>,
): Promise<{ deleted: number; failed: number; restored: string[] }> {
	let deleted = 0
	let failed = 0
	const restored: string[] = []
	for (const row of rows) {
		try {
			await remove(row)
			deleted += 1
		} catch (error) {
			if (error instanceof Error && error.message === NOT_ARCHIVED_ANSWER) restored.push(row.title)
			else failed += 1
		}
	}
	return { deleted, failed, restored }
}
