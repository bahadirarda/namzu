import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateBlocker, UpdateState } from '../shared/update-protocol.js'
import type { HandoverResult } from './update-handover.js'
import { nudgeMinAgeMs, pollIntervalMs } from './update-schedule.js'
import type { StageOutcome } from './update-stage.js'
import {
	type AutoUpdaterLike,
	UpdateController,
	type UpdateFeed,
	bakedFeedDeclared,
	compareVersions,
	downloadAgainFailed,
	feedHasNoRelease,
	feedUnreachable,
	firstCheckDelayMs,
	firstStageVersion,
	handoverGuardMs,
	idleRetryMs,
	installerCanStage,
	installerLeftOldFiles,
	layoutApplyFailed,
	layoutSwitchNotDone,
	macInstallerLeftOldFiles,
	prepareFailed,
	restartNoticeMs,
	uiBlockers,
	updateFailureClass,
	updateFailureDetail,
	updateFailureMessage,
	updateFeedFromEnv,
	updateWithdrawn,
} from './updater.js'

class FakeUpdater extends EventEmitter implements AutoUpdaterLike {
	autoDownload = false
	autoInstallOnAppQuit = true
	allowDowngrade = true
	forceDevUpdateConfig = false
	feed?: UpdateFeed
	checks = 0
	calls: string[] = []
	checkResult: () => Promise<unknown> = async () => undefined
	setFeedURL(feed: UpdateFeed) {
		this.feed = feed
	}
	checkForUpdates() {
		this.checks += 1
		return this.checkResult()
	}
	downloads = 0
	downloadUpdate() {
		this.downloads += 1
		return Promise.resolve()
	}
	quitAndInstall(silent?: boolean, force?: boolean) {
		this.calls.push(`quitAndInstall:${silent}:${force}`)
	}
}

function build(
	overrides: {
		enabled?: boolean
		blockers?: () => UpdateBlocker[]
		autoDownload?: () => boolean
		now?: () => number
		feedMayHoldNoRelease?: boolean
		beforeHandover?: (version: string) => Promise<void>
		quiesce?: (options: { closeCopies: boolean }) => Promise<{
			holders: { pid: number; role: 'service' | 'app' | 'copy'; refused?: true }[]
		}>
		endHandover?: () => void
		onBlocked?: (
			version: string,
			holders: { pid: number; role: 'service' | 'app' | 'copy' }[],
		) => Promise<void>
		failedAttempt?: { to: string; message?: string }
		stage?: (file: string) => Promise<StageOutcome>
		swap?: (version: string) => Promise<HandoverResult>
		quit?: () => void
		currentVersion?: string
		layout?: boolean
		platform?: NodeJS.Platform
		rolledBack?: string
		revoke?: (version: string) => Promise<void>
		workUnderWay?: () => readonly string[]
		refreshBlockers?: () => Promise<void>
	} = {},
) {
	const updater = new FakeUpdater()
	const states: UpdateState[] = []
	const log: string[] = []
	updater.calls = log
	const records: string[] = []
	let release!: () => void
	let shutdownError: Error | undefined
	const controller = new UpdateController({
		updater: () => updater,
		enabled: overrides.enabled ?? true,
		...(overrides.autoDownload ? { autoDownload: overrides.autoDownload } : {}),
		...(overrides.now ? { now: overrides.now } : {}),
		...(overrides.feedMayHoldNoRelease ? { feedMayHoldNoRelease: true } : {}),
		...(overrides.beforeHandover ? { beforeHandover: overrides.beforeHandover } : {}),
		...(overrides.failedAttempt ? { failedAttempt: overrides.failedAttempt } : {}),
		...(overrides.stage ? { stage: overrides.stage } : {}),
		...(overrides.swap ? { swap: overrides.swap } : {}),
		...(overrides.quiesce ? { quiesce: overrides.quiesce } : {}),
		...(overrides.onBlocked ? { onBlocked: overrides.onBlocked } : {}),
		...(overrides.endHandover ? { endHandover: overrides.endHandover } : {}),
		...(overrides.quit ? { quit: overrides.quit } : {}),
		...(overrides.layout ? { layout: true } : {}),
		...(overrides.platform ? { platform: overrides.platform } : {}),
		...(overrides.rolledBack ? { rolledBack: overrides.rolledBack } : {}),
		...(overrides.revoke ? { revoke: overrides.revoke } : {}),
		...(overrides.workUnderWay ? { workUnderWay: overrides.workUnderWay } : {}),
		...(overrides.refreshBlockers ? { refreshBlockers: overrides.refreshBlockers } : {}),
		currentVersion: overrides.currentVersion ?? '1.2.3',
		feed: { provider: 'generic', url: 'http://127.0.0.1:9/feed/' },
		mainBlockers: overrides.blockers ?? (() => []),
		shutdown: async () => {
			log.push('shutdown:start')
			if (shutdownError) throw shutdownError
			await new Promise<void>((resolve) => {
				release = resolve
				queueMicrotask(() => resolve())
			})
			log.push('shutdown:end')
		},
		relaunch: () => log.push('relaunch'),
		broadcast: (state) => states.push(state),
		record: (event) => records.push(event),
	})
	return {
		updater,
		controller,
		states,
		log,
		records,
		failShutdown: (error: Error) => {
			shutdownError = error
		},
		release: () => release?.(),
	}
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('configuration', () => {
	it('treats a build whose app-update.yml names no provider as having no feed', () => {
		expect(bakedFeedDeclared(undefined)).toBe(false)
		expect(bakedFeedDeclared('updaterCacheDirName: namzu-updater\n')).toBe(false)
		expect(
			bakedFeedDeclared('provider: generic\nurl: https://example.test/\nupdaterCacheDirName: x\n'),
		).toBe(true)
		expect(bakedFeedDeclared('provider: github\nowner: a\nrepo: b\nupdaterCacheDirName: x\n')).toBe(
			true,
		)
	})
	it('downloads on its own but never installs on quit or downgrades', () => {
		const { updater, controller } = build()
		controller.start()
		expect(updater.autoDownload).toBe(true)
		expect(updater.autoInstallOnAppQuit).toBe(false)
		expect(updater.allowDowngrade).toBe(false)
		expect(updater.feed).toEqual({
			provider: 'generic',
			url: 'http://127.0.0.1:9/feed/',
		})
		expect(updater.forceDevUpdateConfig).toBe(true)
	})

	it('does nothing when disabled', async () => {
		const { updater, controller } = build({ enabled: false })
		controller.start()
		await vi.advanceTimersByTimeAsync(pollIntervalMs * 2)
		expect(updater.checks).toBe(0)
		expect(controller.state).toEqual({ status: 'disabled' })
	})

	it('reads the feed from the environment, GitHub only when named', () => {
		expect(updateFeedFromEnv({})).toBeUndefined()
		expect(updateFeedFromEnv({ NAMZU_UPDATE_FEED_URL: 'http://localhost:8080/x' })).toEqual({
			provider: 'generic',
			url: 'http://localhost:8080/x',
		})
		expect(updateFeedFromEnv({ NAMZU_UPDATE_FEED_URL: 'file:///etc/passwd' })).toBeUndefined()
		expect(updateFeedFromEnv({ NAMZU_UPDATE_FEED_URL: 'not a url' })).toBeUndefined()
		expect(updateFeedFromEnv({ NAMZU_UPDATE_GITHUB: 'bahadirarda/namzu' })).toBeUndefined()
		expect(
			updateFeedFromEnv({
				NAMZU_UPDATE_PROVIDER: 'github',
				NAMZU_UPDATE_GITHUB: 'bahadirarda/namzu',
			}),
		).toEqual({ provider: 'github', owner: 'bahadirarda', repo: 'namzu' })
	})

	it('lets an installed app take an environment feed only from loopback or its own repository', () => {
		const packaged = { packaged: true }
		expect(
			updateFeedFromEnv({ NAMZU_UPDATE_FEED_URL: 'http://127.0.0.1:8080/feed' }, packaged),
		).toEqual({ provider: 'generic', url: 'http://127.0.0.1:8080/feed' })
		expect(
			updateFeedFromEnv({ NAMZU_UPDATE_FEED_URL: 'https://updates.example.com/feed' }, packaged),
		).toBeUndefined()
		expect(
			updateFeedFromEnv(
				{
					NAMZU_UPDATE_PROVIDER: 'github',
					NAMZU_UPDATE_GITHUB: 'someone/fork',
				},
				packaged,
			),
		).toBeUndefined()
		expect(
			updateFeedFromEnv(
				{
					NAMZU_UPDATE_PROVIDER: 'github',
					NAMZU_UPDATE_GITHUB: 'other-owner/namzu',
				},
				packaged,
			),
		).toBeUndefined()
		expect(
			updateFeedFromEnv(
				{ NAMZU_UPDATE_PROVIDER: 'github', NAMZU_UPDATE_GITHUB: 'bahadirarda/namzu' },
				packaged,
			),
		).toEqual({ provider: 'github', owner: 'bahadirarda', repo: 'namzu' })
		expect(updateFeedFromEnv({ NAMZU_UPDATE_PROVIDER: 'github' })).toBeUndefined()
	})
})

describe('schedule', () => {
	it('checks once after 30 seconds and then every 15 minutes', async () => {
		const { updater, controller } = build()
		controller.start()
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs - 1)
		expect(updater.checks).toBe(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(updater.checks).toBe(1)
		await vi.advanceTimersByTimeAsync(pollIntervalMs)
		expect(updater.checks).toBe(2)
		controller.dispose()
		await vi.advanceTimersByTimeAsync(pollIntervalMs)
		expect(updater.checks).toBe(2)
	})

	it('checks on a focus, wake or network nudge once the last check is five minutes old', async () => {
		const { updater, controller } = build()
		controller.start()
		controller.nudge('focus')
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(updater.checks).toBe(1)
		controller.nudge('focus')
		await vi.advanceTimersByTimeAsync(nudgeMinAgeMs - 1)
		controller.nudge('resume')
		expect(updater.checks).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		controller.nudge('online')
		await vi.advanceTimersByTimeAsync(0)
		expect(updater.checks).toBe(2)
		controller.dispose()
	})

	it('backs off after a failed scheduled check and says how each check went', async () => {
		const { updater, controller, records } = build()
		updater.checkResult = async () => {
			throw Object.assign(new Error('x'), { code: 'ERR_UPDATER_NETWORK' })
		}
		controller.start()
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(updater.checks).toBe(1)
		await vi.advanceTimersByTimeAsync(2 * 60_000 - 1)
		expect(updater.checks).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(updater.checks).toBe(2)
		expect(records.filter((r) => r === 'update_check')).toHaveLength(2)
		controller.dispose()
	})

	it('does not show "checking" for a scheduled check that finds nothing', async () => {
		const { updater, controller, states } = build()
		updater.checkResult = async () => {
			updater.emit('checking-for-update')
			updater.emit('update-not-available')
		}
		controller.start()
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(updater.checks).toBe(1)
		expect(states.some((s) => s.status === 'checking')).toBe(false)
		controller.dispose()
	})

	it('shows the ready notice at once when a scheduled check finds an update', async () => {
		const { updater, controller, states } = build()
		updater.checkResult = async () => {
			updater.emit('checking-for-update')
			updater.emit('update-available', { version: '9.9.9' })
			updater.emit('update-downloaded', { version: '9.9.9' })
		}
		controller.start()
		await vi.advanceTimersByTimeAsync(firstCheckDelayMs)
		expect(states.at(-1)).toMatchObject({ status: 'ready', version: '9.9.9' })
		controller.dispose()
	})

	it('does not check while a download or a ready update owns the updater', async () => {
		const { updater, controller } = build()
		controller.start()
		updater.emit('update-available')
		await controller.check()
		expect(updater.checks).toBe(0)
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.check()
		expect(updater.checks).toBe(0)
	})
})

describe('states', () => {
	it('follows a check through download to ready', () => {
		const { updater, controller, states } = build()
		controller.start()
		updater.emit('checking-for-update')
		updater.emit('update-available', { version: '2.0.0' })
		updater.emit('download-progress', {
			percent: 41.6,
			bytesPerSecond: 1234.4,
		})
		updater.emit('download-progress', {
			percent: 250,
			bytesPerSecond: Number.NaN,
		})
		updater.emit('update-downloaded', { version: '2.0.0' })
		expect(states).toEqual([
			{ status: 'checking' },
			{ status: 'downloading', version: '2.0.0', percent: 0, bytesPerSecond: 0 },
			{ status: 'downloading', version: '2.0.0', percent: 42, bytesPerSecond: 1234 },
			{ status: 'downloading', version: '2.0.0', percent: 100, bytesPerSecond: 0 },
			{ status: 'ready', version: '2.0.0', staged: false },
		])
	})

	it('returns to idle when there is nothing newer', () => {
		const { updater, controller } = build()
		controller.start()
		updater.emit('checking-for-update')
		updater.emit('update-not-available')
		expect(controller.state).toEqual({ status: 'idle' })
	})

	it('tells the host when a check finds nothing newer, and survives its failure', () => {
		const calls: string[] = []
		const updater = new FakeUpdater()
		const controller = new UpdateController({
			updater: () => updater,
			enabled: true,
			mainBlockers: () => [],
			shutdown: async () => undefined,
			relaunch: () => undefined,
			broadcast: () => undefined,
			record: () => undefined,
			onUpToDate: () => {
				calls.push('up-to-date')
				throw new Error('disk busy')
			},
		})
		controller.start()
		updater.emit('checking-for-update')
		updater.emit('update-not-available')
		expect(calls).toEqual(['up-to-date'])
		expect(controller.state).toEqual({ status: 'idle' })
	})

	it('reports a failed check quietly, keeps no details, and recovers on the next check', async () => {
		const { updater, controller, records } = build()
		controller.start()
		updater.checkResult = async () => {
			throw new Error('ENOTFOUND secret.example')
		}
		await controller.check()
		expect(controller.state).toEqual({
			status: 'error',
			message: 'Couldn’t check for updates. Try again.',
			step: 'check',
			asked: true,
		})
		expect(JSON.stringify(controller.state)).not.toContain('secret')
		expect(records.filter((r) => r === 'update_failed')).toEqual(['update_failed'])
		updater.checkResult = async () => undefined
		updater.emit('checking-for-update')
		expect(controller.state.status).toBe('checking')
	})

	it('a 404 on the feed file of a published build is a failed check, not up to date, and is not counted as checked', async () => {
		const { updater, controller, records } = build()
		controller.start()
		const missing = Object.assign(new Error('Cannot find latest.yml'), {
			code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
		})
		updater.checkResult = async () => {
			updater.emit('checking-for-update')
			updater.emit('error', missing)
			throw missing
		}
		await controller.check()
		expect(controller.state).toEqual({
			status: 'error',
			message: feedUnreachable,
			step: 'check',
			asked: true,
		})
		expect(controller.info().lastCheckedAt).toBeUndefined()
		expect(records.length).toBeGreaterThan(0)
	})

	it('treats a feed with no latest.yml as no release yet: current, no error, only a diagnostic', async () => {
		const { updater, controller, records, states } = build({ feedMayHoldNoRelease: true })
		controller.start()
		const missing = Object.assign(
			new Error('Cannot find latest.yml in the latest release artifacts'),
			{
				code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
			},
		)
		updater.checkResult = async () => {
			// electron-updater emits the error and also rejects the check.
			updater.emit('checking-for-update')
			updater.emit('error', missing)
			throw missing
		}
		await controller.check()
		expect(controller.state).toEqual({ status: 'idle' })
		expect(states.some((state) => state.status === 'error')).toBe(false)
		expect(records.length).toBeGreaterThan(0)
		expect(controller.info().lastCheckedAt).toBeDefined()
	})

	it('still reports another failure after a no-release answer', async () => {
		const { updater, controller } = build({ feedMayHoldNoRelease: true })
		controller.start()
		updater.checkResult = async () => {
			throw Object.assign(new Error('x'), {
				code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
			})
		}
		await controller.check()
		expect(controller.state).toEqual({ status: 'idle' })
		updater.checkResult = async () => {
			throw Object.assign(new Error('boom'), { statusCode: 500 })
		}
		await controller.check()
		expect(controller.state).toEqual({
			status: 'error',
			message: 'The update server didn’t answer properly. Try again later.',
			step: 'check',
			asked: true,
		})
	})

	it('keeps a 404 on the installer after latest.yml named it an error', async () => {
		const { updater, controller } = build()
		controller.start()
		updater.checkResult = async () => {
			updater.emit('checking-for-update')
			updater.emit('update-available', { version: '2.0.0' })
			// autoDownload is on: the status is now downloading when the installer 404s.
			updater.emit(
				'error',
				Object.assign(new Error('404 Namzu-Setup-2.0.0.exe'), {
					statusCode: 404,
				}),
			)
			return undefined
		}
		await controller.check()
		expect(controller.state).toEqual({
			status: 'error',
			message: 'The update server didn’t answer properly. Try again later.',
			step: 'download',
			asked: true,
		})
	})

	it.each([
		['EACCES', 'check', 'Namzu isn’t allowed to save the update.'],
		['ENOSPC', 'download', 'There isn’t enough free disk space for the update.'],
		['ERR_UPDATER_NETWORK', 'check', 'Couldn’t reach the update server.'],
		['ERR_UPDATER_HASH_MISMATCH', 'download', 'The download was damaged.'],
		// What the download library throws after a whole download that does not match its hash.
		['ERR_CHECKSUM_MISMATCH', 'download', 'The download was damaged.'],
		['EODD', 'download', 'Couldn’t download the update.'],
	] as const)('says what stopped it for %s at the %s step', (code, step, line) => {
		const error = Object.assign(new Error('/private/detail'), { code })
		const said = updateFailureMessage(error, step)
		expect(said.startsWith(line)).toBe(true)
		expect(said).not.toContain('detail')
	})

	it('says once that a new version did not start, over later checks, until it is put away', async () => {
		const { updater, controller } = build({ rolledBack: '2.0.0' })
		controller.start()
		expect(controller.state).toEqual({ status: 'idle', rolledBack: '2.0.0' })
		updater.checkResult = async () => {
			throw new Error('boom')
		}
		await controller.check()
		expect(controller.state).toMatchObject({ status: 'error', rolledBack: '2.0.0' })
		controller.cancel()
		expect(controller.state.status).toBe('error')
		expect(controller.state).not.toHaveProperty('rolledBack')
	})

	it('recognises the no-release answers and nothing else', () => {
		expect(feedHasNoRelease({ code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })).toBe(true)
		expect(feedHasNoRelease({ statusCode: 404 })).toBe(false)
		expect(feedHasNoRelease(new Error('HttpError: 404 ... Namzu-Setup-0.2.0.exe'))).toBe(false)
		expect(feedHasNoRelease(new Error('ENOTFOUND'))).toBe(false)
		expect(feedHasNoRelease({ statusCode: 403 })).toBe(false)
		expect(feedHasNoRelease(undefined)).toBe(false)
	})

	it('keeps a downloaded update installable through a later error event', () => {
		const { updater, controller } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		updater.emit('error', new Error('late'))
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
	})
})

describe('automatic download setting', () => {
	it('only offers the update when automatic download is off, and downloads when asked', async () => {
		const { updater, controller, states } = build({
			autoDownload: () => false,
		})
		controller.start()
		expect(updater.autoDownload).toBe(false)
		updater.emit('checking-for-update')
		updater.emit('update-available', { version: '2.0.0' })
		expect(controller.state).toEqual({ status: 'available', version: '2.0.0' })
		expect(updater.downloads).toBe(0)
		// A later scheduled check does not disturb an offered update.
		await controller.check()
		expect(updater.checks).toBe(0)
		await controller.download()
		expect(updater.downloads).toBe(1)
		expect(states.at(-1)).toEqual({
			status: 'downloading',
			version: '2.0.0',
			percent: 0,
			bytesPerSecond: 0,
		})
		updater.emit('update-downloaded', { version: '2.0.0' })
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
	})

	it('does nothing when there is no offered update to download', async () => {
		const { updater, controller } = build({ autoDownload: () => false })
		controller.start()
		await controller.download()
		expect(updater.downloads).toBe(0)
		expect(controller.state).toEqual({ status: 'idle' })
	})

	it('follows the setting live and takes an offered update when it is turned on', () => {
		let auto = false
		const { updater, controller } = build({ autoDownload: () => auto })
		controller.start()
		updater.emit('checking-for-update')
		updater.emit('update-available', { version: '2.0.0' })
		expect(controller.state.status).toBe('available')
		auto = true
		controller.autoDownloadChanged()
		expect(updater.autoDownload).toBe(true)
		expect(updater.downloads).toBe(1)
		expect(controller.state.status).toBe('downloading')
	})

	it('reports the running version and the time of the last finished check from the injected clock', () => {
		let clock = 1_000
		const { updater, controller } = build({ now: () => clock })
		controller.start()
		expect(controller.info()).toEqual({ currentVersion: '1.2.3' })
		updater.emit('checking-for-update')
		clock = 5_000
		updater.emit('update-not-available')
		expect(controller.info()).toEqual({
			currentVersion: '1.2.3',
			lastCheckedAt: 5_000,
		})
	})
})

describe('install gate', () => {
	it('refuses when nothing is ready', async () => {
		const { controller, updater } = build()
		controller.start()
		expect(await controller.install()).toEqual({
			ok: false,
			error: 'No update is ready to install.',
		})
		expect(updater.calls).toEqual([])
	})

	it('names what blocks and installs nothing', async () => {
		let blocked: UpdateBlocker[] = ['turn-running', 'permission-pending']
		const { updater, controller, log } = build({ blockers: () => blocked })
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		expect(await controller.install()).toEqual({
			ok: false,
			blockers: ['turn-running', 'permission-pending'],
		})
		expect(controller.state).toEqual({
			status: 'ready',
			staged: false,
			version: '2.0.0',
			waiting: ['turn-running', 'permission-pending'],
		})
		expect(log).toEqual([])
		blocked = []
	})

	it('merges window reports and counts any window', async () => {
		const { updater, controller } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		controller.report('a', {
			dialogOpen: false,
			typingRecent: false,
			computerSession: false,
		})
		controller.report('b', {
			dialogOpen: true,
			typingRecent: true,
			computerSession: false,
		})
		controller.report('c', { nonsense: true })
		expect(controller.blockers()).toEqual(['dialog-open', 'typing-unsaved'])
		controller.forgetWindow('b')
		expect(controller.blockers()).toEqual([])
		expect(uiBlockers([{ dialogOpen: false, typingRecent: false, computerSession: true }])).toEqual(
			['computer-session'],
		)
	})

	it('installs at the next idle moment only after Restart, and not after Later', async () => {
		let blocked: UpdateBlocker[] = ['turn-running']
		const { updater, controller, log } = build({ blockers: () => blocked })
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await vi.advanceTimersByTimeAsync(idleRetryMs * 3)
		blocked = []
		await vi.advanceTimersByTimeAsync(idleRetryMs * 3)
		// Never chosen, so nothing installs just because the app went idle.
		expect(log).toEqual([])
		blocked = ['turn-running']
		await controller.install()
		await vi.advanceTimersByTimeAsync(idleRetryMs * 2)
		expect(log).toEqual([])
		blocked = []
		await vi.advanceTimersByTimeAsync(idleRetryMs)
		expect(log).toEqual(['shutdown:start', 'shutdown:end', 'quitAndInstall:false:true'])

		const later = build({ blockers: () => ['turn-running'] })
		later.controller.start()
		later.updater.emit('update-downloaded', { version: '2.0.0' })
		await later.controller.install()
		later.controller.cancel()
		expect(later.controller.state).toEqual({
			status: 'ready',
			staged: false,
			version: '2.0.0',
		})
		await vi.advanceTimersByTimeAsync(idleRetryMs * 5)
		expect(later.log).toEqual([])
	})

	it('updates the named reasons while it waits', async () => {
		let blocked: UpdateBlocker[] = ['turn-running']
		const { updater, controller, states } = build({ blockers: () => blocked })
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.install()
		blocked = ['permission-pending']
		await vi.advanceTimersByTimeAsync(idleRetryMs)
		expect(states.at(-1)).toEqual({
			status: 'ready',
			staged: false,
			version: '2.0.0',
			waiting: ['permission-pending'],
		})
	})
})

describe('Restart now', () => {
	const restarted = ['shutdown:start', 'shutdown:end', 'quitAndInstall:false:true']

	/** A downloaded update whose restart was asked for and waits for what is in the way. */
	async function waiting(first: UpdateBlocker[], running: string[]) {
		const now = { blockers: first, work: running, beforeLook: () => {} }
		const made = build({
			blockers: () => now.blockers,
			workUnderWay: () => now.work,
			refreshBlockers: async () => now.beforeLook(),
		})
		made.controller.start()
		made.updater.emit('update-downloaded', { version: '2.0.0' })
		await made.controller.install()
		expect(made.log).toEqual([])
		return { ...made, now }
	}
	const stillWaiting = (blockers: UpdateBlocker[]) => ({
		status: 'ready',
		staged: false,
		version: '2.0.0',
		waiting: blockers,
	})

	it('ends the work the notice named and restarts', async () => {
		const { controller, log } = await waiting(
			['turn-running', 'background-work'],
			['turn:a:1', 'job:a:x:1'],
		)
		await expect(
			controller.install({ stopWork: ['turn-running', 'background-work'] }),
		).resolves.toEqual({ ok: true })
		expect(log).toEqual(restarted)
	})

	it.each([
		['a reply that began after the press', ['turn:a:1'], ['turn:a:1', 'turn:b:1']],
		['the next reply of the same conversation', ['turn:a:1'], ['turn:a:2']],
		['a job that took the place of one that ended', ['job:a:x:1'], ['job:a:y:2']],
	])('stops nothing for %s, and names what is in the way again', async (_case, before, after) => {
		const { controller, log, now } = await waiting(['turn-running'], before)
		// The work changes between the press and the look at what is in the way.
		now.beforeLook = () => {
			now.work = after
		}
		await expect(controller.install({ stopWork: ['turn-running'] })).resolves.toEqual({
			ok: false,
			blockers: ['turn-running'],
		})
		expect(controller.state).toEqual(stillWaiting(['turn-running']))
		// The agreement ended with that look: the idle checks after it stop nothing either.
		now.beforeLook = () => {}
		await vi.advanceTimersByTimeAsync(idleRetryMs * 3)
		expect(log).toEqual([])
	})

	it('does not end work of a kind the notice had not named', async () => {
		const { controller, log, now } = await waiting(['turn-running'], ['turn:a:1'])
		now.blockers = ['turn-running', 'background-work']
		await expect(controller.install({ stopWork: ['turn-running'] })).resolves.toEqual({
			ok: false,
			blockers: ['turn-running', 'background-work'],
		})
		expect(log).toEqual([])
	})

	it('never restarts over what only the person can finish, even when it is named', async () => {
		const { controller, log } = await waiting(['turn-running', 'typing-unsaved'], ['turn:a:1'])
		await expect(
			controller.install({ stopWork: ['turn-running', 'typing-unsaved'] }),
		).resolves.toEqual({ ok: false, blockers: ['turn-running', 'typing-unsaved'] })
		await vi.advanceTimersByTimeAsync(idleRetryMs * 3)
		expect(log).toEqual([])
	})

	it('asks for nothing new once the restart was taken back', async () => {
		const { controller, log } = await waiting(['turn-running'], ['turn:a:1'])
		controller.cancel()
		await expect(controller.install({ stopWork: ['turn-running'] })).resolves.toEqual({
			ok: false,
			error: 'The restart was cancelled.',
		})
		await vi.advanceTimersByTimeAsync(idleRetryMs * 3)
		expect(log).toEqual([])
		expect(controller.state).toEqual({ status: 'ready', staged: false, version: '2.0.0' })
	})
})

describe('the hand-over to the installer', () => {
	it('writes its marker after the shutdown and before quitAndInstall', async () => {
		const handover: string[] = []
		const { updater, controller, log } = build({
			beforeHandover: async (version) => {
				log.push(`handover:${version}`)
				handover.push(version)
			},
		})
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.install()
		expect(handover).toEqual(['2.0.0'])
		expect(log).toEqual([
			'shutdown:start',
			'shutdown:end',
			'handover:2.0.0',
			'quitAndInstall:false:true',
		])
	})

	it('still installs when the marker step fails, and records it', async () => {
		const { updater, controller, log, records } = build({
			beforeHandover: async () => {
				throw new Error('disk full')
			},
		})
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		expect(await controller.install()).toEqual({ ok: true })
		expect(log).toContain('quitAndInstall:false:true')
		expect(records).toContain('update_failed')
	})

	it('starts ready with a plain error when the last installer left the old version running', () => {
		const { controller, records } = build({ failedAttempt: { to: '2.0.0' } })
		expect(controller.state).toEqual({
			status: 'ready',
			version: '2.0.0',
			error: installerLeftOldFiles,
		})
		expect(records).toEqual(['update_failed'])
	})

	it('does not tell a Mac to restart Windows', () => {
		const { controller } = build({ platform: 'darwin', failedAttempt: { to: '2.0.0' } })
		expect(controller.state).toMatchObject({ error: macInstallerLeftOldFiles })
		expect(macInstallerLeftOldFiles).not.toContain('Windows')
	})

	it('says the old version was running, not a locked file, for a layout switch that did not happen', () => {
		const { controller } = build({ layout: true, failedAttempt: { to: '2.0.0' } })
		expect(controller.state).toEqual({
			status: 'ready',
			version: '2.0.0',
			error: layoutSwitchNotDone,
		})
		expect(layoutSwitchNotDone).not.toMatch(/other Namzu windows/)
	})

	it('hands over the version it fetched again, not the one the failed attempt remembers', async () => {
		const swapped: string[] = []
		const { updater, controller } = build({
			layout: true,
			failedAttempt: { to: '2.0.0' },
			stage: async () => ({ ok: true }),
			swap: async (version) => {
				swapped.push(version)
				return 'started'
			},
			quit: () => undefined,
		})
		updater.downloadUpdate = () => {
			updater.downloads += 1
			updater.emit('update-downloaded', { version: '2.0.5' })
			return Promise.resolve()
		}
		controller.start()
		expect(await controller.install()).toEqual({ ok: true })
		expect(swapped).toEqual(['2.0.5'])
	})

	it('shows no error when the last attempt reached its version', () => {
		const { controller } = build()
		expect(controller.state).toEqual({ status: 'idle' })
	})

	it('fetches the update again on retry because this process never downloaded it', async () => {
		const { updater, controller, log } = build({ failedAttempt: { to: '2.0.0' } })
		controller.start()
		expect(await controller.install()).toEqual({ ok: true })
		expect(updater.checks).toBe(1)
		expect(updater.downloads).toBe(1)
		expect(log).toEqual(['shutdown:start', 'shutdown:end', 'quitAndInstall:false:true'])
	})

	it('says the download failed and stays ready to try again when fetching again fails', async () => {
		const { updater, controller, log } = build({ failedAttempt: { to: '2.0.0' } })
		updater.checkResult = async () => {
			throw new Error('offline')
		}
		controller.start()
		expect(await controller.install()).toMatchObject({ ok: false })
		expect(controller.state).toEqual({
			status: 'ready',
			staged: false,
			version: '2.0.0',
			error: downloadAgainFailed,
		})
		expect(log).toEqual([])
	})

	it('takes a withdrawn version out of the launcher’s reach before saying it is gone', async () => {
		let revoked: () => void = () => undefined
		const revoke = vi.fn(
			(_version: string) =>
				new Promise<undefined>((done) => {
					revoked = () => done(undefined)
				}),
		)
		const { updater, controller, log } = build({ failedAttempt: { to: '2.0.0' }, revoke })
		updater.checkResult = async () => {
			updater.emit('update-not-available')
			return undefined
		}
		controller.start()
		const answered = vi.fn()
		const install = controller.install()
		void install.then(answered)
		await vi.advanceTimersByTimeAsync(0)
		expect(revoke).toHaveBeenCalledWith('2.0.0')
		// While the launcher could still start it, it is neither announced as gone nor answered.
		expect(controller.state).not.toEqual({ status: 'idle' })
		expect(answered).not.toHaveBeenCalled()
		revoked()
		expect(await install).toEqual({ ok: false, error: updateWithdrawn })
		expect(controller.state).toEqual({ status: 'idle' })
		expect(updater.downloads).toBe(0)
		expect(log).toEqual([])
	})
})

describe('ordering', () => {
	it('finishes our shutdown before the installer starts', async () => {
		const { updater, controller, log, states } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		expect(await controller.install()).toEqual({ ok: true })
		expect(log).toEqual(['shutdown:start', 'shutdown:end', 'quitAndInstall:false:true'])
		expect(states.slice(-2)).toEqual([
			{ status: 'installing', version: '2.0.0', phase: 'preparing' },
			{ status: 'installing', version: '2.0.0', phase: 'installing' },
		])
	})

	it('does not install when the shutdown fails, and offers the update again', async () => {
		const { updater, controller, log, failShutdown } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		failShutdown(new Error('could not confirm that all runtime processes stopped'))
		expect(await controller.install()).toEqual({
			ok: false,
			error: 'Namzu couldn’t stop, so the update wasn’t installed.',
		})
		expect(log).toEqual(['shutdown:start'])
		expect(controller.state).toMatchObject({
			status: 'ready',
			staged: false,
			version: '2.0.0',
		})
		expect(JSON.stringify(controller.state)).not.toContain('runtime processes')
		controller.cancel()
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
	})

	it('starts the app again when the installer refuses after the runtime stopped', async () => {
		const { updater, controller, log } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.install()
		updater.emit('error', new Error('No update filepath provided'))
		expect(log.at(-1)).toBe('relaunch')
	})

	it('installs once however many times Restart is pressed', async () => {
		const { updater, controller, log } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		const first = controller.install()
		const second = controller.install()
		await Promise.all([first, second])
		expect(log.filter((entry) => entry.startsWith('quitAndInstall'))).toHaveLength(1)
	})
})

describe('staging the downloaded update', () => {
	const downloaded = { version: '2.0.0', downloadedFile: 'C:\\cache\\Namzu-Setup-2.0.0.exe' }

	it('stages once when the download finishes and marks the update staged on success', async () => {
		const stage = vi.fn(async (_file: string): Promise<StageOutcome> => ({ ok: true, code: 0 }))
		const { updater, controller, states, records } = build({ stage })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		// The line the update smoke waits for before it checks that the app is still running.
		expect(records).toContain('update_staged')
		expect(stage).toHaveBeenCalledTimes(1)
		expect(stage).toHaveBeenCalledWith(downloaded.downloadedFile)
		// Never announced as ready before it is unpacked.
		expect(states).not.toContainEqual({ status: 'ready', version: '2.0.0', staged: false })
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: true })
	})

	it('never broadcasts ready before the copy is staged, and then Restart hands over with no delay', async () => {
		let finish: (o: StageOutcome) => void = () => undefined
		const stage = vi.fn(
			(_file: string) =>
				new Promise<StageOutcome>((resolve) => {
					finish = resolve
				}),
		)
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const quit = vi.fn()
		const { updater, controller, states } = build({ stage, swap, quit })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(states.some((state) => state.status === 'ready')).toBe(false)
		expect(controller.state.status).toBe('downloading')
		await expect(controller.install()).resolves.toEqual({
			ok: false,
			error: 'No update is ready to install.',
		})
		finish({ ok: true, code: 0 })
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: true })
		// No timer advance: nothing in Restart waits on a fixed delay.
		await controller.install()
		expect(swap).toHaveBeenCalledTimes(1)
		expect(quit).toHaveBeenCalledTimes(1)
	})

	it('announces ready, unstaged, when unpacking fails', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: false, reason: 'exit', code: 2 }))
		const { updater, controller, states } = build({ stage })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(states.filter((state) => state.status === 'ready')).toEqual([
			{ status: 'ready', version: '2.0.0', staged: false },
		])
	})

	it('holds the update files from the download until the process ends, for the leftover sweep', async () => {
		let finish: (o: StageOutcome) => void = () => undefined
		const stage = vi.fn(
			(_file: string) =>
				new Promise<StageOutcome>((resolve) => {
					finish = resolve
				}),
		)
		const { updater, controller } = build({ stage })
		controller.start()
		expect(controller.holdsUpdateFiles()).toBe(false)
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		// Unpacking: the sweep would take "<folder>.staging" for a cut-short one.
		expect(controller.holdsUpdateFiles()).toBe(true)
		finish({ ok: true, code: 0 })
		await vi.advanceTimersByTimeAsync(0)
		// Staged and waiting: a copy of the running version (the smoke's) must not be swept either.
		expect(controller.holdsUpdateFiles()).toBe(true)
	})

	it('keeps the update ready and unstaged when staging fails, and says so in the log only', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: false, reason: 'exit', code: 2 }))
		const { updater, controller, records } = build({ stage })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
		expect(records).toContain('update_failed')
		expect(updater.autoInstallOnAppQuit).toBe(false)
	})

	it('does not start a second staging while one runs', async () => {
		let finish!: (outcome: StageOutcome) => void
		const stage = vi.fn(
			() =>
				new Promise<StageOutcome>((resolve) => {
					finish = resolve
				}),
		)
		const { updater, controller } = build({ stage })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(stage).toHaveBeenCalledTimes(1)
		finish({ ok: true })
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state).toMatchObject({ staged: true })
	})

	it('never runs an installer from a release without the stage mode, and leaves it to install on quit', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: true }))
		const { updater, controller, records } = build({ stage, currentVersion: '0.8.32' })
		controller.start()
		// The live feed still offers the release that has no --stage: it would end the running app.
		updater.emit('update-downloaded', {
			version: '0.8.37',
			downloadedFile: 'C:\\cache\\Namzu-Setup-0.8.37.exe',
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(stage).not.toHaveBeenCalled()
		expect(controller.state).toEqual({ status: 'ready', version: '0.8.37', staged: false })
		expect(records).toEqual(['update_staged'])
		expect(records).not.toContain('update_failed')
	})

	it('does not stage a version that is not newer than the running app', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: true }))
		const { updater, controller } = build({ stage, currentVersion: '3.0.0' })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(stage).not.toHaveBeenCalled()
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
	})

	it('stages a newer release that has the stage mode', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: true }))
		const { updater, controller } = build({ stage, currentVersion: '0.8.32' })
		controller.start()
		updater.emit('update-downloaded', {
			version: firstStageVersion,
			downloadedFile: 'C:\\cache\\next.exe',
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(stage).toHaveBeenCalledTimes(1)
		expect(controller.state).toMatchObject({ staged: true })
	})

	it('does nothing about staging where the installer has no stage mode', async () => {
		const { updater, controller } = build()
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state).toEqual({ status: 'ready', version: '2.0.0', staged: false })
	})

	it('arms install on quit only while a staged update is ready', async () => {
		let finish: (outcome: StageOutcome) => void = () => undefined
		const stage = vi.fn(
			() =>
				new Promise<StageOutcome>((resolve) => {
					finish = resolve
				}),
		)
		const { updater, controller } = build({ stage })
		controller.start()
		expect(updater.autoInstallOnAppQuit).toBe(false)
		updater.emit('update-downloaded', downloaded)
		// On for the instant the library adds its quit handler (it adds it only when the flag is on
		// right after the event), and off again while the copy is not staged.
		expect(updater.autoInstallOnAppQuit).toBe(true)
		await vi.advanceTimersByTimeAsync(0)
		expect(updater.autoInstallOnAppQuit).toBe(false)
		finish({ ok: true })
		await vi.advanceTimersByTimeAsync(0)
		expect(updater.autoInstallOnAppQuit).toBe(true)
		await controller.install()
		expect(updater.autoInstallOnAppQuit).toBe(false)
	})

	it('never arms install on quit once Windows is ending the session', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: true }))
		const { updater, controller } = build({ stage })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(updater.autoInstallOnAppQuit).toBe(true)
		controller.sessionEnd()
		expect(updater.autoInstallOnAppQuit).toBe(false)
	})

	it('runs the hand-over preparation once on a quit that will install, and not for an unstaged update', async () => {
		const beforeHandover = vi.fn(async () => undefined)
		const staged = build({ stage: async () => ({ ok: true }), beforeHandover })
		staged.controller.start()
		staged.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await staged.controller.beforeQuit()
		await staged.controller.beforeQuit()
		expect(beforeHandover).toHaveBeenCalledTimes(1)
		expect(beforeHandover).toHaveBeenCalledWith('2.0.0')

		const plain = vi.fn(async () => undefined)
		const unstaged = build({
			stage: async () => ({ ok: false, reason: 'exit' }),
			beforeHandover: plain,
		})
		unstaged.controller.start()
		unstaged.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await unstaged.controller.beforeQuit()
		expect(plain).not.toHaveBeenCalled()
	})

	it('restarts through the visible installer, not the silent one', async () => {
		const { updater, controller, log } = build({ stage: async () => ({ ok: true }) })
		controller.start()
		updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await controller.install()
		expect(log).toContain('quitAndInstall:false:true')
		expect(log).not.toContain('quitAndInstall:true:true')
	})
})

describe('the hand-over guard', () => {
	it('starts the app again when it is still running ten seconds after the hand-over', async () => {
		const { updater, controller, log, records } = build()
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.install()
		await vi.advanceTimersByTimeAsync(handoverGuardMs - 1)
		expect(log).not.toContain('relaunch')
		await vi.advanceTimersByTimeAsync(2)
		expect(log).toContain('relaunch')
		expect(records).toContain('update_failed')
	})

	it('does nothing once the installer could not start and the app already started again', async () => {
		const { updater, controller, log } = build()
		updater.quitAndInstall = () => {
			throw new Error('refused')
		}
		controller.start()
		updater.emit('update-downloaded', { version: '2.0.0' })
		await controller.install()
		expect(log.filter((entry) => entry === 'relaunch')).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(handoverGuardMs * 2)
		expect(log.filter((entry) => entry === 'relaunch')).toHaveLength(1)
	})
})

describe('handing the swap to namzu-updater', () => {
	const downloaded = { version: '2.0.0', downloadedFile: 'C:\\cache\\Namzu-Setup-2.0.0.exe' }

	async function staged(overrides: Parameters<typeof build>[0] = {}) {
		const made = build({ stage: async () => ({ ok: true }), ...overrides })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		return made
	}

	it('on Restart starts the helper, quits the app itself and never calls the installer', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const quit = vi.fn()
		const { controller, log, updater } = await staged({ swap, quit })
		await expect(controller.install()).resolves.toEqual({ ok: true })
		expect(swap).toHaveBeenCalledWith('2.0.0')
		expect(quit).toHaveBeenCalledTimes(1)
		expect(log.some((line) => line.startsWith('quitAndInstall'))).toBe(false)
		expect(updater.autoInstallOnAppQuit).toBe(false)
	})

	it('does not arm the hand-over guard: the helper supervises the exit', async () => {
		const { controller, log } = await staged({ swap: async () => 'started', quit: () => undefined })
		await controller.install()
		await vi.advanceTimersByTimeAsync(handoverGuardMs + 1)
		expect(log).not.toContain('relaunch')
	})

	it.each(['missing', 'failed'] as const)(
		'falls back to the installer when the helper answers %s',
		async (answer) => {
			const quit = vi.fn()
			const { controller, log } = await staged({ swap: async () => answer, quit })
			await controller.install()
			expect(log).toContain('quitAndInstall:false:true')
			expect(quit).not.toHaveBeenCalled()
		},
	)

	it('does not start the installer or quit when an earlier helper still runs', async () => {
		const quit = vi.fn()
		const { controller, log, updater } = await staged({ swap: async () => 'busy', quit })
		await expect(controller.install()).resolves.toMatchObject({ ok: false })
		expect(log.some((line) => line.startsWith('quitAndInstall'))).toBe(false)
		expect(quit).not.toHaveBeenCalled()
		// The library's own install on quit stays off beside the helper that is already working.
		expect(updater.autoInstallOnAppQuit).toBe(false)
		expect(controller.state).toMatchObject({ status: 'ready' })
	})

	it('falls back to the installer when asking the helper throws', async () => {
		const { controller, log, records } = await staged({
			swap: async () => {
				throw new Error('spawn failed')
			},
			quit: () => undefined,
		})
		await controller.install()
		expect(log).toContain('quitAndInstall:false:true')
		expect(records).toContain('update_failed')
	})

	it('does not ask the helper for a copy that was never staged', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const made = build({ swap, quit: () => undefined })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await made.controller.install()
		expect(swap).not.toHaveBeenCalled()
		expect(made.log).toContain('quitAndInstall:false:true')
	})

	it('on a quit that installs, starts the helper once and switches the library off', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const { controller, updater } = await staged({ swap })
		expect(updater.autoInstallOnAppQuit).toBe(true)
		await controller.beforeQuit()
		await controller.beforeQuit()
		expect(swap).toHaveBeenCalledTimes(1)
		expect(updater.autoInstallOnAppQuit).toBe(false)
		controller.autoDownloadChanged()
		expect(updater.autoInstallOnAppQuit).toBe(false)
	})

	it('on a quit where the helper is missing, leaves the library to install on quit', async () => {
		const { controller, updater } = await staged({ swap: async () => 'missing' })
		await controller.beforeQuit()
		expect(updater.autoInstallOnAppQuit).toBe(true)
	})

	it("shows the helper's own line after a failed update when it left one", () => {
		const { controller } = build({
			failedAttempt: {
				to: '2.0.0',
				message: 'The update failed. Your previous version was restored.',
			},
		})
		expect(controller.state).toEqual({
			status: 'ready',
			version: '2.0.0',
			error: 'The update failed. Your previous version was restored.',
		})
	})
})

describe('which installers may stage', () => {
	it('answers by the first release that understands --stage and by direction', () => {
		expect(installerCanStage('0.8.37', '0.8.32')).toBe(false)
		expect(installerCanStage('0.8.38', '0.8.32')).toBe(false)
		expect(installerCanStage(firstStageVersion, '0.8.32')).toBe(true)
		expect(installerCanStage('0.8.132', '0.8.32')).toBe(true)
		expect(installerCanStage('1.0.0-beta.1', '0.8.32')).toBe(true)
		// Equal and lower are not updates.
		expect(installerCanStage('0.9.0', '0.9.0')).toBe(false)
		expect(installerCanStage('0.9.0', '0.9.1')).toBe(false)
		// Unreadable or unknown never stages.
		expect(installerCanStage('new', '0.8.32')).toBe(false)
		expect(installerCanStage('0.9.0', undefined)).toBe(false)
		expect(installerCanStage('0.9.0', 'unknown')).toBe(false)
	})

	it('compares versions numerically, not as text', () => {
		expect(compareVersions('0.8.100', '0.8.9')).toBeGreaterThan(0)
		expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
		expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
		expect(compareVersions('x', '1.0.0')).toBeUndefined()
	})
})

describe('the words logged for a failed update step', () => {
	it('keeps the step and the fixed codes, never the message', () => {
		const error = Object.assign(new Error('could not reach C:\\Users\\someone\\x'), {
			code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
			statusCode: 404,
		})
		expect(updateFailureDetail('checking', error)).toBe(
			'step checking, code ERR_UPDATER_CHANNEL_FILE_NOT_FOUND, http 404',
		)
		expect(updateFailureDetail('downloading', new Error('net::ERR_CONNECTION_REFUSED at x'))).toBe(
			'step downloading, net ERR_CONNECTION_REFUSED',
		)
		expect(updateFailureDetail('C:\\secret', 'text')).toBe('')
		expect(updateFailureDetail('checking', Object.assign(new Error('x'), { code: 'lower' }))).toBe(
			'step checking',
		)
	})
})

describe('the versioned layout', () => {
	const downloaded = { version: '2.0.0', downloadedFile: undefined }

	async function ready(overrides: Parameters<typeof build>[0] = {}) {
		const made = build({ layout: true, stage: async () => ({ ok: true }), ...overrides })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		return made
	}

	it('stages a version that was unpacked in an earlier run (no downloaded file)', async () => {
		const { controller } = await ready()
		expect(controller.state).toMatchObject({ status: 'ready', version: '2.0.0', staged: true })
	})

	it('hands Restart to the launcher and quits', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const quit = vi.fn()
		const { controller, log } = await ready({ swap, quit })
		await expect(controller.install()).resolves.toEqual({ ok: true })
		expect(quit).toHaveBeenCalledTimes(1)
		expect(log.some((line) => line.startsWith('quitAndInstall'))).toBe(false)
	})

	it.each(['missing', 'failed'] as const)(
		'never runs an installer when the launcher answers %s: the app starts again and says so',
		async (answer) => {
			const { controller, log, states } = await ready({
				swap: async () => answer,
				quit: () => undefined,
			})
			await expect(controller.install()).resolves.toEqual({ ok: false, error: layoutApplyFailed })
			expect(log).toContain('relaunch')
			expect(log.some((line) => line.startsWith('quitAndInstall'))).toBe(false)
			expect(states.at(-1)).toMatchObject({ status: 'ready', error: layoutApplyFailed })
		},
	)

	it('asks the launcher to switch only after what the app owns of the install has ended', async () => {
		const order: string[] = []
		const swap = vi.fn(async (): Promise<HandoverResult> => {
			order.push('swap')
			return 'started'
		})
		const { controller } = await ready({
			swap,
			quit: () => undefined,
			quiesce: async () => {
				order.push('quiesce')
				return { holders: [] }
			},
		})
		await expect(controller.install()).resolves.toEqual({ ok: true })
		expect(order).toEqual(['quiesce', 'swap'])
	})

	it('does not switch while a holder is left: it names the holder, keeps the install and starts again', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const onBlocked = vi.fn(async () => undefined)
		const { controller, log, states } = await ready({
			swap,
			quit: () => undefined,
			quiesce: async () => ({ holders: [{ pid: 7264, role: 'service' }] }),
			onBlocked,
		})
		const answer = await controller.install()
		expect(answer.ok).toBe(false)
		expect(swap).not.toHaveBeenCalled()
		expect(onBlocked).toHaveBeenCalledWith('2.0.0', [{ pid: 7264, role: 'service' }])
		expect(log).toContain('relaunch')
		const last = states.at(-1)
		expect(last).toMatchObject({ status: 'ready', version: '2.0.0' })
		expect((last as { error?: string }).error).toContain('background service')
		expect((last as { error?: string }).error).not.toContain('windows')
		// The offer stays, so Try again can run the step again.
		expect(controller.state).toMatchObject({ status: 'ready', staged: true })
	})

	it('offers to close another copy, and a press of that button asks the step to close it', async () => {
		const asked: unknown[] = []
		const copy = { pid: 35008, role: 'copy' as const, started: 1_800_000_000_000, image: 'a' }
		let left = true
		const { controller, states } = await ready({
			swap: async (): Promise<HandoverResult> => 'started',
			quit: () => undefined,
			quiesce: async (request) => {
				asked.push(request)
				if (request.closeCopies) left = false
				return { holders: left ? [copy] : [] }
			},
		})
		const first = await controller.install()
		expect(first.ok).toBe(false)
		const last = states.at(-1) as { error?: string; closable?: boolean }
		expect(last.error).toContain('Another copy of Namzu is open.')
		expect(last.error).toContain('Close and update')
		expect(last.error).not.toContain('35008')
		expect(last.closable).toBe(true)
		await expect(controller.install({ closeCopies: true })).resolves.toEqual({ ok: true })
		// The press is about the copies the person was shown, with what tells each from a later one.
		expect(asked).toEqual([{ closeCopies: false }, { closeCopies: true, covered: [copy] }])
	})

	it('keeps the ask to close the other copy when Restart now ends the work in the way', async () => {
		let blocked: UpdateBlocker[] = ['turn-running']
		const asked: boolean[] = []
		const { controller } = await ready({
			blockers: () => blocked,
			swap: async (): Promise<HandoverResult> => 'started',
			quit: () => undefined,
			quiesce: async (request) => {
				asked.push(request.closeCopies)
				return { holders: [] }
			},
		})
		await controller.install({ closeCopies: true })
		expect(asked).toEqual([])
		await expect(controller.install({ stopWork: ['turn-running'] })).resolves.toEqual({ ok: true })
		expect(asked).toEqual([true])
		blocked = []
	})

	it('does not offer the button for a copy it was refused', async () => {
		const { controller, states } = await ready({
			swap: async (): Promise<HandoverResult> => 'started',
			quit: () => undefined,
			quiesce: async () => ({ holders: [{ pid: 35008, role: 'copy', refused: true }] }),
		})
		await controller.install({ closeCopies: true })
		const last = states.at(-1) as { error?: string; closable?: boolean }
		expect(last.closable).toBeUndefined()
		expect(last.error).toContain('Close it yourself')
	})

	it('ends the hand-over note when a holder keeps the switch from happening, so the service may start again', async () => {
		const endHandover = vi.fn()
		const { controller } = await ready({
			swap: async (): Promise<HandoverResult> => 'started',
			quit: () => undefined,
			quiesce: async () => ({ holders: [{ pid: 400, role: 'copy' }] }),
			endHandover,
		})
		await controller.install()
		expect(endHandover).toHaveBeenCalledTimes(1)
	})

	it('ends the hand-over note when the launcher could not be started', async () => {
		const endHandover = vi.fn()
		const { controller } = await ready({
			swap: async (): Promise<HandoverResult> => 'failed',
			quit: () => undefined,
			quiesce: async () => ({ holders: [] }),
			endHandover,
		})
		await controller.install()
		expect(endHandover).toHaveBeenCalledTimes(1)
	})

	it('leaves the note to the launcher once the hand-over started', async () => {
		const endHandover = vi.fn()
		const { controller } = await ready({
			swap: async (): Promise<HandoverResult> => 'started',
			quit: () => undefined,
			quiesce: async () => ({ holders: [] }),
			endHandover,
		})
		await controller.install()
		expect(endHandover).not.toHaveBeenCalled()
	})

	it('goes on to the launcher when the step itself could not look', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const { controller } = await ready({
			swap,
			quit: () => undefined,
			quiesce: async () => {
				throw new Error('no process list')
			},
		})
		await expect(controller.install()).resolves.toEqual({ ok: true })
		expect(swap).toHaveBeenCalledTimes(1)
	})

	it('does not start anything at quit: the launcher applies the version on the next start', async () => {
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const { controller } = await ready({ swap })
		await controller.beforeQuit()
		expect(swap).not.toHaveBeenCalled()
	})

	it('says "restarting" as soon as Restart is under way, and only once', async () => {
		let finish!: () => void
		const swap = async (): Promise<HandoverResult> => {
			await new Promise<void>((resolve) => {
				finish = resolve
			})
			return 'started'
		}
		const { controller, states } = await ready({ swap, quit: () => undefined })
		const done = controller.install()
		await vi.advanceTimersByTimeAsync(0)
		expect(controller.state).toEqual({
			status: 'installing',
			version: '2.0.0',
			phase: 'restarting',
		})
		finish()
		await done
		expect(states.filter((state) => state.status === 'installing')).toHaveLength(1)
	})

	it('drops the restarting line when the launcher cannot be started', async () => {
		const { controller } = await ready({ swap: async () => 'failed', quit: () => undefined })
		await controller.install()
		await vi.advanceTimersByTimeAsync(restartNoticeMs * 3)
		expect(controller.state).toMatchObject({ status: 'ready', error: layoutApplyFailed })
	})

	it('offers no Restart while the unpacking runs, and switches once it is whole', async () => {
		let finishStage!: () => void
		const stage = () =>
			new Promise<StageOutcome>((resolve) => {
				finishStage = () => resolve({ ok: true, code: 0 })
			})
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const made = build({ layout: true, stage, swap, quit: () => undefined })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await expect(made.controller.install()).resolves.toMatchObject({ ok: false })
		await vi.advanceTimersByTimeAsync(10)
		expect(swap).not.toHaveBeenCalled()
		finishStage()
		await vi.advanceTimersByTimeAsync(0)
		await made.controller.install()
		expect(swap).toHaveBeenCalledTimes(1)
	})
})

describe('Restart when the unpacking did not finish', () => {
	const downloaded = { version: '2.0.0', downloadedFile: undefined }

	it('unpacks again on Try again instead of refusing the same way for ever', async () => {
		let attempt = 0
		const stage = async (): Promise<StageOutcome> => {
			attempt += 1
			return attempt === 1 ? { ok: false, reason: 'exit', code: 1 } : { ok: true, code: 0 }
		}
		const swap = vi.fn(async (): Promise<HandoverResult> => 'started')
		const made = build({ layout: true, stage, swap, quit: () => undefined })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		expect(made.controller.state).toMatchObject({ status: 'ready', staged: false })
		await expect(made.controller.install()).resolves.toEqual({ ok: true })
		expect(attempt).toBe(2)
		expect(swap).toHaveBeenCalledTimes(1)
	})

	it('says so once when it still cannot unpack, and tries again each time', async () => {
		const stage = vi.fn(async (): Promise<StageOutcome> => ({ ok: false, reason: 'exit', code: 1 }))
		const swap = vi.fn(async (): Promise<HandoverResult> => 'missing')
		const made = build({ layout: true, stage, swap, quit: () => undefined })
		made.controller.start()
		made.updater.emit('update-downloaded', downloaded)
		await vi.advanceTimersByTimeAsync(0)
		await expect(made.controller.install()).resolves.toEqual({ ok: false, error: prepareFailed })
		expect(made.controller.state).toMatchObject({ status: 'ready', error: prepareFailed })
		await made.controller.install()
		expect(stage).toHaveBeenCalledTimes(3)
		// Without an unpacked copy nothing is stopped and the launcher is not asked.
		expect(swap).not.toHaveBeenCalled()
		expect(made.log).toEqual([])
	})
})

describe('the class of an update failure', () => {
	const coded = (code: string, extra: Record<string, unknown> = {}) =>
		Object.assign(new Error('x'), { code, ...extra })

	it.each([
		[coded('ERR_UPDATER_NETWORK'), 'network', undefined],
		[new Error('net::ERR_NAME_NOT_RESOLVED'), 'network', undefined],
		[Object.assign(new Error('t'), { name: 'TimeoutError' }), 'network', undefined],
		[coded('ERR_UPDATER_HTTP', { statusCode: 503 }), 'http', 503],
		[coded('ERR_UPDATER_FEED'), 'parse', undefined],
		[coded('ERR_UPDATER_HASH_MISMATCH'), 'verify', undefined],
		[coded('ERR_CHECKSUM_MISMATCH'), 'verify', undefined],
		[coded('ERR_UPDATER_SIZE_MISMATCH'), 'verify', undefined],
		[coded('ERR_UPDATER_NO_FEED'), 'no-feed', undefined],
		[coded('ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', { statusCode: 404 }), 'no-feed', 404],
		[
			new Error(
				'Cannot update while running on a read-only volume: The application is on a read-only volume.',
			),
			'access',
			undefined,
		],
		[new Error('something else'), 'other', undefined],
		[undefined, 'other', undefined],
	])('names %#', (error, kind, status) => {
		const found = updateFailureClass(error)
		expect(found.kind).toBe(kind)
		expect(found.status).toBe(status)
	})

	it('never carries a message, a path or an address', () => {
		const found = updateFailureClass(new Error('https://example.test/secret C:\\Users\\x'))
		expect(JSON.stringify(found)).toBe('{"kind":"other"}')
	})
})
