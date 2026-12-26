import { Box, Text, useInput } from 'ink'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { grammarVersion, subscribeGrammars } from './code-highlight.js'
import { PAGER_TOP, type PagerPosition, createPager, pagerBlocks } from './diff-pager.js'
import { theme } from './theme.js'
import type { ChangeSet } from './workspace-diff.js'

/** What the screen can show: the uncommitted working tree, or what the latest reply changed. */
export type DiffSource = 'tree' | 'turn'

export interface DiffScreenProps {
	readonly initial: DiffSource
	/** What was already read for `initial`, so opening does not read twice. */
	readonly initialSet?: ChangeSet
	/** `signal` aborts when the screen closes before the read is done. */
	readonly load: (source: DiffSource, signal?: AbortSignal) => Promise<ChangeSet>
	/** Terminal rows; the screen never grows past them. */
	readonly rows: number
	readonly columns: number
	/** A dialog is queued behind the screen and appears when it closes. */
	readonly dialogWaiting: boolean
	/** Back to the composer. */
	readonly onClose: () => void
}

const TITLES: Readonly<Record<DiffSource, string>> = {
	tree: 'Uncommitted',
	turn: 'Last reply',
}
const SOURCES: readonly DiffSource[] = ['tree', 'turn']
/** The title, the footer's margin, rule and line. */
const CHROME_ROWS = 4
/** Rows left to the terminal so the frame stays shorter than the screen. */
const SCREEN_SLACK = 1

export function DiffScreen({
	initial,
	initialSet,
	load,
	rows,
	columns,
	dialogWaiting,
	onClose,
}: DiffScreenProps) {
	const [source, setSource] = useState(initial)
	const [sets, setSets] = useState<Partial<Record<DiffSource, ChangeSet>>>(() =>
		initialSet ? { [initial]: initialSet } : {},
	)
	const [places, setPlaces] = useState<Partial<Record<DiffSource, PagerPosition>>>({})
	const asked = useRef(new Set<DiffSource>(initialSet ? [initial] : []))
	const [closing] = useState(() => new AbortController())
	useEffect(() => () => closing.abort(), [closing])
	const set = sets[source]
	const width = Math.max(10, columns - 2)
	const height = Math.max(3, rows - CHROME_ROWS - SCREEN_SLACK)
	const blocks = useMemo(() => (set ? pagerBlocks(set) : []), [set])
	// The pager keeps the rows it drew: it is made anew when a grammar arrives.
	const grammar = useSyncExternalStore(subscribeGrammars, grammarVersion)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a grammar that arrived is the trigger.
	const pager = useMemo(() => createPager(blocks, width), [blocks, width, grammar])
	const stored = places[source] ?? PAGER_TOP
	// A resize rewraps: the block stays, the row inside it is kept while it exists.
	const at = stored.block < blocks.length ? stored : PAGER_TOP

	useEffect(() => {
		if (asked.current.has(source)) return
		asked.current.add(source)
		void load(source, closing.signal)
			.catch(
				(error: unknown): ChangeSet => ({
					kind: 'unavailable',
					reason: `The changes could not be read. ${error instanceof Error ? error.message : ''}`,
				}),
			)
			.then((next) => setSets((previous) => ({ ...previous, [source]: next })))
	}, [source, load, closing])

	// Held keys arrive faster than renders; each move starts from where the last one ended.
	const latest = useRef(at)
	latest.current = at
	const move = (next: (from: PagerPosition) => PagerPosition) => {
		latest.current = next(latest.current)
		setPlaces((previous) => ({ ...previous, [source]: latest.current }))
	}

	useInput((input, key) => {
		if (key.escape || input === 'q' || (key.ctrl && input === 'c')) {
			onClose()
			return
		}
		if (key.tab || key.leftArrow || key.rightArrow) {
			setSource((value) => (value === 'tree' ? 'turn' : 'tree'))
			return
		}
		const page = Math.max(1, height - 1)
		const half = Math.max(1, Math.floor(page / 2))
		if (key.upArrow || input === 'k') move((from) => pager.up(from, 1))
		else if (key.downArrow || input === 'j') move((from) => pager.down(from, 1, height))
		else if (key.pageUp || (key.ctrl && input === 'b') || input === 'b')
			move((from) => pager.up(from, page))
		else if (key.pageDown || input === ' ' || (key.ctrl && input === 'f'))
			move((from) => pager.down(from, page, height))
		else if (key.ctrl && input === 'u') move((from) => pager.up(from, half))
		else if (key.ctrl && input === 'd') move((from) => pager.down(from, half, height))
		else if (key.home || input === 'g') move(() => PAGER_TOP)
		else if (key.end || input === 'G') move(() => pager.end(height))
		else if (input === 'n') move((from) => pager.toFile(from, 1, height))
		else if (input === 'p') move((from) => pager.toFile(from, -1, height))
	})

	const view = pager.view(at, height)
	const files = set?.kind === 'changes' ? set.files.length : 0
	const file = pager.fileOf(at)
	return (
		<Box flexDirection="column">
			<Box justifyContent="space-between">
				<Text wrap="truncate-end">
					{SOURCES.map((name) => (
						<Text
							key={name}
							bold={name === source}
							inverse={name === source}
							color={name === source ? theme.text.primary : theme.text.muted}
						>
							{` ${TITLES[name]} `}
						</Text>
					))}
				</Text>
				<Text color={theme.text.muted}>
					{file !== undefined && files > 0 ? `file ${file + 1} of ${files}` : ''}
				</Text>
			</Box>
			<Box height={height} flexDirection="column" overflow="hidden">
				{set === undefined ? (
					<Text color={theme.text.muted}>Reading the changes…</Text>
				) : (
					view.map((row, index) =>
						row.kind === 'text' ? (
							<Text
								// biome-ignore lint/suspicious/noArrayIndexKey: rows are positions on the screen.
								key={index}
								wrap="truncate-end"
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
				)}
			</Box>
			<Box
				marginTop={1}
				borderStyle="single"
				borderColor={theme.text.muted}
				borderTop
				borderBottom={false}
				borderLeft={false}
				borderRight={false}
				paddingLeft={2}
			>
				<Text wrap="truncate-end">
					{dialogWaiting ? <Text color={theme.status.warn}>dialog waiting · </Text> : null}
					<Text color={theme.text.muted}>
						esc close · ↑↓ scroll · space/b page · n/p file · tab switch · g/G ends
					</Text>
				</Text>
			</Box>
		</Box>
	)
}
