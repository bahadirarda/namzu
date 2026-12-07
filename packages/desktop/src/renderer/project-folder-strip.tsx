import type { ProjectView } from '../shared/protocol.js'
import { useGiveFolderAccess } from './give-folder-access.js'
import { FolderIcon, FolderPlusIcon } from './icons.js'
import { useProjectAccess } from './project-access-store.js'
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
 * to a folder" opens the folder dialog and then the consent; the chip of a project with no folder
 * does the same, and the chip of one with folders opens Project settings, Environment.
 */
export function ProjectFolderStrip({
	project,
	onOpenSettings,
}: {
	project: Pick<ProjectView, 'id' | 'path' | 'folderless' | 'name'>
	/** Opens Project settings, Environment, from the chip. */
	onOpenSettings?: () => void
}) {
	const access = useProjectAccess(project.id)
	const give = useGiveFolderAccess({ projectId: project.id, projectName: project.name })
	const chip = folderChip(project, access)
	const card = showNoFolderCard(project, access)
	return (
		<div className="project-folder-strip" data-project-folder-strip>
			<button
				type="button"
				className="project-folder-chip"
				data-empty={chip.empty || undefined}
				title={chip.empty ? GIVE_ACCESS_LABEL : chip.title}
				onClick={chip.empty ? () => void give.start() : onOpenSettings}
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
						disabled={give.busy}
						onClick={() => void give.start()}
					>
						<FolderPlusIcon aria-hidden="true" />
						{GIVE_ACCESS_LABEL}
					</Button>
				</section>
			)}
			{give.failure && (
				<p className="project-folder-failure" role="alert">
					{give.failure}
				</p>
			)}
			{give.dialog}
		</div>
	)
}
