import { win32 } from 'node:path'
import type { HandoverResult } from './update-handover.js'
import {
	type ToolDeps,
	helperInApp,
	markGood,
	quitClean,
	runHelper,
	startLauncher,
} from './update-layout-tools.js'
import { LayoutUpdater, type LayoutUpdaterDeps } from './update-layout-updater.js'
import {
	type CurrentFile,
	type Layout,
	appDirOf,
	currentFilePath,
	launcherName,
	parseCurrentFile,
	readyPathOf,
} from './update-layout.js'

/** What the app prints for `--self-check`; namzu-updater reads exactly these two lines. */
export const selfCheckEngineProtocol = 1

export function selfCheckText(version: string): string {
	return `namzu-app/${version}\nengine-protocol ${selfCheckEngineProtocol}\n`
}

/** True for the argument list of a health check: the app prints its answer and exits before any window. */
export const isSelfCheck = (argv: readonly string[]): boolean => argv.includes('--self-check')

export interface LayoutNote {
	kind: 'updated' | 'rolled-back' | 'trial'
	version: string
	text: string
}

/** The sentence for each note, in the app's plain words. */
export function noteText(kind: LayoutNote['kind'], version: string): string {
	if (kind === 'rolled-back') return `The update to ${version} was rolled back.`
	if (kind === 'updated') return `Updated to ${version}.`
	return `Trying version ${version}.`
}

/**
 * What the last switch left to say, judged from `current.json` and the notes this machine has
 * already shown (`seen`, version keys such as `updated:0.8.48`). A failed version is told once; a
 * current version that differs from the last one told is "updated". Pure.
 */
export function notesFor(
	file: CurrentFile | undefined,
	runningVersion: string,
	seen: ReadonlySet<string>,
): LayoutNote[] {
	if (!file) return []
	const notes: LayoutNote[] = []
	for (const failed of file.failed) {
		const key = `rolled-back:${failed.version}`
		if (!seen.has(key))
			notes.push({
				kind: 'rolled-back',
				version: failed.version,
				text: noteText('rolled-back', failed.version),
			})
	}
	if (file.current === runningVersion && !seen.has(`updated:${runningVersion}`) && file.previous)
		notes.push({
			kind: 'updated',
			version: runningVersion,
			text: noteText('updated', runningVersion),
		})
	return notes
}

export interface LayoutRuntimeDeps extends Omit<LayoutUpdaterDeps, 'tools'> {
	tools?: ToolDeps
	pid: number
	/** Arguments the next start should get (a safe-start flag, a `namzu://` link). */
	relaunchArgs: () => string[]
	/** A file in the user-data folder that remembers which notes were shown. */
	readSeen: () => string[]
	writeSeen: (keys: string[]) => void
	/** Fires once, after the first window is shown and the engine is ready. */
	setTimer: (run: () => void, ms: number) => void
	hashFile: (path: string) => Promise<string | undefined>
}

/** How long after the window shows the trial ends if no engine reports ready (no project to open). */
export const markGoodFallbackMs = 20_000

/**
 * Everything the app does for the versioned layout besides asking the helper to unpack: hand the
 * restart to the launcher, end the trial once the app is up, replace the launcher when a package
 * brings a different one, and say what the last switch did.
 */
export class LayoutRuntime {
	readonly updater: LayoutUpdater
	private shown = false
	private ready = false
	private marked = false

	constructor(private readonly deps: LayoutRuntimeDeps) {
		this.updater = new LayoutUpdater(deps)
	}

	get layout(): Layout {
		return this.deps.layout
	}

	private current(): CurrentFile | undefined {
		const text = this.deps.readFile(currentFilePath(this.deps.layout.root))
		return text ? parseCurrentFile(text) : undefined
	}

	/** The versions that were switched to and did not start, so the one before them runs. */
	failedVersions(): string[] {
		return this.current()?.failed.map((entry) => entry.version) ?? []
	}

	/** `Restart to update`: the launcher waits for this process, then starts the staged version. */
	async swap(version: string): Promise<HandoverResult> {
		const { root } = this.deps.layout
		if (!this.deps.exists(readyPathOf(root, version))) return 'missing'
		const started = startLauncher(root, this.deps.pid, this.deps.relaunchArgs(), this.deps.tools)
		this.deps.record?.(
			`hand-over: launcher ${started ? 'started' : 'did not start'} for ${version}`,
		)
		return started ? 'started' : 'failed'
	}

	/** Called for each first-time timeline event; ends the trial when the app is up. */
	onTimeline(event: string): void {
		if (event === 'window_shown') {
			this.shown = true
			this.deps.setTimer(() => this.maybeMarkGood(true), markGoodFallbackMs)
		}
		if (event === 'engine_ready') this.ready = true
		this.maybeMarkGood(false)
	}

	/**
	 * The app is quitting normally (exit code 0: the person closed the window or chose Quit). Before
	 * the trial ended that is not a failed start, so the launcher is told and the next start runs
	 * this version again. A crash never gets here, and neither does an app whose window was never
	 * shown: both stay failed starts.
	 */
	onQuit(): void {
		if (!this.shown) return
		const { root, version } = this.deps.layout
		const file = this.current()
		if (file?.current !== version || file.state !== 'trial') return
		const told = quitClean(root, version, this.deps.tools)
		this.deps.record?.(`trial of ${version} ended by a normal quit: ${told ? 'told' : 'not told'}`)
	}

	private maybeMarkGood(fallback: boolean): void {
		if (this.marked || !this.shown || !(this.ready || fallback)) return
		this.marked = true
		void this.endTrial()
	}

	private async endTrial(): Promise<void> {
		const { root, version } = this.deps.layout
		const file = this.current()
		if (file?.current === version && file.state === 'trial') {
			const ok = await markGood(root, version, this.deps.tools)
			this.deps.record?.(
				`trial of ${version} ${ok ? 'ended: marked good' : 'could not be marked good'}`,
			)
			if (!ok) return
			// Settings > Apps shows the number the uninstall entry holds.
			const recorded = await runHelper(
				helperInApp(this.deps.resourcesPath),
				['--record-version', '--install', root, '--version', version],
				this.deps.cwd,
				this.deps.tools,
				30_000,
			)
			this.deps.record?.(
				`uninstall entry: ${recorded.ok ? 'updated' : (recorded.code ?? 'failed')}`,
			)
		}
		await this.replaceLauncherIfChanged()
	}

	/** A package may carry a newer launcher as `Namzu.exe.new`; it replaces the old one when different. */
	private async replaceLauncherIfChanged(): Promise<void> {
		const { root, version } = this.deps.layout
		const next = win32.join(appDirOf(root, version), `${launcherName}.new`)
		if (!this.deps.exists(next)) return
		const [a, b] = await Promise.all([
			this.deps.hashFile(next),
			this.deps.hashFile(win32.join(root, launcherName)),
		])
		if (a === undefined || a === b) return
		const answer = await runHelper(
			helperInApp(this.deps.resourcesPath),
			['--update-launcher', '--install', root, '--version', version, '--launcher-version', version],
			this.deps.cwd,
			this.deps.tools,
			60_000,
		)
		this.deps.record?.(`launcher update: ${answer.ok ? 'done' : (answer.code ?? 'failed')}`)
	}

	/** The notes to tell now; they are remembered so each is told once. */
	takeNotes(): LayoutNote[] {
		const seen = new Set(this.deps.readSeen())
		const notes = notesFor(this.current(), this.deps.layout.version, seen)
		if (notes.length > 0) {
			for (const note of notes) seen.add(`${note.kind}:${note.version}`)
			this.deps.writeSeen([...seen].slice(-50))
		}
		return notes
	}
}
