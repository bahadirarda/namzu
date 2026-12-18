import { afterEach, expect, it, vi } from 'vitest'
import { verifyFrontmost } from './panel-frontmost.js'

// Use the fake clock for the imported promise timer as well as global timers.
vi.mock('node:timers/promises', () => ({
	setTimeout: (ms: number, _value: undefined, { signal }: { signal: AbortSignal }) =>
		new Promise<void>((resolve, reject) => {
			if (signal.aborted) return reject(signal.reason)
			const abort = () => {
				clearTimeout(timer)
				reject(signal.reason)
			}
			const timer = setTimeout(() => {
				signal.removeEventListener('abort', abort)
				resolve()
			}, ms)
			signal.addEventListener('abort', abort, { once: true })
		}),
}))

afterEach(() => {
	vi.useRealTimers()
})

it('waits for the selected bundle, never trusting the name alone', async () => {
	vi.useFakeTimers()
	const read = vi
		.fn()
		.mockResolvedValueOnce('/Other/Notes.app')
		.mockResolvedValue('/Applications/Notes.app')
	const result = verifyFrontmost('/Applications/Notes.app', new AbortController().signal, read)
	await vi.runAllTimersAsync()
	expect(await result).toBe(true)
	expect(read).toHaveBeenCalledTimes(2)
})

it('continues after a transiently unavailable observation', async () => {
	vi.useFakeTimers()
	const read = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue('/Applications/Notes.app')
	const result = verifyFrontmost('/Applications/Notes.app', new AbortController().signal, read)
	await vi.advanceTimersByTimeAsync(39)
	expect(read).toHaveBeenCalledTimes(1)
	await vi.advanceTimersByTimeAsync(1)
	expect(await result).toBe(true)
	expect(read).toHaveBeenCalledTimes(2)
})

it('returns false when the finite observation schedule finds no matching bundle', async () => {
	vi.useFakeTimers()
	const read = vi.fn(async () => undefined)
	const settled = vi.fn()
	const result = verifyFrontmost(
		'/Applications/Notes.app',
		new AbortController().signal,
		read,
	).then(settled)
	await vi.advanceTimersByTimeAsync(839)
	expect(read).toHaveBeenCalledTimes(5)
	expect(settled).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(1)
	await result
	expect(read).toHaveBeenCalledTimes(6)
	expect(settled).toHaveBeenCalledExactlyOnceWith(false)
})

it('stops observing immediately when a read actually fails', async () => {
	vi.useFakeTimers()
	const error = new Error('LaunchServices query failed')
	const read = vi.fn().mockRejectedValue(error)
	await expect(
		verifyFrontmost('/Applications/Notes.app', new AbortController().signal, read),
	).rejects.toBe(error)
	await vi.runAllTimersAsync()
	expect(read).toHaveBeenCalledOnce()
})

it('cancels a pending wait without another observation', async () => {
	vi.useFakeTimers()
	const stop = new AbortController()
	const read = vi.fn(async () => undefined)
	const cancelled = verifyFrontmost('/Applications/Notes.app', stop.signal, read).catch(
		(error: unknown) => error,
	)
	await vi.advanceTimersByTimeAsync(0)
	stop.abort()
	expect(await cancelled).toMatchObject({ name: 'AbortError' })
	await vi.runAllTimersAsync()
	await expect(verifyFrontmost('/Applications/Notes.app', stop.signal, read)).rejects.toMatchObject(
		{
			name: 'AbortError',
		},
	)
	expect(read).toHaveBeenCalledOnce()
})

it('discards a matching observation that completes after cancellation', async () => {
	const stop = new AbortController()
	let observed!: (bundle: string) => void
	const read = vi.fn(
		() =>
			new Promise<string>((resolve) => {
				observed = resolve
			}),
	)
	const result = verifyFrontmost('/Applications/Notes.app', stop.signal, read)
	stop.abort()
	observed('/Applications/Notes.app')
	await expect(result).rejects.toMatchObject({ name: 'AbortError' })
	expect(read).toHaveBeenCalledOnce()
})
