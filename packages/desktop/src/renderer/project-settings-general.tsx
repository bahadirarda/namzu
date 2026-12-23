import { useEffect, useState } from 'react'
import { PROJECT_BRIEF_LIMIT, type ProjectSettings } from '../shared/project-settings-protocol.js'
import type { ProviderView } from '../shared/protocol.js'
import { effortLabel } from './model-choice.js'
import { ModelPicker } from './model-picker.js'
import { ProjectIconPicker } from './project-icon-picker.js'
import { ProjectGroup, ProjectSelect } from './project-settings-group.js'
import {
	counterText,
	cutToLimit,
	formatProjectModel,
	parseProjectModel,
} from './project-settings-model.js'
import type { ProjectSectionProps } from './project-settings-sections.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import { useProjectSettings } from './use-project-settings.js'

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
	onPick,
	onClear,
}: {
	projectId: string
	value?: string
	/** What is in effect while nothing is chosen here; absent: the app-wide default. */
	inheritedName?: string
	defaultNote: string
	onPick(value: string): void
	onClear(): void
}) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const [catalogue, setCatalogue] = useState<ProviderView>()
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		setCatalogue(undefined)
		setFailed(false)
		if (!api) return
		let current = true
		void api.providers(projectId).then(
			(view) => current && setCatalogue(view),
			() => current && setFailed(true),
		)
		return () => {
			current = false
		}
	}, [api, projectId])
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
			disabled={false}
			onChange={(choice, source) => {
				if (source !== 'person') return
				onPick(formatProjectModel(choice.provider, choice.model))
			}}
		/>
	)
}

export function ProjectSettingsGeneral({ projectId, close }: ProjectSectionProps) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const controls = useProjectSettings(projectId)
	const { settings } = controls
	const [name, setName] = useState('')
	const [savedName, setSavedName] = useState('')
	const [kind, setKind] = useState<'project' | 'folder'>()
	const [brief, setBrief] = useState<string>()
	const [problem, setProblem] = useState<string>()
	useEffect(() => {
		if (!api) return
		let current = true
		void api.projects().then((list) => {
			const found = list.find((item) => item.id === projectId)
			if (current && found) {
				setName(found.name)
				setSavedName(found.name)
				setKind(found.kind === 'project' ? 'project' : 'folder')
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
	const saveName = async () => {
		const next = name.trim()
		if (!api?.renameProject || !next || next === savedName) return setName(savedName || next)
		try {
			const view = await api.renameProject(projectId, next)
			setSavedName(view.name)
			setName(view.name)
			setProblem(undefined)
		} catch (error) {
			setProblem(error instanceof Error ? error.message : 'Namzu could not rename the project.')
			setName(savedName)
		}
	}
	const saveBrief = async () => {
		if (brief === undefined || brief === (settings.brief ?? '')) return
		const ok = await controls.update({ brief: brief.length ? brief : null })
		if (ok) setBrief(undefined)
	}
	const setModels = (models: NonNullable<ProjectSettings['models']>) =>
		controls.update({ models: models.main || models.helper ? models : null })
	const helper = settings.models?.helper
	const archived = settings.archived === true
	return (
		<>
			<ProjectGroup id="ps-name" title="Name and icon">
				<div className="project-settings-name-row">
					<ProjectIconPicker
						icon={settings.icon}
						kind={kind ?? 'folder'}
						onChange={(icon) => void controls.update({ icon })}
					/>
					<input
						className="settings-config-input"
						aria-label="Project name"
						value={name}
						maxLength={120}
						onChange={(event) => setName(event.target.value)}
						onBlur={() => void saveName()}
						onKeyDown={(event) => {
							if (event.key === 'Enter') void saveName()
						}}
					/>
				</div>
			</ProjectGroup>
			<ProjectGroup
				id="ps-brief"
				title="What do you want to work on?"
				description="Every new conversation in this project reads this as background."
			>
				<textarea
					className="settings-config-input project-settings-field"
					aria-labelledby="ps-brief"
					value={shownBrief}
					placeholder="A line or two about this project"
					onChange={(event) => setBrief(cutToLimit(event.target.value, PROJECT_BRIEF_LIMIT))}
					onBlur={() => void saveBrief()}
				/>
				<span className="project-settings-count">
					{counterText(shownBrief.length, PROJECT_BRIEF_LIMIT)}
				</span>
			</ProjectGroup>
			<ProjectGroup
				id="ps-models"
				title="Models"
				description="New conversations in this project start on the main model. Helper agents is what agents a conversation starts (helpers, teammates, a workflow’s agents) run on when nothing else names one."
			>
				<div className="project-settings-line">
					<span>Main model</span>
					<ProjectModelMenu
						projectId={projectId}
						value={settings.models?.main}
						defaultNote="The model Namzu starts on"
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
						? 'This project is archived and hidden from the sidebar. Unarchive it to bring it back.'
						: 'Hides the project from the sidebar. Its conversations and files stay.'
				}
				action={
					<Button
						variant="outline"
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
			{(problem ?? controls.error) && (
				<p role="alert" className="settings-error">
					{problem ?? controls.error}
				</p>
			)}
		</>
	)
}
