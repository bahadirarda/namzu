import { Plus } from 'lucide-react'
import { type RefObject, useEffect, useRef, useState } from 'react'
import type {
	CustomEndpointAction,
	CustomEndpointView,
	CustomEndpointsView,
} from '../shared/custom-endpoint-protocol.js'
import { customEndpointOutcome } from './provider-connections-model.js'
import { DialogField, SettingsDialog } from './settings-dialog.js'
import { Button } from './ui/button.js'

export interface CustomEndpointsControls {
	view: CustomEndpointsView
	editing: CustomEndpointView | 'new' | undefined
	pending: boolean
	status: string | undefined
	error: string | undefined
	/** The error of the last save, shown inside the open dialog. */
	formError: string | undefined
	perform(input: CustomEndpointAction): Promise<boolean>
	open(target: CustomEndpointView | 'new'): void
	close(): void
}

/** The endpoints, what is being added or changed, and what the last action said. */
export function useCustomEndpoints(): CustomEndpointsControls | undefined {
	const [view, setView] = useState<CustomEndpointsView>()
	const [editing, setEditing] = useState<CustomEndpointView | 'new'>()
	const [pending, setPending] = useState(false)
	const [status, setStatus] = useState<string>()
	const [error, setError] = useState<string>()
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const read = api?.customEndpoints
	const act = api?.customEndpointAction
	useEffect(() => {
		let current = true
		void read?.()
			.then((result) => {
				if (current) setView(result)
			})
			.catch(() => {})
		return () => {
			current = false
		}
	}, [read])
	if (!view || !act) return undefined

	const perform = async (input: CustomEndpointAction): Promise<boolean> => {
		setPending(true)
		setError(undefined)
		setStatus(undefined)
		try {
			const outcome = await act(input)
			if ('status' in outcome) {
				setStatus(customEndpointOutcome[outcome.status])
				return false
			}
			setView(outcome)
			setEditing(undefined)
			return true
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : 'The endpoint action failed.')
			return false
		} finally {
			setPending(false)
		}
	}
	return {
		view,
		editing,
		pending,
		status: editing ? undefined : status,
		error: editing ? undefined : error,
		// A refusal or a failed check is told inside the open dialog, not on the page behind it.
		formError: editing ? (error ?? status) : undefined,
		perform,
		open: (target) => {
			setError(undefined)
			setStatus(undefined)
			setEditing(target)
		},
		close: () => {
			setEditing(undefined)
			setError(undefined)
		},
	}
}

/** Add endpoint, at the right of the section's title. Nothing when the endpoints are fixed. */
export function AddEndpointButton({
	endpoints,
	opener,
}: {
	endpoints: CustomEndpointsControls | undefined
	opener: RefObject<HTMLButtonElement | null>
}) {
	if (!endpoints?.view.editable) return null
	return (
		<Button
			ref={opener}
			size="sm"
			variant="outline"
			disabled={endpoints.pending}
			onClick={() => endpoints.open('new')}
		>
			<Plus aria-hidden="true" />
			Add endpoint
		</Button>
	)
}

export function CustomEndpoints({
	endpoints,
	addOpener,
}: {
	endpoints: CustomEndpointsControls | undefined
	addOpener: RefObject<HTMLButtonElement | null>
}) {
	const editOpener = useRef<HTMLButtonElement | null>(null)
	if (!endpoints) return null
	const { view, editing, pending, status, error, perform } = endpoints
	return (
		<section aria-label="Custom model endpoints">
			<p className="settings-help">
				Saved endpoints appear in the model picker. Connection changes apply when a conversation
				opens or changes models.
			</p>
			{!view.editable && (
				<p className="settings-help">
					These endpoints are set for this launch, by a profile, or by managed settings.
				</p>
			)}
			{view.endpoints.length > 0 && (
				<ul className="models-list">
					{view.endpoints.map((endpoint) => (
						<li key={endpoint.id} className="models-row">
							<h3 className="models-row-name">{endpoint.name}</h3>
							<div className="models-row-actions">
								<Button
									size="sm"
									variant="outline"
									disabled={pending || !!editing}
									aria-label={`Check endpoint ${endpoint.name}`}
									onClick={() => void perform({ action: 'check', id: endpoint.id })}
								>
									Check
								</Button>
								{view.editable && (
									<>
										<Button
											size="sm"
											variant="outline"
											disabled={pending || !!editing}
											aria-label={`Edit endpoint ${endpoint.name}`}
											onClick={(event) => {
												editOpener.current = event.currentTarget
												endpoints.open(endpoint)
											}}
										>
											Edit
										</Button>
										<Button
											size="sm"
											variant="outline"
											disabled={pending || !!editing}
											aria-label={`Remove endpoint ${endpoint.name}`}
											onClick={() => void perform({ action: 'remove', id: endpoint.id })}
										>
											Remove
										</Button>
									</>
								)}
							</div>
						</li>
					))}
				</ul>
			)}
			{editing && (
				<EndpointDialog
					key={editing === 'new' ? 'new' : editing.id}
					current={editing === 'new' ? undefined : editing}
					pending={pending}
					error={endpoints.formError}
					save={perform}
					cancel={endpoints.close}
					returnFocus={() => (editing === 'new' ? addOpener.current : editOpener.current)}
				/>
			)}
			{status && <output>{status}</output>}
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
		</section>
	)
}

function EndpointDialog({
	current,
	pending,
	error,
	save,
	cancel,
	returnFocus,
}: {
	current?: CustomEndpointView | undefined
	pending: boolean
	error: string | undefined
	save(input: CustomEndpointAction): Promise<boolean>
	cancel(): void
	returnFocus: () => HTMLElement | null
}) {
	const formRef = useRef<HTMLDivElement>(null)
	const [missing, setMissing] = useState('')
	const submit = () => {
		const root = formRef.current
		if (!root) return
		const read = (name: string) => {
			const element = root.querySelector<
				HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
			>(`[name="${name}"]`)
			return element
		}
		const field = (name: string) => (read(name)?.value ?? '').trim()
		const lines = (name: string) =>
			field(name)
				.split('\n')
				.map((part) => part.trim())
				.filter(Boolean)
		const name = field('name')
		const baseUrl = field('baseUrl')
		const models = lines('models')
		if (!name || !baseUrl || models.length === 0) {
			setMissing('Fill in the name, the base URL and at least one model ID.')
			return
		}
		setMissing('')
		const credential = field('credential')
		const credentialBox = read('credential')
		if (credentialBox instanceof HTMLInputElement) credentialBox.value = ''
		const clear = read('clear')
		const endpoint = {
			name,
			baseUrl,
			wireKind:
				field('wireKind') === 'messages' ? ('messages' as const) : ('chat-completions' as const),
			models,
			headerNames: lines('headers'),
			...keptContextWindow(current?.contextWindow, models),
		}
		void save(
			current
				? {
						action: 'change',
						id: current.id,
						endpoint,
						...(credential
							? { credential }
							: clear instanceof HTMLInputElement && clear.checked
								? { credential: null }
								: {}),
					}
				: { action: 'add', endpoint, ...(credential ? { credential } : {}) },
		)
	}
	return (
		<SettingsDialog
			name="endpoint"
			title={current ? `Edit ${current.name}` : 'Add endpoint'}
			description="Connect a model service you run or rent. Its models appear in the model picker."
			submitLabel={current ? 'Save endpoint' : 'Add endpoint'}
			busy={pending}
			error={missing || error}
			onSubmit={submit}
			onCancel={cancel}
			returnFocus={returnFocus}
		>
			<div ref={formRef} className="custom-endpoint-fields">
				<DialogField label="Endpoint name">
					<input name="name" required maxLength={100} defaultValue={current?.name} />
				</DialogField>
				<DialogField label="Base URL">
					<input
						name="baseUrl"
						type="url"
						required
						maxLength={2047}
						defaultValue={current?.baseUrl}
					/>
				</DialogField>
				<DialogField label="Wire format">
					<select name="wireKind" defaultValue={current?.wireKind}>
						<option value="chat-completions">Chat Completions</option>
						<option value="messages">Messages</option>
					</select>
				</DialogField>
				<DialogField label="Model IDs, one per line">
					<textarea name="models" required rows={3} defaultValue={current?.models.join('\n')} />
				</DialogField>
				<DialogField label="Credential header names, one per line (optional)">
					<textarea name="headers" rows={2} defaultValue={current?.headerNames?.join('\n')} />
				</DialogField>
				<DialogField label="Credential (optional)">
					<input name="credential" type="password" autoComplete="off" maxLength={4096} />
				</DialogField>
				{current && (
					<>
						<p className="settings-help">
							Enter a credential again if you change the name, URL, wire format or header names.
						</p>
						<label className="settings-edit-check">
							<input type="checkbox" name="clear" /> Clear saved credential
						</label>
					</>
				)}
			</div>
		</SettingsDialog>
	)
}

/** The context window written in the settings file, kept through an edit (per-model entries only for models still listed). */
function keptContextWindow(
	stated: number | Record<string, number> | undefined,
	models: readonly string[],
): { contextWindow?: number | Record<string, number> } {
	if (stated === undefined) return {}
	if (typeof stated === 'number') return { contextWindow: stated }
	const kept = Object.fromEntries(
		Object.entries(stated).filter(([model]) => models.includes(model)),
	)
	return Object.keys(kept).length > 0 ? { contextWindow: kept } : {}
}
