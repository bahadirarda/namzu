import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { squirrelUpdater } from './squirrel-updater.js'
import { UpdateController } from './updater.js'

/** A library updater like the Mac one: it says "downloaded" before Squirrel has the archive. */
function fakeLibrary() {
	const events = new EventEmitter()
	const library = {
		autoDownload: true,
		autoInstallOnAppQuit: false,
		allowDowngrade: true,
		on: (event: string, listener: (...args: unknown[]) => void) => events.on(event, listener),
		setFeedURL: vi.fn(),
		checkForUpdates: vi.fn(async () => {
			events.emit('update-available', { version: '2.0.0' })
		}),
		downloadUpdate: vi.fn(async () => {
			events.emit('update-downloaded', { version: '2.0.0' })
		}),
		quitAndInstall: vi.fn(),
	}
	return { library, events }
}

function controller(updater: ReturnType<typeof squirrelUpdater>) {
	const states: string[] = []
	const updates = new UpdateController({
		updater: () => updater,
		enabled: true,
		mainBlockers: () => [],
		shutdown: async () => {},
		relaunch: () => {},
		broadcast: (state) => states.push(state.status),
		currentVersion: '1.0.0',
		record: () => {},
	})
	updates.start()
	return { updates, states }
}

describe('the Mac updater', () => {
	it('offers the update as ready only once Squirrel holds it', async () => {
		vi.useFakeTimers()
		try {
			const { library } = fakeLibrary()
			const native = new EventEmitter()
			const { updates } = controller(squirrelUpdater(library, native))
			await updates.check()
			const download = library.downloadUpdate()
			await download
			expect(updates.state.status).toBe('downloading')
			native.emit('update-downloaded')
			expect(updates.state).toMatchObject({ status: 'ready', version: '2.0.0' })
			// Squirrel installs what it holds at the quit, so the library is told to hand it over.
			expect(library.autoInstallOnAppQuit).toBe(true)
			updates.dispose()
		} finally {
			vi.useRealTimers()
		}
	})

	it('keeps the library handing over even while the controller asks it not to', async () => {
		const { library } = fakeLibrary()
		const updater = squirrelUpdater(library, new EventEmitter())
		updater.autoInstallOnAppQuit = false
		expect(library.autoInstallOnAppQuit).toBe(true)
		updater.autoDownload = false
		expect(library.autoDownload).toBe(false)
	})

	it('waits in downloadUpdate for Squirrel, and fails when Squirrel does', async () => {
		const { library } = fakeLibrary()
		const native = new EventEmitter()
		const updater = squirrelUpdater(library, native)
		const ready = vi.fn()
		updater.on('update-downloaded', ready)
		let done = false
		const first = updater.downloadUpdate().then(() => {
			done = true
		})
		await Promise.resolve()
		await Promise.resolve()
		expect(done).toBe(false)
		native.emit('update-downloaded')
		await first
		expect(ready).toHaveBeenCalledWith({ version: '2.0.0' })

		ready.mockClear()
		const second = updater.downloadUpdate()
		await Promise.resolve()
		await Promise.resolve()
		native.emit('error', new Error('Code signature did not pass validation'))
		await expect(second).rejects.toThrow('Code signature')
		// A later word from Squirrel does not bring a refused download back.
		native.emit('update-downloaded')
		expect(ready).not.toHaveBeenCalled()
	})

	it('restarts through the library once it is ready', async () => {
		const { library } = fakeLibrary()
		const native = new EventEmitter()
		const { updates } = controller(squirrelUpdater(library, native))
		await updates.check()
		await library.downloadUpdate()
		native.emit('update-downloaded')
		await expect(updates.install()).resolves.toEqual({ ok: true })
		expect(library.quitAndInstall).toHaveBeenCalledOnce()
		updates.dispose()
	})
})
