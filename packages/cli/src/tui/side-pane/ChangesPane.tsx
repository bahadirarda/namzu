/**
 * The changes of the working folder in the side pane: every changed file with its counts, a click
 * on one goes to it, and under them what changed in each, drawn as the `/diff` screen draws it.
 */

import { Text } from 'ink'
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'

import { grammarVersion, subscribeGrammars } from '../code-highlight.js'
import { DiffRows, type DiffSource, DiffTabs, diffTabs, tabAt } from '../diff-body.js'
import { PAGER_TOP, type PagerPosition, createPager } from '../diff-pager.js'
import { useThemeEpoch } from '../theme-store.js'
import { theme } from '../theme.js'
import { CHROME_ROWS, PaneFrame, type SidePaneViewProps } from './PaneFrame.js'
import {
	type ChangesFollower,
	type ChangesReading,
	type PaneChanges,
	followChanges,
} from './changes.js'
import type { PaneReading } from './side-pane.js'

const NONE: readonly never[] = []

export function ChangesPane(
	props: SidePaneViewProps & { changes: PaneChanges; reading: PaneReading },
) {
	const { pane, columns, maxRows, changes } = props
	props.reading.changes ??= { shown: new Map() }
	const reading: ChangesReading = props.reading.changes
	const [height, setHeight] = useState(Math.max(1, maxRows - CHROME_ROWS))
	const [, redraw] = useReducer((n: number) => n + 1, 0)
	const follower = useRef<ChangesFollower | null>(null)
	const { onFolderChange } = pane
	useEffect(() => {
		const following = followChanges(changes, reading, redraw)
		follower.current = following
		const leave = onFolderChange(following.changed)
		return () => {
			leave()
			following.stop()
		}
	}, [changes, reading, onFolderChange])

	const width = Math.max(1, columns - 2)
	// The title row keeps two cells for the mark that closes the pane.
	const tabsWidth = Math.max(1, width - 2)
	const { opened } = reading
	const tabs = opened ? diffTabs(opened.repositories) : NONE
	const shown = opened && reading.shown.get(opened.source)
	const blocks = shown?.blocks ?? NONE
	// The pager keeps the rows it drew: it is made anew when a grammar arrives or the theme changes.
	const grammar = useSyncExternalStore(subscribeGrammars, grammarVersion)
	const epoch = useThemeEpoch()
	// biome-ignore lint/correctness/useExhaustiveDependencies: a grammar that arrived or another theme is the trigger.
	const pager = useMemo(() => createPager(blocks, width), [blocks, width, grammar, epoch])
	const place = shown ? pager.settle(shown.at, height) : PAGER_TOP
	// Keys and notches arrive faster than renders: each starts from where the last one ended.
	const now = useRef(place)
	now.current = place
	const go = (to: PagerPosition) => {
		if (!shown) return
		now.current = to
		shown.at = pager.placeOf(to)
		redraw()
	}
	const by = (rows: number) =>
		go(rows < 0 ? pager.up(now.current, -rows) : pager.down(now.current, rows, height))
	const show = (source: DiffSource | undefined) => {
		const current = reading.opened
		if (!current || source === undefined || source === current.source) return
		reading.opened = { ...current, source }
		follower.current?.now()
		redraw()
	}
	const page = Math.max(1, height - 1)
	const view = pager.view(place, height)

	return (
		<PaneFrame
			{...props}
			onHeight={setHeight}
			body={{
				title: opened ? (
					<DiffTabs tabs={tabs} source={opened.source} width={tabsWidth} />
				) : (
					'Changes'
				),
				hints: 'esc close · ↑↓ scroll · ←→ switch',
				onKey: (key) => {
					if (key.upArrow) by(-1)
					else if (key.downArrow) by(1)
					else if (key.pageUp) by(-page)
					else if (key.pageDown) by(page)
					else if (key.home) go(PAGER_TOP)
					else if (key.end) go(pager.end(height))
					else if (key.leftArrow || key.rightArrow) {
						const at = tabs.findIndex((tab) => tab.source === reading.opened?.source)
						const step = key.leftArrow ? -1 : 1
						show(tabs[(at + step + tabs.length) % tabs.length]?.source)
					}
				},
				onWheel: by,
				onRow: (row) => {
					const clicked = view[row]
					if (clicked?.kind === 'text' && clicked.listed !== undefined)
						go(pager.atFile(clicked.listed, height))
				},
				onTitle: (column) => {
					if (opened) show(tabAt(tabs, opened.source, tabsWidth, column))
				},
				rows: shown ? (
					<DiffRows rows={view} />
				) : (
					<Text color={theme.text.muted}>Reading the changes…</Text>
				),
			}}
		/>
	)
}
