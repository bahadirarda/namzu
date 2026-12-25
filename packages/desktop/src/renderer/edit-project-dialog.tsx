import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import { FolderIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { openProjectSettings } from './project-settings-open.js'
import { Button } from './ui/button.js'

type EditProjectApi = Pick<DesktopApi, 'saveProject'>

/** The wording of the dialog, in one place so the test reads what the person reads. */
export const EDIT_PROJECT_COPY = {
	title: 'Edit project',
	namePlaceholder: 'Project name',
	// The folder list moved to Project settings, Environment. These two stay only until the test
	// that reads them is rewritten.
	foldersLabel: 'Source folders',
	add: 'Add folder',
	remove: 'Remove local project',
	saveFailed: 'Failed to save project',
	nameWithFolder: 'The folder is renamed too. Leave the name empty to show the folder name.',
	nameOnly:
		'This folder is yours, so it keeps its name. Only the name in Namzu changes. Leave the name empty to show the folder name.',
	nameFolderless: 'Only the name in Namzu changes.',
	folders: 'The folders this project can use are in Project settings, Environment.',
	openFolders: 'Open Environment',
	saveNameFirst: 'Save or cancel the new name first.',
} as const

/** Edit project: its name. Folders are given and taken away in Project settings, Environment. */
export function EditProjectDialog({
	project,
	api,
	onClose,
	onSaved,
	onRemove,
	returnFocus,
}: {
	project: ProjectView
	api: EditProjectApi
	onClose: () => void
	onSaved: (project: ProjectView, note?: string) => void
	/** "Remove local project": the app asks its usual question; this dialog gets out of the way. */
	onRemove: (project: ProjectView) => void
	returnFocus: () => HTMLElement | null
}) {
	const [name, setName] = useState(project.name)
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	const field = useRef<HTMLInputElement>(null)
	const inFlight = useRef(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	const dirty = name.trim() !== project.name.trim()
	const canSave = !pending && dirty

	const save = async () => {
		if (inFlight.current || !canSave || !api.saveProject) return
		inFlight.current = true
		setPending(true)
		setError('')
		try {
			const result = await api.saveProject(project.id, { name: name.trim() })
			onSaved(result.project, result.note)
			if (mounted.current) onClose()
		} catch (failure) {
			if (mounted.current)
				setError(plainErrorText(failure, EDIT_PROJECT_COPY.saveFailed.toLowerCase()))
		} finally {
			inFlight.current = false
			if (mounted.current) setPending(false)
		}
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !inFlight.current) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						initialFocus={field}
						finalFocus={returnFocus}
						className="dialog-popup max-w-lg"
						aria-label={EDIT_PROJECT_COPY.title}
					>
						<form
							onSubmit={(event) => {
								event.preventDefault()
								void save()
							}}
						>
							<Dialog.Title className="dialog-title">{EDIT_PROJECT_COPY.title}</Dialog.Title>
							<div className="relative mt-4">
								<FolderIcon
									aria-hidden="true"
									className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
								/>
								<input
									ref={field}
									type="text"
									aria-label="Project name"
									placeholder={EDIT_PROJECT_COPY.namePlaceholder}
									className="h-9 w-full rounded-lg border border-input bg-background pr-3 pl-9 text-sm outline-hidden"
									value={name}
									maxLength={80}
									disabled={pending}
									autoComplete="off"
									spellCheck={false}
									onChange={(event) => setName(event.target.value)}
								/>
							</div>
							<p className="mt-2 text-xs text-muted-foreground">
								{project.folderless
									? EDIT_PROJECT_COPY.nameFolderless
									: project.folderIsNamzus
										? EDIT_PROJECT_COPY.nameWithFolder
										: EDIT_PROJECT_COPY.nameOnly}
							</p>
							<p className="mt-4 text-sm text-muted-foreground">{EDIT_PROJECT_COPY.folders}</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-2"
								disabled={pending || dirty}
								title={dirty ? EDIT_PROJECT_COPY.saveNameFirst : undefined}
								onClick={() => {
									onClose()
									openProjectSettings(project.id, 'environment')
								}}
							>
								<FolderIcon />
								{EDIT_PROJECT_COPY.openFolders}
							</Button>
							{error && (
								<p role="alert" className="mt-3 text-sm text-destructive-foreground">
									{error}
								</p>
							)}
							<div className="dialog-actions">
								<Button
									type="button"
									variant="destructive-outline"
									className="mr-auto"
									disabled={pending}
									onClick={() => onRemove(project)}
								>
									{EDIT_PROJECT_COPY.remove}
								</Button>
								<Button type="button" variant="outline" disabled={pending} onClick={onClose}>
									Cancel
								</Button>
								<Button type="submit" disabled={!canSave}>
									{pending ? 'Saving…' : 'Save'}
								</Button>
							</div>
						</form>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
