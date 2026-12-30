import { useCallback, useEffect, useState } from 'react'
import type { ProjectSettings } from '../shared/project-settings-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

export interface ProjectSettingsControls {
	loading: boolean
	settings: ProjectSettings
	/** The saved values have been read: before that an empty one says nothing, and is not to be edited. */
	read: boolean
	error?: string
	update(change: Parameters<NonNullable<DesktopApi['updateProjectSettings']>>[1]): Promise<boolean>
}

/** One project's settings, read when the dialog opens and kept current by the change event. */
export function useProjectSettings(projectId: string): ProjectSettingsControls {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const [state, setState] = useState<{
		loading: boolean
		settings: ProjectSettings
		read?: true
		error?: string
	}>({
		loading: true,
		settings: {},
	})
	useEffect(() => {
		if (!api?.projectSettings) {
			setState({ loading: false, settings: {}, error: 'Restart Namzu to change project settings.' })
			return
		}
		let current = true
		setState({ loading: true, settings: {} })
		void api.projectSettings(projectId).then(
			(settings) => current && setState({ loading: false, settings, read: true }),
			(error) =>
				current &&
				setState({
					loading: false,
					settings: {},
					error: plainErrorText(error, 'read the project settings'),
				}),
		)
		const unsubscribe = api.onEvent((event) => {
			if (event.kind === 'project-settings' && event.projectId === projectId)
				setState((previous) => ({ ...previous, settings: event.settings, read: true }))
		})
		return () => {
			current = false
			unsubscribe()
		}
	}, [api, projectId])
	const update = useCallback<ProjectSettingsControls['update']>(
		async (change) => {
			if (!api?.updateProjectSettings) return false
			try {
				const settings = await api.updateProjectSettings(projectId, change)
				setState((previous) => ({ ...previous, settings, read: true, error: undefined }))
				return true
			} catch (error) {
				setState((previous) => ({
					...previous,
					error: plainErrorText(error, 'save the project settings'),
				}))
				return false
			}
		},
		[api, projectId],
	)
	return { ...state, read: state.read === true, update }
}
