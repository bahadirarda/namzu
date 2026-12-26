/**
 * The Responses endpoint over one lasting WebSocket per conversation.
 *
 * Over HTTPS every step sends the whole conversation again. On a connection that stays open the
 * service keeps the last response it gave there, so a request that only adds to it names that
 * response (`previous_response_id`) and sends the new items alone. Anything else (another model,
 * other tools or instructions, an edited, compacted or rewound history, a new connection) sends
 * the whole request.
 *
 * The events that come back are the ones the HTTPS stream carries, so the caller reads both the
 * same way. Nothing here sends a request a second time once its response has begun: a failure
 * before that goes over HTTPS, and one after it surfaces as the HTTPS stream's own failure would.
 *
 * The WebSocket is Node's own, which offers no way to destroy a connection at once (`close()` waits
 * for the other side, with no limit) or to let an idle one not keep the process alive. Both need
 * the connection itself, which is read from the dispatcher the handshake goes through. Where that
 * cannot be had, or there is no WebSocket (Node 20), requests stay on HTTPS.
 */

import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { ProviderRequestError, isProviderRequestError } from '@namzu/sdk'
import type { ResponseOutputItem, ResponseStreamEvent } from 'openai/resources/responses/responses'
import { providerStreamError } from './event-stream.js'

const PROTOCOL = 'responses_websockets=2026-02-06'
/** The longest a handshake may take before the request goes over HTTPS. */
const CONNECT_TIMEOUT_MS = 15_000
/**
 * The longest a connection that was waiting may stay silent after a request before it is taken for
 * dead, plus the time the request itself may need to leave a slow line.
 */
const FIRST_EVENT_MS = 20_000
const SLOWEST_BYTES_PER_MS = 100
/** How long requests stay on HTTPS after the WebSocket failed them. */
const FALLBACK_MS = 5 * 60_000
/** Broken responses in a row before that happens. A refused handshake needs one. */
const FAILURES_IN_A_ROW = 2
const MAX_CONVERSATIONS = 64
const MAX_OPEN_SOCKETS = 8
/** A wall clock this far ahead of the running clock means the computer slept. */
const SLEPT_MS = 5_000
const DISPATCHER = Symbol.for('undici.globalDispatcher.1')
/** Set when a handshake gave no hold of its connection: nothing more is opened in this process. */
let unsupported = false

interface RawSocket {
	readonly destroyed: boolean
	ref(): unknown
	unref(): unknown
	destroy(): unknown
}

type Arrival = { readonly data: string } | { readonly closed: number }

/** Every way out of this computer, one entry an interface; `undefined` if unreadable. */
function waysOut(): readonly string[] | undefined {
	try {
		return Object.entries(networkInterfaces()).flatMap(([name, addresses]) => {
			const outside = (addresses ?? []).filter(
				(a) => !a.internal && !/^(?:fe80:|169\.254\.)/i.test(a.address),
			)
			if (outside.length === 0) return []
			const fixed = outside.filter((a) => a.family === 'IPv4').map((a) => a.address)
			return [`${name} ${fixed.sort().join(' ')}`]
		})
	} catch {
		return undefined
	}
}

/** The process's dispatcher: its proxy and client certificates. */
function dispatching(): { dispatch(options: unknown, handler: unknown): unknown } {
	return (globalThis as unknown as Record<symbol, never>)[DISPATCHER] as never
}

/** One open WebSocket: what has arrived on it, and the connection under it. */
class Connection {
	private readonly arrived: Arrival[] = []
	private wake: (() => void) | undefined
	private closed: number | undefined
	private clockAhead = 0
	private ways: readonly string[] | undefined
	private readonly via = dispatching()

	constructor(
		private readonly socket: WebSocket,
		private readonly raw: RawSocket,
		/** The handshake headers it was opened with. */
		readonly identity: string,
		/** The largest message the endpoint said it takes, where it said. */
		readonly limit: number,
	) {
		socket.addEventListener('message', (event: MessageEvent) => {
			this.put(typeof event.data === 'string' ? { data: event.data } : { closed: 1003 })
		})
		socket.addEventListener('close', (event: { code: number }) => {
			this.closed = event.code
			this.put({ closed: event.code })
		})
	}

	private put(arrival: Arrival): void {
		this.arrived.push(arrival)
		this.wake?.()
	}

	/** Whether a request may still be sent here. */
	usable(identity: string): boolean {
		if (this.identity !== identity || this.closed !== undefined) return false
		if (this.socket.readyState !== this.socket.OPEN || this.raw.destroyed) return false
		// HTTPS would now take another proxy or client certificate than this connection did.
		if (this.via !== dispatching()) return false
		// After a sleep or a change of network an idle connection is most often dead without saying so.
		if (Date.now() - performance.now() - this.clockAhead > SLEPT_MS) return false
		const now = waysOut()
		return !(now && this.ways?.some((way) => !now.includes(way)))
	}

	send(frame: string): void {
		this.raw.ref()
		this.arrived.length = 0
		this.socket.send(frame)
	}

	/** The response is over: the connection waits, without keeping the process alive. */
	rest(): void {
		this.raw.unref()
		this.clockAhead = Date.now() - performance.now()
		this.ways = waysOut()
	}

	/** Gone at once, whatever the other side does. */
	drop(): void {
		this.raw.destroy()
	}

	/** The next message or the close; `undefined` when `timeoutMs` passed without either. */
	next(signal: AbortSignal | undefined, timeoutMs: number): Promise<Arrival | undefined> {
		return new Promise((resolve, reject) => {
			if (signal?.aborted) return reject(signal.reason)
			const ready = this.arrived.shift()
			if (ready) return resolve(ready)
			if (this.closed !== undefined) return resolve({ closed: this.closed })
			let timer: ReturnType<typeof setTimeout> | undefined
			const settle = () => {
				clearTimeout(timer)
				signal?.removeEventListener('abort', abort)
				this.wake = undefined
			}
			const abort = () => {
				settle()
				reject(signal?.reason)
			}
			signal?.addEventListener('abort', abort, { once: true })
			if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
				timer = setTimeout(() => {
					settle()
					resolve(undefined)
				}, timeoutMs)
			}
			this.wake = () => {
				settle()
				resolve(this.arrived.shift())
			}
		})
	}
}

type Opened = { readonly connection: Connection } | { readonly status?: number }

/** The upgrade answer's limit on a message's size; the headers come as pairs or as an object. */
function messageLimit(headers: unknown): number {
	const name = 'x-codex-websocket-max-message-bytes'
	let value: unknown = (headers as Record<string, unknown> | undefined)?.[name]
	if (Array.isArray(headers)) {
		const at = headers.findIndex((entry, i) => i % 2 === 0 && String(entry).toLowerCase() === name)
		if (at >= 0) value = headers[at + 1]
	}
	const bytes = Number(String(value))
	return bytes > 0 ? bytes : Number.POSITIVE_INFINITY
}

function openConnection(
	url: string,
	headers: Record<string, string>,
	identity: string,
	timeoutMs: number,
	signal: AbortSignal | undefined,
): Promise<Opened> {
	const seen: { raw?: RawSocket; status?: number; limit?: number } = {}
	// The process's own dispatcher does the work, so a configured proxy applies here as to `fetch`.
	const dispatcher = {
		dispatch(options: unknown, handler: Record<string, unknown>): unknown {
			const observe = (name: string, see: (args: unknown[]) => void) => {
				const inner = handler[name]
				if (typeof inner !== 'function') return
				handler[name] = function (this: unknown, ...args: unknown[]) {
					see(args)
					return inner.apply(this, args)
				}
			}
			const upgraded = (args: unknown[]) => {
				const raw = args[args.length - 1] as RawSocket | undefined
				if (typeof raw?.destroy === 'function' && typeof raw.unref === 'function') seen.raw = raw
				seen.limit = messageLimit(args[args.length - 2])
			}
			observe('onUpgrade', upgraded)
			observe('onRequestUpgrade', upgraded)
			observe('onHeaders', (args) => {
				seen.status = args[0] as number
			})
			observe('onResponseStart', (args) => {
				seen.status = args[1] as number
			})
			return dispatching().dispatch(options, handler)
		},
	}
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason)
		let socket: WebSocket
		try {
			socket = new WebSocket(url, { headers, dispatcher } as unknown as string[])
		} catch {
			return resolve({})
		}
		let done = false
		const finish = (): boolean => {
			if (done) return false
			done = true
			clearTimeout(timer)
			signal?.removeEventListener('abort', abort)
			return true
		}
		const give = (opened: Opened) => {
			if (finish()) resolve(opened)
		}
		const abort = () => {
			if (!finish()) return
			socket.close()
			reject(signal?.reason)
		}
		const timer = setTimeout(() => {
			socket.close()
			give({})
		}, timeoutMs)
		signal?.addEventListener('abort', abort, { once: true })
		socket.addEventListener('open', () => {
			if (seen.raw) {
				const limit = seen.limit ?? Number.POSITIVE_INFINITY
				return give({ connection: new Connection(socket, seen.raw, identity, limit) })
			}
			unsupported = true
			socket.close()
			give({})
		})
		socket.addEventListener('error', () => give({ status: seen.status }))
		socket.addEventListener('close', () => give({ status: seen.status }))
	})
}

/** What the service holds on a connection, as digests: the request's fields and its items. */
interface Held {
	readonly responseId: string
	readonly fields: string
	readonly items: readonly string[]
}

interface Conversation {
	connection?: Connection
	held?: Held
	busy: boolean
	/** The next request goes over HTTPS: the last response broke off. */
	httpsOnce: boolean
	httpsUntil: number
	failures: number
}

const conversations = new Map<string, Conversation>()
/** The endpoints an HTTPS answer has come from, at their own address. */
const answered = new Set<string>()
/** The `fetch` this module loaded with. One put in its place may carry its own proxy. */
const PLATFORM_FETCH = globalThis.fetch
/**
 * Until when an endpoint's handshake is not tried again. A refused or unanswered one is the
 * endpoint's answer, not one conversation's.
 */
const refused = new Map<string, number>()

function discard(conversation: Conversation): void {
	conversation.connection?.drop()
	conversation.connection = undefined
	conversation.held = undefined
}

function conversationFor(key: string): Conversation {
	const known = conversations.get(key)
	const conversation = known ?? {
		busy: false,
		httpsOnce: false,
		httpsUntil: 0,
		failures: 0,
	}
	conversations.delete(key)
	conversations.set(key, conversation)
	let open = 1
	for (const [other, state] of [...conversations].reverse()) {
		if (other === key || state.busy) continue
		if (state.connection && ++open > MAX_OPEN_SOCKETS) discard(state)
	}
	for (const [other, state] of conversations) {
		if (conversations.size <= MAX_CONVERSATIONS) break
		if (other === key || state.busy) continue
		discard(state)
		conversations.delete(other)
	}
	return conversation
}

/** An HTTPS answer came from the endpoint's own address, through `fetcher`. */
export function markAnswered(fetcher: unknown, endpoint: string): void {
	if (fetcher === PLATFORM_FETCH) answered.add(endpoint)
}

/**
 * A socket cannot be redirected or scripted as `fetch` can, so none is opened where `fetch` was
 * replaced, or before a request has really arrived: a replacement made before this module loaded
 * shows only in where its answers come from.
 */
export function mayConnect(fetcher: unknown, endpoint: string): boolean {
	return fetcher === PLATFORM_FETCH && answered.has(endpoint)
}

/** Test seam: close every connection and forget every fallback. */
export function resetResponsesSockets(): void {
	for (const conversation of conversations.values()) discard(conversation)
	conversations.clear()
	refused.clear()
	answered.clear()
	unsupported = false
}

/**
 * `once`: a waiting connection had been closed, which is no failure. `soft`: a failure that has to
 * repeat. `now`: one is enough.
 */
type Fallback = 'once' | 'soft' | 'now'
function strike(state: Conversation, kind: Fallback): void {
	if (kind === 'once') return
	if (kind === 'soft' && ++state.failures < FAILURES_IN_A_ROW) return
	state.failures = 0
	state.httpsUntil = Date.now() + FALLBACK_MS
}

/** A response broke off after it began: whatever asks again goes over HTTPS. */
function broken(conversation: Conversation): void {
	conversation.httpsOnce = true
	strike(conversation, 'soft')
}

/** An abort by the turn's stall watchdog, as against a Stop. */
function stalled(signal: AbortSignal | undefined): boolean {
	const reason: unknown = signal?.reason
	return isProviderRequestError(reason) && reason.providerCode === 'stream_stalled'
}

function digest(value: unknown): string {
	const sorted = (_key: string, entry: unknown) =>
		entry && typeof entry === 'object' && !Array.isArray(entry)
			? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
			: entry
	return createHash('sha256')
		.update(JSON.stringify(value, sorted) ?? '')
		.digest('base64')
}

/** The items a finished response added: its own list, or the ones that arrived one by one. */
export function responseOutput(
	listed: readonly ResponseOutputItem[] | undefined,
	arrived: ReadonlyMap<number, ResponseOutputItem>,
): ResponseOutputItem[] {
	return listed?.length
		? [...listed]
		: [...arrived].sort(([left], [right]) => left - right).map(([, item]) => item)
}

type Event = ResponseStreamEvent & {
	error?: { code?: unknown; status?: unknown } | null
	code?: unknown
	/** A socket's error event carries the HTTP status it stands for. */
	status?: unknown
	status_code?: unknown
}

function parse(data: string): Event | undefined {
	try {
		const event = JSON.parse(data) as Event | null
		return typeof event?.type === 'string' ? event : undefined
	} catch {
		return undefined
	}
}

export interface SocketRequest {
	/** The address and account requests go to. */
	readonly endpoint: string
	/** The conversation's cache key. */
	readonly conversation: string
	/** The HTTPS request's own address and headers. */
	readonly handshake: () => Promise<{ url: string; headers: Headers }>
	/** The whole request body, as it is sent over HTTPS. */
	readonly body: { readonly input?: unknown }
	/** The same request over HTTPS. */
	readonly https: () => Promise<AsyncIterable<ResponseStreamEvent>>
	readonly providerId: string
	/** The longest silence inside a response. */
	readonly idleMs: number
	readonly signal?: AbortSignal
	readonly onData?: () => void
}

interface Begun {
	readonly connection: Connection
	readonly first: Event
	readonly fields: string
	readonly items: readonly string[]
}

/** Why a request goes over HTTPS, and whose failure it was. */
interface Declined {
	readonly fallback: Fallback
	readonly handshake?: true
}

/** Send the request and wait for its response to begin, or say why it goes over HTTPS. */
async function begin(
	conversation: Conversation,
	request: SocketRequest,
): Promise<Begun | Declined> {
	const { signal, body } = request
	const whole = Array.isArray(body.input) ? body.input : []
	const items = whole.map(digest)
	const fields = digest({ ...body, input: undefined })
	// The second turn of the loop is for the two answers that only ask for a new connection.
	for (let again = false; ; again = true) {
		signal?.throwIfAborted()
		const handshake = await request.handshake()
		const headers: Record<string, string> = {}
		for (const [name, value] of handshake.headers) {
			if (!['accept', 'content-length', 'content-type'].includes(name)) headers[name] = value
		}
		headers['openai-beta'] = PROTOCOL
		const identity = digest(headers)
		if (conversation.connection && !conversation.connection.usable(identity)) discard(conversation)
		let connection = conversation.connection
		const waiting = connection !== undefined
		if (!connection) {
			const opened = await openConnection(
				handshake.url.replace(/^http/, 'ws'),
				headers,
				identity,
				Math.min(CONNECT_TIMEOUT_MS, request.idleMs),
				signal,
			)
			if (!('connection' in opened)) {
				// An endpoint that says it takes no upgrade is believed at once.
				if (opened.status === 426) conversation.httpsUntil = Number.POSITIVE_INFINITY
				return { fallback: 'now', handshake: true }
			}
			connection = opened.connection
			conversation.connection = connection
		}
		const held = waiting ? conversation.held : undefined
		const continues =
			held !== undefined &&
			held.fields === fields &&
			held.items.length <= items.length &&
			held.items.every((item, at) => item === items[at])
		// The service holds one response per connection, and this request replaces it.
		conversation.held = undefined
		const frame = JSON.stringify({
			type: 'response.create',
			...body,
			...(continues
				? { previous_response_id: held.responseId, input: whole.slice(held.items.length) }
				: {}),
		})
		signal?.throwIfAborted()
		if (Buffer.byteLength(frame) > connection.limit) {
			// Gone before HTTPS is asked: a connection left open here would keep the process alive.
			discard(conversation)
			return { fallback: 'now' }
		}
		connection.send(frame)
		let limit = waiting
			? Math.min(request.idleMs, FIRST_EVENT_MS + frame.length / SLOWEST_BYTES_PER_MS)
			: request.idleMs
		for (;;) {
			const arrival = await connection.next(signal, limit)
			if (!arrival) {
				discard(conversation)
				return { fallback: 'soft' }
			}
			if ('closed' in arrival) {
				discard(conversation)
				// 1009: the request is larger than the endpoint takes over a socket.
				return { fallback: arrival.closed === 1009 ? 'now' : waiting ? 'once' : 'soft' }
			}
			limit = request.idleMs
			request.onData?.()
			const event = parse(arrival.data)
			if (!event) {
				discard(conversation)
				return { fallback: 'soft' }
			}
			if (event.type === 'error' || event.error) {
				const code = event.error?.code ?? event.code
				discard(conversation)
				if (
					!again &&
					(code === 'previous_response_not_found' || code === 'websocket_connection_limit_reached')
				)
					break
				// Nothing has begun, so HTTPS gives the answer, with its status and headers.
				return { fallback: 'soft' }
			}
			if (event.type.startsWith('response.')) return { connection, first: event, fields, items }
		}
	}
}

async function* read(
	conversation: Conversation,
	request: SocketRequest,
	begun: Begun,
): AsyncGenerator<ResponseStreamEvent> {
	const { connection, fields } = begun
	const { signal, providerId } = request
	const arrived = new Map<number, ResponseOutputItem>()
	let event = begun.first
	let over = false
	const lost = (detail: string) => {
		broken(conversation)
		return new ProviderRequestError({ kind: 'network', providerId, detail })
	}
	// Stop ends the connection at once, also while the reader still holds the last event.
	const drop = () => connection.drop()
	signal?.addEventListener('abort', drop, { once: true })
	try {
		signal?.throwIfAborted()
		for (;;) {
			if (event.type === 'response.output_item.done') arrived.set(event.output_index, event.item)
			if (event.type === 'response.completed') {
				const { id, output } = event.response
				// Without an id the next request could not name this one, so it is sent whole.
				if (typeof id === 'string' && id) {
					const items = [...begun.items, ...responseOutput(output, arrived).map(digest)]
					conversation.held = { responseId: id, fields, items }
				}
				conversation.failures = 0
				over = true
			} else if (event.type === 'response.incomplete' || event.type === 'response.failed') {
				over = true
			}
			// Settled before the event is handed on: a reader stops at the closing one.
			if (over) {
				signal?.removeEventListener('abort', drop)
				connection.rest()
				conversation.busy = false
				yield event
				return
			}
			yield event
			for (;;) {
				const arrival = await connection.next(signal, request.idleMs)
				if (!arrival) {
					throw lost(
						`the stream was idle for ${Math.round(request.idleMs / 1000)}s, so the request was aborted`,
					)
				}
				if ('closed' in arrival) throw lost('the connection closed before the response finished')
				request.onData?.()
				const next = parse(arrival.data)
				if (!next) {
					throw new ProviderRequestError({
						kind: 'server',
						providerId,
						detail: 'the provider stream returned malformed JSON',
					})
				}
				if (next.type === 'error' || next.error) {
					const status = next.error?.status ?? next.status ?? next.status_code
					throw providerStreamError(providerId, { ...(next.error ?? next), status })
				}
				// Account notices travel on the same socket; the HTTPS stream has none of them.
				if (!next.type.startsWith('response.')) continue
				event = next
				break
			}
		}
	} catch (error) {
		if (stalled(signal)) broken(conversation)
		throw error
	} finally {
		signal?.removeEventListener('abort', drop)
		// A response left unfinished (Stop, a failure, a reader that left) ends its connection.
		if (!over) {
			discard(conversation)
			conversation.busy = false
		}
	}
}

/** The request over the conversation's socket where it can go there, else over HTTPS. */
export async function responsesStream(
	request: SocketRequest,
): Promise<AsyncIterable<ResponseStreamEvent>> {
	if (unsupported || typeof globalThis.WebSocket !== 'function') return request.https()
	if (Date.now() < (refused.get(request.endpoint) ?? 0)) return request.https()
	const conversation = conversationFor(`${request.endpoint}\u0000${request.conversation}`)
	// One response at a time on a connection; a second request beside it takes HTTPS.
	if (conversation.busy || Date.now() < conversation.httpsUntil) return request.https()
	if (conversation.httpsOnce) {
		conversation.httpsOnce = false
		return request.https()
	}
	conversation.busy = true
	let begun: Awaited<ReturnType<typeof begin>>
	try {
		begun = await begin(conversation, request)
	} catch (error) {
		if (stalled(request.signal)) broken(conversation)
		discard(conversation)
		conversation.busy = false
		throw error
	}
	if (!('fallback' in begun)) return read(conversation, request, begun)
	conversation.busy = false
	// Counted only once HTTPS has been answered: with no network at all the socket was not at fault.
	const count = () => {
		if (begun.handshake) refused.set(request.endpoint, Date.now() + FALLBACK_MS)
		else strike(conversation, begun.fallback)
	}
	try {
		const stream = await request.https()
		count()
		return stream
	} catch (error) {
		// A status is an answer too: the endpoint was reached, the socket is what failed.
		if (typeof (error as { status?: unknown } | null)?.status === 'number') count()
		throw error
	}
}
