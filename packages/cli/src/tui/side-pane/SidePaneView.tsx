/**
 * The side pane on screen: a name and a mark that closes it, what it shows, and its keys while it
 * has the keyboard. The rules are in `side-pane.ts`, which loads this file when a pane first opens.
 */

import { relative } from 'node:path'
import { Box, type DOMElement, Text, useBoxMetrics } from 'ink'
import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'

import { grammarVersion, subscribeGrammars } from '../code-highlight.js'
import { DEFAULT_WHEEL } from '../fullscreen/glide.js'
import { useInput, usePaste } from '../held-keys.js'
import { type KeyEvent, isChordLead } from '../keymap.js'
import type { FileLink } from '../links.js'
import { usePointerRegion } from '../pointer/context.js'
import { elementRect } from '../pointer/regions.js'
import { moveSelection, selectionWindow } from '../selection-window.js'
import { useThemeEpoch } from '../theme-store.js'
import { rowTints, theme } from '../theme.js'
import { type PaneFile, type WatchPaneFile, followPaneFile } from './file.js'
import { namedFiles } from './named-files.js'
import { type PaneReading, type SidePane, paneRequestOf } from './side-pane.js'
import {
	PANE_TOP,
	type PanePosition,
	endPosition,
	paneText,
	positionOfLine,
	readsAsDocument,
	settlePosition,
	stepRows,
	windowRows,
} from './text.js'

/** The name on top, the blank row above the keys, and the keys. */
const CHROME_ROWS = 3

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
interface PaneBody {
	readonly title: string
	readonly rows: ReactNode
	readonly hints: string
	readonly onKey: (key: KeyEvent) => void
	readonly onWheel: (rows: number) => void
	/** A click on a row of the body, counted from 0. */
	readonly onRow?: (row: number) => void
}

export function SidePaneView(props: SidePaneViewProps) {
	const { pane } = props
	if (!pane.state) return null
	const { content, reading } = pane.state
	return content.kind === 'file' ? (
		<FilePane key={content.link.target} {...props} link={content.link} reading={reading} />
	) : (
		<FilesPane {...props} reading={reading} />
	)
}

/** The frame every content shares, and the pointer and keys on it. */
function PaneFrame({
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
				if (key.escape) queueMicrotask(pane.close)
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
				<Text
					bold={active}
					color={active ? theme.text.primary : theme.text.muted}
					wrap="truncate-start"
				>
					{body.title}
				</Text>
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

function FilePane(props: SidePaneViewProps & { link: FileLink; reading: PaneReading }) {
	const { pane, columns, maxRows, link, reading, watchFile } = props
	const [file, setFile] = useState<PaneFile | null>(null)
	const [height, setHeight] = useState(Math.max(1, maxRows - CHROME_ROWS))
	const [, redraw] = useReducer((n: number) => n + 1, 0)
	const access = useRef(pane.options)
	access.current = pane.options
	useEffect(
		() =>
			followPaneFile(
				link.target,
				{
					get cwd() {
						return access.current.cwd
					},
					mayRead: (path) => access.current.mayRead(path),
				},
				setFile,
				watchFile,
			),
		[link.target, watchFile],
	)

	const width = Math.max(1, columns - 2)
	const grammar = useSyncExternalStore(subscribeGrammars, grammarVersion)
	const epoch = useThemeEpoch()
	const source = file && 'text' in file ? file.text : null
	const document = readsAsDocument(link.target, link.line)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a grammar that arrived or another theme draws the rows again.
	const text = useMemo(
		() => (source === null ? null : paneText(source, link.target, width, document)),
		[source, link.target, width, document, grammar, epoch],
	)
	const place = !text
		? PANE_TOP
		: reading.place
			? settlePosition(text, reading.place, height)
			: link.line === undefined
				? PANE_TOP
				: positionOfLine(text, link.line, height)
	// Keys and notches arrive faster than renders: each starts from where the last one ended.
	const now = useRef(place)
	now.current = place
	const go = (next: PanePosition) => {
		if (!text) return
		now.current = settlePosition(text, next, height)
		reading.place = now.current
		redraw()
	}
	const by = (rows: number) => {
		if (text) go(stepRows(text, now.current, rows))
	}
	const page = Math.max(1, height - 1)
	const marked = rowTints()?.user
	const named = link.line === undefined || !text ? -1 : Math.min(link.line, text.lines) - 1

	return (
		<PaneFrame
			{...props}
			onHeight={setHeight}
			body={{
				title: relative(pane.options.cwd, link.target),
				hints: 'esc close · ↑↓ scroll',
				onKey: (key) => {
					if (key.upArrow) by(-1)
					else if (key.downArrow) by(1)
					else if (key.pageUp) by(-page)
					else if (key.pageDown) by(page)
					else if (key.home) go(PANE_TOP)
					else if (key.end && text) go(endPosition(text, height))
				},
				onWheel: by,
				rows: !file ? (
					<Text color={theme.text.muted}>Opening the file…</Text>
				) : !text ? (
					<Text color={theme.text.muted}>{'problem' in file ? file.problem : ''}</Text>
				) : (
					windowRows(text, place, height).map(({ line, row }, i) => {
						const tint = line === named && marked ? { backgroundColor: marked } : {}
						return (
							// biome-ignore lint/suspicious/noArrayIndexKey: a window of rows has no identity beyond its position.
							<Box key={i} width={width} flexShrink={0} {...tint}>
								<Text wrap="truncate-end" {...tint}>
									{row.spans.length === 0
										? ' '
										: row.spans.map((span, j) => (
												<Text
													// biome-ignore lint/suspicious/noArrayIndexKey: spans are positional.
													key={j}
													color={span.color}
													bold={span.bold}
													italic={span.italic}
													underline={span.underline}
												>
													{span.text}
												</Text>
											))}
								</Text>
							</Box>
						)
					})
				),
			}}
		/>
	)
}

function FilesPane(props: SidePaneViewProps & { reading: PaneReading }) {
	const { pane, columns, maxRows, reading } = props
	const [height, setHeight] = useState(Math.max(1, maxRows - CHROME_ROWS))
	reading.files ??= namedFiles(pane.options.messages, pane.options.links.find)
	const { files, chosen: selected = 0 } = reading
	const [, redraw] = useReducer((n: number) => n + 1, 0)
	const now = useRef(selected)
	now.current = selected
	const shown = selectionWindow(files, selected, height)
	const pick = (index: number) => {
		now.current = Math.max(0, Math.min(files.length - 1, index))
		reading.chosen = now.current
		redraw()
	}
	const openAt = (index: number) => {
		const link = files[index]
		if (link) pane.openFile(link)
	}
	return (
		<PaneFrame
			{...props}
			onHeight={setHeight}
			body={{
				title: 'Files',
				hints: 'esc close · ↑↓ choose · enter open',
				onKey: (key) => {
					if (key.return) openAt(now.current)
					else {
						const move = key.upArrow
							? 'previous'
							: key.downArrow
								? 'next'
								: key.pageUp
									? 'previous-page'
									: key.pageDown
										? 'next-page'
										: key.home
											? 'first'
											: 'last'
						pick(moveSelection(now.current, files.length, move, height))
					}
				},
				onWheel: (rows) => pick(now.current + rows),
				onRow: (row) => {
					if (row < shown.items.length) openAt(shown.start + row)
				},
				rows:
					files.length === 0 ? (
						<Text color={theme.text.muted}>No files named in this conversation.</Text>
					) : (
						shown.items.map((file, i) => (
							<Box key={file.target} width={Math.max(1, columns - 2)} flexShrink={0}>
								<Text
									wrap="truncate-start"
									inverse={shown.start + i === selected}
									color={shown.start + i === selected ? theme.text.primary : theme.text.secondary}
								>
									{relative(pane.options.cwd, file.target)}
								</Text>
							</Box>
						))
					),
			}}
		/>
	)
}
