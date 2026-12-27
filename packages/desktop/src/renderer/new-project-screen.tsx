import { Dialog } from '@base-ui/react/dialog'
import {
	type DragEvent,
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from 'react'
import {
	NEW_PROJECT_BRIEF_LIMIT,
	NEW_PROJECT_FOLDER_LIMIT,
	NEW_PROJECT_NAME_EXAMPLE,
	NEW_PROJECT_NAME_LIMIT,
	type NewProjectInput,
	type ProjectFolderChoice,
	canCreateProject,
	newProjectBriefProblem,
	newProjectNameProblem,
} from '../shared/new-project-form.js'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import { GrantFolderDialog } from './give-folder-access.js'
import { FolderIcon, FolderPlusIcon, PlusIcon, XIcon } from './icons.js'
import './new-project-screen.css'
import { plainErrorText } from './plain-error.js'
import { ProjectIconPicker } from './project-icon-picker.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'

/** What the screen needs from the app: the two calls it makes and the way back. */
export interface NewProjectScreenProps {
	/** Creates the project; a rejection is shown under the form and the form stays as it was. */
	onCreate: (input: NewProjectInput) => Promise<void>
	onCancel: () => void
	/** Opens the folder picker, or takes a dropped folder; null when the person cancels. */
	pickFolder?: (dropped?: File) => Promise<ProjectFolderChoice | null>
	/**
	 * The form puts here what "Choose another folder" does in the trust question over it: the
	 * picker opens, and the folder chosen takes the place of the one the project would work in.
	 */
	anotherFolder?: { current: (() => void) | undefined }
}

/** A name left blank shows nothing until the person has touched the field or tried to create. */
export function nameMessage(name: string, touched: boolean): string | undefined {
	if (!touched) return undefined
	return newProjectNameProblem(name)
}

/** Whether a drag carries files, so the folder box lights up for a file manager drag only. */
export function dragCarriesFiles(types: readonly string[] | undefined): boolean {
	return !!types && Array.from(types).includes('Files')
}

/** The folders of the form: the ones added, and the ones still waiting for the person's yes. */
export interface FormFolders {
	/** The project works in the first; it is given the others. */
	added: readonly ProjectFolderChoice[]
	asking: readonly ProjectFolderChoice[]
}

/**
 * What choosing one more folder does: the first is simply taken (its own trust question comes on
 * Create), every further one waits for consent, and some cannot be an extra folder at all.
 */
export function chooseFormFolder(
	folders: FormFolders,
	choice: ProjectFolderChoice,
): { folders: FormFolders; problem?: string } {
	const all = [...folders.added, ...folders.asking]
	if (all.some((item) => item.path === choice.path))
		return { folders, problem: `“${choice.name}” is already chosen.` }
	if (all.length === 0) return { folders: { added: [choice], asking: [] } }
	if (choice.broad)
		return {
			folders,
			problem: `“${choice.name}” is too broad to use without asking. Choose a folder for this work.`,
		}
	if (all.length >= NEW_PROJECT_FOLDER_LIMIT)
		return {
			folders,
			problem: `A new project takes ${NEW_PROJECT_FOLDER_LIMIT} folders. Give it more in its settings.`,
		}
	return { folders: { added: folders.added, asking: [...folders.asking, choice] } }
}

/** Another folder in place of the one the project works in; the further ones stay. */
export function replaceMainFolder(folders: FormFolders, choice: ProjectFolderChoice): FormFolders {
	const other = (item: ProjectFolderChoice) => item.path !== choice.path
	return {
		added: [choice, ...folders.added.slice(1).filter(other)],
		asking: folders.asking.filter(other),
	}
}

/**
 * The new-project dialog, over whatever is in front: Escape and Cancel close it and leave that as
 * it was. A press outside does nothing, so a stray click cannot drop what was typed.
 */
export function NewProjectScreen(props: NewProjectScreenProps) {
	const field = useRef<HTMLInputElement>(null)
	const busy = useRef(false)
	return (
		<Dialog.Root
			open
			onOpenChange={(open, details) => {
				if (!open && details.reason !== 'outside-press' && !busy.current) props.onCancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup new-project-dialog"
						aria-labelledby="new-project-heading"
						initialFocus={field}
					>
						<NewProjectForm {...props} nameField={field} inFlight={busy} />
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** What the dialog holds. */
export function NewProjectForm({
	onCreate,
	onCancel,
	pickFolder,
	anotherFolder,
	nameField,
	inFlight,
}: NewProjectScreenProps & {
	nameField?: RefObject<HTMLInputElement | null>
	/** True while the project is being made: the dialog stays open meanwhile. */
	inFlight?: { current: boolean }
}) {
	const [name, setName] = useState('')
	const [brief, setBrief] = useState('')
	const [folders, setFolders] = useState<FormFolders>({ added: [], asking: [] })
	// Several dropped folders are taken one after another, each on top of the last.
	const latestFolders = useRef(folders)
	const putFolders = (next: FormFolders) => {
		latestFolders.current = next
		setFolders(next)
	}
	const [icon, setIcon] = useState<ProjectIcon | undefined>()
	const [touched, setTouched] = useState(false)
	const [busy, setBusy] = useState(false)
	const [failure, setFailure] = useState('')
	const [folderFailure, setFolderFailure] = useState('')
	const [dragging, setDragging] = useState(false)
	useUnsavedWork(
		name.trim() !== '' ||
			brief.trim() !== '' ||
			folders.added.length > 0 ||
			folders.asking.length > 0 ||
			icon !== undefined,
		'A new project that hasn’t been created',
	)
	const own = useRef(false)
	const sending = inFlight ?? own
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])

	const nameProblem = nameMessage(name, touched)
	const briefProblem = newProjectBriefProblem(brief)
	const ready = canCreateProject(name, busy) && !briefProblem
	const submit = async () => {
		setTouched(true)
		if (sending.current || !canCreateProject(name) || briefProblem) return
		sending.current = true
		setBusy(true)
		setFailure('')
		try {
			await onCreate({
				name: name.trim(),
				brief: brief.trim() || undefined,
				folders: folders.added.length > 0 ? folders.added.map((item) => item.path) : undefined,
				icon,
			})
		} catch (error) {
			if (mounted.current) setFailure(plainErrorText(error, 'create the project'))
		} finally {
			sending.current = false
			if (mounted.current) setBusy(false)
		}
	}
	const choose = async (dropped?: File) => {
		if (!pickFolder) return
		setFolderFailure('')
		try {
			const chosen = await pickFolder(dropped)
			if (!chosen || !mounted.current) return
			const next = chooseFormFolder(latestFolders.current, chosen)
			putFolders(next.folders)
			if (next.problem) setFolderFailure(next.problem)
		} catch (error) {
			if (mounted.current) setFolderFailure(plainErrorText(error, 'add the folder'))
		}
	}
	const chooseAnother = async () => {
		if (!pickFolder) return
		setFolderFailure('')
		try {
			const chosen = await pickFolder()
			if (chosen && mounted.current) putFolders(replaceMainFolder(latestFolders.current, chosen))
		} catch (error) {
			if (mounted.current) setFolderFailure(plainErrorText(error, 'add the folder'))
		}
	}
	useEffect(() => {
		if (!anotherFolder) return
		anotherFolder.current = () => void chooseAnother()
		return () => {
			anotherFolder.current = undefined
		}
	})
	const onDrop = (event: DragEvent<HTMLElement>) => {
		event.preventDefault()
		setDragging(false)
		// The files are read before the first wait: the drop's data does not outlive the event.
		const files = Array.from(event.dataTransfer.files)
		void (async () => {
			for (const file of files) await choose(file)
		})()
	}
	const asked = folders.asking[0]
	const onNameKey = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
		event.preventDefault()
		void submit()
	}

	return (
		<>
			<form
				className="new-project-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault()
					void submit()
				}}
			>
				<h2 id="new-project-heading" className="dialog-title">
					New project
				</h2>

				<div className="new-project-field">
					<label htmlFor="new-project-name">Project name</label>
					<div className="new-project-input" data-invalid={nameProblem ? '' : undefined}>
						<ProjectIconPicker
							icon={icon}
							kind={folders.added.length > 0 ? 'folder' : 'project'}
							onChange={setIcon}
						/>
						<input
							id="new-project-name"
							ref={nameField}
							value={name}
							maxLength={NEW_PROJECT_NAME_LIMIT * 2}
							placeholder={NEW_PROJECT_NAME_EXAMPLE}
							autoComplete="off"
							spellCheck={false}
							aria-invalid={nameProblem ? true : undefined}
							aria-describedby={nameProblem ? 'new-project-name-problem' : undefined}
							onChange={(event) => setName(event.target.value)}
							onBlur={() => setTouched(name.length > 0)}
							onKeyDown={onNameKey}
						/>
					</div>
					{nameProblem && (
						<p id="new-project-name-problem" className="new-project-problem" role="alert">
							{nameProblem}
						</p>
					)}
				</div>

				<div className="new-project-field">
					<label htmlFor="new-project-brief">Goal</label>
					<textarea
						id="new-project-brief"
						className="new-project-brief"
						rows={4}
						value={brief}
						maxLength={NEW_PROJECT_BRIEF_LIMIT + 200}
						placeholder="Describe the work, or how you want Namzu to help. Every conversation in the project reads it."
						aria-invalid={briefProblem ? true : undefined}
						onChange={(event) => setBrief(event.target.value)}
					/>
					{briefProblem && (
						<p className="new-project-problem" role="alert">
							{briefProblem}
						</p>
					)}
				</div>

				<div className="new-project-field">
					<span className="new-project-label" id="new-project-folders-label">
						Source folders
					</span>
					<section
						className="new-project-folders"
						aria-labelledby="new-project-folders-label"
						data-dragging={dragging ? '' : undefined}
						onDragOver={(event) => {
							if (!pickFolder || !dragCarriesFiles(event.dataTransfer.types)) return
							event.preventDefault()
							setDragging(true)
						}}
						onDragLeave={() => setDragging(false)}
						onDrop={onDrop}
					>
						{folders.added.length > 0 ? (
							<ul className="new-project-chips" aria-label="Chosen folders">
								{folders.added.map((folder, index) => (
									<li key={folder.path} className="new-project-chip" title={folder.path}>
										<FolderIcon aria-hidden="true" />
										<span className="new-project-chip-name">{folder.name}</span>
										<span className="new-project-chip-path">{folder.path}</span>
										{index === 0 && folders.added.length > 1 && (
											<span className="new-project-chip-main">Main folder</span>
										)}
										<button
											type="button"
											className="new-project-chip-remove"
											aria-label={`Remove ${folder.name}`}
											onClick={() =>
												putFolders({
													...folders,
													added: folders.added.filter((item) => item.path !== folder.path),
												})
											}
										>
											<XIcon aria-hidden="true" />
										</button>
									</li>
								))}
							</ul>
						) : (
							<p className="new-project-folders-empty">
								<FolderPlusIcon aria-hidden="true" />
								<span data-testid="new-project-location">
									Optional. Add a folder, or drop one here.
								</span>
							</p>
						)}
						{pickFolder && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="new-project-add"
								onClick={() => void choose()}
							>
								<PlusIcon aria-hidden="true" />
								{folders.added.length > 0 ? 'Add another' : 'Add'}
							</Button>
						)}
					</section>
					{folderFailure && (
						<p className="new-project-problem" role="alert">
							{folderFailure}
						</p>
					)}
				</div>

				{failure && (
					<p className="new-project-problem new-project-failure" role="alert">
						{failure}
					</p>
				)}
				<div className="dialog-actions">
					<Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
						Cancel
					</Button>
					<Button type="submit" disabled={!ready}>
						{busy ? 'Creating…' : 'Create project'}
					</Button>
				</div>
			</form>
			{asked && (
				<GrantFolderDialog
					key={asked.path}
					projectName={name.trim() || 'this project'}
					path={asked.path}
					onConfirm={async () => {
						const now = latestFolders.current
						putFolders({
							added: [...now.added, asked],
							asking: now.asking.filter((item) => item.path !== asked.path),
						})
					}}
					onCancel={() => {
						const now = latestFolders.current
						putFolders({
							...now,
							asking: now.asking.filter((item) => item.path !== asked.path),
						})
					}}
				/>
			)}
		</>
	)
}
