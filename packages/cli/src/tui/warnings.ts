/**
 * The session's warnings, kept in one place so a long reply does not bury them,
 * and what the keys do in `/warnings`: one is shown at a time, and closing the
 * panel dismisses the ones that were drawn unless they were kept.
 */

import { wrapChoiceText } from './terminal-choice-text.js'

/** Rows of a warning's text shown at once. */
export const WARNING_ROWS = 10

export interface SessionWarning {
	readonly id: number
	/** Where it came from: `Startup`, or `MCP · <server>`. */
	readonly source: string
	readonly text: string
}

/** The list with this warning in it once; the same list when it already is. */
export function addWarning(
	list: readonly SessionWarning[],
	source: string,
	text: string,
): readonly SessionWarning[] {
	if (list.some((warning) => warning.source === source && warning.text === text)) return list
	return [...list, { id: (list.at(-1)?.id ?? 0) + 1, source, text }]
}

export interface WarningsViewState {
	/** The warnings as they were when the panel opened. */
	readonly entries: readonly SessionWarning[]
	readonly current: number
	readonly offset: number
	/** Ids that were on screen, and ids the person kept. */
	readonly seen: ReadonlySet<number>
	readonly kept: ReadonlySet<number>
}

export function openWarnings(entries: readonly SessionWarning[]): WarningsViewState {
	return {
		entries,
		current: 0,
		offset: 0,
		seen: new Set(entries[0] ? [entries[0].id] : []),
		kept: new Set(),
	}
}

/** The current warning's text as the panel's rows. */
export function warningLines(view: WarningsViewState, width: number): readonly string[] {
	return wrapChoiceText(view.entries[view.current]?.text ?? 'No warnings', width)
}

/** What closing the panel takes off the list. */
export function dismissedByClosing(view: WarningsViewState): ReadonlySet<number> {
	return new Set([...view.seen].filter((id) => !view.kept.has(id)))
}

function at(view: WarningsViewState, index: number): WarningsViewState {
	const current = Math.max(0, Math.min(view.entries.length - 1, index))
	const entry = view.entries[current]
	if (!entry || current === view.current) return view
	return { ...view, current, offset: 0, seen: new Set([...view.seen, entry.id]) }
}

export interface WarningsKey {
	readonly escape?: boolean
	readonly ctrl?: boolean
	readonly meta?: boolean
	readonly upArrow?: boolean
	readonly downArrow?: boolean
	readonly leftArrow?: boolean
	readonly rightArrow?: boolean
	readonly pageUp?: boolean
	readonly pageDown?: boolean
	readonly home?: boolean
	readonly end?: boolean
}

export type WarningsStep =
	| { readonly kind: 'view'; readonly view: WarningsViewState }
	| { readonly kind: 'copy'; readonly text: string }
	| { readonly kind: 'close'; readonly view: WarningsViewState }

export function warningsKey(
	view: WarningsViewState,
	input: string,
	key: WarningsKey,
	width: number,
): WarningsStep {
	const show = (next: WarningsViewState): WarningsStep => ({ kind: 'view', view: next })
	if (key.escape || (key.ctrl && input === 'c')) return { kind: 'close', view }
	const entry = view.entries[view.current]
	if (key.ctrl && input === 'o') return entry ? { kind: 'copy', text: entry.text } : show(view)
	if (input === 'k' && !key.ctrl && !key.meta && entry) {
		const kept = { ...view, kept: new Set([...view.kept, entry.id]) }
		return view.current + 1 >= view.entries.length
			? { kind: 'close', view: kept }
			: show(at(kept, view.current + 1))
	}
	if (key.leftArrow) return show(at(view, view.current - 1))
	if (key.rightArrow) return show(at(view, view.current + 1))
	const last = Math.max(0, warningLines(view, width).length - WARNING_ROWS)
	const scroll = (offset: number) => show({ ...view, offset: Math.max(0, Math.min(last, offset)) })
	if (key.upArrow) return scroll(view.offset - 1)
	if (key.downArrow) return scroll(view.offset + 1)
	if (key.pageUp) return scroll(view.offset - WARNING_ROWS)
	if (key.pageDown) return scroll(view.offset + WARNING_ROWS)
	if (key.home) return scroll(0)
	if (key.end) return scroll(last)
	return show(view)
}
