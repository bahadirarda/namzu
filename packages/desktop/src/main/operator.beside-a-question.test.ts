import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'

/**
 * What an engine asks of the app during a reply: a password box, and changes to the conversation
 * list. The engine is the isolated fixture; it echoes what it was answered as its reply.
 */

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

const PASSWORD = {
	method: 'namzu/secret/ask',
	params: { requestId: 'r1', prompt: 'Password:', program: 'ssh', command: 'ssh host' },
}
const act = (params: Record<string, unknown>) => ({ method: 'namzu/app/act', params })

async function setup(
	requests: unknown[],
	options: {
		windowOpen?: () => boolean
		env?: NodeJS.ProcessEnv
		otherEngine?: 'codex-cli'
	} = {},
) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-beside-'))
	directories.push(root)
	const log = join(root, 'requests.ndjson')
	const store = new DesktopConversationStore(root)
	store.write({
		version: 1,
		projects: [{ id: 'project', path: process.cwd() }],
		conversations: ['saved', 'other'].map((id) => ({
			view: {
				id,
				projectId: 'project',
				title: `Title of ${id}`,
				updatedAt: '2026-10-04T00:00:00.000Z',
				...(options.otherEngine && id === 'other' ? { harness: options.otherEngine } : {}),
			},
			runtimeSessionId: `runtime-${id}`,
			hasPrompted: true,
			draft: '',
			draftSettings: { options: {} },
			providerSelection: { provider: 'fixture', model: 'model' },
		})),
		projectDrafts: [],
		attachments: [],
	})
	const events: DesktopEvent[] = []
	const archived: string[] = []
	const replaced: [string, string][] = []
	let heard: () => void = () => {}
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HOST_REQUESTS: JSON.stringify(requests),
				FIXTURE_ARCHIVE: '1',
				...options.env,
			},
		},
		(event) => {
			events.push(event)
			heard()
		},
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			...(options.windowOpen ? { windowOpen: options.windowOpen } : {}),
			conversationArchived: (id: string) => {
				archived.push(id)
				heard()
			},
			conversationReplaced: (from: string, to: string) => replaced.push([from, to]),
		} as never,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	await owner.openConversation(project.id, 'saved')
	/** Waits on the app's own events, never on the clock. */
	const until = async (met: () => boolean) => {
		while (!met())
			await new Promise<void>((resolve) => {
				heard = resolve
			})
	}
	const ended = () =>
		until(() =>
			events.some(
				(event) => event.kind === 'state' && event.sessionId === 'saved' && !event.running,
			),
		)
	const answered = async () => {
		await ended()
		const opened = await owner.openConversation(project.id, 'saved')
		return JSON.parse((opened.thread?.messages.at(-1) as { text: string }).text) as unknown[]
	}
	const methods = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => (JSON.parse(line) as { method: string }).method)
	return { owner, project, events, archived, replaced, until, answered, methods }
}

const kind = (events: DesktopEvent[], name: DesktopEvent['kind']) =>
	events.filter((event) => event.kind === name)

describe('a password a running command asks for', () => {
	it('is asked in that conversation and answered to the engine, and kept nowhere', async () => {
		const view = await setup([PASSWORD])
		const sent = view.owner.send('saved', 'push it')
		await view.until(() => kind(view.events, 'secret-prompt').length > 0)
		expect(kind(view.events, 'secret-prompt')).toMatchObject([
			{ sessionId: 'saved', prompt: { requestId: 'r1' } },
		])
		expect(view.owner.secretPrompts('saved').map((prompt) => prompt.requestId)).toEqual(['r1'])
		expect(view.owner.secretPrompts('other')).toEqual([])
		view.owner.answerSecret('other', 'r1', 'wrong-place')
		expect(view.owner.secretPrompts('saved')).toHaveLength(1)
		const before = view.events.length
		view.owner.answerSecret('saved', 'r1', 'hunter2')
		await sent
		expect(await view.answered()).toEqual([{ answer: 'hunter2' }])
		// The box closing is all the windows hear; the reply echoing it is the fixture's own doing.
		expect(view.events.slice(before)[0]).toEqual({
			kind: 'secret-closed',
			sessionId: 'saved',
			requestId: 'r1',
		})
	})

	it('is declined at once when no window is open to show it', async () => {
		const view = await setup([PASSWORD], { windowOpen: () => false })
		await view.owner.send('saved', 'push it')
		expect(await view.answered()).toEqual([{}])
		expect(kind(view.events, 'secret-prompt')).toEqual([])
	})

	it('is declined when the last window closes', async () => {
		const view = await setup([PASSWORD])
		const sent = view.owner.send('saved', 'push it')
		await view.until(() => kind(view.events, 'secret-prompt').length > 0)
		view.owner.declineSecrets()
		await sent
		expect(await view.answered()).toEqual([{}])
		expect(view.owner.secretPrompts('saved')).toEqual([])
	})

	it('is refused for a conversation this engine does not hold', async () => {
		const view = await setup([
			{ ...PASSWORD, params: { ...PASSWORD.params, sessionId: 'runtime-elsewhere' } },
		])
		await view.owner.send('saved', 'push it')
		expect(await view.answered()).toEqual([{}])
		expect(kind(view.events, 'secret-prompt')).toEqual([])
	})
})

describe('a reply tidying the conversation list', () => {
	it('archives its own conversation only when the reply has ended', async () => {
		const view = await setup([act({ action: 'archive', conversationId: 'self' }), PASSWORD])
		const sent = view.owner.send('saved', 'archive this')
		await view.until(() => kind(view.events, 'secret-prompt').length > 0)
		// The archive was asked for before the password; the reply is still running.
		expect(await view.methods()).not.toContain('namzu/conversations/archive')
		expect(view.archived).toEqual([])
		view.owner.answerSecret('saved', 'r1', null)
		await sent
		await view.until(() => view.archived.length > 0)
		expect(view.archived).toEqual(['saved'])
		expect(kind(view.events, 'conversation-removed')).toMatchObject([
			{ sessionId: 'saved', archived: true },
		])
	})

	/**
	 * A reply asks to archive its own conversation and is held open by a password box; `meanwhile`
	 * is what the person does before answering it.
	 */
	const archiveAskedThen = async (meanwhile: (owner: Operator) => unknown) => {
		const view = await setup([act({ action: 'archive', conversationId: 'self' }), PASSWORD])
		const sent = view.owner.send('saved', 'archive this')
		await view.until(() => kind(view.events, 'secret-prompt').length > 0)
		await meanwhile(view.owner)
		view.owner.answerSecret('saved', 'r1', null)
		await sent
		await view.until(() => {
			const last = kind(view.events, 'state')
				.filter((event) => 'sessionId' in event && event.sessionId === 'saved')
				.at(-1) as { running: boolean; queued: string[] } | undefined
			return !!last && !last.running && last.queued.length === 0
		})
		// Two round trips to the engine: an archive started when the reply ended has been sent by now.
		await view.owner.listConversations(view.project.id)
		await view.owner.listConversations(view.project.id)
		expect(await view.methods()).not.toContain('namzu/conversations/archive')
		expect(view.archived).toEqual([])
	}

	it('leaves the conversation when the person stops the reply that asked', async () => {
		await archiveAskedThen((owner) => owner.cancel('saved'))
	})

	it('leaves the conversation when the person goes on in it while the reply runs', async () => {
		// The second message ends at once and asks for nothing, so only the first reply's asking stands.
		await archiveAskedThen((owner) => owner.send('saved', 'Max tokens turn with fixture'))
	})

	it('tells the app the other id a conversation was archived under', async () => {
		const view = await setup([], { env: { FIXTURE_ARCHIVE: 'missing-unsaved' } })
		await view.owner.removeConversation('saved')
		expect(view.replaced).toEqual([['saved', 'runtime-saved']])
	})

	it('pins, asks for panes beside itself and archives another conversation at once', async () => {
		const view = await setup([
			act({ action: 'pin', conversationId: 'self', pinned: true }),
			act({ action: 'open', changes: true }),
			act({ action: 'archive', conversationId: 'other' }),
		])
		await view.owner.send('saved', 'tidy')
		expect(await view.answered()).toEqual([{}, {}, {}])
		expect(view.archived).toEqual(['other'])
		expect(kind(view.events, 'open-beside')).toEqual([
			{ kind: 'open-beside', sessionId: 'saved', target: { changes: true } },
		])
		expect(kind(view.events, 'conversation-updated').at(-1)).toMatchObject({
			sessionId: 'saved',
			view: { pinned: true },
		})
	})

	it('brings an archived conversation back, telling the window before it hands it the row', async () => {
		const view = await setup([act({ action: 'unarchive', conversationId: 'gone' })], {
			env: {
				FIXTURE_ARCHIVED_ROWS: JSON.stringify([
					{ id: 'gone', title: 'Old notes', updatedAt: '2026-10-01T00:00:00.000Z' },
				]),
			},
		})
		await view.owner.send('saved', 'bring it back')
		expect(await view.answered()).toEqual([{}])
		const told = view.events.filter(
			(event) =>
				(event.kind === 'conversation-restored' || event.kind === 'conversation-updated') &&
				event.sessionId === 'gone',
		)
		// The window drops a row it had put away until it is told the conversation is back.
		const restored = told.findIndex((event) => event.kind === 'conversation-restored')
		expect(restored).toBeGreaterThanOrEqual(0)
		expect(told.slice(restored + 1).map((event) => event.kind)).toContain('conversation-updated')
	})

	it('does not count a title the reply gave as one the person chose', async () => {
		const rename = act({ action: 'rename', conversationId: 'self', title: 'Release' })
		const view = await setup([rename, act({ action: 'list' })], {
			env: {
				FIXTURE_LIST_ROWS: JSON.stringify(
					['saved', 'other'].map((id) => ({
						id: `runtime-${id}`,
						title: id === 'saved' ? 'Release' : id,
						updatedAt: '2026-10-04T00:00:00.000Z',
						named: true,
					})),
				),
			},
		})
		await view.owner.send('saved', 'rename this')
		const listed = (await view.answered())[1] as {
			conversations: { id: string; named?: true }[]
		}
		const named = Object.fromEntries(
			listed.conversations.map((row) => [row.id, row.named === true]),
		)
		expect(named).toEqual({ saved: false, other: true })
	})

	it('counts a title given outside the app after the reply’s as the person’s', async () => {
		const rename = act({ action: 'rename', conversationId: 'self', title: 'Release' })
		const row = (title: string) =>
			JSON.stringify([
				{ id: 'runtime-saved', title, updatedAt: '2026-10-04T00:00:00.000Z', named: true },
			])
		// The sidebar's reading comes first; the reply's own listing finds another title.
		const view = await setup([rename, act({ action: 'list' })], {
			env: { FIXTURE_LIST_ROWS: row('saved'), FIXTURE_LIST_ROWS_LATER: row('My own name') },
		})
		await view.owner.listConversations(view.project.id)
		await view.owner.send('saved', 'rename this')
		const listed = (await view.answered())[1] as { conversations: { id: string; named?: true }[] }
		expect(listed.conversations.find((item) => item.id === 'saved')?.named).toBe(true)
	})

	it('counts a title the app itself keeps for another engine as the person’s', async () => {
		const view = await setup([act({ action: 'list' })], {
			otherEngine: 'codex-cli',
			env: {
				FIXTURE_LIST_ROWS: JSON.stringify([
					{
						id: 'runtime-other',
						title: 'x',
						updatedAt: '2026-10-04T00:00:00.000Z',
						harness: 'codex-cli',
					},
				]),
			},
		})
		await view.owner.listConversations(view.project.id)
		// The engine is not told of this title, so only the app knows the person chose it.
		await view.owner.renameConversation('other', 'Their own title')
		expect(await view.methods()).not.toContain('namzu/conversations/rename')
		await view.owner.send('saved', 'list them')
		const listed = (await view.answered())[0] as {
			conversations: { id: string; title: string; named?: true }[]
		}
		expect(listed.conversations.find((row) => row.id === 'other')).toMatchObject({
			title: 'Their own title',
			named: true,
		})
	})

	it('refuses an engine’s request for a conversation it does not hold', async () => {
		const view = await setup([
			act({ action: 'archive', conversationId: 'other', sessionId: 'runtime-elsewhere' }),
		])
		await view.owner.send('saved', 'tidy')
		expect(await view.answered()).toEqual([{ error: 'This conversation cannot do that.' }])
		expect(view.archived).toEqual([])
	})
})
