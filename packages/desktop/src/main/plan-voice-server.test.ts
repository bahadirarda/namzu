import { EventEmitter } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BAR_VOICE_MESSAGES as messages } from '../shared/control-bar-voice.js'
import { setBrandForTest } from './brand.js'
import { PlanVoiceServer } from './plan-voice-server.js'

const mocked = vi.hoisted(() => ({ spawn: vi.fn(), findProgram: vi.fn() }))
// The engine package reads other exports of the module when it loads; only spawn is stood in for.
vi.mock('node:child_process', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:child_process')>()),
	spawn: mocked.spawn,
}))
vi.mock('./terminal-env.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('./terminal-env.js')>()),
	findProgram: mocked.findProgram,
}))

const offer = 'v=0\r\na=sendrecv\r\n'
const answer = 'v=0\r\na=recvonly\r\n'

class Child extends EventEmitter {
	stdin = new PassThrough()
	stdout = new PassThrough()
	exitCode: number | null = null
	signalCode: string | null = null
	kill = vi.fn(() => {
		this.signalCode = 'SIGTERM'
		this.emit('close')
		return true
	})
	messages: Record<string, unknown>[] = []

	constructor() {
		super()
		this.stdin.on('data', (chunk: Buffer) => {
			this.messages.push(JSON.parse(chunk.toString()))
		})
	}

	receive(value: unknown) {
		this.stdout.write(`${JSON.stringify(value)}\n`)
	}

	respond(method: string, result: unknown) {
		const request = this.messages.find((entry) => entry.method === method)
		expect(request?.id).toEqual(expect.any(Number))
		this.receive({ id: request?.id, result })
	}

	get cwd() {
		return mocked.spawn.mock.calls[0][2].cwd as string
	}
}

function fixture(options: { reply?: boolean } = {}) {
	const child = new Child()
	mocked.spawn.mockReturnValue(child)
	mocked.findProgram.mockReturnValue({
		path: '/usr/local/bin/codex',
		shim: false,
	})
	const host = {
		failed: vi.fn(),
		event: vi.fn(),
		...(options.reply ? { reply: vi.fn() } : {}),
	}
	return { child, host, server: new PlanVoiceServer(host) }
}

async function checkAccount(child: Child, plan: unknown) {
	child.respond('initialize', {})
	await Promise.resolve()
	expect(child.messages).toContainEqual(
		expect.objectContaining({
			method: 'account/read',
			params: { refreshToken: false },
		}),
	)
	child.respond('account/read', { account: plan })
	await Promise.resolve()
}

afterEach(() => {
	vi.useRealTimers()
	vi.clearAllMocks()
})

describe('PlanVoiceServer', () => {
	it('reports when there is no directly executable Codex CLI', async () => {
		const { server } = fixture()
		mocked.findProgram.mockReturnValue(undefined)
		await expect(server.start(offer)).rejects.toThrow(messages.planCodex)
		expect(mocked.spawn).not.toHaveBeenCalled()
	})

	it('reports a private startup failure without passing along Codex error details', async () => {
		const { child, server } = fixture()
		const started = server.start(offer)
		const rejected = expect(started).rejects.toThrow(messages.plan)
		child.receive({
			id: child.messages[0]?.id,
			error: { message: 'private account detail' },
		})
		await rejected
		expect(existsSync(child.cwd)).toBe(false)
	})

	it('starts a private read-only thread and returns only its matching WebRTC answer', async () => {
		const { child, host, server } = fixture()
		const started = server.start(offer)
		expect(readdirSync(child.cwd)).toEqual([])
		expect(mocked.spawn).toHaveBeenCalledWith(
			'/usr/local/bin/codex',
			expect.arrayContaining(['app-server', '--disable', 'apps', 'computer_use', 'mcp_servers={}']),
			expect.objectContaining({
				shell: false,
				stdio: ['pipe', 'pipe', 'ignore'],
				env: expect.not.objectContaining({ OPENAI_API_KEY: expect.anything() }),
			}),
		)
		await checkAccount(child, {
			type: 'chatgpt',
			planType: 'plus',
			email: 'private',
		})
		expect(child.messages).toContainEqual(
			expect.objectContaining({
				method: 'thread/start',
				params: expect.objectContaining({
					ephemeral: true,
					cwd: child.cwd,
					sandbox: 'read-only',
					dynamicTools: [],
					baseInstructions:
						'Transcribe speech only. Do not act, delegate, run commands or use tools.',
				}),
			}),
		)
		child.respond('thread/start', { thread: { id: 'own-thread' } })
		await Promise.resolve()
		expect(child.messages).toContainEqual(
			expect.objectContaining({
				method: 'thread/realtime/start',
				params: expect.objectContaining({
					threadId: 'own-thread',
					version: 'v3',
					transport: { type: 'webrtc', sdp: offer },
					includeStartupContext: false,
					clientManagedHandoffs: true,
					prompt: expect.stringContaining('Do not translate, answer, delegate, act or use tools.'),
				}),
			}),
		)
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'other', sdp: offer },
		})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'own-thread', sdp: answer },
		})
		await expect(started).resolves.toBe(answer)

		const done = 'thread/realtime/transcript/done'
		child.receive({
			method: done,
			params: { threadId: 'own-thread', role: 'assistant', text: 'discard' },
		})
		child.receive({
			method: done,
			params: { threadId: 'other', role: 'user', text: 'discard' },
		})
		child.receive({
			method: done,
			params: {
				threadId: 'own-thread',
				role: 'user',
				text: 'Merhaba',
				secret: 'discard',
			},
		})
		child.receive({ id: 'tool', method: 'item/tool/call', params: {} })
		expect(host.event).toHaveBeenCalledExactlyOnceWith(done, {
			role: 'user',
			text: 'Merhaba',
		})
		expect(child.messages.at(-1)).toMatchObject({
			id: 'tool',
			error: { code: -32601 },
		})

		server.close()
		expect(child.messages.at(-1)).toMatchObject({
			method: 'thread/realtime/stop',
			params: { threadId: 'own-thread' },
		})
		expect(child.kill).toHaveBeenCalledOnce()
		expect(existsSync(child.cwd)).toBe(false)
		expect(host.failed).not.toHaveBeenCalled()
	})

	it.each([
		{ type: 'apiKey' },
		{ type: 'chatgpt', planType: 'free' },
		{ type: 'chatgpt', planType: 'unknown' },
		null,
	])('rejects an unsupported account without starting a thread (%j)', async (account) => {
		const { child, server } = fixture()
		const started = server.start(offer)
		await checkAccount(child, account)
		await expect(started).rejects.toThrow(messages.planAccount)
		expect(child.messages.some((entry) => entry.method === 'thread/start')).toBe(false)
		expect(existsSync(child.cwd)).toBe(false)
	})

	it.each(['close', 'timeout'])('cleans up when %s interrupts startup', async (reason) => {
		vi.useFakeTimers()
		const { child, server } = fixture()
		const started = server.start(offer)
		const rejected = expect(started).rejects.toThrow(
			reason === 'close' ? messages.ended : messages.plan,
		)
		if (reason === 'close') server.close()
		else await vi.advanceTimersByTimeAsync(15_000)
		await rejected
		expect(child.kill).toHaveBeenCalledOnce()
		expect(existsSync(child.cwd)).toBe(false)
	})

	it.each([
		[
			{
				method: 'thread/realtime/closed',
				params: { threadId: 'own-thread', reason: 'private' },
			},
			messages.planTransport,
		],
		[{ method: 'turn/started' }, messages.planHandoff],
		[
			{
				method: 'thread/realtime/item/started',
				params: {
					threadId: 'own-thread',
					item: { type: 'turnInputAccepted', input: 'private' },
				},
			},
			messages.planHandoff,
		],
	])('reports and closes on a terminal notification (%j)', async (event, message) => {
		const { child, host, server } = fixture()
		const started = server.start(offer)
		await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
		child.respond('thread/start', { thread: { id: 'own-thread' } })
		await Promise.resolve()
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'own-thread', sdp: answer },
		})
		await expect(started).resolves.toBe(answer)
		child.receive(event)
		// The service ended it: no successor takes over.
		expect(host.failed).toHaveBeenCalledExactlyOnceWith(message, false)
		expect(host.event).not.toHaveBeenCalled()
		expect(existsSync(child.cwd)).toBe(false)
	})

	it('reports a connection whose process went as lost, so that a successor may take over', async () => {
		const { child, host, server } = fixture()
		const started = server.start(offer)
		await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
		child.respond('thread/start', { thread: { id: 'own-thread' } })
		await Promise.resolve()
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'own-thread', sdp: answer },
		})
		await started
		child.emit('close')
		expect(host.failed).toHaveBeenCalledExactlyOnceWith(messages.planTransport, true)
	})

	it.each([
		['another sign-in', { email: 'b@example.invalid' }, messages.planSwitched],
		['a sign-in that cannot be told', {}, messages.planUnidentified],
	])('hands nothing said before to %s', async (_, identity, message) => {
		const first = fixture()
		const opened = first.server.start(offer)
		const account = {
			type: 'chatgpt',
			planType: 'plus',
			email: 'a@example.invalid',
		}
		await checkAccount(first.child, account)
		const from = first.server.identity
		expect(from).toEqual(expect.any(String))
		first.server.close()
		await expect(opened).rejects.toThrow()

		const { child, server } = fixture()
		const started = server.start(offer, undefined, ['said before'], from)
		const refused = expect(started).rejects.toThrow(message)
		await checkAccount(child, {
			type: 'chatgpt',
			planType: 'plus',
			...identity,
		})
		await refused
		expect(child.messages.some((entry) => entry.method === 'thread/start')).toBe(false)
		expect(JSON.stringify(child.messages)).not.toContain('said before')
	})

	it('gives the replying voice the one name the brand sets for the agent', async () => {
		setBrandForTest({ productName: 'Acme Desk', agentName: 'Ada' } as never)
		try {
			const { child, server } = fixture({ reply: true })
			void server.start(offer, 'tr').catch(() => {})
			await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
			child.respond('thread/start', { thread: { id: 'own-thread' } })
			await Promise.resolve()
			const start = child.messages.find((entry) => entry.method === 'thread/realtime/start')
			const { prompt } = start?.params as { prompt: string }
			expect(prompt).toMatch(/^You are Ada\./)
			expect(prompt).toContain('say that Ada cannot send keyboard input there')
			expect(prompt).not.toMatch(/Namzu|Acme Desk/)
			server.close()
		} finally {
			setBrandForTest(null)
		}
	})

	it('replies only to a same-thread final assistant transcript when enabled', async () => {
		const { child, host, server } = fixture({ reply: true })
		const started = server.start(offer, 'tr')
		await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
		child.respond('thread/start', { thread: { id: 'own-thread' } })
		await Promise.resolve()
		const start = child.messages.find((entry) => entry.method === 'thread/realtime/start')
		expect(start?.params).toMatchObject({
			prompt: expect.stringContaining('Expect conversational Turkish'),
		})
		expect(start?.params).toMatchObject({
			prompt: expect.stringContaining('Answer spoken conversation and questions directly'),
		})
		// Who it is, when asked, at the head of a voice that answers.
		expect(start?.params).toMatchObject({
			prompt: expect.stringMatching(
				/^You are Namzu\. When asked who or what you are, say you are Namzu and do not claim to be any other product\. If asked which model works underneath, say truthfully which one if you know it, and say that you do not know if you do not\. /,
			),
		})
		expect(start?.params).toMatchObject({
			prompt: expect.stringContaining('Transcribe standalone stop requests without answering'),
		})
		// No phrase list answers these in the host, so the voice model has to.
		expect(start?.params).toMatchObject({
			prompt: expect.stringContaining('If asked whether you can see or use the computer'),
		})
		expect(start?.params).toMatchObject({
			prompt: expect.stringContaining('cannot send keyboard input there'),
		})
		const threadStart = child.messages.find((entry) => entry.method === 'thread/start')
		expect(threadStart?.params).toMatchObject({
			baseInstructions: expect.stringContaining(
				'single natural plain-text sentence under 140 characters',
			),
		})
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'own-thread', sdp: answer },
		})
		await started

		child.receive({
			method: 'thread/realtime/transcript/delta',
			params: { threadId: 'own-thread', role: 'assistant', delta: 'Merhaba' },
		})
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: { threadId: 'other', role: 'assistant', text: 'Ignore' },
		})
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: {
				threadId: 'own-thread',
				role: 'user',
				text: 'Merhaba, nasılsın?',
			},
		})
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: {
				threadId: 'own-thread',
				role: 'assistant',
				text: 'İyiyim, teşekkürler.',
			},
		})
		expect(host.event).toHaveBeenCalledExactlyOnceWith('thread/realtime/transcript/done', {
			role: 'user',
			text: 'Merhaba, nasılsın?',
		})
		expect(host.reply).toHaveBeenCalledExactlyOnceWith('İyiyim, teşekkürler.')
		server.close()
	})

	it('closes rather than forwarding an overlong assistant transcript', async () => {
		const { child, host, server } = fixture({ reply: true })
		const started = server.start(offer)
		await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
		child.respond('thread/start', { thread: { id: 'own-thread' } })
		await Promise.resolve()
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId: 'own-thread', sdp: answer },
		})
		await started
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: {
				threadId: 'own-thread',
				role: 'assistant',
				text: 'x'.repeat(4001),
			},
		})
		expect(host.failed).toHaveBeenCalledExactlyOnceWith(messages.limit, false)
		expect(host.reply).not.toHaveBeenCalled()
		expect(existsSync(child.cwd)).toBe(false)
	})
})

it.each(['interrupted', 'completed', 'timeout'])(
	'handles a matching voice handoff safely on %s',
	async (status) => {
		vi.useFakeTimers()
		const { child, host, server } = fixture({ reply: true })
		const started = server.start(offer, 'tr')
		await checkAccount(child, { type: 'chatgpt', planType: 'plus' })
		const threadId = 'own-thread'
		child.respond('thread/start', { thread: { id: threadId } })
		await Promise.resolve()
		expect(child.messages.at(-1)).toMatchObject({
			params: { prompt: expect.stringContaining('Turkish') },
		})
		child.respond('thread/realtime/start', {})
		child.receive({
			method: 'thread/realtime/sdp',
			params: { threadId, sdp: answer },
		})
		await started
		child.receive({
			method: 'turn/started',
			params: { threadId, turn: { id: 'secondary' } },
		})
		expect(child.messages.at(-1)).toMatchObject({
			method: 'turn/interrupt',
			params: { threadId, turnId: 'secondary' },
		})
		child.receive({
			method: 'item/started',
			params: { threadId, turnId: 'secondary', item: { type: 'userMessage' } },
		})
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: {
				threadId,
				role: 'assistant',
				text: 'Do not deliver while handoff is pending.',
			},
		})
		child.receive({
			method: 'thread/realtime/transcript/done',
			params: { threadId, role: 'user', text: 'Kapat' },
		})
		expect(host.event).not.toHaveBeenCalled()
		child.respond('turn/interrupt', {})
		if (status === 'timeout') await vi.advanceTimersByTimeAsync(2500)
		else
			child.receive({
				method: 'turn/completed',
				params: { threadId, turn: { id: 'secondary', status } },
			})
		if (status === 'interrupted') {
			expect(host.failed).not.toHaveBeenCalled()
			expect(host.reply).not.toHaveBeenCalled()
			expect(host.event).toHaveBeenCalledExactlyOnceWith('thread/realtime/transcript/done', {
				role: 'user',
				text: 'Kapat',
			})
			expect(child.kill).not.toHaveBeenCalled()
		} else {
			expect(host.failed).toHaveBeenCalledWith(messages.planHandoff, false)
			expect(host.event).not.toHaveBeenCalled()
		}
		server.close()
	},
)
