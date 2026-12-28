/**
 * What this window has on screen, said to the main process: each pane names the conversation a
 * person can see in it, so one that waits behind a page, a terminal, Settings or another
 * conversation can tell them. Kept for the whole window, since a dialog over one pane covers all.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DesktopApi } from '../shared/protocol.js'

type Reporter = Pick<DesktopApi, 'reportInView'> | undefined

/** The conversation each pane would show, and what was last said of each pane. */
const panes = new Map<string, string>()
const said = new Map<string, string>()
const listeners = new Set<() => void>()
let covers = 0
let snapshot = ''

function publish(api: Reporter): void {
	for (const paneId of new Set([...panes.keys(), ...said.keys()])) {
		const shown = covers ? undefined : panes.get(paneId)
		if (said.get(paneId) === shown) continue
		if (shown === undefined) said.delete(paneId)
		else said.set(paneId, shown)
		// Only fails while the app is going away: nothing is left to tell.
		void api?.reportInView?.(paneId, shown ?? null).catch(() => undefined)
	}
	const next = [...said.values()].join('\n')
	if (next === snapshot) return
	snapshot = next
	for (const listener of listeners) listener()
}

/** A pane says which conversation it shows; `null` when something else is in its place. */
export function useReportInView(
	api: Reporter,
	paneId: string,
	conversationId: string | null,
): void {
	useEffect(() => {
		if (conversationId) panes.set(paneId, conversationId)
		else panes.delete(paneId)
		publish(api)
	}, [api, paneId, conversationId])
	useEffect(
		() => () => {
			panes.delete(paneId)
			publish(api)
		},
		[api, paneId],
	)
}

/** While `covered`, something over the whole window hides every conversation in it. */
export function useWindowCover(api: Reporter, covered: boolean): void {
	useEffect(() => {
		if (!covered) return
		covers += 1
		publish(api)
		return () => {
			covers -= 1
			publish(api)
		}
	}, [api, covered])
}

/** Whether something over the whole window hides this conversation and every other in it. */
export function useWindowCovered(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => covers > 0,
		() => false,
	)
}

/** The same, asked once: for an event that is not drawing anything. */
export function conversationsInViewNow(): ReadonlySet<string> {
	return new Set(said.values())
}

/** The conversations on screen in this window now. */
export function useConversationsInView(): ReadonlySet<string> {
	const value = useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => snapshot,
		() => '',
	)
	return new Set(value ? value.split('\n') : [])
}
