import type {
	PlanApprovalCard,
	PlanApprovalMode,
	QuestionResponse,
} from '../shared/question-protocol.js'

/** A text box reads every line ending as one kind, so the two are compared that way. */
const lines = (text: string) => text.replace(/\r\n?/g, '\n')

/**
 * What the text box of a plan holds, against the plan shown: `changed` once they differ, `emptied`
 * when nothing is left to approve. No draft means the box was never opened.
 */
export function planEdit(card: PlanApprovalCard, draft: string | undefined) {
	if (draft === undefined) return { changed: false, emptied: false }
	const emptied = !draft.trim()
	return { changed: lines(draft) !== lines(card.plan), emptied }
}

export function planApprovalResponse(
	card: PlanApprovalCard,
	choice:
		| { mode: PlanApprovalMode; guarding: boolean; draft?: string | undefined }
		| { feedback: string },
): QuestionResponse | undefined {
	if ('mode' in choice) {
		if (choice.guarding || !card.modes.some(({ mode }) => mode === choice.mode)) return undefined
		const { changed, emptied } = planEdit(card, choice.draft)
		if (emptied) return undefined
		return {
			kind: 'answer',
			answers: [{ questionId: card.revision, selectedOptionIds: [choice.mode] }],
			...(changed && choice.draft !== undefined ? { plan: lines(choice.draft) } : {}),
		}
	}
	const feedback = choice.feedback.trim()
	if (!feedback) return undefined
	return {
		kind: 'answer',
		answers: [{ questionId: card.revision, selectedOptionIds: [], freeText: feedback }],
	}
}
