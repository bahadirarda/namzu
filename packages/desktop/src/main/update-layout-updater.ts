import { win32 } from 'node:path'
import { type DownloadDeps, DownloadError, downloadFile, localFailure } from './update-download.js'
import {
	type LatestFeed,
	archiveUrl,
	latestJsonUrl,
	normalizeBase,
	parseLatestJson,
} from './update-feed.js'
import { type ToolDeps, helperInApp, prepareArgs, runHelper } from './update-layout-tools.js'
import {
	type Layout,
	appDirOf,
	currentFilePath,
	parseCurrentFile,
	readyPathOf,
	stagingDirOf,
} from './update-layout.js'
import type { StageOutcome } from './update-stage.js'
import type { AutoUpdaterLike, UpdateFeed } from './updater.js'
import { compareVersions } from './updater.js'

/** The range of the app-to-engine protocol this app accepts, as the helper's `--health` takes it. */
export const engineProtocolRange = '1-1'

export interface LayoutUpdaterDeps {
	layout: Layout
	/** The folder URL of the feed, from `app-update.yml` or the environment; undefined means no feed. */
	feedBase: () => string | undefined
	resourcesPath: string
	/**
	 * Reads a small text file, following redirects (the release asset address redirects to the file
	 * store). `headers` carries the conditional request; a 304 answers with no text.
	 */
	fetchText: (url: string, headers?: Record<string, string>) => Promise<FeedAnswer>
	download: DownloadDeps
	readFile: (path: string) => string | undefined
	exists: (path: string) => boolean
	tools?: ToolDeps
	record?: (line: string) => void
	/** The scratch folder helper commands run in (never the install folder). */
	cwd: string
}

export interface FeedAnswer {
	status: number
	text: string
	/** The validators the server sent with a 200, kept for the next conditional request. */
	etag?: string
	lastModified?: string
}

/** The last feed the server sent in full, and what proves it unchanged. */
interface CachedFeed {
	feed: LatestFeed
	etag?: string
	lastModified?: string
}

/** The name and OS code of a failed request, when they are plain words. */
function causeWords(error: unknown): string {
	const words: string[] = []
	const name = (error as { name?: unknown } | null)?.name
	if (typeof name === 'string' && /^[A-Za-z]{2,40}$/.test(name)) words.push(name)
	const inner = (error as { cause?: unknown } | null)?.cause ?? error
	const code = (inner as { code?: unknown } | null)?.code
	if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,60}$/.test(code)) words.push(code)
	return words.join(' ') || 'unknown'
}

type Listener = (...args: unknown[]) => void

class UpdaterError extends Error {
	constructor(
		message: string,
		readonly code: string,
		readonly statusCode?: number,
	) {
		super(message)
	}
}

/**
 * The layout's replacement for electron-updater, behind the same slice (`AutoUpdaterLike`) the
 * controller already drives: it reads `latest.json`, downloads the app archive, and (through
 * `stage`) has namzu-updater unpack and health-check the new `app-<version>` folder while the
 * app keeps running. Nothing here installs: the new version starts when the launcher next runs.
 */
export class LayoutUpdater implements AutoUpdaterLike {
	autoDownload = true
	autoInstallOnAppQuit = false
	allowDowngrade = false
	forceDevUpdateConfig = false
	private readonly listeners = new Map<string, Listener[]>()
	private base?: string
	private latest?: LatestFeed
	private cached?: CachedFeed
	private downloading?: Promise<void>

	constructor(private readonly deps: LayoutUpdaterDeps) {}

	on(event: string, listener: Listener): this {
		this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
		return this
	}

	setFeedURL(feed: UpdateFeed): void {
		if (feed.provider === 'generic') this.base = normalizeBase(feed.url)
	}

	private emit(event: string, ...args: unknown[]): void {
		for (const listener of this.listeners.get(event) ?? []) listener(...args)
	}

	/** The archive keeps the feed's own file name: the helper tells a zip from a tar.zst by its extension. */
	private archivePath(feed: LatestFeed): string {
		return win32.join(stagingDirOf(this.deps.layout.root), 'download', feed.archive.name)
	}

	/** The feed this process last read, for the stage step. */
	get pending(): LatestFeed | undefined {
		return this.latest
	}

	async checkForUpdates(): Promise<void> {
		this.emit('checking-for-update')
		const base = this.base ?? this.deps.feedBase()
		if (!base) throw this.fail(new UpdaterError('no feed', 'ERR_UPDATER_NO_FEED'))
		// A feed the server has already sent in full is asked about again with its validators: an
		// unchanged file answers 304 and costs a few hundred bytes.
		const cached = this.cached
		const conditional: Record<string, string> = {}
		if (cached?.etag) conditional['If-None-Match'] = cached.etag
		else if (cached?.lastModified) conditional['If-Modified-Since'] = cached.lastModified
		let answer: FeedAnswer
		try {
			answer = await this.deps.fetchText(latestJsonUrl(base), conditional)
		} catch (error) {
			// The cause stays in the log in fixed words (an error name and an OS code, never a URL).
			this.deps.record?.(`feed unreachable (${causeWords(error)})`)
			throw this.fail(new UpdaterError('feed unreachable', 'ERR_UPDATER_NETWORK'))
		}
		if (answer.status === 404)
			throw this.fail(new UpdaterError('no feed file', 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', 404))
		let feed: LatestFeed | undefined
		if (answer.status === 304 && cached) {
			// The same file as last time: judged again below, because an earlier failure to download
			// it is still to be retried.
			this.deps.record?.(`feed not modified (${cached.feed.version})`)
			feed = cached.feed
		} else {
			if (answer.status !== 200)
				throw this.fail(new UpdaterError('feed error', 'ERR_UPDATER_HTTP', answer.status))
			feed = parseLatestJson(answer.text)
			if (!feed) throw this.fail(new UpdaterError('feed unreadable', 'ERR_UPDATER_FEED'))
			this.cached = {
				feed,
				...(answer.etag ? { etag: answer.etag } : {}),
				...(answer.lastModified ? { lastModified: answer.lastModified } : {}),
			}
		}
		this.base = base
		if (!this.offerable(feed.version)) {
			// What an earlier check offered is taken back with it: nothing is left to download.
			this.latest = undefined
			this.emit('update-not-available', { version: feed.version })
			return
		}
		this.latest = feed
		this.emit('update-available', { version: feed.version })
		if (this.autoDownload) void this.downloadUpdate().catch(() => undefined)
	}

	/** A version newer than the running one that was not given up on and is not below a pause. */
	private offerable(version: string): boolean {
		const newer = compareVersions(version, this.deps.layout.version)
		if (newer === undefined || newer <= 0) return false
		const text = this.deps.readFile(currentFilePath(this.deps.layout.root))
		const current = text ? parseCurrentFile(text) : undefined
		if (current?.failed.some((f) => f.version === version)) {
			this.deps.record?.(`not offered ${version}: it failed on this machine`)
			return false
		}
		if (current?.paused) {
			const above = compareVersions(version, current.paused)
			if (above === undefined || above <= 0) {
				this.deps.record?.(`not offered ${version}: updating is paused at ${current.paused}`)
				return false
			}
		}
		return true
	}

	downloadUpdate(): Promise<void> {
		if (this.downloading) return this.downloading
		const feed = this.latest
		const base = this.base
		if (!feed || !base)
			return Promise.reject(this.fail(new UpdaterError('nothing to download', 'ERR_UPDATER_STATE')))
		const run = async (): Promise<void> => {
			// A copy that was unpacked and checked earlier (the app was closed before the restart).
			if (this.deps.exists(readyPathOf(this.deps.layout.root, feed.version))) {
				this.emit('update-downloaded', { version: feed.version, downloadedFile: undefined })
				return
			}
			const dest = this.archivePath(feed)
			try {
				await downloadFile(
					{
						url: archiveUrl(base, feed.archive.name),
						dest,
						size: feed.archive.size,
						sha512: feed.archive.sha512,
						onProgress: (percent, bytesPerSecond) =>
							this.emit('download-progress', { percent, bytesPerSecond }),
					},
					this.deps.download,
				)
			} catch (error) {
				const reason =
					error instanceof DownloadError ? error.reason : (localFailure(error) ?? 'network')
				throw this.fail(
					new UpdaterError(
						'download failed',
						`ERR_UPDATER_${reason.replace('-', '_').toUpperCase()}`,
						error instanceof DownloadError ? error.status : undefined,
					),
				)
			}
			this.emit('update-downloaded', { version: feed.version, downloadedFile: dest })
		}
		this.downloading = run().finally(() => {
			this.downloading = undefined
		})
		return this.downloading
	}

	/**
	 * Has namzu-updater unpack the archive into `app-<version>` and health-check it. A folder that
	 * is already there and marked whole is taken as it is. Never rejects.
	 */
	async stage(): Promise<StageOutcome> {
		const feed = this.latest
		if (!feed) return { ok: false, reason: 'spawn' }
		const { layout } = this.deps
		if (this.deps.exists(readyPathOf(layout.root, feed.version))) return { ok: true, code: 0 }
		const archive = this.archivePath(feed)
		const answer = await runHelper(
			helperInApp(this.deps.resourcesPath),
			prepareArgs({
				helper: helperInApp(this.deps.resourcesPath),
				root: layout.root,
				version: feed.version,
				archive,
				archiveSha512: feed.archive.sha512,
				manifestDigest: feed.manifestDigest,
				engineProtocol: engineProtocolRange,
				cwd: this.deps.cwd,
			}),
			this.deps.cwd,
			this.deps.tools,
		)
		if (!answer.ok) {
			this.deps.record?.(`stage failed: ${answer.code ?? 'unknown'}`)
			// The archive of a version that failed its check is not kept for a retry.
			await this.deps.download.fs.remove(archive).catch(() => undefined)
			return { ok: false, reason: 'exit', code: 1 }
		}
		await this.deps.download.fs.remove(archive).catch(() => undefined)
		return { ok: true, code: 0 }
	}

	/**
	 * Takes the whole mark off an unpacked version newer than the running one: the launcher switches
	 * only to a marked one, and the helper marks it again if it is offered again.
	 */
	async revoke(version: string): Promise<void> {
		if ((compareVersions(version, this.deps.layout.version) ?? 0) <= 0) return
		await this.deps.download.fs.remove(readyPathOf(this.deps.layout.root, version))
	}

	/** True when `version` is unpacked, checked and marked whole beside the running one. */
	isStaged(version: string): boolean {
		return this.deps.exists(readyPathOf(this.deps.layout.root, version))
	}

	appFolder(version: string): string {
		return appDirOf(this.deps.layout.root, version)
	}

	/** Not used by the layout: nothing installs from inside the app. */
	quitAndInstall(): void {
		throw new UpdaterError(
			'the layout starts a new version through the launcher',
			'ERR_UPDATER_NO_INSTALL',
		)
	}

	private fail(error: UpdaterError): UpdaterError {
		this.emit('error', error)
		return error
	}
}
