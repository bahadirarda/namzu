import { Menu } from '@base-ui/react/menu'
import { LoaderCircle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ProviderConnectionView } from '../shared/protocol.js'
import { AddEndpointButton, CustomEndpoints, useCustomEndpoints } from './custom-endpoints.js'
import { type MenuEntry, MenuPopup, MoreMenu } from './customize-parts.js'
import { modelName } from './first-run-model.js'
import {
	MICROSOFT_SIGN_IN_NOTE,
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
	stateWord,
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
	const opener = useRef<HTMLButtonElement | null>(null)
	const actions = useRef<HTMLDivElement>(null)
	// A sign-in asked for from the row's button or menu, and whether one is under way.
	const [signingIn, setSigningIn] = useState(false)
	const [signInPending, setSignInPending] = useState(false)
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
	// Counts replaced sign-ins and keys, and newer checks: what was said about the one before is dropped.
	const replaced = useRef(0)
	// The row's one automatic check is spent.
	const probed = useRef(false)
	// Counts new starts: the sign-in control starts over, also after one that finished or failed here.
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
	// The one name a service goes by, here and on the first-run page.
	const name = modelName(row)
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

	// The row's own sign-in going away, from here or elsewhere, ends what the control says about the
	// one before: it starts over.
	const held = !!row.ownSignIn || microsoft
	const wasHeld = useRef(held)
	useEffect(() => {
		if (wasHeld.current && !held) {
			replaced.current++
			setSignOuts((count) => count + 1)
			setSigningIn(false)
			setSignInPending(false)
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
		// Whatever an earlier check still has to say is about what was there before.
		const asked = ++replaced.current
		probed.current = true
		const result = await connections.test(row.id)
		if (result && asked === replaced.current) {
			setRejected(result === 'rejected' && !proxy)
			setOutcome(proxy ? proxyCheckOutcome(result) : testOutcome(result, name, row.how))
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
		// The new key is checked below, once.
		replaced.current++
		probed.current = true
		const saved = await connections.save(row.id, key)
		if (!saved) {
			// The error line says why; the box stays so the person can paste again.
			input.current?.focus()
			return
		}
		close()
		// The row's "Connect" may give way to its menu under the closing dialog.
		keepFocus()
		// The list reorders after a save; keep the changed row in view.
		requestAnimationFrame(() => item.current?.scrollIntoView?.({ block: 'nearest' }))
		await check()
		keepFocus()
	}
	// A connected row is checked once as the list opens, without holding up anything else. Only what
	// the person has to know is said: an accepted key, or a sign-in that cannot be checked, says nothing.
	const probe = connections.probe
	useEffect(() => {
		// A sign-in that is refused says nothing about a key the person typed, so it is not asked here.
		const bySignIn = row.how?.endsWith('-sign-in') ?? false
		if (probed.current || !probe || !connected || proxy || !row.canSaveKey || bySignIn) return
		probed.current = true
		const before = replaced.current
		void probe(row.id).then((result) => {
			if (!result || result === 'ok' || result === 'unchecked') return
			if (before !== replaced.current) return
			setRejected(result === 'rejected')
			setOutcome(testOutcome(result, name, row.how))
		})
	}, [probe, connected, proxy, row.canSaveKey, row.id, row.how, name])
	// A key removed elsewhere takes what was said about it with it.
	useEffect(() => {
		if (!connected && !row.hasSavedKey) setRejected(false)
	}, [connected, row.hasSavedKey])
	// A key replaced elsewhere leaves the row looking as it did, so what was refused may be the key
	// before it: a refused row is asked about again when a change is said.
	const changes = connections.changes ?? 0
	const seenChanges = useRef(changes)
	useEffect(() => {
		if (seenChanges.current === changes) return
		seenChanges.current = changes
		// A change this row is making itself is checked by what made it.
		if (!rejected || !probe || busy || (!connected && !row.hasSavedKey)) return
		const asked = ++replaced.current
		void probe(row.id).then((result) => {
			if (!result || asked !== replaced.current) return
			setRejected(result === 'rejected')
			setOutcome(
				result === 'ok' || result === 'unchecked' || result === 'missing'
					? undefined
					: testOutcome(result, name, row.how),
			)
		})
	}, [changes, rejected, probe, busy, connected, row.hasSavedKey, row.id, row.how, name])
	// The row's button, or the menu button in its place: the one that stays when an entry is gone.
	const rowButton = () => [...(actions.current?.querySelectorAll('button') ?? [])].at(-1) ?? null
	// An entry that takes something away can take its own button with it: the focus stays on the row.
	// It is looked at once the row is drawn again. Focus that was dropped is on the page or, inside a
	// dialog, on something around the row; a menu that is closing is about to drop it.
	const [focusAsked, setFocusAsked] = useState(0)
	const keepFocus = () => setFocusAsked((count) => count + 1)
	useEffect(() => {
		if (!focusAsked) return
		const at = document.activeElement
		if (at && !at.contains(item.current) && !at.closest('[role="menu"][data-closed]')) return
		const buttons = actions.current?.querySelectorAll('button')
		buttons?.[buttons.length - 1]?.focus()
	}, [focusAsked])
	const startSignIn = () => {
		setOutcome(undefined)
		// A control left by an attempt that failed starts over.
		setSignOuts((count) => count + 1)
		setSigningIn(true)
	}
	const openKey = () => {
		setOutcome(undefined)
		// The row's button is what gets the focus back: the menu entry is gone by then.
		opener.current = rowButton()
		setEditing(true)
	}
	const kept = connected || row.hasSavedKey || microsoft || !!row.ownSignIn
	const entries: MenuEntry[] = []
	if (signIn && !microsoft)
		entries.push({
			label: proxy ? 'Sign in with Microsoft' : signedIn ? 'Sign in again' : 'Sign in',
			disabled: anyBusy,
			onSelect: startSignIn,
		})
	if (row.canSaveKey)
		entries.push({
			label: row.hasSavedKey ? 'Replace key' : proxy ? 'Add proxy key' : 'Add API key',
			disabled: anyBusy,
			onSelect: openKey,
		})
	if (proxy)
		entries.push({
			label: 'Check again',
			disabled: connections.loading,
			onSelect: () => {
				setOutcome(undefined)
				connections.reload()
			},
		})
	// The check is a key's: a sign-in without one and a server on this computer have none.
	else if (connected && row.canSaveKey)
		entries.push({
			label: 'Check again',
			disabled: anyBusy,
			onSelect: () => void check().then(keepFocus),
		})
	if (row.hasSavedKey)
		entries.push({
			label: 'Remove key',
			danger: true,
			disabled: anyBusy,
			onSelect: () => {
				replaced.current++
				void connections.remove(row.id).then((removed) => {
					if (removed) {
						setRejected(false)
						setOutcome({ text: 'The saved key was removed.', tone: 'quiet' })
					}
					keepFocus()
				})
			},
		})
	if (microsoft || row.ownSignIn)
		entries.push({
			label: 'Sign out',
			danger: true,
			disabled: anyBusy,
			onSelect: () => {
				setOutcome(undefined)
				void connections.signOut(row.id).then((done) => {
					if (done) setOutcome({ signedOut: true, tone: 'quiet' })
					keepFocus()
				})
			},
		})
	const only = entries.length === 1 ? entries[0] : undefined
	// The one way in is the sign-in under way: its own control is the row's button meanwhile.
	const onlySignIn = !kept && signingIn && !!signIn && !row.canSaveKey
	const state = stateWord(row, rejected)
	return (
		<li ref={item} className="models-row" data-state={rejected ? 'rejected' : row.state}>
			<div className="models-row-main">
				<div className="models-row-copy">
					<h3 className="models-row-name">{name}</h3>
					<p
						className="models-row-status"
						data-state={rejected ? 'rejected' : row.state}
						title={connectionSource(row) ?? (connected ? connectionStatus(row) : undefined)}
					>
						{state}
					</p>
					{microsoft && <p className="models-row-help">Signed in as {row.account}</p>}
					{((!row.canSignIn && (!row.canSaveKey || row.help)) ||
						wslStoppedHint(row) ||
						(proxy && !microsoft)) &&
						unconnectedHint({ ...row, label: name }) && (
							<p className="models-row-help">{unconnectedHint({ ...row, label: name })}</p>
						)}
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
				<div className="models-row-actions" ref={actions}>
					{signingIn && signIn && (
						<ProviderSignIn
							key={signOuts}
							api={signIn}
							provider={row.id}
							label={name}
							reload={connections.reload}
							disabled={anyBusy}
							connected={false}
							autoStart
							again={signedIn && !proxy}
							{...(proxy ? { signInLabel: 'Sign in with Microsoft', windowed: true } : {})}
							onStart={() => setOutcome(undefined)}
							onState={(next) => {
								setSignInPending(next === 'pending')
								if (next !== 'cancelled') return
								setSigningIn(false)
								keepFocus()
							}}
							onConnected={() => {
								replaced.current++
								setSigningIn(false)
								setRejected(false)
								setOutcome(proxy ? undefined : { text: 'Signed in.', tone: 'good' })
								keepFocus()
							}}
						/>
					)}
					{busy && !editing && (
						<LoaderCircle
							aria-label={`Working on ${name}`}
							role="status"
							className="animate-spin motion-reduce:animate-none"
						/>
					)}
					{signInPending || onlySignIn || entries.length === 0 ? null : kept ? (
						<MoreMenu label={`More options for ${name}`} items={entries} />
					) : only ? (
						<Button
							ref={opener}
							size="sm"
							variant="outline"
							disabled={only.disabled}
							aria-label={`Connect ${name}`}
							onClick={only.onSelect}
						>
							Connect
						</Button>
					) : (
						<Menu.Root>
							<Menu.Trigger
								render={<Button size="sm" variant="outline" aria-label={`Connect ${name}`} />}
							>
								Connect
							</Menu.Trigger>
							<MenuPopup label={`Connect ${name}`} items={entries} />
						</Menu.Root>
					)}
				</div>
			</div>
			{editing && (
				<SettingsDialog
					name="api-key"
					title={
						row.hasSavedKey
							? `Replace the ${noun} for ${name}`
							: `Add ${article} ${noun} for ${name}`
					}
					description="The key is stored on this computer, in Namzu’s private folder, and is never shown again."
					submitLabel="Save key"
					busy={busy}
					canSubmit={draft.length > 0}
					error={problem ?? connections.error}
					onSubmit={() => void submit()}
					onCancel={close}
					returnFocus={() => (opener.current?.isConnected ? opener.current : rowButton())}
				>
					<DialogField label={`${name} ${noun}`}>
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
					? signedOutWords(name, row)
					: outcome?.text}
			</output>
		</li>
	)
}
