import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { compareVersions } from './update-attempt.js'

/**
 * The Windows installer renames the old install folder to `<folder>.old` before it writes the new
 * copy, and removes it once the new copy is complete (`<folder>.failed` is where a half-written
 * copy is put when it could not be deleted at once). If the removal did not happen, the app
 * removes the folder after its first project is connected. Only exact siblings of the running
 * install folder are ever touched: these two, `<folder>.staging` (an unpacking that was cut short)
 * and `<folder>.update-<version>` of a version that is not newer than the running one (a staged
 * update that was installed another way, or was superseded).
 */
export const installLeftoverSuffixes = ['.old', '.failed', '.staging'] as const
export const stagedUpdateInfix = '.update-'

export interface InstallLeftoverInput {
	execPath: string
	platform: NodeJS.Platform
	packaged: boolean
}

/** `<install folder>.old` and `<install folder>.failed`, or none when this is not an installed Windows copy. */
export function installLeftoverPaths(input: InstallLeftoverInput): string[] {
	if (input.platform !== 'win32' || !input.packaged) return []
	// path.win32 is not assumed: the paths come from the running process and use backslashes.
	const parts = input.execPath.split(/[\\/]/)
	if (parts.length < 4) return []
	const installDir = parts.slice(0, -1).join('\\')
	const root = parts[parts.length - 3] ?? ''
	// <...>\Programs\<name>\Namzu.exe, the per-user install location.
	if (root.toLowerCase() !== 'programs' || !(parts[parts.length - 2] ?? '')) return []
	return installLeftoverSuffixes.map((suffix) => `${installDir}${suffix}`)
}

/**
 * The file the installer writes last; `<folder>.old` may be the only whole copy until it exists.
 * An installer that was killed after it wrote Namzu.exe but before it finished leaves a copy that
 * starts yet is incomplete, and its `.old` must stay for the next installer run to put back.
 */
export function installFinishMarker(input: InstallLeftoverInput): string | undefined {
	const parts = input.execPath.split(/[\\/]/)
	const exe = parts[parts.length - 1] ?? ''
	if (parts.length < 2 || !exe) return undefined
	return `${parts.slice(0, -1).join('\\')}\\Uninstall ${exe}`
}

export interface InstallLeftoverIo {
	exists: (path: string) => boolean
	remove: (path: string) => void
	/** Names (not paths) in `dir`; absent means no staged copies are looked for. */
	list?: (dir: string) => string[]
}

/** The `<folder>.update-<version>` siblings that are not newer than the running version. */
export function stagedLeftoverPaths(
	input: InstallLeftoverInput & { runningVersion?: string },
	io: Pick<InstallLeftoverIo, 'list'>,
): string[] {
	const [first] = installLeftoverPaths(input)
	if (!first || !io.list || !input.runningVersion) return []
	const cut = first.lastIndexOf('\\')
	const parent = first.slice(0, cut)
	const prefix = `${first.slice(cut + 1, first.length - '.old'.length)}${stagedUpdateInfix}`
	let names: string[]
	try {
		names = io.list(parent)
	} catch {
		return []
	}
	return names
		.filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()))
		.filter((name) => {
			const version = name.slice(prefix.length)
			return (
				/^\d+(\.\d+)*([-+][\w.-]*)?$/u.test(version) &&
				compareVersions(version, input.runningVersion ?? '') <= 0
			)
		})
		.map((name) => `${parent}\\${name}`)
}

const realIo: InstallLeftoverIo = {
	exists: existsSync,
	remove: (path) => rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }),
	list: (dir) => readdirSync(dir),
}

/** Removes what a finished update left next to the install folder. Never throws; a locked folder stays and is tried at the next start. */
export function removeInstallLeftovers(
	input: InstallLeftoverInput & { runningVersion?: string },
	io: InstallLeftoverIo = realIo,
): { removed: string[]; failed: string[] } {
	const removed: string[] = []
	const failed: string[] = []
	const marker = installFinishMarker(input)
	for (const path of [...installLeftoverPaths(input), ...stagedLeftoverPaths(input, io)]) {
		try {
			if (!io.exists(path)) continue
			// Keep ".old" until the running copy has its uninstaller, the last file the installer writes.
			if (path.endsWith('.old') && (!marker || !io.exists(marker))) continue
			io.remove(path)
			if (io.exists(path)) failed.push(path)
			else removed.push(path)
		} catch {
			failed.push(path)
		}
	}
	return { removed, failed }
}

/** In `%LOCALAPPDATA%\namzu-updater`. */
export const installerLogFile = 'installer.log'
/** In the cache folder of the program that puts the new copy in place on a Mac. */
export const macInstallerLogFile = 'ShipIt_stderr.log'

/** The last lines the installer wrote, or undefined when there is no log. */
export function readInstallerLogTail(
	file: string,
	lines = 12,
	read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): string | undefined {
	try {
		const text = read(file)
			.split(/\r?\n/)
			.filter((line) => line.trim() !== '')
		if (text.length === 0) return undefined
		return text.slice(-lines).join('\n')
	} catch {
		return undefined
	}
}

/** True when the last installer run said the previous copy is still the one in place. */
export function installerRolledBack(tail: string | undefined): boolean {
	if (!tail) return false
	return tail
		.split('\n')
		.some((line) =>
			/rolled back|gave up|not enough free space|Installation error:|aborting update/.test(line),
		)
}
