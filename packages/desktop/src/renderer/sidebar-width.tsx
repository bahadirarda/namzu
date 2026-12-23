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
const KEY_STEP = 16
const KEY_STEP_LARGE = 64

/** The widest the sidebar is drawn in a window `windowWidth` wide. */
export function sidebarWidthLimit(windowWidth: number): number {
	return Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, windowWidth - MAIN_WIDTH_KEPT))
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
	const limit = () => sidebarWidthLimit(window.innerWidth)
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
	const windowWidth = typeof window === 'undefined' ? Number.POSITIVE_INFINITY : window.innerWidth
	const max = sidebarWidthLimit(windowWidth)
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
				keep(sidebarWidth(next, limit()))
			}}
		/>
	)
}
