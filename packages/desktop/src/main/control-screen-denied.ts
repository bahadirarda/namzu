/**
 * Whether the screen a live session shares shows an application on the Denied apps list.
 *
 * The capturer cannot leave windows out, so the answer is for the whole picture: while such a window
 * is on the shared display nothing of the screen is sent. Every answer reads the windows after it
 * was asked, so a frame taken before the question is covered by it.
 */

import { type ScreenArea, deniedScreenAreas } from '@namzu/sdk'
import type { ScreenDenied } from '../shared/control-bar-voice.js'

export interface ScreenAreaReader {
	read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
	close(): Promise<void>
}

export interface ControlScreenDeniedOptions {
	/** The list as it is now. Rejects where it cannot be read. */
	deniedApps(): Promise<readonly string[]>
	/** Where the windows are read from, or undefined where they cannot be. Asked only with a list. */
	reader(): ScreenAreaReader | undefined
	/** Whether an area lies on the display that is shared. */
	shared(bounds: ScreenArea['bounds']): boolean
}

/** A list this old is read again, behind the answer that noticed. */
const LIST_AGE_MS = 500
/** Nothing has been asked for this long: the share is over, and the window reader is let go. */
const IDLE_MS = 5_000
const READ_MS = 2_000

export class ControlScreenDenied {
	private names?: readonly string[]
	private namesAt = 0
	private reading?: Promise<void>
	private windows?: ScreenAreaReader
	private idle?: ReturnType<typeof setTimeout>

	constructor(private readonly options: ControlScreenDeniedOptions) {}

	async check(): Promise<ScreenDenied> {
		clearTimeout(this.idle)
		this.idle = setTimeout(() => this.close(), IDLE_MS)
		if (!this.names) await this.readNames()
		else if (performance.now() - this.namesAt >= LIST_AGE_MS) void this.readNames()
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

	/** A list that cannot be read keeps the last one read. */
	private readNames(): Promise<void> {
		this.reading ??= this.options
			.deniedApps()
			.then((names) => {
				this.names = names
			})
			.catch(() => undefined)
			.finally(() => {
				this.namesAt = performance.now()
				this.reading = undefined
			})
		return this.reading
	}

	close(): void {
		clearTimeout(this.idle)
		const windows = this.windows
		this.windows = undefined
		this.names = undefined
		void windows?.close().catch(() => undefined)
	}
}

/** The list as the settings give it: what the person's own file holds and what another file adds. */
export function deniedAppsIn(view: {
	readonly settings: readonly {
		readonly path: string
		readonly value?: unknown
		readonly effective?: unknown
	}[]
}): string[] {
	const state = view.settings.find((setting) => setting.path === 'computerUse.deniedApps')
	return [state?.value, state?.effective].flatMap((list) =>
		Array.isArray(list) ? list.filter((app): app is string => typeof app === 'string') : [],
	)
}
