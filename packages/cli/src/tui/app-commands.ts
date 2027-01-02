/** What a sent line does: a slash command, a shell line, or a message for the model. */

import { resolve } from 'node:path'

import {
	CompactionRefusedError,
	HostCommandRegistry,
	type MessageAttachment,
	type ReasoningEffort,
	type SessionId,
	createUserMessage,
	generateTurnId,
	kernelHostCommands,
	newPasteNonce,
} from '@namzu/sdk'

import { answerFolderEntries, readFolderEntries } from '../config/folder-entries.js'
import { loadConfigWithProvenance } from '../config/load.js'
import { hypermodeRefusal } from '../config/session-options.js'
import { planSettingChange } from '../config/setting-cli.js'
import { resolveTurnGuards } from '../config/turn-guards.js'
import { runAutoCompactCommand } from '../integrations/compaction/auto-compact-switch.js'
import { mcpPersonCommand } from '../integrations/mcp/person-commands.js'
import { describeAction, peersActions, renderPeersScreen } from '../integrations/network/format.js'
import type { NetworkRuntime } from '../integrations/network/runtime.js'
import { formatSessionList, rowsFromLocalList } from '../integrations/network/session-list.js'
import {
	type ApiKeyLogoutTarget,
	PROVIDER_REGISTRY,
	type ProviderId,
	listStoredApiKeyProviders,
	readStoredCodexCredential,
	readStoredGeminiApiKey as readStoredGoogleApiKey,
	readStoredM365Credential,
	readStoredSubscriptionCredential,
} from '../integrations/providers/index.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import { newShellRecordId } from '../integrations/sessions/pending-shell.js'
import { saveFolders } from '../integrations/sessions/saved-folders.js'
import { sideActivityText } from '../integrations/sessions/side-conversation.js'
import { SideChat, askSideQuestion } from '../integrations/sessions/side-question.js'
import { conversationLogPath } from '../integrations/sessions/store.js'
import { holdWorking } from '../integrations/sessions/working.js'
import { namzuHomePath, resolveNamzuHome } from '../integrations/state/home.js'
import { savedThreadViews, threadsControllerFor } from '../integrations/threads/controller.js'
import { fileThreadStore, threadsFileFor } from '../integrations/threads/store.js'
import { isTrusted } from '../integrations/trust/store.js'
import { openWorktreeHookRuntime } from '../integrations/worktrees/hook-host.js'
import {
	openManagedWorktrees,
	uncommittedSentence,
	worktreeOpenHint,
} from '../integrations/worktrees/managed.js'
import { listMatches, matchMemories, recordedMemories } from '../memory/manage.js'
import { renderMemorySaveResult } from '../memory/presentation.js'
import {
	dropUnusedFile,
	ensureMemoryFile,
	memoryHeadRows,
	memorySwitch,
} from '../memory/screen-rows.js'
import { appendMemoryWithStatus } from '../memory/store.js'
import { readRefusal } from '../permissions/image-read.js'
import { rememberFolder } from '../permissions/local-folders.js'
import { LOCAL_SETTINGS_FILE } from '../permissions/local-settings.js'
import { permissionsForAllows } from '../permissions/session-allow.js'
import {
	approveGatesCommand,
	goalApprovalRefusedForModel,
	goalGateShortKey,
	isGoalApproveGatesLine,
	isGoalGateListApproved,
} from '../rounds/goal-gate-approval.js'
import { goalDefaults, goalSpentSentence } from '../rounds/goal-guards.js'
import { localSkillOverrideKeys } from '../skills/overrides.js'
import { SKILL_CREATOR_SKILL, learnSkillPrompt, newSkillPrompt } from '../skills/save.js'
import { NO_SKILLS_FOUND, discoverSkills, renderSkillRoster } from '../skills/store.js'
import { loadTypedCommand } from '../skills/typed-command-load.js'
import { type ComposerSubmitMode, type SubmitMeta, suggestionWindowSize } from './Composer.js'
import { shellRunningView } from './ShellRunning.js'
import { messageCollapses } from './Transcript.js'
import { agentViewCommandClass } from './agent-view-commands.js'
import {
	memoryAllConfirm,
	memoryDeleteConfirm,
	memoryListPicker,
	memoryRecordedConfirm,
	memoryReport,
	permissionPicker,
	pushMemoryReport,
	reasoningEffortPicker,
	workflowRunOption,
	workflowRunsSubtitle,
} from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import { SCREEN_MARGIN } from './app-screen.js'
import type { HumanQueuedPrompt, ReviewPreset } from './app-state.js'
import { ACCOUNT_CHANGED_WHILE_READING, boxLine } from './app-words.js'
import { runBrowserSlash } from './browser-notices.js'
import { compactedByService, keepRecentRows } from './compact-transcript.js'
import {
	COMPACT_ABOVE_TEXT,
	COMPACT_NOT_SAVED_TEXT,
	COMPACT_RESULT_HINT,
	NOTHING_TO_COMPACT_TEXT,
	compactResultLine,
	estimateHistoryTokens,
} from './compaction-rows.js'
import { CONFIG_START } from './config-flow.js'
import { buildContextRow } from './context-usage.js'
import {
	assistantAnswersNewestFirst,
	copyPickerRows,
	copyTargetsForResponse,
} from './copy-targets.js'
import { recordSentPrompt } from './cross-session-history.js'
import type { DiffSource } from './diff-body.js'
import { type EditorMode, describeEditorMode, saveEditorMode } from './editor-mode.js'
import { ExternalEditorError } from './external-editor.js'
import { openFolders } from './folders-panel.js'
import { openFooterSetup } from './footer-items.js'
import { openHooksList } from './hooks-flow.js'
import { ORCHESTRATE_ALIAS_NOTICE } from './hypermode.js'
import { openKeymap } from './keymap-flow.js'
import { appliesAtOnce } from './live-settings.js'
import { runMcpControl } from './mcp-control.js'
import { expandFileMentions } from './mentions.js'
import { parseModelSelectionIntent } from './model-selection-intent.js'
import { openInBrowser } from './open-browser.js'
import {
	OVERVIEW_OFF_TEXT,
	overviewProjectOf,
	overviewStartedText,
	overviewThreadLines,
	parseOverviewCommand,
} from './overview-command.js'
import { expandMentionsAround } from './paste-chips.js'
import { homePath, plural } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import { openScreen as openPluginScreen } from './plugin-screen.js'
import { emptyPluginReport, pluginDetails, pluginOption } from './plugin-view.js'
import { openPresets } from './preset-flow.js'
import { summaryDetail } from './project-conversation.js'
import { describeRecapSetting, setRecapSetting } from './recap-setting.js'
import { recapTurns } from './recap-turns.js'
import { typedReviewFlags } from './review-args.js'
import { withReviewMethod } from './review-request.js'
import { openRules } from './rules-panel.js'
import { settingsReadOptions } from './scope-choice.js'
import {
	SHELL_BUSY_NOTICE,
	describeShellEscape,
	proseHistoryLine,
	runShellEscape,
	shellEscapeCommand,
	shellEscapeRecord,
	shellEscapeRowLines,
	shellEscapeStartsTurn,
} from './shell-escape.js'
import { openManager as openSkillsManager } from './skills-manager.js'
import { setSkillSuggestions } from './skills/suggest-setting.js'
import {
	FRESH_LEDGER,
	readSuggestionLedger,
	writeSuggestionLedger,
} from './skills/suggestion-ledger.js'
import {
	type CommandPickerEntry,
	commandPickerDescription,
	hookNoteLines,
	parseSlash,
	renderOutcome,
	resolveSlashCommand,
	runSlash,
	slashTiming,
} from './slashCommands.js'
import { setSpinnerTips } from './spinner-tips-setting.js'
import { statusAccount } from './status-account.js'
import { CLOSING_GLYPH, SYSTEM_ROW_GLYPH } from './system-rows.js'
import { parseTeamCommand, teamSummaryLines, teamTaskLines } from './team-view.js'
import { terminalDisplayText } from './terminal-display.js'
import { describeReducedMotion, saveReducedMotion } from './theme-command.js'
import { THEME_CHOICES } from './theme-palettes.js'
import { savedThemeSetting } from './theme-store.js'
import { tokenColor } from './theme.js'
import type { McpControlVerb } from './tool-server-rows.js'
import { notAppliedLine } from './triggers/copy.js'
import { type TriggerId, triggerDefinition } from './triggers/registry.js'
import { describeComposerTriggers, setComposerTriggers } from './triggers/setting.js'
import { describeTurnDuration, setShowTurnDuration } from './turn-duration-setting.js'
import { TURN_LIMIT_FIELDS, turnLimitCommands } from './turn-limits-settings.js'
import type { TranscriptMessage } from './types.js'
import { usageReport, usageRows } from './usage-limits.js'
import { openWarnings } from './warnings.js'
import type { ChangeSet } from './workspace-diff.js'

/** What App hands over, by the names it has there. */
type ShowUsageLimitsScope = Pick<
	AppScope,
	| 'setMessages'
	| 'commandCaptureRef'
	| 'conversationGenRef'
	| 'pushMessage'
	| 'limitsProviderRef'
	| 'terminalLimits'
>

/**
 * Ask the subscriptions and print what they say: every provider for `/usage`, only the
 * conversation's own after `/status`.
 */
export function showUsageLimitsIn(
	app: ShowUsageLimitsScope,
	providerId: string | undefined,
	which: 'all' | 'own' = 'own',
) {
	const { setMessages, commandCaptureRef, conversationGenRef, pushMessage } = app
	const { limitsProviderRef, terminalLimits } = app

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
}

/** What App hands over, by the names it has there. */
type ControlToolServersScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'stateRef'
	| 'session'
	| 'setQueueSettleVersion'
	| 'enqueueQueued'
	| 'abortRef'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'toolChangesRef'
	| 'toolChangeWaitersRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'toolServerSignInsRef'
	| 'takeToolServerSwitches'
>

/** `/mcp reconnect|login|enable|disable`. */
export function controlToolServersIn(
	app: ControlToolServersScope,
	verb: McpControlVerb,
	target: string | undefined,
): void {
	const { ctxRef, stateRef, session, setQueueSettleVersion, enqueueQueued, abortRef } = app
	const { appLifetime, previousSessionRef, toolChangesRef, toolChangeWaitersRef } = app
	const { pushMessage, pushSystem, toolServerSignInsRef, takeToolServerSwitches } = app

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

/** What App hands over, by the names it has there. */
type RunDoctorInSessionScope = Pick<
	AppScope,
	'ctxRef' | 'setMessages' | 'pushMessage' | 'pushSystem' | 'doctorRunningRef'
>

export async function runDoctorInSessionIn(app: RunDoctorInSessionScope) {
	const { ctxRef, setMessages, pushMessage, pushSystem, doctorRunningRef } = app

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
}

/** What App hands over, by the names it has there. */
type OpenSideChatScope = Pick<
	AppScope,
	| 'modelHistoryRef'
	| 'setSideChat'
	| 'sideChatRef'
	| 'sideChatSpendRef'
	| 'closeSideChat'
	| 'scopeRef'
	| 'pushSystem'
	| 'idleStateRef'
	| 'messagesLiveRef'
	| 'recapTurnRef'
>

export function openSideChatIn(app: OpenSideChatScope, question: string) {
	const { modelHistoryRef, setSideChat, sideChatRef, sideChatSpendRef, closeSideChat } = app
	const { scopeRef, pushSystem, idleStateRef, messagesLiveRef, recapTurnRef } = app

	const session = idleStateRef.current.session
	const sideModel = session?.sideModel
	const askBeside = session?.askBeside
	const sessionId = scopeRef.current?.sessionId
	if (!(sideModel || askBeside) || !sessionId) {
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
	const chat: SideChat = new SideChat(async (question, history, signal) => {
		const beside = await askBeside?.({
			question,
			earlier: history,
			history: () => modelHistoryRef.current,
			signal,
			onActivity: (activity) => chat.note(sideActivityText(activity)),
		})
		if (askBeside && beside !== null) return beside
		if (!sideModel) return undefined
		return askSideQuestion({ sideModel, sessionId, turnId, question, turns, history, signal })
	}, setSideChat)
	sideChatRef.current = chat
	setSideChat({ messages: [], pending: false, failed: false })
	void chat.send(question)
}

/** What App hands over, by the names it has there. */
type HandleSubmitScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'personShell'
	| 'tipHistory'
	| 'trustedCwdRef'
	| 'ctx'
	| 'ctxRef'
	| 'overviewRef'
	| 'mentionAccess'
	| 'terminal'
	| 'fullscreenOn'
	| 'lastAssistantMessage'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'rawOutput'
	| 'setRawOutput'
	| 'setDiffScreen'
	| 'sidePane'
	| 'modelHistoryRef'
	| 'palDefinitionRef'
	| 'setHistory'
	| 'state'
	| 'setState'
	| 'phase'
	| 'setPhase'
	| 'phaseRef'
	| 'startupOpenRef'
	| 'startupInputRef'
	| 'setStartupWaiting'
	| 'session'
	| 'currentProvider'
	| 'setKeyEntryFor'
	| 'setPickerInitialView'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'setPickerNotice'
	| 'permission'
	| 'questionRef'
	| 'permissionModeRef'
	| 'reasoningEffortRef'
	| 'turnLimitsOverrideRef'
	| 'keybindingDraftRef'
	| 'chooserDraftRef'
	| 'hypermodeRef'
	| 'activeSkills'
	| 'userCommands'
	| 'mentionSourcesRef'
	| 'setCompactionTally'
	| 'sandboxShellRef'
	| 'shellRecordDir'
	| 'isThisConversation'
	| 'keepShellRecords'
	| 'shellRunRef'
	| 'shellCommandRef'
	| 'shellFromRef'
	| 'habitsSaidRef'
	| 'setShellRunning'
	| 'setShellLive'
	| 'reportedUsage'
	| 'setSizeChanges'
	| 'usage'
	| 'settleAllRef'
	| 'roundQueueRef'
	| 'advanceQueueContinuation'
	| 'replaceQueued'
	| 'enqueueQueued'
	| 'compactingRef'
	| 'setCompacting'
	| 'setSelectedCopy'
	| 'setCopyPicker'
	| 'setSkillsManager'
	| 'setPluginScreen'
	| 'setProviderSetup'
	| 'choicePickerRef'
	| 'mainCommandConfirmedRef'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'textPromptRef'
	| 'textPromptTokenRef'
	| 'sessionWarningsRef'
	| 'presetHostRef'
	| 'panelHostRef'
	| 'configHostRef'
	| 'configParentRef'
	| 'configReturnRef'
	| 'keymapHostRef'
	| 'hooksHostRef'
	| 'statusLineSetupRef'
	| 'setTextPrompt'
	| 'setComposerDraft'
	| 'editorMode'
	| 'setEditorMode'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'limitHitsRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'signInAutoResumesRef'
	| 'pausedTurnMayBeWaitingRef'
	| 'selfMendingPauseRowRef'
	| 'composerDraftTokenRef'
	| 'cardGate'
	| 'subagentsRef'
	| 'viewingAgentRef'
	| 'setViewNotice'
	| 'idRef'
	| 'nextId'
	| 'readSearchGroup'
	| 'openBackgroundTasks'
	| 'reviewOptionsRef'
	| 'queuedUntypedRef'
	| 'reviewAsk'
	| 'abortRef'
	| 'pendingModelSwitchRef'
	| 'commandCaptureRef'
	| 'commandRefusalRef'
	| 'hostCommandSettledRef'
	| 'activeTurnInboxRef'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'reviewsComposingRef'
	| 'sendReviewWhenReady'
	| 'modelSwitchPending'
	| 'browserProfileRef'
	| 'historicalWorkflowRunsRef'
	| 'publishWorkflowRuns'
	| 'permissionResolveRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'scheduleRef'
	| 'planPromptRef'
	| 'questionDialogRef'
	| 'conversationMaterializedRef'
	| 'stoppedByExit'
	| 'exitWithSummary'
	| 'notices'
	| 'setContextHidden'
	| 'contextHiddenRef'
	| 'idleCompactionRef'
	| 'goalActivation'
	| 'goalStatus'
	| 'setGoalStatus'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'readSavedSpend'
	| 'peersRef'
	| 'networkRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'setConversationMutation'
	| 'exportingRef'
	| 'goalCommandInFlightRef'
	| 'mcpCommandInFlightRef'
	| 'toolChangesRef'
	| 'resumeWaitingRef'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'effortUnknown'
	| 'pushSystem'
	| 'raiseWarningRef'
	| 'skillSuggestOverrideRef'
	| 'setComposerTriggersOverride'
	| 'composerTriggersOn'
	| 'applyThemeChoice'
	| 'setRecapOverride'
	| 'recapOn'
	| 'setSpinnerTipsOverride'
	| 'spinnerTipsOn'
	| 'setTurnDurationOverride'
	| 'showTurnDuration'
	| 'conversationLearning'
	| 'modeReader'
	| 'permissionAvailability'
	| 'conversationFoldersRef'
	| 'terminalFoldersRef'
	| 'removedFoldersRef'
	| 'saveAddedFolders'
	| 'applyPermissionMode'
	| 'settingsProfile'
	| 'applyEffortChoice'
	| 'applyFastMode'
	| 'recordFeedback'
	| 'attachSkillHooks'
	| 'activateSkill'
	| 'removeStoredCredential'
	| 'stableExportSource'
	| 'runConversationExport'
	| 'pluginScreenInputs'
	| 'openScheduleScreen'
	| 'movedAsideRef'
	| 'materializeConversation'
	| 'startOrFinishLogin'
	| 'setConfigNotice'
	| 'applySettingLive'
	| 'copyFromReply'
	| 'removeAddedFolder'
	| 'terminalLimits'
	| 'hostCommands'
	| 'takeToolServerSwitches'
	| 'slashCtx'
	| 'abandonActiveTurn'
	| 'resumeActiveTurn'
	| 'doResume'
	| 'showSpendInSession'
	| 'showUsageLimits'
	| 'controlToolServers'
	| 'runDoctorInSession'
	| 'moves'
	| 'doUnarchive'
	| 'runBackground'
	| 'startFreshConversation'
	| 'doTitle'
	| 'doFork'
	| 'openPromptEditor'
	| 'doRestore'
	| 'onPermission'
	| 'askQuestion'
	| 'submitChildMessage'
	| 'selectModelIntent'
	| 'openLiveModelPicker'
	| 'accountActionsRef'
	| 'rememberProjectNote'
	| 'bindSteeredTriggers'
	| 'expansionAnsweredRef'
	| 'shellExpandedSlot'
	| 'handleSubmitRef'
	| 'offerConnectors'
	| 'openAgentsScreenOn'
	| 'openSideChat'
	| 'modelCommandRef'
	| 'noteCommandUse'
	| 'messagesLiveRef'
	| 'manualRecapRef'
	| 'writeRecap'
>

export function handleSubmitIn(
	app: HandleSubmitScope,
	value: string,
	attachments: readonly MessageAttachment[] | undefined,
	mode: ComposerSubmitMode,
	meta: SubmitMeta,
) {
	const { initialCtx, personShell, tipHistory, trustedCwdRef, ctx, ctxRef, overviewRef } = app
	const { mentionAccess, terminal, fullscreenOn, lastAssistantMessage } = app
	const { lastCompletedOutputRef, setMessages, rawOutput, setRawOutput, setDiffScreen } = app
	const { sidePane } = app
	const { modelHistoryRef, palDefinitionRef, setHistory, state, setState, phase, setPhase } = app
	const { phaseRef, startupOpenRef, startupInputRef, setStartupWaiting, session } = app
	const { currentProvider, setKeyEntryFor, setPickerInitialView, setPickerDetected } = app
	const { setPickerSelectionKind, setPickerNotice, permission, questionRef } = app
	const { permissionModeRef, reasoningEffortRef, turnLimitsOverrideRef, keybindingDraftRef } = app
	const { chooserDraftRef, hypermodeRef, activeSkills, userCommands, mentionSourcesRef } = app
	const { setCompactionTally, sandboxShellRef, shellRecordDir, isThisConversation } = app
	const { keepShellRecords, shellRunRef, shellCommandRef, shellFromRef, habitsSaidRef } = app
	const { setShellRunning, setShellLive, reportedUsage, setSizeChanges, usage } = app
	const { settleAllRef, roundQueueRef, advanceQueueContinuation, replaceQueued } = app
	const { enqueueQueued, compactingRef, setCompacting, setSelectedCopy, setCopyPicker } = app
	const { setSkillsManager, setPluginScreen, setProviderSetup, choicePickerRef } = app
	const { mainCommandConfirmedRef, setSelectedChoice, setChoicePicker, textPromptRef } = app
	const { textPromptTokenRef, sessionWarningsRef, presetHostRef, panelHostRef } = app
	const { configHostRef, configParentRef, configReturnRef, keymapHostRef, hooksHostRef } = app
	const { statusLineSetupRef, setTextPrompt, setComposerDraft, editorMode, setEditorMode } = app
	const { handoffParkRef, setHandoffPark, limitHitsRef, autoResumeAttemptRef } = app
	const { limitTriesRef, signInAutoResumesRef, pausedTurnMayBeWaitingRef } = app
	const { selfMendingPauseRowRef, composerDraftTokenRef, cardGate, subagentsRef } = app
	const { viewingAgentRef, setViewNotice, idRef, nextId, readSearchGroup } = app
	const { openBackgroundTasks, reviewOptionsRef, queuedUntypedRef, reviewAsk, abortRef } = app
	const { pendingModelSwitchRef, commandCaptureRef, commandRefusalRef } = app
	const { hostCommandSettledRef, activeTurnInboxRef, appLifetime, previousSessionRef } = app
	const { reviewsComposingRef, sendReviewWhenReady, modelSwitchPending, browserProfileRef } = app
	const { historicalWorkflowRunsRef, publishWorkflowRuns, permissionResolveRef } = app
	const { sessionsRef, scopeRef, scheduleRef, planPromptRef, questionDialogRef } = app
	const { conversationMaterializedRef, stoppedByExit, exitWithSummary, notices } = app
	const { setContextHidden, contextHiddenRef, idleCompactionRef, goalActivation } = app
	const { goalStatus, setGoalStatus, wakeGoalDriver, persistenceTailRef } = app
	const { conversationGenRef, readSavedSpend, peersRef, networkRef, hasUnsettledTurn } = app
	const { conversationMutationRef, setConversationMutation, exportingRef } = app
	const { goalCommandInFlightRef, mcpCommandInFlightRef, toolChangesRef, resumeWaitingRef } = app
	const { resetTranscript, printLiveRowsBeforeClear, pushMessage, pushCommandResult } = app
	const { effortUnknown, pushSystem, raiseWarningRef, skillSuggestOverrideRef } = app
	const { setComposerTriggersOverride, composerTriggersOn, applyThemeChoice } = app
	const { setRecapOverride, recapOn, setSpinnerTipsOverride, spinnerTipsOn } = app
	const { setTurnDurationOverride, showTurnDuration, conversationLearning, modeReader } = app
	const { permissionAvailability, conversationFoldersRef, terminalFoldersRef } = app
	const { removedFoldersRef, saveAddedFolders, applyPermissionMode, settingsProfile } = app
	const { applyEffortChoice, applyFastMode, recordFeedback, attachSkillHooks } = app
	const { activateSkill, removeStoredCredential, stableExportSource, runConversationExport } = app
	const { pluginScreenInputs, openScheduleScreen, movedAsideRef, materializeConversation } = app
	const { startOrFinishLogin, setConfigNotice, applySettingLive, copyFromReply } = app
	const { removeAddedFolder, terminalLimits, hostCommands, takeToolServerSwitches } = app
	const { slashCtx, abandonActiveTurn, resumeActiveTurn, doResume, showSpendInSession } = app
	const { showUsageLimits, controlToolServers, runDoctorInSession, moves, doUnarchive } = app
	const { runBackground, startFreshConversation, doTitle, doFork, openPromptEditor } = app
	const { doRestore, onPermission, askQuestion, submitChildMessage, selectModelIntent } = app
	const { openLiveModelPicker, accountActionsRef, rememberProjectNote, bindSteeredTriggers } = app
	const { expansionAnsweredRef, shellExpandedSlot, handleSubmitRef, offerConnectors } = app
	const { openAgentsScreenOn, openSideChat, modelCommandRef, noteCommandUse } = app
	const { messagesLiveRef, manualRecapRef, writeRecap } = app

	// Typing something else ends the way back to the settings screen. A row's own command,
	// and the ones its list runs, come with another source.
	if (meta.source === 'composer') configReturnRef.current = null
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
			noteCommandUse(value, meta.source)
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
		(words || (parseSlash(value) === null && (literal || shellEscapeCommand(value) === null))) &&
		phase === 'ready' &&
		state === 'idle' &&
		!abortRef.current
	) {
		const answer = value.trim()
		if (answer.length > 0) {
			setHandoffPark(null)
			pausedTurnMayBeWaitingRef.current = false
			autoResumeAttemptRef.current = 0
			limitHitsRef.current = 0
			limitTriesRef.current = 0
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
	limitHitsRef.current = 0
	limitTriesRef.current = 0
	signInAutoResumesRef.current = 0
	selfMendingPauseRowRef.current.forget()
	// A loop is not something the operator typed here, so it is not a line
	// Up should bring back.
	const fromLoop = meta.source === 'operator-loop' || meta.source === 'model-loop'
	// A key that opens a chooser is not something the operator wrote, so it
	// leaves no line for Up to bring back. What was typed beside it waits
	// here until the chooser opens, and returns when it closes.
	keybindingDraftRef.current = meta.source === 'keybinding' ? (meta.draft ?? null) : null
	if (!fromLoop && meta.source !== 'keybinding' && meta.source !== 'queued-command') rememberSent()
	// What the model wrote is never the operator acting. A loop the model
	// made (`session_loop`) fires this path on a timer, for up to a week,
	// after one review of its creation — so its text must not reach the
	// host-side meanings of `/` or `!`: `!` runs on the host outside the
	// sandbox with no review. It is sent as the prompt it looks like.
	const operatorText = meta.source !== 'model-loop' && !words
	const selectionIntent =
		operatorText && !attachments?.length ? parseModelSelectionIntent(value) : undefined
	if (selectionIntent) {
		noteCommandUse(value, meta.source)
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
		reviewsComposingRef.current > 0 ||
		compactingRef.current ||
		modelSwitchPending() ||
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
		// Typed during a reply it waits for the end of it, in its place, as a command does.
		if (meta.source !== 'queued-command' && busyForCommand()) {
			enqueueQueued({
				kind: 'human',
				text: value,
				command: true,
				...(meta.source === 'composer' ? { recallable: true as const } : {}),
			})
			return
		}
		// One at a time: with no reply to wait for, a second one is refused.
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
		shellFromRef.current = {
			owner: startedIn,
			generation,
			queued: meta.source === 'queued-command',
		}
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
		const needTask = armedTriggers.filter((id) => triggerDefinition(id).standalone === undefined)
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
		moves.openBeside(dispatch.trim(), () =>
			enqueueQueued({
				kind: 'human',
				text: dispatch.trim(),
				command: true,
				...(meta.source === 'composer' ? { recallable: true as const } : {}),
				...(meta.source === 'composer' && (meta.notTyped || meta.pasted)
					? { notTyped: [...(meta.notTyped ?? []), ...(meta.pasted ?? [])] }
					: {}),
			}),
		)
		return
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
		noteCommandUse(dispatch, meta.source)
		return
	}
	const accountRow = limitsProvider ? statusAccount(session, limitsKnown?.plan) : undefined
	const slash = operatorText
		? runSlash(
				dispatch,
				{
					...slashCtx,
					...(limitRows ? { limitRows } : {}),
					...(accountRow ? { accountRow } : {}),
				},
				hostCommands,
			)
		: null
	if (slash) {
		const commandName = /^\/([\w-]+)/u.exec(dispatch.trim())?.[1]
		// The second pass of a line whose expansion hooks have answered is
		// the same use, not another.
		const secondPass =
			expansionAnsweredRef.current?.line === dispatch || shellExpandedSlot.holds(dispatch)
		if (commandName && !secondPass) tipHistory?.recordUse(commandName.toLowerCase())
		// Not what words in a message stood for: nobody chose that command by name.
		if (!secondPass && dispatch === value) noteCommandUse(dispatch, meta.source)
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
									: [`Peer messaging ${peers.enabled ? 'on' : 'off'} · ${peers.pending} pending`]),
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
			case 'footer-setup':
				setChoicePicker({
					kind: 'footer-setup',
					title: slash.surface === 'status' ? 'Status line' : 'Terminal title',
					values: [],
					options: [],
					setup: openFooterSetup(
						slash.surface,
						slash.surface === 'status'
							? ctxRef.current.tui?.statusLineItems
							: ctxRef.current.tui?.terminalTitleItems,
					),
				})
				return
			case 'hooks': {
				const host = hooksHostRef.current
				// A command the model ran prints; so does a launch with no config to list from.
				if (!host || commandCaptureRef.current !== null || !initialCtx.configOptions) {
					pushMessage('system', slash.content)
					return
				}
				const generation = conversationGenRef.current
				const view = slashCtx.hooksView?.() ?? {}
				const live = view.pluginEntries ?? []
				void host.read().then(
					(report) => {
						if (generation !== conversationGenRef.current) return
						if (report.hooks.length === 0 && live.length === 0) pushMessage('system', slash.content)
						else if (!choicePickerRef.current && !textPromptRef.current)
							openHooksList(host, report, {
								notes: hookNoteLines(view, report.servers ?? []),
								live,
							})
					},
					() => {
						if (generation === conversationGenRef.current) pushMessage('system', slash.content)
					},
				)
				return
			}
			case 'warnings':
				setChoicePicker({
					kind: 'warnings',
					title: 'Warnings',
					values: [],
					options: [],
					view: openWarnings(sessionWarningsRef.current),
				})
				return
			case 'presets': {
				const kept = keybindingDraftRef.current
				chooserDraftRef.current = kept
				if (presetHostRef.current && openPresets(presetHostRef.current)) return
				chooserDraftRef.current = null
				if (kept) {
					composerDraftTokenRef.current += 1
					setComposerDraft({ token: composerDraftTokenRef.current, ...kept })
				}
				return
			}
			case 'keybindings': {
				if (keymapHostRef.current) openKeymap(keymapHostRef.current)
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
						(error) => pushSystem('error', explainFailure(error, 'Could not stop the command.')),
					)
					return
				}
				pushMessage('system', stopped ? 'Asked it to stop.' : 'That is not running here any more.')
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
					pushMessage('system', 'This conversation is not an Overview yet. /overview makes it one.')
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
							currentPermissionMode: modeReader(),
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
				configParentRef.current = undefined
				setConfigNotice(undefined)
				configHostRef.current?.draw(CONFIG_START)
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
															description: 'Stop automatic continuation after the current reply.',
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
					resetTranscript({ closeSidePane: true })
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
					pushMessage('system', 'Cannot archive this conversation because it is not being saved.')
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
			case 'background':
				runBackground()
				return
			case 'repick':
				if (
					state !== 'idle' ||
					pendingModelSwitchRef.current ||
					abortRef.current !== null ||
					hasUnsettledTurn() ||
					(roundQueueRef.current.items().length > 0 && roundQueueRef.current.pause() === null) ||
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
			case 'permission-rules': {
				const host = panelHostRef.current
				if (!host) return
				openRules(host, {
					cwd: ctx.cwd,
					trusted: () => isTrusted(ctx.cwd),
					remembered: () => permissionsForAllows(session?.rememberedAllows?.() ?? []),
					forget: (rule) => session?.forgetRememberedAllow?.(rule) === true,
					...(session?.reloadPermissionRules ? { reload: session.reloadPermissionRules } : {}),
				})
				return
			}
			case 'permission-dirs': {
				const host = panelHostRef.current
				const dirs = session?.directories
				// A command the model ran prints; so does a session with nothing to remove from.
				if (!host || !dirs?.remove || commandCaptureRef.current !== null) {
					pushMessage('system', dispatch.trim(), false, '›', undefined, tokenColor('accent.user'))
					pushMessage('system', slash.content, false, '⎿')
					return
				}
				openFolders(host, {
					cwd: ctx.cwd,
					added: () => dirs.list(),
					remove: (folder) => removeAddedFolder(folder),
				})
				return
			}
			case 'denied-calls': {
				const blocks = session?.autoMode?.recentBlocks?.() ?? []
				setSelectedChoice(0)
				setChoicePicker({
					kind: 'denied-calls',
					title: 'Refused by auto mode',
					subtitle: 'Pick a call to approve one retry of it.',
					values: blocks,
					options: blocks.map((block) => ({
						label: `${block.tool}: ${block.summary}`,
						// The picked row shows all of it under itself, wrapped.
						description: `${block.detail} · ${block.reason}`,
					})),
				})
				return
			}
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
						session?.hasProvider
							? effortUnknown(session)
							: 'No model is connected yet — pick a provider with /model first.',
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
					!palDefinitionRef.current,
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
						let head: ReturnType<typeof memoryHeadRows> | undefined
						try {
							if (!palDefinitionRef.current) head = memoryHeadRows(ctx.cwd, settingsProfile())
						} catch (error) {
							pushSystem('error', explainFailure(error, 'The settings could not be read.'))
						}
						// With nothing stored and no files to open, the report is all there is to show.
						if (items.length === 0 && !head) {
							void memoryReport(owner, ctx.cwd).then((report) =>
								pushMemoryReport(report, pushMessage, pushSystem),
							)
							return
						}
						setSelectedChoice(0)
						setChoicePicker(memoryListPicker(owner, items, head))
					},
					(err: unknown) => pushSystem('error', explainFailure(err, 'Memory could not be listed.')),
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
				offerConnectors({ name: slash.name })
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
			case 'cd':
				moves.changeFolder(slash.path)
				return
			case 'pwd':
				pushMessage('system', `Working in ${ctxRef.current.cwd}`)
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
					pushMessage('system', 'Usage: /worktree [list|create [name]|fork [name]|resume <name>]')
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
								: { onNotice: notice }),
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
									: [
											`Created ${created.branch}. Open it in a new terminal: ${worktreeOpenHint(created.path)}`,
											uncommittedSentence(created),
										]
											.filter(Boolean)
											.join('\n'),
							)
						} else if (verb === 'fork') {
							const scope = await materializeConversation()
							if (!scope) throw new Error('Conversation history is unavailable in this folder.')
							await persistenceTailRef.current
							const forked = await manager.fork(scope.sessionId, label)
							notice(
								[
									`Forked ${forked.copied} messages into ${displayConversationTitle(forked.title)}. Open the new checkout in a new terminal: ${worktreeOpenHint(forked.path, forked.conversationId)}`,
									uncommittedSentence(forked),
								]
									.filter(Boolean)
									.join('\n'),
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
				// The approval is for the conversation it was asked in, also if the screen moves on.
				const owner = String(scopeRef.current?.sessionId)
				let remember = false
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
								question: `Let the file tools read and write ${absolute}?`,
								header: 'Outside the working directory',
								options: [
									{
										id: 'yes',
										label: 'Yes, add it',
										description:
											'For this conversation. File tools reach it without asking again; a sandboxed reply binds it read-write.',
									},
									{
										id: 'remember',
										label: 'Yes, and remember for this project',
										description: `Saved in ${LOCAL_SETTINGS_FILE}, so later conversations here have it too.`,
									},
									{ id: 'no', label: 'No', description: 'Leave it out' },
								],
								multiSelect: false,
								allowFreeText: false,
							}).then((answer) => {
								if (answer.kind !== 'answer') return false
								remember = answer.selectedOptionIds.includes('remember')
								return remember || answer.selectedOptionIds.includes('yes')
							})
						},
					})
					.then((result) => {
						// Taken away again while a hook about the addition ran: nothing is saved.
						if (result.added && !dirs.list().includes(result.path)) return
						if (result.added) {
							terminalFoldersRef.current.add(result.path)
							removedFoldersRef.current.delete(result.path)
						}
						// The project keeps it, whichever conversation is on screen by now.
						let inProject = false
						if (result.added && remember) {
							const saved = rememberFolder(ctx.cwd, result.path, isTrusted(ctx.cwd))
							pushMessage('system', saved.message)
							if (saved.ok) applySettingLive('additionalDirectories')
							inProject = saved.ok
						}
						if (result.added && owner !== String(scopeRef.current?.sessionId)) {
							dirs.remove?.(result.path)
							const dir = shellRecordDir(owner as SessionId)
							// The project's list alone holds a remembered one, so taking it away there holds.
							if (dir && !inProject) saveFolders(dir, [result.path])
							return
						}
						if (result.added && !inProject) {
							if (conversationFoldersRef.current.id !== owner)
								conversationFoldersRef.current = { id: owner, folders: [], added: [] }
							conversationFoldersRef.current.folders.push(result.path)
							saveAddedFolders()
						}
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
						if (conversationGenRef.current !== generation || appLifetime.signal.aborted || !outcome)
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
				if (slash.statusLineSetup) statusLineSetupRef.current = true
				// Hooks that hear of the command come first, then the skill's own hooks,
				// then the shell commands its text holds, so a hook that blocks the
				// expansion leaves no side effect and the skill's own guards cover its own
				// commands. The line is then submitted again with their results in place;
				// that second pass finds them in `expansionAnsweredRef` and
				// `shellExpandedSlot`. A command that fails, or is refused, is said and
				// nothing is sent.
				const again = () => handleSubmitRef.current?.(value, attachments, mode, meta)
				if (offerConnectors({ line: dispatch }, again)) return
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
				const scheduleSettled = scheduleRef.current?.handleSlash(slash.name, slash.args, slash.text)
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
						const outcome = await registry.dispatch(`/${slash.name} ${slash.args.join(' ')}`.trim())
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
				const { comment, fix, ...options } = slash.options ?? {}
				// Words pasted into the line turn nothing on: a flag is the person's to type.
				const untyped =
					meta.source === 'composer'
						? [...(meta.notTyped ?? []), ...(meta.pasted ?? [])]
						: queuedUntypedRef.current
				const typed = typedReviewFlags(value, untyped)
				// Words of the person's own may ask for a change or a post; a model's or a paste may not.
				const instructed = !modelCommandRef.current && untyped.length === 0
				// Posting is for the person to ask for: a review the model started reports only.
				reviewOptionsRef.current = {
					...options,
					...(fix && typed.fix ? { fix } : {}),
					...(comment && typed.comment && !modelCommandRef.current ? { comment } : {}),
				}
				if (slash.instructions) {
					// The words go first as written; how a review is done goes with them.
					const held = attachments?.length ? { attachments: [...attachments] } : {}
					sendReviewWhenReady(
						withReviewMethod(
							ctx.cwd,
							slash.instructions,
							{ kind: 'uncommitted' },
							{ ...reviewAsk(), instructed },
						),
						held,
					)
					return
				}
				const values: readonly ReviewPreset[] = ['base-branch', 'uncommitted', 'commit', 'custom']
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
				/** The session's repositories, when `/diff` has more to name than the working folder. */
				let repositories: readonly { readonly root: string; readonly name: string }[] = []
				const mayRead = (path: string) => readRefusal(path, ctxRef.current.rules)
				const load = async (from: DiffSource, signal?: AbortSignal) => {
					if (from !== 'turn') {
						const { workspaceDiff } = await import('./workspace-diff.js')
						const at = from === 'tree' ? -1 : Number(from.slice('repo:'.length))
						return workspaceDiff(repositories[at]?.root ?? ctxRef.current.cwd, {
							mayRead,
							...(signal ? { signal } : {}),
						})
					}
					const { readLatestTurnId, turnChanges } = await import('./turn-changes.js')
					return turnChanges(
						(previousSessionRef.current ?? session)?.checkpoints,
						async () => {
							const sessions = sessionsRef.current
							const id = scopeRef.current?.sessionId
							if (!sessions || !id || !conversationMaterializedRef.current) return undefined
							return readLatestTurnId(conversationLogPath(sessions, id), id)
						},
						signal,
						(path) => mayRead(resolve(ctxRef.current.cwd, path)),
					)
				}
				// A command the model ran prints; the person's opens the pane or the screen.
				const printed = commandCaptureRef.current !== null
				/** Finds what there is to show, and reads the first of it. */
				const open = async (signal?: AbortSignal) => {
					let initial: DiffSource = source
					let set: ChangeSet | undefined
					/** All repositories as one list, for the answer that is printed. */
					let whole: ChangeSet | undefined
					const { mergeRepositoryChanges, sessionRepositories, workspaceDiff } = await import(
						'./workspace-diff.js'
					)
					// The model's `/diff` reads the working folder's repository and no other.
					const found = printed
						? []
						: await sessionRepositories(
								ctxRef.current.cwd,
								session?.directories?.list() ?? ctxRef.current.additionalDirectories ?? [],
							)
					// The one repository that holds the working folder is what `/diff` always showed.
					if (found.length > 1 || (found[0] && !found[0].holdsWorkingFolder)) repositories = found
					if (source === 'tree' && repositories.length > 0) {
						// The files alone say which have changes; their lines are read for the one shown.
						const listed: { name: string; set: ChangeSet }[] = []
						for (const { root, name } of found) {
							listed.push({
								name,
								set: await workspaceDiff(root, { bodies: false, ...(signal ? { signal } : {}) }),
							})
						}
						const readable = listed.findIndex(
							({ set }) => set.kind !== 'unavailable' && set.files.length > 0,
						)
						const changed =
							readable >= 0
								? readable
								: listed.findIndex(
										({ set }) =>
											set.kind === 'unavailable' || set.files.length + set.problems.length > 0,
									)
						whole = mergeRepositoryChanges(listed)
						initial = `repo:${Math.max(0, changed)}`
						if (changed < 0) set = whole
					}
					set ??= await load(initial, signal)
					return {
						source: initial,
						set,
						...(whole ? { whole } : {}),
						...(repositories.length > 0 ? { repositories } : {}),
					}
				}
				// Beside the full-screen conversation where the terminal is wide enough; asked for again,
				// it goes.
				if (!printed && sidePane.showChanges({ open, load }, source === 'tree')) return
				const generation = conversationGenRef.current
				// Not awaited by the key press: a git invocation is not something to block it on.
				const shown = (async () => {
					const { source: initial, set, whole, repositories: named } = await open()
					if (generation !== conversationGenRef.current) return
					const { hasSomethingToRead, renderChanges } = await import('./workspace-diff.js')
					// Nothing to scroll, so one line says it; a pending question keeps the screen.
					if (!printed && hasSomethingToRead(set)) {
						const { DiffScreen: Screen } = await import('./DiffScreen.js')
						if (generation !== conversationGenRef.current) return
						setDiffScreen({
							source: initial,
							set,
							load,
							Screen,
							...(named ? { repositories: named } : {}),
						})
						return
					}
					const { summary, detail, diff } = renderChanges(whole ?? set)
					// Said here alone: the screen and the pane have a tab for it.
					const other =
						initial === 'turn' && !hasSomethingToRead(set) ? ' /diff shows the working tree.' : ''
					// Through the one row writer, so a long diff is numbered and Ctrl+O opens it.
					pushMessage(
						'system',
						summary + other,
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
						// Fullscreen trims to the kept turns where they are the end of the
						// conversation. A model service's own compaction keeps the person's
						// messages from all of it, so every row stays.
						const trim = fullscreenOn && !compactedByService(result.summary)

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
						if (trim) resetTranscript()
						setMessages((prev) => {
							const kept = trim ? keepRecentRows(prev, keptTurns) : prev
							const summaryRow: TranscriptMessage = {
								id: `compact-${Date.now()}`,
								role: 'system',
								content: [
									resultLine,
									trim ? '' : COMPACT_ABOVE_TEXT,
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
				// A command the model ran still asks: the clipboard is the person's.
				const byModel = commandCaptureRef.current !== null || modelCommandRef.current
				if (ctxRef.current.tui?.copyFullResponse === true && !byModel) {
					copyFromReply(
						{ kind: 'whole', label: 'Whole response', text: target.text },
						target.provenance,
					)
					return
				}
				setSelectedCopy(0)
				setCopyPicker({
					targets: byModel ? copyTargetsForResponse(target.text) : copyPickerRows(target.text),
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
							pushMessage(
								'system',
								cli.describeSetting(slash.key, settingsReadOptions(ctx.cwd, settingsProfile())),
							)
						} catch (error) {
							pushMessage('system', (error as Error).message)
						}
						return
					}
					const plan = cli.planSettingChange(
						slash.key,
						slash.clear ? undefined : slash.text,
						settingsReadOptions(ctx.cwd, settingsProfile()),
					)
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
								...(slash.clear === true || slash.text === undefined ? {} : { text: slash.text }),
							},
						})
						return
					}
					try {
						pushCommandResult(dispatch.trim(), plan.applyForScreen(appliesAtOnce(slash.key)))
						applySettingLive(slash.key)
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
						session?.autoCompactReading
							? () => {
									// The size chosen, or the default for the window last reported or known.
									const now = session.autoCompactReading?.({
										modelWindow: reportedUsage?.context?.windowTokens,
									})
									return (
										now?.sizeTokens ?? (now?.windowTokens === undefined ? 'unknown' : undefined)
									)
								}
							: session?.autoCompactSize,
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
	// A message in the running turn closes what it asks (`message-closes-ask.ts`), so while
	// a card waits, behind the box or on screen, Enter queues as Tab does. Send-now stops
	// that turn itself and goes its own way.
	const cardWaits =
		!(meta.source === 'composer' && meta.sendNow) &&
		(cardGate.holding ||
			permissionResolveRef.current !== null ||
			questionDialogRef.current !== null ||
			planPromptRef.current !== null)
	// With nothing waiting there is no order to keep.
	const delivery = cardWaits && roundQueueRef.current.items().length > 0 ? ('queue' as const) : mode
	const wasHeldByInterrupt = roundQueueRef.current.pause()?.source === 'operator-interrupt'
	if (delivery === 'submit') advanceQueueContinuation()
	const prompt: HumanQueuedPrompt = {
		kind: 'human',
		text: outgoing,
		...((meta.source === 'composer' || meta.source === 'launch-message') && !skillFlow
			? { recallable: true as const }
			: {}),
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
	if (mode === 'submit' && !skillFlow && !cardWaits) {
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
					message:
						expanded.inlined && expanded.attached.length === 0
							? {
									// What was said about things named with `@` is not the person's words.
									...createUserMessage(outgoing, prompt.attachments),
									commandText: expanded.inlined,
								}
							: createUserMessage(expanded.sendText, prompt.attachments),
					attachedFiles: expanded.attached.length,
					queuedBefore: [...roundQueueRef.current.items()],
				})
			) {
				bindSteeredTriggers(armedTriggers)
				for (const note of expanded.notes ?? []) {
					pushSystem('warning', note)
					raiseWarningRef.current('Attachments', note)
				}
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
	if (delivery === 'submit' && wasHeldByInterrupt)
		replaceQueued([prompt, ...roundQueueRef.current.items()])
	else enqueueQueued(prompt)
}

/** What App hands over, by the names it has there. */
type ConnectCommandScreensScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'setCtx'
	| 'ctxRef'
	| 'session'
	| 'chooserDraftRef'
	| 'userCommands'
	| 'enqueueQueued'
	| 'choicePickerRef'
	| 'commandPickerSubmitRef'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'textPromptTokenRef'
	| 'presetHostRef'
	| 'panelHostRef'
	| 'configHostRef'
	| 'configParentRef'
	| 'configReturnRef'
	| 'memoryHostRef'
	| 'panelQuestionRef'
	| 'keymapHostRef'
	| 'hooksHostRef'
	| 'setTextPrompt'
	| 'commandHostRef'
	| 'commandCaptureRef'
	| 'commandRefusalRef'
	| 'hostCommandSettledRef'
	| 'appLifetime'
	| 'scopeRef'
	| 'requestExternalEditor'
	| 'pushMessage'
	| 'pushSystem'
	| 'keybindingsRef'
	| 'settingsProfile'
	| 'notificationTest'
	| 'applySettingLive'
	| 'hostCommands'
	| 'slashCtx'
	| 'openKeybindingsInSession'
	| 'handleSubmitRef'
	| 'handleSubmit'
>

export function connectCommandScreens(app: ConnectCommandScreensScope) {
	const { initialCtx, setCtx, ctxRef, session, chooserDraftRef, userCommands } = app
	const { enqueueQueued, choicePickerRef, commandPickerSubmitRef, setSelectedChoice } = app
	const { setChoicePicker, textPromptTokenRef, presetHostRef, panelHostRef, configHostRef } = app
	const { configParentRef, configReturnRef, memoryHostRef, panelQuestionRef, keymapHostRef } = app
	const { hooksHostRef, setTextPrompt, commandHostRef, commandCaptureRef } = app
	const { commandRefusalRef, hostCommandSettledRef, appLifetime, scopeRef } = app
	const { requestExternalEditor, pushMessage, pushSystem, keybindingsRef, settingsProfile } = app
	const { notificationTest, applySettingLive, hostCommands, slashCtx } = app
	const { openKeybindingsInSession, handleSubmitRef, handleSubmit } = app

	memoryHostRef.current = {
		toggle: (key, owner, items, row) => {
			const cwd = ctxRef.current.cwd
			try {
				const now = memorySwitch(key, cwd, settingsProfile())
				// The row already says what decides it.
				if (now.note !== undefined) return
				const plan = planSettingChange(
					key,
					now.on ? 'off' : 'on',
					settingsReadOptions(cwd, settingsProfile()),
				)
				if (!plan.ok) {
					pushMessage('system', plan.error)
					return
				}
				pushMessage('system', plan.apply())
				applySettingLive(key)
				// The screen stays, with the switch as it is now.
				setSelectedChoice(row)
				setChoicePicker(memoryListPicker(owner, items, memoryHeadRows(cwd, settingsProfile())))
			} catch (error) {
				pushSystem('error', explainFailure(error, 'The setting was not changed.'))
			}
		},
		edit: (path) => {
			void (async () => {
				let made = false
				try {
					made = await ensureMemoryFile(path)
					await requestExternalEditor('', 'Enter', path)
					pushMessage('system', `Opened ${homePath(path)} in your editor.`)
				} catch (error) {
					if (made) await dropUnusedFile(path).catch(() => {})
					pushSystem(
						'error',
						error instanceof ExternalEditorError
							? `Cannot open your editor: ${error.message}.`
							: explainFailure(error, 'The file could not be opened.'),
					)
				}
			})()
		},
	}
	panelHostRef.current = {
		say: (text) => {
			pushMessage('system', text)
		},
		show: (panel, selected = 0) => {
			if (!panel) {
				setChoicePicker(null)
				return
			}
			setSelectedChoice(selected)
			setChoicePicker({
				kind: 'panel',
				title: panel.title,
				...(panel.notice ? { notice: panel.notice } : {}),
				values: panel.values,
				options: panel.options,
				panel,
			})
		},
		ask: (question) => {
			panelQuestionRef.current = question
			textPromptTokenRef.current += 1
			setChoicePicker(null)
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'panel-value',
				title: question.title,
				placeholder: question.placeholder,
				// An empty answer is one: the flow reads it as "leave it" or "the default".
				emptyNotice: '',
				initialValue: question.initial ?? '',
				allowEmpty: true,
				sessionId: scopeRef.current?.sessionId as SessionId,
			})
		},
	}
	configHostRef.current = {
		...panelHostRef.current,
		cwd: () => ctxRef.current.cwd,
		draw: (screen) => {
			setChoicePicker(
				screen
					? {
							kind: 'config-screen',
							title: 'Configuration',
							values: [],
							options: [],
							screen,
							...(configParentRef.current ? { back: configParentRef.current } : {}),
						}
					: null,
			)
		},
		applied: applySettingLive,
		testNotification: notificationTest.start,
		profile: settingsProfile,
		command: (command, back) => {
			commandPickerSubmitRef.current(`/${command}`)
			configReturnRef.current = back ? { screen: back, seen: false } : null
		},
	}
	hooksHostRef.current = {
		say: (text) => {
			pushMessage('system', text)
		},
		show: (list) => {
			setChoicePicker(
				list ? { kind: 'hooks-list', title: 'Hooks', values: [], options: [], list } : null,
			)
		},
		read: async () => {
			const { describeFolderHooks } = await import('../config/hooks-report.js')
			const profile = ctxRef.current.configDebug?.selectedProfile?.name
			return describeFolderHooks({
				...initialCtx.configOptions,
				cwd: ctxRef.current.cwd,
				...(profile ? { profile } : {}),
			})
		},
		answer: (answer, entry) =>
			answerFolderEntries({ ...initialCtx.configOptions, cwd: ctxRef.current.cwd }, answer, [
				entry,
			]),
		waiting: () => {
			const profile = ctxRef.current.configDebug?.selectedProfile?.name
			return readFolderEntries({
				...initialCtx.configOptions,
				cwd: ctxRef.current.cwd,
				...(profile ? { profile } : {}),
			})
		},
		apply: (key, off) => {
			const profile = ctxRef.current.configDebug?.selectedProfile?.name
			try {
				const loaded = loadConfigWithProvenance({
					...initialCtx.configOptions,
					cwd: ctxRef.current.cwd,
					...(profile ? { profile } : {}),
				})
				// A session built later (another model) starts from the same hooks.
				const { hooks: _was, ...options } = ctxRef.current.sessionOptions ?? {}
				const next = {
					...ctxRef.current,
					sessionOptions: {
						...options,
						...(loaded.config.hooks ? { hooks: loaded.config.hooks } : {}),
					},
				}
				ctxRef.current = next
				setCtx(next)
				if (session?.applyHook?.(key, off, loaded.config.hooks) === false)
					pushMessage('system', 'The hook runs from the next time Namzu starts.')
			} catch (error) {
				pushSystem(
					'error',
					explainFailure(error, 'The hooks could not be read again; restart to apply.'),
				)
			}
		},
	}
	keymapHostRef.current = {
		say: (text) => {
			pushMessage('system', text)
		},
		show: (next, selected = 0) => {
			setSelectedChoice(selected)
			setChoicePicker(next)
		},
		openFile: () => void openKeybindingsInSession(),
		reload: () => keybindingsRef.current?.reload(),
	}
	presetHostRef.current = {
		say: (text) => {
			pushMessage('system', text)
		},
		show: (next, selected = 0) => {
			const from = choicePickerRef.current
			setSelectedChoice(selected)
			// Esc on a confirmation goes back to the slots it was chosen from.
			setChoicePicker(
				next?.kind === 'preset-confirm' && from?.kind === 'preset-slot'
					? { ...next, back: from }
					: next,
			)
		},
		edit: ({ slot, label, title, initialValue }) => {
			textPromptTokenRef.current += 1
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'preset',
				title,
				placeholder: 'Write a prompt or slash command',
				emptyNotice: 'Preset input cannot be empty.',
				initialValue,
				sessionId: scopeRef.current?.sessionId ?? ('' as SessionId),
				preset: {
					...(slot !== undefined ? { slot } : {}),
					...(label !== undefined ? { label } : {}),
				},
			})
		},
		draft: () => chooserDraftRef.current ?? undefined,
		send: (input) => {
			const kept = chooserDraftRef.current
			// A command is what typing it would be, with the draft held for a chooser it opens.
			if (input.trimStart().startsWith('/'))
				handleSubmit(input.trim(), undefined, 'submit', {
					source: 'keybinding',
					...(kept ? { draft: kept } : {}),
				})
			else
				handleSubmit(input, undefined, 'submit', {
					source: 'composer',
					triggers: [],
					onlyTriggers: false,
					// Kept text is not typed here, so an `@` in it names nothing outside the folder.
					notTyped: [{ start: 0, end: input.length }],
				})
		},
	}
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
				enqueueQueued({ kind: 'human', text: line, command: true, byModel: true })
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
}
