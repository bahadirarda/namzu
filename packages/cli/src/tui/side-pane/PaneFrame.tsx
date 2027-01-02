/**
 * The frame of the side pane: a name and a mark that closes it, the keys under what it shows, and
 * the pointer and the keyboard while it has them.
 */

import { Box, type DOMElement, Text, useBoxMetrics } from 'ink'
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'

import { DEFAULT_WHEEL } from '../fullscreen/glide.js'
import { useInput, usePaste } from '../held-keys.js'
import { type KeyEvent, isChordLead } from '../keymap.js'
import { usePointerRegion } from '../pointer/context.js'
import { elementRect } from '../pointer/regions.js'
import { theme } from '../theme.js'
import type { WatchPaneFile } from './file.js'
import { type SidePane, paneRequestOf } from './side-pane.js'

/** The name on top, the blank row above the keys, and the keys. */
export const CHROME_ROWS = 3

export interface SidePaneViewProps {
	readonly pane: SidePane
	/** Columns of the pane, its blank column at either side included. */
	readonly columns: number
	/** The most rows it can have: what is drawn until the real height is measured. */
	readonly maxRows: number
	/** It has the keyboard now. */
	readonly active: boolean
	/** Rows a wheel notch moves. */
	readonly wheelRows?: number
	/** Tells of changes to a file; a test passes its own. */
	readonly watchFile?: WatchPaneFile
}

/** What one kind of content hands the pane to draw and to do. */
export interface PaneBody {
	/** A name, or a row the content draws itself. */
	readonly title: ReactNode
	readonly rows: ReactNode
	readonly hints: string
	readonly onKey: (key: KeyEvent) => void
	readonly onWheel: (rows: number) => void
	/** A click on a row of the body, counted from 0. */
	readonly onRow?: (row: number) => void
	/** A click on the title, at a column of it counted from 0. */
	readonly onTitle?: (column: number) => void
}

/** The frame every content shares, and the pointer and keys on it. */
export function PaneFrame({
	pane,
	columns,
	active,
	wheelRows = DEFAULT_WHEEL.rows,
	body,
	onHeight,
}: SidePaneViewProps & { body: PaneBody; onHeight: (rows: number) => void }) {
	const ref = useRef<DOMElement>(null)
	const { height } = useBoxMetrics(ref)
	useLayoutEffect(() => {
		if (height > 0) onHeight(Math.max(1, height - CHROME_ROWS))
	}, [height, onHeight])

	const latest = useRef(body)
	latest.current = body
	useEffect(() => {
		pane.rect.current = () => elementRect(ref.current)
		return () => {
			pane.rect.current = null
		}
	}, [pane.rect])
	usePointerRegion(ref, {
		onClick: (report) => {
			const at = elementRect(ref.current)
			if (!at) return
			const row = report.y - at.y
			if (row === 0 && report.x >= at.x + at.width - 3) {
				pane.close()
				return
			}
			pane.focus(true)
			if (row > 0) latest.current.onRow?.(row - 1)
			else latest.current.onTitle?.(report.x - at.x - 1)
		},
	})
	const { subscribePaneWheel } = pane
	useEffect(
		() =>
			subscribePaneWheel?.((direction) =>
				latest.current.onWheel(direction === 'up' ? -wheelRows : wheelRows),
			),
		[subscribePaneWheel, wheelRows],
	)

	// The first key of a chord keeps the keyboard here, and so does one that asks something of the
	// pane: what it does to the keyboard is its own business.
	const chord = useRef<{ readonly input: string; readonly key: KeyEvent } | null>(null)
	useInput(
		(input, key) => {
			const lead = chord.current
			chord.current = null
			if (pane.takes(input, key)) {
				// Once this key has reached everyone: until then the pane still has it, or the Esc that
				// closes the pane would stop a running reply as well.
				const asked = lead && paneRequestOf(input, key, lead)
				if (key.escape) queueMicrotask(pane.close)
				else if (asked) pane.request(asked)
				else latest.current.onKey(key)
			} else if (isChordLead(input, key)) chord.current = { input, key }
			else if (!paneRequestOf(input, key, lead)) pane.focus(false)
		},
		{ isActive: active },
	)
	usePaste(() => pane.focus(false), { isActive: active })

	return (
		<Box
			ref={ref}
			width={columns}
			flexShrink={0}
			flexDirection="column"
			overflowY="hidden"
			paddingX={1}
		>
			<Box flexShrink={0} justifyContent="space-between">
				{typeof body.title === 'string' ? (
					<Text
						bold={active}
						color={active ? theme.text.primary : theme.text.muted}
						wrap="truncate-start"
					>
						{body.title}
					</Text>
				) : (
					body.title
				)}
				<Box flexShrink={0} marginLeft={1}>
					<Text color={theme.text.muted}>✕</Text>
				</Box>
			</Box>
			<Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} overflowY="hidden">
				{body.rows}
			</Box>
			<Box flexShrink={0} marginTop={1} height={1}>
				<Text color={theme.text.muted} wrap="truncate-end">
					{active ? body.hints : ' '}
				</Text>
			</Box>
		</Box>
	)
}
