import { useCallback, useEffect, useState } from 'react'
import type { ProjectAccessView } from '../shared/project-usage-protocol.js'
import type { ProjectView } from '../shared/protocol.js'
import { FolderIcon, FolderPlusIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import {
	GIVE_ACCESS_LABEL,
	NO_FOLDER_CARD_TEXT,
	folderChip,
	showNoFolderCard,
} from './project-folder-strip-model.js'
import './project-folder-strip.css'
import { Button } from './ui/button.js'

/**
 * The project's folder on its home screen: a chip that names the folder (or says there is none)
 * and, for a project with no folder yet, the card that says what works without one. "Give access
 * to a folder" opens the same add-folder step as Project settings, Environment; the consent flow
 * of its own comes with the next phase.
 */
export function ProjectFolderStrip({
	project,
	onOpenSettings,
}: {
	project: Pick<ProjectView, 'id' | 'path' | 'folderless'>
	/** Opens Project settings, Environment, from the chip. */
	onOpenSettings?: () => void
}) {
	const [access, setAccess] = useState<ProjectAccessView>()
	const [failure, setFailure] = useState('')
	const [busy, setBusy] = useState(false)
	const projectId = project.id
	useEffect(() => {
		let live = true
		setAccess(undefined)
		setFailure('')
		const api = typeof window === 'undefined' ? undefined : window.namzu
		api
			?.projectAccess?.(projectId)
			.then((value) => live && setAccess(value))
			.catch(() => undefined)
		return () => {
			live = false
		}
	}, [projectId])
	const give = useCallback(async () => {
		const api = typeof window === 'undefined' ? undefined : window.namzu
		if (busy || !api?.addProjectFolder) return
		setBusy(true)
		setFailure('')
		try {
			const next = await api.addProjectFolder(projectId)
			if (next) setAccess(next)
		} catch (error) {
			setFailure(plainErrorText(error, 'add that folder'))
		} finally {
			setBusy(false)
		}
	}, [busy, projectId])
	const chip = folderChip(project, access)
	const card = showNoFolderCard(project, access)
	return (
		<div className="project-folder-strip" data-project-folder-strip>
			<button
				type="button"
				className="project-folder-chip"
				data-empty={chip.empty || undefined}
				title={chip.title}
				onClick={onOpenSettings}
			>
				<FolderIcon aria-hidden="true" />
				<span className="project-folder-chip-label">{chip.label}</span>
			</button>
			{card && (
				<section className="project-folder-card" aria-label="Folders" data-no-folder-card>
					<p>{NO_FOLDER_CARD_TEXT}</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void give()}
					>
						<FolderPlusIcon aria-hidden="true" />
						{GIVE_ACCESS_LABEL}
					</Button>
					{failure && (
						<p className="project-folder-failure" role="alert">
							{failure}
						</p>
					)}
				</section>
			)}
		</div>
	)
}
