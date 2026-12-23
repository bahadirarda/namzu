/**
 * One turn on one socket.
 *
 * Every turn opens a new socket to the chat service (the service keeps the conversation, not the
 * connection), speaks the SignalR JSON protocol, and ends when the final item arrives. The socket
 * is a seam (`socketFactory`) so a test drives a fake service on loopback and so the production
 * socket can be swapped in one place.
 *
 * Errors from this layer are rebuilt from the failure kind alone. The address carries the access
 * token and some socket libraries put the address in their error text, so nothing from a library
 * error is ever passed on.
 */

import { importUndici } from '../../../network/install.js'
import { type TurnEnd, connectionRefusedError, networkError } from './chat-errors.js'
import { FrameSplitter, TurnComposer, encodeFrame } from './frames.js'
import {
	type Clientside,
	HANDSHAKE,
	type HubTurn,
	PONG_FRAME,
	STOP_FRAME,
	buildHubUrl,
	buildTurnFrames,
	hubHeaders,
} from './protocol.js'

export interface HubSocket {
	send(data: string): void
	close(): void
	onOpen(listener: () => void): void
	onMessage(listener: (data: string) => void): void
	/** `refused` is an upgrade the service answered with 401 or 403. */
	onClose(listener: (info: { refused: boolean }) => void): void
}

export type HubSocketFactory = (url: string, headers: Record<string, string>) => HubSocket

/**
 * The production socket: undici's WebSocket, which accepts request headers. Whether the service
 * accepts what it sends (the `Origin` header in particular) is checked against a fake in the
 * tests and against the real service only by the owner.
 *
 * The library is loaded by the first turn that needs a socket, not by the start.
 */
export async function loadUndiciSocketFactory(): Promise<HubSocketFactory> {
	const { WebSocket } = await importUndici<typeof import('undici')>('WebSocket')
	return (url, headers) => hubSocket(new WebSocket(url, { headers }))
}

function hubSocket(socket: import('undici').WebSocket): HubSocket {
	return {
		send: (data) => socket.send(data),
		close: () => {
			try {
				socket.close()
			} catch {
				// already closed
			}
		},
		onOpen: (listener) => socket.addEventListener('open', () => listener()),
		onMessage: (listener) =>
			socket.addEventListener('message', (event) => {
				const data = (event as { data: unknown }).data
				if (typeof data === 'string') listener(data)
			}),
		onClose: (listener) => {
			socket.addEventListener('close', () => listener({ refused: false }))
			// An upgrade the service refused surfaces as a bare error: the library hides the status,
			// so a refusal cannot be told from an unreachable service and is reported as the latter.
			socket.addEventListener('error', () => listener({ refused: false }))
		},
	}
}

export type HubEvent =
	| { readonly type: 'delta'; readonly text: string }
	| { readonly type: 'reasoning'; readonly text: string }
	| { readonly type: 'end'; readonly end: TurnEnd }

export interface HubOptions {
	readonly origin: string
	readonly socketFactory?: HubSocketFactory
	/** No frame for this long ends the turn. */
	readonly idleMs?: number
	/** Told of every frame the service sends, the ones that carry no answer included. */
	readonly onFrame?: () => void
	/** Characters one turn may carry before it ends as a failure. */
	readonly maxChars?: number
	readonly client?: Clientside
}

export const HUB_IDLE_MS = 120_000
/** A turn that sends more than this many characters is not a chat reply; it ends as a network failure. */
export const HUB_MAX_TURN_CHARS = 16_000_000
const STOP_GRACE_MS = 2_000

interface Pending<T> {
	resolve(value: T): void
}

/** An unbounded async queue: the socket pushes, the generator pulls. */
class Queue<T> {
	private readonly items: T[] = []
	private waiter: Pending<void> | undefined

	push(item: T): void {
		this.items.push(item)
		this.waiter?.resolve()
		this.waiter = undefined
	}

	async next(): Promise<T> {
		while (this.items.length === 0)
			await new Promise<void>((resolve) => {
				this.waiter = { resolve }
			})
		return this.items.shift() as T
	}
}

type Signal =
	| { kind: 'frame'; frame: unknown }
	| { kind: 'closed'; refused: boolean }
	| { kind: 'idle' }
	| { kind: 'aborted' }

function recordOf(value: unknown): Record<string, unknown> | undefined {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined
}

/**
 * Runs one turn. Yields the answer as it is written and ends with one `end` event, or throws a
 * `ProviderRequestError`: `network` (retryable) before the handshake finished, `auth` when the
 * service refused the upgrade.
 */
export async function* runHubTurn(
	turn: HubTurn,
	options: HubOptions,
	signal?: AbortSignal,
): AsyncGenerator<HubEvent> {
	const idleMs = options.idleMs ?? HUB_IDLE_MS
	const queue = new Queue<Signal>()
	const splitter = new FrameSplitter()
	const composer = new TurnComposer()

	// Loaded outside the `try` below: a socket library that cannot be loaded is a fault of this
	// install, not a service that cannot be reached, and trying again cannot repair it.
	let factory = options.socketFactory
	if (factory === undefined) {
		if (signal?.aborted) return
		factory = await loadUndiciSocketFactory()
		// Cancelled while it loaded: no connection is started.
		if (signal?.aborted) return
	}

	let socket: HubSocket
	try {
		socket = factory(buildHubUrl(options.origin, turn), hubHeaders(turn.conversationId))
	} catch {
		throw networkError(true, false)
	}

	let idleTimer: ReturnType<typeof setTimeout> | undefined
	const arm = () => {
		if (idleTimer !== undefined) clearTimeout(idleTimer)
		idleTimer = setTimeout(() => queue.push({ kind: 'idle' }), idleMs)
	}
	const finish = () => {
		if (idleTimer !== undefined) clearTimeout(idleTimer)
		idleTimer = undefined
	}

	let opened = false
	socket.onOpen(() => {
		opened = true
		arm()
		socket.send(encodeFrame(HANDSHAKE))
	})
	let received = 0
	socket.onMessage((data) => {
		received += data.length
		if (received > (options.maxChars ?? HUB_MAX_TURN_CHARS)) {
			queue.push({ kind: 'idle' })
			return
		}
		arm()
		for (const frame of splitter.push(data)) {
			options.onFrame?.()
			queue.push({ kind: 'frame', frame })
		}
	})
	socket.onClose((info) => queue.push({ kind: 'closed', refused: info.refused }))
	arm()

	let stopping = false
	let stopTimer: ReturnType<typeof setTimeout> | undefined
	const onAbort = () => queue.push({ kind: 'aborted' })
	if (signal?.aborted) onAbort()
	else signal?.addEventListener('abort', onAbort, { once: true })

	let handshaken = false
	let sent = false
	let userMessages: number | undefined
	let ended = false
	try {
		for (;;) {
			const signalled = await queue.next()
			if (signalled.kind === 'aborted') {
				if (!stopping && handshaken && sent) {
					stopping = true
					try {
						socket.send(encodeFrame(STOP_FRAME))
					} catch {
						// closed already
					}
					// The stop is acknowledged by a completion frame; give it a moment, then go.
					stopTimer = setTimeout(
						() => queue.push({ kind: 'closed', refused: false }),
						STOP_GRACE_MS,
					)
					continue
				}
				return
			}
			if (signalled.kind === 'idle') throw networkError(!sent, opened)
			if (signalled.kind === 'closed') {
				if (stopping) return
				if (!handshaken) {
					throw signalled.refused && !opened ? connectionRefusedError() : networkError(true, opened)
				}
				if (!ended) throw networkError(!sent)
				return
			}
			if (!handshaken) {
				// The first frame is the handshake answer, whatever it looks like; an error in it ends the turn.
				const answer = recordOf(signalled.frame)
				if (answer && typeof answer.error === 'string') throw networkError(!sent)
				handshaken = true
				socket.send(turnPayload(buildTurnFrames(turn, options.client)))
				sent = true
				continue
			}
			const frame = recordOf(signalled.frame)
			if (!frame) continue
			if (stopping && frame.type === 3) return
			switch (frame.type) {
				case 6:
					socket.send(encodeFrame(PONG_FRAME))
					break
				case 1: {
					if (frame.target !== 'update') break
					const args = Array.isArray(frame.arguments) ? frame.arguments : []
					for (const arg of args) {
						const added = composer.update(arg)
						if (composer.reasoningDelta) yield { type: 'reasoning', text: composer.reasoningDelta }
						if (added) yield { type: 'delta', text: added }
					}
					break
				}
				case 2: {
					const item = recordOf(frame.item)
					if (item) {
						composer.finish(item.messages)
						const throttling = recordOf(item.throttling)
						if (throttling) composer.noteThrottling(throttling)
						const used = throttling?.numUserMessagesInConversation
						if (typeof used === 'number') userMessages = used
					}
					ended = true
					yield { type: 'end', end: endOf(item, composer, userMessages) }
					return
				}
				case 3:
					if (typeof frame.error === 'string' && frame.error !== '') {
						if (!ended) {
							ended = true
							yield {
								type: 'end',
								end: { reading: composer.reading(), invokeFailed: true },
							}
						}
						return
					}
					if (!ended) throw networkError(!sent)
					return
				case 7:
					if (!ended) throw networkError(!sent)
					return
				default:
					break
			}
		}
	} finally {
		finish()
		if (stopTimer !== undefined) clearTimeout(stopTimer)
		signal?.removeEventListener('abort', onAbort)
		socket.close()
	}
}

function turnPayload(frames: unknown[]): string {
	return frames.map((frame) => encodeFrame(frame)).join('')
}

function endOf(
	item: Record<string, unknown> | undefined,
	composer: TurnComposer,
	userMessages: number | undefined,
): TurnEnd {
	const result = recordOf(item?.result)
	const metering = recordOf(item?.metering)
	const daily = metering?.TotalTurnUsageDaily
	return {
		reading: composer.reading(),
		...(result
			? {
					result: {
						...(text(result.value) !== undefined ? { value: text(result.value) as string } : {}),
						...(text(result.errorCode) !== undefined
							? { errorCode: text(result.errorCode) as string }
							: {}),
						...(text(result.message) !== undefined
							? { message: text(result.message) as string }
							: {}),
					},
				}
			: {}),
		...(text(item?.turnState) !== undefined ? { turnState: text(item?.turnState) as string } : {}),
		...(userMessages !== undefined ? { userMessages } : {}),
		...(typeof daily === 'number' ? { dailyTurnsRemaining: daily } : {}),
	}
}
