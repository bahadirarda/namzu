/**
 * The screen layout: which view owns the screen, the rows above and below the message box, and the
 * footer. Nothing here keeps state; App calls it last, once its hooks have run.
 */

import { Box, Text } from 'ink'

import { discoverProviders } from '../integrations/providers/discover.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import { isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { isRecallableHumanPrompt, takenBackIntoBox } from '../rounds/types.js'
import {
	AGENT_RAIL_WINDOW,
	AgentCockpit,
	AgentNarrationBand,
	AgentTaskPanel,
	AgentTranscript,
	AgentView,
	agentViewPageRows,
	railActionFor,
	railHint,
	railShowsMain,
	workflowDetailHeight,
} from './AgentExplorer.js'
import { BackgroundAgentRows } from './BackgroundAgentRows.js'
import { BackgroundJobsPanel } from './BackgroundJobsPanel.js'
import { BrandHeader } from './BrandHeader.js'
import { ChoicePicker } from './ChoicePicker.js'
import { Composer, type ComposerTriggerSettings } from './Composer.js'
import { ComposerFrame } from './ComposerFrame.js'
import { ConfigScreen } from './ConfigScreen.js'
import { CopyPicker } from './CopyPicker.js'
import { EffortSlider, effortSliderLayout } from './EffortSlider.js'
import { EntryReview } from './EntryReview.js'
import { ExtensionIndicatorRow } from './ExtensionIndicatorRow.js'
import { FooterSetupPanel } from './FooterSetupPanel.js'
import { HooksPanel } from './HooksPanel.js'
import { KeymapCapture } from './KeymapCapture.js'
import { HeldCardLine, LiveActivity } from './LiveActivity.js'
import { PendingInputPanel } from './PendingInputPanel.js'
import { PermissionOverlay } from './PermissionOverlay.js'
import { Picker } from './Picker.js'
import { PlanApprovalOverlay } from './PlanApprovalOverlay.js'
import { PluginScreen } from './PluginScreen.js'
import { PresetsPanel } from './PresetsPanel.js'
import { ProviderSetup } from './ProviderSetup.js'
import { QuestionDialog } from './QuestionDialog.js'
import { FolderChoice, ResumePicker } from './ResumePicker.js'
import { RewindPicker } from './RewindPicker.js'
import { SaveSkillOverlay } from './SaveSkillOverlay.js'
import { ScheduleReviewOverlay } from './ScheduleReviewOverlay.js'
import { ScheduleScreen } from './ScheduleScreen.js'
import { ShellRunning } from './ShellRunning.js'
import { SideChatPanel } from './SideChatPanel.js'
import { SkillsManager } from './SkillsManager.js'
import { StatusBar } from './StatusBar.js'
import { TaskList } from './TaskList.js'
import { TextPrompt } from './TextPrompt.js'
import { ThemeSample } from './ThemeSample.js'
import { Transcript } from './Transcript.js'
import { TranscriptScreen } from './TranscriptScreen.js'
import { TranscriptScrollView } from './TranscriptScrollView.js'
import { TrustPrompt } from './TrustPrompt.js'
import { UpdateNoticeRow, noticeHoldsFooter } from './UpdateNoticeRow.js'
import { ViewportBound } from './ViewportBound.js'
import { WarningsPanel } from './WarningsPanel.js'
import { ACCOUNT_PICKER_HINTS, CONTINUE_WITH_ANOTHER_ACCOUNT } from './account-flow.js'
import { stoppableBackgroundAgents } from './agent-stop-all.js'
import {
	canResumeRun,
	choicePickerSearchable,
	highestReasoningEffort,
	workflowRunsHints,
} from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import { SHELLS_FOCUS } from './app-state.js'
import {
	endsTurnOnNo,
	goalStatusLabel,
	hintForPhase,
	reviewSource,
	withAccountLabel,
} from './app-words.js'
import { AsideQuestionPanel } from './aside-questions.js'
import { backgroundWaitLine, pendingBackgroundAgents } from './background-agents.js'
import { listedBackgroundRows } from './background-eviction.js'
import { filterChoiceOptions } from './choice-selection.js'
import { COMPACTING_LABEL } from './compaction-rows.js'
import { computerRunLabel } from './computer-run-row.js'
import { joinFitting } from './footer-items.js'
import { DetailedScreen } from './fullscreen/DetailedScreen.js'
import { FullscreenTranscript } from './fullscreen/FullscreenTranscript.js'
import { HYPERMODE } from './hypermode.js'
import { CONTINUE_BY_HAND } from './limit-wait.js'
import { autoModelLabel } from './model-selection-intent.js'
import { nextTaskLine } from './next-task.js'
import { displayPath, formatSpan } from './person-terms.js'
import { examplePlaceholder } from './placeholder-examples.js'
import { explainFailure } from './plain-failure.js'
import { PointerRegionsContext } from './pointer/context.js'
import { presetProblem } from './presets.js'
import { optionsFor } from './rewind.js'
import { EFFORT_LIST_HINTS, modelPanelHints } from './scope-choice.js'
import { SecretPrompt } from './secret-prompt.js'
import { PANE_GAP, paneColumns } from './side-pane/side-pane.js'
import { listedCommands } from './slashCommands.js'
import { StatusLineRows } from './status-line/StatusLineRows.js'
import { CLOSING_GLYPH } from './system-rows.js'
import {
	TEAM_FOLDED_HINT,
	TEAM_IDLE_FOLD_FOCUS,
	taskNumbers,
	teamPromptBadge,
	teamRailHint,
	teamViewEscHint,
	teammateWaiting,
} from './team-view.js'
import { IDLE_TITLE_GLYPH, titleFromItems } from './terminal-title.js'
import { theme } from './theme.js'
import { transcriptPlainText } from './transcript-screen.js'
import { moment } from './usage-limits.js'

/**
 * Rows the scroll view leaves to the composer frame, the footer and the shell line;
 * the transcript window takes the rest of the terminal.
 */
const SCROLL_VIEW_RESERVED_ROWS = 9

/** Columns kept empty at the right edge of the screen. Rows start in column 0. */
export const SCREEN_MARGIN = 1

function TranscriptFrame({ children }: { readonly children: React.ReactNode }) {
	// Borderless, edge-to-edge — the message glyph gutter provides structure.
	return <Box flexDirection="column">{children}</Box>
}

/** What App hands over, by the names it has there. */
type AppScreenScope = Pick<
	AppScope,
	| 'fullscreen'
	| 'onOpenWorkspaces'
	| 'examplePrompts'
	| 'pictures'
	| 'queuedHintCount'
	| 'trustedCwdRef'
	| 'ctx'
	| 'imageReadPolicy'
	| 'stdout'
	| 'terminal'
	| 'fullscreenOn'
	| 'fullscreenControl'
	| 'fullscreenSearching'
	| 'setFullscreenSearching'
	| 'clipboardPasteRef'
	| 'rightPaste'
	| 'copyFullscreenSelection'
	| 'fullscreenBlank'
	| 'hyperlinks'
	| 'messages'
	| 'rawOutput'
	| 'transcriptScreen'
	| 'setTranscriptScreen'
	| 'resumePreview'
	| 'setResumePreview'
	| 'diffScreen'
	| 'setDiffScreen'
	| 'readingScreen'
	| 'scrollOpen'
	| 'setScrollOpen'
	| 'palDefinitionRef'
	| 'history'
	| 'setHistory'
	| 'composerHistory'
	| 'state'
	| 'phase'
	| 'setPhase'
	| 'startupExplained'
	| 'startStage'
	| 'startupWaiting'
	| 'startingUp'
	| 'session'
	| 'transcriptOwned'
	| 'historyHeld'
	| 'currentProvider'
	| 'keyEntryFor'
	| 'pickerInitialView'
	| 'setPickerInitialView'
	| 'pickerDetected'
	| 'setPickerDetected'
	| 'pickerSelectionKind'
	| 'setPickerSelectionKind'
	| 'unsavedProviders'
	| 'menuDetected'
	| 'autoActive'
	| 'pickerNotice'
	| 'setPickerNotice'
	| 'pickerSignIn'
	| 'permission'
	| 'permissionReviewOffset'
	| 'permissionDetailsOpen'
	| 'permissionChoice'
	| 'permissionMode'
	| 'reasoningEffort'
	| 'hypermode'
	| 'hypermodeActivation'
	| 'fastMode'
	| 'userCommands'
	| 'commandUses'
	| 'mentionCandidates'
	| 'mentionSources'
	| 'exampleFile'
	| 'exampleSeedRef'
	| 'backgroundJobs'
	| 'timerSnapshot'
	| 'sandboxShell'
	| 'offeredCommands'
	| 'composerTakesEscapeRef'
	| 'composerShortcutsOpenRef'
	| 'composerQuestionMarkRef'
	| 'shellRunning'
	| 'thinking'
	| 'thinkingEpoch'
	| 'providerWaitNotice'
	| 'turnTokens'
	| 'activeTools'
	| 'tasks'
	| 'resetKey'
	| 'queued'
	| 'queuePause'
	| 'pendingSteers'
	| 'compacting'
	| 'computerRun'
	| 'computerPause'
	| 'summarising'
	| 'resumeQuery'
	| 'resumeScope'
	| 'resumeOrder'
	| 'resumeRenaming'
	| 'resumeNotice'
	| 'resumeSearch'
	| 'resumeList'
	| 'resumeMatchLines'
	| 'resumeDeleting'
	| 'selectedResume'
	| 'rewind'
	| 'copyPicker'
	| 'selectedCopy'
	| 'skillsManager'
	| 'pluginScreen'
	| 'scheduleScreen'
	| 'providerSetup'
	| 'setProviderSetup'
	| 'choicePicker'
	| 'choiceQuery'
	| 'selectedChoice'
	| 'textPrompt'
	| 'sessionWarnings'
	| 'accountLists'
	| 'sideChat'
	| 'sideChatRef'
	| 'closeSideChat'
	| 'composerDraft'
	| 'setComposerDraft'
	| 'composerHasDraft'
	| 'setComposerHasDraft'
	| 'composerBoxRef'
	| 'composerShell'
	| 'onShellModeChange'
	| 'editorMode'
	| 'vimIndicator'
	| 'setVimIndicator'
	| 'setComposerSearching'
	| 'handoffPark'
	| 'inputHeldRef'
	| 'inputHeld'
	| 'setInputHeld'
	| 'sideInputHeldRef'
	| 'sideInputHeld'
	| 'setSideInputHeld'
	| 'cardsHeld'
	| 'subagents'
	| 'workflowRuns'
	| 'workflowRunsRef'
	| 'bgNow'
	| 'narration'
	| 'agentSurface'
	| 'railFocus'
	| 'railWorkflowsRef'
	| 'teamSnap'
	| 'teamStopAsked'
	| 'viewingAgentRef'
	| 'viewRailRowsRef'
	| 'viewNotice'
	| 'railHasRows'
	| 'jobSurface'
	| 'jobClock'
	| 'enterAgentRail'
	| 'focusAgentRail'
	| 'activateRailRow'
	| 'abortRef'
	| 'pendingModelSwitchRef'
	| 'openMention'
	| 'listPaths'
	| 'permissionRule'
	| 'permissionReason'
	| 'permissionCount'
	| 'trustGrants'
	| 'joinRequestCount'
	| 'scopeRef'
	| 'attachmentFloor'
	| 'scheduleRef'
	| 'saveSkillPrompt'
	| 'planPrompt'
	| 'scheduleReviewPrompt'
	| 'questionDialog'
	| 'aside'
	| 'secret'
	| 'onDraftContent'
	| 'stoppedByExit'
	| 'exitHint'
	| 'notices'
	| 'showPointerNote'
	| 'fullscreenLinks'
	| 'sidePane'
	| 'clearComposerRef'
	| 'goalActivation'
	| 'goalStatus'
	| 'hostOpenedRef'
	| 'setHostOpened'
	| 'conversationMutationRef'
	| 'conversationMutation'
	| 'externalEditorRequest'
	| 'exportingRef'
	| 'goalCommandInFlightRef'
	| 'requestExternalEditor'
	| 'pushMessage'
	| 'requestStopAllAgents'
	| 'closingWaitRef'
	| 'recallQueuedPrompt'
	| 'takeAllPending'
	| 'composerTriggerSettings'
	| 'composerTriggerRegistry'
	| 'composerTriggersOn'
	| 'spinnerTip'
	| 'skillCreatorAvailable'
	| 'toggleThinking'
	| 'stepReasoningEffort'
	| 'cyclePermissionMode'
	| 'toolServerNames'
	| 'scheduleModelName'
	| 'copySignIn'
	| 'startLoginFromPicker'
	| 'finishLoginFromPicker'
	| 'trustListNotice'
	| 'entryReview'
	| 'configNotice'
	| 'finalized'
	| 'runningShellCount'
	| 'runningMonitorCount'
	| 'prStatus'
	| 'extensionMarks'
	| 'statusItems'
	| 'footerFacts'
	| 'titleFacts'
	| 'footerRows'
	| 'pendingInputItems'
	| 'queuedInputItems'
	| 'pendingInputVisible'
	| 'pendingAt'
	| 'checklistOpen'
	| 'liveTasks'
	| 'nextPlanned'
	| 'compactWork'
	| 'planInRegion'
	| 'workingStepLabel'
	| 'reviewLabel'
	| 'backgroundGroups'
	| 'shellShown'
	| 'renderedSettled'
	| 'hostCommands'
	| 'slashCtx'
	| 'moves'
	| 'autoAnswerAvailable'
	| 'interruptTurn'
	| 'sendPendingNow'
	| 'backgroundRunningCommand'
	| 'configRowsNow'
	| 'submitTextPrompt'
	| 'cancelTextPrompt'
	| 'openPromptEditor'
	| 'keepQuestionWords'
	| 'finishQuestionDialog'
	| 'loadModelArguments'
	| 'handleSubmitRef'
	| 'handleSubmit'
	| 'promptSuggestion'
	| 'updateNotice'
	| 'handleTypedCredential'
	| 'handlePickerSubmit'
	| 'handlePickerAuto'
	| 'handlePickerCancel'
	| 'clickPermissionAnswer'
	| 'sideChatActive'
	| 'teamRail'
	| 'liveSubagents'
	| 'liveWorkflows'
>

export function appScreen(app: AppScreenScope) {
	const { fullscreen, onOpenWorkspaces, examplePrompts, pictures, queuedHintCount } = app
	const { trustedCwdRef, ctx, imageReadPolicy, stdout, terminal, fullscreenOn } = app
	const { fullscreenControl, fullscreenSearching, setFullscreenSearching } = app
	const { clipboardPasteRef, rightPaste, copyFullscreenSelection, fullscreenBlank } = app
	const { hyperlinks, messages, rawOutput, transcriptScreen, setTranscriptScreen } = app
	const { resumePreview, setResumePreview, diffScreen, setDiffScreen, readingScreen } = app
	const { scrollOpen, setScrollOpen, palDefinitionRef, history, setHistory } = app
	const { composerHistory, state, phase, setPhase, startupExplained, startStage } = app
	const { startupWaiting, startingUp, session, transcriptOwned, historyHeld } = app
	const { currentProvider, keyEntryFor, pickerInitialView, setPickerInitialView } = app
	const { pickerDetected, setPickerDetected, pickerSelectionKind, setPickerSelectionKind } = app
	const { unsavedProviders, menuDetected, autoActive, pickerNotice, setPickerNotice } = app
	const { pickerSignIn, permission, permissionReviewOffset, permissionDetailsOpen } = app
	const { permissionChoice, permissionMode, reasoningEffort, hypermode } = app
	const { hypermodeActivation, fastMode, userCommands, commandUses, mentionCandidates } = app
	const { mentionSources, exampleFile, exampleSeedRef, backgroundJobs, timerSnapshot } = app
	const { sandboxShell, offeredCommands, composerTakesEscapeRef, composerShortcutsOpenRef } = app
	const { composerQuestionMarkRef, shellRunning, thinking, thinkingEpoch } = app
	const { providerWaitNotice, turnTokens, activeTools, tasks, resetKey, queued, queuePause } = app
	const { pendingSteers, compacting, computerRun, computerPause, summarising, resumeQuery } = app
	const { resumeScope, resumeOrder, resumeRenaming, resumeNotice, resumeSearch, resumeList } = app
	const { resumeMatchLines, resumeDeleting, selectedResume, rewind, copyPicker } = app
	const { selectedCopy, skillsManager, pluginScreen, scheduleScreen, providerSetup } = app
	const { setProviderSetup, choicePicker, choiceQuery, selectedChoice, textPrompt } = app
	const { sessionWarnings, accountLists, sideChat, sideChatRef, closeSideChat } = app
	const { composerDraft, setComposerDraft, composerHasDraft, setComposerHasDraft } = app
	const { composerBoxRef, composerShell, onShellModeChange, editorMode, vimIndicator } = app
	const { setVimIndicator, setComposerSearching, handoffPark, inputHeldRef, inputHeld } = app
	const { setInputHeld, sideInputHeldRef, sideInputHeld, setSideInputHeld, cardsHeld } = app
	const { subagents, workflowRuns, workflowRunsRef, bgNow, narration, agentSurface } = app
	const { railFocus, railWorkflowsRef, teamSnap, teamStopAsked, viewingAgentRef } = app
	const { viewRailRowsRef, viewNotice, railHasRows, jobSurface, jobClock, enterAgentRail } = app
	const { focusAgentRail, activateRailRow, abortRef, pendingModelSwitchRef, openMention } = app
	const { listPaths, permissionRule, permissionReason, permissionCount, trustGrants } = app
	const { joinRequestCount, scopeRef, attachmentFloor, scheduleRef, saveSkillPrompt } = app
	const { planPrompt, scheduleReviewPrompt, questionDialog, aside, secret, onDraftContent } = app
	const { stoppedByExit, exitHint, notices, showPointerNote, fullscreenLinks } = app
	const { clearComposerRef, goalActivation, goalStatus, hostOpenedRef, setHostOpened } = app
	const { conversationMutationRef, conversationMutation, externalEditorRequest } = app
	const { exportingRef, goalCommandInFlightRef, requestExternalEditor, pushMessage } = app
	const { requestStopAllAgents, closingWaitRef, recallQueuedPrompt, takeAllPending } = app
	const { composerTriggerSettings, composerTriggerRegistry, composerTriggersOn, spinnerTip } = app
	const { skillCreatorAvailable, toggleThinking, stepReasoningEffort, cyclePermissionMode } = app
	const { toolServerNames, scheduleModelName, copySignIn, startLoginFromPicker } = app
	const { finishLoginFromPicker, trustListNotice, entryReview, configNotice, finalized } = app
	const { runningShellCount, runningMonitorCount, prStatus, extensionMarks, statusItems } = app
	const { footerFacts, titleFacts, footerRows, pendingInputItems, queuedInputItems } = app
	const { pendingInputVisible, pendingAt, checklistOpen, liveTasks, nextPlanned } = app
	const { compactWork, planInRegion, workingStepLabel, reviewLabel, backgroundGroups } = app
	const { shellShown, renderedSettled, hostCommands, slashCtx, moves, autoAnswerAvailable } = app
	const { interruptTurn, sendPendingNow, backgroundRunningCommand, configRowsNow } = app
	const { submitTextPrompt, cancelTextPrompt, openPromptEditor, keepQuestionWords } = app
	const { finishQuestionDialog, loadModelArguments, handleSubmitRef, handleSubmit } = app
	const { promptSuggestion, updateNotice, handleTypedCredential, handlePickerSubmit } = app
	const { handlePickerAuto, handlePickerCancel, clickPermissionAnswer, sideChatActive } = app
	const { teamRail, liveSubagents, liveWorkflows, sidePane } = app

	const closingWait = closingWaitRef.current
	const backgroundWaitText =
		closingWait !== null && state === 'idle'
			? backgroundWaitLine(
					pendingBackgroundAgents(
						subagents.filter((agent) => agent.startedAt >= closingWait.since),
						isWorkflowRunAgent,
					).length,
					workflowRuns.filter((run) => run.status === 'running').length,
				)
			: undefined
	railWorkflowsRef.current = liveWorkflows
	const representedSubagentTools = new Set(
		subagents
			.filter((agent) => agent.toolUseId !== undefined)
			.map((agent) => JSON.stringify([agent.workflowId, agent.toolUseId])),
	)
	const representedUnscopedSubagentToolUseIds = new Set(
		subagents.map((agent) => agent.toolUseId).filter((id): id is string => id !== undefined),
	)
	// Keep the exact parent Agent row suppressed through the child-settled →
	// tool-end hand-off. The monitor publishes terminal state synchronously,
	// while the provider event that removes the generic tool row arrives on the
	// next tick; filtering only live children made that raw row flash back.
	const visibleActiveTools = activeTools
		.filter(
			(tool) =>
				tool.fold === undefined &&
				(tool.toolName.toLowerCase() !== 'agent' ||
					!(tool.turnId
						? representedSubagentTools.has(JSON.stringify([tool.turnId, tool.id]))
						: representedUnscopedSubagentToolUseIds.has(tool.id))),
		)
		.map((tool) =>
			tool.command !== undefined && offeredCommands.has(tool.command)
				? { ...tool, canBackground: true as const }
				: tool,
		)
	const selectedSubagent = agentSurface
		? subagents.find((agent) => agent.viewId === agentSurface.selectedId)
		: undefined
	const childComposerAvailable = Boolean(
		session?.messageSubagent &&
			selectedSubagent &&
			!selectedSubagent.replayed &&
			selectedSubagent.workflowRunId === undefined &&
			agentSurface?.kind === 'transcript',
	)
	// An agent that can take messages is VIEWED, not browsed: its transcript
	// shows on the main screen and the one composer stays live and talks to it.
	// Saved children and a workflow run's agents cannot be messaged and keep the
	// read-only screen.
	const viewingAgent = childComposerAvailable ? selectedSubagent : undefined
	viewingAgentRef.current = viewingAgent?.viewId ?? null
	const lifecycleOwnsViewport =
		readingScreen ||
		scrollOpen ||
		jobSurface !== null ||
		scheduleReviewPrompt !== null ||
		phase === 'trust' ||
		phase === 'review' ||
		phase === 'resume' ||
		phase === 'unarchive' ||
		phase === 'edit' ||
		phase === 'picker' ||
		agentSurface !== null
	// The shells list and the workflow detail are drawn under the conversation, which
	// stays on screen above them: they are sized to leave it room, so the rows above
	// the pane are the conversation and not a blank.
	const conversationStaysUnderPane =
		fullscreenOn &&
		phase === 'ready' &&
		!readingScreen &&
		!scrollOpen &&
		scheduleReviewPrompt === null &&
		(jobSurface !== null || (agentSurface !== null && agentSurface.kind === 'cockpit'))
	const statusGoal =
		phase === 'ready' &&
		state === 'idle' &&
		conversationMutation === null &&
		!compacting &&
		permission === null &&
		textPrompt === null &&
		choicePicker === null &&
		copyPicker === null &&
		scheduleReviewPrompt === null &&
		agentSurface === null &&
		jobSurface === null
			? goalStatusLabel(
					goalStatus,
					goalStatus ? goalActivation.isArmed(goalStatus.sessionId, goalStatus) : false,
				)
			: null
	// The effort chooser is a left-to-right slider wherever its stops fit on
	// one row, and the vertical list everywhere else (see EffortSlider.tsx).
	const effortSlider =
		choicePicker?.kind === 'reasoning-effort'
			? effortSliderLayout(
					choicePicker.options.map((option) => option.label),
					Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN),
				)
			: undefined
	// A screen with its own box (a picker, a prompt, the agents or shells view)
	// prints its key hints inside that box. The footer stays quiet then, so a
	// screen never says the same keys twice (see key-hints.ts).
	const boxOwnsKeys =
		permission !== null ||
		scheduleReviewPrompt !== null ||
		saveSkillPrompt !== null ||
		planPrompt !== null ||
		questionDialog !== null ||
		agentSurface !== null ||
		jobSurface !== null ||
		textPrompt !== null ||
		choicePicker !== null ||
		copyPicker !== null ||
		phase === 'trust' ||
		phase === 'review' ||
		phase === 'resume' ||
		phase === 'unarchive' ||
		phase === 'edit' ||
		phase === 'picker'
	// A question or a picker owns the screen: the footer is not drawn under it,
	// so a dialog never shows a half footer (the model alone, or a mode label
	// without its cycle hint). Only a transient notice, such as the press-again
	// to exit line, still needs the footer row.
	const dialogShowing =
		permission !== null ||
		scheduleReviewPrompt !== null ||
		saveSkillPrompt !== null ||
		planPrompt !== null ||
		questionDialog !== null ||
		textPrompt !== null ||
		choicePicker !== null ||
		copyPicker !== null ||
		phase === 'resume' ||
		phase === 'unarchive' ||
		phase === 'edit' ||
		phase === 'picker'
	// The pane stands aside for whatever needs the screen or the message box's place.
	const panePlace = sidePane.place(
		terminal.columns,
		phase === 'ready' &&
			!lifecycleOwnsViewport &&
			!dialogShowing &&
			!providerSetup &&
			!aside.expanded &&
			externalEditorRequest === null,
		!sideChatActive,
	)
	const paneHasKeys = panePlace !== 'away' && sidePane.state?.focused === true && !sideChatActive
	const screenColumns = Math.max(4, terminal.columns - SCREEN_MARGIN)
	const paneWidth = panePlace === 'over' ? screenColumns : paneColumns(terminal.columns)
	const PaneView = panePlace === 'away' ? undefined : sidePane.state?.View
	// What the footer's right end says, in order: the exit reminder, an
	// immediate notice (it covers the pause and phase hints for its few
	// seconds), the pause and phase hints, then a lower-priority notice (the
	// context meter) in the StatusBar's own order behind them.
	const currentNotice = notices.current
	const noticeIsImmediate = currentNotice?.priority === 'immediate'
	// A notice that is urgent or an error holds the footer; the update line waits.
	const noticeIsCritical = noticeHoldsFooter(currentNotice, boxOwnsKeys)
	// Leaving stops what still runs: the reminder says how much, and the list comes next.
	const stillRunning = exitHint ? stoppedByExit().summary : undefined
	const statusHint = exitHint
		? `Press ${exitHint} again to exit${stillRunning ? ` · ${stillRunning} still running` : ''}`
		: noticeIsImmediate
			? undefined
			: conversationMutation === 'fork'
				? 'forking conversation — input is paused'
				: conversationMutation === 'edit'
					? 'branching before prompt — input is paused'
					: conversationMutation === 'archive'
						? 'archiving conversation — input is paused'
						: conversationMutation === 'new'
							? 'starting a fresh conversation — input is paused'
							: compacting
								? 'compacting conversation — input is paused'
								: boxOwnsKeys || paneHasKeys
									? undefined
									: handoffPark && phase === 'ready' && state === 'idle' && !composerHasDraft
										? handoffPark.spentAllowance
											? handoffPark.autoResume
												? `Continues at ${moment(handoffPark.autoResume.at, Date.now())} · enter ${handoffPark.spentAllowance.others === false ? 'try now' : 'continue with another account'} · esc stop`
												: handoffPark.spentAllowance.others === false
													? handoffPark.spentAllowance.manual && handoffPark.spentAllowance.waiting
														? CONTINUE_BY_HAND
														: hintForPhase(
																phase,
																state,
																composerHasDraft,
																startStage,
																startupWaiting,
															)
													: CONTINUE_WITH_ANOTHER_ACCOUNT
											: handoffPark.autoResume
												? handoffPark.autoResume.named
													? `Continues at ${moment(handoffPark.autoResume.at, Date.now())} · enter try now · esc stop`
													: `trying again in ${formatSpan(Math.max(0, handoffPark.autoResume.at - Date.now()))} · enter try now · esc stop`
												: handoffPark.reopened
													? 'enter continue · or type a message · esc dismiss'
													: 'enter continue · or type a message · esc stop'
										: goalStatus && phase === 'ready' && state === 'idle'
											? undefined
											: hintForPhase(phase, state, composerHasDraft, startStage, startupWaiting)
	const permissionSource = reviewSource(permission, scopeRef.current?.sessionId)
	const permissionOwner = permissionSource
		? subagents.find((agent) => agent.sessionId === permissionSource)
		: undefined
	// A teammate's ask is named by the member, in the title; nothing else is said about where it came from.
	const permissionTeammate = permission ? session?.teammateAsking?.(permission) : undefined
	const permissionSourceLabel =
		permissionSource && permissionTeammate === undefined
			? permissionOwner
				? `from the ${permissionOwner.description} agent`
				: 'from another agent'
			: undefined
	const displayedPermissionMode = permissionMode
	const highestEffort = highestReasoningEffort(session?.reasoningEffortLevels)
	const composerTriggers: ComposerTriggerSettings | undefined = composerTriggersOn
		? {
				registry: composerTriggerRegistry,
				suggest: composerTriggerSettings.suggest,
				context: {
					permissionMode: displayedPermissionMode,
					sessionHypermode: hypermode,
					effortMenu: highestEffort !== undefined,
					effortUnknown: session?.reasoningEffortLevels === undefined,
					agentTool: true,
					skillCreator: skillCreatorAvailable,
					scheduleTool: true,
				},
				...(highestEffort ? { highestEffort } : {}),
			}
		: undefined
	// True exactly when the phase ternary below renders its final branch — the
	// normal composer view, as opposed to provider setup or a lifecycle
	// picker/prompt. The agent rail is a feature of that view: computing this
	// once here lets its render site sit after the footer, below, while still
	// never appearing during trust/resume/edit/picker/setup phases.
	// What a click on the footer does: the same as the key or command it stands for. A chooser takes
	// the screen from the composer, so it is not opened over a message the person is part-way through.
	const openFooterChooser = (line: string) => {
		if (composerHasDraft) {
			showPointerNote({ text: 'Send or clear what you typed first, then click again.', ok: false })
			return
		}
		handleSubmit(line, undefined, 'submit', { source: 'keybinding' })
	}
	// A click below the conversation is outside the side pane, which gives the keyboard back.
	const outsidePane =
		<Args extends unknown[]>(act: (...args: Args) => void) =>
		(...args: Args) => {
			sidePane.focus(false)
			act(...args)
		}
	const footerClicks = {
		mode: outsidePane(() => cyclePermissionMode()),
		effort: outsidePane(() => openFooterChooser('/effort')),
		model: outsidePane(() => openFooterChooser('/model')),
	}
	const showComposerSurface =
		!providerSetup &&
		phase !== 'trust' &&
		phase !== 'review' &&
		phase !== 'unhealthy' &&
		phase !== 'resume' &&
		phase !== 'edit' &&
		phase !== 'picker'
	const childSurfaceOpen =
		(agentSurface !== null && viewingAgent === undefined) || readingScreen || jobSurface !== null
	// A question, a plan or a skill to save has the keyboard: an agent's record drawn over it would
	// take the rows the card needs to be read.
	const cardOwnsKeys = questionDialog !== null || planPrompt !== null || saveSkillPrompt !== null
	const replyRunningNow =
		(!compacting &&
			(state === 'thinking' || state === 'tool' || pendingModelSwitchRef.current !== null)) ||
		(handoffPark !== null && state === 'idle')
	// The workflow detail takes the place of the message box and the status line: while it is open
	// neither is drawn (the box stays mounted, so its draft and cursor are still there when it
	// closes), and the keys are the detail's.
	const workflowDetailOpen =
		showComposerSurface &&
		permission === null &&
		scheduleReviewPrompt === null &&
		questionDialog === null &&
		planPrompt === null &&
		saveSkillPrompt === null &&
		textPrompt === null &&
		choicePicker === null &&
		copyPicker === null &&
		agentSurface?.kind === 'cockpit' &&
		!readingScreen &&
		jobSurface === null
	// The conversation keeps its top rows; the detail is the rest of the screen (less the extension row).
	const detailRows = workflowDetailHeight(terminal.rows - (extensionMarks.length > 0 ? 1 : 0))
	// The folded `N idle agents` row is a row of the rail too.
	const foldRows = (teamRail?.plan.folded ?? 0) > 0 ? 1 : 0
	const viewRailRows =
		liveSubagents.length > 0 || liveWorkflows.length > 0 || foldRows > 0
			? 1 +
				(railShowsMain(liveSubagents.length + foldRows, viewingAgent?.viewId) ? 1 : 0) +
				Math.min(liveSubagents.length, AGENT_RAIL_WINDOW) +
				foldRows +
				(liveSubagents.length > AGENT_RAIL_WINDOW ? 1 : 0) +
				liveWorkflows.length
			: 0
	viewRailRowsRef.current = viewRailRows
	const viewPageRows = agentViewPageRows(terminal.rows, viewRailRows)
	// `←` and `↓` act only from an empty composer with the keyboard in it, so
	// the footer names them under the same conditions and never advertises a dead key.
	const footerKeysLive =
		showComposerSurface &&
		!childSurfaceOpen &&
		!composerHasDraft &&
		permission === null &&
		railFocus === null
	const leftOffersAgents =
		footerKeysLive &&
		!onOpenWorkspaces &&
		replyRunningNow &&
		ctx.tui?.leftArrowOpensAgents !== false
	// With a screen to open, the empty composer's `←` opens the agents screen (unless the earlier sidebar is chosen).
	const leftOpensAgentsScreen =
		footerKeysLive &&
		onOpenWorkspaces !== undefined &&
		ctx.tui?.leftArrowOpensAgents !== false &&
		ctx.tui?.workspacesScreen !== 'sidebar'
	const runningAgentCount = liveSubagents.filter(
		(agent) => railActionFor(agent, teamRail?.members.get(agent.viewId)) === 'stop',
	).length
	// `/workflows`: `x to stop` is offered only on a run that is still going.
	const workflowPickerCanStop = (() => {
		if (choicePicker?.kind !== 'workflow-runs') return false
		const chosen = filterChoiceOptions(choicePicker.options, choiceQuery)[selectedChoice]
		const runId = chosen ? choicePicker.values[choicePicker.options.indexOf(chosen)] : undefined
		return workflowRunsRef.current.find((run) => run.runId === runId)?.status === 'running'
	})()
	const workflowPickerCanResume = (() => {
		if (choicePicker?.kind !== 'workflow-runs') return false
		const chosen = filterChoiceOptions(choicePicker.options, choiceQuery)[selectedChoice]
		const runId = chosen ? choicePicker.values[choicePicker.options.indexOf(chosen)] : undefined
		const run = workflowRunsRef.current.find((item) => item.runId === runId)
		return run !== undefined && canResumeRun(run)
	})()
	// A run is one workflow, not an agent: the footer says so.
	const runningWorkflowCount = liveWorkflows.filter((flow) => flow.status === 'running').length
	// While the rail has the keyboard its key line replaces the footer's mode line.
	const railHintText =
		railFocus !== null &&
		railFocus !== SHELLS_FOCUS &&
		showComposerSurface &&
		permission === null &&
		(agentSurface === null || viewingAgent !== undefined) &&
		(liveSubagents.length > 0 || liveWorkflows.length > 0 || foldRows > 0)
			? (() => {
					if (railFocus === TEAM_IDLE_FOLD_FOCUS) return TEAM_FOLDED_HINT
					const member = teamRail?.members.get(railFocus)
					// A teammate's row has its own keys: enter opens its transcript, x asks twice.
					if (member)
						return teamRailHint(
							member.state,
							member.name,
							teamStopAsked === member.viewId,
							viewingAgent?.viewId === member.viewId,
							{
								running: stoppableBackgroundAgents(liveSubagents).length,
								columns: terminal.columns,
							},
						)
					return railHint(
						railFocus === 'main'
							? undefined
							: (liveSubagents.find((agent) => agent.viewId === railFocus) ??
									liveWorkflows.find((flow) => flow.focusId === railFocus)),
						terminal.columns,
						liveSubagents.filter(
							(agent) => railActionFor(agent, teamRail?.members.get(agent.viewId)) === 'stop',
						).length,
						viewingAgent?.viewId,
					)
				})()
			: undefined
	return (
		<PointerRegionsContext.Provider value={fullscreen?.regions ?? null}>
			{/* One row short of the terminal, always: see ViewportBound.tsx for the
		    renderer path a taller frame takes and the scrollback row it costs. */}
			<ViewportBound
				rows={terminal.rows}
				display={externalEditorRequest || fullscreenBlank ? 'none' : 'flex'}
				fill={fullscreenOn}
			>
				<Box
					flexDirection="column"
					paddingLeft={0}
					paddingRight={SCREEN_MARGIN}
					flexGrow={fullscreenOn ? 1 : 0}
				>
					{/* Keep the Static owner mounted through startup pickers. Removing its
				    ancestor frees Yoga memory that Ink still references during its final flush. */}
					{fullscreen ? (
						// The conversation, and the side pane right of it or over it.
						<Box
							flexDirection="row"
							flexShrink={1}
							flexBasis={0}
							overflowY="hidden"
							{...(readingScreen ? { flexGrow: 0, height: 0 } : { flexGrow: 1 })}
						>
							<FullscreenTranscript
								pictures={pictures}
								messages={finalized}
								pending={messages.find((m) => m.pending) ?? null}
								pendingAt={pendingAt}
								columns={
									panePlace === 'beside' ? screenColumns - paneWidth - PANE_GAP : screenColumns
								}
								maxRows={Math.max(3, terminal.rows - 1)}
								hidden={lifecycleOwnsViewport && !conversationStaysUnderPane}
								inert={readingScreen || panePlace === 'over'}
								yielded={readingScreen || panePlace === 'over'}
								keysActive={
									phase === 'ready' &&
									permission === null &&
									scheduleReviewPrompt === null &&
									choicePicker === null &&
									copyPicker === null &&
									textPrompt === null &&
									questionDialog === null &&
									externalEditorRequest === null &&
									!lifecycleOwnsViewport
								}
								homeEndActive={!composerHasDraft}
								keyElsewhere={sidePane.takes}
								// The key that takes the keyboard back from the side pane may be the end of a chord.
								keyTaken={(input) =>
									paneHasKeys || (input === '?' && composerQuestionMarkRef.current())
								}
								subscribeWheel={sidePane.subscribeWheel ?? fullscreen.subscribeWheel}
								{...(sidePane.subscribePointer
									? { subscribePointer: sidePane.subscribePointer, copy: copyFullscreenSelection }
									: {})}
								copyOnSelect={fullscreen.copyOnSelect !== false}
								links={sidePane.links}
								hyperlinks={hyperlinks}
								onNote={showPointerNote}
								{...(fullscreen.wheelRows !== undefined ? { wheelRows: fullscreen.wheelRows } : {})}
								{...(fullscreen.wheelAccel !== undefined
									? { wheelAccel: fullscreen.wheelAccel }
									: {})}
								onSearchChange={setFullscreenSearching}
								control={fullscreenControl}
								header={
									transcriptOwned ? (
										<BrandHeader
											version={ctx.version}
											permissionMode={displayedPermissionMode}
											cwd={ctx.cwd}
										/>
									) : undefined
								}
							/>
							{PaneView ? (
								<>
									{panePlace === 'beside' ? <Box width={PANE_GAP} flexShrink={0} /> : null}
									<PaneView
										pane={sidePane}
										columns={paneWidth}
										maxRows={Math.max(3, terminal.rows - 1)}
										active={paneHasKeys}
										{...(fullscreen.wheelRows !== undefined
											? { wheelRows: fullscreen.wheelRows }
											: {})}
									/>
								</>
							) : null}
						</Box>
					) : (
						<TranscriptFrame>
							<Transcript
								messages={finalized}
								pending={messages.find((m) => m.pending) ?? null}
								pendingAt={pendingAt}
								state={state}
								settled={transcriptOwned && !historyHeld ? renderedSettled : 0}
								resetKey={resetKey}
								raw={rawOutput}
								hyperlinks={hyperlinks}
								showLive={!lifecycleOwnsViewport}
								// Rows start in the first column; the enclosing box keeps a margin on the right.
								staticIndent={0}
								staticIndentRight={SCREEN_MARGIN}
								header={
									transcriptOwned ? (
										<BrandHeader
											version={ctx.version}
											permissionMode={displayedPermissionMode}
											cwd={ctx.cwd}
										/>
									) : undefined
								}
							/>
						</TranscriptFrame>
					)}
					{providerSetup ? (
						<ProviderSetup
							cwd={ctx.cwd}
							onClose={() => setProviderSetup(false)}
							onConnect={() => {
								setProviderSetup(false)
								setPickerInitialView('providers')
								setPickerDetected(null)
								setPickerSelectionKind('provider-and-model')
								setPhase('picker')
								void discoverProviders({ skipProbes: true })
									.then(setPickerDetected)
									.catch((error) =>
										setPickerNotice(explainFailure(error, 'Could not look for providers.')),
									)
							}}
						/>
					) : phase === 'review' && entryReview?.entries[entryReview.index] ? (
						<EntryReview
							cwd={trustedCwdRef.current}
							entry={entryReview.entries[entryReview.index] as JudgedProjectEntry}
							position={entryReview.index + 1}
							total={entryReview.entries.length}
						/>
					) : phase === 'trust' ? (
						moves.movingTo ? (
							<TrustPrompt cwd={moves.movingTo.cwd} grants={moves.movingTo.grants} stays />
						) : (
							<TrustPrompt
								cwd={ctx.cwd}
								grants={trustGrants}
								notice={trustListNotice}
								newList={trustListNotice !== undefined}
							/>
						)
					) : phase === 'unhealthy' ? (
						// The sentence above already says what to do when it is a complete
						// one; saying "resolve the error above" under it is the same advice
						// twice.
						startupExplained ? null : (
							<Box flexDirection="column" marginTop={1}>
								<Text color={theme.status.error} bold>
									Startup stopped
								</Text>
								<Text color={theme.text.secondary}>
									Resolve the error above, then restart Namzu.
								</Text>
							</Box>
						)
					) : (phase === 'resume' || phase === 'unarchive') && resumePreview !== null ? (
						<TranscriptScreen
							messages={resumePreview}
							pending={null}
							rows={terminal.rows}
							columns={terminal.columns}
							hyperlinks={hyperlinks}
							dialogWaiting={cardsHeld || permission !== null}
							preview
							onClose={() => setResumePreview(null)}
						/>
					) : phase === 'resume' && moves.folderQuestion !== null ? (
						<FolderChoice
							title={moves.folderQuestion.conv.title}
							theirs={moves.folderQuestion.conv.folderPath ?? ''}
							here={ctx.cwd}
							selected={moves.folderQuestion.selected}
							fork={moves.folderQuestion.fork}
						/>
					) : phase === 'resume' || phase === 'unarchive' ? (
						<ResumePicker
							conversations={resumeList}
							selected={selectedResume}
							mode={phase === 'unarchive' ? 'restore' : 'resume'}
							query={resumeQuery}
							scope={resumeScope}
							order={palDefinitionRef.current ? null : resumeOrder}
							renaming={resumeRenaming}
							{...(resumeNotice !== undefined ? { notice: resumeNotice } : {})}
							matches={resumeMatchLines}
							{...(resumeSearch.status !== undefined ? { searching: resumeSearch.status } : {})}
							pending={resumeSearch.pending}
							confirmingDelete={
								resumeDeleting !== null && resumeList[selectedResume]?.id === resumeDeleting
							}
						/>
					) : phase === 'edit' ? (
						rewind ? (
							<RewindPicker
								rows={rewind.rows}
								state={rewind.state}
								options={optionsFor(rewind.state, {
									rows: rewind.rows,
									canSummarize: Boolean(session?.compactRange),
								})}
								checkpointing={Boolean(session?.checkpoints)}
								now={rewind.openedAt}
								working={rewind.state.busy?.startsWith('summarize') ? 'Summarizing…' : 'Restoring…'}
							/>
						) : null
					) : phase === 'picker' ? (
						<Picker
							detected={pickerDetected ?? menuDetected}
							unsavedProviders={unsavedProviders}
							describeModels={accountLists.describeForPicker}
							readCachedListing={accountLists.readCachedListing}
							currentProvider={currentProvider}
							selectionKind={pickerSelectionKind}
							currentModel={session?.modelSummary ?? null}
							{...(ctx.routing && session?.hasProvider && !palDefinitionRef.current
								? { auto: { active: autoActive }, onAuto: handlePickerAuto }
								: {})}
							initialView={pickerInitialView}
							onSubmit={handlePickerSubmit}
							onCancel={handlePickerCancel}
							onSetup={() => setProviderSetup(true)}
							onCredential={handleTypedCredential}
							onLogin={startLoginFromPicker}
							onLoginComplete={finishLoginFromPicker}
							onCopySignIn={copySignIn}
							keyEntryFor={keyEntryFor}
							startSignInFor={pickerSignIn}
							notice={pickerNotice}
							// The same condition `handlePickerCancel` branches on, read
							// where it is decided rather than guessed on the screen: with no
							// session behind the picker, esc exits namzu and the footer says
							// so instead of offering a cancel nobody will see.
							cancelExits={!session?.hasProvider}
						/>
					) : (
						<>
							{/* Keep the inline viewport minimal: finalized history flows into native
						    scrollback, while activity and input follow the visible tail directly.
						    A viewport-height blank box here creates dead space and makes resize
						    depend on an estimate of rows Ink has already rendered. */}
							{shellShown &&
							agentSurface === null &&
							!readingScreen &&
							!scrollOpen &&
							jobSurface === null &&
							scheduleReviewPrompt === null ? (
								<ShellRunning view={shellShown} replyRunning={abortRef.current !== null} />
							) : null}
							{/* Messages typed while a reply runs sit directly above the working row,
						    as in other terminal agents: pending rows, the send-now hint, then `Working`. */}
							{pendingInputVisible ? (
								<PendingInputPanel
									pendingSteers={pendingInputItems}
									queued={queuedInputItems}
									columns={Math.max(2, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									rows={terminal.rows}
									working={abortRef.current !== null}
									held={queuePause}
								/>
							) : null}
							<SecretPrompt secret={secret} columns={(terminal.columns ?? 80) - SCREEN_MARGIN} />
							<AsideQuestionPanel
								aside={aside}
								hidden={
									[permission, questionDialog, planPrompt, saveSkillPrompt, textPrompt].some(
										Boolean,
									) ||
									childSurfaceOpen ||
									sideChatActive ||
									// The earlier rows and the search line read these keys themselves.
									scrollOpen ||
									fullscreenSearching ||
									scheduleReviewPrompt !== null ||
									choicePicker !== null ||
									copyPicker !== null ||
									conversationMutation !== null ||
									externalEditorRequest !== null ||
									// An agent's transcript takes what is sent to it.
									viewingAgent !== undefined
								}
								columns={Math.max(2, (terminal.columns ?? 80) - SCREEN_MARGIN)}
								submitRef={handleSubmitRef}
								accepts={() =>
									!goalCommandInFlightRef.current &&
									!exportingRef.current &&
									!conversationMutationRef.current
								}
							/>
							{agentSurface === null &&
							!readingScreen &&
							!scrollOpen &&
							jobSurface === null &&
							scheduleReviewPrompt === null ? (
								<LiveActivity
									compact={compactWork}
									{...(compacting || summarising
										? { activityLabel: COMPACTING_LABEL }
										: computerRunLabel(computerRun, computerPause)
											? { activityLabel: computerRunLabel(computerRun, computerPause) }
											: reviewLabel
												? { activityLabel: reviewLabel }
												: workingStepLabel
													? { activityLabel: workingStepLabel }
													: {})}
									activeTools={visibleActiveTools}
									working={state === 'thinking' || state === 'tool'}
									compacting={compacting}
									animate={
										stdout.isTTY === true &&
										permission === null &&
										textPrompt === null &&
										saveSkillPrompt === null &&
										planPrompt === null &&
										questionDialog === null &&
										scheduleReviewPrompt === null
									}
									thinking={thinking}
									thinkingEpoch={thinkingEpoch}
									{...(spinnerTip ? { tip: spinnerTip } : {})}
									{...(nextPlanned && !planInRegion ? { nextTask: nextTaskLine(nextPlanned) } : {})}
									{...(planInRegion ? { plan: liveTasks, planOpen: checklistOpen } : {})}
									{...(permission !== null ? { waitingFor: 'approval' as const } : {})}
									questionHeld={cardsHeld}
									waitNotice={providerWaitNotice}
									tokens={turnTokens}
									waitingForYou={
										cardsHeld ||
										choicePicker !== null ||
										permission !== null ||
										textPrompt !== null ||
										saveSkillPrompt !== null ||
										planPrompt !== null ||
										questionDialog !== null ||
										scheduleReviewPrompt !== null
									}
								/>
							) : null}
							{agentSurface === null &&
							!readingScreen &&
							!scrollOpen &&
							jobSurface === null &&
							permission === null &&
							scheduleReviewPrompt === null ? (
								<BackgroundAgentRows
									groups={backgroundGroups}
									waitLine={backgroundWaitText}
									glyph={CLOSING_GLYPH}
								/>
							) : null}
							{/* The step the plan is on, while its checklist is out of view.
						    A sibling of the activity rows, not a mode: the composer
						    below stays mounted and usable while it is up. */}
							{agentSurface === null &&
							!readingScreen &&
							!scrollOpen &&
							jobSurface === null &&
							permission === null &&
							scheduleReviewPrompt === null ? (
								<TaskList tasks={planInRegion ? [] : liveTasks} expanded={checklistOpen} />
							) : null}
							{cardsHeld && (inputHeld || sideInputHeld) && !readingScreen ? (
								<HeldCardLine />
							) : null}
							{/* Siblings, not a ternary. The overlay used to REPLACE the
						    composer, which unmounted it and destroyed whatever the
						    operator was part-way through typing — text, paste chips
						    and pasted images alike — on an event they did not
						    trigger. The composer now stays mounted and draws
						    nothing while the prompt is up, so its state survives a
						    decision it had nothing to do with. */}
							{permission && !readingScreen ? (
								<PermissionOverlay
									toolCalls={permission.toolCalls}
									review={permission.review}
									summary={permission.summary}
									detailsOpen={permissionDetailsOpen}
									reviewOffset={permissionReviewOffset}
									choice={permissionChoice}
									{...(permissionCount ? { count: permissionCount } : {})}
									{...(permissionSourceLabel ? { from: permissionSourceLabel } : {})}
									{...(permissionTeammate ? { teammate: permissionTeammate.name } : {})}
									{...(permissionReason !== null ? { reason: permissionReason } : {})}
									ruleDraft={permissionRule}
									endsTurn={endsTurnOnNo(permission)}
									cwd={ctx.cwd}
									{...(fullscreen?.regions ? { onChoose: clickPermissionAnswer } : {})}
									columns={terminal.columns}
									rows={terminal.rows}
									batchOnly={permission.batchOnly === true}
									mode={permissionMode}
									autoAvailable={autoAnswerAvailable()}
									{...(session?.allowForSession && session.commandArguments
										? {
												commandArguments: session.commandArguments,
												rememberWhere: displayPath(ctx.cwd, 28),
											}
										: {})}
									siteNotes={permission.siteNotes}
									withheld={permission.withheld}
									{...(permission.screenConsent === true
										? {
												screenConsent: {
													provider: session?.providerSummary ?? null,
												},
											}
										: {})}
								/>
							) : null}
							{saveSkillPrompt &&
							permission === null &&
							scheduleReviewPrompt === null &&
							!readingScreen ? (
								<SaveSkillOverlay
									key={saveSkillPrompt.request.markdown}
									request={saveSkillPrompt.request}
									cwd={ctx.cwd}
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									rows={terminal.rows}
									onAnswer={saveSkillPrompt.resolve}
								/>
							) : null}
							{/* The plan and question cards stay mounted behind a card that takes their
						    place, so what was typed and picked on them is still there afterwards. */}
							{planPrompt ? (
								<PlanApprovalOverlay
									key={planPrompt.token}
									hidden={
										saveSkillPrompt !== null ||
										permission !== null ||
										scheduleReviewPrompt !== null ||
										readingScreen
									}
									request={planPrompt.request}
									revision={planPrompt.revision}
									{...(planPrompt.notice ? { notice: planPrompt.notice } : {})}
									onEdit={planPrompt.edit}
									editing={externalEditorRequest !== null}
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									rows={terminal.rows}
									onAnswer={planPrompt.resolve}
									onInterrupt={() => interruptTurn(true)}
								/>
							) : null}
							{questionDialog ? (
								<QuestionDialog
									key={questionDialog.token}
									hidden={
										planPrompt !== null ||
										saveSkillPrompt !== null ||
										permission !== null ||
										scheduleReviewPrompt !== null ||
										readingScreen
									}
									question={questionDialog.question}
									released={questionDialog.released === true}
									onKeepWords={keepQuestionWords}
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									onAnswer={finishQuestionDialog}
								/>
							) : null}
							{scheduleReviewPrompt && permission === null && !readingScreen ? (
								<ScheduleReviewOverlay
									key={scheduleReviewPrompt.token}
									request={scheduleReviewPrompt.request}
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									rows={Math.max(1, (terminal.rows ?? 24) - 2)}
									onAnswer={scheduleReviewPrompt.resolve}
								/>
							) : null}
							{textPrompt ? (
								<TextPrompt
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									key={textPrompt.token}
									{...(textPrompt.kind === 'preset'
										? {
												multiline: true,
												validate: presetProblem,
												submitHint:
													textPrompt.preset?.slot !== undefined
														? 'enter review changes'
														: 'enter choose slot',
											}
										: {})}
									title={textPrompt.title}
									placeholder={textPrompt.placeholder}
									initialValue={textPrompt.initialValue}
									emptyNotice={textPrompt.emptyNotice}
									mask={textPrompt.mask === true}
									allowEmpty={textPrompt.allowEmpty === true}
									hidden={permission !== null || scheduleReviewPrompt !== null || childSurfaceOpen}
									onSubmit={submitTextPrompt}
									onCancel={cancelTextPrompt}
								/>
							) : permission === null &&
								scheduleReviewPrompt === null &&
								!childSurfaceOpen &&
								choicePicker?.kind === 'reasoning-effort' &&
								effortSlider ? (
								<EffortSlider
									title={choicePicker.title}
									notice={choicePicker.notice}
									options={choicePicker.options}
									selected={selectedChoice}
									layout={effortSlider}
									saves={choicePicker.saves === true}
									columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
								/>
							) : permission === null &&
								scheduleReviewPrompt === null &&
								!childSurfaceOpen &&
								choicePicker ? (
								choicePicker.kind === 'plugin-screen' ? (
									pluginScreen ? (
										<PluginScreen
											state={pluginScreen}
											columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
										/>
									) : null
								) : choicePicker.kind === 'footer-setup' ? (
									<FooterSetupPanel
										state={choicePicker.setup}
										facts={choicePicker.setup.surface === 'title' ? titleFacts : footerFacts}
										preview={(parts, width) =>
											choicePicker.setup.surface === 'status'
												? joinFitting(
														parts.map((part) => part.text),
														width,
													)
												: titleFromItems(
														parts.map((part) =>
															part.id === 'activity' ? { activity: true } : part.text,
														),
														IDLE_TITLE_GLYPH,
													)
										}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'config-screen' ? (
									<ConfigScreen
										rows={configRowsNow.rows}
										{...(configRowsNow.problem ? { problem: configRowsNow.problem } : {})}
										notice={configNotice}
										screen={choicePicker.screen}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'hook-review' ? (
									<EntryReview cwd={ctx.cwd} entry={choicePicker.entry} position={1} total={1} />
								) : choicePicker.kind === 'hooks-list' ? (
									<HooksPanel
										state={choicePicker.list}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'keymap-capture' ? (
									<KeymapCapture
										picker={choicePicker}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'warnings' ? (
									<WarningsPanel
										view={choicePicker.view}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'presets' ? (
									<PresetsPanel
										presets={choicePicker.presets}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									/>
								) : choicePicker.kind === 'schedule-screen' ? (
									scheduleScreen ? (
										<ScheduleScreen
											state={scheduleScreen}
											columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
											{...(scheduleModelName() ? { model: scheduleModelName() } : {})}
										/>
									) : null
								) : choicePicker.kind === 'skills-manager' ? (
									skillsManager ? (
										<SkillsManager
											state={skillsManager}
											columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
										/>
									) : null
								) : (
									<ChoicePicker
										busy={'busy' in choicePicker && choicePicker.busy === true}
										columns={Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)}
										title={choicePicker.title}
										notice={
											// Said only while a request is being answered; the panel outlasts the reply.
											choicePicker.kind === 'model-live' && state !== 'idle'
												? `Used from the next request; the one being answered now keeps its model. ${choicePicker.notice}`
												: choicePicker.notice
										}
										{...(choicePicker.kind === 'denied-calls'
											? { subtitle: choicePicker.subtitle }
											: {})}
										{...(choicePicker.kind === 'preset-slot' && choicePicker.subtitle
											? { subtitle: choicePicker.subtitle }
											: {})}
										{...(choicePicker.kind === 'preset-confirm' ||
										choicePicker.kind === 'keymap-conflict'
											? { body: choicePicker.body }
											: {})}
										{...(choicePicker.kind === 'keymap' ? { subtitle: choicePicker.subtitle } : {})}
										{...(choicePicker.kind === 'panel' && choicePicker.panel.hints
											? { hints: choicePicker.panel.hints }
											: {})}
										{...(choicePicker.kind === 'keymap-action' ||
										choicePicker.kind === 'keymap-replace'
											? { subtitle: choicePicker.subtitle, body: choicePicker.body }
											: {})}
										{...(choicePicker.kind === 'reasoning-effort' && choicePicker.saves
											? { hints: EFFORT_LIST_HINTS }
											: {})}
										{...(choicePicker.kind === 'model-live' && choicePicker.saves
											? {
													hints: modelPanelHints(
														choicePicker.searching === true ||
															choiceQuery !== '' ||
															choicePicker.loading !== undefined,
													),
												}
											: {})}
										{...(choicePicker.kind === 'model-live' && choicePicker.loading !== undefined
											? { loading: choicePicker.loading }
											: {})}
										{...(choicePicker.kind === 'workflow-runs'
											? {
													subtitle: choicePicker.subtitle,
													hints: workflowRunsHints(workflowPickerCanStop, workflowPickerCanResume),
												}
											: {})}
										{...(choicePicker.kind === 'peers-network' && choicePicker.body
											? { body: choicePicker.body }
											: {})}
										{...(choicePicker.kind === 'leave' ||
										choicePicker.kind === 'archive-conversation'
											? { body: stoppedByExit().lines }
											: {})}
										{...(choicePicker.kind === 'account' ? { hints: ACCOUNT_PICKER_HINTS } : {})}
										options={filterChoiceOptions(choicePicker.options, choiceQuery)}
										describeSelected={
											choicePicker.kind === 'peers-network' || choicePicker.kind === 'denied-calls'
										}
										query={choicePickerSearchable(choicePicker) ? choiceQuery : undefined}
										selected={selectedChoice}
										windowSize={
											choicePicker.kind === 'command' || choicePicker.kind === 'theme'
												? choicePicker.windowSize
												: undefined
										}
										{...(choicePicker.kind === 'theme' && terminal.rows >= 26
											? {
													extra: <ThemeSample width={Math.max(10, (terminal.columns ?? 80) - 6)} />,
												}
											: {})}
									/>
								)
							) : permission === null &&
								scheduleReviewPrompt === null &&
								!childSurfaceOpen &&
								copyPicker ? (
								<CopyPicker targets={copyPicker.targets} selected={selectedCopy} />
							) : null}
							{scrollOpen && permission === null && scheduleReviewPrompt === null ? (
								<TranscriptScrollView
									messages={finalized}
									pending={messages.find((m) => m.pending) ?? null}
									pendingAt={pendingAt}
									height={Math.max(3, terminal.rows - SCROLL_VIEW_RESERVED_ROWS)}
									columns={Math.max(4, terminal.columns - SCREEN_MARGIN)}
									onClose={() => setScrollOpen(false)}
								/>
							) : null}
							{viewingAgent &&
							agentSurface?.kind === 'transcript' &&
							!cardOwnsKeys &&
							permission === null &&
							choicePicker === null ? (
								<AgentView
									agent={viewingAgent}
									tailOffset={agentSurface.tailOffset}
									pageRows={viewPageRows}
									terminalColumns={Math.max(1, terminal.columns - SCREEN_MARGIN)}
									notice={viewNotice}
									{...(teamRail?.members.has(viewingAgent.viewId)
										? {
												teammate: {
													name: teamRail.members.get(viewingAgent.viewId)?.name ?? '',
													colorOf: (name: string) => session?.team?.colorOf?.(name),
													hint: teamViewEscHint(teamRail.members.get(viewingAgent.viewId)?.state),
													taskNumberOf: (subject: string) => {
														const mine = teamSnap.tasks.find((task) => task.subject === subject)
														return mine ? taskNumbers(teamSnap.tasks).get(mine.id) : undefined
													},
													...teammateWaiting(teamRail.members.get(viewingAgent.viewId)),
												},
											}
										: {})}
								/>
							) : null}
							{workflowDetailOpen && agentSurface?.kind === 'cockpit' ? (
								// In place of the message box and the status line, under the conversation.
								<Box height={detailRows} flexShrink={0} flexDirection="column" overflowY="hidden">
									<AgentCockpit
										agents={subagents}
										runs={workflowRuns}
										selectedPhaseId={agentSurface.selectedPhaseId}
										selectedId={agentSurface.selectedId}
										focus={agentSurface.focus}
										terminalRows={terminal.rows}
										terminalColumns={terminal.columns}
										height={detailRows}
									/>
								</Box>
							) : null}
							<Box ref={composerBoxRef} flexDirection="column" flexShrink={0}>
								{sideChat && (
									<SideChatPanel
										state={sideChat}
										columns={Math.max(1, terminal.columns - SCREEN_MARGIN)}
										rows={Math.max(2, Math.floor(terminal.rows / 3))}
										active={sideChatActive}
										onSend={(text) => void sideChatRef.current?.send(text)}
										onClose={closeSideChat}
										inputHeldRef={sideInputHeldRef}
										onInputHeldChange={setSideInputHeld}
									/>
								)}
								<ComposerFrame
									above={
										<UpdateNoticeRow
											notice={updateNotice}
											columns={Math.max(2, (terminal.columns ?? 80) - SCREEN_MARGIN)}
											critical={noticeIsCritical}
										/>
									}
									columns={Math.max(2, (terminal.columns ?? 80) - SCREEN_MARGIN)}
									working={
										state === 'thinking' || state === 'tool' || visibleActiveTools.length > 0
									}
									{...(hypermode ? { mode: HYPERMODE } : {})}
									{...(fullscreen?.regions ? { onModeClick: footerClicks.effort } : {})}
									shell={composerShell}
									activation={hypermodeActivation}
									animate={externalEditorRequest === null}
									focus={
										(phase === 'ready' || startingUp) &&
										state !== 'awaiting-permission' &&
										!compacting &&
										externalEditorRequest === null &&
										conversationMutation === null &&
										textPrompt === null &&
										choicePicker === null &&
										copyPicker === null &&
										saveSkillPrompt === null &&
										planPrompt === null &&
										questionDialog === null &&
										scheduleReviewPrompt === null &&
										!scrollOpen &&
										!childSurfaceOpen
									}
									hidden={
										sideChatActive ||
										permission !== null ||
										saveSkillPrompt !== null ||
										planPrompt !== null ||
										questionDialog !== null ||
										scheduleReviewPrompt !== null ||
										textPrompt !== null ||
										choicePicker !== null ||
										copyPicker !== null ||
										childSurfaceOpen
									}
								>
									<Composer
										pictures={pictures}
										attachmentFloor={attachmentFloor}
										{...(viewingAgent
											? teamRail?.members.has(viewingAgent.viewId)
												? {
														placeholder: 'Message this teammate',
														badge: {
															text: teamPromptBadge(
																teamRail.members.get(viewingAgent.viewId)?.name ?? '',
															),
															color: teamRail.members.get(viewingAgent.viewId)?.color ?? 'cyan',
														},
													}
												: {
														placeholder: `Message @${[...viewingAgent.agentId].slice(0, 20).join('')}…`,
													}
											: examplePrompts &&
													history.length === 0 &&
													!messages.some((message) => message.role === 'user')
												? {
														placeholder: examplePlaceholder(exampleFile, exampleSeedRef.current),
													}
												: promptSuggestion !== undefined
													? { promptSuggestion }
													: {})}
										mayReadImage={imageReadPolicy}
										reasoningEffortLevels={session?.reasoningEffortLevels}
										onCycleMode={cyclePermissionMode}
										emoji={ctx.tui?.emojiCompletion !== false}
										clipboardPasteRef={clipboardPasteRef}
										pendingPaste={rightPaste}
										disabled={
											readingScreen ||
											fullscreenSearching ||
											scrollOpen ||
											jobSurface !== null ||
											(phase !== 'ready' && !startingUp) ||
											state === 'awaiting-permission' ||
											compacting ||
											conversationMutation !== null ||
											externalEditorRequest !== null ||
											railFocus !== null ||
											childSurfaceOpen
										}
										hidden={
											// The panel is not drawn over an agent's view, which keeps its box.
											(aside.expanded && viewingAgent === undefined) ||
											!!secret.waiting ||
											sideChatActive ||
											permission !== null ||
											saveSkillPrompt !== null ||
											planPrompt !== null ||
											questionDialog !== null ||
											scheduleReviewPrompt !== null ||
											textPrompt !== null ||
											choicePicker !== null ||
											copyPicker !== null ||
											childSurfaceOpen
										}
										// A turn is running, so Esc is the interrupt and not
										// the composer's clear.
										commandRunning={shellRunning}
										takesEscapeRef={composerTakesEscapeRef}
										shortcutsOpenRef={composerShortcutsOpenRef}
										questionMarkRef={composerQuestionMarkRef}
										escapeInterrupts={
											(!compacting &&
												(state === 'thinking' ||
													state === 'tool' ||
													pendingModelSwitchRef.current !== null)) ||
											(handoffPark !== null && state === 'idle')
										}
										onSubmit={handleSubmit}
										onNotice={(text) => pushMessage('system', text)}
										onFooterNotice={notices.add}
										onFooterNoticeRemove={notices.remove}
										onClearedDraft={(text) => setHistory((prev) => [...prev, text])}
										clearDraftRef={clearComposerRef}
										inputHeldRef={inputHeldRef}
										onInputHeldChange={setInputHeld}
										onStepReasoningEffort={stepReasoningEffort}
										onExternalEdit={requestExternalEditor}
										onToggleThinking={toggleThinking}
										onEditPrevious={openPromptEditor}
										draftToRestore={composerDraft}
										onDraftRestored={(token) =>
											setComposerDraft((draft) => (draft?.token === token ? null : draft))
										}
										onDraftPresenceChange={setComposerHasDraft}
										onDraftContent={onDraftContent}
										onShellModeChange={onShellModeChange}
										editorMode={editorMode}
										onVimModeChange={setVimIndicator}
										onHistorySearchChange={setComposerSearching}
										onOpenAgentPanel={focusAgentRail}
										// `←` never opens the workflow view: the agents are the task rows.
										onOpenAgents={() => {
											if (!enterAgentRail()) {
												notices.add({
													key: 'agents-none',
													text: 'No agents or background tasks to open',
													priority: 'immediate',
													timeoutMs: 2000,
												})
											}
										}}
										replyRunning={replyRunningNow}
										leftArrowOpensAgents={ctx.tui?.leftArrowOpensAgents !== false}
										screenName={ctx.tui?.workspacesScreen === 'sidebar' ? 'workspaces' : 'agents'}
										onOpenWorkspaces={
											onOpenWorkspaces
												? () => {
														// From now on the record carries the agents list for the host to draw.
														if (!hostOpenedRef.current) {
															hostOpenedRef.current = true
															setHostOpened(true)
														}
														void onOpenWorkspaces().then((opened) => {
															if (!opened) {
																notices.add({
																	key: 'workspaces-unavailable',
																	text: 'Workspaces cannot open in this terminal',
																	priority: 'immediate',
																	timeoutMs: 3000,
																})
															}
														})
													}
												: undefined
										}
										onScrollTranscript={() =>
											fullscreenControl.current
												? fullscreenControl.current.scroll('page-up')
												: setScrollOpen(true)
										}
										onRecallQueued={aside.expandOr(recallQueuedPrompt)}
										queuedHintCount={queuedHintCount}
										queuedEdit={{
											available:
												takenBackIntoBox(queued).length > 0 ||
												pendingSteers.some((input) => isRecallableHumanPrompt(input.prompt)),
											onTakeAll: takeAllPending,
										}}
										onSendNow={sendPendingNow}
										onBackgroundCommand={backgroundRunningCommand}
										onStopAllAgents={requestStopAllAgents}
										railFocused={railFocus !== null}
										keyTaken={sidePane.takes}
										onPane={sidePane.request}
										userCommands={userCommands}
										commandUses={commandUses}
										slashServers={session?.mcpConnected.map(({ name }) => name) ?? []}
										toolServerNames={toolServerNames}
										scheduleJobNames={() => scheduleRef.current?.jobNames() ?? []}
										loadModelArguments={loadModelArguments}
										builtins={listedCommands(hostCommands, slashCtx).map((command) => ({
											...command,
											description: command.unavailable?.(slashCtx) ?? command.description,
										}))}
										mentionCandidates={mentionCandidates}
										onMentionOpen={openMention}
										{...(palDefinitionRef.current ? {} : { listPaths })}
										mentionExtras={mentionSources.extras}
										history={composerHistory}
										{...(composerTriggers ? { triggers: composerTriggers } : {})}
										turnActive={!compacting && (state === 'thinking' || state === 'tool')}
									/>
								</ComposerFrame>
							</Box>
						</>
					)}
					{/* Directly below the message frame's bottom border (or, when that
				    frame is hidden by a full-screen surface below, directly below
				    where it would be) —
				    Every panel that can follow (the agent rail, the cockpit, a child
				    transcript, the detailed transcript) renders after this line, not
				    before it. */}
					{/* The trust screen already names the folder and its own keys; a footer
				    under it would print the same path and advertise a cycle key that
				    does nothing before the folder is trusted. */}
					{phase === 'trust' ||
					phase === 'review' ||
					readingScreen ||
					workflowDetailOpen ||
					!showComposerSurface ||
					footerRows === undefined ? null : (
						<StatusLineRows text={footerRows} padding={ctx.statusLine?.padding ?? 0} />
					)}
					{/* The always-visible mark of a running extension: no setting hides it, and it is
				    drawn whatever panel is open, except on the trust screen that precedes any run. */}
					{phase === 'trust' || phase === 'review' ? null : (
						<ExtensionIndicatorRow marks={extensionMarks} />
					)}
					{/* The detailed transcript carries its own key line; the mode footer above
				    its box was a stale row from the composer it replaced. */}
					{phase === 'trust' ||
					phase === 'review' ||
					readingScreen ||
					workflowDetailOpen ||
					(dialogShowing && !exitHint && !noticeIsImmediate) ? null : (
						<StatusBar
							provider={session?.providerSummary ?? null}
							model={withAccountLabel(
								autoActive && ctx.routing && !palDefinitionRef.current
									? autoModelLabel(session?.autoRoute)
									: (session?.modelSummary ?? null),
								session?.providerSummary ?? null,
								session?.account?.label,
							)}
							effort={reasoningEffort}
							fast={fastMode}
							goal={statusGoal}
							state={shellRunning && state === 'idle' ? 'tool' : state}
							hint={statusHint}
							hintDim={exitHint !== null}
							notice={
								currentNotice && (noticeIsImmediate || !boxOwnsKeys)
									? {
											text: currentNotice.text,
											...(currentNotice.tone ? { tone: currentNotice.tone } : {}),
										}
									: null
							}
							dialogOpen={boxOwnsKeys}
							escTaken={paneHasKeys}
							{...(vimIndicator && showComposerSurface && !boxOwnsKeys
								? { vimMode: vimIndicator.mode }
								: {})}
							{...(fullscreen?.regions ? { onClickItem: footerClicks } : {})}
							permissionMode={displayedPermissionMode}
							canCycleMode
							sandboxShell={sandboxShell}
							composerMounted={showComposerSurface}
							restingHint={ctx.statusLine === undefined && !statusItems?.length}
							shellCount={showComposerSurface && !childSurfaceOpen ? runningShellCount : 0}
							monitorCount={showComposerSurface && !childSurfaceOpen ? runningMonitorCount : 0}
							joinRequests={joinRequestCount}
							pr={prStatus}
							warnings={sessionWarnings.length}
							hyperlinks={hyperlinks}
							// `←` is offered only where it does something: no workspaces screen to open, and a reply
							// running (its second press moves into the rows). `↓` always does.
							agentCount={leftOffersAgents || leftOpensAgentsScreen ? runningAgentCount : 0}
							workflowCount={leftOffersAgents || leftOpensAgentsScreen ? runningWorkflowCount : 0}
							offerAgentsScreen={leftOpensAgentsScreen}
							canManage={
								footerKeysLive &&
								!paneHasKeys &&
								railFocus === null &&
								(runningShellCount > 0 || railHasRows)
							}
							shellsSelected={railFocus === SHELLS_FOCUS}
							{...(tasks.length > 0 && showComposerSurface && !childSurfaceOpen
								? { tasksOpen: checklistOpen }
								: {})}
							{...(railHintText !== undefined ? { railHint: railHintText } : {})}
						/>
					)}
					{/* The parent's commentary, between the footer line and the rail:
				    below the footer like every other panel, and above the rail's
				    border so it reads as the turn talking rather than as chrome the
				    panel drew. Not conditioned on the rail having rows — between two
				    phases there are none, and that is exactly when a line saying what
				    comes next is worth the row. It draws nothing when there is no
				    commentary. */}
					{showComposerSurface &&
					permission === null &&
					agentSurface === null &&
					!readingScreen &&
					!scrollOpen &&
					jobSurface === null &&
					scheduleReviewPrompt === null ? (
						<AgentNarrationBand lines={narration} />
					) : null}
					{showComposerSurface &&
					(agentSurface === null || viewingAgent !== undefined) &&
					!readingScreen &&
					!scrollOpen &&
					jobSurface === null &&
					scheduleReviewPrompt === null &&
					(liveSubagents.length > 0 ||
						liveWorkflows.length > 0 ||
						(teamRail?.plan.folded ?? 0) > 0 ||
						viewingAgent !== undefined) ? (
						// The active agents remain in memory while the schedule review
						// owns the available rows; the panel returns after the decision.
						<AgentTaskPanel
							agents={liveSubagents}
							{...(teamRail ? { team: teamRail } : {})}
							workflows={liveWorkflows}
							terminalRows={terminal.rows}
							terminalColumns={terminal.columns}
							compact={permission !== null}
							viewingId={viewingAgent?.viewId ?? null}
							// While a permission dialog owns the keys the rows are drawn compact and are not
							// click targets: a click must not queue a view that opens once the dialog resolves.
							{...(permission === null ? { onActivateRow: outsidePane(activateRailRow) } : {})}
							{...(railFocus !== null && railFocus !== SHELLS_FOCUS
								? {
										selectedIndex:
											railFocus === 'main'
												? 0
												: railFocus === TEAM_IDLE_FOLD_FOCUS
													? liveSubagents.length +
														(railShowsMain(liveSubagents.length + foldRows, viewingAgent?.viewId)
															? 1
															: 0)
													: railFocus.startsWith('workflow:')
														? liveSubagents.length +
															(railShowsMain(liveSubagents.length + foldRows, viewingAgent?.viewId)
																? 1
																: 0) +
															(teamRail !== undefined && teamRail.plan.folded > 0 ? 1 : 0) +
															Math.max(
																0,
																liveWorkflows.findIndex((flow) => flow.focusId === railFocus),
															)
														: liveSubagents.findIndex((agent) => agent.viewId === railFocus) +
															(railShowsMain(liveSubagents.length + foldRows, viewingAgent?.viewId)
																? 1
																: 0),
									}
								: {})}
						/>
					) : showComposerSurface &&
						!cardOwnsKeys &&
						permission === null &&
						scheduleReviewPrompt === null &&
						agentSurface?.kind === 'transcript' &&
						selectedSubagent &&
						viewingAgent === undefined ? (
						<AgentTranscript
							agent={selectedSubagent}
							tailOffset={agentSurface.tailOffset}
							terminalRows={terminal.rows}
							terminalColumns={terminal.columns}
							escapeTo={agentSurface.fromRail ? 'back' : 'agents'}
						/>
					) : null}
					{transcriptScreen && fullscreen ? (
						<DetailedScreen
							pictures={pictures}
							messages={finalized}
							pending={messages.find((m) => m.pending) ?? null}
							pendingAt={pendingAt}
							columns={Math.max(4, terminal.columns - SCREEN_MARGIN)}
							maxRows={Math.max(3, terminal.rows - 2)}
							dialogWaiting={
								cardsHeld ||
								permission !== null ||
								saveSkillPrompt !== null ||
								planPrompt !== null ||
								questionDialog !== null ||
								scheduleReviewPrompt !== null
							}
							subscribeWheel={fullscreen.subscribeWheel}
							{...(fullscreen.subscribePointer
								? { subscribePointer: fullscreen.subscribePointer, copy: copyFullscreenSelection }
								: {})}
							copyOnSelect={fullscreen.copyOnSelect !== false}
							links={fullscreenLinks}
							hyperlinks={hyperlinks}
							onNote={showPointerNote}
							{...(fullscreen.wheelRows !== undefined ? { wheelRows: fullscreen.wheelRows } : {})}
							{...(fullscreen.wheelAccel !== undefined
								? { wheelAccel: fullscreen.wheelAccel }
								: {})}
							onOpenInEditor={(all) => {
								// The whole conversation, as the screen shows it, in the editor; what is saved there is not read back.
								void requestExternalEditor(transcriptPlainText(all), 'v').then(
									() => undefined,
									(error) =>
										showPointerNote({
											text: explainFailure(error, 'Could not open the editor.'),
											ok: false,
										}),
								)
							}}
							onClose={() => setTranscriptScreen(false)}
						/>
					) : transcriptScreen ? (
						<TranscriptScreen
							messages={finalized}
							pending={messages.find((m) => m.pending) ?? null}
							pendingAt={pendingAt}
							rows={terminal.rows}
							columns={terminal.columns}
							hyperlinks={hyperlinks}
							dialogWaiting={
								cardsHeld ||
								permission !== null ||
								saveSkillPrompt !== null ||
								planPrompt !== null ||
								questionDialog !== null ||
								scheduleReviewPrompt !== null
							}
							onClose={() => setTranscriptScreen(false)}
						/>
					) : null}
					{diffScreen && !transcriptScreen ? (
						<diffScreen.Screen
							initial={diffScreen.source}
							initialSet={diffScreen.set}
							{...(diffScreen.repositories ? { repositories: diffScreen.repositories } : {})}
							load={diffScreen.load}
							rows={terminal.rows}
							columns={Math.max(10, terminal.columns - SCREEN_MARGIN)}
							dialogWaiting={
								cardsHeld ||
								permission !== null ||
								saveSkillPrompt !== null ||
								planPrompt !== null ||
								questionDialog !== null ||
								scheduleReviewPrompt !== null
							}
							onClose={() => setDiffScreen(null)}
						/>
					) : null}
					{jobSurface && permission === null && scheduleReviewPrompt === null ? (
						<BackgroundJobsPanel
							entries={listedBackgroundRows(
								backgroundJobs,
								subagents,
								timerSnapshot,
								bgNow,
								jobSurface.detailKey,
							)}
							selectedKey={jobSurface.selectedKey}
							detailKey={jobSurface.detailKey}
							tailOffset={jobSurface.tailOffset}
							readJob={(id) => session?.readJob?.(id)}
							rows={terminal.rows}
							columns={Math.max(1, terminal.columns - SCREEN_MARGIN)}
							now={jobClock}
							busyJobId={jobSurface.busyJobId}
							notice={jobSurface.notice}
						/>
					) : null}
				</Box>
			</ViewportBound>
		</PointerRegionsContext.Provider>
	)
}
