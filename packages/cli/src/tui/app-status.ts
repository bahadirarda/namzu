/** What the live part of the screen shows: the status line, the footer, the running calls, the plan, and how many rows each takes. */

import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type SessionId, resolveTriggerThreshold } from '@namzu/sdk'
import { measureElement } from 'ink'
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'

import { folderEntryTitle, readFolderEntries } from '../config/folder-entries.js'
import { refreshTrustedProjectContext } from '../config/trusted-project-context.js'
import { decisionStatusLine } from '../integrations/decision/connection.js'
import { TURNED_OFF_WORDS, readMcpSwitches } from '../integrations/mcp/switch.js'
import { peerMailLabel } from '../integrations/peers/runtime.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { humanPromptLabel } from '../rounds/types.js'
import { pendingInputPanelRows } from './PendingInputPanel.js'
import { type ShellRunningView, shellRunningRows } from './ShellRunning.js'
import { type TaskListItem, taskListRows } from './TaskList.js'
import type { AgentSession } from './agent.js'
import type { AppScope } from './app-scope.js'
import { SCREEN_MARGIN } from './app-screen.js'
import { currentToolServers } from './app-words.js'
import { CALL_BLOCK_EXTRA_ROWS, callBlockExtraRows, liveGroups } from './background-agents.js'
import { codeFlowHooks, grammarVersion, subscribeGrammars } from './code-highlight.js'
import { formatTokens } from './context-grid.js'
import { useExtensionIndicators } from './extension-indicators.js'
import { FOOTER_ITEM_IDS, type FooterFacts, footerLine, footerReads } from './footer-items.js'
import {
	LIVE_WINDOW_SAFETY_ROWS,
	checklistInView,
	liveWindow,
	settledBeforeStreaming,
} from './live-window.js'
import { nextTask } from './next-task.js'
import { homePath } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import { type SlashContext, kernelCommandDescriptors, mergeHostCommands } from './slashCommands.js'
import { useStatusLine } from './status-line/useStatusLine.js'
import { type FlowContext, flowRows } from './stream-flow.js'
import { teamChecklistItems } from './team-view.js'
import { createTerminalLimits, statusLineRateLimits } from './usage-limits.js'
import { usePrStatus } from './use-pr-status.js'
import { useFooterReadings } from './useFooterReadings.js'
import { reviewingLabel, workingLabel } from './working-label.js'

/**
 * Rows the live region occupies apart from the transcript window: the activity
 * line, the composer frame and its padding, the status bar.
 *
 * Counted generously because under-counting lets the redrawable transcript
 * window grow until the renderer gives up on incremental repaint. Over-counting
 * merely settles one more row into native terminal scrollback.
 */
const LIVE_FURNITURE_ROWS = 10

/**
 * Free rows the terminal must have, beyond the live furniture, before a
 * waited-on agent's last calls are drawn under it: the window's safety rows,
 * the calls' own extra rows and two rows of conversation. Below it the group
 * keeps its one-line form, so the block never pushes the composer around.
 * A 24-row terminal with nothing else live has three rows to spare; a plan of
 * four rows or a running call on top of that does not.
 */
const CALL_BLOCK_MIN_FREE_ROWS = LIVE_WINDOW_SAFETY_ROWS + CALL_BLOCK_EXTRA_ROWS + 2

/** What App hands over, by the names it has there. */
type StatusAreaScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'decisionSetup'
	| 'trustedCwdRef'
	| 'ctx'
	| 'setCtx'
	| 'ctxRef'
	| 'stdout'
	| 'terminal'
	| 'hyperlinks'
	| 'lastAssistantMessage'
	| 'messages'
	| 'rawOutput'
	| 'readingScreen'
	| 'scrollOpen'
	| 'setScrollOpen'
	| 'palDefinitionRef'
	| 'state'
	| 'stateRef'
	| 'phase'
	| 'session'
	| 'permission'
	| 'permissionMode'
	| 'permissionModeRef'
	| 'permissionModeSourceRef'
	| 'reasoningEffort'
	| 'reasoningEffortRef'
	| 'speedView'
	| 'userCommands'
	| 'compactionTally'
	| 'backgroundJobs'
	| 'isThisConversation'
	| 'shellFromRef'
	| 'shellRunning'
	| 'shellLive'
	| 'usage'
	| 'reviewing'
	| 'activeTools'
	| 'tasks'
	| 'agentCallsOn'
	| 'checklistExpanded'
	| 'checklistPinned'
	| 'checklistOpenRef'
	| 'settledRef'
	| 'settleAllRef'
	| 'queued'
	| 'queuePause'
	| 'pendingSteers'
	| 'copyPicker'
	| 'choicePicker'
	| 'textPrompt'
	| 'statusLineSetupRef'
	| 'connectedDecision'
	| 'composerBoxRef'
	| 'composerBoxRows'
	| 'setComposerBoxRows'
	| 'vimIndicator'
	| 'messagesNowRef'
	| 'cardsHeld'
	| 'subagents'
	| 'agentSurface'
	| 'shellCountRef'
	| 'teamSnap'
	| 'jobSurface'
	| 'abortRef'
	| 'scopeRef'
	| 'conversationNames'
	| 'scheduleRef'
	| 'saveSkillPrompt'
	| 'planPrompt'
	| 'scheduleReviewPrompt'
	| 'questionDialog'
	| 'readSavedSpend'
	| 'pushMessage'
	| 'effortUnknown'
	| 'pushSystem'
	| 'toolServerView'
	| 'flowRef'
	| 'flowFreeze'
>

export function useStatusArea(app: StatusAreaScope) {
	const { initialCtx, decisionSetup, trustedCwdRef, ctx, setCtx, ctxRef, stdout, terminal } = app
	const { hyperlinks, lastAssistantMessage, messages, rawOutput, readingScreen, scrollOpen } = app
	const { setScrollOpen, palDefinitionRef, state, stateRef, phase, session, permission } = app
	const { permissionMode, permissionModeRef, permissionModeSourceRef, reasoningEffort } = app
	const { reasoningEffortRef, speedView, userCommands, compactionTally, backgroundJobs } = app
	const { isThisConversation, shellFromRef, shellRunning, shellLive, usage, reviewing } = app
	const { activeTools, tasks, agentCallsOn, checklistExpanded, checklistPinned } = app
	const { checklistOpenRef, settledRef, settleAllRef, queued, queuePause, pendingSteers } = app
	const { copyPicker, choicePicker, textPrompt, statusLineSetupRef, connectedDecision } = app
	const { composerBoxRef, composerBoxRows, setComposerBoxRows, vimIndicator } = app
	const { messagesNowRef, cardsHeld, subagents, agentSurface, shellCountRef, teamSnap } = app
	const { jobSurface, abortRef, scopeRef, conversationNames, scheduleRef, saveSkillPrompt } = app
	const { planPrompt, scheduleReviewPrompt, questionDialog, readSavedSpend, pushMessage } = app
	const { effortUnknown, pushSystem, toolServerView, flowRef, flowFreeze } = app

	messagesNowRef.current = messages
	const finalized = messages.filter((m) => !m.pending)
	const runningShellCount = backgroundJobs.filter(
		(job) => job.status === 'running' && job.kind !== 'monitor',
	).length
	const runningMonitorCount = backgroundJobs.filter(
		(job) => job.status === 'running' && job.kind === 'monitor',
	).length
	// One stop in the rail serves both: they open the same screen.
	shellCountRef.current = runningShellCount + runningMonitorCount
	// The footer's pull request item: looked up in the background, paused while
	// a turn runs, and only on a real terminal.
	const prStatus = usePrStatus({
		cwd: ctx.cwd,
		enabled: stdout.isTTY === true && phase !== 'trust' && phase !== 'review',
		turnActive: state === 'thinking' || state === 'tool' || state === 'awaiting-permission',
	})
	// The operator's status line command. Runs only
	// on a real terminal and only past the trust screen, which is where a
	// project-defined command first becomes reachable.
	const statusLineStartedAt = useRef(Date.now())
	const extensionMarks = useExtensionIndicators()
	useEffect(() => {
		const node = composerBoxRef.current
		if (!node) return
		const { height } = measureElement(node)
		if (height > 0 && height !== composerBoxRows) setComposerBoxRows(height)
	})
	// What the providers say about the account's limits, for `/usage`, `/status` and the status line.
	const limitsAccountRef = useRef<AgentSession['account']>(undefined)
	limitsAccountRef.current = session?.account
	const limitsProviderRef = useRef<string | undefined>(undefined)
	limitsProviderRef.current = session?.providerId
	const [limitsReadings, setLimitsReadings] = useState(0)
	const terminalLimits = useMemo(
		() =>
			createTerminalLimits({
				account: () => limitsAccountRef.current,
				onRead: () => setLimitsReadings((count) => count + 1),
			}),
		[],
	)
	// The person's status line command gets everything; the ticked items only what they show.
	const readStatusInput = async (wants = { spend: true, limits: true }) => {
		const sessionId = scopeRef.current?.sessionId
		const reading = sessionId && wants.spend ? await readSavedSpend(sessionId) : null
		const provider = wants.limits ? session?.providerId : undefined
		const rateLimits = provider
			? statusLineRateLimits(await terminalLimits.forStatusLine(provider, Boolean(usage)))
			: undefined
		const spend = sessionId === scopeRef.current?.sessionId ? reading : null
		return {
			sessionId,
			cwd: ctx.cwd,
			projectDir: trustedCwdRef.current,
			addedDirs: ctx.additionalDirectories ?? [],
			model: session?.modelSummary ?? null,
			version: ctx.version,
			permissionMode,
			...(reasoningEffort ? { effort: reasoningEffort } : {}),
			...(palDefinitionRef.current ? { agentName: palDefinitionRef.current.name } : {}),
			pr: prStatus,
			...(rateLimits ? { rateLimits } : {}),
			...(spend
				? {
						...(spend.unpricedTokens === 0 && spend.includedTokens !== spend.tokens
							? { totalCostUsd: spend.totalCost }
							: {}),
						includedTokens: spend.includedTokens,
						unpricedTokens: spend.unpricedTokens,
						sessionTokens: spend.tokens,
					}
				: {}),
			...(vimIndicator ? { vimMode: vimIndicator.mode } : {}),
			...(sessionId ? { transcriptPath: session?.transcriptPath?.(sessionId as SessionId) } : {}),
			sessionStartedAt: statusLineStartedAt.current,
			...(usage?.context
				? {
						context: {
							tokens: usage.context.tokens,
							windowTokens: usage.context.windowTokens,
						},
					}
				: {}),
		}
	}
	const statusTriggers = [
		scopeRef.current?.sessionId,
		usage?.totalTokens,
		usage?.context?.tokens,
		permissionMode,
		session?.modelSummary,
		reasoningEffort,
		prStatus.kind === 'pr' ? `${prStatus.number}:${prStatus.review}` : prStatus.kind,
		limitsReadings,
		session?.account?.id,
		finalized.length,
		vimIndicator?.mode,
	]
	const statusLineText = useStatusLine({
		config: ctx.statusLine,
		enabled: stdout.isTTY === true && phase !== 'trust' && phase !== 'review',
		cwd: ctx.cwd,
		columns: terminal.columns,
		read: () => readStatusInput(),
		triggers: statusTriggers,
	})
	useEffect(() => {
		if (!statusLineSetupRef.current || state !== 'idle') return
		// The one reply that was asked to set it up has ended.
		statusLineSetupRef.current = false
		try {
			const fresh = refreshTrustedProjectContext(initialCtx, trustedCwdRef.current)
			if (isDeepStrictEqual(fresh.statusLine, ctxRef.current.statusLine)) return
			const next = { ...ctxRef.current, statusLine: fresh.statusLine }
			ctxRef.current = next
			setCtx(next)
		} catch (error) {
			pushSystem(
				'error',
				explainFailure(error, 'The status line setting could not be read; restart to apply it.'),
			)
		}
	}, [state, initialCtx, pushSystem, ctxRef, statusLineSetupRef, trustedCwdRef, setCtx])
	const statusItems = ctx.tui?.statusLineItems
	const titleItems = ctx.tui?.terminalTitleItems
	// What the items on show take a read for; the open list previews every one.
	const reads = footerReads(
		choicePicker?.kind === 'footer-setup'
			? FOOTER_ITEM_IDS
			: [...(ctx.statusLine ? [] : (statusItems ?? [])), ...(titleItems ?? [])],
	)
	const footerReadings = useFooterReadings({
		enabled:
			phase !== 'trust' && phase !== 'review' && (reads.branch || reads.spend || reads.limits),
		branch: reads.branch,
		cwd: ctx.cwd,
		read: () => readStatusInput(reads),
		triggers: [...statusTriggers, reads.branch, reads.spend, reads.limits],
	})
	const footerContext = usage?.context
	const footerFacts: FooterFacts = {
		model: session?.modelSummary ?? null,
		reasoning: reasoningEffort,
		folder: homePath(ctx.cwd),
		branch: footerReadings?.branch,
		pullRequest: prStatus.kind === 'pr' ? prStatus.number : undefined,
		contextLeft:
			footerContext && footerContext.windowTokens > 0
				? Math.max(0, 100 - (footerContext.tokens / footerContext.windowTokens) * 100)
				: undefined,
		fiveHourUsed: footerReadings?.input.rateLimits?.five_hour?.used_percentage,
		weeklyUsed: footerReadings?.input.rateLimits?.seven_day?.used_percentage,
		tokens: footerReadings?.input.sessionTokens
			? formatTokens(footerReadings.input.sessionTokens)
			: undefined,
		costUsd: footerReadings?.input.totalCostUsd,
		name: conversationNames.named ?? conversationNames.generated,
		activity:
			state === 'awaiting-permission'
				? 'Waiting for you'
				: state === 'thinking'
					? 'Thinking'
					: state === 'tool' || shellRunning
						? 'Working'
						: 'Ready',
	}
	// A tab is narrow: its title names the folder, not the way to it.
	const titleFacts: FooterFacts = { ...footerFacts, folder: basename(ctx.cwd) }
	// A `statusLine` command draws the line; the ticked items draw it only without one.
	const footerRows = ctx.statusLine
		? statusLineText
		: statusItems?.length && phase !== 'trust' && phase !== 'review'
			? footerLine(statusItems, footerFacts, Math.max(1, (terminal.columns ?? 80) - 2))
			: undefined
	const pendingInputItems = pendingSteers.map((input) => ({
		text: input.prompt.recallText ?? input.prompt.text,
		attachmentCount: (input.prompt.attachments?.length ?? 0) + input.attachedFiles,
	}))
	const queuedInputItems = queued.map((prompt) => ({
		text:
			prompt.kind === 'goal'
				? 'Automatic goal continuation'
				: prompt.kind === 'notice'
					? prompt.continuesCutReply
						? 'Continuing the last reply'
						: 'Something finished in the background'
					: prompt.kind === 'peer'
						? peerMailLabel(prompt.mail)
						: humanPromptLabel(prompt),
		attachmentCount: prompt.kind === 'human' ? prompt.attachments?.length : undefined,
		...(prompt.kind === 'human' && prompt.command ? { command: true } : {}),
	}))
	const pendingInputVisible =
		phase === 'ready' &&
		agentSurface === null &&
		!readingScreen &&
		!scrollOpen &&
		jobSurface === null &&
		permission === null &&
		saveSkillPrompt === null &&
		planPrompt === null &&
		questionDialog === null &&
		scheduleReviewPrompt === null &&
		textPrompt === null &&
		choicePicker === null &&
		copyPicker === null
	const pendingInputFurniture = pendingInputVisible
		? pendingInputPanelRows({
				pendingSteers: pendingInputItems,
				queued: queuedInputItems,
				rows: terminal.rows,
				working: abortRef.current !== null,
				held: queuePause,
			})
		: 0
	// The line that says a card is waiting, and the space above it.
	const heldCardFurniture = cardsHeld ? 2 : 0
	// Where the streaming reply stands among the finalized rows: a row written
	// while it streams is drawn below it, as it will be once it has finished.
	const streamingAt = messages.findIndex((m) => m.pending)
	const pendingAt =
		streamingAt < 0
			? finalized.length
			: messages.slice(0, streamingAt).filter((m) => !m.pending).length
	// Activity and the plan share the terminal with the draft. Collapse the two
	// lists together only when their full previews would crowd the input area.
	const fullToolFurniture = activeTools.length === 0 ? 0 : Math.min(activeTools.length, 3) * 2 + 2
	// The current-step row stands in for a checklist that is out of view. While
	// the newest checklist block, everything printed after it and the live
	// furniture fit the screen, the block is on screen, and the row would only
	// say one of its lines again. Once later rows push the block's head off a
	// short screen, the row is what keeps the current step visible.
	const checklistShown = checklistInView({
		messages,
		rows: terminal.rows,
		columns: terminal.columns,
		furnitureRows:
			LIVE_FURNITURE_ROWS + fullToolFurniture + pendingInputFurniture + heldCardFurniture,
		raw: rawOutput,
	})
	// While a turn runs the plan is part of the live region, under the working
	// line, and the transcript holds no copy of it: it is printed once, when the
	// turn ends. Between turns the older rules apply.
	// With a team the list is the team's: every task with its owner and what it waits on, from the
	// shared store, not the slices this conversation's own turns happened to touch.
	const shownTasks: readonly TaskListItem[] =
		teamSnap.tasks.length > 0 ? teamChecklistItems(teamSnap.tasks, session?.team?.colorOf) : tasks
	const planLive = (state === 'thinking' || state === 'tool') && shownTasks.length > 0
	const checklistOpen =
		checklistExpanded && shownTasks.length > 0 && (planLive || checklistPinned || !checklistShown)
	checklistOpenRef.current = checklistOpen
	const liveTasks = planLive || checklistOpen || !checklistShown ? shownTasks : []
	const fullTaskFurniture = taskListRows(liveTasks, checklistOpen, terminal.rows)
	// The plan's next task, drawn under the working row; never from a sub-agent's plan.
	const nextPlanned = nextTask(shownTasks)
	const compactWork =
		LIVE_FURNITURE_ROWS + fullTaskFurniture + fullToolFurniture + pendingInputFurniture >=
		terminal.rows
	// The list is drawn by the working region itself, except on a short terminal
	// (which keeps the one current-step row below it).
	const planInRegion = planLive && !compactWork
	// The working row names the step in progress, in the model's own words,
	// only where the list is not on screen to say it.
	const workingStepLabel = planInRegion ? undefined : workingLabel(tasks, terminal.columns ?? 80)
	const reviewLabel = reviewingLabel([...reviewing.values()], terminal.columns ?? 80)
	const taskFurniture = fullTaskFurniture
	const toolFurniture = compactWork && fullToolFurniture > 0 ? 2 : fullToolFurniture
	// A waited-on agent's last calls are drawn under it only where the live region
	// has the rows: the block is taller than its one-line form, so it needs the
	// calls' rows on top of the furniture and the window's safety rows.
	const callsRoom =
		(terminal.rows ?? 0) -
			(LIVE_FURNITURE_ROWS + taskFurniture + toolFurniture + pendingInputFurniture) >=
		CALL_BLOCK_MIN_FREE_ROWS
	const backgroundGroups = liveGroups(subagents, isWorkflowRunAgent, callsRoom && agentCallsOn)
	const callBlockFurniture = callBlockExtraRows(backgroundGroups)
	// A command started in another conversation shows that it runs, not what it prints.
	const shellShown: ShellRunningView | null =
		shellLive && shellFromRef.current && !isThisConversation(shellFromRef.current)
			? { command: shellLive.command, lines: [], earlier: 0, elsewhere: true }
			: shellLive
	// The reply being written keeps its unfinished part short enough that it, the plan under the
	// working line, the running calls and a queued message still fit the window.
	const flowContext: FlowContext = {
		freeze: flowFreeze,
		width: Math.max(10, terminal.columns - SCREEN_MARGIN - 2),
		rows: flowRows(
			terminal.rows,
			taskFurniture +
				toolFurniture +
				pendingInputFurniture +
				callBlockFurniture +
				shellRunningRows(shellShown),
		),
		hyperlinks,
		code: codeFlowHooks,
	}
	const flowWidth = flowContext.width
	const flowHeight = flowContext.rows
	useLayoutEffect(() => {
		flowRef.current = {
			freeze: flowFreeze,
			width: flowWidth,
			rows: flowHeight,
			hyperlinks,
			code: codeFlowHooks,
		}
	}, [flowFreeze, flowWidth, flowHeight, hyperlinks, flowRef])
	// The full-screen window bakes colours into its rows: lay them out again when a code
	// grammar has been read (the normal screen's rows subscribe for themselves).
	useSyncExternalStore(subscribeGrammars, grammarVersion)
	// How much of the transcript is still redrawable. The rest belongs to native
	// terminal scrollback; the live tail stays deliberately small so an activity
	// tick never repaints the whole conversation.
	//
	// The scroll view hides itself under a permission request or a review screen, but
	// it also swallows the main input handler's keys while it is open, so it has to
	// close: otherwise the request on screen could not be answered.
	useEffect(() => {
		if (
			permission !== null ||
			saveSkillPrompt !== null ||
			planPrompt !== null ||
			questionDialog !== null ||
			scheduleReviewPrompt !== null
		)
			setScrollOpen(false)
	}, [permission, saveSkillPrompt, planPrompt, questionDialog, scheduleReviewPrompt, setScrollOpen])
	// A ref, and mutated during render, because the split has to be MONOTONIC:
	// a row that has been printed to scrollback can never come back, and `max`
	// is idempotent, so a repeated render reaches the same answer.
	const window = liveWindow({
		messages: finalized,
		rows: terminal.rows,
		columns: terminal.columns,
		furnitureRows:
			LIVE_FURNITURE_ROWS +
			taskFurniture +
			toolFurniture +
			pendingInputFurniture +
			callBlockFurniture +
			shellRunningRows(shellShown) +
			heldCardFurniture,
		settled: settledRef.current,
		raw: rawOutput,
	})
	// A child view is a redrawable overlay above the parent's native scrollback.
	// Freeze the parent's Static floor while it is open; otherwise a parent turn
	// settling in the background prints through the child screen. Returning
	// advances the floor once and emits those finalized rows exactly once.
	const nextSettled = settledBeforeStreaming(
		messages,
		settleAllRef.current ? finalized.length : window.settled,
		settledRef.current,
		flowContext.freeze,
	)
	if (
		agentSurface === null &&
		!readingScreen &&
		!scrollOpen &&
		jobSurface === null &&
		scheduleReviewPrompt === null
	)
		settledRef.current = nextSettled
	const renderedSettled =
		agentSurface === null &&
		!readingScreen &&
		!scrollOpen &&
		jobSurface === null &&
		scheduleReviewPrompt === null
			? nextSettled
			: settledRef.current

	// One merged vocabulary for the session: this host's own commands plus
	// whatever the kernel's registry reports. Built here so `/help`, the
	// autocomplete and the dispatcher all answer from the same list — three
	// places that used to read one hardcoded array and would otherwise
	// disagree the moment a capability added a command.
	const hostCommands = mergeHostCommands(kernelCommandDescriptors())

	/**
	 * A tool server switched off, removed or changed is no longer used as it was from the next
	 * message, also by the conversation that was open then; one turned on or set up joins it.
	 * Between replies only.
	 */
	const takeToolServerSwitches = useCallback(
		(owner: AgentSession | null, quiet = false): readonly string[] => {
			const now = ctxRef.current
			if (!owner?.applyToolServerSwitches) return []
			const current = currentToolServers(now)
			// Settings that cannot be read just now leave the conversation as it is.
			if (!current) return []
			const { closed, started } = owner.applyToolServerSwitches({ servers: current.servers })
			// `/mcp` says its own outcome.
			if (quiet) return started
			if (closed.length > 0) {
				// A damaged list closes them too, and then nobody turned them off.
				const { problem } = readMcpSwitches(resolveNamzuHome())
				const off = new Set([...current.off, ...(owner.pluginServersOff?.() ?? [])])
				const switched = closed.filter((name) => off.has(name))
				const gone = closed.filter((name) => !off.has(name))
				if (switched.length > 0)
					pushMessage(
						'system',
						`This conversation no longer uses ${switched.join(', ')}: ${problem ?? TURNED_OFF_WORDS}`,
					)
				if (gone.length > 0)
					pushMessage(
						'system',
						`This conversation no longer uses ${gone.join(', ')}: no longer set up.`,
					)
			}
			if (started.length > 0) pushMessage('system', `Now connecting: ${started.join(', ')}.`)
			return started
		},
		[pushMessage, ctxRef],
	)

	const slashCtx: SlashContext = {
		cwd: ctx.cwd,
		speedTiers: () => speedView.tiers,
		speedTierRefusal: (tier) => (session?.hasProvider ? speedView.reasons[tier] : undefined),
		jobs: () => session?.jobs?.() ?? [],
		coordinatorOn: () => ctxRef.current.readCoordinator?.() === true,
		timers: () => scheduleRef.current?.timers.list() ?? [],
		hooks: () => session?.hooks,
		hooksView: () => ({
			...(initialCtx.configOptions
				? {
						heldBack: readFolderEntries({ ...initialCtx.configOptions, cwd: ctxRef.current.cwd })
							.filter((entry) => entry.state !== 'approved')
							.map(
								(entry) =>
									`${folderEntryTitle(entry)} · ${entry.runs.slice(0, 120)} · ${entry.state === 'off' ? 'turned off' : 'waiting for your approval'}`,
							),
					}
				: {}),
			...(session?.pluginHooks ? { pluginHooks: session.pluginHooks() } : {}),
			...(session?.pluginHookEntries ? { pluginEntries: session.pluginHookEntries() } : {}),
			...(session?.pluginHookProblems ? { pluginProblems: session.pluginHookProblems() } : {}),
			...(session?.skillHooks
				? {
						skillHooks: {
							attached: session.skillHooks.attached(),
							carriers: session.skillHooks.carriers(),
						},
					}
				: {}),
			...(session?.agentHooks
				? {
						agentHooks: {
							attached: session.agentHooks.attached(),
							carriers: session.agentHooks.carriers(),
							refused: session.agentHooks.refused(),
						},
					}
				: {}),
			...(session?.hookActivity ? { activity: session.hookActivity() } : {}),
			...(initialCtx.hooksSwitch ? { switch: initialCtx.hooksSwitch } : {}),
		}),
		directories: () => session?.directories?.list() ?? [],
		recentDenials: () => session?.autoMode?.recentBlocks?.() ?? [],
		...(session?.rememberedAllows ? { rememberedAllows: session.rememberedAllows } : {}),
		...(session?.forgetRememberedAllow
			? { forgetRememberedAllow: session.forgetRememberedAllow }
			: {}),
		...(session?.reloadPermissionRules
			? { reloadPermissionRules: session.reloadPermissionRules }
			: {}),
		compaction: session
			? {
					strategy: session.pickedStrategy?.() ?? ctx.compaction?.strategy ?? 'salience',
					softTarget: 0.5,
					triggerThreshold:
						usage?.context?.thresholdTokens !== undefined
							? usage.context.thresholdTokens / usage.context.windowTokens
							: resolveTriggerThreshold(undefined, usage?.context?.windowTokens ?? 200_000),
					...compactionTally,
				}
			: null,
		builtins: hostCommands,
		lastAssistantMessageId: () => lastAssistantMessage.current?.messageId ?? null,
		// Called when `/tools` renders, not read here — the same shape, and the
		// same reason, as `neverPrompted` below.
		availableTools: () => session?.toolNames() ?? [],
		// From the session, not re-resolved: resolving builds a provider, and a
		// second one would describe a different sandbox than the turn is using.
		sandbox: session?.sandbox ?? null,
		mcp: () => {
			if (!session) return null
			if (stateRef.current === 'idle' && !abortRef.current) takeToolServerSwitches(session)
			return toolServerView(session)
		},
		providerSummary: session?.providerSummary ?? null,
		modelSummary: session?.modelSummary ?? null,
		reasoningEffort: {
			current: () => reasoningEffortRef.current,
			levels: session?.reasoningEffortLevels,
			...(session ? { unknown: () => effortUnknown(session) } : {}),
		},
		// The same state the status bar reads, unformatted. `/cost` prints exact
		// figures where the bar abbreviates to fit.
		usage,
		permissions: {
			currentMode: () => ({
				mode: permissionModeRef.current,
				source: permissionModeSourceRef.current,
			}),
			rules: ctx.rules ?? [],
			// Called when `/permissions` renders, not read here.
			//
			// A boolean would also be correct TODAY, and only by accident: this
			// object is a fresh literal each render and sits in `handleSubmit`'s
			// dependency array, so the callback is rebuilt every render and
			// never holds a stale one. Memoising `slashCtx` is an obvious
			// optimisation for exactly that reason — and it would silently turn
			// a captured boolean stale, putting this security readout back to
			// reporting a posture the operator has already changed. The
			// function keeps that impossible by construction rather than by a
			// coincidence three lines away.
			neverPrompted: () => session?.promptExemptTools() ?? [],
		},
		instructionFiles: session?.instructionFiles ?? [],
		userCommands,
		configDebug: ctx.configDebug ?? null,
		webSearchSummary: session?.webSearchSummary,
		...(decisionSetup
			? {
					decisionSummary: decisionStatusLine({
						config: connectedDecision ?? ctx.decision,
						connected: connectedDecision !== null,
						env: decisionSetup.env ?? process.env,
						...(scopeRef.current?.sessionId
							? { sessionId: String(scopeRef.current.sessionId) }
							: {}),
					}),
				}
			: {}),
		columns: terminal.columns,
		sessionId: scopeRef.current?.sessionId,
	}

	return {
		finalized,
		runningShellCount,
		runningMonitorCount,
		prStatus,
		extensionMarks,
		limitsProviderRef,
		terminalLimits,
		statusItems,
		titleItems,
		footerFacts,
		titleFacts,
		footerRows,
		pendingInputItems,
		queuedInputItems,
		pendingInputVisible,
		pendingAt,
		checklistOpen,
		liveTasks,
		nextPlanned,
		compactWork,
		planInRegion,
		workingStepLabel,
		reviewLabel,
		backgroundGroups,
		shellShown,
		renderedSettled,
		hostCommands,
		takeToolServerSwitches,
		slashCtx,
	}
}
