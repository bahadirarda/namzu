import { useId, useLayoutEffect, useRef, useState } from 'react'
import './person-text.css'

/** A message of the person taller than this, in px, is folded until they ask for the rest. */
export const PERSON_TEXT_FOLD_AT = 300

/** A text of two or three lines is balanced, so its last line is not a lone word under a full one. */
export function balancesLines(height: number, lineHeight: number): boolean {
	const lines = Math.round(height / lineHeight)
	return lines === 2 || lines === 3
}

/**
 * The person's own words as they typed them. A long message, such as a pasted brief, is folded to a
 * fixed height with "Show more" under it, so it does not push the reply screens away. All of the
 * text stays in the page, for copying and for a screen reader.
 */
export function PersonText({ text }: { text: string }) {
	const body = useRef<HTMLDivElement>(null)
	const id = useId()
	const [long, setLong] = useState(false)
	const [open, setOpen] = useState(false)
	const [balanced, setBalanced] = useState(false)
	// Measured before the first paint, and again when the column's width moves the line breaks.
	useLayoutEffect(() => {
		const element = body.current
		if (!element || !text) return
		const measure = () => {
			const height = element.scrollHeight
			setLong(height > PERSON_TEXT_FOLD_AT)
			setBalanced(balancesLines(height, Number.parseFloat(getComputedStyle(element).lineHeight)))
		}
		measure()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(measure)
		observer.observe(element)
		return () => observer.disconnect()
	}, [text])
	return (
		<>
			<div
				ref={body}
				id={id}
				className="message-text person-text whitespace-pre-wrap type-reading [overflow-wrap:anywhere]"
				data-folded={long && !open ? '' : undefined}
				data-balanced={balanced ? '' : undefined}
			>
				{text}
			</div>
			{long && (
				<button
					type="button"
					className="person-text-more"
					aria-expanded={open}
					aria-controls={id}
					onClick={() => setOpen(!open)}
				>
					{open ? 'Show less' : 'Show more'}
				</button>
			)}
		</>
	)
}
