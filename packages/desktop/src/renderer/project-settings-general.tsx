import { useEffect, useState } from 'react'
import { PROJECT_BRIEF_LIMIT, type ProjectSettings } from '../shared/project-settings-protocol.js'
import type { ProviderView } from '../shared/protocol.js'
import { effortLabel } from './model-choice.js'
import { ModelPicker } from './model-picker.js'
import { ProjectIconPicker } from './project-icon-picker.js'
import {
	counterText,
	cutToLimit,
	formatProjectModel,
	parseProjectModel,
} from './project-settings-model.js'
import type { ProjectSectionProps } from './project-settings-sections.js'
import { SelectControl } from './settings-row.js'
import { Button } from './ui/button.js'
import { useProjectSettings } from './use-project-settings.js'

const EFFORTS = ['low', 'medium', 'high'] as const

/** A model menu for one project: the catalogue the project's engine reads, a pick saves at once. */
function ProjectModelMenu({
	projectId,
	value,
	label,
	onPick,
}: {
	projectId: string
	value?: string
	label: string
	onPick(value: string): void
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
	return (
		<ModelPicker
			projectId={projectId}
			providers={catalogue}
			triggerText={saved ? saved.model : label}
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
			}
		})
		return () => {
			current = false
		}
	}, [api, projectId])
	const shownBrief = brief ?? settings.brief ?? ''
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
			<section className="project-settings-group" aria-labelledby="ps-name">
				<h3 id="ps-name">Name and icon</h3>
				<div className="project-settings-name-row">
					<ProjectIconPicker
						icon={settings.icon}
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
			</section>
			<section className="project-settings-group" aria-labelledby="ps-brief">
				<h3 id="ps-brief">What do you want to work on?</h3>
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
			</section>
			<section className="project-settings-group" aria-labelledby="ps-models">
				<h3 id="ps-models">Models</h3>
				<p>
					New conversations in this project start on these. A conversation can still change its own.
				</p>
				<div className="project-settings-line">
					<span>Main model</span>
					<div className="project-settings-line">
						{settings.models?.main && (
							<Button
								size="sm"
								variant="outline"
								onClick={() => void setModels({ ...settings.models, main: undefined })}
							>
								Use the usual
							</Button>
						)}
						<ProjectModelMenu
							projectId={projectId}
							label="Choose a model"
							value={settings.models?.main}
							onPick={(main) => void setModels({ ...settings.models, main })}
						/>
					</div>
				</div>
				<div className="project-settings-line">
					<span>Helper agents</span>
					<div className="project-settings-line">
						<ProjectModelMenu
							projectId={projectId}
							label="Choose a model"
							value={helper?.model}
							onPick={(model) =>
								void setModels({ ...settings.models, helper: { ...helper, model } })
							}
						/>
						<SelectControl
							label="Helper agents effort"
							value={helper?.effort ?? ''}
							disabled={!helper}
							onChange={(effort) =>
								helper &&
								void setModels({
									...settings.models,
									helper: { model: helper.model, ...(effort ? { effort } : {}) },
								})
							}
						>
							<option value="">Default effort</option>
							{EFFORTS.map((level) => (
								<option key={level} value={level}>
									{effortLabel(level)}
								</option>
							))}
						</SelectControl>
					</div>
				</div>
			</section>
			<section className="project-settings-group" aria-labelledby="ps-archive">
				<div className="project-settings-line">
					<div>
						<h3 id="ps-archive">Archive project</h3>
						<p>Hides the project from the sidebar. Its conversations and files stay.</p>
					</div>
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
				</div>
			</section>
			{(problem ?? controls.error) && (
				<p role="alert" className="settings-error">
					{problem ?? controls.error}
				</p>
			)}
		</>
	)
}
