/**
 * The questions `ask_user_question_async` leaves with the person while the work goes on.
 *
 * They wait above the message box as one line and never take the keys by themselves. `shift+←`
 * (or the key that recalls a queued message) opens them: a question at a time, its options
 * numbered with the first one marked and a row to write another answer. Enter keeps the answer
 * and moves to the call's next question; on its last one the answers are sent as the person's
 * message. `ctrl+]` skips a question, `shift+→` and Esc go back to the message box. A question
 * stays until it is answered or skipped, for as long as Namzu runs: nothing brings it back after a
 * restart.
 */

import { Box, Text, useWindowSize } from 'ink'
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react'
import { useInput } from './held-keys.js'

import type { AsyncUserQuestion } from '@namzu/sdk'

import type { ComposerSubmitMode, SubmitMeta } from './Composer.js'
import { asideAnswerMessage } from './aside-answer.js'
import { truncateChoiceText, wrapChoiceText } from './terminal-choice-text.js'
import { theme } from './theme.js'
import {
	cursorPlace,
	eraseAfter,
	eraseBefore,
	eraseWordBefore,
	graphemesOf,
	insertAt,
	wrapTyped,
} from './typed-answer.js'

/** `ctrl+]`, as a terminal sends it. */
const SKIP_KEY = '\u001d'

export interface AsidePage {
	readonly request: string
	readonly title: string
	readonly options: readonly string[]
	/** The marked row; `options.length` is the row to write in. */
	readonly cursor: number
	readonly text: string
	readonly textCursor: number
	/** The answer kept by Enter, until the call's last question sends them all. */
	readonly kept?: string
}

export interface AsideState {
	readonly pages: readonly AsidePage[]
	readonly at: number
	readonly expanded: boolean
}

export const NO_ASIDE: AsideState = { pages: [], at: 0, expanded: false }

export function addAsideQuestions(
	state: AsideState,
	request: string,
	questions: readonly AsyncUserQuestion[],
): AsideState {
	if (state.pages.some((page) => page.request === request)) return state
	return {
		...state,
		pages: [
			...state.pages,
			...questions.map((question) => ({
				request,
				title: question.title,
				options: question.options ?? [],
				cursor: 0,
				text: '',
				textCursor: 0,
			})),
		],
	}
}

/** What Enter would keep for a page: the marked option, or what was written. */
export function asideAnswer(page: AsidePage): string {
	return (page.options[page.cursor] ?? page.text).trim()
}

/**
 * The page's question decided, answered or skipped. When it was the last open one of its call,
 * the call leaves the list and its kept answers come back as the message to send.
 */
export function decideAside(
	state: AsideState,
	answer: string | undefined,
): { readonly state: AsideState; readonly send?: string } {
	const page = state.pages[state.at]
	if (!page) return { state }
	const pages =
		answer === undefined
			? state.pages.filter((_, index) => index !== state.at)
			: state.pages.map((item, index) => (index === state.at ? { ...item, kept: answer } : item))
	const mine = pages.filter((item) => item.request === page.request)
	const open = mine.find((item) => item.kept === undefined)
	if (open) {
		return { state: { ...state, pages, at: pages.indexOf(open) } }
	}
	const rest = pages.filter((item) => item.request !== page.request)
	const answers = mine.flatMap((item) =>
		item.kept === undefined ? [] : [{ title: item.title, answer: item.kept }],
	)
	return {
		state: { pages: rest, at: 0, expanded: state.expanded && rest.length > 0 },
		...(answers.length > 0 ? { send: asideAnswerMessage(answers) } : {}),
	}
}

export interface AsideQuestions {
	readonly state: AsideState
	readonly ask: (questions: readonly AsyncUserQuestion[], toolUseId: string) => void
	readonly change: (next: (state: AsideState) => AsideState) => void
	/** True while the questions hold the keys. */
	readonly expandedRef: MutableRefObject<boolean>
	readonly expanded: boolean
	/** The recall key: opens the questions when some wait, else does what it did before. */
	readonly expandOr: <T>(recall: () => T) => () => T | null
}

export function useAsideQuestions(conversation: string | undefined): AsideQuestions {
	const [state, setState] = useState<AsideState>(NO_ASIDE)
	const stateRef = useRef(state)
	stateRef.current = state
	const expandedRef = useRef(false)
	const ask = useCallback((questions: readonly AsyncUserQuestion[], toolUseId: string) => {
		setState((value) => addAsideQuestions(value, toolUseId, questions))
	}, [])
	const change = useCallback((next: (value: AsideState) => AsideState) => {
		setState((value) => next(value))
	}, [])
	// A question belongs to the conversation it was asked in, and waits there while another is shown.
	const shown = useRef(conversation)
	const elsewhere = useRef(new Map<string, AsideState>())
	useEffect(() => {
		const before = shown.current
		shown.current = conversation
		if (before === undefined || before === conversation) return
		elsewhere.current.set(before, { ...stateRef.current, expanded: false })
		setState((conversation && elsewhere.current.get(conversation)) || NO_ASIDE)
	}, [conversation])
	const expandOr = useCallback(
		<T,>(recall: () => T) =>
			(): T | null => {
				if (stateRef.current.pages.length === 0) return recall()
				setState((value) => ({ ...value, expanded: true }))
				return null
			},
		[],
	)
	const expanded = state.expanded && state.pages.length > 0
	return { state, ask, change, expandedRef, expanded, expandOr }
}

export function AsideQuestionPanel({
	aside,
	hidden,
	columns,
	submitRef,
	accepts,
}: {
	readonly aside: AsideQuestions
	/** Another card is in front: nothing is drawn or read. */
	readonly hidden: boolean
	readonly columns: number
	/** False while a message would be turned away, so the question and its answer stay. */
	readonly accepts: () => boolean
	/** The message box's own way of sending, so an answer steers a running reply. */
	readonly submitRef: MutableRefObject<
		| ((value: string, attachments: undefined, mode: ComposerSubmitMode, meta: SubmitMeta) => void)
		| undefined
	>
}) {
	const { state, change, expandedRef } = aside
	const terminal = useWindowSize()
	const page = state.pages[state.at]
	const expanded = state.expanded && !hidden && page !== undefined
	expandedRef.current = expanded

	const edit = (next: (value: AsidePage) => AsidePage) =>
		change((value) => ({
			...value,
			pages: value.pages.map((item, index) => (index === value.at ? next(item) : item)),
		}))
	const decide = (answer: string | undefined) => {
		const result = decideAside(state, answer)
		// A refused message is still handed over, so that its reason is said.
		if (result.send === undefined || accepts()) change(() => result.state)
		if (result.send !== undefined) {
			// The quoted question is words, whatever it begins with.
			submitRef.current?.(result.send, undefined, 'submit', {
				source: 'composer',
				triggers: [],
				onlyTriggers: false,
				words: true,
			})
		}
	}

	useInput(
		(input, key) => {
			if (!page) return
			if (!expanded) {
				if (key.shift && key.leftArrow) change((value) => ({ ...value, expanded: true }))
				return
			}
			const close = () => change((value) => ({ ...value, expanded: false }))
			// Ctrl+C stays the App's: it stops the reply.
			if (key.ctrl && input === 'c') return
			if (key.escape) return close()
			if ((key.shift && key.rightArrow) || (key.meta && key.downArrow)) {
				if (state.at === 0) return close()
				return change((value) => ({ ...value, at: value.at - 1 }))
			}
			if ((key.shift && key.leftArrow) || (key.meta && key.upArrow)) {
				return change((value) => ({
					...value,
					at: Math.min(value.at + 1, value.pages.length - 1),
				}))
			}
			if (input === SKIP_KEY || (key.ctrl && input === ']')) return decide(undefined)
			if (key.return) {
				const answer = asideAnswer(page)
				if (answer) decide(answer)
				return
			}
			const other = page.options.length
			if (key.upArrow || key.downArrow) {
				if (other === 0) return
				const step = key.upArrow ? -1 : 1
				return edit((value) => ({
					...value,
					cursor: (value.cursor + step + other + 1) % (other + 1),
				}))
			}
			const writing = page.cursor >= other
			if (!writing && /^[1-9]$/.test(input) && Number(input) <= other + 1) {
				return edit((value) => ({ ...value, cursor: Number(input) - 1 }))
			}
			const typed = (result: { readonly text: string; readonly offset: number }) =>
				edit((value) => ({ ...value, cursor: other, text: result.text, textCursor: result.offset }))
			if (writing) {
				if (key.backspace || key.delete) {
					return typed(
						key.delete && !key.backspace
							? eraseAfter(page.text, page.textCursor)
							: eraseBefore(page.text, page.textCursor),
					)
				}
				if (key.ctrl && input === 'w') return typed(eraseWordBefore(page.text, page.textCursor))
				if (key.leftArrow || key.rightArrow) {
					const step = key.leftArrow ? -1 : 1
					return edit((value) => ({
						...value,
						textCursor: Math.max(
							0,
							Math.min(graphemesOf(value.text).length, value.textCursor + step),
						),
					}))
				}
			}
			if (input && !key.ctrl && !key.meta && !key.tab) {
				return typed(insertAt(page.text, page.textCursor, input))
			}
		},
		{ isActive: !hidden && page !== undefined },
	)

	if (hidden || !page) return null
	const width = Math.max(10, columns - 2)
	const count = state.pages.length
	const place = count > 1 ? `Question ${state.at + 1} of ${count}` : 'Question for you'
	if (!expanded) {
		const hint = 'shift+← to answer'
		return (
			<Box>
				<Text color={theme.accent.assistant}>{'? '}</Text>
				<Text color={theme.text.secondary}>
					{truncateChoiceText(`${place} · ${page.title}`, width - hint.length - 3)}
				</Text>
				<Text color={theme.text.muted}>{` · ${hint}`}</Text>
			</Box>
		)
	}
	const rows = Math.max(3, (terminal.rows ?? 24) - 16)
	const title = wrapChoiceText(page.title, width).slice(0, rows)
	const other = page.options.length
	const writing = page.cursor >= other
	const open = state.pages.filter(
		(item) => item.request === page.request && item.kept === undefined,
	)
	const enter = open.length > 1 ? 'next' : 'send'
	// The marked row is always drawn; the rows around it as far as the terminal is tall.
	const first = Math.max(0, Math.min(page.cursor - rows + 1, other - rows))
	const lines = wrapTyped(page.text, width - 6)
	const caret = cursorPlace(lines, page.textCursor)
	return (
		<Box flexDirection="column" marginTop={1}>
			<Text color={theme.text.muted}>{place}</Text>
			<Text color={theme.text.primary}>{title.join('\n')}</Text>
			{page.options.slice(first, first + rows).map((option, offset) => {
				const index = first + offset
				const marked = page.cursor === index
				return (
					<Text key={index} color={marked ? theme.accent.assistant : theme.text.secondary}>
						{`${marked ? '❯ ' : '  '}${index + 1}. ${truncateChoiceText(option, width - 6)}`}
					</Text>
				)
			})}
			{page.text || writing ? (
				lines.map((line, index) => (
					<Text key={line.start} color={writing ? theme.accent.assistant : theme.text.secondary}>
						{index === 0 ? `${writing ? '❯ ' : '  '}${other > 0 ? `${other + 1}. ` : ''}` : '     '}
						{writing && index === caret.line ? (
							<>
								{caret.before}
								<Text inverse>{caret.at || ' '}</Text>
								{caret.after}
							</>
						) : (
							line.text
						)}
					</Text>
				))
			) : (
				<Text color={theme.text.muted}>{`  ${other + 1}. Write your own answer`}</Text>
			)}
			<Text color={theme.text.muted}>
				{[
					`enter ${enter}`,
					'ctrl+] skip',
					state.at > 0 ? 'shift+→ previous' : 'shift+→ message box',
					...(state.at + 1 < count ? ['shift+← next question'] : []),
				].join(' · ')}
			</Text>
		</Box>
	)
}
