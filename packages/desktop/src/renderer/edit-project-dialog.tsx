import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import {
	PROJECT_ROOT_PICK_TITLE,
	type ProjectFoldersView,
	sameFolder,
} from '../shared/project-folders-protocol.js'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import {
	type EditProjectDraft,
	addFolders,
	draftFromView,
	folderLabel,
	isDirty,
	makePrimary,
	removeFolder,
} from './edit-project-model.js'
import { FolderIcon, PlusIcon, XIcon } from './icons.js'
import { plainErrorText } from './plain-error.js'
import { publishProjectAccess } from './project-access-store.js'
import { Button } from './ui/button.js'

type EditProjectApi = Pick<
	DesktopApi,
	'projectFolders' | 'saveProject' | 'pickFolder' | 'projectAccess'
>

const insensitive = (): boolean =>
	typeof navigator !== 'undefined' && /Win|Mac/.test(navigator.platform)

/** The wording of the dialog, in one place so the test reads what the person reads. */
export const EDIT_PROJECT_COPY = {
	title: 'Edit project',
	namePlaceholder: 'Project name',
	foldersLabel: 'Source folders',
	empty: 'Add folders Namzu can read and edit',
	add: 'Add folder',
	primary: 'Primary',
	makePrimary: 'Make primary',
	remove: 'Remove local project',
	saveFailed: 'Failed to save project',
	partial: 'Folder changes were saved; the project name was not.',
	nameWithFolder: 'The folder is renamed too. Leave the name empty to show the folder name.',
	nameOnly:
		'This folder is yours, so it keeps its name. Only the name in Namzu changes. Leave the name empty to show the folder name.',
	scope:
		'Folders you add are read and edited by new conversations. A folder you remove is taken away from open conversations too, and work set to run in it stops.',
} as const

/** Edit project: the name and the folders the project works with. The first folder is the primary. */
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
	const [view, setView] = useState<ProjectFoldersView>()
	const [original, setOriginal] = useState<EditProjectDraft>()
	const [draft, setDraft] = useState<EditProjectDraft>({
		name: project.name,
		folders: [project.path],
	})
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	const [notice, setNotice] = useState<string[]>([])
	const field = useRef<HTMLInputElement>(null)
	const inFlight = useRef(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	useEffect(() => {
		let live = true
		void (async () => {
			try {
				const loaded = (await api.projectFolders?.(project.id)) ?? {
					root: project.path,
					primary: project.path,
					extra: [],
				}
				if (!live) return
				const start = draftFromView(project.name, loaded)
				setView(loaded)
				setOriginal(start)
				setDraft(start)
			} catch (failure) {
				if (live) setError(plainErrorText(failure, 'read the project’s folders'))
			}
		})()
		return () => {
			live = false
		}
	}, [api, project.id, project.name, project.path])
	const root = view?.root ?? project.path
	const dirty = original ? isDirty(draft, original) : false
	const canSave = !pending && Boolean(view) && dirty

	const add = async () => {
		if (!api.pickFolder || pending) return
		setError('')
		try {
			const picked = await api.pickFolder({ title: PROJECT_ROOT_PICK_TITLE, multiple: true })
			if (!mounted.current || picked.length === 0) return
			const result = addFolders(draft, picked, insensitive())
			setDraft(result.draft)
			setNotice(result.problems)
		} catch (failure) {
			if (mounted.current) setError(plainErrorText(failure, 'add the folder'))
		}
	}
	const save = async () => {
		if (inFlight.current || !canSave || !api.saveProject) return
		inFlight.current = true
		setPending(true)
		setError('')
		try {
			const result = await api.saveProject(project.id, {
				name: draft.name.trim(),
				folders: draft.folders,
			})
			onSaved(result.project, result.note)
			if (mounted.current) onClose()
		} catch (failure) {
			if (mounted.current)
				setError(plainErrorText(failure, EDIT_PROJECT_COPY.saveFailed.toLowerCase()))
		} finally {
			// Folders are saved before the name, so the list is read again after a refusal too.
			void api
				.projectAccess?.(project.id)
				.then((access) => publishProjectAccess(project.id, access))
				.catch(() => undefined)
			inFlight.current = false
			if (mounted.current) setPending(false)
		}
	}
	const primary = draft.folders[0]
	const rootIsPrimary = primary !== undefined && sameFolder(primary, root, insensitive())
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
									value={draft.name}
									maxLength={80}
									disabled={pending}
									autoComplete="off"
									spellCheck={false}
									onChange={(event) => setDraft({ ...draft, name: event.target.value })}
								/>
							</div>
							<p className="mt-2 text-xs text-muted-foreground">
								{project.folderIsNamzus
									? EDIT_PROJECT_COPY.nameWithFolder
									: EDIT_PROJECT_COPY.nameOnly}
							</p>
							<div className="mt-5 text-sm font-medium">{EDIT_PROJECT_COPY.foldersLabel}</div>
							<ul
								aria-label={EDIT_PROJECT_COPY.foldersLabel}
								className="mt-2 flex max-h-64 list-none flex-col gap-1 overflow-y-auto p-0"
							>
								{draft.folders.length === 0 && (
									<li className="rounded-lg border border-dashed border-input px-3 py-3 text-sm text-muted-foreground">
										{EDIT_PROJECT_COPY.empty}
									</li>
								)}
								{draft.folders.map((folder, index) => {
									const isRoot = sameFolder(folder, root, insensitive())
									return (
										<li
											key={folder}
											data-folder={folder}
											className="flex min-w-0 items-center gap-2 rounded-lg border border-input px-3 py-2"
										>
											<FolderIcon
												aria-hidden="true"
												className="size-4 shrink-0 text-muted-foreground"
											/>
											<span className="min-w-0 flex-1">
												<span className="block truncate text-sm">{folderLabel(folder)}</span>
												<span
													className="block truncate text-xs text-muted-foreground"
													title={folder}
												>
													{folder}
												</span>
											</span>
											{index === 0 ? (
												<span className="shrink-0 rounded-md bg-accent px-2 py-0.5 text-xs">
													{EDIT_PROJECT_COPY.primary}
												</span>
											) : (
												<Button
													type="button"
													variant="outline"
													size="xs"
													disabled={pending}
													onClick={() => {
														setNotice([])
														setDraft(makePrimary(draft, folder))
													}}
												>
													{EDIT_PROJECT_COPY.makePrimary}
												</Button>
											)}
											<Button
												type="button"
												variant="ghost-muted"
												size="icon-xs"
												aria-label={`Remove ${folderLabel(folder)}`}
												title={
													isRoot
														? 'The project folder stays. Remove the project to take it away.'
														: undefined
												}
												disabled={pending || isRoot}
												onClick={() => {
													setNotice([])
													setDraft(removeFolder(draft, folder, root, insensitive()))
												}}
											>
												<XIcon />
											</Button>
										</li>
									)
								})}
							</ul>
							{notice.length > 0 && (
								<output className="mt-2 block text-xs text-muted-foreground">
									{notice.map((line) => (
										<span key={line} className="block">
											{line}
										</span>
									))}
								</output>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-2"
								disabled={pending || !api.pickFolder || draft.folders.length >= 16}
								onClick={() => void add()}
							>
								<PlusIcon />
								{EDIT_PROJECT_COPY.add}
							</Button>
							<p className="mt-3 text-xs text-muted-foreground">
								{rootIsPrimary || !primary
									? EDIT_PROJECT_COPY.scope
									: `${EDIT_PROJECT_COPY.scope} New conversations still start in ${folderLabel(root)}, where the project keeps them.`}
							</p>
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
