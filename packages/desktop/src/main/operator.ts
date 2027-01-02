import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, statSync, watch } from 'node:fs'
import {
	copyFile,
	lstat,
	mkdir,
	open as openFile,
	readFile,
	readdir,
	realpath,
	rename as renameEntry,
	stat,
	writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type {
	AcpRequestPermissionParams,
	AcpSessionPromptResult,
	AcpSessionUpdate,
	AcpSessionUpdateNotification,
} from '@namzu/sdk'
import { ProjectRehomeError, rehomeProject } from '@namzu/sdk'
import type { ProjectArchive } from '../shared/archive-protocol.js'
import {
	ATTACHMENT_COUNT_MESSAGE,
	MAX_ATTACHMENT_COUNT,
	MAX_STORED_ATTACHMENT_BYTES,
} from '../shared/attachment-limits.js'
import {
	attachedDocuments,
	attachedTexts,
	splitAttachmentWrapper,
	withPictureNotes,
} from '../shared/attachment-wrapper.js'
import { needsYouIds } from '../shared/attention-state.js'
import type { BackgroundWorkStatus } from '../shared/background-work-protocol.js'
import {
	PROJECT_BLAME_METHOD,
	type ProjectBlameView,
	readProjectBlame,
} from '../shared/blame-protocol.js'
import {
	BRANCHES_METHOD,
	type BranchSwitchOutcomeView,
	type ProjectBranchesView,
	SWITCH_BRANCH_METHOD,
	WORKTREE_BASE_METHOD,
	type WorktreeBaseView,
	readBranchSwitch,
	readProjectBranches,
	readWorktreeBase,
} from '../shared/branch-protocol.js'
import {
	CHANGE_METHOD,
	type ChangeOutcomeView,
	type ChangeScope,
	INDEX_CHANGES_METHOD,
	INDEX_DIFF_METHOD,
	type IndexChangesView,
	type IndexDiffView,
	readChangeOutcome,
	readChangeUndo,
	readIndexChanges,
	readIndexDiff,
} from '../shared/change-protocol.js'
import {
	COMMIT_METHOD,
	COMMIT_PREVIEW_METHOD,
	type CommitOutcomeView,
	type CommitPreviewView,
	type CommitRequestView,
	PROJECT_REPOSITORIES_METHOD,
	PR_BODY_MAX,
	PR_CREATE_METHOD,
	PR_PREVIEW_METHOD,
	PR_TITLE_MAX,
	PUSH_METHOD,
	type PrOutcomeView,
	type PrPreviewView,
	type PrRequestView,
	type PushOutcomeView,
	type PushTargetView,
	readCommitOutcome,
	readCommitPreview,
	readPrOutcome,
	readPrPreview,
	readPushOutcome,
} from '../shared/commit-protocol.js'
import { authoredText, joinComposed, materialRanges } from '../shared/composed-message.js'
import { resolveComposerSendOptions } from '../shared/composer-send-options.js'
import {
	ACTIVITY_NOTIFICATION,
	COMPUTER_BACKEND_NOTIFICATION,
	COMPUTER_FRAME_NOTIFICATION,
	COMPUTER_ICON_PREVIEW,
	COMPUTER_POINTER_NOTIFICATION,
	COMPUTER_STEP_NOTIFICATION,
	type ComputerAllowedApp,
	WHOLE_SCREEN,
	readComputerBackend,
	readComputerFrame,
	readComputerPointer,
	readComputerStep,
} from '../shared/computer-protocol.js'
import {
	type EngineBrowserView,
	type InstalledSkillsView,
	type UserMcpServerChange,
	type UserMcpServerView,
	type UserMcpServersView,
	readEngineBrowser,
	readInstalledSkills,
	readUserMcpServersView,
} from '../shared/config-lists-protocol.js'
import {
	type ConfigSettingsView,
	readConfigSettingsView,
} from '../shared/config-settings-protocol.js'
import type { ConnectorToolsView } from '../shared/connector-tools-protocol.js'
import {
	CONTEXT_REQUEST,
	type ContextReport,
	SET_AUTO_COMPACT_REQUEST,
	readContextReport,
} from '../shared/context-protocol.js'
import {
	BAR_VOICE_MESSAGES,
	KEY_KINDS,
	KEY_LISTENERS,
	type LiveHeld,
	type LiveInputReply,
	type LiveInputRequest,
	type ScreenResume,
	liveWindowIds,
	planAllowanceMessage,
} from '../shared/control-bar-voice.js'
import { type ConversationAllow, allowKey, allowOffer } from '../shared/conversation-allows.js'
import {
	NO_PROJECT_NAME,
	conversationFilesId,
	conversationOfFilesId,
} from '../shared/conversation-files.js'
import { QUESTION_TOOL } from '../shared/conversation-status.js'
import type {
	CustomEndpointAction,
	CustomEndpointCheck,
	CustomEndpointsView,
} from '../shared/custom-endpoint-protocol.js'
import {
	type MarketplaceAddView,
	type MarketplaceAvailableView,
	type MarketplaceListView,
	type MarketplacePreviewView,
	type MarketplaceRemoveView,
	type MarketplaceReviewView,
	type MarketplaceUpdateView,
	OP_ID_PATTERN,
	OP_PROGRESS_NOTIFICATION,
	type PluginEnableView,
	type PluginInstallView,
	type PluginPlanView,
	type PluginStageView,
	type PluginUninstallView,
	type PluginUpdateCheckView,
	type PluginUpdateView,
	type SkillCatalogView,
	type SkillChangeView,
	type SkillCreateView,
	type SkillFileTextView,
	type SkillFilesView,
	type SkillInstallView,
	type SkillRemoveView,
	type SkillStageView,
	readMarketplaceAdd,
	readMarketplaceAvailable,
	readMarketplaceList,
	readMarketplacePreview,
	readMarketplaceRemove,
	readMarketplaceReview,
	readMarketplaceUpdate,
	readOpCancel,
	readOpProgress,
	readPluginEnable,
	readPluginInstall,
	readPluginPlan,
	readPluginStage,
	readPluginUninstall,
	readPluginUpdate,
	readPluginUpdateCheck,
	readSkillCatalog,
	readSkillChange,
	readSkillCreate,
	readSkillFileText,
	readSkillFiles,
	readSkillInstall,
	readSkillRemove,
	readSkillStage,
	withManifestDetails,
} from '../shared/customize-protocol.js'
import {
	DECISION_POINTS,
	DECISION_PROGRESS_NOTIFICATION,
	DECISION_TEST_WAIT_MS,
	DECISION_WARM_WAIT_MS,
	type DecisionModelGetResult,
	type DecisionModelTestResult,
	type DecisionModelView,
	type DecisionOfferView,
	type DecisionSetupCheck,
	type DecisionSetupStart,
	readDecisionGet,
	readDecisionModel,
	readDecisionOffer,
	readDecisionProgress,
	readDecisionSetupCheck,
	readDecisionSetupStart,
	readDecisionTest,
} from '../shared/decision-model-protocol.js'
import {
	type DevServerAddView,
	type DevServerCandidateView,
	type DevServerOutputView,
	type DevServersView,
	readDevServerAdd,
	readDevServerCandidates,
	readDevServerOutput,
	readDevServers,
	readDevServersRested,
} from '../shared/dev-server-protocol.js'
import type { ProjectDocument } from '../shared/document-preview-protocol.js'
import { isInRow } from '../shared/event-order.js'
import {
	ChoiceNotSaved,
	ExpectedHostAnswer,
	LiveInputNotSent,
	NOT_ARCHIVED_ANSWER,
} from '../shared/expected-host-answer.js'
import { EXTENSION_BRIDGE_METHODS, readStateEvent } from '../shared/extensions-view.js'
import { GOAL_WAKE_PREFIX, type GoalAnswer, type GoalState } from '../shared/goal-protocol.js'
import {
	type HistoryWorkSnapshot,
	restoreHistoryWork,
	seedStoredUsage,
} from '../shared/history-work.js'
import { readHooksReport } from '../shared/hooks-report.js'
import {
	LIBRARY_FILES_METHOD,
	type LibraryFileView,
	type LibraryOpenedConversation,
	type LibraryView,
} from '../shared/library-protocol.js'
import {
	LIMITS_NOTIFICATION,
	LIMITS_REFRESH_METHOD,
	type LimitsNotification,
	readLimitsNotice,
} from '../shared/limits-protocol.js'
import { liveFilesIn, withMovedFiles, withShortFileNames } from '../shared/live-file-reference.js'
import {
	type SavedMemoriesView,
	type SavedMemoryDetail,
	type SavedMemoryOutcome,
	type StandingInstructionsView,
	readSavedMemories,
	readSavedMemoryDetail,
	readSavedMemoryOutcome,
	readStandingInstructions,
} from '../shared/memory-protocol.js'
import type { MenuConversations } from '../shared/menu-conversations.js'
import type { MiniSource } from '../shared/mini-window.js'
import { modelIdentityKey } from '../shared/model-memory.js'
import {
	MOVE_RUNNING_REASON,
	type MoveConversationsResult,
	movedView,
} from '../shared/move-conversation.js'
import { signInFailure } from '../shared/named-failures.js'
import { NO_PROJECT_DRAFT } from '../shared/no-project.js'
import { OUTCOME_NOTIFICATION, readOutcomeNotice } from '../shared/outcome-protocol.js'
import { inTemporaryFolder, isMadeFileKind, mayOpenWithSystem } from '../shared/output-files.js'
import type {
	PalPermissionChange,
	PalSubscriptionCreate,
	PalSubscriptionDisable,
} from '../shared/pal-communication-protocol.js'
import { duplicatePalNameMessage, isDuplicatePalName } from '../shared/pal-name.js'
import {
	readPermissionAsker,
	readPermissionCalls,
	readPermissionResponse,
	readSiteOrigin,
} from '../shared/permission-protocol.js'
import { arePictureNotes } from '../shared/picture-notes.js'
import { checkedPicture } from '../shared/picture.js'
import {
	ENGINE_NOT_CONNECTED,
	engineFailureText,
	notSentText,
	nothingLeftToReport,
	pausedLineText,
	wasNotSent,
} from '../shared/plain-error.js'
import {
	PR_ACTION_METHOD,
	PR_ACTION_TIMEOUT_MS,
	PR_REVIEW_METHOD,
	PR_REVIEW_TIMEOUT_MS,
	type PrActionResult,
	type PrReviewView,
	readPrAction,
	readPrActionResult,
	readPrReview,
} from '../shared/pr-review-protocol.js'
import { PREFERENCE_NOTIFICATION, readPreferenceRequest } from '../shared/preference-protocol.js'
import type {
	ArchiveProjectChatsOptions,
	ArchiveProjectChatsResult,
} from '../shared/project-archive-chats-protocol.js'
import { projectChatNeedsName, projectChatTitle } from '../shared/project-chat.js'
import type { ProjectPermissionMode } from '../shared/project-settings-protocol.js'
import { PROJECT_PAUSED_ERROR } from '../shared/project-settings-protocol.js'
import type { ThreadMarks } from '../shared/project-threads.js'
import {
	FAST_MODEL_CARD_ID,
	type ThreadState,
	applyEvent,
	emptyThread,
	isHostCard,
	outlivesTurn,
	replyUnbegun,
	restoreRows,
	threadPhase,
	withWholeText,
} from '../shared/projection.js'
import {
	PROMPT_SUGGESTION_EXCERPT_CHARS,
	PROMPT_SUGGESTION_METHOD,
} from '../shared/prompt-suggestion.js'
import type {
	AttachmentInput,
	AttachmentView,
	AutoVerifyView,
	ChatMessage,
	ComposerModelSettings,
	ConversationSearchHit,
	ConversationView,
	DesktopCommand,
	DesktopCommands,
	DesktopCompaction,
	DesktopEvent,
	DesktopMentions,
	DesktopRetryStatus,
	DesktopSendOptions,
	DesktopTurnHandoff,
	DesktopUndoOptions,
	DesktopUndoPreview,
	DesktopUndoResult,
	DraftSaveResult,
	DraftSettings,
	EngineTimingReport,
	ForkPrompt,
	ForkedConversation,
	HarnessView,
	HooksView,
	JobView,
	LiveWithdrawResult,
	LocatedFile,
	McpServersView,
	MessageNotice,
	ModelCatalogueView,
	PalChanges,
	PalComputerInput,
	PalComputerStreamView,
	PalComputerView,
	PalCreateInput,
	PalInboxStartView,
	PalInput,
	PalScreenView,
	PalView,
	PermissionResponse,
	PermissionView,
	PluginInventoryView,
	PreparedRewind,
	ProjectBranchView,
	ProjectChangeFile,
	ProjectChangesView,
	ProjectCompareReply,
	ProjectDiffView,
	ProjectFileContent,
	ProjectFileEntry,
	ProjectFileList,
	ProjectFileWriteResult,
	ProjectGitView,
	ProjectLinkResolution,
	ProjectPrView,
	ProjectRemovalResult,
	ProjectRepositoryView,
	ProjectTextSearch,
	ProjectUntrust,
	ProjectView,
	ProviderConnectionView,
	ProviderTestResult,
	ProviderView,
	QueuedMessageView,
	ReopenedMessage,
	RepositoryInitOutcome,
	SavedToolOutput,
	ScheduledRunOpening,
	SecretPromptView,
	TakeBackResult,
} from '../shared/protocol.js'
import { SIDE_CHAT_ACTIVITY_NOTIFICATION } from '../shared/protocol.js'
import { readProviderConnections } from '../shared/provider-connections.js'
import {
	PULL_REQUEST_LINK_NOTIFICATION,
	type PullRequestAnswer,
	readPullRequestAnswer,
} from '../shared/pull-request-marks.js'
import {
	ANSWER_QUESTION_METHOD,
	QUESTION_CLOSED_NOTIFICATION,
	QUESTION_NOTIFICATION,
	isPlanApprovalMode,
	readQuestionClosedNotice,
	readQuestionNotice,
	readQuestionNoticeIds,
	readQuestionResponse,
} from '../shared/question-protocol.js'
import { ReconnectRetries } from '../shared/reconnect-retry.js'
import { sameRoute } from '../shared/reply-model.js'
import { lastReplyText } from '../shared/reply.js'
import { currentReviewMode, isReviewModeId } from '../shared/review-modes.js'
import {
	REVIEW_METHOD,
	type ReviewReplyView,
	readReviewReply,
	readReviewTarget,
} from '../shared/review-protocol.js'
import { normalizeFolder } from '../shared/schedule-folder.js'
import {
	SCHEDULE_ACTION_METHODS,
	SCHEDULE_ANSWER_METHOD,
	SCHEDULE_ASK_METHOD,
	SCHEDULE_CONFIRM_METHOD,
	SCHEDULE_CONFIRM_REVIEW_METHOD,
	SCHEDULE_CREATE_METHOD,
	SCHEDULE_EDIT_DROP_METHOD,
	SCHEDULE_EDIT_REVIEW_METHOD,
	SCHEDULE_EDIT_SAVE_METHOD,
	SCHEDULE_FEEDBACK_MAX,
	SCHEDULE_FORGET_METHOD,
	SCHEDULE_HISTORY_MAX,
	SCHEDULE_METHODS,
	SCHEDULE_RESULTS_METHOD,
	SCHEDULE_SERVICE_SET_METHOD,
	type ScheduleActionAnswer,
	type ScheduleAskAnswer,
	type ScheduleConfirmReviewAnswer,
	type ScheduleCreateAnswer,
	type ScheduleEditReviewAnswer,
	type ScheduleHistoryAnswer,
	type ScheduleJobAnswer,
	type ScheduleJobSummaryAnswer,
	type ScheduleJobsView,
	type ScheduleResultsAnswer,
	type ScheduleServiceAnswer,
	isScheduleActionName,
	isScheduleAnswer,
	isScheduleCreateRequest,
	isScheduleEditSource,
	isScheduleHistoryLimit,
	isScheduleJobId,
	readScheduleAction,
	readScheduleAsk,
	readScheduleConfirmReview,
	readScheduleCreate,
	readScheduleEditReview,
	readScheduleHistory,
	readScheduleJob,
	readScheduleJobs,
	readScheduleResults,
	readScheduleService,
} from '../shared/schedule-protocol.js'
import type { DesktopSettings } from '../shared/settings-protocol.js'
import {
	SETUP_APPLY_METHOD,
	SETUP_DETECT_METHOD,
	type SetupImportChoice,
	type SetupImportItem,
	type SetupImportOutcome,
	readSetupItems,
	readSetupOutcome,
} from '../shared/setup-import-protocol.js'
import { runningShellRecord, shellLine } from '../shared/shell-record.js'
import {
	DEFAULT_SIDEBAR_VIEW,
	type SidebarFilter,
	type SidebarSectionId,
	type SidebarView,
	collapsedSectionsFrom,
	isSidebarSection,
	sidebarFilterFrom,
	sidebarViewFrom,
} from '../shared/sidebar-sections.js'
import { readTaskUpdate, readTasks } from '../shared/task-protocol.js'
import { MAX_THREAD_NEWS, type ThreadNews } from '../shared/thread-news.js'
import {
	THREAD_ONLY_PREFIX,
	countThreadsWorking,
	threadsAtWorkNames,
} from '../shared/thread-work.js'
import { TITLE_NOTIFICATION, readTitleNotice } from '../shared/title-protocol.js'
import {
	TOOL_SERVERS_NOTIFICATION,
	readToolServersNotice,
} from '../shared/tool-servers-protocol.js'
import { TURN_CHOICE_NOTIFICATION, readTurnChoiceNotice } from '../shared/turn-choice-protocol.js'
import { readEngineTurnNotice } from '../shared/turn-notices.js'
import { readUndoPreview, readUndoResult, readUndoStatus } from '../shared/undo-protocol.js'
import type { UpdateBlocker } from '../shared/update-protocol.js'
import { USAGE_NOTIFICATION, readUsageNotice } from '../shared/usage-protocol.js'
import {
	USAGE_GROUPS,
	USAGE_PERIODS,
	USAGE_REPORT_METHOD,
	type UsageGroupBy,
	type UsageReport,
	readUsageReport,
} from '../shared/usage-report-protocol.js'
import { waitingCommand } from '../shared/waiting-command.js'
import {
	JOBS_CUT_NOTIFICATION,
	WORKFLOW_ENDED_NOTIFICATION,
	WORKFLOW_WAKE_PREFIX,
	WORK_ENDED_NOTIFICATION,
	WORK_WAKE_PREFIX,
	readJobsCut,
	readWorkEnded,
	readWorkflowEnded,
} from '../shared/workflow-protocol.js'
import {
	WORKTREE_REQUESTED_NOTIFICATION,
	WORKTREE_WAKE_PREFIX,
	readWorktreeRequested,
} from '../shared/worktree-protocol.js'
import {
	WORKTREE_SETUP_FAILED,
	WORKTREE_SETUP_UNSENT,
	type WorktreeEntry,
	type WorktreeInventory,
	type WorktreeSetup,
	readListedWorktree,
	readWorktreeSetup,
} from '../shared/worktrees.js'
import { type AddedFolder, addedFolders, addedPath, inAddedFolder } from './added-folders.js'
import {
	type AgentPaneRelayLike,
	isAgentPaneRequest,
	paneNotification,
	serveAgentPane,
} from './agent-pane-acp.js'
import type { RelayEvent } from './agent-pane-relay.js'
import { type AppActionsHost, runAppAction } from './app-actions.js'
import { atMost } from './at-most.js'
import { AttachmentPreviewBudget } from './attachment-preview-budget.js'
import {
	type AdmittedAttachment,
	admitAttachment,
	admitRecording,
	readChosenFile,
	validateAttachmentBatch,
} from './attachments.js'
import { type BackgroundWorkOwner, BackgroundWorkStatusTracker } from './background-work-status.js'
import { isInside } from './browser-address.js'
import type { BrowserAllowedSites } from './browser-allowed-sites.js'
import type { ComputerAllowedApps } from './computer-allowed-apps.js'
import {
	BROWSER_WINDOW_TOOL,
	COMPUTER_TOOL,
	type ComputerDecision,
	ComputerGrants,
	SCREEN_MOMENT_TOOL,
} from './computer-grants.js'
import { connectorToolChoice, readConnectorTools } from './connector-tools.js'
import { liveSelectionFeedback } from './control-session.js'
import {
	type ConversationCheckout,
	ConversationCheckoutStore,
	WORKTREE_MISSING,
	checkoutPresent,
	pathInWorktree,
	placeInCopy,
	readCheckout,
} from './conversation-checkouts.js'
import { findConversationScratch } from './conversation-scratch.js'
import { ConversationUnread } from './conversation-unread.js'
import type { ExportConversation, ExportProject } from './data-export.js'
import {
	type DesktopConversationSnapshot,
	DesktopConversationStore,
	type SavedArchivedDraft,
	type SavedDesktopConversation,
	type SavedLastModel,
	type SavedStateProblem,
} from './desktop-conversation-store.js'
import type { DesktopDiagnosticSink } from './diagnostics.js'
import { DICTATION_CLEANUP_METHOD } from './dictation-cleanup.js'
import {
	readArchiveAt,
	readDocumentAt,
	readProjectArchive,
	readProjectDocument,
} from './document-preview.js'
import { type SleepPolicy, defaultSleepPolicy, lowOnMemory, planSleep } from './engine-sleep.js'
import { ExpectedRuntimeCloseError } from './expected-close.js'
import { type FirstRead, FirstReads } from './first-read.js'
import { type AskedSettings, canonicalFolder } from './folder-access.js'
import { type FolderFingerprint, NOTHING_SEEN } from './folder-fingerprint.js'
import type { ShownEntry } from './folder-hooks.js'
import { GoalDriver } from './goal-driver.js'
import { homeChange, homeChangeText, readSavedHome } from './home-change.js'
import { jobRows, jobTail } from './job-view.js'
import { scrub } from './kernel/log.js'
import { libraryView } from './library.js'
import { locateFile, stillReachable } from './live-files.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'
import {
	type MadeFile,
	madeInTurn,
	madeSince,
	namedInTexts,
	reportedCandidates,
	scanFolder,
	turnWork,
} from './made-files.js'
import { mainActivity } from './main-activity.js'
import { NO_MENTIONS, readMentions } from './mention-read.js'
import { ModelListStore, type StoredModelList, modelListKey } from './model-list-store.js'
import { ModelMemoryStore } from './model-memory-store.js'
import { gitInit } from './new-project.js'
import { isNormalChatWorkspace } from './normal-chat-workspace.js'
import type { OpenIn, OpenTarget } from './open-in.js'
import { PalCommunicationManager } from './pal-communication.js'
import { palFolderToReveal } from './pal-folder.js'
import type { PalStreamProxy } from './pal-stream-proxy.js'
import {
	type KeySent,
	PERSON_SCOPES,
	type PersonActivity,
	type PersonKeys,
} from './person-stretch.js'
import { withPlainProgress } from './plain-progress.js'
import type { ProjectEnvironmentHooks } from './project-access.js'
import { archiveProjectChats } from './project-archive-chats.js'
import { createProjectCompare, runGitBytes } from './project-compare.js'
import { projectDraftOwner } from './project-draft-owner.js'
import {
	INDEX_MAX_PATHS,
	ProjectFiles,
	ProjectPathError,
	confineProjectPath,
	resolveProjectLinks,
} from './project-files.js'
import {
	type ProjectFolderMover,
	type UndoableStep,
	folderIsHeld,
	planFolderRename,
	runUndoable,
} from './project-folder-rename.js'
import { type ProjectNameStore, projectNameProblem } from './project-names.js'
import { outputDocumentPath, readProjectOrOutput } from './project-output-read.js'
import {
	parseUntrust,
	projectBackgroundReason,
	projectBusyReason,
	projectChangingReason,
	projectConnectingReason,
	withoutProject,
} from './project-removal.js'
import { searchProjectText } from './project-text-search.js'
import {
	DESKTOP_APP_ACT_METHOD,
	DESKTOP_SECRET_ASK_METHOD,
	DESKTOP_SECRET_CANCEL_METHOD,
	DESKTOP_SHELL_TAB_READ_METHOD,
} from './required-extensions.js'
import { RESTORE_ANSWER_MS } from './restore-projects.js'
import {
	EngineNotAnsweringError,
	EngineSlowError,
	RuntimeClient,
	type RuntimeCommand,
} from './rpc-client.js'
import { createScratchWorkspace, isScratchPath, isScratchWorkspace } from './scratch-workspace.js'
import { SecretPrompts } from './secret-prompts.js'
import { SendPreparation, StoppedBeforeSend } from './send-preparation.js'
import { ServerRest } from './server-rest.js'
import {
	type OutputAccess,
	type OutputDetail,
	describeOutputs,
	readOutput,
	resolveOutput,
	saveOutputCopy,
} from './session-output.js'
import { SignInAttempts } from './sign-in-attempts.js'
import { isSignedOutRefusal } from './signed-out.js'
import {
	ConversationHostChangedError,
	OvertakenReadError,
	SupersededConversationSettingsError,
	readCurrent,
} from './superseded-settings.js'
import type { MemoryOffer } from './task-memory.js'
import { terminalFolder } from './terminal-env.js'
import type { ShellTabReading } from './terminal-hub.js'
import { ThreadMarkStore } from './thread-marks.js'
import { ThreadNewsStore } from './thread-news.js'
import type { FolderTrustGuard } from './trusted-folders.js'
import {
	type LiveInputReceipt,
	type MessageRoute,
	type OwnedAttachment,
	type PendingMessage,
	TurnLedger,
	blocked,
	willRun,
} from './turn-ledger.js'
import { readUnreadFile, writeUnreadFile } from './unread-file.js'
import { mcpServerActionName } from './user-mcp-servers.js'
import { WaitingMessageStore } from './waiting-messages.js'
import { isWorkflowRunId, workflowJobRows } from './workflow-rows.js'
import { WriteQueue } from './write-queue.js'

/** The engine's answer to a load of a conversation it already holds on this connection. */
const ENGINE_ALREADY_OPEN = 'is already open or being loaded on this connection'
/** A project chat is woken for its threads no oftener than this; past it a line is written. */
/** How long typing pauses before the draft is written, and the longest unbroken typing waits. */
const LIVE_INPUT_UNCONFIRMED =
	'A live message may have been delivered. Check the answer before retrying its retained text.'
const DRAFT_WRITE_PAUSE_MS = 300
const DRAFT_WRITE_MAX_MS = 450
const THREAD_WAKES_PER_HOUR = 60
const THREAD_WAKES_PER_DAY = 120

/** The rows of a `namzu/commands/list` answer that read; a damaged one is left out. */
function readCommands(value: unknown): DesktopCommand[] {
	if (!Array.isArray(value)) return []
	const text = (item: unknown, limit: number): item is string =>
		typeof item === 'string' && item.length > 0 && item.length <= limit
	return value.slice(0, 500).flatMap((row): DesktopCommand[] => {
		const item = row as Partial<Record<keyof DesktopCommand, unknown>> | null
		if (
			!item ||
			!text(item.name, 200) ||
			/\s/.test(item.name) ||
			(item.source !== 'user' &&
				item.source !== 'project' &&
				item.source !== 'skill' &&
				item.source !== 'plugin')
		)
			return []
		return [
			{
				name: item.name,
				description: text(item.description, 500) ? item.description : '',
				source: item.source,
				...(text(item.argumentHint, 500) ? { argumentHint: item.argumentHint } : {}),
				...(text(item.alias, 200) ? { alias: item.alias } : {}),
				...(text(item.problem, 500) ? { problem: item.problem } : {}),
			},
		]
	})
}

/** The ranges of `prompt` a renderer says were pasted, or none when they do not fit it. */
/** The `kind` field of a project row, from its record; nothing when no record says. */
function projectKindField(
	record: { kind?: 'folder' | 'project' } | undefined,
): { kind: 'folder' | 'project' } | Record<string, never> {
	return record?.kind ? { kind: record.kind } : {}
}

const FULL_ACCESS_NOT_COVERED = 'Full access does not cover this request. No action ran.'
/** A step that sends, deletes or pays, as the engine told it: the one thing Full access asks about. */
const asksUnderFullAccess = (calls: PermissionView['calls']): boolean =>
	calls.some((call) => call.name === 'computer_use' && call.computer?.consequence !== undefined)
/** The engine's own mark on a computer step, for a request of the bar's Full access, where only such
 * a step carries it. The words above come from a second reading, which may no longer name it. */
const markedToAsk = (calls: PermissionView['calls']): boolean =>
	calls.some(
		(call) => call.name === 'computer_use' && call.alwaysAsk === true && call.firstLook !== true,
	)
/** The tools whose question is about the computer. */
const COMPUTER_ASKS: ReadonlySet<string> = new Set([
	COMPUTER_TOOL,
	'computer_task',
	SCREEN_MOMENT_TOOL,
	BROWSER_WINDOW_TOOL,
])

/** A marked copy keeps its name; only an ending that no longer says what the bytes are changes. */
function namedAs(name: string, mediaType: string): string {
	const ending = mediaType === 'image/jpeg' ? 'jpg' : mediaType.slice('image/'.length)
	const known = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i.exec(name)
	const fits = known && known[1]?.toLowerCase().replace('jpeg', 'jpg') === ending
	return !known || fits ? name : `${name.slice(0, known.index)}.${ending}`
}
/** Whether the drafts file keeps this attachment of a draft. Nothing else brings one back. */
function keptInDrafts(item: OwnedAttachment): boolean {
	return (
		// A screen recording stays in memory: it is never written to the drafts file.
		!item.recording &&
		!item.document &&
		// The drafts file keeps pictures up to 3 MiB; a larger one stays in memory.
		(!item.image || item.image.data.length <= 4 * 1024 * 1024)
	)
}

/** The settings a message may name, refused when they are not ones Namzu has. */
function assertSendValues(options: DesktopSendOptions | undefined): void {
	if (
		options?.effort !== undefined &&
		(typeof options.effort !== 'string' ||
			!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(
				options.effort,
			))
	)
		throw new Error('Invalid reasoning effort.')
	if (options?.permissionMode !== undefined && !isReviewModeId(options.permissionMode))
		throw new Error('Invalid permission mode.')
	if (options?.speed !== undefined && options.speed !== 'fast' && options.speed !== 'ultrafast')
		throw new Error('Invalid speed choice.')
	if (options?.hypermode !== undefined && typeof options.hypermode !== 'boolean')
		throw new Error('Invalid hypermode choice.')
	if (options?.command !== undefined && typeof options.command !== 'boolean')
		throw new Error('Invalid command choice.')
}

function readPastedRanges(value: unknown, prompt: string): { start: number; end: number }[] {
	if (!Array.isArray(value) || value.length > 64) return []
	const ranges: { start: number; end: number }[] = []
	let floor = 0
	for (const item of value) {
		const range = item as { start?: unknown; end?: unknown } | null
		if (
			!range ||
			typeof range !== 'object' ||
			!Number.isInteger(range.start) ||
			!Number.isInteger(range.end) ||
			(range.start as number) < floor ||
			(range.end as number) <= (range.start as number) ||
			(range.end as number) > prompt.length
		)
			return []
		floor = range.end as number
		ranges.push({ start: range.start as number, end: range.end as number })
	}
	return ranges
}
/**
 * The engine's answer to one live input, with only what this app reads from it: a status, a fixed cause
 * word, and for a click that went out the window and process it went to, when both are well formed. Any
 * other answer may have come after the input went out, so it is uncertain.
 */
/** What the engine read of a target, for the question: short strings and a window's number. */
function readLiveAbout(about: unknown) {
	const row = (about && typeof about === 'object' ? about : {}) as Record<string, unknown>
	const said = (key: string) => {
		const value = row[key]
		return typeof value === 'string' && value ? { [key]: value.slice(0, 1000) } : {}
	}
	return {
		...said('app'),
		...said('window'),
		...said('control'),
		...said('dialog'),
		...said('button'),
		...(typeof row.hwnd === 'number' && Number.isSafeInteger(row.hwnd) && row.hwnd > 0
			? { hwnd: row.hwnd }
			: {}),
	}
}
export function readLiveInputReply(reply: unknown, kind: LiveInputRequest['kind']): LiveInputReply {
	if (reply && typeof reply === 'object' && 'status' in reply) {
		const row = reply as Record<string, unknown>
		if (row.status === 'sent') {
			if (kind === 'describe') return { status: 'sent', about: readLiveAbout(row.about) }
			if (kind === 'click' && liveWindowIds(row.hwnd, row.pid))
				return { status: 'sent', hwnd: row.hwnd as number, pid: row.pid as number }
			const keyed = kind === 'key' || kind === 'hotkey'
			const lost = kind === 'release' && typeof row.lost === 'string' ? row.lost : ''
			return {
				status: 'sent',
				...(/^[a-z_]{1,32}$/u.test(lost) ? { lost } : {}),
				...(keyed && row.search === true ? { search: true as const } : {}),
				...(keyed && row.desktop === true ? { desktop: true as const } : {}),
			}
		}
		const cause =
			typeof row.cause === 'string' && /^[a-z_]{1,32}$/u.test(row.cause) ? row.cause : ''
		if (row.status === 'refused' && cause) {
			const check =
				typeof row.check === 'string' && /^[a-z_]{1,32}$/u.test(row.check) ? row.check : ''
			return { status: 'refused', cause, ...(check ? { check } : {}) }
		}
		// What stopped a drag or a text partway, a fixed code word, and how much of a text went out.
		if (row.status === 'uncertain') {
			const typed = row.typed
			const counted =
				kind === 'text' &&
				typeof typed === 'number' &&
				Number.isSafeInteger(typed) &&
				typed > 0 &&
				typed <= 2000
			return {
				status: 'uncertain',
				...(cause ? { cause } : {}),
				...(counted ? { typed: typed as number } : {}),
			}
		}
	}
	return { status: 'uncertain' }
}
export interface LiveInputStatus {
	available: boolean
	scopeId?: string
	inputs: { id: string; status: 'pending' | 'delivered' }[]
	/** The engine takes the ranges of pasted text with a live message; an older one refuses them. */
	pasted?: true
	/** The engine takes the effort and speed of a live message; an older one refuses them. */
	settings?: true
}
export function readLiveInputStatus(value: unknown): LiveInputStatus {
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('Namzu returned an invalid live input status.')
	const row = value as Record<string, unknown>
	if (
		typeof row.available !== 'boolean' ||
		(row.scopeId !== undefined &&
			(typeof row.scopeId !== 'string' || !row.scopeId || row.scopeId.length > 400)) ||
		!Array.isArray(row.inputs) ||
		row.inputs.length > 20
	)
		throw new Error('Namzu returned an invalid live input status.')
	// An input this reader cannot use, or one in a state a newer engine added, is left out. A
	// message that is not listed is treated as not confirmed, never as delivered.
	const inputs: LiveInputStatus['inputs'] = []
	for (const item of row.inputs) {
		if (
			!item ||
			typeof item !== 'object' ||
			typeof item.id !== 'string' ||
			!item.id ||
			item.id.length > 400 ||
			(item.status !== 'pending' && item.status !== 'delivered')
		)
			continue
		inputs.push({ id: item.id, status: item.status })
	}
	return {
		available: row.available,
		...(typeof row.scopeId === 'string' ? { scopeId: row.scopeId } : {}),
		inputs,
		...(row.pasted === true ? { pasted: true as const } : {}),
		...(row.settings === true ? { settings: true as const } : {}),
	}
}
/**
 * Words of the goal command that name no objective: they make no worktree. Completion gates are
 * approved with or without their key, as the engine reads the line.
 */
const GOAL_COMMAND_WITHOUT_OBJECTIVE =
	/^\s*(status|pause|resume|clear|approve[ \t]+gates([ \t]+\S+)?)\s*$/u
/** The same words but for `resume`: none of these asks for the goal to go on. */
const GOAL_LINE_THAT_WAITS = /^\s*(status|pause|clear|approve[ \t]+gates([ \t]+\S+)?)\s*$/u
/** A move refused because the conversation is still working; the notice says to wait. */
class MoveRefusedRunning extends ExpectedHostAnswer {}
/** The conversation's own model cannot be reached, so nothing was handed to the engine. */
class SavedModelUnavailable extends ExpectedHostAnswer {
	readonly notSent = true
	constructor(provider: string, message?: string) {
		const name =
			provider === 'anthropic'
				? 'Claude'
				: provider === 'codex'
					? 'ChatGPT'
					: provider.charAt(0).toUpperCase() + provider.slice(1)
		super(message ?? `${name} isn’t available. Start it or sign in again, or choose another model.`)
	}
}
interface Project {
	view: ProjectView
	client: RuntimeClient
	providers?: ProviderView
	/** Display metadata from this connection's authoritative catalogue; never history admission. */
	conversationCatalogue?: Map<string, ConversationView>
	/** How many conversations a listing asks for; grows when the person asks for older ones. */
	listDepth?: number
	/** The depth the catalogue above was read at. */
	listedDepth?: number
	/** The engine's last listing said older conversations exist. */
	listHasMore?: boolean
	/** The first page of the archive, read as a start put this engine to sleep. */
	sleptArchive?: { engine: number | undefined; rows: ConversationView[]; at: number }
}
/** How long those rows answer: a start's own reads. Another program may change the archive later. */
const SLEPT_ARCHIVE_MS = 60_000
/** One step of the conversation list, and the most "everything" means for a whole-project action. */
const CONVERSATION_PAGE = 100
const CONVERSATION_DEPTH_MAX = 10_000
interface ConversationRecord {
	view: ConversationView
	/** A floating Computer Use session owns a live turn, never a chat or a saved draft. */
	computerSession?: true
	/** Set only by the confirmed desktop preference and an acknowledged ephemeral session. */
	computerFullAccess?: true
	computerClosing?: Promise<void>
	/** A suggestion that arrived during a turn, to be shown once that turn is over. */
	afterTurn?: () => void
	/** The words of the first message the title was made from; a title still equal to it is replaceable. */
	promptTitle?: string
	/** The title a model made from the first message, while this run of the app knows it. */
	generatedTitle?: string
	/** Stable UI ownership is separate from a replaceable, never-started runtime session. */
	runtimeSessionId: string
	hasPrompted: boolean
	/** The folder this conversation's engine was last told to work in, and the engine it was told. */
	folderSent?: { client: RuntimeClient; folder: string | undefined }
	reattaching?: Promise<void>
	/** A published replacement slot may need selection retry before it is ready. */
	replacement?: { client: RuntimeClient; id: string }
	/** Actual successful runtime choice, independent of unsubmitted composer settings. */
	providerSelection?: { provider: string; model?: string }
	/** The saved model the engine could not be given when this conversation was opened again. */
	missingModel?: { provider: string; model?: string }
	providerSetupFailure?: string
	/** The host dropped under this conversation; its error line is cleared once Namzu reconnects. */
	connectionLost?: boolean
	selectionRevision?: number
	selectionPending?: boolean
	/** Settles when the selection in flight does; a read it overtook waits on it, then reads again. */
	selectionSettled?: Promise<void>
	client: RuntimeClient
	executionRevision?: number
	runSettled?: Promise<void>
	/** Set while a taken message is being made ready and the engine has not been asked yet. */
	preparing?: SendPreparation
	/** The message the reply being started is for, until the engine is asked: kept on disk meanwhile. */
	starting?: PendingMessage
	/** An edited message whose turn the engine has not been seen to start yet. */
	replacing?: Replacing
	/** The message last read back to be edited, and the id of its saved row. */
	editedRow?: { messageId: string; saved: string }
	/** A rewind shown and not yet named: its turn has to end first. */
	rewound?: Replacing
	/** The model the reply that runs now was started on, when this window chose it. */
	replyRoute?: MessageRoute
	/** The settings of the last message the person sent: a turn started for a finished workflow keeps them. */
	lastSendOptions?: NonNullable<PendingMessage['options']>
	/** The settings the latest reply was started with, also one the app started itself. */
	replyOptions?: NonNullable<PendingMessage['options']>
	/** Waits for an in-flight Send now handoff before reconciling receipts. */
	takingInCall?: Promise<boolean>
	liveInputCalls?: Set<Promise<unknown>>
	liveInputRead?: Promise<LiveInputStatus | undefined>
	/** The reply, by its execution revision, that the engine took no message into after all. */
	liveInputRefused?: number
	liveInputReadOnNextUpdate?: boolean
	draft: string
	draftRevision?: number
	draftSettings?: DraftSettings
	providers?: ProviderView
	/** The last reply was not a goal's and failed: it can be tried again, and the goal waits. */
	failedAsk?: true
	projection: ThreadState
	/** Full-list reads never overwrite a newer streamed task mutation. */
	taskRevision?: number
	taskRead?: Promise<boolean>
	tasksClient?: RuntimeClient
	readyRead?: {
		client: RuntimeClient
		runtimeId: string
		executionRevision: number
		selectionRevision: number
		promise: Promise<void>
	}
	needsLoad?: boolean
	needsHistory?: boolean
	historyRead?: {
		client: RuntimeClient
		runtimeId: string
		executionRevision: number
		selectionRevision: number
		promise: Promise<void>
	}
	restorePending?: boolean
}
/** The exchange an edited message takes the place of, as the saved history names it. */
interface Replacing {
	/** The old and the new message, by their ids in the transcript. */
	old: string
	by: string
	userOrdinal: number
	/** The old message's id in the engine's log; one copied from another conversation has none. */
	durableId?: string
	/** A rewind: what followed the old message goes with it, and can be brought back. */
	rewound?: true
	/** The rewind went back to a message on an earlier page. */
	earlier?: true
}
/** Sent messages whose files are kept, so that editing one can bring them back. */
const KEPT_SENT_MESSAGES = 8
/** Loaded histories kept for conversations nobody has on screen, and for how long one is kept. */
const KEPT_LOADED_CONVERSATIONS = 10
const IDLE_RELEASE_MS = 3 * 60 * 60 * 1000
/** How long what was read at a press is kept for the opening that follows it. */
const READ_AHEAD_MS = 1_000
/** How long another engine may take to tell a saved chat before the chat's own engine is asked. */
const FOLDER_HISTORY_MS = 5_000
interface Conversation extends ConversationRecord {
	/**
	 * Words handed over whose write to the waiting list has not succeeded yet, and the files sent
	 * with them. The drafts file keeps both until it has, or until they are back in the box.
	 */
	unkeptWords?: string
	unkeptFiles?: readonly string[]
	/** The network came back and this conversation has not asked for a reply since. */
	networkReturned?: boolean
	/** The running reply asked for its conversation to be moved into a worktree. */
	worktreeRequested?: true
	/** That move is being made: the same reply is still going to the person, who can stop it. */
	carriesIntoWorktree?: true
	/** Ends when the latest such move has, whether or not the request went on. */
	carried?: Promise<void>
	readonly turn: TurnLedger
	readonly running: boolean
	readonly admitting?: symbol
	readonly queue: TurnLedger['queue']
	readonly permissions: TurnLedger['permissions']
}
type ComputerAppsViewResult = import('../shared/computer-protocol.js').ComputerAppsView
/** A stored model list older than this is read again in the background. */
/** Longest side of the copy of a sent picture the transcript keeps. */
const SENT_PREVIEW_EDGE = 1024
/** Longest side of the small copy shown for a picture read back from a saved conversation. */
const HISTORY_THUMBNAIL_EDGE = 480
/** Characters of re-read pictures kept so scrolling back does not ask the engine again. */
const PICTURE_CACHE_BYTES = 8 * 1024 * 1024
const MODEL_LIST_MAX_AGE_MS = 6 * 60 * 60 * 1000
// The CLI's own wording; only this notice describes the list rather than the conversation.
const MODEL_RETRY_AFTER_MS = 60 * 1000
const TRUNCATED_MODEL_NOTICE = 'Showing the first 4,096 models.'
interface ModelRead {
	view: ModelCatalogueView
	/** Present when the read was a usable list and is now stored. */
	entry?: StoredModelList
}
const CHANGE_STATUSES = new Set(['modified', 'added', 'deleted', 'renamed', 'untracked', 'binary'])

/** The host's changes answer, checked field by field; null when any part is malformed. */
/** A project-relative path as a place the trash may take: never outside the folder or into `.git`. */
async function trashable(root: string, path: string): Promise<string> {
	const parts = path.split('/')
	if (parts.some((part) => part === '' || part === '..' || part.toLowerCase() === '.git'))
		throw new Error('That path is not inside this project.')
	const real = await realpath(root)
	const target = join(real, ...parts)
	const parent = await realpath(dirname(target))
	if (parent !== real && !parent.startsWith(real + sep))
		throw new Error('That path is not inside this project.')
	return join(parent, basename(target))
}

export function checkedProjectChanges(value: unknown): ProjectChangesView | null {
	const raw = value as { files?: unknown; truncated?: unknown } | null
	if (
		!raw ||
		typeof raw !== 'object' ||
		!Array.isArray(raw.files) ||
		typeof raw.truncated !== 'boolean'
	)
		return null
	if (raw.files.length > 2_000) return null
	const pathOk = (path: unknown): path is string =>
		typeof path === 'string' &&
		path.length > 0 &&
		path.length <= 1_024 &&
		withoutControls(path) === path
	const count = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	const files: ProjectChangeFile[] = []
	for (const entry of raw.files as Record<string, unknown>[]) {
		if (
			!entry ||
			typeof entry !== 'object' ||
			!pathOk(entry.path) ||
			typeof entry.status !== 'string' ||
			!CHANGE_STATUSES.has(entry.status) ||
			!count(entry.added) ||
			!count(entry.removed) ||
			(entry.oldPath !== undefined && !pathOk(entry.oldPath))
		)
			return null
		files.push({
			path: entry.path,
			status: entry.status as ProjectChangeFile['status'],
			added: entry.added,
			removed: entry.removed,
			...(entry.oldPath === undefined ? {} : { oldPath: entry.oldPath as string }),
		})
	}
	return { files, truncated: raw.truncated }
}

/** One control-character filter for titles and git strings: C0, DEL and C1. */
/** A provider status answer that lists no provider at all. */
/** The host's branch and pull request, with nothing in it the window cannot vouch for. */
function readBranchPr(value: unknown): ProjectBranchView | null {
	const answer = (value ?? {}) as {
		pr?: unknown
		branch?: unknown
		unread?: unknown
		detached?: unknown
	}
	const branch =
		typeof answer.branch === 'string' && answer.branch.length <= 255
			? withoutControls(answer.branch)
			: ''
	const pr = readPr(answer.pr)
	const detached = !branch && answer.detached === true
	if (!branch && !pr && !detached) return null
	return {
		...(detached ? { detached: true as const } : {}),
		...(branch ? { branch } : {}),
		...(pr ? { pr } : {}),
		...(answer.unread === true ? { unread: true as const } : {}),
	}
}

function readPr(value: unknown): ProjectPrView | undefined {
	if (!value || typeof value !== 'object') return undefined
	const { number, url, review, checks, conflicting } = value as Record<string, unknown>
	if (
		typeof number !== 'number' ||
		!Number.isSafeInteger(number) ||
		number <= 0 ||
		typeof url !== 'string' ||
		url.length > 2048 ||
		!/^https:\/\/[^\s]+$/.test(url) ||
		typeof review !== 'string' ||
		!['approved', 'changes', 'pending', 'merged', 'draft'].includes(review)
	)
		return undefined
	const known = ['none', 'pending', 'passing', 'failing', 'outdated'].find(
		(word) => word === checks,
	)
	return {
		number,
		url,
		review: review as ProjectPrView['review'],
		...(known ? { checks: known as NonNullable<ProjectPrView['checks']> } : {}),
		...(conflicting === true ? { conflicting: true as const } : {}),
	}
}

/** A service seen to go, and whether asking about it showed the engine can reach it after all. */
type GoneProvider = { row: NonNullable<ProviderView['dropped']>[number]; found?: true }

/** A missing service by what is known of its last listed row. */
function goneRow(row: ProviderView['available'][number]): GoneProvider['row'] {
	return {
		id: row.id,
		label: row.label,
		...(row.via ? { via: row.via } : {}),
		// The keyless free models of an older engine were removed.
		...(row.anonymous === true ? { freeRemoved: true as const } : {}),
	}
}

function isEmptyProviderList(value: unknown): boolean {
	const available = (value as { available?: unknown } | null)?.available
	return Array.isArray(available) && available.length === 0
}

/** Where the engine's history cuts a message. */
const WORKTREE_UNSUPPORTED =
	'Update Namzu to a version that can work in this conversation’s worktree.'
const WORKTREE_MAKING = 'The worktree is still being made.'
/**
 * Making or restoring a worktree checks out files, runs the repository's hooks and its setup
 * command, which the engine stops after ten minutes.
 */
const WORKTREE_TIMEOUT_MS = 15 * 60_000
function readWorktreeRequest(value: unknown): { baseBranch?: string } {
	if (
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value) ||
		Object.keys(value).some((key) => key !== 'baseBranch')
	)
		throw new Error('Invalid worktree request.')
	const { baseBranch } = value as { baseBranch?: unknown }
	if (baseBranch === undefined) return {}
	if (typeof baseBranch !== 'string' || !baseBranch || baseBranch.length > 255)
		throw new Error('Invalid worktree request.')
	return { baseBranch }
}
function readWorktreeAnswer(value: unknown): ConversationCheckout {
	const checkout = readCheckout(value)
	if (!checkout) throw new Error('Namzu returned an unreadable worktree.')
	return checkout
}
/** What a window is told of a conversation's worktree. */
function worktreeFact(checkout: ConversationCheckout): NonNullable<ConversationView['worktree']> {
	return {
		name: checkout.label,
		path: checkout.path,
		folder: checkout.folder,
		branch: checkout.branch,
		...(checkout.baseBranch ? { baseBranch: checkout.baseBranch } : {}),
		...(checkoutPresent(checkout) ? {} : { missing: true as const }),
	}
}
/** A push waits for its pre-push hook; the engine stops it after this long. */
const PUSH_TIMEOUT_MS = 11 * 60_000
/** Writing the title and description and asking `gh` come after the push. */
const PR_CREATE_TIMEOUT_MS = 3 * 60_000
const PR_PREVIEW_TIMEOUT_MS = 60_000
/** Why a write on the folder's files or branch is refused while a reply is being written there. */
const BUSY_FOLDER =
	'A reply is being written in this folder, here or in a terminal. Wait for it to finish, or stop it.'
const HISTORY_TEXT_LIMIT = 32_000

/**
 * The id the engine's log holds for a saved message. A message copied from another conversation has
 * none; the history names it by its place and words instead.
 */
function loggedId(row: ChatMessage): string | undefined {
	return row.messageId?.startsWith('summary:') ? undefined : row.messageId
}

/** The history shows a sent message's files as lines after its words. */
function matchesSavedPrompt(prompt: ChatMessage, row: ChatMessage): boolean {
	// A very long saved message is sent only from its start, which either side may hold.
	const same = (text: string) =>
		prompt.text === text ||
		((row.clipped || prompt.clipped) &&
			(prompt.text.startsWith(text) || text.startsWith(prompt.text)))
	if (same(row.text)) return true
	// An engine that does not mark a cut message still sends only its start.
	if (prompt.text.length >= HISTORY_TEXT_LIMIT && row.text.startsWith(prompt.text)) return true
	if (!prompt.attachments?.length) return false
	const typed = splitAttachmentWrapper(row.text, 'fork').text
	return (
		same(typed) ||
		// Documents are named by a line of their own after the words.
		attachedDocuments(typed).text.trim() === prompt.text.trim()
	)
}

function withoutControls(value: string): string {
	return Array.from(value)
		.filter((character) => {
			const code = character.codePointAt(0) as number
			return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0)
		})
		.join('')
}
function withoutPin(view: ConversationView): ConversationView {
	const { pinned: _pinned, ...rest } = view
	return rest
}
/** Each project returns at most this many conversations for one search. */
const CONVERSATION_SEARCH_LIMIT = 20

const MCP_ORIGINS = ['your-config', 'this-project', 'project-file', 'plugin']
const MCP_STATES = ['connected', 'waiting', 'failed', 'idle', 'needs-setup']

function readSearchHits(value: unknown, projectId: string): ConversationSearchHit[] {
	const hits = (value as { hits?: unknown } | null)?.hits
	if (!Array.isArray(hits)) return []
	const out: ConversationSearchHit[] = []
	for (const hit of hits.slice(0, CONVERSATION_SEARCH_LIMIT)) {
		const { sessionId, excerpt, archived, title, updatedAt, findable } = (hit ?? {}) as Record<
			string,
			unknown
		>
		if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) continue
		if (typeof excerpt !== 'string') continue
		const name = typeof title === 'string' ? withoutControls(title).trim().slice(0, 240) : ''
		out.push({
			conversationId: sessionId,
			excerpt: withoutControls(excerpt).slice(0, 240),
			...(name ? { title: name } : {}),
			...(typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt))
				? { updatedAt }
				: {}),
			...(typeof findable === 'boolean' ? { findable } : {}),
			...(typeof archived === 'boolean' ? { projectId, archived } : {}),
		})
	}
	return out
}

/** The person's own connectors as an answer to a read or a change, with what the engine can do. */
function userServersView(client: RuntimeClient, answer: unknown): UserMcpServersView {
	const view = readUserMcpServersView(answer)
	return client.supportsMcpSwitch() ? { ...view, switchSupported: true } : view
}

function readTestOutcome(value: unknown): McpServersView['tested'] {
	const { state, reason } = (value ?? {}) as { state?: unknown; reason?: unknown }
	if (state !== 'connected' && state !== 'failed') return undefined
	const why = typeof reason === 'string' ? withoutControls(reason).slice(0, 300) : ''
	return { state, ...(why ? { reason: why } : {}) }
}

function readMcpServers(value: unknown): McpServersView | null {
	if (!value || typeof value !== 'object') return null
	const { servers, error } = value as { servers?: unknown; error?: unknown }
	if (!Array.isArray(servers)) return null
	const rows: McpServersView['servers'] = []
	for (const item of servers.slice(0, 200)) {
		const row = (item ?? {}) as Record<string, unknown>
		if (
			typeof row.name !== 'string' ||
			!row.name ||
			row.name.length > 64 ||
			!MCP_ORIGINS.includes(row.origin as string) ||
			!MCP_STATES.includes(row.state as string)
		)
			continue
		const text = (field: unknown, max: number) =>
			typeof field === 'string' && field ? withoutControls(field).slice(0, max) : undefined
		const reason = text(row.reason, 300)
		const detail = text(row.detail, 200)
		const origin = row.origin as McpServersView['servers'][number]['origin']
		const plugin = origin === 'plugin' ? text(row.plugin, 64) : undefined
		const profile = origin === 'your-config' ? text(row.profile, 64) : undefined
		const fingerprint = text(row.fingerprint, 128)
		// Names only: a value the engine should never have sent is not looked for.
		const variables = Array.isArray(row.variables)
			? row.variables
					.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
					.slice(0, 20)
					.map((entry) => withoutControls(entry).slice(0, 64))
			: []
		// Only names of variables: what an approval says the connector will send. Every one of them,
		// however many or long: what is approved is the whole definition.
		const sends =
			origin === 'plugin' && row.state === 'waiting' && Array.isArray(row.sends)
				? row.sends.filter(
						(entry): entry is string =>
							typeof entry === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(entry),
					)
				: []
		rows.push({
			name: row.name,
			...(row.needsAuthorization === true ? { needsAuthorization: true } : {}),
			...(row.hasSignIn === true ? { hasSignIn: true } : {}),
			origin,
			state: row.state as McpServersView['servers'][number]['state'],
			...(reason ? { reason } : {}),
			...(detail ? { detail } : {}),
			...(plugin ? { plugin } : {}),
			...(profile ? { profile } : {}),
			...(fingerprint && row.state === 'waiting' ? { fingerprint } : {}),
			...(variables.length > 0 ? { variables } : {}),
			...(row.off === true ? { off: true } : {}),
			...(row.fixed === true ? { fixed: true } : {}),
			...(sends.length > 0 ? { sends } : {}),
			...(row.everywhere === true ? { everywhere: true } : {}),
		})
	}
	const failed =
		typeof error === 'string' && error ? withoutControls(error).slice(0, 300) : undefined
	return { servers: rows, ...(failed ? { error: failed } : {}) }
}

const HANDOFF_TEXT_KEYS = [
	'reason',
	'tool',
	'cause',
	'origin',
	'profile',
	'loginCommand',
	'tabId',
] as const
/** A handoff the host sent: every field a bounded string, so the card never draws a surprise. */
function validHandoff(value: unknown): value is DesktopTurnHandoff {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const item = value as Record<string, unknown>
	const ids = ['turnId', 'checkpointId'].every(
		(key) =>
			typeof item[key] === 'string' && item[key] !== '' && (item[key] as string).length <= 200,
	)
	return (
		ids &&
		typeof item.reason === 'string' &&
		HANDOFF_TEXT_KEYS.every(
			(key) =>
				item[key] === undefined ||
				(typeof item[key] === 'string' && (item[key] as string).length <= 600),
		) &&
		(item.window === undefined ||
			item.window === 'visible' ||
			item.window === 'none' ||
			item.window === 'pane')
	)
}

/**
 * What the window says when the engine ended a reply as stopped and nobody had asked it to. The app
 * never ends a reply silently: "Stopped." is for a stop the person (or their message, or their voice)
 * made, so a stop nobody made is said to be a failure, with the saved conversation and a way forward.
 */
/** Engines started side by side by a search when none can read another folder. */
const SEARCH_ENGINES_AT_ONCE = 3
const NOT_SENT_UNSAVED =
	'Namzu couldn’t save your message to disk, so it wasn’t sent. Check that the disk has free space, then send it again.'
/** Something else holds the conversation for a moment: an undo, a retry, a reply being started. */
const STILL_BUSY = 'This conversation is still busy. Try again in a moment.'
const STILL_BUSY_KEPT = 'This conversation is still busy. Your message is kept.'
const NOT_QUEUED_UNSAVED =
	'Namzu couldn’t save your message to disk, so it wasn’t queued. It’s still in the box; check that the disk has free space.'
const WAITING_LIST_READ_ONLY =
	'Namzu can’t change the file that holds waiting messages (a newer Namzu wrote it, or it can’t be read or copied), so your message wasn’t queued. It’s still in the box: send it when this reply ends.'
const WAITING_FILE_NOTICES = {
	damaged:
		'Namzu couldn’t read some of your saved waiting messages. The file as it was is kept beside them, ending in “.bad”.',
	unread:
		'Namzu couldn’t open your saved waiting messages, so it isn’t writing over them. Restart Namzu to see them.',
}
const STOPPED_BY_ITSELF_TEXT =
	'Namzu stopped this reply by itself; nothing you did caused it. Your conversation is saved. Try sending it again.'

/** What the model is told when a request for a call could not be put in front of the person. */
const NOT_SHOWN_FEEDBACK =
	"[Tool call not completed: the approval request for this call could not be shown, so the call did not run. Nobody refused it, so this is not the user's decision. Ask again if the action is still needed.]"

/** After this many starts in a row that ended at once, the background host is not started again for a while. */
export const HOST_RETRY_LIMIT = 3
export const HOST_RETRY_PAUSE_MS = 5 * 60_000
/** The single answer once the limit is reached: what happened and what to do next. */
export function hostUnavailableText(reason: string): string {
	return `Namzu's engine keeps closing right after it starts${reason ? ` (${reason})` : ''}. Open the log folder, update Namzu or reinstall it.`
}

/** What a person is told when a project's folder keeps its name. */
const FOLDER_KEPT_BUSY = 'The folder keeps its name until work in this project finishes.'
const FOLDER_KEPT_HELD = 'The folder keeps its name because something is using it.'
const FOLDER_KEPT_SCHEDULED =
	'The folder keeps its name because a scheduled task works in it. Change the task first.'

/** A step found a reason to leave the folder's name alone; not a failure of the rename. */
function foldPath(path: string): string {
	return process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path
}
function withinFolder(path: string, folder: string): boolean {
	const a = foldPath(path)
	const b = foldPath(folder)
	return a === b || a.startsWith(`${b}${sep}`)
}

class FolderKept extends Error {
	constructor(readonly note: string) {
		super(note)
	}
}

/** What the engine says the renewed lease holds, or nothing where any part of it cannot be read. */
function liveHeld(value: unknown): { held: LiveHeld } | undefined {
	if (!value || typeof value !== 'object') return
	const { keys, button, lost } = value as Record<string, unknown>
	if (typeof keys !== 'number' || !Number.isSafeInteger(keys) || keys < 0) return
	if (typeof button !== 'boolean') return
	return { held: { keys, button, ...(typeof lost === 'string' ? { lost } : {}) } }
}

/** What the engine says the person's keys were seen as, or nothing where it does not say all of it. */
function personKeys(value: unknown): { keys: PersonKeys } | undefined {
	if (!value || typeof value !== 'object') return
	const read = value as Record<string, unknown>
	const count = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	const listener = KEY_LISTENERS.find((word) => word === read.listener)
	const { foreign, unmarked, unseen, sinceOwnMs } = read
	if (!listener || !count(foreign) || !count(unmarked) || !count(unseen)) return
	return {
		keys: {
			listener,
			foreign,
			unmarked,
			unseen,
			...(count(sinceOwnMs) ? { sinceOwnMs } : {}),
		},
	}
}

/** The keys the session sent, as the engine tells of them. */
function keysSent(value: unknown): { sent: readonly KeySent[] } | undefined {
	if (!Array.isArray(value)) return
	const sent = value.flatMap((one: unknown) => {
		const read = (one ?? {}) as Record<string, unknown>
		const kind = KEY_KINDS.find((word) => word === read.kind)
		return kind ? [{ kind }] : []
	})
	return sent.length ? { sent } : undefined
}

/** The person's input as the engine reports it, or nothing where any part of it cannot be read. */
function personActivity(value: unknown): PersonActivity | undefined {
	if (!value || typeof value !== 'object') return
	const { actions, ageMs, acting, scopes, held, keys, sent } = value as Record<string, unknown>
	const count = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	if (!count(actions) || !count(ageMs) || typeof acting !== 'boolean') return
	const read = (scope: string) => {
		const kind = (scopes as Record<string, unknown> | undefined)?.[scope]
		const { count: seen, ageMs: age } = (kind ?? {}) as Record<string, unknown>
		return count(seen) && count(age) ? { count: seen, ageMs: age } : undefined
	}
	const kinds = PERSON_SCOPES.flatMap((scope) => {
		const kind = read(scope)
		return kind ? [[scope, kind] as const] : []
	})
	const wheel = read('wheel')
	const press = read('press')
	return {
		actions,
		ageMs,
		acting,
		...(liveHeld(held) ?? {}),
		// An engine that does not tell them apart, or only partly, says nothing of the kinds.
		...(kinds.length === PERSON_SCOPES.length
			? { scopes: Object.fromEntries(kinds) as PersonActivity['scopes'] }
			: {}),
		...(wheel ? { wheel } : {}),
		...(press ? { press } : {}),
		...(personKeys(keys) ?? {}),
		...(keysSent(sent) ?? {}),
	}
}

const BACKGROUND_RUNS_FAILED =
	'Background runs could not be turned on. Tasks still run while Namzu is open.'

/** No answer in time: the request may have been taken, or may still be. */
const unanswered = (error: unknown): boolean =>
	error instanceof EngineSlowError || error instanceof EngineNotAnsweringError

/** What the engine is given of the service's own memory: what this app holds, and an empty one for
 * where what it holds is another sign-in's. */
export interface ScreenMemoryRequest {
	readonly owner?: string
	readonly offer: MemoryOffer
	readonly fresh: MemoryOffer
}

export interface ScreenVoiceAnswer {
	readonly id: string
	readonly sdp: string
	readonly terminalDraft?: true
	readonly account?: string
	/** Which of the two the session was offered; `unsupported` where the service takes neither. */
	readonly memory?: 'offered' | 'fresh' | 'unsupported'
	/** The sign-in the session is of, as an opaque mark. */
	readonly owner?: string
	/** How long the session's context is, and whether it had to be shortened to fit. */
	readonly context?: { readonly bytes?: number; readonly trimmed?: true; readonly over?: true }
}

function contextSize(value: unknown): NonNullable<ScreenVoiceAnswer['context']> {
	if (!value || typeof value !== 'object') return {}
	const bytes = 'bytes' in value ? value.bytes : undefined
	return {
		...(typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 ? { bytes } : {}),
		...('trimmed' in value && value.trimmed === true ? { trimmed: true as const } : {}),
		...('over' in value && value.over === true ? { over: true as const } : {}),
	}
}

/**
 * A read of a row from the last run whose journal is gone: its tab is about to close, so the refusal
 * is an answer to give and not a fault to log.
 */
function goneRowRead(session: Conversation | undefined, error: unknown): unknown {
	return session?.restorePending &&
		error instanceof Error &&
		error.message.includes('does not belong to this project')
		? new ExpectedHostAnswer(error.message)
		: error
}

/** What a sleeping engine last told, with nothing running: its jobs went with it. */
function atRest(view: DevServersView): DevServersView {
	return {
		servers: view.servers.map(({ name, port, url, external, attempt }) => ({
			name,
			port,
			url,
			state: 'stopped',
			// Still the attempt it was: what the person put away is known by it.
			attempt,
			...(external ? { external } : {}),
		})),
		jobs: [],
	}
}

/** What the engine answers of a saved conversation, as far as it is drawn. */
interface SavedHistory {
	messages: ChatMessage[]
	partial: boolean
	start?: number
	work?: HistoryWorkSnapshot
	usage?: unknown
	worktree?: unknown
}
/** One read of a conversation's log: its newest turns, where they are told first, and all of it. */
interface LogRead {
	client: RuntimeClient
	runtimeId: string
	/** By another engine than the conversation's own, which may not be able to tell it. */
	borrowed: boolean
	recent: Promise<unknown>
	whole: Promise<unknown>
}
/** The saved conversation in place of what stood in `thread`. */
const restoredThread = (thread: ThreadState, history: SavedHistory): ThreadState => ({
	...seedStoredUsage(restoreHistoryWork(thread, history.messages, history.work), history.usage),
	partial: history.partial,
	historyStart: history.start,
})
export class Operator {
	private readonly communication: PalCommunicationManager
	private communicationScope(sessionId: string, palId: string) {
		const session = this.session(sessionId)
		const project = this.project(session.view.projectId)
		const client = project.client
		const runtimeSessionId = session.runtimeSessionId
		const revision = this.palRecords.get(palId)?.revision
		const assertCurrent = () => {
			this.assertPalAvailable(palId)
			if (this.changingPals.has(palId))
				throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
			if (
				this.closing ||
				this.conversations.get(sessionId) !== session ||
				session.view.palId !== palId ||
				project.view.palId !== palId ||
				this.projects.get(project.view.id) !== project ||
				project.view.status !== 'ready' ||
				project.client !== client ||
				session.client !== client ||
				session.runtimeSessionId !== runtimeSessionId ||
				this.palRecords.get(palId)?.revision !== revision
			)
				throw new ExpectedHostAnswer('This Pal conversation changed. Open Communication again.')
		}
		assertCurrent()
		return { client, runtimeSessionId, assertCurrent }
	}
	palCommunication(sessionId: string, palId: string) {
		return this.communication.read(sessionId, palId)
	}
	/**
	 * The renderer asks as soon as it shows a Pal conversation, which can be before main has finished
	 * opening it (or after it closed). Nothing has been sent from a conversation that is not open, so
	 * the answer is an empty inbox, not an error that the handler would log; the renderer asks again
	 * when a turn starts or ends.
	 */
	async palInbox(sessionId: string, palId: string) {
		if (typeof sessionId === 'string' && !this.conversations.has(sessionId)) return []
		return this.communication.inbox(sessionId, palId)
	}
	updatePalPermission(sessionId: string, palId: string, change: PalPermissionChange) {
		return this.changePalCommunication(palId, () =>
			this.communication.updatePermission(sessionId, palId, change),
		)
	}
	createPalSubscription(sessionId: string, palId: string, input: PalSubscriptionCreate) {
		return this.changePalCommunication(palId, () =>
			this.communication.createSubscription(sessionId, palId, input),
		)
	}
	disablePalSubscription(sessionId: string, palId: string, input: PalSubscriptionDisable) {
		return this.changePalCommunication(palId, () =>
			this.communication.disableSubscription(sessionId, palId, input),
		)
	}
	private async changePalCommunication<T>(palId: string, change: () => Promise<T>): Promise<T> {
		this.assertPalAvailable(palId)
		if (this.changingPals.has(palId) || this.changingPalCommunication.has(palId))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPalCommunication.add(palId)
		try {
			return await change()
		} finally {
			this.changingPalCommunication.delete(palId)
		}
	}
	private closing = false
	private registryClient?: RuntimeClient
	private registryStarting?: Promise<RuntimeClient>
	/** An app-wide engine whose connection closed and whose process is not yet known to have ended. */
	private registryEnding?: RuntimeClient
	/** Starts of the background host that failed one after another; see `HOST_RETRY_LIMIT`. */
	private registryFailures: { count: number; at: number; reason: string } = {
		count: 0,
		at: 0,
		reason: '',
	}
	private chatStarting?: Promise<ProjectView>
	/** Retain shutdown authority even when a disconnected client leaves its UI slot. */
	private readonly ownedClients = new Set<RuntimeClient>()
	/** Stops forwarding the Browser pane's events to the engines. */
	private readonly stopPaneEvents?: () => void
	private readonly palRecords = new Map<string, PalView>()
	private readonly computerAuthorityEpochs = new Map<string, number>()
	/** The person's use of the computer from the last Escape reading of each live screen, until taken. */
	private readonly livePeople = new Map<string, PersonActivity>()
	private readonly operatorComputers = new Map<string, string>()
	private readonly computerViewers = new Map<
		string,
		{ palId: string; client: RuntimeClient; onClosed: () => void }
	>()
	/** The files a conversation still holds for the last edit it ran, so a later one can drop them. */
	private readonly editFiles = new Map<string, string[]>()
	/** Conversations handing over an edit made where the message stands. */
	private readonly editingInPlace = new Set<string>()
	private readonly changingPals = new Set<string>()
	private readonly changingPalCommunication = new Set<string>()
	private readonly deletedPals = new Map<string, number>()
	private readonly deletingPals = new Map<
		string,
		{ expectedRevision: number; projectIds: string[]; sessionIds: string[] }
	>()
	private readonly openingPals = new Map<string, number>()
	private readonly startingPalComputers = new Set<string>()
	private readonly startingPalConversations = new Map<string, number>()
	private readonly archivingConversations = new Set<string>()
	private readonly pendingConversationRemovals = new Set<string>()
	private readonly removedConversations = new Map<string, boolean>()
	/**
	 * `respectGitignore` as the engine holds it. Asked at each listing and kept a few seconds, so a
	 * change in Settings reaches the next listing without a request per folder. Any failure keeps
	 * the safe answer: ignored files stay hidden.
	 */
	private respectGitignoreCache: { at: number; value: Promise<boolean> } | undefined
	private respectGitignore(): Promise<boolean> {
		const now = Date.now()
		if (this.respectGitignoreCache && now - this.respectGitignoreCache.at < 3_000)
			return this.respectGitignoreCache.value
		const value = (async () => {
			try {
				const view = readConfigSettingsView(
					await (await this.providerHost()).request('namzu/config/get'),
				)
				const state = view.settings.find((entry) => entry.path === 'respectGitignore')
				const effective = state?.effective ?? (state?.set ? state.value : undefined)
				return effective !== false
			} catch {
				return true
			}
		})()
		this.respectGitignoreCache = { at: now, value }
		return value
	}
	private readonly projectFiles = new ProjectFiles({
		respectGitignore: () => this.respectGitignore(),
	})
	private readonly conversationTitles = new Map<string, string>()
	/** Archived rows last shown per project, so a restore knows which project owns the id. */
	private readonly archivedDrafts = new Map<string, SavedArchivedDraft>()
	private readonly archivedOwners = new Map<string, string>()
	/** Titles the person chose, and those a reply chose for them, which are not theirs. */
	private readonly personNamed = new Set<string>()
	/** By conversation, the title a reply gave it. */
	private readonly assistantNamed = new Map<string, string>()
	/** Conversations that asked to be archived themselves, once their reply has ended. */
	private readonly selfArchive = new Set<string>()
	/** Such an archive on its way: it can still be asking after a project's threads. */
	private readonly selfArchiving = new Set<string>()
	/** Password boxes waiting for the person; see `secret-prompts.ts`. */
	private readonly secrets = new SecretPrompts((event) => this.emit(event))
	private readonly recentSearchRows = new Map<string, ConversationView>()
	/**
	 * Conversations a scheduled run made, as the engine marks them. Only what a window is handed
	 * carries the mark: the saved file is shared with older versions, which refuse an unknown field.
	 */
	private readonly scheduledSessions = new Set<string>()
	/** Conversations an engine has listed: each has a log, whatever this run saw sent in it. */
	private readonly listedConversations = new Set<string>()
	private readonly projects = new Map<string, Project>()
	/** Projects the person removed in this run: a window may still ask about one as it goes. */
	private readonly removedProjects = new Set<string>()
	private readonly removingProjects = new Set<string>()
	private readonly projectStarting = new Map<string, Promise<ProjectView>>()
	/** Folders a rename just moved: their next connection trusts them, as the creation did. */
	private readonly trustOnConnect = new Map<string, FolderFingerprint | undefined>()
	/** Folder names a rename is moving a folder to right now (case folded where folders ignore case). */
	private readonly renamingTargets = new Set<string>()
	private readonly conversations = new Map<string, Conversation>()
	/** Conversations that work in a worktree of their own. */
	private readonly checkouts: ConversationCheckoutStore
	/** Conversations whose worktree is being made before their first message. */
	private readonly makingWorktree = new Set<string>()
	/**
	 * Worktree requests the engines have not answered. Making and restoring one runs the project's
	 * setup command inside the request, which a restart would cut off.
	 */
	private worktreeWork = 0
	/** Failed setup commands of new worktrees, until shown: `unsent` still holds one message back. */
	private readonly setupFailures = new Map<string, { details: string; unsent: boolean }>()
	/** The person's commands not yet handed to the engine, and whether a Stop came for each. */
	private readonly shellStarts = new Map<string, { stopped: boolean }>()
	/** Conversations whose window was already told that their worktree is gone. */
	private readonly saidGone = new Set<string>()
	/** By conversation, a first message whose files were renamed to the worktree's before it went. */
	private readonly movedWords = new Map<string, { sent: string; written: string }>()
	/** Conversations just moved into a worktree, whose next message was begun before the move. */
	private readonly movedDrafts = new Set<string>()
	/** By conversation, the worktree a spoken first message is to get. */
	private readonly spokenWorktrees = new Map<string, { baseBranch?: string }>()
	private readonly projectDrafts = new Map<
		string,
		{ draft: string; draftSettings?: DraftSettings }
	>()
	private readonly attachmentFiles = new Map<string, OwnedAttachment>()
	/** The last message the engine took from each conversation, with its files. Memory only. */
	private readonly lastSent = new Map<
		string,
		{ messageId: string; files: OwnedAttachment[]; pasted?: PendingMessage['pasted'] }
	>()
	private readonly attachmentPreviews = new AttachmentPreviewBudget()
	private readonly changingPlugins = new Set<string>()
	/** Conversations closing a paused turn: the one admission that may put its message back. */
	private readonly continuing = new Set<string>()
	/** Conversations a message is being taken back from: a second Stop only stops. */
	private readonly takingBack = new Set<string>()
	private readonly backgroundWork: BackgroundWorkStatusTracker
	/** Both files of saved state are written through this, so they land in the order asked. */
	private readonly writes = new WriteQueue()
	private readonly desktopStore?: DesktopConversationStore
	private readonly waitingMessages?: WaitingMessageStore
	private waitingWriteFailed = false
	readonly modelMemory: ModelMemoryStore
	private readonly modelLists?: ModelListStore
	private readonly modelReads = new Map<string, Promise<ModelRead>>()
	/** Keys read from the CLI in this app run, so a stored list is revalidated once per launch. */
	private readonly modelsRevalidated = new Set<string>()
	/** Keys whose list the CLI contradicted; the next read refreshes them regardless of age. */
	private readonly modelsStale = new Set<string>()
	/** When a failed background read may be tried again, per key. */
	private readonly modelsRetryAt = new Map<string, number>()
	private savedDesktop?: DesktopConversationSnapshot
	/** The model last picked per engine; a new conversation of that engine starts from it. */
	private readonly lastModels = new Map<string, SavedLastModel>()
	/** Pals with a message from the person they have not opened; survives a restart. */
	private readonly unreadPals = new Set<string>()
	/** Conversations whose turn ended while no window showed them; main alone decides this. */
	private readonly unreadConversations: ConversationUnread
	/** Which Recents filter the person chose; survives a restart. */
	private recentsFilter: SidebarFilter = 'all'
	private recentsView: SidebarView = DEFAULT_SIDEBAR_VIEW
	/** Sidebar sections the person folded away; survives a restart. */
	private readonly collapsedSections = new Set<SidebarSectionId>()
	constructor(
		private readonly command: RuntimeCommand,
		private readonly publish: (event: DesktopEvent) => void,
		private readonly registryDirectory?: string,
		private readonly diagnostics?: DesktopDiagnosticSink,
		private readonly streamProxy?: Pick<PalStreamProxy, 'onClosed' | 'open' | 'close'>,
		private readonly openIn?: Pick<OpenIn, 'editors' | 'open'>,
		private readonly folderGuard?: FolderTrustGuard,
		private readonly options: {
			/** The Project settings pages Environment, Usage and Advanced: pause, computer, folders, tokens. */
			environment?: ProjectEnvironmentHooks
			screenTaskFullAccess?: () => boolean
			/** The person's own instructions for a commit message that is written for them. */
			commitInstructions?: () => string
			previewApplicationIcon?: (id: string, point: { x: number; y: number }) => Promise<boolean>
			autoReconnect?: boolean
			/** Whether a terminal tab of the project is open: its shell lives in the engine, so the engine stays awake. */
			terminalsOpen?: (projectId: string) => boolean
			/** Whether a pull request of this project is being watched. */
			prWatched?: (projectId: string) => boolean
			/** Whether a used terminal is running, in one project or anywhere: its engine is not restarted. */
			terminalsInUse?: (projectId?: string) => boolean
			/**
			 * The projects where an engine's own command line is writing just now; `folder` is set for
			 * one that writes in a conversation's worktree instead of the project folder.
			 */
			terminalsWorking?: () => readonly { projectId: string; folder?: string }[]
			/** A worktree is about to be put back: terminals still in the removed one hear of it first. */
			checkTerminalFolders?: () => void
			/** Whether any window is open to show a password box in. Absent means one is. */
			windowOpen?: () => boolean
			/** A conversation was archived at a reply's request: the host lets go of what it kept. */
			conversationArchived?: (sessionId: string) => void
			/** A conversation was archived under another id: the host moves what it keeps by id. */
			conversationReplaced?: (from: string, to: string) => void
			/** The screen of the shell tab the person last had in front, for the engine to read. */
			readShellTab?: (input: {
				projectId: string
				folder?: string
				tabId?: string
			}) => Promise<ShellTabReading>
			/** Ends the terminal tabs started in a worktree that is about to be removed. */
			closeTerminalsIn?: (folder: string, conversationId: string) => Promise<void>
			/** Whether a terminal tab is still running in `folder` or below it. */
			terminalOpenIn?: (folder: string) => boolean
			/** The terminals of one conversation become another's, which works in the same folder. */
			handTerminals?: (from: string, to: string) => void
			/** The number of threads at work in some project changed. */
			threadWorkChanged?: () => void
			/** A chat was saved for the first time, or one is no longer saved: the project list changed. */
			savedChatsChanged?: () => void
			/** Scheduled runs at work now; they run in their own processes, so no conversation has them. */
			scheduledRunsWorking?: () => number
			/** Where the lines about threads are kept; absent, they last as long as the app. */
			threadNews?: ThreadNewsStore
			/** Where the person's marks on threads are kept; absent, they last as long as the app. */
			threadMarks?: ThreadMarkStore
			/** When idle engines sleep; absent: 15 minutes, six engines or one per 3 GiB of memory. */
			engineSleep?: Partial<SleepPolicy> & { now?: () => number; underPressure?: () => boolean }
			newConversationModel?: (projectId?: string) => DesktopSettings['newConversationModel']
			/** The permission mode last picked for this project, which its new conversations start in. */
			projectPermissionMode?: (projectId: string) => ProjectPermissionMode | undefined
			projectNames?: ProjectNameStore
			/**
			 * The project records: a project with no folder of its own is the one whose work folder
			 * is the files area the record names, and its id is the record's, so it keeps it.
			 */
			projectRecords?: {
				folderlessAt(path: string): { id: string; kind?: 'folder' | 'project' } | undefined
			}
			/**
			 * Lets renaming a project rename its folder too, for a folder Namzu made. Absent: a
			 * rename changes the shown name only.
			 */
			projectFolders?: ProjectFolderMover
			/** The folders a project carries besides its own; the engine is told them for new conversations. */
			extraFolders?: (path: string) => string[]
			/** The folder a card may offer the project for paths a request reaches outside it. */
			folderOffer?: (projectId: string, paths: readonly string[]) => string | undefined
			/** `NAMZU_HOME`: where a conversation with no project keeps its own folder. */
			namzuHome?: () => string
			/**
			 * The folder, out of the ones the project was given, a conversation's next prompt is told
			 * to work in: the one it already has, or the one marked Default.
			 */
			conversationFolders?: {
				forPrompt(projectId: string, sessionId: string, first: boolean): string | undefined
				/** The conversation is gone for good: its folder is not kept any longer. */
				forget?(projectId: string, sessionId: string): void
			}
			/**
			 * What the project's settings say about its conversations: the brief the model reads and
			 * the model and effort of the agents a conversation starts. The engine is told them
			 * whenever a project connects, changes them, or starts a conversation.
			 */
			projectContext?: (projectId: string) => {
				brief?: string
				helper?: { model: string; effort?: string }
				/** False when the project asked threads not to continue by themselves after a limit lifts. */
				autoContinue?: boolean
			}
			/** The conversations some open window is showing right now. */
			viewedConversations?: () => ReadonlySet<string>
			/**
			 * What the start of the app-wide engine waits for, when it has to: at a start, the
			 * conversation on screen. Whatever asks that engine meanwhile is answered once it is up.
			 */
			settingsEngineAfter?: () => Promise<void> | undefined
			/** A reply of a conversation has ended. */
			turnEnded?: (sessionId: string) => void
			/** The conversations some window has in front, hidden and minimized windows included. */
			conversationsOpen?: () => ReadonlySet<string>
			openConversationTabs?: () => ReadonlySet<string>
			/** The conversations that need the person changed; called with every one that does. */
			attentionChanged?: (
				ids: string[],
				/** The same ids split by what is waiting: an approval or a question. */
				byKind: { permission: string[]; question: string[] },
			) => void
			/**
			 * Names of this application's own windows, as the engine reports an application. The agent
			 * is never allowed into them, so it cannot answer its own questions.
			 */
			ownAppNames?: () => readonly string[]
			/** The applications the person chose "Always allow" for. */
			allowedApps?: ComputerAllowedApps
			/** The sites "Always allow" was chosen for on a site question. */
			allowedSites?: BrowserAllowedSites
			/** Told when a site is taken back, so a page read under it is let go. */
			forgetReadPages?: (origin: string) => void
			/** A smaller copy of a picture, or undefined to keep it as it is; the app supplies the decoder. */
			shrinkPicture?: (
				bytes: Buffer,
				mediaType: string,
				longEdge: number,
			) => { mediaType: string; data: Buffer } | undefined
			/** Saves preferences the agent changed with the person's yes; the engine has checked, the caller checks again. */
			applyPreferences?: (patch: Partial<DesktopSettings>) => void
			/**
			 * A conversation needs the main window and the pill cannot answer it: bring the window
			 * forward once if it is covered. `question` is a turn that ended asking something.
			 */
			needsMainWindow?: (reason: 'approval' | 'question', sessionId: string) => void
			/**
			 * The agent's browser in the Browser pane: the relay that owns the tabs, and whether the
			 * setting still leaves the agent's browser work to it (read at every request).
			 */
			agentPane?: { relay: AgentPaneRelayLike; allowed: () => boolean }
			/**
			 * What the system notifications need to know. Facts only (a conversation id, how a turn
			 * ended); never a message, a file or a command.
			 */
			/**
			 * Background runs of scheduled tasks: whether the person has left them on (the default), and a
			 * way to remember that they turned them off or on themselves.
			 */
			scheduleBackground?: {
				/** The person has not turned background runs off. */
				wanted: () => boolean
				/** They have been asked, or chose with the switch. */
				asked: () => boolean
				remember: (on: boolean) => void
			}
			/** Keeps which pull request each conversation is linked to, for its sidebar row. */
			pullRequests?: {
				link(conversationId: string, url: string): void
				listed(rows: { id: string; url: string }[]): void
				/** Conversations that are gone for good, or left with their project. */
				forget(ids: string[]): void
				/** A conversation that got a new id keeps its link. */
				move(from: string, to: string): void
			}
			notices?: {
				/** Every conversation waiting on the person, Pals included, split by an approval or a question. */
				needsYou(permission: string[], question: string[], threads: string[]): void
				turnStarted(id: string): void
				turnEnded(
					id: string,
					outcome: 'finished' | 'failed' | 'other',
					pal: boolean,
					reply?: string,
				): void
			}
		} = {},
	) {
		this.unreadConversations = new ConversationUnread()
		this.checkouts = new ConversationCheckoutStore(
			registryDirectory ? join(registryDirectory, 'conversation-checkouts.json') : undefined,
			(error) => diagnostics?.record('ipc_failed', { operation: 'worktrees', error }),
		)
		this.backgroundWork = new BackgroundWorkStatusTracker((event) => this.publish(event))
		this.communication = new PalCommunicationManager(
			this.communicationScope.bind(this),
			diagnostics,
		)
		streamProxy?.onClosed((id) => this.closePalComputerStream(id))
		this.stopPaneEvents = options.agentPane?.relay.onEvent((event) => this.sayPaneEvent(event))
		this.modelMemory = new ModelMemoryStore(registryDirectory, (error) =>
			diagnostics?.record('ipc_failed', { operation: 'modelMemory', error }),
		)
		if (registryDirectory) {
			this.modelLists = new ModelListStore(registryDirectory, {
				onError: (error) => diagnostics?.record('ipc_failed', { operation: 'models', error }),
			})
			this.desktopStore = new DesktopConversationStore(registryDirectory, this.writes)
			this.waitingMessages = new WaitingMessageStore(
				registryDirectory,
				(error, trouble) => {
					this.diagnostics?.record('ipc_failed', { operation: 'saveDraft', error })
					if (!trouble) {
						if (this.waitingWriteFailed) return
						this.waitingWriteFailed = true
					}
					// Said after start-up too: the window may not be listening yet.
					setTimeout(() => {
						if (!this.closing)
							this.emit({
								kind: 'home-notice',
								text: trouble
									? WAITING_FILE_NOTICES[trouble]
									: 'Namzu couldn’t save your waiting messages. They stay here until you quit; check that the disk has free space.',
							})
					}, 0).unref?.()
				},
				this.writes,
			)
			this.unreadConversations = new ConversationUnread(readUnreadFile(registryDirectory))
			try {
				this.savedDesktop = this.desktopStore.read()
				this.draftsOnDisk = this.savedDesktop
				for (const [id, title] of Object.entries(this.savedDesktop?.conversationTitles ?? {}))
					this.conversationTitles.set(id, title)
				for (const item of this.savedDesktop?.archivedDrafts ?? [])
					this.archivedDrafts.set(item.sessionId, item)
				for (const item of this.savedDesktop?.projectDrafts ?? [])
					this.projectDrafts.set(item.ownerId, {
						draft: item.draft,
						...(item.draftSettings ? { draftSettings: structuredClone(item.draftSettings) } : {}),
					})
				for (const [engine, item] of Object.entries(this.savedDesktop?.lastModels ?? {}))
					this.lastModels.set(engine, { ...item })
				for (const palId of this.savedDesktop?.unreadPals ?? []) this.unreadPals.add(palId)
				this.recentsFilter = sidebarFilterFrom(this.savedDesktop?.sidebarFilter)
				this.recentsView = sidebarViewFrom(this.savedDesktop?.sidebarView)
				for (const id of this.savedDesktop?.collapsedSections ?? []) this.collapsedSections.add(id)
				for (const item of this.savedDesktop?.attachments ?? [])
					this.attachmentFiles.set(item.view.id, structuredClone(item))
				for (const item of this.waitingMessages.draftPastes())
					this.attachmentFiles.set(item.view.id, item)
			} catch (error) {
				diagnostics?.record('project_restore_failed', { error })
			}
		}
	}
	/**
	 * What keeps an app update from restarting the process right now. A status that is only
	 * unknown or unavailable is not a reason: an engine that cannot report is covered while it runs.
	 */
	updateBlockers(): UpdateBlocker[] {
		const found = new Set<UpdateBlocker>()
		for (const item of this.conversations.values()) {
			if (item.running || item.admitting || item.queue.some(willRun)) found.add('turn-running')
			if (item.permissions.size) found.add('permission-pending')
		}
		for (const status of Object.values(this.backgroundWork.snapshot()))
			if (status.state === 'known' && status.runningCount > 0) found.add('background-work')
		if (this.worktreeWork > 0) found.add('background-work')
		if (this.threadsAtWorkTotal() > 0) found.add('thread-working')
		if ((this.options.scheduledRunsWorking?.() ?? 0) > 0) found.add('scheduled-run-working')
		return [...found]
	}
	/** Each running piece a restart would end: one that begins later has a name of its own. */
	updateWork(): string[] {
		const work: string[] = []
		for (const [id, item] of this.conversations)
			if (item.running || item.admitting || item.queue.some(willRun))
				work.push(`turn:${id}:${item.turn.replies}`)
		for (const job of this.backgroundWork.runningJobs()) work.push(`job:${job}`)
		for (const [id, count] of this.threadWork) {
			if (this.threadsAtWork(id) === 0) continue
			const names = this.threadNames.get(id) ?? []
			for (const name of names) work.push(`thread:${id}:${name}`)
			// An engine that did not answer is taken to have one at work, without saying which.
			if (names.length < count) work.push(`thread:${id}`)
		}
		for (const send of this.threadSends) work.push(`thread-send:${send}`)
		return work
	}
	/**
	 * What keeps a restart nobody asked for away, beside what every restart waits for: words or files
	 * not sent, also in a box that is not on screen, a message still waiting, a model being fetched.
	 */
	get holdsIdleRestart(): boolean {
		return (
			this.decisionDownloads.size > 0 ||
			[...this.conversations.values()].some(
				(item) => !item.computerSession && (item.draft.trim() || item.queue.length > 0),
			) ||
			[...this.projectDrafts.values()].some((item) => item.draft.trim()) ||
			[...this.attachmentFiles.values()].some(
				(item) => item.draft && !this.isComputerSession(item.ownerId),
			)
		)
	}
	/** What this start could not read back from the saved drafts file, if anything. */
	get savedStateProblem(): SavedStateProblem | undefined {
		return this.desktopStore?.problem
	}
	/** The drafts file does not take what is saved now: a newer Namzu's, unopened, or a full disk. */
	private get draftsNotSaved(): boolean {
		return this.desktopStore?.readOnly === true || this.draftWriteFailed
	}
	/** While it does not, the message boxes holding words or files that are not on disk. */
	private unsavedBoxes(): number {
		if (!this.draftsNotSaved) return 0
		const disk = this.draftsOnDisk
		// An archived conversation keeps its words under the same id.
		const kept = new Map([
			...(disk?.archivedDrafts ?? []).map((item) => [item.sessionId, item.draft] as const),
			...(disk?.conversations ?? []).map((item) => [item.view.id, item.draft] as const),
			...(disk?.projectDrafts ?? []).map((item) => [item.ownerId, item.draft] as const),
		])
		const now = new Map([
			...[...this.archivedDrafts].map(([id, item]) => [id, item.draft] as const),
			...[...this.conversations.values()]
				.filter((item) => !item.computerSession)
				.map((item) => [item.view.id, item.draft] as const),
			...[...this.projectDrafts].map(([ownerId, item]) => [ownerId, item.draft] as const),
		])
		return [...now].filter(([id, draft]) => draft.trim() && draft !== kept.get(id)).length
	}
	/** Whether this file of a message box is in the drafts file on disk. */
	private draftFileOnDisk(item: OwnedAttachment): boolean {
		if (!keptInDrafts(item)) return false
		if (!this.draftsNotSaved) return true
		return this.draftsOnDisk?.attachments.some((file) => file.view.id === item.view.id) === true
	}
	/**
	 * A message waits in a conversation the drafts file does not name, and takes no new name: it
	 * may be on disk, and nothing would find it.
	 */
	private get waitingWithoutOwner(): boolean {
		if (!this.draftsNotSaved) return false
		const named = new Set(this.draftsOnDisk?.conversations.map((item) => item.view.id))
		return [...this.conversations.values()].some(
			(item) =>
				!item.computerSession &&
				!named.has(item.view.id) &&
				(item.queue.length > 0 || item.turn.liveInputs.size > 0),
		)
	}
	/** A waiting message, or a file in a message box, is not whole on disk: a restart would lose it. */
	get waitingOnlyInMemory(): boolean {
		return (
			this.unsavedBoxes() > 0 ||
			this.waitingWithoutOwner ||
			(this.waitingMessages?.holdsOnlyInMemory ?? false) ||
			[...this.attachmentFiles.values()].some(
				(item) =>
					item.draft &&
					!this.isComputerSession(item.ownerId) &&
					!this.draftFileOnDisk(item) &&
					// A long paste is kept beside the waiting messages, once it is written there.
					!this.waitingMessages?.wroteDraft(item.view.id),
			)
		)
	}
	/** What a quit would lose of attached files and waiting messages: files by name. */
	lostByQuitting(): {
		files: string[]
		drafts: number
		waitingUnsaved: boolean
		waitingWithoutFiles: boolean
	} {
		const boxes = [...this.attachmentFiles.values()]
			.filter(
				(item) =>
					item.draft &&
					!this.isComputerSession(item.ownerId) &&
					!this.draftFileOnDisk(item) &&
					!this.waitingMessages?.keepsDraft(item.view.id),
			)
			.map((item) => item.view.name)
		const waiting = this.waitingMessages?.unkeptFiles ?? []
		return {
			files: [...boxes, ...waiting],
			drafts: this.unsavedBoxes(),
			waitingWithoutFiles: waiting.length > 0,
			waitingUnsaved: (this.waitingMessages?.unsaved ?? false) || this.waitingWithoutOwner,
		}
	}
	/** Whether a conversation on this engine has a reply running, queued, or a permission waiting. */
	engineBusy(engine: 'codex-cli' | 'claude-code'): boolean {
		for (const item of this.conversations.values())
			if (
				item.view.harness === engine &&
				(item.running || item.admitting || item.queue.some(willRun) || item.permissions.size)
			)
				return true
		return false
	}
	/**
	 * Ends the idle servers every project's runtime keeps for this engine, so an update can replace
	 * its program. A runtime that is gone, or too old to know the call, is skipped.
	 */
	async releaseEngine(engine: 'codex-cli' | 'claude-code'): Promise<void> {
		await Promise.all(
			[...this.projects.values()].map(async (project) => {
				// A sleeping engine holds no program of its own, and must not be woken to say so.
				if (project.view.status !== 'ready' || project.view.palId) return
				if (project.client.isSleeping?.()) return
				try {
					await project.client.request('namzu/harnesses/release', { engine })
				} catch (error) {
					this.diagnostics?.record('cli_request_failed', {
						operation: 'releaseEngine',
						error,
					})
				}
			}),
		)
	}
	/**
	 * The engine's program changed on disk: every stored model list for it is dropped and the next
	 * read asks the new build. Open pickers read again.
	 */
	engineUpdated(engine: 'codex-cli' | 'claude-code'): void {
		this.forgetModelLists(engine)
		this.emit({ kind: 'model-catalogue-updated', engine, provider: engine })
	}
	/** How often each engine's lists were put in doubt: a read started before that is not kept. */
	private readonly modelListEpochs = new Map<string, number>()
	/** `keepStored` leaves the saved rows, filed by sign-in, to be shown and read again. */
	private forgetModelLists(engine: string, { keepStored = false } = {}): void {
		this.modelListEpochs.set(engine, (this.modelListEpochs.get(engine) ?? 0) + 1)
		for (const key of [...this.modelReads.keys()])
			if (key.startsWith(`${engine}/`)) this.modelReads.delete(key)
		if (!keepStored) this.modelLists?.forgetEngine(engine)
		for (const set of [this.modelsRevalidated, this.modelsStale])
			for (const key of [...set]) if (key.startsWith(`${engine}/`)) set.delete(key)
		for (const key of [...this.modelsRetryAt.keys()])
			if (key.startsWith(`${engine}/`)) this.modelsRetryAt.delete(key)
	}
	/** Volatile UI knowledge. Missing entries are unknown, never zero. */
	backgroundWorkStatuses(): Record<string, BackgroundWorkStatus> {
		const statuses = this.backgroundWork.snapshot()
		for (const session of this.conversations.values()) {
			if (session.view.palId) continue
			if (session.view.harness === 'codex-cli' || session.view.harness === 'claude-code')
				statuses[session.view.id] = { state: 'unavailable' }
		}
		return statuses
	}
	/** A conversation that can have background work: one sent in, or one with a server. */
	private mayHaveJobs(session: Conversation): boolean {
		return session.hasPrompted || this.devServerConversations.has(session.view.id)
	}
	/** Observe only an exact connected ordinary Namzu owner. */
	trackBackgroundWork(sessionId: string): void {
		const session = this.conversations.get(sessionId)
		if (!session || session.computerSession || session.view.palId || !this.mayHaveJobs(session)) {
			this.backgroundWork.invalidate(sessionId)
			return
		}
		if (session.view.harness === 'codex-cli' || session.view.harness === 'claude-code') {
			this.backgroundWork.invalidate(sessionId, { state: 'unavailable' })
			return
		}
		const project = this.projects.get(session.view.projectId)
		if (
			!project ||
			project.view.status !== 'ready' ||
			!project.view.trusted ||
			session.client !== project.client
		) {
			this.backgroundWork.invalidate(sessionId)
			return
		}
		const client = project.client
		const runtimeSessionId = session.runtimeSessionId
		const owner: BackgroundWorkOwner = {
			projectId: project.view.id,
			sessionId,
			runtimeSessionId,
			connection: client,
		}
		const current = () =>
			!this.closing &&
			this.projects.get(project.view.id) === project &&
			project.view.status === 'ready' &&
			project.view.trusted &&
			client.isSleeping?.() !== true &&
			this.conversations.get(sessionId) === session &&
			session.client === client &&
			session.runtimeSessionId === runtimeSessionId &&
			session.hasPrompted &&
			!session.view.palId &&
			(!session.view.harness || session.view.harness === 'namzu')
		this.backgroundWork.observe(
			owner,
			async () => {
				const jobs = await client.request('namzu/jobs/list', { sessionId: runtimeSessionId }, 8_000)
				if (!client.supportsWorkflows() || !Array.isArray(jobs)) return jobs
				// A workflow run going on counts as background work, like a shell job does.
				const reply = (await client
					.request('namzu/workflows/list', { sessionId: runtimeSessionId }, 8_000)
					.catch(() => undefined)) as { runs?: unknown } | undefined
				const going = workflowJobRows(reply).filter((row) => row.status === 'running')
				return [...jobs, ...going]
			},
			current,
		)
	}
	private persistSoon: ReturnType<typeof setTimeout> | undefined
	/** One drafts write shortly after a burst of changes, instead of one blocking write for each. */
	private persistDesktopSoon(): void {
		if (this.persistSoon || this.closing) return
		this.persistSoon = setTimeout(() => {
			this.persistSoon = undefined
			if (!this.closing) this.persistDesktop(true)
		}, 400)
		this.persistSoon.unref?.()
	}
	/** The write typed words are waiting for, and when it can wait no longer. */
	private draftWrite: { timer: ReturnType<typeof setTimeout>; due: number } | undefined
	private draftWriteFailed = false
	/** The drafts file as it was last read or written. */
	private draftsOnDisk?: DesktopConversationSnapshot
	/** Writes the drafts file once typing pauses, instead of writing it for every key. */
	private persistDraftSoon(): void {
		if (!this.desktopStore) return
		const due = this.draftWrite?.due ?? Date.now() + DRAFT_WRITE_MAX_MS
		if (this.draftWrite) clearTimeout(this.draftWrite.timer)
		const timer = setTimeout(
			() => this.persistDesktop(true),
			Math.max(0, Math.min(DRAFT_WRITE_PAUSE_MS, due - Date.now())),
		)
		timer.unref?.()
		this.draftWrite = { timer, due }
	}
	/** Writes everything still waiting before it returns: for a quit and the end of a session. */
	flushDrafts(): void {
		if (this.draftWrite) {
			clearTimeout(this.draftWrite.timer)
			this.draftWrite = undefined
			try {
				this.persistDesktop(false, true)
			} catch {
				this.saveFailed()
			}
		}
		this.writes.flush()
	}
	/** A failed save is said, once until a write succeeds again. */
	private saveFailed(): void {
		if (this.draftWriteFailed || this.closing) return
		this.draftWriteFailed = true
		this.emit({
			kind: 'home-notice',
			text: 'Namzu couldn’t save your draft. Your words are still in the box; check that the disk has free space.',
		})
	}
	/**
	 * Private desktop metadata restores view/draft identities; submitted prompts are never replayed.
	 * The file is written off the main thread; `now` writes it before returning, for a change that is
	 * taken back when it cannot be saved, and for the way out.
	 */
	private persistDesktop(reportOnly = false, now = false): Promise<void> | undefined {
		if (!this.desktopStore) return
		const projects = new Map((this.savedDesktop?.projects ?? []).map((item) => [item.id, item]))
		for (const { view } of this.projects.values())
			projects.set(view.id, { id: view.id, path: view.path })
		const conversations = new Map(
			(this.savedDesktop?.conversations ?? []).map((item) => [item.view.id, item]),
		)
		// Files of a message no other file keeps yet. Not beside new ones in the same box, which
		// together could be more than one message may carry.
		const held = new Set<string>()
		const boxes = new Set(
			[...this.attachmentFiles.values()].filter((item) => item.draft).map((item) => item.ownerId),
		)
		for (const item of this.conversations.values()) {
			if (item.computerSession) continue
			if (item.unkeptWords !== undefined && !boxes.has(item.view.id))
				for (const id of item.unkeptFiles ?? []) held.add(id)
			// Thread lines and `scheduled` are shown, never saved here: an older Namzu refuses a saved
			// file with a field it does not know.
			const {
				threadNews: _shown,
				scheduled: _scheduled,
				worktree: _worktree,
				...stored
			} = item.view
			conversations.set(item.view.id, {
				view: stored,
				runtimeSessionId: item.runtimeSessionId,
				hasPrompted:
					!!item.needsHistory ||
					(item.hasPrompted &&
						// Saved while the first message is still on its way: there is no journal yet.
						!(item.starting?.first && !item.starting.sent && !item.starting.handing) &&
						(!item.view.palId ||
							item.projection.messages.some(
								(message) => message.role === 'user' && !message.unsent,
							))),
				draft: item.draft || item.unkeptWords || '',
				...(item.draftSettings ? { draftSettings: structuredClone(item.draftSettings) } : {}),
				...(item.providerSelection ? { providerSelection: { ...item.providerSelection } } : {}),
			})
		}
		const snapshot: DesktopConversationSnapshot = {
			version: 1,
			projects: this.keptProjects(projects.values(), conversations.values()),
			conversations: [...conversations.values()],
			archivedDrafts: [...this.archivedDrafts.values()],
			conversationTitles: Object.fromEntries(this.conversationTitles),
			projectDrafts: [...this.projectDrafts].map(([ownerId, item]) => ({
				ownerId,
				...structuredClone(item),
			})),
			...(this.lastModels.size ? { lastModels: Object.fromEntries(this.lastModels) } : {}),
			...(this.unreadPals.size ? { unreadPals: [...this.unreadPals] } : {}),
			sidebarFilter: this.recentsFilter,
			sidebarView: this.recentsView,
			...(this.collapsedSections.size
				? { collapsedSections: collapsedSectionsFrom([...this.collapsedSections]) }
				: {}),
			attachments: [...this.attachmentFiles.values()]
				.filter(
					(item) =>
						(item.draft || held.has(item.view.id)) &&
						!this.isComputerSession(item.ownerId) &&
						keptInDrafts(item),
				)
				.map((item) => ({ ...item, draft: true as const })),
		}
		this.waitingMessages?.keepDraftPastes(
			[...this.attachmentFiles.values()].filter((item) => !this.isComputerSession(item.ownerId)),
		)
		const failed = (error: unknown) =>
			this.diagnostics?.record('ipc_failed', { operation: 'saveDraft', error })
		const store = this.desktopStore
		const written = () => {
			this.draftWriteFailed = false
			if (!store.readOnly) this.draftsOnDisk = snapshot
		}
		try {
			let done: Promise<void> | undefined
			if (now) {
				store.write(snapshot)
				written()
			} else
				done = store.writeSoon(snapshot).then(written, (error: unknown) => {
					failed(error)
					this.saveFailed()
				})
			this.savedDesktop = snapshot
			this.noteSavedChats(snapshot)
			// Every draft is in what is being written.
			clearTimeout(this.draftWrite?.timer)
			this.draftWrite = undefined
			return done
		} catch (error) {
			failed(error)
			if (reportOnly) return
			throw new Error('Namzu could not save desktop drafts. Check diagnostic storage and retry.')
		}
	}
	/**
	 * The projects worth saving. A chat's own folder is one only while something belongs to it: a
	 * chat, words or files waiting in it, or a terminal. Kept beyond that, every "New chat" ever
	 * opened would stay in the list.
	 */
	private keptProjects(
		projects: Iterable<{ id: string; path: string }>,
		conversations: Iterable<SavedDesktopConversation>,
	): { id: string; path: string }[] {
		const owners = new Set<string>()
		for (const item of conversations) owners.add(item.view.projectId)
		for (const item of this.archivedDrafts.values()) owners.add(item.projectId)
		for (const ownerId of [
			...this.projectDrafts.keys(),
			...[...this.attachmentFiles.values()].map((file) => file.ownerId),
		]) {
			const owner = ownerId.startsWith('project:') ? projectDraftOwner(ownerId) : null
			if (owner) owners.add(owner.projectId)
		}
		return [...projects].filter(
			(project) =>
				owners.has(project.id) ||
				!isScratchPath(project.path, this.registryDirectory) ||
				this.options.terminalsOpen?.(project.id),
		)
	}
	private savedChatKey = ''
	/** Tells the app when a chat was saved for the first time, or the last trace of one went. */
	private noteSavedChats(snapshot: DesktopConversationSnapshot): void {
		const owners = new Set(snapshot.conversations.map((item) => item.view.projectId))
		const key = snapshot.projects
			.filter((item) => owners.has(item.id) && isScratchPath(item.path, this.registryDirectory))
			.map((item) => item.id)
			.join()
		if (key === this.savedChatKey) return
		this.savedChatKey = key
		this.options.savedChatsChanged?.()
	}
	/**
	 * The folders of the chats this app holds something of, whatever `projects.json` says. A chat
	 * the person removed has nothing here any more. `own` is true for a chat that has a folder of
	 * its own, which needs no engine until somebody looks at it.
	 */
	savedChatFolders(): { path: string; own: boolean }[] {
		const saved = this.savedDesktop
		if (!saved || !this.registryDirectory) return []
		const byProject = new Map<string, SavedDesktopConversation[]>()
		for (const item of saved.conversations)
			if (!item.view.palId)
				byProject.set(item.view.projectId, [...(byProject.get(item.view.projectId) ?? []), item])
		return saved.projects.flatMap((project) => {
			const chats = byProject.get(project.id)
			if (!chats) return []
			const own = isScratchPath(project.path, this.registryDirectory)
			// Besides a chat's own folder, only the one folder older chats shared, not any of that name.
			if (!own && resolve(project.path) !== join(this.registryDirectory as string, 'chats'))
				return []
			return [{ path: project.path, own }]
		})
	}
	/** Lists a saved chat without starting its engine; the first thing that needs the engine does. */
	async restoreChat(path: string): Promise<void> {
		await this.openProjectDirectory(path, false, undefined, true)
	}
	/** The folders still to be connected that these project ids, conversation ids or paths name. */
	expectedAmong(ids: readonly unknown[]): string[] {
		const named = new Set(ids.filter((id) => typeof id === 'string'))
		for (const { view } of this.savedDesktop?.conversations ?? [])
			if (named.has(view.id)) named.add(view.projectId)
		return [...this.expectedProjects.values()]
			.filter((item) => named.has(item.id) || named.has(item.path))
			.map((item) => item.path)
	}
	/** The listed chats among these project or conversation ids whose engine never started. */
	dormantAmong(ids: readonly unknown[]): string[] {
		const found = new Set<string>()
		for (const id of ids) {
			if (typeof id !== 'string') continue
			const projectId = this.conversations.get(id)?.view.projectId ?? id
			if (this.projects.get(projectId)?.client.isDormant?.()) found.add(projectId)
		}
		return [...found]
	}
	/**
	 * Starts the engines of these listed chats. What it can do is unknown before that, so this comes
	 * before anything that asks. A failure is reported by the connection itself.
	 */
	async awaken(projectIds: readonly string[]): Promise<void> {
		await Promise.all(
			projectIds.map((id) =>
				this.projects
					.get(id)
					?.client.ready()
					.catch(() => undefined),
			),
		)
	}
	restoredProjectPaths(
		tabIds: readonly string[],
		alsoProjectIds: readonly string[] = [],
	): string[] {
		const selected = new Set(tabIds)
		const projects = new Set([
			...(this.savedDesktop?.conversations ?? [])
				.filter((item) => selected.has(item.view.id))
				.map((item) => item.view.projectId),
			...alsoProjectIds,
		])
		return (this.savedDesktop?.projects ?? [])
			.filter((item) => projects.has(item.id))
			.map((item) => item.path)
	}
	/**
	 * An engine's connection ended (a restart, a drop, or the app closing it): the debuggers on the
	 * agent's tabs in the Browser pane are taken off. The tabs stay, so the page the person was
	 * looking at is there when the next engine asks for its tab.
	 */
	private releasePanes(client: RuntimeClient, reason: string): void {
		const relay = this.options.agentPane?.relay
		if (!relay) return
		for (const session of this.conversations.values())
			if (session.client === client) relay.releaseConversation(session.view.id, reason, false)
	}
	/** A conversation is gone for good: its tabs in the Browser pane close. */
	private endPanes(ids: Iterable<string>): void {
		const relay = this.options.agentPane?.relay
		if (relay) for (const id of ids) relay.conversationEnded(id)
	}
	/** One relay event, said to the engine of the conversation that owns it. */
	private sayPaneEvent(event: RelayEvent): void {
		const session = this.conversations.get(event.conversationId)
		if (!session?.runtimeSessionId || !session.client.supportsAgentBrowserPane()) return
		const said = paneNotification(event, session.runtimeSessionId)
		if (said) session.client.notify(said.method, said.params)
	}
	/** A running command wants a password, or no longer does. */
	private serveSecret(project: Project, frame: Record<string, unknown>): void {
		const id = frame.id
		if (typeof id !== 'string' && typeof id !== 'number') return
		const params = (frame.params ?? {}) as Record<string, unknown>
		const session =
			typeof params.sessionId === 'string'
				? this.runtimeSession(project, params.sessionId)
				: undefined
		if (frame.method === DESKTOP_SECRET_CANCEL_METHOD) {
			if (session && typeof params.requestId === 'string') this.secrets.close(params.requestId)
			project.client.answer(id, {})
			return
		}
		// Nobody to show it to: the command is told so at once rather than left waiting.
		if (!session || session.view.palId || this.options.windowOpen?.() === false) {
			project.client.answer(id, {})
			return
		}
		this.secrets.ask(project.client, id, session.view.id, params)
	}

	secretPrompts(sessionId: string): SecretPromptView[] {
		return typeof sessionId === 'string' ? this.secrets.of(sessionId) : []
	}

	/** No window is left to type into: every command waiting for a password is told so. */
	declineSecrets(): void {
		this.secrets.declineAll()
	}

	answerSecret(sessionId: string, requestId: string, answer: unknown): void {
		if (typeof sessionId !== 'string' || typeof requestId !== 'string')
			throw new Error('Invalid answer.')
		this.secrets.answer(sessionId, requestId, typeof answer === 'string' ? answer : null)
	}

	/** A reply asks the app to act on its conversation list or open something beside itself. */
	private serveAppAction(project: Project, frame: Record<string, unknown>): void {
		const id = frame.id
		if (typeof id !== 'string' && typeof id !== 'number') return
		const params = (frame.params ?? {}) as Record<string, unknown>
		const session =
			typeof params.sessionId === 'string'
				? this.runtimeSession(project, params.sessionId)
				: undefined
		if (!session || session.view.palId) {
			project.client.answerError(id, -32000, 'This conversation cannot do that.', 'unavailable')
			return
		}
		void runAppAction(this.appActions(session.view.id), params).then(
			(answer) => project.client.answer(id, answer),
			(error: unknown) =>
				project.client.answer(id, {
					error: error instanceof ExpectedHostAnswer ? error.message : 'The app could not do that.',
				}),
		)
	}

	private appActions(self: string): AppActionsHost {
		const folders = () =>
			[...this.projects.values()].filter(
				(item) => item.view.trusted && item.view.status === 'ready' && !item.view.palId,
			)
		return {
			self,
			projects: () => folders().map((item) => ({ id: item.view.id, name: item.view.name })),
			// Past what the sidebar shows, so an older conversation is counted and can be named.
			list: (projectId) => this.listConversations(projectId, true),
			archived: async (projectId) => {
				const rows: ConversationView[] = []
				while (rows.length < CONVERSATION_DEPTH_MAX) {
					const page = await this.archivedConversations(projectId, rows.length)
					rows.push(...page)
					if (page.length < CONVERSATION_PAGE) break
				}
				return rows
			},
			// One being moved into a worktree by its own reply is still in that reply.
			running: (sessionId) => {
				const session = this.conversations.get(sessionId)
				return session?.running === true || session?.carriesIntoWorktree === true
			},
			// A title for another engine is kept by the app alone, so its listing never says it.
			named: (sessionId) =>
				(this.personNamed.has(sessionId) || this.conversationTitles.has(sessionId)) &&
				!this.assistantNamed.has(sessionId),
			title: (sessionId) =>
				this.conversations.get(sessionId)?.view.title ??
				[...this.projects.values()]
					.map((item) => item.conversationCatalogue?.get(sessionId)?.title)
					.find((title) => title !== undefined),
			rename: async (sessionId, title) => {
				const view = await this.renameConversation(sessionId, title)
				this.assistantNamed.set(sessionId, view.title)
			},
			pin: async (sessionId, pinned) => {
				await this.setConversationPinned(sessionId, pinned)
			},
			archive: (sessionId) => this.archiveForReply(sessionId),
			archiveWhenDone: () => {
				this.selfArchive.add(self)
			},
			unarchive: async (sessionId) => {
				if (!this.archivedOwners.has(sessionId))
					for (const item of folders()) await this.archivedConversations(item.view.id)
				const view = await this.restoreConversation(sessionId)
				// The window had put this row away; it is told before it is given the row again.
				this.emit({ kind: 'conversation-restored', sessionId })
				this.emit({ kind: 'conversation-updated', sessionId, view })
			},
			open: (target) => this.emit({ kind: 'open-beside', sessionId: self, target }),
		}
	}

	private async archiveForReply(sessionId: string): Promise<void> {
		const session = this.conversations.get(sessionId)
		// One nothing was sent in has no log to come back from: archiving it would only drop it.
		if (session && this.neverSent(session))
			throw new ExpectedHostAnswer(
				'Nothing was sent in that conversation, so there is nothing to archive.',
			)
		await this.removeConversation(sessionId)
		this.options.conversationArchived?.(sessionId)
	}

	/** A conversation that asked to be archived goes once nothing of it runs or waits. */
	private archiveWhenIdle(sessionId: string): void {
		if (!this.selfArchive.has(sessionId) || this.selfArchiving.has(sessionId)) return
		const session = this.conversations.get(sessionId)
		if (
			!session ||
			session.running ||
			session.admitting ||
			session.queue.length ||
			session.permissions.size ||
			this.archivingConversations.has(sessionId) ||
			// The reply that asked goes on in the worktree: it is looked at again when that one ends.
			session.carriesIntoWorktree
		)
			return
		this.selfArchive.delete(sessionId)
		this.selfArchiving.add(sessionId)
		void this.archiveForReply(sessionId)
			.catch((error: unknown) => {
				const still = this.conversations.get(sessionId)
				if (still)
					this.state(
						still,
						error instanceof ExpectedHostAnswer
							? error.message
							: 'This conversation could not be archived.',
					)
			})
			.finally(() => this.selfArchiving.delete(sessionId))
	}

	/**
	 * The engine reads a shell tab of the person's for a conversation: the one of the folder that
	 * conversation works in, its worktree when it has one. A Pal works on a computer of its own.
	 */
	private serveShellTab(project: Project, frame: Record<string, unknown>): void {
		const id = frame.id
		if (typeof id !== 'string' && typeof id !== 'number') return
		const params = frame.params as { sessionId?: unknown; tabId?: unknown } | undefined
		const session =
			typeof params?.sessionId === 'string'
				? this.runtimeSession(project, params.sessionId)
				: undefined
		const read = this.options.readShellTab
		const refuse = () =>
			project.client.answerError(
				id,
				-32000,
				'There is no terminal for this conversation.',
				'unavailable',
			)
		if (!read || !session || session.view.palId) {
			refuse()
			return
		}
		const folder = this.checkouts.get(session.view.id)?.folder
		void read({
			projectId: project.view.id,
			...(folder === undefined ? {} : { folder }),
			...(typeof params?.tabId === 'string' ? { tabId: params.tabId } : {}),
		}).then(
			(answer) => project.client.answer(id, answer),
			() => refuse(),
		)
	}
	/** A request of the engine for its conversation's tab in the Browser pane, answered on its own connection. */
	private servePane(project: Project, frame: Record<string, unknown>): void {
		const id = frame.id
		if (typeof id !== 'string' && typeof id !== 'number') return
		const agentPane = this.options.agentPane
		const sessionId = (frame.params as { sessionId?: unknown } | undefined)?.sessionId
		const session =
			typeof sessionId === 'string' ? this.runtimeSession(project, sessionId) : undefined
		if (!agentPane || !session || session.view.palId) {
			project.client.answerError(
				id,
				-32000,
				'There is no Browser pane for this conversation.',
				'unavailable',
			)
			return
		}
		void serveAgentPane(
			agentPane.relay,
			session.view.id,
			String(frame.method),
			frame.params,
			agentPane.allowed,
		).then((answer) => {
			if (answer.ok) project.client.answer(id, answer.result)
			else project.client.answerError(id, answer.code, answer.message, answer.reason)
		})
	}
	private async closeClient(client: RuntimeClient): Promise<void> {
		for (const [id, viewer] of this.computerViewers)
			if (viewer.client === client) this.closePalComputerStream(id)
		this.releasePanes(client, 'engine-closed')
		await client.close()
		this.ownedClients.delete(client)
	}
	private async registry(requirePals = true): Promise<RuntimeClient> {
		const client = await this.startRegistry()
		if (requirePals && !client.supportsPals())
			throw new ExpectedHostAnswer('Update Namzu to a version that supports Pals.')
		return client
	}
	private async startRegistry(): Promise<RuntimeClient> {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (this.registryClient) return this.registryClient
		if (this.registryStarting) return this.registryStarting
		const stuck = this.registryFailures
		if (stuck.count >= HOST_RETRY_LIMIT && Date.now() - stuck.at < HOST_RETRY_PAUSE_MS)
			throw new ExpectedHostAnswer(hostUnavailableText(stuck.reason))
		const operation = (async () => {
			const wait = this.options.settingsEngineAfter?.()
			if (wait) {
				await wait
				if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
			}
			// Never two app-wide engines: a connection says it is closed before its process has
			// ended. One that will not stop fails this start, and the next asks it again.
			const ending = this.registryEnding
			if (ending) {
				await this.closeClient(ending)
				if (this.registryEnding === ending) this.registryEnding = undefined
			}
			const cwd = this.registryDirectory ?? process.cwd()
			await mkdir(cwd, { recursive: true, mode: 0o700 })
			if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
			const client = new RuntimeClient(
				cwd,
				{
					...this.command,
					extraEnv: {
						...this.command.extraEnv,
						NAMZU_DESKTOP_SCHEDULER: '1',
						// The app tells the person about each run itself, with an Open action.
						NAMZU_DESKTOP_NOTICES: '1',
					},
				},
				this.diagnostics,
			)
			this.ownedClients.add(client)
			// An engine can end between answering and being taken on; then nothing is left to cache.
			let ended = false
			client.on('closed', () => {
				ended = true
				if (this.registryClient !== client) return
				this.registryClient = undefined
				this.registryEnding = client
			})
			// The engine that holds the app-wide settings and sign-ins is restarted too when it
			// says nothing for the whole wait, so Settings is not left waiting on it.
			client.on('request-timeout', (detail?: { alive?: boolean }) => {
				if (detail?.alive === false && this.registryClient === client)
					void this.recoverStuckRegistry(client)
			})
			// The engine that runs an extension tells the app each time its mark changes.
			client.on('frame', (frame: { method?: string; params?: unknown }) => {
				if (this.closing) return
				if (frame.method === 'namzu/extensions/state') {
					const event = readStateEvent(frame.params)
					if (event) this.emit({ kind: 'extensions-state', ...event })
				} else if (frame.method === DECISION_PROGRESS_NOTIFICATION) {
					// How far a model download is (the request is made on this engine). One that does not read is dropped.
					const progress = readDecisionProgress(frame.params)
					if (progress) this.emit({ kind: 'decision-progress', ...progress })
				}
			})
			try {
				await client.start()
				if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
				if (ended) throw new Error('The Namzu connection closed.')
				this.registryClient = client
				this.registryFailures = { count: 0, at: 0, reason: '' }
				return client
			} catch (error) {
				this.registryEnding = client
				await this.closeClient(client)
				if (this.registryEnding === client) this.registryEnding = undefined
				if (!(error instanceof ExpectedHostAnswer) && !this.closing) {
					const count = this.registryFailures.count + 1
					const reason = scrub(error instanceof Error ? error.message : String(error), [], 300)
					this.registryFailures = { count, at: Date.now(), reason }
					// Said once, when the limit is reached; later calls get the same answer without a start.
					if (count === HOST_RETRY_LIMIT)
						this.diagnostics?.record('host_unavailable', { severity: 'error', error })
				}
				throw error
			}
		})()
		this.registryStarting = operation
		try {
			return await operation
		} finally {
			if (this.registryStarting === operation) this.registryStarting = undefined
		}
	}
	private recoveringRegistry = false
	/** Replaces the app-wide engine that stopped answering, and starts it again so the scheduler runs. */
	private async recoverStuckRegistry(client: RuntimeClient): Promise<void> {
		if (this.recoveringRegistry || this.closing) return
		this.recoveringRegistry = true
		try {
			await this.closeClient(client)
			if (this.registryClient === client) this.registryClient = undefined
			if (this.registryEnding === client) this.registryEnding = undefined
			if (!this.closing) await this.startRegistry().catch(() => undefined)
			void this.sayIfHomeChanged()
		} finally {
			this.recoveringRegistry = false
		}
	}
	async startSchedulerHost(): Promise<void> {
		await this.startRegistry()
	}
	async listPals(): Promise<PalView[]> {
		const client = await this.registry()
		let pals: PalView[]
		try {
			pals = (await client.request('namzu/pals/list')) as PalView[]
		} catch (error) {
			// Nobody signed in is where a fresh install starts: there are no Pals to show, and that is
			// not a failure. A real fault (engine down, network) still throws.
			if (isSignedOutRefusal(error, 'pals')) return []
			throw error
		}
		if (!Array.isArray(pals)) throw new Error('Namzu returned an invalid Pal list.')
		const available = pals.filter((pal) => !this.deletedPals.has(pal.id))
		for (const pal of available) this.palRecords.set(pal.id, pal)
		return available
	}
	sidebarFilter(): SidebarFilter {
		return this.recentsFilter
	}
	setSidebarFilter(value: unknown): void {
		const filter = sidebarFilterFrom(value)
		if (filter === this.recentsFilter) return
		this.recentsFilter = filter
		this.persistDesktop(true)
	}
	/** How the person chose to group and sort the sidebar. */
	sidebarView(): SidebarView {
		return this.recentsView
	}
	setSidebarView(value: unknown): SidebarView {
		const view = sidebarViewFrom(value)
		if (JSON.stringify(view) === JSON.stringify(this.recentsView)) return this.recentsView
		this.recentsView = view
		this.persistDesktop(true)
		return view
	}
	/** The sidebar sections the person folded away. */
	sidebarCollapsed(): SidebarSectionId[] {
		return collapsedSectionsFrom([...this.collapsedSections])
	}
	/** Folds one sidebar section away or opens it again. */
	setSidebarSectionCollapsed(id: unknown, collapsed: unknown): SidebarSectionId[] {
		if (!isSidebarSection(id) || typeof collapsed !== 'boolean')
			throw new Error('Invalid sidebar section.')
		if (collapsed === this.collapsedSections.has(id)) return this.sidebarCollapsed()
		if (collapsed) this.collapsedSections.add(id)
		else this.collapsedSections.delete(id)
		this.persistDesktop(true)
		return this.sidebarCollapsed()
	}
	/** The Pals that have a message from the person they have not opened yet. */
	palUnread(): string[] {
		return [...this.unreadPals].filter((id) => !this.deletedPals.has(id))
	}
	/** Marks one Pal unread (a message was delivered) or read (its conversation was opened). */
	setPalUnread(id: unknown, unread: unknown): string[] {
		if (typeof id !== 'string' || !id.trim() || id.length > 400 || typeof unread !== 'boolean')
			throw new Error('Invalid Pal.')
		// The saved file rejects control characters in an id; one stored here would make the whole
		// file unreadable on the next start and lose every saved draft.
		if (Array.from(id).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
			throw new Error('Invalid Pal.')
		if (unread) {
			if (this.deletedPals.has(id) || this.unreadPals.has(id)) return this.palUnread()
			if (this.unreadPals.size >= 1024) throw new Error('Too many Pals are marked unread.')
			this.unreadPals.add(id)
		} else if (!this.unreadPals.delete(id)) return this.palUnread()
		this.persistDesktop(true)
		return this.palUnread()
	}
	/** The conversations with a finished turn the person has not looked at, and which change this is. */
	conversationUnread(): { ids: string[]; sequence: number } {
		return { ids: this.unreadConversations.ids(), sequence: this.unreadConversations.sequence }
	}
	/** The person marked one conversation unread or read from the menu. */
	setConversationUnread(id: unknown, unread: unknown): { ids: string[]; sequence: number } {
		if (typeof id !== 'string' || typeof unread !== 'boolean')
			throw new Error('Invalid conversation.')
		if (!this.conversations.has(id)) throw new ExpectedHostAnswer('That conversation is not open.')
		if (this.unreadConversations.set(id, unread)) this.unreadChanged()
		return this.conversationUnread()
	}
	/** The conversations whose turn is waiting on the person (an approval or a question). */
	needsYou(): string[] {
		// The sidebar's own rule, so the badge and the row mark cannot disagree.
		return this.needsYouRows(false)
	}
	/** One rule for "waiting on the person"; a Pal's conversation counts only when `includePals`. */
	private needsYouRows(includePals: boolean, kind?: 'permission' | 'question'): string[] {
		return needsYouIds(
			[...this.conversations.entries()]
				.filter(([, session]) => !session.computerSession)
				.map(([id, session]) => {
					// A thread's card needs no running reply; every card does while a reply waits on one.
					const threads = session.projection.permissions.filter(outlivesTurn)
					const open =
						threadPhase(session.projection) === 'waiting' ? session.projection.permissions : threads
					return {
						id,
						running: session.projection.running || threads.length > 0,
						waiting: open.filter(
							(request) =>
								kind === undefined ||
								request.calls.some((call) => call.name === QUESTION_TOOL) === (kind === 'question'),
						).length,
						...(includePals ? {} : { pal: Boolean(session.view.palId) }),
					}
				}),
		)
	}
	/** The conversations the tray and Dock menus list, each in the first list it belongs to. */
	menuConversations(scheduledWaiting: readonly string[] = []): MenuConversations {
		const views = new Map<string, ConversationView>()
		for (const project of this.projects.values())
			for (const view of project.conversationCatalogue?.values() ?? []) views.set(view.id, view)
		for (const [id, session] of this.conversations)
			if (!session.computerSession && !this.neverSent(session)) views.set(id, session.view)
		const listed = [...views.values()]
			.filter(
				(view) =>
					!view.palId &&
					!this.removedConversations.has(view.id) &&
					this.projects.has(view.projectId),
			)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
		const lists: MenuConversations = {
			waiting: [],
			running: [],
			unread: [],
			pinned: [],
			recent: [],
		}
		const waiting = new Set([...this.needsYou(), ...scheduledWaiting])
		const unread = new Set(this.unreadConversations.ids())
		for (const view of listed) {
			const list = waiting.has(view.id)
				? lists.waiting
				: this.conversations.get(view.id)?.projection.running
					? lists.running
					: unread.has(view.id)
						? lists.unread
						: view.pinned
							? lists.pinned
							: // A project's own chat has its row in the app only while something happens in it.
								view.overview || view.title === 'New conversation'
								? undefined
								: lists.recent
			list?.push({ id: view.id, title: this.displayConversation(view).title })
		}
		return lists
	}
	/** The requests a conversation waits on the person for, the one its card shows first. */
	noticeRequests(conversationId: string): PermissionView[] {
		const session = this.conversations.get(conversationId)
		if (!session || session.computerSession) return []
		const { permissions } = session.projection
		// The same cards {@link needsYouRows} counts as waiting.
		return threadPhase(session.projection) === 'waiting'
			? [...permissions]
			: permissions.filter(outlivesTurn)
	}
	/** A message from outside the message box, on the settings that box shows for the conversation. */
	sendFollowUp(sessionId: string, prompt: string): void | Promise<void> {
		const send = () => {
			const session = this.session(sessionId)
			const shown = this.draftSettings(sessionId)
			return this.send(
				sessionId,
				prompt,
				resolveComposerSendOptions(shown.options ?? session.lastSendOptions, session.view.palId),
			)
		}
		// A saved chat's engine is started first, as for a message from the box.
		const asleep = this.dormantAmong([sessionId])
		return asleep.length ? this.awaken(asleep).then(send) : send()
	}
	/** What the mini window lists from: each conversation with what it holds now. Read only. */
	miniSources(): MiniSource[] {
		return [...this.conversations.entries()]
			.filter(([, session]) => !session.computerSession)
			.map(([id, session]) => ({
				// As the main window is told of it, so a request names the folder it really works in.
				view: this.displayConversation(session.view),
				thread: session.projection,
				// Every request its own card shows, one the host raised while no reply runs included.
				waiting: [...session.projection.permissions],
				unread: this.unreadConversations.has(id),
				project: this.projects.get(session.view.projectId)?.view,
			}))
	}
	/** The folder a conversation works in. */
	folderOf(conversationId: string): string | undefined {
		const projectId = this.conversations.get(conversationId)?.view.projectId
		return projectId ? this.projects.get(projectId)?.view.path : undefined
	}
	/** What each conversation has allowed the agent to drive, by conversation. */
	private readonly computerGrants = new Map<string, ComputerGrants>()
	/** Conversations whose running turn has driven the computer: only these may raise Namzu over other applications. */
	private readonly computerTurns = new Set<string>()
	/**
	 * Per conversation: when the running turn began, and the result files earlier turns made by
	 * running something. Never stored; a restored conversation has none.
	 */
	private readonly madeScans = new Map<
		string,
		{
			startedAt?: number
			settled?: Promise<void>
			made: (MadeFile & { turn: number; since: number })[]
		}
	>()
	private grantsFor(sessionId: string): ComputerGrants {
		let grants = this.computerGrants.get(sessionId)
		if (!grants) {
			grants = new ComputerGrants(
				() => this.options.ownAppNames?.() ?? ['Namzu', 'Electron'],
				// What the person allowed Namzu is not handed to a Pal.
				this.conversations.get(sessionId)?.view.palId ? undefined : this.options.allowedApps,
			)
			this.computerGrants.set(sessionId, grants)
		}
		return grants
	}
	/** What each conversation was told not to ask again; kept until Namzu closes. */
	private readonly conversationAllows = new Map<string, ConversationAllow[]>()
	private announceConversationAllows(sessionId: string): void {
		this.emit({
			kind: 'conversation-allows',
			sessionId,
			allows: [...(this.conversationAllows.get(sessionId) ?? [])],
		})
	}
	/** Hands the engine the whole list; what it no longer names, the engine asks about again. */
	private async sendConversationAllows(session: Conversation): Promise<void> {
		if (!session.client.supportsConversationAllows()) return
		await session.client.request(
			'namzu/session/conversation-allows',
			{
				sessionId: session.runtimeSessionId,
				allows: this.conversationAllows.get(session.view.id) ?? [],
			},
			8_000,
		)
	}
	/** Keeps a card's allows, then answers it, so the calls after this one are already covered. */
	private keepConversationAllows(
		session: Conversation,
		offered: readonly ConversationAllow[],
		answer: () => void,
	): void {
		const id = session.view.id
		const before = this.conversationAllows.get(id) ?? []
		const known = new Set(before.map(allowKey))
		this.conversationAllows.set(id, [
			...before,
			...offered.filter((allow) => !known.has(allowKey(allow))),
		])
		void this.sendConversationAllows(session)
			.then(
				() => this.announceConversationAllows(id),
				(error) => {
					// No answer in time says nothing about whether it was taken: it stays listed, to be
					// taken back. A refusal means it was not, and the next such call asks.
					if (unanswered(error)) this.announceConversationAllows(id)
					else this.conversationAllows.set(id, before)
				},
			)
			.finally(answer)
	}
	/** The person took an allowance back; the next call it covered asks again. */
	async removeConversationAllow(sessionId: string, key: string): Promise<void> {
		const session = this.session(sessionId)
		if (typeof key !== 'string' || !key || key.length > 20_000)
			throw new Error('Invalid allowance.')
		const before = this.conversationAllows.get(sessionId) ?? []
		this.conversationAllows.set(
			sessionId,
			before.filter((allow) => allowKey(allow) !== key),
		)
		try {
			await this.sendConversationAllows(session)
		} catch {
			// An engine that has to load the conversation again is handed the list then.
			if (!session.needsLoad) {
				this.conversationAllows.set(sessionId, before)
				throw new ExpectedHostAnswer('Namzu could not take this back yet. Try again.')
			}
		}
		this.announceConversationAllows(sessionId)
	}
	private announceComputerApps(sessionId: string): void {
		this.emit({ kind: 'computer-apps', sessionId, ...this.grantsFor(sessionId).view() })
	}
	/** The person took an application back; the next action in it asks again. */
	revokeComputerApp(sessionId: string, app: string): ComputerAppsViewResult {
		this.session(sessionId)
		if (typeof app !== 'string' || !app.trim() || app.length > 120)
			throw new Error('Invalid application.')
		// An app allowed for every conversation is taken back from all of them, not only this one.
		if (this.options.allowedApps?.get(app)) this.removeAlwaysAllowedApp(app)
		const heldBrowser = this.grantsFor(sessionId).browserAllowed(app)
		this.grantsFor(sessionId).revoke(app)
		this.announceComputerApps(sessionId)
		// The engine holds its own copy of a browser's yes; take it back there too, or it would keep
		// acting in the browser without asking while this side shows it as taken away.
		if (heldBrowser) this.revokeEngineBrowser(sessionId, app)
		return this.grantsFor(sessionId).view()
	}
	private revokeEngineBrowser(sessionId: string, app: string): void {
		const session = this.conversations.get(sessionId)
		if (session?.client.supportsBrowserRevoke() && session.runtimeSessionId)
			void session.client
				.request(
					'namzu/session/revoke-browser',
					{ sessionId: session.runtimeSessionId, app },
					8_000,
				)
				.catch(() => {})
	}
	/** The applications the person chose "Always allow" for. */
	alwaysAllowedApps(): ComputerAllowedApp[] {
		return this.options.allowedApps?.list() ?? []
	}
	/** Takes one back everywhere: in open conversations too, the next action in it asks again. */
	removeAlwaysAllowedApp(app: unknown): ComputerAllowedApp[] {
		if (typeof app !== 'string' || !app.trim() || app.length > 200)
			throw new Error('Invalid application.')
		const held = this.options.allowedApps?.remove(app)
		for (const [sessionId, grants] of held ? this.computerGrants : []) {
			// An engine that was told yes to this browser holds that yes itself.
			const browser = held?.browser || grants.browserAllowed(app)
			// A conversation's own yes to it goes too: the person asked to be asked again.
			grants.revoke(app)
			if (browser) this.revokeEngineBrowser(sessionId, app)
			this.announceComputerApps(sessionId)
		}
		return this.alwaysAllowedApps()
	}
	/** The sites the person chose "Always allow" for. */
	alwaysAllowedSites(): string[] {
		return this.options.allowedSites?.list() ?? []
	}
	removeAlwaysAllowedSite(origin: unknown): string[] {
		const site = readSiteOrigin(origin)
		if (!site) throw new Error('Invalid site.')
		this.options.allowedSites?.remove(site)
		this.options.forgetReadPages?.(site)
		return this.alwaysAllowedSites()
	}
	/** The applications this conversation has allowed and the ones it has used. */
	computerApps(sessionId: string): ComputerAppsViewResult {
		this.session(sessionId)
		return this.grantsFor(sessionId).view()
	}
	private attentionChanged(): void {
		if (this.options.attentionChanged || this.options.notices) {
			try {
				this.options.attentionChanged?.(this.needsYou(), {
					permission: this.needsYouRows(false, 'permission'),
					question: this.needsYouRows(false, 'question'),
				})
				// A Pal that asks is still blocked on the person, so the notice counts it; the badge does not.
				this.options.notices?.needsYou(
					this.needsYouRows(true, 'permission'),
					this.needsYouRows(true, 'question'),
					[...this.conversations.entries()]
						.filter(
							([, session]) =>
								session.projection.permissions.length > 0 &&
								session.projection.permissions.every(outlivesTurn),
						)
						.map(([id]) => id),
				)
			} catch (error) {
				this.diagnostics?.record('ipc_failed', { operation: 'attention', error })
			}
		}
	}
	/** The name of the project a conversation belongs to, for a notification title. */
	projectNameOf(conversationId: string): string | undefined {
		const projectId = this.conversations.get(conversationId)?.view.projectId
		const view = projectId ? this.projects.get(projectId)?.view : undefined
		// A conversation without a project has none to name: the notice keeps its own title.
		return view?.isChat ? undefined : view?.name
	}
	/** Which suggestion request is the newest for each conversation; an older answer is dropped. */
	private readonly promptSuggestionRequests = new Map<string, number>()
	private dropPromptSuggestion(session: Conversation): void {
		this.promptSuggestionRequests.set(
			session.view.id,
			(this.promptSuggestionRequests.get(session.view.id) ?? 0) + 1,
		)
		const { promptSuggestion: _used, ...rest } = session.view
		session.view = rest
		const catalogue = this.projects.get(session.view.projectId)?.conversationCatalogue
		const entry = catalogue?.get(session.view.id)
		if (entry?.promptSuggestion !== undefined) {
			const { promptSuggestion: _spent, ...rest } = entry
			catalogue?.set(session.view.id, rest)
		}
	}
	/**
	 * After a reply that finished, asks the small model once for a short next message and keeps it
	 * on the conversation. A side job that never holds the next turn: a person's next message
	 * drops the request, and a host without the feature, no small model, a failure or nothing
	 * worth suggesting leaves the conversation as it was.
	 */
	private suggestNextPrompt(session: Conversation): void {
		const { error, stopReason } = session.projection
		if (error || stopReason === 'error' || stopReason === 'cancelled') return
		if (session.view.palId || (session.view.harness && session.view.harness !== 'namzu')) return
		const project = this.projects.get(session.view.projectId)
		if (!project?.view.trusted || !project.client.supportsPromptSuggestion()) return
		const reply = lastReplyText(session.projection.messages)
		const prompt = [...session.projection.messages]
			.reverse()
			.find((message) => message.role === 'user' && !message.unsent && message.text.trim())?.text
		if (!reply || !prompt) return
		if (session.view.promptSuggestion) this.dropPromptSuggestion(session)
		const request = (this.promptSuggestionRequests.get(session.view.id) ?? 0) + 1
		this.promptSuggestionRequests.set(session.view.id, request)
		const client = project.client
		const clip = (text: string) => text.slice(0, PROMPT_SUGGESTION_EXCERPT_CHARS)
		void (async () => {
			try {
				const answer = await client.request(
					PROMPT_SUGGESTION_METHOD,
					{
						sessionId: session.runtimeSessionId,
						turns: [
							{ role: 'user', text: clip(prompt) },
							{ role: 'assistant', text: clip(reply) },
						],
					},
					30_000,
				)
				const text =
					typeof answer === 'string'
						? withoutControls(answer).replace(/\s+/gu, ' ').trim().slice(0, 200)
						: ''
				if (
					!text ||
					this.closing ||
					this.promptSuggestionRequests.get(session.view.id) !== request ||
					this.conversations.get(session.view.id) !== session ||
					session.running ||
					session.queue.length > 0
				)
					return
				session.view.promptSuggestion = text
				const catalogued = this.projects.get(session.view.projectId)?.conversationCatalogue
				const entry = catalogued?.get(session.view.id)
				if (entry) catalogued?.set(session.view.id, { ...entry, promptSuggestion: text })
				this.persistDesktop(true)
				this.emit({
					kind: 'conversation-updated',
					sessionId: session.view.id,
					view: this.displayConversation(session.view),
				})
			} catch {
				// Nothing is shown when the small model cannot answer.
			}
		})()
	}
	private noticeTurnEnded(session: Conversation): void {
		const { error, stopReason } = session.projection
		// Only a stop the person asked for is `other`. A reply that ended on its length limit, a
		// refusal or a forced finish is still a long turn the person is waiting to hear about.
		const outcome =
			error || stopReason === 'error' ? 'failed' : stopReason === 'cancelled' ? 'other' : 'finished'
		try {
			const reply = outcome === 'finished' ? lastReplyText(session.projection.messages) : undefined
			// The notice reads the reply's opening words for a finished turn, and nothing else of it.
			this.options.notices?.turnEnded(session.view.id, outcome, Boolean(session.view.palId), reply)
			// A reply that ends on a question waits for the person; if Namzu is covered by the
			// application it was driving, the window comes forward once.
			// Only a turn that drove the computer can have been covered by what it drove; any other
			// question is left to the notice above.
			if (
				reply &&
				!session.view.palId &&
				this.computerTurns.has(session.view.id) &&
				/[?？]\s*$/.test(reply.trim())
			)
				this.options.needsMainWindow?.('question', session.view.id)
			this.computerTurns.delete(session.view.id)
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'notice', error })
		}
	}
	/**
	 * Windows or their tabs changed: any marker whose conversation is on screen now is read. One
	 * place clears it, so two windows showing the same conversation never clear it twice.
	 */
	reconcileViewedConversations(): void {
		const viewed = this.options.viewedConversations?.()
		for (const id of viewed ?? []) this.serverRest.use(id, this.clock())
		if (viewed && this.unreadConversations.reconcile(viewed).length > 0) this.unreadChanged()
		this.releaseIdleHistory()
	}
	private unreadChanged(): void {
		if (this.registryDirectory) {
			try {
				writeUnreadFile(this.registryDirectory, this.unreadConversations.ids())
			} catch (error) {
				// A marker that is not saved is only lost on a restart; the running app is unaffected.
				this.diagnostics?.record('ipc_failed', { operation: 'unreadConversations', error })
			}
		}
		this.publish({
			kind: 'unread',
			ids: this.unreadConversations.ids(),
			sequence: this.unreadConversations.sequence,
		})
	}
	/** The folder to reveal for one Pal; the Pal is named by id and the path comes from main's own record. */
	async palFolder(id: string): Promise<string> {
		if (typeof id !== 'string' || !id.trim() || id.length > 400) throw new Error('Invalid Pal.')
		if (this.deletedPals.has(id)) throw new ExpectedHostAnswer('This Pal was deleted.')
		let pal = this.palRecords.get(id)
		if (!pal) pal = (await (await this.registry()).request('namzu/pals/get', { id })) as PalView
		if (!pal || pal.id !== id) throw new ExpectedHostAnswer('This Pal is unavailable.')
		return palFolderToReveal(pal.workspace)
	}
	/**
	 * The models of a new conversation that has no project, read by the background host: no folder
	 * and no project engine is needed for it.
	 */
	async homeProviders(): Promise<ProviderView> {
		const client = await this.registry(false)
		const view = (await client.request('namzu/providers/status')) as ProviderView
		const observer = this.providerObserver
		const present = new Set(view.available?.map((row) => row.id) ?? [])
		// Kept for the next start, unless it would hide a provider that a project's read has to name.
		if (present.size && (observer?.last()?.available ?? []).every((row) => present.has(row.id))) {
			const { checking: _checking, dropped: _dropped, ...plain } = view
			observer?.remember(plain)
		}
		if (!Array.isArray(view.available)) return view
		// Named, without asking why, so that a new conversation on one of them can say so.
		const gone = new Map(
			(observer?.last()?.available ?? []).map((row) => [row.id, goneRow(row)] as const),
		)
		for (const { row } of await Promise.all(this.providersGone.values())) gone.set(row.id, row)
		for (const id of present) gone.delete(id)
		return gone.size > 0 ? { ...view, dropped: [...gone.values()] } : view
	}
	async palProviders(): Promise<ProviderView> {
		return (await (await this.registry()).request('namzu/providers/status')) as ProviderView
	}
	private async providerHost(): Promise<RuntimeClient> {
		const client = await this.registry(false)
		if (!client.supportsProviderSetup())
			throw new ExpectedHostAnswer('Update Namzu to a version that can connect providers.')
		return client
	}
	private readonly signInAttempts = new SignInAttempts()

	async customEndpoints(): Promise<CustomEndpointsView | undefined> {
		const client = await this.providerHost()
		if (!client.supportsCustomEndpoints()) return undefined
		return (await client.request('namzu/providers/custom/list')) as CustomEndpointsView
	}
	async customEndpointAction(
		input: CustomEndpointAction,
	): Promise<CustomEndpointsView | { status: CustomEndpointCheck }> {
		const { action, ...params } = input ?? {}
		if (action !== 'add' && action !== 'change' && action !== 'remove' && action !== 'check')
			throw new ExpectedHostAnswer('Choose an endpoint action.')
		const client = await this.providerHost()
		if (!client.supportsCustomEndpoints())
			throw new ExpectedHostAnswer('This engine does not support custom endpoints.')
		try {
			const result = await client.request(`namzu/providers/custom/${action}`, params)
			if (action === 'check') return result as { status: CustomEndpointCheck }
			await this.providersChanged(client)
			return result as CustomEndpointsView
		} catch (error) {
			// The host's endpoint input errors contain no submitted values.
			throw new ExpectedHostAnswer(
				error instanceof Error ? error.message : 'The endpoint action failed.',
			)
		}
	}
	async providerConnections(): Promise<ProviderConnectionView[]> {
		return this.readProviderRows(await this.providerHost())
	}
	private async readProviderRows(client: RuntimeClient): Promise<ProviderConnectionView[]> {
		const rows = readProviderConnections(await client.request('namzu/providers/connections'))
		if (!client.supportsProviderSignIn()) return rows
		const supported = await client
			.request('namzu/providers/signin/available')
			.catch(() => undefined)
		return Array.isArray(supported)
			? rows.map((row) => (supported.includes(row.id) ? { ...row, canSignIn: true } : row))
			: rows
	}
	async startProviderSignIn(
		provider: unknown,
		open: (url: string, attemptId: string) => Promise<void>,
		options: { way?: unknown; onReturn?: () => void } = {},
	) {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 100)
			throw new ExpectedHostAnswer('Choose a provider.')
		const client = await this.providerHost()
		if (!client.supportsProviderSignIn())
			throw new ExpectedHostAnswer('This engine does not offer provider sign-in.')
		return this.signInAttempts.start(
			provider.trim(),
			{
				start: async (providerId, way) => {
					try {
						return await client.request('namzu/providers/signin/start', {
							providerId,
							...(way ? { way } : {}),
						})
					} catch {
						throw new ExpectedHostAnswer('Could not start sign-in. Try again.')
					}
				},
				status: (attemptId) => client.request('namzu/providers/signin/status', { attemptId }),
				cancel: (attemptId) =>
					client.request('namzu/providers/signin/cancel', { attemptId }, 5_000),
				complete: (attemptId, code) =>
					client.request('namzu/providers/signin/complete', { attemptId, code }),
				refresh: async () => {
					// An engine is told that someone signed in: an open conversation may hold the
					// account before, and is built again at its next message.
					const signedIn = { signedIn: true }
					await client.request('namzu/providers/refresh', signedIn)
					await this.providersChanged(client, signedIn)
				},
				// The Microsoft sign-in lives in a window of Namzu's own; with no window there is no sign-in.
				...(provider.trim() === 'm365copilot' ? { browserRequired: true } : {}),
			},
			open,
			{
				...(options.way === 'code' ? { way: 'code' as const } : {}),
				...(options.onReturn ? { onReturn: options.onReturn } : {}),
			},
		)
	}
	/** Remove Namzu's own sign-in for a provider that has one to remove, then list the rows again. */
	async signOutProvider(provider: unknown): Promise<ProviderConnectionView[]> {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 100)
			throw new ExpectedHostAnswer('Choose a provider.')
		const client = await this.providerHost()
		if (!client.supportsProviderSignOut())
			throw new ExpectedHostAnswer('This engine cannot sign out here. Update Namzu.')
		try {
			await client.request('namzu/providers/signin/signout', { providerId: provider.trim() })
		} catch {
			throw new ExpectedHostAnswer('Could not sign out. Try again.')
		}
		this.signInAttempts.signedOut(provider.trim())
		// Other engines' conversations may hold the account too: the sign-ins changed for them as well.
		return this.providersChanged(client, { signedIn: true })
	}
	/** An account's or a connector's sign-in is under way. */
	get signInWaiting(): boolean {
		return this.signInAttempts.waiting
	}
	providerSignInStatus(attemptId: unknown) {
		return this.signInAttempts.status(attemptId)
	}
	cancelProviderSignIn(attemptId: unknown) {
		return this.signInAttempts.cancel(attemptId)
	}
	completeProviderSignIn(attemptId: unknown, code: unknown) {
		return this.signInAttempts.complete(attemptId, code)
	}
	/** The key goes straight to the CLI's private store; this process neither keeps nor logs it. */
	async saveProviderKey(provider: unknown, apiKey: unknown): Promise<ProviderConnectionView[]> {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 400)
			throw new Error('Choose a provider.')
		if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Paste an API key.')
		if (apiKey.length > 4096) throw new Error('That is too long to be an API key.')
		const client = await this.providerHost()
		await client.request('namzu/providers/save_key', { provider, apiKey: apiKey.trim() })
		return this.providersChanged(client)
	}
	/** The engine's own list of settings and their saved values. Secrets never come back. */
	async configSettings(projectId?: unknown): Promise<ConfigSettingsView> {
		// The engine reads the project's own config file from its working folder, so the question
		// goes to the open project's engine; with none open, the registry engine answers.
		let project: Project | undefined
		try {
			if (projectId !== undefined && projectId !== null) project = this.project(projectId)
		} catch {
			// A project that is gone or not connected leaves the settings readable without it.
		}
		const registry = await this.providerHost()
		const client = project && !project.view.palId ? project.client : registry
		let view: ConfigSettingsView
		try {
			view = readConfigSettingsView(await client.request('namzu/config/get'))
		} catch (failure) {
			if (client === registry) throw failure
			view = readConfigSettingsView(await registry.request('namzu/config/get'))
		}
		this.watchConfigFile(view.file)
		return view
	}
	private configWatch: { file: string; close: () => void } | undefined
	/**
	 * Tells the windows when the engine's config file changes on disk, so Settings shows an edit
	 * made elsewhere. It watches the file's folder (an editor that replaces the file keeps working),
	 * waits for the burst of writes to settle, and holds nothing open on the process's behalf.
	 * Only the user file Settings writes is watched; an edit to a project's own config file shows
	 * when the window next takes focus, which reads the settings again.
	 */
	private watchConfigFile(file: string): void {
		if (!file || this.configWatch?.file === file) return
		this.configWatch?.close()
		this.configWatch = undefined
		try {
			const name = basename(file)
			let timer: ReturnType<typeof setTimeout> | undefined
			const watcher = watch(dirname(file), { persistent: false }, (_kind, changed) => {
				if (changed && String(changed) !== name) return
				if (timer) clearTimeout(timer)
				timer = setTimeout(() => this.emit({ kind: 'config-file-changed' }), 150)
			})
			watcher.on('error', () => undefined)
			this.configWatch = {
				file,
				close: () => {
					if (timer) clearTimeout(timer)
					watcher.close()
				},
			}
		} catch {
			// A folder that cannot be watched only costs the refresh on focus.
		}
	}
	/**
	 * The skills the engine finds: for a project, as that project's engine sees them (built-in, the
	 * person's and the project's); with no project, the person's own. Names and tiers only. Null
	 * where the engine does not know the question.
	 */
	async installedSkills(projectId?: unknown): Promise<InstalledSkillsView | null> {
		let client: RuntimeClient
		const project =
			projectId === undefined || projectId === null ? undefined : this.project(projectId)
		if (project && !project.view.palId) client = project.client
		else client = await this.registry(false)
		if (!client.supportsSkillsList()) return null
		const result = await client.request('namzu/skills/list', {})
		if (project && !project.view.palId && this.projects.get(project.view.id) !== project)
			return null
		return readInstalledSkills(result)
	}
	/** The client that answers skill questions for a project (or the person's own), or null without the catalog. */
	private async skillsClient(
		projectId: unknown,
	): Promise<{ client: RuntimeClient; current: () => boolean } | null> {
		const project =
			projectId === undefined || projectId === null ? undefined : this.project(projectId)
		const client = project && !project.view.palId ? project.client : await this.registry(false)
		if (!client.supportsSkillsCatalog()) return null
		return {
			client,
			current: () =>
				!project ||
				project.view.palId !== undefined ||
				this.projects.get(project.view.id) === project,
		}
	}
	/** Every skill with what the Customize page shows of it; null where the engine does not know the question. */
	async skillCatalog(projectId?: unknown): Promise<SkillCatalogView | null> {
		const skills = await this.skillsClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/catalog', {})
		return skills.current()
			? {
					...readSkillCatalog(result),
					canManage: skills.client.supportsSkillsManage(),
					canChange: skills.client.supportsSkillsChange(),
				}
			: null
	}
	/** The files in one skill's folder. */
	async skillFiles(name: unknown, projectId?: unknown): Promise<SkillFilesView | null> {
		if (typeof name !== 'string' || !name.trim() || name.length > 200)
			throw new Error('Invalid skill name.')
		const skills = await this.skillsClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/files', { name })
		return skills.current() ? readSkillFiles(result) : null
	}
	/** One text file of a skill's folder. */
	async skillFile(
		name: unknown,
		path: unknown,
		projectId?: unknown,
	): Promise<SkillFileTextView | null> {
		if (typeof name !== 'string' || !name.trim() || name.length > 200)
			throw new Error('Invalid skill name.')
		if (typeof path !== 'string' || !path.trim() || path.length > 512)
			throw new Error('Invalid file path.')
		const skills = await this.skillsClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/read_file', { name, path })
		return skills.current() ? readSkillFileText(result) : null
	}
	/** The client that adds, makes and removes skills, or null when the engine cannot. */
	private async skillsManageClient(
		projectId: unknown,
	): Promise<{ client: RuntimeClient; current: () => boolean } | null> {
		const project =
			projectId === undefined || projectId === null ? undefined : this.project(projectId)
		const client = project && !project.view.palId ? project.client : await this.registry(false)
		if (!client.supportsSkillsManage()) return null
		return {
			client,
			current: () =>
				!project ||
				project.view.palId !== undefined ||
				this.projects.get(project.view.id) === project,
		}
	}
	/**
	 * Reads what the person chose and says what each would do; writes nothing. The paths come from
	 * main's registry, never from the page. Null where the engine cannot.
	 */
	async stageSkills(paths: string[], projectId?: unknown): Promise<SkillStageView | null> {
		const skills = await this.skillsManageClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/stage', { paths })
		return skills.current() ? readSkillStage(result) : null
	}
	/** Writes the staged skills the person said yes to. */
	async installSkills(change: unknown, projectId?: unknown): Promise<SkillInstallView | null> {
		const row = change && typeof change === 'object' ? (change as Record<string, unknown>) : {}
		if (
			typeof row.stageId !== 'string' ||
			(row.scope !== 'user' && row.scope !== 'project') ||
			Object.keys(row).some((key) => !['stageId', 'scope', 'replace', 'accept'].includes(key))
		)
			throw new Error('Invalid skill install.')
		const skills = await this.skillsManageClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/install', {
			stageId: row.stageId,
			scope: row.scope,
			replace: row.replace ?? [],
			accept: row.accept ?? [],
		})
		return skills.current() ? readSkillInstall(result) : null
	}
	/** Makes a skill from the form's three fields. */
	async createSkill(change: unknown, projectId?: unknown): Promise<SkillCreateView | null> {
		const row = change && typeof change === 'object' ? (change as Record<string, unknown>) : {}
		if (
			typeof row.name !== 'string' ||
			typeof row.description !== 'string' ||
			typeof row.instructions !== 'string' ||
			(row.scope !== 'user' && row.scope !== 'project') ||
			(row.replace !== undefined && typeof row.replace !== 'boolean') ||
			Object.keys(row).some(
				(key) => !['name', 'description', 'instructions', 'scope', 'replace'].includes(key),
			)
		)
			throw new Error('Invalid skill.')
		const skills = await this.skillsManageClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/create', row)
		return skills.current() ? readSkillCreate(result) : null
	}
	async changeSkill(change: unknown, projectId?: unknown): Promise<SkillChangeView | null> {
		if (!change || typeof change !== 'object' || Array.isArray(change))
			throw new Error('Invalid skill change.')
		if (projectId != null && this.project(projectId).view.palId)
			throw new Error('Pals do not change the host skills.')
		const skills = await this.skillsClient(projectId)
		if (!skills?.client.supportsSkillsChange() || !skills.current()) return null
		const result = await skills.client.request(
			'namzu/skills/change',
			change as Record<string, unknown>,
		)
		return skills.current() ? readSkillChange(result) : null
	}
	/** Moves a skill the person added into the engine's backups folder. */
	async removeSkill(
		name: unknown,
		tier: unknown,
		projectId?: unknown,
	): Promise<SkillRemoveView | null> {
		if (typeof name !== 'string' || !name.trim() || name.length > 200)
			throw new Error('Invalid skill name.')
		if (tier !== 'user' && tier !== 'project') throw new Error('Invalid skill place.')
		const skills = await this.skillsManageClient(projectId)
		if (!skills) return null
		const result = await skills.client.request('namzu/skills/remove', {
			name,
			tier,
		})
		return skills.current() ? readSkillRemove(result) : null
	}
	/** The client that adds marketplaces and installs plugins, or null when the engine cannot. */
	private async pluginsManageClient(
		projectId: unknown,
		needs?: 'marketplaceReview',
	): Promise<{ client: RuntimeClient; current: () => boolean } | null> {
		const project =
			projectId === undefined || projectId === null ? undefined : this.project(projectId)
		const client = project && !project.view.palId ? project.client : await this.registry(false)
		if (!client.supportsPluginsManage()) return null
		if (needs === 'marketplaceReview' && !client.supportsMarketplaceReview()) return null
		return {
			client,
			current: () =>
				!project ||
				project.view.palId !== undefined ||
				this.projects.get(project.view.id) === project,
		}
	}
	/**
	 * One plugin or marketplace request: the keys the page may send are checked here, the engine
	 * answers, and the answer is read by `read`. Null where the engine cannot.
	 */
	private async pluginRequest<T>(
		method: string,
		change: unknown,
		shape: {
			allowed: readonly string[]
			required: readonly string[]
			what: string
			check?: (row: Record<string, unknown>) => boolean
		},
		read: (value: unknown) => T | null,
		projectId: unknown,
		needs?: 'marketplaceReview',
	): Promise<T | null> {
		const row =
			change && typeof change === 'object' && !Array.isArray(change)
				? (change as Record<string, unknown>)
				: undefined
		if (
			!row ||
			Object.keys(row).some((key) => !shape.allowed.includes(key)) ||
			shape.required.some((key) => row[key] === undefined) ||
			(row.opId !== undefined && (typeof row.opId !== 'string' || !OP_ID_PATTERN.test(row.opId))) ||
			(row.scope !== undefined &&
				row.scope !== 'user' &&
				row.scope !== 'project' &&
				row.scope !== 'local') ||
			(shape.check !== undefined && !shape.check(row))
		)
			throw new Error(`Invalid ${shape.what}.`)
		const plugins = await this.pluginsManageClient(projectId, needs)
		if (!plugins) return null
		const result = await plugins.client.request(method, row)
		return plugins.current() ? read(result) : null
	}
	async previewMarketplace(
		source: unknown,
		projectId?: unknown,
	): Promise<MarketplacePreviewView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/preview',
			{ source },
			{
				allowed: ['source'],
				required: ['source'],
				what: 'marketplace address',
				check: (r) =>
					typeof r.source === 'string' && r.source.trim() !== '' && r.source.length <= 4096,
			},
			readMarketplacePreview,
			projectId,
		)
	}
	async reviewMarketplace(
		source: unknown,
		opId?: unknown,
		projectId?: unknown,
	): Promise<MarketplaceReviewView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/review',
			{ source, ...(opId !== undefined ? { opId } : {}) },
			{
				allowed: ['source', 'opId'],
				required: ['source'],
				what: 'marketplace address',
				check: (r) =>
					typeof r.source === 'string' && r.source.trim() !== '' && r.source.length <= 4096,
			},
			readMarketplaceReview,
			projectId,
			'marketplaceReview',
		)
	}
	async addMarketplace(change: unknown, projectId?: unknown): Promise<MarketplaceAddView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/add',
			change,
			{
				allowed: ['source', 'scope', 'accepted', 'commit', 'digest', 'opId'],
				required: ['source', 'scope', 'accepted'],
				what: 'marketplace',
				check: (r) =>
					typeof r.source === 'string' &&
					r.source.length <= 4096 &&
					r.accepted === 'marketplace-v1',
			},
			readMarketplaceAdd,
			projectId,
		)
	}
	async marketplaces(projectId?: unknown): Promise<MarketplaceListView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/list',
			{},
			{ allowed: [], required: [], what: 'marketplace list' },
			readMarketplaceList,
			projectId,
		)
	}
	async removeMarketplace(
		change: unknown,
		projectId?: unknown,
	): Promise<MarketplaceRemoveView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/remove',
			change,
			{
				allowed: ['name', 'confirm'],
				required: ['name', 'confirm'],
				what: 'marketplace removal',
				check: (r) => typeof r.name === 'string' && r.name.length <= 64 && r.confirm === true,
			},
			readMarketplaceRemove,
			projectId,
		)
	}
	async updateMarketplaces(
		change: unknown,
		projectId?: unknown,
	): Promise<MarketplaceUpdateView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/update',
			change ?? {},
			{
				allowed: ['name', 'opId'],
				required: [],
				what: 'marketplace update',
				check: (r) => r.name === undefined || (typeof r.name === 'string' && r.name.length <= 64),
			},
			readMarketplaceUpdate,
			projectId,
		)
	}
	async availablePlugins(
		marketplace: unknown,
		projectId?: unknown,
	): Promise<MarketplaceAvailableView | null> {
		return this.pluginRequest(
			'namzu/marketplaces/available',
			{ marketplace },
			{
				allowed: ['marketplace'],
				required: ['marketplace'],
				what: 'marketplace name',
				check: (r) => typeof r.marketplace === 'string' && r.marketplace.length <= 64,
			},
			readMarketplaceAvailable,
			projectId,
		)
	}
	async planPlugin(change: unknown, projectId?: unknown): Promise<PluginPlanView | null> {
		return this.pluginRequest(
			'namzu/plugins/plan',
			change,
			{
				allowed: ['id', 'stageId', 'scope', 'opId'],
				required: ['scope'],
				what: 'plugin plan',
				check: (r) =>
					(r.id === undefined) !== (r.stageId === undefined) &&
					(r.id === undefined || (typeof r.id === 'string' && r.id.length <= 200)) &&
					(r.stageId === undefined || (typeof r.stageId === 'string' && r.stageId.length <= 100)),
			},
			readPluginPlan,
			projectId,
		)
	}
	/** Reads a chosen plugin aside. The path comes from main's registry, never from the page. */
	async stagePlugin(
		path: string,
		opId?: unknown,
		projectId?: unknown,
	): Promise<PluginStageView | null> {
		return this.pluginRequest(
			'namzu/plugins/stage',
			{ path, ...(opId === undefined ? {} : { opId }) },
			{
				allowed: ['path', 'opId'],
				required: ['path'],
				what: 'plugin file',
				check: (r) => typeof r.path === 'string' && r.path.length <= 4096,
			},
			readPluginStage,
			projectId,
		)
	}
	async installPlugin(change: unknown, projectId?: unknown): Promise<PluginInstallView | null> {
		return this.pluginRequest(
			'namzu/plugins/install',
			change,
			{
				allowed: ['planId', 'digest', 'scope', 'consent', 'enableLoading', 'opId'],
				required: ['planId', 'digest', 'scope', 'consent'],
				what: 'plugin install',
				check: (r) =>
					typeof r.planId === 'string' &&
					r.planId.length <= 100 &&
					typeof r.digest === 'string' &&
					/^[0-9a-fA-F]{64}$/.test(r.digest) &&
					r.consent === true &&
					(r.enableLoading === undefined || typeof r.enableLoading === 'boolean'),
			},
			readPluginInstall,
			projectId,
		)
	}
	async enablePlugin(change: unknown, projectId?: unknown): Promise<PluginEnableView | null> {
		return this.pluginRequest(
			'namzu/plugins/enable',
			change,
			{
				allowed: ['id', 'scope', 'enabled'],
				required: ['id', 'scope', 'enabled'],
				what: 'plugin choice',
				check: (r) =>
					typeof r.id === 'string' && r.id.length <= 200 && typeof r.enabled === 'boolean',
			},
			readPluginEnable,
			projectId,
		)
	}
	async checkPluginUpdate(
		change: unknown,
		projectId?: unknown,
	): Promise<PluginUpdateCheckView | null> {
		return this.pluginRequest(
			'namzu/plugins/update_check',
			change,
			{
				allowed: ['id', 'opId'],
				required: ['id'],
				what: 'plugin update check',
				check: (r) => typeof r.id === 'string' && r.id.length <= 200,
			},
			readPluginUpdateCheck,
			projectId,
		)
	}
	async updatePlugin(change: unknown, projectId?: unknown): Promise<PluginUpdateView | null> {
		return this.pluginRequest(
			'namzu/plugins/update',
			change,
			{
				allowed: ['id', 'acceptDigest', 'opId'],
				required: ['id'],
				what: 'plugin update',
				check: (r) =>
					typeof r.id === 'string' &&
					r.id.length <= 200 &&
					(r.acceptDigest === undefined ||
						(typeof r.acceptDigest === 'string' && /^[0-9a-fA-F]{64}$/.test(r.acceptDigest))),
			},
			readPluginUpdate,
			projectId,
		)
	}
	async uninstallPlugin(change: unknown, projectId?: unknown): Promise<PluginUninstallView | null> {
		return this.pluginRequest(
			'namzu/plugins/uninstall',
			change,
			{
				allowed: ['id', 'scope', 'deleteData', 'deleteExtensionData', 'confirm'],
				required: ['id', 'scope', 'confirm'],
				what: 'plugin removal',
				check: (r) =>
					typeof r.id === 'string' &&
					r.id.length <= 200 &&
					r.confirm === true &&
					(r.deleteData === undefined || typeof r.deleteData === 'boolean') &&
					(r.deleteExtensionData === undefined || typeof r.deleteExtensionData === 'boolean'),
			},
			readPluginUninstall,
			projectId,
		)
	}
	/** Stops a long step by the id the page named it with; false when nothing by that id was running. */
	async cancelOp(opId: unknown, projectId?: unknown): Promise<boolean> {
		if (typeof opId !== 'string' || !OP_ID_PATTERN.test(opId)) throw new Error('Invalid opId.')
		// The step runs on the client it started on: a project's own host holds its ops.
		const plugins = await this.pluginsManageClient(projectId)
		if (!plugins) return false
		return (
			readOpCancel(await plugins.client.request('namzu/ops/cancel', { opId }))?.cancelled === true
		)
	}
	private async instructionsHost(): Promise<RuntimeClient> {
		const client = await this.registry(false)
		if (!client.supportsStandingInstructions())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that can change standing instructions here.',
			)
		return client
	}
	/** The person's own instructions every conversation starts from; null where the engine cannot say. */
	async standingInstructions(): Promise<StandingInstructionsView | null> {
		const client = await this.registry(false)
		if (!client.supportsStandingInstructions()) return null
		return readStandingInstructions(await client.request('namzu/instructions/get', {}))
	}
	async saveStandingInstructions(
		text: unknown,
		revision?: unknown,
	): Promise<StandingInstructionsView> {
		if (typeof text !== 'string' || text.length > 100_000) throw new Error('Invalid text.')
		if (revision !== undefined && (typeof revision !== 'string' || revision.length > 200))
			throw new Error('Invalid revision.')
		const client = await this.instructionsHost()
		return readStandingInstructions(
			await client.request('namzu/instructions/set', {
				text,
				...(revision === undefined ? {} : { revision }),
			}),
		)
	}
	/** The engine that serves one project's folder, when it can show saved memory. */
	private memoryHost(projectId: unknown): RuntimeClient | undefined {
		const project = this.project(projectId)
		if (project.view.palId || !project.client.supportsSavedMemory()) return undefined
		return project.client
	}
	/** The memories saved for a project; null where the engine cannot show them. */
	async savedMemories(projectId: unknown): Promise<SavedMemoriesView | null> {
		const client = this.memoryHost(projectId)
		if (!client) return null
		return readSavedMemories(await client.request('namzu/memory/list', {}))
	}
	async readSavedMemory(projectId: unknown, id: unknown): Promise<SavedMemoryDetail> {
		const client = this.memoryHost(projectId)
		if (!client || typeof id !== 'string')
			throw new ExpectedHostAnswer('This memory cannot be read here.')
		return readSavedMemoryDetail(await client.request('namzu/memory/read', { id }))
	}
	async updateSavedMemory(
		projectId: unknown,
		change: { id?: unknown; revision?: unknown; text?: unknown; title?: unknown },
	): Promise<SavedMemoryOutcome> {
		const client = this.memoryHost(projectId)
		if (!client) throw new ExpectedHostAnswer('This memory cannot be changed here.')
		return readSavedMemoryOutcome(
			await client.request('namzu/memory/update', {
				id: change.id,
				revision: change.revision,
				text: change.text,
				...(change.title === undefined ? {} : { title: change.title }),
			}),
		)
	}
	async deleteSavedMemory(
		projectId: unknown,
		change: { id?: unknown; revision?: unknown },
	): Promise<SavedMemoryOutcome> {
		const client = this.memoryHost(projectId)
		if (!client) throw new ExpectedHostAnswer('This memory cannot be deleted here.')
		return readSavedMemoryOutcome(
			await client.request('namzu/memory/delete', { id: change.id, revision: change.revision }),
		)
	}
	/** Which browser the engine would drive on this computer; null where the engine does not know the question. */
	async engineBrowser(): Promise<EngineBrowserView | null> {
		const client = await this.registry(false)
		if (!client.supportsBrowserStatus()) return null
		return readEngineBrowser(await client.request('namzu/browser/status', {}))
	}
	/**
	 * The Decision model section: where it runs, its points, and (only when the engine declares that
	 * a model can run on this computer) what this computer offers. Null where the engine predates it.
	 */
	async decisionModel(options?: unknown): Promise<DecisionModelView | null> {
		const client = await this.registry(false)
		if (!client.supportsDecisionModel()) return null
		// The fuller look at this computer is asked for only by the offer's Yes, and only of an engine
		// that knows the field (the one that makes the offer).
		const fuller =
			client.supportsDecisionOffer() &&
			options !== null &&
			typeof options === 'object' &&
			(options as { otherGpu?: unknown }).otherGpu === true
		const sessionId =
			options !== null && typeof options === 'object'
				? (options as { sessionId?: unknown }).sessionId
				: undefined
		return this.decisionView(
			client,
			await client.request(
				'namzu/decision/read',
				{
					...(fuller ? { otherGpu: true } : {}),
					// The conversation in front, for an engine that keeps a pause per conversation.
					...(client.supportsDecisionSubscription() && typeof sessionId === 'string'
						? { sessionId }
						: {}),
				},
				15_000,
			),
		)
	}
	private decisionView(client: RuntimeClient, answer: unknown): DecisionModelView | null {
		const view = readDecisionModel(answer)
		// The engine declares a model can run on this computer by offering to download one.
		if (view && !client.supportsDecisionLocal()) view.local = undefined
		// Likewise a list of subscriptions from an engine that did not declare the capability is dropped.
		if (view && !client.supportsDecisionSubscription()) view.subscriptions = undefined
		return view
	}
	async changeDecisionModel(change: unknown): Promise<DecisionModelView> {
		const client = await this.registry(false)
		if (!client.supportsDecisionModel())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that can change the decision model here.',
			)
		const row = (change && typeof change === 'object' ? change : {}) as Record<string, unknown>
		const params: Record<string, unknown> = {}
		const copy = (keys: readonly string[]) => {
			for (const key of keys) {
				const value = row[key]
				if (value === undefined) continue
				if (typeof value !== 'string' || value.length > 2048)
					throw new Error('Invalid decision model change.')
				params[key] = value
			}
		}
		if (row.point !== undefined) {
			if (
				!DECISION_POINTS.some((point) => point === row.point) ||
				(row.mode !== 'on' && row.mode !== 'off')
			)
				throw new Error('Invalid decision model change.')
			params.point = row.point
			params.mode = row.mode
		} else if (row.place === 'off') params.place = 'off'
		else if (row.place === 'local') {
			params.place = 'local'
			copy(['url', 'model'])
		} else if (row.place === 'subscription') {
			if (row.route !== 'codex' || !client.supportsDecisionSubscription())
				throw new Error('Invalid decision model change.')
			params.place = 'subscription'
			params.route = row.route
		} else if (row.place === 'api') {
			if (
				row.kind !== 'azure' &&
				row.kind !== 'http' &&
				row.kind !== 'openrouter' &&
				row.kind !== 'openai'
			)
				throw new Error('Invalid decision model change.')
			params.place = 'api'
			params.kind = row.kind
			copy(['endpoint', 'deployment', 'url', 'model', 'key', 'keyEnv'])
		} else throw new Error('Invalid decision model change.')
		const view = this.decisionView(
			client,
			await client.request('namzu/decision/set', params, 20_000),
		)
		if (!view) throw new Error('The decision model did not answer in a form this app can read.')
		return view
	}
	async testDecisionModel(request?: unknown): Promise<DecisionModelTestResult> {
		const client = await this.registry(false)
		if (!client.supportsDecisionModel())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that can test the decision model here.',
			)
		// Loading a model on this computer is its own step with a wait longer than the engine's limit
		// for it; the test after it is a question that is short on a loaded model.
		const warm =
			request && typeof request === 'object' && (request as { warm?: unknown }).warm === true
		return readDecisionTest(
			await client.request(
				'namzu/decision/test',
				warm ? { warm: true } : {},
				warm ? DECISION_WARM_WAIT_MS : DECISION_TEST_WAIT_MS,
			),
		)
	}
	/**
	 * Whether the offer at the first computer-use step is due. Null where the engine predates it, so
	 * the app asks nothing; it is due once, and again a day after Not now.
	 */
	async decisionOffer(sessionId?: unknown): Promise<DecisionOfferView | null> {
		const client = await this.registry(false)
		if (!client.supportsDecisionOffer() || !client.supportsDecisionModel()) return null
		return readDecisionOffer(
			await client.request(
				'namzu/decision/offer',
				typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 200
					? { sessionId }
					: {},
				15_000,
			),
		)
	}
	/** Remembers the answer: `later` asks again after a day, `never` does not ask again. */
	async answerDecisionOffer(answer: unknown): Promise<void> {
		if (answer !== 'later' && answer !== 'never') throw new Error('Invalid answer.')
		const client = await this.registry(false)
		if (!client.supportsDecisionOffer()) return
		await client.request('namzu/decision/offer_answer', { answer }, 15_000)
	}
	/** "Set it up for me": null where the engine predates it. The engine writes the message from this computer's facts. */
	async decisionSetup(recipe: unknown): Promise<DecisionSetupStart | null> {
		if (typeof recipe !== 'string' || recipe.length === 0 || recipe.length > 60)
			throw new Error('Invalid setup.')
		const client = await this.registry(false)
		if (!client.supportsDecisionSetup()) return null
		return readDecisionSetupStart(await client.request('namzu/decision/setup', { recipe }, 30_000))
	}
	/** One look at the engine for that job. A connect and a test can take a model's whole load time. */
	async checkDecisionSetup(request: unknown): Promise<DecisionSetupCheck | null> {
		const row =
			request && typeof request === 'object' ? (request as Record<string, unknown>) : undefined
		const recipe = row?.recipe
		const model = row?.model
		const giveUp = row?.giveUp
		const use = row?.use
		const job = row?.job
		const cancel = row?.cancel
		if (
			typeof recipe !== 'string' ||
			typeof model !== 'string' ||
			(giveUp !== undefined && typeof giveUp !== 'string') ||
			(use !== undefined && typeof use !== 'boolean') ||
			(job !== undefined && (typeof job !== 'string' || job.length === 0 || job.length > 80)) ||
			(cancel !== undefined && typeof cancel !== 'boolean')
		)
			throw new Error('Invalid setup check.')
		const client = await this.registry(false)
		if (!client.supportsDecisionSetup()) return null
		return readDecisionSetupCheck(
			await client.request(
				'namzu/decision/setup_check',
				{
					recipe,
					model,
					...(giveUp ? { giveUp } : {}),
					...(use ? { use: true } : {}),
					...(job ? { job } : {}),
					...(cancel ? { cancel: true } : {}),
				},
				DECISION_WARM_WAIT_MS + DECISION_TEST_WAIT_MS,
			),
		)
	}
	private readonly decisionDownloads = new Set<string>()
	/** Stops a download of that model; false when none was running or the engine cannot. */
	async cancelDecisionModelGet(id: unknown): Promise<boolean> {
		if (typeof id !== 'string' || id.length === 0 || id.length > 80) return false
		const client = await this.registry(false)
		if (!client.supportsDecisionLocal()) return false
		const answer = (await client.request('namzu/decision/get_cancel', { id }, 15_000)) as {
			cancelled?: unknown
		} | null
		return answer?.cancelled === true
	}
	async getDecisionModel(request: unknown): Promise<DecisionModelGetResult> {
		const client = await this.registry(false)
		if (!client.supportsDecisionLocal())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that can download a decision model here.',
			)
		const row = (request && typeof request === 'object' ? request : {}) as Record<string, unknown>
		if (typeof row.id !== 'string' || typeof row.url !== 'string' || row.confirmed !== true)
			throw new ExpectedHostAnswer('Confirm the download first.')
		// A model is several gigabytes, so this request has no time limit of its own: the engine stops
		// a download that goes quiet, and the page stops it when it closes.
		const id = row.id
		this.decisionDownloads.add(id)
		try {
			return readDecisionGet(
				await client.request('namzu/decision/get', { id, url: row.url, confirmed: true }, 0),
			)
		} finally {
			this.decisionDownloads.delete(id)
		}
	}
	private async userServersHost(): Promise<RuntimeClient> {
		const client = await this.registry(false)
		if (!client.supportsUserMcpServers())
			throw new ExpectedHostAnswer('Update Namzu to a version that can change connectors here.')
		return client
	}
	/** The tool servers in the person's own config file, as the form edits them. */
	async userMcpServers(): Promise<UserMcpServersView> {
		const client = await this.userServersHost()
		return userServersView(client, await client.request('namzu/mcp/user-servers', {}))
	}
	/** One server of the user's file, whole, for its edit form. */
	async userMcpServer(name: string): Promise<UserMcpServerView | undefined> {
		const client = await this.userServersHost()
		const view = readUserMcpServersView(await client.request('namzu/mcp/user-servers', { name }))
		return view.servers.find((server) => server.name === name)
	}
	async saveUserMcpServer(
		change: UserMcpServerChange,
		dryRun: boolean,
	): Promise<UserMcpServersView> {
		const client = await this.userServersHost()
		return userServersView(
			client,
			await client.request('namzu/mcp/save-user-server', {
				...change,
				...(dryRun ? { dryRun } : {}),
			}),
		)
	}
	/** A project whose own folder a setup can be read from and written to. */
	private importable(view: ProjectView): boolean {
		return (
			view.status === 'ready' &&
			view.trusted &&
			!view.palId &&
			!view.isChat &&
			!view.folderless &&
			existsSync(view.path)
		)
	}
	private async importHost(): Promise<RuntimeClient> {
		const client = await this.registry(false)
		if (!client.supportsSetupImport())
			throw new ExpectedHostAnswer('Update Namzu to a version that can import a setup here.')
		return client
	}
	/**
	 * What another agent program's setup holds that Namzu does not: the folder of one project, or,
	 * with none named, the person's own and every project's.
	 */
	async setupImport(projectId?: string): Promise<SetupImportItem[]> {
		const client = await this.importHost()
		const views = this.listProjects().filter((view) => this.importable(view))
		const projects = projectId === undefined ? views : views.filter((view) => view.id === projectId)
		const items =
			projectId === undefined ? readSetupItems(await client.request(SETUP_DETECT_METHOD, {})) : []
		// Two projects of one name are told apart by where they are.
		const label = (view: ProjectView) =>
			views.filter((other) => other.name === view.name).length > 1
				? `${view.name} (${basename(dirname(view.path))}/${basename(view.path)})`
				: view.name
		for (const view of projects) {
			const found = await client
				.request(SETUP_DETECT_METHOD, { project: view.path, projectOnly: true })
				// One folder that cannot be read does not hide what the others hold.
				.catch(() => ({ items: [] }))
			for (const item of readSetupItems(found))
				items.push({ ...item, projectId: view.id, projectName: label(view) })
		}
		return items
	}
	/** Writes what was ticked; each project's part is written into that project's folder. */
	async applySetupImport(value: unknown): Promise<SetupImportOutcome> {
		if (!Array.isArray(value) || value.length > 500) throw new Error('Invalid import choice.')
		const groups = new Map<string | undefined, SetupImportChoice[]>()
		for (const one of value as SetupImportChoice[]) {
			if (
				typeof one?.id !== 'string' ||
				!Array.isArray(one.names) ||
				(one.projectId !== undefined && typeof one.projectId !== 'string')
			)
				throw new Error('Invalid import choice.')
			groups.set(one.projectId, [...(groups.get(one.projectId) ?? []), one])
		}
		const client = await this.importHost()
		const outcome: SetupImportOutcome = { imported: [], failed: [] }
		let stopped: { error: unknown } | undefined
		for (const [projectId, choices] of groups) {
			try {
				const view = this.listProjects().find((project) => project.id === projectId)
				if (projectId !== undefined && (!view || !this.importable(view)))
					throw new ExpectedHostAnswer('That project is not open any more.')
				const written = readSetupOutcome(
					await client.request(
						SETUP_APPLY_METHOD,
						{
							choices: choices.map(({ id, names }) => ({ id, names })),
							...(view ? { project: view.path, projectOnly: true } : {}),
						},
						0,
					),
				)
				outcome.imported.push(
					...written.imported.map((done) => ({
						...done,
						...(projectId !== undefined ? { projectId } : {}),
					})),
				)
				outcome.failed.push(...written.failed)
			} catch (error) {
				stopped ??= { error }
				const reason = error instanceof Error ? error.message : 'it could not be written'
				outcome.failed.push(
					...choices.flatMap((choice) => choice.names.map((name) => ({ name, reason }))),
				)
			}
		}
		// Only with nothing written does the whole import fail: otherwise what was written is told.
		if (stopped && outcome.imported.length === 0) throw stopped.error
		return outcome
	}
	async removeUserMcpServer(name: string): Promise<UserMcpServersView> {
		const client = await this.userServersHost()
		return userServersView(client, await client.request('namzu/mcp/remove-user-server', { name }))
	}
	async setConfigSetting(path: string, value: unknown): Promise<ConfigSettingsView> {
		const client = await this.providerHost()
		const view = readConfigSettingsView(await client.request('namzu/config/set', { path, value }))
		if (path === 'respectGitignore') {
			this.respectGitignoreCache = undefined
			this.projectFiles.invalidate()
		}
		return view
	}
	async validateConfigSetting(path: string, value: unknown): Promise<void> {
		const client = await this.providerHost()
		await client.request('namzu/config/set', { path, value, dryRun: true })
	}
	async removeProviderKey(provider: unknown): Promise<ProviderConnectionView[]> {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 400)
			throw new Error('Choose a provider.')
		const client = await this.providerHost()
		await client.request('namzu/providers/remove_key', { provider })
		return this.providersChanged(client)
	}
	async testProvider(provider: unknown): Promise<ProviderTestResult> {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 400)
			throw new Error('Choose a provider.')
		const client = await this.providerHost()
		const result = (await client.request('namzu/providers/test', { provider }, 45_000)) as {
			status?: unknown
			cause?: unknown
		}
		if (result?.status === 'ok' || result?.status === 'rejected' || result?.status === 'missing')
			return result.status
		if (
			result?.status === 'unchecked' &&
			(result.cause === 'quota' ||
				result.cause === 'busy' ||
				result.cause === 'down' ||
				result.cause === 'no-answer')
		)
			return result.cause
		return 'unchecked'
	}
	/** Every open project host and every window must see the new set of providers. */
	private async providersChanged(
		registry: RuntimeClient,
		change: { signedIn: boolean } = { signedIn: false },
	): Promise<ProviderConnectionView[]> {
		const clients = new Set<RuntimeClient>()
		for (const project of this.projects.values()) {
			project.providers = undefined
			if (project.view.status === 'ready' && project.client.supportsProviderSetup())
				clients.add(project.client)
		}
		for (const session of this.conversations.values()) session.providers = undefined
		// A sign-in or key change: a read still on its way may be the previous account's, and every
		// saved list is read again.
		this.forgetModelLists('namzu', { keepStored: true })
		clients.delete(registry)
		await Promise.allSettled(
			[...clients].map((client) => client.request('namzu/providers/refresh', change, 10_000)),
		)
		this.emit({ kind: 'providers-changed' })
		return this.readProviderRows(registry)
	}
	async palModels(provider: string): Promise<ModelCatalogueView> {
		return this.hostModels(provider, true)
	}
	/** The names of those models, and what one of them can do: read like `homeProviders`. */
	async homeModels(provider: string): Promise<ModelCatalogueView> {
		return this.hostModels(provider, false)
	}
	async homeModelSettings(provider: string, model: string): Promise<ComposerModelSettings> {
		if (
			typeof provider !== 'string' ||
			!provider.trim() ||
			provider.length > 400 ||
			typeof model !== 'string' ||
			!model.trim() ||
			model.length > 400
		)
			throw new Error('Invalid model choice.')
		return (await (
			await this.registry(false)
		).request('namzu/providers/settings', { provider, model })) as ComposerModelSettings
	}
	private async hostModels(provider: string, requirePals: boolean): Promise<ModelCatalogueView> {
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 400)
			throw new ExpectedHostAnswer('That AI service isn’t available.')
		return (await (
			await this.registry(requirePals)
		).request('namzu/providers/models', {
			provider,
		})) as ModelCatalogueView
	}
	/** Creates in flight and recently finished, by attempt id: a repeated id never makes a second Pal. */
	private readonly creatingPals = new Map<string, Promise<PalView>>()
	private readonly createdPals = new Map<string, PalView>()
	async createPal(input: PalCreateInput): Promise<PalView> {
		const { requestId, ...fields } = input
		if (
			requestId !== undefined &&
			(typeof requestId !== 'string' || !requestId || requestId.length > 100)
		)
			throw new Error('Invalid Pal request.')
		if (requestId) {
			const done = this.createdPals.get(requestId)
			if (done) return done
			const flight = this.creatingPals.get(requestId)
			if (flight) return flight
		}
		const operation = this.createNewPal(fields)
		if (!requestId) return operation
		this.creatingPals.set(requestId, operation)
		try {
			const pal = await operation
			this.createdPals.set(requestId, pal)
			// Only the latest attempts are kept; a repeat comes within moments of the first.
			while (this.createdPals.size > 32) {
				const oldest = this.createdPals.keys().next().value
				if (oldest === undefined) break
				this.createdPals.delete(oldest)
			}
			return pal
		} finally {
			this.creatingPals.delete(requestId)
		}
	}
	private async createNewPal(input: PalInput): Promise<PalView> {
		if (typeof input?.name === 'string') {
			const names = [...this.palRecords.values()]
				.filter((item) => !this.deletedPals.has(item.id))
				.map((item) => item.name)
			if (isDuplicatePalName(input.name, names))
				throw new ExpectedHostAnswer(duplicatePalNameMessage(input.name, names))
		}
		const pal = (await (
			await this.registry()
		).request('namzu/pals/create', { ...input })) as PalView
		this.palRecords.set(pal.id, pal)
		return pal
	}
	async updatePal(
		id: string,
		expectedRevision: number,
		changes: Partial<PalChanges>,
	): Promise<PalView> {
		this.assertPalAvailable(id)
		if (typeof id !== 'string' || this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPals.add(id)
		try {
			const owned = [...this.conversations.values()].filter((item) => item.view.palId === id)
			if (owned.some((item) => item.running || item.queue.some(willRun) || item.permissions.size))
				throw new ExpectedHostAnswer('Stop this Pal’s active work before changing it.')
			for (const item of owned) {
				const jobs = (await this.jobs(item.view.id)) as JobView[]
				if (!Array.isArray(jobs) || jobs.some((job) => job.status === 'running'))
					throw new ExpectedHostAnswer('Stop this Pal’s background work before changing it.')
			}
			const pal = (await (
				await this.registry()
			).request('namzu/pals/update', {
				...changes,
				id,
				expectedRevision,
			})) as PalView
			this.palRecords.set(pal.id, pal)
			return pal
		} finally {
			this.changingPals.delete(id)
		}
	}
	private assertPalAvailable(id: string): void {
		if (typeof id !== 'string' || !id.trim() || id.length > 400) throw new Error('Invalid Pal.')
		if (this.deletedPals.has(id)) throw new ExpectedHostAnswer('This Pal was deleted.')
		if (this.deletingPals.has(id))
			throw new ExpectedHostAnswer('This Pal deletion needs confirmation. Retry deleting it.')
	}
	private assertPalDeletionIdle(id: string, workspace?: string): void {
		this.assertPalComputerForegroundIdle(id)
		if (
			this.openingPals.has(id) ||
			this.startingPalComputers.has(id) ||
			this.startingPalConversations.has(id) ||
			this.changingPalCommunication.has(id) ||
			(workspace && this.projectStarting.has(workspace)) ||
			[...this.conversations.values()].some(
				(item) =>
					item.view.palId === id &&
					(item.reattaching ||
						item.selectionPending ||
						this.changingPlugins.has(item.view.id) ||
						this.archivingConversations.has(item.view.id) ||
						this.pendingConversationRemovals.has(item.view.id)),
			)
		)
			throw new ExpectedHostAnswer('Wait for this Pal’s connection or settings change to finish.')
	}
	async deletePal(id: string, expectedRevision: number): Promise<{ id: string; deleted: true }> {
		if (
			typeof id !== 'string' ||
			!id.trim() ||
			id.length > 400 ||
			!Number.isSafeInteger(expectedRevision) ||
			expectedRevision < 1
		)
			throw new Error('Invalid Pal deletion.')
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		const deletedRevision = this.deletedPals.get(id)
		if (deletedRevision !== undefined) {
			if (deletedRevision !== expectedRevision)
				throw new ExpectedHostAnswer('This Pal changed. Refresh it.')
			return { id, deleted: true }
		}
		this.changingPals.add(id)
		this.advanceComputerAuthority(id)
		try {
			const registry = await this.registry()
			let scope = this.deletingPals.get(id)
			if (scope && scope.expectedRevision !== expectedRevision)
				throw new ExpectedHostAnswer('This Pal changed. Refresh it.')
			if (!scope) {
				const current = (await registry.request('namzu/pals/get', {
					id,
				})) as PalView
				if (!current || current.id !== id || current.revision !== expectedRevision)
					throw new ExpectedHostAnswer('This Pal changed. Refresh it before deleting.')
				this.assertPalDeletionIdle(id, current.workspace)
				const client = await this.controlClient(id, true)
				this.assertPalDeletionIdle(id, current.workspace)
				const computer = await this.computerStatus(client, id)
				if (computer.control?.mode === 'transitioning')
					throw new ExpectedHostAnswer('Wait for this Pal computer’s control change to finish.')
				const projects = [...this.projects.values()].filter((item) => item.view.palId === id)
				const owned = [...this.conversations.values()].filter((item) => item.view.palId === id)
				const claimed = (await client.request('namzu/pals/conversations/list', {
					palId: id,
				})) as {
					id: string
				}[]
				if (!Array.isArray(claimed) || claimed.some((item) => !item || typeof item.id !== 'string'))
					throw new Error('This Pal’s background work could not be verified.')
				const runtimeIds = new Set([
					...claimed.map((item) => item.id),
					...owned.map((item) => item.runtimeSessionId),
				])
				for (const sessionId of runtimeIds) {
					const jobs = (await client.request('namzu/jobs/list', {
						sessionId,
					})) as JobView[]
					if (
						!Array.isArray(jobs) ||
						jobs.some(
							(job) =>
								!job ||
								typeof job.status !== 'string' ||
								job.status === 'running' ||
								job.recoveryRequired,
						)
					)
						throw new ExpectedHostAnswer('Stop this Pal’s background work before deleting it.')
				}
				const latest = (await registry.request('namzu/pals/get', {
					id,
				})) as PalView
				if (
					!latest ||
					latest.id !== id ||
					latest.revision !== expectedRevision ||
					latest.workspace !== current.workspace
				)
					throw new ExpectedHostAnswer('This Pal changed. Refresh it before deleting.')
				this.assertPalDeletionIdle(id, current.workspace)
				if (
					!this.ownedClients.has(client) ||
					!projects.some(
						(item) => item.client === client && this.projects.get(item.view.id) === item,
					)
				)
					throw new ExpectedHostAnswer('This Pal’s connection changed before deleting.')
				const stopped = await this.stopOwnedPalComputer(id, client)
				if (stopped.status !== 'stopped' || stopped.requiresStop)
					throw new Error('The Pal computer did not confirm its stop. Recover it before deleting.')
				this.assertPalDeletionIdle(id, current.workspace)
				for (const ownedClient of new Set(projects.map((item) => item.client)))
					await this.closeClient(ownedClient)
				scope = {
					expectedRevision,
					projectIds: projects.map((item) => item.view.id),
					sessionIds: [
						...new Set([
							...claimed.map((item) => item.id),
							...owned.map((item) => item.view.id),
							...(this.savedDesktop?.conversations ?? [])
								.filter((item) => item.view.palId === id)
								.map((item) => item.view.id),
						]),
					],
				}
				// An uncertain metadata acknowledgement may be retried at the same
				// revision. It never reopens a guest or admits work before confirmation.
				this.deletingPals.set(id, scope)
			}
			const result = (await registry.request('namzu/pals/delete', {
				id,
				expectedRevision,
			})) as {
				id?: unknown
				deleted?: unknown
			}
			if (!result || result.id !== id || result.deleted !== true)
				throw new Error('Pal deletion was not confirmed. Retry deleting it.')
			this.deletedPals.set(id, expectedRevision)
			this.deletingPals.delete(id)
			this.palRecords.delete(id)
			this.unreadPals.delete(id)
			for (const sessionId of scope.sessionIds) this.backgroundWork.invalidate(sessionId)
			for (const projectId of scope.projectIds) {
				this.dropProjectArchivedDrafts(projectId)
				this.projects.delete(projectId)
			}
			for (const projectId of scope.projectIds) this.undoRetries.drop(projectId)
			this.endPanes(scope.sessionIds)
			for (const sessionId of scope.sessionIds) {
				this.conversations.delete(sessionId)
				this.attachmentPreviews.forget(sessionId)
				this.waitingMessages?.forget(sessionId)
			}
			this.attentionChanged()
			const retiredOwners = new Set(scope.sessionIds)
			for (const ownerId of this.projectDrafts.keys()) {
				const owner = projectDraftOwner(ownerId)
				if (owner && scope.projectIds.includes(owner.projectId)) {
					retiredOwners.add(ownerId)
					this.projectDrafts.delete(ownerId)
				}
			}
			for (const [attachmentId, file] of this.attachmentFiles)
				if (retiredOwners.has(file.ownerId)) this.attachmentFiles.delete(attachmentId)
			if (this.savedDesktop)
				this.savedDesktop = {
					...this.savedDesktop,
					projects: this.savedDesktop.projects.filter(
						(item) => !scope.projectIds.includes(item.id),
					),
					conversations: this.savedDesktop.conversations.filter((item) => item.view.palId !== id),
				}
			this.persistDesktop(true)
			this.emit({
				kind: 'pal-deleted',
				palId: id,
				projectIds: scope.projectIds,
				sessionIds: scope.sessionIds,
			})
			return { id, deleted: true }
		} finally {
			this.advanceComputerAuthority(id)
			this.changingPals.delete(id)
		}
	}
	async openPal(id: string): Promise<{
		pal: PalView
		project: ProjectView
		conversations: ConversationView[]
	}> {
		this.assertPalAvailable(id)
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.openingPals.set(id, (this.openingPals.get(id) ?? 0) + 1)
		try {
			return await this.openOwnedPal(id)
		} finally {
			const remaining = (this.openingPals.get(id) ?? 1) - 1
			if (remaining) this.openingPals.set(id, remaining)
			else this.openingPals.delete(id)
		}
	}
	private async openOwnedPal(id: string): Promise<{
		pal: PalView
		project: ProjectView
		conversations: ConversationView[]
	}> {
		this.assertPalAvailable(id)
		const pal = (await (await this.registry()).request('namzu/pals/get', { id })) as PalView
		this.assertPalAvailable(id)
		if (!pal || pal.id !== id) throw new ExpectedHostAnswer('This Pal is unavailable.')
		this.palRecords.set(pal.id, pal)
		const view = await this.openProjectDirectory(pal.workspace, true)
		const project = this.projects.get(view.id)
		if (!project) throw new Error('This Pal could not connect its local workspace.')
		const assertConnected = () => {
			this.assertPalAvailable(id)
			if (this.closing || this.projects.get(view.id) !== project)
				throw new ExpectedHostAnswer('This Pal’s connection changed while opening. Reopen it.')
			if (project.view.status !== 'ready')
				throw new Error(project.view.error ?? 'This Pal could not connect its local workspace.')
			if (
				!project.view.trusted ||
				project.view.palId !== pal.id ||
				project.view.path !== pal.workspace
			)
				throw new Error('This Pal’s workspace ownership could not be verified.')
		}
		assertConnected()
		project.view.palId = pal.id
		project.view.name = pal.name
		let conversations: ConversationView[]
		try {
			conversations = await this.listConversations(view.id)
		} catch (error) {
			assertConnected()
			throw error
		}
		assertConnected()
		return {
			pal,
			project: { ...project.view },
			conversations,
		}
	}
	async palComputer(id: string): Promise<PalComputerView> {
		return this.computerStatus(await this.controlClient(id, true), id)
	}
	private advanceComputerAuthority(id: string): void {
		this.computerAuthorityEpochs.set(id, (this.computerAuthorityEpochs.get(id) ?? 0) + 1)
	}
	private async computerStatus(client: RuntimeClient, id: string): Promise<PalComputerView> {
		const epoch = this.computerAuthorityEpochs.get(id) ?? 0
		const state = (await client.request('namzu/pals/computer/status', {
			palId: id,
		})) as PalComputerView
		if (!client.supportsPalComputerControl())
			return { ...state, control: { supported: false, mode: 'unavailable' } }
		if (
			this.closing ||
			this.changingPals.has(id) ||
			epoch !== (this.computerAuthorityEpochs.get(id) ?? 0)
		)
			return state
		if (state.control?.mode === 'operator' && state.generation)
			this.operatorComputers.set(id, state.generation)
		else if (state.control?.mode === 'pal' || state.status === 'stopped')
			this.operatorComputers.delete(id)
		return state
	}
	private async controlClient(id: string, reuseReady: boolean): Promise<RuntimeClient> {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		this.assertPalAvailable(id)
		if (reuseReady) {
			const owned = [...this.projects.values()].find(
				({ view, client }) =>
					view.palId === id &&
					view.status === 'ready' &&
					view.trusted &&
					this.ownedClients.has(client),
			)
			if (owned) return this.project(owned.view.id).client
		}
		const { project } = await this.openOwnedPal(id)
		return this.project(project.id).client
	}
	private async controlledComputer(
		id: string,
		generation: string,
		expectedMode: 'pal' | 'operator',
		reuseReady = false,
	): Promise<RuntimeClient> {
		if (
			typeof generation !== 'string' ||
			!/^[1-9][0-9]{0,15}$/.test(generation) ||
			!Number.isSafeInteger(Number(generation))
		)
			throw new Error('Invalid Pal computer generation.')
		const client = await this.controlClient(id, reuseReady)
		if (!client.supportsPalComputerControl())
			throw new ExpectedHostAnswer('This computer can’t be controlled from Namzu.')
		const current = await this.computerStatus(client, id)
		if (
			current.status !== 'ready' ||
			current.generation !== generation ||
			!current.control?.supported
		)
			throw new ExpectedHostAnswer(
				'This Pal computer changed. Refresh its status before changing control.',
			)
		if (current.control.mode !== expectedMode)
			throw new ExpectedHostAnswer('This Pal computer’s control changed. Refresh its status.')
		return client
	}
	async takeOverPalComputer(id: string, generation: string): Promise<PalComputerView> {
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPals.add(id)
		this.advanceComputerAuthority(id)
		try {
			// Verify the exact current computer before cancelling any owned work.
			const client = await this.controlledComputer(id, generation, 'pal')
			const owned = [...this.conversations.values()].filter((item) => item.view.palId === id)
			for (const item of owned) {
				if (item.running) {
					const settled = item.runSettled
					if (!settled) throw new Error('Namzu couldn’t confirm that this Pal finished its reply.')
					await this.cancel(item.view.id)
					await settled
				}
				if (item.running || item.permissions.size)
					throw new ExpectedHostAnswer(
						'This Pal’s active work did not stop. Retry after it finishes.',
					)
				const jobs = (await this.jobs(item.view.id)) as JobView[]
				if (!Array.isArray(jobs))
					throw new Error('This Pal’s background work could not be verified.')
				for (const job of jobs)
					if (job.status === 'running') await this.stopJob(item.view.id, job.id)
				const remaining = (await this.jobs(item.view.id)) as JobView[]
				if (
					!Array.isArray(remaining) ||
					remaining.some((job) => job.status === 'running' || job.recoveryRequired)
				)
					throw new Error('This Pal’s background work did not stop. Retry after recovery.')
			}
			const state = (await client.request('namzu/pals/computer/take_over', {
				palId: id,
				generation,
			})) as PalComputerView
			if (
				state.status !== 'ready' ||
				state.generation !== generation ||
				state.control?.mode !== 'operator'
			)
				throw new Error('The Pal computer did not confirm operator control. Refresh its status.')
			this.operatorComputers.set(id, generation)
			return state
		} finally {
			this.advanceComputerAuthority(id)
			this.changingPals.delete(id)
		}
	}
	async returnPalComputerControl(id: string, generation: string): Promise<PalComputerView> {
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPals.add(id)
		this.advanceComputerAuthority(id)
		try {
			const client = await this.controlledComputer(id, generation, 'operator')
			const state = (await client.request('namzu/pals/computer/return_control', {
				palId: id,
				generation,
			})) as PalComputerView
			if (
				state.status !== 'ready' ||
				state.generation !== generation ||
				state.control?.mode !== 'pal'
			)
				throw new Error('The Pal computer did not confirm returned control. Refresh its status.')
			this.operatorComputers.delete(id)
			// Queued work remains parked. Returning input authority does not start a turn.
			return state
		} finally {
			this.advanceComputerAuthority(id)
			this.changingPals.delete(id)
		}
	}
	async palComputerInput(id: string, generation: string, input: PalComputerInput): Promise<void> {
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s control change to finish.')
		const epoch = this.computerAuthorityEpochs.get(id) ?? 0
		const captured = structuredClone(input)
		const client = await this.controlledComputer(id, generation, 'operator', true)
		if (this.changingPals.has(id) || epoch !== (this.computerAuthorityEpochs.get(id) ?? 0))
			throw new ExpectedHostAnswer(
				'This input belongs to an earlier computer control. Refresh before sending input.',
			)
		const result = (await client.request('namzu/pals/computer/input', {
			palId: id,
			generation,
			input: captured,
		})) as { type?: string }
		if (result?.type !== 'ok') throw new Error('The Pal computer did not confirm this input.')
	}
	/** Starts in flight, by Pal: repeated clicks join the one start instead of making another. */
	private readonly startingPalInboxes = new Map<string, Promise<PalInboxStartView>>()
	private palInboxClient(client: RuntimeClient): RuntimeClient {
		if (!client.supportsPalInboxStart())
			throw new ExpectedHostAnswer('Update Namzu to start a Pal from its waiting messages.')
		return client
	}
	private readInboxStart(value: unknown, palId: string): PalInboxStartView {
		const view = value as Partial<PalInboxStartView> | null
		if (
			!view ||
			view.v !== 1 ||
			view.palId !== palId ||
			typeof view.waiting !== 'number' ||
			!Number.isSafeInteger(view.waiting) ||
			view.waiting < 0 ||
			!['empty', 'waiting', 'reading', 'failed'].includes(view.state as string)
		)
			throw new Error('Namzu returned an invalid Pal start state.')
		return {
			v: 1,
			palId,
			waiting: view.waiting,
			state: view.state as PalInboxStartView['state'],
			...(typeof view.message === 'string' ? { message: view.message.slice(0, 400) } : {}),
		}
	}
	/** What waits in one Pal's inbox. Reads only; it never starts anything. */
	async palInboxStart(palId: string): Promise<PalInboxStartView> {
		this.assertPalAvailable(palId)
		const client = this.palInboxClient(await this.controlClient(palId, true))
		this.assertPalAvailable(palId)
		return this.readInboxStart(await client.request('namzu/pals/inbox/status', { palId }), palId)
	}
	/**
	 * The person's click on "Start <Pal>". The consent is this call: main checks the Pal here
	 * (it exists, belongs to this registry, is not deleted or paused) and mints the evidence for
	 * the click itself, so nothing a conversation or the page says can stand in for it.
	 */
	async startPalInbox(palId: string): Promise<PalInboxStartView> {
		this.assertPalAvailable(palId)
		const running = this.startingPalInboxes.get(palId)
		if (running) return running
		const start = this.startOwnedPalInbox(palId).finally(() => {
			this.startingPalInboxes.delete(palId)
		})
		this.startingPalInboxes.set(palId, start)
		return start
	}
	private async startOwnedPalInbox(palId: string): Promise<PalInboxStartView> {
		if (this.changingPals.has(palId))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		const current = (await (
			await this.registry()
		).request('namzu/pals/get', {
			id: palId,
		})) as PalView | null
		this.assertPalAvailable(palId)
		if (!current || current.id !== palId) throw new ExpectedHostAnswer('This Pal is unavailable.')
		this.palRecords.set(palId, current)
		if (current.paused) throw new ExpectedHostAnswer(`${current.name} is paused. Resume it first.`)
		const { project } = await this.openOwnedPal(palId)
		this.assertPalAvailable(palId)
		const client = this.palInboxClient(this.project(project.id).client)
		const clickId = randomUUID()
		return this.readInboxStart(
			await client.request('namzu/pals/inbox/start', { palId, clickId }, 60_000),
			palId,
		)
	}
	async startPalComputer(id: string): Promise<PalComputerView> {
		this.assertPalAvailable(id)
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		if (this.startingPalComputers.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal computer to start.')
		this.startingPalComputers.add(id)
		try {
			const epoch = this.computerAuthorityEpochs.get(id) ?? 0
			const { project } = await this.openOwnedPal(id)
			if (this.changingPals.has(id) || epoch !== (this.computerAuthorityEpochs.get(id) ?? 0))
				throw new ExpectedHostAnswer(
					'This Pal computer changed before it could start. Refresh its status.',
				)
			return await this.startOwnedPalComputer(id, this.project(project.id).client)
		} finally {
			this.startingPalComputers.delete(id)
		}
	}
	private async startOwnedPalComputer(id: string, client: RuntimeClient): Promise<PalComputerView> {
		return (await client.request(
			'namzu/pals/computer/start',
			{
				palId: id,
			},
			120_000,
		)) as PalComputerView
	}
	private assertPalComputerForegroundIdle(id: string): void {
		if (
			[...this.conversations.values()].some(
				(item) =>
					item.view.palId === id &&
					(item.running || item.admitting || item.queue.some(willRun) || item.permissions.size),
			)
		)
			throw new ExpectedHostAnswer('Stop this Pal’s active work before stopping its computer.')
	}
	private async assertPalComputerIdle(id: string, restarting = false): Promise<void> {
		const owned = [...this.conversations.values()].filter((item) => item.view.palId === id)
		this.assertPalComputerForegroundIdle(id)
		for (const item of owned) {
			const jobs = (
				restarting
					? await item.client.request('namzu/jobs/list', {
							sessionId: item.runtimeSessionId,
						})
					: await this.jobs(item.view.id)
			) as JobView[]
			if (
				!Array.isArray(jobs) ||
				jobs.some((job) => job.status === 'running' || (restarting && job.recoveryRequired))
			)
				throw new ExpectedHostAnswer(
					'Stop this Pal’s background work before stopping its computer.',
				)
		}
		// A review notification can arrive while background jobs are being read.
		this.assertPalComputerForegroundIdle(id)
	}
	private async stopOwnedPalComputer(id: string, client: RuntimeClient): Promise<PalComputerView> {
		const state = (await client.request('namzu/pals/computer/stop', {
			palId: id,
		})) as PalComputerView
		if (state.status === 'stopped' && !state.requiresStop) {
			this.operatorComputers.delete(id)
			for (const [viewerId, viewer] of this.computerViewers)
				if (viewer.palId === id) this.closePalComputerStream(viewerId)
		}
		return state
	}
	async stopPalComputer(id: string): Promise<PalComputerView> {
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPals.add(id)
		this.advanceComputerAuthority(id)
		try {
			const { project } = await this.openOwnedPal(id)
			await this.assertPalComputerIdle(id)
			return await this.stopOwnedPalComputer(id, this.project(project.id).client)
		} finally {
			this.advanceComputerAuthority(id)
			this.changingPals.delete(id)
		}
	}
	async rebootPalComputer(id: string, generation: string): Promise<PalComputerView> {
		if (
			typeof generation !== 'string' ||
			!/^[1-9][0-9]{0,15}$/.test(generation) ||
			!Number.isSafeInteger(Number(generation))
		)
			throw new Error('Invalid Pal computer generation.')
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		this.changingPals.add(id)
		this.advanceComputerAuthority(id)
		try {
			const { pal, project } = await this.openOwnedPal(id)
			if (pal.paused)
				throw new ExpectedHostAnswer('Resume this Pal before restarting its computer.')
			const client = this.project(project.id).client
			const assertGeneration = async () => {
				const state = await this.computerStatus(client, id)
				if (state.status !== 'ready' || state.generation !== generation)
					throw new ExpectedHostAnswer(
						'This Pal computer changed. Refresh its status before restarting.',
					)
			}
			await assertGeneration()
			await this.assertPalComputerIdle(id, true)
			await assertGeneration()
			// Profile pause may have changed in another process during the idle check.
			const current = (await (await this.registry()).request('namzu/pals/get', { id })) as PalView
			if (current?.id !== id || current.workspace !== pal.workspace)
				throw new ExpectedHostAnswer('This Pal changed before its computer could restart.')
			this.palRecords.set(id, current)
			if (current.paused)
				throw new ExpectedHostAnswer('Resume this Pal before restarting its computer.')
			this.assertPalComputerForegroundIdle(id)
			if (this.project(project.id).client !== client || !this.ownedClients.has(client))
				throw new ExpectedHostAnswer(
					'This Pal’s connection changed before restarting its computer.',
				)
			const stopped = await this.stopOwnedPalComputer(id, client)
			if (stopped.status !== 'stopped')
				throw new Error('The Pal computer did not confirm its stop. Recover it before restarting.')
			if (this.project(project.id).client !== client || !this.ownedClients.has(client))
				throw new ExpectedHostAnswer(
					'This Pal’s connection changed before its computer could start.',
				)
			const started = await this.startOwnedPalComputer(id, client)
			if (this.project(project.id).client !== client || !this.ownedClients.has(client))
				throw new ExpectedHostAnswer(
					'This Pal’s connection changed while its computer was starting.',
				)
			if (
				started.status !== 'ready' ||
				typeof started.generation !== 'string' ||
				!/^[1-9][0-9]{0,15}$/.test(started.generation) ||
				!Number.isSafeInteger(Number(started.generation)) ||
				started.generation === generation ||
				(started.control?.supported && started.control.mode !== 'pal')
			)
				throw new Error('The Pal computer did not confirm a new generation. Refresh its status.')
			return started
		} finally {
			this.advanceComputerAuthority(id)
			this.changingPals.delete(id)
		}
	}
	async palScreen(id: string, generation?: string): Promise<PalScreenView> {
		const client = await this.controlClient(id, true)
		const screen = (await client.request('namzu/pals/computer/screen', {
			palId: id,
			...(generation === undefined ? {} : { generation }),
		})) as PalScreenView
		if (
			!screen ||
			typeof screen.source !== 'string' ||
			screen.source.length > 7_000_000 ||
			!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(screen.source) ||
			!Number.isSafeInteger(screen.width) ||
			!Number.isSafeInteger(screen.height) ||
			screen.width < 1 ||
			screen.height < 1 ||
			screen.width > 4096 ||
			screen.height > 3072
		)
			throw new Error('The Pal computer returned an invalid screen.')
		return screen
	}
	async openPalComputerStream(id: string, generation: string): Promise<PalComputerStreamView> {
		if (!this.streamProxy)
			throw new ExpectedHostAnswer('Update Namzu to enable live computer views.')
		if (!/^[1-9][0-9]{0,15}$/.test(generation) || !Number.isSafeInteger(Number(generation)))
			throw new Error('Invalid Pal computer generation.')
		if (this.changingPals.has(id))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		const epoch = this.computerAuthorityEpochs.get(id) ?? 0
		const client = await this.controlClient(id, true)
		const descriptor = await client.request('namzu/pals/computer/stream', {
			palId: id,
			generation,
		})
		if (
			this.closing ||
			this.changingPals.has(id) ||
			epoch !== (this.computerAuthorityEpochs.get(id) ?? 0) ||
			!this.ownedClients.has(client)
		)
			throw new ExpectedHostAnswer('This Pal computer changed before the view opened.')
		const view = this.streamProxy.open(descriptor, generation)
		const onClosed = () => this.closePalComputerStream(view.id)
		this.computerViewers.set(view.id, { palId: id, client, onClosed })
		client.once('closed', onClosed)
		return view
	}
	closePalComputerStream(id: string): void {
		if (typeof id !== 'string') throw new Error('Invalid computer view.')
		const viewer = this.computerViewers.get(id)
		if (!viewer) return
		viewer.client.off('closed', viewer.onClosed)
		this.computerViewers.delete(id)
		this.streamProxy?.close(id)
	}
	private withTurnLedger(record: ConversationRecord): Conversation {
		const sessionId = record.view.id
		const ledger = new TurnLedger(() => {
			const session = this.conversations.get(sessionId)
			if (session?.turn !== ledger) return
			this.keepWaiting(session)
			this.emit({ kind: 'turn-state', sessionId, ledger: ledger.snapshot() })
		})
		const kept = record.computerSession ? [] : (this.waitingMessages?.messages(sessionId) ?? [])
		ledger.restore(kept)
		for (const file of kept.flatMap((message) => message.files))
			this.attachmentFiles.set(file.view.id, file as OwnedAttachment)
		return {
			...record,
			...(kept.length
				? { projection: { ...record.projection, ...this.queueView(ledger.queue) } }
				: {}),
			// A kill between the two files can leave a message in both: the waiting list has it.
			...(kept.some((message) => message.prompt === record.draft) ? { draft: '' } : {}),
			turn: ledger,
			get running() {
				return ledger.running
			},
			get admitting() {
				return ledger.admitting
			},
			get queue() {
				return ledger.queue
			},
			get permissions() {
				return ledger.permissions
			},
		}
	}
	/**
	 * Puts what has not reached the engine on disk, so a quit or a crash loses none of it. The answer
	 * says whether it got there.
	 */
	private keepWaiting(session: Conversation): Promise<boolean> {
		if (!this.waitingMessages || session.computerSession) return Promise.resolve(true)
		const { starting, turn, unkeptWords, editedRow } = session
		const rows: PendingMessage[] = [
			// Once asked of the engine it may already be there, so after a quit it is never sent again
			// by itself.
			...(starting && !turn.queue.some((row) => row.id === starting.id)
				? [starting.sent || starting.handing ? { ...starting, uncertainLiveInput: true } : starting]
				: []),
			...turn.queue,
			// Sent into the reply and not read yet: after a quit nobody can say whether it arrived.
			...[...turn.liveInputs.values()]
				.filter((receipt) => receipt.status === 'pending')
				.map((receipt) => ({
					id: receipt.id,
					createdAt: receipt.createdAt,
					prompt: receipt.prompt,
					files: [],
					draftRevision: receipt.draftRevision,
					options: receipt.options,
					...(receipt.route ? { route: receipt.route } : {}),
					...(receipt.pasted?.length ? { pasted: receipt.pasted } : {}),
					uncertainLiveInput: true,
				})),
		]
		const written = this.waitingMessages.keep(
			session.view.id,
			// After a restart the message an edit takes the place of has only the id of its saved row.
			rows.map((row) =>
				editedRow && row.replaces === editedRow.messageId
					? { ...row, replaces: editedRow.saved }
					: row,
			),
		)
		void written.then((saved) => {
			// Only a write asked for since the words were held has them.
			if (!saved || unkeptWords === undefined || session.unkeptWords !== unkeptWords) return
			this.released(session)
			if (!this.closing) this.persistDesktop(true)
		})
		return written
	}
	/**
	 * Puts a message the person just handed over on disk, and says whether its words may leave the
	 * box for good. Until then the drafts file keeps them and its files, so a failure or a kill
	 * loses neither.
	 */
	private async keepAdmitted(
		session: Conversation,
		words: string,
		files: readonly OwnedAttachment[] = [],
	): Promise<boolean> {
		session.unkeptWords = words
		session.unkeptFiles = files.map((file) => file.view.id)
		// A list this build may never write cannot be waited for. What goes to the engine now is
		// the engine's to keep; nothing is queued behind such a list.
		return (await this.keepWaiting(session)) || this.waitingMessages?.readOnly === true
	}
	/** The words are somewhere else now: in the waiting list, with the engine or back in the box. */
	private released(session: Conversation): void {
		session.unkeptWords = undefined
		session.unkeptFiles = undefined
	}
	/** The message a reply is being started for is in the engine's hands, or back with the person. */
	private started(session: Conversation, item: PendingMessage): void {
		if (session.starting !== item) return
		session.starting = undefined
		if (this.conversations.get(session.view.id) === session) this.keepWaiting(session)
	}
	/** The waiting messages as the window draws them. */
	private queueView(queue: TurnLedger['queue']): {
		queued: string[]
		queuedItems: QueuedMessageView[]
	} {
		return {
			queued: queue.map((item) => item.prompt),
			queuedItems: queue.map((item) => ({
				id: item.id,
				prompt: item.prompt,
				...(item.files.length ? { attachments: item.files.map((file) => ({ ...file.view })) } : {}),
				...item.options,
				// The record's own flag, not what the press asked for: an edit may have taken it away.
				command: item.command,
				...(item.lost?.length ? { lost: item.lost } : {}),
				...(item.route ? { model: { ...item.route } } : {}),
				...(item.uncertainLiveInput
					? { uncertain: true as const }
					: willRun(item)
						? {}
						: { paused: true as const }),
			})),
		}
	}
	private emit(incoming: DesktopEvent): void {
		let event = incoming
		if (event.kind === 'conversation-updated' && this.scheduledSessions.has(event.view.id))
			event = { ...event, view: { ...event.view, scheduled: true } }
		const checkout =
			event.kind === 'conversation-updated' ? this.checkouts.get(event.view.id) : undefined
		if (event.kind === 'conversation-updated' && checkout)
			event = {
				...event,
				view: { ...event.view, worktree: this.shownWorktree(event.view.id, checkout) },
			}
		if (
			event.kind !== 'connection' &&
			event.kind !== 'project-request-timeout' &&
			event.kind !== 'home-notice' &&
			event.kind !== 'project-settings' &&
			event.kind !== 'workspace' &&
			event.kind !== 'terminals' &&
			event.kind !== 'pal-deleted' &&
			event.kind !== 'project-removed' &&
			event.kind !== 'project-committed' &&
			event.kind !== 'project-files-changed' &&
			event.kind !== 'settings' &&
			event.kind !== 'open-settings' &&
			event.kind !== 'open-shortcuts' &&
			event.kind !== 'extension-file-opened' &&
			event.kind !== 'tab-command' &&
			event.kind !== 'find' &&
			event.kind !== 'show-conversation' &&
			event.kind !== 'show-scheduled-task' &&
			event.kind !== 'scheduled-run-notice' &&
			event.kind !== 'pending-entry' &&
			event.kind !== 'folder-chosen' &&
			event.kind !== 'model-catalogue-updated' &&
			event.kind !== 'providers-changed' &&
			event.kind !== 'config-file-changed' &&
			event.kind !== 'limits' &&
			event.kind !== 'op-progress' &&
			event.kind !== 'decision-progress' &&
			event.kind !== 'side-chat-activity' &&
			event.kind !== 'goal' &&
			event.kind !== 'extensions-state' &&
			event.kind !== 'extension-page' &&
			event.kind !== 'pull-requests' &&
			event.kind !== 'sidebar-arrangement' &&
			// Not part of a conversation's transcript, and never held in one.
			event.kind !== 'secret-prompt' &&
			event.kind !== 'secret-closed' &&
			event.kind !== 'open-beside' &&
			event.kind !== 'conversation-restored' &&
			event.kind !== 'unread'
		) {
			const id = event.kind === 'permission' ? event.request.sessionId : event.sessionId
			const session = this.conversations.get(id)
			if (session) {
				const versioned = {
					...event,
					// This is the host's observation time. Provider events have no
					// source clock on the ACP wire; never imply they do.
					...(event.at === undefined ? { at: Date.now() } : {}),
					...(isInRow(event) ? { revision: session.projection.revision + 1 } : {}),
				}
				const wasRunning = session.projection.running
				const wasWaiting = session.projection.permissions.length
				session.projection = applyEvent(session.projection, versioned)
				if (session.computerSession) {
					// The floating window gets the same events without sidebar, draft or unread updates.
					this.publish(versioned)
					return
				}
				if (
					wasRunning !== session.projection.running ||
					wasWaiting !== session.projection.permissions.length
				)
					this.attentionChanged()
				if (!wasRunning && session.projection.running) {
					this.computerTurns.delete(id)
					this.options.notices?.turnStarted(id)
					this.beginMadeScan(session)
				}
				if (wasRunning && !session.projection.running) {
					this.usedAt.set(session, Date.now())
					// After this event is out: letting a history go says so to the window.
					queueMicrotask(() => this.releaseIdleHistory())
					this.noticeTurnEnded(session)
					this.endMadeScan(session)
					this.suggestNextPrompt(session)
				}
				if (
					wasRunning &&
					!session.projection.running &&
					!session.view.replied &&
					!session.view.palId &&
					lastReplyText(session.projection.messages) !== undefined
				)
					this.markReplied(session)
				// A reply that ended between two looks still counts as use.
				if (wasRunning !== session.projection.running) this.serverRest.use(id, this.clock())
				if (wasRunning && !session.projection.running && !session.view.palId) {
					const viewed = this.options.viewedConversations?.() ?? new Set<string>()
					if (this.unreadConversations.turnEnded(id, viewed)) this.unreadChanged()
				}
				if (wasRunning && !session.projection.running) this.options.turnEnded?.(id)
				if (
					versioned.kind === 'prompt' ||
					versioned.kind === 'permission' ||
					(versioned.kind === 'state' && !versioned.running) ||
					(versioned.kind === 'update' &&
						(versioned.update.kind === 'turn_ended' ||
							(session.hasPrompted &&
								!this.savedDesktop?.conversations.some(
									(item) => item.view.id === session.view.id && item.hasPrompted,
								))))
				)
					this.persistDesktop(true)
				const retirements: DesktopEvent[] = []
				if (versioned.kind === 'prompt') {
					for (const eviction of this.attachmentPreviews.admit(id, versioned.attachments ?? [])) {
						const retired = this.conversations.get(eviction.sessionId)
						if (!retired) continue
						const retirement = {
							kind: 'attachment-previews-evicted' as const,
							...eviction,
							revision: retired.projection.revision + 1,
						}
						retired.projection = applyEvent(retired.projection, retirement)
						retirements.push(retirement)
					}
				}
				// Commit all display retirements before a renderer transport can fail.
				// Healthy clients still receive the prompt before its ordered retirements.
				this.publish(versioned)
				for (const retirement of retirements) this.publish(retirement)
				return
			}
		}
		this.publish(event)
	}
	listProjects(): ProjectView[] {
		return [...this.projects.values()].map(({ view }) => ({ ...view }))
	}
	/**
	 * Folders the app is about to reopen from the last run, keyed by path. Until a folder's
	 * connection is registered the window is told it is `connecting`, so a launch never reads
	 * as "no projects" while the pooled restore (three at a time) has not reached them yet.
	 */
	private readonly expectedProjects = new Map<string, ProjectView>()
	/** The restore of each expected folder, until it has its connection or has failed. */
	private readonly restores = new Map<string, { over: Promise<void>; end: () => void }>()
	/** Saved projects whose folder no longer exists: listed as such until located or removed. */
	private readonly missingProjects = new Map<string, ProjectView>()
	/** Saved projects whose folder is there but whose connection failed at restore; reads for them are answered empty. */
	private readonly unopenedProjects = new Map<string, ProjectView>()
	/** A located folder takes over the id of the missing project it replaces, keyed by its path. */
	private readonly relocations = new Map<string, string>()
	expectProjects(paths: readonly string[]): void {
		for (const path of paths) {
			const saved = this.savedDesktop?.projects.find((item) => item.path === path)
			if (!saved || this.expectedProjects.has(path)) continue
			const palId = this.savedDesktop?.conversations.find(
				(item) => item.view.projectId === saved.id && item.view.palId,
			)?.view.palId
			// A chat's own folder is never a project: it is told apart by its path before any
			// folder is read, so the first frame lists it only under Recents.
			const scratch = isScratchPath(path, this.registryDirectory)
			this.expectedProjects.set(path, {
				id: saved.id,
				path,
				name: scratch ? NO_PROJECT_NAME : (this.options.projectNames?.get(path) ?? basename(path)),
				...(scratch ? { isChat: true as const, scratch: true as const } : {}),
				...(this.options.projectRecords?.folderlessAt(path) ? { folderless: true as const } : {}),
				...projectKindField(this.options.projectRecords?.folderlessAt(path)),
				trusted: false,
				status: 'connecting',
				...(palId ? { palId } : {}),
			})
			let end = () => {}
			const over = new Promise<void>((resolve) => {
				end = resolve
			})
			this.restores.set(path, { over, end })
		}
	}
	/** This folder has its connection, or has failed: what was asked of it meanwhile goes on. */
	restoreAnswered(path: string): void {
		this.firstReads.over(path)
		this.restores.get(path)?.end()
		this.restores.delete(path)
	}
	/**
	 * Waits for the folders a start still brings back that these ids or paths name, so that what a
	 * person asks of one is done to the project itself, not refused because it is not there yet. A
	 * folder that does not answer is waited for no longer than `RESTORE_ANSWER_MS`; the caller then
	 * finds it as it is. What is true of the project has to be looked at after this.
	 */
	async untilRestored(ids: readonly unknown[]): Promise<void> {
		const waiting = this.expectedAmong(ids).flatMap((path) => this.restores.get(path)?.over ?? [])
		if (waiting.length) await atMost(Promise.all(waiting), RESTORE_ANSWER_MS)
	}
	/**
	 * Waits until a start has brought this project back, for what a window asks of its conversation
	 * meanwhile. A folder that is gone, or that is not trusted here, is refused before anything of
	 * the conversation is read.
	 */
	async untilReadable(projectId: unknown): Promise<void> {
		await this.untilRestored([projectId])
		if (!this.project(projectId).view.trusted)
			throw new ExpectedHostAnswer('Trust this folder first.')
	}
	/** A project as the person sees it in the list, also while a start still brings it back. */
	listedProject(id: unknown): ProjectView | undefined {
		if (typeof id !== 'string') return undefined
		const live = this.projects.get(id)?.view
		if (live) return { ...live }
		const expected = [...this.expectedProjects.values()].find((item) => item.id === id)
		return expected && this.asChatWhenScratch({ ...expected })
	}
	/**
	 * A saved project that has no live connection yet or any more: waiting its turn in the
	 * restore, or listed as missing. A read for it is an expected state, not a fault.
	 */
	private unconnectedProject(id: string): ProjectView | undefined {
		if (this.projects.has(id)) return undefined
		return (
			this.missingProjects.get(id) ??
			this.unopenedProjects.get(id) ??
			[...this.expectedProjects.values()].find((item) => item.id === id)
		)
	}
	/** The restore of this folder is over; a folder that never registered is reported as failed. */
	settleExpectedProject(path: string): void {
		this.restoreAnswered(path)
		const placeholder = this.expectedProjects.get(path)
		if (!placeholder) return
		this.expectedProjects.delete(path)
		if ([...this.projects.values()].some(({ view }) => view.path === path)) return
		if (!existsSync(path)) {
			const missing: ProjectView = {
				...placeholder,
				status: 'error',
				error: 'Folder not found',
				missing: true,
			}
			this.missingProjects.set(missing.id, missing)
			this.emit({ kind: 'connection', project: { ...missing } })
			return
		}
		const failed: ProjectView = {
			...placeholder,
			status: 'error',
			error: 'Namzu could not open this folder.',
		}
		this.unopenedProjects.set(failed.id, failed)
		this.emit({ kind: 'connection', project: { ...failed } })
	}
	missingProject(id: string): ProjectView | undefined {
		// A folder that vanished while its project was open is missing too, though it is still connected.
		const open = this.projects.get(id)?.view
		const view = this.missingProjects.get(id) ?? (open?.missing ? open : undefined)
		return view && { ...view }
	}
	/**
	 * The saved conversations of a project that were never named, oldest first. When the project's
	 * folder is gone they would restore as a row of identical tabs; the window keeps one. The
	 * conversations themselves, and what is typed in them, stay.
	 */
	untitledConversationIds(projectId: string): string[] {
		return (this.savedDesktop?.conversations ?? [])
			.filter(
				(item) =>
					item.view.projectId === projectId &&
					!item.view.palId &&
					item.view.title === 'New conversation',
			)
			.map((item) => item.view.id)
	}
	missingProjectPaths(): string[] {
		return [...this.missingProjects.values()].map((item) => item.path)
	}
	expectRelocation(path: string, projectId: string): void {
		if (this.missingProjects.has(projectId)) this.relocations.set(path, projectId)
	}
	/** Forgets a project whose folder is gone: its saved row, conversations and drafts. Files are not touched. */
	async forgetMissingProject(projectId: string): Promise<ProjectRemovalResult> {
		const missing = this.missingProjects.get(projectId)
		if (!missing) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		const sessionIds = new Set<string>()
		for (const item of this.savedDesktop?.conversations ?? [])
			if (item.view.projectId === projectId) sessionIds.add(item.view.id)
		const retiredOwners = new Set(sessionIds)
		if (this.unreadConversations.forget(sessionIds)) this.unreadChanged()
		const isProjectDraft = (ownerId: string) => {
			try {
				return projectDraftOwner(ownerId)?.projectId === projectId
			} catch {
				return false
			}
		}
		for (const ownerId of [...this.projectDrafts.keys()])
			if (isProjectDraft(ownerId)) {
				retiredOwners.add(ownerId)
				this.projectDrafts.delete(ownerId)
			}
		for (const [attachmentId, file] of this.attachmentFiles)
			if (retiredOwners.has(file.ownerId)) this.attachmentFiles.delete(attachmentId)
		this.undoRetries.drop(projectId)
		this.endPanes(sessionIds)
		for (const id of sessionIds) {
			this.conversations.delete(id)
			this.attachmentPreviews.forget(id)
		}
		this.attentionChanged()
		this.dropProjectArchivedDrafts(projectId)
		this.forgetFolderRecord(missing.path)
		this.missingProjects.delete(projectId)
		this.unopenedProjects.delete(projectId)
		for (const [path, id] of this.relocations) if (id === projectId) this.relocations.delete(path)
		if (this.savedDesktop)
			this.savedDesktop = withoutProject(
				this.savedDesktop,
				projectId,
				isProjectDraft,
				retiredOwners,
			)
		this.persistDesktop(true)
		const retired = [...sessionIds]
		this.emit({ kind: 'project-removed', projectId, sessionIds: retired })
		// It never had a connection this session, so there is no trust entry to take back.
		return { projectId, sessionIds: retired, trust: { state: 'not-connected' } }
	}
	/**
	 * The saved order of the project list, by project id. A project keeps its place whatever its
	 * connection does: connecting, failing, turning missing or being trusted never moves it.
	 */
	private projectOrder: string[] = []
	/** Fixes the list order to the saved one (`paths`, as `projects.json` wrote them). */
	setProjectOrder(paths: readonly string[]): void {
		const byPath = new Map((this.savedDesktop?.projects ?? []).map((item) => [item.path, item.id]))
		const ids = paths.flatMap((path) => byPath.get(path) ?? [])
		this.projectOrder = [...new Set([...ids, ...this.projectOrder])]
	}
	private rememberProjectOrder(id: string): void {
		if (!this.projectOrder.includes(id)) this.projectOrder.push(id)
	}
	/**
	 * What a window reads, in the saved order. The first render, `projects()` and the
	 * connection events all read this one order; a project that is not saved yet follows the
	 * saved ones, in the order it arrived.
	 */
	projectsForWindow(): ProjectView[] {
		const listed = this.listProjects()
		const known = new Set(listed.map((item) => item.path))
		const connected = new Set(listed.map((item) => item.id))
		const all = [
			...listed,
			...[...this.missingProjects.values()]
				.filter((item) => !connected.has(item.id))
				.map((item) => this.asChatWhenScratch({ ...item })),
			...[...this.expectedProjects.values()]
				.filter((item) => !known.has(item.path))
				.map((item) => this.asChatWhenScratch({ ...item })),
		]
		const rank = (item: ProjectView): number => {
			const index = this.projectOrder.indexOf(item.id)
			return index < 0 ? this.projectOrder.length : index
		}
		return all
			.map((item, index) => ({ item, index }))
			.sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
			.map(({ item }) => item)
	}
	/**
	 * A placeholder (expected or missing) for a chat's own folder is listed as a chat. A live view is
	 * never changed here: its marker was read, so a folder that only looks like one stays a project.
	 */
	private asChatWhenScratch(view: ProjectView): ProjectView {
		if (view.isChat || view.palId || !isScratchPath(view.path, this.registryDirectory)) return view
		return { ...view, name: NO_PROJECT_NAME, isChat: true, scratch: true }
	}
	/** Saved views of the given conversations (open tabs), for the pre-paint snapshot. */
	savedConversationViews(ids: readonly string[]): ConversationView[] {
		const wanted = new Set(ids)
		return (this.savedDesktop?.conversations ?? [])
			.filter((item) => wanted.has(item.view.id))
			.map((item) => ({
				...this.displayConversation(item.view),
				// Before its folder is connected nothing is open yet: the saved record says whether
				// anything was ever sent in it.
				...(!this.conversations.has(item.view.id) && !item.hasPrompted && !item.view.palId
					? { unsent: true as const }
					: {}),
			}))
	}
	/** The id the app's saved state already gave a project path, for the project record's first migration. */
	savedProjectId(path: string): string | undefined {
		return this.savedDesktop?.projects.find((item) => item.path === path)?.id
	}
	async openChat(): Promise<ProjectView> {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (!this.registryDirectory)
			throw new ExpectedHostAnswer(
				'Namzu’s folder for conversations without a project is unavailable.',
			)
		if (this.chatStarting) return this.chatStarting
		const operation = (async () => {
			// A chat that nothing was ever sent in keeps its folder, also once it has its untouched
			// conversation, so "New" over and over does not leave a folder (and an engine) each time.
			const idle = [...this.projects.values()].find(
				({ view }) =>
					view.scratch === true && view.status === 'ready' && !this.chatWasSentIn(view.id),
			)
			const path =
				idle?.view.path ?? (await createScratchWorkspace(this.registryDirectory as string))
			const view = await this.openProject(path)
			if (view.palId) throw new Error('A Pal workspace cannot become a normal conversation.')
			if (view.status !== 'ready') return view
			return view.trusted ? view : this.trust(view.id)
		})()
		this.chatStarting = operation
		try {
			return await operation
		} finally {
			if (this.chatStarting === operation) this.chatStarting = undefined
		}
	}
	/**
	 * Opens the conversation of a scheduled task's run. A task made in a conversation with no project
	 * works in that conversation's own folder, which is a chat here, not a project the person added;
	 * it opens as a chat (kept under Recents, trusted like any chat folder). A task in a real folder
	 * opens in that folder's project when it is open, and otherwise says so. Only a folder a task of
	 * the schedule works in is ever opened, never one the caller made up.
	 */
	async openScheduledRun(sessionId: unknown, folder?: unknown): Promise<ScheduledRunOpening> {
		if (typeof sessionId !== 'string' || !sessionId) throw new Error('Invalid session id.')
		if (folder !== undefined && typeof folder !== 'string') throw new Error('Invalid folder.')
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		const jobs = (await this.scheduleJobs())?.jobs ?? []
		const wanted = folder === undefined ? undefined : normalizeFolder(folder)
		const job = jobs.find(
			(item) =>
				item.folder !== undefined &&
				(wanted === undefined
					? item.lastRun?.sessionId === sessionId || item.activeRun?.sessionId === sessionId
					: normalizeFolder(item.folder) === wanted),
		)
		const path =
			job?.folder ??
			(wanted === undefined ? undefined : await this.pastRunFolder(jobs, sessionId, wanted))
		if (!path) return { kind: 'not-found' }
		const same = normalizeFolder(path)
		await this.untilRestored(
			[...this.expectedProjects.keys()].filter((item) => normalizeFolder(item) === same),
		)
		let target = [...this.projects.values()]
			.map(({ view }) => view)
			.find((view) => !view.palId && normalizeFolder(view.path) === same)
		if (target) await this.awaken(this.dormantAmong([target.id]))
		if (!target) {
			if (!this.registryDirectory || !isScratchPath(path, this.registryDirectory)) {
				const there = await stat(path).then(
					(entry) => entry.isDirectory(),
					() => false,
				)
				if (!there) return { kind: 'folder-gone', folder: path }
				const given = [...this.projects.values()].find(
					({ view }) =>
						!view.palId &&
						this.options.extraFolders?.(view.path).some((item) => normalizeFolder(item) === same),
				)
				return {
					kind: 'not-a-project',
					folder: path,
					...(given ? { folderOf: given.view.name } : {}),
				}
			}
			// A chat's own folder: it is opened and trusted the way a new chat is, and only when its
			// marker says this app made it.
			if (!(await isScratchWorkspace(path, this.registryDirectory)))
				return { kind: 'folder-gone', folder: path }
			target = await this.openProject(path)
			if (target.status !== 'ready') return { kind: 'not-found' }
		}
		if (!target.trusted && target.scratch) target = await this.trust(target.id)
		if (!target.trusted) return { kind: 'not-a-project', folder: path }
		const listed = (await this.listConversations(target.id)).find((item) => item.id === sessionId)
		if (listed) return { kind: 'opened', conversation: listed, project: { ...target } }
		// The person's own conversation that a task goes on in stays theirs.
		const own =
			jobs.some(
				(item) =>
					item.conversation === sessionId ||
					(item.activeRun?.sessionId === sessionId && item.activeRun.inConversation === true) ||
					(item.lastRun?.sessionId === sessionId && item.lastRun.inConversation === true),
			) || (await this.ranInConversation(jobs, sessionId))
		return this.openUnlistedRun(sessionId, target, own)
	}
	/** Whether a task's history says an older run was a turn of this conversation. */
	private async ranInConversation(
		jobs: readonly ScheduleJobSummaryAnswer[],
		sessionId: string,
	): Promise<boolean> {
		for (const job of jobs) {
			const history = await this.scheduleHistory(job.id, SCHEDULE_HISTORY_MAX).catch(() => null)
			for (const entry of history?.entries ?? [])
				if (entry.kind === 'run' && entry.sessionId === sessionId && entry.inConversation)
					return true
		}
		return false
	}

	/** The folder a task's history says this run worked in, for a task that has moved since. */
	private async pastRunFolder(
		jobs: readonly ScheduleJobSummaryAnswer[],
		sessionId: string,
		wanted: string,
	): Promise<string | undefined> {
		for (const job of jobs) {
			const history = await this.scheduleHistory(job.id, SCHEDULE_HISTORY_MAX).catch(() => null)
			for (const entry of history?.entries ?? [])
				if (
					entry.kind === 'run' &&
					entry.sessionId === sessionId &&
					entry.folder !== undefined &&
					normalizeFolder(entry.folder) === wanted
				)
					return entry.folder
		}
		return undefined
	}

	/**
	 * A run's conversation the list does not hold: older than the rows it shows, or put in the
	 * archive by the task's own tidying. It is asked for by id; an archived one is brought back,
	 * because the person asked to open it.
	 */
	private async openUnlistedRun(
		sessionId: string,
		target: ProjectView,
		own: boolean,
	): Promise<ScheduledRunOpening> {
		const open = this.conversations.get(sessionId)
		if (open && open.view.projectId === target.id)
			return {
				kind: 'opened',
				conversation: this.displayConversation(open.view),
				project: { ...target },
			}
		const project = this.project(target.id)
		const read = async (archived: boolean) => {
			try {
				const history = (await project.client.request('namzu/conversations/history', {
					sessionId,
					archived,
				})) as { conversation?: { title?: unknown; updatedAt?: unknown } }
				const { title, updatedAt } = history.conversation ?? {}
				return typeof title === 'string' && typeof updatedAt === 'string'
					? { title: withoutControls(title).slice(0, 4000), updatedAt }
					: undefined
			} catch {
				// Not in this folder, not kept, or on the other side of the archive.
				return undefined
			}
		}
		const kept = await read(false)
		if (kept) {
			const view: ConversationView = { id: sessionId, projectId: target.id, ...kept }
			// Opening it reads its history through the same row a search result leaves.
			this.recentSearchRows.set(sessionId, view)
			if (!own) this.scheduledSessions.add(sessionId)
			return {
				kind: 'opened',
				conversation: this.displayConversation(view),
				project: { ...target },
			}
		}
		if (!(await read(true))) return { kind: 'not-found' }
		this.archivedOwners.set(sessionId, target.id)
		if (!own) this.scheduledSessions.add(sessionId)
		const restored = await this.restoreConversation(sessionId)
		return {
			kind: 'opened',
			conversation: this.displayConversation(restored),
			project: { ...target },
			restored: true,
		}
	}
	/**
	 * The folders the schedule's tasks work in, so a chat's folder a task points at is not swept
	 * away. Throws when the schedule cannot be read: the caller then leaves everything in place.
	 */
	async scheduledFolders(): Promise<string[]> {
		const view = await this.scheduleJobs()
		if (!view) throw new Error('The schedule cannot be read by this engine.')
		return view.jobs.flatMap((job) => (job.folder ? [job.folder] : []))
	}
	/** True when something was ever sent in this chat, open, saved or archived. */
	private chatWasSentIn(projectId: string): boolean {
		return (
			[...this.conversations.values()].some(
				(item) =>
					!item.computerSession &&
					item.view.projectId === projectId &&
					Boolean(
						item.hasPrompted ||
							item.needsHistory ||
							item.starting ||
							item.projection.messages.length,
					),
			) ||
			(this.savedDesktop?.conversations ?? []).some(
				(item) => item.view.projectId === projectId && item.hasPrompted,
			) ||
			[...this.archivedDrafts.values()].some((item) => item.projectId === projectId)
		)
	}
	/** True when any conversation, open or saved, belongs to this project. */
	projectHasConversations(projectId: string): boolean {
		return (
			[...this.conversations.values()].some(
				(item) => !item.computerSession && item.view.projectId === projectId,
			) ||
			(this.savedDesktop?.conversations ?? []).some((item) => item.view.projectId === projectId)
		)
	}
	/** Paths of the chat folders something still uses: an open chat project or one with conversations. */
	scratchPathsInUse(): Set<string> {
		const used = new Set<string>()
		for (const { view } of this.projects.values()) if (view.scratch) used.add(view.path)
		for (const saved of this.savedDesktop?.projects ?? [])
			if (this.projectHasConversations(saved.id)) used.add(saved.path)
		return used
	}
	/** A folder that vanished or cannot be read is said once, plainly, instead of as an operating-system code. */
	private async reachableFolder<T>(read: () => Promise<T>): Promise<T> {
		try {
			return await read()
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | undefined)?.code
			if (code === 'ENOENT' || code === 'ENOTDIR')
				throw new ExpectedHostAnswer('That folder no longer exists. Choose another folder.')
			if (code === 'EACCES' || code === 'EPERM')
				throw new ExpectedHostAnswer(
					'Namzu can’t open that folder. Check that you have access to it, or choose another folder.',
				)
			throw error
		}
	}
	async openProject(path: string): Promise<ProjectView> {
		return this.openProjectDirectory(path)
	}
	/**
	 * Opens a folder Desktop itself just made: the project's row exists, connecting and already
	 * trusted (creating the folder was the consent), as soon as it is registered, and the engine
	 * starts behind it. `ready` settles when the engine is up and the folder trusted, or fails; an
	 * `updated` connection event reaches every window at both points. `before` is awaited first by
	 * the engine's start (the folder's own setup), never by the row.
	 */
	async openCreatedProject(
		path: string,
		before: Promise<unknown> = Promise.resolve(),
		approve?: ShownEntry[],
		asked?: AskedSettings,
	): Promise<{ row: ProjectView; ready: Promise<ProjectView> }> {
		let register: (view: ProjectView) => void = () => undefined
		const registered = new Promise<ProjectView>((resolveRow) => {
			register = resolveRow
		})
		const ready = this.openProjectDirectory(path, false, {
			registered: (view) => register({ ...view }),
			before,
			...(approve ? { approve } : {}),
			...(asked ? { asked } : {}),
		})
		// A failure after the row went out is read from `ready`; here it must not go unhandled.
		ready.catch(() => undefined)
		const row = await Promise.race([registered, ready])
		return { row, ready }
	}
	private async openProjectDirectory(
		path: string,
		ownedPalWorkspace = false,
		created?: CreatedProjectStart,
		dormant = false,
	): Promise<ProjectView> {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		const canonical = await this.reachableFolder(() => realpath(path))
		let cwd = canonical
		if (ownedPalWorkspace) {
			// Windows' native realpath can change only directory spelling while the
			// SDK's saved control path remains exact. Keep that approved spelling
			// only after fresh directory identity and the SDK's alias guard agree.
			const expected = resolve(path)
			const original = await lstat(expected, { bigint: true })
			if (
				path !== expected ||
				!original.isDirectory() ||
				original.isSymbolicLink() ||
				realpathSync(expected) !== expected
			)
				throw new ExpectedHostAnswer('This Pal’s workspace identity changed.')
			if (canonical !== expected) {
				if (process.platform !== 'win32' || canonical.toLowerCase() !== expected.toLowerCase())
					throw new ExpectedHostAnswer('This Pal’s workspace identity changed.')
				const actual = await lstat(canonical, { bigint: true })
				if (
					!actual.isDirectory() ||
					actual.isSymbolicLink() ||
					original.ino <= 0n ||
					actual.dev !== original.dev ||
					actual.ino !== original.ino ||
					actual.birthtimeNs !== original.birthtimeNs
				)
					throw new ExpectedHostAnswer('This Pal’s workspace identity changed.')
			}
			cwd = expected
		}
		if (!(await this.reachableFolder(() => stat(cwd))).isDirectory())
			throw new ExpectedHostAnswer('That is a file, not a folder. Choose a folder.')
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		const pending = this.projectStarting.get(cwd)
		if (pending) return pending
		const operation = this.connectProject(
			cwd,
			ownedPalWorkspace ? canonical : undefined,
			created,
			dormant,
		)
		this.projectStarting.set(cwd, operation)
		try {
			return await operation
		} finally {
			if (this.projectStarting.get(cwd) === operation) this.projectStarting.delete(cwd)
		}
	}
	private async connectProject(
		cwd: string,
		ownedPalCanonical?: string,
		created?: CreatedProjectStart,
		dormant = false,
	): Promise<ProjectView> {
		const existing = [...this.projects.values()].find(
			({ view }) =>
				view.path === cwd ||
				(view.status === 'error' &&
					ownedPalCanonical !== undefined &&
					view.path === ownedPalCanonical),
		)
		if (existing?.view.status !== 'error') {
			if (existing) return existing.view
		}
		if (existing) {
			this.backgroundWork.invalidateProject(existing.view.id)
			await this.closeClient(existing.client)
			if (this.restartingProjects.has(existing.view.id)) {
				const runs = [...this.conversations.values()]
					.filter((session) => session.view.projectId === existing.view.id)
					.map((session) => session.runSettled)
				await Promise.allSettled(runs)
			}
			if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
			this.projects.delete(existing.view.id)
		}
		// Read together, so noticing an empty folder adds no step to opening a project.
		const [isChat, isScratch, noWork] = await Promise.all([
			isNormalChatWorkspace(cwd, this.registryDirectory),
			isScratchWorkspace(cwd, this.registryDirectory),
			ownedPalCanonical ? Promise.resolve(false) : folderHasNoWork(cwd),
		])
		const emptyFolder = !isChat && noWork
		const view: ProjectView = {
			id:
				existing?.view.id ??
				this.relocations.get(cwd) ??
				this.options.projectRecords?.folderlessAt(cwd)?.id ??
				this.savedDesktop?.projects.find((item) => item.path === cwd)?.id ??
				randomUUID(),
			path: cwd,
			name: isChat ? NO_PROJECT_NAME : (this.options.projectNames?.get(cwd) ?? basename(cwd)),
			...(isChat ? { isChat: true } : {}),
			...(isScratch ? { scratch: true } : {}),
			...(this.options.projectRecords?.folderlessAt(cwd) ? { folderless: true as const } : {}),
			...projectKindField(this.options.projectRecords?.folderlessAt(cwd)),
			...(emptyFolder ? { emptyFolder: true as const } : {}),
			...(!isChat && this.options.projectFolders?.owns(cwd)
				? { folderIsNamzus: true as const }
				: {}),
			trusted: created !== undefined,
			status: 'connecting',
		}
		// The folders keep to the project folder (not its id, which is not registered yet while it
		// connects); one that is gone is left out of the start, not dropped from the list.
		const folders = [
			...new Set([
				...(this.options.extraFolders?.(cwd) ?? []),
				...(this.options.environment?.directories(view.id) ?? []),
			]),
		].filter((folder) => {
			try {
				return statSync(folder).isDirectory()
			} catch {
				return false
			}
		})
		if (!dormant) this.options.environment?.engineStarted(view.id)
		const client = new RuntimeClient(
			cwd,
			folders.length > 0
				? {
						...this.command,
						args: [...this.command.args, ...folders.flatMap((f) => ['--add-dir', f])],
					}
				: this.command,
			this.diagnostics,
		)
		this.ownedClients.add(client)
		const project = { view, client }
		// A woken engine starts empty: what the engine keeps in memory for this project is told again.
		let unread = dormant
		client.onWake?.(async () => {
			if (this.closing || this.projects.get(view.id) !== project) return
			view.connection = client.engineNumber
			if (unread) {
				// The first start of a chat listed without one: everything a connection reads is read now.
				this.options.environment?.engineStarted(view.id)
				await this.readProjectStatus(project)
				unread = false
				this.emit({ kind: 'connection', project: { ...view } })
				// The rows drawn so far are what was saved: the engine's own names replace a placeholder.
				// Not waited for: what woke the engine goes first.
				void this.listConversations(view.id)
					.then((rows) => {
						for (const row of rows)
							this.emit({ kind: 'conversation-updated', sessionId: row.id, view: row })
					})
					.catch(() => undefined)
				return
			}
			// The woken engine may be another build: asked again before a worktree conversation goes on.
			const bound = [...this.conversations.values()].some(
				(item) => item.view.projectId === view.id && this.checkouts.get(item.view.id),
			)
			if (bound) {
				const before = JSON.stringify([view.trusted, view.settingsChanged])
				await this.readProjectStatus(project)
				// What it finds may take the folder's trust away: the window asks the person again.
				if (JSON.stringify([view.trusted, view.settingsChanged]) !== before)
					this.emit({ kind: 'connection', project: { ...view } })
			} else await this.assertSettingsUnchanged(project).catch(() => undefined)
			if (view.trusted && !view.palId) {
				await this.sendProjectFolders(client, cwd).catch(() => undefined)
				await this.sendProjectContext(client, view.id).catch(() => undefined)
			}
		})
		for (const saved of this.savedDesktop?.conversations ?? []) {
			if (saved.view.projectId !== view.id || this.conversations.has(saved.view.id)) continue
			this.conversations.set(
				saved.view.id,
				this.withTurnLedger({
					view: { ...saved.view },
					runtimeSessionId: saved.runtimeSessionId,
					hasPrompted: saved.hasPrompted,
					client,

					draft: saved.draft,
					projection: emptyThread(),
					needsLoad: true,
					needsHistory: saved.hasPrompted,
					restorePending: true,
					...(saved.draftSettings ? { draftSettings: structuredClone(saved.draftSettings) } : {}),
					...(saved.providerSelection ? { providerSelection: { ...saved.providerSelection } } : {}),
				}),
			)
		}
		for (const session of this.conversations.values()) {
			if (session.view.projectId !== view.id) continue
			session.client = client
			session.needsLoad = true
		}
		this.projects.set(view.id, project)
		this.unopenedProjects.delete(view.id)
		this.rememberProjectOrder(view.id)
		this.relocations.delete(cwd)
		this.missingProjects.delete(view.id)
		client.on('frame', (frame) => {
			if (!this.closing && this.projects.get(view.id) === project) this.onFrame(project, frame)
		})
		const watching = () =>
			!this.closing && this.projects.get(view.id) === project && view.status === 'ready'
		client.on('request-slow', () => {
			if (watching())
				this.emit({
					kind: 'project-request-timeout',
					projectId: view.id,
					projectName: view.name,
					state: 'slow',
				})
		})
		client.on('request-recovered', () => {
			if (!this.closing && this.projects.get(view.id) === project)
				this.emit({
					kind: 'project-request-timeout',
					projectId: view.id,
					projectName: view.name,
					state: 'cleared',
				})
		})
		client.on('request-timeout', (detail?: { alive?: boolean }) => {
			if (!watching()) return
			this.emit({
				kind: 'project-request-timeout',
				projectId: view.id,
				projectName: view.name,
				state: 'cleared',
			})
			// An engine that said nothing for the whole wait is stuck: it is restarted here, by
			// itself, and the conversation carries on. One that was still talking is only slow.
			if (detail?.alive === false) void this.recoverStuckEngine(project)
		})
		client.on('closed', (error: Error) => {
			this.releasePanes(client, 'engine-closed')
			this.secrets.drop((held) => held.client === client)
			if (this.closing || this.projects.get(view.id) !== project) return
			this.backgroundWork.invalidateProject(view.id)
			// A connection that was working and dropped is not an unopenable folder: the
			// conversation stays on screen and Namzu reconnects by itself.
			const lost = view.status === 'ready' && !view.missing
			const failure = view.status === 'error' && view.error ? view.error : engineFailureText(error)
			view.status = 'error'
			view.error = failure
			if (lost) view.lost = true
			for (const session of this.conversations.values()) {
				if (session.view.projectId !== view.id) continue
				const threadAsks = [...session.permissions.values()]
					.filter((prompt) => outlivesTurn(prompt.request))
					.map((prompt) => prompt.request.id)
				session.turn.engineClosed()
				if (lost || this.restartingProjects.has(view.id)) session.connectionLost = true
				this.state(session, failure)
				// A thread's card goes by name: clearing everything leaves those up.
				for (const requestId of threadAsks)
					this.emit({ kind: 'permission-cleared', sessionId: session.view.id, requestId })
				this.emit({ kind: 'permission-cleared', sessionId: session.view.id })
			}
			this.emit({ kind: 'connection', project: { ...view } })
			if (lost && this.options.autoReconnect) void this.reconnectAfterLoss(view.id)
		})
		if (created) {
			// The row is on screen now; the engine starts behind it.
			this.emit({ kind: 'connection', project: { ...view } })
			created.registered(view)
		}
		if (dormant) {
			client.startAsleep()
			// Listed from what was saved: a chat's own folder is trusted by the mark this app put in it.
			view.trusted = true
			view.status = 'ready'
			Object.assign(project, {
				conversationCatalogue: new Map(
					(this.savedDesktop?.conversations ?? []).flatMap((item) =>
						item.view.projectId === view.id ? [[item.view.id, { ...item.view }] as const] : [],
					),
				),
			})
			this.emit({ kind: 'connection', project: { ...view } })
			return { ...view }
		}
		try {
			if (created) await created.before.catch(() => undefined)
			await client.start(this.firstReadOf(project)).finally(() => this.firstReads.tell(cwd))
			view.connection = client.engineNumber
			if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
			await this.readProjectStatus(project, created)
			view.status = 'ready'
		} catch (error) {
			view.status = 'error'
			view.error = engineFailureText(error)
			// The early row said trusted; a failed start must not leave that claim standing.
			if (created) view.trusted = false
			await this.closeClient(client)
			if (this.closing) throw error
		}
		// Asked before anyone is told the engine is up, so it is the first thing the engine reads.
		if (view.status === 'ready') this.readFrontHistory(view.id)
		this.emit({ kind: 'connection', project: { ...view } })
		if (view.status === 'ready') {
			this.clearLostErrors(view.id)
			this.undoRetries.reconnected(view.id)
		}
		this.persistDesktop()
		return { ...view }
	}
	/**
	 * Reads the saved conversations in front of a pane as soon as their project's engine can answer,
	 * ahead of the lists and everything else a window asks a connected project. The window's own
	 * read of one joins this one.
	 */
	private readFrontHistory(projectId: string): void {
		const front = this.options.conversationsOpen?.()
		if (!front || !this.projects.get(projectId)?.view.trusted) return
		for (const session of this.conversations.values())
			if (
				session.view.projectId === projectId &&
				session.restorePending &&
				session.needsHistory &&
				front.has(session.view.id)
			)
				// Nothing is said here: the window's own read tries again, and says why it could not.
				void this.restoreConversationHistory(session).catch(() => undefined)
	}
	/** What the window in front may draw before its own read is answered, see `FirstReads`. */
	private readonly firstReads = new FirstReads<Awaited<ReturnType<Operator['openConversation']>>>()
	/**
	 * Names the conversations on screen that the engines about to start tell first: one for each
	 * folder, the earlier of `tabs` before the later. A Pal's is told as it is allowed to be shown
	 * and not as its log holds it, one nothing was sent in has no log, and a paused project's
	 * engine is only started to be stopped.
	 */
	nameFirstReads(tabs: readonly string[]): void {
		for (const tab of tabs) {
			const saved = this.savedDesktop?.conversations.find((item) => item.view.id === tab)
			if (!saved?.hasPrompted || saved.view.palId || saved.view.unsent) continue
			const { projectId } = saved.view
			const path = this.savedDesktop?.projects.find((item) => item.id === projectId)?.path
			if (path && !this.options.environment?.paused(projectId)) this.firstReads.name(path, tab)
		}
	}
	/**
	 * What may be drawn of a conversation before it is opened: its newest turns while its log is read,
	 * or what the start of its engine tells of it, once it has. Null where nothing is told.
	 */
	async firstTold(
		projectId: string,
		sessionId: string,
	): Promise<Awaited<ReturnType<Operator['openConversation']>> | null> {
		this.readAhead(projectId, sessionId)
		const read = this.logReadOf(sessionId)
		if (read) return this.recentTold(read, projectId, sessionId)
		const told = await this.firstReads.read(sessionId)
		return told && this.conversations.get(sessionId)?.view.projectId === projectId ? told : null
	}
	/** The conversation this start of a project's engine is asked to tell, where one is named. */
	private firstReadOf(project: Project): FirstRead | undefined {
		const { path } = project.view
		const session = this.conversations.get(this.firstReads.starts(path) ?? '')
		if (!session || session.view.projectId !== project.view.id) return undefined
		return {
			sessionId: session.runtimeSessionId,
			tell: (history) =>
				this.firstReads.tell(path, this.pictureOf(project, session, history as SavedHistory)),
		}
	}
	/**
	 * The conversation as its own read will show it, from what its engine told before it was
	 * asked. Only a picture: nothing is kept of it here, and the read is made all the same.
	 */
	private async pictureOf(project: Project, session: Conversation, history: SavedHistory) {
		if (!Array.isArray(history?.messages)) return undefined
		// The engine trusts this folder; whether its settings are those the person saw is asked here.
		if ((await this.settingsChangedSinceTrust(project.view.path)).length > 0) return undefined
		if (
			this.closing ||
			this.projects.get(project.view.id) !== project ||
			this.removingProjects.has(project.view.id) ||
			this.conversations.get(session.view.id) !== session ||
			!session.needsHistory
		)
			return undefined
		const thread = restoredThread(session.projection, history)
		return {
			messages: thread.messages,
			partial: history.partial,
			thread: { ...thread, turnLedger: session.turn.snapshot() },
		}
	}
	/** What a started engine says of its project: trust, Pal and the review modes it offers. */
	private async readProjectStatus(project: Project, created?: CreatedProjectStart): Promise<void> {
		const { view, client } = project
		const cwd = view.path
		const status = (await client.request('namzu/project/status')) as {
			trusted: boolean
			pal?: PalView
			conversationWorktrees?: unknown
			worktreeManagement?: unknown
		}
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		view.trusted = status.trusted === true
		if (status.conversationWorktrees === true && !status.pal && !view.isChat) view.worktrees = true
		else delete view.worktrees
		if (view.worktrees && status.worktreeManagement === true) view.worktreeManagement = true
		else delete view.worktreeManagement
		if (client.supportsShell?.() && !status.pal) view.shell = true
		else delete view.shell
		// A folder Namzu just renamed was trusted under its old name, and one Namzu just made was
		// created by the person's own click: either way the creation is the consent, and asking now,
		// before the first event, keeps the window from reading it twice.
		if (!status.pal && (created || this.trustOnConnect.has(cwd))) {
			if (!view.trusted)
				await client.request('namzu/project/trust', {
					cwd,
					confirmed: true,
					...(created?.approve ? { approve: created.approve } : {}),
				})
			view.trusted = true
			// Also where the engine trusted the folder by itself. What was written into it since the
			// person was asked, or since it was renamed, is found by the look below.
			await this.recordTrustedSettings(cwd, created?.asked ?? this.trustOnConnect.get(cwd))
			if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		}
		if (view.trusted && !status.pal) {
			// The host says trusted, but the folder's automatic settings may have changed since
			// this app trusted it: until the person confirms again it behaves as untrusted.
			const changed = await this.settingsChangedSinceTrust(cwd)
			if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
			if (changed.length > 0) {
				view.trusted = false
				view.settingsChanged = changed
			} else delete view.settingsChanged
		}
		if (view.trusted && !status.pal) {
			await this.sendProjectFolders(client, cwd).catch(() => undefined)
			await this.sendProjectContext(client, view.id).catch(() => undefined)
		}
		if (status.pal) {
			view.palId = status.pal.id
			view.name = status.pal.name
			this.palRecords.set(status.pal.id, status.pal)
		}
		// The review modes the engine lets this project use: the composer offers no others.
		const permissionModes = client.promptPermissionModes?.()
		if (permissionModes) view.permissionModes = [...permissionModes]
		if (client.noHostFiles) view.noHostFiles = true
		else delete view.noHostFiles
	}
	private project(id: unknown): Project {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (typeof id !== 'string') throw new Error('Invalid project.')
		if (this.removingProjects.has(id))
			throw new ExpectedHostAnswer('This project is being removed.')
		const project = this.projects.get(id)
		if (!project || project.view.status !== 'ready')
			throw new ExpectedHostAnswer(
				'Namzu is not connected to this project. Reconnect it, then try again.',
			)
		// Every action on a project passes here: a folder that has gone is said to be gone, not "untrusted".
		if (!existsSync(project.view.path)) {
			this.markFolderMissing(project)
			throw new ExpectedHostAnswer(project.view.error)
		}
		return project
	}
	/**
	 * The running host of a project that may hold terminals, for the terminal tabs. A terminal runs
	 * on the person's machine like the agent's own tools do, so the folder must be trusted first.
	 */
	async terminalHost(target: unknown): Promise<{
		project: {
			id: string
			name: string
			path: string
			isChat?: boolean
			conversationId?: string
		}
		connection: RuntimeClient
	}> {
		const owner = conversationOfFilesId(target)
		const session = owner === undefined ? undefined : this.session(owner)
		if (session) this.assertWorktreeMade(session.view.id)
		const projectId = session ? session.view.projectId : target
		if (typeof projectId === 'string') this.assertFolderPresent(projectId)
		const project = this.project(projectId)
		if (project.view.palId) throw new ExpectedHostAnswer('A Pal’s workspace has no terminal here.')
		if (!project.view.trusted)
			throw new ExpectedHostAnswer('Trust this project to open a terminal in it.')
		// The shell, and the `namzu` typed into it, would read folder settings that changed since the last look.
		await this.assertSettingsUnchanged(project)
		const checkout = session && this.assertCopy(session)
		// Only a worktree conversation is asked for by name. With no record of its copy, a shell
		// here would be the project's.
		if (session && !checkout) throw new ExpectedHostAnswer(WORKTREE_MISSING)
		if (session && checkout) {
			// The engine starts a shell outside its project only in a worktree it has opened.
			await project.client.request('namzu/project/git', { sessionId: session.runtimeSessionId })
		}
		return {
			project: {
				id: project.view.id,
				name: project.view.name,
				path: checkout ? checkout.folder : terminalFolder(project.view, homedir()),
				...(project.view.isChat ? { isChat: true } : {}),
				...(session && checkout ? { conversationId: session.view.id } : {}),
			},
			connection: project.client,
		}
	}
	/**
	 * The worktree a conversation works in, checked to be there, or none. Where it is gone, or the
	 * engine cannot work in it, this says so: nothing is read or written in the project folder for it.
	 */
	private assertCopy(session: Conversation): ConversationCheckout | undefined {
		const checkout = this.checkouts.get(session.view.id)
		if (!checkout) return undefined
		if (!this.projects.get(session.view.projectId)?.view.worktrees)
			throw new ExpectedHostAnswer(WORKTREE_UNSUPPORTED)
		if (!checkoutPresent(checkout)) throw this.worktreeGone(session.view.id)
		return checkout
	}
	/** A terminal found a conversation's worktree removed: the window hears of it at once. */
	noteWorktreeGone(sessionId: string): void {
		const checkout = this.checkouts.get(sessionId)
		if (checkout && !checkoutPresent(checkout)) this.worktreeGone(sessionId)
	}
	/** The window shows the way back from the conversation's own view, so it hears of the loss. */
	private worktreeGone(sessionId: string): ExpectedHostAnswer {
		const session = this.conversations.get(sessionId)
		if (session && !this.saidGone.has(sessionId)) {
			this.saidGone.add(sessionId)
			this.emitConversationView(session)
		}
		return new ExpectedHostAnswer(WORKTREE_MISSING)
	}
	/**
	 * Between the request and the worktree there is no folder of the conversation's own yet, and the
	 * project's must not stand in for it.
	 */
	private assertWorktreeMade(sessionId: string): void {
		if (this.makingWorktree.has(sessionId)) throw new ExpectedHostAnswer(WORKTREE_MAKING)
	}
	/** Refuses what an engine that knows nothing of the worktree would do in the project folder. */
	private assertCopySupported(session: Conversation): void {
		if (
			this.checkouts.get(session.view.id) &&
			!this.projects.get(session.view.projectId)?.view.worktrees
		)
			throw new ExpectedHostAnswer(WORKTREE_UNSUPPORTED)
	}
	/** The same, for a message: nothing of it was taken, so it stays in the box. */
	private assertCopyForMessage(session: Conversation): void {
		try {
			this.assertCopy(session)
		} catch (error) {
			throw Object.assign(error as Error, { notSent: true })
		}
	}
	/**
	 * A worktree can be removed, by an archive or from outside, while the engine reads it: what the
	 * engine then fails with is the missing folder, not a fault of the call.
	 */
	private answerWithoutCopy(params: { sessionId?: string }, folder: string, error: unknown): never {
		if (params.sessionId && !existsSync(folder)) throw new ExpectedHostAnswer(WORKTREE_MISSING)
		throw error
	}
	/** The project of a call that names a project or one conversation's files. */
	private projectOf(target: unknown): Project {
		const owner = conversationOfFilesId(target)
		return this.project(owner === undefined ? target : this.session(owner).view.projectId)
	}
	/**
	 * Where a call that names a project, or `conversation:<id>`, works: the folder, and what a
	 * request to the engine adds so that it works there too. Only a conversation with a worktree
	 * differs from its project.
	 */
	private place(target: unknown): {
		project: Project
		folder: string
		params: { sessionId?: string }
	} {
		const owner = conversationOfFilesId(target)
		if (owner === undefined) {
			const project = this.project(target)
			return { project, folder: project.view.path, params: {} }
		}
		const session = this.session(owner)
		this.assertWorktreeMade(session.view.id)
		const project = this.project(session.view.projectId)
		const checkout = this.assertCopy(session)
		return checkout
			? { project, folder: checkout.folder, params: { sessionId: session.runtimeSessionId } }
			: { project, folder: project.view.path, params: {} }
	}
	private session(id: unknown): Conversation {
		if (typeof id !== 'string') throw new Error('Invalid conversation.')
		this.assertConversationAvailable(id)
		const session = this.conversations.get(id)
		if (!session) throw new ExpectedHostAnswer('Open this conversation first.')
		this.project(session.view.projectId)
		return session
	}
	async admitClosedConversation(id: string, alreadyOpen: boolean): Promise<boolean> {
		if (this.isComputerSession(id)) return false
		if (!alreadyOpen) await this.untilRestored([id])
		if (this.removedConversations.has(id) || this.archivedOwners.has(id)) return false
		const view =
			this.conversations.get(id)?.view ??
			[...this.projects.values()]
				.find((project) => project.conversationCatalogue?.has(id))
				?.conversationCatalogue?.get(id) ??
			this.savedDesktop?.conversations.find((item) => item.view.id === id)?.view
		if (!view || this.removingProjects.has(view.projectId)) return false
		this.assertConversationAvailable(id)
		if (alreadyOpen) return true
		try {
			await this.openConversation(view.projectId, id)
		} catch (error) {
			if (
				this.removedConversations.has(id) ||
				(error instanceof Error &&
					/does not belong to this project|no longer in this project/.test(error.message))
			)
				return false
			throw error
		}
		return true
	}
	private assertConversationAvailable(id: string): void {
		if (this.removedConversations.has(id))
			throw new ExpectedHostAnswer('This conversation is no longer available.')
		if (this.archivingConversations.has(id) || this.pendingConversationRemovals.has(id))
			throw new ExpectedHostAnswer('Wait for this conversation’s removal to finish.')
	}
	/**
	 * The folders added to the project a Files id names, as the Files pane, "@" and Changes read
	 * them. A conversation's own folder of files, a chat and a Pal have none.
	 */
	private async addedFoldersOf(target: unknown): Promise<AddedFolder[]> {
		const owner = conversationOfFilesId(target)
		const checkout = owner === undefined ? undefined : this.checkouts.get(owner)
		if (owner !== undefined && !checkout) return []
		const { view } = this.project(owner === undefined ? target : this.session(owner).view.projectId)
		if (!view.trusted || view.isChat || view.palId) return []
		return addedFolders(
			[view.path, ...(checkout ? [checkout.folder] : [])],
			[
				...(this.options.extraFolders?.(view.path) ?? []),
				...(this.options.environment?.directories(view.id) ?? []),
			],
		)
	}
	/** The added folders' own names, for the window to tell their files from any other whole path. */
	async projectAddedFolders(projectId: string): Promise<string[]> {
		return (await this.addedFoldersOf(projectId)).map((folder) => folder.path)
	}
	/**
	 * `place` pointed at an added folder a Changes or Commit call names. The window's word is only
	 * ever matched against the folders the person gave the project.
	 */
	private async addedPlace(target: unknown, folder: unknown) {
		const at = this.place(target)
		if (!at.project.client.supportsProjectRepositories())
			throw new ExpectedHostAnswer('Update Namzu to a version that can work in an added folder.')
		const found = inAddedFolder(await this.addedFoldersOf(target), folder)
		if (!found || found.rel)
			throw new ExpectedHostAnswer('That folder is not one of the folders of this project.')
		return {
			project: at.project,
			folder: found.folder.real,
			params: { ...at.params, folder: found.folder.path },
		}
	}
	/**
	 * The repositories Changes can choose between: the folder the work is in and each added one
	 * that is a repository. Empty for a project with no added folder, which has no choice to make.
	 */
	async projectRepositories(projectId: string): Promise<ProjectRepositoryView[]> {
		const { project, params } = this.place(projectId)
		const { view } = project
		if (!view.trusted || view.isChat || view.palId || !project.client.supportsProjectRepositories())
			return []
		const added = await this.addedFoldersOf(projectId)
		if (added.length === 0) return []
		const client = project.client
		// The engine learns the folders again first, so one just given is among them.
		await this.sendProjectFolders(client, view.path)
		const result = (await client.request(PROJECT_REPOSITORIES_METHOD, params)) as {
			repositories?: unknown
		} | null
		if (this.projects.get(view.id) !== project || project.client !== client) return []
		if (!result || !Array.isArray(result.repositories)) return []
		const own = basename(view.path)
		const rows: ProjectRepositoryView[] = []
		for (const row of result.repositories.slice(0, 17)) {
			const { folder, branch } = (row ?? {}) as {
				folder?: unknown
				branch?: unknown
			}
			const found = folder === undefined ? undefined : inAddedFolder(added, folder)
			if (folder !== undefined && (!found || found.rel)) continue
			const clashes = added.some((item) => basename(item.real) === own)
			const name = found
				? clashes && basename(found.folder.real) === own
					? `${basename(dirname(found.folder.real))}/${own}`
					: found.folder.label
				: clashes
					? `${basename(dirname(view.path))}/${own}`
					: own
			rows.push({
				...(found ? { folder: found.folder.path } : {}),
				name: withoutControls(name).slice(0, 255),
				branch: typeof branch === 'string' ? withoutControls(branch).slice(0, 255) : null,
			})
		}
		return rows
	}
	/**
	 * Tells the engine which folders the project carries besides its own. An engine that does not
	 * know the call keeps working in the project folder alone; a refusal is recorded, never shown,
	 * because the project itself is fine.
	 */
	private async sendProjectFolders(client: RuntimeClient, path: string): Promise<boolean> {
		if (!client.supportsProjectFolders()) return false
		// An empty list is said too: the engine, a woken one most of all, was launched with the folders
		// the project had when it first connected. One that is gone is left out, as at the start.
		const folders = (this.options.extraFolders?.(path) ?? []).filter((folder) => {
			try {
				return statSync(folder).isDirectory()
			} catch {
				return false
			}
		})
		try {
			const reply = (await client.request('namzu/project/folders', { cwd: path, folders })) as
				| { whole?: unknown }
				| null
				| undefined
			// An older engine takes the list and still adds the folders it was launched with.
			return reply?.whole === true
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'namzu/project/folders', error })
			throw new ExpectedHostAnswer(
				'The project saved its folders, but the engine did not take them. Restart Namzu in this project to try again.',
			)
		}
	}
	private readonly contextSent = new Set<string>()
	/**
	 * Tells the engine the project's brief and helper agents choice. An engine that does not know
	 * the call keeps working without them; a refusal is recorded, never shown.
	 */
	private async sendProjectContext(
		client: RuntimeClient,
		projectId: string,
		/** The Overview being made right now: its conversation does not exist in the list yet. */
		overviewSessionId?: string,
	): Promise<void> {
		const read = this.options.projectContext
		if (!read || !client.supportsProjectContext()) return
		const { brief, helper, autoContinue } = read(projectId)
		const overviewId =
			overviewSessionId ??
			[...this.conversations.values()].find(
				(item) => item.view.projectId === projectId && item.view.overview === true,
			)?.runtimeSessionId
		const project = this.projects.get(projectId)
		const overview =
			overviewId && project
				? {
						sessionId: overviewId,
						projectId,
						projectName: project.view.name,
						...(project.view.folderless ? { folderless: true as const } : {}),
					}
				: undefined
		const held = autoContinue === false
		if (!brief && !helper && !overview && !held && !this.contextSent.has(projectId)) return
		try {
			await client.request('namzu/project/context', {
				...(brief ? { brief } : {}),
				...(helper ? { helper } : {}),
				...(overview ? { overview } : {}),
				...(held ? { autoContinue: false } : {}),
			})
			if (brief || helper || overview || held) this.contextSent.add(projectId)
			else this.contextSent.delete(projectId)
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'namzu/project/context', error })
		}
	}
	/** Hands the engine the project's current brief and helper choice: the next conversation reads them. */
	async applyProjectContext(projectId: unknown): Promise<void> {
		if (typeof projectId !== 'string') return
		const project = this.projects.get(projectId)
		if (!project || !project.view.trusted || project.view.palId) return
		await this.sendProjectContext(project.client, projectId)
	}
	/**
	 * Tells the engine which granted folder this conversation works in, before its prompt goes. Sent
	 * again after the engine restarted, and cleared when the choice is gone. An engine that does not
	 * know the call keeps working in the project folder; a refusal is recorded, never shown.
	 */
	private async sendConversationFolder(session: Conversation, first: boolean): Promise<void> {
		const read = this.options.conversationFolders
		if (!read || session.view.palId || !session.client.supportsSessionFolder()) return
		const folder = read.forPrompt(session.view.projectId, session.view.id, first)
		const sent = session.folderSent
		if (sent?.client === session.client && sent.folder === folder) return
		if (!sent && folder === undefined) return
		try {
			await session.client.request('namzu/project/session-folder', {
				sessionId: session.runtimeSessionId,
				folder: folder ?? null,
			})
			session.folderSent = { client: session.client, folder }
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'namzu/project/session-folder', error })
		}
	}
	/**
	 * Work set to run in a folder that is no longer granted ends: a reply in progress is stopped, the
	 * commands it left running are too, and the engine forgets the folder. True when a reply was
	 * running.
	 */
	async endConversationFolder(sessionId: string): Promise<boolean> {
		const session = this.conversations.get(sessionId)
		if (!session) return false
		const running = session.running
		if (running) await this.cancel(sessionId)
		if (!session.needsLoad && this.mayHaveJobs(session)) await this.stopJobsOf(session)
		if (session.folderSent?.folder !== undefined) {
			const { client } = session
			session.folderSent = undefined
			if (client.supportsSessionFolder())
				await client
					.request('namzu/project/session-folder', {
						sessionId: session.runtimeSessionId,
						folder: null,
					})
					.catch(() => undefined)
		}
		return running
	}
	/**
	 * Every reply of a project stops, and the commands its conversations left running end. Returns
	 * how many were replying.
	 */
	async endProjectWork(projectId: string): Promise<number> {
		let stopped = 0
		for (const session of [...this.conversations.values()]) {
			if (session.view.projectId !== projectId || session.view.palId) continue
			if (session.running) {
				stopped++
				await this.cancel(session.view.id).catch((error) =>
					this.diagnostics?.record('ipc_failed', { operation: 'session/cancel', error }),
				)
			}
			if (!session.needsLoad && this.mayHaveJobs(session)) await this.stopJobsOf(session)
		}
		return stopped
	}
	/**
	 * Starts a project's engine again with the folders the project has now: for one that did not
	 * say it let a folder go. What it was still running ends with it.
	 */
	async restartForFolders(projectId: string): Promise<void> {
		const project = this.projects.get(projectId)
		if (!project || project.view.palId || !project.view.trusted || project.view.status !== 'ready')
			return
		await this.restartConnection(project)
	}
	/** The background commands of one conversation end; one that cannot be stopped is recorded. */
	private async stopJobsOf(session: Conversation): Promise<void> {
		const sessionId = session.runtimeSessionId
		try {
			const jobs = await session.client.request('namzu/jobs/list', { sessionId }, 8_000)
			for (const job of Array.isArray(jobs) ? (jobs as { id?: unknown; status?: unknown }[]) : [])
				if (job?.status === 'running' && typeof job.id === 'string')
					await session.client.request('namzu/jobs/stop', { sessionId, jobId: job.id })
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'namzu/jobs/stop', error })
		}
		this.backgroundWork.invalidate(session.view.id)
		this.trackBackgroundWork(session.view.id)
	}
	/**
	 * Hands the engine the project's current folders. True when a running engine took the list, which
	 * then holds for the conversations it has open too.
	 */
	async applyProjectFolders(projectId: unknown): Promise<boolean> {
		// One that is still connecting takes them too: the list it was sent on the way may be older.
		const known = typeof projectId === 'string' ? this.projects.get(projectId) : undefined
		const project = known?.view.status === 'connecting' ? known : this.project(projectId)
		if (!project.view.trusted || project.view.palId) return false
		return this.sendProjectFolders(project.client, project.view.path)
	}
	/** The folder the project lives in, for the folders list; absent when the project is unknown. */
	projectRoot(projectId: unknown): string | undefined {
		if (typeof projectId !== 'string') return undefined
		const known = this.projects.get(projectId)?.view ?? this.missingProjects.get(projectId)
		return known && !known.palId && !known.isChat ? known.path : undefined
	}
	async trust(id: string, approve?: ShownEntry[], asked?: AskedSettings): Promise<ProjectView> {
		const project = this.project(id)
		await project.client.request('namzu/project/trust', {
			cwd: project.view.path,
			confirmed: true,
			...(approve ? { approve } : {}),
		})
		await this.recordTrustedSettings(project.view.path, asked)
		// The yes was to the folder as the question showed it: what was written since is asked about.
		const changed = asked ? await this.settingsChangedSinceTrust(project.view.path) : []
		project.view.trusted = changed.length === 0
		project.view.settingsChanged = changed.length > 0 ? changed : undefined
		if (project.view.trusted)
			await this.sendProjectFolders(project.client, project.view.path).catch(() => undefined)
		// Every window hears it, the asking one included: a window's last word on a project is its
		// latest event, and an answer may reach the window before the event that preceded it.
		this.emit({ kind: 'connection', project: { ...project.view } })
		return { ...project.view }
	}
	/** Fail open on a read error: the host's own trust still applies, and the error is recorded. */
	private async settingsChangedSinceTrust(path: string): Promise<string[]> {
		if (!this.folderGuard) return []
		try {
			return await this.folderGuard.check(path)
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'folderFingerprint', error })
			return []
		}
	}
	/**
	 * The CLI reads a folder's hooks, plugins and commands when a session is created, long after
	 * connect: look again right before work that makes it read them. A folder that changed is
	 * untrusted until the person answers, and the work is refused.
	 */
	private async assertSettingsUnchanged(project: Project): Promise<void> {
		if (!this.folderGuard || project.view.palId || !project.view.trusted) return
		const changed = await this.settingsChangedSinceTrust(project.view.path)
		if (changed.length === 0) return
		project.view.trusted = false
		project.view.settingsChanged = changed
		this.emit({ kind: 'connection', project: { ...project.view } })
		throw new ExpectedHostAnswer(
			'This folder’s automatic settings changed. Review and trust it again.',
		)
	}
	/** The re-prompt setting went from off to on: what changed while it was off is not news. */
	async rebaselineTrusted(): Promise<void> {
		for (const project of [...this.projects.values()]) {
			if (project.view.status !== 'ready' || !project.view.trusted || project.view.palId) continue
			await this.recordTrustedSettings(project.view.path)
		}
	}
	private async recordTrustedSettings(
		path: string,
		asked?: AskedSettings | FolderFingerprint,
	): Promise<void> {
		const failed = (error: unknown) =>
			this.diagnostics?.record('ipc_failed', { operation: 'folderFingerprint', error })
		let seen: FolderFingerprint | undefined
		try {
			seen = await asked
		} catch (error) {
			failed(error)
			// The person said yes to a folder nobody could read: what it holds was not part of that.
			seen = NOTHING_SEEN
		}
		try {
			await this.folderGuard?.record(path, seen)
		} catch (error) {
			failed(error)
		}
	}
	private idleArchiveProtection(project: Project): string[] {
		const protect = new Set(this.options.openConversationTabs?.())
		for (const view of project.conversationCatalogue?.values() ?? [])
			if (view.pinned) protect.add(view.id)
		for (const { view, draft, runtimeSessionId } of this.savedDesktop?.conversations ?? [])
			if (view.pinned || draft || protect.has(view.id)) {
				protect.add(view.id)
				protect.add(runtimeSessionId)
			}
		for (const file of this.attachmentFiles.values()) if (file.draft) protect.add(file.ownerId)
		for (const { view, draft, runtimeSessionId } of this.conversations.values())
			if (view.pinned || draft || protect.has(view.id)) {
				protect.add(view.id)
				protect.add(runtimeSessionId)
			}
		return [...protect]
	}

	private dropArchivedDraft(sessionId: string): void {
		this.archivedDrafts.delete(sessionId)
		this.archivedOwners.delete(sessionId)
		for (const [attachmentId, file] of this.attachmentFiles)
			if (file.ownerId === sessionId) this.attachmentFiles.delete(attachmentId)
	}

	private dropProjectArchivedDrafts(projectId: string): void {
		for (const draft of this.archivedDrafts.values())
			if (draft.projectId === projectId) this.dropArchivedDraft(draft.sessionId)
	}

	/** See `DesktopApi.olderConversations`. */
	async olderConversations(id: string, load: boolean): Promise<boolean> {
		const project = this.projects.get(id)
		if (!project || project.view.palId) return false
		if (load && project.listHasMore)
			project.listDepth = Math.min(
				(project.listDepth ?? CONVERSATION_PAGE) + CONVERSATION_PAGE,
				CONVERSATION_DEPTH_MAX,
			)
		return project.listHasMore === true
	}

	/** `everything` lists past what the person has asked to see, for an action on the whole project. */
	async listConversations(id: string, everything = false): Promise<ConversationView[]> {
		const known = this.projects.get(id)
		if (known?.view.status === 'error')
			return [...this.conversations.values()]
				.filter((session) => !session.computerSession && session.view.projectId === id)
				.map((session) => this.displayConversation(session.view))
		const project = this.project(id)
		if (!project.view.trusted) return []
		const depth = everything ? CONVERSATION_DEPTH_MAX : (project.listDepth ?? CONVERSATION_PAGE)
		// A sleeping engine is not woken to draw the sidebar: the list it gave last is shown. Asking
		// for older conversations does wake it.
		if (
			project.client.isSleeping?.() &&
			project.conversationCatalogue &&
			depth <= (project.listedDepth ?? CONVERSATION_PAGE)
		) {
			const views = new Map(project.conversationCatalogue)
			for (const session of this.conversations.values())
				if (
					!session.computerSession &&
					session.view.projectId === id &&
					!views.has(session.view.id)
				)
					views.set(session.view.id, { ...session.view })
			return [...views.values()].map((view) => this.displayConversation(view))
		}
		const assertCurrent = this.metadataRead(project)
		const archivedDrafts = new Map(
			[...this.archivedDrafts].filter(([, draft]) => draft.projectId === id),
		)
		const answered = (await project.client.request(
			project.view.palId ? 'namzu/pals/conversations/list' : 'namzu/conversations/list',
			project.view.palId
				? { palId: project.view.palId }
				: {
						limit: depth,
						moreRow: true,
						namedRows: true,
						idleArchivedRows: true,
						protect: this.idleArchiveProtection(project),
						archivedDraftIds: [...archivedDrafts.keys()],
					},
		)) as {
			id: string
			title: string
			updatedAt: string
			harness?: ConversationView['harness']
			palGreeting?: ConversationView['palGreeting']
			replied?: unknown
			scheduled?: unknown
			archivedDraftMissing?: true
			more?: unknown
			pr?: { url?: unknown }
		}[]
		assertCurrent()
		if (!Array.isArray(answered)) throw new Error('Namzu returned an invalid conversation list.')
		const rows = answered.filter((row) => row.more !== true)
		this.options.pullRequests?.listed(
			rows.flatMap((row) =>
				typeof row.pr?.url === 'string'
					? [{ id: this.runtimeSession(project, row.id)?.view.id ?? row.id, url: row.pr.url }]
					: [],
			),
		)
		// A read of everything is not the sidebar's: what "show older" counts from stays.
		if (!everything) {
			project.listHasMore = rows.length < answered.length
			project.listedDepth = depth
		}
		for (const row of rows) {
			const listedId = this.runtimeSession(project, row.id)?.view.id ?? row.id
			this.listedConversations.add(listedId)
			if (row.scheduled === true) this.scheduledSessions.add(listedId)
			if ((row as { named?: unknown }).named === true) {
				this.personNamed.add(listedId)
				// Another title than the reply gave: the person has named it since, outside this app.
				const given = this.assistantNamed.get(listedId)
				if (given !== undefined && given !== row.title && !this.conversationTitles.has(listedId))
					this.assistantNamed.delete(listedId)
			}
		}
		let forgotDraft = false
		for (const row of rows)
			if (
				row.archivedDraftMissing === true &&
				archivedDrafts.has(row.id) &&
				this.archivedDrafts.get(row.id) === archivedDrafts.get(row.id)
			) {
				this.dropArchivedDraft(row.id)
				forgotDraft = true
			}
		if (forgotDraft) this.persistDesktop(true)
		// Conversations the engine archived for being idle: dropped the way a person's archive is, so a
		// row this window still holds goes with it and no one is left on an archived conversation.
		const swept = rows.filter((row) => (row as { idleArchived?: unknown }).idleArchived === true)
		for (const row of swept) {
			try {
				await this.removeConversation(row.id, { swept: true })
			} catch {
				// Not a row this window knew, or one that has since become busy: nothing to drop.
			}
		}
		const views = rows
			.filter((row) => !row.archivedDraftMissing && !this.isComputerSession(row.id))
			.filter(
				(row) =>
					!this.removedConversations.has(row.id) &&
					(row as { idleArchived?: unknown }).idleArchived !== true,
			)
			.map((row) => ({
				id: this.runtimeSession(project, row.id)?.view.id ?? row.id,
				...this.projectChatMark(project, row),
				updatedAt: row.updatedAt,
				projectId: id,
				...(this.runtimeSession(project, row.id)?.view.pinned ||
				(!this.runtimeSession(project, row.id) &&
					(project.conversationCatalogue?.get(row.id)?.pinned ||
						this.savedDesktop?.conversations.find((item) => item.view.id === row.id)?.view.pinned))
					? { pinned: true as const }
					: {}),
				...(row.harness
					? { harness: row.harness }
					: this.runtimeSession(project, row.id)?.view.harness
						? { harness: this.runtimeSession(project, row.id)?.view.harness }
						: {}),
				...(project.view.palId ? { palId: project.view.palId } : {}),
				// The log's word, or this run's own: a turn that just ended may not be indexed yet.
				...(row.replied === true ||
				this.runtimeSession(project, row.id)?.view.replied ||
				(!this.runtimeSession(project, row.id) &&
					this.savedDesktop?.conversations.find((item) => item.view.id === row.id)?.view.replied)
					? { replied: true as const }
					: {}),
				...(project.view.palId && row.palGreeting ? { palGreeting: row.palGreeting } : {}),
				...((
					this.runtimeSession(project, row.id)?.view ??
					this.savedDesktop?.conversations.find((item) => item.view.id === row.id)?.view
				)?.closedWhileRunning
					? { closedWhileRunning: true as const }
					: {}),
			}))
		const returned = new Set(views.map((row) => row.id))
		for (const session of this.conversations.values()) {
			if (session.computerSession || session.view.projectId !== id || returned.has(session.view.id))
				continue
			if (
				!session.needsLoad ||
				session.restorePending ||
				session.running ||
				session.queue.length ||
				session.draft.length ||
				this.attachments(session.view.id).length ||
				session.draftSettings?.choice ||
				session.draftSettings?.options?.speed !== undefined ||
				session.draftSettings?.options?.effort !== undefined ||
				session.draftSettings?.options?.hypermode !== undefined ||
				session.draftSettings?.options?.permissionMode !== undefined
			)
				views.unshift({ ...session.view })
		}
		project.conversationCatalogue = new Map(views.map((view) => [view.id, { ...view }]))
		let renamed = false
		for (const view of views) {
			const session = this.conversations.get(view.id)
			if (!session) continue
			if (view.harness && view.harness !== 'namzu') session.view.title = view.title
			// The name and date a chat is listed by are saved with it, so it can be listed next time
			// without its engine.
			const title = session.view.title === 'New conversation' && view.title !== session.view.title
			if (title) session.view.title = view.title
			if (title || session.view.updatedAt !== view.updatedAt) {
				session.view.updatedAt = view.updatedAt
				renamed = true
			}
		}
		if (renamed) this.persistDesktopSoon()
		return views.map((view) => this.displayConversation(view))
	}
	/**
	 * A listed row's title, and the project chat's own mark. The engine's index knows only the first
	 * message, so a row of the project's chat (kept in this window's own record, open or saved) takes the
	 * record's title and carries `overview` and `greeted`, or the list would hand the window an ordinary
	 * conversation named after the first message and the chat would lose its panel and its name.
	 */
	private projectChatMark(
		project: Project,
		row: { id: string; title: string },
	): Pick<ConversationView, 'title' | 'overview' | 'greeted'> {
		if (project.view.palId) return { title: row.title }
		const known =
			this.runtimeSession(project, row.id)?.view ??
			this.savedDesktop?.conversations.find((item) => item.view.id === row.id)?.view ??
			project.conversationCatalogue?.get(row.id)
		if (known?.overview !== true) return { title: row.title }
		return {
			title: known.title,
			overview: true,
			...(known.greeted === true ? { greeted: true as const } : {}),
		}
	}
	/** Archives the project's conversations one by one through `removeConversation`; Pal conversations stay. */
	async archiveProjectChats(
		projectId: string,
		options: ArchiveProjectChatsOptions,
	): Promise<ArchiveProjectChatsResult> {
		if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 400)
			throw new Error('Invalid project.')
		const project = this.project(projectId)
		if (project.view.palId)
			throw new ExpectedHostAnswer('Pal conversations are archived one by one.')
		return archiveProjectChats(
			{
				chats: async () => {
					// Every chat of the project, the older ones the list does not show included.
					// One never sent in that holds words or files stays: no log brings it back once gone.
					const rows = (await this.listConversations(projectId, true)).filter(
						(row) => !row.palId && !(row.unsent && this.boxHolds(row.id)),
					)
					// The project chat is working while its threads are, with or without a reply.
					const threads = await this.threadsNow(project)
					return rows.map((row) => {
						const open = this.conversations.get(row.id)
						return {
							id: row.id,
							// One being moved into a worktree by its own reply is still in that reply.
							running:
								Boolean(open?.running || open?.carriesIntoWorktree) ||
								(threads > 0 && this.isProjectChat(row.id)),
						}
					})
				},
				stop: async (id) => {
					await this.stopAndSettle(id)
					if (this.isProjectChat(id))
						await this.stopThreads(
							project,
							'The project conversation was archived, so this thread was stopped.',
						)
				},
				archive: (id) => this.removeConversation(id, { projectArchive: true }),
			},
			options,
		)
	}
	/** Whether an open conversation's message box holds words or files that were not sent. */
	private boxHolds(sessionId: string): boolean {
		const owner =
			this.conversations.get(sessionId) ??
			this.savedDesktop?.conversations.find((item) => item.view.id === sessionId)
		return (
			Boolean(owner?.draft.trim()) ||
			[...this.attachmentFiles.values()].some((file) => file.ownerId === sessionId && file.draft)
		)
	}
	/** A person's one "stop and archive" or "stop and delete": the reply ends before anything else. */
	private async stopAndSettle(sessionId: string): Promise<void> {
		const session = this.conversations.get(sessionId)
		// One being moved into a worktree by its own reply is still in that reply.
		if (!session?.running && !session?.carriesIntoWorktree) return
		await this.cancel(sessionId)
		await session.runSettled
		await session.carried
	}
	/** Worktrees are for a project's own conversations, on an engine that can work in one. */
	private assertWorktreeOffered(project: Project): void {
		if (project.view.isChat || project.view.palId)
			throw new ExpectedHostAnswer('Only a project’s conversation can work in a worktree.')
		if (!project.view.worktrees)
			throw new ExpectedHostAnswer('Update Namzu to a version that can work in a worktree.')
	}
	private async requestWorktree(
		project: Project,
		sessionId: string,
		request: { baseBranch?: string; continue?: true },
		/** The app's own name for the conversation, when the engine knows it by another. */
		owner = sessionId,
	): Promise<ConversationCheckout> {
		try {
			const answer = await this.worktreeRequest(project.client, 'namzu/conversations/checkout', {
				sessionId,
				...request,
			})
			const checkout = readWorktreeAnswer(answer)
			this.noteSetup(owner, answer, true)
			return checkout
		} catch (error) {
			// The window shows this line above the box, where the message is kept.
			throw new ExpectedHostAnswer(
				`No worktree could be made here. ${error instanceof Error ? error.message : String(error)}`,
			)
		}
	}
	/**
	 * A request about worktrees: making or restoring one checks out files and may run hooks, and
	 * removing one deletes files. The engine is not ended meanwhile.
	 */
	private async worktreeRequest(
		client: RuntimeClient,
		method: string,
		params: Record<string, unknown>,
	): Promise<unknown> {
		this.worktreeWork += 1
		try {
			return await client.request(method, params, WORKTREE_TIMEOUT_MS)
		} catch (error) {
			// The engine's sentence says what stopped it.
			throw new ExpectedHostAnswer(error instanceof Error ? error.message : String(error))
		} finally {
			this.worktreeWork -= 1
		}
	}
	/**
	 * The first message of a conversation that was asked to work in a worktree. The worktree is made
	 * first; a failure leaves the message and its files where they were and nothing is sent.
	 */
	private async sendInWorktree(
		session: Conversation,
		prompt: string,
		options: DesktopSendOptions,
		request: { baseBranch?: string },
		point?: LiveScreenPoint,
	): Promise<void> {
		const sessionId = session.view.id
		const halts = session.turn.halts
		await this.bindWorktree(session, request)
		// Stopped while it was made: the conversation keeps the worktree and the message the box.
		if (session.turn.halts !== halts)
			throw Object.assign(new StoppedBeforeSend(), { notSent: true })
		await this.send(sessionId, prompt, options, point)
	}
	/** Gives a conversation nothing was sent in its own worktree. */
	private async bindWorktree(
		session: Conversation,
		request: { baseBranch?: string },
	): Promise<void> {
		const sessionId = session.view.id
		// Nothing else starts in it meanwhile: a waiting message would run before the worktree is there.
		const admission = Symbol('worktree admission')
		let admitted = false
		this.makingWorktree.add(sessionId)
		try {
			// The window did not ask for a spoken message's worktree, so it is told.
			this.emitConversationView(session)
			const project = this.project(session.view.projectId)
			this.assertWorktreeOffered(project)
			if (session.computerSession || session.view.overview)
				throw new ExpectedHostAnswer('Only a project’s conversation can work in a worktree.')
			if (!this.neverSent(session) || session.running || session.admitting)
				throw new ExpectedHostAnswer('A conversation that has started keeps its folder.')
			session.turn.holdAdmission(admission)
			admitted = true
			await this.reattach(session)
			const runtimeId = session.runtimeSessionId
			const checkout = await this.requestWorktree(project, runtimeId, request, sessionId)
			if (this.conversations.get(sessionId) !== session || session.runtimeSessionId !== runtimeId)
				throw new ExpectedHostAnswer('This conversation changed while its worktree was made.')
			try {
				this.checkouts.set(sessionId, checkout)
			} finally {
				// Kept for this run even when it cannot be written down: what already waits was
				// written about the project folder's files, and the window has to hear of the copy.
				session.turn.rewriteQueued((row) => {
					const moved = this.namedInWorktree(session, row.prompt, {
						pasted: row.pasted,
					})
					return moved.prompt === row.prompt
						? undefined
						: { prompt: moved.prompt, pasted: moved.options?.pasted }
				})
				this.emitConversationView(session)
			}
		} catch (error) {
			throw Object.assign(error as Error, { notSent: true })
		} finally {
			if (admitted) session.turn.releaseAdmission(admission)
			this.makingWorktree.delete(sessionId)
			const open = this.conversations.get(sessionId)
			if (open) this.emitConversationView(open)
		}
	}
	private namedInWorktree(
		session: Conversation,
		prompt: string,
		options?: DesktopSendOptions,
	): { prompt: string; options?: DesktopSendOptions } {
		const checkout = this.checkouts.get(session.view.id)
		const project = this.projects.get(session.view.projectId)
		if (!checkout || !project) return { prompt, options }
		const moved = withMovedFiles(prompt, (path) =>
			pathInWorktree(path, project.view.path, checkout.folder),
		)
		if (moved.text === prompt || !Array.isArray(options?.pasted))
			return { prompt: moved.text, options }
		// Pasted words are marked by their place in the message, which a longer path moves.
		const pasted = options.pasted.map((range) => ({
			start: moved.offset(range?.start),
			end: moved.offset(range?.end),
		}))
		return { prompt: moved.text, options: { ...options, pasted } }
	}
	/**
	 * The window's worktree switch, for a message that does not come from its box: a spoken one.
	 */
	spokenWorktree(sessionId: unknown, request: unknown): void {
		if (typeof sessionId !== 'string') throw new Error('Invalid conversation.')
		if (request === null) this.spokenWorktrees.delete(sessionId)
		else this.spokenWorktrees.set(sessionId, readWorktreeRequest(request))
	}
	/** Keeps what a new worktree's setup command said when it failed, until it has been shown. */
	private noteSetup(sessionId: string, answer: unknown, unsent: boolean): void {
		const failure = (answer as { setupFailure?: unknown } | null)?.setupFailure
		if (typeof failure === 'string' && failure)
			this.setupFailures.set(sessionId, {
				details: failure.slice(0, 8_000),
				unsent,
			})
		else this.setupFailures.delete(sessionId)
	}
	/** What a window is told of a conversation's worktree, its failed setup included. */
	private shownWorktree(
		sessionId: string,
		checkout: ConversationCheckout,
	): NonNullable<ConversationView['worktree']> {
		const setup = this.setupFailures.get(sessionId)
		return {
			...worktreeFact(checkout),
			...(setup ? { setupFailure: setup.details } : {}),
		}
	}
	/** Puts a conversation's missing worktree back, on the branch it was on. */
	async restoreWorktree(sessionId: string): Promise<ConversationView> {
		const session = this.session(sessionId)
		if (!this.checkouts.get(session.view.id))
			throw new ExpectedHostAnswer('This conversation has no worktree.')
		if (session.running || session.admitting || this.makingWorktree.has(session.view.id))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.view.worktrees) throw new ExpectedHostAnswer(WORKTREE_UNSUPPORTED)
		// One nothing was sent in needs its place in the engine again first. Reopening it may fail
		// on the very worktree this puts back.
		if (!session.hasPrompted) await this.reattach(session).catch(() => undefined)
		this.options.checkTerminalFolders?.()
		const answer = await this.worktreeRequest(
			session.client,
			'namzu/conversations/checkout-restore',
			{ sessionId: session.runtimeSessionId },
		)
		const checkout = readWorktreeAnswer(answer)
		this.checkouts.set(session.view.id, checkout)
		this.noteSetup(session.view.id, answer, false)
		// A fork works in the same folder, which is back for it too.
		for (const id of [session.view.id, ...this.checkouts.sharing(session.view.id)]) {
			this.saidGone.delete(id)
			const shown = this.conversations.get(id)
			if (shown) this.emitConversationView(shown)
		}
		// The files are back: every pane reads them again.
		this.emit({ kind: 'project-committed', projectId: project.view.id })
		if (this.setupFailures.has(session.view.id)) throw new ExpectedHostAnswer(WORKTREE_SETUP_FAILED)
		return this.displayConversation(session.view)
	}
	/**
	 * Gives a conversation that has started a worktree of its own, with the uncommitted files of
	 * the folder it leaves. Its history stays; its tools work in the worktree from the next message.
	 */
	async continueInWorktree(sessionId: unknown): Promise<ConversationView> {
		return this.moveIntoWorktree(sessionId)
	}
	/** `keepsQueue`: what waits is not a reason to refuse; it goes on in the worktree. */
	private async moveIntoWorktree(
		sessionId: unknown,
		keepsQueue = false,
	): Promise<ConversationView> {
		const session = this.namzuConversation(sessionId, 'move into a worktree')
		const id = session.view.id
		const project = this.project(session.view.projectId)
		this.assertWorktreeOffered(project)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.view.worktreeManagement)
			throw new ExpectedHostAnswer('Update Namzu to a version that can work in a worktree.')
		if (session.computerSession || session.view.overview)
			throw new ExpectedHostAnswer('Only a project’s conversation can work in a worktree.')
		if (this.checkouts.get(id)) return this.displayConversation(session.view)
		if (
			session.running ||
			session.admitting ||
			session.permissions.size ||
			session.reattaching ||
			session.selectionPending ||
			this.makingWorktree.has(id)
		)
			throw new ExpectedHostAnswer(
				'Wait for the current reply to finish before moving this conversation.',
			)
		if (session.queue.length && !keepsQueue)
			throw new ExpectedHostAnswer(
				'Send or remove queued messages before moving this conversation.',
			)
		if (!session.hasPrompted && !session.needsHistory)
			throw new ExpectedHostAnswer('Send a message first.')
		const admission = Symbol('worktree admission')
		let admitted = false
		this.makingWorktree.add(id)
		try {
			this.emitConversationView(session)
			session.turn.holdAdmission(admission)
			admitted = true
			await this.reattach(session)
			const runtimeId = session.runtimeSessionId
			const checkout = await this.requestWorktree(project, runtimeId, { continue: true }, id)
			if (this.conversations.get(id) !== session || session.runtimeSessionId !== runtimeId)
				throw new ExpectedHostAnswer('This conversation changed while its worktree was made.')
			try {
				this.checkouts.set(id, checkout)
			} finally {
				// Even when the copy cannot be written down: what waits and what is in the box were
				// written about the project folder's files.
				session.turn.rewriteQueued((row) => {
					const moved = this.namedInWorktree(session, row.prompt, { pasted: row.pasted })
					return moved.prompt === row.prompt
						? undefined
						: { prompt: moved.prompt, pasted: moved.options?.pasted }
				})
				// What the box already names in the project folder is sent as the worktree's copy.
				this.movedDrafts.add(id)
				const draft = this.namedInWorktree(session, session.draft).prompt
				if (draft !== session.draft) this.setDraft(id, session, draft)
			}
			// No message waits here: the failure is said once, by itself.
			const setup = this.setupFailures.get(id)
			if (setup) setup.unsent = false
		} finally {
			if (admitted) session.turn.releaseAdmission(admission)
			this.makingWorktree.delete(id)
			const open = this.conversations.get(id)
			if (open) this.emitConversationView(open)
		}
		this.emit({ kind: 'project-committed', projectId: project.view.id })
		if (this.setupFailures.has(id)) throw new ExpectedHostAnswer(WORKTREE_SETUP_FAILED)
		return this.displayConversation(session.view)
	}
	/**
	 * The reply that just ended asked for a worktree. The move the person can make is made, and the
	 * same request goes on there; what waits behind it goes after that. When the move cannot be made,
	 * the new copy's setup command failed or Stop was pressed, nothing goes on by itself.
	 */
	private async carryIntoWorktree(session: Conversation): Promise<void> {
		const id = session.view.id
		// Read before the move: a Stop while it is made keeps the request from going on.
		const halts = session.turn.halts
		let failure: string | undefined
		const waiting = Symbol('worktree admission')
		try {
			// A mode the person chose during the reply is answered first: nothing goes on under one
			// they tried to leave, and nothing that waits starts meanwhile.
			session.turn.holdAdmission(waiting)
			try {
				await this.modeSettled(session)
			} finally {
				session.turn.releaseAdmission(waiting)
			}
			await this.moveIntoWorktree(id, true)
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error)
		} finally {
			session.carriesIntoWorktree = undefined
		}
		if (this.conversations.get(id) !== session || this.closing) return
		if (session.running || session.admitting) return this.state(session, failure)
		if (failure !== undefined || session.turn.halts !== halts) {
			session.turn.park()
			// The request did not go on, so an archive it asked for is not made by itself either.
			this.selfArchive.delete(id)
			void this.goalDriver.stopped(id)
			return this.state(session, failure)
		}
		this.startOwnTurn(session, WORKTREE_WAKE_PREFIX)
	}
	/** The worktrees Namzu made, asked of every project open now. */
	async worktreeInventory(): Promise<WorktreeInventory> {
		// Those a start still brings back are open too, a moment later.
		await this.untilRestored(
			[...this.expectedProjects.values()]
				.filter((item) => !item.palId && !item.isChat)
				.map((item) => item.path),
		)
		const projects = [...this.projects.values()].filter(
			({ view }) =>
				view.status === 'ready' && view.trusted && view.worktreeManagement && !view.isChat,
		)
		const answers = await Promise.all(
			projects.map((project) =>
				project.client.request('namzu/worktrees/list', {}, 60_000).then(
					(answer) => ({ project, answer }),
					() => ({ project, answer: undefined }),
				),
			),
		)
		const found = new Map<string, WorktreeEntry>()
		const unread: string[] = []
		for (const { project, answer } of answers) {
			const rows = (answer as { worktrees?: unknown } | undefined)?.worktrees
			if (!Array.isArray(rows)) {
				unread.push(project.view.name)
				continue
			}
			for (const raw of rows) {
				const listed = readListedWorktree(raw)
				if (!listed) continue
				const { conversations, holders, ...entry } = listed
				const owned = this.conversationsNamed(conversations)
				const known = found.get(entry.path)
				// Another project of the same repository lists it too, with its own conversations.
				if (known) {
					for (const row of owned)
						if (!known.conversations.some((other) => other.id === row.id))
							known.conversations.push(row)
					known.current ||= entry.current
					continue
				}
				found.set(entry.path, {
					...entry,
					projectId: project.view.id,
					project: project.view.name,
					conversations: owned.map(({ id, title }) => ({ id, title })),
					inUse:
						holders.some((holder) => !conversations.includes(holder)) ||
						owned.some((row) => row.busy),
				})
			}
		}
		return { worktrees: [...found.values()], unread }
	}
	/** The app's name and title for each conversation an engine names, and whether it is busy. */
	private conversationsNamed(ids: readonly string[]): {
		id: string
		title: string
		busy: boolean
	}[] {
		const open = [...this.conversations.values()]
		const catalogued = [...this.projects.values()].flatMap((item) => [
			...(item.conversationCatalogue?.values() ?? []),
		])
		return ids.flatMap((named) => {
			const session = open.find((item) => item.runtimeSessionId === named || item.view.id === named)
			const view = session?.view ?? catalogued.find((item) => item.id === named)
			return view
				? [
						{
							id: view.id,
							title: view.title,
							busy: !!session && (session.running || !!session.admitting),
						},
					]
				: []
		})
	}
	/** Deletes a worktree the person confirmed, as it was when they were shown it. */
	async deleteWorktree(projectId: unknown, path: unknown, token: unknown): Promise<void> {
		if (typeof path !== 'string' || !path || typeof token !== 'string')
			throw new Error('Invalid worktree request.')
		const project = this.project(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.view.worktreeManagement)
			throw new ExpectedHostAnswer('Update Namzu to a version that can delete worktrees.')
		const owners = [...this.conversations.values()].filter(
			(item) => this.checkouts.get(item.view.id)?.path === path,
		)
		// A reply or a terminal at work there, one of this app's with no conversation of its own too.
		if (owners.some((item) => item.running || item.admitting) || (await this.replyRunningIn(path)))
			throw new ExpectedHostAnswer('Something is still working in it.')
		// A shell says nothing of what runs in it, and deleting the folder would end it.
		if (this.options.terminalOpenIn?.(path))
			throw new ExpectedHostAnswer('A terminal is open in it. Close it first.')
		await this.worktreeRequest(project.client, 'namzu/worktrees/remove', {
			path,
			token,
		})
		// A terminal left in a folder that is gone has nothing to work in.
		for (const owner of owners) await this.options.closeTerminalsIn?.(path, owner.view.id)
		for (const owner of owners) {
			this.saidGone.delete(owner.view.id)
			this.emitConversationView(owner)
		}
		for (const item of this.projects.values())
			this.emit({ kind: 'project-committed', projectId: item.view.id })
	}
	/** A project's setup command for new worktrees; with `command`, saves it first. */
	async worktreeSetup(projectId: unknown, command?: unknown): Promise<WorktreeSetup | null> {
		if (command !== undefined && (typeof command !== 'string' || command.length > 8_000))
			throw new Error('Invalid worktree request.')
		const project = this.project(projectId)
		if (!project.view.trusted || !project.view.worktreeManagement) return null
		if (command !== undefined) await this.assertSettingsUnchanged(project)
		const answer = await this.worktreeRequest(
			project.client,
			'namzu/worktrees/setup',
			command === undefined ? {} : { command },
		)
		// Their own change to the folder's settings is not one to ask them about again.
		if (command !== undefined) await this.recordTrustedSettings(project.view.path)
		const setup = readWorktreeSetup(answer)
		if (!setup) throw new Error('Namzu returned an unreadable setup command.')
		return setup
	}
	/** The engine's record of a conversation's worktree, kept where the folder is read without it. */
	private noteWorktree(sessionId: string, project: Project, value: unknown): boolean {
		const checkout = readCheckout(value, (path) => placeInCopy(project.view.path, path))
		if (!checkout) return false
		const known = this.checkouts.get(sessionId)
		// The folder too: the project may have been added again from another folder of the repository.
		if (
			known &&
			known.path === checkout.path &&
			known.folder === checkout.folder &&
			known.branch === checkout.branch
		)
			return false
		this.checkouts.note(sessionId, checkout)
		return true
	}
	/**
	 * The terminal tabs started in a conversation's worktree end before the worktree is let go,
	 * unless another conversation still works in it.
	 */
	private async closeWorktreeTerminals(sessionId: string): Promise<void> {
		const checkout = this.checkouts.get(sessionId)
		if (!checkout) return
		const staying = this.checkouts
			.sharing(sessionId)
			.filter((id) => !this.archivedOwners.has(id) && !this.removedConversations.has(id))
		const heir = staying.find((id) => this.conversations.has(id)) ?? staying[0]
		if (!heir) await this.options.closeTerminalsIn?.(checkout.path, sessionId)
		else this.options.handTerminals?.(sessionId, heir)
	}
	/** Whether nothing was ever sent in an open conversation: no log brings it back once it goes. */
	private neverSent(session: Conversation): boolean {
		return (
			!session.hasPrompted &&
			!session.needsHistory &&
			!session.projection.messages.some((message) => message.role === 'user' && !message.unsent) &&
			!session.projection.timeline.some((entry) => entry.kind !== 'message')
		)
	}
	async removeConversation(
		sessionId: string,
		options?: {
			stop?: boolean
			projectArchive?: true
			swept?: true
			/** Set by the pull request watch alone: nothing is archived once this answers no. */
			stillWanted?: () => boolean
		},
	): Promise<{ sessionId: string; removed: true; archived: boolean; restoreId?: string }> {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		if (options?.stop === true) await this.stopAndSettle(sessionId)
		// A row still being read back from the last run has no work to stop: that read ends, well or
		// not, and then the row is judged. One whose journal is gone would otherwise be kept.
		const restoring = this.conversations.get(sessionId)
		if (restoring?.restorePending) await restoring.reattaching?.catch(() => undefined)
		if (this.archivingConversations.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s removal to finish.')
		if (this.removedConversations.has(sessionId))
			return {
				sessionId,
				removed: true,
				archived: this.removedConversations.get(sessionId) as boolean,
			}
		const session = this.conversations.get(sessionId)
		const view =
			session?.view ??
			[...this.projects.values()]
				.flatMap((project) => [...(project.conversationCatalogue?.values() ?? [])])
				.find((item) => item.id === sessionId) ??
			this.savedDesktop?.conversations.find((item) => item.view.id === sessionId)?.view
		if (!view)
			throw new ExpectedHostAnswer('This conversation is no longer in the connected catalogue.')
		const runtimeId = session?.runtimeSessionId
		const unsent = Boolean(session && this.neverSent(session))
		// Only a row that was never live this run (unsent, catalogue-only, or restored from the
		// saved list and not yet loaded) may be dropped on the host's word that no journal exists.
		const deadRow = unsent || !session || Boolean(session.restorePending)
		const aliases = [...new Set([sessionId, ...(runtimeId ? [runtimeId] : [])])]
		// Without a journal nothing brings the conversation back, so its waiting messages would be lost.
		if (unsent && session?.queue.length)
			throw new ExpectedHostAnswer('Send or remove the waiting message first.')
		const project = this.project(view.projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (view.palId) {
			this.assertPalAvailable(view.palId)
			if (this.changingPals.has(view.palId))
				throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		}
		const assertIdle = () => {
			if (this.projects.get(view.projectId) !== project || project.view.status !== 'ready')
				throw new ExpectedHostAnswer(
					'This conversation’s connection changed. Reopen it before removing.',
				)
			if (
				session &&
				(this.conversations.get(sessionId) !== session ||
					session.runtimeSessionId !== runtimeId ||
					session.client !== project.client)
			)
				throw new ExpectedHostAnswer('This conversation changed while removing it.')
			if (
				session &&
				(session.running ||
					session.admitting ||
					session.queue.some(willRun) ||
					session.permissions.size ||
					session.reattaching ||
					session.selectionPending ||
					this.changingPlugins.has(sessionId))
			)
				throw new ExpectedHostAnswer('Stop this conversation’s active work before removing it.')
			if (view.palId && this.changingPals.has(view.palId))
				throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		}
		assertIdle()
		// Archiving the project chat would leave its threads working with nowhere to report.
		if (this.isProjectChat(sessionId) && (await this.threadsNow(project)) > 0)
			throw new ExpectedHostAnswer(
				'Threads of this project are still working. Stop or pause them, then archive the project conversation.',
			)
		assertIdle()
		const assertWanted = () => {
			if (options?.stillWanted?.() === false)
				throw new ExpectedHostAnswer('This conversation changed while removing it.')
		}
		assertWanted()
		this.archivingConversations.add(sessionId)
		try {
			let archivedId: string | undefined
			// Until one name of it is archived, the conversation can still stay as it is.
			const assertStillWanted = () => {
				if (archivedId !== undefined) return
				try {
					assertWanted()
				} catch (error) {
					this.pendingConversationRemovals.delete(sessionId)
					throw error
				}
			}
			for (const alias of aliases) {
				// A proven never-prompted local owner can have no log at all. The
				// archive endpoint validates absence/ownership and existing jobs without
				// creating a provider context. Ordinary durable rows still preflight jobs.
				if (!unsent || this.devServerConversations.has(sessionId)) {
					// A row whose journal this home or identity can no longer open is refused
					// by the jobs route with the ownership error. The archive endpoint below
					// re-derives ownership and idleness itself, so it adjudicates those rows.
					let jobs: JobView[] | null
					try {
						jobs = (await project.client.request('namzu/jobs/list', {
							sessionId: alias,
						})) as JobView[]
					} catch (error) {
						if (!(error instanceof Error) || !/does not belong to this project/.test(error.message))
							throw error
						jobs = null
					}
					// The engine's archive stops the conversation's development servers, so a person's
					// removal, or the pull request watch's, is not refused for them. A sweep's is: it ends
					// nothing.
					const served =
						!options?.swept && Array.isArray(jobs) && jobs.some((job) => job?.status === 'running')
							? await this.serverJobs(project.client, alias)
							: new Set<string>()
					if (
						jobs !== null &&
						(!Array.isArray(jobs) ||
							jobs.some(
								(job) =>
									!job ||
									typeof job.status !== 'string' ||
									(job.status === 'running' && !served.has(job.id)) ||
									job.recoveryRequired,
							))
					)
						throw new ExpectedHostAnswer(
							'Stop this conversation’s background work before removing it.',
						)
				}
				assertIdle()
				assertStillWanted()
				// The engine archiving an idle one on its own ends nothing in its worktree.
				if (!options?.swept) await this.closeWorktreeTerminals(sessionId)
				assertIdle()
				assertStillWanted()
				this.pendingConversationRemovals.add(sessionId)
				let result: {
					sessionId?: unknown
					archived?: unknown
					missing?: unknown
				}
				try {
					result = (await project.client.request('namzu/conversations/archive', {
						sessionId: alias,
					})) as typeof result
				} catch (error) {
					// Saved under another identity: the journal is untouched, the row is dead.
					if (
						!(error instanceof Error) ||
						!/saved by a different Namzu identity/.test(error.message)
					)
						throw error
					result = { sessionId: alias, archived: false, missing: true }
				}
				// Waiting messages are kept under the tab's own id: an archive under the runtime id would
				// come back without them.
				if (options?.projectArchive && !archivedId && result?.missing && session?.queue.length) {
					this.pendingConversationRemovals.delete(sessionId)
					throw new ExpectedHostAnswer('Send or remove the waiting message first.')
				}
				// After a replacement the original tab can have no log even after opening.
				// A missing tab alias still leaves the runtime receipt to check.
				const replacedTab = alias === sessionId && aliases.length > 1
				if (
					!result ||
					result.sessionId !== alias ||
					(result.archived !== true &&
						!(
							(deadRow || options?.projectArchive || replacedTab) &&
							result.archived === false &&
							result.missing === true
						))
				)
					throw new Error('Conversation removal was not confirmed. Retry removing it.')
				// The tab's own id when it has a log, else the runtime id: the one the archived list
				// gives back, so the draft and files are kept under it.
				if (result.archived === true) archivedId ??= alias
				assertIdle()
			}
			// Stop may have restored a first message, or another window edited the box
			// while the request was out. Without an archive it could never be restored.
			const archived = archivedId !== undefined
			// A replaced tab id was let through as missing: the runtime id had to answer for it.
			if (
				!archived &&
				((aliases.length > 1 && !deadRow) ||
					(options?.projectArchive && (!deadRow || this.boxHolds(sessionId))))
			) {
				this.pendingConversationRemovals.delete(sessionId)
				throw new ExpectedHostAnswer('Conversation removal was not confirmed. Retry removing it.')
			}
			this.removedConversations.set(sessionId, archived)
			// An archive can be undone straight away, without the archived list being opened first.
			if (archivedId) {
				// A listing already in flight can still return the runtime id after the tab goes.
				if (archivedId !== sessionId) {
					this.options.pullRequests?.move(sessionId, archivedId)
					this.options.conversationReplaced?.(sessionId, archivedId)
					this.removedConversations.set(archivedId, true)
					const copy = this.checkouts.get(sessionId)
					if (copy) this.checkouts.note(archivedId, copy)
					this.checkouts.delete(sessionId)
					const waiting = this.waitingMessages?.messages(sessionId) ?? []
					if (waiting.length) {
						for (const file of waiting.flatMap((message) => message.files))
							(file as OwnedAttachment).ownerId = archivedId
						void this.waitingMessages?.forget(sessionId)
						void this.waitingMessages?.keep(archivedId, waiting)
					}
				}
				this.archivedOwners.set(archivedId, view.projectId)
				const source =
					session ?? this.savedDesktop?.conversations.find((item) => item.view.id === sessionId)
				const draft = source?.draft ?? ''
				const draftSettings = source?.draftSettings
				if (
					draft ||
					draftSettings ||
					[...this.attachmentFiles.values()].some(
						(file) => file.ownerId === sessionId && file.draft,
					)
				)
					this.archivedDrafts.set(archivedId, {
						sessionId: archivedId,
						projectId: view.projectId,
						draft,
						draftSettings,
					})
			}
			this.pendingConversationRemovals.delete(sessionId)
			this.backgroundWork.invalidate(sessionId)
			this.endPanes([sessionId])
			// A conversation that is put away takes no further turn of its goal, also once it is back.
			void this.goalDriver.stopped(sessionId)
			this.secrets.drop((held) => held.sessionId === sessionId)
			this.conversations.delete(sessionId)
			this.conversationTitles.delete(sessionId)
			this.undoRetries.forget(view.projectId, sessionId)
			this.attentionChanged()
			this.attachmentPreviews.forget(sessionId)
			if (this.unreadConversations.forget([sessionId])) this.unreadChanged()
			if (!archived) this.options.conversationFolders?.forget?.(view.projectId, sessionId)
			if (!archived) this.checkouts.delete(sessionId)
			if (!archived) this.dropArchivedDraft(sessionId)
			else
				for (const [attachmentId, file] of this.attachmentFiles) {
					if (file.ownerId !== sessionId) continue
					if (!file.draft) this.attachmentFiles.delete(attachmentId)
					else if (archivedId) file.ownerId = archivedId
				}
			project.conversationCatalogue?.delete(sessionId)
			if (this.savedDesktop)
				this.savedDesktop = {
					...this.savedDesktop,
					conversations: this.savedDesktop.conversations.filter(
						(item) => item.view.id !== sessionId,
					),
				}
			this.persistDesktop(true)
			this.emit({
				kind: 'conversation-removed',
				sessionId,
				projectId: view.projectId,
				archived,
			})
			return {
				sessionId,
				removed: true,
				archived,
				...(archivedId && archivedId !== sessionId ? { restoreId: archivedId } : {}),
			}
		} finally {
			this.archivingConversations.delete(sessionId)
		}
	}
	/**
	 * Gives a project the name Namzu shows for it. Only the display name changes: the folder on
	 * disk keeps its name. An empty name clears the choice and the folder's own name shows again.
	 */
	renameProject(projectId: unknown, name: unknown): ProjectView {
		if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 400)
			throw new Error('Invalid project.')
		if (typeof name !== 'string') throw new Error('Give the project a name.')
		const known =
			this.projects.get(projectId)?.view ??
			this.missingProjects.get(projectId) ??
			[...this.expectedProjects.values()].find((item) => item.id === projectId)
		if (!known) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		if (known.palId) throw new Error('A Pal’s name is changed on the Pal.')
		if (known.isChat)
			throw new Error('Conversations without a project share a folder that cannot be renamed.')
		const store = this.options.projectNames
		if (!store) throw new Error('Renaming a project is unavailable.')
		const trimmed = name.trim()
		const clearing = trimmed.length === 0
		if (!clearing) {
			const problem = projectNameProblem(trimmed)
			if (problem) throw new ExpectedHostAnswer(problem)
		}
		store.set(known.path, clearing ? undefined : trimmed)
		known.name = clearing ? basename(known.path) : trimmed
		this.emit({ kind: 'connection', project: { ...known } })
		return { ...known }
	}
	/**
	 * Renames a project and, for a folder Namzu made, the folder with it. The folder moves only
	 * when nothing is running in the project and nothing holds the folder; otherwise the shown
	 * name changes and `folderNote` says why the folder kept its name. Every store that keeps
	 * the folder's path (the saved project list, names, the origin record, trust, the saved
	 * conversations, the conversation records under the Namzu home) follows the folder in one
	 * transaction: if any step fails, the steps already taken are undone and the project is
	 * reopened where it was.
	 */
	async renameProjectAndFolder(
		projectId: unknown,
		name: unknown,
	): Promise<ProjectView & { folderRenamed?: true; folderNote?: string }> {
		const labelOnly = (folderNote?: string) => ({
			...this.renameProject(projectId, name),
			...(folderNote ? { folderNote } : {}),
		})
		const folders = this.options.projectFolders
		const names = this.options.projectNames
		if (typeof projectId !== 'string' || typeof name !== 'string' || !folders || !names)
			return labelOnly()
		const project = this.projects.get(projectId)
		const trimmed = name.trim()
		// A bad name, an unknown project or a Pal are refused by `renameProject` with its own words.
		if (!project || trimmed.length === 0 || project.view.palId || project.view.isChat)
			return labelOnly()
		const problem = projectNameProblem(trimmed)
		if (problem) throw new ExpectedHostAnswer(problem)
		const { view } = project
		const oldPath = view.path
		if (view.status !== 'ready' || !folders.owns(oldPath)) return labelOnly()
		// A name is claimed in the same step that finds it free, so two renames running at once
		// never plan the same folder. The claim is held to the end of the rename.
		const claimed = new Set<string>()
		let plan: Awaited<ReturnType<typeof planFolderRename>>
		try {
			plan = await planFolderRename({
				path: oldPath,
				name: trimmed,
				owned: true,
				exists: async (path) => {
					const key = foldPath(path)
					if (this.renamingTargets.has(key)) return true
					const found = await stat(path).then(
						() => true,
						() => false,
					)
					if (this.renamingTargets.has(key)) return true
					if (!found) {
						this.renamingTargets.add(key)
						claimed.add(key)
					}
					return found
				},
				caseInsensitive: process.platform === 'win32' || process.platform === 'darwin',
			})
		} catch (error) {
			for (const key of claimed) this.renamingTargets.delete(key)
			throw error
		}
		const releaseClaims = () => {
			for (const key of claimed) this.renamingTargets.delete(key)
		}
		if (plan.kind === 'keep') {
			releaseClaims()
			return labelOnly()
		}
		if (!claimed.has(foldPath(plan.target))) {
			// The same name in other letters (case only): nobody else can be moving to it.
			this.renamingTargets.add(foldPath(plan.target))
			claimed.add(foldPath(plan.target))
		}
		// Only the name the plan chose stays claimed.
		for (const key of [...claimed])
			if (key !== foldPath(plan.target)) {
				this.renamingTargets.delete(key)
				claimed.delete(key)
			}
		const release = <T>(value: T): T => {
			releaseClaims()
			return value
		}
		const kept = (note: string) => {
			try {
				return labelOnly(note)
			} finally {
				releaseClaims()
			}
		}
		const ofProject = () =>
			[...this.conversations.values()].filter((item) => item.view.projectId === projectId)
		const isBusy = () => {
			const background = this.backgroundWork.snapshot()
			return (
				projectBusyReason(view.name, ofProject(), this.changingPlugins) !== undefined ||
				this.restartingProjects.has(projectId) ||
				this.removingProjects.has(projectId) ||
				this.threadsAtWork(projectId) > 0 ||
				ofProject().some(
					(item) =>
						this.archivingConversations.has(item.view.id) ||
						this.pendingConversationRemovals.has(item.view.id) ||
						this.hasRunningBackgroundWork(background[item.view.id]),
				)
			)
		}
		await this.threadsNow(project)
		if (isBusy()) return kept(FOLDER_KEPT_BUSY)
		if (this.closing) throw release(new ExpectedHostAnswer('Namzu is closing.'))
		// A scheduled task keeps the folder's path as written; moving the folder would leave it
		// pointing at nothing. Where the list cannot be read the move goes ahead.
		const scheduled = await this.scheduleJobs().catch(() => null)
		if (
			scheduled?.jobs.some((job) => job.folder !== undefined && withinFolder(job.folder, oldPath))
		)
			return kept(FOLDER_KEPT_SCHEDULED)
		// A folder that was not trusted (or whose settings changed since) stays untrusted at its
		// new name: only a trusted one carries its trust along.
		const wasTrusted =
			view.trusted === true && (await this.settingsChangedSinceTrust(oldPath)).length === 0
		// Taken while the folder still has its old name: this is what its trust moves with.
		const trustedAs = wasTrusted ? this.folderGuard?.recorded(oldPath) : undefined
		if (this.closing) throw release(new ExpectedHostAnswer('Namzu is closing.'))
		// Nothing may have started in the project while the awaits above ran.
		if (isBusy()) return kept(FOLDER_KEPT_BUSY)

		const target = plan.target
		const oldLabel = names.get(oldPath)
		const oldName = view.name
		let newPath = target
		const fsRename = folders.rename ?? ((from: string, to: string) => renameEntry(from, to))
		const restorePaths = () => {
			view.path = oldPath
			view.name = oldName
			names.set(newPath, undefined)
			names.set(oldPath, oldLabel)
			folders.moved(newPath, oldPath)
			folders.saveList()
			this.persistDesktop(true)
		}
		// The connection opened at the new path is closed and the old one put back in its place.
		const dropReopened = async () => {
			const current = this.projects.get(projectId)
			if (!current || current === project) return
			this.projects.set(projectId, project)
			await this.closeClient(current.client)
		}
		const steps: UndoableStep[] = [
			{
				name: 'stop the project engine',
				run: async () => {
					view.status = 'error'
					view.error = 'Renaming the project…'
					view.lost = true
					view.reconnecting = true
					this.emit({ kind: 'connection', project: { ...view } })
					await this.closeClient(project.client)
				},
				undo: () => undefined,
			},
			{
				name: 'rename the folder',
				run: async () => {
					folders.journal?.begin({ from: oldPath, to: target, name: trimmed })
					try {
						await fsRename(oldPath, target)
					} catch (error) {
						if (folderIsHeld(error)) throw new FolderKept(FOLDER_KEPT_HELD)
						throw error
					}
					newPath = await realpath(target).catch(() => target)
				},
				undo: () => fsRename(target, oldPath),
			},
			{
				name: 'move the conversation records',
				run: async () => {
					try {
						await rehomeProject({ home: folders.home(), from: oldPath, to: newPath })
					} catch (error) {
						if (error instanceof ProjectRehomeError && error.reason !== 'failed')
							throw new FolderKept(FOLDER_KEPT_HELD)
						throw error
					}
				},
				undo: async () => {
					await rehomeProject({ home: folders.home(), from: newPath, to: oldPath })
				},
			},
			{
				name: 'update the saved paths',
				run: () => {
					try {
						view.path = newPath
						view.name = trimmed
						names.set(oldPath, undefined)
						names.set(newPath, trimmed)
						folders.moved(oldPath, newPath)
						folders.saveList()
						this.persistDesktop(false, true)
					} catch (error) {
						restorePaths()
						throw error
					}
				},
				undo: restorePaths,
			},
			{
				name: 'reopen the project',
				run: async () => {
					// Namzu made this folder, so making it is the consent that covers its new name.
					if (wasTrusted) this.trustOnConnect.set(newPath, trustedAs)
					try {
						const reopened = await this.openProject(newPath)
						// A folder that changed on the way has moved all the same: the person is asked about it.
						const askedAgain = (reopened.settingsChanged?.length ?? 0) > 0
						if (reopened.status !== 'ready' || (wasTrusted && !reopened.trusted && !askedAgain))
							throw new Error(reopened.error ?? 'The engine did not start.')
					} catch (error) {
						await dropReopened()
						throw error
					} finally {
						this.trustOnConnect.delete(newPath)
					}
				},
				undo: dropReopened,
			},
		]
		let done!: (view: ProjectView) => void
		let fail!: (error: unknown) => void
		const settled = new Promise<ProjectView>((resolveSettled, rejectSettled) => {
			done = resolveSettled
			fail = rejectSettled
		})
		// Registered before anything runs, so the engine's closing is read as a restart.
		this.restartingProjects.set(projectId, settled)
		void (async () => {
			const result = await runUndoable(steps)
			// A note is kept only while the folder and its records may disagree.
			if (result.ok || result.undoFailed.length === 0) {
				try {
					folders.journal?.end()
				} catch (error) {
					this.diagnostics?.record('ipc_failed', { operation: 'renameProjectJournal', error })
				}
			}
			if (result.ok) return done({ ...view })
			// Whatever failed, the project is reopened where it was.
			const current = this.projects.get(projectId)
			if (current) current.view.reconnecting = undefined
			let reopenedOld = true
			try {
				const old = await this.openProject(oldPath)
				if (old.status !== 'ready') reopenedOld = false
			} catch (error) {
				reopenedOld = false
				this.diagnostics?.record('ipc_failed', { operation: 'renameProjectFolder', error })
			}
			if (result.error instanceof FolderKept && result.undoFailed.length === 0 && reopenedOld) {
				names.set(oldPath, trimmed)
				const kept = this.projects.get(projectId)
				if (kept) {
					kept.view.name = trimmed
					// The reopening told the windows the old name.
					this.emit({ kind: 'connection', project: { ...kept.view } })
				}
				this.persistDesktop(true)
				return done({
					...(this.projects.get(projectId)?.view ?? view),
					folderNote: result.error.note,
				})
			}
			this.diagnostics?.record('ipc_failed', {
				operation: 'renameProjectFolder',
				error: result.error,
			})
			fail(
				new ExpectedHostAnswer(
					reopenedOld && result.undoFailed.length === 0
						? 'Could not rename the folder; the name was kept as it was.'
						: `Could not rename the folder, and Namzu could not put everything back (${[...result.undoFailed, ...(reopenedOld ? [] : ['reopen the project'])].join(', ')}). Check the folder “${basename(oldPath)}” and reopen the project.`,
				),
			)
		})()
		try {
			const finished = (await settled) as ProjectView & { folderNote?: string }
			// The reopened connection has already told every window; one more event would make
			// a window read the conversation again.
			const live = this.projects.get(projectId)?.view ?? finished
			return finished.folderNote
				? { ...live, folderNote: finished.folderNote }
				: { ...live, folderRenamed: true as const }
		} finally {
			if (this.restartingProjects.get(projectId) === settled)
				this.restartingProjects.delete(projectId)
			releaseClaims()
			this.forgetFolderRecordIfMoved(oldPath, projectId)
		}
	}
	private hasRunningBackgroundWork(status: BackgroundWorkStatus | undefined): boolean {
		return status?.state === 'known' && status.runningCount > 0
	}
	/** After a folder moved, Desktop's record of the old path's automatic settings is dropped. */
	private forgetFolderRecordIfMoved(oldPath: string, projectId: string): void {
		const now = this.projects.get(projectId)?.view.path
		// Where only the letter case changed, the old path can still lead to the same folder.
		if (now && now !== oldPath && canonicalFolder(oldPath) !== now) this.forgetFolderRecord(oldPath)
	}

	/**
	 * Takes a project out of Namzu. Its host connection is closed, its row, tabs, drafts and
	 * pins are forgotten, and its folder leaves the trust list. Nothing on disk is deleted:
	 * the folder and the conversation journals stay, so opening the folder again lists its
	 * conversations. Refused while any work in the project is still running.
	 */
	/** Drops Desktop's own record of a folder's automatic settings; a failure here never blocks a removal. */
	private forgetFolderRecord(path: string): void {
		try {
			this.folderGuard?.forget(path)
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'forgetFolderRecord', error })
		}
	}
	async removeProject(projectId: unknown): Promise<ProjectRemovalResult> {
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 400)
			throw new Error('Invalid project.')
		if (this.removingProjects.has(projectId))
			throw new ExpectedHostAnswer('This project is already being removed.')
		const project = this.projects.get(projectId)
		if (!project && this.missingProjects.has(projectId)) {
			const forgotten = await this.forgetMissingProject(projectId)
			this.removedProjects.add(projectId)
			return forgotten
		}
		if (!project) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		const { view } = project
		if (view.palId) throw new Error('A Pal’s workspace is removed by deleting the Pal.')
		if (view.isChat)
			throw new Error('Conversations without a project share a folder that cannot be removed.')
		// A connection still starting would report itself back into the list after it was removed.
		if (view.status === 'connecting')
			throw new ExpectedHostAnswer(projectConnectingReason(view.name))
		const ofProject = () =>
			[...this.conversations.values()].filter((item) => item.view.projectId === projectId)
		const assertIdle = () => {
			if (this.projects.get(projectId) !== project)
				throw new ExpectedHostAnswer('This project changed while removing it. Try again.')
			const busy = projectBusyReason(view.name, ofProject(), this.changingPlugins)
			if (busy) throw new ExpectedHostAnswer(busy)
			for (const item of ofProject())
				if (
					this.archivingConversations.has(item.view.id) ||
					this.pendingConversationRemovals.has(item.view.id)
				)
					throw new ExpectedHostAnswer(projectChangingReason(view.name))
			const background = this.backgroundWork.snapshot()
			for (const item of ofProject()) {
				const status = background[item.view.id]
				if (status?.state === 'known' && status.runningCount > 0)
					throw new ExpectedHostAnswer(projectBackgroundReason(view.name))
			}
		}
		assertIdle()
		this.removingProjects.add(projectId)
		try {
			if (view.status === 'ready' && view.trusted) {
				// Jobs live in the host this removal closes, so a running one is a reason to wait.
				const loaded = ofProject().filter(
					(item) => item.hasPrompted && !item.needsHistory && item.client === project.client,
				)
				for (const item of loaded.slice(0, 50)) {
					let jobs: unknown
					try {
						jobs = await project.client.request(
							'namzu/jobs/list',
							{ sessionId: item.runtimeSessionId },
							8_000,
						)
					} catch {
						// An unreadable job list is unknown, not a reason; the same policy as updates.
						continue
					}
					if (
						Array.isArray(jobs) &&
						jobs.some((job) => job?.status === 'running' || job?.recoveryRequired)
					)
						throw new ExpectedHostAnswer(projectBackgroundReason(view.name))
				}
				assertIdle()
			}
			let trust: ProjectUntrust
			if (view.status !== 'ready') trust = { state: 'not-connected' }
			else if (!project.client.supportsProjectUntrust()) trust = { state: 'unsupported' }
			else {
				try {
					trust = parseUntrust(
						await project.client.request('namzu/project/untrust', {
							cwd: view.path,
							confirmed: true,
						}),
					)
				} catch (error) {
					this.diagnostics?.record('ipc_failed', { operation: 'removeProject', error })
					throw new Error(
						'Namzu could not take this folder off its trust list, so nothing was removed. Try again.',
					)
				}
				assertIdle()
			}
			// Threads are stopped with the reason on their rows, not cut off by the engine closing.
			if ((await this.threadsNow(project)) > 0)
				await this.stopThreads(project, 'The project was removed, so this thread was stopped.')
			assertIdle()
			this.options.pullRequests?.forget([
				...(project.conversationCatalogue?.keys() ?? []),
				...ofProject().map((item) => item.view.id),
			])
			// Leave the map first so the connection's own close is not reported as a failure.
			this.projects.delete(projectId)
			this.removedProjects.add(projectId)
			this.noteThreadWork(projectId, 0)
			this.forgetFolderRecord(view.path)
			this.undoRetries.drop(projectId)
			this.backgroundWork.invalidateProject(projectId)
			try {
				await this.closeClient(project.client)
			} catch (error) {
				this.diagnostics?.record('ipc_failed', { operation: 'removeProject', error })
			}
			const sessionIds = new Set<string>()
			for (const item of this.conversations.values())
				if (item.view.projectId === projectId) sessionIds.add(item.view.id)
			for (const id of project.conversationCatalogue?.keys() ?? []) sessionIds.add(id)
			for (const item of this.savedDesktop?.conversations ?? [])
				if (item.view.projectId === projectId) sessionIds.add(item.view.id)
			const retiredOwners = new Set(sessionIds)
			if (this.unreadConversations.forget(sessionIds)) this.unreadChanged()
			this.endPanes(sessionIds)
			for (const id of sessionIds) {
				this.conversations.delete(id)
				this.conversationTitles.delete(id)
				this.attachmentPreviews.forget(id)
				this.backgroundWork.invalidate(id)
			}
			this.attentionChanged()
			const isProjectDraft = (ownerId: string) => {
				try {
					return projectDraftOwner(ownerId)?.projectId === projectId
				} catch {
					return false
				}
			}
			for (const ownerId of [...this.projectDrafts.keys()])
				if (isProjectDraft(ownerId)) {
					retiredOwners.add(ownerId)
					this.projectDrafts.delete(ownerId)
				}
			for (const [attachmentId, file] of this.attachmentFiles)
				if (retiredOwners.has(file.ownerId)) this.attachmentFiles.delete(attachmentId)
			for (const [id, owner] of this.archivedOwners)
				if (owner === projectId) this.archivedOwners.delete(id)
			this.dropProjectArchivedDrafts(projectId)
			this.projectFiles.invalidate(view.path)
			if (this.savedDesktop)
				this.savedDesktop = withoutProject(
					this.savedDesktop,
					projectId,
					isProjectDraft,
					retiredOwners,
				)
			this.persistDesktop(true)
			const retired = [...sessionIds]
			this.emit({ kind: 'project-removed', projectId, sessionIds: retired })
			return { projectId, sessionIds: retired, trust }
		} finally {
			this.removingProjects.delete(projectId)
		}
	}
	/** The conversation now has a reply: keep it on the row, save it, and tell every window. */
	private markReplied(session: Conversation): void {
		session.view.replied = true
		const catalogue = this.projects.get(session.view.projectId)?.conversationCatalogue
		const catalogued = catalogue?.get(session.view.id)
		if (catalogued) catalogue?.set(session.view.id, { ...catalogued, replied: true })
		this.persistDesktop(true)
		this.emitConversationView(session)
	}
	private emitConversationView(session: Conversation): void {
		this.emit({
			kind: 'conversation-updated',
			sessionId: session.view.id,
			view: this.displayConversation(session.view),
		})
	}
	private displayConversation(view: ConversationView): ConversationView {
		const title =
			view.harness && view.harness !== 'namzu' ? this.conversationTitles.get(view.id) : undefined
		const {
			threadNews: _earlier,
			unsent: _was,
			worktree: _copy,
			makingWorktree: _then,
			...kept
		} = view
		const news = this.threadLines().of(view.id)
		const open = this.conversations.get(view.id)
		const checkout = this.checkouts.get(view.id)
		return {
			...kept,
			...(checkout ? { worktree: this.shownWorktree(view.id, checkout) } : {}),
			...(this.makingWorktree.has(view.id) ? { makingWorktree: true as const } : {}),
			title: title ?? view.title,
			...(news.length ? { threadNews: news } : {}),
			...(this.scheduledSessions.has(view.id) ? { scheduled: true as const } : {}),
			...(open && !this.listedConversations.has(view.id) && this.neverSent(open)
				? { unsent: true as const }
				: {}),
		}
	}
	/**
	 * A scheduled run ended or began to wait: its conversation has something new to read, unless a
	 * window is showing it now. `own`: the person's conversation a task goes on in, which does not
	 * become a run's for it.
	 */
	markScheduledRunsUnread(sessionIds: readonly string[], own?: true): void {
		const viewed = this.options.viewedConversations?.() ?? new Set<string>()
		let changed = false
		for (const id of sessionIds) {
			if (!id || id.length > 400 || this.removedConversations.has(id)) continue
			if (!own) this.scheduledSessions.add(id)
			if (!viewed.has(id) && this.unreadConversations.set(id, true)) changed = true
		}
		if (changed) this.unreadChanged()
	}
	/** Re-publishes one conversation's identity after a title, pin or fork change. */
	private commitConversationView(session: Conversation, project: Project): ConversationView {
		const view = { ...session.view }
		const catalogued = project.conversationCatalogue?.get(view.id)
		if (catalogued) {
			const { pinned: _pinned, ...rest } = catalogued
			project.conversationCatalogue?.set(view.id, {
				...rest,
				title: view.title,
				...(view.pinned ? { pinned: true as const } : {}),
			})
		}
		this.persistDesktop()
		const display = this.displayConversation(view)
		this.emit({ kind: 'conversation-updated', sessionId: view.id, view: display })
		return { ...display }
	}
	/**
	 * A sidebar row is catalogue-only until it is opened. Acting on it adopts it with the
	 * record shape a fork gets (history read lazily), so the change lands in the saved store.
	 */
	private adoptCatalogued(sessionId: string): void {
		if (this.conversations.has(sessionId)) return
		this.assertConversationAvailable(sessionId)
		const catalogued = [...this.projects.values()]
			.flatMap((item) => [...(item.conversationCatalogue?.values() ?? [])])
			.find((item) => item.id === sessionId)
		if (!catalogued) return
		const project = this.project(catalogued.projectId)
		this.conversations.set(
			sessionId,
			this.withTurnLedger({
				view: { ...catalogued },
				runtimeSessionId: sessionId,
				hasPrompted: true,
				needsLoad: true,
				needsHistory: true,
				client: project.client,

				draft: '',
				projection: emptyThread(),
			}),
		)
	}
	/** Rename, fork and Markdown export exist for Namzu-engine ordinary conversations only. */
	private namzuConversation(sessionId: unknown, action: string): Conversation {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		this.adoptCatalogued(sessionId)
		const session = this.session(sessionId)
		if (session.view.palId) throw new Error(`A Pal conversation cannot ${action}.`)
		if (session.view.harness && session.view.harness !== 'namzu')
			throw new Error(`This conversation can’t ${action} from Namzu.`)
		return session
	}
	private archivedClient(project: Project): RuntimeClient {
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsArchivedConversations())
			throw new ExpectedHostAnswer('Update Namzu to a version that lists archived conversations.')
		return project.client
	}
	private conversationActionsClient(project: Project): RuntimeClient {
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsConversationActions())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that supports this conversation action.',
			)
		return project.client
	}
	/**
	 * A name the engine offers for a conversation whose rename field stands empty. Null where there
	 * is none to offer: the field stays blank, and nothing is saved either way.
	 */
	async suggestConversationTitle(sessionId: string): Promise<string | null> {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		this.adoptCatalogued(sessionId)
		const session = this.session(sessionId)
		if (session.view.palId || (session.view.harness && session.view.harness !== 'namzu'))
			return null
		try {
			// The name comes from the model the conversation itself uses, so it has to be open.
			await this.reattach(session)
			if (!session.client.supportsTitleSuggestion()) return null
			const answer = (await session.client.request(
				'namzu/conversations/title/suggest',
				{ sessionId: session.runtimeSessionId },
				30_000,
			)) as { title?: unknown } | undefined
			const title =
				typeof answer?.title === 'string'
					? withoutControls(answer.title).replace(/\s+/gu, ' ').trim().slice(0, 200)
					: ''
			return title || null
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'suggestConversationTitle', error })
			return null
		}
	}
	async renameConversation(sessionId: string, title: string): Promise<ConversationView> {
		if (typeof title !== 'string') throw new Error('Invalid conversation title.')
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		this.adoptCatalogued(sessionId)
		const session = this.session(sessionId)
		if (session.view.palId) throw new Error('A Pal conversation cannot be renamed.')
		const cleaned = withoutControls(title).trim()
		if (cleaned.length > 200) throw new ExpectedHostAnswer('Use a title of at most 200 characters.')
		const project = this.project(session.view.projectId)
		if (session.view.harness && session.view.harness !== 'namzu') {
			const previous = this.conversationTitles.get(sessionId)
			if (cleaned) this.conversationTitles.set(sessionId, cleaned)
			else this.conversationTitles.delete(sessionId)
			try {
				return this.commitConversationView(session, project)
			} catch (error) {
				if (previous === undefined) this.conversationTitles.delete(sessionId)
				else this.conversationTitles.set(sessionId, previous)
				throw error
			}
		}
		const client = this.conversationActionsClient(project)
		const runtimeId = session.runtimeSessionId
		const result = (await client.request('namzu/conversations/rename', {
			sessionId: runtimeId,
			title: cleaned,
		})) as { title?: unknown }
		if (typeof result?.title !== 'string' || result.title.length > 4000)
			throw new Error('Namzu returned an invalid conversation title.')
		this.assertConversationAvailable(sessionId)
		if (this.conversations.get(sessionId) !== session)
			throw new ExpectedHostAnswer('This conversation changed while renaming it.')
		session.view.title = result.title
		this.assistantNamed.delete(sessionId)
		if (cleaned) this.personNamed.add(sessionId)
		else this.personNamed.delete(sessionId)
		return this.commitConversationView(session, project)
	}
	async setConversationPinned(sessionId: string, pinned: boolean): Promise<ConversationView> {
		if (typeof pinned !== 'boolean') throw new Error('Invalid pin state.')
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		this.adoptCatalogued(sessionId)
		const session = this.session(sessionId)
		if (session.view.palId) throw new Error('A Pal conversation cannot be pinned.')
		const project = this.project(session.view.projectId)
		if (pinned) session.view.pinned = true
		else session.view = withoutPin(session.view)
		return this.commitConversationView(session, project)
	}
	async askSideChat(
		sessionId: string,
		request: import('../shared/protocol.js').SideChatRequest,
	): Promise<string | null> {
		const session = this.namzuConversation(sessionId, 'open a side conversation')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsSideChat())
			throw new ExpectedHostAnswer('Update Namzu to use temporary side conversations.')
		const { id } = project.view
		this.askingSide.set(id, (this.askingSide.get(id) ?? 0) + 1)
		try {
			if (session.carriesIntoWorktree) {
				// The engine takes nothing while this reply's own move holds the conversation.
				this.heldSideQuestions.add(request.requestId)
				await session.carried
				// Closed meanwhile: nothing is asked.
				if (!this.heldSideQuestions.delete(request.requestId)) return null
			}
			const result = await project.client.request(
				'namzu/side-chat/ask',
				{ ...request, sessionId: session.runtimeSessionId },
				// The engine gives up after five minutes of looking things up; a little past it here.
				310_000,
			)
			return typeof result === 'string' ? result : null
		} finally {
			const left = (this.askingSide.get(id) ?? 1) - 1
			if (left > 0) this.askingSide.set(id, left)
			else this.askingSide.delete(id)
		}
	}
	/** Side chat questions waiting for their answer, by project. */
	private readonly askingSide = new Map<string, number>()
	/** Those not asked yet, because their conversation is being moved into a worktree. */
	private readonly heldSideQuestions = new Set<string>()

	/** Conversation goals: read, changed, and carried on once a reply ends. */
	private readonly goalDriver = new GoalDriver({
		engine: (sessionId) => {
			const session = this.conversations.get(sessionId)
			const project = this.goalProject(session)
			if (!session || !project) return undefined
			return {
				runtimeSessionId: session.runtimeSessionId,
				request: (method, params) => project.client.request(method, params, 70_000),
			}
		},
		standing: (sessionId) => {
			const session = this.conversations.get(sessionId)
			// Held, not running, while something like a summary has the conversation: its end is no
			// reply's end, so it is looked at again.
			if (!session || session.running) return 'running'
			// An archive left waiting by something that ended with no reply is looked at here too.
			this.archiveWhenIdle(sessionId)
			return this.idleForGoal(session) ? 'idle' : 'held'
		},
		wake: (sessionId) => {
			const session = this.conversations.get(sessionId)
			if (session) this.startGoalWake(session)
		},
		changed: (sessionId, state) => this.emit({ kind: 'goal', sessionId, state }),
	})
	/** The project whose engine keeps this conversation's goal; `undefined` where it has none. */
	private goalProject(session: Conversation | undefined): Project | undefined {
		if (
			!session ||
			session.computerSession ||
			session.view.palId ||
			(session.view.harness !== undefined && session.view.harness !== 'namzu')
		)
			return undefined
		const project = this.projects.get(session.view.projectId)
		return project?.view.trusted && project.client.supportsGoals() ? project : undefined
	}
	private idleForGoal(session: Conversation): boolean {
		return (
			this.idleForWake(session) &&
			// What the person wrote goes first, also while it is kept for them to send.
			!session.queue.length &&
			// A reply that stopped or failed can still be tried again: nothing is put over it.
			!session.failedAsk &&
			!session.projection.retry &&
			session.projection.reason !== 'paused' &&
			!session.computerClosing &&
			!this.restartingProjects.has(session.view.projectId) &&
			// The request that asked for a worktree goes on there first.
			!session.carriesIntoWorktree &&
			// One that asked to be archived, or is being put away, takes no turn in between.
			!this.selfArchive.has(session.view.id) &&
			!this.selfArchiving.has(session.view.id) &&
			!this.archivingConversations.has(session.view.id)
		)
	}
	/** Starts the goal's next turn: the engine writes its message, the app draws none. */
	private startGoalWake(session: Conversation): void {
		// A mode being changed decides this reply too: it starts once the engine has answered.
		const pending = this.modeChanges.get(session)
		if (pending) {
			void pending.then((refusal) => {
				// Refused, the person is in the mode they tried to leave: the goal does not go on in it.
				if (refusal) void this.goalDriver.stopped(session.view.id)
				else if (this.idleForGoal(session)) this.startGoalWake(session)
			})
			return
		}
		// The mode, model and settings the message box shows now, also where nothing was saved yet
		// and the box shows a project's starting ones: a goal asks what a message would.
		const shown = this.draftSettings(session.view.id)
		const route = this.chosenRoute(session, shown)
		this.startRun(session, {
			id: randomUUID(),
			createdAt: Date.now(),
			prompt: GOAL_WAKE_PREFIX,
			files: [],
			draftRevision: session.draftRevision ?? 0,
			wake: true,
			...(route ? { route } : {}),
			options: resolveComposerSendOptions(
				{
					...(shown.options ?? session.lastSendOptions),
					permissionMode: shown.options?.permissionMode ?? 'prompt',
				},
				session.view.palId,
			),
		})
	}
	async readGoal(sessionId: string): Promise<GoalState> {
		// Taking on here one that is being read would ask for its whole history a second time. A read
		// that failed leaves it to be registered below.
		await this.firstRead(sessionId)
		// A conversation from the list that was not opened here yet has its goal too.
		if (!this.conversations.has(sessionId)) this.adoptCatalogued(sessionId)
		const session = this.conversations.get(sessionId)
		// The window asks as soon as it shows a conversation, which after a restart is before the engine
		// holds it again. It is attached first, as for the other reads of a conversation.
		if (session?.needsLoad && this.goalProject(session)) {
			this.assertConversationAvailable(sessionId)
			await this.reattach(session).catch((error) => {
				throw goneRowRead(session, error)
			})
		}
		return this.goalDriver.read(sessionId)
	}
	async changeGoal(
		sessionId: string,
		action: unknown,
		text?: unknown,
		worktree?: unknown,
	): Promise<GoalAnswer> {
		const known = (['line', 'replace', 'edit', 'pause', 'resume', 'clear'] as const).find(
			(candidate) => candidate === action,
		)
		if (!known) throw new Error('Unknown goal action.')
		if (text !== undefined && (typeof text !== 'string' || text.length > 8_000))
			throw new ExpectedHostAnswer('A goal can be at most 4,000 characters.')
		const session = this.namzuConversation(sessionId, 'set a goal')
		// The engine takes no change while this reply's own move holds the conversation.
		if (session.carriesIntoWorktree) await session.carried
		// The switch for a worktree is on and nothing was sent yet: it is made first, as for a
		// first message, so the goal never works in the project's own checkout.
		if (
			worktree !== undefined &&
			(known === 'line' || known === 'replace') &&
			!GOAL_COMMAND_WITHOUT_OBJECTIVE.test(text ?? '') &&
			!this.checkouts.get(sessionId) &&
			this.neverSent(session)
		)
			await this.bindWorktree(session, readWorktreeRequest(worktree))
		// Asking for the goal to go on releases the wait on a failed reply; looking at it, pausing
		// it or a command that is refused does not.
		const goesOn =
			known === 'resume' ||
			known === 'replace' ||
			(known === 'line' && !GOAL_LINE_THAT_WAITS.test(text ?? ''))
		const answer = await this.goalDriver.change(sessionId, known, text, () => {
			if (!goesOn) return
			delete session.failedAsk
			// The person goes on here, so an archive left waiting is off.
			this.selfArchive.delete(sessionId)
		})
		// A goal may be the first thing said here: the conversation is named after it, as after a
		// first message.
		if (answer.goal && !answer.confirmReplace && session.view.title === 'New conversation') {
			session.view.title = answer.goal.objective.replace(/\s+/gu, ' ').slice(0, 80)
			session.promptTitle = session.view.title
			session.view.updatedAt = new Date().toISOString()
			this.emitConversationView(session)
			this.persistDesktop()
		}
		return answer
	}
	async dismissGoalResume(sessionId: string): Promise<void> {
		this.goalDriver.dismiss(sessionId)
	}

	async cancelSideChat(sessionId: string, requestId: string): Promise<void> {
		// One the engine was never asked is only not asked.
		if (this.heldSideQuestions.delete(requestId)) return
		const session = this.conversations.get(sessionId)
		if (!session) return
		const { client } = this.project(session.view.projectId)
		if (client.supportsSideChat())
			await client.request('namzu/side-chat/cancel', {
				sessionId: session.runtimeSessionId,
				requestId,
			})
	}

	private assertForkIdle(session: Conversation): void {
		if (
			session.running ||
			session.admitting ||
			session.queue.length ||
			session.permissions.size ||
			session.reattaching ||
			session.selectionPending
		)
			throw new ExpectedHostAnswer('Stop this conversation’s active work before forking it.')
	}

	private async forkPrompt(
		session: Conversation,
		client: RuntimeClient,
		before: ForkPrompt,
		/**
		 * Set for a rewind being sent: its own message, already drawn, is not one to go back to,
		 * and the send holds the conversation, so it need not be idle.
		 */
		sending?: { messageId: string },
	): Promise<{
		userOrdinal: number
		expectedText: string
		composerText: string
		/** The saved row and the message as it is drawn. */
		row: ChatMessage
		selected: ChatMessage
	}> {
		if (
			!before ||
			!Number.isSafeInteger(before.userOrdinal) ||
			before.userOrdinal < 0 ||
			typeof before.messageId !== 'string' ||
			!before.messageId ||
			(before.earlier !== undefined &&
				(!Number.isSafeInteger(before.earlier) || before.earlier <= 0))
		)
			throw new ExpectedHostAnswer('Invalid conversation fork request.')
		const prompts = session.projection.messages.filter(
			(message) =>
				message.role === 'user' && !message.unsent && message.messageId !== sending?.messageId,
		)
		// A message on an earlier page is not in what the conversation holds; its page is read again.
		let selected = before.earlier === undefined ? prompts[before.userOrdinal] : undefined
		const changed = () =>
			new ExpectedHostAnswer('The selected prompt has changed. Open the conversation again.')
		if (before.earlier === undefined && selected?.messageId !== before.messageId) throw changed()

		const revision = session.executionRevision
		const runtimeId = session.runtimeSessionId
		const history = (await client.request('namzu/conversations/history', {
			sessionId: runtimeId,
			includeForkPositions: true,
			...(before.earlier === undefined ? {} : { before: before.earlier }),
		})) as { messages: (ChatMessage & { userOrdinal?: number })[]; start?: number }
		this.assertConversationAvailable(session.view.id)
		if (!sending) this.assertForkIdle(session)
		if (
			this.conversations.get(session.view.id) !== session ||
			session.executionRevision !== revision ||
			session.runtimeSessionId !== runtimeId ||
			session.client !== client
		)
			throw changed()

		const asked = (message: ChatMessage) => message.role === 'user' && message.hidden !== true
		let durable = history.messages.filter(asked)
		// A conversation that grew while open holds more than the newest page of its log does.
		const short = () =>
			before.messageId.startsWith('live:')
				? durable.length < prompts.length
				: !durable.some((message) => message.messageId === before.messageId)
		for (
			let start = before.earlier === undefined ? history.start : undefined;
			start !== undefined && start > 0 && short();
		) {
			const page = (await client.request('namzu/conversations/history', {
				sessionId: runtimeId,
				includeForkPositions: true,
				before: start,
			})) as typeof history
			durable = [...page.messages.filter(asked), ...durable]
			start = page.start !== undefined && page.start < start ? page.start : undefined
		}
		let row = durable.find((message) => message.messageId === before.messageId)
		if (before.earlier !== undefined) {
			if (row) selected = restoreRows(emptyThread(), [row]).messages[0]
		} else if (before.messageId.startsWith('live:')) {
			// Live prompts have local ids until their journal rows are read. Match the
			// visible sequence in order, using durable ids wherever we already have them.
			const offset = durable.length - prompts.length
			if (
				!selected ||
				offset < 0 ||
				(offset > 0 && !session.projection.partial) ||
				!prompts.every((prompt, index) => {
					const match = durable[offset + index]
					return (
						match &&
						matchesSavedPrompt(prompt, match) &&
						(!prompt.messageId ||
							prompt.messageId.startsWith('live:') ||
							prompt.messageId === match.messageId)
					)
				})
			)
				throw changed()
			row = durable[offset + before.userOrdinal]
		}
		if (row?.shortened)
			throw new ExpectedHostAnswer(
				'This message is from before the conversation was shortened, so it cannot be forked or rewound from.',
			)
		if (!selected || !row || row.userOrdinal === undefined) throw changed()
		if (before.earlier === undefined && !matchesSavedPrompt(selected, row)) throw changed()
		let expectedText = row.text
		let composerText = selected.text
		if (row.clipped) {
			// The fork is made from the message, not from the start of it.
			const whole = (await client.request('namzu/conversations/message', {
				sessionId: runtimeId,
				messageId: row.messageId,
			})) as { text?: unknown; clipped?: unknown }
			if (typeof whole?.text !== 'string' || whole.clipped === true)
				throw new ExpectedHostAnswer('This message is too long to fork from.')
			expectedText = whole.text
			composerText = selected.attachments?.length
				? splitAttachmentWrapper(whole.text, 'fork').text
				: whole.text
		}
		if (!sending) this.assertDraftSpace(composerText)
		return { userOrdinal: row.userOrdinal, expectedText, composerText, row, selected }
	}
	/**
	 * Puts a message's words and files in the box, after whatever is there, so that sending them
	 * rewinds to before that message. Nothing of the conversation changes until then.
	 */
	async prepareRewind(sessionId: string, before: ForkPrompt): Promise<PreparedRewind> {
		const session = this.namzuConversation(sessionId, 'be rewound')
		this.assertForkIdle(session)
		if (!this.canReplace(session) || !session.client.conversationRewind)
			throw new ExpectedHostAnswer('This conversation can’t be rewound here.')
		const client = session.client
		const target = await this.forkPrompt(session, client, before)
		// Said before the box is written, not when it is sent.
		if (target.row.rewindRefusal) throw new ExpectedHostAnswer(target.row.rewindRefusal)
		const restored = await this.savedFiles(
			session,
			target.selected,
			{ ...target.row, text: target.expectedText },
			true,
		)
		this.assertForkIdle(session)
		// Read after the waits: what was typed or attached meanwhile stays.
		const typed = session.draft
		// The message's words first, then what the box holds, as a message taken back comes in.
		const draft = typed.trim() ? joinComposed(restored.text, typed.trimEnd()) : restored.text
		this.assertDraftSpace(draft)
		const held = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === sessionId && file.draft,
		)
		const added = restored.files.filter((file) => !held.includes(file))
		// Copies: the old message keeps its own, whatever becomes of this box.
		const copies = added.map((file) => ({
			...file,
			view: { ...file.view, id: randomUUID() },
			ownerId: sessionId,
			draft: true,
		}))
		validateAttachmentBatch([...held, ...copies])
		this.saveDraft(sessionId, draft)
		for (const file of copies) this.attachmentFiles.set(file.view.id, file)
		this.persistDesktop()
		const pasted = (target.row.pasted ?? []).filter((range) => range.end <= restored.text.length)
		return {
			draft,
			words: restored.text,
			before: typed,
			attachments: this.attachments(sessionId),
			added: copies.map((file) => file.view.id),
			...(pasted.length ? { pasted } : {}),
			...(restored.missing.length ? { missing: restored.missing } : {}),
		}
	}
	/** Undoes or redoes a rewind, then draws the conversation as it now is. */
	async switchRewind(
		sessionId: string,
		rewind: { rewindId: string; restoresSeq: number },
	): Promise<void> {
		const session = this.namzuConversation(sessionId, 'be rewound')
		if (
			typeof rewind?.rewindId !== 'string' ||
			!rewind.rewindId ||
			!Number.isSafeInteger(rewind.restoresSeq)
		)
			throw new ExpectedHostAnswer('Invalid rewind request.')
		if (
			session.running ||
			session.admitting ||
			session.queue.length ||
			session.permissions.size ||
			session.reattaching ||
			session.selectionPending
		)
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		const client = session.client
		if (!client.conversationRewind)
			throw new ExpectedHostAnswer('Update Namzu to undo or redo a rewind.')
		const admission = Symbol('rewind admission')
		session.turn.holdAdmission(admission)
		try {
			await client.request('namzu/conversations/rewind-switch', {
				sessionId: session.runtimeSessionId,
				rewindId: rewind.rewindId,
				restoresSeq: rewind.restoresSeq,
			})
			// The engine's copy of the conversation is the one from before this.
			session.needsLoad = true
			// The files of the last message sent belong to a message no longer at the end.
			this.lastSent.delete(sessionId)
			// A message offered next was written for the conversation that was there.
			if (session.view.promptSuggestion) {
				delete session.view.promptSuggestion
				this.emitConversationView(session)
			}
			await this.showFromLog(session)
			await this.readTasksSnapshot(session, true).catch(() => undefined)
			await this.refreshRetry(session).catch(() => undefined)
			await this.refreshUndoQuietly(session)
		} finally {
			session.turn.releaseAdmission(admission)
			this.state(session)
		}
	}
	/** Reads the conversation from its log again and puts that in place of what is drawn. */
	private async showFromLog(session: Conversation): Promise<void> {
		const { client, runtimeSessionId } = session
		const history = (await client.request('namzu/conversations/history', {
			sessionId: runtimeSessionId,
		})) as {
			messages: ChatMessage[]
			partial: boolean
			start?: number
			work?: HistoryWorkSnapshot
			usage?: unknown
		}
		if (this.conversations.get(session.view.id) !== session || session.running) return
		this.emit({
			kind: 'history-replaced',
			sessionId: session.view.id,
			thread: {
				...seedStoredUsage(
					restoreHistoryWork(emptyThread(), history.messages, history.work),
					history.usage,
				),
				partial: history.partial,
				historyStart: history.start,
			},
		})
	}
	/**
	 * Names the line of a rewind just sent, now that its turn is in the log. One that went back to
	 * an earlier page is read again whole: what is held no longer joins up with the pages before it.
	 */
	private async nameRewind(session: Conversation, replacing: Replacing): Promise<void> {
		if (replacing.earlier) return this.showFromLog(session)
		const history = (await session.client.request('namzu/conversations/history', {
			sessionId: session.runtimeSessionId,
		})) as { work?: HistoryWorkSnapshot }
		const newest = [...(history.work?.rewinds ?? [])]
			.filter((item) => !item.undone)
			.sort((a, b) => b.at - a.at)[0]
		if (!newest || this.conversations.get(session.view.id) !== session) return
		this.emit({
			kind: 'rewind-marked',
			sessionId: session.view.id,
			rewindId: newest.rewindId,
			restoresSeq: newest.restoresSeq,
			markedAt: newest.at,
		})
	}

	/**
	 * A conversation's message settings for a copy of it. Full access was confirmed for the
	 * conversation it was chosen in, so a fork or a move starts in the project's own mode instead.
	 */
	private copiedDraftSettings(project: Project, source: DraftSettings): DraftSettings {
		const copy = structuredClone(source)
		const mode = copy.options?.permissionMode
		if (mode === undefined || currentReviewMode(mode) !== 'bypass') return copy
		const starting = this.startingPermissionMode(`project:${project.view.id}`)
		return { ...copy, options: { ...copy.options, permissionMode: starting ?? 'prompt' } }
	}

	async forkConversation(sessionId: string, before?: ForkPrompt): Promise<ForkedConversation> {
		const session = this.namzuConversation(sessionId, 'be forked')
		if (!session.hasPrompted && !session.needsHistory)
			throw new ExpectedHostAnswer('Send a message before forking this conversation.')
		this.assertForkIdle(session)
		this.assertCopySupported(session)
		const project = this.project(session.view.projectId)
		const client = this.conversationActionsClient(project)
		const runtimeId = session.runtimeSessionId
		const boundary =
			before === undefined ? undefined : await this.forkPrompt(session, client, before)
		const result = (await client.request('namzu/conversations/fork', {
			sessionId: runtimeId,
			...(boundary
				? { userOrdinal: boundary.userOrdinal, expectedText: boundary.expectedText }
				: {}),
		})) as { id?: unknown; title?: unknown; replied?: boolean }
		if (
			typeof result?.id !== 'string' ||
			!result.id.trim() ||
			result.id.length > 400 ||
			result.id.startsWith('project:') ||
			typeof result.title !== 'string' ||
			result.title.length > 4000
		)
			throw new Error('Namzu returned an invalid forked conversation.')
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (this.projects.get(session.view.projectId) !== project || project.client !== client)
			throw new ExpectedHostAnswer('This conversation’s connection changed while forking it.')
		if (this.conversations.has(result.id) || this.removedConversations.has(result.id))
			throw new Error('Namzu returned a conversation that already exists.')
		const view: ConversationView = {
			id: result.id,
			title: result.title,
			projectId: session.view.projectId,
			updatedAt: new Date().toISOString(),
			...(session.view.harness ? { harness: session.view.harness } : {}),
			...((boundary ? result.replied === true : session.view.replied)
				? { replied: true as const }
				: {}),
		}
		this.conversations.set(
			view.id,
			this.withTurnLedger({
				view,
				runtimeSessionId: view.id,
				hasPrompted: true,
				// The copy's history is read from its own journal when it is first opened.
				needsLoad: true,
				needsHistory: true,
				client,
				draft: boundary?.composerText ?? '',
				projection: emptyThread(),
				...(session.draftSettings
					? { draftSettings: this.copiedDraftSettings(project, session.draftSettings) }
					: {}),
				...(session.providerSelection
					? { providerSelection: { ...session.providerSelection } }
					: {}),
			}),
		)
		// A fork works in the worktree of the conversation it came from.
		const checkout = this.checkouts.get(session.view.id)
		if (checkout) this.noteWorktree(view.id, project, checkout)
		project.conversationCatalogue?.set(view.id, { ...view })
		this.persistDesktop()
		return {
			...view,
			...(checkout ? { worktree: this.shownWorktree(view.id, checkout) } : {}),
			...(boundary ? { composerText: boundary.composerText } : {}),
		}
	}
	/**
	 * Moves conversations that are not running to another project's folder, one after the other.
	 * A conversation that cannot move stays exactly where it was and is named in `failed`; the
	 * others move. The target can be the chat workspace ("No project").
	 */
	async moveConversations(ids: unknown, projectId: unknown): Promise<MoveConversationsResult> {
		if (
			!Array.isArray(ids) ||
			ids.length === 0 ||
			ids.length > 500 ||
			ids.some((id) => typeof id !== 'string' || !id.trim() || id.length > 400) ||
			new Set(ids).size !== ids.length
		)
			throw new Error('Invalid conversations.')
		if (typeof projectId !== 'string') throw new Error('Invalid project.')
		const target = this.project(projectId)
		if (target.view.palId) throw new ExpectedHostAnswer('Conversations cannot move into a Pal.')
		if (!target.view.trusted)
			throw new ExpectedHostAnswer(
				'Trust that project’s folder before moving a conversation there.',
			)
		const result: MoveConversationsResult = { projectId, moved: [], failed: [] }
		for (const id of ids as string[]) {
			const title = this.conversations.get(id)?.view.title ?? ''
			try {
				result.moved.push(await this.moveConversation(id, target))
			} catch (error) {
				const message =
					error instanceof ExpectedHostAnswer || error instanceof Error
						? error.message
						: 'Something went wrong.'
				result.failed.push({
					id,
					title: this.conversations.get(id)?.view.title ?? title,
					reason: error instanceof MoveRefusedRunning ? 'running' : 'other',
					message,
				})
			}
		}
		return result
	}
	private async moveConversation(
		sessionId: string,
		target: Project,
	): Promise<{ from: string; view: ConversationView }> {
		const session = this.namzuConversation(sessionId, 'be moved')
		this.assertCopySupported(session)
		const source = this.project(session.view.projectId)
		if (source === target) throw new ExpectedHostAnswer('It is already in that project.')
		if (
			session.running ||
			session.admitting ||
			session.queue.length ||
			session.permissions.size ||
			session.reattaching ||
			session.selectionPending
		)
			throw new MoveRefusedRunning(MOVE_RUNNING_REASON)
		if (session.view.overview && (await this.threadsNow(source)) > 0)
			throw new ExpectedHostAnswer(
				'Threads of this project are still working. Stop or pause them, then move the project conversation.',
			)
		if (!session.hasPrompted && !session.needsHistory)
			throw new ExpectedHostAnswer(
				'Send a message first, or start a new conversation in that project.',
			)
		const client = this.conversationActionsClient(source)
		if (!source.client.supportsConversationMove() || !target.client.supportsConversationMove())
			throw new ExpectedHostAnswer('Update Namzu to a version that can move conversations.')
		const runtimeId = session.runtimeSessionId
		this.archivingConversations.add(sessionId)
		try {
			let copy: { id?: unknown; title?: unknown }
			try {
				copy = (await client.request(
					'namzu/conversations/move',
					{ sessionId: runtimeId, targetCwd: target.view.path },
					60_000,
				)) as { id?: unknown; title?: unknown }
			} catch (error) {
				if (error instanceof Error && /current reply to finish|open turn/.test(error.message))
					throw new MoveRefusedRunning(MOVE_RUNNING_REASON)
				throw error
			}
			if (
				typeof copy?.id !== 'string' ||
				!copy.id.trim() ||
				copy.id.length > 400 ||
				copy.id.startsWith('project:') ||
				typeof copy.title !== 'string' ||
				copy.title.length > 4000
			)
				throw new Error('Namzu returned an invalid moved conversation.')
			const created = { id: copy.id, title: copy.title }
			try {
				if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
				if (
					this.conversations.get(sessionId) !== session ||
					this.projects.get(source.view.id) !== source ||
					this.projects.get(target.view.id) !== target ||
					this.conversations.has(created.id)
				)
					throw new ExpectedHostAnswer('This conversation changed while moving it. Try again.')
				return this.commitMove(session, source, target, created)
			} catch (error) {
				// The copy exists and the original is archived: put the original back, set the copy aside.
				await Promise.allSettled([
					source.client.request('namzu/conversations/unarchive', { sessionId: runtimeId }, 15_000),
					target.client.request('namzu/conversations/archive', { sessionId: created.id }, 15_000),
				])
				throw error
			}
		} finally {
			this.archivingConversations.delete(sessionId)
		}
	}
	/** The synchronous half of a move: every map that knows the conversation by its old id learns the new one. */
	private commitMove(
		session: Conversation,
		source: Project,
		target: Project,
		copy: { id: string; title: string },
	): { from: string; view: ConversationView } {
		const oldId = session.view.id
		const view = movedView(session.view, copy, target.view.id)
		const moved = this.withTurnLedger({
			view,
			runtimeSessionId: copy.id,
			hasPrompted: true,
			// The copy's history is read from its own journal when it is first opened.
			needsLoad: true,
			needsHistory: true,
			client: target.client,
			draft: session.draft,
			projection: emptyThread(),
			...(session.draftSettings
				? { draftSettings: this.copiedDraftSettings(target, session.draftSettings) }
				: {}),
			...(session.providerSelection ? { providerSelection: { ...session.providerSelection } } : {}),
		})
		this.options.pullRequests?.move(oldId, copy.id)
		this.backgroundWork.invalidate(oldId)
		this.endPanes([oldId])
		this.conversations.delete(oldId)
		this.conversations.set(copy.id, moved)
		this.conversationTitles.delete(oldId)
		this.undoRetries.forget(source.view.id, oldId)
		this.attachmentPreviews.forget(oldId)
		if (this.unreadConversations.forget([oldId])) this.unreadChanged()
		for (const [attachmentId, file] of this.attachmentFiles) {
			if (file.ownerId !== oldId) continue
			if (file.draft) this.attachmentFiles.set(attachmentId, { ...file, ownerId: copy.id })
			else this.attachmentFiles.delete(attachmentId)
		}
		source.conversationCatalogue?.delete(oldId)
		target.conversationCatalogue?.set(copy.id, { ...view })
		// A list asked for before the move still names the original, and must not put it back.
		this.removedConversations.set(oldId, true)
		this.removedConversations.set(session.runtimeSessionId, true)
		// The original stays under Archived, and Restore from there still finds its project.
		this.archivedOwners.set(oldId, source.view.id)
		if (this.savedDesktop)
			this.savedDesktop = {
				...this.savedDesktop,
				conversations: this.savedDesktop.conversations.filter((item) => item.view.id !== oldId),
			}
		this.attentionChanged()
		this.persistDesktop(true)
		this.emit({
			kind: 'conversation-removed',
			sessionId: oldId,
			projectId: source.view.id,
			archived: true,
		})
		this.emit({ kind: 'conversation-updated', sessionId: copy.id, view })
		return { from: oldId, view: { ...view } }
	}
	/**
	 * The conversations Export your data reads: every one this app has loaded for the sidebar, with the
	 * time it last changed. Pals' conversations are not the person's own chats and are left out here.
	 */
	exportConversations(): ExportConversation[] {
		const out: ExportConversation[] = []
		for (const session of this.conversations.values()) {
			if (session.computerSession || session.view.palId) continue
			const updatedAt = Date.parse(session.view.updatedAt)
			out.push({
				id: session.view.id,
				runtimeSessionId: session.runtimeSessionId,
				projectId: session.view.projectId,
				title: session.view.title,
				updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
				pinned: session.view.pinned === true,
				otherEngine: Boolean(session.view.harness && session.view.harness !== 'namzu'),
			})
		}
		// A saved chat whose folder could not be restored cannot be read: it is named as left out
		// instead of being missing without a word.
		for (const { view, runtimeSessionId } of this.savedDesktop?.conversations ?? []) {
			if (view.palId || this.conversations.has(view.id) || this.removedConversations.has(view.id))
				continue
			if (this.projects.has(view.projectId)) continue
			const updatedAt = Date.parse(view.updatedAt)
			out.push({
				id: view.id,
				runtimeSessionId,
				projectId: view.projectId,
				title: view.title,
				updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
				pinned: view.pinned === true,
				otherEngine: Boolean(view.harness && view.harness !== 'namzu'),
			})
		}
		return out
	}
	/** The projects Export your data lists (paths only): the person's own, not chats or Pals. */
	exportProjects(): ExportProject[] {
		return [...this.projects.values()]
			.filter((project) => !project.view.palId && !project.view.isChat)
			.map((project) => ({
				id: project.view.id,
				name: project.view.name,
				path: project.view.path,
			}))
	}
	async conversationMarkdown(sessionId: string): Promise<{ markdown: string; truncated: boolean }> {
		const session = this.namzuConversation(sessionId, 'be exported')
		const project = this.project(session.view.projectId)
		const reader = project.client.isDormant?.() ? await this.folderReader() : undefined
		if (!reader) await this.awaken(this.dormantAmong([project.view.id]))
		const result = (
			reader
				? await reader.request(
						'namzu/folders/markdown',
						{ folder: project.view.path, sessionId: session.runtimeSessionId },
						60_000,
					)
				: await this.conversationActionsClient(project).request('namzu/conversations/markdown', {
						sessionId: session.runtimeSessionId,
					})
		) as { markdown?: unknown; truncated?: unknown }
		if (
			typeof result?.markdown !== 'string' ||
			typeof result.truncated !== 'boolean' ||
			result.markdown.length > 8 * 1024 * 1024
		)
			throw new Error('Namzu returned an invalid conversation export.')
		this.assertConversationAvailable(sessionId)
		return { markdown: result.markdown, truncated: result.truncated }
	}
	/**
	 * Dictated text tidied by the engine that holds the app-wide settings and sign-ins; undefined
	 * where it cannot. It belongs to no project and no conversation.
	 */
	async tidyDictatedText(text: string, words: readonly string[]): Promise<string | undefined> {
		const client = await this.registry(false)
		if (!client.supportsDictationCleanup()) return undefined
		const params = { text, ...(words.length ? { words } : {}) }
		const answer = (await client.request(DICTATION_CLEANUP_METHOD, params, 12_000)) as {
			text?: unknown
		} | null
		return typeof answer?.text === 'string' ? answer.text : undefined
	}
	/**
	 * What each provider in use says about its account. The host makes any request itself and at most
	 * once a minute per vendor; the answer is read strictly, kept nowhere and logged never.
	 */
	async refreshLimits(projectId: string, force = false): Promise<LimitsNotification | null> {
		const project = this.project(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsLimits()) return null
		const client = project.client
		let result: unknown
		try {
			result = await client.request(LIMITS_REFRESH_METHOD, force ? { force: true } : {})
		} catch {
			return null
		}
		if (this.projects.get(projectId) !== project || project.client !== client) return null
		return readLimitsNotice(result) ?? null
	}
	/** What the conversations on this machine cost; the host reads its own record and nothing leaves it. */
	async usageReport(
		projectId: string,
		days: number,
		groupBy: UsageGroupBy,
	): Promise<UsageReport | null> {
		const project = this.project(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsUsageReport())
			return null
		if (!USAGE_PERIODS.includes(days) || !USAGE_GROUPS.includes(groupBy))
			throw new Error('Invalid usage report request.')
		const client = project.client
		let result: unknown
		try {
			result = await client.request(USAGE_REPORT_METHOD, { days, groupBy })
		} catch {
			return null
		}
		if (this.projects.get(projectId) !== project || project.client !== client) return null
		const report = readUsageReport(result)
		if (!report || report.groupBy !== 'conversation') return report ?? null
		// A conversation is named by its title when this app knows it, and never by a raw id.
		const titles = new Map<string, string>()
		for (const [id, view] of project.conversationCatalogue ?? []) titles.set(id, view.title)
		for (const record of this.conversations.values()) {
			if (!record.computerSession && record.view.title)
				titles.set(record.runtimeSessionId, record.view.title)
		}
		return {
			...report,
			groups: report.groups.map((group) => ({
				...group,
				label: titles.get(group.key) || `Earlier conversation · ${group.key.slice(-6)}`,
			})),
		}
	}
	/** What could be committed here, with this conversation's changes told apart. Reads only. */
	async commitPreview(
		sessionId: string,
		paths: string[],
		added?: string,
	): Promise<CommitPreviewView | null> {
		this.assertWorktreeMade(sessionId)
		const session = this.namzuConversation(sessionId, 'be committed')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsProjectCommit())
			return null
		if (!Array.isArray(paths) || paths.length > 5000) throw new Error('Invalid commit request.')
		this.assertCopy(session)
		const at =
			added === undefined ? undefined : await this.addedPlace(session.view.projectId, added)
		const client = project.client
		const result = await client.request(COMMIT_PREVIEW_METHOD, {
			sessionId: session.runtimeSessionId,
			paths: paths.filter((path) => typeof path === 'string'),
			others: true,
			...(at ? { folder: at.params.folder } : {}),
		})
		this.assertConversationAvailable(sessionId)
		if (project.client !== client) return null
		const preview = readCommitPreview(result) ?? null
		if (preview?.push && !client.supportsProjectPush()) {
			const { push: _push, ...rest } = preview
			return rest
		}
		return preview
	}
	private commits = 0
	/** A commit or push is being made: hooks may take minutes, and ending the engine would cut it. */
	get commitUnderWay(): boolean {
		return this.commits > 0
	}
	/** Commits the files the person confirmed. This never pushes and never skips a hook. */
	async commit(
		sessionId: string,
		request: CommitRequestView,
		added?: string,
	): Promise<CommitOutcomeView> {
		this.assertWorktreeMade(sessionId)
		const session = this.namzuConversation(sessionId, 'be committed')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted || project.view.palId)
			throw new ExpectedHostAnswer('Trust this folder to commit in it.')
		if (!project.client.supportsProjectCommit())
			throw new ExpectedHostAnswer('Update Namzu to a version that can commit from here.')
		if (
			!request ||
			typeof request.message !== 'string' ||
			!Array.isArray(request.paths) ||
			request.paths.length > 200 ||
			request.paths.some((path) => typeof path !== 'string') ||
			typeof request.fingerprints !== 'object' ||
			request.fingerprints === null ||
			(request.staged !== undefined && typeof request.staged !== 'string')
		)
			throw new Error('Invalid commit request.')
		const folder = this.assertCopy(session)?.folder ?? project.view.path
		const at =
			added === undefined ? undefined : await this.addedPlace(session.view.projectId, added)
		if ((await this.replyRunningIn(folder)) || (at && (await this.replyRunningIn(at.folder))))
			return {
				ok: false,
				reason: BUSY_FOLDER,
			}
		const instructions = this.options.commitInstructions?.().trim()
		this.commits += 1
		const result = await project.client
			.request(
				COMMIT_METHOD,
				{
					paths: request.paths,
					message: request.message,
					fingerprints: request.fingerprints,
					...(typeof request.head === 'string' ? { head: request.head } : {}),
					...(request.staged === undefined ? {} : { staged: request.staged }),
					...(instructions ? { instructions } : {}),
					sessionId: session.runtimeSessionId,
					...(at ? { folder: at.params.folder } : {}),
				},
				120_000,
			)
			.finally(() => {
				this.commits -= 1
			})
		const read = readCommitOutcome(result)
		if (!read) throw new Error('Namzu returned an unreadable answer to the commit.')
		// Said to every window: any of them may be showing this project's checks.
		if (read.ok) this.emit({ kind: 'project-committed', projectId: session.view.projectId })
		return read
	}
	/** The conversation a push or a pull request is asked for, and the engine that answers it. */
	private pushing(sessionId: string) {
		this.assertWorktreeMade(sessionId)
		const session = this.namzuConversation(sessionId, 'be pushed')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted || project.view.palId)
			throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsProjectPush())
			throw new ExpectedHostAnswer('Update Namzu to a version that can push from here.')
		// A conversation in its own worktree pushes its own branch.
		this.assertCopy(session)
		return { session, project, client: project.client }
	}
	/** Pushes the branch to where the window showed it goes, because the person pressed to. */
	async pushBranch(
		sessionId: string,
		target: PushTargetView,
		added?: string,
	): Promise<PushOutcomeView> {
		const { session, client } = this.pushing(sessionId)
		if (
			!target ||
			typeof target.from !== 'string' ||
			typeof target.remote !== 'string' ||
			typeof target.branch !== 'string'
		)
			throw new Error('Invalid push request.')
		const at =
			added === undefined ? undefined : await this.addedPlace(session.view.projectId, added)
		this.commits += 1
		const result = await client
			.request(
				PUSH_METHOD,
				{
					from: target.from,
					remote: target.remote,
					branch: target.branch,
					sessionId: session.runtimeSessionId,
					...(at ? { folder: at.params.folder } : {}),
				},
				PUSH_TIMEOUT_MS,
			)
			.finally(() => {
				this.commits -= 1
			})
		const read = readPushOutcome(result)
		if (!read) throw new Error('Namzu returned an unreadable answer to the push.')
		if (read.ok) this.emit({ kind: 'project-committed', projectId: session.view.projectId })
		return read
	}
	/** Where a pull request of the conversation's branch would go; reads only. */
	async pullRequestPreview(sessionId: string): Promise<PrPreviewView | null> {
		this.assertWorktreeMade(sessionId)
		const session = this.namzuConversation(sessionId, 'be pushed')
		const project = this.project(session.view.projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsProjectPush())
			return null
		this.assertCopy(session)
		const client = project.client
		const result = await client.request(
			PR_PREVIEW_METHOD,
			{ sessionId: session.runtimeSessionId },
			PR_PREVIEW_TIMEOUT_MS,
		)
		this.assertConversationAvailable(sessionId)
		if (project.client !== client) return null
		return readPrPreview(result) ?? null
	}
	/** Pushes what is left and opens the pull request the person asked for. */
	async createPullRequest(sessionId: string, request: PrRequestView): Promise<PrOutcomeView> {
		const { session, client } = this.pushing(sessionId)
		if (
			!request ||
			typeof request.from !== 'string' ||
			typeof request.remote !== 'string' ||
			typeof request.branch !== 'string' ||
			typeof request.base !== 'string' ||
			typeof request.repository !== 'string' ||
			typeof request.title !== 'string' ||
			request.title.length > PR_TITLE_MAX ||
			typeof request.body !== 'string' ||
			request.body.length > PR_BODY_MAX ||
			typeof request.draft !== 'boolean' ||
			typeof request.web !== 'boolean' ||
			typeof request.push !== 'boolean'
		)
			throw new Error('Invalid pull request request.')
		this.commits += 1
		const result = await client
			.request(
				PR_CREATE_METHOD,
				{
					from: request.from,
					remote: request.remote,
					branch: request.branch,
					base: request.base,
					repository: request.repository,
					title: request.title,
					body: request.body,
					draft: request.draft,
					web: request.web,
					push: request.push,
					sessionId: session.runtimeSessionId,
				},
				PUSH_TIMEOUT_MS + PR_CREATE_TIMEOUT_MS,
			)
			.finally(() => {
				this.commits -= 1
			})
		const read = readPrOutcome(result)
		if (!read) throw new Error('Namzu returned an unreadable answer to the pull request.')
		if (read.ok && read.url) this.options.pullRequests?.link(session.view.id, read.url)
		// The branch row asks again, so the new number shows without a reload.
		if (read.ok || read.pushed)
			this.emit({ kind: 'project-committed', projectId: session.view.projectId })
		return read
	}
	/** When a sleeping engine was last woken to look pull requests up. */
	private pullRequestWake = 0
	/**
	 * How linked pull requests stand, asked of an engine that is already up. With all of them asleep
	 * one is woken at most every ten minutes, so a merged request still shows on an idle app.
	 */
	async pullRequestStatuses(urls: string[]): Promise<PullRequestAnswer | undefined> {
		const ready = [...this.projects.values()].filter((project) => project.view.status === 'ready')
		let project = ready.find((item) => !item.client.isSleeping?.())
		if (!project) {
			if (Date.now() - this.pullRequestWake < 10 * 60_000) return undefined
			project = ready[0]
			if (!project) return undefined
			this.pullRequestWake = Date.now()
		}
		try {
			return readPullRequestAnswer(
				await project.client.request('namzu/pull-requests/status', { urls }, 60_000),
			)
		} catch {
			// An engine that cannot answer says nothing; the rows keep what they showed.
			return undefined
		}
	}
	async projectGit(projectId: string): Promise<ProjectGitView | null> {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsProjectGit())
			return null
		const client = project.client
		let result: unknown
		try {
			result = await client.request('namzu/project/git', params)
		} catch {
			// The row is informational; a failed read must not break the popover.
			return null
		}
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		if (!result || typeof result !== 'object') return null
		const { branch, subject } = result as {
			branch?: unknown
			subject?: unknown
		}
		const text = (value: unknown, maximum: number): string | null | undefined =>
			value === null
				? null
				: typeof value === 'string'
					? withoutControls(value).slice(0, maximum) || null
					: undefined
		const checkedBranch = text(branch, 255)
		const checkedSubject = text(subject, 500)
		if (checkedBranch === undefined || checkedSubject === undefined) return null
		return { branch: checkedBranch, subject: checkedSubject }
	}
	/** The branch's pull request through `gh`; every failure is silence, never an error to show. */
	/** The tool servers this project's engine knows, read-only; null where it cannot say. */
	async mcpServers(projectId: string): Promise<McpServersView | null> {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsMcpServers())
			return null
		const client = project.client
		let result: unknown
		try {
			result = await client.request('namzu/mcp/servers', params)
		} catch {
			return null
		}
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		const view = readMcpServers(result)
		if (!view) return view
		return {
			...view,
			...(client.supportsMcpActions() ? { actionsSupported: true } : {}),
			...(client.supportsMcpSwitch() ? { switchSupported: true } : {}),
			...(client.supportsConnectorTools() ? { toolsSupported: true } : {}),
		}
	}

	private connectorToolsClient(projectId: string) {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsConnectorTools())
			throw new ExpectedHostAnswer('This engine does not offer a connector’s tools here.')
		return { client: project.client, params }
	}

	/** One connector's tools and what the person chose; the engine starts the server to list them. */
	async connectorTools(projectId: string, raw: unknown): Promise<ConnectorToolsView> {
		const { client, params } = this.connectorToolsClient(projectId)
		const name = mcpServerActionName(raw)
		return readConnectorTools(await client.request('namzu/mcp/tools', { name, ...params }, 120_000))
	}

	async setConnectorToolChoice(
		projectId: string,
		raw: unknown,
		effect: unknown,
		tools: unknown,
	): Promise<void> {
		const { client, params } = this.connectorToolsClient(projectId)
		const name = mcpServerActionName(raw)
		const choice = connectorToolChoice(effect, tools)
		if (!choice) throw new ExpectedHostAnswer('Choose a tool and what it may do.')
		await client.request('namzu/mcp/tool-choice', {
			name,
			...choice,
			...params,
		})
	}

	async setConnectorSkills(projectId: string, raw: unknown, on: unknown): Promise<void> {
		const { client, params } = this.connectorToolsClient(projectId)
		const name = mcpServerActionName(raw)
		if (typeof on !== 'boolean') throw new ExpectedHostAnswer('Turn the skills on or off.')
		await client.request('namzu/mcp/skills', { name, on, ...params })
	}

	/**
	 * Saves one tool server's switch, through the project's engine or, without a trusted project,
	 * the person's own. Nothing is started or contacted; an open conversation takes it up at its
	 * next message.
	 */
	async setMcpServerEnabled(
		projectId: unknown,
		name: unknown,
		origin: unknown,
		enabled: unknown,
		own?: unknown,
	): Promise<void> {
		if (typeof enabled !== 'boolean' || !MCP_ORIGINS.includes(origin as string))
			throw new ExpectedHostAnswer('Choose the connector to turn on or off.')
		const server = mcpServerActionName(name)
		const project = typeof projectId === 'string' ? this.projectOf(projectId) : undefined
		const usable = project?.view.trusted && !project.view.palId ? project : undefined
		// A worktree conversation's list is read from its worktree, so its switch is set there.
		const scope = usable && typeof projectId === 'string' ? this.place(projectId).params : {}
		const client = usable ? usable.client : await this.registry(false)
		if (!client.supportsMcpSwitch())
			throw new ExpectedHostAnswer('Update Namzu to a version that can turn connectors off.')
		await client.request('namzu/mcp/set-enabled', {
			name: server,
			origin,
			enabled,
			...(own === true ? { own: true } : {}),
			...scope,
		})
	}

	private mcpActionClient(projectId: string) {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsMcpActions())
			throw new ExpectedHostAnswer('This engine does not offer connector actions here.')
		return { client: project.client, params }
	}

	async startMcpSignIn(projectId: string, raw: unknown, open: (url: string) => Promise<void>) {
		const { client, params } = this.mcpActionClient(projectId)
		const name = mcpServerActionName(raw)
		const { attemptId, expiresAt } = await this.signInAttempts.start(
			JSON.stringify(['mcp', projectId, name]),
			{
				start: () => client.request('namzu/mcp/login', { name, ...params }, 25_000),
				status: (attemptId) => client.request('namzu/mcp/login/status', { attemptId }),
				cancel: (attemptId) => client.request('namzu/mcp/login/cancel', { attemptId }, 5_000),
				browserRequired: true,
			},
			open,
		)
		return { attemptId, expiresAt }
	}

	async mcpServerAction(projectId: string, raw: unknown, action: unknown) {
		const { client, params } = this.mcpActionClient(projectId)
		if (action !== 'test' && action !== 'logout')
			throw new ExpectedHostAnswer('Choose a connector action.')
		const result = await client.request(
			`namzu/mcp/${action}`,
			{ name: mcpServerActionName(raw), ...params },
			120_000,
		)
		const view = await this.mcpServers(projectId)
		const tested = action === 'test' ? readTestOutcome(result) : undefined
		// What the test found is said also where the list could not be read again.
		return tested ? { ...(view ?? { servers: [] }), tested } : view
	}
	/**
	 * What runs by itself in the project's folder, from the engine that serves it, or in the person's
	 * own settings when no project is given (or the project is a Pal's). Read-only: the engine reads
	 * files and runs nothing. Null where the engine does not know the question.
	 */
	/**
	 * One call of the engine's extensions group on behalf of the Extensions page. The person's own
	 * engine answers (the one that is not tied to a project), only the methods of the page go through,
	 * and an engine that does not offer the group is answered with null rather than an error.
	 */
	async extensions(method: unknown, params?: unknown): Promise<unknown> {
		if (
			typeof method !== 'string' ||
			(!EXTENSION_BRIDGE_METHODS.includes(method) && method !== 'namzu/extensions/add')
		)
			throw new Error('That is not an extensions method.')
		if (
			params !== undefined &&
			(typeof params !== 'object' || params === null || Array.isArray(params))
		)
			throw new Error('Invalid extensions parameters.')
		const client = await this.registry(false)
		if (!client.supportsExtensions()) return null
		return client.request(method, (params ?? {}) as Record<string, unknown>)
	}
	/**
	 * The three engine methods an extension's page is served by: what to draw, a declared query, a declared
	 * action. They are not part of the Extensions page's own list: only the page host in the main process
	 * calls them, on behalf of one page, after the bridge gate has allowed the call.
	 */
	async extensionsForPages(method: unknown, params: unknown): Promise<unknown> {
		if (
			method !== 'namzu/extensions/ui' &&
			method !== 'namzu/extensions/query' &&
			method !== 'namzu/extensions/action'
		)
			throw new Error('That is not an extension page method.')
		if (typeof params !== 'object' || params === null || Array.isArray(params))
			throw new Error('Invalid extension page parameters.')
		const client = await this.registry(false)
		if (!client.supportsExtensions()) return null
		return client.request(method, params as Record<string, unknown>)
	}
	/**
	 * The Scheduled screen's reads. Jobs belong to the person's Namzu home, not to a project, so the
	 * engine that answers is the person's own. Each is a plain read, and the only thing a
	 * request carries is a job id that matched the pattern here
	 * before it was sent. Null where the engine predates the reads.
	 */
	private async scheduleClient(): Promise<RuntimeClient | null> {
		const client = await this.registry(false)
		return client.supportsScheduleView() ? client : null
	}
	async scheduleJobs(): Promise<ScheduleJobsView | null> {
		const client = await this.scheduleClient()
		if (!client) return null
		let reply: unknown
		try {
			reply = await client.request(SCHEDULE_METHODS.jobs, {})
		} catch (error) {
			// Signed out: no jobs to list yet, which the page already shows as an empty schedule.
			if (isSignedOutRefusal(error, 'schedule')) return { v: 1, jobs: [], problems: [] }
			throw error
		}
		const answer = readScheduleJobs(reply)
		if (!answer)
			throw new Error('Namzu answered the scheduled jobs question in a way this app cannot read.')
		// The app's own name for a conversation can differ from the engine's; the screen matches by its own.
		// One whose project is not connected yet is known from what was saved of it.
		const shown = (id: string): string =>
			(
				[...this.conversations.values()].find((session) => session.runtimeSessionId === id) ??
				this.savedDesktop?.conversations.find((item) => item.runtimeSessionId === id)
			)?.view.id ?? id
		const jobs = answer.jobs.map((job) => ({
			...job,
			...(job.conversation ? { conversation: shown(job.conversation) } : {}),
			...(job.activeRun?.inConversation && job.activeRun.sessionId
				? { activeRun: { ...job.activeRun, sessionId: shown(job.activeRun.sessionId) } }
				: {}),
			...(job.lastRun?.inConversation && job.lastRun.sessionId
				? { lastRun: { ...job.lastRun, sessionId: shown(job.lastRun.sessionId) } }
				: {}),
		}))
		return { ...answer, jobs }
	}
	/** Why turning background runs on at the person's answer failed, until it succeeds. */
	private backgroundRunsProblem: string | undefined
	async scheduleJob(id: unknown): Promise<ScheduleJobAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		const client = await this.scheduleClient()
		if (!client) return null
		const answer = readScheduleJob(await client.request(SCHEDULE_METHODS.job, { id }))
		if (!answer || answer.job.id !== id)
			throw new Error('Namzu answered the scheduled job question in a way this app cannot read.')
		return answer
	}
	async scheduleHistory(id: unknown, limit?: unknown): Promise<ScheduleHistoryAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (limit !== undefined && !isScheduleHistoryLimit(limit)) throw new Error('Invalid limit.')
		const client = await this.scheduleClient()
		if (!client) return null
		const answer = readScheduleHistory(
			await client.request(SCHEDULE_METHODS.history, limit === undefined ? { id } : { id, limit }),
		)
		if (!answer || answer.jobId !== id)
			throw new Error(
				'Namzu answered the scheduled history question in a way this app cannot read.',
			)
		return answer
	}
	async scheduleService(): Promise<ScheduleServiceAnswer | null> {
		const client = await this.scheduleClient()
		if (!client) return null
		const answer = readScheduleService(await client.request(SCHEDULE_METHODS.service, {}))
		if (!answer)
			throw new Error('Namzu answered the schedule service question in a way this app cannot read.')
		if (answer.status !== 'not-installed') this.backgroundRunsProblem = undefined
		if (this.backgroundRunsProblem) return { ...answer, problem: this.backgroundRunsProblem }
		// Nothing is installed by itself: the window asks, once, when a task first needs it.
		const preference = this.options.scheduleBackground
		const ask =
			preference?.wanted() &&
			!preference.asked() &&
			client.supportsScheduleServiceSwitch() &&
			!answer.installed &&
			answer.status === 'not-installed'
		return ask ? { ...answer, ask: true } : answer
	}
	/**
	 * One action on one job: pause, resume, run now or delete. The name is checked against the four, the
	 * id against the UUID rule, and the engine checks the job exists and the rules that belong to it (a
	 * job nobody confirmed cannot be resumed or run). A refusal comes back as an answer with `ok: false`
	 * and a line the person can read; only a request that was never valid throws. Null where the engine
	 * predates the actions.
	 */
	async scheduleAction(action: unknown, id: unknown): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleActionName(action)) throw new Error('Invalid schedule action.')
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		const client = await this.registry(false)
		if (!client.supportsScheduleActions()) return null
		const answer = readScheduleAction(
			action === 'discard'
				? await client.request(SCHEDULE_ACTION_METHODS.delete, { id, unconfirmed: true })
				: await client.request(SCHEDULE_ACTION_METHODS[action], { id }),
		)
		if (!answer)
			throw new Error('Namzu answered the scheduled job action in a way this app cannot read.')
		return answer
	}
	/** Turns the optional schedule service on or off. Only a boolean is sent; the engine does the work and answers in one line. */
	async scheduleServiceSet(
		enabled: unknown,
		repair?: unknown,
	): Promise<ScheduleActionAnswer | null> {
		if (typeof enabled !== 'boolean') throw new Error('Invalid schedule service request.')
		if (repair !== undefined && (typeof repair !== 'boolean' || (repair && !enabled)))
			throw new Error('Invalid schedule service request.')
		const client = await this.registry(false)
		if (!client.supportsScheduleServiceSwitch()) return null
		const answer = readScheduleAction(
			await client.request(SCHEDULE_SERVICE_SET_METHOD, repair ? { enabled, repair } : { enabled }),
		)
		if (!answer)
			throw new Error('Namzu answered the schedule service switch in a way this app cannot read.')
		// What the person chose stays chosen: off is not turned on again by the next new task.
		if (answer.ok && !repair) this.options.scheduleBackground?.remember(enabled)
		if (answer.ok) this.backgroundRunsProblem = undefined
		return answer
	}
	/** The "Set up manually" form. The request is checked here and again by the engine, which builds the task by the same rules as the terminal's `schedule add` and leaves it waiting for confirmation. */
	async scheduleCreate(request: unknown): Promise<ScheduleCreateAnswer | null> {
		if (!isScheduleCreateRequest(request)) throw new Error('Invalid schedule request.')
		const client = await this.registry(false)
		if (!client.supportsScheduleCreate()) return null
		const answer = readScheduleCreate(await client.request(SCHEDULE_CREATE_METHOD, { ...request }))
		if (!answer) throw new Error('Namzu answered the new task in a way this app cannot read.')
		return answer
	}
	/**
	 * The person's answer to "also run tasks while Namzu is closed?". The answer is kept either way,
	 * so it is asked once; only a yes installs the background service.
	 */
	async scheduleBackgroundAnswer(run: unknown): Promise<ScheduleActionAnswer | null> {
		if (typeof run !== 'boolean') throw new Error('Invalid answer.')
		const preference = this.options.scheduleBackground
		preference?.remember(run)
		if (!run) return { v: 1, ok: true, message: 'Tasks run while Namzu is open.' }
		const answer = await this.scheduleServiceSet(true).catch(() => ({
			v: 1 as const,
			ok: false,
			message: BACKGROUND_RUNS_FAILED,
		}))
		if (answer && !answer.ok) this.backgroundRunsProblem = answer.message
		return answer
	}
	/** What a held or unconfirmed task will run, as the engine words it, with the token that confirms exactly that. */
	async scheduleConfirmReview(id: unknown): Promise<ScheduleConfirmReviewAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		const client = await this.registry(false)
		if (!client.supportsScheduleConfirm()) return null
		const answer = readScheduleConfirmReview(
			await client.request(SCHEDULE_CONFIRM_REVIEW_METHOD, { id }),
		)
		if (!answer) throw new Error('Namzu answered the task review in a way this app cannot read.')
		return answer
	}
	/** Confirms one task. Reached only from the person's click on the review dialog's Confirm button. */
	async scheduleConfirm(id: unknown, token: unknown): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))
			throw new Error('Invalid confirmation.')
		const client = await this.registry(false)
		if (!client.supportsScheduleConfirm()) return null
		const answer = readScheduleAction(await client.request(SCHEDULE_CONFIRM_METHOD, { id, token }))
		if (!answer) throw new Error('Namzu answered the confirmation in a way this app cannot read.')
		return answer
	}
	/** What changing a task would confirm, as the engine words it. Nothing is written. */
	async scheduleEditReview(id: unknown, source: unknown): Promise<ScheduleEditReviewAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (!isScheduleEditSource(source)) throw new Error('Invalid change.')
		const client = await this.registry(false)
		if (!client.supportsScheduleEdit()) return null
		const answer = readScheduleEditReview(
			await client.request(SCHEDULE_EDIT_REVIEW_METHOD, { id, ...source }),
		)
		if (!answer) throw new Error('Namzu answered the change review in a way this app cannot read.')
		return answer
	}
	/** Saves a reviewed change. Reached only from the person's click on the review's Save button. */
	async scheduleEditSave(
		id: unknown,
		source: unknown,
		token: unknown,
		at: unknown,
	): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (
			!isScheduleEditSource(source) ||
			typeof token !== 'string' ||
			!/^[0-9a-f]{64}$/.test(token) ||
			typeof at !== 'string' ||
			at.length > 40
		)
			throw new Error('Invalid change.')
		const client = await this.registry(false)
		if (!client.supportsScheduleEdit()) return null
		const answer = readScheduleAction(
			await client.request(SCHEDULE_EDIT_SAVE_METHOD, { id, ...source, token, at }),
		)
		if (!answer) throw new Error('Namzu answered the change in a way this app cannot read.')
		return answer
	}
	/** Discards a suggested or waiting change; the task itself is not touched. */
	async scheduleEditDrop(id: unknown, source: unknown): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (!isScheduleEditSource(source) || 'changes' in source) throw new Error('Invalid change.')
		const client = await this.registry(false)
		if (!client.supportsScheduleEdit()) return null
		const answer = readScheduleAction(
			await client.request(SCHEDULE_EDIT_DROP_METHOD, { id, ...source }),
		)
		if (!answer) throw new Error('Namzu answered the change in a way this app cannot read.')
		return answer
	}
	/** What a waiting scheduled run asks. Null where the engine cannot answer one. */
	async scheduleAsk(id: unknown): Promise<ScheduleAskAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		const client = await this.registry(false)
		if (!client.supportsScheduleAsk()) return null
		const answer = readScheduleAsk(await client.request(SCHEDULE_ASK_METHOD, { id }))
		if (!answer)
			throw new Error('Namzu answered the waiting run question in a way this app cannot read.')
		return answer
	}
	/**
	 * The results scheduled tasks posted to a conversation. Null where the engine cannot say, and for
	 * a conversation that is not Namzu's own, which no task reports to.
	 */
	async scheduleResults(sessionId: unknown): Promise<ScheduleResultsAnswer | null> {
		if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		const session = this.conversations.get(sessionId)
		if (session?.view.palId || (session?.view.harness && session.view.harness !== 'namzu'))
			return null
		const client = await this.registry(false)
		if (!client.supportsScheduleResults()) return null
		const answer = readScheduleResults(
			await client.request(SCHEDULE_RESULTS_METHOD, {
				sessionId: session?.runtimeSessionId ?? sessionId,
			}),
		)
		if (!answer)
			throw new Error('Namzu answered the scheduled results in a way this app cannot read.')
		return answer
	}
	/** The person's answer to a waiting run. Reached only from a click on its card. */
	async scheduleAnswer(
		id: unknown,
		token: unknown,
		answer: unknown,
		feedback?: unknown,
		later?: unknown,
	): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (
			typeof token !== 'string' ||
			!/^[0-9a-f]{64}$/.test(token) ||
			!isScheduleAnswer(answer) ||
			(feedback !== undefined && typeof feedback !== 'string') ||
			(later !== undefined &&
				(typeof later !== 'string' || !/^[0-9a-f]{64}$/.test(later) || answer !== 'approve'))
		)
			throw new Error('Invalid answer.')
		if (typeof feedback === 'string' && feedback.length > SCHEDULE_FEEDBACK_MAX)
			return {
				v: 1,
				ok: false,
				message: `Keep the note under ${SCHEDULE_FEEDBACK_MAX.toLocaleString('en-US')} characters.`,
			}
		const client = await this.registry(false)
		if (!client.supportsScheduleAsk()) return null
		const reply = readScheduleAction(
			await client.request(SCHEDULE_ANSWER_METHOD, {
				id,
				token,
				answer,
				...(feedback ? { feedback } : {}),
				...(later ? { later } : {}),
			}),
		)
		if (!reply) throw new Error('Namzu answered in a way this app cannot read.')
		return reply
	}
	async scheduleForget(id: unknown, key: unknown): Promise<ScheduleActionAnswer | null> {
		if (!isScheduleJobId(id)) throw new Error('Invalid job id.')
		if (typeof key !== 'string' || !/^[0-9a-f]{16}$/.test(key)) throw new Error('Invalid rule.')
		const client = await this.registry(false)
		if (!client.supportsScheduleAllowed()) return null
		const reply = readScheduleAction(await client.request(SCHEDULE_FORGET_METHOD, { id, key }))
		if (!reply) throw new Error('Namzu answered in a way this app cannot read.')
		return reply
	}
	async hooksView(projectId?: unknown): Promise<HooksView | null> {
		let client: RuntimeClient
		let own = true
		const at = projectId === undefined || projectId === null ? undefined : this.place(projectId)
		const project = at?.project
		if (project && !project.view.palId) {
			client = project.client
			own = false
		} else client = await this.registry(false)
		if (!client.supportsHooksView()) return null
		const result = await client.request('namzu/hooks/list', own ? {} : (at?.params ?? {}))
		if (project && !project.view.palId && this.projects.get(project.view.id) !== project)
			return null
		const report = readHooksReport(result)
		if (!report) throw new Error('Namzu answered the hooks question in a way this app cannot read.')
		return { report, own, ...(!own && client.supportsHooksAnswer() ? { answers: true } : {}) }
	}
	/**
	 * The person's answer for one hook or tool server of a project's own files, as the list showed
	 * it: it holds for that fingerprint only, so an entry changed since stays waiting.
	 */
	async hooksAnswer(projectId: unknown, answer: unknown, entry: unknown): Promise<void> {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsHooksAnswer())
			throw new ExpectedHostAnswer('This project’s hooks cannot be approved from here.')
		const { key, fingerprint } = (entry ?? {}) as { key?: unknown; fingerprint?: unknown }
		if (
			(answer !== 'run' && answer !== 'off') ||
			typeof key !== 'string' ||
			typeof fingerprint !== 'string'
		)
			throw new Error('Invalid hooks answer.')
		await project.client.request('namzu/hooks/answer', {
			answer,
			confirmed: true,
			entries: [{ key, fingerprint }],
			...params,
		})
	}
	/**
	 * Approves waiting servers exactly as they were listed (name and fingerprint travel together, so
	 * an entry that changed since stays waiting), then returns the list as it stands.
	 */
	async approveMcpServers(projectId: string, servers: unknown): Promise<McpServersView | null> {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsMcpServers())
			throw new ExpectedHostAnswer('This project’s connectors cannot be approved from here.')
		if (!Array.isArray(servers) || servers.length === 0 || servers.length > 64)
			throw new Error('Choose the connectors to approve.')
		const shown = servers.map((item) => {
			const { name, fingerprint } = (item ?? {}) as Record<string, unknown>
			if (
				typeof name !== 'string' ||
				!name ||
				name.length > 64 ||
				typeof fingerprint !== 'string' ||
				!fingerprint ||
				fingerprint.length > 128
			)
				throw new Error('Choose the connectors to approve.')
			return { name, fingerprint }
		})
		const client = project.client
		await client.request('namzu/mcp/approve', { servers: shown, ...params })
		return this.mcpServers(projectId)
	}
	/** What each window asked to search for last. */
	private readonly latestSearch = new Map<string, symbol>()
	/** Engines a search of an older engine holds now, across every search, and who waits for one. */
	private searchEngines = 0
	private readonly searchWaiting: (() => void)[] = []
	private async searchTurn(work: () => Promise<void>): Promise<void> {
		while (this.searchEngines >= SEARCH_ENGINES_AT_ONCE)
			await new Promise<void>((resolve) => this.searchWaiting.push(resolve))
		this.searchEngines += 1
		try {
			await work()
		} finally {
			this.searchEngines -= 1
			this.searchWaiting.shift()?.()
		}
	}
	/**
	 * Conversations whose replies or tool output contain `query`, from every ready project the engine
	 * can search. The text and the excerpts only pass through; nothing here records them.
	 */
	async searchConversations(query: unknown, by = ''): Promise<ConversationSearchHit[]> {
		if (typeof query !== 'string') throw new Error('Search for some text.')
		// The window that asks again no longer reads the answer to what it asked before.
		const asking = Symbol('search')
		this.latestSearch.set(by, asking)
		const text = query.trim()
		if (text.length < 2 || text.length > 200) return []
		const searchable = [...this.projects.values()].filter(
			(project) => project.view.trusted && !project.view.palId,
		)
		// A search starts no engine that sleeps: one that is up reads those folders from disk.
		const elsewhere = await this.searchFolders(
			searchable.filter((project) => project.client.isSleeping?.()),
			text,
			() => this.latestSearch.get(by) !== asking,
		)
		const searched = searchable.filter(
			(project) =>
				!elsewhere.asked.has(project.view.id) &&
				project.view.status === 'ready' &&
				project.client.supportsConversationSearch(),
		)
		const found = await Promise.allSettled(
			searched.map(async (project) => {
				const client = project.client
				const assertCurrent = this.metadataRead(project)
				const result = await client.request('namzu/conversations/search', {
					query: text,
					limit: CONVERSATION_SEARCH_LIMIT,
					...(client.supportsArchiveManagement() ? { archived: 'both' } : {}),
				})
				assertCurrent()
				if (project.client !== client || !project.view.trusted) return []
				return readSearchHits(result, project.view.id)
			}),
		)
		const hits = found
			.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value : []))
			.concat(elsewhere.hits)
			.filter((hit) => this.removedConversations.get(hit.conversationId) !== false)
			.slice(0, CONVERSATION_SEARCH_LIMIT * 2)
		for (const hit of hits) {
			if (!hit.projectId) continue
			if (hit.archived) this.archivedOwners.set(hit.conversationId, hit.projectId)
			else {
				this.recentSearchRows.set(hit.conversationId, {
					id: hit.conversationId,
					projectId: hit.projectId,
					title: hit.title ?? 'Conversation',
					updatedAt: hit.updatedAt ?? '',
				})
			}
		}
		while (this.recentSearchRows.size > 100)
			this.recentSearchRows.delete(this.recentSearchRows.keys().next().value as string)
		// A project whose search failed is named, so the box does not claim there is no match.
		const failed = searchable
			.filter((project) => {
				if (elsewhere.asked.has(project.view.id)) return elsewhere.failed.has(project.view.id)
				const index = searched.indexOf(project)
				return index < 0 ? project.view.status !== 'ready' : found[index]?.status === 'rejected'
			})
			.map(
				(project): ConversationSearchHit => ({
					projectId: project.view.id,
					conversationId: '',
					excerpt: '',
					failed: true,
				}),
			)
		return [...hits, ...failed]
	}
	/**
	 * The day each chat listed without an engine was last used, read by one engine that is up. An app
	 * from before this kept only the day a chat was made in what it saved.
	 */
	async refreshDormantDates(): Promise<void> {
		const dormant = [...this.projects.values()].filter(
			(project) => project.view.trusted && project.client.isDormant?.(),
		)
		if (!dormant.length || this.closing) return
		const reader = await this.folderReader()
		if (!reader?.supportsFolderDates?.()) return
		const byPath = new Map(dormant.map((project) => [project.view.path, project]))
		const result = (await reader.request(
			'namzu/folders/dates',
			{ folders: [...byPath.keys()] },
			60_000,
		)) as {
			folders?: { folder?: unknown; rows?: { id?: unknown; updatedAt?: unknown }[] }[]
		} | null
		let changed = false
		for (const group of result?.folders ?? []) {
			const project = byPath.get(String(group?.folder))
			if (!project || this.projects.get(project.view.id) !== project) continue
			for (const row of group.rows ?? []) {
				const session = this.runtimeSession(project, String(row?.id))
				const at = row?.updatedAt
				if (!session || typeof at !== 'string' || !(at > session.view.updatedAt)) continue
				session.view.updatedAt = at
				const listed = project.conversationCatalogue?.get(session.view.id)
				if (listed) listed.updatedAt = at
				changed = true
				// The window holds the list it drew already: each row that moved is told to it.
				this.emit({
					kind: 'conversation-updated',
					sessionId: session.view.id,
					view: this.displayConversation(session.view),
				})
			}
		}
		if (changed) this.persistDesktopSoon()
	}
	/** The last list the Library was given: only a file or conversation it named is opened from it. */
	private libraryRows: readonly LibraryFileView[] = []
	/**
	 * The files conversations of every trusted project produced, read by one engine that is up from
	 * the receipts their logs keep. Starts no engine that sleeps.
	 */
	async libraryFiles(): Promise<LibraryView> {
		const projects = [...this.projects.values()]
			.map(({ view }) => view)
			.filter((view) => view.trusted && !view.palId)
		const reader = await this.folderReader()
		if (!reader?.supportsLibraryFiles?.())
			throw new ExpectedHostAnswer(
				'Update Namzu to a version that lists the files your conversations made.',
			)
		const answer = await reader.request(
			LIBRARY_FILES_METHOD,
			{ folders: [...new Set(projects.map((view) => view.path))] },
			60_000,
		)
		const view = libraryView(
			answer,
			projects.map((item) => ({
				id: item.id,
				path: item.path,
				name: item.name,
				...(item.isChat ? { chat: true } : {}),
			})),
			{
				listedId: (projectId, engineId) => {
					const project = this.projects.get(projectId)
					return (project && this.runtimeSession(project, engineId)?.view.id) || engineId
				},
				removed: (sessionId) => this.removedConversations.get(sessionId),
				owner: (sessionId) => this.conversations.get(sessionId)?.view.projectId,
			},
		)
		this.libraryRows = view.files
		return view
	}
	/** The conversation a listed file came from, made known so that it can be opened. */
	libraryConversation(sessionId: unknown): LibraryOpenedConversation {
		const row = this.libraryRows.find((item) => item.sessionId === sessionId)
		const project = row && this.projects.get(row.projectId)
		if (!row || !project) return { kind: 'not-found' }
		const open = this.conversations.get(row.sessionId)?.view
		const found = {
			sessionId: row.sessionId,
			projectId: row.projectId,
			title: open?.title ?? row.title,
			updatedAt: open?.updatedAt ?? row.at,
		}
		if (row.archived) {
			this.archivedOwners.set(row.sessionId, row.projectId)
			return { kind: 'archived', ...found }
		}
		if (!open)
			this.recentSearchRows.set(row.sessionId, {
				id: row.sessionId,
				projectId: row.projectId,
				title: row.title,
				updatedAt: row.at,
			})
		return { kind: 'conversation', ...found }
	}
	/**
	 * Opens a listed file: a page, document, picture, sheet or slides in the system's program, any
	 * other file in its folder, so nothing that could run is started.
	 */
	async openLibraryFile(path: unknown): Promise<{ missing: boolean }> {
		if (!this.openIn) throw new ExpectedHostAnswer('Opening files is not available here.')
		const row = this.libraryRows.find((item) => item.path === path)
		if (!row) throw new Error('That file is not in the list.')
		let real: string
		try {
			real = await realpath(row.path)
			if (!(await stat(real)).isFile()) return { missing: true }
		} catch {
			return { missing: true }
		}
		if (row.real !== undefined && row.real !== real) return { missing: true }
		// The kind is read from the file the path really leads to.
		await this.openIn.open(real, 'file', mayOpenWithSystem(real) ? 'system' : 'file-manager')
		return { missing: false }
	}
	/** An engine that is up and reads any folder's saved chats; the app-wide one when none is awake. */
	private async folderReader(): Promise<RuntimeClient | undefined> {
		for (const { view, client } of this.projects.values())
			if (view.status === 'ready' && !client.isSleeping?.() && client.supportsSavedFolders?.())
				return client
		const host = await this.startRegistry().catch(() => undefined)
		return host?.supportsSavedFolders?.() ? host : undefined
	}
	/**
	 * Searches the chats listed without an engine. `asked` names those answered for here; an engine
	 * too old to read other folders starts theirs instead, and they are searched like the rest.
	 */
	private async searchFolders(
		projects: Project[],
		query: string,
		superseded: () => boolean,
	): Promise<{ asked: Set<string>; failed: Set<string>; hits: ConversationSearchHit[] }> {
		const nothing = { asked: new Set<string>(), failed: new Set<string>(), hits: [] }
		if (!projects.length) return nothing
		const reader = await this.folderReader()
		if (!reader) return this.searchInTurns(projects, query, superseded)
		const byPath = new Map(projects.map((project) => [project.view.path, project.view.id]))
		const asked = new Set(byPath.values())
		try {
			const result = (await reader.request(
				'namzu/folders/search',
				{ query, limit: CONVERSATION_SEARCH_LIMIT, archived: 'both', folders: [...byPath.keys()] },
				60_000,
			)) as { folders?: { folder?: unknown; hits?: unknown }[]; failed?: unknown[] } | null
			return {
				asked,
				failed: new Set((result?.failed ?? []).flatMap((path) => byPath.get(String(path)) ?? [])),
				hits: (result?.folders ?? []).flatMap((group) => {
					const projectId = byPath.get(String(group?.folder))
					return projectId ? readSearchHits(group, projectId) : []
				}),
			}
		} catch {
			return { asked, failed: asked, hits: [] }
		}
	}
	/**
	 * For an engine that reads only its own folder: a few are started at a time, searched and put
	 * back to sleep, so a search never has one running for every chat at once.
	 */
	private async searchInTurns(
		projects: Project[],
		query: string,
		superseded: () => boolean,
	): Promise<{ asked: Set<string>; failed: Set<string>; hits: ConversationSearchHit[] }> {
		const asked = new Set<string>()
		const failed = new Set<string>()
		const hits: ConversationSearchHit[] = []
		await Promise.all(
			projects.map(({ view, client }) => {
				// Named as asked at once: a search that no longer matters starts nothing for it.
				asked.add(view.id)
				return this.searchTurn(async () => {
					if (this.closing || superseded()) return
					try {
						await this.awaken([view.id])
						if (view.status !== 'ready') failed.add(view.id)
						else if (client.supportsConversationSearch()) {
							const result = await client.request('namzu/conversations/search', {
								query,
								limit: CONVERSATION_SEARCH_LIMIT,
								...(client.supportsArchiveManagement() ? { archived: 'both' } : {}),
							})
							hits.push(...readSearchHits(result, view.id))
						}
					} catch {
						failed.add(view.id)
					} finally {
						// Refused while anything is at work in it.
						await this.sleepProject(view.id, 'restored').catch(() => false)
					}
				})
			}),
		)
		return { asked, failed, hits }
	}
	async projectPr(projectId: string): Promise<ProjectBranchView | null> {
		const { project, folder, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId || !project.client.supportsProjectPr())
			return null
		const client = project.client
		// A look on a timer is no reason to start a sleeping engine again: the last answer stands.
		const answers = this.branchAnswers.get(client) ?? new Map<string, ProjectBranchView>()
		this.branchAnswers.set(client, answers)
		const kept = answers.get(folder)
		if (client.isSleeping?.()) return kept ? { ...kept, unread: true } : null
		let result: unknown
		try {
			result = await client.request('namzu/project/pr', params)
		} catch {
			return null
		}
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		const found = readBranchPr(result)
		if (found) answers.set(folder, found)
		else answers.delete(folder)
		return found
	}
	/**
	 * The failing checks and unresolved review comments of the branch's pull request; `number` asks
	 * about one pull request, whatever is checked out.
	 */
	async projectPrReview(projectId: string, number?: number): Promise<PrReviewView> {
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId)
			throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsProjectPrReview())
			throw new ExpectedHostAnswer('Update Namzu to a version that can read the pull request.')
		const view = readPrReview(
			await project.client.request(
				PR_REVIEW_METHOD,
				number === undefined ? params : { ...params, number },
				PR_REVIEW_TIMEOUT_MS,
			),
		)
		if (!view) throw new Error('Namzu returned an unreadable pull request.')
		return view
	}
	/**
	 * Whether a message of the watch has to wait: a reply runs or goes on in a worktree, the
	 * conversation is being summarised, a card waits, or a reply stopped part way that sending anything
	 * would close for good. That choice stays the person's.
	 */
	async watchBusy(sessionId: string): Promise<boolean> {
		const session = this.session(sessionId)
		if (
			session.running ||
			session.admitting ||
			session.carriesIntoWorktree ||
			this.summarising.has(sessionId) ||
			session.queue.some(willRun) ||
			session.permissions.size
		)
			return true
		return Boolean((await this.refreshRetry(session)).closable)
	}
	/** The folder a conversation works in now, by the id the window names it with. */
	workPlaceId(sessionId: string): string {
		const session = this.session(sessionId)
		return this.checkouts.get(session.view.id)
			? conversationFilesId(session.view.id)
			: session.view.projectId
	}
	/** A message of the watch the person turned on, under the permission mode this conversation has. */
	async sendWatched(
		sessionId: string,
		message: string,
		pasted: { start: number; end: number }[],
		notice: MessageNotice,
	): Promise<void> {
		const session = this.session(sessionId)
		const last = session.lastSendOptions
		const mode = session.draftSettings?.options?.permissionMode ?? last?.permissionMode
		await this.send(
			sessionId,
			message,
			{
				...(last?.effort !== undefined ? { effort: last.effort } : {}),
				...(last?.speed !== undefined ? { speed: last.speed } : {}),
				...(mode !== undefined ? { permissionMode: mode } : {}),
				// What GitHub says is other people's words, never the person's.
				pasted,
			},
			undefined,
			notice,
		)
	}
	/** One press on the branch's pull request. The window names what it showed; the host checks it. */
	async projectPrAction(projectId: string, asked: unknown): Promise<PrActionResult> {
		const request = readPrAction(asked)
		if (!request) throw new Error('Invalid pull request action.')
		const { project, params } = this.place(projectId)
		if (!project.view.trusted || project.view.palId)
			throw new ExpectedHostAnswer('Trust this folder first.')
		if (!project.client.supportsProjectPrAction())
			throw new ExpectedHostAnswer('Update Namzu to a version that can change the pull request.')
		const result = readPrActionResult(
			await project.client.request(
				PR_ACTION_METHOD,
				{ ...params, ...request },
				PR_ACTION_TIMEOUT_MS,
			),
		)
		if (!result) throw new Error('Namzu returned an unreadable answer.')
		return result
	}
	/** What each engine last said of the branch and pull request of each folder it works in. */
	private readonly branchAnswers = new WeakMap<object, Map<string, ProjectBranchView>>()
	private branchProject(projectId: string) {
		const at = this.place(projectId)
		const { project } = at
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (project.view.isChat || project.view.palId)
			throw new ExpectedHostAnswer('Branches are only available in a project folder.')
		if (!project.client.supportsProjectBranches())
			throw new ExpectedHostAnswer('Update Namzu to a version that can switch branches.')
		return at
	}
	/** The local branches; null where the folder is not a repository. */
	async projectBranches(projectId: string): Promise<ProjectBranchesView | null> {
		const { project, params } = this.branchProject(projectId)
		const result = await project.client.request(BRANCHES_METHOD, params)
		if (result === null) return null
		const view = readProjectBranches(result)
		if (!view) throw new Error('Namzu returned an invalid list of branches.')
		return view
	}
	/**
	 * Whether a new conversation can be given a worktree. Asked each time one is shown, so it costs
	 * one `git` call where the engine can answer it alone; the branches are read when their menu opens.
	 */
	async projectWorktreeBase(projectId: string): Promise<WorktreeBaseView | null> {
		const { project, params } = this.branchProject(projectId)
		if (!project.client.supportsProjectWorktreeBase()) return this.projectBranches(projectId)
		const view = readWorktreeBase(await project.client.request(WORKTREE_BASE_METHOD, params))
		if (view === undefined) throw new Error('Namzu returned an invalid answer about worktrees.')
		return view
	}
	/** Switches or creates a branch, from the state the person was shown and never under a reply. */
	async projectSwitchBranch(projectId: string, request: unknown): Promise<BranchSwitchOutcomeView> {
		const { project, folder, params } = this.branchProject(projectId)
		const { branch, create, from } = (request ?? {}) as Record<string, unknown>
		if (typeof branch !== 'string' || typeof create !== 'boolean' || !from)
			throw new Error('Invalid switch request.')
		if (await this.replyRunningIn(folder))
			return {
				ok: false,
				reason: BUSY_FOLDER,
			}
		// A checkout hook may take as long as a commit's: the engine is not ended meanwhile.
		this.commits += 1
		const outcome = readBranchSwitch(
			await project.client
				.request(SWITCH_BRANCH_METHOD, { branch, create, from, ...params }, 120_000)
				.finally(() => {
					this.commits -= 1
				}),
		)
		if (!outcome) throw new Error('Namzu returned an unreadable answer to the switch.')
		if (outcome.ok) {
			this.branchAnswers.delete(project.client)
			// Said to every window: the files and the branch under each of them have moved.
			this.emit({ kind: 'project-committed', projectId: project.view.id })
		}
		return outcome
	}
	/** What a review of the target sends, composed by the engine; a refusal is an answer. */
	async projectReview(projectId: string, request: unknown): Promise<ReviewReplyView> {
		const { project, params } = this.place(projectId)
		const target = readReviewTarget(request)
		if (!target) throw new Error('Invalid review request.')
		if (!project.view.trusted) return { reason: 'Trust this folder first.' }
		if (project.view.isChat || project.view.palId)
			return { reason: 'Reviews are only available in a project folder.' }
		if (!project.client.supportsProjectReview())
			return { reason: 'Update Namzu to a version that can review from the app.' }
		const reply = readReviewReply(
			await project.client.request(REVIEW_METHOD, { target, ...params }, 60_000),
		)
		if (!reply) throw new Error('Namzu returned an unreadable answer to the review request.')
		return reply
	}
	/** Working-tree changes from the host's git reader; null when there is nothing to review. */
	async projectChanges(projectId: string, added?: string): Promise<ProjectChangesView | null> {
		const { project, folder, params } =
			added === undefined ? this.place(projectId) : await this.addedPlace(projectId, added)
		if (
			!project.view.trusted ||
			project.view.isChat ||
			project.view.palId ||
			!project.client.supportsProjectChanges()
		)
			return null
		const client = project.client
		const result = await client
			.request('namzu/project/changes', params)
			.catch((error: unknown) => this.answerWithoutCopy(params, folder, error))
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		if (result === null) return null
		const view = checkedProjectChanges(result)
		if (!view) throw new Error('Namzu returned invalid changes.')
		return view
	}
	/** Line history from the host's git reader; null when the host cannot read it. */
	async projectBlame(projectId: string, path: string): Promise<ProjectBlameView | null> {
		const inside = inAddedFolder(await this.addedFoldersOf(projectId), path)
		if (inside && !this.place(projectId).project.client.supportsProjectRepositories()) return null
		const { project, folder, params } = inside
			? await this.addedPlace(projectId, inside.folder.path)
			: this.place(projectId)
		if (project.view.isChat || project.view.palId) return { type: 'error', error: 'not-found' }
		if (!project.view.trusted || !project.client.supportsProjectBlame()) return null
		const client = project.client
		const result = await client
			.request(PROJECT_BLAME_METHOD, { ...params, path: inside ? inside.rel : path }, 30_000)
			.catch((error: unknown) => this.answerWithoutCopy(params, folder, error))
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		if (result === null) return null
		const view = readProjectBlame(result)
		if (!view) throw new Error('Namzu returned invalid line history.')
		return view
	}
	/**
	 * Branches, commits and changes against a base other than HEAD, read by Desktop's own git calls.
	 * The folder is the operator's record of a trusted project, never the renderer's word.
	 */
	async projectCompare(
		projectId: string,
		request: unknown,
		added?: string,
	): Promise<ProjectCompareReply | null> {
		const { project, folder } =
			added === undefined ? this.place(projectId) : await this.addedPlace(projectId, added)
		if (!project.view.trusted || project.view.isChat || project.view.palId) return null
		return this.compareProject(folder, request)
	}
	private compareProject = createProjectCompare()
	async projectDiff(projectId: string, path: string, added?: string): Promise<ProjectDiffView> {
		if (typeof path !== 'string' || path.length === 0 || path.length > 1_024)
			throw new Error('That path is not inside this project.')
		const { project, folder, params } =
			added === undefined ? this.place(projectId) : await this.addedPlace(projectId, added)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (project.view.isChat || project.view.palId)
			throw new ExpectedHostAnswer('Changes are only available in a project folder.')
		if (!project.client.supportsProjectChanges())
			throw new ExpectedHostAnswer('Update Namzu to a version that can show changes.')
		const client = project.client
		const result = (await client
			.request('namzu/project/diff', {
				path,
				...params,
			})
			.catch((error: unknown) => this.answerWithoutCopy(params, folder, error))) as Record<
			string,
			unknown
		>
		if (this.projects.get(project.view.id) !== project || project.client !== client)
			throw new ExpectedHostAnswer('This project changed while reading the file.')
		const side = (value: unknown) =>
			value === null || (typeof value === 'string' && value.length <= 8 * 1024 * 1024)
		if (
			!result ||
			typeof result !== 'object' ||
			!side(result.before) ||
			!side(result.after) ||
			typeof result.binary !== 'boolean' ||
			typeof result.truncated !== 'boolean'
		)
			throw new Error('Namzu returned an invalid file comparison.')
		const picture = result.picture === undefined ? undefined : checkedPicture(result.picture)
		if (result.picture !== undefined && !picture)
			throw new Error('Namzu returned an invalid file comparison.')
		return {
			before: result.before as string | null,
			after: result.after as string | null,
			binary: result.binary,
			truncated: result.truncated,
			...(picture ? { picture } : {}),
		}
	}
	/** The folder of the work tree around `folder`, or the folder itself outside a repository. */
	private async workTreeOf(folder: string): Promise<string> {
		const top = await runGitBytes(['rev-parse', '--show-toplevel'], folder, {
			maxBytes: 8 * 1024,
			timeoutMs: 5_000,
		}).then(
			({ data }) => data.toString('utf8').replace(/\r?\n$/u, ''),
			() => '',
		)
		const found = top || folder
		return realpath(found).catch(() => found)
	}
	/**
	 * A reply is being written somewhere in the same work tree as `folder`, here or by an engine in
	 * a terminal: its files and its branch are not to be changed under it. Each linked work tree is
	 * its own.
	 */
	private async replyRunningIn(folder: string): Promise<boolean> {
		const running = new Set<string>()
		for (const session of this.conversations.values()) {
			if (!session.running && !session.admitting) continue
			const project = this.projects.get(session.view.projectId)
			if (project) running.add(this.conversationWorkFolder(session, project))
		}
		for (const terminal of this.options.terminalsWorking?.() ?? []) {
			const project = this.projects.get(terminal.projectId)
			if (project) running.add(terminal.folder ?? project.view.path)
		}
		if (running.size === 0) return false
		const target = await this.workTreeOf(folder)
		const within = (inner: string, outer: string) =>
			inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep)
		// A conversation's worktree may be kept inside the project folder, and is still not part of it.
		const copies = new Set<string>()
		for (const id of this.conversations.keys()) {
			const checkout = this.checkouts.get(id)
			if (checkout) copies.add(await realpath(checkout.path).catch(() => checkout.path))
		}
		for (const busy of running) {
			const tree = await this.workTreeOf(busy)
			if (tree !== target && (copies.has(tree) || copies.has(target))) continue
			if (within(tree, target) || within(target, tree)) return true
		}
		return false
	}
	/** Creates the repository a project folder does not have yet. */
	async projectInitRepository(projectId: string): Promise<RepositoryInitOutcome> {
		const { project, folder } = this.place(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (project.view.isChat || project.view.palId)
			throw new ExpectedHostAnswer('Changes are only available in a project folder.')
		try {
			await gitInit(folder)
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			return { ok: false, reason: reason.slice(-500) }
		}
		this.branchAnswers.delete(project.client)
		// Said to every window: what was read about this folder no longer holds.
		this.emit({ kind: 'project-committed', projectId: project.view.id })
		return { ok: true }
	}
	private async stagingProject(projectId: string, added?: string) {
		const at = added === undefined ? this.place(projectId) : await this.addedPlace(projectId, added)
		const { project } = at
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (project.view.isChat || project.view.palId)
			throw new ExpectedHostAnswer('Changes are only available in a project folder.')
		if (!project.client.supportsProjectStage())
			throw new ExpectedHostAnswer('Update Namzu to a version that can stage from here.')
		return at
	}
	/**
	 * The staged or the unstaged changes; null where the folder is not a repository. An engine that
	 * cannot tell them apart says so, so that its silence is never read as nothing staged.
	 */
	async projectIndexChanges(
		projectId: string,
		scope: ChangeScope,
		added?: string,
	): Promise<IndexChangesView | null> {
		if (scope !== 'staged' && scope !== 'unstaged') throw new Error('Invalid changes request.')
		const { project, params } = await this.stagingProject(projectId, added)
		const client = project.client
		const result = await client.request(INDEX_CHANGES_METHOD, { scope, ...params })
		if (this.projects.get(project.view.id) !== project || project.client !== client) return null
		if (result === null) return null
		const view = readIndexChanges(result)
		if (!view) throw new Error('Namzu returned invalid changes.')
		return view
	}
	async projectIndexDiff(
		projectId: string,
		scope: ChangeScope,
		path: string,
		added?: string,
	): Promise<IndexDiffView> {
		if (scope !== 'staged' && scope !== 'unstaged') throw new Error('Invalid changes request.')
		if (typeof path !== 'string' || path.length === 0 || path.length > 1_024)
			throw new Error('That path is not inside this project.')
		const { project, params } = await this.stagingProject(projectId, added)
		const view = readIndexDiff(
			await project.client.request(INDEX_DIFF_METHOD, { scope, path, ...params }),
		)
		if (!view) throw new Error('Namzu returned an invalid file comparison.')
		return view
	}
	/**
	 * Stage, unstage, revert or take a revert back. The engine checks the file is still as shown;
	 * a new file git does not track is moved to the system trash here, by `trash`.
	 */
	async projectChange(
		projectId: string,
		request: unknown,
		trash: (path: string) => Promise<void>,
		added?: string,
	): Promise<ChangeOutcomeView> {
		const { project, folder, params } = await this.stagingProject(projectId, added)
		const { action, path, fingerprint, hunk, undo } = (request ?? {}) as Record<string, unknown>
		if (action !== 'stage' && action !== 'unstage' && action !== 'revert' && action !== 'undo')
			throw new Error('Invalid change request.')
		const token = action === 'undo' ? readChangeUndo(undo) : undefined
		if (
			action === 'undo'
				? !token
				: typeof path !== 'string' ||
					path.length === 0 ||
					path.length > 1_024 ||
					typeof fingerprint !== 'string' ||
					(hunk !== undefined && !Number.isSafeInteger(hunk))
		)
			throw new Error('Invalid change request.')
		// A reply in the project can write an added folder too, so it holds both back.
		if (
			(await this.replyRunningIn(folder)) ||
			(added !== undefined && (await this.replyRunningIn(this.place(projectId).folder)))
		)
			return {
				ok: false,
				reason: BUSY_FOLDER,
			}
		const outcome = readChangeOutcome(
			await project.client.request(
				CHANGE_METHOD,
				token
					? { action, undo: token, ...params }
					: { action, path, fingerprint, ...(hunk === undefined ? {} : { hunk }), ...params },
				60_000,
			),
		)
		if (!outcome) throw new Error('Namzu returned an unreadable answer to the change.')
		if (outcome.ok && outcome.trash) {
			try {
				await trash(await trashable(folder, path as string))
			} catch {
				return { ok: false, reason: `${path} could not be moved to the trash. It is still there.` }
			}
		}
		return outcome
	}
	/**
	 * The folder every file call is confined to. It comes from the operator's own record of a
	 * trusted, ordinary project, never from the renderer. It does not need the project's Namzu
	 * connection: these calls read the folder directly, so they work while it reconnects.
	 */
	private async projectRoots(projectId: unknown): Promise<string[]> {
		const owner = conversationOfFilesId(projectId)
		if (owner !== undefined) {
			this.assertWorktreeMade(owner)
			const checkout = this.checkouts.get(owner)
			if (!checkout) return [await this.conversationRoot(owner)]
			const session = this.session(owner)
			if (!this.project(session.view.projectId).view.trusted)
				throw new ExpectedHostAnswer('Trust this folder first.')
			if (!checkoutPresent(checkout)) throw this.worktreeGone(owner)
			const real = await realpath(checkout.folder)
			return [real, ...(checkout.folder === real ? [] : [checkout.folder])]
		}
		const project = this.project(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		// A chat's own scratch folder is its work folder; the shared chat folder is not one chat's.
		if ((project.view.isChat && !project.view.scratch) || project.view.palId)
			throw new ExpectedHostAnswer('Files are only available in a project folder.')
		let real: string
		try {
			real = await realpath(project.view.path)
		} catch {
			throw new ExpectedHostAnswer('This project folder is not available.')
		}
		return [real, ...(project.view.path === real ? [] : [project.view.path])]
	}
	/** The folder of a conversation that works in its own, by the id its Files calls take. */
	async ownFolder(id: unknown): Promise<string | undefined> {
		return conversationOfFilesId(id) === undefined ? undefined : (await this.projectRoots(id))[0]
	}
	/** True for a conversation in the shared chats folder: no project, its own folder made by the engine. */
	private isSharedChat(project: Project): boolean {
		return project.view.isChat === true && !project.view.scratch && !project.view.palId
	}
	/** The folder of a conversation's own files, or its project's folder when it has none. */
	private conversationWorkFolder(session: Conversation, project: Project): string {
		// Also when it is gone: nothing is read from the project folder in its place.
		const checkout = this.checkouts.get(session.view.id)
		if (checkout) return checkout.folder
		if (!this.isSharedChat(project)) return project.view.path
		const known = this.conversationFolderCache.get(session.runtimeSessionId)
		if (known) return known
		const home = this.options.namzuHome?.()
		const found = home ? findConversationScratch(home, session.runtimeSessionId) : undefined
		if (found) this.conversationFolderCache.set(session.runtimeSessionId, found)
		return found ?? project.view.path
	}
	private readonly conversationFolderCache = new Map<string, string>()
	/** The real folder the Files pane shows for a conversation with no project. */
	private async conversationRoot(sessionId: string): Promise<string> {
		const session = this.session(sessionId)
		const project = this.project(session.view.projectId)
		if (!this.isSharedChat(project) || session.view.palId)
			throw new ExpectedHostAnswer('Files are only available in a project folder.')
		const folder = this.conversationWorkFolder(session, project)
		if (folder === project.view.path)
			throw new ExpectedHostAnswer('This conversation has no files yet.')
		try {
			return await realpath(folder)
		} catch {
			throw new ExpectedHostAnswer('This conversation has no files yet.')
		}
	}
	async projectWatchRoot(projectId: string): Promise<string | undefined> {
		const owner = conversationOfFilesId(projectId)
		const view = this.projects.get(
			owner === undefined ? projectId : (this.conversations.get(owner)?.view.projectId ?? ''),
		)?.view
		if (
			!view?.trusted ||
			view.status !== 'ready' ||
			(view.isChat && !view.scratch) ||
			view.palId ||
			view.missing
		)
			return undefined
		return (await this.projectRoots(projectId).catch(() => []))[0]
	}
	invalidateProjectFiles(root: string): void {
		this.projectFiles.invalidate(root)
	}
	async listProjectDirectory(projectId: string, dir: string): Promise<ProjectFileEntry[]> {
		const root = (await this.projectRoots(projectId))[0] as string
		const added = await this.addedFoldersOf(projectId)
		const inside = inAddedFolder(added, dir)
		if (inside)
			return (await this.projectFiles.list(inside.folder.real, inside.rel)).map((entry) => ({
				...entry,
				path: addedPath(inside.folder, entry.path),
			}))
		const own = await this.projectFiles.list(root, dir)
		if (dir !== '' || added.length === 0) return own
		// The added folders lead the tree, each under its whole path.
		return [
			...[...added]
				.sort((a, b) => a.shown.localeCompare(b.shown))
				.map(
					(folder): ProjectFileEntry => ({
						name: folder.shown,
						path: folder.path,
						kind: 'directory',
						added: true,
					}),
				),
			...own,
		]
	}
	async projectFileIndex(projectId: string): Promise<ProjectFileList> {
		const own = await this.projectFiles.index((await this.projectRoots(projectId))[0] as string)
		const folders = await this.addedFoldersOf(projectId)
		if (folders.length === 0) return own
		const walks = await Promise.all(
			folders.map(async (folder) => ({
				folder,
				index: await this.projectFiles.index(folder.real).catch(() => undefined),
			})),
		)
		// One limit over all of them, the project's own first; a large one still leaves each added
		// folder some to be found by.
		const least = Math.floor(INDEX_MAX_PATHS / 20)
		let room = INDEX_MAX_PATHS - own.paths.length
		let truncated = own.truncated
		const added = walks.map(({ folder, index }) => {
			const paths = (index?.paths ?? []).slice(0, Math.max(least, room))
			room -= paths.length
			if (!index || index.truncated || paths.length < index.paths.length) truncated = true
			return {
				path: folder.path,
				label: folder.label,
				paths,
				folders: index?.folders ?? [],
			}
		})
		return { ...own, truncated, added }
	}
	async searchProjectText(
		projectId: string,
		query: unknown,
		signal?: AbortSignal,
	): Promise<ProjectTextSearch> {
		if (typeof query !== 'string' || !query) return { matches: [], limited: false, partial: false }
		const root = (await this.projectRoots(projectId))[0] as string
		const { paths, truncated } = await this.projectFiles.index(root)
		return searchProjectText(root, paths, query, { signal, truncated })
	}
	async readProjectFile(projectId: string, path: string): Promise<ProjectFileContent> {
		const added = inAddedFolder(await this.addedFoldersOf(projectId), path)
		if (added) {
			const content = await this.projectFiles.read(added.folder.real, added.rel)
			return { ...content, path: addedPath(added.folder, content.path) }
		}
		return readProjectOrOutput(
			(await this.projectRoots(projectId))[0] as string,
			path,
			this.projectFiles,
			() => this.projectOutputAccesses(projectId),
		)
	}
	/** What each conversation of the project may show beside it. */
	private projectOutputAccesses(projectId: string): OutputAccess[] {
		const owner = conversationOfFilesId(projectId)
		if (owner !== undefined) {
			try {
				return [this.outputAccess(owner)]
			} catch {
				return []
			}
		}
		const found: OutputAccess[] = []
		for (const [id, item] of this.conversations) {
			if (item.view.projectId !== projectId || item.view.palId) continue
			try {
				found.push(this.outputAccess(id))
			} catch {
				// A conversation that cannot say what it made adds nothing.
			}
		}
		return found
	}
	/** One document of the project as bytes, for the page that draws it; nothing outside the folder. */
	async readProjectDocument(projectId: string, path: string): Promise<ProjectDocument> {
		try {
			const added = inAddedFolder(await this.addedFoldersOf(projectId), path)
			if (added) return await readProjectDocument(added.folder.real, added.rel)
			const root = (await this.projectRoots(projectId))[0] as string
			const outside = await outputDocumentPath(root, path, () =>
				this.projectOutputAccesses(projectId),
			)
			if (outside !== undefined) return await readDocumentAt(outside, basename(outside))
			return await readProjectDocument(root, path)
		} catch (error) {
			if (error instanceof ProjectPathError) throw new ExpectedHostAnswer(error.message)
			throw error
		}
	}
	/** A ZIP of the project as bytes; the same reach as a document. */
	async readProjectArchive(projectId: string, path: string): Promise<ProjectArchive> {
		try {
			const added = inAddedFolder(await this.addedFoldersOf(projectId), path)
			if (added) return await readProjectArchive(added.folder.real, added.rel)
			const root = (await this.projectRoots(projectId))[0] as string
			const outside = await outputDocumentPath(root, path, () =>
				this.projectOutputAccesses(projectId),
			)
			if (outside !== undefined) return await readArchiveAt(outside, basename(outside))
			return await readProjectArchive(root, path)
		} catch (error) {
			if (error instanceof ProjectPathError) throw new ExpectedHostAnswer(error.message)
			throw error
		}
	}
	async writeProjectFile(
		projectId: string,
		path: string,
		contents: string,
		expectedRevision: string,
	): Promise<ProjectFileWriteResult> {
		const [root] = await this.projectRoots(projectId)
		const added = inAddedFolder(await this.addedFoldersOf(projectId), path)
		try {
			return await this.projectFiles.write(
				added ? added.folder.real : (root as string),
				added ? added.rel : path,
				contents,
				expectedRevision,
			)
		} catch (error) {
			if (error instanceof ProjectPathError) throw new ExpectedHostAnswer(error.message)
			throw error
		}
	}
	/**
	 * What the preview pane may read for a conversation: its own work folder and the files its turns
	 * wrote. Both come from the host's own record, never from the renderer's word.
	 */
	private outputAccess(sessionId: unknown): OutputAccess {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		const session = this.session(sessionId)
		if (session.view.palId) throw new Error('A Pal conversation has no preview.')
		const project = this.project(session.view.projectId)
		const written: (string | { path: string; real: string })[] = []
		for (const tool of Object.values(session.projection.tools)) {
			if (tool.status !== 'completed') continue
			// A file the agent handed over is the one thing outside the folder the window may read.
			if (tool.facts?.kind === 'shared') {
				for (const file of tool.facts.files) {
					if (!isAbsolute(file.path)) continue
					written.push(file.real ? { path: file.path, real: file.real } : file.path)
				}
				continue
			}
			const path =
				tool.facts?.kind === 'write' || tool.facts?.kind === 'edit'
					? tool.facts.path
					: tool.view.kind === 'diff'
						? tool.view.path
						: undefined
			if (path && isAbsolute(path)) written.push(path)
			else if (path) written.push(resolve(this.conversationWorkFolder(session, project), path))
		}
		for (const made of this.madeScans.get(sessionId)?.made ?? []) written.push(made.path)
		return { root: this.conversationWorkFolder(session, project), written }
	}
	/** The folder a conversation's Browser pane may open local files from; none for a Pal. */
	browserWorkFolder(sessionId: unknown): string | undefined {
		try {
			const session = this.session(sessionId)
			const checkout = this.checkouts.get(session.view.id)
			if (checkout) return checkoutPresent(checkout) ? checkout.folder : undefined
			return session.view.palId ? undefined : this.project(session.view.projectId).view.path
		} catch {
			return undefined
		}
	}
	/** The folder a conversation's made files are looked for in, or nothing when it has none to scan. */
	private madeFolder(session: Conversation): string | undefined {
		if (session.view.palId) return undefined
		const project = this.projects.get(session.view.projectId)
		if (project?.view.palId) return undefined
		// A conversation's own scratch folder is Namzu's, so it needs no trust to be looked in.
		if (!project?.view.trusted && !project?.view.scratch) return undefined
		return this.conversationWorkFolder(session, project)
	}
	private beginMadeScan(session: Conversation): void {
		if (session.view.palId) return
		const entry = this.madeScans.get(session.view.id) ?? { made: [] }
		// Files are told apart by their own time, not by a listing taken now: a listing taken while
		// the turn already runs can miss a file the turn wrote first.
		entry.startedAt = Date.now()
		this.madeScans.set(session.view.id, entry)
	}
	private endMadeScan(session: Conversation): void {
		const entry = this.madeScans.get(session.view.id)
		const folder = this.madeFolder(session)
		const startedAt = entry?.startedAt
		if (!entry || startedAt === undefined) return
		entry.startedAt = undefined
		// Taken now: what is saved while the folder is being walked is not the turn's.
		const endedAt = Date.now()
		const turn = session.projection.turn
		const { commands, printed, words, ran } = turnWork(session.projection, turn)
		const texts = [...commands, ...words]
		const project = this.projects.get(session.view.projectId)
		const work = project && this.conversationWorkFolder(session, project)
		// Namzu's own folder: a conversation without a project has one, also inside a shared one.
		const ownFolder =
			project?.view.scratch === true ||
			(project !== undefined &&
				this.isSharedChat(project) &&
				!this.checkouts.get(session.view.id) &&
				work !== project.view.path)
		const workFolders = project && work && !ownFolder ? [project.view.path, work] : []
		entry.settled = (async () => {
			const add = (file: MadeFile) => {
				const since = entry.made.find((old) => old.path === file.path)?.since ?? turn
				entry.made = [
					...entry.made.filter((old) => old.path !== file.path),
					{ ...file, turn, since },
				]
			}
			const scan = folder ? await scanFolder(folder).catch(() => undefined) : undefined
			// A walk cut short may miss files or cut at a different place than another; say nothing.
			if (scan?.complete)
				for (const file of madeInTurn(scan.files, {
					startedAt,
					endedAt,
					ownFolder,
					ran,
					texts,
				}))
					add(file)
			// A file a command ran or printed the place of, outside the work folder, made during this turn.
			const known = new Set(entry.made.map((file) => file.path))
			const real = (path: string) => realpath(path).catch(() => path)
			// The person's folders: there a printed place and a time name nothing, as in the walk above.
			const added = project ? await this.addedFoldersOf(project.view.id).catch(() => []) : []
			const persons = await Promise.all([...workFolders, ...added.map((one) => one.real)].map(real))
			for (const candidate of reportedCandidates([...commands, ...printed])) {
				if (known.has(candidate)) continue
				try {
					const info = await stat(candidate)
					if (!info.isFile() || !isMadeFileKind(candidate)) continue
					const stamp = { size: info.size, modified: info.mtimeMs }
					if (madeSince(new Map([[candidate, stamp]]), startedAt, endedAt).length === 0) continue
					if (!namedInTexts(candidate, texts)) {
						const at = await real(candidate)
						const caseless = process.platform !== 'linux'
						if (persons.some((folder) => isInside(folder, at, caseless))) continue
					}
					add({ path: candidate, ...stamp })
				} catch {
					// A name that is not a file there is only a name.
				}
			}
		})().catch(() => undefined)
	}
	/** Result files the conversation's turns made by running something, with the turn that made each. */
	async madeSessionFiles(
		sessionId: string,
	): Promise<{ path: string; turn: number; since: number; temporary?: true }[]> {
		// A conversation the host has not opened yet has made nothing; the window asks again once it is.
		if (typeof sessionId === 'string' && !this.conversations.has(sessionId)) {
			this.assertConversationAvailable(sessionId)
			return []
		}
		this.outputAccess(sessionId)
		// A turn still ending has its scan under way; wait for it, so a pull right after sees it.
		await this.madeScans.get(sessionId)?.settled
		const owned = this.session(sessionId)
		const ownedProject = this.projects.get(owned.view.projectId)
		const work = ownedProject ? this.conversationWorkFolder(owned, ownedProject) : undefined
		return (this.madeScans.get(sessionId)?.made ?? []).map(({ path, turn, since }) => ({
			path,
			turn,
			since,
			...(inTemporaryFolder(path, work) ? { temporary: true as const } : {}),
		}))
	}
	async describeSessionOutputs(sessionId: string, paths: string[]): Promise<OutputDetail[]> {
		// The sizes are a tooltip: a conversation the host has not opened (or has let go of) has none to
		// give, and the window asks again when its list changes, so this is an empty answer, not a failure.
		if (typeof sessionId === 'string' && !this.conversations.has(sessionId)) {
			this.assertConversationAvailable(sessionId)
			return []
		}
		return describeOutputs(this.outputAccess(sessionId), paths, {
			stat: async (path) => {
				try {
					const info = await stat(path)
					return info.isFile() ? { size: info.size } : undefined
				} catch {
					return undefined
				}
			},
			head: async (path, bytes) => {
				const handle = await openFile(path, 'r')
				try {
					const buffer = Buffer.alloc(bytes)
					const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
					return buffer.subarray(0, bytesRead).toString('utf8')
				} finally {
					await handle.close()
				}
			},
		})
	}
	/** Saves a copy of a made file where the person chooses; `choose` is the system save dialog. */
	async saveSessionOutput(
		sessionId: string,
		path: string,
		choose: (defaultName: string) => Promise<string | undefined>,
	): Promise<{ saved: boolean }> {
		// A file of an added folder is a file of the project, though no turn wrote it.
		const added = inAddedFolder(
			await this.addedFoldersOf(this.session(sessionId).view.projectId),
			path,
		)
		if (added) {
			const confined = await confineProjectPath(added.folder.real, added.rel)
			const target = await choose(basename(confined.absolute))
			if (!target) return { saved: false }
			await copyFile(confined.absolute, target)
			return { saved: true }
		}
		return saveOutputCopy(this.outputAccess(sessionId), path, {
			choose,
			copy: (from, to) => copyFile(from, to),
		})
	}
	async readSessionOutput(sessionId: string, path: string): Promise<ProjectFileContent> {
		return readOutput(this.outputAccess(sessionId), path, this.projectFiles)
	}
	async openSessionOutput(
		sessionId: string,
		path: string,
		target: 'browser' | 'file-manager' | 'system',
	): Promise<void> {
		if (!this.openIn) throw new ExpectedHostAnswer('Opening files is not available here.')
		if (target !== 'browser' && target !== 'file-manager' && target !== 'system')
			throw new Error('That way of opening is not supported.')
		const found = await resolveOutput(this.outputAccess(sessionId), path)
		// The system's own program opens results only, never something that could run.
		if (target === 'system' && !mayOpenWithSystem(found.absolute))
			throw new Error('Namzu only opens pages, documents, pictures, sheets and slides this way.')
		await this.openIn.open(found.absolute, 'file', target)
	}
	async resolveProjectLinks(projectId: string, refs: string[]): Promise<ProjectLinkResolution[]> {
		const results = await resolveProjectLinks(await this.projectRoots(projectId), refs)
		// A whole path or a file: link that is not the project's own may sit in an added folder.
		for (const folder of await this.addedFoldersOf(projectId)) {
			const open = results.flatMap((result, at) =>
				!result.path && /^(?:[\\/]|[A-Za-z]:[\\/]|file:)/.test(result.ref) ? [{ result, at }] : [],
			)
			if (open.length === 0) break
			const found = await resolveProjectLinks(
				[folder.real, ...folder.spellings],
				open.map((item) => item.result.ref),
			)
			found.forEach((link, index) => {
				const at = open[index]?.at
				if (at === undefined || !link.path) return
				const { root: _root, ...rest } = link
				results[at] = { ...rest, path: addedPath(folder, link.path) }
			})
		}
		return results
	}
	async openProjectPath(
		projectId: string,
		path: string,
		target: OpenTarget,
		line?: number,
	): Promise<void> {
		if (!this.openIn) throw new ExpectedHostAnswer('Opening files is not available here.')
		if (
			target !== 'editor' &&
			target !== 'file-manager' &&
			target !== 'terminal' &&
			target !== 'system'
		)
			throw new Error('That way of opening is not supported.')
		const root = (await this.projectRoots(projectId))[0] as string
		const added = inAddedFolder(await this.addedFoldersOf(projectId), path)
		const confined = await confineProjectPath(
			added ? added.folder.real : root,
			added ? added.rel : path,
		)
		const kind = (await stat(confined.absolute)).isDirectory() ? 'directory' : 'file'
		// The kind is read from the file the path really leads to, so a link named like a document
		// cannot hand a program or a macro file to the system.
		if (target === 'system' && !mayOpenWithSystem(confined.absolute))
			throw new ExpectedHostAnswer(
				'Namzu only opens pages, documents, pictures, sheets and slides this way.',
			)
		await this.openIn.open(confined.absolute, kind, target, line)
	}
	async projectEditors(): Promise<{ id: 'vscode' | 'cursor'; label: string }[]> {
		return ((await this.openIn?.editors()) ?? []).map(({ id, label }) => ({
			id,
			label,
		}))
	}
	async archivedConversations(projectId: string, offset = 0): Promise<ConversationView[]> {
		const project = this.project(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		if (project.view.palId) return []
		const client = this.archivedClient(project)
		if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid archive offset.')
		// Like the sidebar's list: an engine a start put to sleep is not woken to say this again. One
		// woken since has another number.
		const kept = project.sleptArchive
		if (!offset && client.isSleeping?.() && kept && kept.engine === client.engineNumber) {
			if (Date.now() - kept.at < SLEPT_ARCHIVE_MS) return kept.rows.map((row) => ({ ...row }))
			project.sleptArchive = undefined
		}
		if (offset && !client.supportsArchiveManagement()) return []
		const rows = await client.request('namzu/conversations/archived', offset ? { offset } : {})
		if (!Array.isArray(rows)) throw new Error('Namzu returned an invalid archived list.')
		if (this.projects.get(projectId) !== project || project.client !== client)
			throw new ExpectedHostAnswer(
				'This project’s connection changed while reading archived conversations.',
			)
		const views: ConversationView[] = []
		for (const row of rows as {
			id?: unknown
			title?: unknown
			updatedAt?: unknown
		}[]) {
			if (
				typeof row?.id !== 'string' ||
				!row.id.trim() ||
				row.id.length > 400 ||
				typeof row.title !== 'string' ||
				row.title.length > 4000 ||
				typeof row.updatedAt !== 'string'
			)
				throw new Error('Namzu returned an invalid archived list.')
			views.push({
				id: row.id,
				title: row.title,
				updatedAt: row.updatedAt,
				projectId,
				...(client.supportsArchiveManagement() ? { canDeleteArchived: true } : {}),
			})
			this.archivedOwners.set(row.id, projectId)
		}
		return views
	}
	async openArchivedConversation(
		sessionId: string,
	): Promise<{ title: string; thread: ThreadState }> {
		const projectId = this.archivedOwners.get(sessionId)
		if (!projectId) throw new ExpectedHostAnswer('Find the archived conversation first.')
		const project = this.project(projectId)
		const client = this.archivedClient(project)
		const assertCurrent = this.metadataRead(project)
		const history = (await client.request('namzu/conversations/history', {
			sessionId,
			archived: true,
		})) as {
			messages: ChatMessage[]
			partial: boolean
			start?: number
			work?: HistoryWorkSnapshot
			conversation?: { title?: unknown }
		}
		assertCurrent()
		if (project.client !== client || this.archivedOwners.get(sessionId) !== projectId)
			throw new ExpectedHostAnswer('This conversation is no longer archived.')
		return {
			title:
				typeof history.conversation?.title === 'string'
					? withoutControls(history.conversation.title).slice(0, 4000)
					: 'Conversation',
			thread: {
				...restoreHistoryWork(emptyThread(), history.messages, history.work),
				partial: history.partial,
				historyStart: history.start,
			},
		}
	}

	/** One read of a conversation's saved history, open or archived. */
	private async savedRead<T>(
		sessionId: string,
		method: string,
		params: Record<string, unknown>,
	): Promise<T> {
		const session = this.conversations.get(sessionId)
		if (session) {
			const { client, runtimeSessionId } = this.session(sessionId)
			const answer = (await client.request(method, {
				sessionId: runtimeSessionId,
				...params,
			})) as T
			if (
				this.session(sessionId) !== session ||
				session.client !== client ||
				session.runtimeSessionId !== runtimeSessionId
			)
				throw new ExpectedHostAnswer('The connection changed while reading. Try again.')
			return answer
		}
		const projectId = this.archivedOwners.get(sessionId)
		if (!projectId) throw new ExpectedHostAnswer('Open this conversation first.')
		const project = this.project(projectId)
		const client = this.archivedClient(project)
		const assertCurrent = this.metadataRead(project)
		const answer = (await client.request(method, { sessionId, ...params })) as T
		assertCurrent()
		return answer
	}

	/** The page of saved messages that ends before position `before`, as a thread of its own. */
	async earlierHistory(
		sessionId: string,
		before: number,
	): Promise<{ start: number; thread: ThreadState }> {
		if (typeof sessionId !== 'string' || !Number.isSafeInteger(before) || before <= 0)
			throw new Error('Invalid history request.')
		const history = await this.savedRead<{
			messages: ChatMessage[]
			partial: boolean
			start?: unknown
			work?: HistoryWorkSnapshot
		}>(sessionId, 'namzu/conversations/history', { before })
		const { start } = history
		if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || start >= before)
			throw new ExpectedHostAnswer('Earlier messages could not be read.')
		return {
			start,
			thread: {
				...restoreHistoryWork(emptyThread(), history.messages, history.work),
				partial: history.partial,
				historyStart: start,
			},
		}
	}

	/** A saved message in full, kept in place of its start where the conversation holds it. */
	async wholeMessage(
		sessionId: string,
		messageId: string,
	): Promise<{ text: string; attachments?: AttachmentView[]; clipped?: true }> {
		if (typeof sessionId !== 'string' || typeof messageId !== 'string' || !messageId)
			throw new Error('Invalid message request.')
		const answer = await this.savedRead<{
			role?: unknown
			text?: unknown
			textParts?: { text?: unknown }[]
			clipped?: unknown
		}>(sessionId, 'namzu/conversations/message', { messageId })
		if (typeof answer?.text !== 'string')
			throw new ExpectedHostAnswer('This message could not be read.')
		const parts = answer.textParts?.flatMap((part) =>
			typeof part.text === 'string' ? [part.text] : [],
		)
		// A user's saved text carries the wrapper around attached files, as a page's rows do.
		const [read] = restoreRows(emptyThread(), [
			{
				role: answer.role === 'user' ? 'user' : 'assistant',
				text: parts?.length ? parts.join('\n\n') : answer.text,
				messageId,
			},
		]).messages
		const whole = {
			text: (read as ChatMessage).text,
			...(read?.attachments ? { attachments: read.attachments } : {}),
			...(answer.clipped === true ? { clipped: true as const } : {}),
		}
		const session = this.conversations.get(sessionId)
		if (session)
			session.projection = {
				...session.projection,
				messages: session.projection.messages.map((message) =>
					message.messageId === messageId && message.clipped
						? withWholeText(message, whole)
						: message,
				),
			}
		return whole
	}

	/**
	 * Deletes one idle conversation for good, archived or not: its journal and its own sub-agent
	 * journals (by the engine, under the writer lease), then every Desktop record of it. A
	 * conversation that is still working is refused, not stopped: the person stops it first.
	 */
	async deleteConversation(
		sessionId: string,
		options?: { stop?: boolean; archivedOnly?: boolean },
	): Promise<void> {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		// Deleting many at once: one that was restored meanwhile, in any window, stays.
		if (options?.archivedOnly === true && !this.archivedOwners.has(sessionId))
			throw new ExpectedHostAnswer(NOT_ARCHIVED_ANSWER)
		// Archived from outside the app, it can still be pinned here: what is pinned stays.
		if (
			options?.archivedOnly === true &&
			this.savedDesktop?.conversations.some(
				(item) =>
					item.view.pinned && (item.view.id === sessionId || item.runtimeSessionId === sessionId),
			)
		)
			throw new ExpectedHostAnswer('This conversation is pinned.')
		if (options?.stop === true) await this.stopAndSettle(sessionId)
		const live = this.conversations.get(sessionId)
		const view =
			live?.view ??
			[...this.projects.values()]
				.flatMap((project) => [...(project.conversationCatalogue?.values() ?? [])])
				.find((item) => item.id === sessionId) ??
			this.savedDesktop?.conversations.find((item) => item.view.id === sessionId)?.view
		const archivedOwner = this.archivedOwners.get(sessionId)
		const projectId = archivedOwner ?? view?.projectId
		if (!projectId) throw new ExpectedHostAnswer('This conversation is no longer in the list.')
		if (archivedOwner === undefined) {
			if (view?.palId || this.project(projectId).view.palId)
				throw new ExpectedHostAnswer('A Pal’s conversation cannot be deleted.')
			if (view?.overview)
				throw new ExpectedHostAnswer('A project’s Overview is deleted with the project.')
		}
		if (this.archivingConversations.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s removal to finish.')
		if (
			live &&
			(live.running ||
				live.admitting ||
				live.queue.some(willRun) ||
				live.permissions.size ||
				live.reattaching ||
				live.selectionPending)
		)
			throw new ExpectedHostAnswer(
				'This conversation is still working. Stop it first, then delete it.',
			)
		if (live && !live.hasPrompted && !live.needsHistory) {
			// Never started: there is no journal to delete, only the row to take away.
			// Deleting drops what waits; the person was told so.
			while (live.queue.length) this.removeQueued(sessionId, live.queue[0]?.id as string)
			await this.removeConversation(sessionId)
			return
		}
		if (this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer(
				'This conversation is still working. Stop it first, then delete it.',
			)
		const project = this.project(projectId)
		if (project.view.status !== 'ready')
			throw new ExpectedHostAnswer('Wait for this project to finish connecting, then delete it.')
		const client = this.archivedClient(project)
		if (project.view.palId || !client.supportsArchiveManagement())
			throw new ExpectedHostAnswer('Permanent deletion is unavailable for this conversation.')
		// A conversation replaced before its first message is logged under the replacement's id.
		const logged =
			live?.runtimeSessionId ??
			(archivedOwner === undefined
				? this.savedDesktop?.conversations.find((item) => item.view.id === sessionId)
						?.runtimeSessionId
				: undefined) ??
			sessionId
		this.archivingConversations.add(sessionId)
		try {
			await this.deleteOnEngine(project, client, sessionId, logged, options?.archivedOnly === true)
		} finally {
			this.archivingConversations.delete(sessionId)
		}
	}
	private async deleteOnEngine(
		project: Project,
		client: RuntimeClient,
		sessionId: string,
		/** The id the engine's log is under, where the tab's own has none. */
		logged: string = sessionId,
		/** Restored outside this app, from a terminal, the engine leaves it. */
		onlyArchived = false,
	): Promise<void> {
		const projectId = project.view.id
		// A conversation the engine may leave alone keeps its terminals until it says it went. Not on
		// Windows: a folder a shell stands in cannot be removed there, so they end before it is asked.
		const terminalsAfter = onlyArchived && process.platform !== 'win32'
		if (!terminalsAfter) await this.closeWorktreeTerminals(sessionId)
		const result = (await client.request(
			onlyArchived && client.supportsArchivedOnlyDelete()
				? 'namzu/conversations/delete_archived'
				: 'namzu/conversations/delete',
			{ sessionId: logged, confirmed: true },
		)) as { sessionId?: string; deleted?: boolean; reason?: string } | null
		if (result?.sessionId === logged && result.reason === 'notArchived') {
			// It is a conversation again: nothing here treats it as archived or removed any more.
			this.archivedOwners.delete(sessionId)
			await this.bringBack(projectId, sessionId, logged)
			throw new ExpectedHostAnswer(NOT_ARCHIVED_ANSWER)
		}
		if (result?.sessionId !== logged || result.deleted !== true)
			throw new Error('Permanent deletion was not confirmed.')
		if (terminalsAfter) await this.closeWorktreeTerminals(sessionId)
		this.checkouts.delete(sessionId)
		if (logged !== sessionId) {
			// A listing may still name the log's own id.
			this.removedConversations.set(logged, false)
			project.conversationCatalogue?.delete(logged)
		}
		this.removedConversations.set(sessionId, false)
		this.options.pullRequests?.forget([sessionId, logged])
		this.waitingMessages?.forget(sessionId)
		this.options.conversationFolders?.forget?.(projectId, sessionId)
		this.archivedOwners.delete(sessionId)
		this.conversationTitles.delete(sessionId)
		for (const [attachmentId, file] of this.attachmentFiles)
			if (file.ownerId === sessionId) this.attachmentFiles.delete(attachmentId)
		this.recentSearchRows.delete(sessionId)
		this.pendingConversationRemovals.delete(sessionId)
		this.backgroundWork.invalidate(sessionId)
		this.endPanes([sessionId])
		this.conversations.delete(sessionId)
		this.attentionChanged()
		this.undoRetries.forget(projectId, sessionId)
		this.attachmentPreviews.forget(sessionId)
		if (this.unreadConversations.forget([sessionId])) this.unreadChanged()
		this.dropArchivedDraft(sessionId)
		project.conversationCatalogue?.delete(sessionId)
		// The engine may have been reconnected while the call ran: the project now listed is cleared too.
		this.projects.get(projectId)?.conversationCatalogue?.delete(sessionId)
		if (this.savedDesktop)
			this.savedDesktop = {
				...this.savedDesktop,
				conversations: this.savedDesktop.conversations.filter((item) => item.view.id !== sessionId),
			}
		this.persistDesktop(true)
		this.emit({ kind: 'conversation-removed', sessionId, projectId, archived: false })
	}
	/**
	 * A conversation restored outside this app, one removed here earlier in this run among them,
	 * returns to every window's lists.
	 */
	private async bringBack(projectId: string, sessionId: string, logged: string): Promise<void> {
		this.removedConversations.delete(sessionId)
		this.removedConversations.delete(logged)
		this.emit({ kind: 'conversation-restored', sessionId })
		// A list that cannot be read now is read again later; the answer about the delete stands.
		const rows = await this.listConversations(projectId).catch(() => [])
		const row = rows.find((item) => item.id === sessionId || item.id === logged)
		if (row) this.emit({ kind: 'conversation-updated', sessionId: row.id, view: row })
	}
	async restoreConversation(sessionId: string): Promise<ConversationView> {
		if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		const projectId = this.archivedOwners.get(sessionId)
		if (!projectId) throw new ExpectedHostAnswer('Open the archived list first.')
		const project = this.project(projectId)
		const client = this.archivedClient(project)
		const row = (await client.request('namzu/conversations/unarchive', {
			sessionId,
		})) as {
			id?: unknown
			title?: unknown
			updatedAt?: unknown
			replied?: unknown
		}
		if (
			row?.id !== sessionId ||
			typeof row.title !== 'string' ||
			row.title.length > 4000 ||
			typeof row.updatedAt !== 'string'
		)
			throw new Error('Namzu returned an invalid restored conversation.')
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (this.projects.get(projectId) !== project || project.client !== client)
			throw new ExpectedHostAnswer(
				'This project’s connection changed while restoring the conversation.',
			)
		const archivedDraft = this.archivedDrafts.get(sessionId)
		this.archivedDrafts.delete(sessionId)
		this.archivedOwners.delete(sessionId)
		this.removedConversations.delete(sessionId)
		const view: ConversationView = {
			id: sessionId,
			title: row.title,
			projectId,
			updatedAt: row.updatedAt,
			...(row.replied === true ? { replied: true as const } : {}),
		}
		if (!this.conversations.has(sessionId))
			this.conversations.set(
				sessionId,
				this.withTurnLedger({
					view,
					runtimeSessionId: sessionId,
					hasPrompted: true,
					// History is read from the journal when the conversation is first opened.
					needsLoad: true,
					needsHistory: true,
					client,
					draft: archivedDraft?.draft ?? '',
					draftSettings: archivedDraft?.draftSettings,
					projection: emptyThread(),
				}),
			)
		project.conversationCatalogue?.set(sessionId, { ...view })
		this.persistDesktop()
		this.emit({ kind: 'conversation-updated', sessionId, view })
		const checkout = this.checkouts.get(sessionId)
		return {
			...view,
			...(checkout ? { worktree: this.shownWorktree(view.id, checkout) } : {}),
		}
	}
	/**
	 * The project's Overview: the one conversation that coordinates it. Made the first time it is asked
	 * for and found again after that, so a project never has two. The engine is told which conversation
	 * it is, before the conversation takes a message.
	 *
	 * A chat that exists is answered without waiting for that: it can be drawn from what is here,
	 * while the telling may first have to start a sleeping engine. The request still goes ahead of
	 * anything sent later on the connection, and a woken engine hears the context during its wake.
	 */
	async openOverview(projectId: string): Promise<ConversationView> {
		const existing = [...this.conversations.values()].find(
			(item) => item.view.projectId === projectId && item.view.overview === true,
		)
		if (existing) {
			const project = this.project(projectId)
			if (!project.view.palId)
				void this.sendProjectContext(project.client, projectId).catch(() => undefined)
			// A project's chat that still carries the old fixed title takes the project's name, once. It
			// is shown with the old one until the engine has it; refused, the next opening tries again.
			if (projectChatNeedsName(project.view, existing.view))
				void this.renameConversation(existing.view.id, project.view.name).catch(() => undefined)
			return this.displayConversation(existing.view)
		}
		return this.newConversation(projectId, { overview: true })
	}
	async newConversation(
		projectId: string,
		options: { overview?: true; worktree?: unknown } = {},
	): Promise<ConversationView> {
		const { worktree, ...rest } = options
		return this.createConversation(projectId, {
			...rest,
			...(worktree === undefined ? {} : { worktree: readWorktreeRequest(worktree) }),
		})
	}
	projectOfConversation(sessionId: string): string | undefined {
		return this.conversations.get(sessionId)?.view.projectId
	}
	isComputerSession(sessionId: string): boolean {
		return this.conversations.get(sessionId)?.computerSession === true
	}
	async newComputerSession(projectId: string, sourceSessionId?: string): Promise<ConversationView> {
		const source = sourceSessionId ? this.session(sourceSessionId) : undefined
		if (source && (source.view.projectId !== projectId || source.computerSession))
			throw new ExpectedHostAnswer('Choose a conversation in this project.')
		const view = await this.createConversation(projectId, { computer: true })
		try {
			// Only the model crosses over. Permissions and chat history belong to the original.
			const native =
				source && (!source.view.harness || source.view.harness === 'namzu') ? source : undefined
			const choice =
				native?.providerSelection ??
				native?.draftSettings?.choice ??
				(await this.readDraftSettings(view.id)).choice
			if (native?.draftSettings?.autoRouting ?? native?.providers?.auto?.active)
				await this.selectAuto(view.id)
			else if (choice) await this.selectProvider(view.id, choice.provider, choice.model)
			return view
		} catch (error) {
			await this.closeComputerSession(view.id)
			throw error
		}
	}
	/** Signal only for an idle, private computer session. No service credential crosses IPC. */
	async computerScreenVoice(
		id: string,
		sdp: string,
		question?: string,
		resume?: ScreenResume,
		/** Records of earlier voice sessions, where the person allows sending them. */
		recall?: readonly { account: string; text: string }[],
		/** What this app keeps of the service's own memory, for the engine to offer. */
		memory?: ScreenMemoryRequest,
	): Promise<ScreenVoiceAnswer | undefined> {
		const session = this.conversations.get(id)
		if (
			!session?.computerSession ||
			session.computerClosing ||
			session.needsLoad ||
			session.running ||
			!sdp ||
			sdp.length > 65536
		)
			return
		const answer = await session.client.request(
			'namzu/computer/screen_voice',
			{
				sessionId: session.runtimeSessionId,
				sdp,
				// What this app draws beyond shapes and labels, so that the engine offers it to the service.
				...(question !== undefined ? { question } : { draws: ['ink'] }),
				...(resume ? { resume } : {}),
				...(recall?.length && question === undefined ? { recall } : {}),
				...(memory && question === undefined ? { memory } : {}),
			},
			14000,
		)
		// A refused sign-in or a used-up allowance is its own answer: trying again cannot change it.
		if (answer && typeof answer === 'object' && 'refused' in answer) {
			if (answer.refused === 'signin') throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.planAccount)
			if (answer.refused === 'allowance')
				throw new ExpectedHostAnswer(
					planAllowanceMessage('resetsAt' in answer ? answer.resetsAt : undefined),
				)
		}
		if (
			session.computerClosing ||
			session.running ||
			this.conversations.get(id) !== session ||
			!answer ||
			typeof answer !== 'object' ||
			!('id' in answer) ||
			typeof answer.id !== 'string' ||
			!answer.id ||
			answer.id.length > 256 ||
			!('sdp' in answer) ||
			typeof answer.sdp !== 'string' ||
			answer.sdp.length > 131072 ||
			!/^v=0\r?\n/u.test(answer.sdp)
		)
			return
		return {
			id: answer.id,
			sdp: answer.sdp,
			...(question === undefined && 'terminalDraft' in answer && answer.terminalDraft === true
				? { terminalDraft: true as const }
				: {}),
			...('account' in answer && typeof answer.account === 'string' && answer.account.length <= 128
				? { account: answer.account }
				: {}),
			// An engine that knows nothing of the memory says nothing of it, and none was offered.
			...('memory' in answer &&
			(answer.memory === 'offered' || answer.memory === 'fresh' || answer.memory === 'unsupported')
				? { memory: answer.memory }
				: {}),
			...('owner' in answer && typeof answer.owner === 'string' && answer.owner.length <= 128
				? { owner: answer.owner }
				: {}),
			...('context' in answer ? { context: contextSize(answer.context) } : {}),
		}
	}
	/**
	 * One key or wheel input a live screen session asked for, in a private computer session opened
	 * with Full access. The engine checks the screen, the window and the person's own input again.
	 */
	async computerLiveInput(
		id: string,
		screenId: string,
		input: LiveInputRequest,
	): Promise<LiveInputReply> {
		const session = this.conversations.get(id)
		// Letting go of what is held is never refused for a grant that ended.
		const release = input.kind === 'release'
		if (
			!session?.computerSession ||
			(!release && !session.computerFullAccess) ||
			(!release && this.options.screenTaskFullAccess?.() !== true) ||
			session.computerClosing ||
			session.needsLoad ||
			!screenId
		)
			// Before the request is written: nothing went out. Any failure of the request itself may come
			// after the input went out, and stays what it is.
			throw new LiveInputNotSent('Full access ended. Reopen Computer Use.', 'grant')
		let reply: unknown
		try {
			reply = await session.client.request(
				'namzu/computer/live-input',
				// This app's own windows never take a live key or wheel input.
				{
					sessionId: session.runtimeSessionId,
					screenId,
					input: { ...input, exclude: [process.pid] },
				},
				0,
			)
		} catch (error) {
			// The engine's own refusal, which it marks as made before it sent anything. A lost connection
			// or any other failure carries no such mark: the input may have gone out.
			if (wasNotSent(error))
				throw new LiveInputNotSent(
					error instanceof Error && error.message ? error.message : 'The live input was refused.',
				)
			throw error
		}
		return readLiveInputReply(reply, input.kind)
	}
	/**
	 * Stops the live input a live screen session sent with this expiry. One still waiting, for the
	 * person's own input among others, does not go out; a drag that is running has its button lifted
	 * where it is. The input still answers its own request. Nothing is said back, and nothing is stopped
	 * when the conversation or its screen is gone.
	 */
	async computerLiveStop(id: string, screenId: string, expiresAt: number): Promise<void> {
		const session = this.conversations.get(id)
		if (!session?.computerSession || session.computerClosing || session.needsLoad || !screenId)
			return
		try {
			await session.client.request(
				'namzu/computer/live-stop',
				{ sessionId: session.runtimeSessionId, screenId, expiresAt },
				2_000,
			)
		} catch {
			// An older engine, or a closing session: the input ends on its own.
		}
	}
	/** Tells the engine that a live screen session ended, so that the conversation's later turns are
	 * ordinary ones. A screen that already gave way to another stays as it is. */
	async computerLiveEnd(id: string, screenId: string): Promise<void> {
		const session = this.conversations.get(id)
		if (!session?.computerSession || session.computerClosing || session.needsLoad || !screenId)
			return
		try {
			await session.client.request(
				'namzu/computer/live-end',
				{ sessionId: session.runtimeSessionId, screenId },
				2_000,
			)
		} catch {
			// An older engine, or a closing session.
		}
	}
	/** How many times the person pressed Escape on the keyboard, for a live voice session's stop. Only a
	 * count, and undefined whenever it cannot be read, so a missed reading never stops anything. */
	async computerLiveEscapes(
		id: string,
		screenId: string,
		/** The lease of what the live session holds down: this read renews it. */
		renew?: number,
	): Promise<number | undefined> {
		const session = this.conversations.get(id)
		if (!session?.computerSession || session.computerClosing || session.needsLoad || !screenId)
			return
		try {
			const reply = (await session.client.request(
				'namzu/computer/live-escapes',
				{
					sessionId: session.runtimeSessionId,
					screenId,
					...(renew === undefined ? {} : { renew }),
				},
				2_000,
			)) as unknown
			if (reply && typeof reply === 'object' && 'person' in reply) {
				const person = personActivity(reply.person)
				if (person) this.livePeople.set(screenId, person)
			}
			if (reply && typeof reply === 'object' && 'escapes' in reply) {
				const { escapes } = reply
				if (typeof escapes === 'number' && Number.isSafeInteger(escapes) && escapes >= 0)
					return escapes
			}
		} catch {
			// An older engine or a closing session: nothing to count.
		}
		return
	}
	/** What the last {@link computerLiveEscapes} of this live screen read of the person's own input. */
	takeLivePerson(screenId: string): PersonActivity | undefined {
		const person = this.livePeople.get(screenId)
		this.livePeople.delete(screenId)
		return person
	}
	async closeComputerSession(id: string): Promise<void> {
		const session = this.conversations.get(id)
		if (!session?.computerSession) return
		if (session.computerClosing) return session.computerClosing
		session.computerClosing = Promise.resolve().then(async () => {
			if (session.running) await this.cancel(id)
			await session.runSettled
			try {
				if (
					!session.needsLoad &&
					this.projects.get(session.view.projectId)?.view.status === 'ready'
				)
					await session.client.request('namzu/computer/session', {
						sessionId: session.runtimeSessionId,
						action: 'close',
					})
			} finally {
				this.computerGrants.delete(id)
				this.conversationAllows.delete(id)
				this.computerTurns.delete(id)
				for (const [key, file] of this.attachmentFiles)
					if (file.ownerId === id) this.attachmentFiles.delete(key)
				this.attachmentPreviews.forget(id)
				this.endPanes([id])
				this.conversations.delete(id)
			}
		})
		try {
			await session.computerClosing
		} finally {
			session.computerClosing = undefined
		}
	}
	private async createConversation(
		projectId: string,
		options: { overview?: true; computer?: true; worktree?: { baseBranch?: string } },
	): Promise<ConversationView> {
		this.assertNotPaused(projectId)
		const project = this.project(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		await this.assertSettingsUnchanged(project)
		this.assertPalAdmission(project.view.palId)
		const palId = project.view.palId
		if (options.computer && (palId || !project.client.supportsComputerSession()))
			throw new ExpectedHostAnswer('Computer Use needs an updated Namzu engine in a local project.')
		if (options.worktree) this.assertWorktreeOffered(project)
		if (palId)
			this.startingPalConversations.set(palId, (this.startingPalConversations.get(palId) ?? 0) + 1)
		try {
			// A conversation opened now reads the project's brief and helper choice as they are now.
			if (!palId) await this.sendProjectContext(project.client, projectId)
			const result = (await project.client.request('session/new', {
				cwd: project.view.path,
			})) as {
				sessionId: string
			}
			this.assertPalAdmission(palId)
			const fullAccess = options.computer && this.options.screenTaskFullAccess?.() === true
			if (options.computer) {
				if (
					typeof result?.sessionId !== 'string' ||
					!result.sessionId ||
					this.conversations.has(result.sessionId)
				)
					throw new ExpectedHostAnswer('Namzu did not return a new computer session.')
				const answer = (await project.client.request('namzu/computer/session', {
					sessionId: result.sessionId,
					action: 'open',
					...(fullAccess ? { fullAccess: true } : {}),
				})) as {
					sessionId?: string
					ephemeral?: boolean
					fullAccess?: boolean
				}
				if (answer?.sessionId !== result.sessionId || answer.ephemeral !== true)
					throw new ExpectedHostAnswer('Namzu could not start a temporary computer session.')
				if ((answer.fullAccess === true) !== !!fullAccess) {
					await project.client
						.request('namzu/computer/session', {
							sessionId: result.sessionId,
							action: 'close',
						})
						.catch(() => undefined)
					throw new ExpectedHostAnswer(
						'Full access needs a matching Namzu engine. Update the engine or turn off Full access.',
					)
				}
				this.metadataRead(project)
			}
			// The engine learns which conversation is the Overview before it takes a message.
			if (options.overview && !palId)
				await this.sendProjectContext(project.client, projectId, result.sessionId)
			const claim = project.view.palId
				? ((await project.client.request('namzu/pals/conversations/claim', {
						palId: project.view.palId,
						sessionId: result.sessionId,
					})) as { palGreeting?: ConversationView['palGreeting'] })
				: undefined
			this.assertPalAdmission(palId)
			// The worktree is made before the conversation is anywhere: without it there is none.
			if (options.worktree) {
				const assertCurrent = this.metadataRead(project)
				const checkout = await this.requestWorktree(project, result.sessionId, options.worktree)
				assertCurrent()
				this.checkouts.set(result.sessionId, checkout)
			}
			const view: ConversationView = {
				id: result.sessionId,
				title: options.overview ? projectChatTitle(project.view) : 'New conversation',
				projectId,
				updatedAt: new Date().toISOString(),
				...(options.overview && !project.view.palId ? { overview: true as const } : {}),
				...(project.view.palId ? { palId: project.view.palId } : {}),
				...(claim?.palGreeting ? { palGreeting: claim.palGreeting } : {}),
			}
			this.conversations.set(
				view.id,
				this.withTurnLedger({
					view,
					runtimeSessionId: view.id,
					hasPrompted: Boolean(project.view.palId),
					...(options.computer ? { computerSession: true as const } : {}),
					...(fullAccess ? { computerFullAccess: true as const } : {}),
					client: project.client,

					draft: '',
					projection: emptyThread(),
				}),
			)
			if (!options.computer) this.persistDesktop()
			return this.displayConversation(view)
		} finally {
			if (palId) {
				const remaining = (this.startingPalConversations.get(palId) ?? 1) - 1
				if (remaining) this.startingPalConversations.set(palId, remaining)
				else this.startingPalConversations.delete(palId)
			}
		}
	}
	async harnesses(projectId: string, sessionId?: string): Promise<HarnessView> {
		// The window reads this as soon as it lists a project, which can be before the sequential
		// restore has connected it or after its folder went. Say "nothing to choose yet" and let
		// the connection event bring the real answer; do not fail the read.
		// A connected project whose status is 'error' answers empty too: the failure itself is
		// reported by its connection event, not by this read.
		const known = this.projects.get(projectId)
		if (this.unconnectedProject(projectId) || known?.view.status === 'error')
			return { selected: 'namzu', locked: false, engines: [] }
		const project = this.project(projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		const session = sessionId ? this.session(sessionId) : undefined
		if (session && session.view.projectId !== projectId)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		if (session?.needsLoad) await this.reattach(session)
		const assertCurrent = this.metadataRead(project, session)
		const view = (await project.client.request(
			'namzu/harnesses/list',
			session ? { sessionId: session.runtimeSessionId } : {},
		)) as HarnessView
		assertCurrent()
		this.recordEngineTimings(view.timings)
		if (session) {
			if (session.view.harness !== view.selected)
				this.backgroundWork.invalidate(
					session.view.id,
					view.selected === 'namzu' ? { state: 'unknown' } : { state: 'unavailable' },
				)
			session.view.harness = view.selected
			this.persistDesktop()
		}
		return view
	}
	async selectHarness(sessionId: string, engine: HarnessView['selected']): Promise<HarnessView> {
		const session = this.session(sessionId)
		if (session.view.palId)
			throw new ExpectedHostAnswer('External engines are available in normal conversations only.')
		if (!['namzu', 'codex-cli', 'claude-code'].includes(engine))
			throw new Error('Namzu doesn’t know that assistant. Choose another one.')
		if (
			session.running ||
			session.admitting ||
			session.queue.some(willRun) ||
			this.changingPlugins.has(sessionId)
		)
			throw new ExpectedHostAnswer('Stop this reply before switching the assistant.')
		if (session.queue.length)
			throw new ExpectedHostAnswer(
				'Send or remove the waiting messages before you switch the assistant.',
			)
		this.changingPlugins.add(sessionId)
		session.selectionRevision = (session.selectionRevision ?? 0) + 1
		session.selectionPending = true
		const settleSelection = this.beginSelection(session)
		try {
			if (session.needsLoad) await this.reattach(session, { engine })
			const assertCurrent = this.metadataRead(this.project(session.view.projectId), session, true)
			const previousEngine = session.view.harness
			const previousSelection = session.providerSelection
			const view = (await session.client.request('namzu/harnesses/select', {
				sessionId: session.runtimeSessionId,
				engine,
			})) as HarnessView
			assertCurrent()
			this.recordEngineTimings(view.timings)
			if (session.view.harness !== view.selected)
				this.backgroundWork.invalidate(
					sessionId,
					view.selected === 'namzu' ? { state: 'unknown' } : { state: 'unavailable' },
				)
			session.view.harness = view.selected
			session.providers = undefined
			session.providerSelection =
				previousEngine === view.selected && previousSelection?.provider === view.selected
					? previousSelection
					: undefined
			session.providerSetupFailure = undefined
			if (view.selected !== 'namzu') {
				try {
					const providers = (await session.client.request('namzu/providers/status', {
						sessionId: session.runtimeSessionId,
					})) as ProviderView
					assertCurrent()
					this.captureProviderSelection(session, providers)
					session.providers = providers
				} catch {
					assertCurrent()
					// The engine ACK remains authoritative when follow-up metadata is unavailable.
					session.providerSetupFailure =
						'Namzu couldn’t load the models for this assistant. Try again, or choose a model. Your draft is kept.'
				}
			}
			this.persistDesktop()
			this.trackBackgroundWork(sessionId)
			return view
		} finally {
			session.selectionPending = false
			settleSelection()
			this.changingPlugins.delete(sessionId)
		}
	}
	private beginSelection(session: Conversation): () => void {
		let settle = () => {}
		const settled = new Promise<void>((resolve) => {
			settle = resolve
		})
		session.selectionSettled = settled
		return () => {
			if (session.selectionSettled === settled) session.selectionSettled = undefined
			settle()
		}
	}
	/** The engine list for a conversation, once any selection in flight has settled. */
	currentHarnesses(sessionId: string): Promise<HarnessView> {
		const projectId = this.session(sessionId).view.projectId
		return this.rereadCurrent(sessionId, () => this.harnesses(projectId, sessionId))
	}
	/** Runs a metadata read until it answers for the current selection; see `readCurrent`. */
	rereadCurrent<T>(sessionId: string | undefined, read: () => Promise<T>): Promise<T> {
		return readCurrent(read, () =>
			sessionId === undefined ? undefined : this.conversations.get(sessionId)?.selectionSettled,
		)
	}
	private metadataRead(project: Project, session?: Conversation, selecting = false): () => void {
		const client = project.client
		const runtimeId = session?.runtimeSessionId
		const revision = session?.selectionRevision ?? 0
		const assertCurrent = () => {
			if (
				this.closing ||
				this.projects.get(project.view.id) !== project ||
				project.view.status !== 'ready' ||
				(session && (session.client !== client || session.runtimeSessionId !== runtimeId))
			)
				throw new ConversationHostChangedError()
			if (
				session &&
				((session.selectionRevision ?? 0) !== revision ||
					Boolean(session.selectionPending) !== selecting)
			)
				throw new SupersededConversationSettingsError()
		}
		assertCurrent()
		return assertCurrent
	}
	private captureProviderSelection(session: Conversation, providers: ProviderView): void {
		const engine = session.view.harness
		if (
			engine &&
			engine !== 'namzu' &&
			(providers.selected?.id !== engine || !providers.selected.model)
		)
			throw new Error('This assistant didn’t report which model it uses. Choose a model again.')
		if (providers.selected)
			session.providerSelection = {
				provider: providers.selected.id,
				...(providers.selected.model ? { model: providers.selected.model } : {}),
			}
		session.providerSetupFailure = undefined
		this.persistDesktop()
	}
	/** The conversations being read for the window right now, by conversation. */
	private readonly openings = new Map<string, Promise<unknown>>()
	/**
	 * Waits for the first read of a conversation, which registers it. The window asks several things
	 * once, as it opens a conversation: none may be refused because that read is not over yet.
	 */
	private async firstRead(sessionId: string): Promise<void> {
		if (!this.conversations.has(sessionId))
			await this.openings.get(sessionId)?.catch(() => undefined)
	}
	async openConversation(
		projectId: string,
		sessionId: string,
	): Promise<{
		messages: ChatMessage[]
		partial: boolean
		thread?: ThreadState
	}> {
		const reading = this.readConversation(projectId, sessionId)
		this.openings.set(sessionId, reading)
		const opened = await reading.finally(() => {
			if (this.openings.get(sessionId) === reading) this.openings.delete(sessionId)
		})
		const session = this.conversations.get(sessionId)
		if (session) this.usedAt.set(session, Date.now())
		this.releaseIdleHistory()
		// A projection built again from history holds neither; what is still in force is listed.
		const allows = this.conversationAllows.get(sessionId)
		const apps = this.computerGrants.get(sessionId)?.view()
		if (!opened.thread || (!allows && !apps)) return opened
		return {
			...opened,
			thread: {
				...opened.thread,
				...(allows ? { conversationAllows: [...allows] } : {}),
				...(apps ? { computerApps: apps } : {}),
			},
		}
	}
	private async readConversation(
		projectId: string,
		sessionId: string,
	): Promise<{
		messages: ChatMessage[]
		partial: boolean
		thread?: ThreadState
	}> {
		this.assertConversationAvailable(sessionId)
		const existing = this.conversations.get(sessionId)
		if (existing && existing.view.projectId !== projectId)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		if (
			existing &&
			!existing.needsHistory &&
			this.projects.get(projectId)?.view.status === 'error'
		) {
			this.attachmentPreviews.touch(sessionId)
			return {
				messages: existing.projection.messages,
				partial: existing.projection.partial ?? false,
				thread: { ...existing.projection, turnLedger: existing.turn.snapshot() },
			}
		}
		const project = this.project(projectId)
		if (!existing) {
			const assertCurrent = this.metadataRead(project)
			const searched = this.recentSearchRows.get(sessionId)
			const matched = searched?.projectId === projectId ? searched : undefined
			const listed =
				project.conversationCatalogue?.get(sessionId) ??
				(matched
					? undefined
					: (await this.listConversations(projectId)).find((row) => row.id === sessionId))
			assertCurrent()
			this.assertConversationAvailable(sessionId)
			let view = listed ?? matched
			if (!view) throw new ExpectedHostAnswer('This conversation is no longer in this project.')
			const history = (await (listed
				? this.historyOf(project, sessionId)
				: project.client.request('namzu/conversations/history', {
						sessionId,
						archived: false,
					}))) as {
				messages: ChatMessage[]
				partial: boolean
				start?: number
				work?: HistoryWorkSnapshot
				usage?: unknown
				conversation?: {
					title?: unknown
					updatedAt?: unknown
					harness?: unknown
				}
				worktree?: unknown
			}
			assertCurrent()
			this.assertConversationAvailable(sessionId)
			const found = this.noteWorktree(sessionId, project, history.worktree)
			const metadata = history.conversation
			if (
				!listed &&
				typeof metadata?.title === 'string' &&
				typeof metadata.updatedAt === 'string'
			) {
				const harness =
					metadata.harness === 'codex-cli' || metadata.harness === 'claude-code'
						? metadata.harness
						: undefined
				view = {
					...view,
					title: withoutControls(metadata.title).slice(0, 4000),
					updatedAt: metadata.updatedAt,
					...(harness ? { harness } : {}),
				}
			}
			const record = this.withTurnLedger({
				view,
				runtimeSessionId: sessionId,
				hasPrompted: true,
				needsLoad: true,
				needsHistory: false,
				client: project.client,

				draft: '',
				projection: {
					...seedStoredUsage(
						restoreHistoryWork(emptyThread(), history.messages, history.work),
						history.usage,
					),
					partial: history.partial,
					historyStart: history.start,
				},
			})
			this.conversations.set(sessionId, record)
			this.persistDesktop()
			if (!listed || found) this.emit({ kind: 'conversation-updated', sessionId, view })
			this.onceUp(project.client, () => this.trackBackgroundWork(sessionId))
			// The words are not kept back for what can be undone: it arrives as an event of its own.
			this.onceUp(project.client, () => void this.refreshUndoQuietly(record))
			return {
				...history,
				messages: record.projection.messages,
				thread: { ...record.projection, turnLedger: record.turn.snapshot() },
			}
		}
		const executionRevision = existing.executionRevision ?? 0
		try {
			await this.restoreConversationHistory(existing)
		} catch (error) {
			// A reply that started meanwhile reads the history itself before it draws on it, so
			// the conversation can still be shown: wait for that read.
			if (
				(existing.executionRevision ?? 0) === executionRevision ||
				(existing.needsHistory && !existing.historyRead)
			)
				throw error
			await this.restoreConversationHistory(existing, true)
		}
		this.assertConversationAvailable(sessionId)
		this.attachmentPreviews.touch(sessionId)
		this.onceUp(existing.client, () => this.trackBackgroundWork(sessionId))
		// An unsent tab already owns its local draft and projection. Display it
		// immediately; readiness and metadata restore the exact engine/model
		// against its replacement runtime before admitting actions.
		// Active/transient sessions are rendered from their live UI projection.
		return {
			messages: existing.projection.messages,
			partial: existing.projection.partial ?? false,
			thread: { ...existing.projection, turnLedger: existing.turn.snapshot() },
		}
	}
	/**
	 * The scheduler writes to a scheduled run's conversation without this app hearing, so a
	 * conversation already read is read again. Null where there is nothing to replace.
	 */
	async rereadScheduledConversation(
		projectId: string,
		sessionId: string,
		waiting: unknown,
	): Promise<{ messages: ChatMessage[]; partial: boolean; thread: ThreadState } | null> {
		const session = this.conversations.get(sessionId)
		// One not read yet is read whole when it is opened.
		if (!session || session.view.projectId !== projectId || session.running || session.needsHistory)
			return null
		// A reply of the person's own that stopped here keeps its way on.
		const { retry, retryNotice } = session.projection
		if (
			waiting !== true &&
			(retry || (retryNotice && !/scheduled run is (waiting|still working)/i.test(retryNotice)))
		)
			return null
		const history = (await session.client.request('namzu/conversations/history', {
			sessionId: session.runtimeSessionId,
		})) as {
			messages: ChatMessage[]
			partial: boolean
			start?: number
			work?: HistoryWorkSnapshot
			usage?: unknown
		}
		if (this.conversations.get(sessionId) !== session || session.running) return null
		session.projection = {
			...seedStoredUsage(
				restoreHistoryWork(emptyThread(), history.messages, history.work),
				history.usage,
			),
			partial: history.partial,
			...this.queueView(session.queue),
			historyStart: history.start,
			...(waiting === true && retryNotice ? { retryNotice } : {}),
			...(session.projection.conversationAllows
				? { conversationAllows: session.projection.conversationAllows }
				: {}),
			// The window drops an event counted no higher than what it holds.
			revision: session.projection.revision + 1,
		}
		// A run that went on leaves the engine's own copy of the conversation behind.
		if (waiting !== true) session.needsLoad = true
		// What the conversation offers now comes with what it holds. A check that fails leaves it
		// as above, and opening the conversation asks again.
		await this.refreshRetry(session).catch(() => undefined)
		return {
			messages: session.projection.messages,
			partial: history.partial,
			thread: { ...session.projection, turnLedger: session.turn.snapshot() },
		}
	}
	/** When each loaded conversation was last on screen or at work. */
	private readonly usedAt = new WeakMap<Conversation, number>()
	/** What was on screen at the last look: it was in use until then. */
	private shownBefore: ReadonlySet<string> = new Set()
	private releaseTimer: ReturnType<typeof setTimeout> | undefined
	/**
	 * Lets go of the history of conversations nobody has on screen and nothing is happening in: those
	 * beyond the newest few, and any left alone for hours. It is read again when the conversation is
	 * opened or goes on, as after a restart.
	 */
	private releaseIdleHistory(): void {
		clearTimeout(this.releaseTimer)
		this.releaseTimer = undefined
		if (this.closing) return
		const now = Date.now()
		const shown = new Set([
			...(this.options.viewedConversations?.() ?? []),
			...(this.options.conversationsOpen?.() ?? []),
		])
		const idle: { session: Conversation; since: number }[] = []
		for (const [id, session] of this.conversations) {
			const inUse = shown.has(id) || !this.mayRelease(session)
			if (inUse || this.shownBefore.has(id) || !this.usedAt.has(session))
				this.usedAt.set(session, now)
			if (!inUse) idle.push({ session, since: this.usedAt.get(session) as number })
		}
		this.shownBefore = shown
		idle.sort((a, b) => a.since - b.since)
		let next: number | undefined
		for (const [at, { session, since }] of idle.entries()) {
			if (at < idle.length - KEPT_LOADED_CONVERSATIONS || now - since >= IDLE_RELEASE_MS)
				mainActivity.run('releaseHistory', () => this.releaseHistory(session))
			else next ??= since + IDLE_RELEASE_MS
		}
		if (next === undefined) return
		this.releaseTimer = setTimeout(() => this.releaseIdleHistory(), next - now)
		this.releaseTimer.unref?.()
	}
	/** Loaded, saved by the engine, and nothing of it exists only here. */
	private mayRelease(session: Conversation): boolean {
		const { view, projection, turn } = session
		const project = this.projects.get(view.projectId)
		const background = this.backgroundWork.snapshot()[view.id]
		return (
			!session.computerSession &&
			!view.palId &&
			session.hasPrompted &&
			!session.needsHistory &&
			project?.view.status === 'ready' &&
			!session.running &&
			!session.admitting &&
			!session.preparing &&
			!session.starting &&
			!session.reattaching &&
			!session.historyRead &&
			!session.selectionPending &&
			!session.takingInCall &&
			!session.liveInputCalls?.size &&
			!session.queue.length &&
			!session.permissions.size &&
			!projection.retry?.awaitsNetwork &&
			// The sidebar marks a failed reply from the loaded history.
			!projection.error &&
			!turn.liveInputs.size &&
			!projection.running &&
			!projection.permissions.length &&
			!this.changingPlugins.has(view.id) &&
			!this.heldThreadNews.has(view.id) &&
			!this.workflowEndedWhileBusy.has(view.id) &&
			!this.workEndedWhileBusy.has(view.id) &&
			!(background?.state === 'known' && background.runningCount > 0) &&
			!(view.overview && this.threadsAtWork(view.projectId) > 0) &&
			// Words the disk refused are only here.
			projection.unsavedSince === undefined &&
			// An answer in it shows the engine has its journal; a message marked unsent is only here.
			projection.messages.some((message) => message.role === 'assistant') &&
			!projection.messages.some((message) => message.unsent)
		)
	}
	private releaseHistory(session: Conversation): void {
		const empty = emptyThread()
		session.projection = {
			...session.projection,
			messages: empty.messages,
			timeline: empty.timeline,
			turn: empty.turn,
			turns: empty.turns,
			tools: empty.tools,
			activeToolIds: empty.activeToolIds,
			liveInputs: empty.liveInputs,
			reasoning: empty.reasoning,
			responding: empty.responding,
			asked: undefined,
			activeReasoningId: undefined,
			priorThoughtId: undefined,
			computerFrames: undefined,
			computerSteps: undefined,
			unanswered: undefined,
			unplacedOutcomes: undefined,
			unplacedChoices: undefined,
			choiceBefore: undefined,
			compaction: undefined,
			activity: undefined,
			providerWait: undefined,
			partial: undefined,
			historyStart: undefined,
			historyWorkPartial: undefined,
		}
		session.needsHistory = true
		this.attachmentPreviews.forget(session.view.id)
		this.publish({ kind: 'conversation-released', sessionId: session.view.id })
	}
	/** Now, or once an engine that sleeps is up; never where it does not come up. */
	private onceUp(client: RuntimeClient, work: () => void): void {
		if (client.isSleeping?.() !== true) {
			work()
			return
		}
		void client.ready().then(
			() => {
				if (!this.closing) work()
			},
			() => undefined,
		)
	}
	/** The reads of a conversation's log that go on, and the one made ahead of its opening. */
	private readonly logReads = new Map<string, LogRead>()
	private aheadRead:
		| { read: LogRead; revision: number; drop: ReturnType<typeof setTimeout> }
		| undefined
	/**
	 * What the log of a project's conversation says, its newest turns first where the log is long.
	 * While the project's engine sleeps, one that is up reads it, by the same rules and under that
	 * folder's own trust: an engine that sleeps has nothing going on that its log does not hold.
	 */
	private readLog(project: Project, runtimeId: string): LogRead {
		const { client, view } = project
		const sleeping = client.isSleeping?.() === true
		const reader = sleeping && !view.palId && view.trusted ? this.historyReader() : undefined
		let recent: Promise<unknown>
		let whole: Promise<unknown>
		if (reader) {
			// Settings that are not those the person trusted are for the own engine's start to find out.
			const changed = this.settingsChangedSinceTrust(view.path)
			const ask = async (newest: boolean) => {
				if ((await changed).length > 0) throw new Error('The settings of the folder changed.')
				return reader.request(
					'namzu/folders/history',
					{
						folder: view.path,
						sessionId: runtimeId,
						...(newest ? { recent: true } : {}),
					},
					FOLDER_HISTORY_MS,
				)
			}
			recent = ask(true).catch(() => undefined)
			whole = recent.then(() => ask(false))
		} else {
			recent =
				!sleeping && !view.palId && client.supportsRecentHistory?.()
					? client
							.request('namzu/conversations/recent', { sessionId: runtimeId })
							.catch(() => undefined)
					: Promise.resolve(undefined)
			whole = recent.then(() => this.ownHistory(client, runtimeId))
		}
		// Read ahead, it may never be asked for.
		whole.catch(() => undefined)
		return { client, runtimeId, borrowed: Boolean(reader), recent, whole }
	}
	private ownHistory(client: RuntimeClient, runtimeId: string): Promise<unknown> {
		return client.request('namzu/conversations/history', { sessionId: runtimeId })
	}
	/** What `readLog` tells of it in the end; `session` is the conversation here, once there is one. */
	private async historyOf(
		project: Project,
		sessionId: string,
		session?: Conversation,
	): Promise<unknown> {
		const runtimeId = session?.runtimeSessionId ?? sessionId
		const ahead = this.aheadRead
		const taken =
			ahead?.read.client === project.client &&
			ahead.read.runtimeId === runtimeId &&
			ahead.revision === (session?.executionRevision ?? 0) &&
			!session?.running
		if (taken) this.dropReadAhead()
		const read = taken ? ahead.read : this.readLog(project, runtimeId)
		this.logReads.set(sessionId, read)
		// Everything else the conversation is opened with needs its own engine, which starts now.
		if (read.borrowed) void project.client.ready().catch(() => undefined)
		try {
			return await read.whole.catch((error) => {
				if (!read.borrowed) throw error
				// Its own engine reads what the other could not, and says why it cannot be read.
				return this.ownHistory(project.client, runtimeId)
			})
		} finally {
			if (this.logReads.get(sessionId) === read) this.logReads.delete(sessionId)
		}
	}
	private dropReadAhead(): void {
		clearTimeout(this.aheadRead?.drop)
		this.aheadRead = undefined
	}
	/**
	 * The person pressed down on a conversation, or on a project for its chat: its log is read while
	 * the press ends and the window gets there. Only what is not held here is read, and it is let go
	 * of when nothing opens it: an engine that sleeps is not started for a press that may be a drag.
	 */
	readAhead(projectId: unknown, conversationId?: unknown): void {
		const project = this.projects.get(String(projectId))
		if (this.closing || project?.view.status !== 'ready' || !project.view.trusted) return
		if (project.view.palId || this.removingProjects.has(project.view.id)) return
		const session =
			conversationId === undefined
				? [...this.conversations.values()].find(
						({ view }) => view.projectId === project.view.id && view.overview === true,
					)
				: this.conversations.get(String(conversationId))
		const id = session?.view.id ?? String(conversationId)
		if (
			session
				? session.view.projectId !== project.view.id ||
					!session.needsHistory ||
					session.running ||
					session.historyRead
				: !project.conversationCatalogue?.has(id)
		)
			return
		const runtimeId = session?.runtimeSessionId ?? id
		if (this.logReadOf(id)?.client === project.client) return
		if (project.client.isSleeping?.() && !this.historyReader()) return
		this.dropReadAhead()
		const drop = setTimeout(() => this.dropReadAhead(), READ_AHEAD_MS)
		drop.unref?.()
		this.aheadRead = {
			read: this.readLog(project, runtimeId),
			revision: session?.executionRevision ?? 0,
			drop,
		}
	}
	/** The read of this conversation's log that goes on, its opening's own or the one made ahead. */
	private logReadOf(sessionId: string): LogRead | undefined {
		const ahead = this.aheadRead?.read
		const runtimeId = this.conversations.get(sessionId)?.runtimeSessionId ?? sessionId
		return this.logReads.get(sessionId) ?? (ahead?.runtimeId === runtimeId ? ahead : undefined)
	}
	/** The newest turns of a conversation being read, as soon as they are there, for the window to draw. */
	private async recentTold(read: LogRead, projectId: string, sessionId: string) {
		const recent = (await read.recent) as SavedHistory | null | undefined
		const session = this.conversations.get(sessionId)
		if (this.closing || !Array.isArray(recent?.messages) || session?.running) return null
		if (this.projects.get(projectId)?.view.trusted !== true) return null
		if (session && (session.view.projectId !== projectId || !session.needsHistory)) return null
		const thread = restoredThread(session?.projection ?? emptyThread(), {
			...recent,
			partial: false,
		})
		return { messages: thread.messages, partial: false, thread }
	}
	/** An engine that is up and tells the chats of any folder, one with nothing to answer first. */
	private historyReader(): RuntimeClient | undefined {
		const up = [
			...[...this.projects.values()].flatMap(({ view, client }) =>
				view.status === 'ready' ? [client] : [],
			),
			...(this.registryClient ? [this.registryClient] : []),
		].filter((client) => client.isSleeping?.() === false && client.supportsFolderHistory?.())
		return up.find((client) => client.pendingCount() === 0) ?? up[0]
	}
	/**
	 * Durable display does not require a provider context. Share the exact owned read with admission.
	 * `starting`: the reply about to be drawn on this history is what asks for it.
	 */
	private async restoreConversationHistory(session: Conversation, starting = false): Promise<void> {
		if (!session.needsHistory) return
		const project = this.project(session.view.projectId)
		const assertCurrent = this.metadataRead(project, session, Boolean(session.selectionPending))
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const executionRevision = session.executionRevision ?? 0
		const selectionRevision = session.selectionRevision ?? 0
		const pending = session.historyRead
		if (
			pending?.client === client &&
			pending.runtimeId === runtimeId &&
			pending.executionRevision === executionRevision &&
			pending.selectionRevision === selectionRevision
		)
			return await pending.promise
		const promise = (async () => {
			let history: SavedHistory
			try {
				history = (await this.historyOf(project, session.view.id, session)) as typeof history
			} catch (error) {
				// A first turn cut off before the engine wrote anything leaves no log to read. What the
				// app already shows stays, and the conversation continues in a fresh engine session. A
				// conversation that already had a reply and has lost its journal is gone, not cut off: the
				// error reaches the window, which closes the tab.
				if (
					!(
						session.hasPrompted &&
						!session.view.replied &&
						error instanceof Error &&
						error.message.includes('does not belong to this project')
					)
				)
					throw error
				assertCurrent()
				session.hasPrompted = false
				session.needsHistory = false
				this.emitConversationView(session)
				return
			}
			assertCurrent()
			if (
				this.conversations.get(session.view.id) !== session ||
				(session.executionRevision ?? 0) !== executionRevision ||
				(session.running && !starting)
			)
				throw new ExpectedHostAnswer('This conversation changed while opening. Open it again.')
			if (this.noteWorktree(session.view.id, project, history.worktree))
				this.emitConversationView(session)
			const attachmentIds = this.attachmentPreviews.forget(session.view.id)
			if (attachmentIds.length)
				this.emit({
					kind: 'attachment-previews-evicted',
					sessionId: session.view.id,
					attachmentIds,
				})
			session.projection = restoredThread(session.projection, history)
			session.needsHistory = false
			// The words are not kept back for what can be undone: it arrives as an event of its own.
			this.onceUp(client, () => void this.refreshUndoQuietly(session))
		})()
		const reading = {
			client,
			runtimeId,
			executionRevision,
			selectionRevision,
			promise,
		}
		session.historyRead = reading
		try {
			await promise
		} finally {
			if (session.historyRead === reading) session.historyRead = undefined
		}
	}
	/** Readiness is separate from display; actions still perform their own fresh admission. */
	async readyConversation(projectId: string, sessionId: string): Promise<void> {
		const session = this.conversations.get(sessionId)
		if (!session) throw new ExpectedHostAnswer('Open this conversation first.')
		if (session.view.projectId !== projectId)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		const project = this.project(projectId)
		if (session.needsLoad)
			await this.reattach(session).catch((error) => {
				throw goneRowRead(session, error)
			})
		const assertCurrent = this.metadataRead(project, session)
		if (session.running || session.admitting) return
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const executionRevision = session.executionRevision ?? 0
		const selectionRevision = session.selectionRevision ?? 0
		const pending = session.readyRead
		if (
			pending?.client === client &&
			pending.runtimeId === runtimeId &&
			pending.executionRevision === executionRevision &&
			pending.selectionRevision === selectionRevision
		)
			return await pending.promise
		const promise = Promise.all([this.readTasksSnapshot(session), this.refreshRetry(session)]).then(
			() => {
				assertCurrent()
				if ((session.executionRevision ?? 0) !== executionRevision || session.running)
					throw new OvertakenReadError(
						'This reply changed while it was loading. Open the conversation again.',
					)
			},
		)
		const reading = {
			client,
			runtimeId,
			executionRevision,
			selectionRevision,
			promise,
		}
		session.readyRead = reading
		try {
			await promise
		} finally {
			if (session.readyRead === reading) session.readyRead = undefined
		}
	}
	private runtimeSession(project: Project, runtimeId: string): Conversation | undefined {
		return [...this.conversations.values()].find(
			(session) =>
				session.view.projectId === project.view.id &&
				session.client === project.client &&
				session.runtimeSessionId === runtimeId,
		)
	}
	private async reattach(
		session: Conversation,
		requested?: {
			engine: HarnessView['selected']
			provider?: string
			model?: string
		},
	): Promise<void> {
		if (!session.needsLoad) return
		if (session.computerSession)
			throw new ExpectedHostAnswer(
				'The computer session ended when the engine disconnected. Start a new one.',
			)
		// One load per conversation in flight: a second caller joins the first one's promise. The
		// check comes before the folder read, which takes real time, and again after it, because the
		// load that was running when this caller arrived may have finished while it waited.
		if (session.reattaching) return await session.reattaching
		await this.assertSettingsUnchanged(this.project(session.view.projectId))
		if (!session.needsLoad) return
		if (session.reattaching) return await session.reattaching
		const project = this.project(session.view.projectId)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		const client = session.client
		const selectionRevision = session.selectionRevision ?? 0
		const engine = requested?.engine ?? session.view.harness
		const draftChoice = session.draftSettings?.choice
		const chosen =
			requested !== undefined
				? requested.model
					? {
							provider: requested.provider ?? requested.engine,
							model: requested.model,
						}
					: undefined
				: draftChoice?.provider !== undefined &&
						(draftChoice.provider === engine ||
							((!engine || engine === 'namzu') &&
								!['codex-cli', 'claude-code'].includes(draftChoice.provider)))
					? draftChoice
					: session.providerSelection
		// A saved model on a service the live list no longer has (a sign-in that expired) is not
		// sent to the engine: it would refuse it. The conversation opens on what the engine runs now.
		const live = session.providers ?? project.providers
		const choice =
			requested === undefined &&
			chosen &&
			live &&
			live.available.length > 0 &&
			!['codex-cli', 'claude-code'].includes(chosen.provider) &&
			!live.available.some((item) => item.id === chosen.provider)
				? undefined
				: chosen
		// Opening the conversation must work without it; sending on another model must not.
		session.missingModel = choice === undefined && chosen ? chosen : undefined
		const stillOwned = () => {
			if ((session.selectionRevision ?? 0) !== selectionRevision)
				throw new SupersededConversationSettingsError()
			if (session.client !== client || project.view.status !== 'ready')
				throw new ExpectedHostAnswer('The connection changed while reopening this conversation.')
		}
		const operation = (async () => {
			if (session.hasPrompted) await this.restoreConversationHistory(session)
			if (session.hasPrompted) {
				stillOwned()
				try {
					await client.request('session/load', {
						sessionId: session.runtimeSessionId,
						cwd: project.view.path,
					})
				} catch (error) {
					// The engine already holds this conversation on this connection: it is open, which
					// is what the load was for.
					if (!(error instanceof Error && error.message.includes(ENGINE_ALREADY_OPEN))) throw error
				}
			} else {
				// A never-started session has no durable CLI history to load. Keep
				// its UI/draft owner and create only its replacement runtime slot.
				if (session.replacement?.client !== client) {
					const worktree = this.checkouts.get(session.view.id)
					// Asked of the engine also when this app has no record: the engine may hold one
					// that was lost here, and the replacement would then work in the project folder.
					const mayHaveWorktree =
						worktree !== undefined ||
						(project.view.worktrees === true &&
							project.view.trusted &&
							!project.view.isChat &&
							!project.view.palId &&
							!session.computerSession &&
							!session.view.overview)
					if (worktree && !project.view.worktrees)
						throw Object.assign(new ExpectedHostAnswer(WORKTREE_UNSUPPORTED), { notSent: true })
					const result = (await client.request('session/new', {
						cwd: project.view.path,
					})) as { sessionId: string }
					stillOwned()
					if (typeof result.sessionId !== 'string' || !result.sessionId)
						throw new Error('Namzu returned an invalid conversation identity.')
					const owner = this.runtimeSession(project, result.sessionId)
					if (owner && owner !== session)
						throw new Error('Namzu returned an identity owned by another conversation.')
					// The replacement takes the worktree before anything is asked of it: without
					// it the engine would work in the project folder.
					if (mayHaveWorktree) {
						const taken = await client
							.request('namzu/conversations/checkout', {
								sessionId: result.sessionId,
								from: session.runtimeSessionId,
							})
							.catch((error: Error) => {
								throw Object.assign(error, { notSent: true })
							})
						stillOwned()
						if (this.noteWorktree(session.view.id, project, taken)) {
							if (!worktree) this.emitConversationView(session)
						} else if (worktree && !taken)
							throw Object.assign(new ExpectedHostAnswer(WORKTREE_MISSING), {
								notSent: true,
							})
					}
					session.runtimeSessionId = result.sessionId
					this.backgroundWork.invalidate(session.view.id)
					session.replacement = { client, id: result.sessionId }
					// The engine knows the project's chat by its id, which is another one from here on.
					if (session.view.overview && !session.view.palId)
						await this.sendProjectContext(client, project.view.id, result.sessionId)
				}
				if (session.view.palId)
					await client.request('namzu/pals/conversations/claim', {
						palId: session.view.palId,
						sessionId: session.runtimeSessionId,
					})
				if (engine && engine !== 'namzu') {
					const restored = (await client.request('namzu/harnesses/select', {
						sessionId: session.runtimeSessionId,
						engine,
					})) as HarnessView
					stillOwned()
					if (restored.selected !== engine)
						throw new Error('Namzu couldn’t reopen this assistant. Your draft is kept.')
					if (choice?.provider === engine && choice.model) {
						await client.request('namzu/providers/select', {
							sessionId: session.runtimeSessionId,
							provider: choice.provider,
							model: choice.model,
						})
						stillOwned()
						session.providerSelection = {
							provider: choice.provider,
							model: choice.model,
						}
						session.providerSetupFailure = undefined
					} else if (requested) {
						// Explicit engine choice is confirmed independently of optional model metadata.
						session.providerSelection = undefined
					} else {
						throw new Error(
							session.providerSetupFailure ??
								'Choose a model for this engine again. Your draft is retained.',
						)
					}
					session.view.harness = engine
					this.backgroundWork.invalidate(session.view.id)
				} else if (requested) {
					const restored = (await client.request('namzu/harnesses/select', {
						sessionId: session.runtimeSessionId,
						engine: requested.engine,
					})) as HarnessView
					stillOwned()
					if (restored.selected !== requested.engine)
						throw new Error('Namzu couldn’t reopen this assistant. Your draft is kept.')
					session.view.harness = requested.engine
					this.backgroundWork.invalidate(session.view.id)
				}
				if (
					(!engine || engine === 'namzu') &&
					choice?.model &&
					!['codex-cli', 'claude-code'].includes(choice.provider)
				) {
					await client.request('namzu/providers/select', {
						sessionId: session.runtimeSessionId,
						provider: choice.provider,
						model: choice.model,
					})
					stillOwned()
					session.providerSelection = {
						provider: choice.provider,
						model: choice.model,
					}
				}
				// Auto the person chose before the runtime restarted. A runtime that can no longer
				// route (the routing block was removed) leaves the conversation on its model; the next
				// send asks for Auto again and says why it cannot.
				if (
					(!engine || engine === 'namzu') &&
					!session.view.palId &&
					session.draftSettings?.autoRouting === true
				) {
					try {
						await client.request('namzu/providers/select_auto', {
							sessionId: session.runtimeSessionId,
						})
					} catch {
						stillOwned()
					}
				}
			}
			// A new engine process holds nothing: it is handed what the person chose before.
			if (this.conversationAllows.has(session.view.id))
				await this.sendConversationAllows(session).catch((error) => {
					// Late is not refused: what the engine may still take stays listed.
					if (unanswered(error)) return
					this.conversationAllows.delete(session.view.id)
					this.announceConversationAllows(session.view.id)
				})
			stillOwned()
			session.needsLoad = false
			session.restorePending = false
			session.replacement = undefined
			session.turn.restartLoaded()
			this.persistDesktop()
		})()
		session.reattaching = operation
		try {
			await operation
		} finally {
			if (session.reattaching === operation) session.reattaching = undefined
		}
	}
	/**
	 * One automatic attempt after the host dropped. It either clears the loss (new connection,
	 * stale error gone) or leaves the notice with a Reconnect button; it never loops.
	 */
	/** Restarts an engine that stopped answering, then reads where the account's folder stands. */
	private async recoverStuckEngine(project: Project): Promise<void> {
		const { id } = project.view
		if (this.restartingProjects.has(id)) return
		try {
			await this.restartConnection(project)
		} catch {
			// The restart did not finish: the button state is already on screen; try the ordinary
			// way back once.
			if (this.options.autoReconnect && this.projects.get(id) === project)
				await this.reconnectAfterLoss(id)
		}
		void this.sayIfHomeChanged()
	}
	/** Says plainly when the account's Namzu folder no longer matches the one this app runs with. */
	private async sayIfHomeChanged(): Promise<void> {
		const saved = await readSavedHome().catch(() => undefined)
		if (this.closing || saved === undefined) return
		const change = homeChange(process.env.NAMZU_HOME, saved)
		if (change) this.emit({ kind: 'home-notice', text: homeChangeText(change) })
	}

	/**
	 * The computer woke or was unlocked: a project whose engine connection was lost while it slept
	 * is reconnected once, and every window reads its sign-ins again. Nothing is shown as an error.
	 */
	async recheckAfterWake(): Promise<void> {
		if (this.closing) return
		const lost = [...this.projects.values()].filter(
			(project) => project.view.status === 'error' && !project.view.missing,
		)
		await Promise.all(
			lost.map((project) => this.reconnectAfterLoss(project.view.id).catch(() => undefined)),
		)
		if (!this.closing) this.emit({ kind: 'providers-changed' })
		this.continueAfterOutage()
	}

	/**
	 * The network is back. A reply still being closed, or whose status is not read yet, is looked at
	 * again once it is, so the return is remembered and not only acted on.
	 */
	private continueAfterOutage(): void {
		if (this.closing) return
		for (const session of this.conversations.values()) {
			// A reply still going has met no outage yet: a return before one says nothing about it.
			if (session.running && !session.projection.stopReason) continue
			session.networkReturned = true
			this.continueWaiting(session)
		}
	}
	/**
	 * A reply an outage stopped goes on, once, as its Try again button would send it. Which replies
	 * those are is the engine's to say.
	 */
	private continueWaiting(session: Conversation): void {
		const retry = session.projection.retry
		if (
			this.closing ||
			!session.networkReturned ||
			!retry?.awaitsNetwork ||
			session.running ||
			session.admitting ||
			this.conversations.get(session.view.id) !== session ||
			this.projects.get(session.view.projectId)?.view.status !== 'ready'
		)
			return
		session.networkReturned = false
		const mode = this.draftSettings(session.view.id).options?.permissionMode
		void this.retryTurn(
			session.view.id,
			retry.turnId,
			retry.checkpointId,
			mode ? { permissionMode: mode } : undefined,
			true,
		).catch((error: unknown) => {
			try {
				this.diagnostics?.record('cli_notice', { operation: 'continueAfterOutage', error })
			} catch {
				/* The card and its button are still there. */
			}
		})
	}

	private async reconnectAfterLoss(projectId: string): Promise<void> {
		const lost = this.projects.get(projectId)
		if (!lost || this.closing) return
		if (this.options.environment?.paused(projectId)) return
		lost.view.reconnecting = true
		this.emit({ kind: 'connection', project: { ...lost.view } })
		let next: ProjectView | undefined
		try {
			next = await this.reconnect(projectId)
		} catch {
			next = undefined
		}
		const current = this.projects.get(projectId)
		if (!current || this.closing) return
		if (next?.status === 'ready') return
		// Still down: keep the conversation, stop saying "reconnecting", offer the button.
		current.view.lost = true
		current.view.reconnecting = undefined
		this.emit({ kind: 'connection', project: { ...current.view } })
	}
	/** The connection is back: the line that said it was lost no longer describes anything. */
	private clearLostErrors(projectId: string): void {
		for (const session of this.conversations.values()) {
			if (session.view.projectId !== projectId || !session.connectionLost) continue
			session.connectionLost = false
			this.state(session, undefined, undefined, true)
		}
	}
	/** The sentence for a project whose folder was moved or deleted while Namzu had it open. */
	private folderMissingMessage(path: string): string {
		return `This folder no longer exists: ${path}`
	}
	/**
	 * A folder that vanished is not an untrusted folder: say so before any trust check can. The
	 * project becomes a failed one that names the missing path; the window offers to locate it or
	 * remove the project.
	 */
	private assertFolderPresent(projectId: string): void {
		const project = this.projects.get(projectId)
		if (!project || project.view.status !== 'ready' || existsSync(project.view.path)) return
		this.markFolderMissing(project)
		throw new ExpectedHostAnswer(project.view.error)
	}
	private markFolderMissing(project: Project): void {
		project.view.missing = true
		project.view.status = 'error'
		project.view.error = this.folderMissingMessage(project.view.path)
		// Closing the host reports the failed project to every window.
		void this.closeClient(project.client)
	}
	private readonly restartingProjects = new Map<string, Promise<ProjectView>>()

	// Project settings, Advanced: pause and resume. A paused project has no engine and takes no work.
	private assertNotPaused(projectId: string): void {
		if (this.options.environment?.paused(projectId))
			throw new ExpectedHostAnswer(PROJECT_PAUSED_ERROR)
	}
	/** Stops the project's engine. Refused while a reply or a question is open: nothing is cut off. */
	async stopForPause(id: string): Promise<void> {
		// A restart still under way finishes first; a project that is not connected has nothing to stop.
		await this.restartingProjects.get(id)?.catch(() => undefined)
		const project = this.projects.get(id)
		if (!project) return
		const busy = [...this.conversations.values()].some(
			(s) => s.view.projectId === id && (s.running || !!s.admitting || s.permissions.size > 0),
		)
		if (busy)
			throw new ExpectedHostAnswer(
				'Wait for the reply in progress to finish, or stop it, then pause.',
			)
		// Working threads are held first, so each carries on from where it was when resumed.
		if ((await this.threadsNow(project)) > 0) {
			// Nothing of a project being paused starts a reply.
			this.writeHeldThreadNews(id)
			try {
				await project.client.request('namzu/project/threads/pause', {
					projectId: id,
					paused: true,
				})
			} catch (error) {
				this.diagnostics?.record('ipc_failed', { operation: 'namzu/project/threads/pause', error })
				throw new ExpectedHostAnswer(
					'Namzu could not pause this project’s threads, so the project was not paused. Try again.',
				)
			}
			this.noteThreadWork(id, 0)
		}
		project.view.status = 'error'
		project.view.error = PROJECT_PAUSED_ERROR
		this.emit({ kind: 'connection', project: { ...project.view } })
		await this.closeClient(project.client)
	}
	/** Brings a resumed project's engine back; a paused project is not "ready", so it is looked up as it is. */
	async startAfterPause(id: string): Promise<ProjectView> {
		const project = this.projects.get(id)
		if (!project) throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		return this.restartConnection(project)
	}
	/** A project that was paused when Namzu last closed stays stopped once it has been opened again. */
	async stopIfPaused(path: string): Promise<void> {
		for (const [id, project] of [...this.projects])
			if (project.view.path === path && this.options.environment?.paused(id)) {
				try {
					await this.stopForPause(id)
				} catch {
					// A reply in progress at start-up cannot be; the pause then waits for the next start.
				}
			}
	}
	/** What keeps a project's engine awake right now, or undefined when nothing does. */
	private awakeReason(project: Project): string | undefined {
		const { id } = project.view
		if (this.closing || project.view.status !== 'ready' || project.view.palId) return 'not-ordinary'
		if (this.removingProjects.has(id) || this.restartingProjects.has(id)) return 'changing'
		if (this.options.environment?.paused(id)) return 'paused'
		if (project.client.isSleeping?.() || project.client.pendingCount() > 0) return 'busy'
		// A watched pull request is asked about every minute.
		const sessions = [...this.conversations.values()].filter((s) => s.view.projectId === id)
		// A watch set from a worktree names its conversation, not the project.
		const watched = this.options.prWatched
		if (watched?.(id) || sessions.some((s) => watched?.(conversationFilesId(s.view.id))))
			return 'watch'
		if (sessions.some((s) => s.computerSession && !s.needsLoad)) return 'computer'
		if (projectBusyReason(project.view.name, sessions, this.changingPlugins) !== undefined)
			return 'reply'
		// The engine remembers which replies wait for the network.
		if (sessions.some((s) => s.projection.retry?.awaitsNetwork)) return 'network'
		if (this.threadsAtWork(id) > 0) return 'threads'
		for (const s of sessions)
			if (
				s.historyRead ||
				s.readyRead ||
				this.archivingConversations.has(s.view.id) ||
				this.pendingConversationRemovals.has(s.view.id)
			)
				return 'reading'
		if (this.options.terminalsOpen?.(id)) return 'terminal'
		for (const viewer of this.computerViewers.values())
			if (viewer.client === project.client) return 'viewer'
		return undefined
	}
	/**
	 * Stops one project's engine and keeps everything about the project: its conversations are
	 * marked to be loaded again, and the next request of any kind starts the engine and waits for
	 * it. Refused, with false, while a reply, a question, a terminal, a background job, a workflow or
	 * an agent is alive in it, so nothing is cut off.
	 */
	async sleepProject(id: string, reason: 'idle' | 'cap' | 'memory' | 'restored'): Promise<boolean> {
		const project = this.projects.get(id)
		if (!project || this.awakeReason(project)) return false
		const { client } = project
		const sessions = [...this.conversations.values()].filter(
			(s) => s.view.projectId === id && s.client === client,
		)
		// Background jobs, workflow runs and agents belong to a loaded conversation; any that runs, or
		// cannot be told, keeps the engine awake. A background agent may say nothing for hours: it
		// waits for the network without a limit.
		for (const session of sessions) {
			if (session.needsLoad || !this.mayHaveJobs(session)) continue
			try {
				const jobs = await client.request(
					'namzu/jobs/list',
					{ sessionId: session.runtimeSessionId },
					8_000,
				)
				if (!Array.isArray(jobs) || jobs.some((job) => job?.status === 'running')) return false
				let reply: { runs?: unknown } | undefined
				if (client.supportsWorkflows()) {
					reply = (await client.request(
						'namzu/workflows/list',
						{ sessionId: session.runtimeSessionId },
						8_000,
					)) as { runs?: unknown } | undefined
					if (
						!Array.isArray(reply?.runs) ||
						reply.runs.some((run: { status?: unknown }) => run?.status === 'running')
					)
						return false
				}
				// Only a reply starts an agent.
				if (session.hasPrompted && this.offersAgents(session.view.id)) {
					const agents = (await client.request(
						'namzu/agents/list',
						{ sessionId: session.runtimeSessionId },
						8_000,
					)) as { live?: unknown } | undefined
					// A held thread's row reads as running too; threads are asked about below.
					if (
						!Array.isArray(agents?.live) ||
						agents.live.some(
							(agent: { running?: unknown; thread?: unknown }) =>
								agent?.running === true && agent.thread !== true,
						)
					)
						return false
				}
				// What the tasks list shows while the engine sleeps: nothing in it is still running.
				this.workflowReadings.set(session, workflowJobRows(reply))
			} catch {
				return false
			}
		}
		// A thread works without a reply; one that cannot be told keeps the engine awake.
		if ((await this.readThreadWork(project).catch(() => 1)) > 0) return false
		// The look took time: it all counts again, in the same step as the stop.
		if (this.projects.get(id) !== project || this.awakeReason(project)) return false
		const was = new Map(sessions.map((s) => [s, s.needsLoad]))
		for (const session of sessions) session.needsLoad = true
		this.backgroundWork.invalidateProject(id)
		this.releasePanes(client, 'engine-asleep')
		let slept = false
		try {
			slept = await client.sleep(reason)
		} finally {
			if (!slept) for (const [session, before] of was) session.needsLoad = before
		}
		return slept
	}
	/** Puts the engines of projects that were only restored at launch to sleep, once they have listed their conversations. */
	async settleRestoredProject(path: string): Promise<void> {
		const entry = [...this.projects].find(([, project]) => project.view.path === path)
		if (!entry) return
		const [id, project] = entry
		if (project.view.status !== 'ready' || project.view.palId) return
		if (project.view.trusted) await this.listConversations(id).catch(() => undefined)
		// A window asks for every project's archive at a start, perhaps once this engine sleeps.
		const rows = project.view.trusted
			? await this.archivedConversations(id).catch(() => undefined)
			: undefined
		// Something opened a conversation here, perhaps during those reads: it is in use.
		for (const session of this.conversations.values())
			if (session.view.projectId === id && session.client === project.client && !session.needsLoad)
				return
		if (rows) project.sleptArchive = { engine: project.client.engineNumber, rows, at: Date.now() }
		// One that stays awake may archive more, so nothing is kept for its later sleep.
		if (!(await this.sleepProject(id, 'restored').catch(() => false)))
			project.sleptArchive = undefined
	}
	private sweepingEngines = false
	/** One look over every awake engine: the unused ones, and the longest unused beyond the cap, go to sleep. */
	async sleepIdleEngines(): Promise<number> {
		if (this.sweepingEngines || this.closing) return 0
		this.sweepingEngines = true
		try {
			const config = this.options.engineSleep ?? {}
			const policy: SleepPolicy = { ...defaultSleepPolicy(), ...config }
			const now = (config.now ?? Date.now)()
			const awake = [...this.projects.values()].filter(
				(project) => !project.client.isSleeping?.() && project.view.status === 'ready',
			)
			const plan = planSleep(
				awake.map((project) => ({
					id: project.view.id,
					idleMs: Math.max(0, now - project.client.lastActivityAt()),
					sleepable: this.awakeReason(project) === undefined,
				})),
				awake.length,
				policy,
				(config.underPressure ?? lowOnMemory)(),
			)
			let slept = 0
			for (const item of plan)
				if (await this.sleepProject(item.id, item.reason).catch(() => false)) slept++
			return slept
		} finally {
			this.sweepingEngines = false
		}
	}
	/** Looks for engines to put to sleep now and then; the returned function stops the looking. */
	startEngineSleeper(everyMs = 30_000): () => void {
		const timer = setInterval(() => {
			void this.restUnwatchedServers()
			void this.sleepIdleEngines()
		}, everyMs)
		timer.unref?.()
		return () => clearInterval(timer)
	}
	/** Threads working or waiting in each project's engine, as it last said. */
	private readonly threadWork = new Map<string, number>()
	/** Those threads by name, for the projects whose engine has said. */
	private readonly threadNames = new Map<string, readonly string[]>()
	/** What the engine last said of one project, while that engine is still there to run them. */
	threadsAtWork(id: string): number {
		const admitted = this.threadAdmissions.get(id) ?? 0
		const project = this.projects.get(id)
		if (!project || project.view.status !== 'ready' || project.client.isSleeping?.())
			return admitted
		return Math.max(admitted, this.threadWork.get(id) ?? 0)
	}
	threadsAtWorkTotal(): number {
		let total = 0
		for (const id of new Set([...this.threadWork.keys(), ...this.threadAdmissions.keys()]))
			total += this.threadsAtWork(id)
		return total
	}
	private noteThreadWork(id: string, count: number): void {
		if (count === 0) {
			this.noteThreadsWorking(id, 0)
			this.threadNames.delete(id)
		}
		if ((this.threadWork.get(id) ?? 0) === count) return
		if (count > 0) this.threadWork.set(id, count)
		else this.threadWork.delete(id)
		this.options.threadWorkChanged?.()
	}
	/** Threads working this moment in each project; finished ones are reported when none is. */
	private readonly threadsWorking = new Map<string, number>()
	private noteThreadsWorking(id: string, count: number): void {
		const before = this.threadsWorking.get(id) ?? 0
		if (count > 0) this.threadsWorking.set(id, count)
		else this.threadsWorking.delete(id)
		if (before === 0 || count > 0) return
		for (const session of this.conversations.values())
			if (session.view.projectId === id && this.heldThreadNews.has(session.view.id))
				void this.deliverThreadNews(session)
	}
	private readonly openingThreads = new Set<string>()
	/**
	 * Opens a project chat's conversation in the engine, so that its waiting threads can start and its
	 * held ones can be resumed before the chat replies.
	 */
	private async openThreads(session: Conversation): Promise<void> {
		if (!session.view.overview || !session.client.supportsProjectThreadsOpen?.()) return
		if (session.needsLoad) await this.reattach(session)
		// The mode is read once the engine has answered for the one the person just chose.
		await this.modeSettled(session)
		await session.client.request('namzu/project/threads/open', {
			sessionId: session.runtimeSessionId,
			permissionMode: session.draftSettings?.options?.permissionMode ?? 'prompt',
		})
		const project = this.projects.get(session.view.projectId)
		if (project) await this.threadsAfterWork(project)
	}
	/** The person opened a project chat: threads that waited for it start, without a reply. */
	async openWaitingThreads(sessionId: string): Promise<void> {
		const session = this.conversations.get(sessionId)
		if (!session?.view.overview || !session.client.supportsProjectThreadsOpen?.()) return
		const project = this.projects.get(session.view.projectId)
		if (
			!project ||
			project.view.status !== 'ready' ||
			!project.view.trusted ||
			session.running ||
			// The model the person picked goes with their next message, and threads with it.
			session.draftSettings?.modelPending ||
			this.threadWork.has(project.view.id) ||
			this.openingThreads.has(sessionId)
		)
			return
		this.openingThreads.add(sessionId)
		try {
			await this.holdThreadWork(project.view.id, async () => {
				const listed = (await session.client.request('namzu/agents/list', {
					sessionId: session.runtimeSessionId,
				})) as { live?: { thread?: unknown; status?: unknown }[] }
				if (listed.live?.some((row) => row.thread === true && row.status === 'queued'))
					await this.openThreads(session)
			})
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'namzu/project/threads/open', error })
		} finally {
			this.openingThreads.delete(sessionId)
		}
	}
	/** Asks a project's engine now. An engine that sleeps, or predates threads, has none. */
	private async readThreadWork(project: Project): Promise<number> {
		const { id } = project.view
		const { client } = project
		if (
			project.view.status !== 'ready' ||
			project.view.palId ||
			client.isSleeping?.() ||
			!client.supportsProjectThreads?.()
		) {
			this.noteThreadWork(id, 0)
			return 0
		}
		const answer = await client.request('namzu/project/threads/list', { projectId: id }, 8_000)
		const names = threadsAtWorkNames(answer)
		const count = names.length
		if (this.projects.get(id) === project) {
			this.threadNames.set(id, names)
			this.noteThreadWork(id, count)
			this.noteThreadsWorking(id, countThreadsWorking(answer))
		}
		return count
	}
	/** As {@link readThreadWork}; an engine that does not answer leaves what it said last. */
	private threadsNow(project: Project): Promise<number> {
		return this.readThreadWork(project).catch(() => this.threadsAtWork(project.view.id))
	}
	/**
	 * Asks after work that may have started threads: an engine that does not answer is taken to have
	 * one at work, until it says otherwise, so nothing ends it in between.
	 */
	private async threadsAfterWork(project: Project): Promise<void> {
		const { id } = project.view
		await this.readThreadWork(project).catch(() => {
			if (this.projects.get(id) === project)
				this.noteThreadWork(id, Math.max(1, this.threadWork.get(id) ?? 0))
		})
	}
	/** The threads at work in one project, asked now. */
	async projectThreadWork(id: string): Promise<number> {
		const project = this.projects.get(id)
		return project ? this.threadsNow(project) : 0
	}
	/** Reads every project's threads again; asked before something that would cut them short. */
	async refreshThreadWork(): Promise<void> {
		await Promise.all([...this.projects.values()].map((project) => this.threadsNow(project)))
	}
	private async stopThreads(project: Project, reason: string): Promise<void> {
		if (!project.client.supportsProjectThreads?.() || project.client.isSleeping?.()) return
		this.writeHeldThreadNews(project.view.id)
		// The person is stopping this work: what the engine still says about it starts no reply.
		for (const session of this.conversations.values())
			if (session.view.projectId === project.view.id) this.personWrote.delete(session.view.id)
		try {
			await project.client.request('namzu/project/threads/stop-all', {
				projectId: project.view.id,
				reason,
			})
			this.noteThreadWork(project.view.id, 0)
		} catch (error) {
			this.diagnostics?.record('ipc_failed', {
				operation: 'namzu/project/threads/stop-all',
				error,
			})
		}
	}
	private isProjectChat(sessionId: string): boolean {
		return this.conversations.get(sessionId)?.view.overview === true
	}
	/**
	 * Keeps the thread counts current: threads start and end without a reply, so a project whose chat
	 * is open in its engine, or that had threads at work, is asked every few seconds.
	 */
	startThreadWatch(everyMs = 3_000): () => void {
		const timer = setInterval(() => {
			if (this.closing) return
			for (const [id, project] of this.projects) {
				const open = () =>
					[...this.conversations.values()].some(
						(s) =>
							s.view.projectId === id &&
							s.view.overview === true &&
							s.client === project.client &&
							!s.needsLoad,
					)
				if (this.threadWork.has(id) || open()) void this.threadsNow(project)
			}
		}, everyMs)
		timer.unref?.()
		return () => clearInterval(timer)
	}
	/** The conversations of a project as the Usage page lists them. */
	usageConversations(id: string): { id: string; title: string; replied: boolean }[] {
		return [...this.conversations.values()]
			.filter((s) => s.view.projectId === id && !s.view.palId && !s.computerSession)
			.map((s) => ({ id: s.view.id, title: s.view.title, replied: s.view.replied === true }))
	}
	/** The folder a project lives in; the Environment page never asks the page for it. */
	projectFolderOf(id: string): string {
		return this.project(id).view.path
	}

	async restart(id: string): Promise<
		| { project: ProjectView }
		| {
				project: ProjectView
				replies: boolean
				permissions: boolean
				threads?: boolean
				confirm: () => Promise<ProjectView>
		  }
	> {
		this.assertNotPaused(id)
		const pending = this.restartingProjects.get(id)
		if (pending) return { project: await pending }
		const project = this.projects.get(id)
		if (!project) throw new ExpectedHostAnswer('This project is not open.')
		if (project.view.status === 'connecting') return { project: { ...project.view } }
		const threads = (await this.threadsNow(project)) > 0
		const sessions = [...this.conversations.values()].filter(
			(session) => session.view.projectId === id,
		)
		const replies = sessions.some((session) => session.running || !!session.admitting)
		const permissions = sessions.some((session) => session.permissions.size > 0)
		const confirm = () => this.restartConnection(project)
		return replies || permissions || threads
			? {
					project: { ...project.view },
					replies,
					permissions,
					...(threads ? { threads } : {}),
					confirm,
				}
			: { project: await confirm() }
	}

	/**
	 * The engine files were found changed after the first screen: every project that is not in the
	 * middle of a reply or a question is restarted now (the launcher then picks the built-in engine).
	 * One that is busy keeps its run and is returned, so the caller can tell the person to restart.
	 */
	async restartIdleProjects(): Promise<{ restarted: number; busy: number }> {
		let restarted = 0
		let busy = 0
		for (const [id, project] of [...this.projects]) {
			if (project.view.status === 'connecting') continue
			if (this.options.environment?.paused(id)) continue
			// A sleeping engine is not restarted: it chooses its files again when it wakes.
			if (project.client.isSleeping?.()) continue
			const sessions = [...this.conversations.values()].filter(
				(session) => session.view.projectId === id,
			)
			if (
				(await this.threadsNow(project)) > 0 ||
				sessions.some((s) => s.running || !!s.admitting || s.permissions.size > 0)
			) {
				busy++
				continue
			}
			try {
				await this.restartConnection(project)
				restarted++
			} catch {
				busy++
			}
		}
		return { restarted, busy }
	}

	/** Whether a reply, a question, a queued message or background work is open anywhere (nothing may be cut off). */
	engineSwitchBlocked(): boolean {
		return this.updateBlockers().length > 0
	}

	/**
	 * Everything an engine switch would cut off, in the person's words: replies and questions, a Pal's
	 * turn, background work the engines report, and a scheduled task running on the app-wide engine
	 * (the one a switch restarts besides the projects'). Empty when nothing would be cut off. A
	 * schedule that cannot be read is not a reason: an engine that does not answer is no use to wait on.
	 */
	async engineSwitchRunning(): Promise<string[]> {
		await this.refreshThreadWork()
		const found: string[] = []
		const live = (s: {
			running: boolean
			admitting?: unknown
			queue: readonly unknown[]
			permissions: ReadonlyMap<unknown, unknown>
		}) => s.running || !!s.admitting || s.queue.some(willRun) || s.permissions.size > 0
		const sessions = [...this.conversations.values()]
		if (sessions.some((s) => !s.view.palId && live(s))) found.push('a reply or a question')
		if (sessions.some((s) => s.view.palId && live(s))) found.push('a Pal’s turn')
		if (
			this.worktreeWork > 0 ||
			Object.values(this.backgroundWork.snapshot()).some(
				(status) => status.state === 'known' && status.runningCount > 0,
			)
		)
			found.push('background work')
		if (this.threadsAtWorkTotal() > 0) found.push('threads of a project')
		if (this.askingSide.size > 0) found.push('a side conversation')
		if (this.commitUnderWay) found.push('a commit or push')
		if (this.options.terminalsInUse?.()) found.push('a terminal you used')
		for (const name of await this.runningScheduledTasks())
			found.push(`the scheduled task “${name}”`)
		return found
	}

	/** The names of the scheduled tasks that have a run in progress (or waiting on approval) on the app-wide engine. */
	private async runningScheduledTasks(): Promise<string[]> {
		const client = this.registryClient
		if (!client || this.closing || !client.supportsScheduleView()) return []
		try {
			const answer = readScheduleJobs(await client.request(SCHEDULE_METHODS.jobs, {}, 5_000))
			return answer?.jobs.filter((job) => job.activeRun !== undefined).map((job) => job.name) ?? []
		} catch {
			return []
		}
	}

	/**
	 * Restarts the engine of every awake project whose engine is not `version`, so each starts on
	 * the installed build. A project with a reply or a question open is left alone unless `force`;
	 * a sleeping engine is left alone too: it picks its build when it wakes. Conversations and
	 * their history stay: the same restart a stuck engine gets.
	 */
	async restartProjectsNotOn(
		version: string,
		options: { force?: boolean } = {},
	): Promise<{ restarted: number; skipped: number }> {
		let restarted = 0
		let skipped = 0
		for (const [id, project] of [...this.projects]) {
			if (project.view.status === 'connecting') continue
			if (this.options.environment?.paused(id)) continue
			if (project.client.isSleeping?.()) continue
			if (project.client.engineCommandLine?.() === version) continue
			const sessions = [...this.conversations.values()].filter(
				(session) => session.view.projectId === id,
			)
			if (
				options.force !== true &&
				((await this.threadsNow(project)) > 0 ||
					sessions.some(
						(s) => s.running || !!s.admitting || s.permissions.size > 0 || s.queue.some(willRun),
					) ||
					// Asked after the wait above, right before the engine and its terminals are closed.
					this.askingSide.has(id) ||
					this.options.terminalsInUse?.(id))
			) {
				skipped++
				continue
			}
			try {
				await this.restartConnection(project)
				restarted++
			} catch {
				// A start that failed is a try used up, not a busy project: the switch counts it.
			}
		}
		// The engine that holds the app-wide settings, Pals and the scheduler is restarted the same way.
		const registry = this.registryClient
		if (registry && registry.engineCommandLine?.() !== version && !this.recoveringRegistry) {
			await this.recoverStuckRegistry(registry)
			restarted++
		}
		return { restarted, skipped }
	}

	private async restartConnection(project: Project): Promise<ProjectView> {
		const { id } = project.view
		const pending = this.restartingProjects.get(id)
		if (pending) return pending
		if (this.closing || this.removingProjects.has(id) || this.projects.get(id) !== project)
			throw new ExpectedHostAnswer('This project changed while the restart was being confirmed.')
		project.view.status = 'error'
		project.view.error = 'Restarting the project engine…'
		project.view.lost = true
		project.view.reconnecting = true
		const operation = Promise.resolve().then(async () => {
			try {
				await this.closeClient(project.client)
				if (this.removingProjects.has(id) || this.projects.get(id) !== project)
					throw new ExpectedHostAnswer('This project changed during the restart.')
				const reopened = await this.reopenProject(project)
				if (this.projects.get(id) !== project) return reopened
			} catch (error) {
				project.view.error = engineFailureText(error)
				throw error
			} finally {
				if (this.projects.get(id) === project) {
					project.view.reconnecting = undefined
					this.emit({ kind: 'connection', project: { ...project.view } })
				}
			}
			return { ...project.view }
		})
		this.restartingProjects.set(id, operation)
		try {
			return await operation
		} finally {
			this.restartingProjects.delete(id)
		}
	}

	async reconnect(id: string): Promise<ProjectView> {
		this.assertNotPaused(id)
		const pending = this.restartingProjects.get(id)
		if (pending) return pending
		const project = this.projects.get(id)
		if (!project) throw new Error('Unknown project.')
		if (project.view.status !== 'error') return { ...project.view }
		return this.reopenProject(project)
	}
	private async reopenProject(project: Project): Promise<ProjectView> {
		if (!project.view.palId && !existsSync(project.view.path)) {
			project.view.missing = true
			project.view.error = this.folderMissingMessage(project.view.path)
			return { ...project.view }
		}
		if (project.view.palId) return (await this.openPal(project.view.palId)).project
		return this.openProject(project.view.path)
	}
	/** The provider list of the last run and where to keep this one; set by the app, absent in tests. */
	providerObserver?: { last(): ProviderView | undefined; remember(view: ProviderView): void }
	/** `lookAgain` has the engine look at the computer's services anew before it answers. */
	async providers(id: string, sessionId?: string, lookAgain = false): Promise<ProviderView> {
		const session = sessionId ? this.draftSession(sessionId) : undefined
		if (session && session.view.projectId !== id)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		const known = this.projects.get(id)
		if (this.unconnectedProject(id)) return { available: [], selected: null }
		if (known?.view.status === 'error')
			return session?.providers ?? known.providers ?? { available: [], selected: null }
		const project = this.project(id)
		if (session?.needsLoad)
			await this.reattach(session).catch((error) => {
				throw goneRowRead(session, error)
			})
		const assertCurrent = this.metadataRead(project, session)
		if (lookAgain)
			// An engine that cannot do this answers with what it already knows.
			await project.client
				.request('namzu/providers/refresh', { signedIn: false }, 10_000)
				.catch(() => undefined)
		const read = async () => {
			const view = (await this.askProviders(project, 'namzu/providers/status', {
				...(session ? { sessionId: session.runtimeSessionId } : {}),
			})) as ProviderView
			assertCurrent()
			return view
		}
		let result = await read()
		let found = false
		let dropped = await this.noteProviderDrops(project, result, () => {
			found = true
		})
		// Asking about a missing one made the engine find it: its first answer is out of date.
		if (found) {
			result = await read()
			dropped = await this.noteProviderDrops(project, result)
		}
		if (dropped.length > 0) result.dropped = dropped
		if (session) {
			this.captureProviderSelection(session, result)
			session.providers = result
		} else project.providers = result
		this.pruneModelLists(project, session, result)
		return result
	}
	/** Services seen to go since the app started, until a live answer has them again. */
	private readonly providersGone = new Map<string, Promise<GoneProvider>>()
	/**
	 * Compares the engine's live answer with the list kept from the last run, keeps the live one for
	 * the next run, and names each provider that is no longer there (with the engine's own reason
	 * when it gives one, such as an expired sign-in), so that a conversation on one can say why.
	 * `found` is called when asking about one of them shows the engine can reach it after all.
	 */
	private async noteProviderDrops(
		project: Project,
		live: ProviderView,
		found?: () => void,
	): Promise<NonNullable<ProviderView['dropped']>> {
		const observer = this.providerObserver
		if (!observer || project.view.palId || !Array.isArray(live?.available)) return []
		// An outside engine's conversation lists that engine alone: it says nothing about this list.
		if (live.available.some((row) => row.id === 'codex-cli' || row.id === 'claude-code')) return []
		const kept = observer.last()
		const present = new Set(live.available.map((row) => row.id))
		for (const id of present) this.providersGone.delete(id)
		const gone = (kept?.available ?? []).filter(
			(row) => !present.has(row.id) && !this.providersGone.has(row.id),
		)
		// A live answer with nothing in it is a failed read as often as a real one: never overwrite
		// what was kept with it.
		if (live.available.length > 0) {
			const { checking: _checking, dropped: _dropped, ...plain } = live
			observer.remember(plain)
		}
		// Entered before anything is awaited, so a read that overlaps this one shares the answer, and
		// an answer that comes after the service is back is not entered again. Side by side: this runs
		// before the list is handed to a send, so it waits one read, not three.
		for (const [index, row] of gone.entries())
			this.providersGone.set(row.id, this.whyProviderWent(project, row, index < 3))
		const rows = await Promise.all(this.providersGone.values())
		if (rows.some((item) => item.found)) found?.()
		return rows.map((item) => item.row)
	}
	/** One missing service, asked about when `ask`: the request has the engine look for it again. */
	private async whyProviderWent(
		project: Project,
		row: ProviderView['available'][number],
		ask: boolean,
	): Promise<GoneProvider> {
		const named = goneRow(row)
		if (named.freeRemoved || !ask) return { row: named }
		try {
			await project.client.request('namzu/providers/models', { provider: row.id }, 4_000)
			return { row: named, found: true }
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error)
			const account = signInFailure(text)?.account
			let reason: string | undefined
			if (account)
				reason = `The ${account.label} sign-in on this computer ${/has expired/i.test(text) ? 'has expired' : 'no longer works'}`
			else if (/sign-in could not be read/i.test(text))
				reason = `The ${row.id === 'anthropic' ? 'Claude' : 'ChatGPT'} sign-in could not be read`
			return { row: { ...named, ...(reason ? { reason } : {}) } }
		}
	}
	/** Engines whose first empty provider list was already followed by a look-again request. */
	private readonly emptyProviderListSeen = new WeakSet<RuntimeClient>()
	/**
	 * A provider read. An engine that answers "not configured" may have looked at its credential
	 * files at a bad moment (a restart reads them while other processes write them); it keeps that
	 * answer until it is told to look again. So the first such answer is followed, quietly and once,
	 * by a request to look again and the same read. A second failure is the real answer.
	 */
	private async askProviders(
		project: Project,
		method: 'namzu/providers/status' | 'namzu/providers/models' | 'namzu/providers/settings',
		params: Record<string, unknown>,
	): Promise<unknown> {
		try {
			const answer = await project.client.request(method, params)
			// With no free models any more, a list with nothing in it is what an engine answers when it
			// could not read the saved key at a bad moment (a lock, a scan). The first such answer of an
			// engine is followed, quietly and once, by a request to look again and the same read; the
			// second answer is the real one.
			if (
				method !== 'namzu/providers/status' ||
				!isEmptyProviderList(answer) ||
				this.emptyProviderListSeen.has(project.client)
			)
				return answer
			this.emptyProviderListSeen.add(project.client)
			try {
				await project.client.request('namzu/providers/refresh', { signedIn: false }, 10_000)
				return await project.client.request(method, params)
			} catch {
				return answer
			}
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error)
			if (!/provider.*not configured|sign-in could not be read right now/i.test(text)) throw error
			try {
				await project.client.request('namzu/providers/refresh', { signedIn: false }, 10_000)
			} catch {
				throw error
			}
			try {
				return await project.client.request(method, params)
			} catch (second) {
				// The second answer is the real one: say which provider it was about (an id, never a key).
				this.diagnostics?.record('cli_request_failed', {
					operation: 'providers',
					...(typeof params.provider === 'string' ? { provider: params.provider } : {}),
					error: second,
				})
				throw second
			}
		}
	}
	/** A provider row that left the status (signed out) or changed takes its stored list along. */
	private pruneModelLists(
		project: Project,
		session: Conversation | undefined,
		status: ProviderView,
	): void {
		if (!this.modelLists || project.view.palId || !Array.isArray(status?.available)) return
		const keep = new Set<string>()
		for (const row of status.available) {
			const key = this.modelListKeyFor(project, session, row.id, status)
			if (key) keep.add(key)
		}
		this.modelLists.prune(session?.view.harness ?? 'namzu', keep)
	}
	async models(id: string, provider: string, sessionId?: string): Promise<ModelCatalogueView> {
		const project = this.project(id)
		if (typeof provider !== 'string' || !provider.trim() || provider.length > 400)
			throw new ExpectedHostAnswer('That AI service isn’t available.')
		const session = sessionId === undefined ? undefined : this.session(sessionId)
		if (session && session.view.projectId !== id)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		// A stored list answers at once; the CLI is asked in the background, never awaited.
		const stored = this.storedModels(project, session, provider)
		if (stored) {
			if (
				(!this.modelsRevalidated.has(stored.key) ||
					this.modelsStale.has(stored.key) ||
					Date.now() - stored.entry.fetchedAt > MODEL_LIST_MAX_AGE_MS) &&
				Date.now() >= (this.modelsRetryAt.get(stored.key) ?? 0)
			)
				void this.readModels(project, session, provider, stored.key).then(
					(read) => {
						// The stored rows stay; the failure is only a diagnostics line.
						if (!read.entry) this.modelReadFailed(stored.key, undefined, provider)
					},
					(error: unknown) => {
						if (error instanceof SupersededConversationSettingsError) return
						this.modelReadFailed(stored.key, error, provider)
					},
				)
			return this.storedView(stored.entry, session, provider)
		}
		let read: ModelRead
		try {
			read = await this.readModels(project, session, provider)
		} catch (error) {
			// A read shared with another conversation can be superseded by that one's change;
			// this caller's own state is unchanged, so it asks once more for itself.
			if (!(error instanceof SupersededConversationSettingsError)) throw error
			read = await this.readModels(project, session, provider)
		}
		return read.entry ? this.storedView(read.entry, session, provider) : read.view
	}
	/** Spawn, initialize and model-list costs of external engine starts, as the CLI measured them. */
	private recordEngineTimings(reports: EngineTimingReport[] | undefined): void {
		if (!Array.isArray(reports)) return
		for (const report of reports.slice(0, 16))
			this.diagnostics?.record('engine_timing', {
				engineId: report?.engine,
				step: report?.operation,
				timings: report?.timings,
			})
	}
	private modelReadFailed(key: string, error?: unknown, provider?: string): void {
		// A source that keeps failing is tried again after a minute, not on every picker open.
		this.modelsRetryAt.set(key, Date.now() + MODEL_RETRY_AFTER_MS)
		this.diagnostics?.record('cli_request_failed', {
			operation: 'models',
			...(provider ? { provider } : {}),
			...(error === undefined ? {} : { error }),
		})
	}
	/** Resolves once no model list read is running; a test seam for the background refresh. */
	async modelReadsSettled(): Promise<void> {
		while (this.modelReads.size) await Promise.allSettled([...this.modelReads.values()])
	}
	/** The list kept for this provider, when the cached provider status can name its key. */
	private storedModels(
		project: Project,
		session: Conversation | undefined,
		provider: string,
	): { key: string; entry: StoredModelList } | undefined {
		const key = this.modelListKeyFor(project, session, provider)
		const entry = key ? this.modelLists?.get(key) : undefined
		return key && entry ? { key, entry } : undefined
	}
	private modelListKeyFor(
		project: Project,
		session: Conversation | undefined,
		provider: string,
		status = session ? session.providers : project.providers,
	): string | undefined {
		// A Pal reads its own provider set, which the key does not describe; it is always live.
		const row = project.view.palId
			? undefined
			: status?.available.find((item) => item.id === provider)
		return row
			? modelListKey({
					engine: session?.view.harness ?? 'namzu',
					id: row.id,
					label: row.label,
					...(row.identity ? { identity: row.identity } : {}),
				})
			: undefined
	}
	private storedView(
		entry: StoredModelList,
		session: Conversation | undefined,
		provider: string,
	): ModelCatalogueView {
		const models = entry.rows.models.map((model) =>
			Object.hasOwn(entry.firstSeen, model.id)
				? { ...model, firstSeen: entry.firstSeen[model.id] }
				: model,
		)
		// The selected-model warning belongs to the conversation, so it is never stored.
		const selected = session?.providers?.selected
		const engine = session?.view.harness ?? 'namzu'
		const missing =
			engine === 'namzu' &&
			entry.rows.notice === null &&
			selected?.id === provider &&
			selected.model !== undefined &&
			!models.some((model) => model.id === selected.model)
		return {
			models,
			notice: missing
				? 'The selected model is not in this catalogue. Choose a listed model or another provider.'
				: entry.rows.notice,
			fetchedAt: entry.fetchedAt,
		}
	}
	/** One CLI read per key at a time; a successful, non-empty list is stored. */
	private readModels(
		project: Project,
		session: Conversation | undefined,
		provider: string,
		knownKey?: string,
	): Promise<ModelRead> {
		const keyed = knownKey ?? this.modelListKeyFor(project, session, provider)
		const running = keyed ? this.modelReads.get(keyed) : undefined
		if (running) return running
		const operation = (async (): Promise<ModelRead> => {
			if (session?.needsLoad) await this.reattach(session)
			const assertCurrent = this.metadataRead(project, session)
			const engine = session?.view.harness ?? 'namzu'
			const epoch = this.modelListEpochs.get(engine) ?? 0
			const view = (await this.askProviders(project, 'namzu/providers/models', {
				provider,
				...(session ? { sessionId: session.runtimeSessionId } : {}),
			})) as ModelCatalogueView
			assertCurrent()
			// The account or the engine changed while this was asked: these may be the old one's rows,
			// so the caller asks again.
			if ((this.modelListEpochs.get(engine) ?? 0) !== epoch)
				throw new SupersededConversationSettingsError()
			this.recordEngineTimings(view?.timings)
			let key = keyed
			// A failed listing arrives as a notice with no rows. It is shown, never kept.
			if (!this.modelLists || !Array.isArray(view?.models) || !view.models.length) return { view }
			if (!key) {
				// The renderer reads provider status first, so this is the rare cold path.
				const status = (await project.client.request(
					'namzu/providers/status',
					session ? { sessionId: session.runtimeSessionId } : {},
				)) as ProviderView
				assertCurrent()
				key = this.modelListKeyFor(project, session, provider, status)
			}
			if (!key) return { view }
			// The status read above may already describe the account that came after these rows.
			if ((this.modelListEpochs.get(engine) ?? 0) !== epoch)
				throw new SupersededConversationSettingsError()
			// Only a usable list counts as this run's revalidation; a failed read is tried again.
			this.modelsRevalidated.add(key)
			this.modelsRetryAt.delete(key)
			this.modelsStale.delete(key)
			// The warning that the selected model is missing is per conversation; keep only
			// what describes the list itself.
			const notice = view.notice === TRUNCATED_MODEL_NOTICE ? view.notice : null
			const { changed, entry } = this.modelLists.put(key, {
				models: view.models,
				notice,
			})
			if (changed)
				this.emit({
					kind: 'model-catalogue-updated',
					engine: session?.view.harness ?? 'namzu',
					provider,
				})
			return { view, entry }
		})()
		if (keyed) {
			this.modelReads.set(keyed, operation)
			const clear = () => {
				if (this.modelReads.get(keyed) === operation) this.modelReads.delete(keyed)
			}
			operation.then(clear, clear)
		}
		return operation
	}
	/** A model the CLI refused means the stored list is out of date for the next read. */
	private markModelsStale(session: Conversation, provider: string): void {
		const project = this.projects.get(session.view.projectId)
		const key = project ? this.modelListKeyFor(project, session, provider) : undefined
		if (key) this.modelsStale.add(key)
	}
	async modelSettings(
		id: string,
		provider: string,
		model: string,
		sessionId?: string,
	): Promise<ComposerModelSettings> {
		const project = this.project(id)
		if (
			typeof provider !== 'string' ||
			!provider.trim() ||
			provider.length > 400 ||
			typeof model !== 'string' ||
			!model.trim() ||
			model.length > 400
		)
			throw new Error('Invalid model choice.')
		const session = sessionId === undefined ? undefined : this.session(sessionId)
		if (session && session.view.projectId !== id)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		if (session?.needsLoad) await this.reattach(session)
		const assertCurrent = this.metadataRead(project, session)
		const result = (await this.askProviders(project, 'namzu/providers/settings', {
			provider,
			model,
			...(session ? { sessionId: session.runtimeSessionId } : {}),
		})) as ComposerModelSettings
		assertCurrent()
		return result
	}
	async plugins(id: string, sessionId?: string): Promise<PluginInventoryView> {
		const project = this.project(id)
		if (!project.view.trusted) throw new ExpectedHostAnswer('Trust this folder first.')
		const session = sessionId === undefined ? undefined : this.session(sessionId)
		if (session && session.view.projectId !== id)
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		if (session?.needsLoad) await this.reattach(session)
		const assertCurrent = this.metadataRead(project, session)
		const result = (await project.client.request(
			'namzu/plugins/list',
			session ? { sessionId: session.runtimeSessionId } : {},
		)) as PluginInventoryView
		assertCurrent()
		return withManifestDetails(result)
	}
	async setPluginEnabled(
		sessionId: string,
		name: string,
		enabled: boolean,
	): Promise<PluginInventoryView> {
		const session = this.session(sessionId)
		if (
			session.running ||
			session.admitting ||
			// A question the host raised outside a turn (a project's tool server waiting for approval)
			// is not active work; only a request that belongs to a running turn holds a plugin change.
			[...session.permissions.values()].some((prompt) => !prompt.host) ||
			this.changingPlugins.has(sessionId)
		)
			throw new ExpectedHostAnswer('Stop this conversation’s active work before changing plugins.')
		if (
			typeof name !== 'string' ||
			!name.trim() ||
			name.length > 400 ||
			typeof enabled !== 'boolean'
		)
			throw new Error('Invalid plugin choice.')
		await this.assertSettingsUnchanged(this.project(session.view.projectId))
		this.changingPlugins.add(sessionId)
		session.selectionRevision = (session.selectionRevision ?? 0) + 1
		try {
			return withManifestDetails(
				(await session.client.request('namzu/plugins/set_enabled', {
					sessionId: session.runtimeSessionId,
					name,
					enabled,
					save: true,
				})) as PluginInventoryView,
			)
		} finally {
			this.changingPlugins.delete(sessionId)
		}
	}
	async selectProvider(sessionId: string, provider: string, model?: string): Promise<void> {
		const session = this.session(sessionId)
		if (
			typeof provider !== 'string' ||
			provider.length > 400 ||
			(model !== undefined && (typeof model !== 'string' || model.length > 400))
		)
			throw new Error('Invalid model choice.')
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Stop this conversation before changing its model.')
		this.changingPlugins.add(sessionId)
		session.selectionRevision = (session.selectionRevision ?? 0) + 1
		session.selectionPending = true
		const settleSelection = this.beginSelection(session)
		try {
			if (session.needsLoad)
				await this.reattach(
					session,
					provider === session.view.harness && provider !== 'namzu'
						? {
								engine: provider,
								...(model?.trim() ? { model: model.trim() } : {}),
							}
						: session.view.harness === undefined || session.view.harness === 'namzu'
							? {
									engine: 'namzu',
									provider,
									...(model?.trim() ? { model: model.trim() } : {}),
								}
							: undefined,
				)
			const assertCurrent = this.metadataRead(this.project(session.view.projectId), session, true)
			try {
				await session.client.request('namzu/providers/select', {
					sessionId: session.runtimeSessionId,
					provider,
					...(model?.trim() ? { model: model.trim() } : {}),
				})
			} catch (error) {
				// The CLI refused this choice, so the list that offered it may be out of date.
				this.diagnostics?.record('cli_request_failed', {
					operation: 'selectProvider',
					provider,
					error,
				})
				if (model?.trim()) this.markModelsStale(session, provider)
				throw error
			}
			assertCurrent()
			session.providerSelection = {
				provider,
				...(model?.trim() ? { model: model.trim() } : {}),
			}
			session.providerSetupFailure = undefined
			session.missingModel = undefined
			this.persistDesktop()
		} finally {
			session.selectionPending = false
			settleSelection()
			this.changingPlugins.delete(sessionId)
		}
	}
	/**
	 * Make Auto what this conversation runs on. The CLI refuses it in plain words when no `routing`
	 * block is configured; a Pal and an external engine keep their own model and are refused here.
	 */
	async selectAuto(sessionId: string): Promise<void> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Stop this conversation before changing its model.')
		if (session.view.palId)
			throw new ExpectedHostAnswer(
				'Auto is not available in a Pal conversation. A Pal keeps its own model.',
			)
		if (session.view.harness !== undefined && session.view.harness !== 'namzu')
			throw new ExpectedHostAnswer('Auto works only with Namzu’s own assistant.')
		this.changingPlugins.add(sessionId)
		session.selectionRevision = (session.selectionRevision ?? 0) + 1
		session.selectionPending = true
		const settleSelection = this.beginSelection(session)
		try {
			if (session.needsLoad) await this.reattach(session)
			const assertCurrent = this.metadataRead(this.project(session.view.projectId), session, true)
			await session.client.request('namzu/providers/select_auto', {
				sessionId: session.runtimeSessionId,
			})
			assertCurrent()
			session.providerSetupFailure = undefined
			session.missingModel = undefined
			this.persistDesktop()
		} finally {
			session.selectionPending = false
			settleSelection()
			this.changingPlugins.delete(sessionId)
		}
	}
	private attachmentProject(ownerId: string): string {
		this.draftOwner(ownerId)
		return projectDraftOwner(ownerId)?.projectId ?? this.draftSession(ownerId).view.projectId
	}
	attachments(ownerId: string): AttachmentView[] {
		if (this.releasedWhileClosing(ownerId)) return []
		// A conversation the host has not opened yet has no draft files to list.
		if (
			typeof ownerId === 'string' &&
			!projectDraftOwner(ownerId) &&
			!this.conversations.has(ownerId)
		) {
			this.assertConversationAvailable(ownerId)
			return []
		}
		this.attachmentProject(ownerId)
		return [...this.attachmentFiles.values()]
			.filter((file) => file.ownerId === ownerId && file.draft)
			.map((file) => ({ ...file.view }))
	}
	addAttachments(ownerId: string, input: AttachmentInput[]): AttachmentView[] {
		const projectId = this.attachmentProject(ownerId)
		if (!this.filesAdmitted(projectId))
			throw new ExpectedHostAnswer('Trust this folder before attaching files.')
		if (!Array.isArray(input)) throw new ExpectedHostAnswer('Choose an image or a text file.')
		const existing = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === ownerId && file.draft,
		)
		// Each file stands on its own: one that cannot be added leaves the others in.
		const accepted: AdmittedAttachment[] = []
		let refusal: unknown
		// Drafts and messages waiting in a queue all count: they all stay in memory.
		let storedBytes = [...this.attachmentFiles.values()].reduce(
			(total, file) => total + (file.retained ?? file.view.size),
			0,
		)
		for (const file of input) {
			try {
				if (file?.skipped !== undefined) continue
				const admitted = admitAttachment(file)
				// A document is read from a path on this computer, which such a sandbox does not have.
				if (
					admitted.document &&
					projectId !== NO_PROJECT_DRAFT &&
					this.project(projectId).client?.noHostFiles
				)
					throw new ExpectedHostAnswer(
						`“${admitted.view.name}” wasn’t added: this project’s sandbox can’t read files from this computer.`,
					)
				validateAttachmentBatch([...existing, ...accepted, admitted])
				if (
					this.waitingMessages?.canKeepPaste(admitted, [
						...this.attachmentFiles.values(),
						...accepted.map((item) => ({ ...item, ownerId, draft: true })),
					]) === false
				)
					throw new ExpectedHostAnswer(
						'This paste is too large to keep beside the ones already waiting, so it wasn’t added. Send or remove one, then paste it again.',
					)
				const held = admitted.retained ?? admitted.view.size
				if (storedBytes + held > MAX_STORED_ATTACHMENT_BYTES)
					throw new ExpectedHostAnswer(
						'Attachment storage is full. Remove pending attachments before adding more.',
					)
				storedBytes += held
				accepted.push(admitted)
			} catch (error) {
				if (!(error instanceof ExpectedHostAnswer)) throw error
				refusal ??= error
			}
		}
		if (!accepted.length && refusal) throw refusal
		for (const file of accepted)
			this.attachmentFiles.set(file.view.id, { ...file, ownerId, draft: true })
		// The drafts file is rewritten with fsync; that waits behind the answer, not before it.
		this.persistDesktopSoon()
		return this.attachments(ownerId)
	}
	/**
	 * A reviewed screen recording as one attachment of the draft: the message block as text and its
	 * pictures in order. Memory only; the pictures reach the model only when the message is sent.
	 */
	addRecording(ownerId: string, input: unknown): AttachmentView[] {
		const projectId = this.attachmentProject(ownerId)
		if (!this.filesAdmitted(projectId))
			throw new ExpectedHostAnswer('Trust this folder before attaching a recording.')
		const incoming = admitRecording(input)
		const existing = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === ownerId && file.draft && !file.recording,
		)
		validateAttachmentBatch([...existing, incoming])
		// A newer recording takes the place of one still waiting in the same draft.
		for (const [id, file] of this.attachmentFiles)
			if (file.recording && file.draft && file.ownerId === ownerId) this.attachmentFiles.delete(id)
		this.attachmentFiles.set(incoming.view.id, { ...incoming, ownerId, draft: true })
		return this.attachments(ownerId)
	}
	/** A box with no project only holds copies of files; a project's needs its folder trusted. */
	private filesAdmitted(projectId: string): boolean {
		return projectId === NO_PROJECT_DRAFT || this.project(projectId).view.trusted
	}
	/** The folders a draft's conversation reaches: its own, then those added to the project. */
	private reachableRoots(projectId: string, ownerId?: string): string[] {
		// No project, no folder: every file is taken as a copy.
		if (projectId === NO_PROJECT_DRAFT) return []
		const project = this.project(projectId)
		const { view, client } = project
		if (view.palId || client?.noHostFiles) return []
		// A conversation with no project works in a folder of its own, not in the shared one.
		const session = ownerId === undefined ? undefined : this.conversations.get(ownerId)
		return [
			session ? this.conversationWorkFolder(session, project) : view.path,
			...(this.options.extraFolders?.(view.path) ?? []),
			...(this.options.environment?.directories(projectId) ?? []),
		]
	}
	locateFiles(ownerId: string, paths: unknown): LocatedFile[] {
		return this.locateInProject(this.attachmentProject(ownerId), paths, ownerId)
	}
	/** The same question before there is a conversation: what a project's new one reaches. */
	locateInProject(projectId: string, paths: unknown, ownerId?: string): LocatedFile[] {
		if (!this.filesAdmitted(projectId))
			throw new ExpectedHostAnswer('Trust this folder before attaching files.')
		if (!Array.isArray(paths)) throw new ExpectedHostAnswer('Choose an image or a text file.')
		const roots = this.reachableRoots(projectId, ownerId)
		return paths.slice(0, 100).map((path) => locateFile(path, roots))
	}
	/** A copy of a file the draft names by its path: only one the conversation reaches anyway. */
	async attachFileCopy(ownerId: string, path: unknown): Promise<AttachmentView[]> {
		const [located] = this.locateFiles(ownerId, [path])
		if (located?.kind !== 'inside' || located.folder)
			throw new ExpectedHostAnswer('That file can’t be copied from here. Attach it again.')
		return this.addAttachments(ownerId, [await readChosenFile(located.path)])
	}
	/** A message never goes without a file it names: one that left says so and stays in the box. */
	private assertLiveFiles(session: Conversation, prompt: string): void {
		const named = liveFilesIn(prompt)
		if (!named.length) return
		const roots = this.reachableRoots(session.view.projectId, session.view.id)
		const gone = named.find((file) => !stillReachable(file.path, roots))
		if (gone)
			throw Object.assign(
				new ExpectedHostAnswer(
					`“${basename(gone.path)}” isn’t in this conversation’s folders any more. Remove it from the message, then send again.`,
				),
				// Where `wasNotSent` reads it, as on an engine's answer.
				{ notSent: true },
			)
	}
	async readChosenFiles(ownerId: string, paths: string[]): Promise<AttachmentInput[]> {
		const projectId = this.attachmentProject(ownerId)
		if (!this.filesAdmitted(projectId))
			throw new ExpectedHostAnswer('Trust this folder before attaching files.')
		if (!Array.isArray(paths)) throw new ExpectedHostAnswer('Choose an image or a text file.')
		const files: AttachmentInput[] = []
		let refusal: unknown
		// Everything read here is held in memory until it is added: stop reading at the storage cap.
		let held = 0
		const roots = this.reachableRoots(projectId, ownerId)
		for (const path of paths.slice(0, MAX_ATTACHMENT_COUNT)) {
			const located = locateFile(path, roots)
			if (located.kind === 'inside') {
				files.push({ name: basename(path), bytes: new Uint8Array(0), live: located })
				continue
			}
			try {
				if (held >= MAX_STORED_ATTACHMENT_BYTES)
					throw new ExpectedHostAnswer(
						`${basename(path)} wasn’t added. Attachment storage is full. Send the rest in another message.`,
					)
				const chosen = await readChosenFile(path)
				held += chosen.bytes.byteLength
				files.push(chosen)
			} catch (error) {
				if (!(error instanceof ExpectedHostAnswer)) throw error
				refusal ??= error
				files.push({ name: basename(path), bytes: new Uint8Array(0), skipped: error.message })
			}
		}
		if (paths.length > MAX_ATTACHMENT_COUNT)
			files.push({
				name: 'More files',
				bytes: new Uint8Array(0),
				skipped: `${paths.length - MAX_ATTACHMENT_COUNT} files weren’t added. ${ATTACHMENT_COUNT_MESSAGE}`,
			})
		if (refusal && files.every((file) => file.skipped !== undefined)) throw refusal
		return files
	}
	/**
	 * Puts a marked copy where a draft picture stands: same place, same name, same box. Every check
	 * comes before the first change, so a refusal keeps the picture as it was.
	 */
	replaceAttachment(
		ownerId: string,
		id: string,
		file: AttachmentInput,
		notes?: unknown,
	): AttachmentView[] {
		const projectId = this.attachmentProject(ownerId)
		if (!this.filesAdmitted(projectId))
			throw new ExpectedHostAnswer('Trust this folder before attaching files.')
		const before = this.attachmentFiles.get(id)
		if (!before || before.ownerId !== ownerId || !before.draft || !before.image)
			throw new ExpectedHostAnswer('This attachment no longer belongs to this draft.')
		if (
			notes !== undefined &&
			(typeof notes !== 'string' || (notes !== '' && !arePictureNotes(notes)))
		)
			throw new ExpectedHostAnswer('These notes can’t be kept with the picture.')
		const admitted = admitAttachment(file)
		if (!admitted.image) throw new ExpectedHostAnswer('Choose an image or a text file.')
		const rest = [...this.attachmentFiles.values()].filter((item) => item !== before)
		validateAttachmentBatch([
			...rest.filter((item) => item.ownerId === ownerId && item.draft),
			admitted,
		])
		const stored = rest.reduce((total, item) => total + (item.retained ?? item.view.size), 0)
		if (stored + admitted.view.size > MAX_STORED_ATTACHMENT_BYTES)
			throw new ExpectedHostAnswer(
				'Attachment storage is full. Remove pending attachments before adding more.',
			)
		const marked: OwnedAttachment = {
			...admitted,
			view: {
				...admitted.view,
				name: namedAs(before.view.name, admitted.view.mediaType),
				...(notes ? { notes } : {}),
				// The marked copy is still of the same place on the same page.
				...(before.view.context ? { context: before.view.context } : {}),
			},
			ownerId,
			draft: true,
		}
		// A copy the drafts file would not keep must not take the place of one it does.
		if (keptInDrafts(before) && !keptInDrafts(marked))
			throw new ExpectedHostAnswer(
				'The marked picture is too large to keep with the draft, so the picture was left as it was.',
			)
		// The order of the map is the order of the box.
		const held = [...this.attachmentFiles]
		this.attachmentFiles.clear()
		for (const [key, item] of held)
			if (key === id) this.attachmentFiles.set(marked.view.id, marked)
			else this.attachmentFiles.set(key, item)
		try {
			// Written before it is called saved: the drafts file can refuse, and then nothing changed.
			this.persistDesktop(false, true)
		} catch {
			this.attachmentFiles.clear()
			for (const [key, item] of held) this.attachmentFiles.set(key, item)
			this.persistDesktop(true)
			throw new ExpectedHostAnswer(
				'The marked picture couldn’t be saved, so the picture was left as it was. Remove a pending attachment, or check that the disk has free space.',
			)
		}
		return this.attachments(ownerId)
	}
	removeAttachment(ownerId: string, id: string): void {
		this.attachmentProject(ownerId)
		const file = this.attachmentFiles.get(id)
		if (!file || file.ownerId !== ownerId || !file.draft)
			throw new ExpectedHostAnswer('This attachment no longer belongs to this draft.')
		this.attachmentFiles.delete(id)
		this.persistDesktop()
	}
	/**
	 * Moves the files of one box to another and, given `words`, its text too: the destination keeps
	 * `words` and the source's text is left empty. `only` names the files that go; all of them when
	 * absent. Every check comes before the first change, so a refusal leaves both boxes as they were,
	 * and one write holds both.
	 */
	moveAttachments(
		fromOwner: string,
		toOwner: string,
		words?: string,
		only?: readonly string[],
	): AttachmentView[] {
		const projectId = this.attachmentProject(fromOwner)
		const targetProject = this.attachmentProject(toOwner)
		if (only !== undefined && !Array.isArray(only)) throw new Error('Invalid attachments.')
		const files = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === fromOwner && file.draft && (!only || only.includes(file.view.id)),
		)
		// The rules of a place are about files: words alone go wherever a draft can be saved.
		if (targetProject !== projectId && (words === undefined || files.length))
			this.assertBoxMayMove(fromOwner, toOwner)
		const existing = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === toOwner && file.draft,
		)
		validateAttachmentBatch([...new Set([...existing, ...files])])
		const boxes =
			words === undefined || fromOwner === toOwner
				? undefined
				: { from: this.draftOwner(fromOwner), to: this.draftOwner(toOwner), words }
		// The source's own words are on their way out, so they do not count against the room.
		if (boxes) this.assertDraftSpace(boxes.words, boxes.to, boxes.from)
		for (const file of files) file.ownerId = toOwner
		if (boxes) {
			this.setDraft(fromOwner, boxes.from, '')
			this.setDraft(toOwner, boxes.to, boxes.words)
		}
		// Never thrown once the boxes have moved: a failed write is said by its own notice.
		this.persistDesktop(true)
		return this.attachments(toOwner)
	}
	/**
	 * The files of a box follow the person's choice of place only while nothing was sent from either
	 * side, never into or out of a Pal, and only into a folder that is trusted.
	 */
	private assertBoxMayMove(fromOwner: string, toOwner: string): void {
		const unsent = (ownerId: string) => {
			const session = this.conversations.get(ownerId)
			const projectId = this.attachmentProject(ownerId)
			if (session?.hasPrompted || session?.view.palId) return false
			return projectId === NO_PROJECT_DRAFT || !this.projects.get(projectId)?.view.palId
		}
		if (!unsent(fromOwner) || !unsent(toOwner))
			throw new ExpectedHostAnswer('This conversation belongs to another project.')
		if (!this.filesAdmitted(this.attachmentProject(toOwner)))
			throw new ExpectedHostAnswer('Trust this folder before attaching files.')
	}
	private assertPalAdmission(palId?: string, computerWork = false): void {
		if (!palId) return
		this.assertPalAvailable(palId)
		if (this.changingPals.has(palId))
			throw new ExpectedHostAnswer('Wait for this Pal’s changes to finish.')
		if (computerWork && this.operatorComputers.has(palId))
			throw new ExpectedHostAnswer('Return this Pal computer’s control before sending a message.')
		if (this.palRecords.get(palId)?.paused)
			throw new ExpectedHostAnswer('Resume this Pal before sending a message.')
	}
	private async liveInputStatus(
		session: Conversation,
		client: RuntimeClient,
		runtimeId: string,
		scopeId?: string,
	): Promise<LiveInputStatus> {
		const result = await client.request(
			'namzu/conversations/input/status',
			{ sessionId: runtimeId, ...(scopeId ? { scopeId } : {}) },
			8_000,
		)
		if (session.client !== client || session.runtimeSessionId !== runtimeId)
			throw new ExpectedHostAnswer(
				'The conversation connection changed while sending. Your draft is retained.',
			)
		const status = readLiveInputStatus(result)
		if (scopeId && status.scopeId !== scopeId)
			throw new Error('Namzu returned a different live input scope.')
		return status
	}
	private async refreshLiveInputs(session: Conversation): Promise<LiveInputStatus | undefined> {
		if (!session.turn.liveInputs.size) return
		if (session.liveInputRead) return session.liveInputRead
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const revision = session.executionRevision ?? 0
		const scopeId = [...session.turn.liveInputs.values()][0]?.scopeId
		if (!scopeId) return undefined
		const read = (async () => {
			const status = await this.liveInputStatus(session, client, runtimeId, scopeId)
			if (
				this.conversations.get(session.view.id) !== session ||
				session.executionRevision !== revision
			)
				return undefined
			for (const receipt of session.turn.liveInputs.values()) {
				if (receipt.scopeId !== scopeId || receipt.status === 'delivered') continue
				const observed = status.inputs.find((item) => item.id === receipt.id)?.status
				if (!observed) continue
				if (receipt.unknown) {
					session.turn.confirmReceipt(receipt, 'pending')
					this.emit({
						kind: 'live-input',
						sessionId: session.view.id,
						inputId: receipt.id,
						prompt: receipt.prompt,
						status: 'pending',
					})
				}
				if (observed !== 'delivered') continue
				this.liveInputDelivered(session, receipt)
			}
			return status
		})()
		session.liveInputRead = read
		try {
			return await read
		} finally {
			if (session.liveInputRead === read) session.liveInputRead = undefined
		}
	}
	/** The model has a message sent into the reply: its waiting row gives way to the message. */
	private liveInputDelivered(
		session: Conversation,
		receipt: Readonly<LiveInputReceipt>,
		atEnd?: true,
	): void {
		session.turn.confirmReceipt(receipt, 'delivered')
		if (session.draft === receipt.prompt && session.draftRevision === receipt.draftRevision) {
			session.draft = ''
			this.persistDesktop()
		}
		this.emit({
			kind: 'live-input',
			sessionId: session.view.id,
			inputId: receipt.id,
			prompt: receipt.prompt,
			status: 'delivered',
			...(atEnd ? { atEnd } : {}),
		})
	}
	/**
	 * Takes back a message sent into the running reply that the model has not read: its words are
	 * the person's again and the reply goes on. The engine decides whether it was read.
	 */
	async withdrawLiveInput(sessionId: string, inputId: string): Promise<LiveWithdrawResult> {
		const session = this.session(sessionId)
		const client = session.client
		if (!client.supportsLiveInputWithdraw()) return { outcome: 'unsupported' }
		// One still being handed over is waited for: before that the engine does not have it to give.
		await Promise.allSettled([...(session.liveInputCalls ?? [])])
		const receipt = session.turn.liveInputs.get(inputId)
		if (receipt?.status === 'delivered') return { outcome: 'read' }
		if (!receipt || !session.running || session.client !== client) return { outcome: 'gone' }
		const runtimeId = session.runtimeSessionId
		const operation = (async (): Promise<LiveWithdrawResult> => {
			let reply: Record<string, unknown>
			try {
				reply = (await client.request(
					'namzu/conversations/input/withdraw',
					{ sessionId: runtimeId, scopeId: receipt.scopeId, inputId },
					8_000,
				)) as Record<string, unknown>
			} catch (error) {
				// An engine that is silent, slow or gone says so in its own words.
				if (
					unanswered(error) ||
					error instanceof ExpectedRuntimeCloseError ||
					(error instanceof Error && error.message === ENGINE_NOT_CONNECTED)
				)
					throw error
				// Whether the engine still has it is not known here: the reply's end settles it.
				throw new ExpectedHostAnswer('Namzu couldn’t take that message back.')
			}
			if (reply?.withdrawn !== true) {
				await this.refreshLiveInputs(session).catch(() => undefined)
				return { outcome: 'read' }
			}
			session.turn.removeReceipt(inputId)
			session.turn.clearSteerAttempt()
			this.emit({
				kind: 'live-input',
				sessionId,
				inputId,
				prompt: receipt.prompt,
				status: 'queued',
				withdrawn: true,
			})
			try {
				if (!session.draft) this.saveDraft(sessionId, receipt.prompt)
			} catch {
				// The draft store is full: the words still go back to the box they came from.
			}
			return {
				outcome: 'withdrawn',
				prompt: receipt.prompt,
				...(receipt.pasted?.length ? { pasted: receipt.pasted } : {}),
			}
		})()
		// The end of the reply waits for this, so it does not queue a message that is being taken back.
		if (!session.liveInputCalls) session.liveInputCalls = new Set()
		const calls = session.liveInputCalls
		calls.add(operation)
		try {
			return await operation
		} finally {
			calls.delete(operation)
		}
	}
	async sendCurrent(
		sessionId: string,
		text: string,
		options?: DesktopSendOptions,
		/** The id the message already has as a waiting row, so it keeps its place on screen once taken in. */
		fixedInputId?: string,
	): Promise<'accepted' | 'queued'> {
		let prompt = text
		const session = this.session(sessionId)
		this.selfArchive.delete(sessionId)
		this.assertNotPaused(session.view.projectId)
		this.assertFolderPresent(session.view.projectId)
		this.assertCopyForMessage(session)
		this.assertNotSummarising(sessionId)
		// A reply that has ended and is still being closed takes no words, nor does one whose worktree
		// is being made; `send` keeps them waiting.
		if (session.admitting && !session.turn.settling && !session.carriesIntoWorktree)
			throw new ExpectedHostAnswer(STILL_BUSY_KEPT)
		if (this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s settings change to finish.')
		if (
			options !== undefined &&
			(!options || typeof options !== 'object' || Array.isArray(options))
		)
			throw new Error('Invalid message options.')
		if (
			options?.effort !== undefined &&
			(typeof options.effort !== 'string' ||
				!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(
					options.effort,
				))
		)
			throw new Error('Invalid reasoning effort.')
		if (options?.permissionMode !== undefined && !isReviewModeId(options.permissionMode))
			throw new Error('Invalid permission mode.')
		if (options?.speed !== undefined && options.speed !== 'fast' && options.speed !== 'ultrafast')
			throw new Error('Invalid speed choice.')
		if (options?.hypermode !== undefined && typeof options.hypermode !== 'boolean')
			throw new Error('Invalid hypermode choice.')
		if (
			options?.attachmentIds !== undefined &&
			(!Array.isArray(options.attachmentIds) ||
				options.attachmentIds.length > MAX_ATTACHMENT_COUNT ||
				new Set(options.attachmentIds).size !== options.attachmentIds.length)
		)
			throw new Error('Invalid attachments.')
		if (options?.command !== undefined && typeof options.command !== 'boolean')
			throw new Error('Invalid command choice.')
		if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 50_000)
			throw new ExpectedHostAnswer('Enter a message under 50,000 characters.')
		if (!session.running) {
			const halts = session.turn.halts
			await this.assertSettingsUnchanged(this.project(session.view.projectId))
			// A Stop said meanwhile has no reply to end: the message is not handed over.
			if (session.turn.halts !== halts) throw new StoppedBeforeSend()
		}
		if (
			!session.running ||
			!!session.projection.stopReason ||
			session.view.palId ||
			(session.view.harness && session.view.harness !== 'namzu') ||
			options?.attachmentIds?.length ||
			// A command starts a message of its own; it cannot be read into the running reply.
			options?.command ||
			!session.client.supportsLiveInput()
		) {
			// A waiting message the caller still owns stays where it is; only a fresh one is queued here.
			if (fixedInputId === undefined) await this.send(sessionId, prompt, options)
			return 'queued'
		}
		this.assertLiveFiles(session, prompt)
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const revision = session.executionRevision ?? 0
		const draftRevision = session.draftRevision ?? 0
		const halts = session.turn.halts
		const route = this.chosenRoute(session)
		const assertCurrent = () => {
			const project = this.project(session.view.projectId)
			if (
				this.closing ||
				this.conversations.get(sessionId) !== session ||
				!session.running ||
				!!session.projection.stopReason ||
				session.client !== client ||
				session.runtimeSessionId !== runtimeId ||
				session.executionRevision !== revision ||
				project.client !== client ||
				project.view.status !== 'ready' ||
				!project.view.trusted ||
				session.view.palId ||
				(session.view.harness && session.view.harness !== 'namzu')
			)
				throw new ExpectedHostAnswer('The running conversation changed. Your draft is retained.')
		}
		const operation = (async (): Promise<'accepted' | 'queued'> => {
			assertCurrent()
			const waiting = session.queue.filter((item) => item.id !== fixedInputId)
			if (waiting.length + session.turn.liveInputs.size >= 20)
				throw new ExpectedHostAnswer('The message queue is full.')
			const predecessors = [
				...waiting.map((item) => item.id),
				...[...session.turn.liveInputs.values()].map((item) => item.id),
			]
			const status = await this.liveInputStatus(session, client, runtimeId)
			assertCurrent()
			// A Stop pressed while the engine was asked wins: the message is not handed to this reply.
			if (!status.available || !status.scopeId || session.turn.halts !== halts) {
				if (fixedInputId === undefined) await this.send(sessionId, prompt, options)
				return 'queued'
			}
			if (fixedInputId !== undefined) {
				// Removed or rewritten while the engine was asked: what the row says now is what goes.
				const row = session.queue.find((item) => item.id === fixedInputId)
				if (!row || session.turn.held(fixedInputId)) return 'accepted'
				prompt = row.prompt
			}
			const scopeId = status.scopeId
			// A waiting row holds its own ranges, moved with every edit of its words.
			const pasted =
				fixedInputId === undefined
					? readPastedRanges(options?.pasted, prompt)
					: (session.queue.find((item) => item.id === fixedInputId)?.pasted ?? [])
			const inputId = session.turn.steerId(
				{ client, runtimeId, executionRevision: revision, scopeId, draftRevision, prompt },
				() => fixedInputId ?? randomUUID(),
			)
			const receipt: LiveInputReceipt = session.turn.liveInputs.get(inputId) ?? {
				id: inputId,
				createdAt: Date.now(),
				prompt,
				scopeId,
				status: 'pending',
				unknown: true,
				predecessors,
				draftRevision,
				...(pasted.length ? { pasted } : {}),
				...(options ? { options: resolveComposerSendOptions(options) } : {}),
				...(route ? { route } : {}),
			}
			session.turn.admitSteer(receipt, fixedInputId)
			if (fixedInputId !== undefined) this.state(session)
			// Anchor the authored input before dispatch. A provider update can overtake
			// its ACK or the later delivery-status read.
			this.emit({
				kind: 'live-input',
				sessionId,
				inputId,
				prompt,
				status: 'unknown',
			})
			let acceptedStatus = status.inputs.find((item) => item.id === inputId)?.status
			try {
				if (!acceptedStatus) {
					// It is on disk before the engine can have it: a kill from here on neither loses it
					// nor offers it as one that was not sent.
					if (!(await this.keepAdmitted(session, prompt)))
						throw new ExpectedHostAnswer(NOT_SENT_UNSAVED)
					const material = materialRanges(prompt, prompt.length, receipt.pasted)
					// The reply takes them with the message. Not while another model is chosen: they are
					// that model's, which starts with the next reply.
					const chosen =
						status.settings && sameRoute(receipt.route, session.replyRoute)
							? receipt.options
							: undefined
					const reply = (await client.request(
						'namzu/conversations/input',
						{
							sessionId: runtimeId,
							scopeId,
							inputId,
							prompt,
							...(status.pasted && material.length ? { pasted: material } : {}),
							...(chosen ? { effort: chosen.effort ?? null, speed: chosen.speed ?? null } : {}),
						},
						8_000,
					)) as Record<string, unknown>
					if (reply?.accepted !== true || reply.scopeId !== scopeId || reply.inputId !== inputId)
						throw new Error('Namzu did not confirm this live message.')
					acceptedStatus = 'pending'
				}
			} catch (error) {
				// The exact attempt exists before dispatch. A lost ACK plus a failed
				// status read must remain visible to settlement as an unknown delivery.
				try {
					const known = await this.liveInputStatus(session, client, runtimeId, scopeId)
					acceptedStatus = known.inputs.find((item) => item.id === inputId)?.status
				} catch {
					this.emit({
						kind: 'live-input',
						sessionId,
						inputId,
						prompt,
						status: 'unknown',
					})
					throw error
				}
				if (!acceptedStatus) {
					// The reply does not have it: a message taken from the waiting list goes back there.
					if (receipt.row) {
						session.turn.requeueSteer(receipt, false)
						this.state(session)
					} else session.turn.removeReceipt(inputId)
					this.released(session)
					session.turn.clearSteerAttempt()
					this.emit({
						kind: 'live-input',
						sessionId,
						inputId,
						prompt,
						status: 'queued',
					})
					throw error
				}
			}
			if (
				this.conversations.get(sessionId) !== session ||
				session.client !== client ||
				session.runtimeSessionId !== runtimeId ||
				session.executionRevision !== revision
			)
				throw new ExpectedHostAnswer(
					'The conversation changed after live input admission. Its delivery is being reconciled.',
				)
			// The engine may have said the model has it before this answer to the send came back.
			if (receipt.status !== 'delivered')
				session.turn.confirmReceipt(receipt, acceptedStatus ?? 'pending')
			session.turn.clearSteerAttempt()
			if (this.waitingMessages?.readOnly) this.released(session)
			if (session.draft === prompt && session.draftRevision === draftRevision) {
				session.draft = ''
				this.persistDesktop()
			}
			this.emit({
				kind: 'live-input',
				sessionId,
				inputId,
				prompt,
				status: 'pending',
			})
			if (receipt.status === 'delivered') {
				this.emit({
					kind: 'live-input',
					sessionId,
					inputId,
					prompt,
					status: 'delivered',
				})
			} else {
				session.liveInputReadOnNextUpdate = true
				// Read again at a model or tool boundary, then at settlement.
			}
			return 'accepted'
		})()
		if (!session.liveInputCalls) session.liveInputCalls = new Set()
		const calls = session.liveInputCalls
		calls.add(operation)
		try {
			return await operation
		} finally {
			calls.delete(operation)
		}
	}
	send(
		sessionId: string,
		prompt: string,
		options?: DesktopSendOptions,
		point?: LiveScreenPoint,
		/** The pull request watch sends this one, not the person, from this news. */
		watched?: MessageNotice,
	): void | Promise<void> {
		const session = this.session(sessionId)
		// While the reply's own move is made it is still that reply: what is sent waits behind it.
		const carrying = session.carriesIntoWorktree === true
		if (this.makingWorktree.has(sessionId) && !carrying)
			throw new ExpectedHostAnswer(STILL_BUSY_KEPT)
		// A new message of the person's own: they go on here, so an archive left waiting is off.
		if (!watched) this.selfArchive.delete(sessionId)
		const setup = this.setupFailures.get(sessionId)
		if (setup) {
			// The message that found the setup failed stays in the box, once; the next one goes.
			if (setup.unsent) {
				setup.unsent = false
				throw Object.assign(new ExpectedHostAnswer(WORKTREE_SETUP_UNSENT), {
					notSent: true,
				})
			}
			this.setupFailures.delete(sessionId)
			this.emitConversationView(session)
		}
		if (options && typeof options === 'object' && options.worktree !== undefined) {
			const { worktree, ...rest } = options
			// One that has its worktree sends as any other.
			return this.checkouts.get(sessionId)
				? this.send(sessionId, prompt, rest, point)
				: this.sendInWorktree(session, prompt, rest, readWorktreeRequest(worktree), point)
		}
		// A file the box named in the project folder before the first message is the worktree's copy.
		if (
			this.checkouts.get(sessionId) &&
			(this.movedDrafts.has(sessionId) || this.neverSent(session))
		) {
			const moved = this.namedInWorktree(session, prompt, options)
			if (moved.prompt !== prompt) {
				if (session.draft === prompt) session.draft = moved.prompt
				// Should it be given back, it comes back as written: the box knows it by those words.
				this.movedWords.set(sessionId, { sent: moved.prompt, written: prompt })
				return this.send(sessionId, moved.prompt, moved.options, point, watched)
			}
		}
		if (options?.held) return this.holdMessage(session, prompt, options)
		// Only the main-process control bar can supply a point. Never put it in
		// composer options, an editable queue item, a saved draft or a retry.
		if (
			point &&
			(!session.computerSession ||
				session.running ||
				!selectionCurrent(point) ||
				options?.attachmentIds?.length ||
				options?.pasted?.length ||
				(session.view.harness && session.view.harness !== 'namzu'))
		)
			throw new ExpectedHostAnswer(
				'The screen target is no longer available. Please repeat the request.',
			)
		if (session.computerClosing || (session.computerSession && session.needsLoad))
			throw new ExpectedHostAnswer('Start a new computer session.')
		if (session.computerFullAccess && this.options.screenTaskFullAccess?.() !== true)
			throw new ExpectedHostAnswer('Full access ended. Reopen Computer Use.')
		if (session.computerSession && options?.permissionMode && options.permissionMode !== 'prompt')
			throw new ExpectedHostAnswer('Choose permissions for the Computer Use bar in Settings.')
		this.assertFolderPresent(session.view.projectId)
		this.assertCopyForMessage(session)
		this.assertNotSummarising(sessionId)
		// A reply that has ended and is still being closed: the message waits behind it like any other.
		const settling = session.turn.settling && !point
		if (session.admitting && !settling && !carrying) throw new ExpectedHostAnswer(STILL_BUSY_KEPT)
		this.assertPalAdmission(session.view.palId)
		if (this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s settings change to finish.')
		if (
			options !== undefined &&
			(!options || typeof options !== 'object' || Array.isArray(options))
		)
			throw new Error('Invalid message options.')
		const ids = options?.attachmentIds ?? []
		if (session.view.harness && session.view.harness !== 'namzu') {
			if (ids.length)
				throw new ExpectedHostAnswer(
					'This assistant can’t take attachments yet. Your draft is kept.',
				)
			const supportedReviewModes =
				session.view.harness === 'codex-cli'
					? ['prompt', 'plan', 'accept-edits', 'auto', 'bypass', 'strict']
					: ['prompt', 'plan']
			if (options?.permissionMode && !supportedReviewModes.includes(options.permissionMode))
				throw new ExpectedHostAnswer(
					session.view.harness === 'claude-code'
						? 'This assistant only supports Ask first and Plan only. Pick one of those.'
						: 'This assistant doesn’t support that approval choice. Pick another one.',
				)
		}
		const files = this.draftFiles(session, ids)
		if (
			files.some((file) => file.image || file.images?.length) &&
			!session.client.supportsPromptAttachments()
		)
			throw new ExpectedHostAnswer('Update Namzu to a version that can receive image attachments.')
		assertSendValues(options)
		if (
			(options?.effort !== undefined ||
				options?.speed !== undefined ||
				options?.hypermode !== undefined ||
				(options?.permissionMode !== undefined && options.permissionMode !== 'prompt')) &&
			!session.client.supportsPromptOptions()
		)
			throw new ExpectedHostAnswer('Update Namzu to a version that can apply message settings.')
		if (typeof prompt !== 'string' || (!prompt.trim() && !files.length) || prompt.length > 50_000)
			throw new ExpectedHostAnswer('Enter a message under 50,000 characters.')
		const pasted = readPastedRanges(options?.pasted, prompt)
		// Before anything is taken from the box: the message stays there to be changed.
		this.assertLiveFiles(session, prompt)
		const replaces = options?.replaces
		if (replaces !== undefined) {
			if (typeof replaces !== 'string' || !replaces || replaces.length > 200)
				throw new Error('Invalid message to replace.')
			if (session.running || settling || carrying)
				throw new ExpectedHostAnswer('Wait for the reply to finish. Your message is kept.')
			if (!this.canReplace(session))
				throw new ExpectedHostAnswer(
					'This message can’t be replaced here. Send your words from the message box instead.',
				)
		}
		if (options?.rewind !== undefined) {
			if (options.rewind === null || typeof options.rewind !== 'object' || replaces !== undefined)
				throw new Error('Invalid message to rewind to.')
			if (session.running || settling || carrying)
				throw new ExpectedHostAnswer('Wait for the reply to finish. Your message is kept.')
			if (!this.canReplace(session) || !session.client.conversationRewind)
				throw new ExpectedHostAnswer('This conversation can’t be rewound here.')
		}
		const captured = this.capturedMessage(session, prompt, files, pasted, options)
		if (watched) {
			captured.watched = true
			captured.notice = watched
		}
		if (session.running || settling || carrying) {
			if (this.waitingMessages?.readOnly && !session.computerSession)
				throw new ExpectedHostAnswer(WAITING_LIST_READ_ONLY)
			if (session.queue.length >= 20)
				throw new ExpectedHostAnswer(
					'The message queue is full. Send or remove a waiting message first.',
				)
			for (const file of files) {
				file.draft = false
				file.ownerId = sessionId
			}
			// A newer admitted queue item owns the empty composer. An earlier
			// preflight failure must not put its prompt back over that ownership.
			session.draftRevision = (session.draftRevision ?? 0) + 1
			captured.draftRevision = session.draftRevision
			session.turn.enqueue(captured)
			if (session.draft === prompt) session.draft = ''
			const kept = this.keepAdmitted(session, prompt, files)
			this.state(session, undefined, undefined, undefined, settling)
			return kept.then((saved) => {
				if (saved) return
				// Not on disk: back to the box, unless it has started meanwhile and `run` looks again.
				const index = session.queue.findIndex((item) => item.id === captured.id)
				if (index < 0) return
				for (const file of captured.files) file.draft = true
				session.draft ||= prompt
				session.turn.removeQueued(index)
				this.released(session)
				this.persistDesktop(true)
				this.state(session, undefined, undefined, undefined, session.turn.settling)
				throw new ExpectedHostAnswer(NOT_QUEUED_UNSAVED)
			})
		}
		if (!session.computerSession && session.client.supportsTurnRetry()) {
			const admission = Symbol('prompt admission')
			const selectionRevision = session.selectionRevision ?? 0
			session.turn.holdAdmission(admission)
			const preparing = new SendPreparation()
			session.preparing = preparing
			return (async () => {
				await preparing.step(this.reattach(session))
				const assertCurrent = this.metadataRead(this.project(session.view.projectId), session)
				const status = await preparing.step(this.refreshRetry(session))
				preparing.check()
				assertCurrent()
				if (
					session.admitting !== admission ||
					(session.selectionRevision ?? 0) !== selectionRevision ||
					this.changingPlugins.has(sessionId)
				)
					throw new ExpectedHostAnswer(
						'This conversation’s settings changed during admission. Your draft is retained.',
					)
				if (status.closable && session.client.supportsAbandonPaused()) {
					// The person chose to go on, usually on another model. A reply that stopped on a provider
					// failure is closed first, durably and with its unknown usage kept, then this message runs
					// on the model selected now. A turn waiting for an approval never reaches this branch.
					this.assertPalAdmission(session.view.palId)
					await session.client.request('namzu/sessions/abandon-paused', {
						sessionId: session.runtimeSessionId,
						// The failed message stays in the transcript and in what the provider is shown.
						withdrawMessages: false,
					})
					// The turn is closed durably now, so the window must hear it even when this send is stale.
					this.emit({ kind: 'turn-closed', sessionId })
					if (
						session.admitting !== admission ||
						(session.selectionRevision ?? 0) !== selectionRevision ||
						this.changingPlugins.has(sessionId)
					)
						throw new ExpectedHostAnswer(
							'This conversation’s settings changed during admission. Your draft is retained.',
						)
				} else if (status.retry || status.notice || session.projection.reason === 'paused')
					throw new ExpectedHostAnswer(
						status.notice ??
							'This conversation has a paused reply. Try it again before you send a new message. Your draft is kept.',
					)
				preparing.check()
				this.assertPalAdmission(session.view.palId)
				this.admitMessage(session, captured)
			})().finally(() => {
				// The run made its own by now; this one is only cleared when it never started.
				if (session.preparing === preparing) session.preparing = undefined
				preparing.close()
				session.turn.releaseAdmission(admission)
			})
		}
		if (session.projection.reason === 'paused')
			throw new ExpectedHostAnswer(
				'This reply is paused. Your draft is kept. Update Namzu to try it again.',
			)
		this.admitMessage(session, captured, point)
	}
	/** The draft files a message names, each checked to be this conversation's to send. */
	private draftFiles(session: Conversation, ids: readonly string[]): OwnedAttachment[] {
		if (
			!Array.isArray(ids) ||
			ids.length > MAX_ATTACHMENT_COUNT ||
			new Set(ids).size !== ids.length
		)
			throw new Error('Invalid attachments.')
		const files = ids.map((id) => {
			const file = this.attachmentFiles.get(id)
			if (
				!file ||
				!file.draft ||
				(file.ownerId !== session.view.id && file.ownerId !== `project:${session.view.projectId}`)
			)
				throw new ExpectedHostAnswer('This attachment belongs to another draft.')
			return file
		})
		validateAttachmentBatch(files)
		return files
	}
	/** A message as it was written, with the model it was written for: wherever it starts, on that one. */
	private capturedMessage(
		session: Conversation,
		prompt: string,
		files: OwnedAttachment[],
		pasted: { start: number; end: number }[],
		options: DesktopSendOptions | undefined,
	): PendingMessage {
		const named = options?.submissionId
		const replaces = options?.replaces
		const route = this.chosenRoute(session)
		return {
			id:
				typeof named === 'string' &&
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(named) &&
				!session.queue.some((item) => item.id === named) &&
				!session.turn.liveInputs.has(named)
					? named
					: randomUUID(),
			createdAt: Date.now(),
			prompt,
			files,
			draftRevision: session.draftRevision ?? 0,
			...(pasted.length ? { pasted } : {}),
			...(options?.command && prompt.startsWith('/') ? { command: true as const } : {}),
			...(replaces ? { replaces } : {}),
			...(replaces && this.editingInPlace.has(session.view.id) ? { inPlace: true as const } : {}),
			...(options?.rewind ? { rewind: { ...options.rewind } } : {}),
			...(route ? { route } : {}),
			...(options || session.view.palId
				? { options: resolveComposerSendOptions(options, session.view.palId) }
				: {}),
		}
	}
	/**
	 * Keeps a message the window could not send. It asks nothing of the engine, the model choice or
	 * an admission, any of which may still be busy with the very send that was stopped.
	 */
	private holdMessage(
		session: Conversation,
		prompt: string,
		options: DesktopSendOptions,
	): Promise<void> {
		const files = this.draftFiles(session, options.attachmentIds ?? [])
		assertSendValues(options)
		if (typeof prompt !== 'string' || (!prompt.trim() && !files.length) || prompt.length > 50_000)
			throw new ExpectedHostAnswer('Enter a message under 50,000 characters.')
		const { replaces } = options
		if (
			replaces !== undefined &&
			(typeof replaces !== 'string' || !replaces || replaces.length > 200)
		)
			throw new Error('Invalid message to replace.')
		const pasted = readPastedRanges(options.pasted, prompt)
		const message = this.capturedMessage(session, prompt, files, pasted, options)
		for (const file of files) {
			file.draft = false
			file.ownerId = session.view.id
		}
		session.turn.holdBack(message)
		this.persistDesktop(true)
		const kept = this.keepWaiting(session)
		this.state(session)
		return kept.then((saved) => {
			if (!saved)
				throw new ExpectedHostAnswer(
					'Your message is in the waiting list, but it couldn’t be saved to disk. Copy it before you quit Namzu.',
				)
		})
	}
	/** The person cancelled an edit: what waits from it is an ordinary message now. */
	dropReplacement(sessionId: string, messageId: string): void {
		this.session(sessionId).turn.dropReplacement(messageId)
	}
	private admitMessage(
		session: Conversation,
		captured: PendingMessage,
		point?: LiveScreenPoint,
	): void {
		const { prompt, files } = captured
		for (const file of files) {
			file.draft = false
			file.ownerId = session.view.id
		}
		if (session.draft === prompt && !captured.inPlace) session.draft = ''
		this.startRun(session, captured, point)
	}
	private async refreshRetry(session: Conversation): Promise<DesktopRetryStatus> {
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const executionRevision = session.executionRevision ?? 0
		const selectionRevision = session.selectionRevision ?? 0
		const result = client.supportsTurnRetry()
			? await client.request('namzu/sessions/retry-status', {
					sessionId: runtimeId,
				})
			: {}
		if (
			this.closing ||
			this.conversations.get(session.view.id) !== session ||
			this.projects.get(session.view.projectId)?.client !== client ||
			this.projects.get(session.view.projectId)?.view.status !== 'ready' ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeId
		)
			throw new Error(
				'Namzu couldn’t check whether this reply can be tried again. Try again in a moment.',
			)
		if (!result || typeof result !== 'object' || Array.isArray(result))
			throw new Error(
				'Namzu couldn’t check whether this reply can be tried again. Try again in a moment.',
			)
		const { retry, notice, unknownUsage, closable, handoff } = result as DesktopRetryStatus
		if (
			(retry !== undefined &&
				(!retry ||
					typeof retry !== 'object' ||
					typeof retry.turnId !== 'string' ||
					!retry.turnId ||
					retry.turnId.length > 200 ||
					typeof retry.checkpointId !== 'string' ||
					!retry.checkpointId ||
					retry.checkpointId.length > 200 ||
					(retry.original !== undefined &&
						(!retry.original ||
							typeof retry.original !== 'object' ||
							typeof retry.original.provider !== 'string' ||
							typeof retry.original.model !== 'string' ||
							retry.original.provider.length > 200 ||
							retry.original.model.length > 400)))) ||
			(handoff !== undefined && !validHandoff(handoff)) ||
			(closable !== undefined && closable !== true) ||
			(notice !== undefined && (typeof notice !== 'string' || notice.length > 2_000)) ||
			(unknownUsage !== undefined &&
				(!Number.isSafeInteger(unknownUsage) || unknownUsage < 1 || unknownUsage > 100_000))
		)
			throw new Error(
				'Namzu couldn’t check whether this reply can be tried again. Try again in a moment.',
			)
		if ((session.executionRevision ?? 0) !== executionRevision || session.running)
			throw new OvertakenReadError(
				'This reply changed while Namzu checked it. Open the conversation again.',
			)
		if (
			(session.selectionRevision ?? 0) !== selectionRevision ||
			session.selectionPending ||
			this.changingPlugins.has(session.view.id)
		)
			throw new OvertakenReadError(
				'This conversation’s settings changed while Namzu checked it. Open the conversation again.',
			)
		if (
			JSON.stringify(session.projection.retry) !== JSON.stringify(retry) ||
			JSON.stringify(session.projection.handoff) !== JSON.stringify(handoff) ||
			session.projection.retryNotice !== notice ||
			session.projection.retryClosable !== closable ||
			session.projection.retryUnknownUsage !== unknownUsage
		)
			this.emit({
				kind: 'retry-status',
				sessionId: session.view.id,
				retry,
				...(handoff ? { handoff } : {}),
				notice,
				...(closable ? { closable } : {}),
				...(unknownUsage ? { unknownUsage } : {}),
			})
		// Read after the network came back: a reply found waiting for it goes on now.
		queueMicrotask(() => this.continueWaiting(session))
		return {
			...(retry ? { retry } : {}),
			...(handoff ? { handoff } : {}),
			...(notice ? { notice } : {}),
			...(closable ? { closable } : {}),
			...(unknownUsage ? { unknownUsage } : {}),
		}
	}
	private async readTasksSnapshot(session: Conversation, force = false): Promise<void> {
		const client = session.client
		if (
			this.closing ||
			this.projects.get(session.view.projectId)?.view.status !== 'ready' ||
			!client.supportsTasks() ||
			(session.view.harness && session.view.harness !== 'namzu')
		)
			return
		if (session.taskRead) {
			const current = await session.taskRead
			if (force || !current) await this.readTasksSnapshot(session, force)
			return
		}
		if (!force && session.tasksClient === client) return
		if (!session.hasPrompted) {
			session.tasksClient = client
			return
		}
		const runtimeId = session.runtimeSessionId
		const taskRevision = session.taskRevision ?? 0
		const executionRevision = session.executionRevision ?? 0
		const current = () =>
			!this.closing &&
			this.conversations.get(session.view.id) === session &&
			session.client === client &&
			session.runtimeSessionId === runtimeId &&
			this.projects.get(session.view.projectId)?.client === client &&
			this.projects.get(session.view.projectId)?.view.status === 'ready' &&
			(session.taskRevision ?? 0) === taskRevision &&
			(session.executionRevision ?? 0) === executionRevision
		const operation = (async () => {
			try {
				const result = await client.request('namzu/tasks/list', {
					sessionId: runtimeId,
				})
				if (!current()) return false
				const tasks = readTasks(result)
				if (!tasks) throw new Error('Invalid task list.')
				session.tasksClient = client
				this.emit({ kind: 'tasks', sessionId: session.view.id, tasks })
				return true
			} catch (error) {
				if (current()) {
					try {
						this.diagnostics?.record('cli_notice', {
							operation: 'namzu/tasks/list',
							error,
						})
					} catch {
						/* Diagnostics cannot break task readout or prompt settlement. */
					}
					this.emit({
						kind: 'tasks',
						sessionId: session.view.id,
						notice: 'Task list unavailable. Retained task states may be out of date.',
					})
				}
				return current()
			}
		})()
		session.taskRead = operation
		try {
			await operation
		} finally {
			if (session.taskRead === operation) session.taskRead = undefined
		}
	}
	async retryLastTurn(sessionId: string): Promise<void> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (!session.hasPrompted)
			throw new ExpectedHostAnswer('Send your saved draft from the message box.')
		if (
			session.projection.stopReason !== 'error' ||
			session.projection.retry ||
			session.projection.retryNotice
		)
			throw new ExpectedHostAnswer('This reply is no longer available to try again.')
		this.assertPalAdmission(session.view.palId)
		// The saved message is sent again from history, so what it names is checked here.
		const asked = [...session.projection.messages]
			.reverse()
			.find((message) => message.role === 'user' && !message.unsent)
		if (asked) this.assertLiveFiles(session, asked.text)
		const admission = Symbol('failed reply retry admission')
		session.turn.holdAdmission(admission)
		const preparing = new SendPreparation()
		session.preparing = preparing
		try {
			await preparing.step(this.reattach(session))
			preparing.check()
			if (!session.client.supportsRetryLastTurn())
				throw new ExpectedHostAnswer('Update Namzu to try this saved message again.')
			if (this.conversations.get(sessionId) !== session || session.admitting !== admission)
				throw new ExpectedHostAnswer('This conversation is no longer available.')
			this.startRun(session, {
				createdAt: Date.now(),
				id: randomUUID(),
				prompt: '',
				files: [],
				repeatFailed: true,
				draftRevision: session.draftRevision ?? 0,
				options: this.draftSettings(sessionId).options,
			})
		} finally {
			if (session.preparing === preparing) session.preparing = undefined
			preparing.close()
			session.turn.releaseAdmission(admission)
		}
	}
	async retryTurn(
		sessionId: string,
		turnId: string,
		checkpointId: string,
		options?: Omit<DesktopSendOptions, 'attachmentIds'>,
		/** The network came back: tried only if the engine still says the reply waits for it. */
		afterOutage = false,
	): Promise<void> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (!session.client.supportsTurnRetry())
			throw new ExpectedHostAnswer('Update Namzu to retry paused turns.')
		this.assertPalAdmission(session.view.palId, true)
		this.assertCopy(session)
		if (
			options !== undefined &&
			(!options ||
				typeof options !== 'object' ||
				Array.isArray(options) ||
				Object.keys(options).some((key) => key !== 'effort' && key !== 'permissionMode') ||
				(options.effort !== undefined &&
					!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(
						options.effort,
					)) ||
				(options.permissionMode !== undefined && !isReviewModeId(options.permissionMode)))
		)
			throw new Error('Invalid retry settings.')
		const admission = Symbol('retry admission')
		const selectionRevision = session.selectionRevision ?? 0
		session.turn.holdAdmission(admission)
		const preparing = new SendPreparation()
		session.preparing = preparing
		try {
			await preparing.step(this.reattach(session))
			const assertCurrent = this.metadataRead(this.project(session.view.projectId), session)
			const status = await preparing.step(this.refreshRetry(session))
			preparing.check()
			assertCurrent()
			if (
				session.admitting !== admission ||
				(session.selectionRevision ?? 0) !== selectionRevision ||
				this.changingPlugins.has(sessionId)
			)
				throw new ExpectedHostAnswer('This conversation’s settings changed during retry admission.')
			if (afterOutage && !status.retry?.awaitsNetwork) return
			// A turn a tool paused for the person continues from the same checkpoint as a repeat does.
			const resumable = status.retry ?? status.handoff
			if (resumable?.turnId !== turnId || resumable.checkpointId !== checkpointId)
				throw new ExpectedHostAnswer(
					status.notice ??
						'This checkpoint is no longer available for retry. Open the conversation again.',
				)
			this.assertPalAdmission(session.view.palId, true)
			session.turn.submit()
			session.networkReturned = false
			session.executionRevision = (session.executionRevision ?? 0) + 1
			session.turn.clearReceipts()
			session.turn.clearSteerAttempt()
			session.liveInputReadOnNextUpdate = false
			// The retry is asked for at once from here, so a Stop is the engine's to do.
			session.preparing = undefined
			preparing.sent()
			const running = this.runRetry(session, turnId, checkpointId, options, afterOutage)
			session.runSettled = running
			const clear = () => {
				if (session.runSettled === running) session.runSettled = undefined
			}
			void running.then(clear, clear)
		} finally {
			if (session.preparing === preparing) session.preparing = undefined
			preparing.close()
			session.turn.releaseAdmission(admission)
		}
	}
	/** Undo state is the CLI's to say. A failed or stale read leaves what the card already shows. */
	private async refreshUndo(session: Conversation, turnIds?: string[]): Promise<void> {
		const client = session.client
		const runtimeId = session.runtimeSessionId
		if (!client.supportsTurnUndo() || !session.hasPrompted) return
		if (turnIds?.length === 0) return
		const result = await client.request('namzu/turns/undo-status', {
			sessionId: runtimeId,
			...(turnIds ? { turnIds } : {}),
		})
		if (
			this.closing ||
			this.conversations.get(session.view.id) !== session ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeId
		)
			return
		const turns = readUndoStatus(result)
		if (!turns) throw new Error('Namzu returned an invalid undo status.')
		this.emit({ kind: 'undo-status', sessionId: session.view.id, turns })
	}
	/** An undo read that failed is asked once more when its project reconnects, never on a timer. */
	private readonly undoRetries = new ReconnectRetries()
	private async refreshUndoQuietly(session: Conversation): Promise<void> {
		const key = session.view.id
		const projectId = session.view.projectId
		try {
			await this.refreshUndo(session)
			this.undoRetries.succeeded(projectId, key)
		} catch (error) {
			// A conversation that closed while the read was in flight is not asked for again.
			if (this.conversations.get(key) === session)
				this.undoRetries.failed(projectId, key, () => {
					const current = this.conversations.get(key)
					if (current && !this.closing) void this.refreshUndoQuietly(current)
				})
			try {
				this.diagnostics?.record('cli_notice', {
					operation: 'namzu/turns/undo-status',
					error,
				})
			} catch {
				/* Diagnostics cannot break opening a conversation. */
			}
		}
	}
	async undoStatus(sessionId: string, turnIds?: string[]): Promise<void> {
		const session = this.session(sessionId)
		if (
			turnIds !== undefined &&
			(!Array.isArray(turnIds) ||
				turnIds.length > 500 ||
				turnIds.some((id) => typeof id !== 'string' || !id || id.length > 200))
		)
			throw new Error('Invalid turns.')
		await this.refreshUndo(session, turnIds)
	}
	/**
	 * What a sent message keeps of a picture in the transcript: a copy no larger than a screen can
	 * show, so the preview budget counts small strings and holds many pictures. The engine keeps
	 * the whole picture, and the app reads it from there when the person opens it.
	 */
	/**
	 * A file the model reads from disk: it is saved in the project's `.namzu/attachments` folder and
	 * the message names where. If it cannot be saved, the message says so instead of failing.
	 */
	private async saveDocument(session: Conversation, file: OwnedAttachment): Promise<string> {
		const label = `Attached file: ${JSON.stringify(file.view.name)}`
		try {
			const root =
				this.assertCopy(session)?.folder ?? this.project(session.view.projectId).view.path
			const folder = resolve(root, '.namzu', 'attachments')
			await mkdir(folder, { recursive: true })
			const safe = Array.from(file.view.name, (char) =>
				char.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(char) ? '_' : char,
			)
				.join('')
				.slice(0, 120)
			const bytes = file.document as Buffer
			let path = resolve(folder, `${file.view.id.slice(0, 8)}-${safe}`)
			try {
				await writeFile(path, bytes, { flag: 'wx' })
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
				// Sent before. A copy changed since is someone's work: it stays, and this goes beside it.
				if (!bytes.equals(await readFile(path))) {
					path = resolve(folder, `${randomUUID().slice(0, 8)}-${safe}`)
					await writeFile(path, bytes, { flag: 'wx' })
				}
			}
			return `${label} (${file.view.mediaType}), saved at ${path}. Read it with the read tool.`
		} catch (error) {
			this.diagnostics?.record('ipc_failed', { operation: 'saveDocument', error })
			return `${label} could not be saved, so its content is not available.`
		}
	}
	private sentView(view: AttachmentView): AttachmentView {
		const copy = { ...view }
		const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(view.preview ?? '')
		const shrink = this.options.shrinkPicture
		if (!match?.[1] || !match[2] || !shrink) return copy
		try {
			const small = shrink(Buffer.from(match[2], 'base64'), match[1], SENT_PREVIEW_EDGE)
			if (small) copy.preview = `data:${small.mediaType};base64,${small.data.toString('base64')}`
		} catch {
			/* The original preview stays; a picture that cannot be shrunk is still shown. */
		}
		return copy
	}
	private readonly pictureCache = new Map<string, string>()
	private pictureCacheBytes = 0
	async readAttachmentImage(
		sessionId: string,
		messageId: string,
		index: number,
		full: boolean,
	): Promise<string> {
		const session = this.session(sessionId)
		const { client, runtimeSessionId } = session
		if (
			typeof messageId !== 'string' ||
			!messageId ||
			messageId.length > 200 ||
			messageId.startsWith('live:') ||
			!Number.isSafeInteger(index) ||
			index < 0
		)
			throw new ExpectedHostAnswer('This picture is unavailable.')
		if (!client.attachmentImage) throw new ExpectedHostAnswer('This picture is unavailable.')
		const key = `${session.view.id}:${messageId}:${index}:${full ? 'full' : 'small'}`
		const cached = this.pictureCache.get(key)
		if (cached !== undefined) {
			this.pictureCache.delete(key)
			this.pictureCache.set(key, cached)
			return cached
		}
		const image = (await client.request('namzu/conversations/attachment', {
			sessionId: runtimeSessionId,
			messageId,
			index,
		})) as { mediaType?: unknown; data?: unknown } | null
		if (
			this.session(sessionId) !== session ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeSessionId
		)
			throw new ExpectedHostAnswer('The connection changed while opening the picture.')
		if (
			!image ||
			typeof image.mediaType !== 'string' ||
			!/^image\/(?:png|jpeg|webp|gif)$/.test(image.mediaType) ||
			typeof image.data !== 'string' ||
			image.data.length > Math.ceil((4 * 1024 * 1024) / 3) * 4 ||
			!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
		)
			throw new ExpectedHostAnswer('This picture is unavailable.')
		let url = `data:${image.mediaType};base64,${image.data}`
		if (!full && this.options.shrinkPicture) {
			try {
				const small = this.options.shrinkPicture(
					Buffer.from(image.data, 'base64'),
					image.mediaType,
					HISTORY_THUMBNAIL_EDGE,
				)
				if (small) url = `data:${small.mediaType};base64,${small.data.toString('base64')}`
			} catch {
				/* The whole picture is shown when it cannot be shrunk. */
			}
		}
		// Only what a person looks at again is worth keeping, and only a bounded amount of it.
		if (url.length <= PICTURE_CACHE_BYTES / 4) {
			// A second read of the same picture may have finished first; count the key once.
			const earlier = this.pictureCache.get(key)
			if (earlier !== undefined) {
				this.pictureCache.delete(key)
				this.pictureCacheBytes -= earlier.length
			}
			this.pictureCache.set(key, url)
			this.pictureCacheBytes += url.length
			for (const [oldKey, value] of this.pictureCache) {
				if (this.pictureCacheBytes <= PICTURE_CACHE_BYTES) break
				this.pictureCache.delete(oldKey)
				this.pictureCacheBytes -= value.length
			}
		}
		return url
	}
	async readToolImage(sessionId: string, toolCallId: string, index: number): Promise<string> {
		const session = this.session(sessionId)
		const { client, runtimeSessionId } = session
		if (!client.toolImage) throw new ExpectedHostAnswer('Tool images are unavailable.')
		const image = (await client.request('namzu/tools/image', {
			sessionId: runtimeSessionId,
			toolCallId,
			index,
		})) as { mediaType?: unknown; data?: unknown } | null
		if (
			this.session(sessionId) !== session ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeSessionId
		)
			throw new ExpectedHostAnswer('The connection changed while opening the image.')
		if (
			!image ||
			typeof image.mediaType !== 'string' ||
			!/^image\/(?:png|jpeg|webp|gif)$/.test(image.mediaType) ||
			typeof image.data !== 'string' ||
			image.data.length > Math.ceil((2 * 1024 * 1024) / 3) * 4 ||
			!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
		)
			throw new ExpectedHostAnswer('This tool image is unavailable.')
		return `data:${image.mediaType};base64,${image.data}`
	}
	async toolOutputSupported(sessionId: string): Promise<boolean> {
		await this.firstRead(sessionId)
		return this.session(sessionId).client.toolOutput
	}
	async toolOutput(
		sessionId: string,
		turnId: string,
		toolCallId: string,
		byteOffset?: number,
	): Promise<SavedToolOutput> {
		const session = this.session(sessionId)
		const client = session.client
		const runtimeId = session.runtimeSessionId
		if (!client.toolOutput) throw new ExpectedHostAnswer('Saved output is unavailable.')
		const page = (await client.request('namzu/tools/output', {
			sessionId: runtimeId,
			turnId,
			toolCallId,
			...(byteOffset === undefined ? {} : { byteOffset }),
		})) as Partial<SavedToolOutput> | null
		if (
			this.session(sessionId) !== session ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeId
		)
			throw new ExpectedHostAnswer('The connection changed while opening saved output.')
		if (
			!page ||
			typeof page.text !== 'string' ||
			Buffer.byteLength(page.text) > 64 * 1024 ||
			typeof page.totalBytes !== 'number' ||
			!Number.isSafeInteger(page.totalBytes) ||
			page.totalBytes < 0 ||
			(page.nextByteOffset !== null &&
				(typeof page.nextByteOffset !== 'number' ||
					!Number.isSafeInteger(page.nextByteOffset) ||
					page.nextByteOffset <= (byteOffset ?? 0) ||
					page.nextByteOffset > page.totalBytes)) ||
			(page.completeness !== 'full' &&
				page.completeness !== 'partial' &&
				page.completeness !== 'expired')
		)
			throw new Error('Namzu returned an invalid saved output page.')
		return {
			text: page.text,
			totalBytes: page.totalBytes,
			nextByteOffset: page.nextByteOffset,
			completeness: page.completeness,
		}
	}
	async turnRestoreSupport(sessionId: string): Promise<{
		redo: boolean
		rewind: boolean
		replace?: boolean
		inPlace?: boolean
	}> {
		await this.firstRead(sessionId)
		const session = this.session(sessionId)
		const { client } = session
		return {
			redo: client.turnRedo,
			rewind: client.turnRewind,
			...(this.canReplace(session) ? { replace: true } : {}),
			...(this.canReplace(session) && client.conversationRewind ? { inPlace: true } : {}),
		}
	}
	/** Editing the last message replaces it: Namzu's own ordinary conversations, on a current engine. */
	private canReplace(session: Conversation): boolean {
		return (
			session.client.supportsPromptReplaces() &&
			!session.computerSession &&
			!session.view.palId &&
			(!session.view.harness || session.view.harness === 'namzu')
		)
	}
	/**
	 * The saved row of the person's last message, when that is the message `messageId` names.
	 * `excluding` is a newer message the transcript already draws and the log does not hold yet.
	 */
	private async lastExchange(
		session: Conversation,
		messageId: string,
		excluding?: string,
	): Promise<
		| {
				row: ChatMessage & { userOrdinal: number; whole?: true }
				shortened: boolean
				steered: boolean
				/** A turn Namzu started by itself came after it. */
				followed: boolean
		  }
		| undefined
	> {
		const { projection, client, runtimeSessionId } = session
		const last = projection.messages
			.filter(
				(message) => message.role === 'user' && !message.unsent && message.messageId !== excluding,
			)
			.at(-1)
		if (!last || last.messageId !== messageId) return undefined
		// Words added while a reply ran are not the start of an exchange of their own.
		const index = projection.messages.indexOf(last)
		const entry = projection.timeline.find(
			(item) => item.kind === 'message' && item.index === index,
		)
		const opening = projection.timeline.find(
			(item) =>
				item.kind === 'message' &&
				item.turn === entry?.turn &&
				projection.messages[item.index]?.role === 'user',
		)
		const history = (await client.request('namzu/conversations/history', {
			sessionId: runtimeSessionId,
			includeForkPositions: true,
			fullLastPrompt: true,
		})) as {
			messages: (ChatMessage & { userOrdinal?: number; whole?: true })[]
			work?: { shortenings?: { index?: number }[] }
		}
		const row = history.messages
			.filter((message) => message.role === 'user' && message.hidden !== true)
			.at(-1)
		if (!row || row.userOrdinal === undefined || !matchesSavedPrompt(last, row)) return undefined
		if (!messageId.startsWith('live:') && row.messageId && row.messageId !== messageId)
			return undefined
		// A message drawn here has no saved id to compare, and a terminal can send the same words
		// again. One saved after this message's reply had ended is that other one.
		const ended = entry ? projection.turns[entry.turn]?.endedAt : undefined
		if (messageId.startsWith('live:') && ended !== undefined && (row.time?.at ?? 0) > ended)
			return undefined
		const at = history.messages.indexOf(row)
		return {
			row: row as ChatMessage & { userOrdinal: number; whole?: true },
			shortened: Boolean(history.work?.shortenings?.some((item) => (item.index ?? 0) > at)),
			steered: opening?.kind === 'message' && opening.index !== index,
			followed: history.messages
				.slice(at + 1)
				.some((message) => message.role === 'user' && message.hidden === true),
		}
	}
	/** The engine took the edited message: the exchange it replaced leaves the transcript. */
	private showReplaced(session: Conversation, replacing: Replacing): void {
		if (session.replacing === replacing) session.replacing = undefined
		if (replacing.rewound) session.rewound = replacing
		this.lastSent.delete(session.view.id)
		this.emit({
			kind: 'exchange-replaced',
			sessionId: session.view.id,
			messageId: replacing.old,
			byMessageId: replacing.by,
			...(replacing.rewound ? { rewound: true as const } : {}),
		})
	}
	/** Whether the log no longer holds the old message, for a turn that did not end normally. */
	private async wasReplaced(session: Conversation, replacing: Replacing): Promise<boolean> {
		try {
			const history = (await session.client.request('namzu/conversations/history', {
				sessionId: session.runtimeSessionId,
				includeForkPositions: true,
			})) as { messages: (ChatMessage & { userOrdinal?: number })[] }
			const rows = history.messages.filter(
				(message) => message.role === 'user' && message.hidden !== true,
			)
			if (replacing.durableId)
				return rows.length > 0 && !rows.some((row) => row.messageId === replacing.durableId)
			// A copied message had no id; whatever this conversation wrote itself has one.
			return rows.some(
				(row) => row.userOrdinal === replacing.userOrdinal && loggedId(row) !== undefined,
			)
		} catch {
			// The transcript keeps both; reopening the conversation reads what is true.
			return false
		}
	}

	async rewindCode(sessionId: string, before: ForkPrompt) {
		const session = this.namzuConversation(sessionId, 'be rewound')
		this.assertForkIdle(session)
		const client = session.client
		if (!client.turnRewind) throw new ExpectedHostAnswer('Update Namzu to rewind to a prompt.')
		this.assertCopy(session)
		const { userOrdinal, expectedText } = await this.forkPrompt(session, client, before)
		this.assertForkIdle(session)
		const admission = Symbol('rewind admission')
		session.turn.holdAdmission(admission)
		try {
			const result = (await client.request('namzu/turns/rewind', {
				sessionId: session.runtimeSessionId,
				userOrdinal,
				expectedText,
			})) as { changed: number; kept: number; uncovered: boolean }
			if (
				!Number.isSafeInteger(result?.changed) ||
				result.changed < 0 ||
				!Number.isSafeInteger(result.kept) ||
				result.kept < 0 ||
				typeof result.uncovered !== 'boolean'
			)
				throw new Error('Namzu returned an invalid rewind result.')
			return result
		} finally {
			try {
				await this.refreshUndoQuietly(session)
			} finally {
				session.turn.releaseAdmission(admission)
			}
		}
	}

	/** Conversations being summarised on request; a message waits in the box until it is done. */
	private readonly summarising = new Map<string, { stopped: boolean; asked: boolean }>()

	private assertNotSummarising(sessionId: string): void {
		if (this.summarising.has(sessionId))
			throw new ExpectedHostAnswer('Wait until the conversation is summarised. Your draft is kept.')
	}

	/** The person's own commands and skills a conversation of this project can run, for `/`. */
	async listCommands(projectId: string, sessionId?: string): Promise<DesktopCommands> {
		const project = this.project(projectId)
		const session = sessionId ? this.session(sessionId) : undefined
		const client = session?.client ?? project.client
		if (
			!project.view.trusted ||
			session?.view.palId ||
			(session?.view.harness && session.view.harness !== 'namzu') ||
			!client.commandList ||
			!client.supportsPromptCommands()
		)
			return { commands: [], compact: false }
		// One with a worktree and nothing sent in it needs its place in the engine again first.
		if (session && !session.hasPrompted && this.checkouts.get(session.view.id))
			await this.reattach(session)
		const result = (await client
			.request('namzu/commands/list', {
				// A conversation nothing was sent in yet is not saved: its folder says what it has.
				// One with a worktree of its own reads them there.
				...(session && (session.hasPrompted || this.checkouts.get(session.view.id))
					? { sessionId: session.runtimeSessionId }
					: {}),
			})
			.catch((error) => {
				throw goneRowRead(session, error)
			})) as { commands?: unknown; init?: unknown }
		return {
			commands: readCommands(result?.commands),
			compact: client.conversationCompaction,
			...(result?.init === true ? { init: true } : {}),
		}
	}

	/** What `@` in a conversation of this project can name besides files. */
	async listMentions(projectId: string, sessionId?: string): Promise<DesktopMentions> {
		const project = this.project(projectId)
		const session = sessionId ? this.session(sessionId) : undefined
		const client = session?.client ?? project.client
		if (
			!project.view.trusted ||
			session?.view.palId ||
			session?.computerSession ||
			(session?.view.harness && session.view.harness !== 'namzu') ||
			!client.mentionList
		)
			return NO_MENTIONS
		if (session && !session.hasPrompted && this.checkouts.get(session.view.id))
			await this.reattach(session)
		return readMentions(
			await client
				.request('namzu/mentions/list', {
					// As for `/`: a conversation nothing was sent in yet is not saved.
					...(session && (session.hasPrompted || this.checkouts.get(session.view.id))
						? { sessionId: session.runtimeSessionId }
						: {}),
				})
				.catch((error) => {
					throw goneRowRead(session, error)
				}),
		)
	}

	/** `/compact`: the engine summarises the conversation now; the next message goes after it. */
	async compactConversation(sessionId: string, instructions?: string): Promise<DesktopCompaction> {
		const session = this.namzuConversation(sessionId, 'be summarised')
		if (instructions !== undefined && (typeof instructions !== 'string' || !instructions.trim()))
			throw new Error('Invalid summary request.')
		if (instructions && instructions.length > 4_000)
			throw new ExpectedHostAnswer('Say what to keep in under 4,000 characters.')
		this.assertPalAdmission(session.view.palId)
		if (!session.client.conversationCompaction)
			throw new ExpectedHostAnswer('Update Namzu to summarise a conversation.')
		if (
			session.running ||
			session.admitting ||
			session.queue.some(willRun) ||
			session.permissions.size
		)
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (!session.hasPrompted) return { outcome: 'nothing' }
		const admission = Symbol('compaction admission')
		session.turn.holdAdmission(admission)
		const summary = { stopped: false, asked: false }
		this.summarising.set(sessionId, summary)
		try {
			await this.reattach(session)
			// A Stop while the conversation was being opened again found no summary to stop.
			if (summary.stopped) return { outcome: 'stopped' }
			summary.asked = true
			// The engine tells of no events for a summary asked for by hand, so its start and its
			// end are told here, as an automatic one tells them.
			const told = (compaction: 'started' | 'finished' | 'failed') =>
				this.emit({ kind: 'usage', sessionId, compaction })
			told('started')
			let ended = false
			try {
				const result = (await session.client.request(
					'namzu/conversations/compact',
					{
						sessionId: session.runtimeSessionId,
						...(instructions ? { instructions } : {}),
					},
					0,
				)) as {
					outcome?: unknown
					tokensBefore?: unknown
					tokensAfter?: unknown
					reason?: unknown
				}
				if (result?.outcome === 'nothing') {
					told('finished')
					ended = true
					return { outcome: 'nothing' }
				}
				if (result?.outcome === 'refused')
					return {
						outcome: 'refused',
						...(typeof result.reason === 'string' && result.reason
							? { reason: result.reason.slice(0, 200) }
							: {}),
					}
				if (result?.outcome !== 'done') throw new Error('Namzu returned an invalid summary result.')
				ended = true
				// The same line an automatic summary leaves in the transcript.
				if (typeof result.tokensBefore === 'number' && typeof result.tokensAfter === 'number')
					this.emit({
						kind: 'usage',
						sessionId,
						compaction: 'finished',
						tokensBefore: result.tokensBefore,
						tokensAfter: result.tokensAfter,
					})
				else told('finished')
				return { outcome: 'done' }
			} finally {
				// A refusal and an error both leave the conversation as it was, with a line that says so.
				// The person's own Stop leaves no line: only the note that it is being made goes.
				if (!ended) {
					if (summary.stopped) this.state(session)
					else told('failed')
				}
			}
		} catch (error) {
			// What the person stopped did not fail, so nothing is put over the conversation for it.
			if (summary.stopped) return { outcome: 'stopped' }
			throw error
		} finally {
			this.summarising.delete(sessionId)
			session.turn.releaseAdmission(admission)
		}
	}

	async undoPreview(
		sessionId: string,
		turnId: string,
		options?: { alsoUndoLater?: boolean; redo?: boolean },
	): Promise<DesktopUndoPreview> {
		const session = this.session(sessionId)
		if (options?.redo === true ? !session.client.turnRedo : !session.client.supportsTurnUndo())
			throw new ExpectedHostAnswer('Update Namzu to undo a reply.')
		if (typeof turnId !== 'string' || !turnId || turnId.length > 200)
			throw new Error('Invalid turn.')
		if (
			options !== undefined &&
			(!options ||
				typeof options !== 'object' ||
				Array.isArray(options) ||
				Object.keys(options).some((key) => key !== 'alsoUndoLater' && key !== 'redo') ||
				(options.redo !== undefined && typeof options.redo !== 'boolean') ||
				(options.alsoUndoLater !== undefined && typeof options.alsoUndoLater !== 'boolean'))
		)
			throw new Error('Invalid undo options.')
		const client = session.client
		const runtimeId = session.runtimeSessionId
		const result = await client.request(
			options?.redo ? 'namzu/turns/redo-preview' : 'namzu/turns/undo-preview',
			{
				sessionId: runtimeId,
				turnId,
				...(!options?.redo && options?.alsoUndoLater ? { alsoUndoLater: true } : {}),
			},
		)
		if (
			this.closing ||
			this.conversations.get(sessionId) !== session ||
			session.client !== client ||
			session.runtimeSessionId !== runtimeId
		)
			throw new ExpectedHostAnswer('The connection changed while planning the undo. Try again.')
		const preview = readUndoPreview(result)
		if (!preview) throw new Error('Namzu returned an invalid undo plan.')
		return preview
	}
	/**
	 * Holds the prompt queue the way a retry does: nothing is admitted while the files are being
	 * written, and nothing starts under it. The CLI refuses again on its own side.
	 */
	async undoTurn(
		sessionId: string,
		turnId: string,
		planToken: string,
		options?: DesktopUndoOptions,
	): Promise<DesktopUndoResult> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (options?.redo === true ? !session.client.turnRedo : !session.client.supportsTurnUndo())
			throw new ExpectedHostAnswer('Update Namzu to undo a reply.')
		this.assertCopy(session)
		this.assertPalAdmission(session.view.palId, true)
		if (
			typeof turnId !== 'string' ||
			!turnId ||
			turnId.length > 200 ||
			typeof planToken !== 'string' ||
			!planToken ||
			planToken.length > 200
		)
			throw new Error('Invalid undo request.')
		if (
			options !== undefined &&
			(!options ||
				typeof options !== 'object' ||
				Array.isArray(options) ||
				Object.keys(options).some(
					(key) => key !== 'resolutions' && key !== 'alsoUndoLater' && key !== 'redo',
				) ||
				(options.redo !== undefined && typeof options.redo !== 'boolean') ||
				(options.alsoUndoLater !== undefined && typeof options.alsoUndoLater !== 'boolean') ||
				(options.resolutions !== undefined &&
					(!options.resolutions ||
						typeof options.resolutions !== 'object' ||
						Array.isArray(options.resolutions) ||
						Object.entries(options.resolutions).some(
							([path, choice]) => !path || (choice !== 'skip' && choice !== 'keep_copy'),
						))))
		)
			throw new Error('Invalid undo options.')
		const admission = Symbol('undo admission')
		const selectionRevision = session.selectionRevision ?? 0
		session.turn.holdAdmission(admission)
		try {
			const client = session.client
			const runtimeId = session.runtimeSessionId
			const assertCurrent = this.metadataRead(this.project(session.view.projectId), session)
			if (
				session.admitting !== admission ||
				(session.selectionRevision ?? 0) !== selectionRevision ||
				this.changingPlugins.has(sessionId)
			)
				throw new ExpectedHostAnswer('This conversation’s settings changed during undo admission.')
			const resolutions = options?.resolutions
				? Object.fromEntries(Object.entries(options.resolutions))
				: undefined
			let result: unknown
			try {
				result = await client.request(options?.redo ? 'namzu/turns/redo' : 'namzu/turns/undo', {
					sessionId: runtimeId,
					turnId,
					planToken,
					...(!options?.redo && resolutions ? { resolutions } : {}),
					...(!options?.redo && options?.alsoUndoLater ? { alsoUndoLater: true } : {}),
				})
			} catch (failure) {
				// A write that failed midway may still have changed files; the card must say so.
				await this.refreshUndoQuietly(session)
				throw failure
			}
			const undone = readUndoResult(result)
			if (!undone) throw new Error('Namzu returned an invalid undo result.')
			// The files changed whether or not the conversation did meanwhile; the status read
			// below checks the connection itself.
			try {
				assertCurrent()
			} catch {
				return undone
			}
			if (options?.redo) {
				if (undone.status !== 'plan-changed') {
					const row = session.projection.undo?.[turnId]
					if (row && undone.status === 'applied') {
						const { undoneAt: _undoneAt, redoAvailable: _redoAvailable, ...applied } = row
						this.emit({
							kind: 'undo-status',
							sessionId: session.view.id,
							turns: [{ ...applied, status: 'applied' }],
						})
					}
					await this.refreshUndoQuietly(session)
				}
				return undone
			}
			if (undone.status !== 'plan-changed') {
				const ids = [undone.turnId, ...Object.keys(undone.later ?? {})]
				let refreshed = false
				try {
					await this.refreshUndo(session)
					refreshed = true
				} catch {
					/* The result still tells the card what happened. */
				}
				const at = Date.now()
				const current = session.projection.undo
				const stamped = ids.flatMap((id) => {
					const row = current?.[id]
					// When the status read failed, the result itself says what became of the reply.
					const settled =
						!refreshed && id === undone.turnId && row && row.status !== undone.status
							? undone.status === 'undone' || undone.status === 'partially_undone'
								? { ...row, status: undone.status }
								: undefined
							: row
					return settled && (settled.status === 'undone' || settled.status === 'partially_undone')
						? [{ ...settled, undoneAt: at }]
						: []
				})
				if (stamped.length)
					this.emit({
						kind: 'undo-status',
						sessionId: session.view.id,
						turns: stamped,
					})
			}
			return undone
		} finally {
			session.turn.releaseAdmission(admission)
		}
	}
	private async runRetry(
		session: Conversation,
		turnId: string,
		checkpointId: string,
		options?: Omit<DesktopSendOptions, 'attachmentIds'>,
		afterOutage = false,
	): Promise<void> {
		this.emit({ kind: 'retry', sessionId: session.view.id, turnId, at: Date.now() })
		// It runs on the model chosen since it stopped; one kept for the next message is not on yet.
		if (!session.draftSettings?.modelPending)
			session.replyRoute = this.chosenRoute(session) ?? session.replyRoute
		this.state(session)
		let completed = false
		try {
			const result = (await session.client.request(
				'namzu/sessions/retry',
				{
					sessionId: session.runtimeSessionId,
					turnId,
					checkpointId,
					...(options ? { options } : {}),
					...(afterOutage ? { afterOutage: true as const } : {}),
				},
				0,
			)) as AcpSessionPromptResult
			if (!session.projection.stopReason)
				this.emit({
					kind: 'update',
					projectId: session.view.projectId,
					sessionId: session.view.id,
					update: {
						kind: 'turn_ended',
						turnId,
						stopReason: result.stopReason,
						...(result.reason ? { reason: result.reason } : {}),
					},
				})
			completed = result.stopReason === 'end_turn'
			if (result.stopReason === 'error' && !session.projection.error)
				this.state(
					session,
					'Namzu couldn’t try this reply again. Your conversation and draft are kept.',
				)
		} catch (error) {
			if (!session.projection.stopReason)
				this.emit({
					kind: 'update',
					projectId: session.view.projectId,
					sessionId: session.view.id,
					update: {
						kind: 'turn_ended',
						turnId,
						stopReason: 'cancelled',
						reason: 'paused',
					},
				})
			this.state(session, engineFailureText(error))
		} finally {
			const live = await this.settleLiveInputs(session)
			if (live.unknown) completed = false
			// As for a reply: after Stop, nothing wakes a model until the person writes again.
			const released = session.turn.sendNowRelease === true && !live.unknown && !this.closing
			const releaseTarget = session.turn.releaseTarget
			const halts = session.turn.halts
			if (session.turn.stopRequested && !released) this.personWrote.delete(session.view.id)
			session.turn.clearReceipts()
			const settlement = Symbol('retry settlement')
			session.turn.endTurn(settlement, session.projection.stopReason)
			session.turn.setSendNowRelease(false)
			this.emit({ kind: 'permission-cleared', sessionId: session.view.id })
			this.showAfterTurn(session)
			try {
				await this.refreshRetry(session)
			} catch {
				/* Original failure remains visible. */
			}
			await this.readTasksSnapshot(session, true)
			// A retry takes no news with it, so all that is held is still to be told.
			this.settleReply(session, settlement, {
				completed,
				released,
				releaseTarget,
				halts,
				heldAtReply: 0,
				problem: live.unknown ? LIVE_INPUT_UNCONFIRMED : undefined,
				draft: live.restored,
			})
		}
		// Retry resumes only the checkpoint; the draft is retained.
	}
	private draftSession(sessionId: string): Conversation {
		const session = this.conversations.get(sessionId)
		if (!session) throw new ExpectedHostAnswer('Open this conversation first.')
		return session
	}
	private draftOwner(ownerId: string): {
		draft: string
		draftSettings?: DraftSettings
	} {
		const projectOwner = projectDraftOwner(ownerId)
		if (!projectOwner) return this.draftSession(ownerId)
		if (
			projectOwner.projectId !== NO_PROJECT_DRAFT &&
			!this.projects.has(projectOwner.projectId) &&
			!this.unconnectedProject(projectOwner.projectId)
		) {
			// A read the window sent as the project went is refused without being logged as a fault.
			if (this.removedProjects.has(projectOwner.projectId))
				throw new ExpectedHostAnswer('Unknown project.')
			throw new Error('Unknown project.')
		}
		let owner = this.projectDrafts.get(ownerId)
		if (!owner) {
			owner = { draft: '' }
			this.projectDrafts.set(ownerId, owner)
		}
		return owner
	}
	/**
	 * Whether the host still holds what a draft owner id names. Once the app is closing, main lets
	 * go of its projects and conversations while the windows are still up; a window that connected
	 * a project a moment before still asks for its draft, message settings and files, and those
	 * reads are answered empty rather than refused. Outside closing the check never applies: an
	 * owner the host does not know is refused as before.
	 */
	private releasedWhileClosing(ownerId: string): boolean {
		if (!this.closing || typeof ownerId !== 'string') return false
		const projectOwner = projectDraftOwner(ownerId)
		if (!projectOwner) return !this.conversations.has(ownerId)
		return (
			projectOwner.projectId !== NO_PROJECT_DRAFT &&
			!this.projects.has(projectOwner.projectId) &&
			!this.unconnectedProject(projectOwner.projectId)
		)
	}
	draft(sessionId: string): string {
		if (this.releasedWhileClosing(sessionId)) return ''
		return (this.waitingDraft(sessionId) ?? this.draftOwner(sessionId)).draft
	}
	/**
	 * The saved record of a conversation whose project is not connected yet. A start draws the box
	 * of the tab it brings back before any engine is up, so its words are read and written here; the
	 * conversation takes them when its project opens.
	 */
	private waitingDraft(ownerId: string) {
		if (this.conversations.has(ownerId)) return undefined
		const saved = this.savedDesktop?.conversations.find((item) => item.view.id === ownerId)
		return saved && this.unconnectedProject(saved.view.projectId) ? saved : undefined
	}
	private startingDraftContext(ownerId: string) {
		const projectOwner = projectDraftOwner(ownerId)
		const session = projectOwner ? undefined : this.conversations.get(ownerId)
		if (session?.hasPrompted || session?.view.palId) return undefined
		const project = this.projects.get(projectOwner?.projectId ?? session?.view.projectId ?? '')
		if (!project || project.view.palId) return undefined
		return { project, session, engine: session?.view.harness ?? 'namzu' }
	}
	/** A fresh ordinary draft prefers the chosen model, then the last pick on its engine. */
	private startingModelSettings(
		ownerId: string,
		unavailableFixed?: string,
	): DraftSettings | undefined {
		if (projectDraftOwner(ownerId)?.projectId === NO_PROJECT_DRAFT)
			return this.startingSettingsWithoutProject(unavailableFixed)
		const context = this.startingDraftContext(ownerId)
		if (!context) return undefined
		const { project, session, engine } = context
		const status = session ? session.providers : project.providers
		const fixed = this.options.newConversationModel?.(project.view.id)
		const fixedSession = engine === 'namzu' && !status ? undefined : session
		const fixedStatus = fixedSession ? status : project.providers
		if (
			fixed?.engine === engine &&
			modelIdentityKey(fixed) !== unavailableFixed &&
			(!fixedStatus || fixedStatus.available.some((item) => item.id === fixed.provider))
		) {
			const stored = this.storedModels(project, fixedSession, fixed.provider)
			if (!stored || stored.entry.rows.models.some((model) => model.id === fixed.model)) {
				const { provider, model, label } = fixed
				return {
					choice: { provider, model, ...(label === undefined ? {} : { label }) },
					autoRouting: false,
				}
			}
		}
		const last = this.lastModels.get(engine)
		if (!last) return undefined
		if (status && !status.available.some((item) => item.id === last.provider)) return undefined
		const stored = this.storedModels(project, session, last.provider)
		if (stored && !stored.entry.rows.models.some((model) => model.id === last.model)) {
			this.lastModels.delete(engine)
			this.persistDesktop(true)
			return undefined
		}
		const { effort, ...choice } = last
		return {
			choice,
			// The effort last chosen with this model. The composer drops it once it knows the model does not offer it.
			...(effort !== undefined
				? { options: { effort: effort as NonNullable<DraftSettings['options']>['effort'] } }
				: {}),
		}
	}
	/** The box with no project starts on the model a new conversation would: nothing is read for it. */
	private startingSettingsWithoutProject(unavailableFixed?: string): DraftSettings | undefined {
		const fixed = this.options.newConversationModel?.(undefined)
		if (fixed?.engine === 'namzu' && modelIdentityKey(fixed) !== unavailableFixed) {
			const { provider, model, label } = fixed
			return {
				choice: { provider, model, ...(label === undefined ? {} : { label }) },
				autoRouting: false,
			}
		}
		const last = this.lastModels.get('namzu')
		if (!last) return undefined
		const { effort, ...choice } = last
		return {
			choice,
			...(effort !== undefined
				? { options: { effort: effort as NonNullable<DraftSettings['options']>['effort'] } }
				: {}),
		}
	}
	/**
	 * A new conversation starts in the mode last picked for its project, where its assistant and the
	 * engine's settings still offer it. Work already waiting, scheduled runs and Pals never read this.
	 */
	private startingPermissionMode(ownerId: string): ProjectPermissionMode | undefined {
		const context = this.startingDraftContext(ownerId)
		if (!context || context.session?.computerSession) return undefined
		const { project, engine } = context
		const mode = this.options.projectPermissionMode?.(project.view.id)
		if (!mode) return undefined
		if (engine === 'claude-code' && mode !== 'prompt' && mode !== 'plan') return undefined
		if (mode === 'classify') {
			const open = project.view.permissionModes
			if (engine !== 'namzu' || (open && !open.includes('classify'))) return undefined
		}
		return mode
	}
	/** Keeps the effort chosen with the model the next new conversation will start on. */
	private rememberEffort(ownerId: string, next: DraftSettings): void {
		const projectOwner = projectDraftOwner(ownerId)
		const session = projectOwner ? undefined : this.conversations.get(ownerId)
		const project = this.projects.get(projectOwner?.projectId ?? session?.view.projectId ?? '')
		if (projectOwner?.projectId !== NO_PROJECT_DRAFT) {
			if (!project || project.view.palId || session?.view.palId) return
		}
		const engine = session?.view.harness ?? 'namzu'
		const last = this.lastModels.get(engine)
		const choice = next.choice ?? this.draftSettings(ownerId).choice
		if (!last || !choice || choice.provider !== last.provider || choice.model !== last.model) return
		const wanted = next.options?.effort
		if (last.effort === wanted) return
		const { effort: _old, ...rest } = last
		this.lastModels.set(engine, wanted === undefined ? rest : { ...rest, effort: wanted })
	}
	private rememberModel(ownerId: string, choice: NonNullable<DraftSettings['choice']>): void {
		const projectOwner = projectDraftOwner(ownerId)
		const session = projectOwner ? undefined : this.conversations.get(ownerId)
		const project = this.projects.get(projectOwner?.projectId ?? session?.view.projectId ?? '')
		if (projectOwner?.projectId !== NO_PROJECT_DRAFT) {
			if (!project || project.view.palId || session?.view.palId) return
		}
		const engine = session?.view.harness ?? 'namzu'
		this.modelMemory.remember({
			engine,
			provider: choice.provider,
			model: choice.model,
			label: choice.label,
		})
		const before = this.lastModels.get(engine)
		const same = before?.provider === choice.provider && before.model === choice.model
		this.lastModels.set(engine, {
			provider: choice.provider,
			model: choice.model,
			...(choice.label !== undefined ? { label: choice.label } : {}),
			// The effort belongs to the model it was chosen with.
			...(same && before.effort !== undefined ? { effort: before.effort } : {}),
		})
	}
	/** A fixed choice can target a provider the new draft has never read before. */
	async readDraftSettings(ownerId: string): Promise<DraftSettings> {
		if (this.releasedWhileClosing(ownerId)) return {}
		const starting = this.startingDraftContext(ownerId)
		const fixed = this.options.newConversationModel?.(starting?.project.view.id)
		const context = fixed && starting
		if (
			!fixed ||
			!context ||
			fixed.engine !== context.engine ||
			this.draftOwner(ownerId).draftSettings?.choice
		)
			return this.draftSettings(ownerId)
		const { project, session, engine } = context
		const source = engine === 'namzu' ? undefined : session?.view.id
		let available = false
		try {
			const status =
				(source ? session?.providers : project.providers) ??
				(await this.providers(project.view.id, source))
			if (status.available.some((item) => item.id === fixed.provider)) {
				const catalogue = await this.models(project.view.id, fixed.provider, source)
				available = catalogue.models.some((model) => model.id === fixed.model)
			}
		} catch {
			// An unreadable list leaves the preference saved and falls back for this draft.
		}
		return this.draftSettings(ownerId, available ? undefined : modelIdentityKey(fixed))
	}
	draftSettings(ownerId: string, unavailableFixed?: string): DraftSettings {
		if (this.releasedWhileClosing(ownerId)) return {}
		const value = this.draftOwner(ownerId).draftSettings
		const starting = value?.choice
			? undefined
			: this.startingModelSettings(ownerId, unavailableFixed)
		const choice = value?.choice ?? starting?.choice
		const autoRouting = value?.autoRouting ?? starting?.autoRouting
		// A fresh draft starts with the effort last chosen for its model; one the person set stays.
		const withEffort =
			value?.options?.effort === undefined && starting?.options?.effort !== undefined
				? { ...value?.options, effort: starting.options.effort }
				: value?.options
		const mode =
			value?.options?.permissionMode === undefined
				? this.startingPermissionMode(ownerId)
				: undefined
		const options = mode ? { ...withEffort, permissionMode: mode } : withEffort
		return value || choice || mode
			? {
					...(choice ? { choice: { ...choice } } : {}),
					...(value?.modelPending ? { modelPending: true as const } : {}),
					...(options ? { options: { ...options } } : {}),
					...(autoRouting !== undefined ? { autoRouting } : {}),
				}
			: {}
	}
	/**
	 * Saves the message settings of a conversation or project. A mode change on a conversation that
	 * is working, or waiting on a card, also reaches its engine now (see `applyLiveMode`); when the
	 * engine refuses the mode, the draft keeps the one before and the reply says why.
	 */
	saveDraftSettings(
		ownerId: string,
		value: DraftSettings,
	): Promise<DraftSaveResult | undefined> | undefined {
		const owner = this.draftOwner(ownerId)
		if (
			!value ||
			typeof value !== 'object' ||
			Array.isArray(value) ||
			Object.keys(value).some(
				(key) => !['choice', 'options', 'autoRouting', 'modelPending'].includes(key),
			)
		)
			throw new Error('Invalid draft settings.')
		const next: DraftSettings = {}
		if (value.modelPending !== undefined) {
			if (value.modelPending !== true) throw new Error('Invalid pending model choice.')
			next.modelPending = true
		}
		if (value.autoRouting !== undefined) {
			if (typeof value.autoRouting !== 'boolean') throw new Error('Invalid draft Auto choice.')
			next.autoRouting = value.autoRouting
		}
		if (value.choice !== undefined) {
			const choice = value.choice
			if (
				!choice ||
				typeof choice !== 'object' ||
				Array.isArray(choice) ||
				Object.keys(choice).some(
					(key) => !['provider', 'model', 'label', 'preset', 'auto'].includes(key),
				)
			)
				throw new Error('Invalid draft model choice.')
			for (const key of ['provider', 'model'] as const)
				if (typeof choice[key] !== 'string' || !choice[key].trim() || choice[key].length > 400)
					throw new Error('Invalid draft model choice.')
			if (
				choice.label !== undefined &&
				(typeof choice.label !== 'string' || choice.label.length > 400)
			)
				throw new Error('Invalid draft model label.')
			if (choice.preset !== undefined && choice.preset !== 'default')
				throw new Error('Invalid draft model preset.')
			next.choice = {
				provider: choice.provider,
				model: choice.model,
				...(choice.label !== undefined ? { label: choice.label } : {}),
				...(choice.preset !== undefined ? { preset: choice.preset } : {}),
			}
			if (choice.preset === undefined && choice.auto !== true)
				this.rememberModel(ownerId, next.choice)
		}
		if (value.options !== undefined) {
			const options = value.options
			if (
				!options ||
				typeof options !== 'object' ||
				Array.isArray(options) ||
				Object.keys(options).some(
					(key) => !['effort', 'permissionMode', 'hypermode', 'speed'].includes(key),
				)
			)
				throw new Error('Invalid draft message settings.')
			if (options.hypermode !== undefined && typeof options.hypermode !== 'boolean')
				throw new Error('Invalid hypermode choice.')
			if (
				options.effort !== undefined &&
				(typeof options.effort !== 'string' ||
					!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(
						options.effort,
					))
			)
				throw new Error('Invalid reasoning effort.')
			if (options.permissionMode !== undefined && !isReviewModeId(options.permissionMode))
				throw new Error('Invalid permission mode.')
			const { speed } = options
			if (speed !== undefined && speed !== 'fast' && speed !== 'ultrafast')
				throw new Error('Invalid speed choice.')
			next.options = {
				...(speed !== undefined ? { speed } : {}),
				...(options.effort !== undefined ? { effort: options.effort } : {}),
				...(options.hypermode !== undefined ? { hypermode: options.hypermode } : {}),
				...(options.permissionMode !== undefined ? { permissionMode: options.permissionMode } : {}),
			}
		}
		if (value.options !== undefined) this.rememberEffort(ownerId, next)
		const wanted = next.options?.permissionMode
		const conversation = this.conversations.get(ownerId)
		const before = owner.draftSettings?.options?.permissionMode
		// No engine holds a conversation while it moves: what waits takes the new mode from here, and
		// the turn that goes on reads it from the saved settings.
		if (conversation?.carriesIntoWorktree && wanted !== undefined)
			conversation.turn.setQueuedPermissionMode(wanted)
		// While a mode is still unanswered the saved one says nothing about the engine, so every save
		// goes to it again, after the ones before.
		const pending = conversation && this.modeChanges.get(conversation)
		if (
			conversation &&
			wanted !== undefined &&
			(pending !== undefined || wanted !== (before ?? 'prompt')) &&
			this.canApplyLiveMode(conversation)
		) {
			// Saved once the engine has answered: a mode it refuses must not be saved or shown.
			const applied: Promise<string | undefined> = this.applyLiveMode(conversation, wanted).then(
				(refusal) => {
					if (this.modeChanges.get(conversation) === applied) this.modeChanges.delete(conversation)
					if (refusal) {
						const { permissionMode: _refused, ...kept } = next.options ?? {}
						const taken = pending ? owner.draftSettings?.options?.permissionMode : before
						next.options = { ...kept, ...(taken !== undefined ? { permissionMode: taken } : {}) }
					}
					owner.draftSettings = next
					this.persistDesktop()
					return refusal
				},
			)
			this.modeChanges.set(conversation, applied)
			return applied.then((refusal) => (refusal ? { permissionModeRefused: refusal } : undefined))
		}
		owner.draftSettings = next
		this.persistDesktop()
		return undefined
	}
	/** Mode changes the engine has not answered yet, each with why it refused. */
	private readonly modeChanges = new Map<Conversation, Promise<string | undefined>>()
	/**
	 * Waits for a mode the person chose and the engine has not answered for. Throws when it is
	 * refused: work must not start under the mode they tried to leave.
	 */
	private async modeSettled(session: Conversation): Promise<void> {
		for (let pending = this.modeChanges.get(session); pending; ) {
			const refusal = await pending
			if (refusal) throw new ExpectedHostAnswer(refusal)
			pending = this.modeChanges.get(session)
		}
	}
	/**
	 * Whether the conversation has a reply running or a card waiting, or is a project chat the engine
	 * holds: what an engine is told a new mode for at once.
	 */
	private canApplyLiveMode(session: Conversation): boolean {
		return (
			(session.running ||
				session.permissions.size > 0 ||
				// Threads go on without a reply, and a held one can be resumed: each is decided under the
				// mode the engine heard last, so it hears every change.
				(session.view.overview === true && !session.needsLoad)) &&
			!session.view.palId &&
			(!session.view.harness || session.view.harness === 'namzu') &&
			session.client.supportsLivePermissionMode()
		)
	}
	/**
	 * Gives the running turn of a conversation a new mode at once, so its next call is decided under
	 * it, and lets the new mode answer what is on screen: the cards that Full access would never have
	 * shown. The few asks that no mode settles (a rule that asks, a protected path, the first look at
	 * the screen) stay open. Messages waiting in the queue follow the new mode too.
	 *
	 * Returns the engine's reason, in plain words, when it refused the mode; nothing when the mode
	 * was taken or there is nothing running to tell.
	 */
	private async applyLiveMode(
		session: Conversation,
		mode: NonNullable<DesktopSendOptions['permissionMode']>,
	): Promise<string | undefined> {
		try {
			await session.client.request(
				'namzu/session/set-permission-mode',
				{ sessionId: session.runtimeSessionId, mode },
				8_000,
			)
		} catch (error) {
			return error instanceof Error && error.message.trim()
				? error.message
				: 'Namzu could not change the mode for this conversation.'
		}
		session.turn.setQueuedPermissionMode(mode)
		this.state(session)
		if (mode === 'bypass') this.answerOpenAsks(session)
		return undefined
	}
	/**
	 * Approves the open cards that need no person once Full access is on. A card about the computer is
	 * settled as a new request would be; any other that asks every time stays as it is.
	 */
	private answerOpenAsks(session: Conversation): void {
		for (const request of [...session.projection.permissions]) {
			if (!session.permissions.has(request.id)) continue
			if (
				request.appRequest !== undefined ||
				(request.calls.length > 0 && request.calls.every((call) => COMPUTER_ASKS.has(call.name)))
			) {
				this.answerUnderFullAccess(session, request)
				continue
			}
			if (request.calls.some((call) => call.alwaysAsk === true)) continue
			try {
				this.respondPermission(session.view.id, request.id, { outcome: 'approve' }, false)
			} catch {
				/* The card was answered while this ran; nothing is left to approve. */
			}
		}
	}
	/**
	 * A question about the computer, under Full access: what the grant covers runs this once and
	 * nothing of it is kept, and what needs the person's own review does not run. A card about a step
	 * that sends, deletes or pays stays open for the person.
	 */
	private answerUnderFullAccess(session: Conversation, request: PermissionView): void {
		const pending = session.permissions.get(request.id)
		if (!pending || pending.kind === 'question' || asksUnderFullAccess(request.calls)) return
		const covered =
			this.options.environment?.computerAllowed(session.view.projectId) !== false &&
			this.grantsFor(session.view.id).coversFullAccess(request.calls) &&
			// Asked every time for more than the first look at the screen.
			!request.calls.some((call) => call.alwaysAsk === true && !call.firstLook)
		session.turn.settlePrompt(request.id, 'answer')
		session.client.answer(
			pending.wireId,
			covered
				? { outcome: 'approve', screenOnce: true }
				: { outcome: 'reject', feedback: FULL_ACCESS_NOT_COVERED },
		)
		this.emit({ kind: 'permission-cleared', sessionId: session.view.id, requestId: request.id })
	}
	/** `owner` takes `draft` in place of its own words; `emptied` is left with none. */
	private assertDraftSpace(
		draft: string,
		owner?: Pick<Conversation, 'draft'>,
		emptied?: Pick<Conversation, 'draft'>,
	): void {
		if (typeof draft !== 'string' || draft.length > 50_000)
			throw new ExpectedHostAnswer('Keep this draft under 50,000 characters.')
		const otherCharacters = [...this.conversations.values(), ...this.projectDrafts.values()].reduce(
			(total, item) => total + (item === owner || item === emptied ? 0 : item.draft.length),
			0,
		)
		if (otherCharacters + draft.length > 1_000_000)
			throw new ExpectedHostAnswer(
				'Draft storage is full. Send or clear another draft before writing more.',
			)
	}
	private setDraft(ownerId: string, owner: { draft: string }, draft: string): void {
		owner.draft = draft
		const conversation = this.conversations.get(ownerId)
		if (conversation) conversation.draftRevision = (conversation.draftRevision ?? 0) + 1
	}
	saveDraft(sessionId: string, draft: string): void {
		const session = this.waitingDraft(sessionId) ?? this.draftOwner(sessionId)
		this.assertDraftSpace(draft, session)
		this.setDraft(sessionId, session, draft)
		if (this.closing) this.persistDesktop()
		else this.persistDraftSoon()
	}
	private state(
		session: Conversation,
		error?: string,
		restoredDraft?: string,
		clearError?: true,
		/** The reply is still being closed: the window goes on showing it until that is done. */
		closing = false,
	): void {
		this.emit({
			kind: 'state',
			sessionId: session.view.id,
			running: session.running || closing || session.carriesIntoWorktree === true,
			liveInputSupported:
				session.running &&
				!session.projection.stopReason &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				session.liveInputRefused !== (session.executionRevision ?? 0) &&
				session.client.supportsLiveInput(),
			...(session.running &&
			(!session.view.harness || session.view.harness === 'namzu') &&
			session.client.supportsBackgroundCommands?.()
				? { commandsMovable: true as const }
				: {}),
			...(session.projection.stopReason === 'error'
				? !session.hasPrompted
					? { retryLastTurnUnavailable: 'Send your saved draft from the message box.' }
					: !session.client.supportsRetryLastTurn()
						? { retryLastTurnUnavailable: 'Update Namzu to try this saved message again.' }
						: {}
				: {}),
			...this.queueView(session.queue),
			...(error ? { error } : {}),
			...(session.running && session.replyRoute ? { replyModel: { ...session.replyRoute } } : {}),
			...(clearError ? { clearError } : {}),
			...(restoredDraft !== undefined ? { restoredDraft } : {}),
		})
	}
	/** The runs that ended while their conversation was busy: each gets its report turn once it is idle. */
	private readonly workflowEndedWhileBusy = new Map<string, Set<string>>()
	/** Starts the turn that reports an ended run: no message of the person's, the engine writes its notice. */
	private startWorkflowWake(session: Conversation, runId: string): void {
		const pending = this.modeChanges.get(session)
		if (pending) {
			void pending.then(() => {
				if (!session.running && !session.admitting && !session.queue.some(willRun))
					this.startWorkflowWake(session, runId)
				else {
					const held = this.workflowEndedWhileBusy.get(session.view.id) ?? new Set<string>()
					this.workflowEndedWhileBusy.set(session.view.id, held.add(runId))
				}
			})
			return
		}
		// The mode is the one the person has chosen now, not the one the last message was sent
		// with: a person who went from Full access back to asking must not be skipped past.
		const mode = session.draftSettings?.options?.permissionMode
		const options = session.lastSendOptions
		this.startRun(session, {
			id: randomUUID(),
			createdAt: Date.now(),
			prompt: `${WORKFLOW_WAKE_PREFIX}${runId}`,
			files: [],
			draftRevision: session.draftRevision ?? 0,
			wake: true,
			...(options || mode !== undefined
				? { options: { ...options, ...(mode !== undefined ? { permissionMode: mode } : {}) } }
				: {}),
		})
	}
	/** The conversations whose background commands ended while a reply ran: each gets its report turn once idle. */
	private readonly workEndedWhileBusy = new Set<string>()
	/** Thread news no reply has been started for yet, and no line written. */
	private readonly heldThreadNews = new Map<string, ThreadNews[]>()
	/** The conversations the person wrote in since Namzu opened and has not stopped since. */
	private readonly personWrote = new Set<string>()
	/** When each conversation was last woken for its threads, to cap it. */
	private readonly threadWakes = new Map<string, number[]>()
	/** The news a reply about to start is for, written down if that reply does not come through. */
	private readonly reportingNews = new Map<string, readonly ThreadNews[]>()
	private readonly ownThreadNews = new ThreadNewsStore()
	private threadLines(): ThreadNewsStore {
		return this.options.threadNews ?? this.ownThreadNews
	}
	private idleForWake(session: Conversation): boolean {
		return !this.closing && !session.running && !session.admitting && !session.queue.some(willRun)
	}
	/** Says in the chat what its threads did, where no reply will. */
	private writeThreadLines(session: Conversation, news: readonly ThreadNews[]): void {
		this.threadLines().add(session.view.id, news)
		this.emitConversationView(session)
	}
	/** What still waits for a reply in a project is written down: the person is stopping its threads. */
	private writeHeldThreadNews(projectId: string): void {
		for (const session of this.conversations.values()) {
			if (session.view.projectId !== projectId) continue
			const held = this.heldThreadNews.get(session.view.id)
			if (!held) continue
			this.heldThreadNews.delete(session.view.id)
			this.writeThreadLines(session, held)
		}
	}
	private threadNewsArrived(session: Conversation, news: ThreadNews): void {
		const held = [...(this.heldThreadNews.get(session.view.id) ?? []), news]
		this.heldThreadNews.set(session.view.id, held.slice(-MAX_THREAD_NEWS))
		if (this.idleForWake(session)) void this.deliverThreadNews(session)
	}
	/**
	 * Starts the reply that reports what threads did, or writes the line instead: after Stop, and
	 * until the person has written since Namzu opened, no model is woken. While other threads of the
	 * project still work, finished ones wait so that one reply says it all; a thread that wrote does
	 * not wait.
	 */
	private async deliverThreadNews(session: Conversation): Promise<void> {
		const id = session.view.id
		const waiting = () => this.heldThreadNews.get(id)
		if (!waiting() || !this.idleForWake(session)) return
		const project = this.projects.get(session.view.projectId)
		const mayWake = () => this.personWrote.has(id) && project?.view.status === 'ready'
		if (
			mayWake() &&
			project &&
			session.view.overview === true &&
			waiting()?.every((news) => news.event !== 'note')
		) {
			await this.threadsNow(project)
			if (!this.idleForWake(session)) return
			if ((this.threadsWorking.get(project.view.id) ?? 0) > 0) return
		}
		// A mode being changed decides the reply this starts: it is read once the engine has answered.
		if (this.modeChanges.has(session)) {
			await this.modeChanges.get(session)
			return this.deliverThreadNews(session)
		}
		const held = waiting()
		if (!held) return
		this.heldThreadNews.delete(id)
		const hour = 60 * 60 * 1000
		const wakes = (this.threadWakes.get(id) ?? []).filter((at) => at > Date.now() - 24 * hour)
		if (
			!mayWake() ||
			wakes.filter((at) => at > Date.now() - hour).length >= THREAD_WAKES_PER_HOUR ||
			wakes.length >= THREAD_WAKES_PER_DAY
		) {
			this.writeThreadLines(session, held)
			return
		}
		this.threadWakes.set(id, [...wakes, Date.now()])
		this.reportingNews.set(id, held)
		this.startWorkWake(session)
	}
	/** Starts the reply that one held workflow or background report gets; false where none is held. */
	private startHeldReport(session: Conversation): boolean {
		const held = this.workflowEndedWhileBusy.get(session.view.id)
		const runId = held?.values().next().value
		if (held && runId !== undefined) {
			held.delete(runId)
			if (held.size === 0) this.workflowEndedWhileBusy.delete(session.view.id)
			this.startWorkflowWake(session, runId)
		} else if (this.workEndedWhileBusy.delete(session.view.id)) {
			// The engine says something was not carried: a thread's news follows its own rules.
			if (this.heldThreadNews.has(session.view.id)) void this.deliverThreadNews(session)
			else this.startWorkWake(session)
		} else return false
		return true
	}
	/**
	 * A waiting message was dropped or removed with no reply running, and none is left to run: what
	 * waited behind it is reported now, not after the person's next message.
	 */
	private reportAfterQueue(session: Conversation): void {
		if (
			!this.idleForWake(session) ||
			session.computerClosing ||
			this.restartingProjects.has(session.view.projectId) ||
			(session.view.palId && this.changingPals.has(session.view.palId))
		)
			return
		if (this.startHeldReport(session)) return
		if (this.heldThreadNews.has(session.view.id)) void this.deliverThreadNews(session)
		else void this.goalDriver.replyEnded(session.view.id, true, false)
	}
	/** Starts the turn that says which background commands finished: no message of the person's. */
	private startWorkWake(session: Conversation): void {
		// A mode being changed decides this reply too: it starts once the engine has answered.
		const pending = this.modeChanges.get(session)
		if (pending) {
			void pending.then(() => {
				if (!session.running && !session.admitting && !session.queue.some(willRun))
					this.startWorkWake(session)
			})
			return
		}
		this.startOwnTurn(session, WORK_WAKE_PREFIX)
	}
	/** A turn the app starts itself, under the mode and options of the conversation. */
	private startOwnTurn(session: Conversation, prompt: string): void {
		const mode = session.draftSettings?.options?.permissionMode
		// The request that goes on after its move keeps what it was started with, which for a turn of
		// the goal's is noted nowhere else.
		const options =
			(prompt === WORKTREE_WAKE_PREFIX ? session.replyOptions : undefined) ??
			session.lastSendOptions
		this.startRun(session, {
			id: randomUUID(),
			createdAt: Date.now(),
			prompt,
			files: [],
			draftRevision: session.draftRevision ?? 0,
			wake: true,
			...(options || mode !== undefined
				? { options: { ...options, ...(mode !== undefined ? { permissionMode: mode } : {}) } }
				: {}),
		})
	}
	/**
	 * A conversation reopened while its saved model's service was missing is asked for that model
	 * once more before a reply starts. Refused, nothing is sent: a waiting message, a report turn or a
	 * repeat would otherwise run on whatever model the engine happens to run now. A Pal and Auto
	 * choose their own.
	 */
	private async requireOwnModel(session: Conversation): Promise<void> {
		const missing = session.missingModel
		if (!missing || session.view.palId || session.draftSettings?.autoRouting === true) return
		try {
			await session.client.request('namzu/providers/select', {
				sessionId: session.runtimeSessionId,
				provider: missing.provider,
				...(missing.model ? { model: missing.model } : {}),
			})
		} catch (error) {
			this.diagnostics?.record('cli_request_failed', {
				operation: 'selectProvider',
				provider: missing.provider,
				error,
			})
			throw new SavedModelUnavailable(missing.provider)
		}
		session.providerSelection = missing
		session.missingModel = undefined
	}
	/**
	 * What the composer shows as this conversation's model: Auto or a model picked by hand. Nothing
	 * for a Pal, which keeps its own, or before the person has one.
	 */
	private chosenRoute(
		session: Conversation,
		saved: DraftSettings | undefined = session.draftSettings,
	): MessageRoute | undefined {
		if (session.view.palId || session.computerSession) return undefined
		const namzu = session.view.harness === undefined || session.view.harness === 'namzu'
		// Auto only where the engine has not said it offers none: a saved Auto it cannot run would
		// refuse the message, when the window has already sent it on the model picked by hand.
		const live = session.providers ?? this.projects.get(session.view.projectId)?.providers
		const offered = !live || live.auto !== undefined
		if (namzu && offered && (saved?.autoRouting ?? live?.auto?.active)) return { auto: true }
		const choice = saved?.choice
		if (!choice?.provider) return undefined
		return {
			provider: choice.provider,
			...(choice.model ? { model: choice.model } : {}),
			...(choice.label ? { label: choice.label } : {}),
		}
	}
	/** Puts a waiting message's own model on the conversation, as the message starts. */
	private async applyRoute(session: Conversation, route: MessageRoute): Promise<void> {
		const sessionId = session.runtimeSessionId
		try {
			if (route.auto) await session.client.request('namzu/providers/select_auto', { sessionId })
			else
				await session.client.request('namzu/providers/select', {
					sessionId,
					provider: route.provider,
					...(route.model ? { model: route.model } : {}),
				})
		} catch (error) {
			this.diagnostics?.record('cli_request_failed', {
				operation: 'selectProvider',
				...(route.auto ? {} : { provider: route.provider }),
				error,
			})
			throw route.auto
				? new SavedModelUnavailable(
						'',
						'Auto isn’t available. Choose a model and send the message again.',
					)
				: new SavedModelUnavailable(route.provider)
		}
		if (!route.auto)
			session.providerSelection = {
				provider: route.provider,
				...(route.model ? { model: route.model } : {}),
			}
		session.providerSetupFailure = undefined
		session.missingModel = undefined
		const chosen = this.chosenRoute(session)
		if (session.draftSettings?.modelPending && sameRoute(chosen, route))
			session.draftSettings.modelPending = undefined
		this.persistDesktop(true)
	}
	/** The mode the composer shows for this conversation: what a message released by hand runs under. */
	private chosenMode(session: Conversation): NonNullable<DesktopSendOptions['permissionMode']> {
		return (
			session.draftSettings?.options?.permissionMode ?? (session.view.palId ? 'auto' : 'prompt')
		)
	}
	/** Starts a message taken from the queue. A parked one follows the mode and model chosen now. */
	private startQueued(session: Conversation, row: TurnLedger['queue'][number]): void {
		const { state, ...item } = row
		if (state !== 'waiting' && !session.computerSession) {
			item.options = {
				...resolveComposerSendOptions(item.options, session.view.palId),
				permissionMode: this.chosenMode(session),
			}
			item.route = this.chosenRoute(session) ?? item.route
		}
		item.waited = true
		this.startRun(session, item)
	}
	/**
	 * Takes a message off the queue to start it. It is named as starting before it leaves, so no
	 * write of the waiting messages is ever without it.
	 */
	private dequeueToStart(session: Conversation, id?: string) {
		return session.turn.takeNextQueued(id, (row) => {
			if (!session.computerSession) session.starting = row
		})
	}
	private startRun(session: Conversation, item: PendingMessage, point?: LiveScreenPoint): void {
		delete session.failedAsk
		session.executionRevision = (session.executionRevision ?? 0) + 1
		session.turn.clearReceipts()
		session.turn.clearSteerAttempt()
		session.liveInputReadOnNextUpdate = false
		const running = this.run(session, item, point)
		session.runSettled = running
		const clear = () => {
			if (session.runSettled === running) session.runSettled = undefined
		}
		void running.then(clear, clear)
	}
	private async run(
		session: Conversation,
		item: PendingMessage,
		point?: LiveScreenPoint,
	): Promise<void> {
		const { prompt, files, options, pasted, repeatFailed, wake, command, watched, notice } = item
		if (!wake && options) session.lastSendOptions = options
		session.replyOptions = options
		session.replyRoute = wake || point ? undefined : (item.route ?? this.chosenRoute(session))
		// Kept until the engine is asked: a quit while the reply is being made ready loses nothing.
		if (!wake && !repeatFailed && !point && !session.computerSession) {
			item.handing = undefined
			session.starting = item
			void this.keepAdmitted(session, prompt, files)
		}
		const hadPrompted =
			session.hasPrompted &&
			(!session.view.palId ||
				session.projection.messages.some((message) => message.role === 'user' && !message.unsent))
		session.turn.submit()
		session.networkReturned = false
		if (!wake) session.view.updatedAt = new Date().toISOString()
		if (!wake && session.view.title === 'New conversation') {
			session.view.title = (
				withShortFileNames(shellLine(prompt)).trim() ||
				files.map((file) => file.view.name).join(', ')
			).slice(0, 80)
			session.promptTitle = session.view.title
		}
		const messageId = `live:${item.id}`
		const preparing = new SendPreparation()
		session.preparing = preparing
		// A history that was let go, or not read since a restart, is read before this reply is drawn on
		// it. A read that fails leaves the reply to say what is wrong.
		if (session.needsHistory)
			await preparing.step(this.restoreConversationHistory(session, true)).catch(() => undefined)
		// The failure a "Try again" answers, as it stood: a Stop before the engine is asked puts it back.
		const failure = repeatFailed
			? {
					stopReason: session.projection.stopReason,
					reason: session.projection.reason,
					error: session.projection.error,
				}
			: undefined
		let stoppedUnsent = false
		let firstPromptUnsent = false
		// A message of the person's: a thread that ends from here on may start a reply again, and this
		// reply takes what the lines told of.
		let taken: readonly ThreadNews[] = []
		if (!wake) {
			if (!watched) this.personWrote.add(session.view.id)
			const shown = this.threadLines().take(session.view.id)
			taken = [...shown, ...(this.heldThreadNews.get(session.view.id) ?? [])]
			this.heldThreadNews.delete(session.view.id)
			if (shown.length > 0) this.emitConversationView(session)
		} else if (prompt === WORK_WAKE_PREFIX) {
			taken = this.reportingNews.get(session.view.id) ?? []
			this.reportingNews.delete(session.view.id)
		}
		// A turn started for a finished workflow has no message of the person's to draw: it opens the
		// turn and nothing else.
		this.emit({
			kind: 'prompt',
			sessionId: session.view.id,
			prompt: wake ? '' : prompt,
			...(wake ? { wake: true as const } : {}),
			...(wake && prompt.startsWith(WORKFLOW_WAKE_PREFIX)
				? { wakeRun: prompt.slice(WORKFLOW_WAKE_PREFIX.length) }
				: {}),
			...(repeatFailed ? { repeatFailed } : {}),
			...(command && prompt.startsWith('/') ? { command: true as const } : {}),
			...(pasted?.length ? { pasted } : {}),
			...(notice ? { notice } : {}),
			messageId,
			...(files.length ? { attachments: files.map((file) => this.sentView(file.view)) } : {}),
		})
		this.state(session)
		let completed = false
		// The engine took the message and its turn ran, to its end or to the person's Stop: the files
		// went with it, so they do not come back to the composer to be sent a second time.
		let admitted = false
		let failed = false
		let restoredDraft: string | undefined
		let notSent = false
		let dispatched = false
		let promptedRuntime: { client: RuntimeClient; id: string } | undefined
		try {
			await preparing.step(this.reattach(session))
			this.assertCopyForMessage(session)
			// A message that waited starts on the model it was written for.
			await preparing.step(
				item.route ? this.applyRoute(session, item.route) : this.requireOwnModel(session),
			)
			if (!session.computerSession) await preparing.step(this.readTasksSnapshot(session))
			preparing.check()
			this.assertPalAdmission(session.view.palId)
			promptedRuntime = {
				client: session.client,
				id: session.runtimeSessionId,
			}
			const firstPrompt = !session.hasPrompted
			session.hasPrompted = true
			// What was begun before a move has now been sent: later paths are taken as written. A turn
			// the app started, or one that had waited, leaves what is still in the box as it was.
			if (!wake && !item.waited) this.movedDrafts.delete(session.view.id)
			// The mode a conversation starts in is offered only while it is new: the first message keeps it.
			if (
				firstPrompt &&
				// A goal's turn can be the first thing said, and keeps the mode as a message would.
				(!wake || item.prompt === GOAL_WAKE_PREFIX) &&
				!session.computerSession &&
				options?.permissionMode &&
				session.draftSettings?.options?.permissionMode === undefined
			) {
				session.draftSettings = {
					...session.draftSettings,
					options: { ...session.draftSettings?.options, permissionMode: options.permissionMode },
				}
				this.persistDesktopSoon()
			}
			firstPromptUnsent = firstPrompt
			item.first = firstPrompt
			if (!session.computerSession)
				await preparing.step(this.sendConversationFolder(session, firstPrompt))
			if (session.view.closedWhileRunning || session.view.promptSuggestion) {
				// A new question settles the old one: the earlier reply is no longer the latest word,
				// and the next message it suggested is spent.
				delete session.view.closedWhileRunning
				this.dropPromptSuggestion(session)
				this.emit({
					kind: 'conversation-updated',
					sessionId: session.view.id,
					view: this.displayConversation(session.view),
				})
			}
			const attached = await preparing.step(
				Promise.all(
					files.map(async (file) => {
						if (file.document) return { block: await this.saveDocument(session, file) }
						if (file.text !== undefined)
							return {
								block: `Attached text file: ${JSON.stringify(file.view.name)}\n${file.text}`,
							}
						const { notes, context } = file.view
						// Under the name: the person's notes, then what was read from a page, which is
						// not their words.
						const block = [`Attached image: ${JSON.stringify(file.view.name)}`, notes, context]
							.filter(Boolean)
							.join('\n')
						return notes ? { block, notes } : { block }
					}),
				),
			)
			const content = [prompt, ...attached.map((file) => file.block)].filter(Boolean).join('\n\n')
			// The notes pinned on a picture are the person's own words, at the end of its block.
			const noted: { start: number; end: number }[] = []
			let after = prompt.length
			for (const file of attached) {
				if (!file.block) continue
				const start = after ? after + 2 : 0
				const end = start + file.block.length
				if (file.notes) {
					const from = start + file.block.indexOf(`\n${file.notes}`) + 1
					noted.push({ start: from, end: from + file.notes.length })
				}
				after = end
			}
			const images = files.flatMap((file) =>
				file.images ? file.images : file.image ? [file.image] : [],
			)
			if (session.computerClosing) return
			// Only the words before the app's blocks are the person's own: a command's arguments and
			// a workflow's budget are never read from a quote, an excerpt or a file's name.
			const authored = authoredText(prompt)
			// Attached files and their names follow the prompt in `content`: material as well.
			const material = materialRanges(prompt, content.length, pasted, noted)
			if (!repeatFailed && !point) this.assertLiveFiles(session, prompt)
			if (
				point &&
				(!session.computerSession ||
					!selectionCurrent(point) ||
					(session.computerFullAccess && this.options.screenTaskFullAccess?.() !== true))
			)
				throw new ExpectedHostAnswer(
					'The shared screen changed before the click. Please repeat the request.',
				)
			let replacing: Replacing | undefined
			let replaced:
				| { ordinal: number; content: string; messageId?: string; rewind?: true }
				| undefined
			if (item.replaces) {
				const exchange = await preparing.step(this.lastExchange(session, item.replaces, messageId))
				if (!exchange || exchange.followed)
					throw Object.assign(
						new ExpectedHostAnswer(
							exchange
								? 'Namzu went on by itself after that reply. Send your words from the message box instead.'
								: 'The message you were editing has changed. Send your words from the message box instead.',
						),
						{ notSent: true },
					)
				const { row } = exchange
				const id = loggedId(row)
				replaced = {
					ordinal: row.userOrdinal,
					content: row.text,
					...(id ? { messageId: id } : {}),
				}
				replacing = {
					old: item.replaces,
					by: messageId,
					userOrdinal: row.userOrdinal,
					...(id ? { durableId: id } : {}),
				}
			}
			if (item.rewind) {
				const before = item.rewind
				const target = await preparing
					.step(this.forkPrompt(session, session.client, before, { messageId }))
					.catch((error) => {
						throw error instanceof Error ? Object.assign(error, { notSent: true }) : error
					})
				const id = loggedId(target.row)
				replaced = {
					ordinal: target.userOrdinal,
					content: target.expectedText,
					...(id ? { messageId: id } : {}),
					rewind: true,
				}
				replacing = {
					old: before.messageId,
					by: messageId,
					userOrdinal: target.userOrdinal,
					...(id ? { durableId: id } : {}),
					rewound: true,
					...(before.earlier === undefined ? {} : { earlier: true as const }),
				}
			}
			// Before the engine is asked, the disk says the message may have reached it, so a kill from
			// here on never offers it as one that was not sent. The first message of a conversation is
			// saved as sent as well: the engine may write the conversation from then on.
			if (session.starting === item) {
				item.handing = true
				if (!(await preparing.step(this.keepAdmitted(session, prompt, files))))
					throw Object.assign(new ExpectedHostAnswer(NOT_SENT_UNSAVED), { notSent: true })
				// Its own write only: what is asked for later does not hold this message back.
				if (item.first) await preparing.step(Promise.resolve(this.persistDesktop(true)))
			}
			// The last look before the engine is asked: after this line a Stop is the engine's to do.
			preparing.check()
			if (session.turn.stopRequested) throw new StoppedBeforeSend()
			const request = session.client.request(
				point
					? 'namzu/computer/live-select'
					: repeatFailed
						? 'namzu/sessions/retry-last-turn'
						: 'session/prompt',
				point
					? {
							sessionId: session.runtimeSessionId,
							screenId: point.screenId,
							prompt,
							livePoint: {
								x: point.x,
								y: point.y,
								expiresAt: point.expiresAt,
								...(point.named ? { named: true } : {}),
								...(point.draft
									? {
											draft: {
												app: point.draft.app,
												text: point.draft.text,
												...(point.draft.stamp !== undefined ? { stamp: point.draft.stamp } : {}),
											},
										}
									: {}),
								...(point.following
									? { following: point.following.map(({ x, y }) => ({ x, y })) }
									: {}),
							},
						}
					: {
							sessionId: session.runtimeSessionId,
							...(!repeatFailed ? { prompt: content } : {}),
							...(images.length ? { attachments: images } : {}),
							...(options && session.client.supportsPromptOptions() ? { options } : {}),
							// `prompt` leads `content`, so its offsets still hold.
							...(material.length && session.client.supportsPromptPasted()
								? { pasted: material }
								: {}),
							...(notice && !repeatFailed ? { notice } : {}),
							// An edit of a waiting row may have made it ordinary text.
							...(command && prompt.startsWith('/') && session.client.supportsPromptCommands()
								? { command: authored }
								: {}),
							...(replaced ? { replaces: replaced } : {}),
						},
				0,
			)
			dispatched = true
			session.replacing = replacing
			firstPromptUnsent = false
			session.preparing = undefined
			preparing.sent()
			// Kept, now as not to be repeated, until the engine shows that it has the message.
			if (session.starting === item) {
				item.sent = true
				// With no list to write, nothing else would take the words out of the drafts file.
				if (this.waitingMessages?.readOnly) this.released(session)
				this.keepWaiting(session)
			}
			const result = (await request) as AcpSessionPromptResult
			// Stopped while the engine was still making ready: the conversation never saw it.
			if (wasNotSent(result) && !repeatFailed) {
				firstPromptUnsent = item.first === true
				throw new StoppedBeforeSend()
			}
			// Preparation can stop before the runtime emits a terminal update.
			// Admit the response once so a cancelled/paused turn has a stable end.
			const unasked = this.stoppedWithoutAsking(session, result.stopReason, result.reason)
			if (unasked) this.recordUnaskedStop(result.stopReason, result.reason)
			if (!session.projection.stopReason)
				this.emit({
					kind: 'update',
					projectId: session.view.projectId,
					sessionId: session.view.id,
					update: unasked
						? { kind: 'turn_ended', stopReason: 'error', reason: 'stopped_by_engine' }
						: {
								kind: 'turn_ended',
								stopReason: result.stopReason,
								...(result.reason ? { reason: result.reason } : {}),
							},
				})
			completed = result.stopReason === 'end_turn'
			// A pause keeps the turn open to be repeated, and a repeat needs its files.
			admitted =
				completed ||
				(result.stopReason === 'cancelled' &&
					!unasked &&
					!repeatFailed &&
					result.reason !== 'paused' &&
					result.reason !== 'pause_turn' &&
					result.reason !== 'abandoned')
			failed = result.stopReason === 'error' || unasked
			if (unasked && !session.projection.error) this.state(session, STOPPED_BY_ITSELF_TEXT)
			else if (result.stopReason === 'error' && !session.projection.error)
				this.state(
					session,
					'Namzu couldn’t finish this reply. Your conversation is saved. Try again.',
				)
		} catch (error) {
			stoppedUnsent = error instanceof StoppedBeforeSend
			failed = !stoppedUnsent
			const refusal =
				point && !stoppedUnsent ? liveSelectionFeedback(error, !!point.draft) : undefined
			if (stoppedUnsent) {
				// Nothing reached the engine, so the first message of a conversation is still to come.
				if (firstPromptUnsent) session.hasPrompted = false
				if (!session.projection.stopReason)
					this.emit({
						kind: 'update',
						projectId: session.view.projectId,
						sessionId: session.view.id,
						update: failure?.stopReason
							? {
									kind: 'turn_ended',
									stopReason: failure.stopReason as Extract<
										AcpSessionUpdate,
										{ kind: 'turn_ended' }
									>['stopReason'],
									...(failure.reason ? { reason: failure.reason } : {}),
									...(failure.error ? { error: failure.error } : {}),
								}
							: { kind: 'turn_ended', stopReason: 'cancelled' },
					})
				if (!wake && !repeatFailed) {
					notSent = true
					this.emit({ kind: 'prompt-unsent', sessionId: session.view.id, messageId })
				}
				this.state(session)
			} else if (wake && nothingLeftToReport(error)) {
				// Another reply was given the news before this one started: there is nothing to show,
				// and what waits behind it goes on.
				failed = false
				completed = true
				if (!session.projection.stopReason)
					this.emit({
						kind: 'update',
						projectId: session.view.projectId,
						sessionId: session.view.id,
						update: { kind: 'turn_ended', stopReason: 'end_turn' },
					})
				this.state(session)
			} else if (!session.projection.stopReason)
				this.emit({
					kind: 'update',
					projectId: session.view.projectId,
					sessionId: session.view.id,
					update: {
						kind: 'turn_ended',
						stopReason: 'error',
						...(refusal ? { error: refusal } : {}),
					},
				})
			// The engine says the prompt failed before its turn started: no message or turn was
			// recorded. The bubble stays, marked unsent, and the text goes back to an empty box.
			if (prompt === WORKTREE_WAKE_PREFIX && !stoppedUnsent) {
				// The person's request has not gone on in the worktree: that is said.
				this.state(session, engineFailureText(error))
			} else if (wake || stoppedUnsent) {
				// A turn nobody asked for says nothing when it did not start: the news was told already.
				// A Stop the person asked for needs no explanation.
			} else if (
				!repeatFailed &&
				(wasNotSent(error) || ((item.replaces || item.rewind) && !dispatched))
			) {
				notSent = true
				this.emit({ kind: 'prompt-unsent', sessionId: session.view.id, messageId })
				this.state(session, refusal ?? notSentText(error))
			} else this.state(session, refusal ?? engineFailureText(error))
		} finally {
			if (session.preparing === preparing) session.preparing = undefined
			preparing.close()
			// Not asked after all: the disk no longer says the message may have arrived.
			if (item.handing && !dispatched) {
				item.handing = undefined
				if (session.starting === item) this.keepWaiting(session)
				if (item.first && !this.closing) this.persistDesktop(true)
			}
			const holdable = !point && !session.computerSession && !wake && !repeatFailed
			// The engine went away without a word of this reply: nobody can say whether it has it.
			const unconfirmed =
				holdable &&
				!this.closing &&
				item.sent === true &&
				session.starting === item &&
				session.turn.phase === 'lost'
			if (unconfirmed)
				session.turn.holdBack({
					...item,
					sent: undefined,
					rewind: undefined,
					uncertainLiveInput: true,
				})
			let unsent = notSent
			if (
				!repeatFailed &&
				!session.computerSession &&
				!hadPrompted &&
				!wake &&
				failed &&
				!this.closing &&
				promptedRuntime &&
				session.client === promptedRuntime.client &&
				session.runtimeSessionId === promptedRuntime.id
			) {
				let unstarted = false
				try {
					const history = (await promptedRuntime.client.request('namzu/conversations/history', {
						sessionId: promptedRuntime.id,
					})) as { messages: ChatMessage[]; partial: boolean }
					// A hidden starter (a turn the app opened) is not something the person sent.
					unstarted =
						Array.isArray(history.messages) &&
						history.messages.every((message) => message.hidden === true) &&
						history.partial === false
				} catch (error) {
					// This exact CLI error follows its ownedSession project/published
					// slot gate. A transport, corrupt journal or foreign-scope error
					// provides no evidence that durable history is absent.
					unstarted =
						error instanceof Error &&
						error.message ===
							`Conversation ${promptedRuntime.id} was not found — load conversation history rejected`
				}
				if (
					unstarted &&
					session.client === promptedRuntime.client &&
					session.runtimeSessionId === promptedRuntime.id
				) {
					// Provider/engine preflight can refuse the first prompt before the
					// CLI creates a journal. Its authored text is kept without replaying it.
					session.hasPrompted = false
					unsent = true
				}
			}
			// A pane without the transcript only sees the row, which still says nothing was sent here
			// after a first turn that was recorded and got no reply, or that never arrived.
			if (
				!hadPrompted &&
				!session.computerSession &&
				!completed &&
				!session.view.replied &&
				(session.hasPrompted || notSent) &&
				!this.closing
			)
				this.emitConversationView(session)
			// The first message turned out never to have arrived: that is remembered as well.
			if (item.first && dispatched && !session.hasPrompted && !this.closing)
				this.persistDesktop(true)
			// What the conversation never got goes back to an empty box. One that waited, or finds
			// other words there, waits in the list instead, with its files.
			if (
				unsent &&
				!item.inPlace &&
				!this.closing &&
				!(holdable && item.waited) &&
				((!session.draft && (session.draftRevision ?? 0) === item.draftRevision) ||
					session.draft === prompt)
			) {
				const moved = this.movedWords.get(session.view.id)
				const words = moved?.sent === prompt ? moved.written : prompt
				session.draft = words
				restoredDraft = words
				this.persistDesktop(true)
			}
			const heldAgain =
				unconfirmed ||
				(unsent && holdable && !item.inPlace && !this.closing && restoredDraft === undefined)
			// Held for later it is a message of its own: a rewind is only ever made by a send of now.
			if (heldAgain && !unconfirmed)
				session.turn.holdBack({ ...item, sent: undefined, rewind: undefined })
			// While the app closes it stays kept; otherwise it is in the transcript or back with the person.
			if (!this.closing) this.started(session, item)
			const replacing = session.replacing
			if (replacing?.by === messageId) {
				session.replacing = undefined
				if (!notSent && (completed || (await this.wasReplaced(session, replacing))))
					this.showReplaced(session, replacing)
			}
			// Editing this message brings its files back, until the next one is taken.
			if (dispatched && !notSent && !wake && !repeatFailed && !point && !this.closing) {
				this.lastSent.delete(session.view.id)
				this.lastSent.set(session.view.id, {
					messageId,
					files,
					...(pasted?.length ? { pasted } : {}),
				})
				const oldest = this.lastSent.keys().next().value
				if (this.lastSent.size > KEPT_SENT_MESSAGES && oldest !== undefined)
					this.lastSent.delete(oldest)
			}
			// A newer edit took the place of the one these were kept for.
			if (item.inPlace && !notSent) {
				for (const id of this.editFiles.get(session.view.id) ?? [])
					if (this.attachmentFiles.get(id)?.draft === false) this.attachmentFiles.delete(id)
				this.editFiles.set(
					session.view.id,
					files.map((file) => file.view.id),
				)
			}
			for (const file of files) {
				// A refused edit's files are still its old message's, in the editor.
				if (completed || admitted || (item.inPlace && notSent))
					this.attachmentFiles.delete(file.view.id)
				// A message still kept at a quit keeps its files with it, not in the box as well.
				else if (session.starting !== item && !heldAgain) {
					// An edit's files are kept for its reply without appearing in the message box.
					file.draft = !item.inPlace
					file.ownerId = session.view.id
				}
			}
			if (restoredDraft !== undefined) this.released(session)
			const live = await this.settleLiveInputs(session)
			const liveStatusUnknown = live.unknown
			const liveRestoredDraft = live.restored
			// An unreadable status cannot prove non-delivery; retain the authored
			// queue for review and never start it automatically on this settlement.
			if (liveStatusUnknown) completed = false
			// "Send now" stopped the reply to run what was waiting: keep its steers as queued rows, not as a draft.
			const released = session.turn.sendNowRelease === true && !liveStatusUnknown && !this.closing
			const releaseTarget = session.turn.releaseTarget
			// A stop of all computer use during the reads below takes this back.
			const halts = session.turn.halts
			// What arrived before the reply ended may have gone with it; what arrives later did not.
			const heldAtReply = this.heldThreadNews.get(session.view.id)?.length ?? 0
			const stoppedByPerson = session.turn.stopRequested && !released
			if (stoppedByPerson) this.personWrote.delete(session.view.id)
			// A message that never reached the engine took nothing with it, and a report that failed
			// or was stopped told nothing: the lines say what happened.
			const untold = wake ? !completed || stoppedByPerson : !completed && !admitted
			if (taken.length > 0 && untold) this.writeThreadLines(session, taken)
			// A turn nobody typed carries the news too: once it ends, its lines have been read.
			if (wake && !untold && this.threadLines().take(session.view.id).length > 0)
				this.emitConversationView(session)
			session.turn.clearReceipts()
			const settlement = Symbol('prompt settlement')
			session.turn.endTurn(settlement, session.projection.stopReason)
			// After the end of the turn: the stop of a "Send now" parks nothing.
			session.turn.setSendNowRelease(false)
			this.emit({ kind: 'permission-cleared', sessionId: session.view.id })
			this.showAfterTurn(session)
			// The reads are independent of each other, so the conversation waits for the slowest of
			// them rather than their sum, and one that fails cannot keep it from being released.
			// A message the engine never saw changed nothing there to read back.
			if (!session.computerSession && !stoppedUnsent)
				await Promise.allSettled([
					session.client.supportsTurnRetry() ? this.refreshRetry(session) : undefined,
					this.refreshUndoQuietly(session),
					this.readTasksSnapshot(session, true),
					// A message being taken back is named by the id it has now; the line waits.
					session.rewound && !this.takingBack.has(session.view.id)
						? this.nameRewind(session, session.rewound)
						: undefined,
				])
			// The request did not go on in the worktree, so an archive it asked for is not made either.
			if (prompt === WORKTREE_WAKE_PREFIX && (!completed || session.turn.stopRequested))
				this.selfArchive.delete(session.view.id)
			session.rewound = undefined
			this.settleReply(session, settlement, {
				completed,
				released,
				releaseTarget,
				halts,
				heldAtReply,
				problem: liveStatusUnknown ? LIVE_INPUT_UNCONFIRMED : undefined,
				goalTurn: prompt === GOAL_WAKE_PREFIX,
				draft:
					liveRestoredDraft ??
					((session.draftRevision ?? 0) === item.draftRevision && session.draft === restoredDraft
						? restoredDraft
						: undefined),
			})
		}
	}
	/**
	 * What became of the messages written to a reply while it ran, once it has ended, sent or tried
	 * again: one it never read waits to be sent, or is the box's again. `unknown` when the engine
	 * could not say, so nothing is started on its own.
	 */
	private async settleLiveInputs(
		session: Conversation,
	): Promise<{ unknown: boolean; restored: string | undefined }> {
		// Let an admitted current-turn submission finish its exact-scope ACK
		// reconciliation before deciding whether its text was delivered.
		await Promise.allSettled([
			...(session.liveInputCalls ?? []),
			...(session.takingInCall ? [session.takingInCall] : []),
		])
		let liveStatusUnknown = false
		let liveRestoredDraft: string | undefined
		let finalLiveStatus: LiveInputStatus | undefined
		try {
			finalLiveStatus = await this.refreshLiveInputs(session)
		} catch {
			liveStatusUnknown = true
		}
		for (const receipt of session.turn.liveInputs.values()) {
			if (receipt.status === 'delivered') {
				if (session.draft === receipt.prompt && session.draftRevision === receipt.draftRevision) {
					session.draft = ''
					this.persistDesktop()
				}
				continue
			}
			const observed = finalLiveStatus?.inputs.find((item) => item.id === receipt.id)?.status
			if (receipt.unknown && !observed && finalLiveStatus) {
				// Exact retained scope confirms this attempted ID was never admitted.
				if (receipt.row) session.turn.requeueSteer(receipt, false)
				this.emit({
					kind: 'live-input',
					sessionId: session.view.id,
					inputId: receipt.id,
					prompt: receipt.prompt,
					status: 'queued',
				})
				continue
			}
			if (receipt.unknown || !finalLiveStatus || !observed) liveStatusUnknown = true
			if (
				!receipt.row &&
				!session.turn.sendNowRelease &&
				(!session.draft || session.draft === receipt.prompt) &&
				session.draftRevision === receipt.draftRevision
			) {
				session.draft = receipt.prompt
				this.persistDesktop()
				liveRestoredDraft = receipt.prompt
				this.emit({
					kind: 'live-input',
					sessionId: session.view.id,
					inputId: receipt.id,
					prompt: receipt.prompt,
					status: 'queued',
				})
				continue
			}
			session.turn.requeueSteer(
				receipt,
				!!(receipt.unknown || !finalLiveStatus || !observed),
				this.chosenRoute(session),
			)
			this.emit({
				kind: 'live-input',
				sessionId: session.view.id,
				inputId: receipt.id,
				prompt: receipt.prompt,
				status: 'queued',
			})
		}
		return { unknown: liveStatusUnknown, restored: liveRestoredDraft }
	}
	/**
	 * The last step of a reply, sent or tried again: what waits behind it starts or stays, and the
	 * conversation is let go. Only a reply that ended well, or a "Send now", goes on by itself;
	 * otherwise what waits stays until the person runs it.
	 */
	private settleReply(
		session: Conversation,
		settlement: symbol,
		reply: {
			completed: boolean
			/** "Send now" stopped it, to start what was waiting; `releaseTarget` names which. */
			released: boolean
			releaseTarget?: string
			/** The stops counted before the reads that followed the reply. */
			halts: number
			/** How much news of threads was held when the reply ended. */
			heldAtReply: number
			problem?: string
			draft?: string
			/** The reply was a turn of the goal. */
			goalTurn?: boolean
		},
	): void {
		const { completed, released, releaseTarget, halts, heldAtReply } = reply
		// A worktree is made only after a reply that ended well; any other end drops the request.
		if (session.worktreeRequested && completed && !session.turn.stopRequested)
			session.carriesIntoWorktree = true
		session.worktreeRequested = undefined
		// Looked at after this span, when anything waiting behind the reply has been taken up.
		queueMicrotask(() => this.archiveWhenIdle(session.view.id))
		const goesOn = () =>
			(completed && !session.turn.stopRequested) || (released && session.turn.halts === halts)
		// Read now: a message that starts below begins its own count.
		const stopped = session.turn.stopRequested || released
		if (!goesOn()) session.turn.park()
		this.state(session, reply.problem, reply.draft)
		// A reply of a project chat may have started threads, or ended the last of them.
		if (session.view.overview) {
			const owner = this.projects.get(session.view.projectId)
			// Counted until it has answered, so nothing that ends threads slips in before it has.
			if (owner) void this.holdThreadWork(owner.view.id, () => this.threadsAfterWork(owner))
		}
		if (session.turn.releaseAdmission(settlement)) {
			// Release and hand off in one synchronous span; new admission cannot
			// race the previous run's status read or consume its authored queue.
			const go = goesOn()
			if (
				go &&
				!session.computerClosing &&
				!this.restartingProjects.has(session.view.projectId) &&
				!this.closing &&
				(!session.view.palId || !this.changingPals.has(session.view.palId))
			) {
				if (session.carriesIntoWorktree) {
					// Before anything that waits, a goal's next turn too: the request that asked has not been
					// carried out yet, and the reply that goes on with it looks at the goal when it ends.
					delete session.failedAsk
					session.carried = this.carryIntoWorktree(session)
					return
				}
				const next = this.dequeueToStart(session, released ? releaseTarget : undefined)
				// "Send now" named a message that is gone: nothing else was asked to start.
				if (!next && released && releaseTarget !== undefined) {
					// Open in an editor, it is not gone: it starts when the editor lets go.
					if (session.turn.editing(releaseTarget)) session.turn.sendWhenReleased(releaseTarget)
					else session.turn.park()
					this.state(session)
				}
				if (next) this.startQueued(session, next)
				else if (!this.startHeldReport(session)) {
					const later = this.heldThreadNews.get(session.view.id)?.slice(heldAtReply) ?? []
					if (later.length === 0) this.heldThreadNews.delete(session.view.id)
					else {
						this.heldThreadNews.set(session.view.id, later)
						void this.deliverThreadNews(session)
					}
				}
			} else if (go) {
				// No move is made now, so the request does not go on: nor is its archive made.
				if (session.carriesIntoWorktree) this.selfArchive.delete(session.view.id)
				session.carriesIntoWorktree = undefined
				session.turn.park()
				this.state(session)
			} else if (!(completed && !session.turn.stopRequested)) {
				// Stopped or failed: nothing is woken for what waits, so it is written down.
				const held = this.heldThreadNews.get(session.view.id)
				if (held) {
					this.heldThreadNews.delete(session.view.id)
					this.workEndedWhileBusy.delete(session.view.id)
					this.writeThreadLines(session, held)
				}
			}
		}
		// The network may have come back while this reply was being closed.
		this.continueWaiting(session)
		// A Stop, a "Send now" too, ends a goal's turns until it is resumed, as in the terminal.
		// A goal's turn that did not finish ends the goal's turns too, also where it never reached
		// the engine.
		if (completed) delete session.failedAsk
		else if (!stopped && !reply.goalTurn) session.failedAsk = true
		if (stopped || (reply.goalTurn && !completed)) void this.goalDriver.stopped(session.view.id)
		// A message of the person's that failed leaves the goal armed; it goes on once the message
		// was tried again or another one was sent.
		else void this.goalDriver.replyEnded(session.view.id, true, reply.goalTurn === true)
	}
	/** What a spoken message must know first: is a reply running, and is a question waiting on the person. */
	/** Whether a conversation has a step in hand, so what it works with is not pulled from under it. */
	isWorking(sessionId: string): boolean {
		const session = this.conversations.get(sessionId)
		return Boolean(session && (session.running || session.permissions.size > 0))
	}
	voiceActivity(sessionId: string): { running: boolean; waitingOnPerson: boolean } {
		const session = this.session(sessionId)
		// A thread's card does not stand between the person's words and the chat.
		return {
			running: session.running,
			waitingOnPerson: [...session.permissions.values()].some(
				(prompt) => !outlivesTurn(prompt.request),
			),
		}
	}
	/** A spoken "stop" while no reply runs: a message still on its way is not sent, also one that
	 * waits for the conversation to be restored or checked. */
	dropSpoken(sessionId: string): void {
		const session = this.session(sessionId)
		session.turn.noteStopRequest()
		session.preparing?.stop()
	}
	/**
	 * Sends spoken text exactly as the composer sends typed text with nothing attached: the saved
	 * model choice (or Auto, when this conversation runs on it) and message settings, a new turn
	 * when idle, and current-turn input (or the queue) while a reply runs. A Stop that arrives while
	 * the model is being chosen wins: nothing is sent, and the caller gets the words back.
	 */
	async sendSpoken(sessionId: string, text: string): Promise<'accepted' | 'queued'> {
		const session = this.session(sessionId)
		const saved = this.draftSettings(sessionId)
		const pending = session.draftSettings
		const halts = session.turn.halts
		// A reply still being closed or moved into its worktree takes no change of model; the message
		// waits behind it and keeps the choice for its own start.
		if (!session.running && !session.turn.settling && !session.carriesIntoWorktree) {
			// The composer's rule: Auto is on only where the CLI offers it, never for a Pal or an
			// external engine, and the person's saved choice wins over what the conversation started
			// with. Selecting the saved model instead would be a hand pick, which turns Auto off.
			const reported = session.providers?.auto
			const onAuto =
				reported !== undefined &&
				!session.view.palId &&
				(session.view.harness === undefined || session.view.harness === 'namzu') &&
				(saved.autoRouting ?? reported.active)
			if (onAuto) await this.selectAuto(sessionId)
			else if (saved.choice)
				await this.selectProvider(sessionId, saved.choice.provider, saved.choice.model)
			if (pending?.modelPending && session.draftSettings === pending) {
				pending.modelPending = undefined
				this.persistDesktop()
			}
		}
		if (session.turn.halts !== halts) throw new StoppedBeforeSend()
		const worktree = this.neverSent(session) ? this.spokenWorktrees.get(sessionId) : undefined
		const options = worktree ? { ...saved.options, worktree } : saved.options
		return this.sendCurrent(sessionId, text, options ? { ...options } : undefined)
	}
	/**
	 * Whether the engine ended this reply as stopped without anyone asking: the person, the working
	 * pill, a spoken "stop" and "send now" all go through `cancel`, which notes the request first.
	 * A pause, an abandoned reply, another engine's own words and an app that is closing are not this.
	 */
	private stoppedWithoutAsking(
		session: Conversation,
		stopReason: string | undefined,
		reason: string | undefined,
	): boolean {
		if (this.closing) return false
		if (stopReason !== 'cancelled' && stopReason !== 'canceled' && stopReason !== 'aborted')
			return false
		if (reason === 'paused' || reason === 'pause_turn' || reason === 'abandoned') return false
		if (session.view.harness && session.view.harness !== 'namzu') return false
		return !session.turn.stopRequested
	}
	private recordUnaskedStop(stopReason: string | undefined, reason: string | undefined): void {
		const ended = reason ?? stopReason
		this.diagnostics?.record('cli_turn_failed', {
			severity: 'warn',
			operation: 'session/prompt',
			reason: 'unasked-stop',
			// Code words only: the diagnostics sink keeps lower-case codes and drops anything else.
			...(stopReason ? { stopKind: stopReason } : {}),
			...(reason ? { stopCode: reason } : {}),
			...(ended ? { error: new Error(`The engine ended the reply as ${ended}.`) } : {}),
		})
	}
	async cancel(sessionId: string, options?: { keepCommands?: boolean }): Promise<void> {
		const session = this.session(sessionId)
		const summary = this.summarising.get(sessionId)
		if (summary) {
			// No reply runs: only the summary is stopped, and nothing it could not have started.
			summary.stopped = true
			// The engine was not asked yet, so there is nothing to tell it: it may not even hold the
			// conversation, which is still being opened again.
			if (!summary.asked) return
			await session.client.request('session/cancel', {
				sessionId: session.runtimeSessionId,
				keepCommands: true,
			})
			return
		}
		// Written before the request goes, so a stop the engine answers before this call returns is
		// still known to have been asked for.
		// A Stop pressed after "Send now" wins: the message it was to start stays waiting.
		if (!options?.keepCommands) session.turn.setSendNowRelease(false)
		session.turn.noteStopRequest()
		// Stopped to step in: the conversation stays.
		this.selfArchive.delete(sessionId)
		session.networkReturned = false
		// Fence admission and close approval cards before awaiting the engine.
		this.withdrawPermissions(session)
		const preparing = session.preparing
		preparing?.stop()
		const stopped = session.client.request('session/cancel', {
			sessionId: session.runtimeSessionId,
			// An engine that does not know the field stops the command with the reply.
			...(options?.keepCommands ? { keepCommands: true } : {}),
		})
		// The engine was never asked for this reply, so the stop is complete without its answer (it may
		// not even hold the conversation yet).
		if (preparing) {
			void Promise.resolve(stopped).catch(() => undefined)
			return
		}
		await stopped
		// The engine stops waiting for an answer the moment it is told to stop. A card left on
		// screen would offer an answer to nothing, so it goes now, not when the reply settles.
	}
	/** A stop of all computer use also keeps back what waits behind a reply, a "Send now" among it, also
	 * when the reply has ended and is still being closed: it all stays queued. */
	haltQueue(sessionId: string): void {
		const session = this.conversations.get(sessionId)
		session?.turn.halt()
		session?.preparing?.stop()
		if (session?.queue.length) this.state(session)
		// It is a Stop for this conversation's threads too: what one ends with afterwards is written down
		// as a line, and no reply is started for it until the person writes again.
		this.personWrote.delete(sessionId)
	}
	/** Closes every open approval card of a conversation without sending an answer (a stopped reply). */
	private withdrawPermissions(session: Conversation): void {
		if (!session.turn.stop().length) return
		// One notice for all of them, with no request named: the window reads that as the reply being
		// stopped, so the turn's closing line still says which action waiting for an answer never ran.
		this.emit({ kind: 'permission-cleared', sessionId: session.view.id })
	}
	/**
	 * Runs one waiting message now. While a reply runs it is handed to that reply, or the reply is
	 * stopped and the message starts in its place; a message sent into the reply that had not arrived
	 * yet starts the same way. After a stopped or failed reply it simply starts. Without an id the
	 * oldest one goes. No other parked message goes with it.
	 * This is not a Stop: a command the reply was running moves to the background and carries on.
	 */
	async sendNow(sessionId: string, itemId?: string): Promise<void> {
		const session = this.session(sessionId)
		if (session.admitting) throw new ExpectedHostAnswer(STILL_BUSY)
		if (itemId !== undefined) {
			// A message the reply already has, or is being handed, has nothing left to do.
			if (
				(session.turn.liveInputs.has(itemId) || session.turn.takingIn.has(itemId)) &&
				session.running
			)
				return
			const row = session.queue.find((item) => item.id === itemId)
			if (!row && !session.turn.liveInputs.has(itemId))
				throw new ExpectedHostAnswer('This message has already started or was removed.')
			if (row && blocked(row))
				throw new ExpectedHostAnswer(
					'This message can’t be sent as it is. Put it back in the box to send it again.',
				)
		}
		const halts = session.turn.halts
		session.turn.pressed(itemId)
		// "Send now" is not a Stop of the message being made ready: that one goes to the engine first.
		const preparing = session.running ? session.preparing : undefined
		if (preparing) {
			const handedOver = await preparing.handedOver
			// A Stop pressed meanwhile wins: the message stays waiting.
			if (preparing.stopAsked || session.turn.stopRequested) return
			if (!handedOver && session.running) return
		}
		// Removed, or opened in an editor, while this waited: no other message goes in its place.
		const removed = () =>
			itemId !== undefined &&
			(session.turn.held(itemId) ||
				(!session.queue.some((item) => item.id === itemId) && !session.turn.liveInputs.has(itemId)))
		if (removed()) return
		const chosen = () => this.sendNowChoice(session, itemId)
		if (session.running) {
			// Asked before the engine is: whether this press was offered as one that stops nothing.
			const promised = this.offeredWithoutStopping(session, chosen())
			const taking = this.takeIntoReply(session, halts, chosen()?.id)
			session.takingInCall = taking
			try {
				if (await taking) return
			} finally {
				if (session.takingInCall === taking) session.takingInCall = undefined
			}
			// A Stop, or a stop of all computer use, while this waited: the message stays queued.
			if (session.turn.halts !== halts || removed()) return
			// The engine took no message in after all, and stopping the reply would end its command.
			// The message stays waiting; its button now says so, and the next press does it.
			if (promised && session.running && this.offeredWithoutStopping(session, chosen())) {
				session.liveInputRefused = session.executionRevision ?? 0
				this.state(session)
				return
			}
		}
		if (!session.running) {
			const next = chosen()
			if (!next) throw new ExpectedHostAnswer('This message has already started or was removed.')
			this.assertPalAdmission(session.view.palId)
			const row = this.dequeueToStart(session, next.id)
			if (row) this.startQueued(session, row)
			return
		}
		if (!session.queue.length && !session.turn.liveInputs.size) return
		session.turn.setSendNowRelease(true, chosen()?.id)
		this.state(session)
		try {
			await this.cancel(sessionId, { keepCommands: true })
		} catch (error) {
			session.turn.setSendNowRelease(false)
			throw error
		}
	}
	/**
	 * Whether the window offers this waiting message as a plain "Send now" while a command runs that
	 * stopping the reply would end: plain words, for a reply that takes messages in, on an engine that
	 * cannot move a command to the background.
	 */
	private offeredWithoutStopping(session: Conversation, row: PendingMessage | undefined): boolean {
		return (
			!!row &&
			!row.command &&
			!row.files.length &&
			!session.view.palId &&
			(!session.view.harness || session.view.harness === 'namzu') &&
			session.liveInputRefused !== (session.executionRevision ?? 0) &&
			session.client.supportsLiveInput() &&
			!session.client.supportsBackgroundCommands?.() &&
			session.permissions.size === 0 &&
			waitingCommand({ ...session.projection, running: session.running, permissions: [] }) !==
				undefined
		)
	}
	/** The queued message "Send now" means: the one named, or the oldest, a waiting one before a parked one. */
	private sendNowChoice(session: Conversation, itemId?: string) {
		if (itemId !== undefined) return session.queue.find((item) => item.id === itemId)
		const sendable = session.queue.filter((item) => !blocked(item))
		return sendable.find(willRun) ?? sendable[0]
	}
	/**
	 * The person's own "!" command, run by the engine in the conversation's folder. It starts no
	 * reply: the window sends the record that comes back as the next message.
	 */
	async runShellCommand(
		sessionId: string,
		command: string,
		runId: string,
		/** The window's worktree switch: the conversation gets its copy before the command runs. */
		worktree?: unknown,
	): Promise<{ record: string; interrupted: boolean }> {
		if (typeof command !== 'string' || !command.trim() || command.length > 50_000)
			throw new ExpectedHostAnswer('Enter a command under 50,000 characters.')
		if (typeof runId !== 'string' || !runId || runId.length > 100)
			throw new Error('Invalid command run.')
		const session = this.session(sessionId)
		const project = this.project(session.view.projectId)
		if (
			!project.view.trusted ||
			session.view.palId ||
			(session.view.harness && session.view.harness !== 'namzu') ||
			!session.client.supportsShell?.()
		)
			throw new ExpectedHostAnswer('No command can be run in this conversation.')
		this.assertFolderPresent(project.view.id)
		// Until the engine has the run, a Stop finds nothing there: it is remembered here.
		const start = { stopped: false }
		this.shellStarts.set(runId, start)
		try {
			await this.assertSettingsUnchanged(project)
			if (worktree !== undefined && !this.checkouts.get(session.view.id))
				await this.bindWorktree(session, readWorktreeRequest(worktree))
			// As a first message: a setup that failed is said once, with the command back in the box.
			const setup = this.setupFailures.get(session.view.id)
			if (setup?.unsent) {
				setup.unsent = false
				throw Object.assign(new ExpectedHostAnswer(WORKTREE_SETUP_UNSENT), { notSent: true })
			}
			// One with a worktree and nothing sent in it needs its place in the engine again first.
			if (!session.hasPrompted && this.checkouts.get(session.view.id)) await this.reattach(session)
		} finally {
			this.shellStarts.delete(runId)
		}
		if (start.stopped) return { record: runningShellRecord(command), interrupted: true }
		const saved = session.hasPrompted || Boolean(this.checkouts.get(session.view.id))
		// A command runs as long as it runs: the person stops it, not a clock.
		const result = (await session.client.request(
			'namzu/shell/run',
			{ ...(saved ? { sessionId: session.runtimeSessionId } : {}), command, runId },
			0,
		)) as { record?: unknown; interrupted?: unknown }
		if (typeof result?.record !== 'string') throw new Error('Namzu did not answer the command.')
		return { record: result.record, interrupted: result.interrupted === true }
	}
	async stopShellCommand(sessionId: string, runId: string): Promise<void> {
		if (typeof runId !== 'string' || !runId || runId.length > 100)
			throw new Error('Invalid command run.')
		const start = this.shellStarts.get(runId)
		if (start) start.stopped = true
		await this.session(sessionId).client.request('namzu/shell/stop', { runId }, 8_000)
	}
	/**
	 * Moves the command the running reply is waiting on to the background, on the person's press: it
	 * carries on there, listed and stoppable, and the reply can take their message.
	 */
	async runInBackground(sessionId: string, itemId?: string): Promise<void> {
		const session = this.session(sessionId)
		if (!session.running) return
		if (!session.client.supportsBackgroundCommands?.())
			throw new ExpectedHostAnswer('Update Namzu to move a running command to the background.')
		const halts = session.turn.halts
		const revision = session.executionRevision ?? 0
		if (itemId !== undefined) session.turn.pressed(itemId)
		const result = (await session.client.request('namzu/jobs/background', {
			sessionId: session.runtimeSessionId,
		})) as { moved?: unknown }
		if (typeof result?.moved !== 'number' || result.moved < 1)
			throw new ExpectedHostAnswer(
				'That command can’t move to the background yet. Try again in a moment.',
			)
		this.backgroundWork.invalidate(session.view.id)
		// The named message goes into the reply it was pressed on, now that the command is out of its
		// way. A Stop pressed meanwhile wins, and a later reply is not the one that was meant.
		if (
			itemId === undefined ||
			!session.running ||
			session.turn.halts !== halts ||
			(session.executionRevision ?? 0) !== revision ||
			!session.queue.some((item) => item.id === itemId) ||
			session.turn.held(itemId)
		)
			return
		await this.sendNow(sessionId, itemId)
	}
	/** Releases the parked messages: they run in order, after the reply that runs now if there is one. */
	async resumeQueued(sessionId: string): Promise<void> {
		const session = this.session(sessionId)
		session.turn.pressed()
		// A reply that is still stopping or being closed would park them again as it ends.
		if (session.runSettled && (session.turn.stopRequested || !session.running))
			await session.runSettled
		if (this.conversations.get(sessionId) !== session) return
		if (session.admitting && !session.running) throw new ExpectedHostAnswer(STILL_BUSY)
		if (!session.running) {
			this.assertFolderPresent(session.view.projectId)
			this.assertPalAdmission(session.view.palId)
		}
		session.turn.resume(this.chosenMode(session), this.chosenRoute(session))
		// An edit dropped while this waited is not what the person asked to run.
		session.turn.parkDropped()
		if (!session.running) {
			const next = this.dequeueToStart(session)
			if (next) this.startQueued(session, next)
		}
		this.state(session)
	}
	/**
	 * Hands one waiting message to the running reply at its next step without stopping it. False when
	 * the engine cannot take messages into a running reply, or the message carries files: the caller
	 * then stops the reply and runs the message instead.
	 */
	private async takeIntoReply(
		session: Conversation,
		halts: number,
		itemId?: string,
	): Promise<boolean> {
		if (
			!session.running ||
			session.projection.stopReason ||
			session.view.palId ||
			(session.view.harness && session.view.harness !== 'namzu') ||
			!session.client.supportsLiveInput()
		)
			return false
		const item = session.queue.find((row) => row.id === itemId)
		// A command starts a message of its own; it cannot be read into the running reply.
		if (!item || item.files.length > 0 || item.command || blocked(item)) return false
		const status = await this.liveInputStatus(session, session.client, session.runtimeSessionId)
		// Removed, taken or opened in an editor while the engine was asked: nothing is left to do.
		if (session.turn.held(item.id) || !session.queue.some((queued) => queued.id === item.id))
			return true
		if (!status.available || !status.scopeId || !session.running || session.turn.halts !== halts)
			return false
		session.turn.markTakingIn([item], true)
		try {
			let result: 'accepted' | 'queued'
			try {
				result = await this.sendCurrent(session.view.id, item.prompt, item.options, item.id)
			} catch (error) {
				// A message the reply never received is still waiting in its place, so the failure
				// is only reported; the reply ending meanwhile is not a failure of the message.
				if (!session.running && session.queue.some((queued) => queued.id === item.id)) return false
				throw error
			}
			return result !== 'queued'
		} finally {
			session.turn.markTakingIn([item], false)
		}
	}
	takeQueued(sessionId: string, itemId?: string): string | null {
		const session = this.session(sessionId)
		if (session.draft.length > 0 || this.attachments(sessionId).length > 0)
			throw new ExpectedHostAnswer('Send or clear the message box first, then try again.')
		const index =
			itemId === undefined
				? session.queue.length - 1
				: session.queue.findIndex((item) => item.id === itemId)
		if (index < 0) {
			if (itemId !== undefined)
				throw new ExpectedHostAnswer('This message has already started or was removed.')
			return null
		}
		const prompt = session.queue[index]?.prompt ?? null
		if (prompt !== null) this.saveDraft(sessionId, prompt)
		const row = session.queue[index]
		const options = resolveComposerSendOptions(row?.options, session.view.palId)
		this.saveDraftSettings(sessionId, {
			...this.draftSettings(sessionId),
			// A parked message does not bring back the mode it was written under: the box keeps its own.
			options: willRun(row) ? options : { ...options, permissionMode: this.chosenMode(session) },
		})
		for (const file of session.queue[index]?.files ?? []) {
			file.draft = true
			file.ownerId = sessionId
		}
		session.turn.removeQueued(index)
		// Taken back to be written on: they go on here, so an archive left waiting is off.
		this.selfArchive.delete(sessionId)
		this.state(session, undefined, undefined, undefined, session.turn.settling)
		return prompt
	}
	/**
	 * Put the last message back in this conversation's composer, text and files, not sent. A draft
	 * the person already started stays after it. Used when a reply cannot be repeated.
	 */
	/**
	 * Stops a reply that has shown nothing yet, takes the message that asked for it out of the
	 * conversation and puts its words and files back in the box. Anything else is stopped as Stop does.
	 */
	async takeBack(sessionId: string): Promise<TakeBackResult> {
		const session = this.session(sessionId)
		const settling = session.runSettled
		const asked = session.projection.messages.filter((message) => message.role === 'user').at(-1)
		const messageId = asked?.messageId
		const boxHoldsFiles = () =>
			[...this.attachmentFiles.values()].some((file) => file.ownerId === sessionId && file.draft)
		if (
			this.takingBack.has(sessionId) ||
			!session.running ||
			!settling ||
			!messageId ||
			!this.canReplace(session) ||
			!session.client.turnTakeBack ||
			session.queue.length > 0 ||
			!replyUnbegun(session.projection) ||
			session.draft.trim() ||
			boxHoldsFiles()
		) {
			await this.cancel(sessionId)
			return { outcome: 'stopped' }
		}
		// No other send starts while the conversation is being changed.
		const withdrawal = Symbol('take back')
		this.takingBack.add(sessionId)
		session.turn.holdWithdrawal(withdrawal)
		try {
			const sending = session.starting
			const rewound = session.replacing?.rewound ? session.replacing : session.rewound
			// A stop that fails is the window's to hear, so that Stop can be pressed again.
			await this.cancel(sessionId)
			await settling
			const result = await this.withdrawStopped(session, messageId, sending).catch(
				(): TakeBackResult => ({ outcome: 'failed' }),
			)
			// The message may be gone; the rewind it made stands, and its line is named now.
			if (rewound) await this.nameRewind(session, rewound).catch(() => undefined)
			return result
		} finally {
			this.takingBack.delete(sessionId)
			session.turn.releaseWithdrawal(withdrawal)
			this.state(session)
		}
	}
	/** The second half of `takeBack`, once the stopped reply has settled. */
	private async withdrawStopped(
		session: Conversation,
		messageId: string,
		sending: PendingMessage | undefined,
	): Promise<TakeBackResult> {
		const sessionId = session.view.id
		const message = session.projection.messages.find((item) => item.messageId === messageId)
		// The engine never had it: the run has already put its words and files back.
		if (message?.unsent) {
			const attachments = this.attachments(sessionId)
			if (!session.draft.trim() && !attachments.length) return { outcome: 'stopped' }
			this.emit({ kind: 'turn-closed', sessionId, withdrawn: true })
			this.forgetPromptTitle(session)
			return {
				outcome: 'back',
				text: session.draft,
				attachments,
				...(sending?.pasted?.length && sending.prompt === session.draft
					? { pasted: sending.pasted }
					: {}),
			}
		}
		// Something was shown before the stop landed: it stays, as after any Stop.
		if (!message || !replyUnbegun(session.projection)) return { outcome: 'stopped' }
		// The box was filled while the reply stopped: what is in it is not written over, and the
		// person is told the message stayed.
		const filled = () =>
			Boolean(session.draft.trim()) ||
			[...this.attachmentFiles.values()].some((file) => file.ownerId === sessionId && file.draft)
		if (filled()) return { outcome: 'failed' }
		const exchange = await this.lastExchange(session, messageId)
		if (!exchange || exchange.shortened || exchange.steered || exchange.followed)
			return { outcome: 'failed' }
		const { row } = exchange
		const kept = this.lastSent.get(sessionId)
		const sent = kept?.messageId === messageId ? kept : undefined
		const restored =
			sent && !message.clipped
				? { text: message.text, files: sent.files, missing: [] as string[] }
				: await this.savedFiles(session, message, row, row.whole === true)
		// Words or files that cannot be read back whole are not traded for the message, and nothing
		// written in the box while they were read is written over.
		if (restored.missing.length || filled()) return { outcome: 'failed' }
		// The box holds them, on disk, before the conversation lets go of them.
		const unstage = () => {
			for (const file of restored.files) this.attachmentFiles.delete(file.view.id)
			if (session.draft === restored.text) this.setDraft(sessionId, session, '')
			this.persistDesktop(true)
		}
		let asked = false
		try {
			this.assertDraftSpace(restored.text, session)
			for (const file of restored.files)
				this.attachmentFiles.set(
					file.view.id,
					Object.assign(file, { ownerId: sessionId, draft: true }),
				)
			this.setDraft(sessionId, session, restored.text)
			this.persistDesktop(false, true)
			const id = loggedId(row)
			const request = session.client.request('namzu/conversations/take-back', {
				sessionId: session.runtimeSessionId,
				userOrdinal: row.userOrdinal,
				expectedText: row.text,
				...(id ? { messageId: id } : {}),
			})
			asked = true
			await request
		} catch (error) {
			// No answer: the engine may have done it, so the box keeps its copy.
			if (asked && !(error as { answered?: boolean }).answered)
				return {
					outcome: 'failed',
					text: restored.text,
					attachments: this.attachments(sessionId),
					...(sent?.pasted?.length ? { pasted: sent.pasted } : {}),
				}
			unstage()
			throw error
		}
		this.lastSent.delete(sessionId)
		this.emit({ kind: 'turn-closed', sessionId, withdrawn: true })
		this.forgetPromptTitle(session)
		return {
			outcome: 'back',
			text: restored.text,
			attachments: this.attachments(sessionId),
			...(sent?.pasted?.length ? { pasted: sent.pasted } : {}),
		}
	}
	/** A conversation left with no message is not named after one that was taken back. */
	private forgetPromptTitle(session: Conversation): void {
		if (session.projection.messages.some((message) => message.role === 'user')) return
		const { title } = session.view
		// The words of the message, or the name a model made from them; never one the person typed.
		if (title !== session.promptTitle && title !== session.generatedTitle) return
		session.view.title = 'New conversation'
		session.promptTitle = undefined
		session.generatedTitle = undefined
		const project = this.projects.get(session.view.projectId)
		if (project) this.commitConversationView(session, project)
	}
	/**
	 * The person's last message with its files, read back to be changed. It touches neither the
	 * message box nor what is attached there.
	 */
	private async readLastMessage(sessionId: string, messageId: string) {
		const session = this.session(sessionId)
		const busy = () => {
			if (session.running || session.admitting || this.changingPlugins.has(sessionId))
				throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		}
		busy()
		if (typeof messageId !== 'string' || !messageId) throw new Error('Invalid message.')
		const last = this.lastUserMessage(session)
		if (last.messageId !== messageId)
			throw new ExpectedHostAnswer('Only your last message can be edited.')
		await this.reattach(session)
		// The saved history says whether the message can be replaced, and holds the files of one
		// sent before the app last started. Without it the words still come back.
		const exchange = await this.lastExchange(session, messageId).catch(() => undefined)
		const saved = exchange && loggedId(exchange.row)
		if (saved) session.editedRow = { messageId, saved }
		const kept = this.lastSent.get(sessionId)
		const sent = kept?.messageId === messageId ? kept : undefined
		const whole = exchange?.row.whole === true
		if (!sent && !whole && (exchange?.row.text ?? last.text).length >= HISTORY_TEXT_LIMIT)
			throw new ExpectedHostAnswer(
				'Only the start of this message can be read back, so it can’t be edited. Write it as a new message.',
			)
		const restored =
			sent && !last.clipped
				? { text: last.text, files: sent.files, missing: [] as string[] }
				: await this.savedFiles(session, last, exchange?.row, whole)
		busy()
		if (this.lastUserMessage(session).messageId !== messageId)
			throw new ExpectedHostAnswer('Only your last message can be edited.')
		return {
			session,
			restored,
			back: {
				text: restored.text,
				...(sent?.pasted?.length ? { pasted: sent.pasted } : {}),
				replaces: Boolean(
					this.canReplace(session) &&
						exchange &&
						!exchange.shortened &&
						!exchange.steered &&
						!exchange.followed,
				),
				...(restored.missing.length ? { missing: restored.missing } : {}),
			},
		}
	}
	/**
	 * Reads the person's last message back to be changed. Nothing is sent and nothing is replaced
	 * until they send it. Its words and files go into the message box, unless it is edited
	 * `inPlace`: then the box keeps what the person has in it.
	 */
	async reopenLastMessage(
		sessionId: string,
		messageId: string,
		options?: { inPlace?: boolean },
	): Promise<ReopenedMessage> {
		const { session, restored, back } = await this.readLastMessage(sessionId, messageId)
		if (options?.inPlace === true)
			return { ...back, attachments: restored.files.map((file) => ({ ...file.view })) }
		// Read after the waits: what was typed or attached meanwhile is never written over.
		const drafts = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === sessionId && file.draft,
		)
		if (
			(session.draft.trim() && session.draft !== restored.text) ||
			drafts.some((file) => !restored.files.includes(file))
		)
			throw new ExpectedHostAnswer('Send or clear the message box first.')
		validateAttachmentBatch(restored.files)
		this.saveDraft(sessionId, restored.text)
		for (const file of restored.files)
			this.attachmentFiles.set(
				file.view.id,
				Object.assign(file, { ownerId: sessionId, draft: true }),
			)
		this.persistDesktop()
		return { ...back, attachments: this.attachments(sessionId) }
	}
	/**
	 * Sends new words in place of the person's last message, with the files it carried. The message
	 * box and what is attached there stay as they are.
	 */
	async editLastMessage(
		sessionId: string,
		messageId: string,
		prompt: string,
		options?: DesktopSendOptions,
	): Promise<void> {
		const session = this.session(sessionId)
		const halts = session.turn.halts
		const { restored } = await this.readLastMessage(sessionId, messageId)
		// A Stop pressed while the message was read back ends this send before it starts.
		if (session.turn.halts !== halts)
			throw Object.assign(new StoppedBeforeSend(), { notSent: true })
		// What the editor showed goes with the message, or nothing does.
		if (restored.files.length < (options?.attachmentIds?.length ?? 0))
			throw new ExpectedHostAnswer(
				'A file of this message can’t be read any more, so it wasn’t sent.',
			)
		// A send takes drafts only. The new message gets copies of its own: a file of the old one may
		// also be waiting in the message box, and stays there whatever becomes of this send.
		const copies = restored.files.map((file) => ({
			...file,
			view: { ...file.view, id: randomUUID() },
			ownerId: sessionId,
			draft: true,
		}))
		for (const file of copies) this.attachmentFiles.set(file.view.id, file)
		try {
			// `send` captures the message before it first waits, so the mark is this message's alone.
			let sending: void | Promise<void>
			this.editingInPlace.add(sessionId)
			try {
				sending = this.send(sessionId, prompt, {
					...options,
					replaces: messageId,
					attachmentIds: copies.map((file) => file.view.id),
				})
			} finally {
				this.editingInPlace.delete(sessionId)
			}
			await sending
		} catch (error) {
			for (const file of copies) this.attachmentFiles.delete(file.view.id)
			throw error
		}
	}
	/**
	 * A message's files read back: from the drafts it still holds, from the engine's copy of its
	 * pictures, from the text it was sent with and from the documents saved in the project.
	 */
	private async savedFiles(
		session: Conversation,
		held: ChatMessage,
		row: ChatMessage | undefined,
		/** `row` holds the whole prompt, however long. */
		whole: boolean,
	): Promise<{ text: string; files: OwnedAttachment[]; missing: string[] }> {
		const sessionId = session.view.id
		const content = row?.text
		// What is held of a long message, or of one read back in full since, does not know all its
		// pictures: the saved row lists them, when it holds the whole prompt.
		const unsure =
			held.clipped === true ||
			held.attachments?.some(
				(view) => view.kind === 'image' && !view.source && !this.attachmentFiles.has(view.id),
			)
		const message =
			unsure && row && (whole || row.text.length < HISTORY_TEXT_LIMIT)
				? (restoreRows(emptyThread(), [row]).messages[0] ?? held)
				: held
		const files: OwnedAttachment[] = []
		const missing: string[] = []
		const views = [...(message.attachments ?? [])]
		const named = attachedDocuments(content ?? '').documents
		// A reloaded message shows a document as its line of the prompt, not as a chip, and holds only
		// the start of a very long one.
		const typed =
			whole && content ? splitAttachmentWrapper(content, 'edit') : { text: message.text }
		const text = attachedDocuments(typed.text).text.trim()
		/** The text files and documents the saved prompt names. */
		const carried: AttachmentView[] = []
		if ('attachments' in typed) {
			for (const view of typed.attachments) if (view.kind === 'text') carried.push(view)
			// A held message that was cut may lack the notes under a picture's name.
			const noted = withPictureNotes(views, typed.attachments)
			views.splice(0, views.length, ...noted)
		}
		for (const document of named)
			carried.push({
				id: document.path,
				name: document.name,
				kind: 'text',
				size: 0,
				mediaType: '',
			})
		// Each file of a name is one of its own: only as many are left out as the message shows already.
		const shown = views.filter((view) => view.kind === 'text').map((view) => view.name)
		for (const view of carried) {
			const at = shown.indexOf(view.name)
			if (at < 0) views.push(view)
			else shown.splice(at, 1)
		}
		// The history cuts a very long prompt, and a cut file is not the file.
		const bodies =
			content && (whole || content.length < HISTORY_TEXT_LIMIT)
				? attachedTexts(attachedDocuments(content).text)
				: []
		const saved = resolve(
			this.checkouts.get(session.view.id)?.folder ?? this.project(session.view.projectId).view.path,
			'.namzu',
			'attachments',
		)
		for (const view of views) {
			const held = this.attachmentFiles.get(view.id)
			const document = named.findIndex((item) => item.name === view.name)
			const body = bodies.findIndex((item) => item.name === view.name)
			if (held?.ownerId === sessionId) {
				files.push(held)
				// Its saved copy is not another file of that name.
				if (held.document && document >= 0) named.splice(document, 1)
				else if (held.text !== undefined && body >= 0) bodies.splice(body, 1)
				continue
			}
			try {
				let bytes: Uint8Array | undefined
				if (view.kind === 'image' && view.source) {
					const url = await this.readAttachmentImage(
						sessionId,
						view.source.messageId,
						view.source.index,
						true,
					)
					bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
				} else if (view.kind === 'text' && document >= 0) {
					const path = resolve(named[document]?.path ?? '')
					named.splice(document, 1)
					if (dirname(path) === saved) bytes = await readFile(path)
				} else if (view.kind === 'text' && body >= 0) {
					bytes = Buffer.from(bodies[body]?.body ?? '')
					bodies.splice(body, 1)
				}
				if (!bytes) missing.push(view.name)
				else {
					const admitted = admitAttachment({ name: view.name, bytes })
					files.push({
						...admitted,
						// A picture comes back with the notes it was sent with.
						view: {
							...admitted.view,
							...(view.notes && { notes: view.notes }),
							...(view.context && { context: view.context }),
						},
						ownerId: sessionId,
						draft: true,
					})
				}
			} catch {
				missing.push(view.name)
			}
		}
		return { text, files, missing }
	}
	private lastUserMessage(session: Conversation): ChatMessage {
		const last = [...session.projection.messages]
			.reverse()
			.find((message) => message.role === 'user' && !message.unsent)
		if (!last) throw new ExpectedHostAnswer('This conversation has no message to put back.')
		return last
	}
	/** The message's own files, checked against what the composer already holds. */
	private restorableFiles(sessionId: string, last: ChatMessage): OwnedAttachment[] {
		const files = (last.attachments ?? [])
			.map((view) => this.attachmentFiles.get(view.id))
			.filter((file): file is OwnedAttachment => file !== undefined && file.ownerId === sessionId)
		const existing = [...this.attachmentFiles.values()].filter(
			(file) => file.ownerId === sessionId && file.draft,
		)
		validateAttachmentBatch([...new Set([...existing, ...files])])
		return files
	}
	private putBack(
		sessionId: string,
		last: ChatMessage,
		files: OwnedAttachment[],
	): { text: string; attachments: AttachmentView[] } {
		const session = this.session(sessionId)
		const text = session.draft.trim() ? joinComposed(last.text, session.draft) : last.text
		this.saveDraft(sessionId, text)
		for (const file of files) file.draft = true
		this.persistDesktop()
		return { text, attachments: this.attachments(sessionId) }
	}
	/**
	 * Stop a turn a tool paused for the person. The turn closes durably; its message and what the tool
	 * found stay, and nothing goes back to the composer.
	 */
	async stopHandoff(sessionId: string): Promise<void> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (!session.client.supportsAbandonPaused())
			throw new ExpectedHostAnswer('Update Namzu to stop this turn.')
		this.assertPalAdmission(session.view.palId, true)
		const admission = Symbol('stop admission')
		session.turn.holdAdmission(admission)
		try {
			await this.reattach(session)
			const status = await this.refreshRetry(session)
			if (!status.handoff)
				throw new ExpectedHostAnswer('This conversation is not waiting for you any more.')
			await session.client.request('namzu/sessions/abandon-paused', {
				sessionId: session.runtimeSessionId,
				turnId: status.handoff.turnId,
				withdrawMessages: false,
			})
			this.emit({ kind: 'turn-closed', sessionId })
			await this.refreshRetry(session).catch(() => undefined)
			this.state(session)
		} finally {
			session.turn.releaseAdmission(admission)
		}
	}
	/**
	 * Close the paused turn without repeating it and put its message back in the composer. What the
	 * stopped request may have cost stays recorded as unknown by the runtime.
	 */
	async continueWithoutReply(
		sessionId: string,
	): Promise<{ text: string; attachments: AttachmentView[] }> {
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId))
			throw new ExpectedHostAnswer('Wait for this conversation’s active work to finish.')
		if (!session.client.supportsAbandonPaused())
			throw new ExpectedHostAnswer('Update Namzu to continue without this reply.')
		// A turn the app started itself (a goal's, a report) has no message of the person's: it is
		// closed and nothing goes back to the box. The last message in view belongs to an earlier one.
		const own = Boolean(session.projection.turns[session.projection.turn]?.wake)
		// Taken before the turn closes: closing drops the message from the transcript.
		const last = own ? undefined : this.lastUserMessage(session)
		const files = last ? this.restorableFiles(sessionId, last) : []
		this.assertPalAdmission(session.view.palId, true)
		const admission = Symbol('continue admission')
		session.turn.holdAdmission(admission)
		this.continuing.add(sessionId)
		try {
			await this.reattach(session)
			await session.client.request('namzu/sessions/abandon-paused', {
				sessionId: session.runtimeSessionId,
				withdrawMessages: !own,
			})
			// Nothing is left to try again: a goal that waited behind the failed reply goes on.
			delete session.failedAsk
			// The message goes back to the box, so the transcript drops it here as the history does.
			this.emit({ kind: 'turn-closed', sessionId, ...(last ? { withdrawn: true as const } : {}) })
			await this.refreshRetry(session).catch(() => undefined)
			this.state(session, undefined, undefined, last ? true : undefined)
			return last
				? this.putBack(sessionId, last, files)
				: { text: session.draft, attachments: this.attachments(sessionId) }
		} finally {
			this.continuing.delete(sessionId)
			session.turn.releaseAdmission(admission)
		}
	}
	/** Rewrites the text of a message that has not gone out yet; it keeps its place and its files. */
	updateQueued(sessionId: string, itemId: string, prompt: string, command?: boolean): void {
		const session = this.session(sessionId)
		if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 50_000)
			throw new ExpectedHostAnswer('Enter a message under 50,000 characters.')
		if (!session.turn.editQueued(itemId, prompt, command === true))
			throw new ExpectedHostAnswer('This message has already started or was removed.')
		this.state(session, undefined, undefined, undefined, session.turn.settling)
	}
	/**
	 * A window has a waiting message open in an editor, or no longer does. Letting go starts what a
	 * reply that ended meanwhile would have started.
	 */
	holdQueued(
		owner: string,
		sessionId: string,
		itemId: string,
		held: boolean,
		unsaved = false,
	): void {
		const session = this.conversations.get(sessionId)
		if (!session || typeof itemId !== 'string') return
		if (held) {
			const waited = session.queue.some(willRun)
			if (session.turn.holdEdit(itemId, owner)) this.state(session)
			if (waited && !session.queue.some(willRun)) this.reportAfterQueue(session)
		} else if (session.turn.releaseEdit(owner, itemId)) {
			if (unsaved) this.parkUnsaved(session, itemId)
			else this.startAfterEdit(session)
		}
	}
	/** A window that is gone saved nothing: what it held waits for the person. */
	releaseQueueHolds(owner: string): void {
		for (const session of this.conversations.values()) {
			const held = session.turn.releaseEdit(owner)
			if (held !== undefined) this.parkUnsaved(session, held)
		}
	}
	/**
	 * New words that were never saved: the message they were for, and what is behind it, wait for the
	 * person, also when the reply is still running. What is ahead of it goes on as before.
	 */
	private parkUnsaved(session: Conversation, itemId: string): void {
		const waited = session.queue.some(willRun)
		if (session.turn.dropEdit(itemId)) this.state(session)
		this.startAfterEdit(session)
		if (waited && !session.queue.some(willRun)) this.reportAfterQueue(session)
	}
	private startAfterEdit(session: Conversation): void {
		const wanted = session.turn.takeWanted()
		if (session.running || session.admitting || !session.queue.some(willRun)) return
		if (
			session.computerClosing ||
			this.restartingProjects.has(session.view.projectId) ||
			this.closing ||
			(session.view.palId && this.changingPals.has(session.view.palId))
		)
			session.turn.park()
		else {
			const named = session.queue.some((row) => row.id === wanted) ? wanted : undefined
			const next = this.dequeueToStart(session, named)
			if (next) this.startQueued(session, next)
		}
		this.state(session)
	}
	/** The person's own order for what waits: a message goes before `beforeId`, or last. */
	moveQueued(sessionId: string, itemId: string, beforeId: string | null): void {
		const session = this.session(sessionId)
		if (typeof itemId !== 'string' || (beforeId !== null && typeof beforeId !== 'string'))
			throw new Error('Invalid message order.')
		// One of the two started or left meanwhile: the list already shows how things stand.
		if (session.turn.moveQueued(itemId, beforeId))
			this.state(session, undefined, undefined, undefined, session.turn.settling)
	}
	removeQueued(sessionId: string, itemId: string): void {
		const session = this.session(sessionId)
		const index = session.queue.findIndex((item) => item.id === itemId)
		if (index < 0) throw new ExpectedHostAnswer('This message has already started or was removed.')
		for (const file of session.queue[index]?.files ?? []) this.attachmentFiles.delete(file.view.id)
		const waited = session.queue.some(willRun)
		session.turn.removeQueued(index)
		this.state(session, undefined, undefined, undefined, session.turn.settling)
		if (waited && !session.queue.some(willRun)) this.reportAfterQueue(session)
		this.archiveWhenIdle(sessionId)
	}
	/**
	 * A question the agent put to the person becomes a waiting request of its conversation, shown
	 * as a card. One this window cannot show (no such conversation, a Pal's, not running) is told
	 * unanswered at once, so the turn is not held for a card nobody will see.
	 */
	private showAfterTurn(session: Conversation): void {
		const show = session.afterTurn
		session.afterTurn = undefined
		show?.()
	}
	private openQuestion(project: Project, params: unknown): void {
		const notice = readQuestionNotice(params)
		if (!notice) {
			// A question that does not read (a very long text, too many options) is skipped, not left
			// to wait: the turn is holding for an answer no card will ever give.
			const ids = readQuestionNoticeIds(params)
			if (ids)
				void project.client
					.request(
						ANSWER_QUESTION_METHOD,
						{ sessionId: ids.sessionId, requestId: ids.requestId, answer: { kind: 'skip' } },
						8_000,
					)
					.catch(() => {})
			return
		}
		const session = this.runtimeSession(project, notice.sessionId)
		const host = isHostCard({ question: { questions: notice.questions } })
		if (
			!session ||
			session.view.projectId !== project.view.id ||
			// A thread asks whenever it needs to, whether or not the chat is replying.
			(!session.running && !host && !(notice.asker?.detached && !this.closing)) ||
			session.view.palId ||
			(session.view.harness && session.view.harness !== 'namzu') ||
			!project.client.supportsQuestionAnswer()
		) {
			void project.client
				.request(
					ANSWER_QUESTION_METHOD,
					{ sessionId: notice.sessionId, requestId: notice.requestId, answer: { kind: 'skip' } },
					8_000,
				)
				.catch(() => {})
			return
		}
		if (notice.questions[0]?.id === FAST_MODEL_CARD_ID && session.running) {
			// Shown when the turn is over, which would otherwise take the card away with its own.
			const { client } = project
			session.afterTurn = () => {
				if (project.client === client) this.openQuestion(project, params)
			}
			return
		}
		const id = randomUUID()
		const request: PermissionView = {
			id,
			sessionId: session.view.id,
			projectId: project.view.id,
			calls: [
				{
					id,
					name: QUESTION_TOOL,
					input: { questions: notice.questions },
					isDestructive: false,
					alwaysAsk: true,
				},
			],
			question: {
				questions: notice.questions,
				...(notice.title ? { title: notice.title } : {}),
				...(notice.elicitation ? { elicitation: notice.elicitation } : {}),
			},
			...(notice.asker ? { asker: notice.asker } : {}),
			...(notice.skillSave ? { skillSave: notice.skillSave } : {}),
			...(notice.scheduleReview ? { scheduleReview: notice.scheduleReview } : {}),
			...(notice.planApproval ? { planApproval: notice.planApproval } : {}),
		}
		session.turn.openPrompt(request, notice.requestId, undefined, host ? true : undefined)
		this.emit({ kind: 'permission', request })
	}
	/**
	 * The person's answer to a question card. It reaches the engine before the card goes away, so an
	 * answer that did not get through leaves the card up to be sent again.
	 */
	async answerQuestion(sessionId: string, requestId: string, response: unknown): Promise<void> {
		const session = this.session(sessionId)
		this.assertPalAdmission(session.view.palId, true)
		const answer = readQuestionResponse(response)
		const question = session.permissions.get(requestId)
		if (
			question?.kind !== 'question' ||
			(!session.running && !question.host && !outlivesTurn(question.request))
		)
			throw new ExpectedHostAnswer('This question is no longer open.')
		const plan = session.projection.permissions.find(({ id }) => id === requestId)?.planApproval
		const finishAnswer = session.turn.beginAnswer(requestId)
		try {
			const result = (await session.client.request(
				ANSWER_QUESTION_METHOD,
				{
					sessionId: session.runtimeSessionId,
					requestId: question.wireId,
					answer:
						answer.kind === 'answer'
							? {
									kind: 'answer',
									selectedOptionIds: [],
									answers: answer.answers,
									...(answer.plan !== undefined && plan?.editable ? { plan: answer.plan } : {}),
								}
							: answer,
				},
				8_000,
			)) as { permissionMode?: unknown } | undefined
			const mode = result?.permissionMode
			if (isPlanApprovalMode(mode) && plan?.modes.some((row) => row.mode === mode)) {
				session.draftSettings = {
					...session.draftSettings,
					options: { ...session.draftSettings?.options, permissionMode: mode },
				}
				session.turn.setQueuedPermissionMode(mode)
				this.persistDesktop()
				this.state(session)
			}
			if (session.turn.settlePrompt(requestId, 'answer'))
				this.emit({ kind: 'permission-cleared', sessionId, requestId })
		} finally {
			finishAnswer()
		}
		this.archiveWhenIdle(sessionId)
	}
	/** A request still waiting that offers a folder, as main itself recorded it. */
	folderRequest(sessionId: string, requestId: string): PermissionView | undefined {
		const request = this.conversations.get(sessionId)?.permissions.get(requestId)?.request
		return request?.folderOffer ? request : undefined
	}
	respondPermission(
		sessionId: string,
		requestId: string,
		response: PermissionResponse,
		/** False for an answer that no person gave. */
		byHand = true,
	): void {
		const session = this.session(sessionId)
		this.assertPalAdmission(session.view.palId, true)
		const answer = readPermissionResponse(response)
		// A question has its own answer; a yes or a no from a card, the pill or a mode change
		// is never an answer to it.
		const pending = session.permissions.get(requestId)
		if (pending?.kind === 'question')
			throw new ExpectedHostAnswer('This is a question; answer it with its own card.')
		if (!pending || (!session.running && !outlivesTurn(pending.request)))
			throw new ExpectedHostAnswer('This approval is no longer pending.')
		// Read before the card settles: what is kept is what main was asked, never what a window sends.
		const offer =
			answer.outcome === 'approve' && answer.remember ? allowOffer(pending.request) : undefined
		// Saved before the card settles: a list that cannot be written leaves the card to be answered.
		const always =
			answer.outcome !== 'reject' && answer.always && this.options.allowedApps
				? pending.request.alwaysAllow
				: undefined
		if (always) {
			try {
				this.options.allowedApps?.add(always.apps, always)
			} catch (error) {
				throw new ChoiceNotSaved(
					error instanceof Error ? error.message : 'Namzu could not save this.',
				)
			}
		}
		const sites =
			answer.outcome !== 'reject' && answer.always ? pending.request.alwaysSites : undefined
		if (sites) {
			try {
				this.options.allowedSites?.add(sites)
			} catch (error) {
				throw new ChoiceNotSaved(
					error instanceof Error ? error.message : 'Namzu could not save this.',
				)
			}
		}
		session.turn.settlePrompt(requestId, 'answer')
		const {
			wireId,
			browserApp,
			request: { appRequest },
		} = pending
		// The press that answered this card is not use of the computer. The engine is told before it
		// reads the answer; one that does not know the method counts the press, as before.
		if (byHand && session.computerSession && answer.outcome !== 'reject')
			void session.client
				.request('namzu/computer/answered', { sessionId: session.runtimeSessionId }, 2_000)
				.catch(() => {})
		// The person's yes to the engine's browser question is also their yes to the application here,
		// so Desktop's own card is not drawn for it as well.
		if (browserApp !== undefined && answer.outcome !== 'reject') {
			// What is kept for every conversation is not also held by this one, so that removing it in
			// Settings takes it back here too.
			if (!always) this.grantsFor(sessionId).grant([browserApp], { browser: true })
			else this.grantsFor(sessionId).markUsed(browserApp)
			this.announceComputerApps(sessionId)
		}
		if (appRequest) {
			// The yes of a whole conversation is Namzu's to keep; the engine is told one plain yes,
			// so its own "approve all" is never set by a question about an application.
			if (always) {
				for (const app of appRequest.apps) this.grantsFor(sessionId).markUsed(app)
				this.announceComputerApps(sessionId)
			} else if (answer.outcome === 'approve_all') {
				this.grantsFor(sessionId).grant(appRequest.apps, {
					...(appRequest.browser ? { browser: true } : {}),
					...(appRequest.look ? { look: true } : {}),
				})
				this.announceComputerApps(sessionId)
			}
			// The card named an application, not the screen: the engine is not told it may look
			// at anything else.
			const firstLook = pending.request.calls.some((call) => call.firstLook)
			session.client.answer(
				wireId,
				answer.outcome === 'reject'
					? {
							outcome: 'reject',
							feedback:
								answer.feedback ??
								(appRequest.browser
									? `The person said not now to clicking and typing in ${appRequest.apps.join(' and ')} for this action.`
									: `The person did not allow Namzu to ${appRequest.look ? 'see or ' : ''}use ${appRequest.apps.join(' and ')} in this conversation.`),
							declined: answer.note ? { note: answer.note } : {},
						}
					: { outcome: 'approve', ...(firstLook ? { screenOnce: true } : {}) },
			)
			this.emit({ kind: 'permission-cleared', sessionId, requestId })
			this.archiveWhenIdle(sessionId)
			return
		}
		// A No from the window is the person's, so the agent records the call as
		// declined by them; the refusals this host makes itself do not say so.
		const deliver = () =>
			session.client.answer(
				wireId,
				answer.outcome === 'reject'
					? {
							outcome: 'reject',
							...(answer.feedback ? { feedback: answer.feedback } : {}),
							declined: answer.note ? { note: answer.note } : {},
						}
					: // Never `approve_all`: the engine's blanket yes is not this application's to give.
						{
							outcome: 'approve',
							// Only a card that said the screen is looked at gives a yes to looking from now
							// on. Read from the card as it was shown: what is allowed may have changed since.
							...(!pending.request.sharesScreen &&
							pending.request.calls.some((call) => call.name === 'computer_use')
								? { screenOnce: true }
								: {}),
						},
			)
		if (
			offer?.kind === 'held' &&
			!session.view.palId &&
			session.client.supportsConversationAllows()
		)
			this.keepConversationAllows(session, offer.allows, deliver)
		else deliver()
		this.emit({ kind: 'permission-cleared', sessionId, requestId })
		this.archiveWhenIdle(sessionId)
	}
	private onFrame(project: Project, frame: Record<string, unknown>): void {
		if (frame.method === 'namzu/tasks/update' && project.client.supportsTasks()) {
			const params = readTaskUpdate(frame.params)
			if (!params) {
				try {
					this.diagnostics?.record('cli_notice', {
						operation: 'namzu/tasks/update',
						error: new Error('Invalid task update.'),
					})
				} catch {
					/* An invalid notification and its diagnostics grant no UI ownership. */
				}
				return
			}
			const session = params ? this.runtimeSession(project, params.sessionId) : undefined
			if (
				session?.running &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				params
			) {
				session.taskRevision = (session.taskRevision ?? 0) + 1
				this.emit({
					kind: 'task',
					sessionId: session.view.id,
					task: params.task,
					...(params.deleted ? { deleted: true } : {}),
				})
			}
		} else if (frame.method === USAGE_NOTIFICATION) {
			// How full a conversation is. A notice that does not read, or names a conversation this
			// connection does not own, is dropped; a Pal's conversation has no ring to feed.
			const notice = readUsageNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (
				notice &&
				session &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu')
			) {
				// What a finished turn used goes to the project's usage record, not to the ring.
				const { turnTokens, ...shown } = notice
				if (turnTokens)
					this.options.environment?.turnTokens(project.view.id, session.view.id, turnTokens)
				this.emit({ ...shown, kind: 'usage', sessionId: session.view.id })
			}
		} else if (frame.method === ACTIVITY_NOTIFICATION) {
			const params = frame.params as
				| { sessionId?: unknown; phase?: unknown; line?: unknown }
				| undefined
			const phase = params?.phase
			const session =
				typeof params?.sessionId === 'string'
					? this.runtimeSession(project, params.sessionId)
					: undefined
			// A changed setting that waits for this conversation's background work to end.
			if (session && phase === 'settings-waiting')
				this.emit({ kind: 'settings-waiting', sessionId: session.view.id })
			if (
				session?.running &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				(phase === 'model' ||
					phase === 'computer-start' ||
					phase === 'computer-paused' ||
					phase === 'preparing' ||
					phase === 'tool-input' ||
					phase === 'attempt-dropped')
			)
				this.emit({
					kind: 'activity',
					sessionId: session.view.id,
					phase,
					at: Date.now(),
					// Words from the engine, shown as written: plain text, one short line, no control characters.
					...(phase === 'computer-paused' && typeof params?.line === 'string'
						? { line: pausedLineText(params.line) }
						: {}),
				})
		} else if (frame.method === SIDE_CHAT_ACTIVITY_NOTIFICATION) {
			const params = frame.params as
				| { sessionId?: unknown; requestId?: unknown; text?: unknown }
				| undefined
			const session =
				typeof params?.sessionId === 'string'
					? this.runtimeSession(project, params.sessionId)
					: undefined
			if (session && typeof params?.requestId === 'string' && typeof params.text === 'string')
				this.emit({
					kind: 'side-chat-activity',
					sessionId: session.view.id,
					requestId: params.requestId,
					text: params.text.slice(0, 120),
				})
		} else if (frame.method === 'namzu/session/turn-notice') {
			const notice = readEngineTurnNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (!notice || !session) return
			const sessionId = session.view.id
			if (notice.kind === 'input-delivered') {
				for (const receipt of session.turn.liveInputs.values())
					if (
						receipt.status !== 'delivered' &&
						receipt.scopeId === notice.scopeId &&
						notice.inputIds.includes(receipt.id)
					)
						this.liveInputDelivered(session, receipt, true)
				return
			}
			this.emit(
				notice.kind === 'saving'
					? { kind: 'saving', sessionId, saving: notice.saving }
					: notice.kind === 'context-cut'
						? { kind: 'context-cut', sessionId, lines: notice.lines }
						: {
								kind: 'model-refusal',
								sessionId,
								...(notice.kind === 'refusal' ? { step: notice.step } : {}),
								...(notice.turnId ? { turnId: notice.turnId } : {}),
							},
			)
		} else if (frame.method === TOOL_SERVERS_NOTIFICATION) {
			const notice = readToolServersNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (notice && session)
				this.emit({ kind: 'tool-servers', sessionId: session.view.id, missing: notice.missing })
		} else if (frame.method === COMPUTER_BACKEND_NOTIFICATION) {
			const on = readComputerBackend(frame.params)
			const session = on ? this.runtimeSession(project, on.sessionId) : undefined
			if (on && session && (!session.view.harness || session.view.harness === 'namzu'))
				this.emit({
					kind: 'computer-backend',
					sessionId: session.view.id,
					backend: { ...on, sessionId: session.view.id },
				})
		} else if (frame.method === COMPUTER_ICON_PREVIEW) {
			const id = frame.id
			if (typeof id !== 'string' && typeof id !== 'number') return
			const pointer = readComputerPointer(frame.params)
			const session = pointer && this.runtimeSession(project, pointer.sessionId)
			const current = () =>
				session?.running &&
				session.computerSession &&
				!session.computerClosing &&
				!session.turn.stopRequested &&
				session.view.projectId === project.view.id &&
				session.client === project.client &&
				!session.needsLoad &&
				(!session.computerFullAccess || this.options.screenTaskFullAccess?.() === true) &&
				this.options.environment?.computerAllowed(project.view.id) !== false
			const preview = this.options.previewApplicationIcon
			const client = project.client
			if (!preview || !session || pointer?.point.kind !== 'move' || !current()) {
				client.answer(id, { painted: false })
				return
			}
			const { x, y } = pointer.point
			void preview(session.view.id, { x, y }).then(
				(painted) => client.answer(id, { painted: painted === true && current() === true }),
				() => client.answer(id, { painted: false }),
			)
		} else if (frame.method === COMPUTER_POINTER_NOTIFICATION) {
			const pointer = readComputerPointer(frame.params)
			const session = pointer && this.runtimeSession(project, pointer.sessionId)
			if (pointer && session?.running && this.isComputerSession(session.view.id))
				this.emit({ kind: 'computer-pointer', sessionId: session.view.id, point: pointer.point })
		} else if (frame.method === COMPUTER_STEP_NOTIFICATION) {
			// One step in words. One that does not read, or names a conversation this connection does
			// not own, is dropped.
			const step = readComputerStep(frame.params)
			const session = step ? this.runtimeSession(project, step.sessionId) : undefined
			if (step && session && (!session.view.harness || session.view.harness === 'namzu'))
				this.emit({
					kind: 'computer-step',
					sessionId: session.view.id,
					step: { ...step, sessionId: session.view.id },
				})
		} else if (frame.method === COMPUTER_FRAME_NOTIFICATION) {
			// What the model saw after a computer action, small. One that does not read, or names a
			// conversation this connection does not own, is dropped.
			const seen = readComputerFrame(frame.params)
			const session = seen ? this.runtimeSession(project, seen.sessionId) : undefined
			if (seen && session && (!session.view.harness || session.view.harness === 'namzu')) {
				this.emit({
					kind: 'computer-frame',
					sessionId: session.view.id,
					frame: { ...seen, sessionId: session.view.id },
				})
				this.computerTurns.add(session.view.id)
				if (seen.app && this.grantsFor(session.view.id).markUsed(seen.app))
					this.announceComputerApps(session.view.id)
			}
		} else if (frame.method === LIMITS_NOTIFICATION) {
			// What the providers say about the account. A notice that does not read is dropped.
			const limits = readLimitsNotice(frame.params)
			if (limits) this.emit({ kind: 'limits', limits })
		} else if (frame.method === OP_PROGRESS_NOTIFICATION) {
			// Which phase a marketplace or plugin step the person started is in. One that does not read is dropped.
			const progress = readOpProgress(frame.params)
			if (progress) this.emit({ kind: 'op-progress', ...progress })
		} else if (frame.method === WORKFLOW_ENDED_NOTIFICATION) {
			// A run ended. An idle conversation gets the turn that reports it, with no message of the
			// person's; a busy one is told with its next turn and the engine says this again then.
			const notice = readWorkflowEnded(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (
				notice &&
				session &&
				project.client.supportsWorkflows() &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				!this.closing
			) {
				if (!session.running && !session.admitting && !session.queue.some(willRun))
					this.startWorkflowWake(session, notice.runId)
				else {
					// A run that ends in the tail of a turn is announced before that turn's reply
					// reaches here: the person's own queued messages go first, then the report.
					const held = this.workflowEndedWhileBusy.get(session.view.id) ?? new Set<string>()
					held.add(notice.runId)
					this.workflowEndedWhileBusy.set(session.view.id, held)
				}
			}
		} else if (frame.method === WORKTREE_REQUESTED_NOTIFICATION) {
			// The running reply asked for a worktree: made once this app has settled that reply.
			const notice = readWorktreeRequested(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (
				session?.running &&
				!session.computerSession &&
				!session.view.overview &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu')
			)
				session.worktreeRequested = true
		} else if (frame.method === JOBS_CUT_NOTIFICATION) {
			// Commands cut off when the conversation was last closed: a line, and no reply.
			const notice = readJobsCut(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			// Said again at each opening until the model has been told: written only once.
			if (
				notice &&
				session &&
				!this.closing &&
				!this.threadLines()
					.of(session.view.id)
					.some((news) => news.event === 'cut' && news.title === notice.news.title)
			)
				this.writeThreadLines(session, [notice.news])
		} else if (frame.method === WORK_ENDED_NOTIFICATION) {
			// Background commands ended with no turn reading. An idle conversation gets the turn that
			// says which finished, with no message of the person's; a busy one is told again when its
			// turn ends, and the end of that turn starts it.
			const notice = readWorkEnded(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (
				notice &&
				session &&
				project.client.supportsWorkflows() &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				!this.closing
			) {
				if (notice.news) this.threadNewsArrived(session, notice.news)
				else if (!session.running && !session.admitting && !session.queue.some(willRun))
					this.startWorkWake(session)
				else this.workEndedWhileBusy.add(session.view.id)
			}
		} else if (frame.method === PULL_REQUEST_LINK_NOTIFICATION) {
			// A reply made or changed a pull request and its conversation's log now links it.
			const { sessionId, url } = (frame.params ?? {}) as { sessionId?: unknown; url?: unknown }
			const session =
				typeof sessionId === 'string' ? this.runtimeSession(project, sessionId) : undefined
			if (session && typeof url === 'string') this.options.pullRequests?.link(session.view.id, url)
		} else if (frame.method === TITLE_NOTIFICATION) {
			// The name the model gave a conversation. It replaces the words of the first message only
			// while the title is still those words: a name the person typed is never overwritten.
			const notice = readTitleNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (
				notice &&
				session &&
				!session.view.palId &&
				(!session.view.harness || session.view.harness === 'namzu') &&
				session.promptTitle !== undefined &&
				session.view.title === session.promptTitle
			) {
				session.view.title = notice.title
				session.generatedTitle = notice.title
				session.promptTitle = undefined
				this.commitConversationView(session, project)
			}
		} else if (frame.method === PREFERENCE_NOTIFICATION) {
			// The person said yes on a card to a change of one of the app's own preferences. Only the
			// listed keys with a value that reads are applied; anything else is dropped.
			const patch = readPreferenceRequest(frame.params)
			if (patch) {
				try {
					this.options.applyPreferences?.(patch)
				} catch (error) {
					this.diagnostics?.record('ipc_failed', { operation: 'agentPreference', error })
				}
			}
		} else if (frame.method === OUTCOME_NOTIFICATION) {
			// What a finished turn changed and what checked it. A notice that does not read, or names a
			// conversation this connection does not own, is dropped.
			const notice = readOutcomeNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (notice && session && (!session.view.harness || session.view.harness === 'namzu'))
				this.emit({ ...notice, kind: 'outcome', sessionId: session.view.id })
		} else if (frame.method === TURN_CHOICE_NOTIFICATION) {
			// The model and effort a turn was asked with, for the line where they change.
			const notice = readTurnChoiceNotice(frame.params)
			const session = notice ? this.runtimeSession(project, notice.sessionId) : undefined
			if (notice && session && (!session.view.harness || session.view.harness === 'namzu'))
				this.emit({ ...notice, kind: 'turn-choice', sessionId: session.view.id })
		} else if (frame.method === '$/cancel_request') {
			// The engine took an approval request back: the person wrote a message instead of
			// answering it, or the turn stopped. The card comes down; an answer given in the same
			// moment is refused as no longer pending.
			const wireId = (frame.params as { requestId?: unknown } | undefined)?.requestId
			if (typeof wireId === 'string' || typeof wireId === 'number') {
				for (const session of this.conversations.values()) {
					if (session.view.projectId !== project.view.id) continue
					for (const [id, held] of session.permissions) {
						if (held.kind === 'question' || held.wireId !== wireId) continue
						session.turn.settlePrompt(id, session.turn.phase === 'stopping' ? 'stop' : 'message')
						this.emit({ kind: 'permission-cleared', sessionId: session.view.id, requestId: id })
						this.archiveWhenIdle(session.view.id)
					}
				}
			}
		} else if (frame.method === QUESTION_NOTIFICATION) {
			this.openQuestion(project, frame.params)
		} else if (frame.method === QUESTION_CLOSED_NOTIFICATION) {
			const closed = readQuestionClosedNotice(frame.params)
			const session = closed ? this.runtimeSession(project, closed.sessionId) : undefined
			if (closed && session) {
				for (const [id, question] of session.permissions) {
					if (question.kind !== 'question' || question.wireId !== closed.requestId) continue
					if (session.turn.settlePrompt(id, session.turn.phase === 'stopping' ? 'stop' : 'message'))
						this.emit({ kind: 'permission-cleared', sessionId: session.view.id, requestId: id })
					this.archiveWhenIdle(session.view.id)
				}
			}
		} else if (frame.method === 'session/update') {
			const params = frame.params as AcpSessionUpdateNotification
			const session = this.runtimeSession(project, params?.sessionId)
			if (session?.view.projectId === project.view.id && session.running) {
				// Anything it says of this reply shows that it holds the message.
				if (session.starting?.sent) this.started(session, session.starting)
				let streamed = params.update
				const unasked =
					streamed?.kind === 'turn_ended' &&
					this.stoppedWithoutAsking(session, streamed.stopReason, streamed.reason)
				if (unasked && streamed?.kind === 'turn_ended') {
					this.recordUnaskedStop(streamed.stopReason, streamed.reason)
					streamed = { ...streamed, stopReason: 'error', reason: 'stopped_by_engine' }
				}
				// Anything the reply says or does means its turn began, and the edit with it.
				if (
					session.replacing &&
					(streamed?.kind === 'agent_message_chunk' ||
						streamed?.kind === 'agent_message' ||
						streamed?.kind === 'agent_thought' ||
						streamed?.kind === 'agent_thought_chunk' ||
						streamed?.kind === 'tool_call')
				)
					this.showReplaced(session, session.replacing)
				this.emit({
					kind: 'update',
					projectId: project.view.id,
					sessionId: session.view.id,
					update: streamed ? withPlainProgress(streamed) : streamed,
					// A call that ended badly after the person asked to stop was stopped, not a failure.
					...(streamed?.kind === 'tool_call' &&
					streamed.status === 'failed' &&
					session.turn.stopRequested
						? { stopAsked: true as const }
						: {}),
				})
				if (unasked && !session.projection.error) this.state(session, STOPPED_BY_ITSELF_TEXT)
				if (
					session.turn.liveInputs.size &&
					[...session.turn.liveInputs.values()].some((item) => item.status === 'pending') &&
					((session.liveInputReadOnNextUpdate &&
						(params.update?.kind === 'agent_message_chunk' ||
							params.update?.kind === 'agent_thought_chunk')) ||
						(params.update?.kind === 'tool_call' && params.update.status !== 'pending') ||
						params.update?.kind === 'turn_ended')
				) {
					// A thought may still be the ended reply's: keep reading until the text.
					if (params.update?.kind !== 'agent_thought_chunk')
						session.liveInputReadOnNextUpdate = false
					void this.refreshLiveInputs(session).catch(() => {})
				}
				if (
					(params.update?.kind === 'tool_call' && params.update.status !== 'pending') ||
					params.update?.kind === 'turn_ended'
				)
					this.trackBackgroundWork(session.view.id)
			}
		} else if (frame.method === DESKTOP_SHELL_TAB_READ_METHOD) {
			this.serveShellTab(project, frame)
		} else if (
			frame.method === DESKTOP_SECRET_ASK_METHOD ||
			frame.method === DESKTOP_SECRET_CANCEL_METHOD
		) {
			this.serveSecret(project, frame)
		} else if (frame.method === DESKTOP_APP_ACT_METHOD) {
			this.serveAppAction(project, frame)
		} else if (isAgentPaneRequest(frame.method)) {
			this.servePane(project, frame)
		} else if (
			frame.method === 'session/request_permission' &&
			(typeof frame.id === 'string' || typeof frame.id === 'number')
		) {
			const params = frame.params as AcpRequestPermissionParams
			const session = this.runtimeSession(project, params?.sessionId)
			const asker = readPermissionAsker(params?.teammate)
			if (
				!session ||
				session.view.projectId !== project.view.id ||
				// A thread asks whenever it needs to, whether or not the chat is replying.
				(!session.running &&
					!((asker?.detached || params.outsideTurn === true) && !this.closing)) ||
				(session.view.palId &&
					(this.changingPals.has(session.view.palId) ||
						this.operatorComputers.has(session.view.palId))) ||
				!Array.isArray(params.toolCalls)
			) {
				// Nobody was asked, so the model is not told anyone refused.
				project.client.answer(frame.id, {
					outcome: 'reject',
					feedback: NOT_SHOWN_FEEDBACK,
				})
				return
			}
			const calls = readPermissionCalls(params.toolCalls)
			// Actions in an application this conversation allowed run without a card; an
			// application nobody allowed yet is asked about once, in place of its first action.
			// The engine's browser question, for a browser the person already said yes to on the card
			// that asked for it, is answered by that yes. Any other browser question is asked.
			// A project whose computer is turned off refuses every action on it, with a reason the model can read.
			if (
				this.options.environment?.computerAllowed(project.view.id) === false &&
				calls.some(
					(call) =>
						call.name === 'computer_use' ||
						call.name === 'screen_moment' ||
						call.name === 'browser_window',
				)
			) {
				project.client.answer(frame.id, {
					outcome: 'reject',
					feedback:
						'Access to the computer is turned off for this project. Ask the person to turn it on in Project settings, Environment.',
				})
				return
			}
			if (session.computerSession && session.computerFullAccess) {
				const allowed =
					!session.computerClosing &&
					!session.needsLoad &&
					this.options.screenTaskFullAccess?.() === true &&
					this.options.environment?.computerAllowed(project.view.id) !== false &&
					calls.length === params.toolCalls.length &&
					this.grantsFor(session.view.id).coversFullAccess(calls)
				// A step that sends, deletes or pays gets the ordinary card, below.
				if (!allowed || !(asksUnderFullAccess(calls) || markedToAsk(calls))) {
					project.client.answer(
						frame.id,
						allowed
							? { outcome: 'approve' }
							: {
									outcome: 'reject',
									feedback: FULL_ACCESS_NOT_COVERED,
								},
					)
					return
				}
			}
			// A conversation in Full access never asks: what the grant covers is answered, and the
			// rest refused, without a card.
			if (calls.length > 0 && calls.every((call) => call.fullAccess === true)) {
				const covered =
					calls.length === params.toolCalls.length &&
					this.grantsFor(session.view.id).coversFullAccess(calls)
				project.client.answer(
					frame.id,
					covered
						? // Full access answered, not the person: nothing of it is kept.
							{ outcome: 'approve', screenOnce: true }
						: {
								outcome: 'reject',
								feedback: FULL_ACCESS_NOT_COVERED,
							},
				)
				return
			}
			// A request that only asks to read or act on pages of sites nobody listed: one the person
			// chose "Always allow" for is answered by that choice.
			const sites =
				this.options.allowedSites &&
				!session.view.palId &&
				calls.length > 0 &&
				calls.length === params.toolCalls.length &&
				calls.every(
					(call) =>
						(call.name === 'browser' || call.name === 'browser_act') && call.site !== undefined,
				)
					? [...new Set(calls.map((call) => call.site as string))]
					: undefined
			if (sites?.every((site) => this.options.allowedSites?.has(site))) {
				project.client.answer(frame.id, { outcome: 'approve' })
				return
			}
			const browserApp =
				calls.length === 1 && calls[0]?.name === 'browser_window' ? calls[0] : undefined
			if (browserApp) {
				const input = browserApp.input
				const app =
					typeof input === 'object' && input !== null && !Array.isArray(input)
						? (input as Record<string, unknown>).app
						: undefined
				// A yes of this conversation does not answer for one window; "Always allow", which
				// was said for every window of the browser, does.
				if (
					typeof app === 'string' &&
					(this.grantsFor(session.view.id).browserAlways(app) ||
						(!(typeof input === 'object' && input !== null && 'windowId' in input) &&
							this.grantsFor(session.view.id).browserAllowed(app)))
				) {
					// Listed with the conversation, so it can be taken back from there.
					if (this.grantsFor(session.view.id).markUsed(app))
						this.announceComputerApps(session.view.id)
					project.client.answer(frame.id, { outcome: 'approve' })
					return
				}
			}
			const decision = this.grantsFor(session.view.id).decide(calls)
			if (decision.kind === 'allow') {
				for (const call of calls) {
					for (const app of call.computer?.apps ?? [call.computer?.app]) {
						if (app && this.grantsFor(session.view.id).markUsed(app))
							this.announceComputerApps(session.view.id)
					}
				}
				project.client.answer(frame.id, {
					outcome: 'approve',
					...(calls.some((call) => call.firstLook) ? { screenOnce: true } : {}),
				})
				return
			}
			const always =
				this.options.allowedApps && !session.view.palId
					? this.alwaysOffer(session.view.id, decision, browserApp)
					: undefined
			const id = randomUUID()
			const folders = this.options.extraFolders?.(project.view.path) ?? []
			// Only an engine that takes a project's folders can be given one from the card.
			const outside = calls.flatMap((call) => call.outsidePaths ?? [])
			const offered =
				outside.length > 0 &&
				!session.view.palId &&
				!project.view.isChat &&
				project.client.supportsProjectFolders()
					? this.options.folderOffer?.(project.view.id, outside)
					: undefined
			const request: PermissionView = {
				id,
				sessionId: session.view.id,
				projectId: project.view.id,
				calls,
				...(asker ? { asker } : {}),
				...(params.outsideTurn === true ? { outsideTurn: true as const } : {}),
				...(folders.length > 0 ? { folders } : {}),
				...(offered ? { folderOffer: { path: offered } } : {}),
				...(decision.kind !== 'ask-app' && this.grantsFor(session.view.id).sharesScreen(calls)
					? { sharesScreen: true as const }
					: {}),
				...(always ? { alwaysAllow: always } : {}),
				// The card names one site, so "Always allow" is offered for one only.
				...(sites?.length === 1 ? { alwaysSites: sites } : {}),
				...(decision.kind === 'ask-app'
					? {
							appRequest: {
								apps: decision.apps,
								...(decision.browser ? { browser: true as const } : {}),
								...(decision.look ? { look: true as const } : {}),
							},
						}
					: {}),
			}
			const browserInput = browserApp?.input as { app?: unknown } | undefined
			session.turn.openPrompt(
				request,
				frame.id,
				decision.kind !== 'ask-app' && typeof browserInput?.app === 'string'
					? browserInput.app
					: undefined,
			)
			this.emit({ kind: 'permission', request })
			const driving = calls.some(
				(call) =>
					call.name === 'computer_use' ||
					call.name === 'screen_moment' ||
					call.name === 'browser_window',
			)
			if (driving) this.computerTurns.add(session.view.id)
			// Anything the pill cannot answer, asked while the agent is driving the computer, needs
			// the main window; the application it drives may cover it. An ordinary approval in a
			// turn that never touched the computer leaves the window where it is.
			if (
				!session.computerSession &&
				this.computerTurns.has(session.view.id) &&
				!calls.every(
					(call) =>
						call.name === 'computer_use' ||
						call.name === 'screen_moment' ||
						call.name === 'browser_window',
				)
			)
				this.options.needsMainWindow?.('approval', session.view.id)
		} else if (
			frame.id !== undefined &&
			(typeof frame.id === 'string' || typeof frame.id === 'number')
		) {
			project.client.answer(frame.id, { outcome: 'reject' })
		}
	}
	/**
	 * What a card about applications may keep for every conversation. It always includes seeing the
	 * application: a new conversation holds no yes to seeing the screen, and would ask again before
	 * its first look. The card about one browser window offers the whole browser, and says so. The
	 * screen as a whole is never offered.
	 */
	private alwaysOffer(
		sessionId: string,
		decision: ComputerDecision,
		browser: { input?: unknown } | undefined,
	): PermissionView['alwaysAllow'] {
		if (decision.kind === 'ask-app')
			return decision.apps.includes(WHOLE_SCREEN)
				? undefined
				: {
						apps: decision.apps,
						...(decision.browser ? { browser: true as const } : {}),
						look: true,
					}
		const input = browser?.input as { app?: unknown } | undefined
		const app = typeof input?.app === 'string' ? input.app.trim() : ''
		return app && !this.grantsFor(sessionId).own(app)
			? { apps: [app], browser: true, look: true }
			: undefined
	}
	/** Explicit read-only Activity refresh; active runs retain their ordered event stream. */
	async refreshTasks(sessionId: string): Promise<void> {
		// A pane can still show a conversation the person is removing, one of many archived at once
		// among them. There is no list left to read, and nothing to tell them about it.
		if (
			this.removedConversations.has(sessionId) ||
			this.archivingConversations.has(sessionId) ||
			this.pendingConversationRemovals.has(sessionId)
		)
			return
		const session = this.session(sessionId)
		if (session.running || session.admitting || this.changingPlugins.has(sessionId)) return
		await this.readTasksSnapshot(session, true)
	}
	/**
	 * Conversations the person started a development server in from the Browser pane. One nothing
	 * was ever sent in then has a job of its own, which is watched, listed and stopped like any.
	 */
	private readonly devServerConversations = new Set<string>()
	/**
	 * Each conversation's servers as last told, null where it had none to show: what a sleeping
	 * engine's are shown from.
	 */
	private readonly devServerViews = new Map<string, DevServersView | null>()
	/** Which servers were stopped because nobody looked, and since when each conversation has not. */
	private readonly serverRest = new ServerRest()
	private restingServers = false
	/** The workflow runs of each conversation at its last read, for while its engine sleeps. */
	private readonly workflowReadings = new WeakMap<Conversation, unknown[]>()
	async jobs(sessionId: string): Promise<unknown> {
		const session = this.session(sessionId)
		if (
			session.projection.messages.length === 0 &&
			!session.running &&
			!this.devServerConversations.has(session.view.id)
		)
			return []
		// Read every few seconds while the list is on screen: no reason to start a sleeping engine.
		// Only workflow runs are saved: a command and its output go with the engine that ran it.
		if (session.client.isSleeping?.()) return this.workflowReadings.get(session) ?? []
		const rows = jobRows(
			await session.client.request('namzu/jobs/list', {
				sessionId: session.runtimeSessionId,
			}),
		)
		if (!session.client.supportsWorkflows()) return rows
		// A workflow run is background work too: it is listed with the jobs and clears with them.
		const runs = await session.client
			.request('namzu/workflows/list', { sessionId: session.runtimeSessionId })
			.catch(() => undefined)
		const workflows = workflowJobRows(runs)
		this.workflowReadings.set(session, workflows)
		return [...rows, ...workflows]
	}
	/**
	 * Where a conversation's window goes, from the engine that serves it. Null when the engine has
	 * not counted yet or cannot say; the ring still shows the total from the usage notices.
	 */
	async contextUsage(sessionId: string, detail?: unknown): Promise<ContextReport | null> {
		await this.firstRead(sessionId)
		const session = this.session(sessionId)
		if (!session.client.supportsContextPanel()) return null
		if (session.view.palId || (session.view.harness && session.view.harness !== 'namzu'))
			return null
		if (detail !== undefined && detail !== 'summary' && detail !== 'full')
			throw new Error('Invalid context request.')
		// After a restart a conversation is shown before the engine holds it again; its old engine id is not
		// known to this connection, so it is attached first, as every other read of a conversation does.
		if (session.needsLoad)
			await this.reattach(session).catch((error) => {
				throw goneRowRead(session, error)
			})
		const client = session.client
		const runtimeSessionId = session.runtimeSessionId
		const result = await client.request(
			CONTEXT_REQUEST,
			{ sessionId: runtimeSessionId, detail: detail ?? 'summary' },
			8_000,
		)
		if (this.session(sessionId) !== session || session.runtimeSessionId !== runtimeSessionId)
			return null
		return readContextReport(result)
	}
	/**
	 * Keeps the size this conversation's model is summarised at and returns the new report. Null
	 * when the conversation changed under the request. The engine refuses, in words the panel can
	 * show, when it could not write the pick.
	 */
	async setAutoCompact(
		sessionId: string,
		provider: unknown,
		model: unknown,
		value: unknown,
	): Promise<ContextReport | null> {
		const session = this.session(sessionId)
		if (
			!session.client.supportsAutoCompactSize() ||
			session.view.palId ||
			(session.view.harness && session.view.harness !== 'namzu')
		)
			throw new Error('This conversation has no summary size to pick.')
		if (
			typeof provider !== 'string' ||
			provider.length === 0 ||
			typeof model !== 'string' ||
			model.length === 0 ||
			(value !== 'auto' && !(typeof value === 'number' && Number.isSafeInteger(value)))
		)
			throw new Error('Invalid summary size request.')
		if (session.needsLoad) await this.reattach(session)
		const client = session.client
		const runtimeSessionId = session.runtimeSessionId
		const result = await client.request(
			SET_AUTO_COMPACT_REQUEST,
			{ sessionId: runtimeSessionId, provider, model, value },
			8_000,
		)
		// Not waited for: the answer to the person is this conversation's.
		void this.redrawRings(session)
		if (this.session(sessionId) !== session || session.runtimeSessionId !== runtimeSessionId)
			return null
		return readContextReport(result)
	}
	/**
	 * A size is kept for a model, so it holds in every conversation of that model, in whichever
	 * project: the window of each other ring is read again. One not attached to its engine, or
	 * whose engine sleeps, reads it when it is opened.
	 */
	private async redrawRings(picked: Conversation): Promise<void> {
		for (const session of [...this.conversations.values()]) {
			const { client, runtimeSessionId } = session
			if (
				session === picked ||
				session.needsLoad ||
				session.view.palId ||
				(session.view.harness && session.view.harness !== 'namzu') ||
				session.projection.usage?.contextWindowTokens === undefined ||
				!client.supportsContextPanel() ||
				client.isSleeping?.()
			)
				continue
			const report = await client
				.request(CONTEXT_REQUEST, { sessionId: runtimeSessionId, detail: 'summary' }, 8_000)
				.then(readContextReport)
				.catch(() => null)
			const usage = session.projection.usage
			if (
				!report ||
				!usage ||
				report.windowTokens === usage.contextWindowTokens ||
				this.conversations.get(session.view.id) !== session ||
				session.runtimeSessionId !== runtimeSessionId
			)
				continue
			// A notice is the whole picture, so what the ring already holds is said with it.
			this.emit({
				kind: 'usage',
				sessionId: session.view.id,
				contextWindowTokens: report.windowTokens,
				...(usage.contextTokens === undefined ? {} : { contextTokens: usage.contextTokens }),
				// A count a summary has overtaken is shown as an estimate, however it was measured.
				...(usage.measuredBy
					? { contextMeasuredBy: usage.sizeOutOfDate ? 'estimate' : usage.measuredBy }
					: {}),
				...(usage.cost === undefined ? {} : { cost: usage.cost }),
				...(usage.costDescription === undefined ? {} : { costDescription: usage.costDescription }),
			})
		}
	}
	async agentSupport(sessionId: string): Promise<boolean> {
		await this.firstRead(sessionId)
		return this.offersAgents(sessionId)
	}
	private offersAgents(sessionId: string): boolean {
		const session = this.session(sessionId)
		return (
			!session.view.palId &&
			(!session.view.harness || session.view.harness === 'namzu') &&
			session.client.supportsAgents()
		)
	}
	/** The agents each conversation had at its last read, for while its engine sleeps. */
	private readonly agentReadings = new WeakMap<Conversation, unknown>()
	/**
	 * What draws a conversation's agents reads this every few seconds, so it never wakes a sleeping
	 * engine: what wakes one is something the person does.
	 */
	async listAgents(sessionId: string) {
		// The window polls this: a poll that outlives the quit, or a conversation on an engine that
		// has no agents, is an answer to give and not a fault to log each time.
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (!this.offersAgents(sessionId))
			throw new ExpectedHostAnswer('Delegated work is unavailable.')
		const session = this.session(sessionId)
		if (session.client.isSleeping?.())
			return this.agentReadings.get(session) ?? { live: [], asleep: true as const }
		try {
			const answer = await session.client.request('namzu/agents/list', {
				sessionId: session.runtimeSessionId,
			})
			// Threads are asked about before an engine sleeps; a plain agent at work shows only here.
			const live = (answer as { live?: { running?: unknown; thread?: unknown }[] } | null)?.live
			if (live?.some((row) => row.running === true && row.thread !== true))
				session.client.keepAwake?.()
			this.agentReadings.set(session, answer)
			return answer
		} catch (error) {
			// A chat nobody has written in yet has no journal, so the engine cannot place it in the project
			// and refuses; it has no threads either. Any other conversation's refusal is a real fault.
			if (
				session.hasPrompted === false &&
				session.projection.messages.length === 0 &&
				error instanceof Error &&
				/does not belong to this project/.test(error.message)
			)
				return { live: [] }
			throw error
		}
	}
	async readAgent(sessionId: string, childSessionId: string, cursor?: number) {
		if (!this.offersAgents(sessionId)) throw new Error('Delegated work is unavailable.')
		const session = this.session(sessionId)
		return await session.client.request('namzu/agents/read', {
			sessionId: session.runtimeSessionId,
			childSessionId,
			cursor,
		})
	}
	async stopAgent(sessionId: string, childSessionId: string) {
		if (!this.offersAgents(sessionId)) throw new Error('Delegated work is unavailable.')
		const session = this.session(sessionId)
		// A thread from before a restart has no conversation until the chat is opened in the engine.
		if (childSessionId.startsWith(THREAD_ONLY_PREFIX)) await this.openThreads(session)
		return await session.client.request('namzu/agents/stop', {
			sessionId: session.runtimeSessionId,
			childSessionId,
		})
	}
	private readonly ownThreadMarks = new ThreadMarkStore()
	private marks(): ThreadMarkStore {
		return this.options.threadMarks ?? this.ownThreadMarks
	}
	threadMarks(projectId: unknown): ThreadMarks {
		// The window reads this with its poll, so it can still ask while the app is quitting.
		if (this.closing) throw new ExpectedHostAnswer('Namzu is closing.')
		if (typeof projectId !== 'string' || !this.projects.has(projectId))
			throw new Error('Unknown project.')
		return this.marks().view(projectId)
	}
	markThread(projectId: unknown, name: unknown, change: unknown): ThreadMarks {
		if (typeof projectId !== 'string' || !this.projects.has(projectId))
			throw new Error('Unknown project.')
		if (typeof name !== 'string' || !name || name.length > 200) throw new Error('Unknown thread.')
		const { seen, resolved } = (change ?? {}) as { seen?: unknown; resolved?: unknown }
		return this.marks().mark(projectId, name, {
			...(seen === true ? { seen: true } : {}),
			...(typeof resolved === 'boolean' ? { resolved } : {}),
		})
	}
	/** Pauses or resumes one thread of a project's Overview; the answer says where the thread stands now. */
	async setThreadPaused(sessionId: string, childSessionId: string, paused: boolean) {
		if (!this.offersAgents(sessionId) || !this.session(sessionId).client.agentPause)
			throw new Error('Pausing a thread is unavailable.')
		const session = this.session(sessionId)
		const ask = async () => {
			// A resumed thread runs under the composer's mode: the engine is told it first.
			if (!paused || childSessionId.startsWith(THREAD_ONLY_PREFIX)) await this.openThreads(session)
			return (await session.client.request('namzu/agents/pause', {
				sessionId: session.runtimeSessionId,
				childSessionId,
				paused,
			})) as { changed?: boolean; paused?: boolean }
		}
		const answer = await (paused ? ask() : this.admitThreadWork(session, ask))
		if (answer.changed !== true)
			throw new Error(
				paused
					? 'That thread could not be paused.'
					: 'That thread could not be resumed. The project may be paused.',
			)
		return { paused: answer.paused === true }
	}
	async agentMessageSupport(sessionId: string): Promise<boolean> {
		return (await this.agentSupport(sessionId)) && this.session(sessionId).client.agentMessage
	}
	async sendAgent(sessionId: string, childSessionId: string, message: string) {
		if (!(await this.agentMessageSupport(sessionId)))
			throw new Error('Messaging an agent is unavailable.')
		const session = this.session(sessionId)
		return this.admitThreadWork(session, async () => {
			// A thread may have to start again for this message, and its questions come to this chat.
			await this.openThreads(session)
			return (await session.client.request('namzu/agents/send', {
				sessionId: session.runtimeSessionId,
				childSessionId,
				message,
			})) as { accepted: boolean; kind: 'queued' | 'started' }
		})
	}
	/** Messages and resumes on their way to a thread, by project. */
	private readonly threadAdmissions = new Map<string, number>()
	/** Each such message or resume still under way, numbered so a later one is told from it. */
	private readonly threadSends = new Set<string>()
	private threadSendCount = 0
	/**
	 * A message or a resume may put a thread to work before the next look at the engine. It counts as
	 * one at work from here until the engine has been asked again, so quitting, updating and putting
	 * the project to sleep see it.
	 */
	private async admitThreadWork<T>(session: Conversation, run: () => Promise<T>): Promise<T> {
		if (!session.view.overview) return run()
		const id = session.view.projectId
		let accepted = false
		const send = `${id}:${++this.threadSendCount}`
		this.threadSends.add(send)
		return this.holdThreadWork(id, async () => {
			try {
				const result = await run()
				accepted = true
				return result
			} finally {
				const project = this.projects.get(id)
				// Work the engine took stays counted until it has answered for it: the watch keeps asking
				// a project that has a count.
				if (project)
					await this.readThreadWork(project).catch(() => {
						if (accepted) this.noteThreadWork(id, Math.max(1, this.threadWork.get(id) ?? 0))
					})
			}
		}).finally(() => this.threadSends.delete(send))
	}
	/** One more thread counted as at work in this project while `run` is under way. */
	private async holdThreadWork<T>(id: string, run: () => Promise<T>): Promise<T> {
		this.threadAdmissions.set(id, (this.threadAdmissions.get(id) ?? 0) + 1)
		try {
			return await run()
		} finally {
			const left = (this.threadAdmissions.get(id) ?? 1) - 1
			if (left > 0) this.threadAdmissions.set(id, left)
			else this.threadAdmissions.delete(id)
		}
	}
	async skipWorkflowAgent(
		sessionId: string,
		runId: string,
		index: number,
	): Promise<{ skipped: boolean }> {
		const session = this.session(sessionId)
		if (typeof runId !== 'string' || !/^w[0-9a-z]{8}$/.test(runId))
			throw new Error('Invalid workflow run.')
		if (!Number.isSafeInteger(index) || index < 1) throw new Error('Invalid agent.')
		if (!session.client.supportsWorkflows()) return { skipped: false }
		const reply = (await session.client.request('namzu/workflows/skip', {
			sessionId: session.runtimeSessionId,
			runId,
			index,
		})) as { skipped?: unknown }
		return { skipped: reply?.skipped === true }
	}
	async readJob(sessionId: string, jobId: string): Promise<unknown> {
		const session = this.session(sessionId)
		if (typeof jobId !== 'string' || jobId.length > 400) throw new Error('Invalid job.')
		const result = (await session.client.request('namzu/jobs/read', {
			sessionId: session.runtimeSessionId,
			jobId,
		})) as {
			chunk: string
			droppedBytes: number
		}
		return jobTail(result.chunk, result.droppedBytes)
	}
	/**
	 * Reads, or with `on` writes, a conversation's "Auto-verify changes". Undefined where there is
	 * no such choice: a Pal, another harness, or a host that predates it.
	 */
	async autoVerify(sessionId: string, on?: boolean): Promise<AutoVerifyView | undefined> {
		const session = this.session(sessionId)
		const { palId, harness } = session.view
		if (palId || (harness && harness !== 'namzu') || !session.client.supportsProjectAutoVerify())
			return undefined
		const reply = (await session.client.request('namzu/project/auto-verify', {
			sessionId: session.runtimeSessionId,
			...(on === undefined ? {} : { on }),
		})) as { on?: unknown; reason?: unknown } | null
		if (typeof reply?.on !== 'boolean') return undefined
		return { on: reply.on, ...(typeof reply.reason === 'string' ? { reason: reply.reason } : {}) }
	}
	/** The background jobs of a conversation that are its development servers, running. */
	private async serverJobs(client: RuntimeClient, sessionId: string): Promise<Set<string>> {
		if (!client.supportsDevServers()) return new Set()
		const view = readDevServers(
			await client.request('namzu/dev-servers/list', { sessionId }).catch(() => null),
		)
		return new Set(
			view?.servers.flatMap((server) => (server.live && server.jobId ? [server.jobId] : [])),
		)
	}
	/** A conversation whose servers the Browser pane works: an ordinary one, on an engine that can. */
	private devServerSession(sessionId: string): Conversation | undefined {
		const session = this.session(sessionId)
		const { palId, harness } = session.view
		if (palId || (harness && harness !== 'namzu') || session.computerSession) return undefined
		return session.client.supportsDevServers() ? session : undefined
	}
	private assertServerName(name: unknown): asserts name is string {
		if (typeof name !== 'string' || !name || name.length > 200) throw new Error('Invalid server.')
	}
	/**
	 * The conversation's development servers, or undefined where it has none to show. Read every few
	 * seconds while they are on screen, so a sleeping engine is not started for it again: none of
	 * its servers runs, and what it last told is shown so.
	 */
	async devServers(sessionId: string): Promise<DevServersView | undefined> {
		const session = this.devServerSession(sessionId)
		if (!session) return undefined
		const last = this.devServerViews.get(session.view.id)
		if (last !== undefined && session.client.isSleeping?.())
			return last === null ? undefined : this.serverRest.show(session.view.id, atRest(last), false)
		const view = readDevServers(
			await session.client.request('namzu/dev-servers/list', {
				sessionId: session.runtimeSessionId,
			}),
		)
		if (!view) {
			this.devServerViews.set(session.view.id, null)
			return undefined
		}
		this.devServerViews.set(session.view.id, view)
		return this.serverRest.show(session.view.id, view, true)
	}
	/**
	 * Starts a server of the project's file for the person, under the conversation's permission
	 * mode. The engine asks them where that mode and its rules say so.
	 */
	async devServerRun(sessionId: string, name: unknown): Promise<void> {
		this.assertServerName(name)
		const session = this.devServerSession(sessionId)
		if (!session) throw new Error('This conversation has no development servers.')
		if (session.needsLoad) await this.reattach(session)
		this.devServerConversations.add(session.view.id)
		this.serverRest.drop(session.view.id, name)
		await session.client.request('namzu/dev-servers/run', {
			sessionId: session.runtimeSessionId,
			name,
			permissionMode: this.chosenMode(session),
		})
		this.backgroundWork.invalidate(session.view.id)
		this.trackBackgroundWork(session.view.id)
	}
	/**
	 * The servers the project's files tell of, or undefined where the conversation can look for
	 * none. Reading them runs nothing and asks no model.
	 */
	async devServerDetect(sessionId: string): Promise<DevServerCandidateView[] | undefined> {
		const session = this.devServerSession(sessionId)
		if (!session?.client.supportsDevServerFind()) return undefined
		return (
			readDevServerCandidates(
				await session.client.request('namzu/dev-servers/detect', {
					sessionId: session.runtimeSessionId,
				}),
			) ?? undefined
		)
	}
	/** Writes a found server into the project's file. Running it is `devServerRun`. */
	async devServerAdd(sessionId: string, name: unknown): Promise<DevServerAddView> {
		this.assertServerName(name)
		const session = this.devServerSession(sessionId)
		if (!session?.client.supportsDevServerFind())
			throw new Error('This conversation has no development servers.')
		if (session.needsLoad) await this.reattach(session)
		return readDevServerAdd(
			await session.client.request('namzu/dev-servers/add', {
				sessionId: session.runtimeSessionId,
				name,
			}),
		)
	}
	async devServerStop(sessionId: string, name: unknown): Promise<void> {
		this.assertServerName(name)
		const session = this.devServerSession(sessionId)
		if (session) this.serverRest.drop(session.view.id, name)
		if (!session || session.client.isSleeping?.()) return
		await session.client.request('namzu/dev-servers/stop', {
			sessionId: session.runtimeSessionId,
			name,
		})
		this.backgroundWork.invalidate(session.view.id)
		this.trackBackgroundWork(session.view.id)
	}
	/** Whether a conversation is replying or waits for something. */
	private atWork(session: Conversation): boolean {
		return Boolean(
			session.running ||
				session.admitting ||
				session.reattaching ||
				session.selectionPending ||
				session.permissions.size > 0 ||
				session.queue.some(willRun) ||
				session.projection.retry?.awaitsNetwork,
		)
	}
	/** The folder its servers run for: its own copy of the project, else the project's. */
	private servedFolder(session: Conversation): string | undefined {
		return (
			this.checkouts.get(session.view.id)?.folder ??
			this.projects.get(session.view.projectId)?.view.path
		)
	}
	private onView(sessionId: string): boolean {
		return this.options.viewedConversations?.().has(sessionId) === true
	}
	private clock(): number {
		return (this.options.engineSleep?.now ?? Date.now)()
	}
	/**
	 * Stops the development servers of a conversation that has been off screen and idle for half
	 * an hour, unless another conversation on its folder was in use lately. Nothing else it runs is
	 * touched; anything else still running keeps its servers, as something it waits for.
	 */
	async restUnwatchedServers(): Promise<void> {
		if (this.restingServers || this.closing) return
		this.restingServers = true
		try {
			const now = this.clock()
			this.serverRest.prune(this.conversations)
			const sessions = [...this.conversations.values()]
			for (const session of sessions)
				if (this.onView(session.view.id) || this.atWork(session))
					this.serverRest.use(session.view.id, now)
			for (const session of sessions)
				if (this.serverRest.due(session.view.id, now))
					await this.restServers(session, now).catch((error: unknown) =>
						this.diagnostics?.record('ipc_failed', { operation: 'devServerRest', error }),
					)
		} finally {
			this.restingServers = false
		}
	}
	private async restServers(session: Conversation, now: number): Promise<void> {
		const { id, projectId, palId } = session.view
		const { client } = session
		if (
			palId ||
			session.needsLoad ||
			!this.mayHaveJobs(session) ||
			client.isSleeping?.() ||
			!client.supportsDevServerRest()
		)
			return this.serverRest.settle(id)
		// The servers of a folder serve whoever works on it.
		const folder = this.servedFolder(session)
		const shared = [...this.conversations.values()].some(
			(other) =>
				other !== session &&
				this.servedFolder(other) === folder &&
				this.serverRest.recent(other.view.id, now),
		)
		if (shared || this.threadsAtWork(projectId) > 0) return
		const sessionId = session.runtimeSessionId
		const view = readDevServers(
			await client.request('namzu/dev-servers/list', { sessionId }, 8_000),
		)
		const served = view?.servers.filter((server) => server.live && server.jobId) ?? []
		if (served.length === 0) return this.serverRest.settle(id)
		const jobs = await client.request('namzu/jobs/list', { sessionId }, 8_000)
		const theirs = new Set(served.map((server) => server.jobId))
		if (
			!Array.isArray(jobs) ||
			jobs.some(
				(job) => job?.recoveryRequired || (job?.status === 'running' && !theirs.has(job.id)),
			)
		)
			return
		if (client.supportsWorkflows()) {
			const reply = (await client.request('namzu/workflows/list', { sessionId }, 8_000)) as
				| { runs?: unknown }
				| undefined
			if (
				!Array.isArray(reply?.runs) ||
				reply.runs.some((run: { status?: unknown }) => run?.status === 'running')
			)
				return
		}
		// The look took time: the person may be back, or a reply under way.
		if (this.onView(id) || this.atWork(session)) return this.serverRest.use(id, this.clock())
		const rested = readDevServersRested(
			await client.request('namzu/dev-servers/rest', { sessionId }),
		)
		this.serverRest.keep(
			id,
			rested.map((each) => ({
				...each,
				url: served.find((server) => server.name === each.name)?.url,
			})),
		)
		this.serverRest.settle(id)
		this.backgroundWork.invalidate(id)
		this.trackBackgroundWork(id)
	}
	/**
	 * The person is back at the page of a server that was stopped unwatched: what was stopped then
	 * starts again on its port, with nobody asked. One whose entry changed, or that may no longer
	 * run unasked, stays stopped.
	 */
	async devServerWake(sessionId: string): Promise<void> {
		const session = this.devServerSession(sessionId)
		if (!session?.client.supportsDevServerRest()) return
		const id = session.view.id
		// A window that is not up still draws its pane: nobody is back at it.
		if (this.options.viewedConversations && !this.onView(id)) return
		const resting = this.serverRest.wake(id)
		if (resting.length === 0) return
		this.serverRest.use(id, this.clock())
		try {
			if (session.needsLoad) await this.reattach(session)
			for (const { name, port, digest, approved } of resting) {
				const reply = (await session.client.request('namzu/dev-servers/wake', {
					sessionId: session.runtimeSessionId,
					name,
					port,
					digest,
					...(approved ? { approved } : {}),
					permissionMode: this.chosenMode(session),
				})) as { started?: unknown } | null
				this.serverRest.woke(id, name, reply?.started === true)
			}
		} finally {
			// Whatever was not answered for stands stopped.
			for (const { name } of resting) this.serverRest.woke(id, name, false)
		}
		this.backgroundWork.invalidate(id)
		this.trackBackgroundWork(id)
	}
	/** The end of a server's output, or undefined where there is none to show. */
	async devServerLog(sessionId: string, name: unknown): Promise<DevServerOutputView | undefined> {
		this.assertServerName(name)
		const session = this.devServerSession(sessionId)
		if (!session || session.client.isSleeping?.()) return undefined
		return (
			readDevServerOutput(
				await session.client.request('namzu/dev-servers/log', {
					sessionId: session.runtimeSessionId,
					name,
				}),
			) ?? undefined
		)
	}
	async stopJob(sessionId: string, jobId: string): Promise<void> {
		const session = this.session(sessionId)
		if (typeof jobId !== 'string' || jobId.length > 400) throw new Error('Invalid job.')
		// A workflow run is stopped by its own request; what its agents finished is kept.
		if (isWorkflowRunId(jobId) && session.client.supportsWorkflows()) {
			await session.client.request('namzu/workflows/stop', {
				sessionId: session.runtimeSessionId,
				runId: jobId,
			})
			this.backgroundWork.invalidate(sessionId)
			this.trackBackgroundWork(sessionId)
			return
		}
		await session.client.request('namzu/jobs/stop', {
			sessionId: session.runtimeSessionId,
			jobId,
		})
		this.backgroundWork.invalidate(sessionId)
		this.trackBackgroundWork(sessionId)
	}
	/** How many conversations have a reply running or waiting on the person right now. */
	runningReplies(): number {
		let count = 0
		for (const item of this.conversations.values()) if (item.running || item.admitting) count++
		return count
	}
	shutdownActivity(): {
		replies: number
		backgroundJobs: number
		threads?: number
		/** Messages not sent yet; they are kept and wait for the person. */
		waiting?: number
	} {
		let backgroundJobs = 0
		for (const status of Object.values(this.backgroundWork.snapshot()))
			if (status.state === 'known' && status.runningCount > 0) backgroundJobs += status.runningCount
		const threads = this.threadsAtWorkTotal()
		let waiting = 0
		for (const item of this.conversations.values())
			if (!item.computerSession) waiting += item.queue.length
		return {
			replies: this.runningReplies(),
			backgroundJobs,
			...(threads ? { threads } : {}),
			...(waiting ? { waiting } : {}),
		}
	}
	async close(): Promise<void> {
		// Before anything that may fail or hang: what was typed is on disk.
		this.flushDrafts()
		this.closing = true
		// What waits for a folder that is not brought back any more goes on, to find that.
		for (const path of [...this.restores.keys()]) this.restoreAnswered(path)
		this.goalDriver.dispose()
		clearTimeout(this.releaseTimer)
		for (const [id, held] of this.heldThreadNews) this.threadLines().add(id, held)
		this.heldThreadNews.clear()
		clearTimeout(this.persistSoon)
		this.persistSoon = undefined
		this.stopPaneEvents?.()
		// Closing ends these replies; the next launch says so instead of a bare "Stopped.".
		for (const item of this.conversations.values())
			if (item.running && !item.view.palId) item.view.closedWhileRunning = true
		this.backgroundWork.close()
		// A model download goes with the app: the engine is asked to stop it before it is closed.
		const registry = this.registryClient
		if (registry)
			for (const id of this.decisionDownloads)
				registry.request('namzu/decision/get_cancel', { id }, 5_000).catch(() => {})
		await this.signInAttempts.close()
		this.configWatch?.close()
		this.configWatch = undefined
		for (const id of this.computerViewers.keys()) this.closePalComputerStream(id)
		const closing = await Promise.allSettled(
			[...this.ownedClients].map((client) => this.closeClient(client)),
		)
		const starting = await Promise.allSettled([
			...this.projectStarting.values(),
			...(this.registryStarting ? [this.registryStarting] : []),
		])
		if (this.ownedClients.size > 0) {
			throw new AggregateError(
				[...closing, ...starting]
					.filter((result) => result.status === 'rejected')
					.map((result) => result.reason),
				'Namzu couldn’t confirm that everything stopped. Try closing Namzu again.',
			)
		}
		this.registryClient = undefined
		this.persistDesktop(false, true)
		// The last save is on the disk. One it took over may still be putting its temporary file away.
		await this.writes.idle()
		this.projects.clear()
		this.conversations.clear()
		this.attachmentFiles.clear()
		this.attachmentPreviews.clear()
		this.projectDrafts.clear()
	}
}

/** Files a file manager or version control adds on its own; they are not the person's work. */
const BACKGROUND_ENTRIES = new Set(['.git', '.DS_Store', 'desktop.ini', 'Thumbs.db'])

/** True when the folder holds nothing the person made: it is empty, or has only what the system adds. */
/** What a project Desktop made itself adds to a normal open: an early row, and the setup the engine waits for. */
interface CreatedProjectStart {
	registered: (view: ProjectView) => void
	before: Promise<unknown>
	/** The folder's hooks and tool servers the person was shown when they trusted it. */
	approve?: ShownEntry[]
	/** The folder's automatic settings as they were when the person was asked about it. */
	asked?: AskedSettings
}

export async function folderHasNoWork(path: string): Promise<boolean> {
	try {
		const entries = await readdir(path)
		return entries.every((entry) => BACKGROUND_ENTRIES.has(entry))
	} catch {
		return false
	}
}
