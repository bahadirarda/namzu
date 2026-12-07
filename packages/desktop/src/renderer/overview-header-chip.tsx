import type { ProjectView } from '../shared/protocol.js'
import { FolderIcon } from './icons.js'
import { useProjectAccess } from './project-access-store.js'
import { folderChip } from './project-folder-strip-model.js'
import './project-folder-strip.css'

/** The folder chip beside an Overview's name: "2 folders", or a dashed "No folder yet". It opens the Context tab. */
export function OverviewHeaderChip({
	project,
	onOpen,
}: {
	project: Pick<ProjectView, 'id' | 'path' | 'folderless'>
	onOpen: () => void
}) {
	const access = useProjectAccess(project.id)
	const chip = folderChip(project, access)
	return (
		<button
			type="button"
			className="project-folder-chip overview-header-chip"
			data-empty={chip.empty || undefined}
			data-overview-folder-chip
			title={chip.empty ? 'Give access to a folder' : chip.title}
			onClick={onOpen}
		>
			<FolderIcon aria-hidden="true" />
			<span className="project-folder-chip-label">{chip.label}</span>
		</button>
	)
}
