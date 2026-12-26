import { type ReactNode, useContext, useState } from 'react'
import { withScratchLabel } from '../shared/conversation-files.js'
import type { ThreadState } from '../shared/projection.js'
import {
	ActivityActionsContext,
	BackgroundJobsContext,
	BackgroundWorkContext,
	OpenMemoryContext,
	fullPath,
	openAction,
	openTarget,
} from './activity-actions.js'
import { backgroundNote } from './background-tasks-model.js'
import { ComputerFrameThumb, ToolImageAttachment } from './computer-frame-thumb.js'
import { CopyButton } from './copy-button.js'
import { DecisionRow } from './decision-row.js'
import { RowAction } from './finished-work-row.js'
import {
	ChevronRightIcon,
	FileTextIcon,
	GlobeIcon,
	ImageIcon,
	LoaderCircleIcon,
	PencilIcon,
	SearchIcon,
	SquareIcon,
	TerminalIcon,
	WrenchIcon,
} from './icons.js'
import { ActionTip } from './message-actions.js'
import { MessageTime, timeDescription } from './message.js'
import { ScheduleCreatedCard } from './schedule-created-card.js'
import { scheduleCreatedOfTool } from './schedule-review-card-model.js'
import { ShellCell } from './shell-cell-view.js'
import { savedSkillOfTool } from './skill-save-card-model.js'
import { SkillSavedCard } from './skill-saved-card.js'
import { ConnectorStep } from './tool-input-view.js'
import { ToolBodyView } from './tool-output-view.js'
import { plainTerminalText } from './tool-output.js'
import {
	type ActionKind,
	toolTranscriptPresentation,
	workflowOfTool,
} from './tool-transcript-presentation.js'
import { ToolView } from './tool-view.js'
import { RowChoicesContext, useTranscriptDetail } from './transcript-detail.js'
import { elapsedLabel } from './transcript-layout.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useClock } from './use-clock.js'
import { WorkflowRunCard } from './workflow-run-card.js'

export function actionIcon(kind: ActionKind) {
	return kind === 'command'
		? TerminalIcon
		: kind === 'edit'
			? PencilIcon
			: kind === 'image'
				? ImageIcon
				: kind === 'read' || kind === 'skill'
					? FileTextIcon
					: kind === 'search' || kind === 'web' || kind === 'lookup'
						? SearchIcon
						: kind === 'browser' || kind === 'page' || kind === 'fetch'
							? GlobeIcon
							: kind === 'memory'
								? FileTextIcon
								: WrenchIcon
}

/** Hover or keyboard focus on a row shows the text; the row itself is the focus stop. */
function Tip({
	text,
	focused,
	className,
	children,
}: {
	text: string
	focused: boolean
	className: string
	children: ReactNode
}) {
	const [hover, setHover] = useState(false)
	return (
		<Tooltip open={hover || focused} onOpenChange={setHover}>
			<TooltipTrigger render={<span className={className} />}>{children}</TooltipTrigger>
			<TooltipPopup variant="code" side="top">
				{text}
			</TooltipPopup>
		</Tooltip>
	)
}

function focusVisible(target: HTMLElement): boolean {
	try {
		return target.matches(':focus-visible')
	} catch {
		return true
	}
}

/** A running command's row shows its time from here on. */
export const COMMAND_TIME_FROM_MS = 10_000

function RunningTime({ since }: { since: number }) {
	const elapsed = useClock(true) - since
	return elapsed < COMMAND_TIME_FROM_MS ? null : (
		<span className="tool-running-time" aria-hidden="true">
			· {elapsedLabel(elapsed)}
		</span>
	)
}

/** The verb of a row's words stands apart so the open block can mute it: "Read" in "Read notes.txt". */
/**
 * How the headlines the app writes open when they already say how a row ended: "Couldn’t edit x",
 * "Cancelled read of x", "Command interrupted". The status word beside one would say it twice, so it
 * stays for screen readers only. A headline that opens with "Waiting" carries the warning colour on
 * that word instead.
 */
const OUTCOME_SAID: Partial<Record<string, RegExp>> = {
	waiting: /^Waiting /,
	failed: /^(?:Couldn’t |Failed to |Command failed)/,
	cancelled: /^(?:Cancelled |Command cancelled)/,
	interrupted: /^(?:Interrupted |Command interrupted)/,
	skipped: /^(?:Skipped |Command skipped)/,
	declined: /^(?:Declined |Command declined)/,
}

function VerbAndObject({
	text,
	verb,
}: {
	text: string
	/** Where the verb is; `null` mutes nothing; absent mutes the first word. */
	verb?: { start: number; end: number } | null
}) {
	if (verb === null) return <>{text}</>
	if (verb) {
		if (verb.end <= verb.start || verb.end > text.length) return <>{text}</>
		return (
			<>
				{text.slice(0, verb.start)}
				<span className="tool-verb">{text.slice(verb.start, verb.end)}</span>
				{text.slice(verb.end)}
			</>
		)
	}
	const space = text.indexOf(' ')
	if (space <= 0 || space === text.length - 1) return <>{text}</>
	return (
		<>
			<span className="tool-verb">{text.slice(0, space)}</span>
			{text.slice(space)}
		</>
	)
}

/** A subagent row's words: what happened in the muted verb, the task's short name in the normal text colour. */
function SubagentWords({ verb, title }: { verb: string; title?: string }) {
	return (
		<span className="tool-label">
			<span className="tool-verb">{verb}</span>
			{title ? (
				<>
					{' '}
					<span className="tool-delegate-title">{title}</span>
				</>
			) : null}
		</span>
	)
}

/** The duration rides the tooltip a row already has, so a sighted reader sees it too. */
function withTook(text: string, took: string | undefined): string {
	return took ? `${text} · ${took}` : text
}

/** An edit's counts in words, for the accessible name of the line or row that shows them. */
export function countedLines(added = 0, removed = 0): string[] {
	return [
		...(added ? [`${added} ${added === 1 ? 'line' : 'lines'} added`] : []),
		...(removed ? [`${removed} ${removed === 1 ? 'line' : 'lines'} removed`] : []),
	]
}

/** One admitted action: a one-line row, with a disclosure only when there is output to inspect. */
export function ToolTranscriptRow({
	thread,
	id,
	onOpenChange,
	quiet = false,
	open,
	lineTitle,
	live,
}: {
	thread: ThreadState
	id: string
	onOpenChange?: (open: boolean) => void
	/** Set when the row's open state is kept outside it. */
	open?: boolean
	/** The row stands as the line of its work: the tooltip that line would have had. */
	lineTitle?: string
	/** The row is the running work's line: the line's mark and time stand in for its own. */
	live?: { mark?: ReactNode; clock?: ReactNode }
	/** Inside a Worked block: no visible clock; the time stays in the row's tooltip. */
	quiet?: boolean
}) {
	const actions = useContext(ActivityActionsContext)
	const openBackground = useContext(BackgroundWorkContext)
	const backgroundJobs = useContext(BackgroundJobsContext)
	const delegation = actions?.delegation
	const [stopping, setStopping] = useState(false)
	const [focused, setFocused] = useState(false)
	const tool = thread.tools[id]
	// Open as the person left it; untouched, open only at the most detailed view level.
	const everything = useTranscriptDetail() === 'everything'
	const choices = useContext(RowChoicesContext)
	const [chosenRow, setChosenRow] = useState(() => tool && choices?.get(id))
	// The latest choice in this window wins over one kept from before, wherever the row is drawn.
	const rowOpen = choices?.get(id) ?? open ?? chosenRow ?? everything
	const presentation = toolTranscriptPresentation(thread, id)
	if (!tool || !presentation) return null
	// A skill that was saved reads as a card, not as one more action line.
	const saved = savedSkillOfTool(tool)
	if (saved) return <SkillSavedCard name={saved.name} path={saved.path} />
	// A task the person confirmed reads as a card with a link to its page.
	const created = scheduleCreatedOfTool(tool)
	if (created) return <ScheduleCreatedCard name={created.name} paused={created.paused} />
	if (presentation.decision)
		return (
			<DecisionRow
				toolCallId={tool.toolCallId}
				state={presentation.state}
				label={presentation.label}
				decision={presentation.decision}
			/>
		)
	// What the model saw after this call, when the host sent it and it is among the newest few.
	const frame = thread.computerFrames?.find((item) => item.toolCallId === tool.toolCallId)
	const sessionId = actions?.sessionId
	const readImage = typeof window === 'undefined' ? undefined : window.namzu?.readToolImage
	const thumb = frame ? (
		<ComputerFrameThumb frame={frame} />
	) : sessionId && readImage && Array.isArray(tool.attachments) ? (
		tool.attachments
			.slice(0, 4)
			.map(({ index }) => (
				<ToolImageAttachment
					key={`${sessionId}:${id}:${index}`}
					read={() => readImage(sessionId, tool.toolCallId, index)}
				/>
			))
	) : null
	const {
		label,
		state,
		statusLabel,
		detailView,
		callDetail,
		quietCompleted,
		kind,
		lead,
		file,
		main,
		tail,
		meta,
		verb,
		stats,
		body,
		shell,
		reason,
		reasonDetail,
		blockedCommand,
		connector,
	} = presentation
	const Icon = actionIcon(kind)
	const setRowOpen = (next: boolean) => {
		setChosenRow(next)
		choices?.set(id, next)
		onOpenChange?.(next)
	}
	const openMemory = useContext(OpenMemoryContext) ?? undefined
	const active = state === 'running' || state === 'waiting'
	const liveOutput = active && kind === 'command' ? tool.progress?.output : undefined
	const callFacts =
		tool.facts ?? (tool.callView?.kind === 'generic' ? tool.callView.facts : undefined)
	const turn = thread.timeline.find((entry) => entry.kind === 'tool' && entry.id === id)?.turn
	const turnId = turn === undefined ? undefined : thread.turns[turn]?.turnId
	const clipped =
		tool.outputClipped ||
		(tool.view.kind === 'terminal' &&
			/\btruncated by the (?:host|sandbox) output cap\b/u.test(tool.view.output))
	const failure =
		state === 'failed'
			? (reasonDetail ?? reason ?? (detailView?.kind === 'generic' ? detailView.label : undefined))
			: undefined
	// That a delegated agent is writing is not news about this call: the row already runs.
	const progress =
		tool.progress?.message === 'Writing a reply' && tool.progress.fraction === undefined
			? undefined
			: tool.progress
	const expandable = !shell && Boolean(callDetail || detailView || body || progress || connector)
	// A declined change never happened, so there is no file to open; its note is what the row opens to.
	// A call that failed for want of the file has nothing to open.
	const opens =
		state !== 'declined' &&
		!(state === 'failed' && tail) &&
		file &&
		(kind === 'edit' || kind === 'read')
			? kind === 'edit'
				? openTarget(actions, file.path) !== undefined
				: Boolean(actions?.onOpenChangedFile)
			: false
	// A clock beside every row is noise; a call that took a second or more says so on hover and to screen readers.
	// A command that went to the background ran on after its call returned: the call's time is not
	// the command's, so none is said.
	const took =
		!presentation.shell?.background &&
		tool.durationMs !== undefined &&
		Number.isFinite(tool.durationMs) &&
		tool.durationMs >= 1000
			? `Took ${elapsedLabel(tool.durationMs)}`
			: undefined
	// Screen readers get the command or the full path the sighted reader sees in the tooltip.
	const quietTime = quiet ? timeDescription(tool.startedTime ?? tool.endedTime) : undefined
	const subject = file ? fullPath(file.path, actions?.projectRoot) : presentation.tooltip
	const description = [subject, quietTime, took].filter(Boolean).join('. ') || undefined
	const focusProps = {
		'aria-description': description,
		onFocus: (event: React.FocusEvent<HTMLElement>) =>
			setFocused(focusVisible(event.currentTarget)),
		onBlur: () => setFocused(false),
	}
	const name = file ? (
		<Tip
			className="tool-file"
			text={withTook(fullPath(file.path, actions?.projectRoot), took)}
			focused={focused}
		>
			{file.name}
		</Tip>
	) : null
	const tailText = tail ? <span className={`tool-tail ${state}`}>{tail}</span> : null
	const metaText = meta ? <code className="tool-meta">{meta}</code> : null
	const changed =
		stats && (stats.added > 0 || stats.removed > 0) ? (
			<span className="tool-stats">
				{stats.added > 0 && <span className="tool-stats-added">+{stats.added}</span>}
				{stats.removed > 0 && <span className="tool-stats-removed">−{stats.removed}</span>}
			</span>
		) : null
	// A command's time runs from the moment it started executing, so a question another call asks
	// does not restart it. A command that itself waits for an answer is not in the running state.
	const runningTime = live ? (
		live.clock
	) : kind === 'command' && state === 'running' && tool.startedTime ? (
		<RunningTime since={tool.startedTime.at} />
	) : null
	// The line's mark takes the icon's place while this row is the running work.
	const rowIcon = live?.mark || <Icon className="tool-icon" aria-hidden="true" />
	// What follows the headline (how it ended, how much changed) never shrinks: only the words
	// before it are cut with an ellipsis when the row is narrow.
	const split = `${tailText || changed || meta || runningTime ? ' tool-label-split' : ''}${meta ? ' tool-label-meta' : ''}`
	const text =
		lead && file ? (
			<span className={`tool-label${split}`}>
				<span className="tool-main">
					<span className="tool-verb">{lead}</span> {name}
				</span>
				{tailText}
				{changed}
				{live?.clock}
			</span>
		) : presentation.tooltip ? (
			<span className={`tool-label${split}`}>
				<span className="tool-main">
					<Tip
						className="tool-tip-text"
						text={withTook(presentation.tooltip, took)}
						focused={focused}
					>
						<VerbAndObject text={main ?? label} verb={verb} />
					</Tip>
				</span>
				{metaText}
				{tailText}
				{runningTime}
			</span>
		) : (
			<span className={`tool-label${split}`}>
				<span className="tool-main">
					<VerbAndObject text={main ?? label} verb={verb} />
				</span>
				{metaText}
				{tailText}
				{runningTime}
			</span>
		)
	// A failed command already says how it ended after its headline ("· failed (exit 3)"): the
	// separate badge would say it twice, so it stays for screen readers only.
	// A finished command opens as input and output, and its row says "Failed" itself.
	const step = Boolean(shell && !shell.background && !shell.notice && !liveOutput)
	// The same goes for a headline the app wrote that opens with how the row ended. A step named in the
	// model's own words (`verb` is set for those) says what it was for, not how it went.
	const outcomeSaid = verb === undefined && Boolean(OUTCOME_SAID[state]?.test(lead ?? label))
	const waitingSaid = state === 'waiting' && outcomeSaid
	const quietStatus =
		quietCompleted ||
		outcomeSaid ||
		(state === 'failed' && kind === 'command' && Boolean(tail || (shell && !step)))
	const delegate = tool.facts?.kind === 'delegate' ? tool.facts : undefined
	const recordedChild = tool.childSessionId ?? delegate?.childSessionId
	const liveAgent = recordedChild
		? delegation?.live?.get(`session:${recordedChild}`)
		: delegation?.live?.get(`tool:${tool.toolCallId}`)
	const child = recordedChild ?? liveAgent?.sessionId
	// The agent as it is now, where the engine says; else what the call itself saved.
	const paused =
		kind === 'delegate' &&
		(liveAgent ? liveAgent.pausedCause !== undefined : delegate?.paused === true)
	// A paused delegation is headlined so: the call's own "failed" would contradict it.
	// How it ended follows the words; the clock stands at the far edge, past the chevron.
	const status = (paused || statusLabel) && (
		<span
			className={quietStatus || paused ? 'tool-status transcript-visually-hidden' : 'tool-status'}
		>
			{paused ? 'Paused' : statusLabel}
		</span>
	)
	const clock = !quiet && <MessageTime time={tool.startedTime ?? tool.endedTime} />
	const trailing = (
		<>
			{status}
			{clock}
		</>
	)
	const props = {
		className: `tool ${state}${active ? ' active' : ''} tool-kind-${kind}`,
		'data-tool-call-id': tool.toolCallId,
		'data-tool-state': state,
		'data-waiting-said': waitingSaid ? '' : undefined,
		// A row with its own hover tooltip carries the time for screen readers only.
		title:
			!file && !presentation.tooltip
				? (lineTitle ?? ([quietTime, took].filter(Boolean).join('. ') || undefined))
				: undefined,
	}
	const childStatus = tool.childStatus ?? delegate?.childStatus
	const canStop =
		liveAgent?.running ??
		(!tool.historicalStatus && (childStatus === 'running' || childStatus === 'pending'))
	if (kind === 'workflow') {
		const started = workflowOfTool(tool)
		return (
			<div {...props}>
				<div className="tool-delegate-line">
					<div className="tool-trigger tool-summary">
						{presentation.subagent ? <SubagentWords {...presentation.subagent} /> : text}
						{active && <LoaderCircleIcon className="tool-delegate-spinner" aria-hidden="true" />}
						{trailing}
					</div>
				</div>
				{started?.runId && started.name ? (
					<WorkflowRunCard runId={started.runId} name={started.name} />
				) : started?.described ? (
					<WorkflowRunCard described={started.described} />
				) : null}
			</div>
		)
	}
	if (kind === 'delegate') {
		const summary = (
			<>
				{liveAgent?.status === 'cancelled' ? (
					<span className="tool-label">Stopped</span>
				) : paused && presentation.subagent ? (
					// Its work is kept: neither a failure nor a finished run.
					<SubagentWords {...presentation.subagent} verb="Paused subagent" />
				) : presentation.subagent ? (
					<SubagentWords
						{...(liveAgent &&
						!liveAgent.running &&
						presentation.subagent.verb === 'Running subagent'
							? { ...presentation.subagent, verb: 'Ran subagent' }
							: liveAgent?.running && presentation.subagent.verb === 'Ran subagent'
								? { ...presentation.subagent, verb: 'Running subagent' }
								: presentation.subagent)}
					/>
				) : (
					text
				)}
				{canStop && <LoaderCircleIcon className="tool-delegate-spinner" aria-hidden="true" />}
				{/* In a group of rows the way to the agent is a word, not a chevron that shows on hover. */}
				{child && delegation && quiet && <span className="row-action-word">Open</span>}
				{child && delegation && (
					<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
				)}
				{trailing}
			</>
		)
		const openChild = () => {
			if (child && delegation) delegation.open(child, delegate?.description ?? 'Subagent')
		}
		return (
			<div {...props}>
				<div className="tool-delegate-line">
					{child && delegation ? (
						<button type="button" className="tool-trigger tool-summary" onClick={openChild}>
							{summary}
						</button>
					) : (
						<div className="tool-trigger tool-summary">{summary}</div>
					)}
					{child && delegation && canStop && (
						<Tooltip>
							<TooltipTrigger
								render={
									<button
										type="button"
										className="tool-delegate-stop"
										aria-label="Stop"
										disabled={stopping}
										onClick={() => {
											setStopping(true)
											void delegation.stop(child).finally(() => setStopping(false))
										}}
									/>
								}
							>
								<SquareIcon aria-hidden="true" />
							</TooltipTrigger>
							<TooltipPopup>
								<ActionTip title="Stop" description="Ends this subagent's work." />
							</TooltipPopup>
						</Tooltip>
					)}
				</div>
				{thumb}
			</div>
		)
	}
	if (opens && file && actions)
		return (
			<div {...props}>
				<button
					type="button"
					className="tool-trigger tool-open"
					aria-label={[label, ...countedLines(stats?.added, stats?.removed)].join('. ')}
					onClick={() => openAction(actions, file.path)}
					{...focusProps}
				>
					{rowIcon}
					{text}
					{trailing}
				</button>
				{thumb}
			</div>
		)
	if (step && shell)
		return (
			<Collapsible {...props} open={rowOpen} onOpenChange={setRowOpen}>
				<CollapsibleTrigger className="tool-trigger" {...focusProps}>
					{rowIcon}
					{text}
					{status}
					<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
					{clock}
				</CollapsibleTrigger>
				{thumb}
				<CollapsiblePanel instant>
					<ShellCell
						structured
						cell={{ ...shell, clipped: shell.clipped || clipped }}
						turnId={turnId}
						callId={tool.toolCallId}
					/>
				</CollapsiblePanel>
				{reason && (
					<p className="tool-reason" title={reasonDetail}>
						{reason}
					</p>
				)}
			</Collapsible>
		)
	// In a group of rows a background command's output is one action on the row, in the pane that
	// lists the tasks: "View live output" while the job runs, "Open" once it ended. A job nobody can
	// read the output of, or a window with no such pane, has no action.
	const groupJob =
		quiet && shell?.background && shell.jobId && openBackground
			? { id: shell.jobId, job: backgroundJobs?.jobs.find((row) => row.id === shell.jobId) }
			: undefined
	if (groupJob && shell)
		return (
			<div {...props} data-group-row="command" data-job-state={groupJob.job?.status}>
				<div className="tool-trigger tool-summary" {...focusProps}>
					<span className="group-row-title">{main ?? label}</span>
					{/* What the job is doing, for a screen reader: the row itself says it with its action. */}
					<span className="transcript-visually-hidden">{backgroundNote(groupJob.job).text}</span>
					{trailing}
					<RowAction
						// Until the jobs have been read, a job that was just handed over is taken to be running.
						label={
							groupJob.job
								? groupJob.job.status === 'running'
									? 'View live output'
									: 'Open'
								: backgroundJobs?.known
									? 'Open'
									: 'View live output'
						}
						onClick={() => openBackground?.({ id: groupJob.id })}
					/>
				</div>
			</div>
		)
	// A note kept for later: the row says what was kept, with Open to the notes of the project.
	if (kind === 'memory')
		return (
			<div {...props}>
				{/* biome-ignore lint/a11y/noNoninteractiveTabindex: the row's tooltip and description appear on keyboard focus, so a summary with no control of its own must be reachable */}
				<div className="tool-trigger tool-summary" tabIndex={0} {...focusProps}>
					{rowIcon}
					{text}
					{trailing}
					{openMemory && state === 'completed' && tool.title !== 'delete_memory' && (
						<RowAction label="Open" onClick={openMemory} />
					)}
				</div>
			</div>
		)
	// A refused command: its whole text sits in a block the row opens, and its copy button is in the row.
	if (blockedCommand)
		return (
			<Collapsible {...props} open={rowOpen} onOpenChange={setRowOpen}>
				<div className="tool-blocked-line">
					<CollapsibleTrigger className="tool-trigger" {...focusProps}>
						{rowIcon}
						{text}
						{status}
						<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
						{clock}
					</CollapsibleTrigger>
					<CopyButton className="tool-copy-action" label="Copy command" text={blockedCommand} />
				</div>
				<CollapsiblePanel instant>
					<div className="command-input" data-command-input data-blocked-command>
						<pre
							className="command-input-text"
							// biome-ignore lint/a11y/noNoninteractiveTabindex: a long command is scrolled by keyboard
							tabIndex={0}
							aria-label="Command"
							title={
								withScratchLabel(blockedCommand) === blockedCommand ? undefined : blockedCommand
							}
						>
							<code>{withScratchLabel(blockedCommand)}</code>
						</pre>
					</div>
				</CollapsiblePanel>
				{reason && (
					<p className="tool-reason" title={reasonDetail}>
						{reason}
					</p>
				)}
			</Collapsible>
		)
	if (shell || liveOutput || !expandable)
		return (
			<div {...props}>
				{/* A row whose only extra is a tooltip is still a keyboard stop, so focus can show it. */}
				{liveOutput ? (
					<button
						type="button"
						className="tool-trigger"
						aria-expanded={rowOpen}
						{...focusProps}
						onClick={() => setRowOpen(!rowOpen)}
					>
						{rowIcon}
						{text}
						{status}
						<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
						{clock}
					</button>
				) : (
					<div
						className="tool-trigger tool-summary"
						tabIndex={file || presentation.tooltip ? 0 : undefined}
						{...focusProps}
					>
						{rowIcon}
						{text}
						{trailing}
					</div>
				)}
				{thumb}
				{(shell || (liveOutput && rowOpen)) && (
					<ShellCell
						cell={
							shell
								? { ...shell, clipped: shell.clipped || clipped }
								: {
										failed: false,
										command: callFacts?.kind === 'command' ? callFacts.command : undefined,
									}
						}
						output={liveOutput}
						initiallyExpanded={liveOutput ? rowOpen : undefined}
						turnId={turnId}
						callId={tool.toolCallId}
					/>
				)}
				{!shell && failure && (
					<CopyButton
						className="tool-copy-action"
						label="Copy error"
						text={plainTerminalText(failure)}
					/>
				)}
				{reason && (
					<p className="tool-reason" title={reasonDetail}>
						{reason}
					</p>
				)}
			</div>
		)
	return (
		<Collapsible {...props} open={rowOpen} onOpenChange={setRowOpen}>
			<CollapsibleTrigger className="tool-trigger" {...focusProps}>
				{rowIcon}
				{text}
				{status}
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
				{clock}
			</CollapsibleTrigger>
			{thumb}
			<CollapsiblePanel instant>
				{callDetail && <ToolView view={callDetail} state={state} />}
				{body ? <ToolBodyView body={body} /> : null}
				{detailView && <ToolView view={detailView} state={state} />}
				{connector && <ConnectorStep detail={connector} state={state} />}
				{connector && reason && (
					<p className="tool-reason" title={reasonDetail}>
						{reason}
					</p>
				)}
				{failure && !connector && (
					<CopyButton
						className="tool-copy-action"
						label="Copy error"
						text={plainTerminalText(failure)}
					/>
				)}
				{progress && (
					<output className="tool-progress">
						{plainTerminalText(progress.message)}
						{progress.fraction !== undefined && <progress value={progress.fraction} max={1} />}
					</output>
				)}
			</CollapsiblePanel>
		</Collapsible>
	)
}
