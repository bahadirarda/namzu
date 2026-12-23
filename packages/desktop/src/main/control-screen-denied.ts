/**
 * Whether the screen a live session shares shows an application on the Denied apps list.
 *
 * The capturer cannot leave windows out, so the answer is for the whole picture: while such a window
 * is on the shared display nothing of the screen is sent. Every answer reads the windows after it
 * was asked, so a frame taken before the question is covered by it.
 */

import { type ScreenArea, deniedScreenAreas } from '@namzu/sdk'
import { readConfigSettingsView } from '../shared/config-settings-protocol.js'
import type { ScreenDenied } from '../shared/control-bar-voice.js'
import type { Operator } from './operator.js'
import type { RuntimeClient } from './rpc-client.js'

export interface ScreenAreaReader {
	read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	close(): Promise<void>
}

export interface ControlScreenDeniedOptions {
	/** The list as it is now. Rejects where it cannot be read: then nothing is sent. */
	deniedApps(): Promise<readonly string[]>
	/** Where the windows are read from, or undefined where they cannot be. Asked only with a list. */
	reader(): ScreenAreaReader | undefined
	/** Whether an area lies on the display that is shared. */
	shared(bounds: ScreenArea['bounds']): boolean
}

/** A list this old is read again before the next answer. */
const LIST_AGE_MS = 500
/** Nothing has been asked for this long: the share is over, and the window reader is let go. */
const IDLE_MS = 5_000
const READ_MS = 2_000

export class ControlScreenDenied {
	/** The list as last read, or undefined where the last read failed. */
	private names?: readonly string[]
	private triedAt = Number.NEGATIVE_INFINITY
	private reading?: Promise<void>
	private windows?: ScreenAreaReader
	private idle?: ReturnType<typeof setTimeout>

	constructor(private readonly options: ControlScreenDeniedOptions) {}

	async check(): Promise<ScreenDenied> {
		clearTimeout(this.idle)
		this.idle = setTimeout(() => this.close(), IDLE_MS)
		if (performance.now() - this.triedAt >= LIST_AGE_MS) await this.readNames()
		const names = this.names
		if (!names) return { listed: true, unknown: true }
		if (names.length === 0) return { listed: false }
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

	/** A list that cannot be read is not the one read before: that one may lack what was added since. */
	private readNames(): Promise<void> {
		this.reading ??= within(this.options.deniedApps(), READ_MS)
			.then((names) => {
				this.names = names
			})
			.catch(() => {
				this.names = undefined
			})
			.finally(() => {
				this.triedAt = performance.now()
				this.reading = undefined
			})
		return this.reading
	}

	close(): void {
		clearTimeout(this.idle)
		const windows = this.windows
		this.windows = undefined
		this.names = undefined
		this.triedAt = Number.NEGATIVE_INFINITY
		void windows?.close().catch(() => undefined)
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

/**
 * The list as the project's own engine reads it: the only one that reads the project's settings
 * files. No other engine's answer stands in for it, so where this one does not answer the read fails.
 */
export function projectDeniedApps(
	host: Pick<Operator, 'terminalHost'>,
	projectId: string,
): () => Promise<string[]> {
	let engine: RuntimeClient | undefined
	return async () => {
		// Asked for once: finding the engine also reads the folder's own settings for changes.
		engine ??= (await host.terminalHost(projectId)).connection
		try {
			return deniedAppsIn(readConfigSettingsView(await engine.request('namzu/config/get')))
		} catch (error) {
			engine = undefined
			throw error
		}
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
