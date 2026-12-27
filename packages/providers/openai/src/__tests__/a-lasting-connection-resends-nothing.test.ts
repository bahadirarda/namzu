import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type SocketRequest, resetResponsesSockets, responsesStream } from '../responses-socket.js'

/**
 * One lasting connection per conversation. A request that only adds to the last
 * one sends the new items; anything else sends all of it. A request whose
 * response has begun is never sent a second time.
 */

type Frame = Record<string, unknown> & { input: unknown[]; previous_response_id?: string }
/** What the far side does with a request: events to send, and `'close'` to hang up. */
type Script = (socket: FakeSocket) => readonly (object | 'close')[]

const frames: Frame[] = []
const scripts: Script[] = []
const sockets: FakeSocket[] = []

class FakeSocket extends EventTarget {
	readonly OPEN = 1
	readyState = 1
	readonly raw = { destroyed: false, ref: vi.fn(), unref: vi.fn(), destroy: vi.fn() }

	constructor(
		_url: string,
		options: { dispatcher: { dispatch(options: unknown, handler: unknown): unknown } },
	) {
		super()
		sockets.push(this)
		options.dispatcher.dispatch({ raw: this.raw }, { onUpgrade: () => {} })
		queueMicrotask(() => this.dispatchEvent(new Event('open')))
	}

	send(frame: string): void {
		frames.push(JSON.parse(frame) as Frame)
		const events = scripts.shift()?.(this) ?? []
		queueMicrotask(() => {
			for (const event of events) {
				this.dispatchEvent(
					event === 'close'
						? Object.assign(new Event('close'), { code: 1006 })
						: new MessageEvent('message', { data: JSON.stringify(event) }),
				)
			}
		})
	}

	close(): void {}
}

const DISPATCHER = Symbol.for('undici.globalDispatcher.1')
const globals = globalThis as unknown as Record<symbol, unknown>
let dispatcher: unknown

beforeEach(() => {
	dispatcher = globals[DISPATCHER]
	globals[DISPATCHER] = {
		dispatch(
			options: { raw: unknown },
			handler: { onUpgrade(status: number, headers: unknown[], raw: unknown): void },
		) {
			handler.onUpgrade(101, [], options.raw)
			return true
		},
	}
	vi.stubGlobal('WebSocket', FakeSocket)
})

afterEach(() => {
	resetResponsesSockets()
	globals[DISPATCHER] = dispatcher
	vi.unstubAllGlobals()
	frames.length = 0
	scripts.length = 0
	sockets.length = 0
})

const created = { type: 'response.created' }
const completed = (id: string, output: object[] = []) => ({
	type: 'response.completed',
	response: { id, output },
})
const answer: object = { type: 'message', role: 'assistant', content: 'hello' }
const user = (text: string) => ({ role: 'user', content: text })

async function ask(input: unknown[], extra: Record<string, unknown> = {}) {
	const https = vi.fn(async () =>
		(async function* () {
			yield { type: 'response.completed', response: { id: 'over-https', output: [] } }
		})(),
	)
	const events: string[] = []
	const body = { model: 'm', ...extra, input }
	const stream = await responsesStream({
		endpoint: 'https://service.invalid/v1',
		conversation: 'c1',
		handshake: async () => ({
			url: 'https://service.invalid/v1/responses',
			headers: new Headers(),
		}),
		body,
		https: https as unknown as SocketRequest['https'],
		providerId: 'codex',
		idleMs: 3_600_000,
	})
	let failure: unknown
	try {
		for await (const event of stream) events.push(event.type)
	} catch (error) {
		failure = error
	}
	return { https, events, failure }
}

describe('what is sent on a lasting connection', () => {
	it('sends only the new items when the request only adds to the last one', async () => {
		scripts.push(
			() => [created, completed('r1', [answer])],
			() => [created, completed('r2')],
		)

		await ask([user('one')])
		await ask([user('one'), answer, user('two')])

		expect(frames[1]?.previous_response_id).toBe('r1')
		expect(frames[1]?.input).toEqual([user('two')])
		expect(sockets).toHaveLength(1)
	})

	it.each([
		['an earlier item was edited', [user('one, edited'), answer, user('two')], {}],
		['the history was cut back', [user('two')], {}],
		['another setting changed', [user('one'), answer, user('two')], { instructions: 'other' }],
	])('sends the whole request when %s', async (_name, input, extra) => {
		scripts.push(
			() => [created, completed('r1', [answer])],
			() => [created, completed('r2')],
		)

		await ask([user('one')])
		await ask(input, extra)

		expect(frames[1]).not.toHaveProperty('previous_response_id')
		expect(frames[1]?.input).toEqual(input)
	})

	it('does not send again a request whose response had begun', async () => {
		scripts.push(() => [created, 'close'])

		const broke = await ask([user('one')])
		const next = await ask([user('one')])

		expect(frames).toHaveLength(1)
		expect(broke.https).not.toHaveBeenCalled()
		expect(broke.failure).toMatchObject({ kind: 'network' })
		// Whoever asks again is served over HTTPS.
		expect(next.https).toHaveBeenCalledOnce()
	})

	it('goes over HTTPS once when the connection ends before the response begins', async () => {
		scripts.push(() => ['close'])

		const t = await ask([user('one')])

		expect(t.https).toHaveBeenCalledOnce()
		expect(t.events).toEqual(['response.completed'])
		expect(t.failure).toBeUndefined()
	})

	it('opens one new connection when the service no longer holds the last response', async () => {
		const gone = { type: 'error', error: { code: 'previous_response_not_found' } }
		scripts.push(
			() => [created, completed('r1', [answer])],
			() => [gone],
			() => [created, completed('r2')],
		)

		await ask([user('one')])
		const t = await ask([user('one'), answer, user('two')])

		expect(frames).toHaveLength(3)
		expect(frames[2]).not.toHaveProperty('previous_response_id')
		expect(frames[2]?.input).toEqual([user('one'), answer, user('two')])
		expect(sockets).toHaveLength(2)
		expect(t.https).not.toHaveBeenCalled()
	})

	it('reports a limit that arrives inside a response as a limit', async () => {
		scripts.push(() => [created, { type: 'error', status: 429 }])

		const t = await ask([user('one')])

		expect(t.failure).toMatchObject({ kind: 'throttle' })
		expect(sockets[0]?.raw.destroy).toHaveBeenCalled()
	})
})
