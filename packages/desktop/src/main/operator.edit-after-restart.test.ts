import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

/** The app as it starts on what `directory` keeps; `rows` is what the engine's log holds. */
function start(directory: string, rows: object[]) {
	const events = new EventEmitter()
	const log = join(directory, 'requests')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				// A reply that only thinks until it is stopped.
				FIXTURE_TAKE_BACK: 'ok',
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HISTORY_ROWS: JSON.stringify(rows),
				FIXTURE_LIST_ROWS: JSON.stringify([
					{ id: 'saved', title: 'Saved', preview: '', updatedAt: '2026-10-04T00:00:00.000Z' },
				]),
			},
		},
		(event) => events.emit('event', event),
		directory,
	)
	operators.push(owner)
	const next = (done: (event: DesktopEvent) => boolean) =>
		new Promise<void>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!done(event)) return
				events.off('event', receive)
				resolve()
			}
			events.on('event', receive)
		})
	const thinking = () =>
		next((event) => event.kind === 'update' && event.update.kind === 'agent_thought_chunk')
	/** The reply has ended and its closing is done. */
	const settled = () =>
		next((event) => event.kind === 'turn-state' && event.ledger.phase === 'idle')
	const prompts = () =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
			.filter((frame) => frame.method === 'session/prompt')
	return { owner, thinking, settled, prompts }
}

function folder() {
	const directory = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-edit-restart-')))
	directories.push(directory)
	return directory
}

it('sends an edit that was waiting at a quit in its message’s place after the restart', async () => {
	const directory = folder()
	const rows = [{ role: 'user', text: WORDS, messageId: 'saved-1', userOrdinal: 0 }]
	const before = start(directory, rows)
	const project = await before.owner.openProject(process.cwd())
	await before.owner.trust(project.id)
	const { id } = await before.owner.newConversation(project.id)
	const thinking = before.thinking()
	before.owner.send(id, WORDS)
	await thinking
	const ended = before.settled()
	await before.owner.cancel(id)
	await ended
	const thread = (await before.owner.openConversation(project.id, id)).thread
	const messageId = thread?.messages.find((message) => message.role === 'user')?.messageId ?? ''
	// Drawn here, it has an id of this run only.
	expect(messageId).toMatch(/^live:/)
	await before.owner.reopenLastMessage(id, messageId, { inPlace: true })
	await before.owner.send(id, 'Where is the column limit?', { held: true, replaces: messageId })
	await before.owner.close()

	const after = start(directory, rows)
	const again = await after.owner.openProject(process.cwd())
	const opened = await after.owner.openConversation(again.id, id)
	expect(opened.thread?.queued).toEqual(['Where is the column limit?'])
	const started = after.thinking()
	await after.owner.resumeQueued(id)
	await started
	expect(after.prompts().at(-1)?.params).toMatchObject({
		replaces: { ordinal: 0, content: WORDS, messageId: 'saved-1' },
	})
})

it('brings back both documents of one name with a message read from the log', async () => {
	const directory = folder()
	const kept = join(directory, 'work', '.namzu', 'attachments')
	mkdirSync(kept, { recursive: true })
	const document = (id: string, words: string) => {
		const path = join(kept, `${id}-report.pdf`)
		writeFileSync(path, `%PDF-1.4 ${words}`)
		return `Attached file: "report.pdf" (application/pdf, 1 KB), saved at ${path}. Read it with the read tool.`
	}
	const text = [
		'Compare these',
		document('11111111', 'the first'),
		document('22222222', 'the second, longer'),
	].join('\n\n')
	const { owner } = start(directory, [
		{ role: 'user', text, messageId: 'saved-1', userOrdinal: 0, whole: true },
	])
	const project = await owner.openProject(join(directory, 'work'))
	await owner.trust(project.id)
	await owner.openConversation(project.id, 'saved')
	const back = await owner.reopenLastMessage('saved', 'saved-1', { inPlace: true })
	expect(back.text).toBe('Compare these')
	expect(back.missing).toBeUndefined()
	expect(back.attachments?.map((file) => [file.name, file.size])).toEqual([
		['report.pdf', '%PDF-1.4 the first'.length],
		['report.pdf', '%PDF-1.4 the second, longer'.length],
	])
})
