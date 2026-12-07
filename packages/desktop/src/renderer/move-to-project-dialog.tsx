import { Dialog } from '@base-ui/react/dialog'
import { LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { MOVE_STAYS_BEHIND, movePickerIntro } from '../shared/move-conversation.js'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import { CheckIcon, FolderIcon, SearchIcon, XIcon } from './icons.js'
import {
	currentPlace,
	moveChoices,
	noProjectOffered,
	placeName,
	sharedProjectId,
} from './move-to-project-model.js'
import { Button } from './ui/button.js'
import { Input } from './ui/input.js'
import './move-to-project-dialog.css'

/**
 * Move to project. Step one picks the project (or "Don’t work in a project"); step two, unless the
 * person asked not to be asked, says what stays behind. The move itself is the caller's: this only
 * answers which project, and whether to stop asking.
 */
export function MoveToProjectDialog({
	rows,
	projects,
	confirmBefore,
	onMove,
	onClose,
	returnFocus,
}: {
	rows: readonly ConversationView[]
	projects: readonly ProjectView[]
	/** The setting "Confirm before moving conversations". */
	confirmBefore: boolean
	/** Moves the rows; `stopAsking` is the checked box on the confirmation. */
	onMove: (project: ProjectView | 'none', stopAsking: boolean) => Promise<void>
	onClose: () => void
	returnFocus?: () => HTMLElement | null
}) {
	const [query, setQuery] = useState('')
	const [chosen, setChosen] = useState<ProjectView | 'none' | undefined>()
	const [stopAsking, setStopAsking] = useState(false)
	const [moving, setMoving] = useState(false)
	const choices = moveChoices(projects, rows, query)
	const none = noProjectOffered(projects, rows)
	const here = currentPlace(projects, rows)
	const sameFolder = sharedProjectId(rows)
	const run = async (project: ProjectView | 'none', stop: boolean) => {
		setMoving(true)
		try {
			await onMove(project, stop)
		} finally {
			setMoving(false)
		}
	}
	const pick = (project: ProjectView | 'none') => {
		if (moving) return
		if (confirmBefore) setChosen(project)
		else void run(project, false)
	}
	const count = rows.length
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !moving) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup move-dialog"
						data-move-dialog={chosen ? 'confirm' : 'pick'}
						finalFocus={returnFocus ? () => returnFocus() ?? true : undefined}
					>
						<Dialog.Title className="dialog-title">
							{count > 1 ? `Move ${count} conversations to a project` : 'Move to project'}
						</Dialog.Title>
						{chosen ? (
							<>
								<Dialog.Description className="dialog-body">
									{count > 1
										? `Move ${count} conversations to ${chosen === 'none' ? 'No project' : placeName(chosen)}?`
										: `Move this conversation to ${chosen === 'none' ? 'No project' : placeName(chosen)}?`}{' '}
									What stays behind:
								</Dialog.Description>
								<ul className="move-stays">
									{MOVE_STAYS_BEHIND.map((line) => (
										<li key={line}>{line}</li>
									))}
								</ul>
								<label className="move-ask">
									<input
										type="checkbox"
										checked={stopAsking}
										disabled={moving}
										onChange={(event) => setStopAsking(event.target.checked)}
									/>
									<span>Don’t ask again</span>
								</label>
								<div className="dialog-actions">
									<Button variant="outline" disabled={moving} onClick={() => setChosen(undefined)}>
										Back
									</Button>
									<Button disabled={moving} onClick={() => void run(chosen, stopAsking)}>
										{moving && (
											<LoaderCircle
												aria-hidden="true"
												className="animate-spin motion-reduce:animate-none"
											/>
										)}
										Move
									</Button>
								</div>
							</>
						) : (
							<>
								<Dialog.Description className="dialog-body">
									{movePickerIntro(count, here)}
								</Dialog.Description>
								<div className="move-search">
									<SearchIcon aria-hidden="true" />
									<Input
										nativeInput
										unstyled
										type="search"
										aria-label="Search projects"
										placeholder="Search projects"
										value={query}
										onChange={(event) => setQuery(event.target.value)}
									/>
								</div>
								<ul className="move-list" aria-label="Available projects">
									{none && (
										<li>
											<button
												type="button"
												className="move-row"
												data-move-none=""
												onClick={() => pick('none')}
											>
												<XIcon aria-hidden="true" />
												<span className="move-name">Don’t work in a project</span>
											</button>
										</li>
									)}
									{choices.map(({ project, reason }) => (
										<li key={project.id}>
											<button
												type="button"
												className="move-row"
												aria-label={project.name}
												disabled={reason !== undefined}
												data-project-id={project.id}
												onClick={() => pick(project)}
											>
												<FolderIcon aria-hidden="true" />
												<span className="move-name">
													<span className="move-title" title={project.path}>
														{project.name}
													</span>
													{reason && <small>{reason}</small>}
												</span>
												{sameFolder === project.id && <CheckIcon aria-hidden="true" />}
											</button>
										</li>
									))}
								</ul>
								{choices.length === 0 && !none && (
									<p className="move-empty">
										{query.trim() ? 'No matching projects.' : 'There is no other project.'}
									</p>
								)}
								<div className="dialog-actions">
									<Button variant="outline" onClick={onClose}>
										Cancel
									</Button>
								</div>
							</>
						)}
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
