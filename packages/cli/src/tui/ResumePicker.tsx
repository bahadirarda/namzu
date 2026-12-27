/**
 * `/resume` picker — a list of recent conversations in this folder (from
 * the SDK session store). Presentational; App owns ↑/↓/enter/esc and the
 * selected index.
 */

import { Box, Text, useStdout } from 'ink'

import { pullRequestLabel } from '../integrations/github/pull-request.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import {
	type ConversationOrder,
	type RecentConversation,
	orderedAt,
} from '../integrations/sessions/store.js'
import { boxedHintWidth, fitHints } from './key-hints.js'
import { homePath, plural } from './person-terms.js'
import {
	type ResumeScope,
	distinguishingTails,
	openingLines,
	resumeScopeLabel,
} from './resume-picker-state.js'
import { SELECTION_WINDOW_SIZE, selectionWindow } from './selection-window.js'
import { theme } from './theme.js'

export interface ResumePickerProps {
	readonly conversations: readonly RecentConversation[]
	readonly selected: number
	readonly mode?: 'resume' | 'restore'
	/** What the person has typed to narrow the list. */
	readonly query?: string
	/** Which conversations are listed; the folder switch is offered only in `resume`. */
	readonly scope?: ResumeScope
	/** The time the list is ordered by, or `null` where the order cannot be changed. */
	readonly order?: ConversationOrder | null
	/** The name being typed for the selected conversation, or `null` when not renaming. */
	readonly renaming?: string | null
	/** A short plain line under the list, such as why Enter did nothing. */
	readonly notice?: string
	/** By conversation id, the line in which the typed words were found. */
	readonly matches?: ReadonlyMap<string, string>
	/** What the search is doing, or could not cover. */
	readonly searching?: string
	/** Matches may still arrive. */
	readonly pending?: boolean
	/** The selected conversation is about to be deleted and needs a second key. */
	readonly confirmingDelete?: boolean
}

export function ResumePicker({
	conversations,
	selected,
	mode = 'resume',
	query = '',
	scope = 'folder',
	order = null,
	renaming = null,
	notice,
	matches,
	searching,
	pending = false,
	confirmingDelete = false,
}: ResumePickerProps) {
	const { stdout } = useStdout()
	const rows = stdout.rows ?? 24
	const showPreview = rows >= 20
	// Fewer rows on a short terminal, so the highlighted one stays on screen above the hints.
	const { start, items: visible } = selectionWindow(
		conversations,
		selected,
		Math.max(3, Math.min(SELECTION_WINDOW_SIZE, rows - (showPreview ? 17 : 11))),
	)
	const tails = distinguishingTails(conversations)
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.focus} paddingX={1}>
			<Box justifyContent="space-between">
				<Text color={theme.accent.user} bold>
					{mode === 'restore' ? 'Restore an archived conversation' : 'Resume a conversation'}
				</Text>
				<Text color={theme.text.muted}>
					{`${conversations.length === 0 ? 0 : selected + 1}/${conversations.length}`}
				</Text>
			</Box>
			{renaming !== null ? (
				<Text color={theme.text.primary} wrap="truncate-end">
					<Text color={theme.accent.user}>Name: </Text>
					{renaming}
					<Text color={theme.text.muted}>▏</Text>
				</Text>
			) : (
				<Text color={theme.text.primary} wrap="truncate-end">
					<Text color={theme.accent.user}>Search: </Text>
					{query.length > 0 ? (
						<>
							{query}
							<Text color={theme.text.muted}>▏</Text>
						</>
					) : (
						<Text color={theme.text.muted}>type to search</Text>
					)}
				</Text>
			)}
			{(mode === 'resume' || order !== null) && (
				<Text color={theme.text.muted} wrap="truncate-end">
					{mode === 'resume' ? resumeScopeLabel(scope) : null}
					{mode === 'resume' && order !== null ? ' · ' : null}
					{order !== null ? (
						<>
							Sort: <SortValue label="Updated" active={order === 'updated'} />{' '}
							<SortValue label="Created" active={order === 'created'} />
						</>
					) : null}
				</Text>
			)}
			{conversations.length === 0 && (
				<Box paddingTop={1}>
					<Text color={theme.text.secondary}>
						{pending
							? (searching ?? 'Searching…')
							: query.length > 0
								? 'No conversation matches.'
								: 'No conversations to show.'}
					</Text>
				</Box>
			)}
			<Box flexDirection="column" paddingTop={1}>
				{visible.map((c, visibleIndex) => {
					const index = start + visibleIndex
					return (
						<Box key={c.id}>
							<Box width={2} flexShrink={0}>
								<Text color={theme.accent.user}>{index === selected ? '›' : ' '}</Text>
							</Box>
							<Box flexGrow={1} flexShrink={1} minWidth={0}>
								<Text
									color={index === selected ? theme.text.primary : theme.text.secondary}
									bold={index === selected}
									wrap="truncate-end"
								>
									{/*
									 * A named row is quoted; a derived one is not. The two
									 * carry different promises — a name keeps meaning what
									 * it meant, and an opening message stops describing a
									 * conversation as soon as the work moves on from it —
									 * and without the mark they are one column of text
									 * that reads as if every row were chosen.
									 */}
									{c.named
										? `"${displayConversationTitle(c.title)}"`
										: displayConversationTitle(c.title)}
									{tails.has(c.id) && <Text color={theme.text.muted}> · {tails.get(c.id)}</Text>}
								</Text>
							</Box>
							{c.pr !== undefined && (
								<Text color={theme.text.muted}> {pullRequestLabel(c.pr)}</Text>
							)}
							{c.folder !== undefined && <Text color={theme.text.muted}> {c.folder}</Text>}
							<Text color={theme.text.muted}>
								{' '}
								{relativeTime(orderedAt(c, order ?? 'updated'))}
							</Text>
						</Box>
					)
				})}
			</Box>
			{matches?.get(conversations[selected]?.id ?? '') ? (
				<Box paddingTop={1}>
					<Text color={theme.text.secondary} wrap="truncate-end">
						Found: {matches.get(conversations[selected]?.id ?? '')}
					</Text>
				</Box>
			) : null}
			{showPreview && conversations[selected] && (
				<Box flexDirection="column" paddingTop={1}>
					{openingLines(conversations[selected]?.firstPrompt).map((line, lineIndex) => (
						<Text
							// biome-ignore lint/suspicious/noArrayIndexKey: the lines are a fixed prefix of one prompt
							key={lineIndex}
							color={theme.text.secondary}
							wrap="truncate-end"
						>
							{lineIndex === 0 ? `Started with: ${line}` : `              ${line}`}
						</Text>
					))}
					<Text color={theme.text.secondary} wrap="truncate-end">
						{conversations[selected]?.preview
							? `Last prompt: ${conversations[selected]?.preview}`
							: 'No saved prompt.'}
					</Text>
					<Text color={theme.text.muted} wrap="truncate-end">
						{plural(conversations[selected]?.count ?? 0, 'message')}
					</Text>
				</Box>
			)}
			{searching !== undefined && (conversations.length > 0 || !pending) && (
				<Text color={theme.text.muted}>{searching}</Text>
			)}
			{confirmingDelete && conversations[selected] && (
				<Text color={theme.status.warn} wrap="wrap">
					Delete “{displayConversationTitle(conversations[selected]?.title ?? '')}” for good? Its
					messages and saved file history, and those of its threads and agents, are removed from
					this computer. What you typed stays in the up-arrow history. Press ctrl+x again to delete;
					any other key keeps it.
				</Text>
			)}
			{notice !== undefined && (
				<Text color={theme.status.warn} wrap="wrap">
					{notice}
				</Text>
			)}
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{fitHints(
						renaming !== null
							? [
									{ text: 'enter save', rank: 5 },
									{ text: 'esc cancel', short: 'esc', rank: 5 },
								]
							: [
									{ text: '↑↓ select', rank: 5 },
									{ text: `enter ${mode}`, rank: 5 },
									...(mode === 'resume'
										? [
												{
													text: scope === 'all' ? 'ctrl+a this folder' : 'ctrl+a all folders',
													short: 'ctrl+a',
													rank: 3,
												},
												// Outlasts the folder switch in a narrow terminal, and is never
												// cut down to a bare key: "ctrl+r" alone does not say what it does.
												{ text: 'ctrl+r rename', short: 'ctrl+r name', rank: 4 },
											]
										: []),
									{ text: 'ctrl+x delete', short: 'ctrl+x del', rank: 4 },
									{ text: 'PgUp/PgDn jump', rank: 1 },
									{ text: 'Home/End', rank: 1 },
									{ text: 'esc cancel', short: 'esc', rank: 5 },
								],
						boxedHintWidth(stdout.columns),
					)}
				</Text>
			</Box>
			{renaming === null && (
				// What can be done with the highlighted row without opening it, on a line of its own.
				<Text color={theme.text.muted}>
					{fitHints(
						[
							{ text: 'ctrl+t transcript', short: 'ctrl+t preview', rank: 4 },
							...(mode === 'resume'
								? [
										{ text: 'ctrl+o fork', rank: 3 },
										{ text: 'ctrl+g archive', short: 'ctrl+g arch', rank: 3 },
									]
								: []),
							...(order !== null ? [{ text: '←→ sort', rank: 2 }] : []),
						],
						boxedHintWidth(stdout.columns),
					)}
				</Text>
			)}
		</Box>
	)
}

/**
 * Enter on a conversation of another folder: which folder it continues in. Its own folder moves the
 * session there; this folder copies the conversation here. The last two also remember the answer
 * (`tui.resumeFolder`).
 */
export function FolderChoice({
	title,
	theirs,
	here,
	selected,
	fork,
}: {
	readonly title: string
	/** A copy is being made: it is the copy that goes to the folder chosen. */
	readonly fork: boolean
	/** The conversation's folder. */
	readonly theirs: string
	/** The session's folder. */
	readonly here: string
	readonly selected: number
}) {
	const { stdout } = useStdout()
	const options = [
		`Continue in its folder (${homePath(theirs)})`,
		`Continue in this folder (${homePath(here)})`,
		'Always continue in a conversation’s own folder',
		'Always continue in the current folder',
	]
	return (
		<Box flexDirection="column" borderStyle="round" borderColor={theme.border.focus} paddingX={1}>
			<Text color={theme.accent.user} bold wrap="truncate-end">
				Which folder should {fork ? 'the fork of ' : ''}“{displayConversationTitle(title)}” continue
				in?
			</Text>
			<Box flexDirection="column" paddingTop={1}>
				{options.map((option, index) => (
					<Box key={option}>
						<Box width={2} flexShrink={0}>
							<Text color={theme.accent.user}>{index === selected ? '›' : ' '}</Text>
						</Box>
						<Text
							color={index === selected ? theme.text.primary : theme.text.secondary}
							bold={index === selected}
							wrap="truncate-middle"
						>
							{index + 1}. {option}
						</Text>
					</Box>
				))}
			</Box>
			<Box paddingTop={1}>
				<Text color={theme.text.muted}>
					{fitHints(
						[
							{ text: '↑↓ select', rank: 3 },
							{ text: 'enter continue', short: 'enter', rank: 5 },
							{ text: 'esc its folder', short: 'esc', rank: 4 },
							{ text: 'ctrl+c back', rank: 2 },
						],
						boxedHintWidth(stdout.columns),
					)}
				</Text>
			</Box>
		</Box>
	)
}

/** One of the two orders, the one in force standing out without relying on colour alone. */
function SortValue({ label, active }: { readonly label: string; readonly active: boolean }) {
	return (
		<Text color={active ? theme.text.primary : theme.text.muted} bold={active} underline={active}>
			{label}
		</Text>
	)
}

function relativeTime(iso: string): string {
	const then = Date.parse(iso)
	if (Number.isNaN(then)) return ''
	const mins = Math.round((Date.now() - then) / 60000)
	if (mins < 1) return 'just now'
	if (mins < 60) return `${mins}m ago`
	const hours = Math.round(mins / 60)
	if (hours < 24) return `${hours}h ago`
	return `${Math.round(hours / 24)}d ago`
}
