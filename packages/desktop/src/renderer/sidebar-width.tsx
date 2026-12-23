import { type PointerEvent as ReactPointerEvent, useRef } from 'react'
import { useStateKey, viewState } from './view-state.js'
import './pane-grid.css'

/** The width the person gave the sidebar, in px; absent until they give one. */
export const SIDEBAR_WIDTH_KEY = 'namzu.sidebar-width'
export const SIDEBAR_WIDTH_DEFAULT = 288
export const SIDEBAR_WIDTH_MIN = 240
export const SIDEBAR_WIDTH_MAX = 480
/** What the conversation keeps beside a widened sidebar. The style sheet holds the same figure. */
const MAIN_WIDTH_KEPT = 480
/** Where the sidebar lies over the page, and what stays in sight beside it: the style sheet's too. */
const DRAWER_QUERY = '(max-width: 767px)'
const DRAWER_WIDTH_KEPT = 64
const KEY_STEP = 16
const KEY_STEP_LARGE = 64

/** The widest the sidebar is drawn in a window `windowWidth` wide; `drawer` where it lies over the page. */
export function sidebarWidthLimit(windowWidth: number, drawer = false): number {
	const kept = drawer ? DRAWER_WIDTH_KEPT : MAIN_WIDTH_KEPT
	return Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, windowWidth - kept))
}

/** A width inside the bounds, or the standard one where nothing readable is stored. */
export function sidebarWidth(stored: string | number | null, limit = SIDEBAR_WIDTH_MAX): number {
	const width = stored === null || stored === '' ? Number.NaN : Number(stored)
	return Math.round(
		Math.min(
			limit,
			Math.max(SIDEBAR_WIDTH_MIN, Number.isFinite(width) ? width : SIDEBAR_WIDTH_DEFAULT),
		),
	)
}

function draw(width: number | null): void {
	const style = document.documentElement.style
	if (width === null) style.removeProperty('--sidebar-width')
	else style.setProperty('--sidebar-width', `${width}px`)
}

/** Draws the kept width before the first paint, and again when this or another window changes it. */
export function startSidebarWidth(): void {
	let kept: string | null = null
	const apply = () => {
		const stored = viewState.getItem(SIDEBAR_WIDTH_KEY)
		if (stored === kept) return
		kept = stored
		draw(stored === null ? null : sidebarWidth(stored))
	}
	apply()
	viewState.subscribe(apply)
}

/**
 * The sidebar's right edge: drag it, or give it the arrow keys, Home and End. A double click or
 * Enter puts the standard width back.
 */
export function SidebarResizeHandle() {
	const [stored, setStored] = useStateKey(SIDEBAR_WIDTH_KEY)
	const drag = useRef<{ startX: number; startWidth: number; last: number } | null>(null)
	const limit = () =>
		typeof window === 'undefined'
			? SIDEBAR_WIDTH_MAX
			: sidebarWidthLimit(window.innerWidth, window.matchMedia?.(DRAWER_QUERY).matches)
	/** The width on screen now, which a narrow window may hold under the kept one. */
	const shown = () =>
		document.getElementById('namzu-sidebar')?.offsetWidth || sidebarWidth(stored, limit())
	const keep = (width: number) => {
		// Drawn here as well: the same figure as before is no change to the store.
		draw(width)
		setStored(String(width))
	}
	const reset = () => {
		draw(null)
		setStored(null)
	}
	const end = (event: ReactPointerEvent<HTMLDivElement>) => {
		const state = drag.current
		if (!state) return
		drag.current = null
		delete document.documentElement.dataset.paneDragging
		event.currentTarget.releasePointerCapture?.(event.pointerId)
		// A click that moved nothing keeps nothing, so a double click can put the width back.
		if (state.last !== state.startWidth) keep(state.last)
	}
	const max = limit()
	return (
		<div
			className="pane-divider sidebar-resize-handle"
			data-orientation="vertical"
			role="separator"
			aria-orientation="vertical"
			aria-label="Resize sidebar"
			aria-controls="namzu-sidebar"
			aria-valuenow={sidebarWidth(stored, max)}
			aria-valuemin={SIDEBAR_WIDTH_MIN}
			aria-valuemax={max}
			tabIndex={0}
			onPointerDown={(event) => {
				if (event.button !== 0) return
				event.preventDefault()
				event.currentTarget.setPointerCapture?.(event.pointerId)
				const startWidth = shown()
				drag.current = { startX: event.clientX, startWidth, last: startWidth }
				document.documentElement.dataset.paneDragging = 'vertical'
			}}
			onPointerMove={(event) => {
				const state = drag.current
				if (!state) return
				state.last = sidebarWidth(state.startWidth + event.clientX - state.startX, limit())
				draw(state.last)
			}}
			onPointerUp={end}
			onPointerCancel={end}
			onDoubleClick={reset}
			onKeyDown={(event) => {
				if (event.key === 'Enter') {
					event.preventDefault()
					reset()
					return
				}
				const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP
				const next =
					event.key === 'ArrowLeft'
						? shown() - step
						: event.key === 'ArrowRight'
							? shown() + step
							: event.key === 'Home'
								? SIDEBAR_WIDTH_MIN
								: event.key === 'End'
									? limit()
									: undefined
				if (next === undefined) return
				event.preventDefault()
				// At the edge of a narrow window nothing moves, and the wider width stays kept.
				const width = sidebarWidth(next, limit())
				if (width !== shown()) keep(width)
			}}
		/>
	)
}
