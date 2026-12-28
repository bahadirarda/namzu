import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { readingEvent } from './scroll-follow.js'

/** The rows of a conversation that are messages: what the person sent and what was answered. A note
 * folded into the work is part of that work, and may be shut away where no key can reach it. */
export const messageRows =
	'.message.user, .message.assistant:not(.turn-clock, .activity-block .message)'

/** On the row the keyboard brought the focus to; transcript-rhythm.css tints it and the arrows move from it. */
const keyboardOn = 'data-keyboard-focus'

/** The one row Tab stops at: the one the reader was last on while it is there, otherwise the newest. */
export function tabStop(count: number, last: number): number {
	return last >= 0 && last < count ? last : count - 1
}

/** The row a key goes to from row `from`: a neighbour for an arrow, an end for Home and End. None
 * past either end, or where the row is already there, and the view scrolls. */
export function rowBeside(from: number, key: string, count: number): number | undefined {
	if (from < 0) return undefined
	const to =
		key === 'ArrowUp'
			? from - 1
			: key === 'ArrowDown'
				? from + 1
				: key === 'Home'
					? 0
					: key === 'End'
						? count - 1
						: from
	return to !== from && to >= 0 && to < count ? to : undefined
}

/** What inside a message has its own use for Home and End. */
const ownsEnds =
	'input, textarea, select, [contenteditable]:not([contenteditable="false"]), pre, table, ' +
	'[role="menu"], [role="listbox"], [role="slider"], [role="grid"], [role="tablist"]'

/** Whether Home and End on `target` mean something where it is, rather than the conversation. */
function keepsEnds(target: Element, row: Element): boolean {
	if (target.closest(ownsEnds)) return true
	for (let at: Element | null = target; at && at !== row; at = at.parentElement)
		if (
			(at.scrollHeight - at.clientHeight > 1 || at.scrollWidth - at.clientWidth > 1) &&
			/auto|scroll/.test(`${getComputedStyle(at).overflowY} ${getComputedStyle(at).overflowX}`)
		)
			return true
	return false
}

/** The rows as they were last numbered, and the one Tab stopped at. */
export type NumberedRows = { rows: Element[]; stop: number }

/** Numbers `all`, writing only what differs from `before`: a transcript draws far more often than
 * its messages change. */
export function numberRows(all: Element[], stop: number, before: NumberedRows): NumberedRows {
	const same =
		before.rows.length === all.length && all.every((row, index) => row === before.rows[index])
	// The same rows in the same places: only the one Tab stops at can have changed.
	if (same) {
		if (before.stop !== stop) {
			all[before.stop]?.setAttribute('tabindex', '-1')
			all[stop]?.setAttribute('tabindex', '0')
		}
	} else
		all.forEach((row, index) => {
			row.setAttribute('role', 'article')
			row.setAttribute('aria-posinset', String(index + 1))
			row.setAttribute('aria-setsize', String(all.length))
			row.setAttribute('tabindex', index === stop ? '0' : '-1')
		})
	return { rows: all, stop }
}

/** Takes the keyboard from message `row` to `next`, and the reading with it. */
export function moveToRow(row: Element, next: HTMLElement, towardEnd = false) {
	// Said first, so neither the following nor a saved place moves the row away again. A move to the
	// end lets go of nothing: with the newest words already in view no scroll would take it up again.
	if (!towardEnd) row.dispatchEvent(new CustomEvent(readingEvent, { bubbles: true }))
	next.focus({ preventScroll: true })
	next.scrollIntoView({ block: 'nearest' })
}

/**
 * Makes each message of a conversation a numbered article the keyboard can move between: Tab stops
 * at one of them, and Up and Down go to its neighbour while a message itself has the focus. Home and
 * End go to the first and the last, from inside a message too, and Down on the last goes on to the
 * message box (`onPastEnd`, false where there is none). Other keys pressed inside one (code, a table,
 * a field) keep their own meaning. `ref` is the conversation; the earlier messages loaded above it
 * stand beside it and are numbered with it.
 */
export function useMessageRows(
	ref: RefObject<HTMLElement | null>,
	enabled: boolean,
	onPastEnd?: () => boolean,
) {
	const pastEnd = useRef(onPastEnd)
	pastEnd.current = onPastEnd
	const held = useRef<Element | null>(null)
	const rows = () => [...(ref.current?.parentElement?.querySelectorAll(messageRows) ?? [])]
	const numbered = useRef<NumberedRows>({ rows: [], stop: -1 })
	const number = () => {
		const all = rows()
		const stop = tabStop(all.length, held.current ? all.indexOf(held.current) : -1)
		numbered.current = numberRows(all, stop, numbered.current)
	}
	const latest = useRef({ rows, number })
	latest.current = { rows, number }
	// Before the transcript is measured for what joined it, so the page is laid out once for both.
	useLayoutEffect(() => {
		if (enabled) latest.current.number()
	})
	useEffect(() => {
		const node = enabled ? ref.current?.parentElement : undefined
		if (!node) return
		const onFocus = (event: FocusEvent) => {
			const row = event.target
			if (!(row instanceof Element) || !row.matches(messageRows)) return
			held.current = row
			latest.current.number()
			// Marked as it arrives: a key pressed after a click would make `:focus-visible` match too,
			// and the arrows of someone who clicked a message still scroll.
			if (row.matches(':focus-visible')) row.setAttribute(keyboardOn, '')
		}
		const leave = (event: Event) => {
			if (event.target instanceof Element)
				event.target.closest(messageRows)?.removeAttribute(keyboardOn)
		}
		const onKey = (event: KeyboardEvent) => {
			const target = event.target
			if (!(target instanceof Element)) return
			const row = target.closest(messageRows)
			if (!row) return
			if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
			if (event.shiftKey) return
			if (target === row) {
				if (!row.hasAttribute(keyboardOn)) return
			} else if (
				(event.key !== 'Home' && event.key !== 'End') ||
				!target.matches(':focus-visible') ||
				keepsEnds(target, row)
			)
				return
			const all = latest.current.rows()
			const from = all.indexOf(row)
			const to = rowBeside(from, event.key, all.length)
			const next = to === undefined ? undefined : all[to]
			if (next instanceof HTMLElement) {
				event.preventDefault()
				moveToRow(row, next, event.key === 'End')
			} else if (event.key === 'ArrowDown' && from === all.length - 1 && pastEnd.current?.())
				event.preventDefault()
		}
		node.addEventListener('focusin', onFocus)
		node.addEventListener('focusout', leave)
		node.addEventListener('pointerdown', leave, { passive: true })
		node.addEventListener('keydown', onKey)
		return () => {
			node.removeEventListener('focusin', onFocus)
			node.removeEventListener('focusout', leave)
			node.removeEventListener('pointerdown', leave)
			node.removeEventListener('keydown', onKey)
		}
	}, [ref, enabled])
}
