/** Sessions and conversations: starting one, showing a saved one, switching to another and beginning anew. */

import { homedir } from 'node:os'
import { relative } from 'node:path'
import {
	type SessionId,
	type TurnId,
	asSessionId,
	generateSessionId,
	parseAccountId,
} from '@namzu/sdk'

import { ConfigLoadError } from '../config/load.js'
import {
	HOSTS,
	capabilityOptionsFromConfig,
	hypermodeRefusal,
	toolOptionsFromConfig,
	waitOptionsFromHost,
} from '../config/session-options.js'
import {
	accountForProvider,
	accountOfPreferences,
	bindAccount,
	conversationAccount,
	isDefaultAccountId,
} from '../integrations/accounts/binding.js'
import { openCliAccounts } from '../integrations/accounts/open.js'
import type { PullRequestFilter } from '../integrations/github/pull-request.js'
import { noteLimitsSignIn } from '../integrations/limits/sources.js'
import { agentNotificationEnabled } from '../integrations/notifications/terminal.js'
import { findDetected } from '../integrations/providers/discover.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
	type SubscriptionProviderId,
	automaticChoice,
	automaticKind,
	describeAutomaticChoice,
	primaryProvider,
	readPreferences,
	signedInSubscriptionProviders,
} from '../integrations/providers/index.js'
import { effortUnknownText } from '../integrations/providers/session-effort.js'
import { buildReportFindingsTool } from '../integrations/review/findings-tool.js'
import { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import {
	displayConversationTitle,
	displayTitleFor,
} from '../integrations/sessions/display-title.js'
import { journalOf } from '../integrations/sessions/journal-trail.js'
import {
	type CliSessions,
	type RecentConversation,
	discardConversation,
	listOtherFolders,
	listRecent,
	loadConversation,
	loadResumableConversation,
	openSessions,
	readConversationRecords,
	requireWritableConversation,
	startConversation,
	titleOf,
} from '../integrations/sessions/store.js'
import { refuseConversationWithCheckout } from '../integrations/worktrees/conversation-checkout.js'
import { keptProgram } from '../keep/program.js'
import { claimPalConversation, listPalConversations } from '../pals/conversations.js'
import {
	tuiPalDefinition,
	tuiPalEnvironment,
	tuiPalOwner,
	tuiPalPreferences,
} from '../pals/tui-session.js'
import { defaultStartMode } from '../permissions/launch.js'
import { type PermissionMode, permissionModeLabel } from '../permissions/mode.js'
import type { PlanApprovalRequest } from '../plan/approval.js'
import {
	leavePlanHandoverNote,
	preparePlanHandover,
	readPlanHandoverNotes,
} from '../plan/handover.js'
import { TERMINAL_CONNECTION_WAIT } from '../provider-retry.js'
import { resolveProgressNudge } from '../reminders/progress-nudge.js'
import { startupNow, startupSpan } from '../startup-record.js'
import { withMcpSkillCommands } from '../user-commands/mcp-skill-commands.js'
import { discoverUserCommands } from '../user-commands/store.js'
import { type SessionScope, createAgentSession, probeAgentSession } from './agent.js'
import {
	AUTO_MODE_DEFAULT_LEFT_NOTICE,
	AUTO_MODE_DEFAULT_RESUMED_NOTICE,
	reasoningEffortPicker,
} from './app-pickers.js'
import type { AppScope } from './app-scope.js'
import {
	ACCOUNT_REMOVED_NOTICE,
	EFFORT_CHOOSER_PATIENCE_MS,
	STARTUP_STOP_GLYPH,
	currentToolServers,
	hasBorrowedSignIn,
	modelOf,
	savePrimaryAsDefault,
} from './app-words.js'
import { attachmentDirOf } from './attachment-rows.js'
import type { ComputerRunState } from './computer-run-row.js'
import { runIsForeground } from './computer-use-decision-offer.js'
import {
	cleanupOnStart,
	loadEarlierPrompts,
	touchOpenedConversation,
} from './cross-session-history.js'
import { fastAfterModelChange, launchFastOutcome } from './fast-mode.js'
import { goesToRunning, runningElsewhere } from './kept-session.js'
import { launchPreferences } from './launch-settings.js'
import { waitsOutLimits } from './limit-wait.js'
import { describeBorrowedAgain } from './login-prompt.js'
import { countedMonitorRow } from './monitor-event-rows.js'
import { overviewProjectOf } from './overview-command.js'
import { productName } from './person-terms.js'
import { frequentlyModifiedFile } from './placeholder-examples.js'
import { StartupRefusal, explainFailure, isMachineError } from './plain-failure.js'
import {
	firstTypedPrompt,
	latestAssistantOutput,
	projectConversation,
	promptHistoryFromConversation,
} from './project-conversation.js'
import { requireSessionOptions } from './require-session-options.js'
import { trailFromRecords } from './restored-rows.js'
import { noResumeText } from './resume-empty.js'
import { filterConversations, onlyLinkedToPullRequest } from './resume-picker-state.js'
import { modelPickedLine } from './scope-choice.js'
import { hostCommandNames } from './slashCommands.js'
import { systemRowStyle } from './system-rows.js'
import { toolServerRows } from './tool-server-rows.js'
import { workingFolderNotice } from './working-folder-notice.js'

/**
 * Opening a conversation on the default screen prints all of it into the scrollback, which takes a
 * moment for a long one. Past this many rows its end is drawn first and the print follows.
 */
const HISTORY_AFTER_END_ROWS = 100

/** Long enough for the frame with the end to be on the terminal (`paint/live-paint.ts`). */
const HISTORY_AFTER_END_MS = 150

/** What App hands over, by the names it has there. */
type EnsureSessionsScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'initialConversationIdRef'
	| 'folderNoticeRef'
	| 'palDefinitionRef'
	| 'setHistory'
	| 'setEarlierPrompts'
	| 'appStartedAtRef'
	| 'crossSessionStartedRef'
	| 'restoreShellRecords'
	| 'resumeAccountRef'
	| 'accountFellBackNoticeRef'
	| 'nextId'
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryPollRef'
	| 'conversationMaterializedRef'
	| 'restoreWaitingMessages'
	| 'pendingGoalResumeRef'
	| 'pendingScheduledResumeRef'
	| 'pushMessage'
	| 'pushSystemLatestRef'
	| 'showTurnDurationRef'
	| 'restoreSavedPermissionsRef'
	| 'offerUnfinishedReply'
>

// Open the SDK session store and select the durable conversation once.
// This is an admission gate for every startup, not optional persistence: a
// corrupt or split estate must not silently widen into cwd-local state and
// let the model run against a different history than the operator selected.
export async function ensureSessionsIn(app: EnsureSessionsScope): Promise<SessionScope> {
	const { ctxRef, lastCompletedOutputRef, setMessages, modelHistoryRef } = app
	const { initialConversationIdRef, folderNoticeRef, palDefinitionRef, setHistory } = app
	const { setEarlierPrompts, appStartedAtRef, crossSessionStartedRef, restoreShellRecords } = app
	const { resumeAccountRef, accountFellBackNoticeRef, nextId, sessionsRef, scopeRef } = app
	const { sourceDeliveryPollRef, conversationMaterializedRef, restoreWaitingMessages } = app
	const { pendingGoalResumeRef, pendingScheduledResumeRef, pushMessage } = app
	const { pushSystemLatestRef, showTurnDurationRef, restoreSavedPermissionsRef } = app
	const { offerUnfinishedReply } = app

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
		refuseConversationWithCheckout(sessions, requestedConversationId as SessionId)
		const restored = await loadResumableConversation(sessions, requestedConversationId)
		sessionId = asSessionId(requestedConversationId)
		modelHistoryRef.current = restored
		restoreSavedPermissionsRef.current(restored, requestedConversationId, sessions)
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
							content: restoredWaiting.line,
							glyph: systemRowStyle('notice').glyph,
							glyphColor: systemRowStyle('notice').color,
						},
					]
				: []),
		])
		if (folderNoticeRef.current) {
			pushMessage('system', folderNoticeRef.current)
			folderNoticeRef.current = undefined
		}
		await offerUnfinishedReply(sessions, sessionId, journalOf(restored), restoredWaiting?.toBox)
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
		if (folderNoticeRef.current) {
			pushMessage('system', folderNoticeRef.current)
			folderNoticeRef.current = undefined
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
}

/** What App hands over, by the names it has there. */
type MaterializeConversationScope = Pick<
	AppScope,
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryPollRef'
	| 'conversationMaterializedRef'
	| 'materializationRef'
	| 'conversationMutationRef'
	| 'saveAddedFolders'
	| 'moveAddedFolders'
	| 'ensureSessions'
>

/** Publish the provisional conversation exactly once, at first durable use. */
export async function materializeConversationIn(
	app: MaterializeConversationScope,
): Promise<SessionScope | undefined> {
	const { sessionsRef, scopeRef, sourceDeliveryPollRef, conversationMaterializedRef } = app
	const { materializationRef, conversationMutationRef, saveAddedFolders, moveAddedFolders } = app
	const { ensureSessions } = app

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
			if (written !== scope.sessionId) {
				moveAddedFolders(scope.sessionId, written)
				scope.sessionId = written
			}
			conversationMaterializedRef.current = true
			saveAddedFolders()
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
}

/** What App hands over, by the names it has there. */
type HydrateSessionScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'examplePrompts'
	| 'ctx'
	| 'ctxRef'
	| 'overviewRef'
	| 'palDefinitionRef'
	| 'palRouteSessionRef'
	| 'palDefaultPreferencesRef'
	| 'learnedQueueRef'
	| 'flushLearnedRef'
	| 'setPhase'
	| 'setSession'
	| 'setTranscriptOwned'
	| 'setCurrentProvider'
	| 'savedPrefsRef'
	| 'autoActiveRef'
	| 'setAutoActive'
	| 'launchEffortPendingRef'
	| 'savedEffortPendingRef'
	| 'setPermissionModeState'
	| 'permissionModeRef'
	| 'showAutoDefaultNoticeRef'
	| 'permissionModeSourceRef'
	| 'reasoningEffortRef'
	| 'reasoningEffortChangesRef'
	| 'setReasoningEffort'
	| 'heldEffortRef'
	| 'hypermodeRef'
	| 'fastModeRef'
	| 'launchFastPendingRef'
	| 'setFastMode'
	| 'setUserCommands'
	| 'setMentionCandidates'
	| 'setExampleFile'
	| 'roundQueueRef'
	| 'advanceQueueContinuation'
	| 'setComputerRun'
	| 'setComputerPause'
	| 'computerSignalRef'
	| 'setSelectedChoice'
	| 'resumeSwitchingRef'
	| 'setChoicePicker'
	| 'raiseWarning'
	| 'conversationPickRef'
	| 'effortDefaultHeldRef'
	| 'memorySwitchesRef'
	| 'decisionOfferPendingRef'
	| 'cuOfferPendingRef'
	| 'cuOfferMadeRef'
	| 'sessionAccountRef'
	| 'accountReasonRef'
	| 'resumeAccountRef'
	| 'accountFellBackNoticeRef'
	| 'commandHostBridge'
	| 'appLifetime'
	| 'mentionRootRef'
	| 'mentionLoadRef'
	| 'loadMentionFiles'
	| 'previousSessionRef'
	| 'setReasoningVersion'
	| 'browserProfileRef'
	| 'learningQuestions'
	| 'sessionsRef'
	| 'scopeRef'
	| 'scheduleLiveRef'
	| 'scheduleRef'
	| 'pushNotificationToolRef'
	| 'saveSkillToolRef'
	| 'peersRef'
	| 'peerTools'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'applyHeldEffort'
	| 'workingFolderNoticeShownRef'
	| 'shownContextCutsRef'
	| 'pushSystem'
	| 'raiseWarningRef'
	| 'restoredModeRef'
	| 'conversationFoldersRef'
	| 'removedFoldersRef'
	| 'addConversationFoldersRef'
	| 'sayRestoredPermissionsRef'
	| 'ensureSessions'
>

export async function hydrateSessionIn(
	app: HydrateSessionScope,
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
		/**
		 * The count of effort changes to measure from: a level changed since is the
		 * person's answer for their next message, so the new model keeps it.
		 */
		readonly keepEffortChangedSince?: number
		/** Chosen before the reply failed: it is no word to go on with what waits. */
		readonly keepQueueHeld?: boolean
		/** The pick was held to this conversation, and the line after says so. */
		readonly sessionOnly?: boolean
	} = {},
) {
	const { initialCtx, examplePrompts, ctx, ctxRef, overviewRef, palDefinitionRef } = app
	const { palRouteSessionRef, palDefaultPreferencesRef, learnedQueueRef, flushLearnedRef } = app
	const { setPhase, setSession, setTranscriptOwned, setCurrentProvider, savedPrefsRef } = app
	const { autoActiveRef, setAutoActive, launchEffortPendingRef, savedEffortPendingRef } = app
	const { setPermissionModeState, permissionModeRef, showAutoDefaultNoticeRef } = app
	const { permissionModeSourceRef, reasoningEffortRef, reasoningEffortChangesRef } = app
	const { setReasoningEffort, heldEffortRef, hypermodeRef, fastModeRef } = app
	const { launchFastPendingRef, setFastMode, setUserCommands, setMentionCandidates } = app
	const { setExampleFile, roundQueueRef, advanceQueueContinuation, setComputerRun } = app
	const { setComputerPause, computerSignalRef, setSelectedChoice, resumeSwitchingRef } = app
	const { setChoicePicker, raiseWarning, conversationPickRef, effortDefaultHeldRef } = app
	const { memorySwitchesRef, decisionOfferPendingRef, cuOfferPendingRef, cuOfferMadeRef } = app
	const { sessionAccountRef, accountReasonRef, resumeAccountRef, accountFellBackNoticeRef } = app
	const { commandHostBridge, appLifetime, mentionRootRef, mentionLoadRef, loadMentionFiles } = app
	const { previousSessionRef, setReasoningVersion, browserProfileRef, learningQuestions } = app
	const { sessionsRef, scopeRef, scheduleLiveRef, scheduleRef, pushNotificationToolRef } = app
	const { saveSkillToolRef, peersRef, peerTools, pushMessage, pushCommandResult } = app
	const { applyHeldEffort, workingFolderNoticeShownRef, shownContextCutsRef, pushSystem } = app
	const { raiseWarningRef, restoredModeRef, conversationFoldersRef, removedFoldersRef } = app
	const { addConversationFoldersRef, sayRestoredPermissionsRef, ensureSessions } = app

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
	const { codeAnalysis: _resolverCodeAnalysis, ...resolvedOptions } = activeCtx.sessionOptions ?? {}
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
		// Python is fetched in the background when this computer has none.
		fetchPython: true,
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
						// What `/review` hands its findings over with.
						buildReportFindingsTool(),
						...peerTools,
						...(scheduleRef.current?.tools() ?? []),
						...(saveSkillToolRef.current ? [saveSkillToolRef.current] : []),
						...(pushNotificationToolRef.current && agentNotificationEnabled(ctx.tui?.notifications)
							? [pushNotificationToolRef.current]
							: []),
					],
					...(activeCtx.structuredOutput ? { structuredOutput: activeCtx.structuredOutput } : {}),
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
							...(activeCtx.imageGeneration ? { imageGeneration: activeCtx.imageGeneration } : {}),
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
					...(activeCtx.agentSettings === false ? {} : { settingsTools: { cwd: activeCtx.cwd } }),
					// Read when a conversation first needs them, so a change on a screen reaches it.
					readMemory: () => ctxRef.current.sessionOptions?.memory ?? ctxRef.current.memory,
					readSavedEffort: () =>
						effortDefaultHeldRef.current ? undefined : ctxRef.current.sessionOptions?.savedEffort,
					memorySwitches: memorySwitchesRef.current,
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
									of: () => (overviewRef.current ? overviewProjectOf(activeCtx.cwd) : undefined),
									mountEverywhere: true,
									threads: { autoContinue: () => waitsOutLimits(ctxRef.current.tui) },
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
	// Before the session is published, so its first turn already reaches them.
	if (conversationFoldersRef.current.folders.length > 0) {
		await addConversationFoldersRef.current(s)
		if (signal?.aborted) {
			void s.close()
			return
		}
	}
	for (const folder of removedFoldersRef.current) s.directories?.remove?.(folder)
	/** A level chosen beside the reply the pick was made in is carried to the new model. */
	const carriesEffort = () =>
		options.keepEffortChangedSince !== undefined &&
		reasoningEffortChangesRef.current !== options.keepEffortChangedSince
	// What waits for the switch goes out with that level, so its levels are known first.
	if (carriesEffort() && s.reasoningEffortLevels === undefined && s.reasoningSettled) {
		await new Promise<void>((resolve) => {
			signal?.addEventListener('abort', () => resolve(), { once: true })
			void s.reasoningSettled?.then(() => resolve())
		})
		if (signal?.aborted) {
			void s.close()
			return
		}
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
		if (persistSelection && !definition) savePrimaryAsDefault(prefs, detectedNow)
	} catch (error) {
		try {
			await s.close()
		} catch {
			// Preserve the admission/save error and the still-active old session.
		}
		throw error
	}
	const previousPalDefinition = palDefinitionRef.current
	// What `s` replaces comes back in the next conversation; any other change stands.
	const picked = conversationPickRef.current
	if (options.sessionOnly && savedPrefsRef.current && !definition) {
		picked.model ??= { prefs: savedPrefsRef.current, auto: autoActiveRef.current }
		picked.effort ??= { was: reasoningEffortRef.current }
	} else if (
		persistSelection ||
		(savedPrefsRef.current && modelOf(savedPrefsRef.current) !== modelOf(prefs))
	)
		picked.model = undefined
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
	// Under a restored mode, the default is what the next conversation goes back to.
	const restoredMode = restoredModeRef.current
	const startSource = restoredMode ? restoredMode.before.source : permissionModeSourceRef.current
	if (startSource === 'default' || startSource === 'auto-default') {
		const autoDefault =
			startSource === 'auto-default' && activeCtx.permissionSource === 'auto-default'
		if (startSource === 'auto-default' && !autoDefault && !restoredMode) {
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
		const before = restoredMode ? mode : permissionModeRef.current
		if (restoredMode) {
			restoredMode.before = { mode, source: autoDefault ? 'auto-default' : 'default' }
		} else {
			permissionModeRef.current = mode
			setPermissionModeState(mode)
		}
		const noticed =
			!restoredMode && mode === 'classify' && autoDefault
				? showAutoDefaultNoticeRef.current()
				: false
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
	// A restored auto needs a check model that answers, known only now.
	if (restoredMode?.unchecked && s.hasProvider) {
		restoredMode.unchecked = false
		if (restoredMode.mode === 'classify' && s.autoMode?.available === false) {
			restoredModeRef.current = null
			permissionModeRef.current = restoredMode.before.mode
			permissionModeSourceRef.current = restoredMode.before.source
			setPermissionModeState(restoredMode.before.mode)
		}
	}
	// A picker-owned provider/model change is one state transition. Clear the
	// old model's effort selection before publishing the replacement session
	// or releasing any paused queue. Failed and superseded candidates returned
	// above, so they leave the current session selection untouched. Hypermode
	// does not depend on effort, so it survives the switch as it is, and the
	// new model starts at its own default effort.
	const carried = carriesEffort() ? reasoningEffortRef.current : undefined
	// A driver may refuse a level for a model that names none.
	const refused = s.reasoningEffortLevels === undefined ? carried : undefined
	if (signal !== undefined && !options.keepEffort && (!carriesEffort() || refused)) {
		setReasoningEffort(undefined)
		effortDefaultHeldRef.current = false
	}
	if (refused)
		pushMessage(
			'system',
			`${refused} is not offered by ${s.modelSummary ?? 'this model'}; using the provider default.`,
		)
	// Re-hydration (a provider switch via /model) builds a second session;
	// without this the first one's tool-server child processes stay alive
	// for the rest of the TUI's life.
	const previousInstructionFiles = previousSessionRef.current?.instructionFiles
	void previousSessionRef.current?.close('replaced')
	previousSessionRef.current = s
	setSession(s)
	// A switch says it itself, under its own "Resumed" line.
	if (!resumeSwitchingRef.current) sayRestoredPermissionsRef.current()
	// Fast mode follows the model: a launch `--fast` is applied once the
	// session exists, and a model change that cannot take it ends it.
	if (launchFastPendingRef.current && s.hasProvider) {
		const fastSource = launchFastPendingRef.current
		launchFastPendingRef.current = undefined
		// Said once, with what it costs: a saved opt-in must not start billing silently.
		const launchTier =
			fastSource === 'flag' && initialCtx.launchSettings?.ultrafast ? 'ultrafast' : 'fast'
		void launchFastOutcome(s, fastSource, launchTier).then((outcome) => {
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
	const openedAt = Date.now()
	let effortSettled = false
	const settleEffort = () => {
		effortSettled = true
		const launchEffort = launchEffortPendingRef.current
		const savedEffort = savedEffortPendingRef.current
		if (s.hasProvider && (launchEffort || savedEffort)) {
			launchEffortPendingRef.current = undefined
			savedEffortPendingRef.current = undefined
			heldEffortRef.current = {
				session: s,
				...(launchEffort ? { launch: launchEffort } : {}),
				...(savedEffort ? { saved: savedEffort } : {}),
			}
			// Levels that are not known keep it waiting; it is not refused on their behalf.
			if (launchEffort && s.reasoningEffortLevels === undefined)
				pushMessage(
					'system',
					`--effort ${launchEffort} is not applied. ${effortUnknownText(s.modelSummary, s.reasoningEffortUnknown)}`,
				)
		}
		applyHeldEffort(s)
		// Hypermode is independent of effort, so the picker a model change
		// asks for opens whether or not it is on.
		// A model was picked: the decision-model offer follows once the menus are closed.
		if (options.chooseReasoningEffort) decisionOfferPendingRef.current = true
		// A list that answers long after the pick does not take the keyboard from what the
		// person went on to type.
		if (
			options.chooseReasoningEffort &&
			s.reasoningEffortLevels?.length &&
			Date.now() - openedAt < EFFORT_CHOOSER_PATIENCE_MS
		) {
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
					persistSelection && !definition,
				) ?? null,
			)
		}
	}
	// A kept list names the levels before the provider's own answer does; a level it
	// does not name waits for that answer.
	const knownNow =
		s.reasoningEffortLevels !== undefined &&
		[launchEffortPendingRef.current, savedEffortPendingRef.current].every(
			(level) => !level || s.reasoningEffortLevels?.includes(level),
		)
	if (s.reasoningSettled === undefined || knownNow) settleEffort()
	// The session is usable now; the levels follow the provider's model listing.
	// A listing that fails costs the effort menu and nothing else.
	void s.reasoningSettled?.then(({ notice }) => {
		if (appLifetime.signal.aborted || previousSessionRef.current !== s) return
		setReasoningVersion((version) => version + 1)
		if (notice) pushMessage('system', notice)
		if (effortSettled) applyHeldEffort(s)
		else settleEffort()
	})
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
		held?.source !== 'operator-interrupt' &&
		!(held && options.keepQueueHeld)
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
					? modelPickedLine(
							s.modelSummary,
							persistSelection && !definition,
							options.sessionOnly === true,
							ctxRef.current.autoDefault === true,
						)
					: `Connected to ${s.providerSummary}`,
			)
		}
		// Before the rest: a limitation the operator accepted once and has
		// been living with since is the thing they are least likely to
		// remember and most likely to be surprised by.
		for (const notice of s.configNotices) {
			pushMessage('system', notice)
			raiseWarning('Startup', notice)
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
				JSON.stringify(previousInstructionFiles ? [...previousInstructionFiles].sort() : undefined)
		) {
			pushMessage(
				'system',
				`Project instructions: ${s.instructionFiles.map((p) => relative(activeCtx.cwd, p) || p).join(', ')}`,
			)
		}
		for (const skip of s.skippedInstructionFiles) {
			const line = `Skipped ${relative(activeCtx.cwd, skip.path) || skip.path}: ${skip.reason}`
			pushMessage('system', line)
			raiseWarningRef.current('Project', line)
		}
		// Files and lists the model gets only part of: said once, and only past a limit.
		void s.contextCutNotices?.().then(
			(lines) => {
				if (appLifetime.signal.aborted || previousSessionRef.current !== s) return
				for (const line of lines) {
					if (shownContextCutsRef.current.has(line)) continue
					shownContextCutsRef.current.add(line)
					pushSystem('warning', line)
					raiseWarningRef.current('Project', line)
				}
			},
			() => {},
		)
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
				if (row.level === 'warning') {
					pushSystem('warning', row.text)
					raiseWarning(`MCP · ${name}`, row.text)
				} else pushMessage('system', row.text)
			}
		}
		s.onMcpSettled?.(reportToolServer)
		for (const server of s.mcpConnected) reportToolServer(server.name)
		for (const server of s.mcpFailed) reportToolServer(server.name)
	} else {
		setPhase('unhealthy')
		if (s.errorHint) pushMessage('system', s.errorHint, false, STARTUP_STOP_GLYPH)
	}
}

/** What App hands over, by the names it has there. */
type RunProbeScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'initialConversationIdRef'
	| 'palDefinitionRef'
	| 'palDefaultPreferencesRef'
	| 'setPhase'
	| 'setStartupExplained'
	| 'setStartStage'
	| 'setDetected'
	| 'setKeyEntryFor'
	| 'setPickerInitialView'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'savedPrefsRef'
	| 'launchModelPendingRef'
	| 'setPickerNotice'
	| 'credentialGapRowRef'
	| 'handoffParkRef'
	| 'endLimitWait'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'pushMessage'
	| 'ensureSessions'
	| 'hydrateSession'
	| 'continueAfterSignIn'
>

export async function runProbeIn(
	app: RunProbeScope,
	options: {
		readonly signal?: AbortSignal
		readonly announce?: boolean
		/** The person just signed in to this service. */
		readonly signedIn?: SubscriptionProviderId
		/** The person just removed Namzu's own sign-in for these. */
		readonly signedOut?: readonly ('anthropic' | 'codex')[]
	} = {},
) {
	const { ctxRef, initialConversationIdRef, palDefinitionRef, palDefaultPreferencesRef } = app
	const { setPhase, setStartupExplained, setStartStage, setDetected, setKeyEntryFor } = app
	const { setPickerInitialView, setPickerDetected, setPickerSelectionKind, savedPrefsRef } = app
	const { launchModelPendingRef, setPickerNotice, credentialGapRowRef, handoffParkRef } = app
	const { endLimitWait, appLifetime, previousSessionRef, pushMessage, ensureSessions } = app
	const { hydrateSession, continueAfterSignIn } = app

	const { signal, announce = false, signedIn: justSignedIn, signedOut } = options
	// Usage read for the earlier sign-in is not this one's.
	for (const provider of [justSignedIn, ...(signedOut ?? [])]) {
		if (!provider) continue
		noteLimitsSignIn(provider)
		// The usual sign-in keeps its name, though another account may be behind it now.
		const park = handoffParkRef.current
		const limited = park?.spentAllowance?.accountId ?? park?.autoResume?.account
		if (limited === `${provider}:default` && endLimitWait())
			pushMessage('system', 'Automatic continue cancelled.')
	}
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
}

/** What App hands over, by the names it has there. */
type ShowConversationAsItIsScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'monitorEventRowsRef'
	| 'settleAllRef'
	| 'nextId'
	| 'abortRef'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'pushSystem'
	| 'showTurnDurationRef'
	| 'offerUnfinishedReply'
>

/** The conversation moved on elsewhere: draw it as it is now, with nothing continued. */
export async function showConversationAsItIsIn(
	app: ShowConversationAsItIsScope,
	sessions: CliSessions,
	sessionId: SessionId,
	stillHere: () => boolean,
) {
	const { ctxRef, lastCompletedOutputRef, setMessages, modelHistoryRef } = app
	const { monitorEventRowsRef, settleAllRef, nextId, abortRef, resetTranscript } = app
	const { printLiveRowsBeforeClear, pushMessage, pushSystem, showTurnDurationRef } = app
	const { offerUnfinishedReply } = app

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
			}).map((row) => countedMonitorRow(row, monitorEventRowsRef.current?.delivered)),
		)
		pushMessage(
			'system',
			'That reply is no longer the last one here, so nothing was continued. The conversation is shown as it is now.',
		)
		await offerUnfinishedReply(sessions, sessionId, journalOf(messages))
	} catch (err) {
		pushSystem('error', explainFailure(err, 'Couldn’t read this conversation again.'))
	}
}

/** What App hands over, by the names it has there. */
type OpenResumePickerScope = Pick<
	AppScope,
	| 'setMessages'
	| 'palDefinitionRef'
	| 'setPhase'
	| 'setResumeList'
	| 'setResumeOthers'
	| 'setResumeQuery'
	| 'setResumePr'
	| 'setResumeScope'
	| 'setResumeRenaming'
	| 'setResumeNotice'
	| 'setSelectedResume'
	| 'sessionsRef'
	| 'scopeRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'ensureSessions'
	| 'resumeActiveTurn'
	| 'openConversationRef'
>

export async function openResumePickerIn(
	app: OpenResumePickerScope,
	query?: string,
	pr?: PullRequestFilter,
) {
	const { setMessages, palDefinitionRef, setPhase, setResumeList, setResumeOthers } = app
	const { setResumeQuery, setResumePr, setResumeScope, setResumeRenaming, setResumeNotice } = app
	const { setSelectedResume, sessionsRef, scopeRef, pushMessage, pushSystem } = app
	const { ensureSessions, resumeActiveTurn, openConversationRef } = app

	const sessions = sessionsRef.current ?? (await ensureSessions().then(() => sessionsRef.current))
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
		const everyone = recent.filter(
			(c) => c.id !== scopeRef.current?.sessionId && c.id !== process.env.NAMZU_RESUME_BESIDE,
		)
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
		// Nothing to offer here, but other folders may have something: the list opens, to widen.
		const elsewhere =
			others.length === 0 && !needle && !pr && !owner ? await listOtherFolders(sessions, 50) : []
		if (others.length === 0 && elsewhere.length === 0) {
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
		setResumeOthers(elsewhere.length > 0 ? elsewhere : null)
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
}

/** What App hands over, by the names it has there. */
type ShowIfRunningScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'ctxRef'
	| 'setPhase'
	| 'resumeSwitchingRef'
	| 'scopeRef'
	| 'exitNow'
	| 'busyNow'
	| 'resumeCommittedRef'
	| 'pushMessage'
	| 'launchMessageRef'
>

/**
 * A conversation left running is shown where it runs, never opened here a second time. True when
 * it was, so the caller opens nothing.
 */
export async function showIfRunningIn(
	app: ShowIfRunningScope,
	conversationId: string,
): Promise<boolean> {
	const { initialCtx, ctxRef, setPhase, resumeSwitchingRef, scopeRef, exitNow, busyNow } = app
	const { resumeCommittedRef, pushMessage, launchMessageRef } = app

	if (conversationId === scopeRef.current?.sessionId) return false
	// Committed before the question is asked: a second Enter or an Esc must not land meanwhile.
	resumeCommittedRef.current = true
	resumeSwitchingRef.current = true
	const running = await runningElsewhere(conversationId)
	resumeCommittedRef.current = false
	resumeSwitchingRef.current = false
	if (running === undefined) return false
	const handOff = ctxRef.current.handOff
	const held = keptProgram() !== undefined
	if (handOff && goesToRunning({ held, canHandOver: true, busy: busyNow() })) {
		// What this launch was to send goes with it, and becomes that one's next turn.
		const settings = initialCtx.launchSettings
		const message =
			launchMessageRef.current !== undefined && settings?.pipedLate !== true
				? { typed: settings?.message, piped: settings?.piped }
				: undefined
		handOff.next = { kind: 'attach', id: running, ...(message ? { message } : {}) }
		exitNow()
		return true
	}
	setPhase('ready')
	pushMessage('system', `That conversation is running in the background: namzu attach ${running}`)
	return true
}

/** What App hands over, by the names it has there. */
type SwitchConversationScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'fullscreenOn'
	| 'lastAssistantMessage'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'palDefinitionRef'
	| 'palRouteSessionRef'
	| 'setHistory'
	| 'setPhase'
	| 'session'
	| 'setHistoryHeld'
	| 'detected'
	| 'setPickerInitialView'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'savedPrefsRef'
	| 'setPickerNotice'
	| 'setReasoningEffort'
	| 'monitorEventRowsRef'
	| 'leavingConversationRef'
	| 'restoreShellRecords'
	| 'announceUnfinishedRuns'
	| 'setUsage'
	| 'settleAllRef'
	| 'roundQueueRef'
	| 'discardQueued'
	| 'launchAwaitsChoiceRef'
	| 'conversationPickRef'
	| 'effortDefaultHeldRef'
	| 'sessionAccountRef'
	| 'resumeAccountRef'
	| 'setHandoffPark'
	| 'limitHitsRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'pausedTurnMayBeWaitingRef'
	| 'selfMendingPauseRowRef'
	| 'nextId'
	| 'hydrateSavedChildren'
	| 'abortRef'
	| 'activeTurnTokenRef'
	| 'cancelPendingModelSwitch'
	| 'appLifetime'
	| 'resetConversationActivity'
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryPollRef'
	| 'conversationMaterializedRef'
	| 'leaveWaitingMessages'
	| 'restoreWaitingMessages'
	| 'idleCompactionRef'
	| 'goalActivation'
	| 'pendingGoalResumeRef'
	| 'wakeGoalDriver'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'resumeCommittedRef'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'pushSystem'
	| 'showTurnDurationRef'
	| 'restoreSavedPermissionsRef'
	| 'addConversationFoldersRef'
	| 'sayRestoredPermissionsRef'
	| 'offerUnfinishedReply'
	| 'hydrateSession'
	| 'interruptTurn'
>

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
export async function switchConversationIn(app: SwitchConversationScope, conv: RecentConversation) {
	const { ctxRef, fullscreenOn, lastAssistantMessage, lastCompletedOutputRef, setMessages } = app
	const { modelHistoryRef, palDefinitionRef, palRouteSessionRef, setHistory, setPhase } = app
	const { session, setHistoryHeld, detected, setPickerInitialView, setPickerDetected } = app
	const { setPickerSelectionKind, savedPrefsRef, setPickerNotice, setReasoningEffort } = app
	const { monitorEventRowsRef, leavingConversationRef, restoreShellRecords } = app
	const { announceUnfinishedRuns, setUsage, settleAllRef, roundQueueRef, discardQueued } = app
	const { launchAwaitsChoiceRef, conversationPickRef, effortDefaultHeldRef } = app
	const { sessionAccountRef, resumeAccountRef, setHandoffPark, limitHitsRef } = app
	const { autoResumeAttemptRef, limitTriesRef, pausedTurnMayBeWaitingRef } = app
	const { selfMendingPauseRowRef, nextId, hydrateSavedChildren, abortRef } = app
	const { activeTurnTokenRef, cancelPendingModelSwitch, appLifetime } = app
	const { resetConversationActivity, sessionsRef, scopeRef, sourceDeliveryPollRef } = app
	const { conversationMaterializedRef, leaveWaitingMessages, restoreWaitingMessages } = app
	const { idleCompactionRef, goalActivation, pendingGoalResumeRef, wakeGoalDriver } = app
	const { conversationGenRef, hasUnsettledTurn, resumeCommittedRef, resetTranscript } = app
	const { printLiveRowsBeforeClear, pushMessage, pushSystem, showTurnDurationRef } = app
	const { restoreSavedPermissionsRef, addConversationFoldersRef, sayRestoredPermissionsRef } = app
	const { offerUnfinishedReply, hydrateSession, interruptTurn } = app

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
		refuseConversationWithCheckout(sessions, conv.id)
		msgs = await loadConversation(sessions, conv.id)
		handoverNotes = await readPlanHandoverNotes(sessions, conv.id)
		try {
			const records =
				journalOf(msgs) ?? (await readConversationRecords(sessions, conv.id, 'tolerant'))?.records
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
	const leftWaiting = leaveWaitingMessages(false)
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
	limitHitsRef.current = 0
	limitTriesRef.current = 0
	selfMendingPauseRowRef.current.forget()
	resetConversationActivity()
	session?.resetTaskStore?.()
	activeTurnTokenRef.current = null
	// The rows the live region still holds are printed before the screen is cleared, as /clear does.
	await printLiveRowsBeforeClear()
	settleAllRef.current = false
	resetTranscript({ closeSidePane: true })
	if (!fullscreenOn && restored.length > HISTORY_AFTER_END_ROWS) {
		setHistoryHeld(true)
		setTimeout(() => setHistoryHeld(false), HISTORY_AFTER_END_MS)
	}
	// Commands run here whose output the model has not been sent yet.
	const { messages: unsentShell, note: passedShell } = restoreShellRecords(conv.id, msgs)
	setMessages([
		// A watch still running here keeps the count of the events it has delivered.
		...restored.map((row) => countedMonitorRow(row, monitorEventRowsRef.current?.delivered)),
		...projectConversation(unsentShell, nextId, [], { cwd: ctxRef.current.cwd }),
	])
	if (passedShell) pushMessage('system', passedShell)
	for (const note of handoverNotes) pushMessage('system', note)
	modelHistoryRef.current = msgs
	restoreSavedPermissionsRef.current(msgs, conv.id, sessions)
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
	// Another conversation goes back to the defaults that `s` picks had stood in for.
	const picked =
		leftConversation === conv.id || palDefinitionRef.current ? {} : conversationPickRef.current
	if (leftConversation !== conv.id) {
		conversationPickRef.current = {}
		effortDefaultHeldRef.current = false
	}
	scope.sessionId = conv.id // new turns now attribute to the resumed session
	leavingConversationRef.current = undefined
	// The account goes with the conversation, as it does for `--resume`. One the person
	// saved in their preferences goes with every conversation; any other that the session
	// runs on was the departing one's, and stays behind.
	let accountPrefs: Preferences | undefined
	const running = picked.model?.prefs ?? savedPrefsRef.current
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
				providers: [saved ? { ...usual, account: saved } : usual, ...running.providers.slice(1)],
			}
		}
		resumeAccountRef.current = null
		if ((accountOfPreferences(chain) ?? bound.accountId) !== departing) {
			sessionAccountRef.current = null
			resumeAccountRef.current = bound.accountId ?? null
			accountPrefs = chain
		}
		// The default model is rebuilt even where the account is the same one.
		if (picked.model) accountPrefs ??= chain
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
				...(picked.model ? { auto: picked.model.auto } : {}),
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
	if (picked.effort) setReasoningEffort(picked.effort.was)
	// The scope now names the resumed conversation, so its finished
	// children are readable. Without this the first cockpit open after a resume
	// would have nothing to find.
	void hydrateSavedChildren()
	announceUnfinishedRuns()
	conversationMaterializedRef.current = true
	sourceDeliveryPollRef.current()
	pushMessage('system', `Resumed: ${displayConversationTitle(displayTitleFor(conv.title, msgs))}`)
	// A session built again above has added the folders already; one that stayed has not.
	if (session && !palDefinitionRef.current && !accountPrefs)
		await addConversationFoldersRef.current(session)
	sayRestoredPermissionsRef.current()
	const restoredWaiting = restoreWaitingMessages(conv.id)
	if (restoredWaiting) pushMessage('system', restoredWaiting.line)
	await offerUnfinishedReply(sessions, conv.id, journalOf(msgs), restoredWaiting?.toBox)
	if (leftWaiting) pushMessage('system', leftWaiting)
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
}

/** What App hands over, by the names it has there. */
type StartFreshConversationScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'overviewRef'
	| 'lastAssistantMessage'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'palDefinitionRef'
	| 'palRouteSessionRef'
	| 'setPhase'
	| 'session'
	| 'detected'
	| 'savedPrefsRef'
	| 'permissionModeRef'
	| 'setReasoningEffort'
	| 'setUsage'
	| 'settleAllRef'
	| 'roundQueueRef'
	| 'replaceQueued'
	| 'discardQueued'
	| 'queuedBehindCommandRef'
	| 'conversationPickRef'
	| 'effortDefaultHeldRef'
	| 'setHandoffPark'
	| 'limitHitsRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'pausedTurnMayBeWaitingRef'
	| 'selfMendingPauseRowRef'
	| 'messagesNowRef'
	| 'hydrateSavedChildren'
	| 'abortRef'
	| 'activeTurnTokenRef'
	| 'cancelPendingModelSwitch'
	| 'resetConversationActivity'
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryPollRef'
	| 'conversationMaterializedRef'
	| 'leaveWaitingMessages'
	| 'idleCompactionRef'
	| 'goalActivation'
	| 'wakeGoalDriver'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'setConversationMutation'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'pushSystem'
	| 'conversationFoldersRef'
	| 'leaveRestoredPermissionsRef'
	| 'commitPermissionMode'
	| 'hydrateSession'
	| 'interruptTurn'
>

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
export async function startFreshConversationIn(
	app: StartFreshConversationScope,
	clearScreen: boolean,
	handover?: {
		request: PlanApprovalRequest
		mode: PermissionMode
		turnId: TurnId
		signal?: AbortSignal | undefined
	},
) {
	const { ctxRef, overviewRef, lastAssistantMessage, lastCompletedOutputRef, setMessages } = app
	const { modelHistoryRef, palDefinitionRef, palRouteSessionRef, setPhase, session } = app
	const { detected, savedPrefsRef, permissionModeRef, setReasoningEffort, setUsage } = app
	const { settleAllRef, roundQueueRef, replaceQueued, discardQueued } = app
	const { queuedBehindCommandRef, conversationPickRef, effortDefaultHeldRef } = app
	const { setHandoffPark, limitHitsRef, autoResumeAttemptRef, limitTriesRef } = app
	const { pausedTurnMayBeWaitingRef, selfMendingPauseRowRef, messagesNowRef } = app
	const { hydrateSavedChildren, abortRef, activeTurnTokenRef, cancelPendingModelSwitch } = app
	const { resetConversationActivity, sessionsRef, scopeRef, sourceDeliveryPollRef } = app
	const { conversationMaterializedRef, leaveWaitingMessages, idleCompactionRef } = app
	const { goalActivation, wakeGoalDriver, conversationGenRef, hasUnsettledTurn } = app
	const { conversationMutationRef, setConversationMutation, resetTranscript } = app
	const { printLiveRowsBeforeClear, pushMessage, pushSystem, conversationFoldersRef } = app
	const { leaveRestoredPermissionsRef, commitPermissionMode, hydrateSession, interruptTurn } = app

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
				await claimPalConversation(ctxRef.current.cwd, palDefinitionRef.current.id, targetSessionId)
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
			const note = await leavePlanHandoverNote(sessions, source, targetSessionId, handover.signal)
			pushMessage('system', note)
		}

		const leftWaiting = leaveWaitingMessages(false, keepQueued ?? [])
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
		limitHitsRef.current = 0
		limitTriesRef.current = 0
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
			// A new conversation does not inherit what the one before brought back with it.
			leaveRestoredPermissionsRef.current()
			conversationFoldersRef.current = { id: String(targetSessionId), folders: [], added: [] }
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
			}
		}

		if (clearScreen) {
			await printLiveRowsBeforeClear()
			settleAllRef.current = false
			setMessages([])
			resetTranscript({ closeSidePane: true })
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
		if (leftWaiting) pushMessage('system', leftWaiting)
		if (interrupted && !handover) {
			pushMessage(
				'system',
				'The reply that was running was stopped. What it had written so far is being saved to the conversation it started in; a tool call that had already started was not undone.',
			)
		}
		// A plan handed over keeps what was picked to carry it out.
		if (!handover && !palDefinitionRef.current) {
			const picked = conversationPickRef.current
			conversationPickRef.current = {}
			effortDefaultHeldRef.current = false
			if (picked.model) {
				try {
					await hydrateSession(picked.model.prefs, detected, { auto: picked.model.auto })
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not go back to your default model.'))
				}
			}
			if (picked.effort) setReasoningEffort(picked.effort.was)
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
}
