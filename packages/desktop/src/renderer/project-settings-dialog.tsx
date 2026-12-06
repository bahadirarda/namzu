import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useState } from 'react'
import { onProjectSettingsRequest } from './project-settings-open.js'
import {
	PROJECT_SETTINGS_SECTIONS,
	type ProjectSettingsSectionId,
	sectionById,
} from './project-settings-sections.js'
import './project-settings-dialog.css'

/** Project settings: a settings-style dialog with the section list on the left. */
export function ProjectSettingsDialog({
	projectId,
	initialSection,
	onClose,
	openConversation,
}: {
	projectId: string
	initialSection?: ProjectSettingsSectionId
	onClose(): void
	openConversation?(sessionId: string): void
}) {
	const [active, setActive] = useState(sectionById(initialSection).id)
	const section = sectionById(active)
	const Body = section.Component
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup className="dialog-popup project-settings" data-project-settings>
						<nav className="project-settings-nav" aria-label="Project settings sections">
							<Dialog.Title className="project-settings-title">Project settings</Dialog.Title>
							{PROJECT_SETTINGS_SECTIONS.map((item) => (
								<button
									key={item.id}
									type="button"
									className="project-settings-nav-item"
									data-active={item.id === section.id || undefined}
									aria-current={item.id === section.id ? 'page' : undefined}
									onClick={() => setActive(item.id)}
								>
									{item.label}
								</button>
							))}
						</nav>
						<div className="project-settings-body">
							<h2 className="project-settings-heading">{section.label}</h2>
							<Body projectId={projectId} close={onClose} openConversation={openConversation} />
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** Mounted once by the app: opens the dialog when anything calls `openProjectSettings`. */
export function ProjectSettingsHost({
	openConversation,
}: {
	openConversation?(sessionId: string): void
}) {
	const [request, setRequest] = useState<{
		projectId: string
		section?: ProjectSettingsSectionId
	}>()
	useEffect(() => onProjectSettingsRequest((next) => setRequest(next)), [])
	if (!request) return null
	return (
		<ProjectSettingsDialog
			key={`${request.projectId}:${request.section ?? ''}`}
			projectId={request.projectId}
			initialSection={request.section}
			onClose={() => setRequest(undefined)}
			openConversation={openConversation}
		/>
	)
}
