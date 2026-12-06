import { type ChildProcess, execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { helperPath } from './update-handover.js'

/** The new app removes the replaced copy this long after it starts, off the critical path. */
export const sweepDelayMs = 60_000

/** Next to the install folder: the note the helper writes before each rename. */
export function swapNotePath(installDir: string): string {
	return `${installDir}.swap-state.json`
}

export interface MaintenanceDeps {
	exists?: (path: string) => boolean
	read?: (path: string) => string
	run?: (file: string, args: string[]) => Promise<void>
	setTimer?: (run: () => void, ms: number) => void
	record?: (event: string, details?: Record<string, unknown>) => void
	/** The temp folder's entries, and a folder's removal, for the helper copies (see below). */
	listTemp?: () => string[]
	removeTemp?: (name: string) => void
	/** True while an update is being downloaded or unpacked here: the sweep would delete its files. */
	hold?: () => boolean
}

const realRun = (file: string, args: string[]): Promise<void> =>
	new Promise((resolve) => {
		let child: ChildProcess | undefined
		try {
			child = execFile(file, args, { windowsHide: true, timeout: 30_000 }, () => resolve())
		} catch {
			resolve()
		}
		child?.once('error', () => resolve())
	})

const realTimer = (run: () => void, ms: number): void => {
	setTimeout(run, ms).unref?.()
}

/** True when a swap note says the helper was cut short in the middle of its renames. */
export function swapWasCutShort(installDir: string, deps: MaintenanceDeps = {}): boolean {
	const note = swapNotePath(installDir)
	if (!(deps.exists ?? existsSync)(note)) return false
	try {
		const parsed: unknown = JSON.parse((deps.read ?? ((p) => readFileSync(p, 'utf8')))(note))
		return (parsed as { phase?: unknown } | null)?.phase === 'swapping'
	} catch {
		return false
	}
}

/**
 * Runs `namzu-updater --recover` when the last swap was cut short: finishes it, or puts the old
 * copy back. The helper is run from where it is packed; recovery never renames the folder this
 * app runs from except to undo a copy that failed its check.
 */
export async function recoverCutShortSwap(
	input: { installDir: string; resourcesPath: string; userData: string },
	deps: MaintenanceDeps = {},
): Promise<boolean> {
	if (!swapWasCutShort(input.installDir, deps)) return false
	const helper = helperPath(input.resourcesPath)
	if (!(deps.exists ?? existsSync)(helper)) return false
	deps.record?.('update_recovery_started')
	await (deps.run ?? realRun)(helper, [
		'--recover',
		input.installDir,
		'--user-data',
		input.userData,
	])
	return true
}

/** Schedules `namzu-updater --gc`: removes `.old-*`, `.failed-*` and older `.update-*` folders. */
export function scheduleLeftoverSweep(
	input: { installDir: string; resourcesPath: string; version: string },
	deps: MaintenanceDeps = {},
): void {
	const helper = helperPath(input.resourcesPath)
	;(deps.setTimer ?? realTimer)(() => {
		removeHelperCopies(deps)
		if (!(deps.exists ?? existsSync)(helper)) return
		// namzu-updater --gc removes "<folder>.staging", which is also what an unpacking in progress
		// is called; the next start sweeps instead.
		if (deps.hold?.()) {
			deps.record?.('update_sweep_skipped')
			return
		}
		void (deps.run ?? realRun)(helper, [
			'--gc',
			win32.normalize(input.installDir),
			'--version',
			input.version,
		])
	}, sweepDelayMs)
}

/**
 * The copies of the helper that earlier updates ran from `%TEMP%\namzu-updater-*`. A copy whose
 * program is still running cannot be removed and is left for the next start.
 */
export function removeHelperCopies(deps: MaintenanceDeps = {}): number {
	let removed = 0
	let names: string[] = []
	try {
		names = (deps.listTemp ?? (() => readdirSync(tmpdir())))()
	} catch {
		return 0
	}
	for (const name of names) {
		if (!/^namzu-updater-[A-Za-z0-9]+$/.test(name)) continue
		try {
			;(deps.removeTemp ?? ((n) => rmSync(join(tmpdir(), n), { recursive: true, force: true })))(
				name,
			)
			removed += 1
		} catch {
			// In use or not ours to remove: left for the next start.
		}
	}
	return removed
}
