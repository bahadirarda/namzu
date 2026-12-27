/** `/statusline` and `/title`: tick what to show, order it, and see the line. */

import { Box, Text, useWindowSize } from 'ink'

import {
	type FooterFacts,
	type FooterSetupState,
	footerItemDescription,
	footerPreviewParts,
	visibleFooterEntries,
} from './footer-items.js'
import { fitHints } from './key-hints.js'
import { selectionWindow } from './selection-window.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

const NAME_WIDTH = 16

export function FooterSetupPanel({
	state,
	facts,
	preview,
	columns,
}: {
	state: FooterSetupState
	facts: FooterFacts
	/** The line as the surface would draw it from the given parts. */
	preview: (parts: ReturnType<typeof footerPreviewParts>, width: number) => string
	columns: number
}) {
	const terminal = useWindowSize()
	const width = Math.max(1, columns - 4)
	const rows = visibleFooterEntries(state)
	const pageSize = Math.max(3, Math.min(rows.length || 1, (terminal.rows ?? 24) - 12))
	const { start, items } = selectionWindow(rows, state.selected, pageSize)
	const parts = footerPreviewParts(state, facts)
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.default} paddingX={1}>
			<Text color={theme.accent.assistant} bold>
				{state.surface === 'status' ? 'Configure Status Line' : 'Configure Terminal Title'}
			</Text>
			<Text color={theme.text.muted}>
				{truncateChoiceText(
					`Select which items to display in the ${state.surface === 'status' ? 'status line' : 'terminal title'}.`,
					width,
				)}
			</Text>
			<Text color={state.query ? theme.text.primary : theme.text.muted}>
				{truncateChoiceText(`Search: ${state.query || 'Type to search'}`, width)}
			</Text>
			{items.length === 0 ? <Text color={theme.text.muted}>No matching items</Text> : null}
			{items.map((entry, index) => {
				const active = start + index === state.selected
				return (
					<Text key={entry.id} color={active ? theme.text.primary : theme.text.secondary}>
						{truncateChoiceText(
							`${active ? '›' : ' '} ${entry.on ? '[x]' : '[ ]'} ${entry.id.padEnd(NAME_WIDTH)}${footerItemDescription(entry.id, state.surface)}`,
							width,
						)}
					</Text>
				)
			})}
			<Box paddingTop={1}>
				<Text color={theme.text.secondary}>
					{parts.length > 0 ? truncateChoiceText(preview(parts, width), width) : ' '}
				</Text>
			</Box>
			<Text color={theme.text.muted}>
				{truncateChoiceText(
					fitHints(
						[
							{ text: 'space toggle', rank: 4 },
							...(state.query ? [] : [{ text: '←/→ reorder', rank: 2 }]),
							{ text: 'enter save', rank: 5 },
							{ text: 'esc cancel', rank: 3 },
						],
						width,
					),
					width,
				)}
			</Text>
		</Box>
	)
}
