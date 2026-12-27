/** `/config`: tabs, then one line per setting: its name, its value, what it is. */

import { Box, Text } from 'ink'

import {
	CONFIG_TABS,
	CONFIG_WINDOW,
	type ConfigRow,
	type ConfigScreenState,
	visibleConfigRows,
} from './config-flow.js'
import { fitHints } from './key-hints.js'
import { selectionWindow } from './selection-window.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

/** The name takes the columns up to 27, the value the next twenty. */
const LABEL = 25
const VALUE = 20
/** Where a description starts, and the least width worth giving it a column of its own. */
const DESCRIPTION_AT = 2 + LABEL + VALUE + 1
const DESCRIPTION_MIN = 45

const cell = (text: string, width: number): string =>
	truncateChoiceText(text, width - 1).padEnd(width)

export function ConfigScreen({
	rows,
	screen,
	columns,
	problem,
	notice,
}: {
	rows: readonly ConfigRow[]
	screen: ConfigScreenState
	columns: number
	/** Why the settings could not be read; said in place of the rows. */
	problem?: string
	/** What last happened on this screen, said in place of the line under its title. */
	notice?: string | undefined
}) {
	const width = Math.max(1, columns - 4)
	const shown = visibleConfigRows(rows, screen)
	const selected = Math.max(0, Math.min(screen.selected, shown.length - 1))
	const chosen = shown[selected]
	const beside = width - DESCRIPTION_AT >= DESCRIPTION_MIN
	const { start, items } = selectionWindow(shown, selected, CONFIG_WINDOW)
	const below = shown.length - start - items.length
	const described = (row: ConfigRow): string =>
		screen.query === null ? row.description : `${row.tab} · ${row.description}`
	const searching = screen.query !== null
	const hints = [
		...(searching ? [] : [{ text: '←/→ tabs', rank: 2 }]),
		...(searching ? [] : [{ text: '/ search', rank: 3 }]),
		{
			text:
				chosen?.action?.kind === 'switch'
					? 'enter toggle'
					: chosen?.action?.kind === 'test-notification'
						? 'enter send'
						: 'enter open',
			rank: 4,
		},
		{ text: searching ? 'esc clear search' : 'esc close', rank: 5 },
	]
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.default} paddingX={1}>
			<Text color={theme.accent.assistant} bold>
				Configuration
			</Text>
			<Text color={theme.text.muted}>
				{truncateChoiceText(notice ?? 'Changes save automatically', width)}
			</Text>
			<Box marginTop={1}>
				<Text wrap="truncate">
					{CONFIG_TABS.map((tab, index) => {
						const active = !searching && tab === screen.tab
						return (
							<Text
								key={tab}
								color={active ? theme.accent.assistant : theme.text.muted}
								bold={active}
							>
								{index === 0 ? '' : '   '}
								{tab}
							</Text>
						)
					})}
				</Text>
			</Box>
			<Box marginTop={1} flexDirection="column">
				{searching ? (
					<Text color={screen.query ? theme.text.primary : theme.text.muted} wrap="truncate">
						{`Search › ${screen.query || 'Type to search settings'}`}
					</Text>
				) : null}
				{start > 0 ? <Text color={theme.text.muted}>{`↑ ${start} more above`}</Text> : null}
				{items.map((row, index) => {
					const active = start + index === selected
					return (
						<Text key={`${row.tab}-${row.label}`} wrap="truncate">
							<Text color={active ? theme.text.primary : theme.text.secondary} bold={active}>
								{`${active ? '›' : ' '} ${cell(row.label, LABEL)}${
									beside ? cell(row.value, VALUE + 1) : truncateChoiceText(row.value, VALUE)
								}`}
							</Text>
							{beside ? (
								<Text color={theme.text.muted}>
									{truncateChoiceText(described(row), width - DESCRIPTION_AT)}
								</Text>
							) : null}
						</Text>
					)
				})}
				{below > 0 ? <Text color={theme.text.muted}>{`↓ ${below} more below`}</Text> : null}
				{shown.length === 0 ? (
					<Text color={theme.text.muted}>{problem ?? 'No matching settings'}</Text>
				) : null}
			</Box>
			{!beside && chosen ? (
				<Box marginTop={1}>
					<Text color={theme.text.muted}>{described(chosen)}</Text>
				</Box>
			) : null}
			<Box marginTop={1}>
				<Text color={theme.text.muted}>{fitHints(hints, width)}</Text>
			</Box>
		</Box>
	)
}
