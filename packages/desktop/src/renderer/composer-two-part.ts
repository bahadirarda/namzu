/**
 * The docked box is one row while the words fit beside the controls, and two parts (the words
 * above, the controls under them) once they do not. The first screen's box is always two parts.
 */
import { type RefObject, useLayoutEffect, useState } from 'react'
import { measurer } from './fitted-title.js'

/** The least room for words beside the controls; under it the words take a row of their own. */
export const LEAST_INLINE_TEXT = 112

/** A draft this long is over one line in any box, and is not measured. */
const MEASURED = 500

/** The grid's padding, both sides, and the gap on each side of the words. */
const INSET = 16
const GAPS = 16

/**
 * Whether the words need a row of their own. `room` is the width they would have beside the
 * controls (0 where it cannot be known) and `measure` a text's width in the box's face.
 */
export function needsTwoParts(
	text: string,
	room: number,
	measure: ((text: string) => number) | undefined,
): boolean {
	if (text.includes('\n')) return true
	if (room <= 0) return false
	if (room < LEAST_INLINE_TEXT) return true
	if (text === '' || !measure) return false
	return text.length > MEASURED || measure(text) > room
}

/**
 * Whether the box holds its words on a row of their own because of their length or the width. It
 * always measures the room beside the controls, in either layout, so the two cannot alternate.
 */
export function useWrappedDraft(
	inputRef: RefObject<HTMLTextAreaElement | null>,
	on: boolean,
	text: string,
): boolean {
	const [wrapped, setWrapped] = useState(false)
	useLayoutEffect(() => {
		const box = inputRef.current
		const surface = box?.closest<HTMLElement>('[data-chat-composer-main-surface]')
		if (!on || !box || !surface) return
		const plus = surface.querySelector<HTMLElement>('.composer-footer-options')
		const actions = surface.querySelector<HTMLElement>('.pal-composer-send-actions')
		const measure = () => {
			const width = surface.clientWidth
			const room =
				width > 0
					? Math.max(
							1,
							width - INSET - GAPS - (plus?.offsetWidth ?? 0) - (actions?.offsetWidth ?? 0),
						)
					: 0
			setWrapped(needsTwoParts(text, room, measurer(box)))
		}
		measure()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(measure)
		for (const node of [surface, plus, actions]) if (node) observer.observe(node)
		return () => observer.disconnect()
	}, [inputRef, on, text])
	return on && (wrapped || text.includes('\n'))
}
