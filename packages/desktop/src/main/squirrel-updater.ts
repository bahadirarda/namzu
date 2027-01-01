import type { AutoUpdaterLike } from './updater.js'

/** The part of Electron's own updater (Squirrel.Mac) this adapter listens to. */
export interface NativeSquirrel {
	on(event: 'update-downloaded', listener: () => void): unknown
	on(event: 'error', listener: (error: unknown) => void): unknown
}

/**
 * The library's Mac updater, telling of a download only once Squirrel.Mac holds it.
 *
 * The library says "downloaded" when the archive has arrived, and Squirrel then takes a while to
 * unpack and check it. A restart pressed in that gap would wait on it and could look like a hand-over
 * that failed, and an archive Squirrel refuses would have been offered as ready. So the word is held
 * back until Squirrel's own, and never passed on when Squirrel fails (the library reports that as an
 * error). Squirrel applies what it holds when the app quits, whoever starts the quit, so the library
 * is always told to hand it over.
 */
export function squirrelUpdater(library: AutoUpdaterLike, native: NativeSquirrel): AutoUpdaterLike {
	const listeners: ((...args: unknown[]) => void)[] = []
	/** The library's words about a download Squirrel has not confirmed yet. */
	let held: unknown[] | undefined
	let waiting: { resolve: () => void; reject: (error: unknown) => void }[] = []
	const settle = (error?: unknown): void => {
		const all = waiting
		waiting = []
		for (const one of all) {
			if (error === undefined) one.resolve()
			else one.reject(error)
		}
	}
	library.autoInstallOnAppQuit = true
	library.on('update-downloaded', (...args) => {
		held = args
	})
	native.on('update-downloaded', () => {
		const args = held
		held = undefined
		if (args) for (const listener of listeners) listener(...args)
		settle()
	})
	native.on('error', (error) => {
		held = undefined
		settle(error)
	})
	return {
		get autoDownload() {
			return library.autoDownload
		},
		set autoDownload(value) {
			library.autoDownload = value
		},
		get autoInstallOnAppQuit() {
			return true
		},
		// Squirrel cannot be told to hold a download back, so there is nothing to set.
		set autoInstallOnAppQuit(_value) {},
		get allowDowngrade() {
			return library.allowDowngrade
		},
		set allowDowngrade(value) {
			library.allowDowngrade = value
		},
		get forceDevUpdateConfig() {
			return library.forceDevUpdateConfig
		},
		set forceDevUpdateConfig(value) {
			library.forceDevUpdateConfig = value
		},
		on(event, listener) {
			if (event === 'update-downloaded') listeners.push(listener)
			else library.on(event, listener)
			return this
		},
		setFeedURL: (options) => library.setFeedURL(options),
		checkForUpdates: () => library.checkForUpdates(),
		async downloadUpdate() {
			const result = await library.downloadUpdate()
			if (held)
				await new Promise<void>((resolve, reject) => {
					waiting.push({ resolve, reject })
				})
			return result
		},
		quitAndInstall: (isSilent, isForceRunAfter) =>
			library.quitAndInstall(isSilent, isForceRunAfter),
	}
}
