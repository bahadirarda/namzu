/** Subagents and workflow runs: the rows kept of them, their receipts in the transcript, and a message to one. */

import { useCallback, useEffect, useRef, useState } from 'react'

import { resolveTurnGuards } from '../config/turn-guards.js'
import {
	DEFAULT_AGENT_WORKFLOW,
	type SubagentActivity,
} from '../integrations/subagents/activity.js'
import { isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { composeSkillsPrompt } from '../skills/store.js'
import { agentWorkflows, cockpitEntryFocus, settledWorkflows } from './AgentExplorer.js'
import { failureReason } from './agent-transcript-rows.js'
import type { AppScope } from './app-scope.js'
import type { RunningTool } from './app-state.js'
import { isRunning } from './background-agents.js'
import {
	agentCompletionRows,
	blockedAgents,
	holdsForBatch,
	settledBatchRows,
	workflowClosingRow,
} from './restored-rows.js'
import {
	TeamRowBatcher,
	colorFor,
	idleRows,
	newlyCompleted,
	sentRow,
	shutDownRow,
	taskCompletedRow,
} from './team-rows.js'
import { lastFinishedTask, mailBody, taskNumbers } from './team-view.js'
import { withWorkflowRuns } from './workflow-runs.js'

/** Messages and answers the team writes within this long of each other are folded into one row. */
const TEAM_ROW_FOLD_MS = 250

/**
 * The streaming assistant bubble, carried across events within one turn.
 *
 * `text` is everything the model has said and is what gets persisted;
 * `pending` is the part that arrived since the last redraw, which is at most
 * a twelfth of a second ago.
 * The two are separate because they answer different questions — what was
 * said, and what has been shown — and conflating them is how a reply gets
 * saved with a paragraph the operator never saw, or shown twice.
 */
/**
 * How long a batch of delegated agents stays still before its launch receipt
 * is written. Agents of one response are begun within a few milliseconds of
 * one another; this is the margin that keeps them on one receipt.
 */
const RECEIPT_SETTLE_MS = 250

/** How many of their steps these agents have finished: those begun, less those still going on. */
export function finishedSteps(agents: readonly SubagentActivity[]): number {
	let steps = 0
	for (const { toolCalls = 0, transcript } of agents) {
		steps += toolCalls
		for (const row of transcript) if (row.kind === 'tool' && row.status === 'working') steps -= 1
	}
	return steps
}

/** What App hands over, by the names it has there. */
type ReplaceSubagentsScope = Pick<
	AppScope,
	| 'setSubagentsState'
	| 'subagentsRef'
	| 'workflowRunsRef'
	| 'agentSurfaceRef'
	| 'setAgentSurface'
	| 'withSavedSubagents'
>

export function replaceSubagentsIn(
	app: ReplaceSubagentsScope,
	incoming: readonly SubagentActivity[],
) {
	const { setSubagentsState, subagentsRef, workflowRunsRef, agentSurfaceRef } = app
	const { setAgentSurface, withSavedSubagents } = app

	const next = withWorkflowRuns(withSavedSubagents(incoming), workflowRunsRef.current)
	const previous = subagentsRef.current
	subagentsRef.current = next
	setSubagentsState(next)
	const surface = agentSurfaceRef.current
	if (!surface) return
	if (next.length === 0 && workflowRunsRef.current.length === 0) {
		setAgentSurface(null)
		return
	}
	// A phase of a workflow run that nothing has started in has no agent
	// to select; the surface stays on the phase until one does.
	if (
		surface.selectedId === '' &&
		agentWorkflows(next, workflowRunsRef.current).some((workflow) =>
			workflow.phases.some((phase) => phase.id === surface.selectedPhaseId),
		)
	)
		return
	const retained = next.find((agent) => agent.viewId === surface.selectedId)
	if (retained) {
		if (retained.phaseId !== surface.selectedPhaseId) {
			setAgentSurface({ ...surface, selectedPhaseId: retained.phaseId })
		}
		return
	}
	const phases = agentWorkflows(next, workflowRunsRef.current).flatMap(
		(workflow) => workflow.phases,
	)
	const previousGroupId = previous.find(
		(agent) => agent.viewId === surface.selectedId,
	)?.workflowGroupId
	const sameWorkflow = agentWorkflows(next, workflowRunsRef.current).find(
		(workflow) => workflow.id === previousGroupId,
	)
	const fallbackPhase =
		phases.find((phase) => phase.id === surface.selectedPhaseId) ??
		sameWorkflow?.phases[0] ??
		phases[0]
	const fallbackAgent = fallbackPhase?.agents[0]
	if (!fallbackPhase || !fallbackAgent) {
		setAgentSurface(null)
		return
	}
	setAgentSurface({
		kind: 'cockpit',
		selectedPhaseId: fallbackPhase.id,
		selectedId: fallbackAgent.viewId,
		focus: surface.kind === 'cockpit' ? surface.focus : surface.returnFocus,
	})
}

/** What App hands over, by the names it has there. */
type OpenCockpitFromCurrentRowsScope = Pick<
	AppScope,
	'subagentsRef' | 'workflowRunsRef' | 'setAgentSurface'
>

/** Opens the cockpit on the rows already on screen; false when there are none. */
export function openCockpitFromCurrentRowsIn(app: OpenCockpitFromCurrentRowsScope): boolean {
	const { subagentsRef, workflowRunsRef, setAgentSurface } = app

	const agents = subagentsRef.current
	const workflows = agentWorkflows(agents, workflowRunsRef.current)
	const currentWorkflow =
		[...workflows]
			.reverse()
			.find((workflow) =>
				workflow.agents.some(
					(agent) =>
						agent.status === 'starting' || agent.status === 'queued' || agent.status === 'working',
				),
			) ?? workflows.at(-1)
	// Opened on the work that is moving: the first phase with a live agent,
	// and its first live agent, rather than on a phase that finished
	// minutes ago. With nothing live, the first phase, as before.
	const live = (agent: SubagentActivity): boolean =>
		agent.status === 'starting' || agent.status === 'queued' || agent.status === 'working'
	const firstPhase =
		currentWorkflow?.phases.find((phase) => phase.agents.some(live)) ?? currentWorkflow?.phases[0]
	const firstAgent = firstPhase?.agents.find(live) ?? firstPhase?.agents[0]
	if (!firstPhase || (!firstAgent && currentWorkflow?.runId === undefined)) return false
	setAgentSurface({
		kind: 'cockpit',
		selectedPhaseId: firstPhase.id,
		selectedId: firstAgent?.viewId ?? '',
		focus:
			workflows.length > 1
				? 'workflows'
				: currentWorkflow
					? cockpitEntryFocus(currentWorkflow)
					: 'agents',
	})
	return true
}

/** What App hands over, by the names it has there. */
type AgentReceiptsScope = Pick<
	AppScope,
	| 'session'
	| 'activeTools'
	| 'agentCallsOn'
	| 'subagents'
	| 'subagentsRef'
	| 'teamSnap'
	| 'teamSnapRef'
	| 'activeToolsRef'
	| 'flushLaunchReceiptsRef'
	| 'pushMessage'
	| 'pushRow'
>

export function useAgentReceipts(app: AgentReceiptsScope) {
	const { session, activeTools, agentCallsOn, subagents, subagentsRef, teamSnap } = app
	const { teamSnapRef, activeToolsRef, flushLaunchReceiptsRef, pushMessage, pushRow } = app

	/**
	 * Delegated work writes three kinds of row into settled history (see
	 * `agent-transcript-rows.ts`): a launch receipt per batch, then one
	 * completion row per agent. Each is exactly-once, gated by its own set,
	 * and a batch's receipt is always written before any of its completions.
	 *
	 * A receipt waits until the batch is whole — no `Agent` call of the turn is
	 * still starting without a row of its own, and the newest member arrived
	 * at least {@link RECEIPT_SETTLE_MS} ago — so two agents launched in one
	 * response read as one launch rather than two. A member that already
	 * finished forces the receipt out, so it never trails its completion.
	 */
	const reportedAgentsRef = useRef(new Set<string>())
	/** The reason each failed agent was last reported with, so a repeat of it reads as `failed again`. */
	const reportedFailuresRef = useRef(new Map<string, string>())
	const reportedBatchesRef = useRef(new Set<string>())
	/** Workflows whose single group line is already in the conversation, by group id. */
	const reportedWorkflowLinesRef = useRef(new Set<string>())
	const batchSeenAtRef = useRef(new Map<string, { readonly at: number; readonly count: number }>())
	const [receiptTick, setReceiptTick] = useState(0)
	/** The task each teammate's idle row last named, so a turn that finished nothing new does not name it again. */
	const finishedNamedRef = useRef(new Map<string, string>())
	/** Teammates whose `shut down` line is already in the conversation. */
	const shutDownNamesRef = useRef(new Set<string>())
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		reportedAgentsRef.current.clear()
		finishedNamedRef.current.clear()
		shutDownNamesRef.current.clear()
		reportedFailuresRef.current.clear()
		reportedBatchesRef.current.clear()
		reportedWorkflowLinesRef.current.clear()
		batchSeenAtRef.current.clear()
	}, [session])
	// A labelled workflow gets one group line however many batches it spans.
	const claimReceipt = useCallback((members: readonly SubagentActivity[]): boolean => {
		const first = members[0]
		if (!first || first.workflow === DEFAULT_AGENT_WORKFLOW) return true
		if (reportedWorkflowLinesRef.current.has(first.workflowGroupId)) return false
		reportedWorkflowLinesRef.current.add(first.workflowGroupId)
		return true
	}, [])
	/** True for an agent that is a member of the team: its launch line says no `follow it with` hint. */
	const isTeamMember = useCallback(
		(agent: SubagentActivity): boolean =>
			session?.team?.members().some((member) => member.viewId === agent.viewId) ?? false,
		[session],
	)
	/**
	 * Writes the receipt of every batch that is whole. `force` skips the settle
	 * window (a reply is about to print under it); a batch whose `Agent` call is
	 * still starting is never written. Returns the delay after which to look
	 * again, when a batch is still settling.
	 */
	const writeLaunchReceipts = useCallback(
		(
			agents: readonly SubagentActivity[],
			tools: readonly RunningTool[],
			force: boolean,
		): number | undefined => {
			const current = session?.subagents?.getSnapshot() ?? []
			const now = Date.now()
			const batches = new Map<string, SubagentActivity[]>()
			for (const agent of agents) {
				if (agent.replayed || agent.resumed || isWorkflowRunAgent(agent)) continue
				if (!current.some((item) => item.viewId === agent.viewId)) continue
				const key = JSON.stringify([agent.workflowId, agent.batchId])
				const members = batches.get(key) ?? []
				members.push(agent)
				batches.set(key, members)
			}
			const launching = tools.some(
				(tool) =>
					tool.toolName.toLowerCase() === 'agent' &&
					!agents.some(
						(agent) =>
							agent.toolUseId === tool.id &&
							(tool.turnId === undefined || agent.workflowId === tool.turnId),
					),
			)
			let retryIn: number | undefined
			for (const [key, members] of batches) {
				if (reportedBatchesRef.current.has(key)) continue
				// Re-stamped when the batch grows: the settle window runs from its newest member.
				const previous = batchSeenAtRef.current.get(key)
				const stamp =
					previous !== undefined && previous.count === members.length ? previous.at : now
				if (stamp === now) batchSeenAtRef.current.set(key, { at: now, count: members.length })
				// A batch the turn waits on is a live group while it runs and writes its
				// one finished receipt when every member has ended.
				if (members.some((agent) => agent.background !== true) && members.some(isRunning)) continue
				const settledMember = members.some((agent) =>
					['completed', 'failed', 'cancelled'].includes(agent.status),
				)
				const waited = now - stamp
				if (!settledMember && (launching || (!force && waited < RECEIPT_SETTLE_MS))) {
					retryIn = Math.min(retryIn ?? RECEIPT_SETTLE_MS, Math.max(50, RECEIPT_SETTLE_MS - waited))
					continue
				}
				reportedBatchesRef.current.add(key)
				if (!claimReceipt(members)) continue
				for (const row of settledBatchRows(members, agentCallsOn, isTeamMember)) pushRow(row)
			}
			return retryIn
		},
		[agentCallsOn, claimReceipt, isTeamMember, pushRow, session],
	)
	flushLaunchReceiptsRef.current = () => {
		writeLaunchReceipts(subagentsRef.current, activeToolsRef.current, true)
	}
	useEffect(() => {
		void receiptTick
		// A teammate leaving its idle hook moves the team, not the agents: look again then.
		void teamSnap
		const current = session?.subagents?.getSnapshot() ?? []
		const retryIn = writeLaunchReceipts(subagents, activeTools, false)
		const batches = new Map<string, SubagentActivity[]>()
		for (const agent of subagents) {
			if (agent.replayed || agent.resumed || isWorkflowRunAgent(agent)) continue
			if (!current.some((item) => item.viewId === agent.viewId)) continue
			const key = JSON.stringify([agent.workflowId, agent.batchId])
			const members = batches.get(key) ?? []
			members.push(agent)
			batches.set(key, members)
		}
		for (const agent of subagents) {
			if (isWorkflowRunAgent(agent)) continue
			if (
				!current.some(
					(item) =>
						item.viewId === agent.viewId &&
						item.workflowId === agent.workflowId &&
						item.status === agent.status,
				)
			)
				continue
			// A resumed agent that is running again reports again when it ends.
			if (!['completed', 'failed', 'cancelled'].includes(agent.status)) {
				if (agent.resumed) reportedAgentsRef.current.delete(agent.viewId)
				continue
			}
			if (reportedAgentsRef.current.has(agent.viewId)) continue
			// Its receipt first, even if that means writing it alone.
			const key = JSON.stringify([agent.workflowId, agent.batchId])
			const batchMembers = batches.get(key) ?? [agent]
			// A batch the turn waits on writes its one receipt when every member has
			// ended (the receipt loop above); each member still says how it ended now.
			const batchStillLive =
				batchMembers.some((member) => member.background !== true) && batchMembers.some(isRunning)
			// A waited-on agent that finished early in a batch still running waits for
			// the rest: the batch ends as one block, or each keeps its Done row.
			if (holdsForBatch(agent, batchMembers, batchStillLive, agentCallsOn)) continue
			if (
				!agent.replayed &&
				!agent.resumed &&
				!batchStillLive &&
				!reportedBatchesRef.current.has(key)
			) {
				reportedBatchesRef.current.add(key)
				if (claimReceipt(batches.get(key) ?? [agent])) {
					for (const row of settledBatchRows(
						batches.get(key) ?? [agent],
						agentCallsOn,
						isTeamMember,
					))
						pushRow(row)
				}
			}
			// A block of waited-on agents is written once, with the batch's receipt;
			// its members write nothing of their own.
			if (blockedAgents(batchMembers, agentCallsOn).includes(agent)) {
				reportedAgentsRef.current.add(agent.viewId)
				continue
			}
			// A teammate in its idle hook is not idle yet; look again when its state moves.
			const memberNow =
				agent.status === 'completed'
					? session?.team?.members().find((m) => m.viewId === agent.viewId)
					: undefined
			if (memberNow && memberNow.state !== 'idle' && memberNow.state !== 'stopped') continue
			reportedAgentsRef.current.add(agent.viewId)
			const previousFailure = reportedFailuresRef.current.get(agent.viewId)
			if (agent.status === 'failed')
				reportedFailuresRef.current.set(agent.viewId, failureReason(agent))
			// A teammate whose turn the person cut short says so through its own idle line
			// (`was interrupted`), not as a stopped agent.
			if (
				agent.status === 'cancelled' &&
				agent.interrupted === true &&
				agent.stoppedBy === undefined &&
				session?.team?.members().some((m) => m.viewId === agent.viewId)
			)
				continue
			// A teammate that finished its turn is idle, not finished: one plain row, once per turn.
			const teammate =
				agent.status === 'completed'
					? session?.team?.members().find((m) => m.viewId === agent.viewId)
					: undefined
			if (teammate) {
				// The team's own mail says it (see the mail effect below): one `Teammate @one finished`
				// line with its answer under it. A session whose team has no mail feed writes the plain line.
				if (!session?.team?.onMail)
					for (const done of idleRows(
						teammate.name,
						colorFor(session?.team?.colorOf, teammate.name),
						{ reason: 'available' },
					))
						pushRow(done)
				continue
			}
			const leftName =
				agent.status === 'completed' ? session?.team?.left?.(agent.viewId) : undefined
			if (leftName !== undefined) {
				// An approved shutdown already wrote its line from the team's mail; a forced one has not.
				// The name is spent once this member has left, so a later teammate with the same name that
				// is stopped by force writes its own line.
				if (shutDownNamesRef.current.has(leftName)) shutDownNamesRef.current.delete(leftName)
				else
					pushRow(
						shutDownRow([{ name: leftName, color: colorFor(session?.team?.colorOf, leftName) }]),
					)
				continue
			}
			for (const done of agentCompletionRows(agent, previousFailure, agentCallsOn)) pushRow(done)
		}
		if (retryIn === undefined) return
		const timer = setTimeout(() => setReceiptTick((tick) => tick + 1), retryIn)
		return () => clearTimeout(timer)
	}, [
		subagents,
		activeTools,
		pushRow,
		session,
		receiptTick,
		writeLaunchReceipts,
		claimReceipt,
		agentCallsOn,
		isTeamMember,
		teamSnap,
	])

	/**
	 * A workflow leaves one closing line in the conversation, written once, when
	 * it is really over: the parent turn that ran it has ended and every member
	 * has settled. A phase that starts long after the previous one settled is
	 * the same workflow, so nothing is written between phases. A workflow is a
	 * label within one parent turn (its group id carries the turn), so a later
	 * turn's agents under the same label are a new run with their own line.
	 * Saved children never count; they ended in another process.
	 */
	const reportedWorkflowsRef = useRef(new Set<string>())
	/** Parent turns that have ended, by the id their agents carry as `workflowId`. */
	const endedWorkflowTurnsRef = useRef(new Set<string>())
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		reportedWorkflowsRef.current.clear()
		endedWorkflowTurnsRef.current.clear()
	}, [session])
	const flushWorkflowNotices = useCallback((): void => {
		for (const workflow of settledWorkflows(subagentsRef.current)) {
			if (reportedWorkflowsRef.current.has(workflow.id)) continue
			if (!workflow.agents.some((agent) => endedWorkflowTurnsRef.current.has(agent.workflowId))) {
				continue
			}
			reportedWorkflowsRef.current.add(workflow.id)
			pushRow(workflowClosingRow(workflow))
		}
	}, [pushRow, subagentsRef])
	// A member that settles after its turn ended (it was not waited for) closes the workflow then.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `subagents` is what moves; the flush reads the ref it mirrors.
	useEffect(() => {
		flushWorkflowNotices()
	}, [subagents, flushWorkflowNotices])

	/**
	 * An accepted `send_message` correction already lands its own queue row inside
	 * the child's transcript (`SubagentActivityMonitor.recordMessage`); this
	 * mirrors it into the main conversation so the operator sees what was
	 * sent without drilling in. Deliberately a separate ref from
	 * `reportedAgentsRef` above: that gate is exactly-once per terminal
	 * agent, this one is one notice per accepted message, and folding the
	 * two together would let one gate's reset silently double-report the
	 * other's rows.
	 */
	const reportedCorrectionsRef = useRef(new Set<string>())
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		reportedCorrectionsRef.current.clear()
	}, [session])
	useEffect(() => {
		const current = session?.subagents?.getSnapshot() ?? []
		for (const agent of subagents) {
			const live = current.find(
				(item) => item.viewId === agent.viewId && item.workflowId === agent.workflowId,
			)
			if (!live) continue
			for (const row of agent.transcript) {
				if (row.kind !== 'system' || row.direction !== 'to-child') continue
				if (!live.transcript.some((item) => item.id === row.id)) continue
				if (reportedCorrectionsRef.current.has(row.id)) continue
				reportedCorrectionsRef.current.add(row.id)
				// A teammate's mail is named for what it is (sent, a task, a request to stop); only a
				// correction to a sub-agent is a correction.
				const member = session?.team?.members().find((m) => m.viewId === agent.viewId)
				if (member) {
					const sent = sentRow(
						row.mail,
						member.name,
						colorFor(session?.team?.colorOf, member.name),
						row.mail?.body ?? mailBody(row.text),
					)
					if (sent) pushRow(sent)
					continue
				}
				pushMessage('tool', `${agent.description} · correction sent`, false, '→', [row.text])
			}
		}
	}, [subagents, pushMessage, pushRow, session])

	/**
	 * What the team writes to the lead, as rows: a teammate's messages folded into one dim line, an
	 * idle teammate with its answer, a shutdown, a plan waiting for the person and its answer. The
	 * rows of one short moment are folded together, so three messages in a burst are one line.
	 */
	useEffect(() => {
		const source = session?.team
		if (!source?.onMail) return
		const batcher = new TeamRowBatcher((name) => source.colorOf?.(name))
		let timer: ReturnType<typeof setTimeout> | undefined
		const flush = (): void => {
			timer = undefined
			for (const row of batcher.flush()) pushRow(row)
		}
		const off = source.onMail((event) => {
			if (event.kind === 'shutdown_response') {
				try {
					if ((JSON.parse(event.text) as { approve?: unknown }).approve === true)
						shutDownNamesRef.current.add(event.from)
				} catch {
					// Not a shutdown answer we can read: it leaves its row as a refusal.
				}
			}
			const taken = batcher.add(event, (name) => {
				const last = lastFinishedTask(name, teamSnapRef.current.tasks)
				if (!last || finishedNamedRef.current.get(name) === last.id) return undefined
				finishedNamedRef.current.set(name, last.id)
				return taskNumbers(teamSnapRef.current.tasks).get(last.id)
			})
			if (taken && timer === undefined) timer = setTimeout(flush, TEAM_ROW_FOLD_MS)
		})
		return () => {
			off()
			// Mail already taken from the runner is never sent again: write what is folded, do not drop it.
			if (timer !== undefined) {
				clearTimeout(timer)
				for (const row of batcher.flush()) pushRow(row)
			}
		}
	}, [session, pushRow, teamSnapRef])

	/** A task a teammate completed: one dim line, from the change of the shared list. */
	const seenTaskStatesRef = useRef<ReadonlyMap<string, string> | undefined>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		seenTaskStatesRef.current = undefined
	}, [session])
	// biome-ignore lint/correctness/useExhaustiveDependencies: only the task list moves this; `session` is read for the colours.
	useEffect(() => {
		const tasks = teamSnap.tasks
		// The first list is the baseline: tasks that were done before it are not news.
		if (seenTaskStatesRef.current === undefined && tasks.length === 0) return
		const done = newlyCompleted(seenTaskStatesRef.current, tasks)
		seenTaskStatesRef.current = new Map(tasks.map((task) => [task.id, task.status]))
		if (done.length === 0) return
		const numbers = taskNumbers(tasks)
		for (const task of done)
			pushRow(
				taskCompletedRow(
					task.owner,
					colorFor(session?.team?.colorOf, task.owner ?? ''),
					numbers.get(task.id) ?? 0,
					task.subject,
				),
			)
	}, [teamSnap.tasks, pushRow])

	return { reportedAgentsRef, endedWorkflowTurnsRef, flushWorkflowNotices }
}

/** What App hands over, by the names it has there. */
type SubmitChildMessageScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'setState'
	| 'session'
	| 'permissionModeRef'
	| 'reasoningEffortRef'
	| 'turnLimitsOverrideRef'
	| 'hypermodeRef'
	| 'fastModeRef'
	| 'activeSkills'
	| 'wakeLedgerRef'
	| 'compactingRef'
	| 'subagentsRef'
	| 'childMessageLifetimeRef'
	| 'abortRef'
	| 'pendingModelSwitchRef'
	| 'activeTurnInboxRef'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'permissionResolveRef'
	| 'scopeRef'
	| 'conversationGenRef'
	| 'conversationMutationRef'
	| 'modeReader'
	| 'handleAutoModeLimit'
	| 'onPermission'
>

export async function submitChildMessageIn(
	app: SubmitChildMessageScope,
	viewId: string,
	text: string,
) {
	const { ctxRef, setState, session, permissionModeRef, reasoningEffortRef } = app
	const { turnLimitsOverrideRef, hypermodeRef, fastModeRef, activeSkills, wakeLedgerRef } = app
	const { compactingRef, subagentsRef, childMessageLifetimeRef, abortRef } = app
	const { pendingModelSwitchRef, activeTurnInboxRef, appLifetime, previousSessionRef } = app
	const { permissionResolveRef, scopeRef, conversationGenRef, conversationMutationRef } = app
	const { modeReader, handleAutoModeLimit, onPermission } = app

	const ownerSession = session
	const child = subagentsRef.current.find((candidate) => candidate.viewId === viewId)
	if (!ownerSession?.messageSubagent || !child || child.replayed) {
		throw new Error('This agent is a saved record and cannot receive messages.')
	}
	if (compactingRef.current || conversationMutationRef.current || pendingModelSwitchRef.current) {
		throw new Error('Finish the current conversation change before messaging a child.')
	}
	const generation = conversationGenRef.current
	const parentSessionId = scopeRef.current?.sessionId
	const signal = AbortSignal.any([appLifetime.signal, childMessageLifetimeRef.current.signal])
	const owns = () =>
		!signal.aborted &&
		previousSessionRef.current === ownerSession &&
		conversationGenRef.current === generation &&
		scopeRef.current?.sessionId === parentSessionId
	const receipt = await ownerSession.messageSubagent(viewId, text, {
		signal,
		permissionMode: permissionModeRef.current,
		currentPermissionMode: modeReader(),
		onAutoModeLimit: handleAutoModeLimit,
		limits: resolveTurnGuards(ctxRef.current.limits, turnLimitsOverrideRef.current),
		...(reasoningEffortRef.current !== undefined ? { effort: reasoningEffortRef.current } : {}),
		...(fastModeRef.current ? { speed: fastModeRef.current } : {}),
		...(hypermodeRef.current ? { hypermode: true } : {}),
		...(ctxRef.current.refusalFallback ? { refusalFallback: ctxRef.current.refusalFallback } : {}),
		extraSystem: composeSkillsPrompt(activeSkills) || undefined,
		onPermission: async (request) => {
			if (!owns())
				return {
					kind: 'reject',
					feedback: 'The owning conversation changed.',
				}
			const decision = await onPermission(request)
			// A directly continued child can ask while its parent is idle. There
			// is then no parent send finalizer to restore the ordinary input state.
			if (owns() && !abortRef.current && !permissionResolveRef.current) setState('idle')
			return decision
		},
	})
	if (!owns()) return receipt
	const label = `You ${receipt.kind === 'queued' ? 'queued a message' : 'started a follow-up'} for ${child.agentId}.${receipt.auditWarning ? ` ${receipt.auditWarning}` : ''}`
	wakeLedgerRef.current.noteDirectChild({
		context: receipt.parentNotice,
		label,
		kind: 'advisory',
	})
	// The model is told (above); the person sees their words in the agent's
	// own transcript and `N queued` on its rail row, so main says nothing.
	activeTurnInboxRef.current?.notify()
	return receipt
}
