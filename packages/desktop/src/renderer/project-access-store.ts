import { useEffect, useMemo, useState } from 'react'
import type { ProjectAccessView } from '../shared/project-usage-protocol.js'

type Listener = (projectId: string, view: ProjectAccessView) => void
const listeners = new Set<Listener>()

/** Tells every open view of a project's folders (Environment page, scheduled tasks) what changed. */
export function publishProjectAccess(projectId: string, view: ProjectAccessView): void {
	for (const listener of [...listeners]) listener(projectId, view)
}

/** Calls back when any project's folders change in this window; returns the way to stop. */
export function subscribeProjectAccess(listener: Listener): () => void {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

/** A project's folders as main holds them: read once, then kept current by every change made in the window. */
export function useProjectAccess(projectId: string | undefined): ProjectAccessView | undefined {
	const [view, setView] = useState<ProjectAccessView>()
	useEffect(() => {
		let live = true
		setView(undefined)
		if (!projectId) return
		const api = typeof window === 'undefined' ? undefined : window.namzu
		api
			?.projectAccess?.(projectId)
			.then((value) => live && setView(value))
			.catch(() => undefined)
		const listener: Listener = (id, next) => {
			if (live && id === projectId) setView(next)
		}
		listeners.add(listener)
		return () => {
			live = false
			listeners.delete(listener)
		}
	}, [projectId])
	return view
}

const givenIn = (view: ProjectAccessView): string[] =>
	view.folders
		.filter((folder) => !folder.own && folder.state === 'active')
		.map((folder) => folder.path)

/**
 * The folders each of these projects was given besides its own, by project id, kept current like
 * `useProjectAccess`. A project whose folders are not read yet, or has none, is not in the map.
 */
export function useGivenFolders(
	projectIds: readonly string[],
): ReadonlyMap<string, readonly string[]> {
	const [given, setGiven] = useState<ReadonlyMap<string, readonly string[]>>(() => new Map())
	// The ids as one string, so a new array with the same projects reads nothing again.
	const key = useMemo(() => projectIds.join('\n'), [projectIds])
	useEffect(() => {
		let live = true
		const wanted = new Set(key ? key.split('\n') : [])
		const put: Listener = (id, view) => {
			if (!live || !wanted.has(id)) return
			setGiven((before) => {
				const folders = givenIn(view)
				if (folders.join('\n') === (before.get(id) ?? []).join('\n')) return before
				const next = new Map(before)
				if (folders.length) next.set(id, folders)
				else next.delete(id)
				return next
			})
		}
		const api = typeof window === 'undefined' ? undefined : window.namzu
		for (const id of wanted)
			api
				?.projectAccess?.(id)
				.then((view) => put(id, view))
				.catch(() => undefined)
		const stop = subscribeProjectAccess(put)
		return () => {
			live = false
			stop()
		}
	}, [key])
	return given
}
