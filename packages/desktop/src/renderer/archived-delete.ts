import type { ConversationView, ProjectView } from '../shared/protocol.js'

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

export function deleteManyResult(deleted: number, failed: number): string {
	const done = deleted === 1 ? 'Deleted 1 conversation' : `Deleted ${deleted} conversations`
	return failed ? `${done}, ${failed} could not be deleted.` : `${done}.`
}
