/**
 * The docked box is one row while the words fit beside the controls, and two parts (the words
 * above, the controls under them) once they do not. The first screen's box is always two parts.
 * A short pane keeps the docked box in one row, which leaves what is attached in reach.
 */
import { type RefObject, useLayoutEffect, useState } from 'react'
import { measurer } from './fitted-title.js'

/** The least room for words beside the controls; under it the words take a row of their own. */
export const LEAST_INLINE_TEXT = 112

/** A draft this long is over one line in any box, and is not measured. */
const MEASURED = 500

/** The height of pane under which the first screen gives things up and the docked box stays one row. */
export const SHORT_PANE = 420

/** How much narrower than the room a draft must become before its own row is given up again, so
 * that writing at the edge does not move the box up and down. */
const SLACK = 24

/** The stops of a tab in the box. A canvas measures a tab as one space, so each is counted as the
 * most it can take. */
const TAB = ' '.repeat(8)

/** The grid's padding, both sides, and the gap on each side of the words. */
const INSET = 16
const GAPS = 16

/**
 * Whether the words need a row of their own. `room` is the width they would have beside the
 * controls (0 where it cannot be known), `measure` a text's width in the box's face and `was`
 * whether they have a row of their own now.
 */
export function needsTwoParts(
	text: string,
	room: number,
	measure: ((text: string) => number) | undefined,
	was = false,
): boolean {
	if (text.includes('\n')) return true
	if (room <= 0) return false
	if (room < LEAST_INLINE_TEXT) return true
	if (text === '' || !measure) return false
	return text.length > MEASURED || measure(text.replaceAll('\t', TAB)) > room - (was ? SLACK : 0)
}

/**
 * Whether the docked box takes two parts: for the words' length or the width, or for what it
 * `holds` besides them. It always measures the room beside the controls, in either layout, so the
 * two cannot alternate. While `on` is false nothing is kept, so the next conversation starts from
 * one row.
 */
export function useTwoPartDock(
	inputRef: RefObject<HTMLTextAreaElement | null>,
	on: boolean,
	text: string,
	holds: boolean,
): boolean {
	const [wrapped, setWrapped] = useState(false)
	const [short, setShort] = useState(false)
	useLayoutEffect(() => {
		const box = inputRef.current
		const surface = box?.closest<HTMLElement>('[data-chat-composer-main-surface]')
		if (!on) {
			setWrapped(false)
			setShort(false)
			return
		}
		if (!box || !surface) return
		const plus = surface.querySelector<HTMLElement>('.composer-footer-options')
		const actions = surface.querySelector<HTMLElement>('.pal-composer-send-actions')
		const pane = surface.closest<HTMLElement>('.workspace')
		const measure = () => {
			const width = surface.clientWidth
			const room =
				width > 0
					? Math.max(
							1,
							width - INSET - GAPS - (plus?.offsetWidth ?? 0) - (actions?.offsetWidth ?? 0),
						)
					: 0
			const face = measurer(box)
			setWrapped((was) => needsTwoParts(text, room, face, was))
			setShort(Boolean(pane?.clientHeight) && (pane?.clientHeight ?? 0) < SHORT_PANE)
		}
		measure()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(measure)
		for (const node of [surface, plus, actions, pane]) if (node) observer.observe(node)
		return () => observer.disconnect()
	}, [inputRef, on, text])
	return on && !short && (holds || wrapped || text.includes('\n'))
}
