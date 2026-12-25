import { useId, useRef, useState } from 'react'
import type { DecisionModelView } from '../shared/decision-model-protocol.js'
import type { ProviderConnectionView } from '../shared/protocol.js'
import { AddEndpointButton, CustomEndpoints, useCustomEndpoints } from './custom-endpoints.js'
import {
	connectableModels,
	decisionReadyRow,
	foldOpensByDefault,
	iconKey,
	readyModels,
	showsLimitsNote,
} from './first-run-model.js'
import { modelName } from './first-run-model.js'
import { FoldChevron } from './fold-chevron.js'
import { CheckIcon, CloudIcon, PlusIcon, ProviderIcons, ServerIcon } from './icons.js'
import { keyProblem } from './provider-connections-model.js'
import { ProviderSignIn } from './provider-sign-in.js'
import { Button } from './ui/button.js'
import type { ProviderConnectionsControls } from './use-provider-connections.js'

function ModelIcon({ name }: { name: string }) {
	if (name === 'local') return <ServerIcon aria-hidden="true" />
	const Icon = ProviderIcons.get(name) ?? CloudIcon
	return <Icon aria-hidden="true" />
}

/**
 * The models band: what is ready, a note about usage limits, and a fold with the rest. Connecting
 * runs the sign-in and key flows Settings already has, inline and without a terminal command.
 */
export function ModelsBand({
	connections,
	productName,
	decision,
}: {
	connections: ProviderConnectionsControls
	productName: string
	/** The decision model, when the engine can say; a ready one gets its own row. */
	decision?: DecisionModelView | null
}) {
	const decisionRow = decisionReadyRow(decision)
	const { rows, loading, error, supported } = connections
	const loaded = !loading || rows.length > 0
	const ready = readyModels(rows)
	const more = connectableModels(rows)
	const [chosen, setChosen] = useState<boolean>()
	// Once the list opened because nothing was ready, a later connection never closes it again.
	const pinned = useRef(false)
	if (foldOpensByDefault(rows, loaded)) pinned.current = true
	const open = chosen ?? pinned.current
	const endpoints = useCustomEndpoints()
	const endpointOpener = useRef<HTMLButtonElement | null>(null)
	const listId = useId()
	return (
		<section className="first-run-band" aria-label="Models">
			<h2 className="first-run-label">Models</h2>
			<div className="first-run-rows">
				{!supported ? (
					<p className="first-run-note">
						This version of {productName} can’t connect models from here. Update it, then come back.
					</p>
				) : !loaded ? (
					<p className="first-run-note first-run-placeholder">Looking for your models…</p>
				) : error && rows.length === 0 ? (
					<div className="first-run-row">
						<p className="first-run-note" role="alert">
							Could not check your models.
						</p>
						<Button size="xs" variant="outline" onClick={connections.reload}>
							Try again
						</Button>
					</div>
				) : (
					ready.map((model) => (
						<div className="first-run-row" key={model.id} data-ready>
							<span className="first-run-icon">
								<ModelIcon name={model.icon} />
							</span>
							<span className="first-run-copy">
								<span className="first-run-name">{model.name}</span>
								<span className="first-run-detail">{model.detail}</span>
							</span>
							<span className="first-run-ready">
								<CheckIcon aria-hidden="true" />
								Ready
							</span>
						</div>
					))
				)}
				{decisionRow && (
					<div className="first-run-row" data-ready data-decision>
						<span className="first-run-icon">
							<ServerIcon aria-hidden="true" />
						</span>
						<span className="first-run-copy">
							<span className="first-run-name">{decisionRow.name}</span>
							<span className="first-run-detail">{decisionRow.detail}</span>
						</span>
						<span className="first-run-ready">
							<CheckIcon aria-hidden="true" />
							Ready
						</span>
					</div>
				)}
				{showsLimitsNote(rows) && (
					<p className="first-run-note">
						{productName} reads these sign-ins to show your usage limits on the Usage page.
					</p>
				)}
				{supported && loaded && (
					<>
						<button
							type="button"
							className="first-run-row first-run-fold"
							aria-expanded={open}
							aria-controls={listId}
							onClick={() => setChosen(!open)}
						>
							<span className="first-run-icon">
								<PlusIcon aria-hidden="true" />
							</span>
							<span className="first-run-name" data-plain={ready.length === 0 ? undefined : ''}>
								{ready.length === 0 ? 'Connect a model' : 'Add more models'}
							</span>
							{!open && (
								<span className="first-run-stack" aria-hidden="true">
									{more.slice(0, 4).map((row) => (
										<ModelIcon key={row.id} name={iconKey(row)} />
									))}
								</span>
							)}
							<span className="first-run-chevron" data-open={open || undefined}>
								<FoldChevron />
							</span>
						</button>
						{open && (
							<div id={listId} className="first-run-grid">
								{more.map((row) => (
									<ConnectCell key={row.id} row={row} connections={connections} />
								))}
								{endpoints?.view.editable && (
									<div className="first-run-cell first-run-cell-wide">
										<span className="first-run-name">Another provider, or your own endpoint</span>
										<AddEndpointButton endpoints={endpoints} opener={endpointOpener} />
									</div>
								)}
							</div>
						)}
						<div hidden>
							<CustomEndpoints endpoints={endpoints} addOpener={endpointOpener} />
						</div>
					</>
				)}
			</div>
		</section>
	)
}

function ConnectCell({
	row,
	connections,
}: { row: ProviderConnectionView; connections: ProviderConnectionsControls }) {
	const [mode, setMode] = useState<'idle' | 'sign-in' | 'key'>('idle')
	const [draft, setDraft] = useState('')
	const [problem, setProblem] = useState<string>()
	const input = useRef<HTMLInputElement>(null)
	const inputId = useId()
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const signIn =
		row.canSignIn &&
		api?.startProviderSignIn &&
		api.providerSignInStatus &&
		api.cancelProviderSignIn &&
		api.completeProviderSignIn
			? {
					startProviderSignIn: api.startProviderSignIn,
					providerSignInStatus: api.providerSignInStatus,
					cancelProviderSignIn: api.cancelProviderSignIn,
					completeProviderSignIn: api.completeProviderSignIn,
				}
			: undefined
	const busy = connections.busy === row.id
	const name = modelName(row)
	const save = async () => {
		const found = keyProblem(draft)
		if (found) {
			setProblem(found)
			input.current?.focus()
			return
		}
		// The key leaves component state before anything is awaited and is never shown again.
		const key = draft
		setDraft('')
		setProblem(undefined)
		const saved = await connections.save(row.id, key)
		if (!saved) input.current?.focus()
		else setMode('idle')
	}
	return (
		<div className="first-run-cell" data-mode={mode} data-provider={row.id}>
			<span className="first-run-cell-head">
				<span className="first-run-icon">
					<ModelIcon name={iconKey(row)} />
				</span>
				<span className="first-run-name">{name}</span>
				<Button
					size="xs"
					variant="outline"
					disabled={connections.busy !== undefined || mode !== 'idle'}
					aria-label={`Connect ${name}`}
					onClick={() => setMode(signIn ? 'sign-in' : 'key')}
				>
					Connect
				</Button>
			</span>
			{mode === 'sign-in' && signIn && (
				<ProviderSignIn
					api={signIn}
					provider={row.id}
					label={name}
					reload={connections.reload}
					disabled={false}
					connected={false}
					autoStart
					// Microsoft's sign-in runs in a window of Namzu's own: there is no code to paste.
					windowed={row.id === 'm365copilot'}
				/>
			)}
			{mode === 'key' && (
				<form
					className="first-run-key"
					onSubmit={(event) => {
						event.preventDefault()
						void save()
					}}
				>
					<label className="first-run-detail" htmlFor={inputId}>
						Paste your {name} key
					</label>
					<span className="first-run-key-line">
						<input
							ref={input}
							id={inputId}
							type="password"
							className="models-key-input"
							autoComplete="off"
							autoCapitalize="off"
							autoCorrect="off"
							spellCheck={false}
							value={draft}
							disabled={busy}
							aria-invalid={problem ? true : undefined}
							onChange={(event) => {
								setDraft(event.target.value)
								if (problem) setProblem(undefined)
							}}
						/>
						<Button size="xs" type="submit" disabled={busy || draft.length === 0}>
							Save
						</Button>
						<Button
							size="xs"
							variant="ghost"
							type="button"
							disabled={busy}
							onClick={() => {
								setDraft('')
								setProblem(undefined)
								setMode('idle')
							}}
						>
							Cancel
						</Button>
					</span>
				</form>
			)}
			{mode === 'key' && (problem || connections.error) && (
				<p className="first-run-problem" role="alert">
					{problem ?? connections.error}
				</p>
			)}
		</div>
	)
}
