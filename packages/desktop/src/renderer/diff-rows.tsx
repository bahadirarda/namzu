import type { ApprovalPreview } from './approval-preview.js'

/** Rows of a change, a file or a command, numbered and tinted, on the card and in an opened step. */
export function PreviewRows({
	preview,
	wrap,
	command,
	numbered,
}: {
	preview: Pick<ApprovalPreview, 'rows'> & Partial<Pick<ApprovalPreview, 'total'>>
	wrap: boolean
	command?: boolean
	numbered: boolean
}) {
	return (
		<div className="approval-rows" data-wrap={wrap || undefined}>
			{preview.rows.map((row, index) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: the rows are a fixed prefix of one change
					key={index}
					className="approval-row"
					data-kind={row.kind}
				>
					{numbered && <span className="approval-row-line">{row.line}</span>}
					<span className="approval-row-sign" aria-hidden="true">
						{command
							? index === 0
								? '$'
								: ''
							: row.kind === 'add'
								? '+'
								: row.kind === 'remove'
									? '−'
									: ''}
					</span>
					<span className="approval-row-text">
						{row.kind === 'add' && <span className="sr-only">Added: </span>}
						{row.kind === 'remove' && <span className="sr-only">Removed: </span>}
						{row.text === '' ? ' ' : row.text}
					</span>
				</div>
			))}
		</div>
	)
}
