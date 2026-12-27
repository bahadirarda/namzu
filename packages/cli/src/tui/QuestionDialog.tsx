/**
 * The card for an `ask_user_question` call: one question or several.
 *
 * A tab for each question, with a mark
 * on the ones answered, then a review tab that lists the answers and submits
 * them together. A single choice moves on to the next question as soon as it
 * is chosen; a multiple choice is toggled and moved on from by its last row.
 * "Other" is typed in place, wrapped at the card's width with a cursor that
 * moves, so a long answer is readable whole before it is sent; typing on any
 * option opens it with what was typed. A single choice also offers "Chat about
 * this", which hands the question back to the model to talk over without
 * answering it. Esc skips the whole call (nothing is answered, nothing is
 * assumed) and hands the words typed on the card to the message box, Ctrl+C
 * stops the turn.
 *
 * It owns its keys while it is up, as the other overlays do.
 */

import { Box, type Key, Text, useWindowSize } from 'ink'
import { useRef, useState } from 'react'
import { useInput } from './held-keys.js'

import {
	CROSS_PROVIDER_QUESTION_ID,
	FAST_MODEL_QUESTION_ID,
} from '../integrations/computer-use/operator.js'
import { PROJECT_MCP_QUESTION_ID } from '../integrations/mcp/live-project-approval.js'
import { SELECTED_DESCRIPTION_LINES } from './ChoicePicker.js'
import type { QuestionAnswer, UserQuestion } from './agent.js'
import { COMPUTER_USE_ENABLE_QUESTION_ID } from './computer-use-enable-offer.js'
import {
	BROWSER_WINDOW_QUESTION_PREFIX,
	SCREEN_QUESTION_PREFIX,
} from './computer-use-screen-approval.js'
import {
	SCHEDULE_LATER_QUESTION_PREFIX,
	SCHEDULE_RUN_QUESTION_PREFIX,
	consentPress,
} from './consent-timing.js'
import { fitHints } from './key-hints.js'
import {
	type DialogQuestion,
	type QuestionPicks,
	answerLabel,
	buildAnswer,
	dialogQuestions,
	fitsQuestion,
	isAnswered,
	isTypedQuestion,
	numberHint,
} from './question-dialog.js'
import { selectionWindow } from './selection-window.js'
import {
	capChoiceLines,
	choiceDisplayText,
	choiceDisplayWidth,
	truncateChoiceText,
	wrapChoiceText,
} from './terminal-choice-text.js'
import { theme } from './theme.js'
import {
	type TypedLine,
	cursorPlace,
	eraseAfter,
	eraseBefore,
	eraseWordBefore,
	graphemesOf,
	insertAt,
	wrapTyped,
} from './typed-answer.js'

export interface QuestionDialogProps {
	readonly question: UserQuestion
	/** Drawn after waiting for the message box: a choice waits out the settle window. */
	readonly released?: boolean
	/** Another card is in front: nothing is drawn or read, and what was answered so far is kept. */
	readonly hidden?: boolean
	readonly columns?: number
	/** Called once. The transcript row for an answer is the tool's own result, not this card's. */
	readonly onAnswer: (answer: QuestionAnswer) => void
	/** Words typed on a card that Esc closed, before its answer: they belong in the message box. */
	readonly onKeepWords?: (words: string) => void
}

type Row =
	| { readonly kind: 'option'; readonly index: number }
	| { readonly kind: 'other' }
	| { readonly kind: 'next' }
	| { readonly kind: 'chat' }

function rowsOf(item: DialogQuestion, discussable: boolean): readonly Row[] {
	// A typed question has the one line to type in, then the way to talk it over.
	if (isTypedQuestion(item)) {
		return [{ kind: 'other' }, ...(discussable ? [{ kind: 'chat' } as const] : [])]
	}
	return [
		...item.options.map((_, index): Row => ({ kind: 'option', index })),
		...(item.allowFreeText ? [{ kind: 'other' } as const] : []),
		...(item.multiSelect ? [{ kind: 'next' } as const] : []),
		...(discussable && !item.multiSelect ? [{ kind: 'chat' } as const] : []),
	]
}

interface State {
	/** 0..n-1 is a question; n is the review tab. */
	tab: number
	cursors: number[]
	picked: string[][]
	text: string[]
	/** The text an "Other" edit started from, and the cursor in it (in characters), while one is open. */
	typing: { readonly from: string; cursor: number } | null
	reviewCursor: number
}

const PREVIEW_LINES = 6

/**
 * The cards that arrive by themselves, over whatever the person was typing: a project's approval,
 * what computer use asks, a run of a scheduled task the model wants now, and whether an approval
 * also holds for later runs. Each names its option that grants nothing; every other question was
 * asked for, and has none.
 */
function safeOptionOf(questionId: string): string | undefined {
	if (questionId === PROJECT_MCP_QUESTION_ID || questionId === FAST_MODEL_QUESTION_ID)
		return 'later'
	if (questionId === COMPUTER_USE_ENABLE_QUESTION_ID) return 'decline'
	if (questionId.startsWith(SCHEDULE_RUN_QUESTION_PREFIX)) return 'no'
	if (questionId.startsWith(SCHEDULE_LATER_QUESTION_PREFIX)) return 'once'
	if (
		questionId.startsWith(SCREEN_QUESTION_PREFIX) ||
		questionId.startsWith(BROWSER_WINDOW_QUESTION_PREFIX)
	)
		return 'deny'
	if (questionId === CROSS_PROVIDER_QUESTION_ID) return 'keep'
	return undefined
}

export function QuestionDialog({
	question,
	released = false,
	hidden = false,
	columns,
	onAnswer,
	onKeepWords,
}: QuestionDialogProps) {
	const terminal = useWindowSize()
	const items = dialogQuestions(question)
	const count = items.length
	const lone = count === 1
	const terminalColumns = terminal.columns || columns || 80
	const width = Math.max(1, Math.min(columns ?? terminalColumns, terminalColumns) - 4)
	const safe = safeOptionOf(question.questionId)
	const consent = safe !== undefined
	const state = useRef<State>({
		tab: 0,
		// Such a card starts on the option that grants nothing, wherever that row stands.
		cursors: items.map((item) =>
			consent
				? Math.max(
						0,
						item.options.findIndex((option) => option.id === safe),
					)
				: 0,
		),
		picked: items.map(() => []),
		text: items.map(() => ''),
		typing: null,
		reviewCursor: 0,
	})
	const [, redraw] = useState(0)
	const done = useRef(false)
	/** It was behind another card: it comes back under the key that answered that one. */
	const returned = useRef(false)
	/**
	 * On such a card an answer that is saved waits out the settle window every consent screen waits
	 * out. Leaving does not.
	 */
	const guarded = consent || released || returned.current
	const shownAt = useRef<number | null>(guarded ? Date.now() : null)
	const wasHidden = useRef(hidden)
	if (wasHidden.current !== hidden) {
		wasHidden.current = hidden
		if (!hidden) {
			returned.current = true
			shownAt.current = Date.now()
		}
	}
	const s = state.current

	const picks = (): QuestionPicks => ({ picked: s.picked, text: s.text })
	const discussable = question.discussable === true
	const finish = (answer: QuestionAnswer) => {
		if (done.current) return
		done.current = true
		onAnswer(answer)
	}
	const submit = () => {
		finish(buildAnswer(question, picks()))
	}
	// Nothing is answered, nothing is assumed: the review tab's Cancel ends here.
	const skip = () => finish({ kind: 'skip' })
	// Esc does the same, and what the person typed is not thrown away.
	const leave = () => {
		if (done.current) return
		const words = items
			.map((item, index) => {
				const typed = (s.text[index] ?? '').trim()
				// A number the card filled in by itself was not typed.
				return item.kind === 'number' && typed === String(item.defaultValue) ? '' : typed
			})
			.filter((typed) => typed !== '')
			.join('\n')
		if (words !== '') onKeepWords?.(words)
		skip()
	}
	const advance = () => {
		if (lone) submit()
		else s.tab = Math.min(count, s.tab + 1)
	}
	// A typed question opens its line as soon as it is on screen.
	const settle = () => {
		const item = items[s.tab]
		if (!done.current && item && isTypedQuestion(item) && !s.typing) {
			// A number question that names where it starts opens on that value.
			if (
				(s.text[s.tab] ?? '') === '' &&
				item.kind === 'number' &&
				item.defaultValue !== undefined
			) {
				s.text[s.tab] = String(item.defaultValue)
			}
			const from = s.text[s.tab] ?? ''
			s.typing = { from, cursor: graphemesOf(from).length }
			s.cursors[s.tab] = 0
		}
	}
	settle()

	const activate = (item: DialogQuestion, row: Row) => {
		const at = s.tab
		if (row.kind === 'next') {
			advance()
			return
		}
		if (row.kind === 'chat') {
			finish({ kind: 'discuss' })
			return
		}
		if (row.kind === 'other') {
			const from = s.text[at] ?? ''
			s.typing = { from, cursor: graphemesOf(from).length }
			return
		}
		const option = item.options[row.index]
		if (!option) return
		if (item.multiSelect) {
			const current = s.picked[at] ?? []
			s.picked[at] = current.includes(option.id)
				? current.filter((id) => id !== option.id)
				: [...current, option.id]
			return
		}
		s.picked[at] = [option.id]
		s.text[at] = ''
		advance()
	}

	const handleKey = (input: string, key: Key): void => {
		if (done.current) return
		if (key.ctrl && input === 'c') {
			finish({ kind: 'abort' })
			return
		}
		if (s.typing) {
			const at = s.tab
			const here = items[at]
			const typedHere = here !== undefined && isTypedQuestion(here)
			// Enter saves an answer, so it waits the window too; typing that goes on restarts it.
			const early = guarded && !key.escape && !consentPress(shownAt, Date.now())
			if (early && key.return) return
			if (typedHere && key.escape) {
				leave()
				return
			}
			if (typedHere && !lone && (key.tab || (key.shift && key.tab))) {
				const held = (s.text[at] ?? '').trim()
				// A number outside its range is not an answer: leaving the question drops it.
				s.text[at] = held !== '' && !fitsQuestion(here, held) ? '' : held
				s.typing = null
				s.tab = key.shift ? Math.max(0, at - 1) : Math.min(count, at + 1)
				settle()
				redraw((n) => n + 1)
				return
			}
			if (typedHere && key.return) {
				const typed = (s.text[at] ?? '').trim()
				// Words that do not fit (a number outside its range) stay open for another try.
				if (typed !== '' && !fitsQuestion(here, typed)) {
					redraw((n) => n + 1)
					return
				}
				s.text[at] = typed
				s.typing = null
				if (typed !== '' || !lone) advance()
				else finish({ kind: 'skip' })
				settle()
				redraw((n) => n + 1)
				return
			}
			if (key.escape) {
				const now = s.text[at] ?? ''
				// Words written on this line leave with the card; an untouched line only closes.
				if (now.trim() !== '' && now !== s.typing.from) {
					leave()
					return
				}
				s.text[at] = s.typing.from
				s.typing = null
			} else if (key.return) {
				s.typing = null
				const typed = (s.text[at] ?? '').trim()
				s.text[at] = typed
				if (typed !== '' && !items[at]?.multiSelect) {
					s.picked[at] = []
					advance()
				}
			} else {
				const text = s.text[at] ?? ''
				const typing = s.typing
				const edit = (next: { readonly text: string; readonly offset: number }) => {
					s.text[at] = next.text
					typing.cursor = next.offset
				}
				const length = graphemesOf(text).length
				if (key.backspace || key.delete) edit(eraseBefore(text, typing.cursor))
				else if (key.leftArrow) typing.cursor = Math.max(0, typing.cursor - 1)
				else if (key.rightArrow) typing.cursor = Math.min(length, typing.cursor + 1)
				else if (key.ctrl && input === 'a') typing.cursor = 0
				else if (key.ctrl && input === 'e') typing.cursor = length
				else if (key.ctrl && input === 'd') edit(eraseAfter(text, typing.cursor))
				else if (key.ctrl && input === 'w') edit(eraseWordBefore(text, typing.cursor))
				else if (input && !key.ctrl && !key.meta) {
					const allowed = here?.kind === 'number' ? input.replace(/[^0-9.+-]/g, '') : input
					if (allowed) edit(insertAt(text, typing.cursor, allowed))
				}
			}
			redraw((n) => n + 1)
			return
		}
		if (key.escape) {
			leave()
			return
		}
		const deliberate = !guarded || consentPress(shownAt, Date.now())
		if (s.tab === count) {
			const choose = (index: number) => {
				if (index !== 0) skip()
				else if (deliberate) submit()
			}
			if (key.upArrow) s.reviewCursor = 0
			else if (key.downArrow) s.reviewCursor = 1
			else if (key.leftArrow || (key.shift && key.tab)) s.tab = count - 1
			else if (input === '1' || input === '2') choose(Number(input) - 1)
			else if (key.return) choose(s.reviewCursor)
			settle()
			redraw((n) => n + 1)
			return
		}
		const mayChoose = (on: DialogQuestion, row: Row): boolean =>
			deliberate || (row.kind === 'option' && on.options[row.index]?.id === safe)
		const item = items[s.tab] as DialogQuestion
		const rows = rowsOf(item, discussable)
		const at = s.tab
		const cursor = s.cursors[at] ?? 0
		if (!lone && (key.leftArrow || (key.shift && key.tab))) {
			s.tab = Math.max(0, at - 1)
		} else if (!lone && (key.rightArrow || key.tab)) {
			s.tab = Math.min(count, at + 1)
		} else if (key.upArrow) {
			s.cursors[at] = Math.max(0, cursor - 1)
		} else if (key.downArrow) {
			s.cursors[at] = Math.min(rows.length - 1, cursor + 1)
		} else if (key.return || (input === ' ' && item.multiSelect)) {
			const row = rows[cursor]
			if (row && mayChoose(item, row)) activate(item, row)
		} else if (/^[1-9]$/.test(input) && Number(input) <= rows.length) {
			const row = rows[Number(input) - 1]
			if (row && mayChoose(item, row)) {
				s.cursors[at] = Number(input) - 1
				// On a card that arrived by itself a number only moves there: what the row
				// would do is shown and Enter confirms it, so no remembered number answers it.
				// Nor does it answer with a row that keeps the answer for later conversations.
				const keeps =
					row.kind === 'option' &&
					item.options[row.index]?.id === 'remember' &&
					question.questionId.startsWith('add-dir:')
				if (!consent && !keeps) activate(item, row)
			}
		} else if (deliberate && !key.ctrl && !key.meta) {
			// Any other printed key, on any row, starts the person's own answer. A digit picks a
			// row, and Space toggles where several may be chosen.
			const typed = input.replace(/[\r\n\t]+/g, ' ')
			const other = rows.findIndex((row) => row.kind === 'other')
			const printed = typed !== '' && !/\p{Cc}/u.test(typed)
			if (
				other >= 0 &&
				printed &&
				!/^[0-9]+$/.test(typed) &&
				!(typed === ' ' && item.multiSelect)
			) {
				const from = s.text[at] ?? ''
				const next = insertAt(from, graphemesOf(from).length, typed)
				s.cursors[at] = other
				s.text[at] = next.text
				s.typing = { from, cursor: next.offset }
			}
		}
		settle()
		redraw((n) => n + 1)
	}
	useInput(handleKey, { isActive: !hidden })
	if (hidden) return null

	const typedNow = items[s.tab] !== undefined && isTypedQuestion(items[s.tab] as DialogQuestion)
	const line = s.text[s.tab] ?? ''
	const newWords = s.typing !== null && line.trim() !== '' && line !== s.typing.from
	const hints = fitHints(
		s.typing && typedNow
			? [
					{ text: 'enter confirm', rank: 5 },
					...(!lone ? [{ text: 'tab questions', rank: 3 }] : []),
					{ text: 'esc cancel', rank: 4 },
				]
			: s.typing
				? [
						{ text: 'enter confirm', rank: 5 },
						{ text: '←→ move', rank: 3 },
						// With words written, Esc leaves the card and takes them to the message box.
						{ text: newWords ? 'esc cancel' : 'esc back', rank: 4 },
					]
				: [
						{ text: '↑↓ select', rank: 5 },
						{ text: 'enter confirm', rank: 5 },
						...(!lone ? [{ text: '←→ questions', rank: 3 }] : []),
						...(items[s.tab]?.multiSelect ? [{ text: 'space toggle', rank: 4 }] : []),
						{ text: 'esc cancel', rank: 4 },
					],
		width,
	)

	// Leave room for the host footer and the live viewport cap. Budget the border,
	// title, hints and tab strip before allocating any selectable rows.
	const height = (terminal.rows || 24) - 1
	const showTabs = !lone && height >= 8
	const showHints = height >= 7
	const bodyRows = Math.max(1, height - 4 - Number(showTabs) - Number(showHints))
	const tabBar = showTabs ? (
		<Box height={1} overflowY="hidden">
			<Text color={theme.text.muted}>{s.tab === 0 ? '  ' : '← '}</Text>
			{items.map((item, index) => {
				const active = s.tab === index
				const label = choiceDisplayText(item.header ?? `Q${index + 1}`)
				return (
					<Box key={item.id} marginRight={2}>
						<Text
							color={active ? theme.accent.assistant : theme.text.secondary}
							bold={active}
							inverse={active}
						>
							{` ${isAnswered(picks(), index) ? '☒' : '☐'} ${truncateChoiceText(label, 16)} `}
						</Text>
					</Box>
				)
			})}
			<Text
				color={s.tab === count ? theme.accent.assistant : theme.text.secondary}
				bold={s.tab === count}
				inverse={s.tab === count}
			>
				{' ✓ Submit '}
			</Text>
			<Text color={theme.text.muted}>{s.tab === count ? '' : ' →'}</Text>
		</Box>
	) : null

	let body: React.ReactNode
	if (s.tab === count) {
		const summaries = items.flatMap((item, index) =>
			isAnswered(picks(), index)
				? [
						{ text: truncateChoiceText(item.question, width), color: theme.text.secondary },
						...wrapChoiceText(answerLabel(item, picks(), index), Math.max(1, width - 4)).map(
							(line, at) => ({
								text: `${at === 0 ? '  → ' : '    '}${line}`,
								color: theme.status.ok,
							}),
						),
					]
				: [],
		)
		if (items.some((_, index) => !isAnswered(picks(), index))) {
			summaries.unshift({
				text: 'You have not answered all questions',
				color: theme.status.warn,
			})
		}
		summaries.push({
			text: items.some((_, index) => isAnswered(picks(), index))
				? 'Ready to submit your answers?'
				: 'Nothing is answered yet.',
			color: theme.text.muted,
		})
		const detailRoom = Math.max(0, bodyRows - 2)
		const reviewChoices = selectionWindow(['Submit answers', 'Cancel'], s.reviewCursor, bodyRows)
		body = (
			<Box flexDirection="column">
				<Text color={theme.accent.assistant} bold wrap="truncate-end">
					Review your answers
				</Text>
				{summaries.slice(0, detailRoom).map(({ text, color }, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: summary lines are positional
					<Text key={index} color={color} wrap="truncate-end">
						{index === detailRoom - 1 && summaries.length > detailRoom ? '…' : text}
					</Text>
				))}
				{reviewChoices.items.map((label, offset) => {
					const index = reviewChoices.start + offset
					return (
						<Text
							key={label}
							color={s.reviewCursor === index ? theme.text.primary : theme.text.secondary}
							bold={s.reviewCursor === index}
							wrap="truncate-end"
						>
							{s.reviewCursor === index ? '› ' : '  '}
							{index + 1}. {label}
						</Text>
					)
				})}
			</Box>
		)
	} else {
		const item = items[s.tab] as DialogQuestion
		const rows = rowsOf(item, discussable)
		const cursor = s.cursors[s.tab] ?? 0
		const picked = s.picked[s.tab] ?? []
		const focused = rows[cursor]
		const preview = focused?.kind === 'option' ? item.options[focused.index]?.preview : undefined
		const focusedText =
			focused?.kind === 'option' ? item.options[focused.index]?.description : undefined
		const showHeader = lone && item.header && bodyRows >= 4
		const listRoom = bodyRows - Number(Boolean(showHeader))
		const typed = s.text[s.tab] ?? ''
		const otherMark = item.multiSelect ? (typed.trim() !== '' ? '[x] ' : '[ ] ') : ''
		const otherLeadWidth = choiceDisplayWidth(`›1. ${otherMark}`)
		const typedLines = wrapTyped(typed, Math.max(1, width - otherLeadWidth))
		// While editing, give the answer's cursor room before choosing how many
		// options to show. The indicator takes one row only when the list scrolls.
		const editExtra = s.typing
			? Math.min(typedLines.length - 1 + Number(typed === ''), Math.max(0, listRoom - 2))
			: 0
		const scrolling = rows.length > listRoom - editExtra && listRoom - editExtra > 1
		const window = selectionWindow(rows, cursor, listRoom - editExtra - Number(scrolling))
		const hiddenBelow = rows.length - window.start - window.items.length
		const overflow = [
			window.start > 0 ? `↑${window.start} more` : '',
			hiddenBelow > 0 ? `↓${hiddenBelow} more` : '',
		]
			.filter(Boolean)
			.join(' · ')
		const spareRows = listRoom - window.items.length - Number(scrolling) - editExtra
		const showRule = spareRows > 0 && window.items.some((row) => row.kind === 'chat')
		const otherExtra =
			!s.typing && window.items.some((row) => row.kind === 'other')
				? Math.min(Math.max(0, spareRows - Number(showRule)), typedLines.length - 1)
				: 0
		const detailRoom = spareRows - Number(showRule) - otherExtra
		const focusedDescription =
			focusedText && detailRoom > 0
				? capChoiceLines(
						wrapChoiceText(focusedText, width - 4),
						Math.min(detailRoom, SELECTED_DESCRIPTION_LINES),
						width - 4,
					)
				: []
		const previewRoom = detailRoom - focusedDescription.length - 1
		const lastRow = lone ? 'Submit' : s.tab === count - 1 ? 'Review' : 'Next'
		const typedItem = isTypedQuestion(item)
		body = (
			<Box flexDirection="column">
				{question.title ? (
					<Text color={theme.text.muted}>{truncateChoiceText(question.title, width)}</Text>
				) : null}
				<Text color={theme.accent.assistant} bold>
					{truncateChoiceText(item.question, width)}
				</Text>
				{item.description ? (
					<Text color={theme.text.muted}>{truncateChoiceText(item.description, width)}</Text>
				) : null}
				{typedItem && item.kind === 'number' ? (
					<Text color={theme.text.muted}>{`  ${numberHint(item)}`}</Text>
				) : null}
				{showHeader && item.header ? (
					<Text color={theme.text.muted}>{truncateChoiceText(item.header, width)}</Text>
				) : null}
				{window.items.map((row, offset) => {
					const rowIndex = window.start + offset
					const active = rowIndex === cursor
					const lead = `${active ? '›' : ' '}${rowIndex < 9 ? `${rowIndex + 1}.` : '  '} `
					const tone = active ? theme.text.primary : theme.text.secondary
					if (row.kind === 'chat') {
						return (
							<Box key="chat" flexDirection="column">
								{showRule ? <Text color={theme.border.default}>{'─'.repeat(width)}</Text> : null}
								<Text color={tone} bold={active} wrap="truncate-end">
									{lead}Chat about this
								</Text>
							</Box>
						)
					}
					if (row.kind === 'next') {
						return (
							<Text key="next" color={tone} bold={active} wrap="truncate-end">
								{lead}
								{lastRow}
							</Text>
						)
					}
					if (row.kind === 'other') {
						const editing = s.typing !== null && active
						return (
							<OtherRow
								key="other"
								lead={`${lead}${otherMark}`}
								lines={typedLines}
								empty={typed.trim() === ''}
								editing={editing}
								cursor={s.typing?.cursor ?? 0}
								maxLines={1 + (editing ? editExtra : otherExtra)}
								emptyText={
									isTypedQuestion(item)
										? item.kind === 'text'
											? (item.placeholder ?? 'Type your answer')
											: ''
										: undefined
								}
								tone={tone}
								bold={active}
							/>
						)
					}
					const option = item.options[row.index]
					if (!option) return null
					const mark = item.multiSelect ? (picked.includes(option.id) ? '[x] ' : '[ ] ') : ''
					const chosen = !item.multiSelect && picked.includes(option.id)
					const recommendation = ' [recommended]'
					const badge =
						option.recommended && choiceDisplayWidth(`${lead}${mark}${recommendation}`) < width
							? recommendation
							: ''
					const room = Math.max(1, width - choiceDisplayWidth(`${lead}${mark}${badge}`))
					const label = truncateChoiceText(option.label, Math.min(room, 40))
					// Keep the focused description with its label when there is no detail room.
					const description =
						option.description && (!active || focusedDescription.length === 0)
							? truncateChoiceText(
									option.description,
									Math.max(0, room - choiceDisplayWidth(label) - 2),
								)
							: ''
					return (
						<Box key={option.id}>
							<Text color={chosen ? theme.status.ok : tone} bold={active} wrap="truncate-end">
								{lead}
								{mark}
								{label}
							</Text>
							{badge ? <Text color={theme.accent.assistant}>{badge}</Text> : null}
							{description ? <Text color={theme.text.muted}>{`  ${description}`}</Text> : null}
						</Box>
					)
				})}
				{scrolling ? (
					<Text color={theme.text.muted}>{truncateChoiceText(overflow, width)}</Text>
				) : null}
				{focusedDescription.length > 0 ? (
					<Box flexDirection="column" paddingLeft={4}>
						{focusedDescription.map((line, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
							<Text key={index} color={theme.text.secondary}>
								{line}
							</Text>
						))}
					</Box>
				) : null}
				{preview && previewRoom > 0 ? (
					<Box flexDirection="column" marginTop={1} paddingLeft={2}>
						{wrapChoiceText(preview, width - 4)
							.slice(0, Math.min(PREVIEW_LINES, previewRoom))
							.map((line, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
								<Text key={index} color={theme.text.muted}>
									{line}
								</Text>
							))}
					</Box>
				) : null}
			</Box>
		)
	}

	return (
		<Box
			flexDirection="column"
			flexShrink={0}
			borderStyle="single"
			borderColor={theme.border.default}
			paddingX={1}
		>
			{tabBar}
			{body}
			{showHints ? <Text color={theme.text.muted}>{truncateChoiceText(hints, width)}</Text> : null}
		</Box>
	)
}

/**
 * The "Other" row wraps its text under the row's own lead, with the
 * cursor drawn where the next character goes. Empty, it reads `Other…`.
 */
function OtherRow({
	lead,
	lines,
	empty,
	editing,
	cursor,
	maxLines,
	emptyText,
	tone,
	bold,
}: {
	readonly lead: string
	readonly lines: readonly TypedLine[]
	readonly empty: boolean
	readonly editing: boolean
	readonly cursor: number
	readonly maxLines: number
	/** What an empty line reads as: the hint of a typed question; `undefined` keeps `Other…`. */
	readonly emptyText?: string | undefined
	readonly tone: string
	readonly bold: boolean
}) {
	if (!editing && empty) {
		return (
			<Text color={tone} bold={bold} wrap="truncate-end">
				{lead}
				{emptyText ?? 'Other…'}
			</Text>
		)
	}
	const place = editing ? cursorPlace(lines, cursor) : undefined
	const indent = ' '.repeat(choiceDisplayWidth(lead))
	const visible = selectionWindow(lines, place?.line ?? 0, maxLines)
	return (
		<Box flexDirection="column">
			{visible.items.map((line, offset) => {
				const index = visible.start + offset
				return (
					<Text key={line.start} color={tone} bold={bold} wrap="truncate-end">
						{offset === 0 ? lead : indent}
						{place && place.line === index ? (
							<>
								{place.before}
								<Text inverse>{place.at === '' ? ' ' : place.at}</Text>
								{place.after}
								{empty && emptyText ? <Text color={theme.text.muted}>{emptyText}</Text> : null}
							</>
						) : (
							line.text
						)}
					</Text>
				)
			})}
			{editing && empty && maxLines > 1 && emptyText === undefined ? (
				<Text color={theme.text.muted} wrap="truncate-end">
					{indent}Type your answer
				</Text>
			) : null}
		</Box>
	)
}
