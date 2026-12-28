'use client'

import { useEffect, useState } from 'react'

import { Tooltip, TooltipPopup } from './tooltip.js'

/** The same waits as the app's own tooltips (the provider's delays in index.tsx). */
export const TITLE_TOOLTIP_DELAY_MS = 300
const TITLE_TOOLTIP_CLOSE_MS = 200

/** A control that answers the pointer by itself: its `title` is drawn for the keyboard only. */
const ON_FOCUS_ONLY = '[data-title-on-focus]'

/**
 * The buttons of one group, such as the title bar's: their words come sooner, and once one is up the
 * next button's come at once, so running along them does not blink.
 */
const GROUP = '[data-title-group]'
export const TITLE_GROUP_DELAY_MS = 150
/** How long after leaving one button of a group the next one still answers at once. */
export const TITLE_GROUP_SKIP_MS = 300

/**
 * Where a title's bubble stands against its element. A group's bubble starts at its button's left edge
 * and runs rightwards, so it does not reach back over what stands to the left under the buttons, the
 * sidebar's own name. Any other is centred on its element.
 */
export function titleAlign(element: Element): 'start' | 'center' {
	return element.closest(GROUP) ? 'start' : 'center'
}

/**
 * Their `title` stays with the system: a hint about typing, a frame's name, the terminal, which
 * writes and clears its own as the pointer crosses the links a program drew, and the strip over an
 * extension's page, where a bubble of ours would reach under that page.
 */
const LEFT_TO_THE_SYSTEM =
	'input, textarea, select, iframe, webview, .xterm, .extension-page-strip *'

/**
 * Above its element, unless the element names a side: a row of a menu puts its words beside the
 * menu, where they cover neither its caption nor another row.
 */
export function titleSide(element: Element): 'top' | 'inline-start' {
	return element.getAttribute('data-title-side') === 'inline-start' ? 'inline-start' : 'top'
}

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
	/** The pointer has left a title that is up: it stays for a moment. */
	let leaving: number | undefined
	let shown: string | undefined
	let putAway = false
	/** The group whose words were up a moment ago. */
	let warm: Element | null = null
	let cooling: number | undefined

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
	const stay = () => {
		view.clearTimeout(leaving)
		leaving = undefined
	}
	const hide = () => {
		stay()
		view.clearTimeout(waiting)
		waiting = undefined
		changes.disconnect()
		if (shown === undefined) return
		shown = undefined
		show(null)
	}
	const cool = () => {
		view.clearTimeout(cooling)
		warm = null
	}
	const drop = (since = 0) => {
		const group = shown === undefined ? null : current?.closest(GROUP)
		if (group) {
			cool()
			warm = group
			cooling = view.setTimeout(cool, TITLE_GROUP_SKIP_MS - since)
		}
		hide()
		current = null
		putAway = false
	}
	const putItAway = () => {
		cool()
		if (!current) return
		hide()
		putAway = true
	}
	const put = () => {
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
	}
	// One tip was up as the pointer came to the next title: that one opens at once, as neighbouring
	// tooltips do.
	let handedOn = false
	const arm = () => {
		if (putAway || shown !== undefined || waiting !== undefined) return
		const group = current?.closest(GROUP)
		if (group && group === warm) return put()
		const wait = group ? TITLE_GROUP_DELAY_MS : TITLE_TOOLTIP_DELAY_MS
		waiting = view.setTimeout(put, handedOn ? 0 : wait)
	}
	const point = (element: Element | null) => {
		if (element === current) return stay()
		handedOn = element !== null && shown !== undefined
		drop()
		current = element
	}
	/** The pointer is off every title: one that is up lingers, one still waited for is let go. */
	const leave = () => {
		if (shown === undefined) return drop()
		leaving ??= view.setTimeout(() => drop(TITLE_TOOLTIP_CLOSE_MS), TITLE_TOOLTIP_CLOSE_MS)
	}

	const onOver = (event: PointerEvent) => {
		const element = titled(event.target)
		if (element) empty(element)
	}
	const onMove = (event: PointerEvent) => {
		const element = titled(event.target)
		if (!element) return leave()
		empty(element)
		if (hasOwnTooltip(event.target, element)) return point(null)
		// Pointing at it does something else; its words are for the keyboard.
		if (element.matches(ON_FOCUS_ONLY)) return point(null)
		point(element)
		if (event.movementX !== 0 || event.movementY !== 0) arm()
	}
	const onOut = (event: PointerEvent) => {
		const next = event.relatedTarget
		if (current && !(next instanceof view.Node && current.contains(next))) leave()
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
	const onWindowBlur = () => drop()
	view.addEventListener('blur', onWindowBlur)
	return () => {
		for (const [type, listener] of listeners) doc.removeEventListener(type, listener, true)
		view.removeEventListener('blur', onWindowBlur)
		drop()
		view.clearTimeout(restoring)
		cool()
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
			{/* Made anew for each title, the bubble has no last place to travel from: it would fly in from the
			    window's top left corner. */}
			<TooltipPopup
				anchor={title.element}
				align={titleAlign(title.element)}
				side={titleSide(title.element)}
				className="max-h-(--available-height) overflow-hidden"
				positionerClassName="transition-none"
			>
				<span className="whitespace-pre-wrap">{title.text}</span>
			</TooltipPopup>
		</Tooltip>
	)
}
