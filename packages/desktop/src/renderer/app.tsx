import { Dialog } from '@base-ui/react/dialog'
import { MessageSquare, Minus } from 'lucide-react'
import {
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import {
	type BackgroundWorkStatus,
	freshBackgroundWorkStatus,
} from '../shared/background-work-protocol.js'
import { MAX_BROWSER_TABS } from '../shared/browser-pane.js'
import type { ChangeRequestView, ChangeScope } from '../shared/change-protocol.js'
import type { CommandShell } from '../shared/command-marks.js'
import {
	COMMANDS,
	type CommandId,
	commandHint,
	commandKeyAllowed,
	commandPressed,
} from '../shared/commands.js'
import { commandHead, joinComposed } from '../shared/composed-message.js'
import { resolveComposerSendOptions } from '../shared/composer-send-options.js'
import { composerBindings, enterBehaviorInUse, withSendKey } from '../shared/composer-sending.js'
import {
	CONVERSATION_FILES_HEADING,
	SCRATCH_LABEL,
	conversationFilesId,
	splitScratchPath,
} from '../shared/conversation-files.js'
import { conversationThreadGlyph } from '../shared/conversation-status.js'
import { applyOrdered, hasGap, rebase } from '../shared/event-order.js'
import { unfinishedReply } from '../shared/history-work.js'
import type { LimitsNotification } from '../shared/limits-protocol.js'
import { type MoveConversationsResult, moveResultText } from '../shared/move-conversation.js'
import { type FailedAccount, namedFailure, signInFailure } from '../shared/named-failures.js'
import type { NewProjectInput } from '../shared/new-project-form.js'
import { NO_PROJECT_DRAFT } from '../shared/no-project.js'
import {
	HELD_LINE,
	HOLD_DROPPED_LINE,
	OFFLINE_LINE,
	holdsSend,
	releaseHeld,
} from '../shared/offline-hold.js'
import {
	isAbsoluteOutputPath,
	outputKey,
	outputToProjectPath,
	tidyOutputPath,
} from '../shared/output-path.js'
import { duplicatePalNameMessage, isDuplicatePalName } from '../shared/pal-name.js'
import {
	BROWSER_PANE_ADDRESS_EVENT,
	BROWSER_PANE_FIND_EVENT,
	BROWSER_PANE_FOCUS_EVENT,
	PANE_FOCUS_ACTIONS,
	type PaneFocusAction,
	browserChord,
	keyIsForTyping,
	paneChord,
	paneFocusChord,
} from '../shared/pane-keys.js'
import { MENU_PANES, type PaneMenuState } from '../shared/pane-menu.js'
import {
	archiveProjectChatsCopy,
	archiveProjectChatsNotice,
} from '../shared/project-archive-chats-protocol.js'
import {
	type ThreadRow,
	overviewClick,
	overviewNotReadyText,
	overviewStarters,
} from '../shared/project-threads.js'
import {
	type ThreadState,
	beforeMessage,
	emptyThread,
	outlivesTurn,
	replyUnbegun,
	withWholeText,
	withoutUnsent,
} from '../shared/projection.js'
import type {
	AttachmentInput,
	AttachmentView,
	ChatMessage,
	ComposerModelSettings,
	PalComputerView as ComputerState,
	ConversationView,
	DesktopApi,
	DesktopCommands,
	DesktopEvent,
	DraftSettings,
	ForkPrompt,
	HarnessView,
	HeldQuickEntry,
	HumanComputerView,
	JobView,
	LiveWithdrawResult,
	MenuCommand,
	OpenBesideTarget,
	PalComputerInput,
	PalComputerStreamView,
	PalCreateInput,
	PalScreenView,
	PalView,
	ProjectCompareRequest,
	ProjectGitView,
	ProjectView,
	ProviderView,
	QuickEntryItem,
	ScheduledRunOpening,
	WorkflowRunView,
	WorktreeRequest,
} from '../shared/protocol.js'
import { usableProviders } from '../shared/provider-connections.js'
import { ReconnectRetry } from '../shared/reconnect-retry.js'
import { sameRoute } from '../shared/reply-model.js'
import { currentReviewMode } from '../shared/review-modes.js'
import type { ReviewComparisonView, ReviewTargetView } from '../shared/review-protocol.js'
import { normalizeFolder } from '../shared/schedule-folder.js'
import type { ScheduleResultAnswer } from '../shared/schedule-protocol.js'
import type { DataFolderKind, SettingsSection } from '../shared/settings-protocol.js'
import { readShellRecord, runningShellRecord } from '../shared/shell-record.js'
import { dictationPressed } from '../shared/shortcuts.js'
import type { SidebarSnapshot } from '../shared/sidebar-snapshot.js'
import {
	PROMPT_NOT_PASSED,
	TERMINAL_ENGINE_LABELS,
	type TerminalTabView,
} from '../shared/terminal-tabs.js'
import type { UpdateState } from '../shared/update-protocol.js'
import type { UsageGroupBy } from '../shared/usage-report-protocol.js'
import { workspaceGroups } from '../shared/workspace-layout.js'
import { WORKTREE_SETUP_FAILED, WORKTREE_SETUP_UNSENT } from '../shared/worktrees.js'
import {
	BackgroundJobsContext,
	BackgroundWorkContext,
	type DelegationActions,
	OpenMemoryContext,
	type ThreadCardActions,
	ThreadCardsContext,
} from './activity-actions.js'
import { NEW_PROJECT_LABEL, USE_EXISTING_FOLDER_LABEL } from './add-project-menu.js'
import {
	addedFolderHolding,
	repositorySource,
	useAddedFolders,
	useRepositoryChoice,
} from './added-folders.js'
import { scriptFilePath } from './approval-card-model.js'
import {
	type ArchiveBatch,
	addToArchiveBatch,
	archiveNoticeText,
	removeFromArchiveBatch,
} from './archive-notice.js'
import { deleteEach, deleteManyBody, deleteManyResult, deleteManyTitle } from './archived-delete.js'
import { useAsideQuestionCard } from './aside-questions.js'
import { AskAhead, asksAhead } from './ask-ahead.js'
import { applyCachedAttachmentPreviewEviction } from './attachment-preview-events.js'
import { nextNeedingAttention } from './attention-order.js'
import { BackgroundRunsQuestion } from './background-runs-question.js'
import { showTasksButton } from './background-tasks-model.js'
import {
	BackgroundTasksPane,
	ClearFinishedButton,
	type TasksFocus,
	useTaskChoices,
} from './background-tasks-pane.js'
import {
	type LinkClick,
	decideBrowserLink,
	linkOpensInBrowser,
	matchingPersonTab,
} from './browser-link-routing.js'
import { cursorHeldInPane } from './browser-show.js'
import { forgetCardDrafts } from './card-drafts.js'
import { escapeAnswersCard, forwardedEscape } from './card-escape.js'
import { createCatalogueWait } from './catalogue-wait.js'
import { ChangesPanel } from './changes-panel.js'
import { ChangesHeaderSlot } from './changes-review/header-store.js'
import { conversationFiles as reviewFiles, totalsOf } from './changes-review/model.js'
import { type ChangeTotals, receiptOf } from './changes-totals.js'
import { ChapterRail } from './chapter-rail.js'
import { orderedChapters, pinnable, repliesOf, useChapters, withoutLeftOut } from './chapters.js'
import { ChatErrorBanner } from './chat-error-banner.js'
import { shownReplyText } from './citation-model.js'
import { applyClosedTabEvent } from './closed-tab.js'
import { type CommandRunner, RunCommandContext } from './command-box.js'
import { type DraftEdit, REPLACED, keepsCommand } from './command-intent.js'
import { CommandPalette, type CommandPaletteItem } from './command-palette.js'
import { commandRuns } from './command-runs.js'
import { CommandShortcutsContext } from './command-shortcuts-context.js'
import { CommitDialog } from './commit-dialog.js'
import { changedPaths, commitButtonState } from './commit-model.js'
import { forgetDraft } from './compact-composer.js'
import { unlessSlow } from './compare-reply.js'
import type { AddMenuToolServers } from './composer-add-menu.js'
import type { HeldDraft } from './composer-history-search-line.js'
import { searchEntries } from './composer-history-search.js'
import { historyEntries } from './composer-history.js'
import { DRAFT_LIMIT } from './composer-input.js'
import { commandNamed } from './composer-menu-model.js'
import { closedModeFallback, offeredPermissionModes } from './composer-permissions.js'
import type { ComposerPluginInventory } from './composer-plugins.js'
import { Composer, type NameInBox } from './composer.js'
import type { ComposerKeyPress } from './composer.js'
import { type ComputerChatLayout, useComputerChatMotion } from './computer-chat-motion.js'
import { ComputerInputRetiredError, computerSurfaceOwnsFocus } from './computer-input-focus.js'
import { ComputerInputQueue, computerInputOwnerMatches } from './computer-input-queue.js'
import { ComputerKeyboardOwners } from './computer-keyboard-owner.js'
import { createComputerReadScheduler } from './computer-read-pace.js'
import { ComputerUseDecisionOfferCard } from './computer-use-decision-offer-card.js'
import { ComputerUseLauncher, computerUseSetup } from './computer-use-launcher.js'
import { computerWorkspaceIds } from './computer-workspace-toolbar.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import { ConnectingProjects } from './connecting-projects.js'
import type { ContextPanelSource } from './context-panel.js'
import { ConversationActionsMenu } from './conversation-actions-menu.js'
import {
	type ConversationActionEntry,
	type ConversationActionId,
	type ConversationActionInput,
	type ConversationBatchAction,
	archiveBlockedReason,
	conversationActionGroups,
	conversationBatchMessage,
	conversationShortcut,
	conversationSources,
	forkBlockedReason,
	lastReplyText,
} from './conversation-actions.js'
import { ConversationBar, PaneButtons, paneAvailableBeforeStart } from './conversation-bar.js'
import { askToFind, onFindAsked, takeFind } from './conversation-find-handoff.js'
import { ConversationFind, type FindRequest } from './conversation-find.js'
import {
	type LocalActivity,
	compareConversationRecency,
	recordLocalActivity,
	withLocalActivity,
} from './conversation-order.js'
import { ConversationStatusMark } from './conversation-status-mark.js'
import {
	blankConversationTabs,
	conversationTop,
	readShowTabsHint,
	tabsReplacedOnOpen,
	visibleChordTabs,
	writeShowTabsHint,
} from './conversation-tabs-visibility.js'
import {
	type ConversationPalWorkspace,
	type ConversationTabActions,
	ConversationTabs,
} from './conversation-tabs.js'
import { useConversationUnread } from './conversation-unread-store.js'
import { copyPlainText } from './copy-button.js'
import { CreatePrDialog } from './create-pr-dialog.js'
import { CustomizePage } from './customize-page.js'
import { recordScope, switchLayer } from './customize-plugins-model.js'
import { serverTab, startPrompt, stoppableCommands, withServers } from './dev-server-model.js'
import { DictationTake } from './dictation-take.js'
import { holdsDiscardableDraft } from './discard-draft.js'
import { DOCUMENT_FIND_EVENT } from './document-preview/document-preview.js'
import {
	EarlierMessages,
	WholeMessageContext,
	WholeTextContext,
	useEarlierMessages,
} from './earlier-messages.js'
import {
	type EarlyConversation,
	NOTHING_EARLIER,
	inPlaceOf,
	threadOf,
	useEarlyConversation,
} from './early-conversation.js'
import { EarlyKeys, placelessWords, useEarlyKeys } from './early-keys.js'
import {
	type EditingMessage,
	EditingMessageContext,
	MessageEditor,
	leftEdit,
	refusedTry,
} from './editing-message.js'
import { type ExternalEngine, signInHelpForConversation } from './engine-setup.js'
import { setEngineSignedOut } from './engine-sign-in.js'
import { ExtensionsLayer } from './extensions-layer.js'
import { selectExtension, useExtensionsSnapshot } from './extensions-store.js'
import { createFailingPoll } from './failing-poll.js'
import { forgetListing, readListing } from './file-listing.js'
import { toggleGitBlame, useGitBlame } from './file-panel/blame.js'
import { useFileEdits } from './file-panel/file-editor.js'
import { FolderTreeIcon } from './file-panel/file-icons.js'
import { FileTypeIcon } from './file-panel/file-icons.js'
import {
	type FileLinkAction,
	fileLinkActions,
	pathOnComputer,
} from './file-panel/file-link-actions.js'
import { FilePanelBody } from './file-panel/file-panel.js'
import {
	type PanelTabsState,
	activatePanelTab,
	activeFilePath,
	closePanelTab,
	emptyPanelTabs,
	fileDraftKey,
	filePaths,
	fileTab,
	openFileTab,
	readPanelTabs,
	writePanelTabs,
} from './file-panel/file-tabs.js'
import { type FileMark, FileTree } from './file-panel/file-tree.js'
import { type FindOffer, findFileMessage, offersFinding } from './file-panel/find-file.js'
import { terminalOpensHere, useEditors } from './file-panel/open-in.js'
import {
	type ProjectFiles,
	ProjectFilesContext,
	ReviewLinksContext,
} from './file-panel/project-files.js'
import { citedPlace, createLinkCache, outputLinkPath, parentOf } from './file-panel/project-refs.js'
import {
	type SearchedFile,
	askToOpenFile,
	onSearchedFile,
	takeSearchedFile,
} from './file-panel/searched-file-handoff.js'
import { FolderAccessDialog } from './folder-access-dialog.js'
import { FolderTrustDialog } from './folder-trust-dialog.js'
import {
	combineStopped,
	describeBlockedRetry,
	describeEngineFailure,
	describeFailure,
	lostConnectionText,
	providerName,
	withoutSavedClaim,
} from './friendly-errors.js'
import { frontPane } from './front-pane.js'
import { type GapRetry, createGapRetry } from './gap-retry.js'
import { useConversationGoal } from './goal.js'
import { closeGoneTab } from './gone-tab.js'
import { pickAgentTab } from './handoff-card-model.js'
import { type EngineSurface, type EngineSurfaceControl, engineLabel } from './harness-picker.js'
import { HeldConnections } from './held-connections.js'
import { heldKeyboard } from './held-keyboard.js'
import { type HistoryPlace, boxWaitsForTab, historyPlace, paneAtHome } from './history-place.js'
import {
	HOME_PLACE_KEY,
	NO_CHAT_LINE,
	NO_PLACE,
	NO_PLACE_SAVED,
	PLACE_DROPPED_LINE,
	PLACE_HELD_LINE,
	PLACE_LEFT_LINE,
	homePlace,
	joinBoxWords,
} from './home-place.js'
import { HomeNotice } from './home-screen.js'
import {
	ArchiveIcon,
	ArrowUpIcon,
	ChevronDownIcon,
	FolderIcon,
	LoaderCircleIcon,
	PanelLeftIcon,
	PinIcon,
	PinOffIcon,
	PlusIcon,
	SearchIcon,
	SettingsIcon,
	SplitDownIcon,
	SplitRightIcon,
	SquareIcon,
	SquarePenIcon,
	TerminalIcon,
	XIcon,
} from './icons.js'
import {
	conversationsInViewNow,
	useConversationsInView,
	useReportInView,
	useWindowCover,
	useWindowCovered,
} from './in-view.js'
import { JumpToLatest } from './jump-to-latest.js'
import { KeepAwakeItem } from './keep-awake.js'
import { dropKeptEdit, keepEdit, keptEdit, keptEditPlace, keptEditWaits } from './kept-edit.js'
import { LibraryPage } from './library-page.js'
import { useLineComments } from './line-comments.js'
import { LineFeedback, type ReferenceJump, comparisonOf } from './line-feedback.js'
import {
	type LineReference,
	formatReferenceDraft,
	liveReference,
	quoteReference,
	readReferenceDraft,
	relativeToProject,
	terminalReference,
	withReference,
} from './line-reference.js'
import { LinkRoutedToasts } from './link-route.js'
import { LocalSpeechReadAloud } from './local-speech-settings.js'
import { MacHelperCard, macHelperNeedsCheck } from './mac-helper-card.js'
import {
	EditMessageAction,
	ForkMessageAction,
	MessageActionButton,
	MessageActions,
	PromptCopy,
	RewindMessageAction,
	StoppedEditLink,
} from './message-actions.js'
import {
	invalidateModelCatalogueDisplayCache,
	modelCatalogueDisplayCacheForApi,
} from './model-catalogue-display-cache.js'
import {
	ModelUnavailableRefusal,
	blockedService,
	effortToSend,
	followsPalModel,
	homeCanDescribe,
	isUnchosen,
	modelRefusal,
	replacedModelNotice,
	resolveAutoRouting,
	resolveComposerModelChoice,
	runUnavailableNotice,
	settingsUnread,
	staleEffort,
} from './model-choice.js'
import {
	markAnnounced,
	noticeVisible,
	pruneDismissed,
	readDismissed,
	writeDismissed,
} from './model-replaced-memory.js'
import { ModelReplacedNotice } from './model-replaced-notice.js'
import { personActed } from './motion-setting.js'
import { MoveToProjectDialog } from './move-to-project-dialog.js'
import { placeName } from './move-to-project-model.js'
import {
	LibrarySidebarRow,
	PluginsSidebarRow,
	ProjectsSidebarRow,
	ScheduledSidebarRow,
	SidebarFoot,
} from './navigation-rail.js'
import { NewProjectScreen } from './new-project-screen.js'
import { newScreenOpen } from './new-screen.js'
import {
	type NewTabActionId,
	type NewTabPlacement,
	terminalUnavailableReason,
} from './new-tab-menu.js'
import { normalConversationProject } from './normal-conversation.js'
import {
	type NoticedRun,
	keepRunName,
	noticeClickAction,
	noticeOwnerComing,
} from './notice-target.js'
import { dismissNotice, notify } from './notify.js'
import { onceDrawn } from './once-drawn.js'
import { keepOpenBeside } from './open-beside-waiting.js'
import {
	type OutgoingMessage,
	arrived,
	delivered,
	filesInBox,
	leftBehind,
	recordSent,
	rejoinsNewerWords,
	sentMessages,
	settleSent,
	withOutgoing,
	withSent,
} from './outgoing-message.js'
import { OutputCardsContext, type OutputCardsContextValue, describeAll } from './output-card.js'
import {
	type MadeOutput,
	type OpenWatch,
	type OutputFile,
	markOpened,
	outputFiles,
	outputOpensInBrowser,
	outputToOpen,
	watchOutputs,
} from './outputs-model.js'
import {
	overviewIsOn,
	overviewSettled,
	overviewUnsettled,
	useOverviewOn,
	useOverviewSetting,
} from './overview-setting.js'
import { PalBar } from './pal-bar.js'
import { PalChatTranscript } from './pal-chat-transcript.js'
import { PalCommunicationDialog, type PalSettingsTab } from './pal-communication-dialog.js'
import {
	computerNotSetUp,
	computerPodmanStopped,
	presentComputerNotice,
} from './pal-computer-notice.js'
import {
	type PalComputerRowAction,
	palComputerRowView,
	setupMissingOnPanel,
	setupOutcomeToast,
	setupRowVisible,
	setupStartCard,
	setupWaitingLine,
	withoutDockerHelp,
} from './pal-computer-row-model.js'
import { PalComputerView } from './pal-computer-view.js'
import { PalContextCard, type PalContextProps } from './pal-context.js'
import { palDeletionCopy } from './pal-deletion-copy.js'
import { PalStartContext, type PalStartControls, palMessageSends } from './pal-message-receipts.js'
import {
	PalCatalogueActivity,
	latestPalConversation,
	mergeConversationCatalogues,
	warmPalConversation,
} from './pal-navigation.js'
import { palRecentActivity } from './pal-recent-activity.js'
import { palMarker, palStartCard, palWaitingLine } from './pal-start-model.js'
import { retireStaleTabs, stalePalTabs } from './pal-tab-siblings.js'
import { unreadAfterOpen, unreadAfterSends } from './pal-unread.js'
import { paletteConversationRows } from './palette-conversation-rows.js'
import { PalCustomizeDialog, type PalOpening, PalSidebarSection, PalsPage } from './pals-page.js'
import { BrowserBody, BrowserTabs, PaneTabs, fileTabItem, useBrowserPane } from './pane-bodies.js'
import { runPaneDismiss, runPaneFind, runPaneGoToLine } from './pane-find.js'
import { readLayout, writeLayout } from './pane-grid-state.js'
import { type PaneContent, PaneGrid, focusGridPane } from './pane-grid-view.js'
import {
	type GridKind,
	type PaneKind,
	type Layout as PaneLayout,
	SESSION_WIDE,
	closePane,
	columnCapacity,
	fit as fitPanes,
	hasPane,
	layoutBeforeStart,
	openKinds,
	placePane,
	setMaximised,
	setSessionWanted,
	showPane,
	toggleSessionWide,
} from './pane-grid.js'
import { usePaneMenuState } from './pane-menu-state.js'
import { type NewFill, type OwedPlace, PaneWay } from './pane-way.js'
import { PassageLayer, usePassageComments } from './passage-comments.js'
import { passagePlace, passageRange } from './passage-range.js'
import {
	type PasteRange,
	addPaste,
	confirmedRanges,
	joinRanges,
	splitAtBlocks,
	trackEdit,
} from './paste-ranges.js'
import { pendingMessages } from './pending-messages.js'
import {
	pendingRewind,
	rewindMade,
	rewindOutcome,
	rewindToSend,
	rewindView,
	setPendingRewind,
	shortenings,
	standingMessages,
	usePendingRewind,
} from './pending-rewind.js'
import type { PendingActions, PendingDraft } from './pending-tail.js'
import { plainError, plainErrorText, refusalText } from './plain-error.js'
import { NEW_PLUGIN_EVENT, NEW_PLUGIN_PROMPT, PLUGINS_CHANGED_EVENT } from './plugin-create.js'
import type { AddedItem, PluginFilter } from './plugins-view-model.js'
import { PrThreadsProvider, prPanelControl } from './pr-threads.js'
import { overviewPanelFits } from './project-chat-layout.js'
import {
	EMPTY_CONVERSATION_TITLE,
	type PickedBox,
	arriveWithBox,
	boxMoveQueue,
	boxToTakeAlong,
	draftCandidate,
	landWithSendHeld,
	reusableProjectDraft,
	startFolderTry,
} from './project-draft-reuse.js'
import {
	alreadyAddedText,
	homeStarterText,
	homeStarters,
	newProjectFailure,
	projectHomeHeading,
	projectHomeHeadingParts,
} from './project-home.js'
import { ProjectIconGlyph } from './project-icon-picker.js'
import { refreshAllFiles, refreshChangedFiles } from './project-refresh.js'
import { ProjectMoreMenu, type ProjectRowActions } from './project-row-actions.js'
import { canOpenProjectFolder, openFolderLabel } from './project-row-model.js'
import { ProjectSettingsHost } from './project-settings-dialog.js'
import { openProjectSettings } from './project-settings-open.js'
import { projectStage } from './project-stage.js'
import { usePollThreadCounts } from './project-thread-counts.js'
import { ProjectThreadsPanel } from './project-threads-panel.js'
import { ProjectConnecting, ProjectFolderMissing, ProjectOpenError } from './project-views.js'
import { ProjectWelcomeCard } from './project-welcome-card.js'
import { ProjectsPage } from './projects-page.js'
import {
	type LoadedPart,
	loadedParts,
	promptAfter,
	promptBefore,
	promptPosition,
} from './prompt-positions.js'
import { wslStoppedHint } from './provider-connections-model.js'
import { ProviderNameContext } from './provider-name-context.js'
import { quickEntryReadyToSend } from './quick-entry-ready.js'
import {
	QuickEntryUnsent,
	dropUnsent,
	holdOnTheWay,
	keepUnsent,
	setUnsentMissing,
	useUnsentQuickEntries,
} from './quick-entry-unsent.js'
import { Departure } from './quick-words.js'
import { QuoteSelection } from './quote-selection.js'
import { type ReadingAnchor, readingAnchor, showReadingAnchor } from './reading-anchor.js'
import { reconnectFailure } from './reconnect-outcome.js'
import { RecordingReview } from './record-review.js'
import { RenameConversationDialog } from './rename-conversation-dialog.js'
import { stoppedPrompt } from './reply-end.js'
import { replyUndoRows } from './reply-undo-model.js'
import { ReplyUndo } from './reply-undo.js'
import { RestoreSkeleton } from './restore-skeleton.js'
import { RestoreTranscript, RestoredWords, TranscriptFrame } from './restore-transcript.js'
import { pastedWithin, retryableReply } from './retry-reply.js'
import { ReviewDialog } from './review-dialog.js'
import {
	type FindingsAsk,
	ReviewFindingsNotes,
	ReviewFindingsProvider,
	useReviewFindings,
} from './review-findings.js'
import { messageKey, readReviews, writeReviews } from './review-records.js'
import { RewindControlsContext } from './rewind-line.js'
import { RowActionsWaiting, rowNow } from './row-actions-waiting.js'
import {
	currentRowButton,
	handBack,
	keepProjectFocus,
	keepRowFocus,
	nextProjectButton,
	nextRowButton,
} from './row-focus.js'
import { startRowRename, useRowRenaming } from './row-rename.js'
import { NEW_SCHEDULE_PROMPT } from './schedule-model.js'
import { OPEN_SCHEDULED_EVENT } from './schedule-open.js'
import { SchedulePage } from './schedule-page.js'
import { RUN_RESTORED, runOpeningNotice } from './schedule-project.js'
import { scheduleMark, useSchedule } from './schedule-store.js'
import { resultRows } from './scheduled-results-model.js'
import { useScheduledResults } from './scheduled-results.js'
import { withWaitingRuns } from './scheduled-run-ask-model.js'
import { ScheduledRunDock } from './scheduled-run-ask.js'
import { scheduledRunNoticeFor } from './scheduled-run-notice.js'
import { readingEvent, readsHere, transcriptRows } from './scroll-follow.js'
import { useSecretPrompts } from './secret-prompt.js'
import {
	type BoxHeld,
	type HeldPress,
	boxUnchanged,
	chatTaken,
	failureDropsPress,
	filesToMove,
	goesByItself,
	pressAfterRead,
	pressGoneOver,
	pressOnceMade,
	readStillOut,
	runsSomething,
	sendHeld,
	settingsForNextTask,
	tabHomeHolds,
	waitsForModel,
} from './send-and-stay.js'
import {
	overviewPanelStep,
	readSessionPanelOpen,
	writeSessionPanelOpen,
} from './session-panel-state.js'
import { SessionPanel } from './session-panel.js'
import { SessionScheduled } from './session-scheduled.js'
import { transcriptChipFor } from './session-sources.js'
import { type SessionServers, type SessionWork, sessionSummary } from './session-summary-model.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { projectRemovalCopy, removalNotice, settingsRoute } from './settings-model.js'
import { SettingsDialog } from './settings-page.js'
import { setupFailureOf, startSetupConversation } from './setup-chat-controller.js'
import { ProjectSetupOffer } from './setup-import.js'
import {
	AHEAD_BOX,
	type BoxText,
	boxWith,
	holdsCommand,
	markCommand,
	marksOf,
	personWords,
	shellAfterMove,
} from './shell-mode.js'
import { ShortcutsSheet, sheetPlatform } from './shortcuts-sheet.js'
import { SideChatPanel } from './side-chat-panel.js'
import type { ArchiveView } from './sidebar-archive.js'
import { replaceArrangedConversation, useSidebarArrangement } from './sidebar-arrangement-store.js'
import {
	type ListOutcome,
	replaceProject,
	rowsToRemember,
	snapshotConversations,
	stableConversationRows,
	withFrontRow,
	withRememberedRows,
} from './sidebar-catalogue.js'
import { useSidebarPeek } from './sidebar-peek.js'
import { conversationWaits } from './sidebar-section-attention.js'
import { useSidebarSections } from './sidebar-section.js'
import { type ConversationCollection, Sidebar } from './sidebar.js'
import { NEW_SKILL_EVENT, OPEN_SKILLS_EVENT, newSkillPrompt } from './skill-create.js'
import {
	SLASH_DEFINITIONS,
	type SlashHandlers,
	type SlashId,
	type SlashRefusals,
} from './slash-actions.js'
import { StartScene, bootHomeScene } from './start-scene/start-scene.js'
import {
	boxGoesOn,
	launchSeed,
	opensBeforeList,
	rememberSidebar,
	restoreDecision,
	settleLaunchSeed,
	sidebarSeed,
} from './startup-restore.js'
import { useStatusMarks, useStatusMarksSetting } from './status-marks.js'
import { StopTasksButton } from './stop-all-button.js'
import { type StopRequests, clearStop, isStopping, requestStop } from './stop-request.js'
import { SubagentChip } from './subagent-chip.js'
import { useBackgroundAgents } from './subagent-live.js'
import { workingAgents } from './subagent-pane-model.js'
import { SubagentPane } from './subagent-pane.js'
import { createSubmitGuard } from './submit-guard.js'
import { type TabChord, movedTabIndex, selectedTabIndex, steppedTab, tabChord } from './tab-keys.js'
import { askToStop } from './task-stop.js'
import { useTaskSuggestionCard } from './task-suggestions.js'
import { chooseTerminalForPane } from './terminal-pane-choice.js'
import { TerminalMark, TerminalPane } from './terminal-pane.js'
import { openTerminalFind, terminalApi, terminalSessions } from './terminal-registry.js'
import {
	engineTerminalRequest,
	shellTerminalRequest,
	signInTerminalRequest,
} from './terminal-request.js'
import { foldedIncludes } from './text-fold.js'
import type { ThreadRowActions } from './thread-card.js'
import { AwaitStartedThread } from './thread-cards.js'
import { ThreadPane } from './thread-pane.js'
import { ToolServersNotice } from './tool-servers-notice.js'
import { isWorkflowTool } from './tool-transcript-presentation.js'
import { nextTranscriptDetail } from './transcript-detail.js'
import { CONTINUE_STOPPED_PROMPT, turnEndTime } from './transcript-layout.js'
import { drawEveryTurn, pauseTurns } from './transcript-tail.js'
import { Transcript } from './transcript.js'
import { joinedWork, undoneEdits } from './turn-changes.js'
import { turnProgress } from './turn-progress.js'
import { TurnRecovery, recoveryKey } from './turn-recovery.js'
import { somethingOpenOver, useTypeToWrite } from './type-to-write.js'
import { TypedAhead, type TypedAheadPorts, type Way } from './typed-ahead.js'
import { Button, InlineButton } from './ui/button.js'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty.js'
import { UndoDialog } from './undo-dialog.js'
import { undoNotice } from './undo-model.js'
import { lastReplyId, useUnreadLine } from './unread-line.js'
import { useUnsavedWork } from './unsaved-work.js'
import { onlyInThisWindow, readUnsentHome, writeUnsentHome } from './unsent-home.js'
import { updateBadge, updateBannerModel } from './update-model.js'
import { UpdateAnnouncer } from './update-notice.js'
import {
	createLimitsRefresher,
	mergeLimits,
	readBudgets,
	readStoredLimits,
	writeBudgets,
	writeStoredLimits,
} from './usage-limits-model.js'
import type { UsageLimitsControl } from './usage-limits-popover.js'
import { useAppearancePrefs } from './use-appearance-prefs.js'
import { useArchivedConversations } from './use-archived-conversations.js'
import { useArchivedProjects } from './use-archived-projects.js'
import { FilesRefused, type FoundFiles, outsideText, useAttachments } from './use-attachments.js'
import { useClock } from './use-clock.js'
import { useComputerUseDecisionOffer } from './use-computer-use-decision-offer.js'
import { useConversationSearch } from './use-conversation-search.js'
import { useDesktopInfo, useDesktopSettings, useUpdateInfo } from './use-desktop-settings.js'
import { ADD_SERVER_PROMPT, useDevServers } from './use-dev-servers.js'
import { useDraftSettings } from './use-draft-settings.js'
import { useEngineUpdates } from './use-engine-updates.js'
import { useHeldStart } from './use-held-start.js'
import {
	focusArrivedBox,
	focusOwedBox,
	opensHomeMenu,
	useArrivalFocus,
	useGreeting,
	useReadyChat,
} from './use-home.js'
import { useKeptData } from './use-kept-data.js'
import { useLocalListening } from './use-local-listening.js'
import { useLocalSpeech } from './use-local-speech.js'
import { useMcpServers } from './use-mcp-servers.js'
import { useOnline } from './use-online.js'
import { usePalComputerSetup } from './use-pal-computer-setup.js'
import { usePalOperatorMessages } from './use-pal-operator-messages.js'
import { usePalStarts } from './use-pal-starts.js'
import { useProjectIcons } from './use-project-icons.js'
import { useProjectSearch } from './use-project-search.js'
import {
	noteProjectCommit,
	noteProjectSwitch,
	useProjectMoves,
	usePullRequest,
} from './use-pull-request.js'
import { useRecording } from './use-recording.js'
import { useRestoreBox } from './use-restore-box.js'
import { useSetupChat } from './use-setup-chat.js'
import { useTranscriptJumps } from './use-transcript-jumps.js'
import { useTranscriptScroll } from './use-transcript-scroll.js'
import { useUndoKept } from './use-undo-kept.js'
import { useBargeIn, useSpokenReplies, useVoiceInput } from './use-voice-input.js'
import { useStateKey, viewState } from './view-state.js'
import { VoiceInputStatus, VoiceMicButton, micAvailable } from './voice-input-ui.js'
import { WhatsNewDialog } from './whats-new-dialog.js'
import { WindowDropOverlay } from './window-drop-overlay.js'
import { WindowTitlebar } from './window-titlebar.js'
import { WorkflowActionsContext } from './workflow-run-card.js'
import { continueMessage } from './workflow-run-model.js'
import {
	WorkspaceBreadcrumb,
	WorkspaceBreadcrumbItem,
	WorkspaceBreadcrumbSeparator,
	WorkspaceBreadcrumbText,
} from './workspace-breadcrumb.js'
import { WorkspacePageHeader } from './workspace-page-header.js'
import { createWorkspacePaneApi } from './workspace-pane-api.js'
import type { WorkspacePaneProps } from './workspace-pane-types.js'
import {
	type ReadingPlace,
	type WorkDisclosureChoices,
	chooseWorkDisclosure,
	readWorkspacePresentation,
	readingPlace,
	writeWorkspacePresentation,
} from './workspace-presentation.js'
import {
	OpeningOverflowError,
	WorkspaceSessionCache,
	admitOpening,
} from './workspace-session-cache.js'
import {
	WORKTREE_MOVE_COPY,
	WORKTREE_STILL_MAKING,
	WorktreeMaking,
	WorktreeMissing,
	WorktreeName,
	WorktreeSwitch,
	terminalsOfPlace,
	useWorktreeBase,
	workPlace,
	worktreeKey,
} from './worktree.js'

const errorText = plainErrorText
const conversationIsGone = (error: unknown) =>
	/does not belong to this project/.test(error instanceof Error ? error.message : String(error))
function omitRecords<T>(records: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> {
	return Object.fromEntries(Object.entries(records).filter(([id]) => !ids.has(id)))
}
function Icon({ name }: { name: 'folder' | 'plus' | 'menu' | 'arrow' | 'stop' | 'close' }) {
	const Component = {
		folder: FolderIcon,
		plus: PlusIcon,
		menu: PanelLeftIcon,
		arrow: ArrowUpIcon,
		stop: SquareIcon,
		close: XIcon,
	}[name]
	return <Component aria-hidden="true" />
}
const NO_UPDATER: UpdateState = { status: 'disabled' }
/** How many of the newest conversations the command palette lists under "Recent". */
const RECENT_PALETTE_CONVERSATIONS = 5
/** How long the Undo toast after archiving stays: long enough to read where the conversation went. */
const ARCHIVE_UNDO_MS = 20_000
/** Where a terminal tab runs, as a call that takes a project names it. */
const placeOfTerminal = (tab: { conversationId?: string; projectId: string }) =>
	tab.conversationId ? conversationFilesId(tab.conversationId) : tab.projectId
/** The panes that show a folder, by the name their tile keeps while there is none yet. */
const WAITING_PANES = { terminal: 'Terminals', changes: 'Changes', files: 'Files' } as const
/** The keys that move between conversations and messages, or reach a composer control. */
const READING_KEYS = [
	'next-attention',
	'previous-own-message',
	'next-own-message',
	'open-model-menu',
	'open-mode-menu',
	'open-effort-menu',
	'raise-effort',
	'lower-effort',
	'toggle-plan-mode',
] as const satisfies readonly CommandId[]
type ReadingKey = (typeof READING_KEYS)[number]
/** The conversation's actions that a "/" command names too. */
const SLASH_ACTIONS: Readonly<Partial<Record<ConversationActionId, SlashId>>> = {
	'side-chat': 'btw',
	fork: 'fork',
	rename: 'rename',
	'copy-markdown': 'export',
	'copy-reply': 'copy',
	archive: 'archive',
}
const VOICE_REQUEST_WAIT_MS = 10_000
/** How long a Quick Entry line waits for a new conversation to be ready to send before it stays in the message box. */
const QUICK_ENTRY_WAIT_MS = 10_000
/**
 * A model or engine read names a project and a conversation. While a tab change is settling the
 * page can briefly hold the new tab's project with the conversation it just left (the two are
 * separate state); the host refuses that pair, so the page does not ask. A conversation the
 * catalogue does not list yet is asked for as before.
 */
function conversationOfProject(
	rows: readonly { id: string; projectId: string }[],
	conversationId: string,
	projectId: string,
): boolean {
	if (!conversationId) return true
	const known = rows.find((item) => item.id === conversationId)
	return !known || known.projectId === projectId
}
export function App({
	group,
	terminals: terminalGroup,
	windowId,
	focused,
	shell,
	frozen: externalFrozen,
	appearance,
	startAtHome = false,
	update,
	onAppearanceChange,
	sideCollapsed,
	onSideCollapsedChange,
	onShellState,
	onAction,
	registerController,
	onReady,
	onLoadFailure,
	onComputerFocus,
	onDetach,
	onSplit,
	onOpenElsewhere,
}: WorkspacePaneProps) {
	const macPlatform = /Mac/.test(navigator.platform)
	const [localFrozen, setLocalFrozen] = useState(false)
	const frozen = externalFrozen || localFrozen
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		facade.current?.activate()
		return () => {
			facade.current?.invalidate()
			mounted.current = false
		}
	}, [])
	const computerIds = computerWorkspaceIds(`${windowId}-${group.id}`)
	const paneRoot = useRef<HTMLElement>(null)
	const context = useRef({ group, focused, frozen })
	context.current = { group, focused, frozen }
	const windowFrozen = useRef(externalFrozen)
	windowFrozen.current = externalFrozen
	const createdSessions = useRef(new Set<string>())
	for (const id of group.tabs) createdSessions.current.delete(id)
	const operations = useRef(new Set<Promise<unknown>>())
	const removedPals = useRef(new Set<string>())
	const removedProjects = useRef(new Set<string>())
	const removedConversations = useRef(new Set<string>())
	const [removedCatalogue, setRemovedCatalogue] = useState(() => ({
		pals: new Set<string>(),
		projects: new Set<string>(),
		conversations: new Set<string>(),
	}))
	const facade = useRef<ReturnType<typeof createWorkspacePaneApi> | null>(null)
	if (!facade.current)
		facade.current = createWorkspacePaneApi(window.namzu, {
			owns: (target) =>
				mounted.current &&
				(target.startsWith('project:') ||
					context.current.group.tabs.includes(target) ||
					createdSessions.current.has(target)),
			blocked: () => !mounted.current || (context.current.frozen && operations.current.size === 0),
			beforeNewConversation: async () => {
				await onAction({ kind: 'focus', groupId: context.current.group.id })
			},
			created: (id, background) => {
				createdSessions.current.add(id)
				// One made behind the conversation in front is read when it is first shown.
				if (!background) hydratedSession.current = id
			},
		})
	const api = facade.current.api
	useStatusMarksSetting(api)
	const marksOn = useStatusMarks()
	useOverviewSetting(api)
	const hiddenProjects = useArchivedProjects()
	const [projectsLoaded, setProjectsLoaded] = useState(false)
	// A clicked notification's conversation, until the window can open it.
	/** The conversation a clicked notice asks for, and the way on which it waits for the lists. */
	const [noticeConversation, setNoticeConversation] = useState<{ id: string; way?: number }>()
	const noticeWaits = noticeConversation?.way !== undefined
	// A conversation a clicked notice asked for, until it is no longer behind a pane.
	const [revealConversation, setRevealConversation] = useState<string | null>(null)
	const [catalogueReady, setCatalogueReady] = useState(false)
	const catalogueWait = useRef(createCatalogueWait())
	const [connectingProjects] = useState(() => new ConnectingProjects())
	const [catalogueEpoch, setCatalogueEpoch] = useState(0)
	// How each project's own conversation list went this session, and the sort keys those lists
	// delivered. The sidebar draws remembered rows until a project's list arrives, and keeps what
	// it shows in place while the start settles; nothing else reads either.
	const [lists, setLists] = useState<ReadonlyMap<string, ListOutcome>>(() => new Map())
	const deliveredKeys = useRef(new Map<string, { pinned: boolean; updatedAt: string }>())
	// Projects with conversations older than the ones listed; asked after every listing.
	const [olderProjects, setOlderProjects] = useState<ReadonlySet<string>>(
		() => new Set(sidebarSeed()?.snapshot?.olderProjects),
	)
	const [loadingOlder, setLoadingOlder] = useState(false)
	const olderLoad = useRef(false)
	// True for the render that a background list caused, so nothing in the sidebar slides.
	const quietSidebarMotion = useRef(false)
	const noteListing = useCallback(
		(
			targets: readonly ProjectView[],
			results: readonly PromiseSettledResult<ConversationView[]>[],
		) => {
			quietSidebarMotion.current = true
			for (const result of results)
				if (result.status === 'fulfilled')
					for (const row of result.value)
						deliveredKeys.current.set(row.id, {
							pinned: row.pinned === true,
							updatedAt: row.updatedAt,
						})
			setLists((previous) => {
				let next: Map<string, ListOutcome> | undefined
				for (const [index, target] of targets.entries()) {
					const outcome = results[index]?.status === 'fulfilled' ? 'listed' : 'failed'
					if (previous.get(target.id) === outcome) continue
					next ??= new Map(previous)
					next.set(target.id, outcome)
				}
				// An outcome already recorded is not a change; a new map would render again.
				return next ?? previous
			})
			if (!api?.olderConversations) return
			for (const [index, target] of targets.entries()) {
				if (target.palId || results[index]?.status !== 'fulfilled') continue
				void api.olderConversations(target.id).then(
					(older) =>
						setOlderProjects((previous) => {
							if (previous.has(target.id) === older) return previous
							const next = new Set(previous)
							if (older) next.add(target.id)
							else next.delete(target.id)
							return next
						}),
					() => undefined,
				)
			}
		},
		[api],
	)
	const catalogueTabsKey = JSON.stringify(group.tabs)
	const catalogueOwner = useRef<{ projects: unknown; tabsKey: string } | null>(null)
	const activation = useRef<string | null>(null)
	/** The saved tab opened before its project's list arrived, until the list has been seen. */
	const aheadOfList = useRef('')
	const missingActivation = useRef<string | null>(null)
	const hydratedSession = useRef<string | null>(null)
	/** A first message is making its conversation here; its new tab is not one to reopen. */
	const creatingHere = useRef(false)
	const warmSessions = useRef(
		new WorkspaceSessionCache<{
			providers: ProviderView
			harness?: HarnessView
			modelSettings: Map<string, ComposerModelSettings>
		}>(),
	)
	const [metadataEpoch, setMetadataEpoch] = useState(0)
	const lostProjects = useRef(new Set<string>())
	/** The engine connection each project is read from here, see `HeldConnections`. */
	const heldConnections = useRef(new HeldConnections())
	warmSessions.current.synchronizeMembers([...group.tabs, ...createdSessions.current])
	const openFlights = useRef(new Map<string, { generation: number; promise: Promise<void> }>())
	const previousMembership = useRef(group.tabs)
	if (
		hydratedSession.current &&
		previousMembership.current.includes(hydratedSession.current) &&
		!group.tabs.includes(hydratedSession.current)
	)
		hydratedSession.current = null
	previousMembership.current = group.tabs
	const openingHistory = useRef<number | null>(null)
	const writePresentation = useRef<() => void>(() => {})
	const [workDisclosureView, setWorkDisclosureView] = useState<{
		sessionId: string
		choices: WorkDisclosureChoices
	}>({ sessionId: '', choices: {} })
	const workDisclosureViewRef = useRef(workDisclosureView)
	const pendingPresentationScroll = useRef<ReadingPlace>(null)
	/** A saved place in messages that are not loaded yet; earlier pages are read until it is found. */
	const soughtAnchor = useRef<{
		generation: number
		sessionId: string
		anchor: ReadingAnchor
		scrollTop: number
		reads: number
	} | null>(null)
	const [anchorSearches, setAnchorSearches] = useState(0)

	const [palRecords, setPals] = useState<PalView[]>([])
	const pals = useMemo(
		() => palRecords.filter((item) => !removedCatalogue.pals.has(item.id)),
		[palRecords, removedCatalogue],
	)
	// Names for an approval that only carries a Pal's ID.
	const palNames = useMemo(() => new Map(pals.map((item) => [item.id, item.name])), [pals])
	const [palsLoading, setPalsLoading] = useState(true)
	const [palsError, setPalsError] = useState('')
	const [palsLoadFailed, setPalsLoadFailed] = useState(false)
	const [palsSaving, setPalsSaving] = useState(false)
	const savingPal = useRef(createSubmitGuard())
	const openingRun = useRef(0)
	const [palOpening, setPalOpening] = useState<PalOpening>()
	const [palsPage, setPalsPage] = useState(false)
	// The new-project screen is a page over the main area; the view under it is left as it was.
	const [newProjectOpen, setNewProjectOpen] = useState(false)
	// A project just added, asked once whether its folder's setup should be brought over.
	const [setupOffer, setSetupOffer] = useState<string>()
	const closeSetupOffer = useCallback(() => setSetupOffer(undefined), [])
	const [paneHidesChat, setPaneHidesChat] = useState(false)
	const [creatingPal, setCreatingPal] = useState(false)
	const [editingPal, setEditingPal] = useState<PalView>()
	const [deletingPal, setDeletingPal] = useState<PalView>()
	// The in-app folder consent. `broad` is main's one-time proof for a drive, home or system folder.
	const [folderAccess, setFolderAccess] = useState<{
		projectId: string
		box?: PickedBox
		broad?: NonNullable<ProjectView['broadFolder']>
		risky?: NonNullable<ProjectView['riskySettings']>
		/** A picked folder that is not in the app yet; only a confirmed trust adds it. */
		pending?: { name: string; path: string }
		/** A just-picked folder the trust dialog is checking; `token` is main's proof for it. */
		check?: { token: string }
	}>()
	// The navigation whose folder chooser is open; its busy state starts when a folder comes back.
	const folderChoosing = useRef<number | undefined>(undefined)
	const [removingConversation, setRemovingConversation] = useState<{
		view: ConversationView
		running: boolean
	}>()
	const [movingConversations, setMovingConversations] = useState<{
		rows: ConversationView[]
		trigger: HTMLElement | null
	}>()
	const moveResolver = useRef<((moved: boolean) => void) | null>(null)
	const [worktreeMove, setWorktreeMove] = useState<{
		view: ConversationView
		trigger: HTMLElement | null
	}>()
	const [deletingArchived, setDeletingArchived] = useState<ConversationView>()
	const [deletingMany, setDeletingMany] = useState<{ rows: ConversationView[]; kept: number }>()
	// A conversation that is still in the sidebar, asked to be deleted from its menu.
	const [deletingConversation, setDeletingConversation] = useState<{
		view: ConversationView
		running: boolean
	}>()
	const [archivedPreview, setArchivedPreview] = useState<{
		view: ConversationView
		thread: ThreadState
	}>()
	// A draft pane being closed while it holds words or attachments: the person is asked first.
	const [discardingDraft, setDiscardingDraft] = useState<ConversationView>()
	// Stop is a request; the reply goes on until the host reports it ended.
	const [stopRequests, setStopRequests] = useState<StopRequests>({})
	// The background tasks whose stop was asked for and has not failed.
	const [stoppingJobs, setStoppingJobs] = useState<ReadonlySet<string>>(() => new Set())
	/** The stops still on their way: a row drawn meanwhile says Stopping too. */
	const [pendingStops, setPendingStops] = useState<ReadonlySet<string>>(() => new Set())
	/** The gone file Namzu was asked to find, until the reply that asked for it is over. */
	const [finding, setFinding] = useState<{ owner: string; path: string; sending: boolean }>()
	const [removingProject, setRemovingProject] = useState<ProjectView>()
	// The threads the open "Remove project" or "Archive chats" question would stop.
	const [threadsToStop, setThreadsToStop] = useState<{ projectId: string; working: number }>()
	// The project row's pins (by folder) and the "Archive chats" question that is open.
	const [pinnedFolders, setPinnedFolders] = useState<ReadonlySet<string>>(
		() => new Set(sidebarSeed()?.projectPins),
	)
	useEffect(() => rememberSidebar({ projectPins: [...pinnedFolders] }), [pinnedFolders])
	const [archivingChats, setArchivingChats] = useState<{
		project: ProjectView
		total: number
		running: number
	}>()
	const projectRemovalTrigger = useRef<HTMLElement | null>(null)
	const projectRemovalNeighbour = useRef<() => HTMLElement | null>(undefined)
	/** What the New project form asked for while its folder waits for the trust answer. */
	const newProjectWaiting = useRef<{ token: string; input: NewProjectInput }>(undefined)
	const removalTrigger = useRef<HTMLElement | null>(null)
	const removalNeighbour = useRef<{
		trigger: HTMLElement | null
		next: () => HTMLElement | null
	} | null>(null)
	const [communicationOwner, setCommunicationOwner] = useState<{
		palId: string
		sessionId: string
		tab?: PalSettingsTab
	}>()
	// A Pal whose messages the person asked to see; shown once its conversation is the open one.
	const [pendingPalInbox, setPendingPalInbox] = useState<string>()
	const communicationTrigger = useRef<HTMLButtonElement | null>(null)
	const [draftPalModel, setDraftPalModel] = useState<PalView['model']>(null)
	const [palComputers, setPalComputers] = useState<Record<string, ComputerState>>({})
	// A computer tab stays open when its owning chat is selected. Selection is
	// view state only: it never opens another conversation or changes its draft.
	const [palScreen, setPalScreen] = useState<{
		palId: string
		activeTab: 'chat' | 'computer'
	}>()
	const [palProfileOpen, setPalProfileOpen] = useState(true)
	const [computerProfileOpen, setComputerProfileOpen] = useState(false)
	const [computerChat, setComputerChatState] = useState<ComputerChatLayout>('hidden')
	const [floatingChatMinimized, setFloatingChatMinimizedState] = useState(false)
	const [streamRefresh, setStreamRefresh] = useState(0)
	const [liveStream, setLiveStream] = useState<{
		palId: string
		value?: PalComputerStreamView
		loading?: boolean
		error?: string
	}>()
	const [palScreens, setPalScreens] = useState<
		Record<
			string,
			{
				generation?: string
				screen?: PalScreenView
				loading?: boolean
				error?: string
			}
		>
	>({})
	const [humanComputer, setHumanComputer] = useState<HumanComputerView>()
	const [screenRefresh, setScreenRefresh] = useState(0)
	const [controlBusy, setControlBusy] = useState(false)
	const controlPending = useRef(false)
	const computerReadEpoch = useRef(0)
	const startingComputers = useRef(new Set<string>())
	const captureFlight = useRef<Promise<PalScreenView> | undefined>(undefined)
	const inputSequence = useRef(0)
	const computerInputViewEpoch = useRef(0)
	const computerInputReadyStream = useRef<string | undefined>(undefined)
	const retireComputerPendingInput = useCallback(() => {
		computerInputViewEpoch.current += 1
	}, [])
	const invalidateComputerInput = useCallback(() => {
		retireComputerPendingInput()
		computerInputReadyStream.current = undefined
	}, [retireComputerPendingInput])
	useEffect(() => {
		const focus = () => {
			if (
				!context.current.focused ||
				context.current.frozen ||
				!paneRoot.current?.contains(document.activeElement) ||
				!computerSurfaceOwnsFocus(document.activeElement)
			)
				retireComputerPendingInput()
		}
		document.addEventListener('focusin', focus)
		window.addEventListener('blur', retireComputerPendingInput)
		return () => {
			document.removeEventListener('focusin', focus)
			window.removeEventListener('blur', retireComputerPendingInput)
		}
	}, [retireComputerPendingInput])
	const [inputBusy, setInputBusy] = useState(false)
	const previousNormalProject = useRef<string | undefined>(undefined)
	// Seed data from the pre-paint snapshot, for the panes of the launch commit only; the
	// asynchronous reads below replace all of it.
	const [seed] = useState(() => launchSeed())
	useEffect(() => settleLaunchSeed(), [])
	// What the sidebar draws before anything is read: main's picture of the projects (in their saved
	// order) and how the lists looked when the app last closed. Live reads replace them in place.
	const [sidebarStart] = useState(() => sidebarSeed())
	const [projectRecords, setProjects] = useState<ProjectView[]>(() => sidebarStart?.projects ?? [])
	const projects = useMemo(
		() =>
			projectRecords.filter(
				(item) =>
					!removedCatalogue.projects.has(item.id) &&
					(!item.palId || !removedCatalogue.pals.has(item.palId)),
			),
		[projectRecords, removedCatalogue],
	)
	const projectIcons = useProjectIcons(api, projects)
	// The project in front is known before the first render, so its panel is open on the first frame.
	const [projectId, setProjectId] = useState(() => {
		const listed = (sidebarStart?.projects ?? []).filter((item) => !item.palId)
		const tabbed = startAtHome
			? undefined
			: sidebarStart?.tabs.find((view) => view.id === group.activeTabId)?.projectId
		return (
			listed.find((item) => item.id === tabbed)?.id ??
			homePlace(listed, { remembered: viewState.getItem(HOME_PLACE_KEY) })
		)
	})
	// The place whose box stands on the new conversation: the app's own choice, or one picked in the
	// box's bar. A project the person opened from its row is not one: it has its own screens.
	const boxPlace = useRef<string | undefined>(
		startAtHome || !group.activeTabId ? projectId : undefined,
	)
	const [initialExpanded] = useState(() => {
		const listed = new Set((sidebarStart?.projects ?? []).map((item) => item.id))
		return [...new Set([...(sidebarStart?.snapshot?.expandedProjects ?? []), projectId])].filter(
			(id) => listed.has(id),
		)
	})
	const [conversationRecords, setConversations] = useState<ConversationView[]>([])
	// When each conversation was last worked in here. The sidebar orders by it, so the one in use leads.
	const [localActivity, setLocalActivity] = useState<LocalActivity>({})
	// The missing-server line the person dismissed: one conversation's one outage.
	const [dismissedServers, setDismissedServers] = useState('')
	const activityRunning = useRef(new Map<string, boolean>())
	// Saved views of the launch tabs. They are never listed: a row is actionable only once its
	// folder is connected. They tell the restore which folder a tab belongs to before the
	// authoritative listing arrives.
	const [savedViews] = useState(() => seed?.conversations ?? [])
	const conversations = useMemo(
		() =>
			conversationRecords.filter(
				(item) =>
					!removedCatalogue.conversations.has(item.id) &&
					!removedCatalogue.projects.has(item.projectId) &&
					(!item.palId || !removedCatalogue.pals.has(item.palId)),
			),
		[conversationRecords, removedCatalogue],
	)
	useLayoutEffect(() => connectingProjects.set(projects), [connectingProjects, projects])
	const catalogueRows = useRef({ projects, conversations })
	catalogueRows.current = { projects, conversations }
	const palCatalogueActivity = useRef(new PalCatalogueActivity())
	const [sessionId, setSessionId] = useState('')
	const [sideChat, setSideChat] = useState<{ sessionId: string; question: string; key: string }>()
	useEffect(() => {
		setSideChat((current) => (current?.sessionId === sessionId ? current : undefined))
	}, [sessionId])
	const [agentEngine, setAgentEngine] = useState('')
	const [agentPane, setAgentPane] = useState<{
		owner: string
		child: string
		label: string
		/** The thread's name when the pane shows a thread of the project: it is followed by it. */
		thread?: string
	}>()
	useEffect(() => {
		if (!sessionId || !api.agentSupport) return
		let current = true
		void api.agentSupport(sessionId).then(
			(supported) => {
				if (current) setAgentEngine(supported ? sessionId : '')
			},
			() => {
				if (current) setAgentEngine('')
			},
		)
		return () => {
			current = false
		}
	}, [api, sessionId])
	const [agentMessaging, setAgentMessaging] = useState('')
	useEffect(() => {
		if (!sessionId || !api.agentMessageSupport) return
		let current = true
		void api.agentMessageSupport(sessionId).then(
			(supported) => {
				if (current) setAgentMessaging(supported ? sessionId : '')
			},
			() => {
				if (current) setAgentMessaging('')
			},
		)
		return () => {
			current = false
		}
	}, [api, sessionId])
	const readDelegation = useCallback(
		(cursor?: number) => {
			if (!api.readAgent || !agentPane) return Promise.reject(new Error('Transcript unavailable.'))
			return api.readAgent(agentPane.owner, agentPane.child, cursor)
		},
		[api, agentPane],
	)

	const [, setOpenTabIds] = useState<string[]>([])
	const [loading, setLoading] = useState(false)
	const [, setTabsRestored] = useState(false)
	const [restoringTabs, setRestoringTabs] = useState(true)
	/** The restore the pane starts with is over: a later read is of a conversation switched to. */
	const [firstRestoreOver, setFirstRestoreOver] = useState(false)
	if (!restoringTabs && !firstRestoreOver) setFirstRestoreOver(true)
	/** The number of the way this pane is on, and what hangs on that way. */
	const navigation = useRef(0)
	const paneWay = useRef(new PaneWay(navigation))
	/** The chat a new project is about to show, and the conversation last read to its end. */
	const [arrivingChat, setArrivingChat] = useState('')
	const [readConversation, setReadConversation] = useState('')
	/** The conversation last picked here, which takes words while it is read. */
	const [pickedChat, setPickedChat] = useState('')
	const pickedChatRef = useRef(pickedChat)
	pickedChatRef.current = pickedChat
	/** This pane has read a conversation: what comes to its front from now on was chosen. */
	const readOnce = useRef(false)
	// The project whose last Try again ended in the same failed state.
	const [stillFailingId, setStillFailingId] = useState('')
	const [tabRestoreAttempt, setTabRestoreAttempt] = useState(0)
	const [restoreAsked, setRestoreAsked] = useState(0)
	/** The restore was taken up again after another way failed: an error on screen is that way's. */
	const [restoreOwed, setRestoreOwed] = useState(false)
	const restoreNavigation = useRef(-1)
	// Opening the tab in front on start is the app's doing, not the person's: a click made
	// before it began is still wanted after it, and only the person's own navigation retires it.
	const navigationSuperseded = useCallback(
		(since: number) =>
			navigation.current !== since && navigation.current !== restoreNavigation.current,
		[],
	)
	// The tab whose restore a deliberate navigation retired before it ran: when that navigation ends, the
	// restore must not wake up and pull the screen back to that tab (a slow start shows this: a project
	// opened from the sidebar while the last tab was still being restored).
	const abandonedRestore = useRef('')
	const restoringNow = useRef(true)
	restoringNow.current = restoringTabs
	const abandonTabRestore = useCallback(() => {
		if (restoringNow.current) abandonedRestore.current = context.current.group.activeTabId || ''
		setRestoringTabs(false)
		setTabsRestored(true)
	}, [])
	/**
	 * The draft a project (`id`) opened on before it was known whether it has a chat, and the way that
	 * led there, until that is known or the person goes on. `tab` says that it had a tab here already.
	 */
	const [openedAhead, setOpenedAhead] = useState<{
		id: string
		draft: string
		generation: number
		tab: boolean
	}>()
	// What is typed after a project's name is pressed, until its chat has the box.
	const [, setTypedAheadMoves] = useState(0)
	const typedAheadPorts = useRef<TypedAheadPorts>(undefined as never)
	const [typedAhead] = useState(() => new TypedAhead(() => typedAheadPorts.current))
	/** And what is typed right after a press, until the box it leads to is drawn. */
	const writeEarly = useRef((_words: string, _to: string | undefined) => {})
	const [earlyKeys] = useState(
		() => new EarlyKeys((words, to) => writeEarly.current(words, to), macPlatform),
	)
	// What was done to such rows, which holds whatever the person opens or does meanwhile.
	const [rowActionsWaiting] = useState(() => new RowActionsWaiting())
	const [waitingTick, setWaitingTick] = useState(0)
	const forgetDeferred = useCallback(() => {
		if (paneWay.current.forget()) setWaitingTick((value) => value + 1)
	}, [])
	/** Ends the Enter that waits in the box in front, unless the way keeps that box. */
	const leaveBox = useRef((_keeps: readonly (string | undefined)[]) => {})
	/** What was asked of this pane's first conversation before it could be opened. */
	const askAhead = useRef(
		new AskAhead<Awaited<ReturnType<DesktopApi['openConversation']>>, ReturnType<typeof readBox>>(
			(read) =>
				tellEarly.current(read && { sessionId: read.sessionId, thread: threadOf(read.history) }),
		),
	)
	const tellEarly = useRef<ReturnType<typeof useEarlyConversation>[1]>(() => {})
	/**
	 * Every press that takes this pane somewhere starts here, and by that ends every older one: its
	 * answer is not waited for any more, an Enter that waited does not go, and words typed ahead go
	 * along or back. `keeps` is the box that stays or comes along. The pane keeps the tab it is
	 * restoring until a pressed conversation (`to`) is known to open here.
	 */
	const setOut = useCallback(
		(way: Way & { keeps?: string | undefined } = {}): number => {
			const generation = paneWay.current.begin()
			leaveBox.current([way.to, way.keeps])
			forgetDeferred()
			askAhead.current.drop()
			setRestoreOwed(false)
			// The older way can no longer say that its load is over; this one says so of its own.
			setLoading(false)
			earlyKeys.end()
			heldKeyboard.press(document.activeElement)
			setOpenedAhead(undefined)
			typedAhead.go(generation, way)
			if (way.to === undefined) abandonTabRestore()
			return generation
		},
		[abandonTabRestore, forgetDeferred, typedAhead, earlyKeys],
	)
	/**
	 * The one way back: that way ended without a place in this pane (it failed, was refused, or what
	 * it led to is in another pane or window), so the pane opens again what it had. Nothing happens
	 * once a newer press leads elsewhere, or where what it had is still whole.
	 */
	const turnBack = useCallback((generation: number) => {
		if (generation !== navigation.current) return
		setRestoreAsked((asked) => asked + 1)
		if (!activeSession.current && paneWay.current.back(generation, activeProjectId.current)) return
		abandonedRestore.current = ''
		missingActivation.current = null
		activation.current = null
		const front = catalogueRows.current.conversations.find(
			(item) => item.id === activeSession.current,
		)
		if (front) setProjectId(front.projectId)
		const tab = restoresNoTabRef.current ? '' : context.current.group.activeTabId
		if (!tab || (hydratedSession.current === tab && activeSession.current === tab)) return
		setRestoringTabs(true)
		setRestoreOwed(true)
		// Its first restore never ended: its box is drawn as at the start.
		if (!readOnce.current) setFirstRestoreOver(false)
	}, [])
	const closedTabs = useRef(new Set<string>())
	const providerGeneration = useRef(0)
	const harnessGeneration = useRef(0)
	const [harnessState, setHarnessState] = useState<{
		owner: string
		view: HarnessView
	}>()
	const [harnessBusy, setHarnessBusy] = useState(false)
	// The engine whose process the pending choice is starting; the trigger says so while it waits.
	const [startingEngine, setStartingEngine] = useState<HarnessView['selected']>()
	const harnessChoicePending = useRef(false)
	// A pane that is not a tab (a landing or a draft) while an engine choice settles on it: tab
	// restore must not take the pane away to open another tab or clear it.
	const paneHold = useRef('')
	const harnessChoiceFailure = useRef<{
		sessionId: string
		message: string
	} | null>(null)
	const [conversationSelection, setConversationSelection] = useState<{
		sessionId: string
		collection: ConversationCollection
	} | null>(null)
	const conversationCollection =
		conversationSelection?.sessionId === sessionId ? conversationSelection.collection : 'projects'
	const [railSection, setRailSection] = useState<
		'spaces' | 'customize' | 'scheduled' | 'projects' | 'library' | null
	>(null)
	const [navigationHistory, setNavigationHistory] = useState<{
		entries: HistoryPlace[]
		index: number
	}>({ entries: [], index: -1 })
	const historyReplay = useRef<string | null>(null)
	// The tab that was in front when Back returned to a home; it stays in the strip, not open.
	const [heldTab, setHeldTab] = useState<string>()
	/** The conversation in front, or the one opening, that the box this pane had on screen goes to. */
	const [madeFromHome, setMadeFromHome] = useState('')
	useEffect(() => {
		void projectId
		setMadeFromHome((made) => (made === sessionId ? made : ''))
	}, [projectId, sessionId])
	useEffect(() => {
		if (sessionId) setHeldTab(undefined)
	}, [sessionId])
	useEffect(() => paneWay.current.shows(projectId, sessionId), [projectId, sessionId])
	/** The pane shows its home over its tabs, from the home-screen start or from Back. */
	const homeOverTabs = paneAtHome({
		launch: startAtHome,
		held: heldTab,
		activeTabId: group.activeTabId,
		sessionId,
	})
	// The home-screen start brings no saved tab back, also once a new conversation is shown.
	const restoresNoTab = startAtHome || homeOverTabs
	const restoresNoTabRef = useRef(restoresNoTab)
	restoresNoTabRef.current = restoresNoTab
	const historyBusy = useRef(false)
	const [historyLoading, setHistoryLoading] = useState(false)
	const scheduledVisible = railSection === 'scheduled'
	const shownPlace = historyPlace({
		scheduled: scheduledVisible,
		projectId,
		sessionId,
		chatProject: Boolean(projects.find((item) => item.id === projectId)?.isChat),
		settled: projectsLoaded && !restoringTabs,
	})
	const placeKind = shownPlace?.view
	const historyProjectId = shownPlace?.view === 'conversation' ? shownPlace.projectId : ''
	const historySessionId = shownPlace?.view === 'conversation' ? shownPlace.sessionId : ''
	useEffect(() => {
		if (!placeKind) return
		const key = placeKind === 'scheduled' ? 'scheduled' : `${historyProjectId}/${historySessionId}`
		const replay = historyReplay.current === key
		historyReplay.current = null
		setNavigationHistory((previous) => {
			const current = previous.entries[previous.index]
			if (replay) return previous
			if (
				placeKind === 'scheduled'
					? current?.view === 'scheduled'
					: current?.view === 'conversation' &&
						current.projectId === historyProjectId &&
						current.sessionId === historySessionId
			)
				return previous
			const entry: HistoryPlace =
				placeKind === 'scheduled'
					? { view: 'scheduled' }
					: {
							view: 'conversation',
							projectId: historyProjectId,
							sessionId: historySessionId,
						}
			const entries = [...previous.entries.slice(0, previous.index + 1), entry].slice(-100)
			return { entries, index: entries.length - 1 }
		})
	}, [placeKind, historyProjectId, historySessionId])
	const [threads, setThreads] = useState<Record<string, ThreadState>>({})
	// A request that was answered or taken back takes what was written on its card with it.
	const openRequests = useRef(new Set<string>())
	useEffect(() => {
		const open = new Set(
			Object.values(threads).flatMap((item) => item.permissions.map((request) => request.id)),
		)
		for (const id of openRequests.current) if (!open.has(id)) forgetCardDrafts(id)
		openRequests.current = open
	}, [threads])
	// Display provenance is separate from write admission. A closed tab may show
	// its last loaded history while main refreshes it; it cannot reuse metadata.
	// One whose reply ended while its tab was closed is `behind`: that reply is not among its messages.
	const loadedHistory = useRef(
		new Map<string, { projectId: string; connection: number; behind?: true }>(),
	)
	const [historyDisplay, setHistoryDisplay] = useState<{
		sessionId: string
		saved: boolean
		refreshing: boolean
		pending?: boolean
		/** Its newest messages, told before it is read: drawn while all else waits for that. */
		told?: EarlyConversation
	} | null>(null)
	const threadsRef = useRef(threads)
	threadsRef.current = threads
	const [drafts, setDrafts] = useState<Record<string, string>>({})
	const draftsRef = useRef<Record<string, string>>({})
	const draftEditRevisions = useRef(new Map<string, number>())
	/** A whole text put in a box, with whether it is a command line: one is never set without the other. */
	const putInBox = useCallback((owner: string, box: BoxText) => {
		markCommand(viewState, owner, box.shell)
		draftsRef.current[owner] = box.words
		setDrafts((all) => ({ ...all, [owner]: box.words }))
		return box.words
	}, [])
	/**
	 * Words the app's main process already saved for a box, as the box shows them: a command's record
	 * is the command, on a command line.
	 */
	const showInBox = useCallback(
		(owner: string, saved: string) => {
			const words = putInBox(owner, boxWith('', saved, 'ahead'))
			if (words !== saved) void api.saveDraft(owner, words).catch(() => undefined)
			return words
		},
		[api, putInBox],
	)
	// A conversation that left this pane may be written in elsewhere: what is stored is read when it
	// comes back.
	const draftTabs = useRef(group.tabs)
	useEffect(() => {
		const departed = draftTabs.current.filter((id) => !group.tabs.includes(id))
		for (const id of departed) delete draftsRef.current[id]
		if (departed.length) setReadConversation((id) => (departed.includes(id) ? '' : id))
		draftTabs.current = group.tabs
	}, [group.tabs])
	const draftAdmissions = useRef(
		new Map<
			string,
			{
				prompt: string
				editRevision: number
				restored: boolean
				started: boolean
			}
		>(),
	)
	/** The draft a project row opened and the navigation that did it; New is not the screen then. */
	const projectLanding = useRef<{ session: string; generation: number } | null>(null)
	const snapshotRead = useRef<{
		generation: number
		sessionId: string
		events: DesktopEvent[]
		characters: number
		overflow: boolean
	} | null>(null)
	const activeSession = useRef('')
	activeSession.current = sessionId
	const activeProjectId = useRef('')
	const engineTimeoutNotices = useRef(new Map<string, string>())
	activeProjectId.current = projectId
	const editingQueue = useRef(new Set<string>())
	const [queueEditing, setQueueEditing] = useState<Record<string, boolean>>({})
	const [providers, setProviders] = useState<ProviderView>({
		available: [],
		selected: null,
	})
	const [providerOwner, setProviderOwner] = useState('')
	const [homeRead, setHomeRead] = useState<ProviderView>()
	const providerKey = JSON.stringify([projectId, sessionId])
	const providerReadOwner = useRef(providerKey)
	providerReadOwner.current = providerKey
	const [modelSettings, setModelSettings] = useState<{
		key: string
		value: ComposerModelSettings
	} | null>(null)
	const [pluginStates, setPluginStates] = useState<
		Record<string, { loading: boolean; value?: ComposerPluginInventory }>
	>({})
	const [sideOpen, setSideOpen] = useState(false)
	const [commandOpen, setCommandOpen] = useState(false)
	const conversationSearch = useConversationSearch(api, commandOpen)
	/** Find, open over one conversation, and over the archived one being looked at. */
	const [find, setFind] = useState<FindRequest & { sessionId: string }>()
	const [previewFind, setPreviewFind] = useState<FindRequest>()
	/** The conversation whose find bar is open, for the key handler. */
	const findOpenRef = useRef<string | undefined>(undefined)
	findOpenRef.current = find?.sessionId
	const commandTrigger = useRef<HTMLElement | null>(null)
	const commandRead = useRef(0)
	const [commandListing, setCommandListing] = useState({
		loading: false,
		notice: '',
	})
	const openCommands = useCallback(() => {
		commandTrigger.current =
			document.activeElement instanceof HTMLElement ? document.activeElement : null
		setCommandOpen(true)
	}, [])
	const [shortcutsOpen, setShortcutsOpen] = useState(false)
	const [whatsNewOpen, setWhatsNewOpen] = useState(false)
	const refreshCommands = useCallback(() => {
		if (!api) return
		const generation = ++commandRead.current
		const readable = projects.filter((item) => item.trusted && item.status === 'ready')
		const activities = readable.map((item) =>
			item.palId ? palCatalogueActivity.current.ticket(item.palId) : undefined,
		)
		setCommandListing({ loading: true, notice: '' })
		void Promise.allSettled(readable.map((item) => api.conversations(item.id))).then((results) => {
			if (generation !== commandRead.current) return
			for (const [index, result] of results.entries()) {
				const palId = readable[index]?.palId
				const activity = activities[index]
				if (!palId || activity === undefined) continue
				if (result.status === 'fulfilled') palCatalogueActivity.current.confirm(palId, activity)
				else palCatalogueActivity.current.changed(palId)
			}
			const rows = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
			const refreshed = readable
				.filter((_item, index) => results[index]?.status === 'fulfilled')
				.map((item) => item.id)
			noteListing(readable, results)
			setConversations((previous) => mergeConversationCatalogues(previous, rows, refreshed))
			const partial =
				readable.length < projects.length || results.some((result) => result.status === 'rejected')
			setCommandListing({
				loading: false,
				notice: partial ? 'Some conversations could not be loaded.' : '',
			})
		})
	}, [projects, api, noteListing])
	useEffect(() => {
		if (!commandOpen) return
		refreshCommands()
		return () => {
			commandRead.current += 1
		}
	}, [commandOpen, refreshCommands])
	const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches)
	useEffect(() => {
		const media = window.matchMedia('(max-width: 767px)')
		// The browser may take the keyboard off a control the narrow layout has hidden before the app
		// hears of the new width, so leaving a hidden control does not forget where the keyboard was.
		let held = document.activeElement
		const arrived = (event: FocusEvent) => {
			held = event.target as Element
		}
		const left = (event: FocusEvent) => {
			if (getComputedStyle(event.target as Element).visibility !== 'hidden') held = null
		}
		const update = () => {
			setMobile(media.matches)
			const focused = document.activeElement
			const from = focused && focused !== document.body ? focused : held
			if (!media.matches) setSideOpen(false)
			// The docked sidebar hides with the keyboard in it: its button takes over.
			else if (from?.closest('#namzu-sidebar'))
				document
					.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
					?.focus({ preventScroll: true })
		}
		document.addEventListener('focusin', arrived)
		document.addEventListener('focusout', left)
		media.addEventListener('change', update)
		return () => {
			document.removeEventListener('focusin', arrived)
			document.removeEventListener('focusout', left)
			media.removeEventListener('change', update)
		}
	}, [])
	const previousSideOpen = useRef(sideOpen)
	useEffect(() => {
		const wasOpen = previousSideOpen.current
		previousSideOpen.current = sideOpen
		if (!wasOpen || sideOpen || !mobile) return
		const focused = document.activeElement
		if (
			focused === document.body ||
			(focused instanceof HTMLElement && focused.closest('#namzu-sidebar'))
		)
			document
				.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
				?.focus({ preventScroll: true })
	}, [sideOpen, mobile])
	const setSideCollapsed = onSideCollapsedChange
	const toggleSidebar = useCallback(() => {
		if (window.matchMedia('(max-width: 767px)').matches) setSideOpen((value) => !value)
		else
			setSideCollapsed((value) => {
				viewState.setItem('namzu.sidebar-collapsed', String(!value))
				return !value
			})
	}, [setSideCollapsed])
	const previousCollapsed = useRef(sideCollapsed)
	useEffect(() => {
		if (previousCollapsed.current === sideCollapsed) return
		previousCollapsed.current = sideCollapsed
		if (window.matchMedia('(max-width: 767px)').matches) return
		const control = document.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
		control?.focus({ preventScroll: true })
	}, [sideCollapsed])
	const setAppearance = onAppearanceChange
	/** The task the Scheduled page opens as soon as its list has it (the created card's link). */
	const [scheduledFocus, setScheduledFocus] = useState<string>()
	// The project whose tasks the Scheduled page opens on, when a project's Schedules asked for it.
	const [scheduledProject, setScheduledProject] = useState<string>()
	const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
	const [settingsFocus, setSettingsFocus] = useState<string>()
	// Counts every ask to open Settings, so a repeated ask for the same row still reaches the dialog.
	const [settingsRequest, setSettingsRequest] = useState(0)
	const settingsSectionPending = useRef(false)
	/** Settings is a dialog over whatever is showing; nothing behind it changes. */
	const [settingsOpen, setSettingsOpen] = useState(false)
	const settingsOpenRef = useRef(settingsOpen)
	settingsOpenRef.current = settingsOpen
	/** The control that had the focus when Settings opened, so closing puts it back. */
	const settingsOpener = useRef<HTMLElement | null>(null)
	/** Customize replaces the conversation with a page of its own. */
	const pageOpen =
		railSection === 'customize' ||
		railSection === 'scheduled' ||
		railSection === 'projects' ||
		railSection === 'library'
	// Closed, the sidebar comes over the page from the window's left edge and from its button.
	const sidebarPeek = useSidebarPeek(
		focused && !frozen && !settingsOpen && (mobile ? !sideOpen : sideCollapsed),
	)
	/** The chip the Plugins page opens on: the one left last, for as long as the window lives. */
	const [pluginFilter, setPluginFilter] = useState<PluginFilter>('all')
	// Read at all times: it decides whether the strip of tabs or the bar stands above the conversation.
	const desktopSettings = useDesktopSettings(api, true)
	const commandShortcuts = desktopSettings.settings?.commandShortcuts
	const composerEnter = desktopSettings.settings?.composerEnter
	const asSent = useCallback(
		(line: string) =>
			withSendKey(
				line,
				sheetPlatform(navigator.platform) === 'darwin',
				commandShortcuts,
				composerEnter,
			),
		[commandShortcuts, composerEnter],
	)
	useAppearancePrefs(desktopSettings.settings)
	// The view's name as it was last chosen by key or palette, for a screen reader.
	const [viewSaid, setViewSaid] = useState('')
	const cycleTranscriptViewRef = useRef(() => {})
	cycleTranscriptViewRef.current = () => {
		const level = desktopSettings.settings?.transcriptDetail
		if (!level) return
		const next = nextTranscriptDetail(level)
		const name = {
			answers: 'Answers only',
			commands: 'Commands',
			everything: 'Everything',
		}[next]
		setViewSaid(`Transcript view: ${name}`)
		void desktopSettings.change({ transcriptDetail: next })
	}
	const tabsHint = useMemo(() => readShowTabsHint(viewState), [])
	const showTabs = desktopSettings.settings?.showConversationTabs ?? tabsHint
	const showTabsRef = useRef(showTabs)
	showTabsRef.current = showTabs
	useEffect(() => {
		if (desktopSettings.settings) writeShowTabsHint(viewState, showTabs)
	}, [desktopSettings.settings, showTabs])
	const desktopInfo = useDesktopInfo(
		api,
		settingsOpen && (settingsSection === 'about' || settingsSection === 'desktop'),
	)
	const updateInfo = useUpdateInfo(api, update?.state ?? NO_UPDATER, settingsOpen)
	const previousRailSection = useRef(railSection)
	useEffect(() => {
		const previous = previousRailSection.current
		previousRailSection.current = railSection
		if (
			(previous === 'customize' ||
				previous === 'scheduled' ||
				previous === 'projects' ||
				previous === 'library') &&
			railSection === null
		)
			input.current?.focus({ preventScroll: true })
	}, [railSection])
	// The panes beside the conversation are showing. What they hold is the layout below; this flag is
	// what a conversation switch or a new conversation clears, so a pane is never carried across.
	const [jobsOpen, setJobsOpen] = useState(false)
	const jobsOpenRef = useRef(jobsOpen)
	jobsOpenRef.current = jobsOpen
	// Which panes are open, where, and how big, remembered per conversation group.
	const [paneLayout, setPaneLayout] = useState<PaneLayout>(() =>
		readLayout(viewState, group.id, readSessionPanelOpen(viewState)),
	)
	const paneLayoutGroup = useRef(group.id)
	if (paneLayoutGroup.current !== group.id) {
		paneLayoutGroup.current = group.id
		setPaneLayout(readLayout(viewState, group.id, readSessionPanelOpen(viewState)))
	}
	const updatePaneLayout = useCallback(
		(change: (layout: PaneLayout) => PaneLayout) =>
			setPaneLayout((value) => {
				const next = change(value)
				if (next !== value) writeLayout(viewState, paneLayoutGroup.current, next)
				return next
			}),
		[],
	)
	// The pane the narrow overlay shows, and the page the Browser pane shows: not remembered.
	const [overlayPane, setOverlayPane] = useState<GridKind>()
	const [tasksFocus, setTasksFocus] = useState<TasksFocus>()
	const [terminalShown, setTerminalShown] = useState('')
	// The file a clicked reply row names; a fresh object each click, so the same row can be chosen again.
	// Tied to its conversation, so a switch never shows another conversation's file for a frame.
	const [changesFocusState, setChangesFocusState] = useState<{
		sessionId: string
		focus: { path?: string; turn?: number }
	}>()
	const changesFocus =
		changesFocusState?.sessionId === sessionId ? changesFocusState.focus : undefined
	const focusChangesFile = useCallback(
		(path: string | undefined, turn: number) =>
			setChangesFocusState({ sessionId, focus: { path, turn } }),
		[sessionId],
	)
	const clearChangesFocus = useCallback(() => setChangesFocusState(undefined), [])
	// Opening from a count shows what was counted: this conversation's edits.
	const showConversationChanges = () => setChangesFocusState({ sessionId, focus: {} })
	// The drawer opens from the details popover, so closing it returns focus to the popover's icon.
	const [limitsView, setLimitsViewState] = useState<LimitsNotification | undefined>(() =>
		readStoredLimits(viewState, Date.now()),
	)
	// What the account says is laid over what it last said, and kept so a restart does not start empty.
	const setLimitsView = useCallback((live: LimitsNotification) => {
		setLimitsViewState((before) => mergeLimits(before, live))
	}, [])
	// The write follows the state, outside the updater, which React may run twice.
	useEffect(() => {
		if (limitsView) writeStoredLimits(viewState, limitsView)
	}, [limitsView])
	// The conversation and files the dialog was opened for: what it shows does not move under the person.
	const [commitFor, setCommitFor] = useState<{
		sessionId: string
		paths: string[]
		staged?: true
		/** The added folder the commit is made in; absent for the project's own. */
		folder?: string
	}>()
	const [prFor, setPrFor] = useState<{ sessionId: string; paths: string[] }>()
	const commitTrigger = useRef<HTMLElement | null>(null)
	const [budgets, setBudgets] = useState(() => readBudgets(viewState))
	const sessionPanelOpen = paneLayout.sessionWanted
	const setSessionPanelOpen = useCallback(
		(open: boolean) => {
			updatePaneLayout((value) => setSessionWanted(value, open))
			// The last choice is what a conversation group with no layout of its own starts from.
			writeSessionPanelOpen(viewState, open)
		},
		[updatePaneLayout],
	)
	const [renamingConversation, setRenamingConversation] = useState<ConversationView>()
	const [undoingTurn, setUndoingTurn] = useState<{
		sessionId: string
		turnId: string
		redo?: boolean
	}>()
	const [rewinding, setRewinding] = useState<{
		view: ConversationView
		before: ForkPrompt
		both: boolean
	}>()
	// The conversations whose last message is back in the box, to be replaced by what is sent next.
	const [editing, setEditing] = useState<Record<string, EditingMessage>>({})
	const [restoreSupport, setRestoreSupport] = useState<{
		replace?: boolean
		inPlace?: boolean
		owner: string
		redo: boolean
		rewind: boolean
	}>()
	// The sidebar's Recents section shows its archived conversations for this window only.
	const [archiveView, setArchiveView] = useState<ArchiveView>('recents')
	const [restoringArchived, setRestoringArchived] = useState('')
	// Only a connected, trusted project can answer (main refuses the others); the rest are read as
	// each one connects and is trusted.
	const archivedProjects = useMemo(
		() =>
			projects.filter(
				(item) => !item.palId && !item.isChat && item.trusted && item.status === 'ready',
			),
		[projects],
	)
	const archived = useArchivedConversations(api, archivedProjects, archiveView)
	const removeArchiveRow = archived.remove
	const refreshArchive = archived.refresh
	// An approval about a conversation carries its id; the card says its title.
	const approvalNames = useMemo(
		() =>
			new Map([
				...(archived.load.status === 'ready' ? archived.load.rows : []).map(
					(item) => [item.id, item.title] as const,
				),
				...conversations.map((item) => [item.id, item.title] as const),
				...palNames,
			]),
		[archived.load, conversations, palNames],
	)
	const renameTrigger = useRef<HTMLElement | null>(null)
	const announce = useCallback((text: string) => void notify(text), [])
	const [git, setGit] = useState<{ projectId: string; value: ProjectGitView | null }>()
	const closeDetails = useCallback(() => {
		setJobsOpen(false)
	}, [])
	// A click on a notice shows the conversation: a pane that covers it steps back.
	useEffect(() => {
		if (!revealConversation || revealConversation !== sessionId || loading) return
		// A maximised pane only steps back. The request is kept until the layout that follows is drawn,
		// which may still cover the conversation.
		if (paneLayout.maximised) {
			updatePaneLayout((value) => setMaximised(value, undefined))
			return
		}
		setRevealConversation(null)
		// Read from the grid as drawn: `paneHidesChat` is a render behind it. A thread or a pane that
		// has the whole width closes.
		const drawn = paneRoot.current?.dataset
		if (drawn?.sessionFill !== undefined) setAgentPane(undefined)
		if (drawn?.paneMode === 'overlay') closeDetails()
	}, [revealConversation, sessionId, loading, paneLayout.maximised, updatePaneLayout, closeDetails])
	// A pane's close hands the keyboard back to the button that opened it.
	const focusPaneButton = useCallback((kind: PaneKind) => {
		requestAnimationFrame(() =>
			document
				.querySelector<HTMLButtonElement>(`[data-pane-button="${kind}"]`)
				?.focus({ preventScroll: true }),
		)
	}, [])
	// Read every few seconds while a panel wants it: an answer that says the same draws nothing.
	const [jobs, setJobs] = useKeptData<JobView[]>([])
	const [backgroundWork, setBackgroundWork] = useState<Record<string, BackgroundWorkStatus>>({})
	const backgroundWorkVersions = useRef(new Map<string, number>())
	const [jobsSessionId, setJobsSessionId] = useState('')
	const refreshJobs = useRef<(() => Promise<void>) | undefined>(undefined)
	const [jobsError, setJobsError] = useState('')
	const [jobsLoading, setJobsLoading] = useState(false)
	const [error, setError] = useState('')
	// Main starts what nobody looks at yet once the conversations of a start are on screen, or an
	// error is there in place of one.
	const sayRestored = useCallback(() => {
		void window.namzu.paneRestored?.(group.id)?.catch(() => undefined)
	}, [group.id])
	const startOver = firstRestoreOver || Boolean(error)
	useEffect(() => (startOver ? onceDrawn(sayRestored) : undefined), [startOver, sayRestored])
	// The cleaned original of the sentence in `error`, shown only behind Details.
	const [errorDetails, setErrorDetails] = useState<{ text: string; details: string }>()
	// What detection of a signed-out engine reads: the cleaned original, since its sentence is the clue.
	const rawError = errorDetails && errorDetails.text === error ? errorDetails.details : error
	// Enter pressed while files were still being added, the last message was still on its way, or the
	// conversation was not ready: the press is kept and the message goes by itself, where
	// `goesByItself` allows it. The ref is read by steps between renders.
	const [heldPress, setHeldPress] = useState<HeldPress>()
	const heldPressRef = useRef(heldPress)
	const keepPress = useCallback((next: HeldPress | undefined) => {
		heldPressRef.current = next
		setHeldPress(next)
	}, [])
	/** The box a "/model <name>" is being looked up for. */
	const nameAskedFor = useRef<{ owner: string }>(undefined)
	/** The box whose words were not sent, until they are sent, held again or gone. */
	const [placeDropped, setPlaceDropped] = useState<string>()
	/**
	 * The Enter that waits in `owner`'s box does not go by itself any more. Its words stay, and the
	 * box that has them now says so; so does a notice once that box is `left`.
	 */
	const endPress = useCallback(
		(owner: string | undefined, at = owner, left = at !== draftOwnerRef.current) => {
			if (owner === undefined || heldPressRef.current?.owner !== owner) return
			keepPress(undefined)
			setPlaceDropped(at)
			if (left) notify(PLACE_LEFT_LINE, { tone: 'warning' })
		},
		[keepPress],
	)
	const showError = useCallback((failure: unknown, context?: string) => {
		// The line above the box already says why: no error card over the conversation for it.
		if (failure instanceof ModelUnavailableRefusal) {
			notify(failure.message, { tone: 'warning' })
			return
		}
		const plain = plainError(failure, context)
		setError(plain.text)
		setErrorDetails(plain.details ? { text: plain.text, details: plain.details } : undefined)
	}, [])
	// A message or a file the box turned down is said by the box, and the conversation stays where
	// it is. A lost connection, a sign-in and a fault keep the card.
	const sayAtBox = useCallback(
		(failure: unknown, context: string, owner?: string) => {
			// What a kept press waited for did not come through: it does not send by itself. A
			// failure in another conversation leaves this one's press alone.
			endPress(owner ?? heldPressRef.current?.owner)
			const said = failure instanceof FilesRefused ? failure.message : refusalText(failure)
			if (said) notify(said, { tone: 'warning' })
			else showError(failure, context)
		},
		[showError, endPress],
	)
	// The conversation whose "Continue without this reply" failed, so the card also offers a copy.
	const [sending, setSending] = useState<Record<string, boolean>>({})
	const sendingRef = useRef(new Set<string>())
	/** Conversations whose message for the running reply is still being handed over. */
	const joiningReply = useRef(new Set<string>())
	// Messages drawn at Enter and not yet shown by their conversation. The ref is read by steps that
	// run between renders.
	const [outgoing, setOutgoing] = useState<readonly OutgoingMessage[]>(() =>
		readUnsentHome(viewState, `${windowId}:${group.id}`),
	)
	const outgoingRef = useRef(outgoing)
	// What a new conversation's box could not send has no conversation to wait in: kept here.
	useEffect(
		() => writeUnsentHome(viewState, `${windowId}:${group.id}`, outgoing),
		[outgoing, windowId, group.id],
	)
	const changeOutgoing = useCallback(
		(change: (all: readonly OutgoingMessage[]) => readonly OutgoingMessage[]) => {
			outgoingRef.current = change(outgoingRef.current)
			setOutgoing(outgoingRef.current)
		},
		[],
	)
	const dropOutgoing = useCallback(
		(id: string) => changeOutgoing((all) => all.filter((item) => item.id !== id)),
		[changeOutgoing],
	)
	// Sends the person stopped. Kept by id, apart from the drawn messages, which go once given back.
	const stoppedSends = useRef(new Set<string>())
	/** How often each conversation was stopped, for a message still on its way behind a reply. */
	const stopCounts = useRef(new Map<string, number>())
	// Stopped before there was a conversation to keep them in; kept once there is one.
	const unkeptSends = useRef(new Set<string>())
	const input = useRef<HTMLTextAreaElement>(null)
	// Reads what a global shortcut left for this window (Quick Entry lines, a voice request).
	const pullPendingRef = useRef<() => void>(() => undefined)
	// What a chosen menu or tray row does here; filled in once the actions exist.
	const runMenuCommandRef = useRef<(command: MenuCommand) => void>(() => undefined)
	const toldRunNotices = useRef(new Set<string>())
	// The runs a notice was shown for, by conversation: their task and folder.
	const runNoticeSessions = useRef(new Map<string, NoticedRun>())
	const transcript = useRef<HTMLDivElement>(null)
	const follow = useRef(true)
	// Where the reader stopped is kept with the rest of the conversation's view, so a restart
	// reopens it there and not where it was when something else last changed.
	const keepScrollPosition = useCallback(() => {
		if (context.current.frozen || openingHistory.current !== null) return
		try {
			writePresentation.current()
		} catch (failure) {
			showError(failure, 'save your view settings')
		}
	}, [showError])
	/** Unseen replies wait below their line, as the line's own look at the thread last said. */
	const [unreadWaiting, setUnreadWaiting] = useState(false)
	/** Said to a screen reader when a key or the button moves the reading. */
	const [readingSaid, setReadingSaid] = useState('')
	const project = projects.find((item) => item.id === projectId)
	// A folder that failed to open gets its own stage, which already carries the error text.
	const stage = project ? projectStage(project) : undefined
	/** No conversation is in front and nothing is made for one: the box has no project behind it. */
	const standIn = !project && !sessionId
	/** The pane shows a new conversation with no tab selected. */
	const atHome = !sessionId && !project?.palId
	/**
	 * It stands where the app put it, so the box stays also while the place is not ready. While a project
	 * connects it stands there however the person came: what is typed is for what the project opens.
	 */
	const homeShown = atHome && (standIn || boxPlace.current === projectId || stage === 'connecting')
	/** The project's own page (it failed, or waits for access) is in front, and has no box. */
	const pageWithoutBox = atHome && !homeShown && stage !== 'ready'
	/** No engine of the place can answer for the box's models, so the background host does. */
	const homeHosted =
		homeShown &&
		(!project || project.status === 'error' || (project.status === 'ready' && !project.trusted))
	// Terminal tabs share this pane's strip. The conversation side never sees them.
	const terminalById = new Map((terminalGroup?.tabs ?? []).map((tab) => [tab.id, tab]))
	const stripTerminals = (terminalGroup?.order ?? []).flatMap((id) => {
		const tab = terminalById.get(id)
		return tab ? [tab] : []
	})
	const activeTerminal =
		!startAtHome && terminalGroup?.activeId ? terminalById.get(terminalGroup.activeId) : undefined
	const terminalInFront = Boolean(activeTerminal)
	// A home shown over the tabs has no conversation in front, for the strip and for the keys.
	const activeConversationTab = homeOverTabs ? '' : group.activeTabId || sessionId
	const terminalBridge = terminalApi(window.namzu)
	const terminalReady = Boolean(
		terminalBridge &&
			window.namzu.openTerminal &&
			project?.trusted &&
			project.status === 'ready' &&
			!project.palId,
	)
	const terminalSessionsHere = terminalBridge ? terminalSessions(terminalBridge) : undefined
	const activeTabProject = projects.find(
		(item) =>
			item.id ===
			(
				conversations.find((row) => row.id === group.activeTabId) ??
				savedViews.find((row) => row.id === group.activeTabId)
			)?.projectId,
	)
	const boxInUse = boxGoesOn({
		activeTabId: group.activeTabId,
		sessionId,
		arriving: arrivingChat,
		read: readConversation,
		picked: pickedChat,
		failed: Boolean(error),
	})
	const restoreHold =
		restoreDecision({
			startupHome: restoresNoTab,
			activeTabId: group.activeTabId,
			restoring: restoringTabs,
			restored: firstRestoreOver,
			failed: Boolean(error) && !restoreOwed,
			boxInUse,
			tabProject: activeTabProject,
		}) === 'restore'
	// The restored tab's own box, on screen while its conversation is read, see `useRestoreBox`. Once
	// another conversation was pressed and waits for its project, what is typed is not for this one.
	const pressedAhead = paneWay.current.waiting?.view.id ?? ''
	const restoredBox = useRestoreBox({
		held: restoreHold && (!pressedAhead || pressedAhead === group.activeTabId),
		saved: savedViews.find((row) => row.id === group.activeTabId),
		folderKnown: Boolean(activeTabProject),
		api,
		words: draftsRef,
		setWords: (tab, words) => {
			draftsRef.current[tab] = words
			setDrafts((all) => ({ ...all, [tab]: words }))
		},
	})
	// The press of a name retires that restore; the box stays while it holds what is typed for the
	// pressed project.
	const restoreBox = restoredBox || (sessionId || pressedAhead ? '' : typedAhead.restoredFrom)
	// Its messages, once main has read them: drawn above that box in place of the stored words, while
	// all that is done to a conversation still waits for it to be opened.
	const [startEarly, setEarly] = useEarlyConversation(restoreBox, ({ sessionId: id }) => {
		const place = readingPlace(readWorkspacePresentation(viewState, id), {
			generation: navigation.current,
			sessionId: id,
		})
		follow.current = place?.follow ?? true
		pendingPresentationScroll.current = place
	})
	tellEarly.current = setEarly
	const early =
		startEarly ??
		(historyDisplay?.sessionId === sessionId && historyDisplay.pending
			? historyDisplay.told
			: undefined)
	const earlyRef = useRef(early)
	earlyRef.current = early
	/** The conversation whose messages stand in the transcript; none while a start draws in its place. */
	const messagesOf = restoreBox ? (early?.sessionId ?? '') : sessionId
	const messagesOfRef = useRef(messagesOf)
	messagesOfRef.current = messagesOf
	const transcriptScroll = useTranscriptScroll(
		messagesOf,
		transcript,
		follow,
		keepScrollPosition,
		threads[sessionId]?.running === true && threads[sessionId]?.stopReason === undefined,
		unreadWaiting,
	)
	// Where the reader went while it was only drawn is kept once it is the pane's own.
	const drawnEarly = Boolean(early)
	useEffect(() => (drawnEarly ? keepScrollPosition : undefined), [drawnEarly, keepScrollPosition])
	/** The restored tab that was written in before it was read, see the closing of a tab that is gone. */
	const writtenAhead = useRef('')
	const openErrorStage = stage === 'error'
	const conversation = conversations.find((item) => item.id === sessionId)
	const goalWorktree = useRef<WorktreeRequest | undefined>(undefined)
	const conversationGoal = useConversationGoal(
		api,
		sessionId,
		Boolean(
			conversation &&
				(conversation.harness ?? 'namzu') === 'namzu' &&
				project?.trusted &&
				project.status === 'ready',
		),
		goalWorktree,
	)
	// The folder this conversation's files, branch and terminals are read in: its own worktree, or
	// its project's.
	const workAt = workPlace(project, conversation)
	const placeTerminals = terminalsOfPlace(
		stripTerminals.filter((tab) => tab.projectId === project?.id),
		conversation,
		conversations,
	)
	const [worktreeSaved, setWorktreeSaved] = useStateKey(worktreeKey(project?.id ?? ''))
	const worktreeOn = worktreeSaved === '1'
	// The branch picked to start a project's next worktree from; none means the usual one.
	const [worktreeBase, setWorktreeBase] = useState<Record<string, string | undefined>>({})
	/** The boxes whose message is waiting for its worktree to be checked out. */
	const [makingWorktrees, setMakingWorktrees] = useState<readonly string[]>([])
	const [restoringWorktree, setRestoringWorktree] = useState<string>()
	// The Overview of a project: with the setting on it gets the Threads and Context panel.
	const overviewOn = useOverviewOn()
	const overviewHere = overviewOn && conversation?.overview === true && Boolean(api.listAgents)
	const overviews = useMemo(
		() =>
			conversations
				.filter((item) => item.overview === true)
				.map((item) => ({ projectId: item.projectId, id: item.id })),
		[conversations],
	)
	usePollThreadCounts(api, overviews, overviewOn)
	// An Overview opens with its panel showing, once for each conversation; closing it is remembered.
	// A workspace too narrow for a docked column (a window with the sidebar open counts only what is left
	// of it) would draw the panel as a card over the chat, so there it stays closed until the person opens it.
	useEffect(() => {
		if (!overviewHere || !sessionId) return
		const workspace = document.querySelector('.workspace')?.clientWidth
		const fits = overviewPanelFits(workspace || window.innerWidth)
		if (overviewPanelStep(viewState, { sessionId, open: sessionPanelOpen, fits }))
			setSessionPanelOpen(true)
	}, [overviewHere, sessionId, sessionPanelOpen, setSessionPanelOpen])
	const speech = useLocalSpeech(api, sessionId || undefined, desktopSettings.settings?.speaker)
	const historyPending = historyDisplay?.sessionId === sessionId && !!historyDisplay.pending
	const thread = historyPending ? emptyThread() : (threads[sessionId] ?? emptyThread())
	/** What is drawn early: the messages told, or the conversation itself once this pane holds it. */
	const earlyThread =
		early && sessionId === early.sessionId && !historyPending && threads[sessionId]
			? threads[sessionId]
			: early?.thread
	const earlyThreadRef = useRef(earlyThread)
	earlyThreadRef.current = earlyThread
	// The reply that was asked to find a file is over, or there was none: the offer stands again.
	useEffect(() => {
		if (finding && !finding.sending && finding.owner === sessionId && !thread.running)
			setFinding(undefined)
	}, [finding, sessionId, thread.running])
	const earlier = useEarlierMessages({
		api,
		sessionId,
		thread,
		onNotice: notify,
		onWhole: (id, messageId, whole) =>
			setThreads((all) => {
				const current = all[id]
				if (!current) return all
				return {
					...all,
					[id]: {
						...current,
						messages: current.messages.map((message) =>
							message.messageId === messageId && message.clipped
								? withWholeText(message, whole)
								: message,
						),
					},
				}
			}),
	})
	const previewEarlier = useEarlierMessages({
		api,
		sessionId: archivedPreview?.view.id ?? '',
		thread: archivedPreview?.thread,
		onNotice: notify,
		onWhole: (id, messageId, whole) =>
			setArchivedPreview((value) =>
				value?.view.id === id
					? {
							...value,
							thread: {
								...value.thread,
								messages: value.thread.messages.map((message) =>
									message.messageId === messageId && message.clipped
										? withWholeText(message, whole)
										: message,
								),
							},
						}
					: value,
			),
	})
	/** Reading back or jumping to a match: the view no longer follows the newest message. */
	const stopFollowing = useCallback(() => {
		follow.current = false
	}, [])
	/** The keyboard leaves the last message for the message box, where there is one to type in. */
	const focusBox = useCallback(() => {
		const box = input.current
		if (!box || box.disabled) return false
		box.focus()
		return true
	}, [])
	const jumps = useTranscriptJumps({
		owner: sessionId,
		scroller: transcript,
		earlier,
		stopFollowing,
		follow,
		following: transcriptScroll.following,
		say: setReadingSaid,
	})
	const chapters = useChapters(sessionId)
	/** Pins a reply to the rail at the side, or takes the pin off. */
	const pinAction = (message: ChatMessage, text: string) => {
		if (!sessionId || !pinnable(message)) return null
		const pinned = chapters.pinned(message)
		return (
			<MessageActionButton
				label={pinned ? 'Unpin chapter' : 'Pin as chapter'}
				pressed={pinned}
				onClick={() => chapters.toggle(message, text)}
				className="message-pin-action size-6"
			>
				{pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
			</MessageActionButton>
		)
	}
	/** The keys that move the reading or reach the composer; the newest closure of each render. */
	const keyCommandRef = useRef<(id: ReadingKey) => void>(() => {})
	useEffect(() => {
		setFind((value) => (value && value.sessionId !== sessionId ? undefined : value))
	}, [sessionId])
	// A search result opens at its words in the pane that shows the conversation.
	useEffect(() => {
		if (!sessionId) return
		const seek = () => {
			const query = takeFind(sessionId)
			if (query)
				setFind((value) => ({
					query,
					seek: true,
					request: (value?.request ?? 0) + 1,
					sessionId,
				}))
		}
		seek()
		return onFindAsked(seek)
	}, [sessionId])
	useEffect(() => {
		if (!archivedPreview) setPreviewFind(undefined)
	}, [archivedPreview])
	const previewBody = useRef<HTMLDivElement>(null)
	const backgroundDelegation = Object.values(thread.tools)
		.filter(
			(tool) =>
				tool.status === 'completed' &&
				!tool.historicalStatus &&
				tool.facts?.kind === 'delegate' &&
				(tool.facts.childStatus === 'running' || tool.facts.childStatus === 'pending'),
		)
		.at(-1)
	// The newest call that started or wrote to an agent: a new one asks the engine again, so a
	// finished agent the conversation wakes up shows as working.
	// A call still waiting on its agent reports the child, not yet the facts.
	const lastAgentTool = Object.values(thread.tools)
		.filter(
			(tool) =>
				tool.facts?.kind === 'delegate' ||
				tool.childSessionId !== undefined ||
				tool.title === 'send_message',
		)
		.at(-1)
	const backgroundAgents = useBackgroundAgents(
		api,
		sessionId,
		// Either changing asks again: an earlier background agent does not hide a newer call.
		agentEngine === sessionId && (backgroundDelegation ?? lastAgentTool)
			? `${backgroundDelegation?.toolCallId ?? ''} ${lastAgentTool?.toolCallId ?? ''}`
			: undefined,
	)
	const delegationActions = useMemo<DelegationActions | undefined>(
		() =>
			agentEngine === sessionId && sessionId
				? {
						live: backgroundAgents,
						open: (child, label) => setAgentPane({ owner: sessionId, child, label }),
						stop: async (child) => {
							try {
								const result = await api.stopAgent?.(sessionId, child)
								if (!result?.stopped) notify('This agent is no longer running.')
							} catch (failure) {
								showError(failure, 'stop delegated work')
							}
						},
					}
				: undefined,
		[agentEngine, sessionId, backgroundAgents, api, showError],
	)
	const agentChoices = useMemo(() => {
		const seen = new Set<string>()
		const rows: { child: string; title: string; running: boolean }[] = []
		for (const row of backgroundAgents?.values() ?? []) {
			if (!row.sessionId || seen.has(row.sessionId)) continue
			seen.add(row.sessionId)
			rows.push({ child: row.sessionId, title: row.title ?? 'Subagent', running: row.running })
		}
		return rows
	}, [backgroundAgents])
	const workingNow = agentEngine === sessionId ? workingAgents(backgroundAgents) : []
	// The first computer-use step with no decision model: offer, once, to set up a faster one.
	const decisionOffer = useComputerUseDecisionOffer(api, sessionId, thread.running)
	// "Set it up for me" hands the job to a conversation; the card (and Settings) show how it goes.
	const setupChat = useSetupChat(api)
	const decisionOfferCard =
		decisionOffer.stage.kind === 'hidden' && setupChat.state.kind === 'idle' ? undefined : (
			<ComputerUseDecisionOfferCard
				stage={decisionOffer.stage}
				controller={decisionOffer.controller}
				setup={setupChat}
				onOpenSettings={() => openSettingsRef.current('models')}
			/>
		)
	// The scheduler writes to a waiting run's conversation from outside: read it again when it moves.
	// A read that fails leaves what is on screen; the dock or the next opening reads it again.
	const rereadScheduled = async (id: string, waiting: boolean) => {
		if (!api.rereadScheduledConversation || !projectId) return
		const history = await api.rereadScheduledConversation(projectId, id, waiting)
		if (!history) return
		setThreads((all) => ({
			...all,
			[id]: {
				...emptyThread(),
				...history.thread,
				messages: history.messages,
				partial: history.partial,
				revision: Math.max(history.thread?.revision ?? 0, all[id]?.revision ?? 0),
			},
		}))
	}
	// What scheduled tasks made in this conversation reported back: rows in the transcript only.
	const postedResults = useScheduledResults(api, sessionId, thread.running)
	const scheduledRows = useMemo(() => resultRows(postedResults?.results ?? []), [postedResults])
	const openResultRun = async (result: ScheduleResultAnswer) => {
		if (!api.openScheduledRun || !result.sessionId) return
		const unopened = (opening?: ScheduledRunOpening) =>
			notify((opening && runOpeningNotice(opening)) || 'That run’s conversation did not open.', {
				tone: 'warning',
			})
		try {
			const opening = await askForRun(result.sessionId, result.folder)
			if (!opening) return
			if (opening.kind !== 'opened') return void unopened(opening)
			if (opening.restored) notify(RUN_RESTORED)
			updateProject(opening.project)
			setRailSection(null)
			await heldKeyboard.goOn(() => openConversation(opening.conversation))
		} catch {
			unopened()
		}
	}
	const scheduledDock =
		api.scheduleAsk && sessionId ? (
			<ScheduledRunDock key={sessionId} api={api} sessionId={sessionId} onMoved={rereadScheduled} />
		) : null
	const subagentChip =
		workingNow.length > 0 ? (
			<SubagentChip
				agents={workingNow}
				open={(child, label) => setAgentPane({ owner: sessionId, child, label })}
				stopAll={
					api.stopAgent
						? async () => {
								const asked = await Promise.allSettled(
									workingNow.map(async (row) => api.stopAgent?.(sessionId, row.sessionId ?? '')),
								)
								const failed = asked.find((answer) => answer.status === 'rejected')
								if (failed) showError(failed.reason, 'stop delegated work')
							}
						: undefined
				}
			/>
		) : undefined
	const sendToAgent = useMemo(
		() =>
			agentPane && agentMessaging === sessionId && agentPane.owner === sessionId && api.sendAgent
				? (message: string) => {
						const send = api.sendAgent
						return send
							? send(agentPane.owner, agentPane.child, message)
							: Promise.reject(new Error('Messaging an agent is unavailable.'))
					}
				: undefined,
		[agentPane, agentMessaging, sessionId, api],
	)
	const listening = useLocalListening(api)
	const pal = pals.find((item) => item.id === project?.palId)
	// A Pal row shows a marker from the moment the person messages it until they open it.
	const {
		collapsed: collapsedSections,
		setSectionCollapsed,
		filter,
		setRecentsFilter,
		view: sidebarView,
		setRecentsView,
	} = useSidebarSections(api)
	const { ids: unreadConversations, set: setConversationUnread } = useConversationUnread(api)
	const [unreadPals, setUnreadPals] = useState<ReadonlySet<string>>(() => new Set())
	const countedPalSends = useRef(new Set<string>())
	useEffect(() => {
		setUnreadPals((previous) =>
			unreadAfterSends(previous, countedPalSends.current, threads, pals, pal?.id),
		)
	}, [threads, pals, pal?.id])
	useEffect(() => {
		if (pal?.id) setUnreadPals((previous) => unreadAfterOpen(previous, pal.id))
	}, [pal?.id])
	const palStarts = usePalStarts(api, threads, pals, pal?.id)
	// What this PC needs before a Pal's computer can run (Windows only; otherwise nothing changes).
	const palSetup = usePalComputerSetup(api)
	const [setupConsentPal, setSetupConsentPal] = useState<string | null>(null)
	const startMessagesAfterSetup = useRef(new Set<string>())
	const [startFailures, setStartFailures] = useState<Record<string, { details?: string }>>({})
	const setupActive = useRef(false)
	setupActive.current = palSetup.state?.available === true
	const palMarkers = useMemo(
		() => new Map(pals.map((item) => [item.id, palMarker(item.name, palStarts.entries[item.id])])),
		[pals, palStarts.entries],
	)
	// A failed start belongs to the moment it happened: once the Pal's computer is in another state,
	// the old failure is hidden instead of read as current. The messages keep waiting.
	const failureComputer = useRef(new Map<string, string>())
	useEffect(() => {
		for (const item of pals) {
			const entry = palStarts.entries[item.id]
			const failed = (entry?.view?.state === 'failed' && !entry.failureHidden) || entry?.error
			if (!failed) {
				failureComputer.current.delete(item.id)
				continue
			}
			const computer = palComputers[item.id]
			const state = `${computer?.status ?? ''}|${computer?.notice ?? ''}`
			const seen = failureComputer.current.get(item.id)
			if (seen === undefined) failureComputer.current.set(item.id, state)
			else if (seen !== state) {
				failureComputer.current.delete(item.id)
				palStarts.clearFailure(item.id)
			}
		}
	}, [pals, palStarts.entries, palStarts.clearFailure, palComputers])
	const palRunning = useMemo(
		() =>
			new Set(
				pals
					.filter((item) => palStarts.entries[item.id]?.view?.state === 'reading')
					.map((item) => item.name),
			),
		[pals, palStarts.entries],
	)
	// Main keeps the markers, so a restart brings them back. `savedUnread` is what main holds now.
	const savedUnread = useRef<ReadonlySet<string> | undefined>(undefined)
	const openPalIdRef = useRef(pal?.id)
	openPalIdRef.current = pal?.id
	useEffect(() => {
		if (!api.palUnread) {
			savedUnread.current = new Set()
			return
		}
		let current = true
		void api
			.palUnread()
			.then((ids) => {
				if (!current) return
				savedUnread.current = new Set(ids)
				setUnreadPals((previous) => {
					const next = new Set(previous)
					for (const id of ids) if (id !== openPalIdRef.current) next.add(id)
					// Always a new set, so the sync below runs once even when nothing was added.
					return next
				})
			})
			.catch(() => {
				savedUnread.current = new Set()
				setUnreadPals((previous) => new Set(previous))
			})
		return () => {
			current = false
		}
	}, [api])
	useEffect(() => {
		const saved = savedUnread.current
		if (!saved || !api.setPalUnread) return
		const next = new Set(saved)
		for (const id of unreadPals) if (!saved.has(id)) next.add(id)
		for (const id of saved) if (!unreadPals.has(id)) next.delete(id)
		for (const id of next) if (!saved.has(id)) void api.setPalUnread(id, true).catch(() => {})
		for (const id of saved) if (!next.has(id)) void api.setPalUnread(id, false).catch(() => {})
		savedUnread.current = next
	}, [api, unreadPals])
	const palOperatorMessages = usePalOperatorMessages(
		api,
		sessionId,
		pal?.id,
		`${thread.turn}:${thread.running}`,
	)
	/** The Pal this conversation is with, known from the conversation itself before the Pals are read. */
	const palHere = project?.palId ?? conversation?.palId
	const palConversation = palHere !== undefined
	const detailsOpen = jobsOpen && !palConversation
	// Files belong to a trusted, ready project the person opened, or a chat's own scratch folder;
	// never the shared chat folder or a Pal's workspace.
	const projectFilesEnabled = Boolean(
		project?.trusted &&
			project.status === 'ready' &&
			(!project.isChat || project.scratch) &&
			!project.palId &&
			!palConversation &&
			api.readProjectFile &&
			api.listProjectDirectory,
	)
	// A conversation in the shared chats folder has no project, but it has its own folder: the Files
	// pane shows that folder, and the same Files calls take the conversation in place of a project.
	const conversationFiles = Boolean(
		!projectFilesEnabled &&
			sessionId &&
			project?.trusted &&
			project.status === 'ready' &&
			project.isChat &&
			!project.scratch &&
			!project.palId &&
			!palConversation &&
			api.readProjectFile &&
			api.listProjectDirectory,
	)
	const filesEnabled = projectFilesEnabled || conversationFiles
	// What the Files calls, the editor's drafts and their guard name the files by.
	const filesProjectId = conversationFiles ? conversationFilesId(sessionId) : workAt.id
	// The folders added beside the project's own: a whole path in one is a file of the project.
	const addedFolders = useAddedFolders(
		api,
		filesEnabled && !project?.isChat ? filesProjectId : undefined,
		`${settingsOpen} ${thread.running} ${jobsOpen} ${project?.status} ${thread.permissions.length}`,
	)
	const [panelTabsState, setPanelTabsState] = useState<{
		sessionId: string
		tabs: PanelTabsState
	}>({ sessionId: '', tabs: emptyPanelTabs })
	// The tabs are remembered per conversation, so a switch loads that conversation's tabs.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a conversation switch reloads them.
	useEffect(() => {
		setPanelTabsState((value) =>
			value.sessionId === sessionId
				? value
				: {
						sessionId,
						tabs: sessionId
							? readPanelTabs(
									viewState,
									sessionId,
									// Before tabs, the panel remembered which of the two it showed.
									readWorkspacePresentation(viewState, sessionId)?.panelTab === 'changes'
										? 'changes'
										: 'activity',
								)
							: emptyPanelTabs,
					},
		)
	}, [sessionId])
	const panelTabs = panelTabsState.sessionId === sessionId ? panelTabsState.tabs : emptyPanelTabs
	const updatePanelTabs = useCallback(
		(change: (state: PanelTabsState) => PanelTabsState) =>
			setPanelTabsState((value) => {
				const base = value.sessionId === sessionId ? value.tabs : emptyPanelTabs
				const tabs = change(base)
				if (sessionId && tabs !== base) writePanelTabs(viewState, sessionId, tabs)
				return { sessionId, tabs }
			}),
		[sessionId],
	)
	// A conversation that cannot show files never lists file tabs, though it keeps them stored.
	const filesTabs = useMemo(
		() => (filesEnabled ? filePaths(panelTabs) : []),
		[filesEnabled, panelTabs],
	)
	const activePath = filesEnabled ? activeFilePath(panelTabs) : undefined
	const fileEdits = useFileEdits(api)
	const guardFile = fileEdits.guard
	const projectIdForEdits = project?.id
	// What the conversation wrote, from the receipts the Changes panel reads.
	const outputsEnabled = Boolean(api.readSessionOutput && !palConversation && sessionId)
	// Result files a command or a tool made, found by the host when a turn ends.
	const [madeFiles, setMadeFiles] = useState<{ sessionId: string; files: MadeOutput[] }>()
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a turn ending or another conversation decides.
	useEffect(() => {
		const ask = api.madeSessionFiles
		if (!ask || !outputsEnabled || !sessionId || thread.running || historyPending) return
		let current = true
		ask(sessionId).then(
			(files) => current && setMadeFiles({ sessionId, files }),
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [sessionId, thread.running, historyPending, outputsEnabled])
	const made = madeFiles?.sessionId === sessionId ? madeFiles.files : undefined
	// Keyed on what names a file, so a streamed word does not rebuild the list or redraw the replies.
	// biome-ignore lint/correctness/useExhaustiveDependencies: outputFiles reads only these parts of the thread.
	const outputs = useMemo(
		() => (outputsEnabled ? outputFiles(thread, made, workAt.folder, conversationFiles) : []),
		[
			outputsEnabled,
			thread.timeline,
			thread.tools,
			thread.turns,
			thread.undo,
			made,
			workAt.folder,
			conversationFiles,
		],
	)
	const keyOfOutput = useCallback(
		(path: string) => outputKey(path, workAt.folder, conversationFiles),
		[workAt.folder, conversationFiles],
	)
	// The replies on a loaded earlier page have cards too, so theirs count the pages' files.
	// biome-ignore lint/correctness/useExhaustiveDependencies: as above; `outputs` stands for the thread's own.
	const replyOutputs = useMemo(() => {
		const all = joinedWork(earlier.pages, thread)
		const numbers = new Map(
			Object.entries(all.turns).flatMap(([turn, state]) =>
				state.turnId ? [[state.turnId, Number(turn)] as const] : [],
			),
		)
		return {
			outputs:
				outputsEnabled && earlier.pages.length
					? outputFiles({ ...all, undo: thread.undo }, made, workAt.folder, conversationFiles)
					: outputs,
			turnAt: (turnId: string) => numbers.get(turnId),
		}
	}, [earlier.pages, outputs, thread.turns])
	// The conversation's browser pages; a page a turn writes is opened in them by the effect below.
	const showTabRef = useRef<(tabId: string) => void>(() => undefined)
	const addImageRef = useRef<(conversation: string, image: AttachmentInput) => Promise<void>>(
		async () => undefined,
	)
	const browserPane = useBrowserPane(
		api,
		sessionId,
		(tabId) => showTabRef.current(tabId),
		(conversation, image) => addImageRef.current(conversation, image),
	)
	// "Auto-verify changes" is a choice of a conversation on this computer: the main process says
	// which have it.
	const autoVerifyOf =
		conversation && !conversation.palId && api.autoVerify && api.setAutoVerify ? sessionId : ''
	const autoVerify = useMemo(
		() =>
			autoVerifyOf
				? {
						read: async () => api.autoVerify?.(autoVerifyOf),
						write: async (on: boolean) => api.setAutoVerify?.(autoVerifyOf, on),
					}
				: undefined,
		[api, autoVerifyOf],
	)
	const browserActRef = useRef(browserPane?.act)
	browserActRef.current = browserPane?.act
	// The first time Namzu opens a tab of its own in a conversation, the Browser pane shows (as the Files
	// pane does for a page a turn wrote). It is only laid out: nothing takes focus from the composer.
	const agentTabsSeen = useRef(new Map<string, Set<string>>())
	const agentTabsRevealed = useRef(new Set<string>())
	const browserState = browserPane?.state
	const paneTurnRunning = thread.running
	// biome-ignore lint/correctness/useExhaustiveDependencies: the pane's state decides; a turn starting is read, not a trigger.
	useEffect(() => {
		if (!browserState || browserState.sessionId !== sessionId) return
		const ids = browserState.tabs.filter((tab) => tab.owner === 'agent').map((tab) => tab.id)
		const known = agentTabsSeen.current.get(sessionId)
		// A conversation opened again with agent tabs already there is not news, unless a turn is running.
		const fresh = known ? ids.filter((id) => !known.has(id)) : paneTurnRunning ? ids : []
		agentTabsSeen.current.set(sessionId, new Set([...(known ?? []), ...ids]))
		if (fresh.length === 0) return
		if (agentTabsRevealed.current.has(sessionId)) return
		agentTabsRevealed.current.add(sessionId)
		// Where the pane would cover the conversation (a narrow window) it stays shut: the card that
		// asks for a sign-in is in the conversation, and its Show the tab opens the page on purpose.
		const room = paneRoot.current?.clientWidth ?? window.innerWidth
		if (columnCapacity(room) === 0) return
		openPaneRef.current('browser')
	}, [browserState, sessionId])
	// Shows the tab Namzu is using, for a card that asks the person to do something in it.
	const showAgentTab = useCallback((tabId?: string) => {
		const tab = browserActRef.current && pickAgentTab(browserStateRef.current?.tabs ?? [], tabId)
		if (!tab) return
		browserActRef.current?.({ kind: 'select', tabId: tab.id })
		openPaneRef.current('browser')
	}, [])
	const browserStateRef = useRef(browserState)
	browserStateRef.current = browserState
	// Off, what a turn writes is remembered as seen but never opened by itself.
	const autoOpenRef = useRef(true)
	autoOpenRef.current = desktopSettings.settings?.autoOpenFiles ?? true
	// A link in a reply opens in the Browser pane while the setting is on and the pane can take it.
	const openLinksInBrowser = desktopSettings.settings?.openLinksInBrowser ?? true
	const openLocalLinksInBrowser = desktopSettings.settings?.openLocalLinksInBrowser ?? true
	const routeLink = useCallback(
		(url: string, click?: LinkClick): boolean => {
			const act = browserActRef.current
			if (!act) return false
			const tabs = browserStateRef.current?.tabs ?? []
			const match = matchingPersonTab(tabs, url)
			const atCap = tabs.filter((tab) => tab.owner === 'person').length >= MAX_BROWSER_TABS
			const inside = linkOpensInBrowser(url, openLinksInBrowser, openLocalLinksInBrowser)
			const decision = decideBrowserLink(click, inside, atCap, !!match)
			if (decision === 'external') return false
			if (decision === 'switchTab' && match) act({ kind: 'switch', tabId: match.id })
			else act({ kind: 'new', address: url })
			openPaneRef.current('browser')
			return true
		},
		[openLinksInBrowser, openLocalLinksInBrowser],
	)
	/** `byNamzu`: nobody asked for this page, so it opens without web access. */
	const openFileInBrowser = useCallback((path: string, byNamzu?: boolean) => {
		const act = browserActRef.current
		if (!act) return
		act(byNamzu === true ? { kind: 'open', path, byNamzu } : { kind: 'open', path })
		showAskedRef.current('browser')
	}, [])
	const canOpenFileInBrowser = !!browserPane
	const saveFileCopy = useCallback(
		(path: string) => {
			if (!api.saveSessionOutput || !sessionId) return
			api.saveSessionOutput(sessionId, path).catch((failure: unknown) => {
				announce(plainErrorText(failure, 'save a copy'))
			})
		},
		[api, sessionId, announce],
	)
	// Files this conversation wrote or shared that are not in its own folder, for the Files pane.
	const elsewhereOutputs = useMemo(
		() => (conversationFiles ? outputs.filter((file) => !splitScratchPath(file.path)) : []),
		[conversationFiles, outputs],
	)
	// A document a card or a link names opens in the Files pane, which reads Markdown as a page.
	const openOutputBeside = useCallback(
		(path: string, linked?: boolean) => {
			// The Files pane names files from the project folder; a handed-over file arrives absolute,
			// and the host decides whether it may be read.
			const ownFolder = conversationFiles ? splitScratchPath(path) : undefined
			const inside =
				ownFolder?.relative ||
				outputToProjectPath(
					path,
					workAt.folder ? [workAt.folder] : [],
					/^[A-Za-z]:|^[\\/]{2}/.test(workAt.folder ?? '') ? 'win32' : 'posix',
				)
			const open = () => {
				updatePanelTabs((state) => openFileTab(state, inside, undefined, linked))
				showAskedRef.current('files')
			}
			guardFile(filesProjectId, inside === activePath ? undefined : activePath, open)
		},
		[updatePanelTabs, workAt.folder, guardFile, filesProjectId, activePath, conversationFiles],
	)
	// The Browser pane loads local files from the project's folder only.
	const browserShows = (file: OutputFile) =>
		outputOpensInBrowser(file) &&
		Boolean(browserActRef.current) &&
		!conversationFiles &&
		!isAbsoluteOutputPath(keyOfOutput(file.path))
	// A page or a picture opens in the Browser pane; a document, code or a file elsewhere in Files.
	const openOutput = (file: OutputFile, byNamzu?: boolean) => {
		if (browserShows(file)) openFileInBrowser(file.path, byNamzu === true)
		else openOutputBeside(file.path)
	}
	// Read through a ref, so that opening one file does not redraw every reply's cards.
	const openOutputBesideRef = useRef(openOutputBeside)
	openOutputBesideRef.current = openOutputBeside
	const openFromReply = useCallback((path: string) => openOutputBesideRef.current(path), [])
	const outputCardsValue = useMemo<OutputCardsContextValue | undefined>(
		() =>
			outputsEnabled && sessionId
				? {
						api,
						sessionId,
						projectPath: workAt.folder,
						outputs: replyOutputs.outputs,
						turnAt: replyOutputs.turnAt,
						keyOf: keyOfOutput,
						onOpen: openFromReply,
						onNotice: announce,
					}
				: undefined,
		[
			outputsEnabled,
			api,
			sessionId,
			workAt.folder,
			replyOutputs,
			keyOfOutput,
			openFromReply,
			announce,
		],
	)
	// What the conversation on screen has had a chance to open; another one starts afresh, but what
	// opened in it before stays opened.
	const openWatch = useRef<{ sessionId: string; watch: OpenWatch }>(undefined)
	const openedByItself = useRef(new Map<string, ReadonlySet<string>>())
	// A pane the person closed during a turn is not answered with another opening.
	const closedPaneInTurn = useRef(false)
	const openPaneRef = useRef<(kind: GridKind) => void>(() => undefined)
	const showAskedRef = useRef<(kind: GridKind) => void>(() => undefined)
	/** Passwords running commands are waiting for; the card belongs to the conversation on screen. */
	const secrets = useSecretPrompts(api.answerSecret, sessionId || undefined, api.secretPrompts)
	const hearSecret = secrets.hear
	/** Shows what a reply asked to have shown beside its conversation. */
	const openBesideRef = useRef<(target: OpenBesideTarget) => void>(() => undefined)
	/** What a reply asked to have shown while another conversation was on screen. */
	const openBesideWaiting = useRef(new Map<string, OpenBesideTarget[]>())
	// The conversations this window has had on screen or started: with the tab strip hidden, one
	// gone from is no longer among its tabs.
	const seenHere = useRef(new Set<string>())
	useEffect(() => {
		if (sessionId) seenHere.current.add(sessionId)
	}, [sessionId])
	useEffect(() => {
		const targets = sessionId ? openBesideWaiting.current.get(sessionId) : undefined
		if (!targets || historyPending) return
		openBesideWaiting.current.delete(sessionId)
		for (const target of targets) openBesideRef.current(target)
	}, [sessionId, historyPending])
	// True when the file did open.
	const openUnaskedRef = useRef<(file: OutputFile) => boolean>(() => false)
	useEffect(() => {
		if (!sessionId || historyPending) return
		const held =
			openWatch.current?.sessionId === sessionId
				? openWatch.current.watch
				: watchOutputs(outputs, openedByItself.current.get(sessionId))
		if (thread.running && !held.running) closedPaneInTurn.current = false
		const next = outputToOpen(held, outputs, thread.running)
		let watch = next.watch
		if (next.open && autoOpenRef.current && openUnaskedRef.current(next.open))
			watch = markOpened(watch, next.open.path)
		openWatch.current = { sessionId, watch }
		openedByItself.current.set(sessionId, watch.opened)
	}, [sessionId, outputs, thread.running, historyPending])
	/** Opens a pane (the panes are showing from here on) where the layout puts it. */
	const openPane = useCallback(
		(kind: GridKind, restore = false) => {
			const showing = restore || jobsOpenRef.current
			jobsOpenRef.current = true
			setJobsOpen(true)
			const height = paneRoot.current?.clientHeight ?? window.innerHeight
			updatePaneLayout((value) => showPane(value, kind, height, showing))
		},
		[updatePaneLayout],
	)
	openPaneRef.current = openPane
	// What the person asks to see is seen: in front where one pane lies over everything, and with the
	// Session pane closed where it leaves the columns no room.
	showAskedRef.current = (kind) => {
		const host = paneRoot.current
		const room = host?.clientWidth ?? 0
		const height = host?.clientHeight ?? window.innerHeight
		const next = showPane(paneLayout, kind, height, jobsOpenRef.current)
		openPane(kind)
		if (host?.dataset.paneMode === 'overlay') setOverlayPane(kind)
		if (room > 0 && next.sessionWanted && fitPanes(next, room, height).yielded)
			setSessionPanelOpen(false)
	}
	// A file opens by itself only beside the conversation, and never over what the person is doing.
	openUnaskedRef.current = (file) => {
		const host = paneRoot.current
		const room = host?.clientWidth ?? window.innerWidth
		if (columnCapacity(room) === 0 || closedPaneInTurn.current) return false
		const kind = browserShows(file) ? 'browser' : 'files'
		const height = host?.clientHeight ?? window.innerHeight
		const next = showPane(paneLayout, kind, height, jobsOpenRef.current)
		// Where the Session pane leaves no room for it, nothing is closed to show it.
		if (next.sessionWanted && fitPanes(next, room, height).yielded) return false
		if (cursorHeldInPane(document.activeElement, false, openKinds(next), kind)) return false
		// Opening another file over an unsaved one would ask the person what to do with it.
		if (
			kind === 'files' &&
			filesProjectId &&
			activePath &&
			fileEdits.drafts.has(fileDraftKey(filesProjectId, activePath))
		)
			return false
		openOutput(file, true)
		return true
	}
	// A tab the agent asks the person to see is put in front, beside the conversation or, in a window
	// too narrow for that, over it. A closed pane opens again. Nothing takes the keyboard.
	showTabRef.current = (tabId) => {
		const host = paneRoot.current
		const room = host?.clientWidth ?? window.innerWidth
		const overlaid = host?.dataset.paneMode === 'overlay' || columnCapacity(room) === 0
		const height = host?.clientHeight ?? window.innerHeight
		const next = showPane(paneLayout, 'browser', height, jobsOpenRef.current)
		if (cursorHeldInPane(document.activeElement, overlaid, openKinds(next))) return
		browserActRef.current?.({ kind: 'present', tabId })
		openPane('browser')
		setOverlayPane('browser')
		if (room > 0 && paneLayout.sessionWanted && fitPanes(next, room, height).yielded)
			setSessionPanelOpen(false)
	}
	const [referenceJump, setReferenceJump] = useState<ReferenceJump & { owner?: string }>()
	const referenceJumpSequence = useRef(0)
	/** Opens one file in the Files pane, as a tab. */
	const openProjectFile = useCallback(
		(path: string, line?: number, reference?: LineReference, linked?: boolean) => {
			guardFile(filesProjectId, reference || path !== activePath ? activePath : undefined, () => {
				setReferenceJump(
					reference
						? { reference, owner: sessionId, sequence: ++referenceJumpSequence.current }
						: undefined,
				)
				updatePanelTabs((state) => openFileTab(state, path, line, linked))
				showAskedRef.current('files')
			})
		},
		[updatePanelTabs, guardFile, filesProjectId, activePath, sessionId],
	)
	// Opens the Session pane: its list holds what the work in this conversation is doing.
	const openSessionPane = useCallback(() => setSessionPanelOpen(true), [setSessionPanelOpen])
	/** Opens the Background tasks pane, at one task or at its Finished section. */
	const openBackgroundWork = useCallback(
		(target?: { id?: string; finished?: boolean }) => {
			openPane('tasks')
			if (target) setTasksFocus((value) => ({ ...target, nonce: (value?.nonce ?? 0) + 1 }))
		},
		[openPane],
	)
	// A link in a reply opens like the file chip: an absolute path is a file the conversation made.
	const openLinkedFile = useCallback(
		(path: string, line?: number, system?: boolean, root?: string, linked?: boolean) => {
			const absolute = isAbsoluteOutputPath(tidyOutputPath(path, 'posix'))
			if (system) {
				// A conversation with no project has a folder of its own, which the host names.
				const folder = (conversationFiles ? root : workAt.folder) ?? ''
				const whole = absolute ? path : pathOnComputer(folder, path)
				if (sessionId)
					api.openSessionOutput?.(sessionId, whole, 'system').catch((failure: unknown) => {
						announce(plainErrorText(failure, 'open the file'))
					})
				return
			}
			if (!absolute || addedFolderHolding(addedFolders, path))
				openProjectFile(path, line, undefined, linked)
			else openOutputBeside(path, linked)
		},
		[
			api,
			sessionId,
			workAt.folder,
			conversationFiles,
			announce,
			openOutputBeside,
			openProjectFile,
			addedFolders,
		],
	)
	openBesideRef.current = (target) => {
		if ('file' in target) openLinkedFile(target.file, target.line)
		else if ('changes' in target) {
			showConversationChanges()
			showAskedRef.current('changes')
		} else showAskedRef.current('terminal')
	}
	const openLinkedRef = useRef(openLinkedFile)
	openLinkedRef.current = openLinkedFile
	const openFromLink = useCallback(
		(path: string, line?: number, system?: boolean, root?: string) =>
			openLinkedRef.current(path, line, system, root, true),
		[],
	)
	const editors = useEditors(api, filesEnabled)
	const linkCache = useMemo(
		() =>
			createLinkCache((id, refs) =>
				api.resolveProjectLinks ? api.resolveProjectLinks(id, refs) : Promise.resolve([]),
			),
		[api],
	)
	// Read when a file link's menu opens: handing these to the links would look every reply up again.
	const fileMenu = useRef<
		(path: string, line?: number, root?: string, folder?: boolean) => FileLinkAction[]
	>(() => [])
	// The message box's way of naming a file, as picking it with "@" does; absent while it cannot.
	const nameInBox = useRef<NameInBox | null>(null)
	fileMenu.current = (path, line, root, folder) => {
		if (!filesProjectId) return []
		// A file of an added folder is named the whole way and is still the project's own.
		const absolute =
			isAbsoluteOutputPath(tidyOutputPath(path, 'posix')) && !addedFolderHolding(addedFolders, path)
		const name = nameInBox.current
		return fileLinkActions(
			{
				path,
				line,
				absolute,
				root: conversationFiles ? root : workAt.folder,
				rootLater: conversationFiles
					? () =>
							Promise.resolve(api.projectFileIndex?.(filesProjectId)).then((found) => found?.root)
					: undefined,
				folder,
				// "@" lists the folder's own files, and no folders where the host has no files.
				addToMessage:
					name && !absolute && !(folder && project?.noHostFiles)
						? () => name(folder ? `${path}/` : path)
						: undefined,
				projectId: filesProjectId,
				sessionId,
				editors,
			},
			api,
			notify,
		)
	}
	const fileLinkMenu = useCallback(
		(path: string, line?: number, root?: string) => fileMenu.current(path, line, root),
		[],
	)
	const fileTreeMenu = useCallback(
		(path: string, folder: boolean) => fileMenu.current(path, undefined, undefined, folder),
		[],
	)
	const projectFiles = useMemo(
		() =>
			filesEnabled && filesProjectId && api.resolveProjectLinks
				? {
						resolve: async (refs: readonly string[]) => {
							const found = new Map(await linkCache.resolve(filesProjectId, refs))
							// A file this conversation made outside the project folder is a link too.
							const outside = refs
								.filter((ref) => !found.has(ref))
								.map((ref) => ({ ref, path: outputLinkPath(ref) }))
								.filter((item): item is { ref: string; path: string } => !!item.path)
							if (outside.length === 0 || !sessionId || !api.describeSessionOutputs) return found
							const describe = api.describeSessionOutputs
							const rows = await describeAll(
								(paths) => describe(sessionId, paths),
								outside.map((item) => item.path),
							).catch(() => [])
							const present = new Set(rows.filter((row) => !row.missing).map((row) => row.path))
							for (const item of outside)
								if (present.has(item.path)) found.set(item.ref, { ref: item.ref, path: item.path })
							return found
						},
						open: openFromLink,
						openInBrowser: canOpenFileInBrowser ? openFileInBrowser : undefined,
						actions: fileLinkMenu,
					}
				: null,
		[
			filesEnabled,
			filesProjectId,
			api,
			linkCache,
			sessionId,
			openFromLink,
			canOpenFileInBrowser,
			openFileInBrowser,
			fileLinkMenu,
		],
	)
	// The working tree is read through the host, for a trusted, ready project the person opened.
	const workingTree = useMemo(
		() =>
			filesEnabled && !project?.isChat && filesProjectId && api.projectChanges && api.projectDiff
				? {
						projectId: filesProjectId,
						changes: () => api.projectChanges?.(filesProjectId) ?? Promise.resolve(null),
						diff: (path: string) =>
							api.projectDiff?.(filesProjectId, path) ?? Promise.reject(new Error('Unavailable.')),
						compare: api.projectCompare
							? (request: ProjectCompareRequest) =>
									(api.projectCompare?.(filesProjectId, request) ?? Promise.resolve(null)).then(
										unlessSlow,
									)
							: undefined,
						createRepository:
							api.projectInitRepository && !project?.palId
								? () =>
										api.projectInitRepository?.(filesProjectId) ??
										Promise.reject(new Error('Unavailable.'))
								: undefined,
						index:
							api.projectIndexChanges && api.projectIndexDiff && api.projectChange
								? {
										changes: (scope: ChangeScope) =>
											api.projectIndexChanges?.(filesProjectId, scope) ?? Promise.resolve(null),
										diff: (scope: ChangeScope, path: string) =>
											api.projectIndexDiff?.(filesProjectId, scope, path) ??
											Promise.reject(new Error('Unavailable.')),
										change: (request: ChangeRequestView) =>
											api.projectChange?.(filesProjectId, request) ??
											Promise.reject(new Error('Unavailable.')),
									}
								: undefined,
					}
				: undefined,
		[filesEnabled, filesProjectId, api, project?.isChat, project?.palId],
	)
	/**
	 * Where this conversation is about to be read, for what it draws first: the end of a long one,
	 * or the message the reader was on. Nothing when the place is only a distance down the whole
	 * conversation: then all of it is drawn at once.
	 */
	const transcriptTail = (): { from?: string } | undefined => {
		// A message being read back to is not among the turns yet, so this draws all of them.
		const sought = soughtAnchor.current
		if (sought?.sessionId === messagesOf) return { from: sought.anchor.message }
		const kept = pendingPresentationScroll.current
		const here = kept?.sessionId === messagesOf ? kept : undefined
		if (here ? here.follow : follow.current) return {}
		return here?.anchor ? { from: here.anchor.message } : undefined
	}
	useLayoutEffect(() => {
		const pending = pendingPresentationScroll.current
		if (
			!pending ||
			pending.sessionId !== messagesOf ||
			pending.generation !== navigation.current ||
			(!early &&
				(historyPending ||
					// The transcript is not drawn yet; the frames below would run out waiting for it.
					restoreHold ||
					workDisclosureView.sessionId !== sessionId))
		)
			return
		// Saved words are put where they were left too, and the place is kept for main's history.
		const saved = historyDisplay?.sessionId === sessionId && historyDisplay.saved
		let second: number | undefined
		const apply = (complete: boolean) => {
			if (
				pendingPresentationScroll.current !== pending ||
				pending.generation !== navigation.current ||
				messagesOfRef.current !== pending.sessionId
			)
				return
			const node = transcript.current
			if (!node) return
			// Replies that came since the reader left open the conversation at its end.
			const latest = lastReplyId(
				(earlyThreadRef.current ?? threadsRef.current[pending.sessionId])?.messages,
			)
			if (!pending.follow && pending.latest && latest && latest !== pending.latest) {
				pending.follow = true
				transcriptScroll.pinNow()
			} else node.scrollTop = pending.scrollTop
			follow.current = pending.follow
			const { anchor } = pending
			const found = !anchor || pending.follow || showReadingAnchor(node, anchor)
			// Until it is opened its place is kept: the pages before it are read then, and what is
			// beside it is drawn once its project is there.
			if (complete && !early) {
				pendingPresentationScroll.current = null
				if (anchor && !found) {
					soughtAnchor.current = { ...pending, anchor, reads: 0 }
					setAnchorSearches((value) => value + 1)
				}
			}
		}
		// The transcript can mount a few frames after its history is ready (the page behind it is
		// still settling); wait for it, up to a second's worth of frames, instead of giving up.
		let first = 0
		const attempt = (left: number) => {
			first = requestAnimationFrame(() => {
				if (!transcript.current && left > 0) return attempt(left - 1)
				apply(false)
				if (!saved) second = requestAnimationFrame(() => apply(true))
			})
		}
		// Now, before anything is painted: the words must not be seen anywhere else first.
		apply(false)
		attempt(60)
		const narrowed = early && !pending.follow ? new ResizeObserver(() => apply(false)) : undefined
		if (transcript.current) narrowed?.observe(transcript.current)
		return () => {
			narrowed?.disconnect()
			cancelAnimationFrame(first)
			if (second !== undefined) cancelAnimationFrame(second)
		}
	}, [
		sessionId,
		messagesOf,
		early,
		historyPending,
		historyDisplay?.sessionId,
		historyDisplay?.saved,
		restoreHold,
		workDisclosureView,
		transcriptScroll.pinNow,
	])
	// Reads back one page at a time until the message a reader was on is drawn.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `anchorSearches` starts a search and the page count moves it on.
	useEffect(() => {
		const sought = soughtAnchor.current
		const node = transcript.current
		if (!sought || !node) return
		if (sought.sessionId !== sessionId || sought.generation !== navigation.current) {
			soughtAnchor.current = null
			return
		}
		if (earlier.loading) return
		if (showReadingAnchor(node, sought.anchor) || earlier.remaining <= 0 || earlier.failed) {
			soughtAnchor.current = null
			return
		}
		// A message that is gone for good does not read the whole history.
		if (sought.reads++ >= 40) {
			soughtAnchor.current = null
			return
		}
		follow.current = false
		void earlier.load()
	}, [sessionId, anchorSearches, earlier.pages.length, earlier.loading, earlier.failed])
	useLayoutEffect(() => {
		const node = transcript.current
		if (!node || !messagesOf) return
		const retire = () => {
			// Nothing to read is drawn yet: there is nowhere they could have moved to.
			if (!node.querySelector(transcriptRows)) return
			// The reader moved: a saved place no longer says where they want to be.
			if (soughtAnchor.current?.sessionId === messagesOf) soughtAnchor.current = null
			const pending = pendingPresentationScroll.current
			if (pending?.sessionId === messagesOf && messagesOfRef.current === messagesOf)
				pendingPresentationScroll.current = null
		}
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
			if (
				['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key) ||
				(event.target instanceof Element && readsHere(event.target, event.key))
			)
				retire()
		}
		// A press on the words, or a move to another message, is the reader reading where they are.
		const onPress = (event: PointerEvent) => {
			if (event.button === 0 && event.target instanceof Element && readsHere(event.target)) retire()
		}
		// A reader action on visible retained history supersedes its old saved offset.
		// Scroll events alone also come from layout and programmatic restoration.
		node.addEventListener('wheel', retire, { passive: true })
		node.addEventListener('touchmove', retire, { passive: true })
		node.addEventListener('keydown', onKey)
		node.addEventListener('pointerdown', onPress, { passive: true })
		node.addEventListener(readingEvent, retire)
		return () => {
			node.removeEventListener('wheel', retire)
			node.removeEventListener('touchmove', retire)
			node.removeEventListener('keydown', onKey)
			node.removeEventListener('pointerdown', onPress)
			node.removeEventListener(readingEvent, retire)
		}
	}, [messagesOf])
	useEffect(() => {
		if (
			!focused ||
			communicationOwner?.palId !== pal?.id ||
			communicationOwner?.sessionId !== sessionId
		)
			setCommunicationOwner(undefined)
	}, [focused, pal?.id, sessionId, communicationOwner])
	useEffect(() => {
		if (!pendingPalInbox || !focused || loading || !pal || pal.id !== pendingPalInbox || !sessionId)
			return
		setPendingPalInbox(undefined)
		communicationTrigger.current = null
		setCommunicationOwner({ palId: pal.id, sessionId, tab: 'inbox' })
	}, [pendingPalInbox, focused, loading, pal, sessionId])
	useEffect(() => {
		if (project?.id && !project?.palId) previousNormalProject.current = project.id
	}, [project?.id, project?.palId])
	// Promoting a new Pal conversation keeps its open views. Explicit session
	// navigation already closes them in openConversation; owner changes do here.
	const routeKey = JSON.stringify([projectId, railSection, palsPage])
	const previousRoute = useRef(routeKey)
	useEffect(() => {
		if (previousRoute.current !== routeKey) {
			previousRoute.current = routeKey
			if (railSection !== null || palsPage || palScreen?.palId !== project?.palId)
				setPalScreen(undefined)
		}
	}, [routeKey, railSection, palsPage, palScreen?.palId, project?.palId])
	useEffect(() => {
		if (!api.humanComputer) return
		let current = true
		void api.humanComputer().then(
			(value) => {
				if (current) setHumanComputer(value)
			},
			(failure) => {
				if (current) showError(failure, 'check this computer')
			},
		)
		return () => {
			current = false
		}
	}, [api, showError])
	const visibleJobs = jobsSessionId === sessionId ? jobs : []
	// The loaded earlier pages are part of what changed, so they are counted and reviewed too.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only these parts of the thread are read; the rest changes with every streamed word.
	const work = useMemo(
		() => joinedWork(earlier.pages, thread),
		[earlier.pages, thread.tools, thread.timeline, thread.turns, thread.messages],
	)
	// Also when a loaded page left edits out: a count is then not the whole.
	const changesPartial =
		earlier.remaining > 0 ||
		Boolean(thread.historyWorkPartial) ||
		earlier.pages.some((page) => page.historyWorkPartial)
	const changes = Object.values(work.tools).filter(
		(tool) => tool.status === 'completed' && receiptOf(tool),
	).length
	// A reply put fully back by Undo is off disk, so nothing counts it; a redo brings it back.
	const undoneKey = Object.entries(thread.undo ?? {})
		.filter(([, row]) => row.status === 'undone')
		.map(([turnId]) => turnId)
		.sort()
		.join()
	// biome-ignore lint/correctness/useExhaustiveDependencies: the keys stand for the finished edits, what was undone and the pages loaded.
	const undone = useMemo(
		() => undoneEdits({ ...work, ...(thread.undo ? { undo: thread.undo } : {}) }),
		[sessionId, changes, undoneKey, earlier.pages],
	)
	// Line totals compare whole files, so they are read only while someone is looking.
	// Also read for the top bar's changes button, so it follows the count of finished edits (a
	// finished edit is never revised) and not every streamed update.
	// The same files the Changes pane lists, so the two never disagree.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes` stands for the finished edits in work.tools.
	const totals = useMemo<ChangeTotals>(() => {
		if (changes === 0) return { added: 0, removed: 0, files: 0, cut: false }
		const files = reviewFiles({ tools: work.tools, timeline: work.timeline, undone })
		return { ...totalsOf(files), files: files.length }
	}, [sessionId, changes, undone, earlier.pages])
	const sources = useMemo(
		() => (sessionPanelOpen && !palConversation ? conversationSources(thread.messages) : []),
		[sessionPanelOpen, palConversation, thread.messages],
	)
	// What a Pal's conversation runs on, and whether it may, is in the Pal's own record: until that has
	// been read nothing is sent.
	// A Pal not in hand, because the list is still being read or could not be, says nothing about its
	// model: nothing is sent to it until the list has been read.
	const palUnread = palConversation && !pal && palsLoadFailed
	const palOnWay = palUnread || (palConversation && !pal && palsLoading)
	const providerReady = providerOwner === providerKey && !palOnWay
	// Until the engine has answered, the list kept from the last run is shown, marked as being checked.
	// Nothing is sent from it: a send waits for `providerReady`, which only the live answer sets.
	const keptProviders = useMemo<ProviderView | undefined>(() => {
		const kept = homeRead ?? seed?.providers
		return kept ? { ...kept, checking: true } : undefined
	}, [seed, homeRead])
	const activeProviders: ProviderView = providerReady
		? providers
		: (keptProviders ?? { available: [], selected: null })
	const harnessView = harnessState?.owner === providerKey ? harnessState.view : undefined
	const permissionEngine = palConversation
		? 'namzu'
		: (harnessView?.selected ?? conversation?.harness ?? 'namzu')
	const externalHarness = permissionEngine !== 'namzu'
	// The person's own commands and skills, for the "/" list; read again each time that list opens.
	const [ownCommands, setOwnCommands] = useState<{ key: string; value: DesktopCommands }>()
	const commandsWanted = Boolean(project?.trusted) && !palConversation && !externalHarness
	const commandsKey = `${project?.id ?? ''}:${sessionId}`
	const commandsKeyRef = useRef(commandsKey)
	commandsKeyRef.current = commandsKey
	const projectIdForCommands = project?.id
	const loadCommands = useCallback(() => {
		if (!commandsWanted || !projectIdForCommands || !api.listCommands) return
		const key = `${projectIdForCommands}:${sessionId}`
		api.listCommands(projectIdForCommands, sessionId || undefined).then(
			(value) => {
				if (commandsKeyRef.current === key) setOwnCommands({ key, value })
			},
			// The window's own rows stay; the next opening of the list reads again.
			() => undefined,
		)
	}, [api, commandsWanted, projectIdForCommands, sessionId])
	const listedCommands =
		commandsWanted && ownCommands?.key === commandsKey ? ownCommands.value : undefined
	const listMentions = api.listMentions?.bind(api)
	// What "@" names besides files, where "/" lists commands.
	const mentionNames =
		commandsWanted && projectIdForCommands && listMentions
			? () => listMentions(projectIdForCommands, sessionId || undefined)
			: undefined
	const sessionWork = externalHarness
		? ({ state: 'unavailable' } as const)
		: freshBackgroundWorkStatus(backgroundWork[sessionId])
	const needsAttention = sessionWork.state === 'known' && sessionWork.needsAttention
	// A chat without a project has no branch of its own to name.
	const branchProject =
		!palConversation && !externalHarness && !project?.isChat ? workAt.id : undefined
	const pullRequest = usePullRequest(api, branchProject, {
		enabled: Boolean(project?.trusted) && project?.status === 'ready',
		running: thread.running,
	})
	// What the pull request panel and the threads in Changes read and change.
	const prControl = prPanelControl(
		api,
		branchProject,
		(url) => void act(() => api.openExternal?.(url) ?? Promise.resolve()),
		externalHarness ? undefined : sessionId,
	)
	// The pull request's review threads stand in the diffs of Changes.
	const withThreads = (changes: ReactNode) => (
		<PrThreadsProvider
			projectId={branchProject}
			number={pullRequest?.pr?.number}
			control={prControl}
		>
			<ReviewFindingsNotes>{changes}</ReviewFindingsNotes>
		</PrThreadsProvider>
	)
	// The conversations a summary was asked for by hand, until it has been answered.
	const [summarisingByHand, setSummarisingByHand] = useState<readonly string[]>([])
	const contextPanelSource: ContextPanelSource | undefined =
		// Another engine does not report what its conversations hold, so it has no breakdown to open.
		palConversation || externalHarness || !sessionId || !api.contextUsage
			? undefined
			: {
					ask: (detail) => api.contextUsage?.(sessionId, detail) ?? Promise.resolve(null),
					compacting:
						thread.compaction?.state === 'running' || summarisingByHand.includes(sessionId),
					replying: thread.running || thread.permissions.some((request) => !outlivesTurn(request)),
					...(listedCommands?.compact && conversation && api.compactConversation
						? { summarise: () => void act(() => summarise(conversation.id, '')) }
						: {}),
					...(api.setAutoCompact
						? {
								setAutoCompact: async (provider, model, value) => {
									try {
										return (await api.setAutoCompact?.(sessionId, provider, model, value)) ?? null
									} catch (failure) {
										notify(plainErrorText(failure, 'change the summary size'), { tone: 'warning' })
										return null
									}
								},
							}
						: {}),
				}
	const detailsWork: SessionWork = externalHarness
		? { state: 'unavailable' }
		: jobsSessionId === sessionId && !jobsLoading && !jobsError
			? {
					state: 'known',
					running: visibleJobs.filter((job) => job.status === 'running').length,
					finished: visibleJobs.filter((job) => job.status !== 'running').length,
					needsAttention,
				}
			: sessionWork.state === 'known'
				? { state: 'known', running: sessionWork.runningCount, needsAttention }
				: jobsSessionId === sessionId && jobsError
					? { state: 'unavailable' }
					: { state: 'checking' }
	const gitProjectId =
		project && !palConversation && !project.isChat && project.trusted && project.status === 'ready'
			? workAt.id
			: undefined
	// Where connectors can be read and acted on: a conversation without a project has a workspace too.
	const connectorProjectId =
		project && !palConversation && !project.palId && project.trusted && project.status === 'ready'
			? workAt.id
			: undefined
	const openedAgent =
		agentPane?.owner === sessionId && agentEngine === sessionId ? agentPane : undefined
	// The chat shows one request at a time, the oldest, unless the person asked for a thread's own.
	const [frontRequest, setFrontRequest] = useState<string>()
	const waitingRequests = useRef(thread.permissions)
	waitingRequests.current = thread.permissions
	const shownPermissions = useMemo(() => {
		const front = thread.permissions.find((permission) => permission.id === frontRequest)
		return front
			? [front, ...thread.permissions.filter((permission) => permission !== front)]
			: thread.permissions
	}, [thread.permissions, frontRequest])
	// A thread waits for the person: its request is in this chat, which this brings into view.
	const answerThread = useCallback((child: string) => {
		setAgentPane(undefined)
		setFrontRequest(
			waitingRequests.current.find((permission) => permission.asker?.sessionId === child)?.id,
		)
		// The card is in the chat; bring it into view once the chat is back on screen.
		requestAnimationFrame(() =>
			document
				.querySelector('[data-chat-composer-body][data-approval="true"]')
				?.scrollIntoView?.({ block: 'center' }),
		)
	}, [])
	// The Start of a suggested thread sends the person's go; what it sends through is read at the press.
	const startThreadsRef = useRef<ThreadCardActions['start']>(async () => {})
	// The one thread the person started with a button, until its pane has opened or must not.
	const [awaitedThread, setAwaitedThread] = useState<{
		owner: string
		messageId: string
		generation: number
		stops: number
		panes: string
	}>()
	// What is open beside the conversation: after any change to it, nothing opens by itself.
	const openPanes = [
		agentPane?.child,
		sideChat?.key,
		paneLayout.sessionWanted,
		detailsOpen,
		paneLayout.maximised,
		...openKinds(paneLayout),
	].join('|')
	useEffect(() => {
		setAwaitedThread((request) => (request?.panes === openPanes ? request : undefined))
	}, [openPanes])
	useEffect(() => {
		setAwaitedThread((request) => (request?.owner === sessionId ? request : undefined))
	}, [sessionId])
	// In a project chat every thread a request started has its card under it.
	const cardsProject = project?.id
	const threadCards = useMemo<ThreadCardActions | null>(
		() =>
			overviewHere && cardsProject && sessionId
				? {
						api,
						overviewId: sessionId,
						projectId: cardsProject,
						open: (row) =>
							setAgentPane({
								owner: sessionId,
								child: row.id,
								label: row.title,
								...(row.name ? { thread: row.name } : {}),
							}),
						answer: answerThread,
						start: (message, one) => startThreadsRef.current(message, one),
					}
				: null,
		[overviewHere, cardsProject, sessionId, api, answerThread],
	)
	// A project's chat reads as the project itself in the header: its tile and name.
	const projectHeader = overviewHere && Boolean(project) && !project?.palId && !project?.isChat
	// The chat opens on a written welcome card, always at the top. A chat an older Namzu greeted
	// already begins with that greeting, so no card is stacked over it.
	const welcomeCard =
		projectHeader &&
		!(
			conversation?.greeted === true &&
			(historyPending || thread.messages[0]?.role === 'assistant')
		)
	// The session panel reads the project's tool servers only while it is open.
	// A conversation with nothing in it has no session yet: Session, Changes, Files and Background tasks
	// stay closed there (a Terminal or Browser pane stays), and come back with the conversation's own
	// layout once it has a message. An old conversation whose history is still loading keeps its layout.
	const panesNeedSession = !(
		overviewHere ||
		historyPending ||
		thread.messages.length > 0 ||
		thread.running ||
		pageOpen
	)
	const sessionPanelActive =
		sessionPanelOpen && !palConversation && Boolean(sessionId) && !panesNeedSession
	// Read again on the way back from the Plugins page, where a connector may have been switched.
	const mcp = useMcpServers(
		api,
		sessionPanelActive && railSection !== 'customize' ? gitProjectId : undefined,
	)
	const sessionServers: SessionServers =
		!project || project.isChat || externalHarness || !api.mcpServers
			? { state: 'hidden' }
			: !project.trusted
				? { state: 'untrusted' }
				: mcp.view
					? { state: 'known', view: mcp.view }
					: mcp.error
						? { state: 'hidden' }
						: { state: 'checking' }
	const jobsRunning = visibleJobs.some((job) => job.status === 'running')
	const tasksPaneOpen = detailsOpen && hasPane(paneLayout, 'tasks') && Boolean(sessionId)
	// A server's page, in a tab that shows it already or in a new one.
	const openServerPage = useCallback((url: string, afresh?: boolean) => {
		const act = browserActRef.current
		if (!act) return
		const tab = serverTab(browserStateRef.current?.tabs ?? [], url)
		act(tab ? { kind: 'select', tabId: tab.id } : { kind: 'new', address: url })
		// A tab left from before the server was run holds what it showed then.
		if (tab && afresh) act({ kind: 'reload' })
		openPaneRef.current('browser')
	}, [])
	// Read while something shows them: the pane's menu and cards, and the rows of the task lists.
	const devServers = useDevServers(
		api,
		conversation && !conversation.palId ? sessionId : '',
		(detailsOpen && hasPane(paneLayout, 'browser')) ||
			tasksPaneOpen ||
			(sessionPanelActive && jobsRunning),
		openServerPage,
		(failure) => sayAtBox(failure, 'run the server', draftOwnerRef.current),
	)
	const serverList = typeof devServers.view === 'object' ? devServers.view : undefined
	const listedJobs = useMemo(() => withServers(visibleJobs, serverList), [visibleJobs, serverList])
	const taskChoices = useTaskChoices(sessionId, listedJobs)
	// Cleared finished tasks stay out of the short list too, so it agrees with the pane.
	const panelJobs = useMemo(
		() => [...taskChoices.sections.running, ...taskChoices.sections.finished],
		[taskChoices.sections],
	)
	const backgroundJobs = useMemo(
		() => ({ known: jobsSessionId === sessionId && !jobsLoading && !jobsError, jobs: visibleJobs }),
		[jobsSessionId, sessionId, jobsLoading, jobsError, visibleJobs],
	)
	// The jobs are read while something shows them (the Session panel, the tasks pane), while this
	// conversation has started a background command, and while the engine says one runs.
	const hasBackgroundCommand = useMemo(
		() =>
			Object.values(thread.tools).some(
				(tool) =>
					(tool.facts?.kind === 'command' && tool.facts.background === true) ||
					// A workflow runs in the background too: its card reads the run while it goes.
					isWorkflowTool(tool),
			),
		[thread.tools],
	)
	// A new background command is a new job: it is read at once, so its row knows it runs.
	const backgroundCommandCount = useMemo(
		() =>
			Object.values(thread.tools).filter(
				(tool) => tool.facts?.kind === 'command' && tool.facts.background === true,
			).length,
		[thread.tools],
	)
	const jobsWanted =
		sessionPanelOpen ||
		tasksPaneOpen ||
		hasBackgroundCommand ||
		(sessionWork.state === 'known' && sessionWork.runningCount > 0)
	const clock = useClock((sessionPanelActive || tasksPaneOpen) && jobsRunning)
	const sessionPanelSummary = sessionPanelActive
		? sessionSummary({
				...(project
					? {
							project: {
								name: workAt.worktree?.name ?? project.name,
								path: workAt.folder ?? project.path,
								trusted: project.trusted,
								...(project.isChat ? { kind: 'chat' as const } : {}),
							},
						}
					: {}),
				git: git && git.projectId === gitProjectId ? git.value : null,
				usage: thread.usage,
				servers: sessionServers,
				totals,
				changesPartial,
				changesUndone: undone.size > 0,
				work: detailsWork,
			})
		: undefined
	// The vendor is asked when the usage popover opens, and at most once a minute.
	const limitsRefresher = useMemo(
		() =>
			api.refreshLimits && projectId
				? createLimitsRefresher({
						request: () => api.refreshLimits?.(projectId) ?? Promise.resolve(null),
						now: Date.now,
					})
				: undefined,
		[api, projectId],
	)
	// What Settings, Usage lists. A Pal conversation has no indicator but the account's numbers still exist.
	const onUsageReport = useMemo(
		() =>
			api.usageReport && projectId
				? (days: number, groupBy: UsageGroupBy) =>
						api.usageReport?.(projectId, days, groupBy) ?? Promise.resolve(null)
				: undefined,
		[api, projectId],
	)
	const usageSettings = useMemo<UsageLimitsControl>(
		() => ({
			view: limitsView,
			currentProvider: activeProviders.selected?.id,
			budgets,
			onBudget: (provider, usd) =>
				setBudgets((all) => {
					const next = { ...all }
					if (usd === undefined) delete next[provider]
					else next[provider] = usd
					writeBudgets(viewState, next)
					return next
				}),
			onOpen: () => {
				void limitsRefresher?.refresh()?.then(
					(view) => {
						if (view) setLimitsView(view)
					},
					() => {},
				)
				// Also when this opening asked for nothing new: an earlier request may still be out.
				return limitsRefresher?.latest()
			},
			// Refresh asks every account again at once (the host still answers a repeat within seconds from
			// its last reading).
			onRefresh: async () => {
				const view = await api.refreshLimits?.(projectId ?? '', true).catch(() => null)
				if (view) setLimitsView(view)
			},
			onSignIn: () => openSettingsRef.current('models', 'models'),
			...(onUsageReport ? { onReport: onUsageReport } : {}),
			now: Date.now,
		}),
		[
			onUsageReport,
			limitsView,
			activeProviders.selected?.id,
			budgets,
			limitsRefresher,
			setLimitsView,
			api,
			projectId,
		],
	)
	const usageLimits = useMemo<UsageLimitsControl | undefined>(
		() =>
			palConversation
				? undefined
				: {
						...usageSettings,
						onSeeAll: () => openSettingsRef.current('usage'),
					},
		[palConversation, usageSettings],
	)
	// Changes commits too, so what the conversation changed is also needed while that is open.
	const changesShown = detailsOpen && hasPane(paneLayout, 'changes')
	const commitPaths = useMemo(() => {
		if (!sessionPanelActive && !changesShown) return []
		const receipts = []
		for (const [id, tool] of Object.entries(work.tools)) {
			const receipt = !undone.has(id) && tool.status === 'completed' ? receiptOf(tool) : undefined
			if (receipt) receipts.push(receipt)
		}
		return changedPaths(receipts)
	}, [sessionPanelActive, changesShown, work.tools, undone])
	const commitState = commitButtonState({
		trusted: Boolean(project?.trusted),
		repository: Boolean(git && git.projectId === gitProjectId && git.value),
		running: thread.running,
	})
	const turnRunning = thread.running
	const readyToRestore = !frozen && project?.status === 'ready'
	useEffect(() => {
		if (!sessionId || !readyToRestore) return
		let current = true
		void api
			.turnRestoreSupport?.(sessionId)
			.then((support) => {
				if (current) setRestoreSupport({ owner: sessionId, ...support })
			})
			.catch(() => {
				if (current) setRestoreSupport(undefined)
			})
		return () => {
			current = false
		}
	}, [api, readyToRestore, sessionId])
	const canRedo = readyToRestore && restoreSupport?.owner === sessionId && restoreSupport.redo
	const canRewind =
		readyToRestore && restoreSupport?.owner === sessionId && restoreSupport.rewind && api.rewindCode
	const undoKept = useUndoKept(api.undoPreview, sessionId, thread.undo)
	// A settled turn may have written files; the open file and the tree read the disk again.
	const [{ tree: filesRefresh, preview: previewRefresh }, setFilesRefresh] = useState({
		tree: 0,
		preview: 0,
	})
	// What a change in the working tree shows beside the file in the Files pane: U for a file git has not
	// seen yet, M for one it has. Read when that pane is open, and again after each turn settles.
	const [fileMarks, setFileMarks] = useState<{ projectId: string; marks: Map<string, FileMark> }>()
	const filesPaneOpen = detailsOpen && hasPane(paneLayout, 'files')
	const watchedProject =
		filesEnabled && (filesPaneOpen || changesShown) ? filesProjectId : undefined
	const [expandedFileTree, setExpandedFileTree] = useState<{
		sessionId: string
		folders: readonly string[]
	}>()
	const setExpandedFileFolders = useCallback(
		(folders: readonly string[]) => setExpandedFileTree({ sessionId, folders }),
		[sessionId],
	)
	const watchFolders = useMemo(() => {
		// Only the project's own folder is watched; an added folder is read again when a reply ends.
		const fileFolders = filesPaneOpen
			? filesTabs.filter((tab) => !isAbsoluteOutputPath(tab)).map(parentOf)
			: []
		const treeFolders =
			filesPaneOpen && expandedFileTree?.sessionId === sessionId ? expandedFileTree.folders : []
		return [...new Set([...fileFolders, ...treeFolders])]
	}, [filesPaneOpen, filesTabs, expandedFileTree, sessionId])
	useLayoutEffect(() => {
		if (!watchedProject) return
		return api.onEvent((event) => {
			if (event.kind !== 'project-files-changed') return
			setFilesRefresh((value) =>
				refreshChangedFiles(
					value,
					watchedProject,
					activePath,
					event,
					/Win/.test(navigator.platform),
				),
			)
		})
	}, [api, watchedProject, activePath])
	useEffect(() => {
		void api.watchProjectFiles?.(watchedProject, watchFolders).catch(() => {})
	}, [api, watchedProject, watchFolders])
	useEffect(
		() => () => {
			void api.watchProjectFiles?.().catch(() => {})
		},
		[api],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a settled turn (filesRefresh) reads the tree again.
	useEffect(() => {
		if (!filesPaneOpen || !workingTree) return
		let current = true
		void workingTree
			.changes()
			.then((view) => {
				if (!current || !view) return
				const marks = new Map<string, FileMark>()
				for (const file of view.files) {
					if (file.status === 'deleted') continue
					marks.set(file.path, file.status === 'untracked' || file.status === 'added' ? 'U' : 'M')
				}
				setFileMarks({ projectId: workingTree.projectId, marks })
			})
			.catch(() => current && setFileMarks(undefined))
		return () => {
			current = false
		}
	}, [filesPaneOpen, workingTree, filesRefresh])
	// Folders given or taken away change what the tree lists.
	const addedKey = addedFolders.join('\n')
	// biome-ignore lint/correctness/useExhaustiveDependencies: the folders changing is what reads again.
	useEffect(() => {
		setFilesRefresh(refreshAllFiles)
	}, [addedKey])
	const repository = useRepositoryChoice(
		api,
		changesShown && workingTree ? filesProjectId : undefined,
		sessionId,
		`${settingsOpen} ${filesRefresh} ${addedKey}`,
	)
	const addedRepository = repository?.selected.folder
	const changesSource = useMemo(
		() =>
			addedRepository && filesProjectId
				? repositorySource(api, filesProjectId, addedRepository)
				: workingTree,
		[api, filesProjectId, addedRepository, workingTree],
	)
	const wasRunning = useRef(false)
	useEffect(() => {
		if (wasRunning.current && !turnRunning) setFilesRefresh(refreshAllFiles)
		wasRunning.current = turnRunning
	}, [turnRunning])
	// A commit or a switch is told by its project; a worktree's own branch moves with it.
	const gitMoves = useProjectMoves(gitProjectId) + useProjectMoves(project?.id)
	// Read when the popover opens, and again if a turn ends or the repository is moved from the app
	// while it is open. The host caches briefly.
	useEffect(() => {
		void turnRunning
		void gitMoves
		if (!sessionPanelOpen || !gitProjectId || !api.projectGit) return
		let current = true
		void api.projectGit(gitProjectId).then(
			(value) => {
				if (current) setGit({ projectId: gitProjectId, value })
			},
			() => {
				if (current) setGit({ projectId: gitProjectId, value: null })
			},
		)
		return () => {
			current = false
		}
	}, [sessionPanelOpen, gitProjectId, turnRunning, gitMoves, api])
	const normalTabs = group.tabs.map(
		(id): ConversationView =>
			conversations.find((item) => item.id === id) ??
			// A folder that is gone lists nothing, but the saved view of the tab still has its real title.
			savedViews.find((item) => item.id === id) ?? {
				id,
				projectId: '',
				title: 'Conversation',
				updatedAt: '',
			},
	)
	const composerHistory = useMemo(() => historyEntries(thread.messages), [thread.messages])
	const { running, stopReason, turn, timeline, tools, tasks } = thread
	const progress = useMemo(
		() => turnProgress({ running, stopReason, turn, timeline, tools, tasks }),
		[running, stopReason, turn, timeline, tools, tasks],
	)
	/** The box of this pane for a place, while there is no conversation. A chat's has no project. */
	const paneOwnerOf = (id: string) => {
		const chat = projects.find((item) => item.id === id)?.isChat
		return `project:${id && !chat ? id : NO_PROJECT_DRAFT}:workspace:${windowId}:${group.id}`
	}
	const paneOwner = paneOwnerOf(projectId)
	const paneOwnerRef = useRef(paneOwnerOf)
	paneOwnerRef.current = paneOwnerOf
	const draftOwner = sessionId || restoreBox || paneOwner
	const draftOwnerRef = useRef(draftOwner)
	draftOwnerRef.current = draftOwner
	/** The box whose "/" list was opened while its conversation was still coming back. */
	const [commandsAskedIn, setCommandsAskedIn] = useState<string>()
	// Coming back at a start, the engine reads the conversation first and the "/" list after it,
	// unless that list is open already.
	const commandsDue = !restoringTabs || commandsAskedIn === draftOwner
	useEffect(() => {
		if (commandsDue) loadCommands()
	}, [loadCommands, commandsDue])
	const askForCommands = () => {
		if (commandsDue) loadCommands()
		else setCommandsAskedIn(draftOwner)
	}
	useLayoutEffect(() => typedAhead.drawn())
	/** Where the box in front keeps those words; none while it writes its own. */
	const aheadKey = typedAhead.shownIn(draftOwner)
	/** Whose words the box in front shows, which is not the conversation in front while one is opening. */
	const boxOwner = aheadKey ?? draftOwner
	const boxDraft = drafts[boxOwner] ?? ''
	/** The same as of now; in the frame its words change hands, what it still draws. */
	const wordsInBox = () => draftsRef.current[boxOwner] ?? (aheadKey ? boxDraft : '')
	/** The conversation with the message on its way in it, for the transcript alone. */
	const sentThread = useMemo(
		() => withSent(thread, outgoing, draftOwner),
		[thread, outgoing, draftOwner],
	)
	const draft = drafts[draftOwner] ?? ''
	// An edit the engine refused stays in its editor, so the copy that did not go is not drawn too.
	const editedId = editing[sessionId]?.messageId
	const droppedEdits = useRef(new Set<string>())
	const refusedEdits = editedId
		? sentThread.messages.flatMap((message) =>
				message.unsent &&
				message.messageId &&
				sentMessages.get(message.messageId)?.replaces === editedId
					? // One that was cancelled says nothing about a later edit.
						droppedEdits.current.has(message.messageId)
						? []
						: [message.messageId]
					: [],
			)
		: []
	// A rewind not yet made: the conversation is drawn as it will stand once the box is sent.
	const awaited = usePendingRewind(sessionId)
	const drawnThread = rewindView(
		[...droppedEdits.current, ...refusedEdits].reduce(
			(view, id) => withoutUnsent(view, undefined, id),
			sentThread,
		),
		awaited,
	)
	const transcriptThread =
		early && earlyThread && earlyThread !== threads[sessionId] ? earlyThread : drawnThread
	const earlyView = early && savedViews.find((row) => row.id === early.sessionId)
	/** The project whose welcome card stands over the messages, from their first frame on. */
	const welcomeOver = early
		? overviewOn &&
			earlyView?.overview === true &&
			Boolean(api.listAgents) &&
			!activeTabProject?.palId &&
			!activeTabProject?.isChat &&
			!(earlyView.greeted === true && earlyThread?.messages[0]?.role === 'assistant')
			? activeTabProject
			: undefined
		: welcomeCard
			? project
			: undefined
	const earlyKept = useMemo(
		() => (early ? readWorkspacePresentation(viewState, early.sessionId) : null),
		[early],
	)
	const shownEarlier = useMemo(() => {
		if (!awaited?.before.earlier) return earlier
		const { messageId } = awaited.before
		const at = earlier.pages.findIndex((page) =>
			page.messages.some((message) => message.messageId === messageId),
		)
		const page = earlier.pages[at]
		return page
			? { ...earlier, pages: [...earlier.pages.slice(0, at), beforeMessage(page, messageId)] }
			: earlier
	}, [awaited, earlier])
	const loadedReplies = repliesOf([...shownEarlier.pages, drawnThread])
	// A chapter in what a waiting rewind or an edit leaves out has nowhere to go just now.
	const shownChapters = withoutLeftOut(
		chapters.chapters,
		repliesOf([...earlier.pages, thread]),
		loadedReplies,
	)
	// Conversations whose running reply was started by voice: its answer is read aloud when it ends.
	const voiceStarted = useRef(new Set<string>())
	// A dictation writes into the box the way typing does; this is filled in where that is.
	const dictationRef = useRef<{
		begin(owner: string): string
		write(owner: string, words: string): void
		tidy(owner: string, words: string): void
		remove(owner: string): void
	}>(undefined)
	const voice = useVoiceInput(api, draftOwner, Boolean(sessionId), {
		sent: (id) => voiceStarted.current.add(id),
		replyStopped: (id) => voiceStarted.current.delete(id),
		dictating: (owner) => dictationRef.current?.begin(owner),
		words: (owner, words) => dictationRef.current?.write(owner, words),
		cleaned: (owner, words) => dictationRef.current?.tidy(owner, words),
		cancelled: (owner) => dictationRef.current?.remove(owner),
		goesOn: (owner, place) => dictation.current?.owner === owner && dictation.current.box === place,
		holds: (owner) =>
			Boolean(
				draftsRef.current[
					dictation.current?.owner === owner ? dictation.current.box : owner
				]?.trim(),
			),
	})
	// biome-ignore lint/correctness/useExhaustiveDependencies: the box's words are what is waited for.
	useEffect(() => {
		// What was said about words in the box goes once the box is emptied.
		if (!wordsInBox().trim()) voice.boxEmptied()
	}, [voice.notice, boxDraft])
	useSpokenReplies({ sessionId, thread, speech, started: voiceStarted })
	useBargeIn(
		voice.phase,
		speech.playingMessageId !== undefined && speech.playingMessageId !== 'preview',
		speech.stop,
	)
	// The running dictation: what it wrote, and where the caret was left last.
	// `owner` is the name the take listens under, `box` the one whose words it writes.
	const dictation = useRef<{ owner: string; box: string; take: DictationTake; caret?: number }>(
		undefined,
	)
	// Where the caret goes once words the app wrote or took out are in the box.
	const dictationCaret = useRef<number | undefined>(undefined)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the new text is what the caret waits for.
	useLayoutEffect(() => {
		const at = dictationCaret.current
		if (at === undefined) return
		dictationCaret.current = undefined
		input.current?.setSelectionRange(at, at)
	}, [draft])
	const [lineSelection, setLineSelection] = useState<{ id: string; reference: LineReference }>()
	const selectLine = useCallback((id: string, reference?: LineReference) => {
		setLineSelection((current) =>
			reference ? { id, reference } : current?.id === id ? undefined : current,
		)
	}, [])
	const openReference = (reference: LineReference) => {
		if (reference.live) {
			const inProject = relativeToProject(reference.path, workAt.folder)
			if (reference.live !== 'file') return
			if (inProject) openProjectFile(inProject)
			else if (addedFolderHolding(addedFolders, reference.path))
				openProjectFile(reference.path.replaceAll('\\', '/'))
		} else if (reference.side) {
			// The comparison is read in the repository that holds the file.
			if (addedFolders.length > 0)
				viewState.setItem(
					`namzu.changes.repository.${sessionId}`,
					addedFolderHolding(addedFolders, reference.path) ?? '',
				)
			setReferenceJump({
				reference,
				owner: sessionId,
				sequence: ++referenceJumpSequence.current,
			})
			openPane('changes')
		} else openProjectFile(reference.path, reference.start, reference)
	}
	const [reviewAsk, setReviewAsk] = useState<{
		owner: string
		target?: ReviewTargetView
		from: HTMLElement | null
	}>()
	const [storedReviews, storeReviews] = useStateKey(`namzu.review.${project?.id ?? ''}`)
	const reviews = useMemo(() => readReviews(storedReviews), [storedReviews])
	// What a review reported, with what "Fix" and "Re-run" do; they are written further down.
	const findingsAsk = useRef<FindingsAsk>({})
	const reviewFindings = useReviewFindings({
		sessionId,
		thread: { ...work, running: thread.running },
		reviews,
		ask: findingsAsk,
	})
	/** Whether the box in front takes something put in it now; said where it does not. */
	const boxTakes = () => {
		const takes =
			(aheadKey !== undefined || draftReadable) &&
			!cliSurface &&
			!sendingRef.current.has(boxOwner) &&
			!editingQueue.current.has(boxOwner)
		if (!takes) announce('The message box can’t take a change right now.')
		return takes
	}
	const writeInBox = (next: (words: string) => string | undefined) => {
		if (!boxTakes()) return false
		const value = next(wordsInBox())
		if (value === undefined) return false
		changeBox(value)
		return true
	}
	const lineComments = useLineComments({
		owner: boxOwner,
		draft: boxDraft,
		write: writeInBox,
		open: openReference,
		refuse: announce,
	})
	const passageComments = usePassageComments({
		owner: boxOwner,
		draft: boxDraft,
		write: writeInBox,
		refuse: announce,
	})
	/** A comment half written for one box, and a dictation into it, go where that box's words go. */
	const moveComments = (from: string, to: string) => {
		lineComments.move(from, to)
		passageComments.move(from, to)
		const take = dictation.current
		if (take?.box === from) Object.assign(take, { box: to, caret: undefined })
	}
	// What a draft carries besides its words (files, message settings) is read once the project has
	// connected; until then there is no engine to check it against.
	const draftReadable = project
		? project.status !== 'connecting' && !project.missing
		: !sessionId && !projectId
	const attached = useAttachments(
		draftOwner,
		draftReadable && !historyPending,
		(failure, owner) => sayAtBox(failure, 'attach the file', owner),
		api,
	)
	// A picture of something the person pointed at on a page puts the cursor back in the message.
	// It rejects when the message did not take the picture, so what the person drew is kept.
	addImageRef.current = async (conversation, image) => {
		// Conversations side by side each hear of every picture; the one that holds it takes it.
		if (!group.tabs.includes(conversation) && !createdSessions.current.has(conversation)) return
		const known = new Set(attached.get(conversation).map((file) => file.id))
		await attached.addTo(conversation, [image]).catch((failure) => {
			sayAtBox(failure, 'attach the file', conversation)
			throw failure
		})
		if (!attached.get(conversation).some((file) => !known.has(file.id)))
			throw new Error('The picture wasn’t added because this message is full.')
		// The files changed: a kept press of Enter does not go, as for a file added at the box.
		filesTouched(conversation)
		if (image.context && conversation === activeSession.current) input.current?.focus()
	}
	// Counts the times this project's connection came back after it was down, so a read that failed
	// once is asked once more then (and not on a timer).
	const [reconnects, setReconnects] = useState(0)
	const lastStatus = useRef(project?.status)
	useEffect(() => {
		const before = lastStatus.current
		lastStatus.current = project?.status
		if (before && before !== 'ready' && project?.status === 'ready') setReconnects((n) => n + 1)
	}, [project?.status])
	const savedSettings = useDraftSettings(
		draftOwner,
		draftReadable && !historyPending,
		(failure) => showError(failure, 'save your message settings'),
		api,
		reconnects,
	)
	const savedOptions = resolveComposerSendOptions(savedSettings.value.options, palHere)
	// A saved Full access or Auto the engine's settings have since closed shows and sends the
	// conversation's starting mode instead; the effect below saves it so the note is said once.
	const closedMode = closedModeFallback(
		permissionEngine,
		savedOptions.permissionMode ?? 'prompt',
		project?.permissionModes,
		resolveComposerSendOptions(undefined, palHere).permissionMode ?? 'prompt',
	)
	const settings = closedMode ? { ...savedOptions, permissionMode: closedMode.mode } : savedOptions
	const [closedModeNote, setClosedModeNote] = useState<{ owner: string; text: string } | null>(null)
	const closedModeText = closedMode?.note
	const closedModeReady = !savedSettings.loading && !savedSettings.error
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a closed mode may save
	useEffect(() => {
		if (!closedModeText || !closedModeReady) return
		setClosedModeNote({ owner: draftOwner, text: closedModeText })
		void act(() => savedSettings.save(draftOwner, keepAuto({ choice, options: { ...settings } })))
	}, [closedModeText, closedModeReady, draftOwner])
	const choice = resolveComposerModelChoice({
		providers: activeProviders,
		draftChoice: savedSettings.value.choice,
		palModel: pal?.model,
		sessionId,
		palConversation,
		external: externalHarness,
		started: thread.messages.length > 0 || thread.running,
	})
	const composerModel =
		choice.provider && choice.model ? { provider: choice.provider, model: choice.model } : undefined
	const [replacedDismissed, setReplacedDismissed] = useState<string[]>(() =>
		readDismissed(viewState),
	)
	const [replacedHere, setReplacedHere] = useState<{ key: string; sessionId: string }>()
	const autoRouting = resolveAutoRouting({
		providers: activeProviders,
		saved: savedSettings.value.autoRouting,
		palConversation,
		engine: permissionEngine,
	})
	const replacedNotice =
		providerReady &&
		!savedSettings.loading &&
		!palConversation &&
		permissionEngine === 'namzu' &&
		// Auto picks for itself: a saved model it does not use stops nothing.
		!autoRouting.active
			? replacedModelNotice(
					activeProviders,
					savedSettings.value.choice,
					choice,
					thread.messages.length > 0 || thread.running,
				)
			: undefined
	const replacedShown = Boolean(
		replacedNotice &&
			// A conversation that cannot send says so for as long as that is true.
			(replacedNotice.own ||
				noticeVisible({
					key: replacedNotice.key,
					own: replacedNotice.own,
					dismissed: replacedDismissed,
					here: replacedHere,
					sessionId,
				})),
	)
	useEffect(() => {
		if (!providerReady) return
		const pruned = pruneDismissed(
			replacedDismissed,
			activeProviders.available.map((row) => row.id),
		)
		if (pruned.length === replacedDismissed.length) return
		setReplacedDismissed(pruned)
		writeDismissed(viewState, pruned)
	}, [providerReady, activeProviders, replacedDismissed])
	/** The settings to save with a change: the person's Auto choice rides along unless it is being set. */
	const keepAuto = (value: DraftSettings): DraftSettings => ({
		...(savedSettings.value.autoRouting !== undefined
			? { autoRouting: savedSettings.value.autoRouting }
			: {}),
		...(savedSettings.value.modelPending ? { modelPending: true as const } : {}),
		...value,
	})
	/** Applies the conversation's model the way a send does: Auto when it is on, else the picked model. */
	const applyRoute = (
		target: string,
		route: { provider: string; model: string },
		auto: boolean,
	): Promise<void> => {
		if (auto && api.selectAuto) return api.selectAuto(target)
		const select = () => api.selectProvider(target, route.provider, route.model)
		// A model that cannot be reached is not asked of the engine, and no other is put in its place.
		const blocked = blockedFor(route)
		if (!blocked) return select()
		return lookAgain(blocked).then((back) => {
			// A scheduled run's service being back does not make another model the run's.
			if (!back || blocked !== route.provider) throw new ModelUnavailableRefusal(activeProviders)
			return select()
		})
	}
	/** The service that keeps this conversation from sending on `route`, if one does. */
	const blockedFor = (route: { provider: string }) =>
		palConversation || externalHarness
			? undefined
			: blockedService(activeProviders, savedSettings.value.choice, route)
	/**
	 * Reads this conversation's services after the engine has looked at the computer anew: a program
	 * started or a sign-in made outside the app is there then. True when `provider` is back.
	 */
	const lookAgain = async (provider: string): Promise<boolean> => {
		if (!project) return false
		const owner = providerKey
		const epoch = providerGeneration.current
		const view = await api
			.providers(project.id, sessionId || undefined, true)
			.catch(() => undefined)
		if (!view || providerReadOwner.current !== owner || providerGeneration.current !== epoch)
			return false
		setProviders(view)
		setProviderOwner(owner)
		return view.available.some((row) => row.id === provider)
	}
	// Coming back to the app is when a program may have been started: look, while one is missing.
	const missingService = blockedFor(choice)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the read is this conversation's.
	useEffect(() => {
		if (!missingService) return
		const look = () => void lookAgain(missingService)
		window.addEventListener('focus', look)
		return () => window.removeEventListener('focus', look)
	}, [missingService, providerKey, project?.id])
	const choiceUnchosen =
		!palConversation &&
		isUnchosen({
			providers: activeProviders,
			draftChoice: savedSettings.value.choice,
			started: thread.messages.length > 0 || thread.running,
		})
	const modelId =
		choice.model ||
		activeProviders.available.find((provider) => provider.id === choice.provider)?.defaultModel ||
		''
	const modelSettingsKey = JSON.stringify([projectId, sessionId, choice.provider, modelId])
	// The engine offers a size for the model it runs; the box may already hold another for the next
	// message, or Auto, and then there is nothing to pick here.
	const contextPanelOfComposer: ContextPanelSource | undefined = contextPanelSource && {
		...contextPanelSource,
		route: autoRouting.active ? null : { provider: choice.provider, model: modelId },
	}
	const modelFacts = {
		name: (model: string) =>
			typeof window !== 'undefined' && window.namzu
				? modelCatalogueDisplayCacheForApi(window.namzu).nameOf('namzu', model)
				: undefined,
	}
	const modelSettingsBusy =
		harnessBusy ||
		loading ||
		restoringTabs ||
		savedSettings.loading ||
		Boolean(sending[draftOwner]) ||
		thread.running
	const modelSettingsRetry = useRef(new ReconnectRetry())
	const resumeJobs = useRef<(() => void) | undefined>(undefined)
	useEffect(() => {
		if (reconnects > 0) {
			modelSettingsRetry.current.reconnected()
			resumeJobs.current?.()
		}
	}, [reconnects])
	const capabilities = modelSettings?.key === modelSettingsKey ? modelSettings.value : null
	const warmSession = warmSessions.current.read(sessionId, projectId)
	if (warmSession) {
		if (providerReady) warmSession.providers = providers
		if (harnessView) warmSession.harness = harnessView
		if (capabilities && !settingsUnread(capabilities))
			warmSession.modelSettings.set(modelSettingsKey, capabilities)
	}
	const pluginsKey = modelSettingsKey
	// "Desktop | CLI": the CLI side opens the chosen engine's own command line in a terminal tab.
	const [surfacePref, setSurfacePref] = useState<EngineSurface>(() => {
		try {
			return viewState.getItem('namzu.surface') === 'cli' ? 'cli' : 'desktop'
		} catch {
			return 'desktop'
		}
	})
	const surfaceEngine = permissionEngine ?? harnessView?.selected ?? 'namzu'
	// The welcome card counts as the first item: a project chat has its pane buttons from the start, as it did with a written first message.
	const startedConversation = thread.messages.length > 0 || thread.running || welcomeCard
	const surfaceReason = project?.palId
		? 'This Pal runs in Desktop.'
		: !terminalReady
			? 'Open a trusted project to run this in a terminal.'
			: undefined
	const cliSurface = surfacePref === 'cli' && !surfaceReason && !startedConversation
	/** "!" in an empty box writes a command of the person's own, which the engine runs. */
	const shellOffered =
		project?.shell === true &&
		!palConversation &&
		!externalHarness &&
		!cliSurface &&
		Boolean(api.runShellCommand)
	const makingHere =
		!workAt.worktree &&
		(makingWorktrees.includes(draftOwner) || Boolean(conversation?.makingWorktree))
	// A new conversation in a Git project may be given a worktree of its own: one nothing was sent
	// in, on Namzu's own engine, and not taken to the terminal.
	const worktreeCandidate =
		api.restoreWorktree &&
		project?.worktrees &&
		project.trusted &&
		project.status === 'ready' &&
		!project.isChat &&
		!palConversation &&
		!externalHarness &&
		!cliSurface &&
		!workAt.worktree &&
		(!sessionId ||
			(conversation?.unsent === true &&
				!conversation.overview &&
				!thread.messages.some((message) => message.role === 'user' && !message.unsent) &&
				// A waiting message is released into the folder the conversation has: no switch beside it.
				(makingWorktrees.includes(draftOwner) || !thread.queuedItems.length)))
			? project.id
			: undefined
	const worktreeFrom = useWorktreeBase(api, worktreeCandidate, gitMoves)
	const worktreeShown = Boolean(
		worktreeCandidate && (worktreeFrom?.commit || (worktreeOn && worktreeFrom === undefined)),
	)
	// Asked for also while the repository is not read yet: a message never goes to the project folder
	// while the switch is on. The engine says why when there can be no worktree.
	const worktreeOption: { worktree?: WorktreeRequest } =
		worktreeShown && worktreeOn && worktreeCandidate
			? {
					worktree: worktreeBase[worktreeCandidate]
						? { baseBranch: worktreeBase[worktreeCandidate] }
						: {},
				}
			: {}
	goalWorktree.current = worktreeOption.worktree
	// A spoken message does not come from the box, so the host is told what the switch says.
	const spokenWorktree = worktreeOption.worktree
		? (worktreeOption.worktree.baseBranch ?? '')
		: undefined
	useEffect(() => {
		if (!sessionId) return
		void api
			.spokenWorktree?.(
				sessionId,
				spokenWorktree === undefined ? null : spokenWorktree ? { baseBranch: spokenWorktree } : {},
			)
			.catch(() => undefined)
	}, [api, sessionId, spokenWorktree])
	/** Runs a send, saying so while its worktree is made. */
	const whileMaking = async <T,>(owner: string, asked: boolean, run: () => Promise<T>) => {
		if (!asked) return run()
		setMakingWorktrees((all) => [...all, owner])
		try {
			return await run()
		} finally {
			setMakingWorktrees((all) => all.filter((item) => item !== owner))
		}
	}
	const computerSetup =
		api.macHelperPermissions &&
		!palConversation &&
		!externalHarness &&
		!cliSurface &&
		macHelperNeedsCheck(thread.computerBackend) ? (
			<MacHelperCard key={draftOwner} api={api} placement="chat" fallback={decisionOfferCard} />
		) : (
			decisionOfferCard
		)
	const surfaceControl: EngineSurfaceControl = {
		value: cliSurface ? 'cli' : 'desktop',
		onChange: (value) => {
			if (surfaceReason) return
			if (startedConversation) {
				if (value === 'cli') void act(() => openEngineTerminal())
				return
			}
			setSurfacePref(value)
			try {
				viewState.setItem('namzu.surface', value)
			} catch {
				/* The choice lasts for this window. */
			}
		},
		disabled: Boolean(surfaceReason),
		reason: surfaceReason,
		opensImmediately: startedConversation,
	}
	// A tab that opens beside or below the pane, or in a window of its own, joins this pane first,
	// then leaves as a move; the tab that was in front stays in front where it was.
	// The tab in front now: a terminal when one is, else the pane's active conversation.
	const frontTabNow = () =>
		(!startAtHome && terminalGroup?.activeId) || context.current.group.activeTabId
	const placeNewTab = async (tabId: string, place: NewTabPlacement | undefined, before: string) => {
		if (!place) return
		const groupId = context.current.group.id
		if (before && before !== tabId) await onAction({ kind: 'activate', groupId, tabId: before })
		if (place === 'window') onDetach(groupId, tabId)
		else onSplit(groupId, tabId, place)
	}
	/**
	 * `at`, where the shell replaces one of another place than the conversation's own. Answers
	 * whether a shell was opened.
	 */
	const openShellTerminal = async (place?: NewTabPlacement, at?: string) => {
		if (context.current.frozen || !project || !terminalReady || !window.namzu.openTerminal)
			return false
		// With a terminal in front, the new one opens where that one runs.
		const beside = at ?? (activeTerminal ? placeOfTerminal(activeTerminal) : undefined)
		if (makingHere && !beside) {
			notify(WORKTREE_STILL_MAKING)
			return false
		}
		const before = frontTabNow()
		if (!place) endOpening()
		const opened = await window.namzu.openTerminal(
			shellTerminalRequest(beside ?? workAt.id ?? project.id, group.id),
		)
		await placeNewTab(opened.terminal.id, place, before)
		return true
	}
	/** The outside engine's own sign-in, already running in a terminal tab: the person only follows its prompts. */
	const openSignInTerminal = async (engine: ExternalEngine) => {
		if (context.current.frozen || !project || !terminalReady || !window.namzu.openTerminal) return
		await window.namzu.openTerminal(signInTerminalRequest(engine, project.id, group.id))
	}
	const openConversationAt = async (place: NewTabPlacement) => {
		if (context.current.frozen) return
		const asked = navigation.current
		let destination = projectId
			? normalConversationProject(projects, projectId, previousNormalProject.current)
			: undefined
		if (destination?.status === 'connecting') {
			// The pane itself goes nowhere: what it has stays, and this one is made beside it. The wait
			// is not one of the pane's operations: a tab of it closes while a folder never answers.
			const { id } = destination
			const settled = await connectingProjects.settled(id)
			// Only one that has gone is passed over: no other takes the place of the one that was waited for.
			destination =
				settled ??
				normalConversationProject(catalogueRows.current.projects, id, previousNormalProject.current)
		}
		// The person went elsewhere while the project connected.
		if (asked !== navigation.current) return
		await act(async () => {
			let target = destination
			if (!target) {
				if (!api.openChat) throw new Error('Restart the desktop app to open a normal conversation.')
				target = await api.openChat()
				updateProject(target)
			}
			if (target.palId) throw new Error('A normal conversation cannot use a Pal workspace.')
			if (target.status === 'error') throw new Error('That project isn’t available right now.')
			if (!target.trusted || target.status !== 'ready')
				throw new Error('Trust this project to start a conversation.')
			previousNormalProject.current = target.id
			const before = frontTabNow()
			const view = await api.newConversation(target.id)
			upsertConversation(view)
			await onAction({ kind: 'open', tabId: view.id, groupId: context.current.group.id })
			await placeNewTab(view.id, place, before)
		})
	}
	const newTabMenuAction = (id: NewTabActionId, from?: TerminalTabView) => {
		const place = (value: string): NewTabPlacement =>
			value === 'right' ? 'right' : value === 'below' ? 'bottom' : 'window'
		if (id === 'conversation') return void act(newConversation)
		if (id === 'terminal') return void act(() => openShellTerminal())
		if (id === 'window') return void openConversationAt('window')
		const [kind, where] = id.split('-') as ['conversation' | 'terminal', string]
		if (kind === 'conversation') return void openConversationAt(place(where))
		return void act(() => openShellTerminal(place(where), from && placeOfTerminal(from)))
	}
	const openShellRef = useRef(openShellTerminal)
	openShellRef.current = openShellTerminal
	// A terminal for the Terminal pane. It joins the group behind the tab in front, so the
	// conversation stays in front and the pane shows the shell.
	/** `at`, where the shell replaces one of another place than the conversation's own. */
	const openTerminalInPane = async (at?: string) => {
		if (context.current.frozen || !project || !terminalReady || !window.namzu.openTerminal) return
		if (makingHere) return notify(WORKTREE_STILL_MAKING)
		// The host adds the shell behind the tab in front in one change, so the conversation never
		// loses the front and a shell opened right after cannot be overtaken by a late "put it back".
		const place = at ?? workAt.id ?? project.id
		const opened = await window.namzu.openTerminal(
			shellTerminalRequest(place, group.id, { background: true }),
		)
		setTerminalShown(opened.terminal.id)
	}
	const terminalStarting = useRef(false)
	// A line run from a reply's code box gets a terminal of its own: whether a shell already open is
	// at its prompt cannot be told, and what is typed into a running program goes to that program.
	const runInNewTerminal = async (key: string, command: string) => {
		const conversation = sessionId
		if (context.current.frozen || !project || !terminalReady || !window.namzu.openTerminal) return
		if (!terminalSessionsHere) return
		if (makingHere) return notify(WORKTREE_STILL_MAKING)
		showAskedRef.current('terminal')
		// A delegated thread holds the Session pane open; where that leaves the terminal no room, the
		// thread closes, so what was run is seen.
		const host = paneRoot.current
		const room = host?.clientWidth ?? 0
		const height = host?.clientHeight ?? window.innerHeight
		const next = showPane(paneLayout, 'terminal', height, jobsOpenRef.current)
		if (openedAgent && room > 0 && fitPanes({ ...next, sessionWanted: true }, room, height).yielded)
			setAgentPane(undefined)
		// This shell is the pane's: shown empty until it arrives, the pane must not start another.
		autoStartedFor.current = workAt.id
		const mark = crypto.randomUUID()
		const opened = await window.namzu.openTerminal(
			shellTerminalRequest(workAt.id ?? project.id, group.id, {
				background: true,
				run: { line: command, mark },
			}),
		)
		const tabId = opened.terminal.id
		terminalSessionsHere.get(tabId).follow(mark, commandRuns.start(key, { conversation, tabId }))
		setTerminalShown(tabId)
	}
	const commandStarting = useRef(false)
	const commandRef = useRef<Omit<CommandRunner, 'conversation' | 'shell'> | undefined>(undefined)
	commandRef.current = {
		run: (key, command) => {
			// One command of a conversation at a time, counted from the press.
			if (commandStarting.current || commandRuns.busy(sessionId)) return
			commandStarting.current = true
			void act(() => runInNewTerminal(key, command)).finally(() => {
				commandStarting.current = false
			})
		},
		stop: (tabId) => terminalSessionsHere?.peek(tabId)?.interrupt(),
		show: (tabId) => {
			showAskedRef.current('terminal')
			setTerminalShown(tabId)
		},
	}
	// The place a command from a reply would run: only once the conversation on screen is the one its
	// host has open, and its folder is there.
	const terminalPlace =
		terminalReady &&
		!restoringTabs &&
		!historyPending &&
		!(historyDisplay?.sessionId === sessionId && historyDisplay.saved) &&
		!makingHere &&
		!workAt.worktree?.missing
			? (workAt.id ?? project?.id)
			: undefined
	// Asked again each time that place comes back, and offered only once its host has said it can.
	const [commandsAt, setCommandsAt] = useState<{ place: string; shell: CommandShell }>()
	const terminalShell = desktopSettings.settings?.terminalShell
	// biome-ignore lint/correctness/useExhaustiveDependencies: the shell chosen in Settings decides the answer.
	useEffect(() => {
		setCommandsAt(undefined)
		if (!terminalPlace) return
		let current = true
		void window.namzu.terminalAvailability?.(terminalPlace).then(
			(answer) =>
				current &&
				answer.available &&
				answer.commands &&
				setCommandsAt({ place: terminalPlace, shell: answer.commands }),
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [terminalPlace, terminalShell])
	const commandsIn =
		terminalPlace && commandsAt?.place === terminalPlace && terminalSessionsHere
			? commandsAt.shell
			: undefined
	const commandRunner = useMemo(
		(): CommandRunner | null =>
			commandsIn
				? {
						conversation: sessionId,
						shell: commandsIn,
						run: (key, command) => commandRef.current?.run(key, command),
						stop: (tabId) => commandRef.current?.stop(tabId),
						show: (tabId) => commandRef.current?.show(tabId),
					}
				: null,
		[commandsIn, sessionId],
	)
	// What the panes' own buttons do: a pane closed that way stays closed for the turn.
	const updatePanesByHand = (change: (layout: PaneLayout) => PaneLayout) =>
		updatePaneLayout((value) => {
			const next = change(value)
			if (openKinds(next).length < openKinds(value).length) closedPaneInTurn.current = true
			return next
		})
	/** A pane button: opens its pane, or closes it when it is open. */
	const togglePaneKind = (kind: PaneKind, onShow?: () => void) => {
		// Hidden before the first message, so its shortcut does nothing either.
		if (!(startedConversation && !pageOpen) && !paneAvailableBeforeStart(kind)) return
		if (kind === 'session') {
			setSessionPanelOpen(!paneLayout.sessionWanted)
			return
		}
		// A window too narrow for columns draws one pane over the conversation. A button for a pane
		// that is open but behind the one in front brings it forward; only the front one closes.
		const host = paneRoot.current
		const overlayed = host?.dataset.paneMode === 'overlay'
		if (overlayed && hasPane(paneLayout, kind) && host?.dataset.paneFront !== kind) {
			onShow?.()
			setOverlayPane(kind)
			return
		}
		// The Session pane takes the room the columns would need and they are stored but not drawn: the
		// button of an open pane then shows it (the Session pane closes) rather than closing it unseen.
		const room = paneRoot.current?.clientWidth ?? 0
		const roomHeight = paneRoot.current?.clientHeight ?? window.innerHeight
		if (
			room > 0 &&
			paneLayout.sessionWanted &&
			detailsOpen &&
			hasPane(paneLayout, kind) &&
			fitPanes(paneLayout, room, roomHeight).yielded
		) {
			onShow?.()
			setSessionPanelOpen(false)
			return
		}
		if (detailsOpen && hasPane(paneLayout, kind)) {
			const close = () => {
				closedPaneInTurn.current = true
				updatePaneLayout((value) => closePane(value, kind))
				focusPaneButton(kind)
			}
			if (kind === 'files') guardFile(filesProjectId, activePath, close)
			else close()
			return
		}
		onShow?.()
		// The header's own button brings the panes back as they were left.
		openPane(kind, true)
		// A pane the person asks for is shown: where the Session pane leaves it no room, that pane closes.
		if (
			room > 0 &&
			paneLayout.sessionWanted &&
			fitPanes(placePane(paneLayout, kind, roomHeight), room, roomHeight).yielded
		)
			setSessionPanelOpen(false)
		if (overlayed) setOverlayPane(kind)
		// The pane only hides: a live terminal of this project is shown again. When there is none,
		// the effect below starts one (an ended one stays for its Restart).
		if (kind === 'terminal' && terminalReady) {
			const choice = chooseTerminalForPane(placeTerminals, project?.id, terminalShown)
			if ('reuse' in choice) setTerminalShown(choice.reuse)
		}
	}
	// From a key or the View menu, Changes opens as its header button opens it.
	const togglePaneByName = (kind: PaneKind) =>
		kind === 'session' && openedAgent
			? setAgentPane(undefined)
			: togglePaneKind(
					kind,
					kind === 'changes' && totals.files > 0 ? showConversationChanges : undefined,
				)
	const togglePaneRef = useRef(togglePaneByName)
	togglePaneRef.current = togglePaneByName
	/** Closes the panel in front, as its own close button would. */
	const closeFrontPane = () => {
		const host = paneRoot.current
		if (!host || !headerActionsVisibleRef.current) return false
		const kind = frontPane(host, document.activeElement)
		if (!kind) return false
		togglePaneRef.current(kind)
		return true
	}
	const closeFrontPaneRef = useRef(closeFrontPane)
	closeFrontPaneRef.current = closeFrontPane
	// The pane never sits empty: shown with no terminal of this project, it starts a shell at once, in
	// whatever way it was opened (a button, a shortcut, a restored layout, a project that became ready
	// after the press). One try per project; after a failed start, "+" in the pane's tab strip tries again.
	const terminalPaneShown = detailsOpen && hasPane(paneLayout, 'terminal')
	const paneHasTerminal = placeTerminals.length > 0
	const autoStartedFor = useRef<string | undefined>(undefined)
	useEffect(() => {
		if (!terminalPaneShown || paneHasTerminal) {
			if (paneHasTerminal || !terminalPaneShown) autoStartedFor.current = undefined
			return
		}
		if (!terminalReady || !project || makingHere || autoStartedFor.current === workAt.id) return
		if (terminalStarting.current) return
		autoStartedFor.current = workAt.id
		terminalStarting.current = true
		void act(() => openTerminalInPane()).finally(() => {
			terminalStarting.current = false
		})
	})
	const headerActionsVisibleRef = useRef(false)
	/** `revision` is the draft's when `prompt` was read: words typed after that stay in the box. */
	const openEngineTerminal = async (prompt = '', revision = 0) => {
		if (context.current.frozen || !project || !terminalReady || !window.namzu.openTerminal) return
		if (makingHere) return notify(WORKTREE_STILL_MAKING)
		const engine = surfaceEngine
		const request = engineTerminalRequest({
			engine,
			projectId: workAt.id ?? project.id,
			groupId: group.id,
			provider: choice.provider,
			model: choice.model || undefined,
			modelIsDefault: choice.preset === 'default',
			effort: effortToSend(capabilities, settings.effort),
			permissionMode: settings.permissionMode,
			draft: prompt,
		})
		const result = await window.namzu.openTerminal(request)
		if (
			request.kind === 'engine' &&
			request.prompt &&
			!result.omitted.includes(PROMPT_NOT_PASSED) &&
			(draftEditRevisions.current.get(draftOwner) ?? 0) === revision
		)
			changeDraft(draftOwner, '')
		if (result.omitted.length > 0) {
			const kept = result.omitted.includes(PROMPT_NOT_PASSED)
				? ' Windows Command Prompt would read part of the message as a command, so it stays in the composer.'
				: ''
			notify(
				`${TERMINAL_ENGINE_LABELS[engine]} started without ${result.omitted.join(' and ')}.${kept}`,
				{ tone: 'warning' },
			)
		}
	}
	// A quiet notice when an engine's terminal ends badly; one that ended before this window knew of it stays quiet.
	const terminalStatuses = useRef(new Map<string, string>())
	useEffect(() => {
		const known = terminalStatuses.current
		for (const tab of terminalGroup?.tabs ?? []) {
			const previous = known.get(tab.id)
			known.set(tab.id, tab.status)
			if (
				previous === 'running' &&
				tab.status === 'exited' &&
				tab.kind === 'engine' &&
				tab.exitCode !== undefined &&
				tab.exitCode !== 0 &&
				terminalGroup?.order.includes(tab.id)
			)
				notify(`${tab.title} closed with an error.`, { tone: 'warning' })
		}
	}, [terminalGroup?.tabs, terminalGroup?.order])
	const pluginOwner = useRef({ key: pluginsKey, generation: 0 })
	if (pluginOwner.current.key !== pluginsKey) {
		pluginOwner.current.key = pluginsKey
		pluginOwner.current.generation++
	}
	const loadPlugins = useCallback(async () => {
		const targetProject = projectId
		const targetSession = sessionId
		const key = pluginsKey
		setPluginStates((all) => ({
			...all,
			[key]: { ...all[key], loading: true },
		}))
		try {
			const value = await api.plugins(targetProject, targetSession || undefined)
			setPluginStates((all) => ({ ...all, [key]: { loading: false, value } }))
		} catch {
			setPluginStates((all) => ({
				...all,
				[key]: {
					loading: false,
					value: {
						plugins: [],
						live: false,
						canChange: false,
						notice: 'Plugins could not be loaded. Try again.',
					},
				},
			}))
		}
	}, [projectId, sessionId, pluginsKey, api])
	const setPluginEnabled = async (
		plugin: ComposerPluginInventory['plugins'][number],
		enabled: boolean,
	) => {
		if (!sessionId) throw new Error('Send a message before changing plugins.')
		const key = pluginsKey
		// One this conversation did not load has only its saved value to change.
		const scope = recordScope(plugin)
		if (plugin.loaded === false && plugin.id && scope && api.enablePlugin) {
			const saved = await api.enablePlugin(
				{ id: plugin.id, scope: switchLayer(scope), enabled },
				projectId,
			)
			if (!saved) throw new Error('Update Namzu to change plugins from here.')
			await loadPlugins()
			window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT))
			return
		}
		const value = await api.setPluginEnabled(sessionId, plugin.name, enabled)
		setPluginStates((all) => ({ ...all, [key]: { loading: false, value } }))
		window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT))
	}
	// The home screen has no project to wait for, so it asks only about a service its own read lists.
	const homeAsks = !projectId && !sessionId && homeCanDescribe(activeProviders, choice.provider)
	useEffect(() => {
		const hosted = homeAsks ? api.homeModelSettings : undefined
		if (!hosted && (!projectId || !providerReady)) return
		if (!choice.provider || !modelId || modelSettingsBusy) return
		const remembered = warmSessions.current
			.read(sessionId, projectId)
			?.modelSettings.get(modelSettingsKey)
		if (remembered) {
			if (modelSettings?.key !== modelSettingsKey || modelSettings.value !== remembered)
				setModelSettings({ key: modelSettingsKey, value: remembered })
			return
		}
		if (modelSettings?.key === modelSettingsKey) return
		let current = true
		void (
			hosted
				? hosted(choice.provider, modelId)
				: api.modelSettings(projectId, choice.provider, modelId, sessionId || undefined)
		)
			.then((value) => {
				modelSettingsRetry.current.succeeded(modelSettingsKey)
				if (current) setModelSettings({ key: modelSettingsKey, value })
			})
			.catch((failure) => {
				// Once more when the connection comes back; the sentence names what is wrong.
				modelSettingsRetry.current.failed(modelSettingsKey, () => setModelSettings(null))
				if (current)
					setModelSettings({
						key: modelSettingsKey,
						value: {
							notice: plainError(failure, 'load the model settings', 'modelSettings').text,
						},
					})
			})
		return () => {
			current = false
		}
	}, [
		projectId,
		sessionId,
		providerReady,
		homeAsks,
		choice.provider,
		modelId,
		modelSettingsKey,
		modelSettingsBusy,
		modelSettings,
		api,
	])
	// An effort carried over from another model is cleared once this model's levels are known and
	// it does not offer that level; the composer then falls back to the model's own default.
	const effortIsStale = staleEffort(capabilities, settings.effort)
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a change in staleness may save
	useEffect(() => {
		if (!effortIsStale || modelSettingsBusy || !providerReady) return
		void act(() =>
			savedSettings.save(
				draftOwner,
				keepAuto({ choice, options: { ...settings, effort: undefined } }),
			),
		)
	}, [effortIsStale, modelSettingsBusy, providerReady, draftOwner])
	// A project stays where it is whatever its connection does; only a new one is added, at the end.
	const updateProject = useCallback(
		(item: ProjectView) => setProjects((items) => replaceProject(items, item)),
		[],
	)
	/** The place a person used, remembered across restarts. Opening the app writes nothing. */
	const rememberPlace = useCallback((id: string) => {
		const item = catalogueRows.current.projects.find((entry) => entry.id === id)
		if (item?.palId) return
		viewState.setItem(HOME_PLACE_KEY, !id || item?.isChat ? NO_PLACE_SAVED : id)
	}, [])
	// Read through a ref: the event handlers that empty the pane are not made again for it.
	const takeHomePlace = useRef((_front: string) => {})
	takeHomePlace.current = (front) => {
		const listed = catalogueRows.current.projects.filter(
			(item) =>
				!removedProjects.current.has(item.id) &&
				!(item.palId && removedPals.current.has(item.palId)),
		)
		const next = homePlace(listed, { front, remembered: viewState.getItem(HOME_PLACE_KEY) })
		boxPlace.current = next
		setProjectId(next)
	}
	/** The conversation in front went: a Pal keeps its own screen, anything else goes home. */
	const leaveForHome = useRef(() => {})
	leaveForHome.current = () => {
		const front = activeProjectId.current
		if (!catalogueRows.current.projects.find((item) => item.id === front)?.palId)
			takeHomePlace.current(front)
	}
	// The folder and engine of a conversation with no project, made on the first act in its box.
	const chat = useReadyChat(api.openChat, (item) => {
		updateProject(item)
		if (activeSession.current || activeProjectId.current) return
		boxPlace.current = item.id
		setProjectId(item.id)
	})
	const readyChat = () => {
		if (standIn && !projectId) chat.ready()
	}
	// A refreshed row replaces the old one in place; a copy that is new to this window leads.
	const upsertConversation = useCallback((view: ConversationView) => {
		if (removedConversations.current.has(view.id)) return
		setConversations((all) =>
			all.some((item) => item.id === view.id)
				? all.map((item) => (item.id === view.id ? view : item))
				: [view, ...all],
		)
	}, [])
	// An archived conversation is blocked from upserts and hidden from the sidebar until it is
	// restored; both records must forget it, or the restored row never comes back.
	const unblockRestoredConversation = useCallback((id: string) => {
		removedConversations.current.delete(id)
		setRemovedCatalogue((current) => {
			if (!current.conversations.has(id)) return current
			const conversations = new Set(current.conversations)
			conversations.delete(id)
			return { ...current, conversations }
		})
	}, [])
	const act = useCallback(
		async (action: () => Promise<unknown>) => {
			if (context.current.frozen) return
			harnessChoiceFailure.current = null
			setError('')
			const pending = Promise.resolve().then(action)
			operations.current.add(pending)
			try {
				await pending
			} catch (failure) {
				showError(failure, 'finish that')
			} finally {
				operations.current.delete(pending)
			}
		},
		[showError],
	)
	/** `act` for what is done at the message box: what it turns down is said there. */
	const atBox = useCallback(
		(action: () => Promise<unknown>) => {
			// The box the person acted in, also when another is in front by the time it fails.
			const owner = draftOwnerRef.current
			return act(async () => {
				try {
					await action()
				} catch (failure) {
					sayAtBox(failure, 'finish that', owner)
				}
			})
		},
		[act, sayAtBox],
	)
	const restartProject = useCallback(
		(id: string) => {
			if (context.current.frozen) return
			void api.restartProject(id).catch((failure) => showError(failure, 'restart the engine'))
		},
		[api, showError],
	)
	const runJobAction = async <T,>(owner: string, generation: number, action: () => Promise<T>) => {
		const current = () =>
			mounted.current && activeSession.current === owner && navigation.current === generation
		if (context.current.frozen || !current()) return undefined
		const pending = Promise.resolve().then(action)
		operations.current.add(pending)
		try {
			const result = await pending
			return current() ? result : undefined
		} catch (failure) {
			if (current()) throw failure
			return undefined
		} finally {
			operations.current.delete(pending)
		}
	}
	const retryConversationSetup = async (): Promise<ProviderView | undefined> => {
		if (!project || !project.trusted || project.status !== 'ready' || harnessBusy) return undefined
		invalidateModelCatalogueDisplayCache(window.namzu, project.id)
		const owner = providerKey
		const epoch = ++providerGeneration.current
		const harnessEpoch = ++harnessGeneration.current
		warmSessions.current.read(sessionId, projectId)?.modelSettings.clear()
		setModelSettings(null)
		savedSettings.retry()
		let reread: ProviderView | undefined
		await Promise.all([
			api.providers(project.id, sessionId || undefined).then((available) => {
				reread = available
				if (providerReadOwner.current !== owner || providerGeneration.current !== epoch) return
				setProviders(available)
				setProviderOwner(owner)
			}),
			!palConversation && api.harnesses
				? api.harnesses(project.id, sessionId || undefined).then((view) => {
						if (providerReadOwner.current !== owner || harnessGeneration.current !== harnessEpoch)
							return
						setHarnessState({ owner, view })
					})
				: Promise.resolve(),
		])
		return reread
	}
	const [palsRetry, setPalsRetry] = useState(0)
	useEffect(() => {
		let current = true
		void palsRetry
		setPalsLoading(true)
		setPalsLoadFailed(false)
		void api
			.pals()
			.then((items) => {
				if (current) setPals(items)
			})
			.catch((failure) => {
				if (!current) return
				setPalsError(errorText(failure, 'load your Pals'))
				setPalsLoadFailed(true)
			})
			.finally(() => {
				if (current) setPalsLoading(false)
			})
		return () => {
			current = false
		}
	}, [api, palsRetry])
	// Going to a Pal reads a list that failed once more.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival, not for each failure
	useEffect(() => {
		if (palUnread) setPalsRetry((value) => value + 1)
	}, [sessionId, palHere])
	useEffect(() => {
		if (!api.backgroundWorkStatuses) return
		let current = true
		const versions = new Map(backgroundWorkVersions.current)
		void api.backgroundWorkStatuses().then(
			(statuses) => {
				if (!current) return
				setBackgroundWork((all) => {
					const next = { ...all }
					for (const [id, status] of Object.entries(statuses)) {
						if (
							!removedConversations.current.has(id) &&
							backgroundWorkVersions.current.get(id) === versions.get(id)
						)
							next[id] = status
					}
					return next
				})
			},
			() => {},
		)
		return () => {
			current = false
		}
	}, [api])
	// A conversation that is waiting on an event it has not got is read again from main, which holds
	// the whole row: the snapshot says which number it follows, the waiting events go on top of it.
	const reconciling = useRef(new Set<string>())
	// What a conversation's row looked like when it was last read without closing its gap, so the same
	// gap is not read again in a loop; a new event or a closed gap changes it.
	const reconcileMark = useRef(new Map<string, string>())
	const reconcileThread = useCallback(
		(id: string): boolean => {
			if (!api || reconciling.current.has(id) || removedConversations.current.has(id)) return false
			// A conversation being opened is read whole by the open itself.
			if (snapshotRead.current?.sessionId === id || openFlights.current.has(id)) return false
			const projectId = catalogueRows.current.conversations.find(
				(item) => item.id === id,
			)?.projectId
			if (!projectId) return false
			reconciling.current.add(id)
			void api
				.openConversation(projectId, id)
				.then((history) => {
					const snapshot = history.thread
					if (!snapshot) return
					setThreads((all) => {
						const current = all[id]
						if (!current) return all
						const fresh: ThreadState = {
							...emptyThread(),
							...snapshot,
							messages: history.messages,
							partial: history.partial,
							...(current.overflowUpTo !== undefined ? { overflowUpTo: current.overflowUpTo } : {}),
						}
						// Main's snapshot may not have reached the events kept waiting: they stay, none above the
						// snapshot's number is dropped, and the next event for the conversation reads again.
						const rebased = rebase(
							fresh.revision >= current.revision ? fresh : current,
							current.held,
						)
						return { ...all, [id]: rebased }
					})
				})
				.catch(() => {})
				.finally(() => {
					reconciling.current.delete(id)
					// The snapshot may lag the held events: read again, a few times, while the gap is open.
					gapRetryRef.current?.afterRead(id)
				})
			return true
		},
		[api],
	)
	const reconcileRef = useRef(reconcileThread)
	reconcileRef.current = reconcileThread
	const gapRetryRef = useRef<GapRetry | null>(null)
	if (!gapRetryRef.current) {
		gapRetryRef.current = createGapRetry({
			gapOpen: (id) => !removedConversations.current.has(id) && hasGap(threadsRef.current[id]),
			read: (id) => reconcileRef.current(id),
		})
	}
	useEffect(() => {
		const retry = gapRetryRef.current
		return () => {
			for (const id of Object.keys(threadsRef.current)) retry?.stop(id)
		}
	}, [])
	useEffect(() => {
		for (const [id, thread] of Object.entries(threads)) {
			if (!hasGap(thread)) {
				reconcileMark.current.delete(id)
				gapRetryRef.current?.stop(id)
				continue
			}
			const mark = `${thread.revision}:${thread.overflowUpTo ?? ''}:${thread.held?.map((item) => item.revision).join(',')}`
			if (reconcileMark.current.get(id) === mark) continue
			if (reconcileThread(id)) reconcileMark.current.set(id, mark)
		}
	}, [threads, reconcileThread])
	useEffect(() => {
		if (!api) {
			setError('Open Namzu using the desktop application.')
			return
		}
		// A notice sent while this window was still opening is waiting in main; one live and one
		// waiting for the same run are told once.
		const showRunNotice = (event: Extract<DesktopEvent, { kind: 'scheduled-run-notice' }>) => {
			// A later click, on this notice or the system's, needs the folder and knows it is a run.
			if (event.sessionId)
				runNoticeSessions.current.set(event.sessionId, {
					name: event.jobName,
					...(event.folder ? { folder: event.folder } : {}),
				})
			if (toldRunNotices.current.has(event.key)) return
			toldRunNotices.current.add(event.key)
			// One pane says it for the window, and not about a conversation any pane has in front.
			if (event.bannered || !context.current.focused) return
			// A pane or window opened in the next minute is not handed this one again.
			void api.takeScheduledRunNotices?.(event.key).catch(() => undefined)
			const shown = scheduledRunNoticeFor(event, {
				focused: true,
				activeSession:
					event.sessionId && conversationsInViewNow().has(event.sessionId) ? event.sessionId : '',
			})
			if (!shown) return
			const target = event.sessionId
			notify(shown.message, {
				tone: shown.tone,
				timeoutMs: shown.timeoutMs,
				action: {
					label: 'Open',
					// A run with no conversation, or several at once, opens the Scheduled page.
					onClick: () =>
						target
							? setNoticeConversation({ id: target })
							: window.dispatchEvent(
									new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name: event.jobName } }),
								),
				},
			})
		}
		// Taken by the pane that would say them: they are handed out once.
		if (context.current.focused)
			void api.takeScheduledRunNotices?.().then(
				(waiting) => {
					for (const event of waiting ?? []) showRunNotice(event)
				},
				() => undefined,
			)
		return api.onEvent((event: DesktopEvent) => {
			askAhead.current.heard(event)
			if (event.kind === 'workspace' || event.kind === 'project-files-changed') return
			// The pages above were read before the conversation changed under them.
			if (event.kind === 'history-replaced') earlier.forget(event.sessionId)
			// A conversation not on screen has nobody to watch for its rewind being made.
			if (
				event.kind === 'exchange-replaced' &&
				event.rewound &&
				event.sessionId !== activeSession.current
			)
				rewindMade(event.sessionId, event.byMessageId)
			if (event.kind === 'project-committed') {
				noteProjectCommit(event.projectId)
				for (const view of catalogueRows.current.conversations)
					if (view.worktree && view.projectId === event.projectId)
						noteProjectCommit(conversationFilesId(view.id))
				// A switch of branch changes the files the panes are showing.
				setFilesRefresh(refreshAllFiles)
				return
			}
			if (event.kind === 'pending-entry') {
				pullPendingRef.current()
				return
			}
			if (event.kind === 'folder-chosen') {
				if (folderChoosing.current === navigation.current) setLoading(true)
				return
			}
			if (event.kind === 'background-work-status') {
				if (
					removedConversations.current.has(event.sessionId) ||
					removedProjects.current.has(event.projectId)
				)
					return
				backgroundWorkVersions.current.set(
					event.sessionId,
					(backgroundWorkVersions.current.get(event.sessionId) ?? 0) + 1,
				)
				setBackgroundWork((all) => ({
					...all,
					[event.sessionId]: event.status,
				}))
				return
			}
			if (event.kind === 'pal-deleted') {
				removedPals.current.add(event.palId)
				const ids = new Set(event.sessionIds)
				const projectIds = new Set(event.projectIds)
				for (const item of catalogueRows.current.projects)
					if (item.palId === event.palId) projectIds.add(item.id)
				for (const item of catalogueRows.current.conversations)
					if (item.palId === event.palId || projectIds.has(item.projectId)) ids.add(item.id)
				for (const id of projectIds) {
					removedProjects.current.add(id)
					warmSessions.current.invalidateProject(id)
					invalidateModelCatalogueDisplayCache(window.namzu, id)
				}
				for (const id of ids) {
					removedConversations.current.add(id)
					loadedHistory.current.delete(id)
					warmSessions.current.forget(id)
					createdSessions.current.delete(id)
					draftEditRevisions.current.delete(id)
					draftAdmissions.current.delete(id)
				}
				setRemovedCatalogue({
					pals: new Set(removedPals.current),
					projects: new Set(removedProjects.current),
					conversations: new Set(removedConversations.current),
				})
				setPals((all) => all.filter((item) => item.id !== event.palId))
				setProjects((all) => all.filter((item) => !projectIds.has(item.id)))
				setConversations((all) => all.filter((item) => !ids.has(item.id)))
				setThreads((all) => omitRecords(all, ids))
				setBackgroundWork((all) => omitRecords(all, ids))
				setDrafts((all) => omitRecords(all, ids))
				draftsRef.current = omitRecords(draftsRef.current, ids)
				setEditingPal((value) => (value?.id === event.palId ? undefined : value))
				setDeletingPal((value) => (value?.id === event.palId ? undefined : value))
				setCommunicationOwner((value) => (value?.palId === event.palId ? undefined : value))
				setPalScreen((value) => (value?.palId === event.palId ? undefined : value))
				setPalComputers((all) => omitRecords(all, new Set([event.palId])))
				setPalScreens((all) => omitRecords(all, new Set([event.palId])))
				if (ids.has(activeSession.current)) {
					paneWay.current.step()
					snapshotRead.current = null
					invalidateComputerInput()
					setSessionId('')
					takeHomePlace.current('')
					setHistoryDisplay(null)
				}
				return
			}
			if (event.kind === 'settings' || event.kind === 'terminals') return
			if (event.kind === 'find') {
				if (context.current.focused && !context.current.frozen) runFindRef.current(event.command)
				return
			}
			if (event.kind === 'tab-command') {
				if (context.current.focused && !context.current.frozen)
					runTabChordRef.current({ kind: event.command })
				return
			}
			if (event.kind === 'show-conversation') {
				// Acted on by the effect below, which waits for the list and the window when it must.
				// In a split window the focused pane takes it, and the pane that has it as a tab, so
				// that it is brought out there; the others are left as they are.
				if (context.current.focused || context.current.group.tabs.includes(event.sessionId)) {
					keepRunName(runNoticeSessions.current, event.sessionId, event.task, event.folder)
					setNoticeConversation({ id: event.sessionId })
				}
				return
			}
			if (event.kind === 'scheduled-run-notice') {
				showRunNotice(event)
				return
			}
			if (event.kind === 'show-scheduled-task') {
				window.dispatchEvent(
					new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name: event.name } }),
				)
				return
			}
			if (event.kind === 'open-shortcuts') {
				if (context.current.focused && !context.current.frozen) setShortcutsOpen(true)
				return
			}
			if (event.kind === 'open-settings') {
				if (context.current.focused && !context.current.frozen)
					openSettingsRef.current(event.section, event.focusId)
				return
			}
			if (event.kind === 'project-removed') {
				const ids = new Set(event.sessionIds)
				for (const item of catalogueRows.current.conversations)
					if (item.projectId === event.projectId) ids.add(item.id)
				removedProjects.current.add(event.projectId)
				warmSessions.current.invalidateProject(event.projectId)
				invalidateModelCatalogueDisplayCache(window.namzu, event.projectId)
				for (const id of ids) {
					removedConversations.current.add(id)
					loadedHistory.current.delete(id)
					warmSessions.current.forget(id)
					createdSessions.current.delete(id)
					draftEditRevisions.current.delete(id)
					draftAdmissions.current.delete(id)
				}
				setRemovedCatalogue({
					pals: new Set(removedPals.current),
					projects: new Set(removedProjects.current),
					conversations: new Set(removedConversations.current),
				})
				setProjects((all) => all.filter((item) => item.id !== event.projectId))
				setConversations((all) => all.filter((item) => !ids.has(item.id)))
				setThreads((all) => omitRecords(all, ids))
				setBackgroundWork((all) => omitRecords(all, ids))
				setDrafts((all) => omitRecords(all, ids))
				draftsRef.current = omitRecords(draftsRef.current, ids)
				setRemovingProject((value) => (value?.id === event.projectId ? undefined : value))
				if (ids.has(activeSession.current) || activeProjectId.current === event.projectId) {
					paneWay.current.step()
					snapshotRead.current = null
					invalidateComputerInput()
					setSessionId('')
					takeHomePlace.current('')
					setHistoryDisplay(null)
				}
				return
			}
			if (event.kind === 'conversation-removed') {
				const id = event.sessionId
				// One archived by asking is not in the Archived list until that is read again.
				if (event.archived) refreshArchive()
				if (!event.archived) {
					removeArchiveRow(id)
					setArchivedPreview((current) => (current?.view.id === id ? undefined : current))
				}
				const ids = new Set([id])
				removedConversations.current.add(id)
				setRemovedCatalogue({
					pals: new Set(removedPals.current),
					projects: new Set(removedProjects.current),
					conversations: new Set(removedConversations.current),
				})
				loadedHistory.current.delete(id)
				openBesideWaiting.current.delete(id)
				warmSessions.current.forget(id)
				createdSessions.current.delete(id)
				draftEditRevisions.current.delete(id)
				draftAdmissions.current.delete(id)
				setConversations((all) => all.filter((item) => item.id !== id))
				setThreads((all) => omitRecords(all, ids))
				setBackgroundWork((all) => omitRecords(all, ids))
				setDrafts((all) => omitRecords(all, ids))
				draftsRef.current = omitRecords(draftsRef.current, ids)
				setRemovingConversation((value) => (value?.view.id === id ? undefined : value))
				if (
					snapshotRead.current?.sessionId === id ||
					openFlights.current.get(id)?.generation === navigation.current
				)
					paneWay.current.step()
				if (activeSession.current === id) {
					paneWay.current.step()
					snapshotRead.current = null
					setSessionId('')
					leaveForHome.current()
					setHistoryDisplay(null)
				}
				return
			}
			if (event.kind === 'secret-prompt' || event.kind === 'secret-closed') {
				hearSecret(event)
				return
			}
			if (event.kind === 'conversation-restored') {
				unblockRestoredConversation(event.sessionId)
				removeArchiveRow(event.sessionId)
				setArchivedPreview((current) =>
					current?.view.id === event.sessionId ? undefined : current,
				)
				return
			}
			if (event.kind === 'open-beside') {
				// Beside the conversation that asked: at once on screen, else when it is next shown.
				if (event.sessionId === activeSession.current) openBesideRef.current(event.target)
				else
					keepOpenBeside(
						openBesideWaiting.current,
						event.sessionId,
						event.target,
						context.current.group.tabs.includes(event.sessionId) ||
							seenHere.current.has(event.sessionId),
					)
				return
			}
			if (event.kind === 'conversation-updated') {
				// Rename and pin come from any window; tabs, sidebar and recents read this one list.
				upsertConversation(event.view)
				return
			}
			if (event.kind === 'home-notice') {
				notify(event.text, { tone: 'warning', timeoutMs: 0 })
				return
			}
			if (event.kind === 'project-request-timeout') {
				const shown = engineTimeoutNotices.current.get(event.projectId)
				if (event.state === 'slow') {
					// Quiet: nothing failed. Namzu is still waiting for its engine and carries on by itself.
					// A message of this window on its way already says in its own row that it waits.
					// Another conversation's or another project's says nothing about what is on screen.
					const shownConversation = activeSession.current
					const shownHere = catalogueRows.current.conversations.some(
						(row) => row.id === shownConversation && row.projectId === event.projectId,
					)
					const sendingNow = outgoingRef.current.some(
						(item) =>
							item.state === 'sending' &&
							(shownConversation
								? shownHere && item.owner === shownConversation
								: item.owner.startsWith(`project:${event.projectId}:`)),
					)
					if (!shown && !sendingNow && activeProjectId.current === event.projectId) {
						const id = event.projectId
						const notice = notify('Still working on it. This is taking longer than usual.', {
							tone: 'neutral',
							timeoutMs: 0,
							onClose: () => engineTimeoutNotices.current.delete(id),
						})
						engineTimeoutNotices.current.set(id, notice)
					}
					return
				}
				if (shown) dismissNotice(shown)
				engineTimeoutNotices.current.delete(event.projectId)
				return
			}
			if (event.kind === 'connection') {
				const held = heldConnections.current.told(event.project)
				if (event.project.status === 'ready') {
					const notice = engineTimeoutNotices.current.get(event.project.id)
					if (notice) dismissNotice(notice)
					engineTimeoutNotices.current.delete(event.project.id)
				}
				// A message about a dropped connection ends with the drop: once Namzu is back it is stale.
				if (event.project.lost) lostProjects.current.add(event.project.id)
				else if (lostProjects.current.delete(event.project.id) && event.project.status === 'ready')
					setError('')
				// While the connection is down the conversation stays exactly as it is on screen; only
				// the way back (a ready project) forgets what was read and reads it again.
				if (event.project.lost) {
					updateProject(event.project)
					return
				}
				// A conversation that could not be opened while its engine was away is opened again now
				// that the engine is back, as if the person had pressed Retry setup.
				// Only the engine of the tab that failed to open counts: another project connecting (a folder
				// just chosen) says nothing about it, and would wake the page of a folder that is still gone.
				const latchedOwner = [...catalogueRows.current.conversations, ...savedViews].find(
					(row) => row.id === missingActivation.current,
				)?.projectId
				if (
					event.project.status === 'ready' &&
					missingActivation.current !== null &&
					(latchedOwner === undefined || latchedOwner === event.project.id)
				) {
					activation.current = null
					missingActivation.current = null
					setCatalogueReady(false)
					setError('')
					setTabRestoreAttempt((attempt) => attempt + 1)
				}
				// The list of projects told of this very connection already, or only a name changed: what
				// was read from it stands, and an opening under way goes on.
				if (held) {
					updateProject(event.project)
					return
				}
				const ids = new Set(
					catalogueRows.current.conversations
						.filter((item) => item.projectId === event.project.id)
						.map((item) => item.id),
				)
				for (const id of ids)
					backgroundWorkVersions.current.set(id, (backgroundWorkVersions.current.get(id) ?? 0) + 1)
				setBackgroundWork((all) => omitRecords(all, ids))
				warmSessions.current.invalidateProject(event.project.id)
				invalidateModelCatalogueDisplayCache(window.namzu, event.project.id)
				if (event.project.palId) palCatalogueActivity.current.changed(event.project.palId)
				for (const [id, owner] of loadedHistory.current)
					if (owner.projectId === event.project.id) loadedHistory.current.delete(id)
				// Events sent while the connection was away are not coming back: the tabs on screen are
				// read again from main, so what they show is what main holds.
				for (const id of ids)
					if (context.current.group.tabs.includes(id) || activeSession.current === id)
						reconcileRef.current(id)
				if (
					providerReadOwner.current === JSON.stringify([event.project.id, activeSession.current])
				) {
					providerGeneration.current++
					harnessGeneration.current++
					hydratedSession.current = null
					activation.current = null
					setProviderOwner('')
					setHarnessState(undefined)
					setModelSettings(null)
				}
				updateProject(event.project)
				return
			}
			if (event.kind === 'model-catalogue-updated') {
				modelCatalogueDisplayCacheForApi(window.namzu).catalogueUpdated(
					event.engine,
					event.provider,
				)
				return
			}
			// The unread store and the pull request marks listen for their own events.
			if (
				event.kind === 'unread' ||
				event.kind === 'pull-requests' ||
				event.kind === 'sidebar-arrangement'
			)
				return
			// Settings listens for this one itself. Which files may be listed is one of the settings.
			if (event.kind === 'config-file-changed') return forgetListing()
			// What the providers say about the account: held in memory for the popover and the ring.
			if (event.kind === 'limits') {
				setLimitsView(event.limits)
				return
			}
			// A marketplace or plugin step's phase belongs to the page that started it, not to a conversation.
			if (event.kind === 'op-progress') return
			// Settings, Decision model, shows how far a download is.
			if (event.kind === 'decision-progress') return
			if (event.kind === 'side-chat-activity') return
			// The goal line listens for its own events.
			if (event.kind === 'goal') return
			// The Extensions page and the window mark listen for their own event.
			if (event.kind === 'extensions-state') return
			// The Extensions layer takes a file the system opened; a page of an extension speaks to its own host.
			if (event.kind === 'extension-file-opened') return
			if (event.kind === 'extension-page') return
			if (event.kind === 'project-settings') return
			if (event.kind === 'providers-changed') {
				// A key was saved or removed. Forget what each pane remembered about providers
				// and read them again; the send button follows the new answer.
				warmSessions.current.invalidateAll()
				// A changed account has other models and levels: nothing read before is shown.
				invalidateModelCatalogueDisplayCache(window.namzu)
				setModelSettings(null)
				providerGeneration.current++
				setProviderOwner('')
				setMetadataEpoch((epoch) => epoch + 1)
				return
			}
			const id = event.kind === 'permission' ? event.request.sessionId : event.sessionId
			if (removedConversations.current.has(id)) return
			// A plan answered in the mini window changes the mode this window's message box shows.
			if (
				event.kind === 'permission-cleared' &&
				threadsRef.current[id]?.permissions.some(
					(request) => request.id === event.requestId && request.planApproval,
				)
			)
				void savedSettings.refresh(id)
			if (event.kind === 'conversation-released') {
				// One in front here keeps its copy; any other is read again when it is shown.
				if (
					activeSession.current === id ||
					context.current.group.activeTabId === id ||
					openFlights.current.has(id)
				)
					return
				loadedHistory.current.delete(id)
				warmSessions.current.forget(id)
				if (hydratedSession.current === id) hydratedSession.current = null
				setThreads((all) => omitRecords(all, new Set([id])))
				return
			}
			// Also for a conversation that is not on screen: its message may open a reply later.
			settleSent(event)
			// A server that came back, or another one missing, ends the outage that was dismissed.
			if (event.kind === 'tool-servers')
				setDismissedServers((dismissed) =>
					dismissed.startsWith(`${id}\n`) && dismissed !== `${id}\n${event.missing.join('\n')}`
						? ''
						: dismissed,
				)
			// Order moves when a message is sent or a turn starts or ends, never per streamed token.
			if (event.kind === 'prompt')
				setLocalActivity((all) => recordLocalActivity(all, id, new Date()))
			if (event.kind === 'state') {
				const wasRunning = activityRunning.current.get(id) ?? false
				activityRunning.current.set(id, event.running)
				if (wasRunning !== event.running)
					setLocalActivity((all) => recordLocalActivity(all, id, new Date()))
			}
			if (event.kind === 'state') {
				const admission = draftAdmissions.current.get(id)
				if (admission && event.running) admission.started = true
				if (event.restoredDraft !== undefined) {
					const restoredDraft = event.restoredDraft
					if (admission) admission.restored = true
					const editRevision = draftEditRevisions.current.get(id) ?? 0
					const currentDraft = draftsRef.current[id] ?? ''
					if (
						(!admission ||
							(admission.prompt === restoredDraft && admission.editRevision === editRevision)) &&
						(!currentDraft || currentDraft === restoredDraft)
					) {
						showInBox(id, restoredDraft)
					}
				}
				if (
					!event.running &&
					(admission?.started || event.error || event.restoredDraft !== undefined)
				)
					draftAdmissions.current.delete(id)
			}
			if (event.kind === 'live-input' && event.status === 'delivered') {
				const admission = draftAdmissions.current.get(id)
				if (
					admission?.prompt === event.prompt &&
					admission.editRevision === (draftEditRevisions.current.get(id) ?? 0) &&
					draftsRef.current[id] === event.prompt
				) {
					draftsRef.current[id] = ''
					setDrafts((all) => ({ ...all, [id]: '' }))
				}
			}
			if (event.kind === 'prompt' || event.kind === 'update' || event.kind === 'retry') {
				const rows = catalogueRows.current
				const owner =
					rows.conversations.find((item) => item.id === id)?.palId ??
					(event.kind === 'update'
						? rows.projects.find((item) => item.id === event.projectId)?.palId
						: undefined)
				if (owner) palCatalogueActivity.current.changed(owner)
			}
			const read = snapshotRead.current
			if (read?.sessionId === id && read.generation === navigation.current && !read.overflow) {
				read.characters += JSON.stringify(event).length
				if (read.characters > 8 * 1024 * 1024 || read.events.length >= 10_000) {
					read.overflow = true
					read.events.length = 0
				} else read.events.push(event)
			}
			if (event.kind === 'attachment-previews-evicted') {
				setThreads((all) => applyCachedAttachmentPreviewEviction(all, event))
				return
			}
			// A stop is over with its reply: an edit can give a later reply the same turn number.
			if (event.kind === 'state' && !event.running) setStopRequests((all) => clearStop(all, id))
			if (
				!context.current.group.tabs.includes(id) &&
				read?.sessionId !== id &&
				activeSession.current !== id
			) {
				const kept = loadedHistory.current.get(id)
				if (kept && event.kind === 'state' && !event.running && threadsRef.current[id]?.running)
					loadedHistory.current.set(id, { ...kept, behind: true })
				// Only whether it runs and how full it is; a finished turn clears its compaction note.
				if (
					event.kind === 'state' ||
					event.kind === 'usage' ||
					event.kind === 'permission' ||
					event.kind === 'permission-cleared'
				)
					setThreads((all) => ({
						...all,
						[id]: applyClosedTabEvent(all[id] ?? emptyThread(), event),
					}))
				return
			}
			setThreads((all) => ({
				...all,
				[id]: applyOrdered(all[id] ?? emptyThread(), event),
			}))
			// The refresh after a turn is the last thing for a conversation. The early return above spares
			// a tab this page already knows is closed; the page's layout lags the host's, so a tab that
			// has just left the window (closed, moved, promoted) can still reach the host here, which
			// refuses the read and the refusal is shown only while the conversation is in front.
			if (event.kind === 'state' && !event.running) {
				const generation = navigation.current
				void attached.reload(event.sessionId).catch((failure) => {
					if (
						mounted.current &&
						activeSession.current === event.sessionId &&
						navigation.current === generation
					)
						showError(failure, 'load the attached files')
				})
			}
			if (event.kind === 'prompt' && !event.wake)
				setConversations((all) =>
					all.map((item) =>
						item.id === id && item.title === 'New conversation'
							? {
									...item,
									title: (
										event.prompt.trim() ||
										event.attachments?.map((file) => file.name).join(', ') ||
										'New conversation'
									).slice(0, 80),
								}
							: item,
					),
				)
		})
	}, [
		hearSecret,
		unblockRestoredConversation,
		removeArchiveRow,
		refreshArchive,
		updateProject,
		upsertConversation,
		attached.reload,
		earlier.forget,
		api,
		invalidateComputerInput,
		showError,
		setLimitsView,
		savedViews,
		savedSettings.refresh,
		showInBox,
	])
	useEffect(() => {
		// Choice settlement resumes metadata admission even for the same active ID.
		void metadataEpoch
		if (!project || project.status === 'connecting' || !project.trusted || historyPending) return
		if (warmSessions.current.mutating(sessionId)) return
		const remembered = warmSessions.current.read(sessionId, project.id)
		if (remembered) {
			setProviders(remembered.providers)
			setProviderOwner(JSON.stringify([project.id, sessionId]))
			return
		}
		if (openingHistory.current !== null) return
		if (!conversationOfProject(catalogueRows.current.conversations, sessionId, project.id)) return
		let current = true
		const owner = JSON.stringify([project.id, sessionId])
		const epoch = ++providerGeneration.current
		void api
			.providers(project.id, sessionId || undefined)
			.then((available) => {
				if (!current || providerReadOwner.current !== owner || providerGeneration.current !== epoch)
					return
				setProviders(available)
				setProviderOwner(owner)
			})
			.catch((failure) => {
				if (current && providerReadOwner.current === owner)
					showError(failure, 'load the models for this conversation')
			})
		return () => {
			current = false
		}
	}, [project, sessionId, api, metadataEpoch, historyPending, showError])
	// With no project, or one that cannot be used, the models come from the background host, which
	// needs no folder.
	useEffect(() => {
		// Read again after a choice settles and after Settings, where a provider is connected.
		void metadataEpoch
		if (settingsOpen || !homeHosted || !api.homeProviders) return
		let current = true
		const owner = providerKey
		void api.homeProviders().then(
			(view) => {
				if (!current) return
				setHomeRead(view)
				// A project's own box only shows the list: nothing is sent to it from here.
				if (projectId) return
				setProviders(view)
				setProviderOwner(owner)
			},
			(failure) => {
				if (current) showError(failure, 'load the models')
			},
		)
		return () => {
			current = false
		}
	}, [homeHosted, projectId, providerKey, api, metadataEpoch, settingsOpen, showError])
	// Words are read and saved as soon as main knows the project, connected or not.
	const paneReadable = projectId ? Boolean(project) : !sessionId
	useEffect(() => {
		if (!api || !paneReadable) return
		let current = true
		const owner = paneOwner
		if (draftsRef.current[owner] !== undefined) return
		void api
			.draft(owner)
			.then((saved) => {
				if (!current || draftsRef.current[owner] !== undefined) return
				draftsRef.current[owner] = saved
				setDrafts((all) => ({ ...all, [owner]: all[owner] ?? saved }))
			})
			.catch((failure) => {
				if (current) showError(failure, 'restore your draft')
			})
		return () => {
			current = false
		}
	}, [paneOwner, api, showError, paneReadable])
	useEffect(() => {
		if (!sessionId || !api || palConversation || historyPending || restoringTabs || !jobsWanted) {
			setJobs([])
			setJobsSessionId('')
			return
		}
		let current = true
		let pending: Promise<boolean> | undefined
		setJobs([])
		setJobsSessionId(sessionId)
		setJobsLoading(true)
		setJobsError('')
		// The poll slows down after failures and stops after four in a row; a reconnect, a manual
		// refresh or the window coming back starts it again.
		const read = (): Promise<boolean> => {
			if (pending) return pending
			pending = (async () => {
				let ok = false
				try {
					const rows = await api.jobs(sessionId)
					ok = true
					if (current) {
						setJobs(rows)
						setJobsSessionId(sessionId)
						setJobsError('')
					}
				} catch (failure) {
					if (current) setJobsError(errorText(failure, 'load the scheduled tasks'))
				} finally {
					pending = undefined
					if (current) setJobsLoading(false)
				}
				return ok
			})()
			return pending
		}
		const poll = createFailingPoll({ baseMs: 2000, read })
		// A stop refresh follows any older in-flight poll, so that an older
		// running snapshot cannot overwrite the newly confirmed terminal state.
		const refresh = async () => {
			if (pending) await pending
			if (current && (await poll.run())) poll.schedule()
		}
		refreshJobs.current = refresh
		resumeJobs.current = () => {
			if (current && poll.stopped) poll.resume()
		}
		const back = () => resumeJobs.current?.()
		window.addEventListener('focus', back)
		poll.start()
		return () => {
			current = false
			if (refreshJobs.current === refresh) refreshJobs.current = undefined
			resumeJobs.current = undefined
			window.removeEventListener('focus', back)
			poll.stop()
		}
	}, [sessionId, palConversation, api, historyPending, restoringTabs, jobsWanted, setJobs])
	// A turn begins or ends, or a background command starts: the list is read now, not at the next
	// poll. Work that ended is what woke a turn, and a reply that names it finds it finished.
	const jobsTurn = thread.turn
	const jobsRunningTurn = thread.running
	// biome-ignore lint/correctness/useExhaustiveDependencies: these values are the triggers
	useEffect(() => {
		void refreshJobs.current?.()
	}, [jobsTurn, jobsRunningTurn, backgroundCommandCount])
	// With nothing polling, one read when a conversation opens (after a restart too) is enough for the
	// tasks button to know whether the conversation has any tasks.
	useEffect(() => {
		if (!sessionId || !api || palConversation || historyPending || restoringTabs || jobsWanted)
			return
		let current = true
		api
			.jobs(sessionId)
			.then((rows) => {
				if (!current) return
				setJobs(rows)
				setJobsSessionId(sessionId)
			})
			.catch(() => {
				// No list only means the button stays hidden until a task shows up.
			})
		return () => {
			current = false
		}
	}, [sessionId, palConversation, api, historyPending, restoringTabs, jobsWanted, setJobs])
	const palTasksVisible = Boolean(
		pal &&
			(palScreen?.palId === pal.id && palScreen.activeTab === 'computer'
				? computerProfileOpen
				: palProfileOpen),
	)
	useEffect(() => {
		if (
			!sessionId ||
			!api?.refreshTasks ||
			historyPending ||
			restoringTabs ||
			(!palTasksVisible && !sessionPanelOpen)
		)
			return
		let current = true
		void api.refreshTasks(sessionId).catch((failure) => {
			if (current) showError(failure, 'load the task list')
		})
		return () => {
			current = false
		}
	}, [sessionId, sessionPanelOpen, palTasksVisible, api, historyPending, restoringTabs, showError])
	useEffect(() => {
		if (
			!pal &&
			sessionId &&
			!closedTabs.current.has(sessionId) &&
			conversations.some((view) => view.id === sessionId && !view.palId)
		)
			setOpenTabIds((all) => (all.includes(sessionId) ? all : [...all, sessionId]))
	}, [sessionId, pal, conversations])
	useEffect(() => {
		void metadataEpoch
		if (
			!api.harnesses ||
			!project ||
			palConversation ||
			!project.trusted ||
			project.status !== 'ready' ||
			historyPending ||
			restoringTabs
		)
			return
		if (warmSessions.current.mutating(sessionId)) return
		const remembered = warmSessions.current.read(sessionId, project.id)?.harness
		if (remembered) {
			setHarnessState({ owner: providerKey, view: remembered })
			return
		}
		if (!conversationOfProject(catalogueRows.current.conversations, sessionId, project.id)) return
		let current = true
		const owner = providerKey
		const epoch = ++harnessGeneration.current
		void api
			.harnesses(project.id, sessionId || undefined)
			.then((view) => {
				if (current && providerReadOwner.current === owner && harnessGeneration.current === epoch)
					setHarnessState({ owner, view })
			})
			.catch((failure) => {
				if (current) showError(failure, 'load the engines for this conversation')
			})
		return () => {
			current = false
		}
	}, [
		project,
		palConversation,
		sessionId,
		providerKey,
		api,
		metadataEpoch,
		historyPending,
		restoringTabs,
		showError,
	])
	// Older tabs a new conversation or a sidebar click replaces (strip hidden, or a Pal's sibling).
	// One flow retires a tab at a time, and a tab the pane no longer holds is never asked about: the
	// host refuses a read for a conversation that is not in this window.
	const retiringTabs = useRef(new Set<string>())
	/** The conversation this pane was last asked to open. */
	const wantedChat = useRef('')
	/** The tabs closing behind the picked conversation, for a pick that goes back to one of them. */
	const closingBehind = useRef(new Map<string, Promise<unknown>>())
	/** The conversation on its way to the front, until this pane is drawn with the host's answer. */
	const bringing = useRef<{ id: string }>(undefined)
	const [brought, setBrought] = useState<{ id: string }>()
	/** Brings a tab to the front: the one it leaves is not opened while the pane still has that one. */
	const bringToFront = useCallback(
		async (kind: 'open' | 'activate', tabId: string) => {
			const moving = { id: tabId }
			bringing.current = moving
			try {
				const next = await onAction({ kind, tabId, groupId: context.current.group.id })
				setBrought(moving)
				return next
			} catch (failure) {
				// The tab stays where it was: the one in front is opened again.
				if (bringing.current === moving) {
					bringing.current = undefined
					setRestoreAsked((asked) => asked + 1)
				}
				throw failure
			}
		},
		[onAction],
	)
	/** The conversation a message made from the home over the tabs, until this pane is shown its tab. */
	const tabOwed = useRef('')
	// Every tab another conversation replaces closes through here, behind the one now in front: the
	// pane is never held, so its box takes words meanwhile.
	const retireTabs = useCallback(
		(stale: readonly string[], groupId: string) => {
			const unsent = api.unsentOfTab?.bind(api)
			return retireStaleTabs({
				stale,
				reader: {
					draft: (id) => api.draft(id),
					attachments: (id) => api.attachments(id),
					...(unsent ? { unsent } : {}),
				},
				retiring: retiringTabs.current,
				holds: (id) => context.current.group.tabs.includes(id),
				close: async (tabId) => {
					// The read waits for a save still on its way, and words that came with it keep the tab.
					if ((await api.draft(tabId)).trim()) return
					// Picked again since: it is the conversation in front, or about to be.
					if (wantedChat.current === tabId) return
					const closing = onAction({ kind: 'close', groupId, tabId }, { behind: true })
					closingBehind.current.set(tabId, closing)
					try {
						await closing
					} finally {
						closingBehind.current.delete(tabId)
					}
				},
			})
		},
		[api, onAction],
	)
	/** The conversations other panes and windows have. */
	const heldElsewhere = useCallback(async (): Promise<ReadonlySet<string>> => {
		const view = await api.workspace?.()
		return new Set(
			(view?.layout.windows ?? []).flatMap((item) =>
				workspaceGroups(item.root).flatMap((pane) =>
					item.id === windowId && pane.id === context.current.group.id ? [] : pane.tabs,
				),
			),
		)
	}, [api, windowId])
	const draftHoldsRef = useRef<(id: string) => boolean>(() => false)
	draftHoldsRef.current = (id) =>
		Boolean(draftsRef.current[id]?.trim()) ||
		attached.isBusy(id) ||
		filesInBox(attached.get(id), outgoingRef.current, id).length > 0
	const bringDraftToFrontRef = useRef<(draftId: string) => Promise<void>>(async () => {})
	const bringMadeToFrontRef = useRef<(id: string) => Promise<void>>(async () => {})
	const newConversationRef = useRef<
		(fill?: NewFill, waited?: string) => Promise<string | undefined>
	>(async () => undefined)
	const showInPaneRef = useRef<(view: ConversationView) => void>(() => {})
	/**
	 * Whether a conversation's message box already holds words or files, or a message of it is on its
	 * way. One that cannot be read counts as holding something.
	 */
	const draftOccupied = useCallback(
		async (id: string): Promise<boolean> => {
			const holds = () =>
				sendingRef.current.has(id) ||
				draftHoldsRef.current(id) ||
				Boolean(threadsRef.current[id]?.queuedItems.length)
			if (holds()) return true
			try {
				const [text, files] = await Promise.all([api.draft(id), api.attachments(id)])
				return Boolean(text.trim()) || files.length > 0 || holds()
			} catch {
				return true
			}
		},
		[api],
	)
	const selectProjectRef = useRef<
		(id: string, opening?: 'draft', from?: undefined, asNew?: OwedPlace['asNew']) => Promise<void>
	>(async () => {})
	/**
	 * Opens a new conversation and answers its id, or nothing when a newer navigation took over or
	 * none could be opened here. A plain "New" goes back to the draft that was not sent. A caller that
	 * brings words or files of its own (`fill`) gets a conversation whose box holds nothing: in the
	 * place named (`null` for none) and never in another when that one cannot take it, with
	 * `fill.seed` in the box when given. `fill.staged` says the seed asks for a skill by its name.
	 * Where the project in front is still connecting, the pane waits on its page, and this is called
	 * again for it (`waited`) once it is there.
	 */
	const newConversation = useCallback(
		async (fill?: NewFill, waited?: string) => {
			// The empty new conversation is already on screen: only the cursor goes to it, and what an
			// older press was opening does not take its place.
			if (!fill && newOnScreen.current()) {
				setOpenedAhead(undefined)
				if (openingAnotherRef.current(sessionIdRef.current)) {
					turnBack(setOut({ keeps: draftOwnerRef.current }))
					// A project just added that is still owed its chat opens on this one instead.
					paneWay.current.opensNew()
				}
				return undefined
			}
			// Pressed again while it is being made: that one comes.
			if (!fill && paneWay.current.makingNew) return undefined
			const named = waited ?? fill?.projectId
			const front =
				named === undefined && projectId
					? normalConversationProject(projects, projectId, previousNormalProject.current)
					: undefined
			if (front?.status === 'connecting') {
				await selectProjectRef.current(front.id, 'draft', undefined, { fill })
				return undefined
			}
			// Typed on the page of the project that is there now, it goes along with an Enter that waits.
			const generation = setOut(waited && !fill ? { keeps: draftOwnerRef.current } : {})
			if (!fill) {
				paneWay.current.makes(generation)
				earlyKeys.begin(generation, heldKeyboard.pressed)
			}
			setLoading(true)
			let opened: string | undefined
			try {
				let destination =
					named === undefined ? front : projects.find((item) => item.id === named && !item.palId)
				if (named && !(destination?.trusted && destination.status === 'ready'))
					throw new Error('That project isn’t available right now.')
				if (!destination) {
					if (!api.openChat)
						throw new Error('Restart the desktop app to open a normal conversation.')
					destination = await api.openChat()
					updateProject(destination)
				}
				if (generation !== navigation.current) return
				if (destination.palId) throw new Error('A normal conversation cannot use a Pal workspace.')
				previousNormalProject.current = destination.id
				rememberPlace(destination.id)
				boxPlace.current = undefined
				setProjectId(destination.id)
				if (destination.trusted && destination.status === 'ready') {
					// New goes back to the project's draft while it has not been sent, so text typed there waits
					// through a visit to a past conversation; only a used draft is followed by another one.
					await catalogueWait.current.whenReady()
					const elsewhere = await heldElsewhere()
					if (generation !== navigation.current) return
					const candidate = draftCandidate(
						paneWay.current.draftOf(destination.id),
						catalogueRows.current.conversations,
						destination.id,
						elsewhere,
					)
					// An empty draft already in front is not left for another empty one; a draft the person
					// went away from, or one that holds words or files, is the one New returns to.
					const left = candidate !== sessionIdRef.current || draftHoldsRef.current(candidate ?? '')
					// A conversation whose first message is on its way is not a draft any more.
					const unsent = (id: string | undefined) =>
						id !== undefined &&
						(sendingRef.current.has(id) || outgoingRef.current.some((item) => item.owner === id))
							? undefined
							: reusableProjectDraft({
									candidate: id,
									projectId: destination.id,
									conversations: catalogueRows.current.conversations,
									thread: threadsRef.current[id ?? ''],
								})
					let reusable: string | undefined
					if (!fill) reusable = left ? unsent(candidate) : undefined
					else
						for (const id of new Set([sessionIdRef.current, candidate])) {
							const found = unsent(id)
							// The project's own chat is never taken for a draft.
							const chat = catalogueRows.current.conversations.find((item) => item.id === id)
							if (!found || chat?.overview || (await draftOccupied(found))) continue
							reusable = found
							break
						}
					if (generation !== navigation.current) return
					const kept = reusable
						? catalogueRows.current.conversations.find((item) => item.id === reusable)
						: undefined
					const view = kept ?? (await api.newConversation(destination.id, { background: true }))
					// A draft that was passed over because it holds something stays the one "New" returns to.
					if (!fill || !unsent(candidate) || candidate === view.id)
						paneWay.current.choose(destination.id, view.id, generation)
					if (!kept) {
						setConversations((all) => [view, ...all.filter((item) => item.id !== view.id)])
						setThreads((all) => ({ ...all, [view.id]: emptyThread() }))
						draftsRef.current[view.id] ??= ''
					}
					// A kept draft may be no tab of this pane (another conversation took its place, or the app
					// restarted): it comes to the front as a tab, which also reads its saved text.
					if (kept) await bringDraftToFrontRef.current(kept.id)
					else {
						// Another place pressed while it was made: it stays behind that one.
						if (generation !== navigation.current) return
						setOpenTabIds((all) => [...all, view.id])
						await bringMadeToFrontRef.current(view.id)
					}
					if (generation !== navigation.current) return
					// With the strip hidden a new conversation takes the place of the one before, as a
					// sidebar row does; otherwise the old tabs would stay open where nobody can see them.
					if (!kept && !showTabsRef.current && !destination.palId) {
						const groupId = context.current.group.id
						const stale = tabsReplacedOnOpen(
							view,
							context.current.group.tabs,
							catalogueRows.current.conversations,
						)
						// The one before closes behind the new one, whose box takes words meanwhile.
						wantedChat.current = view.id
						if (stale.length) void retireTabs(stale, groupId)
					}
					// "New skill" and "Try in chat" start here with their words in the box, ready to send.
					let seed = fill?.seed
					if (seed && fill?.staged) {
						// The destination's own commands decide: a skill is not the same in every folder.
						// Asked before the box is shown, so nothing typed there is written over.
						const listed = await api.listCommands?.(destination.id, view.id).catch(() => undefined)
						if (generation !== navigation.current) return
						const row = listed && commandNamed(listed.commands, seed)
						// The list cuts a description shorter than the Skills page does.
						const wanted = fill.staged.description?.slice(0, 500)
						if (row?.source === 'skill' && (wanted === undefined || row.description === wanted))
							commandDrafts.current.set(view.id, { draft: seed, skill: row.description })
						else {
							notify(
								`“${seed.trim()}” doesn’t run this skill in this conversation. Ask for the skill by name in a message instead.`,
								{ timeoutMs: 0 },
							)
							seed = undefined
						}
					}
					// Words left in this place's own box, before a look elsewhere, come to its draft, whose
					// own are read first, so that they join in the step that draws it.
					if (!fill) {
						await typedAheadPorts.current.load(view.id).catch(() => undefined)
						if (generation !== navigation.current) return
						pendingCarry.current = {
							from: paneOwnerOfRef.current(destination.isChat ? '' : destination.id),
							target: view.id,
						}
					}
					setSessionId(view.id)
					if (seed) {
						const words = seed
						putInBox(view.id, { words, shell: false })
						void api.saveDraft(view.id, words).catch(() => undefined)
					}
					opened = view.id
				} else setSessionId('')
				setConversationSelection(null)
				setError('')
				setPalScreen(undefined)
				setRailSection(null)
				setPalsPage(false)
				setSideOpen(false)
				setJobsOpen(false)
				requestAnimationFrame(() => focusArrivedBox(input.current))
			} catch (failure) {
				turnBack(generation)
				throw failure
			} finally {
				paneWay.current.made(generation)
				earlyKeys.over(generation)
				if (generation === navigation.current) setLoading(false)
			}
			return opened
		},
		[
			projects,
			projectId,
			updateProject,
			setOut,
			turnBack,
			earlyKeys,
			api,
			retireTabs,
			heldElsewhere,
			draftOccupied,
			rememberPlace,
			putInBox,
		],
	)

	newConversationRef.current = newConversation
	/**
	 * Whether the pane already shows an empty new conversation with no tab, and nothing to go back
	 * to: then "New" only puts the cursor in it, and makes nothing however often it is pressed.
	 */
	const newOnScreen = useRef<() => boolean>(() => false)
	const openingAnotherRef = useRef<(id: string) => boolean>(() => false)
	newOnScreen.current = () => {
		if (project?.palId || activeTerminal || restoreHold) return false
		if (pageWithoutBox) return false
		// A chat nothing was sent in is that screen too: another would make another hidden one.
		const untouchedChat =
			project?.isChat &&
			conversation?.title === EMPTY_CONVERSATION_TITLE &&
			!thread.messages.length &&
			!thread.running &&
			// One with a message on its way is not that screen any more, though nothing shows it yet.
			!outgoingRef.current.some((item) => item.owner === sessionId)
		if (sessionId ? !untouchedChat : group.activeTabId && !homeOverTabs) return false
		const draft = project && !project.isChat ? paneWay.current.draftOf(project.id) : undefined
		if (draft && draftHoldsRef.current(draft)) return false
		rememberPlace(projectId)
		setConversationSelection(null)
		setError('')
		setPalScreen(undefined)
		setRailSection(null)
		setPalsPage(false)
		setSideOpen(false)
		setJobsOpen(false)
		requestAnimationFrame(() => input.current?.focus())
		return true
	}

	const selectHarness = async (engine: HarnessView['selected']) => {
		if (
			!api.selectHarness ||
			!project ||
			palConversation ||
			harnessBusy ||
			harnessChoicePending.current ||
			thread.running ||
			loading ||
			restoringTabs
		)
			return
		if ((harnessView?.selected ?? 'namzu') === engine) return
		const generation = navigation.current
		const sourceProject = project
		const sourceOwner = draftOwner
		const capturedDraft = draftsRef.current[sourceOwner] ?? ''
		let target = sessionId
		let finishMutation: (() => void) | undefined
		// Providers and the engine view were read for the current pane and applied.
		let applied = false
		harnessChoicePending.current = true
		setHarnessBusy(true)
		setStartingEngine(engine)
		try {
			const create = !target || harnessView?.locked || thread.messages.length > 0
			if (create) {
				const view = await api.newConversation(sourceProject.id, { background: true })
				target = view.id
				// Held before the pane shows it: the awaits below let tab restore run in between.
				paneHold.current = target
				setConversations((all) => [view, ...all.filter((item) => item.id !== view.id)])
				setThreads((all) => ({ ...all, [view.id]: emptyThread() }))
				setOpenTabIds((all) => (all.includes(view.id) ? all : [...all, view.id]))
				if (generation === navigation.current) {
					// Until its tab is in front, the one that was there is not opened over the home.
					creatingHere.current = true
					try {
						await bringMadeToFrontRef.current(target)
					} catch (failure) {
						setRestoreAsked((asked) => asked + 1)
						throw failure
					} finally {
						creatingHere.current = false
					}
				} else if (!activeSession.current)
					setHeldTab(tabHomeHolds(context.current.group.activeTabId, view.id))
				if (!sessionId) {
					const current = generation === navigation.current
					const text = current ? (draftsRef.current[sourceOwner] ?? capturedDraft) : capturedDraft
					moveCommandDraft(sourceOwner, target, text)
					movePasted(sourceOwner, target, text)
					putInBox(target, { words: text, shell: holdsCommand(viewState, sourceOwner) })
					if (current) {
						setSessionId(target)
						markCommand(viewState, sourceOwner, false)
						draftsRef.current[sourceOwner] = ''
						setDrafts((all) => ({ ...all, [sourceOwner]: '' }))
						await Promise.all([api.saveDraft(target, text), api.saveDraft(sourceOwner, '')])
						await attached.promote(sourceOwner, target, undefined, movingFiles(sourceOwner))
					} else await api.saveDraft(target, text)
				}
				if (generation === navigation.current) setSessionId(target)
			}
			if (!context.current.group.tabs.includes(target)) paneHold.current = target
			finishMutation = warmSessions.current.beginMutation(target)
			setMetadataEpoch((epoch) => epoch + 1)
			const view = await api.selectHarness(target, engine)
			invalidateModelCatalogueDisplayCache(window.namzu, sourceProject.id)
			setConversations((all) =>
				all.map((item) => (item.id === target ? { ...item, harness: view.selected } : item)),
			)
			const owner = JSON.stringify([sourceProject.id, target])
			if (generation === navigation.current) {
				harnessGeneration.current++
				providerGeneration.current++
				setHarnessState({ owner, view })
				setProviderOwner('')
				setSessionId(target)
				setConversationSelection({ sessionId: target, collection: 'projects' })
				setRailSection(null)
				setJobsOpen(false)
			}
			// The two reads are independent; waiting for one before starting the other doubled the time
			// the trigger spent on the previous engine.
			const [, available] = await Promise.all([
				savedSettings.save(target, {
					options: { permissionMode: 'prompt' },
				}),
				api.providers(sourceProject.id, target),
			])
			if (generation !== navigation.current) return
			setProviders(available)
			setProviderOwner(owner)
			applied = true
		} catch (failure) {
			// A message that waited for this engine does not go by another one.
			if (heldPressRef.current?.place) {
				endPress(target)
				endPress(sourceOwner)
			}
			if (finishMutation)
				harnessChoiceFailure.current = {
					sessionId: target,
					message: errorText(failure, 'switch the engine'),
				}
			throw failure
		} finally {
			harnessChoicePending.current = false
			setHarnessBusy(false)
			setStartingEngine(undefined)
			if (finishMutation) {
				// A user may return to this owner while its choice ACK is pending.
				// Retire visible metadata before waking that activation, regardless
				// of the navigation generation which initiated the mutation.
				const tabbed = context.current.group.tabs.includes(target)
				// A pane that is not a tab has nothing to restore: re-arming tab restore opened another
				// tab, or cleared the pane, and the engine choice vanished with it.
				if (
					tabbed &&
					(activeSession.current === target || context.current.group.activeTabId === target)
				) {
					providerGeneration.current++
					harnessGeneration.current++
					hydratedSession.current = null
					activation.current = null
					setProviderOwner('')
					setHarnessState(undefined)
					setModelSettings(null)
					setRestoringTabs(true)
				}
				// Everything this pane shows was just read and applied; reading it all again is the
				// duplicate that kept the trigger on its placeholder.
				if (tabbed || !applied || generation !== navigation.current)
					setMetadataEpoch((epoch) => epoch + 1)
				finishMutation()
			}
		}
	}

	// A draft kept for a project may be a tab behind another one, or no tab at all once another
	// conversation took its place (a hidden strip closes the empty one). Showing it while the tab in
	// front is another conversation leaves the message box off, so it comes to the front first.
	const bringDraftToFront = useCallback(
		async (draftId: string) => {
			const { group: pane, frozen: held } = context.current
			if (held) return
			if (pane.tabs.includes(draftId)) {
				if (pane.activeTabId !== draftId) await bringToFront('activate', draftId)
				return
			}
			const view = catalogueRows.current.conversations.find((row) => row.id === draftId)
			if (!view) return
			await bringToFront('open', draftId)
			if (showTabsRef.current) return
			const stale = tabsReplacedOnOpen(
				view,
				context.current.group.tabs,
				catalogueRows.current.conversations,
			)
			wantedChat.current = view.id
			if (stale.length) void retireTabs(stale, pane.id)
		},
		[retireTabs, bringToFront],
	)
	bringDraftToFrontRef.current = bringDraftToFront
	/** One just made behind the tab in front, once it is still what the pane goes to: nothing to read. */
	const bringMadeToFront = useCallback(
		async (id: string) => {
			hydratedSession.current = id
			await bringToFront('open', id)
		},
		[bringToFront],
	)
	bringMadeToFrontRef.current = bringMadeToFront
	const draftFlights = useRef(new Map<string, Promise<string>>())
	const createProjectDraft = useCallback(
		async (item: ProjectView, generation: number) => {
			if (!item.trusted || item.status !== 'ready') return ''
			// Until the conversations are listed an untouched one cannot be told from none, so a click
			// right after a restart waits for the list instead of making another empty conversation.
			await catalogueWait.current.whenReady()
			// After a restart nothing remembers which conversation was the project's draft, so an
			// untouched one that is already in the list is reused before another is made.
			const elsewhere = await heldElsewhere()
			// Another place was pressed meanwhile: nothing is made or brought to the front for this one.
			if (generation !== navigation.current) return ''
			const candidate = draftCandidate(
				paneWay.current.draftOf(item.id),
				catalogueRows.current.conversations,
				item.id,
				elsewhere,
			)
			const reused = reusableProjectDraft({
				candidate,
				projectId: item.id,
				conversations: catalogueRows.current.conversations,
				thread: threadsRef.current[candidate ?? ''],
			})
			if (reused) {
				paneWay.current.choose(item.id, reused, generation)
				await bringDraftToFront(reused)
				return reused
			}
			// Clicks that come while the project's conversation is still being made share that one, so a
			// double click does not leave a second empty conversation behind.
			const making = draftFlights.current.get(item.id)
			const shown = async (made: Promise<string>) => {
				const id = await made
				if (generation === navigation.current) await bringMadeToFront(id)
				return id
			}
			if (making) return shown(making)
			const flight = (async () => {
				const view = await api.newConversation(item.id, { background: true })
				paneWay.current.choose(item.id, view.id, generation)
				setConversations((all) => [view, ...all.filter((row) => row.id !== view.id)])
				setThreads((all) => ({ ...all, [view.id]: emptyThread() }))
				// New, so its box is known to hold nothing.
				draftsRef.current[view.id] ??= ''
				return view.id
			})()
			draftFlights.current.set(item.id, flight)
			try {
				return await shown(flight)
			} finally {
				if (draftFlights.current.get(item.id) === flight) draftFlights.current.delete(item.id)
			}
		},
		[api, bringDraftToFront, bringMadeToFront, heldElsewhere],
	)
	/** A box's words, from the screen or, unread so far, from disk. A failed read is not empty. */
	const boxWords = async (owner: string): Promise<string> => {
		const shown = draftsRef.current[owner]
		if (shown !== undefined) return shown
		const saved = await api.draft(owner)
		const words = draftsRef.current[owner] ?? saved
		draftsRef.current[owner] = words
		setDrafts((all) => ({ ...all, [owner]: words }))
		return words
	}
	/**
	 * The words and files of one box go to another, after what that one already holds. They go
	 * together or not at all: on any failure both boxes stay as they were.
	 */
	const moveBox = async (from: string, to: string) => {
		if (!to || from === to) return
		const adding = attached.isBusy(from)
		// A bare "!" is a command line with nothing written yet, which moves like words.
		if (
			!draftsRef.current[from] &&
			!attached.get(from).length &&
			!adding &&
			!holdsCommand(viewState, from)
		)
			return
		// An Enter that waited in `from` was pressed on that box, not on the joined one.
		endPress(from, to)
		setPlaceDropped((at) => (at === from ? to : at))
		let moved: string
		let held: string
		let words: string | undefined
		try {
			// A file still being added to either box lands there before the boxes move.
			if (adding || attached.isBusy(to)) await attached.settled(from, to)
			const only = movingFiles(from)
			const files = (only ?? attached.get(from)).length > 0
			// Both are read before anything moves.
			const first = await boxWords(from)
			const second = first || holdsCommand(viewState, from) ? await boxWords(to) : ''
			// Read again: the person may have typed while the other was read.
			moved = draftsRef.current[from] ?? first
			held = draftsRef.current[to] ?? second
			words = first ? joinBoxWords(held, moved) : undefined
			// The host checks text and files before it changes either, and saves both at once.
			if (files || words !== undefined) await attached.promote(from, to, words, only)
		} catch (failure) {
			setPlaceDropped((at) => (at === to ? from : at))
			throw failure
		}
		// What was typed while it moved stays, in the order the two boxes join.
		const late = draftsRef.current[from] ?? moved
		const now = draftsRef.current[to] ?? held
		const shell = shellAfterMove(
			{ box: late, shell: holdsCommand(viewState, from) },
			{ box: now, shell: holdsCommand(viewState, to) },
		)
		if (words === undefined) {
			// Words typed meanwhile stay where they are, as what they were.
			if (!late) {
				markCommand(viewState, to, shell)
				markCommand(viewState, from, false)
			}
			return
		}
		const joined = late === moved && now === held ? words : joinBoxWords(now, late)
		if (joined === late) moveCommandDraft(from, to, late)
		markCommand(viewState, from, false)
		movePasted(from, to, joined)
		putInBox(to, { words: joined, shell })
		draftsRef.current[from] = ''
		setDrafts((all) => ({ ...all, [from]: '' }))
		// Said again: a save of that typing can have reached the host after the move did.
		void api.saveDraft(to, joined).catch((failure) => {
			showError(failure, 'save your draft')
			// Typed past the limit while it moved: the carried words stay stored where they were.
			if (!draftsRef.current[from]) void api.saveDraft(from, late).catch(() => undefined)
		})
		void api.saveDraft(from, '').catch((failure) => showError(failure, 'save your draft'))
	}
	/**
	 * Words alone pass to the box that comes on screen, in the step that draws it. Moved any later,
	 * what is typed there meanwhile would be a second box's words, joined to these on another line.
	 * False where `moveBox` has to do it: files the host is asked about first, or a box not read yet.
	 */
	const handOver = (from: string, to: string): boolean => {
		const moved = draftsRef.current[from]
		const held = draftsRef.current[to]
		if (from === to || !moved || held === undefined) return false
		if (attached.get(from).length || attached.isBusy(from) || attached.isBusy(to)) return false
		const words = joinBoxWords(held, moved)
		if (words.length > DRAFT_LIMIT) return false
		const shell = shellAfterMove(
			{ box: moved, shell: holdsCommand(viewState, from) },
			{ box: held, shell: holdsCommand(viewState, to) },
		)
		setPlaceDropped((at) => (at === from ? to : at))
		if (words === moved) moveCommandDraft(from, to, moved)
		markCommand(viewState, from, false)
		movePasted(from, to, words)
		putInBox(to, { words, shell })
		draftsRef.current[from] = ''
		setDrafts((all) => ({ ...all, [from]: '' }))
		void boxMoves(async () => {
			await attached.promote(from, to, words)
			// Said again: what was typed since is the newer.
			await api.saveDraft(to, draftsRef.current[to] ?? words)
			// A save of the left box, queued behind an earlier one, can have landed after the move. The
			// words are in their new box by now: a failure here does not bring them back.
			if (!draftsRef.current[from])
				await api.saveDraft(from, '').catch((failure) => showError(failure, 'save your draft'))
		}).catch((failure) => {
			showError(failure, 'move your message')
			if (!draftsRef.current[from]) void api.saveDraft(from, moved).catch(() => undefined)
		})
		return true
	}
	// The composer is usable while a conversation is still being made or its place is changing, so
	// the box is handed on once the new one is the pane's owner: text typed up to the render that
	// shows it is still carried.
	const pendingCarry = useRef<{ from: string; target: string } | undefined>(undefined)
	const moveBoxRef = useRef(moveBox)
	moveBoxRef.current = moveBox
	// The pane saves a box's words only once it holds that conversation's tab, which the render
	// after an arrival may be the first to show.
	const paneSaves = (owner: string) =>
		owner.startsWith('project:') || context.current.group.tabs.includes(owner)
	const owedAheadSaves = useRef(new Set<string>())
	const saveArrived = (owner: string) => {
		owedAheadSaves.current.delete(owner)
		void api
			.saveDraft(owner, draftsRef.current[owner] ?? '')
			.catch((failure) => showError(failure, 'save your draft'))
	}
	useEffect(() => {
		for (const owner of owedAheadSaves.current) if (paneSaves(owner)) saveArrived(owner)
	})
	typedAheadPorts.current = {
		front: () => draftOwnerRef.current,
		read: (owner) => draftsRef.current[owner],
		load: boxWords,
		write: (owner, words) => {
			draftEditRevisions.current.set(owner, (draftEditRevisions.current.get(owner) ?? 0) + 1)
			draftsRef.current[owner] = words
			setDrafts((all) => ({ ...all, [owner]: words }))
			if (paneSaves(owner)) saveArrived(owner)
			else owedAheadSaves.current.add(owner)
		},
		forget: (key) => {
			delete draftsRef.current[key]
			commandDrafts.current.delete(key)
			pasteRanges.current.delete(key)
			draftEditRevisions.current.delete(key)
			setDrafts((all) => omitRecords(all, new Set([key])))
		},
		files: (owner) => filesIn(owner) ?? 'adding',
		command: (owner) => holdsCommand(marksOf(owner), owner),
		markCommand: (owner, on) => markCommand(marksOf(owner), owner, on),
		moveCommand: (from, to, words, box) => moveCommandDraft(from, to, words, box),
		movePasted: (from, to, box) => movePasted(from, to, box),
		moveComments,
		edited: (owner, box, edit, after) => {
			const paste = pendingPaste.current
			if (paste) pendingPaste.current = { ...paste, owner, start: after + paste.start }
			changeDraft(owner, box, edit, false)
		},
		writable: paneSaves,
		changed: () => setTypedAheadMoves((moves) => moves + 1),
		wait: (press) => {
			setPlaceDropped((at) => (at === press.owner ? undefined : at))
			keepPress(press)
		},
		notSent: (owner, left) => {
			setPlaceDropped(owner)
			if (left) notify(PLACE_LEFT_LINE, { tone: 'warning' })
		},
	}
	const [boxMoves] = useState(boxMoveQueue)
	const boxFilesRef = useRef(attached.get)
	boxFilesRef.current = attached.get
	const boxAddingRef = useRef(attached.isBusy)
	boxAddingRef.current = attached.isBusy
	const carryPendingDraft = useCallback((from: string, target: string) => {
		pendingCarry.current = { from, target }
		// Files dropped on the box in front that it could not take yet go along as well.
		if (from === draftOwnerRef.current) setMadeFromHome(target)
	}, [])
	// Before the new box is painted or can take a key.
	useLayoutEffect(() => {
		const carry = pendingCarry.current
		if (!carry || carry.target !== draftOwner) return
		pendingCarry.current = undefined
		moveComments(carry.from, carry.target)
		const moved = !boxMoves.busy() && handOver(carry.from, carry.target)
		const press = heldPressRef.current
		// An Enter pressed on just what this box holds now goes on waiting here. What asked for a
		// worktree waited for a conversation of its own.
		if (
			moved &&
			press?.owner === carry.from &&
			press.words === draftsRef.current[carry.target] &&
			(press.place?.worktree ?? 'null') === 'null'
		)
			keepPress({
				...press,
				owner: carry.target,
				place: undefined,
				reading: true,
				files: undefined,
				edits: draftEditRevisions.current.get(carry.target) ?? 0,
			})
		else if (carry.from !== carry.target) endPress(carry.from, carry.target)
		if (moved) return
		void boxMoves(() => moveBoxRef.current(carry.from, carry.target)).catch((failure) =>
			showError(failure, 'move your message'),
		)
	})
	const composerFocusFor = useRef(-1)
	// In the step that draws the box, so that no key comes in between.
	useLayoutEffect(() => {
		const field = input.current
		if (composerFocusFor.current !== navigation.current || !field || field.disabled) return
		if (!context.current.focused || context.current.frozen) return
		if (focusOwedBox(field)) composerFocusFor.current = -1
	})
	// A folder this app trusted whose automatic settings changed asks again, once per change,
	// as soon as it is known: until the person answers it behaves as untrusted.
	const promptedChanges = useRef(new Map<string, string>())
	useEffect(() => {
		// Trusted again: the same words later are about another change.
		for (const item of projects) if (item.trusted) promptedChanges.current.delete(item.id)
		if (folderAccess) return
		for (const item of projects) {
			if (item.trusted || item.status !== 'ready' || !item.settingsChanged?.length) continue
			const signature = item.settingsChanged.join('|')
			if (promptedChanges.current.get(item.id) === signature) continue
			promptedChanges.current.set(item.id, signature)
			setFolderAccess({ projectId: item.id })
			return
		}
	}, [projects, folderAccess])
	// A project opens on its own chat while the Overview setting is on; otherwise on its draft
	// conversation.
	const overviewLanded = useRef<ConversationView | undefined>(undefined)
	/** Whether this project may have a chat after all: projects had none at the last run. */
	const chatUnsettled = useCallback(
		(item: ProjectView) =>
			!item.palId && !item.isChat && Boolean(api.openOverview) && overviewUnsettled(),
		[api],
	)
	const landOpenConversationRef = useRef<(view: ConversationView, from?: string) => Promise<void>>(
		async () => {},
	)
	const landingTarget = useCallback(
		async (item: ProjectView, generation: number): Promise<string> => {
			const unsettled = chatUnsettled(item)
			const chat = !item.palId && !item.isChat && overviewIsOn()
			if (chat && api.openOverview && item.trusted && item.status === 'ready') {
				try {
					const view = await makeOverviewRef.current(item.id)
					overviewLanded.current = view
					return view.id
				} catch {
					// The chat could not be made now: the project opens on its ordinary conversation.
				}
			}
			const { tabs } = context.current.group
			const draft = await createProjectDraft(item, generation)
			// One from before holds words of its own, which are there when it shows.
			if (draft) await typedAheadPorts.current.load(draft).catch(() => undefined)
			if (unsettled && draft && generation === navigation.current)
				setOpenedAhead({ id: item.id, draft, generation, tab: tabs.includes(draft) })
			return draft
		},
		[api, createProjectDraft, chatUnsettled],
	)
	// The chat a project landed on opens like any conversation: its tab, its history.
	const arriveOverview = useCallback((target: string): boolean => {
		const view = overviewLanded.current
		if (!view || view.id !== target) return false
		overviewLanded.current = undefined
		// The opening takes the box with it, and hands it over only once this pane shows the chat:
		// when another pane holds it, nothing is left waiting here for a later draft.
		const from = pendingCarry.current?.from
		pendingCarry.current = undefined
		void landOpenConversationRef.current(view, from).catch(() => undefined)
		return true
	}, [])
	/** `source`, where it holds files that a folder not ready for them does not take yet. */
	const filesWait = (item: ProjectView | undefined, source: string | undefined) =>
		source &&
		item &&
		(item.status !== 'ready' || !item.trusted) &&
		(boxFilesRef.current(source).length > 0 || boxAddingRef.current(source))
			? source
			: undefined
	const filesWaitRef = useRef(filesWait)
	filesWaitRef.current = filesWait
	const paneOwnerOfRef = useRef(paneOwnerOf)
	paneOwnerOfRef.current = paneOwnerOf
	// A new project opens at once, while its engine starts; when it is ready its first conversation
	// is made and the screen moves onto it, unless the person went somewhere else meanwhile.
	useEffect(() => {
		void restoreAsked
		void waitingTick
		if (frozen || noticeWaits) return
		const due = paneWay.current.due(projects, terminalInFront)
		if (!due) return
		const { owed, item } = due
		// The navigation at landing: if the person went elsewhere meanwhile, nothing moves them back.
		const { generation } = owed
		void (async () => {
			const { held } = owed
			if (held)
				await boxMoves(() => moveBoxRef.current(held, paneOwnerOfRef.current(item.id))).catch(
					(failure) => showError(failure, 'move your message'),
				)
			if (generation !== navigation.current) return
			if (owed.home) return
			const target = owed.asNew ? '' : await landingTarget(item, generation)
			if (generation !== navigation.current) return
			// What opens now is a way of its own, and its failure does not ask for this one again.
			paneWay.current.opened(owed)
			if (owed.asNew)
				return act(() =>
					heldKeyboard.goOn(() => newConversationRef.current(owed.asNew?.fill, item.id)),
				)
			if (!target) return
			arriveWithBox({
				target,
				from: paneOwnerOfRef.current(item.id),
				box: target,
				carry: carryPendingDraft,
				opened: arriveOverview,
				show: () => {
					// One from before is read now, and its box goes on meanwhile.
					setPickedChat(target)
					setSessionId(target)
				},
			})
		})()
			.catch((failure) => {
				turnBack(generation)
				showError(failure, 'open the new project')
			})
			.finally(() => paneWay.current.opened(owed))
	}, [
		projects,
		restoreAsked,
		waitingTick,
		noticeWaits,
		frozen,
		terminalInFront,
		turnBack,
		act,
		landingTarget,
		arriveOverview,
		carryPendingDraft,
		boxMoves,
		showError,
	])
	// A project that was just added lands on its chat with the composer focused; there is no
	// step in between for a trusted one.
	const landOnProject = useCallback(
		async (item: ProjectView, generation: number, source?: string) => {
			updateProject(item)
			// Files cannot go to a folder that is not ready for them; their words wait with them.
			const held = source === draftOwnerRef.current ? filesWaitRef.current(item, source) : undefined
			// A project whose engine is still starting (a new one), or that waits for the person's
			// say, gets its chat when it is ready.
			if (item.status === 'connecting' || !item.trusted)
				paneWay.current.owed = { id: item.id, generation, held }
			// Main trusted an ordinary pick itself; a broad folder or one with settings that run
			// code waits for the dialog.
			if (item.broadFolder) setFolderAccess({ projectId: item.id, broad: item.broadFolder })
			else if (item.riskySettings)
				setFolderAccess({ projectId: item.id, risky: item.riskySettings })
			if (generation !== navigation.current) return
			// Sending stays held until the draft is in front: a message sent in between would make
			// its own conversation, and the landing would then put the empty draft over it.
			await landWithSendHeld({
				hold: setLoading,
				current: () => generation === navigation.current,
				make: () => landingTarget(item, generation),
				arrive: (target) => {
					// Added from the box of a new conversation: what is in it comes along.
					const from = source === draftOwnerRef.current ? source : undefined
					rememberPlace(item.id)
					const pane = paneOwnerOfRef.current(item.id)
					arriveWithBox({
						target,
						from: held ? pane : (from ?? pane),
						box: target || pane,
						carry: carryPendingDraft,
						opened: arriveOverview,
						show: () => {
							boxPlace.current = from ? item.id : undefined
							setProjectId(item.id)
							setSessionId(target)
							setConversationSelection(null)
							setPalScreen(undefined)
							setRailSection(null)
							setPalsPage(false)
							setSideOpen(false)
							setJobsOpen(false)
						},
					})
				},
			})
			if (generation !== navigation.current) return
			// The composer of a project that was just added mounts, and is enabled, after this
			// render; a menu that started the add hands focus back to its button as it closes.
			// The effect below focuses it once it can take focus, for this navigation only.
			composerFocusFor.current = generation
			if (context.current.focused && !context.current.frozen) focusArrivedBox(input.current)
		},
		[updateProject, landingTarget, arriveOverview, carryPendingDraft, rememberPlace],
	)
	// What a pick (or an add-back) answered: a folder that still needs an answer waits in the
	// dialog and is not in the app yet; any other lands on its home.
	const adoptPicked = useCallback(
		async (item: ProjectView | null, generation: number, source?: string) => {
			const box = source ? { owner: source, generation } : undefined
			if (item?.pending && item.trustCheck) {
				// Not in the app yet, and not looked at yet: the dialog opens now and checks the folder itself.
				setFolderAccess({
					projectId: item.id,
					box,
					check: item.trustCheck,
					pending: { name: item.name, path: item.path },
				})
			} else if (item?.pending && (item.riskySettings || item.broadFolder)) {
				// Not in the app yet: only a confirmed answer adds it, and cancelling adds nothing.
				setFolderAccess({
					projectId: item.id,
					box,
					risky: item.riskySettings,
					broad: item.broadFolder,
					pending: { name: item.name, path: item.path },
				})
			} else if (item) {
				const { alreadyAdded, ...project } = item
				if (!alreadyAdded) setSetupOffer(project.id)
				await landOnProject(project, generation, source)
				// Said once, so a pick that adds nothing does not look like a silent failure.
				if (alreadyAdded) notify(`“${item.name}” is already in your projects, so it was opened.`)
			} else turnBack(generation)
		},
		[landOnProject, turnBack],
	)
	// `source` is the box a pick was made from. It goes with that pick alone, so a cancelled one
	// leaves nothing behind for the next.
	const openProject = useCallback(
		async (source?: string) => {
			const generation = setOut({ keeps: source })
			// The screen shows it is busy once a folder comes back from the chooser (`folder-chosen`),
			// not while the chooser is still opening.
			folderChoosing.current = generation
			try {
				await adoptPicked(await api.openProject(), generation, source)
			} catch (failure) {
				if (generation !== navigation.current) return
				turnBack(generation)
				throw failure
			} finally {
				if (folderChoosing.current === generation) folderChoosing.current = undefined
				if (generation === navigation.current) setLoading(false)
			}
		},
		[setOut, turnBack, adoptPicked, api],
	)
	const locateProject = useCallback(
		async (value: ProjectView, source?: string) => {
			if (!api.locateProject) return
			const generation = setOut({ keeps: source })
			folderChoosing.current = generation
			try {
				await adoptPicked(await api.locateProject(value.id), generation, source)
			} catch (failure) {
				if (generation !== navigation.current) return
				turnBack(generation)
				throw failure
			} finally {
				if (folderChoosing.current === generation) folderChoosing.current = undefined
				if (generation === navigation.current) setLoading(false)
			}
		},
		[setOut, turnBack, adoptPicked, api],
	)
	const newProjectOpenRef = useRef(newProjectOpen)
	newProjectOpenRef.current = newProjectOpen
	const createBox = useRef<PickedBox>(undefined)
	const newProjectFolder = useRef<() => void>(undefined)
	const openNewProject = useCallback(() => {
		createBox.current = undefined
		setNewProjectOpen(true)
	}, [])
	const closeNewProject = useCallback(() => {
		createBox.current = undefined
		setNewProjectOpen(false)
	}, [])
	// Any other move (a project, a conversation, a page) leaves the screen behind.
	useEffect(() => {
		void [projectId, sessionId, railSection, palsPage]
		setNewProjectOpen(false)
	}, [projectId, sessionId, railSection, palsPage])
	const submitNewProject = useCallback(
		async (input: NewProjectInput) => {
			if (!api.createProject)
				throw newProjectFailure(new Error('Restart the desktop app, then try again.'))
			const { source } = startFolderTry(createBox.current, navigation)
			const generation = setOut({ keeps: source })
			if (source !== undefined && createBox.current) createBox.current.generation = generation
			setLoading(true)
			try {
				let item: ProjectView
				try {
					item = await api.createProject(input)
				} catch (failure) {
					throw newProjectFailure(failure)
				}
				// A folder that still needs the person's say opens the trust dialog, over the form.
				if (item.pending) {
					const token =
						item.broadFolder?.token ?? item.riskySettings?.token ?? item.trustCheck?.token
					newProjectWaiting.current = token ? { token, input } : undefined
					await adoptPicked(item, generation, source)
					return
				}
				createBox.current = undefined
				setNewProjectOpen(false)
				const { createNote, alreadyAdded, ...project } = item
				if (!alreadyAdded) setSetupOffer(project.id)
				await landOnProject(project, generation, source)
				if (createNote) notify(createNote, { tone: 'warning' })
				if (alreadyAdded) notify(alreadyAddedText(item.name, input), { tone: 'warning' })
			} finally {
				if (generation === navigation.current) setLoading(false)
			}
		},
		[setOut, adoptPicked, landOnProject, api],
	)
	/** The box `from` goes to a place's own box. Its files wait until that folder takes them. */
	const carryHome = (from: string, item: ProjectView | undefined, id: string) => {
		const held = filesWait(item, from)
		if (held) paneWay.current.owed = { id, generation: navigation.current, held, home: true }
		else carryPendingDraft(from, paneOwnerOf(id))
	}
	/**
	 * A place picked in the bar of a box with no tab, or before that place can take a conversation:
	 * nothing is made, the box only moves. A tab in front stays in the strip, not open.
	 */
	const chooseHomePlace = (id: string) => {
		const generation = setOut({ keeps: draftOwner })
		boxPlace.current = id
		setHeldTab(group.activeTabId || undefined)
		const item = projects.find((item) => item.id === id)
		carryHome(draftOwner, item, id)
		setProjectId(id)
		rememberPlace(id)
		composerFocusFor.current = generation
	}
	const leaveProject = async () => {
		const from = draftOwner
		rememberPlace('')
		if (!api.openChat) throw new Error('Restart the desktop app to open a normal conversation.')
		const generation = setOut({ keeps: from })
		setLoading(true)
		try {
			const item = await api.openChat()
			updateProject(item)
			if (generation !== navigation.current) return
			const target = await createProjectDraft(item, generation)
			if (generation !== navigation.current) return
			carryPendingDraft(from, target)
			setProjectId(item.id)
			setSessionId(target)
			setConversationSelection(null)
			setPalScreen(undefined)
			setRailSection(null)
			setPalsPage(false)
			setSideOpen(false)
			setJobsOpen(false)
			requestAnimationFrame(() => focusArrivedBox(input.current))
		} catch (failure) {
			turnBack(generation)
			throw failure
		} finally {
			if (generation === navigation.current) setLoading(false)
		}
	}
	// A project opens on its own chat, with its panel beside it. `draft` is for choosing the
	// project of an ordinary conversation, which stays an ordinary conversation. `asNew` is a "New"
	// that waits for this project.
	const selectProject = async (
		id: string,
		opening: 'chat' | 'draft' = 'chat',
		from?: string,
		asNew?: OwedPlace['asNew'],
	) => {
		const item = projects.find((item) => item.id === id)
		if (!item || context.current.frozen) return
		rememberPlace(id)
		// Picked in the bar of a box (`from`), the box stays; opened from its row, the project's own screens.
		boxPlace.current = from ? id : undefined
		const chat =
			opening === 'chat' &&
			!item.palId &&
			!item.isChat &&
			Boolean(api.openOverview) &&
			overviewIsOn()
		// The chat a start is bringing back is this one: its box is in front, or takes up what was
		// typed after another name was pressed.
		const restored = savedViews.find(
			(row) => row.id === (restoreBox || (restoreHold && group.activeTabId)),
		)
		if (chat && restored?.overview && restored.projectId === id) {
			return openingAnother(restored.id) ? stayWith(restored) : input.current?.focus()
		}
		const unsettled = opening === 'chat' && !from && chatUnsettled(item)
		const usable = item.status === 'ready' && item.trusted
		if (chat && usable) {
			await openOverview(id)
			return
		}
		if (from && !chat && !usable) {
			setSessionId('')
			setConversationSelection(null)
			setPalScreen(undefined)
			setSideOpen(false)
			setJobsOpen(false)
			return chooseHomePlace(id)
		}
		// Pressed by its name, the project takes what is typed from here on.
		const generation = setOut(from ? { keeps: from } : { project: id })
		if (!from) earlyKeys.begin(generation, heldKeyboard.pressed)
		// Still connecting or waiting for access: its home says so now, and the chat, or the draft where
		// projects have none, opens once it can.
		const held = filesWait(item, from)
		if (!usable) paneWay.current.owed = { id, generation, held, ...(asNew ? { asNew } : {}) }
		if (!from) composerFocusFor.current = generation
		setLoading(true)
		let arrived = false
		try {
			const target = await createProjectDraft(item, generation)
			if (generation !== navigation.current) return
			const pane = paneOwnerOf(id)
			if (!from) {
				// After what the project's box holds, and with it to the draft; straight to the draft
				// where that box holds nothing, so that no second box is carried over the typing.
				const carried = Boolean(await boxWords(pane)) || attached.get(pane).length > 0
				const box = carried || !target ? pane : target
				await boxWords(box)
				// Read as well, for the words to go on to it in one step.
				if (box === pane && target) await boxWords(target)
				if (generation !== navigation.current) return
				typedAhead.heading(generation, box)
				typedAhead.arrive(box)
			}
			carryPendingDraft(held ? pane : (from ?? pane), target || pane)
			projectLanding.current = { session: target, generation }
			setProjectId(id)
			setSessionId(target)
			if (unsettled && target)
				setOpenedAhead({ id, draft: target, generation, tab: group.tabs.includes(target) })
			setConversationSelection(null)
			setPalScreen(undefined)
			setRailSection(null)
			setPalsPage(false)
			setSideOpen(false)
			setJobsOpen(false)
			arrived = true
		} finally {
			typedAhead.settle(generation)
			earlyKeys.over(generation)
			if (generation === navigation.current) setLoading(false)
			if (!arrived) turnBack(generation)
		}
	}
	selectProjectRef.current = selectProject
	/** How the message in `openedAhead` was set to go before the person changed anything. */
	const settingsAhead = useRef<{ draft: string; settings: string }>(undefined)
	if (!openedAhead) settingsAhead.current = undefined
	else if (openedAhead.draft === draftOwner && !savedSettings.loading)
		settingsAhead.current ??= {
			draft: draftOwner,
			settings: JSON.stringify(savedSettings.get(draftOwner)),
		}
	/**
	 * Something was begun in a draft: a message, on its way or sent, or what its box holds. So it was
	 * with a dictation, a menu that is open, and another model, effort or mode.
	 */
	const begunIn = async (draft: string): Promise<boolean> => {
		const occupied = await draftOccupied(draft)
		const made = threadsRef.current[draft]
		const before = settingsAhead.current
		return (
			occupied ||
			voice.phase !== 'off' ||
			somethingOpenOver() ||
			(before?.draft === draft && before.settings !== JSON.stringify(savedSettings.get(draft))) ||
			boxMoves.busy() ||
			holdsCommand(viewState, draft) ||
			outgoingRef.current.some((item) => item.owner === draft) ||
			Boolean(made?.running || made?.messages.length)
		)
	}
	const begunInRef = useRef(begunIn)
	begunInRef.current = begunIn
	// Nothing waits for the settings: the project opened on its draft, which works like any other. Where
	// they say that it has a chat, that takes the draft's place, unless something was begun there, the
	// person went on or is in another pane, or the chat cannot be made.
	useEffect(() => {
		if (!openedAhead || openedAhead.draft !== sessionId || terminalInFront) return
		let current = true
		void (async () => {
			const { id, draft, generation, tab } = openedAhead
			const stays = async () => !context.current.focused || (await begunInRef.current(draft))
			const comes = (await overviewSettled()) && !(await stays()) && current
			const chat = comes && (await makeOverviewRef.current(id).catch(() => undefined))
			const gone = !chat || (await stays())
			if (!current) return
			setOpenedAhead(undefined)
			if (gone || navigationSuperseded(generation)) return
			await act(() => heldKeyboard.goOn(() => selectProjectRef.current(id)))
			// Nobody asked for the draft it opened on: its tab goes with it.
			if (!tab && activeSession.current === chat.id)
				void retireTabs([draft], context.current.group.id)
		})()
		return () => {
			current = false
		}
	}, [openedAhead, sessionId, terminalInFront, navigationSuperseded, act, retireTabs])
	/** What is kept of a conversation's box: its words, its settings and its files. */
	const readBox = useCallback(
		(id: string) => {
			// Words put in the box after the stored draft was asked for, carried from another box, are
			// newer than what was stored. While they are still being carried the store has the older ones.
			const boxed = draftsRef.current[id]
			const carried = boxMoves.busy() ? boxed : undefined
			// A message on its way has left the box; its words stay stored until it is taken.
			const sent = sendingRef.current.has(id)
				? outgoingRef.current.find((item) => item.owner === id)?.text
				: undefined
			const inBox = (stored: string) => carried ?? (stored === sent ? '' : stored)
			const reads = {
				draft: api.draft(id).then((stored) => ({ stored: inBox(stored), boxed })),
				settings: savedSettings.refresh(id),
				files: attached.reload(id),
			}
			// Whoever uses them says why one failed; asked ahead, they may never be used.
			void Promise.allSettled(Object.values(reads))
			return reads
		},
		[api, savedSettings.refresh, attached.reload, boxMoves],
	)
	/** A press began in the sidebar: main reads meanwhile what this pane does not hold. */
	const readAhead = useCallback(
		(ofProject: string, id?: string) => {
			if (id && (id === activeSession.current || warmSessions.current.read(id, ofProject))) return
			void api.readAhead?.(ofProject, id).catch(() => undefined)
		},
		[api],
	)
	const openConversation = useCallback(
		(
			view: ConversationView,
			collection: ConversationCollection = 'projects',
			restoring = false,
			/** A box that comes to this conversation once this pane shows it. */
			from?: string,
		) => {
			if (removedConversations.current.has(view.id) || removedProjects.current.has(view.projectId))
				return Promise.resolve()
			const flight = openFlights.current.get(view.id)
			if (flight?.generation === navigation.current) {
				// Pressed while it opens: whatever waited for its turn after that is not wanted now.
				if (!restoring) forgetDeferred()
				return flight.promise
			}
			const generation = restoring
				? paneWay.current.step()
				: setOut({
						to: view.id,
						...(view.overview ? { chatOf: view.projectId } : {}),
						keeps: from,
					})
			// Pressed by the person, and not what a project opens by itself.
			if (!restoring && from === undefined)
				earlyKeys.begin(generation, heldKeyboard.pressed, view.id)
			wantedChat.current = view.id
			// The home whose box comes along stays on screen, in use, until this conversation is read.
			const homeStays = !!from && from === draftOwnerRef.current && !activeSession.current
			if (homeStays) setArrivingChat(view.id)
			// Picked by the person, or by what moved the tabs of a pane already in use. The saved tab a
			// start brings back keeps the outline until it is read.
			const picked = !restoring || readOnce.current
			if (picked) setPickedChat(view.id)
			const resumeTurns = restoring ? undefined : pauseTurns(transcript.current)
			const pending = (async () => {
				writePresentation.current()
				if (!restoring) {
					if (context.current.frozen) return turnBack(generation)
					// Its tab may still be closing behind the one picked in between. That close lands
					// first: after this it would take the conversation off the screen again.
					const closing = closingBehind.current.get(view.id)
					if (closing) {
						await closing.catch(() => undefined)
						if (generation !== navigation.current) return
					}
					const next = await bringToFront('open', view.id).catch((failure) => {
						turnBack(generation)
						throw failure
					})
					const destination = next.layout.windows.find((item) => item.id === windowId)
					if (generation !== navigation.current) return
					if (destination?.focusedGroupId !== context.current.group.id) {
						// Another pane holds it and took the focus.
						return turnBack(generation)
					}
					abandonTabRestore()
					// A Pal has one tab: opening its newest conversation replaces an older one.
					// With the strip hidden the conversation just opened takes the place of the one before.
					const stale = [
						...stalePalTabs(view, context.current.group.tabs, catalogueRows.current.conversations),
						...(showTabsRef.current
							? []
							: tabsReplacedOnOpen(
									view,
									context.current.group.tabs,
									catalogueRows.current.conversations,
								)),
					]
					// An older tab that holds an unsent draft or attachments stays open. The others close
					// behind this one: waiting for them would keep the picked conversation's box off
					// until its history is read, since a held pane lets its own work finish first.
					const groupId = context.current.group.id
					if (stale.length) void retireTabs(stale, groupId)
				}
				closedTabs.current.delete(view.id)
				setPalScreen(undefined)
				if (snapshotRead.current) snapshotRead.current.events.length = 0
				await warmSessions.current.whenSettled(view.id)
				if (generation !== navigation.current) return
				openingHistory.current = generation
				const remembered = warmSessions.current.read(view.id, view.projectId)
				// Nothing was ever sent in it: there are no words to wait for, and main holds it already.
				const blank = restoring && view.unsent === true && !view.palId
				let read: NonNullable<typeof snapshotRead.current> | undefined
				if (remembered) snapshotRead.current = null
				let shown = false
				/** The messages on screen were read before the pane was told of a change. */
				let overtakenHistory = false
				/** Leaves what the pane shows for this conversation, until it has. */
				let departure: Departure | undefined
				const showConversation = () => {
					if (shown) return
					shown = true
					setSessionId(view.id)
					setConversationSelection({ sessionId: view.id, collection })
					setProjectId(view.projectId)
					setRailSection(null)
					setPalsPage(false)
					setSideOpen(false)
					// This view record is scoped to the selected catalogue conversation;
					// it never supplies history or write authority.
					const presentation = readWorkspacePresentation(viewState, view.id, view.palId)
					const disclosureView = {
						sessionId: view.id,
						choices: presentation?.workDisclosures ?? {},
					}
					workDisclosureViewRef.current = disclosureView
					setWorkDisclosureView(disclosureView)
					// Drawn already, at the place it was left at or where the reader has gone since.
					const drawn = earlyRef.current?.sessionId === view.id
					if (presentation) {
						setPalScreen(
							!restoring && presentation.palScreen
								? { ...presentation.palScreen, activeTab: 'chat' }
								: presentation.palScreen,
						)
						setComputerChatState(presentation.computerChat)
						setFloatingChatMinimizedState(presentation.floatingChatMinimized)
						setPalProfileOpen(presentation.palProfileOpen)
						setComputerProfileOpen(presentation.computerProfileOpen)
						setJobsOpen(presentation.jobsOpen)
					} else setJobsOpen(false)
					if (!drawn) {
						const place = readingPlace(presentation, {
							generation,
							sessionId: view.id,
							pal: Boolean(view.palId),
						})
						follow.current = place?.follow ?? true
						pendingPresentationScroll.current = place
					} else if (pendingPresentationScroll.current)
						pendingPresentationScroll.current.generation = generation
					// What was typed ahead of this box is in it from its first frame.
					typedAhead.arrive(view.id)
				}
				try {
					/** The stored words this opening put in the box. */
					let shownDraft: string | undefined
					// A picked conversation's box takes words before its history is read, so the words
					// it kept are in it first: what is typed goes after them. So does what was typed
					// ahead of this box.
					const readKept = async () => {
						if (
							!((!remembered && picked && !homeStays) || typedAhead.heads(view.id)) ||
							draftsRef.current[view.id] !== undefined
						)
							return
						const kept = await api.draft(view.id).catch(() => undefined)
						if (generation !== navigation.current) return
						if (kept !== undefined && draftsRef.current[view.id] === undefined) {
							shownDraft = kept
							draftsRef.current[view.id] = kept
							setDrafts((all) => ({ ...all, [view.id]: kept }))
						}
					}
					if (remembered) {
						await readKept()
						if (generation !== navigation.current) return
					}
					let status = remembered?.providers
					if (!remembered) {
						// The panes' stores join a read still out, so one from before a change has to end
						// before it is asked again.
						let outstanding: Promise<unknown> = Promise.resolve()
						const admitted = await admitOpening(
							warmSessions.current,
							{
								sessionId: view.id,
								projectId: view.projectId,
								drained: () => outstanding,
								// A pane that closed must not ask again: asking opens the tab again.
								wanted: () =>
									mounted.current &&
									generation === navigation.current &&
									!removedConversations.current.has(view.id) &&
									!removedProjects.current.has(view.projectId),
							},
							async (ticket, attempt) => {
								const previousHistory = loadedHistory.current.get(view.id)
								const retained =
									previousHistory?.projectId === view.projectId &&
									previousHistory.connection === ticket.connection
								/** What is drawn meanwhile; not a question whose answer is missing. */
								const saved = retained && !previousHistory.behind
								// Of a start's own conversation the answers may be here already.
								const ahead = restoring && attempt === 1 ? askAhead.current.take(view) : undefined
								const arriving = {
									generation,
									sessionId: view.id,
									events: [...(ahead?.events ?? [])],
									characters: 0,
									overflow: false,
								}
								read = arriving
								snapshotRead.current = arriving
								departure = new Departure(() => {
									// Retained messages are a saved display, never admission. Main's
									// current history and all metadata must still succeed before actions.
									setRestoringTabs(true)
									hydratedSession.current = null
									setProviderOwner('')
									// A read that starts over keeps what the last one showed, as being read.
									setHistoryDisplay((current) =>
										attempt > 1 && current?.sessionId === view.id
											? { ...current, refreshing: true }
											: {
													sessionId: view.id,
													saved,
													refreshing: true,
													pending: !saved && !blank,
												},
									)
									if (!homeStays) {
										showConversation()
										// The box of a picked conversation is owed the cursor as soon as it shows.
										if (picked) composerFocusFor.current = generation
									}
								})
								const askHistory = () => api.openConversation(view.projectId, view.id)
								const reading = ahead?.history.catch(askHistory) ?? askHistory()
								// A refusal is said where it is waited for, below.
								void reading.catch(() => undefined)
								if (attempt === 1) await readKept()
								if (generation !== navigation.current) return
								// Words that come at once are drawn with the conversation: until then the pane
								// keeps what it shows, and after a moment it shows that it waits.
								if (attempt === 1 && !retained && !restoring && !blank && !homeStays)
									departure.soon(() => generation === navigation.current)
								else departure.now()
								const readMetadata = () => {
									const askProviders = () => api.providers(view.projectId, view.id)
									const providers = ahead?.providers.catch(askProviders) ?? askProviders()
									const box = ahead?.box() ?? readBox(view.id)
									const reads = [
										providers,
										box.draft.then(({ stored: savedDraft, boxed }) => {
											// The owned local draft can be displayed while model readiness
											// is pending. Publishing it does not enable the composer.
											if (
												generation === navigation.current &&
												draftsRef.current[view.id] === boxed &&
												(restoring || boxed === undefined || boxed === shownDraft)
											) {
												shownDraft = savedDraft
												draftsRef.current[view.id] = savedDraft
												setDrafts((all) => ({ ...all, [view.id]: savedDraft }))
											}
										}),
										box.settings,
										box.files,
									] as const
									outstanding = Promise.allSettled(reads)
									return Promise.all(reads)
								}
								// A retained session already exists in main. Its independent metadata
								// can overlap history; first opens wait for main registration.
								const metadata = retained || blank ? readMetadata() : undefined
								void metadata?.catch(() => {})
								if (!ahead && !retained && !blank && !view.palId && attempt === 1)
									void api.firstRead?.(view.projectId, view.id).then(
										(first) => {
											// Once it is read, or another is wanted, this has nothing to add.
											if (!first || snapshotRead.current !== arriving) return
											if (generation !== navigation.current || arriving.events.length) return
											departure?.now()
											const told = {
												sessionId: view.id,
												thread: threadOf(first),
											}
											setHistoryDisplay((current) =>
												current?.sessionId === view.id && current.pending
													? { ...current, told }
													: current,
											)
										},
										() => undefined,
									)
								const history = await reading
								if (generation !== navigation.current) return
								departure.now()
								if (arriving.overflow) throw new OpeningOverflowError()
								overtakenHistory = !warmSessions.current.current(ticket)
								const replay = [...arriving.events]
								if (snapshotRead.current === arriving) snapshotRead.current = null
								const told = earlyRef.current
								const restored = inPlaceOf(
									told?.sessionId === view.id ? told.thread : threadsRef.current[view.id],
									threadOf(history, replay),
								)
								setThreads((all) =>
									(all[view.id]?.revision ?? 0) > restored.revision
										? all
										: { ...all, [view.id]: restored },
								)
								loadedHistory.current.set(view.id, {
									projectId: view.projectId,
									connection: ticket.connection,
								})
								setHistoryDisplay({
									sessionId: view.id,
									saved: false,
									refreshing: false,
								})
								if (!homeStays) showConversation()
								const askReady = () => api.readyConversation?.(view.projectId, view.id)
								const [[available]] = await Promise.all([
									metadata ?? readMetadata(),
									ahead?.ready.catch(askReady) ?? askReady(),
								])
								return { providers: available, modelSettings: new Map() }
							},
						)
						if (!admitted) return
						status = admitted.providers
					}
					if (!status) return
					hydratedSession.current = view.id
					setError(
						harnessChoiceFailure.current?.sessionId === view.id
							? harnessChoiceFailure.current.message
							: '',
					)
					setProviders(status)
					setProviderOwner(JSON.stringify([view.projectId, view.id]))
					showConversation()
					setReadConversation(view.id)
					readOnce.current = true
					const along = boxToTakeAlong(from, sendingRef.current)
					if (along && generation === navigation.current) carryPendingDraft(along, view.id)
					setTabsRestored(true)
					setRestoringTabs(false)
					if (context.current.focused && !context.current.frozen) focusArrivedBox(input.current)
				} catch (failure) {
					if (generation === navigation.current) {
						departure?.now()
						if (homeStays) showConversation()
						setHistoryDisplay((current) =>
							current?.sessionId === view.id
								? {
										...current,
										saved: current.saved || overtakenHistory,
										refreshing: false,
										told: undefined,
									}
								: current,
						)
						throw failure
					}
				} finally {
					departure?.cancel()
					if (read && snapshotRead.current === read) snapshotRead.current = null
					if (openingHistory.current === generation) openingHistory.current = null
				}
			})()
			const current = { generation, promise: pending }
			openFlights.current.set(view.id, current)
			const settled = () => {
				const last = openFlights.current.get(view.id) === current
				if (last) openFlights.current.delete(view.id)
				if (!restoring) typedAhead.settle(generation)
				earlyKeys.over(generation)
				resumeTurns?.()
				if (!homeStays) return
				setArrivingChat((now) => (now === view.id ? '' : now))
				// The person went on from the home meanwhile: it stays, over the chat's tab.
				if (last && generation !== navigation.current && !activeSession.current) setHeldTab(view.id)
			}
			void pending.then(settled, settled)
			return pending
		},
		[
			abandonTabRestore,
			forgetDeferred,
			setOut,
			turnBack,
			api,
			bringToFront,
			windowId,
			readBox,
			carryPendingDraft,
			retireTabs,
			typedAhead,
			earlyKeys,
		],
	)
	landOpenConversationRef.current = (view, from) =>
		heldKeyboard.goOn(() => openConversation(view, 'projects', false, from))
	/**
	 * A press on the conversation this pane has in front, while an older press leads elsewhere: that
	 * one ends, and a tab it is already bringing to the front goes behind this one again.
	 */
	const stayWith = (view: ConversationView) => {
		const leaving = [...openFlights.current].some(
			([id, flight]) => id !== view.id && flight.generation === navigation.current,
		)
		const generation = setOut({
			to: view.id,
			...(view.overview ? { chatOf: view.projectId } : {}),
		})
		// A project's own page the pane stood on is not where it goes back to.
		paneWay.current.shows('', view.id)
		if (leaving || activeTerminal) {
			// Until the host has moved it back, the tab it shows in between is not opened.
			void bringToFront('activate', view.id).then(
				() => setRestoreAsked((asked) => asked + 1),
				(failure) => showError(failure, 'switch tabs'),
			)
		}
		turnBack(generation)
		input.current?.focus()
	}
	/** The box in front until what was pressed is there: at a start, the one of the tab it brings back. */
	const boxAhead = () => (restoreHold ? group.activeTabId : draftOwnerRef.current)
	/** A press on what is not listed yet: the box in front is for that from the first key on. */
	const setOutToWait = (way: Way): number => {
		const generation = setOut({ ...way, ahead: boxAhead() })
		composerFocusFor.current = generation
		earlyKeys.begin(generation, heldKeyboard.pressed)
		return generation
	}
	/**
	 * A press on a conversation its project has not listed yet: it opens once it is listed, and the
	 * pane goes on meanwhile with what it had, but for its box: what is typed there is for the
	 * conversation pressed. The conversation the pane has is that already.
	 */
	const openWhenListed = (
		view: ConversationView,
		collection: ConversationCollection,
		gone?: () => void,
	) => {
		if (view.id === group.activeTabId && !restoresNoTab && !activeTerminal && !pageOpen)
			return stayWith(view)
		const generation = setOutToWait({
			to: view.id,
			...(view.overview ? { chatOf: view.projectId } : {}),
		})
		paneWay.current.waiting = { view, collection, navigation: generation, gone }
		turnBack(generation)
		// Nothing is listed yet for this project: the effect that opens it looks again when it is.
		setWaitingTick((value) => value + 1)
	}
	const openWhenListedRef = useRef(openWhenListed)
	openWhenListedRef.current = openWhenListed
	/**
	 * Asks main for the conversation of a scheduled run, which may have to wait for the run's folder:
	 * the pane goes on meanwhile with what it had. Answers nothing where the person went elsewhere
	 * since, so that the run does not take the pane from there.
	 */
	const askForRun = async (
		id: string,
		folder: string | undefined,
	): Promise<ScheduledRunOpening | undefined> => {
		if (!api.openScheduledRun) return undefined
		const generation = setOut({ to: id })
		paneWay.current.pressed = { navigation: generation }
		turnBack(generation)
		const goneOn = () => {
			if (paneWay.current.pressed?.navigation === generation) forgetDeferred()
			return navigationSuperseded(generation)
		}
		try {
			const opening = await api.openScheduledRun(id, folder)
			return goneOn() ? undefined : opening
		} catch (failure) {
			if (goneOn()) return undefined
			throw failure
		}
	}
	const askForRunRef = useRef(askForRun)
	askForRunRef.current = askForRun
	// The first list of projects: a pane with no conversation takes its place from it.
	const arrivedList = useRef((_items: readonly ProjectView[]) => {})
	arrivedList.current = (items) => {
		if (activeSession.current || items.some((item) => item.id === activeProjectId.current)) return
		const next = homePlace(items, { remembered: viewState.getItem(HOME_PLACE_KEY) })
		const none = paneOwnerOf('')
		// Words typed before the list arrived move to the place when it does.
		if (next && (draftEditRevisions.current.get(none) ?? 0) > 0)
			carryHome(
				none,
				items.find((item) => item.id === next),
				next,
			)
		if (startAtHome || !context.current.group.activeTabId) boxPlace.current = next
		setProjectId(next)
	}
	useEffect(() => {
		let current = true
		void tabRestoreAttempt
		setProjectsLoaded(false)
		void api
			.projects()
			.then((items) => {
				if (!current) return
				heldConnections.current.listed(items)
				setProjects(items)
				setProjectsLoaded(true)
				arrivedList.current(items)
			})
			.catch((failure) => {
				if (!current) return
				showError(failure, 'load your projects')
				const target = context.current.group.activeTabId
				if (target) onLoadFailure(target, failure)
			})
		return () => {
			current = false
		}
	}, [api, tabRestoreAttempt, onLoadFailure, showError])
	// Only a project that has not been listed yet is listed: a project that connects after the
	// others adds its own rows and leaves the rest of the catalogue as it is. A tab this window does
	// not know yet still asks every readable project.
	const listing = useRef({
		listed: new Set<string>(),
		inflight: 0,
		latest: { projects: [] as ProjectView[], tabsKey: '' },
		attempt: 0,
		// A project whose list was refused is read once more, silently, before anything is said.
		retried: new Set<string>(),
	})
	const [listingRetry, setListingRetry] = useState(0)
	useEffect(() => {
		void tabRestoreAttempt
		void listingRetry
		const state = listing.current
		// A retry of the restore reads everything again.
		if (state.attempt !== tabRestoreAttempt) {
			state.attempt = tabRestoreAttempt
			state.listed.clear()
			state.retried.clear()
		}
		const readable = projects.filter((item) => item.trusted && item.status === 'ready')
		// A project that dropped is listed again when it comes back.
		for (const id of state.listed)
			if (!readable.some((item) => item.id === id)) state.listed.delete(id)
		state.latest = { projects, tabsKey: catalogueTabsKey }
		// Opening an indexed Recent only changes membership, not the catalogue.
		// Unknown transferred/restored IDs still require an authoritative listing.
		const tabsKnown =
			catalogueOwner.current?.tabsKey === catalogueTabsKey ||
			group.tabs.every((id) => conversations.some((item) => item.id === id))
		const targets =
			catalogueReady && !tabsKnown
				? readable
				: readable.filter((item) => !state.listed.has(item.id))
		if (catalogueReady && targets.length === 0) {
			if (state.inflight === 0) catalogueOwner.current = { projects, tabsKey: catalogueTabsKey }
			return
		}
		const activities = targets.map((item) =>
			item.palId ? palCatalogueActivity.current.ticket(item.palId) : undefined,
		)
		for (const item of targets) state.listed.add(item.id)
		state.inflight += 1
		void Promise.allSettled(targets.map((item) => api.conversations(item.id))).then((results) => {
			state.inflight -= 1
			if (!mounted.current) return
			for (const [index, result] of results.entries()) {
				const palId = targets[index]?.palId
				const activity = activities[index]
				if (result.status === 'rejected') state.listed.delete(targets[index]?.id ?? '')
				if (!palId || activity === undefined) continue
				if (result.status === 'fulfilled') palCatalogueActivity.current.confirm(palId, activity)
				else palCatalogueActivity.current.changed(palId)
			}
			const rows = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
			const refreshed = targets
				.filter((_item, index) => results[index]?.status === 'fulfilled')
				.map((item) => item.id)
			const again = targets.filter(
				(item, index) => results[index]?.status === 'rejected' && !state.retried.has(item.id),
			)
			for (const item of again) state.retried.add(item.id)
			const said = targets.map((_item, index) => !again.includes(targets[index] as ProjectView))
			noteListing(
				targets.filter((_item, index) => said[index]),
				results.filter((_result, index) => said[index]),
			)
			setConversations((all) => mergeConversationCatalogues(all, rows, refreshed))
			// The catalogue is ready, and the restore may act on it, only when no listing is in flight
			// and none is about to be read again.
			if (again.length > 0) setListingRetry((count) => count + 1)
			else if (state.inflight === 0) {
				catalogueOwner.current = state.latest
				setCatalogueReady(true)
				setCatalogueEpoch((count) => count + 1)
			}
		})
	}, [
		api,
		projects,
		catalogueTabsKey,
		tabRestoreAttempt,
		listingRetry,
		conversations,
		group.tabs,
		catalogueReady,
		noteListing,
	])
	// The catalogue counts as listed once it was read for the projects now known: it can be "ready"
	// from an empty project list a moment before the first project's conversations arrive.
	// Said first, for whatever opens in the same step a project that has only just connected.
	// biome-ignore lint/correctness/useExhaustiveDependencies: other projects are the reason.
	useLayoutEffect(() => catalogueWait.current.set(false), [projects])
	useEffect(() => {
		void catalogueEpoch
		void conversations
		catalogueWait.current.set(
			projectsLoaded && catalogueReady && catalogueOwner.current?.projects === projects,
		)
	}, [projectsLoaded, catalogueReady, catalogueEpoch, projects, conversations])
	// Before the tab in front is looked at below: these tabs are the ones of the answer.
	useEffect(() => {
		if (!brought || bringing.current !== brought) return
		bringing.current = undefined
		// It went to another pane: the tab that stays in front here was not looked at meanwhile.
		if (context.current.group.activeTabId !== brought.id) setRestoreAsked((asked) => asked + 1)
	}, [brought])
	useEffect(() => {
		void metadataEpoch
		void restoreAsked
		setOpenTabIds([...group.tabs])
		// The answer can be here before the tabs are: the one still in front is not opened over it.
		if (tabOwed.current) {
			if (group.tabs.includes(tabOwed.current)) tabOwed.current = ''
			else if (tabOwed.current === sessionId) return
		}
		if (paneHold.current) {
			if (paneHold.current === sessionId && !group.tabs.includes(sessionId)) {
				setTabsRestored(true)
				setRestoringTabs(false)
				return
			}
			paneHold.current = ''
		}
		const target = restoresNoTab ? '' : group.activeTabId || ''
		if (abandonedRestore.current) {
			if (abandonedRestore.current === target) {
				setTabsRestored(true)
				setRestoringTabs(false)
				return
			}
			abandonedRestore.current = ''
		}
		if (!target) {
			activation.current = null
			askAhead.current.drop()
			if (sessionId && !group.tabs.includes(sessionId)) {
				paneWay.current.step()
				setSessionId('')
				setConversationSelection(null)
				leaveForHome.current()
			}
			setTabsRestored(true)
			setRestoringTabs(false)
			return
		}
		const saved = savedViews.find((row) => row.id === target)
		if (!readOnce.current) {
			const folder = projects.find((item) => item.id === saved?.projectId)
			if (folder && asksAhead(saved, folder))
				askAhead.current.ask(
					api,
					saved,
					() => readBox(saved.id),
					folder.status === 'ready' ? folder.connection : undefined,
				)
		}
		// The tab a pane starts with is opened from what was saved of it, as soon as its own project is
		// connected: the lists of conversations fill the sidebar when they arrive. So is a new
		// conversation nobody has written in, whenever it comes to the front.
		const early =
			(!readOnce.current || saved?.unsent === true) &&
			opensBeforeList(
				saved,
				projects.find((item) => item.id === saved?.projectId),
			)
		const listed =
			catalogueReady &&
			catalogueOwner.current?.projects === projects &&
			catalogueOwner.current.tabsKey === catalogueTabsKey
		if (listed && aheadOfList.current) {
			const opened = aheadOfList.current
			aheadOfList.current = ''
			// The list does not have it: it gets the screen it would have had by waiting for the list.
			if (opened === target && !conversations.some((item) => item.id === target)) {
				paneWay.current.step()
				activation.current = null
				setLoading(false)
				setSessionId('')
				setConversationSelection(null)
			}
		}
		if (!projectsLoaded || !(listed || early) || activation.current === target) return
		// The project pressed last is owed its chat here: the tab still in front is the one it leaves.
		const owed = paneWay.current.leadsTo
		if (owed && !owed.home) return
		// A press on another conversation is on its way: the tab still in front is the one it leaves,
		// and opening that one here would undo the press.
		if (bringing.current && bringing.current.id !== target) return
		// A deliberate navigation is under way (opening a Pal, adding a project): re-opening the
		// tab in front now would start a newer navigation and silently abandon that one. The
		// effect runs again when it ends.
		if (loading || creatingHere.current) return
		// The person is on the Pals page or another page that replaced the conversation: opening the
		// tab in front now would navigate away from it (and unmount what they are using) whenever the
		// catalogue is read again. The effect runs again when they come back.
		if (palsPage || railSection !== null) return
		const view =
			conversations.find((item) => item.id === target) ?? (early && !listed ? saved : undefined)
		if (!view) {
			const savedOwner = projects.find((item) => item.id === saved?.projectId)
			// Its folder is connected but not trusted here (new, or its settings changed), so
			// nothing can be listed: the trust dialog explains, not a load failure.
			if (savedOwner?.status === 'ready' && !savedOwner.trusted) {
				setTabsRestored(true)
				setRestoringTabs(false)
				return
			}
			// Its folder is gone: the project's own page says so and offers Locate or Remove, under the
			// project's own name. The tab stays with its title; no banner speaks over another project.
			if (savedOwner?.missing) {
				if (missingActivation.current === target) return
				missingActivation.current = target
				setError('')
				boxPlace.current = undefined
				setProjectId(savedOwner.id)
				setSessionId('')
				setConversationSelection(null)
				setTabsRestored(true)
				setRestoringTabs(false)
				return
			}
			// Its engine dropped or is being restarted: the conversation is not missing, its project is
			// away. Nothing is said and nothing is latched; the way back (a ready project) opens it.
			if (savedOwner && (savedOwner.lost || savedOwner.reconnecting)) return
			if (loading || operations.current.size > 0) return
			if (missingActivation.current === target) return
			// Its project is connected but its list has not been answered yet (a refused first read is
			// read once more): the conversation is not missing, it has not been listed.
			if (savedOwner?.status === 'ready' && savedOwner.trusted && !lists.has(savedOwner.id)) return
			// Its own project does not have it: the others, which wait for this pane, are looked at too.
			if (savedOwner?.status === 'ready') sayRestored()
			if (projects.every((item) => item.status === 'ready' || item.status === 'error')) {
				missingActivation.current = target
				setRestoringTabs(true)
				setRestoreOwed(false)
				const failure = new Error(
					'This conversation could not be loaded. Reconnect its project or try again.',
				)
				setError(failure.message)
				// Show the failed folder's own page, with Try again, instead of a banner over another project.
				if (savedOwner?.status === 'error') {
					boxPlace.current = undefined
					setProjectId(savedOwner.id)
				}
				onLoadFailure(target, failure)
			}
			return
		}
		missingActivation.current = null
		activation.current = target
		if (
			sessionId === target &&
			hydratedSession.current === target &&
			openingHistory.current === null
		) {
			setTabsRestored(true)
			setRestoringTabs(false)
			return
		}
		// A press brought this tab to the front and is opening it already, which says for itself
		// when its read begins. Saying so here would say it of the conversation still on screen, and
		// draw that one over again before it is left.
		if (openFlights.current.get(target)?.generation !== navigation.current) setRestoringTabs(true)
		const blank = view.unsent === true && !view.palId
		let over = false
		// The header and the composer go by the conversation's own record, which the list has not
		// brought yet.
		if (blank || (early && !listed))
			setConversations((all) => (all.some((item) => item.id === target) ? all : [view, ...all]))
		if (early && !listed && !blank) aheadOfList.current = target
		if (blank) {
			// At a start its box is in use as soon as it holds the stored words, and what is typed there
			// stays; sending waits. A letter typed into it any sooner would be taken for newer words.
			// Once this pane has read a conversation the box on screen is still the one before, and takes
			// none for this one: its own is taken up when it shows.
			const atStart = !readOnce.current
			void api.draft(target).then(
				(stored) => {
					if (over) return
					// The box may still show what this conversation held when it left the pane.
					const words = draftsRef.current[target] ?? stored
					draftsRef.current[target] = words
					setDrafts((all) => ({ ...all, [target]: words }))
					if (atStart) setArrivingChat(target)
				},
				// The opening reads them too, and says why it could not.
				() => {},
			)
		}
		const opening = openConversation(view, 'projects', true)
		const generation = navigation.current
		restoreNavigation.current = generation
		const current = () =>
			generation === navigation.current &&
			activation.current === target &&
			context.current.group.activeTabId === target
		void opening
			.then(() => {
				if (!current()) return
				setTabsRestored(true)
				setRestoringTabs(false)
				setRestoreOwed(false)
			})
			.catch((failure) => {
				if (!current()) return
				setRestoreOwed(false)
				if (conversationIsGone(failure)) {
					// Its journal is gone: there is nothing to open, so the tab closes and the
					// project's home shows instead of an error over an empty composer.
					setError('')
					void closeGoneTab({
						tabId: target,
						taken: activation,
						forget: () => setConversations((all) => all.filter((item) => item.id !== target)),
						// The box was drawn before the list and may have been written in: what it holds
						// goes to the box that takes its place.
						carry: async () => {
							if (!blank && writtenAhead.current !== target) return
							const home = paneOwnerRef.current(view.projectId)
							await boxMoves(() => moveBoxRef.current(target, home)).catch((failure) =>
								showError(failure, 'move your message'),
							)
						},
						close: () =>
							onAction({ kind: 'close', groupId: context.current.group.id, tabId: target }),
						// Not through the pane's own bridge: that one refuses while the close has the pane frozen.
						drop: () => window.namzu.removeConversation?.(target),
						holds: async () =>
							Boolean(await api.draft(target)) || (await api.attachments(target)).length > 0,
						closeFailed: (closeFailure) => showError(closeFailure, 'close the tab'),
						leave: () => {
							setSessionId('')
							takeHomePlace.current(view.projectId)
							setConversationSelection(null)
							setTabsRestored(true)
							setRestoringTabs(false)
						},
					})
					return
				}
				showError(failure, 'open the conversation')
				onLoadFailure(target, failure)
			})
			.finally(() => {
				over = true
				if (blank) setArrivingChat((now) => (now === target ? '' : now))
			})
	}, [
		group.activeTabId,
		restoresNoTab,
		savedViews,
		group.tabs,
		catalogueReady,
		catalogueTabsKey,
		loading,
		palsPage,
		railSection,
		projectsLoaded,
		conversations,
		projects,
		metadataEpoch,
		restoreAsked,
		openConversation,
		sessionId,
		onLoadFailure,
		onAction,
		api,
		showError,
		readBox,
		sayRestored,
		lists,
		boxMoves,
	])
	useEffect(() => {
		void metadataEpoch
		if (
			!group.activeTabId ||
			warmSessions.current.mutating(sessionId) ||
			sessionId !== group.activeTabId ||
			hydratedSession.current !== sessionId ||
			restoringTabs ||
			!providerReady ||
			savedSettings.loading ||
			savedSettings.error ||
			!attached.loaded ||
			project?.status !== 'ready'
		)
			return
		if (!warmSessions.current.read(sessionId, projectId))
			warmSessions.current.remember(warmSessions.current.ticket(sessionId, projectId), {
				providers,
				harness: harnessView,
				modelSettings: new Map(),
			})
		onReady(group.id, sessionId)
	}, [
		group.id,
		group.activeTabId,
		sessionId,
		restoringTabs,
		providerReady,
		savedSettings.loading,
		savedSettings.error,
		attached.loaded,
		project?.status,
		projectId,
		metadataEpoch,
		providers,
		harnessView,
		onReady,
	])
	useEffect(
		() =>
			registerController(group.id, {
				prepare: async () => {
					context.current.frozen = true
					setLocalFrozen(true)
					setCommandOpen(false)
					setCreatingPal(false)
					setEditingPal(undefined)
					writePresentation.current()
					paneRoot.current?.querySelector<HTMLElement>(':focus')?.blur()
					await Promise.all([...operations.current])
					await inputQueue.current?.flush()
					await facade.current?.flush()
					flushSync(() => setLocalFrozen(true))
					writePresentation.current()
				},
				resume: () => {
					// Said at once, as the hold is: what waited for a replaced tab to close runs before the
					// next draw, and would still find the pane held.
					context.current.frozen = windowFrozen.current
					setLocalFrozen(false)
				},
				show: (view) => showInPaneRef.current(view),
			}),
		[group.id, registerController],
	)

	const upsertPal = (value: PalView) =>
		setPals((all) =>
			all.some((item) => item.id === value.id)
				? all.map((item) => (item.id === value.id ? value : item))
				: [...all, value],
		)
	const showPalOnboarding = () => {
		setOut({ keeps: sessionId })
		if (!palsPage) setDraftPalModel(null)
		setEditingPal(undefined)
		setCreatingPal(false)
		setPalsPage(true)
		setRailSection(null)
		setJobsOpen(false)
		setSideOpen(false)
		setPalsError('')
	}
	const showPalEditor = (value?: PalView) => {
		setEditingPal(value)
		setCreatingPal(!value)
		if (value) setDraftPalModel(value.model)
		setPalsError('')
	}
	const requestPalDeletion = (value: PalView) => {
		if (context.current.frozen || palsSaving || !api.deletePal) return
		removalTrigger.current =
			document.activeElement instanceof HTMLElement ? document.activeElement : null
		setDeletingPal(value)
	}
	const requestConversationRemoval = (value: ConversationView, trigger: HTMLElement | null) => {
		if (context.current.frozen || value.palId || !api.removeConversation) return
		removalTrigger.current = trigger
		removalNeighbour.current = { trigger, next: nextRowButton(trigger) }
		setRemovingConversation({
			view: value,
			running: Boolean(threadsRef.current[value.id]?.running),
		})
	}
	const requestConversationDeletion = (value: ConversationView, trigger: HTMLElement | null) => {
		if (context.current.frozen || value.palId || value.overview || !api.deleteConversation) return
		removalTrigger.current = trigger
		removalNeighbour.current = { trigger, next: nextRowButton(trigger) }
		const live = threadsRef.current[value.id]
		setDeletingConversation({ view: value, running: Boolean(live?.running) })
	}
	// What deleting says it takes: a conversation with no project of its own keeps files in a folder Namzu made for it.
	const deleteConversationBody = (value: ConversationView) => {
		const owner = projectRecords.find((item) => item.id === value.projectId)
		const own = !owner || owner.isChat || owner.scratch
		return `“${value.title || 'Untitled'}” will be deleted from this computer for good. This cannot be undone. ${
			own
				? 'Its own working files, which Namzu made, are deleted too.'
				: 'Files in the project are not touched.'
		}`
	}
	/** What happens to messages that have not been sent. A thread not loaded here cannot be counted. */
	const waitingFate = (id: string, fate: 'kept' | 'deleted') => {
		const count = threadsRef.current[id]?.queued.length
		if (count === 0) return ''
		if (fate === 'kept')
			return count === undefined ? '' : ' Messages still waiting are kept and not sent.'
		if (count === undefined) return ' Any message still waiting in it is deleted too.'
		return count === 1
			? ' The message still waiting is deleted too.'
			: ` The ${count} messages still waiting are deleted too.`
	}
	// Archives and offers Undo through the same host path whether a menu, a shortcut or a row button asked.
	const archiveBatch = useRef<ArchiveBatch | undefined>(undefined)
	const archiveNoticeId = useRef('')
	const showArchiveNotice = (
		batch: ArchiveBatch,
		message = archiveNoticeText(batch.ids.length),
	) => {
		archiveBatch.current = batch
		const mine = { id: '' }
		mine.id = notify(message, {
			tone: 'success',
			// A notice rebuilt after a restore keeps the time that was left, not a fresh window.
			timeoutMs: Math.max(batch.until - Date.now(), 1000),
			bound: true,
			// Once it has gone (timed out, closed, or taken over by another notice) a later restore
			// has nothing to update, and must not bring it back.
			onClose: () => {
				if (archiveNoticeId.current === mine.id) archiveNoticeId.current = ''
			},
			action: api.restoreConversation
				? {
						label: 'Undo',
						onClick: () => {
							// Only what is still archived comes back: restored ones left the batch.
							const stillArchived = archiveBatch.current?.ids ?? []
							archiveBatch.current = undefined
							archiveNoticeId.current = ''
							void act(async () => {
								// One that cannot come back must not strand the others.
								let failure: unknown
								for (const archivedId of stillArchived) {
									try {
										const restored = await api.restoreConversation?.(archivedId)
										if (!restored) continue
										unblockRestoredConversation(restored.id)
										upsertConversation(restored)
										archived.remove(restored.id)
									} catch (error) {
										failure ??= error
									}
								}
								if (failure) throw failure
							})
						},
					}
				: undefined,
		})
		archiveNoticeId.current = mine.id
	}
	// A conversation that came back no longer belongs to the archive notice: the count follows,
	// and a notice with nothing left to undo goes away.
	const withdrawFromArchiveNotice = (id: string) => {
		const before = archiveBatch.current
		if (!before) return
		const after = removeFromArchiveBatch(before, id, Date.now())
		if (after === before) return
		archiveBatch.current = after
		// A notice that is gone (timed out, closed, replaced by another) is not brought back.
		if (after && archiveNoticeId.current) showArchiveNotice(after)
		else if (!after && archiveNoticeId.current) dismissNotice(archiveNoticeId.current)
		if (!after) archiveNoticeId.current = ''
	}
	const archiveConversation = async (value: ConversationView, report = true, stop = false) => {
		if (!api.removeConversation) throw new Error('Conversation removal is unavailable.')
		const result = await api.removeConversation(value.id, stop ? { stop } : undefined)
		if (result.sessionId !== value.id || result.removed !== true)
			throw new Error('Conversation removal was not confirmed. Try again.')
		if (!result.archived) return
		// A conversation replaced before its first message is archived under its log's id.
		const kept = result.restoreId ? { ...value, id: result.restoreId } : value
		archived.add(kept)
		// The row added here does not say whether this engine can delete it; the host's answer does.
		if (api.deleteConversation) archived.refresh()
		// Archiving again while the notice is up merges into it: one notice, one Undo for all.
		if (report)
			showArchiveNotice(
				addToArchiveBatch(archiveBatch.current, kept.id, Date.now(), ARCHIVE_UNDO_MS),
			)
		return kept.id
	}
	const restoreConversation = async (value: ConversationView) => {
		const restored = await api.restoreConversation?.(value.id)
		if (!restored) return false
		unblockRestoredConversation(restored.id)
		upsertConversation(restored)
		archived.remove(restored.id)
		withdrawFromArchiveNotice(restored.id)
		return true
	}
	// A row's Restore in the archived view: the conversation returns to Recents and its project.
	const restoreArchivedConversation = (value: ConversationView) => {
		if (restoringArchived || !api.restoreConversation) return
		setRestoringArchived(value.id)
		void act(async () => {
			try {
				const restored = await restoreConversation(value)
				if (restored) {
					setArchivedPreview((current) => (current?.view.id === value.id ? undefined : current))
				}
			} finally {
				setRestoringArchived('')
			}
		})
	}
	// A row's Archive button: with an Undo path there is nothing to confirm, so it archives at once.
	const archiveConversationNow = (value: ConversationView, trigger: HTMLElement | null) => {
		if (context.current.frozen || value.palId || !api.removeConversation) return
		// Stopping a reply that is running is asked about first.
		if (!api.restoreConversation || threadsRef.current[value.id]?.running)
			return requestConversationRemoval(value, trigger)
		void act(() => confirmedRemoval(() => archiveConversation(value))).then(() => {
			// Refused: the row stayed, and the menu gave the keyboard to nobody.
			const lost = !document.activeElement || document.activeElement === document.body
			if (lost && trigger?.isConnected) trigger.focus()
		})
	}
	const requestProjectRemoval = (value: ProjectView, trigger: HTMLElement | null) => {
		if (context.current.frozen || value.palId || value.isChat || !api.removeProject) return
		projectRemovalTrigger.current = trigger
		projectRemovalNeighbour.current = nextProjectButton(trigger)
		setRemovingProject(value)
		askThreadWork(value.id)
	}
	const askThreadWork = (projectId: string) => {
		setThreadsToStop(undefined)
		void api
			.projectThreadWork?.(projectId)
			.then((work) => setThreadsToStop({ projectId, working: work.working }))
			.catch(() => undefined)
	}
	const workingThreadsIn = (projectId: string) =>
		threadsToStop?.projectId === projectId ? threadsToStop.working : 0
	// biome-ignore lint/correctness/useExhaustiveDependencies: the pins are read once, when the window opens
	useEffect(() => {
		let current = true
		void api
			.projectPins?.()
			.then((folders) => {
				if (current) setPinnedFolders(new Set(folders))
			})
			.catch(() => undefined)
		return () => {
			current = false
		}
	}, [])
	/** Edit opens Project settings, where the name, icon and everything else of a project live. */
	const requestProjectEdit = (value: ProjectView) => {
		if (context.current.frozen || value.palId || value.isChat) return
		openProjectSettings(value.id)
	}
	const requestProjectPin = (value: ProjectView, pinned: boolean) => {
		if (context.current.frozen || value.palId || value.isChat || !api.setProjectPinned) return
		void act(async () => {
			setPinnedFolders(new Set(await api.setProjectPinned?.(value.id, pinned)))
		})
	}
	/** The project actions the Projects page and an open project's header share. */
	const projectMenuActions = (item: ProjectView): ProjectRowActions | undefined => {
		if (!api.removeProject) return undefined
		const openAt = (target: 'editor' | 'file-manager' | 'terminal') => () =>
			void act(() => api.openProjectPath?.(item.id, '', target) ?? Promise.resolve())
		return {
			pinned: pinnedFolders.has(item.path),
			...(api.setProjectPinned
				? { onPin: () => requestProjectPin(item, !pinnedFolders.has(item.path)) }
				: {}),
			// A folder that is gone has nothing to edit: the project can be located or removed.
			...(item.missing
				? {}
				: {
						onEdit: () => requestProjectEdit(item),
					}),
			...(api.openProjectPath && canOpenProjectFolder(item)
				? {
						onOpenFolder: openAt('file-manager'),
						openFolderLabel: openFolderLabel(navigator.platform),
						...(terminalOpensHere() ? { onOpenTerminal: openAt('terminal') } : {}),
						...(editors[0]
							? { onOpenEditor: openAt('editor'), editorLabel: editors[0].label }
							: {}),
					}
				: {}),
			onRemove: () => requestProjectRemoval(item, null),
		}
	}
	const showOlderConversations = async (projectIds: readonly string[]) => {
		const older = api.olderConversations
		if (!older || olderLoad.current) return
		const targets = projects.filter((item) => projectIds.includes(item.id))
		olderLoad.current = true
		setLoadingOlder(true)
		try {
			await act(async () => {
				await Promise.all(targets.map((item) => older(item.id, true)))
				const results = await Promise.allSettled(targets.map((item) => api.conversations(item.id)))
				const listed = targets.filter((_item, index) => results[index]?.status === 'fulfilled')
				noteListing(
					listed,
					results.filter((result) => result.status === 'fulfilled'),
				)
				setConversations((previous) =>
					mergeConversationCatalogues(
						previous,
						results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])),
						listed.map((item) => item.id),
					),
				)
				for (const result of results) if (result.status === 'rejected') throw result.reason
			})
		} finally {
			olderLoad.current = false
			setLoadingOlder(false)
		}
	}
	const requestArchiveChats = (
		value: ProjectView,
		trigger: HTMLElement | null,
		chats: { total: number; running: number },
	) => {
		if (context.current.frozen || value.palId || value.isChat || !api.archiveProjectChats) return
		if (chats.total === 0) return
		projectRemovalTrigger.current = trigger
		projectRemovalNeighbour.current = undefined
		setArchivingChats({ project: value, ...chats })
		askThreadWork(value.id)
	}
	const archiveProjectChats = async (value: ProjectView, running: number) => {
		if (!api.archiveProjectChats) throw new Error('Archiving conversations is unavailable.')
		const result = await api.archiveProjectChats(value.id, {
			stopRunning: running > 0 || workingThreadsIn(value.id) > 0,
		})
		archived.refresh()
		notify(archiveProjectChatsNotice(value.name, result), {
			tone: result.skipped > 0 ? 'warning' : 'success',
		})
	}
	const removeProject = async (value: ProjectView) => {
		if (!api.removeProject) throw new Error('Removing a project is unavailable.')
		const result = await api.removeProject(value.id)
		if (result.projectId !== value.id)
			throw new Error('Removing the project was not confirmed. Try again.')
		const readd = result.readdToken
		const restore = api.restoreProject
		notify(removalNotice(value.name, result.trust), {
			tone: 'success',
			timeoutMs: readd && restore ? 10_000 : result.trust.state === 'removed' ? undefined : 10_000,
			action:
				readd && restore
					? {
							label: 'Add it again',
							onClick: () =>
								void act(async () => {
									const generation = setOut()
									try {
										await adoptPicked(await restore(readd), generation)
									} catch (failure) {
										turnBack(generation)
										throw failure
									}
								}),
						}
					: undefined,
		})
	}
	const projectRemovalReturnFocus = () => {
		const trigger = projectRemovalTrigger.current
		if (trigger?.isConnected) {
			// A project's row can leave the list after the dialog has handed it the keyboard.
			const id = trigger.closest<HTMLElement>('[data-app-sidebar] [data-project-group]')?.dataset
				.projectGroup
			if (id) keepProjectFocus(id)
			return trigger
		}
		return (
			document.getElementById('settings-content') ??
			handBack(projectRemovalNeighbour.current?.() ?? null) ??
			document.querySelector<HTMLElement>('.sidebar-new-conversation')
		)
	}
	const removalReturnFocus = () => {
		if (removalTrigger.current?.isConnected) {
			// The removal can reach the list after the dialog has handed the row the keyboard.
			keepRowFocus(removalTrigger.current)
			return removalTrigger.current
		}
		const near = removalNeighbour.current
		return (
			(near?.trigger === removalTrigger.current ? near?.next() : null) ??
			document.querySelector<HTMLElement>('.sidebar-new-conversation')
		)
	}
	const confirmedRemoval = async (action: () => Promise<unknown>) => {
		if (context.current.frozen) throw new Error('Wait for this conversation to finish moving.')
		const pending = Promise.resolve().then(action)
		operations.current.add(pending)
		try {
			await pending
		} finally {
			operations.current.delete(pending)
		}
	}
	const conversationActionInput = (view: ConversationView): ConversationActionInput => {
		const owner = projects.find((item) => item.id === view.projectId)
		const isPal = Boolean(view.palId || owner?.palId)
		const state = view.id === sessionId ? thread : (threads[view.id] ?? emptyThread())
		// A thread read from the journal (or the one on screen) is this window's own record. For any
		// other row this window holds at most the events it happened to see, so what main says about
		// the row stands in: a conversation can have a reply this window never loaded.
		const kept = loadedHistory.current.get(view.id)
		const loaded = view.id === sessionId ? !historyPending : kept !== undefined && !kept.behind
		const threadReply = lastReplyText(state.messages)
		const hasReply = loaded
			? threadReply !== undefined
			: threadReply !== undefined || !!view.replied
		const work =
			isPal || (view.harness && view.harness !== 'namzu')
				? ({ state: 'unavailable' } as const)
				: freshBackgroundWorkStatus(backgroundWork[view.id])
		return {
			view,
			isPal,
			running: state.running,
			queued: state.queued.length,
			permissions: state.permissions.length,
			backgroundRunning: work.state === 'known' ? work.runningCount : 0,
			hasMessages: state.messages.length > 0 || (!loaded && hasReply),
			hasReply,
			loaded,
			replyReadable: threadReply !== undefined,
			hasProjectPath: Boolean(owner && !owner.isChat && !owner.palId && owner.path),
			unread: unreadConversations.has(view.id),
			editorLabel: editors[0]?.label,
			canMoveRight: group.tabs.length > 1,
			can: {
				rename: Boolean(api.renameConversation),
				pin: Boolean(api.setConversationPinned),
				fork: Boolean(api.forkConversation),
				moveProject: Boolean(api.moveConversations),
				moveWorktree: Boolean(api.continueInWorktree && owner?.worktreeManagement),
				sideChat: Boolean(api.askSideChat) && view.id === sessionId,
				markdown: Boolean(api.conversationMarkdown),
				copy: Boolean(window.namzu?.copyText),
				archive: Boolean(api.removeConversation),
				delete: Boolean(api.deleteConversation),
				moveRight: true,
				moveWindow: true,
				openIn: Boolean(api.openProjectPath),
				openTerminal: terminalOpensHere(),
				unread: Boolean(api.setConversationUnread),
			},
		}
	}
	/** Opens the project picker for these rows; resolves true when at least one of them moved. */
	const requestMove = (rows: ConversationView[], trigger: HTMLElement | null): Promise<boolean> => {
		const movable = rows.filter(
			(row) =>
				!row.palId &&
				(!row.harness || row.harness === 'namzu') &&
				!projects.find((item) => item.id === row.projectId)?.palId,
		)
		if (!api.moveConversations || context.current.frozen) return Promise.resolve(false)
		if (movable.length === 0) {
			notify('These conversations can’t be moved to another project.', { tone: 'warning' })
			return Promise.resolve(false)
		}
		return new Promise<boolean>((resolve) => {
			moveResolver.current?.(false)
			moveResolver.current = resolve
			setMovingConversations({ rows: movable, trigger })
		})
	}
	const closeMove = (moved: boolean) => {
		setMovingConversations(undefined)
		moveResolver.current?.(moved)
		moveResolver.current = null
	}
	const performMove = async (choice: ProjectView | 'none', stopAsking: boolean) => {
		const rows = movingConversations?.rows
		if (!rows || !api.moveConversations) return
		if (stopAsking) void desktopSettings.change({ confirmMoveConversation: false })
		const wasActive = rows.find((row) => row.id === activeSession.current)
		let result: MoveConversationsResult
		let target: ProjectView
		try {
			// "Don’t work in a project" is the chat workspace, made (or found) when it is picked.
			if (choice === 'none') {
				if (!api.openChat) throw new Error('Restart the desktop app to move out of a project.')
				target = await api.openChat()
			} else target = choice
			result = await api.moveConversations(
				rows.map((row) => row.id),
				target.id,
			)
		} catch (error) {
			notify(error instanceof Error ? error.message : 'Couldn’t move the conversations.', {
				tone: 'warning',
			})
			closeMove(false)
			return
		}
		for (const moved of result.moved) upsertConversation(moved.view)
		// The moved conversation has a new id; its place in a section or among the pinned goes along.
		for (const moved of result.moved) replaceArrangedConversation(moved.from, moved.view.id)
		const place = placeName(target)
		notify(moveResultText(result, place), {
			tone: result.failed.length ? 'warning' : 'success',
			...(result.moved.length === 1 && result.failed.length === 0 && !target.isChat
				? {
						action: {
							label: 'Open project',
							onClick: () => void act(() => selectProject(target.id)),
						},
					}
				: {}),
		})
		closeMove(result.moved.length > 0)
		const active = wasActive && result.moved.find((moved) => moved.from === wasActive.id)
		if (active) await openConversation(active.view)
	}
	/** Gives a conversation that has started a worktree of its own; the dialog stays on a refusal. */
	const moveIntoWorktree = async (view: ConversationView) => {
		try {
			const moved = await api.continueInWorktree?.(view.id)
			if (moved) upsertConversation(moved)
		} catch (error) {
			// Moved all the same: what failed is said over the conversation, not in the dialog.
			if (!(error instanceof Error) || error.message !== WORKTREE_SETUP_FAILED) throw error
			// Over the conversation that moved, whose details say what the command printed.
			await openConversation(view)
			showError(error)
		}
		setFilesRefresh(refreshAllFiles)
		setWorktreeMove(undefined)
	}
	const runSidebarBatch = async (action: ConversationBatchAction, chosen: ConversationView[]) => {
		const waits = (view: ConversationView) =>
			action !== 'restore' && rowNow(view, { conversations, lists, projects }) === 'waiting'
		// The rows a project has not listed yet are done together once it lists them.
		const coming = chosen.filter(waits)
		for (const owner of new Set(coming.map((view) => view.projectId)))
			whenListed(
				coming.filter((view) => view.projectId === owner),
				`all:${action}`,
				(live) => void runSidebarBatchRef.current(action, live),
			)
		const rows = chosen.filter((view) => !coming.includes(view))
		if (!rows.length) return
		await act(() =>
			confirmedRemoval(async () => {
				const archivedIds: string[] = []
				let succeeded = 0
				let running = 0
				let other = 0
				for (const view of rows) {
					const input = conversationActionInput(view)
					const live = threadsRef.current[view.id]
					const activity = live
						? {
								...input,
								running: live.running,
								queued: live.queued.length,
								permissions: live.permissions.length,
							}
						: input
					// Several at once never stop a reply.
					if (action === 'archive' && (activity.running || archiveBlockedReason(activity))) {
						if (activity.running && activity.permissions === 0) running += 1
						else other += 1
						continue
					}
					try {
						if (input.isPal || context.current.frozen) throw new Error('Conversation unavailable.')
						if (action === 'archive' && api.restoreConversation) {
							const kept = await archiveConversation(view, false)
							if (!kept) {
								other += 1
								continue
							}
							archivedIds.push(kept)
						} else if (action === 'restore') {
							if (!(await restoreConversation(view))) {
								other += 1
								continue
							}
						} else if (action === 'pin' || action === 'unpin') {
							const next = await api.setConversationPinned?.(view.id, action === 'pin')
							if (!next) throw new Error('Pin change was not confirmed.')
							upsertConversation(next)
						} else {
							throw new Error('Conversation action was not confirmed.')
						}
						succeeded += 1
					} catch {
						other += 1
					}
				}
				const message = conversationBatchMessage(action, succeeded, running, other)
				if (archivedIds.length > 0) {
					let batch = archiveBatch.current
					const now = Date.now()
					for (const id of archivedIds) batch = addToArchiveBatch(batch, id, now, ARCHIVE_UNDO_MS)
					if (batch) showArchiveNotice(batch, message)
				} else if (running || other) notify(message, { tone: 'warning' })
				// A pin that worked shows in the list itself; only a restore is said.
				else if (action !== 'pin' && action !== 'unpin') notify(message, { tone: 'success' })
			}),
		)
	}
	const runSidebarBatchRef = useRef(runSidebarBatch)
	runSidebarBatchRef.current = runSidebarBatch
	/** Every archived conversation that can be deleted, read page by page. */
	const everyArchived = async (): Promise<ConversationView[]> => {
		const found: ConversationView[] = []
		// The projects whose archived rows the sidebar draws, and no other.
		const shown = archivedProjects.filter(
			(item) => !item.missing && (!hiddenProjects.has(item.id) || item.id === project?.id),
		)
		for (const owner of shown) {
			for (let offset = 0; ; offset += 100) {
				const page = (await api.archivedConversations?.(owner.id, offset)) ?? []
				found.push(...page.map((row) => ({ ...row, projectId: owner.id })))
				// Only an engine that can delete can also page its archive.
				if (page.length < 100 || !page.some((row) => row.canDeleteArchived)) break
			}
		}
		return [...new Map(found.map((row) => [row.id, row])).values()]
	}
	const askDeleteArchived = (rows: ConversationView[] | 'all', trigger: HTMLElement) => {
		removalTrigger.current = trigger
		void act(async () => {
			const chosen = rows === 'all' ? await everyArchived() : rows
			const deletable = chosen.filter((row) => row.canDeleteArchived && !row.pinned)
			if (deletable.length)
				setDeletingMany({ rows: deletable, kept: chosen.length - deletable.length })
		})
	}
	// An edit card names the path the tool wrote; the host maps it to the project's own path.
	const openChangedFile = (path: string) => {
		if (!projectFiles) return
		void projectFiles.resolve([path]).then((found) => {
			const hit = found.get(path)
			if (hit) projectFiles.open(hit.path, hit.line)
			else notify('That file is not in this project.', { tone: 'warning' })
		})
	}
	// The host already confirmed a working-tree path is inside the folder, so there is no link to look up.
	const openWorkingTreeFile = (path: string) => projectFiles?.open(path)
	const openWorkingTreeFileInEditor = (path: string) => {
		if (!filesProjectId || !api.openProjectPath) return
		void act(() => api.openProjectPath?.(filesProjectId, path, 'editor') ?? Promise.resolve())
	}
	const showWorkingTreeFileInFolder = (path: string) => {
		if (!filesProjectId || !api.openProjectPath) return
		void act(() => api.openProjectPath?.(filesProjectId, path, 'file-manager') ?? Promise.resolve())
	}
	const openChangedFileInEditor = (path: string) => {
		if (!projectFiles || !api.openProjectPath) return
		void projectFiles.resolve([path]).then((found) => {
			const hit = found.get(path)
			if (hit && filesProjectId)
				void act(
					() =>
						api.openProjectPath?.(filesProjectId, hit.path, 'editor', hit.line) ??
						Promise.resolve(),
				)
			else notify('That file is not in this project.', { tone: 'warning' })
		})
	}
	const openFork = async (
		view: ConversationView,
		before?: ForkPrompt,
		options: { draft?: boolean } = {},
	) => {
		const copy = await api.forkConversation?.(view.id, before)
		if (!copy) return
		const { composerText, ...fork } = copy
		if (composerText !== undefined && options.draft !== false) {
			showInBox(fork.id, composerText)
		}
		upsertConversation(fork)
		await openConversation(fork)
	}
	const copyToClipboard = async (text: string, done: string) => {
		await copyPlainText(text)
		notify(done, { tone: 'success' })
	}
	const runConversationAction = (
		id: ConversationActionId,
		view: ConversationView,
		trigger: HTMLElement | null,
	) => {
		if (context.current.frozen) return
		const state = view.id === sessionId ? thread : (threads[view.id] ?? emptyThread())
		switch (id) {
			case 'rename':
				if (!api.renameConversation) return
				// The name is typed into the sidebar's row; a dialog asks only when no row is on screen.
				if (startRowRename(view.id, trigger)) return
				renameTrigger.current = trigger
				setRenamingConversation(view)
				return
			case 'pin':
				if (!api.setConversationPinned) return
				void act(async () => {
					const next = await api.setConversationPinned?.(view.id, !view.pinned)
					if (!next) return
					upsertConversation(next)
				})
				return
			case 'mark-unread':
				if (!api.setConversationUnread) return
				void act(() => setConversationUnread(view.id, !unreadConversations.has(view.id)))
				return
			case 'fork':
				if (!api.forkConversation) return
				void act(() => openFork(view))
				return
			case 'side-chat':
				if (api.askSideChat && view.id === sessionId)
					setSideChat({ sessionId, question: '', key: crypto.randomUUID() })
				return
			case 'copy-reply': {
				const text = lastReplyText(state.messages)
				if (text === undefined) return
				void act(() => copyToClipboard(text, 'Reply copied.'))
				return
			}
			case 'copy-markdown':
				if (!api.conversationMarkdown) return
				void act(async () => {
					const result = await api.conversationMarkdown?.(view.id)
					if (!result) return
					if (result.truncated)
						throw new Error(
							'This conversation is too large to copy. The limit is 4 MB, so nothing was copied.',
						)
					await copyToClipboard(result.markdown, 'Conversation copied as text.')
				})
				return
			case 'copy-id':
				void act(() => copyToClipboard(view.id, 'Copied to clipboard.'))
				return
			case 'copy-path': {
				const owner = projects.find((item) => item.id === view.projectId)
				const folder = view.worktree?.folder ?? owner?.path
				if (folder) void act(() => copyToClipboard(folder, 'Folder location copied to clipboard.'))
				return
			}
			case 'open-editor':
			case 'open-file-manager':
			case 'open-terminal': {
				if (!api.openProjectPath) return
				const target =
					id === 'open-editor' ? 'editor' : id === 'open-file-manager' ? 'file-manager' : 'terminal'
				const live = conversations.find((item) => item.id === view.id)
				if (live?.makingWorktree || (!view.worktree && makingWorktrees.includes(view.id)))
					return void notify(WORKTREE_STILL_MAKING)
				// The empty path is the folder itself: the conversation's worktree when it has one.
				const where = view.worktree ? conversationFilesId(view.id) : view.projectId
				void act(() => api.openProjectPath?.(where, '', target) ?? Promise.resolve())
				return
			}
			case 'move-project':
				void requestMove([view], trigger)
				return
			case 'move-worktree':
				if (api.continueInWorktree) setWorktreeMove({ view, trigger })
				return
			case 'move-right':
				if (group.tabs.length > 1) onSplit(group.id, view.id, 'right')
				return
			case 'move-window':
				onDetach(group.id, view.id)
				return
			case 'archive':
				requestConversationRemoval(view, trigger)
				return
			case 'delete':
				requestConversationDeletion(view, trigger)
				return
		}
	}
	const tabActions: ConversationTabActions = {
		mac: macPlatform,
		input: conversationActionInput,
		run: runConversationAction,
	}
	// A row that is only remembered (its project has not listed it yet) has nothing to act on: it
	// does nothing for the moments until its project lists it, rather than fail against it.
	const isListed = (view: ConversationView) => conversations.some((item) => item.id === view.id)
	// It is carried out once the project lists the row, or says so if the row turns out not to be there.
	const whenListed = (
		rows: ConversationView[],
		kind: string,
		run: (live: ConversationView[]) => void,
	) => {
		sidebarTouched.current = true
		rowActionsWaiting.add({ rows, kind, run })
		setWaitingTick((value) => value + 1)
	}
	const afterListed = (
		view: ConversationView,
		kind: string,
		run: (live: ConversationView) => void,
	) => whenListed([view], kind, ([live]) => live && run(live))
	/** One press asks once, about all the rows it is for. */
	const moveSelected = async (rows: ConversationView[]): Promise<boolean> => {
		if (rows.every(isListed)) return requestMove(rows, null)
		whenListed(rows, 'move-project', (live) => void requestMove(live, null))
		return true
	}
	const sidebarRowActions: ThreadRowActions = {
		mac: macPlatform,
		input: conversationActionInput,
		run: (id, view, trigger) => {
			// Also for a remembered row, whose action is carried out once its project lists it.
			if (id === 'pin' || id === 'archive') keepRowFocus(trigger)
			if (!isListed(view))
				return afterListed(view, id, (live) =>
					id === 'archive'
						? archiveConversationNow(live, currentRowButton(trigger, live.id))
						: runConversationAction(id, live, null),
				)
			return id === 'archive'
				? archiveConversationNow(view, trigger)
				: runConversationAction(id, view, trigger)
		},
		rename: api.renameConversation
			? (view, title) =>
					new Promise<boolean>((saved) => {
						void act(async () => {
							try {
								const next = await api.renameConversation?.(view.id, title)
								if (next) upsertConversation(next)
								saved(true)
							} catch (failure) {
								saved(false)
								throw failure
							}
						})
					})
			: undefined,
		suggestTitle:
			api.renameConversation && api.suggestConversationTitle
				? async (view) => (await api.suggestConversationTitle?.(view.id)) ?? null
				: undefined,
		archive: api.removeConversation
			? (view, trigger) => {
					if (isListed(view)) return archiveConversationNow(view, trigger)
					afterListed(view, 'archive', (live) =>
						archiveConversationNow(live, currentRowButton(trigger, live.id)),
					)
				}
			: undefined,
		pin: api.setConversationPinned
			? (view) => {
					if (isListed(view)) return runConversationAction('pin', view, null)
					afterListed(view, 'pin', (live) => runConversationAction('pin', live, null))
				}
			: undefined,
		loadGit: api.projectGit,
		// A waiting row's card answers as the conversation's own card does.
		answer: {
			palNames: approvalNames,
			palRunning,
			respond: async (permission, response) => {
				let delivered = false
				await act(async () => {
					await api.respondPermission(permission.sessionId, permission.id, response)
					delivered = true
				})
				return delivered
			},
			question: api.answerQuestion
				? async (permission, response) => {
						let delivered = false
						await act(async () => {
							await api.answerQuestion?.(permission.sessionId, permission.id, response)
							delivered = true
						})
						return delivered
					}
				: undefined,
		},
	}
	// A sidebar row Cmd-clicked or Alt-clicked.
	const openRowElsewhere = (view: ConversationView, where: 'window' | 'right') => {
		setSideOpen(false)
		sidebarPeek.close(where === 'right')
		if (!isListed(view))
			return afterListed(view, where, (live) =>
				onOpenElsewhere(context.current.group.id, live, where),
			)
		onOpenElsewhere(context.current.group.id, view, where)
	}
	// Another pane's sidebar asked this pane to show a conversation.
	showInPaneRef.current = (view) => {
		const front =
			view.id === sessionId &&
			group.activeTabId === view.id &&
			!activeTerminal &&
			!pageOpen &&
			!palsPage &&
			!newProjectOpen
		setNewProjectOpen(false)
		// What covers the conversation steps back, as for a clicked notification.
		setRevealConversation(view.id)
		if (front)
			return void act(async () => {
				await onAction({ kind: 'activate', groupId: group.id, tabId: view.id })
				input.current?.focus({ preventScroll: true })
			})
		openConversationRef.current(view)
	}
	// The key handler is registered once per state change; it reads the latest runner here.
	// Returns whether the chord meant something here, so an inert chord stays the browser's.
	const shortcutRunner = useRef<(id: ConversationActionId) => boolean>(() => false)
	shortcutRunner.current = (id) => {
		const view = conversations.find((item) => item.id === sessionId)
		if (!view || palConversation || loading || restoringTabs || railSection !== null) return false
		const input = conversationActionInput(view)
		const entry = conversationActionGroups(input)
			.flat()
			.find((item) => item.id === id)
		if (!entry) return false
		if (entry.reason) {
			notify(entry.reason, { tone: 'warning' })
			return true
		}
		runConversationAction(
			id,
			view,
			document.activeElement instanceof HTMLElement ? document.activeElement : null,
		)
		return true
	}
	const openPal = async (value: PalView) => {
		const remembered = warmPalConversation(
			value.id,
			projects,
			conversations,
			context.current.group.tabs,
			(view) =>
				palCatalogueActivity.current.current(value.id) &&
				Boolean(warmSessions.current.read(view.id, view.projectId)),
		)
		if (remembered) {
			setLoading(false)
			return openConversation(remembered)
		}
		// Knowing the latest target does not admit a closed tab. Canonical opening
		// and a fresh history/metadata read still run, without rediscovering the Pal.
		const target = palCatalogueActivity.current.confirmedCurrent(value.id)
			? latestPalConversation(value.id, projects, conversations)
			: undefined
		if (target) {
			setLoading(false)
			return openConversation(target)
		}
		const generation = setOut()
		setPalScreen(undefined)
		setLoading(true)
		let loadingGeneration = generation
		try {
			const activity = palCatalogueActivity.current.ticket(value.id)
			const opened = await api.openPal(value.id)
			if (removedPals.current.has(value.id)) throw new Error('This Pal has been deleted.')
			palCatalogueActivity.current.confirm(value.id, activity)
			upsertPal(opened.pal)
			updateProject(opened.project)
			setConversations((all) => [
				...all.filter((item) => item.projectId !== opened.project.id),
				...opened.conversations,
			])
			if (generation !== navigation.current) return
			setPalsPage(false)
			setRailSection(null)
			setSideOpen(false)
			setJobsOpen(false)
			setProjectId(opened.project.id)
			setSessionId('')
			let latest = [...opened.conversations].sort(compareConversationRecency)[0]
			if (!latest) {
				// Claim an owned conversation without starting inference or its computer.
				const created = await api.newConversation(opened.project.id, { background: true })
				latest = created
				setConversations((all) => [created, ...all.filter((item) => item.id !== created.id)])
				setThreads((all) => ({ ...all, [created.id]: emptyThread() }))
				// Left while it was made: it waits behind what the person went to.
				if (generation !== navigation.current) {
					if (!activeSession.current)
						setHeldTab(tabHomeHolds(context.current.group.activeTabId, created.id))
					return
				}
			}
			const opening = heldKeyboard.goOn(() => openConversation(latest))
			loadingGeneration = navigation.current
			await opening
		} catch (failure) {
			turnBack(loadingGeneration)
			throw failure
		} finally {
			if (loadingGeneration === navigation.current) setLoading(false)
		}
	}
	/** The open conversation when nothing was ever said, typed or run in it; otherwise nothing. */
	const untouchedConversation = (): string | undefined => {
		const view = conversations.find((item) => item.id === sessionId)
		const owned = threads[sessionId]
		if (
			!view ||
			view.palId ||
			view.title !== 'New conversation' ||
			owned?.messages.length ||
			owned?.running ||
			owned?.queued.length ||
			owned?.permissions.length ||
			draftsRef.current[sessionId]?.trim()
		)
			return undefined
		return view.id
	}
	/**
	 * Starts the new Pal's own host and shows it. The Pal already exists: a slow or failed start never
	 * undoes it, never holds the saving state, and is cancelled or retried from the notice.
	 */
	const beginOpeningPal = async (saved: PalView, blank?: string) => {
		const run = ++openingRun.current
		setPalOpening({ palId: saved.id, name: saved.name, startedAt: Date.now() })
		try {
			await openPal(saved)
		} catch (failure) {
			if (run === openingRun.current)
				setPalOpening({
					palId: saved.id,
					name: saved.name,
					startedAt: Date.now(),
					failure: plainErrorText(failure, 'open this Pal'),
				})
			return
		}
		if (run === openingRun.current) setPalOpening(undefined)
		// An empty, untouched "New conversation" would stay open beside the new Pal for no reason.
		if (blank && context.current.group.tabs.includes(blank))
			await onAction({
				kind: 'close',
				groupId: context.current.group.id,
				tabId: blank,
			}).catch(() => undefined)
	}
	// A start that failed is told on the Pals page; once the person is elsewhere it is old news.
	useEffect(() => {
		if (!palsPage && palOpening?.failure) setPalOpening(undefined)
	}, [palsPage, palOpening])
	// "Opening…" is true until the Pal can be seen, not until every background read behind it ends:
	// once its conversation is on screen the label goes, and the composer opens when it is ready.
	useEffect(() => {
		if (!palOpening || palOpening.failure || palsPage) return
		const shown = conversations.find((item) => item.id === sessionId)
		if (shown?.palId === palOpening.palId) setPalOpening(undefined)
	}, [palOpening, palsPage, sessionId, conversations])
	const cancelOpeningPal = () => {
		openingRun.current += 1
		turnBack(setOut({ keeps: sessionId }))
		setPalOpening(undefined)
	}
	const savePal = (value: PalCreateInput, id?: string) =>
		new Promise<void>((resolve) => {
			// Synchronous: a second submit before the next render must not start a second save.
			const started = savingPal.current.run(async () => {
				try {
					await saveOnce(value, id)
				} finally {
					resolve()
				}
			})
			if (!started) resolve()
		})
	const saveOnce = async (value: PalCreateInput, id?: string) => {
		setPalsSaving(true)
		setPalsError('')
		let created: PalView | undefined
		let blank: string | undefined
		try {
			const editing = editingPal
			if (id && (!editing || editing.id !== id))
				throw new Error('Open this Pal’s customization again.')
			const others = pals.filter((item) => item.id !== id).map((item) => item.name)
			if (isDuplicatePalName(value.name, others))
				throw new Error(duplicatePalNameMessage(value.name, others))
			const saved = id
				? await api.updatePal(id, editing?.revision ?? 0, value)
				: await api.createPal(value)
			palCatalogueActivity.current.changed(saved.id)
			upsertPal(saved)
			setEditingPal(undefined)
			setCreatingPal(false)
			// Editing stays in the current conversation; its model choice is local.
			if (!id) {
				created = saved
				blank = untouchedConversation()
			}
		} catch (failure) {
			setPalsError(errorText(failure, 'create the Pal'))
		} finally {
			setPalsSaving(false)
		}
		// After the saving state is released, so the dialog and every control stay usable meanwhile.
		if (created) void beginOpeningPal(created, blank)
	}
	// The scheduler of the read loop that runs now; its `parked` says the computer is not set up.
	// Cleared when that loop ends, so a Pal that was left never holds a wake-up for another.
	const computerReadLoop = useRef<{ readonly parked: boolean } | undefined>(undefined)
	const setupPhase = palSetup.state?.phase
	useEffect(() => {
		if (!pal?.id || palsPage || pageOpen || project?.status !== 'ready') return
		// Explicit refresh invalidates a pending capture and starts a new read.
		void screenRefresh
		// A change in what setup says (started, finished, blocked) is a known reason to read again.
		void setupPhase
		const id = pal.id
		const epoch = computerReadEpoch.current
		let current = true
		// Chains the reads: slower after failures, and none at all while the computer is not set up.
		const scheduler = createComputerReadScheduler({ run: () => void read() })
		computerReadLoop.current = scheduler
		const read = async () => {
			let ready = false
			let failed = false
			// The computer said it is not set up: nothing here changes that, so the loop ends.
			let parked = false
			// Only a read that answered ends the back-off; a skipped read (hidden, pending) keeps it.
			let answered = false
			try {
				if (document.hidden) return
				if (controlPending.current || startingComputers.current.has(id)) return
				const computer = await api.palComputer(id)
				answered = true
				if (
					!current ||
					epoch !== computerReadEpoch.current ||
					controlPending.current ||
					startingComputers.current.has(id)
				)
					return
				setPalComputers((all) => ({ ...all, [id]: computer }))
				if (computer.status !== 'ready' || !computer.generation) {
					if (computer.status === 'unavailable') {
						if (computerNotSetUp(computer.status, computer.notice)) parked = true
						else failed = true
					}
					setPalScreens((all) => ({
						...all,
						[id]: { generation: computer.generation },
					}))
					return
				}
				const generation = computer.generation
				ready = true
				// The content route uses a persistent RFB stream. PNG captures are
				// only for the small card thumbnail while the chat is visible.
				if (palScreen?.palId === id && palScreen.activeTab === 'computer') return
				setPalScreens((all) => ({
					...all,
					[id]:
						all[id]?.generation === generation
							? { ...all[id], loading: !all[id]?.screen }
							: { generation, loading: true },
				}))
				try {
					await captureFlight.current?.catch(() => {})
					if (
						!current ||
						epoch !== computerReadEpoch.current ||
						controlPending.current ||
						startingComputers.current.has(id)
					)
						return
					const capture = api.palScreen(id, generation)
					captureFlight.current = capture
					let screen: PalScreenView
					try {
						screen = await capture
					} finally {
						if (captureFlight.current === capture) captureFlight.current = undefined
					}
					if (current && epoch === computerReadEpoch.current)
						setPalScreens((all) => ({ ...all, [id]: { generation, screen } }))
				} catch (failure) {
					ready = false
					failed = true
					if (current && epoch === computerReadEpoch.current)
						setPalScreens((all) => ({
							...all,
							[id]: {
								generation,
								loading: false,
								error: errorText(failure, 'show the Pal’s computer'),
							},
						}))
				}
			} catch (failure) {
				if (
					computerNotSetUp(
						'unavailable',
						failure instanceof Error ? failure.message : String(failure),
					)
				)
					parked = true
				else failed = true
				if (current && epoch === computerReadEpoch.current) {
					setPalComputers((all) => ({
						...all,
						[id]: { status: 'unavailable', notice: errorText(failure, 'show the Pal’s computer') },
					}))
					setPalScreens((all) => ({
						...all,
						[id]: { error: errorText(failure, 'show the Pal’s computer') },
					}))
				}
			} finally {
				if (current) {
					scheduler.settle({
						ready,
						watching:
							!document.hidden && palScreen?.palId === id && palScreen.activeTab === 'computer',
						failed,
						answered,
						parked,
					})
				}
			}
		}
		void read()
		return () => {
			current = false
			scheduler.stop()
			if (computerReadLoop.current === scheduler) computerReadLoop.current = undefined
		}
	}, [
		pal?.id,
		project?.status,
		palsPage,
		pageOpen,
		palScreen?.palId,
		palScreen?.activeTab,
		screenRefresh,
		setupPhase,
		api,
	])
	useEffect(() => {
		const wake = () => {
			if (!document.hidden) setScreenRefresh((value) => value + 1)
		}
		// Coming back to the window is when a person has just installed what was missing: a computer
		// that is not set up is read once then, and only then.
		const back = () => {
			if (computerReadLoop.current?.parked) wake()
		}
		document.addEventListener('visibilitychange', wake)
		window.addEventListener('focus', back)
		return () => {
			document.removeEventListener('visibilitychange', wake)
			window.removeEventListener('focus', back)
		}
	}, [])

	/** A Start on a set-up Windows PC ended without a running computer: say so once, plainly. */
	const noteStartFailure = (value: PalView, raw: string | undefined) => {
		const details = raw?.trim().slice(0, 400)
		setStartFailures((all) => ({ ...all, [value.id]: details ? { details } : {} }))
		notify(`${value.name}’s computer could not start`, { tone: 'error' })
	}
	const startPalComputer = async (value: PalView) => {
		if (startingComputers.current.has(value.id)) return
		startingComputers.current.add(value.id)
		setStartFailures((all) => {
			if (!(value.id in all)) return all
			const { [value.id]: _cleared, ...rest } = all
			return rest
		})
		computerReadEpoch.current += 1
		setScreenRefresh((value) => value + 1)
		setPalComputers((all) => ({
			...all,
			[value.id]: { status: 'stopped', notice: 'Starting the local computer…' },
		}))
		try {
			const computer = await api.startPalComputer(value.id)
			setPalComputers((all) => ({ ...all, [value.id]: computer }))
			setScreenRefresh((value) => value + 1)
			if (computer.status === 'unavailable' && setupActive.current) {
				noteStartFailure(value, computer.notice)
			}
		} catch (failure) {
			if (setupActive.current)
				noteStartFailure(value, errorText(failure, 'start the Pal’s computer'))
			setPalComputers((all) => ({
				...all,
				[value.id]: {
					status: 'unavailable',
					notice: errorText(failure, 'update the Pal’s computer'),
				},
			}))
		} finally {
			startingComputers.current.delete(value.id)
			setScreenRefresh((value) => value + 1)
		}
	}
	const setupAvailable = palSetup.state?.available === true
	// Until main has answered what this PC needs, an ordinary Start could skip setup altogether.
	const setupPending =
		api.palComputerSetup !== undefined &&
		(palSetup.state === undefined || palSetup.state.phase === 'checking')
	const refreshSetup = palSetup.refresh
	const setupAnswered = useRef(false)
	setupAnswered.current = setupAvailable
	// The Pal panel asks again when it opens: the person may have changed this PC meanwhile. Where
	// nothing was asked yet, the first ask is that look, and it is not made twice.
	useEffect(() => {
		if (pal?.id && setupAnswered.current) void refreshSetup()
	}, [pal?.id, refreshSetup])
	const handledSetupRun = useRef<number | undefined>(undefined)
	const startComputerRef = useRef(startPalComputer)
	startComputerRef.current = startPalComputer
	const setupCompleted = palSetup.state?.completed
	useEffect(() => {
		if (!palSetup.state) return
		// A run that finished before this window looked is not this window's to act on.
		if (handledSetupRun.current === undefined) {
			handledSetupRun.current = setupCompleted?.seq ?? 0
			return
		}
		if (!setupCompleted || setupCompleted.seq <= handledSetupRun.current) return
		handledSetupRun.current = setupCompleted.seq
		const target = pals.find((item) => item.id === setupCompleted.palId)
		if (setupCompleted.ranSetup)
			notify(target ? `${target.name}’s computer is ready` : 'The Pal computer is ready', {
				tone: 'success',
			})
		if (!target || target.paused) return
		if (startMessagesAfterSetup.current.delete(target.id)) void palStarts.start(target.id)
		else void startComputerRef.current(target)
	}, [palSetup.state, setupCompleted, pals, palStarts.start])
	const setupOutcome = palSetup.state?.outcome
	/** The row's own actions while this PC is being set up. */
	const onSetupAction = (kind: PalComputerRowAction) => {
		const setup = palSetup.state
		if (!pal || !setup) return
		if (kind === 'restart') void palSetup.restart()
		else if (kind === 'retry-start') void startComputerRef.current(pal)
		else if (kind === 'start') {
			if (setup.plan) void palSetup.run(setup.plan.id, pal.id)
		} else setSetupConsentPal(pal.id)
	}
	const onSetupAnswer = (agreed: boolean) => {
		const plan = palSetup.state?.plan
		setSetupConsentPal(null)
		if (agreed && plan && pal) void palSetup.run(plan.id, pal.id)
	}
	/** Start from a waiting message: it follows the same states as the Pal computer row. */
	const startFromMessages = (target: PalView) => {
		const setup = palSetup.state
		// A Start pressed before this PC has answered waits for the answer instead of doing nothing.
		if (setupPending) {
			heldStart.hold(target.id)
			palSetup.ask()
			return
		}
		if (!setup?.available) return void palStarts.start(target.id)
		if (setup.running) return
		switch (setup.phase) {
			case 'image-only':
				if (setup.plan) {
					startMessagesAfterSetup.current.add(target.id)
					void palSetup.run(setup.plan.id, target.id)
				}
				return
			case 'needs-setup':
				setSetupConsentPal(target.id)
				void act(() => openPal(target))
				return
			case 'restart-pending':
			case 'blocked':
				void act(() => openPal(target))
				return
			default:
				return void palStarts.start(target.id)
		}
	}
	const heldStart = useHeldStart({
		pending: setupPending,
		shown: JSON.stringify([sessionId, pal?.id, palsPage, railSection]),
		pals,
		start: startFromMessages,
	})
	// A project's chat: the conversation is made the first time and found again after that.
	const makeOverviewRef = useRef<(id: string) => Promise<ConversationView>>(
		async () => undefined as never,
	)
	const makeOverview = async (id: string): Promise<ConversationView> => {
		const view = await (api.openOverview as NonNullable<typeof api.openOverview>)(id)
		setConversations((all) => (all.some((item) => item.id === view.id) ? all : [view, ...all]))
		setThreads((all) => (all[view.id] ? all : { ...all, [view.id]: emptyThread() }))
		return view
	}
	const openOverview = async (id: string) => {
		if (!api.openOverview) return
		const item = projects.find((candidate) => candidate.id === id)
		if (overviewClick(item?.status) !== 'open') {
			announce(overviewNotReadyText())
			return
		}
		// The chat already in front keeps its box as it is.
		const inFront = Boolean(sessionId && conversation?.overview && conversation.projectId === id)
		const generation = setOut(inFront ? { keeps: sessionId } : { project: id })
		if (!inFront) {
			composerFocusFor.current = generation
			earlyKeys.begin(generation, heldKeyboard.pressed)
		}
		try {
			const view = await makeOverview(id)
			if (generation !== navigation.current) return
			typedAhead.heading(generation, view.id)
			await heldKeyboard.goOn(() => openConversation(view))
			return view
		} finally {
			// Its opening is a way of its own: these are for a chat that never came to that.
			typedAhead.settle(generation)
			earlyKeys.over(generation)
			turnBack(generation)
		}
	}
	makeOverviewRef.current = makeOverview
	const openPalScreen = (value: PalView) => {
		if (palScreen?.palId === value.id && palScreen.activeTab === 'computer') return
		invalidateComputerInput()
		setJobsOpen(false)
		setSideOpen(false)
		setPalScreen({ palId: value.id, activeTab: 'computer' })
	}
	const showPalChat = useCallback(() => {
		if (!palScreen || palScreen.activeTab === 'chat') return
		invalidateComputerInput()
		setPalScreen({ ...palScreen, activeTab: 'chat' })
	}, [palScreen, invalidateComputerInput])

	const ownedConversations = pal ? conversations.filter((item) => item.palId === pal.id) : []
	const palBusy = ownedConversations.some((item) => {
		const owned = threads[item.id]
		return owned && (owned.running || owned.queued.length > 0 || owned.permissions.length > 0)
	})
	const palComputer = pal ? palComputers[pal.id] : undefined
	const palCanWork = pal
		? !pal.paused &&
			palComputer?.status === 'ready' &&
			(!palComputer.control?.supported || palComputer.control.mode === 'pal')
		: !palOnWay
	const palCanChat = !pal || !pal.paused
	const computerCapture = pal ? palScreens[pal.id] : undefined
	const currentScreen =
		palComputer?.status === 'ready' && computerCapture?.generation === palComputer.generation
			? (computerCapture?.screen ?? null)
			: null
	const palWorkspace = !!pal && !palsPage && railSection === null
	const computerTabOpen = palWorkspace && palScreen?.palId === pal.id
	const computerPage = computerTabOpen && palScreen?.activeTab === 'computer'
	const setupRow = pal
		? palComputerRowView({
				palName: pal.name,
				setup: palSetup.state,
				consenting: setupConsentPal === pal.id,
				paused: pal.paused,
				...(startFailures[pal.id] ? { startFailure: startFailures[pal.id] } : {}),
			})
		: undefined
	const toastedSetupOutcome = useRef('')
	// The Pal computer row lives in the Pal's context card; it is on screen only while that card
	// is rendered (see setupRowVisible), and the person is looking at this window.
	const rowVisible = setupRowVisible({
		focused,
		palWorkspace,
		hasPal: !!pal,
		computerPage,
		palProfileOpen,
		computerProfileOpen,
		computerChat,
		floatingChatMinimized,
	})
	const shownSetupNote = rowVisible ? setupRow?.note : undefined
	const shownSetupAction = rowVisible ? setupRow?.action?.kind : undefined
	useEffect(() => {
		const key = setupOutcome ? JSON.stringify(setupOutcome) : ''
		if (key === toastedSetupOutcome.current) return
		toastedSetupOutcome.current = key
		const toast = setupOutcomeToast(
			setupOutcome,
			{ note: shownSetupNote, action: shownSetupAction },
			pal?.name,
		)
		if (toast) notify(toast.message, { tone: toast.tone })
	}, [setupOutcome, shownSetupNote, shownSetupAction, pal?.name])
	// What a person can see of a conversation here, for the notices about ones they cannot.
	const chatCovered =
		paneHidesChat ||
		palsPage ||
		Boolean(activeTerminal) ||
		railSection === 'customize' ||
		railSection === 'scheduled' ||
		railSection === 'projects' ||
		railSection === 'library' ||
		(computerPage &&
			(computerChat === 'hidden' || (computerChat === 'floating' && floatingChatMinimized)))
	// Read when a summary ends, which can be long after the press that asked for it.
	const chatCoveredRef = useRef(false)
	chatCoveredRef.current = chatCovered
	useReportInView(api, group.id, !chatCovered && sessionId ? sessionId : null)
	useWindowCover(api, settingsOpen || newProjectOpen)
	const windowCovered = useWindowCovered()
	// What a message on its way takes the place of is not counted as seen: its reply is new.
	const rewindOnItsWay = awaited?.sentId !== undefined
	const seenThread = useMemo(
		() => (rewindOnItsWay ? rewindView(sentThread, pendingRewind(sessionId)) : sentThread),
		[sentThread, rewindOnItsWay, sessionId],
	)
	const unreadLine = useUnreadLine({
		owner: sessionId,
		thread: seenThread,
		pages: rewindOnItsWay ? shownEarlier.pages : earlier.pages,
		// Saved messages shown while the engine's own are read are not yet what there is to count.
		ready:
			!historyPending && !(historyDisplay?.sessionId === sessionId && historyDisplay.refreshing),
		follow,
		following: transcriptScroll.following,
		// Not while another screen, a terminal, a maximised pane or an archived conversation stands
		// where the words are.
		// Settings opened from another pane covers this one too.
		shown:
			!chatCovered &&
			!pageOpen &&
			!settingsOpen &&
			!newProjectOpen &&
			!windowCovered &&
			!archivedPreview,
		endInView: () => {
			const node = transcript.current
			return !!node && node.scrollHeight - node.scrollTop - node.clientHeight < 2
		},
	})
	useEffect(() => setUnreadWaiting(unreadLine.replies > 0), [unreadLine.replies])
	const conversationsInView = useConversationsInView()
	const sidebarShown = mobile ? sideOpen : !sideCollapsed
	// With the sidebar away no row can show its mark, so the button that brings it back does.
	const waitingUnseen =
		!sidebarShown &&
		conversations.some((item) => {
			if (item.palId || conversationsInView.has(item.id)) return false
			const { kind } = conversationThreadGlyph(threads[item.id], false)
			return kind === 'permission' || kind === 'question'
		})
	// The same for what the sidebar's foot and its Scheduled row would say.
	const schedule = useSchedule(typeof window === 'undefined' ? undefined : window.namzu)
	const sidebarNotice = sidebarShown
		? undefined
		: ((update && updateBadge(update.state).visible
				? updateBannerModel(update.state)?.text
				: undefined) ??
			(!waitingUnseen && scheduleMark(schedule) ? 'a scheduled task needs you' : undefined))
	const closeSidebarPeek = sidebarPeek.close
	const extensionPage = useExtensionsSnapshot().page
	// An extension's page is drawn apart and cannot show under the drawer: the drawer goes.
	useEffect(() => {
		if (extensionPage) setSideOpen(false)
	}, [extensionPage])
	// Going somewhere else is what the sidebar was brought over for.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the place on screen changes
	useEffect(() => {
		closeSidebarPeek()
	}, [
		closeSidebarPeek,
		extensionPage,
		sessionId,
		projectId,
		activeTerminal?.id,
		railSection,
		palsPage,
		newProjectOpen,
		computerPage,
		settingsOpen,
	])
	useEffect(() => {
		if (focused)
			onShellState({
				page:
					railSection === 'customize' ||
					railSection === 'scheduled' ||
					railSection === 'projects' ||
					railSection === 'library'
						? railSection
						: palsPage
							? 'pals'
							: computerPage
								? 'computer'
								: 'chat',
			})
	}, [focused, railSection, palsPage, computerPage, onShellState])
	const savePresentation = useCallback(() => {
		if (!sessionId || !context.current.group.tabs.includes(sessionId)) return
		const disclosureView = workDisclosureViewRef.current
		const pendingPosition = pendingPresentationScroll.current ?? soughtAnchor.current
		const position = pendingPosition?.sessionId === sessionId ? pendingPosition : undefined
		const workDisclosures =
			!palConversation &&
			disclosureView.sessionId === sessionId &&
			Object.keys(disclosureView.choices).length
				? disclosureView.choices
				: undefined
		// A transcript that is hidden or detached (a window closing, a pane being moved) reads as
		// scrolled to the top; that is not where the reader was, so the saved position is kept.
		const node = transcript.current
		const measured = Boolean(node?.isConnected && node.clientHeight > 0)
		const kept = measured ? null : readWorkspacePresentation(viewState, sessionId)
		writeWorkspacePresentation(viewState, sessionId, {
			palScreen,
			computerChat,
			floatingChatMinimized,
			palProfileOpen,
			computerProfileOpen,
			jobsOpen: detailsOpen,
			panelTab: hasPane(paneLayout, 'changes') ? 'changes' : 'jobs',
			follow:
				(position && 'follow' in position ? position.follow : undefined) ??
				kept?.follow ??
				follow.current,
			scrollTop:
				position?.scrollTop ?? (measured ? (node?.scrollTop ?? 0) : (kept?.scrollTop ?? 0)),
			anchor: position ? position.anchor : measured && node ? readingAnchor(node) : kept?.anchor,
			latest: position
				? 'latest' in position
					? position.latest
					: undefined
				: ((measured ? lastReplyId(threadsRef.current[sessionId]?.messages) : undefined) ??
					kept?.latest),
			workDisclosures,
		})
	}, [
		sessionId,
		palScreen,
		computerChat,
		floatingChatMinimized,
		palProfileOpen,
		computerProfileOpen,
		detailsOpen,
		paneLayout,
		palConversation,
	])
	writePresentation.current = savePresentation
	const onWorkDisclosureChange = useCallback(
		(owner: string, key: string, open: boolean) => {
			// A conversation started in this window has no saved view yet: it begins with no choices
			// rather than ignoring the click, or its work summary could not be opened until reopened.
			const held = workDisclosureViewRef.current
			const current = held.sessionId === owner ? held : { sessionId: owner, choices: {} }
			if (
				owner !== activeSession.current ||
				palConversation ||
				context.current.frozen ||
				current.choices[key] === open
			)
				return
			const next = {
				sessionId: owner,
				choices: chooseWorkDisclosure(current.choices, key, open),
			}
			if (next.choices === current.choices) return
			if (pendingPresentationScroll.current?.sessionId === owner)
				pendingPresentationScroll.current = null
			workDisclosureViewRef.current = next
			setWorkDisclosureView(next)
			try {
				writePresentation.current()
			} catch (failure) {
				showError(failure, 'save your view settings')
			}
		},
		[palConversation, showError],
	)
	useEffect(() => {
		if (frozen || openingHistory.current !== null) return
		try {
			savePresentation()
		} catch (failure) {
			showError(failure, 'save your view settings')
		}
	}, [frozen, savePresentation, showError])
	const chatMotion = useComputerChatMotion({
		enabled: computerPage,
		layout: computerChat,
		minimized: floatingChatMinimized,
		owner: pal?.id ?? projectId,
	})
	const setComputerChat = (next: React.SetStateAction<ComputerChatLayout>) => {
		retireComputerPendingInput()
		chatMotion.capture()
		setComputerChatState(next)
	}
	const setFloatingChatMinimized = (next: React.SetStateAction<boolean>) => {
		retireComputerPendingInput()
		chatMotion.capture()
		setFloatingChatMinimizedState(next)
	}
	const liveViewer = liveStream?.value
	const activeStream =
		liveStream?.palId === pal?.id && liveViewer?.generation === palComputer?.generation
			? (liveViewer ?? null)
			: null
	const livePalId = pal?.id
	const liveGeneration = palComputer?.generation
	const liveStatus = palComputer?.status
	useEffect(() => {
		invalidateComputerInput()
		if (!computerPage || !livePalId || liveStatus !== 'ready' || !liveGeneration) {
			setLiveStream(undefined)
			return
		}
		void streamRefresh
		const id = livePalId
		const generation = liveGeneration
		let current = true
		let viewer: PalComputerStreamView | undefined
		setLiveStream({ palId: id, loading: true })
		const open = async () => {
			try {
				if (!api.openPalComputerStream || !api.closePalComputerStream)
					throw new Error('Update the desktop app to enable live computer views.')
				viewer = await api.openPalComputerStream(id, generation)
				if (!current) {
					await api.closePalComputerStream(viewer.id)
					return
				}
				setLiveStream({ palId: id, value: viewer })
			} catch (failure) {
				if (current)
					setLiveStream({ palId: id, error: errorText(failure, 'show the Pal’s computer') })
			}
		}
		void open()
		return () => {
			current = false
			invalidateComputerInput()
			if (viewer)
				void api
					.closePalComputerStream?.(viewer.id)
					.catch((failure) => showError(failure, 'close the live view'))
		}
	}, [
		computerPage,
		livePalId,
		liveStatus,
		liveGeneration,
		streamRefresh,
		invalidateComputerInput,
		api,
		showError,
	])
	const computerOwner = useRef<{
		id?: string
		generation?: string
		mode?: string
		status?: ComputerState['status']
		streamId?: string
		navigation: number
		visible: boolean
	}>({ navigation: 0, visible: false })
	computerOwner.current = {
		id: pal?.id,
		generation: palComputer?.generation,
		mode: palComputer?.control?.mode,
		status: palComputer?.status,
		streamId: activeStream?.id,
		navigation: navigation.current,
		visible: computerPage && focused && !frozen,
	}
	const keyboardOwners = useRef(new ComputerKeyboardOwners())
	const inputQueue = useRef<ComputerInputQueue | null>(null)
	if (!inputQueue.current)
		inputQueue.current = new ComputerInputQueue(async (action, owner) => {
			if (action.type === 'release_keys') {
				keyboardOwners.current.assertRelease(action.keyboardId, owner)
				if (!api.palComputerInput) throw new ComputerInputRetiredError()
				// Focus loss retires new input, but cleanup still targets only its captured
				// allocation/lifetime. Main, runtime and guest keep their authority fences.
				await api.palComputerInput(owner.id, owner.generation, action)
				return
			}
			const current = computerOwner.current
			if (
				!computerInputOwnerMatches(owner, {
					...current,
					viewEpoch: computerInputViewEpoch.current,
				}) ||
				navigation.current !== owner.navigation ||
				!current.visible ||
				current.status !== 'ready' ||
				!current.streamId ||
				current.streamId !== computerInputReadyStream.current ||
				current.mode !== 'operator' ||
				!document.hasFocus() ||
				!paneRoot.current?.contains(document.activeElement) ||
				!context.current.focused ||
				context.current.frozen ||
				!computerSurfaceOwnsFocus(document.activeElement) ||
				!api.palComputerInput
			)
				throw new ComputerInputRetiredError()
			await api.palComputerInput(owner.id, owner.generation, action)
		})
	const computerInputQueue = inputQueue.current
	const releaseComputerKeyboard = async (keyboardId: string): Promise<void> => {
		const owner = keyboardOwners.current.owner(keyboardId)
		if (!owner) return
		try {
			await computerInputQueue.enqueue({ type: 'release_keys', keyboardId }, owner)
		} finally {
			keyboardOwners.current.retire(keyboardId, owner)
		}
	}
	const changeComputerControl = async (takeOver: boolean) => {
		const id = pal?.id
		const generation = palComputer?.generation
		const viewGeneration = navigation.current
		const viewEpoch = computerInputViewEpoch.current
		const operation = takeOver ? api.takeOverPalComputer : api.returnPalComputerControl
		if (!id || !generation || !operation || controlPending.current) return
		controlPending.current = true
		computerReadEpoch.current += 1
		setScreenRefresh((value) => value + 1)
		setControlBusy(true)
		try {
			await computerInputQueue.flush()
			await captureFlight.current?.catch(() => {})
			if (
				computerOwner.current.id !== id ||
				computerOwner.current.generation !== generation ||
				computerOwner.current.navigation !== viewGeneration ||
				navigation.current !== viewGeneration ||
				computerInputViewEpoch.current !== viewEpoch ||
				!computerOwner.current.visible
			)
				throw new Error('The computer view changed. Open it again to change control.')
			const state = await operation(id, generation)
			setPalComputers((all) => ({ ...all, [id]: state }))
			setScreenRefresh((value) => value + 1)
		} finally {
			controlPending.current = false
			setControlBusy(false)
			setScreenRefresh((value) => value + 1)
		}
	}
	const sendComputerInput = (action: PalComputerInput): Promise<void> => {
		if (action.type === 'release_keys') return releaseComputerKeyboard(action.keyboardId)
		const owner = { ...computerOwner.current }
		if (
			!document.hasFocus() ||
			!context.current.focused ||
			context.current.frozen ||
			!paneRoot.current?.contains(document.activeElement) ||
			!computerSurfaceOwnsFocus(document.activeElement)
		)
			return Promise.reject(new ComputerInputRetiredError())
		if (
			!owner.id ||
			!owner.generation ||
			!owner.visible ||
			owner.status !== 'ready' ||
			!owner.streamId ||
			owner.streamId !== computerInputReadyStream.current ||
			owner.mode !== 'operator' ||
			controlPending.current ||
			!api.palComputerInput
		)
			return Promise.reject(new Error('Take over this computer before sending input.'))
		const captured = {
			id: owner.id,
			generation: owner.generation,
			navigation: owner.navigation,
			viewEpoch: computerInputViewEpoch.current,
		}
		try {
			keyboardOwners.current.capture(action, captured)
		} catch (error) {
			return Promise.reject(error)
		}
		const sequence = ++inputSequence.current
		setInputBusy(true)
		const operation = computerInputQueue.enqueue(action, captured)
		void operation
			.finally(() => {
				if (sequence === inputSequence.current) {
					setInputBusy(false)
				}
			})
			.catch(() => {})
		return operation
	}

	const togglePalPaused = (value: PalView) =>
		void act(async () => {
			upsertPal(await api.updatePal(value.id, value.revision, { paused: !value.paused }))
		})
	const openPalInbox = (palName: string) => {
		const matches = pals.filter((item) => item.name === palName)
		const target = matches[0]
		if (!target) return
		if (matches.length > 1) {
			notify(`More than one Pal is called ${palName}. Open the one you meant from the sidebar.`, {
				tone: 'warning',
			})
			return
		}
		setPendingPalInbox(target.id)
		void act(() => openPal(target))
	}

	// Only the newest message to a Pal in the open conversation asks to start it.
	const newestPalSends = useMemo(() => {
		const newest = new Map<string, string>()
		for (const send of palMessageSends(thread.timeline, thread)) newest.set(send.name, send.id)
		return newest
	}, [thread])
	// What this PC needs for a Pal's computer is asked once something on screen depends on it: a Pal,
	// the Pals page, or a line of this conversation that offers to start one.
	const setupNeeded = Boolean(pal) || palsPage || (palStarts.enabled && newestPalSends.size > 0)
	const askSetup = palSetup.ask
	useEffect(() => {
		if (setupNeeded) askSetup()
	}, [setupNeeded, askSetup])
	// Rebuilt each render: only the few lines that say "sent to a Pal" read it.
	const palStartControls = ((): PalStartControls | undefined => {
		if (!palStarts.enabled) return undefined
		const byName = (name: string) => {
			const matches = pals.filter((item) => item.name === name)
			return matches.length === 1 ? matches[0] : undefined
		}
		return {
			card: (name, sendId) => {
				const target = byName(name)
				if (!target || newestPalSends.get(name) !== sendId) return { kind: 'none' }
				return setupStartCard(
					name,
					palSetup.state,
					palStartCard(
						name,
						target.paused,
						withoutDockerHelp(palStarts.entries[target.id], palSetup.state),
					),
				)
			},
			onStart: (name) => {
				const target = byName(name)
				if (target) startFromMessages(target)
			},
			onNotNow: (name) => {
				const target = byName(name)
				if (!target) return
				heldStart.drop(target.id)
				palStarts.dismiss(target.id)
			},
			onOpenPal: (name) => {
				const target = byName(name)
				if (!target) return
				// The run wrote to a conversation this window has not listed yet.
				palCatalogueActivity.current.changed(target.id)
				void act(() => openPal(target))
			},
			onResume: (name) => {
				const target = byName(name)
				if (target) {
					togglePalPaused(target)
					void palStarts.refresh(target.id)
				}
			},
		}
	})()

	const palContextProps: PalContextProps | null = pal
		? {
				pal,
				status: pal.paused
					? 'paused'
					: palComputer?.control?.mode === 'operator'
						? 'operator'
						: palBusy
							? thread.permissions.length
								? 'approval'
								: 'working'
							: project?.status !== 'ready'
								? 'offline'
								: 'idle',
				computer: {
					name: `${pal.name}’s computer`,
					workspace: pal.workspace,
					status:
						palComputer?.status === 'ready'
							? 'ready'
							: !palComputer || palComputer.notice === 'Starting the local computer…'
								? 'connecting'
								: 'error',
					// The same test that parks the read loop, so a parked loop always has its card; where
					// setup is offered, its row is the surface instead.
					setupMissing: setupMissingOnPanel(setupAvailable, setupPending, palComputer),
					podmanStopped: computerPodmanStopped(palComputer?.notice),
					setup: setupRow,
					screen: currentScreen,
					loading: computerCapture?.loading,
					notice: presentComputerNotice(
						palComputer?.notice ??
							(palComputer?.status === 'stopped'
								? 'Start your Pal’s local computer to use apps and tools.'
								: undefined),
						{ setupRan: palSetup.state?.phase === 'ready' },
					),
				},
				hostComputer: humanComputer,
				activity: palRecentActivity(thread),
				outputs: totals.files
					? [
							{
								id: sessionId,
								label: `${totals.files} changed ${totals.files === 1 ? 'file' : 'files'}`,
								content: (
									<ChangesPanel
										undone={undone}
										tools={work.tools}
										timeline={work.timeline}
										turns={work.turns}
										messages={work.messages}
										dark={
											appearance === 'dark' ||
											(appearance === 'system' &&
												window.matchMedia('(prefers-color-scheme: dark)').matches)
										}
									/>
								),
							},
						]
					: [],
				tasks: thread,
				onCustomize: () => showPalEditor(pal),
				onCommunication: sessionId
					? (trigger) => {
							communicationTrigger.current = trigger
							setCommunicationOwner({ palId: pal.id, sessionId })
						}
					: undefined,
				customizeDisabled: palBusy || palsSaving,
				onPause: () => togglePalPaused(pal),
				pauseDisabled: palBusy || palsSaving,
				waiting: setupWaitingLine(
					pal.name,
					palSetup.state,
					palWaitingLine(
						pal.name,
						pal.paused,
						withoutDockerHelp(palStarts.entries[pal.id], palSetup.state),
					),
				),
				onWaitingAction: (action) => {
					if (action === 'resume') {
						togglePalPaused(pal)
						void palStarts.refresh(pal.id)
					} else startFromMessages(pal)
				},
				onSetupAction,
				onSetupAnswer,
				onDismissWaiting: () => palStarts.clearFailure(pal.id),
				onStartComputer: pal.paused || setupPending ? undefined : () => void startPalComputer(pal),
				onOpenComputer: () => void openPalScreen(pal),
				onStopComputer:
					palComputer?.status === 'ready' || palComputer?.requiresStop
						? () =>
								void act(async () => {
									computerReadEpoch.current += 1
									try {
										const stopped = await api.stopPalComputer(pal.id)
										setPalComputers((all) => ({ ...all, [pal.id]: stopped }))
									} finally {
										setScreenRefresh((value) => value + 1)
									}
								})
						: undefined,
				stopComputerDisabled: palBusy || controlBusy || inputBusy,
			}
		: null

	const navigateHistory = async (direction: -1 | 1) => {
		if (historyBusy.current) return
		const index = navigationHistory.index + direction
		const destination = navigationHistory.entries[index]
		if (!destination) return
		historyBusy.current = true
		setHistoryLoading(true)
		const key =
			destination.view === 'scheduled'
				? 'scheduled'
				: `${destination.projectId}/${destination.sessionId}`
		historyReplay.current = key
		const generation = navigation.current + 1
		try {
			if (destination.view === 'scheduled') {
				setScheduledFocus(undefined)
				openScheduled()
			} else if (destination.sessionId) {
				const view = conversations.find(
					(item) => item.id === destination.sessionId && item.projectId === destination.projectId,
				)
				if (!view) throw new Error('This conversation is no longer available.')
				await openConversation(view)
			} else {
				setOut()
				invalidateComputerInput()
				setPalScreen(undefined)
				// Without this the tab in front disagrees with the empty pane, and its box stays off.
				if (!projects.find((item) => item.id === destination.projectId)?.palId)
					setHeldTab(context.current.group.activeTabId || undefined)
				setProjectId(destination.projectId)
				setSessionId('')
				setRailSection(null)
				setPalsPage(false)
				setSideOpen(false)
			}
			if (generation === navigation.current) {
				setNavigationHistory((previous) => ({ ...previous, index }))
				setJobsOpen(false)
			}
		} catch (failure) {
			if (historyReplay.current === key) historyReplay.current = null
			throw failure
		} finally {
			if (generation !== navigation.current) historyReplay.current = null
			historyBusy.current = false
			setHistoryLoading(false)
		}
	}
	// Opens the sidebar (its drawer when the window is narrow) on the archived list and moves focus there.
	const showArchivedConversations = () => {
		setArchiveView('archived')
		revealSidebar('[data-archive-list]')
	}
	const revealSidebar = (selector: string) => {
		setSideOpen(window.matchMedia('(max-width: 767px)').matches)
		setSideCollapsed(false)
		viewState.setItem('namzu.sidebar-collapsed', 'false')
		requestAnimationFrame(() =>
			document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }),
		)
	}
	const showSpaces = () => {
		setOut({ keeps: sessionId })
		setPalScreen(undefined)
		setPalsPage(false)
		setRailSection('spaces')
		revealSidebar('[data-project-group] .project-row')
	}
	/**
	 * Settings is a dialog over the app; `settings/<section>` is its route and a search result adds a
	 * target row. A section asked for wins; with none, it opens on the one visited last, and an open
	 * dialog stays where it is. Nothing behind it changes.
	 */
	const openSettings = (section?: SettingsSection, focusId?: string) => {
		if (!settingsOpenRef.current) {
			const active = document.activeElement
			settingsOpener.current =
				active instanceof HTMLElement && active !== document.body ? active : null
			setSettingsSection(section ?? desktopSettings.settings?.lastSettingsSection ?? 'general')
			// Before the settings file has loaded the stored section is unknown: settle on it once it is.
			settingsSectionPending.current = !section && !desktopSettings.settings
		} else if (section) {
			setSettingsSection(section)
			settingsSectionPending.current = false
		}
		setSettingsFocus(focusId)
		setSettingsRequest((count) => count + 1)
		setSettingsOpen(true)
		setSideOpen(false)
	}
	const closeSettings = () => setSettingsOpen(false)
	/** Opens Customize on a tab: from the rail, a slash command, a link in a card, or Settings. */
	const openCustomize = (chip?: PluginFilter, item?: AddedItem) => {
		setOut({ keeps: sessionId })
		setPalScreen(undefined)
		setPalsPage(false)
		if (chip) setPluginFilter(chip)
		if (item?.kind === 'connector') setConnectorFocus(item.name)
		else if (item) setItemFocus(item)
		setRailSection('customize')
		setSettingsOpen(false)
		setSideOpen(false)
	}
	/** The Scheduled page replaces the conversation the way Customize does. */
	const openScheduled = () => {
		setOut({ keeps: sessionId })
		setPalScreen(undefined)
		setPalsPage(false)
		setRailSection('scheduled')
		setSettingsOpen(false)
		setSideOpen(false)
	}
	/** The Library page replaces the conversation the way Scheduled does. */
	const openLibrary = () => {
		setOut({ keeps: sessionId })
		setPalScreen(undefined)
		setPalsPage(false)
		setNewProjectOpen(false)
		setRailSection('library')
		setSettingsOpen(false)
		setSideOpen(false)
	}
	/** A Library file's conversation: the live one opens, an archived one is shown to be restored. */
	const openLibraryConversation = async (id: string) => {
		const found = await api.libraryConversation?.(id)
		if (!found || found.kind === 'not-found') {
			notify('That conversation is no longer there.', { tone: 'warning' })
			return
		}
		const view: ConversationView = {
			id: found.sessionId,
			projectId: found.projectId,
			title: found.title,
			updatedAt: found.updatedAt,
		}
		if (found.kind === 'archived') {
			const preview = await api.openArchivedConversation?.(view.id)
			if (preview)
				setArchivedPreview({ view: { ...view, title: preview.title }, thread: preview.thread })
			return
		}
		setRailSection(null)
		await openConversation(view)
	}
	/** The Projects page replaces the conversation the way Scheduled does. */
	const openProjectsPage = () => {
		setOut({ keeps: sessionId })
		setPalScreen(undefined)
		setPalsPage(false)
		setNewProjectOpen(false)
		setRailSection('projects')
		setSettingsOpen(false)
		setSideOpen(false)
	}
	const openCustomizeRef = useRef(openCustomize)
	openCustomizeRef.current = openCustomize
	const openScheduledRef = useRef(openScheduled)
	openScheduledRef.current = openScheduled
	const settingsReturnFocus = () => {
		const opener = settingsOpener.current
		if (
			opener?.isConnected &&
			opener.getClientRects().length > 0 &&
			getComputedStyle(opener).visibility !== 'hidden'
		)
			return opener
		// Opened from a sidebar that has since closed: its button is what brings that back.
		const toggle = opener?.closest('#namzu-sidebar')
			? document.querySelector<HTMLElement>('[data-sidebar-toggle]')
			: null
		return toggle ?? input.current
	}
	// The section shown is the one reopened next time, also after a restart.
	const storedSettingsSection = useRef(desktopSettings.settings?.lastSettingsSection)
	storedSettingsSection.current = desktopSettings.settings?.lastSettingsSection
	const changeDesktopSettings = desktopSettings.change
	// biome-ignore lint/correctness/useExhaustiveDependencies: a visit is the trigger; the stored value is read through its ref
	useEffect(() => {
		if (!settingsOpen || !desktopSettings.settings) return
		if (settingsSectionPending.current) {
			settingsSectionPending.current = false
			const stored = desktopSettings.settings.lastSettingsSection
			if (stored !== settingsSection) {
				setSettingsSection(stored)
				return
			}
		}
		if (storedSettingsSection.current !== settingsSection)
			void changeDesktopSettings({ lastSettingsSection: settingsSection })
	}, [settingsOpen, settingsSection, desktopSettings.settings])
	/** The confirmation for removing a project; while Settings is open it stacks inside that dialog. */
	const projectRemovalDialog = removingProject
		? (() => {
				const copy = projectRemovalCopy(removingProject, workingThreadsIn(removingProject.id))
				return (
					<ConfirmRemovalDialog
						key={`remove-project:${removingProject.id}`}
						title={copy.title}
						description={copy.description}
						actionLabel={copy.actionLabel}
						pendingLabel={copy.pendingLabel}
						onClose={() => setRemovingProject(undefined)}
						returnFocus={projectRemovalReturnFocus}
						onConfirm={() => confirmedRemoval(() => removeProject(removingProject))}
					/>
				)
			})()
		: null
	/** The project in front still opens its conversation here. */
	const owedHere = paneWay.current.opensIn(projectId)
	/** This box goes along to the conversation that is made, or that its project opens, here. */
	const boxGoesAlong =
		!sessionId &&
		(creatingHere.current || Boolean(arrivingChat) || paneWay.current.arrivesIn(projectId))
	const composerDraftDisabled =
		loading ||
		frozen ||
		(!boxInUse &&
			!restoreBox &&
			(restoringTabs ||
				// A home shown over the tabs leaves the front one unopened; its box takes words all the same.
				(!boxGoesAlong &&
					boxWaitsForTab({ activeTabId: group.activeTabId, sessionId, atHome: homeOverTabs }))))
	const composerConnected = standIn
		? providerReady && attached.loaded && !savedSettings.loading && !loading && !restoringTabs
		: project?.status === 'ready' &&
			// A reply that stopped on a provider failure does not hold the conversation: sending
			// closes it and runs on the model selected now.
			(thread.retryClosable ||
				(!thread.retry && !thread.retryNotice && thread.reason !== 'paused')) &&
			palCanChat &&
			providerReady &&
			attached.loaded &&
			project.trusted &&
			!savedSettings.loading &&
			!harnessBusy &&
			!loading &&
			!restoringTabs
	const computerUseLauncher =
		project &&
		api.configSettings &&
		api.openControlBar &&
		!palConversation &&
		!externalHarness &&
		!cliSurface &&
		thread.permissions.length === 0 &&
		(!providerReady || usableProviders(activeProviders).length > 0) ? (
			<ComputerUseLauncher
				key={draftOwner}
				projectId={project.id}
				side="top"
				disabled={!composerConnected || composerDraftDisabled || !!sending[draftOwner]}
				control={{
					read: api.configSettings,
					openSettings: (target) => openSettings(target.section, target.focusId),
					open: () =>
						void act(
							() => api.openControlBar?.(project.id, sessionId || undefined) ?? Promise.resolve(),
						),
				}}
			/>
		) : undefined
	/** The Computer Use shortcut was pressed while there was no bar. */
	const computerUseRequested = useRef(false)
	const [computerUseRequests, setComputerUseRequests] = useState(0)
	// The shortcut opens the bar as the button does, once this window can.
	const computerUseReady =
		!!computerUseLauncher && composerConnected && !composerDraftDisabled && !sending[draftOwner]
	const openRequestedRef = useRef<() => void>(() => undefined)
	openRequestedRef.current = () => {
		if (!computerUseRequested.current || !project || !api.configSettings) return
		computerUseRequested.current = false
		const projectId = project.id
		void computerUseSetup(api.configSettings, projectId).then((setting) => {
			if (setting) openSettings(setting.section, setting.focusId)
			else
				void act(() => api.openControlBar?.(projectId, sessionId || undefined) ?? Promise.resolve())
		})
	}
	useEffect(() => {
		if (computerUseRequests && computerUseReady) openRequestedRef.current()
	}, [computerUseRequests, computerUseReady])
	const openSettingsRef = useRef(openSettings)
	openSettingsRef.current = openSettings
	// Each menu row does what the window's own control does.
	runMenuCommandRef.current = (command) => {
		setCommandOpen(false)
		setShortcutsOpen(false)
		setWhatsNewOpen(false)
		if (command === 'open-settings') return openSettings()
		if (command === 'open-updates') return openSettings('desktop', 'version')
		if (command === 'open-shortcuts') return setShortcutsOpen(true)
		if (command === 'open-whats-new') return setWhatsNewOpen(true)
		if (command === 'toggle-sidebar') return toggleSidebar()
		closeSettings()
		if (command === 'search') return openCommands()
		if (command === 'close-pane') return closeFrontPane()
		if (command.startsWith('toggle-pane-'))
			return togglePaneRef.current(command.slice('toggle-pane-'.length) as PaneKind)
		// A half-filled New project form stays until a folder is chosen; a cancelled chooser loses nothing.
		if (command === 'add-folder') return void act(openProject)
		closeNewProject()
		if (command === 'next-conversation' || command === 'previous-conversation')
			return void runTabChordRef.current({
				kind: 'conversation',
				delta: command === 'next-conversation' ? 1 : -1,
			})
		if (command === 'new-window') return newTabMenuAction('window')
		if (command === 'new-conversation') void act(newConversation)
		else if (command === 'new-project') openNewProject()
		else void act(() => navigateHistory(command === 'back' ? -1 : 1))
	}
	const canGoBack = !historyLoading && navigationHistory.index > 0
	const canGoForward =
		!historyLoading && navigationHistory.index < navigationHistory.entries.length - 1
	useEffect(() => {
		if (focused) void api?.setHistoryState?.(canGoBack, canGoForward).catch(() => undefined)
	}, [api, focused, canGoBack, canGoForward])
	// Settings > Skills > New skill: a new conversation that opens with the skill request in its box.
	const sessionIdRef = useRef(sessionId)
	sessionIdRef.current = sessionId
	/**
	 * "Try in chat" stages the skill's line only when sending it would run that skill. A window row
	 * of the same name is known here; the commands of the conversation it lands in are asked there.
	 */
	const tryInChat = async (name: string, description?: string) => {
		if (
			SLASH_DEFINITIONS.some((row) => row.name === name || row.aliases?.includes(name) === true)
		) {
			notify(
				`“/${name}” runs something built into Namzu, not this skill. Ask for the skill by name in a message instead.`,
				{ timeoutMs: 0 },
			)
			return
		}
		await newConversation({
			seed: `/${name} `,
			staged: description !== undefined ? { description } : {},
		})
	}
	useEffect(() => {
		const start = () => {
			setSettingsOpen(false)
			void act(() => newConversationRef.current({ seed: newSkillPrompt('') }))
		}
		// The saved-skill card's link: the Plugins page on the Skills chip.
		const openSkills = () => openCustomizeRef.current('skills')
		// Plugins, Add, Create with Namzu: the request waits in the box, unsent.
		const startPlugin = () => {
			setSettingsOpen(false)
			void act(() => newConversationRef.current({ seed: NEW_PLUGIN_PROMPT }))
		}
		window.addEventListener(NEW_SKILL_EVENT, start)
		window.addEventListener(NEW_PLUGIN_EVENT, startPlugin)
		// The created-task card's link: the Scheduled page, on that task.
		const openTask = (event: Event) => {
			const detail = (event as CustomEvent<{ name?: unknown; projectId?: unknown }>).detail
			const name = detail?.name
			setScheduledFocus(typeof name === 'string' && name ? name : undefined)
			setScheduledProject(
				typeof detail?.projectId === 'string' && detail.projectId ? detail.projectId : undefined,
			)
			openScheduledRef.current()
		}
		window.addEventListener(OPEN_SKILLS_EVENT, openSkills)
		window.addEventListener(OPEN_SCHEDULED_EVENT, openTask)
		return () => {
			window.removeEventListener(NEW_PLUGIN_EVENT, startPlugin)
			window.removeEventListener(NEW_SKILL_EVENT, start)
			window.removeEventListener(OPEN_SKILLS_EVENT, openSkills)
			window.removeEventListener(OPEN_SCHEDULED_EVENT, openTask)
		}
	}, [act])
	// Record your screen: whether the Skills Add menu offers it, and the recording waiting above the box.
	const recording = useRecording(api, {
		onMessage: (text) => notify(text, { tone: 'warning' }),
		// A finished recording is shown over a conversation's message box, so leave a page for it.
		onReview: () => {
			if (palsPage) setPalsPage(false)
			if (railSection !== null) setRailSection(null)
		},
	})
	const startRecording = async () => {
		// The chooser says where the recording goes once it is sent: the model this project uses.
		let provider = 'the model you have chosen'
		const forProject = project?.trusted && project.status === 'ready' ? projectId : undefined
		if (forProject) {
			try {
				const view = await api.providers(forProject)
				const picked = view.selected
				const label = view.available.find((entry) => entry.id === picked?.id)
				if (picked && label)
					provider = `${label.label} ${picked.model ?? label.defaultModel}`.trim()
			} catch {
				// The generic wording stands.
			}
		}
		await recording.start(provider)
	}
	// A toast about a program that is behind opens Settings on that program's row (or the app's own
	// version when it names none) in the pane that was focused last.
	const engineUpdates = useEngineUpdates()
	useEffect(
		() =>
			focused
				? engineUpdates?.registerOpenUpdates((id) =>
						openSettingsRef.current('desktop', id ? `engine-${id}` : 'version'),
					)
				: undefined,
		[focused, engineUpdates?.registerOpenUpdates],
	)
	// Where a paste into the box landed, until the change it causes arrives.
	const pendingPaste = useRef<{ owner: string; start: number; text: string } | undefined>(undefined)
	const pasteRanges = useRef(new Map<string, readonly PasteRange[]>())
	// A line runs a command only when the person wrote its "/name" themselves: typed, picked from the
	// "/" list, or staged by "Try in chat". Held with the whole draft that was true of, so a draft put
	// there past this page's own changes is only text. `skill` is what "Try in chat" staged.
	const commandDrafts = useRef(new Map<string, { draft: string; skill?: string }>())
	/** A draft that moves to its new conversation keeps whose command it is. */
	const moveCommandDraft = (from: string, to: string, text: string, draft = text) => {
		const intent = commandDrafts.current.get(from)
		if (intent?.draft === text) commandDrafts.current.set(to, { ...intent, draft })
	}
	/** Whether the "/name" in `target` is still the person's once it holds `value`. */
	const noteCommand = (target: string, value: string, edit?: DraftEdit) => {
		const before = draftsRef.current[target] ?? ''
		const intent = commandDrafts.current.get(target)
		const armed = intent?.draft === before
		if (keepsCommand(armed, before, value, edit)) {
			const same = armed && edit !== 'picked' && commandHead(value) === commandHead(before)
			commandDrafts.current.set(target, {
				draft: value,
				...(same && intent.skill !== undefined ? { skill: intent.skill } : {}),
			})
		} else commandDrafts.current.delete(target)
	}
	/** `save` is false for words that are saved by whoever puts them there, or not at all. */
	const changeDraft = (target: string, value: string, edit?: DraftEdit, save = true) => {
		const before = draftsRef.current[target] ?? ''
		noteCommand(target, value, edit)
		// What was pasted stays known while the person edits around it.
		const pending = pendingPaste.current
		pendingPaste.current = undefined
		let tracked = pasteRanges.current.get(target) ?? []
		// The words alone move what was pasted among them: what is named after them sits behind.
		if (tracked.length) {
			const words = readReferenceDraft(before).text
			const next = readReferenceDraft(value).text
			// A paste that became a chip stands behind the words; it is found again where it now is.
			const { inWords, behind } = splitAtBlocks(tracked, before, words)
			tracked = trackEdit(
				inWords,
				words,
				next,
				// A whole new text has no place where it began to differ.
				typeof edit === 'object' && edit !== REPLACED && !edit.unplaced ? edit.start : undefined,
			)
			const found = behind.flatMap((range) => {
				const start = value.indexOf(range.text, next.length)
				return start < 0 ? [] : [{ ...range, start, end: start + range.text.length }]
			})
			tracked = [...tracked, ...found].sort((a, b) => a.start - b.start)
		}
		if (pending?.owner === target) tracked = addPaste(tracked, value, pending.start, pending.text)
		if (tracked.length) pasteRanges.current.set(target, tracked)
		else pasteRanges.current.delete(target)
		if (dictation.current?.box === target)
			dictation.current.take.follow(
				readReferenceDraft(value).text,
				typeof edit === 'object' && edit !== REPLACED && !edit.unplaced ? edit.start : undefined,
			)
		draftEditRevisions.current.set(target, (draftEditRevisions.current.get(target) ?? 0) + 1)
		draftsRef.current[target] = value
		setDrafts((all) => ({ ...all, [target]: value }))
		if (!save) return
		if (target === restoreBox) writtenAhead.current = target
		if (target === draftOwner && !sessionId && value) readyChat()
		void api.saveDraft(target, value).catch((failure) => showError(failure, 'save your draft'))
	}
	/** A change of the box on screen, whoever has its words. */
	const changeBox = (value: string, edit?: DraftEdit) => {
		if (!aheadKey) changeDraft(draftOwner, value, edit)
		else if (!typedAhead.late(aheadKey, value, edit)) changeDraft(aheadKey, value, edit, false)
	}
	/** What was pasted into one box goes along where its words go into `box`, the other's new words. */
	const movePasted = (from: string, to: string, box: string) => {
		const part = (owner: string) => {
			const draft = draftsRef.current[owner] ?? ''
			const ranges = pasteRanges.current.get(owner) ?? []
			return { draft, words: readReferenceDraft(draft).text, ranges }
		}
		const joined = joinRanges(part(to), part(from), box, readReferenceDraft(box).text)
		if (joined.length) pasteRanges.current.set(to, joined)
		else pasteRanges.current.delete(to)
		pasteRanges.current.delete(from)
	}
	// The draft a search of earlier messages shows other words over, while it does.
	const [searchedDraft, setSearchedDraft] = useState<string>()
	/**
	 * Holds a draft while earlier messages are searched. What shows meanwhile is on the screen only:
	 * it is not saved, and whatever else writes the draft (a quote, a message put back) writes onto
	 * the person's own words.
	 */
	const holdDraft = (target: string): HeldDraft => {
		const show = (words: string) => setDrafts((all) => ({ ...all, [target]: words }))
		setSearchedDraft(target)
		return {
			show,
			end: (words) => {
				setSearchedDraft(undefined)
				// Another road wrote the draft: it shows that already.
				if (words === null) return
				show(draftsRef.current[target] ?? '')
				if (words !== undefined) changeDraft(target, words, REPLACED)
			},
		}
	}
	dictationRef.current = {
		begin: (place) => {
			// Where typed words are held apart for what is opening, dictated ones are held with them, and
			// the take listens under the pane's name, which is still its own once that has opened.
			const ahead = typedAhead.shownIn(place)
			const owner = ahead ? paneOwner : place
			const box = ahead ?? place
			const { text } = readReferenceDraft(draftsRef.current[box] ?? '')
			dictation.current = { owner, box, take: new DictationTake(text) }
			if (box === boxOwner) input.current?.focus()
			return owner
		},
		write: (owner, words) => {
			const running = dictation.current
			if (running?.owner !== owner) return
			const at = running.box
			const { text, references } = readReferenceDraft(draftsRef.current[at] ?? '')
			// The box on screen says where the caret is, once it shows what was written last.
			const box = at === boxOwner && input.current?.value === text ? input.current : null
			const start = box ? box.selectionStart : (running.caret ?? text.length)
			const written = running.take.write(text, start, box ? box.selectionEnd : start, words)
			const next = formatReferenceDraft(written.text, references)
			if (next.length > DRAFT_LIMIT) {
				dictation.current = undefined
				voice.toggle()
				notify('The box is too full for this message. Make room, then try again.', {
					tone: 'warning',
				})
				return
			}
			running.caret = written.caret
			if (at === boxOwner) dictationCaret.current = written.caret
			changeDraft(at, next, { kind: 'other', start }, !at.startsWith(AHEAD_BOX))
		},
		tidy: (owner, words) => {
			const running = dictation.current
			if (running?.owner !== owner) return
			const at = running.box
			const { text, references } = readReferenceDraft(draftsRef.current[at] ?? '')
			const written = running.take.replace(text, words)
			if (!written) return
			const next = formatReferenceDraft(written.text, references)
			// Words that no longer fit stay as they were said, which did.
			if (next.length > DRAFT_LIMIT) return
			running.caret = written.caret
			if (at === boxOwner) dictationCaret.current = written.caret
			changeDraft(at, next, { kind: 'other', start: written.start }, !at.startsWith(AHEAD_BOX))
		},
		remove: (owner) => {
			const running = dictation.current
			dictation.current = undefined
			if (running?.owner !== owner) return
			const at = running.box
			const { text, references } = readReferenceDraft(draftsRef.current[at] ?? '')
			const cleared = running.take.remove(text)
			if (cleared.caret === undefined) return
			if (at === boxOwner) dictationCaret.current = cleared.caret
			changeDraft(
				at,
				formatReferenceDraft(cleared.text, references),
				{ kind: 'removed', start: cleared.caret },
				!at.startsWith(AHEAD_BOX),
			)
		},
	}
	/** What an add found that is not a copy: files are named in the draft, outside folders said. */
	const takeFound = async (owner: string, adding: Promise<FoundFiles>) => {
		const { live, outsideFolders } = await adding
		if (live.length) {
			const { text, references } = readReferenceDraft(draftsRef.current[owner] ?? '')
			const named = new Set(references.filter((item) => item.live).map((item) => item.path))
			changeDraft(
				owner,
				formatReferenceDraft(text, [
					...references,
					...live
						.filter((item) => !named.has(item.path))
						.map((item) => liveReference(item.path, item.folder ? 'folder' : 'file')),
				]),
			)
			// A press waiting for these files still waits for the words with them named.
			const pressed = heldPressRef.current
			if (pressed?.owner === owner) keepPress({ ...pressed, words: draftsRef.current[owner] ?? '' })
		}
		if (!outsideFolders.length) return
		endPress(owner)
		const owned = project && !project.isChat && !project.palId ? project.id : undefined
		notify(
			outsideText(outsideFolders, Boolean(owned)),
			owned
				? {
						action: {
							label: 'Project settings',
							onClick: () => openProjectSettings(owned, 'environment'),
						},
					}
				: {},
		)
	}
	/** Files dropped before the box could take them: an Enter pressed after the drop is for them too. */
	const addWaited = async (owner: string, files: File[]) => {
		const press = heldPressRef.current
		if (press?.owner !== owner) return takeFound(owner, attached.add(files))
		keepPress({ ...press, adding: true })
		// Told apart from files the box had before and did not show at Enter.
		if (!attached.loaded) await attached.reload(owner)
		const before = new Set(attached.get(owner).map((file) => file.id))
		await takeFound(owner, attached.add(files))
		const now = heldPressRef.current
		if (now?.owner !== owner || !now.adding) return
		const added = attached.get(owner).flatMap(({ id }) => (before.has(id) ? [] : [id]))
		const known = now.files?.split(',').filter(Boolean)
		keepPress({ ...now, adding: false, files: known && [...known, ...added].sort().join() })
	}
	/** The person wants a copy after all: the copy takes the place of the name in the draft. */
	const attachCopy = async (owner: string, path: string) => {
		await attached.copy(path)
		const before = draftsRef.current[owner] ?? ''
		const { text, references } = readReferenceDraft(before)
		const without = formatReferenceDraft(
			text,
			references.filter((item) => !(item.live && item.path === path)),
		)
		changeDraft(owner, without)
		const pressed = heldPressRef.current
		if (pressed?.owner === owner && pressed.words === before)
			keepPress({ ...pressed, words: without })
	}
	// Which waiting message is open for editing in the conversation. It is only what the person is doing
	// right now, like an open dialog: it is not kept, and it is not part of the conversation.
	const [pendingEditing, setPendingEditing] = useState<{ sessionId: string; id: string } | null>(
		null,
	)
	// Counted, so an editor that is drawn anew in one pass keeps its hold.
	const editorsOpen = useRef(new Map<string, number>())
	// What was typed into such an editor outlives it, so switching away and back loses nothing.
	const pendingDrafts = useRef(new Map<string, PendingDraft>())
	// A conversation that moved away takes its editor with it, also while another page hides this one.
	useEffect(() => {
		setPendingEditing((open) => (open && !group.tabs.includes(open.sessionId) ? null : open))
	}, [group.tabs])
	const pendingActions: PendingActions = {
		canSendNow: Boolean(api.sendNow),
		disabled: loading || restoringTabs || frozen,
		onSendNow: (id) => void atBox(() => api.sendNow?.(sessionId, id) ?? Promise.resolve()),
		onSave: async (id, text, command) => {
			let kept = false
			await atBox(async () => {
				const row = threadsRef.current[sessionId]?.queuedItems.find((item) => item.id === id)
				await api.updateQueued?.(sessionId, id, text, command)
				kept = true
				pendingDrafts.current.delete(`${sessionId} ${id}`)
				const head = commandHead(text)
				if (row?.command && head && (!command || head !== commandHead(row.prompt)))
					notify(`“${head}” will be sent as text. To run it, send it from the message box.`)
			})
			return kept
		},
		onRemove: (id) => void atBox(() => api.removeQueued(sessionId, id)),
		draftOf: (id) => pendingDrafts.current.get(`${sessionId} ${id}`),
		onDraft: (id, draft) => {
			if (draft) pendingDrafts.current.set(`${sessionId} ${id}`, draft)
			else pendingDrafts.current.delete(`${sessionId} ${id}`)
		},
		...(sessionId && api.holdQueued
			? {
					onHold: (id: string, open: boolean, unsaved?: boolean) => {
						const key = `${sessionId} ${id}`
						const count = (editorsOpen.current.get(key) ?? 0) + (open ? 1 : -1)
						if (count > 0) editorsOpen.current.set(key, count)
						else editorsOpen.current.delete(key)
						if (count === (open ? 1 : 0))
							void api.holdQueued?.(sessionId, id, open, unsaved).catch(() => undefined)
					},
				}
			: {}),
		...(sessionId && api.resumeQueued
			? { onResume: () => void atBox(() => api.resumeQueued?.(sessionId) ?? Promise.resolve()) }
			: {}),
		onRecover: (id) => void atBox(() => editQueued(id)),
		...(sessionId && api.runInBackground
			? {
					onRunInBackground: (row) =>
						void atBox(
							// One already in the reply is read as soon as the command is out of the way. A
							// waiting one is named, so the app's main process hands it over unless a Stop came.
							() =>
								api.runInBackground?.(sessionId, row.kind === 'queued' ? row.id : undefined) ??
								Promise.resolve(),
						),
				}
			: {}),
		...(sessionId ? { onSendAgain: (id: string) => void atBox(() => sendAgain(id)) } : {}),
		onPutBack: (id) => putBack(id),
		...(sessionId && api.moveQueued
			? {
					onMove: (id: string, before: string | null) =>
						atBox(() => api.moveQueued?.(sessionId, id, before) ?? Promise.resolve()),
				}
			: {}),
		...(sessionId
			? {
					onClearAll: (ids: string[]) =>
						atBox(async () => {
							// One that started or left meanwhile is gone already; the rest still go.
							const failed = (
								await Promise.allSettled(ids.map((id) => api.removeQueued(sessionId, id)))
							).find((result) => result.status === 'rejected')
							const left = threadsRef.current[sessionId]?.queuedItems ?? []
							if (failed && ids.some((id) => left.some((item) => item.id === id)))
								throw failed.reason
						}),
				}
			: {}),
	}
	const onPendingEditingChange = (id: string | null) =>
		setPendingEditing(id === null ? null : { sessionId, id })
	// biome-ignore lint/correctness/useExhaustiveDependencies: `joinInBox` is a fresh closure each render.
	const editQueued = useCallback(
		async (itemId?: string) => {
			const target = sessionId
			if (loading || restoringTabs || !target || editingQueue.current.has(target)) return
			if ((draftsRef.current[target] ?? '').length > 0 || attached.get(target).length > 0)
				throw new Error('Send or clear your current draft before editing a queued message.')
			editingQueue.current.add(target)
			setQueueEditing((all) => ({ ...all, [target]: true }))
			try {
				const items = threadsRef.current[target]?.queuedItems ?? []
				const item = itemId ? items.find((item) => item.id === itemId) : items.at(-1)
				const message = await api.takeQueued(target, itemId)
				if (message !== null) {
					// An Enter that waits was pressed before these words and files were in the box.
					endPress(target)
					// What was typed while it was on its way stays, after the words that came back.
					const typed = draftsRef.current[target] ?? ''
					if (typed.trim() && typed !== message) joinInBox(target, typed, message)
					else {
						showInBox(target, message)
						// A letter typed and erased again was saved over them.
						void api.saveDraft(target, draftsRef.current[target] ?? '').catch(() => undefined)
					}
					// A waiting command is still the line the person submitted, so it still runs.
					if (item?.command && item.prompt === message)
						commandDrafts.current.set(target, { draft: message })
					await attached.reload(target)
					if (item)
						await savedSettings.save(target, {
							...savedSettings.get(target),
							options: {
								effort: item.effort,
								// A parked message does not bring back the mode it was written under.
								permissionMode:
									item.paused || item.uncertain
										? savedSettings.get(target).options?.permissionMode
										: (item.permissionMode ?? (palHere ? 'auto' : 'prompt')),
							},
						})
				}
			} finally {
				editingQueue.current.delete(target)
				setQueueEditing((all) => ({ ...all, [target]: false }))
				if (activeSession.current === target) input.current?.focus()
			}
		},
		[
			sessionId,
			loading,
			restoringTabs,
			attached.reload,
			attached.get,
			savedSettings.get,
			savedSettings.save,
			api,
			palHere,
			showInBox,
			endPress,
		],
	)
	const chosenProviderLabel = activeProviders.available.find(
		(item) => item.id === choice.provider,
	)?.label
	// What a stopped reply says: plain words with a next step; the runtime's own text sits behind Details.
	const replyError =
		thread.error ??
		(thread.stopReason === 'error'
			? (thread.turns[thread.turn]?.error ?? unfinishedReply)
			: undefined)
	// Retry runs on the model selected now. When that is not the one that stopped, say which.
	const selectedModelId =
		choice.model ||
		activeProviders.available.find((item) => item.id === choice.provider)?.defaultModel ||
		''
	const failedTurn = thread.turns[thread.turn]
	// The engine's typed cause belongs to the turn's own sentence, not to another one shown here.
	const turnFailure =
		replyError !== undefined && failedTurn?.error === replyError ? failedTurn.failure : undefined
	const failedProvider = activeProviders.available.find(
		(item) => item.id === (turnFailure?.providerId ?? choice.provider),
	)
	const failedAt = failedTurn?.endedAt ?? failedTurn?.endedTime?.at
	// The model that was chosen when this stop was first seen, so a later switch is known.
	const failedRoutes = useRef(new Map<string, string>())
	const chosenRoute = `${choice.provider ?? ''}\n${selectedModelId}`
	const failureSeen = `${sessionId}\n${thread.turn}\n${failedAt ?? ''}`
	if (replyError !== undefined && choice.provider && !failedRoutes.current.has(failureSeen)) {
		const original = thread.retry?.original
		failedRoutes.current.set(
			failureSeen,
			original ? `${original.provider}\n${original.model}` : chosenRoute,
		)
	}
	const failedRoute = failedRoutes.current.get(failureSeen)
	// And the way it signed in when it was first seen: a key removed since does not rewrite the failure.
	const failedVias = useRef(new Map<string, NonNullable<typeof failedProvider>['via']>())
	if (
		replyError !== undefined &&
		failedTurn?.endedAt !== undefined &&
		failedProvider?.via &&
		!failedVias.current.has(failureSeen)
	)
		failedVias.current.set(failureSeen, failedProvider.via)
	const spentWindows = limitsView?.providers
		.find((item) => item.provider === turnFailure?.providerId)
		?.windows?.filter((window) => window.rejected || window.usedFraction >= 1)
		.flatMap((window) => (window.resetsAt ? [window.resetsAt] : []))
	// The last message never reached the engine: there is no saved turn to repeat, so the card says
	// so and offers nothing but the message's own Send again.
	const lastUnsent =
		thread.stopReason === 'error' &&
		[...thread.messages].reverse().find((item) => item.role === 'user')?.unsent === true
	const replyFailures = combineStopped(
		replyError
			? describeFailure(replyError, failedProvider?.label, {
					failure: turnFailure,
					at: failedAt,
					...(spentWindows?.length ? { resetsAt: Math.max(...spentWindows) } : {}),
					// How the request signed in is not recorded: only a failure seen as it happened is
					// read with the way Namzu signed in then.
					via: failedTurn?.endedAt !== undefined ? failedVias.current.get(failureSeen) : undefined,
					switched:
						(failedRoute !== undefined && failedRoute !== chosenRoute) ||
						(turnFailure?.providerId !== undefined && turnFailure.providerId !== choice.provider),
				})
			: undefined,
		thread.retryNotice ? describeBlockedRetry(thread.retryNotice) : undefined,
	).map((failure) => (lastUnsent ? withoutSavedClaim(failure) : failure))
	const retryModel =
		thread.retry?.original &&
		selectedModelId &&
		(thread.retry.original.provider !== choice.provider ||
			thread.retry.original.model !== selectedModelId)
			? selectedModelId
			: undefined
	// The stop row below the transcript draws whenever it has a failure to say or a retry to offer, and
	// carries the time the reply stopped; the reply's own turn then draws no second clock above it.
	const stopShownBelow = replyFailures.length > 0 || Boolean(api.retryTurn && thread.retry)
	const retrySavedMessage =
		thread.stopReason === 'error' &&
		replyFailures.some((failure) => failure.actions.includes('try-again')) &&
		!lastUnsent &&
		!thread.retry &&
		!thread.retryNotice
	const retryUnavailable =
		!sessionId || project?.status !== 'ready' || frozen
			? 'Reopen this conversation to try again.'
			: thread.running || loading || restoringTabs
				? 'Wait for this conversation’s active work to finish.'
				: !api.retryLastTurn
					? 'Update Namzu to try this saved message again.'
					: thread.retryLastTurnUnavailable
	// The provider sign-in Namzu keeps expired or is missing: the error card signs in on the spot and tries
	// the failed reply again. An external engine keeps its own sign-in advice instead.
	const failureText = savedSettings.error || rawError || project?.error || error
	// Which account the card is about: the one the engine's sentence names, or, when a model is
	// chosen and nothing is set up for it, the account that model needs.
	const signInAccount: FailedAccount | undefined =
		signInFailure(failureText)?.account ??
		(namedFailure(failureText) === 'provider-not-configured' && choice.provider === 'anthropic'
			? { provider: 'anthropic', label: 'Claude' }
			: undefined)
	const accountSignInFailed =
		!externalHarness &&
		!project?.lost &&
		!restoringTabs &&
		project?.status !== 'error' &&
		signInAccount !== undefined
	const [stillSignedOut, setStillSignedOut] = useState<string>()
	const [modelMenuRequest, setModelMenuRequest] = useState(0)
	const [composerKeyPress, setComposerKeyPress] = useState<ComposerKeyPress>()
	const [wslHint, setWslHint] = useState<string>()
	// biome-ignore lint/correctness/useExhaustiveDependencies: the card showing is the whole input.
	useEffect(() => {
		if (!accountSignInFailed || signInAccount?.provider !== 'anthropic') {
			setWslHint(undefined)
			return
		}
		if (!api.providerConnections) return
		let live = true
		void api
			.providerConnections()
			.then((rows) => {
				const row = rows.find((item) => item.id === 'anthropic')
				if (live) setWslHint(row ? wslStoppedHint(row) : undefined)
			})
			.catch(() => {})
		return () => {
			live = false
		}
	}, [accountSignInFailed])
	/** A paused reply goes on under what the composer says now, not what it first ran under. */
	const resumeCheckpoint = async (checkpoint: { turnId: string; checkpointId: string }) => {
		await api.retryTurn?.(sessionId, checkpoint.turnId, checkpoint.checkpointId, {
			permissionMode: settings.permissionMode,
		})
	}
	/** Tries the paused reply again, on the model chosen now, applied the way a send applies it. */
	const retryCheckpoint = async () => {
		const retry = thread.retry
		if (!retry) return
		if (choice.provider) await applyRoute(sessionId, { ...choice }, autoRouting.active)
		await resumeCheckpoint(retry)
	}
	const retryFailedReply = async () => {
		if (api.retryTurn && thread.retry) {
			await retryCheckpoint()
		} else if (retrySavedMessage && !retryUnavailable) {
			if (choice.provider) await applyRoute(sessionId, choice, autoRouting.active)
			await api.retryLastTurn?.(sessionId)
		}
	}
	// Whether the account sign-in is there now, asked of a fresh look at the computer's sign-ins (never of a
	// list kept from before), so Retry can say honestly that nothing changed.
	const signedInNow = async (view: ProviderView | undefined) => {
		if (api.providerConnections) {
			const rows = await api.providerConnections().catch(() => undefined)
			const row = rows?.find((item) => item.id === signInAccount?.provider)
			if (row) return row.state === 'connected'
		}
		return Boolean(view?.available.some((item) => item.id === signInAccount?.provider))
	}
	const accountRetry = () => {
		// `act` clears the shown error before it runs; a re-read that changed nothing puts it back.
		const shown = error
		void act(async () => {
			const view = await retryConversationSetup()
			if (!view) {
				setError(shown)
				return
			}
			if (await signedInNow(view)) {
				setStillSignedOut(undefined)
				await retryFailedReply()
			} else {
				setStillSignedOut(failureText)
				setError(shown)
			}
		})
	}
	const accountCard =
		accountSignInFailed &&
		signInAccount &&
		api.startProviderSignIn &&
		api.providerSignInStatus &&
		api.cancelProviderSignIn &&
		api.completeProviderSignIn
			? {
					api: {
						startProviderSignIn: api.startProviderSignIn,
						providerSignInStatus: api.providerSignInStatus,
						cancelProviderSignIn: api.cancelProviderSignIn,
						completeProviderSignIn: api.completeProviderSignIn,
					},
					account: signInAccount,
					onSignedIn: () =>
						act(async () => {
							await retryConversationSetup()
							setStillSignedOut(undefined)
							setError('')
							await retryFailedReply()
						}),
					onUseAnotherModel: () => setModelMenuRequest((count) => count + 1),
					stillSignedOut: stillSignedOut === failureText,
					wslHint,
				}
			: undefined
	const stopTime = turnEndTime(thread, thread.turn) ?? thread.messages.at(-1)?.time
	const promptForkInput = conversation ? conversationActionInput(conversation) : undefined
	const promptForkReason =
		promptForkInput &&
		(forkBlockedReason(promptForkInput) ??
			(promptForkInput.permissions ? 'Answer the pending approval first.' : undefined) ??
			(promptForkInput.queued ? 'Clear the queued messages first.' : undefined))
	const canForkHere =
		conversation &&
		promptForkInput?.can.fork &&
		!promptForkInput.isPal &&
		(!conversation.harness || conversation.harness === 'namzu')
	// Only the last message can be edited: replacing an earlier one would take later ones with it.
	const lastPrompt = thread.messages
		.filter((message) => message.role === 'user' && !message.unsent && !message.hidden)
		.at(-1)
	const editingHere = sessionId ? editing[sessionId] : undefined
	const inPlace = restoreSupport?.owner === sessionId && restoreSupport.inPlace === true
	// biome-ignore lint/correctness/useExhaustiveDependencies: only what the conversation holds decides.
	useEffect(() => {
		if (!awaited || !sessionId || historyPending || !threads[sessionId]) return
		const outcome = rewindOutcome(awaited, thread)
		if (outcome === 'holds') return
		if (outcome === 'refused') {
			setPendingRewind(sessionId, { ...awaited, sentId: undefined })
			return
		}
		setPendingRewind(sessionId, undefined)
		if (outcome === 'changed')
			notify('Your rewind was undone because the conversation changed. Sending now won’t rewind.', {
				tone: 'warning',
			})
		// The pages above held what the rewind takes out.
		else if (awaited.before.earlier !== undefined) earlier.cut(sessionId, awaited.before.messageId)
	}, [awaited, thread, sessionId, historyPending])
	/** Takes back a rewind not sent: the box returns to what it was, if nobody has typed in it since. */
	const cancelRewind = async (owner: string) => {
		const waiting = pendingRewind(owner)
		if (!waiting || waiting.sentId) return
		setPendingRewind(owner, undefined)
		if ((draftsRef.current[owner] ?? '') !== waiting.draftWritten) return
		changeDraft(owner, waiting.draftBefore, REPLACED)
		markCommand(viewState, owner, waiting.commandBefore === true)
		for (const id of waiting.added) await api.removeAttachment(owner, id)
		await attached.reload(owner)
	}
	/** Puts the message in the box; the conversation is rewound to before it when that is sent. */
	const rewindTo = async (before: ForkPrompt) => {
		const owner = sessionId
		if (!owner || !api.prepareRewind) return
		await cancelRewind(owner)
		const prepared = await api.prepareRewind(owner, before)
		if (prepared.pasted?.length)
			pasteRanges.current.set(
				owner,
				prepared.pasted.map((range) => ({
					...range,
					text: prepared.words.slice(range.start, range.end),
				})),
			)
		// The box as it is now, not as main last read it: what was typed while it answered stays.
		const held = draftsRef.current[owner] ?? prepared.before
		const commandBefore = holdsCommand(viewState, owner)
		const merged = boxWith(held, prepared.words, 'ahead')
		// Drawn at once, so that no key is taken by the box as it was.
		flushSync(() => putInBox(owner, merged))
		const written = merged.words
		if (written !== prepared.draft)
			void api.saveDraft(owner, written).catch((failure) => showError(failure, 'save your draft'))
		attached.given(owner, prepared.attachments)
		setPendingRewind(owner, {
			before,
			standing: standingMessages(threadsRef.current[owner] ?? emptyThread()),
			shortenings: shortenings(threadsRef.current[owner] ?? emptyThread()),
			draftBefore: held,
			...(commandBefore ? { commandBefore: true as const } : {}),
			draftWritten: written,
			added: prepared.added,
		})
		missingFiles(prepared.missing, 'Attach it again if you still need it.')
		if (activeSession.current === owner) requestAnimationFrame(() => input.current?.focus())
	}
	const [switchingRewind, setSwitchingRewind] = useState<string>()
	const rewindControls =
		canForkHere && inPlace && api.switchRewind
			? {
					...(thread.running
						? { reason: 'Wait for the reply to finish.' }
						: thread.queued.length
							? { reason: 'Clear the queued messages first.' }
							: readyToRestore
								? {}
								: { reason: 'Not available right now.' }),
					...(switchingRewind ? { busy: switchingRewind } : {}),
					...(awaited?.filesRestored ? { filesRestored: true } : {}),
					onSwitch: (rewind: { rewindId: string; restoresSeq: number }) => {
						const owner = sessionId
						if (!owner) return
						setSwitchingRewind(rewind.rewindId)
						void act(async () => {
							try {
								await api.switchRewind?.(owner, rewind)
							} finally {
								setSwitchingRewind(undefined)
							}
							if (activeSession.current === owner) input.current?.focus()
						})
					},
					onCancel: () => {
						const owner = sessionId
						if (!owner) return
						void act(() => cancelRewind(owner))
						input.current?.focus()
					},
				}
			: null
	// The edit ends by itself once another message is the last one.
	const editActive =
		editingHere && editingHere.messageId === lastPrompt?.messageId ? editingHere : undefined
	// Where a message cannot be replaced, Edit puts it back in the message box instead, which never
	// writes over a draft the person has typed.
	const replaceable = restoreSupport?.owner === sessionId && restoreSupport.replace
	const promptEditReason = thread.running
		? 'Editing is unavailable while Namzu is working.'
		: !thread.retryClosable && (thread.retry || thread.retryNotice || thread.reason === 'paused')
			? 'The last reply stopped early. Try it again or continue without it first.'
			: editActive
				? 'You are already editing this message.'
				: !replaceable && draft.trim() && draft !== lastPrompt?.text
					? 'Send or clear the message box first.'
					: undefined
	const stopEditing = (owner: string) => {
		dropKeptEdit(owner)
		setEditing(({ [owner]: _ended, ...rest }) => rest)
	}
	/**
	 * The words of an edit that leaves its editor go to the message box, ahead of what is in it.
	 * False where the box cannot take them.
	 */
	const wordsToBox = (
		owner: string,
		words: string,
		edit: Pick<EditingMessage, 'pasted' | 'references'>,
	) => {
		const composed = formatReferenceDraft(words, edit.references)
		const since = draftsRef.current[owner] ?? ''
		const back = since.trim() ? joinComposed(composed, since) : composed
		if (back.length > DRAFT_LIMIT) return false
		changeDraft(owner, back)
		// A box may take no words just now.
		if (draftsRef.current[owner] !== back) return false
		markCommand(viewState, owner, false)
		if (back === composed) pasteRanges.current.set(owner, [...edit.pasted])
		return true
	}
	/** Said of edited words put in the box; the earlier message is named only while it is there. */
	const sayWordsMoved = (owner: string, messageId: string) =>
		notify(
			threadsRef.current[owner]?.messages.some((message) => message.messageId === messageId)
				? 'Sending this adds a new message. The earlier one stays.'
				: 'Sending this adds a new message.',
		)
	// Another message went out while one was being edited: the words changed there are not lost, they
	// go to the message box, ahead of what is in it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only the edits and what the conversations hold decide.
	useEffect(() => {
		for (const [owner, edit] of Object.entries(editing)) {
			const held = threads[owner]
			if (!held || (owner === sessionId && historyPending)) continue
			const replacedBy = (id: string) => sentMessages.get(id)?.replaces
			if (refusedTry(edit, held.messages, replacedBy)) {
				changeEdit(owner, { sent: undefined, refused: true })
				continue
			}
			const left = leftEdit(edit, held.messages, replacedBy)
			if (!left) continue
			if (left.words.trim()) {
				// A box that takes no words now is asked again when something moves.
				if (!wordsToBox(owner, left.words, edit)) continue
				if (owner === sessionId) sayWordsMoved(owner, edit.messageId)
			}
			stopEditing(owner)
		}
	}, [editing, threads, sessionId, historyPending])
	useEffect(() => {
		for (const [owner, edit] of Object.entries(editing)) keepEdit(owner, edit)
	}, [editing])
	// An edit the app was closed on comes back: in its editor while its message is still the last
	// one, else its words go to the box.
	const restoringEdits = useRef(new Set<string>())
	const historyRefreshing = historyDisplay?.sessionId === sessionId && !!historyDisplay.refreshing
	// biome-ignore lint/correctness/useExhaustiveDependencies: what the conversation holds decides.
	useEffect(() => {
		const owner = sessionId
		if (!owner || editing[owner] || restoringEdits.current.has(owner)) return
		if (!threads[owner]?.messages.length || historyPending || historyRefreshing) return
		if (thread.running || restoreSupport?.owner !== owner) return
		const kept = keptEdit(owner)
		if (!kept) return
		if (keptEditWaits(kept, thread.queued)) {
			dropKeptEdit(owner)
			return
		}
		const last = lastPrompt
		restoringEdits.current.add(owner)
		const restore = async () => {
			const messageId = last?.messageId
			const read =
				messageId && replaceable && api.editLastMessage
					? await api
							.reopenLastMessage?.(owner, messageId, { inPlace: true })
							.catch(() => undefined)
					: undefined
			const words = read?.replaces
				? readReferenceDraft(read.text).text
				: last
					? readReferenceDraft(last.text).text
					: undefined
			const place = keptEditPlace(kept, words)
			if (place === 'editor' && messageId && read?.replaces) {
				setEditing((all) =>
					all[owner]
						? all
						: {
								...all,
								[owner]: {
									...kept,
									messageId,
									files: read.attachments,
									...(read.missing?.length ? { missing: read.missing } : {}),
									restored: true,
								},
							},
				)
			} else if (place !== 'sent') {
				await boxWords(owner)
				// A box that takes no words now is asked again when something moves.
				if (!wordsToBox(owner, kept.value, kept)) return
				dropKeptEdit(owner)
				if (activeSession.current === owner && messageId) sayWordsMoved(owner, messageId)
			} else dropKeptEdit(owner)
		}
		void restore()
			.catch((failure) => showError(failure, 'restore your edit'))
			.finally(() => restoringEdits.current.delete(owner))
	}, [sessionId, threads, historyPending, historyRefreshing, restoreSupport, editing])
	const changeEdit = (owner: string, change: Partial<EditingMessage>) =>
		setEditing((all) =>
			all[owner] ? { ...all, [owner]: { ...all[owner], ...change } as EditingMessage } : all,
		)
	const missingFiles = (missing: readonly string[] | undefined, then: string) => {
		if (missing?.length)
			notify(`Couldn’t bring back ${missing.join(', ')}. ${then}`, { tone: 'warning' })
	}
	const editMessage = async (message: ChatMessage) => {
		const owner = sessionId
		const { messageId } = message
		const reopen = api.reopenLastMessage
		if (!owner) return
		// A copied message has no id of its own yet, so only its words can come back.
		if (!reopen || !messageId) {
			putMessageBack(message.text)
			return
		}
		if (api.editLastMessage) {
			const read = await reopen(owner, messageId, { inPlace: true })
			if (read.replaces) {
				// The files and passages named after the words stay as they are; only the words are edited.
				const { text: words, references } = readReferenceDraft(read.text)
				setEditing((all) => ({
					...all,
					[owner]: {
						messageId,
						original: words,
						value: words,
						references,
						pasted: (read.pasted ?? message.pasted ?? [])
							.filter((range) => range.end <= words.length)
							.map((range) => ({
								start: range.start,
								end: range.end,
								text: words.slice(range.start, range.end),
							})),
						files: read.attachments,
						...(read.missing?.length ? { missing: read.missing } : {}),
					},
				}))
				return
			}
		}
		const back = await reopen(owner, messageId)
		if (back.pasted?.length)
			pasteRanges.current.set(
				owner,
				back.pasted.map((range) => ({ ...range, text: back.text.slice(range.start, range.end) })),
			)
		else pasteRanges.current.delete(owner)
		showInBox(owner, back.text)
		await attached.reload(owner)
		notify('Sending this adds a new message. The earlier one stays.')
		missingFiles(back.missing, 'Attach it again if you still need it.')
		if (activeSession.current === owner) requestAnimationFrame(() => input.current?.focus())
	}
	// Cancelling leaves the message as it was, and the message box too unless the edit was refused:
	// then it is left to be sent as a new message, so its changed words go to the box.
	const cancelEdit = () => {
		if (!editActive || editActive.sending || !sessionId) return
		const { value, original, references } = editActive
		if (
			(editActive.refused || refusedEdits.length > 0) &&
			value !== original &&
			value.trim() &&
			// Words too long to be a message have nowhere to go.
			formatReferenceDraft(value, references).length <= DRAFT_LIMIT &&
			// A full box keeps them in the editor.
			!wordsToBox(sessionId, value, editActive)
		)
			return
		// A copy that did not go leaves with the edit that made it.
		for (const id of refusedEdits) droppedEdits.current.add(id)
		stopEditing(sessionId)
		requestAnimationFrame(() => input.current?.focus())
	}
	/** Sends the changed message in the place of the one being edited. */
	const saveEdit = () => {
		const edit = editActive
		const owner = sessionId
		const message = lastPrompt
		if (!edit || edit.sending || !owner || !message) return
		const refused = thread.running ? 'Wait for the reply to finish.' : sendRefusal()
		if (refused) {
			notify(refused, { tone: 'warning' })
			return
		}
		const words = (value: string) => value.split(/\s/, 1)[0]
		void act(async () => {
			changeEdit(owner, { sending: true, sent: edit.value, refused: false })
			try {
				const went = await retryReply(formatReferenceDraft(edit.value, edit.references), {
					// The command it ran may run again; another one typed here is only words.
					command: message.command && words(edit.value) === words(edit.original),
					pasted: confirmedRanges(edit.pasted, edit.value),
					again: true,
					replaces: edit.messageId,
					files: edit.files,
				})
				// Stopped, or not sent at all: nothing was put in the message's place.
				if (!went) changeEdit(owner, { sent: undefined })
			} catch (failure) {
				changeEdit(owner, { sent: undefined, refused: true })
				throw failure
			} finally {
				// The editor is kept until the new message stands in this one's place, so a send that
				// is stopped or refused leaves the words where they were written.
				changeEdit(owner, { sending: false })
			}
		})
	}
	// Send again, in words at the end of the bubble's own "Not sent" row. A message that carried
	// files cannot be sent again from here, so it offers nothing.
	const renderUnsentAction = (message: ChatMessage) => {
		if (message.attachments?.length) return null
		// Offered only while it can be sent: nothing running, no stopped reply to settle first.
		if (
			thread.running ||
			loading ||
			restoringTabs ||
			frozen ||
			!project?.trusted ||
			project.status !== 'ready' ||
			(!thread.retryClosable &&
				(thread.retry || thread.retryNotice || thread.reason === 'paused')) ||
			sendRefusal() !== undefined
		)
			return null
		return (
			<InlineButton
				className="unsent-retry"
				title="Sends this message again."
				onClick={() =>
					void act(() =>
						retryReply(message.text, {
							command: message.command,
							pasted: pastedWithin(message),
							again: true,
							// An edit that did not go still takes the place of the message it was made from.
							replaces:
								message.messageId &&
								sentMessages.get(message.messageId)?.replaces === lastPrompt?.messageId
									? lastPrompt?.messageId
									: undefined,
						}),
					)
				}
			>
				Send again
			</InlineButton>
		)
	}
	// A message stopped before anything answered it offers the edit in words beside that stop, so its
	// row's pencil stands down meanwhile.
	const stoppedMessage = stoppedPrompt(sentThread, conversation?.closedWhileRunning === true)
	const renderStoppedEdit = canForkHere
		? (message: ChatMessage) =>
				message === lastPrompt ? (
					<StoppedEditLink
						reason={promptEditReason}
						onEdit={() => void act(() => editMessage(message))}
					/>
				) : null
		: undefined
	// Copy is under every message of the person's; editing, branching and going back only where this
	// conversation can be branched.
	// An archived conversation can only be read, so its messages offer Copy and nothing else.
	const copyPreviewed = (message: ChatMessage) => (
		<WholeTextContext.Provider value={api.wholeMessage ? previewEarlier.readWhole : null}>
			<PromptCopy text={message.text} cut={message.clipped ? message.messageId : undefined} />
		</WholeTextContext.Provider>
	)
	// The same actions on every loaded message; an earlier page's names its page to the host.
	const promptActions = (part: LoadedPart, message: ChatMessage, userOrdinal: number) => {
		const { messageId } = message
		// On an earlier page an action that could not work is left out, not shown off.
		const reachable = !message.shortened && (part.earlier === undefined || messageId !== undefined)
		return (
			<Fragment key={`${userOrdinal}:${messageId}`}>
				{canForkHere && message === lastPrompt && message !== stoppedMessage && (
					<EditMessageAction
						reason={promptEditReason}
						replaces={restoreSupport?.owner === sessionId && restoreSupport.replace}
						onEdit={() => void act(() => editMessage(message))}
					/>
				)}
				<PromptCopy text={message.text} cut={message.clipped ? message.messageId : undefined} />
				{canForkHere && reachable && (
					<ForkMessageAction
						reason={promptForkReason ?? (!messageId ? 'Open the conversation again.' : undefined)}
						description="Starts a new conversation from before this message, with its text ready to send. This one stays as it is."
						onFork={() => {
							if (messageId)
								void act(() => openFork(conversation, promptPosition(part, messageId, userOrdinal)))
						}}
					/>
				)}
				{/* Where rewinding is in place, a message before a shortening says why it cannot be. */}
				{canForkHere && canRewind && (reachable || (inPlace && message.shortened)) && (
					<RewindMessageAction
						disabled={Boolean(message.shortened || promptForkReason || !messageId)}
						reason={
							message.shortened
								? 'The conversation was shortened after this message, so it can’t be rewound to it.'
								: promptForkReason
						}
						conversationReason={inPlace ? message.rewindRefusal : undefined}
						onRestore={(choice) => {
							if (!messageId) return
							const before = promptPosition(part, messageId, userOrdinal)
							if (choice === 'conversation')
								void act(() => (inPlace ? rewindTo(before) : openFork(conversation, before)))
							else setRewinding({ view: conversation, before, both: choice === 'both' })
						}}
					/>
				)}
			</Fragment>
		)
	}
	const renderPromptAction = (message: ChatMessage, userOrdinal: number) =>
		promptActions({ thread }, message, userOrdinal)
	// A reply's Branch starts a new conversation that ends at this reply: before the next message the
	// person sent, or a whole copy when this is the last reply.
	const loaded = loadedParts(earlier.pages, thread)
	/** The page as it was read, for one drawn cut at a rewind. */
	const readPage = (page: ThreadState) => earlier.pages[shownEarlier.pages.indexOf(page)] ?? page
	const renderReplyBranch = canForkHere
		? (message: ChatMessage) => {
				const next = promptAfter(loaded, message)
				if (!next) return null
				const following = next === 'end' ? undefined : next
				// Before a shortening there is nothing a copy could end at, and the model may no
				// longer hold a reply to a message from before one.
				if (following?.message.shortened || promptBefore(loaded, message)?.shortened) return null
				const messageId = following?.message.messageId
				const before =
					following && messageId
						? promptPosition(following.part, messageId, following.userOrdinal)
						: undefined
				if (following && !before && following.part.earlier !== undefined) return null
				return (
					<ForkMessageAction
						label="Branch from here"
						description="Starts a new conversation from this reply. This one stays as it is."
						reason={
							promptForkReason ??
							(following && !before ? 'Open the conversation again.' : undefined)
						}
						onFork={() => void act(() => openFork(conversation, before, { draft: false }))}
					/>
				)
			}
		: undefined
	const putMessageBack = (text: string) => {
		showInBox(sessionId, text)
		requestAnimationFrame(() => input.current?.focus())
	}
	const continueWithoutReply = async () => {
		const from = sessionId
		if (!api.continueWithoutReply || !from) return
		const restored = await api.continueWithoutReply(from)
		if (activeSession.current === from) putMessageBack(restored.text)
		await attached.reload(from)
	}
	/** The command of the person's a line names, asked at the moment it is sent. */
	const namedCommand = async (line: string, target: string) => {
		if (!line.startsWith('/') || !commandsWanted || !project || !api.listCommands) return undefined
		const { commands } = await api.listCommands(project.id, target)
		return commandNamed(commands, line)
	}
	/**
	 * Whether a line runs the command it names: the person wrote the name, and a skill they staged
	 * is still what that name runs.
	 */
	const runsCommand = (
		row: Awaited<ReturnType<typeof namedCommand>>,
		typed: { skill?: string } | undefined,
	) =>
		row !== undefined &&
		typed !== undefined &&
		(typed.skill === undefined || (row.source === 'skill' && row.description === typed.skill))
	/** `/compact`: the engine summarises the conversation now, and says what came of it. */
	const summarise = async (target: string, keep: string) => {
		// Where the conversation is on screen, its own row says the summary is being made and then
		// that it was: a notice over it would only say it twice.
		const inView = () => activeSession.current === target && !chatCoveredRef.current
		const working = inView() ? undefined : notify('Summarising the conversation…', { timeoutMs: 0 })
		setSummarisingByHand((all) => [...all, target])
		try {
			const result = await api.compactConversation?.(target, keep || undefined)
			if (result?.outcome === 'nothing') announce('Nothing to summarise yet.')
			else if (result?.outcome === 'refused')
				announce(
					result.reason
						? `A hook refused the summary: ${result.reason}`
						: 'A hook refused the summary.',
				)
			else if (result?.outcome === 'done' && !inView()) announce('Conversation summarised.')
		} finally {
			if (working) dismissNotice(working)
			// One entry for one request: a second press is turned down while the first still runs.
			setSummarisingByHand((all) => {
				const at = all.indexOf(target)
				return at < 0 ? all : all.filter((_, index) => index !== at)
			})
		}
	}
	const online = useOnline()
	// What was on screen at Enter while offline, and how it was to be delivered.
	const [heldSend, setHeldSend] = useState<
		BoxHeld & {
			choices: string
			delivery: 'current' | 'queue'
			/** A reply was running at Enter. That it ends meanwhile changes nothing of the message. */
			running: boolean
			stay: boolean
			/** A command that was not in the box (`/init`), so it is sent as itself. */
			command?: string
		}
	>()
	// The conversation whose held send was dropped, until it is sent or held again.
	const [droppedHold, setDroppedHold] = useState<string>()
	/** The message held in `owner`'s box while offline does not go by itself any more. */
	const dropHold = (owner: string) => {
		if (heldSend?.owner !== owner) return
		setHeldSend(undefined)
		setDroppedHold(owner)
	}
	leaveBox.current = (keeps) => {
		const owner = draftOwnerRef.current
		if (keeps.includes(owner)) return
		endPress(owner, owner, true)
		dropHold(owner)
	}
	// A conversation that has its id and no message yet waits for its place like the home does.
	const emptyNew =
		Boolean(sessionId) &&
		!palConversation &&
		!historyPending &&
		!thread.running &&
		thread.messages.length === 0 &&
		conversation?.title === EMPTY_CONVERSATION_TITLE
	/** The box of a home goes to its project's own chat, which is on its way: so does what it sends. */
	const chatOwedHere =
		atHome && (Boolean(arrivingChat) || (owedHere && overviewIsOn() && !project?.isChat))
	/** The new conversation cannot take a send yet: no chat made, connecting, or still being read. */
	const placeWaiting =
		(atHome || emptyNew) &&
		!loading &&
		(standIn ||
			project?.status === 'connecting' ||
			(project?.status === 'ready' &&
				project.trusted &&
				(chatOwedHere ||
					restoringTabs ||
					!providerReady ||
					!attached.loaded ||
					savedSettings.loading ||
					harnessBusy)))
	/** The files a send from a box would take, as one string; none while some are being added. */
	const filesIn = (owner: string): string | undefined =>
		attached.isBusy(owner)
			? undefined
			: filesInBox(attached.get(owner), outgoingRef.current, owner)
					.map((file) => file.id)
					.sort()
					.join()
	/** What the box in front holds now, for an Enter that waited in it. */
	const boxNow = () => ({
		owner: draftOwner,
		words: draftsRef.current[draftOwner] ?? '',
		files: attached.loaded ? filesIn(draftOwner) : undefined,
		edits: draftEditRevisions.current.get(draftOwner) ?? 0,
		marked: holdsCommand(viewState, draftOwner),
	})
	/** The files of a box were changed: an Enter from before was not for what it holds now. */
	const filesTouched = (owner = draftOwner) => {
		if (owner === draftOwner) typedAhead.dropped()
		if (quickFilled.current?.owner === owner) quickFilled.current = undefined
		endPress(owner)
		dropHold(owner)
	}
	/**
	 * Where and how a send would go: a press that waits does not outlive a change of these. A message
	 * held for a worktree is not sent into the folder, nor one held to rewind without rewinding.
	 */
	const pressChoices = () =>
		JSON.stringify([
			cliSurface,
			choice.provider,
			choice.model,
			settings,
			autoRouting.active,
			worktreeOption.worktree ?? null,
			pendingRewind(draftOwner)?.before ?? null,
		])
	/** `filesToMove` of a box as it stands now. */
	const movingFiles = (box: string, message?: readonly string[]) => {
		const files = attached.get(box)
		return filesToMove(files, filesInBox(files, outgoingRef.current, box), message)
	}
	/**
	 * A "/model <name>" is looked up for the box in front. The answer gives a press kept meanwhile
	 * the model to wait for; with none, that press does not go.
	 */
	const nameModel = () => {
		const asked = { owner: draftOwner }
		nameAskedFor.current = asked
		return (found?: { provider: string; model: string }) => {
			if (nameAskedFor.current !== asked) return
			nameAskedFor.current = undefined
			const press = heldPressRef.current
			if (press?.owner !== asked.owner || press.named !== 'asked') return
			if (!found) return endPress(asked.owner)
			// The model is about to change, and that is no reason to drop the press.
			const { provider, model } = found
			keepPress({ ...press, named: { provider, model }, choices: undefined })
		}
	}
	const latestSend = useRef<
		(
			delivery?: 'current' | 'queue',
			given?: string,
			inFolder?: boolean,
			accepted?: () => void,
			keptByCard?: boolean,
			stay?: boolean,
			asCommand?: boolean,
		) => Promise<void>
	>(async () => undefined)
	/** Sends what is in the box, or `given` words, which leave the box and its files as they are. */
	const send = async (
		delivery: 'current' | 'queue' = 'current',
		given?: string,
		/** The words are about this folder's own state, so no worktree is made for them. */
		inFolder = false,
		/** Called once nothing here will turn the message away. */
		accepted?: () => void,
		/** A card holds the `given` words and offers them again if they are not taken. */
		keptByCard = false,
		/** On the start screen: the conversation starts without being opened, and the box stays. */
		stay = false,
		/** The words are a command the engine expands (`/init`). */
		asCommand = false,
	) => {
		if (context.current.frozen) return
		const worktree = inFolder ? {} : worktreeOption
		const ownWords = given === undefined
		// The latest words, also when they were put in the box by the press that sends them.
		const words = given ?? draftsRef.current[draftOwner] ?? draft
		// A rewind waiting in this box is made by whatever is sent from here.
		const rewound = rewindToSend(draftOwner)
		// A terminal takes only words: a message with files goes from here, so none is left behind.
		const quoted = readReferenceDraft(words).references
		const othersText = quoted.some((reference) => reference.pr)
			? 'pull request text'
			: quoted.some((reference) => reference.terminal !== undefined)
				? 'terminal excerpts'
				: undefined
		const othersWords = othersText !== undefined
		const insteadOfTerminal =
			ownWords && cliSurface && (attached.get(draftOwner).length > 0 || othersWords)
		// The box holds a command: it takes no files, and one is never queued behind another. It is the
		// person's own words alone; what is quoted or named beside them stays for the next message.
		const commandLine =
			ownWords && shellOffered && holdsCommand(viewState, draftOwner)
				? personWords(words).trim()
				: undefined
		if (commandLine === '') return
		/**
		 * Keeps this Enter until the box is ready. What runs something is not carried out later with
		 * nobody looking: it stays in the box, and that is said.
		 */
		const waitHere = (how: Partial<HeldPress>) => {
			if (runsSomething(words, holdsCommand(viewState, draftOwner))) {
				notify(asSent('Still getting ready. Press Enter again in a moment.'), { tone: 'warning' })
				return
			}
			setPlaceDropped((at) => (at === draftOwner ? undefined : at))
			const files = filesIn(draftOwner)
			keepPress({
				owner: draftOwner,
				words,
				delivery,
				...(files === undefined ? {} : { files }),
				...(stay ? { stay: true } : {}),
				...how,
			})
		}
		// Files still being added, or the last message still on its way: the press is kept, and the
		// message goes by itself once they are through.
		const keptForLater = () => {
			if (!ownWords || commandLine) return false
			const adding = attached.isBusy(draftOwner)
			const going = sendingRef.current.has(draftOwner)
			const busy =
				adding ||
				// A waiting message on its way back into the box brings its files after its words.
				(editingQueue.current.has(draftOwner) && words.trim() !== '') ||
				(going &&
					(words.trim() !== '' ||
						filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner).length > 0))
			if (busy)
				waitHere({
					...(adding && !going ? { choices: pressChoices() } : {}),
					...(thread.running ? { running: true } : {}),
				})
			return busy
		}
		// Enter while the picked conversation, or the one a start brings back, is still being read is
		// kept, and carried out once it is.
		if (
			ownWords &&
			restoringTabs &&
			(restoreBox ||
				(boxInUse &&
					(sessionId === pickedChat || sessionId === arrivingChat) &&
					sessionId !== readConversation))
		) {
			if (
				words.trim() ||
				filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner).length
			)
				waitHere({ reading: true })
			return
		}
		if (ownWords && cliSurface && !insteadOfTerminal && !rewound) {
			// A terminal already on its way takes no second one, also from an empty box.
			if (keptForLater() || sendingRef.current.has(draftOwner)) return
			// The hold above and this lock: a second Enter starts no second terminal, and a file still
			// on its way is waited for, or the words would go without it.
			const owner = draftOwner
			const wait =
				words.trim() && (restoringTabs || !attached.loaded)
					? asSent('Still getting ready. Press Enter again in a moment.')
					: undefined
			// A terminal opened with words would take them out of the box to a model that cannot answer.
			const unreachable = !wait && words.trim() && !autoRouting.active && blockedFor(choice)
			if (unreachable) {
				void lookAgain(unreachable)
				notify(modelRefusal(activeProviders), { tone: 'warning' })
				return
			}
			if (wait) {
				notify(wait, { tone: 'warning' })
				return
			}
			sendingRef.current.add(owner)
			setSending((all) => ({ ...all, [owner]: true }))
			try {
				await openEngineTerminal(words, draftEditRevisions.current.get(owner) ?? 0)
			} finally {
				sendingRef.current.delete(owner)
				setSending((all) => ({ ...all, [owner]: false }))
			}
			return
		}
		// A rewind leaves the stopped reply out, so there is nothing to settle first.
		if (
			!rewound &&
			!thread.retryClosable &&
			(thread.retry || thread.retryNotice || thread.reason === 'paused')
		)
			throw new Error(
				thread.retryNotice
					? describeBlockedRetry(thread.retryNotice).text
					: 'The last reply stopped early. Choose Try again, or Continue without this reply. Your message is kept.',
			)
		// A message sent while a model's name is looked up is for that model. A command runs on no
		// model, and words added to a running reply stay on its own.
		if (
			ownWords &&
			!commandLine &&
			nameAskedFor.current?.owner === draftOwner &&
			!(
				delivery === 'current' &&
				thread.running &&
				thread.liveInputSupported &&
				!palConversation &&
				filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner).length === 0
			)
		) {
			if (
				words.trim() ||
				filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner).length
			)
				waitHere({
					named: 'asked',
					choices: pressChoices(),
					...(thread.running ? { running: true } : {}),
				})
			return
		}
		if (keptForLater()) return
		// A new conversation whose place is not ready yet: the message waits and goes by itself.
		if (ownWords && placeWaiting) {
			const files = filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner)
			if (!words.trim() && files.length === 0) return
			if (chat.failed) chat.retry()
			else readyChat()
			setDroppedHold(undefined)
			waitHere({ place: { worktree: JSON.stringify(worktreeOption.worktree ?? null) } })
			return
		}
		const boxFiles =
			ownWords && !commandLine
				? filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner)
				: []
		// Words added to the running reply stay on its model; only a new message needs the chosen one.
		const addsToReply =
			delivery === 'current' &&
			thread.running &&
			thread.liveInputSupported &&
			boxFiles.length === 0 &&
			!palConversation
		const blocked = addsToReply || autoRouting.active ? undefined : blockedFor(choice)
		const unreachable = blocked && `${modelRefusal(activeProviders)} Your message is kept.`
		// An Enter that cannot send says why; an empty box has nothing to say.
		const refusal =
			!words.trim() && boxFiles.length === 0
				? undefined
				: sendingRef.current.has(draftOwner)
					? asSent('Your last message is still being sent. Press Enter again in a moment.')
					: !project?.trusted || project.status !== 'ready'
						? 'This project isn’t connected yet. Your message is kept.'
						: restoringTabs ||
								!providerReady ||
								!attached.loaded ||
								savedSettings.loading ||
								harnessBusy
							? (palUnread && palsError) ||
								asSent('Still getting ready. Press Enter again in a moment.')
							: attached.isBusy(draftOwner)
								? asSent('Files are still being added. Press Enter again in a moment.')
								: (unreachable ??
									(!choice.provider ? 'Choose a model first. Your message is kept.' : undefined))
		let back = false
		let asked: BoxHeld | undefined
		if (refusal && !loading && (!restoringTabs || boxInUse)) {
			// The program may have been started since the list was read: one look before saying no.
			if (blocked && refusal === unreachable) {
				const owner = draftOwner
				asked = boxNow()
				sendingRef.current.add(owner)
				back = await lookAgain(blocked).finally(() => {
					sendingRef.current.delete(owner)
					// A press kept meanwhile is looked at again: this lock draws nothing of its own.
					keepPress(heldPressRef.current && { ...heldPressRef.current })
				})
			}
			if (!back || blocked !== choice.provider) {
				// A message that cannot go takes what waited behind it along: nothing sends by itself.
				endPress(draftOwner)
				notify(refusal, { tone: 'warning' })
				// Read again, so that the next Enter can go without leaving the conversation first.
				if (palUnread) setPalsRetry((value) => value + 1)
				return
			}
			// Written in or given a file since: Enter was not pressed on what the box holds now.
			if (ownWords && asked && !boxUnchanged(asked, boxNow())) {
				// An Enter pressed since is for that, and goes by itself.
				if (heldPressRef.current?.owner !== draftOwner) setPlaceDropped(draftOwner)
				return
			}
		}
		if (
			loading ||
			restoringTabs ||
			(!words.trim() && boxFiles.length === 0) ||
			!project?.trusted ||
			!palCanChat ||
			project.status !== 'ready' ||
			!choice.provider ||
			!providerReady ||
			// Free keyless models are offered, not a connection; the composer says what to do.
			(!back && usableProviders(activeProviders).length === 0) ||
			!attached.loaded ||
			savedSettings.loading ||
			harnessBusy ||
			sendingRef.current.has(draftOwner) ||
			attached.isBusy(draftOwner)
		) {
			if (insteadOfTerminal)
				notify(
					othersWords
						? `Not sent: a terminal can’t take ${othersText}. Remove ${othersText === 'pull request text' ? 'it' : 'them'} to run this in a terminal.`
						: 'Not sent: a terminal can’t take files. Remove them to run this in a terminal.',
					{ tone: 'warning' },
				)
			return
		}
		if (insteadOfTerminal)
			notify(
				othersWords
					? `A terminal can’t mark ${othersText} as another’s, so this message is sent here.`
					: 'A terminal can’t take files, so this message is sent here.',
			)
		// No connection: the message stays in the box and goes out by itself when it is back.
		if (
			holdsSend({
				online,
				providerVia: activeProviders.available.find((item) => item.id === choice.provider)?.via,
			})
		) {
			// The box's own words can wait, and a command typed there: a card keeps its answer and is
			// pressed again.
			if (!ownWords && !asCommand) return
			if (ownWords && runsSomething(words, holdsCommand(viewState, draftOwner))) {
				setDroppedHold(draftOwner)
				return
			}
			setDroppedHold(undefined)
			setHeldSend({
				...boxNow(),
				edits: undefined,
				choices: pressChoices(),
				delivery,
				running: thread.running,
				stay,
				...(asCommand ? { command: given } : {}),
			})
			return
		}
		if (!palConversation) rememberPlace(project.id)
		const owner = draftOwner
		// A command's record takes its place once it has run.
		let prompt = words
		const attachmentIds = boxFiles.map((file) => file.id)
		const intent = commandDrafts.current.get(owner)
		const typed = !commandLine && intent?.draft === prompt ? intent : undefined
		const pastedRanges =
			ownWords && !commandLine ? confirmedRanges(pasteRanges.current.get(owner), prompt) : []
		const speedTiers = capabilities?.speedTiers
		if (settings.speed && capabilities?.speedUnknown) {
			// Not known is not "none": it is asked again, and the chosen speed is kept.
			setModelSettings(null)
			throw new Error(
				'Whether this model has that speed is not known yet. Try again in a moment, or choose Standard from the lightning-bolt menu.',
			)
		}
		if (
			settings.speed &&
			(!capabilities || (speedTiers && !speedTiers.some(({ tier }) => tier === settings.speed)))
		)
			throw new Error(
				'This speed is unavailable for the selected model. Choose Standard from the lightning-bolt menu, or wait for model settings.',
			)
		const options = {
			...settings,
			speed: speedTiers ? settings.speed : undefined,
			effort: effortToSend(capabilities, settings.effort),
			attachmentIds,
			...(pastedRanges.length ? { pasted: pastedRanges } : {}),
			...(rewound ? { rewind: rewound.before } : {}),
		}
		accepted?.()
		const originalSettings = savedSettings.get(owner)
		setHeldSend(undefined)
		setDroppedHold(undefined)
		setPlaceDropped((at) => (at === draftOwner ? undefined : at))
		const route = { ...choice }
		const autoNow = autoRouting.active
		// It makes its conversation here: what was still on its way to this home does not come over it.
		if (!sessionId && openingAnotherRef.current('')) setOut({ keeps: owner })
		const generation = navigation.current
		let target = sessionId
		const staying = stay && ownWords && !target && !thread.running
		// The screen "New conversation" opens has a conversation already: the message goes in that one,
		// and another such screen comes in front of it.
		const movingOn = stay && ownWords && emptyNew
		// Once the conversation has its files, the start screen's box takes the next message.
		let boxFreed = false
		let targetEditRevision = draftEditRevisions.current.get(owner) ?? 0
		let submitted = false
		// A message that starts a reply is drawn now and the box is free for the next one. One for a
		// running reply keeps its own way in, and the box until it is taken.
		const echo: OutgoingMessage | undefined =
			thread.running && !commandLine
				? undefined
				: {
						id: crypto.randomUUID(),
						owner,
						text: commandLine ? runningShellRecord(commandLine) : prompt,
						...(commandLine ? { shell: commandLine } : {}),
						at: Date.now(),
						attachments: boxFiles,
						...(ownWords && pasteRanges.current.has(owner)
							? { pasted: pasteRanges.current.get(owner) }
							: {}),
						...(typed ? { typed } : {}),
						...(worktree.worktree ? { worktree: true as const } : {}),
						...(staying ? { away: true as const } : {}),
						state: 'sending',
					}
		const stopsBefore = stopCounts.current.get(owner) ?? 0
		const stopped = () =>
			echo
				? stoppedSends.current.has(echo.id)
				: (stopCounts.current.get(owner) ?? 0) !== stopsBefore
		/** What a message for a running reply took out of the box, to put back if it isn't taken. */
		let left: { ranges?: ReturnType<typeof pasteRanges.current.get> } | undefined
		sendingRef.current.add(owner)
		if (!echo) joiningReply.current.add(owner)
		setSending((all) => ({ ...all, [owner]: true }))
		if (echo) {
			recordSent(echo.id, echo.at)
			changeOutgoing((all) => [...all, echo])
			if (rewound) setPendingRewind(owner, { ...rewound, sentId: echo.id, sentWords: prompt })
		}
		// A command takes only the person's words out of the box.
		const stays = commandLine ? formatReferenceDraft('', quoted) : ''
		if (echo && ownWords) {
			pasteRanges.current.delete(owner)
			// Only what is shown: the saved draft keeps the words until the engine has them.
			draftsRef.current[owner] = stays
			setDrafts((all) => ({ ...all, [owner]: stays }))
		}
		if (commandLine) {
			markCommand(viewState, owner, false)
			// A command runs once: a restart does not bring it back to be sent as words.
			void api.saveDraft(owner, stays).catch((error) => showError(error, 'save your draft'))
		}
		// Following starts at the press, for a waiting message too. Nothing pins the view again later,
		// so a reader who scrolls up stays there.
		follow.current = true
		transcriptScroll.pinNow()
		if (movingOn) void act(() => newConversationRef.current())
		try {
			if (!target) {
				let place = project
				// Another pane may have sent in the chat this one readied: each chat has its own folder.
				if (
					place.isChat &&
					api.openChat &&
					chatTaken(place.id, catalogueRows.current.conversations, {
						words: (id) => Boolean(threadsRef.current[id]?.messages.length),
						sending: sendingRef.current,
						outgoing: outgoingRef.current,
					})
				) {
					place = await api.openChat()
					updateProject(place)
					if (generation === navigation.current) setProjectId(place.id)
				}
				creatingHere.current = true
				// Where a worktree is asked for, it is made before there is a conversation at all.
				// It is made behind what is in front of the pane: the person may be elsewhere by then.
				const view = await whileMaking(owner, Boolean(worktree.worktree), () =>
					api.newConversation(place.id, { ...worktree, background: true }),
				).catch((failure) => {
					creatingHere.current = false
					throw failure
				})
				target = view.id
				const created = view.id
				// What its reply asks to open beside itself waits for the person to go to it.
				if (staying) seenHere.current.add(created)
				else if (generation === navigation.current) {
					// Sending ends the home-screen start: until the new tab is shown, the one that was
					// in front is not opened over it.
					if (homeOverTabs) tabOwed.current = created
					await bringMadeToFrontRef.current(created).catch(() => {
						if (tabOwed.current !== created) return
						tabOwed.current = ''
						setRestoreAsked((asked) => asked + 1)
					})
				}
				// The start screen stays, and so does a screen the person went to meanwhile, also where
				// the pane had no tab for it to stay over.
				if ((staying || generation !== navigation.current) && !activeSession.current)
					setHeldTab(tabHomeHolds(context.current.group.activeTabId, created))
				targetEditRevision = draftEditRevisions.current.get(target) ?? 0
				setConversations((all) => [view, ...all.filter((item) => item.id !== view.id)])
				setThreads((all) => ({ ...all, [view.id]: emptyThread() }))
				// The created conversation owns retries, even if route selection fails.
				// Move typing that arrived during creation rather than replacing it.
				// With the message drawn, the box holds only what was typed since Enter.
				// What is typed on the start screen after a send that stays there is the next one's.
				const latest = staying
					? ''
					: generation === navigation.current
						? (draftsRef.current[owner] ?? (echo || !ownWords ? '' : prompt))
						: echo || !ownWords
							? ''
							: prompt
				if (echo)
					changeOutgoing((all) =>
						all.map((item) => (item.id === echo.id ? { ...item, owner: created } : item)),
					)
				moveCommandDraft(owner, target, latest || prompt)
				const pressed = pressOnceMade(heldPressRef.current, owner, created, staying)
				if (pressed !== heldPressRef.current) keepPress(pressed)
				draftsRef.current[target] = latest
				setDrafts((all) => ({ ...all, [target]: latest }))
				const promotedSettings = savedSettings.save(
					target,
					keepAuto({
						choice: route,
						options: settings,
					}),
				)
				sendingRef.current.add(target)
				setSending((all) => ({ ...all, [target]: true }))
				const draftWrites: Promise<void>[] = []
				if (staying) draftWrites.push(api.saveDraft(owner, draftsRef.current[owner] ?? ''))
				else if (generation === navigation.current) {
					draftWrites.push(api.saveDraft(owner, ''))
					draftsRef.current[owner] = ''
					setDrafts((all) => ({ ...all, [owner]: '' }))
					// What was typed since Enter moves as it was written, command line or message.
					markCommand(viewState, target, holdsCommand(viewState, owner))
					markCommand(viewState, owner, false)
					setSessionId(target)
					setMadeFromHome(created)
					setConversationSelection({
						sessionId: target,
						collection: 'projects',
					})
					setSideOpen(false)
				}
				creatingHere.current = false
				// Admit both saves before yielding to newer typing in the promoted editor.
				// With nothing newer typed, the words stay saved until the message is taken.
				draftWrites.push(
					api.saveDraft(target, latest || (echo && ownWords && !commandLine ? prompt : '')),
				)
				const pastedBefore = pasteRanges.current.get(owner)
				// With the first message drawn, what the old box holds now was typed after it.
				if (pastedBefore && (!ownWords || echo)) pasteRanges.current.set(created, pastedBefore)
				await Promise.all(draftWrites)
				const moving = movingFiles(owner, staying ? attachmentIds : undefined)
				await attached.promote(owner, target, undefined, moving)
				await promotedSettings
				// The start screen keeps its choices for the next message, Full access aside.
				if (staying) {
					const next = settingsForNextTask(savedSettings.get(owner))
					if (next) await savedSettings.save(owner, next)
					boxFreed = true
					sendingRef.current.delete(owner)
					setSending((all) => ({ ...all, [owner]: false }))
				} else if (savedSettings.get(owner) === originalSettings)
					await savedSettings.save(owner, {})
			}
			if (stopped()) {
				// A command stopped before it started goes back to the box.
				if (echo && commandLine) giveBack(echo.id)
				const unkept =
					echo && unkeptSends.current.delete(echo.id)
						? outgoingRef.current.find((item) => item.id === echo.id)
						: undefined
				if (unkept) keepNotSent(unkept)
				return
			}
			// Preserve the actual route even when it came from a provider default.
			// A Pal's conversation runs on the Pal's own model and never pins a copy of it.
			await savedSettings.save(
				target,
				keepAuto({
					...(palConversation ? {} : { choice: route }),
					options: settings,
				}),
			)
			// A reply may have started or ended while a command ran.
			let replying = thread.running
			if (echo && commandLine) {
				const run = api.runShellCommand
				if (!run) return
				// Stopped while the choices were saved: it has not started, and now never does.
				if (stopped()) {
					giveBack(echo.id)
					return
				}
				// The switch for a worktree is on: it is made before the command runs, so the command
				// never works in the project's own folder. One just made has it already.
				const asked = sessionId ? worktree.worktree : undefined
				const destination = target
				const ran = await whileMaking(destination, Boolean(asked), () =>
					run(destination, commandLine, echo.id, asked),
				)
				prompt = ran.record
				changeOutgoing((all) =>
					all.map((item) =>
						// The conversation has its worktree by now, so this message is like any other.
						item.id === echo.id ? { ...item, text: prompt, worktree: undefined } : item,
					),
				)
				// Stopped: no reply starts for it, and what it printed waits to be sent.
				if (ran.interrupted || stopped()) {
					giveBack(echo.id)
					return
				}
				replying = threadsRef.current[target]?.running === true
			}
			const row = commandLine ? undefined : await namedCommand(prompt, target)
			const named = row !== undefined
			const command = !commandLine && (asCommand || runsCommand(row, typed))
			const sent = command ? { ...options, command: true } : options
			// Kept with the drawn message, so sending or keeping it later runs what this press would.
			if (command && echo)
				changeOutgoing((all) =>
					all.map((item) => (item.id === echo.id ? { ...item, command: true } : item)),
				)
			const admission = {
				prompt,
				editRevision: targetEditRevision,
				restored: false,
				started: false,
			}
			const currentSender = api.sendCurrent
			const usingCurrent =
				// A command starts a message of its own, after the reply that is running.
				!command &&
				delivery === 'current' &&
				replying &&
				thread.liveInputSupported &&
				attachmentIds.length === 0 &&
				!palConversation &&
				!!currentSender
			if (!replying || usingCurrent) draftAdmissions.current.set(target, admission)
			if (!replying) {
				const destination = target
				await savedSettings.applyModel(destination, () => applyRoute(destination, route, autoNow))
			}
			if (stopped()) {
				// One behind a reply was never drawn: its words and files are still in the box.
				if (!echo) notify('Stopped. Your message wasn’t sent.')
				return
			}
			if (echo)
				changeOutgoing((all) =>
					all.map((item) => (item.id === echo.id ? { ...item, handedOver: true } : item)),
				)
			// It leaves the box at once: the write it waits for must not collect what is typed next.
			if (!echo && draftsRef.current[target] === prompt) {
				left = { ranges: pasteRanges.current.get(target) }
				pasteRanges.current.delete(target)
				draftsRef.current[target] = ''
				setDrafts((all) => ({ ...all, [target]: '' }))
			}
			if (usingCurrent && currentSender) {
				const result = await currentSender(target, prompt, sent)
				if (result === 'queued') draftAdmissions.current.delete(target)
			} else {
				const destination = target
				// A conversation just made has its worktree already, as has one a command ran in; one
				// made earlier gets it now.
				const asked = sessionId && !commandLine ? worktree : {}
				await whileMaking(destination, Boolean(asked.worktree), async () =>
					api.send(destination, prompt, {
						...sent,
						...asked,
						...(echo ? { submissionId: echo.id } : {}),
					}),
				)
			}
			submitted = true
			if (!echo) {
				// Words written since keep their own pasted ranges.
				const since = draftsRef.current[owner]
				if (!left && ownWords && (!since || since === prompt)) pasteRanges.current.delete(owner)
			}
			// Into a running reply or behind it, the app shows it itself.
			else if (commandLine && replying) dropOutgoing(echo.id)
			// The conversation's own copy takes the drawn one's place as it arrives; this covers an
			// engine or a preview that answers without one.
			else window.setTimeout(() => dropOutgoing(echo.id), 5_000)
			const head = commandHead(prompt)
			if (
				head &&
				(named ? !command : !typed && head === '/compact' && listedCommands?.compact === true)
			)
				notify(`Sent “${head}” as text. To run it, type it or pick it from the “/” list.`)
			attached.consume(target, attachmentIds)
			// The read the consumption began, so that a failure of it is said here.
			void attached.reload(target).catch((failure) => {
				// A message without files has none that could be missing from the box.
				if (
					attachmentIds.length > 0 &&
					mounted.current &&
					activeSession.current === target &&
					navigation.current === generation
				)
					showError(failure, 'load the attached files')
			})
		} catch (failure) {
			// Also when the box has moved to the conversation just made: nothing follows one that failed.
			if (failureDropsPress(heldPressRef.current, owner, target, boxFreed))
				endPress(heldPressRef.current?.owner)
			// With the start screen's box already freed, this is said of the conversation the message
			// went to, and what waits in that box is left alone.
			const report = () => {
				if (!boxFreed) throw failure
				sayAtBox(failure, 'finish that', target)
			}
			if (left && target) {
				// Not taken: back into the box, ahead of anything typed since.
				const box = target
				const back = putInBox(box, boxWith(draftsRef.current[box] ?? '', prompt, 'ahead'))
				if (left.ranges && back === prompt) pasteRanges.current.set(box, left.ranges)
				void api.saveDraft(box, back).catch((error) => showError(error, 'save your draft'))
			}
			// A refusal before the conversation took the message: its words go back.
			if (!echo) throw failure
			if (arrived(echo, threadsRef.current[target])) {
				// The conversation has it: its own copy stands, and nothing is still on its way.
				attached.consume(target, attachmentIds)
				dropOutgoing(echo.id)
				return report()
			}
			// The card has these words again: in the box too they would be sent twice.
			if (keptByCard && !stopped()) {
				dropOutgoing(echo.id)
				throw failure
			}
			giveBack(echo.id)
			if (!stopped()) return report()
			notify('Stopped. Your message wasn’t sent.')
		} finally {
			if (!submitted) draftAdmissions.current.delete(target)
			joiningReply.current.delete(owner)
			// A send that did not go leaves the rewind waiting for the next one.
			const waiting = !submitted && rewound ? pendingRewind(owner) : undefined
			if (waiting) setPendingRewind(owner, { ...waiting, sentId: undefined })
			// A freed box may hold the lock of the next message by now.
			if (!boxFreed) sendingRef.current.delete(owner)
			sendingRef.current.delete(target)
			setSending((all) => ({ ...all, ...(boxFreed ? {} : { [owner]: false }), [target]: false }))
		}
	}

	/**
	 * A message that was not sent goes back into a box that holds nothing else, and is otherwise kept
	 * where it was drawn, with a way to send it.
	 */
	const giveBack = (id: string) => {
		const message = outgoingRef.current.find((item) => item.id === id)
		if (!message || message.state !== 'sending') return
		const box = message.owner
		const keptDrawn = () =>
			changeOutgoing((all) =>
				all.map((item) => (item.id === id ? { ...item, state: 'not-sent' } : item)),
			)
		if (message.shell !== undefined && readShellRecord(message.text)?.state === undefined) {
			const held = draftsRef.current[box] ?? ''
			// It never ran. Other words are being written: it stays where it was drawn, and only in
			// this window, since a message kept by the app is one that can be sent.
			if (personWords(held).trim()) return void keptDrawn()
			// Otherwise back into the box, as a command.
			const words = putInBox(box, boxWith(held, runningShellRecord(message.shell), 'ahead'))
			void api.saveDraft(box, words).catch((failure) => showError(failure, 'save your draft'))
			dropOutgoing(id)
			return
		}
		// Its unsent copy is still in the conversation: only the box is put back as it was.
		if (message.again) {
			if (message.again.box && !draftsRef.current[box])
				putInBox(box, { words: message.text, shell: false })
			dropOutgoing(id)
			return
		}
		const since = draftsRef.current[box]
		// What a command printed stays where it is shown, never as words in the box.
		if (message.shell !== undefined) {
			keptDrawn()
			if (box.startsWith('project:')) unkeptSends.current.add(id)
			else keepNotSent(message)
			return
		}
		// One that asked for a worktree is never parked: a waiting row is released into the folder
		// the conversation has. Its words go back before what was written since. A person who stayed
		// on the start screen is writing the next task there, so that one is kept apart instead.
		const rejoins = rejoinsNewerWords(message)
		const words =
			rejoins && since && since !== message.text ? joinComposed(message.text, since) : message.text
		// The app's main process may already have written these words back.
		if (
			((!since || since === message.text) &&
				filesInBox(attached.get(box), outgoingRef.current, box).length === 0) ||
			(rejoins && words.length <= DRAFT_LIMIT)
		) {
			putInBox(box, { words, shell: false })
			void api.saveDraft(box, words).catch((failure) => showError(failure, 'save your draft'))
			if (words === message.text) {
				if (message.pasted) pasteRanges.current.set(box, message.pasted)
				if (message.typed) commandDrafts.current.set(box, message.typed)
			}
			dropOutgoing(id)
		} else {
			keptDrawn()
			if (box.startsWith('project:')) unkeptSends.current.add(id)
			else keepNotSent(message)
		}
	}
	/**
	 * Kept by the app, not only by this window: a reload or a quit must not lose it. The waiting row
	 * takes the drawn message's place; should the app refuse, it stays drawn and the person is told.
	 */
	const keepNotSent = (message: OutgoingMessage) => {
		// A waiting row is released into the project folder; one that asked for a worktree stays
		// drawn, and "Send again" asks for it again.
		if (message.worktree) return
		const box = message.owner
		const pasted = confirmedRanges(message.pasted, message.text)
		const keep = async () => {
			// Stopped before the command list answered: it is asked now.
			const command =
				message.command === true ||
				(message.typed !== undefined &&
					runsCommand(await namedCommand(message.text, box).catch(() => undefined), message.typed))
			await api.send(box, message.text, {
				...savedSettings.get(box).options,
				attachmentIds: message.attachments.map((file) => file.id),
				submissionId: message.id,
				held: true,
				...(pasted.length ? { pasted } : {}),
				...(command ? { command: true } : {}),
				...(message.replaces && message.replaces === lastPrompt?.messageId
					? { replaces: message.replaces }
					: {}),
			})
		}
		void keep().catch((failure) => showError(failure, 'keep your message'))
	}
	/** Moves a message that was not sent back into the box, after whatever is there. */
	const putBack = (id: string) => {
		const message = outgoingRef.current.find((item) => item.id === id)
		if (!message) return
		const now = draftsRef.current[message.owner] ?? ''
		const box = boxWith(now.trim() ? now : '', message.text, 'behind')
		const value = box.words
		if (value.length > DRAFT_LIMIT) {
			notify('The box is too full for this message. Make room, then try again.', {
				tone: 'warning',
			})
			return
		}
		changeDraft(message.owner, value)
		if (draftsRef.current[message.owner] === value) markCommand(viewState, message.owner, box.shell)
		// Alone in the box they are the same words: what was pasted or typed in them still holds.
		if (value === message.text) {
			if (message.pasted) pasteRanges.current.set(message.owner, message.pasted)
			if (message.typed) commandDrafts.current.set(message.owner, message.typed)
		}
		dropOutgoing(id)
	}
	const sendAgain = async (id: string) => {
		const message = outgoingRef.current.find((item) => item.id === id)
		const target = sessionId
		if (!message || message.state !== 'not-sent' || !target || message.owner !== target) return
		if (sendingRef.current.has(target)) return
		const update = (change: Partial<OutgoingMessage>) =>
			changeOutgoing((all) => all.map((item) => (item.id === id ? { ...item, ...change } : item)))
		const attachmentIds = message.attachments.map((file) => file.id)
		sendingRef.current.add(target)
		setSending((all) => ({ ...all, [target]: true }))
		follow.current = true
		transcriptScroll.pinNow()
		// A new try: what was stopped or handed over the last time does not count, and its wait starts
		// now, on the row as on the clock.
		stoppedSends.current.delete(id)
		const at = Date.now()
		recordSent(id, at, {
			replaces: message.replaces === lastPrompt?.messageId ? message.replaces : undefined,
		})
		update({ state: 'sending', handedOver: undefined, at })
		try {
			if (!thread.running) await applyRoute(target, { ...choice }, autoRouting.active)
			// Stopped meanwhile: the Stop has already given the message back.
			if (stoppedSends.current.has(id)) return
			const command =
				message.command === true ||
				(message.typed !== undefined &&
					runsCommand(await namedCommand(message.text, target), message.typed))
			if (stoppedSends.current.has(id)) return
			update({ handedOver: true })
			const pasted = confirmedRanges(message.pasted, message.text)
			await whileMaking(target, Boolean(worktreeOption.worktree), async () =>
				api.send(target, message.text, {
					...worktreeOption,
					...settings,
					effort: effortToSend(capabilities, settings.effort),
					attachmentIds,
					submissionId: id,
					...(pasted.length ? { pasted } : {}),
					...(command ? { command: true } : {}),
					...(message.replaces && message.replaces === lastPrompt?.messageId
						? { replaces: message.replaces }
						: {}),
				}),
			)
			window.setTimeout(() => dropOutgoing(id), 5_000)
			attached.consume(target, attachmentIds)
		} catch (failure) {
			update({ state: 'not-sent' })
			if (!stoppedSends.current.has(id)) throw failure
		} finally {
			sendingRef.current.delete(target)
			setSending((all) => ({ ...all, [target]: false }))
		}
	}
	// The drawn message gives way to the conversation's own, and its files leave the box with it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the attachment store is a fresh object each render.
	useEffect(() => {
		const done = outgoing.filter((item) =>
			// One that was given back and is in the conversation after all goes too.
			item.state === 'sending'
				? delivered(item, threads[item.owner])
				: arrived(item, threads[item.owner]),
		)
		if (done.length === 0) return
		for (const item of done)
			attached.consume(
				item.owner,
				item.attachments.map((file) => file.id),
			)
		changeOutgoing((all) => all.filter((item) => !done.some((gone) => gone.id === item.id)))
	}, [outgoing, threads, changeOutgoing])
	/** Words that came back, ahead of what was written meanwhile: together they are a message. */
	const joinInBox = (owner: string, typed: string, text: string) => {
		const box = boxWith(typed, text, 'ahead')
		changeDraft(owner, box.words)
		if (draftsRef.current[owner] === box.words) markCommand(viewState, owner, box.shell)
	}
	const takeMessageBack = (
		target: string,
		takeBack: NonNullable<DesktopApi['takeBackMessage']>,
	) => {
		// The window's own copy of a message the conversation has must not outlive the one taken back.
		for (const item of outgoingRef.current)
			if (item.owner === target && delivered(item, threadsRef.current[target]))
				dropOutgoing(item.id)
		void act(async () => {
			try {
				const back = await takeBack(target)
				if (back.outcome === 'failed')
					notify('Couldn’t take back that message.', { tone: 'warning' })
				if (back.outcome === 'stopped' || back.text === undefined) return
				const { text, attachments = [], pasted } = back
				// With the words, so that an Enter pressed at once takes the files too.
				attached.given(target, attachments)
				// What was typed while this ran stays, after the words that came back.
				const typed = draftsRef.current[target] ?? ''
				if (typed.trim() && typed !== text) joinInBox(target, typed, text)
				else showInBox(target, text)
				if (pasted?.length)
					pasteRanges.current.set(
						target,
						pasted.map((range) => ({
							...range,
							text: text.slice(range.start, range.end),
						})),
					)
				// Only from where the Stop button was: focus moved elsewhere stays there.
				if (activeSession.current === target && document.activeElement === document.body)
					input.current?.focus()
			} catch (failure) {
				setStopRequests((all) => clearStop(all, target))
				throw failure
			}
		})
	}
	/** Stop, from the button or Escape: a message on its way is stopped like a reply. */
	const stopReply = (target: string) => {
		if (heldPressRef.current?.owner === target) keepPress(undefined)
		const live = threadsRef.current[target]
		// A command run beside a reply or a summary ends with it: one Stop ends what runs here.
		if (live?.running || summarisingByHand.includes(target))
			for (const item of outgoingRef.current) {
				if (item.owner !== target || item.state !== 'sending') continue
				if (item.shell === undefined || item.handedOver) continue
				stoppedSends.current.add(item.id)
				void act(async () => api.stopShellCommand?.(target, item.id))
			}
		// A summary made by hand is stopped like a reply, and no message is on its way.
		if (summarisingByHand.includes(target)) {
			void act(() => api.cancel(target))
			return
		}
		const waiting = live?.running
			? undefined
			: outgoingRef.current.find(
					(item) => item.owner === target && item.state === 'sending' && !delivered(item, live),
				)
		// With nothing in the box and nothing of the reply shown, the message comes back to it.
		const takeBack =
			api.takeBackMessage &&
			!(draftsRef.current[target] ?? '').trim() &&
			filesInBox(attached.get(target), outgoingRef.current, target).length === 0 &&
			live?.running &&
			replyUnbegun(live)
				? api.takeBackMessage
				: undefined
		if (waiting) {
			stoppedSends.current.add(waiting.id)
			// A command still running is stopped itself; what it printed comes back with its end.
			if (waiting.shell !== undefined && !waiting.handedOver) {
				if (!waiting.owner.startsWith('project:'))
					void act(async () => api.stopShellCommand?.(waiting.owner, waiting.id))
				return
			}
			// Before the app's main process has it, nothing else knows of it: the words come back now.
			if (!waiting.handedOver) {
				giveBack(waiting.id)
				notify('Stopped. Your message wasn’t sent.')
			} else void act(() => api.cancel(target))
			return
		}
		stopCounts.current.set(target, (stopCounts.current.get(target) ?? 0) + 1)
		setStopRequests((all) => requestStop(all, target, thread))
		if (takeBack) return takeMessageBack(target, takeBack)
		void act(async () => {
			try {
				await api.cancel(target)
			} catch (failure) {
				setStopRequests((all) => clearStop(all, target))
				throw failure
			}
		})
	}
	const sendingHere = outgoing.some(
		(item) =>
			item.owner === draftOwner &&
			item.state === 'sending' &&
			!leftBehind(item) &&
			!delivered(item, thread),
	)
	/** A message this window drew is in this conversation, so it is not an empty one. */
	const drawnHere = outgoing.some(
		(item) => item.owner === draftOwner && !leftBehind(item) && !delivered(item, thread),
	)
	/** One Escape brings one waiting message back; presses meanwhile neither take another nor stop. */
	const recalling = useRef(new Set<string>())
	/** Unread messages not to ask for again: read by now, or the engine could not give one back. */
	const notTakenBack = useRef(new Set<string>())
	/**
	 * With the box empty, Escape first brings back a message that still waits: the newest one sent
	 * into the reply that the model has not read, then the newest one waiting for the reply to end.
	 * `false` when there is none, so that the press goes on to stop.
	 */
	const recallWaiting = (target: string): boolean => {
		if (recalling.current.has(target)) return true
		if ((draftsRef.current[target] ?? '').length > 0 || attached.get(target).length > 0)
			return false
		const live = threadsRef.current[target]
		// One that only a later reply shows as read is still asked for: the engine knows.
		const unread = api.withdrawLiveInput
			? live?.liveInputs
					.filter(
						(item) =>
							(item.status !== 'delivered' || item.assumed) && !notTakenBack.current.has(item.id),
					)
					.at(-1)
			: undefined
		// A parked or unconfirmed row does not send by itself; one open in its row is being edited.
		const queued =
			pendingEditing?.sessionId === target
				? undefined
				: live?.queuedItems
						.filter((item) => !item.paused && !item.uncertain && !item.lost?.length)
						.at(-1)
		if (!unread && !queued) return false
		recalling.current.add(target)
		void atBox(async () => {
			if (unread) {
				let result: LiveWithdrawResult | undefined
				try {
					result = await api.withdrawLiveInput?.(target, unread.id)
				} catch (failure) {
					// Said once: the next press goes on instead of asking for the same one again.
					notTakenBack.current.add(unread.id)
					throw failure
				}
				if (result?.outcome === 'read') {
					// Said once: the next press goes on to what else waits, or stops.
					notTakenBack.current.add(unread.id)
					return notify('Namzu already read that message.')
				}
				// Gone from the reply by another road: there is nothing to say or to stop.
				if (result?.outcome === 'gone') return
				if (result?.outcome === 'withdrawn') {
					const { prompt, pasted } = result
					const typed = draftsRef.current[target] ?? ''
					if (typed.trim() && typed !== prompt) joinInBox(target, typed, prompt)
					else showInBox(target, prompt)
					if (pasted?.length)
						pasteRanges.current.set(
							target,
							pasted.map((range) => ({ ...range, text: prompt.slice(range.start, range.end) })),
						)
					if (activeSession.current === target) input.current?.focus()
					return
				}
				// An engine that cannot give one back: the press does what it would have without it.
				if (!queued) return stopReply(target)
			}
			if (queued) await editQueued(queued.id)
		}).finally(() => recalling.current.delete(target))
		return true
	}
	// Escape brings a waiting message back, and otherwise stops through the same function as the
	// Stop button: the reply, or a message whose reply has not started.
	const escapeStopRef = useRef(() => {})
	escapeStopRef.current = () => {
		if (thread.running && !loading && !restoringTabs) {
			// Pressed right after Enter, before the message has its row, it has nothing to take back
			// yet and must not stop the reply.
			if (
				!isStopping(stopRequests, sessionId, thread) &&
				!recallWaiting(draftOwner) &&
				!joiningReply.current.has(draftOwner)
			)
				stopReply(draftOwner)
		} else if (sendingHere || summarisingByHand.includes(draftOwner)) stopReply(draftOwner)
		// Only an edit that changed nothing yet leaves at a key press.
		else if (editActive && editActive.value === editActive.original) cancelEdit()
	}

	// Hidden while a reply runs or a message is on its way: the transcript is about to change.
	const editorShown = editActive && !thread.running && !sendingHere && (
		<MessageEditor
			key={editActive.messageId}
			editing={editActive}
			ran={thread.timeline
				.slice(
					thread.timeline.findIndex(
						(entry) => entry.kind === 'message' && thread.messages[entry.index] === lastPrompt,
					) + 1,
				)
				.some((entry) => entry.kind === 'tool')}
			refused={refusedEdits.length > 0}
			// Bare Enter saves only where it sends from the box, a key of the person's own for
			// sending among what decides that.
			enterBehavior={
				composerBindings(
					'send-message',
					sheetPlatform(navigator.platform) === 'darwin',
					commandShortcuts,
					composerEnter,
				).includes('Enter')
					? enterBehaviorInUse(commandShortcuts, composerEnter)
					: 'always'
			}
			onChange={(value, pasted) => changeEdit(sessionId, { value, pasted })}
			onSave={saveEdit}
			onCancel={cancelEdit}
		/>
	)
	const editorInPlace = editorShown
		? { messageId: editActive.messageId, files: editActive.files, editor: editorShown }
		: null
	latestSend.current = send
	/** Enter or a send button in the box. Ahead of a project's chat it is for that chat's box. */
	const pressSend = (delivery: 'current' | 'queue' = 'current', stay = false) => {
		// What Enter was pressed on is taken at the key: until the send begins the box can go over to the
		// conversation that was on its way, and the old one is empty then.
		if (typedAhead.enter(delivery)) return
		const pressed = boxNow()
		void atBox(async () => {
			const front = draftOwnerRef.current
			if (front !== pressed.owner && !draftsRef.current[pressed.owner]) {
				const words = draftsRef.current[front] ?? ''
				const over = pressGoneOver(
					pressed,
					{ delivery, ...(stay ? { stay } : {}) },
					{ owner: front, words, edits: draftEditRevisions.current.get(front) ?? 0 },
				)
				if (over) return keepPress(over)
				// Among other words there, they are not what Enter was pressed on.
				if (pressed.words.trim() && words.includes(pressed.words)) return setPlaceDropped(front)
			}
			await send(delivery, undefined, false, undefined, false, stay)
		})
	}
	// A kept press sends once nothing is in its way and `goesByItself` allows it. A change of where
	// it would go ends it too, and so does a failure of what it waited for; Escape and Stop take it
	// back. Words a search of earlier messages only shows are no change: it waits for that to end.
	const choicesNow = heldPress?.choices === undefined ? undefined : pressChoices()
	const recallingHere = queueEditing[draftOwner] ?? false
	// biome-ignore lint/correctness/useExhaustiveDependencies: `draft`, `sending`, `attached.busy`, `attached.files` and `recallingHere` say when to look again; the refs and latestSend are read as they are then.
	useEffect(() => {
		// One that an earlier step of this commit ended is not looked at.
		if (!heldPress || heldPressRef.current !== heldPress) return
		if (searchedDraft === heldPress.owner && searchedDraft === draftOwner) return
		if (
			!goesByItself(heldPress, boxNow()) ||
			choicesNow !== heldPress.choices ||
			(heldPress.running && !thread.running && thread.stopReason !== 'end_turn') ||
			// A conversation that could not be read, or has no place, takes nothing.
			(heldPress.reading && error && !restoreOwed) ||
			(heldPress.place &&
				(chat.failed ||
					JSON.stringify(worktreeOption.worktree ?? null) !== heldPress.place.worktree))
		)
			return endPress(heldPress.owner)
		if (waitsForModel(heldPress, { ...choice, auto: autoRouting.active })) return
		if (
			heldPress.reading &&
			readStillOut({ restoring: restoringTabs, providers: providerReady, files: attached.loaded })
		)
			return
		// Nothing is sent while the pane is on its way, and nothing would say so.
		if (loading || (heldPress.place && placeWaiting)) return
		if (
			heldPress.adding ||
			sendingRef.current.has(draftOwner) ||
			attached.isBusy(draftOwner) ||
			editingQueue.current.has(draftOwner)
		)
			return
		keepPress(undefined)
		const press = pressAfterRead(heldPress, thread, desktopSettings.settings?.followUpBehavior)
		void atBox(() => sendHeld(press, latestSend.current))
	}, [
		heldPress,
		draftOwner,
		draft,
		sending,
		attached.busy,
		attached.files,
		choicesNow,
		recallingHere,
		searchedDraft,
		thread.running,
		thread.stopReason,
		restoringTabs,
		providerReady,
		attached.loaded,
		error,
		placeWaiting,
		loading,
		chat.failed,
		worktreeOption.worktree,
		choice.provider,
		choice.model,
		autoRouting.active,
	])
	// The line stays with its box, also while another is in front, until what it spoke of is gone.
	const droppedSeen = useRef(false)
	useEffect(() => {
		if (!placeDropped || placeDropped !== draftOwner) droppedSeen.current = false
		else if (draft.trim() || attached.files.length) droppedSeen.current = true
		else if (droppedSeen.current) setPlaceDropped(undefined)
	}, [placeDropped, draftOwner, draft, attached.files])
	/** The conversation in front has nothing in it yet: its heading and box stand together. */
	const emptyStage =
		!palConversation &&
		// A conversation a start brings back is never drawn as a new one.
		!restoreBox &&
		!historyPending &&
		thread.messages.length === 0 &&
		// A goal's turn draws no message of the person's, and the conversation has started.
		!thread.running &&
		thread.timeline.length === 0 &&
		!welcomeCard &&
		!drawnHere &&
		!thread.queuedItems.length
	/** The place the box stands on; a stand-in while there is no project, so nothing is read for it. */
	const place = project ?? NO_PLACE
	const greeting = useGreeting(atHome ? 'home' : sessionId)
	useArrivalFocus(
		// The box a start brings back takes the cursor as soon as it shows.
		(!activeTerminal && restoreBox) ||
			(!activeTerminal &&
			!restoreHold &&
			!palConversation &&
			!pageWithoutBox &&
			(atHome || emptyStage)
				? sessionId || (project && !project.isChat ? project.id : NO_PROJECT_DRAFT)
				: undefined),
		input,
		() =>
			context.current.focused &&
			!context.current.frozen &&
			!settingsOpen &&
			!palsPage &&
			!newProjectOpen &&
			railSection === null,
	)
	const retryProject = (item: ProjectView) =>
		void act(async () => {
			// Show connecting at once; the answer replaces it.
			updateProject({ ...item, status: 'connecting', error: undefined })
			try {
				const next = await api.reconnectProject(item.id)
				setStillFailingId(reconnectFailure(next) ? item.id : '')
				updateProject(next)
			} catch (failure) {
				updateProject(item)
				throw failure
			}
		})
	// What stands between a new conversation and its place, in one line above the box.
	const homeNotice =
		chat.failed && standIn ? (
			<HomeNotice text={NO_CHAT_LINE} action="Try again" onAction={chat.retry} />
		) : heldPress?.place && heldPress.owner === draftOwner && online ? (
			<HomeNotice text={PLACE_HELD_LINE} />
		) : placeDropped === draftOwner && !aheadKey ? (
			<HomeNotice text={asSent(PLACE_DROPPED_LINE)} />
		) : !homeShown || !project ? undefined : stage === 'error' && project.missing ? (
			<HomeNotice
				text={`${project.name} can’t be found.`}
				action="Locate folder"
				onAction={() => {
					void act(() =>
						api.locateProject ? locateProject(project, draftOwner) : openProject(draftOwner),
					)
				}}
			/>
		) : stage === 'error' ? (
			<HomeNotice
				text={`Namzu couldn’t open ${project.name}.`}
				action="Try again"
				onAction={() => retryProject(project)}
			/>
		) : stage === 'gate' && project.status === 'ready' ? (
			<HomeNotice
				text={`${project.name} needs your permission.`}
				action="Review folder access"
				onAction={() => setFolderAccess({ projectId: project.id })}
			/>
		) : undefined
	const offlineLine =
		heldSend?.owner === draftOwner && !online ? (
			<output className="composer-offline">{HELD_LINE}</output>
		) : droppedHold === draftOwner && draft.trim() && !aheadKey ? (
			<output className="composer-offline">{HOLD_DROPPED_LINE}</output>
		) : !online ? (
			<output className="composer-offline">{OFFLINE_LINE}</output>
		) : undefined
	// Only this window holds the changed words of a message being edited: a restart would lose them.
	const editUnderWay = Object.entries(editing).some(
		([owner, edit]) =>
			edit.value !== edit.original &&
			threads[owner]?.messages
				.filter((message) => message.role === 'user' && !message.unsent && !message.hidden)
				.at(-1)?.messageId === edit.messageId,
	)
	// A message promised for when the connection is back, still being handed over, or drawn and not yet
	// kept by the app, is not anyone's but this window's; nor are words typed ahead of a project's chat.
	// Emptying its box takes a promise back.
	useUnsavedWork(editUnderWay, 'An edit of your last message')
	useUnsavedWork(
		Object.values(sending).some(Boolean) ||
			onlyInThisWindow(outgoing) ||
			Boolean(aheadKey && drafts[aheadKey]?.trim()),
		'A message that hasn’t been handed over yet',
	)
	useUnsavedWork(
		heldSend !== undefined &&
			(Boolean(heldSend.command) ||
				Boolean(drafts[heldSend.owner]?.trim()) ||
				attached.get(heldSend.owner).length > 0),
		'A message set to send after the reply, which won’t be sent by itself',
	)
	// A message held behind a reply outlives that reply only when it ends well: after a Stop or a
	// failure nothing goes out by itself. Files still being read say nothing yet.
	const changedSinceHeld =
		heldSend !== undefined &&
		attached.loaded &&
		(!(heldSend.command === undefined ? goesByItself : boxUnchanged)(heldSend, boxNow()) ||
			pressChoices() !== heldSend.choices ||
			(thread.running
				? !heldSend.running || isStopping(stopRequests, sessionId, thread)
				: heldSend.running && thread.stopReason !== 'end_turn'))
	// biome-ignore lint/correctness/useExhaustiveDependencies: `act` is a fresh closure each render; the send itself is read through latestSend.
	useEffect(() => {
		// Words a search shows are not the draft: a held message waits for the search to end.
		if (searchedDraft === draftOwner) return
		const step = releaseHeld({
			online,
			held: heldSend?.owner,
			draftOwner,
			changed: changedSinceHeld,
			filesKnown: attached.loaded && !attached.isBusy(draftOwner),
		})
		if (step !== 'send' && step !== 'drop') return
		setHeldSend(undefined)
		if (step === 'drop') setDroppedHold(heldSend?.owner)
		else {
			const delivery = heldSend?.delivery
			const stay = heldSend?.stay
			const command = heldSend?.command
			void atBox(() =>
				latestSend.current(delivery, command, false, undefined, false, stay, command !== undefined),
			)
		}
	}, [
		online,
		heldSend,
		draftOwner,
		changedSinceHeld,
		attached.loaded,
		attached.busy,
		searchedDraft,
	])

	// Quick Entry: what the global box sent starts a conversation of its own, where the box said it
	// would. The steps wait for each render in between, and only that conversation is filled or sent.
	const [quickEntry, setQuickEntry] = useState<{
		item: QuickEntryItem
		stage: 'new' | 'creating' | 'fill' | 'attaching' | 'send'
		target?: string
	} | null>(null)
	const quickQueue = useRef<QuickEntryItem[]>([])
	/** The box as Quick Entry filled it: Enter was pressed on that, and on nothing written since. */
	const quickFilled = useRef<BoxHeld>(undefined)
	// A message asked to be tried again is picked up by the steps below.
	const [quickRetries, setQuickRetries] = useState(0)
	const unsentQuickEntries = useUnsentQuickEntries()
	/**
	 * Gives a conversation files one at a time, so that what it takes is told apart from what it
	 * does not: returns those it did not take.
	 */
	const addQuickFiles = async (target: string, files: AttachmentInput[]) => {
		const missing: AttachmentInput[] = []
		if (!attached.get(target).length) await attached.reload(target).catch(() => undefined)
		for (const file of files) {
			const before = attached.get(target).length
			await attached
				.addTo(target, [file])
				.catch((failure: unknown) => showError(failure, 'add the files'))
			if (attached.get(target).length <= before) missing.push(file)
		}
		return missing
	}
	const voiceRequested = useRef(false)
	const voiceRef = useRef({ voice, listening, hasConversation: Boolean(sessionId) })
	voiceRef.current = { voice, listening, hasConversation: Boolean(sessionId) }
	const startNextQuickEntry = useCallback(() => {
		if (quickEntry) return
		const item = quickQueue.current.shift()
		if (item) setQuickEntry({ item, stage: 'new' })
	}, [quickEntry])
	const startVoiceRequest = useCallback(() => {
		if (!voiceRequested.current) return
		input.current?.focus()
		const { voice: controls, listening: engine, hasConversation } = voiceRef.current
		// Not ready yet (window still opening, engine loading): keep the request for the retry below.
		if (controls.phase !== 'off') {
			voiceRequested.current = false
			// The saved choice says whether a first message is needed, so it is read first.
		} else if (controls.way && micAvailable({ voice: controls, engine, hasConversation })) {
			voiceRequested.current = false
			controls.toggle()
		}
	}, [])
	// Menu and tray rows chosen for this window, run one at a time once it can take them.
	const menuQueue = useRef<MenuCommand[]>([])
	const [menuRequests, setMenuRequests] = useState(0)
	const settingsAsked = useRef<{ section?: SettingsSection; focusId?: string }>(undefined)
	useEffect(() => {
		// A window just opened does not know its projects yet: "New conversation" waits for them.
		if (!menuRequests || loading || frozen || !projectsLoaded) return
		const settings = settingsAsked.current
		settingsAsked.current = undefined
		if (settings) openSettingsRef.current(settings.section, settings.focusId)
		const command = menuQueue.current.shift()
		if (!command) return
		runMenuCommandRef.current(command)
		if (menuQueue.current.length) setMenuRequests((count) => count + 1)
	}, [menuRequests, loading, frozen, projectsLoaded])
	pullPendingRef.current = () => {
		// One pane answers for the window: the one the person is in.
		if (!context.current.focused) return
		void api?.takePendingEntries?.().then(
			(pending) => {
				if (!pending || !mounted.current) return
				if (pending.commands) menuQueue.current.push(...pending.commands)
				if (pending.conversation) {
					keepRunName(runNoticeSessions.current, pending.conversation, pending.task, pending.folder)
					setNoticeConversation({ id: pending.conversation })
				} else if (pending.task)
					window.dispatchEvent(
						new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name: pending.task } }),
					)
				if (pending.settings) settingsAsked.current = pending.settings
				if (pending.commands || pending.settings) setMenuRequests((count) => count + 1)
				quickQueue.current.push(
					...pending.quickEntries.map((entry) =>
						typeof entry === 'string' ? { text: entry } : entry,
					),
				)
				// Says again what waits behind the one being sent.
				if (pending.quickEntries.length) setQuickRetries((count) => count + 1)
				for (const entry of pending.unsent ?? []) keepUnsent(entry)
				if (pending.computerUse) {
					computerUseRequested.current = true
					// Dropped when it cannot open soon, so that it does not open much later by itself.
					window.setTimeout(() => {
						computerUseRequested.current = false
					}, VOICE_REQUEST_WAIT_MS)
					setComputerUseRequests((count) => count + 1)
				}
				if (pending.voice) {
					voiceRequested.current = true
					// A request that never becomes possible is dropped, so it cannot start the microphone much later.
					window.setTimeout(() => {
						voiceRequested.current = false
					}, VOICE_REQUEST_WAIT_MS)
				}
				startNextQuickEntry()
				startVoiceRequest()
			},
			() => undefined,
		)
	}
	// A window opened by a shortcut asks once it is up; one already open is told by an event.
	useEffect(() => {
		pullPendingRef.current()
	}, [])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the queue is a ref; the count says it changed.
	useEffect(() => {
		const waiting: HeldQuickEntry[] = quickQueue.current.map((item) => ({ item, onTheWay: true }))
		if (quickEntry) {
			const { item, stage, target } = quickEntry
			waiting.unshift({
				item,
				onTheWay: true,
				...(target ? { target } : {}),
				...(target && stage !== 'send' && item.files ? { missing: item.files } : {}),
			})
		}
		holdOnTheWay(group.id, waiting, api?.holdQuickEntries)
	}, [api, group.id, quickEntry, quickRetries])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the draft writer, the attachments and the notice are fresh closures each render; the stages drive this.
	useEffect(() => {
		// Sent without a place while the project in front was still connecting: that one is its place,
		// also when another is opened before it is there.
		const front =
			projectsLoaded && projectId
				? normalConversationProject(projects, projectId, previousNormalProject.current)
				: undefined
		if (front?.status === 'connecting') {
			const placed = (item: QuickEntryItem) =>
				item.projectId === undefined ? { ...item, projectId: front.id } : item
			quickQueue.current = quickQueue.current.map(placed)
			if (quickEntry?.stage === 'new' && quickEntry.item.projectId === undefined)
				return setQuickEntry({ ...quickEntry, item: placed(quickEntry.item) })
		}
		if (!quickEntry) {
			if (quickQueue.current.length > 0 && !loading && !context.current.frozen)
				startNextQuickEntry()
			return
		}
		const { item, stage, target } = quickEntry
		if (stage === 'creating' || stage === 'attaching') return
		if (loading || context.current.frozen) return
		if (stage === 'new') {
			// A window just opened may not have the named project connected yet.
			const named = projects.find((entry) => entry.id === item.projectId)
			if (!projectsLoaded || named?.status === 'connecting') return
			setQuickEntry({ item, stage: 'creating' })
			setSettingsOpen(false)
			let made: string | undefined
			void act(async () => {
				made = await newConversation({ projectId: item.projectId })
			}).then(() => {
				if (made) setQuickEntry({ item, stage: 'fill', target: made })
				else {
					setQuickEntry(null)
					keepUnsent({ item })
				}
			})
			return
		}
		if (!target) return
		if (stage === 'fill') {
			// A file the conversation already reaches is named by its path, as one dropped in the box is.
			const named = item.files?.flatMap((file) => (file.live ? [file.live] : [])) ?? []
			if (named.length) {
				const text = formatReferenceDraft(
					item.text,
					named.map((file) => liveReference(file.path, file.folder ? 'folder' : 'file')),
				)
				const copies = item.files?.filter((file) => !file.live)
				setQuickEntry({ item: { ...item, text, files: copies }, stage, target })
				return
			}
			changeDraft(target, item.text)
			// Brought as a message, so it never lands on a command line.
			markCommand(viewState, target, false)
			// What was typed in the box is the person's: its "/name" may run. What was pasted there is
			// material, as it is when pasted into the message box.
			if (item.typedCommand) commandDrafts.current.set(target, { draft: item.text })
			quickFilled.current = {
				owner: target,
				words: item.text,
				edits: draftEditRevisions.current.get(target) ?? 0,
			}
			let ranges: readonly PasteRange[] = []
			for (const stretch of item.pasted ?? []) {
				const words = stretch.trim()
				const at = words ? item.text.indexOf(words) : -1
				if (at >= 0) ranges = addPaste(ranges, item.text, at, words)
			}
			if (ranges.length) pasteRanges.current.set(target, ranges)
			const files = item.files
			if (!files?.length) {
				setQuickEntry({ item, stage: 'send', target })
				return
			}
			setQuickEntry({ item, stage: 'attaching', target })
			void addQuickFiles(target, files).then((missing) => {
				// A message never goes with less than the person brought.
				if (!missing.length) setQuickEntry({ item, stage: 'send', target })
				else {
					setQuickEntry(null)
					keepUnsent({ item, target, missing })
				}
			})
		} else if (target !== draftOwner) {
			setQuickEntry(null)
			keepUnsent({ item, target })
		} else {
			const filled = quickFilled.current
			const kept = filled !== undefined && boxUnchanged(filled, boxNow())
			// A new conversation reads its saved choices and attachments for a moment; sending before
			// that ends would do nothing. Wait for them. When they never come (no model connected, say),
			// the timer below lets go and the message stays in the box.
			if (
				kept &&
				!quickEntryReadyToSend({
					savedChoicesLoading: savedSettings.loading,
					attachmentsLoaded: attached.loaded,
					hasModel: Boolean(choice.provider),
					modelReady: providerReady,
				})
			)
				return
			setQuickEntry(null)
			// Only what Quick Entry brought goes by itself: what was written, added or taken out since is
			// for the person to send. An empty box was sent or cleared by them.
			const others =
				filesInBox(attached.get(draftOwner), outgoingRef.current, draftOwner).length -
				(item.files?.length ?? 0)
			if (attached.isBusy(draftOwner) || others > 0)
				notify(
					asSent(
						'Quick Entry message not sent: another file is in the message box. Press Enter to send all of it.',
					),
					{ tone: 'warning' },
				)
			else if (kept && others === 0) void atBox(() => latestSend.current())
			else if (boxNow().words.trim())
				notify(asSent('Quick Entry message not sent. Press Enter to send it.'), { tone: 'warning' })
		}
	}, [
		api,
		quickEntry,
		quickRetries,
		loading,
		projects,
		projectsLoaded,
		draft,
		draftOwner,
		act,
		newConversation,
		startNextQuickEntry,
		savedSettings.loading,
		attached.loaded,
		choice.provider,
		providerReady,
	])
	const quickEntryStage = quickEntry?.stage
	useEffect(() => {
		if (quickEntryStage !== 'send') return
		const timer = window.setTimeout(() => {
			setQuickEntry((current) => (current?.stage === 'send' ? null : current))
			notify(asSent('Quick Entry message not sent. Press Enter to send it.'), { tone: 'warning' })
		}, QUICK_ENTRY_WAIT_MS)
		return () => window.clearTimeout(timer)
	}, [quickEntryStage, asSent])
	// Where a new conversation from here would be, for the box to show before anything is typed.
	const quickEntryPlace =
		projectId && !project?.isChat
			? normalConversationProject(projects, projectId, previousNormalProject.current)?.id
			: undefined
	useEffect(() => {
		if (focused && projectsLoaded)
			void api?.setQuickEntryDestination?.(quickEntryPlace ?? null).catch(() => undefined)
	}, [api, focused, projectsLoaded, quickEntryPlace])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a waiting voice request tries again when the conversation, the voice engine or the saved choice changes.
	useEffect(() => {
		if (voiceRequested.current) startVoiceRequest()
	}, [startVoiceRequest, sessionId, listening.state, voice.way])
	writeEarly.current = (words, to) => {
		// Another pane has it, or none yet: a copy of its box here would be saved over that one's.
		if (to !== undefined && !paneSaves(to)) return placelessWords.keep(to, words)
		const front = draftOwnerRef.current
		const owner = to ?? typedAhead.shownIn(front) ?? front
		void boxWords(owner)
			.catch(() => '')
			.then(() => {
				const { text, references } = readReferenceDraft(draftsRef.current[owner] ?? '')
				typedAheadPorts.current.write(owner, formatReferenceDraft(text + words, references))
			})
	}
	useEarlyKeys(earlyKeys, {
		owner: draftOwner,
		tabs: group.tabs,
		ready: Boolean(aheadKey) || draftsRef.current[draftOwner] !== undefined,
		load: (owner) => void boxWords(owner).catch(() => undefined),
		allowed: () => context.current.focused && !context.current.frozen && !settingsOpen,
		field: () => input.current,
		opens: !error || restoreOwed,
		notSent: setPlaceDropped,
		write: (owner, words) => writeEarly.current(words, owner),
	})
	// With nothing selected, what is typed goes into this pane's message box.
	useTypeToWrite({
		enabled: desktopSettings.settings?.typeToWrite === true && focused && !frozen && !settingsOpen,
		pane: paneRoot,
		box: input,
	})
	// Dictation: the chosen keys start and stop voice input while typing in the message box.
	const dictationChoice = desktopSettings.settings?.dictationShortcut ?? 'ctrl-d'
	useEffect(() => {
		if (dictationChoice === 'off') return
		const onKey = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				!dictationPressed(dictationChoice, event, macPlatform)
			)
				return
			// Every pane of a split listens: only the one the keys were pressed in answers.
			if (!(event.target instanceof Element) || !paneRoot.current?.contains(event.target)) return
			if (!event.target.closest('.composer-input')) return
			event.preventDefault()
			const { voice: controls, listening: engine, hasConversation } = voiceRef.current
			if (controls.phase !== 'off' || micAvailable({ voice: controls, engine, hasConversation }))
				controls.toggle()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [dictationChoice, macPlatform])

	// Escape cancels a dictation before it does anything else, so it never stops a reply instead.
	const dictating = voice.taking === 'dictate' && voice.phase !== 'off'
	useEffect(() => {
		if (!dictating) return
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
			if (!context.current.focused) return
			// A dialog, a menu or the box's own list is closed first.
			const over =
				'[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-autocomplete]'
			if (event.target instanceof Element && event.target.closest(over)) return
			event.preventDefault()
			event.stopImmediatePropagation()
			voiceRef.current.voice.cancel()
		}
		window.addEventListener('keydown', onKey, true)
		return () => window.removeEventListener('keydown', onKey, true)
	}, [dictating])

	/** Asks the newest reply's question again, exactly as it was typed. */
	const retryable = retryableReply(thread)
	/**
	 * `command` says the message ran one; transcript text is never read as a new command. `pasted`
	 * is what of it was pasted. `replaces` names the message an edited one takes the place of.
	 * `again` sends an unsent message once more: from the press it is drawn where it will stand.
	 */
	const retryReply = async (
		prompt: string,
		{
			command,
			pasted,
			replaces,
			again,
			inFolder,
			files,
		}: {
			command?: boolean
			pasted?: { start: number; end: number }[]
			replaces?: string
			again?: boolean
			inFolder?: boolean
			/** Present for an edit sent from the message itself: the files that message carried. */
			files?: AttachmentView[]
		} = {},
	) => {
		const edit = files !== undefined && replaces !== undefined
		if (
			context.current.frozen ||
			thread.running ||
			loading ||
			restoringTabs ||
			!sessionId ||
			!project?.trusted ||
			project.status !== 'ready' ||
			!choice.provider ||
			!providerReady ||
			sendingRef.current.has(sessionId)
		)
			return
		const target = sessionId
		const route = { ...choice }
		// The text of a message that failed is back in the box. It stays there until this one is
		// admitted: a refusal before that has nothing to put back.
		const admission = {
			prompt,
			editRevision: draftEditRevisions.current.get(target) ?? 0,
			restored: false,
			started: false,
		}
		let submitted = false
		sendingRef.current.add(target)
		setSending((all) => ({ ...all, [target]: true }))
		follow.current = true
		transcriptScroll.pinNow()
		const echo: OutgoingMessage | undefined = again
			? {
					id: crypto.randomUUID(),
					owner: target,
					text: prompt,
					at: Date.now(),
					attachments: files ?? [],
					...(pasted?.length
						? {
								pasted: pasted.map((range) => ({
									...range,
									text: prompt.slice(range.start, range.end),
								})),
							}
						: {}),
					...(command ? { command: true as const } : {}),
					...(replaces ? { replaces } : {}),
					state: 'sending',
					// An edit is written in the message itself, so the box is not its to empty.
					// A command line holding the same words is not that message.
					again: {
						box: !edit && draftsRef.current[target] === prompt && !holdsCommand(viewState, target),
					},
				}
			: undefined
		if (echo) {
			// Its row is on screen already: it changes place without a second entrance.
			recordSent(echo.id, echo.at, { replaces, drawn: true })
			changeOutgoing((all) => [...all, echo])
			if (echo.again?.box) {
				// Only what is shown: the saved draft keeps the words until the engine has them.
				draftsRef.current[target] = ''
				setDrafts((all) => ({ ...all, [target]: '' }))
			}
		}
		try {
			await applyRoute(target, route, autoRouting.active)
			// Stopped meanwhile: the Stop has already given the message back.
			if (echo && stoppedSends.current.has(echo.id)) return
			draftAdmissions.current.set(target, admission)
			if (echo)
				changeOutgoing((all) =>
					all.map((item) => (item.id === echo.id ? { ...item, handedOver: true } : item)),
				)
			const worktree = inFolder ? {} : worktreeOption
			const options = {
				...settings,
				effort: effortToSend(capabilities, settings.effort),
				// An edit names the files it showed, so one that lost any is not sent.
				attachmentIds: edit ? files.map((file) => file.id) : [],
				...(command ? { command: true } : {}),
				...(pasted?.length ? { pasted } : {}),
				...(echo ? { submissionId: echo.id } : {}),
			}
			await whileMaking(target, Boolean(worktree.worktree), async () => {
				if (edit) return api.editLastMessage?.(target, replaces, prompt, options)
				return api.send(target, prompt, {
					...worktree,
					...options,
					...(replaces ? { replaces } : {}),
				})
			})
			submitted = true
			if (echo) window.setTimeout(() => dropOutgoing(echo.id), 5_000)
			if (
				!edit &&
				draftsRef.current[target] === prompt &&
				!holdsCommand(viewState, target) &&
				!admission.restored &&
				admission.editRevision === (draftEditRevisions.current.get(target) ?? 0)
			) {
				draftsRef.current[target] = ''
				setDrafts((all) => ({ ...all, [target]: '' }))
			}
		} catch (failure) {
			if (!echo) throw failure
			giveBack(echo.id)
			if (!stoppedSends.current.has(echo.id)) throw failure
		} finally {
			if (!submitted) draftAdmissions.current.delete(target)
			sendingRef.current.delete(target)
			setSending((all) => ({ ...all, [target]: false }))
		}
		return submitted
	}

	/** The file open in the pane, where a link led to it and this conversation can be asked for it. */
	const linkedFile =
		sessionId &&
		project?.trusted &&
		project.status === 'ready' &&
		panelTabs.tabs.some((tab) => tab.kind === 'file' && tab.path === activePath && tab.linked) &&
		activePath &&
		offersFinding(activePath)
			? activePath
			: undefined
	const askForGoneFile = (path: string) => {
		const asked = { owner: sessionId, path }
		setFinding({ ...asked, sending: true })
		void act(async () => {
			const refused = sendRefusal()
			if (refused) throw new Error(refused)
			await sendWords(findFileMessage(path), true)
		}).finally(() =>
			setFinding((now) =>
				now?.owner === asked.owner && now.path === path ? { ...asked, sending: false } : now,
			),
		)
	}
	const findOffer: FindOffer | undefined = linkedFile
		? {
				busy:
					finding?.owner === sessionId &&
					finding.path === linkedFile &&
					(finding.sending || thread.running),
				ask: () => askForGoneFile(linkedFile),
			}
		: undefined

	/** Reviews run where the project's repository is read. */
	const canReview = Boolean(
		api.projectReview &&
			!palConversation &&
			!project?.isChat &&
			project?.trusted &&
			project.status === 'ready',
	)
	/** Why words cannot be sent from here just now; nothing when they can. */
	const sendRefusal = () =>
		!choice.provider || !providerReady
			? (palUnread && palsError) || 'No model is connected. Connect one first.'
			: !autoRouting.active && blockedFor(choice)
				? modelRefusal(activeProviders)
				: context.current.frozen ||
						loading ||
						restoringTabs ||
						!attached.loaded ||
						savedSettings.loading ||
						harnessBusy ||
						sendingRef.current.has(draftOwner)
					? 'This conversation is not ready yet. Try again in a moment.'
					: holdsSend({
								online,
								providerVia: activeProviders.available.find((item) => item.id === choice.provider)
									?.via,
							})
						? 'There is no connection. Try again when it is back.'
						: undefined
	/** Sends words the box does not hold: at once, or as a waiting message while a reply runs. */
	const sendWords = async (
		words: string,
		inFolder?: boolean,
		pasted?: { start: number; end: number }[],
	) => {
		if (!thread.running) return retryReply(words, { again: true, inFolder, pasted })
		await api.send(sessionId, words, {
			...settings,
			...(pasted ? { pasted } : {}),
			effort: effortToSend(capabilities, settings.effort),
			attachmentIds: [],
		})
	}
	const startReview = async (target: ReviewTargetView): Promise<string | undefined> => {
		if (!canReview || !project) return 'This project is not ready for a review.'
		const refused = sendRefusal()
		if (refused) return refused
		const reply = await api.projectReview?.(workAt.id ?? project.id, target)
		if (!reply) return 'This version of Namzu cannot review from the app.'
		if ('reason' in reply) return reply.reason
		if (reply.comparison) storeReviews(writeReviews(reviews, reply.prompt, reply.comparison))
		// The review is of what this folder holds now, which a worktree made for it would not.
		if (sessionId) return void (await sendWords(reply.prompt, true))
		// From the new conversation screen: the review is its first message.
		setReviewAsk(undefined)
		void atBox(() => send('current', reply.prompt, true))
	}
	const openReview = (target?: ReviewTargetView) =>
		setReviewAsk({
			owner: sessionId,
			target,
			from: document.activeElement as HTMLElement | null,
		})
	/** The files the reviewed comparison lists, removed and renamed ones among them. */
	const reviewedFiles = async (comparison: ReviewComparisonView) => {
		const view =
			comparison.kind === 'uncommitted'
				? await workingTree?.changes()
				: await workingTree?.compare?.({ op: 'changes', base: comparison })
		return view && 'files' in view ? view.files : []
	}
	/** A finding's place, in Changes on what was reviewed; a file that did not change opens itself. */
	const openFinding = async (comparison: ReviewComparisonView, path: string, line?: number) => {
		const files = await reviewedFiles(comparison)
		const renamed = files.find((item) => item.oldPath === path)
		const file = files.find((item) => item.path === path) ?? renamed
		if (!file) return openLinkedFile(path, line)
		openReference({
			path: file.path,
			start: line ?? 1,
			end: line ?? 1,
			excerpt: '',
			// A removed line, and a line under the old name, are on the old side.
			side: file.status === 'deleted' || file.path !== path ? 'old' : 'new',
			comparison: comparisonOf(comparison),
		})
	}
	const reviewRef = useRef({ openFinding, reviewedFiles })
	reviewRef.current = { openFinding, reviewedFiles }
	findingsAsk.current = {
		...(sessionId && !externalHarness
			? {
					send: async (words: string, pasted: { start: number; end: number }[]) => {
						// A send that cannot start says so, or the finding would stay marked as being fixed.
						const refused = sendRefusal()
						if (refused) throw new Error(refused)
						await sendWords(words, true, pasted)
					},
				}
			: {}),
		...(canReview ? { review: startReview } : {}),
		open: (comparison, path, line) =>
			void openFinding(comparison, path, line).catch(() => openLinkedFile(path, line)),
		failed: (message) => notify(message, { tone: 'error' }),
	}
	const reviewLinks = useCallback(
		(asked: string, files: ProjectFiles): ProjectFiles | undefined => {
			const record = reviews.find((item) => item.message === messageKey(asked))
			if (!record) return undefined
			return {
				...files,
				// A finding may cite a file the change removed or renamed, which the folder no longer has.
				resolve: async (refs) => {
					const found = await files.resolve(refs)
					const missing = refs.filter((ref) => !found.has(ref))
					if (!missing.length) return found
					const changed = await reviewRef.current.reviewedFiles(record.comparison).catch(() => [])
					const all = new Map(found)
					for (const ref of missing) {
						const place = citedPlace(ref)
						// A commit reviewed earlier may name a file the folder has lost since.
						if (changed.some((file) => file.path === place.path || file.oldPath === place.path))
							all.set(ref, { ref, ...place })
					}
					return all
				},
				open: (path, line, system, root) => {
					if (system) return openLinkedFile(path, line, system, root)
					reviewRef.current
						.openFinding(record.comparison, path, line)
						.catch(() => openLinkedFile(path, line, system, root))
				},
			}
		},
		[reviews, openLinkedFile],
	)
	startThreadsRef.current = async (message, one) => {
		// Every way this can not be sent is said: a press must not do nothing.
		if (thread.running) throw new Error('Wait for the reply to finish.')
		if (!thread.retryClosable && (thread.retry || thread.retryNotice || thread.reason === 'paused'))
			throw new Error('The last reply stopped early. Finish or close it first, then press Start.')
		if (context.current.frozen || loading || restoringTabs || !sessionId)
			throw new Error('This conversation is not ready yet. Press Start again in a moment.')
		if (!project?.trusted || project.status !== 'ready')
			throw new Error('This project is not ready. Open it again, then press Start.')
		if (!choice.provider || !providerReady)
			throw new Error('No model is connected. Connect one, then press Start.')
		follow.current = true
		transcriptScroll.pinNow()
		// Named here, so the sentence settles in the transcript like any message the person sends.
		const submissionId = crypto.randomUUID()
		recordSent(submissionId, Date.now())
		const messageId = `live:${submissionId}`
		setAwaitedThread(
			one
				? {
						owner: sessionId,
						messageId,
						generation: navigation.current,
						stops: stopCounts.current.get(sessionId) ?? 0,
						panes: openPanes,
					}
				: undefined,
		)
		try {
			await applyRoute(sessionId, { ...choice }, autoRouting.active)
			await api.send(sessionId, message, {
				...settings,
				effort: effortToSend(capabilities, settings.effort),
				attachmentIds: [],
				submissionId,
			})
		} catch (failure) {
			setAwaitedThread((request) => (request?.messageId === messageId ? undefined : request))
			throw failure
		}
	}

	/** A suggested task in a conversation of its own, started without leaving this one. */
	const startTaskElsewhere = async (from: ProjectView, prompt: string, worktree: boolean) => {
		let place = from
		if (place.isChat && api.openChat) {
			place = await api.openChat()
			updateProject(place)
		}
		const view = await api.newConversation(place.id, {
			background: true,
			...(worktree ? { worktree: {} } : {}),
		})
		// What its reply asks to open beside itself waits here for the person to go to it.
		seenHere.current.add(view.id)
		setConversations((all) => [view, ...all.filter((item) => item.id !== view.id)])
		setThreads((all) => ({ ...all, [view.id]: emptyThread() }))
		// Full access was chosen for this conversation; the new one is asked anew.
		const mode = settings.permissionMode && currentReviewMode(settings.permissionMode)
		const options = {
			...settings,
			permissionMode: mode === 'bypass' ? undefined : mode,
			effort: effortToSend(capabilities, settings.effort),
		}
		const route = { ...choice }
		const autoNow = autoRouting.active
		await savedSettings.save(view.id, keepAuto({ choice: route, options }))
		await savedSettings.applyModel(view.id, () => applyRoute(view.id, route, autoNow))
		await api.send(view.id, prompt, {
			...options,
			attachmentIds: [],
			submissionId: crypto.randomUUID(),
		})
	}

	/**
	 * Opens the thread the person just started beside the chat, once, and only where that takes
	 * nothing from what they are doing or reading. Otherwise it is forgotten: its card opens it.
	 */
	const openStartedThread = (row: ThreadRow | undefined) => {
		const request = awaitedThread
		setAwaitedThread(undefined)
		if (!row || !request || request.owner !== sessionId) return
		if (
			request.generation !== navigation.current ||
			request.stops !== (stopCounts.current.get(sessionId) ?? 0)
		)
			return
		if (!headerActionsVisible || !follow.current || openedAgent) return
		if (sideChat?.sessionId === sessionId) return
		// The project panel gives way only as an idle list: its Context holds what is being read or
		// written there, and a search is something the person is doing.
		if (
			document.querySelector(
				'[data-project-threads-panel] :is(#project-tabpanel-context, input[type="search"]:not(:placeholder-shown))',
			)
		)
			return
		if (
			document.querySelector('[role="dialog"]:not(.toast-root), [role="alertdialog"], dialog[open]')
		)
			return
		if (
			draftsRef.current[sessionId]?.trim() ||
			filesInBox(attached.get(sessionId), outgoingRef.current, sessionId).length > 0
		)
			return
		// It opens beside the chat or not at all: never over it, and no open pane gives way to it.
		const room = paneRoot.current?.clientWidth ?? 0
		const fitted = fitPanes(
			{
				...(detailsOpen ? paneLayout : { ...paneLayout, columns: [], maximised: undefined }),
				sessionWanted: true,
			},
			room,
			paneRoot.current?.clientHeight ?? window.innerHeight,
		)
		if (columnCapacity(room) === 0 || fitted.yielded || fitted.session.mode !== 'dock') return
		setAgentPane({
			owner: sessionId,
			child: row.id,
			label: row.title,
			...(row.name ? { thread: row.name } : {}),
		})
	}

	/** What a workflow's card and its row may do: stop the run, or pick a stopped one up again. */
	const workflowActions = {
		pending: pendingStops,
		stop: (runId: string) => {
			const owner = sessionId
			const generation = navigation.current
			const refresh = refreshJobs.current
			return askToStop(
				runId,
				{ asked: setStoppingJobs, pending: setPendingStops },
				() => api.stopJob(owner, runId),
				(action) => act(() => runJobAction(owner, generation, action)),
				async () => refresh?.(),
			)
		},
		skipAgent: (runId: string, index: number) => {
			const owner = sessionId
			const generation = navigation.current
			const refresh = refreshJobs.current
			return act(() =>
				runJobAction(owner, generation, async () => {
					await api.skipWorkflowAgent?.(owner, runId, index)
					await refresh?.()
				}),
			)
		},
		continueRun: (run: WorkflowRunView) => {
			void retryReply(continueMessage(run)).catch((failure) =>
				showError(failure, 'continue the workflow'),
			)
		},
	}

	// The pane's strip in order (terminals included) and the tab in front.
	const stripIds = terminalGroup ? terminalGroup.order : group.tabs
	const frontTabId = activeTerminal?.id ?? activeConversationTab
	const activateTab = (id: string) =>
		void onAction({ kind: 'activate', groupId: group.id, tabId: id }).catch((failure) =>
			showError(failure, 'switch tabs'),
		)
	/** A tab that is open already comes to the front: what an older press was opening does not follow. */
	const endOpening = () => {
		if (!openingAnother(group.activeTabId)) return
		turnBack(setOut({ keeps: draftOwnerRef.current }))
		// A project still owed comes once the terminal chosen now is gone from the front.
		if (paneWay.current.owed) paneWay.current.owed.behind = true
	}
	const showTerminal = (id: string) => {
		endOpening()
		activateTab(id)
	}
	const showConversationTab = (view: ConversationView) => {
		// Behind a terminal a conversation is already open; the one a home or a project's own page
		// holds is not yet.
		const behind =
			activeTerminal && !homeOverTabs && view.id === group.activeTabId && !paneWay.current.leadsTo
		if (!behind) void act(() => openConversation(view))
		else if (openingAnother(view.id)) stayWith(view)
		else activateTab(view.id)
	}
	const showTab = (id: string) => {
		if (terminalById.has(id)) return showTerminal(id)
		const view = conversations.find((item) => item.id === id)
		if (!view?.projectId) {
			// Not listed yet: it waits for its project, as its row in the sidebar does.
			const saved = savedViews.find((item) => item.id === id)
			if (saved?.projectId) openWhenListed(saved, 'projects')
			return
		}
		showConversationTab(view)
	}
	// Returns whether the chord meant something here, so an inert chord stays the browser's.
	// Closing a pane never written in that holds words or attachments asks first; everything else closes.
	const closeConversationTab = (tabId: string): Promise<unknown> => {
		const view =
			conversations.find((item) => item.id === tabId) ??
			savedViews.find((item) => item.id === tabId)
		if (
			view &&
			holdsDiscardableDraft({
				view,
				thread: threads[tabId],
				draft: drafts[tabId] ?? '',
				attachmentCount: attached.get(tabId).length,
			})
		) {
			removalTrigger.current =
				document.activeElement instanceof HTMLElement ? document.activeElement : null
			setDiscardingDraft(view)
			return Promise.resolve()
		}
		// The box of what comes to the front gets the cursor.
		heldKeyboard.release()
		return onAction({ kind: 'close', groupId: group.id, tabId, remember: true })
	}
	// With the strip hidden the chords step through the conversation in front (and the one behind a
	// terminal), the terminals, and blank conversations kept for unsent work, which have no sidebar
	// row. Tabs that a sidebar row opens (an upgrader's saved tabs) are not stepped through.
	const chordIds = (): readonly string[] =>
		showTabsRef.current
			? stripIds
			: visibleChordTabs({
					tabs: stripIds,
					front: frontTabId,
					behind: group.activeTabId || sessionId,
					terminals: new Set(terminalById.keys()),
					conversations,
				})
	// The sidebar's conversations in the order it shows them: what the keys walk when no tab does.
	const shownSidebarRows = (fromRecents = false) => {
		// A conversation can be listed twice (recent, and under its project). It is one stop: stepping
		// by row would never get past it. The stop is the Recents row when that list opened it.
		const seen = new Set<string>()
		const rows = [
			...document.querySelectorAll<HTMLElement>(
				'[data-app-sidebar] [data-thread-item][data-session-id]',
			),
		]
		const recent = new Set(
			rows.filter((row) => row.closest('.sidebar-recents')).map((row) => row.dataset.sessionId),
		)
		return rows.filter((row) => {
			const id = row.dataset.sessionId ?? ''
			if (seen.has(id) || row.closest('[hidden], [data-archive-view="archived"]')) return false
			if (fromRecents && recent.has(id) && !row.closest('.sidebar-recents')) return false
			seen.add(id)
			return true
		})
	}
	// Another conversation than `id` is being opened here: the one still in front is not where the
	// pane is going, and a key that names it goes back to it, as a click on it does. After a
	// project's name is pressed the pane is on its way before there is a chat to open, and so it is
	// to a conversation its project has not listed yet, or that is still being made.
	const openingAnother = (id: string) =>
		loading ||
		paneWay.current.pending ||
		typedAhead.shownIn(draftOwnerRef.current) !== undefined ||
		(noticeConversation !== undefined &&
			(noticeConversation.way ?? navigation.current) === navigation.current) ||
		[...openFlights.current].some(
			([other, flight]) => other !== id && flight.generation === navigation.current,
		)
	openingAnotherRef.current = openingAnother
	const openSidebarRow = (row: HTMLElement | undefined) => {
		const id = row?.dataset.sessionId
		const inFront = id === sessionId && !activeTerminal && !pageOpen
		if (!row || !id || (inFront && !openingAnother(id))) return
		// The one a start is bringing back, with its box in front: the cursor stays there.
		if (id === restoreBox && !openingAnother(id)) return input.current?.focus()
		row.scrollIntoView({ block: 'nearest' })
		const view = conversations.find((item) => item.id === id)
		// A row remembered from the last run is not listed yet; the row's own click waits for it.
		if (!view) return row.querySelector<HTMLElement>('.sidebar-conversation-button')?.click()
		// A pinned row is in neither list: keys that step onto it keep to the list they were walking.
		const own = row.closest('.sidebar-recents') ? 'recents' : 'projects'
		const collection = row.closest('.sidebar-pinned') ? conversationCollection : own
		void act(() => openConversation(view, collection))
	}
	const runTabChord = (chord: TabChord): boolean => {
		if (context.current.frozen) return false
		// A press that leads somewhere takes over from what is being opened; the rest waits for it.
		if (loading && !['next', 'previous', 'conversation', 'select'].includes(chord.kind))
			return false
		const stripIds = chordIds()
		const at = stripIds.indexOf(frontTabId)
		switch (chord.kind) {
			case 'reopen':
				void onAction({ kind: 'reopen' }).catch((failure) => showError(failure, 'reopen the tab'))
				return true
			case 'close':
				if (!frontTabId) return false
				void closeConversationTab(frontTabId).catch((failure) =>
					showError(failure, 'close the tab'),
				)
				return true
			case 'next':
			case 'previous': {
				if (stripIds.length === 0) return false
				const step = chord.kind === 'next' ? 1 : -1
				const target = steppedTab(stripIds, at, step)
				if (target && target !== frontTabId) showTab(target)
				return true
			}
			case 'conversation': {
				if (renamingConversation || removingConversation || deletingConversation) return false
				const rows = shownSidebarRows(conversationCollection === 'recents')
				if (rows.length === 0) return false
				const from = rows.findIndex((row) => row.dataset.sessionId === sessionId)
				const next =
					from < 0
						? chord.delta > 0
							? 0
							: rows.length - 1
						: (from + chord.delta + rows.length) % rows.length
				openSidebarRow(rows[next])
				return true
			}
			case 'select': {
				// Numbers never step tabs nobody can see: with the strip hidden they pick sidebar rows.
				if (!showTabsRef.current) {
					if (renamingConversation || removingConversation || deletingConversation) return false
					const rows = shownSidebarRows()
					const row = selectedTabIndex(chord.number, rows.length)
					if (row === undefined) return false
					openSidebarRow(rows[row])
					return true
				}
				const index = selectedTabIndex(chord.number, stripIds.length)
				const target = index === undefined ? undefined : stripIds[index]
				if (target && (target !== frontTabId || openingAnother(target))) showTab(target)
				return true
			}
			case 'move': {
				const to = at < 0 ? undefined : movedTabIndex(at, chord.delta, stripIds.length)
				if (at < 0 || to === undefined) return true
				// The drop index counts the tab being moved, as a drop on the far half of a neighbour does.
				void onAction({
					kind: 'move',
					tabId: frontTabId,
					sourceGroupId: group.id,
					targetWindowId: windowId,
					targetGroupId: group.id,
					position: 'center',
					index: chord.delta > 0 ? at + 2 : at - 1,
				}).catch((failure) => showError(failure, 'move the tab'))
				return true
			}
			case 'split-right':
				if (!terminalReady) return false
				newTabMenuAction('terminal-right')
				return true
		}
	}
	const newWindowRef = useRef(() => {})
	newWindowRef.current = () => newTabMenuAction('window')
	// The File menu of a Mac names what Cmd+W closes here, and steps only where there is a step.
	const tabMenuClose = !frontTabId
		? undefined
		: showTabs
			? 'tab'
			: activeTerminal
				? 'terminal'
				: 'conversation'
	const tabMenuSeveral = chordIds().length > 1
	useEffect(() => {
		if (focused)
			void api
				?.setTabMenuState?.({
					...(tabMenuClose ? { close: tabMenuClose } : {}),
					several: tabMenuSeveral,
				})
				.catch(() => undefined)
	}, [api, focused, tabMenuClose, tabMenuSeveral])
	const openConversationRef = useRef<(view: ConversationView, goesOn?: boolean) => void>(() => {})
	openConversationRef.current = (view, goesOn = false) => {
		const open = () => openConversation(view)
		void act(goesOn ? () => heldKeyboard.goOn(open) : open)
	}
	// "Set it up for me": a new conversation, titled, that is always ask-first, with the prepared
	// message sent at once. The person's default permission mode is not used and no allowlist is added.
	const titleOwed = useRef<{ id: string; title: string } | null>(null)
	const owedThread = titleOwed.current ? threads[titleOwed.current.id] : undefined
	const owedProgress = `${owedThread?.messages.length ?? 0}:${owedThread?.running ?? false}`
	// The engine records a conversation once its first reply is in, and a title cannot go on before:
	// it is set when the first reply has finished, once, and a title that does not take is left.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the conversation moves on
	useEffect(() => {
		const owed = titleOwed.current
		if (!owed || !owedThread || owedThread.running || owedThread.messages.length < 2) return
		titleOwed.current = null
		void Promise.resolve(api.renameConversation?.(owed.id, owed.title))
			.then((renamed) => {
				if (renamed)
					setConversations((all) => all.map((item) => (item.id === owed.id ? renamed : item)))
			})
			.catch(() => {})
	}, [owedProgress])
	const setupApi = useRef({
		choice,
		settings,
		capabilities,
		auto: autoRouting.active,
		ready: providerReady && Boolean(choice.provider),
		save: savedSettings.save,
		keepAuto,
		applyRoute,
	})
	setupApi.current = {
		choice,
		settings,
		capabilities,
		auto: autoRouting.active,
		ready: providerReady && Boolean(choice.provider),
		save: savedSettings.save,
		keepAuto,
		applyRoute,
	}
	useEffect(() => {
		const controller = setupChat.controller
		const detach = controller.attach()
		controller.connect({
			startConversation: (start) => {
				const now = setupApi.current
				return startSetupConversation(start, {
					ready: now.ready,
					settings: now.settings,
					// A conversation of its own: its message and settings never land on a half-written one.
					open: () => newConversationRef.current({}),
					save: (id, options) => now.save(id, now.keepAuto({ choice: { ...now.choice }, options })),
					route: (id) => now.applyRoute(id, { ...now.choice }, now.auto),
					send: (id, message, options) =>
						api.send(id, message, {
							...options,
							effort: effortToSend(now.capabilities, now.settings.effort),
							attachmentIds: [],
						}),
					titleLater: (id, title) => {
						titleOwed.current = { id, title }
					},
				})
			},
			openConversation: (id) => {
				const view = catalogueRows.current.conversations.find((item) => item.id === id)
				if (view) openConversationRef.current(view)
			},
			present: (id) => catalogueRows.current.conversations.some((item) => item.id === id),
			turn: (id) => {
				const owned = threadsRef.current[id]
				return { running: Boolean(owned?.running), ...setupFailureOf(owned) }
			},
			visible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
		})
		return () => {
			controller.connect(undefined)
			detach()
		}
	}, [setupChat.controller, api])
	/** Opens Find over what is in front, or moves to the next or previous match of an open one. */
	const runFind = (command: 'open' | 'next' | 'previous'): boolean => {
		const step = command === 'next' ? 1 : command === 'previous' ? -1 : undefined
		const next = (value: FindRequest | undefined): FindRequest => ({
			query: value?.query ?? '',
			seek: false,
			request: (value?.request ?? 0) + 1,
			// Find Next with nothing open only opens it: there are no words to move through yet.
			...(step && value ? { step } : {}),
		})
		if (archivedPreview) {
			setPreviewFind(next)
			return true
		}
		if (renamingConversation || removingConversation || deletingConversation) return false
		// With the keyboard in the changes or in a file, Find searches that.
		if (runPaneFind(command)) return true
		// With the keyboard in the Browser pane, Find is the page's.
		if (document.activeElement?.closest('[data-browser-pane]')) {
			window.dispatchEvent(new CustomEvent(BROWSER_PANE_FIND_EVENT, { detail: command }))
			return true
		}
		// With the keyboard in a shown document, Find is that document's.
		if (document.activeElement?.classList.contains('document-preview-frame')) {
			document.activeElement.dispatchEvent(
				new CustomEvent(DOCUMENT_FIND_EVENT, { detail: command }),
			)
			return true
		}
		// The menu's Find with the keyboard in a terminal is the terminal's own.
		const terminal =
			document.activeElement?.closest<HTMLElement>('[data-terminal-tab]')?.dataset.terminalTab ??
			activeTerminal?.id
		if (terminal) {
			if (command !== 'open') return false
			openTerminalFind(terminal)
			return true
		}
		if (!sessionId || pageOpen) return false
		setFind((value) => ({
			...next(value?.sessionId === sessionId ? value : undefined),
			sessionId,
		}))
		return true
	}
	const runFindRef = useRef(runFind)
	runFindRef.current = runFind
	const navigateHistoryRef = useRef(navigateHistory)
	navigateHistoryRef.current = navigateHistory
	const runTabChordRef = useRef(runTabChord)
	runTabChordRef.current = runTabChord
	useEffect(() => {
		if (!noticeConversation) return
		// Lists still on their way are waited for, as a tray row chosen with no window arrives first.
		void catalogueEpoch
		const { id, way } = noticeConversation
		// Something was pressed after it.
		if (way !== undefined && navigationSuperseded(way)) return setNoticeConversation(undefined)
		const run = runNoticeSessions.current.get(id)
		const saved = [...savedViews, ...(sidebarStart?.snapshot?.conversations ?? [])].find(
			(row) => row.id === id,
		)
		// Its project has not listed it yet: it waits for it as its row in the sidebar does.
		if (!frozen && saved && rowNow(saved, { conversations, lists, projects }) === 'waiting') {
			setNoticeConversation(undefined)
			setSettingsOpen(false)
			openWhenListedRef.current(saved, 'projects', () => setNoticeConversation({ id }))
			setRevealConversation(id)
			return
		}
		const action = noticeClickAction(id, {
			conversations,
			loaded:
				projectsLoaded &&
				catalogueReady &&
				catalogueOwner.current?.projects === projects &&
				!noticeOwnerComing(projects, {
					projectId: saved?.projectId,
					folder: run?.folder,
				}),
			frozen,
			busy: loading,
		})
		if (action.kind === 'wait') {
			// Where nothing says which project has it, all are waited for, until something else is pressed.
			if (frozen || way !== undefined) return
			const generation = setOut({ to: id })
			turnBack(generation)
			return setNoticeConversation({ id, way: generation })
		}
		setNoticeConversation(undefined)
		if (action.kind === 'open') {
			// Settings would cover the conversation that was asked for.
			setSettingsOpen(false)
			openConversationRef.current(action.view, way !== undefined)
			setRevealConversation(id)
			return
		}
		// Not in the loaded lists: a run of a task made in a conversation with no project lives in
		// that conversation's own folder. Main finds it by the run's id; anything else goes Home.
		const home = () => void act(newConversation)
		if (!api.openScheduledRun) return home()
		// A scheduled run that cannot be opened says why and shows its task, not an empty chat.
		const unopened = (opening?: ScheduledRunOpening) => {
			if (!run) return home()
			notify(
				opening
					? (runOpeningNotice(opening) ?? 'That run’s conversation did not open.')
					: 'That run’s conversation did not open. Try again from its task.',
				{ tone: 'warning' },
			)
			window.dispatchEvent(new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name: run.name } }))
		}
		void askForRunRef.current(id, run?.folder).then(
			(opening) => {
				if (!opening) return
				if (opening.kind !== 'opened') return unopened(opening)
				if (opening.restored) notify(RUN_RESTORED)
				updateProject(opening.project)
				setRailSection(null)
				openConversationRef.current(opening.conversation, true)
				setRevealConversation(opening.conversation.id)
			},
			() => unopened(),
		)
	}, [
		noticeConversation,
		navigationSuperseded,
		setOut,
		turnBack,
		lists,
		savedViews,
		sidebarStart,
		conversations,
		projectsLoaded,
		catalogueReady,
		catalogueEpoch,
		projects,
		frozen,
		loading,
		act,
		newConversation,
		api,
		updateProject,
	])

	const runPaneFocus = useCallback(
		(action: PaneFocusAction, from: Element | null) => {
			const host = paneRoot.current
			if (!host || !headerActionsVisibleRef.current) return false
			if (action === 'focus-conversation') {
				if (!input.current) return false
				if (host.dataset.paneMode === 'overlay' || host.dataset.paneMode === 'maximised') {
					closeDetails()
					requestAnimationFrame(() => input.current?.focus())
				} else input.current.focus()
				return true
			}
			return focusGridPane(host, action === 'next-pane' ? 1 : -1, from)
		},
		[closeDetails],
	)

	useEffect(() => {
		const onBrowserFocus = (event: Event) => {
			if (
				!context.current.focused ||
				context.current.frozen ||
				settingsOpenRef.current ||
				commandOpen ||
				creatingPal ||
				editingPal ||
				renamingConversation ||
				removingConversation ||
				deletingConversation
			)
				return
			const action = PANE_FOCUS_ACTIONS.find(({ id }) => id === (event as CustomEvent).detail)
			const browser = paneRoot.current?.querySelector('.pane-tile[data-pane="browser"]')
			if (action && browser) runPaneFocus(action.id, browser)
		}
		window.addEventListener(BROWSER_PANE_FOCUS_EVENT, onBrowserFocus)
		return () => window.removeEventListener(BROWSER_PANE_FOCUS_EVENT, onBrowserFocus)
	}, [
		commandOpen,
		creatingPal,
		editingPal,
		renamingConversation,
		removingConversation,
		deletingConversation,
		runPaneFocus,
	])

	const focusBrowserAddress = useCallback(() => {
		const field = paneRoot.current?.querySelector<HTMLInputElement>(
			'.pane-tile[data-pane="browser"] .browser-address',
		)
		field?.focus()
		field?.select()
	}, [])
	// A key pressed in a page of the Browser pane that asks for the address bar.
	useEffect(() => {
		const onAddress = () => {
			if (context.current.focused && !context.current.frozen && !settingsOpenRef.current)
				focusBrowserAddress()
		}
		window.addEventListener(BROWSER_PANE_ADDRESS_EVENT, onAddress)
		return () => window.removeEventListener(BROWSER_PANE_ADDRESS_EVENT, onAddress)
	}, [focusBrowserAddress])

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!context.current.focused || !commandKeyAllowed(event)) return
			if (context.current.frozen) return
			if (event.defaultPrevented || forwardedEscape(event)) return
			// The dialog owns the keyboard while it is open: nothing behind it reacts.
			if (settingsOpenRef.current || newProjectOpenRef.current) return
			const target = event.target instanceof HTMLElement ? event.target : undefined
			const typing = target?.isContentEditable || target?.matches('input, textarea, select')
			const terminalInput = target?.classList.contains('xterm-helper-textarea')
			const acceptsWindowChord =
				!typing || terminalInput || event.ctrlKey || event.metaKey || event.altKey
			const pressed = (id: CommandId) =>
				(acceptsWindowChord || commandShortcuts?.[id] === undefined) &&
				commandPressed(id, event, macPlatform, commandShortcuts)
			if (pressed('command-palette')) {
				event.preventDefault()
				setShortcutsOpen(false)
				if (commandOpen) setCommandOpen(false)
				else openCommands()
				return
			}
			if (
				pressed('shortcuts-sheet') &&
				!commandOpen &&
				!creatingPal &&
				!editingPal &&
				!whatsNewOpen
			) {
				event.preventDefault()
				setShortcutsOpen((open) => !open)
				return
			}
			// Modal dismissal must never become a cancellation of the underlying turn.
			if (commandOpen || creatingPal || editingPal || shortcutsOpen || whatsNewOpen) return
			const paneFocus = paneFocusChord(event, macPlatform)
			if (
				paneFocus &&
				!renamingConversation &&
				!removingConversation &&
				!deletingConversation &&
				runPaneFocus(paneFocus, document.activeElement)
			) {
				event.preventDefault()
				return
			}
			// With the keyboard in the Browser pane, the browser keys and the tab keys are its own.
			const inBrowser = target?.closest('.pane-tile[data-pane="browser"], [data-browser-keys]')
			// In a text box a letter put on a command is still a letter.
			const chord =
				inBrowser && !(typing && keyIsForTyping(event))
					? browserChord(event, macPlatform, commandShortcuts)
					: undefined
			if (chord) {
				event.preventDefault()
				if (event.repeat && ['close', 'new-tab', 'reopen'].includes(chord.do)) return
				if (chord.do !== 'address') {
					browserActRef.current?.({ kind: 'key', chord })
					// A tab that closes may take the focused button with it; the keyboard stays here.
					if (chord.do !== 'new-tab' && !target?.matches('.browser-address'))
						paneRoot.current?.querySelector<HTMLElement>('.pane-tile[data-pane="browser"]')?.focus()
				}
				if (chord.do === 'address' || chord.do === 'new-tab') focusBrowserAddress()
				return
			}
			if (pressed('toggle-sidebar')) {
				event.preventDefault()
				toggleSidebar()
				return
			}
			const pane = acceptsWindowChord ? paneChord(event, macPlatform, commandShortcuts) : undefined
			// The same keys chosen for dictation stay dictation's in the message box.
			if (
				pane &&
				headerActionsVisibleRef.current &&
				!(
					dictationPressed(dictationChoice, event, macPlatform) &&
					target?.closest('.composer-input')
				)
			) {
				event.preventDefault()
				togglePaneRef.current(pane)
				return
			}
			if (acceptsWindowChord && pressed('close-pane') && closeFrontPaneRef.current()) {
				event.preventDefault()
				return
			}
			if (pressed('toggle-git-blame')) {
				event.preventDefault()
				if (!event.repeat) toggleGitBlame()
				return
			}
			if (pressed('new-terminal')) {
				event.preventDefault()
				void act(() => openShellRef.current())
				return
			}
			// Keys that move in a text box, or in a question or approval card, belong to it, so a
			// shortcut bound to one of them does not leave the conversation from there.
			const movingKey = /^(Arrow(Left|Right|Up|Down)|Home|End|Backspace|Delete)$/.test(event.key)
			const keptByTarget =
				(typing &&
					!terminalInput &&
					movingKey &&
					// Alt with an arrow edits nothing outside a Mac, where it is Back and Forward.
					!(!macPlatform && event.altKey && !event.ctrlKey && !event.metaKey)) ||
				(Boolean(target?.closest('.approval-surface')) &&
					(movingKey || !(event.ctrlKey || event.metaKey)))
			const tabAction = tabChord(event, { mac: macPlatform, overrides: commandShortcuts })
			if (
				tabAction &&
				acceptsWindowChord &&
				!(tabAction.kind === 'conversation' && keptByTarget) &&
				runTabChordRef.current(tabAction)
			) {
				event.preventDefault()
				return
			}
			if (pressed('new-window')) {
				event.preventDefault()
				if (!event.repeat) newWindowRef.current()
				return
			}
			if (pressed('close-window')) {
				event.preventDefault()
				window.close()
				return
			}
			if (pressed('open-settings')) {
				event.preventDefault()
				openSettingsRef.current()
				return
			}
			// Before Find Next: with the keyboard in a file, the same keys are its line.
			if (pressed('go-to-line') && runPaneGoToLine()) {
				event.preventDefault()
				return
			}
			const finding = pressed('find-in-conversation')
				? 'open'
				: pressed('find-next')
					? 'next'
					: pressed('find-previous')
						? 'previous'
						: undefined
			if (finding && runFindRef.current(finding)) {
				event.preventDefault()
				return
			}
			if (pressed('cycle-transcript-view')) {
				event.preventDefault()
				if (!event.repeat) cycleTranscriptViewRef.current()
				return
			}
			const historyStep = pressed('history-back') ? -1 : pressed('history-forward') ? 1 : 0
			if (
				historyStep &&
				!keptByTarget &&
				!renamingConversation &&
				!removingConversation &&
				!deletingConversation
			) {
				event.preventDefault()
				void act(() => navigateHistoryRef.current(historyStep))
				return
			}
			const readingKey = READING_KEYS.find(pressed)
			if (readingKey) {
				if (renamingConversation || removingConversation || deletingConversation) return
				// An archived conversation shown over this one has the keyboard: nothing behind it moves.
				if (archivedPreview) return
				event.preventDefault()
				// Holding a key walks the messages; anything else answers one press once.
				if (!event.repeat || readingKey.endsWith('own-message')) keyCommandRef.current(readingKey)
				return
			}
			if (pressed('dismiss-or-cancel')) {
				if (computerPage) {
					showPalChat()
					return
				}
				// With the keyboard in a pane whose Find is open, that is what closes.
				if (runPaneDismiss()) {
					event.preventDefault()
					return
				}
				// An open find bar is what Escape closes first, wherever the keyboard is.
				if (findOpenRef.current === sessionId && !pageOpen) {
					setFind(undefined)
					return
				}
				// The panes stay open: they hold a terminal, a page, a diff. A maximised one steps back first.
				if (sidebarPeek.peek) sidebarPeek.close()
				else if (sideOpen) setSideOpen(false)
				else if (detailsOpen && paneLayout.maximised)
					updatePaneLayout((value) => setMaximised(value, undefined))
				else if (!pageOpen && !renamingConversation && !removingConversation) {
					// A held key answers one card and no more: what it repeats never stops the reply.
					if (event.repeat || deletingConversation) return
					if (escapeAnswersCard(paneRoot.current)) return
					// A message waiting to send by itself is taken back before anything is stopped.
					if (typedAhead.takeBackEnter()) return
					if (heldPressRef.current) keepPress(undefined)
					else escapeStopRef.current()
				}
				return
			}
			// Dialogs own the keyboard, and a chord only means an action when it is not AltGr or IME input.
			const shortcut =
				sessionId && !renamingConversation && !removingConversation && !deletingConversation
					? conversationShortcut(event, macPlatform, commandShortcuts, Boolean(typing))
					: null
			if (shortcut && shortcutRunner.current(shortcut)) {
				event.preventDefault()
				return
			}
			if (api.openDataFolder && pressed('open-support-logs')) {
				event.preventDefault()
				void act(() => api.openDataFolder?.('diagnostics') ?? Promise.resolve())
				return
			}
			if (pressed('open-project')) {
				event.preventDefault()
				if (!loading) void act(openProject)
			}
			if (pressed('new-conversation')) {
				event.preventDefault()
				void act(newConversation)
			}
			// With a waiting message open in its row, this would take it away and drop what was typed.
			if (
				pressed('edit-queued') &&
				sessionId &&
				!pageOpen &&
				pendingEditing?.sessionId !== sessionId
			) {
				event.preventDefault()
				void atBox(() => editQueued())
			}
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [
		focusBrowserAddress,
		sideOpen,
		sidebarPeek.peek,
		sidebarPeek.close,
		detailsOpen,
		paneLayout.maximised,
		updatePaneLayout,
		sessionId,
		act,
		newConversation,
		openProject,
		editQueued,
		atBox,
		keepPress,
		typedAhead,
		commandOpen,
		shortcutsOpen,
		whatsNewOpen,
		creatingPal,
		editingPal,
		openCommands,
		loading,
		pageOpen,
		computerPage,
		showPalChat,
		api,
		renamingConversation,
		removingConversation,
		deletingConversation,
		macPlatform,
		runPaneFocus,
		commandShortcuts,
		toggleSidebar,
		dictationChoice,
		pendingEditing,
		archivedPreview,
	])
	const paletteKeys = (id: CommandId) => commandHint(id, macPlatform, commandShortcuts)?.split('+')
	/** "Sep 3", with the year once it is not this one. */
	const dayOf = (updatedAt: string) => {
		const changed = Date.parse(updatedAt)
		if (!Number.isFinite(changed)) return undefined
		return new Date(changed).toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			year: new Date(changed).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
		})
	}
	/** The words to open a chosen result at: none when its name, not what was said, matched. */
	const soughtIn = (id: string, title: string): string | undefined => {
		const found = conversationSearch.matches
		const hit = found?.hits?.find((entry) => entry.conversationId === id)
		if (!found || !hit) return undefined
		// The engine says whether a message holds the words. An older one does not, and a title that
		// matches is then taken to be the whole match.
		if (hit.findable !== undefined) return hit.findable ? found.query : undefined
		return foldedIncludes(title, found.query) ? undefined : found.query
	}
	const seekIn = (value: FindRequest | undefined, query: string): FindRequest => ({
		query,
		seek: true,
		request: (value?.request ?? 0) + 1,
	})
	const openAtMatch = async (view: ConversationView, query: string | undefined) => {
		await openConversation(view)
		if (query) askToFind(view.id, query)
	}
	const frontConversation = conversations.find((item) => item.id === sessionId)
	const conversationChordReady =
		Boolean(frontConversation) && !palConversation && !loading && !restoringTabs
	const headerActionsVisible =
		!palConversation && Boolean(sessionId && conversation && !activeTerminal)
	headerActionsVisibleRef.current = headerActionsVisible
	// Where no file can be shown beside what is on screen (a new conversation, a terminal, a page of
	// the sidebar), a file found by search is shown beside the project's own chat.
	const fileShowsHere = headerActionsVisible && !panesNeedSession && !pageOpen
	const chatForSearchedFile =
		!fileShowsHere &&
		project?.trusted &&
		project.status === 'ready' &&
		!project.isChat &&
		!project.palId &&
		overviewOn &&
		api.openOverview &&
		api.listAgents
			? project.id
			: undefined
	const openSearchedFile = (file: SearchedFile) => {
		setSettingsOpen(false)
		if (fileShowsHere) return openProjectFile(file.path, file.line, file.reference)
		const projectId = chatForSearchedFile
		if (!projectId) return
		void act(async () => {
			const chat = await openOverview(projectId)
			// Not asked for where the person went elsewhere while the chat was being made.
			if (chat) askToOpenFile(chat.id, file)
		})
	}
	const [filesAsked, setFilesAsked] = useState(0)
	const gitBlameOn = useGitBlame()
	useEffect(() => onSearchedFile(() => setFilesAsked((count) => count + 1)), [])
	// The pane that shows the chat takes the file, once it is in front and no longer held still; a
	// file read meanwhile would be refused.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `filesAsked` says a file is waiting.
	useEffect(() => {
		if (!focused || frozen || !fileShowsHere || !sessionId) return
		const file = takeSearchedFile(sessionId)
		if (file) openProjectFile(file.path, file.line, file.reference)
	}, [filesAsked, focused, frozen, fileShowsHere, sessionId, openProjectFile])
	// The files searched are the ones a picked result opens: those of the Files pane on screen, or
	// else the project's own, never a worktree that will not be the one shown.
	const projectSearch = useProjectSearch(
		api,
		fileShowsHere ? (filesEnabled ? filesProjectId : undefined) : chatForSearchedFile,
		commandOpen,
		(path) => openSearchedFile({ path }),
		(match) =>
			openSearchedFile({
				path: match.path,
				line: match.line,
				reference: {
					path: match.path,
					start: match.line,
					end: match.line,
					excerpt: match.preview,
				},
			}),
	)
	const canCyclePanes = detailsOpen && openKinds(paneLayout).length > 0
	/** Puts what was selected somewhere in the message. False where there is no room for it. */
	const addReference = (reference: LineReference) => {
		const value = withReference(wordsInBox(), reference)
		if (value && value.length > DRAFT_LIMIT) {
			announce('Keep this draft under 50,000 characters.')
			return false
		}
		if (value) changeBox(value)
		return true
	}
	const addLineReference = () => {
		if (lineSelection && boxTakes() && addReference(lineSelection.reference))
			selectLine(lineSelection.id)
	}
	/** A selected passage of the conversation, added to the draft as a marked quote. */
	const quotePassage = (passage: string) => {
		if (!editingQueue.current.has(boxOwner) && addReference(quoteReference(passage)))
			input.current?.focus()
	}
	/** What was selected in a terminal, added to the draft as the output it is. */
	const addTerminalSelection = (selected: string, label: string) => {
		const added = boxTakes() && terminalReference(selected, label)
		return added ? addReference(added) : false
	}
	// Where a message box can take a selection. A terminal of another folder than the
	// conversation's offers nothing: its output is not about this conversation.
	const takesSelection = (tab: TerminalTabView) =>
		tab.kind === 'shell' &&
		draftReadable &&
		!cliSurface &&
		!loading &&
		!restoringTabs &&
		!frozen &&
		placeTerminals.some((item) => item.id === tab.id)
	const worktreeMissingFor = (tab: TerminalTabView) =>
		Boolean(conversations.find((item) => item.id === tab.conversationId)?.worktree?.missing)
	const lineFeedback =
		draftReadable && !cliSurface && !loading && !restoringTabs && !frozen
			? {
					selection: lineSelection,
					select: selectLine,
					add: addLineReference,
					comments: lineComments,
					jump: referenceJump?.owner === sessionId ? referenceJump : undefined,
				}
			: null
	// The search box's rows are made only while it is drawn: the window is drawn again for every
	// letter and every reply, and a closed box needs none of them.
	const commandItems = (): CommandPaletteItem[] => {
		// Conversations that were never written in are left out, and each one is listed once: the
		// newest few as "Recent", the rest under "Conversations".
		const paletteConversations = [
			...new Map(
				conversations
					.filter(
						(view) =>
							projects.some((item) => item.id === view.projectId) &&
							(view.palId ||
								view.title !== EMPTY_CONVERSATION_TITLE ||
								threads[view.id]?.messages.length),
					)
					.map((view) => [view.id, view] as const),
			).values(),
		].sort(compareConversationRecency)
		const paletteRows = paletteConversationRows(
			paletteConversations,
			// A scheduled run that waits is marked in search as it is in the sidebar.
			withWaitingRuns(threads, schedule.jobs?.jobs),
			unreadConversations,
			RECENT_PALETTE_CONVERSATIONS,
		)
		const indexedSearchItems = (conversationSearch.matches?.hits ?? []).flatMap(
			(hit): CommandPaletteItem[] => {
				const owner = projects.find((item) => item.id === hit.projectId)
				if (!owner || !owner.trusted || owner.status !== 'ready') return []
				if (!hit.archived && paletteConversations.some((view) => view.id === hit.conversationId))
					return []
				const view =
					archived.load.status === 'ready' && hit.archived
						? archived.load.rows.find((row) => row.id === hit.conversationId)
						: undefined
				const target: ConversationView = view ?? {
					id: hit.conversationId,
					projectId: owner.id,
					title: hit.title ?? 'Conversation',
					updatedAt: hit.updatedAt ?? '',
				}
				return [
					{
						id: `${hit.archived ? 'archived' : 'conversation'}:${target.id}`,
						// An older engine sends no name; what matched is then all there is to show.
						label: view?.title ?? hit.title ?? hit.excerpt,
						meta: owner.name,
						day: dayOf(target.updatedAt),
						keywords: [owner.name],
						group: hit.archived ? 'Archived' : 'Found in conversations',
						onAction: () =>
							void act(async () => {
								const sought = soughtIn(target.id, view?.title ?? hit.title ?? '')
								if (!hit.archived) {
									await openAtMatch(target, sought)
									return
								}
								const preview = await api.openArchivedConversation?.(target.id)
								if (!preview) return
								setArchivedPreview({
									view: { ...target, title: preview.title },
									thread: preview.thread,
								})
								if (sought) setPreviewFind((value) => seekIn(value, sought))
							}),
					},
				]
			},
		)
		return [
			...paletteRows.map(({ view, group, atRest, glyph }) => {
				const owner = projects.find((item) => item.id === view.projectId)
				return {
					id: `conversation:${view.id}`,
					label: view.title,
					group,
					atRest,
					...(marksOn && glyph.kind !== 'idle'
						? {
								icon: <ConversationStatusMark glyph={glyph} />,
								name: `${view.title}, ${glyph.label}`,
							}
						: {}),
					meta: owner?.name,
					day: dayOf(view.updatedAt),
					keywords: [owner?.name ?? '', view.id],
					disabled: !owner?.trusted || owner.status !== 'ready',
					onAction: () => void act(() => openAtMatch(view, soughtIn(view.id, view.title))),
				}
			}),
			{
				id: 'add-line-selection',
				label: 'Add selected lines to message',
				group: 'Actions',
				disabled: !lineSelection || !lineFeedback,
				onAction: addLineReference,
			},
			...PANE_FOCUS_ACTIONS.map(({ id, label, key }) => ({
				id,
				label,
				group: 'Actions',
				shortcut: [macPlatform ? 'Cmd' : 'Ctrl', 'Shift', key],
				disabled: !headerActionsVisible || (id !== 'focus-conversation' && !canCyclePanes),
				onAction: () => {
					const from = commandTrigger.current
					requestAnimationFrame(() => runPaneFocus(id, from))
				},
			})),
			{
				id: 'new-conversation',
				label: 'New conversation',
				group: 'Actions',
				atRest: true,
				icon: <SquarePenIcon aria-hidden="true" />,
				shortcut: paletteKeys('new-conversation'),
				onAction: () => void act(newConversation),
			},
			{
				id: 'new-window',
				label: COMMANDS['new-window'].label,
				group: 'Actions',
				shortcut: paletteKeys('new-window'),
				disabled: loading,
				onAction: () => newTabMenuAction('window'),
			},
			{
				id: 'close-window',
				label: COMMANDS['close-window'].label,
				group: 'Actions',
				shortcut: paletteKeys('close-window'),
				onAction: () => window.close(),
			},
			{
				id: 'new-terminal',
				label: 'New terminal',
				group: 'Actions',
				icon: <TerminalIcon aria-hidden="true" />,
				shortcut: paletteKeys('new-terminal'),
				keywords: ['shell', 'command line', 'console', 'cli'],
				disabled: loading || !terminalReady,
				onAction: () => void act(openShellTerminal),
			},
			{
				id: 'terminal-right',
				label: 'New terminal to the right',
				group: 'Actions',
				icon: <SplitRightIcon aria-hidden="true" />,
				shortcut: paletteKeys('terminal-right'),
				keywords: ['split', 'beside', 'side by side', 'shell'],
				disabled: loading || !terminalReady,
				onAction: () => newTabMenuAction('terminal-right'),
			},
			{
				id: 'toggle-git-blame',
				// The row says what choosing it does; the shortcut list keeps the command's own name.
				label: gitBlameOn ? 'Disable Git blame' : 'Enable Git blame',
				group: 'Actions',
				shortcut: paletteKeys('toggle-git-blame'),
				keywords: ['toggle', 'author', 'history', 'who changed'],
				// Only while a file of a project is open in the Files pane.
				disabled: !activePath || !api.projectBlame,
				onAction: toggleGitBlame,
			},
			...(['terminal', 'browser', 'files'] as const).map((pane) => ({
				id: `toggle-${pane}`,
				label: COMMANDS[`toggle-${pane}`].label,
				group: 'Actions',
				shortcut: paletteKeys(`toggle-${pane}`),
				disabled: !headerActionsVisibleRef.current,
				onAction: () => togglePaneRef.current(pane),
			})),
			{
				id: 'terminal-below',
				label: 'New terminal below',
				group: 'Actions',
				icon: <SplitDownIcon aria-hidden="true" />,
				keywords: ['split', 'under', 'shell'],
				disabled: loading || !terminalReady,
				onAction: () => newTabMenuAction('terminal-below'),
			},
			{
				id: 'conversation-right',
				label: 'New conversation to the right',
				group: 'Actions',
				icon: <SplitRightIcon aria-hidden="true" />,
				keywords: ['split', 'beside', 'side by side'],
				disabled: loading,
				onAction: () => newTabMenuAction('conversation-right'),
			},
			{
				id: 'conversation-below',
				label: 'New conversation below',
				group: 'Actions',
				icon: <SplitDownIcon aria-hidden="true" />,
				keywords: ['split', 'under'],
				disabled: loading,
				onAction: () => newTabMenuAction('conversation-below'),
			},
			...(sessionId && !activeTerminal && !pageOpen
				? [
						{
							id: 'find-in-conversation',
							label: 'Find in conversation',
							group: 'Actions',
							icon: <SearchIcon aria-hidden="true" />,
							shortcut: paletteKeys('find-in-conversation'),
							keywords: ['search', 'find', 'words'],
							onAction: () => void runFindRef.current('open'),
						},
					]
				: []),
			{
				id: 'cycle-transcript-view',
				label: 'Transcript view',
				group: 'Actions',
				shortcut: paletteKeys('cycle-transcript-view'),
				keywords: ['detail', 'thinking', 'output', 'commands', 'answers', 'focus', 'verbose'],
				disabled: !desktopSettings.settings,
				onAction: () => cycleTranscriptViewRef.current(),
			},
			...(activeTerminal
				? [
						{
							id: 'find-in-terminal',
							label: 'Find in terminal',
							group: 'Actions',
							icon: <SearchIcon aria-hidden="true" />,
							shortcut: paletteKeys('find-in-terminal'),
							keywords: ['search', 'terminal'],
							onAction: () => openTerminalFind(activeTerminal.id),
						},
					]
				: []),
			{
				id: 'rename-conversation',
				label: 'Rename conversation',
				group: 'Actions',
				shortcut: paletteKeys('rename-conversation'),
				disabled: !conversationChordReady,
				onAction: () => void shortcutRunner.current('rename'),
			},
			{
				id: 'pin-conversation',
				label: frontConversation?.pinned ? 'Unpin conversation' : 'Pin conversation',
				group: 'Actions',
				shortcut: paletteKeys('pin-conversation'),
				disabled: !conversationChordReady,
				onAction: () => void shortcutRunner.current('pin'),
			},
			{
				id: 'archive-conversation',
				label: 'Archive conversation',
				group: 'Actions',
				shortcut: paletteKeys('archive-conversation'),
				disabled: !conversationChordReady,
				onAction: () => void shortcutRunner.current('archive'),
			},
			...(api.archivedConversations
				? [
						{
							id: 'archived-conversations',
							label: 'Archived conversations',
							group: 'Actions',
							icon: <ArchiveIcon aria-hidden="true" />,
							keywords: ['restore', 'archive', 'old'],
							onAction: () =>
								archiveView === 'archived'
									? setArchiveView('recents')
									: showArchivedConversations(),
						},
					]
				: []),
			{
				id: 'close-tab',
				label: 'Close tab',
				group: 'Tabs',
				shortcut: paletteKeys('close-tab'),
				keywords: ['tab', 'close'],
				disabled: !frontTabId,
				onAction: () => void runTabChord({ kind: 'close' }),
			},
			{
				id: 'reopen-closed-tab',
				label: 'Reopen closed tab',
				group: 'Tabs',
				shortcut: paletteKeys('reopen-closed-tab'),
				keywords: ['tab', 'restore'],
				onAction: () => void runTabChord({ kind: 'reopen' }),
			},
			{
				id: 'toggle-conversation-tabs',
				label: showTabs ? 'Hide conversation tabs' : 'Show conversation tabs',
				group: 'Tabs',
				keywords: ['tabs', 'strip', 'bar', 'view'],
				disabled: !desktopSettings.settings,
				onAction: () => void desktopSettings.change({ showConversationTabs: !showTabs }),
			},
			{
				id: 'next-tab',
				label: 'Next tab',
				group: 'Tabs',
				shortcut: paletteKeys('next-tab'),
				keywords: ['switch', 'tab'],
				disabled: stripIds.length < (frontTabId ? 2 : 1),
				onAction: () => void runTabChord({ kind: 'next' }),
			},
			{
				id: 'previous-tab',
				label: 'Previous tab',
				group: 'Tabs',
				shortcut: paletteKeys('previous-tab'),
				keywords: ['switch', 'tab'],
				disabled: stripIds.length < (frontTabId ? 2 : 1),
				onAction: () => void runTabChord({ kind: 'previous' }),
			},
			{
				id: 'move-tab-left',
				label: 'Move tab left',
				group: 'Tabs',
				shortcut: paletteKeys('move-tab-left'),
				keywords: ['reorder', 'tab'],
				disabled: !frontTabId || stripIds.length < 2,
				onAction: () => void runTabChord({ kind: 'move', delta: -1 }),
			},
			{
				id: 'move-tab-right',
				label: 'Move tab right',
				group: 'Tabs',
				shortcut: paletteKeys('move-tab-right'),
				keywords: ['reorder', 'tab'],
				disabled: !frontTabId || stripIds.length < 2,
				onAction: () => void runTabChord({ kind: 'move', delta: 1 }),
			},
			{
				id: 'open-settings',
				label: 'Settings',
				group: 'Actions',
				icon: <SettingsIcon aria-hidden="true" />,
				shortcut: paletteKeys('open-settings'),
				keywords: [
					'preferences',
					'options',
					'theme',
					'updates',
					'projects',
					settingsRoute('general'),
				],
				onAction: () => openSettings(),
			},
			{
				id: 'shortcuts-sheet',
				label: 'Keyboard shortcuts',
				group: 'Actions',
				shortcut: paletteKeys('shortcuts-sheet'),
				keywords: ['keys', 'hotkeys', 'cheat sheet', 'keybindings'],
				onAction: () => setShortcutsOpen(true),
			},
			{
				id: 'create-project',
				label: `Add project: ${NEW_PROJECT_LABEL.toLowerCase()}`,
				group: 'Actions',
				icon: <FolderIcon aria-hidden="true" />,
				keywords: ['new project', 'folder', 'create'],
				disabled: loading,
				onAction: openNewProject,
			},
			{
				id: 'open-project',
				label: `Add project: ${USE_EXISTING_FOLDER_LABEL.toLowerCase()}`,
				group: 'Actions',
				atRest: true,
				icon: <FolderIcon aria-hidden="true" />,
				shortcut: paletteKeys('open-project'),
				keywords: ['new project', 'open folder'],
				disabled: loading,
				onAction: () => void act(openProject),
			},
			...projects
				.filter((item) => !item.palId && !item.isChat && !item.missing)
				.map((item) => ({
					id: `project:${item.id}`,
					label: item.name,
					group: 'Projects',
					icon: <FolderIcon aria-hidden="true" />,
					keywords: [item.path],
					onAction: () => {
						void act(() => selectProject(item.id))
						if (context.current.focused && !context.current.frozen) input.current?.focus()
					},
				})),
			// Last, because they arrive after the rest: nothing moves under the highlighted row.
			...indexedSearchItems,
		]
	}
	const palTabs: ConversationPalWorkspace | undefined =
		palWorkspace && pal && sessionId
			? {
					conversationId: sessionId,
					idPrefix: `${windowId}-${group.id}`,
					palName: pal.name,
					paused: pal.paused,
					busy: palBusy || controlBusy || palsSaving,
					activeTab: computerPage ? 'computer' : 'chat',
					computerTabOpen,
					profileOpen: computerPage ? computerProfileOpen : palProfileOpen,
					split: computerPage && computerChat === 'split',
					chatOpen: computerChat !== 'hidden',
					floating: computerChat === 'floating',
					onRename: () => showPalEditor(pal),
					onDelete: api.deletePal ? () => requestPalDeletion(pal) : undefined,
					onPause: palContextProps?.onPause,
					onReboot:
						palComputer?.status === 'ready' && !pal.paused && api.rebootPalComputer
							? () =>
									void act(async () => {
										controlPending.current = true
										setControlBusy(true)
										computerReadEpoch.current += 1
										try {
											await computerInputQueue.flush()
											const generation = palComputer.generation
											if (!generation || !api.rebootPalComputer)
												throw new Error('Computer reboot is unavailable.')
											const state = await api.rebootPalComputer(pal.id, generation)
											setPalComputers((all) => ({ ...all, [pal.id]: state }))
										} finally {
											controlPending.current = false
											setControlBusy(false)
											setScreenRefresh((value) => value + 1)
										}
									})
							: undefined,
					onOpenChat: showPalChat,
					onToggleProfile: () => {
						if (computerPage) setComputerProfileOpen((value) => !value)
						else setPalProfileOpen((value) => !value)
					},
					onOpenComputer: () => {
						openPalScreen(pal)
						setFloatingChatMinimized(false)
					},
					onCloseComputer: () => {
						invalidateComputerInput()
						setPalScreen(undefined)
						requestAnimationFrame(() =>
							paneRoot.current
								?.querySelector<HTMLElement>('[data-pal-chat-tab], [data-pal-computer-open]')
								?.focus({ preventScroll: true }),
						)
					},
					onToggleChat: () => {
						setComputerChat((value) => (value === 'hidden' ? 'split' : 'hidden'))
						setFloatingChatMinimized(false)
					},
					onToggleFloating: () => {
						setComputerChat((value) => (value === 'floating' ? 'split' : 'floating'))
						setFloatingChatMinimized(false)
					},
				}
			: undefined
	/** The worktree of what is in front: a terminal's own, or the conversation's. */
	const frontWorktree = activeTerminal
		? conversations.find((item) => item.id === activeTerminal.conversationId)?.worktree
		: workAt.worktree
	const groupTabs = (
		<ConversationTabs
			worktree={pageOpen || palsPage ? undefined : frontWorktree}
			tabs={normalTabs}
			active={activeConversationTab}
			busy={harnessBusy || frozen}
			loading={loading}
			onRemove={api.removeConversation ? requestConversationRemoval : undefined}
			actions={tabActions}
			palNames={Object.fromEntries(pals.map((item) => [item.id, item.name]))}
			palAppearances={Object.fromEntries(pals.map((item) => [item.id, item.appearance]))}
			palWorkspace={palTabs}
			backgroundWork={backgroundWork}
			running={(id) => threads[id]?.running ?? false}
			onNew={() => void act(newConversation)}
			onSelect={(view) =>
				// A tab whose conversation the catalogue has not delivered yet names no project to open it in.
				view.projectId ? showConversationTab(view) : undefined
			}
			terminals={
				terminalGroup
					? {
							tabs: stripTerminals,
							order: terminalGroup.order,
							activeId: activeTerminal?.id,
							onSelect: (tab) => showTerminal(tab.id),
							onClose: (tab) =>
								void onAction({ kind: 'close', groupId: group.id, tabId: tab.id }).catch(
									(failure) => showError(failure, 'close the tab'),
								),
							onDetach: (tab, bounds) => onDetach(group.id, tab.id, bounds),
							onSplit:
								terminalGroup.order.length > 1
									? (tab, position) => onSplit(group.id, tab.id, position)
									: undefined,
							onNew: terminalReady ? () => void act(() => openShellTerminal()) : undefined,
						}
					: undefined
			}
			newMenu={{
				onAction: newTabMenuAction,
				terminalReason: terminalUnavailableReason({ bridge: Boolean(terminalBridge), project }),
			}}
			windowId={windowId}
			groupId={group.id}
			onDetach={(view, bounds) => onDetach(group.id, view.id, bounds)}
			onSplit={
				group.tabs.length > 1 ? (view, position) => onSplit(group.id, view.id, position) : undefined
			}
			onClose={(view) =>
				void closeConversationTab(view.id).catch((failure) => showError(failure, 'close the tab'))
			}
		/>
	)
	// The strip of tabs shows wherever the person turned it on, a Pal's conversation included;
	// otherwise one bar carries the conversation's title, how full it is, and its panel buttons. A
	// Pal's bar carries its face, state, actions, profile and computer in the same place.
	const top = conversationTop({
		showTabs,
		palWorkspace: Boolean(palTabs),
		pageOpen,
		palsPage: Boolean(palsPage),
	})
	const stripVisible = top === 'strip'
	const palBarVisible = top === 'pal-bar'
	const barVisible =
		!stripVisible &&
		!pageOpen &&
		!palsPage &&
		(normalTabs.length > 0 || stripTerminals.length > 0) &&
		Boolean(activeTerminal || conversation)
	const barTitle = activeTerminal?.title ?? conversation?.title ?? ''
	// Blank conversations kept open for unsent work have no sidebar row; the bar lists them. The
	// words in each one name it, so "New conversation" is never the only label.
	const keptDrafts = blankConversationTabs(group.tabs, conversations)
		.filter((id) => id !== conversation?.id)
		.map((id) => {
			const text = (drafts[id] ?? '').trim().replace(/\s+/g, ' ')
			const files = attached.get(id).length
			const held = text
				? text.length > 40
					? `${text.slice(0, 40)}…`
					: text
				: files > 0
					? `${files} ${files === 1 ? 'attachment' : 'attachments'}`
					: ''
			return { id, title: held ? `New conversation · ${held}` : 'New conversation' }
		})
	// What the message box's "/" list can run in this conversation. A command that cannot run here has
	// no handler, so it is not listed; none of them starts a reply.
	const slashHandlers: SlashHandlers = {}
	// One of the conversation's that cannot run now says why instead of going out as a message.
	const slashRefusals: SlashRefusals = {}
	if (!palConversation && !frozen) {
		const offered = new Set<ConversationActionId>()
		if (conversation) {
			const walk = (entries: readonly ConversationActionEntry[]) => {
				for (const entry of entries) {
					const command = SLASH_ACTIONS[entry.id]
					if (!entry.reason) offered.add(entry.id)
					else if (command) slashRefusals[command] = entry.reason
					if (entry.children) walk(entry.children)
				}
			}
			for (const group of conversationActionGroups(conversationActionInput(conversation)))
				walk(group)
		}
		const runAction = (id: ConversationActionId) => () => {
			if (conversation) runConversationAction(id, conversation, null)
		}
		if (offered.has('side-chat'))
			slashHandlers.btw = (question) =>
				setSideChat({
					sessionId,
					question: question.trim().slice(0, 2000),
					key: crypto.randomUUID(),
				})
		if (offered.has('fork')) slashHandlers.fork = runAction('fork')
		if (conversation && conversationGoal.command) slashHandlers.goal = conversationGoal.command
		// Instructions after the name are sent by the box itself, as any message is.
		if (canReview) slashHandlers.review = () => openReview()
		if (listedCommands?.init && project && !project.isChat && api.projectInstructions) {
			// The folder the conversation works in: its worktree, or else the project's.
			const place = workAt.worktree && workAt.id ? workAt.id : project.id
			slashHandlers.init = () =>
				void atBox(async () => {
					// The one AGENTS.md is never written over from here: it is edited by hand or asked for.
					const held = await api.projectInstructions?.(place)
					if (held?.revision !== 'missing')
						announce('This project already has an AGENTS.md, so nothing was sent.')
					else await send('current', '/init', false, undefined, false, false, true)
				})
		}
		if (listedCommands?.compact && conversation && api.compactConversation) {
			const target = conversation.id
			slashHandlers.compact = (argument) => {
				const keep = argument.trim()
				if (thread.running) {
					announce('Wait for the reply to finish, then summarise.')
					return `/compact ${keep}`.trim()
				}
				void act(() => summarise(target, keep))
			}
		}
		if (offered.has('rename'))
			slashHandlers.rename = (argument) => {
				const title = argument.trim()
				if (title && conversation && api.renameConversation) {
					const target = conversation.id
					void act(async () => {
						const next = await api.renameConversation?.(target, title)
						if (next) upsertConversation(next)
					})
				} else runAction('rename')()
			}
		if (offered.has('copy-markdown')) slashHandlers.export = runAction('copy-markdown')
		if (offered.has('copy-reply')) slashHandlers.copy = runAction('copy-reply')
		if (offered.has('archive')) slashHandlers.archive = runAction('archive')
		if (headerActionsVisible) {
			if (project?.trusted && project.status === 'ready' && !project.isChat)
				slashHandlers.diff = () => togglePaneKind('changes')
			if (terminalReady || stripTerminals.length > 0)
				slashHandlers.terminal = () => togglePaneKind('terminal')
			slashHandlers.browser = () => togglePaneKind('browser')
			if (filesEnabled) slashHandlers.files = () => togglePaneKind('files')
			slashHandlers.tasks = () => openSessionPane()
		}
		if (project?.trusted && !project.isChat && !externalHarness && api.mcpServers)
			slashHandlers.mcp = () => openCustomize('connectors')
		if (!externalHarness) slashHandlers.hooks = () => openSettings('plugins', 'hooks')
		slashHandlers.config = () => openSettings()
		if (!externalHarness) slashHandlers.plugins = () => openCustomize('all')
		slashHandlers.theme = () => openSettings('appearance')
		slashHandlers.login = () => openSettings('models', 'models')
		slashHandlers['release-notes'] = () => openSettings('desktop', 'version')
		// The request goes back into the box, to be read and sent; the skill-creator flow takes it on.
		if (!externalHarness) slashHandlers['skills-new'] = (argument) => newSkillPrompt(argument)
		if (conversations.length > 1) slashHandlers.resume = () => setCommandOpen(true)
		slashHandlers.new = () => {
			if (!loading) void act(newConversation)
		}
	}
	// The tool servers the latest reply ran without. Their rows are read only while the line shows.
	const missingServers = thread.missingToolServers
	const missingKey = missingServers ? `${sessionId}\n${missingServers.join('\n')}` : ''
	const serversMissingShown = missingKey !== '' && dismissedServers !== missingKey
	const missingRead = useMcpServers(
		api,
		serversMissingShown && railSection !== 'customize' ? connectorProjectId : undefined,
	)
	// One that was switched off since is not missing: the next message runs without it on purpose.
	const stillMissing = missingServers?.filter(
		(name) => !missingRead.view?.servers.some((server) => server.name === name && server.off),
	)
	// The plus menu lists a project's tool servers; they are read the first time that menu opens.
	const [toolServersWanted, setToolServersWanted] = useState(false)
	// The side panel already reads a project's list while it is open.
	const panelHasServers = sessionPanelActive && Boolean(gitProjectId)
	const composerServers = useMcpServers(
		api,
		toolServersWanted && !panelHasServers && railSection !== 'customize'
			? connectorProjectId
			: undefined,
	)
	const plusRead = panelHasServers ? mcp : composerServers
	const [connectorFocus, setConnectorFocus] = useState<string>()
	// A plugin or skill to show on arrival at the Plugins page, from a settings search.
	const [itemFocus, setItemFocus] = useState<AddedItem>()
	const openConnectors = (name?: string) => {
		setConnectorFocus(name)
		openCustomize('connectors')
	}
	const runNotice =
		!palConversation && permissionEngine === 'namzu' && !replacedNotice?.own
			? runUnavailableNotice(activeProviders, savedSettings.value.choice)
			: undefined
	const boxNotice = runNotice ?? (replacedNotice && replacedShown ? replacedNotice : undefined)
	const anotherModel = usableProviders(activeProviders).length > 0
	/** Above the box, where the model is chosen; the error card's own sign-in speaks first. */
	const asideCard = useAsideQuestionCard({
		sessionId: cliSurface ? undefined : sessionId,
		thread,
		waiting: outgoing,
		// Turned down, it is said by the box, as a message typed there is.
		onSend: (message) => atBox(() => send('current', message, false, undefined, true)),
	})
	const taskCard = useTaskSuggestionCard({
		sessionId: cliSurface ? undefined : sessionId,
		thread,
		api,
		worktreeProject:
			project?.worktrees && project.trusted && !project.isChat && api.restoreWorktree
				? project.id
				: undefined,
		moves: gitMoves,
		onStart: async (task, how) => {
			let started = false
			await act(async () => {
				if (context.current.frozen || loading || restoringTabs || !sessionId)
					throw new Error('This conversation is not ready yet. Try again in a moment.')
				if (!project?.trusted || project.status !== 'ready')
					throw new Error('This project is not ready. Open it again, then start the task.')
				if (!choice.provider || !providerReady)
					throw new Error('No model is connected. Connect one, then start the task.')
				if (how === 'here') {
					let taken = false
					await send(
						'current',
						task.prompt,
						false,
						() => {
							taken = true
						},
						true,
					)
					// Only now: a send that failed threw, and one stopped before it left is offered again.
					started = taken
					return
				}
				await startTaskElsewhere(project, task.prompt, how === 'worktree')
				started = true
			})
			return started
		},
	})
	const modelNotice = boxNotice && !accountCard && (
		<ModelReplacedNotice
			text={boxNotice.text}
			onSignIn={boxNotice.signIn ? () => openSettings('models', 'models') : undefined}
			onSwitch={anotherModel ? () => setModelMenuRequest((count) => count + 1) : undefined}
			// Said once per run of the app, and only counted as said once it is on screen.
			shownAs={!runNotice && replacedNotice ? `${replacedNotice.key}\n${sessionId}` : undefined}
			onShown={() => {
				if (!replacedNotice) return
				markAnnounced(replacedNotice.key)
				setReplacedHere({ key: replacedNotice.key, sessionId })
			}}
			onDismiss={
				runNotice || !replacedNotice || replacedNotice.own
					? undefined
					: () => {
							const next = [...replacedDismissed, replacedNotice.key]
							setReplacedDismissed(next)
							writeDismissed(viewState, next)
						}
			}
		/>
	)
	const toolServersNotice = serversMissingShown &&
		stillMissing &&
		stillMissing.length > 0 &&
		!palConversation && (
			<ToolServersNotice
				// What Retry found holds until the next message, which reports the servers again.
				key={`${missingKey}\n${thread.turn}`}
				missing={stillMissing}
				view={missingRead.view}
				signIn={missingRead.rowActions}
				{...(missingRead.rowActions
					? {
							onTest: (name: string) =>
								missingRead.rowActions?.run(name, 'test') ?? Promise.resolve(null),
							onRetried: () => missingRead.reload?.(),
						}
					: {})}
				onManage={openConnectors}
				onDismiss={() => setDismissedServers(missingKey)}
			/>
		)
	const plusServers: AddMenuToolServers | undefined =
		!connectorProjectId || externalHarness || !api.mcpServers
			? undefined
			: {
					view: plusRead.view,
					onOpen: () => setToolServersWanted(true),
					onManage: openConnectors,
					...(api.setMcpServerEnabled && plusRead.view?.switchSupported
						? {
								onSwitch: async (server, on) => {
									try {
										await api.setMcpServerEnabled?.(
											connectorProjectId,
											server.name,
											server.origin,
											on,
										)
									} catch (failure) {
										showError(failure, 'change the connector')
									}
									// The line about missing connectors reads apart, and goes by the switch too.
									await Promise.all([plusRead.reload?.(), missingRead.reload?.()])
								},
							}
						: {}),
				}

	// A pane is open while the panes are showing and the layout holds it; the Session pane is its own flag.
	const paneOpen: Record<PaneKind, boolean> = {
		session: paneLayout.sessionWanted && !panesNeedSession,
		terminal: detailsOpen && hasPane(paneLayout, 'terminal'),
		changes: detailsOpen && hasPane(paneLayout, 'changes') && !panesNeedSession,
		browser: detailsOpen && hasPane(paneLayout, 'browser'),
		files: detailsOpen && hasPane(paneLayout, 'files') && !panesNeedSession,
		tasks: detailsOpen && hasPane(paneLayout, 'tasks') && !panesNeedSession,
	}
	// What the grid draws: with the panes hidden (a conversation switch clears them) nothing of the layout shows.
	const shownPaneLayout = useMemo<PaneLayout>(() => {
		const base = panesNeedSession
			? layoutBeforeStart(paneLayout, ['terminal', 'browser'])
			: paneLayout
		return {
			...(detailsOpen ? base : { ...base, columns: [], maximised: undefined }),
			sessionWanted: Boolean(openedAgent) || base.sessionWanted,
		}
	}, [detailsOpen, openedAgent, paneLayout, panesNeedSession])
	const darkTheme =
		appearance === 'dark' ||
		(appearance === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
	// The Terminal pane lists this project's terminals only: one restored from an earlier run belongs to
	// the folder it was opened in, and is not shown beside another conversation.
	const paneTerminals = placeTerminals
	const shownTerminal = paneTerminals.find((tab) => tab.id === terminalShown) ?? paneTerminals[0]
	// Closing the last terminal closes the pane; it is never left empty.
	const closeTerminalTab = (id: string) => {
		if (paneTerminals.length <= 1 && paneTerminals[0]?.id === id) {
			closedPaneInTurn.current = true
			updatePaneLayout((value) => closePane(value, 'terminal'))
		}
		void onAction({ kind: 'close', groupId: group.id, tabId: id }).catch((failure) =>
			showError(failure, 'close the terminal'),
		)
	}
	const runningCommands = stoppableCommands(
		taskChoices.sections.running,
		devServers.view,
		stoppingJobs,
	)
	const stopJob = (job: JobView) => {
		const owner = sessionId
		const generation = navigation.current
		const refresh = refreshJobs.current
		return askToStop(
			job.id,
			{ asked: setStoppingJobs, pending: setPendingStops },
			() => api.stopJob(owner, job.id),
			(action) => act(() => runJobAction(owner, generation, action)),
			async () => refresh?.(),
		)
	}
	/** What each pane puts in its tile: the header's left side, its own controls, and the body. */
	const renderPane = (kind: GridKind): PaneContent => {
		// Until the worktree is there the conversation has no folder to show, and the project's must
		// not stand in for it. They are mounted afresh once it is.
		if (makingHere && (kind === 'terminal' || kind === 'changes' || kind === 'files'))
			return {
				title: <span>{WAITING_PANES[kind]}</span>,
				body: (
					<div className="pane-empty">
						<p>{WORKTREE_STILL_MAKING}</p>
					</div>
				),
			}
		if (kind === 'tasks')
			return {
				title: <span>Background tasks</span>,
				actions: (
					<>
						<StopTasksButton
							key={sessionId}
							className="pane-control"
							label="Stop all background commands"
							count={runningCommands.length}
							onStopAll={() => Promise.all(runningCommands.map(stopJob))}
							returnFocus={() => document.querySelector<HTMLElement>('[data-testid="tasks-pane"]')}
						/>
						<ClearFinishedButton choices={taskChoices} />
					</>
				),
				body: (
					<BackgroundTasksPane
						key={sessionId}
						choices={taskChoices}
						known={jobsSessionId === sessionId && !jobsLoading && !jobsError}
						now={clock}
						focus={tasksFocus}
						onRead={(job) => api.readJob(sessionId, job.id)}
						stopping={pendingStops}
						onStop={stopJob}
						onOpenPage={openServerPage}
						workflow={{
							pending: workflowActions.pending,
							stop: workflowActions.stop,
							skipAgent: workflowActions.skipAgent,
							continueRun: workflowActions.continueRun,
							...(delegationActions
								? {
										openAgent: (child: string, label: string) =>
											delegationActions.open(child, label),
									}
								: {}),
						}}
					/>
				),
			}
		if (kind === 'terminal')
			return {
				title: (
					<PaneTabs
						label="Terminals"
						tabs={paneTerminals.map((tab) => ({
							id: tab.id,
							label: tab.title,
							icon: <TerminalMark tab={tab} />,
						}))}
						active={shownTerminal?.id}
						onSelect={setTerminalShown}
						onClose={closeTerminalTab}
						onNew={terminalReady ? () => void act(() => openTerminalInPane()) : undefined}
						newLabel="New terminal"
					/>
				),
				body:
					shownTerminal && terminalSessionsHere ? (
						<TerminalPane
							key={shownTerminal.id}
							tab={shownTerminal}
							session={terminalSessionsHere.get(shownTerminal.id)}
							focused={false}
							onClose={() => closeTerminalTab(shownTerminal.id)}
							onAddSelection={
								takesSelection(shownTerminal)
									? (text) => {
											const added = addTerminalSelection(text, shownTerminal.title)
											// The box may be behind the pane: the way there shows it first.
											if (added && !runPaneFocus('focus-conversation', null)) input.current?.focus()
											return added
										}
									: undefined
							}
							onOpenTerminal={
								terminalReady && !worktreeMissingFor(shownTerminal)
									? () => void act(() => openTerminalInPane(placeOfTerminal(shownTerminal)))
									: undefined
							}
							onRestart={
								shownTerminal.kind === 'shell' && terminalReady
									? () =>
											void (async () => {
												await openTerminalInPane(placeOfTerminal(shownTerminal))
												await onAction({
													kind: 'close',
													groupId: group.id,
													tabId: shownTerminal.id,
												})
											})().catch((failure) => showError(failure, 'restart the terminal'))
									: undefined
							}
						/>
					) : (
						<div className="pane-empty">
							<p>
								{terminalReady
									? 'No terminal is open.'
									: (terminalUnavailableReason({ bridge: Boolean(terminalBridge), project }) ??
										'Terminals are not available here.')}
							</p>
						</div>
					),
			}
		if (kind === 'changes') {
			// The working tree names files from the repository shown; an added one is named whole.
			const whole = (path: string) => (addedRepository ? `${addedRepository}/${path}` : path)
			const canCommit = sessionId && api.commitPreview && api.commit && !externalHarness
			const openCommit = (staged: boolean) => {
				if (!sessionId) return
				commitTrigger.current = document.activeElement as HTMLButtonElement | null
				setCommitFor({
					sessionId,
					// A path of the project's own folder names no file of an added one.
					paths: addedRepository
						? commitPaths.filter((path) => isAbsoluteOutputPath(path.replaceAll('\\', '/')))
						: commitPaths,
					...(staged ? { staged: true as const } : {}),
					...(addedRepository ? { folder: addedRepository } : {}),
				})
			}
			return {
				title: <ChangesHeaderSlot part="title" />,
				actions: <ChangesHeaderSlot part="actions" />,
				ownMenu: true,
				body: withThreads(
					<LineFeedback.Provider value={lineFeedback}>
						<ChangesPanel
							key={`${sessionId} ${addedRepository ?? ''}`}
							tools={work.tools}
							timeline={work.timeline}
							turns={work.turns}
							messages={work.messages}
							undone={undone}
							focus={changesFocus}
							onFocusHandled={clearChangesFocus}
							scopeKey={addedRepository ? `${sessionId}|${addedRepository}` : sessionId}
							projectRoot={workAt.folder}
							source={changesSource}
							repository={
								repository && {
									...repository,
									commit: canCommit ? () => openCommit(false) : undefined,
								}
							}
							refreshToken={filesRefresh}
							onOpenFile={projectFiles ? openChangedFile : undefined}
							onOpenInEditor={
								projectFiles && api.openProjectPath ? openChangedFileInEditor : undefined
							}
							onOpenWorkingFile={
								projectFiles ? (path) => openWorkingTreeFile(whole(path)) : undefined
							}
							onOpenWorkingInEditor={
								projectFiles && api.openProjectPath
									? (path) => openWorkingTreeFileInEditor(whole(path))
									: undefined
							}
							onShowInFolder={
								filesProjectId && api.openProjectPath
									? (path) => showWorkingTreeFileInFolder(whole(path))
									: undefined
							}
							onCopy={(text, done) =>
								void copyToClipboard(text, done).catch(() =>
									notify('Copy is unavailable.', { tone: 'error' }),
								)
							}
							onReview={
								// A review is asked about the project's own folder.
								canReview && !addedRepository
									? (base) =>
											openReview(
												base.kind === 'branch'
													? { kind: 'branch', branch: base.ref }
													: base.kind === 'commit'
														? { kind: 'commit', sha: base.sha }
														: { kind: 'uncommitted' },
											)
									: undefined
							}
							// Changes offers this beside what is staged.
							onCommit={canCommit ? () => openCommit(true) : undefined}
							dark={darkTheme}
							top={
								<ReplyUndo
									rows={replyUndoRows(
										{ ...thread, ...work },
										api.undoPreview && api.undoTurn
											? (turnId) => setUndoingTurn({ sessionId, turnId })
											: undefined,
										undoKept,
										canRedo && api.undoPreview && api.undoTurn
											? (turnId) => setUndoingTurn({ sessionId, turnId, redo: true })
											: undefined,
									)}
								/>
							}
						/>
					</LineFeedback.Provider>,
				),
			}
		}
		if (kind === 'browser')
			return {
				title: <BrowserTabs browser={browserPane} />,
				body: (
					<BrowserBody
						browser={browserPane}
						autoVerify={autoVerify}
						servers={{
							...devServers,
							open: openServerPage,
							addServer:
								loading || harnessBusy || frozen || cliSurface
									? undefined
									: () =>
											void atBox(() => send('current', ADD_SERVER_PROMPT, false, undefined, true)),
							ask:
								loading || harnessBusy || frozen || cliSurface
									? undefined
									: (server) =>
											void atBox(() =>
												send('current', startPrompt(server.name), false, undefined, true),
											),
						}}
					/>
				),
			}
		const homeId = 'files:home'
		return {
			title: (
				<PaneTabs
					label="Files"
					tabs={[
						{
							id: homeId,
							label: 'Files',
							fixed: true,
							icon: <FolderTreeIcon className="size-4" />,
						},
						...filesTabs.map(fileTabItem),
					]}
					active={activePath ? `file:${activePath}` : homeId}
					onSelect={(id) => {
						const path = id === homeId ? undefined : id.slice('file:'.length)
						guardFile(filesProjectId, path === activePath ? undefined : activePath, () =>
							updatePanelTabs((state) =>
								path === undefined
									? { ...state, active: undefined, browsing: false, line: undefined }
									: activatePanelTab(state, fileTab(path)),
							),
						)
					}}
					onClose={(id) => {
						const path = id.slice('file:'.length)
						guardFile(filesProjectId, path, () =>
							updatePanelTabs((state) => closePanelTab(state, fileTab(path))),
						)
					}}
				/>
			),
			body:
				project && filesEnabled && filesProjectId ? (
					activePath ? (
						<LineFeedback.Provider value={lineFeedback}>
							<FilePanelBody
								edits={fileEdits}
								find={findOffer}
								key={sessionId}
								api={api}
								projectId={filesProjectId}
								projectName={conversationFiles ? SCRATCH_LABEL : project.name}
								projectFolder={conversationFiles ? undefined : workAt.folder}
								activePath={activePath}
								line={panelTabs.line}
								editors={editors}
								dark={darkTheme}
								wide={false}
								browsing={false}
								onOpenPath={openProjectFile}
								onOpenInBrowser={canOpenFileInBrowser ? openFileInBrowser : undefined}
								onSaveCopy={api.saveSessionOutput ? saveFileCopy : undefined}
								onNotice={announce}
								refreshToken={filesRefresh}
								previewRefreshToken={previewRefresh}
								onExpandedFolders={setExpandedFileFolders}
								marks={fileMarks?.projectId === filesProjectId ? fileMarks.marks : undefined}
								treeActions={fileTreeMenu}
							/>
						</LineFeedback.Provider>
					) : (
						<div className="file-panel" data-wide data-files-home>
							{conversationFiles && (
								<h3 className="conversation-files-heading" data-conversation-files-heading>
									{CONVERSATION_FILES_HEADING}
								</h3>
							)}
							<FileTree
								key={sessionId}
								api={api}
								onExpandedFolders={setExpandedFileFolders}
								projectId={filesProjectId}
								home
								onOpen={(path) => openProjectFile(path)}
								refreshToken={filesRefresh}
								marks={fileMarks?.projectId === filesProjectId ? fileMarks.marks : undefined}
								actions={fileTreeMenu}
							/>
							{conversationFiles && elsewhereOutputs.length > 0 && (
								<section className="conversation-files-elsewhere" data-conversation-elsewhere>
									<h3 className="conversation-files-heading">Saved somewhere else</h3>
									<ul>
										{elsewhereOutputs.map((file) => (
											<li key={file.path}>
												<button
													type="button"
													className="conversation-files-row"
													title={file.path}
													onClick={() => openOutputBeside(file.path)}
												>
													<FileTypeIcon path={file.name} />
													<span className="conversation-files-name">{file.name}</span>
													<span className="conversation-files-folder">{file.folder}</span>
												</button>
											</li>
										))}
									</ul>
								</section>
							)}
						</div>
					)
				) : (
					<div className="pane-empty">
						<p>Files are shown for a project folder.</p>
					</div>
				),
		}
	}
	const headerActions =
		headerActionsVisible && conversation ? (
			<div className="conversation-header-actions">
				<PaneButtons
					open={paneOpen}
					onToggle={(kind) =>
						togglePaneKind(
							kind,
							kind === 'changes' && totals.files > 0 ? showConversationChanges : undefined,
						)
					}
					unavailable={{
						...(filesEnabled ? {} : { files: 'Files are shown for a project folder.' }),
						...(terminalReady || stripTerminals.length > 0
							? {}
							: {
									terminal:
										terminalUnavailableReason({ bridge: Boolean(terminalBridge), project }) ??
										'Terminals are not available here.',
								}),
						...(makingHere ? { terminal: WORKTREE_STILL_MAKING } : {}),
					}}
					started={startedConversation && !pageOpen}
					changes={{
						files: totals.files,
						added: totals.added,
						removed: totals.removed,
						partial: changesPartial,
					}}
					tasks={{
						show: showTasksButton(visibleJobs.length, paneOpen.tasks),
						running: visibleJobs.filter((job) => job.status === 'running').length,
					}}
					mac={macPlatform}
					disabled={loading || harnessBusy || frozen}
					viewOptions={{
						onSideChat:
							api.askSideChat && !palConversation && !externalHarness
								? () => runConversationAction('side-chat', conversation, null)
								: undefined,
						sideChatReason:
							loading || harnessBusy || frozen ? 'Wait for the conversation to open.' : undefined,
						children:
							sessionId && api.keepAwake && !palConversation ? (
								<KeepAwakeItem api={api} sessionId={sessionId} />
							) : null,
					}}
				/>
			</div>
		) : null
	// The View menu lists the panels this pane's header offers now.
	const menuPanes: PaneMenuState = {}
	if (headerActionsVisible && conversation && !pageOpen && !loading && !frozen) {
		const started = startedConversation
		for (const kind of MENU_PANES) {
			const offered = started
				? kind !== 'tasks' || showTasksButton(visibleJobs.length, paneOpen.tasks)
				: paneAvailableBeforeStart(kind)
			const blocked =
				(kind === 'files' && !filesEnabled) ||
				(kind === 'terminal' && (makingHere || !(terminalReady || stripTerminals.length > 0)))
			if (offered && !blocked) menuPanes[kind] = paneOpen[kind]
		}
		// A subagent's panel is the details panel too: it is on screen and can be closed.
		if (openedAgent) menuPanes.session = true
	}
	usePaneMenuState(api, focused, menuPanes, (kind) => {
		const host = paneRoot.current
		if (!host || kind === 'session' || !hasPane(paneLayout, kind)) return false
		// As `togglePaneKind` reads it: such a panel is brought up by its command, not closed.
		if (host.dataset.paneMode === 'overlay') return host.dataset.paneFront !== kind
		if (!paneLayout.sessionWanted || !detailsOpen || host.clientWidth <= 0) return false
		return fitPanes(paneLayout, host.clientWidth, host.clientHeight).yielded === true
	})
	// An engine that says it needs an account is remembered as signed out, so Settings > Updates can
	// say so. It is forgotten only on proof: a finished reply from a conversation on that engine.
	const signInEngine = signInHelpForConversation(
		savedSettings.error || rawError || project?.error || '',
		externalHarness,
	)?.engine
	const repliedEngine = thread.messages.some(
		(message) => message.role === 'assistant' && message.status !== 'pending' && message.text,
	)
		? surfaceEngine
		: undefined
	// biome-ignore lint/correctness/useExhaustiveDependencies: the two names are the whole input.
	useEffect(() => {
		if (signInEngine) setEngineSignedOut(signInEngine, true)
		else if (repliedEngine && repliedEngine !== 'namzu') setEngineSignedOut(repliedEngine, false)
	}, [signInEngine, repliedEngine])
	// What the sidebar draws. Until a project's own list arrives it shows that project's remembered
	// rows; the live state above is never mixed with them, so nothing that decides whether a
	// conversation or a tab exists can be fooled by a picture of last time.
	const sidebarSettled = useRef(false)
	// A project that stays slow must not hide a new row for good: once the person acts on the
	// sidebar, what is listed is what they are looking at. The snapshot still waits for the lists.
	const sidebarTouched = useRef(false)
	if (
		!sidebarSettled.current &&
		projectsLoaded &&
		catalogueReady &&
		projects.every((item) => item.status !== 'connecting') &&
		projects.every((item) => !(item.trusted && item.status === 'ready') || lists.has(item.id))
	) {
		sidebarSettled.current = true
		quietSidebarMotion.current = true
	}
	const newScreenIsOpen = newScreenOpen({
		railSection,
		palsPage,
		newProjectOpen,
		settingsOpen,
		computerPage,
		project,
		sessionId,
		atHome: homeShown,
		conversation,
		thread: historyPending ? undefined : threads[sessionId],
		openedFromProject:
			projectLanding.current?.session === sessionId &&
			projectLanding.current.generation === navigation.current,
	})
	const [rememberedRows] = useState(() =>
		withFrontRow(
			sidebarStart?.snapshot?.conversations,
			sidebarStart?.tabs.find((view) => view.id === group.activeTabId),
		),
	)
	const shownRows = useRef<ConversationView[]>([])
	const listedRows = withRememberedRows(
		withLocalActivity(conversations, localActivity).filter(
			(view) =>
				view.palId || view.title !== 'New conversation' || threads[view.id]?.messages.length,
		),
		rememberedRows ?? [],
		lists,
		projects,
		removedCatalogue,
	)
	const sidebarRows = stableConversationRows(
		listedRows,
		shownRows.current,
		deliveredKeys.current,
		sidebarSettled.current || sidebarTouched.current,
	)
	// The tab a start brings back is the one in front before it has been read.
	const sidebarSession = sessionId || (restoreHold ? group.activeTabId : '')
	useLayoutEffect(() => {
		shownRows.current = sidebarRows
		quietSidebarMotion.current = false
	})
	keyCommandRef.current = (id) => {
		if (id === 'next-attention') {
			const next = nextNeedingAttention(
				sidebarRows,
				(row) => {
					const held = row === sessionId ? thread : threads[row]
					if (conversationWaits(held)) return 'waiting'
					return unreadConversations.has(row) ? 'unread' : undefined
				},
				chatCovered || pageOpen || settingsOpen ? '' : sessionId,
			)
			const view = sidebarRows.find((row) => row.id === next)
			if (!view) return
			// As for a notification pressed: what covers the conversation steps back.
			setSettingsOpen(false)
			showInPaneRef.current(view)
			return
		}
		if (pageOpen || chatCovered) return
		if (id === 'previous-own-message') jumps.stepOwnMessage('previous')
		else if (id === 'next-own-message') jumps.stepOwnMessage('next')
		else if (id === 'open-model-menu') setModelMenuRequest((count) => count + 1)
		else
			setComposerKeyPress((last) => ({
				action: id === 'open-mode-menu' ? 'mode' : id === 'open-effort-menu' ? 'effort' : id,
				count: (last?.count ?? 0) + 1,
			}))
	}
	// Pals the same way: the remembered ones stand in until the live list answers.
	const rememberedPals = sidebarStart?.snapshot?.pals
	const sidebarPals = useMemo<PalView[]>(
		() =>
			(palsLoading || palsLoadFailed) && rememberedPals
				? rememberedPals.map((item) => ({
						...item,
						purpose: '',
						revision: 0,
						workspace: '',
						model: null,
						createdAt: '',
						updatedAt: '',
					}))
				: pals,
		[palsLoading, palsLoadFailed, rememberedPals, pals],
	)
	const [expandedProjects, setExpandedProjects] = useState(initialExpanded)
	const reportExpanded = useCallback(
		(ids: string[]) =>
			setExpandedProjects((previous) => (previous.join('\n') === ids.join('\n') ? previous : ids)),
		[],
	)
	// What the archive held when last read, else what the last run remembered.
	// A read that left a project out is a partial count and is never taken for the whole. A
	// connected folder that is not trusted is never read (main refuses it), so it does not hold
	// the count back; one that is still connecting does, until it can be read.
	const archiveOwners = projects.filter(
		(item) =>
			!item.palId &&
			!item.isChat &&
			!item.missing &&
			item.status !== 'error' &&
			!(item.status === 'ready' && !item.trusted),
	)
	const archiveComplete = archiveOwners.every((item) => archived.read.has(item.id))
	// Some have not answered yet, so what is there may be only a part.
	const archiveComing = archiveOwners.some((item) => !archived.answered.has(item.id))
	const archivedCount =
		archived.load.status === 'ready' && archiveComplete
			? archived.load.rows.filter((item) => {
					const project = projects.find((entry) => entry.id === item.projectId)
					return project && !project.missing
				}).length
			: sidebarStart?.snapshot?.archivedCount
	// The picture for the next start; main keeps it on disk. A project that has not answered yet keeps
	// what was remembered of it, so one slow folder does not hold back what changed in the others.
	const arrangement = useSidebarArrangement()
	const snapshotText =
		(sidebarSettled.current || (projectsLoaded && rememberedRows)) && !palsLoading
			? JSON.stringify({
					v: 1,
					// A Pals read that failed says nothing about which Pals exist; last time's stand.
					pals: palsLoadFailed
						? (rememberedPals ?? [])
						: pals.map(({ id, name, appearance, paused }) => ({
								id,
								name,
								...(appearance ? { appearance } : {}),
								paused,
							})),
					conversations: snapshotConversations(
						rowsToRemember(listedRows, rememberedRows ?? [], lists, removedCatalogue),
						projects,
						new Set([
							sidebarSession,
							...arrangement.sections.flatMap((section) => section.conversations),
						]),
					),
					expandedProjects,
					olderProjects: projects.map((item) => item.id).filter((id) => olderProjects.has(id)),
					...(archivedCount !== undefined ? { archivedCount } : {}),
				} satisfies SidebarSnapshot)
			: ''
	useEffect(() => {
		if (!snapshotText) return
		const value = JSON.parse(snapshotText) as SidebarSnapshot
		rememberSidebar({ snapshot: value })
		void api.setSidebarSnapshot?.(value).catch(() => undefined)
	}, [snapshotText, api])
	// The last messages of the conversation in front are kept for the next start's first screen,
	// once a reply has settled: the saved picture is drawn while the engine is still connecting.
	useEffect(() => {
		if (
			!api?.setTranscriptSnapshot ||
			!sessionId ||
			!project ||
			palConversation ||
			historyPending ||
			restoringTabs ||
			thread.running ||
			thread.messages.length === 0
		)
			return
		const timer = setTimeout(() => {
			const messages = thread.messages
				.filter((message) => message.text)
				.map((message) => ({
					role: message.role,
					text: shownReplyText(message.text, message.citations),
				}))
			if (messages.length === 0) return
			void api
				.setTranscriptSnapshot?.({
					v: 1,
					sessionId,
					projectId: project.id,
					savedAt: Date.now(),
					messages,
				})
				.catch(() => undefined)
		}, 1500)
		return () => clearTimeout(timer)
	}, [api, sessionId, project, palConversation, historyPending, restoringTabs, thread])
	useEffect(() => rememberSidebar({ projects: projectRecords }), [projectRecords])
	// A remembered row that is clicked before its project has connected opens once the project
	// lists it, or says so if it turns out not to be there. A remembered Pal waits the same way.
	const openPalRef = useRef(openPal)
	openPalRef.current = openPal
	useEffect(() => {
		void waitingTick
		const waiting = paneWay.current.waiting
		// Nothing opens in a pane that is being moved: it is opened after that.
		if (!waiting || frozen) return
		if (navigationSuperseded(waiting.navigation)) {
			paneWay.current.waiting = undefined
			return typedAhead.settle(waiting.navigation)
		}
		const live = rowNow(waiting.view, { conversations, lists, projects })
		if (live === 'waiting') return
		paneWay.current.waiting = undefined
		if (live !== 'gone') {
			void act(() => heldKeyboard.goOn(() => openConversation(live, waiting.collection)))
			return
		}
		setWaitingTick((value) => value + 1)
		typedAhead.settle(waiting.navigation)
		earlyKeys.over(waiting.navigation)
		if (waiting.gone) return waiting.gone()
		setError('This conversation is no longer available.')
	}, [
		conversations,
		lists,
		projects,
		frozen,
		act,
		openConversation,
		waitingTick,
		navigationSuperseded,
		typedAhead,
		earlyKeys,
	])
	/** Something done to a row is asking the person already: the next that asks comes after it. */
	const rowAsks = Boolean(
		useRowRenaming() ||
			movingConversations ||
			worktreeMove ||
			renamingConversation ||
			removingConversation ||
			deletingConversation,
	)
	useEffect(() => {
		void waitingTick
		// Nothing can be done from a pane that is being moved.
		if (frozen) return
		const { ready, gone } = rowActionsWaiting.take({ conversations, lists, projects }, rowAsks)
		for (const run of ready) run()
		// What was asked may have needed no answer after all: the next is looked at again.
		if (ready.length) setWaitingTick((value) => value + 1)
		if (gone.length) setError('This conversation is no longer available.')
	}, [conversations, lists, projects, frozen, rowAsks, waitingTick, rowActionsWaiting])
	useEffect(() => {
		const waiting = paneWay.current.pressed
		if (!waiting?.pal || palsLoading || frozen) return
		forgetDeferred()
		if (navigationSuperseded(waiting.navigation)) return
		const live = pals.find((item) => item.id === waiting.pal)
		if (live) return void act(() => heldKeyboard.goOn(() => openPalRef.current(live)))
		typedAhead.settle(waiting.navigation)
		earlyKeys.over(waiting.navigation)
	}, [palsLoading, pals, frozen, act, navigationSuperseded, forgetDeferred, typedAhead, earlyKeys])
	const content = (
		<LinkRoutedToasts route={routeLink} focused={focused} pane={paneRoot}>
			{focused &&
				shell &&
				createPortal(
					<>
						<ExtensionsLayer
							api={api}
							pane={paneRoot}
							openSettings={() => openSettings('plugins')}
							closeSettings={closeSettings}
						/>
						{communicationOwner &&
							pal?.id === communicationOwner.palId &&
							sessionId === communicationOwner.sessionId && (
								<PalCommunicationDialog
									key={`${sessionId}:${pal.id}:${communicationOwner.tab ?? 'general'}`}
									api={api}
									sessionId={sessionId}
									pal={pal}
									tab={communicationOwner.tab}
									conversationTitle={(id) => conversations.find((item) => item.id === id)?.title}
									settings={{
										pal,
										disabled: palBusy || palsSaving,
										onCustomize: () => {
											setCommunicationOwner(undefined)
											showPalEditor(pal)
										},
										onTogglePause: () => {
											setCommunicationOwner(undefined)
											togglePalPaused(pal)
										},
										onDelete: api.deletePal
											? () => {
													setCommunicationOwner(undefined)
													requestPalDeletion(pal)
												}
											: undefined,
									}}
									onClose={() => setCommunicationOwner(undefined)}
									returnFocus={() =>
										communicationTrigger.current?.isConnected ? communicationTrigger.current : null
									}
								/>
							)}
						{(creatingPal || editingPal) && (
							<PalCustomizeDialog
								key={editingPal ? `${editingPal.id}:${editingPal.revision}` : 'new'}
								editing={editingPal}
								existingNames={pals
									.filter((item) => item.id !== editingPal?.id)
									.map((item) => item.name)}
								saving={palsSaving}
								error={palsError}
								model={draftPalModel}
								onModelChange={setDraftPalModel}
								onClose={() => {
									setCreatingPal(false)
									setEditingPal(undefined)
								}}
								onSave={savePal}
								onDelete={api.deletePal ? requestPalDeletion : undefined}
								loadProviders={api.palProviders}
								loadModels={api.palModels}
								preferredModel={composerModel}
							/>
						)}
						{folderAccess &&
							(() => {
								const target = folderAccess.pending
									? { id: folderAccess.projectId, ...folderAccess.pending }
									: projects.find((item) => item.id === folderAccess.projectId)
								if (!target) return null
								const pickedBox = () =>
									folderAccess.box?.generation === navigation.current
										? folderAccess.box.owner
										: undefined
								// Cancelled: what waited for this folder stays where it was written.
								const cancelAccess = (chooseAgain = false) => {
									const source = pickedBox()
									const landed = paneWay.current.owed
									if (landed?.id === target.id) landed.held = undefined
									setFolderAccess(undefined)
									if (!chooseAgain) {
										// A folder that never came into the app led nowhere.
										if (folderAccess.pending && !newProjectOpenRef.current)
											turnBack(navigation.current)
										return
									}
									// Asked for the New project form's folder: the form stays and takes the other one.
									if (newProjectOpenRef.current && folderAccess.pending)
										newProjectFolder.current?.()
									else void act(() => openProject(source))
								}
								// Over the New project form the focus goes back into it, not to what it covers.
								const accessReturnFocus = () =>
									document.querySelector<HTMLElement>(
										newProjectOpenRef.current && folderAccess.pending
											? '.new-project-dialog .new-project-add'
											: '.welcome .primary',
									)
								// Trusting a pending folder adds it: the row appears at once, the engine starts behind it.
								const trustPending = async (proof: string | undefined) => {
									if (!proof || !api.trustFolder)
										throw new Error('Restart the desktop app, then choose the folder again.')
									// Sending is held from the answer until the first conversation is in front, not
									// only while it is made: the trusted folder is usable in between.
									const { source, generation } = startFolderTry(folderAccess.box, navigation)
									setLoading(true)
									try {
										const { createNote, alreadyAdded, ...added } = await api.trustFolder(proof)
										setFolderAccess(undefined)
										if (createNote) notify(createNote, { tone: 'warning' })
										if (!alreadyAdded) setSetupOffer(added.id)
										const asked = newProjectWaiting.current
										if (alreadyAdded && asked?.token === proof)
											notify(alreadyAddedText(added.name, asked.input), { tone: 'warning' })
										await landOnProject(added, generation, source)
									} finally {
										if (generation === navigation.current) setLoading(false)
									}
								}
								if (folderAccess.check && folderAccess.pending) {
									const token = folderAccess.check.token
									const checkFolder = api.checkFolder
									return (
										<FolderTrustDialog
											key={`folder-trust:${token}`}
											name={folderAccess.pending.name}
											path={folderAccess.pending.path}
											token={token}
											check={(proof) =>
												checkFolder
													? checkFolder(proof)
													: Promise.reject(new Error('Restart the desktop app.'))
											}
											openGuide={
												api.openExternal
													? (url) => void api.openExternal?.(url).catch(() => undefined)
													: undefined
											}
											onTrust={() => trustPending(token)}
											onCancel={(chooseAgain) => {
												void api.cancelFolderCheck?.(token)?.catch(() => undefined)
												// A drive or system folder offers "Choose another folder".
												cancelAccess(chooseAgain)
											}}
											returnFocus={accessReturnFocus}
										/>
									)
								}
								return (
									<FolderAccessDialog
										key={`folder-access:${target.id}:${folderAccess.broad ? 'broad' : folderAccess.risky ? 'risky' : 'review'}`}
										name={target.name}
										path={target.path}
										broad={folderAccess.broad?.kind}
										risky={folderAccess.risky?.found}
										details={folderAccess.risky?.details}
										incomplete={folderAccess.risky?.incomplete}
										changed={
											'settingsChanged' in target && !folderAccess.risky && !folderAccess.broad
												? target.settingsChanged
												: undefined
										}
										onClose={() => cancelAccess()}
										returnFocus={accessReturnFocus}
										onCancel={() => cancelAccess(Boolean(folderAccess.broad))}
										onConfirm={async () => {
											// Confirming a known folder is consent the renderer captured: the person
											// already added it. A broad folder needs main's token; main answers an
											// unproven broad folder with a token, and this dialog asks again.
											if (folderAccess.pending) {
												await trustPending(folderAccess.broad?.token ?? folderAccess.risky?.token)
												return
											}
											const token = folderAccess.broad?.token ?? folderAccess.risky?.token
											const result = await api.trustProject(target.id, token)
											// The person has answered: what is still said to have changed was written since.
											if (!result.broadFolder && !result.riskySettings)
												promptedChanges.current.delete(result.id)
											updateProject(result)
											setFolderAccess(
												result.broadFolder
													? { projectId: result.id, broad: result.broadFolder }
													: result.riskySettings
														? { projectId: result.id, risky: result.riskySettings }
														: undefined,
											)
										}}
									/>
								)
							})()}
						<ProjectSettingsHost
							openConversation={(tabId) =>
								void onAction({ kind: 'open', tabId, groupId: context.current.group.id })
							}
						/>
						{deletingPal && (
							<ConfirmRemovalDialog
								key={`delete-pal:${deletingPal.id}:${deletingPal.revision}`}
								title={`Delete ${deletingPal.name}?`}
								description={palDeletionCopy(deletingPal).description}
								details={palDeletionCopy(deletingPal).details}
								actionLabel="Delete Pal"
								sideAction={[
									...(api.openPalFolder
										? [
												{
													label: 'Open folder',
													run: () =>
														(api.openPalFolder as (id: string) => Promise<void>)(deletingPal.id),
												},
											]
										: []),
									...(api.copyText
										? [
												{
													label: 'Copy path',
													run: () =>
														(api.copyText as (text: string) => Promise<void>)(
															deletingPal.workspace,
														),
												},
											]
										: []),
								]}
								onClose={() => setDeletingPal(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={() =>
									confirmedRemoval(async () => {
										if (!api.deletePal) throw new Error('Pal deletion is unavailable.')
										const result = await api.deletePal(deletingPal.id, deletingPal.revision)
										if (result.id !== deletingPal.id || result.deleted !== true)
											throw new Error('Pal deletion was not confirmed. Try again.')
									})
								}
							/>
						)}
						{rewinding && (
							<ConfirmRemovalDialog
								title={
									rewinding.both ? 'Restore code and conversation?' : 'Restore code to this prompt?'
								}
								description={
									rewinding.both
										? inPlace
											? 'Restore covered file changes from this prompt onward and rewind the conversation to before it when you send. Files changed outside those replies are left alone.'
											: 'Restore covered file changes from this prompt onward and open a new conversation from before it. Files changed outside those replies are left alone.'
										: 'Restore covered file changes from this prompt onward. Files changed outside those replies are left alone.'
								}
								actionLabel={rewinding.both ? 'Restore both' : 'Restore code'}
								pendingLabel="Restoring…"
								tone="default"
								returnFocus={() => input.current}
								onClose={() => setRewinding(undefined)}
								onConfirm={async () => {
									if (!api.rewindCode || context.current.frozen)
										throw new Error('Wait for this conversation to finish moving.')
									const rewindHere = rewinding.both && inPlace && rewinding.view.id === sessionId
									// First, so that a message that cannot be rewound to changes no file.
									if (rewindHere) await rewindTo(rewinding.before)
									const report = await api
										.rewindCode(rewinding.view.id, rewinding.before)
										.catch(async (failure) => {
											if (rewindHere) await cancelRewind(rewinding.view.id)
											throw failure
										})
									setFilesRefresh(refreshAllFiles)
									const waiting = rewindHere ? pendingRewind(rewinding.view.id) : undefined
									if (waiting && report.changed > 0)
										setPendingRewind(rewinding.view.id, { ...waiting, filesRestored: true })
									const incomplete = report.kept > 0 || report.uncovered
									const files = `${report.changed} ${report.changed === 1 ? 'file' : 'files'}`
									notify(
										incomplete
											? `Restored ${files}. Some changes could not be restored.`
											: `Restored ${files}.`,
										{ tone: incomplete ? 'warning' : 'success' },
									)
									if (rewinding.both && !rewindHere)
										await openFork(rewinding.view, rewinding.before)
								}}
							/>
						)}
						{undoingTurn && api.undoPreview && api.undoTurn && (
							<UndoDialog
								key={`undo:${undoingTurn.sessionId}:${undoingTurn.turnId}:${undoingTurn.redo}`}
								redo={undoingTurn.redo}
								queued={threads[undoingTurn.sessionId]?.queued.length ?? 0}
								onClose={() => setUndoingTurn(undefined)}
								returnFocus={() => input.current}
								loadPreview={(options) =>
									(api.undoPreview as NonNullable<typeof api.undoPreview>)(
										undoingTurn.sessionId,
										undoingTurn.turnId,
										undoingTurn.redo ? { redo: true } : options,
									)
								}
								apply={async (planToken, options) => {
									if (context.current.frozen)
										throw new Error('Wait for this conversation to finish moving.')
									const result = await (api.undoTurn as NonNullable<typeof api.undoTurn>)(
										undoingTurn.sessionId,
										undoingTurn.turnId,
										planToken,
										undoingTurn.redo ? { redo: true } : options,
									)
									// The files moved: the open file, the tree and the Changes view read the disk again.
									if (result.status !== 'plan-changed') {
										setFilesRefresh(refreshAllFiles)
										const summary = undoingTurn.redo
											? result.status === 'applied'
												? { text: 'Reply changes redone.', tone: 'success' as const }
												: { text: 'Some files could not be redone.', tone: 'warning' as const }
											: undoNotice(result)
										notify(summary.text, {
											tone: summary.tone,
											action: {
												label: 'Show',
												onClick: () => {
													openPane('changes')
												},
											},
										})
									}
									return result
								}}
							/>
						)}
						{fileEdits.dialog}
						{renamingConversation && (
							<RenameConversationDialog
								key={`rename-conversation:${renamingConversation.id}`}
								initialTitle={renamingConversation.title}
								onClose={() => setRenamingConversation(undefined)}
								returnFocus={() =>
									renameTrigger.current?.isConnected ? renameTrigger.current : input.current
								}
								onSave={async (title) => {
									if (context.current.frozen)
										throw new Error('Wait for this conversation to finish moving.')
									if (!api.renameConversation) throw new Error('Renaming is unavailable.')
									upsertConversation(await api.renameConversation(renamingConversation.id, title))
								}}
							/>
						)}
						{archivingChats && (
							<ConfirmRemovalDialog
								key={`archive-chats:${archivingChats.project.id}`}
								{...archiveProjectChatsCopy(
									archivingChats.project.name,
									archivingChats.total,
									archivingChats.running,
									workingThreadsIn(archivingChats.project.id),
									olderProjects.has(archivingChats.project.id),
								)}
								failureAction="archive these conversations"
								tone={
									archivingChats.running > 0 || workingThreadsIn(archivingChats.project.id) > 0
										? 'destructive'
										: 'default'
								}
								onClose={() => setArchivingChats(undefined)}
								returnFocus={projectRemovalReturnFocus}
								onConfirm={() =>
									confirmedRemoval(() =>
										archiveProjectChats(archivingChats.project, archivingChats.running),
									)
								}
							/>
						)}
						{worktreeMove && (
							<SettingsConfirmDialog
								copy={WORKTREE_MOVE_COPY}
								failed="move this conversation"
								onConfirm={() => moveIntoWorktree(worktreeMove.view)}
								onCancel={() => setWorktreeMove(undefined)}
								returnFocus={() =>
									worktreeMove.trigger?.isConnected
										? worktreeMove.trigger
										: document.querySelector<HTMLElement>('.composer-input')
								}
							/>
						)}
						{movingConversations && (
							<MoveToProjectDialog
								rows={movingConversations.rows}
								projects={projects}
								confirmBefore={desktopSettings.settings?.confirmMoveConversation ?? true}
								onMove={performMove}
								onClose={() => closeMove(false)}
								returnFocus={() =>
									movingConversations.trigger?.isConnected
										? movingConversations.trigger
										: document.querySelector<HTMLElement>('.sidebar-new-conversation')
								}
							/>
						)}
						{removingConversation && (
							<ConfirmRemovalDialog
								key={`remove-conversation:${removingConversation.view.id}`}
								title={
									removingConversation.running ? 'Stop and archive?' : 'Archive this conversation?'
								}
								description={`${
									removingConversation.running
										? `“${removingConversation.view.title || 'Untitled'}” is still working. Namzu stops the reply, then archives it. `
										: ''
								}It leaves your sidebar. Its history stays saved on this computer.${waitingFate(removingConversation.view.id, 'kept')}`}
								actionLabel={removingConversation.running ? 'Stop and archive' : 'Archive'}
								pendingLabel={removingConversation.running ? 'Stopping…' : 'Archiving…'}
								onClose={() => setRemovingConversation(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={() =>
									confirmedRemoval(() =>
										archiveConversation(
											removingConversation.view,
											true,
											removingConversation.running,
										),
									)
								}
							/>
						)}

						{deletingConversation && (
							<ConfirmRemovalDialog
								key={`delete-conversation:${deletingConversation.view.id}`}
								title={
									deletingConversation.running ? 'Stop and delete?' : 'Delete this conversation?'
								}
								description={`${
									deletingConversation.running
										? `“${deletingConversation.view.title || 'Untitled'}” is still working. Namzu stops the reply first. `
										: ''
								}${deleteConversationBody(deletingConversation.view)}${waitingFate(deletingConversation.view.id, 'deleted')}`}
								actionLabel={deletingConversation.running ? 'Stop and delete' : 'Delete'}
								pendingLabel={deletingConversation.running ? 'Stopping…' : 'Deleting…'}
								failureAction="delete it"
								onClose={() => setDeletingConversation(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={() =>
									confirmedRemoval(async () => {
										const id = deletingConversation.view.id
										if (!api.deleteConversation)
											throw new Error('Deleting a conversation is unavailable.')
										await api.deleteConversation(
											id,
											deletingConversation.running ? { stop: true } : undefined,
										)
										withdrawFromArchiveNotice(id)
										notify('Conversation deleted', { tone: 'success' })
									})
								}
							/>
						)}
						{deletingArchived && (
							<ConfirmRemovalDialog
								title="Delete this conversation?"
								description={`${deleteConversationBody(deletingArchived)}${waitingFate(deletingArchived.id, 'deleted')}`}
								actionLabel="Delete"
								pendingLabel="Deleting…"
								failureAction="delete it"
								onClose={() => setDeletingArchived(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={async () => {
									const id = deletingArchived.id
									if (!api.deleteConversation)
										throw new Error('Deleting a conversation is unavailable.')
									await api.deleteConversation(id)
									withdrawFromArchiveNotice(id)
									notify('Conversation deleted', { tone: 'success' })
								}}
							/>
						)}
						{deletingMany && (
							<ConfirmRemovalDialog
								title={deleteManyTitle(deletingMany.rows.length)}
								description={deleteManyBody(deletingMany.rows, deletingMany.kept, projectRecords)}
								actionLabel="Delete"
								pendingLabel="Deleting…"
								failureAction="delete them"
								onClose={() => setDeletingMany(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={async () => {
									if (!api.deleteConversation)
										throw new Error('Deleting a conversation is unavailable.')
									const { deleted, failed, restored } = await deleteEach(
										deletingMany.rows,
										async (row) => {
											await api.deleteConversation?.(row.id, { archivedOnly: true })
											withdrawFromArchiveNotice(row.id)
											removeArchiveRow(row.id)
										},
									)
									archived.refresh()
									notify(deleteManyResult(deleted, failed, restored), {
										tone: failed || restored.length ? 'warning' : 'success',
									})
								}}
							/>
						)}
						{archivedPreview && (
							<Dialog.Root
								open
								onOpenChange={(open) => {
									if (!open) setArchivedPreview(undefined)
								}}
							>
								<Dialog.Portal>
									<Dialog.Backdrop className="dialog-scrim" />
									<Dialog.Viewport className="dialog-viewport">
										<Dialog.Popup className="dialog-popup max-w-2xl">
											<Dialog.Title className="dialog-title">
												{archivedPreview.view.title}
											</Dialog.Title>
											<Dialog.Description className="dialog-body">
												Restore this conversation to reply.
											</Dialog.Description>
											<div className="relative">
												{previewFind && (
													<ConversationFind
														key={archivedPreview.view.id}
														ask={previewFind}
														root={() => previewBody.current}
														ready
														earlier={previewEarlier}
														onJump={() => {}}
														onClose={() => setPreviewFind(undefined)}
													/>
												)}
												<div className="max-h-[55vh] overflow-y-auto" ref={previewBody}>
													<WholeMessageContext.Provider
														value={api.wholeMessage ? previewEarlier.showWhole : null}
													>
														<EarlierMessages
															key={archivedPreview.view.id}
															earlier={previewEarlier}
															page={(past) => (
																<Transcript
																	past
																	thread={past}
																	modelFacts={modelFacts}
																	renderPromptAction={copyPreviewed}
																/>
															)}
														/>
														<Transcript
															thread={archivedPreview.thread}
															modelFacts={modelFacts}
															renderPromptAction={copyPreviewed}
														/>
													</WholeMessageContext.Provider>
												</div>
											</div>
											<textarea
												className="w-full"
												aria-label="Message"
												placeholder="Archived conversation"
												disabled
											/>
											<div className="dialog-actions">
												<Dialog.Close render={<Button variant="ghost-muted" />}>Close</Dialog.Close>
												<Button
													disabled={Boolean(restoringArchived)}
													onClick={() => restoreArchivedConversation(archivedPreview.view)}
												>
													Restore
												</Button>
											</div>
										</Dialog.Popup>
									</Dialog.Viewport>
								</Dialog.Portal>
							</Dialog.Root>
						)}

						{discardingDraft && (
							<ConfirmRemovalDialog
								key={`discard-draft:${discardingDraft.id}`}
								title="Discard draft?"
								description="This conversation has not been written in yet. Closing it throws away what you typed and any files you attached."
								actionLabel="Discard"
								pendingLabel="Discarding…"
								onClose={() => setDiscardingDraft(undefined)}
								returnFocus={removalReturnFocus}
								onConfirm={async () => {
									const target = discardingDraft
									const files = attached.get(target.id)
									// The removal runs inside confirmedRemoval; closing the tab waits for it, because
									// the tab's controller waits for every operation in flight and would wait for itself.
									await confirmedRemoval(async () => {
										draftEditRevisions.current.set(
											target.id,
											(draftEditRevisions.current.get(target.id) ?? 0) + 1,
										)
										putInBox(target.id, { words: '', shell: false })
										await api.saveDraft(target.id, '')
										for (const file of files) await api.removeAttachment(target.id, file.id)
										if (files.length > 0) await attached.reload(target.id)
									})
									await onAction({
										kind: 'close',
										groupId: group.id,
										tabId: target.id,
										remember: true,
									})
								}}
							/>
						)}
						{!settingsOpen && projectRemovalDialog}
						<CommandPalette
							open={commandOpen}
							onOpenChange={setCommandOpen}
							triggerRef={commandTrigger}
							fallbackFocusRef={input}
							items={commandItems}
							loading={commandListing.loading}
							notice={commandListing.notice}
							onRetry={refreshCommands}
							onQueryChange={conversationSearch.onQueryChange}
							textMatches={conversationSearch.matches}
							searching={conversationSearch.searching}
							searchIncomplete={conversationSearch.incomplete}
							onSearchRetry={conversationSearch.retry}
							projectSearch={projectSearch}
						/>
						<ShortcutsSheet
							open={shortcutsOpen}
							onOpenChange={setShortcutsOpen}
							overrides={commandShortcuts}
							sending={{
								enter: desktopSettings.settings?.composerEnter,
								followUp: desktopSettings.settings?.followUpBehavior,
							}}
							platform={sheetPlatform(navigator.platform)}
							fallbackFocusRef={input}
						/>
						<WhatsNewDialog
							open={whatsNewOpen}
							onOpenChange={setWhatsNewOpen}
							fallbackFocusRef={input}
						/>
						<WindowTitlebar
							appearance={appearance}
							onBack={() => void act(() => navigateHistory(-1))}
							onForward={() => void act(() => navigateHistory(1))}
							canGoBack={canGoBack}
							canGoForward={canGoForward}
							onToggleSidebar={toggleSidebar}
							sidebarExpanded={sidebarShown || sidebarPeek.peek}
							sidebarPeeking={sidebarPeek.peek}
							sidebarPeeks={!sidebarShown}
							waitingUnseen={waitingUnseen}
							sidebarNotice={sidebarNotice}
							onOpenProject={() => void act(openProject)}
							onCreateProject={openNewProject}
							onNewConversation={() => void act(newConversation)}
							onNewWindow={() => newTabMenuAction('window')}
							onOpenSettings={() => openSettings()}
							update={update}
							onError={setError}
						/>
						{update && <UpdateAnnouncer state={update.state} />}
						<Sidebar
							foot={
								<SidebarFoot
									section={railSection ?? 'home'}
									onSettings={() => openSettings()}
									update={update}
									onUpdateFocusLost={() => input.current?.focus({ preventScroll: true })}
									computerUse={computerUseLauncher}
								/>
							}
							newActive={newScreenIsOpen && !restoreHold}
							projectsRow={
								<ProjectsSidebarRow
									active={railSection === 'projects'}
									onClick={openProjectsPage}
								/>
							}
							scheduled={
								<>
									<ScheduledSidebarRow
										active={railSection === 'scheduled'}
										onClick={() => {
											setScheduledFocus(undefined)
											openScheduled()
										}}
									/>
									<PluginsSidebarRow
										active={railSection === 'customize'}
										onClick={() => openCustomize()}
									/>
									{api.libraryFiles && (
										<LibrarySidebarRow active={railSection === 'library'} onClick={openLibrary} />
									)}
								</>
							}
							projectsLoaded={projectsLoaded}
							activeProject={project}
							collapsedSections={collapsedSections}
							filter={filter}
							onFilterChange={setRecentsFilter}
							view={sidebarView}
							onViewChange={setRecentsView}
							onBatch={runSidebarBatch}
							onMove={api.moveConversations ? moveSelected : undefined}
							onSectionCollapsedChange={setSectionCollapsed}
							initialExpandedProjects={initialExpanded}
							onExpandedProjectsChange={reportExpanded}
							quietMotion={() => quietSidebarMotion.current || !personActed()}
							startSettled={sidebarSettled.current}
							projects={projects.filter(
								(item) => !item.palId && (!hiddenProjects.has(item.id) || item.id === project?.id),
							)}
							pals={
								<PalSidebarSection
									pals={sidebarPals}
									selectedId={palsPage ? undefined : pal?.id}
									unreadIds={unreadPals}
									markers={palMarkers}
									creating={palsPage}
									openingId={palOpening && !palOpening.failure ? palOpening.palId : undefined}
									loading={palsLoading && !rememberedPals}
									failed={palsLoadFailed}
									onRetry={() => setPalsRetry((value) => value + 1)}
									collapsed={collapsedSections.has('pals')}
									onCollapsedChange={(next) => setSectionCollapsed('pals', next)}
									onCreate={showPalOnboarding}
									onOpen={(value) => {
										if (!palsLoading) return void act(() => openPal(value))
										const generation = setOutToWait({ to: value.id })
										paneWay.current.pressed = { navigation: generation, pal: value.id }
										turnBack(generation)
									}}
								/>
							}
							conversations={sidebarRows}
							projectId={palsPage ? '' : projectId}
							sessionId={palsPage ? '' : sidebarSession}
							conversationCollection={conversationCollection}
							rowActions={sidebarRowActions}
							onPress={readAhead}
							onOpenElsewhere={openRowElsewhere}
							threads={threads}
							backgroundWork={backgroundWork}
							unread={unreadConversations}
							open={sideOpen}
							peek={sidebarPeek.peek}
							edgeHint={sidebarPeek.hint}
							floated={sidebarPeek.floated}
							onRemoveProject={api.removeProject ? requestProjectRemoval : undefined}
							onEditProject={requestProjectEdit}
							onPinProject={api.setProjectPinned ? requestProjectPin : undefined}
							pinnedFolders={pinnedFolders}
							projectIcons={projectIcons}
							onArchiveProjectChats={api.archiveProjectChats ? requestArchiveChats : undefined}
							olderProjects={olderProjects}
							onShowOlder={api.olderConversations ? showOlderConversations : undefined}
							loadingOlder={loadingOlder}
							onRestartProject={restartProject}
							onLocateProject={
								api.locateProject ? (value) => void act(() => locateProject(value)) : undefined
							}
							onOpenProjectFolder={
								api.openProjectPath
									? (item) =>
											void act(
												() =>
													api.openProjectPath?.(item.id, '', 'file-manager') ?? Promise.resolve(),
											)
									: undefined
							}
							archive={
								api.archivedConversations
									? {
											view: archiveView,
											rememberedCount: sidebarStart?.snapshot?.archivedCount,
											incomplete: archiveComing,
											onViewChange: setArchiveView,
											onShowArchived: showArchivedConversations,
											load: archived.load,
											onRetry: archived.refresh,
											restoringId: restoringArchived,
											onRestore: restoreArchivedConversation,
											onMore: archived.showMore
												? () =>
														void act(async () => {
															await archived.showMore?.()
														})
												: undefined,
											loadingMore: archived.loadingMore,
											onDelete: api.deleteConversation
												? (view, trigger) => {
														removalTrigger.current = trigger
														setDeletingArchived(view)
													}
												: undefined,
											onDeleteMany: api.deleteConversation ? askDeleteArchived : undefined,
										}
									: undefined
							}
							collapsed={sideCollapsed}
							drawer={mobile}
							opening={loading}
							onClose={() => {
								setSideOpen(false)
								sidebarPeek.close()
							}}
							onCreateProject={openNewProject}
							onNewConversation={() => void act(newConversation)}
							onSearch={openCommands}
							onProject={(id) => void act(() => selectProject(id))}
							onConversation={(view, collection) => {
								// The one a start is bringing back, with its box in front: a press on its
								// own row leaves the cursor there.
								if (view.id === restoreBox && !openingAnother(view.id))
									return input.current?.focus()
								if (conversations.some((item) => item.id === view.id))
									return void act(() => openConversation(view, collection))
								sidebarTouched.current = true
								openWhenListed(view, collection)
							}}
							terminals={terminalGroup?.tabs}
							activeTerminalId={activeTerminal?.id}
							onTerminal={(tab) => {
								endOpening()
								void onAction({ kind: 'open', tabId: tab.id }).catch((failure) =>
									showError(failure, 'open the terminal'),
								)
							}}
							onCloseTerminal={
								api.closeTerminal
									? (tab) =>
											void api
												.closeTerminal?.(tab.id)
												.catch((failure) => showError(failure, 'close the terminal'))
									: undefined
							}
						/>
					</>,
					shell,
				)}
			<main
				ref={paneRoot}
				inert={frozen}
				data-pane-id={group.id}
				data-moving={frozen}
				className="workspace"
				data-side-chat={sideChat?.sessionId === sessionId || undefined}
				data-conversation-bar={!stripVisible || undefined}
				data-pal-workspace={palWorkspace}
				data-computer-chat={computerPage ? chatMotion.renderedLayout : undefined}
				data-chat-minimized={computerPage && floatingChatMinimized}
				data-page={
					railSection === 'customize' ||
					railSection === 'scheduled' ||
					railSection === 'projects' ||
					railSection === 'library'
						? railSection
						: palsPage
							? 'pals'
							: computerPage
								? 'computer'
								: 'chat'
				}
			>
				<WorkspacePageHeader
					className="topbar workspace-conversation-header"
					aria-label="Conversation workspace"
				>
					{stripVisible && (normalTabs.length > 0 || stripTerminals.length > 0) ? (
						groupTabs
					) : palBarVisible && palTabs && pal ? (
						<PalBar
							{...palTabs}
							appearance={pal.appearance}
							status={palContextProps?.status ?? 'idle'}
						/>
					) : barVisible ? (
						<ConversationBar
							title={projectHeader && project ? project.name : barTitle}
							leading={
								projectHeader && project ? (
									<span className="project-header-tile" data-project-header-tile aria-hidden="true">
										<ProjectIconGlyph
											icon={projectIcons.get(project.id)}
											kind={project.kind ?? 'folder'}
											size={16}
										/>
									</span>
								) : undefined
							}
							project={project?.isChat || projectHeader ? undefined : project?.name}
							worktree={projectHeader ? undefined : frontWorktree}
							disabled={loading || harnessBusy || frozen}
							drafts={keptDrafts}
							onSelectDraft={showTab}
							onRename={
								conversation && !activeTerminal && !projectHeader && api.renameConversation
									? async (name) => {
											try {
												upsertConversation(
													(await api.renameConversation?.(conversation.id, name)) ?? conversation,
												)
											} catch (failure) {
												showError(failure, 'rename the conversation')
											}
										}
									: undefined
							}
							onSuggestTitle={
								conversation && !activeTerminal && !projectHeader && api.suggestConversationTitle
									? async () => (await api.suggestConversationTitle?.(conversation.id)) ?? null
									: undefined
							}
							actions={
								conversation && !activeTerminal ? (
									projectHeader && project ? (
										projectMenuActions(project) ? (
											<ProjectMoreMenu
												label={`${project.name} actions`}
												triggerLabel={`Actions for ${project.name}`}
												restoreFocus={() => null}
												actions={projectMenuActions(project) as ProjectRowActions}
											/>
										) : undefined
									) : (
										<>
											<ConversationActionsMenu
												input={conversationActionInput(conversation)}
												mac={macPlatform}
												busy={loading || harnessBusy || frozen}
												label={`More options for ${barTitle}`}
												align="start"
												trigger={
													<Button
														type="button"
														variant="ghost-muted"
														size="icon-xs"
														className="conversation-bar-chevron"
														aria-label={`More options for ${barTitle}`}
													>
														<ChevronDownIcon className="size-4" aria-hidden="true" />
													</Button>
												}
												onAction={(id, trigger) => runConversationAction(id, conversation, trigger)}
											/>
										</>
									)
								) : undefined
							}
						>
							{headerActions}
						</ConversationBar>
					) : !stripVisible && (pageOpen || palsPage) ? (
						<div className="flex-1" aria-hidden="true" />
					) : !pal && !conversation && atHome && (!project || project.isChat) ? (
						// No project, no project part.
						<WorkspaceBreadcrumb ariaLabel="Conversation breadcrumb" className="breadcrumb flex-1">
							<WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
								<h2 className="min-w-0 flex-1">
									<WorkspaceBreadcrumbText data-conversation-title>
										Start a conversation
									</WorkspaceBreadcrumbText>
								</h2>
							</WorkspaceBreadcrumbItem>
						</WorkspaceBreadcrumb>
					) : (
						<WorkspaceBreadcrumb ariaLabel="Conversation breadcrumb" className="breadcrumb flex-1">
							<WorkspaceBreadcrumbItem className="breadcrumb-project shrink">
								<WorkspaceBreadcrumbText className="max-w-40" data-project-label>
									{pal?.name ?? project?.name ?? 'Workspace'}
								</WorkspaceBreadcrumbText>
								{frontWorktree && <WorktreeName worktree={frontWorktree} />}
							</WorkspaceBreadcrumbItem>
							<WorkspaceBreadcrumbSeparator className="breadcrumb-separator">
								<WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
							</WorkspaceBreadcrumbSeparator>
							<WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
								<h2 className="min-w-0 flex-1">
									<WorkspaceBreadcrumbText data-conversation-title>
										{conversation?.title ?? 'Start a conversation'}
									</WorkspaceBreadcrumbText>
								</h2>
							</WorkspaceBreadcrumbItem>
						</WorkspaceBreadcrumb>
					)}
					{headerActionsVisible && !barVisible && headerActions}
				</WorkspacePageHeader>
				{computerPage && pal && palContextProps && (
					<PalComputerView
						id={computerIds.computerPanel}
						{...(stripVisible
							? { 'aria-labelledby': computerIds.computerTab, role: 'tabpanel' }
							: { 'aria-label': `${pal.name}’s computer`, role: 'region' })}
						key={`${pal.id}:${palComputer?.generation ?? 'offline'}`}
						palName={pal.name}
						computer={{
							...palContextProps.computer,
							notice:
								presentComputerNotice(liveStream?.error, {
									setupRan: palSetup.state?.phase === 'ready',
								}) ?? palContextProps.computer.notice,
						}}
						screen={null}
						stream={activeStream}
						hideHeader
						loading={liveStream?.loading ?? false}
						onStreamReady={(id) => {
							if (computerOwner.current.streamId === id) computerInputReadyStream.current = id
						}}
						onStreamDisconnected={(id) => {
							if (computerOwner.current.streamId === id) invalidateComputerInput()
							void api
								.closePalComputerStream?.(id)
								.catch((failure) => showError(failure, 'close the live view'))
						}}
						control={palComputer?.control}
						controlBusy={controlBusy}
						inputBusy={inputBusy}
						inputEnabled={focused && !frozen}
						onBack={showPalChat}
						onRefresh={() => {
							invalidateComputerInput()
							setStreamRefresh((value) => value + 1)
						}}
						onStart={palContextProps.onStartComputer}
						onTakeOver={
							api.takeOverPalComputer
								? () => void act(() => changeComputerControl(true))
								: undefined
						}
						onRelease={
							api.returnPalComputerControl
								? () => void act(() => changeComputerControl(false))
								: undefined
						}
						onInput={api.palComputerInput ? sendComputerInput : undefined}
						onReleaseKeyboard={api.palComputerInput ? releaseComputerKeyboard : undefined}
						onKeyboardFocus={onComputerFocus}
					/>
				)}
				{computerPage &&
					(computerChat === 'hidden' || (computerChat === 'floating' && floatingChatMinimized)) && (
						<Button
							variant="glass"
							size="icon-sm"
							className="computer-chat-launcher"
							aria-label={
								floatingChatMinimized ? 'Restore conversation' : 'Open floating conversation'
							}
							onClick={() => {
								setComputerChat('floating')
								setFloatingChatMinimized(false)
							}}
						>
							<MessageSquare aria-hidden="true" />
						</Button>
					)}
				{computerPage && computerChat === 'hidden' && computerProfileOpen && palContextProps && (
					<div className="computer-profile-overlay">
						<PalContextCard {...palContextProps} />
					</div>
				)}
				{settingsOpen && (
					<SettingsDialog
						onClose={closeSettings}
						returnFocus={settingsReturnFocus}
						stacked={projectRemovalDialog}
						section={settingsSection}
						onSection={(section, focusId) => {
							settingsSectionPending.current = false
							setSettingsSection(section)
							setSettingsFocus(focusId)
						}}
						focusId={settingsFocus}
						request={settingsRequest}
						activeSessionId={sessionId || undefined}
						modelSettingsTarget={
							!palConversation && project?.trusted && project.status === 'ready'
								? {
										projectId,
										sessionId: permissionEngine === 'namzu' ? undefined : sessionId || undefined,
										engine: permissionEngine,
									}
								: undefined
						}
						engineTarget={{
							groupId: group.id,
							...(projectId ? { projectId } : {}),
							...(terminalReady
								? {
										onSignIn: (engine: ExternalEngine) => {
											closeSettings()
											void act(() => openSignInTerminal(engine))
										},
									}
								: {}),
							onShowOutput: (tabId) => {
								closeSettings()
								showTerminal(tabId)
							},
						}}
						settings={desktopSettings}
						appearance={appearance}
						onAppearanceChange={setAppearance}
						projects={projects.filter((item) => !item.palId && !item.isChat)}
						onRemoveProject={api.removeProject ? requestProjectRemoval : undefined}
						onLocateProject={
							api.locateProject ? (value) => void act(() => locateProject(value)) : undefined
						}
						update={
							update
								? {
										...update,
										info: updateInfo,
										onDownload: api.downloadUpdate
											? () =>
													void api
														.downloadUpdate?.()
														.catch((failure) => showError(failure, 'download the update'))
											: undefined,
									}
								: undefined
						}
						usage={usageSettings}
						speech={speech}
						listening={listening}
						info={desktopInfo.info}
						infoError={desktopInfo.error}
						onOpenPlugins={(chip, item) => openCustomize(chip ?? 'all', item)}
						// A page from the browsing history opens in this conversation's browser.
						onOpenAddress={
							browserPane
								? (address) => {
										closeSettings()
										browserPane.act({ kind: 'new', address })
										showAskedRef.current('browser')
									}
								: undefined
						}
						installedAt={{
							...(sessionId ? { sessionId } : {}),
							...(workAt.worktree && connectorProjectId
								? { connectorsOf: connectorProjectId }
								: {}),
						}}
						onOpenFolder={
							api.openDataFolder
								? (kind: DataFolderKind) =>
										void api
											.openDataFolder?.(kind)
											.catch((failure) => showError(failure, 'open the folder'))
								: undefined
						}
						now={Date.now()}
					/>
				)}
				{railSection === 'customize' && (
					<CustomizePage
						api={api}
						connectorFocus={connectorFocus}
						onConnectorFocused={() => setConnectorFocus(undefined)}
						itemFocus={itemFocus}
						onItemFocused={() => setItemFocus(undefined)}
						projectId={project?.trusted && project.status === 'ready' ? projectId : undefined}
						connectorsOf={workAt.worktree ? connectorProjectId : undefined}
						filter={pluginFilter}
						onFilterChange={setPluginFilter}
						scope={pluginsKey}
						working={thread.running}
						{...(sessionWork.state === 'known' ? { backgroundJobs: sessionWork.runningCount } : {})}
						view={pluginStates[pluginsKey]?.value}
						loading={pluginStates[pluginsKey]?.loading ?? false}
						disabled={!project?.trusted || project.status !== 'ready'}
						contextLabel={project?.name}
						onLoadPlugins={loadPlugins}
						onSetEnabled={setPluginEnabled}
						onChooseSpace={showSpaces}
						onCreateSkill={() => window.dispatchEvent(new Event(NEW_SKILL_EVENT))}
						onTryInChat={(name, description) => void act(() => tryInChat(name, description))}
						onOpenExtension={() => {
							// The extension's screen opens in Settings.
							openSettings('plugins')
						}}
						onRecordScreen={recording.available ? () => void act(startRecording) : undefined}
						onOpenSettings={() => {
							// The settings of all plugins, not the extension last looked at.
							selectExtension(undefined)
							openSettings('plugins')
						}}
					/>
				)}
				{railSection === 'projects' && (
					<ProjectsPage
						projects={projects.filter((item) => !item.palId && !item.isChat)}
						conversations={conversations}
						icons={projectIcons}
						pinned={pinnedFolders}
						now={Date.now()}
						onOpen={(id) => void act(() => selectProject(id))}
						onCreate={openNewProject}
						onLocate={
							api.locateProject ? (value) => void act(() => locateProject(value)) : undefined
						}
						menuActions={projectMenuActions}
					/>
				)}
				{railSection === 'scheduled' && (
					<SchedulePage
						api={api}
						folders={projects
							.filter((item) => !item.palId)

							.map((item) => ({ path: item.path, name: item.name, projectId: item.id }))}
						{...(project?.path ? { defaultFolder: project.path } : {})}
						{...(scheduledFocus ? { focusName: scheduledFocus } : {})}
						{...(scheduledProject ? { projectId: scheduledProject } : {})}
						onProjectHandled={() => setScheduledProject(undefined)}
						onFocusHandled={() => setScheduledFocus(undefined)}
						onCreateWithNamzu={(request) =>
							void act(() => newConversation({ seed: request ?? NEW_SCHEDULE_PROMPT }))
						}
						onOpenSession={async (runSessionId, folder) => {
							// A run's conversation is kept with the task's folder. A chat's own folder opens as a
							// chat (main decides, and says why when it cannot); a project of this window opens in it.
							if (api.openScheduledRun) {
								const opening = await askForRun(runSessionId, folder)
								if (opening?.kind !== 'opened') return opening
								updateProject(opening.project)
								setRailSection(null)
								await heldKeyboard.goOn(() => openConversation(opening.conversation))
								return opening
							}
							const wanted = folder ? normalizeFolder(folder) : undefined
							const target = wanted
								? projects.find((item) => normalizeFolder(item.path) === wanted && !item.palId)
								: undefined
							if (!target) return { kind: 'not-found' }
							const view = (await api.conversations(target.id)).find(
								(item) => item.id === runSessionId,
							)
							if (!view) return { kind: 'not-found' }
							setRailSection(null)
							await openConversation(view)
							return { kind: 'opened', conversation: view, project: target }
						}}
					/>
				)}
				{railSection === 'library' && (
					<LibraryPage
						api={api}
						folders={projects}
						onOpenConversation={(id) => void act(() => openLibraryConversation(id))}
					/>
				)}
				{setupOffer &&
					// The folder is read once it is connected and its trust is recorded.
					projects.some(
						(item) => item.id === setupOffer && item.status === 'ready' && item.trusted,
					) && <ProjectSetupOffer api={api} projectId={setupOffer} onDone={closeSetupOffer} />}
				{newProjectOpen && (
					<NewProjectScreen
						onCreate={submitNewProject}
						onCancel={closeNewProject}
						pickFolder={api.pickProjectFolder}
						anotherFolder={newProjectFolder}
					/>
				)}
				{palsPage && (
					<PalsPage
						model={draftPalModel}
						onModelChange={setDraftPalModel}
						onCustomize={() => showPalEditor()}
						opening={palOpening}
						onRetryOpening={() => {
							const target = pals.find((item) => item.id === palOpening?.palId)
							if (target) void act(() => beginOpeningPal(target))
						}}
						onCancelOpening={cancelOpeningPal}
						loadProviders={api.palProviders}
						loadModels={api.palModels}
						preferredModel={composerModel}
					/>
				)}

				{focused && (
					<QuickEntryUnsent
						entries={unsentQuickEntries}
						elsewhere={({ item }) => {
							if (!item.projectId) return undefined
							const named = projects.find((entry) => entry.id === item.projectId && !entry.palId)
							if (named?.trusted && named.status === 'ready') return undefined
							const place = normalConversationProject(
								projects,
								projectId,
								previousNormalProject.current,
							)
							return place && place.id !== item.projectId && !place.isChat
								? { id: place.id, label: `Send to ${place.name}` }
								: { id: null, label: 'Send with no project' }
						}}
						onRetry={(entry, instead) => {
							dropUnsent(entry.key)
							quickQueue.current.push(
								instead === undefined ? entry.item : { ...entry.item, projectId: instead },
							)
							setQuickRetries((count) => count + 1)
						}}
						onOpen={(entry) => {
							const target = entry.target
							if (!target) return
							if (!entry.missing?.length) dropUnsent(entry.key)
							void act(() => bringDraftToFrontRef.current(target))
						}}
						onAddFiles={async (entry) => {
							if (!entry.target || !entry.missing) return
							filesTouched(entry.target)
							const missing = await addQuickFiles(entry.target, entry.missing)
							setUnsentMissing(entry.key, missing)
						}}
					/>
				)}
				{/* A trust dialog for the folder is the explanation; the banner behind it would repeat it. */}
				{!folderAccess &&
					!project?.missing &&
					(error || (project?.error && !openErrorStage) || savedSettings.error) && (
						<div className="connection-error">
							<ChatErrorBanner
								details={
									error === WORKTREE_SETUP_UNSENT || error === WORKTREE_SETUP_FAILED
										? workAt.worktree?.setupFailure
										: errorDetails && errorDetails.text === error
											? errorDetails.details
											: undefined
								}
								message={
									project?.lost
										? lostConnectionText(project)
										: (externalHarness &&
												describeEngineFailure(
													savedSettings.error || rawError || project?.error || '',
													engineLabel(harnessView, permissionEngine),
												)) ||
											savedSettings.error ||
											error ||
											project?.error ||
											''
								}
								signIn={signInHelpForConversation(
									savedSettings.error || rawError || project?.error || '',
									externalHarness,
								)}
								accountSignIn={accountCard}
								onSignIn={
									terminalReady ? (engine) => void act(() => openSignInTerminal(engine)) : undefined
								}
								onRetry={
									accountCard
										? accountRetry
										: project?.lost && project.reconnecting
											? undefined
											: restoringTabs
												? () =>
														void act(async () => {
															const generation = navigation.current
															const failedId =
																project?.status === 'error'
																	? project.id
																	: projects.find(
																			(item) =>
																				item.status === 'error' &&
																				item.id ===
																					savedViews.find(
																						(row) => row.id === context.current.group.activeTabId,
																					)?.projectId,
																		)?.id
															if (failedId) {
																const next = await api.reconnectProject(failedId)
																updateProject(next)
																// Still failed: keep the diagnostic and the way forward, do not retry the restore.
																const still = reconnectFailure(next)
																if (still) {
																	setError(still)
																	return
																}
															}
															if (generation === navigation.current) {
																activation.current = null
																missingActivation.current = null
																setCatalogueReady(false)
																setError('')
																setTabRestoreAttempt((attempt) => attempt + 1)
															}
														})
												: project?.status === 'error'
													? () =>
															void act(async () => {
																const next = await api.reconnectProject(project.id)
																updateProject(next)
																const still = reconnectFailure(next)
																if (still) setError(still)
															})
													: savedSettings.error ||
															(project?.trusted &&
																(!providerReady ||
																	(!palConversation && api.harnesses && !harnessView)))
														? () => void act(retryConversationSetup)
														: undefined
								}
								retryLabel={
									accountCard ? 'Retry' : project?.status === 'error' ? 'Reconnect' : 'Retry setup'
								}
								onDismiss={
									!restoringTabs && project?.status !== 'error' && !savedSettings.error
										? () => setError('')
										: undefined
								}
							/>
						</div>
					)}
				{activeTerminal && terminalSessionsHere && !pageOpen && !palsPage ? (
					<TerminalPane
						key={activeTerminal.id}
						tab={activeTerminal}
						session={terminalSessionsHere.get(activeTerminal.id)}
						focused={focused && !frozen}
						onClose={() =>
							void onAction({ kind: 'close', groupId: group.id, tabId: activeTerminal.id }).catch(
								(failure) => showError(failure, 'close the terminal'),
							)
						}
						onAddSelection={
							activeConversationTab && takesSelection(activeTerminal)
								? (text) => {
										if (!addTerminalSelection(text, activeTerminal.title)) return false
										endOpening()
										// The box is behind this tab: its conversation comes to the front with it.
										void onAction({
											kind: 'activate',
											groupId: group.id,
											tabId: activeConversationTab,
										})
											.then(() =>
												requestAnimationFrame(() => {
													if (!runPaneFocus('focus-conversation', null)) input.current?.focus()
												}),
											)
											.catch((failure) => showError(failure, 'show the conversation'))
										return true
									}
								: undefined
						}
						onOpenTerminal={
							terminalReady && window.namzu.openTerminal && !worktreeMissingFor(activeTerminal)
								? () =>
										void act(() => openShellTerminal(undefined, placeOfTerminal(activeTerminal)))
								: undefined
						}
						onRestart={
							activeTerminal.kind === 'shell' && terminalReady && window.namzu.openTerminal
								? () =>
										// Not through `act`: closing a tab waits for every pending operation, this one too.
										void (async () => {
											// The same shell starts again in this pane, then the ended tab, which holds
											// nothing but its last screen, goes.
											const opened = await openShellTerminal(
												undefined,
												placeOfTerminal(activeTerminal),
											)
											if (!opened) return
											await onAction({
												kind: 'close',
												groupId: group.id,
												tabId: activeTerminal.id,
											})
										})().catch((failure) => showError(failure, 'restart the terminal'))
								: undefined
						}
					/>
				) : restoreHold && !restoreBox ? (
					seed?.transcript && seed.transcript.sessionId === group.activeTabId ? (
						<RestoreTranscript snapshot={seed.transcript} />
					) : (
						<RestoreSkeleton />
					)
				) : !restoreBox && !project && sessionId ? (
					// The conversation's project is not known yet.
					<div className="welcome" aria-busy="true" />
				) : !restoreBox && project && !homeShown && stage === 'connecting' ? (
					<ProjectConnecting key={project.id} name={project.name} />
				) : !restoreBox && project && !homeShown && stage === 'error' && project.missing ? (
					<ProjectFolderMissing
						name={project.name}
						path={project.path}
						onLocate={
							api.locateProject
								? () => void act(() => locateProject(project))
								: () => void act(openProject)
						}
						onRemove={
							api.removeProject ? (trigger) => requestProjectRemoval(project, trigger) : undefined
						}
						removeDisabled={frozen}
					/>
				) : !restoreBox && project && !homeShown && stage === 'error' ? (
					<ProjectOpenError
						message={project.error || 'Namzu could not connect to this folder.'}
						stillFailing={stillFailingId === project.id}
						onRetry={() => retryProject(project)}
					/>
				) : !restoreBox && project && !homeShown && stage === 'gate' ? (
					<Empty className="welcome">
						<EmptyHeader className="max-w-lg px-8">
							<EmptyTitle>
								<h1>Make this your workspace</h1>
							</EmptyTitle>
							<EmptyDescription className="project-path">{project.path}</EmptyDescription>
							<EmptyDescription>
								Namzu will work with the files in this folder.
								<br />
								{project.settingsChanged?.length
									? 'Its automatic settings changed since you last trusted it.'
									: 'Review the folder before allowing access.'}
							</EmptyDescription>
							{surfaceReason && <EmptyDescription>{surfaceReason}</EmptyDescription>}
						</EmptyHeader>
						<Button
							type="button"
							className="primary"
							size="default"
							disabled={project.status !== 'ready'}
							onClick={() => setFolderAccess({ projectId: project.id })}
						>
							Review folder access
						</Button>
					</Empty>
				) : (
					<div
						className="chat-stage"
						ref={chatMotion.stageRef}
						inert={computerPage && !chatMotion.interactive}
						aria-hidden={computerPage && !chatMotion.interactive ? true : undefined}
						id={palWorkspace ? computerIds.chatPanel : undefined}
						role={palWorkspace && stripVisible ? 'tabpanel' : undefined}
						aria-labelledby={palWorkspace && stripVisible ? computerIds.chatTab : undefined}
						data-empty={emptyStage}
						data-restoring={restoreBox ? true : undefined}
						// The first act on a menu of a box with no project makes its chat ready behind it.
						onPointerDownCapture={(event) => {
							if (opensHomeMenu(event.target)) readyChat()
						}}
						onKeyDownCapture={(event) => {
							if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key))
								if (opensHomeMenu(event.target)) readyChat()
						}}
						data-pal-context={Boolean(palContextProps) && !computerPage && palProfileOpen}
					>
						{palContextProps && !computerPage && palProfileOpen && (
							<PalContextCard {...palContextProps} />
						)}
						{palContextProps &&
							computerPage &&
							computerChat !== 'hidden' &&
							computerProfileOpen && (
								<div className="computer-profile-overlay">
									<PalContextCard {...palContextProps} />
								</div>
							)}
						{computerPage && (
							<header className="computer-floating-chat-heading">
								<Button
									variant="ghost-muted"
									size="icon-xs"
									aria-label="Minimize conversation"
									onClick={() => setFloatingChatMinimized(true)}
								>
									<Minus aria-hidden="true" />
								</Button>
								<span>Conversation</span>
								<Button
									variant="ghost-muted"
									size="icon-xs"
									aria-label="Dock conversation panel"
									onClick={() => {
										setComputerChat('split')
										setFloatingChatMinimized(false)
									}}
								>
									<PanelLeftIcon />
								</Button>
							</header>
						)}
						<div className="conversation-lane">
							{taskCard}
							{historyPending &&
								!restoreBox &&
								!early &&
								(historyDisplay?.refreshing ? (
									<output className="conversation-loading" aria-live="polite">
										<LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
										<span className="sr-only">Opening conversation…</span>
									</output>
								) : (
									// The error card, when up, already says why and offers the retry.
									!error && (
										<output className="notice conversation-failed">
											Conversation could not be loaded.
										</output>
									)
								))}
							{/* Not said for a switch: the saved messages are there for a moment only. */}
							{historyDisplay?.sessionId === sessionId &&
								historyDisplay.saved &&
								!(historyDisplay.refreshing && readConversation !== sessionId) && (
									<output className="sr-only">
										{historyDisplay.refreshing ? 'Updating conversation…' : 'Saved messages'}
									</output>
								)}
							<output className="sr-only" aria-live="polite">
								{viewSaid}
							</output>
							<output className="sr-only" aria-live="polite" data-reading-said="">
								{readingSaid}
							</output>
							{find && find.sessionId === sessionId && (
								<ConversationFind
									key={sessionId}
									ask={find}
									root={() => transcript.current}
									ready={!historyPending}
									earlier={earlier}
									onJump={() => {
										// A jump still being read for would take the view away from the match.
										jumps.cancel()
										stopFollowing()
									}}
									onClose={() => setFind(undefined)}
								/>
							)}
							<TranscriptFrame
								// What a start draws in place of the conversation it brings back, above its box.
								instead={
									restoreBox && !early ? (
										seed?.transcript && seed.transcript.sessionId === restoreBox ? (
											<RestoredWords snapshot={seed.transcript} />
										) : (
											<RestoreSkeleton box={false} />
										)
									) : undefined
								}
								className="transcript"
								data-history-state={
									early
										? 'early'
										: historyPending
											? 'loading'
											: historyDisplay?.sessionId === sessionId && historyDisplay.saved
												? 'saved'
												: 'authoritative'
								}
								// biome-ignore lint/a11y/useSemanticElements: the scrolling box is a named region as it stands.
								role="region"
								aria-label={pal ? `${pal.name} conversation` : 'Conversation'}
								tabIndex={pal ? 0 : undefined}
								ref={transcriptScroll.ref}
							>
								<div className="conversation-body" aria-busy={Boolean(early) || historyPending}>
									{transcriptThread.partial && transcriptThread.historyStart === undefined && (
										<p className="notice">
											Showing the latest part of this conversation. The full record remains on this
											device.
										</p>
									)}
									<WholeTextContext.Provider value={api.wholeMessage ? earlier.readWhole : null}>
										{pal ? (
											<WholeMessageContext.Provider
												value={api.wholeMessage ? earlier.showWhole : null}
											>
												<EarlierMessages
													key={`earlier:${sessionId}`}
													earlier={earlier}
													onMove={stopFollowing}
													page={(past) => (
														<PalChatTranscript
															past
															thread={past}
															name={pal.name}
															intro={
																past.historyStart === 0 ? conversation?.palGreeting : undefined
															}
															renderMessageAction={(message) => (
																<MessageActions text={message.text} />
															)}
														/>
													)}
												/>
												<PalChatTranscript
													key={sessionId}
													renderUnsentAction={renderUnsentAction}
													thread={drawnThread}
													stopping={isStopping(stopRequests, sessionId, thread)}
													name={pal.name}
													providerName={providerName(choice.provider, chosenProviderLabel)}
													intro={
														earlier.remaining || earlier.pages.length
															? undefined
															: conversation?.palGreeting
													}
													received={palOperatorMessages}
													renderMessageAction={(message, key) => (
														<MessageActions text={message.text}>
															<LocalSpeechReadAloud
																speech={speech}
																messageId={key}
																text={message.text}
															/>
														</MessageActions>
													)}
												/>
											</WholeMessageContext.Provider>
										) : (
											<>
												{welcomeOver && <ProjectWelcomeCard project={welcomeOver} />}
												<ProviderNameContext.Provider
													value={providerName(choice.provider, chosenProviderLabel)}
												>
													<ReviewLinksContext.Provider value={reviewLinks}>
														<ProjectFilesContext.Provider value={projectFiles}>
															<RunCommandContext.Provider value={commandRunner}>
																<ThreadCardsContext.Provider value={threadCards}>
																	<OpenMemoryContext.Provider
																		value={
																			projectIdForEdits
																				? () => openProjectSettings(projectIdForEdits, 'memory')
																				: null
																		}
																	>
																		<BackgroundWorkContext.Provider value={openBackgroundWork}>
																			<BackgroundJobsContext.Provider value={backgroundJobs}>
																				<WorkflowActionsContext.Provider value={workflowActions}>
																					<PalStartContext.Provider value={palStartControls}>
																						<OutputCardsContext.Provider value={outputCardsValue}>
																							<WholeMessageContext.Provider
																								value={
																									api.wholeMessage
																										? (early ? NOTHING_EARLIER : earlier).showWhole
																										: null
																								}
																							>
																								<RewindControlsContext.Provider
																									value={rewindControls}
																								>
																									<EarlierMessages
																										key={`earlier:${messagesOf}`}
																										earlier={early ? NOTHING_EARLIER : shownEarlier}
																										onMove={stopFollowing}
																										page={(past) => (
																											<Transcript
																												past
																												thread={past}
																												unread={unreadLine.line}
																												modelFacts={modelFacts}
																												sessionId={sessionId || undefined}
																												projectRoot={workAt.folder}
																												renderPromptAction={(
																													message,
																													userOrdinal,
																												) =>
																													promptActions(
																														loaded.find(
																															(part) =>
																																part.thread === readPage(past),
																														) ?? { thread: past },
																														message,
																														userOrdinal,
																													)
																												}
																												renderMessageAction={(
																													message,
																													key,
																													text,
																												) => (
																													<MessageActions
																														text={text}
																														citations={message.citations}
																													>
																														{renderReplyBranch?.(message)}
																														{pinAction(message, text)}
																														<LocalSpeechReadAloud
																															speech={speech}
																															messageId={key}
																															text={shownReplyText(
																																text,
																																message.citations,
																															)}
																														/>
																													</MessageActions>
																												)}
																											/>
																										)}
																									/>
																									<EditingMessageContext.Provider
																										value={editorInPlace}
																									>
																										<Transcript
																											key={messagesOf || 'blank'}
																											tail={transcriptTail()}
																											every={find?.sessionId === sessionId}
																											thread={transcriptThread}
																											unread={unreadLine.line}
																											onPastEnd={focusBox}
																											modelFacts={modelFacts}
																											stopping={isStopping(
																												stopRequests,
																												sessionId,
																												thread,
																											)}
																											summarising={summarisingByHand.includes(
																												sessionId,
																											)}
																											scheduledResults={scheduledRows}
																											scheduledResultsProblem={
																												postedResults?.problem
																											}
																											onOpenScheduledRun={
																												api.openScheduledRun
																													? (result) => void openResultRun(result)
																													: undefined
																											}
																											delegation={delegationActions}
																											sessionId={
																												early ? null : sessionId || undefined
																											}
																											animate={!historyPending && !restoringTabs}
																											workDisclosures={
																												early
																													? earlyKept?.workDisclosures
																													: workDisclosureView.sessionId ===
																															sessionId
																														? workDisclosureView.choices
																														: undefined
																											}
																											onWorkDisclosureChange={(key, open) =>
																												onWorkDisclosureChange(sessionId, key, open)
																											}
																											onOpenTurnChanges={(path, turn) => {
																												// Its line is drawn already; the changes are read once it is opened.
																												if (early) return
																												focusChangesFile(path, turn)
																												openPane('changes')
																											}}
																											onOpenChangedFile={
																												projectFiles ? openChangedFile : undefined
																											}
																											onOpenPalInbox={openPalInbox}
																											onCopySummary={(text) =>
																												void copyToClipboard(
																													text,
																													'Summary copied.',
																												).catch(() =>
																													notify('Copy is unavailable.', {
																														tone: 'error',
																													}),
																												)
																											}
																											onUndoTurn={
																												!early && api.undoPreview && api.undoTurn
																													? (turnId) =>
																															setUndoingTurn({ sessionId, turnId })
																													: undefined
																											}
																											onRedoTurn={
																												!early &&
																												canRedo &&
																												api.undoPreview &&
																												api.undoTurn
																													? (turnId) =>
																															setUndoingTurn({
																																sessionId,
																																turnId,
																																redo: true,
																															})
																													: undefined
																											}
																											undoKept={undoKept}
																											projectRoot={
																												early
																													? workPlace(activeTabProject, earlyView)
																															.folder
																													: workAt.folder
																											}
																											closedWhileRunning={
																												(conversation ?? earlyView)
																													?.closedWhileRunning === true
																											}
																											threadNews={
																												(conversation ?? earlyView)?.threadNews
																											}
																											threadNewsNoun={
																												(conversation ?? earlyView)?.overview
																													? 'Thread'
																													: 'Agent'
																											}
																											onContinueStopped={
																												conversation?.closedWhileRunning === true &&
																												!thread.running &&
																												!loading &&
																												!restoringTabs &&
																												!frozen &&
																												project?.trusted &&
																												project.status === 'ready' &&
																												choice.provider &&
																												providerReady
																													? () =>
																															void act(() =>
																																retryReply(CONTINUE_STOPPED_PROMPT),
																															)
																													: undefined
																											}
																											stopShownBelow={
																												stopShownBelow && !sendingHere
																											}
																											renderPromptAction={
																												early ? undefined : renderPromptAction
																											}
																											renderStoppedEdit={
																												early ? undefined : renderStoppedEdit
																											}
																											renderUnsentAction={
																												early ? undefined : renderUnsentAction
																											}
																											renderMessageAction={
																												early
																													? undefined
																													: (message, key, text) => (
																															<MessageActions
																																text={text}
																																citations={message.citations}
																																onRetry={
																																	retryable &&
																																	retryable.reply === message
																																		? () =>
																																				void act(() =>
																																					retryReply(
																																						retryable.prompt,
																																						retryable,
																																					),
																																				)
																																		: undefined
																																}
																															>
																																{renderReplyBranch?.(message)}
																																{pinAction(message, text)}
																																<LocalSpeechReadAloud
																																	speech={speech}
																																	messageId={key}
																																	text={shownReplyText(
																																		text,
																																		message.citations,
																																	)}
																																/>
																															</MessageActions>
																														)
																											}
																										/>
																									</EditingMessageContext.Provider>
																								</RewindControlsContext.Provider>
																							</WholeMessageContext.Provider>
																						</OutputCardsContext.Provider>
																					</PalStartContext.Provider>
																				</WorkflowActionsContext.Provider>
																			</BackgroundJobsContext.Provider>
																		</BackgroundWorkContext.Provider>
																	</OpenMemoryContext.Provider>
																</ThreadCardsContext.Provider>
															</RunCommandContext.Provider>
														</ProjectFilesContext.Provider>
													</ReviewLinksContext.Provider>
												</ProviderNameContext.Provider>
											</>
										)}
									</WholeTextContext.Provider>
									{/* While a message is on its way the stop before it stands in its own turn,
									    above the message, not under it. */}
									{/* Nor under a waiting rewind, which takes the reply it speaks of out of view. */}
									{!sendingHere && !awaited && (
										<TurnRecovery
											key={recoveryKey(sessionId, replyFailures)}
											retry={thread.retry}
											local={failedProvider?.via === 'local'}
											retrySavedMessage={retrySavedMessage}
											retryUnavailable={retryUnavailable}
											model={retryModel}
											failures={replyFailures}
											time={stopTime}
											onAction={(action) => {
												if (action === 'continue') void act(continueWithoutReply)
												else if (action === 'model') setModelMenuRequest((count) => count + 1)
												else openSettings('models', 'models')
											}}
											disabled={
												thread.running ||
												loading ||
												restoringTabs ||
												frozen ||
												place.status !== 'ready'
											}
											onRetry={
												api.retryTurn && thread.retry
													? () => void act(retryCheckpoint)
													: retrySavedMessage && !retryUnavailable
														? () =>
																void act(async () => {
																	if (choice.provider)
																		await applyRoute(sessionId, choice, autoRouting.active)
																	await api.retryLastTurn?.(sessionId)
																})
														: undefined
											}
										/>
									)}
									{!cliSurface && (
										<PassageLayer
											key={sessionId}
											comments={passageComments}
											onJump={stopFollowing}
										/>
									)}
								</div>
							</TranscriptFrame>
							{sessionId && !historyPending && !pageOpen && !palConversation && (
								<ChapterRail
									key={`chapters:${sessionId}`}
									chapters={orderedChapters(shownChapters, loadedReplies, earlier.remaining > 0)}
									scroller={transcript}
									onJump={(chapter) => jumps.jumpToMessage(chapter.id, chapter.part)}
									onStart={jumps.jumpToStart}
									onRename={chapters.rename}
									onRemove={chapters.remove}
								/>
							)}
							<JumpToLatest
								key={`latest:${messagesOf}`}
								shown={transcriptScroll.showLatest && (Boolean(early) || !historyPending)}
								working={thread.running && thread.stopReason === undefined}
								replies={transcriptScroll.lineAhead ? unreadLine.replies : 0}
								onJump={() => {
									if (transcriptScroll.jumpToUnread()) setReadingSaid('New messages')
									else transcriptScroll.jumpToLatest()
								}}
							/>
							{!emptyStage && offlineLine}
							{sessionId &&
								draftReadable &&
								!cliSurface &&
								!loading &&
								!restoringTabs &&
								!frozen && (
									<QuoteSelection
										scope=".chat-stage"
										within=".message-body, .message-bubble"
										onQuote={quotePassage}
										commentOn=".message-body"
										onComment={(passage, range) => {
											if (editingQueue.current.has(boxOwner)) return
											passageComments.start(passage, passagePlace(range, passage), (reference) => {
												const body = transcript.current
												const found =
													body && passageRange(body, reference.excerpt, undefined, reference.nth)
												return found ? passagePlace(found, reference.excerpt) : undefined
											})
										}}
									/>
								)}
							<Composer
								nameRef={nameInBox}
								modelMenuRequest={modelMenuRequest}
								keyPress={composerKeyPress}
								slashHandlers={slashHandlers}
								slashRefusals={slashRefusals}
								goal={conversationGoal.composer}
								userCommands={listedCommands?.commands}
								onCommandsWanted={askForCommands}
								loadMentions={mentionNames}
								loadProjectFiles={
									filesEnabled && !makingHere && api.projectFileIndex
										? (id) =>
												readListing(
													id,
													api.projectFileIndex?.(id) ?? Promise.reject(new Error('no file list')),
												).then((found) =>
													// A folder is named by its place on this computer, which a sandbox
													// with no host files does not have.
													project?.noHostFiles
														? { ...found, folders: [], added: undefined }
														: found,
												)
										: undefined
								}
								filesId={conversationFiles || workAt.worktree ? filesProjectId : undefined}
								toolServers={plusServers}
								variant={palConversation ? 'pal' : 'default'}
								suggestion={
									palConversation || aheadKey ? undefined : conversation?.promptSuggestion
								}
								surface={surfaceControl}
								pluginsSupported={!palConversation}
								toolsAvailable={palCanWork}
								blockedNotice={
									pal?.paused
										? `${pal.name} is paused. Resume ${pal.name} to chat.`
										: palUnread
											? palsError
											: undefined
								}
								draftDisabled={!aheadKey && composerDraftDisabled}
								arriving={Boolean(aheadKey)}
								inputRef={input}
								permissions={shownPermissions}
								palNames={approvalNames}
								palRunning={palRunning}
								threadsToo={overviewHere}
								onOpenThread={(child, label) => {
									if (sessionId) setAgentPane({ owner: sessionId, child, label })
								}}
								onOpenScript={(script) => {
									const path = scriptFilePath(thread.tools, script)
									if (path) openOutputBeside(path)
									else announce('That script is not saved where it can be opened.')
								}}
								onApproval={async (permission, response) => {
									// The card stays usable when the answer did not get through.
									let delivered = false
									await act(async () => {
										await api.respondPermission(permission.sessionId, permission.id, response)
										delivered = true
									})
									return delivered
								}}
								handoff={thread.handoff}
								onShowHandoffTab={
									// Nothing to show while the pane already has Namzu's tab in front of the person.
									thread.handoff?.window === 'pane' &&
									!(
										paneOpen.browser &&
										browserState?.active !== undefined &&
										browserState.active ===
											pickAgentTab(browserState.tabs, thread.handoff?.tabId)?.id
									)
										? () => showAgentTab(thread.handoff?.tabId)
										: undefined
								}
								onContinueHandoff={
									api.retryTurn && thread.handoff
										? async () => {
												const waiting = thread.handoff
												if (waiting) await act(() => resumeCheckpoint(waiting))
											}
										: undefined
								}
								onStopHandoff={
									api.stopHandoff && thread.handoff
										? async () => {
												const stop = api.stopHandoff
												if (stop) await act(() => stop(sessionId))
											}
										: undefined
								}
								onAnswerQuestion={async (permission, response) => {
									// The card stays open when the answer did not get through.
									let delivered = false
									await act(async () => {
										if (!api.answerQuestion)
											throw new Error('This window cannot answer a question.')
										await api.answerQuestion(permission.sessionId, permission.id, response)
										delivered = true
										if (permission.planApproval) await savedSettings.refresh(permission.sessionId)
									})
									return delivered
								}}
								projectName={place.name}
								noProject={place.isChat}
								starters={
									// An empty folder has nothing to explore or review yet.
									overviewHere && (place.folderless || !place.emptyFolder)
										? overviewStarters(place.folderless === true)
										: homeStarters(project)
								}
								startersAfterGreeting={
									overviewHere &&
									(welcomeCard || thread.messages.length > 0) &&
									!drawnHere &&
									!thread.messages.some((message) => message.role === 'user')
								}
								starterText={overviewHere ? undefined : homeStarterText}
								emptyHeading={
									overviewHere
										? `Welcome to ${place.name}`
										: !project && !projectsLoaded
											? ''
											: project && !project.isChat
												? projectHomeHeading(project)
												: greeting
								}
								emptyHeadingParts={
									overviewHere
										? { before: 'Welcome to ', name: place.name, after: '' }
										: projectHomeHeadingParts(project)
								}
								opening={homeShown && project?.status === 'connecting'}
								noFolderProjects={
									projectsLoaded && !projects.some((item) => !item.palId && !item.isChat)
								}
								projectId={place.id}
								sessionId={sessionId || undefined}
								projectPath={place.path}
								workFolder={workAt.worktree?.folder}
								harnessView={harnessView}
								permissionEngine={permissionEngine}
								harnessBusy={harnessBusy || loading || restoringTabs || frozen}
								onHarnessChange={(engine) => void act(() => selectHarness(engine))}
								onRecheckEngines={() => act(retryConversationSetup)}
								attachmentsSupported={!externalHarness}
								reviewModes={offeredPermissionModes(permissionEngine, place.permissionModes)}
								permissionScope={draftOwner}
								draftOwner={boxOwner}
								onLeaveProject={() => (sessionId ? void act(leaveProject) : chooseHomePlace(''))}
								projects={projects.filter((item) => !item.palId)}
								onSelectProject={(item) =>
									sessionId
										? void act(() =>
												selectProject(item.id, overviewHere ? 'chat' : 'draft', draftOwner),
											)
										: chooseHomePlace(item.id)
								}
								onOpenProject={() => void act(() => openProject(draftOwner))}
								onCreateProject={() => {
									openNewProject()
									createBox.current = { owner: draftOwner, generation: navigation.current }
								}}
								empty={emptyStage}
								draft={boxDraft}
								onOpenReference={(reference) => {
									if (!reference.quote) return openReference(reference)
									// The passage may stand in a turn that is still to be drawn.
									drawEveryTurn(transcript.current)
									passageComments.open(reference)
								}}
								onRemoveComment={passageComments.remove}
								onDraftChange={changeBox}
								commandTyped={commandDrafts.current.get(draftOwner)?.draft === draft}
								onMaterialPaste={(paste) => {
									pendingPaste.current = { owner: boxOwner, ...paste }
								}}
								providers={activeProviders}
								modelSelectionReady={
									place.status === 'ready' &&
									providerReady &&
									attached.loaded &&
									place.trusted &&
									!savedSettings.loading &&
									!harnessBusy &&
									!loading &&
									!restoringTabs
								}
								connected={composerConnected}
								providersLoading={!providerReady}
								onOpenModelSettings={() => openSettings('models', 'models')}
								loadCatalogue={homeHosted ? api.homeModels : undefined}
								catalogueReady={
									homeHosted
										? Boolean(api.homeModels)
										: Boolean(project) &&
											place.status === 'ready' &&
											providerReady &&
											place.trusted &&
											!harnessBusy
								}
								startingEngine={harnessBusy ? startingEngine : undefined}
								startFailed={Boolean(error)}
								modelPending={
									Boolean(restoreBox) ||
									(place.status === 'ready' &&
										place.trusted &&
										(!providerReady ||
											!attached.loaded ||
											savedSettings.loading ||
											harnessBusy ||
											loading ||
											restoringTabs))
								}
								choice={choice}
								allowRunningModelPick={!palConversation}
								deferredModel={
									savedSettings.value.modelPending &&
									// Picking the running reply's model again takes the note away.
									!(
										thread.running &&
										thread.replyModel &&
										sameRoute(
											thread.replyModel,
											autoRouting.active ? { auto: true } : { ...choice },
										)
									)
								}
								choiceUnchosen={choiceUnchosen}
								onChoiceChange={(value, source) => {
									// A Pal has one model, the Pal's own: choosing here changes the Pal (the same
									// thing its settings change), never a copy pinned to the conversation.
									if (pal) {
										if (source === 'person' && !followsPalModel(pal.model, value))
											void act(async () => {
												upsertPal(
													await api.updatePal(pal.id, pal.revision, {
														model: { provider: value.provider, model: value.model },
													}),
												)
											})
										return
									}
									if (palConversation) return
									void act(() =>
										savedSettings.save(draftOwner, {
											choice: value,
											modelPending:
												(source === 'person' && thread.running) || savedSettings.value.modelPending
													? true
													: undefined,
											// The saved effort stays while the new model offers it; the effect below
											// clears it once that model's levels are known and it does not.
											options:
												value.provider === choice.provider && value.model === choice.model
													? settings
													: { ...settings, speed: undefined },
											// A model picked by hand ends Auto; the picker settling or refreshing a label does not.
											...(source === 'person' && autoRouting.available
												? { autoRouting: false }
												: savedSettings.value.autoRouting !== undefined
													? { autoRouting: savedSettings.value.autoRouting }
													: {}),
										}),
									)
								}}
								auto={
									autoRouting.available
										? {
												active: autoRouting.active,
												onSelect: () =>
													void act(() =>
														savedSettings.save(draftOwner, {
															choice,
															options: { ...settings, speed: undefined },
															autoRouting: true,
															modelPending: thread.running
																? true
																: savedSettings.value.modelPending,
														}),
													),
											}
										: undefined
								}
								noticeSlot={toolServersNotice || undefined}
								progress={progress}
								topSlot={
									conversationGoal.banner ||
									modelNotice ||
									makingHere ||
									workAt.worktree?.missing ||
									homeNotice ||
									(emptyStage && offlineLine) ||
									subagentChip ||
									recording.review ||
									computerSetup ||
									scheduledDock ||
									asideCard ||
									secrets.card ? (
										<>
											{/* One block with a height of its own, so what stands here never
											    pushes itself out of the window. */}
											<div data-composer-cards>
												{conversationGoal.banner}
												{modelNotice}
												{makingHere && <WorktreeMaking />}
												{workAt.worktree?.missing && (
													<WorktreeMissing
														disabled={thread.running || restoringWorktree === sessionId}
														onRestore={
															api.restoreWorktree
																? () =>
																		void act(async () => {
																			setRestoringWorktree(sessionId)
																			try {
																				const view = await api.restoreWorktree?.(sessionId)
																				if (view) upsertConversation(view)
																				setFilesRefresh(refreshAllFiles)
																			} finally {
																				setRestoringWorktree(undefined)
																			}
																		})
																: undefined
														}
													/>
												)}
												{homeNotice}
												{emptyStage && offlineLine}
												{scheduledDock}
												{computerSetup}
												{asideCard}
												{secrets.card}
											</div>
											{/* Outside it: its list hangs below the chip and would be cut. */}
											{subagentChip}
											{recording.review ? (
												<RecordingReview
													view={recording.review}
													onEdit={(change) => void act(() => recording.edit(change))}
													onDiscard={() => void act(recording.discard)}
													onSend={async (note) => {
														const sent = await recording.send(draftOwner, note)
														const { text, references } = readReferenceDraft(
															draftsRef.current[draftOwner] ?? '',
														)
														const next = text.trim() ? `${text}\n\n${sent.text}` : sent.text
														// What a recording says is a message, never more of a command.
														markCommand(viewState, draftOwner, false)
														changeDraft(draftOwner, formatReferenceDraft(next, references))
														await attached.reload(draftOwner)
													}}
												/>
											) : undefined}
										</>
									) : undefined
								}
								attachments={filesInBox(attached.files, outgoing, draftOwner)}
								attachmentsBusy={attached.busy}
								onAttach={() => {
									readyChat()
									filesTouched()
									void atBox(() => takeFound(draftOwner, attached.pick()))
								}}
								onAddFiles={(files, waited) => {
									readyChat()
									// Files dropped earlier do not undo a press made after the drop.
									if (waited) return void atBox(() => addWaited(draftOwner, files))
									filesTouched()
									void atBox(() => takeFound(draftOwner, attached.add(files)))
								}}
								onFilesWaiting={() => filesTouched()}
								madeHere={Boolean(sessionId) && madeFromHome === sessionId}
								onAttachCopy={(path) => {
									readyChat()
									filesTouched()
									void atBox(() => attachCopy(draftOwner, path))
								}}
								onRemoveAttachment={(id) => {
									filesTouched()
									void atBox(() => attached.remove(id))
								}}
								onReplaceAttachment={
									api.replaceAttachment
										? (id, file, notes) => {
												filesTouched()
												return attached.replace(id, file, notes)
											}
										: undefined
								}
								settings={settings}
								capabilities={capabilities}
								// Opening the model menu asks once more for levels that could not be read.
								onModelMenuOpen={
									settingsUnread(capabilities) && !modelSettingsBusy
										? () => setModelSettings(null)
										: undefined
								}
								notice={closedModeNote?.owner === draftOwner ? closedModeNote.text : undefined}
								onSettingsChange={(value) => {
									setClosedModeNote(null)
									void act(() =>
										savedSettings.save(draftOwner, keepAuto({ choice, options: value })),
									)
								}}
								onPermissionModePicked={(mode) => {
									// Full access is chosen and confirmed for one conversation, never remembered.
									if (palConversation || !project || mode === 'bypass') return
									void act(async () => {
										await api.updateProjectSettings?.(project.id, { permissionMode: mode })
									})
								}}
								plugins={pluginStates[pluginsKey]?.value}
								pluginsLoading={pluginStates[pluginsKey]?.loading ?? false}
								onOpenPlugins={() => void loadPlugins()}
								onSetPluginEnabled={setPluginEnabled}
								speechControl={
									<VoiceMicButton
										voice={voice}
										engine={listening}
										hasConversation={Boolean(sessionId)}
										onOpenSettings={() => openSettings('desktop', 'voice-input')}
									/>
								}
								speechStatus={<VoiceInputStatus voice={voice} />}
								listening={voice.phase === 'listening' || voice.phase === 'hearing'}
								running={thread.running}
								stopping={isStopping(stopRequests, sessionId, thread)}
								history={composerHistory}
								earlier={{
									entries: () =>
										searchEntries([
											...earlier.pages.flatMap((page) => page.messages),
											...thread.messages,
										]),
									hold: () => holdDraft(draftOwner),
								}}
								liveInputSupported={thread.liveInputSupported && !palConversation}
								sending={sending[draftOwner] ?? false}
								usage={palConversation ? undefined : thread.usage}
								limits={usageLimits}
								contextPanel={contextPanelOfComposer}
								worktreeSwitch={
									worktreeShown ? (
										<WorktreeSwitch
											checked={worktreeOn}
											disabled={makingHere || (sending[draftOwner] ?? false)}
											onChange={(on) => setWorktreeSaved(on ? '1' : null)}
										/>
									) : undefined
								}
								pullRequest={
									pullRequest
										? {
												...pullRequest,
												// The pull request is the checked-out branch's, not the copy's.
												...(worktreeOption.worktree ? { pr: undefined } : {}),
												branches:
													branchProject && api.projectBranches && api.projectSwitchBranch
														? {
																list: () =>
																	api.projectBranches?.(branchProject) ?? Promise.resolve(null),
																switchTo: async (request) => {
																	const outcome = await api.projectSwitchBranch?.(
																		branchProject,
																		request,
																	)
																	if (!outcome)
																		throw new Error('Namzu cannot switch branches here.')
																	if (outcome.ok) noteProjectSwitch(branchProject, outcome.branch)
																	return outcome
																},
																onReview: () => openPane('changes'),
																...(worktreeOption.worktree && worktreeCandidate
																	? {
																			pick: {
																				branch: worktreeBase[worktreeCandidate],
																				startsFrom: worktreeFrom?.startsFrom,
																				locked: makingHere || (sending[draftOwner] ?? false),
																				onPick: (branch) =>
																					setWorktreeBase((all) => ({
																						...all,
																						[worktreeCandidate]: branch,
																					})),
																			},
																		}
																	: {}),
															}
														: undefined,
												review: prControl,
												onOpen: () => {
													const url = pullRequest.pr?.url
													if (url) void act(() => api.openExternal?.(url) ?? Promise.resolve())
												},
											}
										: undefined
								}
								pending={withOutgoing(pendingMessages(thread), outgoing, draftOwner, thread)}
								pendingActions={pendingActions}
								pendingEditing={pendingEditing?.sessionId === sessionId ? pendingEditing.id : null}
								onEditPending={onPendingEditingChange}
								enterBehavior={desktopSettings.settings?.composerEnter}
								followUp={desktopSettings.settings?.followUpBehavior}
								holding={heldPress?.owner === draftOwner && !heldPress.place}
								onSend={() => pressSend()}
								shellOffered={shellOffered}
								shellPending={Boolean(restoreBox)}
								{...((atHome || emptyNew) && !cliSurface && !palConversation
									? {
											onSendStay: () => pressSend('current', true),
										}
									: {})}
								onQueue={() => pressSend('queue')}
								onNameModel={nameModel}
								onStop={() => stopReply(draftOwner)}
								stoppable={sendingHere || summarisingByHand.includes(draftOwner)}
								summarising={summarisingByHand.includes(draftOwner)}
							/>
							{/* After the composer: a first message takes the drawing with the heading first. */}
							<StartScene
								pane={paneRoot}
								// Before main answers, what it handed this page at the launch says which.
								scene={
									desktopSettings.settings?.homeScene ?? seed?.settings.homeScene ?? bootHomeScene()
								}
								shown={emptyStage && !pageOpen && !palsPage && !computerPage}
								held={!focused || frozen}
								covered={settingsOpen || newProjectOpen || paneHidesChat}
							/>
							{speech.error && (
								<p className="inline-error" role="alert">
									{speech.error}
								</p>
							)}
						</div>
					</div>
				)}
				{awaitedThread?.owner === sessionId && threadCards && (
					<AwaitStartedThread
						api={api}
						owner={sessionId}
						projectId={threadCards.projectId}
						thread={thread}
						messageId={awaitedThread.messageId}
						onSettled={openStartedThread}
					/>
				)}
				{prFor && prFor.sessionId === sessionId && api.commit && api.createPullRequest && (
					<CreatePrDialog
						load={() => api.pullRequestPreview?.(prFor.sessionId) ?? Promise.resolve(null)}
						loadLocal={() =>
							api.commitPreview?.(prFor.sessionId, prFor.paths) ?? Promise.resolve(null)
						}
						commit={(request) =>
							api.commit?.(prFor.sessionId, request) ??
							Promise.reject(new Error('This engine cannot commit from here.'))
						}
						create={(request) =>
							api.createPullRequest?.(prFor.sessionId, request) ??
							Promise.reject(new Error('This engine cannot create a pull request from here.'))
						}
						open={(url) => void act(() => api.openExternal?.(url) ?? Promise.resolve())}
						draftByDefault={desktopSettings.settings?.createDraftPullRequests ?? true}
						onClose={() => setPrFor(undefined)}
						returnFocus={() => commitTrigger.current}
					/>
				)}
				{conversationGoal.dialogs}
				{commitFor && commitFor.sessionId === sessionId && api.commitPreview && api.commit && (
					<CommitDialog
						staged={commitFor.staged}
						load={() =>
							api.commitPreview?.(commitFor.sessionId, commitFor.paths, commitFor.folder) ??
							Promise.resolve(null)
						}
						run={(request) =>
							api.commit?.(commitFor.sessionId, request, commitFor.folder) ??
							Promise.reject(new Error('This engine cannot commit from here.'))
						}
						push={
							api.pushBranch
								? (target) =>
										api.pushBranch?.(commitFor.sessionId, target, commitFor.folder) ??
										Promise.reject(new Error('This engine cannot push from here.'))
								: undefined
						}
						onClose={() => setCommitFor(undefined)}
						returnFocus={() => commitTrigger.current}
					/>
				)}
				{reviewAsk && reviewAsk.owner === sessionId && canReview && (
					<ReviewDialog
						initial={reviewAsk.target}
						compare={workingTree?.compare}
						onStart={startReview}
						onClose={() => setReviewAsk(undefined)}
						returnFocus={() => reviewAsk.from}
					/>
				)}
				{headerActionsVisible && (
					<PaneGrid
						layout={shownPaneLayout}
						update={updatePanesByHand}
						host={paneRoot}
						render={renderPane}
						shown={overlayPane}
						onShow={setOverlayPane}
						onHide={() => {
							closedPaneInTurn.current = true
							closeDetails()
						}}
						onClosed={focusPaneButton}
						onCloseSession={() =>
							openedAgent ? setAgentPane(undefined) : setSessionPanelOpen(false)
						}
						// In a narrow window a thread of the project chat takes the whole width.
						sessionFills={Boolean(openedAgent) && overviewHere}
						onHidesChat={setPaneHidesChat}
						sessionKey={`${sessionId} ${openedAgent?.child ?? ''}`}
						session={
							openedAgent && overviewHere && project && sessionId ? (
								<ThreadPane
									key={openedAgent.thread ?? openedAgent.child}
									api={api}
									owner={sessionId}
									projectId={project.id}
									child={openedAgent.child}
									name={openedAgent.thread}
									canSend={agentMessaging === sessionId}
									onShowRequest={answerThread}
									title={openedAgent.label}
									draftKey={openedAgent.child}
									close={() => {
										forgetDraft(openedAgent.child)
										setAgentPane(undefined)
									}}
									back={() => {
										forgetDraft(openedAgent.child)
										setAgentPane(undefined)
									}}
									expanded={(paneLayout.sessionWidth ?? 0) >= SESSION_WIDE}
									onToggleExpanded={() => updatePaneLayout(toggleSessionWide)}
									choices={agentChoices}
									activeChild={openedAgent.child}
									onChoose={(child) => {
										const row = agentChoices.find((choice) => choice.child === child)
										setAgentPane({ owner: sessionId, child, label: row?.title ?? 'Thread' })
									}}
								/>
							) : openedAgent ? (
								<SubagentPane
									key={openedAgent.child}
									title={openedAgent.label}
									read={readDelegation}
									send={sendToAgent}
									draftKey={openedAgent.child}
									close={() => {
										forgetDraft(openedAgent.child)
										setAgentPane(undefined)
									}}
									back={() => {
										forgetDraft(openedAgent.child)
										setAgentPane(undefined)
									}}
									expanded={(paneLayout.sessionWidth ?? 0) >= SESSION_WIDE}
									onToggleExpanded={() => updatePaneLayout(toggleSessionWide)}
									choices={agentChoices}
									activeChild={openedAgent.child}
									onChoose={(child) => {
										const row = agentChoices.find((choice) => choice.child === child)
										setAgentPane({
											owner: sessionId,
											child,
											label: row?.title ?? 'Subagent',
										})
									}}
								/>
							) : overviewHere && project && sessionId ? (
								<ProjectThreadsPanel
									key={sessionId}
									api={api}
									project={project}
									overviewId={sessionId}
									expanded={(paneLayout.sessionWidth ?? 0) >= SESSION_WIDE}
									onToggleExpanded={() => updatePaneLayout(toggleSessionWide)}
									onClose={() => setSessionPanelOpen(false)}
									onOpenThread={(child, label, thread) =>
										setAgentPane({
											owner: sessionId,
											child,
											label,
											...(thread ? { thread } : {}),
										})
									}
									onAnswerThread={answerThread}
									scheduled={<SessionScheduled api={api} sessionId={sessionId} />}
								/>
							) : sessionPanelActive && sessionPanelSummary ? (
								<SessionPanel
									summary={sessionPanelSummary}
									chatOnly={!project || Boolean(project.isChat)}
									jobs={panelJobs}
									jobsKnown={jobsSessionId === sessionId && !jobsLoading && !jobsError}
									now={clock}
									onClose={() => setSessionPanelOpen(false)}
									onCopyPath={
										project
											? () =>
													void act(() =>
														copyToClipboard(workAt.folder ?? project.path, 'Path copied.'),
													)
											: undefined
									}
									contextPanel={contextPanelOfComposer}
									usage={thread.usage}
									outputs={outputs}
									onOpenOutput={openOutput}
									scheduled={<SessionScheduled api={api} sessionId={sessionId} />}
									onSaveOutput={
										api.saveSessionOutput ? (file) => saveFileCopy(file.path) : undefined
									}
									onOpenChanges={() => {
										if (totals.files > 0) showConversationChanges()
										openPane('changes')
									}}
									onOpenWork={() => {
										openSessionPane()
									}}
									detached={git?.projectId === gitProjectId && git?.value?.branch === null}
									sources={sources}
									attachReason={
										externalHarness
											? 'This engine does not take attachments.'
											: loading || restoringTabs || frozen
												? 'Wait for the conversation to finish loading.'
												: undefined
									}
									onAttach={() => {
										filesTouched()
										void atBox(() => takeFound(draftOwner, attached.pick()))
									}}
									sessionId={sessionId}
									onShowSource={(key) => {
										const chips = [...document.querySelectorAll('[data-attachment-id]')].filter(
											(chip) => chip.closest('.session-panel') === null,
										)
										const target = sources.find((source) => source.key === key)
										const ofName = chips.filter(
											(chip) => chip.getAttribute('data-attachment-id') === target?.attachment.id,
										)
										const chip = transcriptChipFor(ofName, sources, key)
										if (chip instanceof HTMLElement) {
											chip.scrollIntoView({ block: 'center', behavior: 'smooth' })
											if (!chip.hasAttribute('tabindex')) chip.setAttribute('tabindex', '-1')
											chip.focus({ preventScroll: true })
										} else notify('That message is not on screen.', { tone: 'warning' })
									}}
									onCopySourceName={(name) =>
										void act(() => copyToClipboard(name, 'File name copied.'))
									}
									onOpenArchived={
										project && !project.isChat && api.archivedConversations
											? showArchivedConversations
											: undefined
									}
									apps={thread.computerApps}
									allows={thread.conversationAllows}
									onRemoveAllow={
										api.removeConversationAllow && sessionId
											? (key) =>
													void act(
														() =>
															api.removeConversationAllow?.(sessionId, key) ?? Promise.resolve(),
													)
											: undefined
									}
									computerBackend={thread.computerBackend}
									computerSteps={thread.computerSteps}
									onRevokeApp={
										api.revokeComputerApp && sessionId
											? (app) =>
													void act(
														() => api.revokeComputerApp?.(sessionId, app) ?? Promise.resolve(),
													)
											: undefined
									}
									commit={
										api.commitPreview && api.commit && !externalHarness ? (
											<>
												<Button
													type="button"
													variant="ghost-muted"
													size="xs"
													className="session-commit"
													data-testid="session-commit"
													disabled={!commitState.enabled}
													title={commitState.reason}
													aria-label={
														commitState.reason
															? `Commit changes. ${commitState.reason}.`
															: 'Commit changes'
													}
													onClick={(event) => {
														commitTrigger.current = event.currentTarget
														setCommitFor({ sessionId, paths: commitPaths })
													}}
												>
													Commit changes
												</Button>
												{/* A branch with an open pull request shows it, not a second one. */}
												{api.createPullRequest &&
													(!pullRequest?.pr || pullRequest.pr.review === 'merged') && (
														<Button
															type="button"
															variant="ghost-muted"
															size="xs"
															className="session-commit"
															data-testid="session-create-pr"
															disabled={!commitState.enabled}
															title={commitState.reason}
															aria-label={
																commitState.reason
																	? `Create PR. ${commitState.reason}.`
																	: 'Create PR'
															}
															onClick={(event) => {
																commitTrigger.current = event.currentTarget
																setPrFor({ sessionId, paths: commitPaths })
															}}
														>
															Create PR
														</Button>
													)}
											</>
										) : undefined
									}
									onStopJob={stopJob}
									pendingStops={pendingStops}
									onOpenPage={openServerPage}
									onOpenTask={(job) => openBackgroundWork({ id: job.id })}
									onOpenFinishedTasks={() => openBackgroundWork({ finished: true })}
								/>
							) : undefined
						}
					/>
				)}
				{sideChat?.sessionId === sessionId && (
					<SideChatPanel
						key={sideChat.key}
						api={api}
						sessionId={sessionId}
						context={thread.messages}
						question={sideChat.question}
						onClose={() => {
							setSideChat(undefined)
							input.current?.focus()
						}}
					/>
				)}
			</main>
		</LinkRoutedToasts>
	)
	return (
		<CommandShortcutsContext.Provider value={commandShortcuts}>
			<ReviewFindingsProvider
				value={canReview ? reviewFindings : { ...reviewFindings, rerun: undefined }}
			>
				{content}
			</ReviewFindingsProvider>
			<BackgroundRunsQuestion api={api} />
			<WindowDropOverlay />
		</CommandShortcutsContext.Provider>
	)
}
