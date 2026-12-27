/**
 * Questions the agent left with the person while it went on working (`ask_user_question_async`).
 *
 * They stand above the message box and take no keys by themselves. The card is drawn from the
 * conversation itself, so it survives a reload: a question is open until a later message of the
 * person's quotes it, or they skip it. Skipped ones are kept in the window's own state.
 */

import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import type { ThreadState } from '../shared/projection.js'
import { useCardDraft } from './card-drafts.js'
import { useDecidedKeys } from './decided-keys.js'
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon } from './icons.js'
import { registerUnsavedWork } from './unsaved-work.js'
import './composer-approval.css'
import './composer-question.css'

export interface AsidePage {
	/** The call and the question's place in it. */
	readonly key: string
	/** The reply that asked; its questions are answered together. */
	readonly turn: number
	readonly title: string
	readonly options: readonly string[]
}

function quoted(title: string): string {
	return title
		.split('\n')
		.map((line) => `> ${line}`)
		.join('\n')
}

/**
 * The person's message that answers: each question quoted above what they said. The terminal
 * writes the same shape, so a question answered there closes here.
 */
export function asideAnswerMessage(
	answers: readonly { readonly title: string; readonly answer: string }[],
): string {
	return answers.map(({ title, answer }) => `${quoted(title)}\n${answer}`).join('\n\n')
}

/**
 * The questions still open, oldest first. `waiting` is what the person has sent that is not yet
 * part of the conversation.
 */
export function openAsides(
	thread: Pick<ThreadState, 'messages' | 'timeline' | 'tools'>,
	waiting: readonly string[],
	skipped: ReadonlySet<string>,
): AsidePage[] {
	let open: AsidePage[] = []
	const answeredBy = (text: string) => {
		if (open.length === 0) return
		// The quote and then words of one's own: a quote by itself asks about it and answers nothing.
		// Each quote answers one question, so two asked in the same words are answered one by one.
		const used = new Set<number>()
		open = open.filter((page) => {
			const quote = `${quoted(page.title)}\n`
			for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
				// A whole quote: not words inside a line, nor the last line of another question's quote.
				if (at > 0 && !/(?:^|\n)(?!> )[^\n]*\n$/.test(text.slice(0, at))) continue
				if (used.has(at) || !/^(?!> ).*\S/.test(text.slice(at + quote.length))) continue
				used.add(at)
				return false
			}
			return true
		})
	}
	for (const entry of thread.timeline) {
		if (entry.kind === 'message') {
			const message = thread.messages[entry.index]
			// One that never left this computer answered nothing.
			if (message?.role === 'user' && !message.unsent) answeredBy(message.text)
		} else if (entry.kind === 'tool') {
			const facts = thread.tools[entry.id]?.facts
			if (facts?.kind !== 'async_questions') continue
			facts.questions.forEach((question, index) => {
				// By the call's own id: the entry's changes as older history leaves the page.
				const key = `${thread.tools[entry.id]?.toolCallId}:${index}`
				if (!skipped.has(key))
					open.push({
						key,
						turn: entry.turn,
						title: question.title,
						options: question.options ?? [],
					})
			})
		}
	}
	for (const text of waiting) answeredBy(text)
	return open
}

/** What holds a restart and a quit for an answer being typed, by conversation. */
const typedAnswers = new Map<string, () => void>()

/** Held while the card is off screen too: the words live only in this window. */
function holdTypedAnswer(sessionId: string, typed: boolean): void {
	const release = typedAnswers.get(sessionId)
	if (typed && !release) typedAnswers.set(sessionId, registerUnsavedWork('An answer to a question'))
	else if (!typed && release) {
		release()
		typedAnswers.delete(sessionId)
	}
}

/** The card for a conversation's open questions, or nothing when none wait. */
export function useAsideQuestionCard({
	sessionId,
	thread,
	waiting,
	onSend,
}: {
	sessionId: string | undefined
	thread: Pick<ThreadState, 'messages' | 'timeline' | 'tools' | 'queuedItems' | 'liveInputs'>
	/** Messages drawn in this window before the engine has them. */
	waiting: readonly { readonly owner: string; readonly text: string }[]
	onSend: (message: string) => unknown
}): ReactNode {
	const [skipped, skip] = useDecidedKeys('namzu.asides.', sessionId)
	const pages = useMemo(
		() =>
			sessionId
				? openAsides(
						thread,
						[
							...thread.queuedItems.map((item) => item.prompt),
							...thread.liveInputs.map((item) => item.prompt),
							...waiting.filter((item) => item.owner === sessionId).map((item) => item.text),
						],
						skipped,
					)
				: [],
		[sessionId, thread, waiting, skipped],
	)
	const none = pages.length === 0
	useEffect(() => {
		if (sessionId && none) holdTypedAnswer(sessionId, false)
	}, [sessionId, none])
	if (!sessionId || none) return undefined
	return (
		<AsideQuestionCard
			key={sessionId}
			sessionId={sessionId}
			pages={pages.filter((page) => page.turn === pages[0]?.turn)}
			onSkip={skip}
			onSend={onSend}
		/>
	)
}

export function AsideQuestionCard({
	sessionId,
	pages,
	onSkip,
	onSend,
}: {
	sessionId: string
	/** The questions of one reply. */
	pages: readonly AsidePage[]
	onSkip: (key: string) => void
	onSend: (message: string) => unknown
}) {
	const [drafts, setDrafts] = useCardDraft<Record<string, string>>(
		`aside:${sessionId}`,
		'answers',
		{},
	)
	// The pages answered in the person's own words, so typing an option's label stays typing.
	const [own, setOwn] = useCardDraft<Record<string, boolean>>(`aside:${sessionId}`, 'own', {})
	// The page shown, kept with the card it belongs to: a later card starts at its first page.
	const first = pages[0]?.key
	const [place, setPlace] = useCardDraft(`aside:${sessionId}`, 'step', { first, at: 0 })
	const setStep = (step: number) => setPlace({ first, at: step })
	const [sending, setSending] = useState(false)
	const labelId = useId()
	const typed = pages.some((item) => drafts[item.key]?.trim())
	useEffect(() => {
		holdTypedAnswer(sessionId, typed)
	}, [sessionId, typed])
	const at = place.first === first ? Math.min(place.at, pages.length - 1) : 0
	const page = pages[at]
	if (!page) return null
	const last = at === pages.length - 1
	const draft = drafts[page.key] ?? ''
	const typing = own[page.key] === true
	const picked = typing ? -1 : page.options.indexOf(draft)
	const answered = draft.trim().length > 0
	const write = (value: string, typed: boolean) => {
		setDrafts((all) => ({ ...all, [page.key]: value }))
		setOwn((all) => ({ ...all, [page.key]: typed }))
	}

	/** Sends what is answered among these pages; unanswered ones stay. */
	const send = async (among: readonly AsidePage[]) => {
		const answers = among.flatMap((item) => {
			const answer = drafts[item.key]?.trim()
			return answer ? [{ title: item.title, answer }] : []
		})
		if (answers.length === 0) return
		setSending(true)
		try {
			await onSend(asideAnswerMessage(answers))
		} finally {
			setSending(false)
		}
	}
	const go = () => {
		if (!answered || sending) return
		if (last) void send(pages)
		else setStep(at + 1)
	}
	const skip = () => {
		onSkip(page.key)
		setDrafts((all) => {
			const { [page.key]: _skipped, ...rest } = all
			return rest
		})
		// Skipping the last question sends what was answered before it.
		if (last) {
			setStep(0)
			void send(pages.filter((item) => item.key !== page.key))
		}
	}
	const enter = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
		event.preventDefault()
		go()
	}
	return (
		<section
			className="approval-surface question-surface"
			aria-label="A question from Namzu"
			data-aside-question
		>
			<div className="approval-card question-card" data-kind="question">
				<p className="question-header">Question</p>
				<div className="question-headline">
					<p className="question-text" id={labelId}>
						{page.title}
					</p>
					{pages.length > 1 && (
						<nav className="question-pager" aria-label="Questions in this card">
							<button
								type="button"
								className="question-step"
								aria-label="Previous question"
								disabled={at === 0}
								onClick={() => setStep(at - 1)}
							>
								<ChevronLeftIcon aria-hidden="true" />
							</button>
							<span className="question-step-count" aria-live="polite">
								{at + 1} of {pages.length}
							</span>
							<button
								type="button"
								className="question-step"
								aria-label="Next question"
								disabled={last}
								onClick={() => setStep(at + 1)}
							>
								<ChevronRightIcon aria-hidden="true" />
							</button>
						</nav>
					)}
				</div>
				{page.options.length > 0 ? (
					<div role="radiogroup" aria-labelledby={labelId} className="question-options">
						{page.options.map((option, index) => (
							<button
								// biome-ignore lint/suspicious/noArrayIndexKey: options are fixed and may repeat.
								key={index}
								type="button"
								// biome-ignore lint/a11y/useSemanticElements: a numbered row, as the question card draws it.
								role="radio"
								aria-checked={picked === index}
								className="question-row"
								data-selected={picked === index || undefined}
								onClick={() => write(option, false)}
							>
								<span className="question-mark" aria-hidden="true">
									{index + 1}
								</span>
								<span className="question-row-text">
									<span className="question-row-label">{option}</span>
								</span>
							</button>
						))}
						<div
							className="question-row question-other-row"
							data-selected={(picked < 0 && answered) || undefined}
						>
							<span className="question-mark" aria-hidden="true">
								<PencilIcon />
							</span>
							<input
								key={page.key}
								type="text"
								className="question-other"
								value={picked < 0 ? draft : ''}
								placeholder="Or answer in your own words"
								aria-label="Answer in your own words"
								onChange={(event) => write(event.target.value, true)}
								onKeyDown={enter}
							/>
						</div>
					</div>
				) : (
					<div className="question-typed" data-kind="text">
						<textarea
							key={page.key}
							className="question-box"
							rows={2}
							value={draft}
							placeholder="Your answer"
							aria-labelledby={labelId}
							onChange={(event) => write(event.target.value, true)}
							onKeyDown={enter}
						/>
					</div>
				)}
				<footer className="approval-footer">
					<div className="approval-actions question-actions">
						<button type="button" className="question-skip" disabled={sending} onClick={skip}>
							Skip
						</button>
						<button
							type="button"
							className="approval-button"
							data-tone="accept"
							disabled={!answered || sending}
							onClick={go}
						>
							{last ? 'Send' : 'Next'}
						</button>
					</div>
				</footer>
			</div>
		</section>
	)
}
