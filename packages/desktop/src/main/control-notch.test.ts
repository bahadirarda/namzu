import { execFile } from 'node:child_process'
import type { Display } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('node:child_process', async (importOriginal) => {
	const original = await importOriginal<typeof import('node:child_process')>()
	return { ...original, execFile: vi.fn(original.execFile) }
})

const { readControlNotch } = await import('./control-notch.js')
const nativePlatform = process.platform
const display: Pick<Display, 'id' | 'internal' | 'bounds'> = {
	id: 1,
	internal: true,
	bounds: { x: 0, y: 0, width: 1800, height: 1169 },
}
const mainScreen = {
	id: 1,
	main: true,
	frame: { x: 0, y: 0, width: 1800, height: 1169 },
	left: { x: 0, y: 1131, width: 791, height: 38 },
	right: { x: 1012, y: 1131, width: 788, height: 38 },
	safeTop: 38,
}

function setScreens(screens: unknown): void {
	vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
		const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void
		callback(null, JSON.stringify(screens), '')
	}) as unknown as typeof execFile)
}

beforeEach(() => {
	Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
	vi.mocked(execFile).mockReset()
})

afterEach(() => {
	Object.defineProperty(process, 'platform', { value: nativePlatform, configurable: true })
})

it('returns the notch gap only for a display whose ID and full bounds match AppKit', async () => {
	setScreens([mainScreen])

	expect(await readControlNotch(display)).toEqual({ x: 791, width: 221, height: 38 })
	expect(execFile).toHaveBeenCalledWith(
		'/usr/bin/osascript',
		expect.arrayContaining(['-l', 'JavaScript']),
		expect.objectContaining({ encoding: 'utf8', timeout: 1500, windowsHide: true }),
		expect.any(Function),
	)
})

it.each([
	['a different display ID', { ...mainScreen, id: 2 }],
	['a different display width', { ...mainScreen, frame: { ...mainScreen.frame, width: 1600 } }],
	['a different display origin', { ...mainScreen, frame: { ...mainScreen.frame, x: 100 } }],
])('fails closed for %s', async (_reason, screen) => {
	setScreens([screen])
	expect(await readControlNotch(display)).toBeUndefined()
})

it('requires a built-in display, unique screen records and a primary-screen transform', async () => {
	setScreens([mainScreen])
	expect(await readControlNotch({ ...display, internal: false })).toBeUndefined()
	expect(execFile).not.toHaveBeenCalled()

	vi.mocked(execFile).mockClear()
	setScreens([mainScreen, mainScreen])
	expect(await readControlNotch(display)).toBeUndefined()
	setScreens([{ ...mainScreen, main: false }])
	expect(await readControlNotch(display)).toBeUndefined()
})

it('rejects absent or implausible auxiliary areas and AppKit failures', async () => {
	setScreens([{ ...mainScreen, safeTop: 0 }])
	expect(await readControlNotch(display)).toBeUndefined()
	setScreens([{ ...mainScreen, right: { ...mainScreen.right, x: 800 } }])
	expect(await readControlNotch(display)).toBeUndefined()
	vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
		const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void
		callback(new Error('osascript unavailable'), '', '')
	}) as unknown as typeof execFile)
	expect(await readControlNotch(display)).toBeUndefined()
})

it('does not query AppKit on other platforms', async () => {
	Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
	expect(await readControlNotch(display)).toBeUndefined()
	expect(execFile).not.toHaveBeenCalled()
})
