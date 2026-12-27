/** The screen that takes a new key for one action. */

import { Box, Text } from 'ink'

import type { KeymapPickerState } from './keymap-flow.js'
import { keysSummary } from './keymap-flow.js'
import { ACTIONS, keyLabel, keysOf } from './keymap.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

export function KeymapCapture({
	picker,
	columns,
}: {
	picker: Extract<KeymapPickerState, { kind: 'keymap-capture' }>
	columns: number
}) {
	const width = Math.max(1, columns - 4)
	const spec = ACTIONS.find((each) => each.id === picker.id)
	const instruction = !picker.chord
		? 'Press the new key now. Esc cancels.'
		: picker.first === undefined
			? 'Press the first key, then the second. Esc cancels.'
			: `First key: ${keyLabel(picker.first)}. Press the second key. Esc cancels.`
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.focus} paddingX={1}>
			<Text color={theme.accent.assistant} bold>
				Remap Shortcut
			</Text>
			<Text>
				<Text color={theme.text.muted}>Action: </Text>
				{truncateChoiceText(spec?.help ?? picker.id, Math.max(1, width - 8))}
			</Text>
			<Text color={theme.text.muted}>
				{truncateChoiceText(`  ${spec?.context ?? ''}.${picker.id}`, width)}
			</Text>
			<Text>
				<Text color={theme.text.muted}>Current: </Text>
				{truncateChoiceText(keysSummary(keysOf(picker.id)), Math.max(1, width - 9))}
			</Text>
			<Box paddingTop={1}>
				<Text>{instruction}</Text>
			</Box>
			{picker.error !== undefined ? (
				<Box paddingTop={1}>
					<Text color={theme.status.warn}>Error: {picker.error}</Text>
				</Box>
			) : null}
		</Box>
	)
}
