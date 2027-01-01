import { constants, accessSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compareVersions } from './updater.js'

/**
 * A Mac app opened from its disk image, or from the read-only copy macOS makes of a downloaded one,
 * cannot be updated where it is. Only then it is offered a move to Applications.
 */
export interface MoveHost {
	platform: NodeJS.Platform
	packaged: boolean
	/** `…/Namzu.app/Contents/MacOS/Namzu`. */
	executable: string
	version: string
	inApplications(): boolean
	/** Whether the volume the app is on refuses writes as a whole. */
	readOnly(bundle: string): boolean
	/** The copy already at `path`: its version, `null` when it cannot be read, undefined when none. */
	installed(path: string): string | null | undefined
	declined(): boolean
	rememberDeclined(): void
	/** True for "Move to Applications". */
	ask(): boolean
	/**
	 * Moves and starts the app from Applications; false when it did not happen. `running` answers
	 * the case where the copy there is in use.
	 */
	move(running: () => void): boolean
	sayRunning(): void
	sayFailed(): void
}

export const APPLICATIONS = '/Applications'

/** True when the app is being moved, so this start goes no further. */
export function offerMoveToApplications(host: MoveHost): boolean {
	if (host.platform !== 'darwin' || !host.packaged) return false
	const bundle = resolve(host.executable, '../../..')
	const translocated = bundle.includes('/AppTranslocation/')
	if (!translocated && !bundle.startsWith('/Volumes/')) return false
	if (!host.readOnly(bundle) || host.inApplications()) return false
	// A translocated copy is opened again and again from Downloads, so its "Not now" is kept. A disk
	// image is opened on purpose each time and asks each time.
	if (translocated && host.declined()) return false
	const there = host.installed(join(APPLICATIONS, bundle.slice(bundle.lastIndexOf('/') + 1)))
	// A newer copy, or one that cannot be read, is not replaced.
	if (there === null || (there !== undefined && !replaceable(there, host.version))) return false
	if (!host.ask()) {
		if (translocated) host.rememberDeclined()
		return false
	}
	let running = false
	try {
		const moved = host.move(() => {
			running = true
		})
		if (moved) return true
	} catch {
		host.sayFailed()
		return false
	}
	if (running) host.sayRunning()
	return false
}

function replaceable(there: string, running: string): boolean {
	const difference = compareVersions(there, running)
	return difference !== undefined && difference <= 0
}

/** The parts of {@link MoveHost} that read and write this Mac's disk. */
export const moveFiles = (userData: string) => {
	const file = join(userData, 'move-to-applications.json')
	return {
		readOnly: (bundle: string): boolean => {
			try {
				accessSync(bundle, constants.W_OK)
				return false
			} catch (error) {
				return (error as NodeJS.ErrnoException).code === 'EROFS'
			}
		},
		installed: (path: string): string | null | undefined => {
			if (!existsSync(path)) return undefined
			try {
				const plist = readFileSync(join(path, 'Contents', 'Info.plist'), 'utf8')
				return (
					/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ??
					null
				)
			} catch {
				return null
			}
		},
		declined: (): boolean => existsSync(file),
		rememberDeclined: (): void => {
			try {
				writeFileSync(file, '{"declined":true}\n')
			} catch {
				// Asked again next time.
			}
		},
	}
}
