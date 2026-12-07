import { Menu } from '@base-ui/react/menu'
import { type KeyboardEvent, useRef, useState } from 'react'
import { formatSize } from '../shared/format-size.js'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentSessionContext } from './attachment-picture.js'
import type { ConversationSource } from './conversation-actions.js'
import { AttachmentTypeIcon } from './file-panel/file-icons.js'
import { CopyIcon, EyeIcon, FileTextIcon, MoreHorizontalIcon } from './icons.js'
import { ImageLightbox } from './image-lightbox.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'

/** The pictures among the sources, newest first, that the viewer pages through as one set. */
export function pictureSet(sources: readonly ConversationSource[]): AttachmentView[] {
	return sources
		.filter(
			({ attachment }) => attachment.kind === 'image' && (attachment.preview || attachment.source),
		)
		.map(({ attachment }) => attachment)
}

/**
 * The chip in the transcript that carries one source. A name repeated across messages is told
 * apart by order: sources run newest first, the page runs oldest first.
 */
export function transcriptChipFor(
	chips: readonly Element[],
	sources: readonly ConversationSource[],
	key: string,
): Element | undefined {
	const target = sources.find((source) => source.key === key)
	if (!target) return undefined
	const sameId = sources.filter((source) => source.attachment.id === target.attachment.id)
	const rank = sameId.findIndex((source) => source.key === key)
	return chips[chips.length - 1 - rank]
}

/** The key that opens the row's menu from the keyboard: the menu key or Shift+F10. */
export function opensMenu(event: Pick<KeyboardEvent, 'key' | 'shiftKey'>): boolean {
	return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')
}

function sourceLine(attachment: AttachmentView): string {
	const kind =
		attachment.kind === 'image'
			? 'Picture'
			: attachment.mediaType === 'text/plain'
				? 'Text file'
				: 'File'
	return `${kind} · ${formatSize(attachment.size)}`
}

function SourceRow({
	source,
	pictures,
	onOpenPicture,
	onShowInConversation,
	onCopyName,
}: {
	source: ConversationSource
	pictures: readonly AttachmentView[]
	onOpenPicture: (id: string, opener: HTMLElement) => void
	onShowInConversation?: ((key: string) => void) | undefined
	onCopyName?: ((name: string) => void) | undefined
}) {
	const { attachment, key } = source
	const [menuOpen, setMenuOpen] = useState(false)
	const main = useRef<HTMLButtonElement>(null)
	const isPicture = attachment.kind === 'image'
	const inSet = isPicture && pictures.some((item) => item.id === attachment.id)
	// A picture the engine no longer holds, and that nothing here can show, is muted with the reason.
	const gone = isPicture && !inSet
	const open = () => {
		if (gone) return
		if (isPicture && main.current) onOpenPicture(attachment.id, main.current)
		else onShowInConversation?.(key)
	}
	const hint = gone
		? 'No copy of this picture was kept'
		: isPicture
			? 'Open the picture'
			: onShowInConversation
				? 'Show it in the conversation'
				: sourceLine(attachment)
	const hasMenu = (isPicture && inSet) || onShowInConversation || onCopyName
	return (
		<li
			className="session-source"
			data-state={gone ? 'gone' : undefined}
			data-testid="session-source"
			onContextMenu={(event) => {
				if (!hasMenu) return
				event.preventDefault()
				setMenuOpen(true)
			}}
		>
			<button
				ref={main}
				type="button"
				className="session-row session-row-button session-source-open"
				title={`${attachment.name}\n${hint}`}
				aria-disabled={gone || undefined}
				aria-label={gone ? `${attachment.name}: ${hint}` : undefined}
				onClick={open}
				onKeyDown={(event) => {
					if (!hasMenu || !opensMenu(event)) return
					event.preventDefault()
					setMenuOpen(true)
				}}
			>
				<AttachmentTypeIcon name={attachment.name} kind={attachment.kind} />
				<span className="session-label">{attachment.name}</span>
				{gone && <span className="session-value">Not kept</span>}
			</button>
			{hasMenu && (
				<Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
					<Menu.Trigger
						render={<Button variant="ghost-muted" size="icon-xs" className="session-source-more" />}
						aria-label={`Actions for ${attachment.name}`}
						title={'More\nActions for this file'}
					>
						<MoreHorizontalIcon aria-hidden="true" />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner
							collisionPadding={FLOATING_PADDING}
							className="conversation-actions-positioner"
							align="end"
							sideOffset={MENU_OFFSET}
						>
							<Menu.Popup
								className="conversation-actions-popup"
								aria-label={`Actions for ${attachment.name}`}
							>
								{isPicture && inSet && (
									<Menu.Item
										className="conversation-actions-item"
										onClick={() => main.current && onOpenPicture(attachment.id, main.current)}
									>
										<EyeIcon aria-hidden="true" />
										<span className="conversation-actions-label">Open picture</span>
									</Menu.Item>
								)}
								{onShowInConversation && (
									<Menu.Item
										className="conversation-actions-item"
										onClick={() => onShowInConversation(key)}
									>
										<FileTextIcon aria-hidden="true" />
										<span className="conversation-actions-label">Show in conversation</span>
									</Menu.Item>
								)}
								{onCopyName && (
									<Menu.Item
										className="conversation-actions-item"
										onClick={() => onCopyName(attachment.name)}
									>
										<CopyIcon aria-hidden="true" />
										<span className="conversation-actions-label">Copy file name</span>
									</Menu.Item>
								)}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</li>
	)
}

/** The Sources rows: each opens its file, and has a menu for the rest. */
export function SourceRows({
	shown,
	all,
	sessionId,
	onShowInConversation,
	onCopyName,
}: {
	shown: readonly ConversationSource[]
	all: readonly ConversationSource[]
	sessionId?: string | undefined
	onShowInConversation?: ((key: string) => void) | undefined
	onCopyName?: ((name: string) => void) | undefined
}) {
	const [lightbox, setLightbox] = useState<{ id: string; opener: HTMLElement } | null>(null)
	const pictures = pictureSet(all)
	return (
		<AttachmentSessionContext.Provider value={sessionId}>
			<ul className="session-list">
				{shown.map((source) => (
					<SourceRow
						key={source.key}
						source={source}
						pictures={pictures}
						onOpenPicture={(id, opener) => setLightbox({ id, opener })}
						onShowInConversation={onShowInConversation}
						onCopyName={onCopyName}
					/>
				))}
			</ul>
			{lightbox && (
				<ImageLightbox
					pictures={pictures}
					startId={lightbox.id}
					opener={lightbox.opener}
					onClose={() => setLightbox(null)}
				/>
			)}
		</AttachmentSessionContext.Provider>
	)
}
