import { useEffect, useState } from 'react'
import type {
	DecisionLocalModelView,
	DecisionModelView,
} from '../shared/decision-model-protocol.js'
import {
	API_KIND_LABELS,
	type ApiDraft,
	DECISION_PLACE_LABELS,
	DECISION_POINT_ROWS,
	EMPTY_API_DRAFT,
	TYPED_SERVICE_PRIVACY_LINE,
	apiDraftChange,
	apiDraftProblem,
	availablePlaces,
	downloadLine,
	getConfirmation,
	localModelAction,
	machineLine,
	modelInUse,
	otherInstalledModels,
	pointNote,
	privacyLine,
} from './decision-model-model.js'
import { Row, SegmentedControl, SelectControl, Switch } from './settings-row.js'
import { SetupChatStatus } from './setup-chat-status.js'
import { Button } from './ui/button.js'
import type { DecisionModelControls } from './use-decision-model.js'
import { useSetupChat } from './use-setup-chat.js'
import './decision-model-section.css'

/**
 * Settings, Models, Decision model: where the second model runs (through an API, on this
 * computer, or off), which model, a test, and a switch for each place it helps. Every call goes
 * through the engine bridge; a key typed here is sent once and never shown again.
 */
export function DecisionModelSection({ control }: { control: DecisionModelControls }) {
	const { view } = control
	if (control.loading && !view) return <p className="settings-note">Looking at this computer…</p>
	if (!view)
		return control.error ? (
			<p className="settings-error" role="alert">
				{control.error}
			</p>
		) : null
	return <DecisionModelRows view={view} control={control} />
}

function DecisionModelRows({
	view,
	control,
}: { view: DecisionModelView; control: DecisionModelControls }) {
	const { place } = control
	const places = availablePlaces(view)
	const setup = useSetupChat(typeof window === 'undefined' ? undefined : window.namzu)
	// A finished job changes what the engine reads: the section shows the connected model.
	const finished = setup.state.kind === 'done'
	// biome-ignore lint/correctness/useExhaustiveDependencies: reload only when the job finishes
	useEffect(() => {
		if (finished) control.reload()
	}, [finished])
	// The button shows while the engine offers it (nothing connected, no server found, a computer big
	// enough, the person has not said Off) and while its job is on screen.
	const setupShown = setup.state.kind !== 'idle' || (view.setupRecipe && place !== 'api')
	return (
		// The editor stands where the file-only row did, so a search for that row still lands.
		<div className="decision-section" data-place={place} id="setting-cfg-decision">
			<Row
				id="decision-place"
				label="Where the decision model runs"
				description="A second, small model that makes Namzu’s small decisions more accurate."
				stacked
				below={
					<>
						{view.connection && view.place !== 'off' && place === view.place && (
							<p className="decision-line" data-connected>
								{view.connection.label}
							</p>
						)}
						{view.connection?.paused && place === view.place && (
							<p className="settings-note" data-paused>
								{view.connection.paused}
							</p>
						)}
						<p className="settings-note">{privacyLine(place, view.subscriptions?.[0]?.privacy)}</p>
						{view.switchedOff && (
							<p className="settings-note">
								NAMZU_NO_DECISION is set for this engine, so no question is asked until it is
								removed.
							</p>
						)}
					</>
				}
			>
				<SegmentedControl
					label="Where the decision model runs"
					value={place}
					options={places.map((value) => ({ value, label: DECISION_PLACE_LABELS[value] }))}
					disabled={control.busy}
					onChange={(next) => void control.choosePlace(next)}
				/>
			</Row>
			{setupShown && (
				<Row
					id="decision-setup"
					label="Set up a model on this computer"
					description="Namzu opens a conversation and does the install with you, step by step."
					stacked
					below={
						<SetupChatStatus
							state={setup.state}
							controller={setup.controller}
							onUseApi={() => void control.choosePlace('api')}
						/>
					}
				>
					{setup.state.kind === 'idle' && view.setupRecipe && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={control.busy}
							onClick={() => void setup.controller.start(view.setupRecipe as string)}
						>
							Set it up for me
						</Button>
					)}
				</Row>
			)}
			{place === 'subscription' && <SubscriptionRows view={view} control={control} />}
			{place === 'api' && <ApiRows view={view} control={control} />}
			{place === 'local' && view.local && <LocalRows view={view} control={control} />}
			{control.error && (
				<p className="settings-error" role="alert">
					{control.error}
				</p>
			)}
			{view.place !== 'off' && view.connection && (
				<>
					<Row
						id="decision-test"
						label="Test the connection"
						description="Asks one short question and says how it went."
						stacked
						below={
							<output className="decision-result" data-tone={toneOf(control)} aria-live="polite">
								{control.testing ? (control.testNote ?? 'Testing…') : control.test?.text}
							</output>
						}
					>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={control.testing || control.busy}
							onClick={control.runTest}
						>
							Test
						</Button>
					</Row>
					<PointRows view={view} control={control} />
				</>
			)}
		</div>
	)
}

function SubscriptionRows({
	view,
	control,
}: { view: DecisionModelView; control: DecisionModelControls }) {
	const found = view.subscriptions ?? []
	return (
		<Row
			id="decision-subscription"
			label="Your subscriptions"
			description="Small calls, no extra key, no download."
			stacked
			below={
				<ul className="decision-models" aria-label="Your subscriptions">
					{found.map((item) => {
						const inUse =
							view.place === 'subscription' &&
							view.connection?.address === `subscription:${item.route}`
						return (
							<li key={item.route} className="decision-model" data-subscription={item.route}>
								<div className="decision-model-copy">
									<span className="decision-model-name">{item.label}</span>
									{item.privacy && <span className="decision-model-detail">{item.privacy}</span>}
								</div>
								<span className="decision-model-action">
									{inUse ? (
										<span className="decision-mark">In use</span>
									) : (
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={control.busy}
											onClick={() =>
												void control.change({ place: 'subscription', route: item.route })
											}
										>
											Use
										</Button>
									)}
								</span>
							</li>
						)
					})}
				</ul>
			}
		/>
	)
}

function toneOf(control: DecisionModelControls): 'good' | 'note' | 'bad' | undefined {
	if (!control.test || control.testing) return undefined
	if (!control.test.ok) return 'bad'
	return control.test.uncalibrated ? 'note' : 'good'
}

function PointRows({ view, control }: { view: DecisionModelView; control: DecisionModelControls }) {
	return (
		<>
			<h3 className="decision-subheading">What it helps with</h3>
			{DECISION_POINT_ROWS.filter(
				// A click cannot wait for a call to a subscription, so that point is never asked there.
				(point) => !(point.id === 'pick' && view.place === 'subscription'),
			).map((point) => {
				const mode = view.points[point.id]
				return (
					<Row
						key={point.id}
						id={`decision-point-${point.id}`}
						label={point.label}
						description={point.help}
						{...(pointNote(mode) ? { meta: pointNote(mode) as string } : {})}
					>
						<Switch
							label={point.label}
							checked={mode === 'on'}
							disabled={control.busy}
							onChange={(on) => void control.change({ point: point.id, mode: on ? 'on' : 'off' })}
						/>
					</Row>
				)
			})}
		</>
	)
}

export function ApiRows({
	view,
	control,
	initialDraft,
}: {
	view: DecisionModelView
	control: DecisionModelControls
	/** The service shown first; the first service by default. */
	initialDraft?: Partial<ApiDraft>
}) {
	const [draft, setDraft] = useState<ApiDraft>({ ...EMPTY_API_DRAFT, ...initialDraft })
	const [shown, setShown] = useState(false)
	// Typed here and not yet connected: only the button saves this form.
	const [typed, setTyped] = useState(false)
	const set = (patch: Partial<ApiDraft>) => {
		if (!('kind' in patch)) setTyped(true)
		setDraft((current) => ({ ...current, ...patch }))
		setShown(false)
	}
	const problem = apiDraftProblem(draft)
	const connected = view.place === 'api' && view.connection
	return (
		<Row
			id="decision-api"
			label={connected ? 'Change the connection' : 'Connect a service'}
			description="The key stays on this computer, in Namzu’s private folder, and is never shown again."
			stacked
			below={
				<form
					className="decision-form"
					data-unsaved={typed || undefined}
					onSubmit={(event) => {
						event.preventDefault()
						if (problem) {
							setShown(true)
							return
						}
						void control.change(apiDraftChange(draft)).then((done) => {
							if (!done) return
							setTyped(false)
							setDraft((current) => ({ ...current, key: '' }))
						})
					}}
				>
					<div className="decision-field">
						<span>Service</span>
						<SelectControl
							label="Service"
							value={draft.kind}
							disabled={control.busy}
							onChange={(value) => set({ kind: value as ApiDraft['kind'] })}
						>
							{(Object.keys(API_KIND_LABELS) as ApiDraft['kind'][]).map((kind) => (
								<option key={kind} value={kind}>
									{API_KIND_LABELS[kind]}
								</option>
							))}
						</SelectControl>
					</div>
					{draft.kind === 'azure' && (
						<>
							<TextField
								label="Resource address"
								value={draft.endpoint}
								placeholder="https://your-resource.services.ai.azure.com"
								disabled={control.busy}
								onChange={(endpoint) => set({ endpoint })}
							/>
							<TextField
								label="Deployment name"
								value={draft.deployment}
								disabled={control.busy}
								onChange={(deployment) => set({ deployment })}
							/>
						</>
					)}
					{draft.kind === 'http' && (
						<TextField
							label="Service address"
							value={draft.url}
							placeholder="https://"
							disabled={control.busy}
							onChange={(url) => set({ url })}
						/>
					)}
					{draft.kind !== 'azure' && (
						<TextField
							label={draft.kind === 'openai' ? 'Model (optional)' : 'Model'}
							value={draft.model}
							disabled={control.busy}
							onChange={(model) => set({ model })}
						/>
					)}
					{draft.kind === 'openai' && <p className="settings-note">{TYPED_SERVICE_PRIVACY_LINE}</p>}
					<TextField
						label={
							draft.kind === 'azure'
								? 'Key (optional, a sign-in works too)'
								: draft.kind === 'openai'
									? 'API key (optional, one Namzu already has is reused)'
									: 'Key'
						}
						value={draft.key}
						secret
						disabled={control.busy}
						onChange={(key) => set({ key })}
					/>
					{shown && problem && (
						<p className="settings-error" role="alert">
							{problem}
						</p>
					)}
					<div className="decision-actions">
						<Button type="submit" size="sm" disabled={control.busy}>
							{connected ? 'Save changes' : 'Connect'}
						</Button>
					</div>
				</form>
			}
		/>
	)
}

function TextField({
	label,
	value,
	onChange,
	disabled,
	placeholder,
	secret,
}: {
	label: string
	value: string
	onChange: (value: string) => void
	disabled?: boolean
	placeholder?: string
	secret?: boolean
}) {
	return (
		<label className="decision-field">
			<span>{label}</span>
			<input
				className="settings-config-input"
				type={secret ? 'password' : 'text'}
				value={value}
				disabled={disabled}
				placeholder={placeholder}
				autoComplete="off"
				autoCapitalize="off"
				autoCorrect="off"
				spellCheck={false}
				maxLength={2048}
				onChange={(event) => onChange(event.target.value)}
			/>
		</label>
	)
}

function LocalRows({ view, control }: { view: DecisionModelView; control: DecisionModelControls }) {
	const local = view.local
	const [confirming, setConfirming] = useState<string>()
	if (!local) return null
	const others = otherInstalledModels(local)
	const downloading = control.getting !== undefined
	return (
		<Row
			id="decision-local"
			label="Models for this computer"
			description={machineLine(local)}
			stacked
			below={
				<>
					<ul className="decision-models" aria-label="Models for this computer">
						{local.models.map((model) => (
							<LocalModelItem
								key={model.id}
								model={model}
								inUse={modelInUse(view, model)}
								confirming={confirming === model.id}
								downloading={control.getting === model.id}
								progress={control.getting === model.id ? control.progress : undefined}
								locked={control.busy || downloading}
								onUse={(url, name) => void control.change({ place: 'local', url, model: name })}
								onAsk={() => setConfirming(model.id)}
								onCancel={() => setConfirming(undefined)}
								onStop={control.cancelGet}
								onGet={(url) => {
									setConfirming(undefined)
									void control.get(model.id, url)
								}}
							/>
						))}
						{others.map(({ server, name }) => (
							<li key={`${server.url}|${name}`} className="decision-model">
								<div className="decision-model-copy">
									<span className="decision-model-name">{name}</span>
									<span className="decision-model-detail">Already on {server.label}.</span>
								</div>
								<span className="decision-model-action">
									{view.place === 'local' && view.connection?.model === name ? (
										<span className="decision-mark">In use</span>
									) : (
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={control.busy || downloading}
											onClick={() =>
												void control.change({ place: 'local', url: server.url, model: name })
											}
										>
											Use
										</Button>
									)}
								</span>
							</li>
						))}
					</ul>
					{control.getResult && (
						<output
							className="decision-result"
							data-tone={control.getResult.ok ? 'good' : 'bad'}
							aria-live="polite"
						>
							{control.getResult.text}
						</output>
					)}
				</>
			}
		/>
	)
}

function LocalModelItem({
	model,
	inUse,
	confirming,
	downloading,
	progress,
	locked,
	onUse,
	onAsk,
	onCancel,
	onStop,
	onGet,
}: {
	model: DecisionLocalModelView
	inUse: boolean
	confirming: boolean
	downloading: boolean
	progress?: { percent: number; completedBytes: number; totalBytes: number }
	locked: boolean
	onUse: (url: string, name: string) => void
	onAsk: () => void
	onCancel: () => void
	onStop: () => void
	onGet: (url: string) => void
}) {
	const action = localModelAction(model)
	const facts = [model.sizeNote, model.licence].filter(Boolean).join(' · ')
	return (
		<li className="decision-model" data-model={model.id}>
			<div className="decision-model-copy">
				<span className="decision-model-name">
					{model.label}
					{model.recommended && (
						<span className="decision-mark" data-kind="recommended">
							Recommended for this computer
						</span>
					)}
				</span>
				<span className="decision-model-detail">{model.summary}</span>
				<span className="decision-model-detail">{facts}</span>
				{model.caveat && <span className="decision-model-detail">{model.caveat}</span>}
				{action.kind === 'command' && (
					<span className="decision-model-detail">
						Namzu cannot download this one. Run <code>{action.command}</code>, then reopen this
						page.
					</span>
				)}
				{confirming && action.kind === 'get' && (
					<fieldset className="decision-model-ask">
						<legend className="sr-only">Confirm the download</legend>
						<span>{getConfirmation(model)}</span>
						<span className="decision-model-ask-buttons">
							<Button type="button" size="sm" variant="outline" onClick={() => onGet(action.url)}>
								Download
							</Button>
							<Button type="button" size="sm" variant="ghost" onClick={onCancel}>
								Cancel
							</Button>
						</span>
					</fieldset>
				)}
				{downloading && (
					<span className="decision-model-detail" aria-live="polite">
						{downloadLine(model.label, progress)}
					</span>
				)}
			</div>
			<span className="decision-model-action">
				{inUse ? (
					<span className="decision-mark">In use</span>
				) : action.kind === 'use' ? (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={locked}
						onClick={() => onUse(action.url, action.name)}
					>
						Use
					</Button>
				) : action.kind === 'get' && !confirming ? (
					<Button type="button" variant="outline" size="sm" disabled={locked} onClick={onAsk}>
						{downloading ? 'Downloading…' : 'Get'}
					</Button>
				) : null}
				{downloading && (
					<Button type="button" variant="ghost" size="sm" onClick={onStop}>
						Stop
					</Button>
				)}
			</span>
		</li>
	)
}
