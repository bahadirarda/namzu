import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReplyArrivalContext, createThrottle, useReplyText } from './throttled-text.js'

describe('createThrottle', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(1_000_000)
	})
	afterEach(() => vi.useRealTimers())

	it('delivers the first value at once', () => {
		const seen: string[] = []
		const throttle = createThrottle((value: string) => seen.push(value), 50)
		throttle.push('a')
		expect(seen).toEqual(['a'])
	})

	it('holds a burst back and delivers only its last value when the interval ends', () => {
		const seen: string[] = []
		const throttle = createThrottle((value: string) => seen.push(value), 50)
		throttle.push('a')
		for (const value of ['b', 'c', 'd']) {
			vi.advanceTimersByTime(10)
			throttle.push(value)
		}
		expect(seen).toEqual(['a'])
		vi.advanceTimersByTime(19)
		expect(seen).toEqual(['a'])
		vi.advanceTimersByTime(1)
		expect(seen).toEqual(['a', 'd'])
	})

	it('turns a stream of one delta per 16 ms into one change per 50 ms', () => {
		const seen: number[] = []
		const throttle = createThrottle((value: number) => seen.push(value), 50)
		for (let delta = 0; delta < 100; delta++) {
			throttle.push(delta)
			vi.advanceTimersByTime(16)
		}
		vi.advanceTimersByTime(50)
		expect(seen.length).toBeLessThanOrEqual(Math.ceil((100 * 16) / 50) + 2)
		expect(seen.at(-1)).toBe(99)
	})

	it('delivers at once again after a quiet interval', () => {
		const seen: string[] = []
		const throttle = createThrottle((value: string) => seen.push(value), 50)
		throttle.push('a')
		vi.advanceTimersByTime(50)
		throttle.push('b')
		expect(seen).toEqual(['a', 'b'])
	})

	it('flush delivers now and drops the waiting value', () => {
		const seen: string[] = []
		const throttle = createThrottle((value: string) => seen.push(value), 50)
		throttle.push('a')
		throttle.push('b')
		throttle.flush('final')
		vi.advanceTimersByTime(200)
		expect(seen).toEqual(['a', 'final'])
	})

	it('cancel drops the waiting value', () => {
		const seen: string[] = []
		const throttle = createThrottle((value: string) => seen.push(value), 50)
		throttle.push('a')
		throttle.push('b')
		throttle.cancel()
		vi.advanceTimersByTime(200)
		expect(seen).toEqual(['a'])
		expect(vi.getTimerCount()).toBe(0)
	})
})

// Only React's DOM mutations: the hook draws nothing, it is asked what it would draw.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	childNodes: MemoryNode[] = []
	nodeType = 1
	nodeName = 'DIV'
	tagName = 'DIV'
	constructor(readonly ownerDocument: unknown) {}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	addEventListener() {}
	removeEventListener() {}
}

describe('the text a reply draws', () => {
	const listeners = new Set<() => void>()
	let hidden = false
	let reduced = false
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(1_000_000)
		hidden = false
		reduced = false
		listeners.clear()
		const view = {
			HTMLIFrameElement: class {},
			addEventListener() {},
			removeEventListener() {},
			matchMedia: () => ({ matches: reduced }),
		}
		const document = {
			nodeType: 9,
			get hidden() {
				return hidden
			},
			activeElement: null,
			defaultView: view,
			addEventListener: (type: string, listener: () => void) => {
				if (type === 'visibilitychange') listeners.add(listener)
			},
			removeEventListener: (type: string, listener: () => void) => {
				if (type === 'visibilitychange') listeners.delete(listener)
			},
		}
		vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
		vi.stubGlobal('window', view)
		vi.stubGlobal('document', document)
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.useRealTimers()
	})

	interface Props {
		text: string
		writing: boolean
		done?: boolean
		node?: { current: Element }
	}

	/** A reply that arrives while its conversation is on screen (`arrived`), or was there before. */
	async function reply(first: Props, arrived = true) {
		let drawn: ReturnType<typeof useReplyText> = { text: '', runs: undefined }
		function Probe({ text, writing, done, node }: Props) {
			drawn = useReplyText(text, {
				live: writing,
				writing,
				...(done ? { done } : {}),
				...(node ? { node } : {}),
			})
			return null
		}
		const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
		const show = (props: Props) =>
			act(() =>
				flushSync(() =>
					root.render(
						createElement(
							ReplyArrivalContext.Provider,
							{ value: { current: arrived } },
							createElement(Probe, props),
						),
					),
				),
			)
		await show(first)
		return {
			show,
			drawn: () => drawn,
			pass: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
			unmount: () => act(() => flushSync(() => root.unmount())),
		}
	}

	const words = 'One two three four five six seven eight nine ten eleven twelve thirteen. '.repeat(
		3,
	)

	it('comes in runs that end at a word until all of it is shown', async () => {
		const r = await reply({ text: words, writing: true })
		const seen = [r.drawn().text]
		for (let i = 0; i < 100 && r.drawn().text !== words; i++) {
			await r.pass(50)
			if (r.drawn().text !== seen.at(-1)) seen.push(r.drawn().text)
		}
		expect(seen.length).toBeGreaterThan(4)
		expect(seen[0]?.length).toBeLessThan(40)
		expect(seen.at(-1)).toBe(words)
		for (const text of seen.slice(0, -1)) expect(words.startsWith(text)).toBe(true)
		await r.unmount()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('is not played again when it was on screen before', async () => {
		const r = await reply({ text: words, writing: true }, false)
		expect(r.drawn()).toEqual({ text: words, runs: undefined })
		await r.unmount()
	})

	it('shows the rest the moment the writing stops, and forgets the runs once they are full', async () => {
		const r = await reply({ text: words, writing: true })
		await r.show({ text: words, writing: false })
		expect(r.drawn().text).toBe(words)
		expect(r.drawn().runs?.length).toBeGreaterThan(0)
		await r.pass(400)
		expect(r.drawn().runs).toBeUndefined()
		await r.unmount()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('keeps the spans while the reader has words of the reply selected', async () => {
		let selected = true
		const node = {
			current: {
				getBoundingClientRect: () => ({ bottom: 0 }),
				ownerDocument: {
					getSelection: () => ({
						isCollapsed: !selected,
						rangeCount: 1,
						getRangeAt: () => ({ intersectsNode: () => true }),
					}),
				},
			} as unknown as Element,
		}
		const r = await reply({ text: words, writing: true, node })
		await r.show({ text: words, writing: false, node })
		await r.pass(1_000)
		expect(r.drawn().runs?.length).toBeGreaterThan(0)
		selected = false
		await r.pass(400)
		expect(r.drawn().runs).toBeUndefined()
		await r.unmount()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('shows everything at once while the window is hidden', async () => {
		const r = await reply({ text: words, writing: true })
		hidden = true
		await act(() => {
			for (const listener of listeners) listener()
		})
		expect(r.drawn()).toEqual({ text: words, runs: undefined })
		await r.unmount()
	})

	it('keeps the pace without fading under reduced motion', async () => {
		reduced = true
		const r = await reply({ text: words, writing: true })
		expect(r.drawn().text.length).toBeLessThan(words.length)
		expect(r.drawn().runs).toBeUndefined()
		await r.unmount()
	})
})
