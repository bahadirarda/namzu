/**
 * A `!` command while it runs: its name, the last lines it printed, and the key
 * that stops it. It sits in the live region, apart from the transcript, so a
 * reply can be written beside it; the finished command becomes a row there.
 */

import { Box, Text } from 'ink'

import { SHELL_RESULT_INDENT } from './Transcript.js'
import { SYSTEM_ROW_GLYPH } from './system-rows.js'
import { terminalDisplayText } from './terminal-display.js'
import { theme } from './theme.js'

/** Output lines shown under a running command. */
export const SHELL_RUNNING_LINES = 5

export interface ShellRunningView {
	readonly command: string
	/** The last lines printed, oldest first. */
	readonly lines: readonly string[]
	/** How many lines came before them. */
	readonly earlier: number
	/** It was started in another conversation than the one on screen. */
	readonly elsewhere?: true
}

/** What is shown of the output so far; a line redrawn with `\r` shows as it stands now. */
export function shellRunningView(
	command: string,
	output: string,
	lineBreaks: number,
): ShellRunningView {
	const body = output.replace(/\n$/u, '')
	if (body.length === 0) return { command, lines: [], earlier: 0 }
	const lines = body
		.split('\n')
		.slice(-SHELL_RUNNING_LINES)
		.map((line) => line.split('\r').filter(Boolean).at(-1) ?? '')
	const printed = lineBreaks + (output.endsWith('\n') ? 0 : 1)
	return { command, lines, earlier: Math.max(0, printed - lines.length) }
}

/** The rows the block takes, for the live region's height. */
export function shellRunningRows(view: ShellRunningView | null): number {
	if (!view) return 0
	// The blank line above, the name, the lines, the "earlier" line and the key.
	return 3 + view.lines.length + (view.earlier > 0 ? 1 : 0)
}

export function ShellRunning({
	view,
	replyRunning,
}: {
	readonly view: ShellRunningView
	/** A reply is running beside it, and the stop key goes to that first. */
	readonly replyRunning: boolean
}) {
	const name = view.command.trim().split('\n')[0] ?? ''
	return (
		<Box flexDirection="column" marginTop={1}>
			<Text wrap="truncate-end">
				<Text color={theme.accent.shellMode}>{SYSTEM_ROW_GLYPH} </Text>
				Running {terminalDisplayText(name)}
				{view.elsewhere ? (
					<Text color={theme.text.muted}> · in the conversation you left</Text>
				) : null}
			</Text>
			<Box flexDirection="column" paddingLeft={SHELL_RESULT_INDENT}>
				{view.earlier > 0 ? (
					<Text color={theme.text.muted} wrap="truncate-end">
						… +{view.earlier} earlier {view.earlier === 1 ? 'line' : 'lines'}
					</Text>
				) : null}
				{view.lines.map((line, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the lines have no state of their own.
					<Text key={index} wrap="truncate-end">
						{terminalDisplayText(line) || ' '}
					</Text>
				))}
				<Text color={theme.text.muted} wrap="truncate-end">
					{replyRunning ? 'esc stops the reply first, then this command' : 'esc to stop'}
				</Text>
			</Box>
		</Box>
	)
}
