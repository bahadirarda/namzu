import { useEffect, useSyncExternalStore } from 'react'
import {
	type ThreadRow,
	needsYouThreads,
	runningThreads,
	threadRows,
} from '../shared/project-threads.js'
import type { DesktopApi } from '../shared/protocol.js'
import { threadRowsStore } from './thread-rows-store.js'

// One value per project for the window: the Threads tab writes it, the sidebar row reads it.
const counts = new Map<string, number>()
const asking = new Map<string, number>()
const listeners = new Set<() => void>()

/** Records how many threads of a project run now. */
export function publishThreadCount(projectId: string, rows: readonly ThreadRow[]): void {
	const next = runningThreads(rows)
	const waiting = needsYouThreads(rows)
	if (counts.get(projectId) === next && (asking.get(projectId) ?? 0) === waiting) return
	counts.set(projectId, next)
	asking.set(projectId, waiting)
	for (const listener of [...listeners]) listener()
}

/** The threads running now in a project, or 0 when nothing is known. */
export function useRunningThreads(projectId: string): number {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => counts.get(projectId) ?? 0,
		() => 0,
	)
}

/** The threads of a project that wait for the person now, or 0 when nothing is known. */
export function useNeedsYouThreads(projectId: string): number {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		() => asking.get(projectId) ?? 0,
		() => 0,
	)
}

/** How often a project whose threads are not on screen is read for its row's counts. */
const COUNT_EVERY_MS = 4000

/**
 * Keeps the counts current for every project that has an Overview, so a project's row can say how
 * many threads run while another conversation is open. The reading is the one the cards and the
 * panels draw from, so a project on screen is not read twice.
 */
export function usePollThreadCounts(
	api: Pick<DesktopApi, 'listAgents'>,
	overviews: readonly { projectId: string; id: string }[],
	on: boolean,
): void {
	const key = overviews.map((item) => `${item.projectId}:${item.id}`).join('|')
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the list.
	useEffect(() => {
		if (!on || !api.listAgents || overviews.length === 0) return
		const store = threadRowsStore(api)
		const stops = overviews.map((item) => {
			const publish = () => {
				const { live, failure } = store.snapshot(item.id)
				// An Overview that is not open has nothing to count yet.
				if (live && failure === undefined) publishThreadCount(item.projectId, threadRows(live))
			}
			const stop = store.subscribe(item.id, publish, undefined, COUNT_EVERY_MS)
			publish()
			return stop
		})
		return () => {
			for (const stop of stops) stop()
		}
	}, [api, key, on])
}
