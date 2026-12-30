import { describe, expect, it } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import {
	type NoticedRun,
	keepRunName,
	noticeClickAction,
	noticeOwnerComing,
} from './notice-target.js'

const row = (id: string, projectId?: string) => ({ id, projectId }) as ConversationView

describe('the project a clicked notification is about', () => {
	const projects = [
		{ id: 'here', path: '/here', status: 'ready' as const },
		{ id: 'coming', path: '/coming', status: 'connecting' as const },
	]
	it('is waited for while it connects, by the project or by the folder of the run', () => {
		expect(noticeOwnerComing(projects, { projectId: 'coming' })).toBe(true)
		expect(noticeOwnerComing(projects, { folder: '/coming' })).toBe(true)
		expect(noticeOwnerComing(projects, { projectId: 'here' })).toBe(false)
		expect(noticeOwnerComing(projects, { folder: '/here' })).toBe(false)
	})
	it('may be any that still connects when nothing says which', () => {
		expect(noticeOwnerComing(projects, {})).toBe(true)
		expect(noticeOwnerComing(projects.slice(0, 1), {})).toBe(false)
	})
	it('keeps what is known of the run already', () => {
		const runs = new Map<string, NoticedRun>([['a', { name: 'digest', folder: '/here' }]])
		keepRunName(runs, 'a', 'other')
		keepRunName(runs, 'b', 'digest')
		keepRunName(runs, 'c')
		keepRunName(runs, 'd', 'digest', '/there')
		expect([...runs]).toEqual([
			['a', { name: 'digest', folder: '/here' }],
			['b', { name: 'digest' }],
			['d', { name: 'digest', folder: '/there' }],
		])
	})
})

describe('a clicked notification', () => {
	const open = { loaded: true, frozen: false }
	it('opens the conversation when the list has it', () => {
		const a = row('a', 'p')
		expect(noticeClickAction('a', { ...open, conversations: [a] })).toEqual({
			kind: 'open',
			view: a,
		})
	})
	it('goes Home when the loaded list does not have it, or it has no project', () => {
		expect(noticeClickAction('a', { ...open, conversations: [row('b', 'p')] })).toEqual({
			kind: 'home',
		})
		expect(noticeClickAction('a', { ...open, conversations: [row('a')] })).toEqual({ kind: 'home' })
	})
	it('waits for the list to load instead of guessing, and for a frozen window', () => {
		expect(noticeClickAction('a', { loaded: false, frozen: false, conversations: [] })).toEqual({
			kind: 'wait',
		})
		expect(
			noticeClickAction('a', { ...open, frozen: true, conversations: [row('a', 'p')] }),
		).toEqual({
			kind: 'wait',
		})
	})
	it('does not go Home into something else that is being opened, but opens what it finds', () => {
		const a = row('a', 'p')
		expect(noticeClickAction('a', { ...open, busy: true, conversations: [] }).kind).toBe('wait')
		expect(noticeClickAction('a', { ...open, busy: true, conversations: [a] }).kind).toBe('open')
	})
	it('opens it once the list arrives', () => {
		const a = row('a', 'p')
		expect(noticeClickAction('a', { loaded: false, frozen: false, conversations: [a] }).kind).toBe(
			'open',
		)
	})
})
