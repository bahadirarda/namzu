import { lookup } from 'node:dns/promises'
import { existsSync, readFileSync } from 'node:fs'
import { type Socket, connect } from 'node:net'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'

/**
 * A minimal X11 client: enough of the core protocol to connect, authenticate
 * and read the pixels of a window (GetImage). It speaks to the X server over
 * its own socket, so a screenshot needs no helper program.
 */

export class X11Error extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'X11Error'
	}
}

export interface X11Target {
	readonly kind: 'unix' | 'tcp'
	readonly path?: string
	readonly host?: string
	readonly port?: number
	readonly display: number
	readonly screen: number
}

/** Parse a DISPLAY value such as `:0`, `:1.0`, `unix:0` or `host:2`. */
export function parseDisplay(value: string | undefined): X11Target {
	const text = (value ?? '').trim()
	const match = /^(.*):(\d+)(?:\.(\d+))?$/.exec(text)
	if (!match) throw new X11Error(`DISPLAY is not set to an X display (got "${text}")`)
	const host = match[1] ?? ''
	const display = Number(match[2])
	const screen = Number(match[3] ?? 0)
	if (host === '' || host === 'unix') {
		return { kind: 'unix', path: `/tmp/.X11-unix/X${display}`, display, screen }
	}
	return { kind: 'tcp', host, port: 6000 + display, display, screen }
}

export interface XAuthEntry {
	readonly family: number
	readonly address: string
	/** The address as stored: raw bytes for the internet families. */
	readonly addressBytes: Buffer
	readonly number: string
	readonly name: string
	readonly data: Buffer
}

/** Entries of an Xauthority file (big-endian records). */
export function parseXauthority(file: Buffer): XAuthEntry[] {
	const entries: XAuthEntry[] = []
	let at = 0
	const str = (): Buffer | undefined => {
		if (at + 2 > file.length) return undefined
		const len = file.readUInt16BE(at)
		at += 2
		if (at + len > file.length) return undefined
		const out = file.subarray(at, at + len)
		at += len
		return out
	}
	while (at + 2 <= file.length) {
		const family = file.readUInt16BE(at)
		at += 2
		const address = str()
		const number = str()
		const name = str()
		const data = str()
		if (!address || !number || !name || !data) break
		entries.push({
			family,
			address: address.toString('latin1'),
			addressBytes: Buffer.from(address),
			number: number.toString('latin1'),
			name: name.toString('latin1'),
			data: Buffer.from(data),
		})
	}
	return entries
}

const FAMILY_LOCAL = 256
const FAMILY_WILD = 65535
const FAMILY_INTERNET = 0
const FAMILY_INTERNET6 = 6

/** The cookie that fits this display, or undefined when the server needs none we hold. */
export function pickAuth(
	entries: readonly XAuthEntry[],
	target: X11Target,
	localHost: string,
	resolved: readonly Buffer[] = [],
): XAuthEntry | undefined {
	const number = String(target.display)
	const fitsDisplay = (e: XAuthEntry) => e.number === '' || e.number === number
	const cookies = entries.filter((e) => e.name === 'MIT-MAGIC-COOKIE-1' && fitsDisplay(e))
	const wild = cookies.find((e) => e.family === FAMILY_WILD)
	if (target.kind === 'unix') {
		return (
			cookies.find((e) => e.family === FAMILY_LOCAL && e.address === localHost) ??
			wild ??
			// The hostname may have changed since the file was written: any local cookie that fits.
			cookies.find((e) => e.family === FAMILY_LOCAL)
		)
	}
	const host = target.host ?? ''
	const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1'
	return (
		cookies.find(
			(e) =>
				(e.family === FAMILY_INTERNET || e.family === FAMILY_INTERNET6) &&
				resolved.some((r) => r.equals(e.addressBytes)),
		) ??
		cookies.find(
			(e) =>
				e.family === FAMILY_LOCAL &&
				(e.address === host || (isLoopback && e.address === localHost)),
		) ??
		wild
	)
}

async function resolveAddresses(host: string): Promise<Buffer[]> {
	try {
		const found = await lookup(host, { all: true })
		return found.flatMap((a) => {
			if (a.family === 4) return [Buffer.from(a.address.split('.').map(Number))]
			return [ipv6Bytes(a.address)]
		})
	} catch {
		return []
	}
}

function ipv6Bytes(text: string): Buffer {
	const [head = '', tail] = text.split('%')[0]?.split('::') ?? ['']
	const toGroups = (part: string) => (part === '' ? [] : part.split(':'))
	const left = toGroups(head)
	const right = tail === undefined ? [] : toGroups(tail)
	const groups =
		tail === undefined
			? left
			: [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
	const out = Buffer.alloc(16)
	groups.slice(0, 8).forEach((g, i) => out.writeUInt16BE(Number.parseInt(g, 16) || 0, i * 2))
	return out
}

async function loadAuth(
	target: X11Target,
	env: NodeJS.ProcessEnv,
): Promise<XAuthEntry | undefined> {
	const file = env.XAUTHORITY || join(homedir(), '.Xauthority')
	try {
		const entries = parseXauthority(readFileSync(file))
		const resolved = target.kind === 'tcp' ? await resolveAddresses(target.host as string) : []
		return pickAuth(entries, target, hostname(), resolved)
	} catch {
		return undefined
	}
}

export interface X11Visual {
	readonly redMask: number
	readonly greenMask: number
	readonly blueMask: number
}

export interface X11Setup {
	/** Byte order of the protocol messages (the one this client asked for). */
	readonly littleEndian: boolean
	/** Byte order of image data, as the server announces it. */
	readonly imageLittleEndian: boolean
	readonly rootWindow: number
	readonly resourceIdBase: number
	readonly resourceIdMask: number
	readonly width: number
	readonly height: number
	readonly rootDepth: number
	readonly rootVisual: X11Visual
	/** bits per pixel by depth, from the server's pixmap formats. */
	readonly bitsPerPixel: ReadonlyMap<number, number>
	readonly scanlinePad: ReadonlyMap<number, number>
}

const pad4 = (n: number) => (4 - (n % 4)) % 4

/** Decode the body of a successful connection reply (after the 8 byte prefix). */
export function parseSetup(body: Buffer, littleEndian: boolean, screenIndex = 0): X11Setup {
	const u16 = (o: number) => (littleEndian ? body.readUInt16LE(o) : body.readUInt16BE(o))
	const u32 = (o: number) => (littleEndian ? body.readUInt32LE(o) : body.readUInt32BE(o))
	const vendorLen = u16(16)
	const screens = body[20] ?? 0
	const formats = body[21] ?? 0
	const imageLittleEndian = (body[22] ?? 0) === 0
	let at = 32 + vendorLen + pad4(vendorLen)
	const bitsPerPixel = new Map<number, number>()
	const scanlinePad = new Map<number, number>()
	for (let i = 0; i < formats; i++) {
		const depth = body[at] ?? 0
		bitsPerPixel.set(depth, body[at + 1] ?? 0)
		scanlinePad.set(depth, body[at + 2] ?? 0)
		at += 8
	}
	if (screens === 0) throw new X11Error('the X server reported no screens')
	let chosen: X11Setup | undefined
	for (let s = 0; s < screens; s++) {
		const root = u32(at)
		const width = u16(at + 20)
		const height = u16(at + 22)
		const rootVisualId = u32(at + 32)
		const rootDepth = body[at + 38] ?? 0
		const depths = body[at + 39] ?? 0
		at += 40
		let rootVisual: X11Visual | undefined
		for (let d = 0; d < depths; d++) {
			const visuals = u16(at + 2)
			at += 8
			for (let v = 0; v < visuals; v++) {
				if (u32(at) === rootVisualId) {
					rootVisual = { redMask: u32(at + 8), greenMask: u32(at + 12), blueMask: u32(at + 16) }
				}
				at += 24
			}
		}
		if (s === screenIndex || (chosen === undefined && s === screens - 1)) {
			if (!rootVisual) throw new X11Error('the X root visual was not described by the server')
			chosen = {
				littleEndian,
				imageLittleEndian,
				rootWindow: root,
				resourceIdBase: u32(4),
				resourceIdMask: u32(8),
				width,
				height,
				rootDepth,
				rootVisual,
				bitsPerPixel,
				scanlinePad,
			}
		}
	}
	if (!chosen) throw new X11Error('the X screen was not found in the server reply')
	return chosen
}

export interface RawImage {
	readonly width: number
	readonly height: number
	readonly depth: number
	readonly bitsPerPixel: number
	readonly data: Buffer
	readonly littleEndian: boolean
	readonly visual: X11Visual
}

/** An open connection to one X server. Requests run one at a time. */
export class X11Connection {
	private buffer: Buffer = Buffer.alloc(0)
	private waiter: (() => void) | undefined
	private failure: Error | undefined
	private sequence = 0

	private constructor(
		private readonly socket: Socket,
		readonly setup: X11Setup,
	) {}

	static async open(
		env: NodeJS.ProcessEnv = process.env,
		timeoutMs = 5000,
	): Promise<X11Connection> {
		const target = parseDisplay(env.DISPLAY)
		const socket =
			target.kind === 'unix'
				? // A server that could not make its socket file listens on the abstract name only.
					connect({
						path: existsSync(target.path as string) ? (target.path as string) : `\0${target.path}`,
					})
				: connect({ host: target.host as string, port: target.port as number })
		socket.setNoDelay(true)
		const state = { buffer: Buffer.alloc(0), failure: undefined as Error | undefined }
		let wake: (() => void) | undefined
		socket.on('data', (chunk) => {
			state.buffer = Buffer.concat([state.buffer, chunk])
			wake?.()
		})
		socket.on('error', (e) => {
			state.failure = e
			wake?.()
		})
		socket.on('close', () => {
			state.failure ??= new X11Error('the X server closed the connection')
			wake?.()
		})
		const timer = setTimeout(() => {
			state.failure ??= new X11Error('the X server did not answer in time')
			socket.destroy()
			wake?.()
		}, timeoutMs)
		const need = async (n: number) => {
			while (state.buffer.length < n) {
				if (state.failure) throw state.failure
				await new Promise<void>((resolve) => {
					wake = resolve
				})
			}
		}
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once('connect', () => resolve())
				socket.once('error', reject)
				// A timeout destroys the socket, which emits close and no error.
				socket.once('close', () =>
					reject(state.failure ?? new X11Error('the X server closed the connection')),
				)
			})
			const auth = await loadAuth(target, env)
			const name = Buffer.from(auth?.name ?? '', 'latin1')
			const data = auth?.data ?? Buffer.alloc(0)
			const hello = Buffer.alloc(
				12 + name.length + pad4(name.length) + data.length + pad4(data.length),
			)
			hello[0] = 0x6c // little endian
			hello.writeUInt16LE(11, 2)
			hello.writeUInt16LE(0, 4)
			hello.writeUInt16LE(name.length, 6)
			hello.writeUInt16LE(data.length, 8)
			name.copy(hello, 12)
			data.copy(hello, 12 + name.length + pad4(name.length))
			socket.write(hello)
			await need(8)
			const status = state.buffer[0]
			const extra = state.buffer.readUInt16LE(6) * 4
			await need(8 + extra)
			const body = state.buffer.subarray(8, 8 + extra)
			if (status !== 1) {
				const reasonLen = state.buffer[1] ?? 0
				const reason = body.subarray(0, reasonLen).toString('utf8')
				throw new X11Error(`the X server refused the connection: ${reason || 'no reason given'}`)
			}
			const setup = parseSetup(Buffer.from(body), true, target.screen)
			const rest = state.buffer.subarray(8 + extra)
			const conn = new X11Connection(socket, setup)
			conn.buffer = Buffer.from(rest)
			socket.removeAllListeners('data')
			socket.removeAllListeners('error')
			socket.removeAllListeners('close')
			socket.on('data', (chunk) => {
				conn.buffer = Buffer.concat([conn.buffer, chunk])
				conn.waiter?.()
			})
			socket.on('error', (e) => {
				conn.failure = e
				conn.waiter?.()
			})
			socket.on('close', () => {
				conn.failure ??= new X11Error('the X server closed the connection')
				conn.waiter?.()
			})
			return conn
		} catch (e) {
			socket.destroy()
			throw e
		} finally {
			clearTimeout(timer)
		}
	}

	private async need(n: number): Promise<void> {
		while (this.buffer.length < n) {
			if (this.failure) throw this.failure
			await new Promise<void>((resolve) => {
				this.waiter = resolve
			})
		}
	}

	/**
	 * Read the pixels of a window (the root window by default; the rectangle by
	 * default the whole of it).
	 */
	async getImage(
		rect?: { x: number; y: number; width: number; height: number },
		drawable: number = this.setup.rootWindow,
	): Promise<RawImage> {
		const r = rect ?? { x: 0, y: 0, width: this.setup.width, height: this.setup.height }
		const req = Buffer.alloc(20)
		req[0] = 73 // GetImage
		req[1] = 2 // ZPixmap
		req.writeUInt16LE(5, 2)
		req.writeUInt32LE(drawable, 4)
		req.writeInt16LE(r.x, 8)
		req.writeInt16LE(r.y, 10)
		req.writeUInt16LE(r.width, 12)
		req.writeUInt16LE(r.height, 14)
		req.writeUInt32LE(0xffffffff, 16)
		this.sequence = (this.sequence + 1) & 0xffff
		const seq = this.sequence
		this.socket.write(req)
		for (;;) {
			await this.need(32)
			const kind = this.buffer[0]
			if (kind === 1) {
				const words = this.buffer.readUInt32LE(4)
				const total = 32 + words * 4
				await this.need(total)
				const reply = this.buffer.subarray(0, total)
				this.buffer = this.buffer.subarray(total)
				const depth = reply[1] ?? 0
				const bitsPerPixel = this.setup.bitsPerPixel.get(depth)
				if (bitsPerPixel === undefined) {
					throw new X11Error(`the X server has no pixel format for depth ${depth}`)
				}
				return {
					width: r.width,
					height: r.height,
					depth,
					bitsPerPixel,
					data: Buffer.from(reply.subarray(32)),
					littleEndian: this.setup.imageLittleEndian,
					visual: this.setup.rootVisual,
				}
			}
			if (kind === 0) {
				const code = this.buffer[1]
				const errSeq = this.buffer.readUInt16LE(2)
				this.buffer = this.buffer.subarray(32)
				if (errSeq === seq) {
					throw new X11Error(`the X server refused GetImage (error code ${code})`)
				}
				continue
			}
			this.buffer = this.buffer.subarray(32) // an event: not wanted
		}
	}

	private nextResource = 0

	/** A fresh resource id in the range the server granted this connection. */
	newId(): number {
		const { resourceIdBase, resourceIdMask } = this.setup
		const step = resourceIdMask & -resourceIdMask
		this.nextResource += 1
		return (resourceIdBase | ((this.nextResource * step) & resourceIdMask)) >>> 0
	}

	/** Send requests that expect no reply (each counts one in the request sequence). */
	send(requests: readonly Buffer[]): void {
		this.sequence = (this.sequence + requests.length) & 0xffff
		this.socket.write(Buffer.concat(requests))
	}

	close(): void {
		this.socket.destroy()
	}
}
