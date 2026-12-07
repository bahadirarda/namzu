import { describe, expect, it } from 'vitest'
import {
	MOVE_RUNNING_REASON,
	MOVE_STAYS_BEHIND,
	type MoveConversationsResult,
	moveFailureText,
	movePickerIntro,
	moveResultText,
	movedView,
} from './move-conversation.js'
import type { ConversationView } from './protocol.js'

const view: ConversationView = {
	id: 'old',
	projectId: 'a',
	title: 'Plan',
	updatedAt: '2026-12-01T00:00:00.000Z',
	pinned: true,
	promptSuggestion: 'Run the tests',
	replied: true,
}
const moved = (id: string) => ({ from: `old-${id}`, view: { ...view, id } })

describe('movedView', () => {
	it('takes the new id, place and title and drops what belongs to the old place', () => {
		const next = movedView(view, { id: 'new', title: 'Plan' }, 'b')
		expect(next).toEqual({
			id: 'new',
			projectId: 'b',
			title: 'Plan',
			updatedAt: '2026-12-01T00:00:00.000Z',
			replied: true,
		})
		expect(next).not.toHaveProperty('pinned')
	})
})

describe('notices', () => {
	const base: MoveConversationsResult = { projectId: 'b', moved: [], failed: [] }
	it('names one move and several', () => {
		expect(moveResultText({ ...base, moved: [moved('1')] }, 'Docs')).toBe('Moved to Docs.')
		expect(moveResultText({ ...base, moved: [moved('1'), moved('2'), moved('3')] }, 'Docs')).toBe(
			'3 conversations moved to Docs.',
		)
	})
	it('tells a running conversation to wait', () => {
		const failed = [{ id: 'x', title: 'Plan', reason: 'running' as const, message: 'x' }]
		expect(moveResultText({ ...base, failed }, 'Docs')).toBe(
			`Couldn’t move Plan. ${MOVE_RUNNING_REASON}`,
		)
		expect(moveFailureText(failed[0] as (typeof failed)[number])).toContain('Wait for the reply')
	})
	it('says how many could not move, and that the person can try again', () => {
		const failed = ['1', '2'].map((id) => ({
			id,
			title: id,
			reason: 'other' as const,
			message: 'm',
		}))
		expect(moveResultText({ ...base, failed }, 'Docs')).toBe(
			'Couldn’t move 2 conversations. You can try again.',
		)
		expect(
			moveResultText({ ...base, moved: [moved('1')], failed: failed.slice(0, 1) }, 'Docs'),
		).toBe('Moved to Docs. 1 conversation could not be moved. You can try again.')
	})
})

describe('copy', () => {
	it('names the current project in the picker and the count for several', () => {
		expect(movePickerIntro(1, 'Docs')).toBe(
			'This conversation is in Docs. Choose a different project.',
		)
		expect(movePickerIntro(3, null)).toBe('Choose one project for all of them.')
	})
	it('lists what stays behind and mentions no terminal command', () => {
		expect(MOVE_STAYS_BEHIND.length).toBeGreaterThanOrEqual(4)
		for (const line of MOVE_STAYS_BEHIND) expect(line).not.toMatch(/namzu |`/)
	})
})
