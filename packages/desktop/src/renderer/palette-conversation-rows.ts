import { type ConversationGlyph, conversationThreadGlyph } from '../shared/conversation-status.js'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView } from '../shared/protocol.js'

export interface PaletteConversationRow {
	view: ConversationView
	group: string
	/** Listed before anything is typed. */
	atRest: boolean
	/** The row's status, as the sidebar marks it. */
	glyph: ConversationGlyph
}

/**
 * The conversations of the search box, in the order it opens with: what waits for the person, then
 * what is running, then the pinned and the newest. `rows` arrive newest first.
 */
export function paletteConversationRows(
	rows: readonly ConversationView[],
	threads: Readonly<Record<string, ThreadState>>,
	unread: ReadonlySet<string>,
	recent: number,
): PaletteConversationRow[] {
	const marked = rows.map((view) => ({
		view,
		glyph: conversationThreadGlyph(threads[view.id], unread.has(view.id)),
	}))
	const waits = ({ glyph }: (typeof marked)[number]) =>
		glyph.kind === 'question' || glyph.kind === 'permission'
	const runs = ({ glyph }: (typeof marked)[number]) => glyph.kind === 'running'
	const rest = marked.filter((row) => !waits(row) && !runs(row))
	return [
		...marked.filter(waits).map((row) => ({ ...row, group: 'Needs you', atRest: true })),
		...marked.filter(runs).map((row) => ({ ...row, group: 'Running', atRest: true })),
		...rest
			.filter((row) => row.view.pinned)
			.map((row, index) => ({ ...row, group: 'Pinned', atRest: index < recent })),
		...rest
			.filter((row) => !row.view.pinned)
			.map((row, index) => ({
				...row,
				group: index < recent ? 'Recent' : 'Conversations',
				atRest: index < recent,
			})),
	]
}
