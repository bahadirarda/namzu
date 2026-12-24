import { generateAnotherMachineName } from '@namzu/sdk/machine-name'
import { Fragment, type ReactNode, useId, useState } from 'react'
import type {
	ConfigSettingDescriptor,
	ConfigSettingsView,
} from '../shared/config-settings-protocol.js'
import { environmentNote, layerNote, turnedOffNote } from '../shared/config-settings-values.js'
import { isAdvancedHeading, pageHeadings, placementOfPath } from '../shared/settings-placement.js'
import type { SettingsSection } from '../shared/settings-protocol.js'
import {
	AutoModeEditor,
	EventSwitch,
	KeyPicker,
	LevelsEditor,
	ListSwitch,
	ManyChecks,
	ModelSetting,
	PermissionChecksEditor,
	PermissionRulesEditor,
	RoutingEditor,
	ScreensEditor,
	SitesEditor,
	WordList,
} from './config-settings-lists.js'
import {
	configRowRuns,
	configSettingId,
	configSettingsFor,
	confirmationCopy,
	defaultHelper,
	defaultLabel,
	defaultToggle,
	displayNumber,
	effectiveDefault,
	jsonText,
	numberFromText,
	numberPlaceholder,
	rangeText,
	requirementNote,
	restartBadge,
	stateFor,
	textCommitAction,
	unlessRepeated,
} from './config-settings-model.js'
import { DefaultButton } from './default-button.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { TextSummary } from './settings-dialog.js'
import { Row, SettingsCard, Switch } from './settings-row.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import type { ConfigSettingsControls } from './use-config-settings.js'

/**
 * Rows the app draws itself on a page, under one of its headings. `before` is drawn first under the
 * heading, `after` follows the engine's own rows of that heading, and `hideHeading` leaves the
 * heading out when the rows say what it would (the page title, or a panel with its own title).
 * A block with no rows and no engine rows under its heading draws nothing, not even the heading.
 */
export interface PageRows {
	heading: string
	before?: ReactNode
	after?: ReactNode
	hideHeading?: boolean
	/**
	 * Whether the group's rows sit in one card. On by default; off for a block that draws its own
	 * panel (a table, a list with its own frame).
	 */
	card?: boolean
}

/** Every setting that belongs to a page: the app's own rows and the engine's, under the page's headings. */
export function ConfigSettingsGroup({
	section,
	config,
	omit,
	blocks = [],
}: {
	section: SettingsSection
	config: ConfigSettingsControls
	/** Settings the page shows another way. */
	omit?: readonly string[]
	blocks?: readonly PageRows[]
}) {
	const rows = configSettingsFor(config.view, section).filter(
		(descriptor) => !omit?.includes(descriptor.path),
	)
	const order = pageHeadings(section)
	const runs = config.view && rows.length > 0 ? configRowRuns(rows, order) : []
	const own = (block: PageRows) => block.before !== undefined || block.after !== undefined
	// The page's headings in order, then any heading only the engine named.
	const headings = [
		...order,
		...blocks.map((block) => block.heading).filter((heading) => !order.includes(heading)),
		...runs
			.map((run) => run.heading)
			.filter((heading): heading is string => heading !== undefined && !order.includes(heading)),
	]
	const hasEngine = (heading: string) => runs.some((run) => run.heading === heading)
	const hasBlock = (heading: string) =>
		blocks.some((block) => block.heading === heading && own(block))
	const unheaded = runs.find((run) => run.heading === undefined)
	const drawn = (heading: string) => {
		const block = blocks.find((item) => item.heading === heading)
		const run = runs.find((item) => item.heading === heading)
		const showHeading = !block?.hideHeading
		const content = (
			<>
				{block?.before}
				{run?.rows.map((descriptor) => (
					<ConfigRow
						key={descriptor.path}
						descriptor={descriptor}
						view={config.view as ConfigSettingsView}
						config={config}
					/>
				))}
				{block?.after}
			</>
		)
		const body = block?.card === false ? content : <SettingsCard>{content}</SettingsCard>
		if (isAdvancedHeading(section, heading))
			return (
				<details key={heading} className="settings-advanced">
					<summary>
						<h2 className="settings-section-title">{heading}</h2>
						<span className="settings-note">Advanced</span>
					</summary>
					{body}
				</details>
			)
		return (
			<Fragment key={heading}>
				{showHeading && <h2 className="settings-section-title">{heading}</h2>}
				{body}
			</Fragment>
		)
	}
	const visible = headings.filter((heading) => hasEngine(heading) || hasBlock(heading))
	// Every page with engine rows says when the list could not be read or is still being read. The
	// page's own blocks keep their place in the tree through that: a block that moved would start
	// over, dropping a dialog that is open in it and what it has just said.
	const ready = !config.loadError && !config.loading
	const shown = ready ? visible : visible.filter(hasBlock)
	return (
		<>
			{ready && config.confirmation && (
				<SettingsConfirmDialog
					onConfirm={config.confirm}
					onCancel={config.dismiss}
					copy={confirmationCopy(config.confirmation.message)}
				/>
			)}
			{ready && unheaded && (
				<SettingsCard>
					{unheaded.rows.map((descriptor) => (
						<ConfigRow
							key={descriptor.path}
							descriptor={descriptor}
							view={config.view as ConfigSettingsView}
							config={config}
						/>
					))}
				</SettingsCard>
			)}
			{shown.map(drawn)}
			{config.loadError ? (
				<div className="settings-config-state">
					<p role="alert" className="settings-error">
						{config.loadError}
					</p>
					<Button variant="outline" size="sm" onClick={config.reload}>
						Try again
					</Button>
				</div>
			) : (
				config.loading && <p className="settings-note">Reading your settings…</p>
			)}
		</>
	)
}

const STACKED_KINDS: readonly string[] = [
	'checks',
	'toggle-checks',
	'levels',
	'screens',
	'list',
	'routing',
	'auto-mode',
	'permission-rules',
	'permission-checks',
	'sites',
]

/** Only collapse familiar controls. An unknown engine row can include a warning in its copy. */
function optionalConfigHelp(descriptor: ConfigSettingDescriptor): boolean {
	if (descriptor.confirm) return false
	const section = placementOfPath(descriptor.path)?.section
	const kind = descriptor.control.kind
	if (section === 'general') return kind === 'text' || kind === 'select'
	if (section === 'notifications') return kind === 'toggle' || kind === 'select'
	// The selected policy and any unmet requirements stay visible in the row.
	if (
		kind === 'select' &&
		[
			'computerUse.browserWindows',
			'computerUse.foreground',
			'computerUse.trail',
			'browser.engine',
		].includes(descriptor.path)
	)
		return true
	if (kind !== 'toggle') return false
	return (
		section === 'appearance' ||
		[
			'modelCatalogueRefresh',
			'closingSummary',
			'computerUse.timings',
			'computerUse.smallScreenshots',
			'computerUse.screenSignal',
			'computerUse.suggestFastModel',
			'computerUse.offerLocalDecision',
			'browser.enabled',
			'browser.keepOpen',
			'codeAnalysis.enabled',
			'memory.recall',
			'memory.identifierGrounding',
			'compaction.autoCompact',
			'compaction.clearStaleResultsAfterIdle',
			'compaction.deduplicateObservations',
			'skills.builtin',
		].includes(descriptor.path)
	)
}

function ConfigRow({
	descriptor,
	view,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	view: ConfigSettingsView
	config: ConfigSettingsControls
}) {
	const state = stateFor(view, descriptor.path)
	const error = config.errors[descriptor.path]
	const control = descriptor.control
	// A layer other than the user's file decides the value: the row shows that value, read-only.
	const locked =
		state?.effective !== undefined &&
		(state.layer === 'project' ||
			state.layer === 'local' ||
			state.layer === 'managed' ||
			state.layer === 'env')
	// Something has forbidden the mode: the row reads off and cannot be changed, whatever is saved.
	const forbidden = state?.turnedOffBy !== undefined
	const shownSet = forbidden || locked ? true : (state?.set ?? false)
	const shownValue = forbidden ? false : locked ? state?.effective : state?.value
	const chosen = locked
		? state?.effective
		: state?.set
			? state.value
			: effectiveDefault(descriptor, view)
	const optionHelp =
		control.kind === 'select' ? control.options.find((o) => o.value === chosen)?.help : undefined
	// The sentence that says who decides the value, when it is not this person's own file.
	const whyFixed = state?.turnedOffBy
		? turnedOffNote(state.turnedOffBy)
		: state?.layer && state.layer !== 'user' && state.env?.value !== ''
			? layerNote(state.layer, state.env, state.set)
			: state?.env
				? environmentNote(state.env)
				: ''
	const meta = [
		unlessRepeated(optionHelp, descriptor.description),
		control.kind === 'number' ? rangeText(control) : '',
		state?.set || locked ? '' : defaultHelper(descriptor, view),
		requirementNote(descriptor, view),
		// A fixed row says why on its own line (the row's managed reason), so it is not said twice.
		locked || forbidden ? '' : whyFixed,
		control.kind === 'file-only' && view.file ? `Config file: ${view.file}.` : '',
	]
		.filter(Boolean)
		.join(' ')
	const lockedByLayer = Boolean(state?.layer && state.layer !== 'user')
	const resettable = !forbidden && descriptor.control.kind !== 'file-only'
	const stacked = STACKED_KINDS.includes(descriptor.control.kind)
	// Beside a switch or a field the button keeps its place, so the row does not grow when a value
	// is saved. Under a wide editor it appears only when there is something to put back.
	const reset =
		resettable && (state?.set || !stacked) ? (
			<DefaultButton
				label={descriptor.label}
				lockedByLayer={lockedByLayer}
				defaultText={defaultLabel(descriptor, view)}
				idle={!state?.set}
				onClick={() => {
					config.discard(descriptor.path)
					void config.change(descriptor.path)
				}}
			/>
		) : null
	return (
		<Row
			id={configSettingId(descriptor.path)}
			label={descriptor.label}
			description={descriptor.description}
			helpOnDemand={optionalConfigHelp(descriptor)}
			meta={meta}
			badge={restartBadge(descriptor)}
			stacked={stacked}
			managed={
				locked || forbidden
					? whyFixed || 'Set somewhere else, so it cannot change here.'
					: undefined
			}
		>
			<div className="settings-config-control" data-inline={stacked ? undefined : ''}>
				{!stacked && reset}
				{/* A disabled fieldset turns off every field and button inside it, whatever the control. */}
				<fieldset disabled={locked || forbidden} className="settings-config-locked">
					<Control
						key={config.resets[descriptor.path] ?? 0}
						descriptor={descriptor}
						value={shownValue}
						set={shownSet}
						view={view}
						config={config}
					/>
				</fieldset>
				{stacked && reset}
				{error && (
					<p role="alert" className="settings-error settings-config-error">
						{error}
					</p>
				)}
			</div>
		</Row>
	)
}

function Control({
	descriptor,
	value,
	set,
	view,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	value: unknown
	set: boolean
	view: ConfigSettingsView
	config: ConfigSettingsControls
}) {
	const control = descriptor.control
	switch (control.kind) {
		case 'toggle':
			return (
				<Switch
					label={descriptor.label}
					checked={set ? value === true : defaultToggle(descriptor, view)}
					onChange={(next) => void config.change(descriptor.path, next)}
				/>
			)
		case 'select':
			return (
				<select
					className="settings-config-input"
					aria-label={descriptor.label}
					value={set && typeof value === 'string' ? value : ''}
					onChange={(event) =>
						void config.change(
							descriptor.path,
							event.target.value === '' ? undefined : event.target.value,
						)
					}
				>
					<option value="">
						{defaultLabel(descriptor, view)
							? `Default · ${defaultLabel(descriptor, view)}`
							: 'Default'}
					</option>
					{control.options.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			)
		case 'toggle-checks':
			return (
				<EventSwitch
					descriptor={descriptor}
					control={control}
					value={set ? value : effectiveDefault(descriptor, view)}
					config={config}
				/>
			)
		case 'toggle-list':
			return (
				<ListSwitch
					descriptor={descriptor}
					control={control}
					value={set ? value : effectiveDefault(descriptor, view)}
					config={config}
				/>
			)
		case 'key':
			return (
				<KeyPicker
					descriptor={descriptor}
					control={control}
					value={value}
					set={set}
					defaultText={defaultLabel(descriptor, view)}
					config={config}
				/>
			)
		case 'levels':
			return (
				<LevelsEditor
					descriptor={descriptor}
					control={control}
					value={set ? value : undefined}
					config={config}
				/>
			)
		case 'screens':
			return (
				<ScreensEditor
					descriptor={descriptor}
					control={control}
					value={value}
					set={set}
					config={config}
				/>
			)
		case 'list':
			return <WordList descriptor={descriptor} control={control} value={value} config={config} />
		case 'checks':
			if (control.allLabel)
				return (
					<ManyChecks
						descriptor={descriptor}
						control={control}
						value={set ? value : effectiveDefault(descriptor, view)}
						config={config}
					/>
				)
			return (
				<Checks
					descriptor={descriptor}
					options={control.options}
					value={set ? value : effectiveDefault(descriptor, view)}
					config={config}
				/>
			)
		case 'number':
			return <NumberInput descriptor={descriptor} control={control} value={value} config={config} />
		case 'text':
			return (
				<TextInput
					descriptor={descriptor}
					placeholder={control.placeholder}
					folderPicker={control.picker === 'folder'}
					multiline={control.multiline === true}
					generate={control.generate}
					fallback={
						control.generate
							? (effectiveDefault(descriptor, view) as string | undefined)
							: undefined
					}
					value={value}
					config={config}
				/>
			)
		case 'model':
			return (
				<ModelSetting descriptor={descriptor} control={control} value={value} config={config} />
			)
		case 'routing':
			return <RoutingEditor descriptor={descriptor} value={value} config={config} />
		case 'auto-mode':
			return (
				<AutoModeEditor descriptor={descriptor} control={control} value={value} config={config} />
			)
		case 'permission-rules':
			return (
				<PermissionRulesEditor
					descriptor={descriptor}
					control={control}
					value={value}
					config={config}
				/>
			)
		case 'permission-checks':
			return (
				<PermissionChecksEditor
					descriptor={descriptor}
					control={control}
					value={value}
					config={config}
				/>
			)
		case 'sites':
			return <SitesEditor descriptor={descriptor} control={control} value={value} config={config} />
		case 'json':
			return (
				<JsonEditor
					descriptor={descriptor}
					example={control.example}
					value={value}
					config={config}
				/>
			)
		case 'file-only':
			return <span className="settings-value">{set ? 'Set in your config file' : 'Not set'}</span>
	}
}

function Checks({
	descriptor,
	options,
	value,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	options: { value: string; label: string }[]
	value: unknown
	config: ConfigSettingsControls
}) {
	const current = Array.isArray(value) ? (value as string[]) : []
	return (
		<fieldset className="settings-choices settings-choices-inline">
			<legend className="sr-only">{descriptor.label}</legend>
			{options.map((option) => (
				<label key={option.value} className="settings-choice">
					<input
						type="checkbox"
						checked={current.includes(option.value)}
						onChange={(event) => {
							const next = event.target.checked
								? [...current, option.value]
								: current.filter((item) => item !== option.value)
							void config.change(descriptor.path, next)
						}}
					/>
					<span className="settings-choice-label">{option.label}</span>
				</label>
			))}
		</fieldset>
	)
}

function NumberInput({
	descriptor,
	control,
	value,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	control: { min?: number; max?: number; unit?: string }
	value: unknown
	config: ConfigSettingsControls
}) {
	const id = useId()
	const saved = typeof value === 'number' ? displayNumber(value, control.unit) : ''
	const typed = control.unit === 'ms' || control.unit === 'tokens'
	const [draft, setDraft] = useState<string>()
	const [local, setLocal] = useState('')
	const text = draft ?? saved
	useUnsavedWork(draft !== undefined && draft !== saved, 'An unsaved setting')
	const commit = async () => {
		if (draft === undefined || draft === saved) return setDraft(undefined)
		const parsed = numberFromText(draft, control)
		if ('error' in parsed) return setLocal(parsed.error)
		setLocal('')
		if (await config.change(descriptor.path, parsed.value)) setDraft(undefined)
	}
	return (
		<span className="settings-config-field">
			<input
				id={id}
				type={typed ? 'text' : 'number'}
				inputMode={typed ? 'text' : 'numeric'}
				className="settings-config-input settings-config-number"
				aria-label={descriptor.label}
				value={text}
				placeholder={numberPlaceholder(descriptor)}
				spellCheck={false}
				min={typed ? undefined : control.min}
				max={typed ? undefined : control.max}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={() => void commit()}
				onKeyDown={(event) => {
					if (event.key === 'Enter') void commit()
				}}
			/>
			{control.unit && control.unit !== 'ms' && (
				<span className="settings-config-unit">{control.unit}</span>
			)}
			{local && (
				<span role="alert" className="settings-error settings-config-error">
					{local}
				</span>
			)}
		</span>
	)
}

function TextInput({
	descriptor,
	placeholder,
	folderPicker,
	multiline,
	generate,
	fallback,
	value,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	placeholder?: string
	/** A small button makes up another name and saves it. */
	generate?: 'machine-name'
	/** Shown in the box while nothing is saved: the name made up for this machine. */
	fallback?: string
	/** A button beside the box chooses a folder with the system picker. */
	folderPicker?: boolean
	/** Prose: a box that wraps and keeps line breaks; Ctrl+Enter or leaving it saves. */
	multiline?: boolean
	value: unknown
	config: ConfigSettingsControls
}) {
	const saved = typeof value === 'string' ? value : ''
	const [draft, setDraft] = useState<string>()
	const [pickError, setPickError] = useState('')
	useUnsavedWork(draft !== undefined && draft !== saved, 'An unsaved setting')
	const pick = folderPicker ? config.tools?.pickFolder : undefined
	const commit = async () => {
		const action = textCommitAction(draft, saved)
		if (action === 'nothing') return
		if (action === 'discard') {
			// Typed back to what is saved: the refusal shown for the earlier text no longer applies.
			setDraft(undefined)
			return config.discard(descriptor.path)
		}
		const ok = await config.change(descriptor.path, draft?.trim() === '' ? undefined : draft)
		if (ok) setDraft(undefined)
	}
	if (multiline) {
		return (
			<TextSummary
				label={descriptor.label}
				text={saved}
				description={descriptor.description}
				placeholder={placeholder ?? ''}
				error={config.errors[descriptor.path]}
				saveText={(next) => {
					config.discard(descriptor.path)
					return config.change(descriptor.path, next.trim() === '' ? undefined : next)
				}}
			/>
		)
	}
	const box = (
		<input
			type="text"
			className="settings-config-input settings-config-wide"
			aria-label={descriptor.label}
			value={draft ?? (saved || fallback || '')}
			placeholder={placeholder ?? ''}
			spellCheck={false}
			onChange={(event) => setDraft(event.target.value)}
			onBlur={() => void commit()}
			onKeyDown={(event) => {
				if (event.key === 'Enter') void commit()
			}}
		/>
	)
	if (generate) {
		return (
			<>
				{box}
				<Button
					variant="outline"
					size="sm"
					aria-label={`Generate another ${descriptor.label.toLowerCase()}`}
					onClick={() => {
						setDraft(undefined)
						config.discard(descriptor.path)
						void config.change(
							descriptor.path,
							generateAnotherMachineName(draft ?? (saved || fallback)),
						)
					}}
				>
					Generate another
				</Button>
			</>
		)
	}
	if (!pick) return box
	return (
		<>
			{box}
			<Button
				variant="outline"
				size="sm"
				aria-label={`Choose folder for ${descriptor.label}`}
				onClick={() => {
					setPickError('')
					pick().then(
						(picked) => {
							if (picked) void config.change(descriptor.path, picked)
						},
						() => setPickError('The folder picker did not open.'),
					)
				}}
			>
				Choose folder
			</Button>
			{pickError && (
				<p role="alert" className="settings-error settings-config-error">
					{pickError}
				</p>
			)}
		</>
	)
}

function JsonEditor({
	descriptor,
	example,
	value,
	config,
}: {
	descriptor: ConfigSettingDescriptor
	example: string
	value: unknown
	config: ConfigSettingsControls
}) {
	return (
		<TextSummary
			label={descriptor.label}
			text={jsonText(value)}
			description={descriptor.description}
			placeholder={`For example: ${example}`}
			mono
			rows={10}
			error={config.errors[descriptor.path]}
			saveText={(next) => {
				config.discard(descriptor.path)
				return config.change(descriptor.path, next.trim() === '' ? undefined : next)
			}}
		/>
	)
}
