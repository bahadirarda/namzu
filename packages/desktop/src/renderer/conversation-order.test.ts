import { expect, it } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { compareConversationOrder, compareConversationRecency } from './conversation-order.js'

const conversations: ConversationView[] = [
	{ id: 'c', projectId: 'docs', title: 'Notes', updatedAt: '2026-10-01T09:00:00Z' },
	{ id: 'a', projectId: 'app', title: 'Navigation', updatedAt: '2026-10-01T09:00:00Z' },
	{ id: 'b', projectId: 'app', title: 'Composer', updatedAt: '2026-10-01T09:00:00Z' },
]
const orderedIds = (rows: ConversationView[]) =>
	[...rows].sort(compareConversationRecency).map((row) => row.id)

it('retains equal-date order when project refreshes replace and append their records', () => {
	const initialOrder = orderedIds(conversations)
	let refreshed = [...conversations]
	for (const projectId of ['docs', 'app', 'docs']) {
		const returned = conversations
			.filter((row) => row.projectId === projectId)
			.reverse()
			.map((row) => ({ ...row, title: `${row.title} refreshed` }))
		refreshed = [...refreshed.filter((row) => row.projectId !== projectId), ...returned]
		expect(orderedIds(refreshed)).toEqual(initialOrder)
	}
})

it('moves a conversation for a newer saved timestamp while retaining the remaining order', () => {
	const refreshed = conversations.map((row) =>
		row.id === 'c' ? { ...row, updatedAt: '2026-10-01T10:00:00Z' } : row,
	)
	expect(orderedIds(refreshed)[0]).toBe('c')
	expect(orderedIds(refreshed).slice(1)).toEqual(
		orderedIds(conversations).filter((id) => id !== 'c'),
	)
})

it('puts pinned conversations first and keeps recency inside each side', () => {
	const rows: ConversationView[] = [
		{ id: 'new', projectId: 'p', title: 'New', updatedAt: '2026-10-03T09:00:00Z' },
		{
			id: 'old-pinned',
			projectId: 'p',
			title: 'Old',
			updatedAt: '2026-10-01T09:00:00Z',
			pinned: true,
		},
		{ id: 'mid', projectId: 'p', title: 'Mid', updatedAt: '2026-10-02T09:00:00Z' },
		{
			id: 'new-pinned',
			projectId: 'p',
			title: 'Pinned',
			updatedAt: '2026-10-04T09:00:00Z',
			pinned: true,
		},
	]
	expect([...rows].sort(compareConversationOrder).map((row) => row.id)).toEqual([
		'new-pinned',
		'old-pinned',
		'new',
		'mid',
	])
})

it('unpinning returns a conversation to its recency position', () => {
	const rows: ConversationView[] = [
		{ id: 'a', projectId: 'p', title: 'A', updatedAt: '2026-10-03T09:00:00Z' },
		{ id: 'b', projectId: 'p', title: 'B', updatedAt: '2026-10-01T09:00:00Z', pinned: true },
	]
	const unpinned = rows.map(({ pinned: _pinned, ...row }) => row)
	expect([...unpinned].sort(compareConversationOrder).map((row) => row.id)).toEqual(['a', 'b'])
})

it('puts the later conversation (the larger time-ordered id) first when timestamps tie', () => {
	const tied = (id: string): ConversationView => ({
		id,
		projectId: 'p',
		title: id,
		updatedAt: '2026-10-01T09:00:00Z',
	})
	const welcome = tied('01a125db-6143-70f7-bd57-abffeb6e0c3a')
	const run = tied('01a125db-67d0-7366-8a7f-f653bb8342db')
	expect([welcome, run].sort(compareConversationRecency)[0]).toBe(run)
	expect([run, welcome].sort(compareConversationRecency)[0]).toBe(run)
})

import { recordLocalActivity, withLocalActivity } from './conversation-order.js'

const row = (id: string, updatedAt: string, pinned?: true): ConversationView => ({
	id,
	projectId: 'p',
	title: id,
	updatedAt,
	...(pinned ? { pinned } : {}),
})
const order = (rows: ConversationView[]) =>
	[...rows].sort(compareConversationOrder).map((item) => item.id)

it('lifts the conversation that was just worked in to the top of its project', () => {
	const rows = [
		row('new', '2026-12-01T10:00:00Z'),
		row('mid', '2026-12-01T09:00:00Z'),
		row('old', '2026-12-01T08:00:00Z'),
	]
	const activity = recordLocalActivity({}, 'old', new Date('2026-12-01T11:00:00Z'))
	expect(order(withLocalActivity(rows, activity))).toEqual(['old', 'new', 'mid'])
})

it('never moves a stamp backwards and returns the same object for a repeat', () => {
	const first = recordLocalActivity({}, 'a', new Date('2026-12-01T11:00:00Z'))
	expect(recordLocalActivity(first, 'a', new Date('2026-12-01T10:00:00Z'))).toBe(first)
	expect(recordLocalActivity(first, 'a', new Date('2026-12-01T11:00:00Z'))).toBe(first)
})

it('a refreshed list with an older saved time does not send the row back down', () => {
	const activity = recordLocalActivity({}, 'a', new Date('2026-12-01T11:00:00Z'))
	const refreshed = [row('b', '2026-12-01T10:00:00Z'), row('a', '2026-12-01T08:00:00Z')]
	expect(order(withLocalActivity(refreshed, activity))).toEqual(['a', 'b'])
})

it('a later saved time wins over an earlier local stamp', () => {
	const activity = recordLocalActivity({}, 'a', new Date('2026-12-01T09:00:00Z'))
	const rows = withLocalActivity([row('a', '2026-12-01T10:00:00Z')], activity)
	expect(rows[0]?.updatedAt).toBe('2026-12-01T10:00:00Z')
})

it('keeps pinned rows first and ties newer-id first', () => {
	const rows = [
		row('a', '2026-12-01T10:00:00Z'),
		row('b', '2026-12-01T10:00:00Z'),
		row('p', '2026-12-01T01:00:00Z', true),
	]
	const activity = recordLocalActivity({}, 'a', new Date('2026-12-01T10:00:00Z'))
	expect(order(withLocalActivity(rows, activity))).toEqual(['p', 'b', 'a'])
})

it('the first five of the sorted list are what a folded project keeps', () => {
	const rows = ['1', '2', '3', '4', '5', '6'].map((id, index) =>
		row(id, `2026-12-01T0${index}:00:00Z`),
	)
	const activity = recordLocalActivity({}, '1', new Date('2026-12-02T00:00:00Z'))
	expect(order(withLocalActivity(rows, activity)).slice(0, 5)).toEqual(['1', '6', '5', '4', '3'])
})
