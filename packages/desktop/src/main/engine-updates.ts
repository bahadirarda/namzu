import { posix, win32 } from 'node:path'
import {
	ENGINE_UPDATE_IDS,
	ENGINE_UPDATE_NAMES,
	ENGINE_UPDATE_PACKAGES,
	type EngineCheckFailure,
	type EngineInstallMethod,
	type EngineUpdateAnnouncement,
	type EngineUpdateId,
	type EngineUpdateItem,
	type EngineUpdateNotice,
	type EngineUpdateResult,
	type EngineUpdateStatus,
	type EngineUpdatesState,
	KERNEL_ENGINE_PACKAGE,
	type KernelNewer,
	REGISTRY_STALE_MS,
	type RegistryAnswer,
	compareVersions,
} from '../shared/engine-update-protocol.js'
import { checkIntervalMs, firstCheckDelayMs } from './updater.js'

/* ------------------------------------------------------------------ where a program is */

export interface InstallContext {
	platform: NodeJS.Platform
	home: string
	/** `%APPDATA%` on Windows. */
	appData?: string
	/** Where npm keeps global programs, when the environment names it. */
	npmPrefix?: string
}

const NPM_DIRECTORIES: Record<EngineUpdateId, string> = {
	'codex-cli': '/node_modules/@openai/codex',
	'claude-code': '/node_modules/@anthropic-ai/claude-code',
	'namzu-cli': '/node_modules/@namzu/cli',
}

function slashes(path: string, windows: boolean): string {
	const flat = path.replaceAll('\\', '/')
	return windows ? flat.toLowerCase() : flat
}

/**
 * How a program got onto the machine, read only from where it is. Anything else (Homebrew, winget,
 * scoop, a download) is `unknown`: Namzu never guesses a package manager.
 */
export function classifyInstall(
	id: EngineUpdateId,
	found: { path: string; realPath?: string; shimText?: string },
	context: InstallContext,
): EngineInstallMethod {
	const windows = context.platform === 'win32'
	const places = [found.path, found.realPath]
		.filter((place): place is string => typeof place === 'string' && place.length > 0)
		.map((place) => slashes(place, windows))
	const marker = NPM_DIRECTORIES[id]
	if (places.some((place) => place.includes(marker))) return 'npm-global'
	// An npm shim on Windows is a small script that names the package it starts, wherever the prefix is.
	if (found.shimText && slashes(found.shimText, windows).includes(marker)) return 'npm-global'
	const under = (directory: string | undefined, place: string): boolean => {
		if (!directory) return false
		const base = slashes(directory, windows).replace(/\/+$/u, '')
		return place.startsWith(`${base}/`)
	}
	if (
		windows &&
		places.some((place) => under(context.appData && win32.join(context.appData, 'npm'), place))
	)
		return 'npm-global'
	if (
		!windows &&
		context.npmPrefix &&
		places.some((place) => under(`${context.npmPrefix}/bin`, place))
	)
		return 'npm-global'
	const home = context.home
	if (
		id === 'claude-code' &&
		places.some((place) => under((windows ? win32 : posix).join(home, '.local', 'bin'), place))
	)
		return 'native'
	if (id === 'codex-cli' && places.some((place) => place.includes('/.codex/packages/')))
		return 'standalone'
	return 'unknown'
}

const METHOD_NOTES: Record<EngineInstallMethod, string> = {
	'npm-global': 'Installed from the npm package list',
	native: 'Installed by its own installer',
	standalone: 'Installed separately on this computer',
	bundled:
		'Bundled with Namzu Desktop, so it updates with the app. A copy you install yourself is listed here instead.',
	unknown:
		'Namzu can’t tell how this was installed, so it won’t run the update. Update it the way you installed it.',
}

const restartingReason = 'Namzu is restarting. Try again once it has opened.'
const SELF_UPDATING_NOTE =
	'Comes with Namzu Desktop and keeps itself up to date in the background. A copy you install yourself is listed here instead.'

/** Characters Command Prompt reads as syntax inside a `/c` line. */
const CMD_SYNTAX = /[&|<>^%"!`\r\n\0]/u

export interface EngineLaunchSpec {
	command: string
	args: string[]
	title: string
	/** The environment of this one run, when it differs from the app's (set by the install). */
	env?: NodeJS.ProcessEnv
}

/** The program and arguments of an update, shaped for the platform. Undefined when it cannot run safely. */
export function updateLaunch(input: {
	id: EngineUpdateId
	method: EngineInstallMethod
	program?: { path: string; shim: boolean }
	npm?: { path: string; shim: boolean }
	platform: NodeJS.Platform
	commandPrompt?: string
	/** The registry the check used: what was offered is what is installed. */
	registry?: string
}): EngineLaunchSpec | undefined {
	const title = `Updating ${ENGINE_UPDATE_NAMES[input.id]}`
	let target: { path: string; shim: boolean } | undefined
	let args: string[]
	if (input.method === 'npm-global') {
		target = input.npm
		args = [
			'install',
			'-g',
			...(input.registry ? [`--registry=${input.registry}`] : []),
			`${ENGINE_UPDATE_PACKAGES[input.id]}@latest`,
		]
	} else if (input.method === 'native' || input.method === 'standalone') {
		target = input.program
		args = ['update']
	} else return undefined
	if (!target) return undefined
	if (input.platform === 'win32' && target.shim) {
		const parts = [target.path, ...args]
		if (parts.some((part) => CMD_SYNTAX.test(part))) return undefined
		return {
			command: input.commandPrompt ?? 'cmd.exe',
			args: ['/d', '/c', 'call', ...parts],
			title,
		}
	}
	return { command: target.path, args, title }
}

/**
 * The program and arguments that install a missing program through npm, shaped for the platform.
 * npm is the one method both programs list that needs no shell and no download piped into one.
 */
export function installLaunch(input: {
	id: Exclude<EngineUpdateId, 'namzu-cli'>
	npm?: { path: string; shim: boolean }
	platform: NodeJS.Platform
	commandPrompt?: string
	registry?: string
}): EngineLaunchSpec | undefined {
	const launch = updateLaunch({ ...input, method: 'npm-global' })
	return launch ? { ...launch, title: `Installing ${ENGINE_UPDATE_NAMES[input.id]}` } : undefined
}

/* ------------------------------------------------------------------ the cache on disk */

/** What the registry is asked about: the three programs, and the engine the bundled command line carries. */
export type CheckedId = EngineUpdateId | 'namzu-engine'

export const CHECKED_IDS: readonly CheckedId[] = [...ENGINE_UPDATE_IDS, 'namzu-engine']

const CHECKED_PACKAGES: Record<CheckedId, string> = {
	...ENGINE_UPDATE_PACKAGES,
	'namzu-engine': KERNEL_ENGINE_PACKAGE,
}

export interface EngineUpdateCache {
	/** The registry's latest per program and when it said so. */
	latest: Partial<Record<CheckedId, { version: string; checkedAt: number }>>
	/** The version the person was last told about, so one version is announced once. */
	announced: Partial<Record<EngineUpdateId, string>>
}

export const emptyCache = (): EngineUpdateCache => ({ latest: {}, announced: {} })

export interface Inspection {
	path?: string
	realPath?: string
	installed?: string
	method: EngineInstallMethod
	missing?: boolean
	bundled?: boolean
}

/** Why the last update stopped, from the end of the terminal's output. */
export function failureText(
	id: EngineUpdateId,
	platform: NodeJS.Platform,
	tail: string | undefined,
	terminal = true,
): string {
	const name = ENGINE_UPDATE_NAMES[id]
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escape sequences is the point.
	const plain = (tail ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, '')
	if (
		platform === 'win32' &&
		/EBUSY|EPERM|resource busy|being used by another process/iu.test(plain)
	)
		return `${name} could not be replaced because it is still open. Close other ${name} windows, and any ${name} conversation or terminal tab in Namzu, then try again.`
	if (/EACCES|permission denied|administrator/iu.test(plain))
		return `${name} could not be updated: npm cannot write to its folder. Give your account permission to write to that folder, then try again.`
	return terminal
		? `${name} update failed. The terminal tab shows why.`
		: `${name} update failed. Try again, or update it the way you installed it.`
}

/** Why an install stopped, in words for the person, from the end of the installer's output. */
export function installFailureText(
	id: EngineUpdateId,
	platform: NodeJS.Platform,
	tail: string | undefined,
): string {
	const name = ENGINE_UPDATE_NAMES[id]
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escape sequences is the point.
	const plain = (tail ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, '')
	if (
		platform === 'win32' &&
		/EBUSY|EPERM|resource busy|being used by another process/iu.test(plain)
	)
		return `${name} could not be installed because a file is in use. Close other windows that use it, then try again.`
	if (/EACCES|permission denied|administrator/iu.test(plain))
		return `${name} could not be installed: your account cannot write to the folder it installs into. Give your account permission to write to that folder, then try again.`
	if (
		/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|network|getaddrinfo/iu.test(
			plain,
		)
	)
		return `${name} could not be installed: the download did not go through. Check your internet connection, then try again.`
	return `${name} could not be installed. Try again in a moment.`
}

/* ------------------------------------------------------------------ the controller */

export interface EngineUpdatesDeps {
	platform: NodeJS.Platform
	install: InstallContext
	/** Where a program is over PATH and the places a person's tools land. */
	find(name: 'codex' | 'claude' | 'namzu' | 'npm'): { path: string; shim: boolean } | undefined
	realPath(path: string): string | undefined
	/** The first bytes of a program's file when it is a small script (an npm shim), to read what it starts. */
	shimText?(path: string): string | undefined
	/** `--version` of a program, run directly with a short timeout; undefined when it cannot be read. */
	version(program: { path: string; shim: boolean }): Promise<string | undefined>
	/** The registry's `latest` for a package, or why there is none (network, an error status, a bad answer). */
	latest(pkg: string): Promise<RegistryAnswer>
	/** The bundled command line's version, when the app carries one. */
	bundledVersion(): string | undefined
	/** The engine the bundled command line carries, when it can be read. */
	bundledEngineVersion?(): string | undefined
	/** The newest version of that part already on this computer, when one was fetched. */
	downloadedVersion?(id: 'namzu-cli' | 'namzu-engine'): string | undefined
	/** The app keeps its engine current by itself (a signing key is built in and the setting is on). */
	engineUpdatesItself?(): boolean
	/** True once the app is on its way out: nothing new is started then. */
	closing?(): boolean
	/**
	 * This copy of the app can update itself. A newer kernel is said to arrive with an app update
	 * only then; where updates are off, nothing is said.
	 */
	appCanUpdate?(): boolean
	commandPrompt?: string
	/** The registry the checks use; an npm update installs from the same one. */
	registry?: string
	cache: { read(): EngineUpdateCache; write(cache: EngineUpdateCache): void }
	clock: {
		now(): number
		after(ms: number, run: () => void): () => void
		every(ms: number, run: () => void): () => void
	}
	firstCheckDelayMs?: number
	/** Why an update must wait right now, in words for the person. */
	blocker(id: EngineUpdateId): string | undefined
	/** Ends the idle servers Namzu itself keeps for this engine. */
	stopServers(id: EngineUpdateId): Promise<void>
	/**
	 * Runs the command with no terminal and no project, and says how it ended. Present only where
	 * Namzu can do that; the row shows the progress and the result.
	 */
	runQuietly?(launch: EngineLaunchSpec): Promise<{ exitCode?: number; tail?: string }>
	/**
	 * The environment an install runs in: the folder of the npm that will run it first on PATH, so
	 * the Node that goes with that npm is the one that runs it. Absent: the app's own environment.
	 */
	installEnv?(npm: { path: string; shim: boolean }): Promise<NodeJS.ProcessEnv>
	/** Starts the command in a visible terminal tab and says which one. */
	open(context: EngineUpdateContext, launch: EngineLaunchSpec): Promise<{ tabId: string }>
	/** The engine changed on disk: its stored model lists are no longer true. */
	updated(id: EngineUpdateId): void
	/** The update succeeded and its terminal has nothing left to show: close its tab. */
	finished?(tabId: string): void
	broadcast(state: EngineUpdatesState): void
	notice(windowId: string | undefined, notice: EngineUpdateNotice): void
	record(event: string, details?: Record<string, unknown>): void
}

/** What the caller of an update owns: the window that asked and where the terminal goes. */
export interface EngineUpdateContext {
	windowId?: string
	groupId: string
	projectId?: string
}

interface Operation {
	/** The operation is a first install of a missing program. */
	install?: boolean
	/** Absent when the update runs without a terminal. */
	tabId?: string
	windowId?: string
	from?: string
}

/**
 * Finds out whether the two external engines and a standalone Namzu CLI are behind the registry, and
 * on a click runs the update in a terminal tab the person can watch. It never installs by itself,
 * never updates while that program is working, and treats every error as quiet.
 */
export class EngineUpdates {
	private readonly inspections = new Map<EngineUpdateId, Inspection>()
	private readonly failures = new Map<EngineUpdateId, string>()
	private readonly operations = new Map<EngineUpdateId, Operation>()
	/** Updates between the click and the terminal opening; they already own the one update slot. */
	private readonly starting = new Set<EngineUpdateId>()
	private readonly justUpdated = new Set<EngineUpdateId>()
	private cache: EngineUpdateCache
	private checking = false
	private checkedAt?: number
	private checkFailure?: EngineCheckFailure
	private cancelFirst?: () => void
	private cancelEvery?: () => void
	private started = false
	private running?: Promise<void>

	constructor(private readonly deps: EngineUpdatesDeps) {
		this.cache = deps.cache.read()
		for (const entry of Object.values(this.cache.latest))
			if (entry && (this.checkedAt === undefined || entry.checkedAt > this.checkedAt))
				this.checkedAt = entry.checkedAt
	}

	/** Reads what is installed now, then checks the registry after a short delay and every few hours. */
	start(): void {
		if (this.started) return
		this.started = true
		void this.inspectAll().then(() => this.publish())
		this.cancelFirst = this.deps.clock.after(
			this.deps.firstCheckDelayMs ?? firstCheckDelayMs,
			() => void this.scheduled(),
		)
		this.cancelEvery = this.deps.clock.every(checkIntervalMs, () => void this.check())
	}

	dispose(): void {
		this.cancelFirst?.()
		this.cancelEvery?.()
		this.cancelFirst = undefined
		this.cancelEvery = undefined
	}

	/** The first check after launch asks the registry only when the cache is older than a check interval. */
	private async scheduled(): Promise<void> {
		const now = this.deps.clock.now()
		const fresh = CHECKED_IDS.every((id) => {
			const entry = this.cache.latest[id]
			return entry !== undefined && now - entry.checkedAt < checkIntervalMs
		})
		if (fresh) {
			await this.inspectAll()
			this.publish()
			return
		}
		await this.check()
	}

	state(): EngineUpdatesState {
		return {
			items: ENGINE_UPDATE_IDS.map((id) => this.item(id)),
			kernel: this.kernelNewer(),
			checking: this.checking,
			...(this.checkedAt === undefined ? {} : { checkedAt: this.checkedAt }),
			...(this.checkFailure ? { checkFailure: this.checkFailure } : {}),
		}
	}

	/** A manual or scheduled check of all three. One at a time. */
	check(): Promise<void> {
		if (this.running) return this.running
		const run = this.checkNow().finally(() => {
			this.running = undefined
		})
		this.running = run
		return run
	}

	private async checkNow(): Promise<void> {
		this.checking = true
		this.publish()
		try {
			await this.inspectAll()
			const now = this.deps.clock.now()
			let reached = false
			let failure: EngineCheckFailure | undefined
			const failed = (id: CheckedId, kind: EngineCheckFailure['kind'], status?: number) => {
				this.deps.record('engine_update_check_failed', { id, kind, ...(status ? { status } : {}) })
				// The first program to fail names the failure; a network failure outranks a server one.
				if (!failure || (kind === 'network' && failure.kind !== 'network'))
					failure = { kind, at: now, ...(status ? { status } : {}) }
			}
			await Promise.all(
				CHECKED_IDS.map(async (id) => {
					try {
						const answer = await this.deps.latest(CHECKED_PACKAGES[id])
						if (!answer.ok) return failed(id, answer.kind, answer.status)
						reached = true
						this.cache.latest[id] = { version: answer.version, checkedAt: now }
					} catch {
						// A thrown lookup is the network's: the last answer stays.
						failed(id, 'network')
					}
				}),
			)
			if (reached) {
				this.checkedAt = now
				this.deps.cache.write(this.cache)
			}
			this.checkFailure = failure
			// A program that is current again no longer carries an old failure.
			for (const id of ENGINE_UPDATE_IDS) {
				if (this.operations.has(id)) continue
				const item = this.item(id, true)
				if (item.status === 'current') this.failures.delete(id)
			}
		} finally {
			this.checking = false
			this.publish()
		}
	}

	private async inspectAll(): Promise<void> {
		await Promise.all(ENGINE_UPDATE_IDS.map((id) => this.inspect(id)))
	}

	private async inspect(id: EngineUpdateId): Promise<void> {
		const program = this.deps.find(
			id === 'codex-cli' ? 'codex' : id === 'claude-code' ? 'claude' : 'namzu',
		)
		if (!program) {
			if (id === 'namzu-cli') {
				const bundled = this.deps.bundledVersion()
				this.inspections.set(id, {
					method: 'bundled',
					bundled: true,
					...(bundled ? { installed: bundled } : {}),
				})
			} else this.inspections.set(id, { method: 'unknown', missing: true })
			return
		}
		const realPath = this.deps.realPath(program.path)
		const shimText = program.shim ? this.deps.shimText?.(program.path) : undefined
		let installed: string | undefined
		try {
			installed = await this.deps.version(program)
		} catch (error) {
			this.deps.record('engine_version_failed', { id, error })
		}
		this.inspections.set(id, {
			path: program.path,
			...(realPath ? { realPath } : {}),
			...(installed ? { installed } : {}),
			method: classifyInstall(
				id,
				{
					path: program.path,
					...(realPath ? { realPath } : {}),
					...(shimText ? { shimText } : {}),
				},
				this.deps.install,
			),
		})
	}

	/** The last answer whatever its age, for showing with its date; never for news. */
	private lastKnownFor(id: CheckedId): { version: string; checkedAt: number } | undefined {
		return this.cache.latest[id]
	}

	private latestFor(id: CheckedId): { version: string; checkedAt: number } | undefined {
		const entry = this.cache.latest[id]
		if (!entry) return undefined
		// A week-old answer is not shown as news.
		return this.deps.clock.now() - entry.checkedAt > REGISTRY_STALE_MS ? undefined : entry
	}

	/** The registry's newest, only when it is newer than the bundled one, the answer is fresh and the app can update itself. */
	private newerThan(id: CheckedId, bundled: string | undefined): string | undefined {
		if (!bundled || this.deps.appCanUpdate?.() === false) return undefined
		const latest = this.latestFor(id)
		const fetched =
			id === 'namzu-cli' || id === 'namzu-engine' ? this.deps.downloadedVersion?.(id) : undefined
		const held = fetched && compareVersions(bundled, fetched) < 0 ? fetched : bundled
		return latest && compareVersions(held, latest.version) < 0 ? latest.version : undefined
	}

	private kernelNewer(): KernelNewer {
		const cli = this.newerThan('namzu-cli', this.deps.bundledVersion())
		const engine = this.newerThan('namzu-engine', this.deps.bundledEngineVersion?.())
		return { ...(cli ? { cli } : {}), ...(engine ? { engine } : {}) }
	}

	private item(id: EngineUpdateId, ignoreFailure = false): EngineUpdateItem {
		const inspection = this.inspections.get(id) ?? { method: 'unknown' as const }
		const latest = this.latestFor(id)
		const lastKnown = latest ? undefined : this.lastKnownFor(id)
		const operation = this.operations.get(id)
		const failure = this.failures.get(id)
		const { method } = inspection
		// The bundled row names the engine that runs now: a fetched one replaces the installer's copy.
		const installed =
			inspection.bundled && id === 'namzu-cli'
				? (this.deps.bundledVersion() ?? inspection.installed)
				: inspection.installed
		const selfUpdates = Boolean(inspection.bundled && this.deps.engineUpdatesItself?.())
		const newer = inspection.bundled ? this.newerThan(id, installed) : undefined
		const fetched =
			inspection.bundled && id === 'namzu-cli' ? this.deps.downloadedVersion?.(id) : undefined
		const downloaded =
			fetched && installed && compareVersions(installed, fetched) < 0 ? fetched : undefined
		const runnable =
			method === 'npm-global'
				? this.deps.find('npm') !== undefined &&
					updateLaunch({
						id,
						method,
						npm: this.deps.find('npm'),
						platform: this.deps.platform,
						commandPrompt: this.deps.commandPrompt,
					}) !== undefined
				: method === 'native' || method === 'standalone'
					? inspection.path !== undefined
					: false
		let status: EngineUpdateStatus
		if (operation) status = 'updating'
		else if (failure && !ignoreFailure) status = 'failed'
		else if (inspection.bundled) status = 'current'
		else if (inspection.installed && latest)
			status = compareVersions(inspection.installed, latest.version) < 0 ? 'available' : 'current'
		else status = 'unknown'
		return {
			id,
			name: ENGINE_UPDATE_NAMES[id],
			package: ENGINE_UPDATE_PACKAGES[id],
			...(installed ? { installed } : {}),
			...(latest ? { latest: latest.version, checkedAt: latest.checkedAt } : {}),
			...(lastKnown ? { lastKnown, checkedAt: lastKnown.checkedAt } : {}),
			method,
			status,
			...(inspection.missing ? { missing: true } : {}),
			...(inspection.path ? { path: inspection.path } : {}),
			...(inspection.bundled ? { bundled: true } : {}),
			...(inspection.bundled && newer ? { newerThanBundled: newer } : {}),
			...(downloaded ? { downloaded } : {}),
			runnable,
			...(inspection.missing
				? {}
				: { note: selfUpdates ? SELF_UPDATING_NOTE : METHOD_NOTES[method] }),
			...(selfUpdates ? { selfUpdates: true } : {}),
			...(failure && !operation ? { error: failure } : {}),
			...(operation ? { tabId: operation.tabId } : {}),
			...(operation?.install ? { installing: true } : {}),
			...(this.justUpdated.has(id) && status === 'current' ? { updated: true } : {}),
		}
	}

	private publish(): void {
		this.deps.broadcast(this.state())
	}

	/** What runs changed (a fetched engine started): the rows are told again. */
	refresh(): void {
		this.publish()
	}

	/** Versions the person has not been told about yet. Each is returned once, here, whichever window asks first. */
	claimAnnouncements(): EngineUpdateAnnouncement[] {
		const found: EngineUpdateAnnouncement[] = []
		for (const id of ENGINE_UPDATE_IDS) {
			const item = this.item(id)
			if (item.status !== 'available' || !item.latest) continue
			if (this.cache.announced[id] === item.latest) continue
			this.cache.announced[id] = item.latest
			found.push({ id, name: item.name, version: item.latest })
		}
		if (found.length) this.deps.cache.write(this.cache)
		return found
	}

	/** An update or an install is being started or is running: a restart would cut it off. */
	get busy(): boolean {
		return this.starting.size > 0 || this.operations.size > 0
	}

	/** Runs an update in a visible terminal tab. Only ever called for a click. */
	async update(id: EngineUpdateId, context: EngineUpdateContext): Promise<EngineUpdateResult> {
		if (!ENGINE_UPDATE_IDS.includes(id)) return { ok: false, reason: 'Unknown program to update.' }
		const item = this.item(id)
		const name = ENGINE_UPDATE_NAMES[id]
		if (this.operations.has(id)) return { ok: false, reason: `${name} is already being updated.` }
		if (item.status !== 'available' && item.status !== 'failed')
			return { ok: false, reason: `${name} is up to date.` }
		if (!item.runnable)
			return {
				ok: false,
				reason: `Namzu does not run this update for ${name}. Update it the way you installed it.`,
			}
		// One update at a time: two `npm install -g` runs would race on the same prefix.
		if (this.busy)
			return { ok: false, reason: 'Another program is being updated. Wait for it to finish.' }
		if (this.deps.closing?.()) return { ok: false, reason: restartingReason }
		const blocked = this.deps.blocker(id)
		if (blocked) return { ok: false, reason: blocked }
		this.starting.add(id)
		try {
			return await this.launchUpdate(id, item, name, context)
		} finally {
			this.starting.delete(id)
		}
	}

	/**
	 * Installs a missing program in the background through npm, with no terminal and no project.
	 * Only ever called for a click; the command is fixed here.
	 */
	async install(id: EngineUpdateId, context: { windowId?: string }): Promise<EngineUpdateResult> {
		if (id !== 'codex-cli' && id !== 'claude-code')
			return { ok: false, reason: 'Unknown program to install.' }
		const name = ENGINE_UPDATE_NAMES[id]
		const quiet = this.deps.runQuietly
		if (!quiet) return { ok: false, reason: 'Installing here is not available.' }
		if (this.operations.has(id)) return { ok: false, reason: `${name} is already being installed.` }
		if (this.busy)
			return { ok: false, reason: 'Another program is being installed. Wait for it to finish.' }
		if (this.deps.closing?.()) return { ok: false, reason: restartingReason }
		this.starting.add(id)
		try {
			return await this.launchInstall(id, name, quiet, context)
		} finally {
			this.starting.delete(id)
		}
	}

	private async launchInstall(
		id: 'codex-cli' | 'claude-code',
		name: string,
		quiet: NonNullable<EngineUpdatesDeps['runQuietly']>,
		context: { windowId?: string },
	): Promise<EngineUpdateResult> {
		// A copy may have appeared since the last look (installed by hand): never install over it.
		await this.inspect(id)
		if (!this.inspections.get(id)?.missing) {
			this.publish()
			return { ok: false, reason: `${name} is already installed.` }
		}
		const npm = this.deps.find('npm')
		const launch = installLaunch({
			id,
			npm,
			platform: this.deps.platform,
			commandPrompt: this.deps.commandPrompt,
			...(this.deps.registry ? { registry: this.deps.registry } : {}),
		})
		if (!npm || !launch)
			return {
				ok: false,
				reason: `${name} needs Node.js and npm to install from here, and neither was found on this computer.`,
			}
		const env = await this.deps.installEnv?.(npm)
		// The app may have begun to restart during the looks above.
		if (this.deps.closing?.()) return { ok: false, reason: restartingReason }
		this.failures.delete(id)
		this.justUpdated.delete(id)
		this.operations.set(id, {
			install: true,
			...(context.windowId ? { windowId: context.windowId } : {}),
		})
		this.publish()
		void quiet(env ? { ...launch, env } : launch).then(
			(ended) => this.settle(id, ended),
			(error) =>
				this.settle(id, {
					exitCode: 1,
					tail: error instanceof Error ? error.message : String(error),
				}),
		)
		return { ok: true }
	}

	private async launchUpdate(
		id: EngineUpdateId,
		item: EngineUpdateItem,
		name: string,
		context: EngineUpdateContext,
	): Promise<EngineUpdateResult> {
		const inspection = this.inspections.get(id)
		const launch = updateLaunch({
			id,
			method: item.method,
			...(inspection?.path
				? { program: { path: inspection.path, shim: this.shim(inspection.path) } }
				: {}),
			npm: this.deps.find('npm'),
			platform: this.deps.platform,
			commandPrompt: this.deps.commandPrompt,
			...(this.deps.registry ? { registry: this.deps.registry } : {}),
		})
		if (!launch)
			return {
				ok: false,
				reason: `Namzu cannot run this update safely for ${name}. Update it the way you installed it.`,
			}
		try {
			await this.deps.stopServers(id)
		} catch (error) {
			// A server that would not stop is the update's own EBUSY to report.
			this.deps.record('engine_update_stop_failed', { id, error })
		}
		// A turn or an engine tab may have started while the servers were stopping.
		const later = this.deps.closing?.() ? restartingReason : this.deps.blocker(id)
		if (later) return { ok: false, reason: later }
		const quiet = this.deps.runQuietly
		if (
			quiet &&
			(item.method === 'npm-global' || item.method === 'native' || item.method === 'standalone')
		) {
			this.failures.delete(id)
			this.justUpdated.delete(id)
			this.operations.set(id, {
				...(context.windowId ? { windowId: context.windowId } : {}),
				...(inspection?.installed ? { from: inspection.installed } : {}),
			})
			this.publish()
			void quiet(launch).then(
				(ended) => this.settle(id, ended),
				(error) =>
					this.settle(id, {
						exitCode: 1,
						tail: error instanceof Error ? error.message : String(error),
					}),
			)
			return { ok: true }
		}
		let opened: { tabId: string }
		try {
			opened = await this.deps.open(context, launch)
		} catch (error) {
			return {
				ok: false,
				reason: error instanceof Error ? error.message : String(error),
			}
		}
		this.failures.delete(id)
		this.justUpdated.delete(id)
		this.operations.set(id, {
			tabId: opened.tabId,
			...(context.windowId ? { windowId: context.windowId } : {}),
			...(inspection?.installed ? { from: inspection.installed } : {}),
		})
		this.publish()
		return { ok: true, tabId: opened.tabId }
	}

	private shim(path: string): boolean {
		return this.deps.platform === 'win32' && /\.(cmd|bat)$/iu.test(path)
	}

	/** The update's terminal ended, or its tab was closed before it did. */
	async terminalEnded(info: {
		tabId: string
		exitCode?: number
		closed?: boolean
		tail?: string
	}): Promise<void> {
		const entry = [...this.operations].find(([, operation]) => operation.tabId === info.tabId)
		if (!entry) return
		await this.settle(entry[0], info)
	}

	/** An update ended, with or without a terminal: read what is installed and say how it went. */
	private async settle(
		id: EngineUpdateId,
		info: { tabId?: string; exitCode?: number; closed?: boolean; tail?: string },
	): Promise<void> {
		const operation = this.operations.get(id)
		if (!operation) return
		this.operations.delete(id)
		const name = ENGINE_UPDATE_NAMES[id]
		await this.inspect(id)
		const item = this.item(id, true)
		const installed = item.installed
		const succeeded = info.exitCode === 0
		if (operation.install) {
			if (succeeded && installed) {
				this.failures.delete(id)
				this.justUpdated.add(id)
				this.deps.updated(id)
				this.deps.notice(operation.windowId, {
					text: `${name} installed \u2014 version ${installed}`,
					tone: 'success',
				})
			} else {
				const text = succeeded
					? `${name} was installed, but this app cannot find it yet. Choose Check again, or restart Namzu.`
					: installFailureText(id, this.deps.platform, info.tail)
				this.failures.set(id, text)
				this.deps.notice(operation.windowId, { text, tone: 'error' })
			}
			this.publish()
			return
		}
		if (succeeded) {
			const latest = item.latest
			const moved = installed !== undefined && installed !== operation.from
			if (installed && (moved || (latest && compareVersions(installed, latest) >= 0))) {
				this.failures.delete(id)
				this.justUpdated.add(id)
				// A fresh install may make the registry's answer stale-looking; the row now reads current.
				this.deps.updated(id)
				this.deps.notice(operation.windowId, {
					text: `${name} updated to ${installed}`,
					tone: 'success',
				})
				// Nothing is left to read in a finished, successful update: the tab closes itself.
				if (info.tabId) this.deps.finished?.(info.tabId)
			} else {
				this.failures.set(
					id,
					`Updated, but the old copy still runs first (version ${installed ?? 'unknown'}). Another copy may be installed elsewhere on this computer.`,
				)
				this.deps.notice(operation.windowId, {
					text: info.tabId
						? `${name} update failed. The terminal tab shows why.`
						: `${name} update failed.`,
					tone: 'error',
				})
			}
		} else {
			const text =
				info.exitCode === undefined && info.closed
					? `The ${name} update was stopped before it finished.`
					: failureText(id, this.deps.platform, info.tail, info.tabId !== undefined)
			this.failures.set(id, text)
			this.deps.notice(operation.windowId, { text, tone: 'error' })
		}
		this.publish()
	}
}
