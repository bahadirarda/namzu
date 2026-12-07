import { mkdtemp, readdir, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'
import { markWindowPicture, resolveOcrEngine } from '../grounding/engine.js'
import { buildMarks, drawMarks, markPoint } from '../grounding/marks.js'
import {
	type HelperOcr,
	type OcrEngine,
	type OcrResult,
	appleVisionEngine,
	helperOcrEngine,
	parseTesseractTsv,
	parseVisionJson,
	tesseractEngine,
} from '../grounding/ocr.js'
import { decodePng, encodePng } from '../grounding/png.js'

const word = (text: string, x: number, y: number, width = 40, height = 14) => ({
	text,
	x,
	y,
	width,
	height,
})

function raster(width: number, height: number, grey = 200) {
	const rgba = new Uint8Array(width * height * 4)
	for (let i = 0; i < width * height; i++) {
		rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = grey
		rgba[i * 4 + 3] = 255
	}
	return { width, height, rgba }
}

const PICTURE = encodePng(raster(300, 120))

const READ: OcrResult = {
	width: 300,
	height: 120,
	lines: [
		{
			text: 'File Edit View',
			words: [word('File', 10, 5, 28), word('Edit', 70, 5, 28), word('View', 140, 5, 30)],
		},
		{ text: 'Save as', words: [word('Save', 100, 80, 36), word('as', 140, 80, 18)] },
	],
}

describe('png', () => {
	it('writes what it reads back', () => {
		const back = decodePng(encodePng(raster(7, 5, 33)))
		expect(back?.width).toBe(7)
		expect(back?.height).toBe(5)
		expect([...(back?.rgba.subarray(0, 4) ?? [])]).toEqual([33, 33, 33, 255])
	})

	it('reads rows written with every filter', () => {
		// 3x4 RGB, row y holds (y*10 + x*3 + c), and each row uses filter y (None, Sub, Up, Average).
		const w = 3
		const h = 4
		const rows: number[][] = []
		for (let y = 0; y < h; y++) {
			const row: number[] = []
			for (let i = 0; i < w * 3; i++) row.push(y * 10 + i)
			rows.push(row)
		}
		const raw: number[] = []
		rows.forEach((row, y) => {
			raw.push(y)
			row.forEach((value, i) => {
				const left = i >= 3 ? (row[i - 3] as number) : 0
				const up = y > 0 ? (rows[y - 1]?.[i] as number) : 0
				const predicted = y === 0 ? 0 : y === 1 ? left : y === 2 ? up : (left + up) >> 1
				raw.push((value - predicted + 256) & 0xff)
			})
		})
		const header = Buffer.alloc(13)
		header.writeUInt32BE(w, 0)
		header.writeUInt32BE(h, 4)
		header[8] = 8
		header[9] = 2
		const built = encodePng(raster(1, 1))
		// Reuse the encoder's chunks for IHDR/IDAT framing by decoding a hand-made file.
		const chunks = (type: string, data: Buffer): Buffer => {
			const head = Buffer.alloc(8)
			head.writeUInt32BE(data.length, 0)
			head.write(type, 4, 'latin1')
			return Buffer.concat([head, data, Buffer.alloc(4)])
		}
		const file = Buffer.concat([
			built.subarray(0, 8),
			chunks('IHDR', header),
			chunks('IDAT', deflateSync(Buffer.from(raw))),
			chunks('IEND', Buffer.alloc(0)),
		])
		const got = decodePng(file)
		expect(got).toBeDefined()
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++)
				expect([...(got?.rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 3) ?? [])]).toEqual(
					[0, 1, 2].map((c) => y * 10 + x * 3 + c),
				)
	})

	it('does not read what is not a PNG', () => {
		expect(decodePng(Buffer.from('nope'))).toBeUndefined()
	})
})

describe('marks', () => {
	it('splits a line at a wide gap, and numbers in reading order', () => {
		const { marks, omitted } = buildMarks(READ)
		expect(omitted).toBe(0)
		expect(marks.map((m) => [m.n, m.text])).toEqual([
			[1, 'File'],
			[2, 'Edit'],
			[3, 'View'],
			[4, 'Save as'],
		])
		expect(marks[3]).toMatchObject({ x: 100, y: 80, width: 58, height: 14 })
	})

	it('points at the centre, inside the box', () => {
		const [file] = buildMarks(READ).marks
		expect(file && markPoint(file)).toEqual({ x: 24, y: 12 })
	})

	it('drops what is only punctuation, and keeps boxes inside the picture', () => {
		const { marks } = buildMarks({
			width: 100,
			height: 50,
			lines: [
				{ text: '|||', words: [word('|||', 5, 5)] },
				{ text: 'Edge', words: [word('Edge', 90, 40, 40, 30)] },
			],
		})
		expect(marks).toHaveLength(1)
		expect(marks[0]).toMatchObject({ text: 'Edge', x: 90, y: 40, width: 10, height: 10 })
	})

	it('caps the count and says how many were left out', () => {
		const lines = Array.from({ length: 5 }, (_, i) => ({
			text: `w${i}`,
			words: [word(`w${i}`, 5, 10 + i * 20)],
		}))
		const set = buildMarks({ width: 100, height: 200, lines }, 3)
		expect(set.marks).toHaveLength(3)
		expect(set.omitted).toBe(2)
	})

	it('draws a box and a number, and only where the picture is a PNG', () => {
		const { marks } = buildMarks(READ)
		const drawn = drawMarks(PICTURE, marks)
		const back = drawn ? decodePng(drawn) : undefined
		expect(back).toBeDefined()
		const at = (x: number, y: number) =>
			[...(back?.rgba.subarray((y * 300 + x) * 4, (y * 300 + x) * 4 + 3) ?? [])].join(',')
		// A pixel on the top edge of mark 1's box is the box colour; a far pixel is untouched.
		expect(at(20, 4)).not.toBe('200,200,200')
		expect(at(290, 60)).toBe('200,200,200')
		expect(drawMarks(Buffer.from('not a png'), marks)).toBeUndefined()
	})
})

describe('engines', () => {
	it('reads tesseract TSV by line, dropping rows that are not words', () => {
		const tsv = [
			'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
			'4\t1\t1\t1\t1\t0\t10\t5\t90\t14\t-1\t',
			'5\t1\t1\t1\t1\t1\t10\t5\t40\t14\t96\tHello',
			'5\t1\t1\t1\t1\t2\t60\t5\t40\t14\t91\tworld',
			'5\t1\t1\t1\t2\t1\t10\t30\t40\t14\t12\tnoise',
			'5\t1\t1\t2\t1\t1\t10\t60\t40\t14\t90\tSave',
		].join('\n')
		const got = parseTesseractTsv(tsv, { width: 200, height: 100 })
		expect(got.lines.map((l) => l.text)).toEqual(['Hello world', 'Save'])
		expect(got.lines[0]?.words[1]).toEqual(word('world', 60, 5))
	})

	it('reads Vision JSON and ignores malformed lines', () => {
		const json = JSON.stringify({
			lines: [
				{ text: 'OK', words: [{ text: 'OK', x: 1, y: 2, width: 3, height: 4 }] },
				{ text: 'bad', words: [{ text: 'bad', x: 'a' }] },
				{ words: [] },
			],
		})
		expect(parseVisionJson(json, { width: 9, height: 9 }).lines).toHaveLength(1)
	})

	it('runs tesseract on a file that is gone afterwards', async () => {
		const root = await mkdtemp(join(tmpdir(), 'namzu-ocr-test-'))
		try {
			let seen = ''
			const run = vi.fn(async (_file: string, args: readonly string[]) => {
				seen = args[0] as string
				return {
					stdout:
						'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t1\t2\t3\t4\t90\tHi',
				}
			})
			const engine = tesseractEngine(
				'/usr/bin/tesseract',
				() => ({ width: 300, height: 120 }),
				run,
				root,
			)
			const got = await engine.read(PICTURE)
			expect(got.lines[0]?.text).toBe('Hi')
			expect(run.mock.calls[0]?.[1]).toEqual([seen, 'stdout', 'tsv'])
			expect(seen.startsWith(root)).toBe(true)
			expect(await readdir(root)).toEqual([])
		} finally {
			await rmdir(root).catch(() => undefined)
		}
	})

	it('runs the Vision script with swift and cleans up both files', async () => {
		const root = await mkdtemp(join(tmpdir(), 'namzu-ocr-test-'))
		try {
			const run = vi.fn(async () => ({
				stdout: JSON.stringify({
					lines: [{ text: 'Go', words: [{ text: 'Go', x: 1, y: 1, width: 5, height: 5 }] }],
				}),
			}))
			const engine = appleVisionEngine(
				'/usr/bin/swift',
				() => ({ width: 10, height: 10 }),
				run,
				root,
			)
			expect((await engine.read(PICTURE)).lines).toHaveLength(1)
			const [file, args] = run.mock.calls[0] as unknown as [string, string[]]
			expect(file).toBe('/usr/bin/swift')
			expect(args[0]?.endsWith('.swift')).toBe(true)
			expect(await readdir(root)).toEqual([])
		} finally {
			await rmdir(root).catch(() => undefined)
		}
	})

	it('asks the Windows helper about a picture file that exists only for the call', async () => {
		const root = await mkdtemp(join(tmpdir(), 'namzu-ocr-test-'))
		try {
			let during: string[] = []
			const helper: HelperOcr = {
				canOcr: true,
				async ocrFile(path) {
					during = await readdir(join(path, '..'))
					return { width: 300, height: 120, lines: READ.lines }
				},
			}
			const got = await helperOcrEngine(helper, root).read(PICTURE)
			expect(got.lines).toHaveLength(2)
			expect(during).toHaveLength(1)
			expect(await readdir(root)).toEqual([])
		} finally {
			await rmdir(root).catch(() => undefined)
		}
	})

	const env = {}
	const none = async () => undefined

	it('finds nothing to use when no engine is installed, or when it is turned off', async () => {
		expect(await resolveOcrEngine({ platform: 'linux', env, find: none })).toBeUndefined()
		expect(
			await resolveOcrEngine({
				platform: 'linux',
				env: { NAMZU_COMPUTER_USE_OCR: 'off' },
				find: async () => '/usr/bin/tesseract',
			}),
		).toBeUndefined()
	})

	it('prefers the system engine and falls back to tesseract when it cannot read', async () => {
		const helper: HelperOcr = {
			canOcr: false,
			ocrFile: async () => {
				throw new Error('this helper cannot read text in a picture')
			},
		}
		const run = vi.fn(async () => ({
			stdout:
				'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t1\t2\t3\t4\t90\tHi',
		}))
		const engine = await resolveOcrEngine({
			platform: 'win32',
			env,
			helper,
			find: async (name) => (name === 'tesseract' ? 'C:\\tesseract.exe' : undefined),
			run,
		})
		expect(engine?.id).toBe('windows-media-ocr>tesseract')
		expect((await engine?.read(PICTURE))?.lines[0]?.text).toBe('Hi')
	})

	it('uses Vision on macOS only when swift is there', async () => {
		const found = await resolveOcrEngine({
			platform: 'darwin',
			env,
			find: async (name) => (name === 'swift' ? '/usr/bin/swift' : undefined),
		})
		expect(found?.id).toBe('apple-vision')
		expect(await resolveOcrEngine({ platform: 'darwin', env, find: none })).toBeUndefined()
	})

	it('numbers a picture end to end', async () => {
		const engine: OcrEngine = { id: 'fake', read: async () => READ }
		const marked = await markWindowPicture(engine, PICTURE)
		expect(marked.drawn).toBe(true)
		expect(marked.marks).toHaveLength(4)
		expect(marked.engine).toBe('fake')
		expect(marked.data.equals(PICTURE)).toBe(false)
	})
})

function hostWith(options: { ocr?: boolean | OcrEngine }) {
	const adapter: Adapter = {
		capabilities: Object.freeze({
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: false,
			clipboard: false,
			windows: true,
			windowCapture: true,
		}),
		getDisplayGeometry: async () => ({ width: 300, height: 120, scaleFactor: 1 }),
		execute: async () => ({ type: 'ok' }),
		captureWindow: async () => ({
			data: PICTURE,
			mimeType: 'image/png',
			width: 300,
			height: 120,
			window: {
				id: '0x1',
				title: 'Game',
				app: 'game.exe',
				pid: 4,
				bounds: { x: 0, y: 0, width: 300, height: 120 },
				focused: true,
				minimized: false,
			},
			captureId: 'cap-1',
		}),
		executeWindow: async () => ({ delivery: 'delivered_unverified', retrySafety: 'unsafe' }),
	}
	return new SubprocessComputerUseHost({ adapter, env: {}, ...options })
}

describe('host text marks', () => {
	it('numbers the window picture when asked, under the capture token the picture came with', async () => {
		const engine: OcrEngine = { id: 'fake', read: async () => READ }
		const host = hostWith({ ocr: engine })
		await host.initialize()
		try {
			expect(host.capabilities.ocrMarks).toBe(true)
			const plain = await host.captureWindow('0x1')
			expect(plain.marks).toBeUndefined()
			const shot = await host.captureWindow('0x1', undefined, { marks: true })
			expect(shot.captureId).toBe('cap-1')
			expect(shot.marks?.map((m) => m.text)).toEqual(['File', 'Edit', 'View', 'Save as'])
			expect(shot.marksDrawn).toBe(true)
			expect(shot.data.equals(PICTURE)).toBe(false)
		} finally {
			await host.dispose()
		}
	})

	it('does not offer marks when text is turned off or no engine exists', async () => {
		const off = hostWith({ ocr: false })
		await off.initialize()
		expect(off.capabilities.ocrMarks).toBeUndefined()
		await off.dispose()
		const missing = hostWith({})
		await missing.initialize()
		expect(missing.capabilities.ocrMarks).toBeUndefined()
		const shot = await missing.captureWindow('0x1', undefined, { marks: true })
		expect(shot.marks).toBeUndefined()
		expect(shot.marksNote).toContain('no text engine')
		await missing.dispose()
	})

	it('keeps the picture and says why when the engine fails', async () => {
		const engine: OcrEngine = {
			id: 'broken',
			read: async () => {
				throw new Error('boom')
			},
		}
		const host = hostWith({ ocr: engine })
		await host.initialize()
		try {
			const shot = await host.captureWindow('0x1', undefined, { marks: true })
			expect(shot.data.equals(PICTURE)).toBe(true)
			expect(shot.marksNote).toContain('could not be read')
		} finally {
			await host.dispose()
		}
	})
})
