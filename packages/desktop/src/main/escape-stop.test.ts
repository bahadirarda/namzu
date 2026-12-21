import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ESCAPE_READ_MS, ESCAPE_STOP_MS, EscapeStop } from './escape-stop.js'

describe('two Escape presses stop a live voice session', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	function watch(counts: (number | undefined | Error)[]) {
		let at = 0
		const read = vi.fn(async () => {
			const next = counts.length > 1 ? counts.shift() : counts[0]
			if (next instanceof Error) throw next
			return next
		})
		const single = vi.fn()
		const double = vi.fn()
		const stop = new EscapeStop(read, { single, double }, () => at)
		const step = async (ms = ESCAPE_READ_MS) => {
			at += ms
			await vi.advanceTimersByTimeAsync(ms)
		}
		return { stop, read, single, double, step }
	}

	it('starts counting at the first reading, so earlier presses do nothing', async () => {
		const { stop, single, double, step } = watch([7, 7, 7])
		stop.start()
		await step()
		await step()
		expect(single).not.toHaveBeenCalled()
		expect(double).not.toHaveBeenCalled()
		stop.stop()
	})

	it('reports one press, then a stop for a second within the window', async () => {
		const { stop, single, double, step } = watch([0, 1, 1, 1, 2])
		stop.start()
		await step()
		await step()
		expect(single).toHaveBeenCalledOnce()
		await step()
		await step()
		await step()
		expect(double).toHaveBeenCalledOnce()
		expect(single).toHaveBeenCalledOnce()
		stop.stop()
	})

	it('reports two presses further apart than the window as two single presses', async () => {
		// One press, the same count for longer than the window, then one more press.
		const quiet = ESCAPE_STOP_MS / ESCAPE_READ_MS + 1
		const { stop, single, double, step } = watch([0, 1, ...Array(quiet).fill(1), 2])
		stop.start()
		await step()
		await step()
		expect(single).toHaveBeenCalledOnce()
		for (let i = 0; i <= quiet; i++) await step()
		expect(single).toHaveBeenCalledTimes(2)
		expect(double).not.toHaveBeenCalled()
		stop.stop()
	})

	it('takes two presses between close readings as a stop, but not after a long silence', async () => {
		const close = watch([0, 2])
		close.stop.start()
		await close.step()
		await close.step()
		expect(close.double).toHaveBeenCalledOnce()
		close.stop.stop()

		const late = watch([0, undefined, 2])
		late.stop.start()
		await late.step()
		// The second reading has no answer; the third comes after more than the window.
		await late.step(ESCAPE_STOP_MS + ESCAPE_READ_MS)
		await late.step()
		expect(late.double).not.toHaveBeenCalled()
		expect(late.single).toHaveBeenCalledOnce()
		late.stop.stop()
	})

	it('changes nothing on a failed or missing reading, or a lower count from a restarted helper', async () => {
		const { stop, single, double, step } = watch([3, new Error('gone'), undefined, 1, 1])
		stop.start()
		for (let i = 0; i < 5; i++) await step()
		expect(single).not.toHaveBeenCalled()
		expect(double).not.toHaveBeenCalled()
		stop.stop()
	})

	it('reads one after another and stops reading once stopped', async () => {
		let release: (count: number) => void = () => {}
		const read = vi.fn(
			() =>
				new Promise<number>((resolve) => {
					release = resolve
				}),
		)
		const stop = new EscapeStop(read, { single: vi.fn(), double: vi.fn() })
		stop.start()
		await vi.advanceTimersByTimeAsync(ESCAPE_READ_MS * 5)
		// The first reading has not answered, so no second one started.
		expect(read).toHaveBeenCalledOnce()
		release(0)
		await vi.advanceTimersByTimeAsync(ESCAPE_READ_MS)
		expect(read).toHaveBeenCalledTimes(2)
		stop.stop()
		release(0)
		await vi.advanceTimersByTimeAsync(ESCAPE_READ_MS * 5)
		expect(read).toHaveBeenCalledTimes(2)
	})
})
