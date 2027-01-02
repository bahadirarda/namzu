import {
	loadConfigWithProvenance,
	pendingProjectMcpServers,
	waitsForApproval,
} from '../config/load.js'
import { DEFAULT_SHOW_TURN_DURATION } from '../config/turn-duration-default.js'
import { type TurnGuards, resolveTurnGuards } from '../config/turn-guards.js'
import { resendPictures } from './pictures/store.js'
import { turnLimitCommands } from './turn-limits-settings.js'
/**
 * TUI root. Composes the banner, transcript, composer, status bar, and
 * the first-run provider picker overlay.
 *
 * Session lifecycle:
 *   1. Mount → probeAgentSession() (readPreferences + discoverProviders).
 *   2. If a current preferences file exists → createAgentSession(prefs, detected) → ready.
 *   3. With no preferences, reuse one signed-in installed-harness subscription
 *      directly, or ask between available subscriptions when there is a choice.
 *   4. Otherwise show <Picker/>. An explicit picker choice is persisted;
 *      automatic reuse is not mistaken for a durable operator preference.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
	type Account,
	type BackgroundJob,
	type CostInfo,
	type MemoryType,
	type Message,
	type MessageAttachment,
	type PeerAgentNode,
	type PluginModelSwitchInfo,
	type PushNotificationOutcome,
	type ReasoningEffort,
	type SessionGoal,
	SessionGoalActivation,
	type SessionId,
	type SessionTimer,
	type TurnId,
	type WakeBudget,
	asSessionId,
	createPushNotificationTool,
	createUserMessage,
	wakeBudgetFromEnv,
} from '@namzu/sdk'
import { type DOMElement, useApp, useStdout, useWindowSize } from 'ink'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { networkSettings } from '../integrations/network/policy.js'
import { type NetworkRuntime, createNetworkRuntime } from '../integrations/network/runtime.js'
import {
	type LivePeers,
	buildPeerTools,
	openLivePeers,
	peerMailMessage,
} from '../integrations/peers/runtime.js'
import { accountOnlyProviders } from '../integrations/providers/account-detected.js'
import type { DiffScreen } from './DiffScreen.js'
import {
	listedBackgroundRows,
	listedJobs,
	nextEvictionAt,
	runningBackgroundBreakdown,
	totalRunning,
} from './background-eviction.js'
import { isRowRunning } from './background-view.js'
import type { DiffSource } from './diff-body.js'
import { CLEAR_SCREEN, createResizeSettler } from './resize-settle.js'

import {
	pinTrustedProjectPath,
	resolveTrustedProjectContext,
} from '../config/trusted-project-context.js'
import { OPERATOR_SHELL_SOURCE } from '../context/runtime-message.js'
import type { Pal } from '../pals/store.js'
import type { PlanApprovalAnswer, PlanApprovalRequest } from '../plan/approval.js'

import { resolveComposerTriggers, withWorkflowKeywordSwitch } from '../config/composer-triggers.js'
import type { DecisionConfig } from '../config/schema.js'
import { hypermodeRefusal } from '../config/session-options.js'
import { deleteUserConfigValue, setUserConfigValue } from '../config/user-config.js'
import { accountForProvider } from '../integrations/accounts/binding.js'
import { hostAccountFacts } from '../integrations/accounts/host-facts.js'
import { openCliAccounts } from '../integrations/accounts/open.js'
import { startAutoUpdate } from '../integrations/auto-update/start.js'
import {
	type ClipboardCopier,
	type CopyHost,
	bypassKey,
	createClipboardCopier,
	describeCopy,
} from '../integrations/clipboard/copy.js'
import type { OpenRouterDecisionModel } from '../integrations/decision/openrouter.js'
import type { SetupDraft } from '../integrations/decision/setup.js'
import type { SubscriptionRouteId as DecisionSubscriptionRoute } from '../integrations/decision/subscription.js'
import type { PullRequestFilter, PullRequestLink } from '../integrations/github/pull-request.js'
import {
	type QuestionGate,
	createQuestionGate,
} from '../integrations/learning/generator-trigger.js'
import { watchProjectMcpApprovals } from '../integrations/mcp/live-project-approval.js'
import {
	PROGRESS_LOOK_MIN_GAP_MS,
	PROGRESS_LOOK_MS,
} from '../integrations/outstanding/progress-notices.js'
import { canSelectModel } from '../integrations/providers/access.js'
import {
	type ApiKeyLogoutTarget,
	type CodexBrowserLogin,
	type CodexDeviceLogin,
	type DetectedProvider,
	type Preferences,
	type ProviderChoice,
	type ProviderId,
	type SubscriptionLogin,
	type SubscriptionProviderId,
	readPreferences,
} from '../integrations/providers/index.js'
import {
	effortUnknownProblem,
	effortUnknownText,
} from '../integrations/providers/session-effort.js'
import { createTitleAttempts } from '../integrations/sessions/ai-title.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import {
	claimShellRecord,
	keepShellRecordWaiting,
	lastSentAt,
	passedShellRecordsNote,
	shellRecordPassed,
	shellRecordWaits,
	sortShellRecords,
	writeShellRecord,
} from '../integrations/sessions/pending-shell.js'
import type { SideChat, SideChatState } from '../integrations/sessions/side-question.js'
import {
	type CliSessions,
	ConversationIndexRefreshError,
	type ConversationOrder,
	type RecentConversation,
	activeConversationTurn,
	conversationLogPath,
	linkConversationToPullRequest,
	listArchived,
	listOtherFolders,
	listRecent,
	orderedAt,
	recordGeneratedTitle,
	titlesOf,
	unarchiveConversation,
} from '../integrations/sessions/store.js'
import type { SideModel } from '../integrations/small-model/side-model.js'
import { readSessionTreeCost } from '../integrations/spend/session-cost.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import type { SubagentActivity, SubagentNarrationLine } from '../integrations/subagents/activity.js'
import { readFolderGrants } from '../integrations/trust/folder-grants.js'
import { isTrusted } from '../integrations/trust/store.js'
import { completionNotice } from '../integrations/workflows/notice.js'
import {
	LARGE_WORKFLOW_NOTICE_KEY,
	LARGE_WORKFLOW_NOTICE_MS,
	LARGE_WORKFLOW_STATUS_NOTICE,
	largeRunNotice,
} from '../integrations/workflows/size.js'
import { type WorkflowRunView, isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { keptProgram } from '../keep/program.js'
import type { ManagedMemory } from '../memory/manage.js'
import { renderNoteNotSaved, renderTypedNoteResult } from '../memory/presentation.js'
import {
	AUTO_MODE_DEFAULT_NOTICE_BODY,
	AUTO_MODE_DEFAULT_NOTICE_TITLE,
	hasSeenAutoModeDefaultNotice,
	markAutoModeDefaultNoticeSeen,
} from '../permissions/consent.js'
import { createImageReadPolicy, readRefusal } from '../permissions/image-read.js'
import { type PermissionMode, nextCycleMode, permissionModeLabel } from '../permissions/mode.js'
import { sandboxRunsShellUnasked } from '../permissions/sandbox-shell.js'
import { type SessionAllow, allowsFor, gateTakes, sameAllow } from '../permissions/session-allow.js'
import { admissionBlocked } from '../rounds/gates.js'
import { RoundQueue } from '../rounds/queue.js'
import { RunningWorkHold } from '../rounds/running-work-hold.js'
import {
	type QueuePause,
	isRecallableHumanPrompt,
	isWaitingShellLine,
	mergeUndeliveredLiveInput,
} from '../rounds/types.js'
import { ORPHAN_NOTICE_PREFIX, WakeLedger } from '../rounds/wake-ledger.js'
import {
	SKILL_CREATOR_SKILL,
	type SaveSkillAnswer,
	type SaveSkillRequest,
	buildSaveSkillTool,
} from '../skills/save.js'
import { discoverSkills, loadSkillBody } from '../skills/store.js'
import { readSkillUsage, recordSkillUse } from '../skills/usage.js'
import { hooksOf } from '../skills/use-hooks.js'
import { withMcpSkillCommands } from '../user-commands/mcp-skill-commands.js'
import type { UserCommand } from '../user-commands/store.js'
import {
	type RailWorkflow,
	type TeamRail,
	agentWorkflows,
	cockpitEntryFocus,
	railAgents,
	railNextEviction,
	railWorkflows,
	runRailWorkflow,
	teamRailOf,
} from './AgentExplorer.js'
import type { ComposerDraft, ComposerSubmitMode, SubmitMeta, VimIndicator } from './Composer.js'
import {
	type PermissionAnswer,
	type PermissionChoice,
	permissionAnswers,
} from './PermissionOverlay.js'
import type { ScheduleReviewAnswer, ScheduleReviewRequest } from './ScheduleReviewOverlay.js'
import type { TaskListItem } from './TaskList.js'
import { messageCollapses } from './Transcript.js'
import type { AccountWizard } from './account-flow.js'
import { accountModelLists } from './account-model-lists.js'
import {
	stopAllRow,
	stopAllStep,
	stoppableBackgroundAgents,
	workStoppedByExit,
} from './agent-stop-all.js'
import {
	type BackgroundRunningCounts,
	settleLine,
	workflowNotice,
} from './agent-transcript-rows.js'
import type {
	AgentEvent,
	AgentSession,
	PermissionDecision,
	PermissionFn,
	PermissionRequest,
	QuestionAnswer,
	QuestionFn,
	ScreenPermissionFn,
	ScreenPermissionRequest,
	SessionScope,
	UserQuestion,
	probeAgentSession,
} from './agent.js'
import { pendingBackgroundAgents, stoppedByUserNote } from './background-agents.js'
import { CardGate } from './card-gate.js'
import { builtinCommandCatalogue } from './command-catalogue.js'
import type { CommandToolHost } from './command-tool.js'
import {
	COMMAND_USAGE_KEEP,
	type CommandUsageStore,
	commandUseCounts,
	withCommandUse,
} from './command-usage.js'
import type { ComputerRunState } from './computer-run-row.js'
import { createComputerRunSignal, osRunNotifier } from './computer-run-signal.js'
import {
	type ConfigHost,
	type ConfigRow,
	type ConfigScreenState,
	configRows,
} from './config-flow.js'
import { approvalIsDeliberate } from './consent-timing.js'
import { CONTEXT_NOTICE_KEY, contextMeter, contextNotice } from './context-meter.js'
import { type ReportedContext, shownContext } from './context-usage.js'
import { useConversationMoves } from './conversation-moves.js'
import type { LocalCandidate, LocalChoices } from './decision-local-flow.js'
import type { DecisionStep } from './decision-setup-flow.js'
import { createPrivacyLineGate } from './decision-subscription-flow.js'
import type { EditablePrompt } from './edit-prompts.js'
import type { EditorMode } from './editor-mode.js'
import type { TuiExitSummary } from './exit-summary.js'
import {
	ExternalEditorError,
	editDraftInExternalEditor,
	openFileInExternalEditor,
} from './external-editor.js'
import { type FastTier, speedViewFor } from './fast-mode.js'
import type { FolderSwitch, SessionPick } from './folder-switch.js'
import type { FullscreenControl } from './fullscreen/FullscreenTranscript.js'
import type { PointerReport, WheelAt, WheelDirection } from './fullscreen/mouse-wheel.js'
import type { HooksHost } from './hooks-flow.js'
import { answerBackground, choiceOf, otherWork, useKeptSession } from './kept-session.js'
import { startKeybindings } from './keybindings-watch.js'
import { ensureKeybindingsFile, keybindingsPath } from './keybindings.js'
import type { KeymapHost } from './keymap-flow.js'
import { type KeyEvent, setKeyOverrides } from './keymap.js'
import { choosesModel, launchMessageOf } from './launch-settings.js'
import { activateLink, createLinkFinder, realFileWorld, realLinkHost } from './links.js'
import { type SignInView, describeLoginOutcome, describeSignInCopy } from './login-prompt.js'
import { markdownHtml } from './markdown-html.js'
import { memoryCuratedRow } from './memory-curated-row.js'
import { isInFolder } from './mention-file.js'
import { AUTO_MODEL_LABEL } from './model-selection-intent.js'
import type { MonitorEventTracker } from './monitor-event-rows.js'
import { useReducedMotion } from './motion.js'
import { isRepeatedNotice } from './notices.js'
import type { PanelHost } from './panel.js'
import { autoResumeDelayMs, startAutoResume } from './pause-auto-resume.js'
import { type HeldInput, PENDING_INPUT_FILE, PendingInputStore } from './pending-input.js'
import {
	type TerminalPerCallReview,
	createTerminalPerCallReview,
	plainNo,
} from './per-call-review.js'
import { type AskCount, AskQueue } from './permission-asks.js'
import { displayPath, formatSize, homePath, plural } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import type { ProviderWaitNotice } from './plain-interruption.js'
import type { PluginScreenState, ScreenEffect, ScreenInputs } from './plugin-screen.js'
import { noPluginsReason } from './plugin-view.js'
import type { PointerRegions } from './pointer/regions.js'
import type { PresetHost } from './preset-flow.js'
import {
	type ResumeScope,
	filterConversations,
	onlyLinkedToPullRequest,
} from './resume-picker-state.js'
import type { RewindOption, RewindRow, RewindState } from './rewind.js'
import type { RuleDraft } from './rule-field.js'
import { type ScheduleIntegration, createScheduleIntegration } from './schedule/integration.js'
import {
	type ScreenActionResult,
	applyScreenValue,
	runScreenEffect,
} from './schedule/screen-actions.js'
import {
	type ScreenEffect as ScheduleScreenEffect,
	type ScheduleScreenState,
	openScreen as openScheduleScreenState,
	refreshScreen as refreshScheduleScreen,
	screenJob as scheduleScreenJob,
} from './schedule/screen.js'
import { SourceDeliveryView, sourceConversationBinding } from './schedule/source-deliveries.js'
import { SelfMendingPauseRow } from './self-mending-pause-row.js'
import type { ShellOutput } from './shell-cell.js'
import { createShellExpansionSlot } from './shell-expansion-slot.js'
import { useSidePane } from './side-pane/side-pane.js'
import type { ManagerState } from './skills-manager.js'
import { type StartupStage, createStartupInput, startupHandOff } from './startup-input.js'
import {
	CLOSING_GLYPH,
	CONTINUATION_GLYPH,
	type SystemLevel,
	systemRowStyle,
} from './system-rows.js'
import { type TaskOperation, applyTaskOperation } from './task-activity.js'
import {
	EMPTY_TEAM,
	TEAM_IDLE_FOLD_FOCUS,
	type TeamSnapshot,
	sameTeamSnapshot,
	teamChecklistItems,
} from './team-view.js'
import { saveTheme } from './theme-command.js'
import { THEME_CHOICES, type ThemeSetting } from './theme-palettes.js'
import {
	ThemeEpochContext,
	detectedBackground,
	savedThemeSetting,
	setThemePreview,
	shownTheme,
	useThemeSubscription,
} from './theme-store.js'
import type { TipHistoryStore } from './tip-history.js'
import { triggerContextTexts } from './triggers/context-text.js'
import { STEERED_NOT_APPLIED_REASON, notAppliedLine, transcriptTagLine } from './triggers/copy.js'
import type { TriggerContext } from './triggers/detect.js'
import {
	BUILTIN_TRIGGERS,
	type TriggerId,
	compileRegistry,
	triggerDefinition,
} from './triggers/registry.js'
import { useResumeSearch } from './use-resume-search.js'
import { useSpinnerTip } from './use-spinner-tip.js'
import { type SessionWarning, addWarning } from './warnings.js'

import type { BrowserControl } from '../browser/control.js'
import { renderCheckpoints, renderRestore, renderRestoreNote } from '../checkpoints/store.js'
import { noteFirstFrame } from '../first-frame.js'
import { startupMark, startupReady } from '../startup-record.js'
import { type AgentsFocus, hostSlot } from '../workspaces/signal.js'
import type { ShellRunningView } from './ShellRunning.js'
import { useAccounts } from './app-accounts.js'
import {
	finishedSteps,
	openCockpitFromCurrentRowsIn,
	replaceSubagentsIn,
	submitChildMessageIn,
	useAgentReceipts,
} from './app-agents.js'
import { watchAgentMessagesIn, watchJobsIn } from './app-arrivals.js'
import {
	askPlanApprovalIn,
	onPermissionIn,
	resolvePermissionIn,
	useQuestion,
	useScheduleReview,
} from './app-asks.js'
import {
	doForkIn,
	forkBeforePromptIn,
	openPromptEditorIn,
	rewindSummarizeIn,
	runRewindChoiceIn,
} from './app-branches.js'
import { applyChoiceSelectionIn, submitTextPromptIn } from './app-choices.js'
import {
	connectCommandScreens,
	controlToolServersIn,
	handleSubmitIn,
	openSideChatIn,
	runDoctorInSessionIn,
	showUsageLimitsIn,
} from './app-commands.js'
import {
	archiveCurrentConversationIn,
	doTitleIn,
	recordFeedbackIn,
	startGeneratedTitleIn,
} from './app-conversation.js'
import { useDecisionSetup } from './app-decision-setup.js'
import { useIdleWork } from './app-idle.js'
import { useAppKeys } from './app-keys.js'
import {
	askModelSwitchHooksIn,
	deferModelSelectionIn,
	openLiveModelPickerIn,
	selectModelIntentIn,
} from './app-models.js'
import { useModes } from './app-modes.js'
import { useTerminalNotices } from './app-notices.js'
import { useReplyRows } from './app-reply-rows.js'
import { pollSourceDeliveriesIn, useRounds } from './app-rounds.js'
import { appScreen } from './app-screen.js'
import {
	ensureSessionsIn,
	hydrateSessionIn,
	materializeConversationIn,
	openResumePickerIn,
	runProbeIn,
	showConversationAsItIsIn,
	showIfRunningIn,
	startFreshConversationIn,
	switchConversationIn,
} from './app-sessions.js'
import {
	continueAfterSignInIn,
	finishLoginFromPickerIn,
	handlePickerSubmitIn,
	handleTypedCredentialIn,
	hydrateFromPickerIn,
	removeStoredCredentialIn,
	startLoginFromPickerIn,
} from './app-sign-in.js'
import { offerSkillSuggestionIn, runPluginEffectIn, triggerFollowUpsIn } from './app-skills.js'
import {
	type AccountActions,
	type ActiveTurnInbox,
	type AgentSurface,
	type ChoicePickerState,
	type ConversationExportDestination,
	type ConversationMutation,
	type CopyPickerState,
	type DecisionSetupHost,
	type HandoffPark,
	type HumanQueuedPrompt,
	type JobSurface,
	type LifecyclePhase,
	type LiveInput,
	type PendingExternalEditor,
	type PendingModelSwitch,
	type PendingPermission,
	type PermissionModeSource,
	type QueuedPrompt,
	type ResumePrompt,
	type RunningTool,
	SHELLS_FOCUS,
	STOP_ALL_CONFIRM_KEY,
	type ScheduleValue,
	type ShellRecord,
	type StartupSubmit,
	type StreamState,
	type TextPromptState,
} from './app-state.js'
import { useStatusArea } from './app-status.js'
import { useTrust } from './app-trust.js'
import {
	abandonActiveTurnIn,
	applyEventIn,
	interruptTurnIn,
	interruptWithRowIn,
	resumeActiveTurnIn,
	runTurnIn,
	watchSignInIn,
} from './app-turn.js'
import {
	announceUnfinishedRunsIn,
	leaveWaitingMessagesIn,
	restoreWaitingMessagesIn,
	sendLaunchMessageIn,
	takeAllPendingIn,
} from './app-waiting.js'
import { boxLine, endsTurnOnNo, modelSwitchLabel, reviewSource } from './app-words.js'
import { useAsideQuestions } from './aside-questions.js'
import { type AttachmentRow, attachmentDirOf, attachmentRows } from './attachment-rows.js'
import type { QueuedHintCount } from './composer-hints.js'
import { EXIT_HINT_MS } from './exit-hint.js'
import { type FooterSetupState, footerItemText } from './footer-items.js'
import { toolServerStatus } from './mcp-control.js'
import {
	type MentionAccess,
	type MentionSources,
	NO_MENTION_SOURCES,
	listMentionableFiles,
	listPathEntries,
} from './mentions.js'
import { noteTurnEnded, noteTurnStarted } from './paint/live-paint.js'
import { highestAttachmentNumber } from './paste-chips.js'
import { projectConversation } from './project-conversation.js'
import { recapEnabled } from './recap-setting.js'
import { withSavedAgentRows } from './restored-rows.js'
import type { ReviewOptions } from './review-args.js'
import {
	createPendingPaste,
	rightClickPasteState,
	usePasteTerminal,
	useRightClickPaste,
} from './right-click-paste.js'
import { useSecretPrompt } from './secret-prompt.js'
import type { PersonShell } from './shell-snapshot.js'
import {
	type SessionSpend,
	type SlashContext,
	parseSlash,
	resolveSlashCommand,
} from './slashCommands.js'
import { useTerminalFocused } from './terminal-focus.js'
import { terminalSupportsHyperlinks } from './terminal-hyperlinks.js'
import { terminalProgressEnabled, terminalProgressSequence } from './terminal-progress.js'
import {
	setTerminalTitleSequence,
	terminalTitleEnabled,
	terminalTitleText,
	titleAnimates,
	underMultiplexer,
} from './terminal-title.js'
import { tokenColor } from './theme.js'
import { useTitleBlink, useTitleFrame } from './title-frame.js'
import type { ToolRow } from './tool-end-rows.js'
import type { McpControlVerb } from './tool-server-rows.js'
import type { TranscriptMessage, TuiContext } from './types.js'
import { updaterEventAmbient } from './update-notice.js'
import { useSelectionIndex } from './use-selection-index.js'
import { useSkillConnectors } from './use-skill-connectors.js'
import { useNotifications } from './useNotifications.js'
import { useReadSearchGroup } from './useReadSearchGroup.js'
import { wakeSettleMs } from './wake-settle.js'
import type { ChangeSet } from './workspace-diff.js'

/** How long `/exit` waits for the session to close before leaving anyway. */
const SESSION_CLOSE_ON_EXIT_MS = 5_000

export interface AppProps {
	readonly ctx: TuiContext
	readonly onExitSummary?: (summary: TuiExitSummary) => void
	/** Test seam for the clipboard: a copier, or the tools and platform one is built over. */
	readonly clipboard?: ClipboardCopier | CopyHost
	/**
	 * Test seam for the goal's wait on running work: the clock the ten minutes are
	 * counted on and the scheduler of the fallback look. The normal TUI uses
	 * `Date.now` and a one-second interval.
	 */
	readonly goalHold?: {
		readonly now: () => number
		readonly every: (look: () => void, ms: number) => () => void
	}
	/** Test/embedding seam; the normal TUI uses VISUAL/EDITOR on the host. */
	readonly externalEditor?: ExternalEditorAdapter
	/**
	 * Where the launcher finds how to leave on a termination signal
	 * (`termination.ts`): the App puts there "stop the running turn, then leave
	 * as `/exit` does". The conversation's lease is already given back by then.
	 */
	readonly terminationExit?: { current: (() => Promise<void> | void) | null }
	/**
	 * Where the launcher finds how to have the screen cleared and the whole
	 * transcript printed again. The workspaces screen needs it on every switch of
	 * the terminal between a mirror and the real screen, including when the
	 * width does not change and the App's own resize reset would not run.
	 */
	readonly repaint?: { current: (() => void) | null }
	/**
	 * Opens another session (`/new`, or `/resume` with `picker`) beside this one while its reply
	 * runs; false where that cannot be shown, and the command then waits for the reply.
	 */
	readonly onOpenSession?: (cwd: string, picker?: SessionPick) => Promise<boolean>
	/** Moves the session to another folder (`/cd`); absent where it cannot. */
	readonly folders?: FolderSwitch
	/** Filled with a redraw of the last frame, for coming back from Ctrl+Z in fullscreen. */
	readonly redraw?: { current: (() => void) | null }
	/** The person's own shell for their `!` lines; absent, they run in the model's shell. */
	readonly personShell?: PersonShell
	/**
	 * True when the default screen's writer (`paint/live-paint.ts`) is on the terminal: a resize
	 * redraws only the live region at the new width, and the rows already printed stay as the
	 * terminal reflowed them, so the transcript is not cleared and printed again.
	 */
	readonly paintsLiveRegion?: boolean
	/** True when the launcher runs this app on the process's own terminal: its title is this app's. */
	readonly ownsTerminal?: boolean
	/**
	 * Writes the tab title where the workspaces screen can hear of it. Without it the title goes
	 * straight to the terminal.
	 */
	readonly writeTitle?: (title: string) => void
	/**
	 * Present when the screen is drawn fullscreen: on the alternate screen, with
	 * the conversation scrolled by the app itself (see `fullscreen/`) instead of
	 * handed to the terminal's scrollback. The launcher owns the terminal modes
	 * and the pointer reports; this is how the wheel reaches the view.
	 */
	readonly fullscreen?: {
		readonly subscribeWheel: (
			listener: (direction: WheelDirection, at?: WheelAt) => void,
		) => () => void
		/** Left-button reports, present when the terminal was asked for drags (selecting text). */
		readonly subscribePointer?: (listener: (report: PointerReport) => void) => () => void
		/** Right-button presses, present while pointer reports are on. */
		readonly subscribeSecondary?: (listener: () => void) => () => void
		/** What answers a click or hover outside the transcript window; present with `subscribePointer`. */
		readonly regions?: PointerRegions
		/** Whether a selection is copied the moment the button is released; true when absent. */
		readonly copyOnSelect?: boolean
		/** Rows a slow wheel notch scrolls (`tui.wheelRows`); 3 when absent. */
		readonly wheelRows?: number
		/** Whether a fast run of notches speeds up (`tui.wheelAccel`); on when absent. */
		readonly wheelAccel?: boolean
	}
	/**
	 * Opens the workspaces screen: `←` on an empty composer. Absent where there is
	 * no workspaces screen to open (Windows, no terminal), which keeps `←` opening the
	 * agents cockpit. Resolves false when it could not be opened, and the cockpit opens instead.
	 */
	readonly onOpenWorkspaces?: (focus?: AgentsFocus) => Promise<boolean>
	/**
	 * Asked before a typed exit (`/exit`, ctrl+c or ctrl+d twice) ends the conversation; false keeps
	 * it, because the workspaces screen asked whether to hang up sessions that are mid-turn.
	 * A termination signal does not ask.
	 */
	readonly onConfirmExit?: () => Promise<boolean>
	/**
	 * Runs once the session is closed and just before Ink unmounts: gives the terminal back from
	 * the workspaces screen, so the last frame is drawn on the screen the shell will show.
	 */
	readonly beforeExit?: () => Promise<void>
	/**
	 * The launcher turns this on: an empty first prompt suggests an example
	 * (`Try "fix lint errors"`). Off by default so the many fixtures that wait
	 * for the plain placeholder keep waiting for it.
	 */
	readonly examplePrompts?: boolean
	/** The terminal draws pictures (see `pictures/support.ts`); the launcher says so. */
	readonly pictures?: boolean
	/** Where the queued-messages hint's count is kept; the launcher gives the user-level file. */
	readonly queuedHintCount?: QueuedHintCount
	/** Where spinner tips are remembered between launches; absent shows no tips (tests, embeds). */
	readonly tipHistory?: TipHistoryStore
	/** Where used commands are remembered, for the `/` menu's order; absent keeps the fixed order. */
	readonly commandUsage?: CommandUsageStore
	/**
	 * Turns on the decision-model offer after a model is picked and the connect flow behind it.
	 * The launcher passes `{}`; the fields are test seams. Absent, nothing is offered.
	 */
	readonly decisionSetup?: DecisionSetupHost
}

export type ExternalEditorAdapter = (request: {
	readonly seed: string
	/** A file to open in place instead of a draft; the answer is then empty. */
	readonly file?: string
	readonly cwd: string
	readonly signal: AbortSignal
	/** The key that opened the editor, as a person reads it. */
	readonly pressed?: string
}) => Promise<string>
/** How often an open `/schedule` screen reads the job files again. */
const SCHEDULE_SCREEN_REFRESH_MS = 2_000

/** The round vocabulary, fixed to the composer trigger ids this screen knows. */
/** How long the `@` file list just read is taken as current. */
const MENTION_LIST_FRESH_MS = 1_000

const defaultExternalEditor: ExternalEditorAdapter = async ({
	seed,
	file,
	cwd,
	signal,
	pressed,
}) => {
	const options = { cwd, signal, ...(pressed !== undefined ? { pressed } : {}) }
	if (file !== undefined) {
		await openFileInExternalEditor(file, options)
		return ''
	}
	return editDraftInExternalEditor(seed, options)
}

/**
 * The App, drawn inside the theme epoch: a theme change redraws this component,
 * and the epoch it hands down is what makes a memoised row repaint.
 */

/**
 * The window title and the progress indicator, written straight to the terminal: the frame may be
 * drawn on a stream of its own, and neither sequence moves the cursor (see the effects in App).
 */
function writeControlSequence(sequence: string): void {
	try {
		process.stdout.write(sequence)
	} catch {
		// The terminal is already gone; there is no title or indicator to set or clear.
	}
}

export function App(props: AppProps) {
	const epoch = useThemeSubscription()
	return (
		<ThemeEpochContext.Provider value={epoch}>
			<AppBody {...props} />
		</ThemeEpochContext.Provider>
	)
}

function AppBody({
	ctx: initialCtx,
	onExitSummary,
	clipboard: clipboardSeam,
	goalHold,
	externalEditor = defaultExternalEditor,
	terminationExit,
	repaint,
	redraw,
	folders,
	onOpenSession,
	personShell,
	paintsLiveRegion = false,
	ownsTerminal = false,
	writeTitle = (title: string) => writeControlSequence(setTerminalTitleSequence(title)),
	fullscreen,
	onOpenWorkspaces,
	onConfirmExit,
	beforeExit,
	examplePrompts = false,
	pictures = false,
	queuedHintCount,
	tipHistory,
	commandUsage,
	decisionSetup,
}: AppProps) {
	// Bind approval and every operation it admits to one real directory. A
	// lexical cwd may be a writable symlink; resolving it again after the gate
	// would let it be repointed from the approved project to another.
	const trustedCwdRef = useRef(pinTrustedProjectPath(initialCtx, initialCtx.cwd))
	const [ctx, setCtx] = useState(initialCtx)
	const ctxRef = useRef(initialCtx)
	// Set by `/overview`: this conversation coordinates the folder it is in and starts threads.
	const overviewRef = useRef(false)
	// A pasted image path is read unless a deny rule names it.
	const imageReadPolicy = useMemo(
		() =>
			createImageReadPolicy({
				rules: () => ctxRef.current.rules,
			}),
		[],
	)
	// What an `@` path in a message may read. A Pal's conversation reads nothing outside its folder.
	/** The folders `/add dir` added, read when a message is sent. */
	const addedFoldersRef = useRef<() => readonly string[]>(() => [])
	const mentionAccess = useCallback(
		(prompt: HumanQueuedPrompt): MentionAccess => ({
			outside: prompt.typed === true && !palDefinitionRef.current,
			...(prompt.notTyped ? { notTyped: prompt.notTyped } : {}),
			...(ctxRef.current.permissionSettings?.outsideRoot === 'refuse'
				? {
						refuseOutside: (path: string) =>
							addedFoldersRef.current().some((folder) => isInFolder(folder, path))
								? null
								: `${path} is outside the working folder and the added folders, and the setting permissions.outsideRoot is refuse, so only its path was sent. Add its folder with /add dir to attach it.`,
					}
				: {}),
			mayRead: (path) => readRefusal(path, ctxRef.current.rules),
		}),
		[],
	)
	const activateTrustedProject = useCallback((): TuiContext => {
		const resolved = resolveTrustedProjectContext(initialCtx, trustedCwdRef.current)
		ctxRef.current = resolved
		setCtx(resolved)
		return resolved
	}, [initialCtx])
	const { exit, waitUntilRenderFlush } = useApp()
	const { stdout, write: writeStdout } = useStdout()
	const clipboard = useMemo(
		() =>
			clipboardSeam && 'copy' in clipboardSeam
				? clipboardSeam
				: createClipboardCopier({ isTTY: stdout.isTTY, write: writeStdout }, clipboardSeam),
		[clipboardSeam, stdout.isTTY, writeStdout],
	)
	const terminal = useWindowSize()
	const fullscreenOn = fullscreen !== undefined
	const fullscreenControl = useRef<FullscreenControl | null>(null)
	// The search line owns the keyboard while it is open: the composer stands aside.
	const [fullscreenSearching, setFullscreenSearching] = useState(false)
	const pasteTerminal = usePasteTerminal({
		setting: ctx.tui?.rightClickPaste,
		fullscreen: fullscreenOn,
		reports: fullscreen?.subscribeSecondary !== undefined,
	})
	/** The message box's paste, set while it can take one. */
	const clipboardPasteRef = useRef<(() => void) | null>(null)
	const [rightPaste] = useState(createPendingPaste)
	useRightClickPaste({
		subscribe: fullscreen?.subscribeSecondary,
		on: rightClickPasteState(ctx.tui?.rightClickPaste, pasteTerminal).on,
		selected: () => fullscreenControl.current?.selected() === true,
		target: clipboardPasteRef,
		onPaste: () => sidePane.focus(false),
	})
	const copyFullscreenSelection = useCallback(
		async (text: string, markdown?: string) => {
			const outcome = await clipboard.copy(
				text,
				undefined,
				markdown === undefined ? undefined : { html: markdownHtml(markdown) },
			)
			return outcome ? describeCopy(outcome, bypassKey(process.env)) : null
		},
		[clipboard],
	)
	// Ink's line diff knows the screen only through its own last frame. After a
	// resize the terminal has moved things under it, so one empty frame goes out
	// once the size has stopped changing and the next frame is drawn whole. While
	// a drag keeps resizing, real frames keep being drawn: no black screen.
	const [fullscreenBlank, setFullscreenBlank] = useState(false)
	const fullscreenSizeRef = useRef(`${terminal.columns}x${terminal.rows}`)
	const clearScreenRef = useRef<() => void>(() => {})
	clearScreenRef.current = () => {
		if (stdout.isTTY) writeStdout(CLEAR_SCREEN)
	}
	const resizeSettler = useMemo(
		() => createResizeSettler(setFullscreenBlank, () => clearScreenRef.current()),
		[],
	)
	useEffect(() => () => resizeSettler.dispose(), [resizeSettler])
	useEffect(() => {
		const size = `${terminal.columns}x${terminal.rows}`
		if (!fullscreenOn || fullscreenSizeRef.current === size) return
		fullscreenSizeRef.current = size
		resizeSettler.resized()
	}, [terminal.columns, terminal.rows, fullscreenOn, resizeSettler])
	const hyperlinks = terminalSupportsHyperlinks(process.env, stdout.isTTY === true)
	/**
	 * The last assistant message id the turn reported, for `/feedback`.
	 *
	 * A ref rather than state: nothing renders it, and making it state would
	 * re-render the transcript on every delta — the exact cost the `pending`
	 * buffering two hundred lines down exists to avoid.
	 */
	const lastAssistantMessage = useRef<{
		messageId: string
		sessionId: SessionId
	} | null>(null)
	/**
	 * The latest assistant text available to `/copy`, with what proves it.
	 *
	 * Separate from `lastAssistantMessage`: feedback needs ids as soon as a
	 * streamed message exists, while copying must keep the previous finished
	 * answer until the current turn reaches a normal `done`. A budget stop,
	 * cancellation, guardrail or thrown error may leave partial text and must not
	 * silently promote it to a completed answer. A resumed session is different:
	 * the conversation store predates stop-reason persistence, so its last saved
	 * assistant row is usable but only described as persisted, never as normal.
	 */
	const lastCompletedOutputRef = useRef<{
		readonly text: string
		readonly provenance: 'normal-completion' | 'persisted'
	} | null>(null)
	const [messages, setMessages] = useState<readonly TranscriptMessage[]>([])
	/** Plain, copy-friendly rendering of the same retained transcript rows. */
	const [rawOutput, setRawOutput] = useState(false)
	/** The detailed transcript screen (Ctrl+O) is up in place of the composer. */
	const [transcriptScreen, setTranscriptScreen] = useState(false)
	/** ctrl+t in the resume list: the rows of the conversation being looked at. */
	const [resumePreview, setResumePreview] = useState<readonly TranscriptMessage[] | null>(null)
	/** The `/diff` screen, up in place of the composer like the detailed transcript. */
	const [diffScreen, setDiffScreen] = useState<{
		readonly source: DiffSource
		readonly set: ChangeSet
		readonly load: (source: DiffSource, signal?: AbortSignal) => Promise<ChangeSet>
		/** Loaded with the first `/diff`: a start has no use for the screen or what reads for it. */
		readonly Screen: typeof DiffScreen
		readonly repositories?: readonly { readonly name: string }[]
	} | null>(null)
	/** A screen the person is reading stands where the composer was. */
	const readingScreen = transcriptScreen || diffScreen !== null || resumePreview !== null
	/** The scrollable transcript, opened by paging up from the composer. */
	const [scrollOpen, setScrollOpen] = useState(false)
	/**
	 * The conversation sent to the model, in the SDK's own lossless shape.
	 *
	 * The transcript is a view: it has system notices and tool decorations, and
	 * its user rows deliberately keep readable `@file` tokens instead of the
	 * expanded content sent to the provider. Rebuilding history from that view
	 * dropped manual-compaction summaries, file expansions, and attachments.
	 * This ref is the one record of model-visible history; transcript state never
	 * has to pretend it is one.
	 */
	const modelHistoryRef = useRef<readonly Message[]>([])
	/** Consumed only after the exact durable conversation has loaded successfully. */
	const initialConversationIdRef = useRef(initialCtx.initialConversationId)
	/** Said once, after the history, in a session moved here from another folder. */
	const folderNoticeRef = useRef(initialCtx.folderNotice)
	const palDefinitionRef = useRef<Pal | null>(null)
	const palRouteSessionRef = useRef<string | null>(null)
	const palDefaultPreferencesRef = useRef<Preferences | null>(null)
	const [history, setHistory] = useState<readonly string[]>([])
	/**
	 * The project's prompts from earlier conversations (`history.jsonl`), oldest first. Up and
	 * Ctrl+R reach them after this conversation's own prompts.
	 */
	const [earlierPrompts, setEarlierPrompts] = useState<readonly string[]>([])
	const composerHistory = useMemo(() => {
		if (earlierPrompts.length === 0) return history
		// The newest earlier prompt and the first of this conversation are one entry when they match.
		const joined = earlierPrompts.at(-1) === history[0] ? history.slice(1) : history
		return [...earlierPrompts, ...joined]
	}, [earlierPrompts, history])
	const appStartedAtRef = useRef(Date.now())
	const crossSessionStartedRef = useRef(false)
	const [state, setState] = useState<'idle' | 'thinking' | 'tool' | 'awaiting-permission'>('idle')
	// The painter is told when a turn ends, before the frame that drops the working line is drawn.
	const workedRef = useRef(false)
	if (paintsLiveRegion) {
		if (state !== 'idle') {
			workedRef.current = true
			noteTurnStarted()
		} else if (workedRef.current) {
			workedRef.current = false
			noteTurnEnded()
		}
	}
	/** For the scheduler integration's loop timer, which reads it outside render. */
	const stateRef = useRef(state)
	stateRef.current = state
	/** Learned-by-itself notices waiting for the turn in flight to end. */
	const learnedQueueRef = useRef<string[]>([])
	const flushLearnedRef = useRef<() => void>(() => {})
	flushLearnedRef.current = () => {
		if (stateRef.current !== 'idle' || abortRef.current !== null) return
		const lines = learnedQueueRef.current.splice(0)
		if (lines.length === 0) return
		setMessages((prev) => [
			...prev,
			...lines.map((content) => ({
				id: nextId(),
				role: 'system' as const,
				content,
				glyph: systemRowStyle('notice').glyph,
				glyphColor: systemRowStyle('notice').color,
			})),
		])
	}
	useEffect(() => {
		if (state === 'idle') flushLearnedRef.current()
	}, [state])
	const [phase, setPhase] = useState<LifecyclePhase>('probing')
	// True when the sentence that stopped startup already says what to do next, so
	// the screen adds no second line of advice under it.
	const [startupExplained, setStartupExplained] = useState(false)
	const phaseRef = useRef(phase)
	phaseRef.current = phase
	// Which step the start is in, for the footer. Discovery is the first thing a start does, so it begins
	// as `discovering`; it is `starting` from the moment discovery has answered.
	const [startStage, setStartStage] = useState<StartupStage>('discovering')
	// The start takes typing from the first frame: until the session is ready the composer is live,
	// and an Enter pressed meanwhile waits (`startup-input.ts`). Closed for good once the start
	// leaves probing for anything but the trust question, so a re-probe later in a conversation
	// (a Pal's switch, say) keeps its composer as paused as it was.
	const [startupOpen, setStartupOpen] = useState(true)
	const startupOpenRef = useRef(true)
	const startupInputRef = useRef(createStartupInput<StartupSubmit>())
	const [startupWaiting, setStartupWaiting] = useState(false)
	const startingUp = phase === 'probing' && startupOpen
	const [session, setSession] = useState<AgentSession | null>(null)
	// Once a usable session publishes the transcript, temporary lifecycle
	// surfaces must never take ownership of it. Ink's <Static> remembers which
	// rows it already handed to terminal scrollback only for the lifetime of its
	// component instance; unmounting it for /model or /resume prints the banner
	// and settled history again when the picker closes.
	const [transcriptOwned, setTranscriptOwned] = useState(false)
	/** A conversation just opened shows its end before its history is printed above it. */
	const [historyHeld, setHistoryHeld] = useState(false)
	const [detected, setDetected] = useState<readonly DetectedProvider[]>([])
	const detectedRef = useRef<readonly DetectedProvider[]>([])
	detectedRef.current = detected
	const [currentProvider, setCurrentProvider] = useState<ProviderId | null>(null)
	/**
	 * The provider the picker offers to take a credential FOR, set only when this
	 * picker is open because that provider's credential is missing.
	 *
	 * Null for `/model` and for first run, where the picker is a choice rather
	 * than a repair and offering to key in a credential for a provider nobody has
	 * chosen yet would be answering a question that was not asked.
	 */
	const [keyEntryFor, setKeyEntryFor] = useState<ProviderId | null>(null)
	/** Which decision owns the next picker mount. */
	const [pickerInitialView, setPickerInitialView] = useState<
		'providers' | 'subscriptions' | 'models'
	>('providers')
	/** A narrowed first-run roster; null keeps the complete discovered list. */
	const [pickerDetected, setPickerDetected] = useState<readonly DetectedProvider[] | null>(null)
	/** Whether Enter accepts the provider directly or continues to model choice. */
	const [pickerSelectionKind, setPickerSelectionKind] = useState<
		'provider-and-model' | 'signed-in-subscription'
	>('provider-and-model')
	/** Active preferences, or the saved chain awaiting its missing credential. */
	const savedPrefsRef = useRef<Preferences | null>(null)
	// The providers with no usual sign-in that a named account serves, so their menus open too:
	// the account the conversation is on, and those the saved choice names.
	const [accountEntries, setAccountEntries] = useState<readonly DetectedProvider[]>([])
	useEffect(() => {
		let live = true
		const file = readPreferences()
		void accountOnlyProviders(detected, [
			session?.account?.id,
			...(savedPrefsRef.current?.providers ?? []).map((member) => member.account),
			...(file.status === 'ok' ? file.prefs.providers : []).map((member) => member.account),
		])
			.then((next) => {
				if (!live) return
				setAccountEntries(next)
				setUnsavedProviders(
					new Set(
						next
							.filter(
								(added) =>
									file.status !== 'ok' ||
									accountForProvider(file.prefs, added.entry.id) !== added.account,
							)
							.map((added) => added.entry.id),
					),
				)
			})
			.catch(() => undefined)
		return () => {
			live = false
		}
	}, [detected, session])
	// A pick on an account the preferences file does not name cannot be saved as a default.
	const [unsavedProviders, setUnsavedProviders] = useState<ReadonlySet<string>>(new Set<string>())
	const menuDetected = useMemo(
		() => [
			...detected,
			...accountEntries.filter(
				(added) => !detected.some((item) => item.entry.id === added.entry.id),
			),
		],
		[detected, accountEntries],
	)
	/** A pick from a provider only an account serves names that account. */
	const onItsAccount = useCallback(
		<T extends ProviderChoice>(choice: T): T => {
			const account = menuDetected.find(
				(item) => item.entry.id === choice.id && !detected.includes(item),
			)?.account
			return account === undefined ? choice : { ...choice, account }
		},
		[detected, menuDetected],
	)
	// `--provider`/`--model`/`--effort` apply to the first session this launch opens and then
	// step aside, so a later `/model` or a re-login behaves as it always did.
	const launchModelPendingRef = useRef(choosesModel(initialCtx.launchSettings))
	// Whether Auto (per-task model routing) is what runs. It starts on when
	// `model: auto` is the default and no `--model` pinned one; picking a model
	// by hand turns it off, and choosing Auto in the picker or `/model auto`
	// turns it back on. Auto needs the configured `routing` block to be
	// available at all.
	const autoActiveRef = useRef(initialCtx.routing !== undefined && initialCtx.autoDefault === true)
	const [autoActive, setAutoActive] = useState(autoActiveRef.current)
	const launchEffortPendingRef = useRef(initialCtx.launchSettings?.effort)
	// The saved default effort (`effort` in the config file): applied once the model's levels are
	// known, below `--effort`, and quietly dropped when the model does not offer it.
	const savedEffortPendingRef = useRef(initialCtx.launchSettings?.savedEffort)
	/**
	 * Why the picker is open, drawn ON the picker.
	 *
	 * Pushed into the transcript as well — it belongs in the scrollback the
	 * operator keeps — but the transcript is not rendered during this phase, so
	 * the transcript copy alone was an explanation nobody could read at the
	 * moment it mattered. Both refusals that route here use it.
	 */
	const [pickerNotice, setPickerNotice] = useState<string | null>(null)
	// The "no key for your saved provider" row, which a later sign-in makes stale before it is seen.
	const credentialGapRowRef = useRef<string | null>(null)
	// The sign-in `/login <service>` asked for; the picker starts it when it opens.
	const [pickerSignIn, setPickerSignIn] = useState<SubscriptionProviderId | null>(null)
	const [permission, setPermission] = useState<PendingPermission | null>(null)
	/**
	 * The question currently on screen and the promise the tool is waiting
	 * on. Resolved exactly once: by a chosen row, by free text, by Esc (skip)
	 * or by Ctrl+C (abort). A second resolution is a no-op, not a second
	 * answer.
	 */
	const questionRef = useRef<{
		readonly question: UserQuestion
		resolve: ((answer: QuestionAnswer) => void) | null
	} | null>(null)
	const resolveQuestion = useCallback((answer: QuestionAnswer): void => {
		const pending = questionRef.current
		if (!pending?.resolve) return
		const resolve = pending.resolve
		pending.resolve = null
		questionRef.current = null
		resolve(answer)
	}, [])
	const [permissionReviewOffset, setPermissionReviewOffsetState] = useState(0)
	const permissionReviewOffsetRef = useRef(0)
	const [permissionDetailsOpen, setPermissionDetailsOpenState] = useState(false)
	const permissionDetailsOpenRef = useRef(false)
	const setPermissionDetailsOpen = useCallback((next: boolean) => {
		permissionDetailsOpenRef.current = next
		setPermissionDetailsOpenState(next)
	}, [])
	const setPermissionReviewOffset = useCallback((next: number) => {
		permissionReviewOffsetRef.current = next
		setPermissionReviewOffsetState(next)
	}, [])
	// Which of the three answers the cursor is on. Opens on "Yes", as the
	// prompt an operator knows from elsewhere does; Enter confirms it only
	// after the same settle window `y` and `a` wait out.
	const [permissionChoice, setPermissionChoiceState] = useState<PermissionChoice>(0)
	const permissionChoiceRef = useRef<PermissionChoice>(0)
	const setPermissionChoice = useCallback((next: PermissionChoice) => {
		permissionChoiceRef.current = next
		setPermissionChoiceState(next)
	}, [])
	// The launch bypass is an INITIAL selection, not permanent authority. A
	// typed /permissions command can narrow it back to prompt/strict without
	// rebuilding the provider, tools, plugins, or sandbox.
	// `--permission-mode` names the starting mode outright and wins over the bypass alias.
	const launchPermissionMode = ctx.palId ? undefined : ctx.launchSettings?.permissionMode
	const [permissionMode, setPermissionModeState] = useState<PermissionMode>(
		launchPermissionMode ??
			(ctx.skipPermissions === true ? 'bypass' : ctx.palId ? 'auto' : 'prompt'),
	)
	const permissionModeRef = useRef<PermissionMode>(permissionMode)
	// Whether Shift+Tab and /permissions may land on bypass. Fixed at launch
	// (a flag that names it, or the operator's own default) and shut by
	// `permissions.disableBypassMode`; nothing typed inside the session opens it.
	const autoModeNoticeShownRef = useRef(false)
	/**
	 * Says once per person, in the transcript, that auto mode is the default:
	 * the first time a session starts in it because nothing chose another mode.
	 * The record is `~/.namzu/acknowledgements.json`; a home that cannot be
	 * written shows it again next time rather than never.
	 */
	const autoDefaultNoticeShownRef = useRef(false)
	/** Shows the notice if it is due; true when it was shown just now. */
	const showAutoDefaultNoticeRef = useRef<() => boolean>(() => false)
	const bypassAvailableRef = useRef(
		ctx.bypassAvailable ??
			(ctx.skipPermissions === true ||
				ctx.allowDangerouslySkipPermissions === true ||
				permissionMode === 'bypass'),
	)
	// `auto-default`: nothing chose a mode, so the session starts in auto once
	// it is built and its classifier can reach a model (see `hydrateSession`).
	// Until then the screen shows `prompt`, which is also where it stays when
	// the classifier cannot.
	const permissionModeSourceRef = useRef<PermissionModeSource>(
		ctx.permissionSource === 'config-default'
			? 'config-default'
			: launchPermissionMode
				? 'launch-flag'
				: ctx.skipPermissions === true
					? 'launch-bypass'
					: ctx.permissionSource === 'auto-default' && !ctx.palId
						? 'auto-default'
						: 'default',
	)
	/** The command line named the mode: a resumed conversation does not bring back its own. */
	const launchNamedMode =
		ctx.skipPermissions === true ||
		(launchPermissionMode !== undefined && ctx.permissionSource !== 'config-default')
	const [reasoningEffort, setReasoningEffortState] = useState<ReasoningEffort | undefined>()
	const reasoningEffortRef = useRef<ReasoningEffort | undefined>(undefined)
	const turnLimitsOverrideRef = useRef<Partial<TurnGuards>>({})
	/** The level Alt+T switched thinking off from, put back when it is switched on. */
	const thinkingOffFromRef = useRef<ReasoningEffort | undefined>(undefined)
	/** What was typed when a key opened a chooser, set by the submit and taken when the chooser opens. */
	const keybindingDraftRef = useRef<Omit<ComposerDraft, 'token'> | null>(null)
	/** The draft waiting for the chooser that took the screen to close. */
	const chooserDraftRef = useRef<Omit<ComposerDraft, 'token'> | null>(null)
	// How the next pick from the effort list is kept: `s` holds it to this conversation.
	const effortScopeRef = useRef<'default' | 'conversation'>('default')
	/** Counts the changes, so a running reply knows a level chosen since it began from the one it has. */
	const reasoningEffortChangesRef = useRef(0)
	const setReasoningEffort = useCallback((next: ReasoningEffort | undefined) => {
		reasoningEffortRef.current = next
		reasoningEffortChangesRef.current += 1
		setReasoningEffortState(next)
	}, [])
	/** A launch or saved level still waiting for its session's levels to be known. */
	const heldEffortRef = useRef<{
		readonly session: AgentSession
		readonly launch?: ReasoningEffort
		readonly saved?: ReasoningEffort
	} | null>(null)
	// A session setting layered above effort, not a level a provider publishes
	// — In-memory and
	// per-session like reasoningEffort above; no preferences file involved.
	// Starts on when the `hypermode` config key says so; `/hypermode off` ends it
	// for this conversation only.
	// Never starts on while dynamic workflows are off; the reason is said once at start.
	const startsInHypermode =
		initialCtx.hypermode === true && hypermodeRefusal(initialCtx) === undefined
	const [hypermode, setHypermodeState] = useState(startsInHypermode)
	const hypermodeRef = useRef(startsInHypermode)
	const [hypermodeActivation, setHypermodeActivation] = useState(0)
	const setHypermode = useCallback((next: boolean) => {
		hypermodeRef.current = next
		setHypermodeState(next)
	}, [])
	// Fast inference: a per-conversation switch like hypermode. Off unless
	// `--fast` asked, never saved, and dropped (with a message) by a model change
	// that cannot keep it.
	const [fastMode, setFastModeState] = useState<FastTier | undefined>(undefined)
	const fastModeRef = useRef<FastTier | undefined>(undefined)
	// Where a pending fast start came from, so a refusal names the right thing.
	const launchFastPendingRef = useRef<'flag' | 'saved' | undefined>(
		initialCtx.launchSettings?.fast === true
			? 'flag'
			: initialCtx.launchSettings?.savedFast === true
				? 'saved'
				: undefined,
	)
	// What the current provider and model offer, kept in step with them for the
	// command menu: the tiers on offer, and why a missing one is not.
	const [speedView, setSpeedView] = useState<{
		readonly tiers: readonly FastTier[]
		readonly reasons: Partial<Record<FastTier, string>>
	}>({ tiers: [], reasons: {} })
	// Recomputed whenever the session (so the provider or model) changes. A list
	// that has not spoken yet is asked once more, then the view is read again.
	useEffect(() => {
		if (!session?.hasProvider) {
			setSpeedView({ tiers: [], reasons: {} })
			return
		}
		let current = true
		const compute = async (): Promise<boolean> => {
			const view = await speedViewFor(session)
			if (current) setSpeedView(view)
			return view.unknown
		}
		void compute()
			.then(async (unknown) => {
				if (!unknown) return
				await session.reasoningSettled
				const model = session.modelSummary
				if ((await compute()) && model) await session.readModelFacts?.(model)
				await compute()
			})
			.catch(() => undefined)
		return () => {
			current = false
		}
	}, [session])
	const setFastMode = useCallback((next: FastTier | undefined) => {
		fastModeRef.current = next
		setFastModeState(next)
	}, [])
	const [activeSkills, setActiveSkills] = useState<ReadonlyArray<{ name: string; body: string }>>(
		[],
	)
	// Read when the session comes up rather than on every keystroke: the
	// autocomplete dropdown consults this on each character, and a `readdirSync`
	// per keypress is a cost nobody asked for. A file added mid-session is
	// picked up by `/model` (which re-hydrates) or a restart.
	const [userCommands, setUserCommands] = useState<readonly UserCommand[]>([])
	// The uses the `/` menu is ordered by: read once, and each of this run's added at once.
	const [recentCommands, setRecentCommands] = useState<readonly string[]>([])
	const commandUses = useMemo(() => commandUseCounts(recentCommands), [recentCommands])
	// After the first frame: the start does not wait for this file.
	useEffect(() => {
		const saved = commandUsage?.read() ?? []
		if (saved.length > 0) setRecentCommands((mine) => saved.concat(mine).slice(-COMMAND_USAGE_KEEP))
	}, [commandUsage])
	/** The files and folders `@` offers, read again when it opens (`loadMentionFiles`). */
	const [mentionCandidates, setMentionCandidates] = useState<readonly string[]>([])
	/** Sub-agents and tool-server resources the `@` picker offers, and the names a sent message may use. */
	const [mentionSources, setMentionSources] = useState<MentionSources>(NO_MENTION_SOURCES)
	const mentionSourcesRef = useRef<MentionSources>(NO_MENTION_SOURCES)
	mentionSourcesRef.current = mentionSources
	const readMentions = useRef(() => {})
	/** `@` has been used, or the box holds a name it wrote: earlier conversations are listed from here on. */
	const namingAskedRef = useRef(false)
	useEffect(() => {
		if (!session || palDefinitionRef.current) {
			setMentionSources(NO_MENTION_SOURCES)
			return
		}
		const controller = new AbortController()
		const refresh = () => {
			// What reads the names is large, and the first screen needs none of them.
			void import('./mention-sources.js')
				.then(({ loadMentionSources }) =>
					loadMentionSources({
						...ctx,
						session,
						history: () => [sessionsRef.current, scopeRef.current?.sessionId],
						asked: namingAskedRef.current,
						signal: controller.signal,
					}),
				)
				.then((next) => {
					if (!controller.signal.aborted) setMentionSources(next)
				})
		}
		readMentions.current = refresh
		refresh()
		const stop = session.onMcpSettled?.(refresh)
		return () => {
			controller.abort()
			stop?.()
		}
	}, [session, ctx])
	// The skills tool servers offer join the `/` menu as they arrive and when a
	// server changes its list. The commands read from files are not touched.
	useEffect(() => {
		const menu = session?.mcpSkillMenu
		if (!menu || palDefinitionRef.current) return
		const apply = () => setUserCommands((current) => withMcpSkillCommands(current, menu.list()))
		apply()
		return menu.onChange(apply)
	}, [session])
	/** A frequently edited file of this repository, for the first prompt's example. */
	const [exampleFile, setExampleFile] = useState<string | undefined>(undefined)
	/** Which example to show; chosen once per launch so it does not change while the operator reads it. */
	const exampleSeedRef = useRef(Math.random())
	// What compaction has done this session, summed over passes; `/context`
	// prints it. Reset with the session, never by a pass that declined.
	const [compactionTally, setCompactionTally] = useState({
		passes: 0,
		clearedResults: 0,
		stubbedNarrations: 0,
		summaries: 0,
		reclaimedTokens: 0,
	})
	// Keep exits until the kernel acknowledges delivery or a later completed
	// turn carries them. An exit after the last tool result still needs that
	// next turn, while every exit gets one immediate transcript row.
	const wakeLedgerRef = useRef(new WakeLedger<AgentSession>())
	/** Events counted per monitor, for a row written after its job ended. */
	const monitorEventRowsRef = useRef<MonitorEventTracker | undefined>(undefined)
	const [jobSnapshot, setJobSnapshot] = useState<{
		readonly ownerSession: AgentSession | null
		readonly jobs: readonly BackgroundJob[]
	}>({ ownerSession: null, jobs: [] })
	const backgroundJobs = jobSnapshot.ownerSession === session ? jobSnapshot.jobs : []
	// The model's pending timers, read when the Background dialog opens and each second while it is open.
	const [timerSnapshot, setTimerSnapshot] = useState<readonly SessionTimer[]>([])
	// Whether shell commands inside this session's sandbox run without asking:
	// the footer and the mode descriptions say so.
	const sandboxShell = sandboxRunsShellUnasked(session?.sandbox)
	const sandboxShellRef = useRef(sandboxShell)
	sandboxShellRef.current = sandboxShell
	// The shell commands running in the foreground that Ctrl+B can move to the
	// background; each is offered once it has run for a couple of seconds.
	const [offeredCommands, setOfferedCommands] = useState<ReadonlySet<string>>(new Set())
	useEffect(() => {
		const foreground = session?.foreground
		if (!foreground) {
			setOfferedCommands(new Set())
			return
		}
		const read = () =>
			setOfferedCommands(new Set(foreground.commands().map((item) => item.command)))
		read()
		return foreground.onChange(read)
	}, [session])
	/** What monitors said since the last turn: the same envelopes the kernel gives in-turn. */
	const snapshotMonitorNotices = (): {
		readonly ids: readonly string[]
		readonly text?: string
	} => session?.monitors?.peek() ?? { ids: [] }
	// What the operator did outside the model since the last turn (files they
	// put back); it reads this on its next turn.
	const operatorShellRef = useRef<string[]>([])
	// Records of finished `!` commands the model has not been sent. Each belongs to the
	// conversation the command ran in, is kept in that conversation's folder, and goes
	// ahead of the person's next message there.
	const shellRecordsRef = useRef<ShellRecord[]>([])
	const shellRecordDir = useCallback(
		(owner: SessionId | undefined, from?: CliSessions): string | undefined => {
			const sessions = from ?? sessionsRef.current
			if (!sessions || !owner) return undefined
			try {
				// Only a conversation that has been written has a folder of its own.
				return existsSync(conversationLogPath(sessions, owner))
					? sessions.paths.sessionDir({ sessionId: owner })
					: undefined
			} catch {
				return undefined
			}
		},
		[],
	)
	/** The conversation a resume is leaving, until the screen's id is the new one. */
	const leavingConversationRef = useRef<SessionId | undefined>(undefined)
	/** Whether something that began in `owner` belongs to the conversation on screen. */
	const isThisConversation = useCallback(
		(from: { readonly owner: SessionId | undefined; readonly generation: number }): boolean =>
			from.generation === conversationGenRef.current ||
			(from.owner !== undefined &&
				from.owner === scopeRef.current?.sessionId &&
				from.owner !== leavingConversationRef.current),
		[],
	)
	/** Keep records until their conversation is sent a message; `first` for ones given back. */
	const keepShellRecords = useCallback(
		(records: readonly ShellRecord[], first = false): readonly ShellRecord[] => {
			const kept = records.map((record) => {
				const dir = record.dir ?? shellRecordDir(record.owner)
				return {
					...record,
					...(dir === undefined ? {} : { dir }),
					stored: dir !== undefined && writeShellRecord(dir, record),
				}
			})
			const held = shellRecordsRef.current
			shellRecordsRef.current = first ? [...kept, ...held] : [...held, ...kept]
			return kept
		},
		[shellRecordDir],
	)
	/**
	 * The records of the conversation on screen, each handed out once. `before` is an id made
	 * when a message was sent: only what had finished by then goes ahead of that message.
	 */
	const takeShellRecords = useCallback(
		(before?: string): readonly ShellRecord[] => {
			const taken = shellRecordsRef.current.filter(
				(record) => isThisConversation(record) && (before === undefined || record.id < before),
			)
			if (taken.length === 0) return taken
			// One whose file could not be moved is not sent now: it waits for the next message.
			const held: ShellRecord[] = []
			// Another terminal on this conversation may have sent one already: it is not sent twice.
			const claimed = taken.filter((record) => {
				// Only one that never reached the disk is sent without being claimed.
				if (!record.stored || record.dir === undefined) return true
				if (claimShellRecord(record.dir, record.id)) return true
				if (shellRecordWaits(record.dir, record.id)) held.push(record)
				return false
			})
			shellRecordsRef.current = shellRecordsRef.current.filter(
				(record) => !taken.includes(record) || held.includes(record),
			)
			return claimed
		},
		[isThisConversation],
	)
	/** A turn of the program's own leaves them waiting: they still belong to what comes next. */
	const leaveShellRecordsWaiting = useCallback(() => {
		for (const record of shellRecordsRef.current) {
			if (record.stored && record.dir && isThisConversation(record))
				keepShellRecordWaiting(record.dir, record.id)
		}
	}, [isThisConversation])
	/**
	 * Set aside what `history` shows the conversation has gone on without: in its folder and
	 * here. Answers what to tell the person, if anything was set aside.
	 */
	const setAsideShellRecordsGoneOn = useCallback(
		(owner: SessionId, history: readonly Message[], from?: CliSessions): string | undefined => {
			const dir = shellRecordDir(owner, from)
			if (!dir) return undefined
			const sent = lastSentAt(history)
			// Before the files are renamed: a record's file says how long it has waited.
			shellRecordsRef.current = shellRecordsRef.current.filter(
				(record) =>
					record.owner !== owner ||
					!shellRecordPassed(record.stored ? record.dir : undefined, record.id, sent),
			)
			const { passed } = sortShellRecords(dir, history, { move: true })
			return passed > 0 ? passedShellRecordsNote(dir, passed) : undefined
		},
		[shellRecordDir],
	)
	/**
	 * The unsent records of a conversation being opened, as messages, and what to say about ones
	 * set aside because `history` shows the conversation went on without them.
	 */
	const restoreShellRecords = useCallback(
		(
			owner: SessionId,
			history: readonly Message[],
			from?: CliSessions,
		): { readonly messages: Message[]; readonly note?: string } => {
			const dir = shellRecordDir(owner, from)
			let note: string | undefined
			if (dir) {
				const generation = conversationGenRef.current
				note = setAsideShellRecordsGoneOn(owner, history, from)
				// The folder says what still waits: another terminal may have added or sent some.
				shellRecordsRef.current = [
					...shellRecordsRef.current.filter((record) => record.owner !== owner || !record.stored),
					...sortShellRecords(dir, history, { move: true }).waiting.map((record) => ({
						...record,
						owner,
						generation,
						dir,
						stored: true,
					})),
				]
			}
			return {
				messages: shellRecordsRef.current
					.filter((record) => record.owner === owner)
					.map((record) => createUserMessage(record.text, undefined, OPERATOR_SHELL_SOURCE)),
				...(note ? { note } : {}),
			}
		},
		[shellRecordDir, setAsideShellRecordsGoneOn],
	)
	// The `!` command that is running, if any, one at a time. Typed during a reply
	// it waits for the reply's end; a message sent while it runs is answered beside
	// it. Esc and Ctrl+C stop it once no reply is left to stop.
	const shellRunRef = useRef<AbortController | null>(null)
	/** The `!` command `shellRunRef` stops, for what an exit says it would end. */
	const shellCommandRef = useRef('')
	const shellFromRef = useRef<{
		owner: SessionId | undefined
		generation: number
		/** It waited in the queue: what waits behind it starts after it. */
		queued: boolean
	} | null>(null)
	const habitsSaidRef = useRef(new Set<string>())
	/** Whether the message box has a use for Esc of its own: a menu, a history search, shell mode. */
	const composerTakesEscapeRef = useRef(false)
	const composerShortcutsOpenRef = useRef(false)
	const composerQuestionMarkRef = useRef<() => boolean>(() => false)
	const [shellRunning, setShellRunning] = useState(false)
	const [shellLive, setShellLive] = useState<ShellRunningView | null>(null)
	// Leaving the app ends the command with it.
	useEffect(() => () => shellRunRef.current?.abort(), [])
	const drainOperatorShell = (): string | undefined => {
		if (operatorShellRef.current.length === 0) return undefined
		const blocks = operatorShellRef.current
		operatorShellRef.current = []
		return `What the operator did outside you since your last turn:\n\n${blocks.join('\n\n')}`
	}
	useEffect(
		() =>
			watchJobsIn({
				setMessages,
				session,
				wakeLedgerRef,
				monitorEventRowsRef,
				setJobSnapshot,
				setNoticeVersion,
				previousSessionRef,
				pushMessage,
			}),
		[session],
	)
	// What ended in a workflow, for the model: one message per run, delivered
	// inside a running turn when there is one and with the next turn otherwise,
	// the way a background job's exit is.
	/** Tell the store that notices for unfinished runs reached the model, so they are not repeated. */
	const markOrphanNoticesDelivered = useCallback(
		(ids: readonly string[]) => {
			const runIds = ids
				.filter((id) => id.startsWith(ORPHAN_NOTICE_PREFIX))
				.flatMap((id) => id.slice(ORPHAN_NOTICE_PREFIX.length).split(','))
			if (runIds.length > 0) void session?.workflows?.noticesDelivered(runIds)
		},
		[session],
	)
	/** Moves when something ended that the model has not been told, so an idle session can wake. */
	const [noticeVersion, setNoticeVersion] = useState(0)
	/** Opt-in cap on automatic job wakes in a row (`NAMZU_MAX_CONSECUTIVE_WAKES`); only a person's message resets it. */
	const wakeBudgetRef = useRef<WakeBudget>(wakeBudgetFromEnv())
	useEffect(() => {
		wakeLedgerRef.current.resetWorkflows()
		const source = session?.workflows
		if (!source) return
		return source.onEnd(({ view }) => {
			if (previousSessionRef.current !== session) return
			// One line in the conversation, written when the run ends, not when a turn does.
			const notice = workflowNotice(runRailWorkflow(view, subagentsRef.current))
			pushMessage(
				'tool',
				notice.content,
				false,
				notice.glyph,
				undefined,
				notice.tone === 'error'
					? tokenColor('status.error')
					: notice.tone === 'warn'
						? tokenColor('status.warn')
						: tokenColor('status.ok'),
			)
			wakeLedgerRef.current.dropPhaseNotes(view.runId)
			wakeLedgerRef.current.noteWorkflowEnd(view.runId, completionNotice(view))
			activeTurnInboxRef.current?.notify()
			setNoticeVersion((version) => version + 1)
		})
	}, [session])
	// Phase changes of a run and quiet commands, told to the model without it asking.
	useEffect(() => {
		const read = session?.progressNotices
		if (!read) return
		let lookedAt = 0
		const look = () => {
			// A run reports every agent event; one look a second is plenty.
			const now = Date.now()
			if (now - lookedAt < PROGRESS_LOOK_MIN_GAP_MS) return
			lookedAt = now
			let woke = false
			for (const notice of read()) {
				if (previousSessionRef.current !== session) return
				if (notice.retired) {
					wakeLedgerRef.current.dropWorkflow(notice.key)
					continue
				}
				wakeLedgerRef.current.noteWorkflowEnd(notice.key, notice.text)
				woke ||= notice.wakes
			}
			if (!woke) return
			activeTurnInboxRef.current?.notify()
			setNoticeVersion((version) => version + 1)
		}
		look()
		const off = session?.workflows?.subscribe(look)
		const timer = setInterval(look, PROGRESS_LOOK_MS)
		return () => {
			off?.()
			clearInterval(timer)
		}
	}, [session])
	// Runs a previous process left unfinished: told to the model once with its next
	// turn (never waking an idle model), and named to the operator in one line.
	/**
	 * Name the runs of the open conversation that did not finish, once. Called
	 * when the session opens and again when another conversation is resumed:
	 * the run may have been cut short when the person left it.
	 */
	const recoveringRef = useRef<Promise<void>>(Promise.resolve())
	const announceUnfinishedRuns = useCallback(
		() =>
			announceUnfinishedRunsIn({
				session,
				wakeLedgerRef,
				recoveringRef,
				appLifetime,
				previousSessionRef,
				sessionsRef,
				scopeRef,
				conversationGenRef,
				pushMessage,
			}),
		[session],
	)
	useEffect(() => {
		const source = session?.workflows
		if (!source) return
		announceUnfinishedRuns()
		// A run resumed before the model was told about it no longer needs the notice.
		return source.subscribe(() => {
			const live = new Set(source.runs().map((view) => view.runId))
			for (const id of wakeLedgerRef.current.workflowIds()) {
				if (!id.startsWith(ORPHAN_NOTICE_PREFIX)) continue
				const runIds = id.slice(ORPHAN_NOTICE_PREFIX.length).split(',')
				if (runIds.length === 1 && live.has(runIds[0] as string)) {
					wakeLedgerRef.current.dropWorkflow(id)
					void source.noticesDelivered(runIds)
				}
			}
		})
	}, [announceUnfinishedRuns, session])
	const [reportedUsage, setUsage] = useState<{
		budget?: Extract<AgentEvent, { kind: 'usage' }>['budget']
		totalTokens: number
		cost: CostInfo
		/**
		 * See the `usage` event: absent when the turn resolved no window. Read
		 * by `/cost`, and by the footer only once the window is within 20,000
		 * tokens of the summary point (`context-meter.ts`) — the always-on gauge
		 * was removed on purpose (iteration 168).
		 */
		/** As reported, against the model's own window; `usage` holds what is shown. */
		context?: ReportedContext
	} | null>(null)
	// Counted up by `/autocompact`, which changes what is in force without a new report.
	const [sizeChanges, setSizeChanges] = useState(0)
	// The window, the switch and the trigger are read now, not when the reply reported its size.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the reading is taken from the session, which the model and `/autocompact` change without changing its identity.
	const usage = useMemo<SlashContext['usage']>(() => {
		if (!reportedUsage) return null
		const { context, ...rest } = reportedUsage
		if (!context) return rest
		const saved = ctx.compaction
		return {
			...rest,
			context: shownContext(
				context,
				session?.autoCompactReading?.({ modelWindow: context.windowTokens }) ?? {
					enabled: saved?.autoCompact !== false,
					...(saved?.autoCompactWindowTokens !== undefined
						? { sizeTokens: saved.autoCompactWindowTokens }
						: {}),
					...(saved?.autoCompactPercent !== undefined ? { percent: saved.autoCompactPercent } : {}),
				},
			),
		}
	}, [reportedUsage, session, session?.modelSummary, sizeChanges, ctx.compaction])
	/**
	 * The model's current reasoning, last line only, for the live region.
	 * Never appended to a message: the kernel keeps reasoning out of its
	 * own transcript, and this exists so a long think reads as work rather
	 * than as silence. Cleared by the first text or tool call that follows.
	 */
	const [thinking, setThinking] = useState<string | null>(null)
	// Counted up when the reasoning on screen is thrown away, not merely over.
	const [thinkingEpoch, setThinkingEpoch] = useState(0)
	// Why the reply is quiet while the provider is being waited on or retried.
	const [providerWaitNotice, setProviderWaitNotice] = useState<ProviderWaitNotice | null>(null)
	const providerWaitNoticeRef = useRef<ProviderWaitNotice | null>(null)
	// The calls auto mode's check is judging now, by id, with what each is about.
	const [reviewing, setReviewing] = useState<ReadonlyMap<string, string | undefined>>(new Map())
	/** Output tokens of the running turn, for the Working row. See `StreamState`. */
	const [turnTokens, setTurnTokens] = useState(0)
	const turnTokensShownAt = useRef(0)
	const turnTokensTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
	useEffect(
		() => () => {
			if (turnTokensTimer.current) clearTimeout(turnTokensTimer.current)
		},
		[],
	)
	// Tools currently executing — rendered live (spinner + elapsed) below the
	// transcript, then committed as static lines on completion.
	const [activeTools, setActiveTools] = useState<readonly RunningTool[]>([])
	/**
	 * The model's plan for the current request, in creation order, updated in
	 * place on every status change. Cleared when the next request begins —
	 * a plan is scoped to the request it was made for, and one that outlived
	 * it would read as work still pending on a turn that already ended.
	 */
	const [tasks, setTasks] = useState<readonly TaskListItem[]>([])
	/**
	 * The same list, current NOW. React runs state updaters lazily, and each
	 * task event needs the task's previous state to say what changed and the
	 * whole list to draw the block it leaves in the transcript.
	 */
	const tasksRef = useRef<readonly TaskListItem[]>([])
	/**
	 * Whether the checklist is open above the message box (every task, up to five
	 * rows) or folded to the one current step. Ctrl+T flips it and saves the choice.
	 * A task the model creates or changes opens it for this run without saving, but
	 * the panel then waits until the transcript's own copy of the list has scrolled
	 * out of view, so one list is never drawn twice at once; `checklistPinned` is
	 * the operator's own "open", which is drawn at once.
	 */
	/** `tui.agentCalls`: a waiting agent's last calls, one block for a finished batch, the calls behind a finished row. */
	const agentCallsOn = ctx.tui?.agentCalls !== false
	const [checklistExpanded, setChecklistExpanded] = useState(ctx.tui?.showExpandedTodos === true)
	const [checklistPinned, setChecklistPinned] = useState(ctx.tui?.showExpandedTodos === true)
	const checklistOpenRef = useRef(false)
	// Bumped to reset the <Static> transcript log (on /clear, /clear-screen and /resume).
	const [resetKey, setResetKey] = useState<number>(0)
	/**
	 * How many finalized rows have been printed to scrollback.
	 *
	 * The floor under the live window, carried between renders so the split can
	 * only ever move forward. Reset with the static log itself — after a screen clear
	 * nothing has been printed under the new log, and a floor left behind would
	 * hold the window shut for the length of the next conversation.
	 */
	const settledRef = useRef<number>(0)
	/**
	 * Set while a clear is about to run: every finished row is printed first, so the rows that were
	 * still in the live region are in the scrollback before the screen is cleared, not erased with it.
	 */
	const settleAllRef = useRef(false)
	const [, setSettleTick] = useState(0)
	// Complete prompts waiting for the one queue pump that may start a turn. The
	// queue is synchronous, so a turn's `finally` can decide whether it is truly
	// the last turn; React state captured when the turn started would still say
	// "empty" after the operator queued a follow-up. A failed operator or peer
	// turn holds automatic work in it until the operator explicitly continues.
	const roundQueueRef = useRef(new RoundQueue<TriggerId>())
	const roundQueue = roundQueueRef.current
	// Rendered copies of the queue and its hold. Each change sets React state
	// at the moment it happens, exactly as a state setter at the call site did,
	// so the order of renders and effects is the order of the calls.
	const [queued, setQueued] = useState<readonly QueuedPrompt[]>([])
	const [queuePause, setQueuePauseState] = useState<QueuePause | null>(null)
	useLayoutEffect(
		() =>
			roundQueue.subscribe(() => {
				setQueued(roundQueue.items())
				setQueuePauseState(roundQueue.pause())
			}),
		[roundQueue],
	)
	// Esc can make the screen idle before an aborted iterator settles. Recheck
	// the queue when that iterator releases its turn token, even if `idle` did
	// not change and no new prompt was appended in its finally block.
	const [queueSettleVersion, setQueueSettleVersion] = useState(0)
	/** Return-submitted prompts accepted by the active turn but not yet drained by the SDK. */
	const [pendingSteers, setPendingSteers] = useState<readonly LiveInput[]>([])
	const setQueuePause = roundQueue.setPause
	const advanceQueueContinuation = roundQueue.advanceContinuation
	const replaceQueued = roundQueue.replace
	const discardQueued = roundQueue.discard
	const enqueueQueued = roundQueue.enqueue
	const dequeueQueued = roundQueue.dequeue
	/** Manual compaction owns the conversation snapshot until its durable write lands. */
	const compactingRef = useRef(false)
	const [compacting, setCompacting] = useState(false)
	// Whether a computer-use run is going on, from the host's run scope.
	const [computerRun, setComputerRun] = useState<ComputerRunState>('idle')
	// The plain words for a run held because the person is using the computer, while it is.
	const [computerPause, setComputerPause] = useState<string | undefined>(undefined)
	// The signal for a terminal with no window of ours: the title, one notice at the start, a bell
	// and one notice when a run is held. It follows `computerUse.screenSignal` at every event, and
	// speaks only to the terminal this process owns (never a test harness or an embedded pane).
	const [computerUsing, setComputerUsing] = useState(false)
	const computerSignalRef = useRef<ReturnType<typeof createComputerRunSignal> | undefined>(
		undefined,
	)
	computerSignalRef.current ??= createComputerRunSignal({
		enabled: () => ctxRef.current?.readComputerScreenSignal?.() !== false,
		notify: (() => {
			const send = osRunNotifier()
			return (title, body) => {
				if (stdout === process.stdout && process.stdout.isTTY) send(title, body)
			}
		})(),
		bell: () => {
			if (stdout === process.stdout && process.stdout.isTTY) stdout.write('\x07')
		},
		onChange: setComputerUsing,
	})
	// A summary is being written inside a running reply (the clearing pass was
	// not enough), so the live area says so until the pass ends.
	const [summarising, setSummarising] = useState(false)
	const [resumeHere, setResumeList] = useState<readonly RecentConversation[]>([])
	const [resumeOthers, setResumeOthers] = useState<readonly RecentConversation[] | null>(null)
	const [resumeQuery, setResumeQuery] = useState('')
	// `--from-pr`: the picker lists only conversations linked to a pull request.
	const [resumePr, setResumePr] = useState<PullRequestFilter | null>(null)
	const [resumeScope, setResumeScope] = useState<ResumeScope>('folder')
	const [resumeOrder, setResumeOrder] = useState<ConversationOrder>('updated')
	const [resumeRenaming, setResumeRenaming] = useState<string | null>(null)
	const renamingRowRef = useRef<RecentConversation | null>(null)
	const orderTicketRef = useRef(0)
	const [resumeNotice, setResumeNotice] = useState<string | undefined>(undefined)
	const resumeSearch = useResumeSearch({
		list: phase === 'resume' ? 'active' : phase === 'unarchive' ? 'archived' : null,
		query: resumeQuery,
		where: () => {
			const sessions = palDefinitionRef.current ? null : sessionsRef.current
			const current = scopeRef.current?.sessionId
			return sessions ? { sessions, ...(current ? { current } : {}) } : null
		},
	})
	const resumeList = useMemo(() => {
		const listed = filterConversations(
			onlyLinkedToPullRequest(
				resumeScope === 'all' && resumeOthers
					? [...resumeHere, ...resumeOthers].sort((a, b) =>
							orderedAt(b, resumeOrder).localeCompare(orderedAt(a, resumeOrder)),
						)
					: resumeHere,
				resumePr,
			),
			resumeQuery,
		)
		// Found by what was said, they go under the rows already there, so a row never moves
		// under the cursor while older logs are still being read.
		const shown = new Set(listed.map((conversation) => conversation.id))
		const said = resumeSearch.matches.map((match) => match.row).filter((row) => !shown.has(row.id))
		// Opened beside a running session: what that one writes is not opened a second time.
		return [...listed, ...onlyLinkedToPullRequest(said, resumePr)].filter(
			(row) => row.id !== process.env.NAMZU_RESUME_BESIDE,
		)
	}, [
		resumeHere,
		resumeOthers,
		resumeScope,
		resumeOrder,
		resumeQuery,
		resumePr,
		resumeSearch.matches,
	])
	const resumeMatchLines = useMemo(
		() => new Map(resumeSearch.matches.map((match) => [match.row.id as string, match.line])),
		[resumeSearch.matches],
	)
	/** The conversation a second ctrl+x deletes. */
	const [resumeDeleting, setResumeDeletingState] = useState<SessionId | null>(null)
	const resumeDeletingRef = useRef<SessionId | null>(null)
	const setResumeDeleting = useCallback((id: SessionId | null) => {
		resumeDeletingRef.current = id
		setResumeDeletingState(id)
	}, [])
	const {
		selection: selectedResume,
		selectionRef: selectedResumeRef,
		setSelection: setSelectedResume,
	} = useSelectionIndex(0)
	const [editList, setEditList] = useState<readonly EditablePrompt[]>([])
	/** The rewind dialog: the prompts it offers, where it stands, and when it opened. */
	const [rewind, setRewind] = useState<{
		readonly rows: readonly RewindRow[]
		readonly state: RewindState
		readonly openedAt: number
	} | null>(null)
	const rewindRef = useRef<typeof rewind>(null)
	const rewindGenRef = useRef(0)
	const setRewindView = useCallback((next: typeof rewind) => {
		rewindRef.current = next
		setRewind(next)
	}, [])
	const editCommittedRef = useRef(false)
	/** `/copy` owns this exact response snapshot until selection or cancellation. */
	const [copyPicker, setCopyPickerState] = useState<CopyPickerState | null>(null)
	const copyPickerRef = useRef<CopyPickerState | null>(null)
	const copyPickerCommittedRef = useRef<CopyPickerState | null>(null)
	const {
		selection: selectedCopy,
		selectionRef: selectedCopyRef,
		setSelection: setSelectedCopy,
	} = useSelectionIndex(0)
	const setCopyPicker = useCallback((next: CopyPickerState | null) => {
		copyPickerRef.current = next
		if (next === null) copyPickerCommittedRef.current = null
		setCopyPickerState(next)
	}, [])
	useEffect(() => {
		copyPickerCommittedRef.current = copyPicker
	}, [copyPicker])
	/** Bare `/skills`: the rows and the cursor, read synchronously by the key handler. */
	const [skillsManager, setSkillsManagerState] = useState<ManagerState | null>(null)
	const skillsManagerRef = useRef<ManagerState | null>(null)
	const setSkillsManager = useCallback((next: ManagerState | null) => {
		skillsManagerRef.current = next
		setSkillsManagerState(next)
	}, [])
	/** Bare `/plugin`: the tabs and the cursor, read synchronously by the key handler. */
	const [pluginScreen, setPluginScreenState] = useState<PluginScreenState | null>(null)
	const pluginScreenRef = useRef<PluginScreenState | null>(null)
	const setPluginScreen = useCallback((next: PluginScreenState | null) => {
		pluginScreenRef.current = next
		setPluginScreenState(next)
	}, [])
	/** Bare `/schedule`: the jobs, the view and the cursor, read by the key handler. */
	const [scheduleScreen, setScheduleScreenState] = useState<ScheduleScreenState | null>(null)
	const scheduleScreenRef = useRef<ScheduleScreenState | null>(null)
	const setScheduleScreen = useCallback((next: ScheduleScreenState | null) => {
		scheduleScreenRef.current = next
		setScheduleScreenState(next)
	}, [])
	/** One key's work at a time: a second press while it runs would start it again. */
	const scheduleScreenBusyRef = useRef(false)
	const scheduleValueRef = useRef<(at: ScheduleValue, value: string) => void>(() => {})
	/** Bumped when the screen opened a waiting run, so the paused turn is continued. */
	const [scheduledResumeRequest, setScheduledResumeRequest] = useState(0)
	/** Finite slash-command choice owned synchronously until apply or cancel. */
	const [providerSetup, setProviderSetup] = useState(false)
	const [choicePicker, setChoicePickerState] = useState<ChoicePickerState | null>(null)
	const choicePickerRef = useRef<ChoicePickerState | null>(null)
	const [choiceQuery, setChoiceQuery] = useState('')
	const choiceQueryRef = useRef('')
	/**
	 * Exact chooser React has committed. The synchronous owner ref is needed to
	 * block queue/goal work immediately, but it must not accept the Return key
	 * that created it before a menu has existed in the rendered tree.
	 */
	const choicePickerCommittedRef = useRef<ChoicePickerState | null>(null)
	const commandPickerSubmitRef = useRef<(command: string) => void>(() => {})
	/** A command line the person confirmed to run against the conversation while an agent was viewed. */
	const mainCommandConfirmedRef = useRef<string | null>(null)
	const {
		selection: selectedChoice,
		selectionRef: selectedChoiceRef,
		setSelection: setSelectedChoice,
	} = useSelectionIndex(0)
	/** Picks a model by `provider/model`; assigned once `selectModelIntent` exists. */
	const chooseModelRef = useRef<(query: string, keep?: 'default' | 'conversation') => void>(
		() => {},
	)
	/** What was queued behind a command that waited for the reply, while that command starts. */
	const resumeOpeningRef = useRef(false)
	const resumeSwitchingRef = useRef(false)
	/** A launch that asked for the picker: its message is for the conversation chosen there. */
	const launchAwaitsChoiceRef = useRef(initialCtx.openResumePicker !== undefined)
	const queuedBehindCommandRef = useRef<ReturnType<typeof roundQueue.items> | null>(null)
	const setChoicePicker = useCallback((next: ChoicePickerState | null) => {
		choicePickerRef.current = next
		choiceQueryRef.current = ''
		setChoiceQuery('')
		if (next === null) choicePickerCommittedRef.current = null
		setChoicePickerState(next)
	}, [])
	// A painted menu must already accept its first key. A passive effect can
	// run after Ink flushes that frame, leaving the ownership fence closed.
	useLayoutEffect(() => {
		choicePickerCommittedRef.current = choicePicker
	}, [choicePicker])
	/** Host-owned text decision; its value never enters model prompt history. */
	const [textPrompt, setTextPromptState] = useState<TextPromptState | null>(null)
	const textPromptRef = useRef<TextPromptState | null>(null)
	const textPromptTokenRef = useRef(0)
	/** What the session was warned about and has not dismissed. */
	const [sessionWarnings, setSessionWarnings] = useState<readonly SessionWarning[]>([])
	const sessionWarningsRef = useRef<readonly SessionWarning[]>([])
	const raiseWarning = useCallback((source: string, text: string) => {
		sessionWarningsRef.current = addWarning(sessionWarningsRef.current, source, text)
		setSessionWarnings(sessionWarningsRef.current)
	}, [])
	/** What the `/presets` screens ask of the app; assigned where a message can be sent. */
	const presetHostRef = useRef<PresetHost | null>(null)
	const panelHostRef = useRef<PanelHost | null>(null)
	const configHostRef = useRef<ConfigHost | null>(null)
	const configRowsRef = useRef<readonly ConfigRow[]>([])
	/** The list the settings screen was opened from, which its Esc goes back to. */
	const configParentRef = useRef<ChoicePickerState | undefined>(undefined)
	/** What picks held to this conversation replaced; a new conversation puts it back. */
	const conversationPickRef = useRef<{
		model?: { readonly prefs: Preferences; readonly auto: boolean }
		effort?: { readonly was: ReasoningEffort | undefined }
	}>({})
	/** The default level was asked for by name, so the saved one is not sent in its place. */
	const effortDefaultHeldRef = useRef(initialCtx.launchSettings?.defaultEffort === true)
	/** What the two memory switches were when each conversation started, across sessions rebuilt. */
	const memorySwitchesRef = useRef(new Map<string, { recall: boolean; generate: boolean }>())
	/** The settings screen to come back to once what one of its rows opened is closed. */
	const configReturnRef = useRef<{ readonly screen: ConfigScreenState; seen: boolean } | null>(null)
	/** What the first rows of `/memory` ask of the app: flip a switch, open a file. */
	const memoryHostRef = useRef<{
		readonly toggle: (
			key: string,
			owner: AgentSession,
			items: readonly ManagedMemory[],
			row: number,
		) => void
		readonly edit: (path: string) => void
	} | null>(null)
	/** The question a panel's text prompt is asking. */
	const panelQuestionRef = useRef<Parameters<PanelHost['ask']>[0] | null>(null)
	const keymapHostRef = useRef<KeymapHost | null>(null)
	const hooksHostRef = useRef<HooksHost | null>(null)
	/** `/statusline <words>` was asked: the setting is read again when a reply ends. */
	const statusLineSetupRef = useRef(false)
	/** The decision-model connect flow: what has been typed so far, and who handles each answer. */
	const decisionDraftRef = useRef<SetupDraft | null>(null)
	const decisionOfferPendingRef = useRef(false)
	/** Computer use ran with no decision model: the offer waits for the turn to end, once per session. */
	const cuOfferPendingRef = useRef(false)
	const cuOfferMadeRef = useRef(false)
	/** Which record the current decision flow answers to: the model pick's, or the computer-use offer's. */
	const decisionRecordRef = useRef<'pick' | 'computer-use'>('pick')
	// The subscription the open offer would connect, when it is the "through your plan" offer.
	const decisionOfferRouteRef = useRef<DecisionSubscriptionRoute | null>(null)
	// Whether the privacy line of the subscription was already said at the offer, so it is not said twice.
	const decisionPrivacyGateRef = useRef(createPrivacyLineGate())
	// The conversation whose decision calls are counted; read at each call, since a window can move between them.
	const decisionSessionId = useCallback(() => {
		const id = scopeRef.current?.sessionId
		return id === undefined ? undefined : String(id)
	}, [])
	const decisionStartCheckedRef = useRef(false)
	const decisionChooseRef = useRef<
		| ((
				value: string,
				step: 'offer' | 'cu-offer' | 'use-found' | 'where' | 'kind' | 'model' | 'local' | 'pull',
		  ) => void)
		| null
	>(null)
	/** The OpenRouter decision models last listed, for picking another after one is refused. */
	const decisionModelsRef = useRef<readonly OpenRouterDecisionModel[] | null>(null)
	/** The list shown for "On this computer", kept so a "No" to a download can go back to it. */
	const decisionLocalRef = useRef<LocalChoices | null>(null)
	const decisionPullRef = useRef<Extract<LocalCandidate, { kind: 'pull' }> | null>(null)
	const decisionSubmitRef = useRef<((step: DecisionStep, value: string) => void) | null>(null)
	const [connectedDecision, setConnectedDecision] = useState<DecisionConfig | null>(null)
	const accountLoginRef = useRef<AbortController | null>(null)
	const accountWizardRef = useRef<AccountWizard | null>(null)
	const pendingAccountSwitchRef = useRef<{
		readonly account: Account
		readonly reason: 'user_switch' | 'limit_switch'
		readonly resubmit: QueuedPrompt | null
		readonly generation: number
	} | null>(null)
	/** The account this conversation runs under, when not the provider's usual sign-in. */
	const sessionAccountRef = useRef<{
		readonly id: string
		readonly reason: 'start' | 'user_switch' | 'limit_switch'
	} | null>(null)
	/** Why the next session build binds an account; read once by `hydrateSession`. */
	const accountReasonRef = useRef<'start' | 'user_switch' | 'limit_switch' | null>(null)
	/** A resumed conversation's recorded account, applied by the first session build. */
	const resumeAccountRef = useRef<string | null>(null)
	const accountFellBackNoticeRef = useRef<string | null>(null)
	const accountLists = useMemo(() => accountModelLists(() => sessionAccountRef.current?.id), [])
	const lastHumanTurnRef = useRef<QueuedPrompt | null>(null)
	/** What was armed for the reply last run, kept for when it goes on. */
	const armedTriggersRef = useRef<{ turnId: TurnId; triggers: readonly TriggerId[] } | null>(null)
	const setTextPrompt = useCallback((next: TextPromptState | null) => {
		textPromptRef.current = next
		setTextPromptState(next)
	}, [])
	const [sideChat, setSideChat] = useState<SideChatState | null>(null)
	const sideChatRef = useRef<SideChat | null>(null)
	const sideChatSpendRef = useRef<{ sessionId: SessionId; turnId: TurnId } | null>(null)
	const closeSideChat = useCallback(() => {
		sideChatRef.current?.close()
		sideChatRef.current = null
		setSideChat(null)
	}, [])
	useEffect(() => () => sideChatRef.current?.close(), [])
	const [composerDraft, setComposerDraft] = useState<ComposerDraft | null>(null)
	const [composerHasDraft, setComposerHasDraft] = useState(false)
	// The rows the message box takes now (its margin, rules, update row and draft lines), measured
	// after each frame, so the workflow detail above it leaves them room on a short terminal.
	const composerBoxRef = useRef<DOMElement>(null)
	const [composerBoxRows, setComposerBoxRows] = useState(4)
	// The composer is in shell mode (a leading `!`): the frame turns green.
	const [composerShell, setComposerShell] = useState(false)
	const composerShellRef = useRef(false)
	const onShellModeChange = useCallback((on: boolean) => {
		composerShellRef.current = on
		setComposerShell(on)
	}, [])
	// A history search in the box owns Ctrl+C: it backs out of the search only.
	const composerSearchingRef = useRef(false)
	// `tui.editorMode`: `/vim` flips it for this run; the box tells the footer which vim mode it is in.
	const [editorMode, setEditorMode] = useState<EditorMode>(ctx.tui?.editorMode ?? 'normal')
	const [vimIndicator, setVimIndicator] = useState<VimIndicator | null>(null)
	// Esc is the box's while vim is in INSERT or VISUAL or a command is half typed. The ref follows
	// the last render, so a key that the box changes the mode on still reads the mode it had.
	const vimOwnsEscapeRef = useRef(false)
	vimOwnsEscapeRef.current = vimIndicator?.ownsEscape === true
	const setComposerSearching = useCallback((searching: boolean) => {
		composerSearchingRef.current = searching
	}, [])
	// A turn a tool paused for a person (`ToolResult.handoff`), while its
	// notice is the newest thing on screen: Enter continues it, Esc stops it.
	// The ref is what the key handler reads; the state is what the footer shows.
	/**
	 * The stream of the turn running now, so a tool's own screen can close the
	 * reply it streamed before the tool ran. The kernel hands the tool's start
	 * to this loop only when its batch settles, so a reply streamed with a
	 * tool call stays pending while that tool asks the operator something; a
	 * row written then (the schedule tool's confirmation) cannot reach
	 * scrollback past the pending reply, and the top of a tall one was cut
	 * off while the operator was asked about it.
	 */
	const liveStreamRef = useRef<StreamState | null>(null)
	const [handoffPark, setHandoffParkState] = useState<HandoffPark | null>(null)
	const handoffParkRef = useRef<HandoffPark | null>(null)
	const setHandoffPark = useCallback((value: HandoffPark | null) => {
		handoffParkRef.current = value
		setHandoffParkState(value)
		peersRef.current?.publish()
	}, [])
	/**
	 * Ends the wait for a usage limit, where the person has left what it was waiting for. A paused
	 * reply stays paused. Answers whether something was in fact waiting.
	 */
	const endLimitWait = useCallback((): boolean => {
		const park = handoffParkRef.current
		if (!park) return false
		if (park.spentAllowance) {
			setHandoffPark(null)
			return park.autoResume !== undefined
		}
		if (park.autoResume?.account === undefined) return false
		const { autoResume: _ended, ...held } = park
		setHandoffPark(held)
		return true
	}, [setHandoffPark])
	/** `accountSwitchBlocked`, for the wait's timer, which is set up before it. */
	const accountSwitchBlockedRef = useRef<() => boolean>(() => true)
	/** Usage limits met in a row while waiting them out, since the person last acted. */
	const limitHitsRef = useRef(0)
	/** The person's own reply that paused, so that going on with it is still theirs. */
	const ownPausedRef = useRef<{ turnId: string; prompt: QueuedPrompt } | null>(null)
	/** How many tries a paused reply has made by itself since the person last acted. */
	const autoResumeAttemptRef = useRef(0)
	/** How many of those waited out a usage limit: a lost connection's schedule does not count them. */
	const limitTriesRef = useRef(0)
	// Continues a sign-in watch made by itself since the person last acted, and
	// the pause whose watch ran out (so it is not started again).
	const signInAutoResumesRef = useRef(0)
	const signInWatchGaveUpRef = useRef<string | null>(null)
	const signInWatchStartRef = useRef<{ turnId: string; at: number } | null>(null)
	// A tool paused this conversation for a person and the pause has not been
	// answered or stopped since: Enter on an empty composer tries it even when
	// the on-screen pause was lost.
	const pausedTurnMayBeWaitingRef = useRef(false)
	/**
	 * The row that says a reply is paused while it mends itself. Every failed try
	 * rewrites this one row instead of adding another; it is forgotten when the
	 * run of tries ends (`autoResumeAttemptRef` back to 0).
	 */
	const selfMendingPauseRowRef = useRef(new SelfMendingPauseRow())
	/** Redraws the countdown in the hint line once a second while a pause mends itself. */
	const [, setAutoResumeTick] = useState(0)
	const composerDraftTokenRef = useRef(0)
	/**
	 * The message the running turn was started by, while the model has shown nothing
	 * of an answer: Esc then gives it back to the box (see `planTakeBack`).
	 */
	const takeBackRef = useRef<{
		readonly token: object
		readonly rowIds: readonly string[]
		readonly prompt: HumanQueuedPrompt
		answered: boolean
	} | null>(null)
	/** The turn whose message went back to the box: its message is not part of the next send's history. */
	const takenBackTurnRef = useRef<object | null>(null)
	const messagesNowRef = useRef<readonly TranscriptMessage[]>([])
	/** Cards that arrive while the message box holds something unsent wait here (`card-gate.ts`). */
	const inputHeldRef = useRef<(() => boolean) | null>(null)
	const [inputHeld, setInputHeld] = useState(false)
	/** The same for the side conversation's box. */
	const sideInputHeldRef = useRef<(() => boolean) | null>(null)
	const [sideInputHeld, setSideInputHeld] = useState(false)
	const [cardsHeld, setCardsHeld] = useState(false)
	/** How the last turn ended, for the terminal's status. */
	const turnEndRef = useRef<import('./program-status.js').TurnEnd | undefined>(undefined)
	const cardGateRef = useRef<CardGate | null>(null)
	if (cardGateRef.current === null) {
		cardGateRef.current = new CardGate(
			// A draft kept aside while its chooser is open is still the box's.
			() =>
				inputHeldRef.current?.() === true ||
				sideInputHeldRef.current?.() === true ||
				chooserDraftRef.current !== null,
			() => setCardsHeld(cardGateRef.current?.holding === true),
		)
	}
	const cardGate = cardGateRef.current
	// Above the next effect on purpose: in the commit that closes a chooser the draft is still
	// `chooserDraftRef`'s, so nothing is drawn over it. A draft on its way into the box counts too.
	// What the message opened (a picker, an editor, a panel) stays in front until it closes.
	useEffect(() => {
		if (
			composerDraft === null &&
			phase === 'ready' &&
			externalEditorRequest === null &&
			!providerSetup &&
			textPromptRef.current === null &&
			choicePickerRef.current === null &&
			copyPickerRef.current === null &&
			jobSurfaceRef.current === null
		)
			cardGate.release()
	})
	// A chooser a key opened has closed and the conversation is back: the draft
	// typed before it returns, once. Choosers other than that key's never carry one.
	useEffect(() => {
		const kept = chooserDraftRef.current
		if (!kept || phase !== 'ready' || choicePicker !== null) return
		chooserDraftRef.current = null
		composerDraftTokenRef.current += 1
		setComposerDraft({ token: composerDraftTokenRef.current, ...kept })
	}, [phase, choicePicker])
	/** Bounded child session projection published by the current AgentSession. */
	const [subagents, setSubagentsState] = useState<readonly SubagentActivity[]>([])
	const subagentsRef = useRef<readonly SubagentActivity[]>([])
	/** The `workflow` tool's runs; their agents reach `subagents` as projected rows. */
	const [workflowRuns, setWorkflowRuns] = useState<readonly WorkflowRunView[]>([])
	const workflowRunsRef = useRef<readonly WorkflowRunView[]>([])
	// Ended background work leaves the Background list after a short grace
	// (`./background-eviction.ts`); this clock moves when the next row is due to go.
	const [bgNow, setBgNow] = useState(() => Date.now())
	// A change to the work reads the clock afresh, so a row that ended long ago leaves at once.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the work is what moves; the clock is only read.
	useEffect(() => {
		setBgNow(Date.now())
	}, [jobSnapshot.jobs, subagents])
	// One timer for the next row due to go. It re-arms on every move of the clock,
	// so rows that end at different times each get their own, and it is cleared on unmount.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `bgNow` is the signal to arm the next timer; the effect reads the clock itself.
	useEffect(() => {
		const now = Date.now()
		const due = nextEvictionAt(jobSnapshot.jobs, subagents, now)
		if (due === undefined) return
		const timer = setTimeout(() => setBgNow(Date.now()), due - now + 1)
		return () => clearTimeout(timer)
	}, [jobSnapshot.jobs, subagents, bgNow])
	/** Background work running now: commands, monitors, background agents and workflow runs. */
	const runningBackgroundNow = useCallback((): BackgroundRunningCounts => {
		const jobs = idleStateRef.current.session?.jobs?.() ?? []
		return runningBackgroundBreakdown({
			jobs,
			agents: subagentsRef.current.filter(
				(agent) => agent.replayed !== true && !isWorkflowRunAgent(agent),
			),
			runningWorkflows: workflowRunsRef.current.filter((run) => run.status === 'running').length,
		})
	}, [])
	/**
	 * The parent's own commentary on the work it is coordinating, from the same
	 * monitor and the same subscription as the rows below it. Read through the
	 * optional reader, so a source that publishes no narration is simply a
	 * session with none.
	 */
	const [narration, setNarration] = useState<readonly SubagentNarrationLine[]>([])
	const [agentSurface, setAgentSurfaceState] = useState<AgentSurface | null>(null)
	/**
	 * The agents rail's keyboard focus: `main`, a row's view id, or null when the
	 * composer owns the keys. The ref is what the key handler reads, because a
	 * burst of keys arrives before React commits the state.
	 */
	const [railFocus, setRailFocusState] = useState<string | null>(null)
	/** The person opened the folded `N idle agents` row: every idle teammate has its own row. */
	const [teamIdleOpen, setTeamIdleOpen] = useState(false)
	/** How many idle teammates the rail folds into one row now. */
	const teamFoldedRef = useRef(0)
	const railFocusRef = useRef<string | null>(null)
	/** Running background shells, read by key handlers that run before the render that counts them. */
	const shellCountRef = useRef(0)
	const setRailFocus = useCallback((next: string | null) => {
		railFocusRef.current = next
		setRailFocusState(next)
	}, [])
	/** Agents the operator cleared with `x` after they finished. */
	const [dismissedAgents, setDismissedAgents] = useState<ReadonlySet<string>>(() => new Set())
	/** Clock for the rail's 30 s finished-agent lifetime; moved only when a row is due to leave. */
	const [railNow, setRailNow] = useState(() => Date.now())
	/** The agent on screen, kept on the rail however it ended. */
	const pinnedViewId = agentSurface?.kind === 'transcript' ? agentSurface.selectedId : null
	const railRowsRef = useRef<readonly SubagentActivity[]>([])
	const railWorkflowsRef = useRef<readonly RailWorkflow[]>([])
	const railJustFocusedRef = useRef(false)
	/** ctrl+x was the last key on the rail: ctrl+k next stops every running agent. */
	const railChordRef = useRef<{ input: string; key: KeyEvent } | null>(null)
	/** The first press of the stop-all chord is waiting for its second (3 s). */
	const stopAllArmedRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	/** The team of this conversation: its members now and the shared task list. */
	const [teamSnap, setTeamSnap] = useState<TeamSnapshot>(EMPTY_TEAM)
	const teamSnapRef = useRef<TeamSnapshot>(EMPTY_TEAM)
	const refreshTeamRef = useRef<() => void>(() => {})
	/** The teammate whose `x` asked for a second press, shown on the key line for a moment. */
	const [teamStopAsked, setTeamStopAsked] = useState<string | null>(null)
	const teamStopArmedRef = useRef<{ viewId: string; at: number } | null>(null)
	const teamStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	useEffect(() => {
		const source = session?.team
		if (!source) {
			teamSnapRef.current = EMPTY_TEAM
			refreshTeamRef.current = () => {}
			setTeamSnap(EMPTY_TEAM)
			return
		}
		let live = true
		const take = (next: TeamSnapshot) => {
			if (!live || sameTeamSnapshot(teamSnapRef.current, next)) return
			teamSnapRef.current = next
			setTeamSnap(next)
		}
		const refreshMembers = () => {
			take({ members: source.members(), tasks: teamSnapRef.current.tasks })
		}
		const refresh = () => {
			refreshMembers()
			void source.tasks().then(
				(tasks) => take({ members: teamSnapRef.current.members, tasks }),
				() => {},
			)
		}
		refreshTeamRef.current = refreshMembers
		refresh()
		const off = source.subscribe(refresh)
		return () => {
			live = false
			off()
		}
	}, [session])
	// biome-ignore lint/correctness/useExhaustiveDependencies: `subagents` is what moves; a member's row appears with its first event.
	useEffect(() => {
		refreshTeamRef.current()
	}, [subagents])
	useEffect(
		() => () => {
			if (teamStopTimerRef.current) clearTimeout(teamStopTimerRef.current)
		},
		[],
	)
	/** The agent whose transcript the main screen shows, or null when it shows the conversation. */
	const viewingAgentRef = useRef<string | null>(null)
	const viewRailRowsRef = useRef(0)
	/** One plain sentence about the last message to the viewed agent that could not go. */
	const [viewNotice, setViewNotice] = useState<string | undefined>(undefined)
	// A finished agent leaves the rail 30 s after it ended: sleep until the next
	// one is due instead of ticking, so a quiet session renders nothing.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `railNow` is not read here; moving it is what re-arms the timer for the next agent due to leave.
	useEffect(() => {
		const wait = railNextEviction(
			subagents,
			Date.now(),
			workflowRuns,
			teamRailOf(teamSnap, subagents, Date.now(), teamIdleOpen, pinnedViewId),
		)
		if (wait === undefined) return
		const timer = setTimeout(() => setRailNow(Date.now()), wait + 20)
		timer.unref?.()
		return () => clearTimeout(timer)
	}, [subagents, workflowRuns, railNow, teamSnap, teamIdleOpen, pinnedViewId])
	// The rail cannot keep the keyboard once it has nothing to show.
	const railHasRows =
		railAgents(
			subagents,
			railNow,
			dismissedAgents,
			pinnedViewId,
			teamRailOf(teamSnap, subagents, railNow, teamIdleOpen, pinnedViewId),
		).length > 0 ||
		(teamRailOf(teamSnap, subagents, railNow, teamIdleOpen, pinnedViewId)?.plan.folded ?? 0) > 0 ||
		railWorkflows(subagents, railNow, dismissedAgents, workflowRuns).length > 0
	// The footer's shell pill is the rail's first stop, so shells keep it focused too.
	const footerHasShells = backgroundJobs.some((job) => job.status === 'running')
	useEffect(() => {
		if (!railHasRows && !footerHasShells && railFocus !== null) setRailFocus(null)
		else if (!footerHasShells && railFocus === SHELLS_FOCUS) setRailFocus(null)
	}, [railHasRows, footerHasShells, railFocus, setRailFocus])
	const [jobSurfaceState, setJobSurfaceState] = useState<JobSurface | null>(null)
	const jobSurface = jobSurfaceState?.ownerSession === session ? jobSurfaceState : null
	const jobSurfaceRef = useRef<JobSurface | null>(null)
	const jobSurfaceCommittedRef = useRef<JobSurface | null>(null)
	const setJobSurface = useCallback((next: JobSurface | null) => {
		const wasVisible = jobSurfaceCommittedRef.current !== null
		jobSurfaceRef.current = next
		if (next === null) jobSurfaceCommittedRef.current = null
		else if (wasVisible) jobSurfaceCommittedRef.current = next
		setJobSurfaceState(next)
	}, [])
	useLayoutEffect(() => {
		jobSurfaceCommittedRef.current = jobSurface
	}, [jobSurface])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => setJobSurface(null), [session, setJobSurface])
	const [jobClock, setJobClock] = useState(Date.now())
	const jobSurfaceOpen = jobSurface !== null
	useEffect(() => {
		// Open dialog, refresh each second: a timer the model sets while it is open must appear too.
		if (!jobSurfaceOpen) return
		const timer = setInterval(() => {
			setJobClock(Date.now())
			setTimerSnapshot(scheduleRef.current?.timers.list() ?? [])
			setJobSnapshot({ ownerSession: session, jobs: session?.jobs?.() ?? [] })
		}, 1000)
		return () => clearInterval(timer)
	}, [jobSurfaceOpen, session])
	const agentSurfaceRef = useRef<AgentSurface | null>(null)
	const agentSurfaceCommittedRef = useRef<AgentSurface | null>(null)
	const childMessageLifetimeRef = useRef(new AbortController())
	const setAgentSurface = useCallback((next: AgentSurface | null) => {
		const wasVisible = agentSurfaceCommittedRef.current !== null
		agentSurfaceRef.current = next
		if (next === null) agentSurfaceCommittedRef.current = null
		// Only opening the surface needs a paint fence. Once the operator has
		// seen it, navigation may update the state object several times in one
		// terminal input burst; those updates remain actionable immediately.
		else if (wasVisible) agentSurfaceCommittedRef.current = next
		setAgentSurfaceState(next)
	}, [])
	useEffect(() => {
		agentSurfaceCommittedRef.current = agentSurface
	}, [agentSurface])
	/**
	 * Children of this conversation's earlier turns, rebuilt from their own
	 * session logs, kept apart from the live monitor's own snapshot.
	 *
	 * A ref and not state because it is an input to `replaceSubagents`, which
	 * runs from the monitor's subscription: holding it as state would make
	 * every saved row arrive one render after the live rows it belongs beside.
	 */
	const savedSubagentsRef = useRef<readonly SubagentActivity[]>([])
	/** Revokes an in-flight evidence read whose session or conversation is gone. */
	const savedSubagentsTokenRef = useRef(0)
	const withSavedSubagents = useCallback(
		(live: readonly SubagentActivity[]): readonly SubagentActivity[] => {
			const saved = savedSubagentsRef.current
			if (saved.length === 0) return live
			// A child the live monitor still holds wins over its own saved copy:
			// both describe one child session, and only one of the two is attached
			// to anything. Saved rows land after the live ones, so a cohort that is
			// still running keeps the top of the list.
			const liveSessionIds = new Set(
				live.map((agent) => agent.sessionId).filter((id): id is string => id !== undefined),
			)
			return [
				...live,
				...saved.filter((agent) => !agent.sessionId || !liveSessionIds.has(agent.sessionId)),
			]
		},
		[],
	)
	const replaceSubagents = useCallback(
		(incoming: readonly SubagentActivity[]) =>
			replaceSubagentsIn(
				{
					setSubagentsState,
					subagentsRef,
					workflowRunsRef,
					agentSurfaceRef,
					setAgentSurface,
					withSavedSubagents,
				},
				incoming,
			),
		[setAgentSurface, withSavedSubagents],
	)
	const idRef = useRef<number>(0)
	const nextId = useCallback(() => {
		idRef.current += 1
		return `m${idRef.current}`
	}, [])
	showAutoDefaultNoticeRef.current = () => {
		if (autoDefaultNoticeShownRef.current) return false
		autoDefaultNoticeShownRef.current = true
		if (hasSeenAutoModeDefaultNotice()) return false
		try {
			markAutoModeDefaultNoticeSeen()
		} catch {
			// An unwritable home costs a repeat of the notice next time.
		}
		const id = nextId()
		setMessages((previous) => [
			...previous,
			{
				id,
				role: 'system',
				content: `${AUTO_MODE_DEFAULT_NOTICE_TITLE}\n${AUTO_MODE_DEFAULT_NOTICE_BODY}`,
				kind: 'announcement' as const,
			},
		])
		return true
	}
	const takeThinking = useCallback(() => {
		const text = thinkingForNextRowRef.current
		if (text.trim() === '') return undefined
		thinkingForNextRowRef.current = ''
		return text
	}, [])
	const readSearchGroup = useReadSearchGroup(setMessages, nextId, takeThinking)
	/**
	 * Re-reads what this conversation's finished children left on disk.
	 *
	 * Called when a session is installed, whenever the conversation the scope
	 * names changes — a resume is the whole point of this: the children worth
	 * opening belong to the runs of the conversation just switched TO — and
	 * whenever the cockpit is opened, which is what recovers a child the live
	 * monitor's eighty-agent bound has since evicted. All three are reads of
	 * directories that are already there; nothing is created, and a failure
	 * leaves the live rows untouched.
	 */
	const hydrateSavedChildren = useCallback(async (): Promise<void> => {
		const read = session?.savedChildren
		if (!read) return
		const token = ++savedSubagentsTokenRef.current
		let saved: readonly SubagentActivity[]
		try {
			saved = await read()
		} catch {
			// Saved evidence is an extra view over a directory that may not exist
			// yet, or may not be readable. Not finding it is not a reason to
			// disturb a session whose live children are fine.
			return
		}
		if (token !== savedSubagentsTokenRef.current) return
		savedSubagentsRef.current = saved
		// The rows of the agents a resumed conversation launched, where it launched them.
		setMessages((rows) => withSavedAgentRows(rows, saved, nextId, agentCallsOn))
		replaceSubagents(session?.subagents?.getSnapshot() ?? [])
	}, [agentCallsOn, nextId, replaceSubagents, session])
	const openCockpitFromCurrentRows = useCallback(
		() => openCockpitFromCurrentRowsIn({ subagentsRef, workflowRunsRef, setAgentSurface }),
		[setAgentSurface],
	)
	/**
	 * Enter on a workflow row: the cockpit, opened on that workflow's phases
	 * (or its agents when it has one phase), on the phase still moving. Esc
	 * walks back to the row.
	 */
	const openWorkflowFromRail = useCallback(
		(groupId: string, railReturn?: string): boolean => {
			const workflow = agentWorkflows(subagentsRef.current, workflowRunsRef.current).find(
				(item) => item.id === groupId,
			)
			const live = (agent: SubagentActivity): boolean =>
				agent.status === 'starting' || agent.status === 'queued' || agent.status === 'working'
			const phase = workflow?.phases.find((item) => item.agents.some(live)) ?? workflow?.phases[0]
			const agent = phase?.agents.find(live) ?? phase?.agents[0]
			if (!workflow || !phase || (!agent && workflow.runId === undefined)) return false
			setAgentSurface({
				kind: 'cockpit',
				selectedPhaseId: phase.id,
				selectedId: agent?.viewId ?? '',
				focus: cockpitEntryFocus(workflow),
				...(railReturn !== undefined ? { railReturn } : {}),
			})
			return true
		},
		[setAgentSurface],
	)
	/** The most recent cockpit request, so an older one cannot report on its behalf. */
	const cockpitOpenTokenRef = useRef(0)
	/**
	 * `←` on an empty composer, `↓` and `/tasks` Enter: open the cockpit, and when nothing is on screen
	 * yet, WAIT for the saved evidence before answering.
	 *
	 * The waiting is the point. A conversation's children may exist only on
	 * disk — evicted by the eighty-agent bound, or written by a process that
	 * has since exited — and that read is asynchronous. Answering from the
	 * rows already up would make the first press after a resume report an
	 * absence that the read, still in flight, was about to disprove. Rows that
	 * ARE up open immediately and refresh the saved ones behind the screen, so
	 * the common case pays nothing for this.
	 */
	const openAgentCockpit = useCallback(async (): Promise<boolean> => {
		if (openCockpitFromCurrentRows()) {
			void hydrateSavedChildren()
			return true
		}
		const token = ++cockpitOpenTokenRef.current
		await hydrateSavedChildren()
		// A later request owns the screen now. Reporting `false` here would put
		// an empty-state line under a cockpit that request is about to open.
		if (token !== cockpitOpenTokenRef.current) return true
		return openCockpitFromCurrentRows()
	}, [hydrateSavedChildren, openCockpitFromCurrentRows])
	/**
	 * Empty-composer ↓: move into the agents rail when it has rows, otherwise
	 * open the cockpit for the saved children it can still show.
	 */
	/** Moves the keyboard into the task rows under the status line; false when there is nothing to enter. */
	const enterAgentRail = useCallback((): boolean => {
		const first =
			// Viewing an agent, ↓ lands on its own row: one more ↑ reaches `main`.
			viewingAgentRef.current ??
			(shellCountRef.current > 0 ? SHELLS_FOCUS : undefined) ??
			railRowsRef.current[0]?.viewId ??
			(teamFoldedRef.current > 0 ? TEAM_IDLE_FOLD_FOCUS : undefined) ??
			railWorkflowsRef.current[0]?.focusId
		if (first && (agentSurfaceRef.current === null || viewingAgentRef.current !== null)) {
			// The ↓ that gets here is also dispatched to App's own key handler in
			// the same tick, which must not read it as the first step inside the rail.
			railJustFocusedRef.current = true
			setTimeout(() => {
				railJustFocusedRef.current = false
			}, 0)
			setRailFocus(first)
			return true
		}
		return false
	}, [setRailFocus])
	const focusAgentRail = useCallback(() => {
		if (enterAgentRail()) return
		// A typed draft only ever goes into rows; the cockpit is for an empty box.
		if (composerHasDraftRef.current) return
		void openAgentCockpit()
	}, [openAgentCockpit, enterAgentRail])
	/** The Background dialog `/tasks` opens; the footer's pill reaches the same one. */
	const openBackgroundTasks = useCallback(() => {
		if (!session) return
		const current = session.jobs?.() ?? []
		setJobSnapshot({ ownerSession: session, jobs: current })
		setJobClock(Date.now())
		const timers = scheduleRef.current?.timers.list() ?? []
		setTimerSnapshot(timers)
		const entries = listedBackgroundRows(current, subagentsRef.current, timers, Date.now())
		setJobSurface({
			ownerSession: session,
			selectedKey: (entries.find(isRowRunning) ?? entries[0])?.key ?? null,
			detailKey: null,
			tailOffset: 0,
		})
	}, [session, setJobSurface])
	/**
	 * What Enter on a rail row, or a click on it, does: `main` is the way back to the conversation,
	 * the shell pill opens the background tasks, a workflow opens its detail and an agent its
	 * transcript. The keyboard goes back to the box.
	 */
	const activateRailRow = useCallback(
		(target: string) => {
			setRailFocus(null)
			const flow = railWorkflowsRef.current.find((item) => item.focusId === target)
			const agent = railRowsRef.current.find((item) => item.viewId === target)
			if (target === 'main') {
				// `main` is the way back from a viewed agent to the conversation, and from the
				// conversation itself the overview of its agents.
				if (viewingAgentRef.current !== null) setAgentSurface(null)
				else void openAgentCockpit()
			} else if (target === SHELLS_FOCUS) {
				openBackgroundTasks()
			} else if (target === TEAM_IDLE_FOLD_FOCUS) {
				// The folded row opens: the idle teammates get rows of their own, and the keyboard stays on the first.
				setTeamIdleOpen(true)
				setRailFocus(teamSnapRef.current.members.find((m) => m.state === 'idle')?.viewId ?? null)
			} else if (flow) {
				openWorkflowFromRail(flow.id, flow.focusId)
			} else if (agent) {
				setAgentSurface({
					kind: 'transcript',
					selectedPhaseId: agent.phaseId,
					selectedId: agent.viewId,
					returnFocus: 'agents',
					tailOffset: 0,
					fromRail: true,
				})
			}
		},
		[setRailFocus, setAgentSurface, openBackgroundTasks, openWorkflowFromRail, openAgentCockpit],
	)
	// What `/review` was typed with, for the target chosen after it.
	const reviewOptionsRef = useRef<ReviewOptions>({})
	// What was not typed in the command now being run from the queue.
	const queuedUntypedRef = useRef<readonly { start: number; end: number }[]>([])
	const reviewAsk = () => ({
		...reviewOptionsRef.current,
		trusted: (folder: string) => isTrusted(folder),
	})
	/** One git-backed review choice may be resolving while its visible picker remains authoritative. */
	const reviewChoiceInFlightRef = useRef<object | null>(null)
	const exitArmedRef = useRef<'Ctrl-C' | 'Ctrl-D' | null>(null)
	const abortRef = useRef<AbortController | null>(null)
	/**
	 * A prompt that holds the turn slot while it waits at the turn boundary,
	 * before it has an abort controller. An interrupt or a conversation switch
	 * takes the slot back by clearing this; the prompt then drops itself.
	 */
	const admissionRef = useRef<{ readonly prompt: QueuedPrompt | ResumePrompt } | null>(null)
	/** Identity of the turn allowed to notify when it settles. */
	const activeTurnTokenRef = useRef<object | null>(null)
	/** A tool can reserve a switch; only the owning turn's finalizer may publish it. */
	const pendingModelSwitchRef = useRef<PendingModelSwitch | null>(null)
	/**
	 * The `command` tool's way into this terminal. The session is built once and
	 * the terminal's state moves, so the tool holds the bridge and the bridge
	 * reads whatever the latest render put in the ref.
	 */
	const commandHostRef = useRef<Omit<CommandToolHost, 'catalogue'> | null>(null)
	const commandHostBridge = useRef<CommandToolHost>({
		catalogue: builtinCommandCatalogue(),
		unavailable: (name, args) => commandHostRef.current?.unavailable?.(name, args),
		run: (line, options) =>
			commandHostRef.current
				? commandHostRef.current.run(line, options)
				: Promise.resolve({
						kind: 'refused' as const,
						reason: 'The terminal is not ready to run commands.',
					}),
	}).current
	/** What a command run for the model printed, while one is running. */
	const commandCaptureRef = useRef<string[] | null>(null)
	/** Why a command run for the model was turned away before it reached its action. */
	const commandRefusalRef = useRef<string | null>(null)
	/** The host-command a submit just started, so the tool can wait for its answer. */
	const hostCommandSettledRef = useRef<Promise<void> | null>(null)
	const [modelSwitchVersion, setModelSwitchVersion] = useState(0)
	const cancelPendingModelSwitch = useCallback((): boolean => {
		const pending = pendingModelSwitchRef.current
		if (!pending) return false
		pendingModelSwitchRef.current = null
		pending.controller.abort(new Error('The pending model switch was cancelled.'))
		setModelSwitchVersion((version) => version + 1)
		return true
	}, [])
	/** Exact live-input owner; absent before provider admission and after settlement. */
	const activeTurnInboxRef = useRef<ActiveTurnInbox | null>(null)
	/** A broken terminal notification is reported once, not after every turn. */
	const notificationFailureShownRef = useRef(false)
	// When a key was last pressed: the idle notice is for a person who walked away.
	const lastKeyAtRef = useRef(Date.now())
	/**
	 * The sign-in attempt awaiting its authorization code, if any.
	 *
	 * A ref and not state: nothing renders from it, and a re-render between
	 * `/login` and `/login <address>` must not lose the verifier — without
	 * which the code that comes back cannot be exchanged for anything.
	 */
	const loginRef = useRef<SubscriptionLogin | null>(null)
	const codexLoginRef = useRef<CodexDeviceLogin | CodexBrowserLogin | null>(null)
	const loginAbortCleanupRef = useRef<(() => void) | null>(null)
	/** Revokes automatic first-run construction when this App no longer exists. */
	const [appLifetime] = useState(() => new AbortController())
	useEffect(() => () => appLifetime.abort(new Error('The Namzu TUI was closed.')), [appLifetime])
	// Where `@` looks, and the last time it looked: the list is read again when `@` opens.
	const mentionRootRef = useRef<{ cwd: string; respectGitignore: boolean } | null>(null)
	const mentionLoadRef = useRef<{ at: number; done: boolean } | null>(null)
	const loadMentionFiles = useCallback(() => {
		const root = mentionRootRef.current
		const last = mentionLoadRef.current
		if (!root || (last && (!last.done || Date.now() - last.at < MENTION_LIST_FRESH_MS))) return
		const load = { at: Date.now(), done: false }
		mentionLoadRef.current = load
		readMentions.current()
		void listMentionableFiles(root.cwd, appLifetime.signal, {
			respectGitignore: root.respectGitignore,
		}).then((files) => {
			load.done = true
			// A later session's list supersedes this one.
			if (!appLifetime.signal.aborted && mentionLoadRef.current === load)
				setMentionCandidates(files)
		})
	}, [appLifetime])
	const openMention = useCallback(() => {
		// The first time, the list read at the start is not current: it holds no conversations.
		if (!namingAskedRef.current) {
			namingAskedRef.current = true
			mentionLoadRef.current = null
		}
		loadMentionFiles()
	}, [loadMentionFiles])
	const listPaths = useCallback((typed: string) => listPathEntries(ctx.cwd, typed), [ctx.cwd])
	const cancelPendingLogin = useCallback(() => {
		loginAbortCleanupRef.current?.()
		loginAbortCleanupRef.current = null
		loginRef.current?.cancel()
		loginRef.current = null
		codexLoginRef.current?.cancel()
		codexLoginRef.current = null
	}, [])
	const runProbeRef = useRef<
		| ((options?: {
				readonly signal?: AbortSignal
				readonly announce?: boolean
				readonly signedIn?: SubscriptionProviderId
				readonly signedOut?: readonly ('anthropic' | 'codex')[]
		  }) => Promise<void>)
		| null
	>(null)
	useEffect(() => cancelPendingLogin, [cancelPendingLogin])
	/**
	 * The session currently holding resources, so a re-hydration can release the
	 * one it replaces. A `/model` switch builds a new session, and a tool
	 * server's child process outlives the object that opened it.
	 */
	const previousSessionRef = useRef<AgentSession | null>(null)
	/**
	 * A model picked while a reply ran, which the session's own provider serves.
	 * The running turn reads it before each request; it is dropped when the
	 * session is rebuilt, because the rebuilt session carries the model itself.
	 */
	/**
	 * A model picked while the conversation was held, applied to the session at
	 * the next boundary. `quiet` when the pick was already told and used live.
	 */
	const deferredModelRef = useRef<{
		readonly query: string
		readonly quiet: boolean
		/** The model named, for the line that says a declined pick was dropped. */
		readonly model?: string
		/** Picked while no refusal had happened in the running reply: the model it named was the one tried. */
		readonly beforeRefusal?: boolean
		/** The `pre_model_switch` hooks already answered when the pick was used live. */
		readonly hooked?: boolean
		/** How the pick is still to be kept: saved as the default, or held to this conversation. */
		readonly keep?: 'default' | 'conversation'
		/** Nothing was held by a failed reply when it was picked. */
		readonly beforeFailure?: boolean
	} | null>(null)
	/** The count of effort changes when the reply that a held pick belongs to began. */
	const heldPickEffortRef = useRef(0)
	/** Reviews being put together. Each keeps its place: nothing behind it starts before it. */
	const reviewsComposingRef = useRef(0)
	/**
	 * A review was asked for before anything that waits now, so it goes in front.
	 * After a failed reply it goes behind what that reply held, as a message does.
	 */
	const sendReview = useCallback(
		(review: QueuedPrompt) => {
			const waiting = roundQueueRef.current.items()
			const pause = roundQueueRef.current.pause()
			advanceQueueContinuation()
			replaceQueued(
				pause !== null && pause.source !== 'operator-interrupt'
					? [...waiting, review]
					: [review, ...waiting],
			)
		},
		[advanceQueueContinuation, replaceQueued],
	)
	const sendReviewWhenReady = useCallback(
		(text: Promise<string>, held: { attachments?: MessageAttachment[] } = {}) => {
			reviewsComposingRef.current += 1
			void text
				.then((text) => {
					if (!appLifetime.signal.aborted) sendReview({ kind: 'human', text, ...held })
				})
				.finally(() => {
					reviewsComposingRef.current -= 1
					setQueueSettleVersion((version) => version + 1)
				})
		},
		[appLifetime, sendReview],
	)
	/** Names being looked up in the model lists beside a reply. Nothing starts until they are settled. */
	const modelLookupsRef = useRef(0)
	/** Models asked for so far, and the latest of them that was found: an earlier one is then dropped. */
	const modelPicksRef = useRef(0)
	const modelFoundRef = useRef(0)
	const modelSwitchPending = (): boolean =>
		pendingModelSwitchRef.current !== null || modelLookupsRef.current > 0
	/**
	 * A refusal handed the running reply to a fallback model. The kernel's pin
	 * holds for the rest of that reply, so a pick made now is held, not used live.
	 */
	const refusalFallbackActiveRef = useRef(false)
	/** How the running reply began, for the lines that say when a change counts. */
	const replyBeganRef = useRef<{
		readonly fast: FastTier | undefined
		/** The count of effort changes as it began. */
		readonly effortChanges: number
		/** A trigger pinned the effort for the whole reply. */
		readonly effortPinned: boolean
	} | null>(null)
	const liveModelPickRef = useRef<{
		readonly session: AgentSession
		readonly model: string
	} | null>(null)
	/** Bumped when a session's effort levels arrive after it opened, to redraw what reads them. */
	const [, setReasoningVersion] = useState(0)
	/** The profile `/browser profile` chose, kept across session rebuilds. */
	const browserProfileRef = useRef<string | undefined>(undefined)
	/** The current session's browser, for notices written from event handlers. */
	const browserControlRef = useRef<BrowserControl | undefined>(undefined)
	/** The current session, for the review screen to name a computer-use control by its ref. */
	const reviewSessionRef = useRef<AgentSession | null>(null)
	useEffect(() => {
		browserControlRef.current = session?.browser
		reviewSessionRef.current = session
		addedFoldersRef.current = () => session?.directories?.list() ?? []
	}, [session])
	useEffect(() => {
		const source = session?.subagents
		childMessageLifetimeRef.current.abort(new Error('The conversation changed.'))
		childMessageLifetimeRef.current = new AbortController()
		wakeLedgerRef.current.clearDirectChild()
		setAgentSurface(null)
		savedSubagentsRef.current = []
		void hydrateSavedChildren()
		if (!source) {
			replaceSubagents([])
			setNarration([])
			return
		}
		const refresh = () => {
			replaceSubagents(source.getSnapshot())
			setNarration(source.getNarration?.() ?? [])
		}
		refresh()
		return source.subscribe(refresh)
	}, [hydrateSavedChildren, replaceSubagents, session, setAgentSurface])
	// The `workflow` tool's runs: their rows are projected into `subagents`, so a
	// change to a run re-reads the monitor through the same path. Runs from the
	// journals (opened by `/workflows`) ride along, read-only.
	const historicalWorkflowRunsRef = useRef<readonly WorkflowRunView[]>([])
	const publishWorkflowRuns = useCallback(() => {
		const live = session?.workflows?.runs() ?? []
		const known = new Set(live.map((run) => run.runId))
		const runs = [
			...live,
			...historicalWorkflowRunsRef.current.filter((run) => !known.has(run.runId)),
		]
		workflowRunsRef.current = runs
		setWorkflowRuns(runs)
		replaceSubagents(session?.subagents?.getSnapshot() ?? [])
	}, [replaceSubagents, session])
	useEffect(() => {
		historicalWorkflowRunsRef.current = []
		const source = session?.workflows
		if (!source) {
			workflowRunsRef.current = []
			setWorkflowRuns([])
			return
		}
		publishWorkflowRuns()
		return source.subscribe(publishWorkflowRuns)
	}, [publishWorkflowRuns, session])
	const resetConversationActivity = useCallback(() => {
		childMessageLifetimeRef.current.abort(new Error('The owning conversation changed.'))
		childMessageLifetimeRef.current = new AbortController()
		wakeLedgerRef.current.clearDirectChild()
		session?.subagents?.reset()
		session?.workflows?.reset()
		// News not yet told belongs to the conversation left, never to the next one. Runs and
		// agents cut short are found again when it is opened.
		wakeLedgerRef.current.resetWorkflows()
		wakeLedgerRef.current.resetChildMessages()
		setAgentSurface(null)
		// The monitor clears its own commentary on reset; this drops the copy
		// already on screen in the same pass as the rows, so the band cannot
		// outlive the conversation it was written in.
		setNarration([])
		// A new conversation starts with no children on screen, saved ones
		// included: the evidence stays on disk, but it belongs to the runs of
		// the conversation that was just left behind.
		savedSubagentsTokenRef.current += 1
		savedSubagentsRef.current = []
		replaceSubagents([])
		// Its plan, and the closing line that waited for its agents, are not the next one's either.
		tasksRef.current = []
		setTasks([])
		closingWaitRef.current = null
		setClosingWaitVersion((version) => version + 1)
	}, [replaceSubagents, session, setAgentSurface])
	// Source of truth for in-flight tools (the event loop runs across renders, so
	// a ref avoids stale state); `activeTools` mirrors it for rendering.
	const activeToolsRef = useRef<readonly RunningTool[]>([])
	const clearActiveTools = useCallback(() => {
		activeToolsRef.current = []
		setActiveTools([])
	}, [])
	const permissionResolveRef = useRef<((d: PermissionDecision) => void) | null>(null)
	const permissionShownRef = useRef<PendingPermission | null>(null)
	/**
	 * The text of a refusal being typed (Tab on the No row), or `null` while the
	 * answers are shown. A ref beside the state because the key handler reads it
	 * in the tick it was set.
	 */
	// The command rule of the "don't ask again" answer as the person wrote it; null while untouched.
	const [permissionRule, setPermissionRuleState] = useState<RuleDraft | null>(null)
	const permissionRuleRef = useRef<RuleDraft | null>(null)
	const setPermissionRule = useCallback((next: RuleDraft | null) => {
		permissionRuleRef.current = next
		setPermissionRuleState(next)
	}, [])
	const [permissionReason, setPermissionReasonState] = useState<string | null>(null)
	const permissionReasonRef = useRef<string | null>(null)
	const setPermissionReason = useCallback((next: string | null) => {
		permissionReasonRef.current = next
		setPermissionReasonState(next)
	}, [])
	const [permissionCount, setPermissionCount] = useState<AskCount | undefined>(undefined)
	/** What the terminal tells the kernel when it asks about one call at a time. */
	const perCallReviewRef = useRef<TerminalPerCallReview | null>(null)
	if (perCallReviewRef.current === null) {
		perCallReviewRef.current = createTerminalPerCallReview({
			mode: () => permissionModeRef.current,
		})
	}
	/** Calls whose question the person closed with Ctrl+C, so their rows read as stopped, not declined. */
	const stoppedAtPromptRef = useRef(new Set<string>())
	// Rows a finished turn shows after its answer text (a generated image), held until the turn is done.
	const turnOutputRowsRef = useRef<ToolRow[]>([])
	/** A plain No ended the running turn: its interruption row is still owed. */
	const refusalEndedTurnRef = useRef(false)
	/** The auto mode's check gave no verdict and the turn was stopped; its closing line is still owed. */
	const checkStoppedTurnRef = useRef(false)
	/** Calls of the running turn the review did not let run. */
	const callsNotRunRef = useRef(0)
	/** Open while any question waits on the person; the background learning cycle reads it. */
	const learningQuestionsRef = useRef<QuestionGate | null>(null)
	if (learningQuestionsRef.current === null) learningQuestionsRef.current = createQuestionGate()
	const learningQuestions = learningQuestionsRef.current
	/** The questions waiting on the person, one on screen at a time. */
	const permissionAsksRef = useRef<AskQueue<PendingPermission> | null>(null)
	/** Moves when the set of open questions does; a workspaces host's agent list reads who is waiting on a yes. */
	const [asksVersion, setAsksVersion] = useState(0)
	if (permissionAsksRef.current === null) {
		const showPermission = (pending: PendingPermission | null): void => {
			setPermissionReviewOffset(0)
			setPermissionChoice(0)
			setPermissionReason(null)
			setPermissionRule(null)
			permissionShownRef.current = pending
			if (pending) {
				// Nothing is being read while the person is asked: settle the counted line.
				readSearchGroup.close()
				// Every question gets its own settle window, so a key aimed at the
				// last one cannot answer the next.
				permissionOpenedAtRef.current = Date.now()
				permissionResolveRef.current = (decision) => permissionAsksRef.current?.answer(decision)
				setPermissionDetailsOpen(!pending.summary.complete)
				setPermission(pending)
				setState('awaiting-permission')
			} else {
				permissionOpenedAtRef.current = null
				permissionResolveRef.current = null
				setPermissionDetailsOpen(false)
				setPermission(null)
				setState((current) => (current === 'awaiting-permission' ? 'thinking' : current))
			}
		}
		permissionAsksRef.current = new AskQueue<PendingPermission>(
			(pending) => {
				// The card before this one leaves the screen whether or not the next can be drawn.
				showPermission(null)
				if (pending) cardGate.offer('permission', () => showPermission(pending))
				else cardGate.withdraw('permission')
			},
			() => {
				setPermissionCount(permissionAsksRef.current?.count())
				setAsksVersion((version) => version + 1)
				// The background learning cycle holds still while any question is open.
				learningQuestions.set((permissionAsksRef.current?.open ?? 0) > 0)
			},
		)
	}
	const permissionAsks = permissionAsksRef.current
	/**
	 * A rule was remembered or the permission mode changed: re-check every
	 * question still open. A re-check only ever approves. The turn's own
	 * per-call questions are re-checked by the kernel (it is told here); whole
	 * batches other agents asked are re-checked below, and a question whose
	 * input was not shown in full, that leaves the turn's boundary, or that a rule
	 * or the tool itself says always needs a person stays open.
	 *
	 * Deferred a tick: the answer that caused the change is delivered first, so
	 * a re-check can never be taken for the answer to the question on screen.
	 */
	const rulesChanged = useCallback(
		(newAllows?: readonly SessionAllow[]): void => {
			queueMicrotask(() => {
				const perCallReview = perCallReviewRef.current
				perCallReview?.rulesChanged()
				const commands = session?.commandArguments
				permissionAsks.settleWhere((pending) => {
					if (pending.perCall || pending.batchOnly || pending.screenConsent) return undefined
					if (pending.withheld.length > 0 || pending.toolCalls.length === 0) return undefined
					const covered = pending.toolCalls.every((call) => {
						if (perCallReview?.modeCovers(call)) return true
						if (!newAllows || !commands) return false
						const allows = allowsFor(call, commands)
						return (
							allows?.every((allow) => newAllows.some((added) => sameAllow(added, allow))) === true
						)
					})
					return covered ? { kind: 'approve' } : undefined
				})
			})
		},
		[permissionAsks, session],
	)
	useEffect(
		() => () => {
			permissionAsks.closeAll({
				kind: 'reject',
				feedback: 'The approval screen closed.',
			})
		},
		[permissionAsks],
	)

	/**
	 * When the pending prompt took the screen, or `null` with none open.
	 *
	 * A ref rather than state because the keypress handler reads it in the same
	 * tick the prompt opens, before any re-render could carry a new value — see
	 * `consent-timing.ts` for why an approving key has to wait on this.
	 */
	const permissionOpenedAtRef = useRef<number | null>(null)
	/**
	 * When the trust gate was painted, or `null` while it is not up.
	 *
	 * The same quantity as `permissionOpenedAtRef`, for the other consent
	 * screen. Set from an effect rather than at the `setPhase('trust')` call
	 * because effects run after the commit, so the window starts when the gate
	 * could first have been SEEN rather than when it was decided upon.
	 */
	const trustShownAtRef = useRef<number | null>(null)
	// What the folder's own config pre-approves, read once for the gate.
	const trustGrants = useMemo(() => readFolderGrants(trustedCwdRef.current), [])
	// SDK-backed conversation persistence (DiskSessionStore). `scopeRef` carries
	// the active session id used by query() — mutated in place on /resume so new
	// turns attribute to the resumed conversation.
	const sessionsRef = useRef<CliSessions | null>(null)
	/** Machines waiting for an Allow to join the Namzu network, for the footer mark. */
	const [joinRequestCount, setJoinRequestCount] = useState(0)
	const scopeRef = useRef<SessionScope | null>(null)
	// The highest image or document number the conversation on screen has used:
	// a new attachment is numbered after it, so a number names one attachment for
	// the life of the conversation. Read from the rows, so a resume, a rewind and
	// a clear each leave it right without anyone resetting it.
	const attachmentFloor = useMemo(() => {
		let highest = 0
		for (const row of messages) {
			if (!row.attachments) continue
			for (const attachment of row.attachments)
				highest = Math.max(highest, highestAttachmentNumber(attachment.marker))
		}
		return highest
	}, [messages])
	const attachmentFloorRef = useRef(0)
	attachmentFloorRef.current = attachmentFloor
	/** The rows a sent message shows for its files, with their copies written under the conversation's folder. */
	const attachmentRowsFor = (
		text: string,
		attachments: readonly MessageAttachment[] | undefined,
	): readonly AttachmentRow[] | undefined => {
		if (!attachments || attachments.length === 0) return undefined
		const sessions = sessionsRef.current
		const sessionId = scopeRef.current?.sessionId
		return attachmentRows(
			text,
			attachments,
			attachmentFloorRef.current,
			sessions && sessionId ? attachmentDirOf(sessions, sessionId) : undefined,
		)
	}
	// What the conversation is called: the name a person gave it, else the title
	// the small model wrote. They feed the terminal title; `/resume` reads the same
	// two from the log.
	const [conversationNames, setConversationNames] = useState<{
		readonly named?: string
		readonly generated?: string
	}>({})
	const namesSessionRef = useRef<string | undefined>(undefined)
	const conversationNamesRef = useRef(conversationNames)
	conversationNamesRef.current = conversationNames
	// A conversation is titled once per launch: the first message asks, and a
	// failed ask frees the next message to try again.
	const generatedTitleAttemptsRef = useRef(createTitleAttempts())
	// A title written by the model while a turn held the log; saved when the turn ends.
	const pendingGeneratedTitleRef = useRef<
		{ readonly sessionId: SessionId; readonly title: string } | undefined
	>(undefined)
	// Pull requests a shell call opened or changed while a turn held the log; saved when the turn ends.
	const pendingPullRequestLinksRef = useRef<
		{ readonly sessionId: SessionId; readonly link: PullRequestLink }[]
	>([])
	const lastTerminalTitleRef = useRef<string | undefined>(undefined)
	const writeTitleRef = useRef(writeTitle)
	writeTitleRef.current = writeTitle
	/**
	 * Scheduled jobs and session loops (`./schedule/`). Built once; what it
	 * reads later — the transcript writer, the question and permission
	 * screens, the submit path, the session's model — is filled in each
	 * render through `scheduleLiveRef`.
	 */
	const scheduleLiveRef = useRef<{
		say: (text: string) => void
		ask: QuestionFn
		review: (request: ScheduleReviewRequest, signal?: AbortSignal) => Promise<ScheduleReviewAnswer>
		askPermission: ScreenPermissionFn
		submit: (text: string, createdBy: 'model' | 'operator') => void
		model?: { readonly provider: string; readonly model?: string }
	} | null>(null)
	const scheduleRef = useRef<ScheduleIntegration | null>(null)
	const sourceDeliveryViewRef = useRef<SourceDeliveryView | null>(null)
	if (sourceDeliveryViewRef.current === null)
		sourceDeliveryViewRef.current = new SourceDeliveryView()
	const sourceDeliveryPollRef = useRef<() => void>(() => {})
	const sourceDeliveryIssueRef = useRef<string | null>(null)
	if (scheduleRef.current === null) {
		scheduleRef.current = createScheduleIntegration({
			home: () => sessionsRef.current?.root ?? resolveNamzuHome(),
			cwd: () => ctxRef.current.cwd,
			extraRoots: () => ctxRef.current.additionalDirectories ?? [],
			config: () => ctxRef.current,
			model: () => scheduleLiveRef.current?.model,
			sessionId: () =>
				conversationMaterializedRef.current ? scopeRef.current?.sessionId : undefined,
			sourceConversation: () =>
				sourceConversationBinding(
					sessionsRef.current,
					scopeRef.current,
					conversationMaterializedRef.current,
				),
			loopsFile: () => {
				const sessions = sessionsRef.current
				const scope = scopeRef.current
				if (!sessions || !scope || !conversationMaterializedRef.current) return undefined
				try {
					return join(sessions.paths.sessionDir({ sessionId: scope.sessionId }), 'loops.json')
				} catch {
					return undefined
				}
			},
			isIdle: () => stateRef.current === 'idle' && abortRef.current === null && !cardGate.holding,
			say: (text) => scheduleLiveRef.current?.say(text),
			ask: (question, signal) =>
				scheduleLiveRef.current?.ask(question, signal) ??
				Promise.resolve({ kind: 'skip' as const }),
			review: (request, signal) =>
				scheduleLiveRef.current?.review(request, signal) ?? Promise.resolve('cancel' as const),
			askPermission: (request) =>
				scheduleLiveRef.current?.askPermission(request) ??
				Promise.resolve({
					kind: 'reject' as const,
					feedback: 'Nobody can answer yet.',
				}),
			submit: (text, createdBy) => scheduleLiveRef.current?.submit(text, createdBy),
		})
	}
	/**
	 * `save_skill`'s confirmation. The tool is the TUI's alone (never exec, a
	 * scheduled run or a sub-agent), and its question is this screen, not the
	 * permission gate, so no permission mode answers it for the operator.
	 */
	const [saveSkillPrompt, setSaveSkillPromptState] = useState<{
		readonly request: SaveSkillRequest
		readonly resolve: (answer: SaveSkillAnswer) => void
	} | null>(null)
	const saveSkillPromptRef = useRef<typeof saveSkillPrompt>(null)
	const setSaveSkillPrompt = useCallback(
		(next: typeof saveSkillPrompt) => {
			if (next) setJobSurface(null)
			saveSkillPromptRef.current = next
			setSaveSkillPromptState(next)
		},
		[setJobSurface],
	)
	/**
	 * `exit_plan_mode`'s approval box. Like the skill-save box it is this
	 * terminal's own screen, not the permission gate, so no permission mode
	 * answers it for the operator.
	 */
	const [planPrompt, setPlanPromptState] = useState<{
		/** One per ask, so the box keeps what is typed in it when the text is shown again. */
		readonly token: number
		readonly request: PlanApprovalRequest
		readonly resolve: (answer: PlanApprovalAnswer) => void
		/** Opens the plan file in the person's editor and shows what they saved. */
		readonly edit: (pressed: string) => void
		readonly notice?: string
		readonly revision: number
	} | null>(null)
	const planTokenRef = useRef(0)
	const planPromptRef = useRef<typeof planPrompt>(null)
	/** The card gate's handle for the latest plan, to tell that one waits behind the message box. */
	const planCardRef = useRef<object | null>(null)
	const setPlanPrompt = useCallback(
		(next: typeof planPrompt) => {
			if (next) setJobSurface(null)
			planPromptRef.current = next
			setPlanPromptState(next)
		},
		[setJobSurface],
	)
	const [scheduleReviewPrompt, setScheduleReviewPromptState] = useState<{
		readonly token: number
		readonly request: ScheduleReviewRequest
		readonly resolve: (answer: ScheduleReviewAnswer) => void
		/** Settles when this review has its answer. */
		readonly closed: Promise<void>
	} | null>(null)
	const scheduleReviewTokenRef = useRef(0)
	const scheduleReviewPromptRef = useRef<typeof scheduleReviewPrompt>(null)
	/** The review that has no decision yet, drawn or still waiting. */
	const scheduleReviewAskedRef = useRef<typeof scheduleReviewPrompt>(null)
	const setScheduleReviewPrompt = useCallback(
		(next: typeof scheduleReviewPrompt) => {
			if (next) setJobSurface(null)
			scheduleReviewPromptRef.current = next
			setScheduleReviewPromptState(next)
		},
		[setJobSurface],
	)
	/**
	 * `ask_user_question` as a card: several questions in one call, or one that
	 * takes several answers. A lone single choice stays the plain chooser.
	 */
	const [questionDialog, setQuestionDialogState] = useState<{
		readonly token: number
		readonly question: UserQuestion
		/** Drawn after waiting for the message box. */
		readonly released?: boolean
	} | null>(null)
	const questionDialogRef = useRef<typeof questionDialog>(null)
	const questionDialogTokenRef = useRef(0)
	const aside = useAsideQuestions(scopeRef.current?.sessionId)
	const secret = useSecretPrompt()
	const setQuestionDialog = useCallback(
		(next: typeof questionDialog) => {
			if (next) setJobSurface(null)
			questionDialogRef.current = next
			setQuestionDialogState(next)
		},
		[setJobSurface],
	)
	const agentNotifyRef = useRef<(message: string) => PushNotificationOutcome>(() => ({
		status: 'unavailable',
		detail: 'the terminal is not ready.',
	}))
	const pushNotificationToolRef = useRef<ReturnType<typeof createPushNotificationTool> | null>(null)
	if (pushNotificationToolRef.current === null) {
		pushNotificationToolRef.current = createPushNotificationTool({
			notify: (message) => agentNotifyRef.current(message),
		})
	}
	const saveSkillNotifyRef = useRef<(() => void) | null>(null)
	const saveSkillToolRef = useRef<ReturnType<typeof buildSaveSkillTool> | null>(null)
	if (saveSkillToolRef.current === null) {
		saveSkillToolRef.current = buildSaveSkillTool({
			cwd: () => ctxRef.current.cwd,
			config: () => ctxRef.current.skills,
			sessionId: () =>
				conversationMaterializedRef.current ? scopeRef.current?.sessionId : undefined,
			confirm: (request, signal) =>
				new Promise<SaveSkillAnswer>((resolve) => {
					if (signal?.aborted) {
						resolve('cancel')
						return
					}
					const entry = {
						request,
						resolve: (answer: SaveSkillAnswer) => {
							signal?.removeEventListener('abort', onAbort)
							cardGate.withdraw(entry)
							// The screen answers from its own key handler, which Ink calls
							// before App's (a child subscribes first). Clearing the ref now
							// would hand the same Esc or Ctrl+C to App, which reads it as
							// an interrupt of the turn this answer is for. Let the key's
							// dispatch finish first.
							queueMicrotask(() => {
								if (saveSkillPromptRef.current === entry) setSaveSkillPrompt(null)
							})
							resolve(answer)
						},
					}
					const onAbort = () => entry.resolve('cancel')
					signal?.addEventListener('abort', onAbort, { once: true })
					cardGate.offer(entry, () => setSaveSkillPrompt(entry))
					saveSkillNotifyRef.current?.()
				}),
			saved: ({ name, path }) =>
				scheduleLiveRef.current?.say(
					`Saved skill ${name} to ${homePath(path)}. The model is offered it from the next reply; /skills ${name} activates it now.`,
				),
		})
	}
	/**
	 * A provider session can be ready before a person has started a conversation.
	 * The scope still needs a mutable session cursor, but its generated id is
	 * provisional until the first admitted prompt or an explicit conversation
	 * operation publishes the durable Session.
	 */
	const conversationMaterializedRef = useRef(false)
	const materializationRef = useRef<Promise<SessionScope | undefined> | null>(null)
	/**
	 * The session owns processes — MCP servers, background jobs, the hooks'
	 * `session_end` — and Ink's exit does not close it. So the session is
	 * closed first, bounded, and the process leaves after: a server started
	 * with `run_in_background` used to outlive `/exit`, and a `session_end`
	 * hook never ran.
	 */
	/** Closes the session and what it opened, bounded; used to leave and to move folders. */
	const closeRunning = useCallback((): Promise<void> => {
		cancelPendingModelSwitch()
		peersRef.current?.setEnabled(false)
		const closing = Promise.all([
			session?.close(),
			peersRef.current?.close(),
			networkRef.current?.close(),
		])
		const bounded = Promise.race([
			closing,
			new Promise<void>((resolve) =>
				// The bound is for a hung server; a `session_end` hook has its own
				// deadline, which starts after the rest of the close, so it is added.
				setTimeout(
					resolve,
					SESSION_CLOSE_ON_EXIT_MS + (session?.sessionEndBudgetMs ?? 0),
				).unref?.(),
			),
		])
		return bounded.then(
			() => undefined,
			() => undefined,
		)
	}, [cancelPendingModelSwitch, session])
	const closeAndExit = useCallback(() => {
		const closed = closeRunning()
		void closed
			.then(() => beforeExit?.())
			.catch(() => undefined)
			.finally(() => exit())
		// For a signal: Ink unmounts on it by itself, and the process must not go before this.
		return closed
	}, [beforeExit, closeRunning, exit])
	// What is waiting (the queue and the steers a reply has not read) is kept in
	// the conversation's own folder as it changes, so a quit or a crash does not
	// lose it; a resume puts it back in the box. See `./pending-input.ts`.
	const pendingInputStoreRef = useRef(new PendingInputStore())
	/** The program is being ended: what waits is saved, and none of it starts any more. */
	const leavingRef = useRef(false)
	/** Messages handed to a held session from outside, not yet a turn. */
	const saidRef = useRef<NonNullable<ReturnType<typeof launchMessageOf>>[]>([])
	const [saidVersion, setSaidVersion] = useState(0)
	const pendingSteersRef = useRef(pendingSteers)
	pendingSteersRef.current = pendingSteers
	const pendingInputFile = useCallback(
		(sessionId?: SessionId, from?: CliSessions): string | undefined => {
			const sessions = from ?? sessionsRef.current
			const id = sessionId ?? scopeRef.current?.sessionId
			if (!sessions || !id || (sessionId === undefined && !conversationMaterializedRef.current)) {
				return undefined
			}
			try {
				return join(sessions.paths.sessionDir({ sessionId: id }), PENDING_INPUT_FILE)
			} catch {
				return undefined
			}
		},
		[],
	)
	const waitingMessages = useCallback(
		(): readonly QueuedPrompt[] => [
			...mergeUndeliveredLiveInput(roundQueueRef.current.items(), pendingSteersRef.current),
			// Its sender was told it had arrived, so it is kept like one typed here.
			...saidRef.current.map(({ text }) => ({
				kind: 'human' as const,
				text,
				recallable: true as const,
			})),
		],
		[],
	)
	/**
	 * What a resume put in the box and the box still holds. The file mirrors it
	 * (it is the only copy on disk) until the box is emptied, so a quit or a crash
	 * right after a resume does not lose it, and a message that was sent or deleted
	 * never comes back. `pending` is until the box has shown the text.
	 */
	const heldInputRef = useRef<{
		phase: 'pending' | 'live'
		text: string
		attachments: readonly MessageAttachment[]
		triggers: readonly string[]
	} | null>(null)
	const boxContentRef = useRef<{
		text: string
		attachments: readonly MessageAttachment[]
		aside?: { readonly text: string; readonly attachments?: readonly MessageAttachment[] }
		full?: string
	}>({
		text: '',
		attachments: [],
	})
	const currentHeld = useCallback((): HeldInput | undefined => {
		const held = heldInputRef.current
		if (!held) return undefined
		if (held.phase !== 'live')
			return { text: held.text, attachments: held.attachments, triggers: held.triggers }
		// A draft set aside with Ctrl+S is still the person's to send: it is kept with the box.
		const { aside, text, attachments } = boxContentRef.current
		return {
			text: [aside?.text, text].filter(Boolean).join('\n'),
			attachments: [...(aside?.attachments ?? []), ...attachments],
			triggers: held.triggers,
		}
	}, [])
	/**
	 * What is in the box where this process goes and the conversation does not: a held program is
	 * ended with nobody there, and `/background` moves an ordinary one. A draft, or one set aside
	 * with Ctrl+S, comes back in the box with the conversation.
	 */
	const draftToKeep = useCallback((): HeldInput | undefined => {
		if (keptProgram() === undefined && ctxRef.current.handOff?.next === undefined) return undefined
		const { aside, text, full, attachments } = boxContentRef.current
		const whole = [aside?.text, full ?? text].filter((part) => part?.trim()).join('\n')
		const files = [...(aside?.attachments ?? []), ...attachments]
		if (whole === '' && files.length === 0) return undefined
		return { text: whole, attachments: files, triggers: [] }
	}, [])
	const onDraftContent = useCallback(
		(content: typeof boxContentRef.current) => {
			boxContentRef.current = content
			const held = heldInputRef.current
			if (!held) return
			const empty = content.text.trim().length === 0 && content.attachments.length === 0
			if (held.phase === 'pending') {
				if (empty) return
				held.phase = 'live'
			} else if (empty && !content.aside) {
				heldInputRef.current = null
			}
			pendingInputStoreRef.current.sync(pendingInputFile(), waitingMessages(), currentHeld())
		},
		[currentHeld, pendingInputFile, waitingMessages],
	)
	// `state` is a dependency so a file that did not exist yet when a message was
	// queued is written once the conversation has one.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the set is read through refs; these are the triggers
	useEffect(() => {
		if (leavingRef.current) return
		pendingInputStoreRef.current.sync(pendingInputFile(), waitingMessages(), currentHeld())
	}, [queued, pendingSteers, saidVersion, state, pendingInputFile, waitingMessages, currentHeld])
	const leaveWaitingMessages = useCallback(
		(withBox: boolean, along?: readonly QueuedPrompt[]) =>
			leaveWaitingMessagesIn(
				{
					keepShellRecords,
					roundQueueRef,
					replaceQueued,
					scopeRef,
					pendingInputStoreRef,
					saidRef,
					pendingInputFile,
					waitingMessages,
					currentHeld,
					draftToKeep,
					conversationGenRef,
				},
				withBox,
				along,
			),
		[currentHeld, draftToKeep, keepShellRecords, pendingInputFile, replaceQueued, waitingMessages],
	)
	const restoreWaitingMessages = useCallback(
		(sessionId: SessionId, from?: CliSessions) =>
			restoreWaitingMessagesIn(
				{
					setComposerDraft,
					composerDraftTokenRef,
					pendingInputStoreRef,
					pendingInputFile,
					heldInputRef,
					boxContentRef,
					currentHeld,
				},
				sessionId,
				from,
			),
		[currentHeld, pendingInputFile],
	)
	const exitNow = useCallback(() => {
		// Whatever still waits stays in the conversation's folder for the next resume. Closing
		// takes a while; nothing that waits starts in it.
		leavingRef.current = true
		leaveWaitingMessages(true)
		onExitSummary?.(
			phaseRef.current === 'unhealthy'
				? { startupFailed: true }
				: {
						...(palDefinitionRef.current ? { palId: palDefinitionRef.current.id } : {}),
						...(conversationMaterializedRef.current && scopeRef.current?.sessionId
							? { conversationId: scopeRef.current.sessionId }
							: {}),
					},
		)
		return closeAndExit()
	}, [closeAndExit, leaveWaitingMessages, onExitSummary])
	/** What runs now and would end with this process. */
	const stoppedByExit = useCallback(
		() =>
			workStoppedByExit({
				jobs: session?.jobs?.() ?? [],
				// Those of conversations left behind too: exit stops them all.
				agents: session?.subagents?.running?.() ?? subagentsRef.current,
				workflows: workflowRunsRef.current,
				...(shellRunRef.current ? { shell: shellCommandRef.current } : {}),
			}),
		[session],
	)
	const exitAsking = useRef(false)
	const leaveScreen = useCallback(() => {
		if (!onConfirmExit) {
			exitNow()
			return
		}
		if (exitAsking.current) return
		exitAsking.current = true
		void onConfirmExit()
			.catch(() => true)
			.then((leave) => {
				exitAsking.current = false
				if (leave) exitNow()
			})
	}, [exitNow, onConfirmExit])
	/**
	 * Every way the person leaves comes through here. With work still running, what would stop is
	 * listed and they choose; with none, the screen leaves at once.
	 */
	const exitWithSummary = useCallback(() => {
		if (stoppedByExit().lines.length === 0) {
			leaveScreen()
			return
		}
		// The question needs the screen: whatever covers the place it is drawn in is closed.
		if (phaseRef.current === 'picker') setPhase('ready')
		setJobSurface(null)
		setAgentSurface(null)
		setTranscriptScreen(false)
		setDiffScreen(null)
		setSelectedChoice(0)
		setChoicePicker({
			kind: 'leave',
			title: 'Still running. Exit and stop it?',
			values: ['stop', 'stay'],
			options: [
				{ label: 'Exit and stop', description: 'Stop everything listed and leave Namzu' },
				{ label: 'Stay', description: 'Go back and keep it running' },
			],
			leave: leaveScreen,
		})
	}, [
		leaveScreen,
		setAgentSurface,
		setChoicePicker,
		setJobSurface,
		setSelectedChoice,
		stoppedByExit,
	])
	/**
	 * The first Ctrl+C (with nothing to interrupt) or Ctrl+D (on an empty
	 * composer) arms exit and says so in the footer for 800 ms; the same key
	 * again inside that window exits. Nothing is written to the transcript, so
	 * nothing is left behind in the scrollback after the exit.
	 */
	const [exitHint, setExitHint] = useState<'Ctrl-C' | 'Ctrl-D' | null>(null)
	const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	/** The footer's notice slot: one passing notice at a time, see notifications.ts. */
	const notices = useNotifications()
	/** A compaction hides the context meter until the next turn starts. */
	const [contextHidden, setContextHidden] = useState(false)
	const contextHiddenRef = useRef(false)
	contextHiddenRef.current = contextHidden
	/** The idle compactor, once it exists, for what a rewrite of the history must tell it. */
	const idleCompactionRef = useRef<{
		contextTokens: { current: number | undefined }
		compactor: { contextChanged(): void }
	} | null>(null)
	const contextTokens = usage?.context?.tokens
	const contextWindow = usage?.context?.windowTokens
	const contextSummarises = usage?.context?.autoCompact !== false
	const contextThreshold = usage?.context?.thresholdTokens
	const addNotice = notices.add
	// A passing line from the pointer (a copy, a link): the status area shows it for a moment, and
	// the rows of the conversation do not move for it.
	const pointerNoteSeq = useRef(0)
	const showPointerNote = useCallback(
		(report: { readonly text: string; readonly ok: boolean }) => {
			pointerNoteSeq.current += 1
			addNotice({
				key: `pointer-note-${pointerNoteSeq.current}`,
				text: report.text,
				...(report.ok ? {} : { tone: 'warn' as const }),
				priority: 'immediate',
				timeoutMs: report.ok ? 2_500 : 5_000,
			})
		},
		[addNotice],
	)
	const fullscreenLinks = useMemo(() => {
		const host = realLinkHost(ctx.cwd, process.env)
		return {
			find: createLinkFinder(realFileWorld(ctx.cwd)),
			activate: (link: Parameters<typeof activateLink>[0], how: 'open' | 'hint') =>
				activateLink(link, how, host),
		}
	}, [ctx.cwd])
	// What is read beside the full-screen conversation; the rules for its keys are with it.
	const sidePane = useSidePane({
		...(fullscreen ? { fullscreen } : {}),
		cwd: ctx.cwd,
		links: fullscreenLinks,
		mayRead: (path) => readRefusal(path, ctxRef.current.rules),
		messages,
		say: showPointerNote,
		onFocus: () => setRailFocus(null),
		working: state !== 'idle' || shellRunning,
		agentSteps: useMemo(() => finishedSteps(subagents), [subagents]),
	})
	const closeSidePane = sidePane.close
	const { folderChanged } = sidePane
	const removeNotice = notices.remove
	useEffect(() => {
		const meter =
			contextHidden || contextTokens === undefined || contextWindow === undefined
				? null
				: contextMeter({
						tokens: contextTokens,
						windowTokens: contextWindow,
						autoCompact: contextSummarises,
						...(contextThreshold !== undefined ? { thresholdTokens: contextThreshold } : {}),
					})
		if (meter) addNotice(contextNotice(meter))
		else removeNotice(CONTEXT_NOTICE_KEY)
	}, [
		contextHidden,
		contextTokens,
		contextWindow,
		contextSummarises,
		contextThreshold,
		addNotice,
		removeNotice,
	])
	/** Take down a pending "press again to exit". */
	const disarmExit = useCallback(() => {
		if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
		exitTimerRef.current = null
		exitArmedRef.current = null
		setExitHint(null)
	}, [])
	/** Clears what is typed in the message box, keeping it in history; false with nothing to clear. */
	const clearComposerRef = useRef<(() => boolean) | null>(null)
	const armExit = useCallback(
		(keyName: 'Ctrl-C' | 'Ctrl-D') => {
			if (exitArmedRef.current === keyName) {
				if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
				exitTimerRef.current = null
				exitArmedRef.current = null
				setExitHint(null)
				exitWithSummary()
				return
			}
			if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
			exitArmedRef.current = keyName
			setExitHint(keyName)
			exitTimerRef.current = setTimeout(() => {
				exitTimerRef.current = null
				exitArmedRef.current = null
				setExitHint(null)
			}, EXIT_HINT_MS)
		},
		[exitWithSummary],
	)
	useEffect(
		() => () => {
			if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
		},
		[],
	)
	/** Durable active state is not permission to spend turns after a restart. */
	const [goalActivation] = useState(() => new SessionGoalActivation())
	const goalDriveInFlightRef = useRef(false)
	const [goalDriveVersion, setGoalDriveVersion] = useState(0)
	const [goalStatus, setGoalStatus] = useState<SessionGoal | null>(null)
	const pendingGoalResumeRef = useRef<string | null>(null)
	/**
	 * The conversation `namzu resume <id>` opened, until the screen is ready to
	 * look at it once: a scheduled run parked on a decision there is continued
	 * then, so its permission prompt is on screen without typing `/resume`.
	 */
	const pendingScheduledResumeRef = useRef<string | null>(null)
	const runningWorkHoldRef = useRef(new RunningWorkHold())
	const runningWorkHeldRef = useRef(false)
	const [goalWaitsForWork, setGoalWaitsForWork] = useState(false)
	const wakeGoalDriver = useCallback(() => setGoalDriveVersion((version) => version + 1), [])
	/**
	 * Conversation writes in the order the operator produced them.
	 *
	 * A turn becomes idle before its best-effort disk append necessarily lands,
	 * so `/compact` can otherwise append a replacement first and let that older
	 * turn arrive after it. The projection then contains the compacted turn twice.
	 * This tail never rejects — each write reports its own failure — which makes
	 * it safe for the next write and manual compaction to await.
	 */
	const persistenceTailRef = useRef<Promise<void>>(Promise.resolve())
	/**
	 * How many times the operator has switched conversations.
	 *
	 * `abort()` returns long before the `for await` in `runTurn` unwinds, so an
	 * abandoned turn keeps producing events for a while after `/resume` has
	 * already replaced the screen. This counter is what tells those events they
	 * are late: a turn captures the value at send time and renders nothing once
	 * it stops matching.
	 *
	 * Bumped by every operation that changes the active conversation: resume,
	 * fork/edit, `/clear`, and `/new`. `/clear-screen` only remounts the view and
	 * deliberately leaves this value alone.
	 */
	const conversationGenRef = useRef<number>(0)
	const readSavedSpend = useCallback(
		async (conversationId: string): Promise<SessionSpend | null> => {
			const sessions = sessionsRef.current
			if (!sessions) return null
			try {
				const logPath = sessions.paths.sessionLog({ sessionId: conversationId as SessionId })
				const reading = await readSessionTreeCost(logPath)
				if (!reading.hasCalls) return null
				return {
					replies: 0,
					tokens: reading.tokens,
					totalCost: reading.cost.totalCost,
					unpricedTokens: reading.cost.unpricedTokens,
					includedTokens: reading.cost.includedTokens,
					resumed: true,
					...(reading.agents
						? {
								agents: {
									tokens: reading.agents.tokens,
									totalCost: reading.agents.cost.totalCost,
									unpricedTokens: reading.agents.cost.unpricedTokens,
									includedTokens: reading.agents.cost.includedTokens,
								},
							}
						: {}),
				}
			} catch {
				return null
			}
		},
		[],
	)
	const peersRef = useRef<LivePeers | null>(null)
	/** What this session lists of its own agents for a workspaces host; only built inside one. */
	/** The workspaces host was put up around this terminal by its `←`; the agents list is then written to the record. */
	const hostOpenedRef = useRef(false)
	const [hostOpened, setHostOpened] = useState(false)
	const agentFeedRef = useRef<{
		nodes(): readonly PeerAgentNode[]
		detail(): string | undefined
		setDetail(next: string | undefined): void
		set(next: readonly PeerAgentNode[]): void
		stop(): void
	} | null>(null)
	const networkRef = useRef<NetworkRuntime | null>(null)
	const peersStartingRef = useRef(false)
	const [peerVersion, wakePeers] = useState(0)
	const peerTools = useMemo(() => buildPeerTools(() => peersRef.current), [])
	/**
	 * Turns whose `finally` blocks have not yet attached their durable write.
	 *
	 * `interruptTurn()` deliberately hands the screen back immediately, while the
	 * provider iterator may take longer to unwind. During that interval `idle`
	 * is a UI fact, not a history barrier: awaiting `persistenceTailRef.current`
	 * would await the OLD tail because this turn has not appended to it yet.
	 *
	 * Values are conversation generations so `/resume` can leave an old turn
	 * unwinding without blocking history operations in the conversation now on
	 * screen. Within one generation, a history snapshot is safe only when no
	 * entry remains; at that point every turn has either attached its write to
	 * the persistence tail or established that there is nowhere to write it.
	 */
	const unsettledTurnGenerationsRef = useRef<Map<object, number>>(new Map())
	/**
	 * Set while a continued reply is finished with after its stream: the history read back, the
	 * scheduled run it answered recorded, its browser put back. Nothing queued starts until then.
	 */
	const resumeSettlingRef = useRef<object | null>(null)
	const hasUnsettledTurn = useCallback(
		(generation = conversationGenRef.current): boolean =>
			[...unsettledTurnGenerationsRef.current.values()].some((g) => g === generation),
		[],
	)
	/** Whether anything would end or be lost if this process left now. */
	const busyNow = useCallback(
		(): boolean =>
			abortRef.current !== null ||
			hasUnsettledTurn() ||
			// A message sent but not yet begun is in neither the queue nor a turn.
			admissionRef.current !== null ||
			stateRef.current !== 'idle' ||
			compactingRef.current ||
			roundQueueRef.current.items().length > 0 ||
			(scheduleRef.current?.hasPending() ?? false) ||
			otherWork() ||
			stoppedByExit().lines.length > 0,
		[hasUnsettledTurn, stoppedByExit],
	)
	/**
	 * Serializes operations that replace or fork the active history.
	 *
	 * The ref closes the same-tick window before React can repaint the disabled
	 * composer; state is only the rendered half. The queue pump reads the ref too,
	 * so a turn cannot start while `/fork` is waiting for an already-attached disk
	 * write to land.
	 */
	const conversationMutationRef = useRef<ConversationMutation | null>(null)
	const [conversationMutation, setConversationMutation] = useState<ConversationMutation | null>(
		null,
	)
	/** Host editor operation; it owns terminal input until its child settles. */
	const [externalEditorRequest, setExternalEditorRequest] = useState<PendingExternalEditor | null>(
		null,
	)
	const externalEditorRequestRef = useRef<PendingExternalEditor | null>(null)
	// A request that waited behind a surface that hides it (the detailed
	// transcript, the rewind and resume pickers) was not seen while it waited:
	// the settle window starts again when that surface closes.
	const promptHiddenNow =
		readingScreen ||
		externalEditorRequest !== null ||
		providerSetup ||
		phase === 'edit' ||
		phase === 'resume' ||
		phase === 'unarchive'
	const promptWasHiddenRef = useRef(false)
	useEffect(() => {
		if (promptWasHiddenRef.current && !promptHiddenNow && permissionOpenedAtRef.current !== null)
			permissionOpenedAtRef.current = Date.now()
		promptWasHiddenRef.current = promptHiddenNow
	}, [promptHiddenNow])
	const externalEditorStartedRef = useRef<object | null>(null)
	/** Closes the same-tick input window while a verified export reads disk. */
	const exportingRef = useRef(false)
	/** A goal mutation is ordered before any later conversation command. */
	const goalCommandInFlightRef = useRef(false)
	const mcpCommandInFlightRef = useRef(false)
	/** `/mcp` changes being saved and applied: no reply starts, and no later command, until then. */
	const toolChangesRef = useRef(0)
	/** Paused replies waiting for those changes, and how many: what was typed waits behind them. */
	const toolChangeWaitersRef = useRef<(() => void)[]>([])
	const resumeWaitingRef = useRef(0)
	/**
	 * Whether a conversation has been chosen and is still being read.
	 *
	 * The picker keeps the screen for that interval, and `Esc` stops cancelling:
	 * the choice is already being acted on, so a press landing here would close
	 * the picker over a switch that happens anyway.
	 */
	const resumeCommittedRef = useRef<boolean>(false)
	// Reset the transcript view: clear the terminal + remount <Static> so its
	// already-printed lines don't linger above fresh content (/clear,
	// /clear-screen, /resume).
	//
	// The block numbering resets with it and needs no separate step: the numbers
	// live on the rows, so emptying `messages` takes them with it.
	const resetTranscript = useCallback(
		(options: { preserveTranscriptScreen?: boolean; closeSidePane?: boolean } = {}) => {
			// Fullscreen has no scrollback to clear and Ink's line diff must keep
			// matching the screen, so the view repaints itself instead.
			if (stdout.isTTY && !fullscreenOn) writeStdout('\x1b[2J\x1b[3J\x1b[H')
			if (!options.preserveTranscriptScreen) {
				setTranscriptScreen(false)
				setDiffScreen(null)
			}
			// Another conversation, or an empty one, takes the place of the one that named the file.
			if (options.closeSidePane) closeSidePane()
			// The scrollback floor goes with the log it counted. <Static> is remounted
			// by the key below and has emitted nothing again; a floor that survived
			// would keep the next conversation's rows out of the live window.
			settledRef.current = 0
			setResetKey((k) => k + 1)
		},
		[stdout.isTTY, writeStdout, fullscreenOn, closeSidePane],
	)
	// A clear keeps every row: the finished rows the live region still holds are printed into the
	// scrollback (through the same <Static> every other row goes through) and flushed to the
	// terminal before the screen is cleared. Default screen only; the fullscreen view repaints itself
	// and has no scrollback.
	const printLiveRowsBeforeClear = useCallback(async (): Promise<void> => {
		if (!stdout.isTTY || fullscreenOn || !paintsLiveRegion) return
		settleAllRef.current = true
		setSettleTick((tick) => tick + 1)
		await waitUntilRenderFlush()
		await waitUntilRenderFlush()
	}, [stdout.isTTY, fullscreenOn, paintsLiveRegion, waitUntilRenderFlush])
	// The workspaces screen switches the terminal between a mirror and the real screen; whichever
	// way, the screen is rebuilt from the messages, whether or not the width changed.
	useEffect(() => {
		if (!repaint) return
		repaint.current = () => {
			resetTranscript({ preserveTranscriptScreen: true })
			resendPictures()
		}
		return () => {
			repaint.current = null
		}
	}, [repaint, resetTranscript])
	useEffect(() => {
		if (!redraw) return
		// Ink draws its whole last frame again after anything written through it.
		redraw.current = () => {
			writeStdout('')
			resendPictures()
		}
		return () => {
			redraw.current = null
		}
	}, [redraw, writeStdout])

	// The scroll view grows the live frame to nearly the screen height, and
	// closing it shrinks the frame back. Either way Ink repaints the frame in
	// place rather than reprinting it, so a band is left unpainted: on open the
	// taller frame leaves it at the TOP (the live region is bottom-anchored by
	// `ViewportBound`, so the top is what gives way to the growth), and on close
	// the shorter frame strands the composer near the top with blank rows under
	// it. Rebuild the transcript the way a resize does (clear, remount <Static>,
	// reprint once) on EITHER transition so the screen is tidy. Open used to go
	// unhandled, which is what left the blank band above a scrolled transcript.
	const scrollWasOpenRef = useRef(false)
	useEffect(() => {
		const wasOpen = scrollWasOpenRef.current
		const open = scrollOpen || readingScreen
		scrollWasOpenRef.current = open
		if (wasOpen !== open) resetTranscript({ preserveTranscriptScreen: true })
	}, [scrollOpen, readingScreen, resetTranscript])

	// With the default screen's own writer on the terminal a resize needs no rebuild: it erases
	// and redraws the live region at the new width, and printed rows stay as the terminal
	// reflowed them. Without it (fullscreen, a test renderer) the rebuild below is what keeps
	// the screen right.
	const previousTerminalRef = useRef(terminal)
	useEffect(() => {
		const previous = previousTerminalRef.current
		previousTerminalRef.current = terminal
		if (
			externalEditorRequestRef.current === null &&
			!(paintsLiveRegion && !fullscreenOn) &&
			(terminal.columns !== previous.columns ||
				terminal.rows < previous.rows ||
				((scrollOpen || readingScreen) && terminal.rows !== previous.rows))
		) {
			// A contraction can move live rows into native scrollback before Ink
			// receives resize; expansion leaves already-printed Static rows wrapped
			// at their old width. A pure height expansion needs no rebuild normally,
			// but WHILE SCROLLED the frame is near-full-screen and grows in place
			// with the same top-blank the open transition has, so rebuild on any
			// height change in that mode. Rebuild the normal-buffer transcript at
			// the new width, retaining messages, draft and selected child. Regular
			// frames remain incremental.
			resetTranscript({ preserveTranscriptScreen: true })
		}
	}, [terminal, resetTranscript, scrollOpen, readingScreen, paintsLiveRegion, fullscreenOn])

	/** Hands the terminal to the editor. The caller says whether now is a moment for that. */
	const openExternalEditorNow = useCallback(
		(seed: string, pressed?: string, file?: string): Promise<string> => {
			if (externalEditorRequestRef.current) {
				return Promise.reject(new Error('an external editor is already open'))
			}
			return new Promise<string>((resolve, reject) => {
				const request: PendingExternalEditor = {
					token: {},
					seed,
					...(file !== undefined ? { file } : {}),
					...(pressed !== undefined ? { pressed } : {}),
					controller: new AbortController(),
					resolve,
					reject,
				}
				externalEditorRequestRef.current = request
				setExternalEditorRequest(request)
			})
		},
		[],
	)

	const requestExternalEditor = useCallback(
		(seed: string, pressed?: string, file?: string): Promise<string> => {
			if (
				phase !== 'ready' ||
				state !== 'idle' ||
				abortRef.current !== null ||
				hasUnsettledTurn() ||
				roundQueueRef.current.items().length > 0 ||
				compactingRef.current ||
				conversationMutationRef.current !== null
			) {
				return Promise.reject(
					new ExternalEditorError('wait for the current reply and queued messages to finish'),
				)
			}
			return openExternalEditorNow(seed, pressed, file)
		},
		[hasUnsettledTurn, openExternalEditorNow, phase, state],
	)

	useEffect(() => {
		const request = externalEditorRequest
		if (!request || externalEditorStartedRef.current === request.token) return
		externalEditorStartedRef.current = request.token
		void (async () => {
			// Let React deactivate every Ink input hook first. The editor must inherit
			// a cooked terminal, not the raw byte stream the composer consumes.
			await new Promise<void>((resolve) => setImmediate(resolve))
			if (request.controller.signal.aborted) return
			// The editor is a full-screen program of its own: it gets the main screen,
			// and the alternate screen comes back once it has finished.
			if (stdout.isTTY) writeStdout(fullscreenOn ? '\x1b[?1049l\x1b[2J\x1b[H' : '\x1b[2J\x1b[H')
			let edited: string | undefined
			let failure: unknown
			try {
				edited = await externalEditor({
					seed: request.seed,
					...(request.file !== undefined ? { file: request.file } : {}),
					...(request.pressed !== undefined ? { pressed: request.pressed } : {}),
					cwd: trustedCwdRef.current,
					signal: request.controller.signal,
				})
			} catch (error) {
				failure = error
			}
			if (stdout.isTTY && fullscreenOn) {
				writeStdout('\x1b[?1049h\x1b[?25l')
				// Entering the screen anew drops the pictures that were on it.
				resendPictures()
			}
			if (request.controller.signal.aborted) return
			if (externalEditorRequestRef.current === request) {
				externalEditorRequestRef.current = null
				resetTranscript()
				setExternalEditorRequest(null)
			}
			if (failure !== undefined) request.reject(failure)
			else request.resolve(edited ?? '')
		})()
	}, [
		externalEditor,
		externalEditorRequest,
		resetTranscript,
		stdout.isTTY,
		writeStdout,
		fullscreenOn,
	])

	useEffect(
		() => () => {
			const request = externalEditorRequestRef.current
			if (!request) return
			externalEditorRequestRef.current = null
			request.controller.abort(new Error('the terminal session closed'))
		},
		[],
	)

	const flushLaunchReceiptsRef = useRef<() => void>(() => {})
	/**
	 * What the model has reasoned since the last row was written. The next
	 * assistant or tool row takes it, so the detailed transcript screen can
	 * draw it above that row; no other view shows it.
	 */
	const thinkingForNextRowRef = useRef('')
	/** Forgets reasoning: the live line, `thought for`, and what the next row would take. */
	const discardThinking = useCallback(() => {
		thinkingForNextRowRef.current = ''
		setThinking(null)
		setThinkingEpoch((epoch) => epoch + 1)
	}, [])
	// Reasoning belongs to a reply that is running: none of it outlives one.
	useEffect(() => {
		if (state === 'idle') setThinking(null)
	}, [state])
	// Who is answering, read when a reply begins: the detailed transcript names it on each reply.
	const replyModelRef = useRef<string | null>(null)
	replyModelRef.current = session?.modelSummary ?? null
	const pushMessage = useCallback(
		(
			role: TranscriptMessage['role'],
			content: string,
			pending = false,
			glyph?: string,
			detail?: readonly string[],
			glyphColor?: string,
			meta?: string,
			activity?: TranscriptMessage['activity'],
			sourceDelivery?: true,
			shell?: ShellOutput,
			diff?: TranscriptMessage['diff'],
			contentColor?: string,
			attachments?: readonly AttachmentRow[],
			spans?: TranscriptMessage['spans'],
			box?: TranscriptMessage['box'],
			picture?: string,
		) => {
			// A command the model ran for the person tells the model what it printed.
			if (role === 'system') commandCaptureRef.current?.push(content)
			// A reply's text belongs after the receipt of the agents its turn
			// launched, so a receipt still waiting out its settle window is
			// written before the first word of a reply.
			if (role === 'assistant') flushLaunchReceiptsRef.current()
			// Anything written after a run of reads and searches ends the run.
			// Empty text from the model folds into the open line rather than ending it.
			if (!(role === 'assistant' && !pending && content.trim().length === 0))
				readSearchGroup.close()
			// One mapping for every system row: a caller that names no glyph gets
			// the dim notice dot, so no producer can bypass `systemRowStyle`.
			const noticeStyle =
				role === 'system' && glyph === undefined && !pending ? systemRowStyle('notice') : undefined
			const rowGlyph = noticeStyle ? noticeStyle.glyph : glyph
			const rowGlyphColor = glyphColor ?? noticeStyle?.color
			const id = nextId()
			let thinkingText: string | undefined
			if (
				(role === 'assistant' || role === 'tool') &&
				thinkingForNextRowRef.current.trim() !== ''
			) {
				thinkingText = thinkingForNextRowRef.current
				thinkingForNextRowRef.current = ''
			}
			const candidate = {
				role,
				content,
				pending,
				glyph: rowGlyph,
				detail,
				activity,
			}
			setMessages((prev) =>
				// The notice layer, not each caller, keeps a notice from printing
				// twice in a row: the same sentence twice reads as two events.
				isRepeatedNotice(prev.at(-1), candidate)
					? prev
					: [
							...prev,
							{
								id,
								role,
								content,
								pending,
								glyph: rowGlyph,
								detail,
								glyphColor: rowGlyphColor,
								meta,
								activity,
								...(role === 'assistant'
									? {
											at: Date.now(),
											...(replyModelRef.current ? { model: replyModelRef.current } : {}),
										}
									: {}),
								...(thinkingText !== undefined ? { thinking: thinkingText } : {}),
								...(picture !== undefined ? { picture } : {}),
								...(shell ? { shell } : {}),
								...(diff ? { diff } : {}),
								...(contentColor ? { contentColor } : {}),
								...(spans && spans.length > 0 ? { spans } : {}),
								...(box ? { box } : {}),
								...(attachments && attachments.length > 0 ? { attachments } : {}),
								...(sourceDelivery ? { sourceDelivery } : {}),
								// Numbered only if this body will actually be COLLAPSED — the
								// number exists to be read off a hint, and a body that fits
								// prints no hint. Numbering every body instead would count blocks
								// no hint ever named.
								//
								// Derived from `prev` rather than a counter, so the number is a
								// fact about the transcript rather than a second record of it.
								...((activity && detail?.length) || messageCollapses({ detail, shell, diff })
									? {
											detailRef: prev.filter((m) => m.detailRef !== undefined).length + 1,
										}
									: {}),
							},
						],
			)
			return id
		},
		[nextId, readSearchGroup],
	)
	/**
	 * A command's result as it reads in the scrollback: the command, then one
	 * `⎿` row under it, written together when the command finishes. Opening a
	 * chooser writes nothing; only a pick does.
	 */
	const pushCommandResult = useCallback(
		(command: string, text: string) => {
			pushMessage('system', command, false, '›', undefined, tokenColor('accent.user'))
			pushMessage('system', text, false, '⎿')
		},
		[pushMessage],
	)
	/**
	 * The launch `--effort` and the saved level, applied once the session's levels are known, and
	 * a level picked from a kept list dropped when the provider's answer no longer has it.
	 */
	const applyHeldEffort = useCallback(
		(target: AgentSession) => {
			const levels = target.reasoningEffortLevels
			if (levels === undefined) return
			const name = target.modelSummary ?? 'this model'
			const held = heldEffortRef.current
			if (held?.session === target) {
				heldEffortRef.current = null
				if (held.launch) {
					if (levels.includes(held.launch)) setReasoningEffort(held.launch)
					else
						pushMessage(
							'system',
							`--effort ${held.launch} is not offered by ${name}; using the provider default.`,
						)
					return
				}
				if (held.saved && levels.includes(held.saved)) setReasoningEffort(held.saved)
			}
			const chosen = reasoningEffortRef.current
			if (chosen !== undefined && !levels.includes(chosen)) {
				setReasoningEffort(undefined)
				pushMessage('system', `${chosen} is not offered by ${name}; using the provider default.`)
			}
		},
		[pushMessage, setReasoningEffort],
	)
	// A later answer can change the menu under a chosen level (a listing asked again while a
	// reply runs); it is held to the new one before the next message goes.
	const effortMenuNow = session?.reasoningEffortLevels
	useEffect(() => {
		if (session && effortMenuNow) applyHeldEffort(session)
	}, [applyHeldEffort, effortMenuNow, session])
	/** What to say while a session's levels are not known; saying it asks for them again. */
	const effortUnknown = useCallback(
		(target: AgentSession): string => {
			const text = effortUnknownText(target.modelSummary, target.reasoningEffortUnknown)
			void target.rereadReasoningEffort?.().then(() => {
				if (previousSessionRef.current !== target) return
				setReasoningVersion((version) => version + 1)
				applyHeldEffort(target)
			})
			return text
		},
		[applyHeldEffort],
	)
	/**
	 * Every system row except the two `✻` lines goes through here: the level
	 * picks the dot's colour, and a second line, when there is one, hangs
	 * under the dot as `⎿`. No caller chooses a glyph of its own.
	 */
	const workingFolderNoticeShownRef = useRef(false)
	/** The lines about cut instructions and memory already on screen. */
	const shownContextCutsRef = useRef(new Set<string>())
	const pushSystem = useCallback(
		(
			level: SystemLevel,
			content: string,
			options?: {
				readonly detail?: readonly string[]
				readonly meta?: string
				readonly continuation?: string
			},
		) => {
			const style = systemRowStyle(level)
			const id = pushMessage(
				'system',
				content,
				false,
				style.glyph,
				options?.detail,
				style.color,
				options?.meta,
			)
			if (options?.continuation)
				pushMessage(
					'system',
					options.continuation,
					false,
					CONTINUATION_GLYPH,
					undefined,
					tokenColor('text.muted'),
				)
			return id
		},
		[pushMessage],
	)
	/** The latest `pushSystem`, for work started once that reports later (the startup sweep). */
	const pushSystemLatestRef = useRef(pushSystem)
	pushSystemLatestRef.current = pushSystem
	/** The person's keybindings file: read now, read again when saved. */
	const keybindingsRef = useRef<{ reload(): void; stop(): void } | null>(null)
	const raiseWarningRef = useRef(raiseWarning)
	useEffect(() => {
		let reported = ''
		const handle = startKeybindings({
			file: keybindingsPath(),
			onLoad: (result) => {
				const text = result.warnings.join('\n')
				if (text === reported) return
				reported = text
				if (text === '') return
				pushSystemLatestRef.current(
					'warning',
					'Some keyboard shortcuts in your keybindings file were ignored.',
					{ detail: result.warnings },
				)
				raiseWarningRef.current(
					'Warning',
					[
						'Some keyboard shortcuts in your keybindings file were ignored.',
						...result.warnings,
					].join('\n'),
				)
			},
		})
		keybindingsRef.current = handle
		return () => {
			handle.stop()
			setKeyOverrides(new Map())
			keybindingsRef.current = null
		}
	}, [])
	/** Write a row a shared builder produced, as `pushMessage` writes a live one. */
	const pushRow = useCallback(
		(row: ToolRow) =>
			pushMessage(
				row.role,
				row.content,
				false,
				row.glyph,
				row.detail,
				row.glyphColor,
				row.meta,
				row.activity,
				undefined,
				row.shell,
				row.diff,
				row.contentColor,
				undefined,
				row.spans,
				row.box,
				// The picture a row names, or the one a read on its own line looked at.
				row.picture ?? row.group?.pictures?.[0],
			),
		[pushMessage],
	)
	/**
	 * Stopping background agents is the operator's act, so the model is told once,
	 * with its next turn and without waking it: one note for however many.
	 */
	const tellModelAgentsStopped = useCallback((stopped: readonly SubagentActivity[]) => {
		const note = stoppedByUserNote(stopped.map((agent) => agent.description || agent.agentId))
		if (note === undefined) return
		wakeLedgerRef.current.noteDirectChild({
			context: note,
			label: note,
			kind: 'advisory',
		})
	}, [])
	/**
	 * The operator stops every background agent still going: the model is told
	 * once, the conversation gets the one row that says so, and nothing else is
	 * written for the stop. The agents' own end rows and the turn's closing line
	 * would only repeat it (or split it), so they are marked as already said.
	 * Only a stop that was confirmed is claimed; any other agent keeps its own
	 * rows.
	 */
	const stopBackgroundAgentsByOperator = useCallback(
		(requested: readonly SubagentActivity[]) => {
			const stopped = requested.filter((agent) => {
				// Marked first: its end may be reported before the call returns.
				reportedAgentsRef.current.add(agent.viewId)
				const confirmed = session?.stopSubagent?.(agent.viewId) === true
				if (!confirmed) reportedAgentsRef.current.delete(agent.viewId)
				return confirmed
			})
			tellModelAgentsStopped(stopped)
			const wait = closingWaitRef.current
			if (wait !== null && stopped.length === requested.length)
				closingWaitRef.current = { ...wait, silent: true }
			pushMessage(
				'system',
				stopAllRow(requested.length, stopped.length),
				false,
				systemRowStyle('error').glyph,
				undefined,
				systemRowStyle('error').color,
			)
		},
		[pushMessage, session, tellModelAgentsStopped],
	)
	/**
	 * The stop-all chord (ctrl+x ctrl+k), from the composer or the rail: nothing
	 * running says so, the first press arms a 3 s confirm, the second stops every
	 * background agent still going and says how many.
	 */
	const requestStopAllAgents = useCallback(() => {
		const running = stoppableBackgroundAgents(railRowsRef.current)
		const armed = stopAllArmedRef.current !== null
		const step = stopAllStep(running.length, armed)
		if (stopAllArmedRef.current !== null) {
			clearTimeout(stopAllArmedRef.current)
			stopAllArmedRef.current = null
		}
		notices.remove(STOP_ALL_CONFIRM_KEY)
		if (step.kind === 'stop') {
			stopBackgroundAgentsByOperator(running)
			return
		}
		// "Nothing running" and "press again" are footer feedback that times out
		// (2 s and 3 s), never a
		// transcript row.
		notices.add({
			key: step.kind === 'arm' ? STOP_ALL_CONFIRM_KEY : 'kill-agents-none',
			text: step.notice,
			priority: 'immediate',
			timeoutMs: step.footerMs,
		})
		if (step.kind === 'arm') {
			// The second press is only a confirmation inside this window.
			const timer = setTimeout(() => {
				stopAllArmedRef.current = null
			}, step.footerMs)
			timer.unref?.()
			stopAllArmedRef.current = timer
		}
	}, [stopBackgroundAgentsByOperator, notices])
	useEffect(
		() =>
			session?.onSubagentReport?.((report) => {
				if (
					previousSessionRef.current !== session ||
					scopeRef.current?.sessionId !== report.parentSessionId ||
					report.parentSessionId === leavingConversationRef.current
				)
					return
				const label = 'Child follow-up ended. Its report is available to the parent.'
				wakeLedgerRef.current.noteDirectChild({
					context: report.text,
					label,
					kind: 'task-completion',
				})
				activeTurnInboxRef.current?.notify()
				// The model hears it; the person sees the agent's own notice line.
			}),
		[session],
	)
	// A running agent can say something to the conversation with its own
	// `send_message`. The person sees a collapsed `› Message from @name` row; the
	// model gets the text with its next turn, or an idle session wakes for it.
	// What was waiting belongs to one conversation: it is dropped when the conversation changes,
	// never when this effect only runs again for the same one (a reply held back by an open
	// question would be lost).
	// biome-ignore lint/correctness/useExhaustiveDependencies: the session is the trigger, not a value read
	useEffect(() => {
		wakeLedgerRef.current.resetChildMessages()
	}, [session])
	useEffect(
		() =>
			watchAgentMessagesIn({
				session,
				wakeLedgerRef,
				leavingConversationRef,
				setNoticeVersion,
				previousSessionRef,
				scopeRef,
				pushMessage,
			}),
		[session, pushMessage],
	)
	// A background agent that ends after the turn that launched it was over: the
	// model hears it with the next turn, or an idle session wakes for it. Every
	// agent that ended meanwhile joins the one wake (they share the wake ledger's agent messages,
	// which the wake empties into a single message). The operator's own stop is
	// not news; the stop key tells the model once, itself.
	useEffect(
		() =>
			session?.onSubagentCompletion?.((completion) => {
				if (
					previousSessionRef.current !== session ||
					scopeRef.current?.sessionId !== completion.parentSessionId ||
					completion.parentSessionId === leavingConversationRef.current ||
					completion.stoppedBy === 'user'
				)
					return
				wakeLedgerRef.current.noteChildMessage(completion.text)
				setNoticeVersion((version) => version + 1)
			}),
		[session],
	)
	/**
	 * A turn that ended over background agents still running. Its closing line is
	 * written when they end, with the wait counted; until then one dim line names
	 * what is pending.
	 */
	const closingWaitRef = useRef<{
		readonly since: number
		readonly pausedMs: number
		readonly lastEndedAt: number
		/** The operator stopped the agents: the wait ends without a line of its own. */
		readonly silent?: boolean
	} | null>(null)
	const [closingWaitVersion, setClosingWaitVersion] = useState(0)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the version is what moves; the ref holds the wait.
	useEffect(() => {
		closingWaitRef.current = null
		setClosingWaitVersion((version) => version + 1)
	}, [session])
	// The agents ended: write the closing line the turn was holding, with the
	// wait counted. Only between turns, so it never lands inside a streaming reply.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the version moves with the ref.
	useEffect(() => {
		const wait = closingWaitRef.current
		if (wait === null || state !== 'idle') return
		const mine = subagents.filter(
			(agent) =>
				agent.replayed !== true && !isWorkflowRunAgent(agent) && agent.startedAt >= wait.since,
		)
		if (pendingBackgroundAgents(mine, isWorkflowRunAgent).length > 0) return
		if (workflowRuns.some((run) => run.status === 'running')) return
		closingWaitRef.current = null
		setClosingWaitVersion((version) => version + 1)
		if (wait.silent === true) return
		const line = settleLine(
			Math.max(0, Date.now() - wait.since - wait.pausedMs),
			mine,
			new Date(),
			undefined,
			showTurnDurationRef.current,
			runningBackgroundNow(),
		)
		if (line) pushMessage('system', line, false, CLOSING_GLYPH, undefined, tokenColor('text.muted'))
	}, [subagents, workflowRuns, state, closingWaitVersion, pushMessage, runningBackgroundNow])
	const takeQueuedPrompt = useCallback(
		(index: number) => {
			const pending = roundQueueRef.current.items()
			const prompt = pending[index]
			if (!isRecallableHumanPrompt(prompt)) return null
			const remaining = [...pending.slice(0, index), ...pending.slice(index + 1)]
			replaceQueued(remaining)
			if (remaining.length === 0) setQueuePause(null)
			return {
				...(isWaitingShellLine(prompt)
					? { text: prompt.text.slice(1), shell: true as const }
					: { text: prompt.recallText ?? prompt.text }),
				...(prompt.attachments ? { attachments: prompt.attachments } : {}),
				...(prompt.triggers ? { triggers: prompt.triggers } : {}),
				...(prompt.pasted ? { pasted: prompt.pasted } : {}),
			}
		},
		[replaceQueued, setQueuePause],
	)
	const recallQueuedPrompt = useCallback(() => {
		const pending = roundQueueRef.current.items()
		let index = pending.length - 1
		while (index >= 0 && !isRecallableHumanPrompt(pending[index])) index -= 1
		if (index < 0) {
			pushMessage('system', 'No queued message to edit.')
			return null
		}
		return takeQueuedPrompt(index)
	}, [pushMessage, takeQueuedPrompt])
	const takeAllPending = useCallback(
		(messagesOnly?: boolean) =>
			takeAllPendingIn(
				{ roundQueueRef, setQueuePause, replaceQueued, activeTurnInboxRef },
				messagesOnly,
			),
		[replaceQueued, setQueuePause],
	)
	/** Esc with messages waiting: they come back to the box, ahead of anything typed there. */
	const takeAllPendingIntoBox = useCallback(
		(messagesOnly?: boolean): boolean => {
			const draft = takeAllPending(messagesOnly)
			if (!draft) return false
			composerDraftTokenRef.current += 1
			setComposerDraft({ token: composerDraftTokenRef.current, ahead: true, ...draft })
			return true
		},
		[takeAllPending],
	)

	/**
	 * The skill proposal's per-conversation facts: whether this conversation
	 * has proposed one, and whether it has used a skill. Keyed by the
	 * conversation generation, so `/clear`, `/resume` and a fork start over.
	 */
	const learningRef = useRef({
		generation: -1,
		proposed: false,
		skillUsed: false,
	})
	/** `/skills save off|on` in this session, over whatever the config files say. */
	const skillSuggestOverrideRef = useRef<boolean | undefined>(undefined)
	/** `/config triggers on|off` in this session, over whatever the config files say. */
	const [composerTriggersOverride, setComposerTriggersOverride] = useState<boolean | undefined>()
	const composerTriggerSettings = useMemo(
		() => withWorkflowKeywordSwitch(resolveComposerTriggers(ctx.composerTriggers), ctx.workflow),
		[ctx.composerTriggers, ctx.workflow],
	)
	const composerTriggerRegistry = useMemo(
		() =>
			compileRegistry(BUILTIN_TRIGGERS, {
				arming: composerTriggerSettings.arming,
				locales: composerTriggerSettings.languages,
			}),
		[composerTriggerSettings],
	)
	const composerTriggersOn = composerTriggersOverride ?? composerTriggerSettings.enabled

	// The theme the printed transcript was drawn in. Rows already in scrollback keep the colours they
	// were printed with, so a theme that is saved reprints the transcript, the way a resize does.
	const printedThemeRef = useRef(shownTheme())
	// biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the signal that <Static> printed again.
	useEffect(() => {
		printedThemeRef.current = shownTheme()
	}, [resetKey])
	const applyThemeChoice = useCallback(
		(setting: ThemeSetting) => {
			pushMessage('system', saveTheme(setting))
			if (shownTheme() !== printedThemeRef.current)
				resetTranscript({ preserveTranscriptScreen: true })
		},
		[pushMessage, resetTranscript],
	)
	// The picker's highlighted row is shown while it is open; closing it for any reason drops the preview.
	useEffect(() => {
		setThemePreview(
			choicePicker?.kind === 'theme' ? choicePicker.values[selectedChoice] : undefined,
		)
	}, [choicePicker, selectedChoice])
	/** `/config recap on|off` in this session, over whatever the config files and environment say. */
	const [recapOverride, setRecapOverride] = useState<boolean | undefined>()
	const recapOn =
		recapOverride ?? recapEnabled({ env: process.env, tui: initialCtx.tui, interactive: true })
	const recapOnRef = useRef(recapOn)
	recapOnRef.current = recapOn
	/** `/config tips on|off` in this session, over whatever the config files say. */
	const [spinnerTipsOverride, setSpinnerTipsOverride] = useState<boolean | undefined>()
	const spinnerTipsOn = spinnerTipsOverride ?? ctx.tui?.spinnerTips !== false
	/** `/config showTurnDuration on|off` in this session, over whatever the config files say. */
	const [turnDurationOverride, setTurnDurationOverride] = useState<boolean | undefined>()
	const showTurnDuration =
		turnDurationOverride ?? ctx.tui?.showTurnDuration ?? DEFAULT_SHOW_TURN_DURATION
	const showTurnDurationRef = useRef(showTurnDuration)
	showTurnDurationRef.current = showTurnDuration
	/** Tool calls the reply in flight has made; the tip picker reads and clears it at the reply's end. */
	const turnToolCallsRef = useRef(0)
	const spinnerTip = useSpinnerTip({
		store: tipHistory,
		enabled: spinnerTipsOn,
		busy: state !== 'idle',
		statusLineSet: ctx.statusLine !== undefined,
		// The tip is for someone who turned the notices off.
		notificationsSet: ctx.tui?.notifications !== false,
		lastTurnToolCalls: () => {
			const calls = turnToolCallsRef.current
			turnToolCallsRef.current = 0
			return calls
		},
	})
	/**
	 * Whether the model can run `skill-creator` here, which save-as-skill
	 * needs. Read once for the tag row; read again when a turn starts and when
	 * its follow-up would run, in case the skills changed meanwhile.
	 */
	const readSkillCreator = useCallback((): boolean => {
		try {
			const creator = discoverSkills({
				cwd: ctx.cwd,
				...(ctx.skills ? { config: ctx.skills } : {}),
			}).find((skill) => skill.name === SKILL_CREATOR_SKILL)
			return Boolean(creator && !creator.problem && creator.invocation !== 'operator')
		} catch {
			return false
		}
	}, [ctx.cwd, ctx.skills])
	const skillCreatorAvailable = useMemo(() => readSkillCreator(), [readSkillCreator])
	/** The session as the triggers see it right now, for a check at a turn's start or end. */
	const triggerContextNow = useCallback(
		(): TriggerContext => ({
			permissionMode: permissionModeRef.current,
			sessionHypermode: hypermodeRef.current,
			effortMenu: (session?.reasoningEffortLevels?.length ?? 0) > 0,
			effortUnknown: session?.reasoningEffortLevels === undefined,
			// The interactive session always mounts `Agent` and the `schedule`
			// tool; only scheduled runs withhold them, and those never read
			// composer triggers.
			agentTool: true,
			skillCreator: readSkillCreator(),
			scheduleTool: true,
		}),
		[readSkillCreator, session],
	)
	/** A turn's hand-off to its after-turn triggers; assigned below, where the queue lives. */
	const triggerFollowUpsRef = useRef<
		| ((
				st: StreamState,
				ending: 'completed' | 'stopped' | 'paused' | 'cancelled' | 'failed',
		  ) => boolean)
		| null
	>(null)
	const conversationLearning = useCallback(() => {
		if (learningRef.current.generation !== conversationGenRef.current) {
			learningRef.current = {
				generation: conversationGenRef.current,
				proposed: false,
				skillUsed: false,
			}
		}
		return learningRef.current
	}, [])
	/**
	 * After a turn settles: one dim line proposing to save it as a skill, when
	 * the turn earned it (`judgeSkillSuggestion`) and the anti-nag ledger lets
	 * it through. Costs nothing and saves nothing; `/skills save` does that.
	 */
	// At most one proposal in a whole run of the program: a second one, in another conversation, is
	// the same line twice.
	const skillSuggestedThisSessionRef = useRef(false)
	const offerSkillSuggestion = useCallback(
		(st: StreamState) =>
			offerSkillSuggestionIn(
				{
					ctxRef,
					permissionModeRef,
					pushMessage,
					skillSuggestOverrideRef,
					conversationLearning,
					skillSuggestedThisSessionRef,
					decisionPointsRef,
				},
				st,
			),
		[conversationLearning, pushMessage],
	)

	const { reportedAgentsRef, endedWorkflowTurnsRef, flushWorkflowNotices } = useAgentReceipts({
		session,
		activeTools,
		agentCallsOn,
		subagents,
		subagentsRef,
		teamSnap,
		teamSnapRef,
		activeToolsRef,
		flushLaunchReceiptsRef,
		pushMessage,
		pushRow,
	})

	const {
		modeReader,
		scheduledReader,
		permissionAvailability,
		saveModeIfChanged,
		restoredModeRef,
		conversationFoldersRef,
		restoreSavedPermissionsRef,
		terminalFoldersRef,
		restoredFoldersRef,
		removedFoldersRef,
		leaveRestoredPermissionsRef,
		addConversationFoldersRef,
		sayRestoredPermissionsRef,
		saveAddedFolders,
		moveAddedFolders,
		commitPermissionMode,
		applyPermissionMode,
		handleAutoModeLimit,
		settingsProfile,
		applyEffortChoice,
		applyReasoningEffort,
		applyFastMode,
		toggleThinking,
		stepReasoningEffort,
	} = useModes({
		initialCtx,
		ctx,
		setCtx,
		ctxRef,
		state,
		session,
		launchEffortPendingRef,
		savedEffortPendingRef,
		setPermissionModeState,
		permissionModeRef,
		autoModeNoticeShownRef,
		bypassAvailableRef,
		permissionModeSourceRef,
		launchNamedMode,
		reasoningEffortRef,
		thinkingOffFromRef,
		setReasoningEffort,
		heldEffortRef,
		hypermodeRef,
		setHypermodeActivation,
		setHypermode,
		fastModeRef,
		setSpeedView,
		setFastMode,
		sandboxShellRef,
		shellRecordDir,
		setChoicePicker,
		conversationPickRef,
		effortDefaultHeldRef,
		abortRef,
		activeTurnInboxRef,
		replyBeganRef,
		liveModelPickRef,
		permissionResolveRef,
		checkStoppedTurnRef,
		rulesChanged,
		sessionsRef,
		scopeRef,
		conversationMaterializedRef,
		addNotice,
		removeNotice,
		hasUnsettledTurn,
		pushMessage,
		pushCommandResult,
		effortUnknown,
	})

	const recordFeedback = useCallback(
		(sessionId: SessionId, messageIdValue: string, rating: 'good' | 'bad', note?: string) =>
			recordFeedbackIn(
				{ sessionsRef, pushMessage, pushSystem },
				sessionId,
				messageIdValue,
				rating,
				note,
			),
		[pushMessage, pushSystem],
	)

	/** The person ran a skill that carries hooks: they attach for the rest of the conversation. */
	const attachSkillHooks = useCallback(
		(skill: {
			name: string
			dirPath: string
			hooksSource: string
			source?: string
		}): { readonly remove: () => void } | undefined => {
			if (!session?.skillHooks) {
				pushMessage(
					'system',
					`Skill ${skill.name} carries hooks, but this session has no hook runtime, so they are not attached.`,
				)
				return undefined
			}
			return session.skillHooks.use(skill)
		},
		[session, pushMessage],
	)

	const activateSkill = useCallback(
		(name: string): void => {
			const info = discoverSkills({
				cwd: ctx.cwd,
				...(ctx.skills ? { config: ctx.skills } : {}),
			}).find((skill) => skill.name === name)
			if (!info) {
				pushMessage('system', `No skill named "${name}". See /skills.`)
				return
			}
			try {
				const body = loadSkillBody(info)
				setActiveSkills((previous) => [
					...previous.filter((skill) => skill.name !== info.name),
					{ name: info.name, body },
				])
				conversationLearning().skillUsed = true
				recordSkillUse(info.name, body.length)
				const carried = hooksOf(info)
				if (carried) attachSkillHooks(carried)
				pushMessage('system', `Activated skill: ${info.name}`)
			} catch (error) {
				pushSystem('error', explainFailure(error, `Could not load skill "${name}".`))
			}
		},
		[attachSkillHooks, conversationLearning, ctx.cwd, ctx.skills, pushMessage, pushSystem],
	)

	/** Keep what was ticked in the user config; nothing ticked takes the key out. */
	const saveFooterItems = useCallback(
		(
			surface: 'status' | 'title',
			items: readonly FooterSetupState['entries'][number]['id'][],
		): void => {
			const key = surface === 'status' ? 'statusLineItems' : 'terminalTitleItems'
			try {
				if (items.length > 0) setUserConfigValue(['tui', key], items)
				else deleteUserConfigValue(['tui', key])
			} catch (error) {
				pushSystem(
					'error',
					explainFailure(
						error,
						`Failed to save ${surface === 'status' ? 'status line' : 'terminal title'} items.`,
					),
				)
				return
			}
			const next = { ...ctxRef.current, tui: { ...ctxRef.current.tui, [key]: items } }
			ctxRef.current = next
			setCtx(next)
			if (surface === 'status' && items.length > 0 && next.statusLine)
				pushMessage(
					'system',
					'Saved. Your statusLine command still draws the line; the items show without it.',
				)
		},
		[pushMessage, pushSystem],
	)

	const removeStoredCredential = useCallback(
		(target: SubscriptionProviderId | 'google' | 'all' | ApiKeyLogoutTarget) =>
			removeStoredCredentialIn({ runProbeRef, pushMessage, pushSystem }, target),
		[pushMessage, pushSystem],
	)

	/** Publish one recoverable, read-only tombstone before leaving the TUI. */
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const archiveCurrentConversation = useCallback(
		() =>
			archiveCurrentConversationIn({
				onExitSummary,
				state,
				roundQueueRef,
				compactingRef,
				abortRef,
				sessionsRef,
				scopeRef,
				conversationMaterializedRef,
				closeAndExit,
				goalActivation,
				persistenceTailRef,
				conversationGenRef,
				hasUnsettledTurn,
				conversationMutationRef,
				setConversationMutation,
				exportingRef,
				pushMessage,
			}),
		[exit, goalActivation, hasUnsettledTurn, onExitSummary, pushMessage, state],
	)

	/**
	 * Resolve the one durable conversation boundary shared by both export
	 * destinations. The chooser itself owns input, but it does not weaken this
	 * admission check: a direct `/export path` and a later chooser selection
	 * must prove the same session and turn stability before reading evidence.
	 */
	const stableExportSource = useCallback((): {
		readonly sessions: CliSessions
		readonly sessionId: SessionId
	} | null => {
		const sessions = sessionsRef.current
		const sessionId = scopeRef.current?.sessionId
		if (!sessions || !sessionId || !conversationMaterializedRef.current) {
			pushMessage(
				'system',
				!conversationMaterializedRef.current
					? 'There is no conversation to export yet — send a message first.'
					: 'Cannot export this conversation because it is not being saved.',
			)
			return null
		}
		if (
			abortRef.current ||
			state !== 'idle' ||
			hasUnsettledTurn() ||
			compactingRef.current ||
			roundQueueRef.current.items().length > 0 ||
			exportingRef.current
		) {
			pushMessage(
				'system',
				'A reply, queued message, summary or export is still running. Wait for it to finish, then export.',
			)
			return null
		}
		return { sessions, sessionId }
	}, [hasUnsettledTurn, pushMessage, state])

	/**
	 * Shift+Tab: `prompt` → `accept-edits` → `plan` → `auto` → `prompt`. `auto` is a stop only when
	 * the session may use it
	 * (launched in it, or `--allow-dangerously-skip-permissions`); otherwise
	 * plan returns to `prompt`. `strict` is a deliberate choice made by name
	 * in `/permissions` and the key returns it to `prompt`. The change goes through the same path `/permissions`
	 * uses and takes effect at once, mid-turn included; the footer is its only
	 * on-screen reply (see `applyPermissionMode`).
	 */
	const cyclePermissionMode = useCallback((): void => {
		const current = permissionModeRef.current
		applyPermissionMode(nextCycleMode(current, permissionAvailability()), false)
	}, [applyPermissionMode, permissionAvailability])

	const runConversationExport = useCallback(
		(destination: ConversationExportDestination): void => {
			const source = stableExportSource()
			if (!source) return

			exportingRef.current = true
			setState('thinking')
			const generation = conversationGenRef.current
			void (async () => {
				try {
					await persistenceTailRef.current
					if (
						conversationGenRef.current !== generation ||
						scopeRef.current?.sessionId !== source.sessionId
					) {
						throw new Error('The active conversation changed before the export finished.')
					}

					const { conversationMarkdown, writeConversationExport } = await import(
						'../integrations/sessions/transcript-export.js'
					)
					const projected = await conversationMarkdown(source.sessions, source.sessionId)
					if (destination.kind === 'file') {
						const written = await writeConversationExport(
							projected.markdown,
							destination.path,
							ctx.cwd,
						)
						pushMessage(
							'system',
							`Exported ${plural(projected.turns, 'reply', 'replies')} to ${homePath(written.path)} (${formatSize(written.bytes)}). Existing files are never overwritten.`,
						)
						return
					}

					const outcome = await clipboard.copy(projected.markdown)
					if (!outcome) pushMessage('system', 'That copy was replaced by a newer one.')
					else {
						const { text, ok } = describeCopy(
							outcome,
							bypassKey(process.env),
							plural(projected.turns, 'reply', 'replies'),
						)
						pushMessage('system', ok ? text : `${text} Choose Save to file instead.`)
					}
				} catch (err) {
					pushMessage(
						'system',
						err instanceof Error && err.message.startsWith('Export target already exists')
							? 'That file already exists, so nothing was overwritten. Choose another name.'
							: explainFailure(err, 'Could not export this conversation.'),
					)
				} finally {
					exportingRef.current = false
					if (conversationGenRef.current === generation) setState('idle')
				}
			})()
		},
		[ctx.cwd, clipboard, pushMessage, stableExportSource],
	)

	/** The names `/mcp reconnect|enable|…` completes, as of the last time the servers were read. */
	const toolServerNamesRef = useRef<readonly string[]>([])
	/** Every tool server as it stands for `/mcp` and the plugin screen. */
	const toolServerView = (owner: AgentSession) => {
		const current = toolServerStatus(owner)
		if (ctx.strictMcpConfig || ctx.palId) return current
		try {
			const held = new Set([...current.connected, ...current.failed].map((item) => item.name))
			const profile = ctx.configDebug?.selectedProfile?.name
			const { toolServers } = loadConfigWithProvenance({
				cwd: ctx.cwd,
				...(profile ? { profile } : {}),
			})
			// Only the command line's own servers stand over a project's waiting one of the name.
			const waiting = pendingProjectMcpServers({ cwd: ctx.cwd }).pending.filter(
				(name) =>
					waitsForApproval(toolServers, name) && !Object.hasOwn(ctx.launchMcpServers ?? {}, name),
			)
			const off = [...(toolServers?.off ?? []), ...(owner.pluginServersOff?.() ?? [])].filter(
				(name) => !held.has(name) && !Object.hasOwn(ctx.launchMcpServers ?? {}, name),
			)
			toolServerNamesRef.current = off
			return { ...current, waiting: [...waiting, ...current.waiting], off }
		} catch {
			// The configuration loader reports unreadable project files.
			return current
		}
	}
	const toolServerNames = (): readonly string[] => {
		if (!session) return []
		const status = toolServerStatus(session)
		return [
			...new Set([
				...Object.keys(session.toolServerDefinitions?.() ?? {}),
				...[...status.connected, ...status.failed].map((server) => server.name),
				...toolServerNamesRef.current,
			]),
		]
	}

	/** The sign-ins waiting on a browser, by server name. */
	const toolServerSignInsRef = useRef(new Map<string, AbortController>())

	/** Everything the plugin screen shows, read from the session and the folder as they are now. */
	const pluginScreenInputs = (owner: AgentSession | null | undefined): ScreenInputs => ({
		mcp: owner ? toolServerView(owner) : null,
		...(ctxRef.current.mcpServers ? { mcpServers: ctxRef.current.mcpServers } : {}),
		plugins: owner?.plugins?.list() ?? [],
		pluginsNote: noPluginsReason(ctxRef.current.plugins),
		skills: discoverSkills({
			cwd: ctxRef.current.cwd,
			...(ctxRef.current.skills ? { config: ctxRef.current.skills } : {}),
		}),
		usage: readSkillUsage(),
		now: Date.now(),
	})

	const runPluginEffect = (screen: PluginScreenState, effect: ScreenEffect) =>
		runPluginEffectIn(
			{
				state,
				session,
				permission,
				pluginScreenRef,
				setPluginScreen,
				setChoicePicker,
				appLifetime,
				conversationGenRef,
				pluginScreenInputs,
				handleSubmitRef,
			},
			screen,
			effect,
		)

	const scheduleModelName = (): string | undefined => {
		const model = scheduleLiveRef.current?.model
		return model ? `${model.provider}${model.model ? `/${model.model}` : ''}` : undefined
	}
	/** Bare `/schedule`, or `/schedule edit <job>` with nothing to change yet. False: print instead. */
	const openScheduleScreen = (args: readonly string[]): boolean => {
		const [verb, ref, extra] = args
		const edit = verb === 'edit' && ref && !ref.startsWith('-') && extra === undefined
		if (verb !== undefined && !edit) return false
		if (!scheduleRef.current) return false
		// Unavailable: the reason has been said.
		const context = scheduleRef.current.commandContext()
		if (!context) return true
		let screen: ScheduleScreenState | undefined
		try {
			screen = openScheduleScreenState(context.home, edit ? ref : undefined)
		} catch (error) {
			pushSystem('error', explainFailure(error, 'Could not read the scheduled jobs.'))
			return true
		}
		if (!screen) return false
		setSelectedChoice(0)
		setScheduleScreen(screen)
		setChoicePicker({ kind: 'schedule-screen', title: 'Scheduled tasks', values: [], options: [] })
		return true
	}
	const closeScheduleScreen = (): void => {
		setScheduleScreen(null)
		setChoicePicker(null)
	}
	/** Read the jobs again and say `notice` on the screen, or in the conversation once it is gone. */
	const noteScheduleScreen = (notice?: string): void => {
		const open = scheduleScreenRef.current
		const context = scheduleRef.current?.commandContext()
		if (!open || !context || choicePickerRef.current?.kind !== 'schedule-screen') {
			if (notice) pushMessage('system', notice)
			return
		}
		setScheduleScreen({
			...refreshScheduleScreen(open, context.home),
			...(notice ? { notice } : {}),
		})
	}
	/** Open a run's conversation from the screen; a run that waits is then asked about. */
	const openScheduledRun = async (sessionId: string, waiting: boolean): Promise<void> => {
		if (state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()) {
			noteScheduleScreen('Wait for the reply that is running to finish, then open the run.')
			return
		}
		const askAboutIt = () => {
			pendingScheduledResumeRef.current = sessionId
			setScheduledResumeRequest((count) => count + 1)
		}
		if (conversationMaterializedRef.current && scopeRef.current?.sessionId === sessionId) {
			closeScheduleScreen()
			if (waiting) askAboutIt()
			else pushMessage('system', 'That run’s conversation is the one on screen.')
			return
		}
		const sessions = sessionsRef.current
		const conversation = sessions
			? (await listRecent(sessions, 1_000)).find((row) => row.id === sessionId)
			: undefined
		if (!conversation || !openConversationRef.current) {
			noteScheduleScreen(
				'That run’s conversation is no longer in this folder. It may have been archived (/unarchive) or deleted.',
			)
			return
		}
		closeScheduleScreen()
		// The picker's own state, so the composer takes nothing until the switch is done.
		setResumePr(null)
		setResumeList([conversation])
		setResumeOthers(null)
		setResumeQuery('')
		setResumeScope('folder')
		setResumeRenaming(null)
		setResumeNotice(undefined)
		setSelectedResume(0)
		setPhase('resume')
		await openConversationRef.current(conversation)
		if (waiting && scopeRef.current?.sessionId === sessionId) askAboutIt()
	}
	const settleScheduleScreen = async (
		work: Promise<ScreenActionResult>,
		at: ScheduleValue | undefined,
	): Promise<void> => {
		scheduleScreenBusyRef.current = true
		try {
			const result = await work
			if (result.say) {
				closeScheduleScreen()
				pushMessage('system', result.say)
			} else if (result.resume) {
				await openScheduledRun(result.resume.sessionId, result.resume.waiting)
			} else if (result.prompt && at && scopeRef.current) {
				textPromptTokenRef.current += 1
				setTextPrompt({
					token: textPromptTokenRef.current,
					kind: 'schedule-edit',
					scheduleEdit: { ...at, field: result.prompt.field },
					title: result.prompt.title,
					placeholder: result.prompt.placeholder,
					emptyNotice: 'Type a value, or press Esc to change nothing.',
					initialValue: result.prompt.initialValue,
					sessionId: scopeRef.current.sessionId,
				})
			} else noteScheduleScreen(result.notice)
		} catch (error) {
			noteScheduleScreen(explainFailure(error, 'That did not work.'))
		} finally {
			scheduleScreenBusyRef.current = false
		}
	}
	const runScheduleScreen = (effect: ScheduleScreenEffect): void => {
		const open = scheduleScreenRef.current
		const context = scheduleRef.current?.commandContext()
		const entry = open ? scheduleScreenJob(open, effect.key) : undefined
		if (!context || !entry || scheduleScreenBusyRef.current) return
		void settleScheduleScreen(
			runScreenEffect(context, entry, effect),
			effect.kind === 'edit'
				? { key: effect.key, field: effect.field, hold: effect.hold }
				: undefined,
		)
	}
	scheduleValueRef.current = (at, value) => {
		const open = scheduleScreenRef.current
		const context = scheduleRef.current?.commandContext()
		const entry = open ? scheduleScreenJob(open, at.key) : undefined
		if (!context || !entry) {
			pushMessage('system', 'The task screen was closed, so nothing was changed.')
			return
		}
		void settleScheduleScreen(applyScreenValue(context, entry, at.field, value, at.hold), undefined)
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const applyChoiceSelection = useCallback(
		(index: number) =>
			applyChoiceSelectionIn(
				{
					ctx,
					modelHistoryRef,
					session,
					permissionModeRef,
					effortScopeRef,
					hypermodeRef,
					sandboxShellRef,
					roundQueueRef,
					setQueuePause,
					choicePickerRef,
					commandPickerSubmitRef,
					mainCommandConfirmedRef,
					setSelectedChoice,
					chooseModelRef,
					setChoicePicker,
					textPromptTokenRef,
					presetHostRef,
					memoryHostRef,
					keymapHostRef,
					decisionChooseRef,
					setTextPrompt,
					setComposerDraft,
					composerDraftTokenRef,
					workflowRunsRef,
					openWorkflowFromRail,
					reviewOptionsRef,
					reviewAsk,
					reviewChoiceInFlightRef,
					appLifetime,
					sendReview,
					sendReviewWhenReady,
					scopeRef,
					peersRef,
					networkRef,
					pushMessage,
					pushCommandResult,
					pushSystem,
					applyThemeChoice,
					permissionAvailability,
					commitPermissionMode,
					applyPermissionMode,
					settingsProfile,
					applyEffortChoice,
					recordFeedback,
					removeStoredCredential,
					archiveCurrentConversation,
					runConversationExport,
					applySettingLive,
					accountActionsRef,
				},
				index,
			),
		[
			advanceQueueContinuation,
			appLifetime.signal,
			applyEffortChoice,
			applyPermissionMode,
			archiveCurrentConversation,
			ctx.cwd,
			enqueueQueued,
			pushMessage,
			recordFeedback,
			removeStoredCredential,
			runConversationExport,
			setChoicePicker,
			setSelectedChoice,
			setTextPrompt,
			session,
			state,
			permission,
		],
	)

	const {
		decisionPointsRef,
		sendTerminalNotification,
		pauseClockRef,
		approvalNotifierRef,
		askOnScreen,
		announceApproval,
	} = useTerminalNotices({
		ctx,
		ctxRef,
		stdout,
		writeStdout,
		session,
		questionRef,
		choicePickerRef,
		decisionSessionId,
		cardGate,
		notificationFailureShownRef,
		lastKeyAtRef,
		permissionResolveRef,
		permissionShownRef,
		permissionAsksRef,
		conversationNamesRef,
		saveSkillPromptRef,
		planPromptRef,
		planCardRef,
		scheduleReviewPromptRef,
		questionDialogRef,
		agentNotifyRef,
		pushMessage,
	})

	const {
		flowRef,
		flowFreeze,
		appendToMessage,
		flushStream,
		replyCutOffRef,
		movedAsideRef,
		finalizeMessage,
		closeLiveReply,
		clearReplyLive,
		returnToBox,
		offerUnfinishedReply,
	} = useReplyRows({
		stdout,
		terminal,
		fullscreenOn,
		setMessages,
		rawOutput,
		setThinking,
		setProviderWaitNotice,
		providerWaitNoticeRef,
		setReviewing,
		setTurnTokens,
		turnTokensShownAt,
		turnTokensTimer,
		setSummarising,
		setComposerDraft,
		liveStreamRef,
		setHandoffPark,
		composerDraftTokenRef,
		readSearchGroup,
		clearActiveTools,
		boxContentRef,
		conversationGenRef,
		pushMessage,
		pushSystem,
	})

	const ensureSessions = useCallback(
		() =>
			ensureSessionsIn({
				ctxRef,
				lastCompletedOutputRef,
				setMessages,
				modelHistoryRef,
				initialConversationIdRef,
				folderNoticeRef,
				palDefinitionRef,
				setHistory,
				setEarlierPrompts,
				appStartedAtRef,
				crossSessionStartedRef,
				restoreShellRecords,
				resumeAccountRef,
				accountFellBackNoticeRef,
				nextId,
				sessionsRef,
				scopeRef,
				sourceDeliveryPollRef,
				conversationMaterializedRef,
				restoreWaitingMessages,
				pendingGoalResumeRef,
				pendingScheduledResumeRef,
				pushMessage,
				pushSystemLatestRef,
				showTurnDurationRef,
				restoreSavedPermissionsRef,
				offerUnfinishedReply,
			}),
		[
			nextId,
			offerUnfinishedReply,
			pushMessage,
			restoreShellRecords,
			restoreWaitingMessages,
			restoreSavedPermissionsRef,
		],
	)

	const materializeConversation = useCallback(
		() =>
			materializeConversationIn({
				sessionsRef,
				scopeRef,
				sourceDeliveryPollRef,
				conversationMaterializedRef,
				materializationRef,
				conversationMutationRef,
				saveAddedFolders,
				moveAddedFolders,
				ensureSessions,
			}),
		[ensureSessions, moveAddedFolders, saveAddedFolders],
	)

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const hydrateSession = useCallback(
		(
			requestedPrefs: Preferences,
			detectedNow: readonly DetectedProvider[],
			options?: {
				readonly signal?: AbortSignal
				readonly persistSelection?: boolean
				readonly announce?: boolean
				/** Follow an interactive model choice with the published session's effort menu. */
				readonly chooseReasoningEffort?: boolean
				/** Revalidate a deferred host action immediately before candidate publication. */
				readonly beforePublish?: () => void
				/**
				 * Whether Auto runs on the rebuilt session. A model the person picked
				 * by hand passes `false`; choosing Auto passes `true`. Left out, a
				 * saved pick (`persistSelection`) turns it off and anything else
				 * keeps it as it is.
				 */
				readonly auto?: boolean
				/** The same provider and model are rebuilt, so the chosen effort stays. */
				readonly keepEffort?: boolean
				/**
				 * The count of effort changes to measure from: a level changed since is the
				 * person's answer for their next message, so the new model keeps it.
				 */
				readonly keepEffortChangedSince?: number
				/** Chosen before the reply failed: it is no word to go on with what waits. */
				readonly keepQueueHeld?: boolean
				/** The pick was held to this conversation, and the line after says so. */
				readonly sessionOnly?: boolean
			},
		) =>
			hydrateSessionIn(
				{
					initialCtx,
					examplePrompts,
					ctx,
					ctxRef,
					overviewRef,
					palDefinitionRef,
					palRouteSessionRef,
					palDefaultPreferencesRef,
					learnedQueueRef,
					flushLearnedRef,
					setPhase,
					setSession,
					setTranscriptOwned,
					setCurrentProvider,
					savedPrefsRef,
					autoActiveRef,
					setAutoActive,
					launchEffortPendingRef,
					savedEffortPendingRef,
					setPermissionModeState,
					permissionModeRef,
					showAutoDefaultNoticeRef,
					permissionModeSourceRef,
					reasoningEffortRef,
					reasoningEffortChangesRef,
					setReasoningEffort,
					heldEffortRef,
					hypermodeRef,
					fastModeRef,
					launchFastPendingRef,
					setFastMode,
					setUserCommands,
					setMentionCandidates,
					setExampleFile,
					roundQueueRef,
					advanceQueueContinuation,
					setComputerRun,
					setComputerPause,
					computerSignalRef,
					setSelectedChoice,
					resumeSwitchingRef,
					setChoicePicker,
					raiseWarning,
					conversationPickRef,
					effortDefaultHeldRef,
					memorySwitchesRef,
					decisionOfferPendingRef,
					cuOfferPendingRef,
					cuOfferMadeRef,
					sessionAccountRef,
					accountReasonRef,
					resumeAccountRef,
					accountFellBackNoticeRef,
					commandHostBridge,
					appLifetime,
					mentionRootRef,
					mentionLoadRef,
					loadMentionFiles,
					previousSessionRef,
					setReasoningVersion,
					browserProfileRef,
					learningQuestions,
					sessionsRef,
					scopeRef,
					scheduleLiveRef,
					scheduleRef,
					pushNotificationToolRef,
					saveSkillToolRef,
					peersRef,
					peerTools,
					pushMessage,
					pushCommandResult,
					applyHeldEffort,
					workingFolderNoticeShownRef,
					shownContextCutsRef,
					pushSystem,
					raiseWarningRef,
					restoredModeRef,
					conversationFoldersRef,
					removedFoldersRef,
					addConversationFoldersRef,
					sayRestoredPermissionsRef,
					ensureSessions,
				},
				requestedPrefs,
				detectedNow,
				options,
			),
		[
			appLifetime.signal,
			advanceQueueContinuation,
			ensureSessions,
			pushMessage,
			raiseWarning,
			setChoicePicker,
			setReasoningEffort,
			setSelectedChoice,
		],
	)

	const copySignIn = useCallback(
		async (text: string, what: 'address' | 'code') =>
			describeSignInCopy(await clipboard.copy(text), what),
		[clipboard],
	)

	/**
	 * Sign in to a subscription without leaving namzu.
	 *
	 * A bare `/login` no longer guesses a provider: it mounts the subscription
	 * picker first. The argument form remains the paste-completion half of the
	 * browser-callback attempt already in flight.
	 *
	 * ## Why it re-probes instead of installing the credential directly
	 *
	 * The login writes to the same file `discoverProviders` reads, so re-running
	 * the probe is not a lazy substitute for wiring the credential in: it is the
	 * only version that cannot disagree with a cold start. Building a session
	 * from the returned credential here, in parallel, would be a SECOND way to
	 * arrive at a provider — and the day the two differ, the operator's session
	 * works until they restart, which is the worst possible moment to find out.
	 *
	 * It also gets the no-preferences case right for free: a first-run operator
	 * who signs in lands in the picker, which is exactly where someone with a
	 * working credential and no chosen provider should be.
	 */
	const startOrFinishLogin = useCallback(
		async (pasted?: string, provider?: SubscriptionProviderId) => {
			if (pasted !== undefined) {
				const pending = loginRef.current
				if (!pending) {
					pushMessage(
						'system',
						'There is no sign-in waiting to be finished. Run /login on its own to start one.',
					)
					return
				}
				const outcome = await pending.completeWithPastedCode(pasted)
				pending.cancel()
				loginRef.current = null
				loginAbortCleanupRef.current?.()
				loginAbortCleanupRef.current = null
				if (!outcome.ok) {
					pushMessage('system', describeLoginOutcome(outcome))
					return
				}
				setPickerInitialView('providers')
				await runProbeRef.current?.({ signedIn: 'anthropic' })
				return
			}

			cancelPendingLogin()
			setPickerNotice(null)
			setKeyEntryFor(null)
			setPickerDetected(null)
			setPickerSelectionKind('provider-and-model')
			setPickerInitialView('subscriptions')
			setPickerSignIn(provider ?? null)
			setPhase('picker')
		},
		[cancelPendingLogin, pushMessage],
	)

	const startLoginFromPicker = useCallback(
		(
			provider: SubscriptionProviderId,
			signal: AbortSignal,
			attempt: { readonly useCode: boolean; readonly show: (view: SignInView) => void },
		) =>
			startLoginFromPickerIn(
				{
					setPickerInitialView,
					setPickerNotice,
					setPickerSignIn,
					loginRef,
					codexLoginRef,
					loginAbortCleanupRef,
					cancelPendingLogin,
					runProbeRef,
				},
				provider,
				signal,
				attempt,
			),
		[cancelPendingLogin],
	)

	const finishLoginFromPicker = useCallback(
		(pasted: string, signal: AbortSignal) =>
			finishLoginFromPickerIn(
				{
					setPickerInitialView,
					setPickerNotice,
					loginRef,
					codexLoginRef,
					loginAbortCleanupRef,
					runProbeRef,
				},
				pasted,
				signal,
			),
		[],
	)

	const continueAfterSignIn = useCallback(
		(
			probe: Awaited<ReturnType<typeof probeAgentSession>>,
			signedIn: SubscriptionProviderId,
			signal: AbortSignal,
		) =>
			continueAfterSignInIn(
				{
					setMessages,
					palDefinitionRef,
					setPhase,
					setDetected,
					detectedRef,
					setKeyEntryFor,
					setPickerInitialView,
					setPickerDetected,
					setPickerSelectionKind,
					savedPrefsRef,
					setPickerNotice,
					credentialGapRowRef,
					sessionAccountRef,
					accountReasonRef,
					resumeAccountRef,
					previousSessionRef,
					sessionsRef,
					scopeRef,
					pushMessage,
					hydrateSession,
				},
				probe,
				signedIn,
				signal,
			),
		[hydrateSession, pushMessage],
	)

	const runProbe = useCallback(
		(options?: {
			readonly signal?: AbortSignal
			readonly announce?: boolean
			/** The person just signed in to this service. */
			readonly signedIn?: SubscriptionProviderId
			/** The person just removed Namzu's own sign-in for these. */
			readonly signedOut?: readonly ('anthropic' | 'codex')[]
		}) =>
			runProbeIn(
				{
					ctxRef,
					initialConversationIdRef,
					palDefinitionRef,
					palDefaultPreferencesRef,
					setPhase,
					setStartupExplained,
					setStartStage,
					setDetected,
					setKeyEntryFor,
					setPickerInitialView,
					setPickerDetected,
					setPickerSelectionKind,
					savedPrefsRef,
					launchModelPendingRef,
					setPickerNotice,
					credentialGapRowRef,
					handoffParkRef,
					endLimitWait,
					appLifetime,
					previousSessionRef,
					pushMessage,
					ensureSessions,
					hydrateSession,
					continueAfterSignIn,
				},
				options,
			),
		[
			appLifetime.signal,
			continueAfterSignIn,
			ensureSessions,
			hydrateSession,
			pushMessage,
			endLimitWait,
			appLifetime,
		],
	)

	// `startOrFinishLogin` is declared above `runProbe` and calls it, so it
	// reads the current one through a ref rather than closing over a stale
	// binding or forcing the two into a declaration order that reads backwards.
	runProbeRef.current = runProbe

	const {
		trustListNotice,
		entryReview,
		entryShownAtRef,
		entriesAskedRef,
		entriesAnsweredRef,
		configNotice,
		setConfigNotice,
		notificationTest,
		applySettingLive,
		copyFromReply,
		sendCopyRequest,
		removeAddedFolder,
		answerEntry,
		acceptTrust,
	} = useTrust({
		initialCtx,
		trustedCwdRef,
		ctx,
		setCtx,
		ctxRef,
		activateTrustedProject,
		stdout,
		writeStdout,
		clipboard,
		phase,
		setPhase,
		setStartupExplained,
		session,
		shellRecordDir,
		copyPickerRef,
		setCopyPicker,
		choicePickerRef,
		setEditorMode,
		handoffParkRef,
		setHandoffPark,
		trustShownAtRef,
		trustGrants,
		scopeRef,
		pushMessage,
		pushCommandResult,
		pushSystem,
		setComposerTriggersOverride,
		setRecapOverride,
		setSpinnerTipsOverride,
		setTurnDurationOverride,
		conversationFoldersRef,
		terminalFoldersRef,
		restoredFoldersRef,
		removedFoldersRef,
		settingsProfile,
		runProbe,
	})

	const {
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
	} = useStatusArea({
		initialCtx,
		decisionSetup,
		trustedCwdRef,
		ctx,
		setCtx,
		ctxRef,
		stdout,
		terminal,
		hyperlinks,
		lastAssistantMessage,
		messages,
		rawOutput,
		readingScreen,
		scrollOpen,
		setScrollOpen,
		palDefinitionRef,
		state,
		stateRef,
		phase,
		session,
		permission,
		permissionMode,
		permissionModeRef,
		permissionModeSourceRef,
		reasoningEffort,
		reasoningEffortRef,
		speedView,
		userCommands,
		compactionTally,
		backgroundJobs,
		isThisConversation,
		shellFromRef,
		shellRunning,
		shellLive,
		usage,
		reviewing,
		activeTools,
		tasks,
		agentCallsOn,
		checklistExpanded,
		checklistPinned,
		checklistOpenRef,
		settledRef,
		settleAllRef,
		queued,
		queuePause,
		pendingSteers,
		copyPicker,
		choicePicker,
		textPrompt,
		statusLineSetupRef,
		connectedDecision,
		composerBoxRef,
		composerBoxRows,
		setComposerBoxRows,
		vimIndicator,
		messagesNowRef,
		cardsHeld,
		subagents,
		agentSurface,
		shellCountRef,
		teamSnap,
		jobSurface,
		abortRef,
		scopeRef,
		conversationNames,
		scheduleRef,
		saveSkillPrompt,
		planPrompt,
		scheduleReviewPrompt,
		questionDialog,
		readSavedSpend,
		pushMessage,
		effortUnknown,
		pushSystem,
		toolServerView,
		flowRef,
		flowFreeze,
	})

	const abandonActiveTurn = useCallback(
		(reason: string) =>
			abandonActiveTurnIn(
				{
					state,
					session,
					setHandoffPark,
					pausedTurnMayBeWaitingRef,
					abortRef,
					sessionsRef,
					scopeRef,
					conversationMaterializedRef,
					pushMessage,
					pushSystem,
				},
				reason,
			),
		[pushMessage, session, state, pushSystem, setHandoffPark],
	)

	/**
	 * `/resume` in a conversation whose turn is parked: continue that turn —
	 * the same turn id, from its checkpoint — rendering it like any turn.
	 * Returns false when there is no parked turn to continue.
	 */
	// `applyEvent` is declared further down; the resume path reads it at call time.
	const applyEventRef = useRef<((event: AgentEvent, st: StreamState) => void) | null>(null)
	const runTurnRef = useRef<((prompt: ResumePrompt) => Promise<void>) | null>(null)
	/** The plan approval box of a continued turn; it is defined further down, beside a new turn's. */
	const askPlanApprovalRef = useRef<
		| ((
				turnId: TurnId,
				request: PlanApprovalRequest,
				signal?: AbortSignal,
		  ) => Promise<PlanApprovalAnswer>)
		| null
	>(null)
	/** Its permission and question screens, defined further down the same way. */
	const turnAsksRef = useRef<{
		readonly permission: (stillHere: () => boolean, signal: AbortSignal) => PermissionFn
		readonly question: QuestionFn
	} | null>(null)
	const showConversationAsItIs = useCallback(
		(sessions: CliSessions, sessionId: SessionId, stillHere: () => boolean) =>
			showConversationAsItIsIn(
				{
					ctxRef,
					lastCompletedOutputRef,
					setMessages,
					modelHistoryRef,
					monitorEventRowsRef,
					settleAllRef,
					nextId,
					abortRef,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					pushSystem,
					showTurnDurationRef,
					offerUnfinishedReply,
				},
				sessions,
				sessionId,
				stillHere,
			),
		[
			nextId,
			offerUnfinishedReply,
			printLiveRowsBeforeClear,
			pushMessage,
			pushSystem,
			resetTranscript,
		],
	)
	const resumeActiveTurn = useCallback(
		(resume?: {
			/** Continuing a turn a tool paused for a person: what the tool asked for. */
			readonly handoffReason?: string | undefined
			/** What the person typed while the turn waited: the model reads it as theirs and answers it first. */
			readonly operatorNote?: string | undefined
			/** A try the schedule made by itself: it adds no line of its own to the transcript. */
			readonly automatic?: boolean
			/** Say why in the transcript when there is nothing to continue, instead of returning false quietly. */
			readonly explain?: boolean
			/** The pause being continued, when the caller has already taken it off the screen. */
			readonly park?: HandoffPark
		}) =>
			resumeActiveTurnIn(
				{
					ctxRef,
					modelHistoryRef,
					state,
					setState,
					session,
					detected,
					permissionModeRef,
					recoveringRef,
					roundQueueRef,
					setQueueSettleVersion,
					setQueuePause,
					advanceQueueContinuation,
					replaceQueued,
					handoffParkRef,
					setHandoffPark,
					pausedTurnMayBeWaitingRef,
					abortRef,
					permissionAsksRef,
					sessionsRef,
					scopeRef,
					scheduleRef,
					conversationMaterializedRef,
					conversationGenRef,
					unsettledTurnGenerationsRef,
					resumeSettlingRef,
					toolChangesRef,
					toolChangeWaitersRef,
					resumeWaitingRef,
					discardThinking,
					pushMessage,
					pushSystem,
					replyCutOffRef,
					movedAsideRef,
					clearReplyLive,
					takeToolServerSwitches,
					runTurnRef,
					showConversationAsItIs,
					resumeActiveTurnRef,
				},
				resume,
			),
		[
			advanceQueueContinuation,
			clearReplyLive,
			detected,
			discardThinking,
			pushMessage,
			session,
			setHandoffPark,
			state,
			pushSystem,
			takeToolServerSwitches,
			replaceQueued,
			showConversationAsItIs,
			setQueuePause,
			movedAsideRef,
			replyCutOffRef,
		],
	)

	// `namzu resume <id>` of a scheduled run parked on a decision: what the
	// notification and `/schedule` tell the operator to run. Continue it once
	// the screen is ready, exactly as `/resume` would, so the parked call is on
	// the permission screen; the job and session checks in `prepareResume`
	// still refuse a session that does not run as the job does. Any other
	// parked or interrupted turn is left for the operator's own `/resume`.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the request count only wakes it.
	useEffect(() => {
		const requested = pendingScheduledResumeRef.current
		if (!requested || phase !== 'ready' || state !== 'idle' || !session?.hasProvider) return
		const sessions = sessionsRef.current
		if (!sessions || scopeRef.current?.sessionId !== requested || abortRef.current) return
		pendingScheduledResumeRef.current = null
		void (async () => {
			const active = await activeConversationTurn(sessions, asSessionId(requested)).catch(
				() => undefined,
			)
			if (!active?.paused || !(await scheduleRef.current?.isParked())) return
			if (scopeRef.current?.sessionId !== requested) return
			// Plan mode refuses the batch without asking, so nothing is answered until the person
			// types /resume: opening the conversation to read it must not decline what waits.
			if (permissionModeRef.current === 'plan') return
			await resumeActiveTurn()
		})()
	}, [phase, resumeActiveTurn, scheduledResumeRequest, session, state])

	// The task screen shows what runs elsewhere are doing: the files are read again while it is up.
	const scheduleScreenOpen = choicePicker?.kind === 'schedule-screen'
	useEffect(() => {
		if (!scheduleScreenOpen) return
		let live = true
		const home = () => sessionsRef.current?.root ?? resolveNamzuHome()
		const askScheduler = () =>
			void import('./schedule/host-commands.js')
				.then(({ schedulerLine }) => schedulerLine(home()))
				.then(
					(scheduler) => {
						const open = scheduleScreenRef.current
						if (live && open) setScheduleScreen({ ...open, scheduler })
					},
					() => undefined,
				)
		askScheduler()
		let ticks = 0
		const timer = setInterval(() => {
			const open = scheduleScreenRef.current
			if (!open || scheduleReviewPromptRef.current || textPromptRef.current) return
			try {
				setScheduleScreen(refreshScheduleScreen(open, home()))
			} catch {
				// The last read stays on screen; an action says what is wrong.
			}
			if (++ticks % 5 === 0) askScheduler()
		}, SCHEDULE_SCREEN_REFRESH_MS)
		return () => {
			live = false
			clearInterval(timer)
		}
	}, [scheduleScreenOpen, setScheduleScreen])

	/** A message that failed goes out again ahead of what was typed since: those were meant to follow it. */
	const sendAgainFirst = useCallback(
		(again: QueuedPrompt) => {
			const held = roundQueueRef.current.items()
			advanceQueueContinuation()
			replaceQueued([again, ...held])
		},
		[advanceQueueContinuation, replaceQueued],
	)

	// The message a spent allowance stopped goes out again on the same account, ahead of anything
	// typed since: those were meant to follow it.
	const continueSpentAllowance = useCallback(
		(parked: HandoffPark) => {
			setHandoffPark(null)
			const again = parked.spentAllowance?.waiting
			if (!again || parked.spentAllowance?.generation !== conversationGenRef.current) return
			sendAgainFirst(again)
		},
		[setHandoffPark, sendAgainFirst],
	)
	// A pause that mends itself: try again when its time comes, wait while the
	// screen is busy, and stop the moment the person moves on or acts.
	const autoResumeAt = handoffPark?.autoResume?.at
	const autoResumeTurn = handoffPark?.turnId
	useEffect(() => {
		if (autoResumeAt === undefined || autoResumeTurn === undefined) return
		return startAutoResume({
			delayMs: autoResumeAt - Date.now(),
			ready: () =>
				handoffParkRef.current?.turnId === autoResumeTurn &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current &&
				// A limit's try waits for an open picker or a switch: queued behind one, Esc could not stop it.
				((!handoffParkRef.current.spentAllowance &&
					handoffParkRef.current.autoResume?.account === undefined) ||
					(!choicePickerRef.current &&
						!pendingAccountSwitchRef.current &&
						!accountSwitchBlockedRef.current())),
			resume: () => {
				const parked = handoffParkRef.current
				if (parked?.spentAllowance) {
					continueSpentAllowance(parked)
					return
				}
				void (async () => {
					try {
						await resumeActiveTurn({ automatic: true })
					} catch {
						// An attempt that failed to start is an attempt that did not take.
					}
					// A try that took replaced or cleared the park, and so did the person
					// moving on. A park left exactly as it was has no timer behind it any
					// more, so the next step of the schedule is armed here.
					if (!parked || handoffParkRef.current !== parked) return
					const attempt = autoResumeAttemptRef.current + 1
					autoResumeAttemptRef.current = attempt
					setHandoffPark({
						...parked,
						autoResume: {
							attempt,
							at: Date.now() + autoResumeDelayMs(attempt - limitTriesRef.current),
							...(parked.autoResume?.account ? { account: parked.autoResume.account } : {}),
						},
					})
				})()
			},
		})
	}, [
		autoResumeAt,
		autoResumeTurn,
		phase,
		state,
		resumeActiveTurn,
		setHandoffPark,
		continueSpentAllowance,
	])
	// The countdown in the hint line is redrawn once a second while it counts.
	const countsDown = handoffPark?.autoResume?.named !== true
	useEffect(() => {
		if (autoResumeAt === undefined || !countsDown) return
		const timer = setInterval(() => setAutoResumeTick((n) => n + 1), 1_000)
		return () => clearInterval(timer)
	}, [autoResumeAt, countsDown])

	// A turn the browser paused for a sign-in goes on by itself once the open
	// window stops asking. The watch only looks at the page (no clicks, no
	// typing, no cookies), runs while a window is visible, stops when the
	// person acts (the park clears), and gives up after ten minutes.
	// Each pause is its own object, so a pause that comes back starts a fresh watch.
	const signInPark = handoffPark?.browserSignIn ? handoffPark : undefined
	const signInWatchTurn = signInPark?.turnId
	const signInWatchOn = ctx.browser?.signInWatch !== false
	// Read at call time, so a change in either does not restart the watch and its ten minutes.
	const resumeActiveTurnRef = useRef(resumeActiveTurn)
	resumeActiveTurnRef.current = resumeActiveTurn
	const pushMessageRef = useRef(pushMessage)
	pushMessageRef.current = pushMessage
	const windowGuessNotedRef = useRef<Set<string>>(new Set())
	// biome-ignore lint/correctness/useExhaustiveDependencies: `signInPark` is not read inside; a new pause object is what restarts the watch.
	useEffect(
		() =>
			watchSignInIn({
				state,
				phase,
				handoffParkRef,
				signInAutoResumesRef,
				signInWatchGaveUpRef,
				signInWatchStartRef,
				abortRef,
				browserControlRef,
				signInWatchTurn,
				signInWatchOn,
				resumeActiveTurnRef,
				pushMessageRef,
				composerHasDraftRef,
			}),
		[signInPark, signInWatchTurn, signInWatchOn, phase, state],
	)

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const openResumePicker = useCallback(
		(query?: string, pr?: PullRequestFilter) =>
			openResumePickerIn(
				{
					setMessages,
					palDefinitionRef,
					setPhase,
					setResumeList,
					setResumeOthers,
					setResumeQuery,
					setResumePr,
					setResumeScope,
					setResumeRenaming,
					setResumeNotice,
					setSelectedResume,
					sessionsRef,
					scopeRef,
					pushMessage,
					pushSystem,
					ensureSessions,
					resumeActiveTurn,
					openConversationRef,
				},
				query,
				pr,
			),
		[ensureSessions, pushMessage, resumeActiveTurn],
	)

	/** Set once `resumeConversation` exists; `/resume <id>` opens through it. */
	const openConversationRef = useRef<((conv: RecentConversation) => Promise<void>) | null>(null)
	const doResume = useCallback(
		async (query?: string, pr?: PullRequestFilter) => {
			// The list is read before the picker opens. A message queued behind a
			// `/resume` that waited for the reply must not start in that window,
			// in the conversation about to be left.
			resumeOpeningRef.current = true
			try {
				await openResumePicker(query, pr)
			} finally {
				resumeOpeningRef.current = false
				setQueueSettleVersion((version) => version + 1)
			}
		},
		[openResumePicker],
	)

	const spendRunningRef = useRef(false)
	/** `/cost days [n]`: spend across conversations, read from the session logs. */
	const showSpendInSession = useCallback(
		async (days: number) => {
			if (spendRunningRef.current) {
				pushMessage('system', 'The spend view is already being read.')
				return
			}
			spendRunningRef.current = true
			const progressId = pushMessage('system', 'Reading spend…')
			try {
				const [{ buildCostReport }, { renderSpend }, { systemClock }, { resolveNamzuHome }] =
					await Promise.all([
						import('../commands/cost.js'),
						import('../integrations/spend/render.js'),
						import('../integrations/spend/day.js'),
						import('../integrations/state/home.js'),
					])
				const report = await buildCostReport(days, {
					home: resolveNamzuHome(),
					clock: systemClock(),
				})
				setMessages((rows) => rows.filter((row) => row.id !== progressId))
				pushMessage('system', renderSpend(report, terminal.columns))
			} catch (err) {
				setMessages((rows) => rows.filter((row) => row.id !== progressId))
				pushSystem('error', explainFailure(err, 'Could not read the spend.'))
			} finally {
				spendRunningRef.current = false
			}
		},
		[pushMessage, pushSystem, terminal.columns],
	)

	const showUsageLimits = useCallback(
		(providerId: string | undefined, which?: 'all' | 'own') =>
			showUsageLimitsIn(
				{
					setMessages,
					commandCaptureRef,
					conversationGenRef,
					pushMessage,
					limitsProviderRef,
					terminalLimits,
				},
				providerId,
				which,
			),
		[pushMessage, terminalLimits, limitsProviderRef],
	)

	const controlToolServers = (verb: McpControlVerb, target: string | undefined) =>
		controlToolServersIn(
			{
				ctxRef,
				stateRef,
				session,
				setQueueSettleVersion,
				enqueueQueued,
				abortRef,
				appLifetime,
				previousSessionRef,
				toolChangesRef,
				toolChangeWaitersRef,
				pushMessage,
				pushSystem,
				toolServerSignInsRef,
				takeToolServerSwitches,
			},
			verb,
			target,
		)

	/** `/keybindings`: make the file if it is missing, open it, and read it again when the editor closes. */
	const openKeybindingsInSession = useCallback(async () => {
		const file = keybindingsPath()
		try {
			const { created } = ensureKeybindingsFile(file)
			pushMessage(
				'system',
				created ? `Made ${file} with a starting point. Opening it.` : `Opening ${file}.`,
			)
			await requestExternalEditor('', '/keybindings', file)
			keybindingsRef.current?.reload()
			pushMessage('system', `Your keyboard shortcuts are in ${file}. /help keys lists them.`)
		} catch (err) {
			pushSystem(
				'error',
				`${explainFailure(err, 'Could not open the keyboard shortcuts file.')} It is at ${file}.`,
			)
		}
	}, [pushMessage, pushSystem, requestExternalEditor])

	/** `/doctor`: run the health checks once and show the result in plain words. */
	const doctorRunningRef = useRef(false)
	const runDoctorInSession = useCallback(
		() => runDoctorInSessionIn({ ctxRef, setMessages, pushMessage, pushSystem, doctorRunningRef }),
		[pushMessage, pushSystem],
	)

	/** The picker's folder switch: this folder's conversations, or every folder's. */
	const toggleResumeScope = useCallback(async () => {
		if (resumeScope === 'all') {
			setResumeScope('folder')
			setSelectedResume(0)
			return
		}
		if (palDefinitionRef.current) {
			setResumeNotice('Other folders are not available inside a Pal.')
			return
		}
		const sessions = sessionsRef.current
		if (!sessions) return
		try {
			const others = resumeOthers ?? (await listOtherFolders(sessions, 50, resumeOrder))
			setResumeOthers(others)
			setResumeNotice(others.length === 0 ? 'No conversations in other folders yet.' : undefined)
			setResumeScope('all')
			setSelectedResume(0)
		} catch (err) {
			setResumeNotice(explainFailure(err, 'Could not list conversations in other folders.'))
		}
	}, [resumeScope, resumeOthers, resumeOrder, setSelectedResume])

	/** ←/→ in the picker: order the list by last use or by start, as the list then reads. */
	const toggleResumeOrder = useCallback(async () => {
		const sessions = sessionsRef.current
		if (!sessions || palDefinitionRef.current) return
		const next: ConversationOrder = resumeOrder === 'updated' ? 'created' : 'updated'
		const phase = phaseRef.current
		const ticket = ++orderTicketRef.current
		try {
			const here =
				phaseRef.current === 'unarchive'
					? await listArchived(sessions, 100, 0, next)
					: (await listRecent(sessions, 50, next)).filter(
							(c) => c.id !== scopeRef.current?.sessionId,
						)
			const others = resumeOthers ? await listOtherFolders(sessions, 50, next) : null
			if (ticket !== orderTicketRef.current || phase !== phaseRef.current) return
			setResumeOrder(next)
			setResumeList(here)
			setResumeOthers(others)
			setResumeNotice(undefined)
			setSelectedResume(0)
		} catch (err) {
			setResumeNotice(explainFailure(err, 'Could not list conversations.'))
		}
	}, [resumeOrder, resumeOthers, setSelectedResume])

	const showIfRunning = useCallback(
		(conversationId: string) =>
			showIfRunningIn(
				{
					initialCtx,
					ctxRef,
					setPhase,
					resumeSwitchingRef,
					scopeRef,
					exitNow,
					busyNow,
					resumeCommittedRef,
					pushMessage,
					launchMessageRef,
				},
				conversationId,
			),
		[busyNow, exitNow, initialCtx, pushMessage],
	)
	const moves = useConversationMoves({
		initial: initialCtx,
		showIfRunning,
		folders,
		onOpenSession,
		ctxRef,
		sessionsRef,
		scopeRef,
		materializedRef: conversationMaterializedRef,
		palRef: palDefinitionRef,
		committedRef: resumeCommittedRef,
		modeSourceRef: permissionModeSourceRef,
		modeRef: permissionModeRef,
		trustShownAtRef,
		busy: () =>
			abortRef.current !== null ||
			shellRunRef.current !== null ||
			hasUnsettledTurn() ||
			roundQueueRef.current.items().length > 0 ||
			compactingRef.current ||
			exportingRef.current ||
			conversationMutationRef.current !== null,
		// Every agent still running counts, those of conversations left behind too: leaving
		// stops them all.
		backgroundRunning: () => stoppedByExit().lines.length,
		lock: () => {
			if (conversationMutationRef.current) return false
			conversationMutationRef.current = 'move'
			setConversationMutation('move')
			return true
		},
		unlock: () => {
			conversationMutationRef.current = null
			setConversationMutation(null)
		},
		settled: () => persistenceTailRef.current,
		unsaved: () =>
			!conversationMaterializedRef.current &&
			modelHistoryRef.current.some((message) => message.role === 'assistant'),
		account: () => sessionAccountRef.current?.id ?? resumeAccountRef.current ?? undefined,
		opened: () => {
			hostOpenedRef.current = true
			setHostOpened(true)
		},
		replyRunning: () => state !== 'idle' || abortRef.current !== null,
		say: (text) => pushMessage('system', text),
		sayError: (text) => pushSystem('error', text),
		close: closeRunning,
		clearScreen: () => {
			if (stdout.isTTY && !fullscreenOn) writeStdout('\x1b[2J\x1b[3J\x1b[H')
		},
		setPhase,
		setNotice: setResumeNotice,
		open: async (conversation) => openConversationRef.current?.(conversation),
		order: () => resumeOrder,
		setList: setResumeList,
		setOthers: setResumeOthers,
		selectPrevious: () => setSelectedResume((index) => Math.max(0, index - 1)),
		changed: resumeSearch.changed,
		preview: (messages, options) =>
			setResumePreview(
				projectConversation(messages, nextId, [], {
					...options,
					showTurnDuration: showTurnDurationRef.current,
				}),
			),
	})

	useEffect(() => {
		if (phase === 'resume' || phase === 'unarchive') return moves.listShown()
		moves.leaveList()
		setResumePreview(null)
		setResumeOrder('updated')
	}, [phase, moves.leaveList, moves.listShown])

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const doUnarchive = useCallback(async () => {
		if (palDefinitionRef.current) {
			pushMessage(
				'system',
				'Restoring archived Pal conversations is not available in this terminal yet.',
			)
			return
		}
		if (
			state !== 'idle' ||
			abortRef.current !== null ||
			hasUnsettledTurn() ||
			roundQueueRef.current.items().length > 0 ||
			compactingRef.current ||
			exportingRef.current
		) {
			pushMessage(
				'system',
				'Wait for the current reply and queued messages to finish before restoring a conversation.',
			)
			return
		}
		const sessions = sessionsRef.current ?? (await ensureSessions().then(() => sessionsRef.current))
		if (!sessions) {
			pushMessage('system', 'Conversation history is unavailable in this folder.')
			return
		}
		try {
			const archived = await listArchived(sessions, 100)
			if (archived.length === 0) {
				pushMessage('system', 'No archived conversations in this project.')
				return
			}
			setResumeList(archived)
			setResumeOthers(null)
			setResumeQuery('')
			setResumeScope('folder')
			setResumeRenaming(null)
			setResumeNotice(undefined)
			setSelectedResume(0)
			setPhase('unarchive')
		} catch (err) {
			pushSystem('error', explainFailure(err, 'Could not list archived conversations.'))
		}
	}, [ensureSessions, hasUnsettledTurn, pushMessage, state])

	// The options `permissionAnswers` needs for the prompt on screen, so the
	// keys and the box number the same answers.
	// The answer says auto mode then decides: offered only where a second model is there to.
	const autoAnswerAvailable = (): boolean =>
		session?.autoMode?.available === true && permissionAvailability().auto
	const permissionAnswerOptions = (pending: PendingPermission) => ({
		batchOnly: pending.batchOnly === true,
		screenConsent: pending.screenConsent === true,
		withheld: pending.withheld.length > 0,
		endsTurn: endsTurnOnNo(pending),
		cwd: ctx.cwd,
		mode: permissionModeRef.current,
		autoAvailable: autoAnswerAvailable(),
		...(permissionRuleRef.current ? { editedRule: permissionRuleRef.current.value } : {}),
		...(session?.allowForSession && session.commandArguments
			? {
					commandArguments: session.commandArguments,
					rememberWhere: displayPath(ctx.cwd, 28),
				}
			: {}),
	})

	const stopMovedAsideCommands = useCallback(() => {
		const moved = [...movedAsideRef.current]
		movedAsideRef.current.clear()
		const running = new Set(
			(session?.jobs?.() ?? []).filter((job) => job.status === 'running').map((job) => job.id),
		)
		for (const id of moved) {
			if (!running.has(id)) continue
			// Its own row says it was stopped, when it has been.
			void session?.stopJob?.(id).catch((err) => {
				pushSystem(
					'error',
					explainFailure(err, 'Couldn’t stop the command running in the background. See /tasks.'),
				)
			})
		}
	}, [session, pushSystem, movedAsideRef])

	const resolvePermission = useCallback(
		(requested: PermissionDecision) =>
			resolvePermissionIn(
				{
					setState,
					permissionShownRef,
					refusalEndedTurnRef,
					permissionAsksRef,
					stopMovedAsideCommands,
				},
				requested,
			),
		[stopMovedAsideCommands],
	)

	const interruptTurn = useCallback(
		(recoverInput?: boolean, keepCommands?: boolean) =>
			interruptTurnIn(
				{
					setState,
					roundQueueRef,
					setPendingSteers,
					setQueuePause,
					replaceQueued,
					discardQueued,
					composerShellRef,
					abortRef,
					admissionRef,
					activeTurnTokenRef,
					cancelPendingModelSwitch,
					activeTurnInboxRef,
					permissionAsksRef,
					scopeRef,
					boxContentRef,
					goalActivation,
					wakeGoalDriver,
					replyCutOffRef,
					clearReplyLive,
					returnToBox,
					stopMovedAsideCommands,
				},
				recoverInput,
				keepCommands,
			),
		[
			cancelPendingModelSwitch,
			clearReplyLive,
			discardQueued,
			goalActivation,
			replaceQueued,
			returnToBox,
			setQueuePause,
			stopMovedAsideCommands,
			wakeGoalDriver,
			replyCutOffRef,
		],
	)
	/**
	 * Whether stopping the running turn can give its message back to the box: the
	 * model has shown nothing yet (no text, no call), the box is empty, nothing is
	 * queued, and the message's row is still in the redrawable part of the screen
	 * (a row already in the terminal's scrollback cannot be taken out of it).
	 */
	const planTakeBack = useCallback(() => {
		const held = takeBackRef.current
		if (!held || held.answered || held.token !== activeTurnTokenRef.current) return undefined
		if (composerHasDraftRef.current || roundQueueRef.current.items().length > 0) return undefined
		if (pendingSteers.length > 0 || activeToolsRef.current.length > 0) return undefined
		const rows = messagesNowRef.current
		const first = rows.findIndex((row) => row.id === held.rowIds[0])
		if (first < 0) return undefined
		const printable = rows.filter((row) => !row.pending)
		const at = printable.findIndex((row) => row.id === held.rowIds[0])
		if (at < settledRef.current) return undefined
		if (rows.slice(first + 1).some((row) => row.role === 'assistant' || row.role === 'tool'))
			return undefined
		return held
	}, [pendingSteers])
	/** Take the message out of the transcript and put it back in the box, as it was typed. */
	const applyTakeBack = useCallback((held: NonNullable<typeof takeBackRef.current>) => {
		takeBackRef.current = null
		takenBackTurnRef.current = held.token
		const ids = new Set(held.rowIds)
		setMessages((prev) => prev.filter((row) => !ids.has(row.id)))
		composerDraftTokenRef.current += 1
		setComposerDraft({
			token: composerDraftTokenRef.current,
			text: held.prompt.recallText ?? held.prompt.text,
			...(held.prompt.attachments && held.prompt.attachments.length > 0
				? { attachments: [...held.prompt.attachments] }
				: {}),
			...(held.prompt.triggers && held.prompt.triggers.length > 0
				? { triggers: held.prompt.triggers }
				: {}),
			...(held.prompt.pasted ? { pasted: held.prompt.pasted } : {}),
			...(held.prompt.words ? { words: true } : {}),
		})
	}, [])
	const interruptWithRow = useCallback(
		(
			recoverInput: boolean,
			options?: {
				readonly steered?: boolean
				readonly always?: boolean
				readonly recalled?: boolean
			},
		) =>
			interruptWithRowIn(
				{
					session,
					setJobSnapshot,
					activeToolsRef,
					pushMessage,
					pushRow,
					interruptTurn,
					planTakeBack,
					applyTakeBack,
				},
				recoverInput,
				options,
			),
		[applyTakeBack, interruptTurn, planTakeBack, pushMessage, pushRow, session],
	)
	/**
	 * ctrl+x ctrl+s: send what is waiting now. Same effect as Esc with a
	 * pending steer (the reply stops, the steer starts the next one); a queue
	 * that was only held by that interruption is released so it runs too.
	 */
	const sendPendingNow = useCallback(() => {
		if (!abortRef.current) return
		interruptWithRow(true, { steered: true, always: true })
		if (roundQueueRef.current.pause()?.source === 'operator-interrupt') setQueuePause(null)
	}, [interruptWithRow, setQueuePause])

	/** Ctrl+B: move the running shell command to the background. False when none can be moved. */
	const backgroundRunningCommand = useCallback((): boolean => {
		const foreground = session?.foreground
		if (!foreground || foreground.commands().length === 0) return false
		return foreground.background('user') > 0
	}, [session])

	// A termination signal leaves like `/exit`, after stopping the turn: the
	// session still owns tool servers, jobs and the `session_end` hook, and
	// Ink's unmount is what gives the terminal back.
	useEffect(() => {
		if (!terminationExit) return
		terminationExit.current = () => {
			// Before the turn is stopped: stopping it empties the queue, and what
			// waits must stay in the conversation's folder.
			leaveWaitingMessages(true)
			interruptTurn()
			return exitNow()
		}
		return () => {
			terminationExit.current = null
		}
	}, [terminationExit, interruptTurn, exitNow, leaveWaitingMessages])

	const switchConversation = useCallback(
		(conv: RecentConversation) =>
			switchConversationIn(
				{
					ctxRef,
					fullscreenOn,
					lastAssistantMessage,
					lastCompletedOutputRef,
					setMessages,
					modelHistoryRef,
					palDefinitionRef,
					palRouteSessionRef,
					setHistory,
					setPhase,
					session,
					setHistoryHeld,
					detected,
					setPickerInitialView,
					setPickerDetected,
					setPickerSelectionKind,
					savedPrefsRef,
					setPickerNotice,
					setReasoningEffort,
					monitorEventRowsRef,
					leavingConversationRef,
					restoreShellRecords,
					announceUnfinishedRuns,
					setUsage,
					settleAllRef,
					roundQueueRef,
					discardQueued,
					launchAwaitsChoiceRef,
					conversationPickRef,
					effortDefaultHeldRef,
					sessionAccountRef,
					resumeAccountRef,
					setHandoffPark,
					limitHitsRef,
					autoResumeAttemptRef,
					limitTriesRef,
					pausedTurnMayBeWaitingRef,
					selfMendingPauseRowRef,
					nextId,
					hydrateSavedChildren,
					abortRef,
					activeTurnTokenRef,
					cancelPendingModelSwitch,
					appLifetime,
					resetConversationActivity,
					sessionsRef,
					scopeRef,
					sourceDeliveryPollRef,
					conversationMaterializedRef,
					leaveWaitingMessages,
					restoreWaitingMessages,
					idleCompactionRef,
					goalActivation,
					pendingGoalResumeRef,
					wakeGoalDriver,
					conversationGenRef,
					hasUnsettledTurn,
					resumeCommittedRef,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					pushSystem,
					showTurnDurationRef,
					restoreSavedPermissionsRef,
					addConversationFoldersRef,
					sayRestoredPermissionsRef,
					offerUnfinishedReply,
					hydrateSession,
					interruptTurn,
				},
				conv,
			),
		[
			setHandoffPark,
			discardQueued,
			leaveWaitingMessages,
			restoreWaitingMessages,
			restoreShellRecords,
			goalActivation,
			interruptTurn,
			nextId,
			pushMessage,
			cancelPendingModelSwitch,
			hydrateSavedChildren,
			announceUnfinishedRuns,
			hasUnsettledTurn,
			hydrateSession,
			setReasoningEffort,
			detected,
			offerUnfinishedReply,
			appLifetime.signal,
			resetConversationActivity,
			session,
			resetTranscript,
			fullscreenOn,
			printLiveRowsBeforeClear,
			wakeGoalDriver,
			pushSystem,
			appLifetime,
			addConversationFoldersRef,
			restoreSavedPermissionsRef,
			sayRestoredPermissionsRef,
		],
	)
	/** What the session runs on now, for starting it again. */
	const choiceNow = () =>
		choiceOf({
			mode: permissionModeRef.current,
			auto: autoActiveRef.current,
			provider: currentProvider,
			model: session?.hasProvider ? session.modelSummary : null,
			account: session?.account?.id,
			effort: reasoningEffort ?? launchEffortPendingRef.current,
			fast: fastModeRef.current !== undefined || launchFastPendingRef.current === 'flag',
			ultrafast:
				fastModeRef.current === 'ultrafast' ||
				(launchFastPendingRef.current === 'flag' && ctx.launchSettings?.ultrafast === true),
			defaultEffort: effortDefaultHeldRef.current,
			standardSpeed:
				(ctx.launchSettings?.standardSpeed === true || ctx.launchSettings?.savedFast === true) &&
				launchFastPendingRef.current === undefined,
		})
	const runBackground = () => {
		const answer = answerBackground({
			setting: ctx.tui?.backgroundSessions,
			held: keptProgram() !== undefined,
			canHandOver: ctx.handOff !== undefined,
			busy: busyNow(),
			waiting: cardsHeld,
			conversationId: conversationMaterializedRef.current ? scopeRef.current?.sessionId : undefined,
		})
		if (answer.kind === 'say') pushMessage('system', answer.text)
		else if (answer.kind === 'detach') void keptProgram()?.detach()
		else if (ctx.handOff) {
			// The box still holds the command that asked for this; it is not a draft.
			boxContentRef.current = { ...boxContentRef.current, text: '', full: undefined }
			ctx.handOff.next = {
				kind: 'background',
				conversationId: answer.conversationId,
				choice: choiceNow(),
				...(savedThemeSetting() === 'auto' ? { background: detectedBackground() } : {}),
			}
			exitNow()
		}
	}
	/** While a switch is under way nothing held for the chosen conversation is sent. */
	const resumeConversation = useCallback(
		async (conv: RecentConversation) => {
			if (await showIfRunning(conv.id)) return
			resumeSwitchingRef.current = true
			try {
				await switchConversation(conv)
			} finally {
				resumeSwitchingRef.current = false
				setQueueSettleVersion((version) => version + 1)
			}
		},
		[switchConversation, showIfRunning],
	)
	openConversationRef.current = resumeConversation

	const restoreArchivedConversation = useCallback(
		async (conv: RecentConversation) => {
			const sessions = sessionsRef.current
			if (!sessions) {
				setPhase('ready')
				return
			}
			if (
				state !== 'idle' ||
				abortRef.current !== null ||
				hasUnsettledTurn() ||
				roundQueueRef.current.items().length > 0 ||
				compactingRef.current ||
				exportingRef.current
			) {
				setPhase('ready')
				pushMessage(
					'system',
					'Wait for the current reply and queued messages to finish before restoring a conversation.',
				)
				return
			}
			resumeCommittedRef.current = true
			try {
				await unarchiveConversation(sessions, conv.id)
			} catch (err) {
				resumeCommittedRef.current = false
				setPhase('ready')
				pushMessage(
					'system',
					err instanceof ConversationIndexRefreshError
						? err.message
						: explainFailure(err, 'Could not restore that conversation.'),
				)
				return
			}
			pushMessage('system', `Restored: ${displayConversationTitle(conv.title)}`)
			try {
				await resumeConversation(conv)
			} finally {
				resumeCommittedRef.current = false
			}
		},
		[hasUnsettledTurn, pushMessage, resumeConversation, state],
	)

	const startFreshConversation = useCallback(
		(
			clearScreen: boolean,
			handover?: {
				request: PlanApprovalRequest
				mode: PermissionMode
				turnId: TurnId
				signal?: AbortSignal | undefined
			},
		) =>
			startFreshConversationIn(
				{
					ctxRef,
					overviewRef,
					lastAssistantMessage,
					lastCompletedOutputRef,
					setMessages,
					modelHistoryRef,
					palDefinitionRef,
					palRouteSessionRef,
					setPhase,
					session,
					detected,
					savedPrefsRef,
					permissionModeRef,
					setReasoningEffort,
					setUsage,
					settleAllRef,
					roundQueueRef,
					replaceQueued,
					discardQueued,
					queuedBehindCommandRef,
					conversationPickRef,
					effortDefaultHeldRef,
					setHandoffPark,
					limitHitsRef,
					autoResumeAttemptRef,
					limitTriesRef,
					pausedTurnMayBeWaitingRef,
					selfMendingPauseRowRef,
					messagesNowRef,
					hydrateSavedChildren,
					abortRef,
					activeTurnTokenRef,
					cancelPendingModelSwitch,
					resetConversationActivity,
					sessionsRef,
					scopeRef,
					sourceDeliveryPollRef,
					conversationMaterializedRef,
					leaveWaitingMessages,
					idleCompactionRef,
					goalActivation,
					wakeGoalDriver,
					conversationGenRef,
					hasUnsettledTurn,
					conversationMutationRef,
					setConversationMutation,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					pushSystem,
					conversationFoldersRef,
					leaveRestoredPermissionsRef,
					commitPermissionMode,
					hydrateSession,
					interruptTurn,
				},
				clearScreen,
				handover,
			),
		[
			commitPermissionMode,
			replaceQueued,
			setHandoffPark,
			discardQueued,
			leaveWaitingMessages,
			goalActivation,
			interruptTurn,
			pushMessage,
			cancelPendingModelSwitch,
			hydrateSavedChildren,
			hasUnsettledTurn,
			hydrateSession,
			detected,
			resetConversationActivity,
			session,
			resetTranscript,
			printLiveRowsBeforeClear,
			wakeGoalDriver,
			pushSystem,
			setReasoningEffort,
			conversationFoldersRef,
			leaveRestoredPermissionsRef,
		],
	)

	/** Link the conversation to the pull requests its shell calls changed, once no turn holds the log. */
	const flushPullRequestLinks = useCallback(async () => {
		const sessions = sessionsRef.current
		if (!sessions) return
		for (const pending of [...pendingPullRequestLinksRef.current]) {
			try {
				await linkConversationToPullRequest(sessions, pending.sessionId, pending.link)
				pendingPullRequestLinksRef.current = pendingPullRequestLinksRef.current.filter(
					(item) => item !== pending,
				)
			} catch {
				// The log is held by a turn; the turn's end calls this again.
			}
		}
	}, [])

	/** Save a title the model wrote, once no turn holds the log. A busy log is tried again at the next turn's end. */
	const flushGeneratedTitle = useCallback(async () => {
		const pending = pendingGeneratedTitleRef.current
		const sessions = sessionsRef.current
		if (!pending || !sessions) return
		try {
			await recordGeneratedTitle(sessions, pending.sessionId, pending.title)
			if (pendingGeneratedTitleRef.current === pending) pendingGeneratedTitleRef.current = undefined
		} catch {
			// The log is held by a turn; the turn's end calls this again.
		}
	}, [])

	const startGeneratedTitle = useCallback(
		(sideModel: SideModel | undefined, sessionId: SessionId, turnId: TurnId, message: string) =>
			startGeneratedTitleIn(
				{
					roundQueueRef,
					activeTurnTokenRef,
					sessionsRef,
					scopeRef,
					setConversationNames,
					generatedTitleAttemptsRef,
					pendingGeneratedTitleRef,
					flushGeneratedTitle,
				},
				sideModel,
				sessionId,
				turnId,
				message,
			),
		[flushGeneratedTitle],
	)

	// The names of whichever conversation is open, read when it changes: a resume,
	// a new conversation and a clear all move `scopeRef`, and this follows it.
	useEffect(() => {
		const sessionId = scopeRef.current?.sessionId
		if (sessionId === namesSessionRef.current) return
		namesSessionRef.current = sessionId
		// A different conversation: nothing about the old one's countdown applies.
		awayRecapRef.current?.reset()
		manualRecapRef.current?.abort()
		closeSideChat()
		setConversationNames({})
		const sessions = sessionsRef.current
		if (!sessionId || !sessions || !conversationMaterializedRef.current) return
		// Read inside an async function so a store that cannot answer is a rejection
		// here, never an error thrown into the render.
		void (async () => titlesOf(sessions, sessionId))().then(
			(titles) => {
				if (namesSessionRef.current === sessionId) setConversationNames(titles)
			},
			() => undefined,
		)
	})

	// The terminal's own title: the conversation's name, with a glyph that says
	// whether a turn is running. Reset on exit so the shell's title comes back.
	// The glyph moves only while a turn is working with the terminal in view; a
	// permission wait and a terminal multiplexer show the idle glyph.
	// A question that waits for the person replaces the glyph with words saying so,
	// whose mark blinks also out of view (that is when it is read), never with
	// reduced motion or under a multiplexer.
	const terminalFocused = useTerminalFocused()
	const titleWorking = (state === 'thinking' || state === 'tool') && !cardsHeld
	const titleWaiting = state === 'awaiting-permission' || cardsHeld
	const motionReduced = useReducedMotion()
	const titleFrame = useTitleFrame(
		!motionReduced &&
			titleAnimates({
				working: titleWorking,
				focused: terminalFocused,
				env: process.env,
			}),
	)
	// Only the terminal this process is attached to has a title of ours to set; an
	// embedding that renders to another stream (a test harness, a pane) is left alone.
	// The launcher's app draws through a stream of its own, so it says so itself.
	const titledStream =
		(ownsTerminal || stdout === process.stdout) &&
		terminalTitleEnabled(process.env, process.stdout.isTTY)
	// The cards that arrive by themselves and stop until they are answered. A picker or
	// panel the person opened is not one of them.
	const titleNeedsAnswer =
		permission !== null ||
		questionDialog !== null ||
		planPrompt !== null ||
		scheduleReviewPrompt !== null ||
		saveSkillPrompt !== null ||
		cardsHeld ||
		choicePicker?.kind === 'resume-goal' ||
		(choicePicker?.kind === 'decision-setup' &&
			['offer', 'cu-offer', 'use-found'].includes(choicePicker.step))
	const titleBlinkOff = useTitleBlink(
		titledStream && titleNeedsAnswer && !motionReduced && !underMultiplexer(process.env),
	)
	const terminalTitle = terminalTitleText({
		...conversationNames,
		busy: titleWorking && !underMultiplexer(process.env),
		frame: titleFrame,
		waiting: titleNeedsAnswer,
		blinkOff: titleBlinkOff,
		computer: computerUsing,
		...(titleItems?.length
			? {
					chosen: titleItems.map((id) =>
						id === 'activity' ? { activity: true } : (footerItemText(id, titleFacts) ?? ''),
					),
				}
			: {}),
	})
	useEffect(() => {
		if (!titledStream) return
		if (lastTerminalTitleRef.current === terminalTitle) return
		lastTerminalTitleRef.current = terminalTitle
		writeTitleRef.current(terminalTitle)
	}, [terminalTitle, titledStream])
	// The terminal's own progress indicator (`tui.terminalProgressBar`, on by default except under tmux, screen and dumb terminals):
	// indeterminate while a turn runs, paused while it waits for an answer, cleared when it settles
	// and on exit.
	const progressBarOn = terminalProgressEnabled(
		ctx.tui?.terminalProgressBar,
		process.stdout.isTTY,
		process.env,
	)
	const configRowsNow = useMemo((): {
		readonly rows: readonly ConfigRow[]
		readonly problem?: string
	} => {
		if (choicePicker?.kind !== 'config-screen') return { rows: [] }
		try {
			const resolvedProfile = settingsProfile()
			return {
				rows: configRows(
					{
						cwd: ctx.cwd,
						theme:
							THEME_CHOICES.find((choice) => choice.value === savedThemeSetting())?.label ??
							'Dark mode',
						model:
							autoActive && ctx.routing && !palDefinitionRef.current
								? AUTO_MODEL_LABEL
								: (session?.modelSummary ?? 'No model'),
						effort:
							reasoningEffortRef.current ?? session?.reasoningEffortDefault ?? 'Model default',
						...(session?.reasoningEffortLevels === undefined
							? { effortUnavailable: effortUnknownProblem(session?.reasoningEffortUnknown) }
							: {}),
						permissionMode: permissionModeLabel(permissionMode),
						provider: session?.providerSummary ?? 'No provider',
						web: session?.webSearchSummary ?? 'Not resolved',
						pasteTerminal,
						statusLine: ctx.statusLine
							? 'Your command'
							: ctx.tui?.statusLineItems?.join(', ') || 'Default',
						title: ctx.tui?.terminalTitleItems?.join(', ') || 'Default',
						limits: turnLimitCommands(resolveTurnGuards(ctx.limits, turnLimitsOverrideRef.current))
							.slice(0, 3)
							.map((field) => `${field.label}: ${field.description}`)
							.join(' · '),
						live: {
							'tui.reducedMotion': motionReduced,
							'tui.spinnerTips': spinnerTipsOn,
							'tui.showTurnDuration': showTurnDuration,
							'tui.terminalProgressBar': progressBarOn,
							'tui.editorMode': editorMode,
							'tui.recap': recapOn,
							'composerTriggers.enabled': composerTriggersOn,
						},
					},
					resolvedProfile ? { resolvedProfile } : {},
				),
			}
		} catch (error) {
			return { rows: [], problem: explainFailure(error, 'The settings could not be read.') }
		}
	}, [
		choicePicker,
		ctx,
		session,
		autoActive,
		permissionMode,
		motionReduced,
		spinnerTipsOn,
		showTurnDuration,
		progressBarOn,
		editorMode,
		recapOn,
		composerTriggersOn,
		settingsProfile,
		pasteTerminal,
	])
	configRowsRef.current = configRowsNow.rows
	// What a row of the settings screen opened has been closed: the screen is drawn again.
	useEffect(() => {
		const back = configReturnRef.current
		if (!back) return
		if (choicePicker !== null || textPrompt !== null || phase !== 'ready' || permission !== null) {
			back.seen = true
			return
		}
		if (!back.seen) return
		configReturnRef.current = null
		configHostRef.current?.draw(back.screen)
	}, [choicePicker, textPrompt, phase, permission])
	// Written straight to the terminal, like the window title: Ink's own writer
	// prints its text as a line above the frame, which would push the frame down
	// a row on every change. The sequence moves no cursor, so it can go out
	// between frames, also when the frame is drawn on a proxy stream (full screen).
	useEffect(() => {
		if (!progressBarOn) return
		writeControlSequence(terminalProgressSequence(titleWorking, titleWaiting))
	}, [progressBarOn, titleWorking, titleWaiting])
	useEffect(() => {
		if (!progressBarOn) return
		const clear = () => writeControlSequence(terminalProgressSequence(false))
		process.once('exit', clear)
		return () => {
			process.removeListener('exit', clear)
			clear()
		}
	}, [progressBarOn])
	// The status the terminal is told (`program-status.ts`), read again at every draw; only a
	// change is written.
	useEffect(() => {
		void import('./program-status.js').then(({ programStatus }) =>
			programStatus.report({
				startup: phase === 'trust' || phase === 'review' ? phase : undefined,
				ask: titleNeedsAnswer
					? askOnScreen() === 'question' || (choicePicker && !permission)
						? 'question'
						: 'permission'
					: handoffPark?.browserSignIn
						? 'auth'
						: undefined,
				// A paused reply that tries again by itself is still under way.
				turn: state !== 'idle' || handoffPark?.autoResume !== undefined,
				background: totalRunning(runningBackgroundNow()) > 0,
				goal:
					goalStatus?.phase === 'active' &&
					goalActivation.isArmed(goalStatus.sessionId, goalStatus),
				away: externalEditorRequest !== null,
				end: turnEndRef.current,
			}),
		)
	})
	useEffect(() => {
		const reset = () => {
			if (lastTerminalTitleRef.current === undefined) return
			lastTerminalTitleRef.current = undefined
			writeTitleRef.current('')
		}
		process.once('exit', reset)
		return () => {
			process.removeListener('exit', reset)
			reset()
		}
	}, [])

	const doTitle = useCallback(
		(title: string, clear: boolean) =>
			doTitleIn(
				{
					textPromptTokenRef,
					setTextPrompt,
					sessionsRef,
					setConversationNames,
					pushMessage,
					pushSystem,
					materializeConversation,
					idleStateRef,
				},
				title,
				clear,
			),
		[materializeConversation, pushMessage, setTextPrompt, pushSystem],
	)

	const { recordDecisionAnswer } = useDecisionSetup({
		decisionSetup,
		ctx,
		state,
		phase,
		session,
		detectedRef,
		permission,
		replaceQueued,
		choicePicker,
		setSelectedChoice,
		setChoicePicker,
		textPrompt,
		textPromptTokenRef,
		decisionDraftRef,
		decisionOfferPendingRef,
		cuOfferPendingRef,
		cuOfferMadeRef,
		decisionRecordRef,
		decisionOfferRouteRef,
		decisionPrivacyGateRef,
		decisionSessionId,
		decisionStartCheckedRef,
		decisionChooseRef,
		decisionModelsRef,
		decisionLocalRef,
		decisionPullRef,
		decisionSubmitRef,
		connectedDecision,
		setConnectedDecision,
		setTextPrompt,
		cardsHeld,
		appLifetime,
		sessionsRef,
		scopeRef,
		pushMessage,
		pushSystem,
		commitPermissionMode,
		decisionPointsRef,
		startFreshConversation,
	})

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const submitTextPrompt = useCallback(
		(value: string) =>
			submitTextPromptIn(
				{
					scheduleValueRef,
					commandPickerSubmitRef,
					textPromptRef,
					presetHostRef,
					panelQuestionRef,
					decisionSubmitRef,
					setTextPrompt,
					sessionsRef,
					scopeRef,
					setConversationNames,
					pushMessage,
					pushSystem,
					runConversationExport,
					accountActionsRef,
				},
				value,
			),
		[pushMessage, runConversationExport, setTextPrompt],
	)
	const cancelTextPrompt = useCallback(
		(interrupted?: boolean) => {
			if (interrupted) configReturnRef.current = null
			const prompt = textPromptRef.current
			// TextPrompt and App both receive the same Ink input event. Keep the
			// synchronous owner until every listener has seen this Esc/Ctrl+C, or App
			// can read the same key as an interrupt/exit after the child clears the ref.
			queueMicrotask(() => {
				if (textPromptRef.current === prompt) setTextPrompt(null)
				if (prompt?.kind === 'panel-value' && !interrupted) panelQuestionRef.current?.cancel()
				if (prompt?.kind === 'account-step') accountWizardRef.current = null
				if (prompt?.kind === 'decision-step') decisionDraftRef.current = null
			})
		},
		[setTextPrompt],
	)

	const doFork = useCallback(
		(title?: string) =>
			doForkIn(
				{
					setMessages,
					modelHistoryRef,
					palDefinitionRef,
					session,
					roundQueueRef,
					endLimitWait,
					hydrateSavedChildren,
					abortRef,
					resetConversationActivity,
					sessionsRef,
					sourceDeliveryPollRef,
					goalActivation,
					wakeGoalDriver,
					persistenceTailRef,
					conversationGenRef,
					hasUnsettledTurn,
					conversationMutationRef,
					setConversationMutation,
					resetTranscript,
					pushMessage,
					pushSystem,
					moveAddedFolders,
					materializeConversation,
				},
				title,
			),
		[
			goalActivation,
			hasUnsettledTurn,
			materializeConversation,
			moveAddedFolders,
			pushMessage,
			hydrateSavedChildren,
			resetTranscript,
			resetConversationActivity,
			session,
			wakeGoalDriver,
			pushSystem,
			endLimitWait,
		],
	)

	const openPromptEditor = useCallback(
		() =>
			openPromptEditorIn({
				messages,
				modelHistoryRef,
				palDefinitionRef,
				state,
				setPhase,
				session,
				roundQueueRef,
				compactingRef,
				setEditList,
				rewindRef,
				rewindGenRef,
				setRewindView,
				editCommittedRef,
				abortRef,
				sessionsRef,
				scopeRef,
				hasUnsettledTurn,
				conversationMutationRef,
				pushMessage,
			}),
		[hasUnsettledTurn, messages, pushMessage, session, setRewindView, state],
	)

	/** `/restore`: list the file checkpoints, or put the tree back to before a turn. */
	const doRestore = useCallback(
		async (turn: number | undefined) => {
			const store = session?.checkpoints
			if (!store) {
				pushMessage(
					'system',
					'File changes are not being saved in this conversation, so there is nothing to restore.',
				)
				return
			}
			// A reopened conversation's history is on disk, not yet in memory.
			await store.open().catch(() => undefined)
			if (turn === undefined) {
				pushMessage(
					'system',
					renderCheckpoints(store.list(), ctxRef.current.cwd, store.skippedPaths()),
				)
				return
			}
			if (abortRef.current || state !== 'idle' || hasUnsettledTurn()) {
				pushMessage(
					'system',
					'A reply is still running. Wait for it, or stop it, before restoring files.',
				)
				return
			}
			try {
				const report = await store.restore(turn)
				const text = renderRestore(report, ctxRef.current.cwd)
				pushMessage('system', text)
				// The model's picture of those files is now wrong; it reads
				// this before its next turn.
				operatorShellRef.current.push(renderRestoreNote(report, ctxRef.current.cwd))
				folderChanged()
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Could not restore the files.'))
			}
		},
		[hasUnsettledTurn, pushMessage, session, state, pushSystem, folderChanged],
	)

	const forkBeforePrompt = useCallback(
		(target: EditablePrompt) =>
			forkBeforePromptIn(
				{
					ctxRef,
					lastAssistantMessage,
					lastCompletedOutputRef,
					setMessages,
					modelHistoryRef,
					setPhase,
					session,
					monitorEventRowsRef,
					setUsage,
					settleAllRef,
					roundQueueRef,
					editList,
					setEditList,
					setRewindView,
					editCommittedRef,
					setComposerDraft,
					setHandoffPark,
					endLimitWait,
					limitHitsRef,
					autoResumeAttemptRef,
					limitTriesRef,
					selfMendingPauseRowRef,
					composerDraftTokenRef,
					nextId,
					hydrateSavedChildren,
					activeTurnTokenRef,
					cancelPendingModelSwitch,
					resetConversationActivity,
					sessionsRef,
					scopeRef,
					sourceDeliveryPollRef,
					conversationMaterializedRef,
					goalActivation,
					wakeGoalDriver,
					persistenceTailRef,
					conversationGenRef,
					hasUnsettledTurn,
					conversationMutationRef,
					setConversationMutation,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					showTurnDurationRef,
					moveAddedFolders,
					ensureSessions,
				},
				target,
			),
		[
			moveAddedFolders,
			setHandoffPark,
			editList,
			ensureSessions,
			goalActivation,
			hasUnsettledTurn,
			nextId,
			pushMessage,
			cancelPendingModelSwitch,
			hydrateSavedChildren,
			resetConversationActivity,
			session,
			printLiveRowsBeforeClear,
			resetTranscript,
			setRewindView,
			wakeGoalDriver,
			endLimitWait,
		],
	)

	/** Put the files back to before the chosen prompt, through the drift-checked plan. */
	const rewindCode = useCallback(
		async (row: RewindRow) => {
			const store = session?.checkpoints
			if (!store || row.files.kind !== 'changes') {
				throw new Error('There is no saved file history to restore from.')
			}
			await store.open()
			const report = await store.restore(row.files.restoreFrom)
			if (report.restored.length + report.removed.length === 0 && report.failed.length > 0) {
				const n = report.failed.length
				throw new Error(
					`No files were restored: ${n} ${n === 1 ? 'file' : 'files'} failed (the saved copy is missing, or the file could not be updated).`,
				)
			}
			return report
		},
		[session],
	)

	const rewindSummarize = useCallback(
		(target: EditablePrompt, option: 'summarize' | 'summarize_up_to', context?: string) =>
			rewindSummarizeIn(
				{
					ctxRef,
					setMessages,
					modelHistoryRef,
					setPhase,
					session,
					setCompactionTally,
					settleAllRef,
					compactingRef,
					editList,
					setEditList,
					setRewindView,
					setComposerDraft,
					composerDraftTokenRef,
					nextId,
					sessionsRef,
					scopeRef,
					setContextHidden,
					idleCompactionRef,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					showTurnDurationRef,
				},
				target,
				option,
				context,
			),
		[
			editList,
			nextId,
			printLiveRowsBeforeClear,
			pushMessage,
			resetTranscript,
			session,
			setRewindView,
		],
	)

	const runRewindChoice = useCallback(
		(rowIndex: number, option: Exclude<RewindOption, 'nevermind'>, context: string | undefined) =>
			runRewindChoiceIn(
				{
					ctxRef,
					setPhase,
					operatorShellRef,
					roundQueueRef,
					setEditList,
					rewindRef,
					setRewindView,
					editCommittedRef,
					hasUnsettledTurn,
					conversationMutationRef,
					pushMessage,
					forkBeforePrompt,
					rewindCode,
					rewindSummarize,
				},
				rowIndex,
				option,
				context,
			),
		[forkBeforePrompt, hasUnsettledTurn, pushMessage, rewindCode, rewindSummarize, setRewindView],
	)

	const onPermission = useCallback(
		(req: ScreenPermissionRequest) =>
			onPermissionIn(
				{
					ctxRef,
					permissionModeRef,
					setActiveTools,
					browserControlRef,
					reviewSessionRef,
					activeToolsRef,
					perCallReviewRef,
					permissionAsksRef,
					scopeRef,
					announceApproval,
				},
				req,
			),
		[announceApproval],
	)

	/**
	 * The permission screen of one turn, new or continued. A background agent the turn launched
	 * outlives it and keeps asking through this same callback, so a turn that has merely ended (or
	 * been followed by another) still answers: only a stopped turn, another conversation or a
	 * closing app refuse.
	 */
	const turnPermission = useCallback(
		(stillHere: () => boolean, signal: AbortSignal) =>
			async (req: PermissionRequest): Promise<PermissionDecision> => {
				if (!stillHere() || signal.aborted || appLifetime.signal.aborted) {
					return { kind: 'reject', feedback: 'Turn is no longer active.' }
				}
				const decision = await onPermission(req)
				// An agent can ask after its turn has ended. Answering puts the screen
				// in the working state for the resumed provider call, and no turn is
				// left whose end would put the input back: with none running, hand the
				// conversation back so the agent's finish can wake it.
				if (
					stillHere() &&
					!appLifetime.signal.aborted &&
					activeTurnTokenRef.current === null &&
					!abortRef.current &&
					!permissionResolveRef.current
				) {
					setState('idle')
				}
				return decision
			},
		[appLifetime.signal, onPermission],
	)

	const { askQuestion } = useQuestion({
		questionRef,
		resolveQuestion,
		permissionModeRef,
		cardGate,
		questionDialogRef,
		questionDialogTokenRef,
		setQuestionDialog,
		announceApproval,
		closeLiveReply,
	})
	turnAsksRef.current = { permission: turnPermission, question: askQuestion }
	useEffect(() => {
		const start = session?.startApprovedProjectServer
		if (!start || phase !== 'ready' || !stdout.isTTY || ctx.strictMcpConfig || ctx.palId) return
		return watchProjectMcpApprovals({
			cwd: ctx.cwd,
			profile: ctx.configDebug?.selectedProfile?.name,
			ask: askQuestion,
			isShadowed: (name) => Object.hasOwn(ctx.launchMcpServers ?? {}, name),
			asked: entriesAskedRef.current,
			canAsk: () =>
				stateRef.current === 'idle' &&
				abortRef.current === null &&
				!questionRef.current &&
				!permissionResolveRef.current &&
				!cardGate.holding,
			start,
			onError: (error) =>
				pushSystem('error', explainFailure(error, 'Could not review tool servers.')),
		})
	}, [
		askQuestion,
		ctx.cwd,
		ctx.configDebug?.selectedProfile?.name,
		ctx.launchMcpServers,
		ctx.palId,
		ctx.strictMcpConfig,
		phase,
		pushSystem,
		session,
		stdout.isTTY,
		cardGate,
		entriesAskedRef,
	])

	const askPlanApproval = useCallback(
		(turnId: TurnId, request: PlanApprovalRequest, signal?: AbortSignal) =>
			askPlanApprovalIn(
				{
					session,
					cardGate,
					sessionsRef,
					planTokenRef,
					planPromptRef,
					planCardRef,
					setPlanPrompt,
					conversationMaterializedRef,
					externalEditorRequestRef,
					openExternalEditorNow,
					pushMessage,
					pushSystem,
					permissionAvailability,
					applyPermissionMode,
					announceApproval,
					closeLiveReply,
					startFreshConversation,
				},
				turnId,
				request,
				signal,
			),
		[
			applyPermissionMode,
			startFreshConversation,
			closeLiveReply,
			pushMessage,
			pushSystem,
			openExternalEditorNow,
			announceApproval,
			setPlanPrompt,
			permissionAvailability,
			session,
			cardGate,
		],
	)
	askPlanApprovalRef.current = askPlanApproval
	/**
	 * The model proposed planning first and the person agreed (the question was
	 * asked by the tool). The switch goes through the same path Shift+Tab uses,
	 * so the next decision of the turn is made in plan mode.
	 */
	const enterPlanFromTool = useCallback((): void => {
		commitPermissionMode('plan', true)
	}, [commitPermissionMode])
	/**
	 * The card's answer. It answers from its own key handler, which Ink calls
	 * before App's, so the card is taken down a tick later: clearing the ref
	 * now would hand the same Esc or Ctrl+C to App, which reads it as an
	 * interrupt of the turn this answer is for.
	 */
	// Words typed on a question card that Esc closed: they go to the message box.
	const keepQuestionWords = useCallback((words: string) => {
		composerDraftTokenRef.current += 1
		// An answer that starts like a command stays words: it was never a command.
		setComposerDraft({
			token: composerDraftTokenRef.current,
			text: words,
			ahead: true,
			words: true,
		})
	}, [])

	const finishQuestionDialog = useCallback(
		(answer: QuestionAnswer) => {
			const entry = questionDialogRef.current
			queueMicrotask(() => {
				if (questionDialogRef.current === entry) setQuestionDialog(null)
			})
			resolveQuestion(answer)
		},
		[resolveQuestion, setQuestionDialog],
	)
	const submitChildMessage = useCallback(
		(viewId: string, text: string) =>
			submitChildMessageIn(
				{
					ctxRef,
					setState,
					session,
					permissionModeRef,
					reasoningEffortRef,
					turnLimitsOverrideRef,
					hypermodeRef,
					fastModeRef,
					activeSkills,
					wakeLedgerRef,
					compactingRef,
					subagentsRef,
					childMessageLifetimeRef,
					abortRef,
					pendingModelSwitchRef,
					activeTurnInboxRef,
					appLifetime,
					previousSessionRef,
					permissionResolveRef,
					scopeRef,
					conversationGenRef,
					conversationMutationRef,
					modeReader,
					handleAutoModeLimit,
					onPermission,
				},
				viewId,
				text,
			),
		[
			activeSkills,
			appLifetime.signal,
			handleAutoModeLimit,
			onPermission,
			session,
			modeReader,
			appLifetime,
		],
	)

	const { reviewSchedule } = useScheduleReview({
		cardGate,
		scheduleReviewTokenRef,
		scheduleReviewPromptRef,
		scheduleReviewAskedRef,
		setScheduleReviewPrompt,
		announceApproval,
		closeLiveReply,
	})

	/**
	 * Grow this turn's open task block, or open one. The whole plan rides along
	 * so the block shows the checklist as it stood after the operation; a
	 * `null` operation (a `task_list`) refreshes it without naming a change.
	 */
	const writeTaskBlock = useCallback(
		(st: StreamState, operation: TaskOperation | null, checklist: readonly TaskListItem[]) => {
			st.taskBlockKey ??= nextId()
			const key = st.taskBlockKey
			const id = nextId()
			// With a team the block shows the team's whole list, not the slice this conversation touched.
			const shown =
				teamSnapRef.current.tasks.length > 0
					? teamChecklistItems(teamSnapRef.current.tasks, session?.team?.colorOf)
					: checklist
			setMessages(
				(prev) =>
					applyTaskOperation(prev, {
						key,
						id,
						operation,
						checklist: shown,
						settled: settledRef.current,
						glyphColor: tokenColor('status.ok'),
					}) as TranscriptMessage[],
			)
		},
		[nextId, session?.team?.colorOf],
	)

	// Render one agent event onto the transcript. Shared by the local turn loop
	// and the daemon-attach poller, so both paths produce identical output.
	// `st` carries the streaming-assistant bubble id + accumulated text across
	// events within a turn/stream.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const applyEvent = useCallback(
		(event: AgentEvent, st: StreamState) =>
			applyEventIn(
				{
					ctxRef,
					lastAssistantMessage,
					setMessages,
					setState,
					session,
					savedPrefsRef,
					autoActiveRef,
					setCompactionTally,
					wakeLedgerRef,
					monitorEventRowsRef,
					setJobSnapshot,
					setUsage,
					setThinking,
					setProviderWaitNotice,
					providerWaitNoticeRef,
					setReviewing,
					setTurnTokens,
					turnTokensShownAt,
					turnTokensTimer,
					setActiveTools,
					setTasks,
					tasksRef,
					setChecklistExpanded,
					settledRef,
					setSummarising,
					sessionAccountRef,
					setHandoffPark,
					limitHitsRef,
					ownPausedRef,
					autoResumeAttemptRef,
					limitTriesRef,
					pausedTurnMayBeWaitingRef,
					selfMendingPauseRowRef,
					takeBackRef,
					subagentsRef,
					runningBackgroundNow,
					nextId,
					readSearchGroup,
					commandCaptureRef,
					previousSessionRef,
					refusalFallbackActiveRef,
					browserControlRef,
					activeToolsRef,
					stoppedAtPromptRef,
					turnOutputRowsRef,
					refusalEndedTurnRef,
					checkStoppedTurnRef,
					callsNotRunRef,
					scopeRef,
					pendingPullRequestLinksRef,
					scheduleLiveRef,
					setContextHidden,
					thinkingForNextRowRef,
					discardThinking,
					replyModelRef,
					pushMessage,
					pushSystem,
					raiseWarningRef,
					pushRow,
					closingWaitRef,
					setClosingWaitVersion,
					showTurnDurationRef,
					turnToolCallsRef,
					triggerFollowUpsRef,
					conversationLearning,
					offerSkillSuggestion,
					endedWorkflowTurnsRef,
					flushWorkflowNotices,
					pauseClockRef,
					flushStream,
					finalizeMessage,
					terminalLimits,
					windowGuessNotedRef,
					writeTaskBlock,
					accountActionsRef,
					messagesLiveRef,
					idleCompaction,
					sidePane,
				},
				event,
				st,
			),
		[
			appendToMessage,
			conversationLearning,
			finalizeMessage,
			flushStream,
			offerSkillSuggestion,
			pushMessage,
			setHandoffPark,
			writeTaskBlock,
		],
	)
	applyEventRef.current = applyEvent

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const runTurn = useCallback(
		(prompt: QueuedPrompt | ResumePrompt) =>
			runTurnIn(
				{
					ctx,
					ctxRef,
					imageReadPolicy,
					mentionAccess,
					lastCompletedOutputRef,
					modelHistoryRef,
					setState,
					session,
					detected,
					currentProvider,
					savedPrefsRef,
					onItsAccount,
					autoActiveRef,
					permissionModeRef,
					bypassAvailableRef,
					reasoningEffortRef,
					turnLimitsOverrideRef,
					reasoningEffortChangesRef,
					hypermodeRef,
					fastModeRef,
					activeSkills,
					mentionSourcesRef,
					wakeLedgerRef,
					snapshotMonitorNotices,
					shellRecordsRef,
					keepShellRecords,
					takeShellRecords,
					leaveShellRecordsWaiting,
					setAsideShellRecordsGoneOn,
					drainOperatorShell,
					markOrphanNoticesDelivered,
					wakeBudgetRef,
					setTasks,
					tasksRef,
					roundQueueRef,
					setQueueSettleVersion,
					setPendingSteers,
					setQueuePause,
					replaceQueued,
					compactingRef,
					accountLists,
					lastHumanTurnRef,
					armedTriggersRef,
					composerShellRef,
					liveStreamRef,
					handoffParkRef,
					setHandoffPark,
					ownPausedRef,
					takeBackRef,
					takenBackTurnRef,
					turnEndRef,
					readSearchGroup,
					abortRef,
					admissionRef,
					activeTurnTokenRef,
					pendingModelSwitchRef,
					setModelSwitchVersion,
					cancelPendingModelSwitch,
					activeTurnInboxRef,
					appLifetime,
					previousSessionRef,
					deferredModelRef,
					refusalFallbackActiveRef,
					replyBeganRef,
					liveModelPickRef,
					permissionResolveRef,
					perCallReviewRef,
					turnOutputRowsRef,
					refusalEndedTurnRef,
					checkStoppedTurnRef,
					callsNotRunRef,
					permissionAsksRef,
					sessionsRef,
					scopeRef,
					attachmentRowsFor,
					scheduleRef,
					aside,
					secret,
					conversationMaterializedRef,
					boxContentRef,
					setContextHidden,
					goalActivation,
					runningWorkHoldRef,
					runningWorkHeldRef,
					wakeGoalDriver,
					persistenceTailRef,
					conversationGenRef,
					peersRef,
					unsettledTurnGenerationsRef,
					hasUnsettledTurn,
					conversationMutationRef,
					exportingRef,
					thinkingForNextRowRef,
					discardThinking,
					pushMessage,
					pushSystem,
					raiseWarningRef,
					triggerContextNow,
					modeReader,
					scheduledReader,
					saveModeIfChanged,
					saveAddedFolders,
					handleAutoModeLimit,
					sendTerminalNotification,
					pauseClockRef,
					flushStream,
					replyCutOffRef,
					movedAsideRef,
					finalizeMessage,
					clearReplyLive,
					returnToBox,
					materializeConversation,
					hydrateSession,
					takeToolServerSwitches,
					showConversationAsItIs,
					flushPullRequestLinks,
					flushGeneratedTitle,
					startGeneratedTitle,
					onPermission,
					turnPermission,
					askQuestion,
					askPlanApproval,
					enterPlanFromTool,
					writeTaskBlock,
					applyEvent,
					askModelSwitchHooks,
					announceModelSwitch,
					idleNotifierRef,
					recapTurnRef,
					awayRecapRef,
					idleCompaction,
				},
				prompt,
			),
		[
			activeSkills,
			appLifetime.signal,
			applyEvent,
			clearReplyLive,
			askPlanApproval,
			cancelPendingModelSwitch,
			clearActiveTools,
			currentProvider,
			ctx.cwd,
			detected,
			finalizeMessage,
			flushStream,
			goalActivation,
			hasUnsettledTurn,
			hydrateSession,
			materializeConversation,
			onPermission,
			pushMessage,
			replaceQueued,
			sendTerminalNotification,
			session,
			setQueuePause,
			takeToolServerSwitches,
			triggerContextNow,
			wakeGoalDriver,
		],
	)
	runTurnRef.current = runTurn

	const askModelSwitchHooks = useCallback(
		(
			owner: AgentSession,
			to: { readonly id: string; readonly model: string },
			source: PluginModelSwitchInfo['source'],
			requested: string | null,
			signal?: AbortSignal,
		) =>
			askModelSwitchHooksIn(
				{ questionRef, pushMessage, askQuestion },
				owner,
				to,
				source,
				requested,
				signal,
			),
		[askQuestion, pushMessage],
	)

	/** `post_model_switch`, run on the session that now serves the conversation. */
	const announceModelSwitch = useCallback(
		(
			from: {
				readonly provider: string | undefined
				readonly model: string | null | undefined
			},
			to: { readonly id: string; readonly model: string },
			source: PluginModelSwitchInfo['source'],
			requested: string | null,
		): void => {
			const hooks = previousSessionRef.current?.lifecycleHooks
			if (!hooks) return
			void hooks
				.postModelSwitch({
					fromModel: modelSwitchLabel(from.provider, from.model),
					toModel: modelSwitchLabel(to.id, to.model),
					requestedModel: requested,
					source,
				})
				.catch(() => undefined)
		},
		[],
	)

	const deferModelSelection = useCallback(
		(
			query: string,
			wantsAuto: boolean,
			source?: PluginModelSwitchInfo['source'],
			keep?: 'default' | 'conversation',
		) =>
			deferModelSelectionIn(
				{
					ctxRef,
					stateRef,
					session,
					detected,
					currentProvider,
					savedPrefsRef,
					menuDetected,
					onItsAccount,
					autoActiveRef,
					reasoningEffortChangesRef,
					fastModeRef,
					roundQueueRef,
					compactingRef,
					conversationPickRef,
					accountLists,
					abortRef,
					setModelSwitchVersion,
					activeTurnInboxRef,
					appLifetime,
					deferredModelRef,
					heldPickEffortRef,
					modelLookupsRef,
					modelPicksRef,
					modelFoundRef,
					refusalFallbackActiveRef,
					replyBeganRef,
					liveModelPickRef,
					wakeGoalDriver,
					hasUnsettledTurn,
					pushMessage,
					askModelSwitchHooks,
				},
				query,
				wantsAuto,
				source,
				keep,
			),
		[
			accountLists,
			appLifetime.signal,
			currentProvider,
			detected,
			hasUnsettledTurn,
			menuDetected,
			onItsAccount,
			pushMessage,
			session,
			askModelSwitchHooks,
			wakeGoalDriver,
			appLifetime,
		],
	)

	const selectModelIntent = useCallback(
		(
			query: string,
			options?: {
				readonly fromPicker?: boolean
				/** The held-back pick being applied now that nothing holds the conversation. */
				readonly atBoundary?: boolean
				/** Already told when the pick was made; say nothing more on success. */
				readonly quiet?: boolean
				/** The `pre_model_switch` hooks answered when the pick was made. */
				readonly hooksAsked?: boolean
				/** From a list: saved as the default, or held to this conversation. */
				readonly keep?: 'default' | 'conversation'
				/** Picked before the reply failed: what the failure holds stays held. */
				readonly beforeFailure?: boolean
			},
		) =>
			selectModelIntentIn(
				{
					ctxRef,
					setMessages,
					palDefinitionRef,
					state,
					phase,
					session,
					detected,
					currentProvider,
					savedPrefsRef,
					menuDetected,
					onItsAccount,
					autoActiveRef,
					roundQueueRef,
					compactingRef,
					conversationPickRef,
					accountLists,
					abortRef,
					pendingModelSwitchRef,
					setModelSwitchVersion,
					appLifetime,
					previousSessionRef,
					deferredModelRef,
					heldPickEffortRef,
					modelPicksRef,
					modelFoundRef,
					liveModelPickRef,
					permissionResolveRef,
					scopeRef,
					goalDriveInFlightRef,
					wakeGoalDriver,
					persistenceTailRef,
					conversationGenRef,
					hasUnsettledTurn,
					conversationMutationRef,
					exportingRef,
					pushMessage,
					pushCommandResult,
					hydrateSession,
					askModelSwitchHooks,
					announceModelSwitch,
					deferModelSelection,
				},
				query,
				options,
			),
		[
			accountLists,
			askModelSwitchHooks,
			announceModelSwitch,
			deferModelSelection,
			session,
			currentProvider,
			state,
			phase,
			hasUnsettledTurn,
			pushCommandResult,
			appLifetime.signal,
			pushMessage,
			detected,
			menuDetected,
			onItsAccount,
			hydrateSession,
			wakeGoalDriver,
			appLifetime,
		],
	)

	chooseModelRef.current = (query, keep) => {
		void selectModelIntent(query, { fromPicker: true, ...(keep ? { keep } : {}) })
	}

	const modelCompletionProvider = menuDetected.find((item) => item.entry.id === currentProvider)
	const loadModelArguments = useCallback(
		async (signal: AbortSignal): Promise<readonly string[]> => {
			if (!modelCompletionProvider) return []
			const { entry, apiKey } = modelCompletionProvider
			const listing = await accountLists.describeModels(entry.id, modelCompletionProvider, signal)
			return listing.kind === 'ok'
				? listing.models.filter(({ id }) => canSelectModel(entry, apiKey, id)).map(({ id }) => id)
				: []
		},
		[accountLists, modelCompletionProvider],
	)

	const openLiveModelPicker = useCallback(
		() =>
			openLiveModelPickerIn({
				palDefinitionRef,
				session,
				currentProvider,
				menuDetected,
				choicePickerRef,
				setChoiceQuery,
				choiceQueryRef,
				setSelectedChoice,
				setChoicePicker,
				accountLists,
				appLifetime,
				pushMessage,
			}),
		[
			accountLists,
			appLifetime.signal,
			currentProvider,
			menuDetected,
			pushMessage,
			session,
			setChoicePicker,
			setSelectedChoice,
			appLifetime,
		],
	)

	// ── /auth: the accounts this conversation can run on ──────────────────────
	// Binding is per conversation: it rebuilds this session's provider and
	// records the choice in the conversation; saved preferences and every other
	// running conversation are untouched.
	const accountActionsRef = useRef<AccountActions | null>(null)

	useAccounts({
		ctxRef,
		state,
		phase,
		session,
		detected,
		currentProvider,
		savedPrefsRef,
		queued,
		compactingRef,
		choicePickerRef,
		setSelectedChoice,
		setChoicePicker,
		textPromptTokenRef,
		accountLoginRef,
		accountWizardRef,
		pendingAccountSwitchRef,
		sessionAccountRef,
		accountReasonRef,
		setTextPrompt,
		handoffParkRef,
		setHandoffPark,
		endLimitWait,
		accountSwitchBlockedRef,
		limitHitsRef,
		abortRef,
		pendingModelSwitchRef,
		modelSwitchVersion,
		setModelSwitchVersion,
		appLifetime,
		previousSessionRef,
		permissionResolveRef,
		scopeRef,
		goalDriveInFlightRef,
		wakeGoalDriver,
		persistenceTailRef,
		conversationGenRef,
		peersRef,
		hasUnsettledTurn,
		conversationMutationRef,
		exportingRef,
		pushMessage,
		pushSystem,
		hydrateSession,
		terminalLimits,
		sendAgainFirst,
		accountActionsRef,
	})

	// `/memory add`: a typed memory file in the session's stored
	// memory under the Namzu home, default type `project`. A session refused
	// for want of a provider still has that store. Where no store is open, the
	// note is refused: a person's note never lands in the repository's
	// `.namzu/MEMORY.md`, which is read into every prompt and committed.
	const rememberProjectNote = useCallback(
		async (note: string, type?: MemoryType): Promise<void> => {
			try {
				if (session?.rememberNote) {
					pushMessage('system', renderTypedNoteResult(await session.rememberNote(note, type), note))
					return
				}
				pushMessage('system', renderNoteNotSaved(session === null))
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Could not save memory.'))
			}
		},
		[pushMessage, session, pushSystem],
	)

	/**
	 * Enter steered a message into the running turn. Its after-turn triggers
	 * (save as skill) bind to that turn and are told to the model from its next
	 * iteration; its turn triggers do not apply to a turn already running —
	 * the tag row said so before Enter, and Tab would have queued it instead.
	 */
	const bindSteeredTriggers = useCallback(
		(ids: readonly TriggerId[]) => {
			if (ids.length === 0) return
			const live = liveStreamRef.current
			const afterTurn = ids.filter((id) => triggerDefinition(id).scope === 'after-turn')
			const turnOnly = ids.filter((id) => triggerDefinition(id).scope === 'turn')
			if (live && afterTurn.length > 0) {
				live.followUps = [...new Set([...(live.followUps ?? []), ...afterTurn])]
				live.contextTexts = [
					...new Set([...(live.contextTexts ?? []), ...triggerContextTexts(afterTurn)]),
				]
				const line = transcriptTagLine(afterTurn, {
					effort: undefined,
					steered: true,
				})
				if (line) pushSystem('notice', line)
			}
			if (turnOnly.length > 0)
				pushSystem(
					'notice',
					notAppliedLine(
						turnOnly.map((id) => triggerDefinition(id).label),
						STEERED_NOT_APPLIED_REASON,
					),
				)
		},
		[pushSystem],
	)

	/** A typed command whose `user_prompt_expansion` hooks have answered, until its line is submitted again. */
	const expansionAnsweredRef = useRef<{
		readonly line: string
		readonly context?: string
	} | null>(null)
	/** A typed command whose shell commands have run, until its line is submitted again. */
	const shellExpandedSlot = useRef(createShellExpansionSlot()).current
	// The first frame is on screen (this is the first commit; the renderer paints it right after).
	useEffect(() => {
		startupMark('first_frame')
		noteFirstFrame()
	}, [])
	// The start is ready for the person once there is a session to talk to or a screen asking them
	// something; the start-up record closes there (`startup-record.ts`).
	useEffect(() => {
		if (phase === 'ready' || phase === 'picker') startupReady()
	}, [phase])
	// A message that waited for the start goes where the start ended: sent, as the first thing, when
	// there is a session; back in the box, with a line saying why, when there is none.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on the phase only; the rest is read through refs.
	useEffect(() => {
		if (startupHandOff(phase) === 'wait') return
		startupOpenRef.current = false
		setStartupOpen(false)
		const waiting = startupInputRef.current.take()
		if (waiting === null) return
		setStartupWaiting(false)
		if (startupHandOff(phase) === 'send') {
			handleSubmitRef.current?.(waiting.value, waiting.attachments, waiting.mode, waiting.meta)
			return
		}
		composerDraftTokenRef.current += 1
		setComposerDraft({
			token: composerDraftTokenRef.current,
			...boxLine(waiting.value, waiting.meta),
			...(waiting.attachments && waiting.attachments.length > 0
				? { attachments: [...waiting.attachments] }
				: {}),
		})
		notices.add({
			key: 'start-message-returned',
			text:
				phase === 'picker'
					? 'Your message is back in the box: choose a provider, then send it again.'
					: 'Namzu could not start a session, so your message is back in the box.',
			priority: 'immediate',
			timeoutMs: 6000,
		})
	}, [phase])
	const handleSubmitRef = useRef<
		| ((
				value: string,
				attachments: readonly MessageAttachment[] | undefined,
				mode: ComposerSubmitMode,
				meta: SubmitMeta,
		  ) => void)
		| undefined
	>(undefined)
	const offerConnectors = useSkillConnectors({
		session,
		ctx,
		hostCommands,
		userCommands,
		asks: turnAsksRef,
		conversation: conversationGenRef,
		say: pushMessage,
	})
	/**
	 * Inside a workspaces host, `/tasks`, `/workflows` and `/team` open the agents screen on the matching
	 * row instead of their own dialogs. False (and nothing happens) outside a host, with the earlier
	 * sidebar chosen, or where no screen can be put up.
	 */
	const openAgentsScreenOn = useCallback(
		(focus: AgentsFocus): boolean => {
			if (!onOpenWorkspaces || ctx.tui?.workspacesScreen === 'sidebar') return false
			if (!hostSlot(process.env) && !hostOpenedRef.current) return false
			if (!hostOpenedRef.current) {
				hostOpenedRef.current = true
				setHostOpened(true)
			}
			void onOpenWorkspaces(focus)
			return true
		},
		[onOpenWorkspaces, ctx.tui?.workspacesScreen],
	)
	const openSideChat = useCallback(
		(question: string) =>
			openSideChatIn(
				{
					modelHistoryRef,
					setSideChat,
					sideChatRef,
					sideChatSpendRef,
					closeSideChat,
					scopeRef,
					pushSystem,
					idleStateRef,
					messagesLiveRef,
					recapTurnRef,
				},
				question,
			),
		[closeSideChat, pushSystem],
	)
	/** Set while a command the model asked for runs from the queue. */
	const modelCommandRef = useRef(false)
	/** One use by the person of the command or skill `line` names, for the `/` menu's order. */
	const noteCommandUse = (line: string, source: string): void => {
		// What a loop or the model ran is not the person's use.
		if (source === 'operator-loop' || source === 'model-loop') return
		if (commandCaptureRef.current !== null || modelCommandRef.current) return
		const parsed = parseSlash(line)
		if (!parsed) return
		const { builtin, user } = resolveSlashCommand(parsed.name, hostCommands, userCommands)
		// A command that could not run just now was not used.
		const name = builtin
			? builtin.unavailable?.(slashCtx)
				? undefined
				: builtin.name
			: user?.problem
				? undefined
				: user?.name
		if (name === undefined) return
		setRecentCommands((recent) => withCommandUse(recent, name))
		commandUsage?.record(name)
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const handleSubmit = useCallback(
		(
			value: string,
			attachments: readonly MessageAttachment[] | undefined,
			mode: ComposerSubmitMode,
			meta: SubmitMeta,
		) =>
			handleSubmitIn(
				{
					initialCtx,
					personShell,
					tipHistory,
					trustedCwdRef,
					ctx,
					ctxRef,
					overviewRef,
					mentionAccess,
					terminal,
					fullscreenOn,
					lastAssistantMessage,
					lastCompletedOutputRef,
					setMessages,
					rawOutput,
					setRawOutput,
					setDiffScreen,
					sidePane,
					modelHistoryRef,
					palDefinitionRef,
					setHistory,
					state,
					setState,
					phase,
					setPhase,
					phaseRef,
					startupOpenRef,
					startupInputRef,
					setStartupWaiting,
					session,
					currentProvider,
					setKeyEntryFor,
					setPickerInitialView,
					setPickerDetected,
					setPickerSelectionKind,
					setPickerNotice,
					permission,
					questionRef,
					permissionModeRef,
					reasoningEffortRef,
					turnLimitsOverrideRef,
					keybindingDraftRef,
					chooserDraftRef,
					hypermodeRef,
					activeSkills,
					userCommands,
					mentionSourcesRef,
					setCompactionTally,
					sandboxShellRef,
					shellRecordDir,
					isThisConversation,
					keepShellRecords,
					shellRunRef,
					shellCommandRef,
					shellFromRef,
					habitsSaidRef,
					setShellRunning,
					setShellLive,
					reportedUsage,
					setSizeChanges,
					usage,
					settleAllRef,
					roundQueueRef,
					advanceQueueContinuation,
					replaceQueued,
					enqueueQueued,
					compactingRef,
					setCompacting,
					setSelectedCopy,
					setCopyPicker,
					setSkillsManager,
					setPluginScreen,
					setProviderSetup,
					choicePickerRef,
					mainCommandConfirmedRef,
					setSelectedChoice,
					setChoicePicker,
					textPromptRef,
					textPromptTokenRef,
					sessionWarningsRef,
					presetHostRef,
					panelHostRef,
					configHostRef,
					configParentRef,
					configReturnRef,
					keymapHostRef,
					hooksHostRef,
					statusLineSetupRef,
					setTextPrompt,
					setComposerDraft,
					editorMode,
					setEditorMode,
					handoffParkRef,
					setHandoffPark,
					limitHitsRef,
					autoResumeAttemptRef,
					limitTriesRef,
					signInAutoResumesRef,
					pausedTurnMayBeWaitingRef,
					selfMendingPauseRowRef,
					composerDraftTokenRef,
					cardGate,
					subagentsRef,
					viewingAgentRef,
					setViewNotice,
					idRef,
					nextId,
					readSearchGroup,
					openBackgroundTasks,
					reviewOptionsRef,
					queuedUntypedRef,
					reviewAsk,
					abortRef,
					pendingModelSwitchRef,
					commandCaptureRef,
					commandRefusalRef,
					hostCommandSettledRef,
					activeTurnInboxRef,
					appLifetime,
					previousSessionRef,
					reviewsComposingRef,
					sendReviewWhenReady,
					modelSwitchPending,
					browserProfileRef,
					historicalWorkflowRunsRef,
					publishWorkflowRuns,
					permissionResolveRef,
					sessionsRef,
					scopeRef,
					scheduleRef,
					planPromptRef,
					questionDialogRef,
					conversationMaterializedRef,
					stoppedByExit,
					exitWithSummary,
					notices,
					setContextHidden,
					contextHiddenRef,
					idleCompactionRef,
					goalActivation,
					goalStatus,
					setGoalStatus,
					wakeGoalDriver,
					persistenceTailRef,
					conversationGenRef,
					readSavedSpend,
					peersRef,
					networkRef,
					hasUnsettledTurn,
					conversationMutationRef,
					setConversationMutation,
					exportingRef,
					goalCommandInFlightRef,
					mcpCommandInFlightRef,
					toolChangesRef,
					resumeWaitingRef,
					resetTranscript,
					printLiveRowsBeforeClear,
					pushMessage,
					pushCommandResult,
					effortUnknown,
					pushSystem,
					raiseWarningRef,
					skillSuggestOverrideRef,
					setComposerTriggersOverride,
					composerTriggersOn,
					applyThemeChoice,
					setRecapOverride,
					recapOn,
					setSpinnerTipsOverride,
					spinnerTipsOn,
					setTurnDurationOverride,
					showTurnDuration,
					conversationLearning,
					modeReader,
					permissionAvailability,
					conversationFoldersRef,
					terminalFoldersRef,
					removedFoldersRef,
					saveAddedFolders,
					applyPermissionMode,
					settingsProfile,
					applyEffortChoice,
					applyFastMode,
					recordFeedback,
					attachSkillHooks,
					activateSkill,
					removeStoredCredential,
					stableExportSource,
					runConversationExport,
					pluginScreenInputs,
					openScheduleScreen,
					movedAsideRef,
					materializeConversation,
					startOrFinishLogin,
					setConfigNotice,
					applySettingLive,
					copyFromReply,
					removeAddedFolder,
					terminalLimits,
					hostCommands,
					takeToolServerSwitches,
					slashCtx,
					abandonActiveTurn,
					resumeActiveTurn,
					doResume,
					showSpendInSession,
					showUsageLimits,
					controlToolServers,
					runDoctorInSession,
					moves,
					doUnarchive,
					runBackground,
					startFreshConversation,
					doTitle,
					doFork,
					openPromptEditor,
					doRestore,
					onPermission,
					askQuestion,
					submitChildMessage,
					selectModelIntent,
					openLiveModelPicker,
					accountActionsRef,
					rememberProjectNote,
					bindSteeredTriggers,
					expansionAnsweredRef,
					shellExpandedSlot,
					handleSubmitRef,
					offerConnectors,
					openAgentsScreenOn,
					openSideChat,
					modelCommandRef,
					noteCommandUse,
					messagesLiveRef,
					manualRecapRef,
					writeRecap,
				},
				value,
				attachments,
				mode,
				meta,
			),
		[
			activeSkills,
			advanceQueueContinuation,
			applyPermissionMode,
			bindSteeredTriggers,
			composerTriggersOn,
			spinnerTipsOn,
			tipHistory,
			conversationLearning,
			applyEffortChoice,
			applyReasoningEffort,
			appLifetime,
			ctx.cwd,
			openAgentsScreenOn,
			submitChildMessage,
			doResume,
			doUnarchive,
			enqueueQueued,
			exitWithSummary,
			hasUnsettledTurn,
			goalActivation,
			goalStatus,
			hostCommands,
			materializeConversation,
			nextId,
			openAgentCockpit,
			openLiveModelPicker,
			abandonActiveTurn,
			pushMessage,
			pushSystem,
			rawOutput,
			rememberProjectNote,
			removeStoredCredential,
			replaceQueued,
			resetTranscript,
			fullscreenOn,
			runConversationExport,
			session,
			selectModelIntent,
			setChoicePicker,
			setCopyPicker,
			setReasoningEffort,
			readSavedSpend,
			// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
			slashCtx,
			stableExportSource,
			startFreshConversation,
			state,
			takeToolServerSwitches,
			terminal.rows,
			userCommands,
			attachSkillHooks,
			offerConnectors,
		],
	)
	handleSubmitRef.current = handleSubmit

	connectCommandScreens({
		initialCtx,
		setCtx,
		ctxRef,
		session,
		chooserDraftRef,
		userCommands,
		enqueueQueued,
		choicePickerRef,
		commandPickerSubmitRef,
		setSelectedChoice,
		setChoicePicker,
		textPromptTokenRef,
		presetHostRef,
		panelHostRef,
		configHostRef,
		configParentRef,
		configReturnRef,
		memoryHostRef,
		panelQuestionRef,
		keymapHostRef,
		hooksHostRef,
		setTextPrompt,
		commandHostRef,
		commandCaptureRef,
		commandRefusalRef,
		hostCommandSettledRef,
		appLifetime,
		scopeRef,
		requestExternalEditor,
		pushMessage,
		pushSystem,
		keybindingsRef,
		settingsProfile,
		notificationTest,
		applySettingLive,
		hostCommands,
		slashCtx,
		openKeybindingsInSession,
		handleSubmitRef,
		handleSubmit,
	})

	const {
		idleStateRef,
		idleNotifierRef,
		messagesLiveRef,
		composerHasDraftRef,
		recapTurnRef,
		manualRecapRef,
		writeRecap,
		awayRecapRef,
		promptSuggestion,
		idleCompaction,
	} = useIdleWork({
		ctx,
		fullscreenOn,
		messages,
		setMessages,
		readingScreen,
		modelHistoryRef,
		state,
		phase,
		session,
		permission,
		setCompactionTally,
		backgroundJobs,
		usage,
		roundQueueRef,
		compactingRef,
		setCompacting,
		choicePicker,
		textPrompt,
		composerHasDraft,
		cardsHeld,
		subagents,
		subagentsRef,
		runningBackgroundNow,
		nextId,
		abortRef,
		lastKeyAtRef,
		scopeRef,
		scheduleRef,
		setContextHidden,
		conversationGenRef,
		resetTranscript,
		pushSystem,
		recapOn,
		recapOnRef,
		sendTerminalNotification,
	})
	idleCompactionRef.current = idleCompaction
	// A line a hook gave for the person outside a turn (a `file_changed` or
	// `cwd_changed` hook's `systemMessage`, a watch that failed, a variable not set).
	useEffect(() => {
		return session?.hookNotices?.subscribe((line) => pushSystem('notice', line))
	}, [session, pushSystem])
	// What the small model curated from a turn's learning, once the turn is over.
	useEffect(() => {
		return session?.memoryCuration?.subscribe((lines) => {
			const row = memoryCuratedRow(lines)
			if (row) pushSystem('notice', row)
		})
	}, [session, pushSystem])
	// A skill whose hooks could not be loaded says so, once, where the person is looking.
	useEffect(() => {
		return session?.skillHooks?.subscribe((line) => pushSystem('notice', line))
	}, [session, pushSystem])
	// So does an agent whose hooks were set aside when its run started.
	useEffect(() => {
		return session?.agentHooks?.subscribe((line) => pushSystem('notice', line))
	}, [session, pushSystem])
	// A permission or a question waiting on the person: the notice countdown
	// ends when none is left, and the turn's "Worked for" leaves the wait out.
	const awaitingPerson =
		cardsHeld ||
		permission !== null ||
		questionDialog !== null ||
		planPrompt !== null ||
		scheduleReviewPrompt !== null
	useEffect(() => {
		if (awaitingPerson) pauseClockRef.current.begin(Date.now())
		else pauseClockRef.current.end(Date.now())
	}, [awaitingPerson, pauseClockRef])
	useEffect(() => {
		if (
			!cardsHeld &&
			permission === null &&
			questionDialog === null &&
			choicePicker === null &&
			planPrompt === null &&
			scheduleReviewPrompt === null &&
			saveSkillPrompt === null
		)
			approvalNotifierRef.current?.dialogClosed()
	}, [
		cardsHeld,
		permission,
		questionDialog,
		choicePicker,
		planPrompt,
		scheduleReviewPrompt,
		saveSkillPrompt,
		approvalNotifierRef,
	])
	// `--resume` without a title that names one conversation: the picker, opened
	// once, as if `/resume` had been typed. The ref is spent before the call.
	const launchResumePickerRef = useRef(initialCtx.openResumePicker)
	useEffect(() => {
		const request = launchResumePickerRef.current
		if (request === undefined) return
		if (phase !== 'ready' || state !== 'idle' || permission !== null || textPrompt !== null) return
		launchResumePickerRef.current = undefined
		void doResume(request.query, request.pr)
	}, [phase, state, permission, textPrompt, doResume])
	// What a held session tells its holder; a session that is not held says nothing.
	/** A paused reply that goes on by itself: at its time, or once the sign-in is seen. */
	const goesOnByItself = (): boolean =>
		handoffPark?.autoResume !== undefined ||
		(handoffPark?.browserSignIn === true &&
			ctx.browser?.signInWatch !== false &&
			signInWatchGaveUpRef.current !== handoffPark.turnId)
	useKeptSession(
		() => ({
			asking:
				(!goesOnByItself() &&
					(handoffPark?.reason !== undefined || handoffPark?.spentAllowance !== undefined)) ||
				phase === 'trust' ||
				phase === 'review' ||
				phase === 'picker' ||
				phase === 'resume' ||
				permission !== null ||
				questionDialog !== null ||
				planPrompt !== null ||
				scheduleReviewPrompt !== null ||
				saveSkillPrompt !== null ||
				choicePicker !== null ||
				textPrompt !== null ||
				cardsHeld,
			working:
				goesOnByItself() ||
				phase === 'probing' ||
				state !== 'idle' ||
				compacting ||
				shellRunning ||
				queued.length > 0 ||
				launchMessageRef.current !== undefined ||
				(saidRef.current.length > 0 && phase !== 'unhealthy') ||
				busyNow(),
			folder: ctx.cwd,
			broken: phase === 'unhealthy',
			name: conversationNames.named ?? conversationNames.generated,
			conversationId: conversationMaterializedRef.current ? scopeRef.current?.sessionId : undefined,
			choice: choiceNow(),
			reprints: !fullscreenOn && paintsLiveRegion,
		}),
		() => {
			// A card that waited is new to whoever just came: its settle window starts again, so
			// nothing typed before it was seen answers it.
			if (permissionOpenedAtRef.current !== null) permissionOpenedAtRef.current = Date.now()
		},
	)
	// `--message`: the launch's first message, sent once the session can take it. The ref is
	// spent before the call, so neither a re-render, a resume nor a reload can send it twice.
	const launchMessageRef = useRef(launchMessageOf(initialCtx.launchSettings))
	// biome-ignore lint/correctness/useExhaustiveDependencies: queueSettleVersion runs this again when a resume has settled, saidVersion when a held session's holder brings the message.
	useEffect(
		() =>
			sendLaunchMessageIn({
				initialCtx,
				state,
				phase,
				session,
				permission,
				choicePicker,
				resumeOpeningRef,
				resumeSwitchingRef,
				launchAwaitsChoiceRef,
				textPrompt,
				setComposerDraft,
				composerDraftTokenRef,
				leavingRef,
				pushMessage,
				handleSubmit,
				launchResumePickerRef,
				launchMessageRef,
			}),
		[
			phase,
			state,
			session,
			permission,
			textPrompt,
			choicePicker,
			handleSubmit,
			queueSettleVersion,
			saidVersion,
		],
	)
	// A message handed to a held session from outside (`--resume` with one, the agents screen, the
	// `--bg` task): sent as the next turn once nothing waits on the person, so it answers no card.
	useEffect(
		() =>
			keptProgram()?.onSay(({ typed, piped }) => {
				const message = launchMessageOf({ message: typed, piped })
				if (!message) return
				// With the list still to choose from, the first is the launch's own.
				if (launchAwaitsChoiceRef.current && launchMessageRef.current === undefined)
					launchMessageRef.current = message
				else saidRef.current.push(message)
				setSaidVersion((version) => version + 1)
			}),
		[],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list is read through its ref; these say it may go now.
	useEffect(() => {
		if (
			saidRef.current.length === 0 ||
			launchMessageRef.current !== undefined ||
			phase !== 'ready' ||
			state !== 'idle' ||
			!session?.hasProvider ||
			permission !== null ||
			questionDialog !== null ||
			planPrompt !== null ||
			textPrompt !== null ||
			choicePicker !== null ||
			resumeOpeningRef.current ||
			resumeSwitchingRef.current ||
			conversationMutationRef.current ||
			leavingRef.current ||
			// A waiting `/clear` or `/resume` opens another conversation than the one it was said to.
			(roundQueueRef.current.pause() === null &&
				roundQueueRef.current.items().some((item) => item.kind === 'human' && item.command))
		)
			return
		const message = saidRef.current.shift() as NonNullable<ReturnType<typeof launchMessageOf>>
		handleSubmit(message.text, undefined, 'submit', {
			source: 'launch-message',
			...(message.pasted ? { pasted: message.pasted } : {}),
		})
		setSaidVersion((version) => version + 1)
	}, [
		saidVersion,
		queued,
		queueSettleVersion,
		conversationMutation,
		phase,
		state,
		session,
		permission,
		questionDialog,
		planPrompt,
		textPrompt,
		choicePicker,
		handleSubmit,
	])
	// `--name`: names the conversation once the composer is ready, the way `/rename` does, so the
	// resume picker and the terminal title carry it. Spent before the call, so a re-render or a
	// resume cannot name it twice.
	const launchNameRef = useRef(initialCtx.launchSettings?.name)
	useEffect(() => {
		const name = launchNameRef.current
		if (name === undefined || phase !== 'ready' || !session?.hasProvider) return
		launchNameRef.current = undefined
		void doTitle(name, false)
	}, [phase, session, doTitle])
	// `applyChoiceSelection` is declared before `handleSubmit` because the
	// picker is also used by review/export flows. Keep only this dispatch hop in
	// a ref so selecting a help row re-enters the one ordinary slash-command
	// path instead of growing a second command executor.
	commandPickerSubmitRef.current = (command) =>
		handleSubmit(command, undefined, 'submit', { source: 'command-picker' })
	triggerFollowUpsRef.current = (st, ending) =>
		triggerFollowUpsIn(
			{ roundQueueRef, replaceQueued, pushSystem, triggerContextNow, conversationLearning },
			st,
			ending,
		)
	saveSkillNotifyRef.current = () => announceApproval()
	scheduleLiveRef.current = {
		...(scheduleLiveRef.current?.model ? { model: scheduleLiveRef.current.model } : {}),
		say: (text) => {
			closeLiveReply()
			pushMessage('system', text)
		},
		ask: askQuestion,
		review: reviewSchedule,
		askPermission: onPermission,
		submit: (text, createdBy) =>
			handleSubmit(text, undefined, 'submit', {
				source: createdBy === 'operator' ? 'operator-loop' : 'model-loop',
			}),
	}
	const pollSourceDeliveries = useCallback(
		() =>
			pollSourceDeliveriesIn({
				appLifetime,
				sessionsRef,
				scopeRef,
				sourceDeliveryViewRef,
				sourceDeliveryPollRef,
				sourceDeliveryIssueRef,
				conversationMaterializedRef,
				conversationGenRef,
				pushMessage,
				pushSystem,
				raiseWarningRef,
			}),
		[appLifetime.signal, pushMessage, pushSystem, appLifetime],
	)
	sourceDeliveryPollRef.current = pollSourceDeliveries
	useEffect(() => {
		pollSourceDeliveries()
		const timer = setInterval(pollSourceDeliveries, 15_000)
		return () => clearInterval(timer)
	}, [pollSourceDeliveries])
	// Scheduled work since the TUI last looked: one line, after the first
	// paint, never blocking it. Loops fire when a turn ends, and on their timer.
	useEffect(() => {
		const timer = setTimeout(() => {
			if (palDefinitionRef.current) return
			const line = scheduleRef.current?.startupLine()
			if (line) scheduleLiveRef.current?.say(line)
		}, 250)
		return () => {
			clearTimeout(timer)
			scheduleRef.current?.dispose()
		}
	}, [])
	useEffect(() => {
		if (state !== 'idle' || palDefinitionRef.current) return
		try {
			scheduleRef.current?.tick({ turnEnded: true })
		} catch {
			// A loop that cannot be read never takes the screen down with it.
		}
	}, [state])

	const { roundGateFacts } = useRounds({
		goalHold,
		state,
		phase,
		session,
		shellRunRef,
		shellFromRef,
		shellRunning,
		roundQueueRef,
		queued,
		queuePause,
		queueSettleVersion,
		enqueueQueued,
		dequeueQueued,
		compactingRef,
		copyPicker,
		copyPickerRef,
		choicePicker,
		choicePickerRef,
		setSelectedChoice,
		resumeOpeningRef,
		queuedBehindCommandRef,
		setChoicePicker,
		textPrompt,
		textPromptRef,
		cardsHeld,
		cardGate,
		queuedUntypedRef,
		abortRef,
		modelSwitchVersion,
		deferredModelRef,
		reviewsComposingRef,
		modelSwitchPending,
		permissionResolveRef,
		sessionsRef,
		scopeRef,
		questionDialog,
		questionDialogRef,
		conversationMaterializedRef,
		leavingRef,
		goalActivation,
		goalDriveInFlightRef,
		goalDriveVersion,
		setGoalStatus,
		pendingGoalResumeRef,
		runningWorkHoldRef,
		runningWorkHeldRef,
		goalWaitsForWork,
		setGoalWaitsForWork,
		wakeGoalDriver,
		persistenceTailRef,
		conversationGenRef,
		resumeSettlingRef,
		hasUnsettledTurn,
		conversationMutationRef,
		conversationMutation,
		exportingRef,
		goalCommandInFlightRef,
		toolChangesRef,
		resumeWaitingRef,
		pushMessage,
		runTurn,
		selectModelIntent,
		modelCommandRef,
		handleSubmit,
	})

	useEffect(() => {
		if (
			phase !== 'ready' ||
			palDefinitionRef.current ||
			peersRef.current ||
			peersStartingRef.current
		)
			return
		peersStartingRef.current = true
		let disposed = false
		let opened: LivePeers | null = null
		const workspaceHostSlot = hostSlot(process.env)
		// What the account chip and the limit marker of a workspaces host show. Read at
		// each publish, so a switch or a spent allowance reaches the sidebar at once.
		const hostFacts = () => {
			let activity: ReturnType<ReturnType<typeof openCliAccounts>['activity']['read']> | undefined
			try {
				activity = openCliAccounts({ defaultProviders: [] }).activity.read()
			} catch {
				activity = undefined
			}
			return hostAccountFacts({
				accountId: sessionAccountRef.current?.id,
				stopped: handoffParkRef.current?.spentAllowance !== undefined,
				activity,
				now: Date.now(),
			})
		}
		const peerHome = sessionsRef.current?.root ?? resolveNamzuHome()
		// Your Namzu network runs only in a terminal with a person at it: a real terminal, never a test's
		// stand-in screen, and never a Pal's. It stays off (and leaves nothing behind) on a network that is
		// not known to be private, and entirely when `network.enabled` is false.
		const network = createNetworkRuntime({
			home: peerHome,
			version: ctxRef.current.version,
			settings: networkSettings(ctxRef.current.network),
			interactive: ctxRef.current.runNetwork === true && stdout.isTTY === true,
			notify: (text) => pushSystem('notice', text),
			// A machine asking to join is a footer mark and one passing line, never a transcript row.
			notice: (key, text) =>
				addNotice({ key, text, tone: 'warn', priority: 'high', timeoutMs: 8_000 }),
			onJoinRequests: (count) => setJoinRequestCount(count),
			ownRef: () => peersRef.current?.ref,
		})
		networkRef.current = network
		const onClose = () => {
			disposed = true
			if (peersRef.current === opened) peersRef.current = null
			void opened?.close()
			void network.close()
			if (networkRef.current === network) networkRef.current = null
		}
		appLifetime.signal.addEventListener('abort', onClose, { once: true })
		void openLivePeers({
			home: peerHome,
			cwd: sessionsRef.current?.projectRoot ?? ctxRef.current.cwd,
			version: ctxRef.current.version,
			roles: network.roles,
			audit: (entry) => network.audit(entry),
			network: () => (network.decision.run ? network.link : undefined),
			bypass: () => permissionModeRef.current === 'bypass',
			mode: () => permissionModeRef.current,
			state: () =>
				// A question card waits on the person the same way an approval does.
				permissionResolveRef.current || questionDialogRef.current !== null || cardGate.holding
					? 'awaiting-permission'
					: stateRef.current === 'idle'
						? 'idle'
						: 'busy',
			owner: () => conversationGenRef.current,
			ready: () =>
				!appLifetime.signal.aborted &&
				phaseRef.current === 'ready' &&
				previousSessionRef.current?.hasProvider === true &&
				!conversationMutationRef.current,
			available: () => {
				activeTurnInboxRef.current?.notify()
				wakePeers((version) => version + 1)
			},
			report: (text) => pushMessage('system', text),
			name: () => conversationNamesRef.current.named ?? conversationNamesRef.current.generated,
			// The conversation is the address a person's message names (`namzu send`), so every terminal
			// says which one it is on, once it has one.
			conversation: () =>
				conversationMaterializedRef.current ? scopeRef.current?.sessionId : undefined,
			...(workspaceHostSlot ? { hostSlot: workspaceHostSlot } : {}),
			// Only a session inside a workspaces host writes the new record fields, so a plain
			// session stays readable by builds that predate them.
			...(workspaceHostSlot
				? {
						account: () => hostFacts().account,
						limited: () => hostFacts().limited,
						limitedUntil: () => hostFacts().limitedUntil,
					}
				: {}),
			// The agents list and the session's own line are written inside a host, and in a plain
			// terminal from the moment its `←` has put a host up around it.
			agents: () => agentFeedRef.current?.nodes() ?? [],
			detail: () => agentFeedRef.current?.detail(),
			feedsHost: () => hostOpenedRef.current,
		})
			.then((peers) => {
				peersStartingRef.current = false
				opened = peers
				if (disposed) {
					void peers.close()
					return
				}
				peersRef.current = peers
				wakePeers((version) => version + 1)
			})
			.catch((error) => {
				peersStartingRef.current = false
				appLifetime.signal.removeEventListener('abort', onClose)
				if (!disposed) pushSystem('error', explainFailure(error, 'Peer messaging unavailable.'))
			})
	}, [phase, appLifetime.signal, pushMessage, pushSystem, addNotice, stdout.isTTY, cardGate])

	// Inside a workspaces host the session lists its agents, workflows, teammates and background tasks in
	// its record (one write a second at most). The module loads here, never at startup, and a plain
	// session never reaches it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `railNow` re-runs this when an ended row leaves the list.
	useEffect(() => {
		if (!hostSlot(process.env) && !hostOpened) return
		let cancelled = false
		void import('../agents-screen/feed.js').then(({ askOf, buildAgentFeed, createAgentFeed }) => {
			if (cancelled) return
			agentFeedRef.current ??= createAgentFeed({ publish: () => peersRef.current?.publish() })
			agentFeedRef.current.set(
				buildAgentFeed(
					{
						agents: subagents,
						runs: workflowRuns,
						members: teamSnap.members,
						jobs: listedJobs(backgroundJobs, bgNow),
						asks: (permissionAsksRef.current?.values() ?? []).flatMap((pending) => {
							const asked = reviewSource(pending.source, scopeRef.current?.sessionId)
							return asked && pending.toolCalls[0] ? [askOf(asked, pending.toolCalls[0])] : []
						}),
					},
					Date.now(),
				),
			)
		})
		return () => {
			cancelled = true
		}
	}, [
		subagents,
		workflowRuns,
		teamSnap,
		jobSnapshot,
		bgNow,
		session,
		railNow,
		asksVersion,
		hostOpened,
	])
	// The session's own line for its row: the question it waits on, else the last line of its latest reply.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `messages` and the question are what move; the line is read from them.
	useEffect(() => {
		if (!hostSlot(process.env) && !hostOpened) return
		let cancelled = false
		void import('../agents-screen/feed.js').then(({ createAgentFeed, sessionDetailLine }) => {
			if (cancelled) return
			agentFeedRef.current ??= createAgentFeed({ publish: () => peersRef.current?.publish() })
			const reply = [...messages].reverse().find((m) => m.role === 'assistant' && !m.pending)
			const asked = questionDialog?.question.question
			agentFeedRef.current.setDetail(
				sessionDetailLine({
					...(asked ? { question: asked } : {}),
					...(reply ? { reply: reply.content } : {}),
				}),
			)
		})
		return () => {
			cancelled = true
		}
	}, [messages, questionDialog, choicePicker, hostOpened])
	useEffect(() => () => agentFeedRef.current?.stop(), [])

	// A rename or a generated title reaches the session's record, so the sidebar and the
	// other sessions call it by its new name.
	const peerName = conversationNames.named ?? conversationNames.generated
	// biome-ignore lint/correctness/useExhaustiveDependencies: the name is only a trigger; publish reads it through a ref.
	useEffect(() => {
		peersRef.current?.publish()
	}, [peerName])

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		const peers = peersRef.current
		peers?.publish()
		if (!peers?.enabled || admissionBlocked('peer', roundGateFacts()) !== null) return
		const generation = conversationGenRef.current
		const mail = peers.peek(generation)[0]
		if (
			mail &&
			!roundQueueRef.current
				.items()
				.some((prompt) => prompt.kind === 'peer' && prompt.mail.id === mail.id)
		)
			enqueueQueued({
				kind: 'peer',
				text: peerMailMessage(mail).content as string,
				mail,
				generation,
			})
	}, [
		shellRunning,
		phase,
		state,
		peerVersion,
		permissionMode,
		conversationMutation,
		queueSettleVersion,
		modelSwitchVersion,
		queuePause,
		textPrompt,
		choicePicker,
		questionDialog,
		cardsHeld,
		copyPicker,
		enqueueQueued,
		hasUnsettledTurn,
	])

	// What ended while nobody was talking to the model (a workflow run, a
	// background command) wakes it: an idle session starts a turn that carries the
	// one message, so the model reports without the person typing. A running turn
	// takes it at its next request boundary instead (`inboundMessages`).
	// biome-ignore lint/correctness/useExhaustiveDependencies: `noticeVersion` is what moves; the effect reads the refs it mirrors.
	useEffect(() => {
		if (admissionBlocked('notice', roundGateFacts()) !== null) return
		if (
			!wakeLedgerRef.current.wakes(
				session,
				session?.monitors?.wakes() === true,
				wakeBudgetRef.current.canWake,
			)
		)
			return
		// Two commands that end a moment apart are one piece of news: the wake waits
		// out a short settle, and every further end restarts it, so the model is
		// told once and not once per command.
		const generation = conversationGenRef.current
		const start = () => {
			if (conversationGenRef.current !== generation) return
			if (admissionBlocked('notice', roundGateFacts()) !== null) return
			enqueueQueued({
				kind: 'notice',
				text: 'Something finished while you were idle.',
				generation,
			})
		}
		const settle = wakeSettleMs()
		if (settle <= 0) {
			start()
			return
		}
		const timer = setTimeout(start, settle)
		return () => clearTimeout(timer)
	}, [
		shellRunning,
		phase,
		state,
		noticeVersion,
		permissionMode,
		conversationMutation,
		queueSettleVersion,
		modelSwitchVersion,
		queuePause,
		textPrompt,
		choicePicker,
		questionDialog,
		cardsHeld,
		copyPicker,
		enqueueQueued,
		hasUnsettledTurn,
		session,
	])

	// Background updates: looks shortly after launch and every half hour, never
	// blocks, and leaves at most one footer line. See `integrations/auto-update`.
	const [updateNotice, setUpdateNotice] = useState<ReturnType<typeof updaterEventAmbient> | null>(
		null,
	)
	const updaterRef = useRef<{ stop(): void } | null>(null)
	useEffect(() => {
		if (phase !== 'ready' || updaterRef.current) return
		updaterRef.current = startAutoUpdate({
			currentVersion: ctx.version,
			config: ctx.updates,
			onEvent: (event) =>
				setUpdateNotice(event.type === 'idle' ? null : updaterEventAmbient(event)),
		})
	}, [phase, ctx.version, ctx.updates])
	useEffect(() => () => updaterRef.current?.stop(), [])

	const hydrateFromPicker = useCallback(
		(
			prefs: Preferences,
			detectedNow: readonly DetectedProvider[],
			signal: AbortSignal,
			options?: {
				readonly revealAllOnFailure?: boolean
				readonly persistSelection?: boolean
				readonly chooseReasoningEffort?: boolean
				readonly auto?: boolean
				readonly sessionOnly?: boolean
			},
		) =>
			hydrateFromPickerIn(
				{
					setPickerInitialView,
					setPickerDetected,
					setPickerSelectionKind,
					setPickerNotice,
					hydrateSession,
				},
				prefs,
				detectedNow,
				signal,
				options,
			),
		[hydrateSession],
	)

	const handleTypedCredential = useCallback(
		(credential: DetectedProvider, disposition: string, signal: AbortSignal) =>
			handleTypedCredentialIn(
				{
					detected,
					setDetected,
					setKeyEntryFor,
					setPickerDetected,
					setPickerSelectionKind,
					savedPrefsRef,
					setPickerNotice,
					conversationPickRef,
					pushMessage,
					hydrateFromPicker,
				},
				credential,
				disposition,
				signal,
			),
		[detected, hydrateFromPicker, pushMessage],
	)

	const handlePickerSubmit = useCallback(
		(selection: { provider: string; model?: string; sessionOnly?: boolean }, signal: AbortSignal) =>
			handlePickerSubmitIn(
				{
					detected,
					setKeyEntryFor,
					savedPrefsRef,
					onItsAccount,
					setPickerNotice,
					conversationPickRef,
					hydrateFromPicker,
				},
				selection,
				signal,
			),
		[detected, hydrateFromPicker, onItsAccount],
	)

	/**
	 * Leaving the picker returns to whatever was on screen before it.
	 *
	 * The picker has two entry points and used to have one exit. Opened by
	 * `/model` from a working session, cancelling sent the operator to
	 * `unhealthy` — a phase with a disabled composer, from which `/model` cannot
	 * be typed again — so declining to change model threw away the session they
	 * already had.
	 *
	 * `unhealthy` means namzu tried and cannot serve: it is set when a probe
	 * throws, and when a session comes up with no provider, both carrying an
	 * `errorHint` saying what failed. Cancelling is not a failure, and borrowing
	 * the failure phase to express it is what made a working session look broken.
	 *
	 * With nothing behind the picker — first run, no session — there is no screen
	 * to return to, so leaving the picker is leaving the program. That is also
	 * what the empty picker's own footer has always claimed `esc` does.
	 */
	/** Auto picked from the model step: leave the picker, then rebuild so the next turn routes. */
	const handlePickerAuto = useCallback(
		(_signal?: AbortSignal, sessionOnly?: boolean) => {
			if (sessionOnly && savedPrefsRef.current && !autoActiveRef.current)
				conversationPickRef.current.model ??= { prefs: savedPrefsRef.current, auto: false }
			setPickerInitialView('providers')
			setPickerDetected(null)
			setPickerSelectionKind('provider-and-model')
			setPhase('ready')
			void selectModelIntent('auto', { fromPicker: true })
		},
		[selectModelIntent],
	)

	const handlePickerCancel = useCallback(() => {
		setPickerInitialView('providers')
		setPickerDetected(null)
		setPickerSelectionKind('provider-and-model')
		if (session?.hasProvider) {
			setPhase('ready')
			return
		}
		exitWithSummary()
	}, [session, exitWithSummary])

	/**
	 * What choosing an answer does, by key or by click. The extra answers are session settings
	 * applied the way their own commands apply them, then this question is approved like any yes.
	 * The change is then announced, so every question still open is re-checked against it.
	 */
	const applyPermissionAnswer = (answer: PermissionAnswer, noDecision: PermissionDecision) => {
		if (answer.kind === 'reject') {
			resolvePermission(noDecision)
			return
		}
		// A rule the person emptied remembers nothing: the yes is for this once.
		const remembers = answer.kind === 'approve-rule' && (answer.allows?.length ?? 0) > 0
		if (answer.kind === 'approve-edits') applyPermissionMode('accept-edits', false)
		else if (answer.kind === 'approve-auto') applyPermissionMode('classify', false)
		else if (remembers && answer.allows) {
			const notice = session?.allowForSession?.(answer.allows)
			if (notice) pushMessage('system', notice)
		}
		resolvePermission({ kind: 'approve' })
		// Only what was remembered answers the other questions.
		if (remembers) rulesChanged(answer.allows?.filter(gateTakes))
	}
	/**
	 * A click on an answer row is the digit on it: an approval waits out the same settle window, and a
	 * refusal never waits. Not while the person is typing why they refuse.
	 */
	const clickPermissionAnswer = (index: number) => {
		if (!permissionResolveRef.current || permissionReasonRef.current !== null || !permission) return
		const answer = permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission))[
			index
		]
		if (!answer) return
		if (
			answer.kind !== 'reject' &&
			!approvalIsDeliberate(permissionOpenedAtRef.current, Date.now())
		)
			return
		setPermissionChoice(index as PermissionChoice)
		applyPermissionAnswer(answer, plainNo(endsTurnOnNo(permission)))
	}

	const { sideChatActive } = useAppKeys({
		sidePane,
		ctx,
		setCtx,
		ctxRef,
		clipboard,
		terminal,
		fullscreenControl,
		fullscreenSearching,
		rightPaste,
		setMessages,
		setTranscriptScreen,
		readingScreen,
		scrollOpen,
		palDefinitionRef,
		state,
		phase,
		setPhase,
		startupInputRef,
		setStartupWaiting,
		session,
		permission,
		permissionReviewOffsetRef,
		permissionDetailsOpenRef,
		setPermissionDetailsOpen,
		setPermissionReviewOffset,
		permissionChoiceRef,
		setPermissionChoice,
		effortScopeRef,
		hypermodeRef,
		wakeLedgerRef,
		setJobSnapshot,
		backgroundJobs,
		timerSnapshot,
		setTimerSnapshot,
		shellRunRef,
		composerTakesEscapeRef,
		composerShortcutsOpenRef,
		setChecklistExpanded,
		setChecklistPinned,
		checklistOpenRef,
		settleAllRef,
		enqueueQueued,
		resumeQuery,
		setResumeQuery,
		resumeRenaming,
		setResumeRenaming,
		renamingRowRef,
		setResumeNotice,
		resumeList,
		resumeDeletingRef,
		setResumeDeleting,
		selectedResumeRef,
		setSelectedResume,
		setEditList,
		rewindRef,
		rewindGenRef,
		setRewindView,
		editCommittedRef,
		copyPicker,
		copyPickerRef,
		copyPickerCommittedRef,
		selectedCopyRef,
		setSelectedCopy,
		setCopyPicker,
		skillsManagerRef,
		setSkillsManager,
		pluginScreenRef,
		setPluginScreen,
		scheduleScreenRef,
		setScheduleScreen,
		providerSetup,
		choicePicker,
		choicePickerRef,
		setChoiceQuery,
		choiceQueryRef,
		choicePickerCommittedRef,
		selectedChoiceRef,
		setSelectedChoice,
		setChoicePicker,
		textPrompt,
		textPromptRef,
		setSessionWarnings,
		sessionWarningsRef,
		presetHostRef,
		configHostRef,
		configRowsRef,
		configParentRef,
		configReturnRef,
		keymapHostRef,
		hooksHostRef,
		accountLoginRef,
		sideChat,
		setComposerDraft,
		composerHasDraft,
		composerShell,
		composerSearchingRef,
		vimOwnsEscapeRef,
		handoffParkRef,
		setHandoffPark,
		limitHitsRef,
		autoResumeAttemptRef,
		limitTriesRef,
		signInAutoResumesRef,
		pausedTurnMayBeWaitingRef,
		selfMendingPauseRowRef,
		composerDraftTokenRef,
		cardGate,
		subagentsRef,
		workflowRunsRef,
		agentSurface,
		teamFoldedRef,
		railFocusRef,
		shellCountRef,
		setRailFocus,
		setDismissedAgents,
		railRowsRef,
		railWorkflowsRef,
		railJustFocusedRef,
		railChordRef,
		teamSnapRef,
		setTeamStopAsked,
		teamStopArmedRef,
		teamStopTimerRef,
		viewingAgentRef,
		viewRailRowsRef,
		setViewNotice,
		jobSurface,
		jobSurfaceRef,
		jobSurfaceCommittedRef,
		setJobSurface,
		agentSurfaceRef,
		agentSurfaceCommittedRef,
		setAgentSurface,
		openBackgroundTasks,
		activateRailRow,
		reviewChoiceInFlightRef,
		abortRef,
		admissionRef,
		pendingModelSwitchRef,
		lastKeyAtRef,
		previousSessionRef,
		permissionResolveRef,
		permissionRuleRef,
		setPermissionRule,
		permissionReasonRef,
		setPermissionReason,
		stoppedAtPromptRef,
		permissionOpenedAtRef,
		trustShownAtRef,
		scheduleRef,
		saveSkillPrompt,
		saveSkillPromptRef,
		planPrompt,
		planPromptRef,
		scheduleReviewPrompt,
		scheduleReviewPromptRef,
		questionDialog,
		questionDialogRef,
		aside,
		boxContentRef,
		exitWithSummary,
		notices,
		disarmExit,
		clearComposerRef,
		armExit,
		conversationGenRef,
		hasUnsettledTurn,
		externalEditorRequest,
		resumeCommittedRef,
		resetTranscript,
		printLiveRowsBeforeClear,
		pushMessage,
		requestStopAllAgents,
		takeAllPendingIntoBox,
		saveFooterItems,
		cyclePermissionMode,
		runPluginEffect,
		scheduleModelName,
		closeScheduleScreen,
		runScheduleScreen,
		applyChoiceSelection,
		trustListNotice,
		entryShownAtRef,
		entriesAnsweredRef,
		sendCopyRequest,
		answerEntry,
		acceptTrust,
		abandonActiveTurn,
		resumeActiveTurn,
		continueSpentAllowance,
		toggleResumeScope,
		toggleResumeOrder,
		moves,
		permissionAnswerOptions,
		resolvePermission,
		interruptTurn,
		interruptWithRow,
		resumeConversation,
		restoreArchivedConversation,
		recordDecisionAnswer,
		runRewindChoice,
		accountActionsRef,
		composerHasDraftRef,
		applyPermissionAnswer,
	})

	// Background is left natural — we inherit the terminal's own background
	// and only theme the foreground. Forcing
	// a filled bg left mismatched patches around bordered areas, so we don't.
	const teamRail: TeamRail | undefined = teamRailOf(
		teamSnap,
		subagents,
		railNow,
		teamIdleOpen,
		pinnedViewId,
	)
	// The folded row goes back once no teammate is idle.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only the team's members move this.
	useEffect(() => {
		if (teamIdleOpen && !teamSnap.members.some((member) => member.state === 'idle'))
			setTeamIdleOpen(false)
	}, [teamSnap.members])
	const liveSubagents = railAgents(subagents, railNow, dismissedAgents, pinnedViewId, teamRail)
	railRowsRef.current = liveSubagents
	teamFoldedRef.current = teamRail?.plan.folded ?? 0
	const liveWorkflows = railWorkflows(subagents, railNow, dismissedAgents, workflowRuns, {
		hypermode,
		...(ctxRef.current.workflow?.sizeGuideline !== undefined
			? { guideline: ctxRef.current.workflow.sizeGuideline }
			: {}),
		...(ctxRef.current.workflow?.sizeWarningTokens !== undefined
			? { sizeWarningTokens: ctxRef.current.workflow.sizeWarningTokens }
			: {}),
		env: process.env,
	})
	// A run that turns large gets one quiet line, once, saying how to stop it.
	// Nothing is stopped for it.
	const largeRunsToldRef = useRef<Set<string>>(new Set())
	const largeRunKey = liveWorkflows
		.filter((flow) => flow.large && flow.runId !== undefined)
		.map((flow) => flow.runId)
		.join(',')
	// biome-ignore lint/correctness/useExhaustiveDependencies: `largeRunKey` names the runs that are large now; the rows are read when it moves.
	useEffect(() => {
		for (const flow of railWorkflowsRef.current) {
			if (!flow.large || !flow.largeWhy || flow.runId === undefined) continue
			if (largeRunsToldRef.current.has(flow.runId)) continue
			largeRunsToldRef.current.add(flow.runId)
			pushSystem('notice', largeRunNotice(flow.name, flow.largeWhy))
		}
	}, [largeRunKey, pushSystem])
	// While any run is large, the status area keeps a quiet warning; it goes with the last such run.
	const anyLargeRun = liveWorkflows.some((flow) => flow.large)
	useEffect(() => {
		if (anyLargeRun)
			addNotice({
				key: LARGE_WORKFLOW_NOTICE_KEY,
				text: LARGE_WORKFLOW_STATUS_NOTICE,
				tone: 'warn',
				priority: 'medium',
				timeoutMs: LARGE_WORKFLOW_NOTICE_MS,
			})
		else removeNotice(LARGE_WORKFLOW_NOTICE_KEY)
	}, [anyLargeRun, addNotice, removeNotice])

	return appScreen({
		fullscreen,
		onOpenWorkspaces,
		examplePrompts,
		pictures,
		queuedHintCount,
		trustedCwdRef,
		ctx,
		imageReadPolicy,
		stdout,
		terminal,
		fullscreenOn,
		fullscreenControl,
		fullscreenSearching,
		setFullscreenSearching,
		clipboardPasteRef,
		rightPaste,
		copyFullscreenSelection,
		fullscreenBlank,
		hyperlinks,
		messages,
		rawOutput,
		transcriptScreen,
		setTranscriptScreen,
		resumePreview,
		setResumePreview,
		diffScreen,
		setDiffScreen,
		readingScreen,
		scrollOpen,
		setScrollOpen,
		palDefinitionRef,
		history,
		setHistory,
		composerHistory,
		state,
		phase,
		setPhase,
		startupExplained,
		startStage,
		startupWaiting,
		startingUp,
		session,
		transcriptOwned,
		historyHeld,
		currentProvider,
		keyEntryFor,
		pickerInitialView,
		setPickerInitialView,
		pickerDetected,
		setPickerDetected,
		pickerSelectionKind,
		setPickerSelectionKind,
		unsavedProviders,
		menuDetected,
		autoActive,
		pickerNotice,
		setPickerNotice,
		pickerSignIn,
		permission,
		permissionReviewOffset,
		permissionDetailsOpen,
		permissionChoice,
		permissionMode,
		reasoningEffort,
		hypermode,
		hypermodeActivation,
		fastMode,
		userCommands,
		commandUses,
		mentionCandidates,
		mentionSources,
		exampleFile,
		exampleSeedRef,
		backgroundJobs,
		timerSnapshot,
		sandboxShell,
		offeredCommands,
		composerTakesEscapeRef,
		composerShortcutsOpenRef,
		composerQuestionMarkRef,
		shellRunning,
		thinking,
		thinkingEpoch,
		providerWaitNotice,
		turnTokens,
		activeTools,
		tasks,
		resetKey,
		queued,
		queuePause,
		pendingSteers,
		compacting,
		computerRun,
		computerPause,
		summarising,
		resumeQuery,
		resumeScope,
		resumeOrder,
		resumeRenaming,
		resumeNotice,
		resumeSearch,
		resumeList,
		resumeMatchLines,
		resumeDeleting,
		selectedResume,
		rewind,
		copyPicker,
		selectedCopy,
		skillsManager,
		pluginScreen,
		scheduleScreen,
		providerSetup,
		setProviderSetup,
		choicePicker,
		choiceQuery,
		selectedChoice,
		textPrompt,
		sessionWarnings,
		accountLists,
		sideChat,
		sideChatRef,
		closeSideChat,
		composerDraft,
		setComposerDraft,
		composerHasDraft,
		setComposerHasDraft,
		composerBoxRef,
		composerShell,
		onShellModeChange,
		editorMode,
		vimIndicator,
		setVimIndicator,
		setComposerSearching,
		handoffPark,
		inputHeldRef,
		inputHeld,
		setInputHeld,
		sideInputHeldRef,
		sideInputHeld,
		setSideInputHeld,
		cardsHeld,
		subagents,
		workflowRuns,
		workflowRunsRef,
		bgNow,
		narration,
		agentSurface,
		railFocus,
		railWorkflowsRef,
		teamSnap,
		teamStopAsked,
		viewingAgentRef,
		viewRailRowsRef,
		viewNotice,
		railHasRows,
		jobSurface,
		jobClock,
		enterAgentRail,
		focusAgentRail,
		activateRailRow,
		abortRef,
		pendingModelSwitchRef,
		openMention,
		listPaths,
		permissionRule,
		permissionReason,
		permissionCount,
		trustGrants,
		joinRequestCount,
		scopeRef,
		attachmentFloor,
		scheduleRef,
		saveSkillPrompt,
		planPrompt,
		scheduleReviewPrompt,
		questionDialog,
		aside,
		secret,
		onDraftContent,
		stoppedByExit,
		exitHint,
		notices,
		showPointerNote,
		fullscreenLinks,
		sidePane,
		clearComposerRef,
		goalActivation,
		goalStatus,
		hostOpenedRef,
		setHostOpened,
		conversationMutationRef,
		conversationMutation,
		externalEditorRequest,
		exportingRef,
		goalCommandInFlightRef,
		requestExternalEditor,
		pushMessage,
		requestStopAllAgents,
		closingWaitRef,
		recallQueuedPrompt,
		takeAllPending,
		composerTriggerSettings,
		composerTriggerRegistry,
		composerTriggersOn,
		spinnerTip,
		skillCreatorAvailable,
		toggleThinking,
		stepReasoningEffort,
		cyclePermissionMode,
		toolServerNames,
		scheduleModelName,
		copySignIn,
		startLoginFromPicker,
		finishLoginFromPicker,
		trustListNotice,
		entryReview,
		configNotice,
		finalized,
		runningShellCount,
		runningMonitorCount,
		prStatus,
		extensionMarks,
		statusItems,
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
		slashCtx,
		moves,
		autoAnswerAvailable,
		interruptTurn,
		sendPendingNow,
		backgroundRunningCommand,
		configRowsNow,
		submitTextPrompt,
		cancelTextPrompt,
		openPromptEditor,
		keepQuestionWords,
		finishQuestionDialog,
		loadModelArguments,
		handleSubmitRef,
		handleSubmit,
		promptSuggestion,
		updateNotice,
		handleTypedCredential,
		handlePickerSubmit,
		handlePickerAuto,
		handlePickerCancel,
		clickPermissionAnswer,
		sideChatActive,
		teamRail,
		liveSubagents,
		liveWorkflows,
	})
}
