/**
 * A stand-in for Microsoft 365 Copilot's chat service: an RFC 6455 server on an ephemeral loopback
 * port, written with `node:http` and `node:crypto` only, speaking the SignalR JSON layer on top.
 * It never reaches Microsoft. It records every upgrade (path, query, headers) and every frame the
 * client sends, and plays a script for each turn.
 */

import { createHash } from 'node:crypto'
import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const RS = '\u001e'

export interface UpgradeRecord {
	readonly path: string
	readonly query: URLSearchParams
	readonly headers: IncomingMessage['headers']
}

/** What the fake service does after the client sent its chat and Metrics frames. */
export interface TurnScript {
	/** Frames to send, each as its own socket message. */
	readonly frames?: readonly unknown[]
	/** Several frames in one socket message. */
	readonly together?: readonly unknown[]
	/** The handshake answer. Default `{}`. `none` never answers. */
	readonly handshake?: 'ok' | 'error' | 'none' | 'not-an-object'
	/** After the frames: keep the socket open (default closes it). */
	readonly hold?: boolean
	/** Close the socket right after the upgrade, before any handshake. */
	readonly closeAtOnce?: boolean
	/** Called with the parsed client frames of the chat message. */
	readonly onChat?: (frames: readonly Record<string, unknown>[]) => void
	/** Answer a stop frame with a completion frame and close. */
	readonly ackStop?: boolean
}

export interface FakeHub {
	readonly origin: string
	readonly upgrades: UpgradeRecord[]
	/** The frames each connection received, in order, parsed. */
	readonly received: Record<string, unknown>[][]
	/** Resolves when the client has closed connection `index` (everything it sent has been read). */
	closed(index: number): Promise<void>
	/** Scripts are used one per connection, the last one repeats. */
	script(...turns: TurnScript[]): void
	close(): Promise<void>
}

function encode(text: string): Buffer {
	const payload = Buffer.from(text, 'utf8')
	const length = payload.length
	let header: Buffer
	if (length < 126) header = Buffer.from([0x81, length])
	else if (length < 65536) {
		header = Buffer.alloc(4)
		header[0] = 0x81
		header[1] = 126
		header.writeUInt16BE(length, 2)
	} else {
		header = Buffer.alloc(10)
		header[0] = 0x81
		header[1] = 127
		header.writeBigUInt64BE(BigInt(length), 2)
	}
	return Buffer.concat([header, payload])
}

interface Decoded {
	readonly opcode: number
	readonly payload: Buffer
}

function decodeFrames(state: { buffer: Buffer }): Decoded[] {
	const out: Decoded[] = []
	for (;;) {
		const b = state.buffer
		if (b.length < 2) break
		const opcode = (b[0] as number) & 0x0f
		const masked = ((b[1] as number) & 0x80) !== 0
		let length = (b[1] as number) & 0x7f
		let offset = 2
		if (length === 126) {
			if (b.length < 4) break
			length = b.readUInt16BE(2)
			offset = 4
		} else if (length === 127) {
			if (b.length < 10) break
			length = Number(b.readBigUInt64BE(2))
			offset = 10
		}
		const maskLength = masked ? 4 : 0
		if (b.length < offset + maskLength + length) break
		const mask = masked ? b.subarray(offset, offset + 4) : undefined
		const payload = Buffer.from(b.subarray(offset + maskLength, offset + maskLength + length))
		if (mask)
			for (let i = 0; i < payload.length; i++)
				payload[i] = (payload[i] as number) ^ (mask[i % 4] as number)
		out.push({ opcode, payload })
		state.buffer = b.subarray(offset + maskLength + length)
	}
	return out
}

export async function startFakeHub(...initial: TurnScript[]): Promise<FakeHub> {
	const upgrades: UpgradeRecord[] = []
	const received: Record<string, unknown>[][] = []
	let scripts: TurnScript[] = initial.length ? initial : [{ frames: [] }]
	let connections = 0
	const sockets = new Set<Duplex>()
	const closes: Promise<void>[] = []

	const server: Server = createServer((_req, res) => {
		res.statusCode = 426
		res.end()
	})
	server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
		const key = req.headers['sec-websocket-key']
		const url = new URL(req.url ?? '/', 'http://127.0.0.1')
		upgrades.push({ path: url.pathname, query: url.searchParams, headers: req.headers })
		const index = connections++
		const script = scripts[Math.min(index, scripts.length - 1)] as TurnScript
		const log: Record<string, unknown>[] = []
		received.push(log)
		sockets.add(socket)
		closes[index] = new Promise<void>((resolve) =>
			socket.on('close', () => {
				sockets.delete(socket)
				resolve()
			}),
		)
		socket.on('error', () => {})
		const accept = createHash('sha1')
			.update(`${String(key)}${GUID}`)
			.digest('base64')
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
		)
		const send = (text: string) => socket.write(encode(text))
		const sendFrame = (frame: unknown) => send(JSON.stringify(frame) + RS)
		if (script.closeAtOnce) {
			socket.end()
			return
		}
		const state = { buffer: Buffer.alloc(0) }
		let chatSeen = false
		socket.on('data', (chunk: Buffer) => {
			state.buffer = Buffer.concat([state.buffer, chunk])
			for (const { opcode, payload } of decodeFrames(state)) {
				if (opcode === 8) {
					socket.end()
					return
				}
				if (opcode === 9) continue
				if (opcode !== 1) continue
				const frames = payload
					.toString('utf8')
					.split(RS)
					.filter((part) => part !== '')
					.map((part) => JSON.parse(part) as Record<string, unknown>)
				for (const frame of frames) log.push(frame)
				if (frames[0]?.protocol === 'json') {
					const handshake = script.handshake ?? 'ok'
					if (handshake === 'ok') send(`{}${RS}`)
					else if (handshake === 'error') send(`${JSON.stringify({ error: 'nope' })}${RS}`)
					else if (handshake === 'not-an-object') send(`[]${RS}`)
					continue
				}
				if (frames.some((frame) => frame.target === 'stop')) {
					if (script.ackStop) {
						sendFrame({ type: 3, invocationId: '1' })
						socket.end()
					}
					continue
				}
				if (!chatSeen && frames.some((frame) => frame.target === 'Metrics')) {
					chatSeen = true
					script.onChat?.(frames)
					for (const frame of script.frames ?? []) sendFrame(frame)
					if (script.together)
						send(script.together.map((frame) => JSON.stringify(frame) + RS).join(''))
					if (!script.hold) socket.end()
				}
			}
		})
	})
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	const port = (server.address() as AddressInfo).port
	return {
		origin: `ws://127.0.0.1:${port}`,
		upgrades,
		received,
		closed: (index) => closes[index] ?? Promise.resolve(),
		script: (...turns) => {
			scripts = turns
			connections = 0
		},
		close: async () => {
			for (const socket of sockets) socket.destroy()
			await new Promise<void>((resolve) => server.close(() => resolve()))
		},
	}
}

/** Frame builders for the shapes the service sends. */
export const hubFrames = {
	update: (...args: unknown[]) => ({ type: 1, target: 'update', arguments: args }),
	snapshot: (messageId: string, text: string, extra: Record<string, unknown> = {}) => ({
		messages: [{ author: 'bot', messageId, text, ...extra }],
		cursor: { j: `$['${messageId}'].adaptiveCards[0].body[0].text`, p: -1 },
	}),
	delta: (text: string) => ({ writeAtCursor: text, streamingMode: 'Delta' }),
	final: (item: Record<string, unknown> = {}) => ({
		type: 2,
		invocationId: '0',
		item: { result: { value: 'Success' }, turnState: 'Completed', ...item },
	}),
	completion: () => ({ type: 3, invocationId: '0' }),
	ping: () => ({ type: 6 }),
}
