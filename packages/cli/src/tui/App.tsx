import {
	answerFolderEntries,
	approveEntriesOnTrust,
	folderEntryTitle,
	readFolderEntries,
	waitingEntriesMessage,
} from '../config/folder-entries.js'
import {
	ConfigLoadError,
	loadConfigWithProvenance,
	pendingProjectMcpServers,
	waitsForApproval,
} from '../config/load.js'
import { DEFAULT_SHOW_TURN_DURATION } from '../config/turn-duration-default.js'
import {
	type TurnGuardKey,
	type TurnGuards,
	ranMs,
	resolveTurnGuards,
} from '../config/turn-guards.js'
import { TURN_LIMIT_FIELDS, turnLimitCommands } from './turn-limits-settings.js'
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

import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import {
	type Account,
	type BackgroundJob,
	type BackgroundJobOutput,
	CompactionRefusedError,
	type CostInfo,
	DiskMessageFeedbackStore,
	HostCommandRegistry,
	MONITOR_TOOL_NAME,
	type MemoryType,
	type Message,
	type MessageAttachment,
	type MessageId,
	type PeerAgentNode,
	type PluginModelSwitchInfo,
	type PushNotificationOutcome,
	type ReasoningEffort,
	type RuntimeContextMessageKind,
	type RuntimeContextOrigin,
	SKILL_TOOL_NAME,
	type SessionGoal,
	SessionGoalActivation,
	type SessionId,
	type SessionTimer,
	TurnCancelled,
	type TurnId,
	type TurnOutcome,
	type WakeBudget,
	asSessionId,
	createAssistantMessage,
	createPushNotificationTool,
	createRuntimeContextMessage,
	createUserMessage,
	formatJobExitNotice,
	generateSessionId,
	generateTurnId,
	isCompactionMessage,
	kernelHostCommands,
	newPasteNonce,
	parseAccountId,
	resolveTriggerThreshold,
	resolveWorkflowLimits,
	turnContextEntries,
	turnsReplacedByEdits,
	wakeBudgetFromEnv,
} from '@namzu/sdk'
import {
	Box,
	type DOMElement,
	Text,
	measureElement,
	useApp,
	useInput,
	useStdout,
	useWindowSize,
} from 'ink'
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import {
	type PeersAction,
	describeAction,
	peersActions,
	renderPeersScreen,
} from '../integrations/network/format.js'
import { networkSettings } from '../integrations/network/policy.js'
import { type NetworkRuntime, createNetworkRuntime } from '../integrations/network/runtime.js'
import { formatSessionList, rowsFromLocalList } from '../integrations/network/session-list.js'
import {
	type LivePeers,
	buildPeerTools,
	openLivePeers,
	peerMailLabel,
	peerMailMessage,
} from '../integrations/peers/runtime.js'
import { resetAdoptedClaudeSession } from '../integrations/providers/claude-session-pick.js'
import { discoverProviders, findDetected } from '../integrations/providers/discover.js'
import { wordsOf } from '../integrations/sessions/person-words.js'
import {
	BackgroundJobsPanel,
	backgroundJobOutputPageSize,
	backgroundJobsPageSize,
	maxBackgroundJobTailOffset,
} from './BackgroundJobsPanel.js'
import type { DiffScreen, DiffSource } from './DiffScreen.js'
import { ProviderSetup } from './ProviderSetup.js'
import { TranscriptScreen } from './TranscriptScreen.js'
import {
	awayBackgroundNote,
	finishedSince,
	listedBackgroundRows,
	listedJobs,
	nextEvictionAt,
	runningBackgroundBreakdown,
	totalRunning,
} from './background-eviction.js'
import { isRowRunning } from './background-view.js'
import { DetailedScreen } from './fullscreen/DetailedScreen.js'
import { CLEAR_SCREEN, createResizeSettler } from './resize-settle.js'
import { type SetupWatch, openSetupConversation, watchSetup } from './setup-chat-watch.js'
import { transcriptPlainText } from './transcript-screen.js'

import {
	pinTrustedProjectPath,
	refreshTrustedProjectContext,
	resolveTrustedProjectContext,
} from '../config/trusted-project-context.js'
import { visibleProjectInstructionPath } from '../context/project-path.js'
import {
	OPERATOR_SHELL_SOURCE,
	fileAttachmentCount,
	fileAttachmentSource,
	isModelOnlyContext,
	isOperatorShellMessage,
	runtimeContextRowLabel,
} from '../context/runtime-message.js'
import { claimPalConversation, listPalConversations } from '../pals/conversations.js'
import type { Pal } from '../pals/store.js'
import {
	tuiPalDefinition,
	tuiPalEnvironment,
	tuiPalOwner,
	tuiPalPreferences,
} from '../pals/tui-session.js'
import type { PlanApprovalAnswer, PlanApprovalRequest } from '../plan/approval.js'
import {
	leavePlanHandoverNote,
	preparePlanHandover,
	readPlanHandoverNotes,
} from '../plan/handover.js'
import { readPlan } from '../plan/plan-file.js'

import { localView } from '../commands/desktop-host-decision.js'
import { resolveComposerTriggers, withWorkflowKeywordSwitch } from '../config/composer-triggers.js'
import type { DecisionConfig, SkillOverride } from '../config/schema.js'
import {
	HOSTS,
	capabilityOptionsFromConfig,
	hypermodeRefusal,
	toolOptionsFromConfig,
	waitOptionsFromHost,
} from '../config/session-options.js'
import { setUserConfigValue } from '../config/user-config.js'
import { messageTimeNote, previousSentAt } from '../context/message-time.js'
import {
	accountForProvider,
	accountOfPreferences,
	bindAccount,
	conversationAccount,
	findAccountByName,
	isDefaultAccountId,
} from '../integrations/accounts/binding.js'
import { loginAddressIn, runCodexLogin } from '../integrations/accounts/codex-login.js'
import { hostAccountFacts } from '../integrations/accounts/host-facts.js'
import { openCliAccounts, storedAccountSignedIn } from '../integrations/accounts/open.js'
import { accountProductName, accountState } from '../integrations/accounts/rows.js'
import { startAutoUpdate } from '../integrations/auto-update/start.js'
import {
	type ClipboardCopier,
	type CopyHost,
	bypassKey,
	createClipboardCopier,
	describeCopy,
} from '../integrations/clipboard/copy.js'
import { claimSetupPrompt } from '../integrations/computer-use/setup-prompt.js'
import { credentialBackendId } from '../integrations/credentials/mode.js'
import {
	connectionToBlock,
	decisionStatusLine,
	readBoundDecisionKey,
	readComputerUseOffer,
	readConnection,
	readOffer,
	readUserDecisionSetting,
	recordComputerUseOffer,
	recordOffer,
	shouldOfferComputerUseDecision,
	shouldOfferDecisionSetup,
} from '../integrations/decision/connection.js'
import {
	type RunProgram,
	createPullReporter,
	discoverLocalServers,
	pullOllamaModel,
} from '../integrations/decision/local-setup.js'
import {
	type MachineDeps,
	describeMachine,
	detectMachine,
	machineDataDir,
	machineProfile,
} from '../integrations/decision/machine-profile.js'
import { maybeCreateDecisionModel } from '../integrations/decision/model.js'
import { notifyWorthyQuestion } from '../integrations/decision/notify.js'
import { findOpenAiKey, keyReuseNotice } from '../integrations/decision/openai.js'
import {
	type OpenRouterDecisionModel,
	decisionModelOptions,
	fetchDecisionModels,
	findOpenRouterKey,
	isValidDecisionModelId,
	openRouterKeyNotice,
} from '../integrations/decision/openrouter.js'
import {
	type DecisionPoints,
	createDecisionPoints,
	verdictOf,
} from '../integrations/decision/points.js'
import { connectsWithoutAsking, planDecisionRoute } from '../integrations/decision/route-order.js'
import {
	type SetupReadView,
	buildSetupStart,
	declinedLocalModel,
	setupReadView,
	setupRecipeFor,
} from '../integrations/decision/setup-chat.js'
import {
	type ConnectionTestDeps,
	type SetupDraft,
	decisionPrivacyNote,
	draftToConnection,
	listAzureDeployments,
	saveConnection,
	testDecisionConnection,
	warmDecisionConnection,
} from '../integrations/decision/setup.js'
import { skillProposalStands } from '../integrations/decision/skill.js'
import {
	type SubscriptionRouteId as DecisionSubscriptionRoute,
	noDecisionSubscriptionReason,
	resetSharedSubscriptionRoutes,
	signedInDecisionSubscriptions,
} from '../integrations/decision/subscription.js'
import {
	type PullRequestFilter,
	type PullRequestLink,
	pullRequestOfShellCall,
} from '../integrations/github/pull-request.js'
import {
	type QuestionGate,
	createQuestionGate,
} from '../integrations/learning/generator-trigger.js'
import { noteLimitsSignIn } from '../integrations/limits/sources.js'
import { entryId, watchProjectMcpApprovals } from '../integrations/mcp/live-project-approval.js'
import { mcpPersonCommand } from '../integrations/mcp/person-commands.js'
import {
	approveShownMcpServers,
	pendingServersMessage,
} from '../integrations/mcp/project-approval.js'
import { TURNED_OFF_WORDS, readMcpSwitches } from '../integrations/mcp/switch.js'
import { mergeOrigins } from '../integrations/monitors/inbox.js'
import { playMoment, soundFor } from '../integrations/notifications/sound.js'
import {
	type TerminalNotification,
	agentNotificationEnabled,
	terminalNotificationEnabled,
	writeAgentTerminalNotification,
	writeTerminalNotification,
} from '../integrations/notifications/terminal.js'
import {
	PROGRESS_LOOK_MIN_GAP_MS,
	PROGRESS_LOOK_MS,
	describePendingWorkflowNotices,
} from '../integrations/outstanding/progress-notices.js'
import { canSelectModel, hasApiCredential } from '../integrations/providers/access.js'
import { readCodexCredentialFile } from '../integrations/providers/harness-credentials.js'
import {
	type ApiKeyLogoutTarget,
	type CodexBrowserLogin,
	type CodexDeviceLogin,
	type CodexDeviceLoginOutcome,
	type DetectedProvider,
	type LoginOutcome,
	PROVIDER_REGISTRY,
	type Preferences,
	type ProviderChoice,
	type ProviderId,
	type SubscriptionLogin,
	type SubscriptionProviderId,
	apiKeysPath,
	automaticChoice,
	automaticKind,
	beginCodexBrowserLogin,
	beginCodexDeviceLogin,
	beginSubscriptionLogin,
	browserReturnsHere,
	clearAllStoredApiKeys,
	clearAllStoredCredentials,
	clearStoredApiKey,
	clearStoredCodexCredential,
	clearStoredGeminiApiKey as clearStoredGoogleApiKey,
	clearStoredM365Credential,
	clearStoredSubscriptionCredential,
	credentialsPath,
	describeAutomaticChoice,
	googleApiKeyPath,
	isApiKeyLogoutTarget,
	listStoredApiKeyProviders,
	m365CredentialPath,
	parsePastedInput,
	primaryProvider,
	readPreferences,
	readStoredApiKey,
	readStoredCodexCredential,
	readStoredGeminiApiKey as readStoredGoogleApiKey,
	readStoredM365Credential,
	readStoredSubscriptionCredential,
	signedInSubscriptionProviders,
	writePreferences,
} from '../integrations/providers/index.js'
import { storageOffSentence } from '../integrations/providers/store-failure.js'
import { createTitleAttempts, generateTitle } from '../integrations/sessions/ai-title.js'
import { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import { deleteConversationForGood } from '../integrations/sessions/delete.js'
import {
	chipTypedPastes,
	displayConversationTitle,
	displayTitleFor,
	ownWordsOfConversation,
	typedTextOf,
} from '../integrations/sessions/display-title.js'
import { journalOf } from '../integrations/sessions/journal-trail.js'
import {
	claimShellRecord,
	keepShellRecordWaiting,
	lastSentAt,
	newShellRecordId,
	passedShellRecordsNote,
	settleShellRecord,
	shellRecordPassed,
	shellRecordWaits,
	sortShellRecords,
	writeShellRecord,
} from '../integrations/sessions/pending-shell.js'
import { generatePromptSuggestion } from '../integrations/sessions/prompt-suggestion.js'
import { generateRecap } from '../integrations/sessions/recap.js'
import { savedPermissionMode } from '../integrations/sessions/saved-mode.js'
import {
	SideChat,
	type SideChatState,
	askSideQuestion,
} from '../integrations/sessions/side-question.js'
import {
	type CliSessions,
	ConversationIndexRefreshError,
	type RecentConversation,
	activeConversationTurn,
	archiveConversation,
	closableProviderPause,
	conversationLogPath,
	discardConversation,
	forkConversation,
	forkConversationBeforeUser,
	linkConversationToPullRequest,
	listArchived,
	listOtherFolders,
	listRecent,
	loadConversation,
	loadResumableConversation,
	openSessions,
	readConversationRecords,
	recordAccountBound,
	recordGeneratedTitle,
	recordPermissionMode,
	requireWritableConversation,
	setTitle,
	startConversation,
	titleOf,
	titlesOf,
	unansweredReviewPark,
	unarchiveConversation,
} from '../integrations/sessions/store.js'
import {
	conversationMarkdown,
	writeConversationExport,
} from '../integrations/sessions/transcript-export.js'
import { holdWorking, workingHere } from '../integrations/sessions/working.js'
import type { SideModel } from '../integrations/small-model/side-model.js'
import { readSessionTreeCost } from '../integrations/spend/session-cost.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { namzuHomePath } from '../integrations/state/home.js'
import {
	DEFAULT_AGENT_WORKFLOW,
	type SubagentActivity,
	type SubagentNarrationLine,
} from '../integrations/subagents/activity.js'
import { NARRATION_TOOL_NAME } from '../integrations/subagents/runtime.js'
import { savedThreadViews, threadsControllerFor } from '../integrations/threads/controller.js'
import { fileThreadStore, threadsFileFor } from '../integrations/threads/store.js'
import { readFolderGrants } from '../integrations/trust/folder-grants.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import {
	isTrusted,
	startNewTrustList,
	trustDir,
	trustListProblem,
} from '../integrations/trust/store.js'
import { completionNotice } from '../integrations/workflows/notice.js'
import { resumeCallText } from '../integrations/workflows/resume.js'
import {
	LARGE_WORKFLOW_NOTICE_KEY,
	LARGE_WORKFLOW_NOTICE_MS,
	LARGE_WORKFLOW_STATUS_NOTICE,
	largeRunNotice,
	sizeGuidelineLabel,
} from '../integrations/workflows/size.js'
import {
	type WorkflowRunView,
	countAgents,
	isWorkflowRunAgent,
	runTokens,
} from '../integrations/workflows/view.js'
import { openWorktreeHookRuntime } from '../integrations/worktrees/hook-host.js'
import { openManagedWorktrees, worktreeOpenHint } from '../integrations/worktrees/managed.js'
import {
	DELETE_ALL,
	DELETE_ALL_RECORDED,
	type ManagedMemory,
	RECALLED_MEMORY_KEY,
	deleteAllLine,
	deleteOutcomeLine,
	deleteRecordedLine,
	historyHoldsAnyMemory,
	listMatches,
	matchMemories,
	memoryDescription,
	memoryLabel,
	memoryListChoices,
	recordedMemories,
	renderMemoryDetail,
	restoreOutcomeLine,
} from '../memory/manage.js'
import {
	renderMemoryReport,
	renderMemorySaveResult,
	renderNoteNotSaved,
	renderStoredMemorySection,
	renderTypedNoteResult,
	renderWaitingClaims,
} from '../memory/presentation.js'
import { appendMemoryWithStatus, readMemory } from '../memory/store.js'
import { autoTallyLine } from '../permissions/auto-classifier.js'
import {
	AUTO_MODE_DEFAULT_NOTICE_BODY,
	AUTO_MODE_DEFAULT_NOTICE_TITLE,
	BYPASS_CONSENT_BODY,
	BYPASS_CONSENT_TITLE,
	acknowledgeBypass,
	hasAcknowledgedBypass,
	hasSeenAutoModeDefaultNotice,
	markAutoModeDefaultNoticeSeen,
} from '../permissions/consent.js'
import { unaskedUnderFullAccess } from '../permissions/full-access.js'
import { createImageReadPolicy, readRefusal } from '../permissions/image-read.js'
import { defaultStartMode } from '../permissions/launch.js'
import {
	type ModeAvailability,
	type PermissionMode,
	autoAvailable as autoModeAvailable,
	nextCycleMode,
	permissionModeDescription,
	permissionModeLabel,
} from '../permissions/mode.js'
import { sandboxRunsShellUnasked } from '../permissions/sandbox-shell.js'
import { type SessionAllow, allowsFor, sameAllow } from '../permissions/session-allow.js'
import { TERMINAL_CONNECTION_WAIT } from '../provider-retry.js'
import { resolveProgressNudge } from '../reminders/progress-nudge.js'
import { type RoundGateFacts, admissionBlocked } from '../rounds/gates.js'
import { admitGoalRound } from '../rounds/goal-admission.js'
import {
	approveGatesCommand,
	goalApprovalRefusedForModel,
	goalGateShortKey,
	isGoalApproveGatesLine,
	isGoalGateListApproved,
} from '../rounds/goal-gate-approval.js'
import { goalDefaults, goalSpentSentence, recordGoalRound } from '../rounds/goal-guards.js'
import { RoundQueue } from '../rounds/queue.js'
import { RunningWorkHold } from '../rounds/running-work-hold.js'
import {
	type QueuePause,
	type QueuePauseOutcome,
	type ActiveTurnInbox as RoundActiveTurnInbox,
	type HandoffPark as RoundHandoffPark,
	type HumanQueuedPrompt as RoundHumanQueuedPrompt,
	type LiveInput as RoundLiveInput,
	type QueuedPrompt as RoundQueuedPrompt,
	humanPromptLabel,
	humanPromptMeta,
	isRecallableHumanPrompt,
	mergeUndeliveredLiveInput,
} from '../rounds/types.js'
import {
	EMPTY_WAKE_SNAPSHOT,
	ORPHAN_NOTICE_PREFIX,
	WakeLedger,
	type WakeSnapshot,
	jobList,
} from '../rounds/wake-ledger.js'
import { schedulePaths } from '../schedule/paths.js'
import { localSkillOverrideKeys, saveSkillOverrides } from '../skills/overrides.js'
import {
	SKILL_CREATOR_SKILL,
	type SaveSkillAnswer,
	type SaveSkillRequest,
	buildSaveSkillTool,
	learnSkillPrompt,
	newSkillPrompt,
} from '../skills/save.js'
import {
	NO_SKILLS_FOUND,
	composeSkillsPrompt,
	discoverSkills,
	loadSkillBody,
	renderSkillRoster,
} from '../skills/store.js'
import { loadTypedCommand } from '../skills/typed-command-load.js'
import { readSkillUsage, recordSkillUse } from '../skills/usage.js'
import { hooksOf } from '../skills/use-hooks.js'
import { withMcpSkillCommands } from '../user-commands/mcp-skill-commands.js'
import { type UserCommand, discoverUserCommands } from '../user-commands/store.js'
import {
	AGENT_RAIL_WINDOW,
	AgentCockpit,
	type AgentCockpitFocus,
	AgentNarrationBand,
	AgentTaskPanel,
	AgentTranscript,
	AgentView,
	type RailWorkflow,
	type TeamRail,
	agentCockpitIsWide,
	agentPhasePageSize,
	agentPickerPageSize,
	agentTranscriptPageSize,
	agentViewPageRows,
	agentWorkflowPageSize,
	agentWorkflows,
	cockpitEntryFocus,
	maxAgentTranscriptTailOffset,
	maxAgentViewTailOffset,
	railActionFor,
	railAgents,
	railHint,
	railNextEviction,
	railShowsMain,
	railStep,
	railTypedText,
	railWorkflowActionFor,
	railWorkflows,
	runRailWorkflow,
	settledWorkflows,
	teamRailOf,
	workflowDetailHeight,
} from './AgentExplorer.js'
import { BackgroundAgentRows } from './BackgroundAgentRows.js'
import { BrandHeader } from './BrandHeader.js'
import { ChoicePicker, type ChoicePickerOption } from './ChoicePicker.js'
import {
	Composer,
	type ComposerDraft,
	type ComposerSubmitMode,
	type ComposerTriggerSettings,
	type SubmitMeta,
	type VimIndicator,
	suggestionWindowSize,
} from './Composer.js'
import { ComposerFrame } from './ComposerFrame.js'
import { CopyPicker } from './CopyPicker.js'
import { EffortSlider, effortSliderLayout } from './EffortSlider.js'
import { EntryReview } from './EntryReview.js'
import { ExtensionIndicatorRow } from './ExtensionIndicatorRow.js'
import { type ActiveTool, LiveActivity, formatElapsed } from './LiveActivity.js'
import { PendingInputPanel, pendingInputPanelRows } from './PendingInputPanel.js'
import {
	type PermissionAnswer,
	type PermissionChoice,
	PermissionOverlay,
	permissionAnswers,
	permissionReviewSource,
} from './PermissionOverlay.js'
import { Picker } from './Picker.js'
import { PlanApprovalOverlay } from './PlanApprovalOverlay.js'
import { PluginScreen, maxScroll as pluginScreenMaxScroll } from './PluginScreen.js'
import { QuestionDialog } from './QuestionDialog.js'
import { ResumePicker } from './ResumePicker.js'
import { RewindPicker } from './RewindPicker.js'
import { SaveSkillOverlay } from './SaveSkillOverlay.js'
import {
	type ScheduleReviewAnswer,
	ScheduleReviewOverlay,
	type ScheduleReviewRequest,
} from './ScheduleReviewOverlay.js'
import { ScheduleScreen, scheduleScreenBounds } from './ScheduleScreen.js'
import { SkillsManager } from './SkillsManager.js'
import { StatusBar } from './StatusBar.js'
import { TaskList, type TaskListItem, taskListRows } from './TaskList.js'
import { TextPrompt } from './TextPrompt.js'
import { ThemeSample } from './ThemeSample.js'
import { Transcript, messageCollapses } from './Transcript.js'
import { TranscriptScrollView } from './TranscriptScrollView.js'
import {
	TrustPrompt,
	shownFolderEntries,
	shownToolServers,
	unreadableTrustListNotice,
} from './TrustPrompt.js'
import { ViewportBound } from './ViewportBound.js'
import {
	ACCOUNT_PICKER_HINTS,
	ADD_ACCOUNT_VALUE,
	type AccountWizard,
	type AddKind,
	CONTINUE_WITH_ANOTHER_ACCOUNT,
	accountProblem,
	addKindPicker,
	advanceWizard,
	apiKeyProviderPicker,
	buildAccountPicker,
	promptFor,
	startApiKeyWizard,
	wizardProvider,
} from './account-flow.js'
import {
	stopAllRow,
	stopAllStep,
	stoppableBackgroundAgents,
	workStoppedByExit,
} from './agent-stop-all.js'
import {
	type BackgroundRunningCounts,
	childMessageNotice,
	childMessageRow,
	failureReason,
	settleLine,
	workflowAgentProgress,
	workflowNotice,
} from './agent-transcript-rows.js'
import {
	type AgentEvent,
	type AgentSession,
	type PermissionDecision,
	type PermissionFn,
	type PermissionRequest,
	type QuestionAnswer,
	type QuestionFn,
	type ScreenPermissionFn,
	type ScreenPermissionRequest,
	type SendOptions,
	type SessionScope,
	type UserQuestion,
	builtinToolPresenter,
	createAgentSession,
	credentialGap,
	describeProviderModels,
	probeAgentSession,
} from './agent.js'
import {
	CALL_BLOCK_EXTRA_ROWS,
	backgroundWaitLine,
	callBlockExtraRows,
	isRunning,
	liveGroups,
	pendingBackgroundAgents,
	stoppedByUserNote,
} from './background-agents.js'
import {
	describeCapabilityNotice,
	describeHistoryRepairNotice,
	describeTranscriptWrites,
	withDebugDetail,
} from './capability-notice.js'
import {
	choicePickerWindowSize,
	filterChoiceOptions,
	moveChoiceSelection,
} from './choice-selection.js'
import { builtinCommandCatalogue } from './command-catalogue.js'
import type { CommandToolHost } from './command-tool.js'
import { keepRecentRows } from './compact-transcript.js'
import {
	COMPACTED_HINT,
	COMPACTING_LABEL,
	COMPACT_ABOVE_TEXT,
	COMPACT_NOT_SAVED_TEXT,
	COMPACT_RESULT_HINT,
	NOTHING_TO_COMPACT_TEXT,
	compactResultLine,
	compactionSummaryLines,
	estimateHistoryTokens,
} from './compaction-rows.js'
import { type ComputerRunState, computerRunLabel } from './computer-run-row.js'
import { createComputerRunSignal, osRunNotifier } from './computer-run-signal.js'
import {
	COMPUTER_USE_OFFER_NOTICE,
	COMPUTER_USE_OFFER_TITLE,
	answerDecisionFlow,
	computerUseOfferChoices,
	runIsForeground,
} from './computer-use-decision-offer.js'
import { browserWindowQuestionApp, screenQuestionApp } from './computer-use-screen-approval.js'
import { approvalIsDeliberate, consentPress } from './consent-timing.js'
import { windowGuessLine } from './context-grid.js'
import { CONTEXT_NOTICE_KEY, contextMeter, contextNotice } from './context-meter.js'
import {
	type ReportedContext,
	buildContextRow,
	idleMinTokens,
	shownContext,
} from './context-usage.js'
import { assistantTranscriptTexts } from './conversation-history.js'
import {
	type CopyResponseTarget,
	assistantAnswersNewestFirst,
	copyTargetsForResponse,
} from './copy-targets.js'
import {
	cleanupOnStart,
	loadEarlierPrompts,
	recordSentPrompt,
	touchOpenedConversation,
} from './cross-session-history.js'
import {
	DECISION_LOCAL_TITLE,
	DECISION_OFF_NOTICE,
	DECISION_PULL_VALUES,
	DECISION_WHERE_TITLE,
	type LocalCandidate,
	type LocalChoices,
	buildLocalChoices,
	commandNotice,
	pullConfirm,
} from './decision-local-flow.js'
import {
	DECISION_KIND_OPTIONS,
	DECISION_KIND_VALUES,
	DECISION_OFFER_OPTIONS,
	DECISION_OFFER_TITLE,
	DECISION_OFFER_VALUES,
	type DecisionAdvance,
	type DecisionStep,
	advanceDecisionFlow,
	connectedMessages,
	decisionPrompt,
	startKeyedService,
	startOpenRouter,
} from './decision-setup-flow.js'
import {
	SUBSCRIPTION_OFFER_OPTIONS,
	SUBSCRIPTION_OFFER_VALUES,
	createPrivacyLineGate,
	decisionWhereChoices,
	subscriptionFromValue,
	subscriptionOfferWording,
} from './decision-subscription-flow.js'
import { isSessionPlanPath } from './display-path.js'
import { type EditablePrompt, editablePrompts } from './edit-prompts.js'
import { type EditorMode, describeEditorMode, saveEditorMode } from './editor-mode.js'
import type { TuiExitSummary } from './exit-summary.js'
import {
	ExternalEditorError,
	editDraftInExternalEditor,
	openFileInExternalEditor,
} from './external-editor.js'
import {
	type FastTier,
	fastAfterModelChange,
	fastModeOptionsFor,
	fastModeVerdict,
	fastOffMessage,
	fastOnMessage,
	launchFastOutcome,
	requestedFastTier,
} from './fast-mode.js'
import { FullscreenTranscript } from './fullscreen/FullscreenTranscript.js'
import type { FullscreenControl } from './fullscreen/FullscreenTranscript.js'
import type { PointerReport, WheelDirection } from './fullscreen/mouse-wheel.js'
import {
	HYPERMODE,
	HYPERMODE_ROW_LABEL,
	HYPERMODE_SUMMARY,
	ORCHESTRATE_ALIAS_NOTICE,
	hypermodeOffMessage,
	hypermodeOnMessage,
	hypermodeTail,
} from './hypermode.js'
import { jobExitRow, monitorEndRow } from './job-exit-row.js'
import { startKeybindings } from './keybindings-watch.js'
import { ensureKeybindingsFile, keybindingsPath } from './keybindings.js'
import { isAction, isChordAction, isChordLead, setKeyOverrides } from './keymap.js'
import { choosesModel, launchMessageOf, launchPreferences } from './launch-settings.js'
import { activateLink, createLinkFinder, realFileWorld, realLinkHost } from './links.js'
import {
	LIVE_WINDOW_SAFETY_ROWS,
	checklistInView,
	liveWindow,
	settledBeforeStreaming,
} from './live-window.js'
import {
	type SignInView,
	codexBrowserView,
	codexCodeView,
	describeAllCredentialsLogout,
	describeApiKeyLogout,
	describeBorrowedAgain,
	describeLoginOutcome,
	describeM365Logout,
	describeProviderLogout,
	describeSignInCopy,
	describeSignedIn,
	subscriptionSignInView,
} from './login-prompt.js'
import { memoryCuratedRow } from './memory-curated-row.js'
import { type UsedMemory, memoryUsedRow, mergeUsedMemories } from './memory-used-row.js'
import { isInFolder } from './mention-file.js'
import {
	AUTO_ALREADY_ON,
	AUTO_MODEL_LABEL,
	AUTO_ON_NOTICE,
	AUTO_TURNED_OFF_SUFFIX,
	autoModelLabel,
	autoRefusal,
	isAutoQuery,
	parseModelSelectionIntent,
	resolveModelSelectionIntent,
} from './model-selection-intent.js'
import {
	type ModelSwitchOutcome,
	type ModelSwitchRequest,
	resolveModelSwitch,
} from './model-switch.js'
import { createMonitorEventTracker, monitorRunningNote } from './monitor-event-rows.js'
import { reducedMotion, useReducedMotion } from './motion.js'
import { nextTask, nextTaskLine } from './next-task.js'
import { noticeDisplay } from './notice-display.js'
import { isRepeatedNotice } from './notices.js'
import {
	OVERVIEW_OFF_TEXT,
	overviewProjectOf,
	overviewStartedText,
	overviewThreadLines,
	parseOverviewCommand,
} from './overview-command.js'
import { autoResumeDelayMs, startAutoResume } from './pause-auto-resume.js'
import {
	type HeldInput,
	PENDING_INPUT_FILE,
	PendingInputStore,
	readPendingInput,
} from './pending-input.js'
import {
	type TerminalPerCallReview,
	appendTypedReason,
	createTerminalPerCallReview,
	noWithReason,
	plainNo,
} from './per-call-review.js'
import { type AskCount, AskQueue, CLOSED_QUESTION } from './permission-asks.js'
import {
	displayPath,
	formatSize,
	formatSpan,
	homePath,
	plural,
	productName,
} from './person-terms.js'
import { StartupRefusal, explainFailure, isMachineError } from './plain-failure.js'
import {
	type ProviderWaitNotice,
	debugRequested,
	describePlainInterruption,
	describeProviderWait,
	isSelfMending,
	isSpentAllowance,
} from './plain-interruption.js'
import {
	type PluginScreenState,
	type ScreenEffect,
	type ScreenInputs,
	type ScreenKey,
	openScreen as openPluginScreen,
	waiting as pluginScreenWaiting,
	refreshScreen,
	step as stepPluginScreen,
	withNotice,
} from './plugin-screen.js'
import { emptyPluginReport, noPluginsReason, pluginDetails, pluginOption } from './plugin-view.js'
import { PointerRegionsContext } from './pointer/context.js'
import type { PointerRegions } from './pointer/regions.js'
import { selectPrimaryProvider } from './provider-selection.js'
import {
	queuedToolRow,
	withQueuedRow,
	withStartedRow,
	withTakenOverRow,
	withoutQueuedRow,
} from './queued-calls.js'
import { noResumeText } from './resume-empty.js'
import {
	type ResumeScope,
	editLine,
	filterConversations,
	onlyLinkedToPullRequest,
} from './resume-picker-state.js'
import {
	REWIND_COUNT_BUDGET_MS,
	type RewindOption,
	type RewindRow,
	type RewindState,
	buildRewindRows,
	countRewindRows,
	openRewind,
	optionsFor,
	rewindKey,
} from './rewind.js'
import { schedulerLine } from './schedule/host-commands.js'
import { type ScheduleIntegration, createScheduleIntegration } from './schedule/integration.js'
import { type ScheduledResumeParams, scheduledMode } from './schedule/resume.js'
import {
	type ScreenActionResult,
	applyScreenValue,
	runScreenEffect,
} from './schedule/screen-actions.js'
import {
	type EditField,
	type ScreenEffect as ScheduleScreenEffect,
	type ScheduleScreenState,
	openScreen as openScheduleScreenState,
	refreshScreen as refreshScheduleScreen,
	screenJob as scheduleScreenJob,
	stepScreen as stepScheduleScreen,
} from './schedule/screen.js'
import {
	SourceDeliveryView,
	deliveryLevel,
	sourceConversationBinding,
	sourceDeliveryLine,
	sourceDeliveryReadError,
} from './schedule/source-deliveries.js'
import { SelfMendingPauseRow } from './self-mending-pause-row.js'
import { SHELL_LIVE_LINES, type ShellOutput } from './shell-cell.js'
import { createShellExpansionSlot } from './shell-expansion-slot.js'
import {
	type ManagerKey,
	type ManagerState,
	closingLine,
	manage as manageSkills,
	openManager as openSkillsManager,
	pendingChanges as pendingSkillChanges,
} from './skills-manager.js'
import {
	SUGGESTIONS_STOPPED_NOTICE,
	type TurnActivity,
	createTurnActivity,
	judgeSkillSuggestion,
	observeTurnEvent,
	skillSuggestionNotice,
} from './skills/learning.js'
import { setSkillSuggestions } from './skills/suggest-setting.js'
import {
	FRESH_LEDGER,
	admitSuggestion,
	readSuggestionLedger,
	writeSuggestionLedger,
} from './skills/suggestion-ledger.js'
import { setSpinnerTips } from './spinner-tips-setting.js'
import { sendWithRebuiltHistory } from './stale-history-retry.js'
import {
	type StartupStage,
	createStartupInput,
	startupHandOff,
	startupHint,
} from './startup-input.js'
import {
	CLOSING_GLYPH,
	CONTINUATION_GLYPH,
	SYSTEM_ROW_GLYPH,
	type SystemLevel,
	endWord,
	goalRoundHeadline,
	interruptionRow,
	systemRowStyle,
} from './system-rows.js'
import {
	type TaskOperation,
	applyTaskOperation,
	isTaskTool,
	removeTask,
	taskCallLabel,
	taskOperationFor,
	upsertTask,
} from './task-activity.js'
import {
	TeamRowBatcher,
	colorFor,
	idleRows,
	newlyCompleted,
	sentRow,
	shutDownRow,
	taskCompletedRow,
} from './team-rows.js'
import {
	EMPTY_TEAM,
	TEAM_FOLDED_HINT,
	TEAM_IDLE_FOLD_FOCUS,
	TEAM_STOP_CONFIRM_MS,
	type TeamSnapshot,
	lastFinishedTask,
	mailBody,
	parseTeamCommand,
	sameTeamSnapshot,
	taskNumbers,
	teamChecklistItems,
	teamPromptBadge,
	teamRailHint,
	teamStopStep,
	teamSummaryLines,
	teamTaskLines,
	teamViewEscHint,
	teammateWaiting,
} from './team-view.js'
import { eraseLastChoiceGrapheme } from './terminal-choice-text.js'
import { describeReducedMotion, saveReducedMotion, saveTheme } from './theme-command.js'
import { THEME_CHOICES, type ThemeSetting } from './theme-palettes.js'
import {
	ThemeEpochContext,
	savedThemeSetting,
	setThemePreview,
	shownTheme,
	useThemeSubscription,
} from './theme-store.js'
import type { TipHistoryStore } from './tip-history.js'
import { triggerContextTexts, triggerEffort } from './triggers/context-text.js'
import { STEERED_NOT_APPLIED_REASON, notAppliedLine, transcriptTagLine } from './triggers/copy.js'
import { type TriggerContext, unavailable as triggerUnavailable } from './triggers/detect.js'
import {
	BUILTIN_TRIGGERS,
	type TriggerId,
	compileRegistry,
	triggerDefinition,
} from './triggers/registry.js'
import { describeComposerTriggers, setComposerTriggers } from './triggers/setting.js'
import { describeTurnDuration, setShowTurnDuration } from './turn-duration-setting.js'
import { typedInputOf } from './typed-input.js'
import { type TypedKeySave, logoutWordFor, saveTypedKey } from './typed-key-save.js'
import { formatCompactCount } from './units.js'
import { useResumeSearch } from './use-resume-search.js'
import { useSpinnerTip } from './use-spinner-tip.js'
import { type WebActivity, webCallTitle, webLiveStatus } from './web-activity.js'
import { withWorkflowRuns } from './workflow-runs.js'
import { workingLabel } from './working-label.js'

import type { BrowserControl } from '../browser/control.js'
import { renderCheckpoints, renderRestore, renderRestoreNote } from '../checkpoints/store.js'
import { noteFirstFrame } from '../first-frame.js'
import { runAutoCompactCommand } from '../integrations/compaction/auto-compact-switch.js'
import { IDLE_COMPACTION_NOTICE } from '../integrations/compaction/idle-compaction.js'
import { ApprovalNotifier } from '../integrations/notifications/approval.js'
import { IdleNotifier } from '../integrations/notifications/idle.js'
import { joinText } from '../reply-text.js'
import { startupMark, startupNow, startupReady, startupSpan } from '../startup-record.js'
import { type AgentsFocus, hostSlot } from '../workspaces/signal.js'
import {
	ShellRunning,
	type ShellRunningView,
	shellRunningRows,
	shellRunningView,
} from './ShellRunning.js'
import { SideChatPanel } from './SideChatPanel.js'
import { UpdateNoticeRow, noticeHoldsFooter } from './UpdateNoticeRow.js'
import { wroteBy, wroteLineText, wroteOf } from './agent-tokens.js'
import { agentViewCommandClass } from './agent-view-commands.js'
import { type AttachmentRow, attachmentDirOf, attachmentRows } from './attachment-rows.js'
import { AwayRecap } from './away-recap.js'
import { browserSiteNotes, describeBrowserHandoff, runBrowserSlash } from './browser-notices.js'
import { codeFlowHooks, grammarVersion, subscribeGrammars } from './code-highlight.js'
import type { QueuedHintCount } from './composer-hints.js'
import type { ProposedChange } from './diff-rows.js'
import { EXIT_HINT_MS } from './exit-hint.js'
import { useExtensionIndicators } from './extension-indicators.js'
import { GENERATE_IMAGE_TOOL } from './generated-image-rows.js'
import { mergeGroupRows } from './group-rows.js'
import { runMcpControl, toolServerStatus } from './mcp-control.js'
import { type MentionSources, NO_MENTION_SOURCES, loadMentionSources } from './mention-sources.js'
import {
	type ExpandedMessage,
	type MentionAccess,
	attachMentionedResources,
	expandFileMentions,
	listMentionableFiles,
	listPathEntries,
	loadMentionedMedia,
} from './mentions.js'
import { describeModelRefusal, refusalDetail } from './model-refusal.js'
import { openInBrowser } from './open-browser.js'
import {
	claimMismatchLine,
	goalEndingLine,
	handedBackLines,
	outcomeNotice,
} from './outcome-line.js'
import { noteTurnEnded, noteTurnStarted } from './paint/live-paint.js'
import {
	blankRanges,
	chipPastedRanges,
	expandMentionsAround,
	highestAttachmentNumber,
} from './paste-chips.js'
import { PauseClock } from './pause-clock.js'
import {
	type WithheldCall,
	buildPermissionReview,
	buildPermissionSummary,
	permissionReviewRefusal,
	permissionReviewRows,
	readReviewedFile,
	reviewPageRows,
} from './permission-review.js'
import { examplePlaceholder, frequentlyModifiedFile } from './placeholder-examples.js'
import type { FoldOp } from './read-search-group.js'
import {
	describeRecapSetting,
	recapEnabled,
	recapWaitMs,
	setRecapSetting,
} from './recap-setting.js'
import { recapRows, recapTurns } from './recap-turns.js'
import { requireSessionOptions } from './require-session-options.js'
import {
	type RestoreOptions,
	agentCompletionRows,
	blockedAgents,
	createRestoredTurnWriter,
	holdsForBatch,
	numberDetailRows,
	settledBatchRows,
	trailFromRecords,
	withSavedAgentRows,
	workflowClosingRow,
} from './restored-rows.js'
import { reviewRequest } from './review-request.js'
import { moveSelection } from './selection-window.js'
import { colourLine, plainOf } from './sgr-colour.js'
import {
	SHELL_BUSY_NOTICE,
	describeShellEscape,
	parseShellRecord,
	proseHistoryLine,
	runShellEscape,
	shellEscapeCommand,
	shellEscapeRecord,
	shellEscapeRowLines,
	shellEscapeStartsTurn,
} from './shell-escape.js'
import type { PersonShell } from './shell-snapshot.js'
import { SIGNIN_AUTO_RESUME_CAP, SIGNIN_WATCH_MS, startSignInWatch } from './sign-in-watch.js'
import {
	type CommandPickerEntry,
	type SessionSpend,
	type SlashContext,
	commandPickerDescription,
	commitReviewPrompt,
	hostCommandNames,
	kernelCommandDescriptors,
	listedCommands,
	mergeHostCommands,
	parseSlash,
	renderOutcome,
	resolveSlashCommand,
	runSlash,
	slashTiming,
} from './slashCommands.js'
import { StatusLineRows } from './status-line/StatusLineRows.js'
import { useStatusLine } from './status-line/useStatusLine.js'
import { isCallNotRun, stoppedTurnLine } from './stopped-turn-line.js'
import {
	DROPPED_REPLY_NOTICE,
	type FlowContext,
	appendReply,
	endTableAtWholeRow,
	flowRows,
	paceDecision,
	voidReply,
} from './stream-flow.js'
import { scriptText, terminalDisplayText } from './terminal-display.js'
import { terminalFocus, useTerminalFocused } from './terminal-focus.js'
import { terminalSupportsHyperlinks } from './terminal-hyperlinks.js'
import { terminalProgressEnabled, terminalProgressSequence } from './terminal-progress.js'
import {
	RESET_TERMINAL_TITLE_SEQUENCE,
	setTerminalTitleSequence,
	terminalTitleEnabled,
	terminalTitleText,
	titleAnimates,
	underMultiplexer,
} from './terminal-title.js'
import { theme, tokenColor } from './theme.js'
import { useTitleFrame } from './title-frame.js'
import { type ToolRow, formatToolCall, interruptedCallHeads, toolEndRows } from './tool-end-rows.js'
import { type McpControlVerb, toolServerRows } from './tool-server-rows.js'
import {
	PAUSED_TURN_LINES,
	describeTurnStop,
	handoffContinuationNote,
	retryAfterMs,
} from './turn-interruption.js'
import type { TranscriptMessage, TuiContext } from './types.js'
import { updaterEventAmbient } from './update-notice.js'
import {
	createTerminalLimits,
	statusLineRateLimits,
	usageReport,
	usageRows,
} from './usage-limits.js'
import { useIdleCompaction } from './use-idle-compaction.js'
import { usePrStatus } from './use-pr-status.js'
import { useSelectionIndex } from './use-selection-index.js'
import { useNotifications } from './useNotifications.js'
import { useReadSearchGroup } from './useReadSearchGroup.js'
import { wakeSettleMs } from './wake-settle.js'
import { workingFolderNotice } from './working-folder-notice.js'
import type { ChangeSet } from './workspace-diff.js'
import { type ReviewCommit, listReviewBranches, listReviewCommits } from './workspace-review.js'

/** The footer notice that says what auto mode does; leaving the mode takes it away. */
const AUTO_MODE_NOTICE_KEY = 'auto-mode'
/** Shown in the plan box when there is no longer a text in the file to approve. */
const PLAN_GONE_NOTICE = 'The plan file is empty or missing. Write it again, or press esc.'

/** A keypress this recent means the person is at the keyboard, so the model's notice is not sent. */
const AGENT_NOTIFICATION_PRESENCE_MS = 60_000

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
	readonly terminationExit?: { current: (() => void) | null }
	/**
	 * Where the launcher finds how to have the screen cleared and the whole
	 * transcript printed again. The workspaces screen needs it on every switch of
	 * the terminal between a mirror and the real screen, including when the
	 * width does not change and the App's own resize reset would not run.
	 */
	readonly repaint?: { current: (() => void) | null }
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
	/**
	 * Present when the screen is drawn fullscreen: on the alternate screen, with
	 * the conversation scrolled by the app itself (see `fullscreen/`) instead of
	 * handed to the terminal's scrollback. The launcher owns the terminal modes
	 * and the pointer reports; this is how the wheel reaches the view.
	 */
	readonly fullscreen?: {
		readonly subscribeWheel: (listener: (direction: WheelDirection) => void) => () => void
		/** Left-button reports, present when the terminal was asked for drags (selecting text). */
		readonly subscribePointer?: (listener: (report: PointerReport) => void) => () => void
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
	/** Where the queued-messages hint's count is kept; the launcher gives the user-level file. */
	readonly queuedHintCount?: QueuedHintCount
	/** Where spinner tips are remembered between launches; absent shows no tips (tests, embeds). */
	readonly tipHistory?: TipHistoryStore
	/**
	 * Turns on the decision-model offer after a model is picked and the connect flow behind it.
	 * The launcher passes `{}`; the fields are test seams. Absent, nothing is offered.
	 */
	readonly decisionSetup?: DecisionSetupHost
}

export interface DecisionSetupHost {
	/** The OS home the user config and credential store live under (testing). */
	readonly home?: string
	readonly env?: NodeJS.ProcessEnv
	readonly now?: () => number
	/** Reaches the decision service (testing). */
	readonly test?: ConnectionTestDeps
	readonly fetch?: typeof fetch
	/** Reaches the servers on this computer and the machine itself (testing). */
	readonly local?: {
		readonly fetch?: typeof fetch
		readonly run?: RunProgram
		/** The rest of the machine check (testing). */
		readonly machine?: Omit<MachineDeps, 'run' | 'dataDir'>
	}
}

type PendingPermission = ScreenPermissionRequest & {
	readonly review: string
	readonly summary: ReturnType<typeof buildPermissionSummary>
	/** `site rule: <origin> → <level> · profile <p> · <engine>`, one per browser call. */
	readonly siteNotes?: readonly string[]
	/** Calls whose input the review leaves partly out; approving them is one-time only. */
	readonly withheld: readonly WithheldCall[]
	/** The request the SDK holds and will execute: what the person approves is this object. */
	readonly source: ScreenPermissionRequest
	/** Hash of the true batch when it was shown; checked again when it is approved. */
	readonly envelopeHash: string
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

type LifecyclePhase =
	| 'trust'
	| 'review'
	| 'probing'
	| 'picker'
	| 'ready'
	| 'unhealthy'
	| 'resume'
	| 'unarchive'
	| 'edit'
type ConversationMutation = 'fork' | 'edit' | 'new' | 'archive' | 'materialize'

interface PendingModelSwitch {
	readonly turnToken: object
	readonly generation: number
	readonly sessionId: SessionId | undefined
	readonly ownerSession: AgentSession
	readonly controller: AbortController
	readonly signal: AbortSignal
	selection?: ProviderChoice & { readonly model: string }
}
type AgentSurface =
	| {
			readonly kind: 'cockpit'
			readonly selectedPhaseId: string
			readonly selectedId: string
			readonly focus: AgentCockpitFocus
			/** Opened from a workflow row on the rail: Esc goes back to that row. */
			readonly railReturn?: string
	  }
	| {
			readonly kind: 'transcript'
			readonly selectedId: string
			readonly selectedPhaseId: string
			readonly returnFocus: AgentCockpitFocus
			readonly tailOffset: number
			readonly composing?: boolean
			/** Opened from the agents rail: Esc goes back to the rail, not the cockpit. */
			readonly fromRail?: boolean
			/** The workflow row the cockpit this came from was opened from. */
			readonly railReturn?: string
	  }
type PendingExternalEditor = {
	readonly token: object
	readonly seed: string
	readonly file?: string
	readonly pressed?: string
	readonly controller: AbortController
	readonly resolve: (text: string) => void
	readonly reject: (error: unknown) => void
}
type CopyPickerState = {
	readonly targets: readonly CopyResponseTarget[]
	readonly provenance: 'normal-completion' | 'persisted'
}
type ReviewPreset = 'base-branch' | 'uncommitted' | 'commit' | 'custom'
type ScheduleValue = {
	readonly key: string
	readonly field: EditField
	readonly hold: boolean
}
type TextPromptState = {
	readonly token: number
	readonly kind:
		| 'conversation-title'
		| 'export-file'
		| 'goal-create'
		| 'goal-edit'
		| 'turn-limit'
		| 'account-step'
		| 'decision-step'
		| 'schedule-edit'
	/** The job, field and timing a value typed for `/schedule` belongs to. */
	readonly scheduleEdit?: ScheduleValue
	readonly decisionStep?: DecisionStep
	readonly limitKey?: TurnGuardKey
	/** Show the typed value as dots (an API key). */
	readonly mask?: boolean
	/** An empty answer is an answer (an optional step). */
	readonly allowEmpty?: boolean
	readonly title: string
	readonly placeholder: string
	readonly emptyNotice: string
	readonly initialValue: string
	readonly sessionId: SessionId
}
type ConversationExportDestination =
	| { readonly kind: 'clipboard' }
	| { readonly kind: 'file'; readonly path: string }
/**
 * The footer's shell pill as a stop in the rail's focus order: before `main`
 * and the agents: the shells pill comes before the agents.
 * It cannot collide with a view id or a `workflow:` focus id.
 */
const SHELLS_FOCUS = 'shells'
/** How often an open `/schedule` screen reads the job files again. */
const SCHEDULE_SCREEN_REFRESH_MS = 2_000
/** The stop-all chord's armed notice; the second press removes it. */
const STOP_ALL_CONFIRM_KEY = 'kill-agents-confirm'
/** Messages and answers the team writes within this long of each other are folded into one row. */
const TEAM_ROW_FOLD_MS = 250

type ChoicePickerState = {
	readonly back?: ChoicePickerState
	readonly request?: object
} & (
	| {
			/**
			 * `/memory`: the project's stored memories, one memory's actions, and the
			 * confirmations. `values` are memory ids or an action word.
			 */
			readonly kind: 'memory'
			readonly step: 'list' | 'actions' | 'confirm' | 'confirm-recorded' | 'confirm-all'
			readonly title: string
			readonly notice?: string
			readonly owner: AgentSession
			readonly items: readonly ManagedMemory[]
			readonly target?: ManagedMemory
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** The decision-model offer after a model pick, and the choice of what to connect. */
			readonly kind: 'decision-setup'
			readonly step:
				| 'offer'
				| 'cu-offer'
				| 'use-found'
				| 'where'
				| 'kind'
				| 'model'
				| 'local'
				| 'pull'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/peers`: what waits for the person (join requests, held messages); `values` index `actions`. */
			readonly kind: 'peers-network'
			readonly title: string
			readonly notice?: string
			/** The `/peers` screen, drawn under the title. */
			readonly body?: readonly string[]
			readonly actions: readonly PeersAction[]
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'resume-goal'
			readonly title: string
			readonly notice: string
			readonly sessionId: string
			readonly values: readonly ('resume' | 'later')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'command'
			readonly title: string
			readonly notice?: string
			readonly values: readonly CommandPickerEntry[]
			readonly options: readonly ChoicePickerOption[]
			readonly windowSize: number
	  }
	| {
			/** `/workflows`: the runs of this conversation; `values` are their run ids. */
			readonly kind: 'workflow-runs'
			readonly title: string
			readonly notice?: string
			/** `1 running, 2 finished`, counted when the list opened. */
			readonly subtitle?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/config <key> <value>` for a setting that asks first: the same sentence Desktop asks. */
			readonly kind: 'config-setting-change'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('cancel' | 'change')[]
			readonly options: readonly ChoicePickerOption[]
			readonly change: { readonly key: string; readonly text?: string }
	  }
	| {
			/** Asked before leaving while work runs: stop it and leave, or stay. */
			readonly kind: 'leave'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('stop' | 'stay')[]
			readonly options: readonly ChoicePickerOption[]
			readonly leave: () => void
	  }
	| {
			readonly kind: 'archive-conversation'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('cancel' | 'archive')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'export-destination'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ('clipboard' | 'file')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'permission-mode'
			readonly title: string
			readonly notice?: string
			readonly values: readonly (PermissionMode | 'more' | 'rules')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** The first switch into bypass: asked once, then remembered. */
			readonly kind: 'bypass-consent'
			readonly title: string
			readonly notice?: string
			/** Whether the switch was asked for by name (and so gets a reply line). */
			readonly announce: boolean
			readonly values: readonly ('decline' | 'accept')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/**
			 * `/model` typed while a reply is being written: the current provider's
			 * models, opened beside the stream. A pick takes effect on the next
			 * request; another provider is typed as `/model provider/model`.
			 */
			readonly kind: 'model-live'
			readonly title: string
			readonly notice?: string
			readonly provider: ProviderId
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'reasoning-effort'
			readonly title: string
			readonly notice?: string
			/** The published model whose paused queue this follow-up may configure. */
			readonly selectedSession?: AgentSession
			/** The last entry is the hypermode row, below a rule; never a `ReasoningEffort`. */
			readonly values: readonly (ReasoningEffort | undefined | 'hypermode')[]
			readonly options: readonly ChoicePickerOption[]
			/**
			 * Hypermode as the picker would leave it: Tab flips it and Enter on a level
			 * commits it with the level. Starts as the state in force.
			 */
			readonly hypermodePending?: boolean
			/** Tab flipped the hypermode row in this picker, so Enter on that row applies what it shows. */
			readonly hypermodeTabbed?: boolean
			/** Workflows are off in Settings, so the hypermode row cannot be turned on. */
			readonly workflowsOff?: boolean
	  }
	| {
			/**
			 * A command that acts on the conversation, typed while an agent is
			 * viewed: asks once, then runs it against the conversation.
			 */
			readonly kind: 'agent-view-command'
			readonly title: string
			readonly notice?: string
			readonly line: string
			readonly values: readonly ('cancel' | 'run')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/theme`: `values` are the settings, in the order of the rows. */
			readonly kind: 'theme'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ThemeSetting[]
			readonly options: readonly ChoicePickerOption[]
			readonly windowSize: number
	  }
	| {
			readonly kind: 'feedback-rating'
			readonly title: string
			readonly notice?: string
			readonly messageId: string
			readonly sessionId: SessionId
			readonly values: readonly ('good' | 'bad')[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/plugin`: the state lives in `pluginScreen`, the keys are read there. */
			readonly kind: 'plugin-screen'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/skills`: the state lives in `skillsManager`, the keys are read there. */
			readonly kind: 'skills-manager'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** Bare `/schedule`: the state lives in `scheduleScreen`, the keys are read there. */
			readonly kind: 'schedule-screen'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'credential-logout'
			readonly title: string
			readonly notice?: string
			readonly values: readonly (SubscriptionProviderId | 'google' | ApiKeyLogoutTarget)[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-preset'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ReviewPreset[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-branch'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'review-commit'
			readonly title: string
			readonly notice?: string
			readonly values: readonly ReviewCommit[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			/** `/auth`: the accounts this conversation can run on. */
			readonly kind: 'account'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
			/** Opened by a spent allowance: the reply it stopped, run again on the account chosen. */
			readonly limit?: { readonly resubmit: QueuedPrompt | null }
	  }
	| {
			readonly kind: 'account-add'
			readonly title: string
			readonly notice?: string
			readonly values: readonly AddKind[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'account-provider'
			readonly title: string
			readonly notice?: string
			readonly values: readonly string[]
			readonly options: readonly ChoicePickerOption[]
	  }
	| {
			readonly kind: 'account-remove'
			readonly title: string
			readonly notice?: string
			readonly accountId: string
			readonly values: readonly ('cancel' | 'remove')[]
			readonly options: readonly ChoicePickerOption[]
	  }
)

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

/** How a turn ended, as the transcript and notifications describe it. */
type ConversationTurnOutcome = 'completed' | 'stopped' | 'failed' | 'cancelled'

/** A finished `!` command the model has not been given, and the conversation it ran in. */
interface ShellRecord {
	readonly id: string
	/** Written to the conversation's folder, where another terminal may take it. */
	readonly stored?: boolean
	/** That folder: where it was written, and where it is claimed from. */
	readonly dir?: string
	readonly owner: SessionId | undefined
	/** For a conversation that has no id to go by: how many switches ago it was on screen. */
	readonly generation: number
	readonly text: string
}

/** A turn holds these records' text, so their files have nothing left to keep. */
function settleShellRecords(records: readonly ShellRecord[]): void {
	for (const record of records)
		if (record.stored && record.dir) settleShellRecord(record.dir, record.id)
}

type StreamState = {
	lastUsage?: Extract<AgentEvent, { kind: 'usage' }>
	assistantId: string | null
	/** Provider message boundary, independent of the parent session. */
	sourceMessageId?: string
	sourceTextPartId?: string
	/** The next text comes from another message than the last: it starts a paragraph of `text`. */
	paragraphDue?: boolean
	text: string
	/** Where the reply being streamed began in `text`, so a restarted stream can cut it back. */
	messageTextStart?: number
	/** The rows the reply being streamed was drawn in, so a restarted stream can drop them all. */
	replyRows?: string[]
	/** The last reply is complete: the next text begins another. */
	messageEnded?: boolean
	/** The last complete reply had put text on screen. */
	endedWithText?: boolean
	/** A cut reply is being written again; said once the new one has begun. */
	droppedNotice?: boolean
	/** Exact provider-visible conversation state returned by the settled kernel run. */
	conversationMessages?: readonly Message[]
	/** The kernel's record of what the turn changed and checked, for a goal round's bookkeeping. */
	turnRecord?: TurnOutcome
	pending?: string
	/**
	 * When arrived text was last put on the screen, and the one timer that puts
	 * it there when it arrived too soon after. See `paceDecision`.
	 */
	releasedAt?: number
	releaseTimer?: ReturnType<typeof setTimeout>
	/** A row already told the person the model declined, so the settled stop line need not. */
	refusalRowShown?: boolean
	/** Another member of the chain took over: the selected provider's name no longer says who answers. */
	fellBack?: true
	/** The one `Used N memories` row of this run, so a later recall adds to it. */
	memoryRow?: { readonly id: string; readonly memories: readonly UsedMemory[] }
	/**
	 * A refusal that handed the message to another model. The row saying that
	 * model answered, and the switch to it, wait until it has: a fallback that
	 * is declined too must not claim an answer or change the conversation's model.
	 */
	pendingFallback?: {
		readonly row: string
		readonly detail: readonly string[]
		readonly model: string
		/** Set once the fallback produced text or a tool call; a stop before that claims nothing. */
		answered?: boolean
	}
	/** The fallback model that did answer, for the loop to switch the conversation to. */
	answeredFallbackModel?: string
	/** Only a normal turn end makes this text the next `/copy` target. */
	completed: boolean
	/** Exact durable turn outcome; notification wording is intentionally coarser. */
	outcome: ConversationTurnOutcome | null
	/** Durable conversation whose turn evidence this stream writes. */
	sessionId: SessionId | null
	/** More precise queue copy when a resumable SDK turn stopped. */
	queuePauseOutcome?: QueuePauseOutcome
	/** The turn was refused before it began: the conversation already had a reply. */
	refused?: true
	/** `false` once the session said that no turn was recorded for what was sent. */
	recorded?: boolean
	/** Terminal notice earned by this turn, or null when it was interrupted. */
	notification: TerminalNotification | null
	/** Names this stream's task blocks, so one turn never extends another's. */
	taskBlockKey?: string
	/** The plan changed during this turn: its final state is printed once when the turn ends. */
	planChanged?: true
	/** What the person asked this turn, for the skill decision point; set for a human turn only. */
	request?: string
	/** When this turn began, for the closing line of a turn that delegated. */
	startedAt?: number
	/** How long a reply going on had already run, for its closing line. */
	workedBeforeMs?: number
	/** What the pause clock read when this turn began, so waiting for the person is left out of its time. */
	pausedAtStart?: number
	/**
	 * Output tokens the provider has reported for this turn, and characters of
	 * reply and reasoning streamed since that report. Together they are the
	 * `↓ 1.1k tokens` on the Working row: the provider's count where it has
	 * given one, a characters-over-four estimate for what has arrived since.
	 */
	reportedOutputTokens?: number
	streamedChars?: number
	/**
	 * What this turn did, for the proposal to save it as a skill. Only an
	 * operator's own prompt carries it: a goal round and a resumed turn do not.
	 */
	learning?: TurnActivity
	/** Sent by `/skills save` or `/skills new`: already making a skill. */
	skillFlow?: boolean
	/** The permission mode the turn started in. */
	startedInPlanMode?: boolean
	/** After-turn composer triggers bound to this turn: run once when it ends, if it earned them. */
	followUps?: TriggerId[]
	/** namzu's words for this turn's triggers: request-only context, read at every iteration. */
	contextTexts?: string[]
}

/** A model as a `pre_model_switch` or `post_model_switch` hook is told it: `provider/model`, or just `auto`. */
/** Whether another program on this computer is signed in to the same service. */
function hasBorrowedSignIn(found: DetectedProvider | null): boolean {
	return [found?.source, ...(found?.alternatives ?? [])].some(
		(source) =>
			source?.kind === 'claude-file' ||
			source?.kind === 'codex-file' ||
			source?.kind === 'keychain',
	)
}

function modelSwitchLabel(provider: string | undefined, model: string | null | undefined): string {
	const name = model ?? 'unknown'
	return provider === undefined || provider === name ? name : `${provider}/${name}`
}

/** A model as the person reads it in a line of words. */
function modelSwitchWords(to: {
	readonly id: string
	readonly model: string
}): string {
	return to.id === to.model ? to.model : `${to.id} · ${to.model}`
}

/** Last non-empty assistant text in a durable conversation, newest first. */
function latestAssistantOutput(messages: readonly Message[]): string | null {
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i]
		if (
			message?.role === 'assistant' &&
			typeof message.content === 'string' &&
			message.content.trim().length > 0
		) {
			return message.content
		}
	}
	return null
}

/** The first thing a person typed in a conversation, short enough for a title; `undefined` when none. */
function firstTypedPrompt(messages: readonly Message[]): string | undefined {
	for (const message of messages) {
		if (message.role !== 'user' || message.source) continue
		const text = typedTextOf(chipTypedPastes(message.content, message.pasted))
			.text.replace(/\s+/g, ' ')
			.trim()
		if (text.length > 0) return text.length > 60 ? `${text.slice(0, 59)}…` : text
	}
	return undefined
}

/** A line handed back to the box: a `!` command returns in shell mode, its `!` left off. */
function boxLine(value: string, meta: SubmitMeta): Omit<ComposerDraft, 'token'> {
	const sent = meta.source === 'composer' ? meta : undefined
	return shellEscapeCommand(value) !== null && !sent?.literal && !sent?.words
		? { text: value.slice(1), shell: true }
		: {
				text: value,
				...(sent?.pasted ? { pasted: sent.pasted } : {}),
				...(sent?.words ? { words: true } : {}),
			}
}

/** Exact operator-authored prompts that belong in terminal input history. */
export function promptHistoryFromConversation(messages: readonly Message[]): readonly string[] {
	return messages.flatMap((message) => {
		if (message.role !== 'user') return []
		// A `!` command comes back as it was typed, never as its tagged record.
		if (isOperatorShellMessage(message)) {
			const record = parseShellRecord(message.content)
			return record ? [`!${record.command}`] : []
		}
		return !message.source && message.content.trim().length > 0
			? [proseHistoryLine(message.content)]
			: []
	})
}

/**
 * Build the transcript projection of exact model-visible history.
 *
 * Tool calls come back as the rows the live run drew for them, a turn closes
 * with its "Worked for" line, and a turn the operator interrupted says so.
 * `restore.trail` (the journal of the conversation, see `trailFromRecords`)
 * supplies the typed facts, timings and turn boundaries; without it the rows
 * are drawn from the saved messages alone.
 */
export function projectConversation(
	messages: readonly Message[],
	nextId: () => string,
	readableUserTexts: readonly string[] = [],
	restore?: Partial<RestoreOptions>,
): readonly TranscriptMessage[] {
	let userOrdinal = 0
	// The highest image or document number named so far, for a message from before markers were kept.
	let attachmentFloor = 0
	const writer = createRestoredTurnWriter(messages, nextId, {
		presenter: restore?.presenter ?? builtinToolPresenter(),
		...(restore?.trail ? { trail: restore.trail } : {}),
		...(restore?.cwd ? { cwd: restore.cwd } : {}),
		...(restore?.showTurnDuration !== undefined
			? { showTurnDuration: restore.showTurnDuration }
			: {}),
	})
	const out: TranscriptMessage[] = []
	for (const [index, message] of messages.entries()) {
		out.push(...writer.enter(message))
		if (message.role === 'assistant') out.push(...writer.memoryRows(message))
		const rows = projectMessage(message, messages[index + 1])
		out.push(...rows)
		if (message.role === 'assistant') {
			const tools = writer.toolRows(message)
			out.push(...tools.rows)
			const last = out.at(-1)
			if (tools.launchedIn && last) out[out.length - 1] = { ...last, agentTurnId: tools.launchedIn }
		}
	}
	out.push(...writer.finish())
	return numberDetailRows(mergeGroupRows(out))

	function projectMessage(
		message: Message,
		following: Message | undefined,
	): readonly TranscriptMessage[] {
		if (message.role === 'user') {
			if (message.source?.type === 'project-instructions') {
				return [
					{
						id: nextId(),
						role: 'system',
						content: 'Project instructions',
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
						detail: message.source.files.map(
							(file) => `In force: ${visibleProjectInstructionPath(file)}`,
						),
					},
				]
			}
			if (message.source?.type === 'goal-round') {
				return [
					{
						id: nextId(),
						role: 'system',
						content: goalRoundHeadline(message.source.round),
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
					},
					{
						id: nextId(),
						role: 'system',
						content: message.source.objective,
						glyph: CONTINUATION_GLYPH,
						glyphColor: tokenColor('text.muted'),
					},
				]
			}
			// A hidden reminder, and the context a turn recorded for the model, are for
			// the model; the live transcript never showed them.
			if (isModelOnlyContext(message)) {
				return []
			}
			// A `!` command comes back as the operator's own rows: the line they typed,
			// then the command's row with its output, as they were drawn live.
			if (isOperatorShellMessage(message)) {
				const record = parseShellRecord(message.content)
				if (record) {
					const ok = record.result.exitCode === 0 && !record.result.timedOut
					const detail =
						record.result.output.length > 0
							? record.result.output.replace(/\n$/u, '').split('\n')
							: undefined
					return [
						{ id: nextId(), role: 'user', kind: 'shell', content: `!${record.command}` },
						{
							id: nextId(),
							role: 'tool',
							content: describeShellEscape(record.command, record.result),
							glyph: SYSTEM_ROW_GLYPH,
							glyphColor: ok ? tokenColor('status.ok') : tokenColor('status.error'),
							...(detail ? { detail } : {}),
						},
					]
				}
			}
			if (message.source?.type === 'runtime-context') {
				// A notice the runtime wrote for the model reads as one plain line.
				const shown =
					typeof message.content === 'string' &&
					(message.source.kind === 'task-completion' || message.source.kind === 'job-exit')
						? noticeDisplay(message.content)
						: undefined
				return [
					{
						id: nextId(),
						role: 'system',
						content: shown?.label ?? runtimeContextRowLabel(message),
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
						...(shown
							? shown.detail.length > 0
								? { detail: [...shown.detail] }
								: {}
							: { detail: [message.content] }),
					},
				]
			}
			// Inline mention context is recorded immediately after its prompt.
			const meta =
				!message.source && following
					? humanPromptMeta(fileAttachmentCount(following) ?? 0)
					: undefined
			const readable = readableUserTexts[userOrdinal]
			userOrdinal += 1
			const attachments = message.attachments?.length
				? attachmentRows(
						message.content,
						message.attachments,
						attachmentFloor,
						restore?.attachmentDir,
					)
				: undefined
			for (const row of attachments ?? [])
				attachmentFloor = Math.max(attachmentFloor, highestAttachmentNumber(row.marker))
			return [
				{
					id: nextId(),
					role: 'user',
					content: readable ?? chipPastedRanges(message.content, message.pasted),
					...(meta ? { meta } : {}),
					...(attachments ? { attachments } : {}),
				},
			]
		}
		if (message.role === 'assistant') {
			return assistantTranscriptTexts(message).map<TranscriptMessage>((content) => ({
				id: nextId(),
				role: 'assistant',
				content,
			}))
		}
		if (message.role === 'system' && isCompactionMessage(message.content)) {
			return [
				{
					id: nextId(),
					role: 'system',
					content: 'Conversation compacted',
					glyph: CLOSING_GLYPH,
					glyphColor: tokenColor('text.muted'),
					meta: COMPACTED_HINT,
					activity: 'summary',
					detail: summaryDetail(message),
				},
			]
		}
		return []
	}
}

/** A running tool tracked internally: the live row's fields plus what we need
 *  to commit it on completion (the tool name for matching, the call-time diff). */
type RunningTool = ActiveTool & {
	readonly activity?: 'exploration'
	/** A call that only looks: drawn in the counted line, not in the live tool list. */
	readonly fold?: FoldOp
	readonly taskId?: string
	readonly turnId?: string
	readonly toolName: string
	readonly detail?: readonly string[]
	/** A web search or fetch, named by its query or address. */
	readonly web?: WebActivity
	/** A shell call's full command; its presence is what draws the call as a command cell. */
	readonly command?: string
	/** What an edit or write asked for, drawn dimmed if the person refuses it. */
	readonly proposed?: ProposedChange
	/** The last few output lines the call has reported, oldest first. */
	readonly tail?: readonly string[]
}

/** The round vocabulary, fixed to the composer trigger ids this screen knows. */
/** How long the `@` file list just read is taken as current. */
const MENTION_LIST_FRESH_MS = 1_000

type QueuedPrompt = RoundQueuedPrompt<TriggerId>
/**
 * A paused reply going on from its saved step. It never waits in the queue; it is run by the code
 * that runs a new reply, so the session is handed the same things for both.
 */
interface ResumePrompt {
	readonly kind: 'resume'
	readonly text: ''
	readonly turnId: TurnId
	/** Reserved before the saved step was read, so an Esc meanwhile stops it. */
	readonly controller: AbortController
	/** The hold already taken on the conversation, which is this reply's from here on. */
	readonly token: object
	/** A scheduled run goes on as its job runs: these stand in for what this screen would give. */
	readonly scheduled?: Omit<ScheduledResumeParams, 'browser'>
	/** What the model is told about going on, when there is something to tell. */
	readonly note?: string
	/** The reply's own words were lost in a dropped connection. */
	readonly cutReply: boolean
	readonly onEvent: (event: AgentEvent) => void
	/** The stream has ended; what became of it. */
	readonly onSettled: (st: StreamState) => void
}

/** What the composer handed over, kept as it was while the start finishes (`startup-input.ts`). */
interface StartupSubmit {
	readonly value: string
	readonly attachments: readonly MessageAttachment[] | undefined
	readonly mode: ComposerSubmitMode
	readonly meta: SubmitMeta
}
type HumanQueuedPrompt = RoundHumanQueuedPrompt<TriggerId>
type LiveInput = RoundLiveInput<TriggerId>
type ActiveTurnInbox = RoundActiveTurnInbox<TriggerId>
type HandoffPark = RoundHandoffPark<TriggerId>

interface AccountActions {
	readonly open: (limit?: {
		readonly resubmit: QueuedPrompt | null
		readonly label: string
	}) => void
	readonly choose: (picker: ChoicePickerState, value: string) => void
	readonly manage: (action: 'rename' | 'remove' | 'auto', id: string) => void
	readonly submitStep: (value: string) => void
	readonly noteSpentAllowance: (event: Extract<AgentEvent, { kind: 'error' }>) => void
	readonly startAdd: () => void
	readonly switchByName: (name: string) => void
}

/**
 * Rows the scroll view leaves to the composer frame, the footer and the shell line;
 * the transcript window takes the rest of the terminal.
 */
const SCROLL_VIEW_RESERVED_ROWS = 9

/**
 * Opening a conversation on the default screen prints all of it into the scrollback, which takes a
 * moment for a long one. Past this many rows its end is drawn first and the print follows.
 */
const HISTORY_AFTER_END_ROWS = 100
/** Long enough for the frame with the end to be on the terminal (`paint/live-paint.ts`). */
const HISTORY_AFTER_END_MS = 150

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

type JobSurface = {
	readonly ownerSession: AgentSession
	/** A row key from `backgroundRows`: `job:<id>` or `agent:<viewId>`. */
	readonly selectedKey: string | null
	readonly detailKey: string | null
	readonly tailOffset: number
	readonly busyJobId?: string
	readonly notice?: string
}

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
 * The tool servers a conversation runs now: what the files and the switches say, under the ones this
 * launch named. Undefined where the launch's table is the only one, or the settings do not read.
 */
function currentToolServers(now: TuiContext) {
	if (now.strictMcpConfig || now.palId || !now.configOptions) return undefined
	const profile = now.configDebug?.selectedProfile?.name
	try {
		const loaded = loadConfigWithProvenance({
			...now.configOptions,
			cwd: now.cwd,
			...(profile ? { profile } : {}),
		})
		return {
			off: loaded.toolServers?.off ?? [],
			servers: { ...loaded.config.mcpServers, ...now.launchMcpServers },
		}
	} catch {
		return undefined
	}
}

/** The terminal's own progress indicator, written straight to the terminal (see the effect in App). */
function writeProgressSequence(sequence: string): void {
	try {
		process.stdout.write(sequence)
	} catch {
		// The terminal is already gone; there is no indicator to set or clear.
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
	personShell,
	paintsLiveRegion = false,
	fullscreen,
	onOpenWorkspaces,
	onConfirmExit,
	beforeExit,
	examplePrompts = false,
	queuedHintCount,
	tipHistory,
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
	const copyFullscreenSelection = useCallback(
		async (text: string) => {
			const outcome = await clipboard.copy(text)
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
	/** The `/diff` screen, up in place of the composer like the detailed transcript. */
	const [diffScreen, setDiffScreen] = useState<{
		readonly source: DiffSource
		readonly set: ChangeSet
		readonly load: (source: DiffSource, signal?: AbortSignal) => Promise<ChangeSet>
		/** Loaded with the first `/diff`: a start has no use for the screen or what reads for it. */
		readonly Screen: typeof DiffScreen
	} | null>(null)
	/** A screen the person is reading stands where the composer was. */
	const readingScreen = transcriptScreen || diffScreen !== null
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
	const permissionModeSourceRef = useRef<
		'default' | 'auto-default' | 'launch-bypass' | 'launch-flag' | 'config-default' | 'session'
	>(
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
	const [reasoningEffort, setReasoningEffortState] = useState<ReasoningEffort | undefined>()
	const reasoningEffortRef = useRef<ReasoningEffort | undefined>(undefined)
	const turnLimitsOverrideRef = useRef<Partial<TurnGuards>>({})
	/** The level Alt+T switched thinking off from, put back when it is switched on. */
	const thinkingOffFromRef = useRef<ReasoningEffort | undefined>(undefined)
	/** What was typed when a key opened a chooser, set by the submit and taken when the chooser opens. */
	const keybindingDraftRef = useRef<Omit<ComposerDraft, 'token'> | null>(null)
	/** The draft waiting for the chooser that took the screen to close. */
	const chooserDraftRef = useRef<Omit<ComposerDraft, 'token'> | null>(null)
	const setReasoningEffort = useCallback((next: ReasoningEffort | undefined) => {
		reasoningEffortRef.current = next
		setReasoningEffortState(next)
	}, [])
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
	// Recomputed whenever the session (so the provider or model) changes, and
	// again once the Codex model listing has arrived. While the listing is
	// unknown the faster tier is left out; fast mode alone is judged without it.
	useEffect(() => {
		if (!session?.hasProvider) {
			setSpeedView({ tiers: [], reasons: {} })
			return
		}
		let current = true
		const compute = async (): Promise<void> => {
			const model = session.modelSummary
			const advertised = model ? session.speedTiersFor?.(model) : undefined
			const unknown = session.providerId === 'codex' && advertised === undefined
			const tiers: FastTier[] = []
			const reasons: Partial<Record<FastTier, string>> = {}
			for (const tier of ['fast', 'ultrafast'] as const) {
				if (tier === 'ultrafast' && unknown) {
					reasons.ultrafast =
						'Ultrafast needs the list of models your Codex subscription offers, which has not loaded yet. Try again in a moment.'
					continue
				}
				const verdict = await fastModeVerdict(session.providerId, model, {
					tier,
					...(advertised !== undefined ? { advertised } : {}),
				})
				if (verdict.ok) tiers.push(tier)
				else reasons[tier] = verdict.reason
			}
			if (current) setSpeedView({ tiers, reasons })
		}
		void compute()
		if (session.providerId === 'codex' && session.reasoningSettled) {
			void session.reasoningSettled.then(() => compute()).catch(() => undefined)
		}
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
	/** The files and folders `@` offers, read again when it opens (`loadMentionFiles`). */
	const [mentionCandidates, setMentionCandidates] = useState<readonly string[]>([])
	/** Sub-agents and tool-server resources the `@` picker offers, and the names a sent message may use. */
	const [mentionSources, setMentionSources] = useState<MentionSources>(NO_MENTION_SOURCES)
	const mentionSourcesRef = useRef<MentionSources>(NO_MENTION_SOURCES)
	mentionSourcesRef.current = mentionSources
	useEffect(() => {
		if (!session || palDefinitionRef.current) {
			setMentionSources(NO_MENTION_SOURCES)
			return
		}
		const controller = new AbortController()
		const refresh = () => {
			void loadMentionSources({
				cwd: ctx.cwd,
				...(session.mcpResources ? { resources: session.mcpResources } : {}),
				signal: controller.signal,
			}).then((next) => {
				if (!controller.signal.aborted) setMentionSources(next)
			})
		}
		refresh()
		const stop = session.onMcpSettled?.(refresh)
		return () => {
			controller.abort()
			stop?.()
		}
	}, [session, ctx.cwd])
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
	// The `!` command that is running, if any. It runs beside a reply, one at a
	// time; Esc and Ctrl+C stop it once no reply is left to stop.
	const shellRunRef = useRef<AbortController | null>(null)
	/** The `!` command `shellRunRef` stops, for what an exit says it would end. */
	const shellCommandRef = useRef('')
	const shellFromRef = useRef<{ owner: SessionId | undefined; generation: number } | null>(null)
	const habitsSaidRef = useRef(new Set<string>())
	/** Whether the message box has a use for Esc of its own: a menu, a history search, shell mode. */
	const composerTakesEscapeRef = useRef(false)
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
	useEffect(() => {
		const notices = wakeLedgerRef.current.startJobs(session)
		setJobSnapshot({ ownerSession: session, jobs: session?.jobs?.() ?? [] })
		if (!session?.onJobExit) return
		// Something a monitor said, or its end, arrived: an idle session looks
		// again at whether to wake. The ledger itself lives on the session.
		const offMonitors = session.monitors?.onChange(() => {
			if (previousSessionRef.current !== session) return
			setNoticeVersion((version) => version + 1)
		})
		// What a monitor says is drawn as it arrives, in the batches the model
		// reads, before any turn it starts: the row is the reason for that turn.
		const eventRows = createMonitorEventTracker()
		const offEvents = session.monitors?.onEvent?.((event) => {
			if (previousSessionRef.current !== session) return
			const { rows, delivered } = eventRows.next(event)
			for (const row of rows) {
				pushMessage('system', row.text, false, undefined, row.detail)
			}
			if (event.kind === 'output') {
				setMessages((rowsNow) =>
					rowsNow.map((message) =>
						message.shell?.jobId === event.jobId
							? { ...message, shell: { ...message.shell, note: monitorRunningNote(delivered) } }
							: message,
					),
				)
			}
		})
		const offExits = session.onJobExit((job) => {
			// The visible running-shell count belongs to the session even when
			// the kernel owns this exit's model/transcript notice.
			if (previousSessionRef.current !== session || wakeLedgerRef.current.jobs() !== notices) return
			setJobSnapshot({ ownerSession: session, jobs: session.jobs?.() ?? [] })
			if (job.kind === 'monitor') {
				// A monitor's end is told in the monitor's own words, and its notice
				// for the model sits in the session's monitor ledger, not in the
				// plain job notices.
				if (wakeLedgerRef.current.markJobShown(job.id)) {
					const row = monitorEndRow(job, session.monitors?.stats(job.id) ?? { stdoutChars: 0 })
					pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
				}
				return
			}
			// A job that ended on its own is told with the same facts the kernel's
			// own notice carries (how long it ran, where its output is), so the
			// model does not look the job up to learn them.
			const text =
				job.status === 'killed'
					? describeJobExit({
							jobId: job.id,
							command: job.command,
							status: job.status === 'killed' ? 'killed' : 'exited',
							...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
							...(job.signal ? { signal: job.signal } : {}),
						})
					: formatJobExitNotice(job)
			// SDK delivery can run before this listener on a host with different
			// subscription order. The tombstone keeps that acknowledged exit out of
			// the next turn even when its UI event arrives later.
			if (wakeLedgerRef.current.noteJobExit(notices, job.id, text, job.status !== 'killed')) {
				setNoticeVersion((version) => version + 1)
			}
			if (wakeLedgerRef.current.markJobShown(job.id)) {
				const row = jobExitRow({
					command: job.command,
					...(job.description !== undefined ? { description: job.description } : {}),
					status: job.status === 'killed' ? 'killed' : 'exited',
					...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
					...(job.signal ? { signal: job.signal } : {}),
					...(job.exitedAt !== undefined ? { runtimeMs: job.exitedAt - job.startedAt } : {}),
				})
				pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
			}
		})
		return () => {
			offMonitors?.()
			offEvents?.()
			offExits()
		}
	}, [session])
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
	const announceUnfinishedRuns = useCallback((): void => {
		const source = session?.workflows
		if (!source) return
		// The conversation itself, not its id: a switch clears the notices before the id moves.
		const asked = conversationGenRef.current
		recoveringRef.current = source
			.recoverUnfinished()
			.then(async (notices) => {
				// Where the reply is offered too, going on with it tells the model of the agents,
				// so their line names no other way. Asked of the log: the offer may not be up yet.
				const sessions = sessionsRef.current
				const sessionId = scopeRef.current?.sessionId
				const besideReply =
					sessions &&
					sessionId &&
					notices.some((notice) => notice.lineBesideReply !== undefined) &&
					(await import('./unfinished-reply.js')
						.then((m) => m.unfinishedReply(sessions, sessionId))
						.then((found) => found?.turnId !== undefined)
						.catch(() => false))
				if (previousSessionRef.current !== session || appLifetime.signal.aborted) return
				// Looked up for a conversation that has been left: it is asked again on return.
				if (conversationGenRef.current !== asked) return
				for (const notice of notices) {
					const key = `${ORPHAN_NOTICE_PREFIX}${notice.runIds.join(',')}`
					// Already waiting for the model: not named to the person twice.
					if (wakeLedgerRef.current.workflowIds().includes(key)) continue
					wakeLedgerRef.current.noteWorkflowEnd(key, notice.text)
					pushMessage('system', (besideReply && notice.lineBesideReply) || notice.line)
				}
			})
			.catch(() => undefined)
	}, [session])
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
	// The session whose effort listing has answered, so "still loading" is never
	// said about a model that already reported it has no levels.
	const reasoningListedRef = useRef<AgentSession | null>(null)
	const [resumeHere, setResumeList] = useState<readonly RecentConversation[]>([])
	const [resumeOthers, setResumeOthers] = useState<readonly RecentConversation[] | null>(null)
	const [resumeQuery, setResumeQuery] = useState('')
	// `--from-pr`: the picker lists only conversations linked to a pull request.
	const [resumePr, setResumePr] = useState<PullRequestFilter | null>(null)
	const [resumeScope, setResumeScope] = useState<ResumeScope>('folder')
	const [resumeRenaming, setResumeRenaming] = useState<string | null>(null)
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
					? [...resumeHere, ...resumeOthers].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
					: resumeHere,
				resumePr,
			),
			resumeQuery,
		)
		// Found by what was said, they go under the rows already there, so a row never moves
		// under the cursor while older logs are still being read.
		const shown = new Set(listed.map((conversation) => conversation.id))
		const said = resumeSearch.matches.map((match) => match.row).filter((row) => !shown.has(row.id))
		return [...listed, ...onlyLinkedToPullRequest(said, resumePr)]
	}, [resumeHere, resumeOthers, resumeScope, resumeQuery, resumePr, resumeSearch.matches])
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
	const chooseModelRef = useRef<(query: string) => void>(() => {})
	/**
	 * Panels a command opened while a reply was running close by themselves when
	 * the reply ends. `slashWhileReplyRef` is true only for the synchronous part
	 * of such a command, so a chooser the reply itself raises (a question to the
	 * operator, a limit) is never taken for one of these.
	 */
	const slashWhileReplyRef = useRef(false)
	/** What was queued behind a command that waited for the reply, while that command starts. */
	const resumeOpeningRef = useRef(false)
	const resumeSwitchingRef = useRef(false)
	/** A launch that asked for the picker: its message is for the conversation chosen there. */
	const launchAwaitsChoiceRef = useRef(initialCtx.openResumePicker !== undefined)
	const queuedBehindCommandRef = useRef<ReturnType<typeof roundQueue.items> | null>(null)
	const retireAtTurnEndRef = useRef<ChoicePickerState | null>(null)
	const setChoicePicker = useCallback((next: ChoicePickerState | null) => {
		if (next !== null && slashWhileReplyRef.current) retireAtTurnEndRef.current = next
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
	/** How many tries a paused reply has made by itself since the person last acted. */
	const autoResumeAttemptRef = useRef(0)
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
	const railChordRef = useRef(false)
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
		(incoming: readonly SubagentActivity[]) => {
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
		},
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
	/** Opens the cockpit on the rows already on screen; false when there are none. */
	const openCockpitFromCurrentRows = useCallback((): boolean => {
		const agents = subagentsRef.current
		const workflows = agentWorkflows(agents, workflowRunsRef.current)
		const currentWorkflow =
			[...workflows]
				.reverse()
				.find((workflow) =>
					workflow.agents.some(
						(agent) =>
							agent.status === 'starting' ||
							agent.status === 'queued' ||
							agent.status === 'working',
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
	}, [setAgentSurface])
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
		void listMentionableFiles(root.cwd, appLifetime.signal, {
			respectGitignore: root.respectGitignore,
		}).then((files) => {
			load.done = true
			// A later session's list supersedes this one.
			if (!appLifetime.signal.aborted && mentionLoadRef.current === load)
				setMentionCandidates(files)
		})
	}, [appLifetime])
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
	} | null>(null)
	/**
	 * A refusal handed the running reply to a fallback model. The kernel's pin
	 * holds for the rest of that reply, so a pick made now is held, not used live.
	 */
	const refusalFallbackActiveRef = useRef(false)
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
		permissionAsksRef.current = new AskQueue<PendingPermission>(
			(pending) => {
				setPermissionReviewOffset(0)
				setPermissionChoice(0)
				setPermissionReason(null)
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
	// A request that waited behind a surface that hides it (the detailed
	// transcript, the rewind and resume pickers) was not seen while it waited:
	// the settle window starts again when that surface closes.
	const promptHiddenNow =
		readingScreen || phase === 'edit' || phase === 'resume' || phase === 'unarchive'
	const promptWasHiddenRef = useRef(false)
	useEffect(() => {
		if (promptWasHiddenRef.current && !promptHiddenNow && permissionOpenedAtRef.current !== null)
			permissionOpenedAtRef.current = Date.now()
		promptWasHiddenRef.current = promptHiddenNow
	}, [promptHiddenNow])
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
			isIdle: () => stateRef.current === 'idle' && abortRef.current === null,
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
	} | null>(null)
	const scheduleReviewTokenRef = useRef(0)
	const scheduleReviewPromptRef = useRef<typeof scheduleReviewPrompt>(null)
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
	} | null>(null)
	const questionDialogRef = useRef<typeof questionDialog>(null)
	const questionDialogTokenRef = useRef(0)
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
					setSaveSkillPrompt(entry)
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
	const closeAndExit = useCallback(() => {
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
		void bounded
			.catch(() => undefined)
			.then(() => beforeExit?.())
			.catch(() => undefined)
			.finally(() => exit())
	}, [beforeExit, cancelPendingModelSwitch, exit, session])
	// What is waiting (the queue and the steers a reply has not read) is kept in
	// the conversation's own folder as it changes, so a quit or a crash does not
	// lose it; a resume puts it back in the box. See `./pending-input.ts`.
	const pendingInputStoreRef = useRef(new PendingInputStore())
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
		() => mergeUndeliveredLiveInput(roundQueueRef.current.items(), pendingSteersRef.current),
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
		pendingInputStoreRef.current.sync(pendingInputFile(), waitingMessages(), currentHeld())
	}, [queued, pendingSteers, state, pendingInputFile, waitingMessages, currentHeld])
	/**
	 * The conversation is about to be left: what waits stays in its folder for when
	 * it is resumed. On a quit the box's restored text stays with it; on a switch to
	 * another conversation the box goes with the person, so it is not left behind.
	 */
	const leaveWaitingMessages = useCallback(
		(withBox: boolean) => {
			// A command's record that waits for a turn of its own stays with this conversation.
			const waiting = roundQueueRef.current.items()
			const records = waiting.flatMap((item) =>
				item.kind === 'human' && item.shell
					? [
							{
								id: newShellRecordId(),
								owner: scopeRef.current?.sessionId,
								generation: conversationGenRef.current,
								text: item.text,
							},
						]
					: [],
			)
			if (records.length > 0) {
				keepShellRecords(records)
				replaceQueued(waiting.filter((item) => !(item.kind === 'human' && item.shell)))
			}
			pendingInputStoreRef.current.leave(
				pendingInputFile(),
				waitingMessages(),
				withBox ? currentHeld() : undefined,
			)
		},
		[currentHeld, keepShellRecords, pendingInputFile, replaceQueued, waitingMessages],
	)
	/**
	 * A resumed conversation's unsent messages go back to the box, in the order
	 * they were sent, after whatever is already typed there. They are not sent:
	 * the person decides. Returns the row to show, or undefined when nothing was
	 * waiting.
	 */
	const restoreWaitingMessages = useCallback(
		(sessionId: SessionId, from?: CliSessions): string | undefined => {
			const file = pendingInputFile(sessionId, from)
			const restored = file ? readPendingInput(file) : null
			if (!restored || !file) {
				// Text carried over from a conversation just left is the box's only copy now.
				if (heldInputRef.current) {
					pendingInputStoreRef.current.sync(file, [], currentHeld())
				}
				return undefined
			}
			const typed = boxContentRef.current
			const hadTyped = typed.text.trim().length > 0 || typed.attachments.length > 0
			const text = hadTyped ? `${typed.text.replace(/\n+$/, '')}\n${restored.text}` : restored.text
			const attachments = [...(hadTyped ? typed.attachments : []), ...restored.attachments]
			const triggers = restored.triggers
			heldInputRef.current = { phase: 'pending', text, attachments, triggers }
			pendingInputStoreRef.current.sync(file, [], currentHeld())
			composerDraftTokenRef.current += 1
			setComposerDraft({
				token: composerDraftTokenRef.current,
				text,
				...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
				...(triggers.length > 0 ? { triggers: triggers as TriggerId[] } : {}),
			})
			const n = restored.count
			return `${n} message${n === 1 ? '' : 's'} you had waiting ${n === 1 ? 'is' : 'are'} back in the box${hadTyped ? ', after what you had typed' : ''}. Press Enter to send.`
		},
		[currentHeld, pendingInputFile],
	)
	const exitNow = useCallback(() => {
		// Whatever still waits stays in the conversation's folder for the next resume.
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
		closeAndExit()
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
		// It is a question, not a panel beside the reply: the reply's end must not close it.
		retireAtTurnEndRef.current = null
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
		(options: { preserveTranscriptScreen?: boolean } = {}) => {
			// Fullscreen has no scrollback to clear and Ink's line diff must keep
			// matching the screen, so the view repaints itself instead.
			if (stdout.isTTY && !fullscreenOn) writeStdout('\x1b[2J\x1b[3J\x1b[H')
			if (!options.preserveTranscriptScreen) {
				setTranscriptScreen(false)
				setDiffScreen(null)
			}
			// The scrollback floor goes with the log it counted. <Static> is remounted
			// by the key below and has emitted nothing again; a floor that survived
			// would keep the next conversation's rows out of the live window.
			settledRef.current = 0
			setResetKey((k) => k + 1)
		},
		[stdout.isTTY, writeStdout, fullscreenOn],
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
		repaint.current = () => resetTranscript({ preserveTranscriptScreen: true })
		return () => {
			repaint.current = null
		}
	}, [repaint, resetTranscript])
	useEffect(() => {
		if (!redraw) return
		// Ink draws its whole last frame again after anything written through it.
		redraw.current = () => writeStdout('')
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
			if (stdout.isTTY && fullscreenOn) writeStdout('\x1b[?1049h\x1b[?25l')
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
	 * Every system row except the two `✻` lines goes through here: the level
	 * picks the dot's colour, and a second line, when there is one, hangs
	 * under the dot as `⎿`. No caller chooses a glyph of its own.
	 */
	const workingFolderNoticeShownRef = useRef(false)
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
	useEffect(() => {
		return session?.onSubagentMessage?.((message) => {
			if (
				previousSessionRef.current !== session ||
				scopeRef.current?.sessionId !== message.parentSessionId ||
				message.parentSessionId === leavingConversationRef.current
			) {
				// A teammate outlives a cleared conversation, and its mail is already marked read: say
				// so on screen instead of letting the answer vanish. The model of this conversation
				// does not get it, because it was written for another one.
				if (message.teammate && previousSessionRef.current === session) {
					const row = childMessageRow(message)
					pushMessage(
						'tool',
						`${row.content} (for an earlier conversation)`,
						false,
						'›',
						row.detail,
						tokenColor('text.muted'),
						row.hint,
						'agent-result',
					)
				}
				return
			}
			// A teammate's message is a row of the team's own mail (folded, in its colour); the model
			// still hears it here.
			if (!message.teammate || !session?.team?.onMail) {
				const row = childMessageRow(message)
				pushMessage(
					'tool',
					row.content,
					false,
					'›',
					row.detail,
					tokenColor('text.muted'),
					row.hint,
					'agent-result',
				)
			}
			wakeLedgerRef.current.noteChildMessage(childMessageNotice(message))
			// No `notify()`: a message queued for the next turn does not release a wait the
			// running turn is in (it is queued at `next` priority); the turn
			// takes it at its next request boundary, an idle session wakes for it below.
			setNoticeVersion((version) => version + 1)
		})
	}, [session, pushMessage])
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
				text: prompt.recallText ?? prompt.text,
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
	/**
	 * Up on an empty box, and Esc: every message waiting, the ones the reply has
	 * not read yet and the ones queued for after it, moves into the box in the
	 * order they were sent, one per line. Nothing is sent. A waiting item that is
	 * not a typed message (a notice) stays where it is, and with `messagesOnly`
	 * so does a typed command: a stop never joins text onto a command line.
	 */
	const takeAllPending = useCallback(
		(messagesOnly?: boolean): Omit<ComposerDraft, 'token'> | null => {
			const steers = activeTurnInboxRef.current?.withdraw() ?? []
			const waiting = mergeUndeliveredLiveInput(roundQueueRef.current.items(), steers)
			const taken = waiting
				.filter(isRecallableHumanPrompt)
				.filter((prompt) => !(messagesOnly && prompt.command))
			if (taken.length === 0) return null
			const leaving = new Set<QueuedPrompt>(taken)
			const remaining = waiting.filter((prompt) => !leaving.has(prompt))
			replaceQueued(remaining)
			if (remaining.length === 0) setQueuePause(null)
			const attachments = taken.flatMap((prompt) => prompt.attachments ?? [])
			const triggers = [...new Set(taken.flatMap((prompt) => prompt.triggers ?? []))]
			const texts = taken.map((prompt) => prompt.recallText ?? prompt.text)
			// Each message's pasted stretches, moved to where its text now begins.
			let at = 0
			const pasted = taken.flatMap((prompt, index) => {
				const from = at
				at += (texts[index]?.length ?? 0) + 1
				return (prompt.pasted ?? []).map(({ start, end }) => ({
					start: start + from,
					end: end + from,
				}))
			})
			return {
				text: texts.join('\n'),
				...(attachments.length > 0 ? { attachments } : {}),
				...(triggers.length > 0 ? { triggers } : {}),
				...(pasted.length > 0 ? { pasted } : {}),
				...(taken[0]?.words ? { words: true } : {}),
			}
		},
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
		(st: StreamState) => {
			if (!st.learning || skillSuggestedThisSessionRef.current) return
			const conversation = conversationLearning()
			const config = ctxRef.current.skills
			const verdict = judgeSkillSuggestion(st.learning, {
				suggest: skillSuggestOverrideRef.current ?? config?.suggest,
				...(config?.suggestMinToolCalls !== undefined
					? { minToolCalls: config.suggestMinToolCalls }
					: {}),
				planMode: st.startedInPlanMode === true || permissionModeRef.current === 'plan',
				skillUsedInConversation: conversation.skillUsed,
				proposedInConversation: conversation.proposed,
				skillFlowTurn: st.skillFlow === true,
			})
			if (!verdict.suggest) return
			const show = () => {
				const home = resolveNamzuHome()
				const admission = admitSuggestion(readSuggestionLedger(home))
				if (admission.show === 'nothing') return
				conversation.proposed = true
				skillSuggestedThisSessionRef.current = true
				writeSuggestionLedger(home, admission.next)
				pushMessage(
					'system',
					admission.show === 'proposal'
						? skillSuggestionNotice(verdict.steps, verdict.tools)
						: SUGGESTIONS_STOPPED_NOTICE,
					false,
					'✻',
					undefined,
					tokenColor('text.muted'),
				)
			}
			const points = decisionPointsRef.current
			// A decision model may withdraw a proposal the rule made (`decision.points.skill`);
			// with the point off, or no answer in time, the proposal stands as it always did.
			if (!points || points.mode('skill') === 'off' || !st.request) {
				show()
				return
			}
			void skillProposalStands(points, {
				request: st.request,
				tools: [...st.learning.tools],
				steps: verdict.steps,
			}).then((stands) => {
				if (stands) show()
			})
		},
		[conversationLearning, pushMessage],
	)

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
	}, [pushRow])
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
	}, [session, pushRow])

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

	/**
	 * Change the permission mode, now — including while a turn runs.
	 *
	 * It used to be refused until the current work settled. Shift+Tab applies at once, mid-turn, and
	 * so does this: the running
	 * turn reads the mode at every decision (`SendOptions.currentPermissionMode`),
	 * so the change governs its next tool call and every turn after. A dialog
	 * already on screen is decided under the mode it was asked under; entering
	 * plan refuses the next change the turn attempts; leaving plan re-runs
	 * nothing it refused. The change is recorded on the running turn's log as
	 * `approval_policy_changed`, which also tells the model once.
	 *
	 * `announce` is for a change asked for by name (`/permissions`), which gets
	 * a reply. Shift+Tab is a reflex key: the footer is its reply, and five presses no longer leave
	 * five transcript lines.
	 */
	/** The two modes that stop asking, as Shift+Tab and the picker see them right now. */
	const permissionAvailability = useCallback(
		(): ModeAvailability => ({
			bypass: bypassAvailableRef.current,
			auto: autoModeAvailable({
				disabled: ctx.permissionSettings?.disableAutoMode === true,
				classifierUsable: session?.autoMode?.available ?? true,
			}),
		}),
		[ctx.permissionSettings, session],
	)

	/**
	 * The mode the saved conversation last recorded, by conversation. Only plan
	 * mode is kept: a resume brings plan mode back and nothing else, so another
	 * mode is never written, and leaving plan mode writes the one record that
	 * clears it.
	 */
	const savedModeRef = useRef<{ id: string; mode: string | undefined } | null>(null)
	const saveModeIfChanged = useCallback((): void => {
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		if (!sessions || !scope || !conversationMaterializedRef.current) return
		const id = String(scope.sessionId)
		const known = savedModeRef.current?.id === id ? savedModeRef.current.mode : undefined
		const mode = permissionModeRef.current
		if (mode === known || (mode !== 'plan' && known !== 'plan')) return
		savedModeRef.current = { id, mode }
		Promise.resolve()
			.then(() => recordPermissionMode(sessions, scope.sessionId, mode))
			.catch(() => {
				if (savedModeRef.current?.id === id && savedModeRef.current.mode === mode) {
					savedModeRef.current = { id, mode: known }
				}
			})
	}, [])
	/**
	 * A conversation that was in plan mode when it was left is in plan mode when
	 * it comes back, unless the launch named a mode outright. Other modes are
	 * not brought back.
	 */
	const restoreSavedModeRef = useRef<(messages: readonly Message[], id: string) => void>(() => {})
	restoreSavedModeRef.current = (messages, id) => {
		const saved = savedPermissionMode(journalOf(messages))
		savedModeRef.current = { id, mode: saved }
		if (saved !== 'plan' || permissionModeRef.current === 'plan') return
		const source = permissionModeSourceRef.current
		if (source === 'launch-flag' || source === 'launch-bypass') return
		permissionModeRef.current = 'plan'
		permissionModeSourceRef.current = 'session'
		setPermissionModeState('plan')
		void session?.setPermissionMode?.('plan')
		rulesChanged()
	}

	const commitPermissionMode = useCallback(
		(mode: PermissionMode, announce: boolean, live = true): void => {
			if (!session?.hasProvider) return
			// The ref first: a running turn reads it at its next decision, and the
			// record below makes the change durable before that decision is made.
			permissionModeRef.current = mode
			permissionModeSourceRef.current = 'session'
			setPermissionModeState(mode)
			if (live) void session.setPermissionMode?.(mode)
			rulesChanged()
			if (!abortRef.current) saveModeIfChanged()
			if (announce) {
				pushMessage(
					'system',
					`Permissions: ${permissionModeLabel(mode)} for this conversation. ${permissionModeDescription(mode, { sandboxedShell: sandboxShellRef.current })}`,
				)
			} else if (mode === 'classify' && !autoModeNoticeShownRef.current) {
				// Shift+Tab is a reflex and its reply is the footer, but this mode
				// hands decisions to a second model, which is worth saying once.
				autoModeNoticeShownRef.current = true
				// A passing notice in the footer, not a transcript row: it describes the
				// mode now on, and a row would still be claiming that after the mode left.
				addNotice({
					key: AUTO_MODE_NOTICE_KEY,
					text: 'Auto mode: a second model checks each call you would be asked about.',
					priority: 'immediate',
				})
			}
			if (mode !== 'classify') removeNotice(AUTO_MODE_NOTICE_KEY)
		},
		[addNotice, pushMessage, removeNotice, rulesChanged, saveModeIfChanged, session],
	)

	const applyPermissionMode = useCallback(
		(mode: PermissionMode, announce = true): void => {
			if (!session?.hasProvider) {
				pushMessage('system', 'Choose a model before changing permissions.')
				return
			}
			if (mode === 'bypass' && permissionModeRef.current !== 'bypass') {
				// Opening this door is the launch's decision: a flag that names it, or
				// the operator's own default. Nothing typed here opens it.
				if (!bypassAvailableRef.current) {
					pushMessage('system', BYPASS_UNAVAILABLE_NOTICE)
					return
				}
				// Asked once per person, and only here, where it is about to start.
				if (!hasAcknowledgedBypass()) {
					if (permissionResolveRef.current !== null) {
						pushMessage('system', 'Answer the question on screen before switching to bypass.')
						return
					}
					setChoicePicker(bypassConsentPicker(announce))
					return
				}
			}
			if (mode === 'classify' && permissionModeRef.current !== 'classify') {
				if (
					!autoModeAvailable({
						disabled: ctx.permissionSettings?.disableAutoMode === true,
						classifierUsable: session.autoMode?.available ?? true,
					})
				) {
					pushMessage('system', session.autoMode?.reason ?? AUTO_UNAVAILABLE_NOTICE)
					return
				}
			}
			commitPermissionMode(mode, announce)
		},
		[commitPermissionMode, ctx.permissionSettings, pushMessage, session, setChoicePicker],
	)

	/**
	 * The classifier has blocked too many calls to be relied on. The kernel
	 * leaves the mode alone; this is the half that changes it, quietly: back to
	 * asking, with the reason in the transcript, and the footer follows.
	 */
	const handleAutoModeLimit = useCallback(
		(event: {
			readonly limit: 'consecutive' | 'total' | 'unavailable' | 'asked' | 'failed'
			readonly reason: string
		}): void => {
			// One failed check is already told to the model on the call's own refusal;
			// the terminal says it when the check keeps failing (`unavailable`) or a
			// person is asked (`asked`).
			if (event.limit === 'failed') return
			if (event.limit === 'asked') {
				// The check could not be completed; the person is asked about this
				// call instead. Nothing changes about the mode.
				pushMessage(
					'system',
					`Auto mode could not check this action, so it needs your yes: ${event.reason.replace(/, so the action was not run$/, '')}.`,
				)
				return
			}
			if (event.limit === 'unavailable') {
				checkStoppedTurnRef.current = true
				// The kernel refused the batch and ended the turn. A person who chose
				// auto keeps it. A terminal in auto only because nothing chose another
				// mode goes back to asking, as it does at the block limit, so a model
				// that cannot judge does not stop every turn for someone who never
				// picked auto.
				if (
					permissionModeSourceRef.current === 'auto-default' &&
					permissionModeRef.current === 'classify'
				) {
					commitPermissionMode('prompt', false)
					pushMessage('system', `${AUTO_MODE_DEFAULT_STOPPED_NOTICE} ${event.reason}`)
					return
				}
				pushMessage('system', `${AUTO_MODE_STOPPED_NOTICE} ${event.reason}`)
				return
			}
			if (permissionModeRef.current !== 'classify') return
			commitPermissionMode('prompt', false)
			pushMessage(
				'system',
				`${event.limit === 'consecutive' ? 'Auto mode blocked three actions in a row' : 'Auto mode has blocked twenty actions in this conversation'}, so Namzu will ask before changes again. ${event.reason}`,
			)
		},
		[commitPermissionMode, pushMessage],
	)

	/**
	 * One effort and hypermode choice, said once. A pick writes the command as
	 * typed and one `⎿` row under it when it finishes; a pick that changed both
	 * the level and hypermode is one row ("... · Hypermode on"), and one that
	 * changed only hypermode writes only the hypermode line. `effort` is left out
	 * to keep the level, `null` is the provider default. A level shortcut has no
	 * typed command, so it writes the row alone.
	 */
	const applyEffortChoice = useCallback(
		(choice: {
			readonly command?: string
			readonly effort?: ReasoningEffort | null
			readonly hypermode?: boolean
			readonly selectedSession?: AgentSession
		}): void => {
			const { command, selectedSession } = choice
			const say = (text: string): void => {
				if (command) pushCommandResult(command, text)
				else pushMessage('system', text)
			}
			const changesLevel = choice.effort !== undefined
			let wantHypermode = choice.hypermode
			let refusal: string | undefined
			if (wantHypermode === true) {
				refusal = hypermodeRefusal(ctx)
				if (refusal) wantHypermode = undefined
			}
			if (!session?.hasProvider) {
				pushMessage(
					'system',
					changesLevel
						? 'No model is connected yet — pick a provider with /model before changing reasoning effort.'
						: 'No model is connected yet — pick a provider with /model before turning hypermode on.',
				)
				return
			}
			if (selectedSession !== undefined && selectedSession !== session) {
				pushMessage(
					'system',
					changesLevel
						? 'Reasoning effort was not changed: the selected model is no longer active.'
						: 'Hypermode was not changed: the selected model is no longer active.',
				)
				return
			}
			if (
				changesLevel &&
				choice.effort &&
				!session.reasoningEffortLevels?.includes(choice.effort)
			) {
				pushMessage(
					'system',
					`Reasoning effort was not changed: ${choice.effort} is not offered by every usable provider-chain member for this model.`,
				)
				if (refusal) pushMessage('system', refusal)
				return
			}
			// A reply being written has already taken its level and its hypermode; the
			// pick is read again when the next message starts, so it is never refused
			// and never changes the request in flight.
			const replyRunning = state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()
			const hasLevels = (session.reasoningEffortLevels?.length ?? 0) > 0
			let effortNow = reasoningEffortRef.current
			let text = ''
			if (changesLevel) {
				const effort = choice.effort ?? undefined
				setReasoningEffort(effort)
				effortNow = effort
				text = effort
					? `Set effort level to ${effort} (this conversation): ${reasoningEffortDescription(effort)}`
					: `Effort level set to default (this conversation): ${reasoningEffortDescription(undefined)}`
				if (wantHypermode !== undefined) text += hypermodeTail(wantHypermode)
			}
			if (wantHypermode !== undefined) {
				const newlyEnabled = wantHypermode && !hypermodeRef.current
				setHypermode(wantHypermode)
				if (newlyEnabled) setHypermodeActivation((activation) => activation + 1)
				if (!changesLevel) {
					text = wantHypermode
						? hypermodeOnMessage(effortNow, hasLevels)
						: hypermodeOffMessage(effortNow, hasLevels)
				}
			}
			if (text) say(replyRunning ? `${text} It applies from your next message.` : text)
			if (refusal) pushMessage('system', refusal)
		},
		[
			ctx,
			hasUnsettledTurn,
			pushCommandResult,
			pushMessage,
			session,
			setHypermode,
			setReasoningEffort,
			state,
		],
	)

	const applyReasoningEffort = useCallback(
		(effort: ReasoningEffort | undefined, selectedSession?: AgentSession, command?: string): void =>
			applyEffortChoice({
				effort: effort ?? null,
				...(selectedSession ? { selectedSession } : {}),
				...(command ? { command } : {}),
			}),
		[applyEffortChoice],
	)

	// The saved `hypermode: true` could not start the mode because workflows are off: say so once.
	const hypermodeStartNoteRef = useRef(false)
	useEffect(() => {
		if (hypermodeStartNoteRef.current) return
		hypermodeStartNoteRef.current = true
		const note = initialCtx.hypermode === true ? hypermodeRefusal(initialCtx) : undefined
		if (note) pushMessage('system', note)
	}, [initialCtx, pushMessage])

	/**
	 * `/fast` and `/ultrafast`: each toggles its own tier for this conversation,
	 * so `/fast` on ultrafast switches to fast. Turning one on is refused, with
	 * the reason, when the provider, endpoint or model cannot take it; it is
	 * never saved.
	 */
	const applyFastMode = useCallback(
		async (tier: FastTier, on?: boolean, command?: string): Promise<void> => {
			const say = (text: string): void => {
				if (command) pushCommandResult(command, text)
				else pushMessage('system', text)
			}
			if (!session?.hasProvider) {
				pushMessage('system', 'No model is connected yet — pick a provider with /model first.')
				return
			}
			const was = fastModeRef.current
			const label = tier === 'ultrafast' ? 'Ultrafast' : 'Fast mode'
			if (on === false && was === undefined) {
				say(`${label} is already off.`)
				return
			}
			if (on === true && was === tier) {
				say(`${label} is already on.`)
				return
			}
			// `off` ends whichever tier is running, not only the one named.
			const wanted = on === false ? undefined : requestedFastTier(was, tier)
			if (wanted === undefined) {
				setFastMode(undefined)
				if (was !== undefined) say(fastOffMessage(was))
				return
			}
			const verdict = await fastModeVerdict(
				session.providerId,
				session.modelSummary,
				await fastModeOptionsFor(session, wanted),
			)
			if (!verdict.ok) {
				pushMessage('system', verdict.reason)
				return
			}
			setFastMode(verdict.tier)
			say(fastOnMessage(verdict))
		},
		[pushCommandResult, pushMessage, session, setFastMode],
	)

	/** Alt+T: thinking off is the model's `none` level; on puts back the level it had. */
	const toggleThinking = useCallback((): void => {
		const note = (text: string): void =>
			addNotice({
				key: 'thinking-toggle',
				text,
				priority: 'immediate',
				timeoutMs: 4_000,
			})
		const levels = session?.reasoningEffortLevels
		if (!session?.hasProvider || !levels?.length) {
			note('This model has no thinking setting')
			return
		}
		if (!levels.includes('none')) {
			note('Thinking cannot be switched off for this model · /effort sets how much it thinks')
			return
		}
		if (
			state !== 'idle' ||
			abortRef.current !== null ||
			hasUnsettledTurn() ||
			permissionResolveRef.current !== null ||
			compactingRef.current
		) {
			note('Wait for the reply to finish before changing thinking')
			return
		}
		if (reasoningEffortRef.current === 'none') {
			setReasoningEffort(thinkingOffFromRef.current)
			thinkingOffFromRef.current = undefined
			note('Thinking on')
			return
		}
		thinkingOffFromRef.current = reasoningEffortRef.current
		setReasoningEffort('none')
		note('Thinking off')
	}, [addNotice, hasUnsettledTurn, session, setReasoningEffort, state])

	const stepReasoningEffort = useCallback(
		(direction: 'lower' | 'raise'): void => {
			const levels = session?.reasoningEffortLevels
			if (!session?.hasProvider || levels === undefined || levels.length === 0) {
				pushMessage(
					'system',
					'Reasoning shortcuts are unavailable because the current provider chain has no exact non-empty effort menu.',
				)
				return
			}
			const selected = reasoningEffortRef.current
			const anchor =
				selected !== undefined && levels.includes(selected)
					? selected
					: session.reasoningEffortDefault
			if (anchor === undefined || !levels.includes(anchor)) {
				pushMessage(
					'system',
					'Reasoning shortcuts are unavailable because the provider chain does not publish one exact default. Use /effort to choose a level explicitly.',
				)
				return
			}
			const index = levels.indexOf(anchor)
			const next = direction === 'raise' ? levels[index + 1] : levels[index - 1]
			if (next === undefined) {
				pushMessage(
					'system',
					`Reasoning is already at the ${direction === 'raise' ? 'highest' : 'lowest'} shortcut level (${anchor}).`,
				)
				return
			}
			if (direction === 'raise' && (next === 'max' || next === 'ultra')) {
				pushMessage(
					'system',
					`${next} is an advanced reasoning level. Choose it explicitly with /effort.`,
				)
				return
			}
			applyReasoningEffort(next)
		},
		[applyReasoningEffort, pushMessage, session],
	)

	const recordFeedback = useCallback(
		(sessionId: SessionId, messageIdValue: string, rating: 'good' | 'bad', note?: string) => {
			const sessions = sessionsRef.current
			if (!sessions) {
				pushSystem('error', 'Could not record feedback: this conversation is not being saved.')
				return
			}
			// Feedback lives beside the conversation's log (`<session-id>/feedback/`)
			// and is checked against it: a rating names a message that log holds.
			// Bound to the exact conversation captured with the streamed message;
			// `/resume` may change the active scope before a delayed click.
			const store = new DiskMessageFeedbackStore({ paths: sessions.paths })
			const messageId = messageIdValue as MessageId
			void (async () => {
				try {
					// A later rating replaces the first. Read-then-write preserves the
					// store's owner-version collision check instead of blind overwrite.
					const current = (await store.listMessageFeedback({ sessionId })).find(
						(record) => record.messageId === messageId,
					)
					const record = await store.putMessageFeedback({
						sessionId,
						messageId,
						rating,
						...(note ? { note } : {}),
						expectedVersion: current?.ownerVersion ?? 0,
					})
					pushMessage('system', `Recorded ${record.rating} for ${record.messageId}.`)
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not record feedback.'))
				}
			})()
		},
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

	const removeStoredCredential = useCallback(
		(target: SubscriptionProviderId | 'google' | 'all' | ApiKeyLogoutTarget): void => {
			if (isApiKeyLogoutTarget(target)) {
				const id = target.slice('key:'.length) as ProviderId
				const had = readStoredApiKey(id) !== null
				try {
					clearStoredApiKey(id)
				} catch (error) {
					pushSystem('error', explainFailure(error, `Could not remove ${homePath(apiKeysPath())}.`))
					return
				}
				pushMessage(
					'system',
					describeApiKeyLogout(PROVIDER_REGISTRY[id].label, homePath(apiKeysPath()), had),
				)
				return
			}
			if (target === 'm365copilot') {
				let had = false
				try {
					had = clearStoredM365Credential()
				} catch (error) {
					pushSystem(
						'error',
						explainFailure(error, `Could not remove ${homePath(m365CredentialPath())}.`),
					)
					return
				}
				pushMessage('system', describeM365Logout(homePath(m365CredentialPath()), had))
				return
			}
			const path = target === 'google' ? googleApiKeyPath() : credentialsPath()
			const hadClaude = readStoredSubscriptionCredential() !== null
			const hadCodex = readStoredCodexCredential() !== null
			const hadGoogleKey = readStoredGoogleApiKey() !== null
			if (target === 'all') {
				const hadKeys = listStoredApiKeyProviders().length > 0
				const failures: string[] = []
				try {
					clearAllStoredApiKeys()
				} catch (error) {
					failures.push(explainFailure(error, `${apiKeysPath()}.`))
				}
				try {
					clearAllStoredCredentials()
				} catch (error) {
					failures.push(explainFailure(error, `${credentialsPath()}.`))
				}
				let hadM365 = false
				try {
					hadM365 = clearStoredM365Credential()
				} catch (error) {
					failures.push(explainFailure(error, `${m365CredentialPath()}.`))
				}
				try {
					clearStoredGoogleApiKey()
				} catch (error) {
					failures.push(explainFailure(error, `${googleApiKeyPath()}.`))
				}
				if (failures.length > 0) {
					pushMessage(
						'system',
						`Some stored credentials could not be removed: ${failures.join('; ')}. Check both stores before retrying.`,
					)
					return
				}
				pushMessage(
					'system',
					describeAllCredentialsLogout(
						path,
						googleApiKeyPath(),
						hadClaude || hadCodex || hadGoogleKey || hadKeys || hadM365,
						apiKeysPath(),
					),
				)
				if (hadClaude || hadCodex) {
					void runProbeRef.current?.({
						signedOut: [
							...(hadClaude ? (['anthropic'] as const) : []),
							...(hadCodex ? (['codex'] as const) : []),
						],
					})
				}
				return
			}
			try {
				if (target === 'anthropic') clearStoredSubscriptionCredential()
				else if (target === 'codex') clearStoredCodexCredential()
				else clearStoredGoogleApiKey()
			} catch (error) {
				pushSystem('error', explainFailure(error, `Could not remove ${homePath(path)}.`))
				return
			}
			pushMessage(
				'system',
				describeProviderLogout(
					path,
					target,
					target === 'anthropic' ? hadClaude : target === 'codex' ? hadCodex : hadGoogleKey,
				),
			)
			if ((target === 'anthropic' && hadClaude) || (target === 'codex' && hadCodex)) {
				void runProbeRef.current?.({ signedOut: [target] })
			}
		},
		[pushMessage, pushSystem],
	)

	/** Publish one recoverable, read-only tombstone before leaving the TUI. */
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const archiveCurrentConversation = useCallback((): void => {
		if (conversationMutationRef.current) return
		const sessions = sessionsRef.current
		const sessionId = scopeRef.current?.sessionId
		if (!sessions || !sessionId || !conversationMaterializedRef.current) {
			pushMessage(
				'system',
				!conversationMaterializedRef.current
					? 'There is no conversation to archive yet — send a message first.'
					: 'Cannot archive this conversation because it is not being saved.',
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
				'A reply, queued message, summary or export is still running. Wait for it to finish, then archive.',
			)
			return
		}

		const generation = conversationGenRef.current
		conversationMutationRef.current = 'archive'
		setConversationMutation('archive')
		void (async () => {
			let archived = false
			try {
				await persistenceTailRef.current
				if (
					conversationGenRef.current !== generation ||
					scopeRef.current?.sessionId !== sessionId ||
					hasUnsettledTurn(generation) ||
					roundQueueRef.current.items().length > 0
				) {
					throw new Error('the active conversation changed before archive publication')
				}
				await archiveConversation(sessions, sessionId)
				archived = true
				goalActivation.clear()
				onExitSummary?.({})
				closeAndExit()
			} catch (error) {
				pushMessage(
					'system',
					error instanceof ConversationIndexRefreshError
						? error.message
						: explainFailure(error, 'Could not archive this conversation.'),
				)
			} finally {
				if (!archived && conversationMutationRef.current === 'archive') {
					conversationMutationRef.current = null
					setConversationMutation(null)
				}
			}
		})()
	}, [exit, goalActivation, hasUnsettledTurn, onExitSummary, pushMessage, state])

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

	/** The one thing a key on the plugin screen can ask the session for: turn a plugin on or off, or remember its state. */
	const runPluginEffect = (screen: PluginScreenState, effect: ScreenEffect): void => {
		// A server's action is the command of the same name, so it waits and reports as typed.
		if (effect.kind === 'mcp') {
			setPluginScreen(null)
			setChoicePicker(null)
			handleSubmitRef.current?.(`/mcp ${effect.verb} ${effect.name}`, undefined, 'submit', {
				source: 'keybinding',
			})
			return
		}
		const owner = session
		if (!owner?.plugins) return
		if (state !== 'idle' || permission) {
			setPluginScreen(
				withNotice(screen, 'Wait for the current reply and permission prompts to finish.'),
			)
			return
		}
		const pending = pluginScreenWaiting(
			screen,
			effect.kind === 'plugin-remember'
				? 'Saving plugin setting…'
				: effect.enabled
					? 'Enabling plugin…'
					: 'Disabling plugin…',
		)
		setPluginScreen(pending)
		const generation = conversationGenRef.current
		const change =
			effect.kind === 'plugin-remember'
				? owner.plugins.rememberState(effect.name)
				: owner.plugins.setEnabled(effect.name, effect.enabled)
		const stillHere = () =>
			!appLifetime.signal.aborted &&
			conversationGenRef.current === generation &&
			pluginScreenRef.current === pending
		void change.then(
			() => {
				if (!stillHere()) return
				setPluginScreen(withNotice(refreshScreen(pending, pluginScreenInputs(owner)), undefined))
			},
			(error: unknown) => {
				if (!stillHere()) return
				setPluginScreen(
					withNotice(
						refreshScreen(pending, pluginScreenInputs(owner)),
						explainFailure(error, 'Could not change plugin.'),
					),
				)
			},
		)
	}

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
		(index: number): void => {
			const picker = choicePickerRef.current
			if (!picker) return
			const value = picker.values[index]
			if (index < 0 || index >= picker.values.length) return
			if (picker.options[index]?.disabledReason) return
			if (picker.kind === 'memory') {
				if (picker.owner !== session) return
				const manage = picker.owner.storedMemories
				if (!manage) return
				const finish = (text: string): void => {
					setChoicePicker(null)
					pushMessage('system', text)
				}
				const failed = (err: unknown): void => {
					setChoicePicker(null)
					pushSystem('error', explainFailure(err, 'Could not change memory.'))
				}
				const inHistory = (items: readonly ManagedMemory[]): boolean =>
					historyHoldsAnyMemory(
						turnContextEntries(modelHistoryRef.current, RECALLED_MEMORY_KEY),
						items,
					)
				if (picker.step === 'list') {
					setSelectedChoice(0)
					if (value === DELETE_ALL) {
						setChoicePicker({
							...memoryAllConfirm(picker.owner, picker.items),
							back: picker,
						})
						return
					}
					if (value === DELETE_ALL_RECORDED) {
						setChoicePicker({
							...memoryRecordedConfirm(picker.owner, picker.items),
							back: picker,
						})
						return
					}
					const item = picker.items.find((entry) => entry.id === value)
					if (item)
						setChoicePicker({
							...memoryActionsPicker(picker.owner, picker.items, item),
							back: picker,
						})
					return
				}
				const target = picker.target
				if (picker.step === 'actions' && target) {
					if (value === 'restore' && manage.restore) {
						void manage
							.restore(target)
							.then((outcome) => finish(restoreOutcomeLine(target, outcome)), failed)
						return
					}
					if (value === 'show') {
						void manage
							.read(target)
							.then(
								(body) =>
									finish(
										body === undefined
											? `“${memoryLabel(target)}” is already gone.`
											: renderMemoryDetail(target, body),
									),
								failed,
							)
						return
					}
					setSelectedChoice(1)
					setChoicePicker({
						...memoryDeleteConfirm(picker.owner, picker.items, target),
						back: picker,
					})
					return
				}
				if (picker.step === 'confirm' && target) {
					if (value !== 'delete') {
						setChoicePicker(null)
						return
					}
					void manage
						.remove(target)
						.then(
							(outcome) => finish(deleteOutcomeLine(target, outcome, inHistory([target]))),
							failed,
						)
					return
				}
				if (picker.step === 'confirm-recorded') {
					if (value !== 'delete') {
						setChoicePicker(null)
						return
					}
					const recorded = recordedMemories(picker.items)
					void manage
						.removeRecorded(picker.items)
						.then((result) => finish(deleteRecordedLine(result, inHistory(recorded))), failed)
					return
				}
				if (picker.step === 'confirm-all') {
					if (value !== 'delete') {
						setChoicePicker(null)
						return
					}
					void manage
						.removeAll(picker.items)
						.then((result) => finish(deleteAllLine(result, inHistory(picker.items))), failed)
				}
				return
			}
			if (picker.kind === 'review-preset') {
				if (reviewChoiceInFlightRef.current) return
				if (value === 'custom') {
					setChoicePicker(null)
					composerDraftTokenRef.current += 1
					setComposerDraft({
						token: composerDraftTokenRef.current,
						text: '/review ',
					})
					return
				}

				const operation = {}
				reviewChoiceInFlightRef.current = operation
				void (async () => {
					try {
						if (value === 'base-branch') {
							const listing = await listReviewBranches(ctx.cwd)
							if (
								appLifetime.signal.aborted ||
								reviewChoiceInFlightRef.current !== operation ||
								choicePickerRef.current !== picker
							)
								return
							if (!listing || listing.branches.length === 0) {
								setChoicePicker(null)
								pushMessage(
									'system',
									'No local branch is available for comparison in this working directory.',
								)
								return
							}
							setSelectedChoice(0)
							setChoicePicker({
								kind: 'review-branch',
								back: picker,
								title: 'Select a base branch',
								notice: `Current branch: ${listing.current}`,
								values: listing.branches,
								options: listing.branches.map((branch) => ({
									label: branch,
									description: `${listing.current} → ${branch}`,
								})),
							})
							return
						}
						if (value === 'commit') {
							const commits = await listReviewCommits(ctx.cwd)
							if (
								appLifetime.signal.aborted ||
								reviewChoiceInFlightRef.current !== operation ||
								choicePickerRef.current !== picker
							)
								return
							if (!commits || commits.length === 0) {
								setChoicePicker(null)
								pushMessage('system', 'No commit is available to review in this working directory.')
								return
							}
							setSelectedChoice(0)
							setChoicePicker({
								kind: 'review-commit',
								back: picker,
								title: 'Select a commit to review',
								values: commits,
								options: commits.map((commit) => ({
									label: commit.title,
									description: commit.sha.slice(0, 12),
								})),
							})
							return
						}

						const review = await reviewRequest(ctx.cwd, { kind: 'uncommitted' })
						if (
							appLifetime.signal.aborted ||
							reviewChoiceInFlightRef.current !== operation ||
							choicePickerRef.current !== picker
						)
							return
						if ('reason' in review) {
							setChoicePicker(null)
							pushMessage('system', review.reason)
							return
						}
						advanceQueueContinuation()
						enqueueQueued({ kind: 'human', text: review.prompt })
						setChoicePicker(null)
					} finally {
						if (reviewChoiceInFlightRef.current === operation) {
							reviewChoiceInFlightRef.current = null
						}
					}
				})()
				return
			}
			if (picker.kind === 'review-branch') {
				if (reviewChoiceInFlightRef.current) return
				const branch = value as string
				const operation = {}
				reviewChoiceInFlightRef.current = operation
				void (async () => {
					try {
						const review = await reviewRequest(ctx.cwd, { kind: 'branch', branch })
						if (
							appLifetime.signal.aborted ||
							reviewChoiceInFlightRef.current !== operation ||
							choicePickerRef.current !== picker
						)
							return
						if ('reason' in review) {
							setChoicePicker(null)
							pushSystem('error', review.reason)
							return
						}
						advanceQueueContinuation()
						enqueueQueued({ kind: 'human', text: review.prompt })
						setChoicePicker(null)
					} finally {
						if (reviewChoiceInFlightRef.current === operation) {
							reviewChoiceInFlightRef.current = null
						}
					}
				})()
				return
			}
			if (picker.kind === 'review-commit') {
				advanceQueueContinuation()
				enqueueQueued({
					kind: 'human',
					text: commitReviewPrompt((value as ReviewCommit).sha),
				})
				setChoicePicker(null)
				return
			}
			setChoicePicker(null)
			if (picker.kind === 'model-live') {
				chooseModelRef.current(`${picker.provider}/${value as string}`)
				return
			}
			if (picker.kind === 'decision-setup') {
				decisionChooseRef.current?.(value as string, picker.step)
				return
			}
			if (picker.kind === 'resume-goal') {
				if (value === 'resume' && scopeRef.current?.sessionId === picker.sessionId)
					commandPickerSubmitRef.current('/goal resume')
				return
			}
			if (picker.kind === 'command') {
				const command = value as CommandPickerEntry
				if (command.problem) {
					pushMessage('system', `Cannot run /${command.name}: ${command.problem}`)
					return
				}
				commandPickerSubmitRef.current(`/${command.name}`)
				const child = choicePickerRef.current
				if (child) setChoicePicker({ ...child, back: picker })
				return
			}
			if (picker.kind === 'peers-network') {
				const action = picker.actions[Number(value)]
				const control = networkRef.current?.control
				const peers = peersRef.current
				const said = (text: string) => pushMessage('system', text)
				const failed = (error: unknown) =>
					pushSystem('error', explainFailure(error, 'That did not work.'))
				if (!action) return
				switch (action.kind) {
					case 'cancel-join':
						void control
							?.cancelJoin()
							.then((was) =>
								said(was ? 'Withdrew the request to join.' : 'No request to join is waiting.'),
							)
							.catch(failed)
						break
					case 'join-nearby':
						void control
							?.add(`${action.network.host}:${action.network.port}`)
							.then(() =>
								said(
									`Asked ${action.network.host} to let this machine join. Allow it on one of your other machines.`,
								),
							)
							.catch(failed)
						break
					case 'allow-join':
						void control
							?.allow(action.request.requestId)
							.then(() => said(`Allowed ${action.request.name} to join your Namzu network.`))
							.catch(failed)
						break
					case 'allow-join-trust':
						void control
							?.allow(action.request.requestId, { trust: action.name })
							.then(() =>
								said(
									`Allowed ${action.request.name} to join your Namzu network. This network is trusted as "${action.name}": new machines here join without asking. /peers lists it; "Stop trusting" removes it.`,
								),
							)
							.catch(failed)
						break
					case 'untrust-network':
						void control
							?.untrust(action.network.name)
							.then(() =>
								said(
									`Stopped trusting ${action.network.name}. New machines on it will ask for an Allow again.`,
								),
							)
							.catch(failed)
						break
					case 'deny-join':
						void control
							?.deny(action.request.requestId)
							.then(() => said(`Denied ${action.request.name}.`))
							.catch(failed)
						break
					case 'allow-held-remote':
						void control
							?.allowHeld(action.mail.id)
							.then(() => said('Allowed once: the message was delivered.'))
							.catch(failed)
						break
					case 'deny-held-remote':
						void control
							?.denyHeld(action.mail.id)
							.then(() => said('Denied: the sender was told.'))
							.catch(failed)
						break
					case 'allow-held-local':
						said(
							peers?.allowHeld(action.mail.id)
								? 'Allowed once: the message is in the inbox.'
								: 'That message is no longer waiting.',
						)
						break
					case 'deny-held-local':
						peers?.denyHeld(action.mail.id)
						said('Denied: the sender was told.')
						break
				}
				return
			}
			if (picker.kind === 'workflow-runs') {
				const run = workflowRunsRef.current.find((item) => item.runId === value)
				if (run && !openWorkflowFromRail(run.groupId)) {
					pushMessage('system', 'That workflow has nothing to show yet.')
				}
				return
			}
			if (picker.kind === 'leave') {
				setSelectedChoice(0)
				setChoicePicker(null)
				if (value === 'stop') picker.leave()
				return
			}
			if (picker.kind === 'archive-conversation') {
				if (value === 'archive') archiveCurrentConversation()
				return
			}
			if (picker.kind === 'config-setting-change') {
				if (value === 'cancel') {
					pushMessage('system', 'Not changed.')
					return
				}
				void import('../config/setting-cli.js').then(({ planSettingChange }) => {
					const plan = planSettingChange(picker.change.key, picker.change.text)
					if (!plan.ok) {
						pushMessage('system', plan.error)
						return
					}
					try {
						pushCommandResult('/config', plan.applyForScreen())
					} catch (error) {
						pushMessage('system', (error as Error).message)
					}
				})
				return
			}
			if (picker.kind === 'export-destination') {
				if (value === 'clipboard') {
					runConversationExport({ kind: 'clipboard' })
					return
				}
				const sessionId = scopeRef.current?.sessionId
				if (!sessionId) {
					pushMessage('system', 'Cannot export this conversation because it is not being saved.')
					return
				}
				textPromptTokenRef.current += 1
				setTextPrompt({
					token: textPromptTokenRef.current,
					kind: 'export-file',
					title: 'Save conversation',
					placeholder: 'Type a Markdown filename and press Enter',
					emptyNotice: 'A filename is required. Press Esc to cancel.',
					initialValue: `namzu-conversation-${sessionId}.md`,
					sessionId,
				})
				return
			}
			if (picker.kind === 'bypass-consent') {
				if (value === 'accept') {
					try {
						acknowledgeBypass()
					} catch {
						// An unwritable home costs a repeat of the question next time.
					}
					commitPermissionMode('bypass', picker.announce)
				}
				return
			}
			if (picker.kind === 'permission-mode') {
				if (value === 'more') {
					const child = permissionPicker(
						permissionModeRef.current,
						true,
						permissionAvailability(),
						sandboxShellRef.current,
					)
					setSelectedChoice(
						Math.max(
							0,
							child.options.findIndex((option) => option.current),
						),
					)
					setChoicePicker({ ...child, back: picker })
					return
				}
				if (value === 'rules') {
					commandPickerSubmitRef.current('/permissions rules')
					return
				}
				applyPermissionMode(value as PermissionMode)
				return
			}
			if (picker.kind === 'agent-view-command') {
				if (value !== 'run') return
				// The draft held the line while the question was open; the command
				// takes it now.
				composerDraftTokenRef.current += 1
				setComposerDraft({ token: composerDraftTokenRef.current, text: '' })
				mainCommandConfirmedRef.current = picker.line
				commandPickerSubmitRef.current(picker.line)
				return
			}
			if (picker.kind === 'theme') {
				applyThemeChoice(value as ThemeSetting)
				return
			}
			if (picker.kind === 'feedback-rating') {
				recordFeedback(picker.sessionId, picker.messageId, value as 'good' | 'bad')
				return
			}
			if (picker.kind === 'credential-logout') {
				removeStoredCredential(value as SubscriptionProviderId | 'google' | ApiKeyLogoutTarget)
				return
			}
			if (
				picker.kind === 'account' ||
				picker.kind === 'account-add' ||
				picker.kind === 'account-provider' ||
				picker.kind === 'account-remove'
			) {
				accountActionsRef.current?.choose(picker, value as string)
				return
			}
			// The skills screen has its own keys and never reaches here.
			if (
				picker.kind === 'skills-manager' ||
				picker.kind === 'plugin-screen' ||
				picker.kind === 'schedule-screen'
			)
				return
			if (picker.kind === 'reasoning-effort' && value === HYPERMODE_VALUE) {
				// Choosing the row means on, and choosing it again keeps it on. When Tab
				// flipped the row first, Enter applies what the row now shows.
				applyEffortChoice({
					command: '/effort',
					hypermode: picker.hypermodeTabbed === true ? (picker.hypermodePending ?? true) : true,
					...(picker.selectedSession ? { selectedSession: picker.selectedSession } : {}),
				})
				return
			}
			const pending =
				picker.kind === 'reasoning-effort'
					? (picker.hypermodePending ?? hypermodeRef.current)
					: false
			applyEffortChoice({
				command: '/effort',
				effort: (value as ReasoningEffort | undefined) ?? null,
				...(pending !== hypermodeRef.current ? { hypermode: pending } : {}),
				...(picker.kind === 'reasoning-effort' && picker.selectedSession
					? { selectedSession: picker.selectedSession }
					: {}),
			})
		},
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

	const sendCopyRequest = useCallback(
		(index: number) => {
			const picker = copyPickerRef.current
			const target = picker?.targets[index]
			if (!picker || !target) return
			// Release the overlay synchronously before its transcript notice lands.
			// The queue pump still observes React state and can proceed only after
			// this event has finished publishing the result.
			setCopyPicker(null)
			const origin =
				picker.provenance === 'persisted'
					? 'the latest saved reply'
					: 'the latest normally completed answer'
			const selection = target.kind === 'whole' ? origin : `${target.label} from ${origin}`
			void clipboard.copy(target.text).then((outcome) => {
				if (!outcome) return
				const { text, ok } = describeCopy(outcome, bypassKey(process.env), selection)
				if (ok) pushMessage('system', text)
				else pushSystem('error', text)
			})
		},
		[clipboard, pushMessage, setCopyPicker, pushSystem],
	)

	// The decision points the operator turned on; every point is off unless `decision.points`
	// names it, and with no `decision` block there is no model to ask.
	const decisionPointsRef = useRef<DecisionPoints | null>(null)
	if (decisionPointsRef.current === null) {
		decisionPointsRef.current = createDecisionPoints({
			model: maybeCreateDecisionModel(ctx.decision, process.env, { sessionId: decisionSessionId }),
			...(ctx.decision ? { provider: ctx.decision.provider } : {}),
			modes: ctx.decision?.points,
		})
	}
	const sendTerminalNotification = useCallback(
		(notification: TerminalNotification, turnMs?: number, reply?: string) => {
			// The hooks hear about every moment the operator's attention is wanted,
			// whether or not a terminal notification is configured: a script may be
			// the only thing that reaches them.
			if (notification.kind === 'approval-required') {
				session?.notifyHooks?.({
					type: 'approval_required',
					message: 'A tool call is waiting for approval.',
				})
			} else if (notification.kind === 'idle-prompt') {
				session?.notifyHooks?.({
					type: 'idle_prompt',
					message: 'Namzu is waiting for your input.',
				})
			} else {
				session?.notifyHooks?.({
					type: 'turn_settled',
					message:
						notification.outcome === 'completed'
							? 'The turn completed.'
							: notification.outcome === 'stopped'
								? 'The turn stopped and needs attention.'
								: 'The turn failed.',
				})
			}
			// The chime is its own setting: it neither needs nor implies a terminal notification.
			const sound = { enabled: ctx.tui?.sound !== false, isTTY: stdout.isTTY }
			const points = decisionPointsRef.current
			if (
				reply !== undefined &&
				sound.enabled &&
				notification.kind === 'turn-settled' &&
				notification.outcome === 'completed' &&
				points?.mode('notify') !== 'off'
			) {
				// Beside the length rule: the model reads the end of the reply and says whether it
				// needs the person. In `shadow` only the log hears; in `on` a confident answer
				// overrides the rule. No answer in time leaves the rule alone.
				void points
					?.ask(
						notifyWorthyQuestion({
							reply,
							turnMs: turnMs ?? 0,
							rule: soundFor(notification, turnMs) !== undefined,
						}),
					)
					.then((p) => playMoment(notification, turnMs, { ...sound, verdict: verdictOf(p) }))
			} else playMoment(notification, turnMs, sound)
			if (!terminalNotificationEnabled(ctx.tui?.notifications, notification)) return
			const result = writeTerminalNotification(
				notification,
				ctx.tui?.notificationMethod ?? 'osc9',
				{ isTTY: stdout.isTTY, write: writeStdout },
			)
			// Unset is the default, not a request: a stream that cannot show a notice is no news.
			if (
				result.kind === 'request-sent' ||
				notificationFailureShownRef.current ||
				ctx.tui?.notifications === undefined
			)
				return

			notificationFailureShownRef.current = true
			pushMessage(
				'system',
				result.kind === 'unavailable'
					? `Terminal notifications are configured but unavailable — ${result.detail}. No further notification failures will be shown.`
					: `Could not send a terminal notification request: ${result.detail}. No further notification failures will be shown.`,
			)
		},
		[ctx.tui, pushMessage, session, stdout.isTTY, writeStdout],
	)

	// The model's own notification (`push_notification`): sent only when the setting names
	// `agent-message`, and not while the person is at the keyboard, where the reply reaches them.
	agentNotifyRef.current = (message) => {
		if (!agentNotificationEnabled(ctx.tui?.notifications)) return { status: 'disabled' }
		if (Date.now() - lastKeyAtRef.current < AGENT_NOTIFICATION_PRESENCE_MS)
			return { status: 'user-present' }
		const result = writeAgentTerminalNotification(message, ctx.tui?.notificationMethod ?? 'osc9', {
			isTTY: stdout.isTTY,
			write: writeStdout,
		})
		return result.kind === 'request-sent'
			? { status: 'sent' }
			: { status: 'unavailable', detail: `the terminal cannot show one (${result.detail}).` }
	}

	// The approval notice (terminal and hooks) is held back: it goes out only
	// when a dialog has been open for 6 s with no keypress, and not at all if
	// it was answered first. `ApprovalNotifier` owns the rule.
	const pauseClockRef = useRef(new PauseClock())
	const approvalSendRef = useRef(sendTerminalNotification)
	approvalSendRef.current = sendTerminalNotification
	const approvalNotifierRef = useRef<ApprovalNotifier | null>(null)
	if (approvalNotifierRef.current === null) {
		approvalNotifierRef.current = new ApprovalNotifier({
			now: Date.now,
			setTimer: (run, ms) => {
				const handle = setTimeout(run, ms)
				handle.unref?.()
				return handle
			},
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			lastInteractionAt: () => lastKeyAtRef.current,
			isDialogOpen: () =>
				permissionResolveRef.current !== null ||
				questionDialogRef.current !== null ||
				choicePickerRef.current !== null ||
				planPromptRef.current !== null ||
				scheduleReviewPromptRef.current !== null ||
				saveSkillPromptRef.current !== null,
			send: () => approvalSendRef.current({ kind: 'approval-required' }),
		})
	}
	const announceApproval = useCallback(() => approvalNotifierRef.current?.dialogOpened(), [])
	useEffect(() => () => approvalNotifierRef.current?.dispose(), [])

	// What the reply being written needs to know of the screen: how wide its text
	// is, how tall the window, and whether finished parts are printed as it goes.
	// The context is worked out in render (below, once the live furniture is known) and handed to this
	// ref when the render is committed, before any reply event can read it.
	const flowRef = useRef<FlowContext | undefined>(undefined)
	const flowFreeze =
		!fullscreenOn && !rawOutput && stdout.isTTY === true && terminal.rows !== undefined
	const appendToMessage = useCallback((id: string, delta: string) => {
		const flow = flowRef.current
		setMessages((prev) => {
			// Parts are printed only for the first message still being written: rows
			// ahead of one that is not finished cannot be printed past.
			const first = prev.findIndex((m) => m.pending)
			return prev.map((m, i) =>
				m.id === id ? appendReply(m, delta, i === first ? flow : undefined) : m,
			)
		})
	}, [])

	/**
	 * Put everything still buffered on screen, creating the bubble if needed.
	 *
	 * A `useCallback` beside the other transcript writers rather than a closure
	 * inside `applyEvent`, because the error path in `runTurn` finalises the
	 * bubble WITHOUT going through `applyEvent` — and a flush it could not
	 * reach is text the operator never sees. Holding output back is only safe
	 * if every exit releases it; this is the function every exit calls.
	 */
	const flushStream = useCallback(
		(st: StreamState) => {
			if (st.releaseTimer) {
				clearTimeout(st.releaseTimer)
				st.releaseTimer = undefined
			}
			if (!st.pending || st.pending.length === 0) return
			let id = st.assistantId
			if (!id) {
				// A row starts at its first line, whatever parted this text from the row before.
				st.pending = st.pending.replace(/^\s*\n/, '')
				if (!st.pending) return
				id = pushMessage('assistant', '', true)
				st.replyRows = [...(st.replyRows ?? []), id]
			}
			st.assistantId = id
			appendToMessage(id, st.pending)
			st.pending = ''
			st.releasedAt = Date.now()
		},
		[appendToMessage, pushMessage],
	)

	/** The running reply was cut off by the person (Esc, Ctrl+C): what it had written is not a finished text. */
	const replyCutOffRef = useRef(false)
	/** Jobs this reply moved aside so a typed message could reach the model; stopping the reply stops them. */
	const movedAsideRef = useRef(new Set<string>())
	const finalizeMessage = useCallback((id: string, finalContent?: string) => {
		const cutOff = replyCutOffRef.current
		setMessages((prev) =>
			prev.map((m) =>
				m.id === id
					? {
							...m,
							content: finalContent ?? (cutOff ? endTableAtWholeRow(m.content) : m.content),
							pending: false,
						}
					: m,
			),
		)
	}, [])

	/**
	 * Close the reply the running turn streamed before a tool took over, as a
	 * tool's start does. For a tool that shows the operator something of its
	 * own while it runs: the reply is complete by then (tools run after the
	 * model's response ends), and left pending it holds every later row out
	 * of scrollback. Text that arrives later starts a new reply.
	 */
	const closeLiveReply = useCallback(() => {
		const st = liveStreamRef.current
		if (!st) return
		flushStream(st)
		if (st.assistantId) {
			finalizeMessage(st.assistantId)
			st.assistantId = null
		}
	}, [finalizeMessage, flushStream])

	/**
	 * Takes off the screen what a reply shows only while it runs: the text still streaming, the open
	 * counted line, the running calls, the token count, the wait notice, the reasoning line and the
	 * compaction label. None of it outlives its reply, so a new reply and a continued one both come
	 * through here when they begin, when they end and when they are stopped.
	 */
	const clearReplyLive = useCallback(() => {
		closeLiveReply()
		readSearchGroup.close()
		clearActiveTools()
		if (turnTokensTimer.current) clearTimeout(turnTokensTimer.current)
		turnTokensTimer.current = undefined
		turnTokensShownAt.current = 0
		setTurnTokens(0)
		providerWaitNoticeRef.current = null
		setProviderWaitNotice(null)
		setThinking(null)
		setSummarising(false)
	}, [clearActiveTools, closeLiveReply, readSearchGroup])

	/** A message that did not go out, back in the box as it was typed. */
	const returnToBox = useCallback((prompt: Extract<QueuedPrompt, { kind: 'human' }>) => {
		composerDraftTokenRef.current += 1
		setComposerDraft({
			token: composerDraftTokenRef.current,
			ahead: true,
			text: prompt.recallText ?? prompt.text,
			...(prompt.attachments ? { attachments: [...prompt.attachments] } : {}),
			...(prompt.triggers ? { triggers: prompt.triggers } : {}),
			...(prompt.pasted ? { pasted: prompt.pasted } : {}),
			...(prompt.words ? { words: true } : {}),
		})
	}, [])

	/** Say that the opened conversation's last reply did not finish, and offer Enter for it. */
	const offerUnfinishedReply = useCallback(
		async (
			sessions: CliSessions,
			sessionId: SessionId,
			records?: Parameters<typeof conversationFactsOf>[1],
			restoredToBox?: boolean,
		) => {
			const generation = conversationGenRef.current
			const box = boxContentRef.current
			// Enter is the box's while it holds anything: the line then says the other way.
			const holdsDraft = restoredToBox || box.text.trim() !== '' || box.attachments.length > 0
			const found = await import('./unfinished-reply.js')
				.then((m) => m.unfinishedReply(sessions, sessionId, records, holdsDraft))
				.catch(() => undefined)
			if (!found || conversationGenRef.current !== generation) return
			pushSystem('warning', found.line)
			if (found.turnId) setHandoffPark({ turnId: found.turnId, reopened: true })
		},
		[pushSystem, setHandoffPark],
	)

	// Open the SDK session store and select the durable conversation once.
	// This is an admission gate for every startup, not optional persistence: a
	// corrupt or split estate must not silently widen into cwd-local state and
	// let the model run against a different history than the operator selected.
	const ensureSessions = useCallback(async (): Promise<SessionScope> => {
		if (scopeRef.current) return scopeRef.current
		const requestedConversationId = initialConversationIdRef.current
		const owner = tuiPalOwner(ctxRef.current.cwd, ctxRef.current.palId)
		const sessions = await openSessions(ctxRef.current.cwd)
		let sessionId: SessionId
		if (requestedConversationId) {
			palDefinitionRef.current = await tuiPalDefinition(
				ctxRef.current.cwd,
				requestedConversationId,
				ctxRef.current.palId,
			)
			const restored = await loadResumableConversation(sessions, requestedConversationId)
			sessionId = asSessionId(requestedConversationId)
			modelHistoryRef.current = restored
			restoreSavedModeRef.current(restored, requestedConversationId)
			// The read that brought the history also says what account and name the
			// conversation has. Reading the log again for each made a long one slow to open.
			const journal = journalOf(restored)
			const read = journal ? conversationFactsOf(sessionId, journal) : null
			// The account this conversation last ran under. One that has since been
			// removed falls back to the usual sign-in, and the person is told.
			try {
				const facts =
					journal && read
						? { records: journal }
						: await readConversationRecords(sessions, sessionId, 'tolerant')
				const bound = conversationAccount(
					facts?.records ?? [],
					() => openCliAccounts({ defaultProviders: [] }).registry,
				)
				if (bound.accountId) resumeAccountRef.current = bound.accountId
				else if (bound.fellBack) accountFellBackNoticeRef.current = ACCOUNT_REMOVED_NOTICE
			} catch {
				// A log that cannot be read for its account resumes on the usual sign-in.
			}
			// The same closing row every resume path draws: the title a person gave
			// it, else the first thing they typed.
			let named: string | undefined
			try {
				named = read
					? read.named
						? read.title
						: undefined
					: await titleOf(sessions, asSessionId(requestedConversationId))
			} catch {
				// A title is a courtesy; the conversation opens without it.
			}
			const resumedTitle = named ?? firstTypedPrompt(restored)
			const restoredWaiting = restoreWaitingMessages(asSessionId(requestedConversationId), sessions)
			const { messages: unsentShell, note: passedShell } = restoreShellRecords(
				asSessionId(requestedConversationId),
				restored,
				sessions,
			)
			const handoverNotes = await readPlanHandoverNotes(sessions, sessionId)
			setMessages([
				...projectConversation(restored, nextId, [], {
					trail: trailFromRecords(journalOf(restored)),
					cwd: ctxRef.current.cwd,
					attachmentDir: attachmentDirOf(sessions, asSessionId(requestedConversationId)),
					showTurnDuration: showTurnDurationRef.current,
				}),
				...projectConversation(unsentShell, nextId, [], { cwd: ctxRef.current.cwd }),
				...[...(passedShell ? [passedShell] : []), ...handoverNotes].map((content) => ({
					id: nextId(),
					role: 'system' as const,
					content,
					glyph: systemRowStyle('notice').glyph,
					glyphColor: systemRowStyle('notice').color,
				})),
				...(resumedTitle
					? [
							{
								id: nextId(),
								role: 'system' as const,
								content: `Resumed: ${displayConversationTitle(resumedTitle)}`,
								glyph: systemRowStyle('notice').glyph,
								glyphColor: systemRowStyle('notice').color,
							},
						]
					: []),
				...(restoredWaiting
					? [
							{
								id: nextId(),
								role: 'system' as const,
								content: restoredWaiting,
								glyph: systemRowStyle('notice').glyph,
								glyphColor: systemRowStyle('notice').color,
							},
						]
					: []),
			])
			await offerUnfinishedReply(sessions, sessionId, journalOf(restored), !!restoredWaiting)
			setHistory(promptHistoryFromConversation([...restored, ...unsentShell]))
			const persistedOutput = latestAssistantOutput(restored)
			lastCompletedOutputRef.current = persistedOutput
				? { text: persistedOutput, provenance: 'persisted' }
				: null
			pendingGoalResumeRef.current = requestedConversationId
			pendingScheduledResumeRef.current = requestedConversationId
			initialConversationIdRef.current = undefined
			conversationMaterializedRef.current = true
		} else {
			// Provider/tool startup needs stable project/tenant/topic ids, not a
			// durable conversation. The cursor is replaced on first admitted use.
			// The conversation's id, chosen now; the conversation is written
			// under it at first durable use. Nothing that saw this id before
			// that moment — a hook, a log line, the screen — is later wrong.
			sessionId = generateSessionId()
			if (owner) {
				await claimPalConversation(owner.workspace, owner.id, sessionId)
				palDefinitionRef.current = await tuiPalDefinition(owner.workspace, sessionId, owner.id)
				conversationMaterializedRef.current = true
			}
		}
		sessionsRef.current = sessions
		scopeRef.current = {
			sessionId,
			topicId: sessions.topicId,
			projectId: sessions.projectId,
			tenantId: sessions.tenantId,
		}
		if (conversationMaterializedRef.current) sourceDeliveryPollRef.current()
		if (!crossSessionStartedRef.current) {
			crossSessionStartedRef.current = true
			const start = {
				sessions,
				sessionId,
				...(requestedConversationId ? { resumed: requestedConversationId } : {}),
				startedAt: appStartedAtRef.current,
			}
			// Beside the start, never in front of it: the box works before these land.
			void (async () => {
				if (requestedConversationId) await touchOpenedConversation(sessions, sessionId)
				const earlier = await loadEarlierPrompts(start).catch(() => [] as string[])
				if (earlier.length > 0) setEarlierPrompts(earlier)
				await cleanupOnStart(start, (notice) => {
					const push = pushSystemLatestRef.current
					if (!push) return false
					push('notice', notice)
					return true
				}).catch(() => undefined)
			})()
		}
		return scopeRef.current
	}, [nextId, offerUnfinishedReply, restoreShellRecords, restoreWaitingMessages])

	/** Publish the provisional conversation exactly once, at first durable use. */
	const materializeConversation = useCallback(async (): Promise<SessionScope | undefined> => {
		const existing = await ensureSessions()
		if (!existing) return undefined
		if (conversationMaterializedRef.current) return existing
		if (materializationRef.current) return materializationRef.current

		const pending = (async (): Promise<SessionScope | undefined> => {
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			if (!sessions || !scope) return undefined
			conversationMutationRef.current = 'materialize'
			try {
				const written = await startConversation(sessions, scope.sessionId)
				if (scopeRef.current !== scope || conversationMaterializedRef.current) {
					throw new Error('the active conversation changed while its first session was published')
				}
				// The store creates the conversation under the id chosen at open,
				// so this is the same id; a store that cannot honour a chosen id
				// is followed rather than contradicted.
				if (written !== scope.sessionId) scope.sessionId = written
				conversationMaterializedRef.current = true
				sourceDeliveryPollRef.current()
				return scope
			} finally {
				if (conversationMutationRef.current === 'materialize') {
					conversationMutationRef.current = null
				}
			}
		})()
		materializationRef.current = pending
		try {
			return await pending
		} finally {
			if (materializationRef.current === pending) materializationRef.current = null
		}
	}, [ensureSessions])

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const hydrateSession = useCallback(
		async (
			requestedPrefs: Preferences,
			detectedNow: readonly DetectedProvider[],
			options: {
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
			} = {},
		) => {
			const { signal, persistSelection = false, announce = false } = options
			if (signal?.aborted) return
			const autoOn =
				ctxRef.current.routing !== undefined &&
				(options.auto ?? (persistSelection ? false : autoActiveRef.current))
			const sessionIndexStartedAt = startupNow()
			const scope = await ensureSessions()
			startupSpan('session_index', sessionIndexStartedAt)
			if (signal?.aborted) return
			const activeCtx = ctxRef.current
			const definition = await tuiPalDefinition(activeCtx.cwd, scope.sessionId, activeCtx.palId)
			const palEnvironment = definition
				? await tuiPalEnvironment(definition, scope.sessionId, signal)
				: undefined
			const prefs =
				definition && palRouteSessionRef.current !== scope.sessionId
					? (tuiPalPreferences(definition, palDefaultPreferencesRef.current ?? requestedPrefs) ??
						requestedPrefs)
					: requestedPrefs
			// The account this conversation runs under. Only a session built from a
			// chain that names it, or one whose provider is still the account's,
			// keeps it; choosing another provider by hand leaves it behind. Committed
			// below, once the session exists, so a refused build changes nothing.
			let sessionPrefs = prefs
			let nextAccount: {
				id: string
				reason: 'start' | 'user_switch' | 'limit_switch'
			} | null = null
			{
				const head = prefs.providers[0]
				const recorded = resumeAccountRef.current
				if (head?.account && !isDefaultAccountId(head.account)) {
					nextAccount = {
						id: head.account,
						reason: accountReasonRef.current ?? sessionAccountRef.current?.reason ?? 'start',
					}
				} else if (head && recorded && !definition) {
					try {
						const found = openCliAccounts({
							defaultProviders: [],
						}).registry.get(recorded)
						if (found) {
							sessionPrefs = bindAccount(prefs, found)
							nextAccount = { id: found.id, reason: 'start' }
						}
					} catch {
						// The recorded account cannot be read; the session starts on the usual sign-in.
					}
				} else if (
					head &&
					sessionAccountRef.current &&
					parseAccountId(sessionAccountRef.current.id)?.provider === head.id
				) {
					nextAccount = sessionAccountRef.current
					sessionPrefs = {
						...prefs,
						providers: [
							{ ...head, account: nextAccount.id },
							...prefs.providers.slice(1).filter((member) => member.id !== head.id),
						],
					}
				}
			}
			const primary = prefs.providers[0]
			if (primary && scheduleLiveRef.current) {
				scheduleLiveRef.current.model = {
					provider: primary.id,
					...(primary.model ? { model: primary.model } : {}),
				}
			}
			const browserConfig = activeCtx.browser
			const browserProfile = browserProfileRef.current ?? browserConfig?.defaultProfile
			const browserOptions = browserConfig
				? {
						...(browserProfile ? { profile: browserProfile } : {}),
						...(browserConfig.engine ? { engine: browserConfig.engine } : {}),
						...(browserConfig.headless ? { headless: browserConfig.headless } : {}),
						...(browserConfig.sites ? { sites: browserConfig.sites } : {}),
						...(browserConfig.keepOpen ? { keepOpen: true } : {}),
						...(browserConfig.signInDetection
							? { signInDetection: browserConfig.signInDetection }
							: {}),
						...(sessionsRef.current ? { home: sessionsRef.current.root } : {}),
					}
				: undefined
			// The code index is the terminal's own default (on unless switched off), so the
			// resolver's value for it is replaced below, never merged.
			requireSessionOptions(activeCtx)
			const { codeAnalysis: _resolverCodeAnalysis, ...resolvedOptions } =
				activeCtx.sessionOptions ?? {}
			// The servers as they are now, not as they were at launch: one switched off since stays off.
			const toolServersNow = palEnvironment ? undefined : currentToolServers(activeCtx)
			const sessionBuildStartedAt = startupNow()
			const s = await createAgentSession(sessionPrefs, detectedNow, {
				scope,
				cwd: activeCtx.cwd,
				...(nextAccount
					? { accountReason: nextAccount.reason }
					: accountReasonRef.current
						? { accountReason: accountReasonRef.current }
						: {}),
				...(activeCtx.reloadPermissionRules
					? { reloadPermissionRules: activeCtx.reloadPermissionRules }
					: {}),
				// The composer opens on the saved or automatic model. The effort menu
				// waits for the provider's model listing, not the person.
				deferEffortCatalogue: true,
				delegatedConnectionWait: () => TERMINAL_CONNECTION_WAIT,
				// A person is here: list `monitor` up front so the model can pick it.
				monitorEager: true,
				...(palEnvironment
					? {
							palEnvironment,
							rules: activeCtx.rules,
							conversationSessions: sessionsRef.current!,
							...(activeCtx.limits ? { limits: activeCtx.limits } : {}),
						}
					: {
							// A person is here to confirm: the model may propose scheduled jobs
							// and session loops (never in exec, a scheduled run or a sub-agent).
							// Everything the saved settings decide comes from the one resolver every
							// other host reads (`sessionOptionsFromConfig`, run at launch); what
							// follows is only what the terminal adds or decides on its own.
							...resolvedOptions,
							...(toolServersNow ? { mcpServers: toolServersNow.servers } : {}),
							extraTools: [
								...peerTools,
								...(scheduleRef.current?.tools() ?? []),
								...(saveSkillToolRef.current ? [saveSkillToolRef.current] : []),
								...(pushNotificationToolRef.current &&
								agentNotificationEnabled(ctx.tui?.notifications)
									? [pushNotificationToolRef.current]
									: []),
							],
							...(activeCtx.structuredOutput
								? { structuredOutput: activeCtx.structuredOutput }
								: {}),
							...(sessionsRef.current ? { stateRoot: sessionsRef.current.root } : {}),
							// Learn by itself in the background of this conversation, unless the
							// config key turned it off.
							backgroundLearning: {
								config: activeCtx.learningGenerator,
								questions: learningQuestions,
								// One dim row when a revision was activated; the cycle never
								// asks, and the row names how to undo it.
								// Held until no turn is streaming, so the row never lands mid-turn.
								onLearned: (line) => {
									learnedQueueRef.current.push(line)
									flushLearnedRef.current()
								},
							},
							// Offered here; whether it is on is the user's own setting
							// (`computerUse.enabled`, off until they turn it on), read at the top
							// of every turn so a change applies from the next message.
							// The same function every other entry point reads these with, over the three
							// readers the launch gave: each turn sees the settings files as they are now.
							...capabilityOptionsFromConfig(
								{
									...(activeCtx.computerUse ? { computerUse: activeCtx.computerUse } : {}),
									...(activeCtx.imageGeneration
										? { imageGeneration: activeCtx.imageGeneration }
										: {}),
								},
								HOSTS.terminal,
								// Each setting is read from the files only when it is asked for, so one check
								// of the switch reads them once.
								() => ({
									computerUse: {
										...activeCtx.computerUse,
										get enabled() {
											return activeCtx.readComputerUseEnabled
												? activeCtx.readComputerUseEnabled()
												: activeCtx.computerUse?.enabled === true
										},
										get browserWindows() {
											return activeCtx.readBrowserWindows
												? activeCtx.readBrowserWindows()
												: activeCtx.computerUse?.browserWindows
										},
										get foreground() {
											return activeCtx.readForegroundPolicy
												? activeCtx.readForegroundPolicy()
												: activeCtx.computerUse?.foreground
										},
										get screenSignal() {
											return activeCtx.readComputerScreenSignal
												? activeCtx.readComputerScreenSignal()
												: activeCtx.computerUse?.screenSignal
										},
										get trail() {
											return activeCtx.readComputerTrail
												? activeCtx.readComputerTrail()
												: activeCtx.computerUse?.trail
										},
										get model() {
											return activeCtx.readComputerModel
												? activeCtx.readComputerModel()
												: activeCtx.computerUse?.model
										},
										get fastModel() {
											return activeCtx.readComputerFastModel
												? activeCtx.readComputerFastModel()
												: activeCtx.computerUse?.fastModel
										},
										get reasoningModel() {
											return activeCtx.readComputerReasoningModel
												? activeCtx.readComputerReasoningModel()
												: activeCtx.computerUse?.reasoningModel
										},
										get suggestFastModel() {
											return activeCtx.readSuggestFastModel
												? activeCtx.readSuggestFastModel()
												: activeCtx.computerUse?.suggestFastModel
										},
									},
									...(activeCtx.readImageGenerationEnabled || activeCtx.imageGeneration
										? {
												imageGeneration: {
													...activeCtx.imageGeneration,
													get enabled() {
														return activeCtx.readImageGenerationEnabled
															? activeCtx.readImageGenerationEnabled()
															: activeCtx.imageGeneration?.enabled
													},
												},
											}
										: {}),
								}),
								// By itself: the reader above reads the files once for each setting.
								activeCtx.readDeniedComputerApps,
							),
							// The working row says "Using your computer" for the whole run.
							onComputerRunState: (runSessionId: string, state: ComputerRunState) => {
								setComputerRun(state)
								// The first computer-use step of the conversation on screen: the offer to set
								// up a faster decision model waits for the turn to end (see the effect below).
								// A run of a Pal or another conversation does not raise it.
								if (
									state !== 'idle' &&
									!cuOfferMadeRef.current &&
									runIsForeground(runSessionId, scopeRef.current?.sessionId)
								)
									cuOfferPendingRef.current = true
								computerSignalRef.current?.state(state)
								if (state === 'idle') setComputerPause(undefined)
							},
							// The person's own use of the computer holds the run: said in plain words on
							// the working row, with a bell and one notice, and taken away when it goes on.
							onComputerPause: (_sessionId: string, line: string | undefined) => {
								setComputerPause(line)
								if (line) computerSignalRef.current?.paused()
							},
							// The terminal is watched live: the quiet-stretch nudge, unless the
							// config turned it off.
							...(() => {
								const nudge = resolveProgressNudge(activeCtx.progressNudge, { watched: true })
								return nudge ? { progressNudge: nudge } : {}
							})(),
							// The browser tools, when the config did not switch them off. The
							// profile is the one `/browser profile` chose, else the config's.
							...(browserOptions ? { browser: browserOptions } : {}),
							// The code index (on unless switched off) and opening pages, as the host table says
							// for the terminal; laid over the resolver's value, never merged with it.
							...toolOptionsFromConfig(activeCtx, HOSTS.terminal),
							// A job's end wakes this session, so `wait_for_job` waits behind a search.
							...waitOptionsFromHost(HOSTS.terminal),
							rules: activeCtx.rules,
							...(activeCtx.appendSystem ? { appendSystem: activeCtx.appendSystem } : {}),
							...(activeCtx.replaceSystem ? { replaceSystem: activeCtx.replaceSystem } : {}),
							...(activeCtx.onlyTools ? { onlyTools: activeCtx.onlyTools } : {}),
							...(activeCtx.bare ? { bare: true } : {}),
							...(sessionsRef.current
								? {
										sessionGoals: sessionsRef.current.goals,
										...(activeCtx.goal?.confirmedBy
											? { goalConfirmedBy: activeCtx.goal.confirmedBy }
											: {}),
										...(activeCtx.goal?.judgeModel
											? { goalJudgeModel: activeCtx.goal.judgeModel }
											: {}),
										conversationSessions: sessionsRef.current,
									}
								: {}),
							// Read and change the safe settings, each change asked on a prompt. On unless
							// the config turned it off.
							...(activeCtx.agentSettings === false
								? {}
								: { settingsTools: { cwd: activeCtx.cwd } }),
							// The composer is ready at once; each server's tools join as it connects.
							toolServers: 'background',
							// Skill overrides change in an open conversation, so the live value wins.
							...(activeCtx.skills ? { skills: activeCtx.skills } : {}),
							skillsNow: () => ctxRef.current.skills,
							...(activeCtx.routing && autoOn ? { routing: activeCtx.routing } : {}),
							// Somebody is at this terminal, so the model may ask them one
							// question when a decision is genuinely theirs.
							askUser: true,
							// A named `Agent` call starts a teammate while the setting says so, asked again at every call.
							...(ctxRef.current.readTeams ? { teams: { config: ctxRef.current.readTeams } } : {}),
							// The project Overview: `/overview` turns this conversation into one while the setting is on.
							...(ctxRef.current.readCoordinator
								? {
										overview: {
											enabled: ctxRef.current.readCoordinator,
											of: () =>
												overviewRef.current ? overviewProjectOf(activeCtx.cwd) : undefined,
											mountEverywhere: true,
										},
									}
								: {}),
							// Plan mode gets its plan file and approval box, and each turn
							// the hidden reminders (plan mode's, the task-list nudge).
							planApproval: true,
							reminders: true,
							allowModelSwitch: true,
							// The person can ask for their own commands in words; a Pal has
							// its own computer and none of them.
							...(definition ? {} : { commandHost: commandHostBridge }),
							// The user is at this desktop, so the model may open a page for them.
							openUrl: true,
						}),
			})
			startupSpan('session_build', sessionBuildStartedAt)
			if (signal?.aborted) {
				void s.close()
				return
			}
			if (signal !== undefined && !s.hasProvider) {
				const reason = s.errorHint ?? 'The selected provider could not start.'
				try {
					await s.close()
				} catch {
					// The construction refusal is the actionable cause. A failed cleanup
					// must not turn it into a commit of this unusable candidate.
				}
				throw new StartupRefusal(reason)
			}
			let commands: ReturnType<typeof discoverUserCommands>
			try {
				options.beforePublish?.()
				commands = definition
					? []
					: discoverUserCommands({
							cwd: activeCtx.cwd,
							...(activeCtx.skills ? { skills: activeCtx.skills } : {}),
							skillCommands: 'all',
							...(s.pluginCommandDirs ? { pluginCommandDirs: s.pluginCommandDirs } : {}),
							reserved: hostCommandNames(),
						})
				// Construction and validation precede the saved change. There is no
				// await between this atomic write and publishing the usable session.
				if (persistSelection && !definition) writePreferences(prefs)
			} catch (error) {
				try {
					await s.close()
				} catch {
					// Preserve the admission/save error and the still-active old session.
				}
				throw error
			}
			const previousPalDefinition = palDefinitionRef.current
			autoActiveRef.current = autoOn
			setAutoActive(autoOn)
			savedPrefsRef.current = prefs
			sessionAccountRef.current = nextAccount
			peersRef.current?.publish()
			resumeAccountRef.current = null
			palDefinitionRef.current = definition
			palRouteSessionRef.current = definition ? scope.sessionId : null
			// The claimed Pal owns its guest. Only a default follows this route;
			// an operator's /permissions or Shift+Tab choice remains authoritative.
			// With nothing chosen, the terminal starts in auto when this session's
			// classifier can reach a model, and in prompt, silently, when it cannot.
			const startSource = permissionModeSourceRef.current
			if (startSource === 'default' || startSource === 'auto-default') {
				const autoDefault =
					startSource === 'auto-default' && activeCtx.permissionSource === 'auto-default'
				if (startSource === 'auto-default' && !autoDefault) {
					// The project's own file, read once the folder was trusted, named a
					// default or switched auto off.
					permissionModeSourceRef.current = 'default'
				}
				const mode = defaultStartMode({
					pal: Boolean(definition),
					autoDefault,
					settings: activeCtx.permissionSettings,
					classifierUsable: s.hasProvider && s.autoMode?.available === true,
				})
				const before = permissionModeRef.current
				permissionModeRef.current = mode
				setPermissionModeState(mode)
				const noticed =
					mode === 'classify' && autoDefault ? showAutoDefaultNoticeRef.current() : false
				// A later session (another model, another service) can move a terminal
				// that is in its default between auto and asking. Nobody chose that, so
				// it is said, once per change; a Pal's own mode is not the default's.
				if (
					autoDefault &&
					previousSessionRef.current !== null &&
					!definition &&
					!previousPalDefinition &&
					before !== mode &&
					!noticed
				) {
					pushMessage(
						'system',
						mode === 'classify' ? AUTO_MODE_DEFAULT_RESUMED_NOTICE : AUTO_MODE_DEFAULT_LEFT_NOTICE,
					)
				}
			}
			// A picker-owned provider/model change is one state transition. Clear the
			// old model's effort selection before publishing the replacement session
			// or releasing any paused queue. Failed and superseded candidates returned
			// above, so they leave the current session selection untouched. Hypermode
			// does not depend on effort, so it survives the switch as it is, and the
			// new model starts at its own default effort.
			if (signal !== undefined && !options.keepEffort) setReasoningEffort(undefined)
			// Re-hydration (a provider switch via /model) builds a second session;
			// without this the first one's tool-server child processes stay alive
			// for the rest of the TUI's life.
			const previousInstructionFiles = previousSessionRef.current?.instructionFiles
			void previousSessionRef.current?.close('replaced')
			previousSessionRef.current = s
			setSession(s)
			// Fast mode follows the model: a launch `--fast` is applied once the
			// session exists, and a model change that cannot take it ends it.
			if (launchFastPendingRef.current && s.hasProvider) {
				const fastSource = launchFastPendingRef.current
				launchFastPendingRef.current = undefined
				// Said once, with what it costs: a saved opt-in must not start billing silently.
				void launchFastOutcome(s, fastSource).then((outcome) => {
					if (outcome.tier !== undefined) setFastMode(outcome.tier)
					pushMessage('system', outcome.message)
				})
			} else if (fastModeRef.current) {
				// Re-checked under the new model with the tier now on: the mode is kept
				// (and not announced again) only when the new model offers that tier.
				void fastAfterModelChange(s, fastModeRef.current).then((outcome) => {
					if (outcome === undefined) return
					setFastMode(undefined)
					pushMessage('system', outcome)
				})
			}
			// What the effort menu decides once the levels are final: a launch
			// `--effort`, and the picker a model change asks for. Run at once when the
			// provider named its levels, else when its model listing has answered.
			const settleEffort = () => {
				const launchEffort = launchEffortPendingRef.current
				if (launchEffort && s.hasProvider) {
					launchEffortPendingRef.current = undefined
					if (s.reasoningEffortLevels?.includes(launchEffort)) setReasoningEffort(launchEffort)
					else
						pushMessage(
							'system',
							`--effort ${launchEffort} is not offered by ${primaryProvider(prefs).model ?? primaryProvider(prefs).id}; using the provider default.`,
						)
				}
				const savedEffort = savedEffortPendingRef.current
				if (savedEffort && s.hasProvider) {
					savedEffortPendingRef.current = undefined
					if (!launchEffort && s.reasoningEffortLevels?.includes(savedEffort))
						setReasoningEffort(savedEffort)
				}
				// Hypermode is independent of effort, so the picker a model change
				// asks for opens whether or not it is on.
				// A model was picked: the decision-model offer follows once the menus are closed.
				if (options.chooseReasoningEffort) decisionOfferPendingRef.current = true
				if (options.chooseReasoningEffort && s.reasoningEffortLevels?.length) {
					// Own input before publishing ready or releasing a paused queue. The
					// menu closes only after choosing an effort or keeping the new default.
					setSelectedChoice(0)
					setChoicePicker(
						reasoningEffortPicker(
							s,
							undefined,
							true,
							hypermodeRef.current,
							hypermodeRefusal(ctxRef.current) !== undefined,
						) ?? null,
					)
				}
			}
			if (s.reasoningSettled === undefined) settleEffort()
			else {
				// The session is usable now; the levels follow the provider's model
				// listing. A listing that fails costs the effort menu and nothing else.
				void s.reasoningSettled.then(({ notice }) => {
					if (appLifetime.signal.aborted || previousSessionRef.current !== s) return
					reasoningListedRef.current = s
					setReasoningVersion((version) => version + 1)
					if (notice) pushMessage('system', notice)
					settleEffort()
				})
			}
			setUserCommands(withMcpSkillCommands(commands, s.mcpSkillMenu?.list() ?? []))
			mentionRootRef.current = definition
				? null
				: { cwd: activeCtx.cwd, respectGitignore: activeCtx.respectGitignore !== false }
			if (definition) setMentionCandidates([])
			mentionLoadRef.current = null
			loadMentionFiles()
			if (examplePrompts)
				void frequentlyModifiedFile(activeCtx.cwd, appLifetime.signal).then((file) => {
					if (!appLifetime.signal.aborted) setExampleFile(file)
				})
			setCurrentProvider(primaryProvider(prefs).id)
			// Failed and superseded provider choices returned above. A usable
			// provider change can recover a failed turn's dependent queue, but a
			// paused turn still owns the conversation's durable active slot. Keep
			// that queue held until its checkpoint is resumed and settles.
			// What a person stopped stays held too: signing in or out is not asking for it to be sent.
			const held = roundQueueRef.current.pause()
			if (
				signal !== undefined &&
				held?.outcome !== 'paused' &&
				held?.source !== 'operator-interrupt'
			)
				advanceQueueContinuation()
			if (s.hasProvider) {
				setTranscriptOwned(true)
				setPhase('ready')
				if (accountFellBackNoticeRef.current) {
					pushMessage('system', accountFellBackNoticeRef.current)
					accountFellBackNoticeRef.current = null
				}
				if (
					definition &&
					(!previousInstructionFiles ||
						previousPalDefinition?.revision !== definition.revision ||
						announce)
				) {
					pushMessage(
						'system',
						`Pal: ${definition.name} · profile revision ${definition.revision} · own local computer`,
					)
				}
				// Startup identity already lives in the footer. Confirm an explicit
				// picker selection, but do not add a routine connection log to chat.
				if (announce) {
					pushCommandResult(
						'/model',
						s.modelSummary
							? `Set model to ${s.modelSummary} for this conversation`
							: `Connected to ${s.providerSummary}`,
					)
				}
				// Before the rest: a limitation the operator accepted once and has
				// been living with since is the thing they are least likely to
				// remember and most likely to be surprised by.
				for (const notice of s.configNotices) {
					pushMessage('system', notice)
				}
				// Once per session: a provider change re-enters this block.
				if (!workingFolderNoticeShownRef.current) {
					workingFolderNoticeShownRef.current = true
					const folderNotice = workingFolderNotice(activeCtx.cwd, homedir())
					if (folderNotice) pushMessage('system', folderNotice)
				}
				// Named, not counted. "2 files" tells a user their conventions were
				// found but not WHICH ones, and the interesting case is the one
				// they did not expect — an instructions file in a parent directory
				// they forgot about is exactly the thing that makes the agent
				// behave oddly for no visible reason.
				if (
					s.instructionFiles.length > 0 &&
					JSON.stringify([...s.instructionFiles].sort()) !==
						JSON.stringify(
							previousInstructionFiles ? [...previousInstructionFiles].sort() : undefined,
						)
				) {
					pushMessage(
						'system',
						`Project instructions: ${s.instructionFiles.map((p) => relative(activeCtx.cwd, p) || p).join(', ')}`,
					)
				}
				for (const skip of s.skippedInstructionFiles) {
					pushMessage(
						'system',
						`Skipped ${relative(activeCtx.cwd, skip.path) || skip.path}: ${skip.reason}`,
					)
				}
				// Servers connect in the background: each is reported when it settles
				// (a person can read the line and fix their config; a headless run
				// refuses instead). One that is already settled is reported now.
				const reportedToolServers = new Set<string>()
				const reportToolServer = (name: string) => {
					if (reportedToolServers.has(name)) return
					if (appLifetime.signal.aborted || previousSessionRef.current !== s) return
					const rows = toolServerRows(
						name,
						s.mcpStatus?.() ?? {
							connected: s.mcpConnected,
							failed: s.mcpFailed,
						},
					)
					if (rows.length === 0) return
					reportedToolServers.add(name)
					for (const row of rows) {
						if (row.level === 'warning') pushSystem('warning', row.text)
						else pushMessage('system', row.text)
					}
				}
				s.onMcpSettled?.(reportToolServer)
				for (const server of s.mcpConnected) reportToolServer(server.name)
				for (const server of s.mcpFailed) reportToolServer(server.name)
			} else {
				setPhase('unhealthy')
				if (s.errorHint) pushMessage('system', s.errorHint, false, STARTUP_STOP_GLYPH)
			}
		},
		[
			appLifetime.signal,
			advanceQueueContinuation,
			ensureSessions,
			pushMessage,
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

	/**
	 * Sign in from the PICKER, where the transcript does not exist.
	 *
	 * Separate from `startOrFinishLogin` for one reason, and it is the reason
	 * the sign-in was unreachable in the first place: during this phase the
	 * picker replaces the transcript, so `pushMessage` writes to a surface
	 * nobody can see. What the person needs during the wait goes through `show`;
	 * how it ended goes into `pickerNotice`, which the picker renders.
	 *
	 * On a local terminal the browser returns here by itself, with a paste field
	 * open beside it. Over SSH, with no browser to start, or on tab, one service shows
	 * a code to paste and the other takes a one-time code.
	 */
	const startLoginFromPicker = useCallback(
		async (
			provider: SubscriptionProviderId,
			signal: AbortSignal,
			attempt: { readonly useCode: boolean; readonly show: (view: SignInView) => void },
		): Promise<'awaiting-input' | 'finished' | 'failed'> => {
			if (signal.aborted) return 'failed'
			cancelPendingLogin()
			setPickerSignIn(null)
			setPickerNotice(null)
			const local = !attempt.useCode && browserReturnsHere()
			const conclude = async (
				outcome: LoginOutcome | CodexDeviceLoginOutcome,
				signedIn: 'anthropic' | 'codex',
			): Promise<'finished'> => {
				setPickerNotice(
					describeLoginOutcome(outcome, { again: 'To try again, choose that sign-in again.' }),
				)
				if (outcome.ok) {
					setPickerInitialView('providers')
					await runProbeRef.current?.({ signal, signedIn })
				}
				return 'finished'
			}
			if (provider === 'codex') {
				if (local) {
					let browser: CodexBrowserLogin
					try {
						browser = await beginCodexBrowserLogin({ signal })
					} catch (error) {
						if (!signal.aborted) {
							setPickerNotice(explainFailure(error, 'Could not start Codex sign-in.'))
						}
						return 'failed'
					}
					if (signal.aborted) {
						browser.cancel()
						return 'failed'
					}
					const browserOpened = openInBrowser(browser.url)
					// With no browser to start on this machine, the one-time code is the way.
					if (!browserOpened) browser.cancel()
					else {
						codexLoginRef.current = browser
						const view = codexBrowserView({
							url: browser.url,
							browserOpened,
							listening: browser.browser.listening,
						})
						attempt.show(view)
						void browser.browser.received.then(() => attempt.show({ ...view, finishing: true }))
						const outcome = await browser.browser.completion
						if (codexLoginRef.current !== browser || signal.aborted) return 'failed'
						codexLoginRef.current = null
						browser.cancel()
						return conclude(outcome, 'codex')
					}
				}
				let view: SignInView | undefined
				let start: CodexDeviceLogin
				try {
					start = await beginCodexDeviceLogin({
						signal,
						onTrouble: (note) => {
							if (view) attempt.show(note ? { ...view, note } : view)
						},
					})
				} catch (error) {
					if (!signal.aborted) {
						setPickerNotice(explainFailure(error, 'Could not start Codex sign-in.'))
					}
					return 'failed'
				}
				if (signal.aborted) {
					start.cancel()
					return 'failed'
				}
				codexLoginRef.current = start
				view = codexCodeView({
					url: start.url,
					userCode: start.userCode,
					browserOpened: openInBrowser(start.url),
				})
				attempt.show(view)
				const outcome = await start.waitForCompletion()
				if (codexLoginRef.current !== start || signal.aborted) return 'failed'
				codexLoginRef.current = null
				start.cancel()
				return conclude(outcome, 'codex')
			}
			let start: SubscriptionLogin
			let browserOpened: boolean
			try {
				start = await beginSubscriptionLogin({ signal, loopback: local })
				if (signal.aborted) {
					start.cancel()
					return 'failed'
				}
				browserOpened = openInBrowser(start.url)
				// With no browser to start on this machine, the code page is the way.
				if (start.browser && !browserOpened) {
					start.cancel()
					start = await beginSubscriptionLogin({ signal })
				}
			} catch (err) {
				if (signal.aborted) return 'failed'
				setPickerNotice(explainFailure(err, 'Could not start a sign-in.'))
				return 'failed'
			}
			if (signal.aborted) {
				start.cancel()
				return 'failed'
			}
			loginRef.current = start
			const cancelForPicker = () => {
				if (loginRef.current === start) loginRef.current = null
				if (loginAbortCleanupRef.current === cleanup) loginAbortCleanupRef.current = null
				start.cancel()
			}
			const cleanup = () => signal.removeEventListener('abort', cancelForPicker)
			loginAbortCleanupRef.current = cleanup
			signal.addEventListener('abort', cancelForPicker, { once: true })
			if (signal.aborted) {
				cancelForPicker()
				return 'failed'
			}
			const view = subscriptionSignInView({
				url: start.url,
				browserOpened,
				returns: start.browser !== undefined,
			})
			attempt.show(view)
			// The code page ends through the paste field: `finishLoginFromPicker`.
			if (!start.browser) return 'awaiting-input'
			void start.browser.received.then(() => attempt.show({ ...view, finishing: true }))
			const outcome = await start.browser.completion
			if (loginRef.current !== start || signal.aborted) return 'failed'
			loginRef.current = null
			cleanup()
			loginAbortCleanupRef.current = null
			start.cancel()
			return conclude(outcome, 'anthropic')
		},
		[cancelPendingLogin],
	)

	const finishLoginFromPicker = useCallback(
		async (pasted: string, signal: AbortSignal): Promise<'retry' | 'finished' | 'submitted'> => {
			// A sign-in waiting on the browser takes the paste too, and ends where it started.
			const waiting = codexLoginRef.current
			if (waiting && 'browser' in waiting) {
				return waiting.browser.submit(pasted) ? 'submitted' : 'retry'
			}
			const pending = loginRef.current
			if (!pending) {
				setPickerNotice('There is no Claude sign-in waiting for this code. Start it again.')
				return 'finished'
			}
			if (pending.browser) return pending.browser.submit(pasted) ? 'submitted' : 'retry'
			if (!parsePastedInput(pasted).code) {
				setPickerNotice(
					'That does not contain an authorization code. Paste the whole finished address, or the code Claude showed.',
				)
				return 'retry'
			}
			const outcome = await pending.completeWithPastedCode(pasted)
			if (loginRef.current !== pending || signal.aborted) return 'finished'
			loginRef.current = null
			loginAbortCleanupRef.current?.()
			loginAbortCleanupRef.current = null
			pending.cancel()
			setPickerNotice(
				describeLoginOutcome(outcome, { again: 'To try again, choose that sign-in again.' }),
			)
			if (outcome.ok) {
				setPickerInitialView('providers')
				await runProbeRef.current?.({ signal, signedIn: 'anthropic' })
			}
			return 'finished'
		},
		[],
	)

	/**
	 * The conversation after a sign-in: the provider and model in use stay, on the new credential.
	 * Only a conversation with nothing usable moves to the service just signed in, and saves it.
	 */
	const continueAfterSignIn = useCallback(
		async (
			probe: Awaited<ReturnType<typeof probeAgentSession>>,
			signedIn: SubscriptionProviderId,
			signal: AbortSignal,
		) => {
			resetAdoptedClaudeSession()
			setKeyEntryFor(null)
			// With no conversation on screen yet, "No API key found" was never seen there: not shown now.
			const stale = credentialGapRowRef.current
			if (stale && !previousSessionRef.current) {
				setMessages((rows) => rows.filter((row) => row.content !== stale))
			}
			credentialGapRowRef.current = null
			// A key typed for this run only is in no store, so discovery does not find it.
			const typed = detectedRef.current.filter(
				(item) => item.source.kind === 'session' && item.entry.id !== signedIn,
			)
			const available = [
				...typed,
				...probe.detected.filter((item) => !typed.some((key) => key.entry.id === item.entry.id)),
			]
			setDetected(available)
			// Signing in ends an older `/auth` account of the same service.
			const withoutAccount = (prefs: Preferences): Preferences => ({
				...prefs,
				providers: prefs.providers.map((member) => {
					if (member.id !== signedIn || member.account === undefined) return member
					const { account: _account, ...usual } = member
					return usual
				}),
			})
			const running = previousSessionRef.current?.hasProvider ? savedPrefsRef.current : null
			const saved = probe.needsRepickReason ? null : probe.preferences
			if (probe.needsRepickReason) pushMessage('system', probe.needsRepickReason)
			const kept = [running, saved]
				.map((prefs) => prefs && withoutAccount(prefs))
				.find((prefs) => prefs && credentialGap(prefs, available) === null)
			const chosen = kept ?? selectPrimaryProvider(saved ?? savedPrefsRef.current, { id: signedIn })
			const pal = palDefinitionRef.current
			const prefs = (pal?.model ? tuiPalPreferences(pal, chosen) : undefined) ?? chosen
			const head = primaryProvider(prefs)

			const boundBefore = sessionAccountRef.current
			const recordedBefore = resumeAccountRef.current
			const olderAccount = [
				boundBefore?.id,
				recordedBefore,
				...(running?.providers ?? []).map((member) => member.account),
				...(saved?.providers ?? []).map((member) => member.account),
			].find(
				(id): id is string =>
					typeof id === 'string' &&
					!isDefaultAccountId(id) &&
					parseAccountId(id)?.provider === signedIn,
			)
			if (olderAccount) {
				if (boundBefore?.id === olderAccount) sessionAccountRef.current = null
				if (recordedBefore === olderAccount) resumeAccountRef.current = null
				// Written into the conversation, so a resume does not go back to it.
				accountReasonRef.current = 'user_switch'
			}
			const before = previousSessionRef.current
			try {
				if (saved?.providers.some((member) => member.id === signedIn && member.account)) {
					writePreferences(withoutAccount(saved))
				}
				const current = running ? primaryProvider(running) : undefined
				await hydrateSession(prefs, available, {
					signal,
					persistSelection: kept === undefined,
					keepEffort: current?.id === head.id && current.model === head.model,
				})
			} catch (error) {
				if (signal.aborted) return
				sessionAccountRef.current = boundBefore
				resumeAccountRef.current = recordedBefore
				const notice = explainFailure(
					error,
					`Signed in, but Namzu could not start ${productName(head.id) ?? head.id}.`,
				)
				setPickerDetected(null)
				setPickerSelectionKind('provider-and-model')
				setPickerInitialView('providers')
				pushMessage('system', notice)
				setPickerNotice(notice)
				setPhase('picker')
				return
			} finally {
				accountReasonRef.current = null
			}
			const session = previousSessionRef.current
			if (!session?.hasProvider || session === before) return
			// Recorded now: quitting before the next message would otherwise resume on the old account.
			if (olderAccount && (boundBefore?.id === olderAccount || recordedBefore === olderAccount)) {
				try {
					const sessions = sessionsRef.current
					const scope = scopeRef.current
					if (sessions && scope) {
						await recordAccountBound(sessions, scope.sessionId, {
							accountId: `${signedIn}:default`,
							provider: signedIn,
							reason: 'user_switch',
						})
					}
				} catch {
					// The next reply records it.
				}
			}
			let endedAccount: string | undefined
			if (olderAccount) {
				try {
					endedAccount = openCliAccounts({ defaultProviders: [] }).registry.get(olderAccount)?.label
				} catch {
					// Only its name is missing from the line.
				}
				endedAccount ??= parseAccountId(olderAccount)?.label
			}
			const found = findDetected(available, signedIn)
			pushMessage(
				'system',
				describeSignedIn({
					provider: signedIn as 'anthropic' | 'codex',
					model: session.modelSummary ?? productName(head.id) ?? head.id,
					...(head.id === signedIn ? {} : { staysOn: productName(head.id) ?? head.id }),
					...(endedAccount ? { endedAccount } : {}),
					helperWins: found?.keyHelper !== undefined,
					borrowedToo: hasBorrowedSignIn(found),
				}),
			)
		},
		[hydrateSession, pushMessage],
	)

	const runProbe = useCallback(
		async (
			options: {
				readonly signal?: AbortSignal
				readonly announce?: boolean
				/** The person just signed in to this service. */
				readonly signedIn?: SubscriptionProviderId
				/** The person just removed Namzu's own sign-in for these. */
				readonly signedOut?: readonly ('anthropic' | 'codex')[]
			} = {},
		) => {
			const { signal, announce = false, signedIn: justSignedIn, signedOut } = options
			// Usage read for the earlier sign-in is not this one's.
			for (const provider of [justSignedIn, ...(signedOut ?? [])])
				if (provider) noteLimitsSignIn(provider)
			try {
				if (signal?.aborted) return
				// An exact shell resume owns conversation admission before provider
				// discovery or construction. A malformed/missing id must not consume
				// model work and then quietly continue in a fresh conversation.
				if (
					initialConversationIdRef.current ||
					ctxRef.current.palId ||
					tuiPalOwner(ctxRef.current.cwd)
				) {
					// Opening the conversation comes before discovery: the start is not discovering yet.
					setStartStage('starting')
					try {
						await ensureSessions()
					} catch (error) {
						setPhase('unhealthy')
						pushMessage(
							'system',
							explainFailure(
								error,
								initialConversationIdRef.current
									? 'Could not resume that conversation.'
									: 'Could not open this Pal.',
							),
							false,
							STARTUP_STOP_GLYPH,
						)
						return
					}
				}
				setStartStage('discovering')
				let probe: Awaited<ReturnType<typeof probeAgentSession>>
				try {
					probe = await probeAgentSession()
				} finally {
					setStartStage('starting')
				}
				if (signal?.aborted) return
				if (signedOut) {
					// The session is built again, so that nothing in it keeps the removed sign-in: a
					// fallback holds its token. It goes on with the other program's sign-in where there
					// is one. A primary with nothing else is left as it is and says so at its next reply.
					const back = signedOut.filter((id) => hasBorrowedSignIn(findDetected(probe.detected, id)))
					const prefs = savedPrefsRef.current
					setDetected(probe.detected)
					if (!prefs || !previousSessionRef.current?.hasProvider) return
					const gone = (id: string) => signedOut.some((out) => out === id)
					const [primary, ...fallbacks] = prefs.providers
					if (
						!primary ||
						!gone(primary.id) ||
						back.some((id) => id === primary.id) ||
						fallbacks.some((member) => gone(member.id))
					) {
						await hydrateSession(prefs, probe.detected, {
							signal: appLifetime.signal,
							keepEffort: true,
						})
					}
					for (const id of back) pushMessage('system', describeBorrowedAgain(id))
					return
				}
				setDetected(probe.detected)
				if (probe.keyMigrationNotice) pushMessage('system', probe.keyMigrationNotice)
				palDefaultPreferencesRef.current = probe.preferences
				if (justSignedIn) {
					await continueAfterSignIn(probe, justSignedIn, signal ?? appLifetime.signal)
					return
				}
				const pinnedPal = palDefinitionRef.current
				if (pinnedPal?.model) {
					const preferences = tuiPalPreferences(pinnedPal, probe.preferences)
					if (!preferences) throw new Error('The Pal has no available model route.')
					await hydrateSession(preferences, probe.detected, {
						signal,
						announce,
					})
					return
				}
				const launch = ctxRef.current.launchSettings
				if (launch && launchModelPendingRef.current) {
					launchModelPendingRef.current = false
					const requested = launchPreferences(
						probe.preferences,
						launch,
						launch.account ? openCliAccounts({ defaultProviders: [] }) : undefined,
					)
					const admissionSignal = signal ?? appLifetime.signal
					const toPicker = (notice: string) => {
						setPickerDetected(null)
						setPickerSelectionKind('provider-and-model')
						setPickerInitialView('providers')
						pushMessage('system', notice)
						setPickerNotice(notice)
						setPhase('picker')
					}
					if (!requested) {
						toPicker(
							launch.account
								? 'That account is no longer set up. Choose another with /auth.'
								: launch.model || !launch.fallbackModels?.length
									? '--model needs --provider here: no provider is saved to apply it to.'
									: '--fallback-model needs a provider to fall over from: none is saved, so choose one first.',
						)
						return
					}
					const askedFor = requested.providers[0]?.id
					if (launch.provider && askedFor && !Object.hasOwn(PROVIDER_REGISTRY, askedFor)) {
						toPicker(
							`${launch.provider} is not a provider Namzu knows. Choose one from the list below.`,
						)
						return
					}
					try {
						// Never persisted: the launch flags choose this session only.
						await hydrateSession(requested, probe.detected, {
							signal: admissionSignal,
							announce,
						})
					} catch (error) {
						if (admissionSignal.aborted) return
						toPicker(
							explainFailure(
								error,
								`Could not start with ${productName(launch.provider ?? requested.providers[0]?.id) ?? 'that provider'}${launch.model ? ` and ${launch.model}` : ''}.`,
							),
						)
					}
					return
				}
				if (probe.needsRepickReason) {
					setPickerDetected(null)
					setPickerSelectionKind('provider-and-model')
					setPickerInitialView('providers')
					pushMessage('system', probe.needsRepickReason)
					setPickerNotice(probe.needsRepickReason)
					setPhase('picker')
					return
				}
				// The saved provider is fine and this machine has no credential for it.
				// Routed to the picker, exactly like the unbuildable-primary case, and
				// for the same reason: hydrating would produce a session with no
				// provider, which sets `unhealthy` — a disabled composer where nothing
				// the message suggested can be done. The picker is where a credential
				// can be entered, so the picker is where the refusal belongs.
				if (probe.credentialGap) {
					// Kept, not discarded. The file is valid; only the secret is absent,
					// so the chain it declares — model pins and fallbacks included — is
					// still the operator's answer once one is supplied.
					savedPrefsRef.current = probe.preferences
					setPickerDetected(null)
					setPickerSelectionKind('provider-and-model')
					setPickerInitialView('providers')
					setKeyEntryFor(probe.credentialGap.providerId)
					pushMessage('system', probe.credentialGap.reason)
					credentialGapRowRef.current = probe.credentialGap.reason
					setPickerNotice(probe.credentialGap.reason)
					setPhase('picker')
					return
				}
				if (probe.preferences) {
					setPickerDetected(null)
					setPickerSelectionKind('provider-and-model')
					await hydrateSession(probe.preferences, probe.detected, {
						signal,
						announce,
					})
					return
				}
				const signedIn = signedInSubscriptionProviders(probe.detected)
				if (signedIn.length === 1) {
					const chosen = signedIn[0]
					if (!chosen) throw new Error('A signed-in provider disappeared during discovery.')
					const automaticPreferences: Preferences = {
						version: 3,
						providers: [{ id: chosen.entry.id }],
						subagents: { active: [] },
					}
					// Use the picker-grade transactional admission even though no picker had
					// to be drawn. A provider-less candidate must leave an actionable choice,
					// not strand first run on the disabled unhealthy screen.
					const admissionSignal = signal ?? appLifetime.signal
					try {
						await hydrateSession(automaticPreferences, probe.detected, {
							signal: admissionSignal,
							announce,
						})
						if (!admissionSignal.aborted)
							pushMessage(
								'system',
								describeAutomaticChoice({
									provider: chosen,
									kind: automaticKind(chosen),
								}),
							)
						return
					} catch (error) {
						if (admissionSignal.aborted) return
						setPickerDetected(null)
						setPickerSelectionKind('provider-and-model')
						setPickerInitialView('providers')
						setPickerNotice(
							explainFailure(error, `Couldn’t start with your ${chosen.entry.label} sign-in.`),
						)
						setPhase('picker')
						return
					}
				}
				if (signedIn.length > 1) {
					setPickerDetected(signedIn)
					setPickerSelectionKind('signed-in-subscription')
					setPickerInitialView('providers')
					setPickerNotice(
						'Several sign-ins are already on this computer. Choose which one Namzu should use.',
					)
					setPhase('picker')
					return
				}
				// No sign-in to prefer: start with what else this computer offers (a key, a local
				// server) so a first open works when something is already set up.
				// Nothing is saved; /model changes it, and a later key or sign-in wins next time.
				const automatic = automaticChoice(probe.detected)
				if (automatic) {
					const admissionSignal = signal ?? appLifetime.signal
					try {
						await hydrateSession(
							{
								version: 3,
								providers: [{ id: automatic.provider.entry.id }],
								subagents: { active: [] },
							},
							probe.detected,
							{ signal: admissionSignal, announce },
						)
						if (!admissionSignal.aborted) pushMessage('system', describeAutomaticChoice(automatic))
						return
					} catch (error) {
						if (admissionSignal.aborted) return
						setPickerDetected(null)
						setPickerSelectionKind('provider-and-model')
						setPickerInitialView('providers')
						setPickerNotice(explainFailure(error, 'Couldn’t start with what Namzu found.'))
						setPhase('picker')
						return
					}
				}
				setPickerDetected(null)
				setPickerSelectionKind('provider-and-model')
				setPickerInitialView('providers')
				setPhase('picker')
			} catch (err) {
				if (signal?.aborted) return
				setPhase('unhealthy')
				setStartupExplained(err instanceof ConfigLoadError && err.complete)
				pushMessage(
					'system',
					// A startup refusal is Namzu's own repair instruction ("split histories … run
					// namzu state …"), so it is shown as written.
					err instanceof Error && err.message && !isMachineError(err)
						? err.message
						: explainFailure(err, 'Could not check which agents are available.'),
					false,
					STARTUP_STOP_GLYPH,
				)
			}
		},
		[appLifetime.signal, continueAfterSignIn, ensureSessions, hydrateSession, pushMessage],
	)

	// `startOrFinishLogin` is declared above `runProbe` and calls it, so it
	// reads the current one through a ref rather than closing over a stale
	// binding or forcing the two into a declaration order that reads backwards.
	runProbeRef.current = runProbe

	// Said inside the trust box when the trusted folders list exists but does not read.
	const [trustListNotice, setTrustListNotice] = useState<string | undefined>(undefined)

	// A trusted folder's new or changed hooks and tool servers are asked about one at a time,
	// before anything of its configuration is in use.
	const [entryReview, setEntryReview] = useState<{
		readonly entries: readonly JudgedProjectEntry[]
		readonly index: number
	}>()
	const entryShownAtRef = useRef<number | null>(null)
	/** What the screen asked about, so the question cards do not ask again in the same run. */
	const entriesAskedRef = useRef(new Set<string>())
	/** Set once an answer changed what the folder may run, so its files are read again. */
	const entriesAnsweredRef = useRef(false)

	const startTrustedProject = useCallback(() => {
		setPhase('probing')
		try {
			if (entriesAnsweredRef.current) {
				const fresh = refreshTrustedProjectContext(initialCtx, trustedCwdRef.current)
				ctxRef.current = fresh
				setCtx(fresh)
			} else activateTrustedProject()
			void runProbe()
		} catch (err) {
			setPhase('unhealthy')
			setStartupExplained(err instanceof ConfigLoadError && err.complete)
			pushMessage('system', projectSettingsFailure(err), false, STARTUP_STOP_GLYPH)
		}
	}, [activateTrustedProject, initialCtx, pushMessage, runProbe])

	const openTrustedProject = useCallback(() => {
		const options = initialCtx.configOptions
		const waiting = options
			? readFolderEntries({ ...options, cwd: trustedCwdRef.current }).filter(
					(entry) => entry.state === 'waiting',
				)
			: []
		if (waiting.length > 0 && stdout.isTTY) {
			entryShownAtRef.current = Date.now()
			for (const entry of waiting) entriesAskedRef.current.add(entryId(entry))
			setEntryReview({ entries: waiting, index: 0 })
			setPhase('review')
			return
		}
		const left = waitingEntriesMessage(waiting)
		if (left) pushMessage('system', left)
		startTrustedProject()
	}, [initialCtx, pushMessage, startTrustedProject, stdout.isTTY])

	/** `later` leaves every entry still unanswered waiting and starts the session. */
	const answerEntry = useCallback(
		(answer: 'run' | 'off' | 'next' | 'later') => {
			const review = entryReview
			const entry = review?.entries[review.index]
			const options = initialCtx.configOptions
			if (!review || !entry || !options) return
			if (answer === 'run' || answer === 'off') {
				try {
					answerFolderEntries({ ...options, cwd: trustedCwdRef.current }, answer, [entry])
					entriesAnsweredRef.current = true
				} catch (err) {
					// Not fatal: the entry stays waiting and is asked about again.
					pushSystem('error', explainFailure(err, 'Your answer was not saved.'))
				}
			}
			if (answer !== 'later' && review.index + 1 < review.entries.length) {
				entryShownAtRef.current = Date.now()
				setEntryReview({ entries: review.entries, index: review.index + 1 })
				return
			}
			setEntryReview(undefined)
			startTrustedProject()
		},
		[entryReview, initialCtx, pushSystem, startTrustedProject],
	)

	// Trust gate runs first: don't touch the folder until the user trusts it.
	useEffect(() => {
		if (isTrusted(trustedCwdRef.current)) {
			openTrustedProject()
			try {
				const { pending } = pendingProjectMcpServers({
					cwd: trustedCwdRef.current,
				})
				if (pending.length > 0 && !stdout.isTTY) {
					pushMessage('system', pendingServersMessage(pending))
				}
			} catch {
				// A broken .mcp.json is reported by the load itself.
			}
		} else {
			// A list that exists but does not read trusts nothing: the box says so, since it
			// asks again about a folder the person may already have trusted.
			const problem = trustListProblem()
			setTrustListNotice(problem ? unreadableTrustListNotice(problem) : undefined)
			setPhase('trust')
		}
	}, [openTrustedProject, pushMessage, stdout.isTTY])

	// Starts the settle window when the gate is on screen, and clears it when it
	// leaves so a later stray key can never be measured against a stale one.
	useEffect(() => {
		trustShownAtRef.current = phase === 'trust' ? Date.now() : null
	}, [phase])

	const acceptTrust = useCallback(
		(newList = false) => {
			try {
				if (newList) {
					// Asked for by name in the box: the old list is kept, and read back, before it goes.
					const { kept } = startNewTrustList(trustedCwdRef.current)
					if (kept)
						pushMessage(
							'system',
							`Started a new trusted folders list with this folder. The old list is kept in ${homePath(kept)}.`,
						)
				} else trustDir(trustedCwdRef.current)
			} catch (err) {
				// Not fatal: the folder is trusted for this session. The reason it was not
				// remembered is said once, because the next start will ask again.
				pushSystem('error', explainFailure(err, 'Trusted for this session only.'))
			}
			try {
				// Accepting answers for the servers the gate showed in full; ones it
				// only counted, and ones added later, stay pending.
				approveShownMcpServers(
					resolveNamzuHome(),
					trustedCwdRef.current,
					shownToolServers(trustGrants),
				)
				const options = initialCtx.configOptions
				if (options) {
					approveEntriesOnTrust(
						{ ...options, cwd: trustedCwdRef.current },
						shownFolderEntries(trustGrants),
					)
					entriesAnsweredRef.current = true
				}
			} catch (err) {
				// Not fatal: what was not saved stays waiting and is asked about.
				pushSystem('error', explainFailure(err, 'The approvals were not saved.'))
			}
			// What the screen only counted, or could not show, is asked about one at a time.
			openTrustedProject()
		},
		[initialCtx, openTrustedProject, pushMessage, pushSystem, trustGrants],
	)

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
	const statusLineText = useStatusLine({
		config: ctx.statusLine,
		enabled: stdout.isTTY === true && phase !== 'trust' && phase !== 'review',
		cwd: ctx.cwd,
		columns: terminal.columns,
		read: async () => {
			const sessionId = scopeRef.current?.sessionId
			const reading = sessionId ? await readSavedSpend(sessionId) : null
			const provider = session?.providerId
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
						}
					: {}),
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
		},
		triggers: [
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
		],
	})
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
		furnitureRows: LIVE_FURNITURE_ROWS + fullToolFurniture + pendingInputFurniture,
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
	}, [flowFreeze, flowWidth, flowHeight, hyperlinks])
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
	}, [permission, saveSkillPrompt, planPrompt, questionDialog, scheduleReviewPrompt])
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
			shellRunningRows(shellShown),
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
		[pushMessage],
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

	// `/resume`: open the picker with this folder's recent conversations.
	/**
	 * `/abandon`: close this conversation's paused or interrupted turn without
	 * resuming it (`turn_failed{ abandoned }`), so the next prompt can begin a
	 * turn. A turn running in this process is stopped with esc, not abandoned.
	 */
	const abandonActiveTurn = useCallback(
		async (reason: string): Promise<void> => {
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			if (!sessions || !scope || !conversationMaterializedRef.current) {
				pushMessage('system', 'Nothing to stop: this conversation has no reply yet.')
				return
			}
			if (abortRef.current || state !== 'idle') {
				pushMessage(
					'system',
					'A reply is running here. Press Esc to stop it; /abandon closes a paused or interrupted one.',
				)
				return
			}
			try {
				const active = await activeConversationTurn(sessions, scope.sessionId)
				if (!active) {
					pushMessage('system', 'This conversation has no paused or interrupted reply to abandon.')
					return
				}
				if (!session?.abandonTurn) {
					pushMessage('system', 'This conversation cannot stop a paused reply.')
					return
				}
				await session.abandonTurn(active.turnId as TurnId, reason)
				setHandoffPark(null)
				pausedTurnMayBeWaitingRef.current = false
				pushMessage('system', PAUSED_TURN_LINES.abandoned)
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Couldn’t stop the paused reply.'))
			}
		},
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
	/** The conversation moved on elsewhere: draw it as it is now, with nothing continued. */
	const showConversationAsItIs = useCallback(
		async (sessions: CliSessions, sessionId: SessionId, stillHere: () => boolean) => {
			try {
				const messages = await loadConversation(sessions, sessionId)
				if (!stillHere() || abortRef.current) return
				modelHistoryRef.current = messages
				// `/copy` answers from what is on screen now.
				const output = latestAssistantOutput(messages)
				lastCompletedOutputRef.current = output ? { text: output, provenance: 'persisted' } : null
				await printLiveRowsBeforeClear()
				settleAllRef.current = false
				resetTranscript()
				setMessages(
					projectConversation(messages, nextId, [], {
						trail: trailFromRecords(journalOf(messages)),
						cwd: ctxRef.current.cwd,
						attachmentDir: attachmentDirOf(sessions, sessionId),
						showTurnDuration: showTurnDurationRef.current,
					}),
				)
				pushMessage(
					'system',
					'That reply is no longer the last one here, so nothing was continued. The conversation is shown as it is now.',
				)
				await offerUnfinishedReply(sessions, sessionId, journalOf(messages))
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Couldn’t read this conversation again.'))
			}
		},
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
		async (resume?: {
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
		}): Promise<boolean> => {
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			if (!sessions || !scope || !conversationMaterializedRef.current || !session?.hasProvider) {
				if (resume?.explain)
					pushMessage('system', 'Nothing to continue here: this conversation has no reply yet.')
				return false
			}
			// What was offered, or paused on screen, is the only reply that answer is about. Read
			// before anything is waited for: a message sent meanwhile takes it off the screen.
			const offered = resume?.park ?? handoffParkRef.current
			// A tool server being changed is changed before the reply goes on, so it runs without what
			// was turned off. The conversation and its pause are read again after the wait.
			if (toolChangesRef.current > 0) {
				const generation = conversationGenRef.current
				resumeWaitingRef.current += 1
				try {
					await new Promise<void>((resolve) => toolChangeWaitersRef.current.push(resolve))
					if (generation !== conversationGenRef.current) return true
					return await resumeActiveTurnRef.current({
						...resume,
						...(offered ? { park: offered } : {}),
					})
				} finally {
					resumeWaitingRef.current -= 1
					setQueueSettleVersion((version) => version + 1)
				}
			}
			const resumedSessionId = scope.sessionId
			// An approved plan may move the person to a new conversation while this reply is still
			// settling: from then on the screen and the history are no longer its own.
			const generation = conversationGenRef.current
			const stillHere = (): boolean => conversationGenRef.current === generation
			const active = await activeConversationTurn(sessions, resumedSessionId).catch(() => undefined)
			// With nothing active, only an offer made at opening can be older than the screen.
			const stale = active ? offered?.turnId !== active.turnId : offered?.reopened === true
			if (offered && stale && !abortRef.current) {
				setHandoffPark(null)
				await showConversationAsItIs(sessions, resumedSessionId, stillHere)
				return true
			}
			if (!active) {
				if (resume?.explain) pushMessage('system', 'Nothing to continue here: no reply is paused.')
				return false
			}
			// A continued reply whose run is still being settled owns the turn too.
			if (abortRef.current || resumeSettlingRef.current !== null || state !== 'idle') {
				pushMessage(
					'system',
					'Wait for the current reply to finish before continuing the paused one.',
				)
				return true
			}
			// Questions about tool calls cannot outlive the session that asked them:
			// the calls did not run, nobody is asked again, and the turn is closed.
			if (
				session.abandonTurn &&
				!(await scheduleRef.current?.isParked()) &&
				(await unansweredReviewPark(sessions, resumedSessionId).catch(() => undefined))
			) {
				try {
					await session.abandonTurn(
						active.turnId as TurnId,
						'The session ended while the questions about its tool calls were open.',
					)
					pushMessage('system', PAUSED_TURN_LINES.unansweredReview)
				} catch (err) {
					pushSystem('error', explainFailure(err, 'Couldn’t close the unanswered questions.'))
				}
				return true
			}
			// A reply whose process is gone, or one that was told something after its saved step,
			// goes on in a new turn that reads the whole conversation (`unfinished-reply.ts`).
			const cut = await import('./unfinished-reply.js')
			const way = await cut.continuationOf(sessions, resumedSessionId, active)
			// Reading takes a moment: a reply sent meanwhile has the screen.
			if (!stillHere() || abortRef.current) return true
			if (way.from === 'nowhere') {
				pushMessage('system', way.why)
				return true
			}
			// A bare `/resume` then opens the list, as with no reply to continue.
			if (way.from === 'nothing-saved') {
				if (resume?.explain) pushMessage('system', 'Nothing to continue here: send a message.')
				return false
			}
			if (way.from === 'whole-conversation') {
				setHandoffPark(null)
				pausedTurnMayBeWaitingRef.current = false
				if (!resume?.automatic) pushMessage('system', PAUSED_TURN_LINES.resuming)
				replaceQueued([
					{
						kind: 'notice',
						text: cut.CUT_REPLY_CONTINUATION,
						generation,
						continuesCutReply: active.turnId,
					},
					...roundQueueRef.current.items(),
				])
				advanceQueueContinuation()
				return true
			}
			const cutReply = offered?.turnId === active.turnId && offered.cutReply === true
			setHandoffPark(null)
			pausedTurnMayBeWaitingRef.current = false
			const ac = new AbortController()
			abortRef.current = ac
			// As for a new reply: nothing else starts until this one's stream has unwound.
			const turnToken = {}
			unsettledTurnGenerationsRef.current.set(turnToken, generation)
			resumeSettlingRef.current = turnToken
			replyCutOffRef.current = false
			movedAsideRef.current.clear()
			clearReplyLive()
			setState('thinking')
			discardThinking()
			let scheduledRun = false
			// What the continued run's calls did, for the task's own record of it.
			const scheduledCalls: Extract<AgentEvent, { kind: 'tool-end' }>[] = []
			let restoreBrowser: (() => Promise<void>) | undefined
			try {
				// A scheduled run parked on a decision: the operator answers the
				// parked batch here, and the turn continues under the job's rules.
				const scheduled = active.paused
					? await scheduleRef.current?.prepareResume(permissionModeRef.current, {
							cwd: ctxRef.current.cwd,
							roots: session.directories?.list() ?? [],
							sandboxed: session.sandbox.workspace !== 'host',
							// The resumed turn runs on the job's provider: one this
							// session has no credential for is refused before asking.
							providers: detected.map((item) => item.entry.id),
							browser: session.browser !== undefined,
							planRefusal: session.planRefusal,
						})
					: undefined
				if (scheduled && 'leave' in scheduled) {
					if (!scheduled.told)
						pushMessage('system', 'The scheduled run stays waiting. /resume asks again.')
					return true
				}
				if (scheduled && 'abandon' in scheduled) {
					scheduledRun = true
					if (!session.abandonTurn) throw new Error('this session cannot abandon turns')
					await session.abandonTurn(active.turnId as TurnId, scheduled.abandon)
					pushMessage('system', PAUSED_TURN_LINES.abandonedScheduled)
					return true
				}
				scheduledRun = scheduled !== undefined
				const { browser: jobBrowser, ...scheduledParams } = scheduled ?? { jobMode: undefined }
				// A job's browser grant: this turn drives the job's profile, held
				// to its sites, and the session's own comes back when it ends.
				if (jobBrowser && session.browser) {
					restoreBrowser = await session.browser.runAs(jobBrowser)
					pushMessage(
						'system',
						`The browser uses the job’s profile ${jobBrowser.profile} for this run, on its sites only.`,
					)
				}
				// As before a new message: a server turned off since the pause, from any window or
				// terminal, is not used by the rest of this reply.
				takeToolServerSwitches(session)
				// Said once the turn really continues: a scheduled park can still
				// be left waiting or abandoned above.
				if (!resume?.automatic) pushMessage('system', PAUSED_TURN_LINES.resuming)
				// What was cut short, found on opening, is told to the model as a new reply is. A saved
				// step takes no later news, so the finding of it is waited for.
				if (!scheduled) await recoveringRef.current
				if (!stillHere() || ac.signal.aborted) return true
				const note = resume?.handoffReason
					? handoffContinuationNote(resume.handoffReason, undefined, undefined, resume.operatorNote)
					: undefined
				let settled: StreamState | undefined
				await runTurnRef.current?.({
					kind: 'resume',
					text: '',
					turnId: active.turnId as TurnId,
					controller: ac,
					token: turnToken,
					...(scheduled
						? { scheduled: scheduledParams as Omit<ScheduledResumeParams, 'browser'> }
						: {}),
					...(note ? { note } : {}),
					cutReply,
					onEvent: (event) => {
						if (scheduledRun && event.kind === 'tool-end') scheduledCalls.push(event)
					},
					onSettled: (st) => {
						settled = st
					},
				})
				// The resumed segment was appended to the log; the fold is the context
				// the next prompt continues from.
				const history = await loadConversation(sessions, resumedSessionId)
				if (stillHere()) modelHistoryRef.current = history
				// A successfully completed checkpoint frees the conversation's active
				// slot. Only then may prompts queued behind the paused turn start. A
				// repeated pause, failed resume, unreadable log, or conversation switch
				// keeps dependent work held for an explicit operator decision.
				const holding = roundQueueRef.current.pause()?.outcome
				if (
					(holding === 'paused' || holding === 'failed') &&
					scopeRef.current?.sessionId === resumedSessionId
				) {
					const next = await activeConversationTurn(sessions, resumedSessionId).catch(() => null)
					if (settled?.completed && next === undefined) advanceQueueContinuation()
					// A try that failed and left the reply paused keeps the hold a pause put there, which
					// the try that succeeds lifts.
					else if (holding === 'failed' && next?.paused) setQueuePause({ outcome: 'paused' })
				}
			} catch (err) {
				if (stillHere()) pushSystem('error', explainFailure(err, 'Couldn’t continue this reply.'))
			} finally {
				// A reply that started since owns the screen.
				const replaced = abortRef.current !== null && abortRef.current !== ac
				if (abortRef.current === ac) abortRef.current = null
				unsettledTurnGenerationsRef.current.delete(turnToken)
				if (stillHere() && !replaced) {
					permissionAsksRef.current?.closeOwn({
						kind: 'reject',
						feedback: 'The owning turn ended.',
					})
					clearReplyLive()
					setState('idle')
				}
				// A scheduled run answered here records its end in its job now —
				// completed, failed or cancelled — not at a scheduler's next tick,
				// which may never come. One that parked again stays waiting.
				try {
					if (scheduledRun) await scheduleRef.current?.settleAnswered(scheduledCalls)
					await restoreBrowser?.().catch(() => undefined)
				} finally {
					if (resumeSettlingRef.current === turnToken) resumeSettlingRef.current = null
					setQueueSettleVersion((version) => version + 1)
				}
			}
			return true
		},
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
			void schedulerLine(home()).then(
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
				!abortRef.current,
			resume: () => {
				const parked = handoffParkRef.current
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
							at: Date.now() + autoResumeDelayMs(attempt),
						},
					})
				})()
			},
		})
	}, [autoResumeAt, autoResumeTurn, phase, state, resumeActiveTurn, setHandoffPark])
	// The countdown in the hint line is redrawn once a second while it counts.
	useEffect(() => {
		if (autoResumeAt === undefined) return
		const timer = setInterval(() => setAutoResumeTick((n) => n + 1), 1_000)
		return () => clearInterval(timer)
	}, [autoResumeAt])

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
	useEffect(() => {
		if (signInWatchTurn === undefined) signInWatchStartRef.current = null
		if (signInWatchTurn === undefined || !signInWatchOn) return
		if (signInWatchGaveUpRef.current === signInWatchTurn) return
		if (phase !== 'ready' || state !== 'idle') return
		const control = browserControlRef.current
		if (!control || control.status().headless) return
		// A restart (the screen was busy for a moment) keeps the time already spent.
		const startedAt =
			signInWatchStartRef.current?.turnId === signInWatchTurn
				? signInWatchStartRef.current.at
				: Date.now()
		signInWatchStartRef.current = { turnId: signInWatchTurn, at: startedAt }
		const remaining = SIGNIN_WATCH_MS - (Date.now() - startedAt)
		if (remaining <= 0) return
		return startSignInWatch({
			watchMs: remaining,
			peek: () => control.peekSignIn(),
			ready: () =>
				handoffParkRef.current?.turnId === signInWatchTurn &&
				!composerHasDraftRef.current &&
				!abortRef.current,
			onTimeout: () => {
				if (handoffParkRef.current?.turnId !== signInWatchTurn) return
				signInWatchGaveUpRef.current = signInWatchTurn
				pushMessageRef.current(
					'system',
					'Still waiting for you to sign in. Press Enter when you have, or Esc to stop.',
				)
			},
			onCleared: () => {
				const parked = handoffParkRef.current
				if (parked?.turnId !== signInWatchTurn || parked.reason === undefined) return
				if (signInAutoResumesRef.current >= SIGNIN_AUTO_RESUME_CAP) {
					signInWatchGaveUpRef.current = signInWatchTurn
					pushMessageRef.current(
						'system',
						'Stopped checking for your sign-in. Press Enter when you have signed in, or Esc to stop.',
					)
					return
				}
				signInAutoResumesRef.current += 1
				pushMessageRef.current('system', 'Looks like you signed in. Continuing.')
				void resumeActiveTurnRef.current({ handoffReason: parked.reason, automatic: true })
			},
		})
	}, [signInPark, signInWatchTurn, signInWatchOn, phase, state])

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const openResumePicker = useCallback(
		async (query?: string, pr?: PullRequestFilter) => {
			const sessions =
				sessionsRef.current ?? (await ensureSessions().then(() => sessionsRef.current))
			if (!sessions) {
				pushMessage('system', 'Conversation history is unavailable in this folder.')
				return
			}
			// Only a bare `/resume` continues the reply here: one that names something opens that.
			if (!query?.trim() && !pr && (await resumeActiveTurn())) return
			// The list is read from the session logs the first time anything asks for it;
			// say so while a person waits, and take the line away when it is read.
			const loadingId =
				!palDefinitionRef.current && sessions.index.syncPending
					? pushMessage('system', 'Loading sessions…')
					: null
			const clearLoading = () => {
				if (loadingId !== null) setMessages((rows) => rows.filter((row) => row.id !== loadingId))
			}
			try {
				const owner = palDefinitionRef.current
				const recent = owner
					? (await listPalConversations(owner.workspace, owner.id)).map((row) => ({
							...row,
							id: asSessionId(row.id),
						}))
					: await listRecent(sessions, 50)
				clearLoading()
				// Don't offer the active (empty/just-started) conversation.
				const needle = query?.trim() ?? ''
				const everyone = recent.filter((c) => c.id !== scopeRef.current?.sessionId)
				// A full session id names one conversation: open it, no list.
				const exact = needle.length > 0 ? everyone.find((c) => c.id === needle) : undefined
				if (exact && !pr && openConversationRef.current) {
					// Keep the picker up for the read, as a pick from the list does, so
					// the composer takes nothing for a switch that is not settled.
					setResumePr(null)
					setResumeList(everyone)
					setResumeOthers(null)
					setResumeQuery(needle)
					setResumeScope('folder')
					setResumeRenaming(null)
					setResumeNotice(undefined)
					setSelectedResume(Math.max(0, everyone.indexOf(exact)))
					setPhase('resume')
					await openConversationRef.current(exact)
					return
				}
				const linked = onlyLinkedToPullRequest(everyone, pr ?? null)
				// Words that no title holds may still be in what was said, which the open picker
				// searches; only a list with nothing to search is turned down here.
				const others = needle.length > 0 && !owner ? linked : filterConversations(linked, needle)
				if (others.length === 0) {
					pushMessage(
						'system',
						noResumeText({
							query: query?.trim() ?? '',
							anyHere: recent.length > 0,
							...(pr ? { pr } : {}),
						}),
					)
					return
				}
				setResumePr(pr ?? null)
				setResumeList(everyone)
				setResumeOthers(null)
				setResumeQuery(needle)
				setResumeScope('folder')
				setResumeRenaming(null)
				setResumeNotice(undefined)
				setSelectedResume(0)
				setPhase('resume')
			} catch (err) {
				clearLoading()
				pushSystem('error', explainFailure(err, 'Could not list conversations.'))
			}
		},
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

	/**
	 * Ask the subscriptions and print what they say: every provider for `/usage`, only the
	 * conversation's own after `/status`.
	 */
	const showUsageLimits = useCallback(
		(providerId: string | undefined, which: 'all' | 'own' = 'own') => {
			const generation = conversationGenRef.current
			const owner = () => `${limitsProviderRef.current} ${terminalLimits.owner()}`
			const askedFor = owner()
			// An account report is for the person: a command the model runs meanwhile never gets it.
			const show = (...row: Parameters<typeof pushMessage>) => {
				const capture = commandCaptureRef.current
				commandCaptureRef.current = null
				try {
					return pushMessage(...row)
				} finally {
					commandCaptureRef.current = capture
				}
			}
			const progressId = show('system', 'Reading usage limits…')
			const done = () => setMessages((rows) => rows.filter((row) => row.id !== progressId))
			void terminalLimits.refresh(which === 'all' ? undefined : providerId).then(
				(view) => {
					done()
					if (generation !== conversationGenRef.current) return
					if (owner() !== askedFor) {
						show('system', ACCOUNT_CHANGED_WHILE_READING)
						return
					}
					const providers =
						which === 'all'
							? view.providers
							: view.providers.filter((entry) => entry.provider === providerId)
					show('system', usageReport({ providers }, providerId), false, '⎿')
				},
				(err) => {
					done()
					if (generation !== conversationGenRef.current) return
					show(
						'system',
						owner() === askedFor
							? explainFailure(err, 'Could not read the usage limits.')
							: ACCOUNT_CHANGED_WHILE_READING,
					)
				},
			)
		},
		[pushMessage, terminalLimits],
	)

	/** `/mcp reconnect|login|enable|disable`. */
	const controlToolServers = (verb: McpControlVerb, target: string | undefined): void => {
		if (!session) {
			pushMessage('system', 'Tool servers can be changed once the conversation starts.')
			return
		}
		const now = ctxRef.current
		const profile = now.configDebug?.selectedProfile?.name
		// A sign-in takes a while: what follows it works on the session that is open then.
		const owner = () => previousSessionRef.current ?? session
		void runMcpControl(
			{
				cwd: now.cwd,
				...(now.configOptions || profile
					? { configOptions: { ...now.configOptions, ...(profile ? { profile } : {}) } }
					: {}),
				launched: now.launchMcpServers ?? {},
				strict: now.strictMcpConfig === true,
				get session() {
					return owner()
				},
				say: (text) => pushMessage('system', text, false, '⎿'),
				applySettings: () => takeToolServerSwitches(owner(), true),
				hold: () => {
					toolChangesRef.current += 1
					let held = true
					return () => {
						if (!held) return
						held = false
						toolChangesRef.current -= 1
						if (toolChangesRef.current === 0)
							for (const go of toolChangeWaitersRef.current.splice(0)) go()
						// What waited behind the change starts now.
						setQueueSettleVersion((version) => version + 1)
					}
				},
				busy: () => stateRef.current !== 'idle' || abortRef.current !== null,
				later: (line) => enqueueQueued({ kind: 'human', text: line, command: true }),
				openBrowser: (url) => openInBrowser(url),
				signIns: toolServerSignInsRef.current,
				signal: appLifetime.signal,
			},
			verb,
			target,
		).catch((error: unknown) =>
			pushSystem('error', explainFailure(error, 'The tool server command did not finish.')),
		)
	}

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
	const runDoctorInSession = useCallback(async () => {
		if (doctorRunningRef.current) {
			pushMessage('system', 'The health check is already running.')
			return
		}
		doctorRunningRef.current = true
		const progressId = pushMessage('system', 'Checking…')
		try {
			const { runLiveDoctor } = await import('../doctor/live.js')
			const { describePlainDoctor } = await import('../doctor/plain-report.js')
			const report = await runLiveDoctor({
				...(ctxRef.current.telemetry ? { telemetry: ctxRef.current.telemetry } : {}),
			})
			const plain = describePlainDoctor(report)
			setMessages((rows) => rows.filter((row) => row.id !== progressId))
			pushSystem(plain.level, plain.content, { detail: plain.detail })
		} catch (err) {
			setMessages((rows) => rows.filter((row) => row.id !== progressId))
			pushSystem('error', explainFailure(err, 'Could not run the health check.'))
		} finally {
			doctorRunningRef.current = false
		}
	}, [pushMessage, pushSystem])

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
			const others = resumeOthers ?? (await listOtherFolders(sessions))
			setResumeOthers(others)
			setResumeNotice(others.length === 0 ? 'No conversations in other folders yet.' : undefined)
			setResumeScope('all')
			setSelectedResume(0)
		} catch (err) {
			setResumeNotice(explainFailure(err, 'Could not list conversations in other folders.'))
		}
	}, [resumeScope, resumeOthers, setSelectedResume])

	/** Save a new name for a conversation in the picker, then show the list as it now reads. */
	const renameResumeRow = useCallback(
		async (target: RecentConversation, value: string) => {
			const sessions = sessionsRef.current
			if (!sessions) return
			const name = value.trim()
			// An empty name on a conversation nobody named changes nothing.
			if (name === '' && !target.named) return
			try {
				await setTitle(sessions, target.id, name)
				resumeSearch.changed(target.id)
				const refreshed = (await listRecent(sessions, 50)).filter(
					(c) => c.id !== scopeRef.current?.sessionId,
				)
				setResumeList(refreshed)
				setResumeNotice(undefined)
			} catch (err) {
				setResumeNotice(explainFailure(err, 'Could not save the name.'))
			}
		},
		[resumeSearch.changed],
	)

	/** Delete a conversation from the picker for good, after its second key. */
	const deleteResumeRow = useCallback(
		async (target: RecentConversation) => {
			const sessions = sessionsRef.current
			if (!sessions) return
			// The keyboard waits, as it does while a conversation is being opened.
			resumeCommittedRef.current = true
			setResumeNotice('Deleting…')
			try {
				await deleteConversationForGood(sessions, target.id, {
					// A job, or a `!` command, started in that conversation and still running.
					assertJobsIdle: (id) => {
						if (workingHere(namzuHomePath(), id)) {
							throw new Error('Stop this conversation’s background work first, then delete it.')
						}
					},
				})
				const without = (rows: readonly RecentConversation[]) =>
					rows.filter((row) => row.id !== target.id)
				setResumeList(without)
				resumeSearch.changed(target.id)
				setSelectedResume((index) => Math.max(0, index - 1))
				setResumeNotice(`Deleted “${displayConversationTitle(target.title)}”.`)
			} catch (err) {
				// A refusal is a sentence of its own; a failure of the system is put in plain words.
				setResumeNotice(
					err instanceof Error && !('code' in err)
						? `Not deleted. ${err.message}`
						: explainFailure(err, 'Could not delete the conversation.'),
				)
			} finally {
				resumeCommittedRef.current = false
			}
		},
		[resumeSearch.changed, setSelectedResume],
	)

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
	const permissionAnswerOptions = (pending: PendingPermission) => ({
		batchOnly: pending.batchOnly === true,
		screenConsent: pending.screenConsent === true,
		withheld: pending.withheld.length > 0,
		endsTurn: endsTurnOnNo(pending),
		cwd: ctx.cwd,
		mode: permissionModeRef.current,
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
	}, [session, pushSystem])

	// Resolve a pending permission prompt with the user's decision and tear
	// down the overlay. No-op if nothing is pending.
	const resolvePermission = useCallback(
		(requested: PermissionDecision) => {
			const shown = permissionShownRef.current
			if (!shown) return
			// The screen may show a bounded view, but a yes only binds the input
			// that was shown: the hash is the binding. It is taken again over the
			// request the SDK holds and will run, and must equal what the person
			// saw. A call that was never shown (a rule or the mode approved it while
			// it waited) is not checked here; the kernel records it as approved
			// without being shown.
			let decision = requested
			if (requested.kind === 'approve') {
				const again = buildPermissionReview(shown.source.toolCalls)
				if (!again.ok || again.envelopeHash !== shown.envelopeHash)
					decision = {
						kind: 'reject',
						feedback: 'Refused: the tool input changed after it was shown for approval.',
					}
			}
			// The provider resumes asynchronously after the decision. Leaving the
			// old state in place during that hand-off painted an empty `…` row and
			// the now-invalid approval footer, so a four-agent batch looked frozen
			// precisely while its children were starting. The turn is working from
			// the instant consent resolves; the next tool event will refine this to
			// `tool`, and the ordinary turn finalizer owns the transition to idle.
			setState('thinking')
			// A plain No that ends the turn leaves one interruption row when the turn closes.
			if (decision.kind === 'reject' && decision.endTurn === true) {
				refusalEndedTurnRef.current = true
				// The reply ends here: a command it moved aside for a typed message ends with it.
				stopMovedAsideCommands()
			}
			permissionAsksRef.current?.answer(decision)
		},
		[stopMovedAsideCommands],
	)

	/**
	 * Stop the running turn, and hand the screen back in a usable state.
	 *
	 * Returns whether there was one to stop, because the caller has different
	 * things to say in the two cases.
	 *
	 * The screen cleanup lives HERE, at the act that decided to stop, rather
	 * than in the turn's own `finally`. That was safe only while nothing could
	 * start another turn in between. `/resume` can — the abandoned loop unwinds
	 * long after the resumed conversation is on screen, and possibly after a
	 * turn in it has already begun — so a `finally` that resets the composer,
	 * the active tools and the abort handle would be resetting somebody else's.
	 *
	 * The pending permission prompt is settled first. A turn parked on that
	 * promise never reaches its own `finally` at all, so aborting alone would
	 * leave it hanging with its reply unsaved. It is the same decision Ctrl+C
	 * sends at that prompt, for the same reason.
	 */
	const interruptTurn = useCallback(
		(recoverInput = false, keepCommands = false): boolean => {
			const cancelledSwitch = cancelPendingModelSwitch()
			permissionAsksRef.current?.closeAll({
				kind: 'reject',
				feedback: 'User interrupted.',
			})
			const ac = abortRef.current
			if (!ac) {
				// A prompt still at the turn boundary: nothing has begun, so taking
				// the slot back is the whole interrupt. It drops itself when its
				// await returns.
				if (admissionRef.current) {
					const stopped = admissionRef.current.prompt
					admissionRef.current = null
					// Nothing of it was sent or drawn: a message the person stops goes back to the box.
					const box = boxContentRef.current.text
					if (
						recoverInput &&
						stopped.kind !== 'resume' &&
						isRecallableHumanPrompt(stopped) &&
						!composerShellRef.current &&
						!box.startsWith('!') &&
						parseSlash(box) === null
					)
						returnToBox(stopped)
					const activeSessionId = scopeRef.current?.sessionId
					if (activeSessionId) goalActivation.disarm(activeSessionId)
					wakeGoalDriver()
					if (recoverInput && roundQueueRef.current.items().length > 0)
						setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
					else discardQueued()
					setState('idle')
					return true
				}
				if (cancelledSwitch) {
					if (recoverInput && roundQueueRef.current.items().length > 0)
						setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
					else discardQueued()
				}
				return cancelledSwitch
			}
			replyCutOffRef.current = true
			// A send-now is not a stop: what the reply was running moves to a job.
			ac.abort(new TurnCancelled('user', { keepCommands }))
			// A command this reply moved aside, so a typed message could reach the
			// model, is part of what is being stopped.
			if (!keepCommands) stopMovedAsideCommands()
			// The kernel has not drained these inputs yet, so reclaim them before
			// closing the inbox. Esc and Ctrl+C hold them: nothing starts by itself
			// (send-now releases them). Leaving a conversation drops them.
			const undeliveredSteers = recoverInput ? (activeTurnInboxRef.current?.close() ?? []) : []
			const activeSessionId = scopeRef.current?.sessionId
			if (activeSessionId) goalActivation.disarm(activeSessionId)
			wakeGoalDriver()
			activeTurnTokenRef.current = null
			activeTurnInboxRef.current = null
			setPendingSteers([])
			// Dropped now so a second interrupt does not re-abort.
			abortRef.current = null
			if (recoverInput && undeliveredSteers.length > 0) {
				// Send now puts the steers first; a stop keeps the order they were sent in.
				replaceQueued(
					keepCommands
						? [...undeliveredSteers.map((input) => input.prompt), ...roundQueueRef.current.items()]
						: mergeUndeliveredLiveInput(roundQueueRef.current.items(), undeliveredSteers),
				)
				setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
			} else if (recoverInput && roundQueueRef.current.items().length > 0) {
				// What still waits stays visible but does not start on a cancelled answer.
				setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
			} else discardQueued()
			clearReplyLive()
			setState('idle')
			return true
		},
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
	/**
	 * The one way a turn is interrupted from the keyboard: stop it, then leave
	 * the one interruption row behind. The row hangs under the call that was
	 * running when there was one (read before the stop clears it), and says
	 * only "Interrupted" after a send-now steer, whose answer is already on its
	 * way. `always` draws the row even when nothing was running to stop.
	 * `recalled` says the waiting messages are on their way into the box, so the
	 * stopped turn's own message must not be put there over them.
	 */
	const interruptWithRow = useCallback(
		(
			recoverInput: boolean,
			options?: {
				readonly steered?: boolean
				readonly always?: boolean
				readonly recalled?: boolean
			},
		) => {
			const callRunning = activeToolsRef.current.length > 0
			// The calls the interrupt cuts off have no row of their own yet (a row is
			// written when a call ends); the line under them must not stand alone.
			const cutOff = interruptedCallHeads(activeToolsRef.current)
			const takeBack = options?.steered || options?.recalled ? undefined : planTakeBack()
			// A send-now keeps the running command: it becomes a job before the
			// stop returns, so a job that was not there before is that command.
			const jobsBefore = options?.steered
				? new Set((session?.jobs?.() ?? []).map((job) => job.id))
				: undefined
			const interrupted = interruptTurn(recoverInput, options?.steered === true)
			if (interrupted && takeBack) {
				applyTakeBack(takeBack)
				return interrupted
			}
			const movedToBackground =
				jobsBefore !== undefined &&
				(session?.jobs?.() ?? []).some((job) => job.status === 'running' && !jobsBefore.has(job.id))
			if (movedToBackground)
				setJobSnapshot({ ownerSession: session, jobs: session?.jobs?.() ?? [] })
			if (interrupted || options?.always === true) {
				const row = interruptionRow({
					callRunning,
					...(options?.steered ? { steered: true } : {}),
					...(movedToBackground ? { movedToBackground: true } : {}),
				})
				for (const head of cutOff) pushRow(head)
				pushMessage('system', row.content, false, row.glyph, undefined, row.color)
			}
			return interrupted
		},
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
			exitNow()
		}
		return () => {
			terminationExit.current = null
		}
	}, [terminationExit, interruptTurn, exitNow, leaveWaitingMessages])

	/**
	 * Load the chosen conversation into the transcript and continue in it.
	 *
	 * A turn may still be running when this happens — the composer stays live
	 * while the agent works, and a slash action is dispatched ahead of the
	 * message queue — and until this aborted it, three things went wrong at
	 * once. Its rows appended into the resumed transcript. Its queued follow-ups
	 * would have run against a conversation nobody asked them of. And, the one
	 * that outlived the process, its `appendMessages` wrote into the RESUMED
	 * conversation's durable record, because `sessionId` was mutated on a
	 * `SessionScope` the running loop held the very same object of.
	 *
	 * The mutation below stays, and it is the sharing that makes it necessary:
	 * `createAgentSession` closed over this exact object and spreads it into
	 * every `query()`, so replacing it here would leave the agent attributing
	 * every future turn to the conversation the operator has left. `SessionScope`
	 * says as much — `sessionId` is its one non-`readonly` field. What changed is
	 * on the other side: a turn now fixes its own destination when it starts
	 * (see `runTurn`), so a shared cursor moving under it can no longer decide
	 * where it lands.
	 *
	 * The abandoned turn is not dropped in silence. It goes on consuming its own
	 * events, so its reply is whole, and persists into the conversation it
	 * belongs to; the operator is told that here, because those rows are
	 * correctly absent from the transcript now in front of them, and a turn that
	 * vanishes with no account of where it went is the same defect as one that
	 * lands in the wrong place.
	 *
	 * Nothing is disturbed until the new conversation is actually in hand. A
	 * read that fails leaves a running turn running where it belongs, exactly as
	 * cancelling the picker does.
	 *
	 * And the picker stays up for the length of the read rather than handing the
	 * screen back first. A composer that is live over an unsettled switch takes
	 * a message with nowhere to go: queued against a conversation being left, and
	 * then either dropped by the interrupt below or sent to a conversation nobody
	 * addressed it to. The screen should not accept input for a conversation that
	 * is not decided yet, and a read is usually too fast to see.
	 */
	const switchConversation = useCallback(
		async (conv: RecentConversation) => {
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			if (!sessions || !scope) {
				setPhase('ready')
				return
			}
			if (
				palDefinitionRef.current &&
				(abortRef.current || hasUnsettledTurn() || roundQueueRef.current.items().length > 0)
			) {
				setPhase('ready')
				pushMessage(
					'system',
					'Wait for this Pal’s current reply and queued messages to finish before opening another conversation.',
				)
				return
			}
			// The operator has committed; `Esc` no longer cancels from here, or a
			// press landing during the read would leave the picker closed and the
			// switch happening anyway.
			resumeCommittedRef.current = true
			let msgs: Awaited<ReturnType<typeof loadConversation>>
			let handoverNotes: string[]
			let bound: ReturnType<typeof conversationAccount> = {}
			try {
				await tuiPalDefinition(ctxRef.current.cwd, conv.id, ctxRef.current.palId)
				await requireWritableConversation(sessions, conv.id, 'resume conversation')
				msgs = await loadConversation(sessions, conv.id)
				handoverNotes = await readPlanHandoverNotes(sessions, conv.id)
				try {
					const records =
						journalOf(msgs) ??
						(await readConversationRecords(sessions, conv.id, 'tolerant'))?.records
					bound = conversationAccount(
						records ?? [],
						() => openCliAccounts({ defaultProviders: [] }).registry,
					)
				} catch {
					// A log that cannot be read for its account resumes on the usual sign-in.
				}
				void touchOpenedConversation(sessions, conv.id)
			} catch (err) {
				resumeCommittedRef.current = false
				setPhase('ready')
				pushSystem('error', explainFailure(err, 'Could not resume that conversation.'))
				return
			}
			resumeCommittedRef.current = false
			launchAwaitsChoiceRef.current = false
			setPhase('ready')
			const restored = projectConversation(msgs, nextId, [], {
				trail: trailFromRecords(journalOf(msgs)),
				cwd: ctxRef.current.cwd,
				attachmentDir: attachmentDirOf(sessions, conv.id),
				showTurnDuration: showTurnDurationRef.current,
			})
			// A queue can outlive its turn by one render: the turn has set idle and
			// cleared `abortRef`, while the passive queue pump is paused behind this
			// picker. `interruptTurn` correctly reports no RUNNING turn then, but an
			// early return from it must not make those old prompts cross the switch.
			const discardedQueued = roundQueueRef.current.items().length
			leaveWaitingMessages(false)
			const interrupted = interruptTurn()
			discardQueued()
			goalActivation.clear()
			wakeGoalDriver()
			cancelPendingModelSwitch()
			conversationGenRef.current += 1
			leavingConversationRef.current =
				scope.sessionId === conv.id ? undefined : (scope.sessionId as SessionId)
			setUsage(null)
			// A pause belongs to the conversation it paused; another one does not inherit it.
			setHandoffPark(null)
			pausedTurnMayBeWaitingRef.current = false
			autoResumeAttemptRef.current = 0
			selfMendingPauseRowRef.current.forget()
			resetConversationActivity()
			session?.resetTaskStore?.()
			activeTurnTokenRef.current = null
			// The rows the live region still holds are printed before the screen is cleared, as /clear does.
			await printLiveRowsBeforeClear()
			settleAllRef.current = false
			resetTranscript()
			if (!fullscreenOn && restored.length > HISTORY_AFTER_END_ROWS) {
				setHistoryHeld(true)
				setTimeout(() => setHistoryHeld(false), HISTORY_AFTER_END_MS)
			}
			// Commands run here whose output the model has not been sent yet.
			const { messages: unsentShell, note: passedShell } = restoreShellRecords(conv.id, msgs)
			setMessages([
				...restored,
				...projectConversation(unsentShell, nextId, [], { cwd: ctxRef.current.cwd }),
			])
			if (passedShell) pushMessage('system', passedShell)
			for (const note of handoverNotes) pushMessage('system', note)
			modelHistoryRef.current = msgs
			restoreSavedModeRef.current(msgs, conv.id)
			idleCompactionRef.current?.compactor.contextChanged()
			setHistory((previous) => [
				...previous,
				...promptHistoryFromConversation([...msgs, ...unsentShell]),
			])
			// Persisted conversation rows do not carry the live run/message identity
			// required by feedback validation. Do not leave the answer from the
			// conversation we just exited as a hidden `/feedback` target.
			lastAssistantMessage.current = null
			const persistedOutput = latestAssistantOutput(msgs)
			lastCompletedOutputRef.current = persistedOutput
				? { text: persistedOutput, provenance: 'persisted' }
				: null
			pendingGoalResumeRef.current = conv.id
			const leftConversation = scope.sessionId
			scope.sessionId = conv.id // new turns now attribute to the resumed session
			leavingConversationRef.current = undefined
			// The account goes with the conversation, as it does for `--resume`. One the person
			// saved in their preferences goes with every conversation; any other that the session
			// runs on was the departing one's, and stays behind.
			let accountPrefs: Preferences | undefined
			const running = savedPrefsRef.current
			if (!palDefinitionRef.current && running) {
				const departing = sessionAccountRef.current?.id
				const head = primaryProvider(running)
				let chain = running
				if (departing !== undefined && head.account === departing) {
					const file = readPreferences()
					const saved = file.status === 'ok' ? accountForProvider(file.prefs, head.id) : undefined
					const { account: _departing, ...usual } = head
					chain = {
						...running,
						providers: [
							saved ? { ...usual, account: saved } : usual,
							...running.providers.slice(1),
						],
					}
				}
				resumeAccountRef.current = null
				if ((accountOfPreferences(chain) ?? bound.accountId) !== departing) {
					sessionAccountRef.current = null
					resumeAccountRef.current = bound.accountId ?? null
					accountPrefs = chain
				}
				if (bound.fellBack) pushMessage('system', ACCOUNT_REMOVED_NOTICE)
			}
			// A session object that stays has its hooks told here; one rebuilt just below
			// (a Pal's, or one that needs another account) closes with the same reason.
			if (!palDefinitionRef.current && !accountPrefs)
				void session?.changeConversation?.({ from: leftConversation, reason: 'replaced' })
			if (palDefinitionRef.current) {
				setPhase('probing')
				palRouteSessionRef.current = null
				try {
					await session?.close('replaced')
					if (!savedPrefsRef.current) throw new Error('Select a model for this Pal conversation.')
					await hydrateSession(savedPrefsRef.current, detected)
				} catch (error) {
					setPhase('unhealthy')
					pushMessage(
						'system',
						explainFailure(error, 'Could not start this Pal conversation.'),
						false,
						STARTUP_STOP_GLYPH,
					)
				}
			} else if (accountPrefs) {
				setPhase('probing')
				try {
					// With a signal, a sign-in that cannot start is refused, never published.
					await hydrateSession(accountPrefs, detected, {
						signal: appLifetime.signal,
						keepEffort: true,
					})
				} catch (error) {
					// Left to the person, as a sign-in that will not start is: the departing
					// conversation's account is not used for this one.
					resumeAccountRef.current = null
					const notice = explainFailure(error, 'Could not start this conversation’s account.')
					setPickerDetected(null)
					setPickerSelectionKind('provider-and-model')
					setPickerInitialView('providers')
					pushMessage('system', notice)
					setPickerNotice(notice)
					setPhase('picker')
				}
			}
			// The scope now names the resumed conversation, so its finished
			// children are readable. Without this the first cockpit open after a resume
			// would have nothing to find.
			void hydrateSavedChildren()
			announceUnfinishedRuns()
			conversationMaterializedRef.current = true
			sourceDeliveryPollRef.current()
			pushMessage(
				'system',
				`Resumed: ${displayConversationTitle(displayTitleFor(conv.title, msgs))}`,
			)
			const restoredWaiting = restoreWaitingMessages(conv.id)
			if (restoredWaiting) pushMessage('system', restoredWaiting)
			await offerUnfinishedReply(sessions, conv.id, journalOf(msgs), !!restoredWaiting)
			if (discardedQueued > 0) {
				pushMessage(
					'system',
					`${discardedQueued} queued prompt${discardedQueued === 1 ? '' : 's'} stay${discardedQueued === 1 ? 's' : ''} with the conversation you left.`,
				)
			}
			if (interrupted) {
				// "is being saved", not "is saved". The write has not happened yet —
				// it runs when the abandoned turn finishes unwinding, which is after
				// this line — and a surface that reports a result it has not read is
				// the defect class this whole change is about. If that write fails,
				// the turn says so itself, in the same words `exec --json` uses.
				pushMessage(
					'system',
					'The reply that was running was stopped. What it had written so far is being saved to the conversation it started in, so it is not in the transcript above. A tool call that had already started was not undone.',
				)
			}
		},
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
		],
	)
	/** While a switch is under way nothing held for the chosen conversation is sent. */
	const resumeConversation = useCallback(
		async (conv: RecentConversation) => {
			resumeSwitchingRef.current = true
			try {
				await switchConversation(conv)
			} finally {
				resumeSwitchingRef.current = false
				setQueueSettleVersion((version) => version + 1)
			}
		},
		[switchConversation],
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

	/**
	 * Start a new conversation without deleting the one being left.
	 *
	 * The durable target is created first. `startConversation` can fail, and an
	 * operator who asked for a new chat must not lose a running turn merely
	 * because its empty successor could not be published. Once it exists, moving
	 * the shared scope and advancing the generation are one synchronous boundary:
	 * old events can still unwind and persist to their captured destination, but
	 * they cannot render into or start an SDK turn under the new conversation.
	 *
	 * A process whose initial persistence setup failed has no shared scope to
	 * move. It still gets an honest in-memory context reset; the notice names that
	 * it is not resumable instead of claiming a durable chat was created.
	 */
	const startFreshConversation = useCallback(
		async (
			clearScreen: boolean,
			handover?: {
				request: PlanApprovalRequest
				mode: PermissionMode
				turnId: TurnId
				signal?: AbortSignal | undefined
			},
		) => {
			if (conversationMutationRef.current) return
			// Messages queued behind a `/clear` or `/new` that waited for the reply
			// were typed for the conversation it opens, so they are kept.
			const keepQueued = queuedBehindCommandRef.current
			queuedBehindCommandRef.current = null
			if (
				!handover &&
				palDefinitionRef.current &&
				(abortRef.current || hasUnsettledTurn() || roundQueueRef.current.items().length > 0)
			) {
				pushMessage(
					'system',
					'Wait for this Pal’s current reply and queued messages to finish before starting another conversation.',
				)
				return
			}
			conversationMutationRef.current = 'new'
			setConversationMutation('new')
			// /overview made the conversation that is ending an Overview; the new one is an ordinary conversation.
			overviewRef.current = false

			const sourceScope = scopeRef.current
			const sessions = sessionsRef.current
			let targetSessionId: SessionId | null = null
			let handoverPrompt: string | undefined
			let switched = false
			try {
				if (handover && (!sourceScope || !sessions || !conversationMaterializedRef.current))
					throw new Error('the planning conversation is not being saved')
				handover?.signal?.throwIfAborted()
				if (sourceScope) {
					if (!sessions) throw new Error('the active conversation store is unavailable')
					// Publish the recoverable destination before interrupting or clearing
					// anything in the source conversation.
					if (palDefinitionRef.current) {
						targetSessionId = generateSessionId()
						await claimPalConversation(
							ctxRef.current.cwd,
							palDefinitionRef.current.id,
							targetSessionId,
						)
					} else targetSessionId = await startConversation(sessions)
				}

				if (handover && sessions && sourceScope && targetSessionId) {
					const source = sourceScope.sessionId
					const transcript = messagesNowRef.current
						.slice(-100)
						.filter((row) => row.role !== 'system')
						.map((row) => [row.role, row.content, ...(row.detail ?? [])].join(' ').slice(0, 2_000))
						.join('\n')
					handoverPrompt = await preparePlanHandover({
						...handover,
						sessions,
						sessionId: source,
						target: targetSessionId,
						transcript,
						sideModel: session?.sideModel,
						sourceTasks: session?.currentTaskStore?.(),
						targetTasks: session?.taskStoreFor?.({ ...sourceScope, sessionId: targetSessionId }),
					})
					handover.signal?.throwIfAborted()
					const note = await leavePlanHandoverNote(
						sessions,
						source,
						targetSessionId,
						handover.signal,
					)
					pushMessage('system', note)
				}

				const discardedQueued = Math.max(
					0,
					roundQueueRef.current.items().length - (keepQueued?.length ?? 0),
				)
				leaveWaitingMessages(false)
				const interrupted = interruptTurn()
				discardQueued()
				if (keepQueued?.length)
					roundQueueRef.current.replace(
						keepQueued.filter((item) => !(item.kind === 'human' && item.shell)),
					)
				goalActivation.clear()
				wakeGoalDriver()
				cancelPendingModelSwitch()
				switched = true
				conversationGenRef.current += 1
				setUsage(null)
				// A pause belongs to the conversation it paused; another one does not inherit it.
				setHandoffPark(null)
				pausedTurnMayBeWaitingRef.current = false
				autoResumeAttemptRef.current = 0
				selfMendingPauseRowRef.current.forget()
				resetConversationActivity()
				session?.resetTaskStore?.()
				activeTurnTokenRef.current = null
				modelHistoryRef.current = []
				idleCompactionRef.current?.compactor.contextChanged()
				lastAssistantMessage.current = null
				lastCompletedOutputRef.current = null
				if (sourceScope && targetSessionId) {
					const leftConversation = sourceScope.sessionId
					sourceScope.sessionId = targetSessionId
					// The next turn takes this mode from the terminal. The old turn
					// can still be settling its log under the mode it planned in.
					if (handover) commitPermissionMode(handover.mode, false, false)
					// Not awaited: a slow end hook must not hold the new conversation.
					if (!palDefinitionRef.current)
						void session?.changeConversation?.({
							from: leftConversation,
							reason: 'clear',
							starting: 'clear',
						})
					conversationMaterializedRef.current = true
					sourceDeliveryPollRef.current()
					// A fresh conversation owns no turns yet, so this normally reads
					// nothing. It runs anyway because the rule is "the scope changed,
					// re-read", and an exception here is how the resume path lost
					// its own re-read.
					void hydrateSavedChildren()
					if (palDefinitionRef.current) {
						setPhase('probing')
						palRouteSessionRef.current = null
						try {
							await session?.close('clear')
							if (!savedPrefsRef.current)
								throw new Error('Select a model for this Pal conversation.')
							await hydrateSession(savedPrefsRef.current, detected)
						} catch (error) {
							setPhase('unhealthy')
							pushMessage(
								'system',
								explainFailure(error, 'Could not start this Pal conversation.'),
								false,
								STARTUP_STOP_GLYPH,
							)
						}
					}
				}

				if (clearScreen) {
					await printLiveRowsBeforeClear()
					settleAllRef.current = false
					setMessages([])
					resetTranscript()
				}
				if (handoverPrompt) {
					pushMessage(
						'system',
						`Started a new conversation with the approved plan · ${permissionModeLabel(permissionModeRef.current)}`,
					)
					replaceQueued([{ kind: 'human', text: handoverPrompt, planHandover: true }])
				} else
					pushMessage(
						'system',
						sourceScope && targetSessionId
							? `Started a fresh conversation. The previous conversation is unchanged and remains in /resume.${
									clearScreen
										? ''
										: ' Earlier rows above are display only and are not part of this conversation’s model context.'
								}`
							: `Started a fresh conversation. Conversations cannot be saved right now, so this one is lost when you quit.${
									clearScreen
										? ''
										: ' Earlier rows above are display only and are not part of this conversation’s model context.'
								}`,
					)
				if (discardedQueued > 0) {
					pushMessage(
						'system',
						`${discardedQueued} queued prompt${discardedQueued === 1 ? '' : 's'} stay${discardedQueued === 1 ? 's' : ''} with the conversation you left.`,
					)
				}
				if (interrupted && !handover) {
					pushMessage(
						'system',
						'The reply that was running was stopped. What it had written so far is being saved to the conversation it started in; a tool call that had already started was not undone.',
					)
				}
				return true
			} catch (err) {
				if (handover && !switched && sessions && targetSessionId)
					await discardConversation(sessions, targetSessionId).catch(() => undefined)
				if (handover?.signal?.aborted) return

				pushSystem(
					'error',
					explainFailure(
						err,
						'Couldn’t start a new conversation. The current one and any running reply are unchanged.',
					),
				)
			} finally {
				conversationMutationRef.current = null
				setConversationMutation(null)
			}
		},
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

	/**
	 * Ask the small model for a name on a human message, for as long as the
	 * conversation has none (the desktop host follows the same rule).
	 *
	 * A side job: it runs beside the turn, never delays or fails it, one request
	 * at a time, and a conversation that already has a name or a title is left alone. The title
	 * shows at once in the terminal title and is saved for `/resume` when the log
	 * is free.
	 */
	const startGeneratedTitle = useCallback(
		(sideModel: SideModel | undefined, sessionId: SessionId, turnId: TurnId, message: string) => {
			const sessions = sessionsRef.current
			if (!sideModel || !sessions || !generatedTitleAttemptsRef.current.begin(sessionId)) return
			void (async () => {
				try {
					const existing = await titlesOf(sessions, sessionId)
					if (existing.named !== undefined || existing.generated !== undefined) {
						generatedTitleAttemptsRef.current.settle(sessionId)
						return
					}
					const title = await generateTitle({
						sideModel,
						sessionId,
						turnId,
						message,
						signal: AbortSignal.timeout(30_000),
					})
					if (title === undefined) {
						generatedTitleAttemptsRef.current.fail(sessionId)
						return
					}
					generatedTitleAttemptsRef.current.settle(sessionId)
					pendingGeneratedTitleRef.current = { sessionId, title }
					if (scopeRef.current?.sessionId === sessionId) {
						setConversationNames((names) =>
							names.named !== undefined ? names : { generated: title },
						)
					}
					// Saved at the end of a turn (or now, if none is running), never
					// while one starts: the turn's claim on the log does not wait.
					if (activeTurnTokenRef.current === null && roundQueueRef.current.items().length === 0) {
						await flushGeneratedTitle()
					}
				} catch {
					generatedTitleAttemptsRef.current.fail(sessionId)
				}
			})()
		},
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
	const terminalFocused = useTerminalFocused()
	const titleWorking = state === 'thinking' || state === 'tool'
	const titleWaiting = state === 'awaiting-permission'
	const motionReduced = useReducedMotion()
	const titleFrame = useTitleFrame(
		!motionReduced &&
			titleAnimates({
				working: titleWorking,
				focused: terminalFocused,
				env: process.env,
			}),
	)
	const terminalTitle = terminalTitleText({
		...conversationNames,
		busy: titleWorking && !underMultiplexer(process.env),
		frame: titleFrame,
		computer: computerUsing,
	})
	// Only the terminal this process is attached to has a title of ours to set; an
	// embedding that renders to another stream (a test harness, a pane) is left alone.
	const titledStream = stdout === process.stdout && terminalTitleEnabled(process.env, stdout.isTTY)
	useEffect(() => {
		if (!titledStream) return
		if (lastTerminalTitleRef.current === terminalTitle) return
		lastTerminalTitleRef.current = terminalTitle
		stdout.write(setTerminalTitleSequence(terminalTitle))
	}, [terminalTitle, titledStream, stdout])
	// The terminal's own progress indicator (`tui.terminalProgressBar`, on by default except under tmux, screen and dumb terminals):
	// indeterminate while a turn runs, paused while it waits for an answer, cleared when it settles
	// and on exit.
	const progressBarOn = terminalProgressEnabled(
		ctx.tui?.terminalProgressBar,
		process.stdout.isTTY,
		process.env,
	)
	// Written straight to the terminal, like the window title: Ink's own writer
	// prints its text as a line above the frame, which would push the frame down
	// a row on every change. The sequence moves no cursor, so it can go out
	// between frames, also when the frame is drawn on a proxy stream (full screen).
	useEffect(() => {
		if (!progressBarOn) return
		writeProgressSequence(terminalProgressSequence(titleWorking, titleWaiting))
	}, [progressBarOn, titleWorking, titleWaiting])
	useEffect(() => {
		if (!progressBarOn) return
		const clear = () => writeProgressSequence(terminalProgressSequence(false))
		process.once('exit', clear)
		return () => {
			process.removeListener('exit', clear)
			clear()
		}
	}, [progressBarOn])
	useEffect(() => {
		const reset = () => {
			if (lastTerminalTitleRef.current === undefined) return
			lastTerminalTitleRef.current = undefined
			try {
				stdout.write(RESET_TERMINAL_TITLE_SEQUENCE)
			} catch {
				// The terminal is already gone; there is no title to restore.
			}
		}
		process.once('exit', reset)
		return () => {
			process.removeListener('exit', reset)
			reset()
		}
	}, [stdout])

	/**
	 * `/rename` (and the older `/title` alias): edit or set the name this
	 * conversation appears under.
	 *
	 * A bare command opens a prefilled host prompt rather than printing usage or
	 * clearing. The result never goes through the model composer, queue, or prompt
	 * history; it is a session-store operation with the session id captured here.
	 */
	const doTitle = useCallback(
		async (title: string, clear: boolean) => {
			const scope = await materializeConversation()
			const sessions = sessionsRef.current
			if (!sessions || !scope) {
				pushMessage('system', 'Conversation history is unavailable in this folder.')
				return
			}
			try {
				if (!clear && title === '') {
					// No name given: the small model names the conversation from what was said so
					// far. With no small model, or nothing to name yet, the editor opens instead.
					const sideModel = idleStateRef.current.session?.sideModel
					if (sideModel) {
						pushMessage('system', 'Naming this conversation...')
						let generated: string | undefined
						try {
							generated = await generateTitle({
								sideModel,
								sessionId: scope.sessionId,
								turnId: generateTurnId(),
								message: ownWordsOfConversation(await loadConversation(sessions, scope.sessionId)),
								signal: AbortSignal.timeout(30_000),
							})
						} catch {
							// Any failure falls through to the editor below.
							generated = undefined
						}
						if (generated !== undefined) {
							await setTitle(sessions, scope.sessionId, generated)
							setConversationNames({ named: generated })
							pushMessage('system', `Named "${generated}".`)
							return
						}
						pushMessage('system', "Couldn't generate a name from this conversation yet.")
					}
					const current = await titleOf(sessions, scope.sessionId)
					textPromptTokenRef.current += 1
					setTextPrompt({
						token: textPromptTokenRef.current,
						kind: 'conversation-title',
						title: current === undefined ? 'Name conversation' : 'Rename conversation',
						placeholder: 'Type a name and press Enter',
						emptyNotice: 'A conversation name cannot be empty. Press Esc to cancel.',
						initialValue: current ?? '',
						sessionId: scope.sessionId,
					})
					return
				}
				await setTitle(sessions, scope.sessionId, clear ? '' : title)
				setConversationNames(clear || title.trim() === '' ? {} : { named: title.trim() })
				pushMessage(
					'system',
					clear
						? 'Name removed. /resume will list this conversation by its opening message again.'
						: `Named "${title}".`,
				)
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Could not save the name.'))
			}
		},
		[materializeConversation, pushMessage, setTextPrompt, pushSystem],
	)

	// --- the decision model: offered after a model pick, connected in a few fields ----------
	const decisionOptions = useCallback(
		() => ({
			...(decisionSetup?.home ? { home: decisionSetup.home } : {}),
			env: decisionSetup?.env ?? process.env,
		}),
		[decisionSetup],
	)
	const decisionClock = useCallback(() => {
		const now = decisionSetup?.now
		return now ? () => new Date(now()) : () => new Date()
	}, [decisionSetup])
	/** Remembers an answer in the record of the offer that started this flow. */
	const recordDecisionAnswer = useCallback(
		(answer: 'later' | 'never', endsFlow = true) => {
			answerDecisionFlow(
				decisionRecordRef,
				answer,
				{
					'computer-use': (value) =>
						recordComputerUseOffer(value, decisionOptions(), decisionClock()),
					pick: (value) => recordOffer(value, decisionOptions(), decisionClock()),
				},
				endsFlow,
			)
		},
		[decisionOptions, decisionClock],
	)
	const openDecisionPrompt = useCallback(
		(
			step: DecisionStep,
			draft: SetupDraft,
			hints?: { readonly deployments?: readonly string[] },
			notice?: string,
		) => {
			decisionDraftRef.current = draft
			const spec = decisionPrompt(step, hints)
			textPromptTokenRef.current += 1
			setChoicePicker(null)
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'decision-step',
				decisionStep: step,
				title: spec.title,
				placeholder: spec.placeholder,
				emptyNotice: spec.emptyNotice,
				initialValue: spec.initialValue,
				sessionId: scopeRef.current?.sessionId as SessionId,
				...(spec.mask ? { mask: true } : {}),
				...(spec.allowEmpty ? { allowEmpty: true } : {}),
			})
			if (notice) pushMessage('system', notice)
		},
		[pushMessage, setChoicePicker, setTextPrompt],
	)
	const openOpenRouterModelStep = useCallback(
		(draft: SetupDraft) => {
			const models = decisionModelsRef.current
			if (!models || models.length === 0) {
				openDecisionPrompt('openrouter-model', draft)
				return
			}
			decisionDraftRef.current = draft
			const { values, options, defaultIndex } = decisionModelOptions(models)
			setSelectedChoice(defaultIndex)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'model',
				title: 'Which OpenRouter decision model?',
				values,
				options,
			})
		},
		[openDecisionPrompt, setChoicePicker, setSelectedChoice],
	)
	const finishDecisionSetup = useCallback(
		async (draft: SetupDraft) => {
			// The flow ends here: a later answer is not this flow's.
			decisionRecordRef.current = 'pick'
			const opts = decisionOptions()
			const subscription = draft.kind === 'subscription'
			const deps: ConnectionTestDeps = {
				readStoredKey: (address) => readBoundDecisionKey(address, opts),
				...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				sessionId: () => decisionSessionId(),
				...decisionSetup?.test,
			}
			let saved: ReturnType<typeof saveConnection>
			let result: Awaited<ReturnType<typeof testDecisionConnection>>
			if (subscription) {
				// The person is told what leaves the machine before the first call, and the connection is
				// tested before anything is saved: a plan that does not answer is never written as connected.
				const connection = draftToConnection(draft)
				if (!connection) return
				if (decisionPrivacyGateRef.current.needed())
					pushMessage('system', decisionPrivacyNote(connection))
				pushMessage('system', 'Connecting your ChatGPT plan and testing it…')
				resetSharedSubscriptionRoutes()
				await warmDecisionConnection(connection, opts.env, deps)
				result = await testDecisionConnection(connection, opts.env, deps)
				if (appLifetime.signal.aborted) return
				if (!result.ok) {
					pushMessage(
						'system',
						`Not connected: ${result.reason}. Quick decisions stay with Namzu's own rules.`,
					)
					return
				}
				try {
					saved = saveConnection(draft, { ...opts, keepRoutes: true })
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not save the decision model.'))
					return
				}
			} else {
				try {
					saved = saveConnection(draft, opts)
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not save the decision model.'))
					return
				}
				pushMessage(
					'system',
					draft.kind === 'local'
						? 'Decision model saved. Loading it and testing the connection…'
						: 'Decision model saved. Testing the connection…',
				)
				result = await testDecisionConnection(saved.connection, opts.env, deps)
				if (appLifetime.signal.aborted) return
			}
			const block = connectionToBlock(saved.connection)
			if (!result.ok && result.unsupportedModel && draft.kind === 'openrouter') {
				// Say so and ask for another; never fall back to a different model quietly.
				pushMessage(
					'system',
					`${draft.model} does not work with Namzu's questions (${result.reason}). Pick another model.`,
				)
				openOpenRouterModelStep(draft)
				return
			}
			for (const line of connectedMessages({
				kind: draft.kind,
				connection: saved.connection,
				result,
				points: block.points,
			})) {
				pushMessage('system', line)
			}
			// The points start now; the decide tool joins the next conversation.
			decisionPointsRef.current = createDecisionPoints({
				model: maybeCreateDecisionModel(block, opts.env, deps),
				provider: block.provider,
				modes: block.points,
			})
			setConnectedDecision(block)
		},
		[
			decisionOptions,
			decisionSetup,
			decisionSessionId,
			pushMessage,
			pushSystem,
			appLifetime,
			openOpenRouterModelStep,
		],
	)
	const handleDecisionAdvance = useCallback(
		(next: DecisionAdvance) => {
			if (next.kind === 'ask') {
				openDecisionPrompt(next.step, next.draft)
			} else if (next.kind === 'retry') {
				openDecisionPrompt(next.step, next.draft, undefined, next.notice)
			} else if (next.kind === 'list-models') {
				decisionDraftRef.current = next.draft
				void fetchDecisionModels({
					...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				}).then((list) => {
					if (appLifetime.signal.aborted) return
					if (list.ok) {
						decisionModelsRef.current = list.models
						openOpenRouterModelStep(next.draft)
					} else {
						decisionModelsRef.current = null
						openDecisionPrompt(
							'openrouter-model',
							next.draft,
							undefined,
							'The decision model list could not be loaded. Type a model name.',
						)
					}
				})
			} else if (next.kind === 'list-deployments') {
				decisionDraftRef.current = null
				const { endpoint, key } = next.draft
				void listAzureDeployments(endpoint as string, key as string, {
					...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				}).then((names) => {
					if (appLifetime.signal.aborted) return
					if (names.length === 1) void finishDecisionSetup({ ...next.draft, deployment: names[0] })
					else openDecisionPrompt('azure-deployment', next.draft, { deployments: names })
				})
			} else {
				decisionDraftRef.current = null
				void finishDecisionSetup(next.draft)
			}
		},
		[appLifetime, decisionSetup, finishDecisionSetup, openDecisionPrompt, openOpenRouterModelStep],
	)
	decisionSubmitRef.current = (step, value) => {
		const draft: SetupDraft = decisionDraftRef.current ?? {
			kind: step.startsWith('http')
				? 'http'
				: step.startsWith('openrouter')
					? 'openrouter'
					: step.startsWith('openai')
						? 'openai'
						: 'azure',
		}
		handleDecisionAdvance(advanceDecisionFlow(draft, step, value))
	}
	const openApiKindPicker = useCallback(() => {
		setSelectedChoice(0)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'kind',
			title: 'What do you want to connect?',
			values: [...DECISION_KIND_VALUES],
			options: DECISION_KIND_OPTIONS,
		})
	}, [setChoicePicker, setSelectedChoice])
	const openWherePicker = useCallback(() => {
		decisionRecordRef.current = 'pick'
		setSelectedChoice(0)
		const choices = decisionWhereChoices(signedInDecisionSubscriptions(detectedRef.current))
		const why = noDecisionSubscriptionReason(detectedRef.current)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'where',
			title: why ? `${DECISION_WHERE_TITLE}\n${why}` : DECISION_WHERE_TITLE,
			values: [...choices.values],
			options: choices.options,
		})
	}, [setChoicePicker, setSelectedChoice])
	const openLocalList = useCallback(
		(choices: LocalChoices) => {
			decisionLocalRef.current = choices
			setSelectedChoice(choices.defaultIndex)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'local',
				title: DECISION_LOCAL_TITLE,
				notice: choices.notice,
				values: [...choices.values],
				options: choices.options,
			})
		},
		[setChoicePicker, setSelectedChoice],
	)
	const startLocalSetup = useCallback(async () => {
		pushMessage('system', 'Looking for a model server on this computer…')
		const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
		const servers = await discoverLocalServers(fetchImpl ? { fetch: fetchImpl } : {})
		const facts = await detectMachine({
			...(decisionSetup?.local?.run ? { run: decisionSetup.local.run } : {}),
			dataDir: machineDataDir(decisionOptions()),
			...decisionSetup?.local?.machine,
		})
		if (appLifetime.signal.aborted) return
		const choices = buildLocalChoices({ servers, machine: machineProfile(servers, facts) })
		pushMessage('system', `This computer: ${describeMachine(facts) || 'nothing could be read'}.`)
		pushMessage('system', choices.explain)
		openLocalList(choices)
	}, [appLifetime, decisionSetup, decisionOptions, openLocalList, pushMessage])
	const runLocalPull = useCallback(
		async (candidate: Extract<LocalCandidate, { kind: 'pull' }>) => {
			const report = createPullReporter(candidate.tag)
			pushMessage('system', `Asking Ollama to download ${candidate.tag}…`)
			const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
			const result = await pullOllamaModel(candidate.server.url, candidate.tag, {
				...(fetchImpl ? { fetch: fetchImpl } : {}),
				signal: appLifetime.signal,
				onProgress: (progress) => {
					const line = report(progress)
					if (line) pushMessage('system', line)
				},
			})
			if (appLifetime.signal.aborted) return
			if (!result.ok) {
				pushSystem('error', `The download failed: ${result.reason}. Nothing was saved.`)
				return
			}
			pushMessage('system', `${candidate.tag} is downloaded.`)
			void finishDecisionSetup({
				kind: 'local',
				url: candidate.server.url,
				model: candidate.tag,
			})
		},
		[appLifetime, decisionSetup, finishDecisionSetup, pushMessage, pushSystem],
	)
	/** What the engine says about this computer, in the shape a setup recipe reads. */
	const readSetupView = useCallback(async (): Promise<SetupReadView> => {
		const opts = decisionOptions()
		const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
		const servers = await discoverLocalServers(fetchImpl ? { fetch: fetchImpl } : {})
		const facts = await detectMachine({
			...(decisionSetup?.local?.run ? { run: decisionSetup.local.run } : {}),
			dataDir: machineDataDir(opts),
			...decisionSetup?.local?.machine,
		})
		return setupReadView(opts, localView(servers, facts))
	}, [decisionSetup, decisionOptions])
	/** One watch per window: the job's conversation, the model it waits for, and when it began. */
	const setupWatchRef = useRef<SetupWatch | null>(null)
	/** The finished watch whose model is waiting for the person's "Use it". */
	const setupFoundRef = useRef<SetupWatch | null>(null)
	const turnStateRef = useRef(state)
	turnStateRef.current = state
	/**
	 * "Set it up for me": a new conversation, titled, that is ask-first whatever the default is (and
	 * adds no allowlist rule), whose first message is the recipe's prepared text with this computer's
	 * facts. Namzu then watches the engine's own read, never the agent's reply, until the model shows
	 * up on a local server, connects it, tests it and says one line.
	 */
	const startSetupChat = useCallback(async () => {
		const opts = decisionOptions()
		const view = await readSetupView()
		if (appLifetime.signal.aborted) return
		const recipe = setupRecipeFor(view, { declined: declinedLocalModel(opts) })
		const start = recipe ? buildSetupStart(recipe, view, { env: opts.env }) : undefined
		if (!recipe || !start) {
			// Nothing to hand over (a server was found meanwhile): the usual check goes on.
			void startLocalSetup()
			return
		}
		const target = await openSetupConversation(start, {
			startFresh: () => startFreshConversation(true),
			aborted: () => appLifetime.signal.aborted,
			setMode: (mode) => commitPermissionMode(mode, false),
			sessionId: () => scopeRef.current?.sessionId,
			setTitle: async (id, title) => {
				const sessions = sessionsRef.current
				if (sessions) await setTitle(sessions, id, title)
			},
			say: (text) => pushMessage('system', text),
			queue: (text) => replaceQueued([{ kind: 'human', text }]),
		})
		setupWatchRef.current?.stop()
		const sessionId = target
		if (!sessionId) return
		const checkDeps = {
			read: readSetupView,
			connect: (url: string, model: string) => {
				saveConnection({ kind: 'local', url, model }, decisionOptions())
			},
			test: async () => {
				const saved = readConnection(decisionOptions())
				if (!saved) return { ok: false, uncalibrated: false, text: 'Not connected.' }
				const loaded = await warmDecisionConnection(saved, opts.env, decisionSetup?.test)
				if (!loaded)
					return {
						ok: false,
						uncalibrated: false,
						text: 'Not connected: the model did not load. Check that its server is running.',
					}
				const result = await testDecisionConnection(saved, opts.env, decisionSetup?.test)
				return {
					ok: result.ok,
					uncalibrated: result.ok && result.uncalibrated === true,
					text: result.ok ? `Connected · ${result.ms} ms` : `Not connected: ${result.reason}`,
				}
			},
		}
		const watch = watchSetup({
			recipe,
			modelId: start.model.id,
			check: checkDeps,
			sessionId,
			currentSessionId: () => scopeRef.current?.sessionId,
			idle: () => turnStateRef.current === 'idle',
			now: decisionSetup?.now ?? Date.now,
			say: (text) => pushMessage('system', text),
			onFound: (text) => {
				// The person connected something else meanwhile: nothing is replaced without a yes.
				setupFoundRef.current = watch
				pushMessage('system', text)
				setSelectedChoice(0)
				setChoicePicker({
					kind: 'decision-setup',
					step: 'use-found',
					title: text,
					values: ['yes', 'no'],
					options: [
						{ label: 'Use it', description: 'Connect it as the decision model, then test it.' },
						{ label: 'Not now', description: 'Keep what is connected.' },
					],
				})
			},
			onEnd: () => {
				if (setupWatchRef.current === watch) setupWatchRef.current = null
			},
			signal: appLifetime.signal,
		})
		setupWatchRef.current = watch
	}, [
		appLifetime,
		decisionSetup,
		decisionOptions,
		readSetupView,
		startFreshConversation,
		commitPermissionMode,
		replaceQueued,
		pushMessage,
		startLocalSetup,
		setChoicePicker,
		setSelectedChoice,
	])
	decisionChooseRef.current = (value, step) => {
		if (step === 'use-found') {
			const found = setupFoundRef.current
			setupFoundRef.current = null
			if (value === 'yes') void found?.useFound()
			return
		}
		if (step === 'cu-offer') {
			const offered = decisionOfferRouteRef.current
			decisionOfferRouteRef.current = null
			if (value === 'yes' && offered) {
				decisionRecordRef.current = 'pick'
				// Said yes on the line just shown: this attempt does not repeat it.
				decisionPrivacyGateRef.current.said()
				void finishDecisionSetup({ kind: 'subscription', route: offered })
				return
			}
			if (value === 'computer') {
				decisionRecordRef.current = 'computer-use'
				void startLocalSetup()
				return
			}
			if (value === 'setup') {
				// Said yes to the job, so it is not asked again at once; a connected model ends the offer for
				// good. "Don't ask again" is never written from here.
				decisionRecordRef.current = 'computer-use'
				try {
					recordDecisionAnswer('later')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
				void startSetupChat()
				return
			}
			if (value === 'yes') {
				decisionRecordRef.current = 'computer-use'
				void startLocalSetup()
				return
			}
			try {
				recordDecisionAnswer(value === 'never' ? 'never' : 'later')
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
			}
			return
		}
		if (step === 'offer') {
			decisionRecordRef.current = 'pick'
			const offered = decisionOfferRouteRef.current
			decisionOfferRouteRef.current = null
			if (value === 'yes' && offered) {
				decisionPrivacyGateRef.current.said()
				void finishDecisionSetup({ kind: 'subscription', route: offered })
				return
			}
			if (value === 'computer') {
				void startLocalSetup()
				return
			}
			if (value === 'yes') {
				openWherePicker()
				return
			}
			try {
				recordOffer(value === 'never' ? 'never' : 'later', decisionOptions(), decisionClock())
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
			}
			return
		}
		if (step === 'where') {
			const route = subscriptionFromValue(value)
			if (route) void finishDecisionSetup({ kind: 'subscription', route })
			else if (value === 'api') openApiKindPicker()
			else if (value === 'computer') void startLocalSetup()
			else {
				try {
					recordDecisionAnswer('never')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
				pushMessage('system', DECISION_OFF_NOTICE)
			}
			return
		}
		if (step === 'local') {
			const candidate = decisionLocalRef.current?.candidates[Number(value)]
			if (!candidate) return
			if (candidate.kind === 'use') {
				void finishDecisionSetup({
					kind: 'local',
					url: candidate.server.url,
					model: candidate.model,
				})
			} else if (candidate.kind === 'pull') {
				decisionPullRef.current = candidate
				const ask = pullConfirm(candidate)
				setSelectedChoice(0)
				setChoicePicker({
					kind: 'decision-setup',
					step: 'pull',
					title: ask.title,
					notice: ask.notice,
					values: [...DECISION_PULL_VALUES],
					options: ask.options,
				})
			} else if (candidate.kind === 'command') {
				decisionRecordRef.current = 'pick'
				pushMessage('system', commandNotice(candidate))
			} else if (candidate.kind === 'api') {
				openApiKindPicker()
			} else {
				try {
					recordDecisionAnswer('later')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
			}
			return
		}
		if (step === 'pull') {
			const candidate = decisionPullRef.current
			decisionPullRef.current = null
			if (value === 'yes' && candidate) void runLocalPull(candidate)
			else if (decisionLocalRef.current) openLocalList(decisionLocalRef.current)
			return
		}
		if (step === 'model') {
			const draft = decisionDraftRef.current
			decisionDraftRef.current = null
			if (draft && isValidDecisionModelId(value))
				void finishDecisionSetup({ ...draft, model: value })
			return
		}
		if (value === 'openai') {
			const opts = decisionOptions()
			const found = findOpenAiKey(opts.env, opts.home)
			if (found) pushMessage('system', keyReuseNotice(found))
			handleDecisionAdvance(startKeyedService(found))
			return
		}
		if (value === 'openrouter') {
			const opts = decisionOptions()
			const found = findOpenRouterKey(opts.env, opts.home)
			if (found) pushMessage('system', openRouterKeyNotice(found))
			handleDecisionAdvance(startOpenRouter(found))
			return
		}
		openDecisionPrompt(value === 'http' ? 'http-url' : 'azure-paste', {
			kind: value === 'http' ? 'http' : 'azure',
		})
	}
	// After a model pick has settled (the effort menu closed, the session ready), offer once.
	// `decision: true` with nothing connected opens the connect flow once at start instead.
	useEffect(() => {
		if (!decisionSetup) return
		if (phase !== 'ready' || choicePicker !== null || textPrompt !== null || permission !== null)
			return
		const opts = decisionOptions()
		const offerPick = decisionOfferPendingRef.current
		const atStart = !decisionStartCheckedRef.current
		if (!offerPick && !atStart) return
		decisionOfferPendingRef.current = false
		decisionStartCheckedRef.current = true
		if (opts.env.NAMZU_NO_DECISION === '1') return
		const setting = readUserDecisionSetting(opts)
		if (setting === 'shorthand' && ctx.decision === undefined && atStart) {
			// The same answers as the offer after a pick: "never" and a "not now" of the last day hold.
			const now = decisionSetup.now ?? Date.now
			if (
				!shouldOfferDecisionSetup({
					record: readOffer(opts),
					setting: 'absent',
					env: opts.env,
					now: now(),
				})
			)
				return
			openWherePicker()
			return
		}
		if (!offerPick) return
		const now = decisionSetup.now ?? Date.now
		if (
			!shouldOfferDecisionSetup({
				record: readOffer(opts),
				setting,
				env: opts.env,
				now: now(),
			})
		)
			return
		decisionRecordRef.current = 'pick'
		const plan = planDecisionRoute({
			saved: false,
			signedIn: signedInDecisionSubscriptions(detectedRef.current),
			activeProviderId: session?.providerId,
			hasOpenRouterKey: false,
			localServerFound: false,
		})
		if (plan.kind === 'subscription') {
			// The plan the chat already runs on sees the text anyway: connect it, memory only recording.
			if (connectsWithoutAsking(plan)) {
				void finishDecisionSetup({ kind: 'subscription', route: plan.route })
				return
			}
			decisionOfferRouteRef.current = plan.route
			const wording = subscriptionOfferWording(plan.route)
			pushMessage('system', wording.privacy)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'offer',
				title: wording.title,
				notice: wording.notice,
				values: [...SUBSCRIPTION_OFFER_VALUES],
				options: SUBSCRIPTION_OFFER_OPTIONS,
			})
			return
		}
		setSelectedChoice(0)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'offer',
			title: DECISION_OFFER_TITLE,
			values: [...DECISION_OFFER_VALUES],
			options: DECISION_OFFER_OPTIONS,
		})
	}, [
		decisionSetup,
		decisionOptions,
		phase,
		choicePicker,
		textPrompt,
		permission,
		ctx.decision,
		session,
		finishDecisionSetup,
		pushMessage,
		openWherePicker,
		setChoicePicker,
		setSelectedChoice,
	])

	// The first computer-use step of a session with no decision model connected: offer, once, to check
	// this computer and set up a small helper model. It waits for the turn to end, so computer use
	// itself is never held up, and has its own record (see `shouldOfferComputerUseDecision`).
	useEffect(() => {
		if (!decisionSetup || !cuOfferPendingRef.current) return
		// After the turn: the offer never lands in the middle of a reply.
		if (state !== 'idle') return
		if (phase !== 'ready' || choicePicker !== null || textPrompt !== null || permission !== null)
			return
		cuOfferPendingRef.current = false
		cuOfferMadeRef.current = true
		const opts = decisionOptions()
		if (ctx.decision !== undefined || connectedDecision !== null) return
		const setting = readUserDecisionSetting(opts)
		const now = decisionSetup.now ?? Date.now
		if (
			!shouldOfferComputerUseDecision({
				record: readComputerUseOffer(opts),
				// `decision: true` with nothing connected counts as not connected.
				setting: setting === 'shorthand' ? 'absent' : setting,
				env: opts.env,
				now: now(),
				enabled: ctx.readComputerUseOfferLocalDecision?.() !== false,
			})
		)
			return
		// One setup prompt per session: the fast-model suggestion, if shown, took it.
		if (!claimSetupPrompt(scopeRef.current?.sessionId, 'decision-offer')) return
		const plan = planDecisionRoute({
			saved: false,
			signedIn: signedInDecisionSubscriptions(detectedRef.current),
			activeProviderId: session?.providerId,
			hasOpenRouterKey: false,
			localServerFound: false,
		})
		if (plan.kind === 'subscription') {
			// A subscription that works needs no machine check and no download.
			if (connectsWithoutAsking(plan)) {
				void finishDecisionSetup({ kind: 'subscription', route: plan.route })
				return
			}
			decisionOfferRouteRef.current = plan.route
			decisionRecordRef.current = 'computer-use'
			const wording = subscriptionOfferWording(plan.route)
			pushMessage('system', wording.privacy)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'cu-offer',
				title: wording.title,
				notice: wording.notice,
				values: [...SUBSCRIPTION_OFFER_VALUES],
				options: SUBSCRIPTION_OFFER_OPTIONS,
			})
			return
		}
		pushMessage('system', COMPUTER_USE_OFFER_NOTICE)
		decisionRecordRef.current = 'computer-use'
		// "Set it up for me" is one of the choices only when the recipe offers it for this computer.
		void (async () => {
			let setup = false
			try {
				const view = await readSetupView()
				setup = setupRecipeFor(view, { declined: declinedLocalModel(opts) }) !== undefined
			} catch {
				// Without the read the offer is made with its usual choices.
			}
			if (appLifetime.signal.aborted) return
			const choices = computerUseOfferChoices(setup)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'cu-offer',
				title: COMPUTER_USE_OFFER_TITLE,
				values: choices.values,
				options: choices.options,
			})
		})()
	}, [
		appLifetime,
		readSetupView,
		decisionSetup,
		decisionOptions,
		phase,
		choicePicker,
		textPrompt,
		permission,
		ctx.decision,
		ctx.readComputerUseOfferLocalDecision,
		connectedDecision,
		session,
		finishDecisionSetup,
		state,
		pushMessage,
		setChoicePicker,
		setSelectedChoice,
	])

	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const submitTextPrompt = useCallback(
		(value: string) => {
			const prompt = textPromptRef.current
			if (!prompt) return
			const scheduleEdit = prompt.kind === 'schedule-edit' ? prompt.scheduleEdit : undefined
			if (scheduleEdit) {
				// The screen underneath must not read this Enter too: the prompt keeps the keys
				// until every listener has seen it.
				queueMicrotask(() => {
					if (textPromptRef.current !== prompt) return
					setTextPrompt(null)
					scheduleValueRef.current(scheduleEdit, value)
				})
				return
			}
			setTextPrompt(null)

			if (prompt.kind === 'account-step') {
				accountActionsRef.current?.submitStep(value)
				return
			}
			if (prompt.kind === 'decision-step' && prompt.decisionStep) {
				decisionSubmitRef.current?.(prompt.decisionStep, value)
				return
			}

			const scope = scopeRef.current
			if (!scope || scope.sessionId !== prompt.sessionId) {
				pushMessage(
					'system',
					'The conversation changed while this editor was open. Reopen the command in the current conversation.',
				)
				return
			}
			if (prompt.kind === 'turn-limit') {
				const field = TURN_LIMIT_FIELDS.find((field) => field.key === prompt.limitKey)
				if (field) commandPickerSubmitRef.current(`/config limits ${field.name} ${value.trim()}`)
				return
			}
			if (prompt.kind === 'goal-create' || prompt.kind === 'goal-edit') {
				if (value.trim())
					commandPickerSubmitRef.current(
						`/goal ${prompt.kind === 'goal-create' ? 'set' : 'edit'} ${value.trim()}`,
					)
				return
			}
			if (prompt.kind === 'export-file') {
				runConversationExport({ kind: 'file', path: value })
				return
			}

			const sessions = sessionsRef.current
			if (!sessions) {
				pushMessage('system', 'Conversation history is unavailable in this folder.')
				return
			}
			void setTitle(sessions, prompt.sessionId, value).then(
				() => {
					if (scopeRef.current?.sessionId === prompt.sessionId) {
						setConversationNames(value.trim() === '' ? {} : { named: value.trim() })
					}
					pushMessage('system', `Named "${value.trim()}".`)
				},
				(error: unknown) => pushSystem('error', explainFailure(error, 'Could not save the name.')),
			)
		},
		[pushMessage, runConversationExport, setTextPrompt],
	)
	const cancelTextPrompt = useCallback(() => {
		const prompt = textPromptRef.current
		// TextPrompt and App both receive the same Ink input event. Keep the
		// synchronous owner until every listener has seen this Esc/Ctrl+C, or App
		// can read the same key as an interrupt/exit after the child clears the ref.
		queueMicrotask(() => {
			if (textPromptRef.current === prompt) setTextPrompt(null)
			if (prompt?.kind === 'account-step') accountWizardRef.current = null
			if (prompt?.kind === 'decision-step') decisionDraftRef.current = null
		})
	}, [setTextPrompt])

	/**
	 * `/fork`: continue in a copy, leaving this conversation where it is.
	 *
	 * Refused while a turn is running or still unwinding, rather than interrupted
	 * like `/resume` does. The two look similar and are not: `/resume` LEAVES a
	 * conversation, so an interrupted reply landing in the one being left is
	 * where it belongs. A fork stays here — the reply would land in the original,
	 * the screen would go on showing it, and the copy would be missing the last
	 * thing the operator watched arrive.
	 */
	const doFork = useCallback(
		async (title?: string) => {
			if (palDefinitionRef.current) {
				pushMessage(
					'system',
					'Forking Pal conversations is not available yet. Use /new for a separately claimed conversation.',
				)
				return
			}
			if (conversationMutationRef.current) return
			if (abortRef.current) {
				pushMessage(
					'system',
					'A reply is still running. Forking now would copy a conversation whose last reply is not in it yet — press esc to stop it, then fork.',
				)
				return
			}
			if (hasUnsettledTurn()) {
				pushMessage(
					'system',
					'A reply was stopped and is still being saved. Wait for it to finish before forking.',
				)
				return
			}
			if (roundQueueRef.current.items().length > 0) {
				pushMessage(
					'system',
					'Queued prompts have not run yet. Wait for them to finish before forking.',
				)
				return
			}

			conversationMutationRef.current = 'fork'
			setConversationMutation('fork')
			try {
				const scope = await materializeConversation()
				const sessions = sessionsRef.current
				if (!sessions || !scope) {
					pushMessage('system', 'Conversation history is unavailable in this folder.')
					return
				}
				// The settlement guard above establishes that no current-generation
				// turn can attach another write after this read. The remaining tail may
				// still be writing, so the fork waits for that exact durable snapshot.
				await persistenceTailRef.current
				const original = scope.sessionId
				const forked = await forkConversation(sessions, original)
				if (title) {
					await setTitle(sessions, forked.id, title)
					forked.title = title
				}
				// The fork owns the displayed history, except for host-only results
				// delivered to the original conversation's sidecar inbox.
				// What began in the original stays its own: a finished `!` command waiting for a
				// message, and one still running.
				conversationGenRef.current += 1
				scope.sessionId = forked.id
				void session?.changeConversation?.({
					from: original as SessionId,
					reason: 'replaced',
					starting: 'fork',
				})
				// The copy's own history: the original's messages name ids the copy's
				// log never gave out, and the next send would be refused.
				modelHistoryRef.current = forked.messages
				resetTranscript()
				setMessages((previous) => previous.filter((message) => !message.sourceDelivery))
				sourceDeliveryPollRef.current()
				resetConversationActivity()
				void hydrateSavedChildren()
				session?.resetTaskStore?.()
				goalActivation.clear()
				wakeGoalDriver()
				pushMessage(
					'system',
					`Forked into "${displayConversationTitle(forked.title)}" — ${plural(forked.copied, 'message')} copied. This screen continues in the copy; ${original} is unchanged and still in /resume.`,
				)
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Could not fork.'))
			} finally {
				conversationMutationRef.current = null
				setConversationMutation(null)
			}
		},
		[
			goalActivation,
			hasUnsettledTurn,
			materializeConversation,
			pushMessage,
			hydrateSavedChildren,
			resetTranscript,
			resetConversationActivity,
			session,
			wakeGoalDriver,
			pushSystem,
		],
	)

	/** Open the rewind picker after the composer's second empty Esc, or `/rewind`. */
	const openPromptEditor = useCallback(() => {
		if (palDefinitionRef.current) {
			pushMessage('system', 'Rewinding is not available in a Pal conversation yet.')
			return
		}
		if (conversationMutationRef.current || compactingRef.current) return
		if (abortRef.current || state !== 'idle' || hasUnsettledTurn()) {
			pushMessage(
				'system',
				'A reply is still running or being saved. Wait for it to finish before rewinding.',
			)
			return
		}
		if (roundQueueRef.current.items().length > 0) {
			pushMessage('system', 'Queued prompts must finish before the conversation can be rewound.')
			return
		}
		const history = modelHistoryRef.current
		if (history.length === 0 && messages.length === 0) return
		const candidates = editablePrompts(history, messages)
		const store = session?.checkpoints
		void (async () => {
			if (store) await store.open().catch(() => undefined)
			// Turns whose message was edited since are placed by the log; a log that cannot be read
			// leaves them unplaced, and their files are then not offered.
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			const records =
				sessions && scope
					? (await readConversationRecords(sessions, scope.sessionId, 'tolerant').catch(() => null))
							?.records
					: undefined
			const rows = buildRewindRows(
				candidates,
				store?.list({ includeSkipped: true }),
				history,
				turnsReplacedByEdits(records ?? []),
			)
			const generation = rewindGenRef.current + 1
			rewindGenRef.current = generation
			setEditList(candidates)
			editCommittedRef.current = false
			setRewindView({
				rows,
				state: openRewind(rows.length),
				openedAt: Date.now(),
			})
			setPhase('edit')
			if (!store) return
			// Newest first and under one budget; the dialog is usable meanwhile.
			void countRewindRows(rows, (from, expired) => store.rewindSummary(from, expired), {
				now: Date.now,
				budgetMs: REWIND_COUNT_BUDGET_MS,
				onRow: (index, summary) => {
					const current = rewindRef.current
					if (!current || rewindGenRef.current !== generation) return
					setRewindView({
						...current,
						rows: current.rows.map((row, at) =>
							at === index && row.files.kind === 'changes'
								? { ...row, files: { ...row.files, summary } }
								: row,
						),
					})
				},
			})
		})()
	}, [hasUnsettledTurn, messages, pushMessage, session, setRewindView, state])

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
			} catch (err) {
				pushSystem('error', explainFailure(err, 'Could not restore the files.'))
			}
		},
		[hasUnsettledTurn, pushMessage, session, state, pushSystem],
	)

	/**
	 * Continue the conversation from before the selected prompt: write a fork
	 * holding everything ahead of it, switch to it, and put the prompt back in
	 * the composer. The original stays unchanged and in /resume. Throws a plain
	 * sentence when it cannot.
	 */
	const forkBeforePrompt = useCallback(
		async (target: EditablePrompt) => {
			if (editCommittedRef.current || conversationMutationRef.current) return
			if (hasUnsettledTurn() || roundQueueRef.current.items().length > 0) {
				throw new Error(
					'The conversation changed while the rewind dialog was open. Nothing was changed; open it again.',
				)
			}

			editCommittedRef.current = true
			conversationMutationRef.current = 'edit'
			setConversationMutation('edit')
			const generation = conversationGenRef.current
			try {
				const sessions =
					sessionsRef.current ?? (await ensureSessions().then(() => sessionsRef.current))
				const scope = scopeRef.current
				if (!sessions || !scope) {
					throw new Error('Conversation history is unavailable in this folder.')
				}
				const source = scope.sessionId
				await persistenceTailRef.current
				if (
					conversationGenRef.current !== generation ||
					scope.sessionId !== source ||
					hasUnsettledTurn(generation)
				) {
					throw new Error('the active conversation changed before the branch could be created')
				}

				const forked = await forkConversationBeforeUser(
					sessions,
					source,
					target.userOrdinal,
					target.message,
				)
				const readablePrefix = editList
					.slice(0, target.userOrdinal)
					.map((prompt) => prompt.displayText)

				cancelPendingModelSwitch()
				conversationGenRef.current += 1
				setUsage(null)
				// A pause belongs to the conversation it paused; another one does not inherit it.
				setHandoffPark(null)
				autoResumeAttemptRef.current = 0
				selfMendingPauseRowRef.current.forget()
				resetConversationActivity()
				session?.resetTaskStore?.()
				activeTurnTokenRef.current = null
				goalActivation.clear()
				wakeGoalDriver()
				scope.sessionId = forked.id
				void session?.changeConversation?.({ from: source as SessionId, reason: 'replaced' })
				conversationMaterializedRef.current = true
				sourceDeliveryPollRef.current()
				void hydrateSavedChildren()
				modelHistoryRef.current = forked.messages
				lastAssistantMessage.current = null
				const persistedOutput = latestAssistantOutput(forked.messages)
				lastCompletedOutputRef.current = persistedOutput
					? { text: persistedOutput, provenance: 'persisted' }
					: null

				await printLiveRowsBeforeClear()
				settleAllRef.current = false
				resetTranscript()
				setMessages(
					projectConversation(forked.messages, nextId, readablePrefix, {
						cwd: ctxRef.current.cwd,
						showTurnDuration: showTurnDurationRef.current,
						attachmentDir: attachmentDirOf(sessions, forked.id),
					}),
				)
				composerDraftTokenRef.current += 1
				setComposerDraft({
					token: composerDraftTokenRef.current,
					text: target.draftText ?? target.displayText,
					...(forked.selected.attachments && forked.selected.attachments.length > 0
						? { attachments: [...forked.selected.attachments] }
						: {}),
				})
				setEditList([])
				setRewindView(null)
				setPhase('ready')
				pushMessage(
					'system',
					`Forked into "${displayConversationTitle(forked.title)}" before the selected prompt. Edit it below; the original is unchanged and remains in /resume.`,
				)
			} finally {
				editCommittedRef.current = false
				conversationMutationRef.current = null
				setConversationMutation(null)
			}
		},
		[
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

	/** Summarise the conversation before or from the chosen prompt, in place. */
	const rewindSummarize = useCallback(
		async (target: EditablePrompt, option: 'summarize' | 'summarize_up_to', context?: string) => {
			const compactRange = session?.compactRange
			if (!compactRange) throw new Error('This conversation cannot be summarized.')
			const history = modelHistoryRef.current
			if (!history.includes(target.message)) {
				throw new Error(
					'That message is no longer in the active context. Choose a more recent message.',
				)
			}
			if (compactingRef.current) return
			compactingRef.current = true
			try {
				const result = await compactRange({
					messages: history,
					...(option === 'summarize' ? { from: target.message } : { until: target.message }),
					...(context ? { instructions: context } : {}),
				})
				if (!result)
					throw new Error('There is nothing to summarize in that part of the conversation.')
				modelHistoryRef.current = [...result.messages]
				// The history is shorter: the meter and the idle compactor wait for the next reply's size.
				setContextHidden(true)
				if (idleCompactionRef.current) {
					idleCompactionRef.current.contextTokens.current = undefined
					idleCompactionRef.current.compactor.contextChanged()
				}
				const at = editList.indexOf(target)
				const readable =
					option === 'summarize'
						? editList.slice(0, Math.max(0, at)).map((prompt) => prompt.displayText)
						: editList.slice(Math.max(0, at)).map((prompt) => prompt.displayText)
				await printLiveRowsBeforeClear()
				settleAllRef.current = false
				resetTranscript()
				setMessages(
					projectConversation(result.messages, nextId, readable, {
						cwd: ctxRef.current.cwd,
						showTurnDuration: showTurnDurationRef.current,
						...(sessionsRef.current && scopeRef.current
							? { attachmentDir: attachmentDirOf(sessionsRef.current, scopeRef.current.sessionId) }
							: {}),
					}),
				)
				if (option === 'summarize') {
					composerDraftTokenRef.current += 1
					setComposerDraft({
						token: composerDraftTokenRef.current,
						text: target.draftText ?? target.displayText,
						...(target.message.attachments && target.message.attachments.length > 0
							? { attachments: [...target.message.attachments] }
							: {}),
					})
				}
				setCompactionTally((tally) => ({
					...tally,
					passes: tally.passes + 1,
					summaries: tally.summaries + 1,
				}))
				setEditList([])
				setRewindView(null)
				setPhase('ready')
				pushMessage('system', 'Conversation summarized.')
			} finally {
				compactingRef.current = false
			}
		},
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

	/** Carry out a choice made in the rewind dialog. Errors stay inside the dialog. */
	const runRewindChoice = useCallback(
		async (
			rowIndex: number,
			option: Exclude<RewindOption, 'nevermind'>,
			context: string | undefined,
		) => {
			const view = rewindRef.current
			const row = view?.rows[rowIndex]
			const prompt = row?.prompt
			if (!view || !row || !prompt) return
			if (editCommittedRef.current || conversationMutationRef.current) return
			const settle = (error?: string) => {
				const latest = rewindRef.current ?? view
				setRewindView({
					...latest,
					state: {
						...latest.state,
						busy: undefined,
						...(error ? { error } : {}),
					},
				})
			}
			if (hasUnsettledTurn() || roundQueueRef.current.items().length > 0) {
				settle('The conversation changed while this dialog was open. Nothing was changed.')
				return
			}
			setRewindView({
				...view,
				state: { ...view.state, busy: option, error: undefined },
			})
			const plain = (err: unknown) => explainFailure(err, 'Something went wrong.')
			try {
				if (option === 'summarize' || option === 'summarize_up_to') {
					try {
						await rewindSummarize(prompt, option, context)
					} catch (err) {
						settle(`Failed to summarize:\n${plain(err)}`)
					}
					return
				}
				let report: Awaited<ReturnType<typeof rewindCode>> | undefined
				if (option === 'code' || option === 'both') {
					try {
						report = await rewindCode(row)
					} catch (err) {
						settle(`Failed to restore the code:\n${plain(err)}`)
						return
					}
				}
				const announce = () => {
					if (!report) return
					pushMessage('system', renderRestore(report, ctxRef.current.cwd, { before: 'prompt' }))
					// The model's picture of those files is now wrong; it reads
					// this before its next turn.
					operatorShellRef.current.push(renderRestoreNote(report, ctxRef.current.cwd))
				}
				if (option === 'conversation' || option === 'both') {
					try {
						await forkBeforePrompt(prompt)
					} catch (err) {
						announce()
						settle(
							`Failed to restore the ${option === 'both' ? 'conversation and code' : 'conversation'}:\n${plain(err)}`,
						)
						return
					}
					announce()
					return
				}
				setEditList([])
				setRewindView(null)
				setPhase('ready')
				announce()
			} catch (err) {
				settle(plain(err))
			}
		},
		[forkBeforePrompt, hasUnsettledTurn, pushMessage, rewindCode, rewindSummarize, setRewindView],
	)

	// Bridge passed into session.send(): the agent calls this before a
	// non-read-only tool batch (or, asking one call at a time, before each
	// call); it parks until the person answers.
	const onPermission = useCallback(
		(req: ScreenPermissionRequest) => {
			const unasked = unaskedUnderFullAccess(permissionModeRef.current, req.toolCalls)
			if (unasked) return Promise.resolve<PermissionDecision>(unasked)
			const review = buildPermissionReview(req.toolCalls)
			if (!review.ok) {
				return Promise.resolve<PermissionDecision>({
					kind: 'reject',
					feedback: permissionReviewRefusal(review.reason),
				})
			}
			const summary = buildPermissionSummary(review.text, {
				cwd: ctxRef.current.cwd,
				describeUiRef: (ref) => reviewSessionRef.current?.describeComputerUseRef?.(ref),
				fileExists: (path) => existsSync(resolve(ctxRef.current.cwd, path)),
				readText: (path) => readReviewedFile(resolve(ctxRef.current.cwd, path)),
				workflowLimits: resolveWorkflowLimits(ctxRef.current.workflow),
				readWorkflowScript: (path) => reviewSessionRef.current?.workflows?.readScript(path),
				describeWorkflowResume: (runId, script) =>
					reviewSessionRef.current?.workflows?.describeResume(runId, script),
				withheld: review.withheld,
			})
			const siteNotes = browserSiteNotes(req.toolCalls, browserControlRef.current?.status())
			const pending: PendingPermission = {
				...req,
				review: review.text,
				summary,
				siteNotes,
				withheld: review.withheld,
				source: req,
				envelopeHash: review.envelopeHash,
			}
			const asks = permissionAsksRef.current
			const perCallReview = perCallReviewRef.current
			if (!asks || !perCallReview) {
				return Promise.resolve<PermissionDecision>({
					kind: 'reject',
					feedback: 'The approval screen closed.',
				})
			}
			if (req.perCall) {
				// A call is shown as waiting from the moment it is asked about, and a
				// re-check never lets through a call whose input was not shown in full.
				const presenter = reviewSessionRef.current?.presenter
				for (const [index, call] of req.toolCalls.entries()) {
					perCallReview.hold(
						call.id,
						review.withheld.some((held) => held.index === index),
					)
					const row = presenter
						? queuedToolRow(call, req.turnId, presenter, ctxRef.current.cwd, Date.now())
						: undefined
					if (row) {
						activeToolsRef.current = withQueuedRow(activeToolsRef.current, row as RunningTool)
						setActiveTools(activeToolsRef.current)
					}
				}
			}
			// Another agent's request waits behind every question of the person's
			// own conversation; it never takes the screen from the one already up.
			const background = reviewSource(req, scopeRef.current?.sessionId) !== undefined
			// Only a teammate's question outlives the lead's turn; a sub-agent's is taken back with it.
			const outlivesTurn =
				background && reviewSessionRef.current?.teammateAsking?.(req) !== undefined
			const answered = asks.enqueue(pending, {
				background,
				...(outlivesTurn ? { outlivesTurn } : {}),
				...(req.signal ? { signal: req.signal } : {}),
			})
			if (asks.shown === pending) announceApproval()
			return answered.then((decision) => {
				if (req.perCall) {
					for (const call of req.toolCalls) {
						perCallReview.release(call.id)
						// A question closed from outside (a rule now covers it, the turn
						// stopped) leaves the row as it is: the kernel's start event takes
						// it over, and the turn's end clears what never started.
						if (decision === CLOSED_QUESTION) continue
						activeToolsRef.current =
							decision.kind === 'approve'
								? (withStartedRow(
										activeToolsRef.current,
										call.id,
										Date.now(),
									) as readonly RunningTool[])
								: (withoutQueuedRow(activeToolsRef.current, call.id) as readonly RunningTool[])
					}
					setActiveTools(activeToolsRef.current)
				}
				return decision
			})
		},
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

	/**
	 * `ask_user_question`, on screen, as the question card: the model's options,
	 * then "Other" when it allowed free text, and "Chat about this" for a single
	 * choice. The tool's promise waits on the card's answer. One question
	 * at a time: the tool is not concurrency-safe, so a second cannot arrive
	 * while the first is up.
	 *
	 * `signal`, when the caller has one (the `schedule` tool's confirmation,
	 * which waits on a person and so is given the tool's own abort signal),
	 * is honoured the way `save_skill`'s screen honours the same signal: an
	 * abort — the tool's own deadline elapsing, or the turn stopping —
	 * answers as `abort` and takes the picker off screen, rather than
	 * leaving it live after the tool has already given up on the answer.
	 */
	const askQuestion = useCallback<QuestionFn>(
		(question, signal) =>
			new Promise<QuestionAnswer>((resolve) => {
				if (signal?.aborted) {
					resolve({ kind: 'abort' })
					return
				}
				// Full access never asks: what a computer question would ask is answered yes, for
				// this once, so nothing of it stays after the mode is left.
				if (permissionModeRef.current === 'bypass') {
					const browser = browserWindowQuestionApp(question) !== undefined
					if (browser || screenQuestionApp(question) !== undefined) {
						resolve({ kind: 'answer', selectedOptionIds: [browser ? 'allow-once' : 'allow'] })
						return
					}
				}
				closeLiveReply()
				const pending: NonNullable<typeof questionRef.current> = { question, resolve }
				questionRef.current = pending
				questionDialogTokenRef.current += 1
				const entry = { token: questionDialogTokenRef.current, question }
				// Whatever way this question ends, its abort listener goes with it, so a
				// signal that fires later cannot reach the next question.
				const settled = (answer: QuestionAnswer): void => {
					signal?.removeEventListener('abort', onAbort)
					resolve(answer)
				}
				pending.resolve = settled
				// The abort is for THIS question only: once it has been answered or
				// skipped the ref holds another one (or none), which an old signal must
				// not close.
				const onAbort = (): void => {
					if (questionRef.current !== pending) return
					if (questionDialogRef.current === entry) setQuestionDialog(null)
					resolveQuestion({ kind: 'abort' })
				}
				signal?.addEventListener('abort', onAbort, { once: true })
				setJobSurface(null)
				setQuestionDialog(entry)
				announceApproval()
			}),
		[closeLiveReply, announceApproval, setQuestionDialog, setJobSurface, resolveQuestion],
	)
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
				!permissionResolveRef.current,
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
	])

	/**
	 * `exit_plan_mode`, on screen. The box shows the plan from the file; the
	 * answer is applied here, before the tool's promise resolves, so the next
	 * decision of the turn is made under the mode the person picked — through
	 * the same `applyPermissionMode` Shift+Tab uses. Approving also writes the
	 * plan into the transcript; "keep planning" with words leaves those words.
	 *
	 * The person may edit the plan file first. What is approved is always the
	 * text on screen, and only while the file still holds it: the answer, the
	 * row here, the model's result and the file then say the same thing.
	 */
	const askPlanApproval = useCallback(
		(turnId: TurnId, request: PlanApprovalRequest, signal?: AbortSignal) =>
			new Promise<PlanApprovalAnswer>((resolve) => {
				if (signal?.aborted) {
					resolve({ kind: 'keep-planning', undecided: true })
					return
				}
				closeLiveReply()
				let answered = false
				let checking = false
				let text = request.plan
				let revision = 0
				const token = ++planTokenRef.current
				const settle = (answer: PlanApprovalAnswer) => {
					if (answered) return
					answered = true
					signal?.removeEventListener('abort', onAbort)
					// The box answers from its own key handler, which Ink calls before
					// App's; clearing the ref now would hand the same Esc to App as an
					// interrupt of the turn this answer is for.
					queueMicrotask(() => {
						if (planPromptRef.current?.token === token) setPlanPrompt(null)
					})
					const decided = text === request.plan ? answer : { ...answer, plan: text }
					if (decided.kind === 'new-session') {
						void startFreshConversation(true, {
							request: { ...request, plan: text },
							mode: decided.mode,
							turnId,
							signal,
						}).then((started) =>
							resolve(started ? decided : { kind: 'keep-planning', undecided: true }),
						)
						return
					}
					if (decided.kind === 'approve') {
						applyPermissionMode(decided.mode, false)
						pushMessage(
							'system',
							`Plan approved · ${permissionModeLabel(decided.mode)}`,
							false,
							'✓',
							[
								isSessionPlanPath(request.planPath)
									? 'Saved as the plan'
									: `Saved to ${request.planPath}`,
								'',
								...text.trimEnd().split(/\r?\n/),
							],
						)
					} else if (decided.feedback) {
						// The tool's own row already says the plan was not approved.
						pushMessage('system', `Changes asked for · ${decided.feedback}`)
					}
					resolve(decided)
				}
				const finish = (answer: PlanApprovalAnswer) => {
					// Refusing never waits.
					if (answer.kind === 'keep-planning') {
						settle(answer)
						return
					}
					if (answered || checking) return
					checking = true
					void readPlan(request.planPath).then((latest) => {
						checking = false
						if (latest === text) settle(answer)
						else if (latest === undefined) show(text, PLAN_GONE_NOTICE)
						else show(latest, 'The plan file changed. Read it again before approving.')
					})
				}
				const edit = (pressed: string) => {
					if (answered || checking || externalEditorRequestRef.current) return
					const before = text
					void openExternalEditorNow('', pressed, request.planPath)
						.catch((error: unknown) => {
							const reason =
								error instanceof Error && error.name === 'ExternalEditorError'
									? `Cannot open your editor: ${error.message}.`
									: explainFailure(error, 'Cannot open your editor.')
							pushSystem(
								'error',
								`${reason} You can edit ${request.planPath} in any program, then approve.`,
							)
						})
						.then(() => readPlan(request.planPath))
						.then((latest) => {
							if (answered) {
								if (latest !== before)
									pushMessage(
										'system',
										`The plan was closed while you were editing. Your text is in ${request.planPath}.`,
									)
								return
							}
							if (latest === undefined) show(before, PLAN_GONE_NOTICE)
							else if (latest !== before)
								show(latest, 'Edited. Approving uses the text shown here.')
						})
				}
				// Auto mode is a row only where this session can enter it right now.
				const offered: PlanApprovalRequest = {
					...request,
					newSessionAvailable: Boolean(sessionsRef.current && conversationMaterializedRef.current),
					newSessionBypassAvailable: request.bypassAvailable && hasAcknowledgedBypass(),
					autoAvailable: session?.hasProvider === true && permissionAvailability().auto,
				}
				const show = (plan: string, notice?: string) => {
					if (answered) return
					text = plan
					revision += 1
					setPlanPrompt({
						token,
						request: { ...offered, plan },
						resolve: finish,
						edit,
						revision,
						...(notice ? { notice } : {}),
					})
				}
				const onAbort = () => settle({ kind: 'keep-planning', undecided: true })
				signal?.addEventListener('abort', onAbort, { once: true })
				show(text)
				announceApproval()
			}),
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
		async (viewId: string, text: string) => {
			const ownerSession = session
			const child = subagentsRef.current.find((candidate) => candidate.viewId === viewId)
			if (!ownerSession?.messageSubagent || !child || child.replayed) {
				throw new Error('This agent is a saved record and cannot receive messages.')
			}
			if (
				compactingRef.current ||
				conversationMutationRef.current ||
				pendingModelSwitchRef.current
			) {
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
				currentPermissionMode: () => permissionModeRef.current,
				onAutoModeLimit: handleAutoModeLimit,
				limits: resolveTurnGuards(ctxRef.current.limits, turnLimitsOverrideRef.current),
				...(reasoningEffortRef.current !== undefined ? { effort: reasoningEffortRef.current } : {}),
				...(fastModeRef.current ? { speed: fastModeRef.current } : {}),
				...(hypermodeRef.current ? { hypermode: true } : {}),
				...(ctxRef.current.refusalFallback
					? { refusalFallback: ctxRef.current.refusalFallback }
					: {}),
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
		},
		[activeSkills, appLifetime.signal, handleAutoModeLimit, onPermission, session],
	)
	const reviewSchedule = useCallback(
		(request: ScheduleReviewRequest, signal?: AbortSignal) =>
			new Promise<ScheduleReviewAnswer>((resolve) => {
				if (signal?.aborted) {
					resolve('cancel')
					return
				}
				closeLiveReply()
				// A second tool call must not replace an open review and leave its
				// Promise waiting forever. Each decision still belongs to its own
				// captured proposal.
				scheduleReviewPromptRef.current?.resolve('cancel')
				let settled = false
				const entry = {
					token: ++scheduleReviewTokenRef.current,
					request,
					resolve: (answer: ScheduleReviewAnswer) => {
						if (settled) return
						settled = true
						signal?.removeEventListener('abort', onAbort)
						// Let the overlay's key dispatch finish before App regains its
						// keyboard handler, so Esc cannot interrupt this same turn.
						queueMicrotask(() => {
							if (scheduleReviewPromptRef.current === entry) setScheduleReviewPrompt(null)
						})
						resolve(answer)
					},
				}
				const onAbort = () => entry.resolve('cancel')
				signal?.addEventListener('abort', onAbort, { once: true })
				setScheduleReviewPrompt(entry)
				announceApproval()
			}),
		[closeLiveReply, announceApproval, setScheduleReviewPrompt],
	)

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
		(event: AgentEvent, st: StreamState) => {
			if (st.learning) observeTurnEvent(st.learning, event)
			// Above the first thing the new reply puts on screen, not before it has come.
			if (st.droppedNotice && (event.kind === 'delta' || event.kind === 'tool-start')) {
				st.droppedNotice = false
				pushSystem('notice', DROPPED_REPLY_NOTICE)
			}
			// A request that starts over (a retry, or the next member of a chain):
			// what the failed attempt showed of the reply is void.
			const voidStreamedReply = () => {
				if (st.releaseTimer) clearTimeout(st.releaseTimer)
				st.releaseTimer = undefined
				st.pending = ''
				st.text = st.text.slice(0, st.messageTextStart ?? st.text.length)
				st.streamedChars = 0
				setTurnTokens(st.reportedOutputTokens ?? 0)
				discardThinking()
				const abandoned = new Set(st.replyRows)
				if (st.assistantId) abandoned.add(st.assistantId)
				st.replyRows = []
				st.assistantId = null
				// Parts of it already printed cannot be taken back: that reply stays as
				// it was written and the new attempt follows it.
				if (abandoned.size > 0)
					setMessages((prev) =>
						voidReply(
							prev,
							abandoned,
							() => ({
								id: nextId(),
								role: 'system',
								content: DROPPED_REPLY_NOTICE,
								glyph: systemRowStyle('notice').glyph,
								glyphColor: systemRowStyle('notice').color,
							}),
							settledRef.current,
						),
					)
			}
			if (event.kind === 'provider-fallback') {
				st.fellBack = true
				if (event.restart) voidStreamedReply()
			}
			// The refused attempt's partial reply is void once another model answers.
			if (event.kind === 'model-refusal' && event.outcome === 'fallback') voidStreamedReply()
			// The wait notice lasts until the provider answers with anything else.
			if (event.kind === 'provider-wait') {
				const notice = describeProviderWait(
					event,
					st.fellBack ? undefined : scheduleLiveRef.current?.model?.provider,
				)
				providerWaitNoticeRef.current = notice
				setProviderWaitNotice(notice)
				// The failed attempt had already streamed part of a reply and the
				// request starts over: what it showed is void.
				if (event.restart) voidStreamedReply()
			} else if (event.kind === 'hook-status') {
				// A hook's own words for what it is doing, on the same line and with
				// the same lifetime: until anything else arrives.
				const hookNotice: ProviderWaitNotice = { what: event.text }
				providerWaitNoticeRef.current = hookNotice
				setProviderWaitNotice(hookNotice)
			} else if (providerWaitNoticeRef.current !== null) {
				providerWaitNoticeRef.current = null
				setProviderWaitNotice(null)
			}
			const plainOptions = () => ({
				debug: debugRequested(),
				...(previousSessionRef.current?.credentialKind && savedPrefsRef.current
					? {
							credential: {
								providerId: primaryProvider(savedPrefsRef.current).id,
								kind: previousSessionRef.current.credentialKind,
							},
						}
					: {}),
				...(scheduleLiveRef.current?.model?.model
					? { model: scheduleLiveRef.current.model.model }
					: {}),
			})
			if (event.kind === 'tool-start' && event.toolName === SKILL_TOOL_NAME) {
				conversationLearning().skillUsed = true
			}
			const closeAssistant = () => {
				// Before finalising, never after: the tail of a reply is almost
				// always an incomplete block, so a close that did not flush would
				// drop the last paragraph of nearly every answer.
				flushStream(st)
				if (st.assistantId) {
					finalizeMessage(st.assistantId)
					st.assistantId = null
				}
			}
			// Redrawn at most five times a second: a count that changes on every
			// delta would re-render the live region per token for a figure no
			// one reads at that rate. A provider report always lands.
			// A count held back is drawn when the interval ends, so the last one
			// of a burst is never left unshown while the stream goes quiet.
			const noteTokens = (force = false) => {
				const show = () => {
					turnTokensShownAt.current = Date.now()
					setTurnTokens((st.reportedOutputTokens ?? 0) + Math.ceil((st.streamedChars ?? 0) / 4))
				}
				const wait = 200 - (Date.now() - turnTokensShownAt.current)
				if (force || wait <= 0) {
					if (turnTokensTimer.current) clearTimeout(turnTokensTimer.current)
					turnTokensTimer.current = undefined
					show()
				} else if (!turnTokensTimer.current) {
					turnTokensTimer.current = setTimeout(() => {
						turnTokensTimer.current = undefined
						show()
					}, wait)
				}
			}
			if (event.kind === 'delta' || event.kind === 'reasoning') {
				st.streamedChars = (st.streamedChars ?? 0) + event.text.length
				noteTokens()
			} else if (event.kind === 'stream-progress' && event.chars > 0) {
				// A tool call being written counts like any other output.
				st.streamedChars = (st.streamedChars ?? 0) + event.chars
				noteTokens()
			} else if (event.kind === 'usage' && event.outputTokens !== undefined) {
				st.reportedOutputTokens = event.outputTokens
				st.streamedChars = 0
				noteTokens(true)
			}
			if (event.kind !== 'usage' && 'budget' in event && event.budget) {
				const budget = event.budget
				const own = st.lastUsage
				setUsage((previous) => ({
					totalTokens: budget.ownTokens,
					budget,
					cost: {
						...(own?.cost ?? {
							totalCost: 0,
							cacheDiscount: 0,
							unpricedTokens: 0,
						}),
						unpricedTokens:
							(own?.cost.unpricedTokens ?? 0) +
							Math.max(0, budget.ownTokens - (own?.totalTokens ?? 0)),
					},
					...(own && previous?.context ? { context: previous.context } : {}),
				}))
			}
			switch (event.kind) {
				case 'delta': {
					if (st.pendingFallback) st.pendingFallback.answered = true
					if (takeBackRef.current && event.text.trim().length > 0)
						takeBackRef.current.answered = true
					if (
						event.messageId &&
						(st.sourceMessageId !== event.messageId ||
							(event.textPart && st.sourceTextPartId !== event.textPart.id))
					) {
						if (st.sourceMessageId !== undefined) {
							closeAssistant()
							// A row of its own on screen, a paragraph of its own in the reply that is copied.
							st.paragraphDue = true
						}
						st.sourceMessageId = event.messageId
						st.sourceTextPartId = event.textPart?.id
					}
					setState('thinking')
					if (event.messageId && event.turnId && st.sessionId) {
						lastAssistantMessage.current = {
							messageId: event.messageId,
							sessionId: st.sessionId,
						}
					}
					setThinking(null)
					if (st.messageTextStart === undefined || st.messageEnded) {
						st.messageTextStart = st.text.length
						st.messageEnded = false
					}
					if (st.paragraphDue && event.text.trim()) {
						st.text = joinText(st.text, event.text)
						st.paragraphDue = false
					} else st.text += event.text
					// Arrived text is drawn at once when the last redraw was long enough ago,
					// and otherwise with the next one: at most about twelve a second however
					// fast it arrives, one timer while something waits, nothing when nothing
					// arrives.
					st.pending = (st.pending ?? '') + event.text
					const pace = paceDecision(Date.now(), st.releasedAt, st.releaseTimer !== undefined)
					if (pace.action === 'flush') flushStream(st)
					else if (pace.action === 'arm') {
						st.releaseTimer = setTimeout(() => {
							st.releaseTimer = undefined
							flushStream(st)
						}, pace.delay)
					}
					break
				}
				case 'tool-start': {
					if (st.pendingFallback) st.pendingFallback.answered = true
					if (takeBackRef.current) takeBackRef.current.answered = true
					turnToolCallsRef.current += 1
					closeAssistant()
					// A call that only looks joins the open counted line; any other call ends
					// it. A shell command does not decide yet: it joins when it ends well, and
					// one that fails, stops or moves to the background ends the line then.
					if (event.fold)
						readSearchGroup.start(`${event.turnId ?? ''}:${event.toolUseId}`, event.fold)
					else if (
						!(
							(event.toolName === 'bash' || event.toolName === 'powershell') &&
							event.command !== undefined
						)
					)
						readSearchGroup.close()
					setThinking(null)
					setState('tool')
					const waitingAgent =
						event.toolName === 'wait_for_task' && event.taskId
							? subagentsRef.current.find((agent) => agent.taskId === event.taskId)
							: undefined
					const tool: RunningTool = {
						...(waitingAgent
							? {
									taskId: waitingAgent.taskId,
									waitingOn: waitingAgent.description,
								}
							: {}),
						id: event.toolUseId,
						...(event.turnId ? { turnId: event.turnId } : {}),
						toolName: event.toolName,
						activity: event.activity,
						...(event.fold ? { fold: event.fold } : {}),
						label: waitingAgent
							? `Waiting · ${waitingAgent.description}`
							: event.web
								? webCallTitle(event.web)
								: isTaskTool(event.toolName)
									? taskCallLabel(event.toolName)
									: formatToolCall(event.toolName, event.summary, event.standalone),
						startedAt: Date.now(),
						detail: event.detail,
						...(event.command ? { command: event.command } : {}),
						...(event.timeoutMs !== undefined ? { timeoutMs: event.timeoutMs } : {}),
						...(event.proposed ? { proposed: event.proposed } : {}),
						...(event.web ? { web: event.web, progress: webLiveStatus(event.web) } : {}),
					}
					// A call that was asked about already has its row (waiting, or running
					// once it was approved): the start takes it over, in the place it holds.
					activeToolsRef.current = withTakenOverRow(activeToolsRef.current, tool)
					setActiveTools(activeToolsRef.current)
					break
				}
				case 'tool-progress': {
					const running = activeToolsRef.current
					const index = running.findIndex(
						(tool) =>
							tool.id === event.toolUseId &&
							(event.turnId === undefined || tool.turnId === event.turnId),
					)
					// A terminal event may already have removed this call. Never recreate
					// a live row from late diagnostic state.
					if (index < 0) break
					const current = running[index] as RunningTool
					const { fraction: _fraction, ...withoutFraction } = current
					const updated: RunningTool = {
						...withoutFraction,
						// The one-line status is plain; the tail keeps the colour the command printed.
						progress: plainOf(colourLine(event.message)),
						...(current.command !== undefined
							? {
									tail: [...(current.tail ?? []), colourLine(event.message)].slice(
										-SHELL_LIVE_LINES,
									),
								}
							: {}),
						...(event.fraction !== undefined ? { fraction: event.fraction } : {}),
						...(event.outputLines !== undefined ? { outputLines: event.outputLines } : {}),
					}
					activeToolsRef.current = [
						...running.slice(0, index),
						updated,
						...running.slice(index + 1),
					]
					setActiveTools(activeToolsRef.current)
					break
				}
				case 'tool-end': {
					if (isCallNotRun(event.output)) callsNotRunRef.current += 1
					// A background bash call or a monitor creates its job before this
					// event. A job action may also stop one. Re-read the owning session
					// here so the footer and rail update while the model continues.
					if (
						event.toolName === 'bash' ||
						event.toolName === 'powershell' ||
						event.toolName === 'job' ||
						event.toolName === MONITOR_TOOL_NAME
					)
						setJobSnapshot({
							ownerSession: previousSessionRef.current,
							jobs: previousSessionRef.current?.jobs?.() ?? [],
						})
					const running = activeToolsRef.current
					// Match strictly by toolUseId. Never fall back to "the first
					// active tool" — under parallel calls that mis-attributes a
					// result to the wrong call. If no id matches, render the
					// completion on its own (label from the end event itself).
					const i = running.findIndex(
						(tool) =>
							tool.id === event.toolUseId &&
							(event.turnId === undefined || tool.turnId === event.turnId),
					)
					const done = i >= 0 ? running[i] : undefined
					// A shell call that opened or changed a pull request links the conversation to it.
					if (event.toolName === 'bash' || event.toolName === 'powershell') {
						const linked = pullRequestOfShellCall({
							command: done?.command,
							output: event.output,
							isError: event.isError,
						})
						const linkedSession = scopeRef.current?.sessionId
						if (linked && linkedSession) {
							pendingPullRequestLinksRef.current = [
								...pendingPullRequestLinksRef.current.filter(
									(item) => item.sessionId !== linkedSession || item.link.url !== linked.url,
								),
								{ sessionId: linkedSession, link: linked },
							]
						}
					}
					if (i >= 0) {
						activeToolsRef.current = [...running.slice(0, i), ...running.slice(i + 1)]
						setActiveTools(activeToolsRef.current)
					}
					// Lifecycle updates own completion rows, even when the model never waits.
					// Keep unknown waits and errors visible; never hide an unrepresented task.
					const inspectableWait =
						done?.taskId &&
						subagentsRef.current.some(
							(agent) =>
								agent.taskId === done.taskId &&
								agent.transcript.some(
									(row) => row.kind === 'assistant' && row.text.trim().length > 0,
								),
						)
					if (!event.isError && inspectableWait && event.toolName === 'wait_for_task') {
						setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
						break
					}
					const representedSuccessfulAgent =
						!event.isError &&
						event.toolName.toLowerCase() === 'agent' &&
						subagentsRef.current.some(
							(agent) =>
								agent.toolUseId === event.toolUseId &&
								(event.turnId === undefined || agent.workflowId === event.turnId),
						)
					// The band above the rail already carries a narrated line, in the
					// parent's own words, from the moment it is written. Printing the
					// call that wrote it would show the same sentence twice, the
					// second time as protocol — the same duplicate-protocol case as
					// the represented Agent call just below, and refused the same
					// way. A REFUSED line keeps its row: nothing reached the screen,
					// and that row is the only thing that says so.
					if (!event.isError && event.toolName === NARRATION_TOOL_NAME) {
						setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
						break
					}
					if (representedSuccessfulAgent) {
						// The automatic panel already owned this successful child from
						// start through settlement. Re-emitting its internal Agent call as
						// a transcript tool row after the panel closes is duplicate protocol,
						// not useful history. Failures remain durable transcript rows.
						setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
						break
					}
					// A call to a tool that does not exist counted as a look when it started;
					// it did no work, so it leaves the line and shows its own error.
					if (event.unknownTool) readSearchGroup.retract(`${event.turnId ?? ''}:${event.toolUseId}`)
					const built = toolEndRows(event, done, {
						...(done ? { elapsedMs: Date.now() - done.startedAt } : {}),
						hasPlan: tasksRef.current.length > 0,
						cwd: ctxRef.current.cwd,
						stoppedByPerson: stoppedAtPromptRef.current.delete(event.toolUseId),
						...(sizeGuidelineLabel(ctxRef.current.workflow?.sizeGuideline) !== undefined
							? {
									workflowSizeGuideline: ctxRef.current.workflow?.sizeGuideline as string,
								}
							: {}),
					})
					if (built.kind === 'task-block') {
						// The list lives under the working line and updates there; it is
						// printed once, when the turn ends.
					} else if (built.kind === 'rows') {
						const only = built.rows.length === 1 ? built.rows[0] : undefined
						// A look that succeeded, and a shell command that ended well, are kept
						// in the open counted line; anything else (a failure, a refusal, a
						// call whose line is already settled) is a row of its own, which
						// also ends the line.
						const memberKey = `${event.turnId ?? ''}:${event.toolUseId}`
						const command = only?.group?.commands[0]
						let kept = false
						if (only?.group !== undefined) {
							if (command !== undefined) {
								readSearchGroup.start(
									memberKey,
									{ kind: 'run', command, ...(only.group.cell ? { cell: only.group.cell } : {}) },
									only.detail ?? [],
								)
								kept = true
							} else {
								kept = readSearchGroup.finish(memberKey, only.detail ?? [])
							}
						}
						// A generated image is turn output: it lands after the answer text, not before it.
						if (!kept && event.toolName === GENERATE_IMAGE_TOOL && !event.isError)
							turnOutputRowsRef.current.push(...built.rows)
						else if (!kept) for (const row of built.rows) pushRow(row)
					}
					setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
					break
				}
				case 'usage':
					// The model's response is over (the kernel reports its spend after the
					// last delta): commit what it wrote now. Left open until the turn
					// settles, the tail of a reply stays held back for as long as the turn
					// waits on background agents, and their notices print above it.
					closeAssistant()
					st.lastUsage = event
					// A window Namzu had to guess is said once, in plain words, with the setting that fixes it.
					if (
						event.windowSource === 'default' &&
						event.contextWindowTokens !== undefined &&
						!windowGuessNotedRef.current.has(replyModelRef.current ?? '')
					) {
						windowGuessNotedRef.current.add(replyModelRef.current ?? '')
						pushMessage('system', windowGuessLine(event.contextWindowTokens))
					}
					// What the cache and context look like after this call; the idle
					// compactor decides from it when the turn is over.
					idleCompaction.compactor.recordCall(event.cache)
					idleCompaction.contextTokens.current = event.contextTokens
					setUsage({
						totalTokens: event.totalTokens,
						...(event.budget ? { budget: event.budget } : {}),
						cost: event.cost,
						...(event.contextTokens !== undefined && event.contextWindowTokens !== undefined
							? {
									context: {
										tokens: event.contextTokens,
										measured: event.contextMeasuredBy === 'provider',
										windowTokens: event.contextWindowTokens,
										...(event.windowSource ? { windowSource: event.windowSource } : {}),
										...(event.providerCompactTokens !== undefined
											? { providerCompactTokens: event.providerCompactTokens }
											: {}),
									},
								}
							: {}),
					})
					break
				case 'stream-progress':
					// Arguments being written, or the message finished: thinking is over.
					setThinking(null)
					if (event.ended) {
						// The whole message is here: draw it, and start counting rows for the next.
						flushStream(st)
						st.endedWithText = st.assistantId !== null || (st.replyRows?.length ?? 0) > 0
						st.replyRows = []
						st.messageEnded = true
					}
					break
				case 'reasoning': {
					if (event.done) {
						setThinking(null)
						break
					}
					thinkingForNextRowRef.current += event.text
					setState('thinking')
					// The last line only, bounded: a screen-wide row that changes as
					// the model writes is a spinner with words, not a transcript.
					setThinking((prev) => {
						const joined = `${prev ?? ''}${event.text}`
						const lastLine = joined.slice(joined.lastIndexOf('\n') + 1)
						return lastLine.length > 160 ? `…${lastLine.slice(-159)}` : lastLine
					})
					break
				}
				case 'task': {
					// The live region owns the checklist while the turn runs; the
					// transcript gets it once, when the turn ends (task-activity.ts).
					const item: TaskListItem = {
						id: event.taskId,
						subject: event.subject,
						status: event.status,
						...(event.blockedBy
							? { blockedBy: event.blockedBy }
							: (() => {
									const known = tasksRef.current.find((task) => task.id === event.taskId)?.blockedBy
									return known ? { blockedBy: known } : {}
								})()),
						...(event.activeForm
							? { activeForm: event.activeForm }
							: (() => {
									const known = tasksRef.current.find(
										(task) => task.id === event.taskId,
									)?.activeForm
									return known ? { activeForm: known } : {}
								})()),
					}
					// A reply in progress ends here, as it does at a tool call, so
					// the block lands after the text that led to it.
					closeAssistant()
					let operation: TaskOperation | null
					if (event.removed) {
						// Removed from the plan: it leaves the checklist, and the block
						// says so, rather than drawing it as still open.
						const next = removeTask(tasksRef.current, item.id, item.subject)
						operation = next.operation
						tasksRef.current = next.tasks
					} else {
						const previous = tasksRef.current.find((task) => task.id === item.id)
						operation = taskOperationFor(previous, item)
						tasksRef.current = upsertTask(tasksRef.current, item)
					}
					const checklist = tasksRef.current
					setTasks(checklist)
					if (operation && !event.removed) setChecklistExpanded(true)
					// No block per update: the list is drawn under the working line while
					// the turn runs, and printed once, as it ended, when the turn ends.
					if (operation) st.planChanged = true
					break
				}
				case 'job':
					// The session listener normally painted this at exit time. A host
					// without that listener still gets the kernel event; never paint twice.
					if (wakeLedgerRef.current.markJobShown(event.jobId)) {
						const row = jobExitRow(event)
						pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
					}
					break
				case 'context':
					// Into the TRANSCRIPT, not a status line. A status indicator is
					// present while nothing is happening and gone afterwards, so
					// someone reading back could not tell whether the gap they are
					// looking at was compacted. The event is a fact about the
					// conversation and belongs in its record.
					// Tool-result clearing is tallied for /context and never drawn;
					// the summary that follows a clearing pass that was not enough
					// shows as a live "Compacting conversation…" line meanwhile.
					setSummarising(event.compacting === true)
					if (event.row === 'compacted') {
						setContextHidden(true)
						pushMessage(
							'system',
							event.text,
							false,
							CLOSING_GLYPH,
							event.detail,
							tokenColor('text.muted'),
							COMPACTED_HINT,
							'summary',
						)
					} else if (event.row !== 'hidden') {
						pushSystem(event.row === 'warning' ? 'warning' : 'notice', event.text)
					}
					if (event.shed) {
						setCompactionTally((tally) => ({
							passes: tally.passes + 1,
							clearedResults: tally.clearedResults + (event.cleared ?? 0),
							stubbedNarrations: tally.stubbedNarrations + (event.stubbed ?? 0),
							summaries: tally.summaries + (event.summarised ? 1 : 0),
							reclaimedTokens: tally.reclaimedTokens + (event.reclaimedTokens ?? 0),
						}))
					}
					break
				case 'computer-backend-notice':
					pushSystem('notice', event.text)
					break
				case 'hook-notice':
					pushSystem(event.halted ? 'warning' : 'notice', event.text)
					break
				case 'provider-fallback':
					// The transcript, for the reason compaction is in the transcript
					// and one stronger: a status line is gone the moment the next
					// thing happens, and someone reading back a session needs to know
					// which answers came from the provider they picked and which did
					// not. A swap is a permanent fact about this turn.
					pushSystem('warning', event.text)
					break
				case 'model-refusal': {
					st.refusalRowShown = true
					const detail = refusalDetail(event)
					if (event.outcome === 'fallback' && event.fallbackModel) {
						refusalFallbackActiveRef.current = true
						// Said when the other model has answered, not before.
						st.pendingFallback = {
							row: describeModelRefusal({ ...event, auto: autoActiveRef.current }),
							detail,
							model: event.fallbackModel,
						}
						break
					}
					pushSystem(
						'warning',
						describeModelRefusal(event),
						detail.length > 0 ? { detail } : undefined,
					)
					break
				}
				case 'transcript-writes':
					pushSystem(
						event.state === 'working' ? 'notice' : 'warning',
						describeTranscriptWrites(event.state),
					)
					break
				case 'memory-recalled': {
					const held = st.memoryRow?.memories ?? []
					const memories = mergeUsedMemories(held, event.memories)
					const row = memoryUsedRow(memories)
					if (!row || memories.length === held.length) break
					if (st.memoryRow) {
						const rowId = st.memoryRow.id
						setMessages((prev) =>
							prev.map((m) =>
								m.id === rowId ? { ...m, content: row.content, detail: row.detail } : m,
							),
						)
						st.memoryRow = { id: rowId, memories }
						break
					}
					const style = systemRowStyle('notice')
					const rowId = pushMessage(
						'system',
						row.content,
						false,
						style.glyph,
						row.detail,
						style.color,
						row.hint,
						'summary',
					)
					st.memoryRow = { id: rowId, memories }
					break
				}
				case 'capability-warning':
					pushSystem(
						'warning',
						withDebugDetail(
							describeCapabilityNotice({
								capability: event.capability,
								...(event.contentSource ? { contentSource: event.contentSource } : {}),
								providerId: event.providerId,
								...(event.model ? { model: event.model } : {}),
							}),
							event.text,
							debugRequested(),
						),
					)
					break
				case 'history-repair':
					pushSystem(
						'notice',
						withDebugDetail(
							describeHistoryRepairNotice({
								source: event.source,
								duplicateResults: event.duplicateResults,
								orphanedResults: event.orphanedResults,
								interruptedCalls: event.interruptedCalls,
								...(event.neverRanCalls !== undefined
									? { neverRanCalls: event.neverRanCalls }
									: {}),
								...(event.rejectedImages !== undefined
									? { rejectedImages: event.rejectedImages }
									: {}),
								...(scheduleLiveRef.current?.model?.provider
									? { providerId: scheduleLiveRef.current.model.provider }
									: {}),
							}),
							event.text,
							debugRequested(),
						),
					)
					break
				case 'done': {
					// A reply that came through ends the run of tries a pause was making.
					autoResumeAttemptRef.current = 0
					selfMendingPauseRowRef.current.forget()
					setSummarising(false)
					// Persistence and memory use the settled answer, not concatenated
					// commentary deltas. The transcript keeps each visible part above.
					if (event.text !== undefined) st.text = event.text
					st.turnRecord = event.outcome
					// `turn_completed` is not synonymous with success: budgets,
					// cancellation and output guardrails arrive through this event too.
					// Missing remains a normal end for older producers, matching the
					// headless command's compatibility rule.
					st.completed = event.stopReason === undefined || event.stopReason === 'end_turn'
					st.outcome =
						event.stopReason === 'cancelled' ? 'cancelled' : st.completed ? 'completed' : 'stopped'
					st.notification = {
						kind: 'turn-settled',
						outcome: st.completed ? 'completed' : 'stopped',
					}
					closeAssistant()
					if (turnOutputRowsRef.current.length > 0) {
						const held = turnOutputRowsRef.current
						turnOutputRowsRef.current = []
						for (const row of held) pushRow(row)
					}
					if (st.pendingFallback) {
						const pending = st.pendingFallback
						st.pendingFallback = undefined
						// Only a fallback that produced a reply gets the credit: a limit
						// stop right after the retry, before it answered, claims nothing.
						if (
							pending.answered === true &&
							event.stopReason !== 'refused' &&
							event.stopReason !== 'cancelled' &&
							event.stopReason !== 'error'
						) {
							pushSystem(
								'warning',
								pending.row,
								pending.detail.length > 0 ? { detail: pending.detail } : undefined,
							)
							st.answeredFallbackModel = pending.model
						}
					}
					// A plain No stopped this turn: say so once, under the calls it left.
					const stoppedByReview = refusalEndedTurnRef.current || checkStoppedTurnRef.current
					if (refusalEndedTurnRef.current) {
						refusalEndedTurnRef.current = false
						if (event.stopReason === 'cancelled') {
							const row = interruptionRow({ callRunning: false })
							pushMessage('system', row.content, false, row.glyph, undefined, row.color)
						}
					}
					checkStoppedTurnRef.current = false
					// A turn stopped by a refusal or a missing verdict has no closing text
					// from the model: say what was done and what is left.
					if (stoppedByReview && event.stopReason === 'cancelled') {
						st.queuePauseOutcome = 'stopped'
						pushSystem(
							'notice',
							stoppedTurnLine({ outcome: event.outcome, notRun: callsNotRunRef.current }),
						)
					}
					// A refusal row already said it, with the model and the provider's
					// own words; saying it again as a stop line would double it.
					const stopNotice =
						event.stopReason === 'refused' && st.refusalRowShown
							? undefined
							: describeTurnStop(event.stopReason, event.budget)
					if (stopNotice) pushSystem('warning', stopNotice)
					// What the turn changed and what checked it, from the kernel's own
					// record of its calls: one quiet line, and none for a turn that
					// changed nothing.
					// A turn the record cannot judge, or that was not checked, says nothing.
					const outcomeText = outcomeNotice(event.outcome, ctxRef.current.cwd)
					if (outcomeText) pushSystem('notice', outcomeText)
					// Under it, once, when the answer said a check passed and the record
					// disagrees. Shown only; the model is not told and nothing blocks.
					const claimLine = claimMismatchLine(event.claimMismatch)
					if (claimLine) pushSystem('notice', claimLine)
					// The model handed the task back to a person: the kernel says so and why,
					// then the model's own sentences, labelled as the model's.
					const handed = handedBackLines(event.handedBack)
					if (handed) {
						pushSystem('warning', handed.line)
						for (const line of handed.model) pushSystem('notice', line)
					}
					// A goal confirmed by the record says which of the three ways it ended.
					const goalLine = goalEndingLine(event.goalEnding)
					if (goalLine)
						pushSystem(
							event.goalEnding?.ending === 'not-confirmed' ? 'warning' : 'notice',
							goalLine,
						)
					if (st.startedAt !== undefined) {
						const since = st.startedAt
						const delegated = subagentsRef.current.filter(
							(agent) =>
								agent.replayed !== true && !isWorkflowRunAgent(agent) && agent.startedAt >= since,
						)
						// A turn that delegated always says what its agents came to; one
						// that did not closes with its time only when it finished, since
						// a stop or a cancellation has already said how it ended.
						const pausedMs = pauseClockRef.current.total(Date.now()) - (st.pausedAtStart ?? 0)
						// Background agents still running: the turn is over, its closing line
						// waits for them (`Waiting for N background agents to finish` until
						// they end), and counts the wait.
						if (
							pendingBackgroundAgents(delegated, isWorkflowRunAgent).length > 0 &&
							(st.completed || st.outcome === 'completed')
						) {
							const earlier = closingWaitRef.current
							closingWaitRef.current = {
								since: earlier?.since ?? since - (st.workedBeforeMs ?? 0),
								pausedMs: (earlier?.pausedMs ?? 0) + pausedMs,
								lastEndedAt: Date.now(),
							}
							setClosingWaitVersion((version) => version + 1)
						}
						const stillRunning = closingWaitRef.current === null ? runningBackgroundNow() : 0
						const closing =
							closingWaitRef.current === null && (delegated.length > 0 || st.completed)
								? settleLine(
										Date.now() - since - pausedMs + (st.workedBeforeMs ?? 0),
										delegated,
										new Date(),
										undefined,
										showTurnDurationRef.current,
										stillRunning,
									)
								: undefined
						// The workflows this turn ran are over: each says how it ended once.
						for (const agent of delegated) endedWorkflowTurnsRef.current.add(agent.workflowId)
						flushWorkflowNotices()
						// The plan as the turn left it, before the closing line, once.
						if (st.planChanged && tasksRef.current.length > 0) {
							writeTaskBlock(st, null, tasksRef.current)
							st.planChanged = undefined
						}
						if (closing)
							pushMessage(
								'system',
								closing,
								false,
								CLOSING_GLYPH,
								undefined,
								tokenColor('text.muted'),
							)
						// Auto mode decided something for the person this turn: say so once, quietly.
						const tally = session?.autoMode?.takeTally?.()
						const tallyLine = tally ? autoTallyLine(tally) : undefined
						if (tallyLine)
							pushMessage(
								'system',
								tallyLine,
								false,
								CLOSING_GLYPH,
								undefined,
								tokenColor('text.muted'),
							)
					}
					// A save the operator asked for in words takes the place of
					// the proposal to save it.
					if (!triggerFollowUpsRef.current?.(st, st.completed ? 'completed' : 'stopped'))
						offerSkillSuggestion(st)
					break
				}
				case 'paused':
					setSummarising(false)
					// Paused is a recoverable SDK verdict, not success and not failure.
					// Conversation evidence has no paused member, so it records the
					// truthful coarse outcome (`stopped`) while queue copy retains the
					// distinction the operator acts on.
					closeAssistant()
					st.outcome = 'stopped'
					st.queuePauseOutcome = 'paused'
					st.notification = { kind: 'turn-settled', outcome: 'stopped' }
					triggerFollowUpsRef.current?.(st, 'paused')
					if (event.handoff) {
						// Nothing failed and nothing needs approving: a tool needs the
						// operator to do something first. Continuing is one key.
						const browser = browserControlRef.current
						const browserStatus = browser?.status()
						const browserNotice = describeBrowserHandoff(event.handoff, browserStatus)
						// Without a window the sign-in happens in `namzu browser
						// login`, which needs the profile this session holds.
						if (browserNotice && browser && browserStatus?.headless) void browser.release()
						pushSystem('warning', browserNotice ?? describePlainInterruption(event, plainOptions()))
						pausedTurnMayBeWaitingRef.current = true
						setHandoffPark({
							turnId: event.turnId,
							reason: event.handoff.reason,
							...(browserNotice &&
							browserStatus &&
							!browserStatus.headless &&
							event.handoff.detail?.cause !== 'http-auth'
								? { browserSignIn: true }
								: {}),
						})
					} else {
						const pauseText = describePlainInterruption(event, plainOptions())
						const risk = event.providerError?.replayRisk
						// Still owed when this try brought nothing either.
						const cutReply =
							st.droppedNotice ||
							risk === 'shown_text' ||
							(risk === 'hosted_tool' && st.endedWithText)
								? ({ cutReply: true } as const)
								: {}
						// Enter on an empty composer continues it, like a tool's pause;
						// typing a new message moves on and /resume stays available.
						// A connection that would not hold passes by itself, so the pause
						// tries again on a schedule until the person stops it.
						if (isSelfMending(event)) {
							// One row for the whole run of tries: a later pause rewrites it.
							const rowId = selfMendingPauseRowRef.current.reusable(
								autoResumeAttemptRef.current,
								new Set(messagesLiveRef.current.map((row) => row.id)),
							)
							if (rowId !== null) {
								setMessages((rows) =>
									rows.map((row) => (row.id === rowId ? { ...row, content: pauseText } : row)),
								)
							} else {
								selfMendingPauseRowRef.current.remember(pushSystem('warning', pauseText))
							}
							const attempt = autoResumeAttemptRef.current + 1
							autoResumeAttemptRef.current = attempt
							setHandoffPark({
								turnId: event.turnId,
								autoResume: {
									attempt,
									at: Date.now() + autoResumeDelayMs(attempt),
								},
								...cutReply,
							})
						} else {
							selfMendingPauseRowRef.current.forget()
							pushSystem('warning', pauseText)
							setHandoffPark({ turnId: event.turnId, ...cutReply })
						}
					}
					break
				case 'error':
					setSummarising(false)
					closeAssistant()
					st.outcome = event.message === 'aborted' ? 'cancelled' : 'failed'
					triggerFollowUpsRef.current?.(st, st.outcome)
					if (event.message !== 'aborted') {
						st.notification = { kind: 'turn-settled', outcome: 'failed' }
						pushSystem('error', describePlainInterruption(event, plainOptions()))
						if (isSpentAllowance(event)) accountActionsRef.current?.noteSpentAllowance(event)
					} else st.notification = null
					break
			}
		},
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
		async (prompt: QueuedPrompt | ResumePrompt) => {
			// A passive queue effect can still hold the previous render's session
			// while a replacement is being committed. Keep FIFO ownership until
			// the render and the resource-owning session agree.
			const pendingAtAdmission = pendingModelSwitchRef.current
			if (
				prompt.kind !== 'resume' &&
				(pendingAtAdmission || previousSessionRef.current !== session)
			) {
				replaceQueued([prompt, ...roundQueueRef.current.items()])
				return
			}
			if (!session || !session.hasProvider) {
				pushMessage('system', session?.errorHint ?? 'Agent is not ready yet — give it a moment.')
				return
			}
			takeToolServerSwitches(session)
			if (prompt.kind === 'peer' && prompt.generation !== conversationGenRef.current) {
				pushMessage('system', 'Peer message was not delivered because the conversation changed.')
				return
			}
			if (prompt.kind === 'notice' && prompt.generation !== conversationGenRef.current) return
			// A reply going on from where another stopped, by its saved step or in a new turn.
			const goesOn =
				prompt.kind === 'resume'
					? prompt.turnId
					: prompt.kind === 'notice'
						? prompt.continuesCutReply
						: undefined
			// Rows held for a turn that never reached its done event belong to no turn now.
			turnOutputRowsRef.current = []
			setContextHidden(false)
			const { text: promptText } = prompt
			if (prompt.kind === 'human') {
				lastHumanTurnRef.current = prompt
				wakeBudgetRef.current.reset()
			}
			let text = promptText
			let attachments = prompt.kind === 'human' ? prompt.attachments : undefined
			const goalRound = prompt.kind === 'goal' ? prompt.goalRound : undefined
			if (
				prompt.kind === 'goal' &&
				(prompt.generation !== conversationGenRef.current ||
					scopeRef.current?.sessionId !== goalRound?.sessionId ||
					!goalRound ||
					!goalActivation.isArmed(goalRound.sessionId, goalRound))
			) {
				return
			}
			if (prompt.kind === 'goal') {
				// The round the wait released has started: the next round waits afresh.
				runningWorkHoldRef.current.reset()
				runningWorkHeldRef.current = false
			}
			// Reserve the turn synchronously before the first await below. Leaving
			// state idle while the admission read was pending let a second submit
			// start beside it and broke the queue's FIFO ownership.
			setState('thinking')
			// Both awaits below can span an interrupt, a `/clear` or a `/resume`,
			// and neither has an abort controller yet for them to cancel. The
			// token is what they take back instead.
			const admission = { prompt }
			admissionRef.current = admission
			let durableScope: SessionScope | undefined
			try {
				durableScope = await materializeConversation()
			} catch (error) {
				pushSystem(
					'error',
					explainFailure(
						error,
						'This conversation could not be saved. It will continue, but it cannot be resumed later.',
					),
				)
			}
			// A conversation can be closed outside this App after it was opened or
			// resumed. Re-check at the actual turn boundary, before expanding file
			// mentions, recording run evidence, or creating a provider iterator.
			// The persistence helpers repeat the same check at their own boundary;
			// neither read is claimed to serialize a concurrent archive (that needs
			// a store-level lease shared with ProjectManager).
			const destination = conversationMaterializedRef.current
				? (durableScope?.sessionId ?? scopeRef.current?.sessionId ?? null)
				: null
			const turnSessions = sessionsRef.current
			if (turnSessions && destination) {
				try {
					await requireWritableConversation(turnSessions, destination, 'start conversation turn')
					// Another app or terminal may have gone on with this conversation since a `!`
					// command's output began to wait here. Read only when some is waiting.
					if (
						prompt.kind === 'human' &&
						!prompt.automatic &&
						shellRecordsRef.current.some((record) => record.owner === destination)
					) {
						const gone = setAsideShellRecordsGoneOn(
							destination,
							await loadConversation(turnSessions, destination),
							turnSessions,
						)
						if (gone) pushSystem('notice', gone)
					}
				} catch (err) {
					// Taken back meanwhile: the slot is no longer this prompt's.
					if (admissionRef.current !== admission) return
					admissionRef.current = null
					if (prompt.kind === 'goal' && prompt.goalRound) {
						goalActivation.disarm(prompt.goalRound.sessionId, prompt.goalRound)
						wakeGoalDriver()
					}
					pushSystem('error', explainFailure(err, 'Your message was not sent.'))
					setState('idle')
					return
				}
			}
			// A cut reply is closed here, under the writer lease, and only the one that was offered.
			// (A saved step is not closed: it goes on.)
			let continued:
				| { readonly results: Message[]; readonly limits?: TurnGuards; readonly ranMs: number }
				| undefined
			if (prompt.kind === 'notice' && prompt.continuesCutReply) {
				try {
					const cut = await import('./unfinished-reply.js')
					if (turnSessions && destination) {
						continued = await cut.closeCutReply(turnSessions, destination, prompt.continuesCutReply)
						if (!continued && admissionRef.current === admission)
							await showConversationAsItIs(
								turnSessions,
								destination,
								() => admissionRef.current === admission,
							)
					}
				} catch (err) {
					pushSystem('error', explainFailure(err, 'Couldn’t continue this reply.'))
				}
				if (!continued) {
					if (admissionRef.current !== admission) return
					admissionRef.current = null
					// What waited behind this reply was not asked to go out without it.
					if (roundQueueRef.current.items().length > 0) setQueuePause({ outcome: 'stopped' })
					setState('idle')
					return
				}
			}
			// Interrupted, or the conversation changed, while this prompt waited at
			// the boundary. Whoever took the slot back already freed it and said
			// so, and a turn of the new conversation may hold it now; this prompt
			// is dropped rather than begun under that conversation.
			// Held until the message's files and server resources are read below, so that stays
			// something Esc can stop.
			if (admissionRef.current !== admission) return
			if (
				prompt.kind === 'peer' &&
				!peersRef.current?.takeExact(prompt.generation, prompt.mail.id)
			) {
				admissionRef.current = null
				setState('idle')
				return
			}
			// What ended is taken now, at admission, so a turn that was already
			// running has had its chance to take it first and nothing is said twice.
			let noticeKind: RuntimeContextMessageKind = 'task-completion'
			// Which background jobs a wake turn's message speaks for, recorded beside its text.
			let noticeOrigins: RuntimeContextOrigin[] = []
			if (prompt.kind === 'notice' && prompt.continuesCutReply) {
				noticeKind = 'reminder'
			} else if (prompt.kind === 'notice') {
				const { ended, jobLines, workflowIds } = wakeLedgerRef.current.takeForWake(session)
				markOrphanNoticesDelivered(workflowIds)
				if (jobLines.length > 0) wakeBudgetRef.current.recordWake()
				// What monitors said is taken now, like the rest: an event the kernel
				// already put in front of the model during a turn was acknowledged
				// and is not here.
				const monitorNotice = session?.monitors?.take()
				if (ended.length === 0 && jobLines.length === 0 && !monitorNotice?.text) {
					admissionRef.current = null
					setState('idle')
					return
				}
				if (ended.length === 0) noticeKind = 'job-exit'
				noticeOrigins = [
					...(monitorNotice?.origins ?? []),
					...(jobLines.length > 0
						? [{ kind: 'job-exit' as const, jobIds: jobLines.map(([id]) => id) }]
						: []),
				]
				text = [
					...ended,
					...(monitorNotice?.text ? [monitorNotice.text] : []),
					...(jobLines.length > 0
						? [`Background jobs that ended:\n${jobList(jobLines.map(([, line]) => line))}`]
						: []),
				].join('\n\n')
			}
			// `@path` mentions: the visible human message keeps the readable token,
			// but the model receives the file contents inlined. An automatic goal
			// prompt is already host-authored context and is never reinterpreted as
			// a file-mention command.
			const named = prompt.kind === 'human' ? mentionSourcesRef.current : NO_MENTION_SOURCES
			// A `!` command's record is output, not words: an `@name` in it names nothing
			// to read.
			const planHandover = prompt.kind === 'human' && prompt.planHandover === true
			const shellRecord = prompt.kind === 'human' && prompt.shell === true
			const filesExpanded: ExpandedMessage =
				prompt.kind === 'human' && prompt.mcpContext !== undefined
					? { sendText: text, attached: [], inlined: prompt.mcpContext }
					: prompt.kind === 'human' && !shellRecord && !planHandover
						? expandMentionsAround(text, prompt.pasted, (clean) =>
								expandFileMentions(clean, ctx.cwd, undefined, named.known, mentionAccess(prompt)),
							)
						: { sendText: text, attached: [] as readonly string[] }
			// Resources a tool server publishes are read here, where waiting is
			// allowed; a message sent into a running turn leaves them as written.
			const mcpGeneration = conversationGenRef.current
			const expanded =
				session?.mcpResources && !shellRecord && !planHandover
					? await attachMentionedResources(
							filesExpanded,
							blankRanges(text, prompt.kind === 'human' ? prompt.pasted : undefined),
							// A message stopped while an earlier one was read asks for and reads no more.
							(server, uri) =>
								(admissionRef.current === admission
									? session.mcpResources?.read(server, uri, appLifetime.signal, (request) =>
											conversationGenRef.current === mcpGeneration
												? onPermission(request)
												: Promise.resolve({ kind: 'reject' as const }),
										)
									: undefined) ?? Promise.resolve(null),
						)
					: filesExpanded
			// Pictures and PDFs named with `@` go with the message itself. The prompt keeps
			// only what was in the box, so taking it back does not attach them twice.
			const mentioned = filesExpanded.media
				? await loadMentionedMedia(ctx.cwd, filesExpanded.media, imageReadPolicy)
				: undefined
			if (mentioned) {
				const held = new Set(attachments?.map((file) => ('data' in file ? file.data : '')))
				const added = mentioned.attachments.filter((file) => 'data' in file && !held.has(file.data))
				if (added.length > 0) attachments = [...(attachments ?? []), ...added]
			}
			// Stopped while they were read: nothing of it was sent.
			if (admissionRef.current !== admission) return
			admissionRef.current = null
			if (conversationGenRef.current !== mcpGeneration || appLifetime.signal.aborted) {
				setState('idle')
				return
			}
			const { sendText, attached, inlined } = expanded
			const historyBeforeTurn = modelHistoryRef.current
			// File contents are not the operator's words. They travel as their own
			// message, marked as host-supplied, so nothing that reads "what the
			// person said" (the auto-mode classifier above all) reads a file as
			// the person's instruction.
			const fileMessage =
				inlined !== undefined
					? createUserMessage(
							inlined,
							undefined,
							prompt.kind === 'human' && prompt.mcpContext !== undefined
								? { type: 'runtime-context', kind: 'host-observation' }
								: fileAttachmentSource(attached.length),
						)
					: undefined
			const plainUserMessage = createUserMessage(
				fileMessage ? text : sendText,
				attachments,
				goalRound
					? {
							type: 'goal-round',
							goalId: goalRound.id,
							objective: goalRound.objective,
							goalRevision: goalRound.revision,
							round: goalRound.round,
							maxGoalRounds: goalRound.maxGoalRounds,
						}
					: shellRecord
						? OPERATOR_SHELL_SOURCE
						: prompt.kind === 'peer'
							? {
									type: 'runtime-context',
									kind: prompt.mail.from.kind === 'person' ? 'person-message' : 'peer-message',
								}
							: prompt.kind === 'notice'
								? {
										type: 'runtime-context',
										kind: noticeKind,
										...(noticeOrigins.length > 0 ? { origins: mergeOrigins(noticeOrigins) } : {}),
									}
								: undefined,
			)
			// The pasted stretches stay at the same offsets: what follows `text` in
			// `sendText` is only appended. They ride on the stored message, so every
			// request, and a resume, frames them the same way.
			const pastedMessage: Message =
				prompt.kind === 'human' &&
				prompt.pasted?.length &&
				plainUserMessage.content.startsWith(text)
					? { ...plainUserMessage, pasted: prompt.pasted }
					: plainUserMessage
			// When the person sent it, and how long after their last message: written once,
			// with the message. Only their own words carry it, never a peer, a notice or a goal round.
			const timeNote =
				prompt.kind === 'human' && !shellRecord
					? messageTimeNote({
							now: plainUserMessage.timestamp ?? Date.now(),
							previous: previousSentAt(historyBeforeTurn),
						})
					: undefined
			const userMessage: Message = timeNote ? { ...pastedMessage, timeNote } : pastedMessage
			// What `!` commands printed since the last message goes in ahead of this one.
			// The person's message only: a wake, a peer's mail or a goal round leaves them waiting.
			const carriedShellRecords =
				prompt.kind === 'human' && !prompt.automatic ? takeShellRecords() : []
			if (prompt.kind === 'human' && prompt.automatic) leaveShellRecordsWaiting()
			const shellMessages = carriedShellRecords.map((record) =>
				createUserMessage(record.text, undefined, OPERATOR_SHELL_SOURCE),
			)
			const priorForSdk: Message[] = [
				...historyBeforeTurn,
				// What the cut reply's calls answered before it could write their messages.
				...(continued?.results ?? []),
				...shellMessages,
				userMessage,
				...(fileMessage ? [fileMessage] : []),
			]
			const closeStoppedReply = async (): Promise<void> => {
				const sessions = sessionsRef.current
				const scope = scopeRef.current
				if (!sessions || !scope || !conversationMaterializedRef.current || !session?.abandonTurn)
					return
				const providerPause = await closableProviderPause(sessions, scope.sessionId)
				const unanswered = providerPause
					? undefined
					: (await scheduleRef.current?.isParked())
						? undefined
						: await unansweredReviewPark(sessions, scope.sessionId)
				const stopped = providerPause ?? unanswered
				if (!stopped) return
				// Its unknown usage stays on the ledger; the failed message stays in
				// what the provider is shown, as in the desktop app.
				await session.abandonTurn(
					stopped.turnId as TurnId,
					unanswered
						? 'The session ended while the questions about its tool calls were open; the operator went on with a new message.'
						: 'The operator went on with a new message instead of retrying.',
				)
				setHandoffPark(null)
			}
			// Reserved before the turn begins, so everything that refers to this
			// turn — its goal-round authority above all — names it from the start.
			const turnId = prompt.kind === 'resume' ? prompt.turnId : generateTurnId()
			let userEchoId: string | undefined
			let userEchoTagId: string | undefined
			// The composer triggers the operator armed for this message, checked
			// again now: the mode or the session may have changed while it waited
			// in the queue. None of them changes the operator's words.
			// A reply that goes on keeps what was armed for its message, while this program ran it.
			const armed = armedTriggersRef.current
			const requestedTriggers =
				prompt.kind === 'human'
					? (prompt.triggers ?? [])
					: goesOn !== undefined && armed?.turnId === goesOn
						? armed.triggers
						: []
			const triggerContext = triggerContextNow()
			const turnTriggers = requestedTriggers.filter(
				(id) => triggerUnavailable(id, triggerContext) === undefined,
			)
			const pinnedEffort = triggerEffort(turnTriggers, session.reasoningEffortLevels)
			armedTriggersRef.current = { turnId, triggers: requestedTriggers }

			if (prompt.kind === 'resume') {
				// What was said before it stopped is already in the conversation.
			} else if (prompt.kind === 'peer') {
				pushSystem('notice', peerMailLabel(prompt.mail))
			} else if (prompt.kind === 'notice') {
				// The closing line for what ended is already in the conversation; the
				// model's report is what follows it. Nothing is added here.
			} else if (prompt.kind === 'human' && prompt.shell) {
				// The operator's `!` row and its output are already on screen.
			} else if (goalRound) {
				pushSystem(
					'notice',
					goalRoundHeadline(goalRound.round, {
						...(goalRound.tokensUsed !== undefined ? { tokens: goalRound.tokensUsed } : {}),
						...(goalRound.costUsd !== undefined ? { costUsd: goalRound.costUsd } : {}),
					}),
					{ continuation: goalRound.objective },
				)
			} else {
				userEchoId = pushMessage(
					'user',
					// What the operator typed: a command that composes the model's
					// message shows the command, not the rewrite.
					prompt.kind === 'human'
						? (prompt.recallText ?? chipPastedRanges(text, prompt.pasted))
						: text,
					false,
					undefined,
					undefined,
					undefined,
					humanPromptMeta(attached.length),
					undefined,
					undefined,
					undefined,
					undefined,
					undefined,
					attachmentRowsFor(
						prompt.kind === 'human' ? (prompt.recallText ?? text) : text,
						attachments,
					),
				)
				const tagLine = transcriptTagLine(turnTriggers, {
					effort: pinnedEffort,
					steered: false,
				})
				if (tagLine) userEchoTagId = pushSystem('notice', tagLine)
				for (const note of [...(filesExpanded.notes ?? []), ...(mentioned?.notes ?? [])])
					pushSystem('warning', note)
				for (const id of requestedTriggers) {
					const reason = triggerUnavailable(id, triggerContext)
					if (reason) pushSystem('notice', notAppliedLine([triggerDefinition(id).label], reason))
				}
			}
			// A plan is scoped to the request it was made for. Cleared here, at
			// the start of the next one, rather than when the previous turn
			// ended: a finished list stays on screen until the operator moves on,
			// which is the moment it has told them everything it can. A reply that goes on is
			// the same request still.
			if (goesOn === undefined) {
				setTasks([])
				tasksRef.current = []
			}
			// The model interleaves text → tool → text across iterations; `applyEvent`
			// renders each one in order.
			clearReplyLive()
			discardThinking()
			const st: StreamState = {
				assistantId: null,
				startedAt: Date.now(),
				pausedAtStart: pauseClockRef.current.total(Date.now()),
				text: '',
				conversationMessages: undefined,
				pending: '',
				completed: false,
				outcome: null,
				sessionId: destination,
				notification: null,
				...(prompt.kind === 'resume' ? { droppedNotice: prompt.cutReply } : {}),
				...((prompt.kind === 'human' && !shellRecord) || goesOn !== undefined
					? {
							learning: createTurnActivity(),
							// What was asked: what was typed now, or what the reply going on answers.
							request:
								goesOn === undefined
									? prompt.text
									: (historyBeforeTurn.map(wordsOf).filter(Boolean).at(-1) ?? ''),
							...(prompt.kind === 'human' && prompt.skillFlow ? { skillFlow: true } : {}),
							startedInPlanMode: permissionModeRef.current === 'plan',
						}
					: {}),
				followUps: turnTriggers.filter((id) => triggerDefinition(id).scope === 'after-turn'),
				contextTexts: triggerContextTexts(turnTriggers),
			}
			liveStreamRef.current = st
			// What the reply going on answers: a token target set there holds for the rest of it.
			let answered: Message | undefined
			if (goesOn !== undefined && turnSessions && destination) {
				const read = await readConversationRecords(turnSessions, destination, 'tolerant').catch(
					() => undefined,
				)
				answered = read
					? await (await import('./unfinished-reply.js')).askedOf(
							turnSessions,
							destination,
							read.records,
							goesOn,
						)
					: undefined
				// A cut reply's time was read before it was closed: the closing record is written now.
				st.workedBeforeMs = continued?.ranMs ?? (read ? ranMs(read.records, goesOn) : 0)
			}
			// A skill activated with /skills <name> stays in the prompt of every
			// later conversation too; a turn run under one already used a skill.
			if (st.learning && activeSkills.length > 0) st.learning.skillUsed = true
			const ac = prompt.kind === 'resume' ? prompt.controller : new AbortController()
			const turnToken = prompt.kind === 'resume' ? prompt.token : {}
			let abnormalTerminal:
				| {
						token: object
						continuationEpoch: number
						outcome: QueuePauseOutcome
				  }
				| undefined
			const markNonGoalAbnormal = () => {
				const outcome = st.queuePauseOutcome ?? st.outcome
				if (
					prompt.kind === 'goal' ||
					abnormalTerminal !== undefined ||
					(outcome !== 'failed' && outcome !== 'stopped' && outcome !== 'paused')
				)
					return
				abnormalTerminal = {
					token: turnToken,
					continuationEpoch: roundQueueRef.current.epoch(),
					outcome,
				}
			}
			abortRef.current = ac
			replyCutOffRef.current = false
			movedAsideRef.current.clear()
			refusalEndedTurnRef.current = false
			checkStoppedTurnRef.current = false
			callsNotRunRef.current = 0
			activeTurnTokenRef.current = turnToken
			takeBackRef.current =
				userEchoId !== undefined && prompt.kind === 'human' && isRecallableHumanPrompt(prompt)
					? {
							token: turnToken,
							rowIds: userEchoTagId !== undefined ? [userEchoId, userEchoTagId] : [userEchoId],
							prompt,
							answered: false,
						}
					: null
			// Where this turn will be saved, and which transcript its rows belong
			// to. Both fixed HERE, at the one moment they are knowable.
			//
			// `/resume` can land between this line and the `finally` below, and
			// `abort()` returns long before the loop unwinds — so after a mid-turn
			// switch the finally ALWAYS runs on the far side of it. Reading
			// `scopeRef.current` down there wrote this turn into whichever
			// conversation happened to be open when it finished, and that record
			// outlives the process. A string captured now cannot be reassigned by
			// anyone.
			const turnGeneration = conversationGenRef.current
			unsettledTurnGenerationsRef.current.set(turnToken, turnGeneration)
			const stillHere = (): boolean => conversationGenRef.current === turnGeneration
			const requestModelSwitch = async (
				request: ModelSwitchRequest,
				requestSignal?: AbortSignal,
			): Promise<ModelSwitchOutcome> => {
				if (
					!currentProvider ||
					!stillHere() ||
					ac.signal.aborted ||
					requestSignal?.aborted ||
					appLifetime.signal.aborted ||
					activeTurnTokenRef.current !== turnToken ||
					previousSessionRef.current !== session
				) {
					return {
						kind: 'rejected',
						reason: 'The requesting turn is no longer active.',
					}
				}
				const accepted = pendingModelSwitchRef.current
				if (
					accepted?.turnToken === turnToken &&
					!accepted.signal.aborted &&
					accepted.selection?.model === request.model.trim() &&
					(!request.provider || accepted.selection.id === request.provider.trim())
				) {
					return { kind: 'pending', selection: accepted.selection }
				}
				// A later request supersedes an earlier lookup even if its model list
				// resolves first. Cancellation never changes the active provider.
				cancelPendingModelSwitch()
				const controller = new AbortController()
				const pending: PendingModelSwitch = {
					turnToken,
					generation: turnGeneration,
					sessionId: scopeRef.current?.sessionId,
					ownerSession: session,
					controller,
					// A tool's lifetime can end before the turn. Once accepted, the
					// switch belongs to the turn and host, not that completed tool call.
					signal: AbortSignal.any([ac.signal, appLifetime.signal, controller.signal]),
				}
				pendingModelSwitchRef.current = pending
				setModelSwitchVersion((version) => version + 1)
				try {
					const result = await resolveModelSwitch(request, {
						currentProvider,
						detected,
						describeModels: describeProviderModels,
						signal: requestSignal
							? AbortSignal.any([pending.signal, requestSignal])
							: pending.signal,
					})
					if (
						pendingModelSwitchRef.current !== pending ||
						pending.signal.aborted ||
						requestSignal?.aborted ||
						!stillHere() ||
						activeTurnTokenRef.current !== turnToken
					) {
						return {
							kind: 'rejected',
							reason: 'The model switch was cancelled or superseded.',
						}
					}
					if (result.kind === 'rejected') return result
					pending.selection = result.selection
					return { kind: 'pending', selection: result.selection }
				} catch (error) {
					return {
						kind: 'rejected',
						reason: pending.signal.aborted
							? 'The model switch was cancelled.'
							: explainFailure(error, 'Could not resolve the requested model.'),
					}
				} finally {
					if (!pending.selection && pendingModelSwitchRef.current === pending) {
						cancelPendingModelSwitch()
					}
				}
			}
			let inboxOpen = true
			const inboxEntries: LiveInput[] = []
			// Records that went in during the reply, with the messages they went ahead of.
			const drainedShellRecords: ShellRecord[] = []
			// When each message sent during the reply was accepted, as a shell record id.
			const inboxSentAt = new WeakMap<LiveInput, string>()
			const inputWaiters = new Set<() => void>()
			const operatorWaiters = new Set<() => void>()
			const inbox: ActiveTurnInbox = {
				notify() {
					for (const wake of [...inputWaiters]) wake()
				},
				accept(input): boolean {
					if (
						!inboxOpen ||
						ac.signal.aborted ||
						!stillHere() ||
						activeTurnTokenRef.current !== turnToken ||
						activeTurnInboxRef.current !== inbox
					)
						return false
					inboxSentAt.set(input, newShellRecordId())
					inboxEntries.push(input)
					setPendingSteers([...inboxEntries])
					for (const wake of [...inputWaiters]) wake()
					for (const wake of [...operatorWaiters]) wake()
					return true
				},
				waitForOperator(signal): Promise<void> {
					if (signal.aborted) return Promise.reject(signal.reason)
					if (inboxOpen && inboxEntries.length > 0) return Promise.resolve()
					return new Promise((resolve, reject) => {
						const cleanup = () => {
							operatorWaiters.delete(wake)
							signal.removeEventListener('abort', abort)
						}
						const wake = () => {
							cleanup()
							resolve()
						}
						const abort = () => {
							cleanup()
							reject(signal.reason)
						}
						operatorWaiters.add(wake)
						signal.addEventListener('abort', abort, { once: true })
					})
				},
				waitForInbound(signal): Promise<void> {
					if (signal.aborted) return Promise.reject(signal.reason)
					if (
						!inboxOpen ||
						inboxEntries.length > 0 ||
						wakeLedgerRef.current.hasUnsnapshottedDirectChild(wakeSnapshot) ||
						(peersRef.current?.enabled && peersRef.current.pending > 0)
					)
						return Promise.resolve()
					return new Promise((resolve, reject) => {
						const cleanup = () => {
							inputWaiters.delete(wake)
							signal.removeEventListener('abort', abort)
						}
						const wake = () => {
							cleanup()
							resolve()
						}
						const abort = () => {
							cleanup()
							reject(signal.reason)
						}
						inputWaiters.add(wake)
						signal.addEventListener('abort', abort, { once: true })
					})
				},
				drain(): Message[] {
					if (
						!inboxOpen ||
						ac.signal.aborted ||
						activeTurnTokenRef.current !== turnToken ||
						activeTurnInboxRef.current !== inbox ||
						inboxEntries.length === 0
					)
						return []
					const delivered = inboxEntries.splice(0, inboxEntries.length)
					// What `!` commands printed goes in ahead of the message the person sent next
					// after each of them ended. Taken only here, so a message taken back or held
					// leaves the records waiting.
					const messages = delivered.flatMap((input) => [
						...(input.prompt.automatic
							? []
							: takeShellRecords(inboxSentAt.get(input)).map((record) => {
									drainedShellRecords.push(record)
									return createUserMessage(record.text, undefined, OPERATOR_SHELL_SOURCE)
								})),
						input.message,
					])
					if (delivered.some((input) => input.prompt.automatic)) leaveShellRecordsWaiting()
					// This callback runs at the kernel's provider-valid boundary: every
					// delta from the prior answer has already crossed the event stream.
					// Commit the user rows here, not at keypress time, so the transcript
					// cannot place a steer inside an assistant message that is still live.
					if (stillHere()) {
						flushStream(st)
						if (st.assistantId) {
							finalizeMessage(st.assistantId)
							st.assistantId = null
						}
						for (const input of delivered) {
							pushMessage(
								'user',
								input.prompt.recallText ?? input.prompt.text,
								false,
								undefined,
								undefined,
								undefined,
								humanPromptMeta(input.attachedFiles),
								undefined,
								undefined,
								undefined,
								undefined,
								undefined,
								attachmentRowsFor(
									input.prompt.recallText ?? input.prompt.text,
									input.prompt.attachments,
								),
							)
						}
						setPendingSteers([])
					}
					return messages
				},
				withdraw(): readonly LiveInput[] {
					if (!inboxOpen || ac.signal.aborted || activeTurnInboxRef.current !== inbox) return []
					const taken = inboxEntries.filter((input) => isRecallableHumanPrompt(input.prompt))
					if (taken.length === 0) return []
					for (const input of taken) inboxEntries.splice(inboxEntries.indexOf(input), 1)
					setPendingSteers([...inboxEntries])
					return taken
				},
				close(): readonly LiveInput[] {
					inboxOpen = false
					for (const wake of [...inputWaiters]) wake()
					return inboxEntries.splice(0, inboxEntries.length)
				},
			}
			activeTurnInboxRef.current = inbox
			// Materialization mutates a ref without a render. Publish after its
			// admission barrier so discovery cannot retain the transient refusal.
			peersRef.current?.publish()
			const turnPermissionMode = permissionModeRef.current
			const workflowGeneration = conversationGenRef.current
			const workflowSessionId = scopeRef.current?.sessionId
			const workflowOwns = (): boolean =>
				!appLifetime.signal.aborted &&
				previousSessionRef.current === session &&
				conversationGenRef.current === workflowGeneration &&
				scopeRef.current?.sessionId === workflowSessionId
			const turnReasoningEffort = reasoningEffortRef.current
			const turnHypermode = hypermodeRef.current
			const turnFast = fastModeRef.current
			// A continued reply keeps what is left of its own limits.
			const turnLimits =
				continued?.limits ?? resolveTurnGuards(ctxRef.current.limits, turnLimitsOverrideRef.current)
			// Always carry the guarded callback. `auto` and `strict` decide before
			// calling it in makeResumeHandler; retaining it is what lets a session
			// launched with --dangerously-skip-permissions later return to prompt mode truthfully.
			const askPermission = turnPermission(stillHere, ac.signal)
			// A goal round is a turn of a durable conversation: its round is recorded
			// on the turn (`origin.kind: 'goal-round'`), and a conversation that is
			// not in a log has nowhere to record it.
			const admitted = goalRound === undefined || Boolean(turnSessions && destination)
			if (!admitted && goalRound) {
				goalActivation.disarm(goalRound.sessionId, goalRound)
				wakeGoalDriver()
				pushMessage(
					'system',
					`Goal round ${goalRound.round} was not started because this conversation is not durable. Automatic continuation is disarmed; /goal resume retries explicitly.`,
				)
			}
			// Until the session has the messages, nothing can have recorded them.
			let handedToSession = false
			let wakeSnapshot: WakeSnapshot = EMPTY_WAKE_SNAPSHOT
			let monitorSnapshot: {
				readonly ids: readonly string[]
				readonly text?: string
			} = {
				ids: [],
			}
			try {
				// Setup above awaited. A conversation switch can happen meanwhile and
				// move the mutable SessionScope captured by `createAgentSession`. Re-admit
				// the turn here, immediately before the generator exists, or an
				// abandoned prompt can begin its reserved turn under the new
				// conversation.
				if (
					admitted &&
					!ac.signal.aborted &&
					stillHere() &&
					activeTurnTokenRef.current === turnToken &&
					(!goalRound ||
						(destination === goalRound.sessionId &&
							goalActivation.isArmed(goalRound.sessionId, goalRound)))
				) {
					// Keep these notices pending until a completed send commits them.
					// An early throw or abort never proves the model received context.
					// A scheduled run is handed none of this screen's news, so none is marked told.
					const jobs = prompt.kind === 'resume' && prompt.scheduled !== undefined
					if (!jobs) {
						wakeSnapshot = wakeLedgerRef.current.snapshot(session)
						monitorSnapshot = snapshotMonitorNotices()
					}
					const operatorShellSnapshot = jobs ? undefined : drainOperatorShell()
					// "Press Enter to try again, or type a new message": a reply that
					// stopped on a provider failure waits for no person, so the new
					// message closes it and runs on the model chosen now, whichever
					// model began it. A pause that waits for a decision or a handoff
					// is left alone and still refuses the message.
					// A continued reply's turn is already closed, and no other one is to be.
					if (!continued && prompt.kind !== 'resume') await closeStoppedReply()
					if (goesOn !== undefined && destination)
						recapTurnRef.current = { sessionId: destination, turnId }
					if (prompt.kind === 'human' && destination) {
						recapTurnRef.current = { sessionId: destination, turnId }
						// The name comes from what the person typed; a paste only names the
						// conversation when it is all there is. A `!` command's record names
						// nothing: its tags are not the person's words.
						if (!shellRecord && !planHandover) {
							const ownWords = blankRanges(promptText, prompt.pasted)
							startGeneratedTitle(
								session.sideModel,
								destination,
								turnId,
								ownWords.trim() ? ownWords : promptText,
							)
						}
					}
					// A reply that goes on keeps what was typed for it: a token target set there.
					const askedBefore =
						goesOn === undefined
							? undefined
							: (answered ??
								historyBeforeTurn
									.filter((message) => message.role === 'user' && message.source === undefined)
									.at(-1))
					const typedInput =
						askedBefore?.role === 'user'
							? typedInputOf({
									kind: 'human',
									text: typedTextOf(askedBefore.content).text,
									...(askedBefore.pasted ? { pasted: askedBefore.pasted } : {}),
								})
							: planHandover || prompt.kind === 'resume'
								? undefined
								: typedInputOf(prompt)
					// What the session is handed for a reply, new or going on from a saved step.
					const replyOptions = (): SendOptions => ({
						signal: ac.signal,
						onTurnRecord: (recorded) => {
							st.recorded = recorded
							if (recorded) settleShellRecords(carriedShellRecords)
						},
						// A conversation resumed after its prompt cache expired is
						// re-read at full price anyway: old results can go now.
						...(() => {
							const stale = session.clearStaleResultsAfterIdle
								? idleCompaction.compactor.staleResultsRequest()
								: undefined
							return stale ? { clearStaleToolResults: stale } : {}
						})(),
						// A redrawing screen can take back a reply a dropped connection cut short.
						restartableOutput: true,
						connectionWait: TERMINAL_CONNECTION_WAIT,
						permissionMode: turnPermissionMode,
						// Read at every decision: the operator may change the mode
						// while this turn runs, and the change governs what follows.
						currentPermissionMode: () => permissionModeRef.current,
						onAutoModeLimit: handleAutoModeLimit,
						// A trigger that pins the highest effort does so for this
						// turn only; the session's own setting is untouched.
						...((pinnedEffort ?? turnReasoningEffort) !== undefined
							? { effort: pinnedEffort ?? turnReasoningEffort }
							: {}),
						...(turnHypermode ? { hypermode: true } : {}),
						...(turnFast ? { speed: turnFast } : {}),
						// A model picked with /model while this turn runs: read before every
						// request, so the next request of the loop uses it.
						liveModel: () => {
							const pick = liveModelPickRef.current
							return pick && pick.session === previousSessionRef.current ? pick.model : undefined
						},
						...(ctxRef.current.refusalFallback
							? { refusalFallback: ctxRef.current.refusalFallback }
							: {}),
						...(turnTriggers.includes('workflow') ? { workflow: true } : {}),
						...(turnTriggers.includes('workflow') || turnTriggers.includes('hypermode')
							? { workflowGuidance: true }
							: {}),
						// Read at every iteration, so an after-turn trigger a steer
						// binds to this turn is said from the next one on.
						hostContext: () =>
							[
								...(st.contextTexts ?? []),
								// The role another machine or the person set: request-only context on every request,
								// so a resume or a compaction cannot lose it and the first request of a turn has it.
								peersRef.current?.roleContext(),
								wakeSnapshot.idleJobs.text,
								monitorSnapshot.text,
								describePendingWorkflowNotices(wakeSnapshot.workflows),
								operatorShellSnapshot,
								...[...wakeSnapshot.directChild.values()].map((notice) => notice.context),
								...wakeSnapshot.childMessages.values(),
							].filter((part): part is string => Boolean(part)),
						// The mode above decides whether this callback is consulted.
						onPermission: askPermission,
						// The terminal asks about one call at a time while the batch runs.
						...(perCallReviewRef.current ? { perCallReview: perCallReviewRef.current.config } : {}),
						// A workflow this turn starts outlives it, so its agents cannot borrow
						// `askPermission`, which belongs to this turn. They ask through the
						// conversation instead, for as long as it is the one on screen.
						workflowReview: {
							onPermission: async (request) => {
								if (!workflowOwns()) {
									return {
										kind: 'reject',
										feedback: 'The owning conversation changed.',
									}
								}
								const decision = await onPermission(request)
								// An agent can ask while no turn runs; nothing else would put the
								// input back once the operator has answered.
								if (workflowOwns() && !abortRef.current && !permissionResolveRef.current) {
									setState('idle')
								}
								return decision
							},
							currentPermissionMode: () => permissionModeRef.current,
						},
						onQuestion: askQuestion,
						onPlanExit: (request, signal) => askPlanApproval(turnId, request, signal),
						onPlanEnter: enterPlanFromTool,
						bypassAvailable: () => bypassAvailableRef.current,
						onModelSwitch: requestModelSwitch,
						inboundMessages: () => {
							const operatorMessages = inbox.drain()
							if (ac.signal.aborted || !stillHere()) return operatorMessages
							const mail = peersRef.current?.take(turnGeneration) ?? []
							const { childNotices, workflowEnds, childMessages } =
								wakeLedgerRef.current.takeInTurn(wakeSnapshot)
							markOrphanNoticesDelivered(workflowEnds.map(([id]) => id))
							if (childNotices.length) {
								flushStream(st)
								if (st.assistantId) {
									finalizeMessage(st.assistantId)
									st.assistantId = null
								}
								// What the person typed to an agent is in that agent's transcript, so
								// main prints nothing for it; the model still gets the note.
								wakeLedgerRef.current.dropDirectChild(childNotices.map(([id]) => id))
							}
							if (mail.length) {
								// An idle wake may already be queued behind operator admission.
								// Once this turn drains it, its queue row is no longer pending.
								const deliveredIds = new Set(mail.map((item) => item.id))
								replaceQueued(
									roundQueueRef.current
										.items()
										.filter((item) => item.kind !== 'peer' || !deliveredIds.has(item.mail.id)),
								)
								flushStream(st)
								if (st.assistantId) {
									finalizeMessage(st.assistantId)
									st.assistantId = null
								}
								for (const item of mail) pushSystem('notice', peerMailLabel(item))
							}
							return [
								...operatorMessages,
								...mail.map(peerMailMessage),
								...childNotices.map(([, notice]) =>
									createRuntimeContextMessage(notice.context, notice.kind),
								),
								...workflowEnds.map(([, text]) =>
									createRuntimeContextMessage(text, 'task-completion'),
								),
								...childMessages.map(([, text]) =>
									createRuntimeContextMessage(text, 'task-completion'),
								),
							]
						},
						waitForInbound: (signal) => inbox.waitForInbound(signal),
						waitForOperator: (signal) => inbox.waitForOperator(signal),
						onJobNoticeDelivered: (ids) => {
							wakeLedgerRef.current.jobNoticesDelivered(session, ids)
						},
						extraSystem: composeSkillsPrompt(activeSkills) || undefined,
						onConversationMessages: (messages) => {
							// State-only: opaque reasoning/signatures must reach the next
							// provider and durable store without becoming transcript text.
							st.conversationMessages = messages
						},
					})
					const sendOnce = (prior: readonly Message[]) => {
						handedToSession = true
						return session.send(prior, {
							...replyOptions(),
							turnId,
							origin: {
								protocol: 'cli',
								kind: goalRound ? 'goal-round' : 'prompt',
							},
							// Only the person's own words can set a token target.
							...(typedInput !== undefined ? { typedInput } : {}),
							limits: turnLimits,
							// The TUI never resumes a turn whose process is gone; the next
							// prompt closes it. A paused turn is never closed this way.
							// A continuation closed the one it goes on from, and closes no other.
							abandonInterrupted: !continued,
							...(goalRound ? { goalRound } : {}),
						})
					}
					const resumeOnce = (resumed: ResumePrompt) => {
						handedToSession = true
						const { signal, onTurnRecord, onConversationMessages, ...screen } = replyOptions()
						const { jobMode, ...job } = resumed.scheduled ?? { jobMode: undefined }
						const { restartableOutput, connectionWait } = screen
						const extraSystem = screen.extraSystem
						return session.resumePaused({
							// A scheduled run goes on under its job's rules, mode and model.
							...(resumed.scheduled
								? {
										restartableOutput,
										connectionWait,
										...(extraSystem ? { extraSystem } : {}),
										...job,
										// The operator's stricter mode holds it, read at every decision.
										currentPermissionMode: () =>
											scheduledMode(permissionModeRef.current, jobMode as PermissionMode),
									}
								: screen),
							turnId: resumed.turnId,
							signal,
							...(typedInput !== undefined ? { typedInput } : {}),
							onTurnRecord,
							onConversationMessages,
							...(resumed.note
								? {
										systemNote: [resumed.scheduled?.systemNote, resumed.note]
											.filter(Boolean)
											.join('\n\n'),
									}
								: {}),
						})
					}
					for await (const event of prompt.kind === 'resume'
						? resumeOnce(prompt)
						: sendWithRebuiltHistory(sendOnce, {
								history: historyBeforeTurn,
								tail: priorForSdk.slice(historyBeforeTurn.length),
								rebuild: async () => {
									const sessions = sessionsRef.current
									const scope = scopeRef.current
									if (!sessions || !scope || !conversationMaterializedRef.current) return undefined
									const fresh = await loadConversation(sessions, scope.sessionId)
									modelHistoryRef.current = fresh
									return fresh
								},
							})) {
						if (prompt.kind === 'resume') prompt.onEvent(event)
						// A turn the operator has left is consumed but not rendered: no row
						// from it lands in a transcript it has nothing to do with, and its
						// text keeps accumulating so that what gets saved does not depend
						// on exactly when the switch happened.
						//
						// How much arrives after the switch is a property of the SESSION,
						// not of this loop. The built-in one checks the signal at the top of
						// each iteration and returns after a single `error: aborted`, so in
						// practice very little does. The accumulation is here so a session
						// that notices later — a different implementation, a generator
						// parked in a tool call — still saves a whole reply rather than one
						// truncated at the moment the operator happened to leave.
						// The conversation already had a reply: nothing was begun.
						if (event.kind === 'error' && event.turnInProgress) st.refused = true
						if (stillHere()) {
							applyEvent(event, st)
							markNonGoalAbnormal()
							// The model that declined is replaced for the conversation, not
							// only for this turn, once the model that took over has answered:
							// the switch is published when the turn settles, like one the
							// model asked for, and `/model` undoes it.
							if (event.kind === 'done' && st.answeredFallbackModel && currentProvider) {
								const model = st.answeredFallbackModel
								st.answeredFallbackModel = undefined
								const held = deferredModelRef.current
								// Under Auto every message is routed again, so nothing is pinned. A
								// pick made after the refusal wins over the automatic switch, so
								// the switch is not applied first.
								const pin = !autoActiveRef.current && !(held && held.beforeRefusal !== true)
								if (pin) {
									if (held?.quiet === true && held.model) {
										// Picked before the refusal and used live: that model is the
										// one that just declined. Keep the one that answered.
										deferredModelRef.current = null
										liveModelPickRef.current = null
										pushMessage(
											'system',
											`${held.model} declined this message, so ${model} stays selected.`,
										)
									}
									const switched = await requestModelSwitch({ model, provider: currentProvider })
									if (switched.kind === 'rejected') {
										pushMessage(
											'system',
											`${model} answered this message but could not be kept as the selected model.`,
										)
									}
								}
							}
						} else if (event.kind === 'delta') {
							if (event.messageId && event.messageId !== st.sourceMessageId) {
								st.paragraphDue = true
								st.sourceMessageId = event.messageId
							}
							if (st.paragraphDue && event.text.trim()) {
								st.text = joinText(st.text, event.text)
								st.paragraphDue = false
							} else st.text += event.text
						} else if (event.kind === 'done' && event.text !== undefined) st.text = event.text
					}
				} else {
					st.outcome = 'cancelled'
				}
			} catch (err) {
				// Reported only where it means something. In the conversation the
				// operator has moved on from, this row would be the same misplacement
				// the generation exists to stop — and it would be the more confusing
				// half of it, because an abort reads as an error.
				if (stillHere()) {
					if (!ac.signal.aborted) {
						st.outcome = 'failed'
						st.notification = { kind: 'turn-settled', outcome: 'failed' }
						markNonGoalAbnormal()
					}
					// Flushed first: this path does not go through `applyEvent`, so
					// without it the partial answer the model had produced before
					// the failure would be discarded along with the turn.
					flushStream(st)
					if (st.assistantId) finalizeMessage(st.assistantId)
					pushSystem(
						'error',
						explainFailure(
							err,
							prompt.kind === 'resume' ? 'Couldn’t continue this reply.' : 'That reply failed.',
						),
					)
				}
			} finally {
				refusalFallbackActiveRef.current = false
				// The turn is over: a run of reads and searches in progress settles.
				readSearchGroup.close()
				if (st.completed && stillHere())
					markOrphanNoticesDelivered([...wakeSnapshot.workflows.keys()])
				if (st.completed && monitorSnapshot.ids.length > 0) {
					// Carried by this turn: never offered again.
					session?.monitors?.acknowledge(monitorSnapshot.ids)
				}
				// What this turn carried is told now, and only now.
				if (st.completed) wakeLedgerRef.current.commit(wakeSnapshot, session, stillHere())
				const undeliveredLiveInput = inbox.close()
				const ownsInbox = activeTurnInboxRef.current === inbox
				if (ownsInbox) {
					activeTurnInboxRef.current = null
					setPendingSteers([])
				}
				// Prefer the kernel's settled conversation projection: it retains opaque
				// reasoning, citations and complete tool turns that the visible delta
				// stream cannot reconstruct. A fake/legacy session that does not publish
				// one keeps the old text-only shape. The durable record is the session
				// log, which the kernel appended to as the turn ran; this is only the
				// in-memory context the next send starts from.
				const began = admitted && st.refused !== true && st.recorded !== false
				const takenBack = takenBackTurnRef.current === turnToken
				// Records that went nowhere wait for the message after this one. A turn taken
				// back after it was recorded keeps them in the conversation, so they are not
				// held a second time. A failure before the send leaves them unsent too.
				const nothingKept = !began || (takenBack && st.recorded !== true)
				const shellUnsent = nothingKept || !handedToSession
				// A saved step brought no message of its own.
				const fallbackTurn: Message[] =
					began && prompt.kind !== 'resume'
						? [
								...(shellUnsent ? [] : shellMessages),
								userMessage,
								...(fileMessage ? [fileMessage] : []),
							]
						: []
				settleShellRecords(drainedShellRecords)
				if (!shellUnsent) settleShellRecords(carriedShellRecords)
				else {
					keepShellRecords(
						[
							...carriedShellRecords,
							...(nothingKept && prompt.kind === 'human' && prompt.shell
								? [
										{
											id: newShellRecordId(),
											owner: destination ?? undefined,
											generation: turnGeneration,
											text: prompt.text,
										},
									]
								: []),
						],
						true,
					)
				}
				if (st.text.trim().length > 0) fallbackTurn.push(createAssistantMessage(st.text))
				const conversationMessages = began ? st.conversationMessages : undefined
				const nextModelHistory =
					takenBack || !began
						? historyBeforeTurn
						: (conversationMessages ?? [...historyBeforeTurn, ...fallbackTurn])
				if (stillHere()) saveModeIfChanged()
				if (goalRound) {
					// What the turn spent and whether it moved the work, written before
					// the driver looks at the goal again: the stop rules read these.
					const stopped = await recordGoalRound({
						goals: turnSessions?.goals,
						tenantId: turnSessions?.tenantId,
						round: goalRound,
						record: st.turnRecord,
						tokens: st.lastUsage?.totalTokens,
						costUsd: st.lastUsage?.cost.totalCost,
					})
					if (stopped) pushSystem('warning', stopped)
				}
				if (goalRound && (ac.signal.aborted || st.outcome !== 'completed')) {
					goalActivation.disarm(goalRound.sessionId, goalRound)
					wakeGoalDriver()
				}
				// The screen belongs to the conversation on it, which after a
				// `/resume` is no longer this turn's. `interruptTurn` already did this
				// cleanup at the moment it decided to stop; repeating it here would
				// clear the state of whatever has started since.
				if (stillHere()) {
					const ownsTurn = activeTurnTokenRef.current === turnToken
					if (ownsInbox && undeliveredLiveInput.length > 0) {
						replaceQueued(
							mergeUndeliveredLiveInput(roundQueueRef.current.items(), undeliveredLiveInput),
						)
					}
					const shouldPauseQueued =
						ownsTurn &&
						abnormalTerminal?.token === turnToken &&
						abnormalTerminal.continuationEpoch === roundQueueRef.current.epoch()
					if (shouldPauseQueued && abnormalTerminal) {
						setQueuePause({ outcome: abnormalTerminal.outcome })
					}
					modelHistoryRef.current = nextModelHistory
					// A message that was refused, or failed before it was recorded, is the person's to
					// send again, never sent for them. A stop has its own way of handing it back.
					const unsent = st.refused || (st.recorded === false && !ac.signal.aborted)
					if (unsent && prompt.kind !== 'resume' && isRecallableHumanPrompt(prompt)) {
						const box = boxContentRef.current.text
						if (!composerShellRef.current && !box.startsWith('!') && parseSlash(box) === null) {
							returnToBox(prompt)
							pushSystem('notice', 'Your message was not sent. It is back in the box.')
						} else pushSystem('notice', 'Your message was not sent. Up brings it back.')
					}
					if (st.completed && st.text.trim().length > 0) {
						lastCompletedOutputRef.current = {
							text: st.text,
							provenance: 'normal-completion',
						}
					}
					// Unguarded, and it can be: a second turn cannot start in the
					// conversation this one is running in — the composer queues instead
					// — so within one generation this handle is still ours. An
					// `=== ac` comparison here read as prudence and was a check that
					// could not fail, which teaches the next reader that the checks
					// around it are decoration too.
					abortRef.current = null
					if (ownsTurn) activeTurnTokenRef.current = null
					permissionAsksRef.current?.closeOwn({
						kind: 'reject',
						feedback: 'The owning turn ended.',
					})
					// The plan as the turn left it, printed once; a turn that did not touch it prints nothing.
					if (st.planChanged && tasksRef.current.length > 0) {
						writeTaskBlock(st, null, tasksRef.current)
						st.planChanged = undefined
					}
					clearReplyLive()
					setState('idle')
					// The turn is over whether or not it is announced: from here a minute of
					// quiet is what the idle notice measures.
					if (ownsTurn) {
						idleNotifierRef.current?.turnSettled()
						awayRecapRef.current?.turnSettled()
						idleCompaction.compactor.turnSettled()
					}
					if (
						ownsTurn &&
						!ac.signal.aborted &&
						!goalRound &&
						st.notification &&
						(roundQueueRef.current.items().length === 0 || shouldPauseQueued)
					) {
						sendTerminalNotification(
							st.notification,
							st.startedAt !== undefined ? Date.now() - st.startedAt : undefined,
							st.text,
						)
					}
				}
				// The kernel recorded the turn in the session log as it ran; nothing is
				// left to publish once the loop has unwound.
				unsettledTurnGenerationsRef.current.delete(turnToken)
				if (prompt.kind === 'resume') prompt.onSettled(st)
				// Not while a queued message is about to start the next turn: both
				// would claim the log, and the turn does not wait for the lease.
				if (roundQueueRef.current.items().length === 0) {
					void flushGeneratedTitle()
					void flushPullRequestLinks()
				}
				if (roundQueueRef.current.items().length > 0)
					setQueueSettleVersion((version) => version + 1)
				const pending = pendingModelSwitchRef.current
				if (pending?.turnToken === turnToken && pending.selection) {
					const selection = pending.selection
					const ownsSwitch = () =>
						pendingModelSwitchRef.current === pending &&
						conversationGenRef.current === pending.generation &&
						scopeRef.current?.sessionId === pending.sessionId &&
						previousSessionRef.current === pending.ownerSession &&
						!pending.signal.aborted
					const beforePublish = () => {
						if (
							!ownsSwitch() ||
							conversationMutationRef.current ||
							hasUnsettledTurn(pending.generation) ||
							abortRef.current ||
							compactingRef.current ||
							exportingRef.current
						) {
							throw new Error(
								'The active conversation changed before the model switch could complete.',
							)
						}
						if (
							pending.ownerSession.subagents
								?.getSnapshot()
								.some(
									(agent) =>
										agent.status === 'starting' ||
										agent.status === 'queued' ||
										agent.status === 'working',
								)
						) {
							throw new Error(
								'Delegated agents are still active. Wait for them to finish before switching models.',
							)
						}
						if (pending.ownerSession.jobs?.().some((job) => job.status === 'running')) {
							throw new Error(
								'Background tasks are still running. Wait for them to finish before switching models.',
							)
						}
					}
					try {
						await persistenceTailRef.current
						beforePublish()
						const allowed = await askModelSwitchHooks(
							pending.ownerSession,
							selection,
							'tool',
							null,
							pending.signal,
						)
						if (allowed) {
							const left = {
								provider: pending.ownerSession.providerId,
								model: pending.ownerSession.modelSummary,
							}
							await hydrateSession(
								selectPrimaryProvider(savedPrefsRef.current, selection),
								detected,
								{
									signal: pending.signal,
									persistSelection: false,
									beforePublish,
								},
							)
							if (
								pendingModelSwitchRef.current === pending &&
								!pending.signal.aborted &&
								previousSessionRef.current !== pending.ownerSession
							) {
								announceModelSwitch(left, selection, 'tool', null)
								pushMessage(
									'system',
									`Set model to ${selection.model} for this conversation`,
									false,
									'⎿',
								)
							}
						}
					} catch (error) {
						if (ownsSwitch()) {
							pushMessage(
								'system',
								`${explainFailure(error, 'Could not switch the model.')} The current model is unchanged.`,
							)
						}
					} finally {
						if (pendingModelSwitchRef.current === pending) {
							pendingModelSwitchRef.current = null
							setModelSwitchVersion((version) => version + 1)
							wakeGoalDriver()
						}
					}
				}
			}
		},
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

	/**
	 * Ask the `pre_model_switch` hooks of the session being left whether the
	 * model may change. A refusal, or an `ask` the person turns down, leaves the
	 * model as it is and says so; the answer is whether to go on.
	 */
	const askModelSwitchHooks = useCallback(
		async (
			owner: AgentSession,
			to: { readonly id: string; readonly model: string },
			source: PluginModelSwitchInfo['source'],
			requested: string | null,
			signal?: AbortSignal,
		): Promise<boolean> => {
			const hooks = owner.lifecycleHooks
			if (!hooks) return true
			const info: PluginModelSwitchInfo = {
				fromModel: modelSwitchLabel(owner.providerId, owner.modelSummary),
				toModel: modelSwitchLabel(to.id, to.model),
				requestedModel: requested,
				source,
			}
			const verdict = await hooks.preModelSwitch(info, signal)
			if (verdict.kind === 'allow') return true
			if (verdict.kind === 'deny') {
				pushMessage(
					'system',
					`A hook stopped the switch to ${modelSwitchWords(to)}: ${verdict.reason} The current model is unchanged.`,
				)
				return false
			}
			if (questionRef.current) {
				pushMessage(
					'system',
					`A hook asks before switching to ${modelSwitchWords(to)}. Answer the open question first; the current model is unchanged.`,
				)
				return false
			}
			const answer = await askQuestion(
				{
					questionId: `model-switch:${to.id}/${to.model}`,
					question: `Switch to ${modelSwitchWords(to)}?${verdict.reason ? ` ${verdict.reason}` : ''}`,
					header: 'A hook asks first',
					options: [
						{
							id: 'yes',
							label: 'Yes, switch',
							description: 'Change the model for this conversation',
						},
						{ id: 'no', label: 'No', description: 'Keep the current model' },
					],
					multiSelect: false,
					allowFreeText: false,
				},
				signal,
			)
			if (answer.kind === 'answer' && answer.selectedOptionIds.includes('yes')) return true
			pushMessage('system', 'The model is unchanged.')
			return false
		},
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

	/**
	 * A model chosen while a reply is being written, or while anything else
	 * holds the conversation, is never refused.
	 *
	 * The request already in flight keeps its model. A model the session's own
	 * provider serves is read before the next request of the same reply (see
	 * `liveModelPickRef`); anything else, a different provider or Auto, needs the
	 * session rebuilt, so it waits for the reply to end and says so. Either way
	 * the session itself is switched at that boundary, so the screen, the saved
	 * choice and the next reply agree with what was told here.
	 */
	const deferModelSelection = useCallback(
		async (
			query: string,
			wantsAuto: boolean,
			source: PluginModelSwitchInfo['source'] = 'command',
		): Promise<void> => {
			if (!session || !currentProvider) return
			if (wantsAuto) {
				deferredModelRef.current = { query, quiet: false }
				pushMessage('system', 'Switching to Auto when this reply finishes.')
				return
			}
			let resolved: Awaited<ReturnType<typeof resolveModelSelectionIntent>>
			try {
				resolved = await resolveModelSelectionIntent(query, {
					currentProvider,
					detected,
					describeModels: describeProviderModels,
					signal: appLifetime.signal,
				})
			} catch (error) {
				if (appLifetime.signal.aborted) return
				pushMessage(
					'system',
					`${explainFailure(error, 'Could not look up that model.')} The current model is unchanged.`,
				)
				return
			}
			if (appLifetime.signal.aborted) return
			if (resolved.kind === 'rejected') {
				pushMessage(
					'system',
					resolved.reason +
						(resolved.choices?.length
							? ` Choices: ${resolved.choices.map((choice) => `${choice.provider}/${choice.model}`).join(', ')}.`
							: ''),
				)
				return
			}
			const { selection } = resolved
			const target = `${selection.id}/${selection.model}`
			if (selection.id === currentProvider && !autoActiveRef.current) {
				if (refusalFallbackActiveRef.current) {
					// The fallback is pinned for the rest of this reply, so the pick
					// cannot be used live; it takes over when the reply finishes.
					deferredModelRef.current = {
						query: target,
						quiet: false,
						model: selection.model,
						beforeRefusal: false,
					}
					pushMessage(
						'system',
						`Switching to ${selection.id} · ${selection.model} when this reply finishes.`,
					)
					return
				}
				if (fastModeRef.current) {
					// Fast mode rides on every request of this reply, and the driver
					// refuses `speed` on a model without it. A pick that cannot keep it
					// takes over when the reply finishes, where the session is rebuilt
					// and fast mode is dropped with the reason.
					const verdict = await fastModeVerdict(selection.id, selection.model, {
						tier: fastModeRef.current,
						advertised: session.speedTiersFor?.(selection.model),
					})
					if (!verdict.ok) {
						deferredModelRef.current = { query: target, quiet: false }
						pushMessage(
							'system',
							`Switching to ${selection.id} · ${selection.model} when this reply finishes. Fast mode ends then: ${verdict.reason}`,
						)
						return
					}
				}
				if (!(await askModelSwitchHooks(session, selection, source, query))) return
				liveModelPickRef.current = { session, model: selection.model }
				deferredModelRef.current = {
					query: target,
					quiet: true,
					model: selection.model,
					beforeRefusal: true,
					hooked: true,
				}
				pushMessage(
					'system',
					`Using ${selection.model} from the next request. The one being answered now keeps its model.`,
				)
				return
			}
			liveModelPickRef.current = null
			deferredModelRef.current = { query: target, quiet: false }
			pushMessage(
				'system',
				`Switching to ${selection.id} · ${selection.model} when this reply finishes.`,
			)
		},
		[appLifetime.signal, currentProvider, detected, pushMessage, session, askModelSwitchHooks],
	)

	const selectModelIntent = useCallback(
		async (
			query: string,
			options: {
				readonly fromPicker?: boolean
				/** The held-back pick being applied now that nothing holds the conversation. */
				readonly atBoundary?: boolean
				/** Already told when the pick was made; say nothing more on success. */
				readonly quiet?: boolean
				/** The `pre_model_switch` hooks answered when the pick was made. */
				readonly hooksAsked?: boolean
			} = {},
		): Promise<void> => {
			const wantsAuto = isAutoQuery(query)
			if (wantsAuto) {
				const refusal = autoRefusal(
					ctxRef.current.routing !== undefined,
					!!palDefinitionRef.current,
				)
				if (refusal) {
					pushMessage('system', refusal)
					return
				}
				if (autoActiveRef.current && !options.fromPicker) {
					pushMessage('system', AUTO_ALREADY_ON)
					return
				}
			}
			if (!session || !currentProvider || (phase !== 'ready' && !options.fromPicker)) {
				pushMessage('system', 'Choose a model with /model once a provider is connected.')
				return
			}
			if (
				!options.atBoundary &&
				(state !== 'idle' ||
					abortRef.current ||
					hasUnsettledTurn() ||
					pendingModelSwitchRef.current ||
					roundQueueRef.current.items().length > 0 ||
					permissionResolveRef.current ||
					compactingRef.current ||
					conversationMutationRef.current ||
					exportingRef.current ||
					goalDriveInFlightRef.current)
			) {
				await deferModelSelection(query, wantsAuto, options.fromPicker ? 'picker' : 'command')
				return
			}
			const wasAuto = autoActiveRef.current
			const left = { provider: session.providerId, model: session.modelSummary }
			const source: PluginModelSwitchInfo['source'] = wantsAuto
				? 'auto'
				: options.fromPicker
					? 'picker'
					: 'command'
			const controller = new AbortController()
			const pending: PendingModelSwitch = {
				turnToken: {},
				generation: conversationGenRef.current,
				sessionId: scopeRef.current?.sessionId,
				ownerSession: session,
				controller,
				signal: AbortSignal.any([appLifetime.signal, controller.signal]),
			}
			pendingModelSwitchRef.current = pending
			setModelSwitchVersion((version) => version + 1)
			const owns = () =>
				pendingModelSwitchRef.current === pending &&
				!pending.signal.aborted &&
				conversationGenRef.current === pending.generation &&
				scopeRef.current?.sessionId === pending.sessionId &&
				previousSessionRef.current === session
			const beforePublish = () => {
				if (
					!owns() ||
					abortRef.current ||
					hasUnsettledTurn() ||
					conversationMutationRef.current ||
					compactingRef.current ||
					exportingRef.current ||
					permissionResolveRef.current ||
					session.jobs?.().some((job) => job.status === 'running') ||
					session.subagents
						?.getSnapshot()
						.some((agent) => ['starting', 'queued', 'working'].includes(agent.status))
				) {
					throw new Error(
						'Active work or the conversation changed before model selection could complete.',
					)
				}
			}
			try {
				beforePublish()
				if (wantsAuto) {
					const prefs = savedPrefsRef.current
					if (!prefs) throw new Error('No model is connected yet.')
					if (
						!options.hooksAsked &&
						!(await askModelSwitchHooks(
							session,
							{ id: 'auto', model: 'auto' },
							source,
							query,
							pending.signal,
						))
					)
						return
					await persistenceTailRef.current
					beforePublish()
					await hydrateSession(prefs, detected, {
						signal: pending.signal,
						persistSelection: false,
						auto: true,
						beforePublish,
					})
					if (
						pendingModelSwitchRef.current === pending &&
						!pending.signal.aborted &&
						previousSessionRef.current !== session
					) {
						announceModelSwitch(left, { id: 'auto', model: 'auto' }, source, query)
						if (!options.quiet) pushMessage('system', AUTO_ON_NOTICE)
					}
					return
				}
				const lookupNoticeId = pushMessage('system', `Looking up ${query} in the model lists…`)
				const resolved = await resolveModelSelectionIntent(query, {
					currentProvider,
					detected,
					describeModels: describeProviderModels,
					signal: pending.signal,
				}).finally(() => {
					// The progress line is superseded by the answer under it.
					setMessages((prev) => prev.filter((message) => message.id !== lookupNoticeId))
				})
				if (!owns()) return
				if (resolved.kind === 'rejected') {
					pushMessage(
						'system',
						resolved.reason +
							(resolved.choices?.length
								? ` Choices: ${resolved.choices.map((choice) => `${choice.provider}/${choice.model}`).join(', ')}.`
								: ''),
					)
					return
				}
				pending.selection = resolved.selection
				if (
					!options.hooksAsked &&
					!(await askModelSwitchHooks(session, resolved.selection, source, query, pending.signal))
				)
					return
				await persistenceTailRef.current
				beforePublish()
				await hydrateSession(
					selectPrimaryProvider(savedPrefsRef.current, resolved.selection),
					detected,
					{
						signal: pending.signal,
						persistSelection: false,
						auto: false,
						beforePublish,
					},
				)
				if (
					pendingModelSwitchRef.current === pending &&
					!pending.signal.aborted &&
					previousSessionRef.current !== session
				) {
					announceModelSwitch(left, resolved.selection, source, query)
					if (!options.quiet)
						pushCommandResult(
							'/model',
							`Set model to ${resolved.selection.model} for this conversation${wasAuto ? `.${AUTO_TURNED_OFF_SUFFIX}` : ''}`,
						)
				}
			} catch (error) {
				// A same-provider pick was already in use for the requests of the reply;
				// the rebuild failing means the session keeps its own model, so the pick
				// must stop applying or the message below would be false.
				if (liveModelPickRef.current?.session === session) liveModelPickRef.current = null
				if (owns())
					pushMessage(
						'system',
						`${explainFailure(error, 'Could not switch the model.')} The current model is unchanged.`,
					)
			} finally {
				if (pendingModelSwitchRef.current === pending) {
					pendingModelSwitchRef.current = null
					setModelSwitchVersion((version) => version + 1)
					wakeGoalDriver()
				}
			}
		},
		[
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
			hydrateSession,
			wakeGoalDriver,
		],
	)

	chooseModelRef.current = (query) => {
		void selectModelIntent(query)
	}

	const modelCompletionProvider = detected.find((item) => item.entry.id === currentProvider)
	const loadModelArguments = useCallback(
		async (signal: AbortSignal): Promise<readonly string[]> => {
			if (!modelCompletionProvider) return []
			const { entry, apiKey } = modelCompletionProvider
			const listing = await describeProviderModels(entry.id, modelCompletionProvider, signal)
			return listing.kind === 'ok'
				? listing.models.filter(({ id }) => canSelectModel(entry, apiKey, id)).map(({ id }) => id)
				: []
		},
		[modelCompletionProvider],
	)

	/**
	 * `/model` with a reply in progress: a panel beside the stream listing the
	 * current provider's models, not the full-screen chooser that would hide it.
	 * Another provider is one typed line away (`/model provider/model`).
	 */
	const openLiveModelPicker = useCallback(async (): Promise<void> => {
		const entry = detected.find((item) => item.entry.id === currentProvider)
		if (!session?.hasProvider || !currentProvider || !entry) {
			pushMessage('system', 'Choose a model with /model once a provider is connected.')
			return
		}
		const listing = await describeProviderModels(currentProvider, entry, appLifetime.signal).catch(
			() => undefined,
		)
		if (appLifetime.signal.aborted) return
		const models =
			listing?.kind === 'ok'
				? listing.models.filter((model) => canSelectModel(entry.entry, entry.apiKey, model.id))
				: []
		if (models.length === 0) {
			pushMessage(
				'system',
				`The model list for ${entry.entry.label} could not be read. Type /model <name> to choose one.`,
			)
			return
		}
		const current = session.modelSummary
		const picker: ChoicePickerState = {
			kind: 'model-live',
			title: `Select a model for ${entry.entry.label}`,
			notice:
				'Used from the next request; the one being answered now keeps its model. For another provider, type /model provider/model.',
			provider: currentProvider,
			values: models.map((model) => model.id),
			options: models.map((model) => ({
				label: model.name,
				description: model.name === model.id ? '' : model.id,
				current: model.id === current || model.name === current,
				searchText: `${model.id} ${model.name}`,
			})),
		}
		setSelectedChoice(
			Math.max(
				0,
				picker.options.findIndex((option) => option.current),
			),
		)
		const busy = abortRef.current !== null || hasUnsettledTurn()
		setChoicePicker(picker)
		if (busy) retireAtTurnEndRef.current = picker
	}, [
		appLifetime.signal,
		currentProvider,
		detected,
		hasUnsettledTurn,
		pushMessage,
		session,
		setChoicePicker,
		setSelectedChoice,
	])

	// ── /auth: the accounts this conversation can run on ──────────────────────
	// Binding is per conversation: it rebuilds this session's provider and
	// records the choice in the conversation; saved preferences and every other
	// running conversation are untouched.
	const accountActionsRef = useRef<AccountActions | null>(null)
	const openAccounts = useCallback(
		() =>
			openCliAccounts({
				defaultProviders: detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id),
			}),
		[detected],
	)
	const accountSwitchBlocked = useCallback(
		() =>
			!session ||
			!currentProvider ||
			state !== 'idle' ||
			phase !== 'ready' ||
			abortRef.current !== null ||
			hasUnsettledTurn() ||
			pendingModelSwitchRef.current !== null ||
			permissionResolveRef.current !== null ||
			compactingRef.current ||
			conversationMutationRef.current !== null ||
			exportingRef.current ||
			goalDriveInFlightRef.current,
		[session, currentProvider, state, phase, hasUnsettledTurn],
	)
	const performAccountSwitch = useCallback(
		async (
			account: Account,
			reason: 'user_switch' | 'limit_switch',
			resubmit: QueuedPrompt | null,
		): Promise<void> => {
			const owner = session
			const base = savedPrefsRef.current
			if (!owner || !base) {
				pushMessage('system', 'No model is connected yet, so there is nothing to switch.')
				return
			}
			const controller = new AbortController()
			const pending: PendingModelSwitch = {
				turnToken: {},
				generation: conversationGenRef.current,
				sessionId: scopeRef.current?.sessionId,
				ownerSession: owner,
				controller,
				signal: AbortSignal.any([appLifetime.signal, controller.signal]),
			}
			pendingModelSwitchRef.current = pending
			setModelSwitchVersion((version) => version + 1)
			const owns = () =>
				pendingModelSwitchRef.current === pending &&
				!pending.signal.aborted &&
				conversationGenRef.current === pending.generation &&
				scopeRef.current?.sessionId === pending.sessionId &&
				previousSessionRef.current === owner
			const label = `${accountProductName(account.provider)} · ${account.label}`
			const previousBound = sessionAccountRef.current
			try {
				await persistenceTailRef.current
				if (!owns()) return
				accountReasonRef.current = reason
				// Cleared for the build: a switch back to the usual sign-in names no
				// account, and must not be read as "keep the old one". Restored below if
				// the build is refused.
				sessionAccountRef.current = null
				await hydrateSession(bindAccount(base, account), detected, {
					signal: pending.signal,
					persistSelection: false,
					beforePublish: () => {
						if (!owns() || abortRef.current || hasUnsettledTurn()) {
							throw new Error('The conversation changed before the account could be switched.')
						}
					},
				})
				if (previousSessionRef.current !== owner) {
					pushMessage('system', `Now using ${label}.`)
					if (resubmit) enqueueQueued(resubmit)
				}
			} catch (error) {
				if (previousSessionRef.current === owner) sessionAccountRef.current = previousBound
				if (owns()) {
					pushMessage(
						'system',
						`${explainFailure(error, `Could not switch to ${label}.`)} This conversation stays on its current account.`,
					)
				}
			} finally {
				accountReasonRef.current = null
				if (pendingModelSwitchRef.current === pending) {
					pendingModelSwitchRef.current = null
					setModelSwitchVersion((version) => version + 1)
					wakeGoalDriver()
				}
			}
		},
		[
			session,
			detected,
			hasUnsettledTurn,
			hydrateSession,
			pushMessage,
			enqueueQueued,
			wakeGoalDriver,
			appLifetime.signal,
		],
	)
	const requestAccountSwitch = useCallback(
		(
			account: Account,
			reason: 'user_switch' | 'limit_switch',
			resubmit: QueuedPrompt | null,
		): void => {
			if (accountSwitchBlocked()) {
				pendingAccountSwitchRef.current = { account, reason, resubmit }
				// A switch the app made says so itself ("Continuing on ..."); only a chosen one needs this.
				if (reason === 'user_switch') {
					pushMessage(
						'system',
						`Will use ${accountProductName(account.provider)} · ${account.label} from the next reply.`,
					)
				}
				return
			}
			void performAccountSwitch(account, reason, resubmit)
		},
		[accountSwitchBlocked, performAccountSwitch, pushMessage],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-evaluated on the same boundaries the queue is.
	useEffect(() => {
		const pending = pendingAccountSwitchRef.current
		if (!pending || accountSwitchBlocked()) return
		pendingAccountSwitchRef.current = null
		void performAccountSwitch(pending.account, pending.reason, pending.resubmit)
	}, [state, phase, queued, modelSwitchVersion, accountSwitchBlocked, performAccountSwitch])

	const currentAccountId = useCallback(
		(): string | undefined =>
			sessionAccountRef.current?.id ?? (currentProvider ? `${currentProvider}:default` : undefined),
		[currentProvider],
	)
	const openAccountPicker = useCallback(
		(limit?: {
			readonly resubmit: QueuedPrompt | null
			readonly label: string
		}) => {
			const accounts = openAccounts()
			let list: Account[]
			try {
				list = accounts.registry.list()
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not read your accounts.'))
				return
			}
			const activity = accounts.activity.read()
			const currentId = currentAccountId()
			const usual = new Set(
				detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id as string),
			)
			const model = buildAccountPicker({
				accounts: list,
				activity,
				currentId,
				now: Date.now(),
				signedIn: storedAccountSignedIn,
				hasUsualSignIn: (provider) => usual.has(provider),
				...(limit ? { limitedLabel: limit.label } : {}),
			})
			const at = limit
				? model.values.findIndex((id) => id !== currentId && id !== ADD_ACCOUNT_VALUE)
				: model.values.indexOf(currentId ?? '')
			setSelectedChoice(Math.max(0, at))
			setChoicePicker({
				kind: 'account',
				title: model.title,
				...(model.notice ? { notice: model.notice } : {}),
				values: model.values,
				options: model.options,
				...(limit ? { limit: { resubmit: limit.resubmit } } : {}),
			})
		},
		[openAccounts, currentAccountId, detected, pushSystem, setChoicePicker, setSelectedChoice],
	)
	const takenLabels = useCallback(
		(provider: string): string[] => {
			try {
				return openAccounts()
					.registry.list(provider)
					.map((account) => account.label)
			} catch {
				return []
			}
		},
		[openAccounts],
	)
	const openWizardPrompt = useCallback(
		(wizard: AccountWizard) => {
			const scope = scopeRef.current
			if (!scope) return
			accountWizardRef.current = wizard
			const prompt = promptFor(wizard, takenLabels(wizardProvider(wizard)))
			textPromptTokenRef.current += 1
			setChoicePicker(null)
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'account-step',
				title: prompt.title,
				placeholder: prompt.placeholder,
				emptyNotice: prompt.emptyNotice,
				initialValue: prompt.initialValue,
				sessionId: scope.sessionId,
				...(prompt.mask ? { mask: true } : {}),
				...(prompt.allowEmpty ? { allowEmpty: true } : {}),
			})
		},
		[takenLabels, setChoicePicker, setTextPrompt],
	)
	const signInCodexAccount = useCallback(
		async (label: string): Promise<void> => {
			if (credentialBackendId() === 'none') {
				pushMessage('system', `Could not start a sign-in. ${storageOffSentence()}`)
				return
			}
			const accounts = openAccounts()
			const controller = new AbortController()
			accountLoginRef.current = controller
			accountWizardRef.current = null
			pushMessage(
				'system',
				`Signing in ${label} with Codex. Finish in the browser window · Esc cancels.`,
			)
			const dir = accounts.codexHomeFor(label)
			let result: Awaited<ReturnType<typeof runCodexLogin>>
			try {
				result = await runCodexLogin({
					dir,
					signal: controller.signal,
					onOutput: (line) => {
						const address = loginAddressIn(line)
						if (address) pushMessage('system', `If no window opened, go to ${address}`)
					},
				})
			} finally {
				if (accountLoginRef.current === controller) accountLoginRef.current = null
			}
			if (result.kind === 'cancelled') {
				pushMessage('system', 'Sign-in cancelled. Nothing was added.')
				return
			}
			if (result.kind === 'failed') {
				pushMessage('system', result.message)
				return
			}
			try {
				const sameSignIn = accounts.registry
					.list('codex')
					.find(
						(other) =>
							other.source.kind === 'codex-home' &&
							readCodexCredentialFile(join(other.source.dir, 'auth.json'))?.accountId ===
								result.accountId,
					)
				if (sameSignIn) {
					rmSync(dir, { recursive: true, force: true })
					pushMessage('system', `That ChatGPT account is already added as ${sameSignIn.label}.`)
					return
				}
				accounts.registry.add({
					provider: 'codex',
					label,
					kind: 'codex-home',
					display: result.accountId.slice(-4),
				})
				pushMessage('system', `Added Codex · ${label}.`)
				openAccountPicker()
			} catch (error) {
				rmSync(dir, { recursive: true, force: true })
				pushMessage('system', accountProblem(error, 'Could not add the account.'))
			}
		},
		[openAccounts, pushMessage, openAccountPicker],
	)
	const submitAccountStep = useCallback(
		(value: string) => {
			const wizard = accountWizardRef.current
			if (!wizard) return
			const step = advanceWizard(wizard, value, takenLabels(wizardProvider(wizard)))
			switch (step.kind) {
				case 'retry':
					pushMessage('system', step.notice)
					openWizardPrompt(wizard)
					return
				case 'next':
					openWizardPrompt(step.wizard)
					return
				case 'sign-in-codex':
					void signInCodexAccount(step.label)
					return
				case 'rename': {
					accountWizardRef.current = null
					try {
						const accounts = openAccounts()
						const renamed = accounts.registry.rename(step.id, step.label)
						accounts.activity.forget(step.id)
						pushMessage('system', `Renamed to ${renamed.label}.`)
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not rename the account.'))
					}
					openAccountPicker()
					return
				}
				case 'add-key': {
					accountWizardRef.current = null
					try {
						openAccounts().registry.add({
							provider: step.provider,
							label: step.label,
							kind: 'api-key',
							apiKey: step.key,
							...(step.baseUrl !== undefined ? { baseUrl: step.baseUrl } : {}),
							...(step.defaultModel !== undefined ? { defaultModel: step.defaultModel } : {}),
						})
						pushMessage('system', `Added ${accountProductName(step.provider)} · ${step.label}.`)
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not add the account.'))
					}
					openAccountPicker()
					return
				}
			}
		},
		[
			takenLabels,
			openWizardPrompt,
			signInCodexAccount,
			openAccounts,
			openAccountPicker,
			pushMessage,
		],
	)
	const chooseAccountItem = useCallback(
		(picker: ChoicePickerState, value: string) => {
			if (picker.kind === 'account') {
				if (value === ADD_ACCOUNT_VALUE) {
					const add = addKindPicker()
					setSelectedChoice(0)
					setChoicePicker({ kind: 'account-add', ...add, back: picker })
					return
				}
				let account: Account | undefined
				try {
					account = openAccounts().registry.get(value)
				} catch {
					account = undefined
				}
				if (!account) {
					pushMessage('system', 'That account is no longer set up.')
					setChoicePicker(null)
					return
				}
				if (!storedAccountSignedIn(account)) {
					pushMessage(
						'system',
						`${account.label} needs to be signed in again. Remove it with Ctrl+X, then add it once more.`,
					)
					setChoicePicker(null)
					return
				}
				setChoicePicker(null)
				if (value === currentAccountId()) {
					pushMessage('system', `Already using ${account.label}.`)
					if (picker.limit?.resubmit) enqueueQueued(picker.limit.resubmit)
					return
				}
				requestAccountSwitch(
					account,
					picker.limit ? 'limit_switch' : 'user_switch',
					picker.limit?.resubmit ?? null,
				)
				return
			}
			if (picker.kind === 'account-add') {
				if (value === 'codex') openWizardPrompt({ kind: 'codex' })
				else {
					const providers = apiKeyProviderPicker()
					setSelectedChoice(0)
					setChoicePicker({
						kind: 'account-provider',
						...providers,
						back: picker,
					})
				}
				return
			}
			if (picker.kind === 'account-provider') {
				openWizardPrompt(startApiKeyWizard(value))
				return
			}
			if (picker.kind === 'account-remove') {
				if (value === 'remove') {
					try {
						const accounts = openAccounts()
						accounts.registry.remove(picker.accountId)
						accounts.activity.forget(picker.accountId)
						pushMessage('system', 'Account removed. Its saved key went with it.')
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not remove the account.'))
					}
				}
				openAccountPicker()
			}
		},
		[
			openAccounts,
			currentAccountId,
			enqueueQueued,
			openWizardPrompt,
			openAccountPicker,
			requestAccountSwitch,
			pushMessage,
			setChoicePicker,
			setSelectedChoice,
		],
	)
	const manageAccount = useCallback(
		(action: 'rename' | 'remove' | 'auto', id: string) => {
			if (parseAccountId(id)?.label === 'default') {
				pushMessage('system', 'Your usual sign-in is managed with /login and /logout.')
				return
			}
			let account: Account | undefined
			try {
				account = openAccounts().registry.get(id)
			} catch {
				account = undefined
			}
			if (!account) return
			if (action === 'auto') {
				if (account.source.kind !== 'api-key') {
					pushMessage('system', 'Only API-key accounts can switch automatically.')
					return
				}
				const accounts = openAccounts()
				const on = accounts.activity.read().autoSwitch[id] !== true
				accounts.activity.setAutoSwitch(id, on)
				pushMessage(
					'system',
					on
						? `${account.label} will switch to another API-key account by itself when its allowance runs out.`
						: `${account.label} will stop and ask when its allowance runs out.`,
				)
				openAccountPicker()
				return
			}
			if (id === sessionAccountRef.current?.id) {
				pushMessage(
					'system',
					`This conversation is using ${account.label}. Switch to another account first.`,
				)
				return
			}
			if (action === 'rename') {
				openWizardPrompt({ kind: 'rename', id })
				return
			}
			const picker = choicePickerRef.current ?? undefined
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'account-remove',
				title: `Remove ${account.label}?`,
				notice:
					account.source.kind === 'api-key'
						? 'The saved key is deleted from this computer.'
						: 'Its Codex sign-in is deleted from this computer.',
				accountId: id,
				values: ['cancel', 'remove'],
				options: [
					{ label: 'Keep it', description: '' },
					{
						label: 'Remove',
						description: 'Conversations using it will need another account.',
					},
				],
				...(picker ? { back: picker } : {}),
			})
		},
		[
			openAccounts,
			openAccountPicker,
			openWizardPrompt,
			pushMessage,
			setChoicePicker,
			setSelectedChoice,
		],
	)
	const noteSpentAllowance = useCallback(
		(event: Extract<AgentEvent, { kind: 'error' }>) => {
			const currentId = currentAccountId()
			if (!currentId) return
			const accounts = openAccounts()
			const now = Date.now()
			const returnsIn = retryAfterMs(event)
			if (returnsIn === undefined) accounts.activity.markMayBeLimited(currentId, now)
			else accounts.activity.markLimited(currentId, now + returnsIn)
			peersRef.current?.publish()
			let list: Account[] = []
			try {
				list = accounts.registry.list()
			} catch {
				return
			}
			const activity = accounts.activity.read()
			const usual = new Set(
				detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id as string),
			)
			const others = list.filter(
				(account) =>
					account.id !== currentId &&
					!(account.label === 'default' && !usual.has(account.provider)) &&
					storedAccountSignedIn(account) &&
					(activity.limitedUntil[account.id] ?? 0) <= now &&
					accountState(account, activity, now).kind !== 'may-be-limited',
			)
			if (others.length === 0) return
			const current = list.find((account) => account.id === currentId)
			const label = current
				? `${accountProductName(current.provider)} · ${current.label}`
				: 'This account'
			if (current?.source.kind === 'api-key' && activity.autoSwitch[current.id] === true) {
				const target = others.find(
					(account) => account.provider === current.provider && account.source.kind === 'api-key',
				)
				if (target) {
					pushMessage('system', `${label} used up its allowance. Continuing on ${target.label}.`)
					requestAccountSwitch(target, 'limit_switch', lastHumanTurnRef.current)
					return
				}
			}
			setHandoffPark({
				turnId: 'allowance',
				spentAllowance: { resubmit: lastHumanTurnRef.current, label },
			})
		},
		[currentAccountId, openAccounts, detected, pushMessage, requestAccountSwitch, setHandoffPark],
	)
	accountActionsRef.current = {
		open: openAccountPicker,
		choose: chooseAccountItem,
		manage: manageAccount,
		submitStep: submitAccountStep,
		noteSpentAllowance,
		startAdd: () => {
			const add = addKindPicker()
			setSelectedChoice(0)
			setChoicePicker({ kind: 'account-add', ...add })
		},
		switchByName: (name: string) => {
			let found: ReturnType<typeof findAccountByName>
			try {
				found = findAccountByName(openAccounts().registry, name)
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not read your accounts.'))
				return
			}
			if ('error' in found) {
				pushMessage('system', found.error)
				return
			}
			if (found.account.id === currentAccountId()) {
				pushMessage('system', `Already using ${found.account.label}.`)
				return
			}
			if (!storedAccountSignedIn(found.account)) {
				pushMessage('system', `${found.account.label} needs to be signed in again.`)
				return
			}
			requestAccountSwitch(found.account, 'user_switch', null)
		},
	}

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
		(question: string) => {
			const sideModel = idleStateRef.current.session?.sideModel
			const sessionId = scopeRef.current?.sessionId
			if (!sideModel || !sessionId) {
				pushSystem('warning', "Couldn't open a side conversation: no model is connected yet.")
				return
			}
			closeSideChat()
			const turns = recapTurns(messagesLiveRef.current)
			const turn = recapTurnRef.current
			const earlier = sideChatSpendRef.current
			const turnId =
				turn?.sessionId === sessionId
					? turn.turnId
					: earlier?.sessionId === sessionId
						? earlier.turnId
						: generateTurnId()
			sideChatSpendRef.current = { sessionId, turnId }
			const chat = new SideChat(
				(question, history, signal) =>
					askSideQuestion({ sideModel, sessionId, turnId, question, turns, history, signal }),
				setSideChat,
			)
			sideChatRef.current = chat
			setSideChat({ messages: [], pending: false, failed: false })
			void chat.send(question)
		},
		[closeSideChat, pushSystem],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	const handleSubmit = useCallback(
		(
			value: string,
			attachments: readonly MessageAttachment[] | undefined,
			mode: ComposerSubmitMode,
			meta: SubmitMeta,
		) => {
			// The start is not finished: what was typed waits for the session instead of being
			// sent into nothing, and the footer says so (`startup-input.ts`).
			if (phaseRef.current === 'probing' && startupOpenRef.current && meta.source === 'composer') {
				if (startupInputRef.current.offer({ value, attachments, mode, meta })) {
					setStartupWaiting(true)
				} else {
					composerDraftTokenRef.current += 1
					setComposerDraft({
						token: composerDraftTokenRef.current,
						...boxLine(value, meta),
						...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
					})
					notices.add({
						key: 'start-message-waiting',
						text: 'One message is already waiting for the start to finish. Yours is back in the box.',
						priority: 'immediate',
						timeoutMs: 4000,
					})
				}
				return
			}
			if (goalCommandInFlightRef.current) {
				const text =
					'A goal command is still being saved. Wait for it to finish before sending another command or prompt.'
				if (commandCaptureRef.current) commandRefusalRef.current = text
				pushMessage('system', text)
				return
			}
			if (exportingRef.current) {
				const text =
					'A verified conversation export is still being written. Wait for its result before sending another command or prompt.'
				if (commandCaptureRef.current) commandRefusalRef.current = text
				pushMessage('system', text)
				return
			}
			if (conversationMutationRef.current) {
				const operation =
					conversationMutationRef.current === 'fork'
						? 'forked'
						: conversationMutationRef.current === 'edit'
							? 'branched for prompt editing'
							: conversationMutationRef.current === 'archive'
								? 'archived'
								: conversationMutationRef.current === 'materialize'
									? 'initialized'
									: 'moved to a fresh conversation'
				const text = `Conversation history is being ${operation}. Wait for it to finish before sending another command or prompt.`
				if (commandCaptureRef.current) commandRefusalRef.current = text
				pushMessage('system', text)
				return
			}
			// The launch's message is words, never a command, sent by itself or from the box.
			const words =
				meta.source === 'launch-message' || (meta.source === 'composer' && meta.words === true)
			// An agent is on screen: what is typed goes to it, not to the conversation.
			const viewedId = viewingAgentRef.current
			if (
				viewedId !== null &&
				meta.source !== 'model-loop' &&
				meta.source !== 'launch-message' &&
				meta.source !== 'queued-command'
			) {
				const restore = (notice: string) => {
					setViewNotice(notice)
					composerDraftTokenRef.current += 1
					// A key that asked for a chooser put no text of its own in the composer.
					const kept = meta.source === 'keybinding' ? (meta.draft ?? { text: '' }) : undefined
					setComposerDraft({
						token: composerDraftTokenRef.current,
						...(kept ?? {
							...boxLine(value, meta),
							...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
						}),
					})
				}
				const text = value.trim()
				// A command the host answers itself is never the agent's: it runs
				// against the conversation, after asking where it changes history, and
				// `/model` is refused. Other `/` text is for the agent.
				const confirmed = mainCommandConfirmedRef.current === value
				if (confirmed) mainCommandConfirmedRef.current = null
				const parsed = confirmed || words ? null : parseSlash(text)
				const builtin = parsed
					? resolveSlashCommand(parsed.name, hostCommands, userCommands).builtin
					: undefined
				const handling = builtin ? agentViewCommandClass(builtin.name) : undefined
				if (handling?.kind === 'block') {
					restore(handling.notice)
					return
				}
				if (handling?.kind === 'confirm') {
					restore('')
					setViewNotice(undefined)
					setSelectedChoice(0)
					setChoicePicker({
						kind: 'agent-view-command',
						title: handling.title,
						line: value,
						values: ['cancel', 'run'],
						options: [
							{ label: 'Cancel', description: '' },
							{ label: handling.confirmLabel, description: '' },
						],
					})
					return
				}
				if (!confirmed && !builtin) {
					if (attachments && attachments.length > 0) {
						restore('Messages to an agent take text only.')
						return
					}
					if (text.length === 0 || text.length > 16_000) {
						restore('Enter a message of 1–16000 characters.')
						return
					}
					setViewNotice(undefined)
					void submitChildMessage(viewedId, text).catch((error: unknown) =>
						restore(error instanceof Error ? error.message : String(error)),
					)
					return
				}
				setViewNotice(undefined)
			}
			// A temporary question must bypass the persistent prompt history.
			if (meta.source !== 'model-loop' && !words) {
				const parsed = parseSlash(value)
				if (parsed?.name === 'btw' && hostCommands.some((command) => command.name === 'btw')) {
					if (attachments?.length) {
						pushSystem('warning', 'A side conversation takes text only.')
						return
					}
					openSideChat(parsed.args.join(' '))
					return
				}
			}
			// A `!` that was pasted or recalled is part of a message, not a command.
			const literal = meta.source === 'composer' && meta.literal === true
			/** Up brings this line back, never as a command when it was sent as words. */
			const rememberSent = (): void => {
				// What was piped in is not a line to bring back with Up; what was typed with it is.
				const typed =
					words && 'pasted' in meta && meta.pasted?.length
						? value.slice(0, meta.pasted[0]?.start).trim()
						: value
				if (!typed) return
				const line = literal || words ? proseHistoryLine(typed) : typed
				const shift = line.length - typed.length
				setHistory((prev) => [...prev, line])
				// Only what the person sent from the box is kept across conversations.
				if (meta.source === 'composer')
					recordSentPrompt(
						sessionsRef.current,
						scopeRef.current?.sessionId,
						line,
						meta.pasted?.map(({ start, end }) => ({ start: start + shift, end: end + shift })),
					)
			}
			// Two habits that changed, each said once: the line still goes as written.
			const habit = literal
				? 'Sent as text · to run a command, type ! first'
				: meta.source === 'composer' &&
						value.startsWith('# ') &&
						!meta.pasted?.some((range) => range.start === 0)
					? '# no longer saves a note · /memory add'
					: undefined
			if (habit !== undefined && !habitsSaidRef.current.has(habit)) {
				habitsSaidRef.current.add(habit)
				notices.add({ key: 'habit', text: habit, priority: 'immediate', timeoutMs: 6000 })
			}
			// A turn a tool paused for a person goes on with what they typed: it
			// is their answer. A slash command that does not take the turn keeps
			// the pause, so a typo or `/help` does not end it.
			const parkedForPerson = handoffParkRef.current
			if (
				parkedForPerson?.reason !== undefined &&
				!parkedForPerson.spentAllowance &&
				meta.source === 'composer' &&
				!attachments?.length &&
				// A command, or a `!` line, is the operator acting directly, not an answer.
				(words ||
					(parseSlash(value) === null && (literal || shellEscapeCommand(value) === null))) &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current
			) {
				const answer = value.trim()
				if (answer.length > 0) {
					setHandoffPark(null)
					pausedTurnMayBeWaitingRef.current = false
					autoResumeAttemptRef.current = 0
					signInAutoResumesRef.current = 0
					selfMendingPauseRowRef.current.forget()
					rememberSent()
					pushMessage('user', answer)
					void resumeActiveTurn({
						handoffReason: parkedForPerson.reason,
						operatorNote: answer,
						explain: true,
						park: parkedForPerson,
					})
					return
				}
			}
			// The operator moved on; a parked turn is still there for /resume.
			if (!(handoffParkRef.current && !words && parseSlash(value) !== null)) setHandoffPark(null)
			autoResumeAttemptRef.current = 0
			signInAutoResumesRef.current = 0
			selfMendingPauseRowRef.current.forget()
			// A loop is not something the operator typed here, so it is not a line
			// Up should bring back.
			const fromLoop = meta.source === 'operator-loop' || meta.source === 'model-loop'
			// A key that opens a chooser is not something the operator wrote, so it
			// leaves no line for Up to bring back. What was typed beside it waits
			// here until the chooser opens, and returns when it closes.
			keybindingDraftRef.current = meta.source === 'keybinding' ? (meta.draft ?? null) : null
			if (!fromLoop && meta.source !== 'keybinding' && meta.source !== 'queued-command')
				rememberSent()
			// What the model wrote is never the operator acting. A loop the model
			// made (`session_loop`) fires this path on a timer, for up to a week,
			// after one review of its creation — so its text must not reach the
			// host-side meanings of `/` or `!`: `!` runs on the host outside the
			// sandbox with no review. It is sent as the prompt it looks like.
			const operatorText = meta.source !== 'model-loop' && !words
			const selectionIntent =
				operatorText && !attachments?.length ? parseModelSelectionIntent(value) : undefined
			if (selectionIntent) {
				void selectModelIntent(selectionIntent.query)
				return
			}
			// Whether a reply is in progress, so a command typed now waits for it
			// instead of running beside it.
			const busyForCommand = (): boolean =>
				state !== 'idle' ||
				abortRef.current !== null ||
				hasUnsettledTurn() ||
				permissionResolveRef.current !== null ||
				toolChangesRef.current > 0 ||
				resumeWaitingRef.current > 0 ||
				compactingRef.current ||
				Boolean(pendingModelSwitchRef.current) ||
				// Messages held by a pause are not ahead of it in any useful sense:
				// the pause only lifts through a command (`/resume`, `/clear`), so
				// waiting behind them would wait for itself.
				(roundQueueRef.current.items().length > 0 && roundQueueRef.current.pause() === null)
			const escaped = operatorText && !literal ? shellEscapeCommand(value) : null
			if (escaped !== null) {
				if (palDefinitionRef.current) {
					pushMessage(
						'system',
						'Shell shortcuts are unavailable in a Pal conversation. Ask the Pal to run the command on its own computer.',
					)
					return
				}
				// One at a time: a second one is refused, never queued.
				if (shellRunRef.current) {
					if (meta.source === 'composer') {
						composerDraftTokenRef.current += 1
						setComposerDraft({
							token: composerDraftTokenRef.current,
							text: value.slice(1),
							shell: true,
						})
					}
					notices.add({
						key: 'shell-busy',
						text: SHELL_BUSY_NOTICE,
						priority: 'immediate',
						timeoutMs: 4000,
					})
					return
				}
				const echoId = pushMessage('user', value)
				setMessages((previous) =>
					previous.map((row) => (row.id === echoId ? { ...row, kind: 'shell' as const } : row)),
				)
				const stopper = new AbortController()
				const generation = conversationGenRef.current
				const startedIn = scopeRef.current?.sessionId
				shellRunRef.current = stopper
				// Its output is owed to this conversation until it ends.
				const stopSaying = startedIn ? holdWorking(namzuHomePath(), startedIn) : undefined
				shellCommandRef.current = escaped
				shellFromRef.current = { owner: startedIn, generation }
				setShellRunning(true)
				setShellLive(shellRunningView(escaped, '', 0))
				// A command is something to come back to: the conversation is written now,
				// without a model turn, so it can be left, found again and resumed.
				const published = materializeConversation().catch(() => undefined)
				// Painted a few times a second, however fast it prints.
				let latest = { output: '', lineBreaks: 0 }
				let paint: ReturnType<typeof setTimeout> | undefined
				const ran = runShellEscape(escaped, {
					cwd: ctx.cwd,
					signal: stopper.signal,
					...(personShell ? { personShell } : {}),
					onOutput: (output, lineBreaks) => {
						latest = { output, lineBreaks }
						paint ??= setTimeout(() => {
							paint = undefined
							setShellLive(shellRunningView(escaped, latest.output, latest.lineBreaks))
						}, 100)
					},
				})
				void Promise.all([ran, published]).then(([result]) => {
					stopSaying?.()
					clearTimeout(paint)
					if (shellRunRef.current === stopper) shellRunRef.current = null
					setShellRunning(false)
					setShellLive(null)
					const here = isThisConversation({ owner: startedIn, generation })
					// The id a first message publishes is the one to keep it under.
					const owner =
						generation === conversationGenRef.current ? scopeRef.current?.sessionId : startedIn
					const record = {
						id: newShellRecordId(),
						owner,
						generation,
						text: shellEscapeRecord(escaped, result),
					}
					if (!here) {
						// Its row and its output belong to the conversation it ran in.
						const [kept] = keepShellRecords([record])
						pushSystem(
							'notice',
							`${describeShellEscape(escaped, result)} in the conversation you left.${kept?.stored ? ' Its output is kept there.' : ''}`,
						)
						return
					}
					const ok = result.exitCode === 0 && !result.timedOut
					const detail = shellEscapeRowLines(result)
					// The finished command is one row, wherever the conversation has got to.
					readSearchGroup.close()
					setMessages((prev) => [
						...prev,
						{
							id: nextId(),
							role: 'tool' as const,
							content: describeShellEscape(escaped, result),
							glyph: SYSTEM_ROW_GLYPH,
							glyphColor: ok ? tokenColor('status.ok') : tokenColor('status.error'),
							...(detail ? { detail } : {}),
							// Numbered for Ctrl+O, as `pushMessage` numbers a folded body.
							...(messageCollapses({ detail, shell: undefined, diff: undefined })
								? { detailRef: prev.filter((m) => m.detailRef !== undefined).length + 1 }
								: {}),
						},
					])
					// The command and its output become a message of their own. It waits
					// for the next one the person sends; with
					// `tui.respondToShellCommands` on, the model answers it right away.
					if (
						shellEscapeStartsTurn(result, ctxRef.current.tui?.respondToShellCommands === true) &&
						previousSessionRef.current !== null
					) {
						// Behind the records already waiting, so they are answered in the order
						// the commands ended.
						const waiting = roundQueueRef.current.items()
						const at = waiting.reduce(
							(after, item, index) => (item.kind === 'human' && item.shell ? index + 1 : after),
							0,
						)
						replaceQueued([
							...waiting.slice(0, at),
							{ kind: 'human', text: record.text, shell: true, recallText: `! ${escaped}` },
							...waiting.slice(at),
						])
					} else keepShellRecords([record])
				})
				return
			}
			// Composer triggers (`./triggers/`). Only the composer's own submit
			// carries them, so nothing a loop, a picker or the model sends can
			// arm one. A message that is nothing but a trigger with a command of
			// its own (`bunu skill olarak kaydet`) runs that command here, in this
			// same call, so history holds the operator's words once; a trigger
			// that needs a task and got none is not applied, and says so.
			let armedTriggers: readonly TriggerId[] =
				meta.source === 'composer' ? meta.triggers.map((trigger) => trigger.id) : []
			let dispatch = value
			if (meta.source === 'composer' && meta.onlyTriggers && armedTriggers.length > 0) {
				const command = armedTriggers
					.map((id) => triggerDefinition(id).standalone)
					.find((standalone) => standalone !== undefined)
				const needTask = armedTriggers.filter(
					(id) => triggerDefinition(id).standalone === undefined,
				)
				if (needTask.length > 0)
					pushSystem(
						'notice',
						notAppliedLine(
							needTask.map((id) => triggerDefinition(id).label),
							`the message has no task. Put the task in the same message${needTask.includes('hypermode') ? ', e.g. “hypermode fix the flaky test”' : ''}`,
						),
					)
				armedTriggers = []
				if (!command) return
				dispatch = command
			}
			// What actually gets sent. A `prompt` action replaces it with text the
			// command composed, and then takes the ordinary send path below —
			// including the queue — so a command-driven turn is not a second way
			// to run one.
			let outgoing = dispatch
			let skillFlow = false
			const palHostCommand =
				operatorText &&
				palDefinitionRef.current &&
				/^\/(?:schedule|loop|worktree|add\s+dir|browser|mcp|plugins|skills|save-skill|memory|init|review|goal|agents)(?:\s|$)/u.test(
					dispatch,
				)
			if (palHostCommand) {
				pushMessage(
					'system',
					'This command is not available in a Pal conversation. Pal tools use its own computer; workspace and extension commands remain in ordinary conversations.',
				)
				return
			}
			// A command typed while a reply is being written either runs now (the
			// ones that only show something or change a setting) or waits, as typed,
			// and runs on its own after the reply, in order. One rule here decides;
			// no handler below checks for itself whether a reply is running.
			if (
				operatorText &&
				meta.source !== 'queued-command' &&
				slashTiming(dispatch, userCommands, hostCommands) === 'queue' &&
				busyForCommand()
			) {
				enqueueQueued({
					kind: 'human',
					text: dispatch.trim(),
					command: true,
					...(meta.source === 'composer' ? { recallable: true as const } : {}),
				})
				return
			}
			if (
				operatorText &&
				(state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()) &&
				slashTiming(dispatch, userCommands, hostCommands) === 'now'
			) {
				slashWhileReplyRef.current = true
				queueMicrotask(() => {
					slashWhileReplyRef.current = false
				})
			}
			// `/status` says the limits of the subscription in use: at once when they were just
			// read, else in a line that follows, so the panel itself never waits for a vendor.
			// A command the model runs is given no account readings.
			const limitsProvider =
				operatorText &&
				commandCaptureRef.current === null &&
				/^\/status(?:\s+details)?\s*$/i.test(dispatch.trim())
					? session?.providerId
					: undefined
			const limitsKnown = limitsProvider ? terminalLimits.recent(limitsProvider) : undefined
			const limitsFollow = !limitsKnown && terminalLimits.signedIn(limitsProvider)
			const limitRows: [string, string][] | undefined = limitsKnown
				? usageRows(limitsKnown)
				: limitsFollow
					? [['Limits', 'Reading them; they follow below.']]
					: undefined
			if (operatorText && /^\/cost(?:\s+(?:details|all))?\s*$/i.test(dispatch.trim())) {
				const generation = conversationGenRef.current
				const id = scopeRef.current?.sessionId
				const settled = (id ? readSavedSpend(id) : Promise.resolve(null)).then((sessionSpend) => {
					if (generation !== conversationGenRef.current) return
					const result = runSlash(dispatch, { ...slashCtx, sessionSpend }, hostCommands)
					if (result?.kind !== 'message') return
					if (commandCaptureRef.current && result.content.startsWith('Usage:')) {
						commandRefusalRef.current = result.content
					}
					pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
					pushMessage(result.role, result.content, false, '⎿')
				})
				if (commandCaptureRef.current) hostCommandSettledRef.current = settled
				tipHistory?.recordUse('cost')
				return
			}
			const slash = operatorText
				? runSlash(dispatch, limitRows ? { ...slashCtx, limitRows } : slashCtx, hostCommands)
				: null
			if (slash) {
				const commandName = /^\/([\w-]+)/u.exec(dispatch.trim())?.[1]
				// The second pass of a line whose expansion hooks have answered is
				// the same use, not another.
				const secondPass =
					expansionAnsweredRef.current?.line === dispatch || shellExpandedSlot.holds(dispatch)
				if (commandName && !secondPass) tipHistory?.recordUse(commandName.toLowerCase())
			}
			if (slash) {
				switch (slash.kind) {
					case 'message':
						// A usage line is the command turned away, not a result.
						if (commandCaptureRef.current && slash.content.startsWith('Usage:')) {
							commandRefusalRef.current = slash.content
						}
						// The command as typed, then its answer hung under `⎿`, so a readout
						// in the scrollback says which command it answers. A system row, not
						// a user one: it is not a prompt and must not be offered for editing.
						pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
						if (slash.statusRows) {
							commandCaptureRef.current?.push(slash.content)
							setMessages((previous) => [
								...previous,
								{
									id: nextId(),
									role: slash.role,
									content: slash.content,
									statusRows: slash.statusRows,
								},
							])
						} else pushMessage(slash.role, slash.content, false, '⎿')
						if (limitsFollow) showUsageLimits(limitsProvider)
						return
					case 'command-picker': {
						if (slash.commands.length === 0) {
							pushMessage('system', 'No slash commands are available in this conversation.')
							return
						}
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'command',
							title: 'Choose a command',
							values: slash.commands,
							options: slash.commands.map((command) => ({
								label: `/${command.name}`,
								description: command.problem
									? `Unavailable: ${command.problem}`
									: commandPickerDescription(command.description),
								disabledReason: command.problem,
							})),
							windowSize: suggestionWindowSize(terminal.rows),
						})
						return
					}
					case 'peers': {
						const peers = peersRef.current
						if (!peers) {
							pushMessage('system', 'Peer messaging is not ready.')
							return
						}
						const network = networkRef.current
						const [verb, target, ...words] = slash.args
						const fail = (error: unknown, what: string) =>
							pushSystem('error', explainFailure(error, what))
						if (verb === 'on' || verb === 'off') {
							peers.setEnabled(verb === 'on')
							pushMessage(
								'system',
								`Peer messaging is ${verb}; ${plural(peers.pending, 'message')} pending.`,
							)
						} else if (verb === 'send' && target && words.length) {
							void peers
								.send(target, words.join(' '))
								.then((receipt) =>
									pushMessage(
										'system',
										`Peer message ${receipt.status}: ${receipt.reason ?? 'accepted in the receiving inbox'}`,
									),
								)
								.catch((error) => fail(error, 'Peer message failed.'))
						} else if (verb === 'role' && target && (words.length > 0 || target === 'clear')) {
							// `/peers role <target> <text...>`, or `/peers role clear <target>`.
							const clearing = target === 'clear'
							const where = clearing ? words.join(' ') : target
							const text = clearing ? null : words.join(' ')
							if (!where)
								pushMessage(
									'system',
									'Usage: /peers role <session> <role...> | /peers role clear <session>',
								)
							else
								void peers
									.setRole(where, text)
									.then((result) =>
										pushMessage(
											'system',
											result.status === 'applied'
												? text === null
													? `Cleared the role of ${where}.`
													: `Set the role of ${where}. It grants nothing; it only describes what the session is for.`
												: `Role refused: ${result.reason ?? 'no reason given'}`,
										),
									)
									.catch((error) => fail(error, 'Could not set the role.'))
						} else if ((verb === 'allow' || verb === 'deny') && target) {
							const query = [target, ...words].join(' ')
							const control = network?.control
							if (!control) pushMessage('system', 'Your Namzu network is not running.')
							else
								void (verb === 'allow' ? control.allow(query) : control.deny(query))
									.then((request) =>
										pushMessage(
											'system',
											`${verb === 'allow' ? 'Allowed' : 'Denied'} ${request.name}${verb === 'allow' ? ' to join your Namzu network' : ''}.`,
										),
									)
									.catch((error) => fail(error, 'That request could not be decided.'))
						} else if (verb === 'remove' && target) {
							const cascade = words.includes('--and-its-admissions')
							const control = network?.control
							if (!control) pushMessage('system', 'Your Namzu network is not running.')
							else
								void control
									.remove(target, { cascade })
									.then((result) =>
										pushMessage(
											'system',
											`Removed ${result.removed.join(', ') || target} from your Namzu network.`,
										),
									)
									.catch((error) => fail(error, 'The machine could not be removed.'))
						} else if (verb === 'rename' && target) {
							const control = network?.control
							if (!control) pushMessage('system', 'Your Namzu network is not running.')
							else
								void control
									.rename([target, ...words].join(' '))
									.then(() =>
										pushMessage(
											'system',
											`This machine is now called ${[target, ...words].join(' ')}. \`namzu peers rename\` also keeps it for the next start.`,
										),
									)
									.catch((error) => fail(error, 'The machine could not be renamed.'))
						} else if (verb === 'cancel') {
							const control = network?.control
							if (!control) pushMessage('system', 'Your Namzu network is not running.')
							else
								void control
									.cancelJoin()
									.then((was) =>
										pushMessage(
											'system',
											was ? 'Withdrew the request to join.' : 'No request to join is waiting.',
										),
									)
									.catch((error) => fail(error, 'The request could not be withdrawn.'))
						} else if (verb === 'add' && target) {
							const control = network?.control
							if (!control) pushMessage('system', 'Your Namzu network is not running.')
							else
								void control
									.add(target)
									.then((result) =>
										pushMessage(
											'system',
											result === 'join-requested'
												? `Asked ${target} to let this machine join. Allow it on one of your other machines.`
												: `Added ${target}.`,
										),
									)
									.catch((error) => fail(error, 'That address could not be added.'))
						} else if (!verb || verb === 'list') {
							void (async () => {
								const localList = await peers.list()
								let summary: Awaited<ReturnType<NetworkRuntime['control']['summary']>> | undefined
								let roster: Awaited<ReturnType<NetworkRuntime['control']['roster']>> | undefined
								if (network?.decision.run) {
									try {
										summary = await network.control.summary()
										roster = await network.control.roster()
									} catch {
										summary = undefined
									}
								}
								const heldLocal = peers.held()
								let screen: string
								if (!summary) {
									const local = [
										formatSessionList(rowsFromLocalList(localList), {
											now: Date.now(),
											columns: (terminal.columns ?? 80) - SCREEN_MARGIN - 4,
										}),
										...(peers.enabled && peers.pending === 0
											? []
											: [
													`Peer messaging ${peers.enabled ? 'on' : 'off'} · ${peers.pending} pending`,
												]),
									].join('\n')
									const off = network && !network.decision.run ? `\n${network.decision.text}` : ''
									const held = heldLocal.length
										? `\nHeld (${heldLocal.length}): ${heldLocal.map((item) => `${item.fromName} · ${item.reason}`).join('; ')}`
										: ''
									screen = `${local}${off}${held}`
								} else {
									screen = renderPeersScreen({
										summary,
										roster,
										selfRef: peers.ref,
										startTimes: peers.startTimes(),
										heldLocal,
										now: Date.now(),
										// The picker draws it inside its frame, two columns of padding and a margin in.
										columns: (terminal.columns ?? 80) - SCREEN_MARGIN - 4,
									})
								}
								const actions = peersActions(
									summary ?? {
										state: 'off',
										members: 0,
										nearbyNetworks: 0,
										nearby: [],
										joinRequests: [],
										held: [],
										autoJoined: [],
										trustedNetworks: [],
										outcomes: [],
									},
									heldLocal,
								)
								// Nothing waits for the person: the screen is the command's result, as `/status` is.
								// Something does: it is the picker's body, and the transcript gets nothing on open.
								if (actions.length === 0) {
									pushMessage('system', screen)
									return
								}
								setSelectedChoice(0)
								setChoicePicker({
									kind: 'peers-network',
									title: 'Waiting for you',
									body: screen.split('\n'),
									actions,
									values: actions.map((_, index) => String(index)),
									options: actions.map((action) => describeAction(action)),
								})
							})().catch((error) => fail(error, 'Peer discovery failed.'))
						} else
							pushMessage(
								'system',
								'Usage: /peers [list|on|off|send <name> <message>|role <name> <text>|role clear <name>|allow <code>|deny <code>|remove <machine>|rename <name>|add <host[:port]>|cancel]',
							)
						return
					}
					case 'workflows': {
						const source = session?.workflows
						if (!source) {
							pushMessage('system', 'Workflows are available once the conversation starts.')
							return
						}
						if (openAgentsScreenOn('workflows')) return
						void source
							.history()
							.then((runs) => {
								if (appLifetime.signal.aborted) return
								const live = new Set(source.runs().map((run) => run.runId))
								historicalWorkflowRunsRef.current = runs.filter((run) => !live.has(run.runId))
								publishWorkflowRuns()
								if (runs.length === 0) {
									pushMessage(
										'system',
										'No workflows in this conversation. Start or end a message with the word workflow to ask for one.',
									)
									return
								}
								setSelectedChoice(0)
								setChoicePicker({
									kind: 'workflow-runs',
									title: 'Workflows',
									subtitle: workflowRunsSubtitle(runs),
									values: runs.map((run) => run.runId),
									options: runs.map((run) => workflowRunOption(run, subagentsRef.current)),
								})
							})
							.catch((error) =>
								pushSystem('error', explainFailure(error, 'Could not read the workflows.')),
							)
						return
					}
					case 'usage-limits': {
						pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
						showUsageLimits(session?.providerId, 'all')
						return
					}
					case 'doctor': {
						void runDoctorInSession()
						return
					}
					case 'keybindings': {
						void openKeybindingsInSession()
						return
					}
					case 'spend': {
						void showSpendInSession(slash.days)
						return
					}
					case 'stop-node': {
						// The agents screen types this into the session: the same stop paths the rail and the
						// Background dialog use, reached by the id the screen shows the row with.
						const sep = slash.id.indexOf(':')
						const kind = sep < 0 ? '' : slash.id.slice(0, sep)
						const ref = sep < 0 ? '' : slash.id.slice(sep + 1)
						let stopped = false
						if (kind === 'a') stopped = session?.stopSubagent?.(ref) === true
						else if (kind === 'w') stopped = session?.workflows?.stop(ref) === true
						else if (kind === 'g') {
							for (const agent of subagentsRef.current) {
								if (agent.workflowGroupId !== ref) continue
								if (session?.stopSubagent?.(agent.viewId)) stopped = true
							}
						} else if (kind === 't') {
							const member = session?.team?.members().find((m) => m.name === ref)
							stopped = member ? session?.stopSubagent?.(member.viewId) === true : false
						} else if (kind === 'j' && session?.stopJob) {
							void session.stopJob(ref).then(
								() => pushMessage('system', 'Stopped.'),
								(error) =>
									pushSystem('error', explainFailure(error, 'Could not stop the command.')),
							)
							return
						}
						pushMessage(
							'system',
							stopped ? 'Asked it to stop.' : 'That is not running here any more.',
						)
						return
					}
					case 'tell-node': {
						const sep = slash.id.indexOf(':')
						const kind = sep < 0 ? '' : slash.id.slice(0, sep)
						const ref = sep < 0 ? '' : slash.id.slice(sep + 1)
						const viewId =
							kind === 'a'
								? ref
								: kind === 't'
									? session?.team?.members().find((m) => m.name === ref)?.viewId
									: undefined
						if (!viewId) {
							pushMessage('system', 'That agent cannot be addressed from here.')
							return
						}
						void submitChildMessage(viewId, slash.text).then(
							() => undefined,
							(error) => pushSystem('error', explainFailure(error, 'The message was not sent.')),
						)
						return
					}
					case 'team': {
						const source = session?.team
						if (!source) {
							pushMessage(
								'system',
								'Teams are off in this session. Turn them on with the --teams flag or the teams setting, then ask for a teammate by name.',
							)
							return
						}
						const asked = parseTeamCommand(slash.args.join(' '))
						if (asked.kind === 'usage') {
							pushMessage('system', asked.text)
							return
						}
						if (slash.args.length === 0 && openAgentsScreenOn('team')) return
						const members = source.members()
						if (asked.kind === 'stop') {
							const wanted = asked.name.toLowerCase()
							const member = members.find((m) => m.name.toLowerCase() === wanted)
							if (!member) {
								pushMessage('system', `There is no teammate named ${asked.name}. /team lists them.`)
							} else if (member.state === 'stopped') {
								pushMessage('system', `${member.name} is already stopped.`)
							} else {
								pushMessage(
									'system',
									session?.stopSubagent?.(member.viewId)
										? `Asked ${member.name} to stop.`
										: `${member.name} could not be stopped from here.`,
								)
							}
							return
						}
						void source.tasks().then(
							(list) =>
								pushMessage(
									'system',
									(asked.kind === 'tasks'
										? teamTaskLines(list)
										: teamSummaryLines(members, list, Date.now())
									).join('\n'),
								),
							() => pushMessage('system', 'The team list could not be read.'),
						)
						return
					}
					case 'overview': {
						if (ctxRef.current.readCoordinator?.() !== true) {
							pushMessage('system', OVERVIEW_OFF_TEXT)
							return
						}
						const asked = parseOverviewCommand(slash.args.join(' '))
						if (asked.kind === 'usage') {
							pushMessage('system', asked.text)
							return
						}
						const project = overviewProjectOf(ctx.cwd)
						if (asked.kind === 'become') {
							overviewRef.current = true
							pushMessage('system', overviewStartedText(project.name))
							return
						}
						if (!overviewRef.current) {
							pushMessage(
								'system',
								'This conversation is not an Overview yet. /overview makes it one.',
							)
							return
						}
						// Only threads: a teammate that is not a thread is neither listed nor stopped here.
						const views =
							threadsControllerFor(project.id)?.list() ??
							savedThreadViews(fileThreadStore(threadsFileFor(ctx.cwd)).load(), project.id)
						if (asked.kind === 'threads') {
							pushMessage('system', overviewThreadLines(views).join('\n'))
							return
						}
						const wanted = asked.name.toLowerCase()
						const thread = views.find((view) => view.name.toLowerCase() === wanted)
						if (!thread) {
							pushMessage(
								'system',
								`There is no thread named ${asked.name}. /overview threads lists them.`,
							)
							return
						}
						const generation = conversationGenRef.current
						const open = () =>
							session
								?.openThreads?.({
									permissionMode: permissionModeRef.current,
									currentPermissionMode: () => permissionModeRef.current,
									onPermission: async (request) => {
										if (conversationGenRef.current !== generation)
											return { kind: 'reject', feedback: 'The owning conversation changed.' }
										const decision = await onPermission(request)
										if (!abortRef.current && !permissionResolveRef.current) setState('idle')
										return decision
									},
								})
								.catch(() => false)
						// Stopping or holding a thread must not be preceded by starting it, so those act on
						// the saved threads first and open them after.
						const first = asked.kind === 'stop' || asked.kind === 'pause'
						void (async () => {
							// After a restart nothing has opened the saved threads yet.
							if (first) session?.threadsWithoutConversation?.()
							else await open()
							const controller = threadsControllerFor(project.id)
							if (!controller) {
								pushMessage(
									'system',
									`${thread.name} is not running in this conversation. Ask the Overview to carry on with it.`,
								)
								return
							}
							const answer = await controller[asked.kind](thread.name)
							pushMessage(
								'system',
								answer.ok
									? `${thread.name}: ${{ stop: 'stopped', pause: 'paused', resume: 'carrying on', restart: 'starting over' }[asked.kind]}.`
									: answer.error,
							)
							if (first) await open()
						})()
						return
					}
					case 'tasks': {
						if (!session) {
							pushMessage('system', 'Background tasks are available once the conversation starts.')
							return
						}
						if (openAgentsScreenOn('tasks')) return
						openBackgroundTasks()
						return
					}
					case 'abandon': {
						void abandonActiveTurn(slash.reason)
						return
					}
					case 'provider-setup':
						if (state !== 'idle' || permission || choicePickerRef.current) {
							pushMessage(
								'system',
								'Provider setup is available once the current reply and prompts finish.',
							)
							return
						}
						setProviderSetup(true)
						return
					case 'turn-limits-set':
					case 'turn-limit-editor':
					case 'turn-limits-picker': {
						const currentLimits = resolveTurnGuards(
							ctxRef.current.limits,
							turnLimitsOverrideRef.current,
						)
						if (slash.kind === 'turn-limit-editor') {
							const scope = scopeRef.current
							if (!scope) {
								pushMessage('system', 'Reply limits are available once the conversation starts.')
								return
							}
							const field = TURN_LIMIT_FIELDS.find((field) => field.key === slash.key)!
							textPromptTokenRef.current += 1
							setTextPrompt({
								token: textPromptTokenRef.current,
								kind: 'turn-limit',
								limitKey: slash.key,
								title: `${field.label} (${slash.key === 'timeoutMs' ? 'ms; ' : ''}0 = unlimited)`,
								placeholder: field.hint,
								emptyNotice: 'Enter a value, or Esc to keep the current limit.',
								initialValue: String(currentLimits[slash.key]),
								sessionId: scope.sessionId,
							})
							return
						}
						if (slash.kind === 'turn-limits-set') {
							turnLimitsOverrideRef.current = {
								...turnLimitsOverrideRef.current,
								...slash.limits,
							}
						}
						const commands = turnLimitCommands(
							resolveTurnGuards(currentLimits, turnLimitsOverrideRef.current),
						)
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'command',
							title: 'Reply limits',
							notice: `${slash.kind === 'turn-limits-set' ? 'Updated. ' : ''}This conversation · new replies and their agents. Existing replies keep their limits.`,
							values: commands,
							options: commands.map((command) => ({
								label: command.label,
								description: command.description,
							})),
							windowSize: 5,
						})
						return
					}
					case 'settings-picker': {
						const commands: (CommandPickerEntry & { label: string })[] = [
							{
								name: 'model',
								label: 'Model',
								description: `${session?.providerSummary ?? 'No provider'} · ${autoActive && ctx.routing && !palDefinitionRef.current ? AUTO_MODEL_LABEL : (session?.modelSummary ?? 'No model')}. Change model or provider.`,
							},
							{
								name: 'effort',
								label: 'Reasoning effort',
								description: `${reasoningEffortRef.current ?? session?.reasoningEffortDefault ?? 'Model default'} · applies to future replies in this conversation.`,
								...(session?.reasoningEffortLevels === undefined
									? {
											problem: 'This model does not publish reasoning choices.',
										}
									: {}),
							},
							{
								name: 'permissions',
								label: 'Permissions',
								description: `${permissionModeLabel(permissionModeRef.current)} · this conversation.`,
							},
							{
								name: 'config limits',
								label: 'Reply limits',
								description: turnLimitCommands(
									resolveTurnGuards(ctxRef.current.limits, turnLimitsOverrideRef.current),
								)
									.slice(0, 3)
									.map((field) => `${field.label}: ${field.description}`)
									.join(' · '),
							},
							{
								name: 'status',
								label: 'Web & usage',
								description: `${session?.webSearchSummary ?? 'Not resolved'} · view tools, workspace and usage.`,
							},
							{
								name: 'setup',
								label: 'Provider setup',
								description:
									'Check installed CLIs and access; connect or install without leaving Namzu.',
							},
							{
								name: `config triggers ${composerTriggersOn ? 'off' : 'on'}`,
								label: 'Composer triggers',
								description: composerTriggersOn
									? 'On · hypermode and save-as-skill words act for their message. Select to turn off.'
									: 'Off · words in a message are only words. Select to turn on.',
							},
							{
								name: 'theme',
								label: 'Theme',
								description: `${THEME_CHOICES.find((choice) => choice.value === savedThemeSetting())?.label ?? 'Dark mode'} · pick the colors, with a preview.`,
							},
							{
								name: `config motion ${reducedMotion() ? 'off' : 'on'}`,
								label: 'Reduce motion',
								description: reducedMotion()
									? 'On · the working line and the composer stay still. Select to turn off.'
									: 'Off · the working line and the composer move. Select to turn on.',
							},
							{
								name: 'vim',
								label: 'Editor mode',
								description:
									editorMode === 'vim'
										? 'Vim · the message box uses vim keys. Select to switch to normal.'
										: 'Normal · the message box uses the usual keys. Select to switch to vim.',
							},
							{
								name: `config recap ${recapOn ? 'off' : 'on'}`,
								label: 'Session recap',
								description: recapOn
									? 'On · a one-line recap when you return after a few minutes away. Select to turn off.'
									: 'Off · no recap on return. Select to turn on.',
							},
							{
								name: `config tips ${spinnerTipsOn ? 'off' : 'on'}`,
								label: 'Tips',
								description: spinnerTipsOn
									? 'On · one short tip shows under the working row. Select to turn off.'
									: 'Off · no tip under the working row. Select to turn on.',
							},
							{
								name: `config showTurnDuration ${showTurnDuration ? 'off' : 'on'}`,
								label: 'Show turn duration',
								description: showTurnDuration
									? 'On · each reply ends with how long it took and when it finished. Select to turn off.'
									: 'Off · no time line after a reply. Select to turn on.',
							},
							{
								name: 'config sources',
								label: 'Setting sources',
								description: 'Show which configuration files and overrides are in use.',
							},
						]
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'command',
							title: 'Configuration',
							notice:
								'Model, reasoning, permission and reply-limit changes apply to this conversation.',
							values: commands,
							options: commands.map((command) => ({
								label: command.label,
								description: command.description,
								disabledReason: command.problem,
							})),
							windowSize: 8,
						})
						return
					}
					case 'goal-editor': {
						const scope = scopeRef.current
						if (!scope || !sessionsRef.current) {
							pushMessage('system', 'Goals require conversation history to be available.')
							return
						}
						textPromptTokenRef.current += 1
						setTextPrompt({
							token: textPromptTokenRef.current,
							kind: slash.edit ? 'goal-edit' : 'goal-create',
							title: slash.edit ? 'Edit goal' : 'Set a goal',
							placeholder: 'Describe the result you want; /goal pause stops automatic work.',
							emptyNotice: 'Describe the result you want, or press Esc to cancel.',
							initialValue: slash.edit ? (goalStatus?.objective ?? '') : '',
							sessionId: scope.sessionId,
						})
						return
					}
					case 'goal-picker': {
						const generation = conversationGenRef.current
						const request = {}
						setSelectedChoice(-1)
						setChoicePicker({
							kind: 'command',
							title: 'Goal',
							notice: 'Loading goal…',
							values: [],
							options: [],
							windowSize: 7,
							request,
						})
						void (async () => {
							try {
								const sessions = sessionsRef.current
								const scope = scopeRef.current
								if (!sessions || !scope) {
									setChoicePicker(null)
									pushMessage('system', 'Goals require conversation history to be available.')
									return
								}
								const goal = conversationMaterializedRef.current
									? await sessions.goals.getGoal(scope.sessionId, sessions.tenantId)
									: null
								if (
									appLifetime.signal.aborted ||
									conversationGenRef.current !== generation ||
									choicePickerRef.current?.request !== request
								)
									return
								setGoalStatus(goal)
								const commands: CommandPickerEntry[] = goal
									? [
											{
												name: 'goal status',
												description: 'View goal progress and continuation status.',
											},
											{
												name: 'goal edit',
												description: 'Change the objective.',
											},
											...(goal.phase === 'complete'
												? []
												: [
														goal.phase === 'active' && goalActivation.isArmed(scope.sessionId, goal)
															? {
																	name: 'goal pause',
																	description:
																		'Stop automatic continuation after the current reply.',
																}
															: {
																	name: 'goal resume',
																	description: 'Continue working automatically toward this goal.',
																},
													]),
											{
												name: 'goal clear',
												description: 'Remove this goal and stop its automatic continuation.',
											},
										]
									: [
											{
												name: 'goal set',
												description: 'Set an objective and start automatic continuation.',
											},
										]
								setSelectedChoice(0)
								setChoicePicker({
									kind: 'command',
									back: choicePickerRef.current?.back,
									title: 'Goal',
									notice: goal
										? `${goal.phase} · ${goalSpentSentence(goal)} · ${goal.objective}`
										: 'No goal set for this conversation.',
									values: commands,
									options: commands.map((command) => ({
										label: `/${command.name}`,
										description: command.description,
									})),
									windowSize: 7,
								})
							} catch (error) {
								if (
									!appLifetime.signal.aborted &&
									conversationGenRef.current === generation &&
									choicePickerRef.current?.request === request
								) {
									setChoicePicker(null)
									pushSystem('error', explainFailure(error, 'Could not load goal.'))
								}
							} finally {
								wakeGoalDriver()
							}
						})()
						return
					}
					case 'clear-screen':
						void printLiveRowsBeforeClear().then(() => {
							settleAllRef.current = false
							setMessages([])
							resetTranscript()
						})
						return
					case 'composer-draft':
						composerDraftTokenRef.current += 1
						setComposerDraft({
							token: composerDraftTokenRef.current,
							text: slash.text,
						})
						return
					case 'new-conversation':
						void startFreshConversation(slash.clearScreen)
						return
					case 'archive-picker': {
						if (!sessionsRef.current || !scopeRef.current?.sessionId) {
							pushMessage(
								'system',
								'Cannot archive this conversation because it is not being saved.',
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
								'A reply, queued message, summary or export is still running. Wait for it to finish, then archive.',
							)
							return
						}
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'archive-conversation',
							title: 'Archive this conversation?',
							notice:
								'History remains on disk for inspection, but the conversation becomes read-only and disappears from /resume.',
							values: ['cancel', 'archive'],
							options: [
								{
									label: 'No, keep conversation',
									description: 'Return without changing the saved history',
								},
								{
									label: 'Yes, archive and exit',
									description:
										stoppedByExit().lines.length > 0
											? 'Make this conversation read-only, stop what is listed and leave Namzu'
											: 'Make this conversation read-only and leave Namzu',
								},
							],
						})
						return
					}
					case 'exit':
						exitWithSummary()
						return
					case 'repick':
						if (
							state !== 'idle' ||
							pendingModelSwitchRef.current ||
							abortRef.current !== null ||
							hasUnsettledTurn() ||
							(roundQueueRef.current.items().length > 0 &&
								roundQueueRef.current.pause() === null) ||
							permissionResolveRef.current !== null ||
							compactingRef.current ||
							conversationMutationRef.current !== null ||
							exportingRef.current
						) {
							// The full-screen chooser would hide the reply, so beside the
							// stream it is a panel over the current provider's models.
							void openLiveModelPicker()
							return
						}
						// Opened as a choice, not as a repair. A launch-time refusal
						// left on screen here would explain a problem that has since
						// been solved — the session behind this picker is running.
						setPickerNotice(null)
						setKeyEntryFor(null)
						setPickerDetected(null)
						setPickerSelectionKind('provider-and-model')
						setPickerInitialView('models')
						chooserDraftRef.current = keybindingDraftRef.current
						setPhase('picker')
						return
					case 'permission-mode': {
						applyPermissionMode(slash.mode)
						// `/plan <description>`: once the mode is in force the
						// description goes on as the next message, the way a
						// typed one does.
						if (slash.thenPrompt !== undefined && permissionModeRef.current === slash.mode) {
							outgoing = slash.thenPrompt
							break
						}
						return
					}
					case 'side-question':
						openSideChat(slash.question)
						return
					case 'permission-mode-picker': {
						if (!session?.hasProvider) {
							pushMessage('system', 'Choose a model before changing permissions.')
							return
						}
						const picker = permissionPicker(
							permissionModeRef.current,
							false,
							permissionAvailability(),
							sandboxShellRef.current,
						)
						setSelectedChoice(
							Math.max(
								0,
								picker.options.findIndex((option) => option.current),
							),
						)
						setChoicePicker(picker)
						return
					}
					case 'reasoning-effort': {
						applyEffortChoice({
							command: dispatch.trim(),
							effort: slash.effort ?? null,
							...(slash.hypermode !== undefined ? { hypermode: slash.hypermode } : {}),
						})
						return
					}
					case 'reasoning-effort-picker': {
						const levels = session?.reasoningEffortLevels
						if (!session?.hasProvider || levels === undefined) {
							pushMessage(
								'system',
								'No exact reasoning-effort menu is available for the current model.',
							)
							return
						}
						const values: readonly (ReasoningEffort | undefined)[] = [undefined, ...levels]
						const current = reasoningEffortRef.current
						setSelectedChoice(
							Math.max(
								0,
								values.findIndex((value) => value === current),
							),
						)
						const effortChooser = reasoningEffortPicker(
							session,
							current,
							false,
							hypermodeRef.current,
							hypermodeRefusal(ctx) !== undefined,
						)
						if (effortChooser) chooserDraftRef.current = keybindingDraftRef.current
						setChoicePicker(effortChooser ?? null)
						return
					}
					case 'auth': {
						if (palDefinitionRef.current) {
							pushMessage('system', 'A Pal keeps its own sign-in, so /auth does not apply here.')
							return
						}
						if (slash.add) accountActionsRef.current?.startAdd()
						else if (slash.name) accountActionsRef.current?.switchByName(slash.name)
						else accountActionsRef.current?.open()
						return
					}
					case 'login':
						void startOrFinishLogin(slash.pasted, slash.provider)
						return
					case 'logout': {
						if (slash.target) {
							removeStoredCredential(slash.target)
							return
						}
						const choices = [
							...(readStoredSubscriptionCredential() ? (['anthropic'] as const) : []),
							...(readStoredCodexCredential() ? (['codex'] as const) : []),
							...(readStoredGoogleApiKey() ? (['google'] as const) : []),
							...(readStoredM365Credential() ? (['m365copilot'] as const) : []),
							...listStoredApiKeyProviders().map((id) => `key:${id}` as ApiKeyLogoutTarget),
						]
						if (choices.length === 0) {
							removeStoredCredential('all')
							return
						}
						if (choices.length === 1) {
							removeStoredCredential(choices[0] as NonNullable<(typeof choices)[number]>)
							return
						}
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'credential-logout',
							title: 'Choose a stored credential to remove',
							notice:
								'Only credentials created by Namzu are listed. Sign-ins owned by other tools are left alone.',
							values: choices,
							options: choices.map((choice) => ({
								label:
									choice === 'anthropic'
										? 'Claude'
										: choice === 'codex'
											? 'Codex'
											: choice === 'google'
												? 'Gemini API key'
												: choice === 'm365copilot'
													? 'Microsoft 365 Copilot'
													: `${PROVIDER_REGISTRY[choice.slice(4) as ProviderId].label} API key`,
								description:
									choice === 'anthropic'
										? 'Remove only Namzu’s Claude subscription.'
										: choice === 'codex'
											? 'Remove only Namzu’s Codex subscription.'
											: choice === 'google'
												? 'Remove only Namzu’s saved Gemini API key.'
												: choice === 'm365copilot'
													? 'Remove only Namzu’s Microsoft 365 Copilot sign-in.'
													: 'Remove only the API key Namzu saved for this provider.',
							})),
						})
						return
					}
					case 'remember':
						if (slash.scope === 'project') {
							void rememberProjectNote(slash.text, slash.memoryType)
							return
						}
						try {
							const saved = appendMemoryWithStatus(slash.text, {
								scope: slash.scope,
								cwd: ctx.cwd,
							})
							pushMessage('system', renderMemorySaveResult(saved, slash.text))
						} catch (err) {
							pushSystem('error', explainFailure(err, 'Could not save memory.'))
						}
						return
					case 'import-notes': {
						if (!session?.importCuratedNotes) {
							pushMessage(
								'system',
								'Stored memory is not open yet; /memory import-notes works once a conversation has started.',
							)
							return
						}
						void session.importCuratedNotes().then(
							(report) => pushMessage('system', report),
							(err: unknown) => pushSystem('error', explainFailure(err, 'Notes were not copied.')),
						)
						return
					}
					case 'manage-memory': {
						const manage = session?.storedMemories
						if (!session || !manage) {
							pushMessage(
								'system',
								'Stored memory is not open yet; /memory works once a conversation has started.',
							)
							return
						}
						const owner = session
						void manage.load().then(
							(items) => {
								if (slash.all) {
									if (items.length === 0) {
										pushMessage('system', 'There is no stored memory to delete.')
										return
									}
									setSelectedChoice(0)
									setChoicePicker(memoryAllConfirm(owner, items))
									return
								}
								if (slash.recorded) {
									if (recordedMemories(items).length === 0) {
										pushMessage('system', 'Nothing was recorded by turns.')
										return
									}
									setSelectedChoice(1)
									setChoicePicker(memoryRecordedConfirm(owner, items))
									return
								}
								if (slash.target !== undefined) {
									const found = matchMemories(items, slash.target)
									if (found.length === 0) {
										pushMessage('system', `No memory named “${slash.target}”. /memory lists them.`)
									} else if (found.length > 1) {
										pushMessage(
											'system',
											`More than one memory matches “${slash.target}”:\n${listMatches(found)}`,
										)
									} else if (found[0]) {
										setSelectedChoice(1)
										setChoicePicker(memoryDeleteConfirm(owner, items, found[0]))
									}
									return
								}
								if (items.length === 0) {
									void memoryReport(owner, ctx.cwd).then((report) =>
										pushMemoryReport(report, pushMessage, pushSystem),
									)
									return
								}
								setSelectedChoice(0)
								setChoicePicker(memoryListPicker(owner, items))
							},
							(err: unknown) =>
								pushSystem('error', explainFailure(err, 'Memory could not be listed.')),
						)
						return
					}
					case 'tidy-memory': {
						const manage = session?.storedMemories
						if (!manage?.tidy) {
							pushMessage(
								'system',
								'Stored memory is not open yet; /memory tidy works once a conversation has started.',
							)
							return
						}
						void manage.tidy().then(
							(text) => pushMessage('system', text),
							(err: unknown) => pushSystem('error', explainFailure(err, 'Memory was not tidied.')),
						)
						return
					}
					case 'show-memory': {
						void memoryReport(session, ctx.cwd).then((report) =>
							pushMemoryReport(report, pushMessage, pushSystem),
						)
						return
					}
					case 'list-skills': {
						// The session's directory, not the process's — the same
						// distinction the headless commands get from `--cwd`. They are
						// the same value today, and were the same value in `exec --json`
						// too until they were not.
						const skills = discoverSkills({
							cwd: ctx.cwd,
							...(ctx.skills ? { config: ctx.skills } : {}),
						})
						if (skills.length === 0) {
							pushMessage('system', NO_SKILLS_FOUND)
							return
						}
						const activeNames = new Set(activeSkills.map((s) => s.name))
						pushMessage('system', renderSkillRoster(skills, activeNames))
						return
					}
					case 'plugins': {
						const plugins = session?.plugins?.list() ?? []
						if (slash.name) {
							const plugin = plugins.find((item) => item.name === slash.name)
							pushMessage(
								'system',
								plugin
									? pluginDetails(plugin)
									: `Plugin "${slash.name}" is not loaded in this conversation. Use /plugin to inspect availability.`,
							)
						} else if (slash.list && (plugins.length === 0 || !session)) {
							pushMessage('system', emptyPluginReport(ctx.plugins, ctx.cwd))
						} else if (slash.list) {
							pushMessage(
								'system',
								`Plugins\n${plugins
									.map((plugin) => {
										const option = pluginOption(plugin)
										return `${option.label} · ${option.description}`
									})
									.join('\n')}`,
							)
						} else {
							setSelectedChoice(0)
							setPluginScreen(openPluginScreen(pluginScreenInputs(session)))
							setChoicePicker({ kind: 'plugin-screen', title: 'Plugins', values: [], options: [] })
						}
						return
					}
					case 'skills-manager': {
						const skills = discoverSkills({
							cwd: ctx.cwd,
							...(ctx.skills ? { config: ctx.skills } : {}),
						})
						if (skills.length === 0) {
							pushMessage('system', NO_SKILLS_FOUND)
							return
						}
						setSelectedChoice(0)
						setSkillsManager(
							openSkillsManager(
								skills,
								ctx.skills?.disabled,
								ctx.skills?.overrides,
								localSkillOverrideKeys(ctx.cwd),
							),
						)
						setChoicePicker({
							kind: 'skills-manager',
							title: 'Skills',
							values: [],
							options: [],
						})
						return
					}
					case 'load-skill': {
						activateSkill(slash.name)
						return
					}
					case 'new-skill':
					case 'save-skill': {
						const creator = discoverSkills({
							cwd: ctx.cwd,
							...(ctx.skills ? { config: ctx.skills } : {}),
						}).find((skill) => skill.name === SKILL_CREATOR_SKILL)
						if (!creator || creator.problem || creator.invocation === 'operator') {
							pushMessage(
								'system',
								`The ${SKILL_CREATOR_SKILL} skill is not available to the model here${creator?.problem ? ` (${creator.problem})` : ''}. Turn the built-in skills back on (skills.builtin) or write a SKILL.md by hand under ~/.namzu/skills/<name>/.`,
							)
							return
						}
						// Falls through to the queue-or-send a typed message takes, as
						// `prompt` does below.
						skillFlow = true
						if (slash.kind === 'new-skill') outgoing = newSkillPrompt(slash.idea)
						else {
							outgoing = learnSkillPrompt(slash.name)
							// The proposal was taken up: this conversation proposes no
							// more, and the ignored-in-a-row count starts again.
							conversationLearning().proposed = true
							const home = resolveNamzuHome()
							const ledger = readSuggestionLedger(home)
							if (ledger.unanswered > 0) writeSuggestionLedger(home, { ...ledger, unanswered: 0 })
						}
						break
					}
					case 'skill-suggestions': {
						// The session follows the choice whatever the files say; the
						// message says whether a later start will too.
						skillSuggestOverrideRef.current = slash.on
						if (slash.on) writeSuggestionLedger(resolveNamzuHome(), FRESH_LEDGER)
						const profile = ctx.configDebug?.selectedProfile?.name
						pushMessage(
							'system',
							setSkillSuggestions(slash.on, {
								cwd: ctx.cwd,
								...(profile ? { profile } : {}),
							}).message,
						)
						return
					}
					case 'resume':
						void doResume(slash.query)
						return
					case 'unarchive':
						void doUnarchive()
						return
					case 'title':
						void doTitle(slash.title, slash.clear)
						return
					case 'fork':
						void doFork(slash.title)
						return
					case 'worktree': {
						const [verb = 'list', label, extra] = slash.args
						const notice = (content: string) => pushMessage('system', terminalDisplayText(content))
						if (
							!(
								(verb === 'list' && label === undefined) ||
								(verb === 'create' && extra === undefined) ||
								(verb === 'fork' && extra === undefined) ||
								(verb === 'resume' && label !== undefined && extra === undefined)
							)
						) {
							pushMessage(
								'system',
								'Usage: /worktree [list|create [name]|fork [name]|resume <name>]',
							)
							return
						}
						if (
							verb === 'fork' &&
							(abortRef.current || hasUnsettledTurn() || roundQueueRef.current.items().length > 0)
						) {
							pushMessage(
								'system',
								'Wait for the current reply and queued messages to finish before forking to a worktree.',
							)
							return
						}
						if (conversationMutationRef.current) return
						if (verb === 'fork') {
							conversationMutationRef.current = 'fork'
							setConversationMutation('fork')
						}
						void (async () => {
							// Only a verb that makes a worktree reaches a hook. With no
							// conversation yet, the configured hooks run on a runtime of their own.
							let hookRuntime: Awaited<ReturnType<typeof openWorktreeHookRuntime>> | undefined
							try {
								if (verb === 'create' || verb === 'fork') {
									hookRuntime = session?.worktreeHooks
										? {
												hooks: session.worktreeHooks,
												close: async () => undefined,
											}
										: await openWorktreeHookRuntime({ hooks: initialCtx.hooks }, ctx.cwd, notice)
								}
								const manager = await openManagedWorktrees(ctx.cwd, {
									...(hookRuntime?.hooks
										? { hooks: hookRuntime.hooks.host, onNotice: hookRuntime.hooks.onNotice }
										: {}),
								})
								if (verb === 'list') {
									const items = await manager.list()
									notice(
										items.length === 0
											? 'No managed worktrees in this repository.'
											: items
													.map(
														(item) =>
															`${item.label}: ${item.path}${item.dirty ? ' (uncommitted files)' : ''}`,
													)
													.join('\n'),
									)
								} else if (verb === 'create') {
									const created = await manager.create(label)
									notice(
										created.madeByHook
											? `Created a worktree at ${created.path} with a worktree_create hook. Open it in a new terminal: ${worktreeOpenHint(created.path)}`
											: `Created ${created.branch}. Open it in a new terminal: ${worktreeOpenHint(created.path)}${created.sourceDirty ? '\nUncommitted files stayed in this checkout.' : ''}`,
									)
								} else if (verb === 'fork') {
									const scope = await materializeConversation()
									if (!scope) throw new Error('Conversation history is unavailable in this folder.')
									await persistenceTailRef.current
									const forked = await manager.fork(scope.sessionId, label)
									notice(
										`Forked ${forked.copied} messages into ${displayConversationTitle(forked.title)}. Open the new checkout in a new terminal: ${worktreeOpenHint(forked.path, forked.conversationId)}${forked.sourceDirty ? '\nUncommitted files stayed in this checkout.' : ''}`,
									)
								} else if (label) {
									const target = await manager.resume(label)
									notice(
										`Open ${label} in a new terminal: ${worktreeOpenHint(target.worktree.path, target.conversationId)}`,
									)
								}
							} catch (error) {
								notice(explainFailure(error, 'Could not set up the worktree.'))
							} finally {
								await hookRuntime?.close().catch(() => undefined)
								if (verb === 'fork') {
									conversationMutationRef.current = null
									setConversationMutation(null)
								}
							}
						})()
						return
					}
					case 'restore':
						void doRestore(slash.turn)
						return
					case 'rewind':
						openPromptEditor()
						return
					case 'add-dir': {
						const dirs = session?.directories
						if (!dirs) {
							pushMessage('system', 'No conversation yet; /add dir works once one has started.')
							return
						}
						void dirs
							.add(slash.path, {
								// Outside the working directory, adding it lets every file
								// tool reach it unasked, so it is asked about once here.
								approve: (absolute) => {
									if (questionRef.current) {
										pushMessage(
											'system',
											'Answer the open question first; /add dir asks one of its own.',
										)
										return Promise.resolve(false)
									}
									return askQuestion({
										questionId: `add-dir:${absolute}`,
										question: `Let the file tools read and write ${absolute} for this conversation?`,
										header: 'Outside the working directory',
										options: [
											{
												id: 'yes',
												label: 'Yes, add it',
												description:
													'File tools reach it without asking again; a sandboxed reply binds it read-write.',
											},
											{ id: 'no', label: 'No', description: 'Leave it out' },
										],
										multiSelect: false,
										allowFreeText: false,
									}).then(
										(answer) =>
											answer.kind === 'answer' && answer.selectedOptionIds.includes('yes'),
									)
								},
							})
							.then((result) => {
								pushMessage(
									'system',
									result.added
										? `Added ${result.path}. The file tools reach it by absolute path from the next reply; a sandboxed reply binds it read-write.`
										: `Not added: ${result.path} — ${result.reason ?? 'refused'}`,
								)
							})
						return
					}
					case 'mcp-control': {
						pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
						controlToolServers(slash.verb, slash.target)
						return
					}
					case 'mcp-person': {
						if (mcpCommandInFlightRef.current || state !== 'idle' || abortRef.current) {
							pushMessage(
								'system',
								'Wait for the current reply or MCP request to finish before selecting MCP content.',
							)
							return
						}
						takeToolServerSwitches(session)
						const generation = conversationGenRef.current
						mcpCommandInFlightRef.current = true
						setState('thinking')
						void (async () => {
							try {
								const actions = session?.mcpActions?.({
									signal: appLifetime.signal,
									onPermission: (request) =>
										conversationGenRef.current === generation
											? onPermission(request)
											: Promise.resolve({ kind: 'reject' as const }),
								})
								const outcome = await mcpPersonCommand(slash.args, actions)
								if (
									conversationGenRef.current !== generation ||
									appLifetime.signal.aborted ||
									!outcome
								)
									return
								if (outcome.kind === 'message') pushMessage('system', outcome.text)
								else {
									// Bypass handleSubmit: remote content is data, not another
									// slash command, @file read, trigger or typed instruction.
									advanceQueueContinuation()
									enqueueQueued({
										kind: 'human',
										text: value,
										mcpContext: outcome.text,
									})
								}
							} finally {
								mcpCommandInFlightRef.current = false
								if (
									conversationGenRef.current === generation &&
									!abortRef.current &&
									!permissionResolveRef.current
								)
									setState('idle')
							}
						})()
						return
					}
					case 'prompt': {
						// Hooks that hear of the command come first, then the skill's own hooks,
						// then the shell commands its text holds, so a hook that blocks the
						// expansion leaves no side effect and the skill's own guards cover its own
						// commands. The line is then submitted again with their results in place;
						// that second pass finds them in `expansionAnsweredRef` and
						// `shellExpandedSlot`. A command that fails, or is refused, is said and
						// nothing is sent.
						let promptText = slash.text
						const lifecycleHooks = session?.lifecycleHooks
						const skillShell = slash.shell ? session?.skillShell : undefined
						const expansionHooks = slash.expansion ? lifecycleHooks : undefined
						const answered =
							expansionAnsweredRef.current?.line === dispatch ? expansionAnsweredRef.current : null
						const loadedText = shellExpandedSlot.take(dispatch)
						if (loadedText === undefined && (skillShell || (expansionHooks && answered === null))) {
							const shell = slash.shell
							const expansion = slash.expansion
							const carried = slash.skillHooks
							const generation = conversationGenRef.current
							void (async () => {
								const loaded = await loadTypedCommand({
									...(expansionHooks && expansion
										? {
												expansion: () =>
													expansionHooks.userPromptExpansion(
														{ expansionType: 'slash_command', ...expansion },
														slash.text,
													),
											}
										: {}),
									...(skillShell && shell
										? {
												...(carried ? { attachHooks: () => attachSkillHooks(carried) } : {}),
												expand: () =>
													skillShell.expand({
														text: slash.text,
														name: shell.name,
														origin: shell.origin,
														invokedBy: 'user',
														...(shell.allowedTools ? { allowedTools: shell.allowedTools } : {}),
														...(shell.directory ? { directory: shell.directory } : {}),
														// The mode as it is now: plan and strict refuse here as they do for `bash`.
														mode: () => permissionModeRef.current,
														signal: appLifetime.signal,
													}),
											}
										: {}),
								})
								if (conversationGenRef.current !== generation) return
								if (loaded.kind === 'blocked') {
									shellExpandedSlot.clear()
									pushMessage(
										'system',
										`A hook stopped /${expansion?.commandName ?? slash.shell?.name ?? ''}: ${loaded.reason}`,
									)
									return
								}
								if (loaded.kind === 'failed') {
									if (appLifetime.signal.aborted) return
									pushMessage(
										'system',
										`/${shell?.name ?? ''} did not load: ${loaded.error instanceof Error ? loaded.error.message : String(loaded.error)}`,
									)
									return
								}
								expansionAnsweredRef.current = {
									line: dispatch,
									...(loaded.context !== undefined ? { context: loaded.context } : {}),
								}
								const entry = shellExpandedSlot.put(dispatch, loaded.text ?? slash.text)
								handleSubmitRef.current?.(value, attachments, mode, meta)
								// Turned aside on the way (queued, blocked): the text is not kept for a later
								// typing of the same line.
								shellExpandedSlot.settle(entry)
								if (!entry.used) {
									expansionAnsweredRef.current = null
									// The line was not sent, so the skill it names is not in use: its hooks go.
									loaded.hooks?.remove()
								}
							})()
							return
						}
						if (answered !== null || loadedText !== undefined) {
							expansionAnsweredRef.current = null
							shellExpandedSlot.clear()
							if (loadedText !== undefined) promptText = loadedText
							outgoing = answered?.context ? `${promptText}\n\n${answered.context}` : promptText
						} else {
							shellExpandedSlot.clear()
							outgoing = promptText
						}
						if (slash.skillHooks) attachSkillHooks(slash.skillHooks)
						break
					}
					case 'none':
						return
					case 'host-command': {
						// A person's bare `/schedule` opens the screen; a command the model ran
						// for them, and `/schedule list`, print text.
						if (
							slash.name === 'schedule' &&
							commandCaptureRef.current === null &&
							openScheduleScreen(slash.args)
						)
							return
						const scheduleSettled = scheduleRef.current?.handleSlash(
							slash.name,
							slash.args,
							slash.text,
						)
						if (scheduleSettled) {
							// The tool waits for the command to finish, as for the others.
							hostCommandSettledRef.current = scheduleSettled
							return
						}
						// Dispatched through the kernel's registry, built with what
						// THIS session can answer from. The descriptors used for
						// the merge above carry no store — they are names — so the
						// registry is rebuilt here with the live one.
						const generation = conversationGenRef.current
						const goalCommand = slash.name === 'goal'
						if (goalCommand) goalCommandInFlightRef.current = true
						const hostCommandSettled = (async () => {
							let goalCommandReleased = false
							const releaseGoalCommand = () => {
								if (!goalCommand || goalCommandReleased) return
								goalCommandReleased = true
								goalCommandInFlightRef.current = false
								wakeGoalDriver()
							}
							try {
								// Typed by the person, never run for the model: approving a list of
								// commands Namzu runs by itself is theirs to do, after reading it.
								if (isGoalApproveGatesLine(slash.name, slash.args)) {
									releaseGoalCommand()
									pushMessage(
										'system',
										approveGatesCommand({
											config: ctxRef.current.goal,
											namzuHome: resolveNamzuHome(),
											cwd: trustedCwdRef.current,
											trusted: isTrusted(trustedCwdRef.current),
											...(slash.args[2] !== undefined ? { key: slash.args[2] } : {}),
										}),
									)
									return
								}
								if (goalCommand) await materializeConversation()
								const durableSessions = sessionsRef.current
								const sessionScope = scopeRef.current
								const registry = new HostCommandRegistry()
								registry.register(
									kernelHostCommands({
										allowedAgentIds: session?.agentIds ?? [],
										...(durableSessions && sessionScope && conversationMaterializedRef.current
											? {
													goal: {
														store: durableSessions.goals,
														sessionId: sessionScope.sessionId,
														tenantId: durableSessions.tenantId,
														activation: goalActivation,
														...(ctxRef.current.goal?.confirmedBy
															? { defaultConfirmedBy: ctxRef.current.goal.confirmedBy }
															: {}),
														defaults: goalDefaults(ctxRef.current.goal, {
															trusted: isTrusted(trustedCwdRef.current),
															isApproved: (entries) =>
																isGoalGateListApproved(
																	resolveNamzuHome(),
																	trustedCwdRef.current,
																	entries,
																),
															approvalKey: (entries) =>
																goalGateShortKey(trustedCwdRef.current, entries),
														}),
													},
												}
											: {}),
									}),
								)
								const outcome = await registry.dispatch(
									`/${slash.name} ${slash.args.join(' ')}`.trim(),
								)
								// The dispatch result is the durable boundary. Release the input
								// gate before publishing that result: once the operator can see a
								// completed `/goal` row, the next goal command must be admissible.
								// Keeping the gate until `finally` left one render-sized window in
								// which a visible success was followed by "still reaching durable
								// state" when the operator immediately typed `/goal resume`.
								releaseGoalCommand()
								// A late readout from the conversation just left must not be
								// painted as state of the one now on screen.
								if (conversationGenRef.current !== generation) return
								pushMessage(
									'system',
									outcome
										? renderOutcome(outcome)
										: `/${slash.name} is registered but this conversation cannot run it.`,
								)
							} catch (error) {
								if (conversationGenRef.current !== generation) return
								pushSystem('error', explainFailure(error, `Could not run /${slash.name}.`))
							} finally {
								releaseGoalCommand()
							}
						})()
						hostCommandSettledRef.current = hostCommandSettled
						return
					}
					case 'feedback-picker': {
						const target = lastAssistantMessage.current
						if (!target || target.messageId !== slash.messageId) {
							pushMessage('system', 'Nothing to rate yet.')
							return
						}
						const values = ['good', 'bad'] as const
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'feedback-rating',
							title: 'Rate the latest answer',
							messageId: target.messageId,
							sessionId: target.sessionId,
							values,
							options: [
								{
									label: 'good',
									description: 'The answer was useful and correct.',
								},
								{ label: 'bad', description: 'The answer needs improvement.' },
							],
						})
						return
					}
					case 'feedback': {
						const target = lastAssistantMessage.current
						if (!target || target.messageId !== slash.messageId) {
							pushMessage('system', 'Nothing to rate yet.')
							return
						}
						recordFeedback(target.sessionId, slash.messageId, slash.rating, slash.note)
						return
					}
					case 'review': {
						if (slash.instructions) {
							// Custom instructions are already operator-authored model input.
							// They take the ordinary FIFO below rather than a second send path.
							outgoing = slash.instructions
							break
						}
						const values: readonly ReviewPreset[] = [
							'base-branch',
							'uncommitted',
							'commit',
							'custom',
						]
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'review-preset',
							title: 'Select a review preset',
							values,
							options: [
								{
									label: 'Base branch',
									description: 'Review the current work as a branch comparison.',
								},
								{
									label: 'Uncommitted',
									description: 'Review staged, unstaged, and untracked changes.',
								},
								{
									label: 'Commit',
									description: 'Review one recent commit.',
								},
								{
									label: 'Custom',
									description: 'Write exact review instructions in the composer.',
								},
							],
						})
						return
					}
					case 'context': {
						pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
						// Typed while a reply runs, the numbers are the last finished reply's:
						// usage, compaction and the model history settle when a reply ends.
						if (state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()) {
							pushMessage(
								'system',
								'Numbers are as of the last finished reply; the running reply is not counted yet.',
								false,
								'⎿',
							)
						}
						// The grid is built after an await; a reply that streams meanwhile
						// writes rows with later ids, so the grid goes in ahead of them.
						const anchorId = idRef.current
						void (async () => {
							const view = await buildContextRow({
								usage,
								compaction: slashCtx.compaction,
								details: slash.details,
								// A compaction or a summary since the last reply made its size stale.
								sizeOutOfDate: contextHiddenRef.current,
								session,
								messages: modelHistoryRef.current,
								cwd: ctx.cwd,
								columns: terminal.columns,
								model: slashCtx.modelSummary ?? undefined,
								providerId: currentProvider,
								mcp: slashCtx.mcp(),
								skillsConfig: ctx.skills,
							})
							if (typeof view === 'string') {
								pushMessage('system', view, false, '⎿')
								return
							}
							const row = {
								id: nextId(),
								role: 'system' as const,
								content: view.text,
								contextView: view,
							}
							setMessages((previous) => {
								const later = previous.findIndex((message) => {
									const n = /^m(\d+)$/.exec(message.id)
									return n !== null && Number(n[1]) > anchorId
								})
								return later < 0
									? [...previous, row]
									: [...previous.slice(0, later), row, ...previous.slice(later)]
							})
						})()
						return
					}
					case 'diff': {
						const { source } = slash
						const load = async (from: DiffSource, signal?: AbortSignal) => {
							if (from !== 'turn') {
								const { workspaceDiff } = await import('./workspace-diff.js')
								return workspaceDiff(ctxRef.current.cwd)
							}
							const { readLatestTurnId, turnChanges } = await import('./turn-changes.js')
							return turnChanges(
								session?.checkpoints,
								async () => {
									const sessions = sessionsRef.current
									const id = scopeRef.current?.sessionId
									if (!sessions || !id || !conversationMaterializedRef.current) return undefined
									return readLatestTurnId(conversationLogPath(sessions, id), id)
								},
								signal,
							)
						}
						// A command the model ran prints; the person's opens the screen.
						const printed = commandCaptureRef.current !== null
						const generation = conversationGenRef.current
						// Not awaited by the key press: a git invocation is not something to block it on.
						const shown = (async () => {
							const set = await load(source)
							if (generation !== conversationGenRef.current) return
							const nothing =
								set.kind === 'unavailable' || (set.files.length === 0 && set.problems.length === 0)
							// Nothing to scroll, so one line says it; a pending question keeps the screen.
							if (!printed && !nothing) {
								const { DiffScreen: Screen } = await import('./DiffScreen.js')
								if (generation !== conversationGenRef.current) return
								setDiffScreen({ source, set, load, Screen })
								return
							}
							const { renderChanges } = await import('./workspace-diff.js')
							const { summary, detail, diff } = renderChanges(set)
							// Through the one row writer, so a long diff is numbered and Ctrl+O opens it.
							pushMessage(
								'system',
								summary,
								false,
								undefined,
								detail.length > 0 ? detail : undefined,
								undefined,
								undefined,
								undefined,
								undefined,
								undefined,
								diff,
							)
						})()
						if (printed) hostCommandSettledRef.current = shown
						return
					}
					case 'compact': {
						// The command as typed first, so the result below it says what it answers
						// and both stay where /compact ran.
						pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
						if (!session) {
							pushMessage('system', 'Nothing to summarise yet.')
							return
						}
						if (abortRef.current || state !== 'idle' || hasUnsettledTurn()) {
							pushMessage(
								'system',
								'A reply is still running or being saved. Summarising now would summarise a conversation while its next message is being written — wait for it to finish, or press esc to stop it and wait for what it wrote to be saved.',
							)
							return
						}
						if (compactingRef.current) return
						compactingRef.current = true
						setCompacting(true)
						setState('thinking')
						// Fire-and-forget, the same shape `feedback` above uses: this
						// switch is synchronous while compaction and its optional
						// verifier are asynchronous. The transcript reports the outcome.
						void (async () => {
							try {
								// The same lossless record `runTurn` reads — including an earlier
								// compaction summary and attachments. The transcript is only its
								// rendered view and is never rebuilt into history.
								const historyBefore = modelHistoryRef.current
								const result = await session.compact(historyBefore, slash.instructions)
								if (!result) {
									// Not an error, and not silence: a conversation too short
									// to shed anything is a real answer to a question the
									// operator asked on purpose.
									pushSystem('notice', NOTHING_TO_COMPACT_TEXT)
									return
								}

								// Durable first, screen second: for a conversation in a log,
								// `session.compact` has already appended the compaction record
								// the next `/resume` folds, before it returned.
								const durable = Boolean(
									sessionsRef.current && scopeRef.current && conversationMaterializedRef.current,
								)
								modelHistoryRef.current = [...result.messages]
								idleCompactionRef.current?.compactor.contextChanged()

								// How many user/assistant turns survived the pass.
								// `keepRecentRows` explains why the transcript is trimmed
								// to match rather than rebuilt from `result.messages`.
								const keptTurns = result.messages.filter(
									(m) => m.role === 'user' || m.role === 'assistant',
								).length

								// The turns that survive stay in order, then the command and its
								// result where /compact ran. Rows dropped from the front are already
								// printed by `<Static>`, so remount the projection just as `/resume`
								// does when it replaces the log.
								const resultLine = compactResultLine({
									shed: result.shed,
									tokensBefore: estimateHistoryTokens(historyBefore),
									tokensAfter: estimateHistoryTokens(result.messages),
								})
								// The default screen keeps every row already printed (they are the record
								// of what was said, and the terminal's scrollback is the person's): the row
								// below says they are summarised for the model, and the conversation goes on
								// under it. Fullscreen owns its screen and redraws the trimmed list.
								if (fullscreenOn) resetTranscript()
								setMessages((prev) => {
									const kept = fullscreenOn ? keepRecentRows(prev, keptTurns) : prev
									const summaryRow: TranscriptMessage = {
										id: `compact-${Date.now()}`,
										role: 'system',
										content: [
											resultLine,
											fullscreenOn ? '' : COMPACT_ABOVE_TEXT,
											durable ? '' : COMPACT_NOT_SAVED_TEXT,
										]
											.filter(Boolean)
											.join('. '),
										glyph: CLOSING_GLYPH,
										glyphColor: tokenColor('text.muted'),
										meta: COMPACT_RESULT_HINT,
										activity: 'summary',
										detail: summaryDetail(result.summary),
										// Numbered after the rows that stay, so Ctrl+O can name it.
										detailRef: Math.max(0, ...kept.map((m) => m.detailRef ?? 0)) + 1,
									}
									return [...kept, summaryRow]
								})
								// /context counts a manual pass like an automatic one.
								setCompactionTally((tally) => ({
									...tally,
									passes: tally.passes + 1,
									summaries: tally.summaries + 1,
								}))
								setContextHidden(true)
							} catch (err) {
								// A hook refused the pass: one line with its reason, not a failure.
								pushSystem(
									err instanceof CompactionRefusedError ? 'notice' : 'error',
									err instanceof CompactionRefusedError
										? `A hook refused the summary: ${err.reason.split('\n')[0]?.trim() || 'no reason given'}`
										: explainFailure(err, 'Couldn’t summarise the conversation.'),
								)
							} finally {
								compactingRef.current = false
								setCompacting(false)
								setState('idle')
							}
						})()
						return
					}
					case 'copy': {
						let target: NonNullable<typeof lastCompletedOutputRef.current> | null | undefined
						if (slash.nth !== undefined) {
							const earlier = assistantAnswersNewestFirst(modelHistoryRef.current)[slash.nth - 1]
							if (earlier === undefined) {
								pushMessage('system', `There is no answer ${slash.nth} back to copy.`)
								return
							}
							target = { text: earlier, provenance: 'persisted' }
						} else target = lastCompletedOutputRef.current
						if (!target) {
							pushMessage(
								'system',
								'Nothing to copy yet — /copy applies to the latest assistant answer that finished normally.',
							)
							return
						}
						setSelectedCopy(0)
						setCopyPicker({
							targets: copyTargetsForResponse(target.text),
							provenance: target.provenance,
						})
						return
					}
					case 'raw': {
						const enabled = slash.enabled === 'toggle' ? !rawOutput : slash.enabled
						// Rows already emitted by <Static> cannot observe a new render
						// function. Clear the terminal, reset its monotone floor and
						// remount the retained rows so this is a transcript-wide mode,
						// not a flag that reaches only future output.
						setRawOutput(enabled)
						resetTranscript()
						pushMessage(
							'system',
							enabled
								? 'Raw output mode on — transcript source is shown without Markdown styling or collapsed bodies; terminal controls remain visible escapes.'
								: 'Raw output mode off — rich transcript rendering restored.',
						)
						return
					}
					case 'theme-picker': {
						const saved = savedThemeSetting()
						setSelectedChoice(
							Math.max(
								0,
								THEME_CHOICES.findIndex((choice) => choice.value === saved),
							),
						)
						setChoicePicker({
							kind: 'theme',
							title: 'Theme',
							notice: 'Choose the text style that looks best with your terminal.',
							values: THEME_CHOICES.map((choice) => choice.value),
							options: THEME_CHOICES.map((choice) => ({
								label: choice.label,
								description: choice.description,
								current: choice.value === saved,
							})),
							windowSize: THEME_CHOICES.length,
						})
						return
					}
					case 'theme': {
						applyThemeChoice(slash.setting)
						return
					}
					case 'editor-mode': {
						const next: EditorMode =
							slash.mode === 'toggle' ? (editorMode === 'vim' ? 'normal' : 'vim') : slash.mode
						if (next === editorMode) {
							pushMessage('system', describeEditorMode(next))
							return
						}
						setEditorMode(next)
						pushMessage('system', saveEditorMode(next))
						return
					}
					case 'reduced-motion': {
						if (slash.setting === 'list') {
							pushMessage('system', describeReducedMotion())
							return
						}
						pushMessage('system', saveReducedMotion(slash.setting === 'on'))
						return
					}
					case 'composer-triggers': {
						const profile = ctx.configDebug?.selectedProfile?.name
						const cascade = { cwd: ctx.cwd, ...(profile ? { profile } : {}) }
						if (slash.setting === 'list') {
							pushMessage('system', describeComposerTriggers(composerTriggersOn, cascade))
							return
						}
						const on = slash.setting === 'on'
						// The session follows the choice whatever the files say; the
						// message says whether a later start will too.
						setComposerTriggersOverride(on)
						pushCommandResult(dispatch.trim(), setComposerTriggers(on, cascade))
						return
					}
					case 'recap-setting': {
						if (slash.setting === 'list') {
							pushMessage(
								'system',
								describeRecapSetting({
									enabledNow: recapOn,
									env: process.env,
									tui: ctx.tui,
								}),
							)
							return
						}
						const on = slash.setting === 'on'
						setRecapOverride(on)
						pushMessage('system', setRecapSetting(on))
						return
					}
					case 'recap-now': {
						if (meta.source === 'operator-loop') {
							pushSystem('notice', '/recap only runs when you ask for it yourself in this session.')
							return
						}
						const turns = recapTurns(messagesLiveRef.current)
						if (!turns.some((turn) => turn.role === 'assistant')) {
							pushSystem('notice', 'Nothing to recap yet — send a message first.')
							return
						}
						manualRecapRef.current?.abort()
						const controller = new AbortController()
						manualRecapRef.current = controller
						const generation = conversationGenRef.current
						void writeRecap(controller.signal).then((text) => {
							if (manualRecapRef.current === controller) manualRecapRef.current = null
							if (conversationGenRef.current !== generation) return
							if (controller.signal.aborted) {
								pushSystem('notice', 'Recap cancelled.')
								return
							}
							pushSystem(
								text === undefined ? 'warning' : 'notice',
								text ?? "Couldn't generate a recap. Run with --debug for details.",
							)
						})
						return
					}
					case 'config-setting': {
						void import('../config/setting-cli.js').then((cli) => {
							if (slash.text === undefined && slash.clear !== true) {
								try {
									pushMessage('system', cli.describeSetting(slash.key))
								} catch (error) {
									pushMessage('system', (error as Error).message)
								}
								return
							}
							const plan = cli.planSettingChange(slash.key, slash.clear ? undefined : slash.text)
							if (!plan.ok) {
								pushMessage('system', plan.error)
								return
							}
							if (plan.confirm) {
								setSelectedChoice(0)
								setChoicePicker({
									kind: 'config-setting-change',
									title: `Change ${plan.entry.label}?`,
									notice: plan.confirm,
									values: ['cancel', 'change'],
									options: [
										{ label: 'No, leave it', description: 'Keep the setting as it is' },
										{
											label: 'Yes, change it',
											description:
												slash.clear === true || slash.text === undefined
													? 'Put the default back in your user config'
													: `Save ${slash.key} ${slash.text} in your user config`,
										},
									],
									change: {
										key: slash.key,
										...(slash.clear === true || slash.text === undefined
											? {}
											: { text: slash.text }),
									},
								})
								return
							}
							try {
								pushCommandResult(dispatch.trim(), plan.applyForScreen())
							} catch (error) {
								pushMessage('system', (error as Error).message)
							}
						})
						return
					}
					case 'spinner-tips': {
						if (slash.on === 'list') {
							pushMessage(
								'system',
								spinnerTipsOn
									? 'Tips are on: one short tip shows under the working row. /config tips off turns them off.'
									: 'Tips are off. /config tips on turns them back on. The next task still shows under the working row.',
							)
							return
						}
						const profile = ctx.configDebug?.selectedProfile?.name
						setSpinnerTipsOverride(slash.on)
						pushCommandResult(
							dispatch.trim(),
							setSpinnerTips(slash.on, {
								cwd: ctx.cwd,
								...(profile ? { profile } : {}),
							}),
						)
						return
					}
					case 'turn-duration': {
						if (slash.on === 'list') {
							pushMessage('system', describeTurnDuration(showTurnDuration))
							return
						}
						const profile = ctx.configDebug?.selectedProfile?.name
						setTurnDurationOverride(slash.on)
						pushCommandResult(
							dispatch.trim(),
							setShowTurnDuration(slash.on, {
								cwd: ctx.cwd,
								...(profile ? { profile } : {}),
							}),
						)
						return
					}
					case 'autocompact': {
						const saved = ctxRef.current.compaction
						pushMessage(
							'system',
							runAutoCompactCommand(
								slash.args,
								{
									autoCompact: saved?.autoCompact !== false,
									...(saved?.autoCompactWindowTokens !== undefined
										? { windowTokens: saved.autoCompactWindowTokens }
										: {}),
									...(saved?.autoCompactPercent !== undefined
										? { percent: saved.autoCompactPercent }
										: {}),
								},
								session?.autoCompactSize,
							),
						)
						setSizeChanges((n) => n + 1)
						return
					}
					case 'fast-mode': {
						void applyFastMode(slash.tier, slash.on, dispatch.trim())
						return
					}
					case 'hypermode': {
						if (slash.via === 'orchestrate') pushMessage('system', ORCHESTRATE_ALIAS_NOTICE)
						applyEffortChoice({ command: dispatch.trim(), hypermode: slash.enabled })
						return
					}
					case 'export-picker': {
						if (!stableExportSource()) return
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'export-destination',
							title: 'Export conversation',
							notice: 'Save the complete verified conversation as Markdown.',
							values: ['clipboard', 'file'],
							options: [
								{
									label: 'Copy to clipboard',
									description: 'Send the verified Markdown transcript to the terminal clipboard',
								},
								{
									label: 'Save to file',
									description: 'Choose a Markdown filename; existing files are never overwritten',
								},
							],
						})
						return
					}
					case 'export': {
						runConversationExport({ kind: 'file', path: slash.path })
						return
					}
					case 'browser': {
						const generation = conversationGenRef.current
						void runBrowserSlash(session?.browser, slash.args, {
							busy: state !== 'idle' || abortRef.current !== null,
						}).then((answer) => {
							// A later session keeps the operator's choice: `/model`
							// rebuilds the session, and the profile goes with it.
							if (answer.profile) browserProfileRef.current = answer.profile
							if (conversationGenRef.current !== generation) return
							pushMessage('system', answer.text)
						})
						return
					}
					default: {
						// Exhaustive on purpose. Without it a `SlashAction` kind added
						// and not handled here falls out of the switch into the send
						// path below — so `/somenewcommand` would be dispatched to the
						// MODEL as prose, silently, which is both a wrong answer and a
						// tool call the operator did not ask for. This turns that into
						// a build failure.
						const exhaustive: never = slash
						void exhaustive
						return
					}
				}
			}
			// Every model-bound prompt enters one FIFO, including one submitted while
			// idle. If idle submissions bypassed it, a prompt arriving after a turn's
			// `setState('idle')` but before the passive drain effect could start ahead
			// of an older queued prompt. The drain below is the only turn starter.
			//
			// Keep the attachment array beside its text. Reconstructing a prompt from
			// the transcript later cannot recover bytes whose composer chip is gone.
			// The pasted stretches are the composer's, and only while the text going
			// to the model is exactly what it held: a command that rewrote it has
			// moved every offset.
			const pasted =
				meta.source === 'composer' || meta.source === 'launch-message' ? meta.pasted : undefined
			const pastedSpans =
				!skillFlow && outgoing === value && pasted?.length
					? pasted.map((range) => ({ ...range, nonce: newPasteNonce(value) }))
					: undefined
			const wasHeldByInterrupt = roundQueueRef.current.pause()?.source === 'operator-interrupt'
			if (mode === 'submit') advanceQueueContinuation()
			const prompt: HumanQueuedPrompt = {
				kind: 'human',
				text: outgoing,
				...(meta.source === 'composer' && !skillFlow ? { recallable: true as const } : {}),
				...(meta.source === 'composer' && !skillFlow && outgoing !== value
					? { recallText: value }
					: {}),
				...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
				...(skillFlow ? { skillFlow: true as const } : {}),
				...(armedTriggers.length > 0 && !skillFlow ? { triggers: armedTriggers } : {}),
				...(pastedSpans ? { pasted: pastedSpans } : {}),
				...(words ? { words: true as const } : {}),
				...(meta.source === 'composer' && !skillFlow && outgoing === value
					? {
							typed: true as const,
							...(meta.notTyped ? { notTyped: meta.notTyped } : {}),
						}
					: {}),
				...(fromLoop ? { automatic: true as const } : {}),
			}
			// `/skills save` and `/skills new` are turns of their own: steered into
			// a running turn, they would lose the flag that keeps the skill-making
			// turn from being proposed as a skill, and the model would read them
			// mid-task. They wait in the queue for the turn to end.
			if (skillFlow && activeTurnInboxRef.current) {
				pushMessage('system', 'Queued: this runs when the current reply ends.')
			}
			if (mode === 'submit' && !skillFlow) {
				const inbox = activeTurnInboxRef.current
				if (inbox) {
					const expanded = expandMentionsAround(outgoing, pastedSpans, (text) =>
						expandFileMentions(
							text,
							ctx.cwd,
							undefined,
							mentionSourcesRef.current.known,
							mentionAccess(prompt),
						),
					)
					// A named picture or PDF is read when a turn starts, so this message waits for one.
					if (
						!expanded.media &&
						inbox.accept({
							prompt,
							message: createUserMessage(expanded.sendText, prompt.attachments),
							attachedFiles: expanded.attached.length,
							queuedBefore: [...roundQueueRef.current.items()],
						})
					) {
						bindSteeredTriggers(armedTriggers)
						for (const note of expanded.notes ?? []) pushSystem('warning', note)
						// A command still running would hold the message until it ends:
						// it moves to the background so the message reaches the model now.
						const before = new Set((session?.jobs?.() ?? []).map((job) => job.id))
						if ((session?.foreground?.background('message') ?? 0) > 0)
							for (const job of session?.jobs?.() ?? [])
								if (!before.has(job.id)) movedAsideRef.current.add(job.id)
						return
					}
				}
			}
			if (mode === 'submit' && wasHeldByInterrupt)
				replaceQueued([prompt, ...roundQueueRef.current.items()])
			else enqueueQueued(prompt)
		},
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
		],
	)
	handleSubmitRef.current = handleSubmit
	commandHostRef.current = {
		unavailable: (name, args) => {
			const refused = goalApprovalRefusedForModel(name, args)
			if (refused !== undefined) return refused
			return hostCommands.find((command) => command.name === name)?.unavailable?.(slashCtx)
		},
		run: async (line, options) => {
			if (appLifetime.signal.aborted || options.signal?.aborted) {
				return { kind: 'refused', reason: 'The conversation is closing.' }
			}
			// A command that ends or replaces the conversation, or that would start
			// a turn of its own, waits for this one to finish, in order, as typed.
			if (options.deferred || slashTiming(line, userCommands, hostCommands) === 'queue') {
				enqueueQueued({ kind: 'human', text: line, command: true })
				return { kind: 'queued' }
			}
			const captured: string[] = []
			commandCaptureRef.current = captured
			commandRefusalRef.current = null
			hostCommandSettledRef.current = null
			let refusal: string | null = null
			try {
				handleSubmitRef.current?.(line, undefined, 'submit', { source: 'queued-command' })
				await hostCommandSettledRef.current
				refusal = commandRefusalRef.current
			} finally {
				commandCaptureRef.current = null
				commandRefusalRef.current = null
				hostCommandSettledRef.current = null
			}
			if (refusal !== null) return { kind: 'refused', reason: refusal }
			return { kind: 'ran', output: captured.join('\n') }
		},
	}
	// The "waiting for your input" notice (`tui.notifications` with `idle-prompt`):
	// a minute after a turn ends with nobody at the keyboard. The condition lives
	// in `IdleNotifier`; this only tells it what the screen knows.
	const idleStateRef = useRef({
		dialogOpen: false,
		session: session,
		sendNotification: sendTerminalNotification,
	})
	idleStateRef.current = {
		// The detailed transcript is the person reading: nothing is rewritten under it.
		dialogOpen:
			permission !== null ||
			textPrompt !== null ||
			choicePicker !== null ||
			phase !== 'ready' ||
			readingScreen,
		session,
		sendNotification: sendTerminalNotification,
	}
	const idleNotifierRef = useRef<IdleNotifier | null>(null)
	if (idleNotifierRef.current === null) {
		idleNotifierRef.current = new IdleNotifier({
			now: Date.now,
			setTimer: (run, ms) => setTimeout(run, ms),
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			lastInteractionAt: () => lastKeyAtRef.current,
			isTurnRunning: () => abortRef.current !== null,
			isDialogOpen: () => idleStateRef.current.dialogOpen,
			hasPendingWake: () =>
				roundQueueRef.current.items().length > 0 || (scheduleRef.current?.hasPending() ?? false),
			hasBackgroundWork: () => {
				const live = idleStateRef.current.session
				return (
					(live?.jobs?.().some((job) => job.status === 'running') ?? false) ||
					(live?.subagents
						?.getSnapshot()
						.some((agent) => ['starting', 'queued', 'working'].includes(agent.status)) ??
						false)
				)
			},
			send: () => idleStateRef.current.sendNotification({ kind: 'idle-prompt' }),
		})
	}
	useEffect(() => {
		if (state !== 'idle') idleNotifierRef.current?.turnStarted()
		if (state !== 'idle') idleCompaction.compactor.requestStarted()
	}, [state])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change in either list is the signal; the notifier reads the live values itself.
	useEffect(() => {
		idleNotifierRef.current?.backgroundChanged()
	}, [backgroundJobs, subagents])
	useEffect(() => () => idleNotifierRef.current?.dispose(), [])
	// The away recap (`./away-recap.ts`): one line, written by the small model,
	// when the person comes back after being away from the terminal.
	const messagesLiveRef = useRef(messages)
	messagesLiveRef.current = messages
	const composerHasDraftRef = useRef(composerHasDraft)
	composerHasDraftRef.current = composerHasDraft
	const recapTurnRef = useRef<{
		readonly sessionId: SessionId
		readonly turnId: TurnId
	} | null>(null)
	const manualRecapRef = useRef<AbortController | null>(null)
	const pushRecap = useCallback(
		(text: string) => {
			const id = nextId()
			setMessages((previous) => [
				...previous,
				{ id, role: 'system', content: text, kind: 'recap' as const },
			])
		},
		[nextId],
	)
	/** The recap text for the open conversation, or `undefined` when it cannot be had. */
	const writeRecap = useCallback(async (signal: AbortSignal): Promise<string | undefined> => {
		const sideModel = idleStateRef.current.session?.sideModel
		const sessionId = scopeRef.current?.sessionId
		if (!sideModel || !sessionId) return undefined
		// The spend is counted on the conversation's latest turn; a conversation
		// resumed in this launch with no turn yet gets a fresh one to count on.
		const turn = recapTurnRef.current
		return generateRecap({
			sideModel,
			sessionId,
			turnId: turn?.sessionId === sessionId ? turn.turnId : generateTurnId(),
			turns: recapTurns(messagesLiveRef.current),
			signal,
		})
	}, [])
	const awayRecapRef = useRef<AwayRecap | null>(null)
	if (awayRecapRef.current === null) {
		awayRecapRef.current = new AwayRecap({
			now: Date.now,
			setTimer: (run, ms) => setTimeout(run, ms),
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			focus: terminalFocus,
			enabled: () => recapOnRef.current,
			isTurnRunning: () => abortRef.current !== null,
			draftPresent: () => composerHasDraftRef.current,
			backgroundNote: (since) =>
				awayBackgroundNote(
					finishedSince(
						{
							jobs: idleStateRef.current.session?.jobs?.() ?? [],
							agents: subagentsRef.current.filter(
								(agent) => agent.replayed !== true && !isWorkflowRunAgent(agent),
							),
						},
						since,
					),
					totalRunning(runningBackgroundNow()),
				),
			loopScheduled: () => scheduleRef.current?.hasPending() ?? false,
			rows: () => recapRows(messagesLiveRef.current),
			generate: (signal) => writeRecap(signal),
			append: pushRecap,
			waitMs: recapWaitMs(process.env),
		})
	}
	useEffect(() => {
		if (state !== 'idle') {
			awayRecapRef.current?.turnStarted()
			manualRecapRef.current?.abort()
		}
	}, [state])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the setting is the signal; the recap reads the live value itself.
	useEffect(() => {
		awayRecapRef.current?.refresh()
	}, [recapOn])
	useEffect(() => () => awayRecapRef.current?.dispose(), [])
	// A suggested next message (`promptSuggestions`): when a reply has just ended and the
	// composer is empty, the small model proposes one short message, shown in the empty composer
	// and taken with Tab. A side job like the recap: no small model, a failed request or an
	// unusable reply shows nothing, and anything the person does first (typing, sending, a new
	// turn) drops it.
	const [promptSuggestion, setPromptSuggestion] = useState<string | undefined>(undefined)
	const suggestionControllerRef = useRef<AbortController | null>(null)
	const suggestionPrevStateRef = useRef(state)
	useEffect(() => {
		const was = suggestionPrevStateRef.current
		suggestionPrevStateRef.current = state
		if (state !== 'idle') {
			suggestionControllerRef.current?.abort()
			suggestionControllerRef.current = null
			setPromptSuggestion(undefined)
			return
		}
		if (was === 'idle' || initialCtx.promptSuggestions === false) return
		if (composerHasDraftRef.current) return
		// Only after a finished reply: a failure or a notice is not something to follow up.
		const last = messagesLiveRef.current[messagesLiveRef.current.length - 1]
		if (last?.role !== 'assistant' || last.pending || last.content.trim().length === 0) return
		const sideModel = idleStateRef.current.session?.sideModel
		const sessionId = scopeRef.current?.sessionId
		if (!sideModel || !sessionId) return
		const controller = new AbortController()
		suggestionControllerRef.current = controller
		const generation = conversationGenRef.current
		const turn = recapTurnRef.current
		void generatePromptSuggestion({
			sideModel,
			sessionId,
			turnId: turn?.sessionId === sessionId ? turn.turnId : generateTurnId(),
			turns: recapTurns(messagesLiveRef.current),
			signal: controller.signal,
		})
			.catch(() => undefined)
			.then((text) => {
				if (suggestionControllerRef.current === controller) suggestionControllerRef.current = null
				if (
					text === undefined ||
					controller.signal.aborted ||
					conversationGenRef.current !== generation ||
					composerHasDraftRef.current
				)
					return
				setPromptSuggestion(text)
			})
	}, [state, initialCtx.promptSuggestions])
	useEffect(() => () => suggestionControllerRef.current?.abort(), [])
	// Compacting a large conversation nobody is using before its one-hour prompt
	// cache lapses (`compaction.idleCompaction`). The decision lives in
	// `IdleCompactor`; this supplies what the screen knows and shows the result.
	const idleCompaction = useIdleCompaction({
		conversationKey: () =>
			`${scopeRef.current?.sessionId ?? ''}|${session?.providerSummary ?? ''}|${session?.modelSummary ?? ''}`,
		settings: () => {
			const settings = session?.idleCompaction
			return settings && { minTokens: idleMinTokens(settings.minTokens, usage?.context) }
		},
		lastInteractionAt: () => lastKeyAtRef.current,
		isTurnRunning: () => abortRef.current !== null || compactingRef.current,
		isDialogOpen: () => idleStateRef.current.dialogOpen,
		hasPendingWake: () =>
			roundQueueRef.current.items().length > 0 || (scheduleRef.current?.hasPending() ?? false),
		hasBackgroundWork: () => {
			const live = idleStateRef.current.session
			return (
				(live?.jobs?.().some((job) => job.status === 'running') ?? false) ||
				(live?.subagents
					?.getSnapshot()
					.some((agent) => ['starting', 'queued', 'working'].includes(agent.status)) ??
					false)
			)
		},
		compact: async () => {
			const live = idleStateRef.current.session
			if (!live || compactingRef.current) return false
			compactingRef.current = true
			setCompacting(true)
			try {
				const result = await live.compact(modelHistoryRef.current, undefined, 'idle')
				if (!result) return false
				modelHistoryRef.current = [...result.messages]
				// The size of the new context is not known until the next reply.
				idleCompaction.contextTokens.current = undefined
				setContextHidden(true)
				const keptTurns = result.messages.filter(
					(m) => m.role === 'user' || m.role === 'assistant',
				).length
				// Default screen: the printed rows stay (see `/compact`); fullscreen redraws the trimmed list.
				if (fullscreenOn) {
					resetTranscript()
					setMessages((prev) => keepRecentRows(prev, keptTurns))
				}
				pushSystem('notice', IDLE_COMPACTION_NOTICE)
				setCompactionTally((tally) => ({
					...tally,
					passes: tally.passes + 1,
					summaries: tally.summaries + 1,
				}))
				return true
			} finally {
				compactingRef.current = false
				setCompacting(false)
			}
		},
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
		permission !== null ||
		questionDialog !== null ||
		planPrompt !== null ||
		scheduleReviewPrompt !== null
	useEffect(() => {
		if (awaitingPerson) pauseClockRef.current.begin(Date.now())
		else pauseClockRef.current.end(Date.now())
	}, [awaitingPerson])
	useEffect(() => {
		if (
			permission === null &&
			questionDialog === null &&
			choicePicker === null &&
			planPrompt === null &&
			scheduleReviewPrompt === null &&
			saveSkillPrompt === null
		)
			approvalNotifierRef.current?.dialogClosed()
	}, [permission, questionDialog, choicePicker, planPrompt, scheduleReviewPrompt, saveSkillPrompt])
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
	// `--message`: the launch's first message, sent once the session can take it. The ref is
	// spent before the call, so neither a re-render, a resume nor a reload can send it twice.
	const launchMessageRef = useRef(launchMessageOf(initialCtx.launchSettings))
	// biome-ignore lint/correctness/useExhaustiveDependencies: queueSettleVersion runs this again when a resume has settled.
	useEffect(() => {
		const message = launchMessageRef.current
		if (message === undefined) return
		if (
			phase !== 'ready' ||
			state !== 'idle' ||
			!session?.hasProvider ||
			permission !== null ||
			textPrompt !== null ||
			choicePicker !== null ||
			launchResumePickerRef.current !== undefined ||
			resumeOpeningRef.current ||
			resumeSwitchingRef.current
		)
			return
		launchMessageRef.current = undefined
		// The picker was left without a conversation, or the piped input the message is about
		// never arrived: the message, which may be all there is of it, waits in the box.
		const late = initialCtx.launchSettings?.pipedLate === true
		if (launchAwaitsChoiceRef.current || late) {
			launchAwaitsChoiceRef.current = false
			composerDraftTokenRef.current += 1
			setComposerDraft({
				token: composerDraftTokenRef.current,
				ahead: true,
				words: true,
				text: message.text,
				...(message.pasted ? { pasted: message.pasted } : {}),
			})
			pushMessage(
				'system',
				late
					? 'The piped input did not arrive in time, so your launch message is in the box, not sent. Press Enter to send it without the input, or run the command again.'
					: 'No conversation was chosen, so your launch message is in the box, not sent. Press Enter to send it here.',
			)
			return
		}
		handleSubmit(message.text, undefined, 'submit', {
			source: 'launch-message',
			...(message.pasted ? { pasted: message.pasted } : {}),
		})
	}, [phase, state, session, permission, textPrompt, choicePicker, handleSubmit])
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
	// A turn's after-turn triggers, when it ends. Save as skill runs exactly the
	// prompt `/skills save` sends, at the front of the queue, only when the
	// turn completed, did tool work, did not already save a skill, and saving
	// is still possible now. Otherwise one row says why, and `/skills save`
	// still works. Returns whether the turn had one, so the proposal to save
	// it is not also printed.
	triggerFollowUpsRef.current = (st, ending) => {
		const followUps = st.followUps ?? []
		st.followUps = []
		if (!followUps.includes('save-skill')) return false
		const reason =
			ending === 'cancelled'
				? 'the reply was cancelled'
				: ending === 'failed'
					? 'the reply failed'
					: ending === 'paused'
						? 'the reply paused'
						: ending === 'stopped'
							? 'the reply stopped before it finished'
							: !st.learning || st.learning.steps < 1
								? 'the reply did no tool work'
								: st.learning.savedSkill
									? 'the reply already saved a skill'
									: triggerUnavailable('save-skill', triggerContextNow())
		if (reason) {
			pushSystem(
				'notice',
				`Namzu did not offer to save a skill: ${reason}. /skills save saves one anyway.`,
			)
			return true
		}
		// The proposal was taken up, as `/skills save` records it.
		conversationLearning().proposed = true
		const home = resolveNamzuHome()
		const ledger = readSuggestionLedger(home)
		if (ledger.unanswered > 0) writeSuggestionLedger(home, { ...ledger, unanswered: 0 })
		replaceQueued([
			{ kind: 'human', text: learnSkillPrompt(), skillFlow: true },
			...roundQueueRef.current.items(),
		])
		pushSystem('notice', 'Saving a skill from this reply.')
		return true
	}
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
	const pollSourceDeliveries = useCallback(() => {
		if (appLifetime.signal.aborted) return
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		const source = sourceConversationBinding(sessions, scope, conversationMaterializedRef.current)
		if (!sessions?.root || !source) return
		const generation = conversationGenRef.current
		void sourceDeliveryViewRef.current
			?.poll(schedulePaths(sessions.root), source, generation)
			.then((deliveries) => {
				if (
					appLifetime.signal.aborted ||
					conversationGenRef.current !== generation ||
					sessionsRef.current !== sessions ||
					!conversationMaterializedRef.current ||
					scopeRef.current?.sessionId !== source.sessionId ||
					scopeRef.current?.projectId !== source.projectId ||
					scopeRef.current?.tenantId !== source.tenantId
				)
					return
				sourceDeliveryIssueRef.current = null
				for (const delivery of deliveries)
					pushMessage(
						'system',
						sourceDeliveryLine(delivery),
						false,
						SYSTEM_ROW_GLYPH,
						undefined,
						systemRowStyle(deliveryLevel(delivery.status)).color,
						undefined,
						undefined,
						true,
					)
				// A startup inbox may have more than one page. Yield to Ink between
				// bounded batches, then continue without waiting for the timer.
				if (deliveries.length > 0 && sourceDeliveryViewRef.current?.hasMore)
					setImmediate(() => sourceDeliveryPollRef.current())
			})
			.catch((error) => {
				if (
					appLifetime.signal.aborted ||
					conversationGenRef.current !== generation ||
					sessionsRef.current !== sessions ||
					!conversationMaterializedRef.current ||
					scopeRef.current?.sessionId !== source.sessionId ||
					scopeRef.current?.projectId !== source.projectId ||
					scopeRef.current?.tenantId !== source.tenantId
				)
					return
				const key = JSON.stringify([generation, source])
				if (sourceDeliveryIssueRef.current === key) return
				sourceDeliveryIssueRef.current = key
				pushSystem('warning', sourceDeliveryReadError(error))
			})
	}, [appLifetime.signal, pushMessage, pushSystem])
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

	/**
	 * What the four automatic starters (queue pump, goal driver, peer mail, wake
	 * notice) check before they may start a turn, read at this instant. The rules
	 * that combine them live in `rounds/gates.ts`.
	 */
	const roundGateFacts = (): RoundGateFacts => ({
		idle: state === 'idle',
		ready: phase === 'ready',
		hasProvider: session?.hasProvider === true,
		turnRunning: Boolean(abortRef.current),
		unsettledTurn: hasUnsettledTurn() || resumeSettlingRef.current !== null,
		pendingModelSwitch: Boolean(pendingModelSwitchRef.current),
		conversationMutation:
			Boolean(conversationMutationRef.current) ||
			resumeOpeningRef.current ||
			toolChangesRef.current > 0 ||
			resumeWaitingRef.current > 0,
		exporting: Boolean(exportingRef.current),
		compacting: Boolean(compactingRef.current),
		textPrompt: Boolean(textPromptRef.current),
		// A question card waits for its answer the same way: nothing starts behind it.
		choicePicker: Boolean(choicePickerRef.current) || questionDialogRef.current !== null,
		copyPicker: Boolean(copyPickerRef.current),
		goalCommandInFlight: Boolean(goalCommandInFlightRef.current),
		goalAdmissionInFlight: Boolean(goalDriveInFlightRef.current),
		queueLength: roundQueueRef.current.items().length,
		queuePaused: roundQueueRef.current.pause() !== null,
		noticeQueued: roundQueueRef.current.items().some((prompt) => prompt.kind === 'notice'),
		runningWork: runningWorkHeldRef.current,
	})

	/**
	 * Whether the goal round should still wait for running agents and jobs, read
	 * fresh from the session. Only a goal round that wants to start calls this, so
	 * the ten minutes count from the moment a round is first held, and the line
	 * that says the wait ran out is only ever printed for a goal.
	 */
	const readRunningWork = (): boolean => {
		const read = session?.outstandingWork
		if (!read) return false
		let held = false
		try {
			const out = runningWorkHoldRef.current.look(read(), (goalHold?.now ?? Date.now)())
			held = out.holding
			if (out.justReleased)
				pushMessage(
					'system',
					`The goal continues although ${plural(out.running.length, 'agent or job')} still ${out.running.length === 1 ? 'runs' : 'run'}: it waited ten minutes. The model sees what is still going.`,
				)
		} catch {
			// Work that cannot be read never holds a goal.
		}
		runningWorkHeldRef.current = held
		return held
	}

	// Only while a goal round is held for running work: wake the goal driver when
	// the last piece ends or the wait runs out. A job or workflow run that ends
	// tells the session at once (`onWorkEnd`); running agents offer no end event,
	// so a one-second look stays as the fallback for them and for the bound.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the look reads the live session through refs; only a new session or a change of waiting restarts it.
	useEffect(() => {
		if (!goalWaitsForWork || !session?.outstandingWork) return
		const look = () => {
			const sessionId = scopeRef.current?.sessionId
			if (!sessionId || !goalActivation.get(sessionId)) {
				// The goal went away while it waited: nothing is waiting any more.
				runningWorkHoldRef.current.reset()
				runningWorkHeldRef.current = false
				wakeGoalDriver()
				return
			}
			const before = runningWorkHeldRef.current
			if (readRunningWork() !== before) wakeGoalDriver()
		}
		const every =
			goalHold?.every ??
			((fn: () => void, ms: number) => {
				const timer = setInterval(fn, ms)
				return () => clearInterval(timer)
			})
		const stopLooking = every(look, 1_000)
		const stopListening = session.onWorkEnd?.(look)
		return () => {
			stopLooking()
			stopListening?.()
		}
	}, [session, goalWaitsForWork, wakeGoalDriver])

	// Keep the footer on the same durable goal record the driver mutates. A ref
	// alone cannot repaint React, so every goal mutation bumps goalDriveVersion;
	// generation/session checks stop a late disk read labelling a resumed chat.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		void goalDriveVersion
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		if (!sessions?.goals || !scope) {
			setGoalStatus(null)
			return
		}
		const generation = conversationGenRef.current
		const sessionId = scope.sessionId
		let disposed = false
		void sessions.goals
			.getGoal(sessionId, sessions.tenantId)
			.then((goal) => {
				if (
					disposed ||
					conversationGenRef.current !== generation ||
					scopeRef.current?.sessionId !== sessionId
				) {
					return
				}
				setGoalStatus(goal)
				if (
					pendingGoalResumeRef.current === sessionId &&
					phase === 'ready' &&
					!choicePickerRef.current
				) {
					pendingGoalResumeRef.current = null
					if (goal && (goal.phase === 'active' || goal.phase === 'paused')) {
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'resume-goal',
							title: 'Continue the saved goal?',
							notice: goal.objective,
							sessionId,
							values: ['resume', 'later'],
							options: [
								{
									label: 'Resume goal',
									description: 'Continue automatic work toward this objective.',
								},
								{
									label: 'Not now',
									description: 'Keep automatic work stopped; resume later with /goal resume.',
								},
							],
						})
					}
				}
			})
			.catch(() => {
				if (!disposed && conversationGenRef.current === generation) setGoalStatus(null)
			})
		return () => {
			disposed = true
		}
	}, [goalDriveVersion, phase, session, setChoicePicker])

	// Admit automatic work only at a whole-App durable boundary. This effect
	// reserves; it never starts a turn itself. The one queue pump below remains
	// the sole starter, which is what keeps a human prompt that arrives during
	// admission ahead of the resulting goal round.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		void goalDriveVersion
		// The ref is the synchronous gate; this state read is the wake-up edge.
		// A failed fork/edit can close its mutation boundary while the screen stays
		// idle, so no other dependency would necessarily re-run this driver.
		void conversationMutation
		if (admissionBlocked('goal', { ...roundGateFacts(), runningWork: false }) !== null) return
		const durableSessions = sessionsRef.current
		const scope = scopeRef.current
		if (!durableSessions || !scope || !conversationMaterializedRef.current) return
		const generation = conversationGenRef.current
		const sessionId = scope.sessionId
		const armed = goalActivation.get(sessionId)
		if (!armed) {
			runningWorkHoldRef.current.reset()
			runningWorkHeldRef.current = false
			setGoalWaitsForWork(false)
			return
		}
		// A goal round wants to start: wait for running work, at most ten minutes.
		const waiting = readRunningWork()
		setGoalWaitsForWork(waiting)
		if (waiting) return

		goalDriveInFlightRef.current = true
		void (async () => {
			try {
				const admission = await admitGoalRound<TriggerId>({
					goals: durableSessions.goals,
					tenantId: durableSessions.tenantId,
					sessionId,
					generation,
					activation: goalActivation,
					armed,
					persistenceTail: () => persistenceTailRef.current,
					boundaryChanged: () =>
						conversationGenRef.current !== generation ||
						scopeRef.current?.sessionId !== sessionId ||
						state !== 'idle' ||
						Boolean(abortRef.current) ||
						hasUnsettledTurn(generation) ||
						Boolean(pendingModelSwitchRef.current) ||
						Boolean(conversationMutationRef.current) ||
						Boolean(exportingRef.current) ||
						compactingRef.current ||
						Boolean(textPromptRef.current) ||
						Boolean(choicePickerRef.current) ||
						Boolean(copyPickerRef.current) ||
						Boolean(goalCommandInFlightRef.current) ||
						roundQueueRef.current.items().length > 0,
					revokedMeanwhile: () =>
						conversationGenRef.current !== generation ||
						scopeRef.current?.sessionId !== sessionId ||
						Boolean(pendingModelSwitchRef.current) ||
						Boolean(conversationMutationRef.current) ||
						Boolean(goalCommandInFlightRef.current),
					explainFailure: (error) => explainFailure(error, 'Automatic goal continuation stopped.'),
				})
				if (admission.kind === 'admitted') enqueueQueued(admission.round)
				else if (admission.kind !== 'none') pushMessage('system', admission.message)
			} finally {
				goalDriveInFlightRef.current = false
				wakeGoalDriver()
			}
		})()
	}, [
		shellRunning,
		enqueueQueued,
		goalActivation,
		goalDriveVersion,
		modelSwitchVersion,
		hasUnsettledTurn,
		phase,
		pushMessage,
		conversationMutation,
		session,
		state,
		textPrompt,
		choicePicker,
		questionDialog,
		copyPicker,
		wakeGoalDriver,
	])

	// A panel a command opened beside the reply closes when the reply ends, so it
	// never outlives the work it sat next to and never holds the queue after.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the picker and the settle counter are wake-ups, not values read inside.
	useEffect(() => {
		const panel = retireAtTurnEndRef.current
		if (panel === null) return
		if (choicePickerRef.current !== panel) {
			retireAtTurnEndRef.current = null
			return
		}
		if (state !== 'idle' || abortRef.current !== null || hasUnsettledTurn()) return
		retireAtTurnEndRef.current = null
		setSelectedChoice(0)
		setChoicePicker(null)
	}, [
		state,
		choicePicker,
		queueSettleVersion,
		hasUnsettledTurn,
		setChoicePicker,
		setSelectedChoice,
	])

	// Apply a model picked mid-reply as soon as nothing holds the conversation.
	// Declared before the queue pump below on purpose: it reserves the switch
	// (`pendingModelSwitchRef`) synchronously, which is what keeps the next
	// queued prompt from starting on the old session.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		const deferred = deferredModelRef.current
		if (!deferred) return
		// The queue is deliberately not a reason to wait: those prompts are meant
		// to run on the model the operator just chose.
		const facts = { ...roundGateFacts(), queueLength: 0, queuePaused: false }
		if (admissionBlocked('peer', facts) !== null) return
		deferredModelRef.current = null
		void selectModelIntent(deferred.query, {
			atBoundary: true,
			quiet: deferred.quiet,
			hooksAsked: deferred.hooked === true,
		})
	}, [
		shellRunning,
		state,
		phase,
		queued,
		queueSettleVersion,
		modelSwitchVersion,
		textPrompt,
		choicePicker,
		questionDialog,
		copyPicker,
		hasUnsettledTurn,
		selectModelIntent,
	])

	// Drain the queue: when a turn settles (idle) and nothing is running,
	// send the next queued message automatically.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		if (admissionBlocked('queue', roundGateFacts()) !== null) return
		// Read and remove from the synchronous source of truth. `queued` is the
		// render snapshot that scheduled this effect; a later input may already
		// have appended to the ref, and replacing from that old snapshot would
		// erase it.
		const next = dequeueQueued()
		if (next === undefined) return
		// A command that waited for the reply runs as a command, not as a message.
		// The queue is empty of it and the screen is idle, so it takes the same
		// submit path it would have taken had it been typed now.
		if (next.kind === 'human' && next.command) {
			// What was queued behind the command waits aside while it starts: the
			// commands that refuse to run over a queued message (restoring or
			// exporting a conversation, forking to a worktree) would otherwise
			// refuse themselves because of the very messages meant to follow them.
			// Whatever the command queues for itself goes ahead of those.
			const behind = roundQueueRef.current.items()
			roundQueueRef.current.replace([])
			queuedBehindCommandRef.current = behind
			try {
				handleSubmit(next.text, undefined, 'submit', {
					source: 'queued-command',
				})
			} finally {
				roundQueueRef.current.replace([...roundQueueRef.current.items(), ...behind])
				queuedBehindCommandRef.current = null
			}
			return
		}
		void runTurn(next)
	}, [
		shellRunning,
		state,
		phase,
		queued,
		queueSettleVersion,
		modelSwitchVersion,
		queuePause,
		textPrompt,
		choicePicker,
		questionDialog,
		copyPicker,
		dequeueQueued,
		handleSubmit,
		hasUnsettledTurn,
		runTurn,
	])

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
				permissionResolveRef.current || questionDialogRef.current !== null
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
	}, [phase, appLifetime.signal, pushMessage, pushSystem, addNotice, stdout.isTTY])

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
		async (
			prefs: Preferences,
			detectedNow: readonly DetectedProvider[],
			signal: AbortSignal,
			options: {
				readonly revealAllOnFailure?: boolean
				readonly persistSelection?: boolean
				readonly chooseReasoningEffort?: boolean
				readonly auto?: boolean
			} = {},
		): Promise<boolean> => {
			try {
				await hydrateSession(prefs, detectedNow, {
					signal,
					persistSelection: options.persistSelection,
					announce: true,
					chooseReasoningEffort: options.chooseReasoningEffort,
					...(options.auto !== undefined ? { auto: options.auto } : {}),
				})
				return !signal.aborted
			} catch (err) {
				// A superseded choice no longer owns even its failure message. Its
				// eventual session object is disposed inside `hydrateSession`; a live
				// choice stays on the picker with the actionable construction error.
				if (signal.aborted) return false
				if (options.revealAllOnFailure) {
					setPickerDetected(null)
					setPickerSelectionKind('provider-and-model')
					setPickerInitialView('providers')
				}
				// A construction refusal is already a sentence for a person
				// (`StartupRefusal`); anything else is described, never pasted.
				setPickerNotice(explainFailure(err, 'Could not start the selected provider.'))
				return false
			}
		},
		[hydrateSession],
	)

	/** A typed API key is saved only after its provider session opens. */
	const handleTypedCredential = useCallback(
		(credential: DetectedProvider, disposition: string, signal: AbortSignal) => {
			const next = [credential, ...detected.filter((d) => d.entry.id !== credential.entry.id)]
			setDetected(next)
			setKeyEntryFor(null)
			setPickerDetected(null)
			setPickerSelectionKind('provider-and-model')
			setPickerNotice(null)
			// The disposition, not the key. `credential` never reaches a message.
			pushMessage('system', disposition)
			// Supplying a credential changes the primary's access, not unrelated
			// fallbacks, model pins, delegation or capability preferences.
			const saved = savedPrefsRef.current
			const prefs: Preferences =
				saved && primaryProvider(saved).id === credential.entry.id
					? saved
					: selectPrimaryProvider(saved, {
							id: credential.entry.id as ProviderId,
						})
			void (async () => {
				const started = await hydrateFromPicker(prefs, next, signal)
				if (!started) return
				const id = credential.entry.id as ProviderId
				const label = credential.entry.label
				let saved: TypedKeySave
				try {
					saved = saveTypedKey(id, credential.apiKey ?? '')
				} catch (error) {
					pushMessage(
						'system',
						`${explainFailure(error, `${label} is connected, but its API key could not be saved privately.`)} It is usable only until you quit Namzu.`,
					)
					return
				}
				if (saved.kind === 'session-only') return
				const { path } = saved
				setDetected((current) =>
					current.map((provider) =>
						provider.entry.id === id &&
						provider.source.kind === 'session' &&
						provider.apiKey === credential.apiKey
							? {
									...provider,
									source:
										id === 'google'
											? { kind: 'stored-gemini-key', path }
											: { kind: 'stored-api-key', path },
								}
							: provider,
					),
				)
				const word = logoutWordFor(id)
				try {
					writePreferences(prefs)
				} catch (error) {
					const couldNot = `Your ${label} API key was saved at ${homePath(path)}, but your provider choice could not be saved.`
					pushMessage(
						'system',
						`${explainFailure(error, couldNot)} Run /logout ${word} to remove the key.`,
					)
					return
				}
				pushMessage(
					'system',
					`${label} API key saved privately at ${homePath(path)} for future launches. Run /logout ${word} to remove it.`,
				)
			})()
		},
		[detected, hydrateFromPicker, pushMessage],
	)

	const handlePickerSubmit = useCallback(
		(selection: { provider: string; model?: string }, signal: AbortSignal) => {
			const prefs = selectPrimaryProvider(savedPrefsRef.current, {
				id: selection.provider as ProviderId,
				...(selection.model !== undefined ? { model: selection.model } : {}),
			})
			setKeyEntryFor(null)
			setPickerNotice(null)
			// Keep a narrowed signed-in roster stable while construction is pending.
			// Only a real refusal broadens back to the general, sign-in-capable picker.
			void hydrateFromPicker(prefs, detected, signal, {
				auto: false,
				revealAllOnFailure: true,
				chooseReasoningEffort: selection.model !== undefined,
				persistSelection:
					detected.find((provider) => provider.entry.id === selection.provider)?.source.kind !==
					'session',
			})
		},
		[detected, hydrateFromPicker],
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
	const handlePickerAuto = useCallback(() => {
		setPickerInitialView('providers')
		setPickerDetected(null)
		setPickerSelectionKind('provider-and-model')
		setPhase('ready')
		void selectModelIntent('auto', { fromPicker: true })
	}, [selectModelIntent])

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
		if (answer.kind === 'approve-edits') applyPermissionMode('accept-edits', false)
		else if (answer.kind === 'approve-rule' && answer.allows) {
			const notice = session?.allowForSession?.(answer.allows)
			if (notice) pushMessage('system', notice)
		}
		resolvePermission({ kind: 'approve' })
		if (answer.kind === 'approve-rule') rulesChanged(answer.allows)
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

	const sideChatActive =
		sideChat !== null &&
		phase === 'ready' &&
		!readingScreen &&
		!fullscreenSearching &&
		!scrollOpen &&
		jobSurface === null &&
		permission === null &&
		saveSkillPrompt === null &&
		planPrompt === null &&
		questionDialog === null &&
		scheduleReviewPrompt === null &&
		textPrompt === null &&
		choicePicker === null &&
		copyPicker === null &&
		externalEditorRequest === null &&
		(agentSurface === null || viewingAgentRef.current !== null)

	useInput(
		(input, key) => {
			lastKeyAtRef.current = Date.now()
			terminalFocus.noteInput()
			if (sideChatActive) return
			if (readingScreen || (scrollOpen && permission === null)) return
			// The fullscreen search line owns typed keys; only Esc (closes it) and
			// Ctrl+C (interrupt) stay the App's.
			if (fullscreenSearching && !key.escape && !isAction('app:interrupt', input, key)) return
			// The save-skill screen owns its keys, Esc and Ctrl+C included: neither
			// may interrupt the turn that is waiting on its answer. A permission
			// request (an agent's, say) takes the screen over it and gets the keys.
			if (
				(saveSkillPromptRef.current ||
					planPromptRef.current ||
					questionDialogRef.current ||
					scheduleReviewPromptRef.current) &&
				permission === null
			)
				return
			// Esc while a message waits for the start: it stays unsent and goes back in the box.
			if (key.escape && startupInputRef.current.has()) {
				const waiting = startupInputRef.current.take()
				setStartupWaiting(false)
				if (waiting) {
					composerDraftTokenRef.current += 1
					setComposerDraft({
						token: composerDraftTokenRef.current,
						...boxLine(waiting.value, waiting.meta),
						...(waiting.attachments && waiting.attachments.length > 0
							? { attachments: [...waiting.attachments] }
							: {}),
					})
				}
				return
			}
			// Startup has refused admission, so there is no draft or active turn to
			// protect with the ready screen's two-press exit ladder.
			if (phase === 'unhealthy') {
				if (key.escape || isAction('app:interrupt', input, key)) exitWithSummary()
				return
			}
			// The provider picker owns its own keyboard — arrows, digits, enter,
			// esc and the typed-key screen are all its business. Ctrl+C is not: it
			// is the one key that must work on every screen, and this handler used
			// to be switched off for the whole picker phase. Ink runs with
			// `exitOnCtrlC: false` and raw mode means the tty raises no SIGINT, so
			// nothing else was going to answer it.
			//
			// One press, not the two the ready screen asks for. The ladder works by
			// printing "press again" into the transcript, and the transcript is not
			// rendered during the picker — so the old behaviour was not quite "the
			// key is dead" but the worse "the first press does something invisible
			// and the second exits", with nothing on screen naming either.
			if (phase === 'picker') {
				if (isAction('app:interrupt', input, key)) exitWithSummary()
				return
			}
			// The rewind dialog owns the keyboard while open.
			if (phase === 'edit') {
				if (editCommittedRef.current) return
				const view = rewindRef.current
				const closeRewind = () => {
					rewindGenRef.current += 1
					setEditList([])
					setRewindView(null)
					setPhase('ready')
				}
				if (!view) {
					closeRewind()
					return
				}
				if (isAction('app:interrupt', input, key) && !view.state.busy) {
					closeRewind()
					return
				}
				const step = rewindKey(view.state, input, key, {
					rows: view.rows,
					canSummarize: Boolean(session?.compactRange),
				})
				if (step.effect?.kind === 'close') {
					closeRewind()
					return
				}
				if (step.state !== view.state) setRewindView({ ...view, state: step.state })
				if (step.effect?.kind === 'choose') {
					void runRewindChoice(step.effect.row, step.effect.option, step.effect.context)
				}
				return
			}
			// Resume picker owns the keyboard while open.
			if (phase === 'resume' || phase === 'unarchive') {
				// Once a conversation is being read, the keyboard does nothing here.
				// The choice is already being acted on; a second Enter would start a
				// second read and an Esc would hand back a screen that is about to be
				// replaced regardless.
				if (resumeCommittedRef.current) return
				// A name being typed owns the keys until it is saved or put away.
				if (resumeRenaming !== null) {
					if (key.escape || isAction('app:interrupt', input, key)) setResumeRenaming(null)
					else if (key.return) {
						const target = resumeList[selectedResumeRef.current]
						const value = resumeRenaming
						setResumeRenaming(null)
						if (target) void renameResumeRow(target, value)
					} else {
						const next = editLine(resumeRenaming, { ...key, input })
						if (next !== null) setResumeRenaming(next)
					}
					return
				}
				// The key after ctrl+x answers it: ctrl+x again deletes, anything else keeps.
				const deleting = resumeDeletingRef.current
				if (deleting !== null) {
					setResumeDeleting(null)
					const target = resumeList[selectedResumeRef.current]
					if (key.ctrl && input === 'x' && target?.id === deleting) void deleteResumeRow(target)
					return
				}
				if (key.ctrl && input === 'x') {
					const target = resumeList[selectedResumeRef.current]
					if (!target) return
					if (target.folder !== undefined) {
						setResumeNotice('Open Namzu in that folder to delete its conversation.')
						return
					}
					if (palDefinitionRef.current) {
						setResumeNotice('A Pal conversation cannot be deleted here.')
						return
					}
					setResumeNotice(undefined)
					setResumeDeleting(target.id)
					return
				}
				if (phase === 'resume' && key.ctrl && input === 'a') {
					void toggleResumeScope()
					return
				}
				if (phase === 'resume' && key.ctrl && input === 'r') {
					const target = resumeList[selectedResumeRef.current]
					if (!target) return
					if (target.folder !== undefined) {
						setResumeNotice('Open that conversation from its own folder to rename it.')
						return
					}
					setResumeNotice(undefined)
					setResumeRenaming(target.named ? target.title : '')
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					setSelectedResume((index) =>
						moveSelection(
							index,
							resumeList.length,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
						),
					)
				} else if (key.upArrow)
					setSelectedResume((index) => moveSelection(index, resumeList.length, 'previous'))
				else if (key.downArrow)
					setSelectedResume((index) => moveSelection(index, resumeList.length, 'next'))
				else if (key.return) {
					const conv = resumeList[selectedResumeRef.current]
					if (conv?.folder !== undefined) {
						setResumeNotice(
							`That conversation belongs to ${conv.folder}. Open Namzu in that folder to continue it.`,
						)
						return
					}
					if (conv)
						void (phase === 'unarchive'
							? restoreArchivedConversation(conv)
							: resumeConversation(conv))
				} else if (key.escape || isAction('app:interrupt', input, key)) setPhase('ready')
				else {
					// Anything else typed narrows the list.
					const next = editLine(resumeQuery, { ...key, input })
					if (next !== null) {
						setResumeQuery(next)
						setResumeNotice(undefined)
						setSelectedResume(0)
					}
				}
				return
			}
			// One new or changed hook or tool server at a time. Leaving it is never an approval.
			if (phase === 'review') {
				const ch = input.toLowerCase()
				// Ctrl+C leaves, as on the trust screen; Esc starts without what was not answered.
				if (isAction('app:interrupt', input, key)) {
					exitWithSummary()
					return
				}
				if (key.escape) {
					answerEntry('later')
					return
				}
				// A key already on its way when the question appeared answers nothing.
				if (!consentPress(entryShownAtRef, Date.now())) return
				if (ch === 'y') answerEntry('run')
				else if (ch === 'x') answerEntry('off')
				else if (ch === 'n' || key.return) answerEntry('next')
				return
			}
			// Trust gate owns the keyboard until the folder is trusted or we exit.
			if (phase === 'trust') {
				const ch = input.toLowerCase()
				// Refusal answers on the first press and is never deferred. It only
				// exits: nothing is written, nothing has run, and a relaunch costs a
				// second — so an accidental refusal is the recoverable direction,
				// and making the escape hatch hesitate on the program's first screen
				// would read as a hang.
				if (ch === 'n' || key.escape || isAction('app:interrupt', input, key)) {
					exitWithSummary()
					return
				}
				// Enter is deliberately NOT trust, for the reason it is not approval
				// at the tool prompt — and more so here. The operator reached this
				// screen by typing `namzu` and pressing Enter, so a key repeat or an
				// impatient second press arrives while the gate is still painting;
				// this is the one moment in the program where an in-flight Enter is
				// close to expected. And the decision is durable: `acceptTrust`
				// writes the folder into `~/.namzu/trust.json`, which covers every
				// subfolder, so a stray keystroke grants standing permission to a
				// whole tree rather than to one call.
				if (!consentPress(trustShownAtRef, Date.now())) return
				if (ch === 'y') acceptTrust()
				// Offered only while the list cannot be read: a new list with this folder in it.
				else if (ch === 's' && trustListNotice !== undefined) acceptTrust(true)
				// The focus rests on the exit choice, so a deliberate Enter exits. It
				// can only leave: the in-flight Enter above is still ignored, and
				// nothing here grants trust.
				else if (key.return) exitWithSummary()
				return
			}
			// A pending permission prompt owns the keyboard: y/n/a decide it.
			if (permissionResolveRef.current) {
				const ch = input.toLowerCase()
				// A refusal being typed owns the keys until it is sent or put away.
				// Sending it is a refusal, so it is never held back by the settle window.
				const typing = permissionReasonRef.current
				if (typing !== null) {
					if (isAction('app:interrupt', input, key)) {
						interruptTurn(true)
						return
					}
					if (key.escape) {
						setPermissionReason(null)
						return
					}
					if (key.return) {
						const refusal = noWithReason(typing)
						if (refusal) resolvePermission(refusal)
						return
					}
					if (key.backspace || key.delete) {
						setPermissionReason(Array.from(typing).slice(0, -1).join(''))
						return
					}
					if (!key.ctrl && !key.meta && !key.tab && !key.upArrow && !key.downArrow) {
						setPermissionReason(appendTypedReason(typing, input))
					}
					return
				}
				// Every press that is not a refusal counts against the settle window: keys that keep
				// coming start it again, so typing into the message box cannot reach an approval.
				const mayGrant =
					isAction('app:interrupt', input, key) ||
					ch === 'n' ||
					key.escape ||
					consentPress(permissionOpenedAtRef, Date.now())
				if (permission && ch === 'd') {
					setPermissionReviewOffset(0)
					setPermissionDetailsOpen(!permissionDetailsOpenRef.current)
					return
				}
				if (permission && (key.upArrow || key.downArrow)) {
					const current = permissionChoiceRef.current
					const last =
						permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission)).length - 1
					const next = key.upArrow ? Math.max(0, current - 1) : Math.min(last, current + 1)
					setPermissionChoice(next as PermissionChoice)
					return
				}
				if (permission && (key.pageUp || key.pageDown || key.home || key.end)) {
					const answerCount = permissionAnswers(
						permission.toolCalls,
						permissionAnswerOptions(permission),
					).length
					const pageRows = Math.max(
						1,
						reviewPageRows(permission.toolCalls, terminal.rows, answerCount),
					)
					const count = permissionReviewRows(
						permissionReviewSource({
							summary: permission.summary,
							review: permission.review,
							detailsOpen: permissionDetailsOpenRef.current,
							single: permission.toolCalls.length === 1,
							columns: terminal.columns,
							pageRows,
						}),
						terminal.columns,
					).length
					const maxOffset = Math.max(0, count - pageRows)
					const current = Math.min(permissionReviewOffsetRef.current, maxOffset)
					const next = key.home
						? 0
						: key.end
							? maxOffset
							: key.pageUp
								? Math.max(0, current - pageRows)
								: Math.min(maxOffset, current + pageRows)
					setPermissionReviewOffset(next)
					return
				}
				// Refusing is never deferred or gated — it is the direction a
				// mistake is recoverable in, so it answers on the first press.
				if (isAction('app:interrupt', input, key)) {
					// At a question of the person's own turn, Ctrl+C ends like a plain No:
					// the kernel settles every call and the turn closes with one row.
					if (permission && endsTurnOnNo(permission)) {
						// Not an answer to the question: the rows for these calls say so.
						for (const call of permission.toolCalls) stoppedAtPromptRef.current.add(call.id)
						resolvePermission(plainNo(true))
						return
					}
					interruptWithRow(true)
					return
				}
				const noDecision = permission ? plainNo(endsTurnOnNo(permission)) : plainNo(false)
				if (ch === 'n' || key.escape) {
					// The person's own No is recorded as theirs, so the step reads "You declined
					// this" and not the refusal text the model was given.
					resolvePermission(noDecision)
					return
				}
				const answers = permission
					? permissionAnswers(permission.toolCalls, permissionAnswerOptions(permission))
					: []
				// Tab on the No row opens the person's own words for this one call.
				if (key.tab && !key.shift) {
					if (answers[permissionChoiceRef.current]?.kind === 'reject') setPermissionReason('')
					return
				}
				// Every approval waits out the settle window: `y`, `a`, a digit and
				// Enter alike. Enter confirms the answer the cursor is on, which
				// opens on "Yes" — the prompt an operator knows from elsewhere — so
				// the window is what stands between an in-flight Enter and a call
				// the operator never looked at. Refusals above never wait.
				if (!mayGrant) return
				// The answers on screen, so a digit or Enter means what it is next
				// to: a batch-only prompt (a scheduled run) has no "allow all", and
				// neither its `a` nor a `3` answers it.
				const numbered = /^[1-9]$/.test(ch) ? Number(ch) - 1 : null
				const chosen = key.return ? permissionChoiceRef.current : numbered
				// Shift+Tab is the "accept edits" answer where one is offered.
				const answer =
					key.tab && key.shift
						? answers.find((candidate) => candidate.kind === 'approve-edits')
						: ch === 'y'
							? answers[0]
							: chosen !== null
								? answers[chosen]
								: undefined
				if (!answer) return
				applyPermissionAnswer(answer, noDecision)
				return
			}
			// The Background dialog lists this AgentSession's commands and monitors and
			// this conversation's subagents. Consent always takes precedence above; the
			// composer stays mounted but hidden below.
			const shellView = jobSurfaceRef.current
			if (shellView) {
				if (shellView.ownerSession !== session) {
					setJobSurface(null)
					return
				}
				// The Return that submitted /tasks must not also inspect or stop a
				// row before the new screen has painted.
				if (jobSurfaceCommittedRef.current !== shellView) return
				if (isAction('app:interrupt', input, key)) {
					setJobSurface(null)
					return
				}
				const entries = listedBackgroundRows(
					backgroundJobs,
					subagentsRef.current,
					timerSnapshot,
					Date.now(),
					shellView.detailKey,
				)
				// A selected row that has left the list is not a selection: the panel draws the first row listed, so keys act on that one.
				const selectedId =
					shellView.detailKey ??
					(entries.some((entry) => entry.key === shellView.selectedKey)
						? shellView.selectedKey
						: entries[0]?.key)
				const selectedEntry = entries.find((entry) => entry.key === selectedId)
				if (shellView.detailKey) {
					// Detail: ← goes back to the list; esc, enter and space close the dialog.
					if (key.leftArrow) {
						setJobSurface({ ...shellView, detailKey: null, tailOffset: 0, notice: undefined })
						return
					}
					if (key.escape || key.return || input === ' ') {
						setJobSurface(null)
						return
					}
				} else if (key.escape) {
					setJobSurface(null)
					return
				}
				if (input.toLowerCase() === 'x' && selectedEntry && isRowRunning(selectedEntry)) {
					if (selectedEntry.kind === 'timer') {
						// The same timer the model's timer_cancel reaches: it is gone from timer_list too.
						const id = selectedEntry.timer.id
						const scheduler = scheduleRef.current?.timers
						if (!scheduler) return
						void scheduler.cancel(id).then((found) => {
							const current = jobSurfaceRef.current
							if (!current || current.ownerSession !== shellView.ownerSession) return
							const left = scheduler.list()
							setTimerSnapshot(left)
							const remaining = listedBackgroundRows(
								backgroundJobs,
								subagentsRef.current,
								left,
								Date.now(),
							)
							setJobSurface({
								...current,
								detailKey: null,
								selectedKey: remaining.some((row) => row.key === current.selectedKey)
									? current.selectedKey
									: (remaining[0]?.key ?? null),
								notice: found ? 'Timer cancelled.' : 'That timer had already fired.',
							})
						})
						return
					}
					if (selectedEntry.kind === 'agent') {
						// The row moves to Completed by itself once the child reports its end.
						session?.stopSubagent?.(selectedEntry.agent.viewId)
						return
					}
					const selectedJob = selectedEntry.job
					if (!session?.stopJob || shellView.busyJobId) return
					const owner = session
					const stopJob = owner.stopJob
					if (!stopJob) return
					setJobSurface({
						...shellView,
						busyJobId: selectedJob.id,
						notice: undefined,
					})
					void stopJob(selectedJob.id).then(
						(result) => {
							if (previousSessionRef.current !== owner) return
							setJobSnapshot({
								ownerSession: owner,
								jobs: owner.jobs?.() ?? [],
							})
							const current = jobSurfaceRef.current
							if (current?.busyJobId === selectedJob.id)
								setJobSurface({
									...current,
									busyJobId: undefined,
									notice:
										result.status === 'killed'
											? 'Stopped.'
											: result.status === 'exited'
												? `Already finished (exit code ${result.exitCode ?? '?'}).`
												: 'The stop request did not finish.',
								})
						},
						(error) => {
							if (previousSessionRef.current !== owner) return
							const current = jobSurfaceRef.current
							if (current?.busyJobId === selectedJob.id)
								setJobSurface({
									...current,
									busyJobId: undefined,
									notice: explainFailure(error, 'Could not stop the command.'),
								})
						},
					)
					return
				}
				if (shellView.detailKey && selectedEntry?.kind === 'job') {
					let output: BackgroundJobOutput | undefined
					try {
						output = session?.readJob?.(selectedEntry.job.id)
					} catch {
						output = undefined
					}
					const max = maxBackgroundJobTailOffset(
						output,
						terminal.rows,
						Math.max(1, terminal.columns - SCREEN_MARGIN),
					)
					const page = backgroundJobOutputPageSize(terminal.rows)
					const offset = Math.min(shellView.tailOffset, max)
					const next =
						key.home || input === 'g'
							? max
							: key.end || input === 'G'
								? 0
								: key.pageUp
									? Math.min(max, offset + page)
									: key.pageDown
										? Math.max(0, offset - page)
										: key.upArrow
											? Math.min(max, offset + 1)
											: key.downArrow
												? Math.max(0, offset - 1)
												: null
					if (next !== null)
						setJobSurface({
							...shellView,
							tailOffset: next,
							notice: undefined,
						})
					return
				}
				if (key.return && selectedEntry) {
					if (selectedEntry.kind === 'timer') {
						// The whole prompt is read in the detail view; the list row cuts it short.
						setJobSurface({
							...shellView,
							selectedKey: selectedEntry.key,
							detailKey: selectedEntry.key,
							tailOffset: 0,
							notice: undefined,
						})
						return
					}
					if (selectedEntry.kind === 'agent') {
						// A subagent opens in the transcript view the agents rail uses.
						setJobSurface(null)
						setAgentSurface({
							kind: 'transcript',
							selectedPhaseId: selectedEntry.agent.phaseId,
							selectedId: selectedEntry.agent.viewId,
							returnFocus: 'agents',
							tailOffset: 0,
						})
						return
					}
					setJobSurface({
						...shellView,
						selectedKey: selectedEntry.key,
						detailKey: selectedEntry.key,
						tailOffset: 0,
						notice: undefined,
					})
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown || key.upArrow || key.downArrow) {
					const current = Math.max(
						0,
						entries.findIndex((entry) => entry.key === shellView.selectedKey),
					)
					const page = backgroundJobsPageSize(terminal.rows)
					const next = key.home
						? 0
						: key.end
							? entries.length - 1
							: key.pageUp
								? Math.max(0, current - page)
								: key.pageDown
									? Math.min(entries.length - 1, current + page)
									: key.upArrow
										? Math.max(0, current - 1)
										: Math.min(entries.length - 1, current + 1)
					const entry = entries[next]
					if (entry)
						setJobSurface({
							...shellView,
							selectedKey: entry.key,
							notice: undefined,
						})
				}
				return
			}
			// The active child count already advertises this key beside Working.
			// Open the same retained cockpit as `/agent`; Enter then drills into a
			// child's transcript. Keep the shortcut below consent so it can never
			// hide an approval that owns the keyboard.
			// The agents rail owns the arrows, Enter, x and Esc while it is focused.
			// Any other key hands the keyboard back to the composer.
			const railTarget = railFocusRef.current
			if (railTarget !== null && railJustFocusedRef.current) return
			if (railTarget !== null) {
				const rows = railRowsRef.current
				const flows = railWorkflowsRef.current
				const chordPending = railChordRef.current
				railChordRef.current = false
				// `main` (only beside agent rows), then the agents, then the workflows:
				// the order they are drawn in.
				const ids = [
					...(shellCountRef.current > 0 ? [SHELLS_FOCUS] : []),
					...(railShowsMain(
						rows.length + (teamFoldedRef.current > 0 ? 1 : 0),
						viewingAgentRef.current,
					)
						? ['main']
						: []),
					...rows.map((agent) => agent.viewId),
					...(teamFoldedRef.current > 0 ? [TEAM_IDLE_FOLD_FOCUS] : []),
					...flows.map((f) => f.focusId),
				]
				const at = Math.max(0, ids.indexOf(railTarget))
				const selected = rows.find((agent) => agent.viewId === railTarget)
				const selectedWorkflow = flows.find((flow) => flow.focusId === railTarget)
				if (
					ids.length === 0 ||
					(ids.length === 1 && ids[0] === 'main' && viewingAgentRef.current === null) ||
					(agentSurfaceRef.current && viewingAgentRef.current === null)
				) {
					setRailFocus(null)
				} else if (key.escape) {
					setRailFocus(null)
					return
				} else if (isChordLead(input, key)) {
					railChordRef.current = true
					return
				} else if (chordPending && isChordAction('chat:killAgents', input, key)) {
					// Background agents only; workflows are stopped one at a time with `x`.
					requestStopAllAgents()
					return
				} else if ((key.leftArrow || key.rightArrow) && !key.ctrl && !key.meta && !key.shift) {
					// The footer's items are the tasks (the shell pill, `main` and the agents) and the
					// workflows: → goes to the first workflow, ← back to the first task. Neither leaves
					// the rows; Esc does.
					const inWorkflows = flows.some((flow) => flow.focusId === railTarget)
					if (key.rightArrow && !inWorkflows && flows[0]) setRailFocus(flows[0].focusId)
					else if (key.leftArrow && inWorkflows && ids.length > flows.length)
						setRailFocus(ids[0] ?? null)
					return
				} else if (railStep(input, key) !== undefined) {
					const step = railStep(input, key)
					if (step === -1 && at === 0) {
						// Up from the first stop hands the keyboard back to the box; the
						// draft and caret are untouched because the composer never lost them.
						setRailFocus(null)
						return
					}
					if (step === 1 && at === ids.length - 1 && railTarget === SHELLS_FOCUS) {
						// Nothing follows the shell pill: Down opens what Enter would.
						setRailFocus(null)
						openBackgroundTasks()
						return
					}
					const index = at + (step ?? 0)
					setRailFocus(ids[Math.max(0, Math.min(ids.length - 1, index))] ?? ids[0] ?? null)
					return
				} else if (key.return) {
					activateRailRow(railTarget)
					return
				} else if (input === 'x' && !key.ctrl && !key.meta) {
					if (selectedWorkflow) {
						if (railWorkflowActionFor(selectedWorkflow) === 'stop') {
							if (selectedWorkflow.runId !== undefined) {
								// A run is stopped as a whole: queued agents never start.
								session?.workflows?.stop(selectedWorkflow.runId)
								return
							}
							// Every member still going is stopped the way `x` on its own
							// row would; the row settles by itself as they report their end.
							for (const member of selectedWorkflow.agents) {
								if (!['completed', 'failed', 'cancelled'].includes(member.status)) {
									session?.stopSubagent?.(member.viewId)
								}
							}
						} else {
							setDismissedAgents((current) => new Set(current).add(selectedWorkflow.focusId))
							setRailFocus(ids[at + 1] ?? ids[at - 1] ?? null)
						}
						return
					}
					if (!selected) return
					const teammate = teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)
					if (teammate && railActionFor(selected, teammate) === 'stop') {
						// A teammate is a long-lived member, so stopping it asks once more: the same key again.
						if (teamStopStep(teamStopArmedRef.current, selected.viewId, Date.now()) === 'ask') {
							teamStopArmedRef.current = { viewId: selected.viewId, at: Date.now() }
							setTeamStopAsked(selected.viewId)
							if (teamStopTimerRef.current) clearTimeout(teamStopTimerRef.current)
							teamStopTimerRef.current = setTimeout(() => {
								teamStopArmedRef.current = null
								setTeamStopAsked(null)
							}, TEAM_STOP_CONFIRM_MS)
							return
						}
						teamStopArmedRef.current = null
						setTeamStopAsked(null)
						session?.stopSubagent?.(selected.viewId)
					} else if (railActionFor(selected, teammate) === 'stop') {
						// The row turns into a finished one by itself once the child
						// reports its end; nothing else to update here.
						session?.stopSubagent?.(selected.viewId)
					} else {
						setDismissedAgents((current) => new Set(current).add(selected.viewId))
						setRailFocus(ids[at + 1] ?? ids[at - 1] ?? null)
					}
					return
				} else {
					setRailFocus(null)
					// The key that leaves the rail is not lost: a character goes to the
					// input box, so a command can be typed without pressing Esc first.
					const typed = railTypedText(input, key)
					if (typed !== undefined) {
						if (!composerHasDraftRef.current) {
							composerDraftTokenRef.current += 1
							setComposerDraft({
								token: composerDraftTokenRef.current,
								text: typed,
							})
						}
						return
					}
				}
			}
			if (isAction('app:toggleTodos', input, key)) {
				const next = !checklistOpenRef.current
				setChecklistExpanded(next)
				setChecklistPinned(next)
				// Saved like the other display choices; a file that cannot be written
				// still leaves the checklist as pressed for this run.
				try {
					setUserConfigValue(['tui', 'showExpandedTodos'], next)
				} catch {}
				return
			}
			// Child observation owns navigation, but never outranks consent: the
			// permission branch above preempts it if a child or parent call asks.
			const agentView = agentSurfaceRef.current
			if (agentView) {
				// The Return that opened `/agent` cannot also drill into the
				// highlighted child before the list has appeared on screen.
				if (agentSurfaceCommittedRef.current !== agentView) return
				const agents = subagentsRef.current
				if (agentView.kind === 'cockpit') {
					const workflows = agentWorkflows(agents, workflowRunsRef.current)
					const workflowIndex = Math.max(
						0,
						workflows.findIndex((workflow) =>
							workflow.phases.some((phase) => phase.id === agentView.selectedPhaseId),
						),
					)
					const workflow = workflows[workflowIndex]
					const phases = workflow?.phases ?? []
					const phaseIndex = Math.max(
						0,
						phases.findIndex((phase) => phase.id === agentView.selectedPhaseId),
					)
					const phase = phases[phaseIndex]
					const phaseAgents = phase?.agents ?? []
					const agentIndex = Math.max(
						0,
						phaseAgents.findIndex((agent) => agent.viewId === agentView.selectedId),
					)
					const selected = phaseAgents[agentIndex]
					// A phase a workflow declared that nothing has started in has no
					// agent: it can be looked at, not drilled into.
					if (!phase || (!selected && workflow?.runId === undefined)) {
						setAgentSurface(null)
						return
					}
					const hasPhaseLevel = workflow ? cockpitEntryFocus(workflow) === 'phases' : false
					if (isAction('app:interrupt', input, key) || input.toLowerCase() === 'q') {
						setAgentSurface(null)
						return
					}
					if (key.escape) {
						if (agentView.railReturn !== undefined) {
							// Opened from a workflow row: one step up inside the workflow,
							// then back to the row — never out to the list of workflows.
							if (agentView.focus === 'agents' && hasPhaseLevel) {
								setAgentSurface({ ...agentView, focus: 'phases' })
								return
							}
							// Closing hands the keyboard back to the message box, as the
							// view replaced it while open.
							setAgentSurface(null)
							setRailFocus(null)
							return
						}
						if (agentView.focus === 'agents' && hasPhaseLevel) {
							setAgentSurface({ ...agentView, focus: 'phases' })
							return
						}
						setAgentSurface(
							workflows.length > 1 && agentView.focus !== 'workflows'
								? { ...agentView, focus: 'workflows' }
								: null,
						)
						return
					}
					// Left walks one level up, as Esc does, and closes the view at the top.
					if (key.leftArrow) {
						if (agentView.focus === 'agents' && hasPhaseLevel) {
							setAgentSurface({ ...agentView, focus: 'phases' })
						} else if (agentView.focus !== 'workflows') {
							if (agentView.railReturn !== undefined) {
								setAgentSurface(null)
								setRailFocus(null)
							} else if (workflows.length > 1) {
								setAgentSurface({ ...agentView, focus: 'workflows' })
							} else {
								setAgentSurface(null)
							}
						} else {
							setAgentSurface(null)
						}
						return
					}
					// `x` stops what the level lists: the whole workflow on the phases,
					// the one agent on its agents.
					if (input === 'x' && !key.ctrl && !key.meta && agentView.focus !== 'workflows') {
						if (workflow?.runId !== undefined) {
							// A run: the phases level stops the whole run, an agent's level
							// skips that one agent and the script goes on without it.
							if (agentView.focus === 'phases') session?.workflows?.stop(workflow.runId)
							else if (selected?.workflowAgentIndex !== undefined)
								session?.workflows?.skipAgent(workflow.runId, selected.workflowAgentIndex)
							return
						}
						const targets = agentView.focus === 'phases' ? (workflow?.agents ?? []) : [selected]
						for (const member of targets) {
							if (!member) continue
							if (!['completed', 'failed', 'cancelled'].includes(member.status)) {
								session?.stopSubagent?.(member.viewId)
							}
						}
						return
					}
					if (key.rightArrow || key.return) {
						if (agentView.focus === 'workflows') {
							setAgentSurface({
								...agentView,
								focus: workflow ? cockpitEntryFocus(workflow) : 'agents',
							})
							return
						}
						if (agentView.focus === 'phases') {
							setAgentSurface({ ...agentView, focus: 'agents' })
							return
						}
						if (!selected) return
						setAgentSurface({
							kind: 'transcript',
							selectedPhaseId: phase.id,
							selectedId: selected.viewId,
							returnFocus: agentView.focus,
							tailOffset: 0,
							...(agentView.railReturn !== undefined ? { railReturn: agentView.railReturn } : {}),
						})
						return
					}
					// `j` and `k` move as Down and Up do; Space closes the view.
					const plainJ = input === 'j' && !key.ctrl && !key.meta
					const plainK = input === 'k' && !key.ctrl && !key.meta
					if (input === ' ' && !key.ctrl && !key.meta) {
						setAgentSurface(null)
						return
					}
					if (
						key.home ||
						key.end ||
						key.pageUp ||
						key.pageDown ||
						key.upArrow ||
						key.downArrow ||
						plainJ ||
						plainK
					) {
						const movement = key.home
							? 'first'
							: key.end
								? 'last'
								: key.pageUp
									? 'previous-page'
									: key.pageDown
										? 'next-page'
										: key.upArrow || plainK
											? 'previous'
											: 'next'
						if (agentView.focus === 'workflows') {
							const next = moveSelection(
								workflowIndex,
								workflows.length,
								movement,
								agentWorkflowPageSize(terminal.rows),
							)
							const targetPhase = workflows[next]?.phases[0]
							const targetAgent = targetPhase?.agents[0]
							if (targetPhase && (targetAgent || workflows[next]?.runId !== undefined)) {
								setAgentSurface({
									...agentView,
									selectedPhaseId: targetPhase.id,
									selectedId: targetAgent?.viewId ?? '',
								})
							}
						} else if (agentView.focus === 'phases') {
							const next = moveSelection(
								phaseIndex,
								phases.length,
								movement,
								agentPhasePageSize(terminal.rows, agentCockpitIsWide(terminal.columns)),
							)
							const targetPhase = phases[next]
							const targetAgent = targetPhase?.agents[0]
							if (targetPhase && (targetAgent || workflow?.runId !== undefined)) {
								setAgentSurface({
									...agentView,
									selectedPhaseId: targetPhase.id,
									selectedId: targetAgent?.viewId ?? '',
								})
							}
						} else {
							const next = moveSelection(
								agentIndex,
								phaseAgents.length,
								movement,
								agentPickerPageSize(terminal.rows, agentCockpitIsWide(terminal.columns)),
							)
							const target = phaseAgents[next]
							if (target) setAgentSurface({ ...agentView, selectedId: target.viewId })
						}
					}
					return
				}

				const selected = agents.find((agent) => agent.viewId === agentView.selectedId)
				if (!selected) {
					setAgentSurface(null)
					return
				}

				if (viewingAgentRef.current === selected.viewId) {
					// Viewing: the main composer is live and owns the typing, so only
					// the keys it does not use are read here.
					//
					// Esc on a running agent stops it and stays in the view; on one that
					// has ended it goes back to the conversation (its row lingers, the
					// draft stays in the composer). Ctrl+C never ends the agent: it
					// clears what is typed, else goes back, and interrupts the
					// conversation's own turn too if one is running.
					if (key.escape) {
						// Esc leaves a teammate's transcript for the lead's; it never stops a member of the team.
						const teammate = teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)
						if (!teammate && railActionFor(selected) === 'stop') {
							session?.stopSubagent?.(selected.viewId)
							return
						}
						// A working teammate has its turn cut short and stays on the team; the next Esc, once it is idle, goes back.
						if (teammate?.state === 'working' && session?.interruptTeammate?.(selected.viewId)) {
							setViewNotice(undefined)
							return
						}
						setAgentSurface(null)
						setViewNotice(undefined)
						return
					}
					if (isAction('app:interrupt', input, key)) {
						if (!abortRef.current && clearComposerRef.current?.()) return
						setAgentSurface(null)
						setViewNotice(undefined)
						if (abortRef.current) interruptWithRow(true)
						return
					}
					if (key.pageUp || key.pageDown || key.home || key.end) {
						const rows = agentViewPageRows(terminal.rows, viewRailRowsRef.current)
						const max = maxAgentViewTailOffset(
							selected,
							rows,
							Math.max(1, terminal.columns - SCREEN_MARGIN),
							teamSnapRef.current.members.some((m) => m.viewId === selected.viewId)
								? {
										name: '',
										hint: teamViewEscHint(
											teamSnapRef.current.members.find((m) => m.viewId === selected.viewId)?.state,
										),
									}
								: undefined,
						)
						const offset = Math.min(agentView.tailOffset, max)
						const next = key.home
							? max
							: key.end
								? 0
								: key.pageUp
									? Math.min(max, offset + rows)
									: Math.max(0, offset - rows)
						setAgentSurface({ ...agentView, tailOffset: next })
						return
					}
					// Everything else belongs to the composer and the rail below.
				} else {
					if (
						(!agentView.composing && input.toLowerCase() === 'q') ||
						isAction('app:interrupt', input, key)
					) {
						setAgentSurface(null)
						return
					}
					if (key.escape && agentView.fromRail) {
						setAgentSurface(null)
						setRailFocus(selected.viewId)
						return
					}
					if (key.escape) {
						setAgentSurface({
							kind: 'cockpit',
							selectedPhaseId: agentView.selectedPhaseId,
							selectedId: selected.viewId,
							focus: agentView.returnFocus,
							...(agentView.railReturn !== undefined ? { railReturn: agentView.railReturn } : {}),
						})
						return
					}
					if (key.tab && key.shift) {
						cyclePermissionMode()
						return
					}
					if (key.home || key.end || key.pageUp || key.pageDown || key.upArrow || key.downArrow) {
						// Reserving the replayed banner's row here too keeps one PgDn a
						// screenful of what is actually visible.
						const historyRows = terminal.rows
						const page = agentTranscriptPageSize(historyRows, selected.replayed ? 1 : 0)
						const max = maxAgentTranscriptTailOffset(selected, historyRows, terminal.columns)
						const offset = Math.min(agentView.tailOffset, max)
						const next = key.home
							? max
							: key.end
								? 0
								: key.pageUp
									? Math.min(max, offset + page)
									: key.pageDown
										? Math.max(0, offset - page)
										: key.upArrow
											? Math.min(max, offset + 1)
											: Math.max(0, offset - 1)
						setAgentSurface({ ...agentView, tailOffset: next })
					}
					return
				}
			}
			// A host-owned text prompt has its own input hook. This synchronous ref
			// claims the interval before React paints it too, so App cannot read a
			// key repeat as an interrupt, exit ladder, or finite-menu choice.
			if (textPromptRef.current) return
			// Finite slash-command choices own the keyboard below a live permission
			// request and above the ordinary composer. Their values are a captured
			// menu, so a provider/session change cannot silently reinterpret Enter.
			if (choicePickerRef.current) {
				const picker = choicePickerRef.current
				// Composer publishes a chooser while handling Return. App receives the
				// same input dispatch (and key repeat can arrive before the commit), so
				// the synchronous ref is an ownership fence but not yet an actionable
				// menu. Only the exact object React committed may consume a choice.
				if (choicePickerCommittedRef.current !== picker) return
				if (picker.kind === 'plugin-screen') {
					const screen = pluginScreenRef.current
					if (!screen) return
					if (isAction('app:interrupt', input, key)) {
						setPluginScreen(null)
						setChoicePicker(null)
						return
					}
					const columns = Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN)
					const outcome = stepPluginScreen(
						screen,
						{
							input,
							up: key.upArrow,
							down: key.downArrow,
							left: key.leftArrow,
							right: key.rightArrow,
							pageUp: key.pageUp,
							pageDown: key.pageDown,
							home: key.home,
							end: key.end,
							escape: key.escape,
							return: key.return,
							backspace: key.backspace,
							delete: key.delete,
							ctrl: key.ctrl,
							meta: key.meta,
						} satisfies ScreenKey,
						pluginScreenMaxScroll(screen, columns, terminal.rows ?? 24),
					)
					if (outcome.close) {
						setPluginScreen(null)
						setChoicePicker(null)
						return
					}
					setPluginScreen(outcome.state)
					if (outcome.effect) runPluginEffect(outcome.state, outcome.effect)
					return
				}
				if (picker.kind === 'schedule-screen') {
					const screen = scheduleScreenRef.current
					if (!screen) return
					if (isAction('app:interrupt', input, key)) {
						closeScheduleScreen()
						return
					}
					const outcome = stepScheduleScreen(
						screen,
						{
							input,
							up: key.upArrow,
							down: key.downArrow,
							pageUp: key.pageUp,
							pageDown: key.pageDown,
							home: key.home,
							end: key.end,
							escape: key.escape,
							return: key.return,
							ctrl: key.ctrl,
							meta: key.meta,
						},
						scheduleScreenBounds(
							screen,
							Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN),
							terminal.rows ?? 24,
						),
						scheduleModelName(),
					)
					if (outcome.close) {
						closeScheduleScreen()
						return
					}
					setScheduleScreen(outcome.state)
					if (outcome.effect) runScheduleScreen(outcome.effect)
					return
				}
				if (picker.kind === 'skills-manager') {
					const manager = skillsManagerRef.current
					if (!manager) return
					if (isAction('app:interrupt', input, key)) {
						// Ctrl+C leaves without saving; Esc is what saves.
						setSkillsManager(null)
						setChoicePicker(null)
						return
					}
					const step = manageSkills(manager, {
						input,
						up: key.upArrow,
						down: key.downArrow,
						pageUp: key.pageUp,
						pageDown: key.pageDown,
						home: key.home,
						end: key.end,
						escape: key.escape,
						return: key.return,
						backspace: key.backspace,
						delete: key.delete,
						ctrl: key.ctrl,
						meta: key.meta,
					} satisfies ManagerKey)
					if (!step.close) {
						setSkillsManager(step.state)
						return
					}
					const changes = pendingSkillChanges(step.state)
					const saved = saveSkillOverrides(ctx.cwd, changes)
					setSkillsManager(null)
					setChoicePicker(null)
					if (saved.ok && saved.changed > 0) {
						// The next turn and `/skills <name>` read the new states at once.
						const overrides: Record<string, SkillOverride> = {
							...(ctxRef.current.skills?.overrides ?? {}),
						}
						for (const [name, wanted] of Object.entries(changes)) {
							if (wanted === null) delete overrides[name]
							else overrides[name] = wanted
						}
						// A name the weaker layers turn off needs an explicit `on` to stay on.
						const next = {
							...ctxRef.current,
							skills: { ...ctxRef.current.skills, overrides },
						}
						ctxRef.current = next
						setCtx(next)
					}
					const line = closingLine(
						saved.ok ? saved.changed : 0,
						saved.ok ? undefined : saved.message,
					)
					pushMessage('system', line.text)
					return
				}
				const searchable = choicePickerSearchable(picker)
				const options = filterChoiceOptions(picker.options, choiceQueryRef.current)
				const applyVisibleChoice = (index: number) => {
					const option = options[index]
					if (option) applyChoiceSelection(picker.options.indexOf(option))
				}
				if (key.escape || isAction('app:interrupt', input, key)) {
					reviewChoiceInFlightRef.current = null
					setSelectedChoice(0)
					setChoicePicker(key.escape ? (picker.back ?? null) : null)
					// Leaving the offer or the connect picker is "Not now": it asks again at most once a day.
					if (picker.kind === 'decision-setup') {
						try {
							// With a step to go back to, the flow goes on and keeps its record.
							recordDecisionAnswer('later', picker.back === undefined)
						} catch {
							// An unwritable record costs one more question.
						}
					}
					return
				}
				if (
					picker.kind === 'account' &&
					key.ctrl &&
					(input === 'r' || input === 'x' || input === 'a')
				) {
					const chosen = options[selectedChoiceRef.current]
					const id = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					if (id && id !== ADD_ACCOUNT_VALUE) {
						accountActionsRef.current?.manage(
							input === 'r' ? 'rename' : input === 'x' ? 'remove' : 'auto',
							id,
						)
					}
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					const pageSize = choicePickerWindowSize({
						rows: terminal.rows,
						columns: Math.max(1, (terminal.columns ?? 80) - SCREEN_MARGIN),
						searchable,
						notice: Boolean(picker.notice),
						selectedDescription: options.some((option) =>
							Boolean(option.selectedDescription || option.disabledReason),
						),
						windowSize: picker.kind === 'command' ? picker.windowSize : undefined,
					})
					setSelectedChoice((index) =>
						moveChoiceSelection(
							options,
							index,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
							pageSize,
						),
					)
					return
				}
				if (key.upArrow || (key.leftArrow && picker.kind === 'reasoning-effort')) {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'previous'))
					return
				}
				if (key.rightArrow && picker.kind === 'reasoning-effort') {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'next'))
					return
				}
				if (key.tab && picker.kind === 'reasoning-effort') {
					// Tab flips the pending hypermode state at whatever effort is highlighted
					// and redraws the row; nothing is written and the picker stays open. Enter
					// commits it with the level.
					if (picker.workflowsOff) {
						const refusal = hypermodeRefusal(ctx)
						if (refusal) pushMessage('system', refusal)
						return
					}
					setChoicePicker(
						withHypermodePending(picker, !(picker.hypermodePending ?? hypermodeRef.current)),
					)
					return
				}
				if (key.downArrow) {
					setSelectedChoice((index) => moveChoiceSelection(options, index, 'next'))
					return
				}
				if (key.return) {
					applyVisibleChoice(selectedChoiceRef.current)
					return
				}
				if (searchable && !key.ctrl && !key.meta && (key.backspace || key.delete || input)) {
					const next =
						key.backspace || key.delete
							? eraseLastChoiceGrapheme(choiceQueryRef.current)
							: choiceQueryRef.current + input.replace(/\p{Cc}/gu, '')
					choiceQueryRef.current = next
					setChoiceQuery(next)
					setSelectedChoice(
						moveChoiceSelection(filterChoiceOptions(picker.options, next), 0, 'first'),
					)
					return
				}
				if (picker.kind === 'workflow-runs' && input === 'r' && !key.ctrl && !key.meta) {
					// Does not start anything itself: it asks the model to make the `workflow`
					// call, so the operator approves the resume in the usual review.
					const chosen = options[selectedChoiceRef.current]
					const runId = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					const run = workflowRunsRef.current.find((item) => item.runId === runId)
					if (run && canResumeRun(run)) {
						setChoicePicker(null)
						wakeLedgerRef.current.noteWorkflowEnd(
							`resume:${run.runId}`,
							`The person asked to resume workflow ${JSON.stringify(run.name)} (run ${run.runId}) from /workflows. Call ${resumeCallText(run.scriptPath, run.runId)} now. Agents whose prompt and options are unchanged return their saved results. They will review and approve the resume before it starts.`,
						)
						pushMessage('system', `Asking to resume ${run.name}.`)
						enqueueQueued({
							kind: 'notice',
							text: `Resume workflow ${run.name}.`,
							generation: conversationGenRef.current,
						})
					}
					return
				}
				if (picker.kind === 'workflow-runs' && input === 'x' && !key.ctrl && !key.meta) {
					// Stops the highlighted run when it is still going; a finished one has nothing to stop.
					const chosen = options[selectedChoiceRef.current]
					const runId = chosen ? picker.values[picker.options.indexOf(chosen)] : undefined
					const run = workflowRunsRef.current.find((item) => item.runId === runId)
					if (run?.status === 'running') {
						session?.workflows?.stop(run.runId)
						setChoicePicker(null)
						pushMessage('system', `Stopping ${run.name}.`)
					}
					return
				}
				if (/^[1-9]$/.test(input)) {
					const index = Number(input) - 1
					if (options[index]) applyVisibleChoice(index)
					return
				}
				// The reasoning menu that follows a model pick was not asked for by a
				// command, so a command typed over it is the person's next move: the menu
				// is left (the model keeps its default effort, as with Esc) and the text
				// goes to the composer, not into the menu where Enter would then pick a level.
				if (
					picker.kind === 'reasoning-effort' &&
					picker.selectedSession !== undefined &&
					!key.ctrl &&
					!key.meta &&
					/^\/\S*$/.test(input)
				) {
					setChoicePicker(null)
					composerDraftTokenRef.current += 1
					setComposerDraft({ token: composerDraftTokenRef.current, text: input })
				}
				return
			}
			// `/copy` holds a source snapshot, not a lifecycle phase. Permission
			// stays above it in this handler so an approval request that arrives
			// while the picker is open cannot have its keys stolen by the chooser.
			if (copyPickerRef.current) {
				// The Return that submitted `/copy` is an ownership fence, not a
				// selection made against a picker the operator has not seen yet.
				if (copyPickerCommittedRef.current !== copyPickerRef.current) return
				const targets = copyPickerRef.current.targets
				if (key.escape || isAction('app:interrupt', input, key)) {
					setCopyPicker(null)
					return
				}
				if (key.home || key.end || key.pageUp || key.pageDown) {
					setSelectedCopy((index) =>
						moveSelection(
							index,
							targets.length,
							key.home ? 'first' : key.end ? 'last' : key.pageUp ? 'previous-page' : 'next-page',
						),
					)
					return
				}
				if (key.upArrow) {
					setSelectedCopy((index) => moveSelection(index, targets.length, 'previous'))
					return
				}
				if (key.downArrow) {
					setSelectedCopy((index) => moveSelection(index, targets.length, 'next'))
					return
				}
				if (key.return) {
					sendCopyRequest(selectedCopyRef.current)
					return
				}
				if (/^[1-9]$/.test(input)) {
					const index = Number(input) - 1
					if (targets[index]) sendCopyRequest(index)
				}
				return
			}
			// Terminal-native display clear. It deliberately shares `/clear-screen`'s
			// view-only boundary: model history, durable history and the active
			// conversation remain untouched. A live turn is refused instead of
			// erasing the only visible account of work that is still changing.
			if (isAction('chat:clearScreen', input, key)) {
				if (state !== 'idle' || abortRef.current || hasUnsettledTurn()) {
					pushMessage('system', 'Ctrl+L is unavailable while a reply is in progress.')
					return
				}
				void printLiveRowsBeforeClear().then(() => {
					settleAllRef.current = false
					setMessages([])
					resetTranscript()
				})
				return
			}
			// ctrl+shift+c is the copy chord many terminals use: it copies a selection (in the
			// fullscreen view) and is never the interrupt, so with nothing selected it does nothing.
			if (key.ctrl && key.shift && input === 'c') {
				fullscreenControl.current?.takeCopy()
				return
			}
			// Fullscreen: Esc closes the search or lets go of a selection before it is
			// anything else, and ctrl+c copies a selection that was not copied on release.
			if (fullscreenControl.current) {
				if (key.escape && fullscreenControl.current.takeEscape()) return
				if (isAction('app:interrupt', input, key) && fullscreenControl.current.takeCopy()) return
			}
			// A Codex sign-in is waiting on the browser: Esc cancels it and removes
			// the half-made account folder.
			if (key.escape && accountLoginRef.current) {
				accountLoginRef.current.abort()
				return
			}
			// A turn a tool paused for a person: Enter on an empty composer
			// continues it, Esc stops it (the turn is abandoned, like /abandon).
			// Typing a message continues it too, with that message as the answer
			// (the submit path). Esc stops it even with a draft in the box.
			if (
				handoffParkRef.current &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current &&
				// The Esc that leaves vim's INSERT or VISUAL mode is the message box's, not the turn's.
				((key.return && !composerHasDraft) ||
					(key.escape &&
						!vimOwnsEscapeRef.current &&
						!(composerHasDraft && handoffParkRef.current.reopened)))
			) {
				const parked = handoffParkRef.current
				setHandoffPark(null)
				pausedTurnMayBeWaitingRef.current = false
				signInAutoResumesRef.current = 0
				if (parked.spentAllowance) {
					// The reply stopped on a spent allowance: Enter opens the account list
					// and runs the same reply again on the one chosen; Esc leaves it.
					if (key.return) accountActionsRef.current?.open(parked.spentAllowance)
					return
				}
				if (key.return) {
					autoResumeAttemptRef.current = 0
					selfMendingPauseRowRef.current.forget()
					void resumeActiveTurn({ handoffReason: parked.reason, explain: true, park: parked })
				} else if (!parked.reopened)
					void abandonActiveTurn('The operator stopped the turn a tool paused for them.')
				return
			}
			// No park is on screen but the conversation's turn is paused (the park
			// was lost, or the pause came from another window): Enter on an empty
			// composer still continues it, and says so when there is nothing to.
			if (
				key.return &&
				!composerHasDraft &&
				!handoffParkRef.current &&
				phase === 'ready' &&
				state === 'idle' &&
				!abortRef.current &&
				pausedTurnMayBeWaitingRef.current
			) {
				pausedTurnMayBeWaitingRef.current = false
				void resumeActiveTurn({ explain: true })
				return
			}
			// One Esc stops what is running, the reply first and then a `!` command
			// beside it. Stopping the reply puts the messages still waiting back in
			// the box; nothing starts by itself.
			const shellRun = shellRunRef.current
			if (
				key.escape &&
				!vimOwnsEscapeRef.current &&
				(shellRun || abortRef.current || admissionRef.current || pendingModelSwitchRef.current)
			) {
				if (!abortRef.current && !admissionRef.current && !pendingModelSwitchRef.current) {
					// A menu, a search or shell mode in the box takes this Esc first. Otherwise
					// the command stops; its row says so and no turn follows.
					if (!composerTakesEscapeRef.current) shellRun?.abort()
					return
				}
				// Messages are not joined onto a `/` or `!` line being typed: then they
				// stay in the waiting list, held.
				const box = boxContentRef.current.text
				// A reply not begun yet gives its own message back; what waits behind it stays held.
				const recalled =
					!admissionRef.current &&
					!composerShell &&
					!box.startsWith('!') &&
					parseSlash(box) === null &&
					takeAllPendingIntoBox(true)
				interruptWithRow(true, { always: true, recalled })
				return
			}
			// With nothing running, Esc on an empty box takes waiting messages back.
			if (
				key.escape &&
				!vimOwnsEscapeRef.current &&
				!composerHasDraft &&
				!composerSearchingRef.current &&
				takeAllPendingIntoBox()
			)
				return
			// Ctrl+O opens the detailed transcript: every row whole, thinking
			// included. It replaces the composer until a key closes it.
			if (isAction('app:toggleTranscript', input, key)) {
				setTranscriptScreen(true)
				return
			}
			// Ctrl+D on an empty composer arms the same exit Ctrl+C does; with
			// anything typed it stays the composer's delete-forward key.
			if (
				isAction('app:exit', input, key) &&
				phase === 'ready' &&
				!composerHasDraft &&
				permission === null &&
				textPrompt === null &&
				choicePickerRef.current === null &&
				copyPicker === null
			) {
				armExit('Ctrl-D')
				return
			}
			if (isAction('app:interrupt', input, key) && composerSearchingRef.current) return
			if (isAction('app:interrupt', input, key)) {
				// A turn is running → first Ctrl+C interrupts it, not exits.
				// Drops the ref, so a second Ctrl+C arms exit instead of re-aborting
				// (which spammed "Interrupted." lines).
				// Messages still waiting are held, never dropped by this key.
				if (interruptWithRow(true)) return
				// No reply left: Ctrl+C stops a running `!` command, as Esc does.
				if (shellRunRef.current) {
					shellRunRef.current.abort()
					return
				}
				// Something in the box: it is cleared, Up brings it back, and the press
				// does not count towards leaving. Background agents are left alone.
				if (clearComposerRef.current?.()) {
					disarmExit()
					return
				}
				armExit('Ctrl-C')
			}
		},
		// Active on every phase. It was gated off during the picker, which is what
		// left that screen without a usable exit; the picker branch above returns
		// immediately, so the Picker still owns everything except Ctrl+C.
		{ isActive: externalEditorRequest === null && !providerSetup },
	)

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
								: boxOwnsKeys
									? undefined
									: handoffPark && phase === 'ready' && state === 'idle' && !composerHasDraft
										? handoffPark.spentAllowance
											? CONTINUE_WITH_ANOTHER_ACCOUNT
											: handoffPark.autoResume
												? `trying again in ${formatSpan(Math.max(0, handoffPark.autoResume.at - Date.now()))} · enter try now · esc stop`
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
	const footerClicks = {
		mode: () => cyclePermissionMode(),
		effort: () => openFooterChooser('/effort'),
		model: () => openFooterChooser('/model'),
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
						<FullscreenTranscript
							messages={finalized}
							pending={messages.find((m) => m.pending) ?? null}
							pendingAt={pendingAt}
							columns={Math.max(4, terminal.columns - SCREEN_MARGIN)}
							maxRows={Math.max(3, terminal.rows - 1)}
							hidden={lifecycleOwnsViewport && !conversationStaysUnderPane}
							inert={readingScreen}
							yielded={readingScreen}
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
						<TrustPrompt
							cwd={ctx.cwd}
							grants={trustGrants}
							notice={trustListNotice}
							newList={trustListNotice !== undefined}
						/>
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
					) : phase === 'resume' || phase === 'unarchive' ? (
						<ResumePicker
							conversations={resumeList}
							selected={selectedResume}
							mode={phase === 'unarchive' ? 'restore' : 'resume'}
							query={resumeQuery}
							scope={resumeScope}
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
							detected={pickerDetected ?? detected}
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
									waitNotice={providerWaitNotice}
									tokens={turnTokens}
									waitingForYou={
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
									endsTurn={endsTurnOnNo(permission)}
									cwd={ctx.cwd}
									{...(fullscreen?.regions ? { onChoose: clickPermissionAnswer } : {})}
									columns={terminal.columns}
									rows={terminal.rows}
									batchOnly={permission.batchOnly === true}
									mode={permissionMode}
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
							{planPrompt &&
							permission === null &&
							scheduleReviewPrompt === null &&
							!readingScreen ? (
								<PlanApprovalOverlay
									key={planPrompt.token}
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
							{questionDialog &&
							permission === null &&
							scheduleReviewPrompt === null &&
							!readingScreen ? (
								<QuestionDialog
									key={questionDialog.token}
									question={questionDialog.question}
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
										notice={choicePicker.notice}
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
										describeSelected={choicePicker.kind === 'peers-network'}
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
										onRecallQueued={recallQueuedPrompt}
										queuedHintCount={queuedHintCount}
										queuedEdit={{
											available:
												queued.some(isRecallableHumanPrompt) ||
												pendingSteers.some((input) => isRecallableHumanPrompt(input.prompt)),
											onTakeAll: takeAllPending,
										}}
										onSendNow={sendPendingNow}
										onBackgroundCommand={backgroundRunningCommand}
										onStopAllAgents={requestStopAllAgents}
										railFocused={railFocus !== null}
										userCommands={userCommands}
										slashServers={session?.mcpConnected.map(({ name }) => name) ?? []}
										toolServerNames={toolServerNames}
										scheduleJobNames={() => scheduleRef.current?.jobNames() ?? []}
										loadModelArguments={loadModelArguments}
										builtins={listedCommands(hostCommands, slashCtx).map((command) => ({
											...command,
											description: command.unavailable?.(slashCtx) ?? command.description,
										}))}
										mentionCandidates={mentionCandidates}
										onMentionOpen={loadMentionFiles}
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
					statusLineText === undefined ? null : (
						<StatusLineRows text={statusLineText} padding={ctx.statusLine?.padding ?? 0} />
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
							{...(vimIndicator && showComposerSurface && !boxOwnsKeys
								? { vimMode: vimIndicator.mode }
								: {})}
							{...(fullscreen?.regions ? { onClickItem: footerClicks } : {})}
							permissionMode={displayedPermissionMode}
							canCycleMode
							sandboxShell={sandboxShell}
							composerMounted={showComposerSurface}
							restingHint={ctx.statusLine === undefined}
							shellCount={showComposerSurface && !childSurfaceOpen ? runningShellCount : 0}
							monitorCount={showComposerSurface && !childSurfaceOpen ? runningMonitorCount : 0}
							joinRequests={joinRequestCount}
							pr={prStatus}
							hyperlinks={hyperlinks}
							// `←` is offered only where it does something: no workspaces screen to open, and a reply
							// running (its second press moves into the rows). `↓` always does.
							agentCount={leftOffersAgents || leftOpensAgentsScreen ? runningAgentCount : 0}
							workflowCount={leftOffersAgents || leftOpensAgentsScreen ? runningWorkflowCount : 0}
							offerAgentsScreen={leftOpensAgentsScreen}
							canManage={
								footerKeysLive && railFocus === null && (runningShellCount > 0 || railHasRows)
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
							{...(permission === null ? { onActivateRow: activateRailRow } : {})}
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
							messages={finalized}
							pending={messages.find((m) => m.pending) ?? null}
							pendingAt={pendingAt}
							columns={Math.max(4, terminal.columns - SCREEN_MARGIN)}
							maxRows={Math.max(3, terminal.rows - 2)}
							dialogWaiting={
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
							load={diffScreen.load}
							rows={terminal.rows}
							columns={Math.max(10, terminal.columns - SCREEN_MARGIN)}
							dialogWaiting={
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

/**
 * The notice for a project whose settings could not be applied. A config file
 * that is not valid JSON has Namzu's own sentence already (file, line, column,
 * what to do); the parser's wording follows it only under `--debug`.
 */
/**
 * The gutter glyph of the sentence that stops startup: blank, so the sentence
 * starts at the same column as the rest without a dot in front of it. The
 * system dot marks a note between turns, and this is not one.
 */
const STARTUP_STOP_GLYPH = ' '
const ACCOUNT_CHANGED_WHILE_READING =
	'The account changed while the usage limits were being read. Run /usage again.'

const ACCOUNT_REMOVED_NOTICE =
	'The account this conversation used was removed. It continues on your usual sign-in.'

function projectSettingsFailure(err: unknown): string {
	if (err instanceof ConfigLoadError && err.complete) {
		const raw = err.cause instanceof Error ? err.cause.message : undefined
		return raw && debugRequested() ? `${err.message}\n${raw}` : err.message
	}
	return err instanceof Error && err.message && !isMachineError(err)
		? `Could not apply this project’s settings. ${err.message}`
		: explainFailure(err, 'Could not apply this project’s settings.')
}

/** One line for a background job that ended, for the transcript and the next turn. */
function describeJobExit(job: {
	readonly jobId: string
	readonly command: string
	readonly status: 'exited' | 'killed'
	readonly exitCode?: number
	readonly signal?: string
}): string {
	const outcome =
		job.status === 'killed'
			? 'was stopped'
			: `exited ${job.exitCode ?? '?'}${job.signal ? ` (${job.signal})` : ''}`
	return `background job ${job.jobId} (${job.command}) ${outcome}`
}

/** Columns kept empty at the right edge of the screen. Rows start in column 0. */
const SCREEN_MARGIN = 1

function TranscriptFrame({ children }: { readonly children: React.ReactNode }) {
	// Borderless, edge-to-edge — the message glyph gutter provides structure.
	return <Box flexDirection="column">{children}</Box>
}

/**
 * The footer's key hint for the screens that have no box of their own. A
 * picker or prompt prints its hints inside its box instead (see `boxOwnsKeys`).
 */
function hintForPhase(
	phase: LifecyclePhase,
	state: 'idle' | 'thinking' | 'tool' | 'awaiting-permission',
	/** Whether the active-turn composer contains text, a paste, or an attachment. */
	hasDraft = false,
	startStage: StartupStage = 'starting',
	startupWaiting = false,
): string {
	if (phase === 'probing') return startupHint(startStage, startupWaiting)
	if (phase === 'unhealthy') return 'esc or Ctrl+C exit'
	if (state !== 'idle') return hasDraft ? 'enter queue · tab after reply · esc interrupt' : ''
	// The composer already points to /help. Keeping the complete key list in
	// every idle frame made ordinary conversation read like a permanent setup
	// screen; only state-specific actions belong in the footer.
	return ''
}

function goalStatusLabel(goal: SessionGoal | null, armed: boolean): string | null {
	if (!goal) return null
	switch (goal.phase) {
		case 'active':
			return armed ? 'Pursuing goal' : 'Goal paused (/goal resume)'
		case 'paused':
			return 'Goal paused (/goal resume)'
		case 'blocked':
			return 'Goal stalled (/goal resume)'
		case 'complete':
			return 'Goal achieved'
	}
}

/**
 * The child session a tool review came from, when it is not this
 * conversation's own turn: what names the agent asking in the prompt. Read by
 * field, because the review request names its session only when the kernel
 * attributes it.
 */
function reviewSource(
	request: object | null | undefined,
	currentSessionId: string | undefined,
): string | undefined {
	const sessionId = (request as { readonly sessionId?: unknown } | null | undefined)?.sessionId
	return typeof sessionId === 'string' && sessionId !== currentSessionId ? sessionId : undefined
}

/**
 * Whether a plain No to this question ends the turn: the person's own
 * conversation, asked about one call at a time. A whole-batch question (the
 * first look at the screen, a scheduled run's) and any other agent's request
 * are refused for that request alone.
 */
function endsTurnOnNo(pending: PendingPermission): boolean {
	return pending.perCall === true && pending.batchOnly !== true && pending.screenConsent !== true
}

/** A run that is not going and was not saved before resuming was possible can be picked up again. */
function canResumeRun(run: WorkflowRunView): boolean {
	return run.status !== 'running' && run.resumable !== 'legacy'
}

/** `1 running, 2 finished`: the runs of the list, by whether they are still going. */
function workflowRunsSubtitle(runs: readonly Pick<WorkflowRunView, 'status'>[]): string {
	const running = runs.filter((run) => run.status === 'running').length
	return `${running} running, ${runs.length - running} finished`
}

/** The `/workflows` list's own key hints: Enter opens a run, `x` stops one that is going. */
function workflowRunsHints(canStop: boolean, canResume: boolean): { text: string; rank: number }[] {
	return [
		{ text: 'enter to view', rank: 5 },
		...(canStop ? [{ text: 'x to stop', rank: 3 }] : []),
		...(canResume ? [{ text: 'r to resume', rank: 3 }] : []),
		{ text: 'esc to close', rank: 4 },
	]
}

/** One `/workflows` row: the name, then how it stands, how many agents, when it began and how long it took. */
export function workflowRunOption(
	run: WorkflowRunView,
	agents: readonly SubagentActivity[] = [],
): ChoicePickerOption {
	const counts = countAgents(run)
	const tokens = runTokens(run)
	// What the agents wrote is known only for those still in this process; the
	// journal keeps the cumulative figure. Say the written number only when it
	// covers every agent that spent anything, so it is never an undercount.
	const members = agents.filter((agent) => agent.workflowRunId === run.runId)
	const wrote = wroteBy(members)
	const covered =
		wrote !== undefined &&
		run.agents.filter((agent) => agent.tokens > 0).length <=
			members.filter((agent) => wroteOf(agent) !== undefined).length
	// The word a finished run wears in the transcript, and the duration straight
	// after it, so a narrow row drops the tail rather than a number.
	const columns = [
		run.status === 'running' ? 'running' : endWord(run.status),
		formatElapsed((run.endedAt ?? Date.now()) - run.startedAt),
		workflowAgentProgress(counts),
		...(run.pass !== undefined && run.pass > 1
			? [`pass ${run.pass}, ${run.agents.filter((agent) => agent.cached).length} saved`]
			: []),
		// Otherwise the journal's cumulative usage (prompts sent again on every
		// request included) is all there is, and the list says what it is.
		...(covered
			? [wroteLineText(wrote) as string]
			: tokens > 0
				? [`${formatCompactCount(tokens)} tokens in all`]
				: []),
		relativeStart(run.startedAt),
	]
	return { label: scriptText(run.name, { maxCells: 48 }), description: columns.join(' · ') }
}

/** `just now` / `12m ago` / `3h ago` / `2d ago` — the same buckets a conversation's own resume picker shows. */
function relativeStart(startedAt: number): string {
	const minutes = Math.round((Date.now() - startedAt) / 60_000)
	if (minutes < 1) return 'just now'
	if (minutes < 60) return `${minutes}m ago`
	const hours = Math.round(minutes / 60)
	if (hours < 24) return `${hours}h ago`
	return `${Math.round(hours / 24)}d ago`
}

/** The model identity, with the account after it when the conversation has one worth naming. */
function withAccountLabel(
	model: string | null,
	provider: string | null,
	account: string | undefined,
): string | null {
	const base = model ?? provider
	return account === undefined || base === null ? model : `${base} · ${account}`
}

function choicePickerSearchable(picker: ChoicePickerState): boolean {
	return ['command', 'plugin', 'review-branch', 'review-commit', 'account', 'model-live'].includes(
		picker.kind,
	)
}

/** The text `/memory show` prints: curated files, then what the store holds. */
async function memoryReport(
	session: AgentSession | null | undefined,
	cwd: string,
): Promise<{ readonly text: string; readonly failed?: true }> {
	const curated = renderMemoryReport(readMemory(undefined, cwd), { cwd })
	const stored = session?.storedMemoryIndex
	// Claims waiting for a small model are said once, at the end of the report.
	let waiting: string | undefined
	try {
		const held = await session?.memoryWaiting?.()
		if (held) waiting = renderWaitingClaims(held.count, held.reason)
	} catch {
		// A status line is never worth failing the report.
	}
	const withWaiting = (text: string): string => (waiting ? `${text}\n\n${waiting}` : text)
	if (!stored) return { text: withWaiting(curated) }
	try {
		const { directory, index, derived } = await stored()
		const section = renderStoredMemorySection(directory, index, derived)
		if (!section) return { text: withWaiting(curated) }
		return {
			text: withWaiting(
				curated.startsWith('No saved memory.') ? section : `${section}\n\n${curated}`,
			),
		}
	} catch (err) {
		return {
			text: explainFailure(err, `${curated}\n\nStored memories not loaded.`),
			failed: true,
		}
	}
}

function pushMemoryReport(
	report: { readonly text: string; readonly failed?: true },
	push: (role: 'system', text: string) => unknown,
	pushError: (kind: 'error', text: string) => unknown,
): void {
	if (report.failed) pushError('error', report.text)
	else push('system', report.text)
}

function memoryListPicker(owner: AgentSession, items: readonly ManagedMemory[]): ChoicePickerState {
	const { values, options } = memoryListChoices(items)
	return {
		kind: 'memory',
		step: 'list',
		owner,
		items,
		title: 'Memory',
		notice: 'Select one to read or delete it',
		values,
		options,
	}
}

function memoryActionsPicker(
	owner: AgentSession,
	items: readonly ManagedMemory[],
	target: ManagedMemory,
): ChoicePickerState {
	return {
		kind: 'memory',
		step: 'actions',
		owner,
		items,
		target,
		title: memoryLabel(target),
		notice: memoryDescription(target),
		values: target.state ? ['show', 'restore', 'delete'] : ['show', 'delete'],
		options: [
			{ label: 'Show', description: 'Print the whole memory.' },
			...(target.state
				? [
						{
							label: 'Restore',
							description:
								target.state === 'set-aside'
									? 'Let Namzu recall it again.'
									: 'Make it active again so Namzu may recall it.',
						},
					]
				: []),
			{
				label: 'Delete',
				description: 'Remove it so Namzu does not recall it again.',
			},
		],
	}
}

function memoryDeleteConfirm(
	owner: AgentSession,
	items: readonly ManagedMemory[],
	target: ManagedMemory,
): ChoicePickerState {
	return {
		kind: 'memory',
		step: 'confirm',
		owner,
		items,
		target,
		title: `Delete “${memoryLabel(target)}”?`,
		notice: memoryDescription(target),
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave it as it is.' },
			{
				label: 'Delete',
				description: 'Remove it so Namzu does not recall it again.',
			},
		],
	}
}

function memoryAllConfirm(owner: AgentSession, items: readonly ManagedMemory[]): ChoicePickerState {
	const count = items.length
	return {
		kind: 'memory',
		step: 'confirm-all',
		owner,
		items,
		title: count === 1 ? 'Delete the 1 memory?' : `Delete all ${count} memories?`,
		notice: 'Also those you or Namzu saved. MEMORY.md and USER.md stay.',
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave them as they are.' },
			{
				label: `Delete ${count}`,
				description: 'Remove every memory of this project so Namzu does not recall them again.',
			},
		],
	}
}

function memoryRecordedConfirm(
	owner: AgentSession,
	items: readonly ManagedMemory[],
): ChoicePickerState {
	const count = recordedMemories(items).length
	return {
		kind: 'memory',
		step: 'confirm-recorded',
		owner,
		items,
		title:
			count === 1
				? 'Delete the memory recorded by a turn?'
				: `Delete all ${count} memories recorded by turns?`,
		notice: 'Memories you or Namzu saved stay.',
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave them as they are.' },
			{
				label: `Delete ${count}`,
				description: 'Remove every memory a turn recorded on its own.',
			},
		],
	}
}

/** Why bypass cannot be entered, in the words a person can act on. */
const BYPASS_UNAVAILABLE_NOTICE =
	'Bypass mode is not available in this session. Start Namzu with --allow-dangerously-skip-permissions, or set permissions.allowBypassMode to true in your own config file, to use it, unless permissions.disableBypassMode is set.'
const AUTO_UNAVAILABLE_NOTICE = 'Auto mode is not available in this session.'
/** Said when the turn ended because auto mode kept getting no verdict. */
export const AUTO_MODE_STOPPED_NOTICE =
	'Auto mode could not get a safety decision, so nothing was run and Namzu stopped. Send a message to try again, or press Shift+Tab to change the mode.'
/** The same, for a terminal that was in auto only by default: it goes back to asking. */
export const AUTO_MODE_DEFAULT_STOPPED_NOTICE =
	'Auto mode could not get a safety decision, so nothing was run and Namzu stopped. This terminal now asks before changes: send a message to carry on, or use /permissions auto to go back to auto mode.'
/** Said when a later session takes a terminal that is in its default out of auto. */
export const AUTO_MODE_DEFAULT_LEFT_NOTICE =
	'Auto mode cannot check actions with this model, so this terminal now asks before changes.'
/** Said when a later session puts a terminal that is in its default back in auto. */
export const AUTO_MODE_DEFAULT_RESUMED_NOTICE =
	'This model can check actions, so this terminal is in auto mode now.'

export function permissionPicker(
	mode: PermissionMode,
	more = false,
	availability: ModeAvailability = { bypass: true, auto: true },
	sandboxedShell = false,
): Extract<ChoicePickerState, { kind: 'permission-mode' }> {
	const current = mode
	const values = more
		? (['strict', 'rules'] as const)
		: (['prompt', 'accept-edits', 'plan', 'bypass', 'classify', 'more'] as const)
	const unavailable = (value: PermissionMode): string | undefined => {
		if (value === 'bypass' && !availability.bypass) return BYPASS_UNAVAILABLE_NOTICE
		if (value === 'classify' && !availability.auto) return AUTO_UNAVAILABLE_NOTICE
		return undefined
	}
	return {
		kind: 'permission-mode',
		title: more ? 'More permission options' : 'Permissions',
		notice: `Current: ${permissionModeLabel(current)} · this conversation`,
		values,
		options: values.map((value) => {
			if (value === 'more')
				return {
					label: 'More options',
					description: 'Preapproved-only mode and permission rules',
					current: current === 'strict',
				}
			if (value === 'rules')
				return {
					label: 'View rules',
					description: 'Show the permission rules in use',
				}
			const disabledReason = unavailable(value)
			return {
				label: permissionModeLabel(value),
				description: permissionModeDescription(value, { sandboxedShell }),
				current: value === current,
				...(disabledReason ? { disabledReason } : {}),
			}
		}),
	}
}

/** The one-time question before the first switch into bypass. */
function bypassConsentPicker(
	announce: boolean,
): Extract<ChoicePickerState, { kind: 'bypass-consent' }> {
	return {
		kind: 'bypass-consent',
		title: BYPASS_CONSENT_TITLE,
		notice: BYPASS_CONSENT_BODY,
		announce,
		values: ['decline', 'accept'],
		options: [
			{ label: 'No, keep asking', description: 'Stay in the current mode.' },
			{
				label: 'Yes, bypass permissions',
				description: 'Remembered; you will not be asked again.',
			},
		],
	}
}

/**
 * The picker's sentinel for the hypermode row, below the rule.
 *
 * A plain string outside the `ReasoningEffort` union by construction — never
 * added to any model's published menu — so it can share the same picker
 * without ever being mistaken for a level `/effort <token>` could select.
 */
const HYPERMODE_VALUE = 'hypermode' as const

/** ` · save as skill` when queued messages carry composer triggers, so the queue line says so. */
function queuedTriggerLabels(queued: readonly QueuedPrompt[]): string {
	const labels = new Set<string>()
	for (const prompt of queued) {
		if (prompt.kind !== 'human') continue
		for (const id of prompt.triggers ?? []) labels.add(triggerDefinition(id).label)
	}
	return labels.size > 0 ? ` · ${[...labels].join(', ')}` : ''
}

/** Last entry of a low-to-high menu every provider publishes in that order; `undefined` when none is known. */
function highestReasoningEffort(
	levels: readonly ReasoningEffort[] | undefined,
): ReasoningEffort | undefined {
	return levels && levels.length > 0 ? levels[levels.length - 1] : undefined
}

function reasoningEffortPicker(
	session: AgentSession,
	current: ReasoningEffort | undefined,
	afterModelSelection = false,
	hypermodeOn = false,
	workflowsOff = false,
): Extract<ChoicePickerState, { kind: 'reasoning-effort' }> | undefined {
	const levels = session.reasoningEffortLevels
	if (!session.hasProvider || levels === undefined) return undefined
	const effortValues: readonly (ReasoningEffort | undefined)[] = [undefined, ...levels]
	const values: readonly (ReasoningEffort | undefined | typeof HYPERMODE_VALUE)[] = [
		...effortValues,
		HYPERMODE_VALUE,
	]
	return {
		kind: 'reasoning-effort',
		hypermodePending: hypermodeOn,
		workflowsOff,
		title: `Select Reasoning Level for ${session.modelSummary ?? 'current model'}`,
		...(afterModelSelection
			? {
					selectedSession: session,
					notice: 'Model selected. Esc keeps this model at its default effort.',
				}
			: {}),
		values,
		options: [
			...effortValues.map((effort) => ({
				label: effort ?? 'default',
				description: reasoningEffortDescription(effort),
				current: effort === current,
				default: effort === undefined,
			})),
			{
				// Below a rule, visually apart from the levels above: a session
				// setting, not a sixth level the provider published. The label
				// names the level it pins, then the mode.
				label: HYPERMODE_ROW_LABEL,
				description: workflowsOff
					? 'Off in Settings: dynamic workflows are off'
					: `${hypermodeOn ? 'On' : 'Off'} · ${HYPERMODE_SUMMARY}`,
				current: hypermodeOn,
				ruleBefore: true,
			},
		],
	}
}

/** The picker with its hypermode row redrawn for the state Enter would leave it in. */
function withHypermodePending(
	picker: Extract<ChoicePickerState, { kind: 'reasoning-effort' }>,
	pending: boolean,
): Extract<ChoicePickerState, { kind: 'reasoning-effort' }> {
	const last = picker.options.length - 1
	return {
		...picker,
		hypermodePending: pending,
		hypermodeTabbed: true,
		options: picker.options.map((option, index) =>
			index === last
				? {
						...option,
						description: `${pending ? 'On' : 'Off'} · ${HYPERMODE_SUMMARY}`,
						current: pending,
					}
				: option,
		),
	}
}

function reasoningEffortDescription(effort: ReasoningEffort | undefined): string {
	switch (effort) {
		case undefined:
			return 'Use the provider and model default'
		case 'none':
			return 'No deliberate reasoning where the model supports it'
		case 'minimal':
			return 'Fastest responses with minimal reasoning'
		case 'low':
			return 'Fast responses with light reasoning'
		case 'medium':
			return 'Balance speed and reasoning depth'
		case 'high':
			return 'Deeper reasoning for complex problems'
		case 'xhigh':
			return 'Very deep reasoning for hard problems'
		case 'max':
			return 'Maximum reasoning depth offered by this model'
		case 'ultra':
			return 'Highest reasoning setting, when the model supports it'
	}
}

/**
 * The summary text, as collapsible detail under the compaction row.
 *
 * Collapsed rather than printed: a structured summary is long by design, and a
 * transcript that dumps it in full turns "I freed up context" into a wall taller
 * than the thing it replaced. Kept ON the row rather than dropped, because the
 * summary IS what the model will read from here on — an operator who wants to
 * check what survived has to be able to.
 */
function summaryDetail(summary: Message): readonly string[] {
	return compactionSummaryLines(typeof summary.content === 'string' ? summary.content : '')
}
