import type { MacHoldKey } from '@namzu/computer-use'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	HOLD_CONFIRM_MS,
	HOLD_RETRY_MS,
	HOLD_SECOND_TAP_MS,
	HOLD_TAP_MS,
	type HoldDictation,
	HoldKey,
} from './dictate-anywhere-hold.js'

type Said = { down(): void; up(): void; other(): void; ended(): void }

function setup() {
	const did: string[] = []
	let next = 0
	let current: number | undefined
	const dictation: HoldDictation = {
		begin: () => {
			if (current !== undefined) return undefined
			did.push('begin')
			current = ++next
			return current
		},
		end: () => {
			did.push('end')
			current = undefined
		},
		cancel: () => {
			did.push('cancel')
			current = undefined
		},
		get current() {
			return current
		},
	}
	const watches: { key: MacHoldKey; said: Said; release: ReturnType<typeof vi.fn> }[] = []
	const watch = vi.fn((key: MacHoldKey, said: Said) => {
		const release = vi.fn()
		watches.push({ key, said, release })
		return release as unknown as () => void
	})
	const hold = new HoldKey({ watch, dictation })
	hold.sync('right-command')
	const said = () => watches.at(-1)?.said as Said
	const after = (ms: number) => vi.advanceTimersByTimeAsync(ms)
	/** Down for this long, then up. */
	const press = async (ms: number) => {
		said().down()
		await after(ms)
		said().up()
	}
	return {
		hold,
		did,
		watches,
		watch,
		said,
		after,
		press,
		/** Escape, the time limit or the press keys end the take where this key cannot see it. */
		elsewhere: () => {
			current = undefined
		},
		/** A take the press keys began. */
		taken: () => {
			current = 99
		},
	}
}

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

describe('the key held to speak', () => {
	it('starts listening once the key has been down 100 ms, and ends as it is let go', async () => {
		const run = setup()
		run.said().down()
		await run.after(HOLD_CONFIRM_MS - 1)
		expect(run.did).toEqual([])
		await run.after(1)
		expect(run.did).toEqual(['begin'])
		await run.after(2_000)
		run.said().up()
		expect(run.did).toEqual(['begin', 'end'])
	})

	it('starts nothing where the key is used with another one', async () => {
		const run = setup()
		// Command+C: the other key comes before the hold is taken.
		run.said().down()
		await run.after(40)
		run.said().other()
		await run.after(1_000)
		run.said().up()
		expect(run.did).toEqual([])
	})

	it('drops what it heard where another key comes while it is held', async () => {
		const run = setup()
		run.said().down()
		await run.after(600)
		run.said().other()
		expect(run.did).toEqual(['begin', 'cancel'])
		run.said().up()
		expect(run.did).toEqual(['begin', 'cancel'])
	})

	it('keeps listening after two quick taps, until the next press', async () => {
		const run = setup()
		await run.press(50)
		await run.after(HOLD_SECOND_TAP_MS)
		await run.press(50)
		expect(run.did).toEqual(['begin'])
		await run.after(30_000)
		expect(run.did).toEqual(['begin'])
		run.said().down()
		expect(run.did).toEqual(['begin', 'end'])
		// The release of the ending press starts nothing and is no tap.
		run.said().up()
		await run.press(50)
		expect(run.did).toEqual(['begin', 'end'])
	})

	it('keeps listening where the second press is held on, too', async () => {
		const run = setup()
		await run.press(50)
		await run.after(100)
		await run.press(1_000)
		await run.after(1_000)
		expect(run.did).toEqual(['begin'])
	})

	it('takes a second press that comes too late as a first one', async () => {
		const run = setup()
		await run.press(50)
		await run.after(HOLD_SECOND_TAP_MS + 1)
		await run.press(50)
		expect(run.did).toEqual([])
	})

	it('drops a press shorter than a quarter of a second, which counts as a tap', async () => {
		const run = setup()
		await run.press(HOLD_TAP_MS - 10)
		expect(run.did).toEqual(['begin', 'cancel'])
		await run.after(100)
		await run.press(50)
		expect(run.did).toEqual(['begin', 'cancel', 'begin'])
	})

	it('does not stay on where a tap was part of another key press', async () => {
		const run = setup()
		await run.press(50)
		run.said().down()
		await run.after(20)
		run.said().other()
		await run.after(1_000)
		expect(run.did).toEqual([])
		await run.press(50)
		expect(run.did).toEqual([])
	})

	it('leaves alone a take it did not begin', async () => {
		const run = setup()
		run.taken()
		await run.press(1_000)
		expect(run.did).toEqual([])
	})

	it('starts afresh after a take that was ended elsewhere', async () => {
		const run = setup()
		await run.press(50)
		await run.press(50)
		run.elsewhere()
		await run.after(1_000)
		await run.press(600)
		expect(run.did).toEqual(['begin', 'begin', 'end'])
		// And a release after Escape ends nothing.
		run.said().down()
		await run.after(600)
		run.elsewhere()
		run.said().up()
		expect(run.did).toEqual(['begin', 'begin', 'end', 'begin'])
	})
})

describe('when the key is watched', () => {
	it('watches the chosen key only, and nothing once it is off', () => {
		const run = setup()
		run.hold.sync('right-command')
		expect(run.watch).toHaveBeenCalledOnce()
		run.hold.sync('fn')
		expect(run.watches[0]?.release).toHaveBeenCalledOnce()
		expect(run.watches.map((watch) => watch.key)).toEqual(['right-command', 'fn'])
		run.hold.sync(undefined)
		expect(run.watches[1]?.release).toHaveBeenCalledOnce()
		run.hold.sync(undefined)
		expect(run.watch).toHaveBeenCalledTimes(2)
	})

	it('asks again where the key could not be watched yet', () => {
		const watch = vi.fn(() => undefined)
		const hold = new HoldKey({
			watch,
			dictation: { begin: () => 1, end() {}, cancel() {}, current: undefined },
		})
		hold.sync('fn')
		hold.sync('fn')
		expect(watch).toHaveBeenCalledTimes(2)
	})

	it('goes on asking where the watch could not begin, also after one that ended', async () => {
		const run = setup()
		run.watch.mockImplementationOnce(() => undefined as never)
		run.said().ended()
		await run.after(HOLD_RETRY_MS)
		expect(run.watch).toHaveBeenCalledTimes(2)
		await run.after(HOLD_RETRY_MS)
		expect(run.watch).toHaveBeenCalledTimes(3)
		await run.after(HOLD_RETRY_MS * 3)
		expect(run.watch).toHaveBeenCalledTimes(3)
		run.hold.dispose()
	})

	it('ends what is listening where the watch ends, keeping its words, and watches again', async () => {
		const run = setup()
		run.said().down()
		await run.after(600)
		run.said().ended()
		expect(run.did).toEqual(['begin', 'end'])
		await run.after(HOLD_RETRY_MS)
		expect(run.watch).toHaveBeenCalledTimes(2)
	})

	it('does not come back for a watch that was turned off', async () => {
		const run = setup()
		run.said().ended()
		run.hold.dispose()
		await run.after(HOLD_RETRY_MS * 3)
		expect(run.watch).toHaveBeenCalledOnce()
	})

	it('ends a take that stayed on when the setting goes off', async () => {
		const run = setup()
		await run.press(50)
		await run.press(50)
		run.hold.sync(undefined)
		expect(run.did).toEqual(['begin', 'end'])
	})
})
