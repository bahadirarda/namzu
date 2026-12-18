import { afterEach, expect, it, vi } from 'vitest'
import { verifyFrontmost } from './panel-frontmost.js'

const run = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (original) => {
	const { promisify } = await import('node:util')
	return {
		...(await original<object>()),
		execFile: Object.assign(vi.fn(), { [promisify.custom]: run }),
	}
})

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
	run.mockReset()
})

it('checks the frontmost bundle directly without passing the target to the script', async () => {
	const target = '/Applications/Microsoft Teams.app'
	const signal = new AbortController().signal
	run.mockResolvedValue({ stdout: `${JSON.stringify(target)}\n` })
	expect(await verifyFrontmost(target, signal)).toBe(true)
	expect(run).toHaveBeenCalledExactlyOnceWith(
		'/usr/bin/osascript',
		[
			'-l',
			'JavaScript',
			'-e',
			expect.stringContaining('NSWorkspace.sharedWorkspace.frontmostApplication'),
		],
		expect.objectContaining({ signal, timeout: 600 }),
	)
	expect(run.mock.calls[0][1][3]).not.toContain(target)
})

it('can confirm a cold launch after a timeout, missing data and a namesake in front', async () => {
	vi.useFakeTimers()
	const target = '/Applications/Microsoft Teams.app'
	run
		.mockRejectedValueOnce(Object.assign(new Error('slow observation'), { killed: true }))
		.mockResolvedValueOnce({ stdout: 'null' })
		.mockResolvedValueOnce({ stdout: 'incomplete' })
		.mockResolvedValue({ stdout: '"/Other/Microsoft Teams.app"' })
	const result = verifyFrontmost(target, new AbortController().signal)
	await vi.advanceTimersByTimeAsync(3000)
	expect(run).toHaveBeenCalledTimes(9)
	run.mockResolvedValue({ stdout: JSON.stringify(target) })
	await vi.runAllTimersAsync()
	expect(await result).toBe(true)
	expect(run).toHaveBeenCalledTimes(10)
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
	await vi.advanceTimersByTimeAsync(4399)
	expect(read).toHaveBeenCalledTimes(10)
	expect(settled).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(1)
	await result
	expect(read).toHaveBeenCalledTimes(11)
	expect(settled).toHaveBeenCalledExactlyOnceWith(false)
})

it('skips elapsed samples instead of adding slow reads to the cold start wait', async () => {
	vi.useFakeTimers()
	const read = vi.fn(async () => {
		await new Promise((resolve) => setTimeout(resolve, 600))
		return undefined
	})
	const result = verifyFrontmost('/Applications/Notes.app', new AbortController().signal, read)
	await vi.advanceTimersByTimeAsync(5000)
	expect(await result).toBe(false)
	expect(read).toHaveBeenCalledTimes(6)
})

it('stops observing immediately when a read actually fails', async () => {
	vi.useFakeTimers()
	const error = Object.assign(new Error('cannot run osascript'), { code: 'EACCES' })
	run.mockRejectedValue(error)
	await expect(
		verifyFrontmost('/Applications/Notes.app', new AbortController().signal),
	).rejects.toBe(error)
	await vi.runAllTimersAsync()
	expect(run).toHaveBeenCalledOnce()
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
