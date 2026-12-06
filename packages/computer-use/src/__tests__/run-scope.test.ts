import { describe, expect, it } from 'vitest'
import { RunScope, type RunState } from '../presence/run-scope.js'

/** A clock that only moves when the test says so. */
function manual(graceMs = 1_500) {
	let now = 0
	const timers = new Map<number, { at: number; fn: () => void }>()
	let next = 1
	const scope = new RunScope({
		graceMs,
		setTimer: (fn, ms) => {
			const id = next++
			timers.set(id, { at: now + ms, fn })
			return id
		},
		clearTimer: (handle) => {
			timers.delete(handle as number)
		},
	})
	const seen: (RunState | `idle:${string}`)[] = []
	scope.subscribe((state, reason) => seen.push(reason ? `idle:${reason}` : state))
	return {
		scope,
		seen,
		advance(ms: number) {
			now += ms
			for (const [id, t] of [...timers])
				if (t.at <= now) {
					timers.delete(id)
					t.fn()
				}
		},
	}
}

describe('RunScope', () => {
	it('begins with the first call and says so once', () => {
		const { scope, seen } = manual()
		scope.callStarted()
		scope.callFinished()
		scope.callStarted()
		expect(scope.state).toBe('active')
		expect(seen).toEqual(['active'])
	})

	it('stays active through the model thinking, then waits, then wakes with the next call', () => {
		const { scope, seen, advance } = manual()
		scope.callStarted()
		scope.callFinished()
		advance(1_499)
		expect(scope.state).toBe('active')
		advance(1)
		expect(scope.state).toBe('waiting')
		scope.callStarted()
		expect(scope.state).toBe('active')
		expect(seen).toEqual(['active', 'waiting', 'active'])
	})

	it('does not start waiting while a call is still in flight', () => {
		const { scope, advance } = manual()
		scope.callStarted()
		scope.callStarted()
		scope.callFinished()
		advance(10_000)
		expect(scope.state).toBe('active')
		scope.callFinished()
		advance(1_500)
		expect(scope.state).toBe('waiting')
	})

	it.each(['turn', 'stop', 'lease', 'idle', 'dispose'] as const)(
		'ends on %s and starts again after',
		(reason) => {
			const { scope, seen, advance } = manual()
			scope.callStarted()
			scope.callFinished()
			scope.end(reason)
			expect(scope.state).toBe('idle')
			// The grace that was running does not bring a finished run back.
			advance(10_000)
			expect(scope.state).toBe('idle')
			scope.callStarted()
			expect(seen).toEqual(['active', `idle:${reason}`, 'active'])
		},
	)

	it('says nothing when it ends with no run, and ignores a late finish', () => {
		const { scope, seen } = manual()
		scope.end('turn')
		scope.callFinished()
		expect(seen).toEqual([])
		expect(scope.running).toBe(false)
	})

	it('lets a listener leave', () => {
		const scope = new RunScope()
		const seen: RunState[] = []
		const off = scope.subscribe((s) => seen.push(s))
		scope.callStarted()
		off()
		scope.end('turn')
		expect(seen).toEqual(['active'])
	})
})
