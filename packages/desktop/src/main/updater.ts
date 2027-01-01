import {
	type UpdateBlocker,
	type UpdateInfo,
	type UpdateInstallOptions,
	type UpdateInstallResult,
	type UpdateState,
	type UpdateUiBusy,
	isUpdateUiBusy,
	stoppableWork,
} from '../shared/update-protocol.js'
import { releaseDerivedEnvironment } from './derived-environment.js'
import { type AppCheckAnswer, appCheckAnswer } from './update-check-dialog.js'
import type { HandoverResult } from './update-handover.js'
import { type Holder, blockedMessage, canCloseCopies } from './update-quiesce.js'
import {
	type CheckReport,
	type CheckTrigger,
	UpdateSchedule,
	firstCheckDelayMs,
} from './update-schedule.js'
import type { StageOutcome } from './update-stage.js'

/**
 * The first Desktop release whose installer understands `--stage`. An installer that does not know
 * the flag takes `<installer> --stage /S` for a plain silent install, and electron-builder's own
 * check then ends the running app and installs over it. A release the live feed may still offer
 * from before this number is therefore never staged: it installs on quit, as it always did.
 * Raise this to the version that ships the stage mode if the release lands above it.
 */
export const firstStageVersion = '0.8.39'

function versionParts(version: string): number[] | undefined {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim())
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
}

/** Negative, zero or positive like a comparator; undefined when either is not a plain x.y.z. */
export function compareVersions(a: string, b: string): number | undefined {
	const left = versionParts(a)
	const right = versionParts(b)
	if (!left || !right) return undefined
	for (let i = 0; i < 3; i++) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0)
		if (difference !== 0) return difference
	}
	return 0
}

/**
 * True when the downloaded installer is newer than the running app and from a release that has
 * the stage mode. Anything unreadable answers no.
 */
export function installerCanStage(downloaded: string, running: string | undefined): boolean {
	const known = compareVersions(downloaded, firstStageVersion)
	if (known === undefined || known < 0) return false
	if (running === undefined) return false
	const newer = compareVersions(downloaded, running)
	return newer !== undefined && newer > 0
}

/**
 * Fixed words for the log about why an update step failed: the step, and a code the library or the
 * network gave (never a message, which can hold paths).
 */
export function updateFailureDetail(stage: unknown, error: unknown): string {
	const parts: string[] = []
	if (typeof stage === 'string' && /^[a-z-]{2,24}$/.test(stage)) parts.push(`step ${stage}`)
	if (error && typeof error === 'object') {
		const { code, statusCode } = error as { code?: unknown; statusCode?: unknown }
		if (typeof code === 'string' && /^E[A-Z0-9_]{2,60}$/.test(code)) parts.push(`code ${code}`)
		if (typeof statusCode === 'number' && statusCode >= 100 && statusCode <= 599)
			parts.push(`http ${statusCode}`)
		const message = error instanceof Error ? error.message : ''
		const net = /net::(ERR_[A-Z0-9_]{2,60})/.exec(message)
		if (net) parts.push(`net ${net[1]}`)
	}
	return parts.join(', ')
}

/** The class of an update failure, in fixed words for the log: never a URL, a path or a message. */
export type UpdateFailureClass =
	| 'network'
	| 'http'
	| 'parse'
	| 'verify'
	| 'no-feed'
	| 'access'
	| 'space'
	| 'other'

/**
 * Which kind of failure an update step ended in. The library and the layout updater both give a
 * `code` (and a `statusCode` for an answer the server sent); the network errors of the platform
 * carry a `net::ERR_*` message or an OS code.
 */
export function updateFailureClass(error: unknown): { kind: UpdateFailureClass; status?: number } {
	if (!error || typeof error !== 'object') return { kind: 'other' }
	const { code, statusCode, name } = error as {
		code?: unknown
		statusCode?: unknown
		name?: unknown
	}
	const status =
		typeof statusCode === 'number' && statusCode >= 100 && statusCode <= 599
			? statusCode
			: undefined
	const text = typeof code === 'string' ? code : ''
	// This computer's own refusals: the server answered, and trying the connection again changes nothing.
	if (/^(EACCES|EPERM|EROFS|ERR_UPDATER_ACCESS)$/.test(text)) return { kind: 'access' }
	if (/^(ENOSPC|ERR_UPDATER_NO_SPACE)$/.test(text)) return { kind: 'space' }
	if (text === 'ERR_UPDATER_NO_FEED' || text === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND')
		return { kind: 'no-feed', ...(status === undefined ? {} : { status }) }
	if (text === 'ERR_UPDATER_FEED' || error instanceof SyntaxError) return { kind: 'parse' }
	// The last is the download library's own, after a whole download that does not match its hash.
	if (/^(ERR_UPDATER_HASH_MISMATCH|ERR_UPDATER_SIZE_MISMATCH|ERR_CHECKSUM_MISMATCH)$/.test(text))
		return { kind: 'verify' }
	if (text === 'ERR_UPDATER_HTTP' || status !== undefined)
		return { kind: 'http', ...(status === undefined ? {} : { status }) }
	const message = error instanceof Error ? error.message : ''
	// macOS gives no code of its own for an app that is still on its disk image.
	if (/read-only volume/i.test(message)) return { kind: 'access' }
	if (
		text === 'ERR_UPDATER_NETWORK' ||
		text === 'ERR_UPDATER_NO_BODY' ||
		/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)$/.test(
			text,
		) ||
		/net::ERR_/.test(message) ||
		name === 'TimeoutError' ||
		name === 'AbortError'
	)
		return { kind: 'network' }
	return { kind: 'other' }
}

/**
 * True when the feed answered that it holds no Desktop release yet (no `latest.yml` at the
 * rolling tag, which is what the repository answers before the first release is uploaded).
 */
export function feedHasNoRelease(error: unknown): boolean {
	// electron-updater's generic provider turns a 404 on latest.yml, and only that, into this code.
	// A bare 404 (an installer or blockmap that is missing after latest.yml named it) is a real failure.
	return (
		!!error &&
		typeof error === 'object' &&
		(error as { code?: unknown }).code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
	)
}

/**
 * The server answered, but with nothing that says what the newest release is: no feed file, or one
 * that cannot be read. The check did not happen, which is not the same as being current.
 */
export const feedUnreachable =
	'The update server has no readable release right now. Try again later.'

/** What a failed check or download says to the person, by what went wrong. */
export function updateFailureMessage(error: unknown, step: 'check' | 'download'): string {
	switch (updateFailureClass(error).kind) {
		case 'network':
			return 'Couldn’t reach the update server. Check your connection and try again.'
		case 'http':
			return 'The update server didn’t answer properly. Try again later.'
		case 'no-feed':
		case 'parse':
			return feedUnreachable
		case 'verify':
			return 'The download was damaged. Try again to download it afresh.'
		case 'access':
			return 'Namzu isn’t allowed to save the update. Check that you can change its folder, then try again.'
		case 'space':
			return 'There isn’t enough free disk space for the update. Free some space and try again.'
		case 'other':
			return step === 'check'
				? 'Couldn’t check for updates. Try again.'
				: 'Couldn’t download the update. Try again.'
	}
}

/** The slice of electron-updater's `AppUpdater` this controller drives. */
export interface AutoUpdaterLike {
	autoDownload: boolean
	autoInstallOnAppQuit: boolean
	allowDowngrade: boolean
	forceDevUpdateConfig?: boolean
	on(event: string, listener: (...args: unknown[]) => void): unknown
	setFeedURL(options: UpdateFeed): void
	checkForUpdates(): Promise<unknown>
	downloadUpdate(): Promise<unknown>
	quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export type UpdateFeed =
	| { provider: 'generic'; url: string }
	| { provider: 'github'; owner: string; repo: string }

const OWN_REPOSITORIES = ['bahadirarda/namzu']

export { firstCheckDelayMs }
/**
 * How long a registry answer for the programs Namzu works with stays fresh (engine-updates.ts). The
 * app's own checks do not use it: they run on the schedule in update-schedule.ts.
 */
export const checkIntervalMs = 4 * 60 * 60_000
export const idleRetryMs = 3_000
/** The installer takes over within this long of the hand-over, or the app starts itself again. */
export const handoverGuardMs = 10_000
/**
 * How long a restart that only switches the version once ran before anything was said. The screens
 * now say it at once; the number stays for the code that still reads it.
 */
export const restartNoticeMs = 1_000

/**
 * A feed named in the environment (development and the clean-machine test). An installed build
 * normally takes its feed from the `app-update.yml` the installer bakes in. A generic HTTP(S) URL
 * is the only source used by default; the GitHub provider is read only when asked for by name.
 */
export function updateFeedFromEnv(
	env: Record<string, string | undefined>,
	options: { packaged?: boolean } = {},
): UpdateFeed | undefined {
	if (env.NAMZU_UPDATE_PROVIDER === 'github') {
		const [owner, repo] = (env.NAMZU_UPDATE_GITHUB ?? '').split('/')
		if (!owner || !repo) return undefined
		// An installed app only ever updates from its own repository, under its current address or
		// the earlier one (a build that still names it is not refused).
		if (options.packaged && !OWN_REPOSITORIES.includes(`${owner}/${repo}`.toLowerCase()))
			return undefined
		return { provider: 'github', owner, repo }
	}
	const raw = env.NAMZU_UPDATE_FEED_URL
	if (!raw) return undefined
	try {
		const url = new URL(raw)
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
		// Updates are integrity-checked only, so an installed app takes a feed from its environment
		// solely on this machine (the clean-machine test serves one on loopback).
		if (options.packaged && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
			return undefined
		return { provider: 'generic', url: url.href }
	} catch {
		return undefined
	}
}

/**
 * True when the build's own `app-update.yml` names a provider. Installers built before the feed was
 * baked in wrote that file with only a cache folder name, so such a build checks nothing by itself.
 */
export function bakedFeedDeclared(appUpdateYml: string | undefined): boolean {
	return appUpdateYml !== undefined && /^provider:\s*\S/m.test(appUpdateYml)
}

/** Merges what each window reported; one busy window blocks the restart. */
export function uiBlockers(reports: Iterable<UpdateUiBusy>): UpdateBlocker[] {
	const found = new Set<UpdateBlocker>()
	for (const report of reports) {
		if (report.dialogOpen) found.add('dialog-open')
		if (report.typingRecent) found.add('typing-unsaved')
		if (report.computerSession) found.add('computer-session')
		if (report.unsaved) found.add('unsaved-edits')
	}
	return [...found]
}

/**
 * Shown when the versioned layout could not switch to the new version at Restart: nothing ran an
 * installer, the old version is back, and the start after this one tries again.
 */
export const layoutApplyFailed = 'It will be tried again the next time Namzu starts.'

/** Shown when the download a restart needed again is no longer offered. */
export const updateWithdrawn = 'That update is no longer offered. Your version is unchanged.'

/** Shown when the download that a restart needed again did not arrive. */
export const downloadAgainFailed =
	'Couldn’t download the update. Your version is unchanged. Try again.'

/** Shown when the new copy could not be unpacked beside the installed one: nothing was stopped. */
export const prepareFailed =
	'Couldn’t prepare the update. Your version is unchanged. Check free disk space and that you can change the Namzu folder, then try again.'

/** Shown when the installer ran after the app quit and the old version is still the one running. */
export const installerLeftOldFiles =
	'Your current version is unchanged. If it fails again, restart Windows first.'

/** The same on a Mac. */
export const macInstallerLeftOldFiles =
	'Your current version is unchanged. If it fails again, restart your Mac first.'

/**
 * Shown when the versioned layout had a switch that did not happen and nothing says who held it
 * (the attempt came from an older version of the app): the reason is the old version, not a locked
 * file, so it does not tell the person to close windows.
 */
export const layoutSwitchNotDone =
	'Namzu was still running. Quit it fully, also from the tray, start it and try again.'

export interface UpdateControllerOptions {
	/** Read lazily: electron-updater is touched only when updates are enabled. */
	updater: () => AutoUpdaterLike
	/** False in an unpackaged app that has no feed: nothing is checked and nothing is shown. */
	enabled: boolean
	feed?: UpdateFeed
	/** A feed that may legitimately have no release yet (a named test feed): a missing feed file there means current. */
	feedMayHoldNoRelease?: boolean
	/** Facts the main process owns: turns, permissions, background work. */
	mainBlockers: () => UpdateBlocker[]
	/** Each piece of running work a restart would end, by a name of its own. */
	workUnderWay?: () => readonly string[]
	/** Brings the facts that are only read now and then up to date, before a restart is decided. */
	refreshBlockers?: () => Promise<void>
	/** Our own graceful shutdown. It runs completely before the installer starts. */
	shutdown: () => Promise<void>
	/** Starts the app again when the installer could not begin after the runtime was stopped. */
	relaunch: () => void
	/**
	 * Runs after the shutdown and right before the hand-over: writes the attempt marker, keeps a
	 * copy of the small state files and ends helpers still holding files of the install. It never
	 * stops the update; a failure is only recorded.
	 */
	beforeHandover?: (version: string) => Promise<void>
	/**
	 * The versioned layout only: ends what the app owns of the install that would keep the
	 * launcher from switching, and says what is left. Runs after the runtime stopped.
	 */
	quiesce?: (options: {
		closeCopies: boolean
		/** The other copies the person's word covers, as they were shown; no other one is closed. */
		covered?: Holder[]
	}) => Promise<{
		holders: Holder[]
		runsEnded?: number
	}>
	/** Called when something is left after `quiesce`: keeps the attempt, with who held it, for the next start. */
	onBlocked?: (version: string, holders: Holder[]) => Promise<void>
	/**
	 * The versioned layout: the hand-over did not happen (a holder is left, or the launcher could
	 * not be started), so the note that holds the background service back is removed and the
	 * service may run again. Not called once the launcher took over: it ends the note itself.
	 */
	endHandover?: () => void
	/**
	 * Unpacks the downloaded installer beside the installed copy while the app keeps working (see
	 * update-stage.ts). Absent where the installer has no stage mode; the restart then installs in
	 * the usual way.
	 */
	stage?: (downloadedFile: string) => Promise<StageOutcome>
	/**
	 * Hands the swap of the staged copy to namzu-updater (update-handover.ts). Only asked while a
	 * staged copy is waiting. 'started' means the helper holds the update lock and will wait for this
	 * app to exit; anything else leaves the installer to do the whole job.
	 */
	swap?: (version: string) => Promise<HandoverResult>
	/** Quits the app after a hand-over to the helper. */
	quit?: () => void
	/**
	 * The app runs from the versioned layout (see update-layout.ts): a new version is unpacked by
	 * `stage` and started by the launcher the next time it runs, so nothing installs on quit and an
	 * unusable hand-over never turns into a visible installer (Restart then only starts the app again).
	 */
	layout?: boolean
	/** Which system this is, for the words about it. */
	platform?: NodeJS.Platform
	/** Takes back an unpacked version the feed withdrew, so that no later start switches to it. */
	revoke?: (version: string) => Promise<void>
	/** Read lazily so a test can move the guard; the real value is `handoverGuardMs`. */
	handoverGuardMs?: number
	/**
	 * The last hand-over that did not end in the new version: the installer ran after the app
	 * quit and the old version is still the one running. The update is offered again.
	 */
	failedAttempt?: { to: string; message?: string; closable?: boolean; copies?: Holder[] }
	/** The last switch was to this version, which did not start: said once, until put away. */
	rolledBack?: string
	broadcast: (state: UpdateState) => void
	/** Read each time an update is found; absent means download on its own. */
	autoDownload?: () => boolean
	/** Why an update that was found is not downloading by itself. */
	held?: () => 'metered' | 'off' | undefined
	/** Runs when a check finds nothing newer: the place to drop installers left by earlier updates. */
	onUpToDate?: () => void
	/** The running version, for the Settings page. */
	currentVersion?: string
	/** One quiet sentence about the last switch (updated, rolled back), shown beside the version. */
	notice?: () => string | undefined
	now?: () => number
	record: (event: string, details?: Record<string, unknown>) => void
}

/**
 * The update state machine. It never installs while work is active, stops the runtime itself
 * before handing control to the installer, and treats every error as quiet.
 */
export class UpdateController {
	private current: UpdateState
	private readonly reports = new Map<string, UpdateUiBusy>()
	private schedule?: UpdateSchedule
	/** A scheduled check runs without showing "checking" in the screens. */
	private quiet = false
	/** One look at the feed at a time: a check by hand during a quiet one joins it. */
	private looking?: Promise<CheckReport>
	/** The person is waiting for the running check, and for the download it starts. */
	private asked = false
	private idleTimer?: ReturnType<typeof setTimeout>
	/** The restart the person asked for, kept until it happens or they take it back. */
	private request?: {
		/** The person said Restart now: what was named and running then does not hold it back. */
		stop?: { blockers: UpdateBlocker[]; work: ReadonlySet<string> }
		closeCopies: boolean
		covered?: Holder[]
		/** For a restart nobody asked for by hand: looked at last, just before the app stops. */
		onlyIf?: () => Promise<boolean>
	}
	/** The other copies the last refused switch named: what "Close the other copy" is about. */
	private copies: Holder[] = []
	/** Why the ready update did not finish: a restart asked for and taken back returns to it. */
	private failure?: { error: string; closable?: boolean }
	/** A download the person waited for failed: it stays said until a download succeeds. */
	private downloadFailed = false
	/** A restart is being prepared right now: a second one has nothing to add. */
	private proceeding = false
	private installing = false
	private started = false
	private lastCheckedAt?: number
	/** A restart found the downloaded update unusable by this process; Restart fetches it again first. */
	private needsFetch = false
	/** While fetching again, the feed named nothing newer: the release was taken back. */
	private withdrawn = false
	private fetching = false
	/** The installer this process downloaded, and whether its unpacked copy is waiting beside the install. */
	private downloadedFile?: string
	/** The version the last download or ready copy was about; a retry after a failed attempt adopts it. */
	private fetchedVersion?: string
	private staged = false
	private staging = false
	/** The version whose copy is being unpacked before it is announced as ready. */
	private unpacking?: string
	private readonly seenFailures = new WeakSet<object>()
	/** The staging of the downloaded copy while it runs: Restart waits for it instead of racing it. */
	private stagePromise?: Promise<void>
	/** The version that did not start, while its line is still to be read. */
	private rolledBack?: string
	/** namzu-updater is running for the staged copy; the library's install on quit is off. */
	private helperStarted = false
	private handoverTimer?: ReturnType<typeof setTimeout>
	/** Windows is ending the session: nothing may start an installer then. */
	private sessionEnding = false
	private quitPrepared = false

	constructor(private readonly options: UpdateControllerOptions) {
		this.rolledBack = options.enabled ? options.rolledBack : undefined
		this.current = options.enabled
			? { status: 'idle', ...(this.rolledBack ? { rolledBack: this.rolledBack } : {}) }
			: { status: 'disabled' }
		const failed = options.enabled ? options.failedAttempt : undefined
		if (failed) {
			this.needsFetch = true
			this.copies = failed.copies ?? []
			// The helper says why in its own line when it left one.
			this.current = {
				status: 'ready',
				version: failed.to,
				error:
					failed.message ??
					(options.layout
						? layoutSwitchNotDone
						: options.platform === 'darwin'
							? macInstallerLeftOldFiles
							: installerLeftOldFiles),
				...(failed.closable ? { closable: true } : {}),
			}
			this.noteFailure(this.current)
			options.record('update_failed', { stage: 'install-after-quit' })
		}
	}

	get state(): UpdateState {
		return this.current
	}

	/** The version offered as ready has to be downloaded again before it can be installed. */
	get needsDownload(): boolean {
		return this.needsFetch
	}

	/**
	 * True while this process downloads an update, unpacks it beside the install, or holds one that
	 * is waiting there. The leftover sweep stays away then: it removes `<folder>.staging` (an
	 * unpacking it cannot tell from a cut-short one) and `<folder>.update-<version>` of a version
	 * that is not newer than the running one.
	 */
	holdsUpdateFiles(): boolean {
		return (
			this.staging ||
			this.installing ||
			this.current.status === 'downloading' ||
			(this.current.status === 'ready' && this.downloadedFile !== undefined)
		)
	}

	/** What Settings shows beside the state. */
	info(): UpdateInfo {
		return {
			currentVersion: this.options.currentVersion ?? 'unknown',
			...(this.options.notice?.() ? { notice: this.options.notice() } : {}),
			...(this.lastCheckedAt === undefined ? {} : { lastCheckedAt: this.lastCheckedAt }),
		}
	}

	private get autoDownload(): boolean {
		return this.options.autoDownload?.() ?? true
	}

	/** The setting or the connection changed. A download no longer held starts by itself. */
	autoDownloadChanged(): void {
		if (!this.started) return
		this.options.updater().autoDownload = this.autoDownload
		if (this.current.status !== 'available') return
		if (this.autoDownload) void this.download()
		else this.offer(this.current.version)
	}

	private offer(version: string): void {
		// Another version takes the place of the line about the one that did not start.
		this.rolledBack = undefined
		this.downloadFailed = false
		const held = this.options.held?.()
		this.set({ status: 'available', version, ...(held ? { held } : {}) })
	}

	private downloading(
		percent: number,
		bytesPerSecond: number,
		version: string | undefined,
		asked: boolean,
	): void {
		this.set({
			status: 'downloading',
			percent,
			bytesPerSecond,
			...(version === undefined ? {} : { version }),
			...(asked ? { asked: true } : {}),
		})
	}

	/**
	 * Fetch an update that was only offered. Nothing else starts a download when auto is off.
	 * `asked`: the person chose this, so its progress and its failure are shown.
	 */
	async download(asked = false): Promise<void> {
		const state = this.current
		if (state.status !== 'available') return
		this.downloading(0, 0, state.version, asked)
		try {
			await this.options.updater().downloadUpdate()
		} catch (error) {
			this.failed(error)
		}
	}

	private checked(): void {
		this.lastCheckedAt = (this.options.now ?? Date.now)()
	}

	/** Wires electron-updater and schedules the first check and the periodic ones. */
	start(): void {
		if (this.started || !this.options.enabled) return
		this.started = true
		const { feed } = this.options
		const updater = this.options.updater()
		updater.autoDownload = this.autoDownload
		updater.autoInstallOnAppQuit = this.quitInstallArmed()
		updater.allowDowngrade = false
		if (feed) {
			// Needed for an unpackaged run; a packaged one ignores it.
			updater.forceDevUpdateConfig = true
			updater.setFeedURL(feed)
		}
		updater.on('checking-for-update', () => {
			// A quiet check leaves what is on screen alone until it has an answer.
			if (this.quiet) return
			if (this.current.status === 'idle' || this.current.status === 'error')
				this.set({ status: 'checking' })
		})
		updater.on('update-available', ((info: { version?: string }) => {
			this.checked()
			const { status } = this.current
			if (status !== 'checking' && status !== 'idle' && status !== 'error') return
			if (this.autoDownload)
				this.downloading(0, 0, info?.version, this.asked || this.downloadFailed)
			else this.offer(info?.version ?? 'new')
		}) as never)
		updater.on('update-not-available', () => this.noneOffered())
		updater.on('download-progress', ((progress: {
			percent?: number
			bytesPerSecond?: number
		}) => {
			const state = this.current
			if (state.status !== 'downloading' && state.status !== 'checking') return
			this.downloading(
				clampPercent(progress.percent),
				Math.max(0, clampNumber(progress.bytesPerSecond)),
				state.status === 'downloading' ? state.version : undefined,
				state.status === 'downloading' ? state.asked === true : this.asked,
			)
		}) as never)
		updater.on('update-downloaded', ((info: { version?: string; downloadedFile?: string }) => {
			if (this.current.status === 'installing') return
			const version = info.version ?? 'new'
			this.fetchedVersion = version
			this.downloadedFile = info.downloadedFile
			this.staged = false
			this.failure = undefined
			this.downloadFailed = false
			// "Ready" is announced only once the copy is unpacked, so Restart is instant whenever it
			// is offered. While it unpacks the state stays a quiet, finished download.
			if (this.willStage(version, info.downloadedFile)) {
				this.unpacking = version
				const asked =
					this.current.status === 'downloading' ? this.current.asked === true : this.asked
				this.downloading(100, 0, version, asked)
			} else {
				this.set({ status: 'ready', version, staged: false })
			}
			// The library adds its quit handler right after this event, and only when the flag is
			// on at that moment. Staging has not finished yet, so the flag would be off and the
			// handler never added: "Later" would never install. The handler reads the flag again
			// at quit time, so it is switched on for this instant and put back at once.
			try {
				updater.autoInstallOnAppQuit = true
			} catch {
				// The flag is only a hint to the library.
			}
			void Promise.resolve().then(() => this.syncQuitInstall())
			this.stagePromise = this.stageDownloaded(version).finally(() => {
				this.stagePromise = undefined
			})
		}) as never)
		updater.on('error', ((error: unknown) => this.failed(error)) as never)
		this.schedule = new UpdateSchedule({
			clock: {
				now: () => (this.options.now ?? Date.now)(),
				after: (ms, run) => {
					const timer = setTimeout(run, ms)
					timer.unref?.()
					return () => clearTimeout(timer)
				},
			},
			run: (trigger) => this.scheduledCheck(trigger),
			record: (detail) => this.options.record('update_check', { detail }),
		})
		this.schedule.start()
	}

	/**
	 * The app has a reason to look again (the window gained focus, the machine woke, the network
	 * came back). The schedule decides whether the last check is old enough.
	 */
	nudge(trigger: 'focus' | 'resume' | 'online'): void {
		this.schedule?.nudge(trigger)
	}

	private async scheduledCheck(_trigger: CheckTrigger): Promise<CheckReport> {
		if (this.looking) return { outcome: 'skipped', detail: 'a check is already running' }
		this.quiet = true
		return this.checkOnce()
	}

	/** One look at the feed, and how it went in a few fixed words. */
	private async checkOnce(): Promise<CheckReport> {
		if (this.looking) return this.looking
		const status = this.current.status
		if (!this.options.enabled || (status !== 'idle' && status !== 'error')) {
			this.quiet = false
			this.asked = false
			return {
				outcome: 'skipped',
				detail: this.options.enabled ? `nothing to check while ${status}` : 'updates are off',
			}
		}
		this.looking = this.look()
		try {
			return await this.looking
		} finally {
			this.looking = undefined
			this.quiet = false
			this.asked = false
		}
	}

	/** The feed names nothing newer than what runs. */
	private noneOffered(): void {
		this.checked()
		if (this.fetching) this.withdrawn = true
		try {
			this.options.onUpToDate?.()
		} catch {
			// Housekeeping never disturbs the update state.
		}
		this.downloadFailed = false
		if (this.current.status === 'checking' || this.current.status === 'error')
			this.set({ status: 'idle' })
	}

	private async look(): Promise<CheckReport> {
		let thrown: unknown
		try {
			await this.options.updater().checkForUpdates()
		} catch (error) {
			thrown = error
			this.failed(error)
		}
		const after = (this.current as UpdateState).status
		if (after === 'error')
			return { outcome: 'error', detail: updateFailureDetail('check', thrown) || 'check failed' }
		if (after === 'downloading' || after === 'available' || after === 'ready')
			return { outcome: 'ok', detail: 'newer version found' }
		return { outcome: 'ok', detail: 'no newer version' }
	}

	/**
	 * A check the person asked for. It joins a quiet one that is already running, which stops being
	 * quiet, and a download it finds or finds running counts as asked for.
	 */
	async check(): Promise<void> {
		this.asked = true
		this.quiet = false
		const state = this.current
		if (state.status === 'downloading' && !state.asked) this.set({ ...state, asked: true })
		const joined = this.looking !== undefined
		if (joined && (this.current.status === 'idle' || this.current.status === 'error'))
			this.set({ status: 'checking' })
		const report = await this.checkOnce()
		if (!joined && report.outcome !== 'skipped') this.schedule?.noteManual(report)
	}

	/** A check by hand, and what it left the app with. */
	async checkByHand(): Promise<AppCheckAnswer> {
		await this.check()
		return appCheckAnswer(this.current)
	}

	/** The renderer's own facts for one window; the latest report replaces the last. */
	report(windowId: string, busy: unknown): void {
		if (!isUpdateUiBusy(busy)) return
		this.reports.set(windowId, busy)
	}

	forgetWindow(windowId: string): void {
		this.reports.delete(windowId)
	}

	/** Drops reports of windows that are gone. */
	retainWindows(ids: Iterable<string>): void {
		const live = new Set(ids)
		for (const id of [...this.reports.keys()]) if (!live.has(id)) this.reports.delete(id)
	}

	blockers(): UpdateBlocker[] {
		return [...new Set([...this.options.mainBlockers(), ...uiBlockers(this.reports.values())])]
	}

	/**
	 * Restart to update. The request is kept: while something is in the way it is looked at again
	 * at every idle moment, until it happens or `cancel` takes it back. Nothing installs unless
	 * this was called.
	 */
	async install(
		options: UpdateInstallOptions = {},
		onlyIf?: () => Promise<boolean>,
	): Promise<UpdateInstallResult> {
		if (this.proceeding || this.installing) {
			// Said while the restart is being looked at: the next look takes it in.
			if (options.stopWork) this.allowStopping(options.stopWork)
			return { ok: true }
		}
		if (this.current.status !== 'ready')
			return { ok: false, error: 'No update is ready to install.' }
		// "Restart now" adds to the request that waits: what else it asked for still holds.
		if (options.stopWork) {
			// Taken back meanwhile, perhaps in another window: a late press asks for nothing new.
			if (!this.request) return this.takenBack()
			this.allowStopping(options.stopWork)
			return this.proceed()
		}
		this.request =
			options.closeCopies === true
				? { closeCopies: true, covered: [...this.copies] }
				: { closeCopies: false }
		if (onlyIf) this.request.onlyIf = onlyIf
		return this.proceed()
	}

	/** The person agreed to end what the notice they saw named, and nothing that began since. */
	private allowStopping(named: readonly UpdateBlocker[]): void {
		if (!this.request) return
		this.request.stop = {
			blockers: named.filter((blocker) => stoppableWork[blocker]),
			work: new Set(this.options.workUnderWay?.() ?? []),
		}
	}

	/**
	 * The one way to a restart, for the first try and for every retry: nothing in the way, the
	 * download in hand, the copy unpacked, and still nothing in the way. A request taken back
	 * meanwhile stops it at the next of those steps.
	 */
	private async proceed(): Promise<UpdateInstallResult> {
		if (this.proceeding || this.installing) return { ok: true }
		this.proceeding = true
		this.clearIdleTimer()
		try {
			const held = await this.heldBack()
			if (held) return held
			let version = this.readyVersion()
			if (version === undefined) return this.takenBack()
			if (this.needsFetch) {
				const fetched = await this.fetchAgain(version)
				if (fetched === undefined) {
					this.request = undefined
					if (this.withdrawn) return { ok: false, error: updateWithdrawn }
					return { ok: false, error: this.failure?.error ?? downloadAgainFailed }
				}
				version = fetched
				if (!this.request) return this.takenBack()
			}
			// A copy still being unpacked is finished first: switching, or running the installer beside
			// the one that is staging, would only fail.
			if (this.stagePromise) await this.stagePromise
			// The versioned layout has no installer to fall back on. A copy that is not unpacked (the
			// first unpacking failed or never ran) is tried again now, and without it nothing is stopped.
			if (this.options.layout && !this.staged) {
				await this.stageDownloaded(version)
				if (!this.staged && this.options.stage) return this.notPrepared(version)
			}
			// Fetching and unpacking take a while, and work may have begun meanwhile.
			const began = await this.heldBack()
			if (began) return began
			const request = this.request
			if (!request || this.readyVersion() !== version) return this.takenBack()
			if (request.onlyIf) {
				if (!(await request.onlyIf())) {
					this.cancel()
					return this.takenBack()
				}
				if (this.request !== request) return this.takenBack()
			}
			return await this.perform(version, request)
		} finally {
			this.proceeding = false
		}
	}

	private readyVersion(): string | undefined {
		return this.current.status === 'ready' ? this.current.version : undefined
	}

	/** The unpacking failed: it is said, and the next try downloads the removed archive again. */
	private notPrepared(version: string): UpdateInstallResult {
		if (!this.request || this.readyVersion() !== version) return this.takenBack()
		this.request = undefined
		this.needsFetch = true
		this.set({ status: 'ready', version, error: prepareFailed })
		return { ok: false, error: prepareFailed }
	}

	private takenBack(): UpdateInstallResult {
		return { ok: false, error: 'The restart was cancelled.' }
	}

	/**
	 * Looks at what is in the way now. Something is: the request waits and is looked at again.
	 * Nothing is: undefined, and the caller goes on.
	 */
	private async heldBack(): Promise<UpdateInstallResult | undefined> {
		try {
			await this.options.refreshBlockers?.()
		} catch {
			// The facts stay as they were last read.
		}
		const state = this.current
		if (!this.request || state.status !== 'ready') return this.takenBack()
		const all = this.blockers()
		const agreed = this.request.stop
		// Work that began since the person agreed was never named to them.
		const more = agreed && this.options.workUnderWay?.().some((work) => !agreed.work.has(work))
		let blockers = more ? all : all.filter((blocker) => !agreed?.blockers.includes(blocker))
		if (blockers.length === 0) return undefined
		// Something the person was not told about is in the way: the agreement ends, and the notice
		// names everything again.
		this.request.stop = undefined
		blockers = all
		if (!state.waiting || !sameBlockers(blockers, state.waiting))
			this.set({
				status: 'ready',
				version: state.version,
				staged: this.staged,
				waiting: blockers,
			})
		this.scheduleIdleCheck()
		return { ok: false, blockers }
	}

	/**
	 * After a restart this process has not downloaded the update, so the updater cannot install it.
	 * Asking for it again reuses the installer already in the cache when its checksum matches.
	 */
	private async fetchAgain(version: string): Promise<string | undefined> {
		const updater = this.options.updater()
		this.fetchedVersion = undefined
		this.fetching = true
		this.withdrawn = false
		this.downloading(0, 0, version, true)
		updater.autoDownload = false
		try {
			try {
				await updater.checkForUpdates()
			} catch (error) {
				// A feed that may hold no release answers so once its only one is taken back.
				if (!(this.options.feedMayHoldNoRelease && feedHasNoRelease(error))) throw error
				this.noneOffered()
			}
			// Nothing is offered, so there is nothing to ask for and nothing to wait for.
			if (this.withdrawn) {
				// Before it is said to be gone: the launcher would otherwise start the unpacked copy.
				await this.options.revoke?.(version)
				this.needsFetch = false
				this.downloadedFile = undefined
				this.staged = false
				this.unpacking = undefined
				this.failure = undefined
				this.downloadFailed = false
				this.copies = []
				this.set({ status: 'idle' })
				return undefined
			}
			await updater.downloadUpdate()
			// Not announced as ready while it is still being unpacked.
			if (this.stagePromise) await this.stagePromise
			this.needsFetch = false
			this.failure = undefined
			// The feed may name a newer version than the failed attempt did (the app was updated
			// again while the old attempt sat there): the copy that was just fetched is the one to
			// switch to, not the version the failure record remembers.
			const fetched = this.fetchedVersion ?? version
			// The feed went back to an earlier one: the newer unpacked copy was taken back.
			if ((compareVersions(fetched, version) ?? 0) < 0) await this.options.revoke?.(version)
			this.set({ status: 'ready', version: fetched, staged: this.staged })
			return fetched
		} catch (error) {
			this.options.record('update_failed', { stage: 'download', error })
			const { kind } = updateFailureClass(error)
			this.set({
				status: 'ready',
				version,
				error:
					kind === 'access' || kind === 'space'
						? updateFailureMessage(error, 'download')
						: downloadAgainFailed,
			})
			return undefined
		} finally {
			updater.autoDownload = this.autoDownload
			this.fetching = false
		}
	}

	/** Don't restart: forget the request, the update stays ready. Also puts the rolled-back line away. */
	cancel(): void {
		if (this.installing) return
		this.request = undefined
		this.clearIdleTimer()
		const state = this.current
		if ((state.status === 'idle' || state.status === 'error') && state.rolledBack) {
			this.rolledBack = undefined
			const { rolledBack: _, ...rest } = state
			this.set(rest)
			return
		}
		if (state.status === 'ready' && (state.waiting || state.error))
			this.set({
				status: 'ready',
				version: state.version,
				// Taking a retry back does not undo the failure it was for.
				...(state.waiting ? this.failure : {}),
			})
	}

	dispose(): void {
		clearTimeout(this.handoverTimer)
		this.schedule?.stop()
		this.clearIdleTimer()
	}

	private scheduleIdleCheck(): void {
		this.clearIdleTimer()
		this.idleTimer = setTimeout(() => {
			this.idleTimer = undefined
			if (this.request) void this.proceed()
		}, idleRetryMs)
		this.idleTimer.unref?.()
	}

	private clearIdleTimer(): void {
		clearTimeout(this.idleTimer)
		this.idleTimer = undefined
	}

	/**
	 * Quietly unpacks the downloaded update beside the installed copy. The restart then only
	 * renames it into place. A failure changes nothing for the person: the restart installs in the
	 * usual way, with its own window.
	 */
	private async stageDownloaded(version: string): Promise<void> {
		const file = this.downloadedFile
		const announce = this.unpacking === version
		// The layout may find the version already unpacked (no download this run): no file, still staged.
		if (!this.options.stage || (!file && !this.options.layout) || this.staging) return
		// An installer that cannot stage would install over the running app: never start it here.
		if (!installerCanStage(version, this.options.currentVersion)) {
			this.options.record('update_staged', {
				detail: `not staged ${version}: the installer of that release has no stage mode`,
			})
			this.finishUnpacking(version, false)
			return
		}
		this.staging = true
		let outcome: StageOutcome
		try {
			outcome = await this.options.stage(file ?? '')
		} catch (error) {
			outcome = { ok: false, reason: 'spawn' }
			this.options.record('update_failed', { stage: 'stage', error })
		} finally {
			this.staging = false
		}
		if (!outcome.ok && outcome.reason !== 'spawn')
			this.options.record('update_failed', {
				stage: 'stage',
				error: new Error(
					`staging ended with ${outcome.reason}${outcome.code == null ? '' : ` ${outcome.code}`}`,
				),
			})
		const state = this.current
		if (announce && this.unpacking === version && this.downloadedFile === file) {
			// Nothing newer replaced it meanwhile: the copy is announced now, staged or not.
			this.options.record('update_staged', {
				detail: `${outcome.ok ? 'staged' : 'not staged'} ${version}`,
			})
			this.finishUnpacking(version, outcome.ok)
			return
		}
		if (state.status !== 'ready' || state.version !== version || this.downloadedFile !== file)
			return
		this.staged = outcome.ok
		// The line the update smoke waits for: the copy is waiting beside the install (or is not).
		this.options.record('update_staged', {
			detail: `${outcome.ok ? 'staged' : 'not staged'} ${version}`,
		})
		this.set({ ...state, staged: outcome.ok })
	}

	/** Whether the downloaded copy will be unpacked here (so "ready" waits for it). */
	private willStage(version: string, file: string | undefined): boolean {
		if (this.unpacking === version) return true
		return (
			!!this.options.stage &&
			(!!file || !!this.options.layout) &&
			!this.staging &&
			installerCanStage(version, this.options.currentVersion)
		)
	}

	private finishUnpacking(version: string, staged: boolean): void {
		if (this.unpacking !== version) return
		this.unpacking = undefined
		this.staged = staged
		this.set({ status: 'ready', version, staged })
	}

	/** Install on quit is armed only while a staged update is ready and nothing else owns the updater. */
	private quitInstallArmed(): boolean {
		const state = this.current
		return (
			!this.sessionEnding &&
			!this.helperStarted &&
			!this.installing &&
			state.status === 'ready' &&
			state.staged === true &&
			!state.error
		)
	}

	/**
	 * Runs on a normal quit, after our own shutdown and before the app exits: when the library is
	 * about to install the staged update silently, the same preparation as for Restart now runs
	 * (the attempt marker, a copy of the small state files, helpers ended).
	 */
	async beforeQuit(): Promise<void> {
		// The layout's launcher applies a staged version at the next start, never at quit.
		if (this.options.layout) return
		if (!this.quitInstallArmed() || this.quitPrepared) return
		const state = this.current
		if (state.status !== 'ready') return
		this.quitPrepared = true
		try {
			await this.options.beforeHandover?.(state.version)
		} catch (error) {
			this.options.record('update_failed', { stage: 'handover', error })
		}
		// A helper that took the staged copy replaces the installer that would run on quit.
		await this.swapStaged(state.version)
	}

	/**
	 * Starts namzu-updater for the staged copy. When it says it is running, the library's own
	 * install on quit is switched off so the two never both run. Never throws.
	 */
	private async swapStaged(version: string): Promise<HandoverResult> {
		if (!this.staged || !this.options.swap) return 'missing'
		let result: HandoverResult
		try {
			result = await this.options.swap(version)
		} catch (error) {
			this.options.record('update_failed', { stage: 'handover', error })
			return 'failed'
		}
		// A helper from an earlier attempt still runs: the library's install on quit must not
		// start a second swap beside it either.
		if (result === 'started' || result === 'busy') {
			this.helperStarted = true
			try {
				this.options.updater().autoInstallOnAppQuit = false
			} catch {
				// The updater is only touched when it exists.
			}
		}
		return result
	}

	/** Windows is ending the session: never start an installer while it shuts down. */
	sessionEnd(): void {
		this.sessionEnding = true
		this.syncQuitInstall()
	}

	private syncQuitInstall(): void {
		if (!this.started) return
		try {
			this.options.updater().autoInstallOnAppQuit = this.quitInstallArmed()
		} catch {
			// The updater is only touched when it exists.
		}
	}

	private async perform(
		version: string,
		request: { closeCopies: boolean; covered?: Holder[] },
	): Promise<UpdateInstallResult> {
		this.installing = true
		this.request = undefined
		this.clearIdleTimer()
		this.showPhase(version, 'preparing')
		try {
			await this.options.shutdown()
		} catch (error) {
			// The runtime may be half stopped; the installer must not run over it.
			this.installing = false
			this.options.record('update_failed', { stage: 'shutdown', error })
			this.set({
				status: 'ready',
				version,
				error: 'Namzu could not stop its work cleanly, so the update was not installed.',
			})
			return { ok: false, error: 'Namzu couldn’t stop, so the update wasn’t installed.' }
		}
		this.showPhase(version, 'installing')
		const blocked = await this.quiesceInstall(version, request)
		if (blocked) return blocked
		try {
			await this.options.beforeHandover?.(version)
		} catch (error) {
			this.options.record('update_failed', { stage: 'handover', error })
		}
		const handed = await this.swapStaged(version)
		if (handed !== 'started') this.options.endHandover?.()
		if (handed === 'busy') {
			// An earlier helper is still swapping or waiting: nothing else may run beside it.
			this.installing = false
			this.set({
				status: 'ready',
				version,
				staged: this.staged,
				error: 'Another update is still finishing. Try again in a moment.',
			})
			return { ok: false, error: 'Another update is still finishing.' }
		}
		if (handed === 'started') {
			// The helper supervises from here: it waits for this app to exit, ends what is left of
			// it after a grace period, swaps and starts the new copy. No hand-over guard applies.
			;(this.options.quit ?? (() => undefined))()
			return { ok: true }
		}
		if (this.options.layout) {
			// No installer exists for this layout. The runtime is already stopped, so the app starts
			// again and says why; the launcher switches on a later start.
			this.installing = false
			this.options.record('update_failed', {
				stage: 'install',
				error: new Error(`the launcher could not be started (${handed})`),
			})
			this.set({ status: 'ready', version, staged: this.staged, error: layoutApplyFailed })
			this.options.relaunch()
			return { ok: false, error: layoutApplyFailed }
		}
		// The installer starts the new version with this environment: nothing this app derived.
		const restoreEnvironment = releaseDerivedEnvironment()
		try {
			// Not silent: the installer shows its small window while it swaps the copy in, and
			// force-run opens the new version when it is done.
			this.options.updater().quitAndInstall(false, true)
		} catch (error) {
			restoreEnvironment()
			this.installerFailed(error)
			return { ok: false, error: 'The installer could not start.' }
		}
		this.armHandoverGuard()
		return { ok: true }
	}

	/**
	 * The versioned layout: before the launcher is asked to switch, what the app owns of the
	 * install is ended (bounded). When something that cannot be ended is left, the switch is not
	 * attempted: the install stays as it is and the person is told who holds it.
	 */
	private async quiesceInstall(
		version: string,
		{ closeCopies, covered }: { closeCopies: boolean; covered?: Holder[] },
	): Promise<UpdateInstallResult | undefined> {
		if (!this.options.layout || !this.options.quiesce) return undefined
		let holders: Holder[] = []
		try {
			holders = (await this.options.quiesce({ closeCopies, ...(covered ? { covered } : {}) }))
				.holders
		} catch (error) {
			// A step that could not look must not block the update: the launcher decides.
			this.options.record('update_failed', { stage: 'quiesce', error })
			return undefined
		}
		if (holders.length === 0) return undefined
		this.copies = holders.filter((h) => h.role === 'copy')
		this.options.endHandover?.()
		const message = blockedMessage(holders)
		try {
			await this.options.onBlocked?.(version, holders)
		} catch (error) {
			this.options.record('update_failed', { stage: 'handover', error })
		}
		this.installing = false
		this.options.record('update_failed', {
			stage: 'quiesce',
			error: new Error(`still running: ${holders.map((h) => h.role).join(', ')}`),
		})
		this.set({
			status: 'ready',
			version,
			staged: this.staged,
			error: message,
			...(canCloseCopies(holders) ? { closable: true } : {}),
		})
		// The runtime is stopped already, so the app starts again, as for any refused switch.
		this.options.relaunch()
		return { ok: false, error: message }
	}

	/**
	 * The installer waits for this app to exit. If the app is still here after the guard, the
	 * hand-over did not happen; the installer would sit waiting for us, so the app starts again
	 * and tells the person (the attempt marker makes the next start show the notice).
	 */
	private armHandoverGuard(): void {
		clearTimeout(this.handoverTimer)
		this.handoverTimer = setTimeout(() => {
			this.handoverTimer = undefined
			if (!this.installing) return
			this.installerFailed(new Error('the app was still running after the hand-over'))
		}, this.options.handoverGuardMs ?? handoverGuardMs)
		this.handoverTimer.unref?.()
	}

	/** After our shutdown the runtime is gone, so a refused installer means starting again. */
	private installerFailed(error: unknown): void {
		clearTimeout(this.handoverTimer)
		this.handoverTimer = undefined
		this.installing = false
		this.options.record('update_failed', { stage: 'install', error })
		this.options.relaunch()
	}

	private failed(error: unknown): void {
		if (this.fetching) return
		// The layout updater reports a failure on its event and by throwing: one failure, one record.
		if (typeof error === 'object' && error !== null) {
			if (this.seenFailures.has(error)) return
			this.seenFailures.add(error)
		}
		const state = this.current
		const status = state.status
		if (status === 'installing') {
			// The versioned layout has no installer to give up on: the restart goes on and ends by
			// itself, so a late failure of the updater is only written down.
			if (this.options.layout) this.options.record('update_failed', { stage: status, error })
			else this.installerFailed(error)
			return
		}
		this.options.record('update_failed', { stage: status, error })
		// No release published yet is not a failure where that can happen: stay current. A published
		// build always has a feed file, so there a missing one means the check did not happen.
		if (
			this.options.feedMayHoldNoRelease &&
			(status === 'checking' || status === 'idle' || status === 'error') &&
			feedHasNoRelease(error)
		) {
			this.checked()
			this.set({ status: 'idle' })
			return
		}
		// A downloaded update stays installable; only a check or download is reported.
		if (status === 'ready') return
		// While the download the person waited for is still missing, a check that fails is that
		// download failing: its line and its way on stay.
		const step = status === 'downloading' || this.downloadFailed ? 'download' : 'check'
		const asked =
			this.downloadFailed || (state.status === 'downloading' ? state.asked === true : this.asked)
		if (step === 'download' && asked) this.downloadFailed = true
		this.set({
			status: 'error',
			message: updateFailureMessage(error, step),
			step,
			...(asked ? { asked: true } : {}),
		})
	}

	/**
	 * What the screens say while Restart works, from the moment nothing can take it back. The
	 * installer path has two phases; the versioned layout only switches a folder.
	 */
	private showPhase(version: string, phase: 'preparing' | 'installing'): void {
		const shown = this.options.layout ? 'restarting' : phase
		const state = this.current
		if (state.status === 'installing' && state.phase === shown) return
		this.set({ status: 'installing', version, phase: shown })
	}

	private noteFailure(state: UpdateState): void {
		if (state.status !== 'ready' || !state.error) return
		this.failure = { error: state.error, ...(state.closable ? { closable: true } : {}) }
	}

	private set(next: UpdateState): void {
		// Every ready state says whether the copy is staged, whoever built it, and every idle or
		// failed one whether a version that did not start is still to be said.
		const state: UpdateState =
			next.status === 'ready' && next.staged === undefined
				? { ...next, staged: this.staged }
				: (next.status === 'idle' || next.status === 'error') && this.rolledBack
					? { ...next, rolledBack: this.rolledBack }
					: next
		this.noteFailure(state)
		this.current = state
		this.syncQuitInstall()
		this.options.broadcast(state)
	}
}

function clampNumber(value: number | undefined): number {
	return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
}

function clampPercent(value: number | undefined): number {
	return Math.min(100, Math.max(0, clampNumber(value)))
}

function sameBlockers(a: UpdateBlocker[], b: UpdateBlocker[]): boolean {
	return a.length === b.length && a.every((item) => b.includes(item))
}
