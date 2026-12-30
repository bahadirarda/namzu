import { useEffect, useState } from 'react'
import type { ProjectView } from '../shared/protocol.js'

/** How a project's connection stands now, for a dialog that can be opened before it is there. */
export function useProjectStatus(projectId: string): ProjectView['status'] | undefined {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const [status, setStatus] = useState<ProjectView['status']>()
	useEffect(() => {
		if (!api) return
		let told = false
		let current = true
		const unsubscribe = api.onEvent((event) => {
			if (event.kind !== 'connection' || event.project.id !== projectId) return
			told = true
			setStatus(event.project.status)
		})
		void api.projects().then(
			(projects) => {
				const found = projects.find((item) => item.id === projectId)
				// What was told meanwhile is the newer.
				if (current && !told) setStatus(found?.status ?? 'error')
			},
			() => current && !told && setStatus('error'),
		)
		return () => {
			current = false
			unsubscribe()
		}
	}, [api, projectId])
	return status
}
