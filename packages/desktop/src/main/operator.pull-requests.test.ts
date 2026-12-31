import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConversationView } from '../shared/protocol.js'
import { PULL_REQUEST_LINK_NOTIFICATION } from '../shared/pull-request-marks.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'

const URL_ONE = 'https://github.com/acme/app/pull/1'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

const saved = (id: string, more: Partial<ConversationView> = {}) => ({
	view: {
		id,
		projectId: 'project',
		title: `Title of ${id}`,
		updatedAt: '2026-10-04T00:00:00.000Z',
		...more,
	},
	// The engine knows each conversation under another id than its row.
	runtimeSessionId: `runtime-${id}`,
	hasPrompted: true,
	draft: '',
})

async function setup(conversations = [saved('saved')], env: NodeJS.ProcessEnv = {}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-operator-pr-'))
	const other = await mkdtemp(join(tmpdir(), 'namzu-desktop-operator-pr-target-'))
	directories.push(root, other)
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [{ id: 'project', path: process.cwd() }],
		conversations,
		projectDrafts: [],
		attachments: [],
	})
	const links = { link: vi.fn(), listed: vi.fn(), forget: vi.fn(), move: vi.fn() }
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...env },
		},
		() => {},
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		{ pullRequests: links },
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	return { owner, project, other, links }
}

describe('which conversation is told of a pull request', () => {
	it('is the row of the conversation the engine names, for its list and its notice', async () => {
		const rows = [
			{
				id: 'runtime-saved',
				title: 'Title of saved',
				updatedAt: '2026-10-04T00:00:00.000Z',
				pr: { url: URL_ONE },
			},
		]
		const h = await setup(undefined, { FIXTURE_LIST_ROWS: JSON.stringify(rows) })
		await h.owner.listConversations(h.project.id)
		expect(h.links.listed).toHaveBeenLastCalledWith([{ id: 'saved', url: URL_ONE }])
		const inside = h.owner as unknown as {
			projects: Map<string, unknown>
			onFrame(project: unknown, frame: Record<string, unknown>): void
		}
		const open = inside.projects.get(h.project.id)
		inside.onFrame(open, {
			method: PULL_REQUEST_LINK_NOTIFICATION,
			params: { sessionId: 'runtime-saved', url: URL_ONE },
		})
		expect(h.links.link).toHaveBeenCalledExactlyOnceWith('saved', URL_ONE)
		// A conversation this app does not hold is nobody's row.
		inside.onFrame(open, {
			method: PULL_REQUEST_LINK_NOTIFICATION,
			params: { sessionId: 'somebody-else', url: URL_ONE },
		})
		expect(h.links.link).toHaveBeenCalledOnce()
	})

	it('follows a conversation moved to another project', async () => {
		const h = await setup()
		const target = await h.owner.openProject(h.other)
		await h.owner.listConversations(h.project.id)
		const result = await h.owner.moveConversations(['saved'], target.id)
		expect(h.links.move).toHaveBeenCalledExactlyOnceWith('saved', result.moved[0]?.view.id)
		expect(h.links.forget).not.toHaveBeenCalled()
	})

	it('forgets a conversation only once it is deleted', async () => {
		const h = await setup([saved('saved'), saved('kept')], {
			FIXTURE_DELETE: 'refuse',
		})
		await h.owner.listConversations(h.project.id)
		await expect(h.owner.deleteConversation('saved')).rejects.toThrow()
		expect(h.links.forget).not.toHaveBeenCalled()

		const gone = await setup([saved('saved'), saved('kept')], { FIXTURE_DELETE: 'yes' })
		await gone.owner.listConversations(gone.project.id)
		await gone.owner.deleteConversation('saved')
		const forgotten = gone.links.forget.mock.calls.flatMap((call) => call[0] as string[])
		expect(forgotten).toContain('saved')
		expect(forgotten).not.toContain('kept')
	})
})

describe('the conversations the tray and Dock menus offer', () => {
	it('names each by its own row, once, in the first list it belongs to', async () => {
		const h = await setup([
			saved('pinned', { pinned: true, updatedAt: '2026-10-01T00:00:00.000Z' }),
			saved('older', { updatedAt: '2026-10-02T00:00:00.000Z' }),
			saved('newer', { updatedAt: '2026-10-03T00:00:00.000Z' }),
			saved('waiting', { pinned: true }),
			saved('running'),
			saved('unread'),
		])
		await h.owner.listConversations(h.project.id)
		const inside = h.owner as unknown as {
			conversations: Map<string, { projection: { running: boolean } }>
		}
		const running = inside.conversations.get('running')
		if (!running) throw new Error('missing conversation')
		running.projection.running = true
		h.owner.setConversationUnread('unread', true)
		const lists = h.owner.menuConversations(['waiting'])
		const ids = Object.fromEntries(
			Object.entries(lists).map(([name, rows]) => [
				name,
				(rows as { id: string }[]).map((row) => row.id),
			]),
		)
		expect(ids).toEqual({
			waiting: ['waiting'],
			running: ['running'],
			unread: ['unread'],
			pinned: ['pinned'],
			recent: ['newer', 'older'],
		})
		expect(lists.waiting[0]?.title).toBe('Title of waiting')
		running.projection.running = false
	})

	it('leaves out a Pal’s conversations and one that was deleted', async () => {
		const h = await setup([saved('gone'), saved('pal'), saved('kept')], {
			FIXTURE_DELETE: 'yes',
		})
		await h.owner.listConversations(h.project.id)
		const inside = h.owner as unknown as {
			conversations: Map<string, { view: { palId?: string } }>
		}
		const pal = inside.conversations.get('pal')
		if (!pal) throw new Error('missing conversation')
		pal.view.palId = 'a-pal'
		await h.owner.deleteConversation('gone')
		expect(h.owner.menuConversations().recent.map((row) => row.id)).toEqual(['kept'])
	})
})
