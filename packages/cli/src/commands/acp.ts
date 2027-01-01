import type { LiveHotkey, LivePersonActivity } from '@namzu/computer-use'
import {
	ACPServer,
	type AcpAgentGateway,
	type AcpHostKernelFacts,
	type AcpPermissionAsker,
	type BackgroundJob,
	type BackgroundJobOutput,
	CompactionRefusedError,
	type ComputerUseObservation,
	DiskSessionLog,
	type ExternalRefTarget,
	type GoalRoundAuthority,
	HostCommandRegistry,
	type Message,
	type MessageAttachment,
	type MustAskCall,
	type Origin,
	type PalEnvironmentLease,
	type ProviderConnectionWait,
	type ReasoningEffort,
	type ReplacedUserMessage,
	ServerStdioTransport,
	type SessionEvent,
	type SessionId,
	type ToolPresenter,
	type TurnId,
	type TurnOutcome,
	type UserMessage,
	abandonTurn,
	asSessionId,
	asTurnId,
	createUserMessage,
	generateSessionId,
	generateTurnId,
	genericLabel,
	isEntityId,
	isTurnInProgressError,
	newPasteNonce,
	openSessionIndex,
	resolveWorkflowLimits,
	stripModelWindowSuffix,
	subscriptionAccountScope,
	turnsLeftByRewinds,
	turnsReplacedByEdits,
	typedTextOf,
} from '@namzu/sdk'
import { redactSecrets } from '../agents-screen/redact.js'
import { liveSelectionPrompt } from '../integrations/computer-use/panel-actions.js'
import { draftPrompt, fieldDraft } from '../integrations/computer-use/panel-draft.js'
import {
	explicitPanelLaunch,
	panelSearchTarget,
} from '../integrations/computer-use/panel-launch.js'
import {
	type EarlierSessions,
	type LiveContext,
	type ScreenMemory,
	type ScreenMemoryOffer,
	type ScreenResume,
	isScreenVoiceOffer,
	liveScreenContext,
	liveVoiceInstructions,
	screenQuestionInstructions,
	screenResumeBrief,
	screenStandingInstructions,
	screenVoicePlans,
} from '../integrations/computer-use/screen-voice.js'
import { signalScreenSession } from '../integrations/decision/realtime-screen.js'
import { usesChatGPTService } from '../integrations/decision/subscription.js'
import {
	type DictationCleanup,
	createDictationCleanup,
} from '../integrations/dictation/clean-up.js'
import { limitsSources } from '../integrations/limits/sources.js'
import { probeAccounts } from '../integrations/limits/usage-probe.js'
import type { McpServerSpec } from '../integrations/mcp/servers.js'
import { missingSkillServers, offerSkillServers } from '../integrations/mcp/skill-servers.js'
import { closeToolServersTurnedOff, readMcpSwitches } from '../integrations/mcp/switch.js'
import { readToolChoices } from '../integrations/mcp/tool-choices.js'
import { runsInsideSession } from '../integrations/peers/process-ancestry.js'
import {
	CodexSignInExpiredError,
	readCurrentCodexCredential,
} from '../integrations/providers/codex-current.js'
import { codexAccountEmail, codexPlanType } from '../integrations/providers/harness-credentials.js'
import {
	CredentialRefreshRejectedError,
	CredentialWithdrawnError,
} from '../integrations/providers/oauth.js'
import { buildReportFindingsTool } from '../integrations/review/findings-tool.js'
import {
	THREAD_ONLY_PREFIX,
	type ThreadRowFields,
	savedThreadViews,
	threadOnlyRow,
} from '../integrations/threads/controller.js'
import { type ThreadCopyReport, describeThreadCopy } from '../integrations/threads/copies.js'
import {
	OVERVIEW_FIRST_TURN_EFFORT,
	OVERVIEW_FIRST_TURN_PREFIX,
	OVERVIEW_FIRST_TURN_TOOLS,
	OVERVIEW_FIRST_TURN_TOOLS_NO_FOLDER,
	type OverviewFirstTurnGate,
	filesInProjectFolder,
	overviewFirstTurnGate,
	overviewFirstTurnPrompt,
} from '../integrations/threads/first-turn.js'
import { readLeadNews, writeLeadNews } from '../integrations/threads/lead-news.js'
import { coordinatorOn } from '../integrations/threads/overview.js'
import type { ThreadQuestioner } from '../integrations/threads/question.js'
import { CUT_OFF_RESULT } from '../integrations/threads/scheduler.js'
import { fileThreadStore, threadsFileFor } from '../integrations/threads/store.js'
import {
	MCP_SKILL_COMMAND_PATH_PREFIX,
	withMcpSkillCommands,
} from '../user-commands/mcp-skill-commands.js'
import { type UserCommand, findUserCommand } from '../user-commands/store.js'
import { runWithAutoResume } from './acp-auto-resume.js'
import { historyBeforeReplaced } from './acp-replace.js'
import { readRetrySettings, retrySettingsFile, writeRetrySettings } from './acp-retry-settings.js'
import { readStandingInstructions } from './desktop-host-memory.js'
import { type LimitsFeed, createLimitsFeed } from './desktop-limits-feed.js'
import { localSpendEstimate } from './desktop-limits-spend.js'

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
	HOSTS,
	advertisedPromptModes,
	bypassOptedIn,
	capabilityOptionsFromConfig,
	computerUseEnabled,
	hypermodeRefusal,
	sessionOptionsFromConfig,
	toolOptionsFromConfig,
	turnOptionsFromConfig,
	waitOptionsFromHost,
} from '../config/session-options.js'
import { setUserConfigValue } from '../config/user-config.js'
import {
	AUTO_COMPACT_BY_MODEL_KEY,
	type AutoCompactChoice,
	autoCompactModelKey,
} from '../integrations/compaction/auto-compact-choice.js'
import {
	IdleCompactor,
	type IdleCompactorDeps,
} from '../integrations/compaction/idle-compaction.js'
import type {
	RestedServer,
	ServerOutput,
	ServersSnapshot,
} from '../integrations/dev-servers/servers.js'
import { chatConversationScope, isDesktopChatFolder } from './desktop-chat-workspace.js'

import type { PageReads } from '../browser/control.js'
import { FileCheckpointStore, type TurnUndoStatus, type UndoPreview } from '../checkpoints/store.js'
import { flushCompileCacheWhenIdle } from '../compile-cache.js'
import { SET_SETTING_TOOL } from '../config/agent-settings-tools.js'
import type { AgentSettingsContext, DesktopPreferences } from '../config/agent-settings.js'
import { describeAgentChange } from '../config/agent-settings.js'
import { conversationStamp } from '../config/conversation-stamp.js'
import type { NamzuCliConfig, SkillsConfig } from '../config/schema.js'
import {
	refreshTrustedProjectContext,
	resolveTrustedProjectContext,
} from '../config/trusted-project-context.js'
import { QUESTION_ASIDE_CAPABILITY } from '../context/aside-questions.js'
import type { AskSecret, SecretRequest } from '../context/askpass.js'
import { liveIdentity } from '../context/identity.js'
import { messageTimeNote, previousSentAt } from '../context/message-time.js'
import { applyPromptSettings, promptSettingsFromOptions } from '../context/prompt-settings.js'
import { OPERATOR_SHELL_SOURCE, isOperatorShellMessage } from '../context/runtime-message.js'
import { DESKTOP_CONTRACT } from '../desktop-contract.js'
import { accountForProvider } from '../integrations/accounts/binding.js'
import { activeAgentName, activeProductName } from '../integrations/brand/active.js'
import { panelTools } from '../integrations/computer-use/panel-intent.js'
import {
	inspectStoredCodexCredential,
	inspectStoredSubscriptionCredential,
	readStoredApiKeys,
	readStoredGeminiApiKey,
} from '../integrations/credentials/index.js'
import { createConnectorSkillList } from '../integrations/mcp/listed-skills.js'
import { watchProjectMcpApprovals } from '../integrations/mcp/live-project-approval.js'
import { readPluginFileSources } from '../integrations/plugins/files.js'
import { type PluginInventoryView, readPluginInventory } from '../integrations/plugins/inventory.js'
import { pluginIdentity } from '../integrations/plugins/settings.js'
import { canSelectModel } from '../integrations/providers/access.js'
import {
	AccountUnavailableError,
	accountOnlyProviders,
	accountUsable,
	detectedForAccount,
	savedAccountHost,
	signInName,
} from '../integrations/providers/account-detected.js'
import {
	type ComposerModelSettings,
	validateComposerSendSettings,
} from '../integrations/providers/composer-settings.js'
import {
	type ProviderConnection,
	listProviderConnections,
	removeProviderKey,
	saveProviderKey,
	typedKeyProvider,
} from '../integrations/providers/connections.js'
import { automaticKind, discoverProviders } from '../integrations/providers/discover.js'
import { ownerSignInFileIsBlank } from '../integrations/providers/harness-credentials.js'
import type { DetectedProvider, Preferences } from '../integrations/providers/index.js'
import type { ProviderChoice } from '../integrations/providers/preferences.js'
import { PROVIDER_REGISTRY } from '../integrations/providers/registry.js'
import { isOfferableModel } from '../integrations/providers/zen-catalogue.js'
import { generateTitle } from '../integrations/sessions/ai-title.js'
import { discoverContextLists, gatherContext } from '../integrations/sessions/context-gather.js'
import { cutJobNotices } from '../integrations/sessions/job-ends.js'
import { generatePromptSuggestion } from '../integrations/sessions/prompt-suggestion.js'
import type { RecapTurn } from '../integrations/sessions/recap.js'
import { sideActivityText } from '../integrations/sessions/side-conversation.js'
import { askSideQuestion } from '../integrations/sessions/side-question.js'
import {
	type CliSessionScope,
	closeSessions,
	linkConversationToPullRequest,
	loadConversation,
	loadConversationSnapshot,
	loadResumableConversation,
	openSessionScope,
	openSessions,
	readConversationFacts,
	readKeptConversationFacts,
	recordGeneratedTitle,
	requireWritableConversation,
	setTitle,
	startConversation,
	switchRewind,
	takeBackLastMessage,
	titlesOf,
} from '../integrations/sessions/store.js'
import { storedContext } from '../integrations/sessions/stored-context.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { localUserActor } from '../integrations/state/local-user.js'
import { cliProjectRoot } from '../integrations/state/project.js'
import { isTrustedAtStateRoot } from '../integrations/trust/store.js'
import {
	JOBS_CUT_NOTIFICATION,
	WORKFLOW_CAPABILITY,
	WORKFLOW_ENDED_NOTIFICATION,
	WORKFLOW_WAKE_PREFIX,
	WORK_ENDED_NOTIFICATION,
	WORK_WAKE_PREFIX,
	type WorkNewsEvent,
} from '../integrations/workflows/desktop.js'
import { completionNotice } from '../integrations/workflows/notice.js'
import type { OrphanNotice } from '../integrations/workflows/orphans.js'
import {
	ConversationCheckoutError,
	canMoveIntoWorktree,
	conversationCopy,
	holdConversationCheckout,
} from '../integrations/worktrees/conversation-checkout.js'
import { projectFolderOf } from '../integrations/worktrees/copy-registry.js'
import {
	WORKTREE_MOVE_CAPABILITY,
	WORKTREE_REQUESTED_NOTIFICATION,
	WORKTREE_WAKE_PREFIX,
	WORKTREE_WAKE_TEXT,
} from '../integrations/worktrees/desktop.js'
import { cliLogger } from '../logging.js'
import { palSessionEnvironment } from '../pals/agent-session.js'
import { palConversationBinding } from '../pals/conversations.js'
import { closeCliPalRuntime, getCliPalRuntime } from '../pals/environment.js'
import { type CliPalInboxStarter, createPalInboxStarter } from '../pals/inbox-start.js'
import { palAtWorkspace } from '../pals/store.js'
import { warnBroadAllowRules } from '../permissions/broad-allow.js'
import {
	type BrowserSitesConfig,
	browserActRules,
	browserReadRules,
	compileBrowserSites,
	withBrowserSiteRules,
} from '../permissions/browser-sites.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'
import { markedToAsk, unaskedUnderFullAccess } from '../permissions/full-access.js'
import { decideHeadlessTrust } from '../permissions/headless-trust.js'
import { launchRefusal } from '../permissions/launch.js'
import type { PermissionMode } from '../permissions/mode.js'
import {
	compilePermissionLayers,
	permissionLayersOf,
	warnLegacyMcpPermissionNames,
} from '../permissions/rules.js'
import type { SessionAllow } from '../permissions/session-allow.js'
import type { PermissionSettings } from '../permissions/settings.js'
import { heldForTheTurn } from '../permissions/turn-policy.js'
import { TERMINAL_CONNECTION_WAIT } from '../provider-retry.js'
import { resolveProgressNudge } from '../reminders/progress-nudge.js'
import { waitingRunOf } from '../schedule/park.js'
import { schedulePaths } from '../schedule/paths.js'
import { SCHEDULE_CARD_CAPABILITY } from '../schedule/review-card.js'
import { readRunModel } from '../schedule/store/run-model.js'
import { SKILLS_HOST_COMMAND } from '../skills/save-card.js'
import { buildSaveSkillTool } from '../skills/save.js'
import { type TerminalHost, createTerminalHost } from '../terminal/host.js'
import { childMessageNotice } from '../tui/agent-transcript-rows.js'
import {
	type AgentEvent,
	type AgentSession,
	type LiveSessionInput,
	type ModelListing,
	type PermissionFn,
	type SendOptions,
	createAgentSession,
	describeProviderModels,
	describeProviderReasoning,
	hostModelOfferable,
	hostProvider,
	probeAgentSession,
	verifyCredential,
} from '../tui/agent.js'
import { estimateHistoryTokens } from '../tui/compaction-rows.js'
import { displayPath } from '../tui/display-path.js'
import {
	type FastTier,
	describeSpeedTiers,
	fastModeOptionsFor,
	fastModeVerdict,
	runningReplySpeed,
} from '../tui/fast-mode.js'
import { durableUsers, placeTurns, restoreStart } from '../tui/rewind.js'
import { parseShellRecord } from '../tui/shell-escape.js'
import { handoffContinuationNote } from '../tui/turn-interruption.js'
import {
	type AcpPaneLink,
	BROWSER_PANE_SERVED_METHODS,
	createAcpPaneLink,
	paneSiteRules,
} from './acp-browser-pane.js'
import {
	PLAN_APPROVAL_CAPABILITY,
	type QuestionRelay,
	createQuestionRelay,
	routeQuestions,
} from './acp-desktop-question.js'
import { withCliHarnesses } from './acp-harness.js'
import { oneMessagePerTurn } from './acp-input.js'
import {
	type ProviderRetryStatus,
	RETRY_AFTER_ERROR_NOTE,
	SCHEDULED_RUN_WAITS,
	attemptRanAStep,
	readProviderRetryStatus,
	settleTurnOfGoneHost,
} from './acp-provider-retry.js'
import { questionsOverPermission } from './acp-screen-question.js'
import {
	APP_ACTIONS_CAPABILITY,
	APP_ACT_METHOD,
	type AskApp,
	buildAppActionTools,
} from './desktop-app-tools.js'
import {
	type CompactOutcome,
	type DesktopCommandRow,
	type TypedCommandRun,
	commandRows,
	conversationCommands,
	initCommand,
	runTypedCommand,
} from './desktop-commands.js'
import {
	type CommitMessageRequest,
	commitMessageBody,
	commitMessageInstruction,
} from './desktop-commit.js'
import {
	ACTIVITY_NOTIFICATION,
	COMPUTER_BACKEND_NOTIFICATION,
	COMPUTER_FRAME_JPEG_CAPABILITY,
	COMPUTER_FRAME_NOTIFICATION,
	COMPUTER_ICON_PREVIEW,
	COMPUTER_POINTER_NOTIFICATION,
	COMPUTER_STEP_NOTIFICATION,
} from './desktop-computer-feed.js'
import {
	type ContextAutoCompactSetting,
	type ContextDetail,
	type ContextLimits,
	type ContextReport,
	buildContextReport,
	createContextTracker,
	limitedWindow,
} from './desktop-context.js'
import {
	createExtensionsRpc,
	sharedExtensionHost,
	startDesktopExtensions,
	stopDesktopExtensions,
} from './desktop-extensions.js'
import {
	type DesktopGoalAction,
	type DesktopGoalAnswer,
	DesktopGoals,
	GOAL_WAKE_PREFIX,
} from './desktop-goals.js'
import { createDesktopHostExtensions } from './desktop-host.js'
import {
	type DesktopMentionList,
	type MentionPlace,
	desktopMentionList,
	desktopMentionNotes,
	mightName,
} from './desktop-mentions.js'
import { desktopModelCatalogue } from './desktop-model-catalogue.js'
import { isOlderDesktop } from './desktop-older-app.js'
import { announceOutcome } from './desktop-outcome-feed.js'
import { desktopPreferencesBridge } from './desktop-preferences.js'
import {
	type ProjectContext,
	THREADS_APART_CAPABILITY,
	createProjectContextHolder,
} from './desktop-project-context.js'
import {
	onProjectFoldersSent,
	projectFoldersFor,
	sentProjectFolders,
} from './desktop-project-folders.js'
import { createPullRequestLinks } from './desktop-pull-requests.js'
import { PR_MESSAGE_INSTRUCTION, type PrMessageRequest, prMessageBody } from './desktop-push.js'
import { SECRET_PROMPT_CAPABILITY, askSecretOfApp } from './desktop-secret.js'
import { type DesktopShellRun, createDesktopShell } from './desktop-shell.js'
import {
	SUGGEST_TASK_TOOL,
	TASK_SUGGESTION_CAPABILITY,
	buildTaskSuggestionTools,
} from './desktop-task-suggestion.js'
import {
	type AskShellTab,
	READ_TERMINAL_TOOL,
	SHELL_TAB_CAPABILITY,
	SHELL_TAB_READ_METHOD,
	buildReadTerminalTool,
} from './desktop-terminal-read.js'
import { createTitleFeed } from './desktop-title-feed.js'
import {
	TOOL_SERVERS_CAPABILITY,
	TOOL_SERVERS_NOTIFICATION,
	missingToolServers,
	missingToolServersNote,
} from './desktop-tool-servers.js'
import { announceTurnChoice } from './desktop-turn-choice.js'
import { TURN_NOTICE_NOTIFICATION, turnNoticeOf } from './desktop-turn-notices.js'
import {
	USAGE_NOTIFICATION,
	type UsageFeed,
	createUsageFeed,
	readDesktopSavedCost,
} from './desktop-usage-feed.js'
import {
	type DesktopWorkflowRun,
	buildWorkflowReview,
	projectWorkflowRun,
} from './desktop-workflows.js'
import { resolveAddDirs } from './exec-flags.js'
import { createHeldNames } from './held-names.js'
import { withPreviews } from './permission-preview.js'
import type { CommandContext, CommandDef } from './types.js'

/** Same read as `cli.ts`'s `--version`: the manifest, never a second copy. */
/**
 * A failure a person reads, with a stable code a front end can map to its own wording. The
 * sentence is plain on its own, for front ends that show it as is; the code travels as the
 * JSON-RPC error's `data.code`.
 */
function engineFailure(code: string, message: string): Error {
	return Object.assign(new Error(message), { data: { code } })
}

/** A failed reply's classification, for the bridge to put in a client's log. Never its words. */
function classOf(event: Extract<AgentEvent, { kind: 'error' }>): object {
	return {
		...(event.failure ? { failure: event.failure } : {}),
		...(event.providerError ? { providerError: event.providerError } : {}),
	}
}

/**
 * A prompt that failed before its turn started wrote nothing: no message, no turn record. The
 * failure keeps its own words and code and adds `data.notSent`, so a front end can tell "the
 * session never saw this message" from "the reply stopped" and must not offer to retry a turn
 * that does not exist. The log's writer lease is claimed before the first record, so recording
 * the message earlier is not an option: an unfenced write would be the one a second writer can
 * overtake.
 */
function markNotSent(error: unknown): unknown {
	if (!(error instanceof Error)) return error
	const data = (error as { data?: unknown }).data
	const known = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
	return Object.assign(error, { data: { ...known, notSent: true } })
}

function readPackageVersion(): string {
	try {
		const here = dirname(fileURLToPath(import.meta.url))
		const pkg = JSON.parse(readFileSync(join(here, '..', '..', 'package.json'), 'utf8')) as {
			version?: unknown
		}
		return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
	} catch {
		return '0.0.0'
	}
}

/** The account the saved chain pins for a provider, as a member field: a model pick keeps it. */
function accountPin(
	preferences: Preferences | null | undefined,
	provider: string,
): { readonly account: string } | Record<string, never> {
	const account = preferences ? accountForProvider(preferences, provider) : undefined
	return account !== undefined ? { account } : {}
}

function defaultPrefs(detected: readonly DetectedProvider[]): Preferences | null {
	const first = detected[0]
	return first
		? {
				version: 3,
				providers: [{ id: first.entry.id }],
				subagents: { active: [] },
			}
		: null
}

/** The function keys a live screen session's native commands press on macOS. */
/** A live screen session, or why no attempt to open one can succeed now. */
export type ScreenVoiceConnection =
	/** `account`: the sign-in the session runs under, as a name that holds no address. */
	| {
			id: string
			sdp: string
			terminalDraft?: true
			account?: string
			/** Which memory the session was offered, and the sign-in it was offered under. */
			memory?: 'offered' | 'fresh' | 'unsupported'
			owner?: string
			/** How long the session's context is, and whether it had to be shortened. */
			context?: { bytes: number; trimmed?: true; over?: true }
			refused?: never
	  }
	/** `resetsAt`: when a used-up allowance comes back, in ms, where the refusal said so. */
	| {
			id?: never
			sdp?: never
			terminalDraft?: never
			refused: 'signin' | 'allowance'
			resetsAt?: number
	  }

function screenVoiceRefusal(error: unknown): 'signin' | 'allowance' | undefined {
	if (
		error instanceof CodexSignInExpiredError ||
		error instanceof CredentialWithdrawnError ||
		error instanceof CredentialRefreshRejectedError
	)
		return 'signin'
	const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
	if (status === 401 || status === 403) return 'signin'
	return status === 402 || status === 429 ? 'allowance' : undefined
}

function liveScreenKeys(): string[] {
	return process.platform === 'darwin'
		? [...Array.from({ length: 20 }, (_, index) => `f${index + 1}`), 'help']
		: []
}

function waitForOperation<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason)
	return new Promise<T>((resolve, reject) => {
		let active = true
		const finish = () => {
			if (!active) return false
			active = false
			signal.removeEventListener('abort', onAbort)
			return true
		}
		const onAbort = () => {
			if (finish()) reject(signal.reason)
		}
		signal.addEventListener('abort', onAbort, { once: true })
		operation.then(
			(value) => {
				if (finish()) resolve(value)
			},
			(error) => {
				if (finish()) reject(error)
			},
		)
	})
}

/**
 * `namzu acp` — the agent-client protocol over this process's stdio.
 *
 * This command exists in the same change as the bridge it drives, and that
 * is the point rather than a convenience. `MCPServer` and
 * `ServerStdioTransport` are both exported from this SDK and nothing in the
 * tree ever constructed an `MCPServer`: a complete protocol server with no
 * driver, which reads as a supported feature and is not one. A subprocess
 * test spawns this binary, so removing the registration below fails a test
 * rather than quietly shipping the same shape twice.
 *
 * **stdout belongs to the protocol.** Everything this command prints for a
 * human goes to stderr. The SDK's logger already writes there; what this
 * file must not do is `console.log`, and a test asserts zero non-JSON bytes
 * on the child's stdout under info-level logging.
 */

/** The namzu session one ACP wire session id stands for. */
export interface AcpSessionTarget {
	readonly sessionId: SessionId
	/** Present when the session is new: recorded in `session_started.origin`. */
	readonly origin?: Origin
}

/** How a caller-side name is looked up (`SessionIndex.resolveExternal`). */
export type ExternalSessionLookup = (
	protocol: 'acp',
	kind: 'session',
	externalId: string,
) => Promise<ExternalRefTarget | undefined>

/**
 * Map an ACP wire session id onto a namzu session (spec §5.3).
 *
 * The SDK's server mints a UUIDv7 `SessionId` by default, and that id IS the
 * namzu session. A host's `newSessionId` may return any string; such an id
 * is never read as a namzu id. It is looked up in the index's
 * `external_refs('acp', 'session', id)`, and a name nobody has claimed gets a
 * new session whose `session_started.origin` records it — which is what puts
 * the ref in the index, so it survives a rebuild and the next connection
 * finds the same session.
 */
export async function resolveAcpSession(
	wireSessionId: string,
	lookup: ExternalSessionLookup,
): Promise<AcpSessionTarget> {
	if (isEntityId(wireSessionId, 'session')) return { sessionId: wireSessionId }
	const found = await lookup('acp', 'session', wireSessionId)
	if (found) return { sessionId: found.sessionId }
	return {
		sessionId: generateSessionId(),
		origin: { protocol: 'acp', externalSessionId: wireSessionId },
	}
}

/** Open the index under `NAMZU_HOME` for one lookup and close it again. */
async function lookupInIndex(
	protocol: 'acp',
	kind: 'session',
	externalId: string,
): Promise<ExternalRefTarget | undefined> {
	const index = await openSessionIndex()
	try {
		return await index.resolveExternal(protocol, kind, externalId)
	} finally {
		index.close()
	}
}

type AcpLiveSession = Pick<
	AgentSession,
	| 'askBeside'
	| 'autoCompactReading'
	| 'outstandingWork'
	| 'hasProvider'
	| 'errorHint'
	| 'mcpFailed'
	| 'mcpStatus'
	| 'startApprovedProjectServer'
	| 'syncPluginServers'
	| 'retryPluginMcpServer'
	| 'autoRouteOf'
	| 'endCutReplyAgents'
	| 'retryMcpServer'
	| 'mcpSkillMenu'
	| 'toolServerDefinitions'
	| 'applyToolServerSwitches'
	| 'pluginRemoteStatus'
	| 'send'
	| 'close'
	| 'presenter'
	| 'lifecycleHooks'
	| 'pluginCommandDirs'
	| 'pluginSkillDirs'
	| 'pluginsSettled'
	| 'skillHooks'
	| 'skillShell'
	| 'jobs'
	| 'readJob'
	| 'stopJob'
	| 'devServers'
	| 'foreground'
	| 'stopSubagent'
	| 'threadFields'
	| 'threadsWithoutConversation'
	| 'directories'
	| 'stopThreadNamed'
	| 'setThreadPaused'
	| 'threadViewId'
	| 'messageThread'
	| 'messageSubagent'
	| 'onSubagentMessage'
	| 'onSubagentCompletion'
	| 'openThreads'
	| 'subagents'
	| 'workflows'
	| 'monitors'
	| 'plugins'
	| 'reasoningEffortLevels'
	| 'reasoningEffortDefault'
	| 'imageAttachmentsSupported'
	| 'documentAttachmentsSupported'
	| 'checkpoints'
	| 'markFilesChanged'
	| 'autoMode'
	| 'sideModel'
	| 'clearStaleResultsAfterIdle'
> &
	// Absent on a session that keeps no history of its own to summarise.
	Partial<Pick<AgentSession, 'compact'>> & {
		readonly speedTiersFor?: AgentSession['speedTiersFor']
		readonly otherHost?: AgentSession['otherHost']
		readonly readModelFacts?: AgentSession['readModelFacts']
		readonly reasoningSettled?: AgentSession['reasoningSettled']
		readonly reasoningEffortUnknown?: AgentSession['reasoningEffortUnknown']
		readonly reasoningEffortInferred?: AgentSession['reasoningEffortInferred']
		readonly rereadReasoningEffort?: AgentSession['rereadReasoningEffort']
		/** Records a mode change on the turn running now (the log and the model's one-time notice). */
		readonly setPermissionMode?: AgentSession['setPermissionMode']
		readonly resumePaused?: AgentSession['resumePaused']
		readonly abandonTurn?: AgentSession['abandonTurn']
		/** The agent's browser, when this conversation has one; a fake session leaves it out. */
		readonly browser?: AgentSession['browser']
		/** A live voice session's key or wheel input; absent without computer use. */
		readonly liveInput?: AgentSession['liveInput']
		readonly forgetLiveTargets?: AgentSession['forgetLiveTargets']
		readonly noteComputerAnswer?: AgentSession['noteComputerAnswer']
		readonly liveEscapes?: AgentSession['liveEscapes']
		readonly describeComputerUseCall?: AgentSession['describeComputerUseCall']
		readonly describeBrowserCall?: AgentSession['describeBrowserCall']
		readonly revokeComputerBrowser?: AgentSession['revokeComputerBrowser']
		readonly holdAllows?: AgentSession['holdAllows']
		readonly teammateAsking?: AgentSession['teammateAsking']
		/** What the context panel sizes; a fake session may leave them out. */
		readonly contextInventory?: AgentSession['contextInventory']
		readonly instructionFiles?: AgentSession['instructionFiles']
		readonly contextCutNotices?: AgentSession['contextCutNotices']
	}

export interface AcpRuntimeDependencies {
	readonly palBinding?: typeof palConversationBinding
	readonly palRuntime?: typeof getCliPalRuntime
	readonly probe: typeof probeAgentSession
	/**
	 * Waits, in milliseconds, between the fresh discovery reads made when a provider the person
	 * has a sign-in or key for is missing from the first one. Absent: 250 and 750. A test passes
	 * zeros, so the retries cost no time.
	 */
	readonly probeRetryDelaysMs?: readonly number[]
	/**
	 * The sign-ins as they stand now, read from their files alone: no server or keychain is asked.
	 * Absent: what was first discovered is kept.
	 */
	readonly signIns?: () => Promise<readonly DetectedProvider[]>
	readonly describeModels?: typeof describeProviderModels
	readonly verifyKey?: typeof verifyCredential
	readonly describeReasoning?: typeof describeProviderReasoning
	readonly readPlugins?: typeof readPluginInventory
	/** The provider a request belonging to no conversation goes to. */
	readonly hostProvider?: typeof hostProvider
	readonly createSession: (
		preferences: Preferences,
		detected: readonly DetectedProvider[],
		options: Parameters<typeof createAgentSession>[2],
	) => Promise<AcpLiveSession>
	readonly decideTrust: typeof decideHeadlessTrust
	readonly resolveProjectContext: typeof resolveTrustedProjectContext
	/** The project's context with its files read again: a new conversation takes the saved settings. */
	readonly refreshProjectContext?: typeof refreshTrustedProjectContext
	/** Which namzu session a wire session id stands for; see {@link resolveAcpSession}. */
	readonly resolveSession: (wireSessionId: string) => Promise<AcpSessionTarget>
	/** Durable CLI catalog owned for the lifetime of one runtime session. */
	readonly openSessions?: typeof openSessions
	/** Direct journal reads; legacy injected openSessions remains the fallback when absent. */
	readonly openSessionScope?: typeof openSessionScope
	readonly readRetryStatus?: typeof readProviderRetryStatus
}

/**
 * The prompt-cache clock of one conversation, used only to shed old tool
 * results after a long break (`compaction.clearStaleResultsAfterIdle`). The
 * idle compaction timer is the terminal's; nothing here ever arms it.
 */
function staleResultsDeps(sessionId: string): IdleCompactorDeps {
	return {
		now: Date.now,
		setTimer: () => undefined,
		clearTimer: () => undefined,
		isEnabled: () => false,
		conversationKey: () => sessionId,
		minTokens: () => Number.POSITIVE_INFINITY,
		contextTokens: () => undefined,
		isNearLimit: () => false,
		lastInteractionAt: () => 0,
		isTurnRunning: () => false,
		isDialogOpen: () => false,
		hasPendingWake: () => false,
		hasBackgroundWork: () => false,
		compact: async () => false,
	}
}

/** The person at this machine, for the journal, once the session has a state root to keep the id in. */
function personOf(record: AcpRuntimeRecord) {
	const conversations = record.conversations
	return conversations === undefined
		? undefined
		: localUserActor(conversations.root, conversations.tenantId)
}

/** Every folder the conversation's tools reach, its own first: what a preview is read from. */
function rootsOf(record: AcpRuntimeRecord): string[] {
	return [record.workspace, ...(record.session.directories?.list() ?? [])]
}

/**
 * The same for a teammate or thread that asks: one with a checkout of its own reads and writes
 * there, so a preview read from the conversation's folder would show another file. An unknown
 * checkout leaves no folder, and so no preview.
 */
function askerRootsOf(
	record: AcpRuntimeRecord,
	teammate: { readonly checkout?: string | null } | undefined,
): string[] {
	if (teammate?.checkout === undefined) return rootsOf(record)
	if (teammate.checkout === null) return []
	return [teammate.checkout, ...(record.session.directories?.list() ?? [])]
}

interface AcpRuntimeRecord {
	/** Takes down the cards of agents whose reply is over, when the conversation is closed. */
	asksBeside?: AbortController
	/** Where the project's own files are read: the conversation's worktree when it has one, else `cwd`. */
	readonly folder: string
	/** The model may ask for this conversation to be moved into a worktree of its own. */
	readonly worktreeMove?: true
	/** Takes back this process's hold on that worktree. */
	readonly releaseCopy?: () => Promise<void>
	/** The command and skill folders read again after the person turned a plugin on. */
	pluginFolders?: Pick<AgentSession, 'pluginCommandDirs' | 'pluginSkillDirs'>
	pluginMcpRetries?: Set<string>
	mcpRetries?: Map<string, McpServerSpec>
	stopProjectMcpReview?: () => void
	/** The app has been told what of the instructions and memory was left out. */
	contextCutsTold?: true
	readonly conversations?: Awaited<ReturnType<typeof openSessions>>
	/** The `goal` settings, read at the moment of a goal command. Absent where goals are not offered. */
	readonly goalConfig?: () => NamzuCliConfig['goal']
	readonly cwd: string
	readonly workspace: string
	readonly session: AcpLiveSession
	/** Host-validated Pal binding, never a wire-supplied scope claim. */
	readonly ownedPal: boolean
	/** What the reply waits for a lost network with. Absent: its counted tries only. */
	readonly connectionWait?: ProviderConnectionWait
	readonly palId?: string
	readonly readyComputer?: () => PalEnvironmentLease | undefined
	readonly searchApp?: (text: string, signal: AbortSignal) => Promise<string | undefined>
	readonly provider: string
	/** The saved settings this conversation was built from; see `conversationStamp`. */
	readonly settingsStamp: string
	/** The saved API keys as they stood when it was built; see `savedKeysStamp`. */
	readonly keysStamp: string
	/**
	 * Which sign-in it was built on. `changes` is `providerChanges` when that was last checked;
	 * `unresolved` says a sign-in saved in Namzu could not be read, so a borrowed one stood in.
	 */
	readonly signIn: { changes: number; readonly identity: string; unresolved: boolean }
	/** Holds the computer's live settings for the reply that is running, so it only sees them tighten. */
	readonly turnPolicy?: { begin(): void; end(): void }
	/** What the configuration decides about every turn of this conversation (hypermode, refusal fallback). */
	readonly turnOptions: ReturnType<typeof turnOptionsFromConfig>
	/**
	 * Whether this conversation may run the Overview's first turn now, read from the config files at the
	 * moment of the question. Absent for a conversation that has no project (a chat, a Pal).
	 */
	readonly overviewFirstTurn?: () => OverviewFirstTurnGate
	/** `workflow.enabled: false`: a hypermode asked for in the composer is refused, not sent. */
	readonly workflowsOff?: true
	/** What a workflow may start, from the configuration; the review card says it. */
	readonly workflowLimits: ReturnType<typeof resolveWorkflowLimits>
	/** Tracks the prompt cache across turns, to shed old tool results once it has lapsed. */
	readonly staleResults: IdleCompactor
	/** The skills settings this conversation started with, for the context panel's skill list. */
	readonly skillsConfig?: SkillsConfig
	/** `permissions.disableBypassMode` and friends, which the host cannot be talked out of. */
	readonly permissionSettings?: PermissionSettings
	/** The model this connection runs on now; a retry repeats the paused turn on it, not on the failed one. */
	readonly model: string
	/**
	 * The mode the turn running now decides its calls under, read at every decision. Set while a
	 * turn runs and cleared when it ends; a change made meanwhile writes `mode`.
	 */
	liveMode?: { mode: PermissionMode }
	/** The mode the person last set for this conversation: what a thread's ask is decided under between replies. */
	lastMode?: PermissionMode
	/**
	 * What a workflow run that outlives its turn asks through: the latest turn's own asker and
	 * mode, kept after that turn ends. A turn stopped or ended makes the asker refuse, and the
	 * run's agents read that as "no".
	 */
	workflowReview?: {
		readonly ask: NonNullable<NonNullable<SendOptions['workflowReview']>['onPermission']>
		readonly turn: { mode: PermissionMode }
	}
	/** Runs an earlier process left unfinished, found when this conversation opened. */
	interruptedRuns?: Set<string>
	/** What the model is told about them once, with the next message; never wakes an idle model. */
	orphanNotices?: readonly OrphanNotice[]
	/** How runs that ended are told to the model: one notice each, kept until a turn has had it. */
	workflowNews?: Map<string, string>
	/** Settled when the unfinished runs have been marked stopped: a list read waits for it. */
	workflowRecovery?: Promise<void>
	/** Stops the listener that tells the app about background commands that ended. */
	stopJobNews?: () => void
	/** A command ended while a turn was running: said at that turn's end, if the turn did not carry it. */
	jobNewsHeld?: boolean
	/** What threads and teammates said to this conversation, kept until a turn has had it. */
	leadNews?: Array<{ readonly id: number; readonly text: string }>
	/** Writes `leadNews` beside the conversation, so closing the engine loses none of it. */
	saveLeadNews?: () => void
	/** Stops the listener that collects them. */
	stopLeadNews?: () => void
	/** The client takes thread results as they come, so a thread's question is not tied to a reply. */
	threadsApart?: boolean
	/** Askers the person said "allow for this thread" to (`TeammateAsking.instance`), while this engine runs. */
	threadAllows?: Set<string>
	lastTurnId?: TurnId
	retrySettings?: {
		turnId: string
		settings: ReturnType<typeof validateComposerSendSettings>
		computer?: { generation: number; environmentId: string }
		/** What the host set for this reply beyond the composer's settings; a retry keeps it. */
		asSent?: Pick<SendOptions, 'onlyTools' | 'computerOnDemand' | 'smallModel' | 'typedInput'>
		/** Where Auto sent this reply, for a retry after the engine was restarted. */
		routed?: { provider: string; model: string }
	}
	route: ((event: SessionEvent) => void) | undefined
}

/**
 * Whether this conversation may run in `mode`. The Desktop's own confirmation
 * is the person's consent to bypass, so there is no launch flag to look for;
 * what the settings shut and the root guard still hold, and the auto mode
 * needs a model it can ask.
 */
/**
 * The reviewer a turn hands the kernel for the workflows it may start. Read at each question,
 * not captured at the start: the run asks through whichever turn of this conversation spoke
 * last, with that turn's mode, and refuses once the conversation is gone.
 */
function workflowReviewerOf(
	record: AcpRuntimeRecord,
	isOpen: () => boolean,
): NonNullable<SendOptions['workflowReview']> {
	return {
		onPermission: async (request) => {
			const review = record.workflowReview
			if (!review || !isOpen())
				return { kind: 'reject', feedback: 'The owning conversation changed.' }
			try {
				return await review.ask(request)
			} catch {
				return {
					kind: 'reject',
					feedback: 'The person was not asked: the turn that started this workflow has ended.',
				}
			}
		},
		currentPermissionMode: () => record.workflowReview?.turn.mode ?? 'prompt',
	}
}

/** What a thread hears when its question could not be put to the person. */
const NOBODY_ASKED_FEEDBACK =
	'Nobody could be asked for this approval. Do what needs no approval, then stop and say what needs the person’s yes.'

/** A yes that was for one request only is handed on as that, not as consent to later captures. */
const screenScope = (outcome: { readonly screenOnce?: true }) =>
	outcome.screenOnce === true ? { screenOnce: true as const } : {}

/** The run a wake prompt names, or undefined for any other prompt. */
function wakeRunOf(prompt: string): string | undefined {
	if (!prompt.startsWith(WORKFLOW_WAKE_PREFIX)) return undefined
	const id = prompt.slice(WORKFLOW_WAKE_PREFIX.length)
	return /^w[0-9a-z]{8}$/.test(id) ? id : undefined
}

const EFFORT_UNREAD_NOTICE =
	'The reasoning levels for this model could not be read. Open this menu again to retry; if it keeps failing, check the connection and sign-in.'

/** A menu that is not known says so, so the app neither drops a saved level nor reads it as none. */
function unknownEffortAnswer(levels: readonly unknown[] | undefined, unread: boolean) {
	if (levels !== undefined) return {}
	return {
		effortUnknown: true as const,
		...(unread ? { notice: EFFORT_UNREAD_NOTICE } : {}),
	}
}

/** A message that names a level waits for one more read of a menu that is not known. */
async function readUnknownEffort(session: AcpLiveSession, settings: unknown): Promise<void> {
	if (session.reasoningEffortLevels !== undefined) return
	if ((settings as { readonly effort?: unknown } | undefined)?.effort === undefined) return
	await session.rereadReasoningEffort?.()
}

function assertModeAllowed(record: AcpRuntimeRecord, mode: PermissionMode): void {
	const refusal = launchRefusal(mode, { settings: record.permissionSettings })
	if (refusal) throw new Error(refusal)
	if (mode === 'bypass' && !bypassOptedIn(record.permissionSettings)) {
		throw new Error(
			'The mode that skips every question is off. Turn on Allow bypass permissions mode in Settings first.',
		)
	}
	if (mode === 'classify' && record.session.autoMode?.available === false) {
		throw new Error(record.session.autoMode.reason ?? 'Auto mode is not available here.')
	}
}

const MISSING_RETRY_COMPUTER =
	'The original Pal computer lifetime cannot be verified. This checkpoint is retained; Retry cannot attach it to a new computer.'
const CHANGED_RETRY_COMPUTER =
	'The original Pal computer is unavailable, changed or under operator control. This checkpoint is retained.'
function readyComputerPin(record: AcpRuntimeRecord) {
	const lease = record.readyComputer?.()
	return lease &&
		lease.palId === record.palId &&
		(lease.sandbox.status === 'ready' || lease.sandbox.status === 'busy') &&
		Number.isSafeInteger(lease.generation) &&
		lease.generation > 0 &&
		typeof lease.environmentId === 'string' &&
		lease.environmentId.length > 0
		? { generation: lease.generation, environmentId: lease.environmentId }
		: undefined
}
function assertRetryComputer(
	record: AcpRuntimeRecord,
	original: AcpRuntimeRecord['retrySettings'],
) {
	if (!record.ownedPal) return
	const pin = original?.computer
	if (!pin) throw new Error(MISSING_RETRY_COMPUTER)
	const current = readyComputerPin(record)
	if (
		!current ||
		current.generation !== pin.generation ||
		current.environmentId !== pin.environmentId
	)
		throw new Error(CHANGED_RETRY_COMPUTER)
}

/** What a client sends to apply an undo; already validated for shape. */
export interface TurnUndoRequest {
	readonly turnId: string
	readonly planToken: string
	readonly resolutions?: Readonly<Record<string, 'skip' | 'keep_copy'>>
	readonly alsoUndoLater?: boolean
	readonly redo?: boolean
}

export interface TurnUndoResult {
	readonly turnId: string
	/** `plan-changed` means nothing was written: `replan` is what to show instead. */
	readonly status: 'applied' | 'undone' | 'partially_undone' | 'plan-changed'
	readonly files: Readonly<Record<string, string>>
	/** Later replies undone along with it, by turn id. */
	readonly later?: Readonly<Record<string, Readonly<Record<string, string>>>>
	/** Files the operator had changed, saved before being replaced. */
	readonly copies?: readonly { path: string; sha256: string }[]
	readonly replan?: UndoPreview
}

/**
 * Undo a reply's file changes. Reads and writes the conversation's
 * `file-history/` and the disk only: a conversation nobody has opened in this
 * process is undone without building a model session.
 */
export interface CliTurnUndo {
	status(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		turnIds?: readonly string[],
	): Promise<{ turns: TurnUndoStatus[] }>
	preview(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		turnId: string,
		options?: { alsoUndoLater?: boolean },
	): Promise<UndoPreview>
	redoPreview?(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		turnId: string,
	): Promise<UndoPreview>
	rewind?(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		userOrdinal: number,
		expectedText: string,
	): Promise<{
		changed: number
		kept: number
		uncovered: boolean
	}>
	/** Takes a message the reply had not begun to answer out of the conversation. */
	takeBack?(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		message: ReplacedUserMessage,
	): Promise<void>
	/** Undoes or redoes a rewind of the conversation; see `switchRewind` in the session store. */
	switchRewind?(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		rewind: { readonly rewindId: string; readonly restoresSeq: number },
	): Promise<void>
	undo(
		sessionId: string,
		cwd: string,
		scope: CliSessionScope,
		request: TurnUndoRequest,
	): Promise<TurnUndoResult>
}

export interface CliAcpRuntime {
	readonly gateway: AcpAgentGateway
	readonly repeatFailedPrompt?: AcpAgentGateway['prompt']
	computerLiveSelect?(
		request: Parameters<AcpAgentGateway['prompt']>[0],
		screenId: string,
		livePoint: unknown,
	): ReturnType<AcpAgentGateway['prompt']>
	/**
	 * One key, text, click, wheel input or drag from the live screen session of a conversation the
	 * desktop opened with Full access, outside any turn. Throws only before anything was sent, and then
	 * with `data.notSent`, so a front end can answer the input as one that did not run.
	 */
	computerLiveInput?(
		sessionId: string,
		screenId: string,
		input: unknown,
		cwd: string,
	): Promise<
		/** A click that went out names the window it went to and that window's process, when known. */
		| { status: 'sent'; hwnd?: number; pid?: number; lost?: string; about?: object }
		| { status: 'refused'; cause: string; check?: string }
		| { status: 'uncertain'; cause?: string }
	>
	/**
	 * Stops the live drag of that live screen session whose expiry is `expiresAt`, as the desktop sent
	 * it: one not yet sent is not sent, and one that is running has its button lifted where it is. It
	 * still answers its own request. A stop can overtake its drag, so one for a drag that has not
	 * arrived waits for it until that expiry has passed. Nothing else is stopped.
	 */
	computerLiveStop?(sessionId: string, screenId: string, expiresAt: number): Promise<void>
	/**
	 * The desktop ended that live screen session, or lost its connection. Later turns of the
	 * conversation are ordinary ones. A screen already replaced is left as it is.
	 */
	computerLiveEnd?(sessionId: string, screenId: string): Promise<void>
	/**
	 * The person answered a card of this computer session by hand. It takes effect at once, so that an
	 * answer read after this call finds it done. A session in Full access draws one only before a step
	 * that sends, deletes or pays.
	 */
	computerAnswered?(sessionId: string): void
	/**
	 * How many times the person pressed Escape on the keyboard, for the live screen session of a
	 * conversation, so the desktop can stop it on two quick presses. Only a count. Undefined until
	 * the conversation's computer use is ready; it never builds the conversation.
	 */
	computerLiveEscapes?(
		sessionId: string,
		screenId: string,
		/** Also gets the person's own keys, buttons and wheel, from the same reading. */
		onPerson?: (activity: LivePersonActivity) => void,
		/** The lease of what the session holds down: this read renews it. */
		renew?: number,
	): Promise<number | undefined>
	/**
	 * The small model's commit message for a conversation's changed files, or undefined when it has
	 * none or cannot answer. Counted like any side request; never asked without a person's click.
	 */
	suggestCommitMessage?(
		sessionId: string,
		request: CommitMessageRequest,
		signal: AbortSignal,
	): Promise<string | undefined>
	/** The same for a pull request's title and description; never asked without a person's click. */
	suggestPullRequest?(
		sessionId: string,
		request: PrMessageRequest,
		signal: AbortSignal,
	): Promise<string | undefined>
	/**
	 * The small model's guess at the next message after a reply, from the last exchange only, or
	 * undefined when there is no small model, the request fails or nothing follows naturally.
	 */
	suggestPrompt?(
		sessionId: string,
		turns: readonly RecapTurn[],
		signal: AbortSignal,
	): Promise<string | undefined>
	/**
	 * Dictated text, tidied by the small model on the service a new conversation would open on.
	 * Undefined when there is no such service or the request fails; nothing is saved.
	 */
	cleanDictation?(
		text: string,
		words: readonly string[],
		signal: AbortSignal,
	): Promise<string | undefined>
	/**
	 * A name the small model offers for a conversation open here, made from what the person typed in
	 * it; undefined when there is no small model or nothing to name. Nothing is saved.
	 */
	suggestTitle?(
		sessionId: string,
		message: string,
		signal: AbortSignal,
	): Promise<string | undefined>
	askSideChat?(
		sessionId: string,
		question: string,
		turns: readonly RecapTurn[],
		history: readonly RecapTurn[],
		signal: AbortSignal,
		/** What the side chat is doing, for the working line. */
		onActivity?: (text: string) => void,
		/** The conversation's folder, for one that is saved but not yet opened in this process. */
		folder?: string,
	): Promise<string | undefined>
	/** The conversation's goal, read from `state`; whether the next automatic turn has to wait. */
	goalState?(
		sessionId: string,
		state: Awaited<ReturnType<typeof openSessions>>,
	): Promise<DesktopGoalAnswer>
	/** One of the person's goal commands, by the rules of `/goal`. */
	changeGoal?(
		sessionId: string,
		cwd: string,
		action: DesktopGoalAction,
		text: string,
		signal: AbortSignal,
	): Promise<DesktopGoalAnswer>
	/**
	 * Keeps a name a person chose for a conversation whose log cannot take it now: a reply is running
	 * and the log belongs to it, or, with `unwrittenIn` (the project folder), nothing of the
	 * conversation is written yet. The name is written when a reply ends. Returns whether it was kept;
	 * false means the caller writes the name itself.
	 */
	holdName?(sessionId: string, title: string, unwrittenIn?: string): boolean
	/**
	 * Runs `run` with the conversation closed and kept closed, for making or removing its
	 * worktree. Refused while it has a reply or work going.
	 */
	withConversationClosed?<T>(sessionId: string, run: () => Promise<T>): Promise<T>
	/** Told to the model once, with the conversation's next message. */
	noteOnNextTurn?(sessionId: string, note: string): void
	/** A dedicated Desktop computer session lives only on this connection. */
	computerSession?(
		sessionId: string,
		action: 'open' | 'close',
		fullAccess?: boolean,
	): Promise<'full' | undefined>
	computerScreenVoice?(
		sessionId: string,
		sdp: string,
		question?: string,
		/** The conversation's folder. With it, a live session opens the conversation at once, so that
		 * its first command does not wait for that. */
		cwd?: string,
		/** For a live session that replaces a lost one: what it is told about that one. */
		resume?: ScreenResume,
		/** What the app says it can draw. Only that is offered to the service. */
		draws?: { readonly ink?: true },
		/** Records of earlier voice sessions, offered where the person allows it. */
		earlier?: readonly EarlierSessions[],
		/** What the app keeps of the service's own memory of the work. */
		memory?: ScreenMemory,
	): Promise<ScreenVoiceConnection | undefined>
	/** Per-reply file undo; absent on a runtime that keeps no file history. */
	readonly turnUndo?: CliTurnUndo
	/** Live operator text for this connection's current ordinary Namzu prompt only. */
	liveInputStatus?(
		sessionId: string,
		scopeId?: string,
		scope?: CliSessionScope,
	): Promise<CliLiveInputStatus>
	liveInput?(
		sessionId: string,
		input: {
			scopeId: string
			inputId: string
			prompt: string
			/** Ranges of `prompt` that were pasted, already checked against it. */
			pasted?: readonly { start: number; end: number }[]
		} & LiveSettings,
		scope?: CliSessionScope,
	): Promise<{ accepted: true; scopeId: string; inputId: string }>
	/** Takes back a live message the reply has not read; `withdrawn` is false once it has. */
	liveInputWithdraw?(
		sessionId: string,
		input: { scopeId: string; inputId: string },
		scope?: CliSessionScope,
	): Promise<{ withdrawn: boolean }>
	providerStatus(sessionId?: string): Promise<unknown>
	/** Every provider this build can use, and whether this machine has one connected. */
	providerConnections(): Promise<{ providers: ProviderConnection[] }>
	/** Save a pasted key privately and forget the cached provider list. */
	saveProviderKey(provider: string, apiKey: string): Promise<{ saved: true }>
	removeProviderKey(provider: string): Promise<{ removed: true }>
	/** A cheap authenticated call; never a model turn. */
	/**
	 * Forget the cached provider list so the next read sees keys saved by another connection.
	 * `signedIn`: someone may have signed in or out, so an open conversation is built again at its
	 * next message.
	 */
	refreshProviders(signedIn?: boolean): Promise<{ refreshed: true }>
	testProvider(provider: string): Promise<{
		status: 'ok' | 'rejected' | 'unchecked' | 'missing'
		/** Why an unchecked key learned nothing, when the provider's answer says. */
		cause?: 'quota' | 'busy' | 'down' | 'no-answer'
	}>
	/**
	 * Whether this turn still waits for the network, taking it off the list: a continuation the app
	 * starts on its own happens at most once, and never after a Stop or anything else the person did.
	 */
	claimOutageRetry?(sessionId: string, turnId: string): boolean
	/** The optional scope is a host-authenticated handoff, never a wire-supplied ownership claim. */
	providerRetryStatus?(
		sessionId: string,
		cwd: string,
		scope?: CliSessionScope,
	): Promise<ProviderRetryStatus>
	/**
	 * Close the conversation's paused provider turn without repeating it (`turn_failed`, code
	 * `abandoned`), so the next message starts a new turn. Whatever the stopped request may have
	 * cost stays recorded as unknown. Refuses a turn that waits for a person's decision. The turn's
	 * messages leave the context the next turn carries (the client puts the person's message back
	 * in its message box), while the log keeps them.
	 */
	abandonPausedTurn?(
		sessionId: string,
		cwd: string,
		turnId?: string,
		options?: { readonly withdrawMessages?: boolean },
	): Promise<{ closed: true }>
	modelSettings(provider: string, model: string, sessionId?: string): Promise<ComposerModelSettings>
	/** The person's own commands and skills in `cwd`, as `/` lists them. */
	listCommands?(cwd: string, sessionId?: string): Promise<DesktopCommandRow[]>
	/** What `@` offers besides files, in `cwd` or in one of its conversations. */
	listNamed?(
		cwd: string,
		sessionId: string | undefined,
		sessions: NonNullable<MentionPlace['sessions']>,
	): Promise<DesktopMentionList>
	/** `/compact` for one conversation; `history` is what the next message goes after. */
	compactConversation?(
		request: Parameters<AcpAgentGateway['prompt']>[0],
		instructions?: string,
	): Promise<{ outcome: CompactOutcome; history?: readonly Message[] }>
	plugins(cwd: string, sessionId?: string): Promise<PluginInventoryView>
	/**
	 * Which tool servers the conversations open in this project have connected, and which one
	 * failed the last time one started. Empty when nothing has started yet.
	 */
	mcpStatus?(
		cwd: string,
		/** Only the conversations that read their settings from this folder. */
		folder?: string,
	): {
		readonly connected: readonly string[]
		/** The definition each connected server was started from, one entry per open conversation. */
		readonly connectedAs?: readonly { readonly name: string; readonly spec: McpServerSpec }[]
		readonly failed: readonly {
			readonly name: string
			readonly reason: string
			/** The server's settings when it failed; a failure of settings since changed is not shown. */
			readonly config?: string
		}[]
	}
	/** Start the plugin remote servers the person just approved, in this project's open conversations. */
	syncPluginServers?(cwd: string): void
	retryPluginMcpServer?(cwd: string, name: string, folder?: string): void
	/** A tool server of the person's own configuration that failed at start: connect it again before the next turn. */
	retryMcpServer?(cwd: string, name: string, spec: McpServerSpec, folder?: string): void
	/**
	 * Turns a loaded plugin on or off in this conversation. `save` keeps the choice for later
	 * conversations too; without it, as every app before this one asks, nothing is saved.
	 */
	setPluginEnabled(
		sessionId: string,
		name: string,
		enabled: boolean,
		cwd?: string,
		save?: boolean,
	): Promise<PluginInventoryView>
	models(
		provider: string,
		sessionId?: string,
	): Promise<{
		models: { id: string; label: string; note?: string }[]
		notice: string | null
	}>
	selectProvider(sessionId: string, provider: string, model?: string): Promise<void>
	/**
	 * Make Auto (per-task model routing) what this conversation runs on. Refused with a plain
	 * sentence when no `routing` block is configured, for a Pal, and while the conversation has
	 * active work. Absent on a runtime that cannot route.
	 */
	selectAuto?(sessionId: string): Promise<void>
	/**
	 * Where this conversation's context window goes (the desktop's context panel). Null before the
	 * engine has reported a window. `full` also lists the tool server tools, skills, agents and notes.
	 */
	contextUsage?(sessionId: string, detail: ContextDetail): Promise<ContextReport | null>
	/**
	 * What limits an open conversation's window of `modelWindow` tokens, and the sizes a person
	 * may pick for its model. `storedModelKey` names the model a figure read from the log belongs
	 * to; no pick is offered for another. Undefined for a conversation no engine holds.
	 */
	autoCompactOf?(
		sessionId: string,
		modelWindow: number,
		storedModelKey?: string,
	): { readonly limits: ContextLimits; readonly setting?: ContextAutoCompactSetting } | undefined
	/**
	 * Keeps the summary size for the model this conversation runs, and tells the app the new
	 * window of every open conversation of that model. Throws, and writes nothing, when the
	 * conversation no longer runs `model` of `provider`.
	 */
	setAutoCompact?(
		sessionId: string,
		provider: string,
		model: string,
		value: AutoCompactChoice,
	): Promise<void>
	/**
	 * Changes the mode of the conversation's running turn now, so the next call it makes is decided
	 * under `mode`. Refuses a mode the settings close, in plain words. With no turn running it only
	 * checks the mode: the next message carries it.
	 */
	setPermissionMode?(
		sessionId: string,
		mode: PermissionMode,
	): Promise<{ mode: PermissionMode; applied: 'now' | 'next-message' }>
	/**
	 * The person's answer to a question the agent put to them, from the desktop. Throws when the
	 * question is no longer open (the turn stopped, it was answered, it is another conversation's).
	 */
	answerQuestion?(
		sessionId: string,
		requestId: string,
		answer: unknown,
	): Promise<{ permissionMode?: PermissionMode }> | undefined
	/**
	 * Takes back the person's click-and-type yes for a browser in this conversation, after they
	 * revoked it in the desktop, so the engine asks again. Returns whether it was held.
	 */
	revokeBrowserGrant?(sessionId: string, app: string): boolean
	/**
	 * What the person chose in the desktop to stop being asked about in this conversation. The
	 * desktop keeps the list; this replaces what the engine held, and writes nothing to disk.
	 */
	holdAllows?(sessionId: string, allows: readonly SessionAllow[]): void
	/** One saved thread of a project's Overview, for a thread that has no conversation of its own. */
	savedThread?(
		sessionId: string,
		name: string,
	):
		| {
				title: string
				prompt: string
				/** The thread's own conversation, when its record kept it. */
				sessionId?: string
				result?: string
				status: string
				model?: string
				startedAt: number
				updatedAt: number
				tokens: number
		  }
		| undefined
	/**
	 * What a thread did in the Git worktrees it was given, oldest first; undefined for a thread that
	 * had none, or an agent that is not a thread.
	 */
	threadCopies?(
		sessionId: string,
		childSessionId: string,
	): Promise<readonly ThreadCopyReport[] | undefined>
	liveAgents?(sessionId: string): readonly {
		sessionId?: string
		status: string
		completedAt?: number
		startedAt?: number
		runStartedAt?: number
		activeBeforeMs?: number
		latestActivity?: string
		latestTool?: string
		toolUseId?: string
		description?: string
		model?: string
		tokens?: number
		toolCalls?: number
		stoppedBy?: 'user' | 'parent'
		/** Why its turn paused: a failed row that kept its work. */
		paused?: string
		/** It is running and its request cannot leave this computer. */
		waiting?: 'connection'
		/** Set on a project thread: the fields the app's Threads tab reads. */
		threadFields?: ThreadRowFields
		/** A thread with no conversation to open (waiting, or from before a restart). */
		unopened?: boolean
	}[]
	stopAgent?(sessionId: string, childSessionId: string): boolean
	/** Pauses or resumes one project thread of a conversation; false when the child is not a thread. */
	setThreadPaused?(sessionId: string, childSessionId: string, paused: boolean): Promise<boolean>
	/**
	 * Opens the project chat's conversation, when no reply has in this process, so that its waiting
	 * threads can start. False when the conversation coordinates no project.
	 */
	openThreads?(sessionId: string, cwd: string, mode?: PermissionMode): Promise<boolean>
	/**
	 * The workflow runs of one conversation, newest first: those going now, then the saved rest,
	 * as the app draws them. `interrupted` names runs an earlier app left unfinished, read once
	 * when the conversation opened.
	 */
	workflowRuns?(sessionId: string): Promise<readonly DesktopWorkflowRun[] | undefined>
	/** Stops one run; false when it is not running. What its agents finished is kept. */
	stopWorkflow?(sessionId: string, runId: string): boolean
	/** Skips one agent of a running run; false when it is not running. */
	skipWorkflowAgent?(sessionId: string, runId: string, index: number): boolean
	/**
	 * The person writes to one of this conversation's agents: queued into a running one, or a
	 * finished one starts again. Refuses an agent the person stopped and a saved one.
	 */
	messageAgent?(
		sessionId: string,
		childSessionId: string,
		message: string,
	): Promise<{ kind: 'queued' | 'started' }>
	jobs(sessionId: string): readonly BackgroundJob[]
	readJob(sessionId: string, jobId: string): unknown
	stopJob(sessionId: string, jobId: string): Promise<unknown>
	/** Moves the commands a conversation is waiting on to the background; how many moved. */
	backgroundForeground?(sessionId: string): number
	/** The project's development servers, as the Browser pane works them. */
	devServers?: {
		/**
		 * Where a conversation's servers stand: null where it can run none, undefined where this
		 * engine has not opened it yet and so none of its own runs.
		 */
		list(sessionId: string): Promise<ServersSnapshot | null | undefined>
		/**
		 * Starts a server for the person, opening the conversation if need be. Resolves once the
		 * start is under way; a question to the person may still be open.
		 */
		run(sessionId: string, cwd: string, name: string, mode?: PermissionMode): Promise<void>
		stop(sessionId: string, name: string): Promise<void>
		/** Before the conversation is put away: by Namzu, not as the person's own stop. */
		stopAll(sessionId: string): Promise<void>
		/**
		 * Stops a conversation's servers as ones nobody is looking at and says what each was. The
		 * model is told with its next turn.
		 */
		rest(sessionId: string): Promise<readonly RestedServer[]>
		/** Starts one of those again, asking nobody; false where it may not be. */
		wake(
			sessionId: string,
			cwd: string,
			rested: RestedServer,
			mode?: PermissionMode,
		): Promise<boolean>
		output(sessionId: string, name: string): Promise<ServerOutput | null>
	}
	/** Runs the person's own `!` command in the conversation's folder; `stopShell` ends it. */
	runShell?(
		cwd: string,
		/** The conversation it runs for, looked up once the run can already be stopped. */
		conversation: () => Promise<string | undefined>,
		input: { readonly command: string; readonly runId: string },
	): Promise<DesktopShellRun>
	stopShell?(runId: string): void
	/**
	 * Delegates to whichever session's own event is being rendered RIGHT NOW
	 * — never "whichever session's `prompt` call is live", which two
	 * concurrent prompts both are. `record.route` (see `gateway.prompt`
	 * below) wraps the SDK's `onEvent` so that `activeRecord` is set to
	 * `record` for exactly the synchronous span of that one call: `update.ts`
	 * reads `presenter` synchronously while building the update it emits, so
	 * bracketing the call this tightly, rather than for the whole turn, is
	 * what keeps a second session's prompt — live at the same time — from
	 * ever being read as "active" while this event is presented. Falls back
	 * to the generic label/view before any turn has run. Was permanently a
	 * presenter over an empty, never-populated registry; every ACP
	 * tool-call/result view fell back to the generic label for every tool,
	 * every session (fixed here, not in the SDK: `ACPServerConfig.presenter`
	 * is one value for the whole server, not per session, so this is the
	 * best a CLI-side fix can do without also changing that surface).
	 */
	readonly presenter: ToolPresenter
	close(): Promise<void>
}

export interface CliLiveInputStatus {
	available: boolean
	scopeId?: string
	inputs: { id: string; status: 'pending' | 'delivered' }[]
	/** This host takes the ranges of pasted text with a live message. */
	pasted?: true
	/** This host takes the effort and speed chosen for a live message. */
	settings?: true
}

/**
 * The effort and speed chosen when a live message was sent; `null` is the default one, and a
 * missing field says nothing of it.
 */
export interface LiveSettings {
	readonly effort?: ReasoningEffort | null
	readonly speed?: FastTier | null
}

/** A bounded, turn-local mailbox; closing retains receipts, never carries input forward. */
class LivePromptInbox {
	readonly scopeId: string
	private readonly entries = new Map<
		string,
		{
			prompt: string
			pasted?: readonly { start: number; end: number }[]
			/** What the model reads after it, for what it names with `@`. */
			note?: string
			settings?: LiveSettings
			status: 'pending' | 'delivered'
		}
	>()
	/** What the reply began with, which a message's choice is measured against. */
	began: { readonly effort?: ReasoningEffort; readonly speed?: FastTier } = {}
	/** What the last message the reply took in was sent with. */
	private chosen: LiveSettings = {}
	/** A message it took in was sent with another effort than the reply began with. */
	private moved = false
	private readonly waiters = new Set<{ wake: () => void; close: () => void }>()
	private chars = 0
	private open = true

	constructor(
		readonly record: AcpRuntimeRecord,
		readonly root: string,
		private readonly active: () => boolean,
		/** The request this inbox is for: its automatic segments are one reply to the person. */
		readonly request: AbortSignal,
		previous?: LivePromptInbox,
	) {
		const same = previous?.request === request ? previous : undefined
		this.scopeId = same?.scopeId ?? randomUUID()
		for (const [id, entry] of same?.entries ?? []) this.entries.set(id, entry)
		this.chars = same?.chars ?? 0
		this.chosen = same?.chosen ?? {}
		this.moved = same?.moved ?? false
	}
	/** The effort of the reply's next request: `undefined` leaves it as the reply began. */
	liveEffort = (): ReasoningEffort | null | undefined => {
		const { effort } = this.chosen
		return !this.moved && effort === (this.began.effort ?? null) ? undefined : effort
	}
	/** The speed of the reply's next request; going above the one it began at waits for the next. */
	liveSpeed = (): FastTier | null | undefined => {
		const { speed } = this.chosen
		return speed === undefined ? undefined : runningReplySpeed(this.began.speed, speed ?? undefined)
	}
	/** `settings` with what the messages the reply took in changed: what it goes on with after a pause. */
	reached<T extends { effort?: ReasoningEffort; speed?: FastTier }>(settings: T): T {
		const effort = this.liveEffort()
		const speed = this.liveSpeed()
		return {
			...settings,
			...(effort === undefined ? {} : { effort: effort ?? undefined }),
			...(speed === undefined ? {} : { speed: speed ?? undefined }),
		}
	}

	get available(): boolean {
		return this.open && this.active()
	}
	status(): CliLiveInputStatus {
		return {
			available: this.available,
			scopeId: this.scopeId,
			inputs: [...this.entries].map(([id, entry]) => ({
				id,
				status: entry.status,
			})),
			pasted: true,
			settings: true,
		}
	}
	accept(
		input: {
			scopeId: string
			inputId: string
			prompt: string
			pasted?: readonly { start: number; end: number }[]
		} & LiveSettings,
		note?: string,
	) {
		if (!this.available || input.scopeId !== this.scopeId)
			throw engineFailure('message-not-sent', 'Your message wasn’t sent. Send it again.')
		if (
			typeof input.inputId !== 'string' ||
			!input.inputId.trim() ||
			input.inputId.length > 400 ||
			[...input.inputId].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
			typeof input.prompt !== 'string' ||
			!input.prompt.trim()
		)
			throw new Error('Invalid live input.')
		const previous = this.entries.get(input.inputId)
		if (previous && previous.prompt !== input.prompt)
			throw new Error('This live input id already belongs to a different message.')
		if (!previous) {
			if (this.entries.size >= 20 || this.chars + input.prompt.length > 1_000_000)
				throw engineFailure(
					'too-many-messages',
					'Namzu is busy with too many messages. Wait a moment, then send again.',
				)
			this.entries.set(input.inputId, {
				prompt: input.prompt,
				...(input.pasted?.length ? { pasted: input.pasted } : {}),
				...(note ? { note } : {}),
				settings: {
					...(input.effort !== undefined ? { effort: input.effort } : {}),
					...(input.speed !== undefined ? { speed: input.speed } : {}),
				},
				status: 'pending',
			})
			this.chars += input.prompt.length
			for (const waiter of [...this.waiters]) waiter.wake()
		}
		return {
			accepted: true as const,
			scopeId: this.scopeId,
			inputId: input.inputId,
		}
	}
	/** Removes a message the reply has not taken in. One it has, or never accepted, is not touched. */
	withdraw(input: { scopeId: string; inputId: string }): { withdrawn: boolean } {
		if (!this.available || input.scopeId !== this.scopeId)
			throw new Error('This live prompt scope is no longer available.')
		const entry = this.entries.get(input.inputId)
		if (!entry || entry.status !== 'pending') return { withdrawn: false }
		this.entries.delete(input.inputId)
		this.chars -= entry.prompt.length
		return { withdrawn: true }
	}
	/** What the reply takes in now; `taken` is given the ids of those messages. */
	drain = (taken?: string[]): Message[] => {
		if (!this.available) return []
		const messages: Message[] = []
		for (const [id, entry] of this.entries) {
			if (entry.status !== 'pending') continue
			taken?.push(id)
			const sent = createUserMessage(entry.prompt)
			const message = entry.note ? { ...sent, commandText: entry.note } : sent
			// Framed as a sent message's pasted text is, each range with its own nonce.
			messages.push(
				entry.pasted
					? {
							...message,
							pasted: entry.pasted.map((range) => ({
								...range,
								nonce: newPasteNonce(entry.prompt),
							})),
						}
					: message,
			)
			entry.status = 'delivered'
			this.chosen = { ...this.chosen, ...entry.settings }
			this.moved ||= this.liveEffort() !== undefined
		}
		return messages
	}
	/** A message was accepted and the reply has not taken it in yet. */
	get waiting(): boolean {
		return this.available && [...this.entries.values()].some((entry) => entry.status === 'pending')
	}
	wait = (signal: AbortSignal): Promise<void> => {
		if (signal.aborted) return Promise.reject(signal.reason)
		if (!this.available) return Promise.reject(new Error('The live prompt has closed.'))
		if (this.waiting) return Promise.resolve()
		return new Promise((resolve, reject) => {
			const cleanup = () => {
				this.waiters.delete(waiter)
				signal.removeEventListener('abort', abort)
			}
			const waiter = {
				wake: () => {
					cleanup()
					resolve()
				},
				close: () => {
					cleanup()
					reject(new Error('The live prompt has closed.'))
				},
			}
			const abort = () => {
				cleanup()
				reject(signal.reason)
			}
			this.waiters.add(waiter)
			signal.addEventListener('abort', abort, { once: true })
		})
	}
	close(): void {
		this.open = false
		for (const waiter of [...this.waiters]) waiter.close()
	}
}

const DEFAULT_RUNTIME_DEPS: AcpRuntimeDependencies = {
	palBinding: palConversationBinding,
	palRuntime: getCliPalRuntime,
	openSessions,
	openSessionScope,
	probe: probeAgentSession,
	signIns: () => discoverProviders({ skipProbes: true, skipKeychain: true }),
	createSession: createAgentSession,
	decideTrust: decideHeadlessTrust,
	resolveProjectContext: resolveTrustedProjectContext,
	refreshProjectContext: refreshTrustedProjectContext,
	resolveSession: (wireSessionId) => resolveAcpSession(wireSessionId, lookupInIndex),
}

/**
 * Owns the CLI runtime behind one ACP connection.
 *
 * The wire server owns IDs, cwd, cancellation and history. This owner mirrors
 * that boundary into the model runtime: one AgentSession and event route per
 * wire session, never one mutable connection-global slot.
 */
export interface CliAcpRuntimeOptions {
	/**
	 * Folders named with `--add-dir` when the host started: each conversation's file tools may also
	 * reach them. Each one is checked when a conversation opens (a missing one is left out) and is
	 * made canonical; one inside the conversation's folder is left out as `exec --add-dir` does.
	 */
	readonly addDirs?: readonly string[]
	/**
	 * Mount the host `computer_use` tool in each conversation. The desktop
	 * application sets it; a bare `namzu acp` client does not, so its
	 * behaviour is unchanged. Every call still goes through the person's
	 * approval, and a Pal conversation keeps its own computer instead.
	 */
	readonly computerUse?: boolean
	/**
	 * Sees every session event of a conversation, with its wire session id, after
	 * the protocol bridge has had it. The desktop host reads usage and compaction
	 * here, which the shared bridge leaves out. It must not throw or wait.
	 */
	readonly observeEvent?: (sessionId: string, event: SessionEvent, logPath?: string) => void
	/**
	 * A conversation's window changed between events, because a summary size was picked. What an
	 * observer still holds of the old one is out of date.
	 */
	readonly observeWindow?: (sessionId: string, contextWindowTokens: number) => void
	/**
	 * Sees what the model saw after a `computer_use` call, made small, with its wire
	 * session id. The desktop host shows it beside the call. It must not throw or wait.
	 */
	readonly observeComputer?: (sessionId: string, observation: ComputerUseObservation) => void
	/**
	 * Says a `namzu/` notification to the desktop. When set, the host names each new conversation
	 * with the small model, beside its first turn, and tells the desktop the name.
	 */
	readonly announce?: (method: string, params: Record<string, unknown>) => void
	/** Whether the connected app named a capability at `initialize`; absent means it named none. */
	readonly clientOffers?: (capability: string) => boolean
	/** Asks the person of a conversation outside any reply; a thread's question goes this way. */
	readonly askSession?: AcpPermissionAsker
	readonly previewApplicationIcon?: (
		sessionId: string,
		point: { x: number; y: number },
		signal: AbortSignal,
	) => Promise<boolean>
	/** How the desktop app's own preferences are reached; absent when the app did not say. */
	readonly desktopPreferences?: DesktopPreferences
	/** Asks the desktop app for the screen of a shell tab the person has open. */
	readonly readShellTab?: AskShellTab
	/** Shows the desktop app's hidden box for a command's password prompt. */
	readonly askSecret?: (
		sessionId: string,
		request: SecretRequest,
		signal: AbortSignal,
	) => Promise<string | undefined>
	/** Asks the desktop app to act on its own list and panes. */
	readonly askApp?: AskApp
	/**
	 * The desktop application's Browser pane, for the agent's browser. A conversation whose browser
	 * is on and not set to run without a window drives a tab of the pane when the app offered it at
	 * `initialize`, and its own browser otherwise or when the pane cannot be driven.
	 */
	readonly browserPane?: AcpPaneLink
	/**
	 * What the desktop app holds about the project this engine serves: the brief the model reads
	 * in every request and the model and effort of the agents a conversation starts. Absent for a
	 * bare `namzu acp` client.
	 */
	readonly projectContext?: () => ProjectContext
	/** The folder the app chose for one conversation, out of the folders the project was given. */
	readonly sessionFolder?: (sessionId: string) => string | undefined
}

// Computer routing offers the appropriate one of these two tools on each turn.
const COMPUTER_SESSION_TOOLS = ['computer_use', 'computer_task'] as const
/** Named at `initialize` by an app that settles the messages written during a retried reply. */
export const RETRY_LIVE_INPUT_CAPABILITY = 'namzu/retry-live-input'

export function createCliAcpRuntime(
	bootstrapCtx: CommandContext,
	deps: AcpRuntimeDependencies = DEFAULT_RUNTIME_DEPS,
	runtimeOptions: CliAcpRuntimeOptions = {},
): CliAcpRuntime {
	const records = new Map<string, AcpRuntimeRecord>()
	// The goals of these conversations: which may go on is held here, for as long as the process.
	const goals = new DesktopGoals()
	// ACP slots last until disconnect. A closed slot must never reopen as a saved conversation.
	const computerSessions = new Map<string, 'open' | 'full' | 'closed'>()
	/** The mode the person chose since a conversation's last request arrived. A reply still being
	 * made ready, or one resumed by itself, goes under it rather than under what the request named. */
	const personModes = new Map<string, PermissionMode>()
	/** Sign-ins made since this connection started. A sign-in kept here names no account to compare. */
	let signIns = 0
	/** The saved API keys and sign-ins, hashed: a conversation built under other ones is built again. */
	const savedKeysStamp = (): string =>
		createHash('sha256')
			.update(JSON.stringify([signIns, readStoredApiKeys(), readStoredGeminiApiKey()]))
			.digest('hex')
	/** The saved keys and sign-ins as of the last change this connection was told of. */
	let savedKeys: string | undefined
	/** How many times this connection was told to look at providers and sign-ins again. */
	let providerChanges = 0
	const screenVoiceCalls = new Map<string, AbortController>()
	const shell = createDesktopShell()
	const unstartedSkills = createConnectorSkillList()
	const CLAIMED_INPUT_MS = 1_000
	/** Past its legs, how long a live drag may take for the helper's checks and its watch after the release. */
	const LIVE_DRAG_GRACE_MS = 4_000
	/** A text's expiry bounds only when its typing may start. Once out, it has as long as the helper gives an
	 * input, so that it is not left half typed. */
	const LIVE_TEXT_GRACE_MS = 12_000
	/** The stop of each live input under way, or stopped before it arrived, by conversation and by the
	 * expiry the desktop gave it, which names it: one input of a session at a time is out. */
	const liveInputStops = new Map<string, Map<number, AbortController>>()
	/** The stop for that input, made if there is none. Stops of inputs that can no longer start go. */
	function liveInputStop(sessionId: string, expiresAt: number): AbortController {
		const stops = liveInputStops.get(sessionId) ?? new Map<number, AbortController>()
		liveInputStops.set(sessionId, stops)
		const now = Date.now()
		for (const [at, stop] of stops)
			if (stop.signal.aborted && at + CLAIMED_INPUT_MS < now) stops.delete(at)
		const stop = stops.get(expiresAt) ?? new AbortController()
		stops.set(expiresAt, stop)
		return stop
	}
	// Only a successful two-way negotiation can authorize a point. Never cache a target
	// or a coordinate, and invalidate in-flight requests on replacement or close.
	const liveScreens = new Map<
		string,
		{ id: string; accountId: string; lastExpiry: number; stop: AbortController; drafts: boolean }
	>()
	// The last screen cleared, for Escape to be read while its replacement is being opened.
	const clearedScreens = new Map<string, string>()
	// The account a conversation's voice session began on: a replacement resumes it on no other.
	const voiceAccounts = new Map<string, string>()
	function clearLiveScreen(id: string) {
		const screen = liveScreens.get(id)
		if (screen) clearedScreens.set(id, screen.id)
		screen?.stop.abort()
		liveScreens.delete(id)
		// What the last session clicked or typed into says nothing to the next.
		records.get(id)?.session.forgetLiveTargets?.()
		// An input under way stops with its screen; a stop kept for one that never came goes too.
		liveInputStops.delete(id)
	}
	// Only the trusted desktop can offer an insertion preview. No terminal
	// typing capability is added to ordinary ACP sessions or model tools.
	function canPreviewDraft(id: string): boolean {
		if (process.platform !== 'darwin' || !computerSessions.has(id)) return false
		try {
			const folder = runtimeOptions.sessionFolder?.(id) ?? bootstrapCtx.launchCwd ?? process.cwd()
			const { config } = (deps.refreshProjectContext ?? deps.resolveProjectContext)(
				bootstrapCtx,
				folder,
			)
			return (
				computerUseEnabled(config) &&
				config.computerUse?.foreground !== 'never' &&
				!config.computerUse?.deniedApps?.length
			)
		} catch {
			return false
		}
	}
	/**
	 * A project's Overview that has no open engine session yet (the app was just relaunched) still lists
	 * its threads: they are read from the saved records, and nothing is started. A thread that was
	 * working when the app closed reads as interrupted.
	 */
	const savedThreadEntriesOf = (sessionId: string) => {
		const chosen = runtimeOptions.projectContext?.().overview
		if (!chosen || chosen.sessionId !== sessionId) return undefined
		// The folder the threads are stored under is the conversation's own, not the granted folder it
		// was told to work in.
		const folder = records.get(sessionId)?.cwd ?? bootstrapCtx.launchCwd ?? process.cwd()
		const config = (deps.refreshProjectContext ?? deps.resolveProjectContext)(
			bootstrapCtx,
			folder,
		).config
		if (!coordinatorOn(config)) return undefined
		return {
			projectId: chosen.projectId,
			folder,
			entries: fileThreadStore(threadsFileFor(folder)).load(),
		}
	}
	// An open panel reads its thread every second: what Git says about a copy is kept for a few.
	const copyReads = new Map<string, { at: number; report: Promise<ThreadCopyReport> }>()
	const readThreadCopies = async (
		sessionId: string,
		childSessionId: string,
	): Promise<readonly ThreadCopyReport[] | undefined> => {
		const saved = savedThreadEntriesOf(sessionId)
		const named = childSessionId.startsWith(THREAD_ONLY_PREFIX)
			? childSessionId.slice(THREAD_ONLY_PREFIX.length)
			: undefined
		const entry = saved?.entries.find(
			(item) =>
				item.projectId === saved.projectId &&
				(named === undefined ? item.sessionId === childSessionId : item.name === named),
		)
		if (!saved || !entry?.copies?.length) return undefined
		const now = Date.now()
		return Promise.all(
			entry.copies.map((copy) => {
				const held = copyReads.get(copy.path)
				if (held && now - held.at < 4_000) return held.report
				const report = describeThreadCopy(copy, saved.folder)
				copyReads.set(copy.path, { at: now, report })
				return report
			}),
		)
	}
	const savedThreadRowsOf = (sessionId: string) => {
		const saved = savedThreadEntriesOf(sessionId)
		if (!saved) return []
		const { entries } = saved
		const views = new Map(savedThreadViews(entries, saved.projectId).map((v) => [v.name, v]))
		return entries.flatMap((entry) => {
			const view = views.get(entry.name)
			if (!view) return []
			const row = threadOnlyRow(entry, view)
			return [
				{
					sessionId: row.sessionId,
					status: row.status,
					startedAt: row.startedAt,
					...(row.completedAt !== undefined ? { completedAt: row.completedAt } : {}),
					...(row.latestActivity !== undefined ? { latestActivity: row.latestActivity } : {}),
					description: row.description,
					tokens: row.tokens,
					threadFields: row.threadFields,
					unopened: true as const,
				},
			]
		})
	}
	/**
	 * Whether the conversation has an agent at work, a project's thread or not, or a thread waiting
	 * to go on: closing the engine cuts it short.
	 */
	const workingAgentsOf = (session: {
		subagents?: { getSnapshot(): readonly { viewId: string; status: string; replayed?: boolean }[] }
		threadFields?(viewId: string): ThreadRowFields | undefined
		threadsWithoutConversation?(): readonly { status: string; threadFields: ThreadRowFields }[]
	}): boolean =>
		(session.subagents?.getSnapshot() ?? []).some((child) => {
			if (child.replayed) return false
			const thread = session.threadFields?.(child.viewId)
			if (thread?.paused) return false
			// One that waits for a limit has no turn going, and continues by itself.
			return (
				thread?.waitingForLimit === true ||
				child.status === 'starting' ||
				child.status === 'queued' ||
				child.status === 'working'
			)
		}) ||
		(session.threadsWithoutConversation?.() ?? []).some(
			(row) =>
				row.status !== 'completed' &&
				row.status !== 'failed' &&
				row.status !== 'cancelled' &&
				!row.threadFields.paused,
		)
	const contextTracker = createContextTracker()
	// What was read from disk for the context panel, until the next turn or shortening ends.
	const contextReads = new Map<
		string,
		{
			version: number
			lists: Awaited<ReturnType<typeof discoverContextLists>>
			files: Map<string, string>
		}
	>()
	// The tool servers that stopped the last conversation from starting in a folder. A session whose
	// server failed never exists, so this is the only place the reason survives for a settings page.
	const mcpFailures = new Map<string, readonly { name: string; reason: string; config: string }[]>()
	// Kept by session id, so a conversation loaded after the desktop sent its list still gets it.
	const heldAllows = new Map<string, readonly SessionAllow[]>()
	const mcpKey = (dir: string): string => {
		try {
			return canonicalProjectPath(dir)
		} catch {
			return dir
		}
	}
	/** What the settings tools read and write for a conversation in `cwd`. */
	const settingsContext = (cwd: string): AgentSettingsContext => ({
		cwd,
		...(runtimeOptions.desktopPreferences ? { desktop: runtimeOptions.desktopPreferences } : {}),
	})
	const liveInputs = new Map<string, LivePromptInbox>()
	const constructing = new Map<string, string>()
	/** Conversations whose worktree is being made or removed; see `withConversationClosed`. */
	const rebinding = new Set<string>()
	/** A conversation a live screen session began to open before any command needed it. */
	const prepared = new Map<string, Promise<AcpRuntimeRecord>>()
	const selections = new Map<string, Preferences>()
	// Auto is available when the user config has a `routing` block and the default when it also says
	// `model: auto`. This holds the person's choice per conversation: true after choosing Auto, false
	// after hand-picking a model. Never persisted into startup config.
	const autoChoices = new Map<string, boolean>()
	const autoAvailable = (config: { readonly routing?: unknown }, pal: boolean) =>
		config.routing !== undefined && !pal
	const autoIsActive = (
		sessionId: string | undefined,
		config: { readonly routing?: unknown; readonly model?: string },
		pal: boolean,
	) =>
		autoAvailable(config, pal) &&
		((sessionId ? autoChoices.get(sessionId) : undefined) ?? config.model === 'auto')
	// A switch that was not asked to be saved stays with its conversation, also when the
	// conversation is built again. Kept by installation, not by name (`pluginIdentity`).
	const pluginOverrides = new Map<string, Map<string, boolean>>()
	const selecting = new Set<string>()
	/**
	 * The approval settings of a paused turn, kept across a model change: choosing another model closes
	 * the live session but not the paused turn, and Retry on the new model needs the same settings.
	 */
	/** The provider and model each paused turn was last retried on, for naming what stopped it again. */
	const retriedOn = new Map<string, { provider: string; model: string }>()
	const retryCarry = new Map<string, AcpRuntimeRecord['retrySettings']>()
	/** Ends of workflows a conversation had not yet told the model when it was closed to be rebuilt. */
	const newsCarry = new Map<string, Map<string, string>>()
	/** The same for ends of background commands: the next message carries what they said. */
	const jobNotesCarry = new Map<string, string>()
	// Conversations an undo is writing into right now: no prompt may start under it.
	const undoing = new Set<string>()
	// Conversations a message was taken out of: the next turn reads them again, not a cached copy.
	const takenFrom = new Set<string>()
	// What an undo changed, for the model's next turn in that conversation. Keyed
	// by session, not record: a conversation undone cold has no record yet.
	const undoNotes = new Map<string, string[]>()
	// Cold undo stores of one conversation run one at a time: two stores over one
	// directory would each sweep and write from a stale picture of the other.
	const undoTails = new Map<string, Promise<void>>()
	const announceActivity = (
		sessionId: string,
		phase:
			| 'model'
			| 'computer-start'
			| 'computer-paused'
			| 'preparing'
			| 'tool-input'
			| 'attempt-dropped',
		line?: string,
	) => {
		if (runtimeOptions.computerUse === true)
			runtimeOptions.announce?.(ACTIVITY_NOTIFICATION, {
				sessionId,
				phase,
				...(line ? { line } : {}),
			})
	}
	/** The conversations whose browser is the app's pane, so their site questions are marked. */
	const paneSessions = new Set<string>()
	const observeActivity = (sessionId: string, event: SessionEvent) => {
		// Only the conversation's own steps: a delegated agent's say nothing of what this reply does.
		if (event.lineage) return
		const notice = turnNoticeOf(event)
		if (notice) runtimeOptions.announce?.(TURN_NOTICE_NOTIFICATION, { sessionId, ...notice })
		if (event.type === 'message_started') announceActivity(sessionId, 'model')
		if (event.type === 'message_completed') announceActivity(sessionId, 'preparing')
		// Two ends of a thought that no session update carries: a tool call has begun to be
		// written, and the attempt that was thinking has been thrown away.
		if (event.type === 'tool_input_started') announceActivity(sessionId, 'tool-input')
		if (event.type === 'provider_fallback' && event.restart)
			announceActivity(sessionId, 'attempt-dropped')
	}
	// The questions the agent puts to the person, for the desktop only: said to the app as a
	// notification, answered by an extension call (`answerQuestion`), closed when the turn stops.
	const questionRelay = runtimeOptions.announce
		? createQuestionRelay(runtimeOptions.announce)
		: undefined
	/** The mode a question raised now is judged by: the running reply's, or the last one's. */
	const reviewModeOf = (record: AcpRuntimeRecord | undefined) =>
		record?.liveMode?.mode ?? record?.lastMode
	const onQuestionOf = (
		sessionId: string,
		ask: Parameters<typeof questionsOverPermission>[1],
		signal: AbortSignal,
	) => {
		const onQuestion = routeQuestions(
			runtimeOptions.computerUse === true
				? questionsOverPermission(sessionId, ask, signal, () => {
						const mode = reviewModeOf(records.get(sessionId))
						return mode === 'bypass' || mode === 'auto'
					})
				: undefined,
			questionRelay?.forTurn(sessionId, signal),
		)
		return {
			...(onQuestion ? { onQuestion } : {}),
			...(runtimeOptions.clientOffers?.(QUESTION_ASIDE_CAPABILITY)
				? { onAsyncQuestions: () => {} }
				: {}),
			// A Pal's commands run on its own computer, which cannot reach a helper on this one.
			...(runtimeOptions.askSecret &&
			!records.get(sessionId)?.ownedPal &&
			runtimeOptions.clientOffers?.(SECRET_PROMPT_CAPABILITY)
				? {
						onSecret: ((request, gone) =>
							runtimeOptions.askSecret?.(sessionId, request, gone) ??
							Promise.resolve(undefined)) satisfies AskSecret,
					}
				: {}),
		}
	}
	/**
	 * A thread's question for the person, on a client that runs threads apart from the reply. It is
	 * put through the conversation, not through a reply's asker: it stays open when that reply ends
	 * or is stopped, a thread that waited or was resumed can ask too, and a standing yes given to it
	 * covers that thread alone. Undefined when this is not such a question.
	 */
	const threadAskOf = (
		sessionId: string,
		record: AcpRuntimeRecord,
		request: {
			readonly sessionId?: unknown
			readonly toolCalls: readonly (MustAskCall & {
				id: string
				name: string
				input: unknown
				isDestructive: boolean
			})[]
			readonly screenConsent?: true
			readonly reason?: string
			readonly signal?: AbortSignal
		},
	): (() => ReturnType<PermissionFn>) | undefined => {
		const put = runtimeOptions.askSession
		const teammate = record.threadsApart ? record.session.teammateAsking?.(request) : undefined
		if (!put || !teammate) return undefined
		return async () => {
			const unasked = unaskedUnderFullAccess(reviewModeOf(record), request.toolCalls)
			if (unasked) return unasked
			const toolCalls = await withPreviews(request.toolCalls, askerRootsOf(record, teammate), {
				askEveryCall: request.screenConsent === true,
				siteQuestions: paneSessions.has(sessionId) && nextActsInPane(record.session.browser),
				...(request.reason ? { reason: request.reason } : {}),
				browser: (call) =>
					record.session.describeBrowserCall?.(call.name, call.input) ?? Promise.resolve(undefined),
				computer: (call) =>
					record.session.describeComputerUseCall?.(call.name, call.input, request.signal) ??
					Promise.resolve(undefined),
				settingChange: (call) =>
					call.name === SET_SETTING_TOOL
						? describeAgentChange(settingsContext(record.folder), call.input)
						: undefined,
			})
			// The same calls the chat's own standing yes leaves to the person are left to them here.
			if (
				record.threadAllows?.has(teammate.instance) &&
				!toolCalls.some((call) => call.alwaysAsk === true)
			)
				return { kind: 'approve' }
			const closes = [request.signal, teammate.signal].filter((entry) => entry !== undefined)
			let outcome: Awaited<ReturnType<typeof put>>
			try {
				outcome = await put({
					sessionId,
					teammate: {
						name: teammate.name,
						team: teammate.team,
						...(teammate.title ? { title: teammate.title } : {}),
						...(request.sessionId ? { sessionId: String(request.sessionId) } : {}),
						detached: true,
					},
					...(closes.length ? { signal: AbortSignal.any(closes) } : {}),
					toolCalls,
				})
			} catch {
				// Taken back, or no connection to ask over. The call is not run.
				return { kind: 'reject', feedback: NOBODY_ASKED_FEEDBACK }
			}
			const answeredBy = personOf(record)
			const by = answeredBy ? { answeredBy } : {}
			if (outcome.kind === 'approve') return { kind: 'approve', ...screenScope(outcome), ...by }
			if (outcome.kind === 'approve_all') {
				record.threadAllows ??= new Set()
				record.threadAllows.add(teammate.instance)
				return { kind: 'approve', ...by }
			}
			return {
				kind: 'reject',
				...(outcome.feedback ? { feedback: outcome.feedback } : {}),
				...(outcome.declined ? { declined: outcome.declined } : {}),
				...by,
			}
		}
	}
	/**
	 * The question a server the person runs from the Browser pane may need. It belongs to no reply,
	 * so it goes through the conversation and stays on screen until it is answered.
	 */
	const personRunAsk =
		(sessionId: string, record: AcpRuntimeRecord): PermissionFn =>
		async (request) => {
			const put = runtimeOptions.askSession
			if (!put) return { kind: 'reject', feedback: NOBODY_ASKED_FEEDBACK }
			let outcome: Awaited<ReturnType<typeof put>>
			try {
				outcome = await put({
					sessionId,
					outsideTurn: true,
					toolCalls: await withPreviews(request.toolCalls, askerRootsOf(record, undefined), {}),
				})
			} catch {
				return { kind: 'reject', feedback: NOBODY_ASKED_FEEDBACK }
			}
			const answeredBy = personOf(record)
			const by = answeredBy ? { answeredBy } : {}
			if (outcome.kind === 'approve') return { kind: 'approve', ...by }
			if (outcome.kind === 'approve_all') return { kind: 'approve-all', ...by }
			return {
				kind: 'reject',
				...(outcome.feedback ? { feedback: outcome.feedback } : {}),
				...by,
			}
		}
	const offersPlanApproval = () =>
		questionRelay !== undefined && runtimeOptions.clientOffers?.(PLAN_APPROVAL_CAPABILITY) === true
	const applyPermissionMode = async (
		record: AcpRuntimeRecord,
		turn: NonNullable<AcpRuntimeRecord['liveMode']>,
		mode: PermissionMode,
	) => {
		assertModeAllowed(record, mode)
		turn.mode = mode
		await record.session.setPermissionMode?.(mode)
	}
	const planOptionsOf = (sessionId: string, record: AcpRuntimeRecord, signal: AbortSignal) => {
		const relay = questionRelay
		if (!relay || !offersPlanApproval() || record.ownedPal) return {}
		const bypassAvailable = () =>
			bypassOptedIn(record.permissionSettings) &&
			!launchRefusal('bypass', { settings: record.permissionSettings })
		const onPlanExit: NonNullable<SendOptions['onPlanExit']> = (request, callerSignal) => {
			const turn = record.liveMode
			if (!turn || turn.mode !== 'plan') return Promise.resolve({ kind: 'keep-planning' })
			return relay.planApproval(sessionId, signal, async (mode) => {
				if (record.liveMode !== turn || turn.mode !== 'plan')
					throw new Error('This conversation is no longer planning.')
				await applyPermissionMode(record, turn, mode)
				personModes.set(sessionId, mode)
			})(
				{
					...request,
					bypassAvailable: bypassAvailable(),
					autoAvailable:
						record.session.autoMode?.available === true &&
						!launchRefusal('classify', { settings: record.permissionSettings }),
				},
				callerSignal,
			)
		}
		return { onPlanExit, bypassAvailable }
	}
	const titleFeed = runtimeOptions.announce
		? createTitleFeed({
				notify: runtimeOptions.announce,
				sideModel: (id) => records.get(id)?.session.sideModel,
				hasTitle: async (id) => {
					const record = records.get(id)
					if (!record?.conversations || record.ownedPal) return true
					const target = await deps.resolveSession(id)
					const titles = await titlesOf(record.conversations, target.sessionId)
					return heldNames.has(id) || titles.named !== undefined || titles.generated !== undefined
				},
				idle: (id) => records.get(id)?.route === undefined,
				save: async (id, title) => {
					const record = records.get(id)
					if (!record?.conversations) return
					const target = await deps.resolveSession(id)
					await recordGeneratedTitle(record.conversations, target.sessionId, title)
				},
			})
		: undefined
	const pullRequestLinks = createPullRequestLinks({
		...(runtimeOptions.announce ? { notify: runtimeOptions.announce } : {}),
		save: async (id, link) => {
			// Recorded for the app's sidebar; another client of this gateway is left as it was.
			if (!runtimeOptions.announce) return
			const record = records.get(id)
			if (!record?.conversations) return
			const target = await deps.resolveSession(id)
			await linkConversationToPullRequest(record.conversations, target.sessionId, link)
		},
	})
	// Names chosen while a reply was running, written when it ends (see `CliAcpRuntime.holdName`) and
	// kept in the Namzu home until then, so a host that exits first does not lose one.
	const heldNames = createHeldNames({
		home: () => resolveNamzuHome(),
		save: async (sessionId, name) => {
			const open = records.get(sessionId)?.conversations
			const target = await deps.resolveSession(sessionId)
			if (open) {
				await setTitle(open, target.sessionId, name.title)
				return
			}
			const state = await (deps.openSessions ?? openSessions)(name.cwd, {
				stateRoot: resolveNamzuHome(),
			})
			try {
				await setTitle(state, target.sessionId, name.title)
			} finally {
				closeSessions(state)
			}
		},
		warn: (facts) =>
			cliLogger().warn('Could not save a conversation name', {
				'namzu.session.id': facts.sessionId,
				'namzu.session.rename.step': facts.step,
				'namzu.session.rename.error': facts.error,
			}),
	})
	const saveHeldName = async (sessionId: string): Promise<void> => {
		await heldNames.flush(sessionId)
	}
	const catalogueController = new AbortController()
	const catalogueRequests = new Map<string, ReturnType<typeof listModelsAs>>()
	/** One provider's model list, asked with the sign-in of `account` (the usual one when absent). */
	const listModelsAs = async (detected: DetectedProvider, account: string | undefined) => {
		let asked: DetectedProvider
		try {
			asked = await detectedForAccount(detected, account, {
				signal: catalogueController.signal,
			})
		} catch (error) {
			if (!(error instanceof AccountUnavailableError)) throw error
			const listing: ModelListing = {
				kind: 'failed',
				reason: error.message,
				failure: 'credential-unavailable',
				cause: 'rejected',
			}
			return { listing, asked: detected }
		}
		const listing = await (deps.describeModels ?? describeProviderModels)(
			asked.entry.id,
			asked,
			catalogueController.signal,
		)
		return { listing, asked }
	}
	let probePromise: ReturnType<typeof probeAgentSession> | undefined
	/** A key, sign-in or endpoint changed: what was discovered is read again. */
	const providersChanged = (): void => {
		probePromise = undefined
		catalogueRequests.clear()
		savedKeys = savedKeysStamp()
		providerChanges++
	}
	let closed = false
	// The record whose event `toAcpSessionUpdate` is presenting RIGHT NOW —
	// set only for the synchronous span of one `record.route(event)` call
	// (see `gateway.prompt`), never for a whole turn, so two turns in flight
	// at once cannot read each other's record while presenting their own
	// event.
	let activeRecord: AcpRuntimeRecord | undefined
	const assertLiveOwner = (
		sessionId: string,
		inbox: LivePromptInbox,
		scope?: CliSessionScope,
	): void => {
		if (closed || records.get(sessionId) !== inbox.record)
			throw new Error('This live prompt owner is no longer available.')
		const trust = deps.decideTrust({ cwd: inbox.record.cwd, trustFlag: false })
		if (!trust.allowed || trust.cwd !== inbox.record.cwd || resolveNamzuHome() !== inbox.root)
			throw new Error('This live prompt no longer owns the trusted project and application home.')
		if (scope) {
			const admitted = inbox.record.conversations
			if (
				!admitted ||
				scope.root !== admitted.root ||
				scope.projectRoot !== admitted.projectRoot ||
				scope.projectId !== admitted.projectId ||
				scope.tenantId !== admitted.tenantId ||
				scope.topicId !== admitted.topicId ||
				scope.paths.home !== admitted.paths.home ||
				scope.paths.slug !== admitted.paths.slug
			)
				throw new Error('This live prompt does not belong to the admitted session scope.')
		}
	}
	const presenter: ToolPresenter = {
		holds: (toolName) => activeRecord?.session.presenter.holds?.(toolName) ?? true,
		presentCall: (toolName, input) =>
			activeRecord?.session.presenter.presentCall(toolName, input) ?? {
				kind: 'generic',
				label: genericLabel(input) || toolName,
			},
		presentResult: (toolName, input, result) =>
			activeRecord?.session.presenter.presentResult(toolName, input, result) ?? {
				kind: 'generic',
				label: genericLabel(input) || toolName,
			},
	}

	// One clean-up of dictated text per discovery and default, so a model list is read once.
	let dictationCleanup: { probe: unknown; key: string; run: DictationCleanup } | undefined
	const sharedProbe = () => {
		if (!probePromise) {
			probePromise = deps.probe().catch((error) => {
				probePromise = undefined
				throw error
			})
		}
		return probePromise
	}
	/** Which account sign-in a discovery chose, or `undefined` when it found none. */
	const chosenSignIn = (detected: readonly DetectedProvider[]): string | undefined => {
		const codex = detected.find(({ entry }) => entry.id === 'codex')?.codex
		return codex ? `${codex.origin}:${codex.accountId}` : undefined
	}
	const hasProvider = (probe: Awaited<ReturnType<typeof probeAgentSession>>, provider: string) =>
		probe.detected.some(({ entry }) => entry.id === provider)
	/** Which credential discovery gives a provider: its source, and the account where one is named. */
	const signInOf = (detected: readonly DetectedProvider[], provider: string): string => {
		const found = detected.find(({ entry }) => entry.id === provider)
		if (!found) return 'missing'
		const file = found.source?.kind === 'codex-file' ? found.source.path : undefined
		return JSON.stringify([
			found.source?.kind,
			found.codex ? [found.codex.origin, found.codex.accountId, file] : null,
			found.oauth ? [found.oauth.origin, found.oauth.sourcePath] : null,
		])
	}
	/** The saved default's provider, when discovery has other services but not that one. */
	const savedProviderGone = (
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		saved: Preferences,
	): string | undefined => {
		const id = saved.providers[0]?.id
		return id !== undefined &&
			probe.detected.length > 0 &&
			!hasProvider(probe, id) &&
			// An account needs no usual sign-in: the conversation stays on it.
			!accountUsable(accountPin(saved, id).account)
			? id
			: undefined
	}
	/**
	 * The account `provider` is asked with: the one the conversation names, and where discovery has
	 * no usual sign-in for it, the one the saved choice names.
	 */
	const pinFor = (
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		preferences: Preferences | null | undefined,
		provider: string,
	) => {
		const named = accountPin(preferences, provider)
		return named.account || hasProvider(probe, provider)
			? named
			: accountPin(probe.preferences, provider)
	}
	/** What discovery has for `provider`, or the account that serves it where there is no usual sign-in. */
	const providerEntry = async (
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		preferences: Preferences | null | undefined,
		provider: string,
	): Promise<DetectedProvider | undefined> =>
		probe.detected.find(({ entry }) => entry.id === provider) ??
		(
			await accountOnlyProviders(probe.detected, [pinFor(probe, preferences, provider).account], {
				signal: catalogueController.signal,
			})
		)[0]
	// A provider missing from a finished discovery is not taken as the answer at once: a
	// credential file read at a bad moment (locked by another process, caught mid-rename) looks
	// exactly like a sign-in that is not there. The discovery is made again, a bounded number of
	// times, and only a provider still missing after that is reported missing. The last answer
	// stands for a while so a provider that is really absent does not cost a discovery per call.
	const PROBE_RECHECK_COOLDOWN_MS = 5_000
	const probeRechecked = new Map<string, number>()
	const storedSignInState = (provider: string) =>
		provider === 'anthropic'
			? inspectStoredSubscriptionCredential()
			: provider === 'codex'
				? inspectStoredCodexCredential()
				: 'absent'
	/** A borrowed sign-in chosen while the one saved in Namzu is there but cannot be read. */
	const standsIn = (
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		provider: string,
	): boolean => {
		const found = probe.detected.find(({ entry }) => entry.id === provider)
		const borrowed =
			found?.codex?.origin === 'codex-file' ||
			found?.oauth?.origin === 'keychain' ||
			found?.oauth?.origin === 'claude-file'
		return borrowed && storedSignInState(provider) === 'unreadable'
	}
	/**
	 * Whether a conversation's client holds another key or sign-in than would be used for it now.
	 * Discovery is made again only after this connection was told something changed, or while a
	 * saved sign-in stays unread; one that cannot be established counts as changed.
	 */
	const signInBehind = async (record: AcpRuntimeRecord): Promise<boolean> => {
		if (savedKeys !== undefined && record.keysStamp !== savedKeys) return true
		const at = record.signIn
		const changes = providerChanges
		if (at.changes === changes && !at.unresolved) return false
		if (at.unresolved) probePromise = undefined
		let probe: Awaited<ReturnType<typeof probeAgentSession>>
		try {
			probe = await sharedProbe()
		} catch {
			return true
		}
		if (signInOf(probe.detected, record.provider) !== at.identity) return true
		at.changes = changes
		at.unresolved &&= standsIn(probe, record.provider)
		return false
	}
	const signInRefusal = (computerSession = false): Error =>
		engineFailure(
			'sign-in-changed',
			computerSession
				? 'You signed in again, and computer use here is still on the sign-in before it. Start it again to go on.'
				: 'You signed in again, and this conversation still has work running under the sign-in before it. Stop that work or let it finish, then send again.',
		)
	const probeFor = async (provider: string) => {
		let probe = await sharedProbe()
		// A saved account needs no usual sign-in, so none is looked for again.
		if (hasProvider(probe, provider)) return probe
		if (accountUsable(accountPin(probe.preferences, provider).account)) return probe
		const last = probeRechecked.get(provider)
		if (last !== undefined && Date.now() - last < PROBE_RECHECK_COOLDOWN_MS) return probe
		for (const wait of deps.probeRetryDelaysMs ?? [250, 750]) {
			if (closed) return probe
			if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
			probePromise = undefined
			catalogueRequests.clear()
			try {
				probe = await sharedProbe()
			} catch {
				// The answer already held stands; the next call asks again.
				continue
			}
			if (hasProvider(probe, provider)) {
				probeRechecked.delete(provider)
				return probe
			}
		}
		// A stored sign-in that is there (or may be) while discovery still misses it: the read that
		// failed may have been the last one to fail. One more fresh discovery, then the answer stands.
		if (storedSignInState(provider) !== 'absent' && !closed) {
			probePromise = undefined
			catalogueRequests.clear()
			try {
				probe = await sharedProbe()
			} catch {
				// The answer already held stands.
			}
			if (hasProvider(probe, provider)) {
				probeRechecked.delete(provider)
				return probe
			}
		}
		probeRechecked.set(provider, Date.now())
		return probe
	}
	// "Not set up" is for a provider with no credential at all. A stored sign-in that is there
	// but cannot be read right now says so, so the person tries again rather than signing up anew.
	const providerMissing = (provider: string): Error => {
		// A sign-in that reads fine now but that discovery still missed is not "not set up" either.
		if (storedSignInState(provider) !== 'absent') {
			const name = provider === 'anthropic' ? 'Claude' : 'ChatGPT'
			return new Error(
				`Your ${name} sign-in could not be read right now. Try again, or sign in again.`,
			)
		}
		if (provider === 'anthropic' && ownerSignInFileIsBlank())
			return new Error(
				'The Claude sign-in on this computer has expired. This provider is not configured until you sign in to Claude again.',
			)
		return new Error('This provider is not configured. Set it up in Namzu first.')
	}
	/** The worktree of a conversation that has one, checked: see `conversationCopy`. */
	const copyOf = async (cwd: string, sessionId: string) => {
		// A host with no conversation storage has no recorded worktree.
		if (!deps.openSessionScope && !deps.openSessions) return undefined
		const reading = await openReadScope(cwd, resolveNamzuHome())
		try {
			const target = await deps.resolveSession(sessionId)
			return await conversationCopy(
				cwd,
				reading.state.paths.sessionDir({ sessionId: target.sessionId }),
			)
		} catch (error) {
			if (error instanceof ConversationCheckoutError && error.missing)
				throw engineFailure('worktree-missing', error.message)
			throw error
		} finally {
			reading.close()
		}
	}
	/** The folder a conversation of a project works in: its own where it moved, else the project's. */
	const conversationFolder = async (cwd: string, sessionId: string | undefined) => {
		const record = sessionId ? records.get(sessionId) : undefined
		if (record && record.cwd !== cwd)
			throw new Error('This conversation belongs to another project.')
		return record?.folder ?? (sessionId ? (await copyOf(cwd, sessionId))?.folder : undefined) ?? cwd
	}
	const openReadScope = async (cwd: string, root: string) => {
		if (deps.openSessionScope)
			return { state: await deps.openSessionScope(cwd, { stateRoot: root }), close: () => {} }
		// An embedding's existing storage seam must not silently switch homes.
		if (deps.openSessions) {
			const state = await deps.openSessions(cwd)
			return { state, close: () => closeSessions(state) }
		}
		return { state: await openSessionScope(cwd, { stateRoot: root }), close: () => {} }
	}
	const assertReadTrust = (cwd: string, state: CliSessionScope) => {
		const current = deps.decideTrust({
			cwd,
			trustFlag: false,
			trusted: (dir) => isTrustedAtStateRoot(dir, state.root),
		})
		if (!current.allowed) throw new Error(current.message ?? 'Trust this folder first.')
		if (current.cwd !== cwd)
			throw new Error('The project changed while its conversation scope was opening.')
	}
	/** The model a scheduled run of this conversation ran on, when it is one. */
	const scheduledRunModel = (sessionId: string | undefined) =>
		sessionId ? readRunModel(schedulePaths(resolveNamzuHome()), sessionId) : undefined
	/** The service name a person reads for a provider id. */
	const serviceLabel = (id: string) =>
		id === 'anthropic' ? 'Claude' : id === 'codex' ? 'ChatGPT' : id
	const preferencesFor = async (
		sessionId: string | undefined,
		probe: Awaited<ReturnType<typeof probeAgentSession>>,
		cwd = process.cwd(),
		fallback = false,
	) => {
		const selected = sessionId ? selections.get(sessionId) : undefined
		if (selected) return selected
		// A scheduled run opened later continues on the model it ran on, while that service is
		// signed in; when it is not, the turn is refused (see `runTurn`), never moved to another one.
		const ran = scheduledRunModel(sessionId)
		if (ran && probe.detected.some(({ entry }) => entry.id === ran.provider)) {
			const basis = probe.preferences ?? defaultPrefs(probe.detected)
			return {
				...(basis ?? { version: 3, subagents: { active: [] } }),
				providers: [
					{ id: ran.provider as never, ...(ran.model ? { model: ran.model } : {}) },
					...(basis?.providers.slice(1).filter((item) => item.id !== ran.provider) ?? []),
				],
			} satisfies Preferences
		}
		const saved = probe.preferences
		// A saved default that discovery no longer finds (a sign-in that expired) must not be what a
		// conversation opens on: it opens on the first service that is there, and the status says so.
		// Only the desktop app shows the notice that says so; any other client keeps the refusal.
		const gone =
			fallback && runtimeOptions.computerUse === true && saved
				? savedProviderGone(probe, saved)
				: undefined
		const base = gone ? defaultPrefs(probe.detected) : (saved ?? defaultPrefs(probe.detected))
		const binding = sessionId ? await deps.palBinding?.(cwd, sessionId) : null
		if (!binding?.definition.model) return base
		const profile = binding.definition.model
		const entry = probe.detected.find(({ entry }) => entry.id === profile.provider)?.entry
		if (!entry) throw new Error('This Pal provider is not configured. Set it up in Namzu first.')
		// Read from the Pal on every call, never cached in `selections`: the Pal's model is the
		// source of truth for its conversation until the person picks another one by hand there.
		return {
			...(base ?? { version: 3, subagents: { active: [] } }),
			providers: [{ id: entry.id, model: profile.model }],
		} satisfies Preferences
	}

	const ensureSession = async (
		sessionId: string,
		requestedCwd: string,
		signal: AbortSignal,
		localTurn?: 'selection' | 'launch',
	): Promise<AcpRuntimeRecord> => {
		signal.throwIfAborted()
		if (closed)
			throw engineFailure(
				'connection-closed',
				'Namzu lost its connection to this conversation. Try again, or restart Namzu if it keeps happening.',
			)

		// This is the first project-aware operation. Session creation and the
		// protocol handshake remain credential-free and do not read the target.
		const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
		if (!trust.allowed)
			throw engineFailure(
				'folder-not-trusted',
				trust.message ?? 'Trust this folder first, then send again.',
			)
		const cwd = trust.cwd
		const palBinding = await deps.palBinding?.(cwd, sessionId)
		if (palBinding?.pal.paused) throw new Error('This Pal is paused.')
		if (selecting.has(sessionId)) throw new Error('Wait for the model change to finish.')
		// A cold undo read or write in flight owns the directory; its own store is
		// released before a live one is opened over it.
		await undoTails.get(sessionId)
		if (undoing.has(sessionId)) throw new Error('Wait for the undo to finish.')
		const computer = computerSessions.get(sessionId)
		if (computer === 'closed') throw new Error('This computer session has ended.')
		// Its worktree is being made or removed: not to be opened in the meantime.
		if (rebinding.has(sessionId))
			throw engineFailure(
				'conversation-opening',
				'This conversation is still opening. Wait a moment, then try again.',
			)
		const existing = records.get(sessionId)
		if (existing) {
			if (existing.cwd !== cwd) {
				throw engineFailure(
					'conversation-in-other-folder',
					'This conversation is already open in another folder. Open it again from the sidebar.',
				)
			}
			// Its worktree is looked at again before anything new starts in it.
			if (!existing.route && existing.folder !== existing.cwd) await copyOf(cwd, sessionId)
			// A reply that is running keeps what it began with.
			if (existing.route || !(await signInBehind(existing))) return existing
			// Nothing new goes out on the old sign-in: built again, or refused while work runs.
			// Those kept beside a paused or failed reply end with the sign-in they were started under.
			if (!computer) await existing.session.endCutReplyAgents?.()
			if (records.get(sessionId) === existing) {
				if (computer || hasRunningWork(existing)) throw signInRefusal(Boolean(computer))
				if (selecting.has(sessionId) || undoing.has(sessionId))
					throw new Error('Wait for the model change to finish.')
				await retireToRebuild(sessionId, existing)
			}
			return ensureSession(sessionId, requestedCwd, signal, localTurn)
		}
		// The first command of a live screen session waits for the opening that session began, rather
		// than failing; should that opening fail, the command opens the conversation itself.
		const opening = prepared.get(sessionId)
		if (opening && constructing.get(sessionId) === cwd) {
			try {
				return await waitForOperation(opening, signal)
			} catch (error) {
				signal.throwIfAborted()
				if (records.has(sessionId) || constructing.has(sessionId)) throw error
				return ensureSession(sessionId, requestedCwd, signal, localTurn)
			}
		}
		if (constructing.has(sessionId)) {
			throw engineFailure(
				'conversation-opening',
				'This conversation is still opening. Wait a moment, then try again.',
			)
		}
		constructing.set(sessionId, cwd)
		const carriedRetry = retryCarry.get(sessionId)

		const construction = (async (): Promise<AcpRuntimeRecord> => {
			let candidate: AcpLiveSession | undefined
			let conversationState: Awaited<ReturnType<typeof openSessions>> | undefined
			let releaseCopy: (() => Promise<void>) | undefined
			const closeCandidate = async () => {
				const owned = candidate
				candidate = undefined
				try {
					if (owned) await owned.close()
				} finally {
					await releaseCopy?.()
					releaseCopy = undefined
					if (conversationState) closeSessions(conversationState)
					conversationState = undefined
				}
			}
			try {
				// Read before the provider is made: a key replaced meanwhile still rebuilds.
				const keysStamp = savedKeysStamp()
				// A conversation with a worktree of its own works there and reads what is committed
				// from it. `cwd` stays the project: its history, its place and the person's answers.
				const copy = computer || palBinding ? undefined : await copyOf(cwd, sessionId)
				const folder = copy?.folder ?? cwd
				if (copy) {
					// What the project folder already ran is noted before the copy is judged.
					try {
						;(deps.refreshProjectContext ?? deps.resolveProjectContext)(bootstrapCtx, cwd)
					} catch {
						// Settings there that cannot be read do not keep the copy from opening.
					}
					releaseCopy = await holdConversationCheckout(cwd, copy.checkout, sessionId, folder)
				}
				const projectCtx = (deps.refreshProjectContext ?? deps.resolveProjectContext)(
					bootstrapCtx,
					folder,
				)
				warnLegacyMcpPermissionNames(projectCtx.config.permissions)
				warnBroadAllowRules(folder, cliLogger())
				const permissions = compilePermissionLayers(
					permissionLayersOf(projectCtx.config),
					projectCtx.config.permissionChecks,
				)
				if (permissions.diagnostics.length > 0) {
					throw new Error(
						permissions.diagnostics
							.map((diagnostic) => {
								const where = diagnostic.pattern
									? `permissions.${diagnostic.tool}."${diagnostic.pattern}"`
									: `permissions.${diagnostic.tool}`
								return `${where}: ${diagnostic.message}`
							})
							.join('\n'),
					)
				}

				let probe = await sharedProbe()
				signal.throwIfAborted()
				if (closed)
					throw engineFailure(
						'connection-closed',
						'Namzu lost its connection while this conversation was opening. Try again.',
					)
				const changesSeen = providerChanges
				let prefs = await preferencesFor(sessionId, probe, cwd)
				let primary = prefs?.providers[0]
				// The saved choice names a provider the first discovery did not find: look again
				// before opening the conversation on something else.
				if (primary && !hasProvider(probe, primary.id)) {
					probe = await probeFor(primary.id)
					signal.throwIfAborted()
					prefs = await preferencesFor(sessionId, probe, cwd, true)
					primary = prefs?.providers[0]
				}
				if (!prefs || !primary) {
					throw engineFailure(
						'no-provider',
						'Namzu has no AI service set up on this computer yet. Add a key or sign in to one in Settings, then send again.',
					)
				}

				// A sign-in saved here that cannot be read looks like none, and a borrowed one takes
				// its place. Just after a sign-in that would send through the account before it.
				let unresolved = !primary.account && standsIn(probe, primary.id)
				if (unresolved && changesSeen > 0) {
					for (const wait of deps.probeRetryDelaysMs ?? [250, 750]) {
						if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
						probePromise = undefined
						probe = await sharedProbe()
						unresolved = standsIn(probe, primary.id)
						if (!unresolved) break
					}
					signal.throwIfAborted()
					if (unresolved)
						throw engineFailure(
							'sign-in-unreadable',
							'The sign-in saved in Namzu could not be read just now, so nothing was sent with another one. Send again.',
						)
				}

				const target = await deps.resolveSession(sessionId)
				signal.throwIfAborted()
				if (closed)
					throw engineFailure(
						'connection-closed',
						'Namzu lost its connection while this conversation was opening. Try again.',
					)
				if (!computer) conversationState = await deps.openSessions?.(cwd)
				// What a tool made here still names after the record takes the handle over.
				const openedState = conversationState
				const palRuntime = palBinding ? await deps.palRuntime?.() : undefined
				if (palBinding && !palRuntime) throw new Error('This Pal runtime is unavailable.')
				signal.throwIfAborted()
				const routeOwner: { current?: AcpRuntimeRecord } = {}
				// A reply paused before the engine restarted is retried as it was sent.
				const keptRetry =
					carriedRetry ??
					(conversationState
						? readRetrySettings<NonNullable<AcpRuntimeRecord['retrySettings']>>(
								retrySettingsFile(conversationState.paths, target.sessionId),
							)
						: undefined)
				const palEnvironment =
					palBinding && palRuntime
						? palSessionEnvironment(palRuntime, palBinding.definition, sessionId)
						: undefined
				// A shell tab of the person's is theirs on this machine: not for a Pal, nor for a
				// conversation that works a computer.
				const readShellTab =
					!palEnvironment && !computer && runtimeOptions.clientOffers?.(SHELL_TAB_CAPABILITY)
						? runtimeOptions.readShellTab
						: undefined
				// A task noticed beside the one given, offered where the app can start it.
				const suggestsTasks =
					!palEnvironment && runtimeOptions.clientOffers?.(TASK_SUGGESTION_CAPABILITY) === true
				// The app's conversation list and panes, asked for in words.
				const askApp =
					!palEnvironment && !computer && runtimeOptions.clientOffers?.(APP_ACTIONS_CAPABILITY)
						? runtimeOptions.askApp
						: undefined
				// The browser tools, for the desktop only and never beside a Pal's own
				// computer: the same host, profile and site rules the terminal uses,
				// started on the first browser call and closed with the session.
				const browserConfig = projectCtx.config.browser
				const browserSites =
					runtimeOptions.computerUse === true && !palEnvironment && browserConfig?.enabled !== false
						? compileBrowserSites(browserConfig?.sites)
						: undefined
				// Reading a page by its origin, asked for only of an app that lets the tabs the person
				// opened be read. The answer about a page is the browser's, once there is one.
				const pageReads: PageReads = {}
				// A browser set to never show a window is its own, not the pane.
				const personPages =
					runtimeOptions.browserPane?.personTabs() === true && browserConfig?.headless !== 'always'
				if (personPages) paneSessions.add(sessionId)
				else paneSessions.delete(sessionId)
				const siteRules = (sites: BrowserSitesConfig | undefined) => [
					...(personPages
						? [
								...browserReadRules(
									sites,
									(tab, origin) => pageReads.mayRead?.(tab, origin) === true,
								),
								...browserActRules(
									sites,
									(tab, origin) => pageReads.mayAct?.(tab, origin) === true,
								),
							]
						: []),
					...compileBrowserSites(sites).rules,
				]
				// What the person's settings turn on, from one function for every host: the desktop app
				// answers questions and shows the screen; any other client has no card to ask on, so
				// anything that needs a person is refused there. A Pal has its own computer. Re-read at
				// the top of every turn, so a change in Settings applies from the next message.
				const host = palEnvironment
					? HOSTS.pal
					: runtimeOptions.computerUse === true
						? HOSTS.acpDesktop
						: HOSTS.acpBare
				const liveConfig = () =>
					(deps.refreshProjectContext ?? deps.resolveProjectContext)(bootstrapCtx, folder).config
				const capabilityOptions = capabilityOptionsFromConfig(projectCtx.config, host, liveConfig)
				const heldForeground =
					capabilityOptions.readForegroundPolicy &&
					heldForTheTurn(capabilityOptions.readForegroundPolicy, ['never', 'ask', 'allow'])
				const heldBrowserWindows =
					capabilityOptions.readBrowserWindows &&
					heldForTheTurn(capabilityOptions.readBrowserWindows, ['look', 'ask', 'act'])
				const heldOutsideRoot = heldForTheTurn<'refuse' | 'ask'>(() => {
					try {
						return liveConfig().permissionSettings?.outsideRoot === 'refuse' ? 'refuse' : 'ask'
					} catch {
						// A config file that cannot be read just now changes nothing.
						return 'ask'
					}
				}, ['refuse', 'ask'])
				// The denied applications of the reply that is running: a name added applies at once, one
				// taken off from the next message, also for a conversation that is never built again.
				const savedDeniedApps = (): readonly string[] | undefined => {
					try {
						return liveConfig().computerUse?.deniedApps ?? []
					} catch {
						// A config file that cannot be read just now takes no name off the list.
						return undefined
					}
				}
				let deniedApps: readonly string[] = projectCtx.config.computerUse?.deniedApps ?? []
				// The project this conversation is the Overview of, as the app last said, or nothing.
				const overviewProjectOf = () => {
					const context = runtimeOptions.projectContext?.()
					const chosen = context?.overview
					if (!chosen || (chosen.sessionId !== sessionId && chosen.sessionId !== target.sessionId))
						return undefined
					return {
						id: chosen.projectId,
						name: chosen.projectName,
						...(context?.brief ? { goal: context.brief } : {}),
						...(chosen.folderless ? { folderless: true } : {}),
					}
				}
				// A conversation in the app's chats folder has no project: it gets its own empty working
				// folder and its own memory, inside its session folder. One that began earlier keeps the
				// shared folder and memory it always had.
				const chatScope =
					conversationState && !palBinding && isDesktopChatFolder(cwd)
						? chatConversationScope({
								sessionDir: conversationState.paths.sessionDir({ sessionId: target.sessionId }),
								sessionMemoryDir: conversationState.paths.sessionMemoryDir({
									sessionId: target.sessionId,
								}),
								hasLog: existsSync(
									conversationState.paths.sessionLog({ sessionId: target.sessionId }),
								),
							})
						: undefined
				const workspace = chatScope?.workspace ?? folder
				// The app launches the host with the project's folders and sends the list again
				// whenever it changes. Once sent, that list is the whole of it, so a folder taken
				// away does not come back from the launch arguments.
				const launchFolders = [
					...new Set(
						sentProjectFolders(cwd) ??
							(runtimeOptions.addDirs ?? []).flatMap((dir) => {
								const found = resolveAddDirs([dir], cwd, '/')
								return 'dirs' in found ? found.dirs : []
							}),
					),
				]
				const threadsApart = Boolean(
					runtimeOptions.clientOffers?.(THREADS_APART_CAPABILITY) &&
						runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY),
				)
				// The whole set as the files have it now, absent keys included: a language or a time
				// zone the person cleared stops being asked for. A session keeps what it is given only
				// when that names something.
				applyPromptSettings(promptSettingsFromOptions(projectCtx.config))
				// The person can move a project's own conversation into a worktree; so can the model,
				// when they ask it to, with an app that makes the move after the reply.
				const worktreeMove =
					host === HOSTS.acpDesktop &&
					!computer &&
					!palBinding &&
					!copy &&
					!chatScope &&
					!isDesktopChatFolder(cwd) &&
					!overviewProjectOf() &&
					conversationState !== undefined &&
					runtimeOptions.announce !== undefined &&
					runtimeOptions.clientOffers?.(WORKTREE_MOVE_CAPABILITY) === true &&
					isTrustedAtStateRoot(cwd, conversationState.root) &&
					(await canMoveIntoWorktree(cwd))
				candidate = await deps.createSession(prefs, probe.detected, {
					...(worktreeMove ? { allowWorktreeMove: true } : {}),
					...(chatScope ? { memoryDirectory: chatScope.memoryDirectory } : {}),
					// Said as a chat: what to suggest for reaching another folder has no project page.
					...(!palBinding && (chatScope || isDesktopChatFolder(cwd)) ? { desktopChat: true } : {}),
					// What the project's settings in the app say: the brief every request carries and
					// the model of the agents this conversation starts. A Pal and a chat have no project.
					...(runtimeOptions.projectContext && !palEnvironment && !chatScope
						? {
								projectBrief: () => runtimeOptions.projectContext?.().brief,
								helperModel: () => runtimeOptions.projectContext?.().helper,
								// A conversation in a worktree works there, not in the project's default folder.
								projectFolder: () =>
									copy ? undefined : runtimeOptions.sessionFolder?.(target.sessionId),
								projectFolders: () => sentProjectFolders(cwd),
								appFolders: launchFolders,
								onProjectFoldersSent: (listener) => onProjectFoldersSent(cwd, listener),
								// The project's Overview is the one conversation the app named, and the only one offered
								// the thread tools; the setting is read at every call, so turning it off in Settings stops
								// them (and the running threads) at the next one.
								overview: {
									...(threadsApart ? { attended: true } : {}),
									// A thread's own question reaches the person as a card under its name.
									...(threadsApart && questionRelay
										? {
												askThreadQuestion: ((asker, question, signal) =>
													questionRelay.forThread(sessionId, asker)(
														question,
														signal,
													)) satisfies ThreadQuestioner,
											}
										: {}),
									// Threads wait out the provider's limit by themselves unless the project says not to.
									threads: {
										autoContinue: () => runtimeOptions.projectContext?.().autoContinue !== false,
										limitResetAt: () => runtimeOptions.projectContext?.().limitResetsAt,
									},
									enabled: () => coordinatorOn(liveConfig()),
									of: overviewProjectOf,
								},
							}
						: {}),
					// What a background command did between prompts rides with the next prompt, as a monitor's events do.
					jobExitsInInbox: true,
					...(palEnvironment ? { palEnvironment } : {}),
					...(runtimeOptions.announce ? { hostName: `${activeProductName()} Desktop` } : {}),
					// The desktop shows what a turn writes in its Browser and Files panes; the model is told so.
					...(runtimeOptions.announce && !palEnvironment ? { desktop: true } : {}),
					// A conversation the person opened in the app: Python is fetched when there is none.
					...(runtimeOptions.announce && !palEnvironment && !computer ? { fetchPython: true } : {}),
					// The agent may ask the person a question, and the app draws it as a card. Only the
					// question tool, its guidance and a tool server's request for input: none of what the
					// terminal's "somebody is typing" brings with it.
					...(questionRelay && !palEnvironment ? { questions: true } : {}),
					// The app keeps such a question in view from the call itself; its answer is a message.
					...(!palEnvironment && runtimeOptions.clientOffers?.(QUESTION_ASIDE_CAPABILITY)
						? { asideQuestions: true }
						: {}),
					...(!palEnvironment && runtimeOptions.clientOffers?.(SECRET_PROMPT_CAPABILITY)
						? { secretPrompts: true }
						: {}),
					...(!palEnvironment && offersPlanApproval() ? { planApproval: true } : {}),
					// The desktop can save a skill the model drafted: the same tool the terminal has, its
					// confirmation drawn as a card by the app. Never answered by a permission mode. The
					// model may also propose a job that runs later; the app draws the whole job on a card
					// and only the person's Confirm saves it. A host that cannot ask, or an app that cannot
					// draw the card, never has it. Each tool has its own guard, so each is tested alone.
					...((questionRelay &&
						(!palEnvironment ||
							(host.mountsScheduleTool &&
								runtimeOptions.clientOffers?.(SCHEDULE_CARD_CAPABILITY)))) ||
					readShellTab ||
					suggestsTasks ||
					askApp
						? {
								extraTools: [
									// A review hands over its findings with this; the app draws them at their lines.
									...(questionRelay && !palEnvironment ? [buildReportFindingsTool()] : []),
									// The end of the person's own shell tab, read only, where the app can show it.
									...(readShellTab
										? [buildReadTerminalTool({ sessionId, ask: readShellTab })]
										: []),
									...(suggestsTasks ? buildTaskSuggestionTools() : []),
									...(askApp ? buildAppActionTools({ sessionId, ask: askApp }) : []),
									...(questionRelay && !palEnvironment
										? [
												buildSaveSkillTool({
													cwd: () => folder,
													config: () => projectCtx.config.skills,
													sessionId: () => target.sessionId,
													confirm: questionRelay.skillSaveConfirm(sessionId, () => folder),
												}),
											]
										: []),
									...(questionRelay &&
									host.mountsScheduleTool &&
									runtimeOptions.clientOffers?.(SCHEDULE_CARD_CAPABILITY)
										? await mountScheduleTool({
												relay: questionRelay,
												sessionId: target.sessionId,
												cwd: () => cwd,
												extraRoots: () => sentProjectFolders(cwd) ?? launchFolders,
												config: liveConfig,
												model: () => ({
													provider: primary.id,
													model: primary.model ?? PROVIDER_REGISTRY[primary.id]?.defaultModel,
												}),
												sessions: () => conversationState,
												// A run works in the project folder, not in a copy.
												opened: () => (copy ? undefined : openedState),
											})
										: []),
								],
							}
						: {}),
					// Loaded from the start: "fix that error" has to reach it without a search first.
					// A model that has to search for the offer does not make it.
					...(readShellTab || suggestsTasks
						? {
								eagerTools: [
									...(readShellTab ? [READ_TERMINAL_TOOL] : []),
									...(suggestsTasks ? [SUGGEST_TASK_TOOL] : []),
								],
							}
						: {}),
					// The model may read the safe settings and change one when the person says yes on
					// the card; the desktop's own preferences join when the app said where they are.
					...(runtimeOptions.announce &&
					!palEnvironment &&
					projectCtx.config.agentSettings !== false
						? { settingsTools: settingsContext(folder) }
						: {}),
					cwd: workspace,
					sessionId: target.sessionId,
					// Goals: the goal tools are listed only on a goal's own turn. Not for a Pal, nor for a
					// conversation that works a computer.
					...(conversationState && !palEnvironment && !computer
						? {
								sessionGoals: conversationState.goals,
								...(projectCtx.config.goal?.confirmedBy
									? { goalConfirmedBy: projectCtx.config.goal.confirmedBy }
									: {}),
								...(projectCtx.config.goal?.judgeModel
									? { goalJudgeModel: projectCtx.config.goal.judgeModel }
									: {}),
							}
						: {}),
					...(conversationState
						? {
								conversationSessions: conversationState,
								scope: {
									sessionId: target.sessionId,
									projectId: conversationState.projectId,
									topicId: conversationState.topicId,
									tenantId: conversationState.tenantId,
								},
							}
						: {}),
					...(target.origin ? { origin: target.origin } : {}),
					rules: browserSites
						? withBrowserSiteRules(permissions.rules, siteRules(browserConfig?.sites))
						: permissions.rules,
					readOutsideRootRefused: () => heldOutsideRoot.read() === 'refuse',
					readCurrentRules: () => {
						try {
							const config = liveConfig()
							const fresh = compilePermissionLayers(
								permissionLayersOf(config),
								config.permissionChecks,
							).rules
							return browserSites
								? withBrowserSiteRules(fresh, siteRules(config.browser?.sites))
								: fresh
						} catch {
							return undefined
						}
					},
					// The private bar offers only COMPUTER_SESSION_TOOLS. Keep the site
					// rules and live browser-window policy, but don't load the browser driver.
					...(browserSites && !computer
						? {
								browser: {
									...(browserConfig?.defaultProfile
										? { profile: browserConfig.defaultProfile }
										: {}),
									...(browserConfig?.engine ? { engine: browserConfig.engine } : {}),
									...(browserConfig?.headless ? { headless: browserConfig.headless } : {}),
									sites: browserSites.sites,
									...(personPages ? { pageReads } : {}),
									...(browserConfig?.keepOpen ? { keepOpen: true } : {}),
									...(browserConfig?.signInDetection
										? { signInDetection: browserConfig.signInDetection }
										: {}),
									// A person is here to answer: a sign-in page is put to them, not left to a command.
									...(questionRelay && !palEnvironment ? { askPersonToSignIn: true } : {}),
									...(conversationState ? { home: conversationState.root } : {}),
									// The app's Browser pane first, where it offered one and the rules can be
									// said as host patterns; a browser set to never show a window stays its own.
									...(runtimeOptions.browserPane && browserConfig?.headless !== 'always'
										? (() => {
												const link = runtimeOptions.browserPane
												const rules = paneSiteRules(browserSites.sites)
												return link && rules
													? {
															pane: () =>
																link.available() ? link.channel(sessionId, rules) : undefined,
														}
													: {}
											})()
										: {}),
								},
							}
						: {}),
					// Every key the configuration sets for a session, through the one function
					// `exec` reads them with: this host cannot miss one the terminal honours.
					...sessionOptionsFromConfig(projectCtx.config, {
						cwd: folder,
						additionalDirectories: [...launchFolders],
					}),
					// A size is picked while the conversation is open; the next reply follows it.
					// A file that does not load leaves the picks last read, never a failed turn.
					readAutoCompactByModel: () => liveConfig().autoCompactByModel ?? {},
					// The code index (built on its first call) and opening a page for the person, by host.
					...toolOptionsFromConfig(projectCtx.config, host),
					...waitOptionsFromHost(host),
					// Decided before any plugin is turned on, so one switched off here does not start.
					...(pluginOverrides.get(sessionId)?.size
						? { pluginChoices: new Map(pluginOverrides.get(sessionId)) }
						: {}),
					// ACP has no place to report a hand-back (no exit status, no outcome line), so the
					// tool stays off here whatever the saved setting says.
					handBack: undefined,
					// Computer use, browser windows and image generation, from the host's descriptor and
					// read live, so a change in Settings applies on the next turn.
					...capabilityOptions,
					...(heldForeground ? { readForegroundPolicy: heldForeground.read } : {}),
					...(heldBrowserWindows ? { readBrowserWindows: heldBrowserWindows.read } : {}),
					// After the capability options: a name taken off applies from the next message here.
					readDeniedComputerApps: () => {
						deniedApps = [...new Set([...deniedApps, ...(savedDeniedApps() ?? [])])]
						return [...deniedApps]
					},
					...(computer
						? {
								ephemeral: true,
								standaloneComputer: true,
								// Let a local turn start alongside the catalogue. A launch candidate
								// may fall back to a model, so preserve any saved effort selection.
								...(primary.id === 'codex' &&
								(localTurn === 'selection' ||
									(localTurn === 'launch' &&
										liveScreens.has(sessionId) &&
										!projectCtx.config.effort))
									? { deferEffortCatalogue: true }
									: {}),
								// A private task must not feed the project's long-term memory
								// or trigger a separate model call to select old records.
								memory: {
									...projectCtx.config.memory,
									recall: false,
									fromConversations: false,
									searchPastConversations: false,
								},
								...(computer === 'full' ? { computerFullAccess: true } : {}),
								...(runtimeOptions.previewApplicationIcon &&
								runtimeOptions.clientOffers?.(COMPUTER_ICON_PREVIEW)
									? {
											previewApplicationIcon: async (
												point: { x: number; y: number },
												signal: AbortSignal,
											) =>
												(await runtimeOptions.previewApplicationIcon?.(
													sessionId,
													point,
													signal,
												)) === true,
										}
									: {}),
								onComputerPointer: ({ x, y, kind }) =>
									runtimeOptions.announce?.(COMPUTER_POINTER_NOTIFICATION, {
										sessionId,
										x,
										y,
										kind,
									}),
								toolLoading: 'eager' as const,
								onlyTools: COMPUTER_SESSION_TOOLS,
							}
						: {}),
					// An agent that works for a desktop conversation waits out a lost network as the
					// terminal's do, its row saying so.
					...(host === HOSTS.acpDesktop
						? { delegatedConnectionWait: () => TERMINAL_CONNECTION_WAIT }
						: {}),
					// The desktop app's own conversations on this machine; a Pal and a conversation that
					// works a computer run their commands elsewhere. Mounted only with the Browser pane.
					...(host === HOSTS.acpDesktop && !computer ? { devServers: true } : {}),
					...(host === HOSTS.acpDesktop && runtimeOptions.announce
						? {
								onComputerStartup: (sessionId, starting) =>
									announceActivity(sessionId, starting ? 'computer-start' : 'preparing'),
								// The person's own use of the computer holds a run: said in plain words on the
								// activity line, and taken away when the run goes on.
								onComputerPause: (sessionId, line) =>
									announceActivity(sessionId, line ? 'computer-paused' : 'preparing', line),
								onComputerBackend: (sessionId, notice) =>
									runtimeOptions.announce?.(COMPUTER_BACKEND_NOTIFICATION, {
										sessionId,
										...notice,
									}),
							}
						: {}),
					...(host === HOSTS.acpDesktop && runtimeOptions.announce
						? {
								onComputerStep: (stepSession: string, row: unknown) =>
									runtimeOptions.announce?.(COMPUTER_STEP_NOTIFICATION, {
										sessionId: stepSession,
										...(row as Record<string, unknown>),
									}),
							}
						: {}),
					...(host === HOSTS.acpDesktop && runtimeOptions.observeComputer
						? {
								onComputerObservation: (seen: ComputerUseObservation) =>
									runtimeOptions.observeComputer?.(sessionId, seen),
								// A JPEG frame only goes to an app that said it can show one.
								computerObservationFormat: () =>
									runtimeOptions.clientOffers?.(COMPUTER_FRAME_JPEG_CAPABILITY) === true
										? 'jpeg'
										: 'png',
							}
						: {}),
					// The desktop application is watched live; a Pal and any other client are not.
					...(() => {
						const nudge = palEnvironment
							? undefined
							: resolveProgressNudge(projectCtx.config.progressNudge, {
									watched: runtimeOptions.computerUse === true,
								})
						return nudge ? { progressNudge: nudge } : {}
					})(),
					// Routed turns only where Auto is what runs: never for a Pal, and not after the
					// person hand-picked a model for this conversation.
					...(projectCtx.config.routing &&
					autoIsActive(sessionId, projectCtx.config, palBinding != null)
						? { routing: projectCtx.config.routing }
						: {}),
					onSessionEvent: (event: SessionEvent) => routeOwner.current?.route?.(event),
				})
				if (signal.aborted || closed) {
					await closeCandidate()
					signal.throwIfAborted()
					throw engineFailure(
						'connection-closed',
						'Namzu lost its connection while this conversation was opening. Try again.',
					)
				}
				if (!candidate.hasProvider) {
					const hint = candidate.errorHint ?? 'Namzu isn’t ready yet. Try again in a moment.'
					await closeCandidate()
					throw new Error(hint)
				}
				// An app that shows which server is missing goes on without it. Every other client, and a
				// Pal, which works with nobody reading, is refused rather than run short unseen.
				const goesOnWithout = !palBinding && showsMissingToolServers()
				if (candidate.mcpFailed.length > 0 && !goesOnWithout) {
					mcpFailures.set(
						mcpKey(cwd),
						candidate.mcpFailed.map(({ name, reason }) => ({
							name,
							reason,
							config: JSON.stringify(projectCtx.config.mcpServers?.[name] ?? null),
						})),
					)
					const failure = candidate.mcpFailed
						.map((entry) => `The connected tool “${entry.name}” isn’t available: ${entry.reason}`)
						.join('\n')
					await closeCandidate()
					throw new Error(failure)
				}
				mcpFailures.delete(mcpKey(cwd))
				// A choice about an installation that is gone goes with it.
				const kept = pluginOverrides.get(sessionId)
				if (kept && candidate.plugins) {
					const loaded = new Set(candidate.plugins.list().map(pluginIdentity))
					for (const identity of [...kept.keys()]) if (!loaded.has(identity)) kept.delete(identity)
				}
				const record: AcpRuntimeRecord = {
					cwd,
					workspace,
					folder,
					...(worktreeMove ? { worktreeMove: true as const } : {}),
					...(releaseCopy ? { releaseCopy } : {}),
					session: candidate,
					ownedPal: !!palBinding,
					// The reply waits for the network as its agents do, rather than spending its counted
					// tries and pausing.
					...(host === HOSTS.acpDesktop && !palBinding
						? { connectionWait: TERMINAL_CONNECTION_WAIT }
						: {}),
					...(computer && process.platform === 'darwin' && runtimeOptions.computerUse
						? {
								searchApp: async (text: string, signal: AbortSignal) => {
									const config = liveConfig()
									if (!computerUseEnabled(config)) return
									return panelSearchTarget(text, signal, config.computerUse?.deniedApps ?? [])
								},
							}
						: {}),
					...(palBinding
						? { palId: palBinding.pal.id, readyComputer: palEnvironment?.readyComputer }
						: {}),
					provider: primary.id,
					...(projectCtx.config.skills ? { skillsConfig: projectCtx.config.skills } : {}),
					...(projectCtx.config.permissionSettings
						? { permissionSettings: projectCtx.config.permissionSettings }
						: {}),
					settingsStamp: builtFrom(projectCtx.config),
					keysStamp,
					signIn: {
						changes: changesSeen,
						identity: signInOf(probe.detected, primary.id),
						unresolved,
					},
					turnPolicy: {
						begin: () => {
							heldForeground?.begin()
							heldBrowserWindows?.begin()
							heldOutsideRoot.begin()
							deniedApps = savedDeniedApps() ?? deniedApps
						},
						end: () => {
							heldForeground?.end()
							heldBrowserWindows?.end()
							heldOutsideRoot.end()
						},
					},
					turnOptions: turnOptionsFromConfig(projectCtx.config),
					...(runtimeOptions.projectContext && !palEnvironment && !chatScope
						? {
								overviewFirstTurn: () =>
									overviewFirstTurnGate({
										enabled: coordinatorOn(liveConfig()),
										firstTurn: liveConfig().coordinator?.firstTurn,
										project: overviewProjectOf(),
									}),
							}
						: {}),
					...(hypermodeRefusal(projectCtx.config) ? { workflowsOff: true as const } : {}),
					workflowLimits: resolveWorkflowLimits(projectCtx.config.workflow),
					staleResults: new IdleCompactor(staleResultsDeps(sessionId)),
					// The registry's default, so a conversation on an account alone still names its model.
					model:
						primary.model ??
						probe.detected.find(({ entry }) => entry.id === primary.id)?.entry.defaultModel ??
						PROVIDER_REGISTRY[primary.id]?.defaultModel ??
						'',
					...(keptRetry ? { retrySettings: keptRetry } : {}),
					conversations: conversationState,
					...(conversationState && !palEnvironment && !computer
						? { goalConfig: () => liveConfig().goal }
						: {}),
					route: undefined,
				}
				routeOwner.current = record
				if (computerSessions.get(sessionId) === 'closed')
					throw new Error('This computer session has ended.')
				if (records.has(sessionId)) {
					await closeCandidate()
					throw new Error(`ACP session "${sessionId}" was published by another operation.`)
				}
				records.set(sessionId, record)
				record.session.holdAllows?.(heldAllows.get(sessionId) ?? [])
				// Runs an earlier app left going are stopped and named now, so the first list the app
				// reads already says so and the model hears of them with the first message.
				const recoverable = record.session.workflows
				if (recoverable && runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY)) {
					const news = new Map<string, string>(newsCarry.get(sessionId))
					newsCarry.delete(sessionId)
					record.workflowNews = news
					// A run's end is told to the model once, with the turn that has it, and to the app at
					// once so it can start one for an idle conversation.
					recoverable.onEnd(({ view }) => {
						news.set(view.runId, completionNotice(view))
						runtimeOptions.announce?.(WORKFLOW_ENDED_NOTIFICATION, {
							sessionId,
							runId: view.runId,
							name: view.name,
							status: view.status,
						})
					})
				}
				// Background commands that end while nobody is reading: told to the app at once so it can
				// start the turn that says which finished. A turn that is running delivers them itself, so
				// nothing is said then: the end of that turn says it for any it did not carry. Saying it at
				// once would start a turn after it that finds nothing to report and fails.
				const jobNews = record.session.monitors
				if (jobNews && runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY))
					record.stopJobNews = jobNews.onChange(() => {
						if (!jobNews.wakes() || closed || records.get(sessionId) !== record) return
						if (record.route) record.jobNewsHeld = true
						else runtimeOptions.announce?.(WORK_ENDED_NOTIFICATION, { sessionId })
					})
				// A thread's or teammate's message to the lead belongs to this conversation, whatever the
				// window shows: kept for the next turn, and an idle conversation is told to start one.
				if (record.session.onSubagentMessage) {
					const mail: NonNullable<AcpRuntimeRecord['leadNews']> = []
					let mailNumber = 0
					record.leadNews = mail
					record.threadsApart = threadsApart
					// A client that takes thread results as they come may not start a reply for one (the
					// person pressed Stop): the words wait for their next message, through a restart too.
					const mailFile =
						threadsApart && conversationState
							? join(
									conversationState.paths.sessionDir({ sessionId: target.sessionId }),
									'thread-news.json',
								)
							: undefined
					if (mailFile) {
						for (const text of readLeadNews(mailFile)) mail.push({ id: ++mailNumber, text })
						record.saveLeadNews = () =>
							writeLeadNews(
								mailFile,
								mail.map((entry) => entry.text),
							)
					}
					const tellApp = (news: { title: string; event: WorkNewsEvent; paused?: true }) => {
						if (
							!closed &&
							records.get(sessionId) === record &&
							runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY)
						)
							runtimeOptions.announce?.(WORK_ENDED_NOTIFICATION, { sessionId, news })
					}
					const titleOf = (viewId: string | undefined) =>
						record.session.subagents?.getSnapshot().find((row) => row.viewId === viewId)
							?.description
					const stopMessages = record.session.onSubagentMessage((message) => {
						mail.push({ id: ++mailNumber, text: childMessageNotice(message) })
						record.saveLeadNews?.()
						tellApp({ title: titleOf(message.viewId) ?? message.agentId, event: 'note' })
					})
					// With threads apart from the reply, what a thread ends with comes here and nowhere
					// else. Without that the open reply takes it, and listening would claim it away.
					const stopResults = threadsApart
						? record.session.onSubagentCompletion?.((completion) => {
								// A stop or a pause somebody chose, and the app closing, are not news.
								if (completion.state === 'cancelled' || completion.stoppedBy === 'user') return
								// A thread held by the provider's limit goes on by itself and has said so.
								if (completion.heldForLimit) return
								mail.push({ id: ++mailNumber, text: completion.text })
								record.saveLeadNews?.()
								tellApp({
									title: completion.description,
									event: completion.state === 'completed' ? 'finished' : 'failed',
									// Beside the event, so an older application still shows its line.
									...(completion.paused ? { paused: true as const } : {}),
								})
							})
						: undefined
					record.stopLeadNews = () => {
						stopMessages()
						stopResults?.()
					}
				}
				if (recoverable && runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY))
					record.workflowRecovery = recoverable
						.recoverUnfinished()
						.then((notices) => {
							record.orphanNotices = notices
							record.interruptedRuns = new Set(notices.flatMap((notice) => notice.runIds))
						})
						.catch(() => {})
				const start = record.session.startApprovedProjectServer
				if (questionRelay && !palEnvironment && start) {
					record.stopProjectMcpReview = watchProjectMcpApprovals({
						cwd: folder,
						profile: projectCtx.selectedProfile,
						ask: questionRelay.hostQuestion(sessionId),
						canAsk: () =>
							!record.route &&
							isTrustedAtStateRoot(cwd, record.conversations?.root ?? resolveNamzuHome()),
						start,
					})
				}
				candidate = undefined
				conversationState = undefined
				releaseCopy = undefined
				return record
			} finally {
				constructing.delete(sessionId)
				await closeCandidate()
			}
		})()

		// Session startup can include provider, MCP and sandbox work that does
		// not itself settle when the wire prompt is cancelled. Release the ACP
		// turn immediately, but keep this construction observed and reserved;
		// its own fences close any candidate that eventually arrives.
		return waitForOperation(construction, signal)
	}

	/** Connectors a skill asked for that the person passed over, by conversation. */
	const passedSkillServers = new Map<string, Set<string>>()
	const offerSkillConnectors = async (
		sessionId: string,
		record: AcpRuntimeRecord,
		line: string,
		commands: readonly UserCommand[],
		signal: AbortSignal,
	): Promise<void> => {
		const ask = questionRelay?.forTurn(sessionId, signal)
		const named = findUserCommand(commands, /^\/(\S*)/.exec(line)?.[1] ?? '')
		if (!ask || named?.source !== 'skill' || named.path.startsWith(MCP_SKILL_COMMAND_PATH_PREFIX))
			return
		// A Pal keeps the connectors it was given.
		if (record.palId) return
		const passed = passedSkillServers.get(sessionId) ?? new Set<string>()
		passedSkillServers.set(sessionId, passed)
		const missing = missingSkillServers({
			skillPath: named.path,
			cwd: record.folder,
			held: record.session.toolServerDefinitions?.() ?? {},
			passed,
		})
		if (missing.length === 0) return
		await offerSkillServers({
			missing,
			cwd: record.folder,
			passed,
			ask,
			session: record.session,
			signal,
		})
	}

	/**
	 * What a conversation is built from: its settings, and the switches of plugins' tool servers,
	 * which no setting carries (a switched-off server of the files is already left out of them).
	 */
	const builtFrom = (config: CommandContext['config']): string =>
		`${conversationStamp(config)}\n${readMcpSwitches(resolveNamzuHome()).pluginStamp}\n${readToolChoices(resolveNamzuHome()).skillsStamp}`

	/**
	 * Whether a conversation holds a tool server that is no longer set up, or is now switched off.
	 * One approved or tried again while it was open is not in what it was built from, so turning
	 * that one off leaves the stamp equal: the servers it holds are read as well.
	 */
	const holdsRemovedServer = (
		record: AcpRuntimeRecord,
		config: CommandContext['config'],
	): boolean => {
		const held = record.session.mcpStatus?.()
		if (!held) return false
		const names = [...held.connected, ...held.failed].map((server) => server.name)
		return [...names, ...(held.pending ?? [])].some(
			(name) => !Object.hasOwn(config.mcpServers ?? {}, name),
		)
	}

	/**
	 * A conversation kept open past a change (a reply taken up again, or work still going) stops
	 * using the tool servers turned off or removed since, before the model works again.
	 */
	const holdToToolServers = (record: AcpRuntimeRecord): void => {
		if (record.ownedPal) return
		try {
			const refresh = deps.refreshProjectContext ?? deps.resolveProjectContext
			closeToolServersTurnedOff(
				record.session,
				refresh(bootstrapCtx, record.folder).config.mcpServers,
			)
		} catch {
			// A config file that cannot be read just now leaves the conversation as it is.
		}
	}

	/** The finished background commands of conversations closed to be built again, and what each
	 * printed: the session built next never held them. */
	const retiredJobs = new Map<
		string,
		Map<string, { job: BackgroundJob; output: BackgroundJobOutput }>
	>()

	const keepFinishedJobs = (sessionId: string, session: AcpLiveSession): void => {
		for (const job of session.jobs?.() ?? []) {
			if (job.status === 'running' || !session.readJob) continue
			const kept = retiredJobs.get(sessionId) ?? new Map()
			retiredJobs.set(sessionId, kept.set(job.id, { job, output: session.readJob(job.id) }))
		}
	}

	const keepRetrySettings = async (record: AcpRuntimeRecord, sessionId: string): Promise<void> => {
		if (!record.conversations) return
		const target = await deps.resolveSession(sessionId)
		writeRetrySettings(
			retrySettingsFile(record.conversations.paths, target.sessionId),
			record.retrySettings,
		)
	}

	/** Close an idle conversation; its next message builds it again. */
	const retireRecord = async (sessionId: string, record: AcpRuntimeRecord): Promise<void> => {
		if (record.retrySettings) retryCarry.set(sessionId, record.retrySettings)
		keepFinishedJobs(sessionId, record.session)
		records.delete(sessionId)
		contextReads.delete(sessionId)
		contextTracker.forget(sessionId)
		record.asksBeside?.abort()
		try {
			record.stopProjectMcpReview?.()
			record.stopJobNews?.()
			record.stopLeadNews?.()
			await record.session.close()
		} finally {
			await record.releaseCopy?.()
			if (record.conversations) closeSessions(record.conversations)
		}
	}

	/** What closing the conversation now would cut short. */
	const hasRunningWork = (record: AcpRuntimeRecord): boolean => {
		const watched = record.session.monitors?.jobs()
		return (
			(record.session.jobs?.().some((job) => job.status === 'running') ?? false) ||
			(watched !== undefined && watched.commands + watched.monitors > 0) ||
			(record.session.workflows?.runs().some((run) => run.status === 'running') ?? false) ||
			workingAgentsOf(record.session)
		)
	}

	/** Takes one reply's request to move its conversation; the app is told once the reply has ended. */
	const worktreeMoveOf = (record: AcpRuntimeRecord) => {
		let asked = false
		return {
			options: record.worktreeMove
				? {
						onWorktreeMove: async () => {
							// The move closes the conversation, which running work does not allow.
							if (hasRunningWork(record))
								return {
									kind: 'rejected' as const,
									reason: 'Stop this conversation’s background work before moving it.',
								}
							asked = true
							return { kind: 'queued' as const }
						},
					}
				: {},
			announce: (sessionId: string, ended: boolean) => {
				if (asked && ended)
					runtimeOptions.announce?.(WORKTREE_REQUESTED_NOTIFICATION, { sessionId })
			},
		}
	}

	/** What closing the conversation now would cut short or forget before it was said. */
	const hasUnfinishedWork = (record: AcpRuntimeRecord): boolean =>
		hasRunningWork(record) ||
		(record.session.monitors?.peek().ids.length ?? 0) > 0 ||
		(record.workflowNews?.size ?? 0) > 0 ||
		(record.orphanNotices?.length ?? 0) > 0

	/**
	 * A saved setting reaches an open conversation at its next message: when what it was built from
	 * has changed, it is closed before the message and built again for it. A reply that is running
	 * keeps what it has, and so does a conversation with work still going, until that work ends:
	 * `waiting` says a change is held back for that reason, so the person can be told.
	 */
	const takeChangedSettings = async (sessionId: string): Promise<'waiting' | undefined> => {
		const record = records.get(sessionId)
		if (
			!record ||
			closed ||
			record.route ||
			computerSessions.has(sessionId) ||
			constructing.has(sessionId) ||
			selecting.has(sessionId) ||
			undoing.has(sessionId)
		)
			return
		// A replaced or removed key, or another sign-in: this conversation's client still has the old
		// one. That does not wait for work that only has something left to say.
		const behind = await signInBehind(record)
		if (records.get(sessionId) !== record || record.route || selecting.has(sessionId)) return
		if (!behind) {
			try {
				const config = (deps.refreshProjectContext ?? deps.resolveProjectContext)(
					bootstrapCtx,
					record.folder,
				).config
				if (builtFrom(config) === record.settingsStamp && !holdsRemovedServer(record, config)) {
					// A plugin's server can be left closed with everything saved as it was: its switch and
					// then its plugin turned off and on again between two messages.
					record.session.syncPluginServers?.()
					return
				}
			} catch {
				// A config file that cannot be read just now leaves the conversation as it is.
				return
			}
			if (hasUnfinishedWork(record)) return 'waiting'
		} else if (hasRunningWork(record)) {
			// `ensureSession` refuses what would be sent on the old sign-in meanwhile.
			return
		}
		await retireToRebuild(sessionId, record)
	}

	/** Close a conversation that is to be built again, keeping the model it runs on. */
	const retireToRebuild = async (sessionId: string, record: AcpRuntimeRecord): Promise<void> => {
		selecting.add(sessionId)
		try {
			// The conversation keeps the model it runs on: rebuilding it is not a model change.
			if (!record.ownedPal && !autoIsActive(sessionId, bootstrapCtx.config, false)) {
				const preferences = await preferencesFor(sessionId, await sharedProbe(), record.cwd)
				const choice = preferences?.providers[0]
				if (
					choice &&
					(choice.id !== record.provider || (choice.model && choice.model !== record.model))
				)
					selections.set(sessionId, {
						...(preferences as Preferences),
						providers: [
							{
								id: record.provider as Preferences['providers'][number]['id'],
								...(record.model ? { model: record.model } : {}),
								...accountPin(preferences, record.provider),
							},
							...(preferences?.providers.slice(1).filter((item) => item.id !== record.provider) ??
								[]),
						],
					})
			}
			if (record.workflowNews?.size) newsCarry.set(sessionId, record.workflowNews)
			const unsaid = record.session.monitors?.peek().text
			if (unsaid)
				jobNotesCarry.set(
					sessionId,
					[jobNotesCarry.get(sessionId), unsaid].filter(Boolean).join('\n\n'),
				)
			await retireRecord(sessionId, record)
		} finally {
			selecting.delete(sessionId)
		}
	}

	// A name an earlier host kept for a conversation that is not open here is written now.
	if (runtimeOptions.announce) void heldNames.applyStored().catch(() => {})

	/** The plugins' command and skill folders a conversation still has on. */
	function pluginSourcesOn(
		session: Partial<Pick<AgentSession, 'plugins' | 'pluginCommandDirs' | 'pluginSkillDirs'>>,
		later?: AcpRuntimeRecord['pluginFolders'],
	) {
		const off = new Set<string>()
		for (const plugin of session.plugins?.list() ?? [])
			if (plugin.status !== 'enabled') off.add(plugin.name)
		const on = (source: { readonly plugin: string }) => !off.has(source.plugin)
		// A plugin that was off when the conversation started is only in what was read later.
		const once = <T extends { readonly plugin: string; readonly dir: string; only?: string }>(
			first: readonly T[] = [],
			then: readonly T[] = [],
		) => [
			...new Map(
				[...first, ...then].map((item) => [`${item.plugin}\n${item.dir}\n${item.only}`, item]),
			).values(),
		]
		return {
			pluginCommandDirs: once(session.pluginCommandDirs, later?.pluginCommandDirs).filter(on),
			pluginSkillDirs: once(session.pluginSkillDirs, later?.pluginSkillDirs).filter(on),
		}
	}

	/** The settings as the files hold them now: the one about past conversations counts at once. */
	function configNow(folder: string) {
		return (deps.refreshProjectContext ?? deps.resolveProjectContext)(bootstrapCtx, folder).config
	}

	/**
	 * The skills of the connectors a conversation has started, but for one switched off since: the
	 * conversation takes the switch up at its next message.
	 */
	function connectorSkillsOf(record: AcpRuntimeRecord) {
		return (record.session.mcpSkillMenu?.list() ?? []).filter(
			(item) => !readToolChoices(resolveNamzuHome()).skillsOff(item.name.split(':', 1)[0] ?? ''),
		)
	}

	/** Where what a conversation's messages name with `@` is read from. */
	async function mentionPlace(record: AcpRuntimeRecord, sessionId: string): Promise<MentionPlace> {
		const config = configNow(record.folder)
		const files = await readPluginFileSources({ config: config.plugins, cwd: record.folder })
		const off = new Set<string>()
		for (const plugin of record.session.plugins?.list() ?? [])
			if (plugin.status !== 'enabled') off.add(plugin.name)
		return {
			folder: record.folder,
			skills: record.skillsConfig ?? config.skills,
			memory: config.memory,
			plugins: record.session.plugins,
			pluginSkillDirs: pluginSourcesOn(record.session, record.pluginFolders).pluginSkillDirs,
			pluginAgentDirs: files.agents.filter((source) => !off.has(source.plugin)),
			serverSkills: { list: () => connectorSkillsOf(record) },
			...(record.conversations ? { sessions: record.conversations } : {}),
			sessionId: asSessionId(sessionId),
		}
	}

	function showsMissingToolServers(): boolean {
		return (
			runtimeOptions.announce !== undefined &&
			runtimeOptions.clientOffers?.(TOOL_SERVERS_CAPABILITY) === true
		)
	}

	/** Tells the app, once for a conversation, which instructions or memory were only partly read. */
	function reportContextCuts(sessionId: string, record: AcpRuntimeRecord): void {
		if (record.ownedPal || record.contextCutsTold || !runtimeOptions.announce) return
		record.contextCutsTold = true
		void record.session
			.contextCutNotices?.()
			.then((lines) => {
				if (lines.length > 0)
					runtimeOptions.announce?.(TURN_NOTICE_NOTIFICATION, {
						sessionId,
						kind: 'context-cut',
						lines,
					})
			})
			// Nothing to say is better than a reply that fails over a notice.
			.catch(() => undefined)
	}

	/** Tells the app what this reply runs without and returns the words the model gets about it. */
	function reportMissingToolServers(
		sessionId: string,
		record: AcpRuntimeRecord,
	): string | undefined {
		if (record.ownedPal || !showsMissingToolServers()) return undefined
		const missing = missingToolServers(record.session)
		runtimeOptions.announce?.(TOOL_SERVERS_NOTIFICATION, { sessionId, missing })
		return missingToolServersNote(missing)
	}

	async function retryPluginMcpServers(record: AcpRuntimeRecord): Promise<void> {
		const pending = record.pluginMcpRetries
		const own = record.mcpRetries
		record.pluginMcpRetries = undefined
		record.mcpRetries = undefined
		// A try was queued for a definition; one turned off, removed or changed since is not made. Asked
		// here, where every reply takes them up, a report of finished work included.
		let now: CommandContext['config']['mcpServers']
		if (own) {
			try {
				now = (deps.refreshProjectContext ?? deps.resolveProjectContext)(
					bootstrapCtx,
					record.folder,
				).config.mcpServers
			} catch {
				// Settings that cannot be read start nothing.
			}
		}
		await Promise.all([
			...[...(pending ?? [])].map((name) => record.session.retryPluginMcpServer?.(name)),
			...[...(own ?? [])]
				.filter(([name, spec]) => isDeepStrictEqual(now?.[name], spec))
				.map(([name, spec]) => record.session.retryMcpServer?.(name, spec)),
		])
	}

	/**
	 * What happened while no reply ran: told with the next one, new or repeated, and marked told
	 * once it ends. `carried` is what a wake turn brings as its own message, not said twice.
	 */
	const heldNewsOf = async (
		sessionId: string,
		record: AcpRuntimeRecord,
		carried?: readonly { readonly id: number }[],
		// The commands a report turn's message was made from: only these are told by it.
		carriedMonitors?: { readonly ids: readonly string[] },
	) => {
		// ACP starts no turn of its own, so what a monitor said while nobody was prompting waits
		// here; what the kernel delivered during an earlier turn was acknowledged and is not here.
		const monitors = record.session.monitors?.peek() ?? { ids: [] }
		// Runs the last app left unfinished, told to the model once with this message.
		await record.workflowRecovery
		const orphans = record.orphanNotices ?? []
		const serverFile = serverNewsFile(record, sessionId)
		const serverNews = serverFile ? readLeadNews(serverFile) : []
		const notes = [
			...serverNews,
			...(jobNotesCarry.has(sessionId) ? [jobNotesCarry.get(sessionId) as string] : []),
			...(monitors.text && !carried ? [monitors.text] : []),
			// What a thread or teammate said to this conversation.
			...(carried ? [] : (record.leadNews ?? []).map((entry) => entry.text)),
			...orphans.map((notice) => notice.text),
			// A run that ended while the model was busy.
			...[...(record.workflowNews?.values() ?? [])],
		]
		const runs = [...(record.workflowNews?.keys() ?? [])]
		const mail = new Set((carried ?? record.leadNews ?? []).map((entry) => entry.id))
		const told = (): void => {
			const ids = [...(carriedMonitors?.ids ?? monitors.ids)]
			if (ids.length > 0) record.session.monitors?.acknowledge(ids)
			for (const run of runs) record.workflowNews?.delete(run)
			jobNotesCarry.delete(sessionId)
			if (serverFile && serverNews.length > 0)
				writeLeadNews(
					serverFile,
					readLeadNews(serverFile).filter((text) => !serverNews.includes(text)),
				)
			if (record.leadNews && mail.size > 0) {
				for (let at = record.leadNews.length - 1; at >= 0; at--)
					if (mail.has(record.leadNews[at]?.id ?? -1)) record.leadNews.splice(at, 1)
				record.saveLeadNews?.()
			}
			if (orphans.length > 0 && record.orphanNotices === orphans) {
				record.orphanNotices = undefined
				void record.session.workflows
					?.noticesDelivered(orphans.flatMap((notice) => notice.runIds))
					.catch(() => {})
			}
		}
		return { notes, told }
	}
	/** Beside the conversation, so an engine put to sleep loses none of what it has to say. */
	const serverNewsFile = (record: AcpRuntimeRecord, sessionId: string): string | undefined =>
		record.conversations
			? join(
					record.conversations.paths.sessionDir({ sessionId: asSessionId(sessionId) }),
					'server-news.json',
				)
			: undefined
	/** What the model is told next of a server Namzu stopped; the newest word of each stands. */
	const noteServer = (
		record: AcpRuntimeRecord,
		sessionId: string,
		server: RestedServer,
		because: string,
		then: string,
	): void => {
		const file = serverNewsFile(record, sessionId)
		if (!file) return
		const subject = `Namzu stopped the development server "${server.name}" `
		writeLeadNews(file, [
			...readLeadNews(file).filter((text) => !text.startsWith(subject)),
			`${subject}(port ${server.port}) because ${because}${then}`,
		])
	}
	/** What arrived in the tail of a turn, which it did not carry: said now that it is idle. */
	const announceTailNews = (
		sessionId: string,
		record: AcpRuntimeRecord,
		turn: { readonly settled: boolean; readonly signal: AbortSignal },
	): void => {
		if (closed || records.get(sessionId) !== record) return
		// A run that ended during this turn and was not told yet is said again, so the app can
		// start the turn that reports it.
		for (const runId of record.workflowNews?.keys() ?? [])
			runtimeOptions.announce?.(WORKFLOW_ENDED_NOTIFICATION, { sessionId, runId })
		// Background commands that ended during this turn and were not carried by it, however it ended,
		// or in the tail of a turn that finished.
		const held = record.jobNewsHeld === true
		record.jobNewsHeld = false
		if (
			record.stopJobNews &&
			(held || (turn.settled && !turn.signal.aborted)) &&
			record.session.monitors?.wakes()
		)
			runtimeOptions.announce?.(WORK_ENDED_NOTIFICATION, { sessionId })
		// A thread's message that arrived in the tail of this turn.
		else if (
			record.leadNews?.length &&
			turn.settled &&
			!turn.signal.aborted &&
			runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY)
		)
			runtimeOptions.announce?.(WORK_ENDED_NOTIFICATION, { sessionId })
	}
	/** Aborted once the message or retry an asker belongs to has returned: its reply is over. */
	const replyEnds = new WeakMap<object, AbortController>()
	const replyEndOf = (ask: object): AbortController => {
		const end = replyEnds.get(ask) ?? new AbortController()
		replyEnds.set(ask, end)
		return end
	}
	/** How a turn of this conversation asks the person, for a new message and a repeated one. */
	const personAskOf = (
		sessionId: string,
		record: AcpRuntimeRecord,
		{
			ask,
			signal,
			access,
			livePoint,
		}: {
			readonly ask: Parameters<AcpAgentGateway['retry'] & {}>[0]['ask']
			readonly signal: AbortSignal
			/** What a computer conversation may do: absent for any other. */
			readonly access?: 'open' | 'full' | 'closed' | undefined
			readonly livePoint?: unknown
		},
	) => {
		const over = replyEndOf(ask).signal
		return async (request: {
			sessionId?: unknown
			toolCalls: readonly (MustAskCall & {
				id: string
				name: string
				input: unknown
				isDestructive: boolean
			})[]
			screenConsent?: true
			/** Why the question is asked when auto mode's check could not run; shown on the card. */
			reason?: string
			/** Aborts when the person wrote instead of answering: the card comes down. */
			signal?: AbortSignal
		}) => {
			if (
				access === 'full' &&
				request.toolCalls.some(
					(call) =>
						(call.name !== 'computer_use' && call.name !== 'computer_task') ||
						call.authorization?.personOnly !== undefined ||
						markedToAsk(call),
				)
			)
				return {
					kind: 'reject' as const,
					feedback: 'This action requires personal review. Turn off Full access to review it.',
					endTurn: true as const,
				}
			const unasked = unaskedUnderFullAccess(reviewModeOf(record), request.toolCalls)
			if (unasked) return unasked
			const thread = threadAskOf(sessionId, record, request)
			if (thread) return thread()
			// A teammate's ask is put to the person with the member's name on it.
			const teammate = record.session.teammateAsking?.(request)
			const toolCalls = await withPreviews(request.toolCalls, askerRootsOf(record, teammate), {
				askEveryCall: request.screenConsent === true,
				siteQuestions: paneSessions.has(sessionId) && nextActsInPane(record.session.browser),
				...(request.reason ? { reason: request.reason } : {}),
				browser: (call) =>
					record.session.describeBrowserCall?.(call.name, call.input) ?? Promise.resolve(undefined),
				computer: (call) =>
					record.session.describeComputerUseCall?.(call.name, call.input, request.signal) ??
					Promise.resolve(undefined),
				settingChange: (call) =>
					call.name === SET_SETTING_TOOL
						? describeAgentChange(settingsContext(record.folder), call.input)
						: undefined,
				workflow: (call) => {
					const workflows = record.session.workflows
					if (!workflows) return undefined
					return buildWorkflowReview(call.input, {
						readScript: workflows.readScript,
						describeResume: workflows.describeResume,
						limits: record.workflowLimits,
					})
				},
			})
			const question = { sessionId, ...(teammate ? { teammate } : {}), toolCalls }
			const put = runtimeOptions.askSession
			/**
			 * For an agent whose reply is over: beside the conversation, where the card is shown and
			 * stays up with no reply running. The reply's own asker would be refused unseen.
			 */
			const beside = put
				? () => {
						record.asksBeside ??= new AbortController()
						const closes = [signal, record.asksBeside.signal, request.signal]
						return put({
							...question,
							outsideTurn: true,
							signal: AbortSignal.any(closes.filter((entry) => entry !== undefined)),
						})
					}
				: undefined
			// What takes the reply's own card down: the request taken back, and the reply ending.
			const closes = [
				request.signal,
				livePoint ? signal : undefined,
				beside ? over : undefined,
			].filter((entry) => entry !== undefined)
			let outcome: Awaited<ReturnType<typeof ask>>
			try {
				if (beside && over.aborted && !signal.aborted) outcome = await beside()
				else
					try {
						outcome = await ask({
							...question,
							...(closes.length ? { signal: AbortSignal.any(closes) } : {}),
						})
					} catch (error) {
						// The reply ended with this card still open: asked again, so that it stays.
						if (!beside || !over.aborted || signal.aborted || request.signal?.aborted) throw error
						outcome = await beside()
					}
			} catch (error) {
				// A thread or an agent outlives the reply it asks through; once that reply stopped or
				// ended, its asker refuses. The call is not run, and it is told nobody was asked.
				if (!(beside && over.aborted) && (!teammate || !signal.aborted)) throw error
				return { kind: 'reject' as const, feedback: NOBODY_ASKED_FEEDBACK }
			}
			// The person who answered the card is the one the journal names.
			const answeredBy = personOf(record)
			const by = answeredBy ? { answeredBy } : {}
			switch (outcome.kind) {
				case 'approve':
					return { kind: 'approve' as const, ...screenScope(outcome), ...by }
				case 'approve_all':
					return { kind: 'approve-all' as const, ...by }
				case 'reject':
					return {
						kind: 'reject' as const,
						...(outcome.feedback ? { feedback: outcome.feedback } : {}),
						...(outcome.declined ? { declined: outcome.declined } : {}),
						...by,
					}
			}
		}
	}
	/**
	 * A run of answers with no verdict ends the turn in the kernel, and the refusal on each
	 * held-back call's card says the turn was stopped (the app has no other place for a sentence
	 * from here). Only a run of blocks hands the rest of the turn to the person.
	 */
	const onAutoModeLimitOf =
		(
			record: AcpRuntimeRecord,
			turn: { mode: PermissionMode },
		): NonNullable<SendOptions['onAutoModeLimit']> =>
		(event) => {
			if (event.limit !== 'unavailable' && event.limit !== 'failed') {
				turn.mode = 'prompt'
				record.lastMode = 'prompt'
			}
		}
	const assertSpeedAvailable = async (
		record: AcpRuntimeRecord,
		speed: SendOptions['speed'],
	): Promise<void> => {
		if (!speed) return
		const verdict = await fastModeVerdict(
			record.provider,
			record.model,
			await fastModeOptionsFor(
				{
					providerId: record.provider,
					modelSummary: record.model,
					speedTiersFor: record.session.speedTiersFor,
					...(record.session.otherHost !== undefined
						? { otherHost: record.session.otherHost }
						: {}),
					reasoningSettled: record.session.reasoningSettled,
					readModelFacts: record.session.readModelFacts,
				},
				speed,
			),
		)
		if (!verdict.ok)
			throw new Error(
				verdict.unknown
					? 'Whether this model has that speed is not known yet. Try again in a moment, or choose Standard speed.'
					: 'This speed is unavailable for the selected model. Choose Standard speed.',
			)
	}
	/** Where the person writes to a running turn. */
	const openLiveInbox = (
		sessionId: string,
		record: AcpRuntimeRecord,
		route: (event: SessionEvent) => void,
		signal: AbortSignal,
	): LivePromptInbox => {
		const previous = liveInputs.get(sessionId)
		previous?.close()
		const inbox = new LivePromptInbox(
			record,
			record.conversations?.root ?? resolveNamzuHome(),
			() =>
				!closed &&
				records.get(sessionId) === record &&
				record.route === route &&
				!signal.aborted &&
				!selecting.has(sessionId),
			signal,
			previous,
		)
		liveInputs.set(sessionId, inbox)
		return inbox
	}
	const liveInputOptionsOf = (sessionId: string, inbox: LivePromptInbox) => ({
		inboundMessages: () => {
			assertLiveOwner(sessionId, inbox)
			const taken: string[] = []
			const messages = inbox.drain(taken)
			// Said as the model is about to be asked with them: the app's waiting rows leave then,
			// not when the answer's first words come.
			if (taken.length)
				runtimeOptions.announce?.(TURN_NOTICE_NOTIFICATION, {
					sessionId,
					kind: 'input-delivered',
					scopeId: inbox.scopeId,
					inputIds: taken,
				})
			return messages
		},
		waitForInbound: inbox.wait,
		// Several browser acts in one call stop before the next while one waits to be read.
		operatorWaiting: () => inbox.waiting,
		liveEffort: inbox.liveEffort,
		liveSpeed: inbox.liveSpeed,
		// A message written while a question is open closes the question, as the person writing
		// instead of answering; the running calls are not answered for them (the Desktop keeps
		// its own pace there).
		waitForOperator: inbox.wait,
		answerWhileCallsRun: false,
	})
	const autoCompactOf = (sessionId: string, modelWindow: number, storedModelKey?: string) => {
		const record = records.get(sessionId)
		const read = record?.session.autoCompactReading
		if (!record || !read) return undefined
		const auto = autoIsActive(sessionId, bootstrapCtx.config, record.ownedPal)
		// Under Auto the size is that of the model the last reply went to.
		const modelKey = auto ? undefined : autoCompactModelKey(record.provider, record.model)
		const reading = read({ modelWindow, ...(modelKey ? { modelKey } : {}) })
		const limits: ContextLimits = {
			enabled: reading.enabled,
			...(reading.percent !== undefined ? { percent: reading.percent } : {}),
			...(reading.sizeTokens !== undefined ? { sizeTokens: reading.sizeTokens } : {}),
			...(reading.byDefault ? { byDefault: true } : {}),
			...(reading.maxOutputTokens !== undefined
				? { maxOutputTokens: reading.maxOutputTokens }
				: {}),
		}
		const offered =
			reading.offered &&
			!auto &&
			!record.ownedPal &&
			(storedModelKey === undefined || storedModelKey === modelKey)
		return {
			limits,
			...(offered
				? {
						setting: {
							choice: reading.choice,
							autoTokens: reading.autoTokens ?? modelWindow,
							sizes: reading.sizes,
							provider: record.provider,
							model: record.model,
						},
					}
				: {}),
		}
	}
	/** The window the app is told of is the one the conversation is summarised against. */
	const withLimitedWindow = (record: AcpRuntimeRecord, event: SessionEvent): SessionEvent => {
		if (event.type !== 'token_usage_updated' && event.type !== 'compaction_started') return event
		const window = event.contextWindowTokens
		if (!window) return event
		// A fallback that served the reply names its own model, whose picked size is the one in force.
		const served = 'settingsKey' in event ? event.settingsKey : undefined
		const size = record.session.autoCompactReading?.({
			modelWindow: window,
			...(served ? { modelKey: served } : {}),
		}).sizeTokens
		return size !== undefined && size < window ? { ...event, contextWindowTokens: size } : event
	}
	/** The last figures of an open conversation; before its first reply, those its log holds. */
	const figuresOf = async (
		sessionId: string,
		record: AcpRuntimeRecord,
	): Promise<{
		readonly tokens?: number
		readonly windowTokens?: number
		readonly measuredBy?: 'provider' | 'estimate'
		readonly sizeOutOfDate?: boolean
	} | null> => {
		const figures = contextTracker.figures(sessionId)
		if (figures?.windowTokens || !record.conversations) return figures ?? null
		const saved = await loadConversationSnapshot(record.conversations, asSessionId(sessionId))
		return storedContext(saved.records, saved.messages)
	}
	/** Says a conversation's usage again, outside a reply: its window or its size changed. */
	const announceUsage = async (
		sessionId: string,
		record: AcpRuntimeRecord,
		modelKey: string | undefined,
	): Promise<void> => {
		try {
			const figures = await figuresOf(sessionId, record)
			if (!figures?.windowTokens) return
			const size = record.session.autoCompactReading?.({
				modelWindow: figures.windowTokens,
				...(modelKey ? { modelKey } : {}),
			}).sizeTokens
			const window = limitedWindow(figures.windowTokens, size)
			runtimeOptions.observeWindow?.(sessionId, window)
			const log = record.conversations?.paths.sessionLog({ sessionId: asSessionId(sessionId) })
			const cost = log ? await readDesktopSavedCost(log).catch(() => undefined) : undefined
			runtimeOptions.announce?.(USAGE_NOTIFICATION, {
				sessionId,
				...(figures.tokens !== undefined ? { contextTokens: figures.tokens } : {}),
				contextWindowTokens: window,
				// A size out of date is no longer the provider's count, whatever first measured it.
				...(figures.measuredBy
					? { contextMeasuredBy: figures.sizeOutOfDate ? 'estimate' : figures.measuredBy }
					: {}),
				...cost,
			})
		} catch {
			// What changed is saved; a ring that could not be redrawn follows at the next reply.
		}
	}
	/** Says the usage again for every open conversation of a model whose size just changed. */
	const announceWindows = async (key: string): Promise<void> => {
		for (const [sessionId, record] of records) {
			const read = record.session.autoCompactReading
			if (!read || record.ownedPal) continue
			const used = autoIsActive(sessionId, bootstrapCtx.config, false)
				? read().modelKey
				: autoCompactModelKey(record.provider, record.model)
			if (used === key) await announceUsage(sessionId, record, key)
		}
	}
	/**
	 * A summary made by hand reports no usage: the size now is the last count less what the summary
	 * shed, and the app is told so before the answer.
	 */
	const announceSummarised = async (
		sessionId: string,
		record: AcpRuntimeRecord,
		tokensBefore: number,
		tokensAfter: number,
	): Promise<void> => {
		contextTracker.shed(sessionId, tokensBefore - tokensAfter, tokensAfter)
		await announceUsage(sessionId, record, undefined)
	}
	/** The views a turn's events feed, new or retried. */
	const observeViews = (sessionId: string, record: AcpRuntimeRecord, event: SessionEvent): void => {
		try {
			contextTracker.observe(sessionId, event)
			runtimeOptions.observeEvent?.(
				sessionId,
				withLimitedWindow(record, event),
				record.conversations?.paths.sessionLog({ sessionId: asSessionId(sessionId) }),
			)
			titleFeed?.observe(sessionId, event)
		} catch {
			/* An observer is a view of the turn, never part of it. */
		}
	}
	const prompts = {
		load: async (sessionId: string, requestedCwd?: string) => {
			if (!requestedCwd) throw new Error('A project is required to load a conversation.')
			const root = resolveNamzuHome()
			const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
			if (!trust.allowed) throw new Error(trust.message)
			const target = await deps.resolveSession(sessionId)
			const reading = await openReadScope(trust.cwd, root)
			try {
				assertReadTrust(trust.cwd, reading.state)
				await deps.palBinding?.(trust.cwd, target.sessionId, reading.state)
				const history = await loadResumableConversation(reading.state, target.sessionId, {
					kept: true,
				})
				// Commands cut off when it was last closed are named as it opens. The model is told
				// with the first message, when the session is made ready and looks again.
				if (runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY) && !records.has(sessionId)) {
					const paths = reading.state.paths
					const commands = cutJobNotices(paths, target.sessionId, () => false).flatMap(
						(notice) => notice.commands ?? [],
					)
					if (commands.length > 0)
						runtimeOptions.announce?.(JOBS_CUT_NOTIFICATION, { sessionId, commands })
				}
				return history
			} finally {
				reading.close()
			}
		},
		run: async (
			request: Parameters<AcpAgentGateway['prompt']>[0],
			repeatFailed = false,
			livePoint?: SendOptions['livePoint'],
		) => {
			const began = { turn: false }
			try {
				const outcome = await prompts.runTurn(request, repeatFailed, began, livePoint)
				// Stopped while the session was still being made ready: no turn holds the message.
				const notSent: true | undefined =
					!began.turn && !repeatFailed && outcome.stopReason === 'cancelled' ? true : undefined
				return { ...outcome, notSent }
			} catch (error) {
				if (began.turn || repeatFailed) throw error
				if (request.signal.aborted) return { stopReason: 'cancelled', notSent: true as const }
				throw markNotSent(error)
			}
		},
		runTurn: async (
			{
				sessionId,
				prompt,
				attachments,
				options,
				pasted,
				notice,
				command,
				replaces,
				cwd,
				onEvent,
				signal,
				ask,
				history: cached,
			}: Parameters<AcpAgentGateway['prompt']>[0],
			repeatFailed: boolean,
			began: { turn: boolean },
			livePoint?: SendOptions['livePoint'],
		) => {
			let record: AcpRuntimeRecord
			try {
				// A scheduled run whose service is signed out is not continued on another service:
				// the person signs in again, or picks a model by hand, first.
				const ran = selections.has(sessionId) ? undefined : scheduledRunModel(sessionId)
				if (ran && !hasProvider(await probeFor(ran.provider), ran.provider))
					throw engineFailure(
						'run-service-signed-out',
						`This task ran on ${serviceLabel(ran.provider)}, which needs signing in. Sign in to ${serviceLabel(ran.provider)} in Settings, or choose another model, then send again.`,
					)
				const launch =
					!livePoint &&
					!repeatFailed &&
					!attachments?.length &&
					!pasted?.length &&
					liveScreens.has(sessionId) &&
					explicitPanelLaunch(prompt) &&
					panelTools(prompt).includes('computer_task')
				// A turn that only reports background work is left with the session that ran it.
				// A change held back by background work is said, as one more thing the engine waits on. An
				// older app ignores a phase it does not know.
				if (prompt !== WORK_WAKE_PREFIX && (await takeChangedSettings(sessionId)) === 'waiting')
					runtimeOptions.announce?.(ACTIVITY_NOTIFICATION, {
						sessionId,
						phase: 'settings-waiting',
					})
				record = await ensureSession(
					sessionId,
					cwd,
					signal,
					livePoint ? 'selection' : launch ? 'launch' : undefined,
				)
			} catch (error) {
				if (signal.aborted) return { stopReason: 'cancelled' }
				throw error
			}
			// The Overview's first turn: the app asks for it with a sentinel prompt, and only a conversation
			// that is the Overview of a project, with the setting on, may run it.
			const access = computerSessions.get(sessionId)
			const standalone = access === 'open' || access === 'full'
			if (livePoint && (!standalone || repeatFailed || signal.aborted))
				throw new Error('This screen selection is no longer available.')
			// Full access is a grant held by the desktop for its screen tools only.
			// It does not enable the general bypass mode or override managed restrictions.
			if (access === 'full') {
				const refusal = launchRefusal('bypass', {
					settings: record.permissionSettings,
				})
				if (refusal) throw new Error(refusal)
			}
			const overviewFirst = !standalone && !repeatFailed && prompt === OVERVIEW_FIRST_TURN_PREFIX
			let overviewFirstText: string | undefined
			let overviewNoFolders = false
			if (overviewFirst) {
				const gate = record.overviewFirstTurn?.()
				if (!gate?.ok) throw new Error(gate?.reason ?? 'This conversation is not an Overview.')
				// A project with no folder has nothing to look at but its own files area: the turn gets no
				// file tools and is told the names in it, so it greets without visible steps.
				overviewNoFolders =
					gate.project.folderless === true && projectFoldersFor(record.cwd).length === 0
				overviewFirstText = overviewFirstTurnPrompt(
					gate.project,
					overviewNoFolders ? { files: await filesInProjectFolder(record.cwd) } : undefined,
				)
			}
			let repeatedMessageId: string | undefined
			let repeatedPasted: UserMessage['pasted']
			let retryNote: string | undefined
			let requiredAttachments: readonly MessageAttachment[] | undefined = attachments
			if (repeatFailed) {
				const reading = await openReadScope(record.cwd, resolveNamzuHome())
				try {
					assertReadTrust(record.cwd, reading.state)
					const target = await deps.resolveSession(sessionId)
					await requireWritableConversation(reading.state, target.sessionId, 'try again')
					const saved = await loadConversationSnapshot(reading.state, target.sessionId)
					const records = [...saved.records].reverse()
					const end = records.find(
						(entry) =>
							entry.type === 'turn_started' ||
							entry.type === 'turn_completed' ||
							entry.type === 'turn_failed' ||
							entry.type === 'turn_paused' ||
							entry.type === 'turn_resuming',
					)
					if (end?.type !== 'turn_failed' || end.failure?.code === 'abandoned')
						throw new Error('There is no saved failed message to try again.')
					const start = records.find(
						(entry) => entry.type === 'turn_started' && entry.turnId === end.turnId,
					)
					if (start?.type !== 'turn_started')
						throw new Error('There is no saved failed message to try again.')
					// A retry turn starts without another user row. Its origin links to the same message.
					const origin =
						start.origin?.protocol === 'desktop' ? start.origin.externalTurnId : undefined
					const messageId = origin?.startsWith('retry:')
						? origin.slice('retry:'.length)
						: start.userMessageId
					const last = saved.messages.find(
						(message) =>
							message.id === messageId &&
							message.role === 'user' &&
							(!message.source || isOperatorShellMessage(message)),
					)
					if (last?.role !== 'user')
						throw new Error('There is no saved failed message to try again.')
					repeatedMessageId = messageId
					if (attemptRanAStep(saved.records, messageId)) retryNote = RETRY_AFTER_ERROR_NOTE
					prompt = last.content ?? ''
					repeatedPasted = last.pasted
					requiredAttachments = last.attachments
				} finally {
					reading.close()
				}
			}
			const mediaKinds = requiredAttachments?.map((file) =>
				file.type === 'stored' ? file.kind : (file.type ?? 'image'),
			)
			if (record.session.imageAttachmentsSupported === false && mediaKinds?.includes('image'))
				throw new Error(
					'This model cannot receive images. Choose a model that supports images before sending this attachment.',
				)
			if (record.session.documentAttachmentsSupported === false && mediaKinds?.includes('document'))
				throw new Error(
					'This model cannot receive documents. Choose a model that supports documents before sending this attachment.',
				)
			// Wraps `onEvent`, not aliases it: `toAcpSessionUpdate` reads
			// `presenter` synchronously while building the update this call
			// produces, so `activeRecord` is `record` for exactly that
			// synchronous span and restored (not just cleared) afterward — a
			// concurrent session's own routed event, firing between two of
			// this session's, sets and restores the SAME variable around its
			// own span without corrupting this one. `routedEvent`, not
			// `onEvent`, is what the `finally` below compares against, since
			// `record.route` never holds `onEvent` itself anymore.
			let liveInbox: LivePromptInbox | undefined
			let liveTurn: { mode: PermissionMode } | undefined
			// A skill the person ran keeps its hooks only when its line went on.
			let commandHooks: { readonly remove: () => void } | undefined
			// A wake turn that did not reach its end (Stop, an error) does not ask for another at once:
			// that would start the same turn again the moment the person stopped it.
			let jobWakeSettled = prompt !== WORK_WAKE_PREFIX
			// A conversation with no name is asked for one beside each turn until it has one.
			if (
				!livePoint &&
				!repeatFailed &&
				prompt.trim().length > 0 &&
				wakeRunOf(prompt) === undefined &&
				prompt !== WORK_WAKE_PREFIX &&
				prompt !== GOAL_WAKE_PREFIX &&
				prompt !== WORKTREE_WAKE_PREFIX &&
				!overviewFirst
			)
				titleFeed?.expect(sessionId, parseShellRecord(prompt)?.command ?? prompt)
			// The goal's turn this prompt runs, once one is admitted below.
			let goalRound: GoalRoundAuthority | undefined
			let goalTurnRecord: TurnOutcome | undefined
			let goalSpent: { tokens: number; costUsd: number | undefined } | undefined
			let goalCompleted = false
			const routedEvent = (event: SessionEvent): void => {
				if (event.type === 'turn_started') {
					record.lastTurnId = event.turnId
					began.turn = true
				}
				if (
					event.type === 'turn_completed' ||
					event.type === 'turn_failed' ||
					event.type === 'turn_paused'
				)
					liveInbox?.close()
				const outer = activeRecord
				activeRecord = record
				try {
					onEvent(event)
					observeActivity(sessionId, event)
				} finally {
					activeRecord = outer
				}
				observeViews(sessionId, record, event)
			}
			record.route = routedEvent
			record.turnPolicy?.begin()
			try {
				holdToToolServers(record)
				if (record.pluginMcpRetries?.size || record.mcpRetries?.size)
					await retryPluginMcpServers(record)
				// A plugin's server may still be answering: the reply says what is missing only once it has.
				if (!record.ownedPal && showsMissingToolServers())
					await waitForOperation(record.session.pluginsSettled?.() ?? Promise.resolve(), signal)
				const toolServerNote = reportMissingToolServers(sessionId, record)
				reportContextCuts(sessionId, record)
				let stopReason: string | undefined
				let pausedReply = false
				let failureMessage: string | undefined
				let failureClass: object | undefined
				let settledHistory: readonly Message[] | undefined
				const onPermission = personAskOf(sessionId, record, { ask, signal, access, livePoint })
				// A turn the app starts for a run that ended carries the run's end as its message, written
				// here, never the person's words; the app drew no message of theirs for it.
				const waking = wakeRunOf(prompt)
				// A turn the app starts because background commands ended carries their end notices, as
				// the same words the terminal's model reads, and nothing the person typed.
				const jobWake = prompt === WORK_WAKE_PREFIX
				// The reports this wake carries are fixed here; one that arrives while the turn is being
				// prepared is not marked as told, so it waits for the next turn.
				const wakeMailEntries = jobWake ? [...(record.leadNews ?? [])] : []
				const wakeMail = wakeMailEntries.map((entry) => entry.text).join('\n\n')
				const wakeMonitors = jobWake ? record.session.monitors?.peek() : undefined
				const jobWoken = jobWake
					? [wakeMonitors?.text, wakeMail].filter(Boolean).join('\n\n') || undefined
					: undefined
				if (jobWake && !jobWoken) throw new Error('Nothing new to report.')
				const woken =
					jobWoken ??
					// The turn that goes on after a move the model asked for: nothing the person typed.
					(prompt === WORKTREE_WAKE_PREFIX ? WORKTREE_WAKE_TEXT : undefined) ??
					(waking !== undefined && record.workflowNews?.has(waking)
						? (record.workflowNews.get(waking) as string)
						: undefined)
				if (waking !== undefined && woken === undefined)
					throw new Error('That workflow has nothing new to report.')
				if (waking !== undefined) record.workflowNews?.delete(waking)
				// A turn the app starts for the goal: admitted by the same rules as the terminal's.
				const goalWake = prompt === GOAL_WAKE_PREFIX
				let goalMessage: ReturnType<typeof createUserMessage> | undefined
				if (goalWake) {
					const conversations = record.goalConfig ? record.conversations : undefined
					const admission = conversations
						? await goals.admit({ sessionId: asSessionId(sessionId), conversations })
						: undefined
					// A limit, a check-in or a failure is on the goal itself, which the app reads next.
					if (admission?.kind !== 'admitted' || admission.round.kind !== 'goal')
						throw new Error('Nothing new to report.')
					goalRound = admission.round.goalRound
					// A conversation a goal opened is named after the goal, not after nothing.
					titleFeed?.expect(sessionId, goalRound.objective)
					goalMessage = createUserMessage(admission.round.text, undefined, {
						type: 'goal-round',
						goalId: goalRound.id,
						objective: goalRound.objective,
						goalRevision: goalRound.revision,
						round: goalRound.round,
						maxGoalRounds: goalRound.maxGoalRounds,
					})
				}
				const typed = goalMessage
					? goalMessage
					: overviewFirstText !== undefined
						? createUserMessage(overviewFirstText, undefined, {
								type: 'runtime-context',
								kind: 'turn-context',
							})
						: woken !== undefined
							? createUserMessage(woken, undefined, {
									type: 'runtime-context',
									kind: 'task-completion',
								})
							: createUserMessage(
									prompt,
									attachments,
									// A `!` command's record sent as the message keeps the mark the terminal gives it.
									!attachments?.length && parseShellRecord(prompt)
										? OPERATOR_SHELL_SOURCE
										: undefined,
								)
				// The host checked the ranges against `prompt`; each gets its own nonce, kept
				// with the message so every request and a resume frame it the same way.
				const marked: Message = pasted?.length
					? {
							...typed,
							pasted: pasted.map((range) => ({ ...range, nonce: newPasteNonce(prompt) })),
						}
					: typed
				const pastedMessage: Message =
					notice && marked.role === 'user' ? { ...marked, notice } : marked
				// A message that replaces the last one starts from the conversation before it.
				let history = cached as Message[]
				if (takenFrom.has(sessionId) && record.conversations) {
					history = (await loadConversationSnapshot(record.conversations, asSessionId(sessionId)))
						.messages
					takenFrom.delete(sessionId)
				}
				const replaced = replaces as ReplacedUserMessage | undefined
				let replaceFrom: ReplacedUserMessage | undefined
				if (replaced) {
					if (
						record.ownedPal ||
						standalone ||
						repeatFailed ||
						woken !== undefined ||
						goalWake ||
						overviewFirst
					)
						throw new Error('This message can’t be replaced here.')
					if (!record.conversations) throw new Error('This conversation can’t be changed here.')
					const saved = await loadConversationSnapshot(record.conversations, asSessionId(sessionId))
					history = historyBeforeReplaced(saved.messages, saved.records, replaced)
					replaceFrom = replaced
				}
				// When the person sent it, and how long after their last message.
				const timeNote = messageTimeNote({
					now: typed.timestamp ?? Date.now(),
					previous: previousSentAt(history),
				})
				const userMessage: Message = timeNote ? { ...pastedMessage, timeNote } : pastedMessage
				// The kernel already reads the durable conversation for a fresh turn.
				const messages = repeatFailed ? [] : [...history, userMessage]
				if (!overviewFirst && !standalone) await readUnknownEffort(record.session, options)
				const settings = validateComposerSendSettings(
					// A short turn: a low effort when the model has that level, and nothing else of the composer's.
					overviewFirst
						? !record.session.reasoningEffortInferred &&
							record.session.reasoningEffortLevels?.includes(OVERVIEW_FIRST_TURN_EFFORT)
							? { effort: OVERVIEW_FIRST_TURN_EFFORT }
							: undefined
						: standalone
							? { permissionMode: 'prompt' }
							: options,
					record.session,
					record.ownedPal ? 'auto' : 'prompt',
				)
				await assertSpeedAvailable(record, settings.speed)
				// The mode the person chose while this was being made ready is the one it goes under.
				const turn = { mode: personModes.get(sessionId) ?? settings.permissionMode }
				assertModeAllowed(record, turn.mode)
				// A classifier that stops being trusted drops the rest of this turn to
				// asking, which the person sees as the approval prompts they now get.
				liveTurn = turn
				record.liveMode = turn
				record.lastMode = turn.mode
				record.workflowReview = { ask: onPermission, turn }
				// The line the person submitted names one of their commands: run it now, in the mode
				// this message goes under. Nothing else that starts with `/` is read as a command.
				if (
					command !== undefined &&
					userMessage.role === 'user' &&
					!livePoint &&
					!repeatFailed &&
					woken === undefined &&
					!goalWake &&
					overviewFirstText === undefined &&
					!record.ownedPal &&
					!standalone
				) {
					let run: TypedCommandRun
					if (command.trim() === '/init') run = await initCommand(record.folder)
					else {
						const commands = withMcpSkillCommands(
							await conversationCommands({
								cwd: record.folder,
								skills: record.skillsConfig,
								...pluginSourcesOn(record.session, record.pluginFolders),
							}),
							record.session.mcpSkillMenu?.list() ?? [],
						)
						// A skill may list connectors nothing has: asked before it runs.
						await offerSkillConnectors(sessionId, record, command, commands, signal)
						run = await runTypedCommand({
							line: command,
							commands,
							session: record.session,
							mode: () => turn.mode,
							signal,
						})
					}
					commandHooks = run.hooks
					signal.throwIfAborted()
					messages[messages.length - 1] = { ...userMessage, commandText: run.commandText }
				}
				// What the message names with `@` is told the model beside it; the message stays as typed.
				if (
					userMessage.role === 'user' &&
					!livePoint &&
					!repeatFailed &&
					woken === undefined &&
					overviewFirstText === undefined &&
					!record.ownedPal &&
					!standalone &&
					// What a command printed names nothing the person asked for.
					!isOperatorShellMessage(userMessage)
				) {
					const note = await desktopMentionNotes(prompt, pasted, () =>
						mentionPlace(record, sessionId),
					)
					signal.throwIfAborted()
					const last = messages[messages.length - 1] as UserMessage
					if (note)
						messages[messages.length - 1] = {
							...last,
							commandText: last.commandText ? `${last.commandText}\n\n${note}` : note,
						}
				}
				if (!record.ownedPal && !standalone) {
					liveInbox = openLiveInbox(sessionId, record, routedEvent, signal)
					// What the composer sent, not what a first turn was lowered to.
					liveInbox.began = { effort: options?.effort, speed: options?.speed }
				}
				// Snapshot before admission; a later/current lease is never historical proof.
				const computer = readyComputerPin(record)
				const original = {
					turnId: '',
					settings: { ...settings, permissionMode: turn.mode },
					...(computer ? { computer } : {}),
				}
				const inputInbox = liveInbox
				const news = await heldNewsOf(
					sessionId,
					record,
					jobWake ? wakeMailEntries : undefined,
					wakeMonitors,
				)
				const hostNotes = [
					...(retryNote ? [retryNote] : []),
					...(toolServerNote ? [toolServerNote] : []),
					...news.notes,
				]
				// A turn the host before this one left with nobody running it is closed, not waited for;
				// the same rule the status applies, so a message and the status never disagree.
				if (record.conversations)
					await settleTurnOfGoneHost(record.conversations, sessionId).catch(() => false)
				const undoNote = undoNotes.get(sessionId)?.join('\n\n')
				undoNotes.delete(sessionId)
				// A conversation's name being saved holds its log for a moment; the turn goes after it.
				await titleFeed?.saved(sessionId)
				await heldNames.settled(sessionId)
				// A conversation picked up after its prompt cache lapsed is re-read at full
				// price anyway: old tool results can go now. Read before this turn's calls.
				const staleResults = record.session.clearStaleResultsAfterIdle
					? record.staleResults.staleResultsRequest()
					: undefined
				// Short app references in a typed search need local resolution. Keep
				// the entire original goal on the normal permissioned operator path.
				// A live point carries its own validated request. The words of a label decide nothing.
				// In a live voice session the voice model has already decided that the request is a task
				// for this screen, so the engine does not look for a verb it knows in it.
				// What a typed request means is the model's to decide, in any language: every request a
				// person sends in a computer session is offered the computer, to look and to act. The
				// words only say whether the helper is readied at once.
				const liveScreen = liveScreens.has(sessionId)
				let panelScope: readonly string[] | undefined = !standalone
					? undefined
					: livePoint || liveScreen || panelTools(prompt).length > 0
						? ['computer_use', 'computer_task']
						: []
				if (
					panelScope?.length === 0 &&
					!livePoint &&
					!repeatFailed &&
					!pasted?.length &&
					!attachments?.length &&
					(await record.searchApp?.(prompt, signal))
				) {
					signal.throwIfAborted()
					if (computerSessions.get(sessionId) !== access)
						throw new Error('The computer session ended.')
					panelScope = ['computer_use', 'computer_task']
				}
				// A turn that only reports background work carries no request of the person's.
				const computerOnDemand = panelScope?.length === 0 && woken === undefined
				if (computerOnDemand) panelScope = ['computer_use', 'computer_task']
				// What this host sets for the reply itself, kept for a retry of it.
				const asSent = {
					...(panelScope ? { onlyTools: panelScope } : {}),
					...(computerOnDemand ? { computerOnDemand: true as const } : {}),
					// While the live screen is shared, words come from its voice model, not the keyboard.
					...(standalone && liveScreen && !repeatFailed ? { voiceCommand: true as const } : {}),
					// The words the person sent: a target such as +500k is read from these only, never
					// from what they pasted or quoted.
					typedInput:
						woken !== undefined || goalWake || overviewFirst
							? ''
							: typedTextOf({
									...(userMessage as UserMessage),
									...(repeatedPasted ? { pasted: repeatedPasted } : {}),
								}),
					// The first turn offers a short list of tools, so it cannot start a thread, edit a file
					// or run a command, and runs on the small model when one is set aside.
					...(overviewFirst
						? {
								onlyTools: overviewNoFolders
									? OVERVIEW_FIRST_TURN_TOOLS_NO_FOLDER
									: OVERVIEW_FIRST_TURN_TOOLS,
								smallModel: true as const,
							}
						: {}),
				}
				const move = worktreeMoveOf(record)
				for await (const event of record.session.send(messages, {
					...settings,
					...move.options,
					...(record.connectionWait ? { connectionWait: record.connectionWait } : {}),
					permissionMode: turn.mode,
					// The configuration's per-turn choices: hypermode, refusal fallback.
					...record.turnOptions,
					...(panelScope ? { permissionMode: 'prompt' as const } : {}),
					...(livePoint ? { livePoint, refusalFallback: 'off' as const } : {}),
					...(replaceFrom ? { replaceFrom } : {}),
					// The composer's own choice for this conversation wins over the saved one, and is
					// never sent while dynamic workflows are off.
					...(record.workflowsOff || livePoint
						? { hypermode: undefined }
						: settings.hypermode !== undefined
							? { hypermode: settings.hypermode }
							: {}),
					...(staleResults ? { clearStaleToolResults: staleResults } : {}),
					...asSent,
					...(repeatedMessageId
						? { origin: { protocol: 'desktop', externalTurnId: `retry:${repeatedMessageId}` } }
						: {}),
					...(goalRound ? { goalRound, origin: { protocol: 'desktop', kind: 'goal-round' } } : {}),
					// A thread outlives this reply and keeps this asker: it reads the person's latest mode.
					currentPermissionMode: () => record.liveMode?.mode ?? record.lastMode ?? turn.mode,
					onAutoModeLimit: onAutoModeLimitOf(record, turn),
					...(undoNote ? { systemNote: undoNote } : {}),
					...(computer
						? { assertExecutionAllowed: () => assertRetryComputer(record, original) }
						: {}),
					signal,
					onPermission,
					// The `workflow` tool is offered to an app that says it draws a workflow's review,
					// run and end (`namzu/workflows`); an older app never gets a tool it cannot show.
					// A run outlives this turn, so its agents ask through the conversation, not through
					// this turn's own asker.
					...(runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY)
						? {
								workflowReview: workflowReviewerOf(record, () => records.get(sessionId) === record),
							}
						: {}),
					// The screen question is the person's yes on its own card, never a standing one;
					// every other question goes to the app as a card of its own.
					...onQuestionOf(sessionId, ask, signal),
					// Asked after the turn: a card that holds no reply and no message back.
					...(questionRelay && !record.ownedPal
						? { onHostQuestion: questionRelay.hostQuestion(sessionId) }
						: {}),
					...planOptionsOf(sessionId, record, signal),
					...(hostNotes.length > 0 ? { hostContext: () => hostNotes } : {}),
					...(inputInbox ? liveInputOptionsOf(sessionId, inputInbox) : {}),
					onConversationMessages: (messages) => {
						settledHistory = [...messages]
					},
				})) {
					pullRequestLinks.observe(sessionId, event)
					if (event.kind === 'usage') {
						record.staleResults.recordCall(event.cache)
						goalSpent = { tokens: event.totalTokens, costUsd: event.cost?.totalCost }
					}
					if (event.kind === 'done') {
						goalTurnRecord = event.outcome
						goalCompleted = event.stopReason === undefined || event.stopReason === 'end_turn'
					}
					if (event.kind === 'done' || event.kind === 'error' || event.kind === 'paused')
						liveInbox?.close()
					if (event.kind === 'done') stopReason = event.stopReason
					else if (event.kind === 'error' || event.kind === 'paused') {
						stopReason = signal.aborted ? 'cancelled' : 'error'
						if (event.kind === 'error' && !signal.aborted) {
							failureMessage = event.message
							failureClass = classOf(event)
						}
						if (event.kind === 'paused') {
							pausedReply = true
							const routed = record.session.autoRouteOf?.(event.turnId)
							record.retrySettings = {
								...original,
								turnId: event.turnId,
								settings: {
									...(liveInbox?.reached(settings) ?? settings),
									permissionMode: turn.mode,
								},
								asSent,
								...(routed ? { routed } : {}),
							}
							await keepRetrySettings(record, sessionId)
							// A browser with no window is closed so `namzu browser login` can take its profile.
							const browser = record.session.browser
							if (event.handoff && browser?.status().headless && browser.status().where !== 'pane')
								void browser.release().catch(() => {})
						}
					}
				}
				if (signal.aborted) stopReason = 'cancelled'
				move.announce(sessionId, stopReason === 'end_turn')
				if (stopReason === 'end_turn') jobWakeSettled = true
				if (stopReason === 'end_turn') news.told()
				// A paused wake's notices are in the conversation, as its message: they are told, and
				// a retry of it does not say them again.
				else if (jobWake && pausedReply) {
					if (wakeMonitors?.ids.length) record.session.monitors?.acknowledge(wakeMonitors.ids)
					if (record.leadNews && wakeMailEntries.length > 0) {
						const said = new Set(wakeMailEntries.map((entry) => entry.id))
						for (let at = record.leadNews.length - 1; at >= 0; at--)
							if (said.has(record.leadNews[at]?.id ?? -1)) record.leadNews.splice(at, 1)
						record.saveLeadNews?.()
					}
				}
				if (stopReason === 'error' && settledHistory === undefined && failureMessage)
					throw Object.assign(new Error(failureMessage), failureClass)
				return {
					...(stopReason === undefined ? {} : { stopReason }),
					...(settledHistory === undefined ? {} : { history: settledHistory }),
				}
			} finally {
				liveInbox?.close()
				if (!began.turn) commandHooks?.remove()
				// What a goal's turn used is written before the app asks what comes next.
				if (goalRound && record.conversations)
					await goals.ended(
						{ sessionId: asSessionId(sessionId), conversations: record.conversations },
						goalRound,
						{
							completed: goalCompleted && !signal.aborted,
							record: goalTurnRecord,
							tokens: goalSpent?.tokens,
							costUsd: goalSpent?.costUsd,
						},
					)
				// The person stopped: no automatic turn follows until they resume the goal.
				if (signal.aborted) goals.stop(asSessionId(sessionId))
				if (liveTurn && record.liveMode === liveTurn) record.liveMode = undefined
				if (record.route === routedEvent) {
					record.route = undefined
					record.turnPolicy?.end()
				}
				announceTailNews(sessionId, record, { settled: jobWakeSettled, signal })
				void saveHeldName(sessionId)
					.then(() => titleFeed?.flush(sessionId))
					.finally(() => pullRequestLinks.flush(sessionId))
			}
		},
	}
	const singleRun: AcpAgentGateway = {
		load: prompts.load,
		prompt: (request) => prompts.run(request),
		retry: async ({ sessionId, turnId, checkpointId, options, cwd, signal, onEvent, ask }) => {
			const record = await ensureSession(sessionId, cwd, signal)
			if (!record.conversations || !record.session.resumePaused)
				throw new Error(
					'Namzu can’t repeat this reply in this conversation. Continue without it, or send your message again.',
				)
			if (record.route) throw new Error('This conversation already has active work.')
			const target = await deps.resolveSession(sessionId)
			const status = await (deps.readRetryStatus ?? readProviderRetryStatus)(
				record.conversations,
				target.sessionId,
				isOlderDesktop((capability) => runtimeOptions.clientOffers?.(capability) === true),
			)
			// A turn a tool paused for a person continues the same way, from its checkpoint. Both kinds
			// run on the model selected now: the record keeps the model's name but not its service,
			// so an earlier model cannot be put back safely when the person has changed services.
			const handoff = status.retry ? undefined : status.handoff
			const resumable = status.retry ?? handoff
			if (resumable?.turnId !== turnId || resumable.checkpointId !== checkpointId)
				throw new Error(
					status.notice ??
						'This paused reply has changed. Reopen the conversation to see its latest state.',
				)
			const original = record.retrySettings?.turnId === turnId ? record.retrySettings : undefined
			assertRetryComputer(record, original)
			const previous = original?.settings
			if (!previous && options?.permissionMode === undefined)
				throw engineFailure(
					'permission-mode-needed',
					'Namzu can’t restore the approval settings for this reply. Choose how much Namzu may do, then try again.',
				)
			// A computer conversation asks, whatever the composer says.
			const access = computerSessions.get(sessionId)
			await readUnknownEffort(record.session, { ...previous, ...options })
			const settings = validateComposerSendSettings(
				{
					...previous,
					...options,
					...(access === 'open' || access === 'full' ? { permissionMode: 'prompt' as const } : {}),
				},
				record.session,
				'prompt',
			)
			const facts = await readConversationFacts(record.conversations, target.sessionId)
			const started = facts?.startedTurn(turnId)
			const pause = facts?.latestPause(turnId)
			if (!started?.model || (!handoff && !pause?.providerError))
				throw new Error(
					'Namzu can’t confirm which AI service and model this reply used, so it can’t try it again here.',
				)
			if (!record.model)
				throw new Error(
					'Namzu can’t confirm which model this reply used, so it can’t try it again here.',
				)
			const routedEvent = (event: SessionEvent): void => {
				const outer = activeRecord
				activeRecord = record
				try {
					onEvent(event)
					observeActivity(sessionId, event)
				} finally {
					activeRecord = outer
				}
				observeViews(sessionId, record, event)
			}
			await assertSpeedAvailable(record, settings.speed)
			const turn = { mode: personModes.get(sessionId) ?? settings.permissionMode }
			assertModeAllowed(record, turn.mode)
			record.route = routedEvent
			record.turnPolicy?.begin()
			record.liveMode = turn
			record.lastMode = turn.mode
			// Under Auto nobody chose a model: the reply goes on where Auto sent it, as the session
			// keeps it, and naming the session's primary one would move it.
			const auto = autoIsActive(sessionId, bootstrapCtx.config, record.ownedPal)
			if (!handoff && !auto)
				retriedOn.set(turnId, {
					provider: record.provider,
					model: record.model,
				})
			let stopReason: string | undefined
			let liveInbox: LivePromptInbox | undefined
			try {
				holdToToolServers(record)
				if (record.pluginMcpRetries?.size || record.mcpRetries?.size)
					await retryPluginMcpServers(record)
				// As on a message: what is missing is said once a plugin's server has had its say.
				if (!record.ownedPal && showsMissingToolServers())
					await waitForOperation(record.session.pluginsSettled?.() ?? Promise.resolve(), signal)
				let failureMessage: string | undefined
				let failureClass: object | undefined
				const undoNote = undoNotes.get(sessionId)?.join('\n\n')
				undoNotes.delete(sessionId)
				// The turn's last result is the tool saying it needed someone; read alone it looks final.
				const note = [
					undoNote,
					handoff ? handoffContinuationNote(handoff.reason) : undefined,
					reportMissingToolServers(sessionId, record),
				]
					.filter(Boolean)
					.join('\n\n')
				const news = await heldNewsOf(sessionId, record)
				// The conversation's name, as beside a message: asked for while it has none, and no
				// save of one under way while the reply claims the log.
				const asked = original?.asSent?.typedInput
				if (asked?.trim()) titleFeed?.expect(sessionId, asked)
				await titleFeed?.saved(sessionId)
				await heldNames.settled(sessionId)
				// Only for an app that keeps a message the retried reply never read.
				if (
					!record.ownedPal &&
					access !== 'open' &&
					access !== 'full' &&
					runtimeOptions.clientOffers?.(RETRY_LIVE_INPUT_CAPABILITY)
				) {
					liveInbox = openLiveInbox(sessionId, record, routedEvent, signal)
					liveInbox.began = { effort: settings.effort, speed: settings.speed }
				}
				record.workflowReview = {
					ask: personAskOf(sessionId, record, { ask, signal, access }),
					turn,
				}
				const staleResults = record.session.clearStaleResultsAfterIdle
					? record.staleResults.staleResultsRequest()
					: undefined
				const move = worktreeMoveOf(record)
				for await (const event of record.session.resumePaused({
					turnId,
					checkpointId,
					...move.options,
					...(record.connectionWait ? { connectionWait: record.connectionWait } : {}),
					// What a new message carries from the composer and the configuration.
					...settings,
					...record.turnOptions,
					...original?.asSent,
					...(record.workflowsOff
						? { hypermode: undefined }
						: settings.hypermode !== undefined
							? { hypermode: settings.hypermode }
							: {}),
					...(note ? { systemNote: note } : {}),
					signal,
					permissionMode: turn.mode,
					currentPermissionMode: () => record.liveMode?.mode ?? record.lastMode ?? turn.mode,
					...(record.ownedPal
						? { assertExecutionAllowed: () => assertRetryComputer(record, original) }
						: {}),
					...(auto
						? { ...(original?.routed ? { routed: original.routed } : {}) }
						: {
								model: {
									provider: record.provider,
									// The model selected now, which is the failed one unless the person
									// changed it.
									model: record.model,
									...(settings.effort ? { effort: settings.effort } : {}),
								},
							}),
					...(staleResults ? { clearStaleToolResults: staleResults } : {}),
					onAutoModeLimit: onAutoModeLimitOf(record, turn),
					onPermission: personAskOf(sessionId, record, { ask, signal, access }),
					...(runtimeOptions.clientOffers?.(WORKFLOW_CAPABILITY)
						? {
								workflowReview: workflowReviewerOf(record, () => records.get(sessionId) === record),
							}
						: {}),
					...onQuestionOf(sessionId, ask, signal),
					...(questionRelay && !record.ownedPal
						? { onHostQuestion: questionRelay.hostQuestion(sessionId) }
						: {}),
					...planOptionsOf(sessionId, record, signal),
					...(news.notes.length > 0 ? { hostContext: () => news.notes } : {}),
					...(liveInbox ? liveInputOptionsOf(sessionId, liveInbox) : {}),
				})) {
					pullRequestLinks.observe(sessionId, event)
					if (event.kind === 'usage') record.staleResults.recordCall(event.cache)
					if (event.kind === 'done' || event.kind === 'error' || event.kind === 'paused')
						liveInbox?.close()
					if (event.kind === 'done') stopReason = event.stopReason
					if (event.kind === 'paused') {
						stopReason = 'paused'
						record.retrySettings = {
							...original,
							turnId: event.turnId,
							settings: {
								...(liveInbox?.reached(settings) ?? settings),
								permissionMode: turn.mode,
							},
						}
						await keepRetrySettings(record, sessionId)
					}
					if (event.kind === 'error') {
						stopReason = 'error'
						failureMessage = event.message
						failureClass = classOf(event)
					}
				}
				if (signal.aborted) stopReason = 'cancelled'
				move.announce(sessionId, stopReason === 'end_turn')
				if (stopReason === 'end_turn') news.told()
				if (failureMessage && !signal.aborted)
					throw Object.assign(new Error(failureMessage), failureClass)
				return {
					...(stopReason ? { stopReason } : {}),
					history: await loadConversation(record.conversations, target.sessionId),
				}
			} finally {
				liveInbox?.close()
				if (record.route === routedEvent) {
					record.route = undefined
					record.turnPolicy?.end()
				}
				if (record.liveMode === turn) record.liveMode = undefined
				announceTailNews(sessionId, record, { settled: stopReason === 'end_turn', signal })
				void saveHeldName(sessionId)
					.then(() => titleFeed?.flush(sessionId))
					.finally(() => pullRequestLinks.flush(sessionId))
			}
		},
	}

	// A pause on a network, server or rate-limit failure is waited out and resumed here, in view of
	// the person (a "retrying in N s" line), a few times before it is shown as a stop with Try again.
	const resumePausedRun = singleRun.retry as NonNullable<AcpAgentGateway['retry']>
	const resumableTurn = async (
		sessionId: string,
		cwd: string,
		signal: AbortSignal,
	): Promise<{ turnId: string; checkpointId: string } | undefined> => {
		try {
			const record = await ensureSession(sessionId, cwd, signal)
			if (!record.conversations) return undefined
			const target = await deps.resolveSession(sessionId)
			const status = await (deps.readRetryStatus ?? readProviderRetryStatus)(
				record.conversations,
				target.sessionId,
			)
			return status.retry
				? { turnId: status.retry.turnId, checkpointId: status.retry.checkpointId }
				: undefined
		} catch {
			return undefined
		}
	}
	// A person's action on a conversation ends the automatic wait of a paused turn in it at once.
	const personWatchers = new Map<string, Set<() => void>>()
	const watchPerson = (sessionId: string) => (wake: () => void) => {
		const set = personWatchers.get(sessionId) ?? new Set()
		personWatchers.set(sessionId, set)
		set.add(wake)
		return () => {
			set.delete(wake)
			if (set.size === 0) personWatchers.delete(sessionId)
		}
	}
	// The replies an outage stopped for good, by conversation: the app is told, and tries them again
	// when the network is back. Anything the person does in the conversation takes it off the list.
	const awaitingNetwork = new Map<string, string>()
	const personActed = (sessionId: string): void => {
		awaitingNetwork.delete(sessionId)
		for (const wake of [...(personWatchers.get(sessionId) ?? [])]) wake()
	}
	// A Stop takes it off as well, also one that lands after the pause was reported and while the
	// request is still finishing, or after it has.
	const onOutageOf = (sessionId: string, signal: AbortSignal) => (turnId: string) => {
		if (runtimeOptions.projectContext?.().autoContinue === false) return
		awaitingNetwork.set(sessionId, turnId)
		signal.addEventListener('abort', () => awaitingNetwork.delete(sessionId), { once: true })
	}
	/** Marks the asker of a message or a retry as over once that has returned. */
	const untilOver = async <T>(ask: object, reply: () => Promise<T>): Promise<T> => {
		const end = new AbortController()
		replyEnds.set(ask, end)
		try {
			return await reply()
		} finally {
			end.abort()
		}
	}
	const gateway: AcpAgentGateway = {
		...singleRun,
		prompt: (request) => {
			personActed(request.sessionId)
			// The request names the mode chosen up to now.
			personModes.delete(request.sessionId)
			return untilOver(request.ask, () =>
				runWithAutoResume({
					onPersonAction: watchPerson(request.sessionId),
					onOutage: onOutageOf(request.sessionId, request.signal),
					run: (onEvent) => prompts.run({ ...request, onEvent }),
					resume: (target, onEvent) =>
						resumePausedRun.call(singleRun, { ...request, ...target, onEvent }),
					resumable: () => resumableTurn(request.sessionId, request.cwd, request.signal),
					onEvent: request.onEvent,
					signal: request.signal,
				}),
			)
		},
		retry: (request) => {
			personActed(request.sessionId)
			personModes.delete(request.sessionId)
			return untilOver(request.ask, () =>
				runWithAutoResume({
					onPersonAction: watchPerson(request.sessionId),
					onOutage: onOutageOf(request.sessionId, request.signal),
					run: async (onEvent) => {
						// Tried again by the person: a changed setting or key is taken up first.
						await takeChangedSettings(request.sessionId)
						return resumePausedRun.call(singleRun, { ...request, onEvent })
					},
					resume: (target, onEvent) =>
						resumePausedRun.call(singleRun, { ...request, ...target, onEvent }),
					resumable: () => resumableTurn(request.sessionId, request.cwd, request.signal),
					onEvent: request.onEvent,
					signal: request.signal,
				}),
			)
		},
	}

	/**
	 * The same admission `providerRetryStatus` gives a read: this connection is
	 * open, the folder is trusted at the scope's own home, and the scope is the
	 * one this conversation's runtime (if any) was opened under.
	 */
	const admitUndo = async (
		sessionId: string,
		requestedCwd: string,
		authenticated: CliSessionScope,
	) => {
		if (closed) throw new Error('The connection is closed.')
		const trust = deps.decideTrust({
			cwd: requestedCwd,
			trustFlag: false,
			trusted: (dir: string) => isTrustedAtStateRoot(dir, authenticated.root),
		})
		if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
		const record = records.get(sessionId)
		if (record && record.cwd !== trust.cwd)
			throw new Error('This conversation belongs to another project.')
		if (!isTrustedAtStateRoot(trust.cwd, authenticated.root))
			throw new Error('Trust this folder first.')
		const cwd = canonicalProjectPath(trust.cwd)
		const projectRoot = palAtWorkspace(cwd, authenticated.root) ? cwd : cliProjectRoot(cwd)
		if (
			authenticated.projectRoot !== projectRoot ||
			(record?.conversations &&
				(authenticated.root !== record.conversations.root ||
					authenticated.projectId !== record.conversations.projectId ||
					authenticated.tenantId !== record.conversations.tenantId))
		)
			throw new Error(
				'This conversation belongs to a different project or to another Namzu data folder.',
			)
		const target = await deps.resolveSession(sessionId)
		const binding = await deps.palBinding?.(trust.cwd, target.sessionId, authenticated)
		// Where the files that were changed are: the conversation's worktree when it has one.
		const copy = binding
			? undefined
			: await conversationCopy(
					trust.cwd,
					authenticated.paths.sessionDir({ sessionId: target.sessionId }),
				)
		return {
			record,
			cwd: trust.cwd,
			folder: copy?.folder ?? trust.cwd,
			sessionId: target.sessionId,
			binding,
		}
	}
	/**
	 * A live conversation's own store when it has one (two stores over one
	 * directory would each hold a stale picture of the other's writes), else a
	 * cold one built from the directory alone.
	 */
	const withUndoStore = async <T>(
		admitted: Awaited<ReturnType<typeof admitUndo>>,
		scope: CliSessionScope,
		run: (store: FileCheckpointStore) => Promise<T>,
	): Promise<T> => {
		const live = admitted.record?.session.checkpoints
		if (live) {
			await live.open()
			return run(live)
		}
		const id = admitted.sessionId
		const prior = undoTails.get(id) ?? Promise.resolve()
		const turn = prior.then(async () => {
			// A live session opened since: its store owns the directory now.
			if (records.has(id) || constructing.has(id))
				throw new Error('Wait for the conversation to finish opening, then try again.')
			const cold = new FileCheckpointStore(
				scope.paths.fileHistory({ sessionId: asSessionId(id) }),
				admitted.folder,
			)
			try {
				await cold.open()
				return await run(cold)
			} finally {
				await cold.release()
			}
		})
		const tail = turn.then(
			() => undefined,
			() => undefined,
		)
		undoTails.set(id, tail)
		void tail.then(() => {
			if (undoTails.get(id) === tail) undoTails.delete(id)
		})
		return turn
	}
	const mutateHistory = async <T>(
		sessionId: string,
		requestedCwd: string,
		scope: CliSessionScope,
		run: (store: FileCheckpointStore, current: Awaited<ReturnType<typeof admitUndo>>) => Promise<T>,
	): Promise<T> => {
		const admitted = await admitUndo(sessionId, requestedCwd, scope)
		if (undoing.has(sessionId)) throw new Error('Wait for the undo to finish.')
		// Claimed before any further await, so no prompt can start under the undo.
		undoing.add(sessionId)
		try {
			// Looked up again: a prompt may have opened the conversation since admission.
			const current = { ...admitted, record: records.get(sessionId) }
			const { record, binding } = current
			if (binding?.pal.paused) throw new Error('This Pal is paused.')
			if (record?.route || selecting.has(sessionId) || constructing.has(sessionId))
				throw new Error('Wait for the current reply to finish before undoing.')
			if (record?.session.jobs?.().some((job) => job.status === 'running'))
				throw new Error('A background command is still running. Stop it before undoing.')
			if (binding && (await deps.palRuntime?.())?.busy(binding.pal.id))
				throw new Error('Wait for this Pal’s current work to settle before undoing.')
			return await withUndoStore(current, scope, (store) => run(store, current))
		} finally {
			undoing.delete(sessionId)
		}
	}
	const noteFileChanges = async (
		current: Awaited<ReturnType<typeof admitUndo>>,
		changed: readonly string[],
		action: string,
	) => {
		if (changed.length === 0) return
		await current.record?.session.markFilesChanged?.(changed)
		const shown = changed.slice(0, 20).map((path) => relative(current.folder, path) || path)
		const more = changed.length - shown.length
		undoNotes.set(current.sessionId, [
			...(undoNotes.get(current.sessionId) ?? []),
			[
				`The operator ${action}. These files changed outside your tools, so what you remember of them may be stale. Read a file again before you edit it:`,
				...shown.map((path) => `- ${path}`),
				...(more > 0 ? [`- and ${more} more`] : []),
			].join('\n'),
		])
	}
	/** Changes what a conversation holds between replies, where it is this connection's to change. */
	const changeConversation = async (
		sessionId: string,
		requestedCwd: string,
		scope: CliSessionScope,
		change: (conversations: Awaited<ReturnType<typeof openSessions>>) => Promise<void>,
		/** An undo is offered on a conversation just opened to be read, which nothing has loaded. */
		{ unloaded = false }: { unloaded?: boolean } = {},
	) => {
		const admitted = await admitUndo(sessionId, requestedCwd, scope)
		if (admitted.binding) throw new Error('A Pal conversation cannot be changed here.')
		if (
			undoing.has(sessionId) ||
			records.get(sessionId)?.route ||
			selecting.has(sessionId) ||
			constructing.has(sessionId)
		)
			throw new Error('Wait for the current reply to finish.')
		undoing.add(sessionId)
		let opened: Awaited<ReturnType<typeof openSessions>> | undefined
		try {
			const loaded = admitted.record?.conversations
			if (!loaded && !unloaded) throw new Error('Open the conversation again.')
			opened = loaded
				? undefined
				: await (deps.openSessions?.(admitted.cwd) ??
						openSessions(admitted.cwd, { stateRoot: scope.root }))
			// A name being saved gets the log first, so that it cannot land after this.
			await titleFeed?.saved(sessionId)
			await change((loaded ?? opened) as Awaited<ReturnType<typeof openSessions>>)
			takenFrom.add(sessionId)
		} finally {
			if (opened) closeSessions(opened)
			undoing.delete(sessionId)
		}
	}
	const turnUndo: CliTurnUndo = {
		takeBack: (sessionId, requestedCwd, scope, message) =>
			changeConversation(sessionId, requestedCwd, scope, (conversations) =>
				takeBackLastMessage(conversations, asSessionId(sessionId), message, () =>
					titleFeed?.withdraw(sessionId),
				),
			),
		switchRewind: (sessionId, requestedCwd, scope, rewind) =>
			changeConversation(
				sessionId,
				requestedCwd,
				scope,
				(conversations) => switchRewind(conversations, asSessionId(sessionId), rewind),
				{ unloaded: true },
			),
		status: async (sessionId, requestedCwd, scope, turnIds) => {
			const admitted = await admitUndo(sessionId, requestedCwd, scope)
			return withUndoStore(admitted, scope, async (store) => ({
				turns: await store.undoStatus(turnIds),
			}))
		},
		preview: async (sessionId, requestedCwd, scope, turnId, options) => {
			const admitted = await admitUndo(sessionId, requestedCwd, scope)
			return withUndoStore(admitted, scope, (store) =>
				store.previewUndo(turnId, { alsoUndoLater: options?.alsoUndoLater === true }),
			)
		},
		redoPreview: async (sessionId, requestedCwd, scope, turnId) => {
			const admitted = await admitUndo(sessionId, requestedCwd, scope)
			return withUndoStore(admitted, scope, (store) => store.previewRedo(turnId))
		},
		rewind: async (sessionId, cwd, scope, userOrdinal, expectedText) =>
			mutateHistory(sessionId, cwd, scope, async (store, current) => {
				if (current.binding) throw new Error('A Pal conversation cannot be rewound here.')
				if ((await readConversationFacts(scope, asSessionId(sessionId)))?.activeTurn)
					throw new Error('Wait for the current reply to finish before restoring files.')
				const saved = await loadConversationSnapshot(scope, asSessionId(sessionId))
				const history = saved.messages
				const prompt = history.filter((message) => message.role === 'user')[userOrdinal]
				if (!prompt || prompt.content !== expectedText)
					throw new Error('The selected prompt has changed. Open the conversation again.')
				// A turn a rewind took out stands at no prompt: the next restore must not start there.
				const left: ReadonlySet<string> = turnsLeftByRewinds(saved.records)
				const turns = store
					.list({ includeSkipped: true, includeUnavailable: true })
					.filter((turn) => !left.has(turn.turnId))
				const placed = placeTurns(turns, durableUsers(history), turnsReplacedByEdits(saved.records))
				const index = restoreStart(userOrdinal, turns, placed)
				if (turns.some((turn) => !placed.has(turn.turnId)))
					throw new Error('Some file changes could not be matched to a prompt.')
				if (index === undefined) return { changed: 0, kept: 0, uncovered: false }
				const report = await store.restore(index, { allowEmpty: true })
				const changed = [...report.restored, ...report.removed]
				await noteFileChanges(current, changed, 'restored files to before an earlier prompt')
				return {
					changed: changed.length,
					kept: new Set([
						...report.conflicts.map((conflict) => conflict.path),
						...report.failed,
						...report.notCovered.map((file) => file.path),
					]).size,
					uncovered: report.uncoveredShell,
				}
			}),
		undo: (sessionId, cwd, scope, request) =>
			mutateHistory(sessionId, cwd, scope, async (store, current): Promise<TurnUndoResult> => {
				const outcome = request.redo
					? await store.redo(request.turnId, request.planToken)
					: await store.undo(request.turnId, { ...request, by: 'desktop' })
				if (outcome.kind === 'plan-changed')
					return { turnId: request.turnId, status: 'plan-changed', files: {}, replan: outcome.plan }
				await noteFileChanges(
					current,
					outcome.changed,
					request.redo
						? 'redid the file changes of an earlier reply'
						: 'undid the file changes of an earlier reply',
				)
				return {
					turnId: outcome.turnId,
					status: outcome.status,
					files: outcome.files,
					later: outcome.later,
					copies: outcome.copies,
				}
			}),
	}

	const openThreadsOf = async (
		sessionId: string,
		cwd: string,
		mode?: PermissionMode,
	): Promise<boolean> => {
		if (closed) throw new Error('The connection is closed.')
		if (computerSessions.has(sessionId)) return false
		const record =
			records.get(sessionId) ?? (await ensureSession(sessionId, cwd, new AbortController().signal))
		if (mode) {
			assertModeAllowed(record, mode)
			record.lastMode = mode
		}
		const current = () => record.liveMode?.mode ?? record.lastMode ?? 'prompt'
		return (
			(await record.session.openThreads?.({
				permissionMode: current(),
				currentPermissionMode: current,
				// No reply is running: only a thread's own question can reach the person.
				onPermission: async (request) =>
					threadAskOf(sessionId, record, request)?.() ?? {
						kind: 'reject' as const,
						feedback: NOBODY_ASKED_FEEDBACK,
					},
			})) ?? false
		)
	}

	return {
		gateway,
		repeatFailedPrompt: (request) => {
			personModes.delete(request.sessionId)
			return prompts.run(request, true)
		},
		presenter,
		turnUndo,
		async computerLiveSelect(request, screenId, point) {
			const { sessionId, prompt } = request
			const screen = liveScreens.get(sessionId)
			const draft =
				prompt === draftPrompt && point && typeof point === 'object' && 'draft' in point
					? fieldDraft(point.draft)
					: undefined
			// One positioned click in a session the desktop opened with Full access.
			// The grant comes from that session, never from this request.
			const fullAccess =
				!draft &&
				computerSessions.get(sessionId) === 'full' &&
				typeof prompt === 'string' &&
				!prompt.includes('\n')
			if (
				closed ||
				!runtimeOptions.computerUse ||
				!['open', 'full'].includes(computerSessions.get(sessionId) ?? '') ||
				!screen ||
				screen.id !== screenId ||
				request.signal.aborted ||
				request.attachments?.length ||
				request.pasted?.length ||
				typeof prompt !== 'string' ||
				!(draft
					? screen.drafts && canPreviewDraft(sessionId)
					: liveSelectionPrompt(prompt, true)) ||
				!point ||
				typeof point !== 'object' ||
				Array.isArray(point) ||
				('draft' in point && !draft) ||
				('named' in point && (point.named !== true || draft || 'following' in point)) ||
				Object.keys(point).length !== ('following' in point || 'named' in point || draft ? 4 : 3)
			)
				throw new Error('Invalid live screen selection.')
			const { x, y, expiresAt, following: rest } = point as Record<string, unknown>
			const count = prompt.split('\n').length
			if (count === 1 ? 'following' in point : !Array.isArray(rest) || rest.length !== count - 1)
				throw new Error('Invalid live screen selection.')
			const now = Date.now()
			if (
				typeof x !== 'number' ||
				typeof y !== 'number' ||
				!Number.isFinite(x) ||
				!Number.isFinite(y) ||
				Math.max(Math.abs(x), Math.abs(y)) > 131072 ||
				typeof expiresAt !== 'number' ||
				!Number.isSafeInteger(expiresAt) ||
				expiresAt <= now ||
				expiresAt > now + 5000 ||
				expiresAt <= screen.lastExpiry
			)
				throw new Error('Invalid or expired live screen selection.')
			// Copy and validate the entire plan before admitting the first action.
			const following: { x: number; y: number }[] = []
			const seen = new Set([`${x},${y}`])
			if (Array.isArray(rest)) {
				for (const p of rest) {
					if (
						!p ||
						typeof p !== 'object' ||
						Array.isArray(p) ||
						Object.keys(p).length !== 2 ||
						!Number.isFinite(p.x) ||
						!Number.isFinite(p.y) ||
						Math.max(Math.abs(p.x), Math.abs(p.y)) > 131072 ||
						seen.has(`${p.x},${p.y}`)
					)
						throw new Error('Invalid live screen selection.')
					seen.add(`${p.x},${p.y}`)
					following.push({ x: p.x, y: p.y })
				}
			}
			// Consume before admission to the turn so even a failed attempt cannot be replayed.
			screen.lastExpiry = expiresAt
			const remaining = expiresAt - now
			const deadline = performance.now() + remaining
			const expiry = AbortSignal.timeout(remaining)
			// The adapter can claim one draft or one exact click right before it is sent.
			// Only claimed input can outlive the picture, so that its outcome is not lost.
			const exactClick = fullAccess && !draft && !following.length
			let claimed = false
			let finished = false
			const unclaimed = draft || exactClick ? new AbortController() : undefined
			if (unclaimed) {
				expiry.addEventListener(
					'abort',
					() => {
						if (!claimed) unclaimed.abort(expiry.reason)
					},
					{ once: true },
				)
			}
			const signal = AbortSignal.any([
				request.signal,
				screen.stop.signal,
				...(unclaimed
					? [unclaimed.signal, AbortSignal.timeout(remaining + CLAIMED_INPUT_MS)]
					: [expiry]),
			])
			const current = (account: string | undefined) =>
				!claimed &&
				!signal.aborted &&
				!expiry.aborted &&
				account === screen.accountId &&
				liveScreens.get(sessionId) === screen &&
				screen.lastExpiry === expiresAt &&
				Date.now() < expiresAt &&
				(!unclaimed || performance.now() < deadline)
			const turn = prompts.run({ ...request, signal }, false, (account) => {
				if (!current(account) || (fullAccess && computerSessions.get(sessionId) !== 'full'))
					throw new Error('This screen selection is no longer available.')
				const claim = () => {
					if (finished || !current(account)) return false
					claimed = true
					return true
				}
				return {
					x,
					y,
					expiresAt,
					...(fullAccess ? { fullAccess: true as const } : {}),
					...(exactClick ? { claimPress: claim } : {}),
					...('named' in point ? { named: true as const } : {}),
					...(draft ? { draft, claimDraftWrite: claim } : {}),
					...(following.length ? { following } : {}),
				}
			})
			try {
				return await turn
			} finally {
				finished = true
			}
		},
		async computerLiveInput(sessionId, screenId, input, cwd) {
			const rules =
				liveRules ??
				(await loadLiveRules().catch((error: unknown) => {
					throw markNotSent(error)
				}))
			const screen = liveScreens.get(sessionId)
			const parsed = liveInputOf(input, rules)
			const now = Date.now()
			// Letting go is always right: a release asks for no live screen, grant or time. The screen it
			// held under may be gone.
			if (parsed?.kind === 'release') {
				const send = records.get(sessionId)?.session.liveInput
				// Nothing here can say what became of it.
				if (!send) return { status: 'uncertain' }
				try {
					return await send(parsed as LiveSessionInput, AbortSignal.timeout(CLAIMED_INPUT_MS))
				} catch {
					return { status: 'uncertain' }
				}
			}
			if (
				closed ||
				!runtimeOptions.computerUse ||
				computerSessions.get(sessionId) !== 'full' ||
				!screen ||
				screen.id !== screenId ||
				!parsed ||
				parsed.expiresAt <= now ||
				parsed.expiresAt > now + 5000
			)
				// Every refusal before the send carries `data.notSent`, so the desktop answers it as an input
				// that did not run. The send's own failure is `uncertain`, below.
				throw markNotSent(new Error('Invalid or expired live input.'))
			// The desktop can stop any input. A drag's expiry bounds only when it may start: once out, it runs
			// for its legs, and its signal ending then stops it partway, so its limit leaves room for its legs.
			// A text is stopped partway the same way, so its limit leaves room for its characters.
			// Any other input is only kept from going out; one that went out is answered as it comes.
			const stopper = liveInputStop(sessionId, parsed.expiresAt)
			const drag = parsed.kind === 'drag' || (parsed.kind === 'move' && parsed.lease !== undefined)
			const signal = AbortSignal.any([
				screen.stop.signal,
				AbortSignal.timeout(
					parsed.expiresAt -
						now +
						CLAIMED_INPUT_MS +
						(drag ? rules.LIVE_DRAG_MAX_TOTAL_MS + LIVE_DRAG_GRACE_MS : 0) +
						(parsed.kind === 'text' ? LIVE_TEXT_GRACE_MS : 0),
				),
				...(drag ? [stopper.signal] : []),
			])
			try {
				// The first command of a voice session can come before any task built the conversation.
				const record =
					records.get(sessionId) ?? (await ensureSession(sessionId, cwd, signal, 'selection'))
				const send = record.session.liveInput
				if (!send || liveScreens.get(sessionId) !== screen) throw new Error('Invalid live input.')
				if (Date.now() >= parsed.expiresAt) return { status: 'refused', cause: 'frame' }
				// Full access is a grant held by the desktop for its screen tools only; a managed
				// restriction on bypass still applies, as for a Full access turn.
				const refusal = launchRefusal('bypass', { settings: record.permissionSettings })
				if (refusal) throw new Error(refusal)
				try {
					return await send(
						{ ...parsed, exclude: [...parsed.exclude, process.pid] } as LiveSessionInput,
						signal,
						...(parsed.kind === 'drag' ? [] : [stopper.signal]),
					)
				} catch {
					return { status: 'uncertain' }
				}
			} catch (error) {
				// Only a refusal before the send reaches here: the send's own failure is answered above.
				throw markNotSent(error)
			} finally {
				const stops = liveInputStops.get(sessionId)
				if (stops?.get(parsed.expiresAt) === stopper) {
					stops.delete(parsed.expiresAt)
					if (stops.size === 0) liveInputStops.delete(sessionId)
				}
			}
		},
		async computerLiveStop(sessionId, screenId, expiresAt) {
			const screen = liveScreens.get(sessionId)
			if (closed || !screen || screen.id !== screenId || !Number.isSafeInteger(expiresAt)) return
			// Too late to start, or later than any live input may expire: nothing to stop, and nothing kept.
			const now = Date.now()
			if (
				(expiresAt + CLAIMED_INPUT_MS < now || expiresAt > now + 5000 + CLAIMED_INPUT_MS) &&
				!liveInputStops.get(sessionId)?.has(expiresAt)
			)
				return
			liveInputStop(sessionId, expiresAt).abort()
		},
		async computerLiveEnd(sessionId, screenId) {
			if (liveScreens.get(sessionId)?.id === screenId) clearLiveScreen(sessionId)
		},
		computerAnswered(sessionId) {
			if (closed || !['open', 'full'].includes(computerSessions.get(sessionId) ?? '')) return
			records.get(sessionId)?.session.noteComputerAnswer?.()
		},
		async computerLiveEscapes(sessionId, screenId, onPerson, renew) {
			const screen = liveScreens.get(sessionId)
			if (
				closed ||
				!runtimeOptions.computerUse ||
				!['open', 'full'].includes(computerSessions.get(sessionId) ?? '') ||
				(screen ? screen.id : clearedScreens.get(sessionId)) !== screenId
			)
				throw new Error('Invalid live screen.')
			const read = records.get(sessionId)?.session.liveEscapes
			if (!read) return
			const deadline = AbortSignal.timeout(1_500)
			// Only the screen that is shared now keeps anything held. For one that is gone only Escape is
			// read, which starts no listening for the person's keys again.
			return (
				screen
					? read(AbortSignal.any([screen.stop.signal, deadline]), onPerson, renew)
					: read(deadline, undefined, undefined, true)
			).catch(() => undefined)
		},
		async computerScreenVoice(sessionId, sdp, question, cwd, resume, draws, earlier, memory) {
			if (
				closed ||
				!runtimeOptions.computerUse ||
				!['open', 'full'].includes(computerSessions.get(sessionId) ?? '') ||
				!isScreenVoiceOffer(sdp) ||
				(question !== undefined &&
					(typeof question !== 'string' ||
						!question.trim() ||
						question.length > 4000 ||
						question.includes('\0'))) ||
				screenVoiceCalls.has(sessionId)
			)
				return
			// A replacement that finds the sign-in gone must not be tried again.
			const noSignIn = resume ? ({ refused: 'signin' } as const) : undefined
			const controller = new AbortController()
			clearLiveScreen(sessionId)
			screenVoiceCalls.set(sessionId, controller)
			// Read while the service is asked. One that cannot be read is said by the first input.
			void loadLiveRules().catch(() => undefined)
			const timer = setTimeout(() => controller.abort(), 12_000)
			const stopped = new Promise<never>((_, reject) =>
				controller.signal.addEventListener(
					'abort',
					() => reject(new Error('Screen voice ended.')),
					{ once: true },
				),
			)
			try {
				let probe = await Promise.race([sharedProbe(), stopped])
				// Discovery is kept for the engine's life, and a new call must not stay on a sign-in
				// somebody has replaced since. A reconnect keeps the account it started with.
				if (!resume && deps.signIns) {
					const now = chosenSignIn(await Promise.race([deps.signIns().catch(() => []), stopped]))
					if (now !== undefined && now !== chosenSignIn(probe.detected)) {
						probePromise = undefined
						probe = await Promise.race([sharedProbe(), stopped])
					}
				}
				const found = probe.detected.find(
					(item) => item.entry.id === 'codex' && usesChatGPTService(item),
				)
				const expected = found?.codex?.accountId
				if (!found || !expected) return noSignIn
				// What was said and done under one account is not handed to another: that takes a new start.
				if (resume && (voiceAccounts.get(sessionId) ?? expected) !== expected) return noSignIn
				const credential = await Promise.race([
					readCurrentCodexCredential(found, controller.signal),
					stopped,
				])
				const plan = credential && codexPlanType(credential.accessToken)
				if (controller.signal.aborted) return
				if (
					!credential ||
					credential.accountId !== expected ||
					!plan ||
					!screenVoicePlans.has(plan)
				)
					return noSignIn
				if (!['open', 'full'].includes(computerSessions.get(sessionId) ?? '')) return
				const terminalDraft = question === undefined && canPreviewDraft(sessionId)
				const email = codexAccountEmail(credential.accessToken)
				const account = email
					? subscriptionAccountScope(email, plan, credential.accountId)
					: undefined
				const recalled = earlier?.find((record) => record.account === account)?.text
				let standing: string | undefined
				try {
					standing = screenStandingInstructions(readStandingInstructions().text)
				} catch {
					// A file that cannot be read keeps nobody from talking.
				}
				// What the app keeps is of one sign-in; another gets the empty memory sent with it, and
				// nothing of the record of the lost session.
				const owner = createHash('sha256')
					.update(`${credential.accountId}\n${email ?? ''}`)
					.digest('base64url')
				const switched = memory?.owner !== undefined && memory.owner !== owner
				const carried = switched ? undefined : resume
				// Told at the head of every live text, under the name of this run.
				const identity = liveIdentity(activeAgentName())
				const direct = computerSessions.get(sessionId) === 'full'
				const context =
					question === undefined
						? liveScreenContext({
								head: [
									identity,
									liveVoiceInstructions(terminalDraft, direct, draws?.ink),
									...(standing ? [standing] : []),
								],
								recalled,
								resume: carried,
								direct,
							})
						: undefined
				let remembered: 'offered' | 'fresh' | 'unsupported' | undefined =
					memory && context ? (switched ? 'fresh' : 'offered') : undefined
				const open = (offer: ScreenMemoryOffer | undefined) =>
					signalScreenSession(
						credential,
						sdp,
						controller.signal,
						(context as LiveContext).context,
						carried?.unfinished ? screenResumeBrief : undefined,
						// Every session opens at this level, and lists the function keys it can press.
						{
							inspect: true,
							reasoningEffort: 'xhigh',
							keys: liveScreenKeys(),
							extensions: ['hangup'],
							drawing: draws?.ink ? ['ink', 'annotations.clear'] : ['annotations.clear'],
							previews: ['label_text'],
							...(direct && process.platform === 'darwin'
								? { hotkeys: ['space_left', 'space_right'] as const }
								: {}),
							...(offer ? { memory: offer } : {}),
						},
					)
				const signalled = async () => {
					if (question !== undefined)
						return signalScreenSession(
							credential,
							sdp,
							controller.signal,
							`${identity}\n${screenQuestionInstructions}`,
							question,
							{ inspect: true },
						)
					const offer =
						remembered === 'offered'
							? memory?.offer
							: remembered === 'fresh'
								? memory?.fresh
								: undefined
					try {
						return await open(offer)
					} catch (error) {
						// A service that takes no history is asked again without it.
						if (!offer || !(error && typeof error === 'object' && 'unsupportedHistory' in error))
							throw error
						remembered = 'unsupported'
						return open(undefined)
					}
				}
				const result = await Promise.race([signalled(), stopped])
				if (
					!controller.signal.aborted &&
					['open', 'full'].includes(computerSessions.get(sessionId) ?? '')
				) {
					if (question === undefined && result?.id) {
						const screen = {
							id: result.id,
							drafts: terminalDraft,
							accountId: expected,
							lastExpiry: 0,
							stop: new AbortController(),
						}
						liveScreens.set(sessionId, screen)
						voiceAccounts.set(sessionId, expected)
						// Open the conversation now, while the person speaks. A live selection has only a
						// few seconds to act, and the first one must not spend them opening it.
						if (cwd && !records.has(sessionId) && !constructing.has(sessionId)) {
							// Opening runs to its end even when its caller stops waiting, so this one never stops
							// waiting: a command that comes later finds it done or waits for it, never half-open.
							const opening = ensureSession(sessionId, cwd, new AbortController().signal, 'launch')
							prepared.set(sessionId, opening)
							void opening
								.catch(() => undefined)
								.finally(() => {
									if (prepared.get(sessionId) === opening) prepared.delete(sessionId)
								})
						}
					}
					if (!result || question !== undefined) return result
					const { context: _context, ...measured } = context as LiveContext
					return {
						...result,
						...(terminalDraft ? { terminalDraft: true as const } : {}),
						...(account ? { account } : {}),
						...(remembered ? { memory: remembered, owner } : {}),
						context: measured,
					}
				}
			} catch (error) {
				// Only what another attempt cannot change is named; anything else may pass.
				const refused = screenVoiceRefusal(error)
				if (!refused) return undefined
				const resetsAt =
					refused === 'allowance' && error && typeof error === 'object' && 'resetsAt' in error
						? error.resetsAt
						: undefined
				return { refused, ...(typeof resetsAt === 'number' ? { resetsAt } : {}) }
			} finally {
				clearTimeout(timer)
				screenVoiceCalls.delete(sessionId)
			}
		},
		async computerSession(sessionId, action, fullAccess) {
			if (closed || !runtimeOptions.computerUse)
				throw new Error('Computer sessions require the Desktop engine.')
			const record = records.get(sessionId)
			if (action === 'open') {
				if (record || constructing.has(sessionId) || computerSessions.has(sessionId))
					throw new Error('A computer session needs a new conversation.')
				computerSessions.set(sessionId, fullAccess === true ? 'full' : 'open')
				// The trusted desktop has reserved an ephemeral session. Discover
				// providers while the person is speaking or typing. No prompt,
				// screen tool or model request runs until the first actual send.
				void sharedProbe().catch(() => undefined)
				return fullAccess === true ? 'full' : undefined
			}
			if (!computerSessions.has(sessionId)) throw new Error('This is not a computer session.')
			if (record?.route) throw new Error('Stop this computer session before closing it.')
			computerSessions.set(sessionId, 'closed')
			clearLiveScreen(sessionId)
			screenVoiceCalls.get(sessionId)?.abort()
			records.delete(sessionId)
			selections.delete(sessionId)
			autoChoices.delete(sessionId)
			liveInputs.get(sessionId)?.close()
			liveInputs.delete(sessionId)
			contextReads.delete(sessionId)
			contextTracker.forget(sessionId)
			record?.stopProjectMcpReview?.()
			record?.stopJobNews?.()
			record?.stopLeadNews?.()
			await record?.session.close()
			return undefined
		},
		withConversationClosed: async (sessionId, run) => {
			if (
				closed ||
				rebinding.has(sessionId) ||
				constructing.has(sessionId) ||
				selecting.has(sessionId) ||
				undoing.has(sessionId) ||
				computerSessions.has(sessionId)
			)
				throw new Error('This conversation is still opening. Wait a moment, then try again.')
			const record = records.get(sessionId)
			if (record && (record.route || hasRunningWork(record)))
				throw new Error('Stop this conversation’s active work first.')
			rebinding.add(sessionId)
			try {
				if (record) await retireRecord(sessionId, record)
				return await run()
			} finally {
				rebinding.delete(sessionId)
			}
		},
		noteOnNextTurn: (sessionId, note) => {
			undoNotes.set(sessionId, [...(undoNotes.get(sessionId) ?? []), note])
		},
		holdName: (sessionId, title, unwrittenIn) => {
			const record = records.get(sessionId)
			const running = record?.conversations !== undefined && record.route !== undefined
			const cwd = running ? record.cwd : unwrittenIn
			if (cwd === undefined) return false
			heldNames.hold(sessionId, { title, cwd })
			return true
		},
		suggestCommitMessage: async (sessionId, request, signal) => {
			const record = records.get(sessionId)
			const side = record?.session.sideModel
			if (!record || !side || (await signInBehind(record))) return undefined
			return side.ask({
				sessionId: sessionId as SessionId,
				turnId: generateTurnId(),
				instruction: commitMessageInstruction(request.instructions),
				body: commitMessageBody(request),
				// Their instructions may ask for a longer body than the default does.
				maxTokens: request.instructions ? 600 : 300,
				signal,
				timing: 'beside-turn',
			})
		},
		suggestPullRequest: async (sessionId, request, signal) => {
			const record = records.get(sessionId)
			const side = record?.session.sideModel
			if (!record || !side || (await signInBehind(record))) return undefined
			return side.ask({
				sessionId: sessionId as SessionId,
				turnId: generateTurnId(),
				instruction: PR_MESSAGE_INSTRUCTION,
				body: prMessageBody(request),
				maxTokens: 800,
				signal,
				timing: 'beside-turn',
			})
		},
		suggestPrompt: async (sessionId, turns, signal) => {
			const record = records.get(sessionId)
			const sideModel = record?.session.sideModel
			if (!record || !sideModel || signal.aborted || (await signInBehind(record))) return undefined
			try {
				return await generatePromptSuggestion({
					sideModel,
					sessionId: sessionId as SessionId,
					turnId: generateTurnId(),
					turns,
					signal,
				})
			} catch {
				// A side job: a failed request shows nothing.
				return undefined
			}
		},
		goalState: (sessionId, state) => {
			const running = records.get(sessionId)?.session.outstandingWork
			return goals.read({ sessionId: asSessionId(sessionId), conversations: state }, running)
		},
		changeGoal: async (sessionId, cwd, action, text, signal) => {
			if (action === 'halt') {
				goals.stop(asSessionId(sessionId))
				return { goal: null }
			}
			const record = await ensureSession(sessionId, records.get(sessionId)?.cwd ?? cwd, signal)
			const { conversations, goalConfig } = record
			if (!conversations || !goalConfig)
				return { goal: null, refused: 'Goals are not available in this conversation.' }
			// A goal can be the first thing said in a conversation: it is written first, as the
			// terminal writes it.
			if (
				(action === 'line' || action === 'replace') &&
				!(await conversations.store.getSession(asSessionId(sessionId), conversations.tenantId))
			)
				await startConversation(conversations, asSessionId(sessionId))
			return goals.change(
				{
					sessionId: asSessionId(sessionId),
					conversations,
					config: goalConfig(),
					folder: record.folder,
				},
				action,
				text,
			)
		},
		cleanDictation: async (text, words, signal) => {
			const probe = await sharedProbe()
			const choice = (await preferencesFor(undefined, probe, undefined, true))?.providers[0]
			if (!choice || signal.aborted) return undefined
			const model = choice.model ?? PROVIDER_REGISTRY[choice.id]?.defaultModel
			if (!model) return undefined
			const key = `${choice.id}\n${model}\n${choice.account ?? ''}`
			if (dictationCleanup?.probe !== probe || dictationCleanup.key !== key) {
				const run = createDictationCleanup({
					active: { providerId: choice.id, model },
					configured: bootstrapCtx.config.smallModel,
					isKnownProvider: (id) => hasProvider(probe, id),
					buildProvider: (id, wanted) =>
						(deps.hostProvider ?? hostProvider)(
							id as ProviderChoice['id'],
							wanted,
							probe.detected,
							// An account is pinned to the service it was chosen for.
							id === choice.id ? choice.account : undefined,
						),
					offerable: (id, listed) => hostModelOfferable(probe.detected, id, listed),
					// No conversation to count it on: the log is where it is written down.
					used: (usage) =>
						cliLogger().info('Dictated text was tidied', {
							'namzu.dictation.input_tokens': usage.promptTokens,
							'namzu.dictation.output_tokens': usage.completionTokens,
						}),
					debug: (message, error) =>
						cliLogger().debug(message, { 'exception.message': String(error) }),
				})
				dictationCleanup = { probe, key, run }
			}
			return dictationCleanup.run(text, words, signal)
		},
		suggestTitle: async (sessionId, message, signal) => {
			const record = records.get(sessionId)
			const sideModel = record?.session.sideModel
			if (!record || !sideModel || (await signInBehind(record))) return undefined
			return generateTitle({
				sideModel,
				sessionId: sessionId as SessionId,
				turnId: generateTurnId(),
				message,
				signal,
			})
		},
		askSideChat: async (sessionId, question, turns, history, signal, onActivity, folder) => {
			let record = records.get(sessionId)
			// A conversation reopened and only read so far is opened, as its next message would.
			if (!record && folder) record = await ensureSession(sessionId, folder, signal)
			// The question and what comes with it never go out on a sign-in that was replaced.
			if (record && (await signInBehind(record))) {
				if (record.route) throw signInRefusal()
				record = await ensureSession(sessionId, record.cwd, signal)
			}
			if (!record || signal.aborted) return undefined
			const conversations = record.conversations
			if (record.session.askBeside && conversations) {
				const beside = await record.session.askBeside({
					question,
					earlier: history,
					// A conversation nothing was sent in has no journal yet, and nothing to read back.
					history: async () =>
						(await conversations.store.getSession(asSessionId(sessionId), conversations.tenantId))
							? (await loadConversationSnapshot(conversations, asSessionId(sessionId))).messages
							: [],
					signal,
					...(onActivity
						? { onActivity: (activity) => onActivity(sideActivityText(activity)) }
						: {}),
				})
				if (beside !== null) return beside
			}
			// A session that cannot fork answers from the excerpt the app sent.
			const sideModel = record.session.sideModel
			if (!sideModel) return undefined
			record.lastTurnId ??= generateTurnId()
			return askSideQuestion({
				sideModel,
				sessionId: asSessionId(sessionId),
				turnId: record.lastTurnId,
				question,
				turns,
				history,
				signal,
			})
		},
		answerQuestion: (sessionId, requestId, answer) => {
			if (closed) throw new Error('The connection is closed.')
			if (!questionRelay || !records.has(sessionId))
				throw new Error('This question is no longer open.')
			const result = questionRelay.answer(sessionId, requestId, answer)
			if (!result) throw new Error('This question is no longer open.')
			return result === true ? undefined : result
		},
		revokeBrowserGrant: (sessionId, app) => {
			if (closed) throw new Error('The connection is closed.')
			return records.get(sessionId)?.session.revokeComputerBrowser?.(app) ?? false
		},
		holdAllows: (sessionId, allows) => {
			if (closed) throw new Error('The connection is closed.')
			heldAllows.set(sessionId, allows)
			records.get(sessionId)?.session.holdAllows?.(allows)
		},
		setPermissionMode: async (sessionId, mode) => {
			if (closed) throw new Error('The connection is closed.')
			if (computerSessions.has(sessionId) && mode !== 'prompt')
				throw new Error('Computer sessions always ask for permission.')
			const record = records.get(sessionId)
			if (record) assertModeAllowed(record, mode)
			// Kept for a reply that is still being made ready, or that resumes by itself.
			personModes.set(sessionId, mode)
			if (!record) return { mode, applied: 'next-message' }
			record.lastMode = mode
			const turn = record.liveMode
			// A reply being made ready has no mode yet, and takes this one when it gets one.
			if (!turn) return { mode, applied: record.route ? 'now' : 'next-message' }
			// The turn reads its mode at every decision; the log and the model hear of the change
			// before a call is decided under it.
			await applyPermissionMode(record, turn, mode)
			return { mode, applied: 'now' }
		},
		liveInputStatus: async (sessionId, scopeId, scope) => {
			if (closed) throw new Error('The connection is closed.')
			const inbox = liveInputs.get(sessionId)
			if (!inbox) {
				if (scopeId !== undefined) throw new Error('This live prompt scope is no longer available.')
				return { available: false, inputs: [] }
			}
			assertLiveOwner(sessionId, inbox, scope)
			if (scopeId !== undefined && scopeId !== inbox.scopeId)
				throw new Error('This live prompt scope is no longer available.')
			return inbox.status()
		},
		liveInput: async (sessionId, input, scope) => {
			const inbox = liveInputs.get(sessionId)
			if (!inbox) throw new Error('This conversation has no active live prompt.')
			assertLiveOwner(sessionId, inbox, scope)
			// A level the running reply's model does not offer is left out: the message still goes.
			const offered = inbox.record.session.reasoningEffortLevels
			const taken =
				input.effort && !offered?.includes(input.effort) ? { ...input, effort: undefined } : input
			if (typeof input.prompt !== 'string' || !mightName(input.prompt)) return inbox.accept(taken)
			const note = await desktopMentionNotes(input.prompt, input.pasted, () =>
				mentionPlace(inbox.record, sessionId),
			)
			// The reply may have ended while the names were read.
			assertLiveOwner(sessionId, inbox, scope)
			return inbox.accept(taken, note)
		},
		liveInputWithdraw: async (sessionId, input, scope) => {
			const inbox = liveInputs.get(sessionId)
			if (!inbox) throw new Error('This conversation has no active live prompt.')
			assertLiveOwner(sessionId, inbox, scope)
			return inbox.withdraw(input)
		},
		claimOutageRetry: (sessionId, turnId) =>
			awaitingNetwork.get(sessionId) === turnId && awaitingNetwork.delete(sessionId),
		providerRetryStatus: async (sessionId, requestedCwd, authenticatedScope) => {
			if (closed) throw new Error('The connection is closed.')
			const root = authenticatedScope?.root ?? resolveNamzuHome()
			const trust = deps.decideTrust({
				cwd: requestedCwd,
				trustFlag: false,
				...(authenticatedScope
					? { trusted: (dir: string) => isTrustedAtStateRoot(dir, authenticatedScope.root) }
					: {}),
			})
			if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
			const record = records.get(sessionId)
			if (record && record.cwd !== trust.cwd)
				throw new Error('This conversation belongs to another project.')
			if (authenticatedScope) {
				if (!isTrustedAtStateRoot(trust.cwd, authenticatedScope.root))
					throw new Error('Trust this folder first.')
				const cwd = canonicalProjectPath(trust.cwd)
				const projectRoot = palAtWorkspace(cwd, authenticatedScope.root) ? cwd : cliProjectRoot(cwd)
				if (
					authenticatedScope.projectRoot !== projectRoot ||
					(record?.conversations &&
						(authenticatedScope.root !== record.conversations.root ||
							authenticatedScope.projectId !== record.conversations.projectId ||
							authenticatedScope.tenantId !== record.conversations.tenantId))
				)
					throw new Error(
						'This conversation belongs to a different project or to another Namzu data folder.',
					)
			}
			const target = await deps.resolveSession(sessionId)
			const reading =
				authenticatedScope || record?.conversations
					? {
							state: authenticatedScope ?? (record?.conversations as CliSessionScope),
							close: () => {},
						}
					: await openReadScope(trust.cwd, root)
			const state = reading.state
			try {
				assertReadTrust(trust.cwd, state)
				const binding = await deps.palBinding?.(trust.cwd, target.sessionId, state)
				// This host is the one that is opening the conversation now. A turn the host before it left
				// with nobody running it is over; the status below must not tell the person to wait for it.
				// A screen is asking: the log this process already read answers while it is unchanged.
				// Closing a turn, when one has to be, reads and verifies the log for itself.
				await settleTurnOfGoneHost(
					state,
					target.sessionId,
					record?.session.abandonTurn
						? async (turnId, reason) =>
								record.session.abandonTurn?.(asTurnId(turnId), reason, { withdrawMessages: false })
						: undefined,
					undefined,
					readKeptConversationFacts,
				)
				const status = await (deps.readRetryStatus ?? readProviderRetryStatus)(
					state,
					target.sessionId,
					isOlderDesktop((capability) => runtimeOptions.clientOffers?.(capability) === true),
					readKeptConversationFacts,
				)
				if (!status.retry) {
					if (!status.handoff) return status
					// The agent's browser has a window of its own only where a display is; say which, so the
					// app says how to sign in.
					const browser = record?.session.browser?.status()
					const window = browser ? handoffWindow(browser) : undefined
					return window ? { ...status, handoff: { ...status.handoff, window } } : status
				}
				const blocked = (notice: string): ProviderRetryStatus => ({
					notice,
					...(status.closable ? { closable: true as const } : {}),
				})
				const sent =
					record?.retrySettings ??
					retryCarry.get(sessionId) ??
					readRetrySettings<NonNullable<AcpRuntimeRecord['retrySettings']>>(
						retrySettingsFile(state.paths, target.sessionId),
					)
				if (binding) {
					if (!record) return blocked(MISSING_RETRY_COMPUTER)
					try {
						assertRetryComputer(
							record,
							record.retrySettings?.turnId === status.retry.turnId
								? record.retrySettings
								: undefined,
						)
					} catch (error) {
						return blocked(error instanceof Error ? error.message : MISSING_RETRY_COMPUTER)
					}
				}
				if (binding && (await deps.palRuntime?.())?.busy(binding.pal.id))
					return blocked(
						'Wait for this Pal’s current work to settle before retrying another conversation.',
					)
				if (sent?.turnId !== status.retry.turnId)
					return blocked(
						'Namzu can’t restore the approval settings for this reply. Choose how much Namzu may do, then try again.',
					)
				const facts = await readKeptConversationFacts(state, target.sessionId)
				const pause = status.retry?.turnId ? facts?.latestPause(status.retry.turnId) : undefined
				if (!pause?.providerError)
					return blocked(
						'Namzu can’t confirm which AI service this reply used, so it can’t try it again here.',
					)
				// A turn already retried stopped again on the model it was retried on.
				const lastRun = retriedOn.get(status.retry.turnId)
				return {
					...status,
					retry: {
						...status.retry,
						...(lastRun && !status.retry.original ? { original: lastRun } : {}),
						...(awaitingNetwork.get(sessionId) === status.retry.turnId
							? { awaitsNetwork: true as const }
							: {}),
					},
				}
			} finally {
				reading.close()
			}
		},
		abandonPausedTurn: async (sessionId, requestedCwd, turnId, options) => {
			personActed(sessionId)
			// Closing a reply asks no provider, so one already open here serves whatever its sign-in is.
			const held = records.get(sessionId)
			const record =
				held?.cwd === requestedCwd
					? held
					: await ensureSession(sessionId, requestedCwd, new AbortController().signal)
			// Closing a reply is one append to the conversation's own log; it needs no provider and no
			// live-session method, so a session that does not carry one is closed through the log.
			if (!record.conversations)
				throw new Error('Namzu can’t read this conversation right now. Open it again.')
			if (record.route) throw new Error('This conversation already has active work.')
			const target = await deps.resolveSession(sessionId)
			const facts = await readConversationFacts(record.conversations, target.sessionId)
			const active = facts?.activeTurn
			if (!active?.paused || (turnId !== undefined && active.turnId !== turnId))
				throw new Error('This conversation has no paused turn to close. Open it again.')
			const pausedTurn = active.turnId
			// Stopping a scheduled run's wait is an answer to the run, given on its card.
			if (waitingRunOf(record.conversations.paths.home, target.sessionId))
				throw new Error(SCHEDULED_RUN_WAITS)
			const pause = facts?.latestPause(pausedTurn)
			const handoff = pause?.handoff !== undefined
			if (!pause || (!handoff && !pause.providerError))
				throw new Error(
					'Only a turn that stopped on a provider error or waits for the person can be closed this way.',
				)
			if (facts?.pendingDecisions(pausedTurn).size)
				throw new Error('This turn is waiting for a decision; answer it first.')
			const reason = handoff
				? 'The person stopped the turn a tool paused for them.'
				: 'The person continued without the reply that stopped on a provider error.'
			// Unless the person goes on with a different message, theirs goes back to the message
			// box: the closed turn must not also reach the provider with it when they send it again.
			const withdrawMessages = options?.withdrawMessages !== false
			if (record.session.abandonTurn) {
				await record.session.abandonTurn(asTurnId(pausedTurn), reason, { withdrawMessages })
			} else {
				await abandonTurn(target.sessionId, asTurnId(pausedTurn), reason, {
					log: DiskSessionLog.at(record.conversations.paths, { sessionId: target.sessionId }),
					index: record.conversations.index,
					...(withdrawMessages ? { withdrawMessages: true } : {}),
				})
			}
			return { closed: true as const }
		},
		modelSettings: async (provider, model, sessionId) => {
			if (closed) throw new Error('The connection is closed.')
			if (sessionId !== undefined && !isEntityId(sessionId, 'session'))
				throw new Error('Invalid conversation id.')
			if (typeof model !== 'string' || !model.trim() || model.length > 400)
				throw new Error('Invalid model.')
			const probe = await probeFor(provider)
			const preferences = await preferencesFor(sessionId, probe)
			const detected = await providerEntry(probe, preferences, provider)
			if (!detected) throw providerMissing(provider)
			const pin = pinFor(probe, preferences, detected.entry.id)
			const record = sessionId ? records.get(sessionId) : undefined
			const workflowsOff = hypermodeRefusal(
				record
					? { workflow: record.workflowsOff ? { enabled: false } : undefined }
					: bootstrapCtx.config,
			)
				? { workflowsOff: true as const }
				: bootstrapCtx.config.hypermode === true
					? { hypermodeDefault: true as const }
					: {}
			// A conversation still holding the sign-in from before a change answers for that account:
			// the menu is then read for the one the next message will use.
			const live =
				record?.provider === provider && record.model === model && !(await signInBehind(record))
					? record
					: undefined
			// An explicit settings request still gets the settled effort and tier menus.
			const pending = live?.session.reasoningSettled
			if (sessionId && computerSessions.has(sessionId) && pending) {
				await pending
				if (closed || records.get(sessionId) !== live)
					throw new Error('This computer session has ended.')
			}
			let advertised = live?.session.speedTiersFor?.(model)
			// Where no table says, a model list does: the subscription's own, or the vendor's
			// catalogue for a model newer than this build.
			// A named account is asked at its own address, whatever the environment names.
			const otherHost = live ? live.session.otherHost : savedAccountHost(pin.account)
			const stated =
				advertised === undefined
					? await fastModeVerdict(provider, model, otherHost !== undefined ? { otherHost } : {})
					: undefined
			if (stated && !stated.ok && stated.unknown) {
				const { listing } = await listModelsAs(detected, pin.account)
				if (listing.kind === 'ok')
					advertised = listing.models.find(({ id }) => id === model)?.speedTiers
			}
			const speedTiers = await describeSpeedTiers(provider, model, advertised, otherHost)
			// No table and no list has said: not the same as none, so the client asks again.
			const speedUnknown =
				advertised === undefined && stated && !stated.ok && stated.unknown
					? { speedUnknown: true as const }
					: {}
			if (closed) throw new Error('The connection is closed.')
			// The running session answers only for the model it runs on, which can lag its Pal's.
			if (live) {
				// Levels that are not known are asked for again each time the menu is.
				if (live.session.reasoningEffortLevels === undefined) {
					await live.session.rereadReasoningEffort?.()
					if (closed) throw new Error('The connection is closed.')
				}
				return {
					effortLevels: live.session.reasoningEffortLevels,
					effortDefault: live.session.reasoningEffortDefault,
					speedTiers,
					...speedUnknown,
					...workflowsOff,
					...unknownEffortAnswer(
						live.session.reasoningEffortLevels,
						live.session.reasoningEffortUnknown === 'unread',
					),
				}
			}
			const result = await (deps.describeReasoning ?? describeProviderReasoning)(
				{
					...(preferences ?? { version: 3, subagents: { active: [] } }),
					providers: [
						{
							id: detected.entry.id,
							model,
							...pin,
						},
						...(preferences?.providers.slice(1).filter((item) => item.id !== provider) ?? []),
					],
				},
				probe.detected,
				catalogueController.signal,
			)
			if (closed) throw new Error('The connection is closed.')
			return {
				effortLevels: result.effortLevels,
				effortDefault: result.effortDefault,
				speedTiers,
				...speedUnknown,
				...workflowsOff,
				...(result.notice
					? {
							notice: 'Reasoning choices could not be fully established for this model.',
						}
					: {}),
				...unknownEffortAnswer(result.effortLevels, result.effortUnread === true),
			}
		},
		listCommands: async (requestedCwd, sessionId) => {
			if (closed) throw new Error('The connection is closed.')
			const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
			if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
			if (sessionId && (await deps.palBinding?.(trust.cwd, sessionId))) return []
			const record = sessionId ? records.get(sessionId) : undefined
			const folder = await conversationFolder(trust.cwd, sessionId)
			const { config } = deps.resolveProjectContext(bootstrapCtx, folder)
			const files = record
				? undefined
				: await readPluginFileSources({ config: config.plugins, cwd: folder })
			const skills = record ? connectorSkillsOf(record) : []
			// A connector whose skills are on is listed before a message has started its server.
			const now = configNow(folder)
			const unstarted = await unstartedSkills.list({
				folder,
				servers: now.disableMcpSkills === true ? undefined : now.mcpServers,
				choices: readToolChoices(resolveNamzuHome()),
				listed: skills,
			})
			return commandRows(
				withMcpSkillCommands(
					await conversationCommands({
						cwd: folder,
						skills: record?.skillsConfig ?? config.skills,
						...pluginSourcesOn(
							record?.session ?? {
								pluginCommandDirs: files?.commands ?? [],
								pluginSkillDirs: files?.skills ?? [],
							},
							record?.pluginFolders,
						),
					}),
					[...skills, ...unstarted],
				),
			)
		},
		listNamed: async (requestedCwd, sessionId, sessions) => {
			if (closed) throw new Error('The connection is closed.')
			const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
			if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
			// A private computer task reaches no conversation, so it is offered none.
			if (
				sessionId &&
				(computerSessions.has(sessionId) || (await deps.palBinding?.(trust.cwd, sessionId)))
			)
				return { agents: [], skills: [], plugins: [], conversations: [] }
			const record = sessionId ? records.get(sessionId) : undefined
			if (record && record.cwd !== trust.cwd)
				throw new Error('This conversation belongs to another project.')
			if (record && sessionId)
				return await desktopMentionList({ ...(await mentionPlace(record, sessionId)), sessions })
			const folder =
				(sessionId ? (await copyOf(trust.cwd, sessionId))?.folder : undefined) ?? trust.cwd
			const config = configNow(folder)
			const files = await readPluginFileSources({ config: config.plugins, cwd: folder })
			return await desktopMentionList({
				folder,
				skills: config.skills,
				memory: config.memory,
				pluginSkillDirs: files.skills,
				pluginAgentDirs: files.agents,
				pluginNames: files.plugins,
				sessions,
				...(sessionId ? { sessionId: asSessionId(sessionId) } : {}),
			})
		},
		compactConversation: async ({ sessionId, cwd, signal, history }, instructions) => {
			const record = await ensureSession(sessionId, cwd, signal)
			// A name being saved holds the conversation's log for a moment; the summary goes after it.
			await titleFeed?.saved(sessionId)
			await heldNames.settled(sessionId)
			try {
				if (!record.session.compact) throw new Error('This conversation cannot be summarised.')
				const result = await record.session.compact(
					history as Message[],
					instructions,
					undefined,
					signal,
				)
				if (!result) return { outcome: { outcome: 'nothing' } }
				const tokensBefore = estimateHistoryTokens(history as Message[])
				const tokensAfter = estimateHistoryTokens(result.messages)
				await announceSummarised(sessionId, record, tokensBefore, tokensAfter)
				return {
					outcome: { outcome: 'done', tokensBefore, tokensAfter },
					history: result.messages,
				}
			} catch (error) {
				if (isTurnInProgressError(error))
					throw new Error(
						'The last reply is paused. Choose Try again or Continue without this reply, then summarise.',
					)
				if (!(error instanceof CompactionRefusedError)) throw error
				// Redacted before it is shortened: a hook's words can hold what it was checking.
				return {
					outcome: {
						outcome: 'refused',
						reason: redactSecrets(error.reason).split('\n')[0]?.trim() ?? '',
					},
				}
			}
		},
		plugins: async (requestedCwd, sessionId) => {
			if (closed) throw new Error('The connection is closed.')
			const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
			if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
			if (sessionId && (await deps.palBinding?.(trust.cwd, sessionId)))
				return {
					plugins: [],
					live: false,
					canChange: false,
					notice: 'Host plugins are not inherited by Pals.',
				}
			const record = sessionId ? records.get(sessionId) : undefined
			if (record && record.cwd !== trust.cwd)
				throw new Error('This conversation belongs to another project.')
			const folder =
				record?.folder ??
				(sessionId ? (await copyOf(trust.cwd, sessionId))?.folder : undefined) ??
				trust.cwd
			const projectCtx = deps.resolveProjectContext(bootstrapCtx, folder)
			return (deps.readPlugins ?? readPluginInventory)({
				cwd: folder,
				config: projectCtx.config.plugins,
				runtime: record?.session.plugins,
				canChange: Boolean(
					record?.session.plugins &&
						!record.route &&
						!selecting.has(sessionId ?? '') &&
						!record.session.jobs?.().some((job) => job.status === 'running'),
				),
			})
		},
		mcpStatus: (requestedCwd, folder) => {
			const connected = new Set<string>()
			const key = mcpKey(requestedCwd)
			const pluginFailed = new Map<string, string>()
			const ownFailed = new Map<string, string>()
			const connectedAs: { name: string; spec: McpServerSpec }[] = []
			for (const record of records.values()) {
				if (mcpKey(record.cwd) !== key) continue
				// Another worktree's server of the same name is not this one.
				if (folder !== undefined && mcpKey(record.folder) !== mcpKey(folder)) continue
				for (const item of record.session.mcpFailed) ownFailed.set(item.name, item.reason)
				const definitions = record.session.toolServerDefinitions?.()
				for (const server of record.session.mcpStatus?.().connected ?? []) {
					connected.add(server.name)
					const spec = definitions?.[server.name]
					if (spec) connectedAs.push({ name: server.name, spec })
				}
				// A plugin's remote server that did not answer: shown as failed, and it never
				// refuses the conversation (it is not in `mcpFailed`).
				const remote = record.session.pluginRemoteStatus?.()
				for (const name of remote?.connected ?? []) connected.add(name)
				for (const item of remote?.failed ?? []) pluginFailed.set(item.name, item.reason)
			}
			return {
				connected: [...connected],
				...(connectedAs.length > 0 ? { connectedAs } : {}),
				failed: [
					...(mcpFailures.get(key) ?? []),
					...[...ownFailed]
						.filter(([name]) => !mcpFailures.get(key)?.some((item) => item.name === name))
						.map(([name, reason]) => ({ name, reason })),
					...[...pluginFailed].map(([name, reason]) => ({ name, reason })),
				],
			}
		},
		retryPluginMcpServer: (requestedCwd, name, folder) => {
			const key = mcpKey(requestedCwd)
			for (const record of records.values()) {
				if (record.ownedPal || mcpKey(record.cwd) !== key) continue
				if (folder !== undefined && mcpKey(record.folder) !== mcpKey(folder)) continue
				record.pluginMcpRetries ??= new Set()
				record.pluginMcpRetries.add(name)
			}
		},
		retryMcpServer: (requestedCwd, name, spec, folder) => {
			const key = mcpKey(requestedCwd)
			for (const record of records.values()) {
				if (record.ownedPal || mcpKey(record.cwd) !== key) continue
				if (folder !== undefined && mcpKey(record.folder) !== mcpKey(folder)) continue
				record.mcpRetries ??= new Map()
				record.mcpRetries.set(name, spec)
			}
		},
		syncPluginServers: (requestedCwd) => {
			const key = mcpKey(requestedCwd)
			for (const record of records.values()) {
				if (mcpKey(record.cwd) === key) record.session.syncPluginServers?.()
			}
		},
		setPluginEnabled: async (sessionId, name, enabled, cwd, save) => {
			if (
				!isEntityId(sessionId, 'session') ||
				typeof name !== 'string' ||
				!name.trim() ||
				name.length > 400 ||
				typeof enabled !== 'boolean'
			)
				throw new Error('Invalid plugin choice.')
			const record = records.get(sessionId)
			if (cwd !== undefined) {
				const trust = deps.decideTrust({ cwd, trustFlag: false })
				if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
				if (record && record.cwd !== trust.cwd)
					throw new Error('This conversation belongs to another project.')
			}
			if (!record?.session.plugins)
				throw new Error('Start this conversation before changing loaded plugins.')
			if (
				closed ||
				constructing.has(sessionId) ||
				selecting.has(sessionId) ||
				record.route ||
				record.session.jobs?.().some((job) => job.status === 'running')
			)
				throw new Error('Stop this conversation’s active work before changing plugins.')
			const plugins = record.session.plugins
			const loaded = () => plugins.list().find((plugin) => plugin.name === name)
			const before = loaded()
			if (!before) throw new Error('This plugin is not loaded in this conversation.')
			selecting.add(sessionId)
			try {
				await plugins.setEnabled(name, enabled)
				if (closed) throw new Error('The connection is closed.')
				let overrides = pluginOverrides.get(sessionId)
				if (!overrides) {
					overrides = new Map()
					pluginOverrides.set(sessionId, overrides)
				}
				// A saved switch is what the next conversation, this one after a restart and the Plugins
				// page read.
				if (!save) overrides.set(pluginIdentity(before), enabled)
				else if (loaded()?.startupEnabled !== enabled) {
					try {
						await plugins.rememberState(name)
					} catch (error) {
						// Nothing is left changed that was not kept.
						await plugins.setEnabled(name, before.status === 'enabled').catch(() => {})
						throw new Error(
							'The plugin was not changed because the choice could not be saved. Check that Namzu’s settings files can be read and written.',
							{ cause: error },
						)
					}
				}
				// Saved: the saved value decides from here on.
				if (save) overrides.delete(pluginIdentity(before))
				if (enabled) {
					const { config } = deps.resolveProjectContext(bootstrapCtx, record.folder)
					const files = await readPluginFileSources({
						config: config.plugins,
						cwd: record.folder,
						choices: overrides,
					}).catch(() => undefined)
					if (files)
						record.pluginFolders = {
							pluginCommandDirs: files.commands,
							pluginSkillDirs: files.skills,
						}
				}
				return await (deps.readPlugins ?? readPluginInventory)({
					cwd: record.cwd,
					runtime: plugins,
					canChange: true,
				})
			} finally {
				selecting.delete(sessionId)
			}
		},
		refreshProviders: async (signedIn) => {
			if (signedIn) signIns++
			providersChanged()
			return { refreshed: true }
		},
		providerConnections: async () => ({ providers: await listProviderConnections() }),
		saveProviderKey: async (provider, apiKey) => {
			saveProviderKey(provider, apiKey)
			providersChanged()
			return { saved: true }
		},
		removeProviderKey: async (provider) => {
			removeProviderKey(provider)
			providersChanged()
			return { removed: true }
		},
		testProvider: async (provider) => {
			const id = typedKeyProvider(provider)
			const found = (await discoverProviders()).find(({ entry }) => entry.id === id)
			if (!found) return { status: 'missing' }
			const result = await (deps.verifyKey ?? verifyCredential)(id, found)
			return {
				status:
					result.kind === 'verified' ? 'ok' : result.kind === 'rejected' ? 'rejected' : 'unchecked',
				...(result.kind === 'unverifiable' && result.cause ? { cause: result.cause } : {}),
			}
		},
		providerStatus: async (sessionId) => {
			const probe = await sharedProbe()
			const opened = await preferencesFor(sessionId, probe, undefined, true)
			const choice = opened?.providers[0]
			const ran = !(sessionId && selections.has(sessionId))
				? scheduledRunModel(sessionId)
				: undefined
			const replacedId =
				probe.preferences &&
				runtimeOptions.computerUse === true &&
				!(sessionId && selections.has(sessionId)) &&
				// A scheduled run that goes on with its own model has had nothing replaced.
				!(ran && hasProvider(probe, ran.provider))
					? savedProviderGone(probe, probe.preferences)
					: undefined
			const replaced = replacedId
				? {
						id: replacedId,
						label:
							replacedId === 'anthropic'
								? 'Claude'
								: replacedId === 'codex'
									? 'ChatGPT'
									: replacedId,
					}
				: undefined
			// Nothing saved and no conversation choice: the first entry is what Namzu found on its
			// own, best first (a sign-in, a key, a local server).
			const automatic =
				!probe.preferences && !(sessionId && selections.has(sessionId)) && !choice?.model
			const pal = sessionId
				? (await deps.palBinding?.(records.get(sessionId)?.cwd ?? process.cwd(), sessionId)) != null
				: false
			const auto = autoAvailable(bootstrapCtx.config, pal)
				? { active: autoIsActive(sessionId, bootstrapCtx.config, pal) }
				: undefined
			const runSignedOut =
				ran && !hasProvider(probe, ran.provider)
					? { id: ran.provider, label: serviceLabel(ran.provider) }
					: undefined
			return {
				...(auto ? { auto } : {}),
				...(runSignedOut ? { runSignedOut } : {}),
				available: [
					...probe.detected,
					...(await accountOnlyProviders(
						probe.detected,
						[...(opened?.providers ?? []), ...(probe.preferences?.providers ?? [])].map(
							(member) => member.account,
						),
						{ signal: catalogueController.signal },
					)),
				].map((found) => {
					// Which sign-in this conversation asks the provider with: a model list kept by the
					// client is that account's, never another's.
					const identity = signInName(found, pinFor(probe, opened, found.entry.id).account)
					return {
						id: found.entry.id,
						label: found.entry.label,
						defaultModel: found.entry.defaultModel,
						via: automaticKind(found),
						...(identity ? { identity } : {}),
					}
				}),
				selected: choice
					? {
							id: choice.id,
							...(choice.model ? { model: choice.model } : {}),
							...(automatic ? { automatic: true } : {}),
							...(replaced ? { replaced } : {}),
						}
					: null,
			}
		},
		models: async (provider, sessionId) => {
			if (closed) throw new Error('The connection is closed.')
			if (sessionId !== undefined && !isEntityId(sessionId, 'session'))
				throw new Error('Invalid conversation id.')
			const probe = await probeFor(provider)
			if (closed) throw new Error('The connection is closed.')
			const preferences = await preferencesFor(sessionId, probe)
			const detected = await providerEntry(probe, preferences, provider)
			if (!detected) throw providerMissing(provider)
			// The account this conversation is pinned to lists its own models; the usual sign-in is
			// never asked in its place.
			const { account } = pinFor(probe, preferences, detected.entry.id)
			const key = JSON.stringify([provider, account ?? null])
			let request = catalogueRequests.get(key)
			if (!request) {
				request = listModelsAs(detected, account)
				catalogueRequests.set(key, request)
				void request.finally(() => catalogueRequests.delete(key)).catch(() => {})
			}
			const { listing, asked } = await request
			if (closed) throw new Error('The connection is closed.')
			const choice = preferences?.providers[0]
			return desktopModelCatalogue(
				listing,
				detected.entry.defaultModel,
				choice?.id === provider ? choice.model : undefined,
				(model) =>
					canSelectModel(asked.entry, asked.apiKey, model) && isOfferableModel(provider, model),
				detected.entry.label,
			)
		},
		selectProvider: async (sessionId, provider, model) => {
			if (!isEntityId(sessionId, 'session')) throw new Error('Invalid conversation id.')
			personActed(sessionId)
			if (model !== undefined && (typeof model !== 'string' || !model.trim() || model.length > 400))
				throw new Error('Invalid model.')
			if (constructing.has(sessionId) || selecting.has(sessionId))
				throw new Error('Wait for this conversation to finish connecting.')
			selecting.add(sessionId)
			try {
				const probe = await probeFor(provider)
				if (closed) throw new Error('The connection is closed.')
				const detected = await providerEntry(
					probe,
					await preferencesFor(sessionId, probe),
					provider,
				)
				if (!detected) throw providerMissing(provider)
				const selectedModel = model ?? detected.entry.defaultModel
				if (detected.customEndpoint && !detected.customEndpoint.models.includes(selectedModel))
					throw new Error('Choose one of the models configured for this endpoint.')
				if (!isOfferableModel(provider, selectedModel))
					throw new Error('This model has no supported wire format. Choose a listed model.')
				if (!canSelectModel(detected.entry, detected.apiKey, selectedModel))
					throw new Error(
						'This model requires a credential for the selected provider. Connect it or choose another model.',
					)
				const preferences = await preferencesFor(sessionId, probe)
				const live = records.get(sessionId)
				// A running conversation compares against what it actually runs on, which can be
				// behind its Pal's model after the Pal was changed.
				const previous = live ? { id: live.provider, model: live.model } : preferences?.providers[0]
				const palBinding = await deps.palBinding?.(live?.cwd ?? process.cwd(), sessionId)
				const palModel = palBinding?.definition.model
				// A Pal never runs on Auto, so its picks neither end Auto nor force a rebuild for it.
				const wasAuto = autoIsActive(sessionId, bootstrapCtx.config, palBinding != null)
				// Hand-picking the model that happens to be running still ends Auto, which needs a rebuild.
				if (
					!wasAuto &&
					previous?.id === provider &&
					(previous.model ?? detected.entry.defaultModel) === (model ?? detected.entry.defaultModel)
				)
					return
				const existing = records.get(sessionId)
				if (existing?.route || existing?.session.jobs?.().some((job) => job.status === 'running'))
					throw new Error('Stop this conversation’s active work before changing its model.')
				// Those kept beside a paused or failed reply end with the model they were started under.
				await existing?.session.endCutReplyAgents?.()
				if (existing && workingAgentsOf(existing.session))
					throw new Error(
						'This conversation has agents at work. Stop or pause them before changing the model: closing the engine would cut them short.',
					)
				if (existing) await retireRecord(sessionId, existing)
				if (closed) throw new Error('The connection is closed.')
				// A model picked by hand turns Auto off for this conversation until Auto is chosen again.
				if (wasAuto) autoChoices.set(sessionId, false)
				// Choosing what the Pal already uses is following the Pal, not a hand pick.
				if (palModel && palModel.provider === provider && palModel.model === selectedModel) {
					selections.delete(sessionId)
					return
				}
				selections.set(sessionId, {
					...(preferences ?? { version: 3, subagents: { active: [] } }),
					providers: [
						{
							id: detected.entry.id,
							...(model ? { model } : {}),
							...pinFor(probe, preferences, detected.entry.id),
						},
						...(preferences?.providers.slice(1).filter((item) => item.id !== detected.entry.id) ??
							[]),
					],
				})
			} finally {
				selecting.delete(sessionId)
			}
		},
		selectAuto: async (sessionId) => {
			if (!isEntityId(sessionId, 'session')) throw new Error('Invalid conversation id.')
			if (constructing.has(sessionId) || selecting.has(sessionId))
				throw new Error('Wait for this conversation to finish connecting.')
			selecting.add(sessionId)
			try {
				if (closed) throw new Error('The connection is closed.')
				const existing = records.get(sessionId)
				const pal = (await deps.palBinding?.(existing?.cwd ?? process.cwd(), sessionId)) != null
				if (pal)
					throw new Error('Auto is not available in a Pal conversation. A Pal keeps its own model.')
				if (!autoAvailable(bootstrapCtx.config, false))
					throw new Error(
						'Auto is not set up. It needs a routing block in your user config (~/.namzu/config.yaml) that says which models to pick from.',
					)
				if (autoIsActive(sessionId, bootstrapCtx.config, false)) return
				if (existing?.route || existing?.session.jobs?.().some((job) => job.status === 'running'))
					throw new Error('Stop this conversation’s active work before changing its model.')
				// Those kept beside a paused or failed reply end with the model they were started under.
				await existing?.session.endCutReplyAgents?.()
				if (existing && workingAgentsOf(existing.session))
					throw new Error(
						'This conversation has agents at work. Stop or pause them before changing the model: closing the engine would cut them short.',
					)
				if (existing) await retireRecord(sessionId, existing)
				autoChoices.set(sessionId, true)
			} finally {
				selecting.delete(sessionId)
			}
		},
		contextUsage: async (sessionId, detail) => {
			const record = records.get(sessionId)
			const figures = contextTracker.figures(sessionId)
			if (!record || !figures?.windowTokens || figures.windowTokens <= 0) return null
			let reads = contextReads.get(sessionId)
			if (!reads || reads.version !== figures.version) {
				reads = {
					version: figures.version,
					lists: await discoverContextLists({
						cwd: record.folder,
						skillsConfig: record.skillsConfig,
					}),
					files: new Map(),
				}
				contextReads.set(sessionId, reads)
			}
			const files = reads.files
			const inventory = record.session.contextInventory?.()
			const held = autoCompactOf(sessionId, figures.windowTokens)
			const limits = held?.limits ?? { enabled: true }
			const gathering = await gatherContext({
				context: {
					tokens: figures.tokens ?? 0,
					windowTokens: figures.windowTokens,
					measured: figures.measuredBy === 'provider',
					...(figures.windowSource ? { windowSource: figures.windowSource } : {}),
				},
				autoCompact: limits.enabled,
				...(inventory?.systemPrompt ? { systemPrompt: inventory.systemPrompt } : {}),
				tools: inventory?.tools ?? [],
				...(inventory?.deferredTools ? { deferredTools: inventory.deferredTools } : {}),
				// The history is not read here: the kernel's own figure already covers it.
				messages: [],
				instructionFiles: record.session.instructionFiles ?? [],
				mcpInstructions: (record.session.mcpStatus?.().connected ?? []).flatMap((server) =>
					server.instructions ? [server.instructions] : [],
				),
				skills: reads.lists.skills,
				agents: reads.lists.agents,
				displayPath: (path) => displayPath(path, record.folder),
				readText: async (path) => {
					const known = files.get(path)
					if (known !== undefined) return known
					const text = await readFile(path, 'utf8')
					files.set(path, text)
					return text
				},
			})
			return buildContextReport({
				sessionId,
				detail,
				figures,
				limits,
				...(held?.setting ? { setting: held.setting } : {}),
				gathering,
			})
		},
		autoCompactOf,
		setAutoCompact: async (sessionId, provider, model, value) => {
			const record = records.get(sessionId)
			if (!record?.session.autoCompactReading)
				throw new Error('This conversation is not open. Send it a message first.')
			if (record.ownedPal || autoIsActive(sessionId, bootstrapCtx.config, record.ownedPal))
				throw new Error('This conversation has no summary size to pick.')
			const key = autoCompactModelKey(record.provider, record.model)
			// Two providers can carry a model of one name; the offer named both.
			if (
				!key ||
				provider !== record.provider ||
				stripModelWindowSuffix(model) !== stripModelWindowSuffix(record.model)
			)
				throw new Error('This conversation no longer runs that model.')
			// What may be written is what would be offered now, not what an earlier report listed.
			const figures = await figuresOf(sessionId, record).catch(() => null)
			const offer = figures?.windowTokens
				? autoCompactOf(sessionId, figures.windowTokens)?.setting
				: undefined
			if (!offer || (value !== 'auto' && !offer.sizes.includes(value)))
				throw new Error('This conversation has no summary size to pick.')
			setUserConfigValue([AUTO_COMPACT_BY_MODEL_KEY, key], value)
			// The pick is kept. Redrawing the rings reads each conversation's saved cost, which the
			// answer to the person does not wait for: a slow log would read as a failed save.
			void announceWindows(key).catch(() => {})
		},
		savedThread: (sessionId, name) => {
			const saved = savedThreadEntriesOf(sessionId)
			const entry = saved?.entries.find(
				(item) => item.name === name && item.projectId === saved.projectId,
			)
			// A thread the app's closing cut off was saved as running: it reads as interrupted, with what it left.
			const cutOff = entry
				? savedThreadViews([entry], entry.projectId)[0]?.state === 'interrupted'
				: false
			return entry
				? {
						title: entry.title,
						prompt: entry.prompt,
						...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
						...(entry.result !== undefined
							? { result: entry.result }
							: cutOff
								? { result: CUT_OFF_RESULT }
								: {}),
						status:
							entry.status === 'done'
								? 'completed'
								: entry.status === 'failed'
									? 'failed'
									: entry.status === 'stopped'
										? 'cancelled'
										: 'running',
						...(entry.model ? { model: entry.model } : {}),
						startedAt: entry.startedAt,
						updatedAt: entry.updatedAt,
						tokens: entry.usage.tokens,
					}
				: undefined
		},
		threadCopies: readThreadCopies,
		liveAgents: (sessionId) => {
			const session = records.get(sessionId)?.session
			if (!session) return savedThreadRowsOf(sessionId)
			const children =
				session?.subagents
					?.getSnapshot()
					.filter((child) => !child.replayed)
					.map((child) => {
						const threadFields = session.threadFields?.(child.viewId)
						return threadFields ? { ...child, threadFields } : child
					}) ?? []
			// A thread that has no conversation here (waiting, or from before a restart) still shows.
			const unopened = (session?.threadsWithoutConversation?.() ?? []).map((row) => ({
				sessionId: row.sessionId,
				status: row.status,
				startedAt: row.startedAt,
				...(row.completedAt !== undefined ? { completedAt: row.completedAt } : {}),
				...(row.latestActivity !== undefined ? { latestActivity: row.latestActivity } : {}),
				description: row.description,
				tokens: row.tokens,
				threadFields: row.threadFields,
				unopened: true,
			}))
			return [...children, ...unopened]
		},
		openThreads: openThreadsOf,
		setThreadPaused: async (sessionId, childSessionId, paused) => {
			const session = records.get(sessionId)?.session
			if (childSessionId.startsWith(THREAD_ONLY_PREFIX))
				return (await session?.setThreadPaused?.(childSessionId, paused)) ?? false
			const child = session?.subagents
				?.getSnapshot()
				.find((row) => !row.replayed && row.sessionId === childSessionId)
			return child ? ((await session?.setThreadPaused?.(child.viewId, paused)) ?? false) : false
		},
		workflowRuns: async (sessionId) => {
			const record = records.get(sessionId)
			const source = record?.session.workflows
			// A conversation with no open engine session has no live runs; the host reads its saved ones.
			if (!record || !source) return undefined
			await record.workflowRecovery
			const rows = record.session.subagents?.getSnapshot() ?? []
			const rowOf = (viewId: string) => rows.find((row) => row.viewId === viewId)
			const interrupted = record.interruptedRuns ?? new Set<string>()
			return (await source.history()).map((view) =>
				projectWorkflowRun(view, {
					sessionOf: (viewId) => rowOf(viewId)?.sessionId,
					waitingOf: (viewId) => rowOf(viewId)?.waiting,
					interrupted: interrupted.has(view.runId),
				}),
			)
		},
		stopWorkflow: (sessionId, runId) =>
			records.get(sessionId)?.session.workflows?.stop(runId) ?? false,
		skipWorkflowAgent: (sessionId, runId, index) =>
			records.get(sessionId)?.session.workflows?.skipAgent(runId, index) ?? false,
		stopAgent: (sessionId, childSessionId) => {
			const session = records.get(sessionId)?.session
			if (childSessionId.startsWith(THREAD_ONLY_PREFIX))
				return session?.stopThreadNamed?.(childSessionId.slice(THREAD_ONLY_PREFIX.length)) ?? false
			const child = session?.subagents
				?.getSnapshot()
				.find((child) => !child.replayed && child.sessionId === childSessionId)
			if (!child) return false
			// A thread is stopped by name, so a paused or waiting one is stopped for good too. One that
			// has ended and was woken again is stopped like any other agent.
			const thread = session?.threadFields?.(child.viewId)?.threadName
			if (thread !== undefined && session?.stopThreadNamed?.(thread)) return true
			return session?.stopSubagent?.(child.viewId) ?? false
		},
		messageAgent: async (sessionId, childSessionId, message) => {
			let record = records.get(sessionId)
			// A message to an agent is a new request: not on a sign-in that was replaced.
			if (record && (await signInBehind(record)))
				record = await ensureSession(sessionId, record.cwd, new AbortController().signal)
			const session = record?.session
			const child = session?.subagents
				?.getSnapshot()
				.find((row) => row.sessionId === childSessionId)
			// A thread of a project is addressed as itself: it may be asked for approvals in the
			// project chat, and after a restart it has no conversation until the message makes one.
			const thread = !record?.threadsApart
				? undefined
				: childSessionId.startsWith(THREAD_ONLY_PREFIX)
					? childSessionId.slice(THREAD_ONLY_PREFIX.length)
					: child
						? session?.threadFields?.(child.viewId)?.threadName
						: savedThreadEntriesOf(sessionId)?.entries.find(
								(entry) => entry.sessionId === childSessionId,
							)?.name
			if (record && thread !== undefined) {
				await openThreadsOf(sessionId, record.cwd)
				const current = () => record.liveMode?.mode ?? record.lastMode ?? 'prompt'
				const viewId = child?.viewId ?? record.session.threadViewId?.(thread)
				if (viewId === undefined) {
					if (!record.session.messageThread)
						throw new Error('This thread cannot take a message here.')
					await record.session.messageThread(thread, message)
					return { kind: 'started' as const }
				}
				if (!record.session.messageSubagent)
					throw new Error('This thread cannot take a message here.')
				const receipt = await record.session.messageSubagent(viewId, message, {
					signal: new AbortController().signal,
					permissionMode: current(),
					currentPermissionMode: current,
					onPermission: async (request) =>
						threadAskOf(sessionId, record, request)?.() ?? {
							kind: 'reject' as const,
							feedback: NOBODY_ASKED_FEEDBACK,
						},
				})
				return { kind: receipt.kind }
			}
			if (!record || !session?.messageSubagent || !child)
				throw new Error('This agent is not part of the open conversation.')
			if (child.replayed)
				throw new Error('This agent is a saved record and cannot receive messages.')
			const signal = new AbortController().signal
			const receipt = await session.messageSubagent(child.viewId, message, {
				signal,
				permissionMode: record.liveMode?.mode ?? 'prompt',
				currentPermissionMode: () => record.liveMode?.mode ?? 'prompt',
				// A message to a working agent joins what it already does under the approvals it has. An
				// agent that would start again for this message has no open conversation turn to ask the
				// person in, so a call that needs a yes is declined and the agent is told why.
				onPermission: async () => ({
					kind: 'reject' as const,
					feedback:
						'This message came from the person directly and no approval can be asked for it; continue with what needs no approval.',
				}),
			})
			return { kind: receipt.kind }
		},
		devServers: {
			list: async (sessionId) => {
				const session = records.get(sessionId)?.session
				if (!session) return runtimeOptions.browserPane ? undefined : null
				return session.devServers ? (await session.devServers()).snapshot() : null
			},
			run: async (sessionId, cwd, name, mode) => {
				const record =
					records.get(sessionId) ??
					(await ensureSession(sessionId, cwd, new AbortController().signal))
				if (mode) {
					assertModeAllowed(record, mode)
					record.lastMode = mode
				}
				if (!record.session.devServers)
					throw new Error('This conversation cannot run development servers.')
				await (await record.session.devServers()).run(name, {
					mode: () => record.liveMode?.mode ?? record.lastMode ?? 'prompt',
					ask: personRunAsk(sessionId, record),
				})
			},
			stop: async (sessionId, name) => {
				const session = records.get(sessionId)?.session
				if (!session?.devServers) return
				await (await session.devServers()).stop(name)
			},
			stopAll: async (sessionId) => {
				const session = records.get(sessionId)?.session
				if (!session?.devServers) return
				await (await session.devServers()).stopAll()
			},
			rest: async (sessionId) => {
				const record = records.get(sessionId)
				if (!record?.session.devServers) return []
				const rested = await (await record.session.devServers()).rest()
				const { UNWATCHED } = await import('../integrations/dev-servers/servers.js')
				for (const server of rested)
					noteServer(record, sessionId, server, UNWATCHED, '. Start it again if you need it.')
				return rested
			},
			wake: async (sessionId, cwd, rested, mode) => {
				const record =
					records.get(sessionId) ??
					(await ensureSession(sessionId, cwd, new AbortController().signal))
				if (mode) {
					assertModeAllowed(record, mode)
					record.lastMode = mode
				}
				if (!record.session.devServers) return false
				const started = await (await record.session.devServers()).wake(
					rested,
					() => record.liveMode?.mode ?? record.lastMode ?? 'prompt',
				)
				if (started) {
					const { UNWATCHED } = await import('../integrations/dev-servers/servers.js')
					noteServer(
						record,
						sessionId,
						rested,
						UNWATCHED,
						', and started it again when the person came back.',
					)
				}
				return started
			},
			output: async (sessionId, name) => {
				const session = records.get(sessionId)?.session
				if (!session?.devServers) return null
				return (await (await session.devServers()).output(name)) ?? null
			},
		},
		jobs: (sessionId) => [
			...Array.from(retiredJobs.get(sessionId)?.values() ?? [], (kept) => kept.job),
			...(records.get(sessionId)?.session.jobs?.() ?? []),
		],
		readJob: (sessionId, jobId) => {
			const kept = retiredJobs.get(sessionId)?.get(jobId)
			if (kept) return kept.output
			const session = records.get(sessionId)?.session
			if (!session?.readJob) throw new Error('This conversation has no background shell.')
			return session.readJob(jobId)
		},
		stopJob: async (sessionId, jobId) => {
			const session = records.get(sessionId)?.session
			if (!session?.stopJob) throw new Error('This conversation has no background shell.')
			return await session.stopJob(jobId)
		},
		backgroundForeground: (sessionId) =>
			records.get(sessionId)?.session.foreground?.background('message') ?? 0,
		runShell: (requestedCwd, conversation, input) =>
			shell.run({
				...input,
				folder: async () => {
					if (closed) throw new Error('The connection is closed.')
					const trust = deps.decideTrust({ cwd: requestedCwd, trustFlag: false })
					if (!trust.allowed) throw new Error(trust.message ?? 'Trust this folder first.')
					const sessionId = await conversation()
					if (sessionId && (await deps.palBinding?.(trust.cwd, sessionId)))
						throw new Error('A Pal conversation runs no commands of yours.')
					return await conversationFolder(trust.cwd, sessionId)
				},
			}),
		stopShell: (runId) => shell.stop(runId),
		close: async () => {
			closed = true
			shell.close()
			for (const controller of screenVoiceCalls.values()) controller.abort()
			for (const id of liveScreens.keys()) clearLiveScreen(id)
			for (const inbox of liveInputs.values()) inbox.close()
			liveInputs.clear()
			pluginOverrides.clear()
			catalogueController.abort(new Error('The connection is closed.'))
			const owned = [...records.values()]
			// A name chosen during a reply that never finished is written now, or stays in the file.
			await Promise.allSettled([...records.keys()].map((id) => heldNames.release(id)))
			records.clear()
			const results = await Promise.allSettled(
				owned.map(async (record) => {
					try {
						record.stopProjectMcpReview?.()
						record.stopJobNews?.()
						record.stopLeadNews?.()
						await record.session.close()
					} finally {
						await record.releaseCopy?.()
						if (record.conversations) closeSessions(record.conversations)
					}
				}),
			)
			const failures = results
				.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
				.map((result) => result.reason)
			if (failures.length > 0) throw new AggregateError(failures, 'Failed to close ACP sessions.')
		},
	}
}

/** Try both resource owners even if conversation shutdown fails. */
export async function closeAcpResources(
	runtime: Pick<CliAcpRuntime, 'close'>,
	closePals: () => Promise<void> = closeCliPalRuntime,
): Promise<void> {
	const failures: unknown[] = []
	try {
		await runtime.close()
	} catch (error) {
		failures.push(error)
	}
	try {
		await closePals()
	} catch (error) {
		failures.push(error)
	}
	if (failures.length) throw new AggregateError(failures, 'ACP cleanup failed.')
}

/** What this application says about itself in `initialize`: its version, and the desktop contract for a desktop host. */
export function acpKernelFacts(desktop: boolean): AcpHostKernelFacts {
	return {
		commandLine: readPackageVersion(),
		...(desktop ? { desktopContract: DESKTOP_CONTRACT } : {}),
	}
}

const NO_BROWSER_PANE_EXTENSIONS: Readonly<Record<string, () => null>> = Object.fromEntries(
	BROWSER_PANE_SERVED_METHODS.map((name) => [name, () => null]),
)

/**
 * Whether the browser the next call acts in is the app's Browser pane. It is not once the pane could
 * not be used and Namzu opened its own browser, nor where the pane is not tried at all.
 */
function nextActsInPane(browser: AgentSession['browser']): boolean {
	const status = browser?.status()
	return status?.where !== 'own' && !(status?.where === 'unknown' && status.prefersPane === false)
}

/**
 * Where the browser a paused turn waits on runs, for the app's card: a tab of its Browser pane,
 * a window of the browser's own, or none (the sign-in then needs a window opened by hand). Left
 * out when the browser has not started in this process, because nothing says which it was.
 */
export function handoffWindow(browser: {
	readonly headless: boolean
	readonly where?: 'pane' | 'own' | 'unknown'
	readonly prefersPane?: boolean
}): 'visible' | 'none' | 'pane' | undefined {
	if (browser.where === 'pane') return 'pane'
	if (browser.prefersPane === true && browser.where !== 'own') return undefined
	return browser.headless ? 'none' : 'visible'
}

/**
 * Every extension method a host started for the desktop application serves: the
 * project, conversation, provider and Pal methods, plus the terminal methods when
 * the host owns terminals. One place builds the table, so the guard of the desktop
 * contract starts the same host the real one does.
 */
export function desktopServerExtensions(
	runtime: CliAcpRuntime,
	cwd: string,
	server: Pick<ACPServer, 'getSessionCwd' | 'retrySession'> &
		Partial<Pick<ACPServer, 'runHostPrompt' | 'clientOffers'>>,
	palInboxStart?: CliPalInboxStarter,
	terminals?: Pick<TerminalHost, 'extensions'>,
	limits?: Pick<LimitsFeed, 'refresh'>,
	extensions?: Readonly<Record<string, (params: Record<string, unknown>) => unknown>>,
	browserPane?: Pick<AcpPaneLink, 'extensions'>,
	notify?: (method: string, params: Record<string, unknown>) => void,
	projectContext?: Pick<ReturnType<typeof createProjectContextHolder>, 'extensions'>,
): Readonly<Record<string, (params: Record<string, unknown>) => unknown>> {
	const runHostPrompt = server.runHostPrompt?.bind(server)
	const repeatFailedPrompt = runtime.repeatFailedPrompt
	return {
		...createDesktopHostExtensions(
			runtime,
			cwd,
			(id) => server.getSessionCwd(id),
			(id, turnId, checkpointId, options) => server.retrySession(id, turnId, checkpointId, options),
			undefined,
			undefined,
			palInboxStart,
			limits,
			undefined,
			notify,
			runHostPrompt && repeatFailedPrompt
				? (id, options) => runHostPrompt(id, options, repeatFailedPrompt)
				: undefined,
			(capability) => server.clientOffers?.(capability) ?? false,
			runHostPrompt,
		),
		...terminals?.extensions,
		...(projectContext ?? createProjectContextHolder()).extensions,
		// What the app says about the agent's tab in its Browser pane. Always listed, so the app
		// can tell this engine takes them; nothing is sent unless the app offered the pane.
		...(browserPane?.extensions ?? NO_BROWSER_PANE_EXTENSIONS),
		...(extensions ?? createExtensionsRpc(() => sharedExtensionHost('desktop'))),
	}
}

/**
 * The `schedule` tool of a desktop conversation. Loaded when a conversation that may have it is
 * opened, never at start-up: the tool host is the terminal's own and is not small.
 */
async function mountScheduleTool(input: {
	relay: QuestionRelay
	sessionId: string
	cwd: () => string
	extraRoots: () => readonly string[]
	config: () => Pick<NamzuCliConfig, 'limits'>
	model: () => { provider: string; model?: string | undefined }
	sessions: () =>
		| {
				readonly root?: string
				readonly slug: string
				readonly projectId: string
				readonly tenantId: string
		  }
		| undefined
	/** What the conversation was opened on; still named after the record took the handle over. */
	opened: () =>
		| { readonly slug: string; readonly projectId: string; readonly tenantId: string }
		| undefined
}) {
	const [{ buildDesktopScheduleTools }, { sourceConversationBinding: bind }] = await Promise.all([
		import('./desktop-host-schedule-tool.js'),
		import('../tui/schedule/source-deliveries.js'),
	])
	return buildDesktopScheduleTools({
		relay: input.relay,
		sessionId: input.sessionId,
		home: () => input.sessions()?.root ?? resolveNamzuHome(),
		cwd: input.cwd,
		extraRoots: input.extraRoots,
		model: () => {
			const { provider, model } = input.model()
			return model ? { provider, model } : { provider }
		},
		config: input.config,
		sourceConversation: () => {
			const sessions = input.sessions()
			return bind(
				sessions ?? null,
				sessions
					? {
							sessionId: input.sessionId,
							projectId: sessions.projectId,
							tenantId: sessions.tenantId,
						}
					: null,
				true,
			)
		},
		ownConversation: () => {
			const at = input.opened()
			return bind(
				at ?? null,
				at ? { sessionId: input.sessionId, projectId: at.projectId, tenantId: at.tenantId } : null,
				true,
			)
		},
	})
}

/**
 * Why a desktop host must not start in this environment, or `undefined` when it may. The host
 * answers the app's consent questions (plugin install, marketplace add, MCP approval, settings
 * writes) from what a request says, on the assumption that the app is its only writer. A process
 * a running session started, a model's own shell included, is not the app, so it is refused.
 */
export function desktopHostRefusal(
	env: Readonly<Record<string, string | undefined>> = process.env,
	insideSession: (env: Readonly<Record<string, string | undefined>>) => boolean = runsInsideSession,
): string | undefined {
	return insideSession(env)
		? 'namzu acp --desktop answers consent questions for the Namzu desktop application and cannot be started from inside a session. Start it from the app or from your own terminal.'
		: undefined
}

export async function runAcpCommand(
	ctx: CommandContext,
	desktop = false,
	env: Readonly<Record<string, string | undefined>> = process.env,
	addDirs: readonly string[] = [],
): Promise<number> {
	const refusal = desktop ? desktopHostRefusal(env) : undefined
	if (refusal !== undefined) {
		process.stderr.write(`${refusal}\n`)
		return 1
	}
	const startExtensions = desktop && env.NAMZU_DESKTOP_SAFE_START !== '1'
	const input = desktop ? oneMessagePerTurn(process.stdin) : process.stdin
	const transport = new ServerStdioTransport(desktop ? { input } : undefined)
	// Desktop only: how full each conversation is, and when it is being compacted.
	// The shared bridge carries neither, so the host announces them itself.
	let announcingUsage = true
	const announce = (method: string, params: Record<string, unknown>) => {
		if (announcingUsage) void transport.send({ jsonrpc: '2.0', method, params })
	}
	const usageFeed: UsageFeed | undefined = desktop
		? createUsageFeed({
				notify: announce,
				now: () => Date.now(),
				schedule: (run, ms) => {
					const timer = setTimeout(run, ms)
					timer.unref?.()
					return () => clearTimeout(timer)
				},
			})
		: undefined
	// Desktop only: what each provider in use says about its account. Read from responses already
	// made, or asked at most once a minute; held in memory and never logged.
	const limitsFeed: LimitsFeed | undefined = desktop
		? createLimitsFeed({
				sources: limitsSources,
				spend: localSpendEstimate,
				// Opening Settings, Usage asks each signed-in subscription for its current usage.
				probe: (provider, ask) => probeAccounts({ ...ask, ...(provider ? { provider } : {}) }),
				notify: announce,
				now: () => Date.now(),
			})
		: undefined
	// Desktop only: the app's Browser pane for the agent's browser, over this same connection.
	const paneLink: AcpPaneLink | undefined = desktop
		? createAcpPaneLink({
				offers: (capability) => server.clientOffers(capability),
				ask: (method, params) => server.askClient(method, params),
			})
		: undefined
	const projectContext = desktop ? createProjectContextHolder() : undefined
	const runtime = withCliHarnesses(
		createCliAcpRuntime(ctx, DEFAULT_RUNTIME_DEPS, {
			addDirs,
			...(projectContext
				? {
						projectContext: () => projectContext.read(),
						sessionFolder: (sessionId: string) => projectContext.sessionFolder(sessionId),
					}
				: {}),
			computerUse: desktop,
			clientOffers: (capability: string) => server.clientOffers(capability),
			...(desktop ? { askSession: (request) => server.askSessionPermission(request) } : {}),
			...(desktop
				? {
						previewApplicationIcon: async (
							sessionId: string,
							{ x, y }: { x: number; y: number },
							signal: AbortSignal,
						) => {
							const receipt = await server.askClient<{ painted?: unknown }>(
								COMPUTER_ICON_PREVIEW,
								{ sessionId, kind: 'move', x, y },
								AbortSignal.any([signal, AbortSignal.timeout(1200)]),
							)
							return receipt?.painted === true && !signal.aborted
						},
					}
				: {}),
			...(paneLink ? { browserPane: paneLink } : {}),
			...(desktop
				? {
						readShellTab: (sessionId, tabId, signal) =>
							server.askClient(
								SHELL_TAB_READ_METHOD,
								{ sessionId, ...(tabId === undefined ? {} : { tabId }) },
								signal,
							),
						askSecret: (sessionId, request, signal) =>
							askSecretOfApp(
								(method, params, stop) => server.askClient(method, params, stop),
								sessionId,
								request,
								signal,
							),
						askApp: (sessionId, request, signal) =>
							server.askClient(APP_ACT_METHOD, { sessionId, ...request }, signal),
					}
				: {}),
			...(desktop
				? {
						observeComputer: (id: string, seen: ComputerUseObservation) =>
							announce(COMPUTER_FRAME_NOTIFICATION, { sessionId: id, ...seen }),
					}
				: {}),
			...(desktop ? { announce } : {}),
			...(desktop
				? (() => {
						const bridge = desktopPreferencesBridge(process.env, announce)
						return bridge ? { desktopPreferences: bridge } : {}
					})()
				: {}),
			...(usageFeed
				? {
						observeEvent: (id, event, logPath) => {
							usageFeed.observe(id, event, logPath)
							if (event.type === 'turn_completed' || event.type === 'turn_failed')
								void limitsFeed?.noteTurnEnd()
							announceOutcome(id, event, announce)
							announceTurnChoice(id, event, announce)
						},
						observeWindow: (id, tokens) => usageFeed.window(id, tokens),
					}
				: {}),
		}),
		process.cwd(),
		undefined,
		desktop ? announce : undefined,
	)
	// The terminals this process hosts for the desktop. Their output travels as
	// notifications on the same stream, written in the order it was produced; once
	// shutdown begins nothing more is written to a client that may already be gone.
	let announcing = true
	const terminals: TerminalHost | undefined = desktop
		? createTerminalHost({
				cwd: process.cwd(),
				copyPlaceOf: (folder) => {
					const place = projectFolderOf(folder)
					return place === folder ? undefined : place
				},
				notify: (method, params) => {
					if (announcing) void transport.send({ jsonrpc: '2.0', method, params })
				},
			})
		: undefined
	const palInboxStart = desktop
		? createPalInboxStarter(() => resolveTrustedProjectContext(ctx, process.cwd()))
		: undefined
	const hostConfig = (() => {
		try {
			return resolveTrustedProjectContext(ctx, process.cwd()).config
		} catch {
			return ctx.config
		}
	})()
	const server: ACPServer = new ACPServer({
		supportsPromptAttachments: true,
		supportsPromptOptions: true,
		supportsPromptPasted: true,
		supportsPromptCommands: true,
		// An ephemeral sandbox holds none of the person's files, so a client attaches copies.
		...(hostConfig.sandbox?.workspace === 'ephemeral' ? { noHostFiles: true } : {}),
		supportsPromptReplaces: true,
		// Only the modes the configuration leaves open, so a client does not offer one
		// the engine then refuses. `assertModeAllowed` below still holds the line.
		// The list follows the folder this host was started in: Desktop starts one host per
		// project, in the project's folder, so that is the project's own configuration.
		promptPermissionModes: advertisedPromptModes(hostConfig),
		supportsTaskNotifications: desktop,
		transport,
		gateway: runtime.gateway,
		commands: (() => {
			const commands = new HostCommandRegistry()
			if (desktop) commands.register(SKILLS_HOST_COMMAND)
			return commands
		})(),
		presenter: runtime.presenter,
		agentInfo: { name: 'namzu', version: readPackageVersion() },
		// The two facts this application adds to what the engine says about itself.
		kernelFacts: acpKernelFacts(desktop),
		...(desktop
			? {
					extensions: desktopServerExtensions(
						runtime,
						process.cwd(),
						{
							getSessionCwd: (id) => server.getSessionCwd(id),
							runHostPrompt: (id, options, run) => server.runHostPrompt(id, options, run),
							retrySession: (id, turnId, checkpointId, options) =>
								server.retrySession(id, turnId, checkpointId, options),
							clientOffers: (capability) => server.clientOffers(capability),
						},
						palInboxStart,
						terminals,
						limitsFeed,
						startExtensions ? undefined : {},
						paneLink,
						announce,
						projectContext,
					),
				}
			: {}),
	})

	await server.start()
	// A development server a killed Namzu left on its port is ended now; nothing waits for it.
	if (desktop)
		void import('../integrations/dev-servers/leftovers.js')
			.then(({ endLeftServers }) => endLeftServers({ home: resolveNamzuHome() }))
			.catch((error: unknown) =>
				cliLogger().warn('Left development servers could not be ended', {
					'exception.message': error instanceof Error ? error.message : String(error),
				}),
			)
	if (startExtensions) {
		startDesktopExtensions((method, params) => {
			if (announcing) void transport.send({ jsonrpc: '2.0', method, params })
		})
	}
	// Bootstrap context deliberately does not activate the project yet, so it
	// cannot emit the project-aware boot narrative. Still make the live protocol
	// owner observable on stderr; stdout remains exclusively JSON-RPC frames.
	cliLogger().info('ACP protocol server started')
	// The engine is ended by its host, often by a signal, and the cache is
	// otherwise written only on a graceful exit: write it once the first
	// requests have been answered so the next start is warm either way.
	flushCompileCacheWhenIdle()
	const scheduler =
		desktop && env.NAMZU_DESKTOP_SCHEDULER === '1' && env.NAMZU_DESKTOP_SAFE_START !== '1'
			? import('./desktop-scheduler.js')
					.then(({ startDesktopScheduler }) => startDesktopScheduler(ctx.config))
					.catch((error: unknown) => {
						cliLogger().warn('could not start Desktop scheduler', {
							'exception.message': String(error),
						})
					})
			: undefined
	try {
		// Held open until stdin ends. The client owns the lifetime — it spawned
		// this process — so there is no idle timeout to get wrong.
		await new Promise<void>((resolve) => {
			// The input the transport reads: it has ended only once every message was handed on.
			const finish = () => {
				input.off('end', finish)
				input.off('close', finish)
				resolve()
			}
			input.once('end', finish)
			input.once('close', finish)
		})
	} finally {
		announcing = false
		announcingUsage = false
		paneLink?.close('The app closed its connection to this engine.')
		usageFeed?.close()
		try {
			await (await scheduler)?.()
			if (startExtensions) await stopDesktopExtensions()
			await terminals?.close()
			await palInboxStart?.close()
		} finally {
			try {
				await server.stop()
			} finally {
				await closeAcpResources(runtime)
			}
		}
	}
	return 0
}

/**
 * The arguments `namzu acp` takes: `--desktop` and nothing else. The desktop
 * application starts the host as `acp --desktop`, so this is the parser that
 * flag lives in, and a test of the desktop contract calls it.
 */
export function parseAcpArgs(rawArgs: readonly string[]): { desktop: boolean; addDirs: string[] } {
	let desktop = false
	const addDirs: string[] = []
	for (let i = 0; i < rawArgs.length; i++) {
		const arg = rawArgs[i] as string
		if (arg === '--desktop') desktop = true
		else if (arg === '--add-dir') {
			const value = rawArgs[++i]
			if (!value) throw new Error('--add-dir takes a folder. Use namzu acp --help.')
			addDirs.push(value)
		} else if (arg.startsWith('--add-dir=') && arg.length > '--add-dir='.length)
			addDirs.push(arg.slice('--add-dir='.length))
		else throw new Error('Unknown ACP argument. Use namzu acp --help.')
	}
	return { desktop, addDirs }
}

export const acpCommand: CommandDef = {
	name: 'acp',
	description: 'Speak the agent-client protocol over this process’s stdio',
	passThrough: true,
	help: 'Usage: namzu acp [--desktop] [--add-dir <path>]...\nSpeak ACP over stdio. --desktop enables scoped operator methods for the Namzu desktop application. --add-dir lets the file tools of every conversation reach another folder; repeatable.',
	handler: async ({ ctx, rawArgs }) => {
		const parsed = parseAcpArgs(rawArgs)
		return runAcpCommand(ctx, parsed.desktop, process.env, parsed.addDirs)
	},
}

type LiveRules = typeof import('@namzu/computer-use')
/** What bounds a live input. The package is a hundred files, so no start reads it: a live screen being
 * opened does, and its first input finds it here. */
let liveRules: LiveRules | undefined
async function loadLiveRules(): Promise<LiveRules> {
	liveRules ??= await import('@namzu/computer-use')
	return liveRules
}

/** A live key, system shortcut, text, click, wheel input, drag, hold, pointer move or release exactly
 * as the desktop sends it, or undefined. */
function liveInputOf(
	value: unknown,
	rules: LiveRules,
):
	| (
			| {
					kind: 'hotkey'
					name: LiveHotkey
					modifiers: []
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'key'
					key: string
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
					/** The rest of a text: only for the window that took the part before it. */
					continues?: true
					/** Only for the system search that a shortcut of the session opened. */
					search?: true
					holding?: number
			  }
			| {
					kind: 'hold'
					key: string
					lease: number
					/** The first thing held under its lease. */
					opens?: true
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'hold'
					button: 'left' | 'right' | 'middle'
					x: number
					y: number
					lease: number
					opens?: true
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'move'
					x: number
					y: number
					ms?: number
					lease?: number
					/** A hover without `lease`: the held modifiers it carries rely on this one. */
					holding?: number
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
			| {
					/** Only asks what is there, for a question to the person. */
					kind: 'describe'
					x?: number
					y?: number
					modifiers: []
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'release'
					lease: number
					/** Asked for as such: a dragged button comes up where it is. */
					drop?: true
					modifiers: []
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'scroll'
					holding?: number
					x: number
					y: number
					dy: number
					dx: number
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'text'
					text: string
					modifiers: []
					expiresAt: number
					exclude: number[]
					/** The only window the text may go to, as the click before it named it. */
					window?: { hwnd: number; pid: number; app: string }
					continues?: true
					search?: true
			  }
			| {
					kind: 'click'
					x: number
					y: number
					button?: 'right' | 'middle'
					holding?: number
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
			| {
					kind: 'drag'
					path: { x: number; y: number }[]
					durations: number[]
					button?: 'right' | 'middle'
					modifiers: LiveModifierName[]
					expiresAt: number
					exclude: number[]
			  }
	  )
	| undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	const input = value as Record<string, unknown>
	const { kind, modifiers, expiresAt, exclude, continues, search, holding, opens, drop } = input
	/** A mark that only some kinds carry, and only as `true`. */
	const marked = (name: 'continues' | 'search' | 'opens' | 'drop', ...kinds: string[]) =>
		!(name in input) || (input[name] === true && kinds.includes(kind as string))
	/** The name of what is held, a whole number from 1. */
	const lease = (value: unknown): value is number =>
		Number.isSafeInteger(value) && Number(value) > 0
	const names: readonly LiveModifierName[] = ['command', 'control', 'option', 'shift', 'fn']
	if (
		!Array.isArray(modifiers) ||
		modifiers.length > names.length ||
		new Set(modifiers).size !== modifiers.length ||
		!modifiers.every((m) => names.includes(m)) ||
		typeof expiresAt !== 'number' ||
		!Number.isSafeInteger(expiresAt) ||
		!Array.isArray(exclude) ||
		exclude.length > 4 ||
		!exclude.every((pid) => Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff) ||
		!marked('continues', 'key', 'text') ||
		!marked('search', 'key', 'text') ||
		!marked('opens', 'hold') ||
		!marked('drop', 'release') ||
		// Only a key, a click or a wheel input says what it relies on being held.
		('holding' in input &&
			!(
				lease(holding) &&
				(kind === 'key' ||
					kind === 'click' ||
					kind === 'scroll' ||
					(kind === 'move' && !('lease' in input)))
			))
	)
		return
	const common = {
		modifiers: modifiers as LiveModifierName[],
		expiresAt,
		exclude: exclude as number[],
		...(lease(holding) ? { holding } : {}),
	}
	const marks = {
		...(continues ? { continues: true as const } : {}),
		...(search ? { search: true as const } : {}),
	}
	const keys = Object.keys(input)
		.filter((name) => !['continues', 'search', 'holding', 'opens', 'drop'].includes(name))
		.sort()
		.join(',')
	const point = (x: unknown, y: unknown): boolean =>
		typeof x === 'number' &&
		typeof y === 'number' &&
		Number.isFinite(x) &&
		Number.isFinite(y) &&
		Math.max(Math.abs(x), Math.abs(y)) <= 131072
	const liveKeyName = (key: unknown): key is string =>
		typeof key === 'string' && (/^[a-z0-9_]{1,16}$/u.test(key) || oneLiveCharacter(key))
	if (kind === 'release') {
		return !modifiers.length &&
			keys === 'exclude,expiresAt,kind,lease,modifiers' &&
			lease(input.lease)
			? {
					kind,
					lease: input.lease,
					...(drop ? { drop: true as const } : {}),
					modifiers: [],
					expiresAt,
					exclude: exclude as number[],
				}
			: undefined
	}
	if (kind === 'describe') {
		const { x, y } = input
		const at = keys === 'exclude,expiresAt,kind,modifiers,x,y' && point(x, y)
		return !modifiers.length && (at || keys === 'exclude,expiresAt,kind,modifiers')
			? {
					kind,
					...(at ? { x: x as number, y: y as number } : {}),
					modifiers: [],
					expiresAt,
					exclude: exclude as number[],
				}
			: undefined
	}
	if (kind === 'hold') {
		if (!lease(input.lease)) return
		const first = opens ? { opens: true as const } : {}
		if (keys === 'exclude,expiresAt,key,kind,lease,modifiers')
			return liveKeyName(input.key)
				? { kind, key: input.key, lease: input.lease, ...first, ...common }
				: undefined
		const { button, x, y } = input
		return keys === 'button,exclude,expiresAt,kind,lease,modifiers,x,y' &&
			(button === 'left' || button === 'right' || button === 'middle') &&
			point(x, y)
			? { kind, button, x: x as number, y: y as number, lease: input.lease, ...first, ...common }
			: undefined
	}
	if (kind === 'move') {
		const { x, y, ms } = input
		const known = keys
			.split(',')
			.filter((name) => name !== 'ms' && name !== 'lease')
			.join(',')
		if (
			known !== 'exclude,expiresAt,kind,modifiers,x,y' ||
			!point(x, y) ||
			('lease' in input && !lease(input.lease)) ||
			('ms' in input &&
				!(Number.isSafeInteger(ms) && Number(ms) >= 0 && Number(ms) <= rules.LIVE_DRAG_MAX_LEG_MS))
		)
			return
		return {
			kind,
			x: x as number,
			y: y as number,
			...(typeof ms === 'number' ? { ms } : {}),
			...(lease(input.lease) ? { lease: input.lease } : {}),
			...common,
		}
	}
	if (kind === 'hotkey') {
		const name = rules.LIVE_HOTKEYS.find((known) => known === input.name)
		if (keys !== 'exclude,expiresAt,kind,modifiers,name' || modifiers.length || !name) return
		return { kind, name, modifiers: [], expiresAt, exclude: exclude as number[] }
	}
	if (kind === 'key') {
		const { key } = input
		if (
			keys !== 'exclude,expiresAt,key,kind,modifiers' ||
			typeof key !== 'string' ||
			!(/^[a-z0-9_]{1,16}$/u.test(key) || oneLiveCharacter(key))
		)
			return
		return { kind, key, ...common, ...marks }
	}
	if (kind === 'text') {
		const { text, window } = input
		// Return, Tab and other controls are keys that submit or move focus, never text.
		if (
			(keys !== 'exclude,expiresAt,kind,modifiers,text' &&
				keys !== 'exclude,expiresAt,kind,modifiers,text,window') ||
			modifiers.length ||
			typeof text !== 'string' ||
			!text ||
			text.length > 2000 ||
			/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)
		)
			return
		// A window is exactly its number, its process and the app's name, each within the helper's bounds.
		const target =
			window &&
			typeof window === 'object' &&
			!Array.isArray(window) &&
			Object.keys(window).sort().join(',') === 'app,hwnd,pid' &&
			rules.liveTextWindowShape(window)
				? { hwnd: window.hwnd, pid: window.pid, app: window.app }
				: undefined
		if (window !== undefined && !target) return
		return {
			kind,
			text,
			modifiers: [],
			expiresAt,
			exclude: exclude as number[],
			...(target ? { window: target } : {}),
			...marks,
		}
	}
	if (kind === 'click') {
		const { x, y, button } = input
		if (
			(keys !== 'exclude,expiresAt,kind,modifiers,x,y' &&
				keys !== 'button,exclude,expiresAt,kind,modifiers,x,y') ||
			(button !== undefined && button !== 'right' && button !== 'middle') ||
			typeof x !== 'number' ||
			typeof y !== 'number' ||
			!Number.isFinite(x) ||
			!Number.isFinite(y) ||
			Math.max(Math.abs(x), Math.abs(y)) > 131072
		)
			return
		return { kind, x, y, ...(button ? { button } : {}), ...common }
	}
	if (kind === 'drag') {
		// Every point and leg as the helper takes them: 2 to 32 points of exactly x and y, one whole
		// number of milliseconds per leg. The whole drag goes to the helper as one request.
		const { path, durations, button } = input
		if (
			(keys !== 'durations,exclude,expiresAt,kind,modifiers,path' &&
				keys !== 'button,durations,exclude,expiresAt,kind,modifiers,path') ||
			(button !== undefined && button !== 'right' && button !== 'middle') ||
			!Array.isArray(path) ||
			!Array.isArray(durations) ||
			!rules.liveDragShape(path, durations) ||
			!path.every(
				(point: unknown) =>
					!!point &&
					typeof point === 'object' &&
					!Array.isArray(point) &&
					Object.keys(point).sort().join(',') === 'x,y',
			)
		)
			return
		return {
			kind,
			path: (path as { x: number; y: number }[]).map(({ x, y }) => ({ x, y })),
			durations: [...(durations as number[])],
			...(button ? { button } : {}),
			...common,
		}
	}
	if (kind === 'scroll') {
		const { x, y, dy, dx } = input
		if (
			keys !== 'dx,dy,exclude,expiresAt,kind,modifiers,x,y' ||
			typeof x !== 'number' ||
			typeof y !== 'number' ||
			!Number.isFinite(x) ||
			!Number.isFinite(y) ||
			Math.max(Math.abs(x), Math.abs(y)) > 131072 ||
			!Number.isSafeInteger(dy) ||
			!Number.isSafeInteger(dx) ||
			Math.max(Math.abs(dy as number), Math.abs(dx as number)) > 10_000 ||
			(dy === 0 && dx === 0)
		)
			return
		return { kind, x, y, dy: dy as number, dx: dx as number, ...common }
	}
}

type LiveModifierName = 'command' | 'control' | 'option' | 'shift' | 'fn'

const liveGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** One character for the helper to find on the person's layout: one grapheme, no control. */
function oneLiveCharacter(key: string): boolean {
	if (!key || key.length > 16 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(key)) return false
	let count = 0
	for (const _ of liveGraphemes.segment(key)) if (++count > 1) return false
	return true
}
