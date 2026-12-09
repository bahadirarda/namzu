import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { handOverEnvironment } from './derived-environment.js'
import { probeLock, updateLockPath } from './update-lock.js'

/**
 * Handing the swap to namzu-updater (crates/namzu-updater), the Windows helper that renames the
 * staged copy into place once the app has quit, shows a small progress window and rolls back when
 * the new copy does not start. The installer remains the way in and the fallback.
 *
 * Which helper runs, in order, and what each answer means:
 *
 * 1. the helper of the STAGED copy (`<install>.update-<version>\resources\updater`): the helper that
 *    belongs to the version being installed, so a fix to the helper reaches the update that needs it;
 * 2. the helper of the INSTALLED copy, when the staged one is missing, will not answer `--selftest`,
 *    speaks a protocol this app does not, or ends before it says `ready`;
 * 3. the installer (`quitAndInstall`), when neither helper can be used. Never a dead end.
 *
 * A helper is copied to a folder under the temp folder first (the folders it renames cannot hold
 * it). The protocol is the version of the command line, see `crates/namzu-updater-core/src/protocol.rs`
 * and `conformance/namzu-updater/protocol.json`.
 */
export type HandoverResult = 'started' | 'missing' | 'failed' | 'busy'

/** Which way the swap was done; recorded in the update log line and in the line for the next start. */
export type HandoverPath = 'staged-helper' | 'installed-helper' | 'installer'

export interface HandoverOutcome {
	result: HandoverResult
	path: HandoverPath
}

/** The first line of what `namzu-updater --selftest` prints, and what check-packed.mjs looks for. */
export const UPDATER_PROTOCOL = 'namzu-updater/1'

/** The protocol number this app puts on the helper's command line. */
export const APP_PROTOCOL = 1

/** What a helper said about itself on `--selftest`. */
export interface HelperProtocol {
	current: number
	min: number
	max: number
}

/** Reads `--selftest` output; a first line alone is an older helper that accepts 1 up to itself. */
export function parseSelftest(text: string): HelperProtocol | undefined {
	const lines = text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l !== '')
	const first = /^namzu-updater\/(\d+)$/.exec(lines[0] ?? '')
	if (!first?.[1]) return undefined
	const current = Number(first[1])
	if (current < 1) return undefined
	let min = 1
	let max = current
	if (lines[1] !== undefined) {
		const range = /^accepts (\d+)-(\d+)$/.exec(lines[1])
		if (!range?.[1] || !range[2]) return undefined
		min = Number(range[1])
		max = Number(range[2])
	}
	if (min < 1 || min > max) return undefined
	return { current, min, max }
}

/** Whether an app that speaks `app` may run a helper that said `helper`. */
export function speaksProtocol(helper: HelperProtocol | undefined, app: number): boolean {
	return helper !== undefined && app >= helper.min && app <= helper.max
}

/** The helper starts and says `ready` once it holds the update lock; the app waits this long for it. */
export const readyWaitMs = 3_000

/** A helper that has not answered `--selftest` after this long is treated as broken. */
export const selftestWaitMs = 5_000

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
	/** What `<file> --selftest` printed, or `undefined` when it did not run or did not finish. */
	selftest?: (file: string) => Promise<string | undefined>
	/** Whether a helper from an earlier attempt still holds the update lock. */
	lockHeld?: () => boolean
}

/** The folder the installer's stage mode fills. The same rule as `paths::staged_dir` in the crate. */
export function stagedDirFor(installDir: string, version: string): string {
	return `${installDir}.update-${version}`
}

/** The helper of the installed copy, from the running app's own resources folder. */
export function helperPath(resourcesPath: string): string {
	return win32.join(resourcesPath, 'updater', 'namzu-updater.exe')
}

/** The helper that came with the staged copy: the one that belongs to the version being installed. */
export function stagedHelperPath(installDir: string, version: string): string {
	return win32.join(stagedDirFor(installDir, version), 'resources', 'updater', 'namzu-updater.exe')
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
		/** The protocol this line is written in; left out, the line is protocol 1 as before. */
		protocol?: number
		/** Which helper runs this line. */
		via?: HandoverPath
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
	if (input.protocol !== undefined) args.push('--protocol', String(input.protocol))
	if (input.via !== undefined) args.push('--via', input.via)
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

function realSelftest(file: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		try {
			execFile(
				file,
				['--selftest'],
				{ timeout: selftestWaitMs, windowsHide: true },
				(error, stdout) => resolve(error ? undefined : String(stdout)),
			)
		} catch {
			resolve(undefined)
		}
	})
}

type Attempt = 'started' | 'busy' | 'skip'

/**
 * Hands the swap to the first helper that can take it: the staged copy's, then the installed
 * copy's, else the installer (`missing`). Each helper is copied out of the folders it renames, asked
 * `--selftest`, and started detached; the app waits for its `ready` line, so that no launch can slip
 * in between this app's exit and the helper taking the update lock. A helper from an earlier attempt
 * that still holds the lock answers `busy` and nothing else starts. Never throws.
 */
export async function startUpdater(
	input: HandoverInput,
	deps: HandoverDeps = {},
): Promise<HandoverOutcome> {
	const exists = deps.exists ?? existsSync
	const record = deps.record ?? (() => undefined)
	const staged = stagedDirFor(input.installDir, input.version)
	// Without the staged copy the helper has nothing to swap in; the installer does the whole job.
	if (!exists(staged)) return { result: 'missing', path: 'installer' }
	const lockHeld = deps.lockHeld ?? (() => probeLock(updateLockPath(input.localAppData)) === 'held')
	if (lockHeld()) {
		record('an update helper from an earlier attempt is still running; not starting another')
		return { result: 'busy', path: 'installer' }
	}
	const candidates: { path: HandoverPath; file: string }[] = [
		{ path: 'staged-helper', file: stagedHelperPath(input.installDir, input.version) },
		{ path: 'installed-helper', file: helperPath(input.resourcesPath) },
	]
	let sawFailure = false
	for (const candidate of candidates) {
		if (!exists(candidate.file)) {
			record(`${candidate.path}: not there (${candidate.file})`)
			continue
		}
		const attempt = await tryHelper(input, candidate, deps)
		if (attempt === 'started') return { result: 'started', path: candidate.path }
		if (attempt === 'busy') return { result: 'busy', path: candidate.path }
		sawFailure = true
	}
	return { result: sawFailure ? 'failed' : 'missing', path: 'installer' }
}

async function tryHelper(
	input: HandoverInput,
	candidate: { path: HandoverPath; file: string },
	deps: HandoverDeps,
): Promise<Attempt> {
	const record = deps.record ?? (() => undefined)
	let copy: string
	try {
		const dir = (deps.makeTempDir ?? (() => mkdtempSync(join(tmpdir(), 'namzu-updater-'))))()
		copy = win32.join(dir, 'namzu-updater.exe')
		// A copy inside the folder that gets renamed would pin it.
		if (
			isInside(input.installDir, copy) ||
			isInside(stagedDirFor(input.installDir, input.version), copy)
		) {
			record(`${candidate.path}: the copy would sit in a folder that is renamed`)
			return 'skip'
		}
		;(deps.copy ?? copyFileSync)(candidate.file, copy)
	} catch (error) {
		record(`${candidate.path}: copy failed: ${String(error)}`)
		return 'skip'
	}
	const said = await (deps.selftest ?? realSelftest)(copy)
	const helper = said === undefined ? undefined : parseSelftest(said)
	if (!speaksProtocol(helper, APP_PROTOCOL)) {
		record(
			`${candidate.path}: self test ${
				said === undefined
					? 'did not answer'
					: helper === undefined
						? 'is not a helper answer'
						: `says ${helper.min}-${helper.max}, this app speaks ${APP_PROTOCOL}`
			}`,
		)
		return 'skip'
	}
	const args = updaterArgs({
		...input,
		log: logPath(input.localAppData, (deps.now ?? (() => new Date()))()),
		protocol: APP_PROTOCOL,
		via: candidate.path,
	})
	let child: ChildProcess
	try {
		child = (deps.spawn ?? realSpawn)(copy, args)
	} catch (error) {
		record(`${candidate.path}: spawn failed: ${String(error)}`)
		return 'skip'
	}
	return new Promise<Attempt>((resolve) => {
		let settled = false
		let buffered = ''
		const finish = (result: Attempt): void => {
			if (settled) return
			settled = true
			cancel()
			resolve(result)
		}
		const cancel = (deps.setTimer ?? realTimer)(() => {
			// Slow to start (a scanner reading the copy): it was started, so go on.
			record(`${candidate.path}: did not say ready in time`)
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
			record(`${candidate.path}: error: ${String(error)}`)
			finish('skip')
		})
		// Gone before it said ready: it did not take the lock and nothing will be swapped. Exit 3
		// is another helper already running, which no other choice improves.
		child.once('exit', (code) => {
			record(`${candidate.path}: exited before ready (${String(code)})`)
			finish(code === 3 ? 'busy' : 'skip')
		})
	})
}

/** Starts the helper. The app it will start inherits this environment, so it carries nothing derived. */
export function realSpawn(file: string, args: string[]): ChildProcess {
	return spawn(file, args, {
		env: handOverEnvironment(process.env),
		detached: true,
		windowsHide: false,
		stdio: ['ignore', 'pipe', 'ignore'],
	})
}
