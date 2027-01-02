import { useEffect, useState } from 'react'
import { rememberSidebar, sidebarSeed } from './startup-restore.js'

/** The ids of projects the person archived: hidden from the sidebar, kept on disk. */
export function useArchivedProjects(): ReadonlySet<string> {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const [ids, setIds] = useState<ReadonlySet<string>>(
		() => new Set(sidebarSeed()?.archivedProjects),
	)
	useEffect(() => rememberSidebar({ archivedProjects: [...ids] }), [ids])
	useEffect(() => {
		if (!api) return
		let current = true
		void api.archivedProjects?.().then(
			(list) =>
				current &&
				setIds((previous) =>
					previous.size === list.length && list.every((id) => previous.has(id))
						? previous
						: new Set(list),
				),
			() => undefined,
		)
		const unsubscribe = api.onEvent((event) => {
			if (event.kind !== 'project-settings') return
			setIds((previous) => {
				if (previous.has(event.projectId) === (event.settings.archived === true)) return previous
				const next = new Set(previous)
				if (event.settings.archived === true) next.add(event.projectId)
				else next.delete(event.projectId)
				return next
			})
		})
		return () => {
			current = false
			unsubscribe()
		}
	}, [api])
	return ids
}
