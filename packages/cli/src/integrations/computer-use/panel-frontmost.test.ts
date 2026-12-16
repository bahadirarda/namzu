import { afterEach, expect, it, vi } from 'vitest'
import { verifyFrontmost } from './panel-frontmost.js'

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

it('does not report a window on missing evidence or cancellation', async () => {
	const stop = new AbortController()
	expect(await verifyFrontmost('/Applications/Notes.app', stop.signal, async () => undefined)).toBe(
		false,
	)
	stop.abort()
	await expect(verifyFrontmost('/Applications/Notes.app', stop.signal)).rejects.toMatchObject({
		name: 'AbortError',
	})
})
