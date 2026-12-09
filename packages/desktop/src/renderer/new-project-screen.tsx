import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import {
	NEW_PROJECT_BRIEF_LIMIT,
	NEW_PROJECT_NAME_EXAMPLE,
	NEW_PROJECT_NAME_LIMIT,
	type NewProjectInput,
	type ProjectFolderChoice,
	canCreateProject,
	newProjectBriefProblem,
	newProjectNameProblem,
} from '../shared/new-project-form.js'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import cardArt from './assets/new-project-card.webp'
import { FolderIcon, FolderPlusIcon, InfoIcon, PlusIcon, XIcon } from './icons.js'
import './new-project-screen.css'
import { plainErrorText } from './plain-error.js'
import { ProjectIconGlyph, ProjectIconPicker } from './project-icon-picker.js'
import { Button } from './ui/button.js'

export const NEW_PROJECT_TIP =
	'A project keeps chats, files and instructions for one piece of work in one place. Use it for ongoing work, or just to keep things tidy.'

/** What the screen needs from the app: the two calls it makes and the way back. */
export interface NewProjectScreenProps {
	/** Creates the project; a rejection is shown under the form and the form stays as it was. */
	onCreate: (input: NewProjectInput) => Promise<void>
	onCancel: () => void
	/** Opens the folder picker, or takes a dropped folder; null when the person cancels. */
	pickFolder?: (dropped?: File) => Promise<ProjectFolderChoice | null>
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

/**
 * The new-project screen: the form on the left, a picture on the right. It fills the main area;
 * Escape and Cancel give the previous view back unchanged.
 */
export function NewProjectScreen({ onCreate, onCancel, pickFolder }: NewProjectScreenProps) {
	const [name, setName] = useState('')
	const [brief, setBrief] = useState('')
	const [folder, setFolder] = useState<ProjectFolderChoice | undefined>()
	const [icon, setIcon] = useState<ProjectIcon | undefined>()
	const [touched, setTouched] = useState(false)
	const [busy, setBusy] = useState(false)
	const [failure, setFailure] = useState('')
	const [folderFailure, setFolderFailure] = useState('')
	const [dragging, setDragging] = useState(false)
	const field = useRef<HTMLInputElement>(null)
	const inFlight = useRef(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		field.current?.focus()
		return () => {
			mounted.current = false
		}
	}, [])
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented || inFlight.current) return
			event.preventDefault()
			onCancel()
		}
		document.addEventListener('keydown', onKey)
		return () => document.removeEventListener('keydown', onKey)
	}, [onCancel])

	const nameProblem = nameMessage(name, touched)
	const briefProblem = newProjectBriefProblem(brief)
	const ready = canCreateProject(name, busy) && !briefProblem
	const submit = async () => {
		setTouched(true)
		if (inFlight.current || !canCreateProject(name) || briefProblem) return
		inFlight.current = true
		setBusy(true)
		setFailure('')
		try {
			await onCreate({
				name: name.trim(),
				brief: brief.trim() || undefined,
				folders: folder ? [folder.path] : undefined,
				icon,
			})
		} catch (error) {
			if (mounted.current) setFailure(plainErrorText(error, 'create the project'))
		} finally {
			inFlight.current = false
			if (mounted.current) setBusy(false)
		}
	}
	const choose = async (dropped?: File) => {
		if (!pickFolder) return
		setFolderFailure('')
		try {
			const chosen = await pickFolder(dropped)
			if (chosen && mounted.current) setFolder(chosen)
		} catch (error) {
			if (mounted.current) setFolderFailure(plainErrorText(error, 'add the folder'))
		}
	}
	const onDrop = (event: DragEvent<HTMLElement>) => {
		event.preventDefault()
		setDragging(false)
		const file = event.dataTransfer.files[0]
		if (file) void choose(file)
	}
	const onNameKey = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
		event.preventDefault()
		void submit()
	}

	return (
		<section className="new-project-page" aria-labelledby="new-project-heading">
			<div className="new-project-layout">
				<form
					className="new-project-form"
					noValidate
					onSubmit={(event) => {
						event.preventDefault()
						void submit()
					}}
				>
					<span className="new-project-mark" data-new-project-mark aria-hidden="true">
						<ProjectIconGlyph icon={icon} size={20} />
					</span>
					<h1 id="new-project-heading" className="new-project-heading">
						New project
					</h1>
					<p className="new-project-lead">Give it a name. A folder is optional.</p>

					<div className="new-project-field">
						<label htmlFor="new-project-name">Project name</label>
						<div className="new-project-input" data-invalid={nameProblem ? '' : undefined}>
							<ProjectIconPicker icon={icon} onChange={setIcon} />
							<input
								id="new-project-name"
								ref={field}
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
							placeholder="Describe the work, or how you want Namzu to help. This becomes the project’s instructions."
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
							{folder ? (
								<div className="new-project-chip" title={folder.path}>
									<FolderIcon aria-hidden="true" />
									<span className="new-project-chip-name">{folder.name}</span>
									<span className="new-project-chip-path">{folder.path}</span>
									<button
										type="button"
										className="new-project-chip-remove"
										aria-label={`Remove ${folder.name}`}
										onClick={() => setFolder(undefined)}
									>
										<XIcon aria-hidden="true" />
									</button>
								</div>
							) : (
								<p className="new-project-folders-empty">
									<FolderPlusIcon aria-hidden="true" />
									<span data-testid="new-project-location">
										No folder yet. The project keeps its own files in Namzu, and you can give it a
										folder later. Or add one now, or drop it here.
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
									{folder ? 'Change' : 'Add'}
								</Button>
							)}
						</section>
						{folderFailure && (
							<p className="new-project-problem" role="alert">
								{folderFailure}
							</p>
						)}
					</div>

					<p className="new-project-tip">
						<InfoIcon aria-hidden="true" />
						<span>{NEW_PROJECT_TIP}</span>
					</p>

					{failure && (
						<p className="new-project-problem new-project-failure" role="alert">
							{failure}
						</p>
					)}
					<div className="new-project-actions">
						<Button type="submit" className="primary" disabled={!ready}>
							{busy ? 'Creating…' : 'Create project'}
						</Button>
						<Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
							Cancel
						</Button>
					</div>
				</form>
				<div className="new-project-card" aria-hidden="true">
					<img src={cardArt} alt="" draggable={false} />
				</div>
			</div>
		</section>
	)
}
