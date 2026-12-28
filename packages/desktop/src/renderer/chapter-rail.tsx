import { Menu } from '@base-ui/react/menu'
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import { type Chapter, chapterKey } from './chapters.js'
import { PencilIcon, TrashIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { replyRow, underRest } from './transcript-jump.js'
import { FLOATING_PADDING } from './ui/floating.js'
import './chapter-rail.css'

/** The key of the entry that leads to the start, which is no pin of the person's. */
const START = 'start'
export const START_TITLE = 'Start of conversation'

/** A chapter this close under the resting line counts as the one being read. */
const reading = 24

/**
 * The slim column of marks at the side of a conversation with pinned chapters: a mark for the start
 * and one for each chapter. Pointing at it, or bringing the keyboard to it, lists their names; a
 * press goes there. It is not there while nothing is pinned.
 */
export function ChapterRail({
	chapters,
	scroller,
	onJump,
	onStart,
	onRename,
	onRemove,
}: {
	/** In the order of the conversation. */
	chapters: readonly Chapter[]
	scroller: { current: HTMLDivElement | null }
	onJump: (chapter: Chapter) => void
	onStart: () => void
	onRename: (key: string, title: string) => void
	onRemove: (key: string) => void
}) {
	const [open, setOpen] = useState(false)
	const [active, setActive] = useState<string>(START)
	const [renaming, setRenaming] = useState<string>()
	const [menu, setMenu] = useState<{ key: string; anchor: Element }>()
	const nav = useRef<HTMLElement>(null)
	// One function for as long as the rail stands: a redraw does not select the name being typed again.
	const selectName = useCallback((input: HTMLInputElement | null) => input?.select(), [])
	const shown = chapters.length > 0

	useEffect(() => {
		const node = scroller.current
		if (!node || !shown) return
		let frame: number | undefined
		const look = () => {
			frame = undefined
			let at = START
			for (const chapter of chapters) {
				const row = replyRow(node, chapter)
				if (row && underRest(node, row) <= reading) at = chapterKey(chapter)
			}
			setActive(at)
		}
		const later = () => {
			frame ??= requestAnimationFrame(look)
		}
		look()
		node.addEventListener('scroll', later, { passive: true })
		return () => {
			node.removeEventListener('scroll', later)
			if (frame !== undefined) cancelAnimationFrame(frame)
		}
	}, [chapters, scroller, shown])

	if (!shown) return null
	const entries = [
		{ key: START, title: START_TITLE, chapter: undefined },
		...chapters.map((chapter) => ({ key: chapterKey(chapter), title: chapter.title, chapter })),
	]
	/** A press by the pointer leaves the keyboard behind, so the list shuts when the pointer goes;
	 * one by key keeps the keyboard where it is. */
	const go = (chapter: Chapter | undefined, event: { detail: number }) => {
		if (chapter) onJump(chapter)
		else onStart()
		if (event.detail > 0 && document.activeElement instanceof HTMLElement)
			document.activeElement.blur()
	}
	const closeUnlessHeld = () => {
		if (!nav.current?.contains(document.activeElement) && renaming === undefined && !menu)
			setOpen(false)
	}
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || !open) return
		event.preventDefault()
		event.stopPropagation()
		setOpen(false)
		nav.current?.focus()
	}
	return (
		<nav
			ref={nav}
			className="chapter-rail"
			aria-label="Chapters"
			data-keeps-edge
			// biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard opens the list from here.
			tabIndex={0}
			data-open={open ? '' : undefined}
			onPointerEnter={() => setOpen(true)}
			onPointerLeave={closeUnlessHeld}
			onFocus={(event) => {
				// Escape brings the keyboard back from a name to the rail itself, which stays closed.
				if (!event.currentTarget.contains(event.relatedTarget)) setOpen(true)
			}}
			onBlur={(event) => {
				if (
					!event.currentTarget.contains(event.relatedTarget) &&
					!event.currentTarget.matches(':hover') &&
					renaming === undefined &&
					!menu
				)
					setOpen(false)
			}}
			onKeyDown={onKeyDown}
		>
			{/* The marks repeat the list for the pointer; the keyboard and a reader use the list. */}
			<div className="chapter-rail-dashes" aria-hidden="true">
				{entries.map((entry) => (
					<button
						key={entry.key}
						type="button"
						tabIndex={-1}
						className="chapter-rail-dash"
						data-current={entry.key === active ? '' : undefined}
						onClick={(event) => go(entry.chapter, event)}
					/>
				))}
			</div>
			<ol className="chapter-rail-list">
				{entries.map((entry) => (
					<li key={entry.key}>
						{renaming === entry.key ? (
							<input
								className="chapter-rail-name"
								aria-label="Chapter name"
								defaultValue={entry.title}
								ref={selectName}
								onKeyDown={(event) => {
									event.stopPropagation()
									if (event.key === 'Enter') {
										onRename(entry.key, event.currentTarget.value)
										setRenaming(undefined)
									} else if (event.key === 'Escape') {
										event.preventDefault()
										setRenaming(undefined)
									}
								}}
								onBlur={(event) => {
									onRename(entry.key, event.currentTarget.value)
									setRenaming(undefined)
									// Pointer and keyboard both gone while the name was typed.
									if (
										!nav.current?.contains(event.relatedTarget) &&
										!nav.current?.matches(':hover')
									)
										setOpen(false)
								}}
							/>
						) : (
							<button
								type="button"
								className="chapter-rail-item"
								aria-current={entry.key === active ? 'location' : undefined}
								title={entry.title}
								onClick={(event) => go(entry.chapter, event)}
								onDoubleClick={() => {
									if (entry.chapter) setRenaming(entry.key)
								}}
								onContextMenu={(event) => {
									if (!entry.chapter) return
									event.preventDefault()
									setMenu({ key: entry.key, anchor: event.currentTarget })
								}}
							>
								<span>{entry.title}</span>
							</button>
						)}
					</li>
				))}
			</ol>
			<Menu.Root
				open={menu !== undefined}
				onOpenChange={(next) => {
					if (!next) setMenu(undefined)
				}}
			>
				<Menu.Portal>
					<Menu.Positioner
						anchor={menu?.anchor}
						collisionPadding={FLOATING_PADDING}
						className="conversation-actions-positioner"
						align="start"
						sideOffset={MENU_OFFSET}
					>
						<Menu.Popup className="conversation-actions-popup" aria-label="Chapter actions">
							<Menu.Item
								className="conversation-actions-item"
								onClick={() => menu && setRenaming(menu.key)}
							>
								<PencilIcon aria-hidden="true" />
								<span className="conversation-actions-label">Rename</span>
							</Menu.Item>
							<Menu.Item
								className="conversation-actions-item"
								onClick={() => menu && onRemove(menu.key)}
							>
								<TrashIcon aria-hidden="true" />
								<span className="conversation-actions-label">Delete</span>
							</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</nav>
	)
}
