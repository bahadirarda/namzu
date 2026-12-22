/**
 * `/schedule`: the jobs as a list to move through, one job's details, its runs and what can be
 * changed. Draws only; App owns the keys (`schedule/screen.ts`) and carries out what they ask.
 */

import { Box, Text, useWindowSize } from 'ink'

import { wrapExact } from './SaveSkillOverlay.js'
import { fitHints } from './key-hints.js'
import {
	SCREEN_GROUPS,
	type ScheduleScreenState,
	type ScreenGroup,
	type ScreenJob,
	editFields,
	screenJob,
} from './schedule/screen.js'
import { selectionWindow } from './selection-window.js'
import { truncateChoiceText, wrapChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'

export interface ScheduleScreenProps {
	readonly state: ScheduleScreenState
	/** Width left by the parent after its own margin. */
	readonly columns: number
	/** The conversation's model, which the edit view can give a job. */
	readonly model?: string
}

/** The most lines an answer or a question takes. */
const NOTICE_ROWS = 4

/** The width the screen's lines have, and the rows its list, text or runs may take. */
function measure(state: ScheduleScreenState, columns: number, terminalRows: number) {
	const width = Math.max(20, columns - 2)
	const notice = state.asking?.question ?? state.notice
	const noticeLines = notice ? wrapChoiceText(notice, width) : []
	// What the screen's own lines leave of the terminal, less what a long answer takes.
	const room = Math.max(
		3,
		terminalRows - 12 - Math.max(0, Math.min(noticeLines.length, NOTICE_ROWS) - 1),
	)
	return { width, noticeLines, room }
}

/** The details keep their columns and their lines; a row that goes on is marked. */
function wrapDetail(lines: readonly string[], width: number) {
	return lines.flatMap((line) => wrapExact(line, width - 2))
}

/** How many rows a page key moves, and how far the details scroll. */
export function scheduleScreenBounds(
	state: ScheduleScreenState,
	columns: number,
	terminalRows: number,
): { page: number; maxScroll: number } {
	const { width, room } = measure(state, columns, terminalRows)
	// Two of the rows say that there is more above and below.
	const page = Math.max(1, room - 2)
	return { page, maxScroll: Math.max(0, wrapDetail(state.detail, width).length - page) }
}

type ListRow =
	| { readonly kind: 'group'; readonly group: ScreenGroup; readonly title: string }
	| { readonly kind: 'job'; readonly entry: ScreenJob }

function listRows(jobs: readonly ScreenJob[]): ListRow[] {
	return SCREEN_GROUPS.flatMap(({ group, title }): ListRow[] => {
		const inGroup = jobs.filter((job) => job.group === group)
		return inGroup.length === 0
			? []
			: [
					{ kind: 'group', group, title },
					...inGroup.map((entry): ListRow => ({ kind: 'job', entry })),
				]
	})
}

/** The keys that do something on this job, the most wanted ones ranked to stay on a narrow screen. */
function actionHints(entry: ScreenJob | undefined) {
	if (!entry) return []
	const on = entry.job.state === 'active'
	return [
		...(entry.needsConfirm ? [{ text: 'c confirm', rank: 6 }] : []),
		...(entry.held
			? [
					{ text: 'a apply held change', short: 'a apply', rank: 5 },
					{ text: 'x drop it', rank: 2 },
				]
			: []),
		{ text: `space switch ${on ? 'off' : 'on'}`, short: `space ${on ? 'off' : 'on'}`, rank: 4 },
		{ text: 'r run now', short: 'r run', rank: 4 },
		{ text: 'o open run', short: 'o open', rank: entry.state.activeRun ? 5 : 3 },
		{ text: 'h history', rank: 3 },
		{ text: 'e edit', rank: 3 },
		{ text: 'd remove', rank: 2 },
	]
}

/** The keys of the view: what acts on the job, then how to move about and leave. */
function hintLines(state: ScheduleScreenState, entry: ScreenJob | undefined, width: number) {
	const view = state.view
	const [actions, moving] =
		view.kind === 'list'
			? [
					actionHints(entry),
					[
						{ text: '↑/↓ select', rank: 3 },
						{ text: 'enter details', rank: 4 },
						{ text: 'esc close', rank: 5 },
					],
				]
			: view.kind === 'detail'
				? [
						actionHints(entry),
						[
							{ text: '↑/↓ scroll', rank: 3 },
							{ text: 'esc back', rank: 5 },
						],
					]
				: view.kind === 'history'
					? [
							[{ text: 'enter open run', rank: 5 }],
							[
								{ text: '↑/↓ select', rank: 3 },
								{ text: 'esc back', rank: 5 },
							],
						]
					: [
							[
								{ text: 'enter change', rank: 5 },
								...(entry?.state.activeRun ? [{ text: 't now or after the run', rank: 4 }] : []),
							],
							[
								{ text: '↑/↓ select', rank: 3 },
								{ text: 'esc back', rank: 5 },
							],
						]
	return [actions, moving].map((hints) => fitHints(hints ?? [], width))
}

export function ScheduleScreen({ state, columns, model }: ScheduleScreenProps) {
	const terminal = useWindowSize()
	const { width, noticeLines, room } = measure(state, columns, terminal.rows)
	const view = state.view
	const entry = screenJob(state)
	const name = entry?.job.name ?? ''
	const title =
		view.kind === 'list'
			? 'Scheduled tasks'
			: view.kind === 'detail'
				? name
				: view.kind === 'history'
					? `${name} · runs`
					: `${name} · change`
	const [actions, moving] = hintLines(state, entry, width)

	return (
		<Box flexDirection="column" paddingX={1}>
			<Text color={theme.accent.assistant} bold>
				{truncateChoiceText(title, width)}
			</Text>
			<Text color={theme.text.muted}>{truncateChoiceText(state.scheduler ?? ' ', width)}</Text>
			{state.problems.slice(0, 2).map((problem) => (
				<Text key={problem} color={theme.status.warn}>
					{truncateChoiceText(problem, width)}
				</Text>
			))}
			<Box flexDirection="column" marginTop={1}>
				{view.kind === 'list' ? <ListView state={state} width={width} rows={room} /> : null}
				{view.kind === 'detail' ? (
					<DetailView lines={state.detail} scroll={view.scroll} width={width} rows={room} />
				) : null}
				{view.kind === 'history' ? (
					<HistoryView state={state} cursor={view.cursor} width={width} rows={room} />
				) : null}
				{view.kind === 'edit' && entry ? (
					<Box flexDirection="column">
						{entry.state.activeRun ? (
							<Text color={theme.status.warn}>
								{truncateChoiceText(
									view.hold
										? 'A run is in progress: the change is held until it ends (t changes that).'
										: 'A run is in progress: the change counts from the next run (t holds it instead).',
									width,
								)}
							</Text>
						) : null}
						{editFields(entry, model).map((field, index) => (
							<Text
								key={field.field}
								color={index === view.cursor ? theme.text.primary : theme.text.secondary}
								bold={index === view.cursor}
								wrap="truncate-end"
							>
								{truncateChoiceText(`${index === view.cursor ? '❯' : ' '} ${field.label}`, width)}
							</Text>
						))}
						<Text color={theme.text.muted}>
							{truncateChoiceText('Each change is shown to you before it is saved.', width)}
						</Text>
					</Box>
				) : null}
			</Box>
			<Box flexDirection="column" marginTop={1}>
				{noticeLines.slice(0, NOTICE_ROWS).map((line, index) => (
					<Text
						// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional.
						key={index}
						color={state.asking ? theme.status.warn : theme.text.secondary}
					>
						{index === NOTICE_ROWS - 1 && noticeLines.length > NOTICE_ROWS
							? truncateChoiceText(`${line} …`, width)
							: line}
					</Text>
				))}
			</Box>
			<Text color={theme.text.muted}>{actions || ' '}</Text>
			<Text color={theme.text.muted}>{moving}</Text>
		</Box>
	)
}

function ListView({
	state,
	width,
	rows,
}: {
	readonly state: ScheduleScreenState
	readonly width: number
	readonly rows: number
}) {
	if (state.jobs.length === 0)
		return (
			<Text color={theme.text.muted}>
				{truncateChoiceText(
					'No scheduled tasks. Ask for one (“run this every night at 3”), or /schedule add.',
					width,
				)}
			</Text>
		)
	const all = listRows(state.jobs)
	const selected = Math.max(
		0,
		all.findIndex((row) => row.kind === 'job' && row.entry.key === state.selected),
	)
	// Two rows are kept for the lines that say there is more.
	const { start, items } = selectionWindow(all, selected, Math.max(1, rows - 2))
	const after = Math.max(0, all.length - start - items.length)
	const nameWidth = Math.min(
		Math.max(...state.jobs.map((job) => job.job.name.length + (job.at.service?.length ?? -1) + 1)),
		Math.max(12, Math.floor(width * 0.35)),
	)
	const statusWidth = Math.min(
		Math.max(...state.jobs.map((job) => job.status.length)),
		Math.max(12, Math.floor(width * 0.35)),
	)
	const cell = (text: string, size: number) => {
		const cut = truncateChoiceText(text, size)
		return `${cut}${' '.repeat(Math.max(0, size - cut.length))}`
	}
	return (
		<Box flexDirection="column">
			{start > 0 ? <Text color={theme.text.muted}>{`  ↑ ${start} more`}</Text> : null}
			{items.map((row) => {
				if (row.kind === 'group')
					return (
						<Text key={row.group} color={theme.text.muted} bold>
							{row.title}
						</Text>
					)
				const job = row.entry
				const active = job.key === state.selected
				const label = job.at.service ? `${job.job.name}@${job.at.service}` : job.job.name
				const rest = Math.max(0, width - nameWidth - statusWidth - 6)
				return (
					<Text key={job.key} wrap="truncate-end">
						<Text color={active ? theme.accent.assistant : theme.text.muted}>
							{active ? '❯ ' : '  '}
						</Text>
						<Text color={active ? theme.text.primary : theme.text.secondary} bold={active}>
							{cell(label, nameWidth)}
						</Text>
						<Text color={job.group === 'needs' ? theme.status.warn : theme.text.secondary}>
							{`  ${cell(job.status, statusWidth)}`}
						</Text>
						<Text color={theme.text.muted}>{`  ${truncateChoiceText(job.when, rest)}`}</Text>
					</Text>
				)
			})}
			{after > 0 ? <Text color={theme.text.muted}>{`  ↓ ${after} more`}</Text> : null}
		</Box>
	)
}

function DetailView({
	lines,
	scroll,
	width,
	rows,
}: {
	readonly lines: readonly string[]
	readonly scroll: number
	readonly width: number
	readonly rows: number
}) {
	const wrapped = wrapDetail(lines, width)
	const window = Math.max(1, rows - 2)
	const top = Math.min(scroll, Math.max(0, wrapped.length - window))
	const after = Math.max(0, wrapped.length - top - window)
	return (
		<Box flexDirection="column">
			<Text color={theme.text.muted}>{top > 0 ? `  ↑ ${top} more` : ' '}</Text>
			{wrapped.slice(top, top + window).map((row, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional.
				<Text key={top + index} color={theme.text.secondary} wrap="truncate-end">
					<Text color={theme.text.muted}>{row.continued ? '┆ ' : '  '}</Text>
					{row.text || ' '}
				</Text>
			))}
			<Text color={theme.text.muted}>{after > 0 ? `  ↓ ${after} more` : ' '}</Text>
		</Box>
	)
}

function HistoryView({
	state,
	cursor,
	width,
	rows,
}: {
	readonly state: ScheduleScreenState
	readonly cursor: number
	readonly width: number
	readonly rows: number
}) {
	if (state.history.length === 0) return <Text color={theme.text.muted}>No runs yet.</Text>
	// The chosen entry's reason and command are shown whole under the list.
	const under = (state.history[cursor]?.lines.slice(1) ?? []).flatMap((line) =>
		wrapChoiceText(line, width - 4),
	)
	const first = wrapChoiceText(state.history[cursor]?.lines[0] ?? '', width - 4).slice(1)
	const extra = [...first, ...under].slice(0, Math.max(2, Math.floor(rows / 2)))
	const { start, items } = selectionWindow(
		state.history,
		cursor,
		Math.max(1, rows - extra.length - 2),
	)
	const after = Math.max(0, state.history.length - start - items.length)
	return (
		<Box flexDirection="column">
			{start > 0 ? <Text color={theme.text.muted}>{`  ↑ ${start} newer`}</Text> : null}
			{items.map((entry, offset) => {
				const index = start + offset
				const active = index === cursor
				return (
					<Box key={index} flexDirection="column">
						<Text
							color={active ? theme.text.primary : theme.text.secondary}
							bold={active}
							wrap="truncate-end"
						>
							{truncateChoiceText(`${active ? '❯' : ' '} ${entry.lines[0] ?? ''}`, width)}
						</Text>
						{active
							? extra.map((line, at) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional.
									<Text key={at} color={theme.text.muted}>{`    ${line}`}</Text>
								))
							: null}
					</Box>
				)
			})}
			{after > 0 ? <Text color={theme.text.muted}>{`  ↓ ${after} older`}</Text> : null}
		</Box>
	)
}
