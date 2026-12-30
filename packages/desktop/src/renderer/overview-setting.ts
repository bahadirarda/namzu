import { useEffect, useSyncExternalStore } from 'react'
import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import type { ConversationView, DesktopApi } from '../shared/protocol.js'
import { viewState } from './view-state.js'

/** The setting's path in the engine's config file: "Project overview and threads" under Projects. */
export const OVERVIEW_PATH = 'coordinator.enabled'

/**
 * Whether projects have an Overview: on unless the setting says off. Until the settings have been read
 * nothing is known, and the row stays out rather than appearing and going.
 */
export function overviewFrom(view: ConfigSettingsView | undefined): boolean {
	if (view === undefined) return false
	const state = view.settings.find((entry) => entry.path === OVERVIEW_PATH)
	const value = state?.effective !== undefined ? state.effective : state?.value
	return !(value === false || value === 'false')
}

const STORED_KEY = 'namzu.overview.on'

/**
 * What the window last read, kept across launches: the Overview is on unless the person turned it
 * off. The sidebar and a project's chat use it before the settings arrive (`useOverviewOn`), so their
 * first frame is the settled one and nothing is inserted or drawn anew later, and so does what a
 * project opens on (`overviewIsOn`).
 */
function storedOn(): boolean {
	try {
		return viewState.getItem(STORED_KEY) !== 'false'
	} catch {
		return true
	}
}

// One value for the window, like the status marks: every project row reads it.
let on = false
let known = false
const remembered = storedOn()
const listeners = new Set<() => void>()
let firstReadOver = () => {}
const firstRead = new Promise<void>((resolve) => {
	firstReadOver = resolve
})
/** The settings were read, or could not be: then what was remembered stands until they are. */
let asked = false
function endFirstRead(): void {
	asked = true
	firstReadOver()
}

/** The value now: the one read, and until then the one remembered. */
export function overviewIsOn(): boolean {
	return known ? on : remembered
}

/**
 * Whether what a project opens on has to wait for the settings. A remembered off may have been
 * changed while the app was closed, and a project opened on it would show no chat of its own.
 */
export function overviewUnsettled(): boolean {
	return !asked && !remembered
}

/** What a project opens on, once that is certain. */
export async function overviewSettled(): Promise<boolean> {
	if (overviewUnsettled()) await firstRead
	return overviewIsOn()
}

export function setOverviewOn(next: boolean): void {
	const knownBefore = known
	known = true
	try {
		viewState.setItem(STORED_KEY, String(next))
	} catch {
		// Not remembered: the next start assumes the default.
	}
	const wasKnown = knownBefore
	if (on === next && wasKnown) return
	on = next
	endFirstRead()
	for (const listener of listeners) listener()
}

/**
 * What the sidebar and a project's chat read: the value once the settings have been read, and until
 * then the one the window last read (on the first time), so what it brings is on the very first frame
 * and never inserted after it.
 */
export function useOverviewOn(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		overviewIsOn,
		overviewIsOn,
	)
}

/** Keeps the window's value current: read once, when the window takes focus, and when the config file changes. */
export function useOverviewSetting(
	api: Pick<DesktopApi, 'configSettings'> & Partial<Pick<DesktopApi, 'onEvent'>>,
): void {
	useEffect(() => {
		if (!api.configSettings) return endFirstRead()
		let live = true
		const read = () => {
			void api.configSettings?.().then(
				(view) => {
					if (live) setOverviewOn(overviewFrom(view))
				},
				() => endFirstRead(),
			)
		}
		read()
		window.addEventListener('focus', read)
		const stop = api.onEvent?.((event) => {
			if (event.kind === 'config-file-changed') read()
		})
		return () => {
			live = false
			window.removeEventListener('focus', read)
			stop?.()
		}
	}, [api])
}

/** The row's name in the sidebar and the conversation's own title. */
export const OVERVIEW_TITLE = 'Overview'

/**
 * The conversation a project's Overview row stands for: the real one once it exists, otherwise a
 * placeholder that is opened (and made) by the first click.
 */
export function overviewRowFor(
	projectId: string,
	rows: readonly ConversationView[],
): { view: ConversationView; exists: boolean } {
	const found = rows.find((item) => item.projectId === projectId && item.overview === true)
	if (found) return { view: found, exists: true }
	return {
		view: { id: `overview:${projectId}`, projectId, title: OVERVIEW_TITLE, updatedAt: '' },
		exists: false,
	}
}
