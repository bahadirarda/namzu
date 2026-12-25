import { type ReplyUndoRow, replyUndoNote, replyUndoSize } from './reply-undo-model.js'
import './reply-undo.css'

/**
 * Undo and Redo for each reply that changed files, at the top of the Changes pane. Each button opens
 * the same preview and confirmation the reply's old result line did.
 */
export function ReplyUndo({ rows }: { rows: ReplyUndoRow[] }) {
	if (!rows.length) return null
	return (
		<section className="reply-undo" aria-label="Undo or redo a reply’s changes">
			{rows.map((row) => {
				const note = replyUndoNote(row.undo)
				const canUndo =
					Boolean(row.onUndo) && (row.undo.kind === 'enabled' || row.undo.kind === 'partial')
				return (
					<div
						key={row.turn}
						className="reply-undo-row"
						data-reply-undo={row.turn}
						data-undo={row.undo.kind}
					>
						<span className="reply-undo-name" title={row.label}>
							{row.label}
						</span>
						<span className="reply-undo-size">{replyUndoSize(row)}</span>
						{note && (
							<span className="reply-undo-note" data-state={row.undo.kind}>
								{note}
							</span>
						)}
						<span className="reply-undo-actions">
							{row.onRedo && (
								<button
									type="button"
									className="reply-undo-action"
									data-reply-action="redo"
									title="Put this reply’s changes back"
									onClick={row.onRedo}
								>
									Redo
								</button>
							)}
							{canUndo && (
								<button
									type="button"
									className="reply-undo-action"
									data-reply-action="undo"
									title="Put the files this reply edited back"
									onClick={row.onUndo}
								>
									Undo these changes
								</button>
							)}
						</span>
					</div>
				)
			})}
		</section>
	)
}
