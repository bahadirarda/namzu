import { useEffect, useState } from 'react'
import type { ProjectAccessView } from '../shared/project-usage-protocol.js'

type Listener = (projectId: string, view: ProjectAccessView) => void
const listeners = new Set<Listener>()

/** Tells every open view of a project's folders (chip, card, footer, Environment page) what changed. */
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
