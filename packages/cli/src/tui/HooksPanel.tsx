/** `/hooks`: every hook with whether it is on, and what the chosen one is. */

import { Box, Text, useWindowSize } from 'ink'

import type { HookRow } from '../config/hooks-report.js'
import { type HooksListState, hookFixed, hookMark, waitingEntry } from './hooks-flow.js'
import { fitHints } from './key-hints.js'
import { selectionWindow } from './selection-window.js'
import { truncateChoiceText } from './terminal-choice-text.js'
import { terminalDisplayText } from './terminal-display.js'
import { theme } from './theme.js'

/** The most lines the chosen hook's command takes. */
const COMMAND_ROWS = 4
/** Lines of the notes under the list. */
const NOTE_ROWS = 6

function detailOf(row: HookRow): readonly (readonly [string, string])[] {
	const fixed = hookFixed(row)
	const trust =
		row.approval === undefined
			? undefined
			: row.approval.state === 'approved'
				? 'Trusted'
				: row.approval.state === 'off'
					? 'Turned off'
					: 'New or changed'
	return [
		['Event', row.eventWritten ?? row.event],
		['Matcher', row.matcher ?? '-'],
		...(row.condition ? [['If', row.condition] as const] : []),
		['Source', row.origin.label],
		['Command', row.runs],
		...(row.timeoutMs !== undefined
			? [['Timeout', `${Math.round(row.timeoutMs / 1000)}s`] as const]
			: []),
		...(trust ? [['Trust', trust] as const] : []),
		...(fixed ? [['', fixed] as const] : []),
	]
}

export function HooksPanel({ state, columns }: { state: HooksListState; columns: number }) {
	const terminal = useWindowSize()
	const width = Math.max(1, columns - 4)
	const row = state.rows[state.selected]
	// One that waits for a yes shows all of what it runs, and can be reviewed.
	const waiting = waitingEntry(state, row)
	const detail = row ? detailOf(row) : []
	const notes =
		state.notes.length > NOTE_ROWS
			? [
					...state.notes.slice(0, NOTE_ROWS - 1),
					`+${state.notes.length - NOTE_ROWS + 1} more lines`,
				]
			: state.notes
	const pageSize = Math.max(3, Math.min(10, (terminal.rows ?? 24) - 14 - notes.length))
	const { start, items } = selectionWindow(state.rows, state.selected, pageSize)
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.default} paddingX={1}>
			<Box justifyContent="space-between">
				<Text color={theme.accent.assistant} bold>
					Hooks
				</Text>
				<Text color={theme.text.muted}>
					{state.selected + 1}/{state.rows.length}
				</Text>
			</Box>
			<Text color={theme.text.muted}>
				{truncateChoiceText('Turn hooks on or off. Your changes are saved automatically.', width)}
			</Text>
			{items.map((each, index) => {
				const active = start + index === state.selected
				const mark = hookMark(each)
				const matcher = each.matcher ? ` · ${each.matcher}` : ''
				return (
					<Box key={`${each.id}-${start + index}`}>
						<Text color={active ? theme.text.primary : theme.text.secondary} bold={active}>
							{truncateChoiceText(
								`${active ? '›' : ' '} ${mark} ${each.event}${matcher}  ${each.runs}`,
								width,
							)}
						</Text>
					</Box>
				)
			})}
			<Box flexDirection="column" paddingTop={1}>
				{detail.map(([name, value]) => (
					<Text key={`${name}-${value}`} color={theme.text.secondary}>
						{/* The command is what the person decides about: it is shown whole. */}
						{name === 'Command'
							? waiting
								? `${name}: ${terminalDisplayText(waiting.runs)}`
								: `${name}: ${truncateChoiceText(value, width * COMMAND_ROWS)}`
							: truncateChoiceText(name ? `${name}: ${value}` : value, width)}
					</Text>
				))}
			</Box>
			{notes.length > 0 ? (
				<Box flexDirection="column" paddingTop={1}>
					{notes.map((line, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a note line has no identity beyond its position.
						<Text key={index} color={theme.text.muted}>
							{truncateChoiceText(line, width)}
						</Text>
					))}
				</Box>
			) : null}
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{truncateChoiceText(
						fitHints(
							[
								...(waiting
									? [{ text: 't review', rank: 4 }]
									: [{ text: 'space/enter toggle', rank: 4 }]),
								{ text: '↑↓ select', rank: 1 },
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
