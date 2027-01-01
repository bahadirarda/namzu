import { randomUUID } from 'node:crypto'
import {
	appendFileSync,
	chmodSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	KEY_KINDS,
	KEY_LISTENERS,
	KEY_SOURCES,
	LIVE_REFUSAL_CHECKS,
	SCREEN_VOICE_HEALTH_STAGES,
} from '../shared/control-bar-voice.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { namedFailure } from '../shared/named-failures.js'
import type { DesktopDiagnosticsView } from '../shared/protocol.js'
import { renderFailureOf } from '../shared/render-failure.js'
import {
	SCREEN_INPUT_AGES,
	SCREEN_INPUT_KINDS,
	VOICE_DRAFT_ROUTES,
	serverCodeWord,
} from '../shared/screen-command-types.js'
import { ExpectedRuntimeCloseError } from './expected-close.js'
import { TEXT_FORMS } from './live-typing.js'
import { type MainActivity, mainActivity } from './main-activity.js'
import { SupersededConversationSettingsError } from './superseded-settings.js'

const LIMIT = 512 * 1024
const EVENTS = {
	started: 'Desktop host started',
	startup_failed: 'Desktop host startup failed',
	unhandled_error: 'Desktop host reported an unhandled error',
	shutdown_failed: 'Desktop host shutdown failed',
	shutdown_timing: 'Desktop shutdown phase finished',
	restart_failed: 'Windows could not be asked to restart',
	update_failed: 'Desktop app update failed',
	ipc_failed: 'Desktop operation failed',
	ipc_superseded: 'Desktop settings read was superseded',
	ipc_expected: 'Desktop answered an expected condition',
	cli_started: 'Desktop CLI connection started',
	cli_stderr: 'Desktop CLI wrote diagnostic output',
	cli_notice: 'Desktop CLI reported an unavailable capability',
	cli_request_failed: 'Desktop CLI request failed',
	cli_request_slow: 'Desktop CLI request is slow',
	permission_check: 'Desktop CLI finished an automatic permission check',
	engine_timing: 'Desktop engine start timings',
	engine_resolve: 'Desktop engine chosen and its files checked',
	cli_turn_failed: 'Desktop CLI turn failed',
	cli_transport_failed: 'Desktop CLI transport failed',
	cli_closed: 'Desktop CLI connection closed',
	engine_stopped: 'Desktop put an idle engine to sleep',
	engine_woke: 'Desktop woke a sleeping engine',
	computer_stream_failed: 'Desktop live computer connection failed',
	local_speech_failed: 'Desktop local speech failed',
	local_listening_failed: 'Desktop local listening failed',
	screen_voice_rejected: 'The computer bar rejected a voice command',
	screen_voice_check: 'Local screen voice health check',
	renderer_failed: 'Desktop renderer reported an error',
	renderer_load_failed: 'Desktop renderer could not load',
	renderer_process_gone: 'Desktop renderer process ended',
	project_restore_failed: 'Desktop project restoration failed',
	browsing_history_failed: 'Desktop could not read or write the browsing history',
	update_handover: 'Desktop handed over to the installer',
	update_sessions_checked: 'Desktop compared its conversations before and after an update',
	update_cache_cleared: 'Desktop removed an installed update from its cache',
	update_installer_log: 'Desktop read the end of the installer log',
	update_swap_started: 'Desktop handed the update to its swap helper',
	update_feed_ready: 'Desktop updates are on and name their feed',
	update_disabled: 'Desktop updates are off for this copy',
	update_wait: 'Desktop start waited for an update to finish',
	update_staged: 'Desktop finished staging a downloaded update',
	update_check: 'Desktop looked for a new version',
	process_exit: 'Desktop process ended',
	update_result: 'Desktop read the line its swap helper left',
	install_leftover_removed: 'Desktop removed the old install folder an update left behind',
	window_shown: 'Desktop window shown',
	folder_picker_opened: 'Desktop folder chooser answered',
	folder_picked_ready: 'Desktop folder choice ready on screen',
	engine_ready: 'Desktop first project connected',
	conversations_listed: 'Desktop first conversation list read',
	quit_requested: 'Desktop quit requested',
	second_launch_waited: 'Desktop launch waited for the Namzu before it to finish quitting',
	second_launch_refused: 'Desktop launch refused: another Namzu holds the single-instance lock',
	second_launch_unanswered: 'Desktop launch found the running Namzu not answering',
	old_instance_ended: "Desktop ended a stuck Namzu process at the person's request",
	host_unavailable: 'Desktop stopped starting the CLI after repeated early exits',
	ui_stalled: 'Desktop main process was blocked and the window could not answer',
	rate_limited: 'Desktop diagnostics were rate limited',
} as const
export type DesktopDiagnosticEvent = keyof typeof EVENTS
export type DesktopDiagnosticSeverity = 'debug' | 'info' | 'warn' | 'error'
export interface DesktopDiagnosticContext {
	severity?: DesktopDiagnosticSeverity
	error?: unknown
	operation?: string
	connection?: string
	request?: number
	bytes?: number
	exitCode?: number | null
	/** permission_check: what the check decided, why it refused, the model it settled on, and how
	 * long getting hold of that model took (absent when it never was in hand). The time the whole
	 * check took is `durationMs`. */
	checkVerdict?: string
	checkReadyMs?: number
	checkCause?: string
	checkModel?: string
	/** cli_closed after a non-zero exit, update_installer_log: the program, its arguments and the last lines the host wrote, scrubbed by the caller. */
	detail?: string
	rpcCode?: number
	engine?: 'default-docker' | 'docker' | 'podman' | 'wslc' | 'invalid'
	platform?: 'win32' | 'linux' | 'darwin' | 'other'
	line?: number
	column?: number
	/** window_shown, engine_ready, conversations_listed, quit_requested: milliseconds since the process started. */
	elapsedMs?: number
	/** engine_resolve: milliseconds the choice took, the files in the engine, how they were checked, which engine, and for the background pass whether it ended well. */
	durationMs?: number
	/** ui_stalled: the processor time this process used meanwhile, how long the computer slept, and the calls not answered yet. */
	cpuMs?: number
	asleepMs?: number
	during?: readonly string[]
	/** folder_picker_opened: milliseconds from the request to the call that opens the chooser, and from that call until the person answered. folder_picked_ready: milliseconds from the answer until the folder was ready; with `.dialog` on the operation, until the trust dialog had its folder to show, and with `.row`, from the trust click until the project row was on screen. */
	beforeDialogMs?: number
	dialogMs?: number
	readyMs?: number
	files?: number
	checkMode?: 'full' | 'remembered' | 'quick' | 'background' | 'none'
	engineSource?: 'bundled' | 'managed' | 'override'
	passed?: boolean
	/** A failure record: which provider the call was about (an id such as `zen`, never a key or token). */
	provider?: string
	/** unasked-stop and a failed reply: how the engine ended it, such as `cancelled`, `error` or
	 * `paused`, and the reason code it gave, such as `rate_limit`. Only lower-case code words are
	 * kept, never a message. */
	stopKind?: string
	stopCode?: string
	/** A failed reply: the service's HTTP status, and how often the engine had retried. */
	stopStatus?: number
	stopRetries?: number
	/** update_cache_cleared, install_leftover_removed: how many leftover installer files or folders were removed. */
	count?: number
	/** update_handover, update_sessions_checked: conversations counted before the hand-over and after the restart. */
	sessionsBefore?: number
	sessionsAfter?: number
	/** update_handover: helpers of the install that outlived the shutdown, and how many had to be ended. */
	survivors?: number
	killed?: number
	/** engine_timing: which external engine, which step, and what it cost in milliseconds. */
	engineId?: 'codex-cli' | 'claude-code'
	step?: 'open' | 'models'
	timings?: {
		spawnMs?: number
		initializeMs?: number
		modelListMs?: number
		totalMs?: number
		reused?: boolean
	}
	reason?:
		| 'type-error'
		| 'reference-error'
		| 'unhandled-rejection'
		| 'process-ended'
		| 'turn-failed'
		/** engine_stopped: nothing was running and the engine had not been used for a while. */
		| 'idle'
		/** engine_stopped: more engines were awake than the cap allows, and this was the longest unused. */
		| 'cap'
		/** engine_stopped: the computer was running short of memory. */
		| 'memory'
		/** engine_stopped: a project that was only restored at launch, with nothing open on it. */
		| 'restored'
		/** The engine ended a reply as cancelled that nobody had asked to stop. */
		| 'unasked-stop'
		/** The window stopped answering and was ended by Namzu after a grace period. */
		| 'renderer-hung'
		/** A saved file could not be read and was set aside. */
		| 'file-damaged'
		/** update_failed: the class of the failure, never a URL or a message. */
		| 'update-network'
		| 'update-http'
		| 'update-parse'
		| 'update-verify'
		| 'update-no-feed'
		| 'update-access'
		| 'update-space'
		| 'update-other'
}
export interface DesktopDiagnosticSink {
	record(event: DesktopDiagnosticEvent, context?: DesktopDiagnosticContext): void
}
const OS_CODES = new Set([
	'ENOENT',
	'EACCES',
	'EPERM',
	'EPIPE',
	'ECONNRESET',
	'ECONNREFUSED',
	'ETIMEDOUT',
	'ENOSPC',
	'EIO',
	'ENOTDIR',
	'EISDIR',
	'ERR_INVALID_ARG_TYPE',
	'ERR_MODULE_NOT_FOUND',
])
const OPERATIONS = new Set([
	'saveDrafts',
	'saveWaitingMessages',
	'engineMessage',
	'releaseHistory',
	'screenEnvelope',
	'screenSequence',
	'screenFrameMissing',
	'screenFrameMismatch',
	'screenFrameStale',
	'screenFrameRetired',
	'screenFrameNoTurn',
	'screenFrameNoSize',
	'screenFrameAfterGap',
	'screenFrameLiveMismatch',
	'screenFrameTurn',
	'intentDraft',
	'intentTask',
	'intentPoint',
	'intentMark',
	'intentRoute',
	'screenEndError',
	'screenEndClosed',
	'screenEndService',
	// The service's memory of the work, and the context of a session: counts and lengths only.
	'screenContextBytes',
	'screenContextOver',
	'screenContextTrimmed',
	'screenItemsCarried',
	'screenLeftUnfinished',
	'screenMemoryCommitted',
	'screenMemoryNotRestored',
	'screenMemoryOffered',
	'screenMemoryRefused',
	'screenMemoryRejected',
	'screenMemoryResumed',
	'screenSnapshotBytes',
	'screenTaskStopped',
	'screenTasksCarried',
	'screenWentOn',
	'screenWindow',
	'screenWindowNew',
	'screenEventLifecycle',
	'closeReason.clientClosed',
	'closeReason.expired',
	'closeReason.protocolError',
	'closeReason.serverClosed',
	'closeReason.missing',
	'closeReason.other',
	'errorCode',
	'errorType',
	'errorHasClientEventId',
	...[...SCREEN_INPUT_KINDS, 'none'].map((kind) => `errorFor.${kind}`),
	'errorPending',
	'errorAccepted',
	...SCREEN_INPUT_AGES.map((age) => `errorAge.${age}`),
	'screenReplay',
	'screenCommandType',
	...TEXT_FORMS.map((form) => `screenTextForm.${form}`),
	'screenCommandId',
	'screenCommandState',
	'screenPointerClick',
	'screenPointerName',
	'screenLabelOverlap',
	'screenBeginOverlap',
	'screenMissingBegin',
	'screenDroppedPointer',
	'screenDroppedLabel',
	'screenDroppedReady',
	'screenNativeInText',
	'screenDroppedUnknownReady',
	'screenDroppedInspect',
	'screenDroppedInterrupted',
	'screenOperation',
	'screenDelta',
	'screenMismatch',
	'screenTextTooLong',
	'screenNoTurn',
	'screenTaskBlocked',
	'screenIntent',
	'workingPill',
	...KEY_SOURCES.map((source) => `voicePerson.${source}`),
	'voicePerson.unwatched',
	'voicePerson.button',
	...KEY_LISTENERS.map((listener) => `voiceListener.${listener}`),
	...KEY_KINDS.map((kind) => `voiceKey.${kind}`),
	'computerGlow',
	'screenReply',
	...SCREEN_VOICE_HEALTH_STAGES.map((stage) => `voiceHealth.${stage}`),
	...['handshake', 'transport', 'protocol', 'safety', 'interrupted', 'limit', 'service'].map(
		(kind) => `voiceHealth.endHostFailure.${kind}`,
	),
	'voiceSessionClosed',
	'voiceLaunchAfterDrop',
	'voiceSelectionAfterDrop',
	'voiceBlockedTask',
	'voiceBlockedSelection',
	'voiceBlockedDraft',
	'voiceBlockedClear',
	'voiceTurnSpeaking',
	'voiceDraftChecking',
	'voiceDraftPressed',
	'voiceDraftAlreadyFocused',
	'voiceDraftReview',
	'voiceDraftVerified',
	'voiceDraftUnverified',
	'voiceDraftOwner',
	...VOICE_DRAFT_ROUTES,
	'voiceDraftPrompt',
	'voiceDraftRow',
	'voiceDraftTarget',
	'voiceDraftPermissions',
	'voiceDraftHelper',
	'voiceDraftBoundary',
	'voiceDraftStale',
	'voiceDraftInvalid',
	'voiceDraftUnavailable',
	'voiceFrameWhileSpeaking',
	'voiceTextSkipped',
	'voiceTextRefused',
	'voiceTextInvalid',
	'skipHeld',
	'skipFlushed',
	'skipDropped',
	'voiceTextTyped',
	'voiceTextUncertain',
	'voiceNativeTextUnsent',
	'voiceNativeTextRefused',
	'voiceNativeTextUncertain',
	'voiceNativeHotkeyUnsent',
	'voiceNativeHotkeyRefused',
	'voiceNativeHotkeySent',
	'voiceNativeHotkeyUncertain',
	'voiceNativeCauseTerminal',
	'voiceNativeKeyUnsent',
	'voiceNativeKeyRefused',
	'voiceNativeKeySent',
	'voiceNativeKeyUncertain',
	'voiceNativeScrollUnsent',
	'voiceNativeScrollRefused',
	'voiceNativeScrollSent',
	'voiceNativeScrollUncertain',
	'voiceNativeClickUnsent',
	'voiceNativeClickRefused',
	'voiceNativeClickSent',
	'voiceNativeClickUncertain',
	'voiceNativeDragUnsent',
	'voiceNativeDragRefused',
	'voiceNativeDragSent',
	'voiceNativeDragUncertain',
	'voiceNativeInvalid',
	'voiceNativePermission',
	'voiceHangup',
	'voiceStop',
	'voiceEscape',
	'voiceEscapeStop',
	'voiceUnknownConfirm',
	'voiceUnknownDraw',
	'voiceUnknownOther',
	'voiceNativeSecureInput',
	'voiceNativeCauseOwner',
	'voiceNativeCauseApp',
	'voiceNativeCauseAppKeys',
	'voiceNativeCauseSurface',
	'voiceNativeCauseLabel',
	'voiceNativeCauseInput',
	'voiceNativeCausePicture',
	'voiceNativeCausePointer',
	'voiceDrawn',
	'voiceDrawFailed',
	'voiceNativeCauseBusy',
	'voiceNativeCauseStopped',
	'voiceNativeCauseNoReply',
	'voiceNativeCauseOther',
	'voicePictureGap',
	'voiceScreenChange',
	'voiceServiceCancelled',
	...LIVE_REFUSAL_CHECKS.map((check) => `voiceNativeCheck.${check}`),
	'voiceBoundaryPending',
	'voiceBoundaryExpired',
	'voiceBoundaryQuiet',
	'voiceBoundaryDrop',
	'voiceTurnChanged',
	'voiceTurnConsumed',
	'voiceTurnUnbound',
	'voiceTurnEarly',
	'voiceIntentBatch',
	'voiceIntentReply',
	'voiceIntentCommand',
	'voiceIntentPoint',
	'voiceIntentPointTurn',
	'voiceIntentLabel',
	'voiceIntentFrame',
	'voiceIntentTurn',
	'voiceIntentShape',
	'voiceIntentNative',
	'voiceIntentJson',
	'voiceIntentTask',
	'voiceIntentTarget',
	'voiceIntentDraft',
	'voiceIntentCoordinates',
	'voiceIntentAnswer',
	'voiceIntentSelection',
	'voiceIntentDrawing',
	'voiceIntentPartial',
	'voiceIntentPointerTimeout',
	'voiceQuestionTimeout',
	'voiceQuestionInterrupted',
	'voiceQuestionSkipped',
	'voiceQuestionLate',
	'voiceQuestionTooLarge',
	'voiceSafetyBlocked',
	'voiceSafetyCancelled',
	'voiceSafetyUnavailable',
	'voiceSafetyExpired',
	'voiceSessionVerified',
	'voiceAnswer',
	'voiceTask',
	'voiceTaskQueued',
	'voiceNavigationStarted',
	'voiceNavigationComplete',
	'voiceNavigationStopped',
	'voiceEffectVerified',
	'voiceEffectUnverified',
	'voiceClickSent',
	'voiceClickRefused',
	'voiceAppActivated',
	'voiceActionFailed',
	'voiceActionCancelled',
	'voiceDispatchError',
	'voicePointerAim',
	'voiceReceiptMissing',
	'voiceReceiptNoResult',
	'voiceReceiptEmpty',
	'voiceReceiptUnbound',
	'voiceReceiptTextOnly',
	'voiceReceiptInterrupted',
	'voiceAppUnverified',
	'voiceWindowUnverified',
	'voiceWindowNoMatch',
	'voiceWindowNoControl',
	'voiceWindowPointUnverified',
	'voiceWindowOwnerUnverified',
	'voiceWindowVisualRefused',
	'voiceWindowVisualFrame',
	'voiceWindowVisualOwner',
	'voiceWindowVisualInput',
	'voiceWindowVisualSurface',
	'voiceWindowVisualLabel',
	'voiceWindowVisualPatch',
	'voiceWindowVisualEvent',
	'voiceWindowVisualChanged',
	'voiceWindowVisualUnknown',
	'voiceWindowClickSent',
	'voiceWindowClickUnverified',
	'voiceWindowActionStopped',
	'voicePointerPreviewAttempt',
	'voicePointerPreviewFailed',
	'voicePointerPreview',
	'voicePointerControlReported',
	'voiceClickVerified',
	'voiceClickSkipped',
	'folder.project',
	'folder.new-project',
	'folder.locate',
	'folder.other',
	'folder.project.dialog',
	'folder.project.row',
	'folder.new-project.dialog',
	'folder.new-project.row',
	'folder.locate.dialog',
	'folder.locate.row',
	'eventLoop',
	'openExternal',
	'openMicrophoneSettings',
	'saveNotificationSound',
	'openNotificationSettings',
	'browserData',
	'clearBrowserData',
	'copyText',
	'copyRich',
	'pasteTerminal',
	'localSpeechState',
	'localSpeechConfigure',
	'localSpeechInstall',
	'localSpeechUninstall',
	'localSpeechSpeak',
	'localSpeechCancel',
	'localSpeechAcknowledge',
	'workspace',
	'workspaceAction',
	'workspaceReady',
	'workspaceCloseReady',
	'harnesses',
	'selectHarness',
	'windowChrome',
	'setComputerKeyboardCapture',
	'setWindowAppearance',
	'setWindowScrim',
	'windowMenuModel',
	'suggestConversationTitle',
	'runWindowMenuItem',
	'reportInView',
	'setHistoryState',
	'setTabMenuState',
	'paneRestored',
	'setQuickEntryDestination',
	'holdQuickEntries',
	'locateFiles',
	'attachFileCopy',
	'listCommands',
	'listMentions',
	'compactConversation',
	'diagnostics',
	'settings',
	'setSettings',
	'openControlBar',
	'voiceModelAction',
	'voiceModels',
	'macHelperPermissions',
	'macHelperAction',
	'configSettings',
	'setConfigSetting',
	'desktopInfo',
	'openDataFolder',
	'openPalFolder',
	'openLogs',
	'projects',
	'pals',
	'sidebarCollapsed',
	'setSidebarFilter',
	'setSidebarView',
	'sidebarArrangement',
	'setSidebarArrangement',
	'setSidebarSectionCollapsed',
	'setSidebarSnapshot',
	'setTranscriptSnapshot',
	'acknowledgeNotice',
	'palUnread',
	'setPalUnread',
	'conversationUnread',
	'pullRequestMarks',
	'setPaneMenuState',
	'threadMarks',
	'markThread',
	'unreadConversations',
	'setConversationUnread',
	'palProviders',
	'customEndpoints',
	'customEndpointAction',
	'providerConnections',
	'saveProviderKey',
	'removeProviderKey',
	'signOutProvider',
	'testProvider',
	'palModels',
	'createPal',
	'palCommunication',
	'palInbox',
	'updatePalPermission',
	'createPalSubscription',
	'disablePalSubscription',
	'updateState',
	'updateInfo',
	'checkForUpdate',
	'checkForUpdateByHand',
	'downloadUpdate',
	'installUpdate',
	'cancelUpdateInstall',
	'reportUiBusy',
	'engineDelivery',
	'useOwnEngine',
	'switchEngineNow',
	'engineUpdates',
	'checkEngineUpdates',
	'documentRuntimeStatus',
	'bundledProgramsStatus',
	'updateEngine',
	'installEngine',
	'claimEngineUpdateAnnouncements',
	'releaseEngine',
	'engineUpdateTerminal',
	'namzu/pals/communication/peers',
	'namzu/pals/communication/inbox',
	'namzu/pals/communication/permissions/update',
	'namzu/pals/communication/subscriptions/list',
	'namzu/pals/communication/subscriptions/create',
	'namzu/pals/communication/subscriptions/disable',
	'updatePal',
	'openPal',
	'palComputer',
	'startPalComputer',
	'palComputerSetup',
	'runPalComputerSetup',
	'restartPc',
	'palInboxStart',
	'startPalInbox',
	'stopPalComputer',
	'rebootPalComputer',
	'palScreen',
	'openPalComputerStream',
	'closePalComputerStream',
	'humanComputer',
	'finishFirstRun',
	'scanProjects',
	'trustScannedFolders',
	'takeOverPalComputer',
	'returnPalComputerControl',
	'palComputerInput',
	'openProject',
	'removeProject',
	'archiveProjectChats',
	'projectPins',
	'setProjectPinned',
	'locateProject',
	'restoreProject',
	'openChat',
	'openScheduledRun',
	'createProject',
	'pickProjectFolder',
	'newProjectLocation',
	'saveProject',
	'projectFolders',
	'trustFolder',
	'checkFolder',
	'cancelFolderCheck',
	'reconnectProject',
	'restartProject',
	'restartIdleProjects',
	'trustProject',
	'conversations',
	'newConversation',
	'openOverview',
	'openConversation',
	'firstRead',
	'earlierHistory',
	'wholeMessage',
	'providers',
	'models',
	'modelSettings',
	'plugins',
	'setPluginEnabled',
	'selectProvider',
	'selectAuto',
	'pickAttachments',
	'addAttachments',
	'attachments',
	'unsentOfTab',
	'removeAttachment',
	'moveAttachments',
	'send',
	'sendCurrent',
	'retryTurn',
	'retryLastTurn',
	'stopHandoff',
	'continueWithoutReply',
	'reopenLastMessage',
	'editLastMessage',
	'takeBackMessage',
	'undoStatus',
	'undoPreview',
	'undoTurn',
	'restoreWorktree',
	'spokenWorktree',
	'draft',
	'saveDraft',
	'draftSettings',
	'saveDraftSettings',
	'cancel',
	'takeQueued',
	'withdrawLiveInput',
	'removeQueued',
	'moveQueued',
	'sendNow',
	'resumeQueued',
	'runInBackground',
	'dropReplacement',
	'updateQueued',
	'holdQueued',
	'approve',
	'jobs',
	'backgroundWorkStatuses',
	'readJob',
	'contextUsage',
	'setAutoCompact',
	'stopJob',
	'refreshTasks',
	'initialize',
	'session/new',
	'session/load',
	'session/prompt',
	'session/cancel',
	'namzu/sessions/retry-status',
	'namzu/sessions/retry',
	'namzu/sessions/retry-last-turn',
	'namzu/sessions/abandon-paused',
	'namzu/turns/undo-status',
	'namzu/turns/undo-preview',
	'namzu/turns/undo',
	'namzu/project/status',
	'namzu/project/trust',
	'namzu/project/untrust',
	'namzu/project/auto-verify',
	'namzu/conversations/list',
	'namzu/conversations/history',
	'namzu/conversations/compact',
	'namzu/commands/list',
	'namzu/conversations/message',
	'namzu/tasks/list',
	'namzu/tasks/update',
	'namzu/harnesses/list',
	'namzu/harnesses/select',
	'namzu/harnesses/release',
	'namzu/providers/status',
	'namzu/providers/models',
	'namzu/providers/settings',
	'namzu/providers/select',
	'namzu/providers/connections',
	'namzu/providers/save_key',
	'namzu/providers/remove_key',
	'namzu/providers/signin/signout',
	'namzu/providers/test',
	'namzu/providers/refresh',
	'namzu/plugins/list',
	'namzu/plugins/set_enabled',
	'namzu/jobs/list',
	'namzu/jobs/read',
	'namzu/jobs/stop',
	'namzu/pals/list',
	'namzu/pals/get',
	'namzu/pals/create',
	'namzu/pals/update',
	'namzu/pals/conversations/list',
	'namzu/pals/conversations/claim',
	'namzu/pals/computer/status',
	'namzu/pals/inbox/status',
	'namzu/pals/inbox/start',
	'namzu/pals/computer/start',
	'namzu/pals/computer/stop',
	'namzu/pals/computer/screen',
	'namzu/pals/computer/stream',
	'namzu/pals/computer/take_over',
	'namzu/pals/computer/return_control',
	'namzu/pals/computer/input',
	'namzu/computer/live-select',
	'namzu/computer/live-input',
])

/** `errorCode.<word>`, `errorType.<word>` and `eventType.<word>` carry a service's code or type to
 * its own attribute. */
function serverWord(operation: string):
	| {
			operation: 'errorCode' | 'errorType' | 'eventType'
			field: 'code' | 'type' | 'event'
			word: string
	  }
	| undefined {
	const match = /^(errorCode|errorType|eventType)\.(.*)$/su.exec(operation)
	if (!match) return
	const kind = match[1] as 'errorCode' | 'errorType' | 'eventType'
	return {
		operation: kind,
		field: kind === 'errorCode' ? 'code' : kind === 'errorType' ? 'type' : 'event',
		word: serverCodeWord(match[2]),
	}
}

export type LiveSelectionRefusal = 'label-review' | 'invalid' | 'invalid-or-expired'

/** Exact CLI refusals made before any input. Anything else leaves delivery unproved. */
export function liveSelectionRefusal(message: string): LiveSelectionRefusal | undefined {
	switch (message) {
		case 'The live click label requires review.':
			return 'label-review'
		case 'Invalid live screen selection.':
			return 'invalid'
		case 'Invalid or expired live screen selection.':
			return 'invalid-or-expired'
		default:
			return undefined
	}
}

/** The typed setup codes of the Windows Linux container engine, mapped to fixed reasons. */
const WSLC_SETUP_REASONS: Record<string, string | undefined> = {
	'engine-missing': 'wslc-engine-missing-or-old',
	'engine-too-old': 'wslc-engine-missing-or-old',
	'virtualization-off': 'wslc-virtualization-off',
	'blocked-by-policy': 'wslc-blocked-by-policy',
	'sdk-mismatch': 'wslc-sdk-mismatch',
	'image-missing': 'wslc-computer-not-set-up',
}

/** Per file, the line of every mark and the module that begins there; none where one ends. */
const moduleMarks = new Map<string, { line: number; module?: string }[]>()

/**
 * The module a line of one of the main process's own files belongs to; each of them holds many
 * (vite.main.config.ts), and the build marks where every one begins. Undefined for any other file.
 * Read only when an error is written down, never at a start, and once: an error can come again and
 * again, and the file has some hundred thousand lines.
 */
export function bundledModule(
	file: string,
	line: number,
	read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): string | undefined {
	try {
		const path = file.startsWith('file:') ? fileURLToPath(file) : file
		if (basename(dirname(path)) !== 'main-app') return undefined
		let marks = moduleMarks.get(path)
		if (!marks) {
			marks = []
			for (const [at, text] of read(path).split('\n').entries()) {
				if (text === '//#endregion') marks.push({ line: at + 1 })
				else if (text.startsWith('//#region '))
					// Copied: a part of a string keeps the whole file in memory.
					marks.push({ line: at + 1, module: Buffer.from(posix.basename(text)).toString() })
			}
			moduleMarks.set(path, marks)
		}
		return marks.filter((mark) => mark.line <= line).at(-1)?.module
	} catch {
		// The frame then names the file alone.
	}
	return undefined
}

/**
 * Where an error came from, for a log line that never carries a message: up to four frames as
 * `function file:line`, with the folder part of the file dropped (it can hold a person's name). A
 * file of many modules has the module's name before it; the line stays the file's own, which its
 * source map can resolve.
 */
export function errorWhere(
	error: unknown,
	moduleOf: (file: string, line: number) => string | undefined = bundledModule,
): string | undefined {
	if (!(error instanceof Error) || typeof error.stack !== 'string') return undefined
	const frames: string[] = []
	for (const line of error.stack.split('\n').slice(1)) {
		const match = /^\s*at (?:(.+?) \()?(.*[\\/])?([\w.-]+):(\d+):\d+\)?\s*$/.exec(line)
		if (match?.[3]) {
			const folder = (match[2] ?? '').replace(/^async /, '')
			const module = moduleOf(`${folder}${match[3]}`, Number(match[4]))
			const place = `${module ? `${module} ` : ''}${match[3]}:${match[4]}`
			frames.push(`${match[1] ?? '-'} ${place}`.replace(/[^\w .:<>$-]/g, '?'))
		}
		if (frames.length === 4) break
	}
	return frames.length > 0 ? frames.join(' < ') : undefined
}

/** Arbitrary errors can contain prompts, headers and paths. Only fixed reasons survive. */
export function desktopFailure(
	error: unknown,
	operation?: string,
): {
	reason: string
	code?: string
	type: string
} {
	try {
		const message = (
			error instanceof Error ? error.message : typeof error === 'string' ? error : ''
		).slice(0, 4096)
		const code =
			error &&
			typeof error === 'object' &&
			'code' in error &&
			typeof error.code === 'string' &&
			OS_CODES.has(error.code)
				? error.code
				: undefined
		const type =
			error instanceof TypeError
				? 'TypeError'
				: error instanceof SyntaxError
					? 'SyntaxError'
					: error instanceof ReferenceError
						? 'ReferenceError'
						: error instanceof Error
							? 'Error'
							: 'Unknown'
		let reason = 'unclassified'
		const setupReason =
			error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
				? WSLC_SETUP_REASONS[error.code]
				: undefined
		const refusal =
			operation === 'namzu/computer/live-select' ? liveSelectionRefusal(message) : undefined
		if (error instanceof SupersededConversationSettingsError)
			reason = 'conversation-settings-superseded'
		else if (refusal) reason = `live-selection-${refusal}`
		else if (setupReason) reason = setupReason
		// A saved folder that is gone, closed to us or not a folder: each has its own remedy, and none
		// of the sentences carries an operating-system code for the generic classes below.
		else if (/folder no longer exists/i.test(message)) reason = 'project-folder-missing'
		else if (/can[’']t open that folder|could not open this folder/i.test(message))
			reason = 'project-folder-unreadable'
		else if (/is a file, not a folder/i.test(message)) reason = 'project-folder-not-a-directory'
		else if (/Namzu is closing/i.test(message)) reason = 'app-closing'
		else if (/local Docker engine.*required|local Docker.*required/i.test(message))
			reason = 'docker-engine-or-image-required'
		else if (/local Podman machine.*required/i.test(message))
			reason = 'podman-engine-or-image-required'
		else if (/Linux container support.*(?:not installed|too old)/i.test(message))
			reason = 'wslc-engine-missing-or-old'
		else if (/virtualization switched off/i.test(message)) reason = 'wslc-virtualization-off'
		else if (/organisation does not allow Linux containers/i.test(message))
			reason = 'wslc-blocked-by-policy'
		else if (/work with this version of Windows' Linux support/i.test(message))
			reason = 'wslc-sdk-mismatch'
		else if (/Pal computer is not set up|Pal computer image are required/i.test(message))
			reason = 'wslc-computer-not-set-up'
		else if (/Podman machine.*stopped or unavailable|machine pipe is unavailable/i.test(message))
			reason = 'podman-machine-stopped'
		else if (
			/remote engines are refused|local.*machine.*identity|registered.*machine/i.test(message)
		)
			reason = 'local-engine-identity-refused'
		else if (/provider.*not configured/i.test(message)) reason = 'provider-not-configured'
		else if (
			/catalogue.*could not be loaded|catalogue.*unavailable|catalogue.*failed/i.test(message)
		)
			reason = 'model-catalogue-unavailable'
		// A fault of the engine's own folders (an access list it will not keep, a path that is not a real
		// folder) is a storage fault, never a sign-in problem, even when it says "credential".
		else if (
			/credential (?:directory|file|store)|icacls|cannot prove is private|could not secure|grants access to an account other than yours|real directory|access-control list|inherits permissions/i.test(
				message,
			)
		)
			reason = 'storage-permission-denied'
		else if (/credential|unauthorized|authentication|invalid api key|\b401\b/i.test(message))
			reason = 'authentication-failed'
		else if (
			/did not answer|stopped responding|taking longer than usual|timeout|timed out/i.test(message)
		)
			reason = 'request-timeout'
		else if (
			/invalid (?:Namzu )?protocol (?:response|frame)|oversized (?:Namzu )?protocol frame|more data than it could handle|reply it couldn’t read|malformed (?:JSON|protocol)|JSON (?:parse|parsing) (?:error|failed)|parsing JSON (?:failed|error)|(?:not valid|invalid) JSON|(?:Unexpected token|Unexpected end|Expected property name|Expected .*delimiter).*JSON/i.test(
				message,
			)
		)
			reason = 'protocol-invalid'
		else if (/Update Namzu.*version/i.test(message)) reason = 'cli-version-incompatible'
		else if (/not connected|connection.*closed/i.test(message)) reason = 'cli-disconnected'
		else if (/computer.*already in use/i.test(message)) reason = 'computer-in-use'
		else if (/cleanup|could not stop|could not be stopped|recovery.*required/i.test(message))
			reason = 'cleanup-unconfirmed'
		else if (/Pal.*paused/i.test(message)) reason = 'pal-paused'
		else if (/lease has ended|desktop is not responding|computer.*did not.*start/i.test(message))
			reason = 'computer-unavailable'
		else if (
			/cannot control Namzu|another project|different owner|not trusted|Trust this folder/i.test(
				message,
			)
		)
			reason = 'ownership-or-trust-refused'
		else if (code) reason = 'os-error'
		// Last: a read that failed without a message of its own is named by what it was reading.
		if (reason === 'unclassified') reason = namedFailure(message, operation) ?? reason
		return { reason, ...(code ? { code } : {}), type }
	} catch {
		return { reason: 'unclassified', type: 'Unknown' }
	}
}

/** The body of the line the CLI logs when an automatic permission check ends. */
const CHECK_ENDED = 'auto review check ended'
const CHECK_VERDICTS = new Set(['allow', 'block', 'too_long'])
const CHECK_CAUSES = new Set(['rule', 'unavailable', 'unreadable', 'oversized', 'aborted'])
/** A model id as services spell them; a sentence is not one. */
const CHECK_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/u
/** Spelled like an id, and naming a person's folders or an account: a file path, an address or a
 * cloud resource name. */
const CHECK_MODEL_PRIVATE = /^[A-Za-z]:|\/\/|^(?:arn|file):|^projects\//iu

/**
 * What the app's log keeps of that line, from either of the CLI's log formats: how long the check
 * took and how much of that went on getting hold of its model, what came of it and which model it
 * was. Any other line answers `undefined`.
 */
export function desktopPermissionCheck(line: string): DesktopDiagnosticContext | undefined {
	const text = line.slice(0, 16_000)
	const pretty = text.match(
		/^\[\d{4}-\d{2}-\d{2}T[^\]]+\]\s+\[INFO\]\s+\[[^\]]*\]\s+auto review check ended (\{.*\})$/,
	)
	let fields: Record<string, unknown>
	try {
		const record = JSON.parse(pretty?.[1] ?? text)
		if (!pretty && record?.body !== CHECK_ENDED) return undefined
		fields = (pretty ? record : record.attributes) ?? {}
	} catch {
		return undefined
	}
	const milliseconds = (key: string) => {
		const value = fields[`namzu.auto_review.${key}`]
		return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
			? value
			: undefined
	}
	const duration = milliseconds('duration_ms')
	if (duration === undefined) return undefined
	const word = (key: string) => {
		const value = fields[`namzu.auto_review.${key}`]
		return typeof value === 'string' ? value : undefined
	}
	return {
		durationMs: duration,
		checkReadyMs: milliseconds('ready_ms'),
		checkVerdict: word('verdict'),
		checkCause: word('cause'),
		checkModel: word('model'),
	}
}

/** Decode only the host logger's fixed severity; its body is classified in memory. */
export function desktopStderrDetails(
	line: string,
): Pick<DesktopDiagnosticContext, 'severity' | 'error'> {
	let severity: DesktopDiagnosticSeverity = 'warn'
	let body = line.slice(0, 16_000)
	try {
		const record = JSON.parse(body) as Record<string, unknown>
		const number = { debug: 5, info: 9, warn: 13, error: 17 }
		if (
			record &&
			typeof record === 'object' &&
			typeof record.severityText === 'string' &&
			Object.hasOwn(number, record.severityText) &&
			record.severityNumber === number[record.severityText as DesktopDiagnosticSeverity] &&
			typeof record.timestamp === 'number' &&
			typeof record.observedTimestamp === 'number' &&
			typeof record.body === 'string' &&
			record.scope &&
			typeof record.scope === 'object' &&
			record.resource &&
			typeof record.resource === 'object'
		) {
			severity = record.severityText as DesktopDiagnosticSeverity
			body = record.body.slice(0, 4096)
		}
	} catch {
		// The normal CLI pipe may use its pretty sink. Neither source IDs nor
		// serialized attributes are passed into failure classification.
		const pretty = body.match(
			/^\[\d{4}-\d{2}-\d{2}T[^\]]+\]\s+\[(DEBUG|INFO|WARN|ERROR)\]\s+\[[^\]]*\]\s+(.*)$/,
		)
		// The same sink renders the engine's start notes without a level word: the time since the
		// line before, a label, then a mark only on a warning or an error. No mark is an ordinary note.
		const note = body.match(/^\+-?\d+ms {2}\S+ +(?:([!✗]) )?/u)
		if (pretty) {
			severity = pretty[1].toLowerCase() as DesktopDiagnosticSeverity
			body = pretty[2].split(' {')[0]
		} else if (note) {
			severity = note[1] === '!' ? 'warn' : note[1] === '✗' ? 'error' : 'info'
			body = body.slice(note[0].length)
		}
	}
	return {
		severity,
		...(severity === 'warn' || severity === 'error' ? { error: body } : {}),
	}
}

/** Synchronous bounded sink also survives a main-process fatal error. Never throws. */
export class DesktopDiagnostics implements DesktopDiagnosticSink {
	readonly directory: string
	readonly path: string
	readonly previousPath: string
	private available = false
	private failure?: string
	private directoryIdentity?: { dev: number; ino: number; path: string }
	private readonly instance = randomUUID()
	private windowSecond = 0
	private readonly counts = new Map<DesktopDiagnosticEvent, number>()
	constructor(
		userData: string,
		private readonly now: () => number = Date.now,
	) {
		this.directory = join(userData, 'logs')
		this.path = join(this.directory, 'desktop.ndjson')
		this.previousPath = join(this.directory, 'desktop.previous.ndjson')
		try {
			mkdirSync(this.directory, { recursive: true, mode: 0o700 })
			const directory = lstatSync(this.directory)
			if (!directory.isDirectory() || directory.isSymbolicLink())
				throw new Error('Unsafe diagnostic directory')
			this.directoryIdentity = {
				dev: directory.dev,
				ino: directory.ino,
				path: realpathSync(this.directory),
			}
			this.validateFile(this.path)
			this.validateFile(this.previousPath)
			appendFileSync(this.path, '', { mode: 0o600 })
			chmodSync(this.directory, 0o700)
			chmodSync(this.path, 0o600)
			this.available = true
		} catch (error) {
			this.failure = desktopFailure(error).code ?? 'unavailable'
		}
	}
	private validateDirectory(): void {
		const directory = lstatSync(this.directory)
		if (
			!directory.isDirectory() ||
			directory.isSymbolicLink() ||
			directory.dev !== this.directoryIdentity?.dev ||
			directory.ino !== this.directoryIdentity?.ino ||
			realpathSync(this.directory) !== this.directoryIdentity?.path
		)
			throw new Error('Diagnostic directory ownership changed')
	}
	private validateFile(path: string): number {
		try {
			const entry = lstatSync(path)
			if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Unsafe diagnostic file')
			return entry.size
		} catch (error) {
			if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return 0
			throw error
		}
	}
	view(): DesktopDiagnosticsView {
		return {
			path: this.path,
			previousPath: this.previousPath,
			available: this.available,
			...(this.failure ? { notice: `Diagnostic storage is unavailable (${this.failure}).` } : {}),
		}
	}
	record(inputEvent: DesktopDiagnosticEvent, inputContext: DesktopDiagnosticContext = {}): void {
		let event = inputEvent
		let context = inputContext
		if (!this.available || !Object.hasOwn(EVENTS, event)) return
		try {
			this.validateDirectory()
			const timestamp = this.now()
			const second = Math.floor(timestamp / 1000)
			if (this.windowSecond !== second) {
				this.windowSecond = second
				this.counts.clear()
			}
			const count = (this.counts.get(event) ?? 0) + 1
			this.counts.set(event, count)
			if (count > 200) {
				if (count !== 201) return
				event = 'rate_limited'
				context = {}
			}
			const attributes: Record<string, string | number> = {}
			if (
				context.engine &&
				['default-docker', 'docker', 'podman', 'wslc', 'invalid'].includes(context.engine)
			)
				attributes['namzu.desktop.engine'] = context.engine
			if (context.platform && ['win32', 'linux', 'darwin', 'other'].includes(context.platform))
				attributes['os.type'] = context.platform
			if (context.operation) {
				const server = serverWord(context.operation)
				if (server) {
					attributes['namzu.desktop.operation'] = server.operation
					attributes[`namzu.desktop.server.${server.field}`] = server.word
				} else
					attributes['namzu.desktop.operation'] = OPERATIONS.has(context.operation)
						? context.operation
						: 'unknown'
			}
			if (context.during) {
				const named = context.during.filter((name) => OPERATIONS.has(name)).slice(0, 4)
				if (named.length) attributes['namzu.desktop.during'] = named.join(' ')
			}
			if (context.connection && /^[0-9a-f-]{36}$/.test(context.connection))
				attributes['namzu.desktop.connection'] = context.connection
			for (const key of [
				'request',
				'bytes',
				'exitCode',
				'rpcCode',
				'line',
				'column',
				'elapsedMs',
				'count',
				'sessionsBefore',
				'sessionsAfter',
				'survivors',
				'killed',
				'durationMs',
				'cpuMs',
				'asleepMs',
				'beforeDialogMs',
				'dialogMs',
				'readyMs',
				'files',
			] as const) {
				const value = context[key]
				if (typeof value === 'number' && Number.isSafeInteger(value))
					attributes[`namzu.desktop.${key}`] = value
			}
			if (
				(event === 'cli_closed' ||
					event === 'update_installer_log' ||
					event === 'update_failed' ||
					event === 'update_swap_started' ||
					event === 'shutdown_timing' ||
					event === 'update_check' ||
					event === 'unhandled_error' ||
					event === 'update_staged') &&
				typeof context.detail === 'string' &&
				context.detail
			)
				attributes['namzu.desktop.detail'] = context.detail.slice(0, 600)
			if (event === 'permission_check') {
				if (context.checkVerdict && CHECK_VERDICTS.has(context.checkVerdict))
					attributes['namzu.desktop.check.verdict'] = context.checkVerdict
				if (context.checkCause && CHECK_CAUSES.has(context.checkCause))
					attributes['namzu.desktop.check.cause'] = context.checkCause
				if (context.checkReadyMs !== undefined)
					attributes['namzu.desktop.check.readyMs'] = context.checkReadyMs
				if (
					context.checkModel &&
					CHECK_MODEL.test(context.checkModel) &&
					!CHECK_MODEL_PRIVATE.test(context.checkModel)
				)
					attributes['namzu.desktop.check.model'] = context.checkModel
			}
			if (event === 'engine_resolve') {
				if (
					context.checkMode &&
					['full', 'remembered', 'quick', 'background', 'none'].includes(context.checkMode)
				)
					attributes['namzu.desktop.engine.check'] = context.checkMode
				if (
					context.engineSource &&
					['bundled', 'managed', 'override'].includes(context.engineSource)
				)
					attributes['namzu.desktop.engine.source'] = context.engineSource
				if (typeof context.passed === 'boolean')
					attributes['namzu.desktop.engine.passed'] = context.passed ? 1 : 0
			}
			if (
				typeof context.provider === 'string' &&
				/^[a-z0-9][a-z0-9._-]{0,39}$/u.test(context.provider)
			)
				attributes['namzu.desktop.provider'] = context.provider
			for (const [key, value] of [
				['kind', context.stopKind],
				['code', context.stopCode],
			] as const)
				if (typeof value === 'string' && /^[a-z][a-z0-9_]{0,39}$/u.test(value))
					attributes[`namzu.desktop.stop.${key}`] = value
			for (const [key, value, min, max] of [
				['status', context.stopStatus, 100, 599],
				['retries', context.stopRetries, 0, 1000],
			] as const)
				if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max)
					attributes[`namzu.desktop.stop.${key}`] = value
			if (context.engineId && ['codex-cli', 'claude-code'].includes(context.engineId))
				attributes['namzu.desktop.engine.id'] = context.engineId
			if (context.step && ['open', 'models'].includes(context.step))
				attributes['namzu.desktop.engine.step'] = context.step
			if (context.timings) {
				for (const key of ['spawnMs', 'initializeMs', 'modelListMs', 'totalMs'] as const) {
					const value = context.timings[key]
					if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
						attributes[`namzu.desktop.engine.${key}`] = value
				}
				if (context.timings.reused === true) attributes['namzu.desktop.engine.reused'] = 1
			}
			if (context.error !== undefined) {
				const failure = desktopFailure(context.error, context.operation)
				attributes['namzu.desktop.failure.reason'] = failure.reason
				attributes['exception.type'] = failure.type
				if (failure.code) attributes['namzu.desktop.failure.code'] = failure.code
			}
			if (
				context.reason &&
				[
					'type-error',
					'reference-error',
					'unhandled-rejection',
					'process-ended',
					'turn-failed',
					'unasked-stop',
					'renderer-hung',
					'file-damaged',
					'update-network',
					'update-http',
					'update-parse',
					'update-verify',
					'update-no-feed',
					'update-access',
					'update-space',
					'update-other',
				].includes(context.reason)
			)
				attributes['namzu.desktop.failure.reason'] = context.reason
			const severity =
				context.severity && ['debug', 'info', 'warn', 'error'].includes(context.severity)
					? context.severity
					: event === 'started' ||
							event === 'screen_voice_check' ||
							event === 'window_shown' ||
							event === 'folder_picker_opened' ||
							event === 'folder_picked_ready' ||
							event === 'update_cache_cleared' ||
							event === 'install_leftover_removed' ||
							event === 'update_installer_log' ||
							event === 'update_handover' ||
							event === 'update_swap_started' ||
							event === 'shutdown_timing' ||
							event === 'update_wait' ||
							event === 'update_staged' ||
							event === 'update_check' ||
							event === 'update_feed_ready' ||
							event === 'process_exit' ||
							event === 'update_sessions_checked' ||
							event === 'engine_ready' ||
							event === 'conversations_listed' ||
							event === 'quit_requested' ||
							event === 'cli_started' ||
							event === 'engine_resolve' ||
							event === 'permission_check' ||
							event === 'cli_closed' ||
							event === 'engine_stopped' ||
							event === 'engine_woke' ||
							event === 'engine_timing'
						? 'info'
						: event === 'cli_stderr' ||
								event === 'cli_notice' ||
								event === 'rate_limited' ||
								event === 'ui_stalled'
							? 'warn'
							: 'error'
			const severityNumber = { debug: 5, info: 9, warn: 13, error: 17 }[severity]
			const line = `${JSON.stringify({ timestamp, observedTimestamp: timestamp, severityNumber, severityText: severity, body: EVENTS[event], eventName: `namzu.desktop.${event}`, scope: { name: 'desktop' }, resource: { 'service.name': 'namzu-desktop', 'service.instance.id': this.instance }, attributes })}\n`
			const size = this.validateFile(this.path)
			if (this.validateFile(this.previousPath) > LIMIT)
				writeFileSync(this.previousPath, '', { mode: 0o600 })
			if (size + Buffer.byteLength(line) > LIMIT) {
				if (size > LIMIT) writeFileSync(this.path, '', { mode: 0o600 })
				renameSync(this.path, this.previousPath)
				writeFileSync(this.path, '', { flag: 'wx', mode: 0o600 })
			}
			appendFileSync(this.path, line, { mode: 0o600 })
		} catch (error) {
			this.available = false
			this.failure = desktopFailure(error).code ?? 'unavailable'
		}
	}
}

/** A blocked main process longer than this is worth a line in the log. */
export const UI_STALL_MS = 250

/**
 * Says so in the log when the main process cannot run its timers for a while. A timer that fires
 * late measures exactly the time nothing else could run, whatever caused it. The line says how much
 * of it this process spent on the processor, what it was doing, and how long the computer slept: a
 * sleep is not a freeze, and a stall without processor time waited on something outside.
 */
export function watchEventLoop(
	sink: DesktopDiagnosticSink,
	options: {
		intervalMs?: number
		now?: () => number
		/** A clock that stands still while the computer sleeps, where the system has one. */
		awake?: () => number
		/** Whether the system said it went to sleep since the last look. */
		slept?: () => boolean
		/** The processor time this process has used, in milliseconds. */
		cpu?: () => number
		activity?: MainActivity
	} = {},
): () => void {
	const interval = options.intervalMs ?? 100
	const now = options.now ?? (() => Date.now())
	const awake = options.awake ?? options.now ?? (() => performance.now())
	const cpu =
		options.cpu ??
		(() => {
			const used = process.cpuUsage()
			return (used.user + used.system) / 1000
		})
	const activity = options.activity ?? mainActivity
	let last = now()
	let lastAwake = awake()
	let lastCpu = cpu()
	const timer = setInterval(() => {
		const current = now()
		const currentAwake = awake()
		const currentCpu = cpu()
		const late = current - last - interval
		const asleep = current - last - (currentAwake - lastAwake)
		const busy = currentCpu - lastCpu
		last = current
		lastAwake = currentAwake
		lastCpu = currentCpu
		const slept = options.slept?.() === true
		const { operation, during } = activity.take(late)
		if (late < UI_STALL_MS) return
		const asleepMs = asleep >= 1000 ? Math.round(asleep) : slept ? Math.round(late) : 0
		sink.record('ui_stalled', {
			operation: operation ?? 'eventLoop',
			durationMs: Math.round(late),
			cpuMs: Math.round(busy),
			...(during.length ? { during } : {}),
			...(asleepMs ? { asleepMs } : {}),
			severity: late - asleepMs < UI_STALL_MS ? 'info' : 'warn',
		})
	}, interval)
	timer.unref?.()
	return () => clearInterval(timer)
}

/** Catch at the native boundary: a renderer may handle the rejection itself. */
export async function observeDesktopIpc<T>(
	sink: DesktopDiagnosticSink,
	operation: string,
	action: () => T | Promise<T>,
	request: number,
): Promise<T> {
	const began = performance.now()
	let answered: (() => void) | undefined
	try {
		const result = mainActivity.run(operation, action)
		// A call that answers without waiting held the main process for all of its time.
		if (!(result instanceof Promise)) {
			const took = performance.now() - began
			if (took >= UI_STALL_MS)
				sink.record('ui_stalled', {
					operation,
					request,
					durationMs: Math.round(took),
					severity: 'warn',
				})
			return result
		}
		answered = mainActivity.begin(operation)
		return await result
	} catch (error) {
		if (error instanceof ExpectedRuntimeCloseError) throw error
		try {
			if (error instanceof SupersededConversationSettingsError)
				sink.record('ipc_superseded', {
					operation,
					request,
					error,
					severity: 'info',
				})
			else if (error instanceof ExpectedHostAnswer)
				sink.record('ipc_expected', { operation, request, error, severity: 'info' })
			else sink.record('ipc_failed', { operation, request, error })
		} catch {
			/* Preserve the original operation failure. */
		}
		throw error
	} finally {
		answered?.()
	}
}

/**
 * The browser's own note that a resize observer had more to deliver than one frame allows. The
 * specification calls it harmless: nothing failed and nothing is lost. Popups that follow their
 * content's height (the model picker) raise it routinely, and logging it as a renderer failure sent
 * a person looking for a fault that is not there.
 */
export function isBenignResizeObserverNote(message: unknown): boolean {
	return typeof message === 'string' && message.startsWith('ResizeObserver loop')
}

/** React may catch a render error and only emit it to the renderer console. */
export function observeRendererConsole(
	sink: DesktopDiagnosticSink,
	details: { level: string; message: string; lineNumber: number },
): void {
	if (details.level !== 'error' || isBenignResizeObserverNote(details.message)) return
	try {
		sink.record('renderer_failed', {
			error: renderFailureOf(details.message) ?? details.message,
			line: details.lineNumber,
		})
	} catch {
		/* Diagnostics must not change renderer behavior. */
	}
}
