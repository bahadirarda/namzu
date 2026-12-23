import { LoaderCircle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ProviderConnectionView } from '../shared/protocol.js'
import { AddEndpointButton, CustomEndpoints, useCustomEndpoints } from './custom-endpoints.js'
import {
	MICROSOFT_SIGN_IN_NOTE,
	REJECTED_KEY_STATUS,
	connectedCount,
	connectionSource,
	connectionStatus,
	isProxyRow,
	isSignedInToMicrosoft,
	keyNoun,
	keyProblem,
	proxyCheckOutcome,
	savedKeyIgnoredNote,
	signInSourceNote,
	signedOutWords,
	storedInLine,
	testOutcome,
	unconnectedHint,
	wslStoppedHint,
} from './provider-connections-model.js'
import { ProviderSignIn } from './provider-sign-in.js'
import { DialogField, SettingsDialog, SettingsSectionHeader } from './settings-dialog.js'
import { Button } from './ui/button.js'
import type { ProviderConnectionsControls } from './use-provider-connections.js'
import './models-section.css'

/**
 * Settings ▸ Models: which providers Namzu can answer with, how each is connected, and the one
 * place a first-timer pastes a key. A pasted key lives in this component only while the box is
 * open: it is cleared the moment it is sent and is never returned, shown again or logged.
 */
export function ModelsSection({ connections }: { connections: ProviderConnectionsControls }) {
	const heading = useId()
	const endpoints = useCustomEndpoints()
	const addOpener = useRef<HTMLButtonElement | null>(null)
	const { rows, loading, error, supported } = connections
	if (!supported)
		return (
			<>
				<SettingsSectionHeader title="Providers" />
				<p className="settings-empty">
					This version of Namzu can’t connect providers from here. Update Namzu, then come back.
				</p>
			</>
		)
	return (
		<div id="setting-models" className="models-section">
			<SettingsSectionHeader
				title="Providers"
				actions={<AddEndpointButton endpoints={endpoints} opener={addOpener} />}
			/>
			<p className="settings-help" id={heading}>
				{connectedCount(rows) > 0
					? 'Namzu answers with the providers marked connected.'
					: 'Namzu needs one connected provider before it can answer. Sign in or add a key where available.'}{' '}
				Keys stay on this computer, in Namzu’s private folder.
			</p>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			<CustomEndpoints endpoints={endpoints} addOpener={addOpener} />
			{loading && rows.length === 0 ? (
				<p className="settings-empty">Looking for your providers…</p>
			) : (
				<ul className="models-list" aria-labelledby={heading}>
					{rows.map((row) => (
						<ProviderRow key={row.id} row={row} connections={connections} />
					))}
				</ul>
			)}
		</div>
	)
}

function ProviderRow({
	row,
	connections,
}: { row: ProviderConnectionView; connections: ProviderConnectionsControls }) {
	const inputId = useId()
	const input = useRef<HTMLInputElement>(null)
	const opener = useRef<HTMLButtonElement>(null)
	const [editing, setEditing] = useState(false)
	const [draft, setDraft] = useState('')
	const [problem, setProblem] = useState<string>()
	const [outcome, setOutcome] = useState<{
		text?: string
		/** Words about a sign-out are read off the row as it now is. */
		signedOut?: boolean
		tone: 'good' | 'bad' | 'quiet'
	}>()
	// A check showed the provider turns this key down: the row stops saying "Connected".
	const [rejected, setRejected] = useState(false)
	// Counts replaced sign-ins: what a check said about the one before is dropped.
	const replaced = useRef(0)
	// Counts sign-outs: the sign-in control starts over, also after one that finished here.
	const [signOuts, setSignOuts] = useState(0)
	const item = useRef<HTMLLIElement>(null)
	const busy = connections.busy === row.id
	const anyBusy = connections.busy !== undefined
	const connected = row.state === 'connected'
	const microsoft = isSignedInToMicrosoft(row)
	const signedIn =
		(connected && row.canSignIn && row.how?.endsWith('-sign-in')) || (microsoft && row.canSignIn)
	const proxy = isProxyRow(row)
	const noun = keyNoun(row)
	const article = proxy ? 'a' : 'an'
	const api = typeof window === 'undefined' ? undefined : window.namzu

	// The row's own sign-in going away, from here or elsewhere, ends what the control says about the
	// one before: it starts over.
	const held = !!row.ownSignIn || microsoft
	const wasHeld = useRef(held)
	useEffect(() => {
		if (wasHeld.current && !held) {
			replaced.current++
			setSignOuts((count) => count + 1)
			setRejected(false)
			setOutcome((current) => (current?.signedOut ? current : undefined))
		}
		wasHeld.current = held
	}, [held])

	const close = () => {
		setEditing(false)
		setDraft('')
		setProblem(undefined)
	}
	const check = async () => {
		setOutcome(undefined)
		const asked = replaced.current
		const result = await connections.test(row.id)
		if (result && asked === replaced.current) {
			setRejected(result === 'rejected' && !proxy)
			setOutcome(proxy ? proxyCheckOutcome(result) : testOutcome(result, row.label, row.how))
			// The proxy row's status line is read from the list, so it is read again.
			if (proxy) connections.reload()
		}
	}
	const submit = async () => {
		const found = keyProblem(draft)
		if (found) {
			setProblem(found)
			input.current?.focus()
			return
		}
		// Take the key out of component state before anything is awaited.
		const key = draft
		setDraft('')
		setProblem(undefined)
		setOutcome(undefined)
		setRejected(false)
		const saved = await connections.save(row.id, key)
		if (!saved) {
			// The error line says why; the box stays so the person can paste again.
			input.current?.focus()
			return
		}
		close()
		// The list reorders after a save; keep the changed row in view.
		requestAnimationFrame(() => item.current?.scrollIntoView?.({ block: 'nearest' }))
		await check()
	}
	return (
		<li ref={item} className="models-row" data-state={rejected ? 'rejected' : row.state}>
			<div className="models-row-main">
				<div className="models-row-copy">
					<h3 className="models-row-name">{row.label}</h3>
					<p
						className="models-row-status"
						data-state={rejected ? 'rejected' : row.state}
						title={connectionSource(row)}
					>
						{rejected
							? REJECTED_KEY_STATUS
							: signedIn && !row.fromWsl && !proxy
								? 'Connected via sign-in'
								: connectionStatus(row)}
					</p>
					{((!row.canSignIn && (!row.canSaveKey || row.help)) ||
						wslStoppedHint(row) ||
						(proxy && !microsoft)) &&
						unconnectedHint(row) && <p className="models-row-help">{unconnectedHint(row)}</p>}
					{microsoft && unconnectedHint(row) && (
						<p className="models-row-help">{unconnectedHint(row)}</p>
					)}
					{proxy && row.canSignIn && !microsoft && (
						<p className="models-row-help">{MICROSOFT_SIGN_IN_NOTE}</p>
					)}
					{signInSourceNote(row) && <p className="models-row-help">{signInSourceNote(row)}</p>}
					{storedInLine(row) && (
						<p className="models-row-help" data-testid="models-row-stored-in">
							{storedInLine(row)}
						</p>
					)}
					{savedKeyIgnoredNote(row) && (
						<p className="models-row-help">{savedKeyIgnoredNote(row)}</p>
					)}
				</div>
				<div className="models-row-actions">
					{row.canSignIn &&
						api?.startProviderSignIn &&
						api.providerSignInStatus &&
						api.cancelProviderSignIn &&
						api.completeProviderSignIn && (
							<ProviderSignIn
								key={signOuts}
								api={{
									startProviderSignIn: api.startProviderSignIn,
									providerSignInStatus: api.providerSignInStatus,
									cancelProviderSignIn: api.cancelProviderSignIn,
									completeProviderSignIn: api.completeProviderSignIn,
								}}
								provider={row.id}
								label={row.label}
								reload={connections.reload}
								disabled={anyBusy}
								// A sign-in can have ended while the row still counts it, and signing in
								// again is also how to change accounts. Microsoft's row has Sign out instead.
								connected={microsoft}
								{...(proxy ? { signInLabel: 'Sign in with Microsoft', windowed: true } : {})}
								again={signedIn && !proxy}
								onStart={() => setOutcome(undefined)}
								onConnected={() => {
									replaced.current++
									setRejected(false)
									setOutcome(proxy ? undefined : { text: 'Signed in.', tone: 'good' })
								}}
							/>
						)}
					{proxy && (
						<Button
							size="sm"
							variant="outline"
							disabled={connections.loading}
							aria-label={`Check again for ${row.label}`}
							onClick={() => {
								setOutcome(undefined)
								connections.reload()
							}}
						>
							{connections.loading ? (
								<LoaderCircle
									aria-hidden="true"
									className="animate-spin motion-reduce:animate-none"
								/>
							) : null}
							Check again
						</Button>
					)}
					{connected && !proxy && (
						<Button
							size="sm"
							variant="outline"
							disabled={anyBusy}
							aria-label={`Check the connection to ${row.label}`}
							onClick={() => void check()}
						>
							{busy && !editing ? (
								<LoaderCircle
									aria-hidden="true"
									className="animate-spin motion-reduce:animate-none"
								/>
							) : null}
							Check
						</Button>
					)}
					{(microsoft || row.ownSignIn) && (
						<Button
							size="sm"
							variant="outline"
							disabled={anyBusy}
							aria-label={`Sign out of ${row.label}`}
							onClick={() => {
								setOutcome(undefined)
								void connections.signOut(row.id).then((done) => {
									if (done) setOutcome({ signedOut: true, tone: 'quiet' })
								})
							}}
						>
							Sign out
						</Button>
					)}
					{row.canSaveKey && (
						<Button
							ref={opener}
							size="sm"
							variant="outline"
							disabled={anyBusy}
							aria-label={
								row.hasSavedKey
									? `Replace the ${noun} for ${row.label}`
									: `Add ${article} ${noun} for ${row.label}`
							}
							onClick={() => {
								setOutcome(undefined)
								setEditing(true)
							}}
						>
							{row.hasSavedKey ? 'Replace key' : 'Add key'}
						</Button>
					)}
					{row.hasSavedKey && !editing && (
						<Button
							size="sm"
							variant="outline"
							disabled={anyBusy}
							aria-label={`Remove the saved ${noun} for ${row.label}`}
							onClick={() =>
								void connections.remove(row.id).then((removed) => {
									if (removed) setOutcome({ text: 'The saved key was removed.', tone: 'quiet' })
								})
							}
						>
							Remove key
						</Button>
					)}
				</div>
			</div>
			{editing && (
				<SettingsDialog
					name="api-key"
					title={
						row.hasSavedKey
							? `Replace the ${noun} for ${row.label}`
							: `Add ${article} ${noun} for ${row.label}`
					}
					description="The key is stored on this computer, in Namzu’s private folder, and is never shown again."
					submitLabel="Save key"
					busy={busy}
					canSubmit={draft.length > 0}
					error={problem ?? connections.error}
					onSubmit={() => void submit()}
					onCancel={close}
					returnFocus={() => opener.current}
				>
					<DialogField label={`${row.label} ${noun}`}>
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
							placeholder={`Paste your ${noun}`}
							onChange={(event) => {
								setDraft(event.target.value)
								if (problem) setProblem(undefined)
							}}
						/>
					</DialogField>
				</SettingsDialog>
			)}
			<output className="models-row-result" data-tone={outcome?.tone} aria-live="polite">
				{/* Said only while Namzu holds no sign-in here: one made since, here or elsewhere, ends it. */}
				{outcome?.signedOut && !row.ownSignIn && !microsoft
					? signedOutWords(row.label, row)
					: outcome?.text}
			</output>
		</li>
	)
}
