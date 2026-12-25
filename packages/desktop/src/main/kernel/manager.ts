import { join } from 'node:path'
import { type BundledFacts, FactsError, parseKernelFacts } from './facts.js'
import {
	type FilesList,
	FilesListError,
	type FolderStat,
	parseFilesList,
	sha512Hex,
	verifyFolderFully,
	verifyQuickFiles,
	walkFolder,
} from './files-list.js'
import { isEngineProgram } from './fs.js'
import type { KernelPublicKey } from './keys.js'
import { scrub } from './log.js'
import { ManifestError, bundleKey, verifyManifest } from './manifest.js'
import { type KernelState, pairPaths, versionFolder } from './state.js'
import { type KernelStore, markBadIn, messageOf } from './store.js'
import { buildRecord, matchesRecord, parseVerified, verifiedPath } from './verified.js'
import { compareKernelVersions, isKernelVersion } from './version.js'

/**
 * Choosing the engine for a host (section 5.3) and going back (section 5.4).
 *
 * Everything outside is passed in. Call `resolve()` at every spawn of a host, a terminal tab
 * or a short command. Report each host that was started on a managed engine with
 * `hostStarted`, and its end with `hostExited`, so a folder in use is never deleted and an
 * engine that keeps dying is given up.
 */

export type KernelSource = 'bundled' | 'managed' | 'override'

export interface ResolvedKernel {
	entry: string
	source: KernelSource
	/** The command line version of a managed engine. */
	version?: string
	/** The engine version of a managed engine (from its signed manifest). */
	engine?: string
	/** When the managed engine became the one in use. */
	updatedAt?: number
	/** Managed versions that were tried in this call and given up, newest first. */
	wentBack?: { version: string; reason: string }[]
	/** Present when the call asked to hold the folder: call it when the host no longer needs it. */
	release?: () => void
}

export interface ManagerOptions {
	store: KernelStore
	keys: readonly KernelPublicKey[]
	/** The bundled `dist/bin.js`. */
	bundledEntry: string
	bundledFacts: () => Promise<BundledFacts | undefined>
	platform: string
	arch: string
	contractRange: readonly [number, number]
	/** The setting "Keep the engine up to date". */
	enabled: () => boolean
	/** `NAMZU_DESKTOP_CLI`, when set. */
	override: () => string | undefined
	/** One line per choice of an engine: how long it took and how the files were checked. */
	onResolve?: (info: ResolveInfo) => void
	/** The full check that ran after the first screen found a changed file: the engine is given up. */
	onBackgroundFailure?: (info: { version: string; reason: string }) => void
	/** How long the full check may wait for `startBackgroundChecks` before it starts by itself. */
	backgroundFallbackMs?: number
}

/**
 * How the files of a managed engine were checked in a call:
 * `full` every file was hashed before the host started, `remembered` the folder is as the last full
 * check left it so only the files that decide what runs were hashed (the full pass follows),
 * `quick` the same version was already checked in this run, `background` the full pass that
 * follows a remembered start, `none` no managed engine was in play.
 */
export type CheckMode = 'full' | 'remembered' | 'quick' | 'background' | 'none'

export interface ResolveInfo {
	ms: number
	mode: CheckMode
	source: KernelSource
	files?: number
	/** `background` only: whether the pass ended well. */
	ok?: boolean
}

/** The full pass waits for the first screen; it starts alone after this long so it is never skipped. */
export const BACKGROUND_FALLBACK_MS = 45_000

export const EARLY_EXIT_MS = 10_000
const EARLY_EXIT_STARTS = 3
const EARLY_EXITS_TO_GIVE_UP = 2

/**
 * `transient` marks a failure to read (a file another program holds for a moment) rather than a
 * verdict on the engine: it is never a reason to give an engine up for good.
 */
export type QuickVerdict =
	| { ok: true; engine: string; mode: CheckMode; files: number }
	| { ok: false; reason: string; transient?: true }

/** Error codes of a read that may work a moment later. */
const TRANSIENT_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE', 'EAGAIN', 'EIO'])

function isTransient(error: unknown): boolean {
	const code = (error as { code?: unknown } | null)?.code
	return typeof code === 'string' && TRANSIENT_CODES.has(code)
}

/** What the signed pairs kept on disk teach, whatever the state file says. */
export interface StoredTrust {
	sequence: number
	issuedAt: number
	minimumKernel?: string
}

export class KernelManager {
	private readonly live = new Map<string, number>()
	/** Versions whose whole folder was hashed in this run; later starts hash only the entry files. */
	private readonly fullyChecked = new Set<string>()
	/** Versions started from a remembered check in this run: later starts hash only the entry files too. */
	private readonly remembered = new Set<string>()
	/** Remembered starts whose full pass has not run yet. */
	private readonly pendingFull = new Map<
		string,
		{ folder: string; list: FilesList; filesSha512: string }
	>()
	private fallbackTimer: ReturnType<typeof setTimeout> | undefined
	/** A check in progress, so connections that start together share one pass over the files. */
	private readonly checking = new Map<string, Promise<QuickVerdict>>()
	private ownChoices = 0

	constructor(readonly options: ManagerOptions) {}

	get store(): KernelStore {
		return this.options.store
	}

	/** Versions that a live host was started from. */
	inUse(): ReadonlySet<string> {
		return new Set(this.live.keys())
	}

	/** Whether the feature may act at all: a key is compiled in, and the setting is on. */
	get active(): boolean {
		return this.options.keys.length > 0 && this.options.enabled()
	}

	/** Versions whose download or storing failed in this run: version -> when, where, what. Not stored. */
	readonly fetchFailures = new Map<
		string,
		{ at: number; stage: 'download' | 'install'; message: string }
	>()

	/** How many times the person has chosen this app's own engine in this run. */
	get ownEngineChoices(): number {
		return this.ownChoices
	}

	/**
	 * The highest sequence, issue time and floor among the signed pairs on disk. The state file
	 * is writable by whoever can write the folder; a pair that still verifies is not, so what it
	 * says is never forgotten when the state file is lost or edited.
	 */
	async storedTrust(): Promise<StoredTrust> {
		const { store } = this.options
		const trust: StoredTrust = { sequence: 0, issuedAt: 0 }
		let names: string[]
		try {
			names = await store.fs.readdir(store.paths.versions)
		} catch {
			return trust
		}
		for (const name of names) {
			if (!name.endsWith('.manifest.json')) continue
			const version = name.slice(0, -'.manifest.json'.length)
			if (!isKernelVersion(version)) continue
			try {
				const pair = pairPaths(store.paths, version)
				const { manifest } = verifyManifest(
					await store.fs.readFile(pair.manifest),
					await store.fs.readFile(pair.signature),
					this.options.keys,
				)
				trust.sequence = Math.max(trust.sequence, manifest.sequence)
				trust.issuedAt = Math.max(trust.issuedAt, manifest.issuedAt)
				if (
					trust.minimumKernel === undefined ||
					compareKernelVersions(manifest.minimumKernel, trust.minimumKernel) > 0
				)
					trust.minimumKernel = manifest.minimumKernel
			} catch {
				// a pair that cannot be read or does not verify teaches nothing
			}
		}
		return trust
	}

	quickCheck(version: string, bundled: BundledFacts): Promise<QuickVerdict> {
		const running = this.checking.get(version)
		if (running) return running
		const run = this.quickCheckOnce(version, bundled).finally(() => {
			if (this.checking.get(version) === run) this.checking.delete(version)
		})
		this.checking.set(version, run)
		return run
	}

	private async quickCheckOnce(version: string, bundled: BundledFacts): Promise<QuickVerdict> {
		try {
			return await this.quickCheckUnguarded(version, bundled)
		} catch (error) {
			// Whatever went wrong while looking is not a verdict on the engine, and not a failed start.
			const code = (error as { code?: unknown } | null)?.code
			return {
				ok: false,
				reason: `unreadable (${typeof code === 'string' ? code : 'error'})`,
				...(isTransient(error) ? { transient: true as const } : {}),
			}
		}
	}

	private async quickCheckUnguarded(version: string, bundled: BundledFacts): Promise<QuickVerdict> {
		const { store } = this.options
		const state = store.snapshot()
		const no = (reason: string, transient?: true): QuickVerdict => ({
			ok: false,
			reason,
			...(transient ? { transient } : {}),
		})
		if (state.bad[version]) return no(`already given up (${state.bad[version]?.reason})`)
		const stored = await this.storedTrust()
		const floor =
			state.minimumKernel && stored.minimumKernel
				? compareKernelVersions(state.minimumKernel, stored.minimumKernel) >= 0
					? state.minimumKernel
					: stored.minimumKernel
				: (state.minimumKernel ?? stored.minimumKernel)
		if (floor && compareKernelVersions(version, floor) < 0)
			return no('below the lowest allowed version')
		if (compareKernelVersions(version, bundled.commandLine) <= 0)
			return no('not newer than the bundled engine')
		try {
			const pair = pairPaths(store.paths, version)
			const manifestBytes = await store.fs.readFile(pair.manifest)
			const signatureBytes = await store.fs.readFile(pair.signature)
			const { manifest } = verifyManifest(manifestBytes, signatureBytes, this.options.keys)
			if (manifest.kernel.commandLine !== version)
				return no('the stored manifest is for another version')
			if (manifest.withdrawn.includes(version)) return no('withdrawn')
			const bundle = manifest.kernel.bundles[bundleKey(this.options.platform, this.options.arch)]
			if (!bundle) return no('the stored manifest has no copy for this computer')
			const [low, high] = this.options.contractRange
			if (manifest.kernel.desktopContract < low || manifest.kernel.desktopContract > high)
				return no('needs another version of this app')
			if (manifest.kernel.dataEpoch !== bundled.dataEpoch) return no('its data format differs')
			const folder = versionFolder(store.paths, version)
			const filesBytes = await store.fs.readFile(join(folder, 'files.json'))
			if (sha512Hex(filesBytes) !== bundle.filesSha512) return no('files.json changed')
			const list = parseFilesList(filesBytes)
			// The first start of a version hashes every file and refuses an unlisted one, unless the folder
			// is exactly as the last full check left it: then only the files that decide what runs are
			// hashed now and the full pass follows the first screen. Later starts in a run hash only the
			// files that decide what runs.
			let mode: CheckMode = 'quick'
			let problem: string | undefined
			if (this.fullyChecked.has(version) || this.remembered.has(version)) {
				problem = await verifyQuickFiles(store.fs, folder, list)
			} else if (await this.folderIsRemembered(version, bundle.filesSha512, folder, list)) {
				mode = 'remembered'
				problem = await verifyQuickFiles(store.fs, folder, list)
				if (!problem) {
					this.remembered.add(version)
					this.pendingFull.set(version, { folder, list, filesSha512: bundle.filesSha512 })
					this.armFallback()
				}
			} else {
				mode = 'full'
				let stats: Map<string, FolderStat> | undefined
				problem = await verifyFolderFully(store.fs, folder, list, (walked) => {
					stats = walked
				})
				if (!problem && stats) await this.remember(version, bundle.filesSha512, stats)
			}
			if (problem) return no(problem)
			const facts = parseKernelFacts(await store.fs.readFile(join(folder, 'kernel.json')))
			if (facts.platform !== this.options.platform || facts.arch !== this.options.arch)
				return no('built for another computer')
			if (
				facts.commandLine !== manifest.kernel.commandLine ||
				facts.engine !== manifest.kernel.engine ||
				facts.dataEpoch !== manifest.kernel.dataEpoch ||
				facts.desktopContract !== manifest.kernel.desktopContract
			)
				return no('kernel.json differs from the manifest')
			if (this.options.platform === 'darwin') await this.allowPrograms(version, folder, list)
			if (mode !== 'remembered') this.fullyChecked.add(version)
			return { ok: true, engine: manifest.kernel.engine, mode, files: list.files.length }
		} catch (error) {
			if (
				error instanceof ManifestError ||
				error instanceof FilesListError ||
				error instanceof FactsError
			)
				return no(error.message)
			// Only the error code: the message carries paths of the person's computer.
			const code = (error as { code?: unknown } | null)?.code
			return no(
				`unreadable (${typeof code === 'string' ? code : 'error'})`,
				isTransient(error) ? true : undefined,
			)
		}
	}

	/**
	 * An archive carries no file modes, and an engine an earlier app unpacked has its programs
	 * without the execute bit. It is given here, each time the engine is accepted; the record of a
	 * full check keeps sizes and times of content, which this does not change.
	 */
	private async allowPrograms(version: string, folder: string, list: FilesList): Promise<void> {
		const { store } = this.options
		for (const file of list.files) {
			if (!isEngineProgram(file.path)) continue
			const path = join(folder, file.path)
			try {
				// Only the file itself: a mode change follows a link.
				if ((await store.fs.stat(path))?.type === 'file') await store.fs.allowExecute(path)
			} catch (error) {
				// The engine still works; only its terminals would not open.
				store.log('program-mode-failed', { version, message: scrub(messageOf(error)) })
			}
		}
	}

	/** True when a record from a full check says this folder, as it is now, is unchanged. */
	private async folderIsRemembered(
		version: string,
		filesSha512: string,
		folder: string,
		list: FilesList,
	): Promise<boolean> {
		const { store } = this.options
		try {
			const record = parseVerified(await store.fs.readFile(verifiedPath(store.paths, version)))
			if (!record) return false
			const walked = await walkFolder(store.fs, folder, list)
			if ('problem' in walked) return false
			return matchesRecord(record, version, filesSha512, list, walked.stats)
		} catch {
			return false
		}
	}

	/** Keeps what a full check saw. A record that cannot be written only means the next start checks in full. */
	private async remember(
		version: string,
		filesSha512: string,
		stats: ReadonlyMap<string, FolderStat>,
	): Promise<void> {
		const { store } = this.options
		try {
			const record = buildRecord(version, filesSha512, store.now(), stats)
			if (!record) return
			const path = verifiedPath(store.paths, version)
			await store.fs.writeFile(`${path}.tmp`, JSON.stringify(record))
			await store.fs.rename(`${path}.tmp`, path)
		} catch (error) {
			store.log('remember-failed', { version, message: scrub(messageOf(error)) })
		}
	}

	private armFallback(): void {
		if (this.fallbackTimer) return
		this.fallbackTimer = setTimeout(
			() => this.startBackgroundChecks(),
			this.options.backgroundFallbackMs ?? BACKGROUND_FALLBACK_MS,
		)
		this.fallbackTimer.unref?.()
	}

	/**
	 * The full pass for every start that relied on a remembered check. Call it once the first screen
	 * is up; it starts by itself after a while if nobody does. Resolves when every pass has ended.
	 */
	startBackgroundChecks(): Promise<void> {
		if (this.fallbackTimer) clearTimeout(this.fallbackTimer)
		this.fallbackTimer = undefined
		const versions = [...this.pendingFull.keys()]
		return Promise.all(versions.map((version) => this.backgroundFull(version))).then(
			() => undefined,
		)
	}

	private async backgroundFull(version: string): Promise<void> {
		const job = this.pendingFull.get(version)
		if (!job) return
		this.pendingFull.delete(version)
		const { store } = this.options
		const began = store.now()
		const report = (ok: boolean) =>
			this.options.onResolve?.({
				ms: Math.max(0, store.now() - began),
				mode: 'background',
				source: 'managed',
				files: job.list.files.length,
				ok,
			})
		let problem: string | undefined
		let stats: Map<string, FolderStat> | undefined
		try {
			problem = await verifyFolderFully(store.fs, job.folder, job.list, (walked) => {
				stats = walked
			})
		} catch (error) {
			// A read that failed is not a verdict; the next start checks again.
			store.log('background-check-unreadable', { version, message: scrub(messageOf(error)) })
			report(false)
			return
		}
		if (!problem) {
			this.fullyChecked.add(version)
			if (stats) await this.remember(version, job.filesSha512, stats)
			report(true)
			return
		}
		this.remembered.delete(version)
		this.fullyChecked.delete(version)
		store.log('background-check-failed', { version, reason: scrub(problem) })
		report(false)
		await store
			.markBad(version, `a file changed since it was installed (${problem})`)
			.catch(() => false)
		await store.fs.rm(verifiedPath(store.paths, version)).catch(() => undefined)
		this.options.onBackgroundFailure?.({ version, reason: problem })
	}

	/**
	 * The engine a host starts from now. Promotes a pending engine; gives up bad ones. With
	 * `hold`, the folder of a managed engine is kept from this moment (before any clean-up) until
	 * `release` is called, so a host that is still starting never loses it.
	 */
	async resolve(options: { hold?: boolean } = {}): Promise<ResolvedKernel> {
		const bundled: ResolvedKernel = { entry: this.options.bundledEntry, source: 'bundled' }
		const began = this.options.store.now()
		const done = (kernel: ResolvedKernel, mode: CheckMode, files?: number): ResolvedKernel => {
			try {
				this.options.onResolve?.({
					ms: Math.max(0, this.options.store.now() - began),
					mode,
					source: kernel.source,
					...(files !== undefined ? { files } : {}),
				})
			} catch {
				// A report that fails is not a failed start.
			}
			return kernel
		}
		try {
			const override = this.options.override()
			if (override) return done({ entry: override, source: 'override' }, 'none')
			if (!this.active) return done(bundled, 'none')
			const checks: { mode: CheckMode; files: number }[] = []
			const resolved = await this.resolveManaged(bundled, options, checks)
			const last = checks[checks.length - 1]
			return done(resolved, last?.mode ?? 'none', last?.files)
		} catch (error) {
			// Never a failed start: any error while choosing (a file system error of any code, a state of
			// any shape, an exception in a check) ends in the engine inside the installer and one line.
			this.options.store.log('resolve-failed', { message: scrub(messageOf(error)) })
			return done(bundled, 'none')
		}
	}

	private async resolveManaged(
		bundled: ResolvedKernel,
		options: { hold?: boolean },
		checks: { mode: CheckMode; files: number }[],
	): Promise<ResolvedKernel> {
		const facts = await this.options.bundledFacts()
		if (!facts) return bundled
		const { store } = this.options
		let changed = false
		if (store.snapshot().pending) {
			const at = store.now()
			await store.update((state) => {
				if (!state.pending) return
				state.previous = state.current
				state.previousUpdatedAt = state.current ? state.updatedAt : undefined
				state.current = state.pending
				state.updatedAt = at
				state.pending = undefined
			})
			changed = true
		}
		const wentBack: { version: string; reason: string }[] = []
		const tried = new Set<string>()
		for (;;) {
			const state = store.snapshot()
			const candidate = [state.current, state.previous].find((v) => v && !tried.has(v))
			if (!candidate) break
			tried.add(candidate)
			let verdict = await this.quickCheck(candidate, facts)
			// A read that failed for a moment is tried once more before anything is concluded.
			if (!verdict.ok && verdict.transient) verdict = await this.quickCheck(candidate, facts)
			if (verdict.ok) {
				checks.push({ mode: verdict.mode, files: verdict.files })
				const updatedAt = candidate === state.current ? state.updatedAt : state.previousUpdatedAt
				const resolved: ResolvedKernel = {
					entry: join(versionFolder(store.paths, candidate), 'dist', 'bin.js'),
					source: 'managed',
					version: candidate,
					engine: verdict.engine,
					...(updatedAt !== undefined ? { updatedAt } : {}),
					...(wentBack.length > 0 ? { wentBack } : {}),
				}
				if (options.hold) resolved.release = this.hold(resolved)
				if (changed || wentBack.length > 0) await this.cleanup()
				return resolved
			}
			wentBack.push({ version: candidate, reason: verdict.reason })
			changed = true
			// A failure to read is not a verdict: the engine stays, and this start goes on without it.
			if (verdict.transient) store.log('quick-check-unreadable', { version: candidate })
			else {
				this.fullyChecked.delete(candidate)
				await store.markBad(candidate, verdict.reason)
			}
		}
		if (changed) await this.cleanup()
		return { ...bundled, ...(wentBack.length > 0 ? { wentBack } : {}) }
	}

	/** Removes what no slot names; never a folder a live host runs from. */
	async cleanup(): Promise<string[]> {
		try {
			return await this.options.store.cleanup(this.inUse())
		} catch (error) {
			this.options.store.log('cleanup-failed', { message: scrub(messageOf(error)) })
			return []
		}
	}

	/**
	 * A host was started on `resolved`. Counts the start (the first three decide whether an
	 * engine that dies early is given up) and marks the folder in use until `hostExited`.
	 */
	async hostStarted(resolved: ResolvedKernel): Promise<HostToken> {
		const startedAt = this.options.store.now()
		if (resolved.source !== 'managed' || !resolved.version)
			return { startedAt, startIndex: 0, ended: false }
		const { version } = resolved
		this.live.set(version, (this.live.get(version) ?? 0) + 1)
		let startIndex = 0
		try {
			await this.options.store.update((state) => {
				startIndex = (state.starts[version] ?? 0) + 1
				state.starts[version] = startIndex
			})
		} catch (error) {
			// The host is up; a count that could not be kept must not undo that.
			this.options.store.log('start-count-failed', { message: scrub(messageOf(error)) })
		}
		return { version, startedAt, startIndex, ended: false }
	}

	/**
	 * A process that is not a host (a terminal tab, a short command) runs from `resolved`: the
	 * folder is kept until the returned function is called. Not counted as a start.
	 */
	hold(resolved: ResolvedKernel): () => void {
		const { version } = resolved
		if (resolved.source !== 'managed' || !version) return () => undefined
		this.live.set(version, (this.live.get(version) ?? 0) + 1)
		let released = false
		return () => {
			if (released) return
			released = true
			const count = (this.live.get(version) ?? 1) - 1
			if (count <= 0) this.live.delete(version)
			else this.live.set(version, count)
		}
	}

	/**
	 * A host ended. `unexpected` is true only when the app did not ask for it (a close the person
	 * made, or the app shutting down, is not a failure of the engine). Returns true when this
	 * exit made the engine be given up.
	 */
	async hostExited(token: HostToken, options: { unexpected: boolean }): Promise<boolean> {
		if (token.ended) return false
		token.ended = true
		const { version } = token
		if (!version) return false
		const count = (this.live.get(version) ?? 1) - 1
		if (count <= 0) this.live.delete(version)
		else this.live.set(version, count)
		const early =
			options.unexpected &&
			this.options.store.now() - token.startedAt < EARLY_EXIT_MS &&
			token.startIndex <= EARLY_EXIT_STARTS
		if (!early) return false
		let giveUp = false
		try {
			await this.options.store.update((state) => {
				const next = (state.earlyExits[version] ?? 0) + 1
				state.earlyExits[version] = next
				giveUp = next >= EARLY_EXITS_TO_GIVE_UP
			})
			if (!giveUp) return false
			await this.options.store.markBad(version, 'it ended early twice')
			return true
		} catch (error) {
			this.options.store.log('exit-count-failed', { message: scrub(messageOf(error)) })
			return false
		}
	}

	/** Marks a managed version bad (it failed to start, to answer, or lacks a required method). */
	async markBad(version: string, reason: string): Promise<boolean> {
		try {
			return await this.options.store.markBad(version, reason)
		} catch (error) {
			this.options.store.log('mark-bad-failed', { message: scrub(messageOf(error)) })
			return false
		}
	}

	/**
	 * "Use this app's own engine": every managed engine is given up, so the next host starts the
	 * bundled one. A newer engine than these can still arrive later.
	 */
	async useOwnEngine(): Promise<void> {
		this.ownChoices++
		const at = this.options.store.now()
		this.options.store.log('own-engine-chosen')
		await this.options.store.update((state: KernelState) => {
			for (const version of [state.current, state.previous, state.pending])
				if (version) markBadIn(state, version, 'the person chose this app’s own engine', at)
		})
		await this.cleanup()
	}
}

export interface HostToken {
	version?: string
	startedAt: number
	startIndex: number
	ended: boolean
}

/**
 * Starts a host, going back when a fetched engine does not work. `attempt` spawns the host and
 * throws when it fails to spawn, to answer `initialize`, or lacks a required method. A failure
 * on a managed engine marks it bad and starts again on whatever resolves next (the one before,
 * then the bundled engine, which always ends the chain); a failure on the bundled engine is the
 * caller's. `isKernelFault` lets the caller say that a failure was not the engine's (a project
 * folder that is gone) and so must not mark anything.
 *
 * The engine of each try is held from the moment it is chosen. On success the hold is handed to
 * the caller as `release`, to be called once the host is registered with `hostStarted`.
 */
/** Room for an exit code and the last lines the host wrote, which is what makes the reason actionable. */
export const HOST_FAILED_REASON_CAP = 300

export async function startWithFallback<T>(
	manager: KernelManager,
	attempt: (kernel: ResolvedKernel) => Promise<T>,
	options: { isKernelFault?: (error: unknown) => boolean } = {},
): Promise<{ value: T; kernel: ResolvedKernel; retried: boolean; release: () => void }> {
	const wentBack: { version: string; reason: string }[] = []
	let kernel = await manager.resolve({ hold: true })
	for (;;) {
		try {
			const value = await attempt(kernel)
			const gone = [...wentBack, ...(kernel.wentBack ?? [])]
			return {
				value,
				kernel: { ...kernel, ...(gone.length > 0 ? { wentBack: gone } : {}) },
				retried: wentBack.length > 0,
				release: kernel.release ?? (() => undefined),
			}
		} catch (error) {
			kernel.release?.()
			if (kernel.source !== 'managed' || !kernel.version) throw error
			if (options.isKernelFault && !options.isKernelFault(error)) throw error
			const reason = `host failed (${scrub(messageOf(error), [], HOST_FAILED_REASON_CAP)})`
			wentBack.unshift({ version: kernel.version, reason })
			await manager.markBad(kernel.version, reason)
			await manager.cleanup().catch(() => undefined)
			kernel = await manager.resolve({ hold: true })
		}
	}
}
