import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SQUIRREL_LETS_GO_MS, quitOnSignals } from './quit-signals.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/**
 * A process as the system sees it: the first listener of a signal claims it, the last one to go gives
 * it back, and Squirrel sets it to the default over whoever claimed it.
 */
function system() {
	const listeners = new Map<string, (() => void)[]>()
	const claimed = new Set<string>()
	const died = vi.fn()
	return {
		died,
		squirrelLetsGo: () => claimed.clear(),
		send(signal: string) {
			if (!claimed.has(signal)) return died(signal)
			for (const listener of listeners.get(signal) ?? []) listener()
		},
		host: {
			on(signal: string, listener: () => void) {
				const there = listeners.get(signal) ?? []
				if (there.length === 0) claimed.add(signal)
				listeners.set(signal, [...there, listener])
			},
			off(signal: string, listener: () => void) {
				const left = (listeners.get(signal) ?? []).filter((one) => one !== listener)
				if (left.length === 0) claimed.delete(signal)
				listeners.set(signal, left)
			},
		},
	}
}

function build() {
	const { host, ...rest } = system()
	const quit = vi.fn()
	const exit = vi.fn()
	return { ...rest, quit, exit, retake: quitOnSignals({ host, quit, exit }) }
}

it.each([
	['SIGHUP', 129],
	['SIGINT', 130],
	['SIGQUIT', 131],
	['SIGTERM', 143],
])('quits on %s, and ends at once when it comes again', (signal, code) => {
	const app = build()
	app.send(signal)
	expect(app.quit).toHaveBeenCalledOnce()
	expect(app.exit).not.toHaveBeenCalled()
	app.send(signal)
	expect(app.quit).toHaveBeenCalledOnce()
	expect(app.exit).toHaveBeenCalledExactlyOnceWith(code)
	expect(app.died).not.toHaveBeenCalled()
})

it('takes the signals back after an update is held ready, also when the word came first', () => {
	const app = build()
	app.retake()
	app.squirrelLetsGo()
	vi.advanceTimersByTime(SQUIRREL_LETS_GO_MS)
	app.send('SIGTERM')
	expect(app.died).not.toHaveBeenCalled()
	expect(app.quit).toHaveBeenCalledOnce()
	// One listener each: a second one would quit and end in the same breath.
	expect(app.exit).not.toHaveBeenCalled()
})
