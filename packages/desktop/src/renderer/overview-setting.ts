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
 * off. Only the sidebar's pinned row uses it before the settings arrive (`useOverviewRowOn`), so its
 * first frame is the settled one and nothing is inserted above the conversations later.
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

/** Whether the setting has been read yet; before that a project made in the app assumes the default, on. */
export function overviewKnown(): boolean {
	return known
}

/** The value now, for code outside a component and for tests. */
export function overviewIsOn(): boolean {
	return on
}

/** What the sidebar's row reads right now (see `useOverviewRowOn`). */
export function overviewRowIsOn(): boolean {
	return known ? on : remembered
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
	for (const listener of listeners) listener()
}

/** What a project row reads: true shows its pinned Overview row. */
export function useOverviewOn(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => on,
		() => on,
	)
}

/**
 * What the sidebar's pinned Overview row reads: the value once the settings have been read, and
 * until then the one the window last read (on the first time), so the row is on the very first frame
 * when it will be there once the start settles, and never inserted above the conversations after it.
 */
export function useOverviewRowOn(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => (known ? on : remembered),
		() => (known ? on : remembered),
	)
}

/** Keeps the window's value current: read once, when the window takes focus, and when the config file changes. */
export function useOverviewSetting(
	api: Pick<DesktopApi, 'configSettings'> & Partial<Pick<DesktopApi, 'onEvent'>>,
): void {
	useEffect(() => {
		if (!api.configSettings) return
		let live = true
		const read = () => {
			void api.configSettings?.().then(
				(view) => {
					if (live) setOverviewOn(overviewFrom(view))
				},
				() => undefined,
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
