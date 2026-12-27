import { describe, expect, it, vi } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { type AppActionsHost, runAppAction } from './app-actions.js'

/** What a reply may ask of the conversation list, as the app carries it out. */

const row = (id: string, updatedAt: string, more: Partial<ConversationView> = {}) =>
	({ id, title: `Title ${id}`, updatedAt, projectId: 'p', ...more }) as ConversationView

function host(rows: ConversationView[] = [], archived: ConversationView[] = []) {
	const actions = {
		self: 'me',
		projects: () => [
			{ id: 'p', name: 'Site' },
			{ id: 'broken', name: 'Gone' },
		],
		list: vi.fn(async (project: string) => {
			if (project === 'broken') throw new Error('unreadable')
			return rows
		}),
		archived: vi.fn(async (project: string) => (project === 'broken' ? [] : archived)),
		running: (id: string) => id === 'me',
		named: (id: string) => id === 'mine',
		title: (id: string) => (id === 'mine' ? 'Release plan' : undefined),
		rename: vi.fn(async () => {}),
		pin: vi.fn(async () => {}),
		archive: vi.fn(async () => {}),
		archiveWhenDone: vi.fn(),
		unarchive: vi.fn(async () => {}),
		open: vi.fn(),
	}
	return {
		actions,
		run: (p: Record<string, unknown>) => runAppAction(actions as AppActionsHost, p),
	}
}

describe('listing for a reply', () => {
	it('names who titled each, leaves Pals out, and says which folder could not be read', async () => {
		const { run, actions } = host(
			[
				row('me', '2026-12-03', { pinned: true }),
				row('mine', '2026-12-04'),
				row('pal', '2026-12-05', { palId: 'x' } as never),
			],
			[row('old', '2026-12-01')],
		)
		expect(await run({ action: 'list' })).toEqual({
			conversations: [
				{ id: 'mine', title: 'Title mine', project: 'Site', updatedAt: '2026-12-04', named: true },
				{
					id: 'me',
					title: 'Title me',
					project: 'Site',
					updatedAt: '2026-12-03',
					pinned: true,
					running: true,
					current: true,
				},
			],
			unreadProjects: ['Gone'],
		})
		expect(actions.archived).not.toHaveBeenCalled()
		const all = await run({ action: 'list', archived: true })
		expect((all.conversations as { id: string; archived?: true }[]).at(-1)).toMatchObject({
			id: 'old',
			archived: true,
		})
	})

	it('gives the newest two hundred and counts the rest', async () => {
		const rows = Array.from({ length: 205 }, (_, i) => row(`c${i}`, String(1000 + i)))
		const listed = await host(rows).run({ action: 'list' })
		expect(listed.conversations).toHaveLength(200)
		expect((listed.conversations as { id: string }[])[0]?.id).toBe('c204')
		expect(listed.more).toBe(5)
	})
})

describe('changing the list for a reply', () => {
	it('does not replace a title that changed since it was listed', async () => {
		const { run, actions } = host()
		expect(
			await run({ action: 'rename', conversationId: 'mine', title: 'New', was: 'Old name' }),
		).toMatchObject({ error: expect.stringContaining('changed since it was listed') })
		expect(actions.rename).not.toHaveBeenCalled()
		await run({ action: 'rename', conversationId: 'mine', title: 'New', was: 'Release plan' })
		expect(actions.rename).toHaveBeenCalledExactlyOnceWith('mine', 'New')
	})

	it('archives the asking conversation only once its reply has ended', async () => {
		const { run, actions } = host()
		expect(await run({ action: 'archive', conversationId: 'self' })).toEqual({ deferred: true })
		expect(await run({ action: 'archive', conversationId: 'me' })).toEqual({ deferred: true })
		expect(actions.archive).not.toHaveBeenCalled()
		expect(actions.archiveWhenDone).toHaveBeenCalledTimes(2)
		expect(await run({ action: 'archive', conversationId: 'other' })).toEqual({})
		expect(actions.archive).toHaveBeenCalledExactlyOnceWith('other')
	})

	it('has no way to delete, and does nothing it was not named for', async () => {
		const { run, actions } = host()
		expect(await run({ action: 'delete', conversationId: 'other' })).toHaveProperty('error')
		expect(await run({ action: 'rename', conversationId: 'other', title: '  ' })).toHaveProperty(
			'error',
		)
		expect(await run({ action: 'archive' })).toHaveProperty('error')
		for (const change of [actions.rename, actions.pin, actions.archive, actions.unarchive])
			expect(change).not.toHaveBeenCalled()
	})

	it('opens a file with its line, the changes or a terminal, and nothing else', async () => {
		const { run, actions } = host()
		await run({ action: 'open', file: 'a.ts', line: 3 })
		await run({ action: 'open', file: 'a.ts', line: 0 })
		await run({ action: 'open', changes: true })
		await run({ action: 'open', terminal: true })
		expect(await run({ action: 'open', file: '' })).toHaveProperty('error')
		expect(actions.open.mock.calls.map(([target]) => target)).toEqual([
			{ file: 'a.ts', line: 3 },
			{ file: 'a.ts' },
			{ changes: true },
			{ terminal: true },
		])
	})
})
