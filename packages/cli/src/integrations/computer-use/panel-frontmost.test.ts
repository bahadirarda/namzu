import { afterEach, expect, it, vi } from 'vitest'
import { verifyFrontmost } from './panel-frontmost.js'

const run = vi.hoisted(() => vi.fn())
const lstat = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', async (original) => ({ ...(await original<object>()), lstat }))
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
	lstat.mockReset()
})

const sample = (path: string, ready = true) => ({ path, ready })

it('checks the frontmost bundle directly without passing the target to the script', async () => {
	const target = '/Applications/Microsoft Teams.app'
	const signal = new AbortController().signal
	run.mockResolvedValue({ stdout: `${JSON.stringify(sample(target))}\n` })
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
	expect(run.mock.calls[0][1][3]).toContain('app.finishedLaunching')
	expect(lstat).not.toHaveBeenCalled()
})

it('can confirm a cold launch after a timeout, missing data and a namesake in front', async () => {
	vi.useFakeTimers()
	const target = '/Applications/Microsoft Teams.app'
	run
		.mockRejectedValueOnce(Object.assign(new Error('slow observation'), { killed: true }))
		.mockResolvedValueOnce({ stdout: 'null' })
		.mockResolvedValueOnce({ stdout: 'incomplete' })
		.mockResolvedValue({ stdout: JSON.stringify(sample('/Other/Microsoft Teams.app')) })
	const result = verifyFrontmost(target, new AbortController().signal)
	await vi.advanceTimersByTimeAsync(3000)
	expect(run).toHaveBeenCalledTimes(9)
	run.mockResolvedValue({ stdout: JSON.stringify(sample(target)) })
	await vi.runAllTimersAsync()
	expect(await result).toBe(true)
	expect(run).toHaveBeenCalledTimes(10)
})

it('waits for the selected bundle, never trusting the name alone', async () => {
	vi.useFakeTimers()
	const read = vi
		.fn()
		.mockResolvedValueOnce(sample('/Other/Notes.app'))
		.mockResolvedValue(sample('/Applications/Notes.app'))
	const result = verifyFrontmost('/Applications/Notes.app', new AbortController().signal, read)
	await vi.runAllTimersAsync()
	expect(await result).toBe(true)
	expect(read).toHaveBeenCalledTimes(2)
	expect(lstat).not.toHaveBeenCalled()
})

it('continues after a transiently unavailable observation', async () => {
	vi.useFakeTimers()
	const read = vi
		.fn()
		.mockResolvedValueOnce(undefined)
		.mockResolvedValue(sample('/Applications/Notes.app'))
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

it.each(['ready', 'still launching', 'replaced', 'other app launching', 'malformed'] as const)(
	'allows one bounded readiness check only for the right app starting in front (%s)',
	async (state) => {
		vi.useFakeTimers()
		const target = '/Applications/Notes.app'
		const other = '/Elsewhere/Notes.app'
		const waiting =
			state === 'malformed'
				? { path: target, ready: 'false' }
				: sample(state === 'other app launching' ? other : target, false)
		run.mockResolvedValue({ stdout: JSON.stringify(waiting) })
		const result = verifyFrontmost(target, new AbortController().signal)
		await vi.advanceTimersByTimeAsync(4400)
		expect(run).toHaveBeenCalledTimes(11)
		run.mockResolvedValue({
			stdout: JSON.stringify(
				sample(state === 'replaced' ? other : target, state !== 'still launching'),
			),
		})
		await vi.runAllTimersAsync()
		expect(await result).toBe(state === 'ready')
		expect(run).toHaveBeenCalledTimes(
			state === 'other app launching' || state === 'malformed' ? 11 : 12,
		)
	},
)

it.each([
	'same',
	'different file',
	'different volume',
	'symlink',
	'unreadable',
	'cancelled',
] as const)('checks a macOS mount or spelling alias by file identity (%s)', async (state) => {
	vi.useFakeTimers()
	const stop = new AbortController()
	const target = '/Applications/Café.app'
	const actual = '/System/Volumes/Data/Applications/CAFE\u0301.app'
	const read = vi.fn().mockResolvedValueOnce(sample(actual)).mockResolvedValue(undefined)
	lstat.mockImplementation(async (path: string) => {
		const alias = path === actual
		if (alias && state === 'unreadable') throw new Error('unavailable')
		if (alias && state === 'cancelled') stop.abort()
		return {
			isDirectory: () => !(alias && state === 'symlink'),
			dev: alias && state === 'different volume' ? 2n : 1n,
			ino: alias && state === 'different file' ? 9007199254740993n : 9007199254740992n,
		}
	})
	const result = verifyFrontmost(target, stop.signal, read).catch((error: unknown) => error)
	await vi.runAllTimersAsync()
	if (state === 'cancelled') expect(await result).toMatchObject({ name: 'AbortError' })
	else expect(await result).toBe(state === 'same')
	expect(lstat.mock.calls).toEqual([
		[target, { bigint: true }],
		[actual, { bigint: true }],
	])
	expect(read).toHaveBeenCalledTimes(state === 'same' || state === 'cancelled' ? 1 : 11)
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
	let observed!: (bundle: ReturnType<typeof sample>) => void
	const read = vi.fn(
		() =>
			new Promise<ReturnType<typeof sample>>((resolve) => {
				observed = resolve
			}),
	)
	const result = verifyFrontmost('/Applications/Notes.app', stop.signal, read)
	stop.abort()
	observed(sample('/Applications/Notes.app'))
	await expect(result).rejects.toMatchObject({ name: 'AbortError' })
	expect(read).toHaveBeenCalledOnce()
})
