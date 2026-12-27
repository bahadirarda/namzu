/** `/presets`: the saved slots and the keys that act on them. */

import { Box, Text } from 'ink'

import { fitHints } from './key-hints.js'
import { PRESET_SLOTS, type Presets, presetLabel } from './presets.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

export function PresetsPanel({ presets, columns }: { presets: Presets; columns: number }) {
	const width = Math.max(1, columns - 4)
	const saved = PRESET_SLOTS.flatMap((slot) => {
		const preset = presets.get(slot)
		return preset ? [{ slot, label: presetLabel(preset) }] : []
	})
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.default} paddingX={1}>
			<Text color={theme.accent.assistant} bold>
				Presets
			</Text>
			{saved.length === 0 ? (
				<Text color={theme.text.muted}>
					{truncateChoiceText('No presets saved. Press n to create one.', width)}
				</Text>
			) : (
				saved.map(({ slot, label }) => (
					<Box key={slot}>
						<Box width={3} flexShrink={0}>
							<Text color={theme.accent.user} bold>
								{slot}
							</Text>
						</Box>
						<Text>{truncateChoiceText(label, Math.max(1, width - 3))}</Text>
					</Box>
				))
			)}
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{truncateChoiceText(
						fitHints(
							[
								{ text: 'n new', rank: 4 },
								{ text: 'e edit', rank: 3 },
								{ text: 'd delete', rank: 2 },
								{ text: 'esc close', rank: 5 },
							],
							width,
						),
						width,
					)}
				</Text>
			</Box>
		</Box>
	)
}
