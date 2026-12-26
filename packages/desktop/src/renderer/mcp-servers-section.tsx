import { useState } from 'react'
import type { UserMcpServerView } from '../shared/config-lists-protocol.js'
import { ListEditor } from './config-settings-lists.js'
import { CONNECTOR_NOTICE } from './customize-actions-model.js'
import {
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
	headerProblem,
	mcpServerRowView,
	pluginWaitingNotes,
	serverConfirmationCopy,
	userServerDetail,
	variablesNote,
	waitingServers,
} from './mcp-servers-model.js'
import type { McpServerRowView } from './mcp-servers-model.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { SettingsDialog } from './settings-dialog.js'
import { SHOWN_WHEN_READABLE, isSettingsFileError } from './settings-file-error.js'
import { SegmentedControl } from './settings-row.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import type { McpRowActions, McpServersControls } from './use-mcp-servers.js'
import { useToolServerSignIn } from './use-tool-server-sign-in.js'
import type { UserMcpServersControls } from './use-user-mcp-servers.js'

/** The words of a server dialog: its title and its main button. */
export function serverDialogCopy(draft: ServerDraft): { title: string; submit: string } {
	return draft.mode === 'add'
		? { title: 'Add a connector', submit: 'Add connector' }
		: { title: `Change ${draft.name}`, submit: 'Save connector' }
}

/** The fields for one connector: its name, then a command with arguments or an address. */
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
			<SegmentedControl<'command' | 'address'>
				label="What the connector is"
				value={draft.kind}
				options={[
					{ value: 'command', label: 'A program to run' },
					{ value: 'address', label: 'A web address' },
				]}
				onChange={(kind) => onChange({ ...draft, kind })}
			/>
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
							ordered
							onPending={onPending}
							onChange={(args) => {
								onChange({ ...draft, args })
								return undefined
							}}
						/>
					</div>
				</>
			) : (
				<>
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
					{draft.mode === 'add' && <HeaderFields draft={draft} onChange={onChange} />}
				</>
			)}
			<p className="settings-note">
				{draft.mode === 'add' && draft.kind === 'address'
					? 'A header value names an environment variable, so no secret is stored here.'
					: variablesNote(file)}
			</p>
			{draft.mode === 'add' && <p className="settings-note">{CONNECTOR_NOTICE}</p>}
			{missing && (missing.startsWith('Add the argument') || missing === headerHint(draft)) && (
				<p className="settings-note">{missing}</p>
			)}
		</div>
	)
}

/** The optional header of an address: left empty, nothing is sent and sign-in is asked for later. */
function HeaderFields({
	draft,
	onChange,
}: { draft: ServerDraft; onChange: (next: ServerDraft) => void }) {
	const header = draft.header ?? { name: '', value: '' }
	return (
		<fieldset className="mcp-form-field mcp-form-header">
			<legend>Header (optional)</legend>
			<input
				type="text"
				className="settings-config-input settings-config-wide"
				aria-label="Header name"
				placeholder="Authorization"
				value={header.name}
				autoComplete="off"
				spellCheck={false}
				onChange={(event) =>
					onChange({ ...draft, header: { ...header, name: event.target.value } })
				}
			/>
			<input
				type="text"
				className="settings-config-input settings-config-wide"
				aria-label="Header value"
				placeholder="Bearer ${EXAMPLE_TOKEN}"
				value={header.value}
				autoComplete="off"
				spellCheck={false}
				onChange={(event) =>
					onChange({ ...draft, header: { ...header, value: event.target.value } })
				}
			/>
		</fieldset>
	)
}

/** The header's own problem, shown under the fields once something is typed there. */
function headerHint(draft: ServerDraft): string | undefined {
	const header = draft.header
	if (draft.kind !== 'address' || !header || (!header.name.trim() && !header.value.trim()))
		return undefined
	return headerProblem(header)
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
	// A form that was written in lives only here: a restart for an update waits for it.
	const [opened] = useState(() => JSON.stringify(draft))
	const written = pending.trim() !== '' || JSON.stringify(draft) !== opened
	useUnsavedWork(written, 'An unsaved server form')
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
			description="A connector gives Namzu more tools: a program it starts, or a web address it connects to."
			submitLabel={copy.submit}
			busy={busy ?? false}
			canSubmit={missing === undefined}
			error={error}
			onSubmit={onSave}
			onCancel={onCancel}
			dirty={written}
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
	// An older engine hands an address over with the keys in it, so only a newer one edits addresses.
	const editable =
		server.kind === 'command' || (server.kind === 'address' && own.view?.switchSupported)
	return (
		<span className="settings-config-field">
			{editable && (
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

/** What a test or a sign-out came to, in words. */
function outcomeText(
	action: 'test' | 'logout',
	off: boolean | undefined,
	checked: { state: string; reason?: string } | undefined,
): string {
	if (action === 'logout') return 'Signed out. Saved authorization is removed now.'
	if (checked?.state !== 'connected') return checked?.reason ?? 'The server did not connect.'
	return off
		? 'The connection test passed. It stays off.'
		: 'The connection test passed. Tools are available from the next turn.'
}

/** Sign in, Test and Sign out for one server, with what came of the last of them. */
function ConnectionActions({
	row,
	bridge,
	reload,
}: { row: McpServerRowView; bridge: McpRowActions; reload?: () => void }) {
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<string>()
	const signingIn = useToolServerSignIn(bridge, () => reload?.())
	const perform = async (action: 'test' | 'logout') => {
		setBusy(true)
		setMessage(undefined)
		signingIn.clear()
		try {
			const result = await bridge.run(row.name, action)
			const checked = result?.tested ?? result?.servers.find((server) => server.name === row.name)
			setMessage(outcomeText(action, row.off, checked))
		} catch (error) {
			setMessage(error instanceof Error ? error.message : 'The connector action failed. Try again.')
		} finally {
			reload?.()
			setBusy(false)
		}
	}
	const { signIn, test, signOut } = row.actions
	const said = signingIn.signedIn
		? row.off
			? 'Signed in. It stays off.'
			: 'Signed in. Tools are available from the next turn.'
		: (signingIn.message ?? message)
	const waiting = signingIn.waitingFor !== undefined
	if (!signIn && !test && !signOut && !waiting && !said) return null
	return (
		<div className="mcp-connector-actions">
			{waiting ? (
				<>
					<output>
						Complete sign-in in your browser.
						{row.off ? '' : ' Tools are available from the next turn.'}
					</output>
					<Button
						variant="outline"
						size="sm"
						disabled={signingIn.busy}
						onClick={() => void signingIn.cancel()}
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
							disabled={busy || signingIn.busy}
							title={row.off ? 'It stays off' : 'Tools are available from the next turn'}
							onClick={() => {
								setMessage(undefined)
								void signingIn.start(row.name)
							}}
						>
							Sign in
						</Button>
					)}
					{test && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy || signingIn.busy}
							title="Check the connection now"
							onClick={() => void perform('test')}
						>
							{busy ? 'Testing…' : 'Test'}
						</Button>
					)}
					{signOut && (
						<Button
							variant="outline"
							size="sm"
							disabled={busy || signingIn.busy}
							title="Remove saved authorization now"
							onClick={() => void perform('logout')}
						>
							Sign out
						</Button>
					)}
				</div>
			)}
			{said && <output>{said}</output>}
		</div>
	)
}

/**
 * What the Plugins page shows of one connector (`only`), or of all of them: where each is defined
 * and where it stands, approval for the ones a project's `.mcp.json` or a plugin asks to start,
 * test and sign-in, and Edit and Remove for the ones in the person's own settings. Variables and
 * headers are never read into this window.
 */
export function McpServersRows({
	servers,
	own,
	only,
}: {
	servers: McpServersControls
	own?: UserMcpServersControls
	projectName?: string
	only?: string
}) {
	const [draft, setDraft] = useState<ServerDraft>()
	const [removing, setRemoving] = useState<string>()
	const picked = <T extends { name: string }>(list: readonly T[]) =>
		only === undefined ? list : list.filter((item) => item.name === only)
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
			// The same form in either of the two layouts below, so what it holds is not dropped.
			key="server-form"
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
		/>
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
	const ownProblem = ownError && (
		<p role="alert" className="settings-error">
			{ownError}
		</p>
	)
	const editConfig = servers.editConfig && (
		<span className="settings-config-field">
			<EditConfigButton edit={servers.editConfig} />
		</span>
	)
	// Without a project's list there is only the person's own list to show.
	if (!servers.supported || (!servers.loading && !servers.view && !servers.error))
		return (
			<div className="mcp-servers">
				{!servers.supported && <p className="settings-note">{OPEN_A_PROJECT_FOR_SERVERS}</p>}
				{own?.view && picked(own.view.servers).length > 0 && (
					<ul className="mcp-server-list" aria-label="Your connectors">
						{picked(own.view.servers).map((server) => (
							<li key={server.name} className="mcp-server">
								<div className="mcp-server-main">
									<span className="mcp-server-name">{server.name}</span>
									<span className="mcp-server-where">
										Your own settings
										{userServerDetail(server) ? ` · ${userServerDetail(server)}` : ''}
										{server.off ? ' · Off' : ''}
									</span>
								</div>
								{actions(server.name)}
							</li>
						))}
					</ul>
				)}
				{ownProblem}
				{form}
				{editConfig}
				{dialog}
			</div>
		)
	const waiting = picked(waitingServers(servers.view))
	const pluginNotes = pluginWaitingNotes(servers.view).filter(
		(note) => only === undefined || note.startsWith(`${only} (`),
	)
	// A broken settings file is said once, and this list waits for it.
	const fileBroken = isSettingsFileError(servers.error) || isSettingsFileError(servers.view?.error)
	const rows = picked(servers.view?.servers ?? []).map(mcpServerRowView)
	// The person's own entry of this name, where another definition is used instead of it.
	// A project whose settings could not be read says nothing about what it uses.
	const unread =
		!servers.view || fileBroken || (!!servers.view.error && servers.view.servers.length === 0)
	// The person's own entry stays theirs to change where the project's list cannot be read.
	const reading = servers.loading && !servers.view
	const mine = only === undefined || reading ? undefined : ownByName.get(only)
	// Edit and Remove change the file's own entries, so they go with those rows only: a profile's
	// server of the same name is another definition. An older engine (no switch) can call a
	// project's server yours, so there the entry is shown apart.
	const current = servers.view?.switchSupported === true
	const fileEntry = (row: (typeof rows)[number]) =>
		current && row.origin === 'your-config' && !row.profile
	const replaced = mine && !rows.some(fileEntry) ? mine : undefined
	// A profile's connectors replace the files', also the ones it does not name.
	const profile = servers.view?.servers.find((server) => server.profile)?.profile
	return (
		<div className="mcp-servers">
			{servers.loading && !servers.view && <p className="settings-note">Reading the connectors…</p>}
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
							? 'A connector from this project’s .mcp.json or from an installed plugin is waiting for your approval and has not started.'
							: `${waiting.length} connectors from this project’s .mcp.json or from installed plugins are waiting for your approval and have not started.`}{' '}
						Approving lets project connectors run the programs listed below on your computer.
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
						onClick={() => void servers.approve(only)}
					>
						{approveLabel(waiting.length)}
					</Button>
				</div>
			)}
			{rows.length === 0 &&
				!replaced &&
				!servers.loading &&
				!servers.error &&
				!servers.view?.error &&
				!fileBroken && <p className="settings-note">{NO_TOOL_SERVERS}.</p>}
			{rows.map((row) => (
				<section
					key={`${row.origin}:${row.name}`}
					className="mcp-connector"
					data-state={row.state}
					aria-label={row.name}
				>
					{only === undefined && <h3 className="customize-label">{row.name}</h3>}
					<dl className="customize-info">
						<div>
							<dt>Status</dt>
							<dd>
								{row.stateLabel}
								{row.reason && <span className="mcp-server-reason">{row.reason}</span>}
							</dd>
						</div>
						{/* One connector's own page says where it is set under its name. */}
						{(only === undefined || rows.length > 1) && (
							<div>
								<dt>Set in</dt>
								<dd>{row.where}</dd>
							</div>
						)}
						{row.detail && (
							<div>
								<dt>{row.detail.includes('://') ? 'Address' : 'Command'}</dt>
								<dd>{row.detail}</dd>
							</div>
						)}
						{row.variables && (
							<div>
								<dt>Variables</dt>
								<dd>{row.variables}</dd>
							</div>
						)}
					</dl>
					{servers.rowActions && (
						<ConnectionActions
							key={`${servers.rowActions.projectId}\n${row.origin}\n${row.name}`}
							row={row}
							bridge={servers.rowActions}
							reload={servers.reload}
						/>
					)}
					<div className="settings-config-field">
						{servers.viewLogs && <ViewLogsButton name={row.name} open={servers.viewLogs} />}
						{fileEntry(row) && actions(row.name)}
						{only !== undefined && row === rows.at(-1) && editConfig}
					</div>
				</section>
			))}
			{replaced && (
				<section className="mcp-connector" aria-label={`Your own ${replaced.name}`}>
					<p className="settings-note">
						{unread
							? `Your own “${replaced.name}”. Whether this project uses it can’t be read.`
							: !current && rows.length > 0
								? `Your own “${replaced.name}”. Update Namzu to see whether the one above is this one.`
								: rows.length === 0
									? profile
										? `Not used: your ${profile} profile’s connectors replace yours.`
										: 'Not used in this project.'
									: profile
										? `Your own “${replaced.name}” isn’t used: your ${profile} profile’s connectors replace yours.`
										: `Your own “${replaced.name}” isn’t used in this project: the one above replaces it.`}
						{userServerDetail(replaced) ? ` Yours: ${userServerDetail(replaced)}` : ''}
					</p>
					<div className="settings-config-field">{actions(replaced.name)}</div>
				</section>
			)}
			{ownProblem}
			{form}
			{(only === undefined || rows.length === 0) && editConfig}
			{own && <p className="settings-note">{variablesNote(file)}</p>}
			{dialog}
		</div>
	)
}
