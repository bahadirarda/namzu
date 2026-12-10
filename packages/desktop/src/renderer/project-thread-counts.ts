import { useEffect, useSyncExternalStore } from 'react'
import {
	type ThreadRow,
	needsYouThreads,
	runningThreads,
	threadRows,
} from '../shared/project-threads.js'
import type { DesktopApi } from '../shared/protocol.js'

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

/**
 * Keeps the counts current for every project that has an Overview, so a project's row can say how
 * many threads run while another conversation is open. One read each, every few seconds, and none
 * while the window is hidden.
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
		let closed = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const read = async () => {
			if (typeof document === 'undefined' || !document.hidden) {
				for (const item of overviews) {
					try {
						const result = await api.listAgents?.(item.id)
						if (closed) return
						publishThreadCount(item.projectId, threadRows(result?.live ?? []))
					} catch {
						// An Overview that is not open has nothing to count yet.
					}
				}
			}
			if (!closed) timer = setTimeout(() => void read(), 4000)
		}
		void read()
		return () => {
			closed = true
			clearTimeout(timer)
		}
	}, [api, key, on])
}
