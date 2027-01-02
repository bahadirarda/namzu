/**
 * What the two places that show changes share: which changes there are to show, their names as tabs,
 * and the rows of a change as `diff-pager.ts` makes them. `DiffScreen.tsx` is the whole screen,
 * `side-pane/ChangesPane.tsx` the pane beside the full-screen conversation.
 */

import { Text } from 'ink'
import stringWidth from 'string-width'

import type { PagerRow } from './diff-pager.js'
import { theme } from './theme.js'

/**
 * What can be shown: the uncommitted working tree (of the working folder, or of one of the
 * session's repositories), or what the latest reply changed.
 */
export type DiffSource = 'tree' | 'turn' | `repo:${number}`

export interface DiffTab {
	readonly source: DiffSource
	readonly title: string
}

/**
 * The changes to choose from. Where there is more to name than the working folder's repository,
 * each repository has a tab (`repo:0`, `repo:1`, …) in place of the one uncommitted tab.
 */
export function diffTabs(
	repositories: readonly { readonly name: string }[] | undefined,
): readonly DiffTab[] {
	return [
		...(repositories?.length
			? repositories.map(({ name }, at): DiffTab => ({ source: `repo:${at}`, title: name }))
			: [{ source: 'tree', title: 'Uncommitted' } as const]),
		{ source: 'turn', title: 'Last reply' },
	]
}

/** A name cut in its middle, so two long names keep what tells them apart at either end. */
function cutMiddle(name: string, width: number): string {
	if (stringWidth(name) <= width) return name
	const letters = [...name]
	let head = Math.ceil(letters.length / 2)
	let tail = letters.length - head
	const cut = () =>
		`${letters.slice(0, head).join('')}…${letters.slice(letters.length - tail).join('')}`
	while (head + tail > 1 && stringWidth(cut()) > width) {
		if (head >= tail) head -= 1
		else tail -= 1
	}
	return cut()
}

interface ShownTab extends DiffTab {
	/** The cells it takes, its blanks included. */
	readonly cells: number
}

/** The tabs a row of `width` cells holds, the chosen one always among them. */
function tabsThatFit(
	tabs: readonly DiffTab[],
	source: DiffSource,
	width: number,
): { readonly shown: readonly ShownTab[]; readonly before: boolean; readonly after: boolean } {
	const at = Math.max(
		0,
		tabs.findIndex((tab) => tab.source === source),
	)
	// Each tab is its title between two spaces; the two cells left over are for the marks.
	const room = Math.max(1, width - 4)
	const fitted = tabs.map((tab): ShownTab => {
		const title = cutMiddle(tab.title, room)
		return { source: tab.source, title, cells: stringWidth(title) + 2 }
	})
	const cells = (index: number) => fitted[index]?.cells ?? 0
	let start = at
	let end = at + 1
	let used = cells(at)
	for (;;) {
		if (end < fitted.length && used + cells(end) <= width - 2) used += cells(end++)
		else if (start > 0 && used + cells(start - 1) <= width - 2) used += cells(--start)
		else break
	}
	return { shown: fitted.slice(start, end), before: start > 0, after: end < fitted.length }
}

/** The tab drawn at a column of the row, counted from 0. */
export function tabAt(
	tabs: readonly DiffTab[],
	source: DiffSource,
	width: number,
	column: number,
): DiffSource | undefined {
	const { shown, before } = tabsThatFit(tabs, source, width)
	let end = before ? 1 : 0
	if (column < end) return undefined
	return shown.find((tab) => {
		end += tab.cells
		return column < end
	})?.source
}

export function DiffTabs({
	tabs,
	source,
	width,
}: {
	readonly tabs: readonly DiffTab[]
	readonly source: DiffSource
	readonly width: number
}) {
	const { shown, before, after } = tabsThatFit(tabs, source, width)
	return (
		<Text wrap="truncate-end">
			{before ? <Text color={theme.text.muted}>…</Text> : null}
			{shown.map((tab) => (
				<Text
					key={tab.source}
					bold={tab.source === source}
					inverse={tab.source === source}
					color={tab.source === source ? theme.text.primary : theme.text.muted}
				>
					{` ${tab.title} `}
				</Text>
			))}
			{after ? <Text color={theme.text.muted}>…</Text> : null}
		</Text>
	)
}

export function DiffRows({ rows }: { readonly rows: readonly PagerRow[] }) {
	return rows.map((row, index) =>
		row.kind === 'text' ? (
			<Text
				// biome-ignore lint/suspicious/noArrayIndexKey: rows are positions on the screen.
				key={index}
				wrap={row.listed === undefined ? 'truncate-end' : 'truncate-start'}
				bold={row.tone === 'heading'}
				{...(row.tone === 'muted' ? { color: theme.text.muted } : {})}
				{...(row.tone === 'warn' ? { color: theme.status.warn } : {})}
			>
				{row.text || ' '}
			</Text>
		) : (
			// biome-ignore lint/suspicious/noArrayIndexKey: rows are positions on the screen.
			<Text key={index} wrap="truncate-end">
				{row.row.map((segment, j) => (
					<Text
						// biome-ignore lint/suspicious/noArrayIndexKey: segments are positional.
						key={j}
						{...(segment.bg ? { backgroundColor: segment.bg } : {})}
						{...(segment.fg ? { color: segment.fg } : {})}
						{...(segment.dim ? { dimColor: true } : {})}
					>
						{segment.text}
					</Text>
				))}
			</Text>
		),
	)
}
