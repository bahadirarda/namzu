/**
 * A connection to a pointer server (Dexter-1), and the loop that plays one pointer step.
 *
 * The order is the Python client's (`vla_client/session.py`, `Connection` and `Play`): `config`
 * and a checked `server_config`, `view` → `view_set`, `warmup` → `warmup_done`, then for each
 * step `session_begin` → `session_ready`, an `instruction`, one `obs` per control tick with the
 * newest frame, rows played as they arrive, and `session_end` → `session_ended`.
 *
 * A step ends on the first button release, on the model's `complete` or `impossible`, after
 * its timeout (15 s unless given), after 10 s without an answer, on the caller's abort, when a
 * gesture has no input path, when a click would follow the last one within the double-click
 * interval, when the input path refuses or is unsure, or when the connection fails. Unlike the
 * Python client, `complete` and `impossible` end a step under either end rule. An input or a
 * frame that never settles does not hold a step past its limits.
 *
 * The server is not trusted. Actions are taken only in answer to a request this client posted,
 * any other message nobody waits for closes the connection, and no text the server chose ever
 * reaches an error message: errors use this file's own words. A message larger than
 * `SERVER_LIMITS.maxBytes` closes the connection with 1009, and no frame goes out that would
 * make a message larger than the server reads.
 *
 * A connection does not come back. Its close says whether a new one may serve, and
 * `PointerLink` (`link.ts`) opens that one.
 *
 * Nothing here opens a socket or sends input by itself: the WebSocket factory, the frames and
 * the gesture output are given, and so can the clock be, so a test drives every path without a
 * server, a screen or real time.
 */
import { performance } from 'node:perf_hooks'
import type { LiveInputOutcome } from '../live-input.js'
import {
	BUTTON_THRESHOLD,
	type DisplayPoint,
	type EndRule,
	type PlayerStop,
	type PointerGesture,
	StepPlayer,
	type UnsupportedGesture,
} from './player.js'
import {
	type ActionsMessage,
	CLIENT_LIMITS,
	POINTER_MODEL,
	type Platform,
	PointerProtocolError,
	type Rect,
	SERVER_LIMITS,
	type ServerConfig,
	type ServerMessage,
	configMessage,
	instructionMessage,
	keepaliveMessage,
	newSessionId,
	obsMessage,
	parseServerMessage,
	sessionBeginMessage,
	sessionEndMessage,
	viewMessage,
	warmupMessage,
} from './protocol.js'

// The Python client's waits (`vla_client/config.py:15-30`), in milliseconds.
export const CONNECT_MS = 10_000
export const HANDSHAKE_MS = 10_000
export const VIEW_MS = 60_000
export const WARMUP_MS = 300_000
export const SESSION_REPLY_MS = 60_000
/** `ANSWER_TIMEOUT_S`: a step with no actions for this long has failed. */
export const NO_ANSWER_MS = 10_000
/** The default and the longest pointer step (`dexter_client/config.py:9-10`). */
export const STEP_TIMEOUT_MS = 15_000
export const MAX_STEP_TIMEOUT_MS = 60_000
/**
 * How long the end of a step may take to be confirmed. The server confirms only once the model
 * call in flight is done (`dexter_server/session.py:405-412`), and this client allows such a
 * call `NO_ANSWER_MS`.
 */
export const SESSION_END_MS = NO_ANSWER_MS + 5_000
/** Frames waiting in the socket past this are dropped, like a full send queue in Python. */
export const MAX_BUFFERED_BYTES = 8 * 1024 * 1024
/** Two clicks closer than this would read as a double click (the macOS default interval). */
export const DOUBLE_CLICK_MS = 500
/** The longest press that is still a click: 3 rows at 30 Hz. Dexter's CLICK presses one row. */
export const MAX_PRESS_MS = 100
/** Steps waiting to play. The server answers each request once, and one request is out at a time. */
export const MAX_QUEUED_STEPS = 4
/**
 * The largest frame an `obs` or a `warmup` carries: the message then stays inside the server's
 * 16 MiB (`dexter_server/config.py`, `MAX_MESSAGE_BYTES`), which it closes on with 1009.
 */
export const MAX_FRAME_BYTES = CLIENT_LIMITS.maxBinBytes
/**
 * The closes after which a new connection may serve (`RECONNECTED_CLOSES`, `vla_protocol/config.py`):
 * a failed model call, a restart, a busy server, and 1006, which a socket reports for a drop with
 * no close frame, where the Python client has no code.
 */
export const RECONNECTED_CLOSES: ReadonlySet<number> = new Set([1006, 1008, 1011, 1012])
/** The close code for a message too large to read. */
const MESSAGE_TOO_BIG = 1009
/** Visible ASCII: what every HTTP stack carries in a header. The server compares the bytes. */
const BEARER_KEY = /^[\x21-\x7e]{1,512}$/

const OPEN = 1

/** The part of a WHATWG WebSocket this client uses. */
export interface PointerSocket {
	binaryType: string
	readonly readyState: number
	readonly bufferedAmount: number
	send(data: Uint8Array): void
	close(code?: number, reason?: string): void
	onopen: ((event: unknown) => void) | null
	onmessage: ((event: { readonly data: unknown }) => void) | null
	onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null
	onerror: ((event: unknown) => void) | null
}

export type PointerSocketFactory = (
	url: string,
	init: {
		readonly headers: Readonly<Record<string, string>>
		/**
		 * The largest message to read, `SERVER_LIMITS.maxBytes`. Give it to the socket (`ws`:
		 * `new WebSocket(url, { headers, maxPayload })`): it then refuses a larger message while
		 * reading it, and closes with 1009. A socket with no such limit, as the WHATWG one, reads
		 * the whole message first; this client refuses it then, and closes the same way.
		 */
		readonly maxPayload: number
	},
) => PointerSocket

export interface PointerClock {
	/** Monotonic milliseconds. */
	now(): number
	/** Resolves after `ms`, or as soon as `signal` aborts. Never rejects. */
	wait(ms: number, signal: AbortSignal): Promise<void>
}

/** A wait on the timer functions, which a test's fake timers drive. */
export function timerWait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve()
		const done = () => {
			clearTimeout(timer)
			signal.removeEventListener('abort', done)
			resolve()
		}
		const timer = setTimeout(done, Math.max(0, ms))
		signal.addEventListener('abort', done, { once: true })
	})
}

export const systemClock: PointerClock = { now: () => performance.now(), wait: timerWait }

export type PointerServerErrorCode =
	| 'address'
	| 'closed'
	| 'timeout'
	| 'aborted'
	| 'protocol'
	| 'model'
	| 'view_refused'
	| 'busy'
	| 'frame'

export class PointerServerError extends Error {
	override readonly name = 'PointerServerError'
	constructor(
		readonly code: PointerServerErrorCode,
		message: string,
		/** The code the socket closed with, for a connection that closed before it was open. */
		readonly closeCode?: number,
	) {
		super(message)
	}
}

/** How the server closed, in words (`vla_protocol/config.py`). */
const CLOSE_WORDS: Readonly<Record<number, string>> = {
	1006: 'the connection dropped',
	1008: 'another client is using the server',
	1009: 'a message was too large',
	1011: 'the model failed',
	1012: 'the server is restarting',
	4400: 'the server refused a message',
	4401: 'the server refused the key',
	4404: 'no pointer server at this path',
	4410: 'the server ended the session',
}

export interface CloseInfo {
	/** The code the socket closed with. Undefined when this client gave the connection up. */
	readonly code: number | undefined
	readonly reason: string
	/**
	 * Whether a new connection may serve: after one of `RECONNECTED_CLOSES`, and after a reply
	 * that never came or was stopped. Never after a message this client refused, a refused key,
	 * an ended server or the client's own `close`.
	 */
	readonly reconnects: boolean
}

/**
 * Only `ws://` on this computer, or `wss://`: a frame is a picture of the screen, and it never
 * crosses a network in clear text. The path is the server's only route, `/ws`, with no query,
 * fragment or credentials. The factory gets the parsed address, never the raw text.
 */
export function checkPointerAddress(url: string): URL {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		throw new PointerServerError('address', 'The pointer server address is not a URL.')
	}
	const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(parsed.hostname)
	if (parsed.protocol !== 'wss:' && !(parsed.protocol === 'ws:' && loopback))
		throw new PointerServerError('address', 'Use ws:// on this computer, or wss://.')
	if (parsed.href !== `${parsed.protocol}//${parsed.host}/ws`)
		throw new PointerServerError(
			'address',
			'The pointer server address ends in /ws, with nothing else.',
		)
	return parsed
}

export interface OpenPointerOptions {
	readonly url: string
	readonly socket: PointerSocketFactory
	/** Sent as `Authorization: Bearer`, when the server asks for one. Visible ASCII only. */
	readonly key?: string
	readonly packageVersion: string
	readonly platform?: Platform
	readonly clock?: PointerClock
	readonly signal?: AbortSignal
	/** Shared by the connections a link opens one after another. A new one when not given. */
	readonly input?: PointerInputState
}

/**
 * What the input path did last. A link gives the same one to each connection it opens, so a new
 * connection neither forgets the last click nor begins a step while an earlier input is out.
 */
export class PointerInputState {
	/** Clock time when the last click settled as sent or uncertain. */
	lastClickAt: number | undefined
	/** An input a stopped step left out. No step begins until it settles. */
	pending: Promise<void> | undefined
}

/** A frame of the capture rectangle as a JPEG, at one pixel per display point, with the virtual pointer drawn in. */
export type PointerFrames = (capture: Rect, signal: AbortSignal) => Promise<Uint8Array>

export interface PointerOutput {
	/** The virtual pointer now shows this point. Nothing reaches the system. */
	move(at: DisplayPoint): void
	/** One left click, or whole wheel lines, through the caller's guarded input path. */
	act(
		gesture: Exclude<PointerGesture, { kind: 'move' }>,
		signal: AbortSignal,
	): Promise<LiveInputOutcome>
}

export interface PointerStepOptions {
	/** One short line, such as `Click the "Apply" button`. */
	readonly instruction: string
	/** The rectangle `setView` was given. A press outside it ends the step. */
	readonly view: Rect
	/** The rectangle `setView` returned. */
	readonly capture: Rect
	readonly frames: PointerFrames
	readonly output: PointerOutput
	/** Where the virtual pointer is now. */
	readonly start: DisplayPoint
	readonly endRule?: EndRule
	readonly timeoutMs?: number
	/**
	 * The system's double-click interval. A click within it of the last click sent through the
	 * same input state, in this step or an earlier one, ends the step instead of going out.
	 */
	readonly doubleClickMs?: number
	readonly signal?: AbortSignal
}

interface StepCounts {
	/** Clicks the input path sent. */
	readonly clicks: number
	/** Wheel inputs the input path sent. */
	readonly scrolls: number
	/** Whether any input went out or may have. */
	readonly acted: boolean
	readonly ms: number
	/** Where the virtual pointer was last shown: the last point given to `move`, or the start. */
	readonly position: DisplayPoint
}

/** Why a step ended. */
export type PointerStepEnding =
	| { readonly how: 'released' | 'complete' | 'impossible' | 'timed_out' | 'stopped' | 'no_answer' }
	| { readonly how: 'unsupported'; readonly gesture: UnsupportedGesture; readonly at: DisplayPoint }
	| { readonly how: 'outside_view'; readonly at: DisplayPoint }
	| { readonly how: 'refused'; readonly cause: string }
	| { readonly how: 'uncertain' }
	| { readonly how: 'frame_failed'; readonly detail: string }
	| { readonly how: 'dropped'; readonly close: CloseInfo }
	| { readonly how: 'protocol'; readonly detail: string }

export type PointerStepEnd = StepCounts & PointerStepEnding

type Ending = PointerStepEnding

interface Progress {
	clicks: number
	scrolls: number
	uncertain: boolean
	position: DisplayPoint
}

interface Waiter {
	readonly accepts: (message: ServerMessage) => boolean
	readonly resolve: (message: ServerMessage) => void
	readonly reject: (error: Error) => void
}

/** Checked once, right after the handshake. Anything this client cannot play is refused. */
function refusalOf(config: ServerConfig): string | undefined {
	const { play, imageSchedule } = config
	if (config.model !== POINTER_MODEL) return `the server runs another model than ${POINTER_MODEL}`
	if (config.allowedFeatures.length)
		return 'the server granted features this client did not ask for'
	if (config.combine.name !== 'play_steps') return 'the server does not play steps'
	if (!imageSchedule.imageOnEveryCapture)
		return 'the server does not read an image of every capture'
	if (config.controlHz > 120) return 'the control rate is out of range'
	if (play.buttonThreshold !== BUTTON_THRESHOLD)
		return `the button threshold is not ${BUTTON_THRESHOLD}`
	if (!(play.cursorDeadzone >= 0 && play.cursorDeadzone < 1))
		return 'the cursor dead zone is out of range'
	if (!(play.scrollThreshold >= 0 && play.scrollThreshold <= 1))
		return 'the scroll threshold is out of range'
	if (!(play.scrollGain > 0 && play.scrollGain <= 10)) return 'the scroll gain is out of range'
	return undefined
}

function bytesOf(data: unknown): Uint8Array | undefined {
	if (data instanceof ArrayBuffer) return new Uint8Array(data)
	if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
	return undefined
}

/** A frame refused before it is read, with the close code it is refused with. */
interface Refusal {
	readonly detail: string
	readonly closeCode: number
}

/** The bytes of a binary frame no larger than the limit, or why it is refused. */
function frameOf(data: unknown): Uint8Array | Refusal {
	const bytes = bytesOf(data)
	if (!bytes) return { detail: 'the server sent a text frame', closeCode: 1000 }
	if (bytes.byteLength > SERVER_LIMITS.maxBytes)
		return {
			detail: `a message is larger than ${SERVER_LIMITS.maxBytes} bytes`,
			closeCode: MESSAGE_TOO_BIG,
		}
	return bytes
}

/** The words of the close codes this client knows. A server's own close text is never shown. */
function closeWords(code: number): string {
	if (!Number.isSafeInteger(code)) return 'the connection closed'
	return CLOSE_WORDS[code] ?? `the connection closed with code ${code}`
}

function isJpeg(frame: unknown): frame is Uint8Array {
	return (
		frame instanceof Uint8Array && frame.byteLength > 4 && frame[0] === 0xff && frame[1] === 0xd8
	)
}

const quiet = () => undefined

/**
 * Handlers that do nothing, never `null`: a `ws` socket left with no error listener takes the
 * process down with its next error, which a server can send at will.
 */
function detach(socket: PointerSocket): void {
	socket.onopen = quiet
	socket.onmessage = quiet
	socket.onclose = quiet
	socket.onerror = quiet
}

/**
 * Closes with `code`, or with 1000 on a socket that does not send it: a WHATWG socket throws for
 * any code but 1000 and 3000 to 4999, so 1009 goes out only through one such as `ws`.
 */
function closeQuietly(socket: PointerSocket, reason: string, code = 1000): void {
	for (const each of code === 1000 ? [1000] : [code, 1000]) {
		try {
			socket.close(each, reason)
			return
		} catch {
			// Already closing, or a code this socket does not send.
		}
	}
}

/** The promise's value, or `undefined` if the signal aborts first. Rejects when the promise does. */
export function untilAborted<T>(
	promise: Promise<T>,
	signal: AbortSignal,
): Promise<{ readonly value: T } | undefined> {
	if (signal.aborted) return Promise.resolve(undefined)
	return new Promise((resolve, reject) => {
		const aborted = () => resolve(undefined)
		signal.addEventListener('abort', aborted, { once: true })
		promise.then(
			(value) => {
				signal.removeEventListener('abort', aborted)
				resolve({ value })
			},
			(error: unknown) => {
				signal.removeEventListener('abort', aborted)
				reject(error)
			},
		)
	})
}

export class PointerConnection {
	private settleClosed: (info: CloseInfo) => void = quiet
	private readonly closing = new Promise<CloseInfo>((resolve) => {
		this.settleClosed = resolve
	})
	private readonly waiters = new Set<Waiter>()
	private actions: ActionsMessage[] = []
	private current: string | undefined
	/** Frames of the requests posted in this step that no step has answered yet, oldest first. */
	private outstanding: number[] = []
	/** The last frame an observation was posted for, in this step. */
	private lastObsFrame = -1
	/** Steps stopped before their `session_ready`, whose late answer is let pass. */
	private readonly ending = new Set<string>()
	private readonly onDrop = new Set<() => void>()
	private closedWith: CloseInfo | undefined
	private stepping = false
	/** The wait for the last step's `session_ended`. The next step begins after it. */
	private pendingEnd: Promise<void> | undefined

	private constructor(
		private readonly socket: PointerSocket,
		private readonly clock: PointerClock,
		private readonly input: PointerInputState,
		readonly config: ServerConfig,
	) {}

	/** Opens the socket, sends `config` and checks `server_config`. */
	static async open(options: OpenPointerOptions): Promise<PointerConnection> {
		const address = checkPointerAddress(options.url)
		const key = options.key
		if (key !== undefined && !BEARER_KEY.test(key))
			throw new PointerServerError('address', 'The pointer server key is not visible ASCII text.')
		// Encoded before any socket: a value the codec refuses rejects here, never in a callback.
		const config = configMessage(options.packageVersion, options.platform ?? 'macos')
		if (options.signal?.aborted)
			throw new PointerServerError('aborted', 'The connection was stopped.')
		const clock = options.clock ?? systemClock
		const socket = options.socket(address.href, {
			headers: key === undefined ? {} : { authorization: `Bearer ${key}` },
			maxPayload: SERVER_LIMITS.maxBytes,
		})
		socket.binaryType = 'arraybuffer'
		socket.onerror = quiet
		const first = await new Promise<ServerConfig>((resolve, reject) => {
			const stop = new AbortController()
			const finish = (outcome: { readonly error: Error } | { readonly config: ServerConfig }) => {
				if (stop.signal.aborted) return
				stop.abort()
				options.signal?.removeEventListener('abort', aborted)
				detach(socket)
				if ('error' in outcome) {
					closeQuietly(socket, 'closed by the client')
					reject(outcome.error)
				} else resolve(outcome.config)
			}
			const aborted = () =>
				finish({ error: new PointerServerError('aborted', 'The connection was stopped.') })
			options.signal?.addEventListener('abort', aborted, { once: true })
			let opened = false
			void clock.wait(CONNECT_MS, stop.signal).then(() => {
				if (!opened)
					finish({ error: new PointerServerError('timeout', 'The pointer server did not answer.') })
			})
			socket.onopen = () => {
				opened = true
				void clock.wait(HANDSHAKE_MS, stop.signal).then(() =>
					finish({
						error: new PointerServerError('timeout', 'The pointer server sent no server_config.'),
					}),
				)
				try {
					socket.send(config)
				} catch {
					finish({ error: new PointerServerError('closed', 'The config could not be sent.') })
				}
			}
			socket.onmessage = (event) => {
				try {
					const data = frameOf(event.data)
					if (!(data instanceof Uint8Array)) {
						closeQuietly(socket, 'refused a message', data.closeCode)
						throw new PointerProtocolError(data.detail)
					}
					const message = parseServerMessage(data)
					if (message.type !== 'server_config')
						throw new PointerProtocolError(`expected server_config, got ${message.type}`)
					const refusal = refusalOf(message.config)
					if (refusal) finish({ error: new PointerServerError('model', `Refused: ${refusal}.`) })
					else finish({ config: message.config })
				} catch (error) {
					const detail =
						error instanceof PointerProtocolError ? error.message : 'the server sent a bad message'
					finish({ error: new PointerServerError('protocol', detail) })
				}
			}
			socket.onclose = (event) => {
				const code = event.code
				finish({
					error: new PointerServerError(code === 1008 ? 'busy' : 'closed', closeWords(code), code),
				})
			}
		})
		const connection = new PointerConnection(
			socket,
			clock,
			options.input ?? new PointerInputState(),
			first,
		)
		connection.listen()
		return connection
	}

	/** Why the connection is closed, once it is. */
	get closed(): CloseInfo | undefined {
		return this.closedWith
	}

	/** Resolves once the connection is closed, with why. Never rejects. */
	whenClosed(): Promise<CloseInfo> {
		return this.closing
	}

	private listen(): void {
		this.socket.onmessage = (event) => {
			try {
				const data = frameOf(event.data)
				if (data instanceof Uint8Array) this.route(parseServerMessage(data))
				else this.fail(data.detail, data.closeCode)
			} catch (error) {
				this.fail(
					error instanceof PointerProtocolError ? error.message : 'a message could not be read',
				)
			}
		}
		this.socket.onclose = (event) => {
			const code = event.code
			this.finish({ code, reason: closeWords(code), reconnects: RECONNECTED_CLOSES.has(code) })
		}
		this.socket.onerror = quiet
	}

	private route(message: ServerMessage): void {
		switch (message.type) {
			case 'keepalive':
			case 'obs_ack':
				return
			case 'actions':
				this.takeActions(message)
				return
			case 'session_ready':
				// The answer to a begin whose step was stopped before it came.
				if (this.ending.has(message.sessionId)) return
				break
			case 'session_ended':
				this.ending.delete(message.sessionId)
				break
		}
		// Every other message answers a request this client is waiting on, or it is refused.
		const waiter = [...this.waiters].find((candidate) => candidate.accepts(message))
		if (waiter) {
			this.waiters.delete(waiter)
			waiter.resolve(message)
		} else this.fail(`an unexpected ${message.type}`)
	}

	/**
	 * Rows for a step that is over, or for another session, are dropped (`route_actions`). The
	 * rest must answer a request this client posted, once, and read a frame it sent since.
	 */
	private takeActions(message: ActionsMessage): void {
		if (message.sessionId !== this.current) return
		const asked = this.outstanding[0]
		if (message.stepStatus === undefined) this.fail('actions carry no step status')
		else if (
			asked === undefined ||
			message.readFrameId < asked ||
			message.readFrameId > this.lastObsFrame
		)
			this.fail('actions nobody asked for')
		else if (this.actions.length >= MAX_QUEUED_STEPS) this.fail('too many steps at once')
		else {
			this.outstanding.shift()
			this.actions.push(message)
		}
	}

	private fail(reason: string, closeCode = 1000): void {
		if (this.closedWith) return
		closeQuietly(this.socket, 'protocol error', closeCode)
		this.finish({
			code: undefined,
			reason: `the server sent a bad message: ${reason}`,
			reconnects: false,
		})
	}

	/**
	 * Gives the connection up for a reply that never came or was stopped. The server is owed
	 * nothing it could tell from a new connection's requests, so a new one may serve.
	 */
	private abandon(reason: string): void {
		if (this.closedWith) return
		closeQuietly(this.socket, 'closed by the client')
		this.finish({ code: undefined, reason, reconnects: true })
	}

	private finish(info: CloseInfo): void {
		if (this.closedWith) return
		this.closedWith = info
		detach(this.socket)
		const error = new PointerServerError('closed', info.reason)
		for (const waiter of [...this.waiters]) waiter.reject(error)
		this.waiters.clear()
		for (const drop of [...this.onDrop]) drop()
		this.settleClosed(info)
	}

	close(): void {
		if (this.closedWith) return
		closeQuietly(this.socket, 'closed by the client')
		this.finish({ code: 1000, reason: 'closed by the client', reconnects: false })
	}

	private send(data: Uint8Array): void {
		if (this.closedWith) throw new PointerServerError('closed', this.closedWith.reason)
		if (this.socket.readyState !== OPEN)
			throw new PointerServerError('closed', 'the socket is not open')
		this.socket.send(data)
	}

	/**
	 * The reply to the request just sent. Any other message in its place is refused. A wait that
	 * is stopped or runs out gives the connection up: the reply is still owed, and nothing could
	 * tell it from the reply to the next request.
	 */
	private async expect<T extends ServerMessage['type']>(
		types: readonly T[],
		what: string,
		ms: number,
		signal?: AbortSignal,
	): Promise<Extract<ServerMessage, { type: T }>> {
		type Reply = Extract<ServerMessage, { type: T }>
		const fits = (message: ServerMessage): message is Reply =>
			(types as readonly string[]).includes(message.type)
		try {
			return await this.await(fits, what, ms, signal)
		} catch (error) {
			if (error instanceof PointerServerError && error.code === 'aborted')
				this.abandon(`a wait for ${what} was stopped`)
			else if (error instanceof PointerServerError && error.code === 'timeout')
				this.abandon(`no ${what} in time`)
			throw error
		}
	}

	private await<R extends ServerMessage>(
		accepts: (message: ServerMessage) => message is R,
		what: string,
		ms: number,
		signal?: AbortSignal,
	): Promise<R> {
		if (this.closedWith)
			return Promise.reject(new PointerServerError('closed', this.closedWith.reason))
		if (signal?.aborted) return Promise.reject(new PointerServerError('aborted', 'Stopped.'))
		return new Promise<R>((resolve, reject) => {
			const stop = new AbortController()
			const settle = () => {
				stop.abort()
				signal?.removeEventListener('abort', aborted)
				this.waiters.delete(waiter)
			}
			const waiter: Waiter = {
				accepts,
				resolve: (message) => {
					settle()
					resolve(message as R)
				},
				reject: (error) => {
					settle()
					reject(error)
				},
			}
			const aborted = () => waiter.reject(new PointerServerError('aborted', 'Stopped.'))
			signal?.addEventListener('abort', aborted, { once: true })
			this.waiters.add(waiter)
			void this.clock.wait(ms, stop.signal).then(() => {
				if (!stop.signal.aborted)
					waiter.reject(new PointerServerError('timeout', `No ${what} in time.`))
			})
		})
	}

	/**
	 * Asks for a view of the display. Returns the capture rectangle the server fitted, inside the
	 * display. A wanted view outside the display is refused before anything is sent, as the
	 * Python client's `require_inside` does. Stopping it ends the connection.
	 */
	async setView(display: Rect, wanted: Rect, signal?: AbortSignal): Promise<Rect> {
		if (!inside(wanted, display)) throw new RangeError('the wanted view lies outside the display')
		this.send(viewMessage(display, wanted))
		const reply = await this.expect(['view_set', 'view_refused'], 'view_set', VIEW_MS, signal)
		if (reply.type === 'view_refused')
			throw new PointerServerError('view_refused', 'The server refused the view.')
		if (!inside(reply.capture, display)) {
			this.fail('the capture is outside the display')
			throw new PointerServerError('protocol', 'The server fitted a capture outside the display.')
		}
		return reply.capture
	}

	/** Sends one frame of the capture size. The first at a size runs the model once. Stopping it ends the connection. */
	async warmUp(jpeg: Uint8Array, signal?: AbortSignal): Promise<void> {
		if (!isJpeg(jpeg)) throw new PointerServerError('frame', 'A warm-up frame is a JPEG.')
		if (jpeg.byteLength > MAX_FRAME_BYTES)
			throw new PointerServerError('frame', 'The warm-up frame is larger than the server reads.')
		this.send(warmupMessage(jpeg))
		await this.expect(['warmup_done'], 'warmup_done', WARMUP_MS, signal)
	}

	/** Keeps an idle server from stopping. */
	keepalive(): void {
		this.send(keepaliveMessage())
	}

	/**
	 * Plays one pointer step. Resolves with how it ended, as soon as `session_end` is sent: the
	 * server's confirmation is awaited behind it, for up to `SESSION_END_MS`, and the next step
	 * begins only after it. A connection whose end is never confirmed is closed. Rejects only for
	 * a step that never began.
	 */
	async runStep(options: PointerStepOptions): Promise<PointerStepEnd> {
		const timeoutMs = options.timeoutMs ?? STEP_TIMEOUT_MS
		if (!(timeoutMs > 0 && timeoutMs <= MAX_STEP_TIMEOUT_MS))
			throw new RangeError(
				`a step times out after more than 0 and at most ${MAX_STEP_TIMEOUT_MS} ms`,
			)
		const doubleClickMs = options.doubleClickMs ?? DOUBLE_CLICK_MS
		if (!(doubleClickMs >= 0 && doubleClickMs <= 5_000))
			throw new RangeError('the double-click interval is from 0 to 5000 ms')
		if (this.stepping) throw new PointerServerError('busy', 'A pointer step is already playing.')
		if (this.input.pending)
			throw new PointerServerError('busy', 'An input of an earlier step has not finished.')
		if (options.signal?.aborted)
			throw new PointerServerError('aborted', 'Stopped before the step began.')
		const hz = this.config.controlHz
		const player = new StepPlayer({
			capture: options.capture,
			view: options.view,
			play: this.config.play,
			requestStride: this.config.imageSchedule.requestStride,
			endRule: options.endRule ?? 'release',
			start: options.start,
			maxPressRows: Math.max(1, Math.ceil((MAX_PRESS_MS * hz) / 1000)),
		})
		const id = newSessionId()
		// Refuses a bad instruction before anything is sent.
		const instruction = instructionMessage(id, options.instruction, 0)
		this.stepping = true
		try {
			await this.endOfLastStep(options.signal)
			if (this.closedWith) throw new PointerServerError('closed', this.closedWith.reason)
			if (options.signal?.aborted)
				throw new PointerServerError('aborted', 'Stopped before the step began.')
		} catch (error) {
			this.stepping = false
			throw error
		}
		return this.playStep(id, instruction, player, options, timeoutMs, doubleClickMs)
	}

	private async endOfLastStep(signal: AbortSignal | undefined): Promise<void> {
		const pending = this.pendingEnd
		if (!pending) return
		if (!signal) return pending
		if (!(await untilAborted(pending, signal)))
			throw new PointerServerError('aborted', 'Stopped before the step began.')
	}

	private async playStep(
		id: string,
		instruction: Uint8Array,
		player: StepPlayer,
		options: PointerStepOptions,
		timeoutMs: number,
		doubleClickMs: number,
	): Promise<PointerStepEnd> {
		this.actions = []
		this.outstanding = []
		this.lastObsFrame = -1
		this.current = id
		const started = this.clock.now()
		const step = new AbortController()
		const outer = options.signal
		const stopStep = () => step.abort()
		outer?.addEventListener('abort', stopStep, { once: true })
		this.onDrop.add(stopStep)
		void this.clock.wait(timeoutMs, step.signal).then(stopStep)
		const cleanUp = () => {
			step.abort()
			outer?.removeEventListener('abort', stopStep)
			this.onDrop.delete(stopStep)
		}
		const progress: Progress = { clicks: 0, scrolls: 0, uncertain: false, position: options.start }
		let ending: Ending | undefined
		try {
			this.send(sessionBeginMessage(id))
		} catch (error) {
			cleanUp()
			this.current = undefined
			this.stepping = false
			throw error
		}
		try {
			await this.await(
				(m): m is Extract<ServerMessage, { type: 'session_ready' }> =>
					m.type === 'session_ready' && m.sessionId === id,
				'session_ready',
				Math.min(SESSION_REPLY_MS, started + timeoutMs - this.clock.now()),
				step.signal,
			)
			this.send(instruction)
			ending = await this.play(player, options, step.signal, progress, doubleClickMs)
		} catch (error) {
			ending = this.whyStopped(outer, started, timeoutMs, error)
		}
		ending ??= this.whyStopped(outer, started, timeoutMs)
		cleanUp()
		const result: PointerStepEnd = {
			...ending,
			clicks: progress.clicks,
			scrolls: progress.scrolls,
			acted: progress.uncertain || progress.clicks + progress.scrolls > 0,
			ms: Math.round(this.clock.now() - started),
			position: progress.position,
		}
		this.endSession(id)
		this.stepping = false
		return result
	}

	private whyStopped(
		outer: AbortSignal | undefined,
		started: number,
		timeoutMs: number,
		error?: unknown,
	): Ending {
		const closed = this.closedWith
		// This client's own close, for a message it refused.
		if (closed && closed.code === undefined && !closed.reconnects)
			return { how: 'protocol', detail: closed.reason }
		if (closed) return { how: 'dropped', close: closed }
		if (outer?.aborted) return { how: 'stopped' }
		if (this.clock.now() - started >= timeoutMs) return { how: 'timed_out' }
		if (error instanceof PointerServerError && error.code === 'timeout') return { how: 'no_answer' }
		return { how: 'protocol', detail: error instanceof Error ? error.message : 'the step failed' }
	}

	/** `Play.run_frames` and `play_frame`, `session.py:1364` and `:1377`. */
	private async play(
		player: StepPlayer,
		options: PointerStepOptions,
		signal: AbortSignal,
		progress: Progress,
		doubleClickMs: number,
	): Promise<Ending | undefined> {
		const hz = this.config.controlHz
		const id = this.current as string
		const start = this.clock.now()
		let lastAnswer = start
		let last = -1
		let endingFrame: number | undefined
		let endingHow: 'complete' | 'impossible' | undefined
		while (!signal.aborted) {
			// `LiveClock.frame_at`, `session.py:96`, in whole milliseconds so no frame is lost to rounding.
			const frame = Math.floor(((this.clock.now() - start) * hz) / 1000)
			if (frame > last) {
				last = frame
				// Take the steps that arrived.
				for (const message of this.actions.splice(0)) {
					lastAnswer = this.clock.now()
					const taken = player.take(message, frame)
					if ('kind' in taken) return this.stopOf(taken)
					if (endingHow === undefined && message.stepStatus !== 'none') {
						endingHow = message.stepStatus as 'complete' | 'impossible'
						endingFrame = taken.end
						player.endRequests()
					}
				}
				for (const gesture of player.tick(frame)) {
					if (gesture.kind === 'move') {
						options.output.move(gesture.at)
						progress.position = gesture.at
						continue
					}
					const outcome = await this.act(gesture, options.output, signal, progress, doubleClickMs)
					if (outcome !== 'sent') return outcome
				}
				if (player.stop) return this.stopOf(player.stop)
				// Read again: the frame is taken now, after any input this tick sent.
				const t = (this.clock.now() - start) / 1000
				let taken: { readonly value: unknown } | undefined
				try {
					const frames = Promise.resolve().then(() => options.frames(options.capture, signal))
					taken = await untilAborted<unknown>(frames, signal)
				} catch (error) {
					if (signal.aborted) return undefined
					return {
						how: 'frame_failed',
						detail: error instanceof Error ? error.message : 'no frame',
					}
				}
				if (!taken) return undefined
				const jpeg = taken.value
				if (!isJpeg(jpeg)) return { how: 'frame_failed', detail: 'the frame is not a JPEG' }
				if (jpeg.byteLength > MAX_FRAME_BYTES)
					return { how: 'frame_failed', detail: 'the frame is larger than the server reads' }
				const sample = player.observe(frame)
				const posted = this.sendObs(obsMessage(id, jpeg, sample.state, frame, t, sample.request))
				if (posted) {
					this.lastObsFrame = frame
					if (sample.request) this.outstanding.push(frame)
				} else if (sample.request) player.requestDropped(frame)
				// `Play.due_end`, `session.py:1427`.
				if (player.released) return { how: 'released' }
				if (endingHow && endingFrame !== undefined && frame + 1 >= endingFrame)
					return { how: endingHow }
				if (this.clock.now() - lastAnswer >= NO_ANSWER_MS) return { how: 'no_answer' }
			}
			const next = start + ((last + 1) * 1000) / hz
			await this.clock.wait(Math.max(1, Math.ceil(next - this.clock.now())), signal)
		}
		return undefined
	}

	/**
	 * Sends one click or wheel input. `undefined` means the step was stopped, perhaps while the
	 * input was out: that input may still go out, so it counts as acted, and no step starts
	 * until it settles.
	 */
	private async act(
		gesture: Exclude<PointerGesture, { kind: 'move' }>,
		output: PointerOutput,
		signal: AbortSignal,
		progress: Progress,
		doubleClickMs: number,
	): Promise<'sent' | Ending | undefined> {
		if (signal.aborted) return undefined
		const click = gesture.kind === 'click'
		const lastClickAt = this.input.lastClickAt
		if (click && lastClickAt !== undefined && this.clock.now() - lastClickAt < doubleClickMs)
			return { how: 'unsupported', gesture: 'double_click', at: gesture.at }
		let refusedCause = 'refused'
		const input: Promise<LiveInputOutcome['status'] | 'refused'> = Promise.resolve()
			.then(() => output.act(gesture, signal))
			.then((outcome) => {
				const status = (outcome as { status?: unknown } | undefined)?.status
				if (status === 'refused') {
					refusedCause = String((outcome as { cause?: unknown }).cause ?? 'refused')
					return 'refused'
				}
				return status === 'sent' ? 'sent' : 'uncertain'
			})
			// A throw says nothing about whether the input went out.
			.catch(() => 'uncertain' as const)
		const stamp = (status: string) => {
			if (click && status !== 'refused') this.input.lastClickAt = this.clock.now()
		}
		const done = await untilAborted(input, signal)
		if (!done) {
			progress.uncertain = true
			if (click) this.input.lastClickAt = this.clock.now()
			const pending: Promise<void> = input.then(stamp).then(() => {
				if (this.input.pending === pending) this.input.pending = undefined
			})
			this.input.pending = pending
			return undefined
		}
		stamp(done.value)
		if (done.value === 'refused') return { how: 'refused', cause: refusedCause }
		if (done.value === 'uncertain') {
			progress.uncertain = true
			return { how: 'uncertain' }
		}
		if (click) progress.clicks++
		else progress.scrolls++
		return 'sent'
	}

	private stopOf(stop: PlayerStop): Ending {
		return stop.kind === 'unsupported'
			? { how: 'unsupported', gesture: stop.gesture, at: stop.at }
			: { how: 'outside_view', at: stop.at }
	}

	/** An observation the socket cannot take now is dropped, as Python drops one on a full queue. */
	private sendObs(data: Uint8Array): boolean {
		if (this.closedWith || this.socket.readyState !== OPEN) return false
		if (this.socket.bufferedAmount > MAX_BUFFERED_BYTES) return false
		this.socket.send(data)
		return true
	}

	/** Sends `session_end` and keeps the wait for its confirmation behind the next step. */
	private endSession(id: string): void {
		this.actions = []
		this.outstanding = []
		this.current = undefined
		if (this.closedWith) return
		this.ending.add(id)
		try {
			this.send(sessionEndMessage(id))
		} catch {
			this.abandon('session_end could not be sent')
			return
		}
		const confirmed = this.await(
			(m): m is Extract<ServerMessage, { type: 'session_ended' }> =>
				m.type === 'session_ended' && m.sessionId === id,
			'session_ended',
			SESSION_END_MS,
		)
		const pending: Promise<void> = confirmed.then(
			() => {
				if (this.pendingEnd === pending) this.pendingEnd = undefined
			},
			() => {
				// Never confirmed, or the connection is gone: its sessions can no longer be told apart.
				// A new connection may serve, as the Python client makes one (`end_remote`).
				if (this.pendingEnd === pending) this.pendingEnd = undefined
				this.abandon('no session_ended in time')
			},
		)
		this.pendingEnd = pending
	}
}

export function inside(rect: Rect, display: Rect): boolean {
	return (
		rect.x >= display.x &&
		rect.y >= display.y &&
		rect.x + rect.w <= display.x + display.w &&
		rect.y + rect.h <= display.y + display.h
	)
}
