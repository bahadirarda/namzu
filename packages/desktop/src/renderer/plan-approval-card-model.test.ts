import { afterEach, expect, it, vi } from 'vitest'
import type { PlanApprovalCard } from '../shared/question-protocol.js'
import { CLICK_GUARD_MS, createClickGuard } from './approval-gate.js'
import { planApprovalResponse, planEdit } from './plan-approval-card-model.js'

const card: PlanApprovalCard = {
	name: 'the plan',
	plan: '# Prepare the file',
	revision: 'a'.repeat(64),
	modes: [{ mode: 'accept-edits', label: 'Yes, and auto-accept edits' }],
}

afterEach(() => vi.useRealTimers())

it('holds the approval from an in-flight key until the card settles', () => {
	vi.useFakeTimers()
	const guard = createClickGuard(() => {})
	const accept = () =>
		planApprovalResponse(card, {
			mode: 'accept-edits',
			guarding: guard.active(),
		})
	expect(accept()).toBeUndefined()
	vi.advanceTimersByTime(CLICK_GUARD_MS - 1)
	expect(accept()).toBeUndefined()
	vi.advanceTimersByTime(1)
	expect(accept()).toEqual({
		kind: 'answer',
		answers: [{ questionId: card.revision, selectedOptionIds: ['accept-edits'] }],
	})
	guard.dispose()
})

it('sends feedback with the shown revision and never approves an unoffered mode', () => {
	expect(planApprovalResponse(card, { mode: 'bypass', guarding: false })).toBeUndefined()
	expect(planApprovalResponse(card, { feedback: '   ' })).toBeUndefined()
	expect(planApprovalResponse(card, { feedback: '  Add verification.  ' })).toEqual({
		kind: 'answer',
		answers: [
			{
				questionId: card.revision,
				selectedOptionIds: [],
				freeText: 'Add verification.',
			},
		],
	})
})

it('sends a changed plan with the approval, and only a changed one', () => {
	const yes = (draft: string | undefined) =>
		planApprovalResponse(card, { mode: 'accept-edits', guarding: false, draft })
	const plain = {
		kind: 'answer',
		answers: [{ questionId: card.revision, selectedOptionIds: ['accept-edits'] }],
	}
	expect(yes(undefined)).toEqual(plain)
	expect(yes(card.plan)).toEqual(plain)
	expect(yes('# Prepare two files')).toEqual({ ...plain, plan: '# Prepare two files' })
	expect(planEdit(card, '# Prepare two files')).toEqual({ changed: true, emptied: false })
	expect(planEdit(card, card.plan)).toEqual({ changed: false, emptied: false })
	// Nothing left to approve.
	expect(planEdit(card, ' \n ').emptied).toBe(true)
	expect(yes(' \n ')).toBeUndefined()
})

it('reads a text box that changed only its line endings as unchanged', () => {
	const windows = { ...card, plan: '# Prepare\r\n\r\nThe file.\r\n' }
	expect(planEdit(windows, '# Prepare\n\nThe file.\n').changed).toBe(false)
})
