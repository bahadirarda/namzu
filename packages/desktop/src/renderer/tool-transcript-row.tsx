import { type ReactNode, useContext, useState } from 'react'
import { withScratchLabel } from '../shared/conversation-files.js'
import { humanToolName } from '../shared/history-work.js'
import type { ThreadState } from '../shared/projection.js'
import { WAITING_FOR_NETWORK } from '../shared/protocol.js'
import {
	ActivityActionsContext,
	BackgroundJobsContext,
	BackgroundWorkContext,
	DisclosureContext,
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
import { MarkdownContent, MessageTime, timeDescription } from './message.js'
import { findingsOfTool } from './review-findings-model.js'
import { ReviewFindingsCard } from './review-findings.js'
import { ScheduleCreatedCard } from './schedule-created-card.js'
import { scheduleCreatedOfTool } from './schedule-review-card-model.js'
import { ScrollBox } from './scroll-box.js'
import { CommandInput, ShellCell } from './shell-cell-view.js'
import { savedSkillOfTool } from './skill-save-card-model.js'
import { SkillSavedCard } from './skill-saved-card.js'
import { StepBox } from './step-box.js'
import { ConnectorStep } from './tool-input-view.js'
import { ToolBodyView } from './tool-output-view.js'
import { plainTerminalText } from './tool-output.js'
import {
	type ActionKind,
	toolTranscriptPresentation,
	workflowOfTool,
} from './tool-transcript-presentation.js'
import { ToolView } from './tool-view.js'
import { useTranscriptDetail } from './transcript-detail.js'
import { elapsedLabel } from './transcript-layout.js'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from './ui/collapsible.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { useClock } from './use-clock.js'
import { WorkflowRunCard } from './workflow-run-card.js'
import { workDisclosureKey } from './workspace-presentation.js'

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
	failed: /^(?:Couldn’t |Failed to )/,
	cancelled: /^(?:Cancelled |Stopped )/,
	interrupted: /^Stopped /,
	skipped: /^Skipped /,
	declined: /^Declined /,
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
	quiet = false,
	lineTitle,
	live,
}: {
	thread: ThreadState
	id: string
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
	const disclosures = useContext(DisclosureContext)
	// Only where no conversation keeps the choice.
	const [localOpen, setLocalOpen] = useState<boolean>()
	const tool = thread.tools[id]
	// Untouched, a row is open only at the most detailed view level.
	const everything = useTranscriptDetail() === 'everything'
	const presentation = toolTranscriptPresentation(thread, id)
	if (!tool || !presentation) return null
	// The call's own key, so what the person opened stays open as the row moves into a group or
	// finishes. Nothing but a press writes it: the row never opens or shuts by itself.
	const turn = thread.timeline.find((entry) => entry.kind === 'tool' && entry.id === id)?.turn
	const openKey =
		turn === undefined ? undefined : (workDisclosureKey(turn, `step:tool-${id}`) ?? id)
	// A note that could not be saved starts open at every level.
	const open =
		(openKey ? disclosures?.choices[openKey] : undefined) ??
		localOpen ??
		presentation.kept?.unsaved ??
		everything
	const onOpenChange = (next: boolean) => {
		setLocalOpen(next)
		if (openKey) disclosures?.choose(openKey, next)
	}
	// A skill that was saved reads as a card, not as one more action line.
	const saved = savedSkillOfTool(tool)
	if (saved) return <SkillSavedCard name={saved.name} path={saved.path} />
	// What a review reported reads as a card of its findings.
	const findings = findingsOfTool(tool)
	if (findings) return <ReviewFindingsCard id={id} findings={findings} />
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
				open={open}
				onOpenChange={onOpenChange}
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
		reasonOnRow,
		connector,
		code,
		kept,
	} = presentation
	const Icon = actionIcon(kind)
	const openMemory = useContext(OpenMemoryContext) ?? undefined
	const active = state === 'running' || state === 'waiting'
	const liveOutput = active && kind === 'command' ? tool.progress?.output : undefined
	const callFacts =
		tool.facts ?? (tool.callView?.kind === 'generic' ? tool.callView.facts : undefined)
	const turnId = turn === undefined ? undefined : thread.turns[turn]?.turnId
	const running = kind === 'command' && !shell && (state === 'running' || liveOutput !== undefined)
	const powershell =
		callFacts?.kind === 'command' && callFacts.shell === 'powershell'
			? { shell: 'powershell' as const }
			: {}
	const runningCommand =
		(callFacts?.kind === 'command' ? callFacts.command : undefined) ??
		(tool.view.kind === 'terminal' ? tool.view.command : undefined) ??
		(tool.callView?.kind === 'terminal' ? tool.callView.command : undefined)
	// What a stopped command had printed, where its answer brought nothing to show instead.
	const stoppedOutput =
		kind === 'command' && !shell && !active && !detailView
			? (tool.stoppedOutput ??
				(state === 'interrupted' || state === 'cancelled' ? tool.progress?.output : undefined))
			: undefined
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
	const expandable =
		!shell &&
		Boolean(callDetail || detailView || body || progress || connector || (reason && !reasonOnRow))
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
	const openFile = opens && file && actions ? () => openAction(actions, file.path) : undefined
	// The path over an opened read or edit is the file itself; the row's name keeps its own way.
	const openPath =
		file && actions?.onOpenChangedFile ? () => actions.onOpenChangedFile?.(file.path) : openFile
	const name = file ? (
		<Tip
			className="tool-file"
			text={withTook(fullPath(file.path, actions?.projectRoot), took)}
			focused={focused}
		>
			{/* In a row that also opens in place, the name is the one way to the file. */}
			{code && openFile ? (
				<button type="button" className="tool-file-open" onClick={openFile} {...focusProps}>
					{file.name}
				</button>
			) : (
				file.name
			)}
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
	// A command handed to the background is worded for its job: running, or finished.
	// A job the engine no longer holds, as after a restart, is worded from its recorded end.
	const job =
		shell?.background && shell.jobId
			? (backgroundJobs?.jobs.find((row) => row.id === shell.jobId) ?? shell.ended)
			: undefined
	const jobNote = shell?.background ? backgroundNote(job) : undefined
	const jobTitle =
		job && jobNote && presentation.job
			? /^(?:Running|Watching) /.test(jobNote.text)
				? presentation.job.running
				: jobNote.text === 'Finished in background'
					? presentation.job.finished
					: presentation.job.attempt
			: undefined
	const headline = jobTitle ?? main ?? label
	// The job's words are the app's own tense of the same sentence: its first word is the verb.
	const headlineVerb = jobTitle ? undefined : verb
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
						<VerbAndObject text={headline} verb={headlineVerb} />
					</Tip>
				</span>
				{metaText}
				{tailText}
				{runningTime}
			</span>
		) : (
			<span className={`tool-label${split}`}>
				<span className="tool-main">
					<VerbAndObject text={headline} verb={headlineVerb} />
				</span>
				{metaText}
				{tailText}
				{runningTime}
			</span>
		)
	// A finished command opens as input and output, and its row says "Failed" itself.
	const step = Boolean(shell && !shell.background && !shell.notice && !liveOutput)
	// A headline the app wrote that already says how the row ended keeps its status word for screen
	// readers only. A step named in the model's own words (`verb` is set for those) says what it was
	// for, not how it went.
	const outcomeSaid =
		presentation.outcomeSaid === true ||
		(verb === undefined && Boolean(OUTCOME_SAID[state]?.test(lead ?? label)))
	const waitingSaid = state === 'waiting' && outcomeSaid
	const quietStatus = quietCompleted || outcomeSaid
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
	// A helper that ended while the call stayed as it was says how it ended.
	const agentEnd =
		kind !== 'delegate' || !liveAgent || liveAgent.running || paused
			? undefined
			: liveAgent.status === 'cancelled'
				? 'Stopped'
				: liveAgent.status === 'failed' || liveAgent.status === 'rejected'
					? 'Failed'
					: undefined
	// A helper taken up again after it failed is running now, whatever the call recorded.
	const resumed =
		kind === 'delegate' &&
		!paused &&
		state === 'failed' &&
		(liveAgent?.running === true || liveAgent?.status === 'completed')
	const statusWord = paused ? 'Paused' : resumed ? '' : (agentEnd ?? statusLabel)
	const status = statusWord && (
		<span
			className={
				// In a group of helpers only the task's name shows, so the word stands beside it there.
				kind === 'delegate' && !paused && (quietStatus || agentEnd)
					? 'tool-status tool-status-beside-words'
					: quietStatus || paused
						? 'tool-status transcript-visually-hidden'
						: 'tool-status'
			}
		>
			{statusWord}
		</span>
	)
	const clock = !quiet && <MessageTime time={tool.startedTime ?? tool.endedTime} />
	const trailing = (
		<>
			{status}
			{clock}
		</>
	)
	const shownState = resumed
		? liveAgent?.running
			? 'running'
			: 'completed'
		: agentEnd === 'Failed'
			? 'failed'
			: agentEnd === 'Stopped'
				? 'cancelled'
				: state
	const props = {
		className: `tool ${shownState}${active ? ' active' : ''} tool-kind-${kind}`,
		'data-tool-call-id': tool.toolCallId,
		'data-tool-state': shownState,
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
				{agentEnd && presentation.subagent ? (
					<SubagentWords
						{...presentation.subagent}
						verb={agentEnd === 'Stopped' ? 'Stopped subagent' : 'Failed to run subagent'}
					/>
				) : paused && presentation.subagent ? (
					// Its work is kept: neither a failure nor a finished run.
					<SubagentWords {...presentation.subagent} verb="Paused subagent" />
				) : presentation.subagent ? (
					<SubagentWords
						{...(liveAgent &&
						!liveAgent.running &&
						(resumed || presentation.subagent.verb === 'Running subagent')
							? { ...presentation.subagent, verb: 'Ran subagent' }
							: liveAgent?.running && (resumed || presentation.subagent.verb === 'Ran subagent')
								? { ...presentation.subagent, verb: 'Running subagent' }
								: presentation.subagent)}
					/>
				) : (
					text
				)}
				{/* What it is doing while it works: that it waits for the network, or else the last tool it
				    started and how many so far. */}
				{canStop && liveAgent?.waiting && (
					<span className="tool-delegate-step">{WAITING_FOR_NETWORK}</span>
				)}
				{canStop && !liveAgent?.waiting && liveAgent?.latestTool && (
					<span className="tool-delegate-step">
						<span className="tool-delegate-step-name" title={liveAgent.latestTool}>
							{humanToolName(liveAgent.latestTool)}
						</span>
						{liveAgent.toolCalls !== undefined && <span>· {liveAgent.toolCalls}</span>}
					</span>
				)}
				{canStop && <LoaderCircleIcon className="tool-delegate-spinner" aria-hidden="true" />}
				{/* In a group of rows how it ended stands before the way to the agent. */}
				{quiet && status}
				{/* In a group of rows the way to the agent is a word, not a chevron that shows on hover. */}
				{child && delegation && quiet && <span className="row-action-word">Open</span>}
				{child && delegation && (
					<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
				)}
				{quiet ? clock : trailing}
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
	// A finished read or edit opens in place to what it read or changed.
	if (code)
		return (
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
				<div className="tool-code-line">
					<CollapsibleTrigger
						className="tool-trigger tool-code-cover"
						aria-label={[label, ...countedLines(stats?.added, stats?.removed)].join('. ')}
						{...focusProps}
					/>
					<div className="tool-trigger tool-code-words">
						{rowIcon}
						{text}
						{status}
						<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
						{clock}
					</div>
				</div>
				{thumb}
				<CollapsiblePanel>
					<StepBox code={code} onOpen={openPath} />
				</CollapsiblePanel>
			</Collapsible>
		)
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
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
				<CollapsibleTrigger className="tool-trigger" {...focusProps}>
					{rowIcon}
					{text}
					{status}
					<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
					{clock}
				</CollapsibleTrigger>
				{thumb}
				<CollapsiblePanel>
					<ShellCell
						structured
						cell={{ ...shell, clipped: shell.clipped || clipped }}
						turnId={turnId}
						callId={tool.toolCallId}
					/>
					{reason && (
						<p className="tool-reason" title={reasonDetail}>
							{reason}
						</p>
					)}
				</CollapsiblePanel>
			</Collapsible>
		)
	// A command that is still running opens at once to its box, with what it has printed inside.
	if (running && (runningCommand || liveOutput))
		return (
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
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
						running
						cell={{ failed: false, command: runningCommand, ...powershell }}
						output={liveOutput}
						turnId={turnId}
						callId={tool.toolCallId}
					/>
					{reason && (
						<p className="tool-reason" title={reasonDetail}>
							{reason}
						</p>
					)}
				</CollapsiblePanel>
			</Collapsible>
		)
	// In a group of rows a background command's output is one action on the row, in the pane that
	// lists the tasks: "View live output" while the job runs, "Open" once it ended. A job nobody can
	// read the output of, or a window with no such pane, has no action.
	const groupJobId =
		quiet && openBackground ? (shell?.background ? shell.jobId : undefined) : undefined
	if (groupJobId && jobNote)
		return (
			<div {...props} data-group-row="command" data-job-state={job?.status}>
				<div className="tool-trigger tool-summary" {...focusProps}>
					<span className="group-row-title">{headline}</span>
					{presentation.job?.command && (
						<code className="tool-meta">{presentation.job.command}</code>
					)}
					<span className={`group-row-note ${jobNote.tone}`}>{jobNote.text}</span>
					{trailing}
					<RowAction
						// Until the jobs have been read, a job that was just handed over is taken to be running.
						label={
							job
								? job.status === 'running'
									? 'View live output'
									: 'Open'
								: backgroundJobs?.known
									? 'Open'
									: 'View live output'
						}
						onClick={() => openBackground?.({ id: groupJobId })}
					/>
				</div>
			</div>
		)
	// A note kept for later: the row says what was kept, with Open to the notes of the project.
	if (kind === 'memory' && kept)
		return (
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
				<div className="tool-blocked-line">
					<CollapsibleTrigger className="tool-trigger" {...focusProps}>
						{rowIcon}
						{text}
						{status}
						<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
						{clock}
					</CollapsibleTrigger>
					{openMemory && state === 'completed' && tool.title !== 'delete_memory' && (
						<RowAction label="Open" onClick={openMemory} />
					)}
				</div>
				<CollapsiblePanel>
					{kept.text !== undefined && (
						<div className="step-box tool-note">
							<ScrollBox label="Note" className="step-scroll" content={kept.text}>
								<MarkdownContent text={kept.text} settled literalHtml />
								{kept.cut && <p className="step-box-note">Not all of it is shown here.</p>}
							</ScrollBox>
						</div>
					)}
					{kept.error && <p className="tool-reason">{kept.error}</p>}
				</CollapsiblePanel>
			</Collapsible>
		)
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
	// A stopped command keeps what it had printed, under its command; why it ended stays on the row.
	if (stoppedOutput) {
		const command = runningCommand ?? blockedCommand
		return (
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
				<div className="tool-blocked-line">
					<CollapsibleTrigger className="tool-trigger" {...focusProps}>
						{rowIcon}
						{text}
						{status}
						<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
						{clock}
					</CollapsibleTrigger>
					{/* Open, the command's own box has this. */}
					{command && !open && (
						<CopyButton className="tool-copy-action" label="Copy command" text={command} />
					)}
				</div>
				<CollapsiblePanel>
					<ShellCell
						structured
						cell={{ failed: false, command, ...powershell }}
						output={stoppedOutput}
						turnId={turnId}
						callId={tool.toolCallId}
					/>
					{reason && (
						<p className="tool-reason" title={reasonDetail}>
							{reason}
						</p>
					)}
				</CollapsiblePanel>
			</Collapsible>
		)
	}
	// A refused command: its whole text sits in a block the row opens, and its copy button is in the row.
	if (blockedCommand)
		return (
			<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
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
				<CollapsiblePanel>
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
					{reason && !reasonOnRow && (
						<p className="tool-reason" title={reasonDetail}>
							{reason}
						</p>
					)}
				</CollapsiblePanel>
				{reason && reasonOnRow && (
					<p className="tool-reason" title={reasonDetail}>
						{reason}
					</p>
				)}
			</Collapsible>
		)
	if (shell || !expandable)
		return (
			<div {...props}>
				{/* A row whose only extra is a tooltip is still a keyboard stop, so focus can show it. */}
				<div
					className="tool-trigger tool-summary"
					tabIndex={file || presentation.tooltip ? 0 : undefined}
					{...focusProps}
				>
					{rowIcon}
					{text}
					{trailing}
				</div>
				{thumb}
				{shell && (
					<ShellCell
						cell={{ ...shell, clipped: shell.clipped || clipped }}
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
		<Collapsible {...props} open={open} onOpenChange={onOpenChange}>
			<CollapsibleTrigger className="tool-trigger" {...focusProps}>
				{rowIcon}
				{text}
				{status}
				<ChevronRightIcon className="disclosure-chevron" aria-hidden="true" />
				{clock}
			</CollapsibleTrigger>
			{thumb}
			<CollapsiblePanel>
				{/* A stopped command's answer can bring the printed lines and no command: it keeps its box. */}
				{tool.stoppedWhileRunning &&
					kind === 'command' &&
					runningCommand &&
					detailView?.kind === 'terminal' &&
					!detailView.command && <CommandInput command={runningCommand} {...powershell} />}
				{callDetail && <ToolView view={callDetail} state={state} />}
				{body ? <ToolBodyView body={body} /> : null}
				{detailView && <ToolView view={detailView} state={state} />}
				{connector && <ConnectorStep detail={connector} state={state} />}
				{reason && !reasonOnRow && (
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
			{reason && reasonOnRow && (
				<p className="tool-reason" title={reasonDetail}>
					{reason}
				</p>
			)}
		</Collapsible>
	)
}
