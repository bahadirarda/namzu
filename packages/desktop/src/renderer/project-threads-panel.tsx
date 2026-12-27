import { type ReactNode, useCallback, useEffect, useState } from 'react'
import {
	GROUP_ORDER,
	GROUP_WORDS,
	NO_THREADS_TEXT,
	type ThreadMarks,
	type ThreadRow,
	canResolve,
	elapsedWords,
	runningThreads,
	threadResolved,
	threadUnread,
	threadsIn,
	tokenWords,
} from '../shared/project-threads.js'
import type { DesktopApi, ProjectView } from '../shared/protocol.js'
import { CheckIcon, ChevronDownIcon, Maximize2Icon, SearchIcon, XIcon } from './icons.js'
import { middleEllipsis } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { keepsFiles } from './project-files-model.js'
import { ProjectContextFiles } from './project-files.js'
import { ProjectInstructionsCard } from './project-instructions-card.js'
import { openProjectSettings } from './project-settings-open.js'
import { publishThreadCount } from './project-thread-counts.js'
import { threadStateWords } from './thread-cards.js'
import { useThreadRows } from './thread-rows-store.js'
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
	scheduled,
}: {
	api: DesktopApi
	project: Pick<ProjectView, 'id' | 'name' | 'path' | 'folderless' | 'kind'>
	/** The Overview conversation: its live agents are the project's threads. */
	overviewId: string
	onOpenThread: (id: string, title: string, thread?: string) => void
	/** A thread waits for the person: its approval card is in the project chat, which this brings up. */
	onAnswerThread?: (child: string) => void
	onClose: () => void
	initialTab?: Tab
	/** Whether the panel is wide now, and how to switch; absent hides the button. */
	expanded?: boolean
	onToggleExpanded?: () => void
	/** The scheduled tasks that go on in this chat. */
	scheduled?: ReactNode
}) {
	const [tab, setTab] = useState<Tab>(initialTab)
	const [now, setNow] = useState(() => Date.now())
	const [actionError, setActionError] = useState<string>()
	const [busy, setBusy] = useState<string>()
	const { rows, known, failure, marks, refresh, mark } = useThreadRows(api, overviewId, project.id)
	const error =
		actionError ?? (failure === undefined ? undefined : plainErrorText(failure, 'read the threads'))

	// The card clocks move while the panel is open; the rows themselves are read by the shared store.
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 2000)
		return () => clearInterval(timer)
	}, [])
	useEffect(() => {
		if (known && failure === undefined) publishThreadCount(project.id, rows)
	}, [known, failure, rows, project.id])

	const act = useCallback(
		async (id: string, run: () => Promise<unknown> | undefined) => {
			if (busy) return
			setBusy(id)
			setActionError(undefined)
			try {
				await run()
				await refresh()
			} catch (failed) {
				setActionError(plainErrorText(failed, 'do that'))
			} finally {
				setBusy(undefined)
			}
		},
		[busy, refresh],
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
						marks={marks}
						known={known}
						failed={error !== undefined}
						now={now}
						busy={busy}
						onOpen={(row) =>
							row.status === 'needs-you' && onAnswerThread
								? onAnswerThread(row.id)
								: onOpenThread(row.id, row.title, row.name)
						}
						onStop={(row) => void act(row.id, () => api.stopAgent?.(overviewId, row.id))}
						onStopAll={(running) =>
							void act(STOPPING_ALL, async () => {
								const asked = await Promise.allSettled(
									running.map(async (row) => api.stopAgent?.(overviewId, row.id)),
								)
								const failed = asked.find((answer) => answer.status === 'rejected')
								if (failed) throw failed.reason
							})
						}
						onPause={(row, paused) =>
							void act(row.id, () => api.setThreadPaused?.(overviewId, row.id, paused))
						}
						onResolve={(row, resolved) => {
							const name = row.name
							if (name) void act(row.id, () => mark(name, { resolved }))
						}}
					/>
				) : (
					<ContextTab api={api} project={project} />
				)}
				{tab === 'threads' && scheduled}
			</div>
		</div>
	)
}

/** The panel's busy mark while every running thread is being stopped. */
const STOPPING_ALL = 'stop-all'

function ThreadsTab({
	api,
	rows,
	marks,
	known,
	failed,
	now,
	busy,
	onOpen,
	onStop,
	onStopAll,
	onPause,
	onResolve,
}: {
	api: DesktopApi
	rows: readonly ThreadRow[]
	/** Absent where the application keeps no marks: nothing is unread and nothing can be resolved. */
	marks: ThreadMarks | undefined
	known: boolean
	failed: boolean
	now: number
	busy: string | undefined
	onOpen: (row: ThreadRow) => void
	onStop: (row: ThreadRow) => void
	onStopAll: (running: readonly ThreadRow[]) => void
	onPause: (row: ThreadRow, paused: boolean) => void
	onResolve: (row: ThreadRow, resolved: boolean) => void
}) {
	const [query, setQuery] = useState('')
	const [showResolved, setShowResolved] = useState(false)
	// When the list could not be read the alert above says so; the empty note would claim there are none.
	if (rows.length === 0 && failed) return null
	if (rows.length === 0)
		return (
			<p className="project-threads-empty" data-threads-empty>
				{known ? NO_THREADS_TEXT : 'Reading…'}
			</p>
		)
	const running = runningThreads(rows)
	// Every thread still going, whatever a search hides.
	const stoppable = rows.filter((row) => row.running)
	const needle = query.trim().toLocaleLowerCase()
	const found = needle ? rows.filter((row) => row.title.toLocaleLowerCase().includes(needle)) : rows
	const shown = found.filter((row) => !threadResolved(row, marks))
	const resolved = found.filter((row) => threadResolved(row, marks))
	// A search shows what it finds, resolved or not.
	const resolvedOpen = showResolved || needle !== ''
	const card = (row: ThreadRow) => (
		<ThreadCard
			key={row.id}
			row={row}
			now={now}
			busy={busy === row.id || busy === STOPPING_ALL}
			unread={threadUnread(row, marks)}
			resolved={threadResolved(row, marks)}
			canResolve={marks !== undefined && canResolve(row)}
			canPause={row.pausable && api.setThreadPaused !== undefined}
			canStop={api.stopAgent !== undefined}
			onOpen={() => onOpen(row)}
			onStop={() => onStop(row)}
			onPause={(paused) => onPause(row, paused)}
			onResolve={(value) => onResolve(row, value)}
		/>
	)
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
			{found.length === 0 && (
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
						<ul>{inGroup.map(card)}</ul>
					</section>
				)
			})}
			{resolved.length > 0 && (
				<section aria-label="Resolved" data-thread-group="resolved">
					<h3 className="project-threads-group">
						<button
							type="button"
							className="project-threads-resolved"
							aria-expanded={resolvedOpen}
							onClick={() => setShowResolved(!resolvedOpen)}
						>
							Resolved · {resolved.length}
							<ChevronDownIcon aria-hidden="true" />
						</button>
					</h3>
					{resolvedOpen && (
						<ul>{resolved.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)).map(card)}</ul>
					)}
				</section>
			)}
			<div className="project-threads-footing">
				<p className="project-threads-foot" data-threads-foot>
					{running} running
				</p>
				{stoppable.length > 0 && api.stopAgent !== undefined && (
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={busy !== undefined}
						onClick={() => onStopAll(stoppable)}
					>
						Stop all
					</Button>
				)}
			</div>
		</div>
	)
}

function ThreadCard({
	row,
	now,
	busy,
	unread,
	resolved,
	canResolve,
	canPause,
	canStop,
	onOpen,
	onStop,
	onPause,
	onResolve,
}: {
	row: ThreadRow
	now: number
	busy: boolean
	/** It finished since the person last looked. */
	unread: boolean
	resolved: boolean
	canResolve: boolean
	canPause: boolean
	canStop: boolean
	onOpen: () => void
	onStop: () => void
	onPause: (paused: boolean) => void
	onResolve: (resolved: boolean) => void
}) {
	const elapsed = elapsedWords(row, now)
	const tokens = tokenWords(row.tokens)
	const state = threadStateWords(row)
	const meta = [
		row.model && (row.effort ? `${row.model} · ${row.effort}` : row.model),
		tokens,
	].filter(Boolean)
	const active = row.running
	return (
		<li
			className="thread-row"
			data-thread-status={row.status}
			data-thread-id={row.id}
			data-unread={unread || undefined}
			data-resolved={resolved || undefined}
		>
			<button
				type="button"
				className="thread-row-main"
				onClick={row.openable ? onOpen : undefined}
				aria-disabled={row.openable ? undefined : true}
				aria-label={[
					row.openable ? `Open thread ${row.title}` : row.title,
					...(unread ? ['New messages'] : []),
				].join('. ')}
			>
				<span className="thread-row-top">
					{resolved ? (
						<CheckIcon aria-hidden="true" className="thread-row-check" />
					) : (
						<span className="thread-row-dot" aria-hidden="true" />
					)}
					<span className="thread-row-title" dir="auto">
						{row.title}
					</span>
					{elapsed && <span className="thread-row-age">{elapsed}</span>}
				</span>
				{row.step && <span className="thread-row-step">{row.step}</span>}
				<span className="thread-row-tags">
					{unread && (
						<span className="thread-row-tag" data-tag="unread">
							New messages
						</span>
					)}
					<span className="thread-row-tag" data-tag="state">
						{state}
					</span>
					{row.branch ? (
						<span className="thread-row-tag" title={`Worked in its own copy, on ${row.branch}`}>
							own copy · {middleEllipsis(row.branch, 28)}
						</span>
					) : (
						row.worktree && <span className="thread-row-tag">own worktree</span>
					)}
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
				{canResolve && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label={`${resolved ? 'Reopen' : 'Resolve'} ${row.title}`}
						onClick={() => onResolve(!resolved)}
					>
						{resolved ? 'Reopen' : 'Resolve'}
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
	const [notes, setNotes] = useState<number>()
	const ownFiles = keepsFiles(project)

	useEffect(() => {
		let live = true
		setNotes(undefined)
		api
			.savedMemories?.(project.id)
			.then((view) => live && setNotes(view?.memories.length ?? 0))
			.catch(() => live && setNotes(0))
		return () => {
			live = false
		}
	}, [api, project.id])

	const memoryCard = (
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
	)
	if (ownFiles)
		return (
			<ProjectContextFiles
				api={api}
				projectId={project.id}
				top={<ProjectInstructionsCard api={api} projectId={project.id} />}
			>
				{memoryCard}
			</ProjectContextFiles>
		)
	return (
		<div className="project-context" data-project-context>
			{/* The file is in the person's own folder here, so the card names it. */}
			<ProjectInstructionsCard api={api} projectId={project.id} file="AGENTS.md" />
			{memoryCard}
		</div>
	)
}
