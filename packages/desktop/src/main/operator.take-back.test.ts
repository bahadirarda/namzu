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

const WORDS = 'Take me back'

async function running(engine: 'ok' | 'refuse' | 'lost', saved: string = WORDS) {
	const directory = mkdtempSync(join(tmpdir(), 'namzu-take-back-'))
	directories.push(directory)
	const log = join(directory, 'requests')
	const events = new EventEmitter()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_TAKE_BACK: engine,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HISTORY_ROWS: JSON.stringify([{ role: 'user', text: saved, userOrdinal: 1 }]),
			},
		},
		(event) => events.emit('event', event),
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const thinking = new Promise<void>((resolve) => {
		const receive = (event: DesktopEvent) => {
			if (event.kind !== 'update' || event.update.kind !== 'agent_thought_chunk') return
			events.off('event', receive)
			resolve()
		}
		events.on('event', receive)
	})
	owner.send(session.id, WORDS)
	await thinking
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
			.filter((frame) => frame.method === method)
	const said = async () =>
		(await owner.openConversation(project.id, session.id)).thread?.messages
			.filter((message) => message.role === 'user')
			.map((message) => message.text) ?? []
	return { owner, id: session.id, asked, said }
}

it('takes a message with no reply yet out of the conversation and puts its words in the box', async () => {
	const { owner, id, asked, said } = await running('ok')
	await expect(owner.takeBack(id)).resolves.toMatchObject({ outcome: 'back', text: WORDS })
	expect(owner.draft(id)).toBe(WORDS)
	expect(await said()).toEqual([])
	expect(asked('namzu/conversations/take-back').map((frame) => frame.params)).toEqual([
		expect.objectContaining({ userOrdinal: 1, expectedText: WORDS }),
	])
	expect(asked('session/prompt')).toHaveLength(1)
})

it('asks the engine once when Stop is pressed twice', async () => {
	const { owner, id, asked } = await running('ok')
	const [first, second] = await Promise.all([owner.takeBack(id), owner.takeBack(id)])
	expect(first).toMatchObject({ outcome: 'back' })
	expect(second).toEqual({ outcome: 'stopped' })
	expect(asked('namzu/conversations/take-back')).toHaveLength(1)
	expect(owner.draft(id)).toBe(WORDS)
})

it('leaves words already in the box alone and only stops', async () => {
	const { owner, id, asked, said } = await running('ok')
	owner.saveDraft(id, 'Something newer')
	await expect(owner.takeBack(id)).resolves.toEqual({ outcome: 'stopped' })
	expect(owner.draft(id)).toBe('Something newer')
	expect(await said()).toEqual([WORDS])
	expect(asked('namzu/conversations/take-back')).toHaveLength(0)
})

it('keeps the message, and no second copy, when the engine refuses', async () => {
	const { owner, id, said } = await running('refuse')
	await expect(owner.takeBack(id)).resolves.toEqual({ outcome: 'failed' })
	expect(owner.draft(id)).toBe('')
	expect(await said()).toEqual([WORDS])
})

it('keeps the words in the box when the engine gives no answer', async () => {
	const { owner, id } = await running('lost')
	await expect(owner.takeBack(id)).resolves.toMatchObject({ outcome: 'failed', text: WORDS })
	expect(owner.draft(id)).toBe(WORDS)
})

it('takes nothing back when the last saved message is another one', async () => {
	const { owner, id, asked, said } = await running('ok', 'Words a terminal added')
	await expect(owner.takeBack(id)).resolves.toEqual({ outcome: 'failed' })
	expect(owner.draft(id)).toBe('')
	expect(await said()).toEqual([WORDS])
	expect(asked('namzu/conversations/take-back')).toHaveLength(0)
})
