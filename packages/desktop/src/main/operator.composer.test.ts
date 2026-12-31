// What the app's main process does with a message that is taken back from a running reply, sent while
// a reply is being closed or moved among those that wait, and what it tells of a summary by hand.
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ENGINE_SLOW } from '../shared/plain-error.js'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { EngineSlowError, RuntimeClient } from './rpc-client.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const temporary = () => {
	const directory = mkdtempSync(join(tmpdir(), 'namzu-composer-'))
	directories.push(directory)
	return directory
}

function harness(env: Record<string, string> = {}, registry?: string) {
	const directory = temporary()
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_LIVE_INPUT: '1',
				FIXTURE_LIVE_INPUT_DELIVERY_FILE: join(directory, 'delivery'),
				FIXTURE_LIVE_INPUT_MODE_FILE: join(directory, 'mode'),
				...env,
			},
		},
		(event) => {
			recorded.push(event)
			events.emit('event', event)
		},
		registry,
	)
	operators.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean): Promise<DesktopEvent> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				events.off('event', receive)
				resolve(event)
			}
			events.on('event', receive)
		})
	const permission = async (): Promise<PermissionView> => {
		const event = await wait((item) => item.kind === 'permission')
		if (event.kind !== 'permission') throw new Error('Missing fixture review')
		return event.request
	}
	const mode = (value: string) => writeFileSync(join(directory, 'mode'), value)
	/** A conversation whose first reply is held at its review. */
	const held = async () => {
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const review = permission()
		owner.send(session.id, 'Original request')
		const pending = await review
		const thread = async () =>
			(await owner.openConversation(project.id, session.id)).thread as NonNullable<
				Awaited<ReturnType<Operator['openConversation']>>['thread']
			>
		const settled = () =>
			wait((event) => event.kind === 'state' && event.sessionId === session.id && !event.running)
		const approve = () => owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
		return { project, session, id: session.id, thread, settled, approve }
	}
	const prompts = () => recorded.flatMap((event) => (event.kind === 'prompt' ? [event.prompt] : []))
	return { owner, recorded, wait, permission, mode, held, prompts }
}

function deferred<T = void>() {
	let resolve!: (value: T) => void
	let reject!: (reason: unknown) => void
	const promise = new Promise<T>((yes, no) => {
		resolve = yes
		reject = no
	})
	return { promise, resolve, reject }
}

/** Stands in for the engine's answer to one method; every other request reaches the fixture. */
function answer(method: string, reply: (params: unknown) => Promise<unknown> | undefined) {
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		asked,
		params,
		timeout,
	) {
		const replaced = asked === method ? reply(params) : undefined
		return replaced ?? request.call(this, asked, params, timeout)
	})
}

const userWords = (thread: { messages: { role: string; text: string }[] }) =>
	thread.messages.filter((message) => message.role === 'user').map((message) => message.text)

describe('taking back a message the reply has not read', () => {
	const env = { FIXTURE_LIVE_INPUT_WITHDRAW: '1' }

	async function steered(extra: Record<string, string> = env, pasted?: number[]) {
		const setup = harness(extra)
		const reply = await setup.held()
		const words = 'Use the other file'
		setup.owner.saveDraft(reply.id, words)
		await setup.owner.sendCurrent(
			reply.id,
			words,
			pasted ? { pasted: [{ start: pasted[0] as number, end: pasted[1] as number }] } : undefined,
		)
		const inputId = (await reply.thread()).liveInputs[0]?.id ?? ''
		expect(inputId).not.toBe('')
		return { ...setup, ...reply, words, inputId }
	}

	it('gives the words back once: not waiting, not in the conversation and not sent later', async () => {
		const { owner, id, inputId, words, thread, settled, approve, prompts } = await steered()
		await expect(owner.withdrawLiveInput(id, inputId)).resolves.toEqual({
			outcome: 'withdrawn',
			prompt: words,
		})
		expect((await thread()).liveInputs).toEqual([])
		expect(owner.draft(id)).toBe(words)
		const done = settled()
		approve()
		await done
		expect((await thread()).queued).toEqual([])
		expect(userWords(await thread())).toEqual(['Original request'])
		expect(prompts()).toEqual(['Original request'])
		expect(owner.draft(id)).toBe(words)
	})

	it('gives back which stretches were pasted', async () => {
		const { owner, id, inputId } = await steered(env, [4, 13])
		await expect(owner.withdrawLiveInput(id, inputId)).resolves.toMatchObject({
			pasted: [{ start: 4, end: 13 }],
		})
	})

	it('does not write over words already in the box', async () => {
		const { owner, id, inputId, words } = await steered()
		owner.saveDraft(id, 'Something newer')
		await expect(owner.withdrawLiveInput(id, inputId)).resolves.toMatchObject({ prompt: words })
		expect(owner.draft(id)).toBe('Something newer')
	})

	it('says it was read when the model took it first, and keeps it in the conversation once', async () => {
		const { owner, id, inputId, words, mode, thread, settled, approve, prompts } = await steered()
		mode('read-before-withdraw')
		await expect(owner.withdrawLiveInput(id, inputId)).resolves.toEqual({ outcome: 'read' })
		const done = settled()
		approve()
		await done
		expect(userWords(await thread())).toEqual(['Original request', words])
		expect((await thread()).queued).toEqual([])
		expect(owner.draft(id)).toBe('')
		expect(prompts()).toEqual(['Original request'])
	})

	it('says an engine that cannot give one back cannot, and leaves the message where it is', async () => {
		const { owner, id, inputId, thread } = await steered({})
		await expect(owner.withdrawLiveInput(id, inputId)).resolves.toEqual({ outcome: 'unsupported' })
		expect((await thread()).liveInputs).toMatchObject([{ id: inputId, status: 'pending' }])
	})

	it('says one it does not hold is gone', async () => {
		const { owner, id, thread } = await steered()
		await expect(owner.withdrawLiveInput(id, 'never-sent')).resolves.toEqual({ outcome: 'gone' })
		expect((await thread()).liveInputs).toHaveLength(1)
	})

	it('keeps the message when the engine refuses, so that the end of the reply settles it', async () => {
		const { owner, id, inputId, words, mode, thread, settled, approve } = await steered()
		mode('withdraw-fails')
		await expect(owner.withdrawLiveInput(id, inputId)).rejects.toThrow(
			'Namzu couldn’t take that message back.',
		)
		expect((await thread()).liveInputs).toMatchObject([{ id: inputId }])
		const done = settled()
		approve()
		await done
		// Never read: the words are the person's again.
		expect(owner.draft(id)).toBe(words)
	})

	it('keeps the engine’s own words for an engine that is slow', async () => {
		const { owner, id, inputId } = await steered()
		answer('namzu/conversations/input/withdraw', () => Promise.reject(new EngineSlowError()))
		await expect(owner.withdrawLiveInput(id, inputId)).rejects.toThrow(ENGINE_SLOW)
	})

	it('is waited for by the end of the reply, which then queues nothing', async () => {
		const gate = deferred<unknown>()
		const asked = deferred()
		const { owner, id, inputId, words, thread, settled, approve, prompts, wait, recorded } =
			await steered()
		answer('namzu/conversations/input/withdraw', () => {
			asked.resolve()
			return gate.promise
		})
		// With newer words in the box, a message the end of the reply took over would queue and start.
		owner.saveDraft(id, 'Something newer')
		const withdrawal = owner.withdrawLiveInput(id, inputId)
		await asked.promise
		const done = settled()
		const ended = wait((event) => event.kind === 'update' && event.update.kind === 'turn_ended')
		approve()
		await ended
		// Two round trips on the same pipe: whatever the end of the reply asked of the engine without
		// waiting has been answered by now.
		const client = (
			owner as unknown as { conversations: Map<string, { client: RuntimeClient }> }
		).conversations.get(id)?.client as RuntimeClient
		await client.request('test/pid', {})
		await client.request('test/pid', {})
		gate.resolve({ withdrawn: true })
		await expect(withdrawal).resolves.toMatchObject({ outcome: 'withdrawn', prompt: words })
		await done
		expect((await thread()).queued).toEqual([])
		expect(prompts()).toEqual(['Original request'])
		expect(
			recorded.filter((event) => event.kind === 'live-input' && event.status === 'queued'),
		).toMatchObject([{ withdrawn: true }])
		expect(owner.draft(id)).toBe('Something newer')
	})
})

describe('a message sent while a reply is being closed', () => {
	/** A reply that has ended and is held in its closing reads until `close` is called. */
	async function closing(end: 'answer' | 'stop' = 'answer') {
		const gate = deferred<unknown>()
		const reading = deferred()
		let hold = false
		vi.spyOn(RuntimeClient.prototype, 'supportsTurnUndo').mockReturnValue(true)
		answer('namzu/turns/undo-status', () => {
			if (!hold) return Promise.resolve({ turns: [] })
			hold = false
			reading.resolve()
			return gate.promise
		})
		const setup = harness()
		const reply = await setup.held()
		hold = true
		// A stop answers only once the reply is closed, so it is waited for after that.
		const stopping = end === 'stop' ? setup.owner.cancel(reply.id) : reply.approve()
		await reading.promise
		const close = async () => {
			gate.resolve({ turns: [] })
			await stopping
		}
		return { ...setup, ...reply, close }
	}
	const next = (setup: { wait: ReturnType<typeof harness>['wait'] }) =>
		setup.wait((event) => event.kind === 'prompt' && event.prompt === 'One more')

	it('waits and then starts by itself, once', async () => {
		const setup = await closing()
		const { owner, id, close, thread, recorded, prompts } = setup
		const before = recorded.length
		await owner.send(id, 'One more')
		expect((await thread()).queued).toEqual(['One more'])
		// The window goes on showing the reply, with its Stop, until it is closed.
		expect(recorded.slice(before).filter((event) => event.kind === 'state')).toMatchObject([
			{ running: true },
		])
		const started = next(setup)
		await close()
		await started
		expect(prompts()).toEqual(['Original request', 'One more'])
		expect((await thread()).queued).toEqual([])
	})

	it('waits also when it was meant for the reply itself', async () => {
		const setup = await closing()
		const { owner, id, close, prompts } = setup
		await expect(owner.sendCurrent(id, 'One more')).resolves.toBe('queued')
		const started = next(setup)
		await close()
		await started
		expect(prompts()).toEqual(['Original request', 'One more'])
	})

	it('is kept parked after a reply that was stopped', async () => {
		const { owner, id, close, thread, prompts, settled } = await closing('stop')
		await owner.send(id, 'One more')
		const done = settled()
		await close()
		await done
		expect((await thread()).queuedItems).toMatchObject([{ prompt: 'One more', paused: true }])
		expect(prompts()).toEqual(['Original request'])
	})

	it('keeps Stop on screen while what waits is edited, moved or removed', async () => {
		const { owner, id, close, thread, recorded, settled } = await closing('stop')
		for (const words of ['A', 'B', 'C']) await owner.send(id, words)
		const [a, b, c] = (await thread()).queuedItems.map((item) => item.id) as [
			string,
			string,
			string,
		]
		const before = recorded.length
		owner.updateQueued(id, a, 'A again')
		owner.moveQueued(id, c, a)
		owner.removeQueued(id, b)
		expect(owner.takeQueued(id, a)).toBe('A again')
		const states = recorded.slice(before).filter((event) => event.kind === 'state')
		expect(states).toHaveLength(4)
		expect(states.every((event) => event.kind === 'state' && event.running)).toBe(true)
		const done = settled()
		await close()
		await done
	})

	it('refuses to replace the last message or to send one now until it is closed', async () => {
		const { owner, id, close, thread, settled } = await closing('stop')
		await owner.send(id, 'One more')
		expect(() => owner.send(id, 'Instead', { replaces: 'original' })).toThrow(
			'Wait for the reply to finish. Your message is kept.',
		)
		await expect(owner.sendNow(id)).rejects.toThrow('This conversation is still busy.')
		expect((await thread()).queued).toEqual(['One more'])
		const done = settled()
		await close()
		await done
	})
})

describe('the order of the messages that wait', () => {
	async function three(registry?: string) {
		const setup = harness({}, registry)
		const reply = await setup.held()
		for (const words of ['A', 'B', 'C']) await setup.owner.send(reply.id, words)
		const [a, , c] = (await reply.thread()).queuedItems.map((item) => item.id) as [
			string,
			string,
			string,
		]
		setup.owner.moveQueued(reply.id, c, a)
		expect((await reply.thread()).queued).toEqual(['C', 'A', 'B'])
		return { ...setup, ...reply }
	}

	it('is the order they are used in', async () => {
		const { wait, prompts, approve } = await three()
		const second = wait((event) => event.kind === 'prompt' && event.prompt === 'C')
		approve()
		await second
		expect(prompts()).toEqual(['Original request', 'C'])
	})

	it('is the order they come back in after a restart', async () => {
		const registry = temporary()
		const before = await three(registry)
		await before.owner.close()
		const after = harness({}, registry)
		await after.owner.openProject(process.cwd())
		const opened = await after.owner.openConversation(before.project.id, before.id)
		// The reply was still under way at the quit, so its own message is kept ahead of them.
		expect(opened.thread?.queued).toEqual(['Original request', 'C', 'A', 'B'])
	})

	it('refuses what is not an id', async () => {
		const { owner, id } = await three()
		expect(() => owner.moveQueued(id, 3 as never, null)).toThrow('Invalid message order.')
		expect(() => owner.moveQueued(id, 'a', 3 as never)).toThrow('Invalid message order.')
	})
})

describe('a summary asked for by hand', () => {
	async function summarised(reply: string) {
		const setup = harness({ FIXTURE_COMPACT: reply })
		const conversation = await setup.held()
		const done = conversation.settled()
		conversation.approve()
		await done
		const told = () =>
			setup.recorded.flatMap((event) =>
				event.kind === 'usage' && event.compaction
					? [[event.compaction, event.tokensBefore, event.tokensAfter]]
					: [],
			)
		const rows = async () =>
			(await conversation.thread()).timeline.filter((entry) => entry.kind === 'shortened')
		return { ...setup, ...conversation, told, rows }
	}
	const started = ['started', undefined, undefined]
	const finished = ['finished', undefined, undefined]
	const failed = ['failed', undefined, undefined]

	it.each([
		['done with its figures', { outcome: 'done', tokensBefore: 900, tokensAfter: 100 }],
		['done without figures', { outcome: 'done' }],
		['with nothing to summarise', { outcome: 'nothing' }],
	])('tells its start and one end when it is %s', async (_name, reply) => {
		const { owner, id, told, rows } = await summarised(JSON.stringify(reply))
		await owner.compactConversation(id)
		expect(told()).toEqual([started, 'tokensBefore' in reply ? ['finished', 900, 100] : finished])
		expect(await rows()).toHaveLength('tokensBefore' in reply ? 1 : 0)
	})

	it('tells that a refused one failed, and leaves the row that says so', async () => {
		const { owner, id, told, rows } = await summarised(
			JSON.stringify({ outcome: 'refused', reason: 'no' }),
		)
		await expect(owner.compactConversation(id)).resolves.toEqual({
			outcome: 'refused',
			reason: 'no',
		})
		expect(told()).toEqual([started, failed])
		expect(await rows()).toMatchObject([{ failed: true }])
	})

	it.each(['fail', JSON.stringify({ outcome: 'unheard-of' })])(
		'tells that one the engine got wrong failed (%s)',
		async (reply) => {
			const { owner, id, told, rows } = await summarised(reply)
			await expect(owner.compactConversation(id)).rejects.toThrow()
			expect(told()).toEqual([started, failed])
			expect(await rows()).toMatchObject([{ failed: true }])
		},
	)
})
