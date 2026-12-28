import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	DICTATION_CLEANUP_MAX_BYTES,
	cleanupMaxLength,
	cleanupWaitMs,
	tidyDictation,
} from './dictation-cleanup.js'

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

const open = () => new AbortController().signal
const never = () => new Promise<string>(() => {})

describe('the clean-up of what was said', () => {
	it('gives the tidied text, with no Return, Tab or other control character in it', async () => {
		const ask = vi.fn(async () => ' Perşembe\n\tbuluşalım.\u2028 ')
		expect(await tidyDictation('salı yok perşembe buluşalım', open(), ask)).toBe(
			'Perşembe buluşalım.',
		)
		expect(ask).toHaveBeenCalledWith('salı yok perşembe buluşalım')
		expect(vi.getTimerCount()).toBe(0)
	})

	it('keeps the words as said where there is no reply, an empty one or a failure', async () => {
		const failed: unknown[] = []
		for (const ask of [
			async () => undefined,
			async () => '  \n ',
			async () => {
				throw new Error('offline')
			},
			() => {
				throw new Error('not connected')
			},
		]) {
			expect(await tidyDictation('as I said it', open(), ask, (error) => failed.push(error))).toBe(
				'as I said it',
			)
		}
		expect(failed).toHaveLength(2)
	})

	it('keeps the words as said where the reply grew past what tidying can add', async () => {
		const said = 'twenty characters ok'
		const limit = cleanupMaxLength(said.length)
		expect(limit).toBe(35)
		expect(await tidyDictation(said, open(), async () => 'x'.repeat(35))).toBe('x'.repeat(35))
		expect(await tidyDictation(said, open(), async () => 'x'.repeat(36))).toBe(said)
	})

	it('asks about nothing longer than it takes', async () => {
		const ask = vi.fn(async () => 'short')
		const said = 'ü'.repeat(DICTATION_CLEANUP_MAX_BYTES / 2 + 1)
		expect(await tidyDictation(said, open(), ask)).toBe(said)
		expect(ask).not.toHaveBeenCalled()
	})

	it('waits longer for a longer text, and never past nine seconds', () => {
		expect(cleanupWaitMs(100)).toBe(4_400)
		expect(cleanupWaitMs(5_000)).toBe(9_000)
	})

	it('gives up after the wait, and a late reply changes nothing', async () => {
		let answer: (text: string) => void = () => {}
		const late = new Promise<string>((resolve) => {
			answer = resolve
		})
		const seen: string[] = []
		void tidyDictation('abc', open(), () => late).then((text) => seen.push(text))
		await vi.advanceTimersByTimeAsync(cleanupWaitMs(3) - 1)
		expect(seen).toEqual([])
		await vi.advanceTimersByTimeAsync(1)
		expect(seen).toEqual(['abc'])
		answer('Abc.')
		await vi.advanceTimersByTimeAsync(0)
		expect(seen).toEqual(['abc'])
	})

	it('gives the words as said at once when the person asks, or the take is gone', async () => {
		const asked = new AbortController()
		const waiting = tidyDictation('abc', asked.signal, never)
		asked.abort()
		expect(await waiting).toBe('abc')
		expect(vi.getTimerCount()).toBe(0)
		const ask = vi.fn(async () => 'Abc.')
		expect(await tidyDictation('abc', asked.signal, ask)).toBe('abc')
		expect(ask).not.toHaveBeenCalled()
	})
})
