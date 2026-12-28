import { BotIcon, Folder, MessageSquare, PuzzleIcon, SquareSlashIcon } from 'lucide-react'
import { ComposerListMenu, type ListMenuPlace } from './composer-list-menu.js'
import { type MentionList, type MentionRow, nameSegments } from './composer-mention-list.js'
import { FileTypeIcon } from './file-panel/file-icons.js'

export const MENTION_MENU_ID = 'composer-mention-menu'

const KIND_ICONS = {
	agent: BotIcon,
	plugin: PuzzleIcon,
	skill: SquareSlashIcon,
	conversation: MessageSquare,
} as const

function RowIcon({ row }: { row: MentionRow }) {
	if (row.kind) {
		const Icon = KIND_ICONS[row.kind]
		return <Icon aria-hidden="true" className="composer-list-icon" />
	}
	return row.folder ? (
		<Folder aria-hidden="true" className="composer-list-icon" />
	) : (
		<FileTypeIcon path={row.path} className="composer-list-icon" />
	)
}

/**
 * The "@" menu: files and folders of the project, the matched letters of each name drawn strong, its
 * folder after it in grey; agents, plugins, skills and earlier conversations carry their own icon.
 */
export function ComposerMentionMenu({
	place,
	list,
	highlight,
	onHighlight,
	onPick,
}: {
	place: ListMenuPlace
	list: Exclude<MentionList, { kind: 'closed' }>
	highlight: number
	onHighlight: (index: number) => void
	onPick: (row: MentionRow) => void
}) {
	const rows = list.kind === 'rows' ? list.rows : []
	return (
		<ComposerListMenu
			id={MENTION_MENU_ID}
			label={rows.some((row) => row.kind) ? 'Mentions' : 'Files and folders'}
			place={place}
			className="composer-mention-frame"
			items={rows}
			highlight={highlight}
			onHighlight={onHighlight}
			onPick={onPick}
			rowKey={(row) => row.path}
			header={
				list.kind === 'loading' ? <p className="composer-list-note">Loading files…</p> : undefined
			}
			footer={
				list.kind === 'rows' && list.note ? (
					<p className="composer-list-note">{list.note}</p>
				) : undefined
			}
			renderRow={(row) => (
				<>
					<RowIcon row={row} />
					<span className="composer-list-file" title={row.kind ? row.name : row.path}>
						{nameSegments(row).map((segment, index) => (
							<span
								// biome-ignore lint/suspicious/noArrayIndexKey: the runs of one path never reorder
								key={index}
								data-match={segment.match || undefined}
							>
								{segment.text}
							</span>
						))}
					</span>
					{row.directory && (
						<span className="composer-list-folder">
							{/* The box cuts at the start; the path inside it still reads left to right. */}
							<bdi dir="ltr">{row.directory}</bdi>
						</span>
					)}
					{row.detail && (
						<span className="composer-list-folder" data-detail>
							{row.detail}
						</span>
					)}
				</>
			)}
		/>
	)
}
