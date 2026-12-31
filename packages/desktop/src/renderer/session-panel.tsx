import { Menu } from '@base-ui/react/menu'
import { type ReactNode, useState } from 'react'
import {
	type ComputerAppsView,
	type ComputerBackendView,
	type ComputerStepView,
	stepVerdictWords,
} from '../shared/computer-protocol.js'
import { type ConversationAllow, allowKey, allowWords } from '../shared/conversation-allows.js'
import type { ThreadUsage } from '../shared/projection.js'
import type { JobView } from '../shared/protocol.js'
import { finishedLinkText, runningText } from './background-tasks-model.js'
import { ContextInline, type ContextPanelSource, useContextPanel } from './context-panel.js'
import type { ConversationSource } from './conversation-actions.js'
import { serverAddress } from './dev-server-model.js'
import { FileTypeIcon } from './file-panel/file-icons.js'
import {
	ArchiveIcon,
	ArrowUpRightIcon,
	ChevronRightIcon,
	EyeIcon,
	FileDiffIcon,
	FolderIcon,
	GitBranchIcon,
	GitCommitIcon,
	MonitorIcon,
	MoreHorizontalIcon,
	PlusIcon,
	ServerIcon,
	SquareIcon,
	TerminalIcon,
	XIcon,
} from './icons.js'
import { jobLabel } from './job-row.js'
import { MENU_OFFSET } from './menu-metrics.js'
import type { OutputFile } from './outputs-model.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { SourceRows } from './session-sources.js'
import { type SessionSummary, jobElapsed } from './session-summary-model.js'
import { Button } from './ui/button.js'
import './session-panel.css'
import { FLOATING_PADDING } from './ui/floating.js'

export interface SessionPanelProps {
	summary: SessionSummary
	/** The conversation has no folder of its own: only Context and Background tasks are drawn. */
	chatOnly?: boolean
	jobs: readonly JobView[]
	/** False while the job list is being read or could not be. */
	jobsKnown: boolean
	/** The clock the running times are read against; the parent ticks it while a job runs. */
	now: number
	onClose: () => void
	onCopyPath?: () => void
	onOpenChanges: () => void
	onOpenWork: () => void
	/** Opens the Background tasks pane at one task. */
	onOpenTask: (job: JobView) => void
	/** Opens the Background tasks pane on its Finished section. */
	onOpenFinishedTasks: () => void
	onStopJob?: (job: JobView) => Promise<unknown>
	pendingStops?: ReadonlySet<string> | undefined
	/** Shows the page of a development server's row. */
	onOpenPage?: ((url: string) => void) | undefined
	/** The commit action, drawn beside the totals. */
	commit?: ReactNode
	/** Files attached to the conversation so far; the section is drawn only when this is given. */
	sources?: readonly ConversationSource[]
	/** Why the "+" beside Sources is unavailable, or undefined when it works. */
	attachReason?: string
	onAttach?: () => void
	/** The conversation the sources belong to; pictures are read back from it. */
	sessionId?: string | undefined
	/** Scrolls the transcript to the message that carried one source. */
	onShowSource?: (key: string) => void
	onCopySourceName?: (name: string) => void
	/** Switches the sidebar to the archived conversations; absent when the host cannot list them. */
	onOpenArchived?: () => void
	/** The applications this conversation has allowed and used; absent until the agent has worked in one. */
	apps?: ComputerAppsView | undefined
	computerBackend?: ComputerBackendView | undefined
	/** What the agent did on the screen, newest last; absent until it has done something. */
	computerSteps?: readonly ComputerStepView[] | undefined
	/** Takes an application back; absent when the host cannot. */
	onRevokeApp?: (app: string) => void
	/** What this conversation was told not to ask again. */
	allows?: readonly ConversationAllow[] | undefined
	/** Takes one of those back, named by its key; absent when the host cannot. */
	onRemoveAllow?: (key: string) => void
	/** A detached head has no branch name; the row then shows a commit mark. */
	detached?: boolean
	/** Lets Context read the full breakdown; without it only the bar and the figure are drawn. */
	contextPanel?: ContextPanelSource | undefined
	usage?: ThreadUsage | undefined
	/** What this conversation made, newest first; the section is drawn only when there is one. */
	outputs?: readonly OutputFile[]
	/** Opens one output where its kind belongs: a page in the browser, a document or code in Files. */
	onOpenOutput?: (file: OutputFile) => void
	/** Saves a copy of one output where the person chooses; absent when the host cannot. */
	onSaveOutput?: (file: OutputFile) => void
	/** The scheduled tasks that go on in this conversation. */
	scheduled?: ReactNode
}

const COLLAPSED_SOURCES = 3
/** The short form lists at most this many running tasks; the pane has the rest. */
const SESSION_TASK_ROWS = 4

/** The folder row's "…": copy the path, or look at the archived conversations. */
function FolderActions({
	onCopyPath,
	onOpenArchived,
}: { onCopyPath?: (() => void) | undefined; onOpenArchived?: (() => void) | undefined }) {
	if (!onCopyPath && !onOpenArchived) return null
	return (
		<Menu.Root>
			<Menu.Trigger
				render={<Button variant="ghost-muted" size="icon-xs" className="session-folder-more" />}
				aria-label="Folder actions"
			>
				<MoreHorizontalIcon aria-hidden="true" />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner
					collisionPadding={FLOATING_PADDING}
					className="conversation-actions-positioner"
					align="end"
					sideOffset={MENU_OFFSET}
				>
					<Menu.Popup className="conversation-actions-popup" aria-label="Folder actions">
						{onCopyPath && (
							<Menu.Item className="conversation-actions-item" onClick={onCopyPath}>
								<FolderIcon aria-hidden="true" />
								<span className="conversation-actions-label">Copy path</span>
							</Menu.Item>
						)}
						{onOpenArchived && (
							<Menu.Item className="conversation-actions-item" onClick={onOpenArchived}>
								<ArchiveIcon aria-hidden="true" />
								<span className="conversation-actions-label">Archived conversations</span>
							</Menu.Item>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	)
}

function AppRow({
	app,
	allowed,
	everywhere,
	onRevoke,
}: {
	app: string
	allowed: boolean
	/** Allowed in every conversation, so that taking it back here does so for all of them. */
	everywhere: boolean
	onRevoke?: ((app: string) => void) | undefined
}) {
	return (
		<li data-testid="computer-app-row">
			<span className="session-label">{app}</span>
			<span className="session-value">{allowed ? 'Allowed' : 'Used'}</span>
			{allowed && onRevoke && (
				<button
					type="button"
					className="session-link"
					aria-label={`Take back access to ${app}${everywhere ? ' everywhere' : ''}`}
					onClick={() => onRevoke(app)}
				>
					{everywhere ? 'Take back everywhere' : 'Take back'}
				</button>
			)}
		</li>
	)
}

function Section({
	title,
	children,
	aside,
}: { title: string; children: ReactNode; aside?: ReactNode }) {
	return (
		<section className="session-section" aria-label={title}>
			<div className="session-section-head">
				<h3>{title}</h3>
				{aside}
			</div>
			{children}
		</section>
	)
}

/** The breakdown of the context window, read while the panel is open and drawn with no frame. */
function ContextBreakdown({
	source,
	usage,
}: { source: ContextPanelSource; usage: ThreadUsage | undefined }) {
	const read = useContextPanel(source, usage, true)
	return (
		<section className="session-section session-context-section" aria-label="Context">
			<ContextInline read={read} usage={usage} source={source} />
		</section>
	)
}

function StopButton({
	job,
	onStop,
	pending,
}: { job: JobView; onStop: () => Promise<unknown>; pending: boolean }) {
	const [pressed, setStopping] = useState(false)
	const stopping = pressed || pending
	const label = jobLabel(job)
	return (
		<Button
			variant="ghost-destructive"
			size="icon-xs"
			className="session-job-stop"
			disabled={stopping}
			aria-label={`Stop ${label}`}
			title={stopping ? 'Stopping…' : 'Stop'}
			onClick={() => {
				setStopping(true)
				void onStop().finally(() => setStopping(false))
			}}
		>
			<SquareIcon aria-hidden="true" />
		</Button>
	)
}

/** The conversation's state at a glance, in a column beside it. Draws only what the summary says. */
export function SessionPanel({
	summary,
	chatOnly = false,
	jobs,
	jobsKnown,
	now,
	onClose,
	onCopyPath,
	onOpenChanges,
	onOpenWork,
	onOpenTask,
	onOpenFinishedTasks,
	onStopJob,
	pendingStops,
	onOpenPage,
	commit,
	detached,
	sources,
	attachReason,
	onAttach,
	sessionId,
	onShowSource,
	onCopySourceName,
	onOpenArchived,
	apps,
	computerBackend,
	computerSteps,
	onRevokeApp,
	allows,
	onRemoveAllow,
	contextPanel,
	usage,
	outputs,
	onOpenOutput,
	onSaveOutput,
	scheduled,
}: SessionPanelProps) {
	const [serversOpen, setServersOpen] = useState(false)
	const [showAllSources, setShowAllSources] = useState(false)
	const { environment, context, toolServers, changes, background } = summary
	const running = jobs.filter((job) => job.status === 'running')
	const finished = jobs.filter((job) => job.status !== 'running')
	const finishedCount = jobsKnown ? finished.length : background.finished
	const finishedLine = finishedCount > 0 ? finishedLinkText(finishedCount) : undefined
	return (
		<div className="session-panel" data-testid="session-panel">
			<div className="session-panel-head">
				<h2>Details</h2>
				<Button
					variant="ghost-muted"
					size="icon-xs"
					className="pane-control"
					aria-label="Close the details panel"
					title="Close"
					onClick={onClose}
				>
					<XIcon aria-hidden="true" />
				</Button>
			</div>
			<div className="session-panel-body">
				<Section title="Environment">
					<div className="session-row">
						<MonitorIcon aria-hidden="true" />
						<span className="session-label">{environment.host}</span>
					</div>
					{environment.folder && (
						<div className="session-folder">
							<button
								type="button"
								className="session-row session-row-button"
								title={`${environment.folder.path}\nCopy the path`}
								onClick={onCopyPath}
							>
								<FolderIcon aria-hidden="true" />
								<span className="session-label">{environment.folder.name}</span>
								<span className="session-value session-path">
									{middleEllipsis(tildePath(environment.folder.path))}
								</span>
							</button>
							<FolderActions onCopyPath={onCopyPath} onOpenArchived={onOpenArchived} />
						</div>
					)}
					{environment.branch && (
						<div className="session-row session-branch" title={environment.branch.title}>
							{detached ? (
								<GitCommitIcon aria-hidden="true" />
							) : (
								<GitBranchIcon aria-hidden="true" />
							)}
							<span className="session-branch-text">
								<span className="session-label">{environment.branch.text}</span>
								{environment.branch.subject && (
									<span className="session-subject">{environment.branch.subject}</span>
								)}
							</span>
						</div>
					)}
					{environment.branchNote && <p className="session-note">{environment.branchNote}</p>}
				</Section>
				{contextPanel ? (
					<ContextBreakdown key={sessionId} source={contextPanel} usage={usage} />
				) : (
					<Section title="Context">
						<div className="session-row" data-testid="session-context">
							<span
								className="session-bar"
								data-tone={context.tone}
								data-measured={context.measured || undefined}
								aria-hidden="true"
							>
								<span style={{ width: `${Math.round(context.fraction * 100)}%` }} />
							</span>
							<span className="session-value">{context.text}</span>
						</div>
					</Section>
				)}
				{!chatOnly && toolServers && (
					<Section title={toolServers.label}>
						<button
							type="button"
							className="session-row session-row-button"
							aria-expanded={serversOpen}
							disabled={toolServers.rows.length === 0}
							onClick={() => setServersOpen((value) => !value)}
						>
							<ServerIcon aria-hidden="true" />
							<span className="session-label">{toolServers.count}</span>
							{toolServers.rows.length > 0 && (
								<ChevronRightIcon
									className="session-chevron"
									data-open={serversOpen || undefined}
									aria-hidden="true"
								/>
							)}
						</button>
						{toolServers.attention && (
							<p className="session-note" data-tone="warning">
								{toolServers.attention}
							</p>
						)}
						{serversOpen && (
							<ul className="session-list">
								{toolServers.rows.map((row) => (
									<li
										key={`${row.origin}:${row.name}`}
										data-state={row.state}
										title={row.detail ?? row.where}
									>
										<span className="session-label">{row.name}</span>
										<span className="session-value">{row.stateLabel}</span>
									</li>
								))}
							</ul>
						)}
					</Section>
				)}
				{outputs && outputs.length > 0 && (
					<Section title="Outputs">
						<ul className="session-list session-outputs" data-testid="session-outputs">
							{outputs.map((file) => (
								<li key={file.path}>
									<button
										type="button"
										className="session-output"
										data-output-row={file.path}
										title={
											file.temporary
												? `${file.path}\nThis file is in a temporary folder and goes with the conversation.`
												: file.path
										}
										onClick={() => onOpenOutput?.(file)}
									>
										<FileTypeIcon path={file.name} />
										<span className="session-label">{file.name}</span>
										{file.temporary && (
											<span className="session-output-hint" data-testid="output-temporary">
												Temporary folder
											</span>
										)}
									</button>
									{file.temporary && onSaveOutput && (
										<button
											type="button"
											className="session-output-save"
											aria-label={`Save a copy of ${file.name}`}
											onClick={() => onSaveOutput(file)}
										>
											Save a copy
										</button>
									)}
								</li>
							))}
						</ul>
					</Section>
				)}
				{computerBackend && (
					<Section title="Computer use">
						<p>{[computerBackend.backend, computerBackend.version].filter(Boolean).join(' ')}</p>
						{computerBackend.fallbackReason && (
							<p data-testid="computer-backend-fallback">{computerBackend.fallbackReason}</p>
						)}
						<ul className="session-list">
							<li>Window input {computerBackend.capabilities.windowInput ? 'yes' : 'no'}</li>
							<li>Controls {computerBackend.capabilities.uiTree ? 'yes' : 'no'}</li>
							<li>Region capture {computerBackend.capabilities.regionCapture ? 'yes' : 'no'}</li>
						</ul>
					</Section>
				)}
				{computerSteps && computerSteps.length > 0 && (
					<Section title="What I did">
						<ul className="session-list" data-testid="computer-steps">
							{computerSteps.slice(-30).map((step, index) => (
								<li key={`${step.at}-${index}`}>
									{[
										step.action,
										step.control ? `"${step.control}"` : undefined,
										step.app ? `in ${step.app}` : undefined,
									]
										.filter(Boolean)
										.join(' ')}
									: {stepVerdictWords(step.verdict)}
									{step.note ? ` - ${step.note}` : ''}
								</li>
							))}
						</ul>
					</Section>
				)}
				{allows && allows.length > 0 && (
					<Section title="Allowed without asking">
						<ul className="session-list">
							{allows.map((allow) => {
								const words = allowWords(allow)
								return (
									<li key={allowKey(allow)} data-testid="conversation-allow-row">
										<span className="session-label" title={words}>
											{words.charAt(0).toUpperCase() + words.slice(1)}
										</span>
										{onRemoveAllow && (
											<button
												type="button"
												className="session-link"
												aria-label={`Ask again about ${words}`}
												onClick={() => onRemoveAllow(allowKey(allow))}
											>
												Remove
											</button>
										)}
									</li>
								)
							})}
						</ul>
					</Section>
				)}
				{apps && (apps.granted.length > 0 || apps.used.length > 0) && (
					<Section title="Applications">
						<ul className="session-list">
							{apps.used.map((app) => (
								<AppRow
									key={app}
									app={app}
									allowed={apps.granted.includes(app)}
									everywhere={apps.always?.includes(app) === true}
									onRevoke={onRevokeApp}
								/>
							))}
							{apps.granted
								.filter((app) => !apps.used.includes(app))
								.map((app) => (
									<AppRow
										key={app}
										app={app}
										allowed
										everywhere={apps.always?.includes(app) === true}
										onRevoke={onRevokeApp}
									/>
								))}
						</ul>
					</Section>
				)}
				{sources && (
					<Section
						title="Sources"
						aside={
							onAttach && (
								<Button
									variant="ghost-muted"
									size="icon-xs"
									aria-label="Add files to the next message"
									title={attachReason ?? 'Add files to the next message'}
									disabled={!!attachReason}
									onClick={onAttach}
								>
									<PlusIcon aria-hidden="true" />
								</Button>
							)
						}
					>
						{sources.length === 0 ? (
							<p className="session-note">Nothing attached yet</p>
						) : (
							<SourceRows
								shown={showAllSources ? sources : sources.slice(0, COLLAPSED_SOURCES)}
								all={sources}
								sessionId={sessionId}
								onShowInConversation={onShowSource}
								onCopyName={onCopySourceName}
							/>
						)}
						{sources.length > COLLAPSED_SOURCES && (
							<button
								type="button"
								className="session-link session-more"
								aria-expanded={showAllSources}
								onClick={() => setShowAllSources((value) => !value)}
							>
								{showAllSources ? 'Show fewer' : `View all (${sources.length})`}
							</button>
						)}
					</Section>
				)}
				{!chatOnly && (
					<Section title="Changes">
						<div className="session-row session-changes">
							<button
								type="button"
								className="session-changes-open"
								title={changes.note}
								onClick={onOpenChanges}
							>
								<FileDiffIcon aria-hidden="true" />
								{changes.hasChanges ? (
									<span className="session-totals">
										<span className="session-added">
											<span aria-hidden="true">+</span>
											<span className="sr-only">Added </span>
											{changes.added}
										</span>
										<span className="session-removed">
											<span aria-hidden="true">−</span>
											<span className="sr-only">Removed </span>
											{changes.removed}
										</span>
										<span className="session-totals-scope">{changes.scope}</span>
									</span>
								) : (
									<span className="session-value">{changes.empty}</span>
								)}
							</button>
							{commit}
						</div>
					</Section>
				)}
				{scheduled}
				<Section title="Background tasks">
					{!jobsKnown && (
						<button type="button" className="session-row session-row-button" onClick={onOpenWork}>
							<TerminalIcon aria-hidden="true" />
							<span className="session-label" data-attention={background.attention || undefined}>
								{background.text}
							</span>
						</button>
					)}
					{jobsKnown && running.length === 0 && finished.length === 0 && (
						<p className="session-note">None</p>
					)}
					{jobsKnown && running.length > 0 && (
						<>
							<p className="session-note session-tasks-running" data-testid="session-jobs-running">
								{runningText(running.length)}
							</p>
							<ul className="session-list" data-testid="session-jobs">
								{running.slice(0, SESSION_TASK_ROWS).map((job) => (
									<li key={`${job.id}:${job.startedAt}`} data-state="running">
										<button
											type="button"
											className="session-row session-row-button session-task-open"
											aria-label={`Show ${jobLabel(job)} in background tasks`}
											onClick={() => onOpenTask(job)}
										>
											{job.kind === 'monitor' ? (
												<EyeIcon aria-hidden="true" />
											) : (
												<TerminalIcon aria-hidden="true" />
											)}
											<span className="session-label" title={jobLabel(job)}>
												{jobLabel(job)}
												{job.server && (
													<span className="task-address">{serverAddress(job.server.url)}</span>
												)}
											</span>
											<span className="session-value" data-testid="session-job-time">
												{job.server?.starting
													? 'Starting…'
													: job.server?.failed
														? 'Failed to start'
														: jobElapsed(job.startedAt, now)}
											</span>
										</button>
										{job.server && onOpenPage && (
											<Button
												variant="ghost-muted"
												size="icon-xs"
												className="session-job-stop"
												disabled={job.server.starting}
												aria-label={`Open the page of ${jobLabel(job)}`}
												title="Open page"
												onClick={() => job.server && onOpenPage(job.server.url)}
											>
												<ArrowUpRightIcon aria-hidden="true" />
											</Button>
										)}
										{onStopJob && (
											<StopButton
												job={job}
												onStop={() => onStopJob(job)}
												pending={pendingStops?.has(job.id) === true}
											/>
										)}
									</li>
								))}
							</ul>
						</>
					)}
					{jobsKnown && running.length > SESSION_TASK_ROWS && (
						<button
							type="button"
							className="session-row session-row-button"
							onClick={() => onOpenTask(running[0] as JobView)}
						>
							<span className="session-label">
								{`${running.length - SESSION_TASK_ROWS} more running`}
							</span>
						</button>
					)}
					{finishedLine && (
						<button
							type="button"
							className="session-row session-row-button"
							disabled={!jobsKnown}
							data-testid="session-jobs-finished"
							onClick={onOpenFinishedTasks}
						>
							<span className="session-label">{finishedLine}</span>
							{jobsKnown && <ChevronRightIcon className="session-chevron" aria-hidden="true" />}
						</button>
					)}
				</Section>
			</div>
		</div>
	)
}
