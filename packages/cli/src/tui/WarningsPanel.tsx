/** `/warnings`: the session's warnings, one at a time. */

import { Box, Text } from 'ink'

import { fitHints } from './key-hints.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'
import { WARNING_ROWS, type WarningsViewState, warningLines } from './warnings.js'

export function WarningsPanel({ view, columns }: { view: WarningsViewState; columns: number }) {
	const width = Math.max(1, columns - 4)
	const entry = view.entries[view.current]
	const lines = warningLines(view, width)
	const title = entry
		? `Warnings · ${view.current + 1} of ${view.entries.length} · ${entry.source}`
		: 'Warnings'
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.default} paddingX={1}>
			<Text color={theme.status.warn} bold>
				{truncateChoiceText(title, width)}
			</Text>
			<Box flexDirection="column" paddingTop={1}>
				{lines.slice(view.offset, view.offset + WARNING_ROWS).map((line, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a wrapped row has no identity beyond its position.
					<Text key={view.offset + index}>{line || ' '}</Text>
				))}
			</Box>
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{truncateChoiceText(
						fitHints(
							entry
								? [
										{ text: 'k keep & next', rank: 4 },
										{ text: 'esc dismiss & close', rank: 5 },
										{ text: 'ctrl+o copy', rank: 1 },
										{ text: '←/→ warning', rank: 3 },
										{ text: '↑↓ scroll', rank: 2 },
									]
								: [{ text: 'esc close', rank: 5 }],
							width,
						),
						width,
					)}
				</Text>
			</Box>
		</Box>
	)
}
