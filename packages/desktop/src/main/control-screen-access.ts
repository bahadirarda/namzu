import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { type NativeImage, app, shell, systemPreferences } from 'electron'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { SCREEN_RECORDING_SETTINGS } from './mac-helper-setup.js'

function bundleIdentity(file: string) {
	const info = lstatSync(file, { throwIfNoEntry: false })
	if (info?.isDirectory()) return `${info.dev}:${info.ino}`
}

/** getDisplayMedia runs in the desktop app, which has its own macOS grant,
 * independent of the one used for screenshots by Namzu Computer Use. */
export class ControlScreenAccess {
	private readonly target?: { file: string; identity: string; icon?: NativeImage }

	constructor() {
		try {
			const mac = dirname(realpathSync(app.getPath('exe')))
			const contents = dirname(mac)
			const file = dirname(contents)
			if (basename(mac) !== 'MacOS' || basename(contents) !== 'Contents' || !file.endsWith('.app'))
				return
			const identity = bundleIdentity(file)
			if (identity) this.target = { file, identity }
		} catch {
			// Settings remains available if the running bundle moved or is unavailable.
		}
	}

	blocked() {
		const status = systemPreferences.getMediaAccessStatus('screen')
		return status === 'denied' || status === 'restricted'
	}

	async read() {
		const target = this.target
		const granted = systemPreferences.getMediaAccessStatus('screen') === 'granted'
		if (!granted && target && !target.icon && bundleIdentity(target.file) === target.identity) {
			target.icon = await app.getFileIcon(target.file, { size: 'normal' }).catch(() => undefined)
		}
		return { appName: target ? basename(target.file, '.app') : 'Namzu', granted }
	}

	async act(action: unknown, drag: (item: { file: string; icon: NativeImage }) => void) {
		if (action === 'settings') {
			await shell.openExternal(SCREEN_RECORDING_SETTINGS)
			return
		}
		const target = this.target
		if (!target || bundleIdentity(target.file) !== target.identity)
			throw new ExpectedHostAnswer('Reopen the app before trying again.')
		if (action === 'reveal') return shell.showItemInFolder(target.file)
		if (action !== 'drag' || !target.icon || target.icon.isEmpty())
			throw new ExpectedHostAnswer('Show the app in Finder and drag it from there.')
		drag({ file: target.file, icon: target.icon })
	}
}
