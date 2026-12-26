/**
 * The keys, shown under the empty box by `?`: the list `/help keys` prints, laid
 * out to the width, and cut to what the screen can hold with the way to see the rest.
 */

import { Box, Text } from 'ink'
import { useMemo } from 'react'
import { keysHelpGroups } from './keymap.js'
import { wrapChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

interface Line {
	readonly key?: string
	readonly text: string
	readonly title?: boolean
}

/** Rows the box, the footer and the panel's own last lines keep for themselves. */
const FURNITURE_ROWS = 10
const MIN_ROWS = 4
/** Under this, a description goes on its own line, below its keys. */
const MIN_DESCRIPTION = 24

export function shortcutLines(width: number): readonly Line[] {
	const lines: Line[] = [{ text: 'Keyboard shortcuts', title: true }]
	for (const group of keysHelpGroups()) {
		lines.push({ text: '' }, { text: group.title, title: true })
		const column = Math.max(...group.rows.map((row) => row.keys.length))
		const beside = width - column - 4
		for (const row of group.rows) {
			if (beside >= MIN_DESCRIPTION) {
				wrapChoiceText(row.help, beside).forEach((text, at) => {
					lines.push({ key: `  ${(at === 0 ? row.keys : '').padEnd(column)}  `, text })
				})
				continue
			}
			lines.push({ key: `  ${row.keys}`, text: '' })
			for (const text of wrapChoiceText(row.help, Math.max(1, width - 4)))
				lines.push({ key: '    ', text })
		}
	}
	return lines
}

export function ShortcutPanel({ columns, rows }: { columns: number; rows: number }) {
	const width = Math.max(1, columns - 2)
	const lines = useMemo(() => shortcutLines(width), [width])
	const room = Math.max(MIN_ROWS, rows - FURNITURE_ROWS)
	const cut = lines.length > room
	const shown = cut ? lines.slice(0, room - 1) : lines
	return (
		<Box flexDirection="column" paddingTop={1}>
			{shown.map((line, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, redrawn whole
				<Text key={at} wrap="truncate-end">
					{line.key === undefined ? null : <Text color={theme.accent.tool}>{line.key}</Text>}
					{line.title ? (
						<Text color={theme.text.primary} bold>
							{line.text}
						</Text>
					) : (
						<Text color={theme.text.secondary}>{line.text || ' '}</Text>
					)}
				</Text>
			))}
			{cut ? (
				<Text color={theme.text.muted} wrap="truncate-end">
					… /help keys lists them all
				</Text>
			) : null}
			<Text color={theme.text.muted} wrap="truncate-end">
				Change these with /keybindings. · ? / Esc close
			</Text>
		</Box>
	)
}
