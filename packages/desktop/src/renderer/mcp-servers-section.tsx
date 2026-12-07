import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { UserMcpServerView } from '../shared/config-lists-protocol.js'
import type { SignInStatus } from '../shared/sign-in-protocol.js'
import { ListEditor } from './config-settings-lists.js'
import {
	ADD_CONNECTOR_EVENT,
	CONFIG_NOT_OPENED,
	EDIT_CONFIG,
	LOG_NOT_OPENED,
	NO_TOOL_SERVERS,
	OPEN_A_PROJECT_FOR_SERVERS,
	type ServerDraft,
	VIEW_LOGS,
	approveLabel,
	changeFromDraft,
	draftFor,
	draftMissing,
	emptyDraft,
	mcpServerRowView,
	mcpServersNote,
	pluginWaitingNotes,
	serverConfirmationCopy,
	takeAddConnector,
	userServerDetail,
	variablesNote,
	waitingServers,
} from './mcp-servers-model.js'
import type { McpServerRowView } from './mcp-servers-model.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { SettingsDialog } from './settings-dialog.js'
import { SHOWN_WHEN_READABLE, isSettingsFileError } from './settings-file-error.js'
import { Row } from './settings-row.js'
import { Button } from './ui/button.js'
import type { McpRowActions, McpServersControls } from './use-mcp-servers.js'
import type { UserMcpServersControls } from './use-user-mcp-servers.js'

/** The words of a server dialog: its title and its main button. */
export function serverDialogCopy(draft: ServerDraft): { title: string; submit: string } {
	return draft.mode === 'add'
		? { title: 'Add a tool server', submit: 'Add server' }
		: { title: `Change ${draft.name}`, submit: 'Save server' }
}

/** The fields for one server: its name, then a command with arguments or an address. */
export function ServerFields({
	draft,
	file,
	onChange,
	onPending,
	missing,
}: {
	draft: ServerDraft
	file: string | undefined
	onChange: (next: ServerDraft) => void
	onPending: (text: string) => void
	missing: string | undefined
}) {
	return (
		<div className="mcp-form" aria-label={serverDialogCopy(draft).title}>
			<label className="mcp-form-field">
				<span>Name</span>
				<input
					type="text"
					className="settings-config-input settings-config-wide"
					value={draft.name}
					readOnly={draft.mode === 'edit'}
					placeholder="notes"
					spellCheck={false}
					onChange={(event) => onChange({ ...draft, name: event.target.value })}
				/>
			</label>
			<fieldset className="settings-choices settings-choices-inline">
				<legend className="sr-only">What the server is</legend>
				<label className="settings-choice">
					<input
						type="radio"
						name="mcp-kind"
						checked={draft.kind === 'command'}
						onChange={() => onChange({ ...draft, kind: 'command' })}
					/>
					<span className="settings-choice-label">A program to run</span>
				</label>
				<label className="settings-choice">
					<input
						type="radio"
						name="mcp-kind"
						checked={draft.kind === 'address'}
						onChange={() => onChange({ ...draft, kind: 'address' })}
					/>
					<span className="settings-choice-label">A web address</span>
				</label>
			</fieldset>
			{draft.kind === 'command' ? (
				<>
					<label className="mcp-form-field">
						<span>Command</span>
						<input
							type="text"
							className="settings-config-input settings-config-wide"
							value={draft.command}
							placeholder="npx"
							spellCheck={false}
							onChange={(event) => onChange({ ...draft, command: event.target.value })}
						/>
					</label>
					<div className="mcp-form-field">
						<span>Arguments</span>
						<ListEditor
							label="Arguments"
							itemLabel="argument"
							placeholder="-y"
							items={draft.args}
							inlineAdd
							onPending={onPending}
							onChange={(args) => {
								onChange({ ...draft, args })
								return undefined
							}}
						/>
					</div>
				</>
			) : (
				<label className="mcp-form-field">
					<span>Address</span>
					<input
						type="text"
						className="settings-config-input settings-config-wide"
						value={draft.url}
						placeholder="https://example.com/mcp"
						spellCheck={false}
						onChange={(event) => onChange({ ...draft, url: event.target.value })}
					/>
				</label>
			)}
			<p className="settings-note">{variablesNote(file)}</p>
			{missing && draft.kind === 'command' && missing.startsWith('Add the argument') && (
				<p className="settings-note">{missing}</p>
			)}
		</div>
	)
}

/** Adding or changing one server, in a dialog: the fields, the refusal, Cancel and the main button. */
export function ServerDialog({
	draft,
	file,
	busy,
	error,
	onChange,
	onSave,
	onCancel,
	returnFocus,
}: {
	draft: ServerDraft
	file: string | undefined
	busy?: boolean
	error?: string
	onChange: (next: ServerDraft) => void
	onSave: () => void
	onCancel: () => void
	returnFocus?: () => HTMLElement | null
}) {
	const [pending, setPending] = useState('')
	const missing =
		draftMissing(draft) ??
		(draft.kind === 'command' && pending.trim() !== ''
			? 'Add the argument you typed, or clear the box.'
			: undefined)
	const copy = serverDialogCopy(draft)
	return (
		<SettingsDialog
			name="server"
			title={copy.title}
			description="A tool server gives Namzu more tools: a program it starts, or a web address it connects to."
			submitLabel={copy.submit}
			busy={busy ?? false}
			canSubmit={missing === undefined}
			error={error}
			onSubmit={onSave}
			onCancel={onCancel}
			{...(returnFocus ? { returnFocus } : {})}
		>
			<ServerFields
				draft={draft}
				file={file}
				onChange={onChange}
				onPending={setPending}
				missing={missing}
			/>
		</SettingsDialog>
	)
}

/** A sentence for a refused log or settings-file request; the host's own words when it gave them. */
function sentenceOf(failure: unknown, fallback: string): string {
	return failure instanceof Error && failure.message ? failure.message : fallback
}

/** Opens one server's log in the system's default app, and says why when there is none yet. */
function ViewLogsButton({ name, open }: { name: string; open: (name: string) => Promise<void> }) {
	const [message, setMessage] = useState<string>()
	return (
		<span className="mcp-server-logs">
			<Button
				variant="ghost-muted"
				size="xs"
				aria-label={`${VIEW_LOGS} for ${name}`}
				onClick={() => {
					setMessage(undefined)
					open(name).catch((failure) => setMessage(sentenceOf(failure, LOG_NOT_OPENED)))
				}}
			>
				{VIEW_LOGS}
			</Button>
			{message && <output>{message}</output>}
		</span>
	)
}

/** Shows the settings file that holds the tool servers; created first when it is missing. */
function EditConfigButton({ edit }: { edit: () => Promise<void> }) {
	const [message, setMessage] = useState<string>()
	return (
		<>
			<Button
				variant="outline"
				size="sm"
				onClick={() => {
					setMessage(undefined)
					edit().catch((failure) => setMessage(sentenceOf(failure, CONFIG_NOT_OPENED)))
				}}
			>
				{EDIT_CONFIG}
			</Button>
			{message && <output className="settings-error">{message}</output>}
		</>
	)
}

/** One line of the list a person can change: Edit and Remove, and the question before a removal. */
function OwnActions({
	own,
	server,
	removing,
	onEdit,
	onAskRemove,
	onRemove,
	onKeep,
}: {
	own: UserMcpServersControls
	server: UserMcpServerView
	removing: boolean
	onEdit: () => void
	onAskRemove: () => void
	onRemove: () => void
	onKeep: () => void
}) {
	if (removing)
		return (
			<span className="settings-config-field">
				<span className="settings-note">
					Remove {server.name}? Its variables and headers in the file go with it.
				</span>
				<Button variant="outline" size="xs" disabled={own.busy} onClick={onRemove}>
					Remove
				</Button>
				<Button variant="ghost-muted" size="xs" onClick={onKeep}>
					Keep
				</Button>
			</span>
		)
	return (
		<span className="settings-config-field">
			{server.kind !== 'other' && (
				<Button variant="ghost-muted" size="xs" aria-label={`Edit ${server.name}`} onClick={onEdit}>
					Edit
				</Button>
			)}
			<Button
				variant="ghost-muted"
				size="xs"
				aria-label={`Remove ${server.name}`}
				onClick={onAskRemove}
			>
				Remove
			</Button>
		</span>
	)
}

/**
 * The tool servers: the project's, read from the engine (where each is defined and where it
 * stands, with Approve for the ones a project's `.mcp.json` asks to start), and the ones in the
 * person's own settings, which can be added, changed and removed here. Variables and headers are
 * never read into this window.
 */
function ConnectionActions({
	row,
	bridge,
	reload,
}: { row: McpServerRowView; bridge: McpRowActions; reload?: () => void }) {
	const [attempt, setAttempt] = useState<{ attemptId: string; expiresAt: number }>()
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<string>()
	const status = bridge.status
	const refresh = useRef(reload)
	refresh.current = reload
	useEffect(() => {
		if (!attempt) return
		let active = true
		let timer: ReturnType<typeof setTimeout>
		const poll = async () => {
			let next: SignInStatus
			try {
				next = await status(attempt.attemptId)
			} catch {
				next = { state: 'failed', reason: 'Lost contact with the sign-in service. Try again.' }
			}
			if (!active) return
			if (next.state === 'pending') {
				timer = setTimeout(poll, 500)
				return
			}
			setAttempt(undefined)
			if (next.state === 'connected') refresh.current?.()
			setMessage(
				next.state === 'connected'
					? 'Signed in. Tools are available from the next turn.'
					: 'reason' in next
						? next.reason
						: undefined,
			)
		}
		timer = setTimeout(poll, 500)
		return () => {
			active = false
			clearTimeout(timer)
		}
	}, [attempt, status])
	const perform = async (action: 'login' | 'test' | 'retry' | 'logout') => {
		setBusy(true)
		setMessage(undefined)
		try {
			if (action === 'login') setAttempt(await bridge.start(row.name))
			else {
				const result = await bridge.run(row.name, action === 'logout' ? 'logout' : 'test')
				const checked = result?.servers.find((server) => server.name === row.name)
				setMessage(
					action === 'logout'
						? 'Signed out. Saved authorization is removed now.'
						: checked?.state === 'connected'
							? action === 'retry'
								? 'Connected. Tools are available from the next turn.'
								: 'The connection test passed.'
							: (checked?.reason ?? 'The server did not connect.'),
				)
				reload?.()
			}
		} catch (error) {
			setMessage(
				error instanceof Error ? error.message : 'The tool server action failed. Try again.',
			)
			reload?.()
		} finally {
			setBusy(false)
		}
	}
	const { signIn, test, retry, signOut } = row.actions
	if (!signIn && !test && !retry && !signOut && !attempt && !message) return null
	return (
		<div className="mcp-server-main">
			{attempt ? (
				<>
					<output>Complete sign-in in your browser. Tools are available from the next turn.</output>
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={async () => {
							setBusy(true)
							try {
								await bridge.cancel(attempt.attemptId)
							} catch {
								setMessage('Could not cancel sign-in. Try again.')
							} finally {
								setBusy(false)
							}
						}}
					>
						Cancel sign-in
					</Button>
				</>
			) : (
				<div className="settings-config-field">
					{signIn && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							title="Tools are available from the next turn"
							onClick={() => void perform('login')}
						>
							Sign in
						</Button>
					)}
					{test && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							title="Check the connection now"
							onClick={() => void perform('test')}
						>
							Test
						</Button>
					)}
					{retry && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							title="Try connecting now. Tools are available from the next turn"
							onClick={() => void perform('retry')}
						>
							Retry
						</Button>
					)}
					{signOut && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							title="Remove saved authorization now"
							onClick={() => void perform('logout')}
						>
							Sign out
						</Button>
					)}
				</div>
			)}
			{message && <output>{message}</output>}
		</div>
	)
}

export function McpServersRows({
	servers,
	own,
	projectName,
}: {
	servers: McpServersControls
	own?: UserMcpServersControls
	projectName?: string
}) {
	const [draft, setDraft] = useState<ServerDraft>()
	const [removing, setRemoving] = useState<string>()
	const opener = useRef<HTMLButtonElement>(null)
	const canAdd = Boolean(own)
	// Customize's "Add custom connector" lands here with the form open.
	useEffect(() => {
		if (!canAdd) return
		const open = () => {
			if (takeAddConnector()) setDraft(emptyDraft())
		}
		open()
		window.addEventListener(ADD_CONNECTOR_EVENT, open)
		return () => window.removeEventListener(ADD_CONNECTOR_EVENT, open)
	}, [canAdd])
	const ownByName = new Map((own?.view?.servers ?? []).map((server) => [server.name, server]))
	const file = own?.view?.file
	const dialog = own?.confirmation && (
		<SettingsConfirmDialog
			onConfirm={async () => {
				if (await own.confirm()) setDraft(undefined)
			}}
			onCancel={own.dismiss}
			copy={serverConfirmationCopy(own.confirmation.message)}
		/>
	)
	const form = own && draft && (
		<ServerDialog
			draft={draft}
			file={file}
			busy={own.busy}
			error={own.error}
			onChange={(next) => {
				own.clearError()
				setDraft(next)
			}}
			onSave={() =>
				void own.save(changeFromDraft(draft)).then((saved) => saved && setDraft(undefined))
			}
			onCancel={() => {
				own.clearError()
				setDraft(undefined)
			}}
			{...(draft.mode === 'add' ? { returnFocus: () => opener.current } : {})}
		/>
	)
	const addButton = own && (
		<Button
			ref={opener}
			variant="outline"
			size="sm"
			disabled={own.busy}
			onClick={() => setDraft(emptyDraft())}
		>
			<Plus aria-hidden="true" />
			Add server
		</Button>
	)
	const actions = (name: string) => {
		const held = ownByName.get(name)
		return own && held ? (
			<OwnActions
				own={own}
				server={held}
				removing={removing === name}
				onEdit={() => {
					own.clearError()
					void own.open(name).then((whole) => whole && setDraft(draftFor(whole)))
				}}
				onAskRemove={() => setRemoving(name)}
				onRemove={() => void own.remove(name).then((done) => done && setRemoving(undefined))}
				onKeep={() => setRemoving(undefined)}
			/>
		) : null
	}
	const ownError = own?.error && !draft ? own.error : undefined
	const editConfig = servers.editConfig
	const rowAction =
		addButton || editConfig ? (
			<span className="settings-config-field">
				{editConfig && <EditConfigButton edit={editConfig} />}
				{addButton}
			</span>
		) : undefined
	// The row stays when no project is open, and says why it has nothing to show of the project's.
	if (!servers.supported)
		return (
			<Row
				id="mcpServers"
				label="Tool servers"
				description={mcpServersNote(projectName)}
				action={rowAction}
				stacked
			>
				<div className="mcp-servers">
					<p className="settings-note">{OPEN_A_PROJECT_FOR_SERVERS}</p>
					{own?.view && own.view.servers.length > 0 && (
						<ul className="mcp-server-list" aria-label="Your tool servers">
							{own.view.servers.map((server) => (
								<li key={server.name} className="mcp-server">
									<div className="mcp-server-main">
										<span className="mcp-server-name">{server.name}</span>
										<span className="mcp-server-where">
											Your own settings
											{userServerDetail(server) ? ` · ${userServerDetail(server)}` : ''}
										</span>
									</div>
									{actions(server.name)}
								</li>
							))}
						</ul>
					)}
					{ownError && (
						<p role="alert" className="settings-error">
							{ownError}
						</p>
					)}
					{form}
					{own && <p className="settings-note">{variablesNote(file)}</p>}
					{dialog}
				</div>
			</Row>
		)
	const waiting = waitingServers(servers.view)
	const pluginNotes = pluginWaitingNotes(servers.view)
	// A broken settings file is said once, at the top of the page; this list waits for it.
	const fileBroken = isSettingsFileError(servers.error) || isSettingsFileError(servers.view?.error)
	const rows = (servers.view?.servers ?? []).map(mcpServerRowView)
	return (
		<Row
			id="mcpServers"
			label="Tool servers"
			description={mcpServersNote(projectName)}
			action={rowAction}
			stacked
		>
			<div className="mcp-servers">
				{servers.loading && !servers.view && (
					<p className="settings-note">Reading the tool servers…</p>
				)}
				{fileBroken && <p className="settings-note">{SHOWN_WHEN_READABLE}</p>}
				{servers.error && !fileBroken && (
					<p role="alert" className="settings-error">
						{servers.error}
					</p>
				)}
				{servers.view?.error && !fileBroken && (
					<p role="alert" className="settings-error">
						{servers.view.error}
					</p>
				)}
				{waiting.length > 0 && (
					<div className="mcp-waiting">
						<p>
							{waiting.length === 1
								? 'A tool server from this project’s .mcp.json or from an installed plugin is waiting for your approval and has not started.'
								: `${waiting.length} tool servers from this project’s .mcp.json or from installed plugins are waiting for your approval and have not started.`}{' '}
							Approving lets project servers run the programs listed below on your computer.
							{pluginNotes.length > 0 &&
								' A plugin’s remote server only connects to the address named here.'}
						</p>
						{pluginNotes.length > 0 && (
							<ul className="settings-note">
								{pluginNotes.map((note) => (
									<li key={note}>{note}</li>
								))}
							</ul>
						)}
						<Button
							variant="outline"
							size="sm"
							disabled={servers.approving}
							onClick={() => void servers.approve()}
						>
							{approveLabel(waiting.length)}
						</Button>
					</div>
				)}
				{rows.length === 0 &&
					!servers.loading &&
					!servers.error &&
					!servers.view?.error &&
					!fileBroken && (
						<p className="settings-note">
							{NO_TOOL_SERVERS}. Add a tool server, or open the settings file to write one.
						</p>
					)}
				{rows.length > 0 && (
					<ul className="mcp-server-list" aria-label="Tool server list">
						{rows.map((row) => (
							<li key={row.name} className="mcp-server" data-state={row.state}>
								<div className="mcp-server-main">
									<span className="mcp-server-name">{row.name}</span>
									<span className="mcp-server-where">
										{row.where}
										{row.detail ? ` · ${row.detail}` : ''}
									</span>
									{row.reason && <span className="mcp-server-reason">{row.reason}</span>}
									{row.variables && (
										<span className="mcp-server-where">Variables: {row.variables}</span>
									)}
									{servers.viewLogs && <ViewLogsButton name={row.name} open={servers.viewLogs} />}
									{servers.rowActions && (
										<ConnectionActions
											key={servers.rowActions.projectId}
											row={row}
											bridge={servers.rowActions}
											reload={servers.reload}
										/>
									)}
								</div>
								<span className="settings-badge" data-tone={row.state}>
									{row.stateLabel}
								</span>
								{row.origin === 'your-config' && actions(row.name)}
							</li>
						))}
					</ul>
				)}
				{ownError && (
					<p role="alert" className="settings-error">
						{ownError}
					</p>
				)}
				{form}
				{own && <p className="settings-note">{variablesNote(file)}</p>}
				{dialog}
			</div>
		</Row>
	)
}
