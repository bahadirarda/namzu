/**
 * Whether the screen a live session shares shows an application on the Denied apps list.
 *
 * The capturer cannot leave windows out, so the answer is for the whole picture: while such a window
 * is on the shared display nothing of the screen is sent. Every answer reads the windows after it
 * was asked, so a frame taken before the question is covered by it.
 *
 * The list is held and read again only when a file it comes from changes, so a share asks the
 * engine for nothing while nothing changed. While no application is known to be on it the screen is
 * not held back by a later reading that fails, unless the files may have changed since it was read.
 * A list that was never read, or changed, and cannot be holds the screen back until it is, since it
 * may name what is showing.
 */

import { type FSWatcher, readdirSync, statSync, watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { type ScreenArea, deniedScreenAreas } from '@namzu/sdk'
import { readConfigSettingsView } from '../shared/config-settings-protocol.js'
import type { ScreenDenied } from '../shared/control-bar-voice.js'
import type { Operator } from './operator.js'

export interface ScreenAreaReader {
	read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	close(): Promise<void>
}

export interface DeniedList {
	/** The list as it is now. Rejects where it cannot be read. */
	read(): Promise<readonly string[]>
	/** Reading it now would wake an engine that sleeps. */
	asleep(): boolean
	/**
	 * Calls `changed` when a file it was read from changes, also for one written since `since`, and
	 * `touched` as soon as a write is seen, which may still be under way. Returns how to stop, or
	 * undefined where the files cannot be watched.
	 */
	watch(changed: () => void, since: number, touched?: () => void): (() => void) | undefined
}

export interface ControlScreenDeniedOptions {
	list: DeniedList
	/** Where the windows are read from, or undefined where they cannot be. Asked only with a list. */
	reader(): ScreenAreaReader | undefined
	/** Whether an area lies on the display that is shared. */
	shared(bounds: ScreenArea['bounds']): boolean
	/** A display is selected for a share. Outside one nothing is read again. */
	sharing(): boolean
	/**
	 * A share that was told of no list has to ask again: a settings file changed, or a list came in.
	 * It keeps its picture back until it is answered.
	 */
	changed(): void
	/**
	 * Every answer is of the list as it stands: any change seen holds the next one until it is read,
	 * also with names already listed, and a list nothing watches is read each time.
	 */
	everyPicture?: true
}

/** Nothing has been asked for this long: the window reader is let go. */
const IDLE_MS = 5_000
const READ_MS = 2_000
/** How long after a failed read the list is tried again. The last wait repeats. */
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000]

export class ControlScreenDenied {
	/** The list as last read, or undefined while it never was. */
	private names?: readonly string[]
	/** The latest read failed. */
	private failed = false
	/** The list is to be read before the next answer. */
	private stale = true
	/** A file changed and the list has not been read since. */
	private outdated = false
	/** A share was answered that there is no list, so it is not asking any more. */
	private open = false
	/** A file changed under such a share, and what it holds now has not been read. */
	private unread?: { done: () => void; readonly read: Promise<void>; settled: boolean }
	private reading?: Promise<void>
	private retry?: ReturnType<typeof setTimeout>
	private retries = 0
	private unwatch?: () => void
	private windows?: ScreenAreaReader
	private idle?: ReturnType<typeof setTimeout>
	private closed = false

	constructor(private readonly options: ControlScreenDeniedOptions) {}

	/**
	 * A new share. The list held serves it; one never read, changed since or not watched is read
	 * now, beside the display selection.
	 */
	begin(): void {
		this.open = false
		if (this.unread) {
			this.stale = true
			this.answered()
		}
		this.retries = 0
		clearTimeout(this.retry)
		if (this.failed || !this.unwatch) this.stale = true
		if (this.stale) void this.refresh()
	}

	async check(): Promise<ScreenDenied> {
		clearTimeout(this.idle)
		this.idle = setTimeout(() => this.release(), IDLE_MS)
		if (this.unread) {
			await within(this.unread.read, SETTLED_MS + READ_MS).catch(() => undefined)
			if (this.unread) {
				// Not read in time: read again, also where the engine sleeps, and nothing goes out yet.
				this.unread.settled = true
				void this.refresh()
				this.open = false
				return { listed: true, unknown: true }
			}
		}
		if (this.options.everyPicture && !this.unwatch) this.stale = true
		if (this.stale || this.reading) {
			const read = this.refresh()
			// The first answer is waited for: no share has started, and it needs the same engine.
			if (this.names || this.failed)
				await within(read, READ_MS).catch(() => {
					this.failed = true
				})
			else await read
		}
		const names = this.names
		// Reading failed, and the list was never read or may be another one since: there may be a name
		// on it, and no screen is known to be free of it. Without a watch any change may have gone by.
		if (this.failed && (!names || (!names.length && (this.outdated || !this.unwatch)))) {
			this.open = false
			return { listed: true, unknown: true }
		}
		this.open = !names?.length
		if (!names?.length) return { listed: false }
		// A list that cannot be read again may lack what was added since.
		if (this.failed) return { listed: true, unknown: true }
		try {
			this.windows ??= this.options.reader()
			if (!this.windows) return { listed: true, unknown: true }
			const areas = await this.windows.read(AbortSignal.timeout(READ_MS))
			const shown = deniedScreenAreas(areas, names).find((area) => this.options.shared(area.bounds))
			return shown ? { listed: true, app: shown.app } : { listed: true }
		} catch {
			return { listed: true, unknown: true }
		}
	}

	/** The latest read of the list failed: what is on it now cannot be told. */
	get unreadable(): boolean {
		return this.failed
	}

	/** Whether an application is on the list as last read. */
	lists(app: string): boolean {
		const window = { app, bounds: { x: 0, y: 0, width: 0, height: 0 } }
		return deniedScreenAreas([window], this.names ?? []).length > 0
	}

	/** One request is open at a time. A change told while it is open is read after it. */
	private refresh(): Promise<void> {
		this.reading ??= this.readList().finally(() => {
			this.reading = undefined
		})
		return this.reading
	}

	private async readList(): Promise<void> {
		do {
			this.stale = false
			const since = Date.now()
			// Only a read begun after the write settled answers what was asked about it.
			const asked = this.unread?.settled ? this.unread : undefined
			try {
				const names = await this.options.list.read()
				if (asked?.settled && asked === this.unread) this.answered()
				this.took(names, since)
			} catch {
				this.missed()
			}
		} while (this.stale && !this.closed && this.options.sharing() && !this.options.list.asleep())
	}

	private took(names: readonly string[], since: number): void {
		if (this.closed) return
		this.names = names
		this.failed = false
		this.retries = 0
		clearTimeout(this.retry)
		// One written while it was being read is read again, and only that answers it.
		if (!this.stale) this.outdated = false
		this.unwatch ??= this.options.list.watch(
			() => {
				this.outdated = true
				this.changed()
			},
			since,
			() => this.touched(),
		)
		if (!names.length || !this.open) return
		this.open = false
		this.options.changed()
	}

	/** A write was seen under a share without a list: it holds its picture until the list is read. */
	private touched(): void {
		if (this.closed || !(this.open || this.options.everyPicture) || !this.options.sharing()) return
		if (this.unread) {
			this.unread.settled = false
			return
		}
		let done = () => {}
		const read = new Promise<void>((resolve) => {
			done = resolve
		})
		this.unread = { done, read, settled: false }
		this.open = false
		this.options.changed()
	}

	private answered(): void {
		this.unread?.done()
		this.unread = undefined
	}

	private missed(): void {
		if (this.closed) return
		this.failed = true
		this.later()
	}

	/**
	 * Tried again after a while, for as long as the share lasts. Also set where the read failed before
	 * the display of a share was chosen: `changed` reads only during a share.
	 */
	private later(): void {
		clearTimeout(this.retry)
		const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
		this.retry = setTimeout(() => this.changed(), wait)
	}

	/**
	 * Told that the list may be another one now. Without a share it is read by the next one, and an
	 * engine that sleeps is not woken to hear it.
	 */
	private changed(): void {
		this.stale = true
		if (this.unread) this.unread.settled = true
		if (this.closed || !this.options.sharing()) return
		// A picture held back for this read is worth waking the engine for.
		if (this.options.list.asleep() && !this.unread) this.later()
		else void this.refresh()
	}

	private release(): void {
		const windows = this.windows
		this.windows = undefined
		void windows?.close().catch(() => undefined)
	}

	close(): void {
		this.closed = true
		this.answered()
		clearTimeout(this.idle)
		clearTimeout(this.retry)
		this.unwatch?.()
		this.unwatch = undefined
		this.release()
	}
}

/** `read`, or a failure once it has taken `ms`. */
function within<T>(read: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('The list was not read in time.')), ms)
	})
	return Promise.race([read, late]).finally(() => clearTimeout(timer))
}

/** How long the files have to be quiet before the list is read again. */
const SETTLED_MS = 150

/** Where the engine reads the settings an administrator wrote for this computer. */
const MANAGED_FOLDER =
	process.platform === 'win32'
		? join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'namzu')
		: '/etc/namzu'

/**
 * Calls `changed` when a settings file of the person, of `folder` or of this computer changes, and
 * at once for one written since `since`, before there was a watch. Undefined where the person's own
 * file cannot be watched.
 */
function watchListFiles(
	userFile: string,
	folder: string,
	changed: () => void,
	since: number,
	touched?: () => void,
): (() => void) | undefined {
	const watchers = new Map<string, FSWatcher>()
	let settled: ReturnType<typeof setTimeout> | undefined
	let newer = false
	const heard = () => {
		touched?.()
		clearTimeout(settled)
		settled = setTimeout(changed, SETTLED_MS)
	}
	const drop = (directory: string) => {
		watchers.get(directory)?.close()
		watchers.delete(directory)
	}
	const look = (
		directory: string,
		listed: (name: string) => boolean,
		seen: (name: string) => void = heard,
	) => {
		if (watchers.has(directory)) return true
		try {
			const watcher = watch(directory, { persistent: false }, (_, raw) => {
				const name = String(raw ?? '')
				if (!name || listed(name)) seen(name)
			})
			watcher.on('error', () => drop(directory))
			watchers.set(directory, watcher)
			for (const name of readdirSync(directory)) {
				if (!listed(name)) continue
				const written = statSync(join(directory, name), {
					throwIfNoEntry: false,
				})?.mtimeMs
				if (written !== undefined && written >= since) newer = true
			}
			return true
		} catch {
			// Not there, or not watchable. A folder made later is seen by the watch on its parent.
			return false
		}
	}
	const own = join(folder, '.namzu')
	// The person's folder may be the folder's own settings directory as well: one watch hears both.
	const person = () =>
		look(dirname(userFile), (name) => name === basename(userFile) || name.startsWith('settings'))
	const ownSettings = () =>
		own === dirname(userFile) ? person() : look(own, (name) => name.startsWith('settings'))
	const watched = person()
	look(
		folder,
		(name) => name === '.namzu' || name.startsWith('namzu.config'),
		(name) => {
			if (name === '.namzu') {
				// It may be another directory under the same name now.
				drop(own)
				ownSettings()
			}
			heard()
		},
	)
	ownSettings()
	look(MANAGED_FOLDER, (name) => name === 'config.json')
	const stop = () => {
		clearTimeout(settled)
		for (const directory of [...watchers.keys()]) drop(directory)
	}
	if (!watched) {
		stop()
		return
	}
	if (newer) {
		touched?.()
		changed()
	}
	return stop
}

/** Two projects' lists as one: an application on either is kept out, and none is read without both. */
export function bothDenied(one: DeniedList, other: DeniedList): DeniedList {
	return {
		read: async () => (await Promise.all([one.read(), other.read()])).flat(),
		asleep: () => one.asleep() || other.asleep(),
		watch: (changed, since, touched) => {
			const first = one.watch(changed, since, touched)
			const second = other.watch(changed, since, touched)
			if (first && second)
				return () => {
					first()
					second()
				}
			first?.()
			second?.()
			return undefined
		},
	}
}

/**
 * The list as the project's own engine reads it: the only one that reads the project's settings
 * files. No other engine's answer stands in for it, so where this one does not answer the read fails.
 */
export function projectDeniedApps(
	host: Pick<Operator, 'terminalHost'>,
	projectId: string,
): DeniedList {
	let found: Awaited<ReturnType<Operator['terminalHost']>> | undefined
	let userFile = ''
	/** Finding the engine reads the folder's own settings for changes, so it is done once. */
	const engine = async () => {
		found ??= await host.terminalHost(projectId)
		return found
	}
	const ask = async () => {
		const { connection } = await engine()
		if (connection.supportsDeniedApps?.()) {
			const reply = (await connection.request('namzu/computer/denied-apps')) as {
				file?: unknown
				deniedComputerApps?: unknown
			}
			const apps = reply.deniedComputerApps
			if (!Array.isArray(apps)) throw new Error('The Denied apps list cannot be read.')
			userFile = typeof reply.file === 'string' ? reply.file : ''
			return apps.filter((app): app is string => typeof app === 'string')
		}
		const view = readConfigSettingsView(await connection.request('namzu/config/get'))
		userFile = view.file
		return deniedAppsIn(view)
	}
	return {
		async read() {
			const held = found
			try {
				return await ask()
			} catch (error) {
				found = undefined
				if (!held) throw error
				// The engine held from before may have been replaced: only another one is asked at once,
				// and not one that sleeps.
				const { connection } = await engine()
				if (connection === held.connection || connection.isSleeping()) throw error
				return ask()
			}
		},
		asleep: () => found?.connection.isSleeping() === true,
		// The engine's own folder: a folderless chat's terminal opens elsewhere.
		watch: (changed, since, touched) =>
			found && userFile
				? watchListFiles(userFile, found.connection.cwd, changed, since, touched)
				: undefined,
	}
}

/**
 * The list where no project's engine is there to read it, from the person's own settings and the
 * computer's. Only an engine can tell what such a file means: one that names the setting leaves the
 * list unreadable here, and where neither names it there is no list. It is read every time.
 */
export function ownDeniedApps(
	userFile: string,
	managedFile: string = join(MANAGED_FOLDER, 'config.json'),
): DeniedList {
	return {
		async read() {
			for (const file of [userFile, managedFile]) {
				const written = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
					if (error.code === 'ENOENT') return ''
					throw error
				})
				if (written.includes('deniedApps')) throw new Error('The Denied apps list cannot be read.')
			}
			return []
		},
		asleep: () => false,
		watch: () => undefined,
	}
}

/**
 * The list as the engine merges it from every settings file. An older engine sends none: then what
 * the person's own file holds and what another file adds. Throws where the files cannot be read.
 */
export function deniedAppsIn(view: {
	readonly deniedComputerApps?: readonly string[] | null
	readonly settings: readonly {
		readonly path: string
		readonly value?: unknown
		readonly effective?: unknown
	}[]
}): string[] {
	if (view.deniedComputerApps === null) throw new Error('The Denied apps list cannot be read.')
	const state = view.settings.find((setting) => setting.path === 'computerUse.deniedApps')
	return [view.deniedComputerApps, state?.value, state?.effective].flatMap((list) =>
		Array.isArray(list) ? list.filter((app): app is string => typeof app === 'string') : [],
	)
}
