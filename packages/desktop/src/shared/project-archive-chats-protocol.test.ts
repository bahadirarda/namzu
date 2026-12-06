import { describe, expect, it } from 'vitest'
import {
	archiveProjectChatsCopy,
	archiveProjectChatsNotice,
	isArchiveProjectChatsResult,
	parseArchiveProjectChatsOptions,
} from './project-archive-chats-protocol.js'

describe('parseArchiveProjectChatsOptions', () => {
	it('accepts exactly { stopRunning: boolean }', () => {
		expect(parseArchiveProjectChatsOptions({ stopRunning: true })).toEqual({ stopRunning: true })
		expect(parseArchiveProjectChatsOptions({ stopRunning: false })).toEqual({ stopRunning: false })
	})
	it.each([undefined, null, [], 'x', {}, { stopRunning: 'yes' }, { stopRunning: true, extra: 1 }])(
		'refuses %j',
		(value) => {
			expect(() => parseArchiveProjectChatsOptions(value)).toThrow('Invalid archive request.')
		},
	)
})

describe('isArchiveProjectChatsResult', () => {
	it('reads two whole counts', () => {
		expect(isArchiveProjectChatsResult({ archived: 3, skipped: 0 })).toBe(true)
		expect(isArchiveProjectChatsResult({ archived: -1, skipped: 0 })).toBe(false)
		expect(isArchiveProjectChatsResult({ archived: 1.5, skipped: 0 })).toBe(false)
		expect(isArchiveProjectChatsResult({ archived: 1 })).toBe(false)
		expect(isArchiveProjectChatsResult(null)).toBe(false)
	})
})

describe('archiveProjectChatsCopy', () => {
	it('asks plainly when nothing is working', () => {
		expect(archiveProjectChatsCopy('App', 7, 0)).toEqual({
			title: 'Archive 7 chats?',
			description:
				'This will archive the chats in App. You can find them later in your archived chats.',
			actionLabel: 'Archive all',
			pendingLabel: 'Archiving\u2026',
		})
	})
	it('says one chat in the singular', () => {
		expect(archiveProjectChatsCopy('App', 1, 0).title).toBe('Archive 1 chat?')
	})
	it('says that working chats are stopped', () => {
		const copy = archiveProjectChatsCopy('App', 3, 2)
		expect(copy.actionLabel).toBe('Stop and archive')
		expect(copy.description).toContain(
			'2 chats are still working: archiving will stop any ongoing work.',
		)
		expect(archiveProjectChatsCopy('App', 3, 1).description).toContain('1 chat is still working')
	})
})

describe('archiveProjectChatsNotice', () => {
	it('names what was archived and what stayed', () => {
		expect(archiveProjectChatsNotice('App', { archived: 2, skipped: 0 })).toBe(
			'Archived 2 chats in App.',
		)
		expect(archiveProjectChatsNotice('App', { archived: 1, skipped: 1 })).toBe(
			'Archived 1 chat in App. 1 chat stayed because it is busy.',
		)
		expect(archiveProjectChatsNotice('App', { archived: 0, skipped: 0 })).toBe(
			'App has no chats to archive.',
		)
	})
})
