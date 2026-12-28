import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A closed sidebar takes no room. It comes over the page while the pointer rests at the window's
 * left edge or on the sidebar button, and leaves once the pointer has gone on. It is never docked by
 * this: only the button and its keys do that.
 */
export const SIDEBAR_PEEK = {
	hintPx: 48,
	openPx: 16,
	dwellMs: 100,
	leaveMs: 180,
} as const

/**
 * A view the app does not draw itself (a web page, an extension's page) keeps this far off the
 * window's left edge: the pointer could not be seen resting there otherwise.
 */
export const EDGE_KEEP_PX = 8

/** How near the window's left edge the pointer is: opening it, only hinting at it, or neither. */
export function edgeZone(x: number): 'open' | 'hint' | 'far' {
	if (x <= SIDEBAR_PEEK.openPx) return 'open'
	return x <= SIDEBAR_PEEK.hintPx ? 'hint' : 'far'
}

const SIDEBAR = '#namzu-sidebar'
const TOGGLE = '[data-sidebar-toggle]'
/** A control that stands at the window's left edge itself: resting on it is not asking for the sidebar. */
const AT_EDGE = '[data-keeps-edge]'
/** The edge starts under the title bar, whose buttons sit in the same corner. */
const headerBottom = () =>
	document.querySelector('.window-titlebar')?.getBoundingClientRect().bottom ?? 0
const elementOf = (target: EventTarget | null) => (target instanceof Element ? target : null)

/** The zone the pointer is in, where it is free to ask for the sidebar at all. */
export function peekZone(
	point: { x: number; y: number },
	below: number,
	target: Pick<Element, 'closest'> | null,
): 'open' | 'hint' | 'far' {
	return point.y >= below && !target?.closest(AT_EDGE) ? edgeZone(point.x) : 'far'
}

/** A menu, a dialog or a text box of the sidebar's own keeps it on screen. */
function inUse(): boolean {
	const sidebar = document.querySelector(SIDEBAR)
	const focused = document.activeElement
	return Boolean(
		sidebar?.matches(':hover') ||
			sidebar?.querySelector('[data-popup-open],[data-menu-open]') ||
			document.querySelector('[role="menu"],[role="alertdialog"]') ||
			focused?.closest('[role="dialog"]') ||
			(focused?.matches('input:not([type="checkbox"]),textarea') && sidebar?.contains(focused)),
	)
}

/**
 * Whether the sidebar over the page stays for a pointer at `x`: on it, at the edge, on its button, or
 * anywhere within its width, so the title bar above it (the button, back and forward) counts as its
 * own whichever way the pointer came.
 */
export function pointerKeepsPeek(at: {
	onSidebar: boolean
	onToggle: boolean
	zone: ReturnType<typeof edgeZone>
	x: number
	sidebarRight: number
}): boolean {
	return at.onSidebar || at.onToggle || at.zone === 'open' || at.x < at.sidebarRight
}

export interface SidebarPeek {
	/** The closed sidebar is over the page. */
	peek: boolean
	/** The pointer is near the edge: a sliver says the sidebar is there. */
	hint: boolean
	/** It has been over the page since it was closed, so it fades as it leaves. */
	floated: boolean
	/** `leaveFocus`: the person is going elsewhere, so the keyboard is not sent back where it was. */
	close: (leaveFocus?: boolean) => void
}

/** `closed`: the sidebar of this window is neither docked nor open as a drawer. */
export function useSidebarPeek(closed: boolean): SidebarPeek {
	const [peek, setPeek] = useState(false)
	const [hint, setHint] = useState(false)
	const [floated, setFloated] = useState(false)
	const showing = useRef(false)
	const returnTo = useRef<Element | null>(null)
	// Closed under a pointer resting at the edge, it stays closed until the pointer has left it.
	const atEdge = useRef(false)
	const spent = useRef(false)

	const close = useCallback((leaveFocus = false) => {
		if (!showing.current) return
		showing.current = false
		spent.current = atEdge.current
		setPeek(false)
		const sidebar = document.querySelector(SIDEBAR)
		if (!sidebar?.contains(document.activeElement)) return
		// Sent back to a box in one pane, typing meant for another would land there.
		if (leaveFocus) return (document.activeElement as HTMLElement).blur()
		const before = returnTo.current
		const back =
			before instanceof HTMLElement && before.isConnected && before !== document.body
				? before
				: document.querySelector<HTMLElement>(TOGGLE)
		back?.focus({ preventScroll: true })
	}, [])

	useEffect(() => {
		if (!closed) return
		let dwell: number | undefined
		let leave: number | undefined
		let onButton: number | undefined
		let entered = false
		let tabbing = false
		const stopDwell = () => {
			window.clearTimeout(dwell)
			dwell = undefined
		}
		const stopButton = () => {
			window.clearTimeout(onButton)
			onButton = undefined
		}
		const stay = () => {
			window.clearTimeout(leave)
			leave = undefined
		}
		const open = () => {
			stopDwell()
			stopButton()
			stay()
			if (showing.current) return
			showing.current = true
			entered = false
			returnTo.current = document.activeElement
			setFloated(true)
			setPeek(true)
			setHint(false)
		}
		const leaveSoon = () => {
			if (leave !== undefined) return
			leave = window.setTimeout(() => {
				leave = undefined
				if (inUse()) leaveSoon()
				else close()
			}, SIDEBAR_PEEK.leaveMs)
		}
		const move = (event: PointerEvent) => {
			if (event.pointerType !== 'mouse') return
			const target = elementOf(event.target)
			const zone = peekZone({ x: event.clientX, y: event.clientY }, headerBottom(), target)
			atEdge.current = zone === 'open'
			if (zone !== 'open') {
				stopDwell()
				spent.current = false
			}
			if (!showing.current) {
				// A button held down is a drag or a selection, and a dialog has the window to itself.
				const free = event.buttons === 0 && Boolean(target?.closest('.app'))
				setHint(free && zone !== 'far')
				if (!free) stopDwell()
				else if (zone === 'open' && !spent.current && dwell === undefined)
					dwell = window.setTimeout(open, SIDEBAR_PEEK.dwellMs)
				return
			}
			const over = Boolean(target?.closest(SIDEBAR))
			if (over) entered = true
			const keeps = pointerKeepsPeek({
				onSidebar: over,
				onToggle: Boolean(target?.closest(TOGGLE)),
				zone,
				x: event.clientX,
				sidebarRight: document.querySelector(SIDEBAR)?.getBoundingClientRect().right ?? 0,
			})
			if (keeps) stay()
			// Opened from its button, it waits for the pointer to come over or to go on into the page.
			else if (entered || target?.closest('.workspace')) leaveSoon()
		}
		const overToggle = (event: PointerEvent) => {
			if (event.pointerType !== 'mouse' || event.buttons !== 0) return
			const toggle = elementOf(event.target)?.closest(TOGGLE)
			if (!toggle) return stopButton()
			// Only coming onto the button counts: the one who just pressed it is still on it.
			if (toggle.contains(elementOf(event.relatedTarget)) || showing.current) return
			// Passing over it on the way elsewhere does not bring the sidebar out.
			stopButton()
			onButton = window.setTimeout(open, SIDEBAR_PEEK.dwellMs)
		}
		const gone = () => {
			stopDwell()
			stopButton()
			setHint(false)
			if (showing.current && entered) leaveSoon()
		}
		const press = (event: PointerEvent) => {
			stopDwell()
			stopButton()
			// A finger or a pen has no hover to leave by: a tap elsewhere closes it.
			if (event.pointerType === 'mouse' || !showing.current) return
			if (elementOf(event.target)?.closest(`${SIDEBAR},${TOGGLE},[role="menu"],[role="dialog"]`))
				return
			close()
		}
		const blur = () => {
			if (showing.current && entered) leaveSoon()
		}
		const key = (event: KeyboardEvent) => {
			tabbing = event.type === 'keydown' && event.key === 'Tab'
		}
		const focusIn = (event: FocusEvent) => {
			if (tabbing && elementOf(event.target)?.closest('.workspace')) close()
		}
		const onEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.isComposing || !showing.current) return
			// In the sidebar, or with a menu or a dialog open, that answers first.
			if (document.querySelector('[role="menu"],[role="alertdialog"],[role="listbox"]')) return
			const focused = document.activeElement
			if (focused?.closest('[role="dialog"]')) return
			// A rename or a selection the keyboard is in takes Escape for itself.
			const sidebar = document.querySelector(SIDEBAR)
			if (
				sidebar?.contains(focused) &&
				(sidebar.matches('[data-selecting]') ||
					focused?.matches('input:not([type="checkbox"]),textarea'))
			)
				return
			// What is over the page takes Escape before a question or a reply underneath it.
			event.preventDefault()
			event.stopPropagation()
			close()
		}
		// Words typed or pasted into a box the sidebar covers need the box in sight.
		const write = (event: Event) => {
			const sidebar = document.querySelector(SIDEBAR)
			const box = elementOf(event.target)
			if (!showing.current || !sidebar || !box?.closest('.workspace')) return
			if (sidebar.matches(':hover')) return
			if (box.getBoundingClientRect().left < sidebar.getBoundingClientRect().right) close()
		}
		const listeners = new AbortController()
		const options = { capture: true, signal: listeners.signal }
		window.addEventListener('pointermove', move, options)
		window.addEventListener('pointerover', overToggle, options)
		window.addEventListener('pointerdown', press, options)
		window.addEventListener('blur', blur, { signal: listeners.signal })
		window.addEventListener('keydown', key, options)
		window.addEventListener('keydown', onEscape, options)
		window.addEventListener('keyup', key, options)
		window.addEventListener('focusin', focusIn, options)
		window.addEventListener('beforeinput', write, options)
		window.addEventListener('paste', write, options)
		document.documentElement.addEventListener('pointerleave', gone, {
			signal: listeners.signal,
		})
		return () => {
			listeners.abort()
			stopDwell()
			stopButton()
			stay()
			// Docked, or open as a drawer: nothing floats any more.
			showing.current = false
			setPeek(false)
			setHint(false)
			setFloated(false)
		}
	}, [closed, close])

	return {
		peek: closed && peek,
		hint: closed && hint,
		floated: closed && floated,
		close,
	}
}
