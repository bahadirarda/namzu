import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const ROWS = [
	{ role: 'user', text: 'First question', messageId: 'first', userOrdinal: 0 },
	{ role: 'assistant', text: 'First answer' },
	{ role: 'user', text: 'Second question', messageId: 'second', userOrdinal: 1 },
	{ role: 'assistant', text: 'Second answer' },
]
const WORK = {
	v: 1,
	messages: [],
	turns: [],
	tools: [],
	partial: false,
	rewinds: [{ index: 2, rewindId: 'rewind-1', restoresSeq: 7, undone: false, at: 1_000 }],
}
const SECOND = { userOrdinal: 1, messageId: 'second' }

/** A saved conversation of two exchanges on an engine that can rewind it in place. */
async function opened(env: NodeJS.ProcessEnv = { FIXTURE_REWIND: '1' }, rows: object[] = ROWS) {
	const directory = mkdtempSync(join(tmpdir(), 'namzu-rewind-'))
	directories.push(directory)
	const log = join(directory, 'requests')
	new DesktopConversationStore(directory).write({
		version: 1,
		projects: [{ id: 'project', path: process.cwd() }],
		conversations: [
			{
				view: {
					id: 'saved',
					projectId: 'project',
					title: 'Saved title',
					updatedAt: '2026-10-04T00:00:00.000Z',
				},
				runtimeSessionId: 'runtime-saved',
				hasPrompted: true,
				draft: '',
				providerSelection: { provider: 'fixture', model: 'model' },
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const events = new EventEmitter()
	const seen: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				...env,
				// A reply that only thinks until it is stopped.
				FIXTURE_TAKE_BACK: 'ok',
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HISTORY_ROWS: JSON.stringify(rows),
				FIXTURE_HISTORY_WORK: JSON.stringify(WORK),
			},
		},
		(event) => {
			seen.push(event)
			events.emit('event', event)
		},
		directory,
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	await owner.trust(project.id)
	await owner.openConversation(project.id, 'saved')
	const next = (done: (event: DesktopEvent) => boolean) =>
		new Promise<void>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!done(event)) return
				events.off('event', receive)
				resolve()
			}
			events.on('event', receive)
		})
	const update = (kind: 'agent_thought_chunk' | 'turn_ended') =>
		next((event) => event.kind === 'update' && event.update.kind === kind)
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
			.filter((frame) => frame.method === method)
	const thread = async () => (await owner.openConversation(project.id, 'saved')).thread ?? undefined
	const idle = () => next((event) => event.kind === 'turn-state' && event.ledger.phase === 'idle')
	return { owner, id: 'saved', asked, seen, next, update, idle, thread }
}

it('offers rewinding in place only where the engine can undo it', async () => {
	const can = await opened()
	expect(await can.owner.turnRestoreSupport(can.id)).toMatchObject({ inPlace: true })
	const cannot = await opened({})
	expect(await cannot.owner.turnRestoreSupport(cannot.id)).not.toHaveProperty('inPlace')
	await expect(cannot.owner.prepareRewind(cannot.id, SECOND)).rejects.toThrow(
		'This conversation can’t be rewound here.',
	)
})

it('puts the message ahead of what was typed and changes nothing of the conversation', async () => {
	const { owner, id, asked } = await opened()
	owner.saveDraft(id, 'Something typed')
	await expect(owner.prepareRewind(id, SECOND)).resolves.toMatchObject({
		draft: 'Second question\n\nSomething typed',
		words: 'Second question',
		before: 'Something typed',
		added: [],
	})
	expect(owner.draft(id)).toBe('Second question\n\nSomething typed')
	expect(asked('session/prompt')).toHaveLength(0)
})

it('rewinds with the message that is sent, draws the line and names it for its undo', async () => {
	const { owner, id, asked, next, update, idle, seen } = await opened()
	const thinking = update('agent_thought_chunk')
	const replaced = next((event) => event.kind === 'exchange-replaced')
	owner.send(id, 'Ask it another way', { rewind: SECOND })
	await thinking
	await replaced
	expect(asked('session/prompt').at(-1)?.params).toMatchObject({
		replaces: { ordinal: 1, content: 'Second question', messageId: 'second', rewind: true },
	})
	expect(seen.find((event) => event.kind === 'exchange-replaced')).toMatchObject({
		messageId: 'second',
		rewound: true,
	})
	// A second rewind waits for the reply.
	expect(() => owner.send(id, 'And again', { rewind: SECOND })).toThrow(
		'Wait for the reply to finish.',
	)
	const settled = idle()
	await owner.cancel(id)
	await settled
	expect(seen.find((event) => event.kind === 'rewind-marked')).toMatchObject({
		rewindId: 'rewind-1',
		restoresSeq: 7,
		markedAt: 1_000,
	})
})

it('undoes a rewind and draws the conversation as the log now has it', async () => {
	const { owner, id, asked, seen, thread } = await opened()
	await owner.switchRewind(id, { rewindId: 'rewind-1', restoresSeq: 7 })
	expect(asked('namzu/conversations/rewind-switch')[0]?.params).toMatchObject({
		rewindId: 'rewind-1',
		restoresSeq: 7,
	})
	expect(seen.some((event) => event.kind === 'history-replaced')).toBe(true)
	const drawn = await thread()
	expect(drawn?.messages.map((message) => message.text)).toEqual([
		'First question',
		'First answer',
		'Second question',
		'Second answer',
	])
	expect(drawn?.timeline.map((entry) => entry.kind)).toEqual([
		'message',
		'message',
		'rewind',
		'message',
		'message',
	])
})

it('says why a message cannot be rewound to before the box is written', async () => {
	const rows = ROWS.map((row) =>
		row.messageId === 'second' ? { ...row, rewindRefusal: 'Shortened, so no.' } : row,
	)
	const { owner, id } = await opened(undefined, rows)
	await expect(owner.prepareRewind(id, SECOND)).rejects.toThrow('Shortened, so no.')
	expect(owner.draft(id)).toBe('')
})

it('finds a message that has moved off the newest page of a conversation that grew', async () => {
	const { owner, id } = await opened({ FIXTURE_REWIND: '1', FIXTURE_HISTORY_GROWN: '1' })
	await expect(owner.prepareRewind(id, SECOND)).resolves.toMatchObject({
		draft: 'Second question',
	})
})

it('takes back a message that rewound from an earlier page, then reads the conversation', async () => {
	const { owner, id, asked, next, update, seen } = await opened()
	const thinking = update('agent_thought_chunk')
	const replaced = next((event) => event.kind === 'exchange-replaced')
	owner.send(id, 'Second question', { rewind: { ...SECOND, earlier: 4 } })
	await thinking
	await replaced
	await expect(owner.takeBack(id)).resolves.toMatchObject({
		outcome: 'back',
		text: 'Second question',
	})
	expect(asked('namzu/conversations/take-back')).toHaveLength(1)
	const kinds = seen.map((event) => event.kind)
	expect(kinds.lastIndexOf('history-replaced')).toBeGreaterThan(kinds.indexOf('turn-closed'))
})

it('finds a message just sent when the saved newest page no longer reaches back far enough', async () => {
	const { owner, id, next, update, idle, thread } = await opened({
		FIXTURE_REWIND: '1',
		FIXTURE_HISTORY_GROWN: '1',
	})
	const thinking = update('agent_thought_chunk')
	const replaced = next(() => true)
	owner.send(id, 'Later question')
	await replaced
	await thinking
	const settled = idle()
	await owner.cancel(id)
	await settled
	const sent = (await thread())?.messages.filter((message) => message.role === 'user').at(-1)
	expect(sent?.messageId).toMatch(/^live:/)
	await expect(
		owner.prepareRewind(id, { userOrdinal: 2, messageId: sent?.messageId as string }),
	).resolves.toMatchObject({ draft: 'Later question' })
})
