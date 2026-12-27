/**
 * One new or changed hook or tool server of a trusted folder, before the session starts it.
 * The parent (App) owns the keys; this component only draws.
 */

import { relative } from 'node:path'

import { Box, Text, usePaste, useWindowSize } from 'ink'

import { folderEntryTitle } from '../config/folder-entries.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import { boxedContentWidth } from './key-hints.js'
import { wrapBalancedText } from './terminal-choice-text.js'
import { terminalDisplayText } from './terminal-display.js'
import { theme } from './theme.js'

export interface EntryReviewProps {
	readonly cwd: string
	readonly entry: JudgedProjectEntry
	/** 1-based. */
	readonly position: number
	readonly total: number
}

const PADDING_X = 2
/** Longer than this is cut, and said to be cut: the file holds the whole of it. */
const MAX_RUNS_CHARS = 600

const TITLE = 'This folder has something new or changed to run'
const COVERS =
	'It does not run until you say so. Your yes covers what is shown here, not the contents of a script it calls.'
export const ENTRY_REVIEW_KEYS = 'y run it · n not now · x turn it off · esc not now for all'

export function EntryReview({ cwd, entry, position, total }: EntryReviewProps) {
	const terminal = useWindowSize()
	// With no listener a paste reaches the key handler as typed keys, and could answer this.
	usePaste(() => {})
	const width = Math.max(8, boxedContentWidth(terminal.columns, PADDING_X))
	// What would hide or reorder the command is shown as its escape.
	const runs = terminalDisplayText(entry.runs)
	const cut = runs.length > MAX_RUNS_CHARS
	return (
		<Box
			flexDirection="column"
			borderStyle="round"
			borderColor={theme.status.warn}
			paddingX={PADDING_X}
			paddingY={1}
		>
			<Text color={theme.status.warn} bold>
				{TITLE}
			</Text>
			<Box marginTop={1} flexDirection="column">
				<Text color={theme.text.primary} bold>
					{`${position} of ${total} · ${folderEntryTitle(entry)}`}
				</Text>
				<Text color={theme.text.muted}>{`from ${relative(cwd, entry.file) || entry.file}`}</Text>
			</Box>
			<Box marginTop={1} flexDirection="column">
				<Text color={theme.accent.user} wrap="wrap">
					{cut ? `${runs.slice(0, MAX_RUNS_CHARS)}…` : runs}
				</Text>
				{cut ? (
					<Text color={theme.text.muted}>Cut here. Read the file before you say yes.</Text>
				) : null}
			</Box>
			<Box marginTop={1} flexDirection="column">
				{wrapBalancedText(COVERS, width).map((line) => (
					<Text key={line} color={theme.text.secondary}>
						{line}
					</Text>
				))}
			</Box>
			<Box marginTop={1}>
				<Text color={theme.text.muted}>{ENTRY_REVIEW_KEYS}</Text>
			</Box>
		</Box>
	)
}
