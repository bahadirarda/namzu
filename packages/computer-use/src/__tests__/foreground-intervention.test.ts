import { afterEach, describe, expect, it, vi } from 'vitest'
import { HumanIntervention } from '../foreground/intervention.js'

afterEach(() => vi.useRealTimers())

describe('human input during a turn', () => {
	it('detects hardware events while the model waits and stays latched until a fresh watch', async () => {
		vi.useFakeTimers()
		let inputRevision = 1
		const watch = new HumanIntervention(async () => ({
			idleMs: 500,
			inputRevision,
		}))
		const notify = vi.fn()
		watch.start(notify)
		await watch.check()
		inputRevision++
		await vi.advanceTimersByTimeAsync(1_000)
		expect(notify).toHaveBeenCalledTimes(1)
		await watch.check()
		expect(notify).toHaveBeenCalledTimes(1)
		const stop = watch.start(notify)
		await watch.check()
		expect(notify).toHaveBeenCalledTimes(1)
		stop()
		inputRevision++
		await vi.advanceTimersByTimeAsync(1_000)
		expect(notify).toHaveBeenCalledTimes(1)
	})

	it.each([
		['movement that counts', () => true, 0, 1],
		['movement by default', undefined, 0, 1],
		['movement that does not count', () => false, 0, 0],
		['a key or button although movement does not count', () => false, 1, 1],
	] as [string, (() => boolean) | undefined, number, number][])(
		'decides on %s',
		async (_, movementCounts, actions, calls) => {
			let moved = 0
			const watch = new HumanIntervention(async () => ({
				idleMs: 500,
				inputRevision: 10 + moved,
				actionRevision: 5 + (moved ? actions : 0),
			}))
			const notify = vi.fn()
			const stop = watch.start(notify, { movementCounts })
			await watch.check()
			moved = 3
			await watch.check()
			expect(notify).toHaveBeenCalledTimes(calls)
			stop()
		},
	)

	it.each([
		['a key, button or scroll', 1, 0, 0],
		['Escape', 1, 1, 1],
		['a key, where Escape cannot be seen', 1, undefined, 1],
	] as [string, number, number | undefined, number][])(
		'while the turn waits for the person instead, decides on %s',
		async (_, actions, escapes, calls) => {
			let acted = false
			const watch = new HumanIntervention(async () => ({
				idleMs: 500,
				inputRevision: 10 + (acted ? actions : 0),
				actionRevision: 5 + (acted ? actions : 0),
				...(escapes !== undefined ? { escapes: 2 + (acted ? escapes : 0) } : {}),
			}))
			const notify = vi.fn()
			const stop = watch.start(notify, {
				movementCounts: () => false,
				actionsCount: () => false,
			})
			await watch.check()
			acted = true
			await watch.check()
			expect(notify).toHaveBeenCalledTimes(calls)
			stop()
		},
	)

	it('discards a reading that completes after its turn was replaced', async () => {
		vi.useFakeTimers()
		let release!: (input: { idleMs: number; inputRevision: number }) => void
		const oldReading = new Promise<{ idleMs: number; inputRevision: number }>((resolve) => {
			release = resolve
		})
		const input = vi
			.fn<() => Promise<{ idleMs: number; inputRevision: number }>>()
			.mockResolvedValue({ idleMs: 500, inputRevision: 3 })
			.mockResolvedValueOnce({ idleMs: 500, inputRevision: 1 })
			.mockReturnValueOnce(oldReading)
		const first = vi.fn()
		const next = vi.fn()
		const watch = new HumanIntervention(input)
		watch.start(first)
		const previous = watch.check()
		await vi.advanceTimersByTimeAsync(0)
		const stop = watch.start(next)
		release({ idleMs: 500, inputRevision: 2 })
		await previous
		await watch.check()
		expect(first).not.toHaveBeenCalled()
		expect(next).not.toHaveBeenCalled()
		stop()
	})

	it('uses the exact hardware counter when the idle age changes', async () => {
		vi.useFakeTimers()
		let idleMs = 500
		const notify = vi.fn()
		const watch = new HumanIntervention(async () => ({
			idleMs,
			inputRevision: 1,
		}))
		const stop = watch.start(notify)
		await watch.check()
		idleMs = 5
		await watch.check()
		expect(notify).not.toHaveBeenCalled()
		stop()
	})

	it('rebaselines permission answers and detects subsequent input at dispatch', async () => {
		vi.useFakeTimers()
		let inputRevision = 1
		const notify = vi.fn()
		const watch = new HumanIntervention(async () => ({
			idleMs: 500,
			inputRevision,
		}))
		const stop = watch.start(notify)
		await watch.check()
		await watch.duringPrompt(async () => {
			inputRevision++
			await vi.advanceTimersByTimeAsync(1_000)
			await watch.check()
		})
		expect(notify).not.toHaveBeenCalled()
		inputRevision++
		await watch.check()
		expect(notify).toHaveBeenCalledOnce()
		stop()
	})

	it('detects elapsed input even after idle exceeds its previous value on older helpers', async () => {
		vi.useFakeTimers()
		let now = 0
		let idleMs = 20
		const notify = vi.fn()
		const watch = new HumanIntervention(
			async () => ({ idleMs }),
			() => now,
		)
		const stop = watch.start(notify)
		await watch.check()
		now += 1_000
		idleMs += 1_000
		await watch.check()
		expect(notify).not.toHaveBeenCalled()
		now += 4_000
		idleMs = 1_500
		await watch.check()
		expect(notify).toHaveBeenCalledOnce()
		stop()
	})
})
