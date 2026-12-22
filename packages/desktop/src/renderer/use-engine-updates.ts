import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type {
	EngineInstallRequest,
	EngineUpdateId,
	EngineUpdateResult,
	EngineUpdatesState,
} from '../shared/engine-update-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'

type EngineInstallId = EngineInstallRequest['engine']

export interface EngineUpdatesControls {
	state: EngineUpdatesState
	check: () => void
	/** Runs the update in a visible terminal tab of the given pane. */
	update: (
		id: EngineUpdateId,
		target: { groupId: string; projectId?: string },
	) => Promise<EngineUpdateResult>
	/** Installs a program that is not on this computer, in the background. */
	install: (id: EngineInstallId) => Promise<EngineUpdateResult>
	/** Opens Settings ▸ Programs Namzu works with in the pane that was focused last, on one program's row. */
	openUpdates: (id?: EngineUpdateId) => void
	/** A pane that can show Settings says so while it is focused. */
	registerOpenUpdates: (open: (id?: EngineUpdateId) => void) => () => void
}

export const EngineUpdatesContext = createContext<EngineUpdatesControls | undefined>(undefined)

/** The engine update controls of this window, or undefined where the window has none. */
export function useEngineUpdates(): EngineUpdatesControls | undefined {
	return useContext(EngineUpdatesContext)
}

const EMPTY: EngineUpdatesState = { items: [], checking: false }

/** What the window does with main's pushes; the hook supplies React's side of it. */
export interface EngineUpdatesSink {
	set: (state: EngineUpdatesState) => void
	notify: typeof notify
	/** Opens Settings on the program's row. */
	openUpdates: (id?: EngineUpdateId) => void
	/** True while a dialog is open. */
	dialogOpen?: () => boolean
	/** Calls back once when no dialog is open any more; returns the function that cancels it. */
	whenDialogsClose?: (done: () => void) => () => void
}

/** Whether a modal dialog is on screen right now. */
export function modalDialogOpen(doc: Document = document): boolean {
	return doc.querySelector('[role="dialog"], [role="alertdialog"]') !== null
}

/** Calls `done` once the page has no modal dialog, watching the page for dialogs coming and going. */
export function watchDialogsClose(done: () => void, doc: Document = document): () => void {
	const observer = new MutationObserver(() => {
		if (modalDialogOpen(doc)) return
		observer.disconnect()
		done()
	})
	observer.observe(doc.body, { childList: true, subtree: true })
	return () => observer.disconnect()
}

/**
 * Reads main's state once, follows its pushes and turns the notices of an update the person started
 * into toasts. A newer version found by itself is not announced: it is on the program's row in
 * Settings and in the model picker, and is not a second kind of update to be told about. Returns
 * the function that stops all of it.
 */
export function connectEngineUpdates(
	api: Pick<
		DesktopApi,
		'engineUpdates' | 'onEngineUpdates' | 'onEngineUpdateNotice' | 'claimEngineUpdateAnnouncements'
	>,
	sink: EngineUpdatesSink,
): () => void {
	if (!api.engineUpdates || !api.onEngineUpdates) return () => undefined
	let live = true
	const settle = (next: EngineUpdatesState) => {
		if (live) sink.set(next)
	}
	const stop = api.onEngineUpdates(settle)
	const stopNotice = api.onEngineUpdateNotice?.((notice) =>
		sink.notify(notice.text, { tone: notice.tone }),
	)
	void api
		.engineUpdates()
		.then(settle)
		.catch(() => undefined)
	return () => {
		live = false
		stop()
		stopNotice?.()
	}
}

/**
 * Main's state of the three programs, read once and then pushed. Notices from an update the person
 * started become toasts.
 */
export function useEngineUpdatesController(
	api: DesktopApi | undefined,
	report: (failure: unknown) => void,
): EngineUpdatesControls | undefined {
	const [state, setState] = useState<EngineUpdatesState>(EMPTY)
	const openers = useRef<((id?: EngineUpdateId) => void)[]>([])
	const supported = Boolean(api?.engineUpdates && api.onEngineUpdates)
	const reportRef = useRef(report)
	reportRef.current = report
	useEffect(() => {
		if (!api) return
		return connectEngineUpdates(api, {
			set: setState,
			notify,
			openUpdates: (id) => openers.current.at(-1)?.(id),
			dialogOpen: () => modalDialogOpen(),
			whenDialogsClose: (done) => watchDialogsClose(done),
		})
	}, [api])
	const check = useCallback(() => {
		void api?.checkEngineUpdates?.().catch((failure) => reportRef.current(failure))
	}, [api])
	const update = useCallback<EngineUpdatesControls['update']>(
		async (id, target) => {
			if (!api?.updateEngine) return { ok: false, reason: 'Updates are not available here.' }
			try {
				return await api.updateEngine({
					engine: id,
					groupId: target.groupId,
					...(target.projectId ? { projectId: target.projectId } : {}),
				})
			} catch (failure) {
				return { ok: false, reason: plainErrorText(failure, 'update the engine') }
			}
		},
		[api],
	)
	const install = useCallback<EngineUpdatesControls['install']>(
		async (id) => {
			if (!api?.installEngine) return { ok: false, reason: 'Installing is not available here.' }
			try {
				return await api.installEngine({ engine: id })
			} catch (failure) {
				return { ok: false, reason: plainErrorText(failure, 'install the program') }
			}
		},
		[api],
	)
	const registerOpenUpdates = useCallback((open: (id?: EngineUpdateId) => void) => {
		openers.current.push(open)
		return () => {
			openers.current = openers.current.filter((item) => item !== open)
		}
	}, [])
	const openUpdates = useCallback((id?: EngineUpdateId) => openers.current.at(-1)?.(id), [])
	return useMemo(
		() =>
			supported ? { state, check, update, install, openUpdates, registerOpenUpdates } : undefined,
		[supported, state, check, update, install, openUpdates, registerOpenUpdates],
	)
}
