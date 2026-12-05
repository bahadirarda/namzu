import type { ThreadState } from '../shared/projection.js'
import { formatLineCount } from './changes-totals.js'
import { turnChanges, turnUndo } from './turn-changes.js'
import { type UndoCardView, partialLabel } from './undo-model.js'

/** One reply's group in the Changes pane: what it changed and what Undo and Redo can do now. */
export interface ReplyUndoRow {
	turn: number
	/** "Reply 2": the reply's place among the replies that changed files. */
	label: string
	files: number
	added?: number
	removed?: number
	undo: UndoCardView
	onUndo?: () => void
	onRedo?: () => void
}

/**
 * The replies that changed files and have an undo state, oldest first. A reply still streaming, one
 * restored without work and an older CLI have none, so they have no group.
 */
export function replyUndoRows(
	thread: Pick<ThreadState, 'timeline' | 'tools' | 'turns' | 'undo' | 'running'>,
	onUndoTurn: ((turnId: string) => void) | undefined,
	kept?: Record<string, number>,
	onRedoTurn?: (turnId: string) => void,
): ReplyUndoRow[] {
	const changes = turnChanges(thread)
	const turns = new Set<number>(changes.keys())
	for (const [turn, entry] of Object.entries(thread.turns)) {
		const row = entry.turnId ? thread.undo?.[entry.turnId] : undefined
		if (row && row.files > 0) turns.add(Number(turn))
	}
	const rows: ReplyUndoRow[] = []
	for (const turn of [...turns].sort((a, b) => a - b)) {
		const state = turnUndo(thread, turn, onUndoTurn, kept, onRedoTurn)
		if (!state.undo) continue
		const made = changes.get(turn)
		const turnId = thread.turns[turn]?.turnId
		const files = made?.files.length ?? (turnId ? thread.undo?.[turnId]?.files : undefined) ?? 0
		rows.push({
			turn,
			label: `Reply ${rows.length + 1}`,
			files,
			...(made ? { added: made.added, removed: made.removed } : {}),
			undo: state.undo,
			...(state.onUndo ? { onUndo: state.onUndo } : {}),
			...(state.onRedo ? { onRedo: state.onRedo } : {}),
		})
	}
	return rows
}

/** The words beside a group's buttons. */
export function replyUndoNote(view: UndoCardView): string | undefined {
	if (view.kind === 'undone') return 'Undone'
	if (view.kind === 'partial') return partialLabel(view.kept)
	if (view.kind === 'disabled') return view.reason
	return undefined
}

export function replyUndoSize(row: ReplyUndoRow): string {
	const count = `${row.files} ${row.files === 1 ? 'file' : 'files'}`
	return row.added !== undefined && row.removed !== undefined
		? `${count} +${formatLineCount(row.added)} −${formatLineCount(row.removed)}`
		: count
}
