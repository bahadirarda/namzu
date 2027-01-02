/**
 * What the side pane shows: a file, the files to choose from, or the changes of the working folder.
 * The rules are in `side-pane.ts`, which loads this file when a pane first opens.
 */

import { relative } from 'node:path'
import { Box, Text } from 'ink'
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'

import { grammarVersion, subscribeGrammars } from '../code-highlight.js'
import type { FileLink } from '../links.js'
import { moveSelection, selectionWindow } from '../selection-window.js'
import { useThemeEpoch } from '../theme-store.js'
import { rowTints, theme } from '../theme.js'
import { ChangesPane } from './ChangesPane.js'
import { CHROME_ROWS, PaneFrame, type SidePaneViewProps } from './PaneFrame.js'
import { type PaneFile, followPaneFile } from './file.js'
import { namedFiles } from './named-files.js'
import type { PaneReading } from './side-pane.js'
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

export function SidePaneView(props: SidePaneViewProps) {
	const { pane } = props
	if (!pane.state) return null
	const { content, reading } = pane.state
	if (content.kind === 'changes')
		return <ChangesPane {...props} changes={content.changes} reading={reading} />
	return content.kind === 'file' ? (
		<FilePane key={content.link.target} {...props} link={content.link} reading={reading} />
	) : (
		<FilesPane {...props} reading={reading} />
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
