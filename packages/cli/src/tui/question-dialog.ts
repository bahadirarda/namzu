/**
 * What a question card with several questions (or a multi-select one) holds,
 * and how it becomes the answer the model reads.
 *
 * Kept apart from the screen so the mapping from what the operator did to
 * what `ask_user_question` receives is tested without a terminal.
 */

import type { QuestionAnswer, UserQuestion } from './agent.js'
import { choiceDisplayText } from './terminal-choice-text.js'

/** One question of the card, whether the call carried one or several. */
export type DialogQuestion = NonNullable<UserQuestion['questions']>[number]

/** What the operator has picked so far, per question, in the order asked. */
export interface QuestionPicks {
	/** Option ids chosen, per question. */
	readonly picked: readonly (readonly string[])[]
	/** The "Something else…" text, per question; empty when none. */
	readonly text: readonly string[]
}

export function dialogQuestions(question: UserQuestion): readonly DialogQuestion[] {
	return (
		question.questions ?? [
			{
				id: question.questionId,
				question: question.question,
				...(question.header !== undefined ? { header: question.header } : {}),
				options: question.options,
				multiSelect: question.multiSelect,
				allowFreeText: question.allowFreeText,
				...(question.kind !== undefined ? { kind: question.kind } : {}),
				...(question.description !== undefined ? { description: question.description } : {}),
				...(question.placeholder !== undefined ? { placeholder: question.placeholder } : {}),
				...(question.min !== undefined ? { min: question.min } : {}),
				...(question.max !== undefined ? { max: question.max } : {}),
				...(question.step !== undefined ? { step: question.step } : {}),
				...(question.defaultValue !== undefined ? { defaultValue: question.defaultValue } : {}),
				...(question.unit !== undefined ? { unit: question.unit } : {}),
			},
		]
	)
}

/** A text or number question: answered by typing, with no rows to pick. */
export const isTypedQuestion = (item: DialogQuestion): boolean =>
	item.kind === 'text' || item.kind === 'number'

/** Whether typed words fit the question: any non-blank words for text, a number inside the bounds for number. */
export function fitsQuestion(item: DialogQuestion, text: string): boolean {
	const trimmed = text.trim()
	if (trimmed === '') return false
	if (item.kind !== 'number') return true
	const value = Number(trimmed)
	if (!Number.isFinite(value)) return false
	return (
		(item.min === undefined || value >= item.min) && (item.max === undefined || value <= item.max)
	)
}

/** The hint line under a number question: its range and unit. */
export function numberHint(item: DialogQuestion): string {
	const unit = item.unit ? ` ${item.unit}` : ''
	return `${item.min ?? ''} to ${item.max ?? ''}${unit}`
}

export function isAnswered(picks: QuestionPicks, index: number): boolean {
	return (picks.picked[index]?.length ?? 0) > 0 || (picks.text[index]?.trim() ?? '') !== ''
}

/**
 * The operator's answers as the tool takes them. A lone question keeps the
 * single-question shape, so nothing between here and the tool changes for it;
 * a batch carries one entry per question that was answered. Nothing answered
 * is a skip, never an empty answer.
 */
export function buildAnswer(question: UserQuestion, rawPicks: QuestionPicks): QuestionAnswer {
	const items = dialogQuestions(question)
	// A number outside its bounds is not an answer, whatever path left it in the text.
	const picks: QuestionPicks = {
		...rawPicks,
		text: rawPicks.text.map((value, index) => {
			const item = items[index]
			const trimmed = value.trim()
			return item?.kind === 'number' && trimmed !== '' && !fitsQuestion(item, trimmed) ? '' : value
		}),
	}
	if (!items.some((_, index) => isAnswered(picks, index))) return { kind: 'skip' }
	const entry = (index: number) => {
		const text = picks.text[index]?.trim() ?? ''
		return {
			selectedOptionIds: [...(picks.picked[index] ?? [])],
			...(text !== '' ? { freeText: text } : {}),
		}
	}
	if (question.questions === undefined) return { kind: 'answer', ...entry(0) }
	return {
		kind: 'answer',
		selectedOptionIds: [],
		answers: items.flatMap((item, index) =>
			isAnswered(picks, index) ? [{ questionId: item.id, ...entry(index) }] : [],
		),
	}
}

/** What a question's answer reads like on the review tab. */
export function answerLabel(item: DialogQuestion, picks: QuestionPicks, index: number): string {
	const labels = (picks.picked[index] ?? []).flatMap((id) => {
		const option = item.options.find((candidate) => candidate.id === id)
		return option ? [option.label] : []
	})
	const text = picks.text[index]?.trim() ?? ''
	return [...labels, ...(text !== '' ? [text] : [])].map(choiceDisplayText).join(', ')
}
