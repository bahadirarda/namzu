import { describe, expect, it, vi } from 'vitest'
import {
	recoverCutShortSwap,
	removeHelperCopies,
	scheduleLeftoverSweep,
	swapNotePath,
	swapWasCutShort,
	sweepDelayMs,
} from './update-gc.js'
import { helperPath } from './update-handover.js'

const installDir = 'C:\\Users\\ada\\AppData\\Local\\Programs\\Namzu'
const resourcesPath = `${installDir}\\resources`
const note = swapNotePath(installDir)

const withNote = (phase: string) => ({
	exists: (p: string) => p === note || p === helperPath(resourcesPath),
	read: () => JSON.stringify({ phase, version: '2.0.0' }),
})

describe('a swap that was cut short', () => {
	it('is told by a note that still says swapping', () => {
		expect(swapWasCutShort(installDir, withNote('swapping'))).toBe(true)
		expect(swapWasCutShort(installDir, withNote('done'))).toBe(false)
		expect(swapWasCutShort(installDir, withNote('rolled-back'))).toBe(false)
		expect(swapWasCutShort(installDir, { exists: () => false })).toBe(false)
		expect(swapWasCutShort(installDir, { exists: () => true, read: () => 'not json' })).toBe(false)
	})

	it('runs the helper in recovery mode with the folder and the user-data folder', async () => {
		const run = vi.fn(async () => undefined)
		const done = await recoverCutShortSwap(
			{ installDir, resourcesPath, userData: 'C:\\Roaming\\Namzu' },
			{ ...withNote('swapping'), run },
		)
		expect(done).toBe(true)
		expect(run).toHaveBeenCalledWith(helperPath(resourcesPath), [
			'--recover',
			installDir,
			'--user-data',
			'C:\\Roaming\\Namzu',
		])
	})

	it('does nothing when the note is settled or the helper is not packed', async () => {
		const run = vi.fn(async () => undefined)
		const input = { installDir, resourcesPath, userData: 'u' }
		expect(await recoverCutShortSwap(input, { ...withNote('done'), run })).toBe(false)
		expect(
			await recoverCutShortSwap(input, {
				exists: (p) => p === note,
				read: () => '{"phase":"swapping"}',
				run,
			}),
		).toBe(false)
		expect(run).not.toHaveBeenCalled()
	})
})

describe('the leftover sweep', () => {
	it('runs a minute after start, not before', () => {
		const run = vi.fn(async () => undefined)
		let fire: () => void = () => undefined
		let delay = 0
		scheduleLeftoverSweep(
			{ installDir, resourcesPath, version: '2.0.0' },
			{
				exists: () => true,
				listTemp: () => [],
				run,
				setTimer: (f, ms) => {
					fire = f
					delay = ms
				},
			},
		)
		expect(delay).toBe(sweepDelayMs)
		expect(delay).toBe(60_000)
		expect(run).not.toHaveBeenCalled()
		fire()
		expect(run).toHaveBeenCalledWith(helperPath(resourcesPath), [
			'--gc',
			installDir,
			'--version',
			'2.0.0',
		])
	})

	it('leaves the folders alone while an update is being downloaded or unpacked', () => {
		const run = vi.fn(async () => undefined)
		const record = vi.fn()
		let fire: () => void = () => undefined
		scheduleLeftoverSweep(
			{ installDir, resourcesPath, version: '2.0.0' },
			{
				exists: () => true,
				listTemp: () => [],
				run,
				record,
				hold: () => true,
				setTimer: (f) => {
					fire = f
				},
			},
		)
		fire()
		expect(run).not.toHaveBeenCalled()
		expect(record).toHaveBeenCalledWith('update_sweep_skipped')
	})

	it('does nothing when the helper is not packed', () => {
		const run = vi.fn(async () => undefined)
		let fire: () => void = () => undefined
		scheduleLeftoverSweep(
			{ installDir, resourcesPath, version: '2.0.0' },
			{
				exists: () => false,
				listTemp: () => [],
				run,
				setTimer: (f) => {
					fire = f
				},
			},
		)
		fire()
		expect(run).not.toHaveBeenCalled()
	})
})

describe('the helper copies in the temp folder', () => {
	it('removes only the folders the hand-over made, and goes on past one that is in use', () => {
		const removed: string[] = []
		const count = removeHelperCopies({
			listTemp: () => [
				'namzu-updater-a1B2c3',
				'namzu-updater-busy',
				'namzu-updater',
				'other',
				'x-namzu-updater-1',
			],
			removeTemp: (name) => {
				if (name.endsWith('busy')) throw new Error('EBUSY')
				removed.push(name)
			},
		})
		expect(removed).toEqual(['namzu-updater-a1B2c3'])
		expect(count).toBe(1)
	})
})
