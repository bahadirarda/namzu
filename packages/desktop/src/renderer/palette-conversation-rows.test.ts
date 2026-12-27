import { expect, it } from 'vitest'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView } from '../shared/protocol.js'
import { paletteConversationRows } from './palette-conversation-rows.js'

const view = (id: string, pinned = false): ConversationView => ({
	id,
	projectId: 'p',
	title: id,
	updatedAt: '2026-10-04T00:00:00.000Z',
	...(pinned ? { pinned: true as const } : {}),
})
const thread = (over: Partial<ThreadState>) =>
	({ running: false, messages: [], permissions: [], ...over }) as unknown as ThreadState

it('opens with what waits for the person, then what runs, each conversation once', () => {
	const rows = [
		view('new'),
		view('running', true),
		view('asks', true),
		view('kept', true),
		view('old'),
	]
	const listed = paletteConversationRows(
		rows,
		{
			running: thread({ running: true }),
			asks: thread({
				running: true,
				permissions: [{ id: 'q', calls: [{ name: 'bash' }] }] as never,
			}),
		},
		new Set(['new']),
		1,
	)
	expect(listed.map((row) => [row.view.id, row.group, row.atRest])).toEqual([
		['asks', 'Needs you', true],
		['running', 'Running', true],
		['kept', 'Pinned', true],
		['new', 'Recent', true],
		['old', 'Conversations', false],
	])
	expect(listed.map((row) => row.glyph.kind)).toEqual([
		'permission',
		'running',
		'idle',
		'unread',
		'idle',
	])
})
