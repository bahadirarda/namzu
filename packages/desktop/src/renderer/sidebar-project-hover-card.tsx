import { type ReactNode, useEffect, useRef, useState } from 'react'
import { FolderIcon, PinIcon } from './icons.js'
import type { ProjectCardModel } from './project-row-model.js'
import { expectHandBack, wasHandedBack } from './row-focus.js'
import { HOVER_CARD_DELAY_MS } from './sidebar-hover-card.js'
import { Button } from './ui/button.js'
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from './ui/preview-card.js'
import './sidebar-project-hover-card.css'

/** How long the card stays once the pointer has left, so it can be crossed to reach its buttons. */
const CLOSE_DELAY_MS = 200

export function ProjectHoverCardView({
	model,
	onPin,
	onEdit,
}: {
	model: ProjectCardModel
	onPin?: () => void
	onEdit?: () => void
}) {
	return (
		<div className="project-hover-card" data-slot="project-hover-card">
			<div className="project-hover-card-head">
				<FolderIcon className="project-hover-card-folder" aria-hidden="true" />
				<span className="project-hover-card-name">{model.name}</span>
				{onPin && (
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="project-hover-card-pin"
						aria-label={model.pinned ? 'Unpin' : 'Pin'}
						aria-pressed={model.pinned}
						data-pinned={model.pinned || undefined}
						onClick={onPin}
					>
						<PinIcon aria-hidden="true" />
					</Button>
				)}
			</div>
			<div className="project-hover-card-chats">{model.chats}</div>
			{model.attention && <div className="project-hover-card-attention">{model.attention}</div>}
			{model.path && <div className="project-hover-card-path">{model.path}</div>}
			{onEdit && (
				<Button variant="outline" size="xs" className="project-hover-card-edit" onClick={onEdit}>
					Edit project
				</Button>
			)}
		</div>
	)
}

/**
 * A right-click on the card is one on what lies under it in the sidebar, which the person aimed at:
 * the card came up over it while the pointer rested on the row above.
 */
function rightClickUnder({ clientX, clientY }: { clientX: number; clientY: number }): void {
	document
		.elementsFromPoint(clientX, clientY)
		.find((element) => element.closest('[data-app-sidebar]'))
		?.dispatchEvent(
			new window.MouseEvent('contextmenu', {
				bubbles: true,
				cancelable: true,
				button: 2,
				clientX,
				clientY,
			}),
		)
}

/**
 * The project row's name button with its hover card. The card opens after the pointer rests on
 * the row or the keyboard focuses it, stays open while the pointer is on it, and never opens
 * beside an open menu. It is a card with buttons, so unlike a conversation's it takes the pointer.
 * Its open state is kept here, not by the card primitive: a focus handed back by a closing dialog
 * left the primitive believing it was open with nothing on screen.
 */
export function ProjectRowWithCard({
	model,
	menuOpen,
	onPin,
	onEdit,
	children,
	...button
}: {
	model: ProjectCardModel
	menuOpen: boolean
	onPin?: () => void
	onEdit?: () => void
	children: ReactNode
} & Omit<React.ComponentProps<'button'>, 'children'>) {
	const [open, setOpen] = useState(false)
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
	const clear = () => {
		if (timer.current === undefined) return
		clearTimeout(timer.current)
		timer.current = undefined
	}
	const later = (next: boolean, ms: number) => {
		clear()
		timer.current = setTimeout(() => {
			timer.current = undefined
			setOpen(next)
		}, ms)
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: clear only reads a ref
	useEffect(() => clear, [])
	// A menu taking over closes the card for good: it does not come back behind what the menu opens.
	// biome-ignore lint/correctness/useExhaustiveDependencies: clear only reads a ref
	useEffect(() => {
		if (!menuOpen) return
		clear()
		setOpen(false)
	}, [menuOpen])
	const shown = open && !menuOpen
	return (
		<PreviewCard open={shown} onOpenChange={() => {}}>
			<PreviewCardTrigger
				render={
					<button
						type="button"
						{...button}
						onPointerEnter={(event) => {
							if (event.pointerType !== 'touch') later(true, HOVER_CARD_DELAY_MS)
						}}
						onPointerLeave={() => later(false, CLOSE_DELAY_MS)}
						onPointerDown={() => {
							clear()
							setOpen(false)
						}}
						onFocus={(event) => {
							if (wasHandedBack(event.currentTarget)) return
							if (event.currentTarget.matches(':focus-visible')) {
								clear()
								setOpen(true)
							}
						}}
						onBlur={(event) => {
							// Another window was taken up: the row is handed the keyboard again on return.
							if (!document.hasFocus()) expectHandBack(event.currentTarget)
							later(false, CLOSE_DELAY_MS)
						}}
						onKeyDown={(event) => {
							if (event.key === 'Escape' && open) {
								event.stopPropagation()
								clear()
								setOpen(false)
							}
						}}
					/>
				}
			>
				{children}
			</PreviewCardTrigger>
			<PreviewCardPopup
				side="bottom"
				align="start"
				sideOffset={4}
				onPointerEnter={clear}
				onPointerLeave={() => later(false, CLOSE_DELAY_MS)}
				// The card lies over the rows below. A right-click on it is not one on the row it belongs
				// to: it takes the card away and reaches the row under it.
				onContextMenu={(event) => {
					event.preventDefault()
					event.stopPropagation()
					clear()
					setOpen(false)
					rightClickUnder(event)
				}}
			>
				<ProjectHoverCardView
					model={model}
					onPin={onPin}
					onEdit={
						onEdit
							? () => {
									clear()
									setOpen(false)
									onEdit()
								}
							: undefined
					}
				/>
			</PreviewCardPopup>
		</PreviewCard>
	)
}
