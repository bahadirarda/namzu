import { Dialog } from '@base-ui/react/dialog'
import { Maximize2, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { CopyButton } from './copy-button.js'
import { type MarkupElement, copyTable } from './copy-rich.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './markdown-table.css'

function CopyTable({ node }: { node: MarkupElement }) {
	return <CopyButton text="table" label="Copy table" writeText={() => copyTable(node)} />
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6'

/** The words of the nearest heading over `element` in its reply, if there is one. */
function headingAbove(element: Element): string | undefined {
	for (
		let node: Element | null = element;
		node && !node.classList.contains('chat-markdown');
		node = node.parentElement
	)
		for (let before = node.previousElementSibling; before; before = before.previousElementSibling) {
			const heading = before.matches(HEADINGS)
				? before
				: [...before.querySelectorAll(HEADINGS)].at(-1)
			const words = heading?.textContent?.trim()
			if (words) return words
		}
}

/**
 * A table of a reply: its cells wrap, and it scrolls sideways where it stands if it still does not
 * fit. It can be copied, and one that does not fit can be opened large.
 */
export function MarkdownTable({
	node,
	children,
	writing = false,
	onlyWhenClipped = false,
}: {
	/** In a reply, a table that fits is not offered to open large. */
	onlyWhenClipped?: boolean
	node?: MarkupElement
	children?: ReactNode
	/** More of it may still be coming. */
	writing?: boolean
}) {
	const [open, setOpen] = useState(false)
	const [title, setTitle] = useState('Table')
	const [overflowing, setOverflowing] = useState(false)
	const scroller = useRef<HTMLElement>(null)
	useEffect(() => {
		const element = scroller.current
		// A table still being written is not measured: it would offer to open large and take it back.
		if (!element || writing || typeof ResizeObserver === 'undefined') return
		const measure = () => setOverflowing(element.scrollWidth > element.clientWidth + 1)
		const observer = new ResizeObserver(measure)
		observer.observe(element)
		// The first answer comes once the table is laid out. Asking for its width here would lay out a
		// turn the browser has set aside, for a table nobody sees yet.
		if (element.firstElementChild) observer.observe(element.firstElementChild)
		return () => observer.disconnect()
	}, [writing])
	return (
		<div className="chat-markdown-table" dir="auto" data-overflowing={overflowing || undefined}>
			<section
				ref={scroller}
				className="table-scroll"
				aria-label="Table"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: A horizontal table region needs keyboard focus for scrolling.
				tabIndex={0}
			>
				<table>{children}</table>
			</section>
			{node && (
				<div className="chat-markdown-table-actions">
					<CopyTable node={node} />
					{(!onlyWhenClipped || overflowing || open) && (
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										size="icon-xs"
										variant="ghost-muted"
										className="size-6"
										aria-label="Expand table"
										aria-haspopup="dialog"
										onClick={(event) => {
											const table = event.currentTarget.closest('.chat-markdown-table')
											setTitle((table && headingAbove(table)) ?? 'Table')
											setOpen(true)
										}}
									/>
								}
							>
								<Maximize2 aria-hidden="true" />
							</TooltipTrigger>
							<TooltipPopup>Expand table</TooltipPopup>
						</Tooltip>
					)}
				</div>
			)}
			{node && open && (
				<Dialog.Root open onOpenChange={setOpen}>
					<Dialog.Portal>
						<Dialog.Backdrop className="dialog-scrim" />
						<Dialog.Viewport className="dialog-viewport">
							<Dialog.Popup className="dialog-popup markdown-table-dialog">
								<div className="markdown-table-dialog-head">
									<Dialog.Title className="dialog-title">{title}</Dialog.Title>
									<CopyTable node={node} />
									<Dialog.Close
										render={
											<Button
												size="icon-xs"
												variant="ghost-muted"
												className="size-6"
												aria-label="Close"
											/>
										}
									>
										<X aria-hidden="true" />
									</Dialog.Close>
								</div>
								{/* A link or a file opened from here leaves the table, so what it opened is seen. */}
								{/* biome-ignore lint/a11y/useKeyWithClickEvents: a key press on a link or button arrives as its click. */}
								<div
									className="chat-markdown markdown-table-dialog-body type-reading"
									onClick={(event) => {
										const link = (event.target as Element).closest('a, .message-file-link')
										if (!link) return
										setOpen(false)
										// A note stands in the reply, not in this window: its number is pressed there.
										if (!link.matches('[data-footnote-ref]')) return
										const number = `a[data-footnote-ref][id="${CSS.escape(link.id)}"]`
										setTimeout(() => scroller.current?.querySelector<HTMLElement>(number)?.click())
									}}
								>
									<div className="table-scroll" dir="auto">
										<table>{children}</table>
									</div>
								</div>
							</Dialog.Popup>
						</Dialog.Viewport>
					</Dialog.Portal>
				</Dialog.Root>
			)}
		</div>
	)
}
