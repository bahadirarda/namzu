import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process'
import { win32 } from 'node:path'
import { handOverEnvironment } from './derived-environment.js'
import { launcherPath } from './update-layout.js'

/**
 * The two programs the app asks for help in the versioned layout: namzu-updater (unpack, check and
 * health-check a version in its own folder) and the launcher (`Namzu.exe`: end a trial, start the
 * next version). Both are plain commands over `child_process`; the process and the clock come in
 * through `deps`.
 */
export interface HelperAnswer {
	ok: boolean
	code?: string
	message?: string
}

/** Unpacking and checking a version has a generous cap; the helper itself runs at low priority. */
export const prepareCapMs = 10 * 60_000

export interface ToolDeps {
	execFile?: (
		file: string,
		args: string[],
		options: { timeout: number; windowsHide: boolean; cwd: string },
		done: (error: Error | null, stdout: string) => void,
	) => ChildProcess | undefined
	spawn?: (file: string, args: string[], cwd: string) => ChildProcess
	/** The synchronous call a quit has to use: nothing async finishes once the process is leaving. */
	execFileSync?: (file: string, args: string[], options: { timeout: number; cwd: string }) => void
}

/** The last line of the helper's output that is a JSON object with a boolean `ok`. */
export function parseHelperAnswer(stdout: string): HelperAnswer | undefined {
	const lines = stdout
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.startsWith('{'))
	for (const line of lines.reverse()) {
		try {
			const value = JSON.parse(line) as Record<string, unknown>
			if (typeof value.ok !== 'boolean') continue
			return {
				ok: value.ok,
				...(typeof value.code === 'string' ? { code: value.code } : {}),
				...(typeof value.message === 'string' ? { message: value.message } : {}),
			}
		} catch {
			// Not the answer line.
		}
	}
	return undefined
}

export interface PrepareInput {
	helper: string
	root: string
	version: string
	archive?: string
	archiveSha512?: string
	manifestDigest?: string
	engineProtocol: string
	cwd: string
}

/** `--prepare` (unpack + health check) or, with no archive, `--health` alone. */
export function prepareArgs(input: PrepareInput): string[] {
	const common = ['--install', input.root, '--version', input.version]
	if (!input.archive) return ['--health', ...common, '--engine-protocol', input.engineProtocol]
	return [
		'--prepare',
		...common,
		'--archive',
		input.archive,
		...(input.archiveSha512 ? ['--archive-sha512', input.archiveSha512] : []),
		...(input.manifestDigest ? ['--manifest-digest', input.manifestDigest] : []),
		'--engine-protocol',
		input.engineProtocol,
	]
}

/** Runs the helper's layout command and answers what it printed. Never rejects. */
export function runHelper(
	file: string,
	args: string[],
	cwd: string,
	deps: ToolDeps = {},
	capMs: number = prepareCapMs,
): Promise<HelperAnswer> {
	return new Promise((resolve) => {
		const run =
			deps.execFile ?? ((f, a, o, done) => execFile(f, a, o, (e, out) => done(e, String(out))))
		try {
			run(file, args, { timeout: capMs, windowsHide: true, cwd }, (error, stdout) => {
				const answer = parseHelperAnswer(stdout)
				if (answer) resolve(answer)
				else
					resolve({
						ok: false,
						code: error ? 'no-answer' : 'unreadable',
						message: error ? 'the helper did not finish' : 'the helper said nothing readable',
					})
			})
		} catch {
			resolve({ ok: false, code: 'spawn', message: 'the helper could not start' })
		}
	})
}

/** The launcher starts the next app with what it was given: nothing this app derived. */
export const realSpawn = (file: string, args: string[], cwd: string): ChildProcess =>
	spawn(file, args, {
		detached: true,
		windowsHide: true,
		stdio: 'ignore',
		cwd,
		env: handOverEnvironment(process.env),
	})

/**
 * Starts the launcher detached so it outlives this app: it waits for `pid` to end, then runs the
 * rules (a staged version becomes current) and starts the app. The working folder is the install
 * folder, never the shortcut's. Answers whether it started.
 */
export function startLauncher(
	root: string,
	pid: number | undefined,
	passArgs: string[],
	deps: ToolDeps = {},
): boolean {
	const args = [...(pid === undefined ? [] : [`--launcher-wait-pid=${pid}`]), ...passArgs]
	try {
		const child = (deps.spawn ?? realSpawn)(launcherPath(root), args, root)
		child.unref()
		return true
	} catch {
		return false
	}
}

/** Ends the trial of `version`: the launcher writes `state: ok`. Never rejects. */
export function markGood(root: string, version: string, deps: ToolDeps = {}): Promise<boolean> {
	return new Promise((resolve) => {
		const run =
			deps.execFile ?? ((f, a, o, done) => execFile(f, a, o, (e, out) => done(e, String(out))))
		try {
			run(
				launcherPath(root),
				[`--launcher-mark-good=${version}`],
				{ timeout: 15_000, windowsHide: true, cwd: root },
				(error) => resolve(!error),
			)
		} catch {
			resolve(false)
		}
	})
}

/**
 * Tells the launcher that the app of the trial of `version` ended normally before it was marked
 * good (a quit, not a crash): the next start runs the same version again instead of rolling it back.
 * Synchronous, because it runs while the app is quitting. Never throws; answers whether it was told.
 */
export function quitClean(root: string, version: string, deps: ToolDeps = {}): boolean {
	const run =
		deps.execFileSync ??
		((file: string, args: string[], options: { timeout: number; cwd: string }) => {
			execFileSync(file, args, { ...options, windowsHide: true, stdio: 'ignore' })
		})
	try {
		run(launcherPath(root), [`--launcher-quit-clean=${version}`], { timeout: 5_000, cwd: root })
		return true
	} catch {
		return false
	}
}

/** Where the helper of the running version sits: inside the app folder, beside the app archive. */
export const helperInApp = (resourcesPath: string): string =>
	win32.join(resourcesPath, 'updater', 'namzu-updater.exe')
