import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { type Server, createServer } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { LinuxX11Adapter } from '../adapters/linux-x11.js'
import { decodePngSize } from '../adapters/png.js'
import { encodePng, pixelsToRgb } from '../adapters/x11/capture.js'
import { captureX11Screen } from '../adapters/x11/capture.js'
import {
	X11Connection,
	parseDisplay,
	parseSetup,
	parseXauthority,
	pickAuth,
} from '../adapters/x11/xproto.js'
import type { RawImage, X11Visual } from '../adapters/x11/xproto.js'

const BGR: X11Visual = { redMask: 0xff0000, greenMask: 0xff00, blueMask: 0xff }

function image(over: Partial<RawImage> & { data: Buffer }): RawImage {
	return {
		width: 2,
		height: 1,
		depth: 24,
		bitsPerPixel: 32,
		littleEndian: true,
		visual: BGR,
		...over,
	}
}

describe('pixels to rgb', () => {
	it('reads depth 24 and depth 32 little endian pixels, ignoring the fourth byte', () => {
		// pixel = 0xAARRGGBB, little endian bytes: B G R A
		const data = Buffer.from([0x30, 0x20, 0x10, 0x00, 0x03, 0x02, 0x01, 0xff])
		for (const depth of [24, 32]) {
			expect([...pixelsToRgb(image({ data, depth }))]).toEqual([0x10, 0x20, 0x30, 0x01, 0x02, 0x03])
		}
	})

	it('reads big endian servers', () => {
		const data = Buffer.from([0x00, 0x10, 0x20, 0x30, 0xff, 0x01, 0x02, 0x03])
		expect([...pixelsToRgb(image({ data, littleEndian: false }))]).toEqual([
			0x10, 0x20, 0x30, 0x01, 0x02, 0x03,
		])
	})

	it('follows the visual masks when the colours sit elsewhere', () => {
		const rgb: X11Visual = { redMask: 0xff, greenMask: 0xff00, blueMask: 0xff0000 }
		const data = Buffer.from([0x10, 0x20, 0x30, 0x00, 0x01, 0x02, 0x03, 0x00])
		expect([...pixelsToRgb(image({ data, visual: rgb }))]).toEqual([0x10, 0x20, 0x30, 1, 2, 3])
	})

	it('refuses a pixel size it cannot read', () => {
		expect(() => pixelsToRgb(image({ data: Buffer.alloc(4), bitsPerPixel: 16 }))).toThrow(/32 bits/)
	})
})

describe('png encoding', () => {
	it('writes a PNG whose header carries the size', () => {
		const png = encodePng(3, 2, Buffer.alloc(18, 7))
		expect(decodePngSize(png)).toEqual({ width: 3, height: 2 })
	})
})

describe('display and authority', () => {
	it('parses display names', () => {
		expect(parseDisplay(':7.1')).toMatchObject({
			kind: 'unix',
			path: '/tmp/.X11-unix/X7',
			screen: 1,
		})
		expect(parseDisplay('box:2')).toMatchObject({ kind: 'tcp', host: 'box', port: 6002 })
		expect(() => parseDisplay(undefined)).toThrow(/DISPLAY/)
	})

	it('picks the cookie for this host and display', () => {
		const rec = (family: number, addr: string, num: string, data: string) => {
			const part = (s: string) => {
				const b = Buffer.alloc(2 + s.length)
				b.writeUInt16BE(s.length, 0)
				b.write(s, 2, 'latin1')
				return b
			}
			const f = Buffer.alloc(2)
			f.writeUInt16BE(family)
			return Buffer.concat([f, part(addr), part(num), part('MIT-MAGIC-COOKIE-1'), part(data)])
		}
		const file = Buffer.concat([
			rec(256, 'other', '0', 'aaaa'),
			rec(256, 'me', '0', 'bbbb'),
			rec(256, 'me', '1', 'cccc'),
		])
		const entries = parseXauthority(file)
		expect(entries).toHaveLength(3)
		expect(pickAuth(entries, parseDisplay(':1'), 'me')?.data.toString()).toBe('cccc')
		expect(pickAuth(entries, parseDisplay(':0'), 'me')?.data.toString()).toBe('bbbb')
		expect(pickAuth(entries, parseDisplay(':5'), 'me')).toBeUndefined()
	})
})

describe('cookie lookup on other displays', () => {
	const rec = (family: number, addr: Buffer | string, num: string, data: string) => {
		const part = (b: Buffer | string) => {
			const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b
			const len = Buffer.alloc(2)
			len.writeUInt16BE(buf.length)
			return Buffer.concat([len, buf])
		}
		const f = Buffer.alloc(2)
		f.writeUInt16BE(family)
		return Buffer.concat([f, part(addr), part(num), part('MIT-MAGIC-COOKIE-1'), part(data)])
	}

	it('matches a tcp display by the raw address bytes of family 0', () => {
		const file = Buffer.concat([
			rec(0, Buffer.from([10, 0, 0, 9]), '2', 'wrong'),
			rec(0, Buffer.from([10, 0, 0, 5]), '2', 'right'),
		])
		const entries = parseXauthority(file)
		const found = pickAuth(entries, parseDisplay('box:2'), 'me', [Buffer.from([10, 0, 0, 5])])
		expect(found?.data.toString()).toBe('right')
	})

	it('matches an ipv6 address stored as sixteen bytes', () => {
		const loop6 = Buffer.alloc(16)
		loop6[15] = 1
		const entries = parseXauthority(rec(6, loop6, '3', 'six'))
		expect(pickAuth(entries, parseDisplay('ip6box:3'), 'me', [loop6])?.data.toString()).toBe('six')
	})

	it('uses the local-family cookie of this machine for a forwarded localhost display', () => {
		const entries = parseXauthority(
			Buffer.concat([rec(256, 'elsewhere', '10', 'no'), rec(256, 'me', '10', 'forwarded')]),
		)
		expect(pickAuth(entries, parseDisplay('localhost:10.0'), 'me', [])?.data.toString()).toBe(
			'forwarded',
		)
	})

	it('falls back to the first local cookie that fits when the host name changed', () => {
		const entries = parseXauthority(
			Buffer.concat([rec(256, 'old-name', '1', 'first'), rec(256, 'older', '1', 'second')]),
		)
		expect(pickAuth(entries, parseDisplay(':1'), 'new-name')?.data.toString()).toBe('first')
		expect(pickAuth(entries, parseDisplay(':2'), 'new-name')).toBeUndefined()
	})
})

describe('opening a display that does not work', () => {
	let server: Server | undefined
	afterEach(() => {
		server?.close()
		server = undefined
	})

	it('fails when nothing listens on the port', async () => {
		const probe = createServer()
		await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
		const port = (probe.address() as { port: number }).port
		await new Promise<void>((r) => probe.close(() => r()))
		await expect(
			X11Connection.open({ DISPLAY: `127.0.0.1:${port - 6000}` }, 2000),
		).rejects.toThrow()
	})

	it('fails with a timeout when the server accepts and never answers', async () => {
		const sockets: import('node:net').Socket[] = []
		server = createServer((s) => sockets.push(s))
		await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()))
		const port = (server.address() as { port: number }).port
		const opened = X11Connection.open({ DISPLAY: `127.0.0.1:${port - 6000}` }, 100)
		await expect(opened).rejects.toThrow(/did not answer in time/)
		for (const s of sockets) s.destroy()
	})
})

describe('setup reply', () => {
	it('finds the root window, size and the pixel format of its depth', () => {
		const vendor = Buffer.from('test')
		const head = Buffer.alloc(32)
		head.writeUInt16LE(vendor.length, 16)
		head[20] = 1
		head[21] = 1
		const format = Buffer.from([24, 32, 32, 0, 0, 0, 0, 0])
		const screen = Buffer.alloc(40)
		screen.writeUInt32LE(0x2a, 0)
		screen.writeUInt16LE(640, 20)
		screen.writeUInt16LE(480, 22)
		screen.writeUInt32LE(0x21, 32)
		screen[38] = 24
		screen[39] = 1
		const depth = Buffer.alloc(8)
		depth[0] = 24
		depth.writeUInt16LE(1, 2)
		const visual = Buffer.alloc(24)
		visual.writeUInt32LE(0x21, 0)
		visual.writeUInt32LE(0xff0000, 8)
		visual.writeUInt32LE(0xff00, 12)
		visual.writeUInt32LE(0xff, 16)
		const setup = parseSetup(Buffer.concat([head, vendor, format, screen, depth, visual]), true)
		expect(setup).toMatchObject({ rootWindow: 0x2a, width: 640, height: 480, rootDepth: 24 })
		expect(setup.bitsPerPixel.get(24)).toBe(32)
		expect(setup.rootVisual).toEqual(BGR)
	})
})

describe('image byte order', () => {
	it('takes the image order from the setup, apart from the message order', () => {
		const build = (imageOrder: number) => {
			const vendor = Buffer.from('test')
			const head = Buffer.alloc(32)
			head.writeUInt16LE(vendor.length, 16)
			head[20] = 1
			head[21] = 1
			head[22] = imageOrder
			const format = Buffer.from([24, 32, 32, 0, 0, 0, 0, 0])
			const screen = Buffer.alloc(40)
			screen.writeUInt16LE(640, 20)
			screen.writeUInt16LE(480, 22)
			screen.writeUInt32LE(0x21, 32)
			screen[38] = 24
			screen[39] = 1
			const depth = Buffer.alloc(8)
			depth[0] = 24
			depth.writeUInt16LE(1, 2)
			const visual = Buffer.alloc(24)
			visual.writeUInt32LE(0x21, 0)
			return Buffer.concat([head, vendor, format, screen, depth, visual])
		}
		expect(parseSetup(build(1), true)).toMatchObject({
			littleEndian: true,
			imageLittleEndian: false,
		})
		expect(parseSetup(build(0), true)).toMatchObject({ imageLittleEndian: true })
	})
})

describe('the driver without maim', () => {
	it('starts and offers screenshots through the built-in capture when no maim is installed', async () => {
		// Only xdotool is needed for input; maim is looked up by name on PATH, so an
		// empty directory cannot supply it. Skip when xdotool is missing too.
		const fake = Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			Buffer.alloc(40),
		])
		const have = spawnSync('which', ['xdotool']).status === 0
		const maim = spawnSync('which', ['maim']).status === 0
		if (!have || maim) return
		const adapter = await LinuxX11Adapter.create({
			capture: async () => ({ data: fake, width: 8, height: 4 }),
		})
		expect(adapter.capabilities.screenshot).toBe(true)
		const result = await adapter.execute({ type: 'screenshot' })
		expect(result).toMatchObject({ type: 'screenshot', result: { width: 8, height: 4 } })
	})
})

const hasXvfb = spawnSync('which', ['Xvfb']).status === 0

describe.skipIf(!hasXvfb)('capturing a real X screen', () => {
	let server: ChildProcess | undefined
	let authDir: string | undefined
	afterAll(() => {
		server?.kill('SIGTERM')
		server = undefined
		if (authDir) {
			for (const name of ['server.Xauthority', 'client.Xauthority']) {
				rmSync(join(authDir, name), { force: true })
			}
			rmdirSync(authDir)
		}
		authDir = undefined
	})

	// One Xauthority record in the standard binary layout: family, then address,
	// display number, name and data, each a 16-bit big endian length and its bytes.
	function authRecord(family: number, address: Buffer, number: string, cookie: Buffer): Buffer {
		const part = (b: Buffer) => {
			const len = Buffer.alloc(2)
			len.writeUInt16BE(b.length)
			return Buffer.concat([len, b])
		}
		const fam = Buffer.alloc(2)
		fam.writeUInt16BE(family)
		return Buffer.concat([
			fam,
			part(address),
			part(Buffer.from(number, 'latin1')),
			part(Buffer.from('MIT-MAGIC-COOKIE-1', 'latin1')),
			part(cookie),
		])
	}

	// -displayfd makes Xvfb pick a free display number itself and write it, with a
	// newline, to the given fd once it accepts connections. No guessing, no polling.
	// It listens on tcp only: the unix socket namespace can hold a display that has no
	// lock file (a desktop's own :0), which makes Xvfb give up instead of moving on.
	// The server gets an authority file of its own, so a client without the cookie is
	// refused on any machine, and the one the client reads is written once the display
	// number is known. Never -ac: that would open the display to every local user.
	function startXvfb(): Promise<{ display: string; authority: string }> {
		authDir = mkdtempSync(join(tmpdir(), 'namzu-xvfb-'))
		const cookie = randomBytes(16)
		const loopback = Buffer.from([127, 0, 0, 1])
		const serverAuth = join(authDir, 'server.Xauthority')
		// An empty display number matches whichever display the server picks.
		writeFileSync(
			serverAuth,
			Buffer.concat([
				authRecord(0, loopback, '', cookie),
				authRecord(256, Buffer.from(hostname(), 'latin1'), '', cookie),
			]),
		)
		const dir = authDir
		return new Promise((resolve, reject) => {
			const child = spawn(
				'Xvfb',
				[
					'-displayfd',
					'3',
					'-screen',
					'0',
					'320x200x24',
					// By default Xvfb resets when its last client disconnects, and a connection
					// that arrives during the reset is closed. This test connects, closes and
					// connects again, so the second connection would race the reset.
					'-noreset',
					'-nolisten',
					'unix',
					'-listen',
					'tcp',
					'-auth',
					serverAuth,
				],
				{ stdio: ['ignore', 'ignore', 'ignore', 'pipe'] },
			)
			server = child
			let text = ''
			const pipe = child.stdio[3] as NodeJS.ReadableStream
			pipe.on('data', (chunk: Buffer) => {
				text += chunk.toString()
				const line = text.split('\n')[0]
				if (text.includes('\n') && /^\d+$/.test(line ?? '')) {
					const authority = join(dir, 'client.Xauthority')
					writeFileSync(
						authority,
						Buffer.concat([
							authRecord(0, loopback, line as string, cookie),
							authRecord(256, Buffer.from(hostname(), 'latin1'), line as string, cookie),
						]),
					)
					resolve({ display: `127.0.0.1:${line}`, authority })
				}
			})
			child.once('error', reject)
			child.once('exit', (code) =>
				reject(new Error(`Xvfb exited with ${code} before it was ready`)),
			)
		})
	}

	it('shows a rectangle that was drawn on the root window', async () => {
		const { display, authority } = await startXvfb()
		const env = { ...process.env, DISPLAY: display, XAUTHORITY: authority }
		const conn = await X11Connection.open(env)
		try {
			expect(conn.setup).toMatchObject({ width: 320, height: 200 })
			// PolyFillRectangle with a fresh GC whose foreground is red.
			const root = conn.setup.rootWindow
			const gc = conn.newId()
			const create = Buffer.alloc(20)
			create[0] = 55
			create.writeUInt16LE(5, 2)
			create.writeUInt32LE(gc, 4)
			create.writeUInt32LE(root, 8)
			create.writeUInt32LE(0x4, 12) // foreground
			create.writeUInt32LE(0xff0000, 16)
			const fill = Buffer.alloc(20)
			fill[0] = 70
			fill.writeUInt16LE(5, 2)
			fill.writeUInt32LE(root, 4)
			fill.writeUInt32LE(gc, 8)
			fill.writeInt16LE(10, 12)
			fill.writeInt16LE(20, 14)
			fill.writeUInt16LE(30, 16)
			fill.writeUInt16LE(40, 18)
			conn.send([create, fill])
			const raw = await conn.getImage()
			const rgb = pixelsToRgb(raw)
			const at = (x: number, y: number) => [
				...rgb.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3),
			]
			expect(at(15, 30)).toEqual([255, 0, 0])
			expect(at(5, 5)).not.toEqual([255, 0, 0])
			expect(at(45, 30)).not.toEqual([255, 0, 0])
		} finally {
			conn.close()
		}
		const shot = await captureX11Screen(env)
		expect(decodePngSize(shot.data)).toEqual({ width: 320, height: 200 })
	}, 30_000)
})
