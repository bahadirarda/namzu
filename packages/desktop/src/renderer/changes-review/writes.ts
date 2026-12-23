import {
	type ChangeRequestView,
	type ChangeUndoView,
	readChangeUndo,
} from '../../shared/change-protocol.js'
import type { ReviewStatus } from './model.js'

/** A revert the person has asked for and not yet confirmed. */
export interface RevertChoice {
	request: ChangeRequestView
	path: string
	status: ReviewStatus
	block: boolean
}

/** What the revert will do, said before it does it. */
export function revertWords({ path, status, block }: RevertChoice) {
	if (block)
		return {
			title: 'Revert this block?',
			description: `The lines of this block in ${path} go back to how they were last staged or committed. You can undo this here.`,
			actionLabel: 'Revert',
			pendingLabel: 'Reverting…',
		}
	if (status === 'untracked' || status === 'added')
		return {
			title: `Move “${path}” to the trash?`,
			description:
				'It is a new file that Git does not track yet. You can bring it back from the trash.',
			actionLabel: 'Move to trash',
			pendingLabel: 'Moving…',
		}
	if (status === 'deleted')
		return {
			title: `Bring back “${path}”?`,
			description: 'The deleted file is written again. You can undo this here.',
			actionLabel: 'Bring back',
			pendingLabel: 'Restoring…',
			tone: 'default' as const,
		}
	return {
		title: `Revert “${path}”?`,
		description:
			'The changes that are not staged are thrown away, back to how the file was last staged or committed. You can undo this here.',
		actionLabel: 'Revert',
		pendingLabel: 'Reverting…',
	}
}

/** The most reverts of one project that can still be taken back from Changes. */
const MAX_UNDOS = 20

export function readUndos(raw: string | null): ChangeUndoView[] {
	try {
		const value: unknown = raw ? JSON.parse(raw) : []
		return Array.isArray(value) ? value.flatMap((item) => readChangeUndo(item) ?? []) : []
	} catch {
		return []
	}
}

/** `undos` without that one record: another file reverted to the same contents keeps its own. */
export function withoutUndo(
	undos: readonly ChangeUndoView[],
	undo: ChangeUndoView,
): ChangeUndoView[] {
	const key = (item: ChangeUndoView) =>
		JSON.stringify([item.path, item.blob, item.kind, item.expect])
	const at = undos.map(key).lastIndexOf(key(undo))
	return undos.filter((_, index) => index !== at)
}

export function writeUndos(undos: readonly ChangeUndoView[]): string | null {
	return undos.length === 0 ? null : JSON.stringify(undos.slice(-MAX_UNDOS))
}
