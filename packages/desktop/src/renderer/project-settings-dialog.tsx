import { Dialog } from '@base-ui/react/dialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { XIcon } from './icons.js'
import { onProjectSettingsRequest } from './project-settings-open.js'
import {
	PROJECT_SETTINGS_SECTIONS,
	type ProjectSettingsSectionId,
	sectionById,
} from './project-settings-sections.js'
import { expectHandBack, projectRowButton } from './row-focus.js'
import { useDiscardGuard } from './settings-dialog.js'
import { Button } from './ui/button.js'
import './settings-page.css'
import './project-settings-dialog.css'

/** Project settings: the frame of the app's Settings, with the project's own sections on the left. */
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
	// A field saves when it loses focus; closing with Escape or a click outside would unmount it
	// first, so the focused field is released before the dialog goes.
	const saves = useRef(new Set<Promise<boolean>>())
	const track = useCallback((save: Promise<boolean>) => {
		saves.current.add(save)
		void save.finally(() => saves.current.delete(save))
	}, [])
	const { popup, guard, question } = useDiscardGuard(() =>
		saves.current.size === 0
			? undefined
			: Promise.all(saves.current).then((kept) => kept.every(Boolean)),
	)
	const requestClose = () => void guard(onClose)
	// Closed from the keyboard, the dialog gives it back to the project's row, which raises no card.
	useEffect(() => () => expectHandBack(projectRowButton(projectId)), [projectId])
	return (
		<Dialog.Root open onOpenChange={(open) => !open && requestClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="settings-dialog-scrim" />
				<Dialog.Viewport className="settings-dialog-viewport">
					<Dialog.Popup
						ref={popup}
						className="settings-dialog project-settings"
						aria-modal="true"
						data-project-settings
					>
						<header className="settings-dialog-title">
							<Dialog.Title>Project settings</Dialog.Title>
							<Dialog.Close
								className="settings-dialog-close"
								aria-label="Close project settings"
								render={<Button variant="ghost-muted" size="icon-xs" />}
							>
								<XIcon aria-hidden="true" />
							</Dialog.Close>
						</header>
						<div className="settings-dialog-body">
							<aside className="settings-dialog-nav">
								<div className="settings-sidebar-content">
									<nav
										className="settings-sidebar-navigation"
										aria-label="Project settings sections"
									>
										<div className="settings-nav-group">
											{PROJECT_SETTINGS_SECTIONS.map((item) => (
												<button
													key={item.id}
													type="button"
													aria-current={item.id === section.id ? 'page' : undefined}
													onClick={() => setActive(item.id)}
												>
													<span>{item.label}</span>
												</button>
											))}
										</div>
									</nav>
								</div>
							</aside>
							<div key={section.id} className="settings-page">
								<div className="settings-page-content project-settings-body">
									<header className="settings-page-header">
										<h2>{section.label}</h2>
									</header>
									<div className="settings-section">
										<Body
											projectId={projectId}
											close={requestClose}
											track={track}
											openConversation={openConversation}
										/>
									</div>
								</div>
							</div>
						</div>
						{question}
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
