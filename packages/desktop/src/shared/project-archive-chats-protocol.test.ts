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

// One word for a conversation: .changeset/one-word-conversation-desktop.md.
describe('archiveProjectChatsCopy', () => {
	it('asks plainly when nothing is working', () => {
		expect(archiveProjectChatsCopy('App', 7, 0)).toEqual({
			title: 'Archive 7 conversations?',
			description:
				'This will archive the conversations in App. You can find them later in your archived conversations.',
			actionLabel: 'Archive all',
			pendingLabel: 'Archiving\u2026',
		})
	})
	it('says one conversation in the singular', () => {
		expect(archiveProjectChatsCopy('App', 1, 0).title).toBe('Archive 1 conversation?')
	})
	it('says that working conversations are stopped', () => {
		const copy = archiveProjectChatsCopy('App', 3, 2)
		expect(copy.actionLabel).toBe('Stop and archive')
		expect(copy.description).toContain(
			'2 conversations are still working: archiving will stop any ongoing work.',
		)
		expect(archiveProjectChatsCopy('App', 3, 1).description).toContain(
			'1 conversation is still working',
		)
	})
	it('counts working threads as work that is stopped, beside the replies', () => {
		const alone = archiveProjectChatsCopy('App', 3, 0, 2)
		expect(alone.actionLabel).toBe('Stop and archive')
		expect(alone.description).toContain('2 threads are still working: archiving will stop')
		expect(alone.description).not.toContain('conversation is still working')
		expect(archiveProjectChatsCopy('App', 3, 1, 1).description).toContain(
			'1 conversation is still working. A thread is still working:',
		)
	})
	it('gives no number when older conversations are not all counted', () => {
		expect(archiveProjectChatsCopy('App', 50, 0, 0, true).title).toBe('Archive all conversations?')
	})
})

describe('archiveProjectChatsNotice', () => {
	it('names what was archived and what stayed', () => {
		expect(archiveProjectChatsNotice('App', { archived: 2, skipped: 0 })).toBe(
			'Archived 2 conversations in App.',
		)
		expect(archiveProjectChatsNotice('App', { archived: 1, skipped: 1 })).toBe(
			'Archived 1 conversation in App. 1 conversation stayed because it is busy.',
		)
		expect(archiveProjectChatsNotice('App', { archived: 0, skipped: 0 })).toBe(
			'App has no conversations to archive.',
		)
	})
})
