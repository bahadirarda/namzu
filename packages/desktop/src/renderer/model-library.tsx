import { Check, Download, Mic, Monitor, RefreshCw, Search, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ComputerLocalModelView } from '../shared/decision-model-protocol.js'
import { formatSize } from '../shared/format-size.js'
import type { LocalLibraryModel, VoiceLibrary, VoiceModelAction } from '../shared/model-library.js'
import type { DesktopApi } from '../shared/protocol.js'
import type { SettingsSection } from '../shared/settings-protocol.js'
import { stateFor } from './config-settings-model.js'
import { languageLabel, matchesModel } from './model-language.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { FieldSelect } from './ui/field-select.js'
import type { ConfigSettingsControls } from './use-config-settings.js'
import type { DecisionModelControls } from './use-decision-model.js'
import './model-library.css'

type Group = VoiceLibrary | 'computer'
type Props = {
	api: Pick<
		DesktopApi,
		'voiceModels' | 'voiceModelAction' | 'onLocalListeningEvent' | 'onLocalSpeechEvent'
	>
	config: ConfigSettingsControls
	decision: DecisionModelControls
	onSection(section: SettingsSection, focusId?: string): void
}
const groups = [
	{ key: 'stt', label: 'Voice input', tag: 'STT', icon: Mic },
	{ key: 'tts', label: 'Read aloud', tag: 'TTS', icon: Volume2 },
	{ key: 'computer', label: 'Computer use', tag: 'SLM', icon: Monitor },
] as const

export function ModelLibrary({ api, config, decision, onSection }: Props) {
	const [group, setGroup] = useState<Group>('stt')
	const [query, setQuery] = useState('')
	const [installed, setInstalled] = useState(false)
	const [revision, reload] = useState(0)
	return (
		<div className="model-library" id="setting-model-library">
			<fieldset className="library-tabs" aria-label="Model type">
				{groups.map(({ key, label, tag, icon: Icon }) => (
					<button
						type="button"
						key={key}
						aria-pressed={group === key}
						onClick={() => {
							setGroup(key)
							setQuery('')
							setInstalled(false)
						}}
					>
						<Icon aria-hidden="true" className="size-4" />
						{label}
						<small>{tag}</small>
					</button>
				))}
			</fieldset>
			<div className="library-tools">
				<label className="library-search">
					<Search className="size-4" aria-hidden="true" />
					<input
						type="search"
						aria-label="Search local models"
						placeholder={
							group === 'computer'
								? 'Search vision models'
								: 'Search models, languages or publishers'
						}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</label>
				<label className="library-filter">
					<input
						type="checkbox"
						checked={installed}
						onChange={(e) => setInstalled(e.target.checked)}
					/>
					Installed
				</label>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label="Refresh models"
					onClick={() => (group === 'computer' ? decision.reload() : reload((n) => n + 1))}
				>
					<RefreshCw className="size-4" aria-hidden="true" />
				</Button>
			</div>
			{group === 'computer' ? (
				<ScreenModels config={config} decision={decision} query={query} installed={installed} />
			) : (
				<SpeechModels
					key={`${group}-${revision}`}
					api={api}
					group={group}
					query={query}
					installed={installed}
					onSection={onSection}
				/>
			)}
		</div>
	)
}

type Filter = { query: string; installed: boolean }
function SpeechModels({
	group,
	api,
	onSection,
	query,
	installed,
}: Pick<Props, 'api' | 'onSection'> & Filter & { group: VoiceLibrary }) {
	const [rows, setRows] = useState<LocalLibraryModel[]>()
	const [language, setLanguage] = useState('')
	const [busy, setBusy] = useState(false)
	const [ask, setAsk] = useState<VoiceModelAction>()
	const [error, setError] = useState('')
	const refresh = useRef<() => void>(() => {})
	useEffect(() => {
		if (!api.voiceModels) return
		const read = api.voiceModels
		let live = true
		let timer: ReturnType<typeof setTimeout> | undefined
		let latest = 0
		function update() {
			const n = ++latest
			void read(group).then(
				(items) => {
					if (live && n === latest) {
						setRows(items)
						setError((previous) =>
							previous === 'Could not load models. Try refreshing.' ? '' : previous,
						)
					}
				},
				() => {
					if (live && n === latest) setError('Could not load models. Try refreshing.')
				},
			)
		}
		function change() {
			if (!timer)
				timer = setTimeout(() => {
					timer = undefined
					update()
				}, 170)
		}
		refresh.current = update
		update()
		const off =
			group === 'stt'
				? api.onLocalListeningEvent?.(change)
				: api.onLocalSpeechEvent?.((e) => {
						if (e.type === 'state') change()
					})
		return () => {
			live = false
			refresh.current = () => {}
			clearTimeout(timer)
			off?.()
		}
	}, [api, group])
	const run = async (action: VoiceModelAction) => {
		setAsk(undefined)
		setError('')
		if (action.kind !== 'cancel') setBusy(true)
		try {
			await api.voiceModelAction?.(group, action)
		} catch (e) {
			setError(plainErrorText(e, 'change the local model'))
		} finally {
			if (action.kind !== 'cancel') setBusy(false)
			refresh.current()
		}
	}
	const languages = [...new Set(rows?.flatMap((row) => row.languages))]
		.filter((l) => l !== 'auto')
		.sort((a, b) => languageLabel(a).localeCompare(languageLabel(b)))
	const visible = rows?.filter(
		(m) =>
			(!installed || m.installation === 'ready') &&
			(!language || m.languages.includes(language)) &&
			matchesModel(query, [m.name, m.id, m.repository, m.description], m.languages),
	)
	const current = rows?.find((m) => m.selected)
	const downloading = rows?.some((m) => m.installation === 'installing')
	return (
		<>
			<div className="library-tools">
				<FieldSelect
					label="Filter by language"
					value={language}
					onChange={(next) => setLanguage(next)}
				>
					<option value="">All languages</option>
					{languages.map((l) => (
						<option key={l} value={l}>
							{languageLabel(l)}
						</option>
					))}
				</FieldSelect>
				<span className="library-note">
					{current
						? `${current.name} · ${languageLabel(current.language)}${current.installation === 'ready' ? '' : ' · Not installed'}`
						: 'Choose a voice model'}
				</span>
			</div>
			<p className="library-note">
				{'Models come from Hugging Face. Audio stays on this device. '}
				{group === 'stt'
					? 'The conversation’s provider receives the transcript when you send it.'
					: 'Some voices also download a private Python runtime or packages.'}
			</p>
			{error && <p role="alert">{error}</p>}
			{!visible && !error && <output>Loading models…</output>}
			{visible?.length === 0 && (
				<p className="library-note">No compatible models match these filters.</p>
			)}
			<ul className="library-list">
				{visible?.map((m) => (
					<VoiceRow
						key={m.id}
						model={m}
						disabled={busy || !!downloading}
						filter={language}
						pending={ask && 'id' in ask && ask.id === m.id ? ask : undefined}
						request={setAsk}
						run={run}
					/>
				))}
			</ul>
			<div className="library-tools">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => onSection('desktop', group === 'stt' ? 'voice-input' : 'voice')}
				>
					{group === 'stt' ? 'Microphone settings' : 'Preview and playback'}
				</Button>
			</div>
		</>
	)
}

function VoiceRow({
	model: m,
	disabled,
	filter,
	pending,
	request,
	run,
}: {
	model: LocalLibraryModel
	disabled: boolean
	filter: string
	pending?: VoiceModelAction
	request(a?: VoiceModelAction): void
	run(a: VoiceModelAction): Promise<void>
}) {
	const [chosen, choose] = useState<string>()
	const ready = m.installation === 'ready'
	const target = chosen ?? (filter || m.language)
	const active = ready && m.selected && target === m.language
	const installing = m.installation === 'installing'
	const progress = m.progress
	return (
		<li>
			<div className="library-copy">
				<div className="library-name">
					{m.name}
					{m.recommended && <span className="library-badge">Recommended</span>}
					{active && (
						<span className="library-active">
							<Check className="size-3" aria-hidden="true" />
							In use
						</span>
					)}
				</div>
				<p className="library-note">{m.description}</p>
				<div className="library-meta">
					{m.repository} · {formatSize(m.diskBytes ?? m.downloadBytes)} ·{' '}
					{m.languages.length === 1
						? languageLabel(m.language)
						: `${m.languages.filter((l) => l !== 'auto').length} languages`}
					{m.license && ` · ${m.license}`}
				</div>
				{m.error && <p role="alert">{m.error}</p>}
				{installing && (
					<>
						<progress
							aria-label={`Downloading ${m.name}`}
							max={progress?.totalBytes || m.downloadBytes}
							value={progress?.downloadedBytes}
						/>
						<span className="library-note">
							{progress?.step === 'checking'
								? 'Checking files…'
								: progress?.downloadedBytes
									? `${formatSize(progress.downloadedBytes)} downloaded`
									: 'Preparing download…'}
						</span>
					</>
				)}
				{pending && (
					<p>
						{pending.kind === 'remove'
							? `Remove ${m.name} from this device?`
							: `Download ${m.name} (${formatSize(m.downloadBytes)}) from ${m.repository} and install its required files?`}
					</p>
				)}
			</div>
			<div className="library-actions">
				{pending ? (
					<>
						<Button type="button" size="sm" variant="ghost" onClick={() => request()}>
							Cancel
						</Button>
						<Button
							type="button"
							disabled={disabled}
							size="sm"
							variant={pending.kind === 'remove' ? 'destructive' : 'default'}
							onClick={() => void run(pending)}
						>
							{pending.kind === 'remove' ? 'Remove' : 'Download'}
						</Button>
					</>
				) : installing ? (
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => void run({ kind: 'cancel' })}
					>
						Cancel
					</Button>
				) : ready ? (
					<>
						{m.languages.length > 1 && (
							<FieldSelect
								label={`Recognition language for ${m.name}`}
								disabled={disabled}
								value={target}
								onChange={(next) => choose(next)}
							>
								{m.languages.map((l) => (
									<option key={l} value={l}>
										{languageLabel(l)}
									</option>
								))}
							</FieldSelect>
						)}
						{!active && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={disabled}
								onClick={() => void run({ kind: 'select', id: m.id, language: target })}
							>
								{m.selected ? 'Apply language' : 'Use model'}
							</Button>
						)}
						<Button
							type="button"
							disabled={disabled}
							variant="ghost-muted"
							size="sm"
							onClick={() => request({ kind: 'remove', id: m.id })}
						>
							Remove…
						</Button>
					</>
				) : (
					<Button
						type="button"
						disabled={disabled}
						size="sm"
						variant="outline"
						onClick={() => request({ kind: 'install', id: m.id })}
					>
						<Download aria-hidden="true" className="size-4" />
						Get
					</Button>
				)}
			</div>
		</li>
	)
}

const allSteps = 'computerUse.model'
const routine = 'computerUse.fastModel'
function ScreenModels({
	config,
	decision,
	query,
	installed,
}: Pick<Props, 'config' | 'decision'> & Filter) {
	const [slot, setSlot] = useState(allSteps)
	const [ask, setAsk] = useState<string>()
	const [saving, setSaving] = useState(false)
	const models = decision.view?.local?.computerModels
	const value = (key: string) => {
		const row = config.view && stateFor(config.view, key)
		return row?.effective ?? row?.value
	}
	const current = value(slot)
	const allowed = config.view?.descriptors.some((d) => d.path === slot)
	const save = async (path: string, next?: string) => {
		setSaving(true)
		try {
			await config.change(path, next)
		} finally {
			setSaving(false)
		}
	}
	const visible = models?.filter(
		(m) => (!installed || m.installed) && matchesModel(query, [m.model, m.label, m.provider]),
	)
	const get = async (m: ComputerLocalModelView) => {
		if (!m.downloadOn || decision.getting) return
		setAsk(undefined)
		await decision.get(m.id, m.downloadOn)
	}
	return (
		<>
			<div className="library-tools">
				<FieldSelect
					label="Use the screen model for"
					value={slot}
					onChange={(next) => setSlot(next)}
				>
					<option value={allSteps}>All screen steps</option>
					<option value={routine}>Routine tasks in Decision</option>
				</FieldSelect>
				<span className="library-note">
					{typeof current === 'string' ? current : 'Default routing'}
				</span>
				{typeof current === 'string' && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={saving}
						onClick={() => void save(slot)}
					>
						Reset
					</Button>
				)}
			</div>
			<p className="library-note">
				Ollama handles the selected screen steps locally. The conversation’s model still plans the
				task and may receive a screenshot to verify the result. Changing this setting leaves that
				model in place.
			</p>
			{slot === routine && value(allSteps) !== 'decision' && (
				<div className="library-tools">
					<span className="library-note">Routine tasks use this model in Decision mode.</span>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!allowed || saving}
						onClick={() => void save(allSteps, 'decision')}
					>
						Use Decision
					</Button>
				</div>
			)}
			{(config.errors[slot] || config.errors[allSteps] || decision.error) && (
				<p role="alert">{config.errors[slot] || config.errors[allSteps] || decision.error}</p>
			)}
			{decision.loading && !models ? (
				<output>Checking local models…</output>
			) : !models?.length ? (
				<p className="library-note">
					This engine did not list any local screen models. Check your engine and refresh.
				</p>
			) : (
				!models.some((m) => m.downloadOn || m.installed) && (
					<p className="library-note">
						Start Ollama on this computer and refresh to check compatible models and downloads.
					</p>
				)
			)}
			{decision.getResult && !decision.getResult.ok && (
				<p role="alert">{decision.getResult.text}</p>
			)}
			{models?.length !== 0 && visible?.length === 0 && (
				<p className="library-note">No vision models match these filters.</p>
			)}
			<ul className="library-list">
				{visible?.map((m) => {
					const choice = `${m.provider}/${m.model}`
					const selected = current === choice
					const size = m.sizeBytes ? formatSize(m.sizeBytes) : m.sizeNote
					return (
						<li key={m.id}>
							<div className="library-copy">
								<div className="library-name">
									{m.label}
									{selected && (
										<span className="library-active">
											<Check className="size-3" aria-hidden="true" />
											Selected
										</span>
									)}
								</div>
								<div className="library-meta">
									{[choice, size, m.installed ? 'Installed' : undefined]
										.filter(Boolean)
										.join(' · ')}
								</div>
								{ask === m.id && (
									<p>
										Download {m.model} with Ollama{size ? ` (${size})` : ''}?
									</p>
								)}
								{decision.getting === m.id && (
									<progress
										aria-label={`Downloading ${m.label}`}
										max="100"
										value={decision.progress?.percent}
									/>
								)}
							</div>
							<div className="library-actions">
								{m.installed ? (
									!selected && (
										<Button
											size="sm"
											type="button"
											variant="outline"
											disabled={!allowed || saving}
											onClick={() => void save(slot, choice)}
										>
											Use model
										</Button>
									)
								) : decision.getting === m.id ? (
									<Button type="button" size="sm" variant="outline" onClick={decision.cancelGet}>
										Cancel
									</Button>
								) : ask === m.id ? (
									<>
										<Button
											size="sm"
											variant="ghost"
											type="button"
											onClick={() => setAsk(undefined)}
										>
											Cancel
										</Button>
										<Button type="button" size="sm" onClick={() => void get(m)}>
											Download
										</Button>
									</>
								) : (
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={!!decision.getting || !m.downloadOn}
										onClick={() => setAsk(m.id)}
									>
										<Download className="size-4" aria-hidden="true" />
										Get
									</Button>
								)}
							</div>
						</li>
					)
				})}
			</ul>
		</>
	)
}
