import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useState } from 'react'
import {
	type ProjectSettingsRequest,
	closeProjectSettings,
	subscribeProjectSettings,
} from './project-settings-open.js'
import {
	PROJECT_SETTINGS_SECTIONS,
	type ProjectSettingsSectionId,
} from './project-settings-sections.js'
import './project-settings-dialog.css'

/** The Project settings dialog: a left list of sections and the chosen one at the right. Stand-in shell. */
export function ProjectSettingsDialog({
	projectId,
	initialSection,
	onClose,
}: {
	projectId: string
	initialSection?: ProjectSettingsSectionId
	onClose(): void
}) {
	const sections = [...PROJECT_SETTINGS_SECTIONS].sort((a, b) => a.order - b.order)
	const [id, setId] = useState<ProjectSettingsSectionId>(
		initialSection ?? sections[0]?.id ?? 'usage',
	)
	const section = sections.find((s) => s.id === id) ?? sections[0]
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup className="dialog-popup project-settings-dialog" data-project-settings>
						<Dialog.Title className="project-settings-title">Project settings</Dialog.Title>
						<div className="project-settings-body">
							<nav aria-label="Project settings sections" className="project-settings-nav">
								{sections.map((item) => (
									<button
										key={item.id}
										type="button"
										data-section={item.id}
										aria-current={item.id === id ? 'page' : undefined}
										onClick={() => setId(item.id)}
									>
										{item.label}
									</button>
								))}
							</nav>
							<div className="project-settings-content" data-section-content={id}>
								{section && <section.Component projectId={projectId} close={onClose} />}
							</div>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** Mounted once in the app: shows the dialog for whatever `openProjectSettings` asked for. */
export function ProjectSettingsHost() {
	const [request, setRequest] = useState<ProjectSettingsRequest>()
	useEffect(() => subscribeProjectSettings(setRequest), [])
	// A page-level event, so an end-to-end run can open the dialog without the menu that will own this.
	useEffect(() => {
		const open = (event: Event) => {
			const detail = (event as CustomEvent<{ projectId?: unknown; section?: unknown }>).detail
			if (typeof detail?.projectId === 'string')
				setRequest({
					projectId: detail.projectId,
					...(typeof detail.section === 'string'
						? { section: detail.section as ProjectSettingsSectionId }
						: {}),
				})
		}
		window.addEventListener('namzu:project-settings', open)
		return () => window.removeEventListener('namzu:project-settings', open)
	}, [])
	if (!request) return null
	return (
		<ProjectSettingsDialog
			key={request.projectId}
			projectId={request.projectId}
			{...(request.section ? { initialSection: request.section } : {})}
			onClose={closeProjectSettings}
		/>
	)
}
