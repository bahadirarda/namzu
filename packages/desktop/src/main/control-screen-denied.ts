/**
 * Whether the screen a live session shares shows an application on the Denied apps list.
 *
 * The capturer cannot leave windows out, so the answer is for the whole picture: while such a window
 * is on the shared display nothing of the screen is sent. Every answer reads the windows after it
 * was asked, so a frame taken before the question is covered by it.
 *
 * The list is read once for a share and again when a file it comes from changes. While no
 * application is known to be on it the screen is never held back, whatever becomes of the reading.
 */

import { type FSWatcher, watch } from 'node:fs'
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
	/** Calls `changed` when a file it was read from changes. Returns how to stop. */
	watch(changed: () => void): () => void
}

export interface ControlScreenDeniedOptions {
	list: DeniedList
	/** Where the windows are read from, or undefined where they cannot be. Asked only with a list. */
	reader(): ScreenAreaReader | undefined
	/** Whether an area lies on the display that is shared. */
	shared(bounds: ScreenArea['bounds']): boolean
	/** A share that was told of no list now has one to keep to. */
	listed(): void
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
	/** A share was answered that there is no list, so it is not asking any more. */
	private open = false
	private reading?: Promise<void>
	private retry?: ReturnType<typeof setTimeout>
	private retries = 0
	private unwatch?: () => void
	private windows?: ScreenAreaReader
	private idle?: ReturnType<typeof setTimeout>
	private closed = false

	constructor(private readonly options: ControlScreenDeniedOptions) {}

	/** A new share: the list is read once for it. */
	begin(): void {
		this.open = false
		this.stale = true
		this.retries = 0
		clearTimeout(this.retry)
	}

	async check(): Promise<ScreenDenied> {
		clearTimeout(this.idle)
		this.idle = setTimeout(() => this.release(), IDLE_MS)
		if (this.stale || this.reading) await this.refresh()
		const names = this.names
		if (!names?.length) {
			this.open = true
			return { listed: false }
		}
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

	private refresh(): Promise<void> {
		if (this.reading) return this.reading
		this.stale = false
		const asked = this.options.list.read()
		// The first answer is waited for: no share has started, and it needs the same engine.
		this.reading = (this.names || this.failed ? within(asked, READ_MS) : asked)
			.then(
				(names) => this.took(names),
				() => this.missed(),
			)
			.finally(() => {
				this.reading = undefined
			})
		return this.reading
	}

	private took(names: readonly string[]): void {
		if (this.closed) return
		this.names = names
		this.failed = false
		this.retries = 0
		clearTimeout(this.retry)
		this.unwatch ??= this.options.list.watch(() => this.changed())
		if (!names.length || !this.open) return
		this.open = false
		this.options.listed()
	}

	private missed(): void {
		if (this.closed) return
		this.failed = true
		clearTimeout(this.retry)
		const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
		this.retry = setTimeout(() => this.changed(), wait)
	}

	/** Told that the list may be another one now. An engine that sleeps is not woken to hear it. */
	private changed(): void {
		this.stale = true
		if (this.closed || this.options.list.asleep()) return
		void (this.reading ?? Promise.resolve()).then(() =>
			this.stale && !this.closed ? this.refresh() : undefined,
		)
	}

	private release(): void {
		const windows = this.windows
		this.windows = undefined
		void windows?.close().catch(() => undefined)
	}

	close(): void {
		this.closed = true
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

/** Calls `changed` when a settings file of the person or of `folder` changes. */
function watchListFiles(userFile: string, folder: string, changed: () => void): () => void {
	const watchers = new Map<string, FSWatcher>()
	let settled: ReturnType<typeof setTimeout> | undefined
	const heard = () => {
		clearTimeout(settled)
		settled = setTimeout(changed, SETTLED_MS)
	}
	const look = (directory: string, seen: (name: string) => void) => {
		if (watchers.has(directory)) return
		try {
			const watcher = watch(directory, { persistent: false }, (_, name) => seen(String(name ?? '')))
			watcher.on('error', () => watcher.close())
			watchers.set(directory, watcher)
		} catch {
			// Not there, or not watchable. A folder made later is seen by the watch on its parent.
		}
	}
	const own = join(folder, '.namzu')
	const ownSettings = () =>
		look(own, (name) => {
			if (!name || name.startsWith('settings')) heard()
		})
	// The person's folder may be the folder's own settings directory as well: one watch hears both.
	look(dirname(userFile), (name) => {
		if (!name || name === basename(userFile) || name.startsWith('settings')) heard()
	})
	look(folder, (name) => {
		if (name === '.namzu') ownSettings()
		if (!name || name === '.namzu' || name.startsWith('namzu.config')) heard()
	})
	ownSettings()
	return () => {
		clearTimeout(settled)
		for (const watcher of watchers.values()) watcher.close()
		watchers.clear()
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
	const ask = async () => {
		// Asked for once: finding the engine also reads the folder's own settings for changes.
		found ??= await host.terminalHost(projectId)
		const view = readConfigSettingsView(await found.connection.request('namzu/config/get'))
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
				// The engine held from before may have been replaced.
				if (!held) throw error
				return ask()
			}
		},
		asleep: () => found?.connection.isSleeping() === true,
		watch: (changed) =>
			found && userFile ? watchListFiles(userFile, found.project.path, changed) : () => {},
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
