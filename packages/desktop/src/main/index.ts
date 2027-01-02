import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
	writeSync,
} from 'node:fs'
import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
	type DictationHelper,
	focusMacDraftAtPoint,
	holdMacDock,
	prepareMacClearDraft,
	prepareMacTerminalDraft,
	readMacDraftBoundary,
	readMacHelperPermissions,
	readMacSystemShortcuts,
} from '@namzu/computer-use'
import { rehomeProject, renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import {
	net,
	BrowserWindow,
	ClipboardItem,
	Menu,
	MenuItem,
	Notification,
	Tray,
	WebContentsView,
	webContents as allWebContents,
	app,
	clipboard,
	crashReporter,
	dialog,
	globalShortcut,
	ipcMain,
	nativeImage,
	nativeTheme,
	autoUpdater as nativeUpdater,
	powerMonitor,
	powerSaveBlocker,
	protocol,
	screen,
	session,
	shell,
	systemPreferences,
	webFrameMain,
} from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { inWindowPoints, zoomedByKey } from '../shared/app-zoom.js'
import { ATTACHMENT_PICKER_FILTERS, ATTACHMENT_PICKER_HINT } from '../shared/attachment-limits.js'
import { readBrowserDataKinds } from '../shared/browser-data.js'
import { readBrowserHistoryRequest } from '../shared/browser-history.js'
import { type BrowserPaneRequest, readBrowserRequest } from '../shared/browser-pane.js'
import type { ChangeScope } from '../shared/change-protocol.js'
import type { CommandId } from '../shared/commands.js'
import type { CommitRequestView, PrRequestView, PushTargetView } from '../shared/commit-protocol.js'
import { COMPUTER_ICON_PREVIEW } from '../shared/computer-protocol.js'
import { VIEWER_SCHEME } from '../shared/document-preview-protocol.js'
import type { DocumentRuntimeRequest } from '../shared/document-runtime-protocol.js'
import { UNAVAILABLE_ENGINE_VIEW } from '../shared/engine-delivery-protocol.js'
import {
	isProgramBehind,
	readEngineInstallRequest,
	readEngineUpdateRequest,
} from '../shared/engine-update-protocol.js'
import { ExpectedHostAnswer, answerExpected } from '../shared/expected-host-answer.js'
import { exportFileName, isExportRange } from '../shared/export-protocol.js'
import { readBounds, readExtensionId, readPageId, readTheme } from '../shared/extension-ui.js'
import { EXTENSION_BRIDGE_METHODS } from '../shared/extensions-view.js'
import type { TrustScannedResult } from '../shared/first-run-protocol.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import { MiniMemory, miniItems } from '../shared/mini-window.js'
import type { ProjectFolderChoice } from '../shared/new-project-form.js'
import { type OsState, trayName } from '../shared/os-state.js'
import type {
	PalPermissionChange,
	PalSubscriptionCreate,
	PalSubscriptionDisable,
} from '../shared/pal-communication-protocol.js'
import { type PaneMenuState, readPaneMenuState } from '../shared/pane-menu.js'
import { PR_WATCH_OFF, readPrWatchChange } from '../shared/pr-watch-protocol.js'
import { parseArchiveProjectChatsOptions } from '../shared/project-archive-chats-protocol.js'
import type { ProjectFilesAddRequest } from '../shared/project-files-protocol.js'
import {
	PROJECT_FOLDERS_LIMIT,
	readPickFolderOptions,
	readSaveProjectInput,
} from '../shared/project-folders-protocol.js'
import { parseProjectPinRequest } from '../shared/project-pins-protocol.js'
import type { ProjectIcon } from '../shared/project-settings-protocol.js'
import { readProjectId } from '../shared/project-usage-protocol.js'
import type {
	AttachmentInput,
	DesktopBoot,
	DesktopEvent,
	DesktopSendOptions,
	DesktopUndoOptions,
	DraftSettings,
	HeldQuickEntry,
	MenuCommand,
	PalChanges,
	PalComputerInput,
	PalCreateInput,
	PermissionResponse,
	PermissionView,
	ProjectView,
	TabMenuState,
	WindowAppearance,
	WindowAppearanceSetting,
	WorkspaceAction,
} from '../shared/protocol.js'
import { readProviderSnapshot } from '../shared/provider-snapshot.js'
import { PLAN_APPROVAL_CAPABILITY } from '../shared/question-protocol.js'
import { type ScheduleJobSummaryAnswer, waitsForAnswer } from '../shared/schedule-protocol.js'
import type { DataFolderKind, DesktopInfo, DesktopSettings } from '../shared/settings-protocol.js'
import { shortcutLabel } from '../shared/shortcuts.js'
import { withConversationReplaced } from '../shared/sidebar-arrangement.js'
import { defineOf } from '../shared/state-registry.js'
import { SHELL_CHOICE_LABELS, availableShells, isTerminalTabId } from '../shared/terminal-tabs.js'
import {
	type TerminalEvent,
	readTerminalAttachOptions,
	readTerminalOpenRequest,
} from '../shared/terminal-view.js'
import { readTranscriptSnapshot } from '../shared/transcript-snapshot.js'
import { UNSAVED_WORK, type UnsavedItem } from '../shared/unsaved-work-protocol.js'
import { type UpdateBlocker, updateMenuEntry } from '../shared/update-protocol.js'
import type { UsageGroupBy } from '../shared/usage-report-protocol.js'
import { type VoiceInputWay, readVoiceChunk } from '../shared/voice-input-protocol.js'
import {
	type WorkspaceWindowBounds,
	locateWorkspaceTab,
	parseWorkspaceLayout,
	workspaceGroups,
} from '../shared/workspace-layout.js'
import { hasDisplay, offersAgentPane } from './agent-pane-acp.js'
import { AgentPaneRelay } from './agent-pane-relay.js'
import { shrinkImage } from './agent-pane-shrink.js'
import { atMost } from './at-most.js'
import { shrinkPicture } from './attachment-thumbnail.js'
import { OVERLAY_SIZE, overlayBitmap } from './attention-overlay.js'
import { AttentionSignals } from './attention-signals.js'
import {
	activeBrand,
	brandName,
	brandNativeDialogs,
	brandProblems,
	brandWords,
	initBrand,
	ownAppNamesWith,
} from './brand.js'
import { BringBack } from './bring-back.js'
import { BrowserAllowedSites } from './browser-allowed-sites.js'
import { browserDataSummary, clearBrowserData } from './browser-data.js'
import { BrowsingHistory } from './browser-history.js'
import {
	AGENT_PERSISTENT_PARTITION,
	BrowserPaneHost,
	browserPartitions,
	pageUserAgent,
	pageViewPreferences,
	partitionOf,
} from './browser-pane.js'
import { bundledProgramsStatus, withPackedCuaDriver } from './bundled-programs.js'
import { bundledCliEntry } from './bundled-runtime.js'
import { createToolchain, toolchainLayout } from './bundled-toolchain.js'
import { ClipboardTextWriter } from './clipboard-text.js'
import { ComputerAllowedApps } from './computer-allowed-apps.js'
import { createGlowSurface } from './computer-glow-window.js'
import { ComputerGlow } from './computer-glow.js'
import { type ComputerRun, computerStopItems } from './computer-stop-menu.js'
import { ConfigSettings } from './config-settings.js'
import { buildContextMenuTemplate } from './context-menu.js'
import { voiceSourceToStart } from './control-bar-voice.js'
import { ControlBar } from './control-bar-window.js'
import {
	type DeniedList,
	bothDenied,
	deniedAppsIn,
	ownDeniedApps,
	projectDeniedApps,
} from './control-screen-denied.js'
import { ConversationMenus } from './conversation-menus.js'
import { ConversationPullRequests, PULL_REQUEST_TICK_MS } from './conversation-pull-requests.js'
import { CRASH_FOLDER, CRASH_LIMITS, CrashNotices, pruneCrashDumps } from './crash-capture.js'
import {
	DamagedFileError,
	DamagedFilesNotices,
	parseJsonShape,
	readStoredFile,
	savedStateSentence,
} from './damaged-files.js'
import { WrittenExports, previewExport, runExport } from './data-export.js'
import { rememberDerivedEnvironment } from './derived-environment.js'
import { DesktopSettingsStore } from './desktop-settings.js'
import {
	DesktopDiagnostics,
	errorWhere,
	observeDesktopIpc,
	observeRendererConsole,
	watchEventLoop,
} from './diagnostics.js'
import { ownDictationField } from './dictate-anywhere-field.js'
import { HoldKey } from './dictate-anywhere-hold.js'
import {
	type DictationHoldKey,
	type DictationSystem,
	createDictationHelper,
	dictates,
	holdKeyOf,
	watchDictationKey,
} from './dictate-anywhere-platform.js'
import { DictatePill } from './dictate-anywhere-window.js'
import { DictateAnywhere } from './dictate-anywhere.js'
import { type DictationTidy, tidyDictation } from './dictation-cleanup.js'
import { dockMenuItems } from './dock-menu.js'
import { printDocumentPages } from './document-print.js'
import { DocumentRuntimeKeeper, withDocumentRuntime } from './document-runtime.js'
import { createEngineDelivery, webFetch } from './engine-delivery.js'
import { type NetLike, netCall } from './engine-net.js'
import { EngineSwitcher } from './engine-switch.js'
import {
	engineUpdateCacheFile,
	quietRunner,
	realPathOf,
	registryBase,
	registryLatest,
	shimTextOf,
	versionRunner,
} from './engine-updates-system.js'
import { EngineUpdates } from './engine-updates.js'
import { existingFolders } from './existing-folders.js'
import { refusalAnswer } from './expected-close.js'
import { createOpenedExtensionFile, extensionFileFromArgv } from './extension-file-open.js'
import { closePageAfter } from './extension-page-close.js'
import { ExtensionUiService, registerExtensionScheme } from './extension-ui/electron.js'
import { externalSourceUrl } from './external-url.js'
import { tabsInFront } from './first-read.js'
import { FirstRunStore, firstRunShows } from './first-run.js'
import {
	FolderAccessTokens,
	canonicalFolder,
	canonicalFolderAsync,
	classifyBroadFolder,
	sameExistingFolder,
} from './folder-access.js'
import { FolderAccess } from './folder-access.js'
import { folderFingerprint } from './folder-fingerprint.js'
import { createFolderHooksReader, inspectFolderWithHooks } from './folder-hooks.js'
import { type FolderPickerKind, createFolderPicker } from './folder-picker.js'
import { FrontFirst, type HeardInput, isPress } from './front-first.js'
import { humanComputer } from './host-computer.js'
import { IDLE_UPDATE_SECONDS, IdleUpdate } from './idle-update.js'
import { ConversationsInView } from './in-view.js'
import {
	installerLogFile,
	installerRolledBack,
	macInstallerLogFile,
	readInstallerLogTail,
	removeInstallLeftovers,
} from './install-leftovers.js'
import { electronLinkPreviewNetwork } from './link-preview-electron.js'
import { createLinkPreviewService } from './link-preview.js'
import {
	LocalListeningService,
	LocalSpeechRecognizer,
	LocalVoiceActivityDetector,
} from './local-listening.js'
import { LocalSpeechRouting } from './local-speech-routing.js'
import { LocalSpeechService } from './local-speech.js'
import { applyLoginItem, loginItemAvailable, readLoginItem } from './login-item.js'
import { macHelperEnvironment } from './mac-helper-env.js'
import { ACCESSIBILITY_SETTINGS, MacHelperSetup } from './mac-helper-setup.js'
import { adoptMacPath } from './mac-path.js'
import { MacSystemShortcuts } from './mac-system-shortcuts.js'
import { openMainWindow, secondInstance } from './main-window-open.js'
import { installMediaPermissions } from './media-permissions.js'
import { MeteredWatch, windowsCostQuery } from './metered-network.js'
import { openMicrosoftSignInWindow } from './microsoft-sign-in-electron.js'
import { MiniWindow } from './mini-window.js'
import { ModelLibrary } from './model-library.js'
import { moveFiles, offerMoveToApplications } from './move-to-applications.js'
import { nativeFailureBody } from './native-failure.js'
import { withPackedNativeHelper } from './native-helper.js'
import {
	createNewProjectFolders,
	furtherProjectFolders,
	readNewProjectInput,
} from './new-project-folders.js'
import {
	MAC_NOTIFICATION_LIBRARY,
	macNotificationSettingsUrl,
	macNotificationsBlocked,
	windowsNotificationsBlocked,
} from './notification-permission.js'
import { NotificationSounds } from './notification-sound.js'
import { OpenIn, systemOpenInHost } from './open-in.js'
import { Operator } from './operator.js'
import { pickOverlayPreferences } from './page-pick.js'
import {
	type ComputerCliCommand,
	type ComputerCliLease,
	createComputerCli,
} from './pal-computer-cli.js'
import { ConsentStore } from './pal-computer-consent.js'
import {
	CONTINUE_SETUP_FLAG,
	continueSetupCommand,
	isEverydayLaunch,
	palComputerEnvironment,
	palComputerMayExist,
	palComputerSetupFolder,
	palComputerSetupSettings,
	restartPc,
} from './pal-computer-env.js'
import { IdleStopper } from './pal-computer-idle.js'
import { PalComputerSetupService } from './pal-computer-setup.js'
import { PalStreamProxy } from './pal-stream-proxy.js'
import { paneMenuItems } from './pane-menu.js'
import { pointerViewPreferences } from './pane-pointer.js'
import { PendingQueue, type PendingSettings, readQuickEntry } from './pending-entries.js'
import { PrWatch } from './pr-watch.js'
import { LegacyAccessMirror, ProjectAccess, mirrorToOlderFiles } from './project-access.js'
import { projectDraftOwner } from './project-draft-owner.js'
import {
	copyIntoProject,
	existingEntry,
	listProjectFiles,
	makeProjectFolder,
	projectStorage,
	renameProjectEntry,
	trashProjectEntry,
} from './project-files-store.js'
import { setFileSortLocale } from './project-files.js'
import { ProjectFolderStore } from './project-folders.js'
import { readProjectInstructions, saveProjectInstructions } from './project-instructions-file.js'
import { ProjectNameStore } from './project-names.js'
import { ProjectOriginStore, isNamzuFolder } from './project-origins.js'
import { ProjectPauseStore } from './project-pause.js'
import { ProjectPins } from './project-pins.js'
import {
	type ProjectRecord,
	ProjectRecords,
	RECORDS_FILE,
	activeDirectories,
	isFolderless,
	ownFolderOf,
	projectKindOf,
	readLegacyAccess,
	startFolderOf,
	workFolderOf,
} from './project-records.js'
import { ProjectRenameJournal, recoverProjectRename } from './project-rename-journal.js'
import { scanProjects } from './project-scan.js'
import { ProjectSettingsStore } from './project-settings-store.js'
import { ProjectUsageStore } from './project-usage.js'
import { ProjectWatch } from './project-watch.js'
import { type ProjectsFolder, resolveProjectsFolder } from './projects-folder.js'
import {
	QUICK_ENTRY_CANCEL,
	QUICK_ENTRY_CAPTURE,
	QUICK_ENTRY_MAX_HEIGHT,
	QUICK_ENTRY_SIZE,
	QUICK_ENTRY_SUBMIT,
	quickEntryUrl,
} from './quick-entry-page.js'
import { quitOnSignals } from './quit-signals.js'
import { RecordingHost } from './recording/host.js'
import { helperPath } from './recording/sources.js'
import { readRecordingStart } from './recording/start-options.js'
import { announceRecordingTheme } from './recording/windows.js'
import { recoveryCardPage, recoveryCardUrl } from './recovery-card.js'
import { selectRendererPage } from './renderer-page.js'
import {
	DESKTOP_APP_ACTIONS_CAPABILITY,
	DESKTOP_BROWSER_PANE_CAPABILITY,
	DESKTOP_BROWSER_PANE_NEW_TAB_CAPABILITY,
	DESKTOP_BROWSER_PANE_PERSON_TABS_CAPABILITY,
	DESKTOP_BROWSER_SIGN_IN_CAPABILITY,
	DESKTOP_COMPUTER_FRAME_JPEG_CAPABILITY,
	DESKTOP_MICROSOFT_SIGN_IN_CAPABILITY,
	DESKTOP_PROJECT_THREADS_CAPABILITY,
	DESKTOP_QUESTION_ASIDE_CAPABILITY,
	DESKTOP_RETRY_LIVE_INPUT_CAPABILITY,
	DESKTOP_SCHEDULE_CARD_CAPABILITY,
	DESKTOP_SECRET_PROMPT_CAPABILITY,
	DESKTOP_SHELL_TAB_CAPABILITY,
	DESKTOP_TASK_SUGGESTION_CAPABILITY,
	DESKTOP_TOOL_SERVERS_CAPABILITY,
	DESKTOP_WORKFLOWS_CAPABILITY,
	DESKTOP_WORKTREE_MOVE_CAPABILITY,
} from './required-extensions.js'
import { restartHolds } from './restart-holds.js'
import {
	RESTORE_ANSWER_MS,
	lookForGone,
	onScreenFirst,
	restoreProjects,
} from './restore-projects.js'
import type { RuntimeCommand } from './rpc-client.js'
import { RunningReplyGuard, type ShutdownWork, closeQuestion } from './running-reply-guard.js'
import {
	desktopCliPrefix,
	desktopRuntimeNodeArgs,
	desktopRuntimeNodeFlags,
} from './runtime-node-args.js'
import { readRuntimeVersions } from './runtime-versions.js'
import {
	SCHEDULE_LAUNCH_USAGE,
	parseScheduleLaunch,
	runScheduleDaemon,
	scheduleDaemonCommand,
} from './schedule-launcher.js'
import { PendingRunNotices, ScheduledRunNotices, groupNotices } from './scheduled-run-notices.js'
import { folderIn, sweepScratchFolders } from './scratch-cleanup.js'
import { remakeScratchWorkspace } from './scratch-workspace.js'
import { askForScreenRecording, createScreenPicture } from './screen-picture-host.js'
import { ScreenReplies } from './screen-replies.js'
import { showScreenReply } from './screen-reply-window.js'
import { createSessionEndFlush } from './session-end.js'
import { keepExtension, saveDialogFilters, saveImageCopy } from './session-output.js'
import { SettingsConfirmation } from './settings-confirmation.js'
import { ShortcutController, keptForComputerUse } from './shortcut-controller.js'
import { runShutdown } from './shutdown-sequence.js'
import { SidebarArrangementStore } from './sidebar-arrangement-store.js'
import { SidebarSnapshotStore } from './sidebar-snapshot-store.js'
import {
	ASK_END_OLD_FLAG,
	answeredSince,
	askAboutOldInstance,
	clearClosing,
	closingLastMs,
	closingUndecidedMs,
	closingWorkMs,
	findOwnAppProcesses,
	handleRefusedLaunch,
	instanceClosing,
	killProcess,
	noteClosing,
	noteSecondLaunchAnswered,
	startAgainAfterExit,
	waitForClosing,
} from './single-instance.js'
import { createSkillPathRegistry } from './skill-paths.js'
import { SleepGuard } from './sleep-guard.js'
import { createSmokeUpdateRequest } from './smoke-update-request.js'
import { SnapshotFileStore } from './snapshot-file-store.js'
import { SpellChecking } from './spell-check.js'
import { splitRoom } from './split-room.js'
import { squirrelUpdater } from './squirrel-updater.js'
import { nodeStateFs } from './state-store/node-fs.js'
import { StateStore } from './state-store/store.js'
import {
	applyWindowMode,
	captureWindowMode,
	readWindowMode,
	writeWindowMode,
} from './state-store/window-mode.js'
import { type StorageLayout, clearStorage, measureStorage } from './storage-usage.js'
import { installStreamRendererPolicy, withStreamRendererPort } from './stream-renderer-policy.js'
import { SupersededConversationSettingsError } from './superseded-settings.js'
import { microphoneSettingsAddress, systemMicrophone } from './system-microphone.js'
import { SystemNotices } from './system-notices.js'
import {
	HISTORY_BACK_MENU_ID,
	HISTORY_FORWARD_MENU_ID,
	SHOW_TABS_MENU_ID,
	closeWindowMenuItem,
	commandMenuKeys,
	showTabsMenuItem,
	tabMenuItems,
	unlessPageKey,
} from './tab-menu.js'
import { TerminalHostClient } from './terminal-client.js'
import { engineHost, findProgram, shellEnvironment } from './terminal-env.js'
import { type ShellTabReading, TerminalHub } from './terminal-hub.js'
import { TerminalTabStore } from './terminal-tab-store.js'
import { productTitle, testProfileName } from './test-profile.js'
import { ThreadMarkStore } from './thread-marks.js'
import { ThreadNewsStore } from './thread-news.js'
import { revealToolServerConfig, revealToolServerLog } from './tool-server-files.js'
import { TrayController } from './tray-controller.js'
import { trayRepresentations, trayTheme } from './tray-icons.js'
import { paintTestMark } from './tray-mark.js'
import { EngineTrustList } from './trust-list.js'
import { TrustedFolderStore, createFolderTrustGuard } from './trusted-folders.js'
import { unsentOfTab } from './unsent-tab.js'
import {
	clearUpdateAttempt,
	countSessions,
	judgeUpdateAttempt,
	readUpdateAttempt,
	snapshotStateFiles,
	sweepSurvivors,
	windowsEndListed,
	windowsKill,
	windowsSurvivorList,
	writeUpdateAttempt,
} from './update-attempt.js'
import {
	type ProgramsCheckAnswer,
	appCheckAnswer,
	updateCheckDialog,
} from './update-check-dialog.js'
import { BUILT_IN_FEED_BASE, feedBaseFromAppUpdate } from './update-feed.js'
import { recoverCutShortSwap, scheduleLeftoverSweep } from './update-gc.js'
import { startUpdater } from './update-handover.js'
import { realLayoutDeps } from './update-layout-real.js'
import { LayoutRuntime, isSelfCheck, selfCheckText } from './update-layout-runtime.js'
import { detectLayout, launcherPath } from './update-layout.js'
import { probeLock, updateLockPath, waitWhileUpdating } from './update-lock.js'
import { showUpdateNotice } from './update-notice-window.js'
import {
	type Holder,
	blockedMessage,
	canCloseCopies,
	clearHandoverNote,
	quiesceInstall,
	readBlockedNote,
	restartService,
	windowsProcessTable,
	writeHandoverNote,
} from './update-quiesce.js'
import { consumeUpdateResult } from './update-result.js'
import { watchNetwork } from './update-schedule.js'
import { runStage } from './update-stage.js'
import { clearInstalledPending } from './updater-cache.js'
import {
	type AutoUpdaterLike,
	UpdateController,
	bakedFeedDeclared,
	updateFailureClass,
	updateFailureDetail,
	updateFeedFromEnv,
} from './updater.js'
import { UserMcpServers } from './user-mcp-servers.js'
import { viewedTabs, windowsHoldingTab } from './viewed-conversations.js'
import { answerViewerRequest } from './viewer-scheme.js'
import { VoiceHistoryWindow } from './voice-history-window.js'
import { VoiceHistory } from './voice-history.js'
import { VoiceInputManager, VoiceSession } from './voice-input.js'
import { createWakeRecheck } from './wake.js'
import {
	WINDOW_CAPTION_FILL,
	resolveWindowAppearance,
	savedAppearanceSetting,
	scrimStrength,
	windowAppearanceSetting,
	windowCaptionColors,
	windowChrome,
	windowChromeOptions,
} from './window-chrome.js'
import { clickWindowMenuItem, windowMenuItem, windowMenuModel } from './window-menu.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'
import { WindowRecovery } from './window-recovery.js'
import { pickWindowTarget } from './window-target.js'
import { createPillSurface } from './working-pill-window.js'
import { WorkingPill } from './working-pill.js'
import {
	WorkspaceWindowRegistry,
	WorkspaceWindows,
	clampWorkspaceBounds,
} from './workspace-windows.js'
import { atomicWrite, atomicWriteLater } from './write-queue.js'

// The schedule service's task starts this executable with a launcher switch. It runs before the
// single-instance lock, a window, the tray or the updater: it starts the daemon hidden, waits and
// exits with its code. The app never starts when it is taken.
const scheduleLaunch = parseScheduleLaunch(process.argv)
if (scheduleLaunch.kind !== 'none') {
	if (scheduleLaunch.kind === 'invalid') app.exit(SCHEDULE_LAUNCH_USAGE)
	else {
		const cli =
			scheduleLaunch.cli ??
			bundledCliEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath })
		app.exit(
			cli
				? await runScheduleDaemon(
						scheduleDaemonCommand(process.execPath, cli, scheduleLaunch.home, process.env),
					)
				: SCHEDULE_LAUNCH_USAGE,
		)
	}
	// app.exit ends the process; nothing below may run meanwhile.
	await new Promise<never>(() => {})
}

// The updater's health check of a freshly unpacked version (`--self-check`): print the version and
// the engine protocol, then leave before the lock, a window or the engine. It never touches data.
if (isSelfCheck(process.argv)) {
	try {
		writeSync(1, selfCheckText(app.getVersion()))
	} finally {
		app.exit(0)
	}
	await new Promise<never>(() => {})
}

// One operator owns this profile's sessions and persistent view metadata.
// Additional native views are created only through the authenticated workspace API.
/**
 * Starts this app once this process has ended. It cannot be taken back, so it is called only where this
 * process surely ends.
 */
const startAfterExit = (args: string[]): void =>
	startAgainAfterExit(args, {
		platform: process.platform,
		userData: app.getPath('userData'),
		relaunch: (given) => app.relaunch({ args: given }),
		start: (given) =>
			spawn(process.execPath, given, { detached: true, stdio: 'ignore' })
				.on('error', () => undefined)
				.unref(),
	})
/** The same with the arguments this one was given. */
const startAgain = (...extra: string[]): void =>
	startAfterExit([...process.argv.slice(1).filter((arg) => arg !== ASK_END_OLD_FLAG), ...extra])
const sleepFor = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
// The launch a refused one hands its question to. It shows that question and nothing else, and does
// not take the lock unless the old instance is gone. The module stops here.
if (process.argv.includes(ASK_END_OLD_FLAG)) {
	await app.whenReady()
	await askAboutOldInstance({
		record: (event) => new DesktopDiagnostics(app.getPath('userData')).record(event),
		sleep: sleepFor,
		askEndOld: async () =>
			(
				await dialog.showMessageBox({
					type: 'question',
					buttons: [brandWords('End the old Namzu and start'), 'Cancel'],
					defaultId: 0,
					cancelId: 1,
					title: brandName(),
					message: brandWords('Namzu is already running but not responding.'),
					detail: brandWords(
						'Ending it closes the old Namzu process of this account so a new one can start. Unsaved typing in it is lost.',
					),
				})
			).response === 0,
		findOthers: () =>
			findOwnAppProcesses({
				platform: process.platform,
				execPath: process.execPath,
				ownPids: [process.pid, ...app.getAppMetrics().map(({ pid }) => pid)],
				userName:
					process.platform === 'win32'
						? `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`
						: (process.env.USER ?? ''),
				packaged: app.isPackaged,
			}),
		kill: (pid) => killProcess(pid, process.platform),
		takeLock: () => app.requestSingleInstanceLock(),
		startAgain,
		exit: (code) => app.exit(code),
	})
	await new Promise<never>(() => undefined)
}
// Started right after a quit: the old process ends first, and nothing is shown meanwhile.
const instanceIsClosing = () => instanceClosing(app.getPath('userData'))
const waitedForClosing = await waitForClosing({
	closing: instanceIsClosing,
	now: Date.now,
	sleep: sleepFor,
})
if (waitedForClosing !== undefined)
	new DesktopDiagnostics(app.getPath('userData')).record('second_launch_waited', {
		durationMs: waitedForClosing,
	})
const launchedAt = Date.now()
if (!app.requestSingleInstanceLock()) {
	// A second launch does nothing visible itself: the running instance answers, or another launch
	// goes on from here. The module stops here and never starts a second app.
	const refusedLog = new DesktopDiagnostics(app.getPath('userData'))
	await handleRefusedLaunch({
		record: (event) => refusedLog.record(event),
		now: Date.now,
		launchedAt,
		sleep: sleepFor,
		answered: (since) => answeredSince(app.getPath('userData'), since),
		closing: instanceIsClosing,
		takeLock: () => app.requestSingleInstanceLock(),
		startAgain: (what) => startAgain(...(what === 'question' ? [ASK_END_OLD_FLAG] : [])),
		exit: (code) => app.exit(code),
	})
	await new Promise<never>(() => undefined)
}
// Windows shows a notification only under the identity the installer registered for the app; without
// this, a toast is dropped or credited to the runtime instead of Namzu.
const APP_USER_MODEL_ID = 'ai.namzu.desktop'
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)
// Set before the first session, so every page, frame and worker reads the same identity.
app.userAgentFallback = pageUserAgent(app.userAgentFallback)

const here = dirname(fileURLToPath(import.meta.url))
// The scheme an extension's page is served from has to be known before the app is ready.
registerExtensionScheme([
	{
		scheme: VIEWER_SCHEME,
		privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
	},
])
let extensionUi: ExtensionUiService | undefined
// The Pal computer's engine and image are decided before anything reads the environment, so the
// runtime, the setup commands and the diagnostics all see the same ones.
const palComputerAdded = palComputerEnvironment({
	platform: process.platform,
	env: process.env,
	resourcesPath: process.resourcesPath,
	exists: existsSync,
})
Object.assign(process.env, palComputerAdded)
// What this app derived describes this version; an update must not hand it to the next one.
rememberDerivedEnvironment(palComputerAdded)
// A packaged Mac app carries the screen control helper built; the engines it starts use that one.
const macHelperAdded = macHelperEnvironment({
	platform: process.platform,
	env: process.env,
	resourcesPath: process.resourcesPath,
	isPackaged: app.isPackaged,
	exists: existsSync,
})
Object.assign(process.env, macHelperAdded)
rememberDerivedEnvironment(macHelperAdded)
const diagnostics = new DesktopDiagnostics(app.getPath('userData'))
// Native crash dumps stay on this computer, in the app's data folder; nothing is uploaded. What
// the last run left is looked at first, then pruned by age and size, then the reporter starts.
const crashDirectory = join(app.getPath('userData'), CRASH_FOLDER)
const crashNotices = new CrashNotices(crashDirectory)
try {
	mkdirSync(crashDirectory, { recursive: true })
	crashNotices.scan()
	pruneCrashDumps(crashDirectory, CRASH_LIMITS)
	app.setPath('crashDumps', crashDirectory)
	crashReporter.start({
		productName: 'Namzu',
		submitURL: '',
		uploadToServer: false,
		compress: true,
		extra: { version: app.getVersion() },
	})
} catch (error) {
	diagnostics.record('ipc_failed', { operation: 'crashCapture', error })
}
// A main process that could not run a timer for a quarter of a second froze the window: say so in the log.
// Set when the system says it is going to sleep, read by the next look at the loop.
let sleptSinceLook = false
watchEventLoop(diagnostics, {
	slept: () => {
		const slept = sleptSinceLook
		sleptSinceLook = false
		return slept
	},
})
// An instance on its own user-data folder is a test copy: its window title and tray tooltip say so.
const testProfile = testProfileName({
	argv: process.argv,
	userData: app.getPath('userData'),
	defaultUserData: join(app.getPath('appData'), app.getName()),
})
initBrand(namzuHome())
brandNativeDialogs(dialog)
const appTitle = productTitle(testProfile, brandName())
/** The names of this app's own windows for the computer-use guard: its program names and the brand's. */
const ownAppNames = (): string[] =>
	ownAppNamesWith([app.getName(), 'Namzu', basename(process.execPath), 'Electron'])
/** The first time each of these happens, with how long after the process started: the open and quit timeline. */
const timeline = new Set<string>()
function recordOnce(
	event: 'window_shown' | 'engine_ready' | 'conversations_listed' | 'quit_requested',
): void {
	if (timeline.has(event)) return
	timeline.add(event)
	diagnostics.record(event, { elapsedMs: Math.round(process.uptime() * 1000) })
	// A version started by the launcher is on trial until its window shows and its engine is ready.
	layoutRuntime?.onTimeline(event)
	if (event === 'conversations_listed') releaseFirstScreenWork()
}
/**
 * Work the first screen does not need (the engine feed check, the full check of the engine's files,
 * the idle watch of the Pal computer) waits for the conversation list, or for this long if it never
 * comes, so it does not compete with the first screen for the disk and the processor.
 */
const FIRST_SCREEN_FALLBACK_MS = 8_000
const afterFirstScreen: (() => void)[] = []
let firstScreenWorkReleased = false
function whenFirstScreenDone(run: () => void): void {
	if (firstScreenWorkReleased) run()
	else afterFirstScreen.push(run)
}
function releaseFirstScreenWork(): void {
	if (firstScreenWorkReleased) return
	firstScreenWorkReleased = true
	for (const run of afterFirstScreen.splice(0)) {
		try {
			run()
		} catch (error) {
			diagnostics.record('unhandled_error', { error })
		}
	}
}
/** What waits at a start until the conversation on screen is read, and what lets it go. */
const frontFirst = new FrontFirst()
app.on('web-contents-created', (_event, contents) => {
	if (!frontFirst.waiting) return
	const heard = (_event: unknown, input: HeardInput) => {
		if (isPress(input)) frontFirst.release()
	}
	contents.on('input-event', heard)
	contents.on('before-input-event', heard)
	void frontFirst.released.then(() => {
		contents.off('input-event', heard)
		contents.off('before-input-event', heard)
	})
})
diagnostics.record('started', {
	engine:
		process.env.NAMZU_PAL_COMPUTER_ENGINE === undefined
			? 'default-docker'
			: process.env.NAMZU_PAL_COMPUTER_ENGINE === 'wslc'
				? 'wslc'
				: process.env.NAMZU_PAL_COMPUTER_ENGINE === 'podman'
					? 'podman'
					: process.env.NAMZU_PAL_COMPUTER_ENGINE === 'docker'
						? 'docker'
						: 'invalid',
	platform:
		process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux'
			? process.platform
			: 'other',
})
process.on('uncaughtExceptionMonitor', (error) =>
	diagnostics.record('unhandled_error', { error, detail: errorWhere(error) }),
)
// With no handler of its own Electron opens a modal "A JavaScript error occurred in the main
// process" box and stops the main thread until someone closes it (a background update that throws
// would freeze every window, and on an unattended machine for good). The line above records it.
process.on('uncaughtException', () => {})
// A copy that ends without a word (a kill from outside, an exit that skips the quit path) leaves
// no trace otherwise; this line says that the process was still running its own code and which
// process it was, so the update smoke can tell an own exit from an outside kill.
process.on('exit', (code) =>
	diagnostics.record('process_exit', {
		detail: `pid ${process.pid} ppid ${process.ppid} code ${code} up ${Math.round(process.uptime() * 1000)}ms`,
	}),
)
let page = (() => {
	try {
		return selectRendererPage({
			isPackaged: app.isPackaged,
			productionPage: pathToFileURL(join(here, '../renderer/index.html')).href,
			developmentUrl: process.env.NAMZU_DESKTOP_DEV_URL,
		})
	} catch (error) {
		diagnostics.record('startup_failed', { error })
		throw error
	}
})()
const streamProxy = new PalStreamProxy(() =>
	diagnostics.record('computer_stream_failed', { severity: 'error' }),
)
const windows = new WorkspaceWindowRegistry<BrowserWindow>()
const projectWatches = new Map<string, ProjectWatch>()
/** Each window's Browser pane pages; see browser-pane.ts for how a page is kept apart from the app. */
const browserPanes = new Map<string, BrowserPaneHost>()
/**
 * The one door between the agent and the pages of the Browser pane's agent tabs (see
 * `agent-pane-relay.ts`). The engine's requests reach it through the host's connection to the engine.
 */
const paneWindows = new Map<string, BrowserWindow>()
export const agentPaneRelay = new AgentPaneRelay({
	shrinkImage,
	preferredHost: () => {
		const focused = BrowserWindow.getFocusedWindow()
		for (const [id, host] of browserPanes) if (paneWindows.get(id) === focused) return host
		return undefined
	},
})
// An end-to-end run (never a packaged app) may drive the agent's tabs through the relay directly, as the
// engine's connection does, so a flow can show the pane without a model that opens a browser.
if (!app.isPackaged && process.env.NAMZU_E2E_AGENT_PANE === '1')
	(globalThis as unknown as Record<string, unknown>).__namzuAgentPane = agentPaneRelay
/**
 * "Keep computer awake" for one conversation: a power-save blocker held while it is on. It is
 * released when the person turns it off, when the window that asked closes, and when the
 * conversation is removed, so it never outlives the session it was asked for.
 */
const awakeHolds = new Map<string, { blocker: number; windowId: string }>()
function releaseAwake(match: (sessionId: string, hold: { windowId: string }) => boolean): void {
	for (const [sessionId, hold] of [...awakeHolds]) {
		if (!match(sessionId, hold)) continue
		if (powerSaveBlocker.isStarted(hold.blocker)) powerSaveBlocker.stop(hold.blocker)
		awakeHolds.delete(sessionId)
	}
}
const workspaceFile = join(app.getPath('userData'), 'workspace-layout.json')
/** Saved files this start could not read and set aside; told to the person once, in the window. */
const damagedNotices = new DamagedFilesNotices()
function noteDamagedFile(kind: 'settings' | 'layout' | 'projects', movedAside: boolean): void {
	diagnostics.record('project_restore_failed', { reason: 'file-damaged', severity: 'warn' })
	damagedNotices.add(kind, movedAside)
}
const restoredWorkspace = readStoredFile({
	file: workspaceFile,
	parse: (text) => {
		const value = parseJsonShape(text, 'object')
		if (!parseWorkspaceLayout(value)) throw new DamagedFileError('not a window layout')
		return value
	},
	onDamaged: (movedAside) => noteDamagedFile('layout', movedAside),
	onUnreadable: (error) => diagnostics.record('project_restore_failed', { error }),
})
let savedWorkspaceContent: string | undefined
const workspace = new WorkspaceWindows(
	restoredWorkspace,
	randomUUID,
	() => {
		// A tab became active, or a window came or went: what is on screen may have changed.
		reconcileViewed()
		const currentIds = new Set(workspace.snapshot().windows.map((item) => item.id))
		for (const [id, window] of windows.entries())
			if (!window.isDestroyed() && currentIds.has(id))
				try {
					window.webContents.send('namzu:event', {
						kind: 'workspace',
						view: workspace.view(id),
					})
				} catch (error) {
					diagnostics.record('renderer_failed', { error })
				}
	},
	(layout) => {
		// Transient transfer preparation changes only the in-memory revision. The saved
		// source membership stays intact until the destination has acknowledged readiness.
		const content = JSON.stringify({
			version: layout.version,
			windows: layout.windows,
		})
		if (content === savedWorkspaceContent) return
		const temporary = temporaryPathFor(workspaceFile)
		writeFileSync(temporary, JSON.stringify(layout), {
			mode: 0o600,
		})
		renameResilientSync(temporary, workspaceFile, { cleanup: true })
		savedWorkspaceContent = content
	},
)
/** The scheme the renderer last reported; the recovery card, which has no renderer, wears it. */
let heardAppearance: WindowAppearance = 'dark'
let heardAppearanceSetting: WindowAppearanceSetting = 'dark'
function applyHeardAppearance(): void {
	const appearance = resolveWindowAppearance(
		heardAppearanceSetting,
		nativeTheme.shouldUseDarkColors,
	)
	if (appearance !== heardAppearance)
		for (const [, window] of windows.entries())
			if (!window.isDestroyed()) window.setBackgroundColor(WINDOW_CAPTION_FILL[appearance])
	heardAppearance = appearance
	if (process.platform !== 'win32' && process.platform !== 'linux') return
	for (const window of BrowserWindow.getAllWindows()) {
		if (window.isDestroyed()) continue
		// A small window with no caption buttons of its own (the recording chooser and pill) has no overlay
		// to repaint, and Electron throws for it; the main windows are the ones this is for.
		try {
			window.setTitleBarOverlay(windowCaptionColors(heardAppearance, windowScrims.get(window) ?? 0))
		} catch {
			// Nothing to repaint on this window.
		}
	}
}
const windowScrims = new WeakMap<BrowserWindow, number>()
/** What `viewedConversations` answered when a quit hid the windows. */
let viewedAtQuit: ReadonlySet<string> | undefined
/** The tabs a person can see now: the active tab of every shown, not minimised window. */
let operatorReady = false
/** Resolves once every saved chat is listed; some are added after the first window is up. */
let savedChatsListed: Promise<void> = Promise.resolve()
function viewedConversations(): ReadonlySet<string> {
	// The windows a quit hides were on the screen until then: what ends with the app was seen.
	if (viewedAtQuit) return viewedAtQuit
	const open = new Map(windows.entries())
	return viewedTabs(workspace.snapshot(), (windowId) => {
		const window = open.get(windowId)
		return Boolean(window && !window.isDestroyed() && window.isVisible() && !window.isMinimized())
	})
}
function reconcileViewed(): void {
	try {
		// `operator` is created after the workspace; a change before then has nothing to clear.
		if (operatorReady) operator.reconcileViewedConversations()
		// A tab chosen in the window the person is in is seen by them.
		if (operatorReady && lookingAtApp()) miniMemory.seen(viewedConversations())
	} catch (error) {
		diagnostics.record('ipc_failed', { operation: 'conversationUnread', error })
	}
}
const transferTimers = new Map<string, ReturnType<typeof setTimeout>>()
const closeTimers = new Map<string, ReturnType<typeof setTimeout>>()
const allowNativeClose = new Set<string>()
/** Windows cleared to close, and whether what was asked was the question of a quit. */
const closeCleared = new Map<string, boolean>()
const closeAsking = new Set<string>()
/** The last window, once its close was cleared as the quit it is. */
let lastWindowCleared: string | undefined
const localSpeech = new LocalSpeechService({
	directory: join(app.getPath('userData'), 'local-speech'),
	// Chromium uses the native trust store and proxy policy; never disable TLS verification.
	fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
	systemLanguages: () => app.whenReady().then(() => app.getPreferredSystemLanguages()),
})
/** The window is open, writable, not closing, and (when named) owns the conversation. */
function assertWindowOwner(windowId: string, sessionId?: string): void {
	const window = windows.entries().find(([id]) => id === windowId)?.[1]
	if (!window || window.isDestroyed())
		throw new ExpectedHostAnswer('This speech window has closed.')
	workspace.assertWindowWritable(windowId)
	if (workspace.view(windowId).closingWindow)
		throw new ExpectedHostAnswer('This speech window is closing.')
	if (sessionId !== undefined) workspace.assertOwner(windowId, sessionId)
}
/** A dictation only writes into a box, and a box with no conversation yet belongs to its pane. */
function assertVoiceOwner(windowId: string, owner: string, way: VoiceInputWay): void {
	const box = way === 'dictate' ? projectDraftOwner(owner) : null
	if (box?.workspace?.windowId === windowId) {
		assertWindowOwner(windowId)
		workspace.assertProjectDraft(windowId, box.workspace.groupId, true)
	} else assertWindowOwner(windowId, owner)
}
const localSpeechRouting = new LocalSpeechRouting(localSpeech, {
	assertOwner: assertWindowOwner,
	deliver: (windowId, event) => {
		const window = windows.entries().find(([id]) => id === windowId)?.[1]
		if (window && !window.isDestroyed()) window.webContents.send('namzu:local-speech-event', event)
	},
})
let observedSpeechFailure: string | undefined
function observeSpeechFailure(message: string | undefined, operation: string): void {
	// Compare private fixed failure messages for deduplication; never write their text or audio.
	if (message && observedSpeechFailure !== message)
		diagnostics.record('local_speech_failed', { operation })
	observedSpeechFailure = message
}
localSpeech.subscribe((event) => {
	if (event.type === 'state') {
		observeSpeechFailure(
			event.state.error,
			event.state.installation === 'failed' ? 'localSpeechInstall' : 'localSpeechState',
		)
		for (const [, window] of windows.entries())
			if (!window.isDestroyed()) window.webContents.send('namzu:local-speech-event', event)
	} else {
		if (event.type === 'error') observeSpeechFailure(event.message, 'localSpeechSpeak')
		localSpeechRouting.event(event)
	}
})
const localListening = new LocalListeningService({
	directory: join(app.getPath('userData'), 'local-listening'),
	// Chromium uses the native trust store and proxy policy; never disable TLS verification.
	fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
	systemLanguages: () => app.whenReady().then(() => app.getPreferredSystemLanguages()),
})
let observedListeningFailure: string | undefined
function observeListeningFailure(message: string | undefined, operation: string): void {
	// Compare private fixed failure messages for deduplication; never write their text or audio.
	if (message && observedListeningFailure !== message)
		diagnostics.record('local_listening_failed', { operation })
	observedListeningFailure = message
}
/** Whether the listening model is downloaded, as last heard; unknown until it has said. */
let listeningInstallation: LocalListeningState['installation'] | undefined
function noteListeningInstallation(installation: LocalListeningState['installation']): void {
	if (listeningInstallation === installation) return
	listeningInstallation = installation
	// The bar offers the two voices again where the remembered one cannot start.
	working.bar?.refresh()
}
/** What the system says of the app and the microphone, asking the person where it has not. */
const askMicrophone = () => systemMicrophone(process.platform, systemPreferences)
async function openMicrophoneSettings(): Promise<void> {
	const address = microphoneSettingsAddress(process.platform)
	if (address) await shell.openExternal(address)
}
function discardAbortedWindows(): void {
	const current = new Set(workspace.snapshot().windows.map((item) => item.id))
	for (const [id, window] of windows.entries())
		if (!current.has(id)) {
			localSpeechRouting.cancelWindow(id)
			voiceInput.stopWindow(id)
			windows.remove(id)
			if (!window.isDestroyed()) window.destroy()
		}
	for (const [id, timer] of transferTimers)
		if (!workspace.hasTransfer(id)) {
			clearTimeout(timer)
			transferTimers.delete(id)
		}
}
/** The window's tabs move to another window, then it closes; the last one on Windows and Linux ends the app. */
function finishWindowClose(id: string, window: BrowserWindow): void {
	const pending = new Set(workspace.pendingNativeWindows())
	const target = windows
		.entries()
		.find(
			([otherId, candidate]) => otherId !== id && !pending.has(otherId) && !candidate.isDestroyed(),
		)
	if (target || staysRunningWithoutWindows()) {
		// The app stays, so nothing agreed to for a quit still stands.
		replyGuard.takeBack()
		workspace.closeWindow(id, target?.[0])
		discardAbortedWindows()
		// A window the layout no longer has was destroyed just now: there is nothing left to close.
		if (window.isDestroyed()) return
		allowNativeClose.add(id)
		window.close()
	} else {
		if (lastWindowCleared === id) quitCleared = true
		app.quit()
	}
}
function watchTransfer(id: string): void {
	if (transferTimers.has(id)) return
	// This is a recovery deadline for an unresponsive renderer, not a test timing assertion.
	const timer = setTimeout(() => {
		transferTimers.delete(id)
		if (!workspace.hasTransfer(id)) return
		workspace.rollback(id)
		discardAbortedWindows()
		diagnostics.record('ipc_failed', {
			operation: 'workspaceAction',
			error: new Error('Workspace transfer was not acknowledged.'),
		})
	}, 30_000)
	timer.unref()
	transferTimers.set(id, timer)
}
// A `.nzx` the system opens with this app (a double-click, "Open with", or a path in the arguments) is
// held until the Extensions page takes it, so the person sees the same add dialog as for a picked file.
const openedExtensionFile = createOpenedExtensionFile()
function noteOpenedExtensionFile(path: string | undefined): void {
	if (!path || !openedExtensionFile.offer(path)) return
	const target = showMainWindow()
	// A window that is still opening asks for the file once its page is up (extensionsHasOpenedFile).
	if (target && !target.isDestroyed() && !target.webContents.isLoading())
		target.webContents.send('namzu:event', { kind: 'extension-file-opened' } satisfies DesktopEvent)
}
// macOS hands a file to a running or starting app through this event, never through the arguments.
app.on('open-file', (event, path) => {
	event.preventDefault()
	noteOpenedExtensionFile(path)
})
// The first launch of Windows and Linux carries the file in the arguments.
const launchExtensionFile = extensionFileFromArgv(process.argv.slice(1))
if (launchExtensionFile) openedExtensionFile.offer(launchExtensionFile)
app.on('second-instance', (_event, argv, workingDirectory) => {
	// A restart for an update brings the window by itself.
	if (quitting && updates.state.status === 'installing') {
		noteSecondLaunchAnswered(app.getPath('userData'))
		return
	}
	// While quitting there is no window to show: that launch waits for this process to end and opens
	// its own, with what it was given.
	if (quitting || stopped) return
	// A quit that may still be declined: it asks again in a moment.
	if (quitUndecided()) {
		noteClosing(app.getPath('userData'), closingUndecidedMs)
		return
	}
	// Tell the refused launch someone is home.
	noteSecondLaunchAnswered(app.getPath('userData'))
	secondInstance(
		argv,
		CONTINUE_SETUP_FLAG,
		() => void palComputerSetup.continueAfterRestart(),
		showMainWindow,
		(args) => noteOpenedExtensionFile(extensionFileFromArgv(args.slice(1), workingDirectory)),
	)
})
const SAFE_START_FLAG = '--safe-start'
const safeStart = process.argv.includes(SAFE_START_FLAG)
const normalLaunchArgs = process.argv.slice(1).filter((arg) => arg !== SAFE_START_FLAG)
let safeStartNoticePending = safeStart
const cliEntry =
	process.env.NAMZU_DESKTOP_CLI ??
	bundledCliEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath })
/** Set when this process runs from an app-<version> folder of a versioned install (update-layout.ts): updates go through the launcher. */
const versionedInstall =
	app.isPackaged && process.platform === 'win32'
		? detectLayout(process.execPath, process.platform, { exists: existsSync })
		: undefined
// Finder gives an app no more than the system's folders; the person's are kept from the last start.
const macPath =
	app.isPackaged && process.platform === 'darwin'
		? adoptMacPath({
				env: process.env,
				gitGuard: toolchainLayout(process.resourcesPath).gitGuard,
				file: join(app.getPath('userData'), 'login-path.txt'),
			})
		: undefined
// The app's own Node, npm and (on Windows) Git for what the engine starts when the machine has none.
// `settingsStore` is made further down; the closures run only at `toolchain.prepare`, right after it,
// and when an engine starts.
const toolchain = createToolchain({
	platform: process.platform,
	resourcesPath: process.resourcesPath,
	isPackaged: app.isPackaged,
	alwaysBundledNode: () => settingsStore.get().alwaysUseBundledNode,
})
const hostCommand = cliEntry
	? {
			program: process.execPath,
			args: desktopRuntimeNodeArgs(cliEntry),
			env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
		}
	: process.platform === 'win32'
		? {
				program: process.env.ComSpec ?? 'cmd.exe',
				args: ['/d', '/s', '/c', 'namzu acp --desktop'],
			}
		: { program: 'namzu', args: ['acp', '--desktop'] }
const kernelFirstCheck = Number(process.env.NAMZU_KERNEL_FIRST_CHECK_MS)
/**
 * Keeps the engine the app runs current and chooses it at every start. Undefined when this build has
 * no signing key (the repository has none): then the app asks nothing and behaves as it always did.
 */
const engineDelivery = createEngineDelivery({
	isPackaged: app.isPackaged,
	resourcesPath: process.resourcesPath,
	userData: app.getPath('userData'),
	env: process.env,
	platform: process.platform,
	arch: process.arch,
	execPath: process.execPath,
	clientVersion: app.getVersion(),
	// The platform adds the language of the app to a request; the feed is told none.
	fetch: webFetch(netCall(net as unknown as NetLike, { 'Accept-Language': '*' })),
	clock: {
		now: () => Date.now(),
		after: (ms, run) => {
			const timer = setTimeout(run, ms)
			timer.unref()
			return () => clearTimeout(timer)
		},
		every: (ms, run) => {
			const timer = setInterval(run, ms)
			timer.unref()
			return () => clearInterval(timer)
		},
	},
	enabled: () => settingsStore.get().keepEngineUpToDate && !downloadsPaused(),
	onResolve: (info) =>
		diagnostics.record('engine_resolve', {
			durationMs: info.ms,
			checkMode: info.mode,
			engineSource: info.source,
			...(info.files !== undefined ? { files: info.files } : {}),
			...(info.ok !== undefined ? { passed: info.ok } : {}),
		}),
	onBackgroundFailure: () => {
		// The engine was given up, and the one that is running read the changed file: stop it where no
		// reply is under way, so the next start of each project is the built-in engine.
		void operator.restartIdleProjects().catch((error: unknown) => {
			diagnostics.record('ipc_failed', { operation: 'restartIdleProjects', error })
		})
		// The settings page shows it went back. Say so once, in words.
		try {
			if (Notification.isSupported())
				new Notification({
					title: brandName(),
					body: brandWords(
						'A file of the engine Namzu downloaded has changed, so it will not be used. Namzu is going back to the built-in engine; a conversation that is answering keeps its run until you restart Namzu.',
					),
				}).show()
		} catch {
			// A notice that cannot be shown does not undo the give-up.
		}
	},
	nodeFlags: () => desktopRuntimeNodeFlags(),
	publish: (view) => {
		sendToWindow(undefined, 'namzu:engine-delivery', view)
		// The command line row names what runs, so it is drawn again when that changes.
		engineUpdates.refresh()
		// A newer engine may have just been installed, or the hosts have just changed.
		void engineSwitcher?.consider().catch(() => undefined)
	},
	...(!app.isPackaged &&
	Number.isFinite(kernelFirstCheck) &&
	kernelFirstCheck >= 0 &&
	kernelFirstCheck <= 30_000
		? { firstCheckDelayMs: kernelFirstCheck }
		: {}),
})
// The host is told which app it serves; the number is the app's own, read at run time.
const command: RuntimeCommand = {
	...hostCommand,
	transformEnv: async (env) =>
		withDocumentRuntime(
			withPackedCuaDriver(
				withPackedNativeHelper(
					await toolchain.env(macPath ? { ...env, PATH: process.env.PATH } : env),
					process.resourcesPath,
				),
				process.resourcesPath,
			),
			process.resourcesPath,
			process.platform,
			process.arch,
			join(app.getPath('userData'), 'python-env'),
		),
	...(macPath ? { ready: macPath.ready } : {}),
	// Where the engine can read the app's own preferences, for the settings tools. Read only: a
	// change is asked of the app by notification.
	extraEnv: {
		NAMZU_DESKTOP_SETTINGS_FILE: join(app.getPath('userData'), 'desktop-settings.json'),
		NAMZU_DESKTOP_SAFE_START: safeStart ? '1' : '0',
	},
	clientVersion: app.getVersion(),
	// Told to each engine as it starts: it may ask for a tab of the Browser pane to work in.
	capabilities: () => [
		...(offersAgentPane({
			setting: settingsStore.get().agentBrowser,
			windows: browserPanes.size,
			display: hasDisplay(process.platform, process.env),
		})
			? [
					DESKTOP_BROWSER_PANE_CAPABILITY,
					DESKTOP_BROWSER_PANE_NEW_TAB_CAPABILITY,
					DESKTOP_BROWSER_PANE_PERSON_TABS_CAPABILITY,
				]
			: []),
		// This app draws the card for a job the model proposes.
		DESKTOP_SCHEDULE_CARD_CAPABILITY,
		// This app draws a workflow's review, run card, task row and end line.
		DESKTOP_WORKFLOWS_CAPABILITY,
		// This app counts working threads and takes their results, so a thread outlives a reply.
		DESKTOP_PROJECT_THREADS_CAPABILITY,
		// This app keeps a message written during a retried reply that never read it.
		DESKTOP_RETRY_LIVE_INPUT_CAPABILITY,
		// This app owns the window Microsoft's sign-in ends in.
		DESKTOP_MICROSOFT_SIGN_IN_CAPABILITY,
		// This app shows a sign-in that comes back from the browser by itself.
		DESKTOP_BROWSER_SIGN_IN_CAPABILITY,
		// This app draws a JPEG computer frame.
		DESKTOP_COMPUTER_FRAME_JPEG_CAPABILITY,
		// This app names the tool servers a conversation is working without.
		DESKTOP_TOOL_SERVERS_CAPABILITY,
		// This app can show the screen of a shell tab the person has open.
		DESKTOP_SHELL_TAB_CAPABILITY,
		// This app makes the move into a worktree that the model asks for.
		DESKTOP_WORKTREE_MOVE_CAPABILITY,
		// This app keeps a question that does not stop the work above the message box.
		DESKTOP_QUESTION_ASIDE_CAPABILITY,
		// This app offers a task the reply noticed, and starts it in a conversation of its own.
		DESKTOP_TASK_SUGGESTION_CAPABILITY,
		// This app renames, pins and archives conversations and opens panes when a reply asks.
		DESKTOP_APP_ACTIONS_CAPABILITY,
		// This app has a hidden box for the password a running command asks for.
		DESKTOP_SECRET_PROMPT_CAPABILITY,
		...(process.platform === 'darwin' ? [COMPUTER_ICON_PREVIEW] : []),
		PLAN_APPROVAL_CAPABILITY,
	],
	...(engineDelivery ? { launcher: engineDelivery.launcher() } : {}),
}
const palComputerSettings = palComputerSetupSettings(
	process.platform,
	process.env,
	isEverydayLaunch(app.isPackaged, process.argv),
)
// How to run the same CLI as the runtime as its own short process: `computer status | setup |
// stop idle`, and the folder trust dialog's `hooks --cwd <folder> --json`.
const cliCommand: ComputerCliCommand | (() => Promise<ComputerCliLease>) = engineDelivery
	? async () => {
			const lease = await engineDelivery.lease()
			return {
				program: process.execPath,
				prefix: desktopCliPrefix(lease.entry),
				env: await toolchain.env({ ...process.env, ELECTRON_RUN_AS_NODE: '1' }),
				release: lease.release,
			}
		}
	: cliEntry
		? async () => ({
				program: process.execPath,
				prefix: desktopCliPrefix(cliEntry),
				env: await toolchain.env({ ...process.env, ELECTRON_RUN_AS_NODE: '1' }),
			})
		: process.platform === 'win32'
			? {
					program: process.env.ComSpec ?? 'cmd.exe',
					prefix: ['/d', '/s', '/c', 'namzu'],
					env: process.env,
				}
			: { program: 'namzu', prefix: [], env: process.env }
const computerCli = createComputerCli(cliCommand)
const folderHooks = createFolderHooksReader(cliCommand)
const palComputerConsent = new ConsentStore(
	join(app.getPath('userData'), 'pal-computer-setup.json'),
)
const palComputerSetup = new PalComputerSetupService({
	enabled: palComputerSettings.enabled,
	cli: computerCli,
	consent: palComputerConsent,
	// A sign-in entry names the launcher in a versioned install: the program of one version
	// folder is gone after two updates.
	resumeCommand: continueSetupCommand(
		versionedInstall ? launcherPath(versionedInstall.root) : process.execPath,
	),
	now: () => Date.now(),
	publish: (state) => sendToWindow(undefined, 'namzu:pal-computer-setup', state),
})
const palComputerIdle = new IdleStopper({
	delayMs: palComputerSettings.idleMs,
	stop: (timeoutMs) => palComputerSetup.stopIdle(timeoutMs),
	busy: () => palComputerSetup.isRunning(),
	mayExist: () =>
		palComputerMayExist({
			setupFolder: palComputerSetupFolder(process.platform, process.env, app.getPath('home')),
			palsFolder: join(namzuHome(), 'pals'),
			exists: existsSync,
			names: (path) => readdirSync(path),
		}),
	schedule: (ms, run) => {
		const timer = setTimeout(run, ms)
		timer.unref()
		return () => clearTimeout(timer)
	},
})
// Built before the operator that reports to it; `enabled` reads the settings store only when called.
/** What waits on the person, by kind, as the operator last reported it. */
let waitingByKind: { permission: string[]; question: string[] } = { permission: [], question: [] }
/** Conversations of scheduled runs waiting for an answer, as the schedule was last read. */
let waitingRuns: string[] = []
function noteWaitingRuns(jobs: readonly ScheduleJobSummaryAnswer[] | null): void {
	if (!jobs) return
	const next = jobs.flatMap((job) =>
		waitsForAnswer(job) && job.activeRun?.sessionId ? [job.activeRun.sessionId] : [],
	)
	if (next.join(' ') === waitingRuns.join(' ')) return
	waitingRuns = next
	menus.changed?.()
	attention.update(countedForAttention())
}
/** The conversations the icon counts: a kind set to Off adds none; Badge only and Banner both do. */
function countedForAttention(): string[] {
	const settings = settingsStore.get()
	const ids = new Set<string>()
	if (settings.notifyPermission !== 'off')
		for (const id of [...waitingByKind.permission, ...waitingRuns]) ids.add(id)
	if (settings.notifyQuestion !== 'off') for (const id of waitingByKind.question) ids.add(id)
	return [...ids]
}
/** The window the latest check by hand was asked from, and the wake for a wait on it. */
let updateAsker: BrowserWindow | undefined
let wakeUpdateAsker: (() => void) | undefined
/** What each window says it has on screen, and whether the person is looking at that window. */
const conversationsShown = new ConversationsInView()
function conversationInView(id: string): boolean {
	return windows
		.entries()
		.some(
			([windowId, window]) =>
				!window.isDestroyed() && window.isFocused() && conversationsShown.shows(windowId, id),
		)
}
const attention = new AttentionSignals({
	inView: conversationInView,
	platform: process.platform,
	windows: () => windows.entries().map(([, window]) => window),
	setBadgeCount: (count) => {
		app.setBadgeCount(count)
	},
	bounceDock: () => app.dock?.bounce('informational'),
	cancelDockBounce: (id) => app.dock?.cancelBounce(id),
	overlayImage: (count) =>
		nativeImage.createFromBitmap(overlayBitmap(count).data, {
			width: OVERLAY_SIZE,
			height: OVERLAY_SIZE,
		}),
	enabled: () => settingsStore.get().attentionSignals,
})
// Brought forward once when something needs the main window and an application covers it.
const bringBack = new BringBack(() =>
	windows.entries().map(([, window]) => ({
		isDestroyed: () => window.isDestroyed(),
		isFocused: () => window.isFocused(),
		isMinimized: () => window.isMinimized(),
		isVisible: () => window.isVisible(),
		// Windows keeps another application's window on top of a background one: a request to move
		// up is dropped. A window made topmost and let go again lands above the ordinary windows
		// without taking focus, which is the one way a background program may show itself.
		moveTop: () => {
			if (process.platform === 'win32' && !window.isAlwaysOnTop()) {
				window.setAlwaysOnTop(true)
				window.setAlwaysOnTop(false)
			} else window.moveTop()
		},
		flashFrame: (flash: boolean) => window.flashFrame(flash),
	})),
)
// The pill is made when operator exists; events that arrive before then have nothing to show.
/** The small window of conversations that need the person, made once the app's pages can load. */
let miniWindow: MiniWindow | undefined
const miniMemory = new MiniMemory()
/** Whether a window of the app is the one the person is in. */
function lookingAtApp(): boolean {
	const front = BrowserWindow.getFocusedWindow()
	return windows.entries().some(([, window]) => window === front)
}
/** The Pals a waiting message may name. Read beside the list, so no card waits for them. */
const miniPals: { asked?: string; at: number; names: [string, string][]; running: string[] } = {
	at: 0,
	names: [],
	running: [],
}
/** How old an answer about a Pal may be while its message still waits. */
const MINI_PALS_STALE_MS = 5_000
async function readMiniPals(asked: string): Promise<void> {
	if (miniPals.asked === asked && Date.now() - miniPals.at < MINI_PALS_STALE_MS) return
	miniPals.asked = asked
	miniPals.at = Date.now()
	const pals = await operator.listPals().catch(() => [])
	const running = await Promise.all(
		pals.map(async (pal) => {
			const start = await operator.palInboxStart(pal.id).catch(() => undefined)
			return start?.state === 'reading' ? [pal.name] : []
		}),
	)
	const names = pals.map((pal): [string, string] => [pal.id, pal.name])
	if (
		JSON.stringify([names, running.flat()]) === JSON.stringify([miniPals.names, miniPals.running])
	)
		return
	miniPals.names = names
	miniPals.running = running.flat()
	miniWindow?.changed()
}
// Back in the app: what finished meanwhile is no longer news.
app.on('browser-window-focus', () => {
	if (lookingAtApp()) miniMemory.seen(viewedConversations())
	miniWindow?.changed()
})
const working: {
	pill?: WorkingPill
	replies?: ScreenReplies
	bar?: ControlBar
	history?: { store: VoiceHistory; window: VoiceHistoryWindow }
} = {}
/**
 * A notification, or a row of the tray or Dock menu, was clicked: bring a window forward and show
 * that conversation or task. With no window up, one is opened and asks for it.
 */
function showConversationFromNotice(sessionId: string, task?: string, folder?: string): void {
	frontFirst.release()
	// A choice still waiting means a window is starting: the later one takes its place there. So does
	// one whose page is still loading, which would miss the event.
	if (
		pendingEntries.choiceWaits() ||
		!windows.entries().some(([id, window]) => !window.isDestroyed() && pendingEntries.hears(id))
	) {
		if (sessionId || task) pendingEntries.addConversation(sessionId, Date.now(), task, folder)
		deliverPending()
		return
	}
	const open = new Map(windows.entries())
	// A click normally arrives with no window focused, so prefer a window that already has the
	// conversation as a tab, then the focused one, then any.
	const holder = (sessionId ? windowsHoldingTab(workspace.snapshot(), sessionId) : [])
		.map((windowId) => open.get(windowId))
		.find((window) => window && !window.isDestroyed())
	// Only a window of the app: the mini window or Quick Entry may be the focused one.
	const focused = BrowserWindow.getFocusedWindow()
	const target =
		holder ??
		[...open.values()].find((window) => window === focused) ??
		windows
			.entries()
			.map(([, window]) => window)
			.find((window) => !window.isDestroyed())
	if (!target || target.isDestroyed()) return
	if (target.isMinimized()) target.restore()
	target.show()
	target.focus()
	// News with no conversation opens its scheduled task, or only brings a window forward.
	if (!sessionId && !task) return
	const windowId = windows.entries().find(([, window]) => window === target)?.[0]
	if (windowId && pendingEntries.keepChoiceFor(windowId, sessionId, Date.now(), task, folder))
		return
	try {
		target.webContents.send(
			'namzu:event',
			sessionId
				? {
						kind: 'show-conversation',
						sessionId,
						...(task ? { task } : {}),
						...(folder ? { folder } : {}),
					}
				: { kind: 'show-scheduled-task', name: task },
		)
	} catch (error) {
		diagnostics.record('renderer_failed', { error })
	}
}
// An end-to-end run (never a packaged app) records each notification instead of showing it, so a
// test can read what would have been shown and click it without a notification service.
const noticeHook = !app.isPackaged && process.env.NAMZU_E2E_NOTICES === '1'
const noticeLog: {
	title: string
	body: string
	silent: boolean
	actions?: string[]
	sound?: string
}[] = []
/** The sound files an end-to-end run would have played. */
const soundLog: string[] = []
const notificationSounds = new NotificationSounds({
	platform: process.platform,
	folder: join(app.getPath('userData'), 'notification-sounds'),
	blocked: async () =>
		process.platform === 'win32' && (await windowsNotificationsBlocked(APP_USER_MODEL_ID)),
	// A test run records what it would play, and writes nothing into the person's Sounds.
	...(noticeHook
		? { launch: (_file: string, args: string[]) => void soundLog.push(args.at(-1) ?? '') }
		: { librarySounds: join(app.getPath('home'), 'Library', 'Sounds') }),
})
const noticeClicks: (() => void)[] = []
const noticeActions: (((index: number, left: boolean) => void) | undefined)[] = []
/** The recorded notifications that were taken back, by their place in the log. */
const noticeClosed: number[] = []
if (noticeHook) {
	const hooks = globalThis as unknown as Record<string, unknown>
	hooks.__namzuNotices = noticeLog
	hooks.__namzuNoticeClick = (index: number) => noticeClicks[index]?.()
	hooks.__namzuNoticeAction = (index: number, action: number, left = false) =>
		noticeActions[index]?.(action, left)
	hooks.__namzuNoticesClosed = noticeClosed
	hooks.__namzuSounds = soundLog
}
// Built before the operator that reports to it; every callback reads its state only when called.
const notices = new SystemNotices({
	// The windows of an app that is quitting are hidden, so each thing that ends would be told.
	supported: () => !quitting && (noticeHook || Notification.isSupported()),
	windowFocused: () =>
		windows.entries().some(([, window]) => !window.isDestroyed() && window.isFocused()),
	inView: conversationInView,
	// A computer that cannot say counts as locked: the reply's words stay off the screen.
	locked: () => !['active', 'idle'].includes(powerMonitor.getSystemIdleState(1)),
	show: (payload, onClick, onAction) => {
		const chosen = settingsStore.get().notificationSound
		const heard = payload.silent ? undefined : notificationSounds.forNotice(chosen)
		if (noticeHook) {
			const index =
				noticeLog.push({
					...payload,
					...(heard?.options.sound ? { sound: heard.options.sound } : {}),
				}) - 1
			heard?.after()
			noticeClicks.push(onClick)
			noticeActions.push(onAction)
			return { close: () => void noticeClosed.push(index) }
		}
		const { actions, ...shown } = payload
		const notice = new Notification({
			...shown,
			...heard?.options,
			// Only the fixed fallback is the product's name; a project's name and a reply's preview are the person's words.
			title: payload.title === 'Namzu' ? brandName() : payload.title,
			// Where the system draws no buttons, a click still opens the conversation.
			...(actions ? { actions: actions.map((text) => ({ type: 'button' as const, text })) } : {}),
		})
		notice.on('click', onClick)
		// Timed out or put away: a yes pressed later, from the notification list, opens the card.
		let left = false
		let dismissed = false
		if (onAction) {
			notice.on('action', (event) => onAction(event.actionIndex, left || dismissed))
		}
		notice.on('close', (event) => {
			if (event.reason === 'timedOut') left = true
			// macOS gives no reason: there a close the app did not ask for is the person's.
			if (event.reason === 'userCanceled' || (!event.reason && process.platform === 'darwin'))
				dismissed = true
		})
		notice.show()
		heard?.after()
		return { close: () => notice.close(), dismissed: () => dismissed }
	},
	requests: (id): PermissionView[] => operator.noticeRequests(id),
	answer: (id, requestId, outcome): void => {
		try {
			operator.respondPermission(id, requestId, { outcome })
		} catch (error) {
			// Already answered or taken back: nothing to do. Anything else is shown on the card.
			if (error instanceof ExpectedHostAnswer) return
			diagnostics.record('ipc_failed', { operation: 'notice.answer', error })
			showConversationFromNotice(id)
		}
	},
	// A run of the agent's, or a Computer Use bar session that may click for the person.
	computerInUse: () => computerRuns.length > 0 || working.bar?.holdsScreen() === true,
	folder: (id): string | undefined => operator.folderOf(id),
	appName: () => brandName(),
	now: () => Date.now(),
	// A run that records instead of showing cannot wait half a minute for a turn to count as long,
	// nor three seconds for events to fold.
	...(noticeHook ? { finishedAfterMs: () => 1, foldMs: () => 50 } : {}),
	...(noticeHook
		? {}
		: { finishedAfterMs: () => settingsStore.get().notifyLongReplySeconds * 1000 }),
	schedule: (ms, run) => {
		const timer = setTimeout(run, ms)
		timer.unref()
		return () => clearTimeout(timer)
	},
	settings: () => {
		const settings = settingsStore.get()
		return {
			permission: settings.notifyPermission,
			question: settings.notifyQuestion,
			failed: settings.notifyError,
			finished: settings.notifyTaskComplete,
			sound: settings.notificationSound !== 'none',
		}
	},
	projectName: (id): string | undefined => operator.projectNameOf(id),
	open: (id, task, folder) => showConversationFromNotice(id, task, folder),
})
// What a scheduled task's run leaves in the scheduler's records becomes one notice per run: the
// app's own scheduler and the background service write the same records. Looked at every half
// minute while the app is open, and once at start for runs that ended while it was closed.
const SCHEDULED_NOTICE_LOOK_MS = 30_000
const pendingRunNotices = new PendingRunNotices<
	Extract<DesktopEvent, { kind: 'scheduled-run-notice' }>
>()
function startScheduledRunNotices(): void {
	const launchedAt = Date.now()
	const file = join(app.getPath('userData'), 'scheduled-run-notices.json')
	const watcher = new ScheduledRunNotices({
		jobs: readScheduledRuns,
		load: () => {
			try {
				const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
				const record = saved as { mark?: unknown; seen?: unknown; stopped?: unknown }
				if (typeof record.mark !== 'number' || !Array.isArray(record.seen)) return undefined
				const texts = (list: unknown[]) =>
					list.filter((item): item is string => typeof item === 'string')
				return {
					mark: record.mark,
					seen: texts(record.seen),
					...(Array.isArray(record.stopped) ? { stopped: texts(record.stopped) } : {}),
				}
			} catch {
				return undefined
			}
		},
		save: (memory) => {
			try {
				writeFileSync(file, JSON.stringify(memory), { mode: 0o600 })
			} catch (error) {
				diagnostics.record('ipc_failed', { operation: 'scheduledRunNotices.save', error })
			}
		},
		now: () => Date.now(),
		ran: (sessionIds, own) => operator.markScheduledRunsUnread(sessionIds, own),
		deliver: (found, opening) => {
			const settings = settingsStore.get()
			// Settings > Notifications: a kind set to Off is neither a banner nor a notice here. Left out
			// before the rest are grouped, so one kind switched off does not take the others with it.
			const heard = found.filter(
				(notice) =>
					(notice.kind === 'needs-you'
						? settings.notifyPermission
						: notice.kind === 'failed'
							? settings.notifyError
							: settings.notifyTaskComplete) !== 'off',
			)
			for (const notice of groupNotices(heard)) {
				// A run that ended while the app was closed was already told by the background service.
				// Only the first look can find those: what a later one finds is new, whatever the clock
				// says, so putting the clock back silences nothing.
				const banner =
					!(opening && notice.at < launchedAt) &&
					notices.scheduledRun({
						key: notice.key,
						kind: notice.kind,
						title: notice.jobName || 'Scheduled tasks',
						body: notice.text,
						...(notice.sessionId ? { sessionId: notice.sessionId } : {}),
						...(notice.jobName ? { task: notice.jobName } : {}),
						...(notice.folder ? { folder: notice.folder } : {}),
					})
				// In an app the person is in, one notice is enough: the banner, or the window's own.
				const bannered =
					banner &&
					windows.entries().some(([, window]) => !window.isDestroyed() && window.isFocused())
				const event = {
					kind: 'scheduled-run-notice' as const,
					key: notice.key,
					tone: notice.kind,
					jobName: notice.jobName,
					text: notice.text,
					...(notice.sessionId ? { sessionId: notice.sessionId } : {}),
					...(notice.folder ? { folder: notice.folder } : {}),
					...(bannered ? { bannered: true as const } : {}),
				}
				// Also kept for a window that is still opening and so misses the event.
				pendingRunNotices.add(event, Date.now())
				windows.fanout(event, (error) => diagnostics.record('renderer_failed', { error }))
			}
		},
	})
	const look = () => void watcher.check()
	look()
	const timer = setInterval(look, SCHEDULED_NOTICE_LOOK_MS)
	timer.unref()
}
const folderTrustGuard = createFolderTrustGuard({
	store: new TrustedFolderStore(join(app.getPath('userData'), 'trusted-folders.json'), {
		onError: (error, operation) =>
			diagnostics.record('ipc_failed', { operation: `trustedFolders.${operation}`, error }),
	}),
	// Read on each check: the setting can change while the app runs.
	enabled: () => settingsStore.get().retrustOnConfigChange,
	canonical: canonicalFolder,
})
const engineTrustList = new EngineTrustList(namzuHome(), (error, operation) =>
	diagnostics.record('ipc_failed', { operation: `trustList.${operation}`, error }),
)
const storageLayout = (): StorageLayout => ({
	userData: app.getPath('userData'),
	namzuHome: namzuHome(),
})
/** The folders Namzu made for new projects; only these are renamed with their project. */
const projectOrigins = new ProjectOriginStore(join(app.getPath('userData'), 'project-origins.json'))
const projectNameStore = new ProjectNameStore(join(app.getPath('userData'), 'project-names.json'))
/**
 * The project record: what projects exist and which folders each has been given. Built from
 * `projects.json` and `project-access.json` the first time, written beside them.
 */
const projectRecords = new ProjectRecords({
	file: join(app.getPath('userData'), RECORDS_FILE),
	onError: (error, operation) =>
		diagnostics.record('ipc_failed', { operation: `projectRecords.${operation}`, error }),
	onDamaged: (movedAside) => noteDamagedFile('projects', movedAside),
})
/** Folders the person picked for "Give access to a folder" and has not confirmed yet, by project and path. */
const grantable = new Map<string, true>()
const projectFolderStore = new ProjectFolderStore(
	join(app.getPath('userData'), 'project-folders.json'),
)
const projectRenameJournal = new ProjectRenameJournal(
	join(app.getPath('userData'), 'project-rename-pending.json'),
)
// Project settings, Environment / Usage / Advanced: what each project may do, used and whether it is paused.
const projectUsage = new ProjectUsageStore(join(app.getPath('userData'), 'project-usage.json'), {
	onError: (error, operation) =>
		diagnostics.record('ipc_failed', { operation: `projectUsage.${operation}`, error }),
})
// project-access.json (the computer switch) and project-folders.json (the extra folders) are what an
// older Namzu reads; the project record is the source and these are written in step with it.
const legacyAccess = new LegacyAccessMirror(
	join(app.getPath('userData'), 'project-access.json'),
	(error, operation) =>
		diagnostics.record('ipc_failed', { operation: `projectAccess.${operation}`, error }),
)
const mirrorProjectAccess = (record: ProjectRecord): void =>
	mirrorToOlderFiles(record, { access: legacyAccess, folders: projectFolderStore })
const projectAccess: ProjectAccess = new ProjectAccess({
	records: projectRecords,
	mirror: mirrorProjectAccess,
})
/**
 * Hands the project's engine its folders. An engine that took them needs no restart, so the note
 * that asks for one goes.
 */
async function sendFolders(projectId: string): Promise<void> {
	const taken = await operator.applyProjectFolders(projectId).catch(() => false)
	if (taken) projectAccess.engineStarted(projectId)
}
/**
 * What a folder being taken away, or the computer going off, does to work in the project. `before`
 * is the folders it had, `assigned` the conversations set to work in one that went. Any reply or
 * command may be writing into such a folder, whichever folder it started in, so when one did go all
 * of the project's replies and commands stop, and an engine that cannot let a folder go while it
 * runs is started again. Returns how many replies were running.
 */
async function takeFoldersBack(
	projectId: string,
	before: readonly string[],
	assigned: readonly string[],
): Promise<number> {
	for (const sessionId of assigned)
		projectRecords.setConversationFolder(projectId, sessionId, undefined)
	const now = projectAccess.directoriesFor(projectId)
	if (before.every((path) => now.includes(path))) {
		await sendFolders(projectId)
		return 0
	}
	const stopped = await operator.endProjectWork(projectId)
	for (const sessionId of assigned)
		await operator.endConversationFolder(sessionId).catch(() => false)
	const taken = await operator.applyProjectFolders(projectId).catch(() => false)
	if (taken) projectAccess.engineStarted(projectId)
	// A restart that fails leaves the note in Project settings that asks for one.
	else
		await operator
			.restartForFolders(projectId)
			.catch((error) =>
				diagnostics.record('ipc_failed', { operation: 'removeProjectFolder', error }),
			)
	return stopped
}
/**
 * The folder a conversation's next prompt is told to work in, when that is not the project's own
 * folder: the one it already has, else, for its first prompt, the one marked Default. In a project
 * with no folder of its own nothing else is picked for it. A conversation that began
 * without one stays in the project's own files, which is also how the choice of those files was
 * saved. A folder that is no longer granted is not used.
 */
function conversationFolderForPrompt(
	projectId: string,
	sessionId: string,
	first: boolean,
): string | undefined {
	const record = projectRecords.get(projectId)
	if (!record) return undefined
	const own = ownFolderOf(record)
	const chosen = record.conversationFolders?.[sessionId]
	if (chosen && activeDirectories(record).includes(chosen)) return chosen
	if (!first) return undefined
	const start = startFolderOf(record)
	if (start.kind !== 'folder' || start.path === own) return undefined
	// A folder that is not on the disk now is not named, and no other is picked in its place.
	if (!projectAccess.directoriesFor(projectId).includes(start.path)) return undefined
	projectRecords.setConversationFolder(projectId, sessionId, start.path)
	return start.path
}
const projectPause = new ProjectPauseStore(
	join(app.getPath('userData'), 'project-paused.json'),
	(error, operation) =>
		diagnostics.record('ipc_failed', { operation: `projectPause.${operation}`, error }),
)
/**
 * How long an engine may sit unused before it is put to sleep. Tests set `NAMZU_DESKTOP_ENGINE_IDLE_MS`
 * to a few seconds; a person's app always uses the defaults.
 */
function engineSleepFromEnvironment(): { idleMs?: number; minIdleMs?: number } | undefined {
	const idleMs = Number(process.env.NAMZU_DESKTOP_ENGINE_IDLE_MS)
	if (!Number.isFinite(idleMs) || idleMs <= 0) return undefined
	return { idleMs, minIdleMs: idleMs }
}
const sleepLookEveryMs = Math.max(
	200,
	Math.min(30_000, (Number(process.env.NAMZU_DESKTOP_ENGINE_IDLE_MS) || 60_000) / 2),
)

/** Whether a project has a terminal tab; set once the terminals exist, which need the operator first. */
let terminalTabsOpen: (projectId: string) => boolean = () => false
let terminalTabsInUse: (projectId?: string) => boolean = () => false
let terminalProjectsWorking: () => { projectId: string; folder?: string }[] = () => []

/** Counts the writes of `projects.json`, so one made off the thread never replaces a later one. */
let projectListWrites = 0
/**
 * A chat saved for the first time goes into `projects.json` too, where an older Namzu looks for it.
 * It only adds: the whole list is written as projects change. It happens as a message is sent, so
 * the write is off the main thread unless the app is on its way out.
 */
function rememberChatFolders(): void {
	try {
		const file = join(app.getPath('userData'), 'projects.json')
		let list: unknown = []
		try {
			list = JSON.parse(readFileSync(file, 'utf8'))
		} catch (error) {
			// A damaged list is left for the start-up read, which sets it aside.
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return
		}
		if (!Array.isArray(list)) return
		const added = operator
			.savedChatFolders()
			.map((chat) => chat.path)
			.filter((path) => !(list as unknown[]).includes(path))
		if (!added.length) return
		const data = JSON.stringify([...list, ...added])
		const write = ++projectListWrites
		if (quitting) atomicWrite(file, data)
		else
			void atomicWriteLater(file, data, () => write === projectListWrites).catch((error: unknown) =>
				diagnostics.record('ipc_failed', { operation: 'saveDraft', error }),
			)
	} catch (error) {
		diagnostics.record('ipc_failed', { operation: 'saveDraft', error })
	}
}
const sidebarArrangement = new SidebarArrangementStore(
	join(app.getPath('userData'), 'sidebar-arrangement.json'),
	(error) => diagnostics.record('ipc_failed', { operation: 'sidebarArrangement', error }),
)
/** Which pull request each conversation is linked to and how it stands, for the sidebar's rows. */
const pullRequests: ConversationPullRequests = new ConversationPullRequests(
	join(app.getPath('userData'), 'conversation-pull-requests.json'),
	{
		ask: (urls) => operator.pullRequestStatuses(urls),
		changed: (marks) =>
			sendToWindow(undefined, 'namzu:event', {
				kind: 'pull-requests',
				marks,
			} satisfies DesktopEvent),
		watched: () =>
			windows.entries().some(([, window]) => !window.isDestroyed() && window.isVisible()),
		onError: (error) => diagnostics.record('ipc_failed', { operation: 'pullRequestMarks', error }),
	},
)
// The store decides what is due; these only give it the chance.
setInterval(() => void pullRequests.refresh(), PULL_REQUEST_TICK_MS).unref()
app.on('browser-window-focus', () => void pullRequests.refresh())
/** Set once the menus exist; an event told before then has no menu to change. */
const menus: { changed?: () => void } = {}
// Made after the operator, which asks it which engines to keep up.
let prWatch: PrWatch | undefined
// Every Stop the person presses goes through these, wherever it is, so that the watch hears of each.
const stopReply = (sessionId: string) => {
	prWatch?.stopped(sessionId)
	return operator.cancel(sessionId)
}
/** And every message of theirs through this one: a watch they stopped goes on. */
const personWrote = (sessionId: string) => prWatch?.wrote(sessionId)
const operator: Operator = new Operator(
	command,
	(event: DesktopEvent) => {
		if (
			event.kind === 'pal-deleted' ||
			event.kind === 'conversation-removed' ||
			event.kind === 'project-removed'
		) {
			// Archived one at a time or all at once, a conversation that is gone is watched no more.
			for (const id of event.kind === 'conversation-removed' ? [event.sessionId] : event.sessionIds)
				prWatch?.forget(id)
			try {
				workspace.retireTabs(
					event.kind === 'conversation-removed' ? [event.sessionId] : event.sessionIds,
				)
				discardAbortedWindows()
			} catch (error) {
				diagnostics.record('ipc_failed', {
					operation: 'workspaceAction',
					error,
				})
			}
		}
		// A project whose folder is gone restores its unnamed conversations as one tab, not a row of
		// identical ones. The conversations and their drafts stay.
		if (event.kind === 'connection' && event.project.missing) {
			try {
				const layout = workspace.snapshot()
				const extra = operator
					.untitledConversationIds(event.project.id)
					.filter((id) => locateWorkspaceTab(layout, id))
					.slice(1)
				if (extra.length > 0) {
					workspace.retireTabs(extra)
					discardAbortedWindows()
				}
			} catch (error) {
				diagnostics.record('ipc_failed', { operation: 'workspaceAction', error })
			}
		}
		const unavailableProject =
			event.kind === 'project-removed'
				? event.projectId
				: event.kind === 'connection' &&
						(!event.project.trusted || event.project.status !== 'ready' || event.project.missing)
					? event.project.id
					: undefined
		if (unavailableProject)
			for (const watcher of projectWatches.values()) watcher.stopProject(unavailableProject)
		// A folder that is no longer trusted keeps no running terminal.
		const untrusted =
			event.kind === 'connection' && !event.project.trusted ? event.project.id : undefined
		if (event.kind === 'project-removed' || untrusted !== undefined)
			void terminals
				.closeProject(untrusted ?? (event as { projectId: string }).projectId)
				.then((tabs) => {
					if (tabs.length > 0) workspace.retireTabs(tabs)
					discardAbortedWindows()
				})
				.catch((error) => diagnostics.record('ipc_failed', { operation: 'closeTerminals', error }))
		if (
			event.kind === 'state' ||
			event.kind === 'turn-closed' ||
			event.kind === 'conversation-removed'
		) {
			sleepGuard.update()
			sleepGuard.updateSoon()
		}
		const taskId =
			event.kind === 'permission'
				? event.request.sessionId
				: 'sessionId' in event
					? event.sessionId
					: undefined
		miniWindow?.changed()
		const standalone =
			operatorReady && typeof taskId === 'string' && operator.isComputerSession(taskId)
		try {
			working.pill?.observe(event)
			if (!standalone) working.replies?.observe(event)
			if (standalone || event.kind === 'project-removed') working.bar?.observe(event)
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'workingPill', error })
		}
		// The control bar owns these turns, including their permission prompts and replies.
		if (standalone) return
		// A page is told when its extension's state changes, so it can adapt; it cannot change it.
		if (event.kind === 'extensions-state') extensionUi?.stateChanged(event.id, event.state)
		windows.fanout(event, (error) => diagnostics.record('renderer_failed', { error }))
		menus.changed?.()
	},
	app.getPath('userData'),
	diagnostics,
	streamProxy,
	new OpenIn(
		systemOpenInHost({
			showItemInFolder: (path) => shell.showItemInFolder(path),
			openPath: (path) => shell.openPath(path),
		}),
		() => settingsStore.get().openFilesIn,
	),
	folderTrustGuard,
	// A host that drops under an open conversation is reopened once, without a click.
	{
		screenTaskFullAccess: () => settingsStore.get().screenTaskFullAccess,
		commitInstructions: () => settingsStore.get().commitInstructions,
		previewApplicationIcon: async (id, point) =>
			(await working.bar?.previewApplicationIcon(id, point)) === true,
		environment: {
			paused: (id) => projectPause.isPaused(id),
			computerAllowed: (id) => projectAccess.computerAllowed(id),
			directories: (id) => projectAccess.directoriesFor(id),
			engineStarted: (id) => projectAccess.engineStarted(id),
			turnTokens: (projectId, conversationId, tokens) => {
				projectUsage.record(projectId, conversationId, tokens)
			},
		},
		autoReconnect: true,
		terminalsOpen: (projectId: string): boolean => terminalTabsOpen(projectId),
		prWatched: (projectId: string): boolean => prWatch?.watching(projectId) ?? false,
		terminalsInUse: (projectId?: string): boolean => terminalTabsInUse(projectId),
		terminalsWorking: () => terminalProjectsWorking(),
		closeTerminalsIn: async (folder: string, conversationId: string) => {
			const tabs = await terminals.closeIn(folder, conversationId)
			if (tabs.length > 0) workspace.retireTabs(tabs)
		},
		terminalOpenIn: (folder: string): boolean => terminals.openIn(folder),
		handTerminals: (from: string, to: string) => terminals.hand(from, to),
		readShellTab: (input): Promise<ShellTabReading> => terminals.readShell(input),
		windowOpen: () => windows.entries().some(([, window]) => !window.isDestroyed()),
		// What the Archive menu does beside the operator's own removal.
		conversationArchived: (sessionId) => {
			releaseAwake((held) => held === sessionId)
			for (const pane of browserPanes.values()) pane.forgetConversation(sessionId)
			viewState.forgetConversation(sessionId, { archived: true })
		},
		conversationReplaced: (from, to) => {
			const now = sidebarArrangement.get()
			const next = withConversationReplaced(now, from, to)
			if (next === now) return
			const arrangement = sidebarArrangement.set(next)
			windows.fanout({ kind: 'sidebar-arrangement', arrangement }, (error) =>
				diagnostics.record('renderer_failed', { error }),
			)
		},
		checkTerminalFolders: () => terminals.checkFolders(),
		threadWorkChanged: () => sleepGuard.update(),
		scheduledRunsWorking: () => scheduledRunsWorking,
		threadNews: new ThreadNewsStore(join(app.getPath('userData'), 'thread-news.json'), (error) =>
			diagnostics.record('ipc_failed', { operation: 'threadNews', error }),
		),
		threadMarks: new ThreadMarkStore(join(app.getPath('userData'), 'thread-marks.json'), (error) =>
			diagnostics.record('ipc_failed', { operation: 'threadMarks', error }),
		),
		engineSleep: engineSleepFromEnvironment(),
		// Background runs of scheduled tasks are installed only on the person's answer. The answer is
		// kept beside the app's own files; a switch turned off before this stays off.
		scheduleBackground: {
			asked: () => existsSync(join(app.getPath('userData'), 'background-runs-answered')),
			// A test copy never installs an operating-system service on its own.
			wanted: () =>
				settingsStore.get().scheduleBackground &&
				(testProfile === undefined || process.env.NAMZU_E2E_SCHEDULE_BACKGROUND === '1'),
			remember: (on) => {
				try {
					writeFileSync(join(app.getPath('userData'), 'background-runs-answered'), '', {
						mode: 0o600,
					})
				} catch (error) {
					diagnostics.record('ipc_failed', { operation: 'scheduleBackground.save', error })
				}
				if (settingsStore.get().scheduleBackground !== on)
					settingsStore.set({ scheduleBackground: on })
			},
		},
		newConversationModel: (projectId) => {
			// The project's own main model first (new conversations only), then the app-wide choice.
			const own = projectId ? projectSettingsStore.get(projectId).models?.main : undefined
			const cut = own ? own.indexOf('/') : -1
			if (own && cut > 0 && cut < own.length - 1)
				return { engine: 'namzu', provider: own.slice(0, cut), model: own.slice(cut + 1) }
			return settingsStore.get().newConversationModel
		},
		projectPermissionMode: (projectId) => projectSettingsStore.get(projectId).permissionMode,
		projectNames: projectNameStore,
		namzuHome: () => namzuHome(),
		projectRecords: {
			folderlessAt: (path) => {
				const record = projectRecords.byFilesFolder(path)
				return record ? { id: record.id, kind: projectKindOf(record) } : undefined
			},
		},
		extraFolders: (path) => {
			const record = projectRecords.byRoot(path)
			return record ? activeDirectories(record) : projectFolderStore.extra(path)
		},
		folderOffer: (projectId, paths) => projectAccess.offer(projectId, paths),
		conversationFolders: {
			forPrompt: (projectId, sessionId, first) =>
				conversationFolderForPrompt(projectId, sessionId, first),
			forget: (projectId, sessionId) =>
				projectRecords.setConversationFolder(projectId, sessionId, undefined),
		},
		projectContext: (projectId) => {
			const settings = projectSettingsStore.get(projectId)
			const helper = settings.models?.helper
			return {
				...(settings.brief ? { brief: settings.brief } : {}),
				...(settings.autoContinue === false ? { autoContinue: false } : {}),
				...(helper?.model
					? { helper: { model: helper.model, ...(helper.effort ? { effort: helper.effort } : {}) } }
					: {}),
			}
		},
		// A folder Namzu made is renamed with its project; one the person chose never is.
		projectFolders: {
			owns: (path) =>
				isNamzuFolder(path, canonicalFolder(newProjectsFolder().path), projectOrigins, (a, b) =>
					process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b,
				),
			home: () => namzuHome(),
			journal: projectRenameJournal,
			moved: (from, to) => {
				projectOrigins.move(from, to)
				projectFolderStore.move(from, to)
			},
			saveList: () => saveProjects(),
			// A test copy can make the folder look held (as it is on Windows by an open file).
			...(testProfile !== undefined && process.env.NAMZU_E2E_FOLDER_HELD === '1'
				? {
						rename: async () => {
							throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })
						},
					}
				: {}),
		},
		viewedConversations,
		pullRequests,
		turnEnded: (id) => miniMemory.ended(id, lookingAtApp(), Date.now()),
		settingsEngineAfter: () =>
			frontFirst.waiting
				? frontFirst.released.then(() => {
						// A quit lets it go too: nothing is started for that.
						if (quitting) throw new ExpectedHostAnswer('Namzu is closing.')
					})
				: undefined,
		conversationsOpen: () =>
			new Set([...viewedTabs(workspace.snapshot(), () => true), ...conversationsShown.all()]),
		openConversationTabs: () =>
			new Set(
				workspace
					.snapshot()
					.windows.flatMap((window) => workspaceGroups(window.root).flatMap((group) => group.tabs)),
			),
		attentionChanged: (_ids, byKind) => {
			waitingByKind = byKind
			attention.update(countedForAttention())
			wakeUpdateAsker?.()
		},
		notices,
		// The agent is never allowed into Namzu's own windows: it could answer its own questions.
		shrinkPicture,
		allowedApps: new ComputerAllowedApps({
			file: join(app.getPath('userData'), 'computer-allowed-apps.json'),
			onError: (error, operation) =>
				diagnostics.record('ipc_failed', { operation: `allowedApps.${operation}`, error }),
		}),
		ownAppNames,
		forgetReadPages: (origin) => {
			for (const pane of browserPanes.values()) pane.releaseReadTabs(origin)
		},
		allowedSites: new BrowserAllowedSites({
			file: join(app.getPath('userData'), 'browser-allowed-sites.json'),
			onError: (error, operation) =>
				diagnostics.record('ipc_failed', {
					operation: `allowedSites.${operation}`,
					error,
				}),
		}),
		applyPreferences: (patch) => {
			settingsStore.set(patch)
		},
		needsMainWindow: () => {
			bringBack.needed()
		},
		// The agent's browser work in the Browser pane, when the setting leaves it there.
		agentPane: {
			relay: agentPaneRelay,
			allowed: () => settingsStore.get().agentBrowser === 'pane',
		},
		savedChatsChanged: () => rememberChatFolders(),
	},
)
// An exit that skips the quit path still writes what was waiting to be saved.
process.on('exit', () => operator.flushDrafts())
// The drafts file was read as the operator was built; what did not come back is said with the rest.
if (operator.savedStateProblem) {
	diagnostics.record('project_restore_failed', { reason: 'file-damaged', severity: 'warn' })
	damagedNotices.say(savedStateSentence(operator.savedStateProblem))
}
// The glow along the screen edge while Namzu works here. On Windows the native helper draws it
// (CLI and Desktop engine alike); the app draws it elsewhere, unless the setting is off.
const computerGlow = new ComputerGlow({
	available: process.platform !== 'win32',
	create: () => createGlowSurface(diagnostics),
	enabled: async () => {
		const view = await operator.configSettings()
		const state = view.settings.find((s) => s.path === 'computerUse.screenSignal')
		return state?.set ? state.value !== false : true
	},
})
/** The conversations using the computer now; the tray and the app menu offer to stop them. */
let computerRuns: ComputerRun[] = []
const stopComputerRun = (sessionId: string) => {
	if (!working.bar?.stop(sessionId)) working.pill?.stopRun(sessionId)
}
working.pill = new WorkingPill({
	run: (state) => computerGlow.run(state),
	// The private panel and its local pointer already show the activity and target.
	showDisplayGlow: (sessionId) => !operator.isComputerSession(sessionId),
	runs: (runs) => {
		const held = computerRuns.length > 0
		computerRuns = runs
		// The stop key is held while any run goes on, and let go as soon as none does.
		if (held !== runs.length > 0) {
			syncShortcuts()
			working.bar?.refresh()
		}
		trayController.setStops(computerStopItems(runs, stopComputerRun))
		refreshCommandMenu?.()
		refreshDockMenu?.()
	},
	inline: (view) => working.bar?.present(view) ?? false,
	create: (act) =>
		createPillSurface(
			act,
			diagnostics,
			() => process.platform === 'darwin' && settingsStore.get().screenTaskNotch,
		),
	stop: stopReply,
	haltQueue: (sessionId) => operator.haltQueue(sessionId),
	answer: (sessionId, requestId, response) =>
		operator.respondPermission(sessionId, requestId, response),
	own: (name) =>
		ownAppNames().some(
			(own) =>
				own.replace(/\.exe$/i, '').toLowerCase() === name.replace(/\.exe$/i, '').toLowerCase(),
		),
})
working.replies = new ScreenReplies({
	enabled: () => settingsStore.get().screenTaskReplies,
	canShow: (id) =>
		!working.pill?.view() && recording.controller.state === 'idle' && viewedConversations().has(id),
	show: (text) => showScreenReply(text, settingsStore.get().motion, diagnostics),
})
operatorReady = true
/** Documents as the platform names it; the home folder's Documents when the platform has none. */
/** The folders each window chose for the new-project form, until its create has run. */
const newProjectFolders = createNewProjectFolders()
// One chooser for every folder dialog: it opens at once, and each answer is timed in the log.
const folderPicker = createFolderPicker<BrowserWindow>({
	showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
	record: (event, context) => diagnostics.record(event, context),
	documents: documentsFolder,
})
/** Times what follows a pick: until the trust dialog has its folder when one opens, else until the folder is ready. */
function pickClock(kind: FolderPickerKind): (project: ProjectView) => void {
	const whole = folderPicker.ready(kind)
	const dialog = folderPicker.ready(kind, 'dialog')
	return (project) => (project.trustCheck ? dialog() : whole())
}
/** What a new-project form asked for; kept while its folder waits for the trust dialog. */
interface NewProjectAsked {
	name: string
	brief: string
	icon?: ProjectIcon
	/** Folders the project is given besides the one it works in, each agreed to in the form. */
	folders: string[]
	/** The chosen folder, kept while the trust question waits for its answer. */
	path?: string
}
const pendingNewProjects = new Map<string, NewProjectAsked>()

const broadEnv = () => ({
	platform: process.platform,
	home: process.env.HOME ?? process.env.USERPROFILE ?? '',
	env: process.env,
})
const broadProjectFolder = (path: string): boolean =>
	classifyBroadFolder(path, broadEnv(), canonicalFolder) !== undefined
/** A chosen folder, marked when the form must not offer it as an extra one. */
const markBroad = async (folder: ProjectFolderChoice): Promise<ProjectFolderChoice> =>
	broadProjectFolder(await canonicalFolderAsync(folder.path)) ? { ...folder, broad: true } : folder

/**
 * The project Namzu already has for a folder, whatever state its connection is in: a paused,
 * failed, connecting or missing one is there to be opened, not to be set up again from the form.
 */
async function projectAtFolder(
	path: string,
): Promise<{ id: string; row?: ProjectView } | undefined> {
	const wanted = await canonicalFolderAsync(path)
	// Side by side, so one folder whose disk does not answer costs one wait and not one each.
	const known = [
		...operator
			.projectsForWindow()
			.filter((row) => !row.palId && !row.isChat)
			.map((row) => ({ path: row.path, id: row.id, row })),
		...projectRecords.list().flatMap((record) => {
			const own = ownFolderOf(record)
			return own === undefined ? [] : [{ path: own, id: record.id, row: undefined }]
		}),
	]
	const same = await Promise.all(known.map((item) => sameExistingFolder(item.path, wanted)))
	const found = known[same.indexOf(true)]
	return found && { id: found.id, ...(found.row ? { row: found.row } : {}) }
}

/**
 * Gives a project just made what the form asked for: its goal and icon (kept by the app, nothing
 * is written into the folder), the further folders and the typed name. What cannot be saved is
 * said once in `createNote`; the project exists either way.
 */
async function finishNewProject(
	project: ProjectView,
	asked: NewProjectAsked,
): Promise<ProjectView> {
	const notes: string[] = []
	if (asked.brief || asked.icon) {
		try {
			projectSettingsStore.patch(project.id, {
				...(asked.brief ? { brief: asked.brief } : {}),
				...(asked.icon ? { icon: asked.icon } : {}),
			})
		} catch (failure) {
			diagnostics.record('ipc_failed', { operation: 'createProject', error: failure })
			notes.push('The goal and icon could not be saved. Set them in the project’s settings.')
		}
	}
	let given = 0
	for (const folder of asked.folders) {
		try {
			projectAccess.add(project.id, folder, { exact: true })
			given += 1
		} catch (failure) {
			diagnostics.record('ipc_failed', { operation: 'createProject', error: failure })
			const why = failure instanceof ExpectedHostAnswer ? failure.message : 'It could not be saved.'
			notes.push(`“${basename(folder) || folder}” was not added. ${why}`)
		}
	}
	// A project still connecting is sent its folders when it is ready.
	if (given > 0) await sendFolders(project.id)
	const row = project.name === asked.name ? project : operator.renameProject(project.id, asked.name)
	return notes.length > 0 ? { ...row, createNote: notes.join(' ') } : row
}
/** Which kind of pick each folder waiting for the trust dialog came from, so the row's time is logged under it. */
const pendingFolderKinds = new Map<string, FolderPickerKind>()
function rememberPendingKind(project: ProjectView, kind: FolderPickerKind): void {
	const token = project.trustCheck?.token
	if (!token) return
	pendingFolderKinds.set(token, kind)
	if (pendingFolderKinds.size > 16)
		pendingFolderKinds.delete(pendingFolderKinds.keys().next().value as string)
}

/** Where a new project's folder goes: the environment, the setting, the profile (test copies), Documents. */
function newProjectsFolder(): ProjectsFolder {
	return resolveProjectsFolder({
		environment: process.env.NAMZU_PROJECTS_DIR,
		setting: settingsStore.get().projectsFolder,
		documents: documentsFolder(),
		// A test copy keeps its projects inside its own profile, so it cannot reach the real Documents.
		profileFolder:
			testProfile !== undefined ? join(app.getPath('userData'), 'projects') : undefined,
	})
}
function documentsFolder(): string {
	try {
		return app.getPath('documents')
	} catch {
		return join(app.getPath('home'), 'Documents')
	}
}
const projectPins = new ProjectPins({
	file: join(app.getPath('userData'), 'project-pins.json'),
	onProblem: (error) => diagnostics.record('ipc_failed', { operation: 'setProjectPinned', error }),
})
function saveProjects(): void {
	projectListWrites += 1
	const file = join(app.getPath('userData'), 'projects.json')
	const temporary = temporaryPathFor(file)
	const listed = operator
		.projectsForWindow()
		.filter((project) => !project.palId)
		// A chat's temporary folder is remembered once something was said in it.
		.filter((project) => !project.scratch || operator.projectHasConversations(project.id))
	// A project with no folder has none to list: an older Namzu has no place for it, and the
	// project record carries it.
	const folderProjects = listed.filter((project) => !project.folderless)
	// projects.json is still written with the folder projects, so rolling back to an older
	// Namzu (or deleting the project record) loses nothing.
	const content = JSON.stringify([
		...new Set(
			// A folder that is gone stays listed (Locate or Remove), so it must come back next launch.
			folderProjects.map((project) => project.path),
		),
	])
	// An unchanged list is not replaced: a held file would keep this thread waiting for nothing.
	let written: string | undefined
	try {
		written = readFileSync(file, 'utf8')
	} catch {}
	if (written !== content) {
		writeFileSync(temporary, content, { mode: 0o600 })
		renameResilientSync(temporary, file, { cleanup: true })
	}
	projectRecords.syncFolderProjects(
		folderProjects.filter((project) => !project.isChat && !project.scratch),
	)
	for (const project of listed)
		if (project.folderless) projectRecords.rename(project.id, project.name)
}
const sidebarSnapshot = new SidebarSnapshotStore(
	join(app.getPath('userData'), 'sidebar-snapshot.json'),
	{
		onError: (error) =>
			diagnostics.record('ipc_failed', { operation: 'setSidebarSnapshot', error }),
	},
)
const transcriptSnapshot = new SnapshotFileStore(
	join(app.getPath('userData'), 'transcript-snapshot.json'),
	readTranscriptSnapshot,
	{
		onError: (error) =>
			diagnostics.record('ipc_failed', { operation: 'setTranscriptSnapshot', error }),
	},
)
const providerSnapshot = new SnapshotFileStore(
	join(app.getPath('userData'), 'provider-snapshot.json'),
	readProviderSnapshot,
	{
		onError: (error) => diagnostics.record('ipc_failed', { operation: 'providers', error }),
	},
)
operator.providerObserver = {
	last: () => providerSnapshot.get()?.view,
	remember: (view) => {
		const before = providerSnapshot.get()?.view
		if (
			before &&
			JSON.stringify(before) ===
				JSON.stringify(readProviderSnapshot({ v: 1, savedAt: 0, view })?.view)
		)
			return
		providerSnapshot.set({ v: 1, savedAt: Date.now(), view })
	},
}
/**
 * What each window should look like when it comes back: layout, panes, collapsed sections, and
 * whether a window was maximized. Read once, synchronously, before a window's first paint.
 */
const viewState = new StateStore({
	file: join(app.getPath('userData'), 'view-state.json'),
	fs: nodeStateFs,
	now: Date.now,
	schedule: (run, ms) => {
		const timer = setTimeout(run, ms)
		timer.unref()
		return () => clearTimeout(timer)
	},
	onError: (error) => diagnostics.record('ipc_failed', { operation: 'viewState', error }),
})
// Known before a page reports it: a window is on the screen in its own fill before its page is drawn.
heardAppearanceSetting = savedAppearanceSetting(viewState.get('namzu.appearance'))
/** The pages visited in the built-in browser, in a file of their own. */
const browsingHistory = new BrowsingHistory({
	file: join(app.getPath('userData'), 'browser-history.json'),
	onError: (error) => diagnostics.record('browsing_history_failed', { error }),
})
/** The window whose write is being applied, so its change is not sent back to it. */
let viewStateOrigin: string | undefined
/** Windows created by this app start that have not read their pre-paint snapshot yet. */
const launchWindows = new Set<string>()
let refreshCommandMenu: (() => void) | undefined
/** Remakes the Mac's Dock menu; set once the app is ready. */
let refreshDockMenu: (() => void) | undefined
/** Whether the first-run page has been through (`first-run.json`). */
const firstRunStore = new FirstRunStore(join(app.getPath('userData'), 'first-run.json'))
/** True while a window is on the first-run page; it has no workspace to acknowledge a close. */
let firstRunPending: boolean | undefined
const settingsStore = new DesktopSettingsStore({
	file: join(app.getPath('userData'), 'desktop-settings.json'),
	onChange: (settings, previous) => {
		windows.fanout({ kind: 'settings', settings }, (error) =>
			diagnostics.record('renderer_failed', { error }),
		)
		if (
			settings.notifyPermission !== previous.notifyPermission ||
			settings.notifyQuestion !== previous.notifyQuestion
		) {
			attention.update(countedForAttention())
			// A banner of a kind just turned down is not shown, and one on screen goes.
			notices.viewed()
		} else if (settings.attentionSignals !== previous.attentionSignals) attention.refresh()
		// Settings can change the tab strip's switch; the View menu's checkbox follows it.
		if (settings.showConversationTabs !== previous.showConversationTabs) {
			const item = Menu.getApplicationMenu()?.getMenuItemById(SHOW_TABS_MENU_ID)
			if (item) item.checked = settings.showConversationTabs
		}
		if (!settings.screenTaskReplies) working.replies?.close()
		if (settings.voiceHistoryRecall !== previous.voiceHistoryRecall)
			working.history?.window.changed()
		// Drop any pending approval, voice stream and private grants on a scope change.
		if (settings.screenTaskFullAccess !== previous.screenTaskFullAccess) working.bar?.close()
		if (
			settings.screenTaskNotch !== previous.screenTaskNotch ||
			settings.screenTaskContinuousVoice !== previous.screenTaskContinuousVoice
		)
			working.bar?.preferencesChanged()
		if (
			settings.screenTaskVoiceSounds !== previous.screenTaskVoiceSounds ||
			settings.screenTaskVoiceSource !== previous.screenTaskVoiceSource ||
			settings.screenTaskVoiceShares !== previous.screenTaskVoiceShares ||
			settings.microphone !== previous.microphone
		)
			working.bar?.refresh()
		if (settings.restoreTerminals !== previous.restoreTerminals) terminals.settingsChanged()
		if (settings.autoDownloadUpdates !== previous.autoDownloadUpdates) updates.autoDownloadChanged()
		if (settings.keepEngineUpToDate !== previous.keepEngineUpToDate)
			engineDelivery?.settingChanged()
		if (previous.browserCookies !== settings.browserCookies)
			// The agent's tabs live in a partition the setting picks: they are let go, and re-opened in the new one.
			agentPaneRelay.releaseAll('browser-cookies-changed', true)
		if (previous.browserCookies === 'restarts' && settings.browserCookies !== 'restarts')
			for (const partition of [partitionOf('restarts', ''), AGENT_PERSISTENT_PARTITION])
				void session
					.fromPartition(partition)
					.clearStorageData()
					.catch((error) =>
						diagnostics.record('ipc_failed', { operation: 'clearBrowserSignIns', error }),
					)
		if (settings.commandShortcuts !== previous.commandShortcuts) refreshCommandMenu?.()
		if (settings.spellCheck !== previous.spellCheck) spellChecking.apply()
		// A sound is heard as it is chosen.
		if (settings.notificationSound !== previous.notificationSound)
			notificationSounds.play(settings.notificationSound)
		if (settings.appZoom !== previous.appZoom)
			for (const [, window] of windows.entries()) applyAppZoom(window)
		osRowsChanged(settings, previous)
		if (settings.retrustOnConfigChange && !previous.retrustOnConfigChange)
			void operator
				.rebaselineTrusted()
				.catch((error) => diagnostics.record('ipc_failed', { operation: 'rebaseline', error }))
	},
	onError: (error, operation) =>
		diagnostics.record('ipc_failed', {
			operation: operation === 'read' ? 'settings' : 'setSettings',
			error,
		}),
	onDamaged: (movedAside) => noteDamagedFile('settings', movedAside),
})
// Every engine start needs this answer: asked while the app gets ready, so that none waits for it.
toolchain.prepare(process.env)
const spellChecking = new SpellChecking(() => settingsStore.get().spellCheck)
// Registered before the app is ready, so no window's session is missed.
app.on('session-created', (made) => spellChecking.add(made))
const projectSettingsStore = new ProjectSettingsStore({
	file: join(app.getPath('userData'), 'project-settings.json'),
	onChange: (projectId, settings) => {
		windows.fanout({ kind: 'project-settings', projectId, settings }, (error) =>
			diagnostics.record('renderer_failed', { error }),
		)
		// The engine reads the brief and the helper agents choice from the app, so it is told at once.
		void operator.applyProjectContext(projectId).catch(() => undefined)
	},
	onError: (error, operation) =>
		diagnostics.record('ipc_failed', {
			operation: operation === 'read' ? 'projectSettings' : 'updateProjectSettings',
			error,
		}),
	onDamaged: (movedAside) => noteDamagedFile('projects', movedAside),
})
// Read before the app is ready, the only time Electron lets the graphics card be turned off.
if (!settingsStore.get().hardwareAcceleration) app.disableHardwareAcceleration()
// The rows the operating system applies: start at sign-in, the tray, staying awake, metered data.
const loginItemApi = {
	// The start-at-sign-in entry names the launcher in a versioned install: the program of one
	// version folder is gone after two updates.
	get: () =>
		app.getLoginItemSettings(
			versionedInstall ? { path: launcherPath(versionedInstall.root) } : undefined,
		),
	set: (value: { openAtLogin: boolean }) =>
		app.setLoginItemSettings(
			versionedInstall ? { ...value, path: launcherPath(versionedInstall.root) } : value,
		),
}
const canStartAtLogin = loginItemAvailable(process.platform, app.isPackaged)
let loginItemProblem: string | undefined
const trayController = new TrayController({
	platform: process.platform,
	// The installed app has no loose icon file; the system can hand back the executable's own.
	loadIcon: async () => {
		// Namzu's own mark in the tile that reads against the system's bar; never any extension state.
		const image = nativeImage.createEmpty()
		for (const rep of trayRepresentations(
			process.platform,
			trayTheme(nativeTheme.shouldUseDarkColorsForSystemIntegratedUI),
		)) {
			let buffer = rep.png
			if (testProfile !== undefined && process.platform !== 'darwin') {
				// A test profile's icon carries a small dot, so it is not taken for the person's own.
				const picture = nativeImage.createFromBuffer(rep.png)
				const { width, height } = picture.getSize()
				if (width === rep.size && height === rep.size) {
					buffer = nativeImage
						.createFromBitmap(paintTestMark(picture.toBitmap(), rep.size), { width, height })
						.toPNG()
				} else {
					diagnostics.record('ipc_failed', {
						operation: 'tray',
						error: new Error(
							`tray icon is ${width}x${height}, not ${rep.size}x${rep.size}: test mark skipped`,
						),
					})
				}
			}
			image.addRepresentation({
				scaleFactor: rep.scaleFactor,
				width: rep.size,
				height: rep.size,
				buffer,
			})
		}
		if (process.platform === 'darwin' && !image.isEmpty()) image.setTemplateImage(true)
		if (!image.isEmpty()) return image
		const fallback = await app.getFileIcon(process.execPath, { size: 'small' })
		return fallback.isEmpty() ? undefined : fallback
	},
	makeTray: (icon) => new Tray(icon as Electron.NativeImage),
	menu: (template) => Menu.buildFromTemplate(template),
	open: () => showMainWindow(),
	newConversation: () => runMenuCommand('new-conversation'),
	quickEntry: () => openQuickEntry(),
	quit: () => app.quit(),
	record: (error) => diagnostics.record('ipc_failed', { operation: 'tray', error }),
	title: appTitle,
})
// The tray follows the system's bar, not the app's own appearance choice.
nativeTheme.on('updated', () => void trayController.refreshIcon())
/** The conversation rows of the tray menu and the Mac's Dock menu. */
const conversationMenus = new ConversationMenus({
	platform: process.platform,
	read: () => operator.menuConversations(waitingRuns),
	open: (conversationId) => showConversationFromNotice(conversationId),
	apply: (items) => {
		trayController.setConversations(items)
		app.dock?.setMenu(Menu.buildFromTemplate(items))
	},
	onError: (error) => diagnostics.record('ipc_failed', { operation: 'conversationMenus', error }),
})
menus.changed = () => conversationMenus.changed()
/** The app stays running with no window: always on macOS, and on the others while the tray icon is up. */
const staysRunningWithoutWindows = () => process.platform === 'darwin' || trayController.shown()
/**
 * Scheduled runs at work now. They run in their own processes, so no conversation counts them; where
 * those processes cannot hold the computer awake themselves (Windows), this does while Namzu is open.
 */
let scheduledRunsWorking = 0
/** The app's own scheduler runs them: no background service would outlive the app. */
let scheduledRunsOwn = false
let scheduledRead: Promise<ScheduleJobSummaryAnswer[] | null> | undefined
/** Reads the scheduler's records and takes in what runs and what waits; one read at a time. */
function readScheduledRuns(): Promise<ScheduleJobSummaryAnswer[] | null> {
	scheduledRead ??= (async () => {
		try {
			const jobs = (await operator.scheduleJobs())?.jobs ?? null
			noteWaitingRuns(jobs)
			await countScheduledRuns(jobs)
			return jobs
		} catch (error) {
			await countScheduledRuns(null)
			throw error
		}
	})().finally(() => {
		scheduledRead = undefined
	})
	return scheduledRead
}
/** The newest facts before a quit or an update is decided. A slow engine is not waited for. */
function lookAtScheduledRuns(): Promise<void> {
	// A quit or a restart waits for this answer.
	frontFirst.release()
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, 3_000)
		void readScheduledRuns()
			.catch(() => undefined)
			.finally(() => {
				clearTimeout(timer)
				resolve()
			})
	})
}
/** What a restart is decided on: the scheduler's runs and the projects' threads, asked now. */
async function lookBeforeRestart(): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined
	// An engine that is slow to answer is not waited for: what it said last stands.
	const threads = Promise.race([
		operator.refreshThreadWork(),
		new Promise<void>((resolve) => {
			timer = setTimeout(resolve, 3_000)
		}),
	]).finally(() => clearTimeout(timer))
	await Promise.all([lookAtScheduledRuns(), threads, closeEmptyQuickEntry()])
}
/** A page of this app, asked one thing. `unanswered` is the answer of one that says nothing in time. */
async function askPage(
	window: BrowserWindow,
	expression: string,
	unanswered: unknown,
	limit = 1_000,
): Promise<unknown> {
	let timer: ReturnType<typeof setTimeout> | undefined
	return Promise.race([
		window.webContents.executeJavaScript(expression).catch(() => unanswered),
		new Promise<unknown>((resolve) => {
			timer = setTimeout(() => resolve(unanswered), limit)
		}),
	]).finally(() => clearTimeout(timer))
}
/**
 * The Quick Entry box stays, hidden, when the person clicks elsewhere. One with nothing in it keeps
 * nothing, so it closes and holds no restart. A box that does not answer is taken to hold words.
 */
async function closeEmptyQuickEntry(): Promise<void> {
	const window = quickEntryWindow
	if (!window || window.isDestroyed() || window.isVisible() || window.webContents.isLoading())
		return
	// Out of sight only while a picture for it is being taken.
	if (takingPicture) return
	const empty = await askPage(window, 'window.holdsNothing()', false)
	if (empty === true && quickEntryWindow === window && !window.isVisible()) closeQuickEntry()
}
async function countScheduledRuns(jobs: readonly ScheduleJobSummaryAnswer[] | null) {
	// The scheduler could not be read: the last count stands. Zero would claim that nothing runs.
	if (!jobs) return
	let working = jobs.filter((job) => job.activeRun?.status === 'running').length
	// A run recorded as working with no scheduler alive is a record nobody has closed yet. Only an
	// answer can say that: without one the run stays counted, and whose it is stays as last known.
	if (working > 0) {
		// Counted before the lookup: a slow answer must not hide a run that was just reported.
		countRuns(working)
		// The app's own scheduler counts as much as the background service does.
		const service = await operator.scheduleService().catch(() => null)
		if (service) {
			if (service.status !== 'running' && !service.scheduling) working = 0
			scheduledRunsOwn = service.status !== 'running'
		}
	}
	countRuns(working)
}
function countRuns(working: number): void {
	if (working === scheduledRunsWorking) return
	scheduledRunsWorking = working
	sleepGuard.update()
}
const sleepGuard = new SleepGuard(
	{
		start: (type) => powerSaveBlocker.start(type),
		stop: (id) => powerSaveBlocker.stop(id),
		isStarted: (id) => powerSaveBlocker.isStarted(id),
	},
	{
		onBattery: () => powerMonitor.isOnBatteryPower(),
		subscribe: (listener) => {
			powerMonitor.on('on-battery', listener)
			powerMonitor.on('on-ac', listener)
			return () => {
				powerMonitor.off('on-battery', listener)
				powerMonitor.off('on-ac', listener)
			}
		},
	},
	// A thread or a scheduled run at work keeps the computer awake like a reply does.
	() => operator.runningReplies() + operator.threadsAtWorkTotal() + scheduledRunsWorking,
	() => {
		const settings = settingsStore.get()
		return {
			appOpen: settings.keepAwakeAppOpen,
			whileWorking: settings.keepAwakeWhileWorking,
			onBattery: settings.keepAwakeOnBattery,
		}
	},
)
const meteredWatch = new MeteredWatch({
	...(process.platform === 'win32' ? { query: windowsCostQuery(process.env.SystemRoot) } : {}),
	every: (ms, run) => {
		const timer = setInterval(run, ms)
		timer.unref()
		return () => clearInterval(timer)
	},
	// A connection that stops being metered lets a waiting update start.
	onChange: () => {
		updates.autoDownloadChanged()
		engineDelivery?.settingChanged()
	},
})
/** Whether downloads Namzu starts by itself wait now: the person asked, and the connection is metered. */
function downloadsPaused(): boolean {
	return settingsStore.get().pauseOnMetered && meteredWatch.state() === 'metered'
}
/**
 * A scheduled run holds the computer awake from its own process, which reads the engine's settings
 * and not this app's: the two sleep switches are written there too. An engine without the setting is
 * left alone.
 */
async function shareKeepAwake(values: Record<string, boolean>, onlyUnsaved = false): Promise<void> {
	try {
		const view = await operator.configSettings()
		for (const [path, value] of Object.entries(values)) {
			if (!view.descriptors.some((item) => item.path === path)) continue
			if (onlyUnsaved && view.settings.some((item) => item.path === path && item.set)) continue
			await operator.setConfigSetting(path, value)
		}
	} catch (error) {
		diagnostics.record('ipc_failed', { operation: 'keepAwake', error })
	}
}
function applyAppZoom(window: BrowserWindow): void {
	if (window.isDestroyed()) return
	window.webContents.setZoomFactor(settingsStore.get().appZoom / 100)
}
/**
 * A zoom key. In one of Namzu's windows it moves the saved zoom; in another page that has the
 * keys, such as a site in the Browser pane, it zooms that page as it always did.
 */
function zoomKey(step: 'in' | 'out' | 'reset'): void {
	const focused = allWebContents.getFocusedWebContents()
	if (!focused) return
	const own = windows
		.entries()
		.some(([, window]) => !window.isDestroyed() && window.webContents === focused)
	if (!own) {
		focused.setZoomLevel(
			step === 'reset' ? 0 : focused.getZoomLevel() + (step === 'in' ? 0.5 : -0.5),
		)
		return
	}
	try {
		settingsStore.set({
			appZoom: step === 'reset' ? 100 : zoomedByKey(settingsStore.get().appZoom, step),
		})
	} catch (error) {
		diagnostics.record('ipc_failed', { operation: 'setSettings', error })
	}
}
let revertingLoginItem = false
function osRowsChanged(settings: DesktopSettings, previous: DesktopSettings): void {
	// The put-back after a refusal is not a new request: it must not wipe the refusal line.
	if (settings.runOnStartup !== previous.runOnStartup && canStartAtLogin && !revertingLoginItem) {
		const result = applyLoginItem(loginItemApi, settings.runOnStartup, process.platform)
		loginItemProblem = result.problem
		// The system's answer is the truth: a refused change puts the saved wish back.
		if (result.enabled !== settings.runOnStartup)
			queueMicrotask(() => {
				revertingLoginItem = true
				try {
					settingsStore.set({ runOnStartup: result.enabled })
				} catch (error) {
					diagnostics.record('ipc_failed', { operation: 'loginItem', error })
				} finally {
					revertingLoginItem = false
				}
			})
	}
	const awake: Record<string, boolean> = {}
	if (settings.keepAwakeWhileWorking !== previous.keepAwakeWhileWorking)
		awake['keepAwake.scheduledRuns'] = settings.keepAwakeWhileWorking
	if (settings.keepAwakeOnBattery !== previous.keepAwakeOnBattery)
		awake['keepAwake.onBattery'] = settings.keepAwakeOnBattery
	if (Object.keys(awake).length > 0) void shareKeepAwake(awake)
	if (settings.systemTray !== previous.systemTray)
		void trayController.sync(settings.systemTray, trayName(process.platform))
	if (
		settings.quickEntryShortcut !== previous.quickEntryShortcut ||
		settings.miniWindowShortcut !== previous.miniWindowShortcut ||
		settings.voiceShortcut !== previous.voiceShortcut ||
		settings.controlBarShortcut !== previous.controlBarShortcut ||
		settings.controlStopShortcut !== previous.controlStopShortcut ||
		settings.controlVoiceShortcut !== previous.controlVoiceShortcut ||
		settings.dictateAnywhereShortcut !== previous.dictateAnywhereShortcut ||
		settings.dictateAnywhereHoldKey !== previous.dictateAnywhereHoldKey
	)
		syncShortcuts()
	sleepGuard.update()
	if (settings.pauseOnMetered !== previous.pauseOnMetered) {
		updates.autoDownloadChanged()
		engineDelivery?.settingChanged()
	}
}
const pendingEntries = new PendingQueue()
let quickEntryWindow: BrowserWindow | undefined
function closeQuickEntry(): void {
	const window = quickEntryWindow
	quickEntryWindow = undefined
	if (window && !window.isDestroyed()) window.close()
}
/** Out of sight, with its words and files kept for the next time. */
function hideQuickEntry(): void {
	if (quickEntryWindow && !quickEntryWindow.isDestroyed()) quickEntryWindow.hide()
}
/** The app's own face as a data address (a data page cannot reach the app's files); undefined when it is missing. */
function quickEntryFont(): string | undefined {
	try {
		const bytes = readFileSync(join(here, '../renderer/fonts/Geist-wght.woff2'))
		return `data:font/woff2;base64,${bytes.toString('base64')}`
	} catch {
		return undefined
	}
}
/** Where each window says a new conversation from it would be, and what the last one said. */
const quickDestinations = new Map<string, string | null>()
let lastQuickDestination: string | null | undefined
/** The project a Quick Entry conversation can be started in now, if it can. */
function quickEntryProject(id: string): ProjectView | undefined {
	return operator
		.projectsForWindow()
		.find(
			(project) =>
				project.id === id && !project.palId && project.trusted && project.status !== 'error',
		)
}
/** What the box shows and sends: the place New conversation would use in the window in front. */
function quickEntryDestination(): { id?: string | null; label: string } {
	const open = windows.entries()
	const target = pickWindowTarget(open, windowFocusOrder, workspace.pendingNativeWindows())
	const said = quickDestinations.get(open.find(([, window]) => window === target)?.[0] ?? '')
	const id = said === undefined ? lastQuickDestination : said
	if (id === null) return { id, label: 'New conversation with no project' }
	const project = id === undefined ? undefined : quickEntryProject(id)
	return project
		? { id: project.id, label: `New conversation in ${project.name}` }
		: { label: 'New conversation' }
}
/** A picture for Quick Entry is being taken. */
let takingPicture = false
/** The box was put out of sight for the sheet, not by the person. */
let boxSteppedAside = false
/**
 * The applications a picture for Quick Entry leaves out: those of the project its words will go
 * to, which it keeps while it holds words, and of the one a new conversation would be in now.
 */
async function quickEntryDeniedApps(): Promise<readonly string[]> {
	const box = quickEntryWindow
	let held: unknown
	if (box && !box.isDestroyed()) {
		const unanswered = Symbol()
		held = await askPage(box, 'window.destinationId()??null', unanswered, 5_000)
		// Not knowing where the words go is not knowing whose list applies.
		if (held === unanswered) throw new Error('Quick Entry did not say where its words go.')
	}
	const ids = new Set(
		[held, quickEntryDestination().id].filter((id): id is string => typeof id === 'string'),
	)
	if (ids.size === 0) return deniedAppsIn(await operator.configSettings())
	const lists = await Promise.all([...ids].map((id) => projectDeniedApps(operator, id).read()))
	return [...new Set(lists.flat())]
}
const screenPicture = createScreenPicture({
	denied: quickEntryDeniedApps,
	own: ownAppNames,
	// Not for a box that was closed or left while the windows were being read.
	beforeSelect: () => {
		if (!quickEntryWindow || quickEntryWindow.isDestroyed() || !quickEntryWindow.isVisible())
			return false
		hideQuickEntry()
		boxSteppedAside = true
		return true
	},
	preload: join(here, '../capture-overlay-preload.cjs'),
	scripted: () =>
		testProfile === undefined || app.isPackaged ? undefined : process.env.NAMZU_CAPTURE_WINDOWS,
	onError: (error) => diagnostics.record('ipc_failed', { operation: 'screenPicture', error }),
})
/** Offers the screenshots, and names the window in front once it is known. */
function offerScreenPictures(window: BrowserWindow): void {
	if (process.platform !== 'darwin' && process.platform !== 'win32') return
	const offer = (what: { window?: string }) =>
		window.isDestroyed()
			? undefined
			: window.webContents.executeJavaScript(`window.showCapture(${JSON.stringify(what)})`)
	void Promise.resolve(offer({}))
		.then(() => screenPicture.front())
		.then((front) => offer(front ? { window: front } : {}))
		.catch((error) => diagnostics.record('renderer_failed', { error }))
}
function showQuickEntry(window: BrowserWindow): void {
	const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
	window.setPosition(
		Math.round(display.workArea.x + (display.workArea.width - QUICK_ENTRY_SIZE.width) / 2),
		Math.round(display.workArea.y + display.workArea.height * 0.25),
	)
	window.show()
	window.focus()
	// The page keeps the destination its words were typed for; an empty box takes this one.
	void window.webContents
		.executeJavaScript(`window.showDestination(${JSON.stringify(quickEntryDestination())})`)
		.catch((error) => diagnostics.record('renderer_failed', { error }))
	offerScreenPictures(window)
}
/**
 * The small box a global shortcut or the tray opens. Losing focus only hides it; Escape discards
 * what it holds, and sending it closes it.
 */
function openQuickEntry(): void {
	frontFirst.release()
	// The box comes back by itself once the picture is taken.
	if (takingPicture) return
	if (quickEntryWindow && !quickEntryWindow.isDestroyed()) {
		// Still loading: it shows itself when it is ready.
		if (quickEntryWindow.webContents.isLoading()) return
		showQuickEntry(quickEntryWindow)
		return
	}
	const { width, height } = QUICK_ENTRY_SIZE
	const window = new BrowserWindow({
		width,
		height,
		useContentSize: true,
		frame: false,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		skipTaskbar: true,
		alwaysOnTop: true,
		transparent: false,
		show: false,
		// On a Mac a panel comes up over whatever is open, and the app it covers stays the active one.
		...(process.platform === 'darwin'
			? { type: 'panel' as const, hiddenInMissionControl: true }
			: {}),
		title: brandWords('Namzu Quick Entry'),
		webPreferences: {
			preload: join(here, '../quick-entry-preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
			// The box grows with its words and files.
			enablePreferredSizeMode: true,
		},
	})
	quickEntryWindow = window
	window.setMenuBarVisibility(false)
	// Brought back where the person is now, not where it was left.
	if (process.platform === 'darwin') window.setAlwaysOnTop(true, 'pop-up-menu')
	if (process.platform !== 'win32') showOnEveryDesktop(window)
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.webContents.on('will-navigate', (event) => event.preventDefault())
	window.webContents.on('preferred-size-changed', (_event, size) => {
		if (window.isDestroyed()) return
		const wanted = Math.min(QUICK_ENTRY_MAX_HEIGHT, Math.max(height, Math.ceil(size.height)))
		if (window.getContentSize()[1] !== wanted) window.setContentSize(width, wanted)
	})
	window.once('ready-to-show', () => {
		if (window.isDestroyed()) return
		showQuickEntry(window)
	})
	window.on('blur', () => {
		if (quickEntryWindow === window) window.hide()
	})
	window.on('closed', () => {
		if (quickEntryWindow === window) quickEntryWindow = undefined
	})
	// A page that is gone cannot be shown again with its words; the next call makes a new box.
	window.webContents.on('render-process-gone', () => {
		if (quickEntryWindow === window) closeQuickEntry()
	})
	void window
		.loadURL(quickEntryUrl({ appearance: heardAppearance, fontData: quickEntryFont() }))
		.catch((error) => {
			diagnostics.record('renderer_load_failed', { error })
			if (quickEntryWindow === window) closeQuickEntry()
		})
}
/** The shortcut: hides the box when it is up, keeping what it holds, and brings it back otherwise. */
function toggleQuickEntry(): void {
	if (quickEntryWindow && !quickEntryWindow.isDestroyed() && quickEntryWindow.isVisible())
		hideQuickEntry()
	else openQuickEntry()
}
const DOCUMENTATION_URL = 'https://github.com/bahadirarda/namzu#readme'
const REPORT_PROBLEM_URL = 'https://github.com/bahadirarda/namzu/issues/new/choose'
/** A Help menu row that is a web page: nothing is sent by opening it. */
function openHelpPage(url: string): void {
	void shell.openExternal(url).catch(() => undefined)
}
/** A menu or tray row: done in a main window, opening one when there is none. Never in Quick Entry. */
function runMenuCommand(command: MenuCommand): void {
	pendingEntries.addCommand(command)
	deliverPending()
}
/** Whether each window can go back or forward, as it last said. */
const historyStates = new Map<string, { back: boolean; forward: boolean }>()
/** What each window last said its File menu can close and step through. */
const tabMenuStates = new Map<string, TabMenuState>()
/** The File menu as it was last built, so it is built again only when that answer changes. */
let tabMenuBuilt = ''
function tabMenuState(): TabMenuState {
	const open = windows.entries()
	const target = pickWindowTarget(open, windowFocusOrder, workspace.pendingNativeWindows())
	const id = open.find(([, window]) => window === target)?.[0] ?? ''
	return tabMenuStates.get(id) ?? { several: false }
}
/** The panels each window last said it can show, for the View menu. */
const paneMenuStates = new Map<string, PaneMenuState>()
/** The panels the built menu's rows were made for. */
let paneMenuBuilt = '{}'
function paneMenuState(): PaneMenuState {
	const open = windows.entries()
	const target = pickWindowTarget(open, windowFocusOrder, workspace.pendingNativeWindows())
	return paneMenuStates.get(open.find(([, window]) => window === target)?.[0] ?? '') ?? {}
}
/** What the built menu's rows depend on in the window a command would go to. */
const commandMenuState = () => JSON.stringify([tabMenuState(), paneMenuState()])
/** The Back and Forward rows answer for the window a command would go to. */
function applyHistoryMenu(): void {
	// Only a Mac shows the native File menu; its rows come and go with the tabs of that window.
	// Elsewhere the same menu is what the window's own draws, so its panel rows are kept current too.
	if (
		process.platform === 'darwin'
			? commandMenuState() !== tabMenuBuilt
			: JSON.stringify(paneMenuState()) !== paneMenuBuilt
	)
		refreshCommandMenu?.()
	const menu = Menu.getApplicationMenu()
	const back = menu?.getMenuItemById(HISTORY_BACK_MENU_ID)
	const forward = menu?.getMenuItemById(HISTORY_FORWARD_MENU_ID)
	if (!back || !forward) return
	const open = windows.entries()
	const target = pickWindowTarget(open, windowFocusOrder, workspace.pendingNativeWindows())
	const state = historyStates.get(open.find(([, window]) => window === target)?.[0] ?? '')
	back.enabled = state?.back === true
	forward.enabled = state?.forward === true
}
/** Bring an app window forward and tell it something is waiting; a window not open yet asks on its own. */
function deliverPending(): void {
	const target = showMainWindow()
	// What waits is for the window brought forward; with none open yet, for the first to ask.
	pendingEntries.aim(windows.entries().find(([, window]) => window === target)?.[0])
	if (!target) return
	try {
		target.webContents.send('namzu:event', { kind: 'pending-entry' })
	} catch (error) {
		diagnostics.record('renderer_failed', { error })
	}
}
const shortcuts = new ShortcutController(
	{
		register: (accelerator, run) =>
			globalShortcut.register(accelerator, () => {
				frontFirst.release()
				run()
			}),
		unregister: (accelerator) => globalShortcut.unregister(accelerator),
		reserved: (slot, accelerator) =>
			keptForComputerUse(slot, accelerator, settingsStore.get(), process.platform) ??
			(process.platform === 'darwin' &&
			(slot === 'controlBar' ||
				slot === 'controlStop' ||
				slot === 'controlVoice' ||
				slot === 'dictateAnywhere')
				? macSystemShortcuts.reserved(accelerator)
				: undefined),
	},
	{
		quickEntry: toggleQuickEntry,
		miniWindow: () => miniWindow?.toggle(),
		voice: () => {
			pendingEntries.addVoice()
			deliverPending()
		},
		controlBar: () => {
			if (!working.bar?.shortcut()) openNewBar()
		},
		controlStop: () => {
			working.bar?.stopAll()
			working.pill?.stopRuns()
		},
		controlVoice: () => {
			if (working.bar?.talk()) return
			// The bar keeps the request; the app window opens one for the project it shows.
			pendingEntries.addComputerUse()
			deliverPending()
		},
		dictateAnywhere: () => dictateAnywhere().press(),
	},
)
/** Brings the app forward on one setting. */
function showSettingsAt(wanted: PendingSettings): void {
	const target = showMainWindow()
	if (target && !target.webContents.isLoading()) {
		target.webContents.send('namzu:event', {
			kind: 'open-settings',
			...wanted,
		} satisfies DesktopEvent)
		return
	}
	// A window still opening hears no event: it asks for this once it is up.
	pendingEntries.addSettings(wanted)
	pendingEntries.aim(windows.entries().find(([, window]) => window === target)?.[0])
}
/** With no bar yet, the app window opens one for the project it shows. */
function openNewBar(): void {
	pendingEntries.addComputerUse()
	deliverPending()
}
/** The Mac helper's place in the Dock: held from when the person opens computer use, until they quit
 * it there, the helper goes or this app ends. */
let helperDock: (() => void) | undefined
/** Stop of all computer use: voice, typing, clicking and every reply that was using the computer.
 * Resolves once the engines have answered. */
function stopComputerUse(): Promise<unknown> | undefined {
	working.bar?.stopAll()
	return working.pill?.stopAll()
}
/** As a Quit of the helper: everything stops and the bar, with its microphone, is closed. */
function endComputerUse(): Promise<unknown> | undefined {
	const stopped = stopComputerUse()
	working.bar?.close()
	return stopped
}
function holdHelperDock(): void {
	if (process.platform !== 'darwin' || helperDock || quitting) return
	const release = holdMacDock({
		env: { ...process.env, NAMZU_HOME: namzuHome() },
		// Never the app window: the keyboard stays with the person's own.
		show: () => working.bar?.show(),
		stop: (quit) => {
			if (!quit) {
				void stopComputerUse()
				return
			}
			helperDock = undefined
			// The helper ends once it is let go of.
			void Promise.resolve(endComputerUse()).finally(() => release?.())
		},
		ended: (held) => {
			if (helperDock !== release) return
			helperDock = undefined
			// It went without a Quit of its own, as when it is ended from outside.
			if (held && !quitting) void endComputerUse()
		},
	})
	helperDock = release
}
const macSystemShortcuts = new MacSystemShortcuts((asked) =>
	readMacSystemShortcuts(asked, { env: { ...process.env, NAMZU_HOME: namzuHome() } }),
)
/** The bar has work or voice under way. The stop key is held then, and while anything uses the computer. */
let controlBarRunning = false
function syncShortcuts(): void {
	// A quit has let go of every key; what ends after it must not take one again.
	if (quitting) return
	const settings = settingsStore.get()
	const mac = process.platform === 'darwin'
	const controlBar = (mac && settings.controlBarShortcut) || ''
	const controlStop = (mac && settings.controlStopShortcut) || ''
	// The bar's voice, without a shared screen, is on Windows too.
	const controlVoice =
		((mac || process.platform === 'win32') && settings.controlVoiceShortcut) || ''
	// Speaking into another app is on Windows too.
	const dictate = (dictates(process.platform) && settings.dictateAnywhereShortcut) || ''
	const hold = holdKeyOf(process.platform, settings.dictateAnywhereHoldKey)
	if (dictate || hold) prepareDictation()
	else dictation?.cancel()
	syncHoldKey(hold)
	const apply = () =>
		shortcuts.sync({
			quickEntry: settings.quickEntryShortcut,
			miniWindow: settings.miniWindowShortcut ?? '',
			voice: settings.voiceShortcut,
			controlBar,
			controlStop: controlBarRunning || computerRuns.length > 0 ? controlStop : '',
			controlVoice,
			dictateAnywhere: dictate,
		})
	apply()
	// What macOS uses itself is read once for each choice, and the keys are taken after that.
	if (!mac) return
	void macSystemShortcuts
		.check([controlBar, controlStop, controlVoice, dictate])
		.then((learned) => {
			if (!learned) return
			syncShortcuts()
			working.bar?.refresh()
			// A page that says whether the keys are held reads that again.
			windows.fanout({ kind: 'settings', settings: settingsStore.get() }, (error) =>
				diagnostics.record('renderer_failed', { error }),
			)
		})
}
function controlStopKeys(): string | undefined {
	return shortcuts.state('controlStop').registered
		? shortcutLabel(settingsStore.get().controlStopShortcut ?? '', true)
		: undefined
}
let canOpenMainWindow = false
const windowFocusOrder = new Map<string, number>()
let windowFocusSequence = 0

/** The person asks for the app from outside its windows: a menu, the tray, a notice, a link or a file. */
function showMainWindow(): BrowserWindow | undefined {
	frontFirst.release()
	return bringMainWindow()
}
/** Bring the last focused workspace forward, or reopen the saved workspace after close. */
function bringMainWindow(): BrowserWindow | undefined {
	if (!canOpenMainWindow || quitting || stopped) return
	return openMainWindow({
		windows: windows.entries(),
		pending: workspace.pendingNativeWindows(),
		focusOrder: windowFocusOrder,
		create: () => {
			const saved = workspace.persisted().windows[0]
			// A window that was just closed still holds its id until its closed event arrives, and the
			// same id cannot be registered twice: wait for it, then look again (a window may exist by then).
			if (saved && windows.entries().some(([id]) => id === saved.id)) {
				windows.whenFree(saved.id, () => void bringMainWindow())
				return
			}
			void createWindow(saved?.id, saved?.bounds).catch((error) =>
				diagnostics.record('startup_failed', { error }),
			)
		},
	})
}
/** What the system says about Namzu's notifications; false where it cannot be read. */
async function systemBlocksNotifications(): Promise<boolean> {
	if (process.platform === 'win32') return windowsNotificationsBlocked(APP_USER_MODEL_ID)
	// Only a packed app carries the library; one run from source says nothing.
	if (process.platform === 'darwin' && app.isPackaged)
		return macNotificationsBlocked(join(process.resourcesPath, 'native', MAC_NOTIFICATION_LIBRARY))
	return false
}
async function osState(): Promise<OsState> {
	await trayController.settled()
	// The system's answer is the truth: a startup entry changed outside Namzu is adopted as the wish.
	const startupNow = canStartAtLogin ? readLoginItem(loginItemApi) : undefined
	if (startupNow !== undefined && startupNow !== settingsStore.get().runOnStartup)
		try {
			settingsStore.set({ runOnStartup: startupNow })
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'loginItem', error })
		}
	const tray = trayController.problem()
	return {
		platform: process.platform,
		...(canStartAtLogin
			? {
					loginItem: {
						enabled: readLoginItem(loginItemApi),
						...(loginItemProblem ? { problem: loginItemProblem } : {}),
					},
				}
			: {}),
		tray: { shown: trayController.shown(), ...(tray ? { problem: tray } : {}) },
		shortcuts: {
			quickEntry: shortcuts.state('quickEntry'),
			miniWindow: shortcuts.state('miniWindow'),
			voice: shortcuts.state('voice'),
			...(process.platform === 'darwin'
				? {
						controlBar: shortcuts.state('controlBar'),
						controlStop: shortcuts.state('controlStop'),
					}
				: {}),
			...(process.platform === 'darwin' || process.platform === 'win32'
				? {
						controlVoice: shortcuts.state('controlVoice'),
						dictateAnywhere: shortcuts.state('dictateAnywhere'),
					}
				: {}),
		},
		...(meteredWatch.available() ? { metered: { state: meteredWatch.state() } } : {}),
		...((await systemBlocksNotifications()) ? { notificationsBlocked: true as const } : {}),
	}
}
/**
 * Speaking into any app (macOS and Windows). Its pill and its take are made at the first press; the
 * helper is built as soon as a key is chosen, so that the first press does not wait for it.
 */
let dictation: DictateAnywhere | undefined
let dictationPill: DictatePill | undefined
let dictationHelper: DictationHelper | undefined
let dictationPreparing: Promise<void> | undefined
const dictationSystem: DictationSystem = {
	platform: process.platform,
	env: () => ({ ...process.env, NAMZU_HOME: namzuHome() }),
	executable: () => helperPath(),
	version: app.getVersion(),
}
function otherAppHelper(): DictationHelper | undefined {
	dictationHelper ??= createDictationHelper(dictationSystem)
	return dictationHelper
}
function prepareDictation(): void {
	const helper = otherAppHelper()
	if (!helper || dictationPreparing) return
	dictationPreparing = helper.prepare().then((ready) => {
		// A key that waited for the helper to say what macOS uses is taken now.
		if (ready) syncShortcuts()
		else dictationPreparing = undefined
	})
}
/** The clean-up of what was said, while it is on: for other apps and the message box alike. */
function dictationCleanup(): DictationTidy | undefined {
	if (!settingsStore.get().dictationCleanup) return
	return (text, signal) =>
		tidyDictation(
			text,
			signal,
			(said) => operator.tidyDictatedText(said, settingsStore.get().dictationWords ?? []),
			(error) =>
				diagnostics.record('ipc_failed', {
					operation: 'dictationCleanup',
					error,
				}),
		)
}
/** The key held to speak; it is watched only while one is chosen. */
let dictationHold: HoldKey | undefined
function syncHoldKey(key: DictationHoldKey | undefined): void {
	if (key)
		dictationHold ??= new HoldKey({
			watch: (chosen, said) => watchDictationKey(dictationSystem, chosen, said),
			dictation: dictateAnywhere(),
		})
	dictationHold?.sync(key)
}
function dictateAnywhere(): DictateAnywhere {
	if (dictation) return dictation
	const pill = new DictatePill({
		page,
		listening: () => dictation?.listening === true,
		askMicrophone,
		opened: (take) => dictation?.captureOpened(take),
		audio: (take, samples) => dictation?.audio(take, samples),
		ended: (take) => dictation?.captureEnded(take),
		failed: (take, kind) => dictation?.captureFailed(take, kind),
		gone: () => dictation?.pageGone(),
		settings: () => dictation?.openSettings(),
	})
	dictationPill = pill
	const record = (operation: string, error: unknown) =>
		diagnostics.record('ipc_failed', { operation, error })
	dictation = new DictateAnywhere({
		helper: otherAppHelper(),
		ownPid: process.pid,
		async own() {
			const window = BrowserWindow.getFocusedWindow()
			if (!window || window.isDestroyed()) return
			const focused = () => allWebContents.getFocusedWebContents() ?? window.webContents
			const page = focused()
			return ownDictationField(
				page,
				() => BrowserWindow.getFocusedWindow() === window && focused() === page,
			)
		},
		engineReady: async () => (await localListening.state()).installation === 'ready',
		microphoneBusy: () =>
			voiceInput.holdsMicrophone || working.bar?.holdsMicrophone === true || recording.narrating,
		openSession({ words, failed }) {
			frontFirst.release()
			const session = new VoiceSession({
				detector: new LocalVoiceActivityDetector(localListening),
				recognizer: new LocalSpeechRecognizer(localListening),
				onPhase: () => {},
				onUtterance: () => {},
				onWords: words,
				onFailure: failed,
			})
			session.start()
			return session
		},
		deniedApps: () => {
			// The list of the project the person last worked in, with the computer's and their own.
			const target = pickWindowTarget(windows.entries(), windowFocusOrder, [])
			return deniedListFor(windows.entries().find(([, window]) => window === target)?.[0]).read()
		},
		copy: async (text) => clipboard.writeText(text),
		show: (view) => pill.show(view),
		holdEscape(pressed) {
			if (!globalShortcut.register('Escape', pressed)) return () => {}
			return () => globalShortcut.unregister('Escape')
		},
		openVoiceSettings: () => showSettingsAt({ section: 'desktop', focusId: 'voice-input' }),
		openAccessibilitySettings: () =>
			void shell.openExternal(ACCESSIBILITY_SETTINGS).catch((error) => record('dictate', error)),
		microphone: () => settingsStore.get().microphone || undefined,
		cleanup: dictationCleanup,
		muteSound: () => settingsStore.get().dictationMutesSound !== false,
		sounds: () => settingsStore.get().screenTaskVoiceSounds !== false,
		endSound: () => pill.endSound(),
		record,
	})
	return dictation
}
const voiceInput = new VoiceInputManager({
	conversation: {
		activity: (sessionId) => operator.voiceActivity(sessionId),
		cancel: stopReply,
		dropSpoken: (sessionId) => operator.dropSpoken(sessionId),
		sendSpoken: async (sessionId, text) => {
			personWrote(sessionId)
			await operator.sendSpoken(sessionId, text)
		},
	},
	createAdapters: () => ({
		detector: new LocalVoiceActivityDetector(localListening),
		recognizer: new LocalSpeechRecognizer(localListening),
	}),
	assertOwner: assertVoiceOwner,
	deliver: (windowId, event) => {
		const window = windows.entries().find(([id]) => id === windowId)?.[1]
		if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
			window.webContents.send('namzu:voice-input-event', event)
	},
	engineState: () => localListening.state(),
	cleanup: dictationCleanup,
	record: (operation, error) => diagnostics.record('ipc_failed', { operation, error }),
})
localListening.subscribe((event) => {
	observeListeningFailure(
		event.state.error,
		event.state.installation === 'failed' ? 'localListeningInstall' : 'localListeningState',
	)
	for (const [, window] of windows.entries())
		if (!window.isDestroyed()) window.webContents.send('namzu:local-listening-event', event)
	voiceInput.noteEngine(event.state)
	noteListeningInstallation(event.state.installation)
	if (event.state.installation !== 'ready') working.bar?.interruptVoice(true)
	if (event.state.installation !== 'ready') dictation?.cancel()
})
// Changes are told above. This is what is there at the start; a failure leaves the choice as saved.
void localListening.state().then(
	(state) => noteListeningInstallation(state.installation),
	() => undefined,
)
/**
 * Record your screen. A recording lives in this process's memory: the pictures, the controls the
 * person used and their words reach no file, and no window sees them until Send on the review sheet.
 */
const recording = new RecordingHost({
	settings: () => settingsStore.get(),
	saveSettings: (patch) => settingsStore.set(patch),
	listening: localListening,
	broadcast: (notice, only) => {
		for (const [, window] of windows.entries())
			if (
				!window.isDestroyed() &&
				!window.webContents.isDestroyed() &&
				(only === undefined || window.webContents.id === only)
			)
				window.webContents.send('namzu:recording-notice', notice)
	},
	openSettings: () => showMainWindow(),
	fake: testProfile !== undefined && process.env.NAMZU_RECORDING_FAKE === '1',
	// The list the project of the window's conversation reads; without one, any project's engine
	// still reads the person's own and the computer's.
	deniedList: (contents) =>
		deniedListFor(windows.entries().find(([, window]) => window.webContents.id === contents)?.[0]),
})
/** The Denied apps that hold for what was asked in this window. */
function deniedListFor(windowId: string | undefined): DeniedList {
	const shown = workspace.snapshot().windows.find((window) => window.id === windowId)
	const projects = operator.listProjects().filter((project) => project.trusted && !project.palId)
	// The pane it was asked from: what its window says a new conversation there would be in, a
	// draft included, or else its focused group. Another group's project only where neither names
	// one that can be read.
	const groups = workspaceGroups(shown?.root ?? null)
	const focused = groups.find((group) => group.id === shown?.focusedGroupId)
	const projectId =
		[
			quickDestinations.get(windowId ?? ''),
			...[...(focused ? [focused] : []), ...groups].map((group) =>
				operator.projectOfConversation(group.activeTabId),
			),
		].find((id) => projects.some((project) => project.id === id)) ?? projects[0]?.id
	if (!projectId) return ownDeniedApps(join(namzuHome(), 'config.yaml'))
	const list = projectDeniedApps(operator, projectId)
	// The conversation in front can be another project's than where a new one would start, as when
	// its engine is unavailable: its list holds too.
	const front = focused && operator.projectOfConversation(focused.activeTabId)
	return front !== projectId && projects.some((project) => project.id === front)
		? bothDenied(list, projectDeniedApps(operator, front as string))
		: list
}
app.on('browser-window-created', (_event, window) => recording.watchWindow(window))
/** `NAMZU_HOME`, default `~/.namzu`: where the command line keeps conversations and its trust list. */
function namzuHome(): string {
	const configured = process.env.NAMZU_HOME
	return configured ? resolve(configured) : join(app.getPath('home'), '.namzu')
}
const terminalStore = new TerminalTabStore(
	join(app.getPath('userData'), 'terminal-tabs.json'),
	(error, operation) =>
		diagnostics.record('ipc_failed', { operation: `terminalTabs.${operation}`, error }),
)
const sendTerminalEvent = (windowId: string, event: TerminalEvent): void => {
	const target = windows.entries().find(([id]) => id === windowId)?.[1]
	try {
		if (target && !target.isDestroyed() && !target.webContents.isDestroyed())
			target.webContents.send('namzu:terminal-event', event)
	} catch (error) {
		diagnostics.record('renderer_failed', { error })
	}
}
const terminals = new TerminalHub({
	projectHost: (projectId) => operator.terminalHost(projectId),
	folderPresent: (folder) => existsSync(folder),
	folderGone: (conversationId): void => operator.noteWorktreeGone(conversationId),
	createClient: (connection) => new TerminalHostClient(connection),
	settings: () => settingsStore.get(),
	shellEnvironment: () => shellEnvironment(),
	engineHost: async (engine) => {
		// A tab that runs Namzu's own command line runs the engine chosen now, and holds its folder.
		const lease = engine === 'namzu' && engineDelivery ? await engineDelivery.lease() : undefined
		return {
			...engineHost({
				execPath: process.execPath,
				...((lease?.entry ?? cliEntry) ? { cliEntry: lease?.entry ?? cliEntry } : {}),
				nodeArgs: desktopRuntimeNodeFlags(),
			}),
			...(lease ? { release: lease.release } : {}),
		}
	},
	publish: (tabs) =>
		windows.fanout({ kind: 'terminals', terminals: tabs }, (error) =>
			diagnostics.record('renderer_failed', { error }),
		),
	send: sendTerminalEvent,
	save: (tabs) => terminalStore.save(tabs),
	clock: {
		now: () => Date.now(),
		every: (ms, run) => {
			const timer = setInterval(run, ms)
			timer.unref()
			return () => clearInterval(timer)
		},
		after: (ms, run) => {
			const timer = setTimeout(run, ms)
			timer.unref()
			return () => clearTimeout(timer)
		},
	},
	onError: (error, operation) => diagnostics.record('ipc_failed', { operation, error }),
	onEnd: (info) => void engineUpdates.terminalEnded(info),
})
terminalTabsOpen = (projectId) => terminals.list().some((tab) => tab.projectId === projectId)
terminalTabsInUse = (projectId) => terminals.inUse(projectId)
terminalProjectsWorking = () => terminals.working()
const dataFolders = (): Record<DataFolderKind, string> => ({
	app: app.getPath('userData'),
	namzu: namzuHome(),
	diagnostics: diagnostics.directory,
	crashes: crashDirectory,
	speech: join(app.getPath('userData'), 'local-speech'),
})
const FOLDER_LABELS: Record<DataFolderKind, string> = {
	app: 'Desktop app data',
	namzu: 'Namzu home (conversations and trusted folders)',
	diagnostics: 'Diagnostic logs',
	crashes: 'Crash reports',
	speech: 'Downloaded voice',
}
function desktopInfo(): DesktopInfo {
	const folders = dataFolders()
	const separate = engineUpdates
		.state()
		.items.find((item) => item.id === 'namzu-cli' && !item.bundled && !item.missing)
	return {
		version: app.getVersion(),
		...readRuntimeVersions(cliEntry),
		...(separate?.installed ? { installedCliVersion: separate.installed } : {}),
		platform: `${process.platform} ${process.arch}`,
		folders: (Object.keys(folders) as DataFolderKind[]).map((kind) => ({
			kind,
			label: FOLDER_LABELS[kind],
			path: folders[kind],
		})),
	}
}
/** Opens one of the app's own folders. The renderer names a kind, never a path. */
async function openDataFolder(kind: unknown): Promise<void> {
	const folders = dataFolders()
	if (typeof kind !== 'string' || !Object.hasOwn(folders, kind)) throw new Error('Unknown folder.')
	const failure = await shell.openPath(folders[kind as DataFolderKind])
	if (failure) throw new ExpectedHostAnswer('This folder does not exist yet.')
}
function register(): void {
	let sequence = 0
	const clipboardWriter = new ClipboardTextWriter(
		(text) => clipboard.writeText(text),
		(payload) =>
			clipboard.write([
				new ClipboardItem({ 'text/plain': payload.text, 'text/html': payload.html }),
			]),
	)
	// In-memory partition (no `persist:`): isolated from the app's cookies and cache.
	const linkPreview = createLinkPreviewService({
		network: electronLinkPreviewNetwork(session.fromPartition('namzu-link-preview')),
	})
	const conversationReads = new Map<
		string,
		{ projectId: string; promise: ReturnType<Operator['openConversation']> }
	>()
	type WindowContext = { id: string; window: BrowserWindow }
	const readOwners = new Map<string, number>([
		['readGoal', 0],
		['secretPrompts', 0],
		['palCommunication', 0],
		['palInbox', 0],
		['draft', 0],
		['draftSettings', 0],
		['attachments', 0],
		['jobs', 0],
		['browserPane', 0],
		['autoVerify', 0],
		['devServers', 0],
		['devServerDetect', 0],
		['devServerLog', 0],
		['readJob', 0],
		['agentSupport', 0],
		['listAgents', 0],
		['readAgent', 0],
		['stopAgent', 0],
		['setThreadPaused', 0],
		['agentMessageSupport', 0],
		['sendAgent', 0],
		['contextUsage', 0],
		['setAutoCompact', 0],
		['harnesses', 1],
		['providers', 1],
		['readyConversation', 1],
		['firstRead', 1],
		['conversationMarkdown', 0],
		['undoStatus', 0],
		['undoPreview', 0],
		['turnRestoreSupport', 0],
		['listCommands', 1],
		['listMentions', 1],
		['locateFiles', 0],
		['toolOutput', 0],
		['earlierHistory', 0],
		['wholeMessage', 0],
		['readToolImage', 0],
		['readAttachmentImage', 0],
		['toolOutputSupported', 0],
		['models', 2],
		['modelSettings', 3],
		['plugins', 1],
		['attachTerminal', 0],
	])
	const writeOwners = new Map<string, number>([
		['updatePalPermission', 0],
		['createPalSubscription', 0],
		['disablePalSubscription', 0],
		['selectHarness', 0],
		['selectProvider', 0],
		['selectAuto', 0],
		['setPluginEnabled', 0],
		['pickAttachments', 0],
		['addAttachments', 0],
		['removeAttachment', 0],
		['replaceAttachment', 0],
		['moveAttachments', 0],
		['send', 0],
		['sendCurrent', 0],
		['restoreWorktree', 0],
		['continueInWorktree', 0],
		['spokenWorktree', 0],
		['retryTurn', 0],
		['retryLastTurn', 0],
		['stopHandoff', 0],
		['continueWithoutReply', 0],
		['reopenLastMessage', 0],
		['editLastMessage', 0],
		['takeBackMessage', 0],
		['undoTurn', 0],
		['rewindCode', 0],
		['prepareRewind', 0],
		['switchRewind', 0],
		['compactConversation', 0],
		['attachFileCopy', 0],
		['saveDraft', 0],
		['saveDraftSettings', 0],
		['voiceInputStart', 0],
		['voiceInputAudio', 0],
		['recordingSend', 0],
		['cancel', 0],
		['takeQueued', 0],
		['withdrawLiveInput', 0],
		['removeQueued', 0],
		['moveQueued', 0],
		['updateQueued', 0],
		['sendNow', 0],
		['resumeQueued', 0],
		['runInBackground', 0],
		['runShellCommand', 0],
		['stopShellCommand', 0],
		['dropReplacement', 0],
		['respondPermission', 0],
		['allowPermissionFolder', 0],
		['answerQuestion', 0],
		['answerSecret', 0],
		['revokeComputerApp', 0],
		['removeConversationAllow', 0],
		['stopJob', 0],
		['setAutoVerify', 0],
		['devServerRun', 0],
		['devServerStop', 0],
		['devServerAdd', 0],
		['devServerWake', 0],
		['skipWorkflowAgent', 0],
		['renameConversation', 0],
		['suggestConversationTitle', 0],
		['setConversationPinned', 0],
		['forkConversation', 0],
		['askSideChat', 0],
		['cancelSideChat', 0],
		['changeGoal', 0],
		['dismissGoalResume', 0],
		['writeTerminal', 0],
	])
	const catalogueActions = new Set([
		'renameConversation',
		'suggestConversationTitle',
		'setConversationPinned',
		'forkConversation',
		'continueInWorktree',
		'conversationMarkdown',
		// An archived conversation is read with no tab anywhere.
		'earlierHistory',
		'wholeMessage',
	])
	const globalWrites = new Set([
		'deleteWorktree',
		'openControlBar',
		'voiceModelAction',
		'macHelperPermissions',
		'macHelperAction',
		'customEndpointAction',
		'startProviderSignIn',
		'cancelProviderSignIn',
		'completeProviderSignIn',
		'signOutProvider',
		'setSettings',
		'scheduleAction',
		'scheduleServiceSet',
		'scheduleCreate',
		'scheduleConfirm',
		'scheduleAnswer',
		'scheduleForget',
		'scheduleEditReview',
		'scheduleEditSave',
		'scheduleEditDrop',
		'scheduleBackgroundAnswer',
		'removeProject',
		'archiveProjectChats',
		'setProjectPinned',
		'setProjectComputer',
		'chooseProjectFolder',
		'addProjectFiles',
		'confirmProjectFiles',
		'newProjectFolder',
		'renameProjectFile',
		'deleteProjectFile',
		'grantProjectFolder',
		'allowPermissionFolder',
		'allowProjectFolder',
		'setProjectStart',
		'removeProjectFolder',
		'pauseProject',
		'resumeProject',
		'renameProject',
		'saveProject',
		'locateProject',
		'restoreProject',
		'localSpeechUninstall',
		'localSpeechConfigure',
		'localSpeechInstall',
		'localListeningUninstall',
		'localListeningInstall',
		'createPal',
		'updatePal',
		'deletePal',
		'removeConversation',
		'moveConversations',
		'startPalComputer',
		'stopPalComputer',
		'rebootPalComputer',
		'takeOverPalComputer',
		'returnPalComputerControl',
		'palComputerInput',
		'openProject',
		'openChat',
		'openScheduledRun',
		'createProject',
		'trustFolder',
		'trustScannedFolders',
		'reconnectProject',
		'restartProject',
		'trustProject',
		'newConversation',
		'openOverview',
		'forkConversation',
		'restoreConversation',
		'deleteConversation',
		'startPalInbox',
	])
	/** What is asked about rows nobody is looking at: none of it needs their engine. */
	const listingActions: ReadonlySet<string> = new Set([
		'conversations',
		'olderConversations',
		'archivedConversations',
		'threadMarks',
		'markThread',
		'pullRequestMarks',
		'sidebarArrangement',
		'setSidebarArrangement',
		'setConversationUnread',
		'setPalUnread',
		// Read from the app's own records; the Scheduled page asks it of every project at once.
		'projectAccess',
		'firstRead',
		'readAhead',
	])
	/**
	 * What the app knows itself of a chat listed without an engine, and the chat's own words, which
	 * another engine may read: its engine is started, and these do not wait for it.
	 */
	const engineFollows: ReadonlySet<string> = new Set([
		'draft',
		'attachments',
		'unsentOfTab',
		'openConversation',
	])
	/**
	 * What a project's row does to the project as a whole, and the one setting of Project settings
	 * that only its engine can read: done once a start has brought it back.
	 */
	const wholeProjectActions: ReadonlySet<string> = new Set([
		'removeProject',
		'archiveProjectChats',
		'worktreeSetup',
	])
	/** What a window asks of the conversation a start brings back, before its project is there. */
	const restoredReads: ReadonlySet<string> = new Set([
		'openConversation',
		'readyConversation',
		'providers',
	])
	const registerHandler = (
		name: string,
		action: (context: WindowContext, args: unknown[]) => unknown,
	) => {
		ipcMain.handle(`namzu:${name}`, (event, ...args) =>
			// An expected condition answers as a value, so Electron logs no handler error.
			answerExpected(
				observeDesktopIpc(
					diagnostics,
					name,
					() => {
						const context = windows.authenticate(event, page)
						const writeIndex = writeOwners.get(name)
						if (writeIndex !== undefined || globalWrites.has(name))
							workspace.assertWindowWritable(context.id)
						if (globalWrites.has(name) && workspace.view(context.id).closingWindow)
							throw new ExpectedHostAnswer('This window is preparing to close.')
						const readIndex = readOwners.get(name)
						const owner = args[writeIndex ?? readIndex ?? -1]
						const projectOwner = projectDraftOwner(owner)
						if (projectOwner?.workspace) {
							if (projectOwner.workspace.windowId !== context.id)
								throw new ExpectedHostAnswer('This draft belongs to another window.')
							workspace.assertProjectDraft(
								context.id,
								projectOwner.workspace.groupId,
								writeIndex !== undefined,
							)
						}
						// A sidebar row has no tab anywhere. Only a tab in another window makes these
						// actions that window's to take; the operator adopts a tab-less conversation.
						const catalogueOnly =
							catalogueActions.has(name) &&
							typeof owner === 'string' &&
							!locateWorkspaceTab(workspace.snapshot(), owner)
						if (
							owner !== undefined &&
							!catalogueOnly &&
							!(typeof owner === 'string' && owner.startsWith('project:'))
						) {
							if (writeIndex !== undefined) workspace.assertOwner(context.id, owner)
							else if (readIndex !== undefined) workspace.assertReadable(context.id, owner)
						}
						if (name === 'moveAttachments') {
							const target = projectDraftOwner(args[1])
							if (!target?.workspace) workspace.assertOwner(context.id, args[1] as string)
							else if (target.workspace.windowId !== context.id)
								throw new ExpectedHostAnswer('This draft belongs to another window.')
							else workspace.assertProjectDraft(context.id, target.workspace.groupId, true)
						}
						// Something asked of a project that waits for the conversation on screen starts it now.
						if (
							frontFirst.waiting &&
							(writeIndex !== undefined || globalWrites.has(name) || catalogueActions.has(name)) &&
							operator.expectedAmong(args).some((path) => frontFirst.holds(path))
						)
							frontFirst.release()
						const run = () => {
							// A chat listed without an engine gets one before anything is asked of it.
							const asleep = listingActions.has(name) ? [] : operator.dormantAmong(args.flat())
							if (asleep.length) {
								const up = operator.awaken(asleep)
								if (!engineFollows.has(name)) return up.then(() => action(context, args))
							}
							return action(context, args)
						}
						if (wholeProjectActions.has(name) && operator.expectedAmong(args).length)
							return operator.untilRestored(args).then(run)
						// The providers of a project alone are asked before it is there, and answered so.
						if (
							restoredReads.has(name) &&
							typeof args[1] === 'string' &&
							operator.expectedAmong([args[0]]).length
						)
							return operator.untilReadable(args[0]).then(() => {
								// Its tab may have been closed or moved meanwhile, and stays so.
								workspace.assertReadable(context.id, args[1])
								return run()
							})
						return run()
					},
					++sequence,
				).catch((error: unknown) => {
					// A request still in flight when the app quits, or when it closes an engine itself, is
					// refused by the layer below. Answered as an expected refusal: Electron would print a
					// rejection as a handler error.
					throw refusalAnswer(quitting, error)
				}),
			),
		)
	}
	const openExternal = (url: unknown) => shell.openExternal(externalSourceUrl(url))
	const handle = (name: string, action: (...args: never[]) => unknown) =>
		registerHandler(name, (_context, args) => action(...(args as never[])))
	const handleWindow = (
		name: string,
		action: (context: WindowContext, ...args: never[]) => unknown,
	) => registerHandler(name, (context, args) => action(context, ...(args as never[])))
	handleWindow('workspace', ({ id }) => workspace.view(id))
	handleWindow('workspaceReady', ({ id }, transferId: string) => {
		const view = workspace.ready(id, transferId)
		discardAbortedWindows()
		return view
	})
	handleWindow('workspaceCloseReady', ({ id, window }, closeId: string) => {
		workspace.assertCloseReady(id, closeId)
		const timer = closeTimers.get(id)
		if (timer) clearTimeout(timer)
		closeTimers.delete(id)
		finishWindowClose(id, window)
	})
	const bringForward = (windowId: string | undefined) => {
		const target = windows.entries().find(([id]) => id === windowId)?.[1]
		if (!target || target.isDestroyed()) return
		if (target.isMinimized()) target.restore()
		if (!target.isVisible()) target.show()
		target.focus()
	}
	handleWindow('workspaceAction', async ({ id, window }, action: WorkspaceAction) => {
		if (!action || typeof action !== 'object') throw new Error('Invalid workspace action.')
		if (action.kind === 'reopen') {
			const owner = await workspace.reopen(id, (tabId, alreadyOpen) =>
				operator.admitClosedConversation(tabId, alreadyOpen),
			)
			bringForward(owner)
			return workspace.view(id)
		}
		/** Where a window made from this one goes: a step down and to the right of it. */
		const beside = (asked?: WorkspaceWindowBounds) =>
			clampWorkspaceBounds(
				asked ?? {
					...window.getBounds(),
					x: window.getBounds().x + 40,
					y: window.getBounds().y + 40,
				},
				screen.getAllDisplays().map((display) => display.workArea),
			)
		if (action.kind === 'open-window') {
			// Held elsewhere: that window comes forward and shows it, as for a clicked notification.
			if (locateWorkspaceTab(workspace.snapshot(), action.tabId)) {
				showConversationFromNotice(action.tabId)
				return workspace.view(id)
			}
			const bounds = beside()
			const destination = workspace.openWindowFor(id, action.tabId, bounds)
			try {
				await createWindow(destination, bounds)
			} catch (error) {
				workspace.discardWindow(destination)
				throw error
			}
			return workspace.view(id)
		}
		if (action.kind === 'detach') {
			const bounds = beside(action.bounds)
			const transfer = workspace.beginDetach(id, action.tabId, action.sourceGroupId, bounds)
			watchTransfer(transfer.id)
			try {
				await createWindow(transfer.destinationWindowId, bounds)
			} catch (error) {
				workspace.rollback(transfer.id)
				discardAbortedWindows()
				throw error
			}
			return workspace.view(id)
		}
		let size: { width: number; height: number } | undefined
		if (action.kind === 'move') {
			const target = windows.entries().find(([windowId]) => windowId === action.targetWindowId)?.[1]
			if (!target || target.isDestroyed())
				throw new ExpectedHostAnswer('The destination window is unavailable.')
			size = splitRoom(target.getContentSize(), target.webContents.getZoomFactor(), action.size)
		}
		const view = workspace.action(id, action, size)
		// A terminal lives as long as its tab: closing the tab ends the process tree.
		if (action.kind === 'close' && isTerminalTabId(action.tabId))
			void terminals
				.close(action.tabId, { byPerson: true })
				.catch((error) => diagnostics.record('ipc_failed', { operation: 'closeTerminal', error }))
		if (view.outgoingTransfer) watchTransfer(view.outgoingTransfer.id)
		if (view.pendingTransfer) watchTransfer(view.pendingTransfer.id)
		discardAbortedWindows()
		return view
	})
	// The one synchronous read: the first render needs the saved layout before it paints. It
	// authenticates the exact owned main frame like every other handler, answers null on any
	// refusal, and carries seed data only (the async reads replace all of it).
	ipcMain.on('namzu:boot', (event) => {
		try {
			const context = windows.authenticate(event, page)
			const launch = launchWindows.delete(context.id)
			const view = workspace.view(context.id)
			const layout = view.layout.windows.find((item) => item.id === context.id)
			const tabs = workspaceGroups(layout?.root ?? null).flatMap((group) => group.tabs)
			const damaged = damagedNotices.current()
			const notice = safeStartNoticePending
				? {
						id: damaged?.id ?? 'safe-start',
						text: ['Namzu started without extensions.', damaged?.text].filter(Boolean).join(' '),
					}
				: damaged
			event.returnValue = {
				settings: settingsStore.get(),
				workspace: view,
				projects: operator.projectsForWindow(),
				conversations: operator.savedConversationViews(tabs),
				launch,
				sidebar: sidebarSnapshot.get(),
				...(transcriptSnapshot.get() ? { transcript: transcriptSnapshot.get() } : {}),
				...(providerSnapshot.get() ? { providers: providerSnapshot.get()?.view } : {}),
				collapsedSections: operator.sidebarCollapsed(),
				sidebarFilter: operator.sidebarFilter(),
				sidebarView: operator.sidebarView(),
				sidebarArrangement: sidebarArrangement.get(),
				projectPins: projectPins.list(),
				archivedProjects: projectSettingsStore.idsWith('archived'),
				projectIcons: projectSettingsStore.icons(),
				unread: operator.conversationUnread(),
				notice,
				...(crashNotices.current() ? { crashNotice: crashNotices.current() } : {}),
			} satisfies DesktopBoot
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'boot', error })
			event.returnValue = null
		}
	})
	// The interface state: one synchronous read before the first paint, then writes that are
	// fire and forget. Each authenticates the exact owned main frame and answers a refusal quietly.
	const viewStateOwner = (event: Electron.IpcMainEvent): string | undefined => {
		try {
			return windows.authenticate(event, page).id
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'viewState', error })
			return undefined
		}
	}
	// The brand pack in force, read once at start; plain data. A window that is not ours gets nothing.
	ipcMain.on('namzu:brand', (event) => {
		try {
			windows.authenticate(event, page)
			event.returnValue = { brand: activeBrand(), problems: brandProblems() }
		} catch {
			event.returnValue = null
		}
	})
	// Whether the window opens on the first-run page. Decided once, before the first paint, so the
	// normal start never flashes; a profile already in use is marked finished here without a page.
	ipcMain.on('namzu:firstRun', (event) => {
		try {
			windows.authenticate(event, page)
			firstRunPending ??= firstRunShows(firstRunStore, app.getPath('userData'))
			event.returnValue = { show: firstRunPending }
			refreshDockMenu?.()
		} catch {
			event.returnValue = { show: false }
		}
	})
	handle('finishFirstRun', (outcome: unknown) => {
		if (outcome !== 'started' && outcome !== 'skipped')
			throw new Error('Invalid first-run outcome.')
		firstRunStore.finish(outcome)
		firstRunPending = false
		refreshDockMenu?.()
		return { show: false }
	})
	ipcMain.on('namzu:viewState', (event) => {
		event.returnValue = viewStateOwner(event) ? viewState.snapshot() : null
	})
	ipcMain.on('namzu:viewStateImport', (event, legacy: unknown) => {
		const id = viewStateOwner(event)
		if (!id) {
			event.returnValue = null
			return
		}
		viewStateOrigin = id
		try {
			const result = viewState.importLegacy(legacy)
			event.returnValue = { snapshot: viewState.snapshot(), deletable: result.deletable }
		} finally {
			viewStateOrigin = undefined
		}
	})
	ipcMain.on('namzu:viewStateSet', (event, key: unknown, value: unknown) => {
		const id = viewStateOwner(event)
		if (!id || typeof key !== 'string' || typeof value !== 'string') return
		// These keys are written by the main process alone.
		const idOfKey = defineOf(key)?.id
		if (idOfKey === 'window.mode' || idOfKey === 'browser.tabs') return
		viewStateOrigin = id
		try {
			viewState.set(key, value)
		} finally {
			viewStateOrigin = undefined
		}
	})
	ipcMain.on('namzu:viewStateRemove', (event, key: unknown) => {
		const id = viewStateOwner(event)
		if (!id || typeof key !== 'string' || defineOf(key)?.id === 'browser.tabs') return
		viewStateOrigin = id
		try {
			viewState.remove(key)
		} finally {
			viewStateOrigin = undefined
		}
	})
	// Another window sees a change as the storage event it already listens for.
	viewState.onChange((change) => {
		for (const [id, window] of windows.entries()) {
			if (id === viewStateOrigin || window.isDestroyed() || window.webContents.isDestroyed())
				continue
			window.webContents.send('namzu:viewStateChanged', change)
		}
	})
	handle('terminals', () => terminals.list())
	handle('terminalAvailability', (projectId: string) => terminals.availability(projectId))
	handle('osState', () => osState())
	// Export your data. One at a time; the window never names a path, and the save dialog is the only
	// place a destination is chosen.
	let activeExport: AbortController | undefined
	const writtenExports = new WrittenExports()
	const exportSource = {
		conversations: () => operator.exportConversations(),
		projects: () => operator.exportProjects(),
		markdown: async (id: string) => (await operator.conversationMarkdown(id)).markdown,
	}
	// A folder that does not answer does not hold an export: its saved chats are named as left out.
	const chatsListed = () => atMost(savedChatsListed, RESTORE_ANSWER_MS)
	handle('exportPreview', async (range: unknown) => {
		if (!isExportRange(range)) throw new Error('Choose a date range.')
		await chatsListed()
		return previewExport(exportSource, namzuHome(), range, Date.now())
	})
	handleWindow('exportRun', async ({ window }, range: unknown) => {
		if (!isExportRange(range)) throw new Error('Choose a date range.')
		if (activeExport) throw new ExpectedHostAnswer('An export is already running.')
		const controller = new AbortController()
		activeExport = controller
		try {
			// Chats still being listed after a start belong in the export too.
			await chatsListed()
			const outcome = await runExport({
				source: exportSource,
				namzuHome: namzuHome(),
				range,
				now: Date.now(),
				signal: controller.signal,
				onProgress: (progress) => {
					if (!window.isDestroyed() && !window.webContents.isDestroyed())
						window.webContents.send('namzu:export-progress', progress)
				},
				choosePath: async () => {
					const downloads = app.getPath('downloads')
					const taken = new Set(
						(await readdir(downloads).catch(() => [] as string[])).map((name) => name),
					)
					const picked = await dialog.showSaveDialog(window, {
						title: 'Export your data',
						defaultPath: join(
							downloads,
							exportFileName(new Date(), (name) => taken.has(name)),
						),
						filters: [{ name: 'Zip file', extensions: ['zip'] }],
					})
					if (picked.canceled || !picked.filePath) return undefined
					return keepExtension(picked.filePath, 'namzu-export.zip')
				},
			})
			if (outcome.status === 'done') writtenExports.remember(outcome.path)
			return outcome
		} finally {
			activeExport = undefined
		}
	})
	handle('exportCancel', () => {
		activeExport?.abort()
	})
	handle('exportShow', async (path: unknown) => {
		const known = await writtenExports.revealable(path)
		if (!known) throw new ExpectedHostAnswer('That file is no longer there.')
		shell.showItemInFolder(known)
	})
	handle('revealToolServerLog', (name: unknown) =>
		revealToolServerLog(
			{ openPath: (path) => shell.openPath(path), showItemInFolder: () => undefined },
			namzuHome(),
			name,
		),
	)
	handle('revealToolServerConfig', async () => {
		await revealToolServerConfig(
			{
				openPath: (path) => shell.openPath(path),
				showItemInFolder: (path) => shell.showItemInFolder(path),
			},
			namzuHome(),
		)
	})
	handle('storageUsage', () => measureStorage(storageLayout()))
	handle('clearStorage', (id: unknown) => clearStorage(storageLayout(), id))
	handle('trustedFolders', () => engineTrustList.view())
	handle('removeTrustedFolder', (path: unknown) => {
		const view = engineTrustList.remove(path)
		// Desktop's fingerprint of the folder goes too, so adding it back is a first trust again.
		try {
			folderTrustGuard.forget(path as string)
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'forgetFolderRecord', error })
		}
		return view
	})
	handle('startNewTrustedFolders', () => engineTrustList.startNewList())
	handle('openMicrophoneSettings', openMicrophoneSettings)
	handle('saveNotificationSound', (bytes: unknown) =>
		notificationSounds.save(bytes, settingsStore.get().notificationSound),
	)
	const browsedNow = () => {
		const used = new Set<Electron.Session>()
		for (const host of browserPanes.values())
			for (const owned of host.sessionsInUse((sessionId) => operator.isWorking(sessionId)))
				used.add(owned)
		return used
	}
	const browserData = () => {
		const used = browsedNow()
		const all = browserPartitions().map((partition) => session.fromPartition(partition))
		return {
			free: all.filter((owned) => !used.has(owned)),
			held: all.filter((owned) => used.has(owned)).length,
		}
	}
	// What the dialog said would stay, stays, also where the work ended before the press.
	const heldAtAsking = new Map<string, Set<Electron.Session>>()
	handleWindow('browserData', ({ id }) => {
		heldAtAsking.set(id, browsedNow())
		return browserDataSummary(browserData(), browsingHistory)
	})
	handleWindow('clearBrowserData', ({ id }, kinds: unknown) =>
		clearBrowserData(
			browserData(),
			readBrowserDataKinds(kinds),
			(owned) => !heldAtAsking.get(id)?.has(owned) && !browsedNow().has(owned),
			browsingHistory,
		),
	)
	handle('openNotificationSettings', async () => {
		if (process.platform === 'win32') await shell.openExternal('ms-settings:notifications')
		if (process.platform === 'darwin')
			await shell.openExternal(macNotificationSettingsUrl(APP_USER_MODEL_ID))
	})
	handleWindow('takePendingEntries', ({ id }, only: unknown) =>
		pendingEntries.take(Date.now(), id, only === 'computerUse'),
	)
	handleWindow('holdQuickEntries', ({ id }, entries: unknown) => {
		if (Array.isArray(entries)) pendingEntries.hold(id, entries as HeldQuickEntry[])
	})
	handleWindow('setQuickEntryDestination', ({ id }, projectId: unknown) => {
		if (projectId !== null && (typeof projectId !== 'string' || projectId.length > 400)) return
		quickDestinations.set(id, projectId)
		lastQuickDestination = projectId
	})
	handleWindow('paneRestored', ({ id }, groupId: unknown) =>
		frontFirst.paneDone(`${id}/${groupId}`),
	)
	handleWindow('setHistoryState', ({ id }, back: unknown, forward: unknown) => {
		historyStates.set(id, { back: back === true, forward: forward === true })
		applyHistoryMenu()
	})
	handleWindow('setTabMenuState', ({ id }, state: unknown) => {
		const said = (state ?? {}) as Partial<TabMenuState>
		const close = (['tab', 'conversation', 'terminal'] as const).find((kind) => kind === said.close)
		tabMenuStates.set(id, { ...(close ? { close } : {}), several: said.several === true })
		applyHistoryMenu()
	})
	handleWindow('setPaneMenuState', ({ id }, state: unknown) => {
		const said = readPaneMenuState(state)
		if (!said) return
		paneMenuStates.set(id, said)
		applyHistoryMenu()
	})
	handle('takeScheduledRunNotices', (handled: unknown) => {
		if (typeof handled !== 'string') return pendingRunNotices.take(Date.now())
		pendingRunNotices.drop(handled)
		return []
	})
	ipcMain.handle(QUICK_ENTRY_SUBMIT, (event, value: unknown) => {
		if (!quickEntryWindow || event.sender !== quickEntryWindow.webContents)
			return { problem: 'This box is no longer in use. Open Quick Entry again.' }
		const read = readQuickEntry(value, (projectId, path) => {
			try {
				return operator.locateInProject(projectId, [path])[0]
			} catch {
				// A project that cannot answer now takes the copy.
				return undefined
			}
		})
		if ('problem' in read) return read
		const { projectId } = read.item
		if (typeof projectId === 'string' && !quickEntryProject(projectId)) {
			// Never started elsewhere unasked: the box shows the other place and waits for Enter.
			const other = quickEntryDestination()
			const destination =
				other.id === projectId ? { id: null, label: 'New conversation with no project' } : other
			return {
				problem: 'That project isn’t available. Press Enter again to send it where shown below.',
				destination,
			}
		}
		pendingEntries.addEntry(read.item)
		// The answer has to reach the box before it goes.
		setImmediate(closeQuickEntry)
		hideQuickEntry()
		deliverPending()
		return {}
	})
	ipcMain.handle(QUICK_ENTRY_CAPTURE, async (event, kind: unknown, app: unknown) => {
		const window = quickEntryWindow
		if (!window || event.sender !== window.webContents || takingPicture) return {}
		if (kind === 'settings') {
			await askForScreenRecording()
			return {}
		}
		if (kind !== 'window' && kind !== 'area') return {}
		takingPicture = true
		boxSteppedAside = false
		let left = false
		try {
			const answer = await screenPicture.take(kind, typeof app === 'string' ? app : undefined)
			left = 'left' in answer
			// Put away or left meanwhile: nothing is added to a box the person is no longer at.
			if (kind === 'window' && (quickEntryWindow !== window || !window.isVisible())) return {}
			return answer
		} finally {
			takingPicture = false
			// Someone who went to something else, or put the box away, is not pulled back.
			if (boxSteppedAside && !left && quickEntryWindow === window && !window.isDestroyed())
				showQuickEntry(window)
		}
	})
	// Escape: the page has let go of what it held.
	ipcMain.on(QUICK_ENTRY_CANCEL, (event) => {
		if (quickEntryWindow && event.sender === quickEntryWindow.webContents) closeQuickEntry()
	})
	handle('terminalShells', () =>
		availableShells(shellEnvironment()).map((value) => ({
			value,
			label: SHELL_CHOICE_LABELS[value],
		})),
	)
	handleWindow('openTerminal', async ({ id: windowId }, value: unknown) => {
		const request = readTerminalOpenRequest(value)
		workspace.assertWindowWritable(windowId)
		workspace.assertProjectDraft(windowId, request.groupId)
		const result = await terminals.open(request)
		try {
			workspace.open(windowId, result.terminal.id, request.groupId, {
				keepFront: request.kind === 'shell' && request.background === true,
			})
		} catch (error) {
			await terminals.close(result.terminal.id)
			throw error
		}
		return result
	})
	handleWindow(
		'attachTerminal',
		({ id: windowId }, tabId: string, viewerId: string, options?: unknown) =>
			terminals.attach(tabId, viewerId, windowId, readTerminalAttachOptions(options)),
	)
	handleWindow('detachTerminal', ({ id: windowId }, tabId: string, viewerId: string) =>
		terminals.detach(tabId, viewerId, windowId),
	)
	handleWindow('showTerminal', (_context, tabId: string) => terminals.shown(tabId))
	handleWindow('writeTerminal', ({ id: windowId }, tabId: string, viewerId: string, data: string) =>
		terminals.write(tabId, viewerId, windowId, data),
	)
	handleWindow(
		'resizeTerminal',
		({ id: windowId }, tabId: string, viewerId: string, cols: number, rows: number) =>
			terminals.resize(tabId, viewerId, windowId, cols, rows),
	)
	handleWindow('closeTerminal', async ({ id: windowId }, tabId: string) => {
		if (!isTerminalTabId(tabId)) throw new Error('Invalid terminal tab.')
		workspace.assertWindowWritable(windowId)
		const placed = locateWorkspaceTab(workspace.snapshot(), tabId)
		if (placed) workspace.assertOwner(windowId, tabId)
		await terminals.close(tabId, { byPerson: true })
		if (placed) workspace.retireTabs([tabId])
	})
	handle('settings', () => settingsStore.get())
	const settingsConfirmation = new SettingsConfirmation({
		get: () => settingsStore.get(),
		set: (patch) => settingsStore.set(patch),
	})
	handleWindow('setSettings', ({ id }, patch: unknown, token: unknown) =>
		settingsConfirmation.change(id, patch, token),
	)
	const helper =
		process.platform === 'darwin'
			? new MacHelperSetup({
					read: async () => {
						const status = await readMacHelperPermissions({
							env: { ...process.env, NAMZU_HOME: namzuHome() },
						})
						// The helper is built: keys that waited for its word on what macOS uses are taken.
						syncShortcuts()
						return status
					},
					icon: (bundle) => app.getFileIcon(bundle, { size: 'normal' }),
					open: (url) => shell.openExternal(url),
					reveal: (path) => shell.showItemInFolder(path),
				})
			: undefined
	if (helper) {
		handle('macHelperPermissions', () => helper.permissions())
		handleWindow('macHelperAction', ({ window }, action: unknown) =>
			helper.act(action, (item) => window.webContents.startDrag(item)),
		)
	}
	if (!working.pill) throw new Error('The screen task indicator is unavailable.')
	const voiceHistory = new VoiceHistory({
		file: join(app.getPath('userData'), 'voice-history.json'),
		onError: (error, operation) =>
			diagnostics.record('ipc_failed', { operation: `voiceHistory.${operation}`, error }),
	})
	const historyRecall = () => settingsStore.get().voiceHistoryRecall === true
	const historyWindow = new VoiceHistoryWindow({
		page,
		history: voiceHistory,
		recall: historyRecall,
		settings: () => showSettingsAt({ section: 'computer-use', focusId: 'voice-history-recall' }),
	})
	working.history = { store: voiceHistory, window: historyWindow }
	miniWindow = new MiniWindow({
		page,
		stateFile: join(app.getPath('userData'), 'mini-window.json'),
		title: brandWords('Namzu mini window'),
		view: (dismissed) => {
			const sources = operator.miniSources()
			if (lookingAtApp()) miniMemory.seen(viewedConversations())
			const now = Date.now()
			const items = miniItems(miniMemory.apply(sources, now), dismissed, now)
			// Only a card about a message to a Pal names one, and says whether that Pal is at work.
			const requests = items.flatMap((item) =>
				item.request?.calls.some((call) => call.name.toLowerCase() === 'send_pal_message')
					? [item.request.id]
					: [],
			)
			if (requests.length > 0) void readMiniPals(requests.join()).catch(() => undefined)
			return {
				items,
				palNames: miniPals.names,
				palRunning: miniPals.running,
				known: sources.map((source) => source.view.id),
				brand: activeBrand(),
			}
		},
		respond: (id, request, response) => operator.respondPermission(id, request, response),
		answer: (id, request, response) => operator.answerQuestion(id, request, response),
		send: (id, text) => {
			personWrote(id)
			return operator.sendFollowUp(id, text)
		},
		open: (id) => {
			if (windows.entries().some(([, window]) => !window.isDestroyed()))
				return showConversationFromNotice(id)
			// No window is up: the one that opens takes the conversation as its tab.
			showMainWindow()
			const [windowId] = windows.entries()[0] ?? []
			if (!windowId) return
			try {
				workspace.open(windowId, id)
			} catch (error) {
				diagnostics.record('ipc_failed', { operation: 'miniWindow', error })
			}
		},
		refusal: (error) => (error instanceof ExpectedHostAnswer ? error.message : undefined),
		onError: (error) => diagnostics.record('ipc_failed', { operation: 'miniWindow', error }),
		quitting: () => quitting,
	})
	const control = new ControlBar({
		history: voiceHistory,
		historyRecall,
		openHistory: () => historyWindow.open(),
		page,
		operator,
		pill: working.pill,
		helper,
		focusDraftAtPoint: (input, signal) =>
			focusMacDraftAtPoint(input, { signal, env: { ...process.env, NAMZU_HOME: namzuHome() } }),
		readDraftBoundary: (input, signal) =>
			readMacDraftBoundary(input, { signal, env: { ...process.env, NAMZU_HOME: namzuHome() } }),
		prepareClear: (input, signal) =>
			prepareMacClearDraft(input, { signal, env: { ...process.env, NAMZU_HOME: namzuHome() } }),
		prepareDraft: (input, signal) =>
			prepareMacTerminalDraft(input, { signal, env: { ...process.env, NAMZU_HOME: namzuHome() } }),
		listening: localListening,
		continuous: () => settingsStore.get().screenTaskContinuousVoice,
		voiceSounds: () => settingsStore.get().screenTaskVoiceSounds !== false,
		voiceSource: () =>
			voiceSourceToStart(settingsStore.get().screenTaskVoiceSource, listeningInstallation),
		askMicrophone,
		microphoneGranted: () => dictation?.yieldMicrophone(),
		openMicrophoneSettings: () => void openMicrophoneSettings(),
		rememberVoiceSource: (source) => {
			if (settingsStore.get().screenTaskVoiceSource === source) return
			try {
				settingsStore.set({ screenTaskVoiceSource: source })
			} catch (error) {
				// A choice that cannot be saved is asked for again; voice starts all the same.
				diagnostics.record('ipc_failed', { operation: 'voiceSource', error })
			}
		},
		voiceShares: () => settingsStore.get().screenTaskVoiceShares === true,
		rememberVoiceShares: (shares) => {
			if ((settingsStore.get().screenTaskVoiceShares === true) === shares) return
			try {
				settingsStore.set({ screenTaskVoiceShares: shares })
			} catch (error) {
				// Unsaved, the next start goes by the choice before.
				diagnostics.record('ipc_failed', { operation: 'voiceShares', error })
			}
		},
		screensChoice: () => {
			const choice = settingsStore.get().screenTaskVoiceScreens
			return choice === 'all' || choice === 'one' ? choice : undefined
		},
		rememberScreensChoice: (choice) => {
			try {
				settingsStore.set({ screenTaskVoiceScreens: choice })
			} catch (error) {
				// Unsaved, the person is asked again.
				diagnostics.record('ipc_failed', { operation: 'voiceScreens', error })
			}
		},
		fullAccess: () => settingsStore.get().screenTaskFullAccess,
		microphone: () => settingsStore.get().microphone || undefined,
		screenIssue: (operation, measure) =>
			diagnostics.record('screen_voice_rejected', { operation, ...measure }),
		voiceHealth: (operation, detail) => {
			if (!app.isPackaged && process.env.NAMZU_VOICE_CHECK === '1')
				diagnostics.record('screen_voice_check', { operation, ...detail })
		},
		notch: () => process.platform === 'darwin' && settingsStore.get().screenTaskNotch,
		computerAllowed: (projectId) => projectAccess.computerAllowed(projectId),
		helperPermissions: helper ? () => helper.permissions() : undefined,
		opened: holdHelperDock,
		mainWindow: showMainWindow,
		openVoiceSettings: (window) => {
			pendingEntries.addSettings({ section: 'desktop', focusId: 'voice-input' })
			pendingEntries.aim(windows.entries().find(([, item]) => item === window)?.[0])
			if (!window) return
			window.show()
			window.focus()
			window.webContents.send('namzu:event', { kind: 'pending-entry' })
		},
		running: (active) => {
			controlBarRunning = active
			syncShortcuts()
			working.bar?.refresh()
			refreshDockMenu?.()
		},
		shownChanged: () => refreshDockMenu?.(),
		stopKeys: controlStopKeys,
	})
	working.bar = control
	handleWindow('openControlBar', ({ window, id }, projectId: unknown, source: unknown) => {
		if (
			typeof projectId !== 'string' ||
			!projectId ||
			projectId.length > 512 ||
			(source !== undefined && (typeof source !== 'string' || !source || source.length > 512))
		)
			throw new ExpectedHostAnswer('Choose a project to use Computer Use.')
		if (source) workspace.assertReadable(id, source)
		return control.toggle(window, projectId, source)
	})
	const configSettings = new ConfigSettings({
		read: (projectId) => operator.configSettings(projectId),
		write: (path, value) => operator.setConfigSetting(path, value),
		validate: (path, value) => operator.validateConfigSetting(path, value),
	})
	handle('configSettings', (projectId?: string) => configSettings.read(projectId))
	handleWindow('setConfigSetting', ({ id }, change: unknown, token: unknown, projectId: unknown) =>
		configSettings.change(id, change, token, projectId),
	)
	const userMcpServers = new UserMcpServers({
		read: () => operator.userMcpServers(),
		readOne: (name) => operator.userMcpServer(name),
		save: (change, dryRun) => operator.saveUserMcpServer(change, dryRun),
		remove: (name) => operator.removeUserMcpServer(name),
	})
	handleWindow('pickFolder', async ({ window }, options?: unknown) => {
		const asked = readPickFolderOptions(options)
		if (!window) return asked.multiple ? [] : null
		if (!asked.multiple) {
			return folderPicker.choose(window, { title: asked.title, kind: 'other' })
		}
		const picked = await dialog.showOpenDialog(window, {
			title: asked.title,
			properties: ['openDirectory', 'createDirectory', 'multiSelections'],
		})
		if (picked.canceled) return []
		// Only folders go back: a path that is not one is dropped.
		const folders = (
			await existingFolders(picked.filePaths.slice(0, PROJECT_FOLDERS_LIMIT))
		).filter((path) => isAbsolute(path))
		return folders
	})
	// The Edit project dialog: the name. Folders are given and taken away one at a time, in Project
	// settings, so saving a name never rewrites the list.
	handleWindow('saveProject', async (_context, projectId: unknown, input: unknown) => {
		const root = operator.projectRoot(projectId)
		if (!root || typeof projectId !== 'string')
			throw new ExpectedHostAnswer('This project is no longer in Namzu.')
		const asked = readSaveProjectInput(input)
		const current = operator.listProjects().find((item) => item.id === projectId)
		const project =
			current && current.name === asked.name.trim()
				? current
				: await operator.renameProjectAndFolder(projectId, asked.name)
		try {
			saveProjects()
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'saveProject', error })
		}
		return { project, folders: projectFolderStore.view(project.path) }
	})
	// Project settings (shell, General, Memory). Each lane writes only its own keys.
	const projectFolder = (id: unknown): string => {
		const project = operator.listedProject(id)
		if (!project || project.palId) throw new ExpectedHostAnswer('This project is not open.')
		return project.path
	}
	handle('projectSettings', (id: unknown) => {
		projectFolder(id)
		return projectSettingsStore.get(id as string)
	})
	handle('updateProjectSettings', (id: unknown, change: unknown) => {
		projectFolder(id)
		return projectSettingsStore.patch(id as string, change)
	})
	handle('archivedProjects', () => projectSettingsStore.idsWith('archived'))
	// A conversation in a worktree asks about its own folder.
	handle('projectInstructions', async (id: unknown) =>
		readProjectInstructions((await operator.ownFolder(id)) ?? projectFolder(id)),
	)
	handle('saveProjectInstructions', (id: unknown, text: unknown, revision: unknown) => {
		if (typeof text !== 'string' || typeof revision !== 'string')
			throw new ExpectedHostAnswer('The instructions are not text.')
		return saveProjectInstructions(projectFolder(id), text, revision)
	})
	// The files of a project made without a folder: its Context tab lists them, copies files in,
	// opens, renames and trashes them. Every path is relative to the project's own files folder.
	const projectFilesRoot = async (id: unknown): Promise<string> => {
		const record = projectRecords.get(readProjectId(id))
		if (!record?.filesFolder || projectKindOf(record) !== 'project')
			throw new ExpectedHostAnswer('This project keeps no files of its own.')
		await mkdir(record.filesFolder, { recursive: true, mode: 0o700 })
		return record.filesFolder
	}
	// Large files wait here for the person's yes; the answer to the first call names the token.
	const heldUploads = new Map<string, { projectId: string; into: string; paths: string[] }>()
	// An end-to-end run (never a packaged app) names the paths each upload dialog would return, one list per call.
	const e2eUploadPicks: string[][] = (() => {
		const raw = !app.isPackaged ? process.env.NAMZU_E2E_PROJECT_UPLOAD_PICK : undefined
		if (!raw) return []
		try {
			const parsed: unknown = JSON.parse(raw)
			return Array.isArray(parsed)
				? parsed.map((list) =>
						Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [],
					)
				: []
		} catch {
			return []
		}
	})()
	handle('projectFiles', async (id: unknown) => listProjectFiles(await projectFilesRoot(id)))
	handle('projectStorage', async (id: unknown) => projectStorage(await projectFilesRoot(id)))
	handleWindow('addProjectFiles', async ({ window }, id: unknown, request: unknown) => {
		const root = await projectFilesRoot(id)
		const ask = request as Partial<ProjectFilesAddRequest> | null
		if (!ask || typeof ask !== 'object' || typeof ask.into !== 'string')
			throw new ExpectedHostAnswer('That upload could not be read.')
		const into = ask.into
		let paths: string[] = []
		let blobs: { name: string; data: Uint8Array }[] = []
		let unreadable: string[] = []
		if (ask.from === 'dropped') {
			paths = Array.isArray(ask.paths)
				? ask.paths.filter((p): p is string => typeof p === 'string').slice(0, 500)
				: []
			blobs = Array.isArray(ask.blobs)
				? ask.blobs
						.filter((b) => b && typeof b.name === 'string' && b.data instanceof Uint8Array)
						.slice(0, 500)
				: []
			unreadable = Array.isArray(ask.unreadable)
				? ask.unreadable.filter((n): n is string => typeof n === 'string')
				: []
		} else if (ask.from === 'files' || ask.from === 'folder') {
			const e2e = e2eUploadPicks.shift()
			if (e2e) paths = e2e
			else {
				if (!window) return { added: [], copied: 0, refused: [], cancelled: true as const }
				const answer = await dialog.showOpenDialog(window, {
					title: ask.from === 'files' ? 'Upload files' : 'Upload a folder',
					properties:
						ask.from === 'files'
							? ['openFile', 'multiSelections']
							: ['openDirectory', 'multiSelections'],
				})
				if (answer.canceled || answer.filePaths.length === 0)
					return { added: [], copied: 0, refused: [], cancelled: true as const }
				paths = answer.filePaths
			}
		} else throw new ExpectedHostAnswer('That upload could not be read.')
		const result = await copyIntoProject({ root, into, paths, blobs, allowLarge: false })
		for (const name of unreadable)
			result.refused.push({
				name,
				reason: `${name} is too large to take this way. Drag it from your file manager or use Upload files.`,
			})
		if (result.confirm) {
			heldUploads.set(result.confirm.token, { projectId: readProjectId(id), into, paths })
			if (heldUploads.size > 16) heldUploads.delete(heldUploads.keys().next().value as string)
		}
		return result
	})
	handle('confirmProjectFiles', async (id: unknown, token: unknown) => {
		const root = await projectFilesRoot(id)
		const held = typeof token === 'string' ? heldUploads.get(token) : undefined
		if (!held || held.projectId !== readProjectId(id) || typeof token !== 'string')
			throw new ExpectedHostAnswer('Choose the files again, then copy them.')
		heldUploads.delete(token)
		return copyIntoProject({ root, into: held.into, paths: held.paths, allowLarge: true })
	})
	handle('newProjectFolder', async (id: unknown, parent: unknown, name: unknown) => {
		if (typeof parent !== 'string')
			throw new ExpectedHostAnswer('That place is not in this project.')
		return makeProjectFolder(await projectFilesRoot(id), parent, name)
	})
	handle('openProjectFile', async (id: unknown, path: unknown) => {
		const file = await existingEntry(await projectFilesRoot(id), path)
		const failure = await shell.openPath(file)
		if (failure) throw new ExpectedHostAnswer('Namzu could not open that file.')
	})
	handle('showProjectFile', async (id: unknown, path: unknown) => {
		shell.showItemInFolder(await existingEntry(await projectFilesRoot(id), path))
	})
	handle('renameProjectFile', async (id: unknown, path: unknown, name: unknown) =>
		renameProjectEntry(await projectFilesRoot(id), path, name),
	)
	handle('deleteProjectFile', async (id: unknown, path: unknown) =>
		trashProjectEntry(await projectFilesRoot(id), path, (file) => shell.trashItem(file)),
	)
	// Project settings, Environment / Usage / Advanced.
	handle('projectUsage', (id: unknown) =>
		projectUsage.view(readProjectId(id), operator.usageConversations(readProjectId(id))),
	)
	handle('projectAccess', (id: unknown) => projectAccess.view(id))
	handle('setProjectComputer', async (id: unknown, on: unknown) => {
		const projectId = readProjectId(id)
		// Off revokes every granted folder, and what was started in one of them stops.
		const ending = on === false ? projectAccess.conversationsUsing(projectId, undefined) : []
		const before = projectAccess.directoriesFor(projectId)
		projectAccess.setComputer(projectId, on)
		const stopped = await takeFoldersBack(projectId, before, ending)
		const view = projectAccess.view(projectId)
		return stopped > 0 ? { ...view, stopped } : view
	})
	// "Give access to a folder", step one: the person picks the folder in the native dialog. What it
	// names is checked and remembered here, and the page then shows the consent for exactly that path.
	handleWindow('chooseProjectFolder', async ({ window }, id: unknown) => {
		const projectId = readProjectId(id)
		if (!window) return null
		// An end-to-end run (never a packaged app) names the folder the dialog would have returned.
		const e2eFolder = !app.isPackaged ? process.env.NAMZU_E2E_PROJECT_FOLDER_PICK : undefined
		let picked: string | undefined = e2eFolder
		if (picked === undefined) {
			const answer = await dialog.showOpenDialog(window, {
				title: 'Give access to a folder',
				properties: ['openDirectory'],
			})
			picked = answer.canceled ? undefined : answer.filePaths[0]
		}
		if (!picked) return null
		const path = projectAccess.check(projectId, picked)
		grantable.set(`${projectId}\n${path}`, true)
		return { path }
	})
	// Step two: the person read the consent and pressed "Give access". Only the folder step one named.
	handle('grantProjectFolder', async (id: unknown, path: unknown) => {
		const projectId = readProjectId(id)
		if (typeof path !== 'string' || !grantable.delete(`${projectId}\n${path}`))
			throw new ExpectedHostAnswer('Choose the folder again, then give access.')
		projectAccess.add(projectId, path, { exact: true })
		await sendFolders(projectId)
		return projectAccess.view(projectId)
	})
	handle('allowProjectFolder', async (id: unknown, path: unknown) => {
		projectAccess.allow(id, path)
		await sendFolders(readProjectId(id))
		return projectAccess.view(id)
	})
	// "For this project" on a card. The window names the request, never a folder: the folder is the
	// one main worked out from that request, checked again now.
	handle('allowPermissionFolder', async (sessionId: unknown, requestId: unknown) => {
		if (typeof sessionId !== 'string' || typeof requestId !== 'string')
			throw new Error('Invalid request.')
		const request = operator.folderRequest(sessionId, requestId)
		const offered = request?.folderOffer?.path
		if (!request || !offered) throw new ExpectedHostAnswer('This approval is no longer pending.')
		const { projectId } = request
		if (!projectAccess.directoriesFor(projectId).includes(offered)) {
			const paths = request.calls.flatMap((call) => call.outsidePaths ?? [])
			if (projectAccess.offer(projectId, paths) !== offered)
				throw new ExpectedHostAnswer(
					'This folder can’t be given from here now. Accept this once, or add it in Project settings, Environment.',
				)
			projectAccess.add(projectId, offered, { exact: true })
		}
		if (await operator.applyProjectFolders(projectId)) projectAccess.engineStarted(projectId)
		operator.respondPermission(sessionId, requestId, { outcome: 'approve' })
		return projectAccess.view(projectId)
	})
	handle('setProjectStart', (id: unknown, value: unknown) => projectAccess.setStart(id, value))
	handle('removeProjectFolder', async (id: unknown, path: unknown) => {
		const projectId = readProjectId(id)
		// Work started in the folder stops now.
		const ending = typeof path === 'string' ? projectAccess.conversationsUsing(projectId, path) : []
		const before = projectAccess.directoriesFor(projectId)
		projectAccess.remove(id, path)
		const stopped = await takeFoldersBack(projectId, before, ending)
		const view = projectAccess.view(projectId)
		return stopped > 0 ? { ...view, stopped } : view
	})
	handle('projectPaused', (id: unknown) => ({ paused: projectPause.isPaused(readProjectId(id)) }))
	// What removing a project or archiving its chats would stop, asked as the question opens.
	handle('projectThreadWork', async (id: unknown) => ({
		working: await operator.projectThreadWork(readProjectId(id)),
	}))
	handle('pauseProject', async (id: unknown) => {
		const projectId = readProjectId(id)
		projectPause.set(projectId, true)
		try {
			await operator.stopForPause(projectId)
		} catch (error) {
			projectPause.set(projectId, false)
			throw error
		}
		return { paused: true }
	})
	handle('resumeProject', async (id: unknown) => {
		const projectId = readProjectId(id)
		projectPause.set(projectId, false)
		await operator.startAfterPause(projectId)
		return { paused: false }
	})
	handle('existingFolders', (paths: unknown) => existingFolders(paths))
	handle('installedSkills', (projectId?: string) => operator.installedSkills(projectId))
	handle('skillCatalog', (projectId?: string) => operator.skillCatalog(projectId))
	handle('skillFiles', (name: unknown, projectId?: string) => operator.skillFiles(name, projectId))
	handle('skillFile', (name: unknown, path: unknown, projectId?: string) =>
		operator.skillFile(name, path, projectId),
	)
	// Skills the person adds: main opens the dialog or takes the drop, checks each path and
	// remembers it; the engine is asked only about paths remembered for this window.
	const skillPaths = createSkillPathRegistry()
	// An end-to-end run (never a packaged app) names the files the dialog would have returned.
	const e2ePick = !app.isPackaged ? process.env.NAMZU_E2E_SKILL_PICK : undefined
	// The same for the plugin file dialog: the paths an end-to-end run names instead of a dialog.
	const e2ePluginPick = !app.isPackaged ? process.env.NAMZU_E2E_PLUGIN_PICK : undefined
	handleWindow('chooseSkillFiles', async ({ id, window }) => {
		if (!window) return []
		if (e2ePick) {
			const paths: unknown = JSON.parse(e2ePick)
			return skillPaths.register(
				id,
				Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [],
			)
		}
		const picked = await dialog.showOpenDialog(window, {
			title: 'Add a skill',
			properties: ['openFile', 'multiSelections'],
			filters: [{ name: 'Skills', extensions: ['skill', 'zip', 'md'] }],
		})
		return picked.canceled ? [] : skillPaths.register(id, picked.filePaths)
	})
	handleWindow('chooseSkillFolder', async ({ id, window }) => {
		if (!window) return []
		const folder = await folderPicker.choose(window, { title: 'Choose a folder', kind: 'other' })
		return folder ? skillPaths.register(id, [folder]) : []
	})
	handleWindow('dropSkillFiles', ({ id }, paths: unknown) =>
		skillPaths.register(
			id,
			Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [],
		),
	)
	handleWindow('stageSkills', ({ id }, paths: unknown, projectId?: string) => {
		const taken = skillPaths.take(id, paths)
		if ('error' in taken) throw new ExpectedHostAnswer(taken.error)
		return operator.stageSkills(taken.paths, projectId)
	})
	handle('installSkills', (change: unknown, projectId?: string) =>
		operator.installSkills(change, projectId),
	)
	handle('createSkill', (change: unknown, projectId?: string) =>
		operator.createSkill(change, projectId),
	)
	handle('changeSkill', (change: unknown, projectId?: string) =>
		operator.changeSkill(change, projectId),
	)
	handle('removeSkill', (name: unknown, tier: unknown, projectId?: string) =>
		operator.removeSkill(name, tier, projectId),
	)
	// Plugins the person adds: the same registry as skills; one file or folder at a time.
	handleWindow('choosePluginFile', async ({ id, window }) => {
		if (!window) return []
		if (e2ePluginPick) {
			const paths: unknown = JSON.parse(e2ePluginPick)
			return skillPaths.registerPlugin(
				id,
				Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [],
			)
		}
		const picked = await dialog.showOpenDialog(window, {
			title: 'Add a plugin',
			properties: ['openFile'],
			filters: [{ name: 'Plugins', extensions: ['zip', 'plugin'] }],
		})
		return picked.canceled ? [] : skillPaths.registerPlugin(id, picked.filePaths)
	})
	handleWindow('choosePluginFolder', async ({ id, window }) => {
		if (!window) return []
		const folder = await folderPicker.choose(window, { title: 'Choose a folder', kind: 'other' })
		return folder ? skillPaths.registerPlugin(id, [folder]) : []
	})
	handleWindow('dropPluginFile', ({ id }, paths: unknown) =>
		skillPaths.registerPlugin(
			id,
			Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [],
		),
	)
	handleWindow('stagePlugin', ({ id }, path: unknown, opId?: unknown, projectId?: string) => {
		const taken = skillPaths.takePlugin(id, path)
		if ('error' in taken) throw new ExpectedHostAnswer(taken.error)
		return operator.stagePlugin(taken.path, opId, projectId)
	})
	handle('previewMarketplace', (source: unknown, projectId?: string) =>
		operator.previewMarketplace(source, projectId),
	)
	handle('reviewMarketplace', (source: unknown, opId?: unknown, projectId?: string) =>
		operator.reviewMarketplace(source, opId, projectId),
	)
	handle('addMarketplace', (change: unknown, projectId?: string) =>
		operator.addMarketplace(change, projectId),
	)
	handle('marketplaces', (projectId?: string) => operator.marketplaces(projectId))
	handle('removeMarketplace', (change: unknown, projectId?: string) =>
		operator.removeMarketplace(change, projectId),
	)
	handle('updateMarketplaces', (change: unknown, projectId?: string) =>
		operator.updateMarketplaces(change, projectId),
	)
	handle('availablePlugins', (marketplace: unknown, projectId?: string) =>
		operator.availablePlugins(marketplace, projectId),
	)
	handle('planPlugin', (change: unknown, projectId?: string) =>
		operator.planPlugin(change, projectId),
	)
	handle('installPlugin', (change: unknown, projectId?: string) =>
		operator.installPlugin(change, projectId),
	)
	handle('enablePlugin', (change: unknown, projectId?: string) =>
		operator.enablePlugin(change, projectId),
	)
	handle('checkPluginUpdate', (change: unknown, projectId?: string) =>
		operator.checkPluginUpdate(change, projectId),
	)
	handle('updatePlugin', (change: unknown, projectId?: string) =>
		operator.updatePlugin(change, projectId),
	)
	handle('uninstallPlugin', (change: unknown, projectId?: string) =>
		operator.uninstallPlugin(change, projectId),
	)
	handle('cancelOp', (opId: unknown, projectId?: string) => operator.cancelOp(opId, projectId))
	handle('engineBrowser', () => operator.engineBrowser())
	handle('decisionModel', (options: unknown) => operator.decisionModel(options))
	handle('changeDecisionModel', (change: unknown) => operator.changeDecisionModel(change))
	handle('testDecisionModel', (request: unknown) => operator.testDecisionModel(request))
	handle('decisionOffer', (sessionId: unknown) => operator.decisionOffer(sessionId))
	handle('answerDecisionOffer', (answer: unknown) => operator.answerDecisionOffer(answer))
	handle('decisionSetup', (recipe: unknown) => operator.decisionSetup(recipe))
	handle('checkDecisionSetup', (request: unknown) => operator.checkDecisionSetup(request))
	handle('cancelDecisionModelGet', (id: unknown) => operator.cancelDecisionModelGet(id))
	handle('getDecisionModel', (request: unknown) => operator.getDecisionModel(request))
	handle('standingInstructions', () => operator.standingInstructions())
	handle('saveStandingInstructions', (text: unknown, revision: unknown) =>
		operator.saveStandingInstructions(text, revision),
	)
	handle('savedMemories', (projectId: unknown) => operator.savedMemories(projectId))
	handle('readSavedMemory', (projectId: unknown, id: unknown) =>
		operator.readSavedMemory(projectId, id),
	)
	handle('updateSavedMemory', (projectId: unknown, change: unknown) =>
		operator.updateSavedMemory(projectId, (change ?? {}) as Record<string, unknown>),
	)
	handle('deleteSavedMemory', (projectId: unknown, change: unknown) =>
		operator.deleteSavedMemory(projectId, (change ?? {}) as Record<string, unknown>),
	)
	handle('userMcpServers', () => userMcpServers.read())
	handle('userMcpServer', (name: unknown) => userMcpServers.readOne(name))
	handleWindow('saveUserMcpServer', ({ id }, change: unknown, token: unknown) =>
		userMcpServers.save(id, change, token),
	)
	handle('removeUserMcpServer', (name: unknown) => userMcpServers.remove(name))
	handle(
		'setMcpServerEnabled',
		(projectId: unknown, name: unknown, origin: unknown, enabled: unknown, own: unknown) =>
			operator.setMcpServerEnabled(projectId, name, origin, enabled, own),
	)
	handle('desktopInfo', () => desktopInfo())
	handle('openDataFolder', (kind: unknown) => openDataFolder(kind))
	handle('openPalFolder', async (id: unknown) => {
		const failure = await shell.openPath(await operator.palFolder(id as string))
		if (failure) throw new Error('This Pal’s folder could not be opened.')
	})
	handle('updateState', () => updates.state)
	handle('updateInfo', () => updates.info())
	handle('downloadUpdate', () => updates.download(true))
	handle('checkForUpdate', () => updates.check())
	// Answered by a dialog of its own, so the window does not wait for it to close.
	handleWindow('checkForUpdateByHand', ({ window }) => {
		void askAboutUpdates(window)
	})
	handle('installUpdate', (options?: unknown) => {
		const asked = options as { closeCopies?: unknown; stopWork?: unknown } | undefined
		// Only the names the updater knows as work a restart can end are taken in.
		return updates.install({
			closeCopies: asked?.closeCopies === true,
			...(Array.isArray(asked?.stopWork) ? { stopWork: asked.stopWork as UpdateBlocker[] } : {}),
		})
	})
	handle('cancelUpdateInstall', () => updates.cancel())
	handleWindow('reportUiBusy', ({ id }, busy: unknown) => updates.report(id, busy))
	handle('engineDelivery', () => engineDelivery?.view() ?? UNAVAILABLE_ENGINE_VIEW)
	handle('useOwnEngine', async () => {
		await engineDelivery?.useOwnEngine()
		return engineDelivery?.view() ?? UNAVAILABLE_ENGINE_VIEW
	})
	// "Use it now" never stops work: it switches when nothing is in the way and otherwise says
	// what is running; the switch then happens by itself.
	handle('switchEngineNow', async () => {
		const view = () => engineDelivery?.view() ?? UNAVAILABLE_ENGINE_VIEW
		if (!engineSwitcher) return { switched: false, view: view() }
		if ((await engineSwitcher.retry()) === 'switched') return { switched: true, view: view() }
		const running = await operator.engineSwitchRunning()
		return { switched: false, ...(running.length > 0 ? { running } : {}), view: view() }
	})
	handle('engineUpdates', () => engineUpdates.state())
	handle('documentRuntimeStatus', (request?: DocumentRuntimeRequest) =>
		request?.recheck === true ? documentRuntime.recheck() : documentRuntime.status(),
	)
	handle('bundledProgramsStatus', () =>
		bundledProgramsStatus({
			resourcesPath: process.resourcesPath,
			platform: process.platform,
			packaged: app.isPackaged,
		}),
	)
	handle('checkEngineUpdates', () => {
		// "Check for updates" on the page reads the engine feed too, not only the long interval.
		void engineDelivery?.check().catch(() => undefined)
		return engineUpdates.check()
	})
	handle('claimEngineUpdateAnnouncements', () => engineUpdates.claimAnnouncements())
	handleWindow('updateEngine', ({ id: windowId }, value: unknown) => {
		const request = readEngineUpdateRequest(value)
		workspace.assertWindowWritable(windowId)
		workspace.assertProjectDraft(windowId, request.groupId)
		return engineUpdates.update(request.engine, {
			windowId,
			groupId: request.groupId,
			...(request.projectId ? { projectId: request.projectId } : {}),
		})
	})
	handleWindow('installEngine', ({ id: windowId }, value: unknown) => {
		const request = readEngineInstallRequest(value)
		workspace.assertWindowWritable(windowId)
		return engineUpdates.install(request.engine, { windowId })
	})
	handle('diagnostics', () => diagnostics.view())
	handle('openExternal', openExternal)
	// registerHandler authenticates the exact owned main frame before this
	// narrow write-only capability; no browser permission or read API is added.
	handle('copyText', (text: unknown) => clipboardWriter.copy(text))
	handle('copyRich', (payload: unknown) => clipboardWriter.copyRich(payload))
	handleWindow('pasteTerminal', ({ window }) => {
		if (window.isFocused()) window.webContents.paste()
	})
	// Both resolve null for every refusal or failure, so nothing reaches diagnostics.
	handle('linkPreview', (url: unknown) => linkPreview.page(url))
	handle('linkPreviewImage', (url: unknown, kind: unknown) => linkPreview.image(url, kind))
	const modelLibrary = new ModelLibrary(localListening, localSpeech)
	handle('voiceModels', (group: unknown) => modelLibrary.models(group))
	handle('voiceModelAction', (group: unknown, action: unknown) => modelLibrary.act(group, action))
	handle('localSpeechState', async () => {
		const state = await localSpeech.state()
		observeSpeechFailure(state.error, 'localSpeechState')
		return state
	})
	handle('localSpeechConfigure', (settings: Parameters<LocalSpeechService['configure']>[0]) =>
		localSpeech.configure(settings),
	)
	handle('localSpeechInstall', () => localSpeech.install())
	handle('localSpeechUninstall', () => localSpeech.uninstall())
	registerHandler('localSpeechSpeak', ({ id }, args) => localSpeechRouting.speak(id, args[0]))
	registerHandler('localSpeechCancel', ({ id }, args) => localSpeechRouting.cancel(id, args[0]))
	registerHandler('localSpeechAcknowledge', ({ id }, args) =>
		localSpeechRouting.acknowledge(id, args[0], args[1]),
	)
	handle('localListeningState', async () => {
		const state = await localListening.state()
		observeListeningFailure(state.error, 'localListeningState')
		return state
	})
	handle('localListeningInstall', () => localListening.install())
	handle('localListeningCancelInstall', () => localListening.cancelInstall())
	handle('localListeningUninstall', () => localListening.uninstall())
	registerHandler('voiceInputStart', ({ id }, args) =>
		voiceInput.start(id, args[0], args[1], args[2]),
	)
	registerHandler('voiceInputAudio', ({ id }, args) => voiceInput.audio(id, args[0], args[1]))
	registerHandler('voiceInputFinish', ({ id }) => voiceInput.finish(id))
	registerHandler('voiceInputStop', ({ id }) => voiceInput.stop(id))
	handle('recordingAvailability', () => recording.availability())
	handleWindow('recordingStart', ({ window }, options: unknown) =>
		recording.begin(window, readRecordingStart(options)),
	)
	handle('recordingReview', () => recording.controller.review())
	handle('recordingEdit', (edit: unknown) => {
		if (!edit || typeof edit !== 'object') throw new Error('Invalid recording change.')
		const change = edit as { kind?: unknown; id?: unknown; index?: unknown }
		if (change.kind === 'step' && Number.isInteger(change.id))
			return recording.controller.removeStep(change.id as number)
		if (change.kind === 'picture' && Number.isInteger(change.index))
			return recording.controller.removePicture(change.index as number)
		if (change.kind === 'pictures') return recording.controller.removePictures()
		if (change.kind === 'voice') return recording.controller.removeVoice()
		throw new Error('Invalid recording change.')
	})
	handle('recordingDiscard', () => recording.controller.discardReview())
	handle('recordingSend', (ownerId: string, note: unknown) => {
		if (note !== undefined && (typeof note !== 'string' || note.length > 5_000))
			throw new Error('Invalid note.')
		const delivery = recording.controller.deliver(note)
		// The review closes only once the draft has taken the recording.
		const attachments = operator.addRecording(ownerId, delivery.attachment)
		recording.controller.confirmSent()
		return { attachments, text: delivery.composerText }
	})
	handleWindow('recordingAudio', ({ window }, samples: unknown) => {
		if (recording.isNarrator(window)) recording.controller.audio(readVoiceChunk(samples))
	})
	handleWindow('recordingNarrationLost', ({ window }) => {
		if (recording.isNarrator(window)) recording.controller.narrationLost()
	})
	handleWindow('setComputerKeyboardCapture', ({ window }, enabled: boolean) => {
		if (typeof enabled !== 'boolean') throw new Error('Invalid computer keyboard focus.')
		window.webContents.setIgnoreMenuShortcuts(enabled)
	})
	ipcMain.on('namzu:rendererDiagnostic', (event, report: unknown) => {
		try {
			windows.authenticate(event, page)
		} catch {
			return
		}
		if (!report || typeof report !== 'object') return
		const value = report as {
			reason?: unknown
			line?: unknown
			column?: unknown
		}
		const reason =
			value.reason === 'type-error' ||
			value.reason === 'reference-error' ||
			value.reason === 'unhandled-rejection'
				? value.reason
				: undefined
		diagnostics.record('renderer_failed', {
			reason,
			line: typeof value.line === 'number' ? value.line : undefined,
			column: typeof value.column === 'number' ? value.column : undefined,
		})
	})
	handle('windowChrome', () => windowChrome(process.platform))
	handleWindow('setWindowAppearance', ({ window }, value: unknown) => {
		const setting = windowAppearanceSetting(value)
		if (window.isDestroyed()) return
		// Hand the choice itself to the system, never the colour it resolved to: a colour written back
		// as the source would pin `prefers-color-scheme` and `System` could not see the device change.
		heardAppearanceSetting = setting
		nativeTheme.themeSource = setting
		announceRecordingTheme()
		applyHeardAppearance()
	})
	// The device changed between light and dark while `System` is chosen: repaint the window buttons.
	nativeTheme.on('updated', () => applyHeardAppearance())
	// The renderer says how strongly a dialog or the picture viewer dims the page (0 when none does); the
	// window's own buttons are dimmed with it.
	handleWindow('setWindowScrim', ({ window }, strength: unknown) => {
		if (window.isDestroyed()) return
		const scrim = scrimStrength(strength)
		windowScrims.set(window, scrim)
		if (process.platform === 'win32' || process.platform === 'linux')
			window.setTitleBarOverlay(windowCaptionColors(heardAppearance, scrim))
	})
	handleWindow('reportInView', ({ id }, paneId: unknown, conversationId: unknown) => {
		if (typeof paneId !== 'string' || !paneId || paneId.length > 200) return
		const shown =
			typeof conversationId === 'string' && conversationId && conversationId.length <= 400
				? conversationId
				: null
		if (!conversationsShown.report(id, paneId, shown)) return
		attention.refresh()
		notices.viewed()
		// An update answer held back for a question may have its window free now.
		wakeUpdateAsker?.()
	})
	handle('windowMenuModel', () => windowMenuModel(Menu.getApplicationMenu()))
	handleWindow('runWindowMenuItem', ({ window }, id: unknown) => {
		if (window.isDestroyed()) return
		const item = windowMenuItem(Menu.getApplicationMenu(), id)
		clickWindowMenuItem(item, window, window.webContents)
	})
	handle('projects', () => operator.projectsForWindow())
	handle('pals', () => operator.listPals())
	handle('setSidebarFilter', (value: unknown) => operator.setSidebarFilter(value))
	handle('setSidebarView', (value: unknown) => operator.setSidebarView(value))
	handle('sidebarArrangement', () => sidebarArrangement.get())
	handle('setSidebarArrangement', (value: unknown) => {
		const arrangement = sidebarArrangement.set(value)
		windows.fanout({ kind: 'sidebar-arrangement', arrangement }, (error) =>
			diagnostics.record('renderer_failed', { error }),
		)
		return arrangement
	})
	handle('sidebarCollapsed', () => operator.sidebarCollapsed())
	handle('acknowledgeNotice', (id: unknown) => {
		const damagedAcknowledged = damagedNotices.acknowledge(id)
		if (id === 'safe-start' || damagedAcknowledged) safeStartNoticePending = false
		crashNotices.acknowledge(id)
	})
	handle('setSidebarSnapshot', (value: unknown) => {
		if (!sidebarSnapshot.set(value)) throw new Error('Invalid sidebar snapshot.')
	})
	handle('setTranscriptSnapshot', (value: unknown) => {
		if (!transcriptSnapshot.set(value)) throw new Error('Invalid transcript snapshot.')
	})
	handle('setSidebarSectionCollapsed', (id: unknown, collapsed: unknown) =>
		operator.setSidebarSectionCollapsed(id, collapsed),
	)
	handle('palUnread', () => operator.palUnread())
	handle('setPalUnread', (id: unknown, unread: unknown) => operator.setPalUnread(id, unread))
	handle('conversationUnread', () => operator.conversationUnread())
	handle('pullRequestMarks', () => pullRequests.marks())
	handle('setConversationUnread', (id: unknown, unread: unknown) =>
		operator.setConversationUnread(id, unread),
	)
	handle('palInbox', (sessionId: string, palId: string) => operator.palInbox(sessionId, palId))
	handle('palCommunication', (sessionId: string, palId: string) =>
		operator.palCommunication(sessionId, palId),
	)
	handle('updatePalPermission', (sessionId: string, palId: string, change: PalPermissionChange) =>
		operator.updatePalPermission(sessionId, palId, change),
	)
	handle(
		'createPalSubscription',
		(sessionId: string, palId: string, input: PalSubscriptionCreate) =>
			operator.createPalSubscription(sessionId, palId, input),
	)
	handle(
		'disablePalSubscription',
		(sessionId: string, palId: string, input: PalSubscriptionDisable) =>
			operator.disablePalSubscription(sessionId, palId, input),
	)
	handle('palProviders', () => operator.palProviders())
	handle('homeProviders', () => operator.homeProviders())
	handleWindow('startProviderSignIn', ({ window }, provider: unknown, way: unknown) =>
		operator.startProviderSignIn(
			provider,
			typeof provider === 'string' && provider.trim() === 'm365copilot'
				? // Microsoft's sign-in ends on a page only an app that owns the window can see.
					async (url, attemptId) => {
						openMicrosoftSignInWindow(window, url, attemptId, {
							onAddress: (address) => {
								void operator.completeProviderSignIn(attemptId, address).catch(() => {})
							},
							onClosed: () => {
								void operator.cancelProviderSignIn(attemptId).catch(() => {})
							},
						})
					}
				: openExternal,
			{
				way,
				// The person approved in the browser: the window they started from comes back.
				onReturn: () => {
					if (window.isDestroyed()) return
					if (window.isMinimized()) window.restore()
					window.show()
					if (process.platform === 'darwin') app.focus({ steal: true })
					window.focus()
				},
			},
		),
	)
	handle('providerSignInStatus', (attemptId: unknown) => operator.providerSignInStatus(attemptId))
	handle('cancelProviderSignIn', (attemptId: unknown) => operator.cancelProviderSignIn(attemptId))
	handle('completeProviderSignIn', (attemptId: unknown, code: unknown) =>
		operator.completeProviderSignIn(attemptId, code),
	)
	handle('customEndpoints', () => operator.customEndpoints())
	handle('customEndpointAction', (input: Parameters<typeof operator.customEndpointAction>[0]) =>
		operator.customEndpointAction(input),
	)
	handle('providerConnections', () => operator.providerConnections())
	handle('saveProviderKey', (provider: unknown, apiKey: unknown) =>
		operator.saveProviderKey(provider, apiKey),
	)
	handle('removeProviderKey', (provider: unknown) => operator.removeProviderKey(provider))
	handle('signOutProvider', (provider: unknown) => operator.signOutProvider(provider))
	handle('testProvider', (provider: unknown) => operator.testProvider(provider))
	handle('palModels', (provider: string) => operator.palModels(provider))
	handle('homeModels', (provider: string) => operator.homeModels(provider))
	handle('homeModelSettings', (provider: string, model: string) =>
		operator.homeModelSettings(provider, model),
	)
	handle('createPal', (input: PalCreateInput) => operator.createPal(input))
	handle('updatePal', (id: string, revision: number, changes: Partial<PalChanges>) =>
		operator.updatePal(id, revision, changes),
	)
	handle('deletePal', (id: string, revision: number) => operator.deletePal(id, revision))
	const removeConversation = async (
		id: string,
		options?: Parameters<typeof operator.removeConversation>[1],
	) => {
		releaseAwake((sessionId) => sessionId === id)
		const result = await operator.removeConversation(id, options)
		// What the window kept about it (panel tabs, presentation) goes with it.
		if (typeof id === 'string') {
			for (const pane of browserPanes.values()) pane.forgetConversation(id)
			viewState.forgetConversation(id, { archived: result.archived })
			prWatch?.forget(id)
		}
		return result
	}
	handle('removeConversation', (id: string, options: unknown) =>
		removeConversation(id, stopFirst(options)),
	)
	prWatch = new PrWatch({
		file: join(app.getPath('userData'), 'pr-watch.json'),
		read: (projectId, number) => operator.projectPrReview(projectId, number),
		worksAt: (id) => operator.workPlaceId(id),
		busy: (id) => operator.watchBusy(id),
		shown: (id) => conversationsShown.all().includes(id),
		focused: () =>
			windows.entries().some(([, window]) => !window.isDestroyed() && window.isFocused()),
		send: (id, message, pasted, notice) => operator.sendWatched(id, message, pasted, notice),
		archive: (id, stillWanted) => removeConversation(id, { stillWanted }),
	})
	// Project row: archive every chat of a project, and keep a project at the top of the list.
	handle('archiveProjectChats', (projectId: string, options: unknown) =>
		operator.archiveProjectChats(projectId, parseArchiveProjectChatsOptions(options)),
	)
	handle('projectPins', () => projectPins.list())
	handle('setProjectPinned', (projectId: string, pinned: boolean) => {
		const asked = parseProjectPinRequest(projectId, pinned)
		const project = operator.listedProject(asked.projectId)
		if (!project || project.palId || project.isChat)
			throw new Error('This project can’t be pinned.')
		return projectPins.set(project.path, asked.pinned)
	})
	// A removal can be taken back for a few minutes. The proof is main's own, bound to this
	// window and the exact folder, and it goes through the same pick checks as a new folder.
	const readdTokens = new FolderAccessTokens()
	handleWindow('removeProject', async ({ id: windowId }, id: string) => {
		const before = operator.listProjects().find((item) => item.id === id)
		const result = await operator.removeProject(id)
		// A project with no folder leaves the record; its files stay where they are (Namzu never deletes them).
		projectRecords.remove(id)
		legacyAccess.forget(id)
		projectAccess.forget(id)
		// projects.json is read again at startup; a stale path would bring the project back.
		try {
			saveProjects()
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'removeProject', error })
		}
		return before?.trusted
			? { ...result, readdToken: readdTokens.issue(windowId, canonicalFolder(before.path)) }
			: result
	})
	handleWindow('restoreProject', async ({ id: windowId }, token: string) => {
		const path = readdTokens.take(token, windowId)
		if (!path)
			throw new ExpectedHostAnswer(
				'Adding it back expired. Search for “existing folder” to choose it again.',
			)
		const project = await folderAccess.picked(windowId, path)
		saveProjects()
		return project
	})
	handle('renameProject', async (id: string, name: string) => {
		const renamed = await operator.renameProjectAndFolder(id, name)
		// projects.json holds folder paths; the operator saves it as the folder moves, and again here.
		try {
			saveProjects()
		} catch (error) {
			diagnostics.record('ipc_failed', { operation: 'renameProject', error })
		}
		return renamed
	})
	handle('renameConversation', (id: string, title: string) =>
		operator.renameConversation(id, title),
	)
	handle('suggestConversationTitle', (id: string) => operator.suggestConversationTitle(id))
	handle('setConversationPinned', (id: string, pinned: boolean) =>
		operator.setConversationPinned(id, pinned),
	)
	handle('askSideChat', (id: string, request: import('../shared/protocol.js').SideChatRequest) =>
		operator.askSideChat(id, request),
	)
	handle('cancelSideChat', (id: string, requestId: string) =>
		operator.cancelSideChat(id, requestId),
	)
	handle('readGoal', (id: string) => operator.readGoal(id))
	handle('changeGoal', (id: string, action: unknown, text?: unknown, worktree?: unknown) =>
		operator.changeGoal(id, action, text, worktree),
	)
	handle('dismissGoalResume', (id: string) => operator.dismissGoalResume(id))
	handle('moveConversations', (...args: Parameters<Operator['moveConversations']>) =>
		operator.moveConversations(...args),
	)
	handle('forkConversation', (...args: Parameters<Operator['forkConversation']>) =>
		operator.forkConversation(...args),
	)
	handle('conversationMarkdown', (id: string) => operator.conversationMarkdown(id))
	handle('projectGit', (id: string) => operator.projectGit(id))
	handle('refreshLimits', (id: string, force?: boolean) =>
		operator.refreshLimits(id, force === true),
	)
	handle('usageReport', (id: string, days: number, groupBy: UsageGroupBy) =>
		operator.usageReport(id, days, groupBy),
	)
	handle('commitPreview', (id: string, paths: string[], folder?: string) =>
		operator.commitPreview(id, paths, folder),
	)
	handle('pushBranch', (id: string, target: PushTargetView, folder?: string) =>
		operator.pushBranch(id, target, folder),
	)
	handle('pullRequestPreview', (id: string) => operator.pullRequestPreview(id))
	handle('createPullRequest', (id: string, request: PrRequestView) =>
		operator.createPullRequest(id, request),
	)
	handle('commit', (id: string, request: CommitRequestView, folder?: string) =>
		operator.commit(id, request, folder),
	)
	handle('startMcpSignIn', (projectId: string, name: unknown) =>
		operator.startMcpSignIn(projectId, name, openExternal),
	)
	handle('mcpSignInStatus', (attemptId: unknown) => operator.providerSignInStatus(attemptId))
	handle('cancelMcpSignIn', (attemptId: unknown) => operator.cancelProviderSignIn(attemptId))
	handle('mcpServerAction', (projectId: string, name: unknown, action: unknown) =>
		operator.mcpServerAction(projectId, name, action),
	)
	handle('mcpServers', (id: string) => operator.mcpServers(id))
	handle('connectorTools', (id: string, name: unknown) => operator.connectorTools(id, name))
	handle('setConnectorToolChoice', (id: string, name: unknown, effect: unknown, tools: unknown) =>
		operator.setConnectorToolChoice(id, name, effect, tools),
	)
	handle('setConnectorSkills', (id: string, name: unknown, on: unknown) =>
		operator.setConnectorSkills(id, name, on),
	)
	handle('hooksView', (id?: string) => operator.hooksView(id))
	handle('hooksAnswer', (id: unknown, answer: unknown, entry: unknown) =>
		operator.hooksAnswer(id, answer, entry),
	)
	// Scheduled jobs, read only: the renderer names a job by id and never a path.
	handle('scheduleJobs', async () => {
		const view = await operator.scheduleJobs()
		noteWaitingRuns(view?.jobs ?? null)
		return view
	})
	handle('scheduleJob', (id: unknown) => operator.scheduleJob(id))
	handle('scheduleHistory', (id: unknown, limit?: unknown) => operator.scheduleHistory(id, limit))
	handle('scheduleService', () => operator.scheduleService())
	handle('scheduleAction', (action: unknown, id: unknown) => operator.scheduleAction(action, id))
	handle('scheduleServiceSet', (enabled: unknown, repair?: unknown) =>
		operator.scheduleServiceSet(enabled, repair),
	)
	handle('scheduleCreate', (request: unknown) => operator.scheduleCreate(request))
	handle('scheduleConfirmReview', (id: unknown) => operator.scheduleConfirmReview(id))
	handle('scheduleConfirm', (id: unknown, token: unknown) => operator.scheduleConfirm(id, token))
	handle('scheduleAsk', (id: unknown) => operator.scheduleAsk(id))
	handle('scheduleResults', (sessionId: unknown) => operator.scheduleResults(sessionId))
	handle(
		'scheduleAnswer',
		(id: unknown, token: unknown, answer: unknown, feedback?: unknown, later?: unknown) =>
			operator.scheduleAnswer(id, token, answer, feedback, later),
	)
	handle('scheduleForget', (id: unknown, key: unknown) => operator.scheduleForget(id, key))
	handle('scheduleEditReview', (id: unknown, source: unknown) =>
		operator.scheduleEditReview(id, source),
	)
	handle('scheduleEditSave', (id: unknown, source: unknown, token: unknown, at: unknown) =>
		operator.scheduleEditSave(id, source, token, at),
	)
	handle('scheduleBackgroundAnswer', (run: unknown) => operator.scheduleBackgroundAnswer(run))
	handle('scheduleEditDrop', (id: unknown, source: unknown) =>
		operator.scheduleEditDrop(id, source),
	)
	// The Extensions page: only the methods the page uses go through, and adding a package is only ever
	// the file the person picked in the native dialog, never a path the page names.
	handle('extensionsCall', (method: string, params?: Record<string, unknown>) => {
		if (!EXTENSION_BRIDGE_METHODS.includes(method))
			throw new Error('That is not an extensions method.')
		// A page goes with the extension it belongs to, once the turn off or removal went through.
		return closePageAfter(
			method,
			readExtensionId(params?.id),
			Promise.resolve(operator.extensions(method, params)),
			(id) => extensionUi?.closeExtension(id),
		)
	})
	// Extension pages: the renderer reports a rectangle and the main process draws the page there, in its own
	// view and its own session. Every value from the renderer is read defensively before it is used.
	if (!safeStart)
		extensionUi ??= new ExtensionUiService({
			preloadPath: join(here, '../extension-page-preload.cjs'),
			engine: (method, params) => operator.extensionsForPages(method, params),
			locale: () => app.getLocale(),
			emit: (event) =>
				windows.fanout({ kind: 'extension-page', ...event }, (error) =>
					diagnostics.record('renderer_failed', { error }),
				),
			audit: (id, event, detail) =>
				diagnostics.record('ipc_failed', {
					operation: `extension-page ${event}`,
					error: `${id}: ${detail}`,
				}),
		})
	handleWindow(
		'extensionPageShow',
		async ({ window }, extensionId: unknown, pageId: unknown, bounds: unknown) => {
			const id = readExtensionId(extensionId)
			const page = readPageId(pageId)
			const b = readBounds(bounds)
			if (!window || !id || !page || !b || !extensionUi) return { ok: false, reason: 'refused' }
			return extensionUi.show(
				window,
				id,
				page,
				inWindowPoints(b, window.webContents.getZoomFactor()),
			)
		},
	)
	handleWindow(
		'extensionPageBounds',
		({ window }, extensionId: unknown, pageId: unknown, bounds: unknown) => {
			const id = readExtensionId(extensionId)
			const page = readPageId(pageId)
			const b = readBounds(bounds)
			if (window && id && page && b)
				extensionUi?.setBounds(id, page, inWindowPoints(b, window.webContents.getZoomFactor()))
		},
	)
	handle('extensionPageClose', (extensionId: unknown, pageId: unknown) => {
		const id = readExtensionId(extensionId)
		const page = readPageId(pageId)
		if (id && page) extensionUi?.close(id, page)
	})
	handle('extensionPageTheme', (theme: unknown) => {
		const t = readTheme(theme)
		if (t) extensionUi?.setTheme(t.dark, t.tokens)
	})
	handle('extensionsHasOpenedFile', () => openedExtensionFile.has())
	handle('restartApp', () => {
		void mayQuit().then((go) => {
			// An app that is ending already ends in its own way.
			if (!go || quitting || stopped) return
			quitCleared = true
			startNext = normalLaunchArgs
			app.quit()
		})
	})
	handleWindow('extensionsAddFromFile', async ({ window }, locale?: string, opened?: unknown) => {
		if (!window) return null
		// A file the system opened is added like a picked one; the page never names a path.
		const chosen =
			opened === true
				? openedExtensionFile.take()
				: await dialog
						.showOpenDialog(window, {
							title: 'Add an extension',
							properties: ['openFile'],
							filters: [{ name: 'Namzu extension', extensions: ['nzx'] }],
						})
						.then((picked) => (picked.canceled ? undefined : picked.filePaths[0]))
		if (!chosen) return null
		return operator.extensions('namzu/extensions/add', {
			path: chosen,
			...(typeof locale === 'string' && locale.length <= 35 ? { locale } : {}),
		})
	})
	handle('approveMcpServers', (id: string, servers: unknown) =>
		operator.approveMcpServers(id, servers),
	)
	handleWindow('searchConversations', ({ id }, query: unknown) =>
		operator.searchConversations(query, id),
	)
	handle('projectPr', (id: string) => operator.projectPr(id))
	handle('projectPrReview', (id: string) => operator.projectPrReview(id))
	handle('projectPrAction', (id: string, request: unknown) => operator.projectPrAction(id, request))
	handle('prWatch', (id: string, number: number) => prWatch?.view(id, number) ?? PR_WATCH_OFF)
	handle('setPrWatch', (id: string, asked: unknown) => {
		const change = readPrWatchChange(asked)
		if (!change || typeof id !== 'string' || !id || !prWatch)
			throw new Error('Invalid pull request watch.')
		return prWatch.set(id, change)
	})
	handle('projectBranches', (id: string) => operator.projectBranches(id))
	handle('projectWorktreeBase', (id: string) => operator.projectWorktreeBase(id))
	handle('projectSwitchBranch', (id: string, request: unknown) =>
		operator.projectSwitchBranch(id, request),
	)
	handle('projectReview', (id: string, target: unknown) => operator.projectReview(id, target))
	handle('projectAddedFolders', (id: string) => operator.projectAddedFolders(id))
	handle('projectRepositories', (id: string) => operator.projectRepositories(id))
	handle('setupImport', (id?: string) => operator.setupImport(id ?? undefined))
	handle('applySetupImport', (choices: unknown) => operator.applySetupImport(choices))
	handle('projectChanges', (id: string, folder?: string) => operator.projectChanges(id, folder))
	handle('projectBlame', (id: string, path: string) => operator.projectBlame(id, path))
	handle('projectDiff', (id: string, path: string, folder?: string) =>
		operator.projectDiff(id, path, folder),
	)
	handle('projectCompare', (id: string, request: unknown, folder?: string) =>
		operator.projectCompare(id, request, folder),
	)
	handle('projectIndexChanges', (id: string, scope: ChangeScope, folder?: string) =>
		operator.projectIndexChanges(id, scope, folder),
	)
	handle('projectIndexDiff', (id: string, scope: ChangeScope, path: string, folder?: string) =>
		operator.projectIndexDiff(id, scope, path, folder),
	)
	handle('projectChange', (id: string, request: unknown, folder?: string) =>
		operator.projectChange(id, request, (file) => shell.trashItem(file), folder),
	)
	handle('projectInitRepository', (id: string) => operator.projectInitRepository(id))
	handleWindow('watchProjectFiles', ({ id, window }, projectId?: unknown, folders?: unknown) => {
		if (projectId !== undefined && (typeof projectId !== 'string' || !Array.isArray(folders)))
			return
		let watcher = projectWatches.get(id)
		if (!watcher) {
			if (!projectId) return
			watcher = new ProjectWatch(
				(project) => operator.projectWatchRoot(project),
				(event, root) => {
					if (root) operator.invalidateProjectFiles(root)
					if (!window.isDestroyed()) window.webContents.send('namzu:event', event)
				},
			)
			projectWatches.set(id, watcher)
		}
		return watcher.setScope(
			typeof projectId === 'string' ? projectId : undefined,
			Array.isArray(folders) ? folders : undefined,
		)
	})
	handle('listProjectDirectory', (id: string, dir: string) =>
		operator.listProjectDirectory(id, dir),
	)
	handle('projectFileIndex', (id: string) => operator.projectFileIndex(id))
	// One search of file text per window: a newer one, or an empty one, ends the one before it.
	const textSearches = new Map<string, AbortController>()
	handleWindow('searchProjectText', ({ id }, projectId: string, query: string) => {
		textSearches.get(id)?.abort()
		const search = new AbortController()
		textSearches.set(id, search)
		return operator.searchProjectText(projectId, query, search.signal).finally(() => {
			if (textSearches.get(id) === search) textSearches.delete(id)
		})
	})
	handle('readProjectFile', (id: string, path: string) => operator.readProjectFile(id, path))
	handle('writeProjectFile', (id: string, path: string, contents: string, revision: string) =>
		operator.writeProjectFile(id, path, contents, revision),
	)
	handle('readProjectDocument', (id: string, path: string) =>
		operator.readProjectDocument(id, path),
	)
	handle('readProjectArchive', (id: string, path: string) => operator.readProjectArchive(id, path))
	handle('printDocumentPages', (name: unknown, pages: unknown) => printDocumentPages(name, pages))
	handle('readSessionOutput', (id: string, path: string) => operator.readSessionOutput(id, path))
	handleWindow('browserPane', ({ id, window }, sessionId: string, request: BrowserPaneRequest) => {
		const host = browserPanes.get(id)
		if (!host) throw new ExpectedHostAnswer('The browser is not available here.')
		let read = readBrowserRequest(request)
		if (read.kind === 'place' && read.bounds && window)
			read = { ...read, bounds: inWindowPoints(read.bounds, window.webContents.getZoomFactor()) }
		// The person's take-over and hand-back go through the relay, which tells the engine.
		if (read.kind === 'takeover') agentPaneRelay.takeOver(sessionId, read.tabId)
		else if (read.kind === 'handback') agentPaneRelay.handBack(sessionId, read.tabId)
		return host.handle(sessionId, read)
	})
	handleWindow('keepAwake', ({ id }, sessionId: string, on?: boolean) => {
		if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 400)
			throw new Error('Invalid conversation.')
		if (on === undefined) return awakeHolds.has(sessionId)
		if (on && !awakeHolds.has(sessionId))
			awakeHolds.set(sessionId, {
				blocker: powerSaveBlocker.start('prevent-display-sleep'),
				windowId: id,
			})
		else if (!on) releaseAwake((held) => held === sessionId)
		return awakeHolds.has(sessionId)
	})
	let lastSaveFolder: string | undefined
	handle(
		'openSessionOutput',
		(id: string, path: string, target: 'browser' | 'file-manager' | 'system') =>
			operator.openSessionOutput(id, path, target),
	)
	handle('describeSessionOutputs', (id: string, paths: string[]) =>
		operator.describeSessionOutputs(id, paths),
	)
	handle('madeSessionFiles', (id: string) => operator.madeSessionFiles(id))
	handle('libraryFiles', () => operator.libraryFiles())
	handle('libraryConversation', (id: unknown) => operator.libraryConversation(id))
	handle('openLibraryFile', (path: unknown) => operator.openLibraryFile(path))
	// The dialog is the only place a destination is chosen; the window never names a path to write.
	handleWindow('saveSessionOutput', ({ window }, id: string, path: string) =>
		operator.saveSessionOutput(id, path, async (defaultName) => {
			if (!window) return undefined
			const picked = await dialog.showSaveDialog(window, {
				title: 'Save a copy',
				defaultPath: join(lastSaveFolder ?? app.getPath('downloads'), defaultName),
				// The file's own type first, so it is saved as what it is; "All files" stays last.
				filters: saveDialogFilters(defaultName),
			})
			if (picked.canceled || !picked.filePath) return undefined
			const target = keepExtension(picked.filePath, defaultName)
			lastSaveFolder = dirname(target)
			return target
		}),
	)
	handleWindow('saveImageCopy', ({ window }, name: unknown, dataUrl: unknown) =>
		saveImageCopy(name, dataUrl, {
			choose: async (defaultName) => {
				if (!window) return undefined
				const picked = await dialog.showSaveDialog(window, {
					title: 'Save a copy',
					defaultPath: join(lastSaveFolder ?? app.getPath('downloads'), defaultName),
					filters: saveDialogFilters(defaultName),
				})
				if (picked.canceled || !picked.filePath) return undefined
				const target = keepExtension(picked.filePath, defaultName)
				lastSaveFolder = dirname(target)
				return target
			},
			write: (target, bytes) => writeFile(target, bytes),
		}),
	)
	handle('resolveProjectLinks', (id: string, refs: string[]) =>
		operator.resolveProjectLinks(id, refs),
	)
	handle(
		'openProjectPath',
		(
			id: string,
			path: string,
			target: 'editor' | 'file-manager' | 'terminal' | 'system',
			line?: number,
		) => operator.openProjectPath(id, path, target, line),
	)
	handle('projectEditors', () => operator.projectEditors())
	handle('archivedConversations', (id: string, offset?: number) =>
		operator.archivedConversations(id, offset),
	)
	handle('openArchivedConversation', (id: string) => operator.openArchivedConversation(id))
	handle('deleteConversation', (id: string, options?: unknown) =>
		operator.deleteConversation(id, deleteOptions(options)),
	)
	handle('restoreConversation', (sessionId: string) => operator.restoreConversation(sessionId))
	handle('openPal', (id: string) => operator.openPal(id))
	handle('palComputer', async (id: string) => {
		const state = await operator.palComputer(id)
		palComputerIdle.observe(id, state.status === 'ready')
		return state
	})
	handle('palInboxStart', (palId: string) => operator.palInboxStart(palId))
	handle('startPalInbox', (palId: string) => operator.startPalInbox(palId))
	handle('startPalComputer', async (id: string) => {
		// A computer that is starting is in use: the machine must not be stopped under it.
		palComputerIdle.observe(id, true)
		try {
			const state = await operator.startPalComputer(id)
			palComputerIdle.observe(id, state.status === 'ready' || state.requiresStop === true)
			return state
		} catch (error) {
			palComputerIdle.observe(id, false)
			throw error
		}
	})
	handle('stopPalComputer', async (id: string) => {
		const state = await operator.stopPalComputer(id)
		palComputerIdle.observe(id, state.status === 'ready' || state.requiresStop === true)
		return state
	})
	handle('palComputerSetup', (fresh?: boolean) => palComputerSetup.view(fresh === true))
	// Main runs only the plan it computed in its own latest check; the id is a confirmation, not an input.
	handle('runPalComputerSetup', (planId: unknown, palId?: unknown) =>
		palComputerSetup.run(planId, typeof palId === 'string' ? palId : undefined),
	)
	handle('restartPc', () =>
		restartPc({
			platform: process.platform,
			due: palComputerSetup.restartIsDue(),
			spawn: (program, args, options) => spawn(program, args, options),
			onError: (error) => diagnostics.record('restart_failed', { error }),
		}),
	)
	handle('rebootPalComputer', (id: string, generation: string) =>
		operator.rebootPalComputer(id, generation),
	)
	handle('palScreen', (id: string, generation?: string) => operator.palScreen(id, generation))
	handle('openPalComputerStream', (id: string, generation: string) =>
		operator.openPalComputerStream(id, generation),
	)
	handle('closePalComputerStream', (id: string) => operator.closePalComputerStream(id))
	handle('humanComputer', () => humanComputer())
	handle('takeOverPalComputer', (id: string, generation: string) =>
		operator.takeOverPalComputer(id, generation),
	)
	handle('returnPalComputerControl', (id: string, generation: string) =>
		operator.returnPalComputerControl(id, generation),
	)
	handle('palComputerInput', (id: string, generation: string, input: PalComputerInput) =>
		operator.palComputerInput(id, generation, input),
	)
	handle('openChat', async () => {
		const project = await operator.openChat()
		saveProjects()
		return project
	})
	handle('openScheduledRun', async (sessionId: string, folder?: string) => {
		const opening = await operator.openScheduledRun(sessionId, folder)
		if (opening.kind === 'opened') saveProjects()
		return opening
	})
	// Chats without a project keep their files in a folder of their own; the empty ones that
	// nobody came back to are taken away, once after the first screen and then daily. Nothing with a file in it
	// is ever deleted.
	// A scheduled task works in its folder: a chat's own folder that a task points at stays, empty
	// or not. Paths are compared as the file system does (Windows folds case). When the schedule
	// cannot be read, nothing is swept this time.
	const sweepScratch = async () => {
		const scheduled = await operator.scheduledFolders()
		await sweepScratchFolders({
			userData: app.getPath('userData'),
			now: Date.now(),
			inUse: folderIn(
				[...operator.scratchPathsInUse(), ...scheduled],
				process.platform === 'win32',
			),
		})
	}
	const sweepScratchSafely = () =>
		void sweepScratch().catch((error) =>
			diagnostics.record('ipc_failed', { operation: 'sweepScratch', error }),
		)
	// It asks the schedule, whose engine the first screen does not need.
	whenFirstScreenDone(sweepScratchSafely)
	setInterval(sweepScratchSafely, 24 * 60 * 60 * 1000).unref()
	const folderAccess = new FolderAccess({
		openProject: (path) => operator.openProject(path),
		findProject: (id) => operator.listProjects().find((item) => item.id === id),
		listProjects: () => operator.listProjects(),
		trust: (id, approve, asked) => operator.trust(id, approve, asked),
		lookAtSettings: folderFingerprint,
		// What would start by itself comes from the engine's own reading of the folder; the
		// dialog's parser answers only when the engine cannot.
		inspectFolder: (path, signal) => inspectFolderWithHooks(path, folderHooks, signal),
		// A folder the engine does not trust yet waits for the trust dialog before anything opens it.
		alreadyTrusted: (path) => engineTrustList.trusts(path),
		// After the person trusts it the row comes back at once and the engine starts behind it.
		openTrusted: async (path, approve, asked) => {
			const opened = await operator.openCreatedProject(path, undefined, approve, asked)
			void opened.ready.then(
				() => saveProjects(),
				// The row stays, in its error state with Try again.
				() => undefined,
			)
			return opened.row
		},
	})
	handleWindow('openProject', async ({ id: windowId, window }) => {
		if (!window) return null
		const chosen = await folderPicker.choose(window, { title: 'Open a project', kind: 'project' })
		if (!chosen) return null
		window.webContents.send('namzu:event', { kind: 'folder-chosen' })
		const ready = pickClock('project')
		// A folder the engine already trusts opens as it is; any other waits for the trust dialog.
		const project = await folderAccess.picked(windowId, chosen)
		rememberPendingKind(project, 'project')
		saveProjects()
		ready(project)
		return project
	})
	handleWindow('locateProject', async ({ id: windowId, window }, id: string) => {
		if (!window) return null
		const missing = operator.missingProject(id)
		if (!missing) throw new ExpectedHostAnswer('This project is no longer waiting for its folder.')
		const chosen = await folderPicker.choose(window, {
			title: `Find the folder for \u201c${missing.name}\u201d`,
			kind: 'locate',
		})
		if (!chosen) return null
		window.webContents.send('namzu:event', { kind: 'folder-chosen' })
		const ready = pickClock('locate')
		// The conversations stay with the project: the new folder takes over its id when it connects.
		operator.expectRelocation(await canonicalFolderAsync(chosen), id)
		const project = await folderAccess.picked(windowId, chosen)
		rememberPendingKind(project, 'locate')
		if (project.id !== id && !project.pending) await operator.removeProject(id)
		saveProjects()
		ready(project)
		return project
	})
	handleWindow('pickProjectFolder', async ({ id: windowId, window }, dropped?: unknown) => {
		if (dropped !== undefined) return markBroad(await newProjectFolders.remember(windowId, dropped))
		if (!window) return null
		const chosen = await folderPicker.choose(window, { title: 'Add a folder', kind: 'new-project' })
		if (!chosen) return null
		const ready = folderPicker.ready('new-project')
		const folder = await newProjectFolders.remember(windowId, chosen)
		ready()
		return markBroad(folder)
	})
	handle('newProjectLocation', () => newProjectsFolder().path)
	handleWindow('createProject', async ({ id: windowId }, input: unknown) => {
		const form = readNewProjectInput(input)
		const chosen = newProjectFolders.take(windowId, form.folders)
		const asked: NewProjectAsked = {
			name: form.name,
			brief: form.brief,
			...(form.icon ? { icon: form.icon } : {}),
			// Looked at before anything is made, so a refusal leaves the form as it was.
			folders: await furtherProjectFolders(chosen, {
				canonical: canonicalFolderAsync,
				broad: broadProjectFolder,
				// Canonical paths carry the letter case the disk has, so they are compared as they are.
				caseInsensitive: false,
			}),
		}
		// The chosen folders are kept until a project exists for them: after a refusal or a
		// cancelled trust dialog the form is still there and Create works again.
		const done = () => newProjectFolders.forget(windowId, chosen)
		if (chosen[0]) {
			// A folder the person chose is used as it is: the pick is the consent, as for any project.
			const ready = pickClock('new-project')
			const known = await projectAtFolder(chosen[0])
			// Opening its folder again would start the engine of a project the person paused.
			if (known?.row && projectPause.isPaused(known.id)) {
				done()
				return { ...known.row, alreadyAdded: true as const }
			}
			const project = await folderAccess.picked(windowId, chosen[0])
			rememberPendingKind(project, 'new-project')
			ready(project)
			if (project.pending) {
				// What the form asked for waits for the person's answer; `trustFolder` applies it.
				const token =
					project.broadFolder?.token ?? project.riskySettings?.token ?? project.trustCheck?.token
				if (token) {
					pendingNewProjects.set(token, { ...asked, path: chosen[0] })
					if (pendingNewProjects.size > 16)
						pendingNewProjects.delete(pendingNewProjects.keys().next().value as string)
				}
				return project
			}
			done()
			if (project.alreadyAdded) return project
			saveProjects()
			if (known) return { ...project, alreadyAdded: true as const }
			return await finishNewProject(project, asked)
		}
		// No folder chosen: the project has none. It works in Namzu's own files area for it, under
		// the Namzu home, and the person gives it folders later. Nothing is made in Documents.
		// The home is resolved first: the project is opened by its real path, and its record must say the same.
		await mkdir(namzuHome(), { recursive: true, mode: 0o700 })
		const record = projectRecords.addFolderless({
			name: form.name,
			home: await realpath(namzuHome()),
		})
		const filesFolder = record.filesFolder as string
		try {
			await mkdir(filesFolder, { recursive: true, mode: 0o700 })
			projectNameStore.set(filesFolder, form.name)
			// Creating it is the consent: a folder Namzu made for the project needs no trust question.
			const opened = await operator.openCreatedProject(filesFolder)
			saveProjects()
			void opened.ready.then(
				() => saveProjects(),
				() => undefined,
			)
			done()
			return await finishNewProject(opened.row, asked)
		} catch (failure) {
			// The project never registered: forget it. Its (empty) files folder is left, never removed.
			projectRecords.remove(record.id)
			projectNameStore.set(filesFolder, undefined)
			throw failure
		}
	})
	handleWindow('checkFolder', ({ id: windowId }, token: string) =>
		folderAccess.check(windowId, token),
	)
	handleWindow('cancelFolderCheck', ({ id: windowId }, token: string) => {
		folderAccess.cancel(windowId, token)
		pendingNewProjects.delete(token)
		pendingFolderKinds.delete(token)
	})
	handleWindow('trustFolder', async ({ id: windowId }, token: string) => {
		const asked = pendingNewProjects.get(token)
		// Looked at again, before the answer adds the folder: it may have become a project since.
		const known = asked?.path ? await projectAtFolder(asked.path) : undefined
		const row = folderPicker.ready(pendingFolderKinds.get(token) ?? 'project', 'row')
		pendingFolderKinds.delete(token)
		const project = await folderAccess.admit(windowId, token)
		saveProjects()
		row()
		if (!asked) return project
		pendingNewProjects.delete(token)
		if (known) return { ...project, alreadyAdded: true as const }
		return finishNewProject(project, asked)
	})
	// The first-run page's folder search. What it found stays here, per window, so adding folders
	// accepts only paths the search itself returned.
	const scannedFolders = new Map<string, Set<string>>()
	const scanning = new Set<string>()
	handleWindow('scanProjects', async ({ id: windowId }) => {
		if (scanning.has(windowId)) throw new ExpectedHostAnswer('Still looking for your folders.')
		scanning.add(windowId)
		try {
			const home = homedir()
			const result = await scanProjects({
				platform: process.platform,
				home,
				env: process.env,
				own: [
					app.getPath('userData'),
					process.env.NAMZU_HOME || join(home, '.namzu'),
					app.getPath('appData'),
				],
				tmp: [tmpdir(), '/tmp', '/var/tmp'],
				now: () => Date.now(),
			})
			scannedFolders.set(windowId, new Set(result.folders.map((folder) => folder.path)))
			return result
		} finally {
			scanning.delete(windowId)
		}
	})
	handleWindow('trustScannedFolders', async ({ id: windowId }, asked: unknown) => {
		const offered = scannedFolders.get(windowId)
		if (!Array.isArray(asked) || asked.length > 100 || !offered)
			throw new ExpectedHostAnswer('Look for your folders again, then choose which to add.')
		const results: TrustScannedResult['results'] = []
		for (const path of asked) {
			// A path the search did not return is never added on the window's word.
			if (typeof path !== 'string' || !offered.has(path)) {
				results.push({ path: String(path), status: 'failed' })
				continue
			}
			results.push({ path, status: await addScannedFolder(windowId, path) })
		}
		saveProjects()
		return { results } satisfies TrustScannedResult
	})
	/**
	 * Adds one folder the person ticked and confirmed. A folder that is broad, or that would start
	 * something by itself, is not added here: it needs the folder dialog's closer look.
	 */
	const addScannedFolder = async (
		windowId: string,
		path: string,
	): Promise<TrustScannedResult['results'][number]['status']> => {
		try {
			const project = await folderAccess.picked(windowId, path)
			if (project.alreadyAdded) return 'already'
			const token = project.trustCheck?.token
			if (!token) {
				// Not asked about trust by the engine's own list: only a plain, trusted project is done.
				return project.trusted && !project.pending && !project.broadFolder && !project.riskySettings
					? 'added'
					: 'review'
			}
			const check = await folderAccess.check(windowId, token)
			if (check.broadFolder || check.failed || check.incomplete || check.found.length > 0) {
				folderAccess.cancel(windowId, token)
				return 'review'
			}
			await folderAccess.admit(windowId, token)
			return 'added'
		} catch (failure) {
			diagnostics.record('ipc_failed', { operation: 'trustScannedFolders', error: failure })
			return 'failed'
		}
	}
	handle('reconnectProject', (id: string) => operator.reconnect(id))
	handleWindow('restartProject', async ({ window }, id: string) => {
		const result = await operator.restart(id)
		if (!('confirm' in result)) return result.project
		const detail = [
			result.replies ? 'Any replies in progress will stop.' : '',
			result.permissions ? 'Any unanswered permission requests will close.' : '',
			result.threads ? 'Threads that are working will stop; you can resume them afterwards.' : '',
			'Your saved conversation history will still be available.',
		]
			.filter(Boolean)
			.join(' ')
		const { response } = await dialog.showMessageBox(window, {
			type: 'warning',
			message: 'Restart the project engine?',
			detail,
			buttons: ['Keep working', 'Restart engine'],
			defaultId: 0,
			cancelId: 0,
		})
		return response === 1 ? result.confirm() : result.project
	})
	handleWindow('trustProject', ({ id: windowId }, id: string, token?: string) =>
		folderAccess.confirm(windowId, id, token),
	)
	handle('conversations', async (id: string) => {
		const listed = await operator.listConversations(id)
		conversationMenus.changed()
		recordOnce('conversations_listed')
		return listed
	})
	handle('olderConversations', (id: string, load?: boolean) =>
		operator.olderConversations(id, load === true),
	)
	handle('restoreWorktree', (sessionId: string) => operator.restoreWorktree(sessionId))
	handle('continueInWorktree', (sessionId: string) => operator.continueInWorktree(sessionId))
	handle('worktreeInventory', () => operator.worktreeInventory())
	handle('deleteWorktree', (id: unknown, path: unknown, token: unknown) =>
		operator.deleteWorktree(id, path, token),
	)
	handle('worktreeSetup', (id: unknown, command?: unknown) => operator.worktreeSetup(id, command))
	handle('spokenWorktree', (sessionId: string, request: unknown) =>
		operator.spokenWorktree(sessionId, request),
	)
	handleWindow('newConversation', async ({ id: windowId }, id: string, options?: unknown) => {
		const before = workspace.view(windowId)
		const groupId =
			before.layout.windows.find((item) => item.id === windowId)?.focusedGroupId ??
			before.homeGroupId
		const wanted = options as { worktree?: unknown; background?: unknown } | undefined
		const conversation = await operator.newConversation(id, { worktree: wanted?.worktree })
		workspace.open(windowId, conversation.id, groupId, {
			keepFront: wanted?.background === true,
		})
		return conversation
	})
	handle('openOverview', (id: string) => operator.openOverview(id))
	handle('harnesses', (id: string, sessionId?: string) =>
		operator.rereadCurrent(sessionId, () => operator.harnesses(id, sessionId)),
	)
	handle(
		'selectHarness',
		async (id: string, engine: import('../shared/protocol.js').HarnessView['selected']) => {
			try {
				return await operator.selectHarness(id, engine)
			} catch (error) {
				// A newer choice replaced this one: the answer is whatever is selected now.
				if (!(error instanceof SupersededConversationSettingsError)) throw error
				return operator.currentHarnesses(id)
			}
		},
	)
	handleWindow('openConversation', async ({ id: windowId }, project: string, id: string) => {
		const before = workspace.view(windowId)
		const groupId =
			before.layout.windows.find((item) => item.id === windowId)?.focusedGroupId ??
			before.homeGroupId
		const existingOwner = locateWorkspaceTab(workspace.snapshot(), id)
		if (existingOwner) workspace.assertReadable(windowId, id)
		else workspace.open(windowId, id, groupId)
		try {
			let read = conversationReads.get(id)
			if (read && read.projectId !== project)
				throw new ExpectedHostAnswer('This conversation belongs to another project.')
			if (!read) {
				const promise = operator.openConversation(project, id).finally(() => {
					if (conversationReads.get(id)?.promise === promise) conversationReads.delete(id)
				})
				read = { projectId: project, promise }
				conversationReads.set(id, read)
			}
			const result = await read.promise
			workspace.assertReadable(windowId, id)
			// A project chat on screen: threads that waited for it may start now.
			void operator.openWaitingThreads(id)
			return result
		} catch (error) {
			if (!existingOwner) {
				workspace.abortTransfers(windowId)
				discardAbortedWindows()
				const current = locateWorkspaceTab(workspace.snapshot(), id)
				if (current?.windowId === windowId)
					workspace.action(windowId, {
						kind: 'close',
						tabId: id,
						groupId: current.groupId,
					})
			}
			throw error
		}
	})
	handleWindow(
		'rereadScheduledConversation',
		async ({ id: windowId }, project: string, id: string, waiting: unknown) => {
			workspace.assertReadable(windowId, id)
			const result = await operator.rereadScheduledConversation(project, id, waiting)
			workspace.assertReadable(windowId, id)
			return result
		},
	)
	handle('readAhead', (project: string, id?: string) => operator.readAhead(project, id))
	handleWindow('firstRead', async ({ id: windowId }, project: string, id: string) => {
		const told = await operator.firstTold(project, id)
		// Its tab may have been closed or moved meanwhile, and stays so.
		workspace.assertReadable(windowId, id)
		return told
	})
	handleWindow('readyConversation', async ({ id: windowId }, project: string, id: string) => {
		await operator.rereadCurrent(id, () => operator.readyConversation(project, id))
		workspace.assertReadable(windowId, id)
	})
	handle('providers', (id: string, sessionId?: string, lookAgain?: boolean) =>
		operator.rereadCurrent(sessionId, () => operator.providers(id, sessionId, lookAgain === true)),
	)
	handle('models', (id: string, provider: string, sessionId?: string) =>
		operator.rereadCurrent(sessionId, () => operator.models(id, provider, sessionId)),
	)
	handle('modelSettings', (id: string, provider: string, model: string, sessionId?: string) =>
		operator.rereadCurrent(sessionId, () => operator.modelSettings(id, provider, model, sessionId)),
	)
	handle('plugins', (id: string, sessionId?: string) =>
		operator.rereadCurrent(sessionId, () => operator.plugins(id, sessionId)),
	)
	handle('setPluginEnabled', (id: string, name: string, enabled: boolean) =>
		operator.setPluginEnabled(id, name, enabled),
	)
	handle('selectProvider', async (id: string, provider: string, model?: string) => {
		try {
			await operator.selectProvider(id, provider, model)
		} catch (error) {
			// A newer choice replaced this one; that choice is the one in force.
			if (!(error instanceof SupersededConversationSettingsError)) throw error
		}
	})
	handle('selectAuto', async (id: string) => {
		try {
			await operator.selectAuto(id)
		} catch (error) {
			// A newer choice replaced this one; that choice is the one in force.
			if (!(error instanceof SupersededConversationSettingsError)) throw error
		}
	})
	const choosingFiles = new Set<string>()
	handleWindow('pickAttachments', async ({ id: windowId, window }, owner: string) => {
		operator.attachments(owner)
		if (choosingFiles.has(windowId))
			throw new ExpectedHostAnswer('Finish choosing files before adding more.')
		choosingFiles.add(windowId)
		try {
			const picked = await dialog.showOpenDialog(window, {
				title: `Attach files (${ATTACHMENT_PICKER_HINT})`,
				message: ATTACHMENT_PICKER_HINT,
				properties: ['openFile', 'multiSelections'],
				filters: ATTACHMENT_PICKER_FILTERS,
			})
			if (!owner.startsWith('project:')) workspace.assertOwner(windowId, owner)
			const projectOwner = projectDraftOwner(owner)
			if (projectOwner?.workspace)
				workspace.assertProjectDraft(windowId, projectOwner.workspace.groupId, true)
			return picked.canceled ? [] : await operator.readChosenFiles(owner, picked.filePaths)
		} finally {
			choosingFiles.delete(windowId)
		}
	})
	handle('addAttachments', (owner: string, files: AttachmentInput[]) =>
		operator.addAttachments(owner, files),
	)
	handle('attachments', (owner: string) => operator.attachments(owner))
	handle('locateFiles', (owner: string, paths: string[]) => operator.locateFiles(owner, paths))
	handle('attachFileCopy', (owner: string, path: string) => operator.attachFileCopy(owner, path))
	handle('removeAttachment', (owner: string, id: string) => operator.removeAttachment(owner, id))
	handle('replaceAttachment', (owner: string, id: string, file: AttachmentInput, notes?: string) =>
		operator.replaceAttachment(owner, id, file, notes),
	)
	handle('moveAttachments', (owner: string, target: string, words?: string, only?: string[]) =>
		operator.moveAttachments(owner, target, words, only),
	)
	// The person's own message lets a watch they stopped go on.
	handle('send', (id: string, prompt: string, options?: DesktopSendOptions) => {
		personWrote(id)
		return operator.send(id, prompt, options)
	})
	handle('sendCurrent', (id: string, prompt: string, options?: DesktopSendOptions) => {
		personWrote(id)
		return operator.sendCurrent(id, prompt, options)
	})
	handle(
		'retryTurn',
		(
			id: string,
			turnId: string,
			checkpointId: string,
			options?: Omit<DesktopSendOptions, 'attachmentIds'>,
		) => operator.retryTurn(id, turnId, checkpointId, options),
	)
	handle('retryLastTurn', (id: string) => operator.retryLastTurn(id))
	handle('stopHandoff', (id: string) => {
		prWatch?.stopped(id)
		return operator.stopHandoff(id)
	})
	handle('continueWithoutReply', (id: string) => operator.continueWithoutReply(id))
	// Stop pressed before anything of the reply was shown.
	handle('takeBackMessage', (id: string) => {
		prWatch?.stopped(id)
		return operator.takeBack(id)
	})
	handle('reopenLastMessage', (id: string, messageId: string, options?: { inPlace?: boolean }) =>
		operator.reopenLastMessage(id, messageId, options),
	)
	handle(
		'editLastMessage',
		(id: string, messageId: string, prompt: string, options?: DesktopSendOptions) => {
			personWrote(id)
			return operator.editLastMessage(id, messageId, prompt, options)
		},
	)
	handle('undoStatus', (id: string, turnIds?: string[]) =>
		operator.rereadCurrent(id, () => operator.undoStatus(id, turnIds)),
	)
	handle('readToolImage', (id: string, call: string, index: number) =>
		operator.readToolImage(id, call, index),
	)
	handle('readAttachmentImage', (id: string, messageId: string, index: number, full?: boolean) =>
		operator.readAttachmentImage(id, messageId, index, full === true),
	)
	handle('toolOutputSupported', (id: string) => operator.toolOutputSupported(id))
	handle('earlierHistory', (id: string, before: number) => operator.earlierHistory(id, before))
	handle('wholeMessage', (id: string, messageId: string) => operator.wholeMessage(id, messageId))
	handle('toolOutput', (id: string, turn: string, call: string, offset?: number) =>
		operator.toolOutput(id, turn, call, offset),
	)
	handle('turnRestoreSupport', (id: string) => operator.turnRestoreSupport(id))
	handle('rewindCode', (id: string, before: Parameters<typeof operator.rewindCode>[1]) =>
		operator.rewindCode(id, before),
	)
	handle('prepareRewind', (id: string, before: Parameters<typeof operator.prepareRewind>[1]) =>
		operator.prepareRewind(id, before),
	)
	handle('switchRewind', (id: string, rewind: Parameters<typeof operator.switchRewind>[1]) =>
		operator.switchRewind(id, rewind),
	)
	handle('listCommands', (projectId: string, id?: string) => operator.listCommands(projectId, id))
	handle('listMentions', (projectId: string, id?: string) => operator.listMentions(projectId, id))
	handle('compactConversation', (id: string, instructions?: string) =>
		operator.compactConversation(id, instructions),
	)
	handle(
		'undoPreview',
		(id: string, turnId: string, options?: { alsoUndoLater?: boolean; redo?: boolean }) =>
			operator.undoPreview(id, turnId, options),
	)
	handle(
		'undoTurn',
		(id: string, turnId: string, planToken: string, options?: DesktopUndoOptions) =>
			operator.undoTurn(id, turnId, planToken, options),
	)
	handle('draft', (id: string) => operator.draft(id))
	// Not in `readOwners`: a tab this window no longer has is answered `gone`, not refused.
	handleWindow('unsentOfTab', ({ id: windowId }, tabId: unknown) =>
		unsentOfTab(tabId, {
			holds: (id) => {
				try {
					workspace.assertReadable(windowId, id)
					return true
				} catch {
					return false
				}
			},
			draft: async (id) => operator.draft(id),
			attachments: async (id) => operator.attachments(id),
		}),
	)
	handle('saveDraft', (id: string, draft: string) => operator.saveDraft(id, draft))
	handle('modelMemory', () => operator.modelMemory.get())
	handle('setModelMemory', (kind, model, enabled) => operator.modelMemory.set(kind, model, enabled))
	handle('draftSettings', (owner: string) => operator.readDraftSettings(owner))
	handle('saveDraftSettings', (owner: string, value: DraftSettings) =>
		operator.saveDraftSettings(owner, value),
	)
	handle('cancel', stopReply)
	handle('takeQueued', (id: string, itemId?: string) => operator.takeQueued(id, itemId))
	handle('updateQueued', (id: string, itemId: string, prompt: string, command?: boolean) =>
		operator.updateQueued(id, itemId, prompt, command),
	)
	handleWindow(
		'holdQueued',
		({ id }, sessionId: string, itemId: string, held: boolean, unsaved?: boolean) => {
			// Only taking a hold asks for the conversation: its tab may have moved by the time the
			// editor lets go, and the ledger releases only what this window holds.
			if (held === true) workspace.assertOwner(id, sessionId)
			operator.holdQueued(id, sessionId, itemId, held === true, unsaved === true)
		},
	)
	handle('sendNow', (id: string, itemId?: string) => operator.sendNow(id, itemId))
	handle('resumeQueued', (id: string) => operator.resumeQueued(id))
	handle('runInBackground', (id: string, itemId?: string) => operator.runInBackground(id, itemId))
	handle('runShellCommand', (id: string, command: string, runId: string, worktree?: unknown) => {
		personWrote(id)
		return operator.runShellCommand(id, command, runId, worktree)
	})
	handle('stopShellCommand', (id: string, runId: string) => operator.stopShellCommand(id, runId))
	handle('dropReplacement', (id: string, messageId: string) =>
		operator.dropReplacement(id, messageId),
	)
	handle('withdrawLiveInput', (id: string, inputId: string) =>
		operator.withdrawLiveInput(id, inputId),
	)
	handle('removeQueued', (id: string, itemId: string) => operator.removeQueued(id, itemId))
	handle('moveQueued', (id: string, itemId: string, beforeId: string | null) =>
		operator.moveQueued(id, itemId, beforeId),
	)
	handle('respondPermission', (id: string, request: string, response: PermissionResponse) =>
		operator.respondPermission(id, request, response),
	)
	handle('answerQuestion', (id: string, request: string, response: unknown) =>
		operator.answerQuestion(id, request, response),
	)
	handle('secretPrompts', (id: string) => operator.secretPrompts(id))
	handle('answerSecret', (id: string, request: string, answer: unknown) =>
		operator.answerSecret(id, request, answer),
	)
	handle('revokeComputerApp', (id: string, app: string) => operator.revokeComputerApp(id, app))
	handle('computerAllowedApps', () => operator.alwaysAllowedApps())
	handle('removeComputerAllowedApp', (app: unknown) => operator.removeAlwaysAllowedApp(app))
	handle('browserHistory', (request: unknown) =>
		browsingHistory.handle(readBrowserHistoryRequest(request)),
	)
	handle('browserAllowedSites', () => operator.alwaysAllowedSites())
	handle('removeBrowserAllowedSite', (origin: unknown) => operator.removeAlwaysAllowedSite(origin))
	handle('removeConversationAllow', (id: string, key: string) =>
		operator.removeConversationAllow(id, key),
	)
	handle('jobs', (id: string) => operator.jobs(id))
	handle('backgroundWorkStatuses', () => operator.backgroundWorkStatuses())
	handle('refreshTasks', (id: string) => operator.refreshTasks(id))
	handle('listAgents', (id: string) => operator.listAgents(id))
	handle('threadMarks', (projectId: unknown) => operator.threadMarks(projectId))
	handle('markThread', (projectId: unknown, name: unknown, change: unknown) =>
		operator.markThread(projectId, name, change),
	)
	handle('agentSupport', (id: string) => operator.agentSupport(id))
	handle('readAgent', (id: string, child: string, cursor?: number) =>
		operator.readAgent(id, child, cursor),
	)
	handle('stopAgent', (id: string, child: string) => operator.stopAgent(id, child))
	handle('setThreadPaused', (id: string, child: string, paused: boolean) =>
		operator.setThreadPaused(id, child, paused),
	)
	handle('agentMessageSupport', (id: string) => operator.agentMessageSupport(id))
	handle('sendAgent', (id: string, child: string, message: string) =>
		operator.sendAgent(id, child, message),
	)
	handle('readJob', (id: string, job: string) => operator.readJob(id, job))
	handle('contextUsage', (id: string, detail?: 'summary' | 'full') =>
		operator.contextUsage(id, detail),
	)
	handle('setAutoCompact', (id: string, provider: string, model: string, value: 'auto' | number) =>
		operator.setAutoCompact(id, provider, model, value),
	)
	handle('stopJob', (id: string, job: string) => operator.stopJob(id, job))
	handle('autoVerify', (id: string) => operator.autoVerify(id))
	handle('setAutoVerify', (id: string, on: unknown) => operator.autoVerify(id, on === true))
	handle('devServers', (id: string) => operator.devServers(id))
	handle('devServerDetect', (id: string) => operator.devServerDetect(id))
	handle('devServerAdd', (id: string, name: unknown) => operator.devServerAdd(id, name))
	handle('devServerWake', (id: string) => operator.devServerWake(id))
	handle('devServerRun', (id: string, name: unknown) => operator.devServerRun(id, name))
	handle('devServerStop', (id: string, name: unknown) => operator.devServerStop(id, name))
	handle('devServerLog', (id: string, name: unknown) => operator.devServerLog(id, name))
	handle('skipWorkflowAgent', (id: string, runId: string, index: number) =>
		operator.skipWorkflowAgent(id, runId, index),
	)
}
// The development and unpacked app have no embedded executable icon; an installed build does, and
// ships no build/ folder, so this is then undefined and the executable's own icon is used.
const windowIconPath = join(
	here,
	'../../build',
	process.platform === 'win32'
		? 'icon.ico'
		: process.platform === 'darwin'
			? 'icon-mac.png'
			: 'icon.png',
)
const windowIcon = existsSync(windowIconPath) ? windowIconPath : undefined
/** The standard right-click menu (edit actions, spelling, links, images) on a window's own page. */
function attachContextMenu(window: BrowserWindow): void {
	const contents = window.webContents
	contents.on('context-menu', (_event, params) => {
		const spellcheck = contents.session.spellCheckerEnabled
		const template = buildContextMenuTemplate(params, { spellcheck })
		if (template.length === 0) return
		const items: MenuItemConstructorOptions[] = template.map((entry) => {
			if ('type' in entry) return { type: 'separator' }
			if ('role' in entry) return { role: entry.role, enabled: entry.enabled }
			switch (entry.action) {
				case 'replace-misspelling':
					return { label: entry.label, click: () => contents.replaceMisspelling(entry.word) }
				case 'add-to-dictionary':
					return {
						label: entry.label,
						click: () => contents.session.addWordToSpellCheckerDictionary(entry.word),
					}
				case 'copy-image':
					return { label: entry.label, click: () => contents.copyImageAt(entry.x, entry.y) }
				case 'open-link':
					return {
						label: entry.label,
						click: () => {
							try {
								void shell.openExternal(externalSourceUrl(entry.url))
							} catch {
								// Only web links open; anything else stays unopened.
							}
						},
					}
				case 'copy-link':
					return { label: entry.label, click: () => clipboard.writeText(entry.url) }
			}
		})
		Menu.buildFromTemplate(items).popup({ window })
	})
}
async function createWindow(
	windowId: string = randomUUID(),
	savedBounds?: WorkspaceWindowBounds,
): Promise<void> {
	const bounds = clampWorkspaceBounds(
		savedBounds,
		screen.getAllDisplays().map((display) => display.workArea),
	)
	workspace.addWindow(windowId, bounds)
	heardAppearance = resolveWindowAppearance(heardAppearanceSetting, nativeTheme.shouldUseDarkColors)
	const window = new BrowserWindow({
		title: appTitle,
		...(windowIcon ? { icon: windowIcon } : {}),
		...bounds,
		minWidth: 560,
		minHeight: 460,
		backgroundColor: WINDOW_CAPTION_FILL[heardAppearance],
		show: false,
		...windowChromeOptions(process.platform, heardAppearance),
		webPreferences: {
			// The saved zoom from the first frame; put on only after the load, the page would grow on screen.
			zoomFactor: settingsStore.get().appZoom / 100,
			preload: join(here, '../preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
		},
	})
	windows.register(windowId, window)
	if (process.platform === 'darwin' && windows.entries().length === 1) refreshCommandMenu?.()
	attachContextMenu(window)
	// The page names itself `Namzu`; a test profile keeps the title that says which profile it is.
	if (testProfile !== undefined)
		window.on('page-title-updated', (event) => {
			event.preventDefault()
			window.setTitle(appTitle)
		})
	applyWindowMode(window, readWindowMode(viewState, windowId))
	// A load brings the zoom the window was made with; the saved one is put on the page each time,
	// before the page is drawn.
	window.webContents.on('did-navigate', () => applyAppZoom(window))
	window.webContents.on('did-finish-load', () => applyAppZoom(window))
	const paneHost = new BrowserPaneHost({
		window,
		pointing: {
			overlay: () => new WebContentsView({ webPreferences: pickOverlayPreferences() }),
			pointer: () => new WebContentsView({ webPreferences: pointerViewPreferences() }),
			images: nativeImage,
			reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
		},
		createView: (partition, popup) =>
			new WebContentsView(
				popup ? { webContents: popup } : { webPreferences: pageViewPreferences(partition) },
			),
		// The dialog is the engine's way to get an answer before the page is left or kept.
		askToLeave: () =>
			!window.isDestroyed() &&
			window.isVisible() &&
			dialog.showMessageBoxSync(window, {
				type: 'question',
				message: 'Leave site?',
				detail: 'Changes you made may not be saved',
				buttons: ['Stay', 'Leave'],
				defaultId: 0,
				cancelId: 0,
				noLink: true,
			}) === 1,
		shortcuts: () => settingsStore.get().commandShortcuts,
		popupMenu: (items) => {
			if (!window.isDestroyed()) Menu.buildFromTemplate(items).popup({ window })
		},
		copyText: (text) => clipboard.writeText(text),
		openOutside: (url) => {
			try {
				// A computer with no working handler for web links refuses; there is nothing to undo.
				void shell.openExternal(externalSourceUrl(url)).catch(() => undefined)
			} catch {
				// Only web links open; anything else stays unopened.
			}
		},
		saving: {
			folder: () => app.getPath('downloads'),
			ask: (item, suggested) => item.setSaveDialogOptions({ defaultPath: suggested }),
			show: (path) => shell.showItemInFolder(path),
			finished: (path) => app.dock?.downloadFinished(path),
			picture: async (name, png) => {
				if (window.isDestroyed()) return undefined
				const picked = await dialog.showSaveDialog(window, {
					defaultPath: join(app.getPath('downloads'), name),
					filters: [{ name: 'PNG image', extensions: ['png'] }],
				})
				if (picked.canceled || !picked.filePath) return undefined
				await writeFile(picked.filePath, png)
				return picked.filePath
			},
		},
		sessionOf: (partition) => session.fromPartition(partition),
		frameOf: (processId, routingId) => webFrameMain.fromId(processId, routingId),
		workFolder: (sessionId) => operator.browserWorkFolder(sessionId),
		caseless: process.platform === 'win32',
		cookieScope: () => settingsStore.get().browserCookies,
		tabState: viewState,
		history: browsingHistory,
		send: (state) => {
			if (!window.isDestroyed()) window.webContents.send('namzu:browser-event', state)
		},
	})
	browserPanes.set(windowId, paneHost)
	paneWindows.set(windowId, window)
	// Told only on macOS; the pane decides by where the pointer is.
	window.on('swipe', (_event, direction) =>
		paneHost.swipe(direction, screen.getCursorScreenPoint()),
	)
	agentPaneRelay.addHost(paneHost)
	// The header's menu button stands in for the menu bar; keep the native accelerators without
	// adding the operating system's menu row on Windows and Linux.
	if (process.platform !== 'darwin') window.setMenuBarVisibility(false)
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	const recovery = new WindowRecovery({
		timers: {
			now: () => Date.now(),
			after: (ms, run) => {
				const timer = setTimeout(run, ms)
				return () => clearTimeout(timer)
			},
		},
		reload: () => {
			if (window.isDestroyed() || quitting) return
			if (!window.isVisible() && !window.isMinimized()) window.show()
			void window.loadURL(page).catch(() => {
				// A failed load reaches did-fail-load, which shows the card; nothing more to do here.
			})
		},
		safeRestart: () => {
			if (window.webContents.getURL().startsWith('data:text/html')) restartWithoutExtensions()
		},
		showCard: (cause) => {
			if (window.isDestroyed() || quitting) return
			const html = recoveryCardPage(cause, {
				platform: process.platform,
				appearance: heardAppearance,
			})
			void window.loadURL(recoveryCardUrl(html)).catch((error) => {
				diagnostics.record('renderer_load_failed', { error })
			})
			// A window that failed before its first paint would otherwise never appear.
			if (!window.isVisible() && !window.isMinimized()) window.show()
		},
		hangExpired: () => diagnostics.record('renderer_process_gone', { reason: 'renderer-hung' }),
		endProcess: () => window.webContents.forcefullyCrashRenderer(),
		closed: () => window.isDestroyed() || window.webContents.isDestroyed(),
	})
	window.webContents.on('will-navigate', (event, url) => {
		// Recovery links are consumed here and only act while the card is showing.
		if (recovery.navigation(url)) {
			event.preventDefault()
			return
		}
		if (url !== page) event.preventDefault()
	})
	window.webContents.on('will-redirect', (event, url) => {
		if (url !== page) event.preventDefault()
	})
	window.webContents.on('will-attach-webview', (event) => event.preventDefault())
	const abortTransfers = () => {
		localSpeechRouting.cancelWindow(windowId)
		newProjectFolders.closeWindow(windowId)
		voiceInput.stopWindow(windowId)
		workspace.abortTransfers(windowId)
		discardAbortedWindows()
	}
	window.on('unresponsive', () => {
		abortTransfers()
		recovery.unresponsive()
	})
	window.on('responsive', () => recovery.responsive())
	window.webContents.on('render-process-gone', (_event, details) => {
		diagnostics.record('renderer_process_gone', {
			reason: 'process-ended',
			exitCode: details.exitCode,
		})
		abortTransfers()
		// What the page last wrote is on disk before anything reloads it.
		viewState.flush()
		terminals.releaseWindow(windowId)
		recovery.processGone(details.reason, details.exitCode)
	})
	window.webContents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
		if (isMainFrame) {
			diagnostics.record('renderer_load_failed', { exitCode: errorCode })
			abortTransfers()
			recovery.loadFailed(errorCode)
		}
	})
	window.webContents.on('preload-error', (_event, _path, error) => {
		diagnostics.record('renderer_failed', { error })
		abortTransfers()
	})
	window.webContents.on('console-message', (details) =>
		observeRendererConsole(diagnostics, details),
	)
	window.webContents.on('did-start-loading', () => window.webContents.setIgnoreMenuShortcuts(false))
	window.webContents.on('did-start-navigation', (details) => {
		// A new document cannot acknowledge the old document's queued audio.
		if (details.isMainFrame && !details.isSameDocument) {
			localSpeechRouting.cancelWindow(windowId)
			voiceInput.stopWindow(windowId)
			// What the old page had of Quick Entry goes to the new one.
			pendingEntries.leave(windowId)
			// The old document's views are gone; the new one attaches afresh and may take the keyboard.
			terminals.releaseWindow(windowId)
			browserPanes.get(windowId)?.hide()
		}
	})
	window.once('ready-to-show', () => {
		if (quitting) return
		window.show()
		recordOnce('window_shown')
	})
	// Showing, hiding and minimising change which conversations a person can see.
	window.on('show', reconcileViewed)
	window.on('hide', reconcileViewed)
	window.on('minimize', reconcileViewed)
	window.on('restore', reconcileViewed)
	// A focused window is the person looking; losing focus with something waiting signals again.
	window.on('focus', () => {
		windowFocusOrder.set(windowId, ++windowFocusSequence)
		projectWatches.get(windowId)?.focused()
		attention.refresh()
		notices.focused()
		bringBack.focused()
		applyHistoryMenu()
	})
	// A page loaded anew says again what it shows; one that is gone shows nothing and edits nothing.
	const showsNothing = () => {
		conversationsShown.forget(windowId)
		operator.releaseQueueHolds(windowId)
	}
	window.webContents.on('did-navigate', showsNothing)
	window.webContents.on('render-process-gone', showsNothing)
	// Moving between two windows blurs one before the other focuses: look again once it has settled.
	window.on('blur', () => attention.windowBlurred())
	// A window behind another one recedes. The window's own events are used, so focus moving into the
	// browser pane does not count as leaving it.
	const tellActive = () => {
		if (!window.isDestroyed()) window.webContents.send('namzu:window-active', window.isFocused())
	}
	window.on('focus', tellActive)
	window.on('blur', tellActive)
	window.webContents.on('did-finish-load', tellActive)
	// In full screen a Mac draws no traffic lights, so the header's buttons take their place.
	const tellFullScreen = () => {
		if (!window.isDestroyed())
			window.webContents.send('namzu:window-full-screen', window.isFullScreen())
	}
	window.on('enter-full-screen', tellFullScreen)
	window.on('leave-full-screen', tellFullScreen)
	window.webContents.on('did-finish-load', tellFullScreen)
	window.on('show', () => attention.refresh())
	window.on('restore', () => attention.refresh())
	const saveBounds = () => {
		if (!window.isDestroyed() && !window.isMinimized() && !window.isMaximized())
			workspace.setBounds(windowId, window.getBounds())
	}
	window.on('resized', saveBounds)
	window.on('moved', saveBounds)
	// Whether the window was maximized or full screen comes back with it.
	const saveMode = () => {
		// Hiding a full screen window at a quit takes it out of full screen: the person did not.
		if (!quitting) writeWindowMode(viewState, windowId, captureWindowMode(window))
	}
	window.on('maximize', saveMode)
	window.on('unmaximize', saveMode)
	window.on('enter-full-screen', saveMode)
	window.on('leave-full-screen', saveMode)
	window.on('close', (event) => {
		if (stopped || quitting || allowNativeClose.delete(windowId)) return
		event.preventDefault()
		// The last window ends the app on Windows and Linux unless the tray keeps it running, so its
		// close asks what a quit asks. Any other close asks about what only that window holds.
		const last = !staysRunningWithoutWindows() && windows.entries().length <= 1
		const asked = closeCleared.get(windowId)
		closeCleared.delete(windowId)
		// A window cleared by its own question that has since become the last one asks again.
		if (asked === undefined || (last && !asked)) {
			if (closeAsking.has(windowId)) return
			closeAsking.add(windowId)
			void (last ? mayQuit() : mayCloseWindow(window))
				.then((go) => {
					if (!go || window.isDestroyed()) return
					closeCleared.set(windowId, last)
					window.close()
				})
				.finally(() => closeAsking.delete(windowId))
			return
		}
		lastWindowCleared = asked ? windowId : undefined
		saveBounds()
		viewState.flush()
		// A window showing the recovery card, or whose process is gone, has no page to acknowledge
		// the close, so waiting for one would leave it open for half a minute.
		if (recovery.cardShowing || window.webContents.isCrashed() || firstRunPending === true) {
			workspace.abortTransfers(windowId)
			finishWindowClose(windowId, window)
			return
		}
		if (workspace.pendingNativeWindows().includes(windowId)) {
			workspace.abortTransfers(windowId)
			discardAbortedWindows()
			return
		}
		workspace.beginClose(windowId)
		discardAbortedWindows()
		if (closeTimers.has(windowId)) return
		const timer = setTimeout(() => {
			closeTimers.delete(windowId)
			workspace.cancelClose(windowId)
			// The quit this close would have been did not happen: the next one asks again.
			replyGuard.takeBack()
			diagnostics.record('ipc_failed', {
				operation: 'workspaceCloseReady',
				error: new Error('Workspace close was not acknowledged.'),
			})
		}, 30_000)
		timer.unref()
		closeTimers.set(windowId, timer)
	})
	if (process.platform === 'win32') window.on('session-end', flushForSessionEnd)
	window.on('closed', () => {
		windowFocusOrder.delete(windowId)
		closeCleared.delete(windowId)
		projectWatches.get(windowId)?.close()
		projectWatches.delete(windowId)
		recovery.dispose()
		localSpeechRouting.cancelWindow(windowId)
		voiceInput.stopWindow(windowId)
		terminals.releaseWindow(windowId)
		const closing = browserPanes.get(windowId)
		closing?.dispose()
		if (closing) agentPaneRelay.removeHost(closing)
		browserPanes.delete(windowId)
		paneWindows.delete(windowId)
		releaseAwake((_sessionId, hold) => hold.windowId === windowId)
		showsNothing()
		windows.remove(windowId)
		if (windows.entries().length === 0) operator.declineSecrets()
		historyStates.delete(windowId)
		tabMenuStates.delete(windowId)
		paneMenuStates.delete(windowId)
		quickDestinations.delete(windowId)
		// What this window still had of Quick Entry shows in the one in front, or in the next opened.
		if (pendingEntries.release(windowId)) {
			const other = pickWindowTarget(
				windows.entries(),
				windowFocusOrder,
				workspace.pendingNativeWindows(),
			)
			try {
				if (other && !other.isDestroyed())
					other.webContents.send('namzu:event', { kind: 'pending-entry' })
			} catch (error) {
				diagnostics.record('renderer_failed', { error })
			}
		}
		// A box kept out of sight is not a reason to stay running.
		if (!staysRunningWithoutWindows() && windows.entries().length === 0) {
			closeQuickEntry()
			// Nor is the mini window: it comes back with the app, as it was.
			miniWindow?.close()
		}
		if (process.platform === 'darwin' && windows.entries().length === 0 && !quitting)
			refreshCommandMenu?.()
		else applyHistoryMenu()
		const timer = closeTimers.get(windowId)
		if (timer) clearTimeout(timer)
		closeTimers.delete(windowId)
	})
	try {
		await window.loadURL(page)
	} catch {
		// The recovery card handles load failures. The closed event handles destroyed windows.
	}
}
// The system may send this for the start itself, so it does not say that the person asked for something.
app.on('activate', () => void bringMainWindow())
app.on('window-all-closed', () => {
	if (!staysRunningWithoutWindows()) app.quit()
})
const updateFeed = updateFeedFromEnv(process.env, { packaged: app.isPackaged })
function bakedUpdateConfig(): string | undefined {
	try {
		return readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8')
	} catch {
		return undefined
	}
}
/** The last hand-over to the installer, judged now: did the new version actually start? */
const updateAttemptDir = app.getPath('userData')
const lastUpdateAttempt = readUpdateAttempt(updateAttemptDir)
const lastUpdateOutcome = judgeUpdateAttempt(lastUpdateAttempt, app.getVersion())
// The swap helper's own line about the last update, when it did not end in the new version.
const lastSwapResult =
	process.platform === 'win32' && app.isPackaged
		? consumeUpdateResult(app.getPath('userData'))
		: undefined
if (lastSwapResult)
	diagnostics.record('update_result', {
		detail: `${lastSwapResult.kind} ${lastSwapResult.version}${lastSwapResult.via ? ` (via ${lastSwapResult.via})` : ''}: ${lastSwapResult.message}`,
		severity: lastSwapResult.kind === 'finished' ? 'info' : 'warn',
	})
/** The folder `Namzu.exe` runs from: what the swap helper renames. */
const installDir = dirname(process.execPath)
// The installer's own log is the only record of what a silent update did; keep its end in the diagnostic log.
const installerLog =
	process.platform === 'win32' && process.env.LOCALAPPDATA
		? join(process.env.LOCALAPPDATA, 'namzu-updater', installerLogFile)
		: process.platform === 'darwin'
			? join(
					app.getPath('home'),
					'Library',
					'Caches',
					`${APP_USER_MODEL_ID}.ShipIt`,
					macInstallerLogFile,
				)
			: undefined
if (installerLog && app.isPackaged) {
	const tail = readInstallerLogTail(installerLog, 6)
	if (tail)
		diagnostics.record('update_installer_log', {
			detail: tail,
			severity: installerRolledBack(tail) ? 'warn' : 'info',
		})
}
/** The old install folder an update leaves aside is removed once, after the first project is connected. */
let installLeftoversChecked = false
function removeInstallLeftoversOnce(): void {
	// The versioned layout's launcher cleans its own folders after a good start.
	if (versionedInstall) return
	if (installLeftoversChecked) return
	installLeftoversChecked = true
	const result = removeInstallLeftovers({
		execPath: process.execPath,
		platform: process.platform,
		packaged: app.isPackaged,
		runningVersion: app.getVersion(),
	})
	if (result.removed.length > 0)
		diagnostics.record('install_leftover_removed', { count: result.removed.length })
	if (result.failed.length > 0)
		diagnostics.record('install_leftover_removed', { count: 0, severity: 'warn' })
}
const layoutSeenFile = join(app.getPath('userData'), 'update-notes-seen.json')
const layoutDeps = versionedInstall
	? realLayoutDeps({
			layout: versionedInstall,
			// An app-update.yml with no feed (0.8.51 to 0.8.54) must not switch updates off: the build's own feed is used.
			feedBase: () => feedBaseFromAppUpdate(bakedUpdateConfig()) ?? BUILT_IN_FEED_BASE,
			resourcesPath: process.resourcesPath,
			record: (line) => diagnostics.record('update_swap_started', { detail: line }),
		})
	: undefined
/** Hands the restart to the launcher, ends the trial once the app is up, and tells what the last switch did. */
const layoutRuntime =
	versionedInstall && layoutDeps
		? new LayoutRuntime({
				...layoutDeps,
				pid: process.pid,
				relaunchArgs: () => (safeStart ? normalLaunchArgs : []),
				readSeen: () => layoutDeps.readSeen(layoutSeenFile),
				writeSeen: (keys) => layoutDeps.writeSeen(layoutSeenFile, keys),
				setTimer: (run, ms) => {
					setTimeout(run, ms).unref()
				},
			})
		: undefined
// A normal quit before the trial ended is not a failed start (a crash never reaches this event).
if (layoutRuntime) app.on('will-quit', () => layoutRuntime.onQuit())
// A version that started and failed was rolled back by the launcher: that is said once, and it is
// not an update to try again.
const rolledBackAttempt =
	lastUpdateOutcome === 'failed' &&
	lastUpdateAttempt !== undefined &&
	layoutRuntime?.failedVersions().includes(lastUpdateAttempt.to) === true
if (rolledBackAttempt && !clearUpdateAttempt(updateAttemptDir))
	diagnostics.record('update_failed', { operation: 'installUpdate' })
// Who kept the last switch from happening: the app's own finding, or the launcher's note.
const lastHolders: Holder[] =
	lastUpdateAttempt?.holders ??
	(layoutRuntime && lastUpdateAttempt
		? readBlockedNote(layoutRuntime.layout.root, lastUpdateAttempt.at)
		: [])
let layoutNotice: string | undefined
let rolledBackVersion: string | undefined
for (const note of layoutRuntime?.takeNotes() ?? []) {
	diagnostics.record('update_result', {
		detail: `${note.kind} ${note.version}: ${note.text}`,
		severity: note.kind === 'rolled-back' ? 'warn' : 'info',
	})
	if (note.kind === 'rolled-back') rolledBackVersion = note.version
	// Of several notes the rolled-back one is the one kept beside the version.
	if (note.kind === 'rolled-back' || !rolledBackVersion) layoutNotice = note.text
}
// A versioned install always knows its feed (app-update.yml, else the built-in one); only an
// unpackaged copy, a portable one or an old-style install without a feed stays off, and says why.
const appCanUpdate =
	updateFeed !== undefined ||
	(app.isPackaged && (versionedInstall !== undefined || bakedFeedDeclared(bakedUpdateConfig())))
{
	const reason = appCanUpdate
		? undefined
		: !app.isPackaged
			? 'not a packaged app'
			: process.platform === 'darwin'
				? 'a packaged copy whose app-update.yml names no feed'
				: process.platform !== 'win32'
					? `updates are not supported on ${process.platform}`
					: 'a packaged copy outside a versioned install whose app-update.yml names no feed (portable or old-style install)'
	if (reason)
		diagnostics.record('update_disabled', {
			detail: reason,
			severity: app.isPackaged ? 'warn' : 'info',
		})
	else
		diagnostics.record('update_feed_ready', {
			severity: 'info',
			detail: updateFeed
				? 'feed from the environment'
				: bakedFeedDeclared(bakedUpdateConfig())
					? 'feed from app-update.yml'
					: 'built-in feed (app-update.yml names none)',
		})
}
let handoverServiceWasOn = false
/** Scheduled runs the last hand-over step had to end: told once after the restart, as a count. */
let handoverRunsEnded = 0
/** What a check by hand learns about the programs, whatever it learns about the app. */
async function checkPrograms(): Promise<ProgramsCheckAnswer> {
	try {
		await engineUpdates.check()
	} catch {
		return { behind: [], unchecked: true }
	}
	return programsNow()
}
/** The programs as they stand. A check that failed stays unanswered until another one runs. */
function programsNow(checked?: ProgramsCheckAnswer): ProgramsCheckAnswer {
	const { items, checkFailure } = engineUpdates.state()
	return {
		behind: items.filter(isProgramBehind).map((item) => item.name),
		// A program that was found but whose version could not be read was not checked either.
		unchecked:
			checked?.unchecked === true ||
			checkFailure !== undefined ||
			items.some(
				(item) => !item.missing && (item.status === 'unknown' || item.installed === undefined),
			),
	}
}
let askingAboutUpdates: Promise<void> | undefined
/** "Check for updates" from a menu: looks, then answers in a dialog of the system's own. */
function askAboutUpdates(from?: BrowserWindow): Promise<void> {
	updateAsker = from ?? BrowserWindow.getFocusedWindow() ?? undefined
	wakeUpdateAsker?.()
	askingAboutUpdates ??= answerAboutUpdates()
		.catch((error: unknown) =>
			diagnostics.record('ipc_failed', { operation: 'checkForUpdateByHand', error }),
		)
		.finally(() => {
			askingAboutUpdates = undefined
		})
	return askingAboutUpdates
}
/** The window has an approval or a question of a conversation on screen. */
function asksThePerson(window: BrowserWindow): boolean {
	const id = windows.entries().find(([, entry]) => entry === window)?.[0]
	return (
		id !== undefined &&
		[...waitingByKind.permission, ...waitingByKind.question].some((conversation) =>
			conversationsShown.shows(id, conversation),
		)
	)
}
/**
 * The window to answer in, once the person is not at work in another of ours nor answering in this
 * one: a modal box must not take the keyboard from an approval or a question. Null when the window
 * that asked has closed: nobody is left to tell.
 */
async function updateAnswerWindow(): Promise<BrowserWindow | null | undefined> {
	for (;;) {
		if (updateAsker?.isDestroyed()) return null
		const asker = updateAsker
		const focused = BrowserWindow.getFocusedWindow()
		if (!asker || ((!focused || focused === asker) && !asksThePerson(asker))) return asker
		await new Promise<void>((resolve) => {
			const wake = () => {
				wakeUpdateAsker = undefined
				app.removeListener('browser-window-focus', wake)
				asker.removeListener('closed', wake)
				resolve()
			}
			wakeUpdateAsker = wake
			app.on('browser-window-focus', wake)
			asker.on('closed', wake)
		})
	}
}
async function answerAboutUpdates(): Promise<void> {
	// The engine keeps itself current: it is asked to look, and reports nothing here.
	void engineDelivery?.check().catch(() => undefined)
	const [, programs] = await Promise.all([updates.checkByHand(), checkPrograms()])
	const parent = await updateAnswerWindow()
	if (parent === null) return
	// Read now: a download the check started may have finished or failed while the programs answered,
	// and a program may have been updated while the answer waited for its window.
	const model = updateCheckDialog(
		{ app: appCheckAnswer(updates.state), programs: programsNow(programs) },
		app.getVersion(),
	)
	if (!model) return
	const primary = model.buttons[0]?.choice
	const options: Electron.MessageBoxOptions = {
		type: 'info',
		title: brandName(),
		message: brandWords(model.message),
		detail: brandWords(model.detail),
		buttons: model.buttons.map((button) => button.label),
		// An Enter meant for something else must not start a download or a restart.
		defaultId: primary === 'download' || primary === 'restart' ? model.cancel : 0,
		cancelId: model.cancel,
		noLink: true,
	}
	const { response } = parent
		? await dialog.showMessageBox(parent, options)
		: await dialog.showMessageBox(options)
	const choice = model.buttons[response]?.choice
	// Each choice does nothing once the state it was offered for has passed.
	if (choice === 'download') void updates.download(true)
	else if (choice === 'restart') void updates.install()
	else if (choice === 'keep-running' && updates.state.status === 'ready') updates.cancel()
	else if (choice === 'programs') openUpdateSettings()
}
/** Whether any window's message box holds words or files; a window that does not answer is taken to. */
async function unsentOnScreen(): Promise<boolean> {
	const expression = `[...document.querySelectorAll('.composer-input')].some((box) => box.value?.trim()) || document.querySelector('.composer-wrap .attachment-list li') !== null`
	const answers = await Promise.all(
		windows
			.entries()
			.filter(([, window]) => !window.isDestroyed())
			.map(([, window]) => askPage(window, expression, true)),
	)
	return answers.some((answer) => answer !== false)
}
/** Settings on the update page, in the window in front; one opened for it goes there too. */
function openUpdateSettings(): void {
	runMenuCommand('open-updates')
}
/** Takes back the signals that quit the app after Squirrel has had them; a Mac only. */
let retakeQuitSignals: (() => void) | undefined
/** The Mac's library updater, made once: each making would listen to Squirrel again. */
let macUpdater: AutoUpdaterLike | undefined
function libraryUpdater(): AutoUpdaterLike {
	const library = (
		createRequire(import.meta.url)('electron-updater') as { autoUpdater: AutoUpdaterLike }
	).autoUpdater
	if (process.platform !== 'darwin') return library
	if (!macUpdater) {
		macUpdater = squirrelUpdater(library, nativeUpdater)
		// The line the update smoke waits for: macOS holds the copy and applies it at the quit.
		nativeUpdater.on('update-downloaded', () => {
			diagnostics.record('update_staged', { detail: 'held by macOS' })
			retakeQuitSignals?.()
		})
		nativeUpdater.on('error', () => retakeQuitSignals?.())
	}
	return macUpdater
}
/** What the menu's update row says now; the menu is rebuilt only when that changes. */
let updateMenuLabel: string | undefined
const updates: UpdateController = new UpdateController({
	// Required lazily: a development install carries no updater package, and only an enabled updater needs it.
	updater: () => (layoutRuntime ? layoutRuntime.updater : libraryUpdater()),
	platform: process.platform,
	layout: layoutRuntime !== undefined,
	revoke: layoutRuntime ? (version) => layoutRuntime.updater.revoke(version) : undefined,
	notice: () => layoutNotice,
	// Nothing is checked unless a feed was named (environment) or the build itself declares one.
	enabled: appCanUpdate,
	feed: updateFeed,
	// Only a feed named by the environment can legitimately hold no release; an installed build
	// came from one, so a missing feed file there is a failed check, not "up to date".
	feedMayHoldNoRelease: updateFeed !== undefined,
	autoDownload: () => settingsStore.get().autoDownloadUpdates && !downloadsPaused(),
	held: () =>
		!settingsStore.get().autoDownloadUpdates ? 'off' : downloadsPaused() ? 'metered' : undefined,
	currentVersion: app.getVersion(),
	// electron-updater leaves each installed update's installer (about 500 MB) in its cache.
	onUpToDate: () => {
		// An update that failed and is no longer offered is not said again at the next start.
		if (lastUpdateOutcome === 'failed') clearUpdateAttempt(updateAttemptDir)
		if (layoutRuntime || process.platform !== 'win32' || !process.env.LOCALAPPDATA) return
		const removed = clearInstalledPending(
			join(process.env.LOCALAPPDATA, 'namzu-updater'),
			app.getVersion(),
		)
		if (removed > 0) diagnostics.record('update_cache_cleared', { count: removed })
	},
	refreshBlockers: lookBeforeRestart,
	workUnderWay: () => operator.updateWork(),
	mainBlockers: () => {
		// A closed window can no longer be busy.
		updates.retainWindows(windows.entries().map(([id]) => id))
		const box = quickEntryWindow?.isDestroyed() ? undefined : quickEntryWindow
		const boxOnScreen = box?.isVisible() === true
		return restartHolds({
			engine: operator.updateBlockers(),
			commitUnderWay: operator.commitUnderWay,
			signInWaiting: operator.signInWaiting,
			terminalInUse: terminals.inUse(),
			programUpdating: engineUpdates.busy,
			scheduledRunWaiting: waitingRuns.length > 0,
			voiceUnderWay:
				controlBarRunning ||
				dictation?.active === true ||
				windows.entries().some(([id]) => voiceInput.has(id)),
			controlBarUnsent: working.bar?.unsent === true,
			recordingHeld: recording.holdsRecording,
			waitingInMemory: operator.waitingOnlyInMemory,
			quickEntryOpen: boxOnScreen,
			// A hidden box that is still there has words: an empty one was closed by the look above.
			quickEntryUnsent: (box !== undefined && !boxOnScreen) || pendingEntries.holdsQuickEntry,
		})
	},
	shutdown: () => shutdown(true),
	// Unpacks the downloaded update beside the install while the app runs; only an installed Windows copy.
	stage: layoutRuntime
		? () => layoutRuntime.updater.stage()
		: process.platform === 'win32' && app.isPackaged
			? (file) => runStage(file)
			: undefined,
	// With the staged copy in place, namzu-updater swaps it in and shows its own progress window;
	// without the helper the installer does it, as before.
	swap: layoutRuntime
		? (version) => layoutRuntime.swap(version)
		: process.platform === 'win32' && app.isPackaged && process.env.LOCALAPPDATA
			? async (version) => {
					const outcome = await startUpdater(
						{
							installDir,
							version,
							pid: process.pid,
							userData: app.getPath('userData'),
							localAppData: process.env.LOCALAPPDATA ?? '',
							resourcesPath: process.resourcesPath,
							relaunchArgs: safeStart ? normalLaunchArgs : [],
						},
						{ record: (line) => diagnostics.record('update_swap_started', { detail: line }) },
					)
					// The path that ran: the staged copy's helper, the installed one, or the installer.
					diagnostics.record('update_swap_started', {
						detail: `hand-over: ${outcome.result} via ${outcome.path}`,
					})
					return outcome.result
				}
			: undefined,
	quit: () => app.quit(),
	rolledBack: rolledBackVersion,
	failedAttempt:
		lastUpdateOutcome === 'failed' && lastUpdateAttempt && !rolledBackAttempt
			? {
					to: lastUpdateAttempt.to,
					// The helper's line says why, and what was kept; failing that, who held the switch.
					...(lastSwapResult && lastSwapResult.kind !== 'finished'
						? { message: lastSwapResult.message }
						: lastHolders.length > 0
							? {
									message: blockedMessage(lastHolders),
									...(canCloseCopies(lastHolders)
										? {
												closable: true,
												copies: lastHolders.filter((holder) => holder.role === 'copy'),
											}
										: {}),
								}
							: {}),
				}
			: undefined,
	quiesce: layoutRuntime
		? async ({ closeCopies, covered }) => {
				const began = Date.now()
				const installRoot = layoutRuntime.layout.root
				// From here until the launcher has started the app again, the background service of
				// this install starts nothing: it could slip in between this clean-up and the
				// launcher's idle check.
				writeHandoverNote(installRoot, { now: began, service: false, home: namzuHome() })
				const result = await quiesceInstall({
					root: layoutRuntime.layout.root,
					ownPid: process.pid,
					table: windowsProcessTable(),
					kill: windowsEndListed,
					sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
					record: (line) => diagnostics.record('update_handover', { detail: line }),
					closeCopies,
					...(covered ? { covered } : {}),
					// Before anything is ended: an app ended mid-step must still leave a note that
					// says the service was on.
					onServiceSeen: () =>
						writeHandoverNote(installRoot, { now: Date.now(), service: true, home: namzuHome() }),
				})
				diagnostics.record('update_handover', {
					survivors: result.holders.length,
					killed: result.killed,
					elapsedMs: Date.now() - began,
					// Process numbers and kinds only, so a report names what held the switch.
					detail: `found ${result.kinds.helper} helper, ${result.kinds.run} run, ${result.kinds.service} service, ${result.kinds.copy} copy; left ${
						result.holders
							.map((h) => `${h.pid} ${h.role}${h.refused ? ' refused' : ''}`)
							.join(', ') || 'none'
					}`,
				})
				handoverRunsEnded = result.runsEnded
				handoverServiceWasOn = result.serviceEnded
				// The note's bound starts again from the switch itself, and says whether the
				// launcher starts the service once the new version is up.
				writeHandoverNote(installRoot, {
					now: Date.now(),
					service: result.serviceEnded,
					home: namzuHome(),
				})
				return result
			}
		: undefined,
	endHandover: () => {
		if (!layoutRuntime) return
		clearHandoverNote(layoutRuntime.layout.root)
		// The service was ended for a switch that did not happen: background runs go on.
		if (handoverServiceWasOn) restartService(layoutRuntime.layout.root, namzuHome())
		handoverServiceWasOn = false
	},
	onBlocked: async (to, holders) => {
		writeUpdateAttempt(updateAttemptDir, { from: app.getVersion(), to, at: Date.now(), holders })
	},
	beforeHandover: async (to) => {
		const sessions = countSessions(namzuHome())
		writeUpdateAttempt(updateAttemptDir, {
			from: app.getVersion(),
			to,
			at: Date.now(),
			sessions,
			...(handoverRunsEnded > 0 ? { runsEnded: handoverRunsEnded } : {}),
		})
		snapshotStateFiles(
			[
				join(updateAttemptDir, 'desktop-settings.json'),
				join(updateAttemptDir, 'desktop-settings-more.json'),
				join(updateAttemptDir, 'desktop-settings-words.json'),
				join(updateAttemptDir, 'trusted-folders.json'),
				join(updateAttemptDir, 'terminal-tabs.json'),
			],
			join(updateAttemptDir, 'update-snapshot'),
		)
		// The installer replaces files under the install folder; a helper holding one open fails it.
		// The versioned layout never replaces files under a running folder (the launcher switches to
		// the new folder), so it has nothing to wait for here; the swap helper ends what is left.
		const sweepBegan = Date.now()
		const sweep =
			process.platform === 'win32' && !layoutRuntime
				? await sweepSurvivors({
						list: windowsSurvivorList(process.resourcesPath, process.pid),
						kill: windowsKill,
						sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
					})
				: { survivors: [], killed: [] }
		diagnostics.record('update_handover', {
			sessionsBefore: sessions,
			survivors: sweep.survivors.length,
			killed: sweep.killed.length,
			elapsedMs: Date.now() - sweepBegan,
		})
	},
	relaunch: () => exitAndStartAgain(normalLaunchArgs),
	broadcast: (state) => {
		for (const [, window] of windows.entries())
			if (!window.isDestroyed()) window.webContents.send('namzu:update-state', state)
		const label = updateMenuEntry(state)?.label
		if (label === updateMenuLabel) return
		updateMenuLabel = label
		refreshCommandMenu?.()
	},
	record: (event, details) =>
		event === 'update_staged' || event === 'update_check'
			? diagnostics.record(event, {
					detail: typeof details?.detail === 'string' ? details.detail : undefined,
				})
			: diagnostics.record('update_failed', {
					severity: 'warn',
					// Which half failed: finding or fetching the update, or handing over to the installer.
					operation:
						details?.stage === 'shutdown' ||
						details?.stage === 'install' ||
						details?.stage === 'handover' ||
						details?.stage === 'quiesce' ||
						details?.stage === 'stage' ||
						details?.stage === 'install-after-quit'
							? 'installUpdate'
							: 'checkForUpdate',
					error: details?.error,
					// The class of the failure in fixed words (an http status goes in the detail).
					reason: (
						{
							network: 'update-network',
							http: 'update-http',
							parse: 'update-parse',
							verify: 'update-verify',
							'no-feed': 'update-no-feed',
							access: 'update-access',
							space: 'update-space',
							other: 'update-other',
						} as const
					)[updateFailureClass(details?.error).kind],
					detail: updateFailureDetail(details?.stage, details?.error),
				}),
})
/** What keeps a restart nobody asked for away, beside what every restart waits for. */
async function heldForIdle(): Promise<boolean> {
	// The windows are asked first: what follows is read at the moment of the answer.
	return (
		(await unsentOnScreen()) ||
		operator.holdsIdleRestart ||
		localSpeech.downloadingModel ||
		localListening.downloadingModel ||
		[...browserPanes.values()].some((host) => host.downloading())
	)
}
const idleUpdate = new IdleUpdate({
	enabled: () => settingsStore.get().installUpdatesWhenIdle,
	state: () => {
		const state = updates.state
		return {
			// Only a copy that is here: fetching is left to the download choices.
			ready: state.status === 'ready' && !updates.needsDownload,
			failed: state.status === 'ready' && state.error !== undefined,
		}
	},
	idleSeconds: () => powerMonitor.getSystemIdleTime(),
	// Looked at before anything is asked for, so nothing is left waiting on the screen.
	blocked: async () => {
		await lookBeforeRestart()
		return updates.blockers().length > 0 || (await heldForIdle())
	},
	install: async () => {
		const state = updates.state
		const asked = state.status === 'ready' && state.waiting !== undefined
		const result = await updates.install(
			{},
			async () =>
				!(await heldForIdle()) &&
				updates.blockers().length === 0 &&
				settingsStore.get().installUpdatesWhenIdle &&
				powerMonitor.getSystemIdleTime() >= IDLE_UPDATE_SECONDS,
		)
		// Something began in between: the restart this asked for is dropped, not left pending.
		if (!result.ok && 'blockers' in result && !asked) updates.cancel()
		const after = updates.state
		return result.ok || !(after.status === 'ready' && after.error !== undefined)
	},
	now: () => Date.now(),
})
/**
 * After a restart that followed a hand-over: a version that reached the target ends the record, and
 * a conversation count that dropped is said out loud (the data is never touched by the updater).
 */
function settleUpdateAttempt(): void {
	if (lastUpdateOutcome === 'stale') clearUpdateAttempt(updateAttemptDir)
	if (lastUpdateOutcome !== 'done' || !lastUpdateAttempt) return
	clearUpdateAttempt(updateAttemptDir)
	// Counts only: a scheduled task was running when Namzu restarted; it is recorded as interrupted.
	if (lastUpdateAttempt.runsEnded && layoutNotice === undefined)
		layoutNotice =
			'A scheduled task was running when Namzu restarted. It stopped and can be run again.'
	if (lastUpdateAttempt.sessions === undefined) return
	const sessionsAfter = countSessions(namzuHome())
	const dropped = sessionsAfter < lastUpdateAttempt.sessions
	diagnostics.record('update_sessions_checked', {
		sessionsBefore: lastUpdateAttempt.sessions,
		sessionsAfter,
		...(dropped ? { severity: 'warn' as const } : {}),
	})
	if (!dropped) return
	void dialog.showMessageBox({
		type: 'warning',
		title: brandName(),
		message: 'Some conversations are not listed after the update.',
		detail: `Your conversations are kept in ${namzuHome()}. Nothing was removed by the update; if they are missing, open that folder or contact support with it.`,
		buttons: ['OK'],
	})
}
/**
 * The project an update's terminal tab starts in: the one asked for if it can run one, else any
 * that can, else Namzu's own conversation folder under the home folder. An update never needs a
 * folder of the person's.
 */
function updateTerminalProject(preferred: string | undefined): string {
	const ready = operator.listProjects().filter((item) => item.status === 'ready' && !item.palId)
	const usable = ready.filter((item) => item.trusted && !item.isChat)
	const chosen =
		usable.find((item) => item.id === preferred) ?? usable[0] ?? ready.find((item) => item.isChat)
	if (!chosen)
		throw new ExpectedHostAnswer(
			brandWords('Namzu has no folder to run the update in yet. Restart Namzu, then try again.'),
		)
	return chosen.id
}
function sendToWindow(windowId: string | undefined, channel: string, payload: unknown): void {
	const only = windowId ? windows.entries().filter(([id]) => id === windowId) : []
	// A window whose page crashed has nothing to read it: Electron logs an error for a send to its disposed frame,
	// and the reload that follows asks for the state again.
	for (const [, window] of only.length ? only : windows.entries())
		if (!window.isDestroyed() && !window.webContents.isCrashed())
			window.webContents.send(channel, payload)
}
const engineFirstCheck = Number(process.env.NAMZU_ENGINE_FIRST_CHECK_MS)
// The Python the app carries for documents: checked once in the background, never in a turn's way.
const documentRuntime = new DocumentRuntimeKeeper({
	resourcesPath: process.resourcesPath,
	env: process.env,
	envDir: join(app.getPath('userData'), 'python-env'),
})
const engineUpdates: EngineUpdates = new EngineUpdates({
	platform: process.platform,
	install: {
		platform: process.platform,
		home: app.getPath('home'),
		...(process.env.APPDATA ? { appData: process.env.APPDATA } : {}),
		...(process.env.npm_config_prefix || process.env.NPM_CONFIG_PREFIX
			? { npmPrefix: process.env.npm_config_prefix ?? process.env.NPM_CONFIG_PREFIX }
			: {}),
	},
	find: (name) => findProgram(name),
	realPath: realPathOf,
	shimText: shimTextOf,
	version: versionRunner({
		platform: process.platform,
		...(process.platform === 'win32' ? { commandPrompt: process.env.ComSpec ?? 'cmd.exe' } : {}),
	}),
	registry: registryBase(process.env, { packaged: app.isPackaged }),
	latest: registryLatest({
		base: registryBase(process.env, { packaged: app.isPackaged }),
		fetch: (url, init) => net.fetch(url, init),
	}),
	bundledVersion: () =>
		engineDelivery?.running().commandLine ?? readRuntimeVersions(cliEntry).cliVersion,
	bundledEngineVersion: () =>
		engineDelivery?.running().engine ?? readRuntimeVersions(cliEntry).sdkVersion,
	// A newer engine already fetched, waiting for its turn included, is not news.
	downloadedVersion: (id) => {
		const installed = engineDelivery?.installedEngine()
		return id === 'namzu-cli' ? installed?.commandLine : installed?.engine
	},
	engineUpdatesItself: () => engineDelivery?.active ?? false,
	closing: () => quitting || updates.state.status === 'installing',
	appCanUpdate: () => appCanUpdate,
	...(process.platform === 'win32' ? { commandPrompt: process.env.ComSpec ?? 'cmd.exe' } : {}),
	cache: engineUpdateCacheFile(join(app.getPath('userData'), 'engine-updates.json'), (error) =>
		diagnostics.record('ipc_failed', { operation: 'engineUpdates', error }),
	),
	clock: {
		now: () => Date.now(),
		after: (ms, run) => {
			const timer = setTimeout(run, ms)
			timer.unref()
			return () => clearTimeout(timer)
		},
		every: (ms, run) => {
			const timer = setInterval(run, ms)
			timer.unref()
			return () => clearInterval(timer)
		},
	},
	...(Number.isFinite(engineFirstCheck) && engineFirstCheck >= 0 && engineFirstCheck <= 30_000
		? { firstCheckDelayMs: engineFirstCheck }
		: {}),
	blocker: (id) => {
		if (id === 'namzu-cli') return undefined
		const label = id === 'codex-cli' ? 'Codex CLI' : 'Claude Code'
		if (operator.engineBusy(id))
			return `A ${label} reply is still running. Wait for it to finish, then update.`
		if (
			terminals
				.list()
				.some((tab) => tab.kind === 'engine' && tab.engine === id && tab.status === 'running')
		)
			return `Close the ${label} tab first.`
		return undefined
	},
	stopServers: async (id) => {
		if (id !== 'namzu-cli') await operator.releaseEngine(id)
	},
	runQuietly: quietRunner({}),
	// The npm that installs a program runs with its own folder first on PATH, so the Node beside it
	// (the machine's, or the app's own) is the one npm starts.
	installEnv: async (npm) => {
		const base = await toolchain.env(process.env)
		const key =
			process.platform === 'win32'
				? (Object.keys(base).find((name) => name.toLowerCase() === 'path') ?? 'Path')
				: 'PATH'
		return {
			...base,
			[key]: [dirname(npm.path), base[key]].filter(Boolean).join(delimiter),
		}
	},
	open: async (context, launch) => {
		const result = await terminals.openCommand({
			projectId: updateTerminalProject(context.projectId),
			launch: { command: launch.command, args: launch.args, title: launch.title },
			cols: 100,
			rows: 30,
		})
		if (context.windowId) {
			try {
				workspace.open(context.windowId, result.terminal.id, context.groupId)
			} catch (error) {
				await terminals.close(result.terminal.id)
				throw error
			}
		}
		return { tabId: result.terminal.id }
	},
	updated: (id) => {
		if (id !== 'namzu-cli') operator.engineUpdated(id)
	},
	finished: (tabId) => {
		void (async () => {
			const placed = locateWorkspaceTab(workspace.snapshot(), tabId)
			await terminals.close(tabId)
			if (placed) workspace.retireTabs([tabId])
		})().catch((error) =>
			diagnostics.record('ipc_failed', { operation: 'closeFinishedUpdate', error }),
		)
	},
	broadcast: (state) => sendToWindow(undefined, 'namzu:engine-updates', state),
	notice: (windowId, notice) => sendToWindow(windowId, 'namzu:engine-update-notice', notice),
	record: (_event, details) =>
		diagnostics.record('ipc_failed', {
			severity: 'warn',
			operation: 'engineUpdates',
			error: details?.error,
		}),
})
/**
 * A newer engine installed while the app runs is put on the running hosts at the next quiet moment:
 * no reply, question or background work, no engine or app download, no setup. Looked at when the
 * engine view changes and every few seconds, so a long reply is waited for and not cut off.
 */
const engineSwitcher: EngineSwitcher | undefined = engineDelivery
	? new EngineSwitcher({
			target: () =>
				// A test run keeps the old behaviour (the next start picks the engine) unless it asks.
				!app.isPackaged && process.env.NAMZU_ENGINE_SWITCH !== '1'
					? undefined
					: engineDelivery.installedEngine()?.commandLine,
			behind: (version) => engineDelivery.hostsBehind(version),
			busy: async () =>
				palComputerSetup.isRunning() ||
				updates.state.status === 'downloading' ||
				engineUpdates.busy ||
				operator.engineSwitchBlocked() ||
				(await operator.engineSwitchRunning()).length > 0,
			restart: (version, options) =>
				operator.restartProjectsNotOn(version, { force: options.force }),
			gaveUp: (version) => engineDelivery.gaveUp(version),
			wentBack: () => {
				try {
					if (Notification.isSupported())
						new Notification({
							title: brandName(),
							body: brandWords(
								'The newer engine did not start, so Namzu went back to the one it was using.',
							),
						}).show()
				} catch {
					// A notice that cannot be shown does not undo the way back.
				}
			},
		})
	: undefined
let quitting = false
let stopped = false
const replyGuard = new RunningReplyGuard(dialog)
/** The person was asked about this quit, or there was nothing to ask. */
let quitCleared = false
let quitAsking: Promise<boolean> | undefined
/** What a window holds that only its page knows; undefined when the page does not say. */
async function unsavedIn(window: BrowserWindow): Promise<UnsavedItem[] | undefined> {
	const page = window.isDestroyed() ? undefined : window.webContents
	// A page that is gone or not there yet holds nothing.
	if (!page || page.isCrashed() || page.isLoadingMainFrame()) return []
	const found = await askPage(window, `window.${UNSAVED_WORK}?.list() ?? []`, undefined)
	return Array.isArray(found) ? (found as UnsavedItem[]) : undefined
}
/** Saves what these windows hold; false, with the person told, when some of it did not save. */
async function saveUnsaved(targets: readonly BrowserWindow[]): Promise<boolean> {
	const answers = await Promise.all(
		targets.map(async (window) => {
			if (window.isDestroyed() || window.webContents.isCrashed()) return []
			return askPage(window, `window.${UNSAVED_WORK}?.save() ?? []`, undefined, 30_000)
		}),
	)
	const left = answers.flatMap((answer) =>
		Array.isArray(answer) ? (answer as string[]) : ['A window didn’t finish saving'],
	)
	if (!left.length) return true
	await replyGuard.show(() =>
		dialog.showMessageBox({
			type: 'warning',
			message: 'Some of your work couldn’t be saved.',
			detail: `${left.map((item) => `• ${item}`).join('\n')}\n\nNamzu stayed open so you can look.`,
			buttons: ['OK'],
			noLink: true,
		}),
	)
	return false
}
/** Everything a quit would stop, and everything it would lose. */
async function whatQuittingLoses(): Promise<ShutdownWork> {
	const macUpdateReady = process.platform === 'darwin' && updates.state.status === 'ready'
	// The scheduler is asked first only where its runs are counted below.
	if (process.platform === 'win32' || macUpdateReady) await lookAtScheduledRuns()
	// What the boxes hold reaches the disk first, so only what cannot is named.
	operator.flushDrafts()
	const pages = await Promise.all(windows.entries().map(([, window]) => unsavedIn(window)))
	const box = quickEntryWindow
	const boxHolds =
		box !== undefined &&
		!box.isDestroyed() &&
		!box.webContents.isLoading() &&
		(await askPage(box, 'window.holdsNothing()', false)) !== true
	const { replies, backgroundJobs, threads, waiting } = operator.shutdownActivity()
	const { files, drafts, waitingUnsaved, waitingWithoutFiles } = operator.lostByQuitting()
	// A scheduled run is a process of its own and goes on after a quit, except on Windows when the
	// app's own scheduler started it: it ends with the engine that did. On a Mac a quit also installs
	// the update that is ready, which takes the files of the app away from under any such run.
	const scheduled =
		(process.platform === 'win32' && scheduledRunsOwn) || macUpdateReady ? scheduledRunsWorking : 0
	return {
		underWay: [
			...(operator.commitUnderWay ? ['A commit or push is still under way.'] : []),
			...(engineUpdates.busy ? ['An engine program is still updating.'] : []),
			...(operator.signInWaiting ? ['A sign-in is still waiting.'] : []),
			...(controlBarRunning ? ['The Computer Use bar is still listening or working.'] : []),
		],
		replies,
		jobs: backgroundJobs,
		...(threads ? { threads } : {}),
		...(scheduled ? { scheduled } : {}),
		...(waiting ? { waiting } : {}),
		unsaved: pages.flatMap((page) => page ?? []),
		unanswered: pages.includes(undefined),
		files,
		drafts,
		voice:
			windows.entries().some(([id]) => voiceInput.has(id)) ||
			working.bar?.listening === true ||
			dictation?.listening === true,
		waitingUnsaved,
		waitingWithoutFiles,
		quickEntry: boxHolds || pendingEntries.holdsQuickEntry,
		controlBar: working.bar?.unsent === true,
		recording: recording.holdsRecording,
		terminal: terminals.inUse(),
	}
}
/** Whether a quit may go on: asks once about everything it would lose or stop. */
function mayQuit(): Promise<boolean> {
	quitAsking ??= whatQuittingLoses()
		.then(
			(found) =>
				replyGuard.confirm(found, () => saveUnsaved(windows.entries().map(([, w]) => w))) ?? true,
		)
		.catch((error: unknown) => {
			// A look that fails must not leave an app that cannot be closed.
			diagnostics.record('shutdown_failed', { error })
			return true
		})
		.finally(() => {
			quitAsking = undefined
		})
	return quitAsking
}
/** A quit is under way that may still come to nothing: what it would lose is looked at, or the last window closes. */
function quitUndecided(): boolean {
	if (quitAsking && !replyGuard.questionOpen) return true
	return closeTimers.size > 0 && !staysRunningWithoutWindows() && windows.entries().length <= 1
}
/** Takes every window off the screen; answers the way back for the quit that did not happen. */
function hideWindows(): () => void {
	const open = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
	const shown = open.filter((window) => window.isVisible() || window.isMinimized())
	try {
		viewedAtQuit = viewedConversations()
	} catch (error) {
		diagnostics.record('ipc_failed', { operation: 'conversationUnread', error })
	}
	for (const window of open) window.hide()
	return () => {
		viewedAtQuit = undefined
		for (const window of shown) if (!window.isDestroyed()) window.show()
		const main = windows.entries().flatMap(([, window]) => (window.isDestroyed() ? [] : [window]))
		// A page that ended during the quit was not loaded again.
		for (const window of main) if (window.webContents.isCrashed()) window.webContents.reload()
		// A window that was still opening was not on the screen yet.
		if (main.length && !main.some((window) => shown.includes(window))) bringMainWindow()
	}
}
/** Whether a window may close while the app stays: its tabs move on, what only its page holds does not. */
async function mayCloseWindow(window: BrowserWindow): Promise<boolean> {
	const unsaved = await unsavedIn(window)
	const voice = windows.entries().some(([id, open]) => open === window && voiceInput.has(id))
	if (unsaved && !unsaved.length && !voice) return true
	const { goId, saveId, ...question } = closeQuestion({
		unsaved: unsaved ?? [],
		unanswered: !unsaved,
		voice,
	})
	const { response } = await dialog.showMessageBox(window, question)
	return response === goId || (response === saveId && (await saveUnsaved([window])))
}
/** The one option a removal takes from a window: stop the running reply first. */
function stopFirst(options: unknown): { stop: true } | undefined {
	return (options as { stop?: unknown } | null | undefined)?.stop === true
		? { stop: true }
		: undefined
}
function deleteOptions(options: unknown): { stop?: true; archivedOnly?: true } | undefined {
	return (options as { archivedOnly?: unknown } | null | undefined)?.archivedOnly === true
		? { archivedOnly: true }
		: stopFirst(options)
}
const flushForSessionEnd = createSessionEndFlush({
	// Windows is ending the session: no installer may start while it shuts down.
	endSession: () => updates.sessionEnd(),
	flushSidebar: () => {
		transcriptSnapshot.flush()
		providerSnapshot.flush()
		sidebarSnapshot.flush(true)
	},
	flushViewState: () => {
		viewState.flush(true)
		browsingHistory.flush()
		// Typed words still waiting for a pause are written before Windows ends the session.
		operator.flushDrafts()
	},
	saveWindowBounds: () => {
		const pending = workspace.pendingNativeWindows()
		for (const [id, window] of windows.entries()) {
			if (!window.isDestroyed() && !pending.includes(id))
				workspace.setBounds(id, window.getNormalBounds())
		}
	},
	markCleanShutdown: () => viewState.markCleanShutdown(true),
	onError: (error) => diagnostics.record('shutdown_failed', { error }),
})
let shutdownRun: Promise<void> | undefined
/** Our graceful stop, shared by every way out: a normal quit and an app update. */
function shutdown(forUpdate = false): Promise<void> {
	if (stopped) return Promise.resolve()
	recordOnce('quit_requested')
	if (shutdownRun) return shutdownRun
	quitting = true
	// The person sees the app gone at once; the rest is done unseen, and a launch from now on waits
	// for this process to end. A restart for an update keeps its window, which says what is going on.
	const bringWindowsBack = forUpdate ? undefined : hideWindows()
	if (!forUpdate) noteClosing(app.getPath('userData'), closingWorkMs)
	// What still waits goes on, to find that the app is closing.
	frontFirst.release()
	sleepGuard.close()
	meteredWatch.close()
	trayController.dispose()
	closeQuickEntry()
	miniWindow?.close()
	screenPicture.close()
	shortcuts.dispose()
	dictation?.dispose()
	dictationHold?.dispose()
	dictationPill?.destroy()
	void dictationHelper?.close()
	working.replies?.close()
	working.bar?.close()
	// Ending the bar's voice asked for a save too: this one is queued behind it and waited for below.
	const historySaved = working.history?.store.save()
	working.history?.window.close()
	working.pill?.close()
	computerGlow.close()
	sidebarSnapshot.flush()
	viewState.flush()
	browsingHistory.flush()
	operator.flushDrafts()
	// A check that runs is stopped and the engine log reaches its file; a stuck one is not waited for.
	const engineStop = engineDelivery
		? Promise.race([
				engineDelivery.stopAndFlush(),
				new Promise<void>((resolve) => setTimeout(resolve, 3000).unref()),
			]).catch(() => undefined)
		: Promise.resolve()
	// The terminals' last screens are read from their hosts, so they go before the hosts do.
	shutdownRun = runShutdown({
		stopListening: () => voiceInput.stopAll('quit'),
		shutdownTerminals: () => terminals.shutdown(),
		closeRuntimes: async () => {
			prWatch?.dispose()
			await operator.close()
			await engineStop
			await historySaved
		},
		disposeSpeech: () => localSpeech.dispose(),
		disposeListening: () => localListening.dispose(),
		stopComputer: () => palComputerIdle.stopForQuit(),
		leaveComputerRunning: forUpdate,
		phase: (name, ms) =>
			diagnostics.record('shutdown_timing', { detail: `${name} ${Math.round(ms)} ms` }),
		closeStreams: () => streamProxy.shutdown(),
		record: (error) => diagnostics.record('shutdown_failed', { error }),
		after: (ms, run) => {
			const timer = setTimeout(run, ms)
			return () => clearTimeout(timer)
		},
	})
		.then(() => {
			stopped = true
			// Last: the file now says this run ended by a quit, not by a crash.
			viewState.markCleanShutdown()
		})
		.catch((error: unknown) => {
			quitting = false
			// What was agreed to was this quit: the next one asks again.
			quitCleared = false
			replyGuard.takeBack()
			clearClosing(app.getPath('userData'))
			bringWindowsBack?.()
			throw error
		})
		.finally(() => {
			shutdownRun = undefined
		})
	return shutdownRun
}
function restartWithoutExtensions(): void {
	if (quitting || stopped) return
	// Another window may hold work: the same question a quit asks comes first.
	void mayQuit().then((go) => {
		if (go && !quitting && !stopped) restartSafely()
	})
}
function restartSafely(): void {
	void shutdown()
		.then(() => {
			recording.dispose()
			exitAndStartAgain([...normalLaunchArgs, SAFE_START_FLAG])
		})
		.catch((error: unknown) => {
			diagnostics.record('shutdown_failed', { error })
			dialog.showErrorBox(brandWords('Namzu couldn’t restart'), nativeFailureBody(error, 'stop'))
		})
}
/** What the app is started with again once it has ended; nothing when it only ends. */
let startNext: string[] | undefined
/** For an app whose work is done. */
function exitAndStartAgain(args: string[]): void {
	startNext = args
	app.exit(0)
}
// The very last thing the app does itself; its process ends a moment later. A restart is made only
// here, for every way to ask for one: until now the quit could fail, and the person would go on.
app.on('quit', () => {
	noteClosing(app.getPath('userData'), closingLastMs)
	if (startNext) startAfterExit(startNext)
})
app.on('before-quit', (event) => {
	if (stopped) return
	event.preventDefault()
	if (shutdownRun) return
	if (!quitCleared) {
		void mayQuit().then((go) => {
			if (!go) return
			quitCleared = true
			app.quit()
		})
		return
	}
	void shutdown()
		.then(() => updates.beforeQuit())
		.then(() => {
			recording.dispose()
			app.quit()
		})
		.catch((error: unknown) => {
			startNext = undefined
			diagnostics.record('shutdown_failed', { error })
			dialog.showErrorBox(
				brandWords('Namzu couldn’t close cleanly'),
				nativeFailureBody(error, 'stop'),
			)
		})
})
/** Opened from its disk image: the one moment a move to Applications is offered. */
function movingToApplications(): boolean {
	const say = (message: string, detail: string) =>
		void dialog.showMessageBoxSync({
			type: 'warning',
			message: brandWords(message),
			detail: brandWords(detail),
		})
	return offerMoveToApplications({
		...moveFiles(app.getPath('userData')),
		platform: process.platform,
		packaged: app.isPackaged,
		executable: process.execPath,
		version: app.getVersion(),
		inApplications: () => app.isInApplicationsFolder(),
		ask: () =>
			dialog.showMessageBoxSync({
				type: 'question',
				message: brandWords('Move Namzu to your Applications folder?'),
				detail: brandWords('Namzu runs best from there. Do you want to move it now?'),
				buttons: ['Move to Applications', 'Not now'],
				defaultId: 0,
				cancelId: 1,
			}) === 0,
		move: (running) => {
			// The move quits this copy before it returns, and nothing has been started to stop.
			stopped = true
			let moved = false
			try {
				moved = app.moveToApplicationsFolder({
					conflictHandler: (conflict) => {
						if (conflict !== 'existsAndRunning') return true
						running()
						return false
					},
				})
				return moved
			} finally {
				if (!moved) stopped = false
			}
		},
		sayRunning: () =>
			say('Another copy of Namzu is already running.', 'Quit the other Namzu and try again.'),
		sayFailed: () =>
			say(
				'Namzu couldn’t be moved to Applications.',
				'You can go on using it from here, or drag it to Applications yourself in the Finder.',
			),
	})
}
// Keep module loading independent of Electron's ready event.
void app
	.whenReady()
	.then(async () => {
		// Whoever sends a signal may not be there to answer, so what a quit asks is not asked.
		if (process.platform === 'darwin')
			retakeQuitSignals = quitOnSignals({
				host: process,
				quit: () => {
					quitCleared = true
					app.quit()
				},
				exit: (code) => app.exit(code),
			})
		if (movingToApplications()) return
		// An update that is swapping the install folder holds the update lock: nothing may start
		// against that folder, so a small window says so until the helper is done.
		if (process.platform === 'win32' && app.isPackaged && process.env.LOCALAPPDATA) {
			const lock = updateLockPath(process.env.LOCALAPPDATA)
			const began = Date.now()
			// The app the helper starts itself must not wait for the helper (it holds the lock until
			// that app has proved itself); the marker is read once and not passed on to children.
			const startedByHelper = process.env.NAMZU_UPDATE_RELAUNCH === '1'
			// biome-ignore lint/performance/noDelete: an environment entry must be removed, not set to the text "undefined"
			delete process.env.NAMZU_UPDATE_RELAUNCH
			const waited = startedByHelper
				? 'free'
				: await waitWhileUpdating({
						probe: () => probeLock(lock),
						sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
						now: Date.now,
						showNotice: () => showUpdateNotice(app.getLocale()),
						record: (event) => diagnostics.record('update_wait', { detail: event }),
					})
			if (waited === 'handed-off') {
				// The helper starts the new app when it is done; this start has nothing to add.
				app.exit(0)
				return
			}
			if (waited === 'waited')
				diagnostics.record('update_wait', { detail: 'ended', durationMs: Date.now() - began })
			// A helper cut short in the middle of its renames leaves a note: finish or undo it now.
			if (
				!versionedInstall &&
				(await recoverCutShortSwap({
					installDir,
					resourcesPath: process.resourcesPath,
					userData: app.getPath('userData'),
				}))
			) {
				const recovered = consumeUpdateResult(app.getPath('userData'))
				if (recovered)
					diagnostics.record('update_result', {
						detail: `${recovered.kind} ${recovered.version}: ${recovered.message}`,
						severity: 'warn',
					})
			}
			// The copy that was replaced goes a minute after start, off the critical path.
			if (!versionedInstall)
				scheduleLeftoverSweep(
					{
						installDir,
						resourcesPath: process.resourcesPath,
						version: app.getVersion(),
					},
					{ hold: () => updates.holdsUpdateFiles() },
				)
		}
		// Choose and check the engine now: its files are read while the windows are made.
		engineDelivery?.warm()
		if (process.platform === 'darwin' && !app.isPackaged && windowIcon)
			app.dock?.setIcon(windowIcon)
		setFileSortLocale(app.getLocale())
		// The page that draws documents, from the folder the build put it in and nowhere else.
		const viewerFolder = join(here, '..', 'viewer-app')
		protocol.handle(VIEWER_SCHEME, async (request) => {
			const answer = await answerViewerRequest(viewerFolder, request.url)
			return new Response(answer.body as BodyInit, {
				status: answer.status,
				headers: answer.headers,
			})
		})
		const streamPort = await streamProxy.start()
		page = withStreamRendererPort(page, streamPort)
		streamProxy.allowRenderer(page)
		spellChecking.add(session.defaultSession)
		// Changes the answer for the microphone only; every other permission stays granted as before.
		installMediaPermissions(session.defaultSession, {
			isOwnWindow: (webContents) =>
				windows
					.entries()
					.some(([, window]) => !window.isDestroyed() && window.webContents === webContents),
			page: () => page,
			system: askMicrophone,
			granted: () => dictation?.yieldMicrophone(),
		})
		// What the system says wins over what was saved: a startup entry removed in the system's own
		// list is not turned back on, and the saved wish follows it.
		if (canStartAtLogin) {
			const actual = readLoginItem(loginItemApi)
			if (actual !== settingsStore.get().runOnStartup) settingsStore.set({ runOnStartup: actual })
		}
		void trayController.sync(settingsStore.get().systemTray, trayName(process.platform))
		sleepGuard.start()
		syncShortcuts()
		if (process.platform === 'linux' || process.platform === 'darwin')
			powerMonitor.on('shutdown', flushForSessionEnd)
		// Listening never survives the computer going to sleep or being locked.
		powerMonitor.on('suspend', () => {
			sleptSinceLook = true
		})
		powerMonitor.on('suspend', () => working.bar?.interruptVoice())
		powerMonitor.on('lock-screen', () => working.bar?.interruptVoice())
		powerMonitor.on('lock-screen', () => notices.screenLocked())
		powerMonitor.on('suspend', () => void voiceInput.stopAll('sleep'))
		powerMonitor.on('lock-screen', () => void voiceInput.stopAll('sleep'))
		powerMonitor.on('suspend', () => dictation?.interrupt())
		powerMonitor.on('lock-screen', () => dictation?.interrupt())
		// A recording stops on lock or sleep and can be taken up again within the hour.
		powerMonitor.on('suspend', () => recording.away('sleep'))
		powerMonitor.on('lock-screen', () => recording.away('lock'))
		screen.on('display-removed', (_event, display) =>
			recording.controller.displayLost(String(display.id)),
		)
		installStreamRendererPolicy({
			protocol: session.defaultSession.protocol,
			fetch: (request, options) => net.fetch(request, options),
			productionPage: pathToFileURL(join(here, '../renderer/index.html')).href,
			port: streamPort,
		})
		/** To a window of the app's own, never the Quick Entry box or a recording window. */
		const sendToFocusedWindow = (event: DesktopEvent) => {
			const target = pickWindowTarget(
				windows.entries(),
				windowFocusOrder,
				workspace.pendingNativeWindows(),
			)
			if (!target || target.isDestroyed()) return
			if (target.isMinimized()) target.restore()
			target.show()
			target.focus()
			try {
				target.webContents.send('namzu:event', event)
			} catch (error) {
				diagnostics.record('renderer_failed', { error })
			}
		}
		const openSettingsFromMenu = () => runMenuCommand('open-settings')
		refreshCommandMenu = () => {
			const shortcuts = settingsStore.get().commandShortcuts
			const state = tabMenuState()
			tabMenuBuilt = commandMenuState()
			paneMenuBuilt = JSON.stringify(paneMenuState())
			// A row's key is the page's while a window is open; with none, the menu takes it.
			const row = (id: CommandId, label: string, run: () => void) => ({
				...commandMenuKeys(process.platform, id, label, shortcuts),
				click: unlessPageKey(run, () => windows.entries().length > 0),
			})
			const tabItems = tabMenuItems(
				process.platform,
				(command) => sendToFocusedWindow({ kind: 'tab-command', command }),
				shortcuts,
				state,
			).map((item) => ({
				...item,
				click: unlessPageKey(
					() => item.click(),
					() => windows.entries().length > 0,
				),
			}))
			// Never held back: a key the page leaves to the menu is one it wants the window closed by.
			const closeWindow = closeWindowMenuItem(
				process.platform,
				shortcuts,
				Boolean(state.close),
				() => {
					const front = BrowserWindow.getFocusedWindow()
					// Quick Entry keeps its words while it is out of sight, as Escape and leaving it do.
					if (front && front === quickEntryWindow) front.hide()
					else front?.close()
				},
			)
			const steps = tabItems.slice(state.close ? 1 : 0)
			const closeItems = [
				...tabItems.slice(0, state.close ? 1 : 0),
				closeWindow,
				...(steps.length > 0 ? [{ type: 'separator' as const }, ...steps] : []),
			]
			const settingsItem = row('open-settings', 'Settings…', openSettingsFromMenu)
			const createItems = [
				row('new-conversation', 'New conversation', () => runMenuCommand('new-conversation')),
				row('new-window', 'New window', () => {
					// With no window open, the one that opens is the new one.
					if (windows.entries().length === 0) showMainWindow()
					else runMenuCommand('new-window')
				}),
				{ label: 'New project', click: () => runMenuCommand('new-project') },
				row('open-project', 'Add folder', () => runMenuCommand('add-folder')),
				{ type: 'separator' as const },
			]
			const update = updateMenuEntry(updates.state)
			const updateItems = update
				? [
						{
							label: brandWords(update.label),
							enabled: update.action !== undefined,
							click: () => {
								if (update.action === 'check') void askAboutUpdates()
								else if (update.action === 'download') void updates.download(true)
								else if (update.action === 'restart') void updates.install()
							},
						},
					]
				: []
			const paneRows = paneMenuItems(process.platform, paneMenuState(), shortcuts, runMenuCommand)
			const menuKey = (item: typeof paneRows.search) => ({
				...item,
				click: unlessPageKey(item.click, () => windows.entries().length > 0),
			})
			const menu = Menu.buildFromTemplate([
				...(process.platform === 'darwin'
					? [
							{
								label: app.name,
								submenu: [
									{ role: 'about' as const },
									...updateItems,
									{ type: 'separator' as const },
									settingsItem,
									{ type: 'separator' as const },
									{ role: 'services' as const },
									{ type: 'separator' as const },
									{ role: 'hide' as const },
									{ role: 'hideOthers' as const },
									{ role: 'unhide' as const },
									{ type: 'separator' as const },
									{ role: 'quit' as const },
								],
							},
						]
					: []),
				{
					label: 'File',
					submenu:
						process.platform === 'darwin'
							? [...createItems, ...closeItems]
							: [...createItems, ...closeItems, { type: 'separator' as const }, settingsItem],
				},
				{ id: 'edit', role: 'editMenu' },
				{
					id: 'view',
					label: 'View',
					// Namzu is an app, not a browser: no Reload / Force Reload, and the
					// developer tools only in a development build.
					submenu: [
						menuKey(paneRows.search),
						{ type: 'separator' as const },
						// Elsewhere these are buttons at the top of the window.
						...(process.platform === 'darwin'
							? [
									{
										id: HISTORY_BACK_MENU_ID,
										...row('history-back', 'Back', () => runMenuCommand('back')),
									},
									{
										id: HISTORY_FORWARD_MENU_ID,
										...row('history-forward', 'Forward', () => runMenuCommand('forward')),
									},
									row('previous-conversation', 'Previous conversation', () =>
										runMenuCommand('previous-conversation'),
									),
									row('next-conversation', 'Next conversation', () =>
										runMenuCommand('next-conversation'),
									),
									row('toggle-sidebar', 'Toggle sidebar', () => runMenuCommand('toggle-sidebar')),
									{ type: 'separator' as const },
								]
							: []),
						...paneRows.panes.map(menuKey),
						{ type: 'separator' as const },
						{
							label: 'Actual Size',
							accelerator: 'CommandOrControl+0',
							click: () => zoomKey('reset'),
						},
						{ label: 'Zoom In', accelerator: 'CommandOrControl+Plus', click: () => zoomKey('in') },
						{ label: 'Zoom Out', accelerator: 'CommandOrControl+-', click: () => zoomKey('out') },
						{ type: 'separator' as const },
						{ label: 'Toggle mini window', click: () => miniWindow?.toggle() },
						showTabsMenuItem(settingsStore.get().showConversationTabs, (show) => {
							try {
								settingsStore.set({ showConversationTabs: show })
							} catch (error) {
								diagnostics.record('ipc_failed', { operation: 'setSettings', error })
								const item = Menu.getApplicationMenu()?.getMenuItemById(SHOW_TABS_MENU_ID)
								if (item) item.checked = settingsStore.get().showConversationTabs
							}
						}),
						{ type: 'separator' as const },
						{ role: 'togglefullscreen' as const },
						...(app.isPackaged
							? []
							: [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }]),
					],
				},
				...(computerRuns.length > 0
					? [
							{
								id: 'computer-use',
								label: 'Computer',
								submenu: computerStopItems(computerRuns, stopComputerRun),
							},
						]
					: []),
				{ id: 'window', role: 'windowMenu' },
				{
					id: 'help',
					label: 'Help',
					submenu: [
						{ label: 'Documentation', click: () => openHelpPage(DOCUMENTATION_URL) },
						row('shortcuts-sheet', 'Keyboard shortcuts', () => runMenuCommand('open-shortcuts')),
						{ label: 'What’s new', click: () => runMenuCommand('open-whats-new') },
						row('open-support-logs', 'Open support logs', () => {
							void observeDesktopIpc(
								diagnostics,
								'openLogs',
								async () => {
									const error = await shell.openPath(diagnostics.directory)
									if (error) throw new Error('Diagnostic storage is unavailable.')
								},
								0,
							).catch(() =>
								dialog.showErrorBox(
									'Couldn’t open the support folder',
									brandWords('Try again. If it keeps failing, restart Namzu.'),
								),
							)
						}),
						{ label: 'Report a problem', click: () => openHelpPage(REPORT_PROBLEM_URL) },
					],
				},
			])
			// Added to the system's own Edit entries, which a template cannot list beside them.
			const edit = menu.getMenuItemById('edit')?.submenu
			edit?.append(new MenuItem({ type: 'separator' }))
			for (const [id, command, label] of [
				['find-in-conversation', 'open', 'Find…'],
				['find-next', 'next', 'Find Next'],
				['find-previous', 'previous', 'Find Previous'],
			] as const)
				edit?.append(
					new MenuItem(row(id, label, () => sendToFocusedWindow({ kind: 'find', command }))),
				)
			Menu.setApplicationMenu(menu)
			// A new menu starts with every row enabled.
			applyHistoryMenu()
		}
		refreshCommandMenu()
		if (process.platform === 'darwin') {
			try {
				// Decided here so the first menu already knows. The window is told the same answer.
				firstRunPending ??= firstRunShows(firstRunStore, app.getPath('userData'))
			} catch {
				// Not known yet: the window asks again, and the menu follows.
			}
			refreshDockMenu = () => {
				const rows = dockMenuItems(
					{
						setupPending: firstRunPending === true,
						barShown: working.bar?.shown === true,
						working: controlBarRunning || computerRuns.length > 0,
					},
					{
						continueSetup: () => void showMainWindow(),
						showBar: () => {
							if (!working.bar?.show()) openNewBar()
						},
						hideBar: (stopping) => {
							if (stopping) void stopComputerUse()
							working.bar?.hide()
						},
						stop: () => void stopComputerUse(),
						settings: openSettingsFromMenu,
					},
				)
				app.dock?.setMenu(Menu.buildFromTemplate(rows))
			}
			refreshDockMenu()
		}
		register()
		updates.start()
		if (appCanUpdate) idleUpdate.start()
		powerMonitor.on('suspend', () => idleUpdate.suspend())
		powerMonitor.on('resume', () => idleUpdate.resume())
		settleUpdateAttempt()
		// Install smoke only: a file at this path asks for "Restart to update" the way the button does,
		// so the check runs the app's own hand-over and not a script's imitation of it.
		const smokeRestart = process.env.NAMZU_SMOKE_UPDATE_RESTART
		const smokeUpdateRequest = createSmokeUpdateRequest({
			file: smokeRestart ?? '',
			exists: existsSync,
			remove: (path) => rmSync(path, { force: true }),
			install: () => updates.install(),
		})
		if (smokeRestart && layoutRuntime)
			setInterval(() => {
				void smokeUpdateRequest.poll()
			}, 500).unref()
		// A release is noticed soon after the window is looked at, the machine wakes or the network
		// returns; the schedule checks only when the last check is older than five minutes.
		const nudgeUpdateChecks = (trigger: 'focus' | 'resume' | 'online'): void => {
			updates.nudge(trigger)
			engineDelivery?.nudge(trigger)
		}
		app.on('browser-window-focus', () => nudgeUpdateChecks('focus'))
		powerMonitor.on('resume', () => nudgeUpdateChecks('resume'))
		powerMonitor.on('unlock-screen', () => nudgeUpdateChecks('resume'))
		// Waking or unlocking rechecks the engine connections and sign-ins, once and quietly.
		const recheckOnWake = createWakeRecheck({ recheck: () => operator.recheckAfterWake() })
		powerMonitor.on('resume', recheckOnWake)
		powerMonitor.on('unlock-screen', recheckOnWake)
		const stopWatchingNetwork = watchNetwork({
			isOnline: () => net.isOnline(),
			every: (ms, run) => {
				const timer = setInterval(run, ms)
				timer.unref()
				return () => clearInterval(timer)
			},
			onReturn: () => {
				nudgeUpdateChecks('online')
				void operator.recheckAfterWake()
			},
		})
		app.once('will-quit', stopWatchingNetwork)
		whenFirstScreenDone(() => {
			startScheduledRunNotices()
			// A switch turned off before the engine had the setting is written once.
			const settings = settingsStore.get()
			const off: Record<string, boolean> = {}
			if (!settings.keepAwakeWhileWorking) off['keepAwake.scheduledRuns'] = false
			if (!settings.keepAwakeOnBattery) off['keepAwake.onBattery'] = false
			if (Object.keys(off).length > 0) void shareKeepAwake(off, true)
			palComputerIdle.start()
			// Windows PowerShell answers this, and it is heavy to start: asked once the screen is up,
			// and before anything the app downloads by itself is looked for.
			meteredWatch.start()
			engineUpdates.start()
			documentRuntime.start()
			engineDelivery?.start()
			// Every start that relied on a remembered check now hashes every file.
			void engineDelivery?.startBackgroundChecks()
			// The second engine connection (the scheduler host) starts once the conversation on screen is read.
			void operator.startSchedulerHost().catch((error: unknown) => {
				diagnostics.record('ipc_failed', { operation: 'startSchedulerHost', error })
			})
		})
		setTimeout(releaseFirstScreenWork, FIRST_SCREEN_FALLBACK_MS).unref()
		const layoutTabs = (): string[] =>
			workspace
				.snapshot()
				.windows.flatMap((item) => workspaceGroups(item.root).flatMap((group) => group.tabs))
		// Terminal tabs come back as ended sessions; a layout tab with nothing behind it goes.
		const orphanTerminals = terminals.restore(
			terminalStore.load(),
			new Set(layoutTabs().filter(isTerminalTabId)),
		)
		if (orphanTerminals.length > 0) {
			try {
				workspace.retireTabs(orphanTerminals)
			} catch (error) {
				diagnostics.record('project_restore_failed', { error })
			}
		}
		const saved = workspace.snapshot().windows
		const tabs = layoutTabs()
		for (const layout of saved) launchWindows.add(layout.id)
		// A rename cut short by a crash is finished before the saved list is read.
		await recoverProjectRename({
			journal: projectRenameJournal,
			exists: (path) =>
				stat(path).then(
					() => true,
					() => false,
				),
			rehome: async (from, to) => {
				const canonicalTo = await realpath(to).catch(() => to)
				await rehomeProject({ home: namzuHome(), from, to: canonicalTo })
			},
			followFolder: (from, to, name) => {
				projectNameStore.set(from, undefined)
				projectNameStore.set(to, name)
				projectOrigins.move(from, to)
				projectFolderStore.move(from, to)
				const file = join(app.getPath('userData'), 'projects.json')
				try {
					const list: unknown = JSON.parse(readFileSync(file, 'utf8'))
					if (Array.isArray(list) && list.includes(from)) {
						const next = [...new Set(list.map((item) => (item === from ? to : item)))]
						const temporary = temporaryPathFor(file)
						writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 })
						renameResilientSync(temporary, file, { cleanup: true })
					}
				} catch (error) {
					diagnostics.record('project_restore_failed', { error })
				}
			},
			failed: (error) => diagnostics.record('project_restore_failed', { error }),
		})
		const storedPaths = readStoredFile({
			file: join(app.getPath('userData'), 'projects.json'),
			parse: (text) => parseJsonShape(text, 'array'),
			onDamaged: (movedAside) => noteDamagedFile('projects', movedAside),
			onUnreadable: (error) => diagnostics.record('project_restore_failed', { error }),
		})
		const legacyPaths = Array.isArray(storedPaths)
			? storedPaths.slice(0, 20).filter((path): path is string => typeof path === 'string')
			: []
		// The project record is read, or built from projects.json and project-access.json the
		// first time; those two files are left as they are.
		const records = projectRecords.load({
			// The whole list: the cap above is for what opens at start, not for what exists.
			paths: Array.isArray(storedPaths)
				? storedPaths.filter((path): path is string => typeof path === 'string')
				: undefined,
			access: readLegacyAccess(join(app.getPath('userData'), 'project-access.json')),
			idOf: (path) => operator.savedProjectId(path),
			nameOf: (path) => projectNameStore.get(path),
			extraOf: (path) => projectFolderStore.extra(path),
		})
		// A project with no folder has its files area made again if it went missing, so it always opens.
		for (const record of records)
			if (isFolderless(record) && record.filesFolder)
				try {
					mkdirSync(record.filesFolder, { recursive: true, mode: 0o700 })
					if (!projectNameStore.get(record.filesFolder))
						projectNameStore.set(record.filesFolder, record.name)
				} catch (error) {
					diagnostics.record('project_restore_failed', { error })
				}
		// The record's order first; a path only the older list names (the record was rolled back
		// and rebuilt, or a chat's folder) follows.
		const priorPaths = [
			...new Set([
				...records.map((record) => workFolderOf(record)).filter((path): path is string => !!path),
				...legacyPaths,
			]),
		]
		const terminalProjects = terminals.list().map((tab) => tab.projectId)
		const openPaths = operator.restoredProjectPaths(
			[
				...tabs,
				...saved.flatMap((item) => item.closedTabs?.map((tab) => tab.conversationId) ?? []),
			],
			terminalProjects,
		)
		// Only these are being looked at, and a closed tab is not; the others are listed and sleep.
		const looking = new Set(operator.restoredProjectPaths(tabs, terminalProjects))
		// And these are on screen: the tab in front of each pane.
		const inFront = new Set(
			operator.restoredProjectPaths(
				saved.flatMap((item) =>
					workspaceGroups(item.root).flatMap((group) =>
						group.activeTabId ? [group.activeTabId] : [],
					),
				),
			),
		)
		// Every chat the saved state holds, whatever `projects.json` still names. A chat's own folder
		// is this app's: one that went is made again, so the chat opens.
		const chats = operator.savedChatFolders()
		for (const chat of chats)
			try {
				if (chat.own) remakeScratchWorkspace(chat.path, app.getPath('userData'))
			} catch (error) {
				diagnostics.record('project_restore_failed', { error })
			}
		// A chat nobody is looking at is listed from what was saved, with no engine of its own. One
		// still waiting for its name takes it when it is opened. The folder older chats share takes
		// the ordinary start: it can hold chats the saved state does not name, which only its engine
		// lists.
		const dormant = new Set(
			chats.filter((chat) => chat.own && !looking.has(chat.path)).map((chat) => chat.path),
		)
		const restorePaths = [
			...new Set([...openPaths, ...priorPaths, ...chats.map((chat) => chat.path)]),
		].filter((path) => !dormant.has(path))
		// Told before any window can ask, so no first read sees "no projects" for a folder that
		// is only waiting its turn.
		operator.expectProjects([...restorePaths, ...dormant])
		// The list keeps projects.json's order; the restore below may take them in another.
		operator.setProjectOrder([...priorPaths, ...restorePaths])
		void lookForGone(
			restorePaths,
			(path) => operator.settleExpectedProject(path),
			() => quitting,
		).catch((error) => diagnostics.record('project_restore_failed', { error }))
		const listed = (async () => {
			for (const path of dormant) {
				if (quitting) return
				try {
					await operator.restoreChat(path)
				} catch (error) {
					diagnostics.record('project_restore_failed', { error })
				} finally {
					operator.settleExpectedProject(path)
				}
			}
		})()
		// The panes whose conversation is read before anything else is started. None of them is one
		// when the person starts on the home screen, or came for something else than the last tab.
		const elsewhere =
			settingsStore.get().startup === 'home' ||
			process.argv.includes(CONTINUE_SETUP_FLAG) ||
			openedExtensionFile.has()
		if (!elsewhere) operator.nameFirstReads(tabsInFront(saved))
		frontFirst.begin(
			elsewhere
				? []
				: saved.flatMap((item) =>
						workspaceGroups(item.root).flatMap((group) =>
							operator
								.restoredProjectPaths(group.activeTabId ? [group.activeTabId] : [])
								.filter((path) => restorePaths.includes(path))
								.map((path) => ({ pane: `${item.id}/${group.id}`, path })),
						),
					),
		)
		// The projects on screen start their runtimes while the windows load their page, not after;
		// the others once those are read.
		const restored = restoreProjects({
			paths: onScreenFirst(restorePaths, inFront, looking),
			stopped: () => quitting,
			after: (path) => (frontFirst.holds(path) ? frontFirst.released : undefined),
			open: async (path) => {
				let id: string | undefined
				try {
					id = (await operator.openProject(path)).id
					await operator.stopIfPaused(path)
					operator.restoreAnswered(path)
				} finally {
					const now = operator.listProjects().find((item) => item.id === id)
					if (now?.status !== 'ready' || !now.trusted) frontFirst.cannotRead(path)
				}
				if (!looking.has(path)) await operator.settleRestoredProject(path)
				recordOnce('engine_ready')
				removeInstallLeftoversOnce()
			},
			settle: (path) => operator.settleExpectedProject(path),
			failed: (error) => diagnostics.record('project_restore_failed', { error }),
		})
		// With every chat listed from disk there may be no engine to start.
		if (!restorePaths.length) removeInstallLeftoversOnce()
		canOpenMainWindow = true
		operator.startEngineSleeper(sleepLookEveryMs)
		operator.startThreadWatch()
		if (engineSwitcher) {
			const looking = setInterval(
				() => void engineSwitcher.consider().catch(() => undefined),
				app.isPackaged
					? 15_000
					: Math.max(200, Number(process.env.NAMZU_ENGINE_SWITCH_LOOK_MS) || 15_000),
			)
			looking.unref()
		}
		// An export asked from the first window waits for every saved chat and its day. The days are
		// read once the windows are up, from an engine that is.
		let windowsUp = (): void => {}
		savedChatsListed = Promise.all([
			restored,
			listed,
			new Promise<void>((resolve) => {
				windowsUp = resolve
			}),
		])
			.then(() => (quitting ? undefined : operator.refreshDormantDates()))
			.catch((error: unknown) => diagnostics.record('project_restore_failed', { error }))
		// Every window is made first and they load side by side; each is shown as soon as it paints.
		if (saved.length)
			await Promise.all(saved.map((layout) => createWindow(layout.id, layout.bounds)))
		else await createWindow()
		miniWindow?.restore()
		if (process.argv.includes(CONTINUE_SETUP_FLAG)) void palComputerSetup.continueAfterRestart()
		windowsUp()
	})
	.catch((error: unknown) => {
		diagnostics.record('startup_failed', { error })
		dialog.showErrorBox(brandWords('Namzu couldn’t start'), nativeFailureBody(error, 'start'))
		app.quit()
	})
