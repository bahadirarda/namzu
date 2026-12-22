import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './ui/button.js'
import './quote-selection.css'

interface Offer {
	text: string
	top: number
	left: number
}

/** What the button offers for the selection as it stands: words selected inside one `within`. */
function offerFor(within: string, scope: Element | null): Offer | null {
	const selection = window.getSelection()
	if (!selection || selection.isCollapsed || !selection.rangeCount) return null
	const range = selection.getRangeAt(0)
	const start =
		range.startContainer instanceof Element
			? range.startContainer
			: range.startContainer.parentElement
	const box = start?.closest(within)
	// Another pane's words are not this box's to quote.
	if (!box || !scope?.contains(box)) return null
	// A third click selects to the start of what follows: that end holds no words of it.
	if (!(box.contains(range.endContainer) || range.endOffset === 0)) return null
	const text = selection.toString().trim()
	const rect = range.getBoundingClientRect()
	if (!text || rect.bottom < 0 || rect.top > window.innerHeight) return null
	return {
		text,
		left: Math.min(window.innerWidth - 48, Math.max(48, rect.left + rect.width / 2)),
		top: rect.top > 48 ? rect.top - 36 : rect.bottom + 6,
	}
}

/**
 * A "Quote" button beside a passage the person selected. Pressing it hands the words on to be
 * added to what they are writing; it never sends. Tab reaches it from a selection made with keys.
 */
export function QuoteSelection({
	scope,
	within,
	onQuote,
}: {
	/** The selector of this button's own surface, around where it is drawn. */
	scope: string
	/** The selector of the places whose words can be quoted. */
	within: string
	onQuote: (text: string) => void
}) {
	const [offer, setOffer] = useState<Offer | null>(null)
	const button = useRef<HTMLButtonElement>(null)
	const anchor = useRef<HTMLSpanElement>(null)
	useEffect(() => {
		// While the pointer is down the selection is still being made.
		let pressed = false
		const read = () => {
			if (!pressed) setOffer(offerFor(within, anchor.current?.closest(scope) ?? null))
		}
		const down = (event: PointerEvent) => {
			if (event.target === button.current) return
			pressed = true
			setOffer(null)
		}
		const up = () => {
			pressed = false
			setTimeout(read)
		}
		const key = (event: KeyboardEvent) => {
			if (!button.current) return
			if (event.key === 'Escape') setOffer(null)
			const active = document.activeElement
			const free = !active?.matches('input, textarea, select, button, a[href], [contenteditable]')
			if (event.key === 'Tab' && !event.shiftKey && free) {
				event.preventDefault()
				button.current.focus()
			}
		}
		document.addEventListener('selectionchange', read)
		document.addEventListener('pointerdown', down, true)
		document.addEventListener('pointerup', up, true)
		document.addEventListener('pointercancel', up, true)
		document.addEventListener('keydown', key)
		window.addEventListener('scroll', read, true)
		window.addEventListener('resize', read)
		return () => {
			document.removeEventListener('selectionchange', read)
			document.removeEventListener('pointerdown', down, true)
			document.removeEventListener('pointerup', up, true)
			document.removeEventListener('pointercancel', up, true)
			document.removeEventListener('keydown', key)
			window.removeEventListener('scroll', read, true)
			window.removeEventListener('resize', read)
		}
	}, [within, scope])
	const mark = <span ref={anchor} hidden />
	if (!offer) return mark
	const floating = createPortal(
		<div className="quote-selection" style={{ top: offer.top, left: offer.left }}>
			<Button
				ref={button}
				variant="outline"
				size="sm"
				aria-label="Quote the selected text"
				// The press must not clear the selection it is about.
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => {
					onQuote(offer.text)
					window.getSelection()?.removeAllRanges()
					setOffer(null)
				}}
			>
				Quote
			</Button>
		</div>,
		document.body,
	)
	return (
		<>
			{mark}
			{floating}
		</>
	)
}
