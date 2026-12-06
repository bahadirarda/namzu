import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'

/**
 * Handing the swap to namzu-updater (crates/namzu-updater), the Windows helper that renames the
 * staged copy into place once the app has quit, shows a small progress window and rolls back when
 * the new copy does not start. The installer remains the way in and the fallback: any answer but
 * 'started' means the caller uses `quitAndInstall` as before.
 */
export type HandoverResult = 'started' | 'missing' | 'failed'

/** What `namzu-updater --selftest` prints, and what check-packed.mjs looks for. */
export const UPDATER_PROTOCOL = 'namzu-updater/1'

/** The helper says `ready` once it holds the update lock; the app waits this long for it. */
export const readyWaitMs = 3_000

export interface HandoverInput {
	/** The folder `Namzu.exe` runs from. */
	installDir: string
	version: string
	/** The running app, which the helper waits for. */
	pid: number
	userData: string
	/** `%LOCALAPPDATA%`: where the helper's logs go. */
	localAppData: string
	/** `process.resourcesPath`: where the helper was packed. */
	resourcesPath: string
	/** What the new app is started with. */
	relaunchArgs?: string[]
}

export interface HandoverDeps {
	exists?: (path: string) => boolean
	/** Makes a folder under the temp folder and returns it. */
	makeTempDir?: () => string
	copy?: (from: string, to: string) => void
	spawn?: (file: string, args: string[]) => ChildProcess
	now?: () => Date
	setTimer?: (run: () => void, ms: number) => () => void
	record?: (line: string) => void
}

/** The folder the installer's stage mode fills. The same rule as `paths::staged_dir` in the crate. */
export function stagedDirFor(installDir: string, version: string): string {
	return `${installDir}.update-${version}`
}

export function helperPath(resourcesPath: string): string {
	return win32.join(resourcesPath, 'updater', 'namzu-updater.exe')
}

/** `20261206T101500Z`: names a log so that the oldest sorts first. */
export function logStamp(at: Date): string {
	return at
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d+Z$/, 'Z')
}

export function logPath(localAppData: string, at: Date): string {
	return win32.join(localAppData, 'Namzu', 'logs', `updater-${logStamp(at)}.log`)
}

/**
 * The helper's command line. `conformance/namzu-updater/args.json` holds the cases, and the
 * crate parses the same ones, so neither side can change the line alone.
 */
export function updaterArgs(
	input: Pick<HandoverInput, 'installDir' | 'version' | 'pid' | 'userData' | 'relaunchArgs'> & {
		log: string
	},
): string[] {
	const args = [
		'--install',
		input.installDir,
		'--staged',
		stagedDirFor(input.installDir, input.version),
		'--version',
		input.version,
		'--pid',
		String(input.pid),
		'--log',
		input.log,
		'--user-data',
		input.userData,
	]
	if (input.relaunchArgs && input.relaunchArgs.length > 0)
		args.push('--relaunch-args', ...input.relaunchArgs)
	return args
}

const realTimer = (run: () => void, ms: number): (() => void) => {
	const timer = setTimeout(run, ms)
	timer.unref?.()
	return () => clearTimeout(timer)
}

/** True when `inner` is `outer` or lives under it (Windows paths, case does not matter). */
function isInside(outer: string, inner: string): boolean {
	const rel = win32.relative(outer, inner)
	return rel === '' || (!rel.startsWith('..') && !win32.isAbsolute(rel))
}

/**
 * Copies the helper out of the install folder (which it is about to rename), starts the copy
 * detached and waits for its `ready` line, so that no launch can slip in between this app's exit
 * and the helper taking the update lock. Never throws.
 */
export async function startUpdater(
	input: HandoverInput,
	deps: HandoverDeps = {},
): Promise<HandoverResult> {
	const exists = deps.exists ?? existsSync
	const record = deps.record ?? (() => undefined)
	const source = helperPath(input.resourcesPath)
	const staged = stagedDirFor(input.installDir, input.version)
	if (!exists(source)) return 'missing'
	// Without the staged copy the helper has nothing to swap in; the installer does the whole job.
	if (!exists(staged)) return 'missing'
	let copy: string
	try {
		const dir = (deps.makeTempDir ?? (() => mkdtempSync(join(tmpdir(), 'namzu-updater-'))))()
		copy = win32.join(dir, 'namzu-updater.exe')
		// A copy inside the folder that gets renamed would pin it.
		if (isInside(input.installDir, copy)) return 'failed'
		;(deps.copy ?? copyFileSync)(source, copy)
	} catch (error) {
		record(`updater copy failed: ${String(error)}`)
		return 'failed'
	}
	const args = updaterArgs({
		...input,
		log: logPath(input.localAppData, (deps.now ?? (() => new Date()))()),
	})
	let child: ChildProcess
	try {
		child = (deps.spawn ?? realSpawn)(copy, args)
	} catch (error) {
		record(`updater spawn failed: ${String(error)}`)
		return 'failed'
	}
	return new Promise<HandoverResult>((resolve) => {
		let settled = false
		let buffered = ''
		const finish = (result: HandoverResult): void => {
			if (settled) return
			settled = true
			cancel()
			resolve(result)
		}
		const cancel = (deps.setTimer ?? realTimer)(() => {
			// Slow to start (a scanner reading the copy): it was started, so go on.
			record('updater did not say ready in time')
			finish('started')
		}, readyWaitMs)
		child.stdout?.on('data', (chunk: Buffer | string) => {
			buffered += chunk.toString()
			if (/^ready\s*$/m.test(buffered)) {
				child.stdout?.destroy()
				child.unref()
				finish('started')
			}
		})
		child.once('error', (error) => {
			record(`updater error: ${String(error)}`)
			finish('failed')
		})
		// Gone before it said ready: it did not take the lock and nothing will be swapped.
		child.once('exit', (code) => {
			record(`updater exited before ready (${String(code)})`)
			finish('failed')
		})
	})
}

function realSpawn(file: string, args: string[]): ChildProcess {
	return spawn(file, args, {
		detached: true,
		windowsHide: false,
		stdio: ['ignore', 'pipe', 'ignore'],
	})
}
