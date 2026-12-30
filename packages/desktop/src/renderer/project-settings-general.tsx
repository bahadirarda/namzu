import { useEffect, useState } from 'react'
import { NEW_PROJECT_NAME_LIMIT } from '../shared/new-project-form.js'
import { PROJECT_BRIEF_LIMIT, type ProjectSettings } from '../shared/project-settings-protocol.js'
import type { ProviderView } from '../shared/protocol.js'
import { EDIT_PROJECT_COPY } from './edit-project-dialog.js'
import { effortLabel } from './model-choice.js'
import { ModelPicker } from './model-picker.js'
import { ProjectIconPicker } from './project-icon-picker.js'
import { ProjectGroup, ProjectSelect } from './project-settings-group.js'
import {
	counterText,
	createSaveOnce,
	cutToLimit,
	formatProjectModel,
	parseProjectModel,
} from './project-settings-model.js'
import type { ProjectSectionProps } from './project-settings-sections.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import { useProjectSettings } from './use-project-settings.js'
import { useProjectStatus } from './use-project-status.js'

const EFFORTS = ['low', 'medium', 'high'] as const

/** The model a conversation starts on when the project chose nothing: what Namzu found and picked. */
export function effectiveModelName(catalogue: ProviderView): string | undefined {
	const selected = catalogue.selected
	if (!selected) return undefined
	return selected.model ?? catalogue.available.find((item) => item.id === selected.id)?.defaultModel
}

/**
 * A model menu for one project: the catalogue the project's engine reads, a pick saves at once.
 * Its first entry is "Default", which clears the choice; with nothing chosen the button names the
 * model that is in effect, so it never reads "Choose a model" over a working default.
 */
function ProjectModelMenu({
	projectId,
	value,
	inheritedName,
	defaultNote,
	disabled,
	onPick,
	onClear,
}: {
	projectId: string
	value?: string
	/** What is in effect while nothing is chosen here; absent: the app-wide default. */
	inheritedName?: string
	defaultNote: string
	disabled: boolean
	onPick(value: string): void
	onClear(): void
}) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const status = useProjectStatus(projectId)
	const [catalogue, setCatalogue] = useState<ProviderView>()
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		setCatalogue(undefined)
		setFailed(false)
		// A project still on its way has no models to name yet: it is asked once it is there.
		if (!api || !status || status === 'connecting') return
		let current = true
		void api.providers(projectId).then(
			(view) => current && setCatalogue(view),
			() => current && setFailed(true),
		)
		return () => {
			current = false
		}
	}, [api, projectId, status])
	const saved = parseProjectModel(value)
	if (failed) return <span className="settings-help">Couldn’t load models.</span>
	if (!catalogue) return <span className="settings-help">Loading models…</span>
	if (catalogue.available.length === 0)
		return <span className="settings-help">Connect a provider to choose a model.</span>
	const inherited = inheritedName ?? effectiveModelName(catalogue)
	return (
		<ModelPicker
			projectId={projectId}
			providers={catalogue}
			triggerText={saved ? saved.model : inherited ? `Default (${inherited})` : 'Default'}
			auto={{ active: !saved, onSelect: onClear, label: 'Default', note: defaultNote }}
			choice={saved ?? { provider: catalogue.selected?.id ?? catalogue.available[0].id, model: '' }}
			disabled={disabled}
			onChange={(choice, source) => {
				if (source !== 'person') return
				onPick(formatProjectModel(choice.provider, choice.model))
			}}
		/>
	)
}

export function ProjectSettingsGeneral({ projectId, close, track }: ProjectSectionProps) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const controls = useProjectSettings(projectId)
	const { settings } = controls
	const [name, setName] = useState('')
	const [savedName, setSavedName] = useState('')
	const [kind, setKind] = useState<'project' | 'folder'>()
	const [brief, setBrief] = useState<string>()
	const [problem, setProblem] = useState<string>()
	const [hint, setHint] = useState<string>()
	const [note, setNote] = useState<string>()
	const [once] = useState(createSaveOnce)
	useEffect(() => {
		if (!api) return
		let current = true
		void api.projects().then((list) => {
			const found = list.find((item) => item.id === projectId)
			if (current && found) {
				setName(found.name)
				setSavedName(found.name)
				setKind(found.kind === 'project' ? 'project' : 'folder')
				setHint(
					found.folderless
						? EDIT_PROJECT_COPY.nameFolderless
						: found.folderIsNamzus
							? EDIT_PROJECT_COPY.nameWithFolder
							: EDIT_PROJECT_COPY.nameOnly,
				)
			}
		})
		return () => {
			current = false
		}
	}, [api, projectId])
	const shownBrief = brief ?? settings.brief ?? ''
	useUnsavedWork(
		name.trim() !== savedName || (brief !== undefined && brief !== (settings.brief ?? '')),
		'An unsaved project name or description',
	)
	// False keeps the dialog up: the name was refused, or there is something to read about the folder.
	const saveName = async (): Promise<boolean> => {
		const next = name.trim()
		// An empty name is a choice too: the project goes back to its folder's name.
		if (!api?.renameProject || next === savedName) {
			setName(savedName || next)
			return true
		}
		const submitted = name
		const rename = api.renameProject
		return once(next, async () => {
			try {
				const view = await rename(projectId, next)
				setNote(view.folderNote && `${view.folderNote} Only the name in Namzu changed.`)
				setSavedName(view.name)
				// What was typed while this was saving is still to be saved.
				setName((now) => (now === submitted ? view.name : now))
				setProblem(undefined)
				return !view.folderNote
			} catch (error) {
				// The typed name stays, so it can be put right.
				setProblem(error instanceof Error ? error.message : 'Namzu could not rename the project.')
				return false
			}
		})
	}
	const [briefRefused, setBriefRefused] = useState(false)
	const saveBrief = async (): Promise<boolean> => {
		if (brief === undefined || brief === (settings.brief ?? '')) return true
		const submitted = brief
		const ok = await controls.update({ brief: submitted.length ? submitted : null })
		setBriefRefused(!ok)
		if (ok) setBrief((now) => (now === submitted ? undefined : now))
		return ok
	}
	const setModels = (models: NonNullable<ProjectSettings['models']>) =>
		controls.update({ models: models.main || models.helper ? models : null })
	const helper = settings.models?.helper
	const archived = settings.archived === true
	return (
		<>
			<ProjectGroup id="ps-name" title="Name and icon" description={hint}>
				<div className="project-settings-name-row">
					<ProjectIconPicker
						icon={settings.icon}
						kind={kind ?? 'folder'}
						disabled={!controls.read}
						onChange={(icon) => void controls.update({ icon })}
					/>
					<input
						className="settings-config-input"
						aria-label="Project name"
						readOnly={kind === undefined}
						value={name}
						maxLength={NEW_PROJECT_NAME_LIMIT}
						data-unsaved={(problem !== undefined && name.trim() !== savedName) || undefined}
						onChange={(event) => setName(event.target.value)}
						onBlur={() => track?.(saveName())}
						onKeyDown={(event) => {
							if (event.key === 'Enter') track?.(saveName())
						}}
					/>
				</div>
				{note && <p className="project-settings-status">{note}</p>}
				{problem && (
					<p role="alert" className="settings-error">
						{problem}
					</p>
				)}
			</ProjectGroup>
			<ProjectGroup
				id="ps-brief"
				title="What do you want to work on?"
				description="Every new conversation in this project reads this as background."
			>
				<textarea
					className="settings-config-input project-settings-field"
					aria-labelledby="ps-brief"
					readOnly={!controls.read}
					value={shownBrief}
					data-unsaved={
						(briefRefused && brief !== undefined && brief !== (settings.brief ?? '')) || undefined
					}
					placeholder="A line or two about this project"
					onChange={(event) => setBrief(cutToLimit(event.target.value, PROJECT_BRIEF_LIMIT))}
					onBlur={() => track?.(saveBrief())}
				/>
				<span className="project-settings-count">
					{counterText(shownBrief.length, PROJECT_BRIEF_LIMIT)}
				</span>
			</ProjectGroup>
			<ProjectGroup
				id="ps-models"
				title="Models"
				description="New conversations here start on the main model, and the agents they start use the helper model."
			>
				<div className="project-settings-line">
					<span>Main model</span>
					<ProjectModelMenu
						projectId={projectId}
						value={settings.models?.main}
						defaultNote="The model Namzu starts on"
						disabled={!controls.read}
						onPick={(main) => void setModels({ ...settings.models, main })}
						onClear={() => void setModels({ ...settings.models, main: undefined })}
					/>
				</div>
				<div className="project-settings-line">
					<span>Helper agents</span>
					<div className="project-settings-line">
						<ProjectModelMenu
							projectId={projectId}
							value={helper?.model}
							inheritedName={parseProjectModel(settings.models?.main)?.model ?? undefined}
							defaultNote="The conversation’s own model"
							disabled={!controls.read}
							onPick={(model) =>
								void setModels({ ...settings.models, helper: { ...helper, model } })
							}
							onClear={() => void setModels({ ...settings.models, helper: undefined })}
						/>
						<ProjectSelect
							label="Helper agents effort"
							value={helper?.effort ?? 'default'}
							disabled={!helper}
							options={[
								{ value: 'default', label: 'Default effort' },
								...EFFORTS.map((level) => ({ value: level, label: effortLabel(level) })),
							]}
							onChange={(effort) =>
								helper &&
								void setModels({
									...settings.models,
									helper: {
										model: helper.model,
										...(effort !== 'default' ? { effort } : {}),
									},
								})
							}
						/>
					</div>
				</div>
			</ProjectGroup>
			<ProjectGroup
				id="ps-archive"
				title={archived ? 'Unarchive project' : 'Archive project'}
				description={
					archived
						? 'This project is hidden from the sidebar until you unarchive it.'
						: 'Hides the project from the sidebar and keeps its conversations and files.'
				}
				action={
					<Button
						variant="outline"
						disabled={!controls.read}
						onClick={async () => {
							if (await controls.update({ archived: archived ? null : true })) {
								if (!archived) close()
							}
						}}
					>
						{archived ? 'Unarchive' : 'Archive'}
					</Button>
				}
			/>
			{controls.error && (
				<p role="alert" className="settings-error">
					{controls.error}
				</p>
			)}
		</>
	)
}
