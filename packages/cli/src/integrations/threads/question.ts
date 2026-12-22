/**
 * A thread's question for the person: who is asking, and how an answer goes back into the thread's
 * turn. A thread asks under its own name, on a channel of the conversation and not of a reply, so
 * the question stays open when the chat's reply ends.
 */

import type { HITLResumeDecision } from '@namzu/sdk'
import type { QuestionAnswer, UserQuestion } from '../../tui/agent.js'

/** The thread that asks, as a card names it. */
export interface ThreadAsker {
	readonly team: string
	readonly name: string
	readonly title?: string
	/** The thread's own conversation, so it can be opened from the card. */
	readonly sessionId?: string
}

/** Puts one thread's question to the person. `signal` aborts when nothing can use an answer. */
export type ThreadQuestioner = (
	asker: ThreadAsker,
	question: UserQuestion,
	signal?: AbortSignal,
) => Promise<QuestionAnswer>

/** What the question tool is told for what the person did with a question. */
export function questionDecision(questionId: string, answer: QuestionAnswer): HITLResumeDecision {
	switch (answer.kind) {
		case 'answer':
			return {
				action: 'answer_question',
				selectedOptionIds: [...answer.selectedOptionIds],
				...(answer.freeText !== undefined ? { freeText: answer.freeText } : {}),
				...(answer.answers
					? {
							answers: answer.answers.map((entry) => ({
								questionId: entry.questionId,
								selectedOptionIds: [...entry.selectedOptionIds],
								...(entry.freeText !== undefined ? { freeText: entry.freeText } : {}),
							})),
						}
					: {}),
				questionId,
			}
		case 'abort':
			return { action: 'abort', reason: 'The user declined to answer.' }
		case 'discuss':
			return { action: 'answer_question', selectedOptionIds: [], discuss: true, questionId }
		default:
			return { action: 'continue' }
	}
}
