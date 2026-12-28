/**
 * Speaking into any app through the native Windows helper, client side: what is asked of the helper
 * and how its answers are read. The helper is a fake that answers with the lines of
 * `conformance/namzu-native/`, which the Rust side is held to as well.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
	WINDOWS_HOLD_KEYS,
	createWindowsDictationHelper,
	watchWindowsHoldKey,
} from '../native/dictation.js'
import type { NativeChannel } from '../native/process.js'
import { shareNativeProcess } from '../native/shared.js'

const vectors = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../../../../conformance/namzu-native/protocol.json', import.meta.url)),
		'utf8',
	),
) as { replies: { name: string; op: string; wire: Record<string, unknown> }[] }

function vector(name: string): Record<string, unknown> {
	const found = vectors.replies.find((r) => r.name === name)
	if (!found) throw new Error(`no vector named ${name}`)
	return found.wire
}

const HELLO = {
	ok: true,
	version: '0.1.0',
	buildHash: 'abc',
	arch: 'x86_64',
	osBuild: '26100',
	caps: ['monitor', 'dictation', 'hold', 'sound'],
	dpiAwareness: 'perMonitorV2',
}

/** Answers what it has an answer for; `hold.wait` waits until the test says what the key did. */
class FakeHelper implements NativeChannel {
	readonly requests: Record<string, any>[] = []
	answers: Record<string, Record<string, unknown>> = {
		hello: HELLO,
		'monitor.start': { ok: true, input: true, foreground: false },
		'monitor.stop': { ok: true },
		'hold.start': vector('hold.start'),
		'hold.stop': vector('hold.stop'),
		'sound.quiet': vector('sound.quiet'),
		'sound.restore': vector('sound.restore'),
		'dictation.target': vector('dictation.target, a text field'),
		'dictation.place': vector('dictation.place, the same field'),
		'dictation.person': vector('dictation.person'),
		'dictation.type': vector('dictation.type, all of it'),
	}
	killed = 0
	private line: ((line: string) => void) | undefined
	private waiting: number | undefined
	private asked: (() => void) | undefined
	write(line: string): void {
		const request = JSON.parse(line) as Record<string, any>
		this.requests.push(request)
		if (request.op === 'cancel' && request.target === this.waiting) this.waiting = undefined
		if (request.op === 'hold.wait') {
			this.waiting = request.id
			this.asked?.()
			return
		}
		const answer = this.answers[request.op]
		if (answer) this.line?.(JSON.stringify({ ...answer, id: request.id }))
	}
	/** Resolves once a `hold.wait` is unanswered. */
	async wait(): Promise<void> {
		if (this.waiting !== undefined) return
		await new Promise<void>((resolve) => {
			this.asked = resolve
		})
		this.asked = undefined
	}
	async say(reply: Record<string, unknown>): Promise<void> {
		await this.wait()
		const id = this.waiting
		this.waiting = undefined
		this.line?.(JSON.stringify({ ...reply, id }))
	}
	onLine(handler: (line: string) => void): void {
		this.line = handler
	}
	onExit(): void {}
	kill(): void {
		this.killed++
	}
	ops(): string[] {
		return this.requests.map((r) => r.op).filter((op) => op !== 'hello')
	}
	last(op: string): Record<string, any> | undefined {
		return this.requests.filter((r) => r.op === op).at(-1)
	}
}

const helperFor = (fake: FakeHelper) =>
	createWindowsDictationHelper({
		executable: 'namzu-native.exe',
		spawnHelper: () => fake,
	})

const PART = {
	windowId: 'w:0000000000010a2c:4120',
	pid: 4120,
	text: 'Selam dostum',
	expiresAt: 0,
	exclude: [100],
	dictation: 1,
}

describe('the Windows dictation helper', () => {
	it('says where the person is, with the program named as a window list names it', async () => {
		const fake = new FakeHelper()
		const helper = helperFor(fake)
		await expect(helper.target()).resolves.toEqual({
			token: 1,
			accessibility: true,
			field: 'text',
			terminal: false,
			app: 'notepad',
			pid: 4120,
			windowId: 'w:0000000000010a2c:4120',
		})
		fake.answers['dictation.target'] = vector('dictation.target, a password field')
		await expect(helper.target()).resolves.toMatchObject({
			field: 'password',
			app: 'host',
			file: 'app',
		})
		// A field the system would not describe is passed on as it is: it is never listened in.
		fake.answers['dictation.target'] = vector('dictation.target, the system would not say')
		await expect(helper.target()).resolves.toMatchObject({
			field: 'unknown',
			terminal: true,
		})
		// Nothing of the person's is counted for a question about the field.
		expect(fake.ops()).not.toContain('monitor.start')
	})

	it('counts the keyboard from before the place is asked about until the words are dealt with', async () => {
		const fake = new FakeHelper()
		const helper = helperFor(fake)
		await expect(helper.place(1)).resolves.toEqual({
			accessibility: true,
			same: true,
			field: 'text',
			before: 'm.',
			actionRevision: 12,
		})
		expect(fake.ops()).toEqual(['monitor.start', 'dictation.place'])
		expect(fake.last('monitor.start')?.hooks).toEqual(['input'])
		await helper.type({ ...PART, actionRevision: 12 })
		expect(fake.last('dictation.type')).toMatchObject({
			token: 1,
			text: 'Selam dostum',
			revision: 12,
		})
		await helper.type({ ...PART, text: 'and more', continues: true })
		// The later part is held to the same count, so a key pressed in between stops it.
		expect(fake.last('dictation.type')).toMatchObject({ text: 'and more', revision: 12 })
		await helper.type({ ...PART, dictation: 2 })
		expect(fake.last('dictation.type')).not.toHaveProperty('revision')
		await helper.done?.()
		await helper.done?.()
		expect(fake.ops().filter((op) => op === 'monitor.stop')).toHaveLength(1)
	})

	it("never stops screen control's watch for a person along with its own", async () => {
		const started: FakeHelper[] = []
		const options = {
			executable: 'namzu-native.exe',
			spawnHelper: () => {
				const fake = new FakeHelper()
				started.push(fake)
				return fake
			},
		}
		const control = shareNativeProcess(options)
		await control.request({ op: 'monitor.start' }, 1_000)
		const helper = createWindowsDictationHelper(options)
		await helper.place(1)
		await helper.done?.()
		await helper.close()
		expect(started).toHaveLength(2)
		expect(started[0]?.ops()).toEqual(['monitor.start'])
		expect(started[1]?.ops()).toContain('monitor.stop')
		await control.close()
	})

	it('tells the helper that the words go into an editor that can hold a terminal', async () => {
		const fake = new FakeHelper()
		const helper = helperFor(fake)
		await helper.type({ ...PART, editor: true })
		expect(fake.last('dictation.type')).toMatchObject({ editor: true })
		// The line is the one the Rust side is held to.
		expect(Object.keys(fake.last('dictation.type') ?? {})).toContain('editor')
		await helper.type(PART)
		expect(fake.last('dictation.type')).not.toHaveProperty('editor')
	})

	it('asks whether the person presses something right now', async () => {
		await expect(helperFor(new FakeHelper()).personActing()).resolves.toBe(false)
	})

	it.each([
		['window', 'visual_owner'],
		['control', 'visual_owner'],
		['input', 'visual_input'],
		['secure', 'visual_secure'],
		['terminal', 'visual_terminal'],
		['elevated', 'visual_event'],
		['blocked', 'visual_event'],
	])('says why nothing was typed when the helper stops for %s', async (stopped, code) => {
		const fake = new FakeHelper()
		fake.answers['dictation.type'] = { ok: true, typed: 0, stopped }
		await expect(helperFor(fake).type(PART)).rejects.toMatchObject({ code })
	})

	it('says how much went out when typing stopped partway', async () => {
		const fake = new FakeHelper()
		fake.answers['dictation.type'] = vector('dictation.type, stopped by the person')
		await expect(helperFor(fake).type({ ...PART, text: 'x'.repeat(40) })).resolves.toEqual({
			typed: 16,
			stopped: 'input',
		})
	})

	it('never asks for text to be typed into a program it was told to leave alone', async () => {
		const fake = new FakeHelper()
		await expect(helperFor(fake).type({ ...PART, exclude: [4120] })).rejects.toMatchObject({
			code: 'visual_owner',
		})
		expect(fake.ops()).not.toContain('dictation.type')
	})

	it('cannot be used with a helper that has no dictation', async () => {
		const fake = new FakeHelper()
		fake.answers.hello = { ...HELLO, caps: ['monitor'] }
		const helper = helperFor(fake)
		await expect(helper.prepare()).resolves.toBe(false)
		await expect(helper.target()).rejects.toMatchObject({
			code: 'unavailable',
		})
		await expect(helperFor(new FakeHelper()).prepare()).resolves.toBe(true)
	})
})

describe('the held key on Windows', () => {
	function watched(fake: FakeHelper, spawnHelper = () => fake) {
		const said: string[] = []
		const ended = vi.fn()
		const release = watchWindowsHoldKey({
			executable: 'namzu-native.exe',
			spawnHelper,
			key: 'right-control',
			down: () => said.push('down'),
			up: () => said.push('up'),
			other: () => said.push('other'),
			ended,
		})
		return { said, ended, release }
	}

	it('offers Right Ctrl first, and no key the helper cannot watch', () => {
		expect(WINDOWS_HOLD_KEYS).toEqual(['right-control', 'right-shift'])
	})

	it('tells what the one key did, asking for what came after the last it heard', async () => {
		const fake = new FakeHelper()
		const { said, ended, release } = watched(fake)
		await fake.say(vector('hold.wait, held and let go'))
		await fake.say(vector('hold.wait, another key'))
		await fake.wait()
		expect(said).toEqual(['down', 'up', 'other'])
		expect(fake.last('hold.start')?.key).toBe('right-control')
		expect(fake.requests.filter((r) => r.op === 'hold.wait').map((r) => r.after)).toEqual([0, 2, 3])
		expect(ended).not.toHaveBeenCalled()
		release()
	})

	it('says that the watch ended when the helper says so', async () => {
		const fake = new FakeHelper()
		const ended = new Promise<void>((resolve) => {
			watchWindowsHoldKey({
				executable: 'namzu-native.exe',
				spawnHelper: () => fake,
				key: 'right-shift',
				down: () => {},
				up: () => {},
				other: () => {},
				ended: resolve,
			})
		})
		await fake.say(vector('hold.wait, the watch over'))
		await ended
	})

	it('stops the helper watching once it is let go, and says nothing more', async () => {
		const fake = new FakeHelper()
		const spawnHelper = () => fake
		const first = watched(fake, spawnHelper)
		await fake.wait()
		first.release()
		first.release()
		// A second watch begins only after the first one's stop has gone to the helper.
		const second = watched(fake, spawnHelper)
		await fake.say(vector('hold.wait, held and let go'))
		await fake.wait()
		const holds = fake.ops().filter((op) => op === 'hold.start' || op === 'hold.stop')
		expect(holds).toEqual(['hold.start', 'hold.stop', 'hold.start'])
		expect(first.said).toEqual([])
		expect(first.ended).not.toHaveBeenCalled()
		expect(second.said).toEqual(['down', 'up'])
		second.release()
	})
})

describe('a Windows helper that can no longer start', () => {
	/** Helpers in the order they were started; the first never greets. */
	function slowFirst() {
		const started: FakeHelper[] = []
		const spawnHelper = () => {
			const fake = new FakeHelper()
			if (!started.length)
				fake.answers = Object.fromEntries(
					Object.entries(fake.answers).filter(([op]) => op !== 'hello'),
				)
			started.push(fake)
			return fake
		}
		return { started, options: { executable: 'namzu-native.exe', spawnHelper } }
	}

	/** The greeting is waited for this long, and no longer. */
	const GREETING_MS = 10_000

	it('is let go, and the next question takes a new one', async () => {
		vi.useFakeTimers()
		try {
			const { started, options } = slowFirst()
			const helper = createWindowsDictationHelper(options)
			const first = helper.prepare()
			await vi.advanceTimersByTimeAsync(GREETING_MS)
			await expect(first).resolves.toBe(false)
			await expect(helper.prepare()).resolves.toBe(true)
			await expect(helper.target()).resolves.toMatchObject({ field: 'text' })
			expect(started).toHaveLength(2)
			await helper.close()
		} finally {
			vi.useRealTimers()
		}
	})

	it('does not keep the held key on a process that dictation still holds', async () => {
		vi.useFakeTimers()
		try {
			const { started, options } = slowFirst()
			const helper = createWindowsDictationHelper(options)
			const first = helper.prepare()
			await vi.advanceTimersByTimeAsync(GREETING_MS)
			await expect(first).resolves.toBe(false)
			const release = watchWindowsHoldKey({
				...options,
				key: 'right-control',
				down: () => {},
				up: () => {},
				other: () => {},
				ended: () => {},
			})
			await vi.advanceTimersByTimeAsync(0)
			expect(started[1]?.ops()).toContain('hold.start')
			// Dictation joins the watch in the new one.
			await expect(helper.prepare()).resolves.toBe(true)
			expect(started).toHaveLength(2)
			release()
			await vi.advanceTimersByTimeAsync(0)
			await helper.close()
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('the sound of the computer while a person speaks', () => {
	it('is put back after it was quieted, also where the two are asked at once', async () => {
		const fake = new FakeHelper()
		const helper = helperFor(fake)
		// The helper is not up yet: the restore must still go after the quiet.
		await Promise.all([helper.quietSound?.(), helper.restoreSound?.()])
		expect(fake.ops()).toEqual(['sound.quiet', 'sound.restore'])
		await helper.close()
	})

	it('is not quieted for a take that is already over, and nothing is asked then', async () => {
		const fake = new FakeHelper()
		const helper = helperFor(fake)
		const over = new AbortController()
		const quiet = helper.quietSound?.(over.signal)
		over.abort()
		await quiet
		await helper.restoreSound?.()
		expect(fake.ops()).not.toContain('sound.quiet')
		await helper.close()
	})

	it('is left alone by a native helper that cannot do it', async () => {
		const fake = new FakeHelper()
		fake.answers.hello = { ...HELLO, caps: ['monitor', 'dictation', 'hold'] }
		const helper = helperFor(fake)
		await expect(helper.quietSound?.()).rejects.toMatchObject({ code: 'unavailable' })
		expect(fake.ops()).not.toContain('sound.quiet')
		await helper.close()
	})
})
