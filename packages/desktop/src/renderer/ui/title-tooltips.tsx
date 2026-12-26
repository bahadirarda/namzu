'use client'

import { useEffect, useState } from 'react'

import { Tooltip, TooltipPopup } from './tooltip.js'

/** The same wait as the app's own tooltips (the provider's delay in index.tsx). */
export const TITLE_TOOLTIP_DELAY_MS = 250

/**
 * Their `title` stays with the system: a hint about typing, a frame's name, the terminal, which
 * writes and clears its own as the pointer crosses the links a program drew, and the strip over an
 * extension's page, where a bubble of ours would reach under that page.
 */
const LEFT_TO_THE_SYSTEM =
	'input, textarea, select, iframe, webview, .xterm, .extension-page-strip *'

export interface ShownTitle {
	element: Element
	text: string
}

/**
 * Draws the `title` of whatever the person points at, or reaches with the keyboard, in the app's
 * tooltip instead of the system's. The attribute stays the source of the words. The system reads it
 * as the pointer moves, right after the page's own handlers, so it is emptied there and put back in
 * the next task: the system sees nothing, everything else sees the title.
 *
 * It opens on the same terms as the app's own tooltips: a pointer that really moved (not a layout
 * that shifted under a resting one), or keyboard focus. A press, a key, the wheel or a drag puts it
 * away until the pointer comes back.
 */
export function watchTitles(doc: Document, show: (shown: ShownTitle | null) => void): () => void {
	const view = doc.defaultView as Window & typeof globalThis
	/** Titles emptied for the length of one event. */
	const emptied = new Map<Element, string>()
	let restoring: number | undefined
	let current: Element | null = null
	let waiting: number | undefined
	let shown: string | undefined
	let putAway = false

	const restore = () => {
		restoring = undefined
		for (const [element, text] of emptied) {
			// A render may have written a newer title meanwhile: that one stands.
			if (element.getAttribute('title') === '') element.setAttribute('title', text)
		}
		emptied.clear()
	}
	const empty = (element: Element) => {
		const text = element.getAttribute('title')
		if (!text) return
		emptied.set(element, text)
		element.setAttribute('title', '')
		restoring ??= view.setTimeout(restore, 0)
	}
	const textOf = (element: Element) => emptied.get(element) ?? element.getAttribute('title') ?? ''
	const titled = (target: EventTarget | null): Element | null => {
		const element = target instanceof view.Element ? target.closest('[title]') : null
		return element && !element.matches(LEFT_TO_THE_SYSTEM) ? element : null
	}
	/** Pointed at, inside `element`: a control with a tooltip of its own, which shows that one alone. */
	const hasOwnTooltip = (target: EventTarget | null, element: Element) => {
		const trigger =
			target instanceof view.Element ? target.closest('[data-slot="tooltip-trigger"]') : null
		return trigger !== null && element.contains(trigger)
	}

	// While one is up: follow its words, and take it down with its element.
	const changes = new view.MutationObserver(() => {
		if (!current?.isConnected || !current.hasAttribute('title')) return drop()
		const text = textOf(current)
		if (text && text !== shown) {
			shown = text
			show({ element: current, text })
		}
	})
	const hide = () => {
		view.clearTimeout(waiting)
		waiting = undefined
		changes.disconnect()
		if (shown === undefined) return
		shown = undefined
		show(null)
	}
	const drop = () => {
		hide()
		current = null
		putAway = false
	}
	const putItAway = () => {
		if (!current) return
		hide()
		putAway = true
	}
	const arm = () => {
		if (putAway || shown !== undefined || waiting !== undefined) return
		waiting = view.setTimeout(() => {
			waiting = undefined
			if (!current?.isConnected) return
			const text = textOf(current)
			if (!text) return
			shown = text
			changes.observe(doc.body, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ['title'],
			})
			show({ element: current, text })
		}, TITLE_TOOLTIP_DELAY_MS)
	}
	const point = (element: Element | null) => {
		if (element === current) return
		drop()
		current = element
	}

	const onOver = (event: PointerEvent) => {
		const element = titled(event.target)
		if (element) empty(element)
	}
	const onMove = (event: PointerEvent) => {
		const element = titled(event.target)
		if (!element) return point(null)
		empty(element)
		if (hasOwnTooltip(event.target, element)) return point(null)
		point(element)
		if (event.movementX !== 0 || event.movementY !== 0) arm()
	}
	const onOut = (event: PointerEvent) => {
		const next = event.relatedTarget
		if (current && !(next instanceof view.Node && current.contains(next))) drop()
	}
	const onFocus = (event: FocusEvent) => {
		const element = titled(event.target)
		if (!element || element !== event.target || !element.matches(':focus-visible')) return
		if (hasOwnTooltip(event.target, element)) return
		point(element)
		arm()
	}
	const onBlur = (event: FocusEvent) => {
		if (event.target === current) drop()
	}

	const listeners = [
		['pointerover', onOver],
		['pointermove', onMove],
		['pointerout', onOut],
		['focusin', onFocus],
		['focusout', onBlur],
		['pointerdown', putItAway],
		['keydown', putItAway],
		['wheel', putItAway],
		['dragstart', putItAway],
	] as [string, EventListener][]
	for (const [type, listener] of listeners) doc.addEventListener(type, listener, true)
	view.addEventListener('blur', drop)
	return () => {
		for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true)
		view.removeEventListener('blur', drop)
		drop()
		view.clearTimeout(restoring)
		restore()
	}
}

/** One per window, inside the tooltip provider: every `title` in it wears the app's tooltip. */
export function TitleTooltips() {
	const [title, setTitle] = useState<ShownTitle | null>(null)
	useEffect(() => watchTitles(document, setTitle), [])
	if (!title) return null
	return (
		<Tooltip
			open
			onOpenChange={(open, details) => {
				// Escape also belongs to whatever this stands on, a dialog for one.
				details.allowPropagation()
				if (!open) setTitle(null)
			}}
		>
			{/* A whole queued message can be a title: the bubble stays inside the window. */}
			<TooltipPopup anchor={title.element} className="max-h-(--available-height) overflow-hidden">
				<span className="whitespace-pre-wrap">{title.text}</span>
			</TooltipPopup>
		</Tooltip>
	)
}
