import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { X11Connection } from '../adapters/x11/xproto.js'

vi.mock('node:net', () => ({
	connect: () => {
		// A server that never answers the connection: no connect, no error.
		const socket = new EventEmitter() as EventEmitter & {
			setNoDelay: () => void
			destroy: () => void
		}
		socket.setNoDelay = () => {}
		// Destroying a socket emits close, never error.
		socket.destroy = () => queueMicrotask(() => socket.emit('close'))
		return socket
	},
}))

afterEach(() => vi.useRealTimers())

describe('opening a display that never answers', () => {
	it('gives up with the timeout instead of waiting for ever', async () => {
		vi.useFakeTimers()
		const opened = X11Connection.open({ DISPLAY: 'silent:1' }, 5000)
		const result = expect(opened).rejects.toThrow(/did not answer in time/)
		await vi.advanceTimersByTimeAsync(5000)
		await result
	})
})
