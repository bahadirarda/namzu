import { afterEach, describe, expect, it, vi } from 'vitest'

import { type FakeHub, hubFrames as f, startFakeHub } from '../__tests__/m365-fake-hub.js'
import { type HubEvent, type HubSocket, runHubTurn } from './hub.js'
import { findM365Model } from './models.js'
import type { HubTurn } from './protocol.js'

const TOKEN = 'fake.access.token-VALUE-1234'

function turnOf(overrides: Partial<HubTurn> = {}): HubTurn {
	return {
		oid: 'oid-1',
		tid: 'tid-1',
		token: TOKEN,
		conversationId: 'conv-1',
		sessionId: 'sess-1',
		requestId: 'req-1',
		model: findM365Model('claude-sonnet') as NonNullable<ReturnType<typeof findM365Model>>,
		prompt: 'hello there',
		isStartOfSession: true,
		...overrides,
	}
}

async function collect(iter: AsyncIterable<HubEvent>): Promise<HubEvent[]> {
	const out: HubEvent[] = []
	for await (const event of iter) out.push(event)
	return out
}

let hub: FakeHub | undefined
afterEach(async () => {
	vi.useRealTimers()
	await hub?.close()
	hub = undefined
})

// The sockets in this file are real loopback sockets: the turn ends when the fake service sends its
// last frame, so nothing here waits on the clock.
describe('one turn on one socket', () => {
	it('shakes hands, sends the chat and Metrics frames in one message, and streams the answer', async () => {
		hub = await startFakeHub({
			frames: [
				f.update(f.snapshot('m1', 'Hel')),
				f.update(f.delta('lo '), f.delta('there')),
				f.final({ messages: [{ author: 'bot', messageId: 'm1', text: 'Hello there' }] }),
				f.completion(),
			],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const text = events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text)
		expect(text.join('')).toBe('Hello there')
		const end = events.at(-1)
		expect(end?.type).toBe('end')
		const frames = hub.received[0] ?? []
		expect(frames[0]).toEqual({ protocol: 'json', version: 1 })
		expect(frames[1]?.target).toBe('chat')
		expect(frames[2]?.target).toBe('Metrics')
		const chat = ((frames[1]?.arguments as unknown[])[0] ?? {}) as Record<string, unknown>
		expect(chat.tone).toBe('Claude_Sonnet')
		expect(chat.isStartOfSession).toBe(true)
		expect((chat.message as Record<string, unknown>).text).toBe('hello there')
	})

	it('presents the web client headers and the query the service expects', async () => {
		hub = await startFakeHub({
			frames: [f.final({ messages: [{ author: 'bot', messageId: 'a', text: 'x' }] })],
		})
		await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const upgrade = hub.upgrades[0]
		expect(upgrade?.path).toBe('/m365Copilot/Chathub/oid-1@tid-1')
		expect(upgrade?.headers.origin).toBe('https://m365.cloud.microsoft')
		expect(upgrade?.headers['x-routingparameter-sessionkey']).toBe('conv-1')
		expect(String(upgrade?.headers['user-agent'])).toContain('Mozilla/5.0')
		const q = upgrade?.query
		expect(q?.get('access_token')).toBe(TOKEN)
		expect(q?.get('ConversationId')).toBe('conv-1')
		expect(q?.get('source')).toBe('"officeweb"')
		expect(q?.get('scenario')).toBe('OfficeWebIncludedCopilot')
		expect(q?.get('licenseType')).toBe('Premium')
		expect(q?.get('disableMemory')).toBe('1')
	})

	it('reads several frames in one socket message and answers a ping', async () => {
		hub = await startFakeHub({
			together: [
				f.ping(),
				f.update(f.snapshot('m1', 'one')),
				f.update(f.delta(' two')),
				f.final({ messages: [{ author: 'bot', messageId: 'm1', text: 'one two' }] }),
			],
			hold: true,
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		expect(
			events
				.filter((e) => e.type === 'delta')
				.map((e) => (e as { text: string }).text)
				.join(''),
		).toBe('one two')
		await hub.closed(0)
		expect(hub.received[0]?.some((frame) => frame.type === 6)).toBe(true)
	})

	it('assembles two bot messages per message, deltas routed by the cursor', async () => {
		hub = await startFakeHub({
			frames: [
				f.update(f.snapshot('m1', 'alpha')),
				f.update(f.snapshot('m2', 'be')),
				f.update(f.delta('ta')),
				f.final({
					messages: [
						{ author: 'bot', messageId: 'm1', text: 'alpha' },
						{ author: 'bot', messageId: 'm2', text: 'beta' },
					],
				}),
			],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end.reading.text).toBe('alpha\nbeta')
	})

	it('sends the model’s reasoning summary as reasoning and control messages as nothing', async () => {
		hub = await startFakeHub({
			frames: [
				f.update(
					f.snapshot('p1', 'thinking about it', {
						messageType: 'Progress',
						contentOrigin: 'ChainOfThoughtSummary',
					}),
				),
				f.update(f.snapshot('q1', 'search', { messageType: 'InternalSearchQuery' })),
				f.update(f.snapshot('m1', 'the answer')),
				f.final({ messages: [{ author: 'bot', messageId: 'm1', text: 'the answer' }] }),
			],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		expect(events.filter((e) => e.type === 'reasoning')).toEqual([
			{ type: 'reasoning', text: 'thinking about it' },
		])
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end.reading.text).toBe('the answer')
	})

	it('keeps the streamed text when the final snapshot lost a bracketed word', async () => {
		hub = await startFakeHub({
			frames: [
				f.update(f.snapshot('m1', 'x = row')),
				f.update(f.delta('[col]: 1')),
				f.final({ messages: [{ author: 'bot', messageId: 'm1', text: 'x = row 1' }] }),
			],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end.reading.text).toBe('x = row[col]: 1')
	})

	it('reports the service’s own result, count and daily remainder from the final item', async () => {
		hub = await startFakeHub({
			frames: [
				f.final({
					result: { value: 'Throttled', errorCode: 'PerUserThrottled', message: 'slow' },
					throttling: { numUserMessagesInConversation: 7, maxNumUserMessagesInConversation: 600 },
					metering: { TotalTurnUsageDaily: 3 },
				}),
			],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end).toMatchObject({
			result: { value: 'Throttled', errorCode: 'PerUserThrottled' },
			userMessages: 7,
			dailyTurnsRemaining: 3,
		})
	})

	it('treats a completion with an error right after the send as a model the service does not know', async () => {
		hub = await startFakeHub({
			frames: [{ type: 3, invocationId: '0', error: "Failed to invoke 'Chat'" }],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end.invokeFailed).toBe(true)
	})

	it('fails as a retryable network error when the socket closes before the handshake', async () => {
		hub = await startFakeHub({ closeAtOnce: true })
		await expect(collect(runHubTurn(turnOf(), { origin: hub.origin }))).rejects.toMatchObject({
			kind: 'network',
			shouldRetry: true,
		})
	})

	it('fails when the handshake answers with an error, and when the socket drops mid-reply', async () => {
		hub = await startFakeHub({ handshake: 'error' })
		await expect(collect(runHubTurn(turnOf(), { origin: hub.origin }))).rejects.toMatchObject({
			kind: 'network',
		})
		hub.script({ frames: [f.update(f.snapshot('m1', 'half'))] })
		// The message went out, so a retry would send it again and spend a counted message.
		await expect(collect(runHubTurn(turnOf(), { origin: hub.origin }))).rejects.toMatchObject({
			kind: 'network',
			shouldRetry: false,
		})
	})

	it('takes a handshake answer that is not an object as the answer', async () => {
		hub = await startFakeHub({
			handshake: 'not-an-object',
			frames: [f.final({ messages: [{ author: 'bot', messageId: 'a', text: 'fine' }] })],
		})
		const events = await collect(runHubTurn(turnOf(), { origin: hub.origin }))
		const end = events.at(-1)
		expect(end?.type === 'end' && end.end.reading.text).toBe('fine')
	})

	it('never puts the address or the token in an error', async () => {
		hub = await startFakeHub({ closeAtOnce: true })
		const error = await collect(runHubTurn(turnOf(), { origin: hub.origin })).catch((e) => e)
		const shown = `${String(error?.message)} ${String(error?.detail)} ${JSON.stringify(error)}`
		expect(shown).not.toContain(TOKEN)
		expect(shown).not.toContain('access_token')
		expect(shown).not.toContain(hub.origin)
	})

	it('sends the stop frame when the caller aborts, and counts nothing else', async () => {
		hub = await startFakeHub({
			frames: [f.update(f.snapshot('m1', 'start'))],
			hold: true,
			ackStop: true,
		})
		const controller = new AbortController()
		const events: HubEvent[] = []
		const run = (async () => {
			for await (const event of runHubTurn(
				turnOf(),
				{ origin: hub?.origin ?? '' },
				controller.signal,
			)) {
				events.push(event)
				if (event.type === 'delta') controller.abort()
			}
		})()
		await run
		await hub.closed(0)
		expect(hub.received[0]?.some((frame) => frame.target === 'stop')).toBe(true)
	})
})

describe('the quiet socket', () => {
	it('ends a turn that goes silent, on the fake clock, without a real wait', async () => {
		vi.useFakeTimers()
		let onMessage: (data: string) => void = () => {}
		let onOpen: () => void = () => {}
		const sent: string[] = []
		const socket: HubSocket = {
			send: (data) => sent.push(data),
			close: () => {},
			onOpen: (listener) => {
				onOpen = listener
			},
			onMessage: (listener) => {
				onMessage = listener
			},
			onClose: () => {},
		}
		const run = collect(
			runHubTurn(turnOf(), {
				origin: 'ws://127.0.0.1:1',
				socketFactory: () => socket,
				idleMs: 1000,
			}),
		)
		const settled = run.then(
			() => 'resolved',
			(error: { kind?: string; shouldRetry?: boolean }) => `${error.kind}:${error.shouldRetry}`,
		)
		onOpen()
		onMessage('{}\u001e')
		await vi.advanceTimersByTimeAsync(999)
		expect(sent.length).toBe(2)
		await vi.advanceTimersByTimeAsync(2)
		await expect(settled).resolves.toBe('network:false')
	})
})
