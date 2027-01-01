/**
 * The side pane of the full-screen terminal: what it shows, and who has the keyboard.
 *
 * ## The rules
 *
 * 1. Where. Full screen only; the default screen has no pane. From {@link SPLIT_COLUMNS} columns on
 *    the pane is right of the conversation, and the message box, the status line and the panels
 *    under them keep the whole width. On a narrower terminal it stands over the conversation, and
 *    only while it has the keyboard: give the keyboard back and the conversation returns, widen the
 *    terminal and the pane is beside it again. It comes back where the reader was.
 * 2. Opening gives the pane the keyboard: a click on a file in the conversation, `ctrl+x t` for the
 *    list of them, `ctrl+x tab` or a click in the pane to come back to it.
 * 3. While the pane has the keyboard it takes {@link PANE_KEYS} and nothing else. Esc closes it and
 *    reaches neither the draft nor a running reply. Every other key goes where it always went and
 *    takes the keyboard back to the message box, so typing just works and the draft is never touched.
 * 4. A click outside the pane, or a paste, gives the keyboard back too.
 * 5. `ctrl+x x` closes the pane from the message box, and so does leaving the conversation.
 * 6. A question, a picker or another view that needs the screen puts the pane away until it is
 *    answered or closed, and gets every key meanwhile.
 *
 * What is drawn is `SidePaneView.tsx`, read when the first pane opens: this file is part of every
 * start, so it holds the rules and no more. What the pane shows is a {@link PaneContent}; another
 * kind of content is another member of that type and another body in the view.
 */

import { useCallback, useMemo, useRef, useState } from 'react'

import type { PointerReport, WheelAt, WheelDirection } from '../fullscreen/mouse-wheel.js'
import { type KeyEvent, isAction, isChordAction } from '../keymap.js'
import type { FileLink, FoundLink, LinkReport, LinkSpan } from '../links.js'
import type { Rect } from '../pointer/regions.js'
import type { TranscriptMessage } from '../types.js'
import type { SidePaneView } from './SidePaneView.js'
import type { PanePosition } from './text.js'

/** From this many columns on the pane is beside the conversation. */
export const SPLIT_COLUMNS = 100
/** The pane's least width, and the empty column between it and the conversation. */
const MIN_PANE = 36
export const PANE_GAP = 1

/** A third of the terminal, or the least width where a third is less. */
export function paneColumns(columns: number): number {
	return Math.max(MIN_PANE, Math.floor(columns / 3))
}

/** The keys the pane takes while it has the keyboard, each without a modifier. */
const PANE_KEYS = [
	'return',
	'upArrow',
	'downArrow',
	'pageUp',
	'pageDown',
	'home',
	'end',
] as const satisfies readonly (keyof KeyEvent)[]

export type PaneContent =
	/** One file, read only. Opening it again is a new link, so the named line is gone to again. */
	| { readonly kind: 'file'; readonly link: FileLink }
	/** The files named in the conversation, newest first. */
	| { readonly kind: 'files' }

/**
 * Where the reader is in what was opened. It is not kept in the view, which is not drawn while the
 * pane stands aside. Opening anything starts a new one.
 */
export interface PaneReading {
	/** The place in the file; absent until the reader moves from where it opened. */
	place?: PanePosition
	/** The list, read once as it opens: it does not move under the reader while a reply goes on. */
	files?: readonly FileLink[]
	/** The chosen row of it. */
	chosen?: number
}

interface PaneState {
	readonly content: PaneContent
	readonly reading: PaneReading
	/** The pane has the keyboard. */
	readonly focused: boolean
	readonly View: typeof SidePaneView
}

/** What a key of the message box asks of the pane. */
const PANE_REQUESTS = ['close', 'focus', 'files'] as const
export type PaneRequest = (typeof PANE_REQUESTS)[number]

/** What this key asks of the pane; `lead` is the first stroke of a chord, if that was pressed. */
export function paneRequestOf(
	input: string,
	key: KeyEvent,
	lead: { readonly input: string; readonly key: KeyEvent } | null,
): PaneRequest | undefined {
	return PANE_REQUESTS.find((what) => {
		const id = `pane:${what}` as const
		return isAction(id, input, key) || (lead !== null && isChordAction(id, input, key, lead))
	})
}

/** Where the pane is now: beside the conversation, over it, or not drawn. */
export type PanePlace = 'beside' | 'over' | 'away'

type Wheel = (listener: (direction: WheelDirection, at?: WheelAt) => void) => () => void
type Pointer = (listener: (report: PointerReport) => void) => () => void

/** `activate` is null where the click shows for itself what it did. */
interface PaneLinks<Said = LinkReport> {
	readonly find: (text: string) => readonly LinkSpan[]
	readonly activate: (link: FoundLink, how: 'open' | 'hint') => Said
}

export interface SidePaneOptions {
	/** The full-screen view's reports; absent on the default screen, which has no pane. */
	readonly fullscreen?: { readonly subscribeWheel: Wheel; readonly subscribePointer?: Pointer }
	readonly cwd: string
	/** The links of the conversation, and what a click on one does where there is no pane. */
	readonly links: PaneLinks
	/** Null when the person's rules let this path be read, else the sentence that says they do not. */
	readonly mayRead: (path: string) => string | null
	readonly messages: readonly TranscriptMessage[]
	readonly say: (report: { readonly text: string; readonly ok: boolean }) => void
	/** The pane is about to take the keyboard from whatever else has it. */
	readonly onFocus: () => void
}

export interface SidePane {
	readonly state: PaneState | null
	readonly options: SidePaneOptions
	readonly openFile: (link: FileLink) => void
	/** The links of the full-screen conversation: a plain click on a file opens it in the pane. */
	readonly links: PaneLinks<LinkReport | null>
	/** Runs a request; false when there was nothing to do and the key keeps its other meaning. */
	readonly request: (what: PaneRequest) => boolean
	readonly focus: (on: boolean) => void
	readonly close: () => void
	/** Whether the pane takes this key, so that nothing else may. */
	readonly takes: (input: string, key: KeyEvent) => boolean
	/** Settles where the pane is for this frame; `free` is rule 6, `keys` whether it may have them. */
	readonly place: (columns: number, free: boolean, keys: boolean) => PanePlace
	/** Filled by the view: where it is on the screen. */
	readonly rect: { current: (() => Rect | null) | null }
	/** The reports the conversation gets: none that are the pane's. */
	readonly subscribeWheel: Wheel | undefined
	readonly subscribePointer: Pointer | undefined
	/** The notches over the pane. */
	readonly subscribePaneWheel: Wheel | undefined
}

export function useSidePane(options: SidePaneOptions): SidePane {
	const [state, setState] = useState<PaneState | null>(null)
	const now = useRef<PaneState | null>(null)
	const latest = useRef(options)
	latest.current = options
	const rect = useRef<(() => Rect | null) | null>(null)
	const placed = useRef<{ readonly place: PanePlace; readonly keys: boolean }>({
		place: 'away',
		keys: false,
	})
	/** Counts what was opened and closed, so a view that arrives late opens nothing. */
	const turn = useRef(0)
	const put = useCallback((next: PaneState | null) => {
		if (next === now.current) return
		now.current = next
		setState(next)
	}, [])

	const open = useCallback(
		(content: PaneContent) => {
			if (!latest.current.fullscreen) return
			turn.current += 1
			const mine = turn.current
			const show = (View: typeof SidePaneView) => {
				if (mine !== turn.current) return
				latest.current.onFocus()
				put({ content, reading: {}, focused: true, View })
			}
			if (now.current) show(now.current.View)
			else
				void import('./SidePaneView.js').then(
					(view) => show(view.SidePaneView),
					() => latest.current.say({ text: "Couldn't open the file here.", ok: false }),
				)
		},
		[put],
	)
	const openFile = useCallback((link: FileLink) => open({ kind: 'file', link }), [open])
	const close = useCallback(() => {
		turn.current += 1
		put(null)
	}, [put])
	const focus = useCallback(
		(on: boolean) => {
			const pane = now.current
			if (!pane || pane.focused === on) return
			if (on) latest.current.onFocus()
			put({ ...pane, focused: on })
		},
		[put],
	)
	const request = useCallback(
		(what: PaneRequest): boolean => {
			if (!latest.current.fullscreen) return false
			if (what === 'files') open({ kind: 'files' })
			else if (!now.current) return false
			else if (what === 'close') close()
			else focus(!now.current.focused)
			return true
		},
		[open, close, focus],
	)
	const takes = useCallback((_input: string, key: KeyEvent): boolean => {
		if (!now.current?.focused || !placed.current.keys) return false
		// A terminal's lone Esc may be reported with the meta flag up.
		if (key.escape) return true
		return !key.ctrl && !key.meta && !key.shift && PANE_KEYS.some((name) => key[name] === true)
	}, [])
	const place = useCallback((columns: number, free: boolean, keys: boolean): PanePlace => {
		const pane = now.current
		const where =
			!pane || !free
				? 'away'
				: columns >= SPLIT_COLUMNS
					? 'beside'
					: pane.focused && keys
						? 'over'
						: 'away'
		placed.current = { place: where, keys: keys && where !== 'away' }
		return where
	}, [])

	const { find, activate } = options.links
	const links = useMemo<PaneLinks<LinkReport | null>>(
		() => ({
			find,
			activate: (link, how) => {
				if (link.kind === 'url' || how === 'open') return activate(link, how)
				openFile(link)
				return null
			},
		}),
		[find, activate, openFile],
	)
	const wheel = options.fullscreen?.subscribeWheel
	const pointer = options.fullscreen?.subscribePointer
	const reports = useMemo(() => {
		/** Whether a notch is the pane's: one over it, and any while it hides the conversation. */
		const mine = (at?: WheelAt): boolean => {
			if (placed.current.place !== 'beside') return placed.current.place === 'over'
			const box = at ? rect.current?.() : null
			return (
				!!box &&
				!!at &&
				at.x >= box.x &&
				at.x < box.x + box.width &&
				at.y >= box.y &&
				at.y < box.y + box.height
			)
		}
		const notches = (ours: boolean): Wheel | undefined =>
			wheel &&
			((listener) =>
				wheel((direction, at) => {
					if (mine(at) === ours) listener(direction, at)
				}))
		return {
			subscribeWheel: notches(false),
			subscribePaneWheel: notches(true),
			// What reaches here is no click in the pane: its region took those.
			subscribePointer:
				pointer &&
				((listener: (report: PointerReport) => void) =>
					pointer((report) => {
						if (report.kind === 'press') focus(false)
						listener(report)
					})),
		}
	}, [wheel, pointer, focus])

	return {
		state,
		options,
		openFile,
		links,
		request,
		focus,
		close,
		takes,
		place,
		rect,
		...reports,
	}
}
