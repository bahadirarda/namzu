import { useEffect, useRef, useState } from 'react'
import {
	PROJECT_INSTRUCTIONS_LIMIT,
	PROJECT_MEMORY_ASSIST_LIMIT,
	type ProjectInstructionsView,
	projectMemoryAssistPrompt,
} from '../shared/project-settings-protocol.js'
import { MemoryDialog } from './memory-section.js'
import { plainErrorText } from './plain-error.js'
import { ProjectGroup } from './project-settings-group.js'
import {
	counterText,
	memoryAssistState,
	projectMemoryRows,
	tooLongText,
	updatedText,
} from './project-settings-model.js'
import type { ProjectSectionProps } from './project-settings-sections.js'
import { saveUnchangedInstructions } from './save-instructions.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import { useSavedMemories } from './use-memory-controls.js'
import { useProjectSettings } from './use-project-settings.js'

export function ProjectSettingsMemory({
	projectId,
	openConversation,
	close,
	track,
}: ProjectSectionProps) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const { settings } = useProjectSettings(projectId)
	const memory = useSavedMemories(api, projectId, true)
	const [open, setOpen] = useState(false)
	const [projectName, setProjectName] = useState<string>()
	const [instructions, setInstructions] = useState<ProjectInstructionsView>()
	const [draft, setDraft] = useState<string>()
	const [problem, setProblem] = useState<string>()
	/** The file as it is now, when it changed under what is being written here. */
	const [changed, setChanged] = useState<ProjectInstructionsView>()
	const [saved, setSaved] = useState(false)
	const [ask, setAsk] = useState('')
	const [asking, setAsking] = useState(false)
	useUnsavedWork(
		draft !== undefined && draft !== instructions?.text,
		'Unsaved project instructions',
		async () => {
			if (!api || !instructions || draft === undefined) return
			await saveUnchangedInstructions(api, projectId, draft, instructions.revision)
			setInstructions(await api.projectInstructions?.(projectId))
			setDraft(undefined)
		},
	)
	const now = useRef(Date.now())

	useEffect(() => {
		if (!api) return
		let current = true
		void api.projects().then((list) => {
			if (current) setProjectName(list.find((item) => item.id === projectId)?.name)
		})
		void api.projectInstructions?.(projectId).then(
			(view) => current && setInstructions(view),
			(error) => current && setProblem(plainErrorText(error, 'read the project instructions')),
		)
		return () => {
			current = false
		}
	}, [api, projectId])

	const shown = draft ?? instructions?.text ?? ''
	/** False when the file does not hold what was typed. */
	const saveInstructions = async (over?: string): Promise<boolean> => {
		const submitted = draft
		if (!api?.saveProjectInstructions || !instructions || submitted === undefined) return true
		// A changed file is decided with the buttons, not by leaving the field.
		if (changed && over === undefined) return false
		if (submitted === instructions.text && !changed) {
			setDraft(undefined)
			return true
		}
		// Kept on screen until it fits; the line under the field says so.
		if (submitted.length > PROJECT_INSTRUCTIONS_LIMIT) return false
		try {
			const outcome = await api.saveProjectInstructions(
				projectId,
				submitted,
				over ?? instructions.revision,
			)
			const fresh = await api.projectInstructions?.(projectId)
			setProblem(undefined)
			setSaved(outcome === 'saved')
			if (outcome === 'changed') {
				setChanged(fresh)
				return false
			}
			if (fresh) setInstructions(fresh)
			setChanged(undefined)
			// What was typed while this was saving is still to be saved.
			setDraft((now) => (now === submitted ? undefined : now))
			return true
		} catch (error) {
			setProblem(plainErrorText(error, 'save the project instructions'))
			return false
		}
	}

	const rows = projectMemoryRows(memory.view?.memories ?? [])
	const gate = memoryAssistState({
		text: ask,
		paused: settings.paused === true,
		archived: settings.archived === true,
		busy: asking,
	})
	const sendAsk = async () => {
		if (!gate.canSend || !api) return
		setAsking(true)
		try {
			const view = await api.newConversation(projectId)
			await api.send(view.id, projectMemoryAssistPrompt(ask))
			setAsk('')
			openConversation?.(view.id)
			close()
		} catch (error) {
			setProblem(plainErrorText(error, 'start the memory update'))
		} finally {
			setAsking(false)
		}
	}
	return (
		<>
			<ProjectGroup
				id="pm-instructions"
				title="Project instructions"
				description="Instructions and rules you write that every new conversation reads and follows."
			>
				<textarea
					className="settings-config-input project-settings-field"
					aria-labelledby="pm-instructions"
					// Leaving the field cannot save this one, so closing asks before it is dropped.
					data-unsaved={
						(draft !== undefined &&
							draft !== instructions?.text &&
							(changed !== undefined ||
								problem !== undefined ||
								draft.length > PROJECT_INSTRUCTIONS_LIMIT)) ||
						undefined
					}
					value={shown}
					disabled={!instructions || instructions.locked}
					placeholder="For example: answer in short plain sentences"
					onChange={(event) => {
						setSaved(false)
						setDraft(event.target.value)
					}}
					onBlur={() => track?.(saveInstructions())}
				/>
				<span className="project-settings-count">
					{counterText(shown.length, PROJECT_INSTRUCTIONS_LIMIT)}
				</span>
				{tooLongText(shown.length, PROJECT_INSTRUCTIONS_LIMIT) && (
					<p>{tooLongText(shown.length, PROJECT_INSTRUCTIONS_LIMIT)}</p>
				)}
				{instructions?.locked && (
					<p>The instructions file is a link or a folder, so it can only be changed by hand.</p>
				)}
				{changed && (
					<>
						<p role="alert">
							The instructions file changed while you were writing. Your text is still here.
						</p>
						<textarea
							className="settings-config-input project-settings-field"
							aria-label="Text now in the file"
							value={changed.text}
							placeholder="The file is now empty or gone."
							readOnly
						/>
						<div className="project-settings-line">
							<Button
								type="button"
								size="sm"
								disabled={draft === undefined || draft.length > PROJECT_INSTRUCTIONS_LIMIT}
								onClick={() => void saveInstructions(changed.revision)}
							>
								Save over it
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									setInstructions(changed)
									setChanged(undefined)
									setDraft(undefined)
								}}
							>
								Discard mine
							</Button>
						</div>
					</>
				)}
				<output aria-live="polite">{saved ? 'Saved' : ''}</output>
			</ProjectGroup>
			<ProjectGroup
				id="pm-auto"
				title="Auto memory"
				description="Notes Namzu writes itself as it works in this project."
			>
				{memory.supported && (
					<div className="project-memory-row">
						<div>
							<strong>Read every conversation</strong>
							<small>
								MEMORY.md · {projectName ?? 'This project'} · {rows.index.count}{' '}
								{rows.index.count === 1 ? 'note' : 'notes'}
								{rows.index.count > 0 ? ` · ${updatedText(rows.index.updatedAt, now.current)}` : ''}
							</small>
						</div>
					</div>
				)}
				<h3 className="project-settings-subheading">Memory files</h3>
				{!memory.supported ? (
					<p>This version of Namzu cannot show saved memory here.</p>
				) : memory.loading ? (
					<p>Loading…</p>
				) : rows.files.length === 0 ? (
					<p>No other files yet.</p>
				) : (
					rows.files.map((file) => (
						<div className="project-memory-row" key={file.id}>
							<div>
								<strong>{file.title || file.id}</strong>
								<small>{updatedText(file.updatedAt, now.current)}</small>
							</div>
							<Button size="sm" variant="outline" onClick={() => setOpen(true)}>
								Open
							</Button>
						</div>
					))
				)}
				{open && (
					<MemoryDialog
						memory={{ ...memory, setOpen }}
						projectName={projectName}
						{...(openConversation
							? {
									onOpenConversation: (id: string) => {
										openConversation(id)
										close()
									},
								}
							: {})}
					/>
				)}
				<form
					className="project-memory-assist"
					onSubmit={(event) => {
						event.preventDefault()
						void sendAsk()
					}}
				>
					<input
						className="settings-config-input"
						aria-label="Tell Namzu what to change or remove"
						placeholder="Tell Namzu what to change or remove"
						value={ask}
						data-unsaved={(ask.trim() !== '' && !asking) || undefined}
						readOnly={asking}
						maxLength={PROJECT_MEMORY_ASSIST_LIMIT}
						disabled={gate.reason !== undefined}
						title={gate.reason}
						onChange={(event) => setAsk(event.target.value)}
					/>
					<Button type="submit" aria-label="Send" title={gate.reason} disabled={!gate.canSend}>
						Send
					</Button>
				</form>
			</ProjectGroup>
			{problem && (
				<p role="alert" className="settings-error">
					{problem}
				</p>
			)}
		</>
	)
}
