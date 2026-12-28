import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'
import {
	TRAIL_FILE,
	TRAIL_OLDER_FILE,
	TRAIL_PICTURE_DIR,
	type TrailMode,
	TrailRecorder,
	type TrailRow,
	createTrailStore,
	describeAction,
	formatTrailRow,
	plainTitle,
	readTrail,
} from '../trail/index.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const window = {
	id: 'w1',
	title: 'Inbox - https://user:pw@mail.example.com/u/0?token=abc123 - Browser',
	app: 'Browser',
	pid: 1,
	bounds: { x: 0, y: 0, width: 10, height: 10 },
	focused: true,
	minimized: false,
}

function adapter(overrides: Partial<Adapter> = {}): Adapter {
	return {
		capabilities: Object.freeze({
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: false,
			clipboard: true,
		}),
		async getDisplayGeometry() {
			return { width: 100, height: 100, scaleFactor: 1 }
		},
		async execute(action) {
			if (action.type === 'screenshot')
				return {
					type: 'screenshot',
					result: { data: PNG, mimeType: 'image/png', width: 1, height: 1 },
				}
			return { type: 'ok' }
		},
		...overrides,
	}
}

function memorySink() {
	const rows: { row: TrailRow; picture: boolean }[] = []
	return {
		rows,
		sink: {
			record(row: TrailRow, picture?: unknown) {
				rows.push({ row, picture: picture !== undefined })
			},
		},
	}
}

const FIXED = () => new Date('2026-12-06T10:20:30.000Z')

describe('step trail rows', () => {
	it('never keeps typed text, only how many characters', async () => {
		const mem = memorySink()
		const host = new SubprocessComputerUseHost({
			adapter: adapter(),
			trail: { sink: mem.sink, mode: () => 'text', now: FIXED },
		})
		await host.initialize()
		await host.execute({ type: 'type_text', text: 'hunter2-secret-password' })
		const text = JSON.stringify(mem.rows)
		expect(text).not.toContain('hunter2')
		expect(mem.rows[0]?.row.action).toBe('typed 23 characters')
		expect(mem.rows[0]?.row.at).toBe('2026-12-06T10:20:30.000Z')
	})

	it('keeps a chord and a named key, and counts a single typed character', () => {
		expect(describeAction({ type: 'key', keys: 'ctrl+s' })).toBe('pressed ctrl+s')
		expect(describeAction({ type: 'key', keys: 'Enter' })).toBe('pressed Enter')
		expect(describeAction({ type: 'key', keys: 'p' })).toBe('pressed 1 character')
		expect(describeAction({ type: 'key', keys: 'hunter2' })).toBe('pressed 7 characters')
		expect(describeAction({ type: 'key', keys: 'shift+p' })).toBe('pressed 7 characters')
		expect(describeAction({ type: 'key', keys: 'ctrl+shift+t' })).toBe('pressed ctrl+shift+t')
		expect(describeAction({ type: 'key', keys: 'ctrl+1' })).toBe('pressed ctrl+1')
	})

	it('cuts every address in a title to its host', () => {
		const plain = plainTitle(window.title)
		expect(plain).toBe('Inbox - mail.example.com - Browser')
		expect(plain).not.toContain('token')
		expect(plain).not.toContain('pw')
	})

	it('records a chosen file as a step, with neither its path nor the window’s words', async () => {
		const mem = memorySink()
		const host = new SubprocessComputerUseHost({
			adapter: adapter({
				async uiPickFile(path) {
					return { ok: true, delivery: 'delivered_unverified', detail: `Chose ${path}.` }
				},
			}),
			trail: { sink: mem.sink, mode: () => 'text', now: FIXED },
		})
		await host.initialize()
		await host.uiPickFile('/Users/someone/private/letter.txt')
		expect(mem.rows.map(({ row }) => row)).toEqual([
			{ at: '2026-12-06T10:20:30.000Z', action: 'chose a file', verdict: 'sent' },
		])
	})

	it('records a field value as a count and never the value, and names the control from the snapshot', async () => {
		const mem = memorySink()
		const host = new SubprocessComputerUseHost({
			adapter: adapter({
				capabilities: Object.freeze({
					displayServer: 'win32',
					screenshot: true,
					mouse: true,
					keyboard: true,
					cursorPosition: false,
					clipboard: true,
					uiTree: true,
				}),
				async uiSnapshot() {
					return {
						app: 'Bank',
						title: 'Sign in',
						root: {
							ref: '',
							role: 'Window',
							name: 'Sign in',
							children: [{ ref: 'r1', role: 'Edit', name: 'Password', value: 'topsecret' }],
						},
					}
				},
				async uiAct() {
					return { ok: true, delivery: 'delivered_verified', retrySafety: 'safe' }
				},
			}),
			trail: { sink: mem.sink, mode: () => 'text' },
		})
		await host.initialize()
		await host.uiSnapshot()
		await host.uiAct('r1', 'set_value', 'topsecret')
		const row = mem.rows[0]?.row
		expect(row).toMatchObject({
			action: 'set a field (9 characters)',
			verdict: 'confirmed',
			app: 'Bank',
			control: 'a secret field',
			role: 'Edit',
		})
		expect(JSON.stringify(mem.rows)).not.toContain('topsecret')
	})

	it('tells a step that did not reach the app from one that did, and a throw from both', async () => {
		const mem = memorySink()
		let mode = 0
		const host = new SubprocessComputerUseHost({
			adapter: adapter({
				async execute(action) {
					if (mode === 1) throw new Error('the desktop went away')
					if (action.type === 'key')
						return {
							type: 'ok',
							delivery: 'not_delivered',
							retrySafety: 'safe',
							detail: 'you were typing',
						}
					return { type: 'ok' }
				},
			}),
			trail: { sink: mem.sink, mode: () => 'text' },
		})
		await host.initialize()
		await host.execute({ type: 'key', keys: 'ctrl+v' })
		mode = 1
		await expect(
			host.execute({ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' }),
		).rejects.toThrow()
		expect(mem.rows.map((r) => [r.row.verdict, r.row.note])).toEqual([
			['not_sent', 'you were typing'],
			['failed', undefined],
		])
	})

	it('keeps nothing when the mode is off, and picks up a change at the next step', async () => {
		const mem = memorySink()
		let mode: TrailMode = 'off'
		const host = new SubprocessComputerUseHost({
			adapter: adapter(),
			trail: { sink: mem.sink, mode: () => mode },
		})
		await host.initialize()
		await host.execute({ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' })
		expect(mem.rows).toHaveLength(0)
		mode = 'text'
		await host.execute({ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' })
		expect(mem.rows).toHaveLength(1)
	})

	it('sends a picture only in pictures mode', async () => {
		const text = memorySink()
		const pics = memorySink()
		for (const [mem, mode] of [
			[text, 'text'],
			[pics, 'pictures'],
		] as const) {
			const host = new SubprocessComputerUseHost({
				adapter: adapter(),
				trail: { sink: mem.sink, mode: () => mode },
			})
			await host.initialize()
			await host.execute({ type: 'screenshot' })
		}
		expect(text.rows[0]).toMatchObject({ picture: false, row: { verdict: 'looked' } })
		expect(pics.rows[0]?.picture).toBe(true)
	})

	it('a sink that throws never stops the step', async () => {
		const host = new SubprocessComputerUseHost({
			adapter: adapter(),
			trail: {
				sink: {
					record() {
						throw new Error('disk full')
					},
				},
				mode: () => 'text',
			},
		})
		await host.initialize()
		await expect(
			host.execute({ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' }),
		).resolves.toMatchObject({ type: 'ok' })
	})

	it('formats one readable line', () => {
		expect(
			formatTrailRow({
				at: '2026-12-06T10:20:30.000Z',
				action: 'pressed a control',
				verdict: 'not_sent',
				app: 'Notes',
				control: 'Save',
				role: 'Button',
				note: 'you were using it',
			}),
		).toBe('10:20:30  pressed a control "Save" (Button) in Notes: not sent - you were using it')
	})
})

describe('step trail store', () => {
	const made: string[] = []
	afterEach(() => {
		made.length = 0
	})
	async function dir() {
		const d = await mkdtemp(join(tmpdir(), 'trail-'))
		made.push(d)
		return d
	}
	const row = (n: number): TrailRow => ({
		at: '2026-12-06T10:20:30.000Z',
		action: `step ${n}`,
		verdict: 'sent',
	})

	it('rolls the live file over at the row limit and reads both back oldest first', async () => {
		const d = await dir()
		const store = createTrailStore(d, { maxRows: 3 })
		for (let i = 1; i <= 7; i++) await store.record(row(i))
		expect((await readdir(d)).sort()).toEqual([TRAIL_OLDER_FILE, TRAIL_FILE].sort())
		const live = (await readFile(join(d, TRAIL_FILE), 'utf8')).trim().split('\n')
		expect(live).toHaveLength(1)
		expect((await readTrail(d)).map((r) => r.action)).toEqual([
			'step 4',
			'step 5',
			'step 6',
			'step 7',
		])
	})

	it('rolls over at the byte limit', async () => {
		const d = await dir()
		const store = createTrailStore(d, { maxBytes: 100 })
		for (let i = 1; i <= 4; i++) await store.record(row(i))
		expect((await readdir(d)).includes(TRAIL_OLDER_FILE)).toBe(true)
	})

	it('continues the row count of an existing file after a restart', async () => {
		const d = await dir()
		await writeFile(join(d, TRAIL_FILE), `${JSON.stringify(row(1))}\n${JSON.stringify(row(2))}\n`)
		const store = createTrailStore(d, { maxRows: 2 })
		await store.record(row(3))
		expect((await readTrail(d)).map((r) => r.action)).toEqual(['step 1', 'step 2', 'step 3'])
		expect(await readFile(join(d, TRAIL_FILE), 'utf8')).toBe(`${JSON.stringify(row(3))}\n`)
	})

	it('skips a half-written line', async () => {
		const d = await dir()
		await writeFile(join(d, TRAIL_FILE), `${JSON.stringify(row(1))}\n{"at":"x","act`)
		expect((await readTrail(d)).map((r) => r.action)).toEqual(['step 1'])
	})

	it('keeps the newest pictures within the cap and drops one over the size limit', async () => {
		const d = await dir()
		const store = createTrailStore(d, { maxPictures: 2, maxPictureBytes: 10 })
		const png = { data: new Uint8Array(4), mimeType: 'image/png' as const }
		for (let i = 1; i <= 4; i++) await store.record(row(i), png)
		await store.record(row(5), { data: new Uint8Array(11), mimeType: 'image/png' })
		const files = await readdir(join(d, TRAIL_PICTURE_DIR))
		expect(files).toHaveLength(2)
		const rows = await readTrail(d)
		expect(rows[4]?.picture).toBeUndefined()
		expect(rows[3]?.picture).toBe(files.sort().at(-1))
	})

	it('a recorder over a real store writes the rows the reader returns', async () => {
		const d = await dir()
		const store = createTrailStore(d)
		let written: Promise<void> = Promise.resolve()
		const recorder = new TrailRecorder({
			sink: {
				record(r, p) {
					written = Promise.resolve(store.record(r, p))
					return written
				},
			},
			mode: () => 'text',
			now: FIXED,
		})
		recorder.noteCapture('c1', window)
		recorder.window(
			'c1',
			{ type: 'type_text', text: 'abc' },
			{ delivery: 'delivered_unverified', retrySafety: 'unsafe' },
			false,
		)
		await written
		const rows = await readTrail(d)
		expect(rows).toHaveLength(1)
		expect(rows[0]).toMatchObject({
			action: 'typed 3 characters',
			verdict: 'sent',
			window: 'Inbox - mail.example.com - Browser',
		})
	})
})
