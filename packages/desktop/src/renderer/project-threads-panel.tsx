import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	GROUP_ORDER,
	GROUP_WORDS,
	NO_THREADS_TEXT,
	STATUS_WORDS,
	type ThreadRow,
	elapsedWords,
	limitWords,
	runningThreads,
	threadRows,
	threadsIn,
	tokenWords,
} from '../shared/project-threads.js'
import type { ProjectAccessFolder, ProjectAccessView } from '../shared/project-usage-protocol.js'
import type { DesktopApi, LiveAgentActivity, ProjectView } from '../shared/protocol.js'
import { useGiveFolderAccess } from './give-folder-access.js'
import { FolderIcon, FolderPlusIcon, Maximize2Icon, SearchIcon, XIcon } from './icons.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { publishProjectAccess, useProjectAccess } from './project-access-store.js'
import { keepsFiles } from './project-files-model.js'
import { ProjectContextFiles } from './project-files.js'
import { baseName } from './project-folder-strip-model.js'
import { ProjectInstructionsCard } from './project-instructions-card.js'
import { removeFolderCopy } from './project-settings-environment.js'
import { openProjectSettings } from './project-settings-open.js'
import { publishThreadCount } from './project-thread-counts.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import './project-threads-panel.css'

type Tab = 'threads' | 'context'

/** The Overview's side panel: its threads, and what every thread of the project reads. */
export function ProjectThreadsPanel({
	api,
	project,
	overviewId,
	onOpenThread,
	onAnswerThread,
	onClose,
	initialTab = 'threads',
	expanded,
	onToggleExpanded,
}: {
	api: DesktopApi
	project: Pick<ProjectView, 'id' | 'name' | 'path' | 'folderless' | 'kind'>
	/** The Overview conversation: its live agents are the project's threads. */
	overviewId: string
	onOpenThread: (id: string, title: string) => void
	/** A thread waits for the person: its approval card is in the project chat, which this brings up. */
	onAnswerThread?: () => void
	onClose: () => void
	initialTab?: Tab
	/** Whether the panel is wide now, and how to switch; absent hides the button. */
	expanded?: boolean
	onToggleExpanded?: () => void
}) {
	const [tab, setTab] = useState<Tab>(initialTab)
	const [live, setLive] = useState<readonly LiveAgentActivity[]>()
	const [now, setNow] = useState(() => Date.now())
	const [error, setError] = useState<string>()
	const [busy, setBusy] = useState<string>()
	const rows = useMemo(() => threadRows(live ?? []), [live])

	// The list is read again every two seconds while the panel is open; the card clock moves with it.
	useEffect(() => {
		let closed = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const read = async () => {
			try {
				const result = await api.listAgents?.(overviewId)
				if (closed) return
				setLive(result?.live ?? [])
				setNow(Date.now())
				setError(undefined)
			} catch (failure) {
				if (!closed) {
					setLive((current) => current ?? [])
					setError(plainErrorText(failure, 'read the threads'))
				}
			}
			if (!closed) timer = setTimeout(() => void read(), 2000)
		}
		void read()
		return () => {
			closed = true
			clearTimeout(timer)
		}
	}, [api, overviewId])
	const rowsRef = useRef(rows)
	rowsRef.current = rows
	useEffect(() => {
		if (live) publishThreadCount(project.id, rows)
	}, [live, rows, project.id])

	const act = useCallback(
		async (id: string, run: () => Promise<unknown> | undefined) => {
			if (busy) return
			setBusy(id)
			setError(undefined)
			try {
				await run()
				const result = await api.listAgents?.(overviewId)
				setLive(result?.live ?? [])
			} catch (failure) {
				setError(plainErrorText(failure, 'do that'))
			} finally {
				setBusy(undefined)
			}
		},
		[api, busy, overviewId],
	)

	return (
		<div className="session-panel project-threads-panel" data-project-threads-panel>
			<div className="session-panel-head project-threads-head">
				<div role="tablist" aria-label="Project" className="project-threads-tabs">
					{(['threads', 'context'] as const).map((id) => (
						<button
							key={id}
							type="button"
							role="tab"
							id={`project-tab-${id}`}
							aria-selected={tab === id}
							aria-controls={`project-tabpanel-${id}`}
							data-active={tab === id || undefined}
							onClick={() => setTab(id)}
						>
							{id === 'threads' ? 'Threads' : 'Context'}
							{id === 'threads' && rows.length > 0 && (
								<span className="project-threads-count">{rows.length}</span>
							)}
						</button>
					))}
				</div>
				<div className="pane-actions" data-project-panel-actions>
					{onToggleExpanded && (
						<Button
							variant="ghost-muted"
							size="icon-xs"
							className="pane-control"
							aria-label={
								expanded ? 'Make the project panel narrower' : 'Make the project panel wider'
							}
							aria-pressed={expanded}
							onClick={onToggleExpanded}
						>
							<Maximize2Icon aria-hidden="true" />
						</Button>
					)}
					<Button
						variant="ghost-muted"
						size="icon-xs"
						className="pane-control"
						aria-label="Close the project panel"
						title="Close"
						onClick={onClose}
					>
						<XIcon aria-hidden="true" />
					</Button>
				</div>
			</div>
			<div
				className="session-panel-body project-threads-body"
				role="tabpanel"
				id={`project-tabpanel-${tab}`}
				aria-labelledby={`project-tab-${tab}`}
			>
				{error && (
					<p role="alert" className="project-threads-error">
						{error}
					</p>
				)}
				{tab === 'threads' ? (
					<ThreadsTab
						api={api}
						rows={rows}
						known={live !== undefined}
						failed={error !== undefined}
						now={now}
						busy={busy}
						onOpen={(row) =>
							row.status === 'needs-you' && onAnswerThread
								? onAnswerThread()
								: onOpenThread(row.id, row.title)
						}
						onStop={(row) => void act(row.id, () => api.stopAgent?.(overviewId, row.id))}
						onPause={(row, paused) =>
							void act(row.id, () => api.setThreadPaused?.(overviewId, row.id, paused))
						}
					/>
				) : (
					<ContextTab api={api} project={project} />
				)}
			</div>
		</div>
	)
}

function ThreadsTab({
	api,
	rows,
	known,
	failed,
	now,
	busy,
	onOpen,
	onStop,
	onPause,
}: {
	api: DesktopApi
	rows: readonly ThreadRow[]
	known: boolean
	failed: boolean
	now: number
	busy: string | undefined
	onOpen: (row: ThreadRow) => void
	onStop: (row: ThreadRow) => void
	onPause: (row: ThreadRow, paused: boolean) => void
}) {
	const [query, setQuery] = useState('')
	// When the list could not be read the alert above says so; the empty note would claim there are none.
	if (rows.length === 0 && failed) return null
	if (rows.length === 0)
		return (
			<p className="project-threads-empty" data-threads-empty>
				{known ? NO_THREADS_TEXT : 'Reading…'}
			</p>
		)
	const running = runningThreads(rows)
	const needle = query.trim().toLocaleLowerCase()
	const shown = needle ? rows.filter((row) => row.title.toLocaleLowerCase().includes(needle)) : rows
	return (
		<div className="project-threads-list">
			<div className="project-threads-search">
				<SearchIcon aria-hidden="true" />
				<input
					type="search"
					aria-label="Find a thread"
					placeholder="Find a thread"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
			</div>
			{shown.length === 0 && (
				<p className="project-threads-empty" data-threads-no-match>
					No thread matches “{query.trim()}”.
				</p>
			)}
			{GROUP_ORDER.map((group) => {
				const inGroup = threadsIn(shown, group)
				if (inGroup.length === 0) return null
				return (
					<section key={group} aria-label={GROUP_WORDS[group]} data-thread-group={group}>
						<h3 className="project-threads-group">
							{GROUP_WORDS[group]} · {inGroup.length}
						</h3>
						<ul>
							{inGroup.map((row) => (
								<ThreadCard
									key={row.id}
									row={row}
									now={now}
									busy={busy === row.id}
									canPause={row.pausable && api.setThreadPaused !== undefined}
									canStop={api.stopAgent !== undefined}
									onOpen={() => onOpen(row)}
									onStop={() => onStop(row)}
									onPause={(paused) => onPause(row, paused)}
								/>
							))}
						</ul>
					</section>
				)
			})}
			<p className="project-threads-foot" data-threads-foot>
				{running} running
			</p>
		</div>
	)
}

function ThreadCard({
	row,
	now,
	busy,
	canPause,
	canStop,
	onOpen,
	onStop,
	onPause,
}: {
	row: ThreadRow
	now: number
	busy: boolean
	canPause: boolean
	canStop: boolean
	onOpen: () => void
	onStop: () => void
	onPause: (paused: boolean) => void
}) {
	const elapsed = elapsedWords(row, now)
	const tokens = tokenWords(row.tokens)
	const state =
		row.status === 'waiting-limit'
			? limitWords(row)
			: row.waiting
				? 'Waiting'
				: STATUS_WORDS[row.status]
	const meta = [
		row.model && (row.effort ? `${row.model} · ${row.effort}` : row.model),
		tokens,
	].filter(Boolean)
	const active = row.running
	return (
		<li className="thread-row" data-thread-status={row.status} data-thread-id={row.id}>
			<button
				type="button"
				className="thread-row-main"
				onClick={row.openable ? onOpen : undefined}
				aria-disabled={row.openable ? undefined : true}
				aria-label={row.openable ? `Open thread ${row.title}` : row.title}
			>
				<span className="thread-row-top">
					<span className="thread-row-dot" aria-hidden="true" />
					<span className="thread-row-title">{row.title}</span>
					{elapsed && <span className="thread-row-age">{elapsed}</span>}
				</span>
				{row.step && <span className="thread-row-step">{row.step}</span>}
				<span className="thread-row-tags">
					<span className="thread-row-tag" data-tag="state">
						{state}
					</span>
					{row.worktree && <span className="thread-row-tag">own worktree</span>}
					{row.paths.slice(0, 2).map((path) => (
						<span key={path} className="thread-row-tag" title={path}>
							{middleEllipsis(path, 28)}
						</span>
					))}
					{meta.map((text) => (
						<span key={String(text)} className="thread-row-tag">
							{text}
						</span>
					))}
				</span>
			</button>
			<span className="thread-row-actions">
				{canPause && active && row.status !== 'paused' && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label={`Pause ${row.title}`}
						onClick={() => onPause(true)}
					>
						Pause
					</Button>
				)}
				{canPause && row.status === 'waiting-limit' && row.resumesAt === undefined && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label={`Continue ${row.title}`}
						onClick={() => onPause(false)}
					>
						Continue
					</Button>
				)}
				{canPause && (row.status === 'paused' || row.interrupted) && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label={`Resume ${row.title}`}
						onClick={() => onPause(false)}
					>
						Resume
					</Button>
				)}
				{canStop && (active || row.status === 'paused') && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label={`Stop ${row.title}`}
						onClick={onStop}
					>
						Stop
					</Button>
				)}
			</span>
		</li>
	)
}

function ContextTab({
	api,
	project,
}: {
	api: DesktopApi
	project: Pick<ProjectView, 'id' | 'name' | 'path' | 'folderless' | 'kind'>
}) {
	const access = useProjectAccess(project.id)
	const give = useGiveFolderAccess({ projectId: project.id, projectName: project.name })
	const [instructions, setInstructions] = useState<string>()
	const [notes, setNotes] = useState<number>()
	const [removing, setRemoving] = useState<ProjectAccessFolder>()
	const [failure, setFailure] = useState<string>()
	const ownFiles = keepsFiles(project)

	useEffect(() => {
		let live = true
		setInstructions(undefined)
		setNotes(undefined)
		// A project that keeps its own files reads its instructions in its own card.
		if (!ownFiles)
			api
				.projectInstructions?.(project.id)
				.then((view) => live && setInstructions(view.text))
				.catch(() => live && setInstructions(''))
		api
			.savedMemories?.(project.id)
			.then((view) => live && setNotes(view?.memories.length ?? 0))
			.catch(() => live && setNotes(0))
		return () => {
			live = false
		}
	}, [api, project.id, ownFiles])

	const run = async (action: () => Promise<ProjectAccessView> | undefined, what: string) => {
		setFailure(undefined)
		try {
			const next = await action()
			if (next) publishProjectAccess(project.id, next)
		} catch (error) {
			setFailure(plainErrorText(error, what))
		}
	}
	const folders = access?.folders ?? []
	const full = access ? folders.length >= access.limit : false
	const firstLines = (instructions ?? '')
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, 3)
		.join('\n')
	const memoryCard = (
		<>
			<button
				type="button"
				className="context-card"
				data-context-card="memory"
				onClick={() => openProjectSettings(project.id, 'memory')}
			>
				<span className="context-card-head">
					<span className="context-card-title">Memory</span>
				</span>
				<span className="context-card-text">
					{notes === undefined
						? 'Reading…'
						: `${notes} ${notes === 1 ? 'note' : 'notes'} Namzu wrote itself · read by every thread`}
				</span>
			</button>
		</>
	)
	const foldersBlock = (
		<>
			<h3 className="project-threads-group project-context-group">
				<span>Folders Namzu can use · {folders.length}</span>
				<button
					type="button"
					className="project-context-link"
					onClick={() => openProjectSettings(project.id, 'environment')}
				>
					Environment
				</button>
			</h3>
			{failure && (
				<p role="alert" className="project-threads-error">
					{failure}
				</p>
			)}
			{give.failure && (
				<p role="alert" className="project-threads-error">
					{give.failure}
				</p>
			)}
			{folders.length === 0 && access ? (
				<div className="context-nofolder" data-context-no-folder>
					<p className="context-nofolder-title">No folder yet</p>
					<p>
						Chat, research, web and documents work now, kept in this project’s own files. Give
						access to a folder when threads should change code.
					</p>
				</div>
			) : (
				<ul className="context-folders" aria-label="Folders Namzu can use">
					{folders.map((folder) => (
						<li key={folder.path} data-state={folder.state} data-own={folder.own || undefined}>
							<FolderIcon className="context-folder-icon" aria-hidden="true" />
							<span className="context-folder-text">
								<span className="context-folder-name">
									{baseName(folder.path)}
									{folder.default && <span className="context-folder-badge">Default</span>}
									{folder.own && !folder.default && (
										<span className="context-folder-badge">Project folder</span>
									)}
								</span>
								<span className="context-folder-path" title={folder.path}>
									{middleEllipsis(tildePath(folder.path), 40)}
								</span>
								{folder.state === 'revoked' && (
									<span className="context-folder-needs">Needs your approval</span>
								)}
								{folder.missing && <span className="context-folder-needs">Not found</span>}
							</span>
							<span className="context-folder-actions">
								{folder.state === 'revoked' && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-label={`Allow ${folder.path}`}
										onClick={() =>
											void run(() => api.allowProjectFolder?.(project.id, folder.path), 'allow it')
										}
									>
										Allow
									</Button>
								)}
								{!folder.own && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-label={`Remove ${folder.path}`}
										onClick={() => setRemoving(folder)}
									>
										Remove
									</Button>
								)}
							</span>
						</li>
					))}
				</ul>
			)}
			<Button
				type="button"
				variant="outline"
				size="sm"
				className="context-give"
				disabled={give.busy || full || !api.chooseProjectFolder}
				title={full ? `A project can carry ${access?.limit} folders at most.` : undefined}
				onClick={() => void give.start()}
			>
				<FolderPlusIcon aria-hidden="true" />
				Give access to a folder
			</Button>
			{give.dialog}
			{removing && (
				<SettingsConfirmDialog
					copy={removeFolderCopy(removing.path)}
					onCancel={() => setRemoving(undefined)}
					onConfirm={async () => {
						const next = await api.removeProjectFolder?.(project.id, removing.path)
						if (next) publishProjectAccess(project.id, next)
						setRemoving(undefined)
					}}
				/>
			)}
		</>
	)
	if (ownFiles)
		return (
			<ProjectContextFiles
				api={api}
				projectId={project.id}
				top={<ProjectInstructionsCard api={api} projectId={project.id} />}
			>
				{memoryCard}
				{foldersBlock}
			</ProjectContextFiles>
		)
	return (
		<div className="project-context" data-project-context>
			<button
				type="button"
				className="context-card"
				data-context-card="instructions"
				onClick={() => openProjectSettings(project.id, 'memory')}
			>
				<span className="context-card-head">
					<span className="context-card-title">Instructions</span>
					<span className="context-card-meta">AGENTS.md</span>
				</span>
				<span className="context-card-text">
					Tell Namzu how to work in this project. Every new thread reads them.
				</span>
				{firstLines && <span className="context-card-sample">{firstLines}</span>}
				{instructions === '' && <span className="context-card-sample">Nothing written yet.</span>}
			</button>
			{memoryCard}
			{foldersBlock}
		</div>
	)
}
