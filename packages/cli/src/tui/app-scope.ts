/**
 * What App shares with the parts it is made of (the app-*.ts files beside it). App keeps the state and
 * the order of its hooks; a part takes the names it needs as its one argument. A function that ends in
 * `In` is the body of an App callback or effect.
 */

import type {
	Account,
	BackgroundJob,
	CostInfo,
	MemoryType,
	Message,
	MessageAttachment,
	PastedSpan,
	PluginModelSwitchInfo,
	PushNotificationOutcome,
	ReasoningEffort,
	ReviewMode,
	SessionGoal,
	SessionGoalActivation,
	SessionId,
	SessionTimer,
	SessionTokenBudgetSummary,
	ToolDefinition,
	ToolReviewAnswer,
	TurnId,
	WakeBudget,
	createPushNotificationTool,
} from '@namzu/sdk'
import type { DOMElement, Key, WindowSize } from 'ink'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import type { BrowserControl } from '../browser/control.js'
import type { RestoreReport } from '../checkpoints/store.js'
import type { ResolvedComposerTriggers } from '../config/composer-triggers.js'
import type { LoadedConfig } from '../config/load.js'
import type { ComposerTriggerId, DecisionConfig } from '../config/schema.js'
import type { TurnGuards } from '../config/turn-guards.js'
import type { ClipboardCopier } from '../integrations/clipboard/copy.js'
import type { IdleCompactor } from '../integrations/compaction/idle-compaction.js'
import type { OpenRouterDecisionModel } from '../integrations/decision/openrouter.js'
import type { DecisionPoints } from '../integrations/decision/points.js'
import type { SetupDraft } from '../integrations/decision/setup.js'
import type { SubscriptionRouteId as DecisionSubscriptionRoute } from '../integrations/decision/subscription.js'
import type { IndicatorView } from '../integrations/extensions/indicator.js'
import type { PullRequestFilter, PullRequestLink } from '../integrations/github/pull-request.js'
import type { QuestionGate } from '../integrations/learning/generator-trigger.js'
import type { ConnectedMcpServer, FailedMcpServer } from '../integrations/mcp/servers.js'
import type { NetworkRuntime } from '../integrations/network/runtime.js'
import type { IdleNotifier } from '../integrations/notifications/idle.js'
import type { TerminalNotification } from '../integrations/notifications/terminal.js'
import type { LivePeers } from '../integrations/peers/runtime.js'
import type {
	ApiKeyLogoutTarget,
	CodexBrowserLogin,
	CodexDeviceLogin,
	DetectedProvider,
	Preferences,
	ProviderChoice,
	ProviderId,
	SubscriptionLogin,
	SubscriptionProviderId,
} from '../integrations/providers/index.js'
import type { TitleAttempts } from '../integrations/sessions/ai-title.js'
import type { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import type { ConversationMatch } from '../integrations/sessions/search.js'
import type { SideChat, SideChatState } from '../integrations/sessions/side-question.js'
import type {
	CliSessions,
	ConversationOrder,
	RecentConversation,
} from '../integrations/sessions/store.js'
import type { SideModel } from '../integrations/small-model/side-model.js'
import type { SubagentActivity, SubagentNarrationLine } from '../integrations/subagents/activity.js'
import type { SubagentMessageReceipt } from '../integrations/subagents/runtime.js'
import type { FolderGrants } from '../integrations/trust/folder-grants.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import type { WorkflowRunView } from '../integrations/workflows/view.js'
import type { ManagedMemory } from '../memory/manage.js'
import type { Pal } from '../pals/store.js'
import type { ImageReadPolicy } from '../permissions/image-read.js'
import type { ModeAvailability, PermissionMode } from '../permissions/mode.js'
import type { SessionAllow } from '../permissions/session-allow.js'
import type { PlanApprovalAnswer, PlanApprovalRequest } from '../plan/approval.js'
import type { RoundQueue } from '../rounds/queue.js'
import type { RunningWorkHold } from '../rounds/running-work-hold.js'
import type { QueuePause, QueuedPrompt as RoundQueuedPrompt } from '../rounds/types.js'
import type { WakeLedger } from '../rounds/wake-ledger.js'
import type { SaveSkillAnswer, SaveSkillRequest, buildSaveSkillTool } from '../skills/save.js'
import type { UserCommand } from '../user-commands/store.js'
import type { AgentsFocus } from '../workspaces/signal.js'
import type { RailWorkflow, TeamRail } from './AgentExplorer.js'
import type { ChecklistItem } from './Checklist.js'
import type { ComposerDraft, ComposerSubmitMode, SubmitMeta, VimIndicator } from './Composer.js'
import type { DiffScreen } from './DiffScreen.js'
import type { PermissionAnswer, PermissionChoice } from './PermissionOverlay.js'
import type { ScheduleReviewAnswer, ScheduleReviewRequest } from './ScheduleReviewOverlay.js'
import type { ShellRunningView } from './ShellRunning.js'
import type { TaskListItem } from './TaskList.js'
import type { AccountWizard } from './account-flow.js'
import type { AccountModelLists } from './account-model-lists.js'
import type { WorkStoppedByExit } from './agent-stop-all.js'
import type { BackgroundRunningCounts } from './agent-transcript-rows.js'
import type {
	AgentEvent,
	AgentSession,
	PermissionDecision,
	PermissionRequest,
	QuestionAnswer,
	QuestionFn,
	ScreenPermissionFn,
	ScreenPermissionRequest,
	SessionScope,
	UserQuestion,
	probeAgentSession,
} from './agent.js'
import type {
	AccountActions,
	ActiveTurnInbox,
	AgentSurface,
	ChoicePickerState,
	ConversationExportDestination,
	ConversationMutation,
	CopyPickerState,
	DecisionSetupHost,
	HandoffPark,
	HumanQueuedPrompt,
	JobSurface,
	LifecyclePhase,
	LiveInput,
	PendingExternalEditor,
	PendingModelSwitch,
	PendingPermission,
	PermissionModeSource,
	QueuedPrompt,
	ResumePrompt,
	RunningTool,
	ScheduleValue,
	ShellRecord,
	StartupSubmit,
	StreamState,
	TextPromptState,
} from './app-state.js'
import type { AsideQuestions } from './aside-questions.js'
import type { AttachmentRow } from './attachment-rows.js'
import type { AwayRecap } from './away-recap.js'
import type { RunningGroup } from './background-agents.js'
import type { CardGate } from './card-gate.js'
import type { CommandToolHost } from './command-tool.js'
import type { QueuedHintCount } from './composer-hints.js'
import type { ComputerRunState } from './computer-run-row.js'
import type { createComputerRunSignal } from './computer-run-signal.js'
import type { ConfigHost, ConfigRow, ConfigScreenState } from './config-flow.js'
import type { ReportedContext } from './context-usage.js'
import type { FolderQuestion } from './conversation-moves.js'
import type { CopyResponseTarget } from './copy-targets.js'
import type { LocalCandidate, LocalChoices } from './decision-local-flow.js'
import type { DecisionStep } from './decision-setup-flow.js'
import type { DiffSource } from './diff-body.js'
import type { EditablePrompt } from './edit-prompts.js'
import type { EditorMode } from './editor-mode.js'
import type { TuiExitSummary } from './exit-summary.js'
import type { FastTier } from './fast-mode.js'
import type { FolderTrust } from './folder-switch.js'
import type { FooterFacts, FooterSetupState } from './footer-items.js'
import type { FullscreenControl } from './fullscreen/FullscreenTranscript.js'
import type { PointerReport, WheelAt, WheelDirection } from './fullscreen/mouse-wheel.js'
import type { HooksHost } from './hooks-flow.js'
import type { KeymapHost } from './keymap-flow.js'
import type { KeyEvent } from './keymap.js'
import type { launchMessageOf } from './launch-settings.js'
import type { LinkReport, LinkSpan, activateLink } from './links.js'
import type { SignInView } from './login-prompt.js'
import type { MentionAccess, MentionSources } from './mentions.js'
import type { MonitorEventTracker } from './monitor-event-rows.js'
import type { useNotificationTest } from './notification-test.js'
import type { Notice } from './notifications.js'
import type { PanelHost } from './panel.js'
import type { PauseClock } from './pause-clock.js'
import type { HeldInput, PendingInputStore } from './pending-input.js'
import type { TerminalPerCallReview } from './per-call-review.js'
import type { AskCount, AskQueue } from './permission-asks.js'
import type { ProviderWaitNotice } from './plain-interruption.js'
import type { PluginScreenState, ScreenEffect, ScreenInputs } from './plugin-screen.js'
import type { PointerRegions } from './pointer/regions.js'
import type { PrFooterState } from './pr-status.js'
import type { PresetHost } from './preset-flow.js'
import type { ResumeScope } from './resume-picker-state.js'
import type { ReviewLevel, ReviewOptions } from './review-args.js'
import type { RewindOption, RewindRow, RewindState } from './rewind.js'
import type { PendingPaste } from './right-click-paste.js'
import type { RuleDraft } from './rule-field.js'
import type { ScheduleIntegration } from './schedule/integration.js'
import type {
	ScreenEffect as ScheduleScreenEffect,
	ScheduleScreenState,
} from './schedule/screen.js'
import type { SourceDeliveryView } from './schedule/source-deliveries.js'
import type { SecretPromptState } from './secret-prompt.js'
import type { SelfMendingPauseRow } from './self-mending-pause-row.js'
import type { ShellOutput } from './shell-cell.js'
import type { ShellExpansionSlot } from './shell-expansion-slot.js'
import type { PersonShell } from './shell-snapshot.js'
import type { SidePane } from './side-pane/side-pane.js'
import type { ManagerState } from './skills-manager.js'
import type { SessionSpend, SlashCommand, SlashContext } from './slashCommands.js'
import type { StartupInput, StartupStage } from './startup-input.js'
import type { FlowContext } from './stream-flow.js'
import type { SystemLevel } from './system-rows.js'
import type { TaskOperation } from './task-activity.js'
import type { TeamSnapshot } from './team-view.js'
import type { ThemeSetting } from './theme-palettes.js'
import type { TipHistoryStore } from './tip-history.js'
import type { ToolRow } from './tool-end-rows.js'
import type { McpControlVerb } from './tool-server-rows.js'
import type { TriggerContext } from './triggers/detect.js'
import type { TriggerId, TriggerRegistry } from './triggers/registry.js'
import type { TranscriptMessage, TuiContext } from './types.js'
import type { updaterEventAmbient } from './update-notice.js'
import type { TerminalLimits } from './usage-limits.js'
import type { SelectionIndexUpdate } from './use-selection-index.js'
import type { NamedSkill } from './use-skill-connectors.js'
import type { NoticeSlot } from './useNotifications.js'
import type { ReadSearchGroupControls } from './useReadSearchGroup.js'
import type { SessionWarning } from './warnings.js'
import type { ChangeSet } from './workspace-diff.js'

/** What the parts of the terminal share: App's values, refs and setters of one render, under their names there. */
export interface AppScope {
	readonly initialCtx: TuiContext
	readonly onExitSummary: ((summary: TuiExitSummary) => void) | undefined
	readonly goalHold:
		| { readonly now: () => number; readonly every: (look: () => void, ms: number) => () => void }
		| undefined
	readonly personShell: PersonShell | undefined
	readonly fullscreen:
		| {
				readonly subscribeWheel: (
					listener: (direction: WheelDirection, at?: WheelAt) => void,
				) => () => void
				readonly subscribePointer?: (listener: (report: PointerReport) => void) => () => void
				readonly subscribeSecondary?: (listener: () => void) => () => void
				readonly regions?: PointerRegions
				readonly copyOnSelect?: boolean
				readonly wheelRows?: number
				readonly wheelAccel?: boolean
		  }
		| undefined
	readonly onOpenWorkspaces: ((focus?: AgentsFocus) => Promise<boolean>) | undefined
	readonly examplePrompts: boolean
	readonly pictures: boolean
	readonly queuedHintCount: QueuedHintCount | undefined
	readonly tipHistory: TipHistoryStore | undefined
	readonly decisionSetup: DecisionSetupHost | undefined
	readonly trustedCwdRef: RefObject<string>
	readonly ctx: TuiContext
	readonly setCtx: Dispatch<SetStateAction<TuiContext>>
	readonly ctxRef: RefObject<TuiContext>
	readonly overviewRef: RefObject<boolean>
	readonly imageReadPolicy: ImageReadPolicy
	readonly mentionAccess: (prompt: HumanQueuedPrompt) => MentionAccess
	readonly activateTrustedProject: () => TuiContext
	readonly stdout: NodeJS.WriteStream
	readonly writeStdout: (data: string) => void
	readonly clipboard: ClipboardCopier
	readonly terminal: WindowSize
	readonly fullscreenOn: boolean
	readonly fullscreenControl: RefObject<FullscreenControl | null>
	readonly fullscreenSearching: boolean
	readonly setFullscreenSearching: Dispatch<SetStateAction<boolean>>
	readonly clipboardPasteRef: RefObject<(() => void) | null>
	readonly rightPaste: PendingPaste
	readonly copyFullscreenSelection: (
		text: string,
		markdown?: string,
	) => Promise<{ text: string; ok: boolean } | null>
	readonly fullscreenBlank: boolean
	readonly hyperlinks: boolean
	readonly lastAssistantMessage: RefObject<{
		messageId: string
		sessionId: SessionId
	} | null>
	readonly lastCompletedOutputRef: RefObject<{
		readonly text: string
		readonly provenance: 'normal-completion' | 'persisted'
	} | null>
	readonly messages: readonly TranscriptMessage[]
	readonly setMessages: Dispatch<SetStateAction<readonly TranscriptMessage[]>>
	readonly rawOutput: boolean
	readonly setRawOutput: Dispatch<SetStateAction<boolean>>
	readonly transcriptScreen: boolean
	readonly setTranscriptScreen: Dispatch<SetStateAction<boolean>>
	readonly resumePreview: readonly TranscriptMessage[] | null
	readonly setResumePreview: Dispatch<SetStateAction<readonly TranscriptMessage[] | null>>
	readonly diffScreen: {
		readonly source: DiffSource
		readonly set: ChangeSet
		readonly load: (source: DiffSource, signal?: AbortSignal) => Promise<ChangeSet>
		readonly Screen: typeof DiffScreen
		readonly repositories?: readonly { readonly name: string }[]
	} | null
	readonly setDiffScreen: Dispatch<
		SetStateAction<{
			readonly source: DiffSource
			readonly set: ChangeSet
			readonly load: (source: DiffSource, signal?: AbortSignal) => Promise<ChangeSet>
			readonly Screen: typeof DiffScreen
			readonly repositories?: readonly { readonly name: string }[]
		} | null>
	>
	readonly readingScreen: boolean
	readonly scrollOpen: boolean
	readonly setScrollOpen: Dispatch<SetStateAction<boolean>>
	readonly modelHistoryRef: RefObject<readonly Message[]>
	readonly initialConversationIdRef: RefObject<string | undefined>
	readonly folderNoticeRef: RefObject<string | undefined>
	readonly palDefinitionRef: RefObject<Pal | null>
	readonly palRouteSessionRef: RefObject<string | null>
	readonly palDefaultPreferencesRef: RefObject<Preferences | null>
	readonly history: readonly string[]
	readonly setHistory: Dispatch<SetStateAction<readonly string[]>>
	readonly setEarlierPrompts: Dispatch<SetStateAction<readonly string[]>>
	readonly composerHistory: readonly string[]
	readonly appStartedAtRef: RefObject<number>
	readonly crossSessionStartedRef: RefObject<boolean>
	readonly state: 'idle' | 'thinking' | 'tool' | 'awaiting-permission'
	readonly setState: Dispatch<SetStateAction<'idle' | 'thinking' | 'tool' | 'awaiting-permission'>>
	readonly stateRef: RefObject<'idle' | 'thinking' | 'tool' | 'awaiting-permission'>
	readonly learnedQueueRef: RefObject<string[]>
	readonly flushLearnedRef: RefObject<() => void>
	readonly phase: LifecyclePhase
	readonly setPhase: Dispatch<SetStateAction<LifecyclePhase>>
	readonly startupExplained: boolean
	readonly setStartupExplained: Dispatch<SetStateAction<boolean>>
	readonly phaseRef: RefObject<LifecyclePhase>
	readonly startStage: StartupStage
	readonly setStartStage: Dispatch<SetStateAction<StartupStage>>
	readonly startupOpenRef: RefObject<boolean>
	readonly startupInputRef: RefObject<StartupInput<StartupSubmit>>
	readonly startupWaiting: boolean
	readonly setStartupWaiting: Dispatch<SetStateAction<boolean>>
	readonly startingUp: boolean
	readonly session: AgentSession | null
	readonly setSession: Dispatch<SetStateAction<AgentSession | null>>
	readonly transcriptOwned: boolean
	readonly setTranscriptOwned: Dispatch<SetStateAction<boolean>>
	readonly historyHeld: boolean
	readonly setHistoryHeld: Dispatch<SetStateAction<boolean>>
	readonly detected: readonly DetectedProvider[]
	readonly setDetected: Dispatch<SetStateAction<readonly DetectedProvider[]>>
	readonly detectedRef: RefObject<readonly DetectedProvider[]>
	readonly currentProvider: ProviderId | null
	readonly setCurrentProvider: Dispatch<SetStateAction<ProviderId | null>>
	readonly keyEntryFor: ProviderId | null
	readonly setKeyEntryFor: Dispatch<SetStateAction<ProviderId | null>>
	readonly pickerInitialView: 'providers' | 'subscriptions' | 'models'
	readonly setPickerInitialView: Dispatch<SetStateAction<'providers' | 'subscriptions' | 'models'>>
	readonly pickerDetected: readonly DetectedProvider[] | null
	readonly setPickerDetected: Dispatch<SetStateAction<readonly DetectedProvider[] | null>>
	readonly pickerSelectionKind: 'provider-and-model' | 'signed-in-subscription'
	readonly setPickerSelectionKind: Dispatch<
		SetStateAction<'provider-and-model' | 'signed-in-subscription'>
	>
	readonly savedPrefsRef: RefObject<Preferences | null>
	readonly unsavedProviders: ReadonlySet<string>
	readonly menuDetected: DetectedProvider[]
	readonly onItsAccount: <T extends ProviderChoice>(choice: T) => T
	readonly launchModelPendingRef: RefObject<boolean>
	readonly autoActiveRef: RefObject<boolean>
	readonly autoActive: boolean
	readonly setAutoActive: Dispatch<SetStateAction<boolean>>
	readonly launchEffortPendingRef: RefObject<ReasoningEffort | undefined>
	readonly savedEffortPendingRef: RefObject<ReasoningEffort | undefined>
	readonly pickerNotice: string | null
	readonly setPickerNotice: Dispatch<SetStateAction<string | null>>
	readonly credentialGapRowRef: RefObject<string | null>
	readonly pickerSignIn: SubscriptionProviderId | null
	readonly setPickerSignIn: Dispatch<SetStateAction<SubscriptionProviderId | null>>
	readonly permission: PendingPermission | null
	readonly questionRef: RefObject<{
		readonly question: UserQuestion
		resolve: ((answer: QuestionAnswer) => void) | null
	} | null>
	readonly resolveQuestion: (answer: QuestionAnswer) => void
	readonly permissionReviewOffset: number
	readonly permissionReviewOffsetRef: RefObject<number>
	readonly permissionDetailsOpen: boolean
	readonly permissionDetailsOpenRef: RefObject<boolean>
	readonly setPermissionDetailsOpen: (next: boolean) => void
	readonly setPermissionReviewOffset: (next: number) => void
	readonly permissionChoice: PermissionChoice
	readonly permissionChoiceRef: RefObject<PermissionChoice>
	readonly setPermissionChoice: (next: PermissionChoice) => void
	readonly permissionMode: PermissionMode
	readonly setPermissionModeState: Dispatch<SetStateAction<PermissionMode>>
	readonly permissionModeRef: RefObject<PermissionMode>
	readonly autoModeNoticeShownRef: RefObject<boolean>
	readonly showAutoDefaultNoticeRef: RefObject<() => boolean>
	readonly bypassAvailableRef: RefObject<boolean>
	readonly permissionModeSourceRef: RefObject<PermissionModeSource>
	readonly launchNamedMode: boolean
	readonly reasoningEffort: ReasoningEffort | undefined
	readonly reasoningEffortRef: RefObject<ReasoningEffort | undefined>
	readonly turnLimitsOverrideRef: RefObject<Partial<TurnGuards>>
	readonly thinkingOffFromRef: RefObject<ReasoningEffort | undefined>
	readonly keybindingDraftRef: RefObject<Omit<ComposerDraft, 'token'> | null>
	readonly chooserDraftRef: RefObject<Omit<ComposerDraft, 'token'> | null>
	readonly effortScopeRef: RefObject<'default' | 'conversation'>
	readonly reasoningEffortChangesRef: RefObject<number>
	readonly setReasoningEffort: (next: ReasoningEffort | undefined) => void
	readonly heldEffortRef: RefObject<{
		readonly session: AgentSession
		readonly launch?: ReasoningEffort
		readonly saved?: ReasoningEffort
	} | null>
	readonly hypermode: boolean
	readonly hypermodeRef: RefObject<boolean>
	readonly hypermodeActivation: number
	readonly setHypermodeActivation: Dispatch<SetStateAction<number>>
	readonly setHypermode: (next: boolean) => void
	readonly fastMode: FastTier | undefined
	readonly fastModeRef: RefObject<FastTier | undefined>
	readonly launchFastPendingRef: RefObject<'flag' | 'saved' | undefined>
	readonly speedView: {
		readonly tiers: readonly FastTier[]
		readonly reasons: Partial<Record<FastTier, string>>
	}
	readonly setSpeedView: Dispatch<
		SetStateAction<{
			readonly tiers: readonly FastTier[]
			readonly reasons: Partial<Record<FastTier, string>>
		}>
	>
	readonly setFastMode: (next: FastTier | undefined) => void
	readonly activeSkills: ReadonlyArray<{ name: string; body: string }>
	readonly userCommands: readonly UserCommand[]
	readonly setUserCommands: Dispatch<SetStateAction<readonly UserCommand[]>>
	readonly commandUses: ReadonlyMap<string, number>
	readonly mentionCandidates: readonly string[]
	readonly setMentionCandidates: Dispatch<SetStateAction<readonly string[]>>
	readonly mentionSources: MentionSources
	readonly mentionSourcesRef: RefObject<MentionSources>
	readonly exampleFile: string | undefined
	readonly setExampleFile: Dispatch<SetStateAction<string | undefined>>
	readonly exampleSeedRef: RefObject<number>
	readonly compactionTally: {
		passes: number
		clearedResults: number
		stubbedNarrations: number
		summaries: number
		reclaimedTokens: number
	}
	readonly setCompactionTally: Dispatch<
		SetStateAction<{
			passes: number
			clearedResults: number
			stubbedNarrations: number
			summaries: number
			reclaimedTokens: number
		}>
	>
	readonly wakeLedgerRef: RefObject<WakeLedger<AgentSession>>
	readonly monitorEventRowsRef: RefObject<MonitorEventTracker | undefined>
	readonly setJobSnapshot: Dispatch<
		SetStateAction<{
			readonly ownerSession: AgentSession | null
			readonly jobs: readonly BackgroundJob[]
		}>
	>
	readonly backgroundJobs: readonly BackgroundJob[]
	readonly timerSnapshot: readonly SessionTimer[]
	readonly setTimerSnapshot: Dispatch<SetStateAction<readonly SessionTimer[]>>
	readonly sandboxShell: boolean
	readonly sandboxShellRef: RefObject<boolean>
	readonly offeredCommands: ReadonlySet<string>
	readonly snapshotMonitorNotices: () => { readonly ids: readonly string[]; readonly text?: string }
	readonly operatorShellRef: RefObject<string[]>
	readonly shellRecordsRef: RefObject<ShellRecord[]>
	readonly shellRecordDir: (owner: SessionId | undefined, from?: CliSessions) => string | undefined
	readonly leavingConversationRef: RefObject<SessionId | undefined>
	readonly isThisConversation: (from: {
		readonly owner: SessionId | undefined
		readonly generation: number
	}) => boolean
	readonly keepShellRecords: (
		records: readonly ShellRecord[],
		first?: boolean,
	) => readonly ShellRecord[]
	readonly takeShellRecords: (before?: string) => readonly ShellRecord[]
	readonly leaveShellRecordsWaiting: () => void
	readonly setAsideShellRecordsGoneOn: (
		owner: SessionId,
		history: readonly Message[],
		from?: CliSessions,
	) => string | undefined
	readonly restoreShellRecords: (
		owner: SessionId,
		history: readonly Message[],
		from?: CliSessions,
	) => { readonly messages: Message[]; readonly note?: string }
	readonly shellRunRef: RefObject<AbortController | null>
	readonly shellCommandRef: RefObject<string>
	readonly shellFromRef: RefObject<{
		owner: SessionId | undefined
		generation: number
		queued: boolean
	} | null>
	readonly habitsSaidRef: RefObject<Set<string>>
	readonly composerTakesEscapeRef: RefObject<boolean>
	readonly composerShortcutsOpenRef: RefObject<boolean>
	readonly composerQuestionMarkRef: RefObject<() => boolean>
	readonly shellRunning: boolean
	readonly setShellRunning: Dispatch<SetStateAction<boolean>>
	readonly shellLive: ShellRunningView | null
	readonly setShellLive: Dispatch<SetStateAction<ShellRunningView | null>>
	readonly drainOperatorShell: () => string | undefined
	readonly markOrphanNoticesDelivered: (ids: readonly string[]) => void
	readonly setNoticeVersion: Dispatch<SetStateAction<number>>
	readonly wakeBudgetRef: RefObject<WakeBudget>
	readonly recoveringRef: RefObject<Promise<void>>
	readonly announceUnfinishedRuns: () => void
	readonly reportedUsage: {
		budget?: Extract<AgentEvent, { kind: 'usage' }>['budget']
		totalTokens: number
		cost: CostInfo
		context?: ReportedContext
	} | null
	readonly setUsage: Dispatch<
		SetStateAction<{
			budget?: Extract<AgentEvent, { kind: 'usage' }>['budget']
			totalTokens: number
			cost: CostInfo
			context?: ReportedContext
		} | null>
	>
	readonly setSizeChanges: Dispatch<SetStateAction<number>>
	readonly usage: {
		readonly budget?: SessionTokenBudgetSummary
		readonly totalTokens: number
		readonly cost: CostInfo
		readonly context?: {
			readonly tokens: number
			readonly windowTokens: number
			readonly measured: boolean
			readonly windowAssumed: boolean
			readonly windowSource?: 'config' | 'provider' | 'model-table' | 'default'
			readonly windowRequested?: number
			readonly autoCompact?: boolean
			readonly thresholdTokens?: number
		}
	} | null
	readonly thinking: string | null
	readonly setThinking: Dispatch<SetStateAction<string | null>>
	readonly thinkingEpoch: number
	readonly providerWaitNotice: ProviderWaitNotice | null
	readonly setProviderWaitNotice: Dispatch<SetStateAction<ProviderWaitNotice | null>>
	readonly providerWaitNoticeRef: RefObject<ProviderWaitNotice | null>
	readonly reviewing: ReadonlyMap<string, string | undefined>
	readonly setReviewing: Dispatch<SetStateAction<ReadonlyMap<string, string | undefined>>>
	readonly turnTokens: number
	readonly setTurnTokens: Dispatch<SetStateAction<number>>
	readonly turnTokensShownAt: RefObject<number>
	readonly turnTokensTimer: RefObject<ReturnType<typeof setTimeout> | undefined>
	readonly activeTools: readonly RunningTool[]
	readonly setActiveTools: Dispatch<SetStateAction<readonly RunningTool[]>>
	readonly tasks: readonly TaskListItem[]
	readonly setTasks: Dispatch<SetStateAction<readonly TaskListItem[]>>
	readonly tasksRef: RefObject<readonly TaskListItem[]>
	readonly agentCallsOn: boolean
	readonly checklistExpanded: boolean
	readonly setChecklistExpanded: Dispatch<SetStateAction<boolean>>
	readonly checklistPinned: boolean
	readonly setChecklistPinned: Dispatch<SetStateAction<boolean>>
	readonly checklistOpenRef: RefObject<boolean>
	readonly resetKey: number
	readonly settledRef: RefObject<number>
	readonly settleAllRef: RefObject<boolean>
	readonly roundQueueRef: RefObject<RoundQueue<ComposerTriggerId>>
	readonly queued: readonly QueuedPrompt[]
	readonly queuePause: QueuePause | null
	readonly queueSettleVersion: number
	readonly setQueueSettleVersion: Dispatch<SetStateAction<number>>
	readonly pendingSteers: readonly LiveInput[]
	readonly setPendingSteers: Dispatch<SetStateAction<readonly LiveInput[]>>
	readonly setQueuePause: (next: QueuePause | null) => void
	readonly advanceQueueContinuation: () => void
	readonly replaceQueued: (next: readonly RoundQueuedPrompt<ComposerTriggerId>[]) => void
	readonly discardQueued: () => void
	readonly enqueueQueued: (prompt: RoundQueuedPrompt<ComposerTriggerId>) => void
	readonly dequeueQueued: () => RoundQueuedPrompt<ComposerTriggerId> | undefined
	readonly compactingRef: RefObject<boolean>
	readonly compacting: boolean
	readonly setCompacting: Dispatch<SetStateAction<boolean>>
	readonly computerRun: ComputerRunState
	readonly setComputerRun: Dispatch<SetStateAction<ComputerRunState>>
	readonly computerPause: string | undefined
	readonly setComputerPause: Dispatch<SetStateAction<string | undefined>>
	readonly computerSignalRef: RefObject<ReturnType<typeof createComputerRunSignal> | undefined>
	readonly summarising: boolean
	readonly setSummarising: Dispatch<SetStateAction<boolean>>
	readonly setResumeList: Dispatch<SetStateAction<readonly RecentConversation[]>>
	readonly setResumeOthers: Dispatch<SetStateAction<readonly RecentConversation[] | null>>
	readonly resumeQuery: string
	readonly setResumeQuery: Dispatch<SetStateAction<string>>
	readonly setResumePr: Dispatch<SetStateAction<PullRequestFilter | null>>
	readonly resumeScope: ResumeScope
	readonly setResumeScope: Dispatch<SetStateAction<ResumeScope>>
	readonly resumeOrder: ConversationOrder
	readonly resumeRenaming: string | null
	readonly setResumeRenaming: Dispatch<SetStateAction<string | null>>
	readonly renamingRowRef: RefObject<RecentConversation | null>
	readonly resumeNotice: string | undefined
	readonly setResumeNotice: Dispatch<SetStateAction<string | undefined>>
	readonly resumeSearch: {
		readonly matches: readonly ConversationMatch[]
		readonly status: string | undefined
		readonly pending: boolean
		readonly changed: (id: ConversationMatch['row']['id']) => void
	}
	readonly resumeList: RecentConversation[]
	readonly resumeMatchLines: Map<string, string>
	readonly resumeDeleting: SessionId | null
	readonly resumeDeletingRef: RefObject<SessionId | null>
	readonly setResumeDeleting: (id: SessionId | null) => void
	readonly selectedResume: number
	readonly selectedResumeRef: RefObject<number>
	readonly setSelectedResume: (next: SelectionIndexUpdate) => void
	readonly editList: readonly EditablePrompt[]
	readonly setEditList: Dispatch<SetStateAction<readonly EditablePrompt[]>>
	readonly rewind: {
		readonly rows: readonly RewindRow[]
		readonly state: RewindState
		readonly openedAt: number
	} | null
	readonly rewindRef: RefObject<AppScope['rewind']>
	readonly rewindGenRef: RefObject<number>
	readonly setRewindView: (
		next: {
			readonly rows: readonly RewindRow[]
			readonly state: RewindState
			readonly openedAt: number
		} | null,
	) => void
	readonly editCommittedRef: RefObject<boolean>
	readonly copyPicker: CopyPickerState | null
	readonly copyPickerRef: RefObject<CopyPickerState | null>
	readonly copyPickerCommittedRef: RefObject<CopyPickerState | null>
	readonly selectedCopy: number
	readonly selectedCopyRef: RefObject<number>
	readonly setSelectedCopy: (next: SelectionIndexUpdate) => void
	readonly setCopyPicker: (next: CopyPickerState | null) => void
	readonly skillsManager: ManagerState | null
	readonly skillsManagerRef: RefObject<ManagerState | null>
	readonly setSkillsManager: (next: ManagerState | null) => void
	readonly pluginScreen: PluginScreenState | null
	readonly pluginScreenRef: RefObject<PluginScreenState | null>
	readonly setPluginScreen: (next: PluginScreenState | null) => void
	readonly scheduleScreen: ScheduleScreenState | null
	readonly scheduleScreenRef: RefObject<ScheduleScreenState | null>
	readonly setScheduleScreen: (next: ScheduleScreenState | null) => void
	readonly scheduleValueRef: RefObject<(at: ScheduleValue, value: string) => void>
	readonly providerSetup: boolean
	readonly setProviderSetup: Dispatch<SetStateAction<boolean>>
	readonly choicePicker: ChoicePickerState | null
	readonly choicePickerRef: RefObject<ChoicePickerState | null>
	readonly choiceQuery: string
	readonly setChoiceQuery: Dispatch<SetStateAction<string>>
	readonly choiceQueryRef: RefObject<string>
	readonly choicePickerCommittedRef: RefObject<ChoicePickerState | null>
	readonly commandPickerSubmitRef: RefObject<(command: string) => void>
	readonly mainCommandConfirmedRef: RefObject<string | null>
	readonly selectedChoice: number
	readonly selectedChoiceRef: RefObject<number>
	readonly setSelectedChoice: (next: SelectionIndexUpdate) => void
	readonly chooseModelRef: RefObject<(query: string, keep?: 'default' | 'conversation') => void>
	readonly resumeOpeningRef: RefObject<boolean>
	readonly resumeSwitchingRef: RefObject<boolean>
	readonly launchAwaitsChoiceRef: RefObject<boolean>
	readonly queuedBehindCommandRef: RefObject<ReturnType<RoundQueue<TriggerId>['items']> | null>
	readonly setChoicePicker: (next: ChoicePickerState | null) => void
	readonly textPrompt: TextPromptState | null
	readonly textPromptRef: RefObject<TextPromptState | null>
	readonly textPromptTokenRef: RefObject<number>
	readonly sessionWarnings: readonly SessionWarning[]
	readonly setSessionWarnings: Dispatch<SetStateAction<readonly SessionWarning[]>>
	readonly sessionWarningsRef: RefObject<readonly SessionWarning[]>
	readonly raiseWarning: (source: string, text: string) => void
	readonly presetHostRef: RefObject<PresetHost | null>
	readonly panelHostRef: RefObject<PanelHost | null>
	readonly configHostRef: RefObject<ConfigHost | null>
	readonly configRowsRef: RefObject<readonly ConfigRow[]>
	readonly configParentRef: RefObject<ChoicePickerState | undefined>
	readonly conversationPickRef: RefObject<{
		model?: { readonly prefs: Preferences; readonly auto: boolean }
		effort?: { readonly was: ReasoningEffort | undefined }
	}>
	readonly effortDefaultHeldRef: RefObject<boolean>
	readonly memorySwitchesRef: RefObject<Map<string, { recall: boolean; generate: boolean }>>
	readonly configReturnRef: RefObject<{ readonly screen: ConfigScreenState; seen: boolean } | null>
	readonly memoryHostRef: RefObject<{
		readonly toggle: (
			key: string,
			owner: AgentSession,
			items: readonly ManagedMemory[],
			row: number,
		) => void
		readonly edit: (path: string) => void
	} | null>
	readonly panelQuestionRef: RefObject<Parameters<PanelHost['ask']>[0] | null>
	readonly keymapHostRef: RefObject<KeymapHost | null>
	readonly hooksHostRef: RefObject<HooksHost | null>
	readonly statusLineSetupRef: RefObject<boolean>
	readonly decisionDraftRef: RefObject<SetupDraft | null>
	readonly decisionOfferPendingRef: RefObject<boolean>
	readonly cuOfferPendingRef: RefObject<boolean>
	readonly cuOfferMadeRef: RefObject<boolean>
	readonly decisionRecordRef: RefObject<'pick' | 'computer-use'>
	readonly decisionOfferRouteRef: RefObject<DecisionSubscriptionRoute | null>
	readonly decisionPrivacyGateRef: RefObject<{ said(): void; needed(): boolean }>
	readonly decisionSessionId: () => string | undefined
	readonly decisionStartCheckedRef: RefObject<boolean>
	readonly decisionChooseRef: RefObject<
		| ((
				value: string,
				step: 'offer' | 'cu-offer' | 'use-found' | 'where' | 'kind' | 'model' | 'local' | 'pull',
		  ) => void)
		| null
	>
	readonly decisionModelsRef: RefObject<readonly OpenRouterDecisionModel[] | null>
	readonly decisionLocalRef: RefObject<LocalChoices | null>
	readonly decisionPullRef: RefObject<Extract<LocalCandidate, { kind: 'pull' }> | null>
	readonly decisionSubmitRef: RefObject<((step: DecisionStep, value: string) => void) | null>
	readonly connectedDecision: DecisionConfig | null
	readonly setConnectedDecision: Dispatch<SetStateAction<DecisionConfig | null>>
	readonly accountLoginRef: RefObject<AbortController | null>
	readonly accountWizardRef: RefObject<AccountWizard | null>
	readonly pendingAccountSwitchRef: RefObject<{
		readonly account: Account
		readonly reason: 'user_switch' | 'limit_switch'
		readonly resubmit: QueuedPrompt | null
		readonly generation: number
	} | null>
	readonly sessionAccountRef: RefObject<{
		readonly id: string
		readonly reason: 'start' | 'user_switch' | 'limit_switch'
	} | null>
	readonly accountReasonRef: RefObject<'start' | 'user_switch' | 'limit_switch' | null>
	readonly resumeAccountRef: RefObject<string | null>
	readonly accountFellBackNoticeRef: RefObject<string | null>
	readonly accountLists: AccountModelLists
	readonly lastHumanTurnRef: RefObject<QueuedPrompt | null>
	readonly armedTriggersRef: RefObject<{ turnId: TurnId; triggers: readonly TriggerId[] } | null>
	readonly setTextPrompt: (next: TextPromptState | null) => void
	readonly sideChat: SideChatState | null
	readonly setSideChat: Dispatch<SetStateAction<SideChatState | null>>
	readonly sideChatRef: RefObject<SideChat | null>
	readonly sideChatSpendRef: RefObject<{ sessionId: SessionId; turnId: TurnId } | null>
	readonly closeSideChat: () => void
	readonly composerDraft: ComposerDraft | null
	readonly setComposerDraft: Dispatch<SetStateAction<ComposerDraft | null>>
	readonly composerHasDraft: boolean
	readonly setComposerHasDraft: Dispatch<SetStateAction<boolean>>
	readonly composerBoxRef: RefObject<DOMElement | null>
	readonly composerBoxRows: number
	readonly setComposerBoxRows: Dispatch<SetStateAction<number>>
	readonly composerShell: boolean
	readonly composerShellRef: RefObject<boolean>
	readonly onShellModeChange: (on: boolean) => void
	readonly composerSearchingRef: RefObject<boolean>
	readonly editorMode: EditorMode
	readonly setEditorMode: Dispatch<SetStateAction<EditorMode>>
	readonly vimIndicator: VimIndicator | null
	readonly setVimIndicator: Dispatch<SetStateAction<VimIndicator | null>>
	readonly vimOwnsEscapeRef: RefObject<boolean>
	readonly setComposerSearching: (searching: boolean) => void
	readonly liveStreamRef: RefObject<StreamState | null>
	readonly handoffPark: HandoffPark | null
	readonly handoffParkRef: RefObject<HandoffPark | null>
	readonly setHandoffPark: (value: HandoffPark | null) => void
	readonly endLimitWait: () => boolean
	readonly accountSwitchBlockedRef: RefObject<() => boolean>
	readonly limitHitsRef: RefObject<number>
	readonly ownPausedRef: RefObject<{ turnId: string; prompt: QueuedPrompt } | null>
	readonly autoResumeAttemptRef: RefObject<number>
	readonly limitTriesRef: RefObject<number>
	readonly signInAutoResumesRef: RefObject<number>
	readonly signInWatchGaveUpRef: RefObject<string | null>
	readonly signInWatchStartRef: RefObject<{ turnId: string; at: number } | null>
	readonly pausedTurnMayBeWaitingRef: RefObject<boolean>
	readonly selfMendingPauseRowRef: RefObject<SelfMendingPauseRow>
	readonly composerDraftTokenRef: RefObject<number>
	readonly takeBackRef: RefObject<{
		readonly token: object
		readonly rowIds: readonly string[]
		readonly prompt: HumanQueuedPrompt
		answered: boolean
	} | null>
	readonly takenBackTurnRef: RefObject<object | null>
	readonly messagesNowRef: RefObject<readonly TranscriptMessage[]>
	readonly inputHeldRef: RefObject<(() => boolean) | null>
	readonly inputHeld: boolean
	readonly setInputHeld: Dispatch<SetStateAction<boolean>>
	readonly sideInputHeldRef: RefObject<(() => boolean) | null>
	readonly sideInputHeld: boolean
	readonly setSideInputHeld: Dispatch<SetStateAction<boolean>>
	readonly cardsHeld: boolean
	readonly turnEndRef: RefObject<import('./program-status.js').TurnEnd | undefined>
	readonly cardGate: CardGate
	readonly subagents: readonly SubagentActivity[]
	readonly setSubagentsState: Dispatch<SetStateAction<readonly SubagentActivity[]>>
	readonly subagentsRef: RefObject<readonly SubagentActivity[]>
	readonly workflowRuns: readonly WorkflowRunView[]
	readonly workflowRunsRef: RefObject<readonly WorkflowRunView[]>
	readonly bgNow: number
	readonly runningBackgroundNow: () => BackgroundRunningCounts
	readonly narration: readonly SubagentNarrationLine[]
	readonly agentSurface: AgentSurface | null
	readonly railFocus: string | null
	readonly teamFoldedRef: RefObject<number>
	readonly railFocusRef: RefObject<string | null>
	readonly shellCountRef: RefObject<number>
	readonly setRailFocus: (next: string | null) => void
	readonly setDismissedAgents: Dispatch<SetStateAction<ReadonlySet<string>>>
	readonly railRowsRef: RefObject<readonly SubagentActivity[]>
	readonly railWorkflowsRef: RefObject<readonly RailWorkflow[]>
	readonly railJustFocusedRef: RefObject<boolean>
	readonly railChordRef: RefObject<{ input: string; key: KeyEvent } | null>
	readonly teamSnap: TeamSnapshot
	readonly teamSnapRef: RefObject<TeamSnapshot>
	readonly teamStopAsked: string | null
	readonly setTeamStopAsked: Dispatch<SetStateAction<string | null>>
	readonly teamStopArmedRef: RefObject<{ viewId: string; at: number } | null>
	readonly teamStopTimerRef: RefObject<ReturnType<typeof setTimeout> | null>
	readonly viewingAgentRef: RefObject<string | null>
	readonly viewRailRowsRef: RefObject<number>
	readonly viewNotice: string | undefined
	readonly setViewNotice: Dispatch<SetStateAction<string | undefined>>
	readonly railHasRows: boolean
	readonly jobSurface: JobSurface | null
	readonly jobSurfaceRef: RefObject<JobSurface | null>
	readonly jobSurfaceCommittedRef: RefObject<JobSurface | null>
	readonly setJobSurface: (next: JobSurface | null) => void
	readonly jobClock: number
	readonly agentSurfaceRef: RefObject<AgentSurface | null>
	readonly agentSurfaceCommittedRef: RefObject<AgentSurface | null>
	readonly childMessageLifetimeRef: RefObject<AbortController>
	readonly setAgentSurface: (next: AgentSurface | null) => void
	readonly withSavedSubagents: (live: readonly SubagentActivity[]) => readonly SubagentActivity[]
	readonly idRef: RefObject<number>
	readonly nextId: () => string
	readonly readSearchGroup: ReadSearchGroupControls
	readonly hydrateSavedChildren: () => Promise<void>
	readonly openWorkflowFromRail: (groupId: string, railReturn?: string) => boolean
	readonly enterAgentRail: () => boolean
	readonly focusAgentRail: () => void
	readonly openBackgroundTasks: () => void
	readonly activateRailRow: (target: string) => void
	readonly reviewOptionsRef: RefObject<ReviewOptions>
	readonly queuedUntypedRef: RefObject<readonly { start: number; end: number }[]>
	readonly reviewAsk: () => {
		trusted: (folder: string) => boolean
		level?: ReviewLevel
		fix?: true
		comment?: true
	}
	readonly reviewChoiceInFlightRef: RefObject<object | null>
	readonly abortRef: RefObject<AbortController | null>
	readonly admissionRef: RefObject<{ readonly prompt: QueuedPrompt | ResumePrompt } | null>
	readonly activeTurnTokenRef: RefObject<object | null>
	readonly pendingModelSwitchRef: RefObject<PendingModelSwitch | null>
	readonly commandHostRef: RefObject<Omit<CommandToolHost, 'catalogue'> | null>
	readonly commandHostBridge: CommandToolHost
	readonly commandCaptureRef: RefObject<string[] | null>
	readonly commandRefusalRef: RefObject<string | null>
	readonly hostCommandSettledRef: RefObject<Promise<void> | null>
	readonly modelSwitchVersion: number
	readonly setModelSwitchVersion: Dispatch<SetStateAction<number>>
	readonly cancelPendingModelSwitch: () => boolean
	readonly activeTurnInboxRef: RefObject<ActiveTurnInbox | null>
	readonly notificationFailureShownRef: RefObject<boolean>
	readonly lastKeyAtRef: RefObject<number>
	readonly loginRef: RefObject<SubscriptionLogin | null>
	readonly codexLoginRef: RefObject<CodexDeviceLogin | CodexBrowserLogin | null>
	readonly loginAbortCleanupRef: RefObject<(() => void) | null>
	readonly appLifetime: AbortController
	readonly mentionRootRef: RefObject<{ cwd: string; respectGitignore: boolean } | null>
	readonly mentionLoadRef: RefObject<{ at: number; done: boolean } | null>
	readonly loadMentionFiles: () => void
	readonly openMention: () => void
	readonly listPaths: (typed: string) => readonly string[] | undefined
	readonly cancelPendingLogin: () => void
	readonly runProbeRef: RefObject<
		| ((options?: {
				readonly signal?: AbortSignal
				readonly announce?: boolean
				readonly signedIn?: SubscriptionProviderId
				readonly signedOut?: readonly ('anthropic' | 'codex')[]
		  }) => Promise<void>)
		| null
	>
	readonly previousSessionRef: RefObject<AgentSession | null>
	readonly deferredModelRef: RefObject<{
		readonly query: string
		readonly quiet: boolean
		readonly model?: string
		readonly beforeRefusal?: boolean
		readonly hooked?: boolean
		readonly keep?: 'default' | 'conversation'
		readonly beforeFailure?: boolean
	} | null>
	readonly heldPickEffortRef: RefObject<number>
	readonly reviewsComposingRef: RefObject<number>
	readonly sendReview: (review: QueuedPrompt) => void
	readonly sendReviewWhenReady: (
		text: Promise<string>,
		held?: { attachments?: MessageAttachment[] },
	) => void
	readonly modelLookupsRef: RefObject<number>
	readonly modelPicksRef: RefObject<number>
	readonly modelFoundRef: RefObject<number>
	readonly modelSwitchPending: () => boolean
	readonly refusalFallbackActiveRef: RefObject<boolean>
	readonly replyBeganRef: RefObject<{
		readonly fast: FastTier | undefined
		readonly effortChanges: number
		readonly effortPinned: boolean
	} | null>
	readonly liveModelPickRef: RefObject<{
		readonly session: AgentSession
		readonly model: string
	} | null>
	readonly setReasoningVersion: Dispatch<SetStateAction<number>>
	readonly browserProfileRef: RefObject<string | undefined>
	readonly browserControlRef: RefObject<BrowserControl | undefined>
	readonly reviewSessionRef: RefObject<AgentSession | null>
	readonly historicalWorkflowRunsRef: RefObject<readonly WorkflowRunView[]>
	readonly publishWorkflowRuns: () => void
	readonly resetConversationActivity: () => void
	readonly activeToolsRef: RefObject<readonly RunningTool[]>
	readonly clearActiveTools: () => void
	readonly permissionResolveRef: RefObject<((d: PermissionDecision) => void) | null>
	readonly permissionShownRef: RefObject<PendingPermission | null>
	readonly permissionRule: RuleDraft | null
	readonly permissionRuleRef: RefObject<RuleDraft | null>
	readonly setPermissionRule: (next: RuleDraft | null) => void
	readonly permissionReason: string | null
	readonly permissionReasonRef: RefObject<string | null>
	readonly setPermissionReason: (next: string | null) => void
	readonly permissionCount: AskCount | undefined
	readonly perCallReviewRef: RefObject<TerminalPerCallReview | null>
	readonly stoppedAtPromptRef: RefObject<Set<string>>
	readonly turnOutputRowsRef: RefObject<ToolRow[]>
	readonly refusalEndedTurnRef: RefObject<boolean>
	readonly checkStoppedTurnRef: RefObject<boolean>
	readonly callsNotRunRef: RefObject<number>
	readonly learningQuestions: QuestionGate
	readonly permissionAsksRef: RefObject<AskQueue<PendingPermission> | null>
	readonly rulesChanged: (newAllows?: readonly SessionAllow[]) => void
	readonly permissionOpenedAtRef: RefObject<number | null>
	readonly trustShownAtRef: RefObject<number | null>
	readonly trustGrants: FolderGrants
	readonly sessionsRef: RefObject<CliSessions | null>
	readonly joinRequestCount: number
	readonly scopeRef: RefObject<SessionScope | null>
	readonly attachmentFloor: number
	readonly attachmentRowsFor: (
		text: string,
		attachments: readonly MessageAttachment[] | undefined,
	) => readonly AttachmentRow[] | undefined
	readonly conversationNames: {
		readonly named?: string
		readonly generated?: string
	}
	readonly setConversationNames: Dispatch<
		SetStateAction<{
			readonly named?: string
			readonly generated?: string
		}>
	>
	readonly conversationNamesRef: RefObject<{ readonly named?: string; readonly generated?: string }>
	readonly generatedTitleAttemptsRef: RefObject<TitleAttempts>
	readonly pendingGeneratedTitleRef: RefObject<
		{ readonly sessionId: SessionId; readonly title: string } | undefined
	>
	readonly pendingPullRequestLinksRef: RefObject<
		{ readonly sessionId: SessionId; readonly link: PullRequestLink }[]
	>
	readonly scheduleLiveRef: RefObject<{
		say: (text: string) => void
		ask: QuestionFn
		review: (request: ScheduleReviewRequest, signal?: AbortSignal) => Promise<ScheduleReviewAnswer>
		askPermission: ScreenPermissionFn
		submit: (text: string, createdBy: 'model' | 'operator') => void
		model?: { readonly provider: string; readonly model?: string }
	} | null>
	readonly scheduleRef: RefObject<ScheduleIntegration | null>
	readonly sourceDeliveryViewRef: RefObject<SourceDeliveryView | null>
	readonly sourceDeliveryPollRef: RefObject<() => void>
	readonly sourceDeliveryIssueRef: RefObject<string | null>
	readonly saveSkillPrompt: {
		readonly request: SaveSkillRequest
		readonly resolve: (answer: SaveSkillAnswer) => void
	} | null
	readonly saveSkillPromptRef: RefObject<AppScope['saveSkillPrompt']>
	readonly planPrompt: {
		readonly token: number
		readonly request: PlanApprovalRequest
		readonly resolve: (answer: PlanApprovalAnswer) => void
		readonly edit: (pressed: string) => void
		readonly notice?: string
		readonly revision: number
	} | null
	readonly planTokenRef: RefObject<number>
	readonly planPromptRef: RefObject<AppScope['planPrompt']>
	readonly planCardRef: RefObject<object | null>
	readonly setPlanPrompt: (
		next: {
			readonly token: number
			readonly request: PlanApprovalRequest
			readonly resolve: (answer: PlanApprovalAnswer) => void
			readonly edit: (pressed: string) => void
			readonly notice?: string
			readonly revision: number
		} | null,
	) => void
	readonly scheduleReviewPrompt: {
		readonly token: number
		readonly request: ScheduleReviewRequest
		readonly resolve: (answer: ScheduleReviewAnswer) => void
		readonly closed: Promise<void>
	} | null
	readonly scheduleReviewTokenRef: RefObject<number>
	readonly scheduleReviewPromptRef: RefObject<AppScope['scheduleReviewPrompt']>
	readonly scheduleReviewAskedRef: RefObject<AppScope['scheduleReviewPrompt']>
	readonly setScheduleReviewPrompt: (
		next: {
			readonly token: number
			readonly request: ScheduleReviewRequest
			readonly resolve: (answer: ScheduleReviewAnswer) => void
			readonly closed: Promise<void>
		} | null,
	) => void
	readonly questionDialog: {
		readonly token: number
		readonly question: UserQuestion
		readonly released?: boolean
	} | null
	readonly questionDialogRef: RefObject<AppScope['questionDialog']>
	readonly questionDialogTokenRef: RefObject<number>
	readonly aside: AsideQuestions
	readonly secret: SecretPromptState
	readonly setQuestionDialog: (
		next: {
			readonly token: number
			readonly question: UserQuestion
			readonly released?: boolean
		} | null,
	) => void
	readonly agentNotifyRef: RefObject<(message: string) => PushNotificationOutcome>
	readonly pushNotificationToolRef: RefObject<ReturnType<typeof createPushNotificationTool> | null>
	readonly saveSkillToolRef: RefObject<ReturnType<typeof buildSaveSkillTool> | null>
	readonly conversationMaterializedRef: RefObject<boolean>
	readonly materializationRef: RefObject<Promise<SessionScope | undefined> | null>
	readonly closeAndExit: () => Promise<void>
	readonly pendingInputStoreRef: RefObject<PendingInputStore>
	readonly leavingRef: RefObject<boolean>
	readonly saidRef: RefObject<NonNullable<ReturnType<typeof launchMessageOf>>[]>
	readonly pendingInputFile: (sessionId?: SessionId, from?: CliSessions) => string | undefined
	readonly waitingMessages: () => readonly QueuedPrompt[]
	readonly heldInputRef: RefObject<{
		phase: 'pending' | 'live'
		text: string
		attachments: readonly MessageAttachment[]
		triggers: readonly string[]
	} | null>
	readonly boxContentRef: RefObject<{
		text: string
		attachments: readonly MessageAttachment[]
		aside?: { readonly text: string; readonly attachments?: readonly MessageAttachment[] }
		full?: string
	}>
	readonly currentHeld: () => HeldInput | undefined
	readonly draftToKeep: () => HeldInput | undefined
	readonly onDraftContent: (content: {
		text: string
		attachments: readonly MessageAttachment[]
		aside?: { readonly text: string; readonly attachments?: readonly MessageAttachment[] }
		full?: string
	}) => void
	readonly leaveWaitingMessages: (
		withBox: boolean,
		along?: readonly QueuedPrompt[],
	) => string | undefined
	readonly restoreWaitingMessages: (
		sessionId: SessionId,
		from?: CliSessions,
	) => { readonly line: string; readonly toBox: boolean } | undefined
	readonly exitNow: () => Promise<void>
	readonly stoppedByExit: () => WorkStoppedByExit
	readonly exitWithSummary: () => void
	readonly exitHint: 'Ctrl-C' | 'Ctrl-D' | null
	readonly notices: NoticeSlot
	readonly setContextHidden: Dispatch<SetStateAction<boolean>>
	readonly contextHiddenRef: RefObject<boolean>
	readonly idleCompactionRef: RefObject<{
		contextTokens: { current: number | undefined }
		compactor: { contextChanged(): void }
	} | null>
	readonly addNotice: (notice: Notice) => void
	readonly showPointerNote: (report: { readonly text: string; readonly ok: boolean }) => void
	readonly fullscreenLinks: {
		find: (text: string) => readonly LinkSpan[]
		activate: (link: Parameters<typeof activateLink>[0], how: 'open' | 'hint') => LinkReport
	}
	readonly sidePane: SidePane
	readonly removeNotice: (key: string) => void
	readonly disarmExit: () => void
	readonly clearComposerRef: RefObject<(() => boolean) | null>
	readonly armExit: (keyName: 'Ctrl-C' | 'Ctrl-D') => void
	readonly goalActivation: SessionGoalActivation
	readonly goalDriveInFlightRef: RefObject<boolean>
	readonly goalDriveVersion: number
	readonly goalStatus: SessionGoal | null
	readonly setGoalStatus: Dispatch<SetStateAction<SessionGoal | null>>
	readonly pendingGoalResumeRef: RefObject<string | null>
	readonly pendingScheduledResumeRef: RefObject<string | null>
	readonly runningWorkHoldRef: RefObject<RunningWorkHold>
	readonly runningWorkHeldRef: RefObject<boolean>
	readonly goalWaitsForWork: boolean
	readonly setGoalWaitsForWork: Dispatch<SetStateAction<boolean>>
	readonly wakeGoalDriver: () => void
	readonly persistenceTailRef: RefObject<Promise<void>>
	readonly conversationGenRef: RefObject<number>
	readonly readSavedSpend: (conversationId: string) => Promise<SessionSpend | null>
	readonly peersRef: RefObject<LivePeers | null>
	readonly hostOpenedRef: RefObject<boolean>
	readonly setHostOpened: Dispatch<SetStateAction<boolean>>
	readonly networkRef: RefObject<NetworkRuntime | null>
	readonly peerTools: ToolDefinition<Record<string, any>>[]
	readonly unsettledTurnGenerationsRef: RefObject<Map<object, number>>
	readonly resumeSettlingRef: RefObject<object | null>
	readonly hasUnsettledTurn: (generation?: number) => boolean
	readonly busyNow: () => boolean
	readonly conversationMutationRef: RefObject<ConversationMutation | null>
	readonly conversationMutation: ConversationMutation | null
	readonly setConversationMutation: Dispatch<SetStateAction<ConversationMutation | null>>
	readonly externalEditorRequest: PendingExternalEditor | null
	readonly externalEditorRequestRef: RefObject<PendingExternalEditor | null>
	readonly exportingRef: RefObject<boolean>
	readonly goalCommandInFlightRef: RefObject<boolean>
	readonly mcpCommandInFlightRef: RefObject<boolean>
	readonly toolChangesRef: RefObject<number>
	readonly toolChangeWaitersRef: RefObject<(() => void)[]>
	readonly resumeWaitingRef: RefObject<number>
	readonly resumeCommittedRef: RefObject<boolean>
	readonly resetTranscript: (options?: {
		preserveTranscriptScreen?: boolean
		closeSidePane?: boolean
	}) => void
	readonly printLiveRowsBeforeClear: () => Promise<void>
	readonly openExternalEditorNow: (seed: string, pressed?: string, file?: string) => Promise<string>
	readonly requestExternalEditor: (seed: string, pressed?: string, file?: string) => Promise<string>
	readonly flushLaunchReceiptsRef: RefObject<() => void>
	readonly thinkingForNextRowRef: RefObject<string>
	readonly discardThinking: () => void
	readonly replyModelRef: RefObject<string | null>
	readonly pushMessage: (
		role: TranscriptMessage['role'],
		content: string,
		pending?: boolean,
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
	) => string
	readonly pushCommandResult: (command: string, text: string) => void
	readonly applyHeldEffort: (target: AgentSession) => void
	readonly effortUnknown: (target: AgentSession) => string
	readonly workingFolderNoticeShownRef: RefObject<boolean>
	readonly shownContextCutsRef: RefObject<Set<string>>
	readonly pushSystem: (
		level: SystemLevel,
		content: string,
		options?: {
			readonly detail?: readonly string[]
			readonly meta?: string
			readonly continuation?: string
		},
	) => string
	readonly pushSystemLatestRef: RefObject<
		(
			level: SystemLevel,
			content: string,
			options?: {
				readonly detail?: readonly string[]
				readonly meta?: string
				readonly continuation?: string
			},
		) => string
	>
	readonly keybindingsRef: RefObject<{ reload(): void; stop(): void } | null>
	readonly raiseWarningRef: RefObject<(source: string, text: string) => void>
	readonly pushRow: (row: ToolRow) => string
	readonly requestStopAllAgents: () => void
	readonly closingWaitRef: RefObject<{
		readonly since: number
		readonly pausedMs: number
		readonly lastEndedAt: number
		readonly silent?: boolean
	} | null>
	readonly setClosingWaitVersion: Dispatch<SetStateAction<number>>
	readonly recallQueuedPrompt: () => {
		pasted?: readonly PastedSpan[] | undefined
		triggers?: readonly ComposerTriggerId[] | undefined
		attachments?: readonly MessageAttachment[] | undefined
		text: string
	} | null
	readonly takeAllPending: (messagesOnly?: boolean) => Omit<ComposerDraft, 'token'> | null
	readonly takeAllPendingIntoBox: (messagesOnly?: boolean) => boolean
	readonly skillSuggestOverrideRef: RefObject<boolean | undefined>
	readonly setComposerTriggersOverride: Dispatch<SetStateAction<boolean | undefined>>
	readonly composerTriggerSettings: ResolvedComposerTriggers
	readonly composerTriggerRegistry: TriggerRegistry
	readonly composerTriggersOn: boolean
	readonly applyThemeChoice: (setting: ThemeSetting) => void
	readonly setRecapOverride: Dispatch<SetStateAction<boolean | undefined>>
	readonly recapOn: boolean
	readonly recapOnRef: RefObject<boolean>
	readonly setSpinnerTipsOverride: Dispatch<SetStateAction<boolean | undefined>>
	readonly spinnerTipsOn: boolean
	readonly setTurnDurationOverride: Dispatch<SetStateAction<boolean | undefined>>
	readonly showTurnDuration: boolean
	readonly showTurnDurationRef: RefObject<boolean>
	readonly turnToolCallsRef: RefObject<number>
	readonly spinnerTip: string | undefined
	readonly skillCreatorAvailable: boolean
	readonly triggerContextNow: () => TriggerContext
	readonly triggerFollowUpsRef: RefObject<
		| ((
				st: StreamState,
				ending: 'completed' | 'stopped' | 'paused' | 'cancelled' | 'failed',
		  ) => boolean)
		| null
	>
	readonly conversationLearning: () => { generation: number; proposed: boolean; skillUsed: boolean }
	readonly skillSuggestedThisSessionRef: RefObject<boolean>
	readonly offerSkillSuggestion: (st: StreamState) => void
	readonly endedWorkflowTurnsRef: RefObject<Set<string>>
	readonly flushWorkflowNotices: () => void
	readonly modeReader: () => () => PermissionMode
	readonly scheduledReader: (jobMode: PermissionMode) => () => PermissionMode
	readonly permissionAvailability: () => ModeAvailability
	readonly saveModeIfChanged: () => void
	readonly restoredModeRef: RefObject<{
		readonly mode: PermissionMode
		before: { readonly mode: PermissionMode; readonly source: PermissionModeSource }
		unchecked: boolean
	} | null>
	readonly conversationFoldersRef: RefObject<{ id: string; folders: string[]; added: string[] }>
	readonly restoreSavedPermissionsRef: RefObject<
		(messages: readonly Message[], id: string, sessions: CliSessions) => void
	>
	readonly terminalFoldersRef: RefObject<Set<string>>
	readonly restoredFoldersRef: RefObject<Set<string>>
	readonly removedFoldersRef: RefObject<Set<string>>
	readonly leaveRestoredPermissionsRef: RefObject<() => void>
	readonly addConversationFoldersRef: RefObject<(target: AgentSession) => Promise<void>>
	readonly sayRestoredPermissionsRef: RefObject<() => void>
	readonly saveAddedFolders: () => void
	readonly moveAddedFolders: (from: SessionId, to: SessionId) => void
	readonly commitPermissionMode: (mode: PermissionMode, announce: boolean, live?: boolean) => void
	readonly applyPermissionMode: (mode: PermissionMode, announce?: boolean) => void
	readonly handleAutoModeLimit: (event: {
		readonly limit: 'consecutive' | 'total' | 'unavailable' | 'asked' | 'failed'
		readonly reason: string
	}) => void
	readonly settingsProfile: () => LoadedConfig | undefined
	readonly applyEffortChoice: (choice: {
		readonly command?: string
		readonly effort?: ReasoningEffort | null
		readonly hypermode?: boolean
		readonly selectedSession?: AgentSession
		readonly scope?: 'default' | 'conversation'
	}) => void
	readonly applyFastMode: (tier: FastTier, on?: boolean, command?: string) => Promise<void>
	readonly toggleThinking: () => void
	readonly stepReasoningEffort: (direction: 'lower' | 'raise') => void
	readonly recordFeedback: (
		sessionId: SessionId,
		messageIdValue: string,
		rating: 'good' | 'bad',
		note?: string,
	) => void
	readonly attachSkillHooks: (skill: {
		name: string
		dirPath: string
		hooksSource: string
		source?: string
	}) => { readonly remove: () => void } | undefined
	readonly activateSkill: (name: string) => void
	readonly saveFooterItems: (
		surface: 'status' | 'title',
		items: readonly FooterSetupState['entries'][number]['id'][],
	) => void
	readonly removeStoredCredential: (
		target: SubscriptionProviderId | 'google' | 'all' | ApiKeyLogoutTarget,
	) => void
	readonly archiveCurrentConversation: () => void
	readonly stableExportSource: () => {
		readonly sessions: CliSessions
		readonly sessionId: SessionId
	} | null
	readonly cyclePermissionMode: () => void
	readonly runConversationExport: (destination: ConversationExportDestination) => void
	readonly toolServerView: (owner: AgentSession) =>
		| {
				connected: ConnectedMcpServer[]
				failed: FailedMcpServer[]
				pending: string[]
				waiting: readonly string[]
				unconfigured: readonly FailedMcpServer[]
		  }
		| {
				waiting: string[]
				off: string[]
				connected: ConnectedMcpServer[]
				failed: FailedMcpServer[]
				pending: string[]
				unconfigured: readonly FailedMcpServer[]
		  }
	readonly toolServerNames: () => readonly string[]
	readonly toolServerSignInsRef: RefObject<Map<string, AbortController>>
	readonly pluginScreenInputs: (owner: AgentSession | null | undefined) => ScreenInputs
	readonly runPluginEffect: (screen: PluginScreenState, effect: ScreenEffect) => void
	readonly scheduleModelName: () => string | undefined
	readonly openScheduleScreen: (args: readonly string[]) => boolean
	readonly closeScheduleScreen: () => void
	readonly runScheduleScreen: (effect: ScheduleScreenEffect) => void
	readonly applyChoiceSelection: (index: number) => void
	readonly decisionPointsRef: RefObject<DecisionPoints | null>
	readonly sendTerminalNotification: (
		notification: TerminalNotification,
		turnMs?: number,
		reply?: string,
	) => void
	readonly pauseClockRef: RefObject<PauseClock>
	readonly announceApproval: () => void
	readonly flowRef: RefObject<FlowContext | undefined>
	readonly flowFreeze: boolean
	readonly flushStream: (st: StreamState) => void
	readonly replyCutOffRef: RefObject<boolean>
	readonly movedAsideRef: RefObject<Set<string>>
	readonly finalizeMessage: (id: string, finalContent?: string) => void
	readonly closeLiveReply: () => void
	readonly clearReplyLive: () => void
	readonly returnToBox: (prompt: Extract<QueuedPrompt, { kind: 'human' }>) => void
	readonly offerUnfinishedReply: (
		sessions: CliSessions,
		sessionId: SessionId,
		records?: Parameters<typeof conversationFactsOf>[1],
		restoredToBox?: boolean,
	) => Promise<void>
	readonly ensureSessions: () => Promise<SessionScope>
	readonly materializeConversation: () => Promise<SessionScope | undefined>
	readonly hydrateSession: (
		requestedPrefs: Preferences,
		detectedNow: readonly DetectedProvider[],
		options?: {
			readonly signal?: AbortSignal
			readonly persistSelection?: boolean
			readonly announce?: boolean
			readonly chooseReasoningEffort?: boolean
			readonly beforePublish?: () => void
			readonly auto?: boolean
			readonly keepEffort?: boolean
			readonly keepEffortChangedSince?: number
			readonly keepQueueHeld?: boolean
			readonly sessionOnly?: boolean
		},
	) => Promise<void>
	readonly copySignIn: (text: string, what: 'address' | 'code') => Promise<string>
	readonly startOrFinishLogin: (pasted?: string, provider?: SubscriptionProviderId) => Promise<void>
	readonly startLoginFromPicker: (
		provider: SubscriptionProviderId,
		signal: AbortSignal,
		attempt: { readonly useCode: boolean; readonly show: (view: SignInView) => void },
	) => Promise<'awaiting-input' | 'finished' | 'failed'>
	readonly finishLoginFromPicker: (
		pasted: string,
		signal: AbortSignal,
	) => Promise<'retry' | 'finished' | 'submitted'>
	readonly continueAfterSignIn: (
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		signedIn: SubscriptionProviderId,
		signal: AbortSignal,
	) => Promise<void>
	readonly runProbe: (options?: {
		readonly signal?: AbortSignal
		readonly announce?: boolean
		readonly signedIn?: SubscriptionProviderId
		readonly signedOut?: readonly ('anthropic' | 'codex')[]
	}) => Promise<void>
	readonly trustListNotice: string | undefined
	readonly entryReview:
		| { readonly entries: readonly JudgedProjectEntry[]; readonly index: number }
		| undefined
	readonly entryShownAtRef: RefObject<number | null>
	readonly entriesAnsweredRef: RefObject<boolean>
	readonly configNotice: string | undefined
	readonly setConfigNotice: Dispatch<SetStateAction<string | undefined>>
	readonly notificationTest: ReturnType<typeof useNotificationTest>
	readonly applySettingLive: (key: string) => void
	readonly copyFromReply: (
		target: CopyResponseTarget,
		provenance: CopyPickerState['provenance'],
	) => void
	readonly sendCopyRequest: (index: number) => void
	readonly removeAddedFolder: (folder: string) => string
	readonly answerEntry: (answer: 'run' | 'off' | 'next' | 'later') => void
	readonly acceptTrust: (newList?: boolean) => void
	readonly finalized: TranscriptMessage[]
	readonly runningShellCount: number
	readonly runningMonitorCount: number
	readonly prStatus: PrFooterState
	readonly extensionMarks: readonly IndicatorView[]
	readonly limitsProviderRef: RefObject<string | undefined>
	readonly terminalLimits: TerminalLimits
	readonly statusItems:
		| readonly (
				| 'reasoning'
				| 'cost'
				| 'folder'
				| 'model'
				| 'activity'
				| 'name'
				| 'branch'
				| 'pull-request'
				| 'context-left'
				| 'five-hour-limit'
				| 'weekly-limit'
				| 'tokens'
		  )[]
		| undefined
	readonly footerFacts: FooterFacts
	readonly titleFacts: FooterFacts
	readonly footerRows: string | undefined
	readonly pendingInputItems: { text: string; attachmentCount: number }[]
	readonly queuedInputItems: {
		command?: boolean | undefined
		text: string
		attachmentCount: number | undefined
	}[]
	readonly pendingInputVisible: boolean
	readonly pendingAt: number
	readonly checklistOpen: boolean
	readonly liveTasks: readonly ChecklistItem[]
	readonly nextPlanned: ChecklistItem | undefined
	readonly compactWork: boolean
	readonly planInRegion: boolean
	readonly workingStepLabel: string | undefined
	readonly reviewLabel: string | undefined
	readonly backgroundGroups: readonly RunningGroup[]
	readonly shellShown: ShellRunningView | null
	readonly renderedSettled: number
	readonly hostCommands: readonly SlashCommand[]
	readonly takeToolServerSwitches: (
		owner: AgentSession | null,
		quiet?: boolean,
	) => readonly string[]
	readonly slashCtx: SlashContext
	readonly abandonActiveTurn: (reason: string) => Promise<void>
	readonly runTurnRef: RefObject<((prompt: ResumePrompt) => Promise<void>) | null>
	readonly showConversationAsItIs: (
		sessions: CliSessions,
		sessionId: SessionId,
		stillHere: () => boolean,
	) => Promise<void>
	readonly resumeActiveTurn: (resume?: {
		readonly handoffReason?: string | undefined
		readonly operatorNote?: string | undefined
		readonly automatic?: boolean
		readonly explain?: boolean
		readonly park?: HandoffPark
	}) => Promise<boolean>
	readonly sendAgainFirst: (again: QueuedPrompt) => void
	readonly continueSpentAllowance: (parked: HandoffPark) => void
	readonly signInWatchTurn: string | undefined
	readonly signInWatchOn: boolean
	readonly resumeActiveTurnRef: RefObject<
		(resume?: {
			readonly handoffReason?: string | undefined
			readonly operatorNote?: string | undefined
			readonly automatic?: boolean
			readonly explain?: boolean
			readonly park?: HandoffPark
		}) => Promise<boolean>
	>
	readonly pushMessageRef: RefObject<
		(
			role: TranscriptMessage['role'],
			content: string,
			pending?: boolean,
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
		) => string
	>
	readonly windowGuessNotedRef: RefObject<Set<string>>
	readonly openConversationRef: RefObject<((conv: RecentConversation) => Promise<void>) | null>
	readonly doResume: (query?: string, pr?: PullRequestFilter) => Promise<void>
	readonly showSpendInSession: (days: number) => Promise<void>
	readonly showUsageLimits: (providerId: string | undefined, which?: 'all' | 'own') => void
	readonly controlToolServers: (verb: McpControlVerb, target: string | undefined) => void
	readonly openKeybindingsInSession: () => Promise<void>
	readonly doctorRunningRef: RefObject<boolean>
	readonly runDoctorInSession: () => Promise<void>
	readonly toggleResumeScope: () => Promise<void>
	readonly toggleResumeOrder: () => Promise<void>
	readonly moves: {
		openPreview: (conv: RecentConversation) => Promise<void>
		openOtherRow: (conv: RecentConversation, fork?: boolean) => void
		leaveList(): void
		listShown(): void
		giveUpPreview(): void
		rename(target: RecentConversation, value: string): Promise<void>
		remove(target: RecentConversation): Promise<void>
		changeFolder(typed: string): void
		archive(target: RecentConversation): Promise<void>
		fork(target: RecentConversation): Promise<void>
		questionKey(input: string, key: Key): boolean
		trustKey(input: string, key: Key): boolean
		openBeside(typed: string, wait: () => void): void
		movingTo: FolderTrust | null
		folderQuestion: FolderQuestion | null
	}
	readonly doUnarchive: () => Promise<void>
	readonly autoAnswerAvailable: () => boolean
	readonly permissionAnswerOptions: (pending: PendingPermission) => {
		commandArguments?: ReadonlyMap<string, string> | undefined
		rememberWhere?: string | undefined
		editedRule?: string | undefined
		batchOnly: boolean
		screenConsent: boolean
		withheld: boolean
		endsTurn: boolean
		cwd: string
		mode: ReviewMode
		autoAvailable: boolean
	}
	readonly stopMovedAsideCommands: () => void
	readonly resolvePermission: (requested: PermissionDecision) => void
	readonly interruptTurn: (recoverInput?: boolean, keepCommands?: boolean) => boolean
	readonly planTakeBack: () =>
		| {
				readonly token: object
				readonly rowIds: readonly string[]
				readonly prompt: HumanQueuedPrompt
				answered: boolean
		  }
		| undefined
	readonly applyTakeBack: (
		held: NonNullable<{
			readonly token: object
			readonly rowIds: readonly string[]
			readonly prompt: HumanQueuedPrompt
			answered: boolean
		} | null>,
	) => void
	readonly interruptWithRow: (
		recoverInput: boolean,
		options?: {
			readonly steered?: boolean
			readonly always?: boolean
			readonly recalled?: boolean
		},
	) => boolean
	readonly sendPendingNow: () => void
	readonly backgroundRunningCommand: () => boolean
	readonly runBackground: () => void
	readonly resumeConversation: (conv: RecentConversation) => Promise<void>
	readonly restoreArchivedConversation: (conv: RecentConversation) => Promise<void>
	readonly startFreshConversation: (
		clearScreen: boolean,
		handover?: {
			request: PlanApprovalRequest
			mode: PermissionMode
			turnId: TurnId
			signal?: AbortSignal | undefined
		},
	) => Promise<true | undefined>
	readonly flushPullRequestLinks: () => Promise<void>
	readonly flushGeneratedTitle: () => Promise<void>
	readonly startGeneratedTitle: (
		sideModel: SideModel | undefined,
		sessionId: SessionId,
		turnId: TurnId,
		message: string,
	) => void
	readonly configRowsNow: { readonly rows: readonly ConfigRow[]; readonly problem?: string }
	readonly doTitle: (title: string, clear: boolean) => Promise<void>
	readonly recordDecisionAnswer: (answer: 'later' | 'never', endsFlow?: boolean) => void
	readonly submitTextPrompt: (value: string) => void
	readonly cancelTextPrompt: (interrupted?: boolean) => void
	readonly doFork: (title?: string) => Promise<void>
	readonly openPromptEditor: () => void
	readonly doRestore: (turn: number | undefined) => Promise<void>
	readonly forkBeforePrompt: (target: EditablePrompt) => Promise<void>
	readonly rewindCode: (row: RewindRow) => Promise<RestoreReport>
	readonly rewindSummarize: (
		target: EditablePrompt,
		option: 'summarize' | 'summarize_up_to',
		context?: string,
	) => Promise<void>
	readonly runRewindChoice: (
		rowIndex: number,
		option: Exclude<RewindOption, 'nevermind'>,
		context: string | undefined,
	) => Promise<void>
	readonly onPermission: (req: ScreenPermissionRequest) => Promise<ToolReviewAnswer>
	readonly turnPermission: (
		stillHere: () => boolean,
		signal: AbortSignal,
	) => (req: PermissionRequest) => Promise<PermissionDecision>
	readonly askQuestion: QuestionFn
	readonly askPlanApproval: (
		turnId: TurnId,
		request: PlanApprovalRequest,
		signal?: AbortSignal,
	) => Promise<PlanApprovalAnswer>
	readonly enterPlanFromTool: () => void
	readonly keepQuestionWords: (words: string) => void
	readonly finishQuestionDialog: (answer: QuestionAnswer) => void
	readonly submitChildMessage: (viewId: string, text: string) => Promise<SubagentMessageReceipt>
	readonly writeTaskBlock: (
		st: StreamState,
		operation: TaskOperation | null,
		checklist: readonly TaskListItem[],
	) => void
	readonly applyEvent: (event: AgentEvent, st: StreamState) => void
	readonly runTurn: (prompt: QueuedPrompt | ResumePrompt) => Promise<void>
	readonly askModelSwitchHooks: (
		owner: AgentSession,
		to: { readonly id: string; readonly model: string },
		source: PluginModelSwitchInfo['source'],
		requested: string | null,
		signal?: AbortSignal,
	) => Promise<boolean>
	readonly announceModelSwitch: (
		from: { readonly provider: string | undefined; readonly model: string | null | undefined },
		to: { readonly id: string; readonly model: string },
		source: PluginModelSwitchInfo['source'],
		requested: string | null,
	) => void
	readonly deferModelSelection: (
		query: string,
		wantsAuto: boolean,
		source?: PluginModelSwitchInfo['source'],
		keep?: 'default' | 'conversation',
	) => Promise<void>
	readonly selectModelIntent: (
		query: string,
		options?: {
			readonly fromPicker?: boolean
			readonly atBoundary?: boolean
			readonly quiet?: boolean
			readonly hooksAsked?: boolean
			readonly keep?: 'default' | 'conversation'
			readonly beforeFailure?: boolean
		},
	) => Promise<void>
	readonly loadModelArguments: (signal: AbortSignal) => Promise<readonly string[]>
	readonly openLiveModelPicker: () => Promise<void>
	readonly accountActionsRef: RefObject<AccountActions | null>
	readonly rememberProjectNote: (note: string, type?: MemoryType) => Promise<void>
	readonly bindSteeredTriggers: (ids: readonly TriggerId[]) => void
	readonly expansionAnsweredRef: RefObject<{
		readonly line: string
		readonly context?: string
	} | null>
	readonly shellExpandedSlot: ShellExpansionSlot
	readonly handleSubmitRef: RefObject<
		| ((
				value: string,
				attachments: readonly MessageAttachment[] | undefined,
				mode: ComposerSubmitMode,
				meta: SubmitMeta,
		  ) => void)
		| undefined
	>
	readonly offerConnectors: (named: NamedSkill, again?: () => void) => boolean
	readonly openAgentsScreenOn: (focus: AgentsFocus) => boolean
	readonly openSideChat: (question: string) => void
	readonly modelCommandRef: RefObject<boolean>
	readonly noteCommandUse: (line: string, source: string) => void
	readonly handleSubmit: (
		value: string,
		attachments: readonly MessageAttachment[] | undefined,
		mode: ComposerSubmitMode,
		meta: SubmitMeta,
	) => void
	readonly idleStateRef: RefObject<{
		dialogOpen: boolean
		session: AgentSession | null
		sendNotification: (notification: TerminalNotification, turnMs?: number, reply?: string) => void
	}>
	readonly idleNotifierRef: RefObject<IdleNotifier | null>
	readonly messagesLiveRef: RefObject<readonly TranscriptMessage[]>
	readonly composerHasDraftRef: RefObject<boolean>
	readonly recapTurnRef: RefObject<{
		readonly sessionId: SessionId
		readonly turnId: TurnId
	} | null>
	readonly manualRecapRef: RefObject<AbortController | null>
	readonly writeRecap: (signal: AbortSignal) => Promise<string | undefined>
	readonly awayRecapRef: RefObject<AwayRecap | null>
	readonly promptSuggestion: string | undefined
	readonly idleCompaction: {
		readonly compactor: IdleCompactor
		readonly contextTokens: { current: number | undefined }
	}
	readonly launchResumePickerRef: RefObject<
		{ readonly query?: string; readonly pr?: PullRequestFilter } | undefined
	>
	readonly launchMessageRef: RefObject<
		| { readonly text: string; readonly pasted?: readonly { start: number; end: number }[] }
		| undefined
	>
	readonly updateNotice: ReturnType<typeof updaterEventAmbient> | null
	readonly hydrateFromPicker: (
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
	) => Promise<boolean>
	readonly handleTypedCredential: (
		credential: DetectedProvider,
		disposition: string,
		signal: AbortSignal,
	) => void
	readonly handlePickerSubmit: (
		selection: { provider: string; model?: string; sessionOnly?: boolean },
		signal: AbortSignal,
	) => void
	readonly handlePickerAuto: (_signal?: AbortSignal, sessionOnly?: boolean) => void
	readonly handlePickerCancel: () => void
	readonly applyPermissionAnswer: (answer: PermissionAnswer, noDecision: PermissionDecision) => void
	readonly clickPermissionAnswer: (index: number) => void
	readonly sideChatActive: boolean
	readonly teamRail: TeamRail | undefined
	readonly liveSubagents: readonly SubagentActivity[]
	readonly liveWorkflows: readonly RailWorkflow[]
}
