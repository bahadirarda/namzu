import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { type SidebarPress, pressedRow } from './sidebar-press.js'

/** An element with only what a press asks of it: what it is, and what it is in. */
class Box {
	constructor(
		readonly is: string,
		readonly inside?: Box,
		readonly dataset: Record<string, string> = {},
	) {}
	closest(selector: string): Box | null {
		return this.is === selector ? this : (this.inside?.closest(selector) ?? null)
	}
}
beforeEach(() => void vi.stubGlobal('Element', Box))
afterEach(() => void vi.unstubAllGlobals())

const conversations = [{ id: 'talk', projectId: 'work' }] as ConversationView[]
const press = (target: unknown, more: Partial<SidebarPress> = {}): SidebarPress => ({
	button: 0,
	shiftKey: false,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	target: target as EventTarget,
	...more,
})
const conversation = (dataset: Record<string, string>) =>
	new Box(
		'span',
		new Box('.sidebar-conversation-button', new Box('[data-thread-item]', undefined, dataset)),
	)

describe('a press that begins in the sidebar', () => {
	it('says which conversation it opens, or which project for its chat', () => {
		const row = conversation({ sessionId: 'talk' })
		expect(pressedRow(press(row), conversations)).toEqual({
			projectId: 'work',
			id: 'talk',
		})
		const group = new Box('[data-project-group]', undefined, {
			projectGroup: 'work',
		})
		const project = new Box('span', new Box('.project-row', group))
		expect(pressedRow(press(project), conversations)).toEqual({
			projectId: 'work',
		})
		// Beside the row, in the same group: its menu, or the button that folds it.
		expect(pressedRow(press(new Box('button', group)), conversations)).toBeUndefined()
	})

	it('says nothing where the press opens nothing here', () => {
		const row = conversation({ sessionId: 'talk' })
		for (const other of [
			{ button: 2 },
			{ shiftKey: true },
			{ ctrlKey: true },
			{ metaKey: true },
			{ altKey: true },
		])
			expect(pressedRow(press(row, other), conversations)).toBeUndefined()
		const archived = conversation({ sessionId: 'talk', archivedRow: 'true' })
		expect(pressedRow(press(archived), conversations)).toBeUndefined()
		expect(pressedRow(press(conversation({ sessionId: 'gone' })), conversations)).toBeUndefined()
		expect(pressedRow(press(null), conversations)).toBeUndefined()
	})
})
