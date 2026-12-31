import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const WORDS = 'Where is the row limit?'

/** A conversation whose one message, with a file, was answered by a reply that was then stopped. */
async function stopped() {
	const directory = mkdtempSync(join(tmpdir(), 'namzu-edit-in-place-'))
	directories.push(directory)
	const log = join(directory, 'requests')
	const events = new EventEmitter()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_TAKE_BACK: 'ok',
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HISTORY_ROWS: JSON.stringify([{ role: 'user', text: WORDS, userOrdinal: 1 }]),
			},
		},
		(event) => events.emit('event', event),
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	await owner.trust(project.id)
	const session = await owner.newConversation(project.id)
	const next = (kind: 'agent_thought_chunk' | 'turn_ended') =>
		new Promise<void>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (event.kind !== 'update' || event.update.kind !== kind) return
				events.off('event', receive)
				resolve()
			}
			events.on('event', receive)
		})
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
			.filter((frame) => frame.method === method)
	const [sent] = await owner.addAttachments(session.id, [
		{ name: 'limits.txt', bytes: Buffer.from('MAX_ROWS = 40') },
	])
	const thinking = next('agent_thought_chunk')
	owner.send(session.id, WORDS, { attachmentIds: [sent?.id ?? ''] })
	await thinking
	const ended = next('turn_ended')
	await owner.cancel(session.id)
	await ended
	const messageId = (await owner.openConversation(project.id, session.id)).thread?.messages.find(
		(message) => message.role === 'user',
	)?.messageId
	// What the person has in the message box meanwhile.
	owner.saveDraft(session.id, 'Something newer')
	const [waiting] = await owner.addAttachments(session.id, [
		{ name: 'later.txt', bytes: Buffer.from('later') },
	])
	const boxFiles = () => owner.attachments(session.id).map((file) => file.id)
	/** The state the conversation is left in once the reply now starting has been closed. */
	const closed = () =>
		new Promise<Extract<DesktopEvent, { kind: 'turn-state' }>>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (event.kind !== 'turn-state' || event.ledger.phase !== 'idle') return
				events.off('event', receive)
				resolve(event)
			}
			events.on('event', receive)
		})
	return {
		owner,
		id: session.id,
		messageId: messageId ?? '',
		asked,
		waiting,
		boxFiles,
		next,
		closed,
	}
}

it('reads the message back for editing where it stands without touching the box', async () => {
	const { owner, id, messageId, waiting, boxFiles } = await stopped()
	await expect(owner.reopenLastMessage(id, messageId, { inPlace: true })).resolves.toMatchObject({
		text: WORDS,
		replaces: true,
		attachments: [{ name: 'limits.txt' }],
	})
	expect(owner.draft(id)).toBe('Something newer')
	expect(boxFiles()).toEqual([waiting?.id])
	// The older way puts the words in the box, so it still refuses to write over a draft.
	await expect(owner.reopenLastMessage(id, messageId)).rejects.toThrow(
		'Send or clear the message box first.',
	)
})

it('sends the changed words in the message’s place with its file, and leaves the box alone', async () => {
	const { owner, id, messageId, asked, waiting, boxFiles, next } = await stopped()
	const thinking = next('agent_thought_chunk')
	await owner.editLastMessage(id, messageId, 'Where is the column limit?', {})
	await thinking
	const prompts = asked('session/prompt')
	expect(prompts).toHaveLength(2)
	expect(prompts[1]?.params).toMatchObject({ replaces: { ordinal: 1, content: WORDS } })
	expect(String(prompts[1]?.params.prompt)).toContain('Where is the column limit?')
	expect(String(prompts[1]?.params.prompt)).toContain('MAX_ROWS = 40')
	expect(String(prompts[1]?.params.prompt)).not.toContain('later')
	expect(owner.draft(id)).toBe('Something newer')
	expect(boxFiles()).toEqual([waiting?.id])
})

it('leaves the message’s file out of the box when the edit is refused', async () => {
	const { owner, id, messageId, asked, waiting, boxFiles } = await stopped()
	await expect(owner.editLastMessage(id, messageId, 'x'.repeat(50_001), {})).rejects.toThrow(
		'Enter a message under 50,000 characters.',
	)
	expect(asked('session/prompt')).toHaveLength(1)
	expect(boxFiles()).toEqual([waiting?.id])
	expect(owner.draft(id)).toBe('Something newer')
})

it('keeps a refused edit out of the box and out of the waiting list', async () => {
	const { owner, id, messageId, waiting, boxFiles, closed } = await stopped()
	owner.saveDraft(id, '')
	const refused = closed()
	await owner.editLastMessage(id, messageId, 'Never taken with fixture', {})
	const last = await refused
	expect(last.ledger.rows).toEqual([])
	expect(owner.draft(id)).toBe('')
	expect(boxFiles()).toEqual([waiting?.id])
})

it('does not send an edit that was stopped while the message was read back', async () => {
	const { owner, id, messageId, asked } = await stopped()
	const sending = owner.editLastMessage(id, messageId, 'Where is the column limit?', {})
	const refused = expect(sending).rejects.toMatchObject({ notSent: true })
	await owner.cancel(id)
	await refused
	expect(asked('session/prompt')).toHaveLength(1)
})

it('does not send an edit without a file its editor showed', async () => {
	const { owner, id, messageId, asked } = await stopped()
	await expect(
		owner.editLastMessage(id, messageId, 'Where is the column limit?', {
			attachmentIds: ['one', 'two'],
		}),
	).rejects.toThrow('A file of this message can’t be read any more, so it wasn’t sent.')
	expect(asked('session/prompt')).toHaveLength(1)
})

it('keeps the files of an edit whose reply failed out of the message box', async () => {
	const { owner, id, messageId, waiting, boxFiles, closed } = await stopped()
	const done = closed()
	await owner.editLastMessage(id, messageId, 'Fail with files fixture', {})
	await done
	expect(boxFiles()).toEqual([waiting?.id])
	expect(owner.draft(id)).toBe('Something newer')
})
