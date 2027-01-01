import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { LivePersonActivity } from '@namzu/computer-use'
import {
	type ACPServer,
	type AcpSessionPromptParams,
	type AcpSessionPromptResult,
	type AcpTurnFailure,
	type AssistantTextPart,
	type Citation,
	EDIT_COMPACTION_STRATEGY,
	type HostedSearchSource,
	type MessageId,
	type MessageNotice,
	type PalComputerInput,
	type ReasoningEffort,
	type ReplacedUserMessage,
	SessionEvidenceOffsetError,
	type SessionId,
	type SessionRecord,
	type ToolCallView,
	type ToolFacts,
	admitSearchSources,
	admitToolFacts,
	admitToolImageReferences,
	asSessionId,
	builtinCommandArguments,
	createSessionTextEvidenceSource,
	isEntityId,
	readRewindMarks,
	selectAssistantText,
	toAcpTurnFailure,
	toolImageAt,
	toolInputForDisplay,
	writtenContent,
} from '@namzu/sdk'
import { asTheDesktopReads } from '../config/conversation-stamp.js'
import { checkSetting, readSettings, writeSetting } from '../config/desktop-settings.js'
import {
	ConfigLoadError,
	ConfigValueError,
	MANAGED_CONFIG_PATH,
	loadConfig,
	shortHomePath,
} from '../config/load.js'
import type { SkillsConfig } from '../config/schema.js'
import { planSettingChange } from '../config/setting-cli.js'
import { userConfigPath } from '../config/user-config.js'
import { setupCommandProblem } from '../config/worktree-settings.js'
import { isOperatorShellMessage } from '../context/runtime-message.js'
import {
	readEarlierSessions,
	readScreenMemory,
	readScreenResume,
} from '../integrations/computer-use/screen-voice.js'
import { parsePullRequestLink } from '../integrations/github/pull-request.js'
import {
	approveListedAnyMcpServers,
	listAllMcpServers,
	pluginConfigFor,
	switchListedMcpServer,
} from '../integrations/mcp/all-servers.js'
import { readMcpSwitches } from '../integrations/mcp/switch.js'
import {
	addressWithoutSecrets,
	checkUserMcpServerSave,
	listEntryForUserMcpServer,
	readUserMcpServerForms,
	removeUserMcpServer,
	saveUserMcpServer,
} from '../integrations/mcp/user-config.js'
import { sinkOf } from '../integrations/plugins/bundled-extensions.js'
import { REASONING_LEVELS } from '../integrations/providers/model-reasoning.js'
import {
	archiveAfterMs,
	archiveIdleConversations,
	readArchiveInactive,
} from '../integrations/sessions/archive-inactive.js'
import { assertDeletable, deleteConversationForGood } from '../integrations/sessions/delete.js'
import {
	ownWordsOfConversation,
	titleFromMessages,
} from '../integrations/sessions/display-title.js'
import { type JobEnd, recordedJobEnds } from '../integrations/sessions/job-ends.js'
import { libraryFiles } from '../integrations/sessions/library-files.js'
import { readPersonWords } from '../integrations/sessions/person-words.js'
import type { RecapTurn } from '../integrations/sessions/recap.js'
import {
	foldSearchText,
	searchExcerpt,
	searchHitExcerpt,
} from '../integrations/sessions/search-excerpt.js'
import {
	SIDE_QUESTION_MAX_CHARS,
	SIDE_QUESTION_TURNS,
} from '../integrations/sessions/side-question.js'
import { standingEvidence } from '../integrations/sessions/standing-evidence.js'
import {
	type CliSessionScope,
	ConversationNotArchivedError,
	FORK_PROMPT_CHANGED,
	type ForkOptions,
	LISTING_DEPTH_MAX,
	archiveConversation,
	closeSessions,
	conversationLogPath,
	discardConversation,
	displayTitleOf,
	forkConversation,
	forkConversationBeforeUser,
	forkConversationInto,
	hasReply,
	isListedConversation,
	linkConversationToPullRequest,
	listArchived,
	listConversationStamps,
	listRecent,
	listRecentUpTo,
	loadConversation,
	loadConversationSnapshot,
	loadStoredContext,
	openSessionScope,
	openSessions,
	readConversationFacts,
	readConversationRecords,
	readRecentConversation,
	setTitle,
	standingRecords,
	storedAssistantPhase,
	unarchiveConversation,
	withdrawnTurns,
} from '../integrations/sessions/store.js'
import {
	historyUsage,
	lastStoredModelKey,
	lastTurnStatus,
	storedContext,
} from '../integrations/sessions/stored-context.js'
import { conversationMarkdown } from '../integrations/sessions/transcript-export.js'
import {
	loadWholeConversation,
	withSpilledCopies,
} from '../integrations/sessions/whole-conversation.js'
import { systemClock } from '../integrations/spend/day.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { namzuHomePath } from '../integrations/state/home.js'
import { StateFileUnreadableError } from '../integrations/state/state-file.js'
import { createSavedAgentHistory } from '../integrations/subagents/saved-agents.js'
import { readConversationTasks } from '../integrations/teams/conversation-tasks.js'
import { THREAD_ONLY_PREFIX } from '../integrations/threads/controller.js'
import { linkedThreadSession } from '../integrations/threads/link.js'
import {
	AFRESH_NOTICE,
	STARTED_AFRESH,
	carriedWords,
	typedWords,
} from '../integrations/threads/person.js'
import { threadTaskOf } from '../integrations/threads/prompt.js'
import { WORKTREE_SETUP_EVENT } from '../integrations/trust/project-entries.js'
import {
	isTrusted,
	isTrustedAtStateRoot,
	trustDir,
	untrustDir,
} from '../integrations/trust/store.js'
import { listWorkflowRuns } from '../integrations/workflows/history.js'
import {
	type ConversationCheckout,
	ConversationCheckoutError,
	WORKTREE_MISSING,
	branchOn,
	conversationCopy,
	createConversationCheckout,
	openConversationCheckout,
	readCheckoutRecord,
	removeConversationCheckout,
	restoreConversationCheckout,
	sessionsSharingCheckout,
	writeCheckoutRecord,
} from '../integrations/worktrees/conversation-checkout.js'
import { deleteListedWorktree, listWorktrees } from '../integrations/worktrees/inventory.js'
import type { PreparedWorktree } from '../integrations/worktrees/managed.js'
import { setupFailureText } from '../integrations/worktrees/setup-command.js'
import { readFolderSetup, saveFolderSetup } from '../integrations/worktrees/setup-setting.js'
import { cliLogger } from '../logging.js'
import {
	claimPalConversation,
	listPalConversations,
	palConversationBinding,
} from '../pals/conversations.js'
import { createDesktopPalCommunicationExtensions } from '../pals/desktop-communication.js'
import {
	cliPalComputerStatus,
	cliPalScreen,
	cliPalScreenStream,
	executeCliPalComputerInput,
	existingCliPalRuntime,
	getCliPalRuntime,
	returnCliPalComputerControl,
	startCliPalComputer,
	stopCliPalComputer,
	takeOverCliPalComputer,
} from '../pals/environment.js'
import type { CliPalInboxStarter } from '../pals/inbox-start.js'
import { palPublicAssistantText } from '../pals/public-transcript.js'
import { createPal, deletePal, getPal, listPals, palAtWorkspace, updatePal } from '../pals/store.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'
import { isPermissionMode } from '../permissions/mode.js'
import { readHeldAllows } from '../permissions/session-allow.js'
import { continuedConversationIds, pauseTasksContinuing } from '../schedule/conversation.js'
import { schedulePaths } from '../schedule/paths.js'
import { readRunModel } from '../schedule/store/run-model.js'
import {
	type CatalogPlugin,
	buildSkillCatalog,
	readSkillFile,
	skillFiles,
} from '../skills/desktop-catalog.js'
import type { ReviewTarget } from '../tui/review-request.js'
import { pausedWords } from './acp-auto-resume.js'
import { ANSWER_QUESTION_METHOD } from './acp-desktop-question.js'
import type { CliHarnessRuntime } from './acp-harness.js'
import { rewindRefusal } from './acp-replace.js'
import type { CliAcpRuntime, LiveSettings } from './acp.js'
import { historyAttachmentRefs, readHistoryAttachment } from './desktop-attachment-read.js'
import { isDesktopChatFolder } from './desktop-chat-workspace.js'
import type { CompactOutcome } from './desktop-commands.js'
/** Scoped operator methods; ACP owns prompts, cancellation and review. */
import {
	COMMIT_MESSAGE_MAX,
	COMMIT_METHOD,
	COMMIT_PREVIEW_METHOD,
	CommitRefused,
	type ProjectCommit,
	createProjectCommit,
} from './desktop-commit.js'
import {
	type ContextDetail,
	SET_AUTO_COMPACT_REQUEST,
	limitedWindow,
	readContextRequest,
	readSetAutoCompactRequest,
} from './desktop-context.js'
import { sharedExtensionHost } from './desktop-extensions.js'
import { historyCitations } from './desktop-history-citations.js'
import { BLAME_METHOD, createProjectBlame } from './desktop-host-blame.js'
import {
	BRANCHES_METHOD,
	SWITCH_BRANCH_METHOD,
	WORKTREE_BASE_METHOD,
	projectBranches,
	recordedDefaultBranch,
	switchProjectBranch,
	worktreeBase,
} from './desktop-host-branch.js'
import { createProjectChanges } from './desktop-host-changes.js'
import { createCustomEndpointMethods } from './desktop-host-custom-endpoints.js'
import { createDecisionMethods } from './desktop-host-decision.js'
import { type ProjectGitState, capMarkdown, createProjectGit } from './desktop-host-header.js'
import { createDesktopImportMethods } from './desktop-host-import.js'
import { createDesktopMcpActions } from './desktop-host-mcp.js'
import { createMemoryHost } from './desktop-host-memory.js'
import { createDesktopPluginActions } from './desktop-host-plugins.js'
import { PR_ACTION_METHOD, projectPrAction, readPrAction } from './desktop-host-pr-actions.js'
import { PR_REVIEW_METHOD, projectBranchPr, projectPrReview } from './desktop-host-pr.js'
import {
	REPOSITORIES_METHOD,
	addedFolderOf,
	projectRepositories,
} from './desktop-host-repositories.js'
import { createDesktopScheduleActions } from './desktop-host-schedule-actions.js'
import { createDesktopScheduleAsk } from './desktop-host-schedule-ask.js'
import { createDesktopScheduleEdit } from './desktop-host-schedule-edit.js'
import { migrateLegacyScheduleTask } from './desktop-host-schedule-service.js'
import { createDesktopScheduleMethods } from './desktop-host-schedule.js'
import {
	MICROSOFT_SIGN_IN_CAPABILITY,
	UPDATE_DESKTOP_FOR_M365,
	createProviderSignInMethods,
} from './desktop-host-signin.js'
import { createDesktopSkillActions } from './desktop-host-skills.js'
import {
	CHANGE_METHOD,
	INDEX_CHANGES_METHOD,
	INDEX_DIFF_METHOD,
	changeProjectFile,
	indexChanges,
	indexDiff,
} from './desktop-host-stage.js'
import { LIMITS_REFRESH_METHOD, type LimitsFeed } from './desktop-limits-feed.js'
import { isOlderDesktop } from './desktop-older-app.js'
import { type SavedTurnOutcome, savedTurnOutcome } from './desktop-outcome-feed.js'
import { THREADS_OPEN_METHOD } from './desktop-project-context.js'
import { projectFoldersSettled, setProjectFolders } from './desktop-project-folders.js'
import { PULL_REQUEST_STATUS_METHOD, pullRequestStatuses } from './desktop-pull-requests.js'
import {
	PR_CREATE_METHOD,
	PR_PREVIEW_METHOD,
	PUSH_METHOD,
	createProjectPush,
	readPrRequest,
	readPushTarget,
} from './desktop-push.js'
import { savedContextLimits, storedContextReport } from './desktop-stored-context.js'
import { choiceBefore, firstRequestChoice } from './desktop-turn-choice.js'
import { readDesktopSavedCost } from './desktop-usage-feed.js'
import { USAGE_REPORT_METHOD, buildUsageReport, readUsageRequest } from './desktop-usage-report.js'
import { projectWorkflowRun } from './desktop-workflows.js'
import { providerSignOutDrivers } from './login.js'

/** What a damaged trusted folders list refusal tells a Desktop user to do. */
const DESKTOP_NEW_TRUST_LIST =
	'To start a new list, open Settings, Trusted folders, and choose Start a new list; the old one stays where it is kept.'

/** How many conversations the idle-archive sweep looks at; the list shown stays at 100. */
/** Conversations the sweep was refused, and when, so a listing does not retry them each time. */
const refusedIdleArchives = new Map<string, number>()
const SEARCH_QUERY_MIN = 2
const SEARCH_QUERY_MAX = 200
/** The index returns many parts per conversation; a window this size still finds one hit for each of many. */

/** Entries a client names with the fingerprint it was shown; an answer holds for nothing else. */
function shownEntries(value: unknown): { key: string; fingerprint: string }[] {
	if (!Array.isArray(value) || value.length > 500) throw new Error('Invalid hooks answer.')
	return value.map((entry: unknown) => {
		const { key, fingerprint } = (entry ?? {}) as { key?: unknown; fingerprint?: unknown }
		if (typeof key !== 'string' || !/^(hook|server):.{1,200}$/s.test(key))
			throw new Error('Invalid hooks answer.')
		if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint))
			throw new Error('Invalid hooks answer.')
		return { key, fingerprint }
	})
}

export { searchExcerpt, searchHitExcerpt }

/** The evidence sources a conversation shows as message text. */
const DRAWN_EVIDENCE: ReadonlySet<string> = new Set([
	'message_completed',
	'compaction_shed:assistant',
	'compaction_shed:user',
])

/** The user file's tool servers as the Settings form reads them: the file and the entries, no secrets. */
function userServersAnswer(name?: string) {
	const forms = readUserMcpServerForms()
	const switches = readMcpSwitches(resolveNamzuHome())
	return {
		file: userConfigPath(),
		// The list carries no arguments and no address path (either may hold a key); the one entry
		// being edited is read whole, by name.
		servers:
			name === undefined
				? forms.map((form) => ({
						...listEntryForUserMcpServer(form),
						...(switches.isOff({ origin: 'your-config' }, form.name) ? { off: true } : {}),
					}))
				: forms
						.filter((f) => f.name === name)
						.map((f) => (f.url ? { ...f, url: addressWithoutSecrets(f.url) } : f)),
	}
}

/**
 * A live input refused before anything was sent keeps its words and adds `data.notSent`, the mark a
 * failed prompt carries for the same reason, so the desktop can answer it as one that did not run.
 */
function liveInputNotSent(error: unknown): Error {
	const failure = error instanceof Error ? error : new Error('Invalid live input.')
	const data = (failure as { data?: unknown }).data
	const known = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
	return Object.assign(failure, { data: { ...known, notSent: true } })
}

function text(params: Record<string, unknown>, key: string, max = 400): string {
	const value = params[key]
	if (typeof value !== 'string' || !value.trim() || value.length > max)
		throw new Error(`Invalid ${key}.`)
	return value
}
/** A development server request names its conversation and only the fields it takes. */
function devServerRequest(params: Record<string, unknown>, fields: readonly string[]): void {
	if (Object.keys(params).some((key) => key !== 'sessionId' && !fields.includes(key)))
		throw new Error('Invalid development server request.')
}
function pageOffset(params: Record<string, unknown>): number {
	const offset = params.offset === undefined ? 0 : params.offset
	if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)
		throw new Error('Invalid conversation page offset.')
	return offset
}

/** The method the app asks for a suggested next message with; see `promptSuggestionsOn`. */
export const PROMPT_SUGGESTION_METHOD = 'namzu/prompt-suggestion/ask'
export const DICTATION_CLEANUP_METHOD = 'namzu/dictation/clean'
/** The longest dictated text taken; the application does not ask about a longer one. */
const DICTATION_CLEANUP_MAX_BYTES = 5_120
/** A request still unanswered by then is given up; the application has typed the plain words. */
const DICTATION_CLEANUP_DEADLINE_MS = 10_000
/** The words to spell right: as many, and as long, as the application keeps. */
const spellingWords = (value: unknown): value is string[] =>
	Array.isArray(value) &&
	value.length <= 200 &&
	value.every((word) => typeof word === 'string' && word.length > 0 && word.length <= 60)

/**
 * Suggestions are on unless the person turned them off or an administrator did: the machine-wide
 * file's `promptSuggestionEnabled: false` is a hard off no setting overrides.
 */
function promptSuggestionsOn(cwd: string): boolean {
	if (loadConfig({ cwd }).promptSuggestions === false) return false
	try {
		const managed = JSON.parse(readFileSync(MANAGED_CONFIG_PATH, 'utf8')) as Record<string, unknown>
		return managed.promptSuggestionEnabled !== false
	} catch {
		// No machine-wide file (the usual case) or one that cannot be read adds no restriction.
		return true
	}
}

function session(params: Record<string, unknown>): string {
	const value = text(params, 'sessionId')
	if (!isEntityId(value, 'session')) throw new Error('Invalid conversation id.')
	return value
}

function undoTurnId(params: Record<string, unknown>): string {
	const turnId = text(params, 'turnId')
	if (!isEntityId(turnId, 'turn')) throw new Error('Invalid turn.')
	return turnId
}
function undoTurnIds(value: unknown): string[] {
	if (!Array.isArray(value) || value.length > 500) throw new Error('Invalid turnIds.')
	return value.map((id) => {
		if (typeof id !== 'string' || !isEntityId(id, 'turn')) throw new Error('Invalid turnIds.')
		return id
	})
}
function undoFlag(params: Record<string, unknown>, key: string): boolean {
	const value = params[key]
	if (value !== undefined && typeof value !== 'boolean') throw new Error(`Invalid ${key}.`)
	return value === true
}
/** Per path, skip or keep a copy. A null-prototype map, so a path named `__proto__` is just a path. */
function undoResolutions(value: unknown): Record<string, 'skip' | 'keep_copy'> {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new Error('Invalid resolutions.')
	const entries = Object.entries(value)
	if (entries.length > 10_000) throw new Error('Invalid resolutions.')
	const out = Object.create(null) as Record<string, 'skip' | 'keep_copy'>
	for (const [path, choice] of entries) {
		if (path.length === 0 || path.length > 4096 || (choice !== 'skip' && choice !== 'keep_copy'))
			throw new Error('Invalid resolutions.')
		out[path] = choice
	}
	return out
}

/** First recorded public-message boundary, bound to the folded message identity. */
function recordedMessageTimes(records: readonly SessionRecord[]) {
	const starts = new Map<string, { turnId: string; seq: number; at: number; ambiguous: boolean }>()
	const messages = new Map<
		string,
		{
			turnId: string
			role: 'user' | 'assistant'
			seq: number
			at: number
			ambiguous: boolean
		}
	>()
	for (const record of records) {
		if (record.type !== 'message_started' && record.type !== 'message') continue
		const at = Date.parse(record.ts)
		if (!Number.isFinite(at) || at < 0) continue
		if (record.type === 'message_started') {
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: record.turnId,
				seq: previous?.seq ?? record.seq,
				at: previous?.at ?? at,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.role === 'user' || record.role === 'assistant') {
			const previous = messages.get(record.messageId)
			messages.set(record.messageId, {
				turnId: record.turnId,
				role: record.role,
				seq: previous?.seq ?? record.seq,
				at: previous?.at ?? at,
				ambiguous: Boolean(previous),
			})
		}
	}
	return (messageId: string | undefined, role: 'user' | 'assistant') => {
		if (!historyId(messageId)) return undefined
		const message = messages.get(messageId)
		if (!message || message.ambiguous || message.role !== role) return undefined
		const start = starts.get(messageId)
		return {
			at:
				start && !start.ambiguous && start.turnId === message.turnId && start.seq <= message.seq
					? start.at
					: message.at,
			source: 'journal' as const,
		}
	}
}

/** Only a durable completion for this exact, unchanged Pal reply can hide it. */
function cancelledPalReplies(records: readonly SessionRecord[]): ReadonlyMap<string, string> {
	const messages = new Map<string, { turnId: string; seq: number; ambiguous: boolean }>()
	const completions = new Map<
		string,
		{ turnId: string; seq: number; stopReason: string; content?: string }
	>()
	const replacements = new Map<string, number>()
	for (const record of records) {
		if (record.type === 'message' && record.role === 'assistant') {
			const previous = messages.get(record.messageId)
			messages.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_completed') {
			completions.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				stopReason: record.stopReason,
				...(record.content === undefined ? {} : { content: record.content }),
			})
		} else if (record.type === 'message_replaced') {
			replacements.set(record.targetMessageId, record.seq)
		}
	}
	const cancelled = new Map<string, string>()
	for (const [id, completion] of completions) {
		const message = messages.get(id)
		if (
			completion.stopReason === 'cancelled' &&
			typeof completion.content === 'string' &&
			message &&
			!message.ambiguous &&
			message.turnId === completion.turnId &&
			message.seq < completion.seq &&
			(replacements.get(id) ?? 0) < completion.seq
		)
			cancelled.set(id, completion.content)
	}
	return cancelled
}

interface CancelledReply {
	messageId: string
	turnId: string
	startSeq: number
	seq: number
	content: string
	phase?: 'commentary' | 'final_answer'
	textParts?: AssistantTextPart[]
	/** The sources a whole reply carried, when its `message` was never recorded. */
	citations?: Citation[]
	time?: { at: number; source: 'journal' }
	/** The connection cut it, rather than the person stopping it. */
	cutOff?: true
	/** Its turn went on to write again, as after a message read during the reply. */
	wentOn?: true
}

/**
 * Ordinary conversations: the partial answer of a stopped or cut turn lives only on its
 * `message_completed` record (the SDK commits no `message` for it). Same guards as
 * `cancelledPalReplies`: one start in the same turn before the completion, no committed
 * message, no later replacement. A cut one completed as refused and its turn then paused,
 * or failed, saying what sending again would repeat. A whole reply is in the same place when
 * its turn was closed or its process ended before the `message` record: it was shown, so it
 * stands unless the turn completed. `turnOf`/`seqOf` locate committed rows by turn and seq.
 */
function unfinishedAssistantReplies(records: readonly SessionRecord[]) {
	const committed = new Map<string, { turnId: string; seq: number; ambiguous: boolean }>()
	const starts = new Map<string, { turnId: string; seq: number; ts: string; ambiguous: boolean }>()
	const completions = new Map<
		string,
		{
			turnId: string
			seq: number
			stopReason: string
			content?: string
			phase?: 'commentary' | 'final_answer'
			textParts?: AssistantTextPart[]
			citations?: readonly Citation[]
			ambiguous: boolean
		}
	>()
	const replacements = new Map<string, number>()
	const promptTurns = new Map<string, string>()
	/** The latest reply each turn began. */
	const lastStart = new Map<string, number>()
	// Per turn, the reply that just completed as refused; and those its turn showed were cut.
	const refused = new Map<string, string>()
	const cut = new Set<string>()
	const completedTurns = new Set<string>()
	for (const record of records) {
		if (record.type === 'turn_completed' && record.settlement.status === 'completed')
			completedTurns.add(record.turnId)
		if (record.type === 'turn_paused' || record.type === 'turn_failed') {
			const id = refused.get(record.turnId)
			if (id && record.providerError?.replayRisk) cut.add(id)
		} else if (record.type === 'message') {
			const previous = committed.get(record.messageId)
			committed.set(record.messageId, {
				turnId: previous?.turnId ?? record.turnId,
				seq: previous?.seq ?? record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
			if (record.turnId && record.content.role === 'user' && record.content.duringReply)
				lastStart.set(record.turnId, record.seq)
		} else if (record.type === 'turn_started') {
			promptTurns.set(record.userMessageId, record.turnId)
		} else if (record.type === 'message_started') {
			lastStart.set(record.turnId, record.seq)
			refused.delete(record.turnId)
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: previous?.turnId ?? record.turnId,
				seq: previous?.seq ?? record.seq,
				ts: previous?.ts ?? record.ts,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_completed') {
			if (record.stopReason === 'refusal') refused.set(record.turnId, record.messageId)
			const previous = completions.get(record.messageId)
			const phase = record.textParts?.at(-1)?.phase
			const textParts = storedTextParts({
				content: record.content ?? null,
				...(record.textParts ? { textParts: record.textParts } : {}),
			})
			completions.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				stopReason: record.stopReason,
				...(record.content === undefined ? {} : { content: record.content }),
				...(phase === 'commentary' || phase === 'final_answer' ? { phase } : {}),
				...(textParts ? { textParts } : {}),
				...(record.citations ? { citations: record.citations } : {}),
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_replaced') {
			replacements.set(record.targetMessageId, record.seq)
		}
	}
	const replies: CancelledReply[] = []
	for (const [id, completion] of completions) {
		const start = starts.get(id)
		// Shown, and its turn ended (or never did) before the message was recorded. A refused
		// one is not kept: its words were declined, or the request was sent again.
		const unrecorded = completion.stopReason !== 'refusal' && !completedTurns.has(completion.turnId)
		if (
			(completion.stopReason !== 'cancelled' && !cut.has(id) && !unrecorded) ||
			completion.ambiguous ||
			typeof completion.content !== 'string' ||
			!completion.content.trim() ||
			!historyId(id) ||
			committed.has(id) ||
			!start ||
			start.ambiguous ||
			start.turnId !== completion.turnId ||
			start.seq >= completion.seq ||
			(replacements.get(id) ?? 0) > completion.seq
		)
			continue
		const at = Date.parse(start.ts)
		const citations = historyCitations({
			role: 'assistant',
			content: completion.content,
			...(completion.citations ? { citations: [...completion.citations] } : {}),
		})
		replies.push({
			messageId: id,
			turnId: completion.turnId,
			startSeq: start.seq,
			seq: completion.seq,
			content: completion.content,
			...(completion.phase ? { phase: completion.phase } : {}),
			...(completion.textParts ? { textParts: completion.textParts } : {}),
			...(citations ? { citations } : {}),
			...(Number.isFinite(at) && at >= 0 ? { time: { at, source: 'journal' as const } } : {}),
			...(cut.has(id) ? { cutOff: true as const } : {}),
			...((lastStart.get(completion.turnId) ?? 0) > completion.seq
				? { wentOn: true as const }
				: {}),
		})
	}
	replies.sort((a, b) => a.seq - b.seq)
	const turnOf = (messageId: string | undefined) => {
		if (!messageId) return undefined
		const message = committed.get(messageId)
		return message && !message.ambiguous ? message.turnId : promptTurns.get(messageId)
	}
	const seqOf = (messageId: string | undefined) =>
		messageId ? committed.get(messageId)?.seq : undefined
	return { replies, turnOf, seqOf }
}

/**
 * The public text items of a saved reply that had several, when the stored text is the answer
 * selected from them: a reader then shows what was said as it was said, not the selection alone.
 */
function storedTextParts(message: {
	content: string | null
	textParts?: readonly AssistantTextPart[]
}): AssistantTextPart[] | undefined {
	const parts = message.textParts
	if (!parts || parts.length < 2 || selectAssistantText(parts) !== message.content) return undefined
	return parts.map(({ id, text, phase }) => ({ id, text, ...(phase ? { phase } : {}) }))
}

// Additive display-only history wire. Keep this closed shape aligned with Desktop
// shared/history-work.ts; it carries no execution, permission or recovery authority.
interface HistoryTurnView {
	turnId: string
	userMessageId: string
	repeated?: true
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'paused' | 'interrupted'
	reason?: string
	error?: string
	/** Why the provider stopped the turn, as the live event carried it. */
	failure?: AcpTurnFailure
	durationMs?: number
	startedAt?: number
	endedAt?: number
	/** The model thought before it answered: the text is not kept, but its work line is. */
	thought?: true
	/** What the turn changed and what checked it, from the kernel's record of it. */
	outcome?: SavedTurnOutcome | undefined
	/** Each time a model declined in this turn and what was done then, in order. */
	refusals?: { outcome: string; model: string; fallbackModel?: string }[]
	/** What the turn's first request was asked with. */
	model?: string
	effort?: string
}
interface HistoryToolView {
	/** The whole content a write asked to put in its file. */
	written?: string
	/** Where the sources of a provider's own web search are. */
	sources?: HostedSearchSource[]
	/** How a background command's job ended, when that was written down. */
	jobEnd?: JobEnd
	outputClipped?: true
	turnId: string
	toolUseId: string
	name: string
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'skipped'
	presentation?: ToolCallView
	facts?: ToolFacts
	/** What a command call was asked with: its line and what the model said it is for. */
	callFacts?: ToolFacts
	/** Stop ended the call while it ran. */
	stopped?: true
	/** What a failed search or skill load said, which is what its row opens to. */
	failureText?: string
	/** What a connected server's tool, or a tool that does not exist, was asked, with secrets hidden. */
	input?: Readonly<Record<string, unknown>>
	/** What a question call asked, when it left no record of the answers. */
	asked?: { question: string; header?: string }[]
	attachments?: Extract<SessionRecord, { type: 'tool_completed' }>['attachments']
	durationMs?: number
	detailUnavailable?: true
	hosted?: true
	startedAt?: number
	endedAt?: number
}
const OPENS_TO_ITS_FAILURE: ReadonlySet<string> = new Set(['grep', 'glob', 'skill'])
const historyReasons = new Set([
	'end_turn',
	'stop_condition',
	'cancelled',
	'token_budget',
	'cost_limit',
	'cost_unmeasurable',
	'timeout',
	'max_iterations',
	'plan_rejected',
	'step_refused',
	'structured_output_failed',
	'output_limit',
	'refused',
	'answer_rejected',
	'input_guardrail',
	'output_guardrail',
])
const historyCount = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const recordedAt = (record: SessionRecord): number | undefined => {
	const at = Date.parse(record.ts)
	return Number.isFinite(at) && at >= 0 ? at : undefined
}
const historyId = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	Buffer.byteLength(value) <= 512 &&
	[...value].every((char) => char.charCodeAt(0) >= 32)

/**
 * The calls that hold what the person answered or approved. They stay in the history however much
 * work came after them, so the record can be read again.
 */
const DECISION_TOOLS: ReadonlySet<string> = new Set(['ask_user_question', 'exit_plan_mode'])
/**
 * Calls that left something with the person that may still wait: a question beside the work, a
 * suggested task, a suggestion taken back. Older ones are kept as decisions are.
 */
const LEFT_WAITING_TOOLS: ReadonlySet<string> = new Set([
	'ask_user_question_async',
	'suggest_task',
	'dismiss_task',
])
const keptWhenOld = (name: string): boolean =>
	DECISION_TOOLS.has(name) || LEFT_WAITING_TOOLS.has(name)
const MAX_OLDER_DECISIONS = 50

/** What a question call asked, from its input in either of the shapes the tool accepts. */
function askedQuestions(input: unknown): { question: string; header?: string }[] | undefined {
	if (!input || typeof input !== 'object') return undefined
	const list = (input as { questions?: unknown }).questions
	const asked = (Array.isArray(list) ? list : [input]).slice(0, 8).flatMap((entry) => {
		const item = entry as { question?: unknown; header?: unknown } | null
		if (typeof item?.question !== 'string' || !item.question.trim()) return []
		return [
			{
				question: item.question.slice(0, 2000),
				...(typeof item.header === 'string' ? { header: item.header.slice(0, 120) } : {}),
			},
		]
	})
	return asked.length ? asked : undefined
}

interface HostedHistoryActivity {
	id: string
	status: 'running' | 'completed' | 'failed'
	query?: string
	url?: string
	results?: number
	sources?: HostedSearchSource[]
}

function hostedHistoryActivity(value: unknown): HostedHistoryActivity | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const data = value as Record<string, unknown>
	if (
		data.name !== 'web_search' ||
		!historyId(data.id) ||
		typeof data.status !== 'string' ||
		!['running', 'completed', 'failed'].includes(data.status) ||
		(data.query !== undefined &&
			(typeof data.query !== 'string' || Buffer.byteLength(data.query) > 4096)) ||
		(data.url !== undefined &&
			(typeof data.url !== 'string' || Buffer.byteLength(data.url) > 4096)) ||
		(data.results !== undefined && !historyCount(data.results))
	)
		return undefined
	const sources = admitSearchSources(data.sources)
	return {
		id: data.id,
		status: data.status as HostedHistoryActivity['status'],
		...(sources ? { sources } : {}),
		...(typeof data.query === 'string' ? { query: data.query } : {}),
		...(typeof data.url === 'string' ? { url: data.url } : {}),
		...(typeof data.results === 'number' ? { results: data.results } : {}),
	}
}

function hostedHistoryView(activity: HostedHistoryActivity): ToolCallView {
	const page = Boolean(activity.url && !activity.query)
	const title = page ? 'Web fetch' : 'Web search'
	const target = (page ? activity.url : activity.query)?.replace(/\s+/g, ' ').trim()
	return {
		kind: 'generic',
		label: `${title}${target ? `: ${target.slice(0, 200)}` : ''}${
			activity.status === 'failed'
				? ' failed'
				: !page && activity.results !== undefined
					? ` · ${activity.results} ${activity.results === 1 ? 'source' : 'sources'}`
					: ''
		}`,
		presentation: 'activity',
	}
}

/** A shell call's line and description, which the live row was headed with. */
function commandCallFacts(name: string, input: unknown): ToolFacts | undefined {
	if (name !== 'bash' && name !== 'powershell') return undefined
	if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
	const { command, description } = input as { command?: unknown; description?: unknown }
	// A longer line cannot be kept whole, and half a command must not be offered for copying.
	if (typeof command !== 'string' || command.length > 2000) return undefined
	const said = typeof description === 'string' ? description.replace(/\s+/gu, ' ').trim() : ''
	const facts = admitToolFacts({
		kind: 'command',
		command,
		...(said ? { description: said.slice(0, 500) } : {}),
	})
	return facts?.kind === 'command' && name === 'powershell'
		? { ...facts, shell: 'powershell' as const }
		: facts
}

// UTF-16 units: the kernel cuts at 4,000 code points, which can be twice that.
const DECLINED_NOTE_MAX = 4_000
/** A person's No is a closed object holding at most their note. */
function declinedShape(value: unknown): boolean {
	if (value === undefined) return true
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const note = (value as Record<string, unknown>).note
	return note === undefined || (typeof note === 'string' && note.length <= DECLINED_NOTE_MAX * 2)
}
function declinedCopy(value: unknown): { note?: string } {
	const note = (value as { note?: unknown }).note
	return typeof note === 'string' && note ? { note } : {}
}

/** A recorded public view is distinct from raw arguments and selected tool output. */
function historyPresentation(value: unknown): ToolCallView | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const data = value as Record<string, unknown>
	const optional = (key: string) => data[key] === undefined || typeof data[key] === 'string'
	let view: ToolCallView
	if (
		data.kind === 'generic' &&
		typeof data.label === 'string' &&
		(data.presentation === undefined || data.presentation === 'activity') &&
		(data.activity === undefined || data.activity === 'exploration') &&
		(data.visibility === undefined || data.visibility === 'hidden') &&
		(data.outcome === undefined || data.outcome === 'cancelled') &&
		declinedShape(data.declined)
	) {
		view = {
			kind: 'generic',
			label: data.label,
			...(data.presentation === 'activity' ? { presentation: 'activity' } : {}),
			...(data.activity === 'exploration' ? { activity: 'exploration' } : {}),
			...(data.visibility === 'hidden' ? { visibility: 'hidden' } : {}),
			...(data.outcome === 'cancelled' ? { outcome: 'cancelled' } : {}),
			...(data.declined === undefined ? {} : { declined: declinedCopy(data.declined) }),
		}
	} else if (
		data.kind === 'diff' &&
		typeof data.before === 'string' &&
		typeof data.after === 'string' &&
		optional('path') &&
		optional('label')
	) {
		view = {
			kind: 'diff',
			before: data.before,
			after: data.after,
			...(typeof data.path === 'string' ? { path: data.path } : {}),
			...(typeof data.label === 'string' ? { label: data.label } : {}),
		}
	} else if (data.kind === 'terminal' && typeof data.output === 'string' && optional('command')) {
		view = {
			kind: 'terminal',
			output: data.output,
			...(typeof data.command === 'string' ? { command: data.command } : {}),
		}
	} else return undefined
	return Buffer.byteLength(JSON.stringify(view)) <= 32 * 1024 ? view : undefined
}

/** The model a thread's own log says its first turn ran on. */
function threadModelOf(records: readonly SessionRecord[]): string | undefined {
	for (const record of records) {
		if (record.type !== 'turn_started') continue
		const model = (record.config as { model?: unknown } | undefined)?.model
		return typeof model === 'string' && model.trim() ? model.trim().slice(0, 200) : undefined
	}
	return undefined
}

/** The totals a finished thread shows, read from its own log: steps taken and time spent working. */
/** The settings list as this host answers it, with what an open conversation takes up saying so. */
function hostSettings(): ReturnType<typeof readSettings> {
	const snapshot = readSettings()
	return {
		...snapshot,
		descriptors: snapshot.descriptors.map(asTheDesktopReads),
	}
}

/**
 * The Denied apps list as the loader merges it: a project's own files add to it, and no row of the
 * snapshot shows those. Desktop keeps these applications out of a shared screen. Null where the
 * files cannot be read.
 */
function deniedComputerApps(): readonly string[] | null {
	try {
		return loadConfig().computerUse?.deniedApps ?? []
	} catch {
		return null
	}
}

export function threadStatsOf(records: readonly SessionRecord[], tokens: number) {
	const calls = new Set<string>()
	let durationMs = 0
	for (const record of records) {
		if (record.type === 'tool_completed') calls.add(`${record.turnId}:${record.toolUseId}`)
		else if (record.type === 'turn_completed' || record.type === 'turn_failed')
			durationMs += Math.max(0, record.settlement.durationMs ?? 0)
	}
	return { toolCalls: calls.size, tokens, durationMs }
}

/** One history answer's bounds; the rows before it are asked for with `before`. */
const HISTORY_PAGE_ROWS = 200
const HISTORY_PAGE_CHARS = 200_000
const HISTORY_ROW_CHARS = 32_000
/** The most `namzu/conversations/message` sends of one message. */
const HISTORY_MESSAGE_CHARS = 1_000_000

/** One row as a page sends it, with what it costs of the page. */
function historyRow(
	message: {
		displayId?: string
		userOrdinal?: number
		messageId?: string
		hidden?: true
		starts?: true
		shortened?: true
		role: 'user' | 'assistant'
		content: string | null
		phase?: 'commentary' | 'final_answer'
		textParts?: AssistantTextPart[]
		time?: { at: number; source: 'journal' }
		stopReason?: 'cancelled'
		cutOff?: true
		attachmentRefs?: ReturnType<typeof historyAttachmentRefs>
		citations?: Citation[]
		command?: true
		pasted?: { start: number; end: number }[]
		notice?: MessageNotice
	},
	whole = false,
) {
	const content = typeof message.content === 'string' ? message.content : '[Media message]'
	const value = whole ? content : content.slice(0, HISTORY_ROW_CHARS)
	// The parts hold more than the selected answer and are sent only whole.
	const partsLength = message.textParts?.reduce((sum, part) => sum + part.text.length, 0) ?? 0
	const textParts = partsLength <= HISTORY_ROW_CHARS ? message.textParts : undefined
	const clipped = value.length < content.length || (message.textParts && !textParts)
	const messageId = message.messageId ?? message.displayId
	return {
		messageId: message.messageId,
		starts: message.starts,
		size: textParts ? partsLength : value.length,
		wire: {
			...(historyId(messageId) ? { messageId } : {}),
			role: message.role,
			text: value,
			...(clipped ? { clipped: true as const } : {}),
			...(whole ? { whole: true as const } : {}),
			...(message.shortened ? { shortened: true as const } : {}),
			...(message.hidden ? { hidden: true as const } : {}),
			...(message.userOrdinal !== undefined ? { userOrdinal: message.userOrdinal } : {}),
			...(message.phase ? { phase: message.phase } : {}),
			...(textParts ? { textParts } : {}),
			...(message.time ? { time: message.time } : {}),
			...(message.stopReason ? { stopReason: message.stopReason } : {}),
			...(message.cutOff ? { cutOff: true as const } : {}),
			...(message.attachmentRefs ? { attachmentRefs: message.attachmentRefs } : {}),
			...(message.citations ? { citations: message.citations } : {}),
			...(message.command ? { command: true as const } : {}),
			...(message.pasted ? { pasted: message.pasted } : {}),
			...(message.notice ? { notice: message.notice } : {}),
		},
	}
}

/**
 * Where the stored records say the conversation was shortened, each placed by how many of `rows`
 * stand before it. A fork's copied history and a rewrite that measured nothing are not shortenings.
 * For one page of a longer list, `page` gives the whole list and where the page starts.
 */
function historyShortenings(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string }[],
	page?: { all: readonly { messageId?: string }[]; start: number },
) {
	const passes = records.flatMap((record) =>
		record.type === 'compaction' && record.strategy !== 'fork' && record.tokensBefore > 0
			? [record]
			: [],
	)
	if (passes.length === 0) return []
	const orders = new Map<string, number>()
	for (const record of records)
		if (
			(record.type === 'message' || record.type === 'message_started') &&
			!orders.has(record.messageId)
		)
			orders.set(record.messageId, record.seq)
	const all = page?.all ?? rows
	const start = page?.start ?? 0
	const last = start + rows.length >= all.length
	const placed = passes.flatMap((record) => {
		const next = all.findIndex((row) => (orders.get(row.messageId ?? '') ?? 0) > record.seq)
		const index = (next < 0 ? all.length : next) - start
		if (index < 0 || index > rows.length || (index === rows.length && !last)) return []
		return [
			{
				index,
				order: record.seq,
				tokensBefore: record.tokensBefore,
				tokensAfter: record.tokensAfter,
			},
		]
	})
	// Several before everything that is shown say one thing: the newest stands for them.
	return placed.filter((item, at) => item.index > 0 || placed[at + 1]?.index !== 0).slice(-20)
}

/**
 * The rewinds the conversation stands on, each placed by how many of `rows` stand before it, the
 * way a shortening is: before the first row written after the last message the rewind kept.
 */
function historyRewinds(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string }[],
	page: { all: readonly { messageId?: string; role?: string }[]; start: number },
) {
	const marks = readRewindMarks(records)
	if (marks.length === 0) return []
	const orders = new Map<string, number>()
	for (const record of records)
		if (
			(record.type === 'message' || record.type === 'message_started') &&
			!orders.has(record.messageId)
		)
			orders.set(record.messageId, record.seq)
	const { all, start } = page
	const last = start + rows.length >= all.length
	return marks
		.flatMap((mark) => {
			const after = mark.afterMessageId === undefined ? undefined : orders.get(mark.afterMessageId)
			// Before the first row written since what the rewind took out: a shortening may have
			// left the model fewer messages than the person reads. A cut with no record to go by,
			// inside a copy, is counted instead.
			let users = 0
			const next = all.findIndex((row) => {
				const order = orders.get(row.messageId ?? '') ?? 0
				if (mark.cutSeq !== undefined) return order >= mark.cutSeq
				return after === undefined
					? row.role === 'user' && users++ === mark.userMessagesBefore
					: order > after
			})
			const index = (next < 0 ? all.length : next) - start
			if (index < 0 || index > rows.length || (index === rows.length && !last)) return []
			return [
				{
					index,
					rewindId: mark.rewindId,
					restoresSeq: mark.restoresSeq,
					undone: mark.undone,
					at: Date.parse(mark.at),
				},
			]
		})
		.slice(-100)
}

/** The rewinds part of a page's work, left out where there is none. */
function rewindWork(...args: Parameters<typeof historyRewinds>) {
	const rewinds = historyRewinds(...args)
	return rewinds.length ? { rewinds } : {}
}

function historyWork(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string; role: 'user' | 'assistant' }[],
	page?: {
		all: readonly { messageId?: string; role?: string; hidden?: true }[]
		start: number
	},
	/** The rows hold every message, shortenings included, so nothing they took is missing. */
	whole = false,
	/** How this conversation's background jobs ended, by job. */
	jobEnds?: ReadonlyMap<string, JobEnd>,
) {
	const retainedIds = new Set(rows.flatMap((row) => (row.messageId ? [row.messageId] : [])))
	const owners = new Map<
		string,
		{ turnId: string; role: string; order: number; ambiguous: boolean }
	>()
	const starts = new Map<string, { turnId: string; order: number; ambiguous: boolean }>()
	const turns = new Map<string, HistoryTurnView>()
	const ambiguousTurns = new Set<string>()
	for (const record of records) {
		if (record.type === 'turn_started') {
			const origin =
				record.origin?.protocol === 'desktop' ? record.origin.externalTurnId : undefined
			const repeated = origin?.startsWith('retry:') ? origin.slice('retry:'.length) : undefined
			const userMessageId = repeated ?? record.userMessageId
			if (!retainedIds.has(userMessageId)) continue
			if (turns.has(record.turnId)) ambiguousTurns.add(record.turnId)
			turns.set(record.turnId, {
				turnId: record.turnId,
				userMessageId,
				...(repeated ? { repeated: true } : {}),
				order: record.seq,
				status: 'interrupted',
				reason: 'interrupted',
				...(recordedAt(record) === undefined ? {} : { startedAt: recordedAt(record) }),
			})
		} else if (record.type === 'message_started' && retainedIds.has(record.messageId)) {
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: record.turnId,
				order: previous?.order ?? record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message' && retainedIds.has(record.messageId)) {
			const previous = owners.get(record.messageId)
			const start = starts.get(record.messageId)
			owners.set(record.messageId, {
				turnId: record.turnId,
				role: record.role,
				order:
					previous?.order ??
					(start && !start.ambiguous && start.turnId === record.turnId ? start.order : record.seq),
				ambiguous: Boolean(
					previous &&
						(previous.ambiguous ||
							previous.turnId !== record.turnId ||
							previous.role !== record.role),
				),
			})
		} else if ('turnId' in record && typeof record.turnId === 'string') {
			const turn = turns.get(record.turnId)
			if (!turn) continue
			if (record.type === 'turn_outcome_recorded') {
				// A body that does not read leaves the turn with no outcome, never a guess.
				turn.outcome = savedTurnOutcome(record.outcome)
			} else if (record.type === 'model_refusal') {
				turn.refusals = [
					...(turn.refusals ?? []).slice(-7),
					{
						outcome: record.outcome,
						model: record.model,
						...(record.fallbackModel === undefined ? {} : { fallbackModel: record.fallbackModel }),
					},
				]
			} else if (record.type === 'request_envelope') {
				const choice = firstRequestChoice(record)
				if (choice) Object.assign(turn, choice)
			} else if (record.type === 'reasoning_completed') {
				if (record.text?.trim()) turn.thought = true
			} else if (record.type === 'turn_paused') {
				turn.status = 'paused'
				turn.reason = 'paused'
				turn.failure = toAcpTurnFailure(record)
				const words = (
					record.failure?.message || (record.providerError ? record.reason : undefined)
				)
					?.trim()
					.slice(0, 3900)
				turn.error = words && pausedWords(words, record.providerError?.replayRisk)
			} else if (record.type === 'turn_resuming') {
				turn.status = 'interrupted'
				turn.reason = 'interrupted'
				turn.failure = undefined
				// A new attempt: a refusal in the one before says nothing about who answers this one.
				turn.refusals = undefined
			} else if (record.type === 'turn_failed') {
				// Only a turn that paused can be left behind by choice. One closed before it paused or
				// ended lost the process that ran it.
				const lost =
					turn.status === 'interrupted' &&
					(record.failure?.code === 'abandoned' || record.failure?.code === 'interrupted')
				turn.status = lost ? 'interrupted' : 'failed'
				if (lost) {
					turn.reason = 'interrupted'
				} else if (record.failure?.code === 'abandoned') {
					turn.reason = 'abandoned'
				} else {
					turn.reason = 'error'
					turn.error = (record.error?.trim() || record.failure?.message?.trim())?.slice(0, 4000)
					turn.failure = toAcpTurnFailure(record)
				}
				turn.durationMs = record.settlement.durationMs
				turn.endedAt = recordedAt(record)
			} else if (record.type === 'turn_completed') {
				turn.error = undefined
				turn.failure = undefined
				turn.status = record.settlement.status === 'cancelled' ? 'cancelled' : 'completed'
				turn.reason =
					record.settlement.status === 'cancelled'
						? 'cancelled'
						: record.stopReason && historyReasons.has(record.stopReason)
							? record.stopReason
							: undefined
				turn.durationMs = record.settlement.durationMs
				turn.endedAt = recordedAt(record)
			}
		}
	}
	const anchors = rows.flatMap((row, index) => {
		const owner = row.messageId && owners.get(row.messageId)
		return owner &&
			!owner.ambiguous &&
			owner.role === row.role &&
			historyId(row.messageId) &&
			historyId(owner.turnId)
			? [
					{
						index,
						messageId: row.messageId,
						turnId: owner.turnId,
						order: owner.order,
					},
				]
			: []
	})
	const selectedTurns = [...turns.values()]
		.filter((turn) => {
			const prompt = anchors.find(
				(anchor) => anchor.messageId === turn.userMessageId && rows[anchor.index]?.role === 'user',
			)
			const own = anchors.filter((anchor) => anchor.turnId === turn.turnId)
			// Compaction can retain/reorder old bodies. Ambiguous order supplies no work anchor.
			return (
				!ambiguousTurns.has(turn.turnId) &&
				prompt &&
				(turn.repeated
					? prompt.turnId !== turn.turnId &&
						prompt.order < turn.order &&
						own[0] &&
						prompt.index < own[0].index
					: prompt.turnId === turn.turnId && own[0] === prompt) &&
				own.every(
					(anchor, index) =>
						anchor.order > turn.order &&
						(index === 0 || anchor.order > (own[index - 1]?.order ?? Number.POSITIVE_INFINITY)),
				) &&
				own.every((anchor, index) => {
					const previous = own[index - 1]
					return (
						!previous ||
						rows.every(
							(row, rowIndex) =>
								rowIndex <= previous.index ||
								rowIndex >= anchor.index ||
								row.role !== 'user' ||
								anchors.some((other) => other.index === rowIndex && other.turnId === turn.turnId),
						)
					)
				}) &&
				own.every(
					(anchor, index) =>
						index === 0 ||
						!anchors.some(
							(other) =>
								other.index > (own[index - 1]?.index ?? Number.POSITIVE_INFINITY) &&
								other.index < anchor.index &&
								other.turnId !== turn.turnId,
						),
				)
			)
		})
		.slice(-200)
	const accepted = new Set(selectedTurns.map((turn) => turn.turnId))
	let partial = false
	// Select only a bounded set of latest identities before collecting their boundaries.
	const wanted = new Set<string>()
	const hostedWanted = new Set<string>()
	const olderDecisions = new Set<string>()
	// A shortening can take a turn's own message away while the log still holds what the person
	// decided in it. That receipt is kept by itself and sent beside the line for the shortening.
	const removedDecisions = new Set<string>()
	const shortenedTo = records.reduce(
		(last, record) =>
			!whole &&
			record.type === 'compaction' &&
			record.strategy !== 'fork' &&
			record.strategy !== EDIT_COMPACTION_STRATEGY
				? Math.max(last, record.replacesSeqRange[1])
				: last,
		0,
	)
	const withdrawn = withdrawnTurns(records)
	let full = false
	for (let index = records.length - 1; index >= 0; index--) {
		const record = records[index]
		if (!record) continue
		if (
			record.type === 'tool_completed' &&
			record.seq <= shortenedTo &&
			removedDecisions.size < MAX_OLDER_DECISIONS &&
			DECISION_TOOLS.has(record.toolName) &&
			(record.facts?.kind === 'questions' || record.facts?.kind === 'plan') &&
			historyId(record.toolUseId) &&
			!turns.has(record.turnId) &&
			!withdrawn.has(record.turnId)
		)
			removedDecisions.add(JSON.stringify([record.turnId, record.toolUseId]))
		if (typeof record.turnId !== 'string' || !accepted.has(record.turnId)) continue
		let key: string
		let selected: Set<string>
		if (record.type === 'tool_executing' || record.type === 'tool_completed') {
			if (!historyId(record.toolUseId)) {
				partial = true
				continue
			}
			key = JSON.stringify([record.turnId, record.toolUseId])
			selected = wanted
		} else if (record.type === 'hosted_tool') {
			const hosted = hostedHistoryActivity(record.tool)
			if (!hosted || !historyCount(record.iteration)) {
				partial = true
				continue
			}
			key = JSON.stringify([record.turnId, record.iteration, hosted.id])
			selected = hostedWanted
		} else continue
		if (selected.has(key) || olderDecisions.has(key)) continue
		if (!full && wanted.size + hostedWanted.size >= 100) {
			partial = true
			full = true
		}
		if (!full) selected.add(key)
		else if (
			record.type !== 'hosted_tool' &&
			olderDecisions.size < MAX_OLDER_DECISIONS &&
			keptWhenOld(record.toolName)
		)
			olderDecisions.add(key)
	}
	const calls = new Map<
		string,
		{
			firstOrder: number
			startedAt?: number
			name: string
			ambiguous: boolean
			input?: unknown
			latest: Extract<SessionRecord, { type: 'tool_executing' | 'tool_completed' }>
		}
	>()
	for (const record of records) {
		if (record.type !== 'tool_executing' && record.type !== 'tool_completed') continue
		const key = JSON.stringify([record.turnId, record.toolUseId])
		if (!wanted.has(key) && !olderDecisions.has(key) && !removedDecisions.has(key)) continue
		const previous = calls.get(key)
		calls.set(key, {
			firstOrder: previous?.firstOrder ?? record.seq,
			startedAt:
				previous?.startedAt ?? (record.type === 'tool_executing' ? recordedAt(record) : undefined),
			name: record.toolName,
			ambiguous: Boolean(previous && (previous.ambiguous || previous.name !== record.toolName)),
			input: record.type === 'tool_executing' ? record.input : previous?.input,
			latest: record,
		})
	}
	const childSpawns = new Map<string, Extract<SessionRecord, { type: 'child_session_spawned' }>>()
	const childEnds = new Map<string, Extract<SessionRecord, { type: 'child_session_ended' }>>()
	// The calls a Stop ended while they ran: the model's copy of their result says so.
	const stopped = new Set<string>()
	for (const record of records) {
		if (record.type === 'child_session_spawned')
			childSpawns.set(`${record.turnId}:${record.toolCallId}`, record)
		else if (record.type === 'child_session_ended') childEnds.set(record.childSessionId, record)
		else if (
			record.type === 'message' &&
			record.content.role === 'tool' &&
			record.content.outcome === 'interrupted'
		)
			stopped.add(JSON.stringify([record.turnId, record.content.toolCallId]))
	}
	// A replaced last message shortens nothing: the work of the turns before it stays shown.
	const compacted = whole
		? []
		: records.filter(
				(record): record is Extract<SessionRecord, { type: 'compaction' }> =>
					record.type === 'compaction' && record.strategy !== EDIT_COMPACTION_STRATEGY,
			)
	let presentationBytes = 0
	// What a connected server's tools were asked, given room after every row has its own.
	const inputs: { view: HistoryToolView; input: Readonly<Record<string, unknown>> }[] = []
	// And what writes asked to put in their files, after those.
	const writes: { view: HistoryToolView; written: string }[] = []
	const tools: HistoryToolView[] = []
	const decisions: HistoryToolView[] = []
	const receipts: HistoryToolView[] = []
	for (const [key, call] of [...calls].sort(([, a], [, b]) => a.firstOrder - b.firstOrder)) {
		const latest = call.latest
		const turn = turns.get(latest.turnId)
		const removed = removedDecisions.has(key)
		if (
			call.ambiguous ||
			!historyId(call.name) ||
			(!removed &&
				(!turn ||
					call.firstOrder <= turn.order ||
					// A decision whose turn is still shown is kept through a shortening.
					(!keptWhenOld(call.name) &&
						compacted.some((record) => call.firstOrder <= record.replacesSeqRange[1]))))
		) {
			partial = true
			continue
		}
		let status: HistoryToolView['status'] = 'interrupted'
		let presentation: ToolCallView | undefined
		// A call that finished without ever having a label saved (a tool with no readable field) is
		// still shown by its name: that is how the call was made, not a loss, so it does not mark the
		// snapshot partial, whether it succeeded or failed. Nor does a call the engine skipped, which
		// never has one. A failed call that carries facts and no label, or one that has no result at
		// all, with no label still does.
		let neverLabelled = false
		let facts: ToolFacts | undefined
		let durationMs: number | undefined
		let failureText: string | undefined
		// The person's No. The row says it in their words, never in the ones the model was told.
		let declined = false
		if (
			latest.type === 'tool_completed' &&
			typeof latest.isError === 'boolean' &&
			typeof latest.result === 'string'
		) {
			status = latest.skipped === true ? 'skipped' : latest.isError ? 'failed' : 'completed'
			// A truncated output blocks the result view only; the saved label never held output.
			if (latest.skipped !== undefined) neverLabelled = true
			else {
				const kept =
					latest.outputTruncated === true
						? latest.savedPresentation
						: (latest.presentation ?? latest.savedPresentation)
				presentation = historyPresentation(kept)
				declined = kept?.kind === 'generic' && kept.declined !== undefined
				neverLabelled =
					kept === undefined &&
					(status === 'completed' || (status === 'failed' && latest.facts === undefined))
			}
			if (presentation?.kind === 'generic' && presentation.outcome === 'cancelled') {
				if (latest.isError) status = 'cancelled'
				else presentation = undefined
			}
			// A declined call never ran: only a failed completion can carry the person's No.
			if (presentation?.kind === 'generic' && presentation.declined && !latest.isError)
				presentation = undefined
			if (presentation) {
				const size = Buffer.byteLength(JSON.stringify(presentation))
				if (presentationBytes + size > 128 * 1024) presentation = undefined
				else presentationBytes += size
			}
			if (historyCount(latest.durationMs)) durationMs = latest.durationMs
			// What the call did, as fields, so a restored row is headlined the way a
			// live one was. The streams' text is not kept.
			if (latest.skipped === undefined) facts = admitToolFacts(latest.facts)
			// A search or a skill load that failed without a reason of its own opens to what it said.
			// Declined or stopped, it did not fail: the text is what the model was told about that.
			if (
				status === 'failed' &&
				!declined &&
				!stopped.has(key) &&
				latest.facts === undefined &&
				latest.outputTruncated !== true &&
				OPENS_TO_ITS_FAILURE.has(call.name)
			) {
				const said = latest.result.slice(0, 4_000)
				const size = Buffer.byteLength(said)
				if (said.trim() && presentationBytes + size <= 128 * 1024) {
					failureText = said
					presentationBytes += size
				}
			}
		}
		if (
			(!facts || facts.kind === 'delegate') &&
			(call.name === 'Agent' || call.name === 'create_task')
		) {
			const child = childSpawns.get(`${latest.turnId}:${latest.toolUseId}`)
			if (child) {
				const status = childEnds.get(child.childSessionId)?.status
				facts = admitToolFacts({
					kind: 'delegate',
					childSessionId: child.childSessionId,
					description: facts?.description ?? child.description.slice(0, 240),
					childStatus: status === 'cancelled' ? 'canceled' : (status ?? facts?.childStatus),
					// An ending recorded since then is how it stands now.
					paused: status === undefined ? facts?.paused : undefined,
				})
			}
		}
		const input = toolInputForDisplay(call.name, call.input, {
			unknownTool: facts?.kind === 'failure' && facts.reason === 'unknown_tool',
		})
		const callFacts = status === 'skipped' ? undefined : commandCallFacts(call.name, call.input)
		// A refused command has its own words in the call: a record that kept no label for the
		// refusal has still lost nothing.
		const refusedCommand =
			callFacts !== undefined &&
			facts?.kind === 'failure' &&
			(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
		if (!presentation && !neverLabelled && !refusedCommand) partial = true
		const asked =
			call.name === 'ask_user_question' && facts?.kind !== 'questions'
				? askedQuestions(call.input)
				: undefined
		const jobEnd =
			facts?.kind === 'command' && facts.background && facts.jobId
				? jobEnds?.get(facts.jobId)
				: undefined
		const view: HistoryToolView = {
			...(jobEnd ? { jobEnd } : {}),
			turnId: latest.turnId,
			toolUseId: latest.toolUseId,
			name: call.name,
			order: call.firstOrder,
			status,
			...(presentation ? { presentation } : { detailUnavailable: true as const }),
			...(facts ? { facts } : {}),
			...(callFacts ? { callFacts } : {}),
			// A refused call, or one whose approval never came, did not run to be stopped.
			...(status === 'failed' &&
			stopped.has(key) &&
			!(
				facts?.kind === 'failure' &&
				(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
			)
				? { stopped: true as const }
				: {}),
			...(failureText ? { failureText } : {}),
			...(asked ? { asked } : {}),
			...(latest.type === 'tool_completed' && !latest.skipped && latest.toolName !== 'computer_use'
				? { attachments: admitToolImageReferences(latest.attachments) }
				: {}),
			...(latest.type === 'tool_completed' &&
			(latest.toolName === 'bash' || latest.toolName === 'powershell') &&
			latest.outputTruncated
				? { outputClipped: true as const }
				: {}),
			...(durationMs === undefined ? {} : { durationMs }),
			...(call.startedAt === undefined ? {} : { startedAt: call.startedAt }),
			...(latest.type !== 'tool_completed' || recordedAt(latest) === undefined
				? {}
				: { endedAt: recordedAt(latest) }),
		}
		;(removed ? receipts : olderDecisions.has(key) ? decisions : tools).push(view)
		if (input) inputs.push({ view, input })
		const written = status === 'completed' ? writtenContent(call.name, call.input) : undefined
		if (written !== undefined) writes.push({ view, written })
	}
	// The same room as the presentations, so the arguments never cost a row its result.
	for (const { view, input } of inputs) {
		const size = Buffer.byteLength(JSON.stringify(input))
		if (presentationBytes + size > 128 * 1024) continue
		presentationBytes += size
		view.input = input
	}
	// Room of their own: a whole file never costs a row what it shows. The latest writes come first,
	// so it is the oldest of a long conversation that go without.
	let writtenBytes = 0
	for (const { view, written } of writes.reverse()) {
		const size = Buffer.byteLength(written)
		if (writtenBytes + size > 256 * 1024) continue
		writtenBytes += size
		view.written = written
	}
	const hostedCalls = new Map<
		string,
		{
			turnId: string
			firstOrder: number
			toolUseId: string
			activity: HostedHistoryActivity
			startedAt?: number
			endedAt?: number
			ambiguous: boolean
		}
	>()
	for (const record of records) {
		if (record.type !== 'hosted_tool' || !accepted.has(record.turnId)) continue
		const hosted = hostedHistoryActivity(record.tool)
		if (!hosted || !historyCount(record.iteration)) continue
		const key = JSON.stringify([record.turnId, record.iteration, hosted.id])
		if (!hostedWanted.has(key)) continue
		const previous = hostedCalls.get(key)
		hostedCalls.set(key, {
			turnId: record.turnId,
			firstOrder: previous?.firstOrder ?? record.seq,
			toolUseId: `provider-hosted-web-search:${record.iteration}:${hosted.id}`,
			activity: {
				...hosted,
				...(hosted.query === undefined && previous?.activity.query
					? { query: previous.activity.query }
					: {}),
				...(hosted.url === undefined && previous?.activity.url
					? { url: previous.activity.url }
					: {}),
			},
			startedAt:
				previous?.startedAt ?? (hosted.status === 'running' ? recordedAt(record) : undefined),
			endedAt: hosted.status === 'running' ? previous?.endedAt : recordedAt(record),
			ambiguous: Boolean(
				previous &&
					(previous.ambiguous || (previous.endedAt !== undefined && hosted.status === 'running')),
			),
		})
	}
	for (const call of hostedCalls.values()) {
		const turn = turns.get(call.turnId)
		if (
			call.ambiguous ||
			!turn ||
			call.firstOrder <= turn.order ||
			compacted.some((record) => call.firstOrder <= record.replacesSeqRange[1]) ||
			tools.some((tool) => tool.turnId === call.turnId && tool.toolUseId === call.toolUseId)
		) {
			partial = true
			continue
		}
		const activity = call.activity
		const status = activity.status === 'running' ? 'interrupted' : activity.status
		tools.push({
			turnId: call.turnId,
			toolUseId: call.toolUseId,
			name: activity.url && !activity.query ? 'Web fetch' : 'Web search',
			order: call.firstOrder,
			status,
			hosted: true,
			// A search cut off mid-way still says what it was looking for.
			presentation: hostedHistoryView(activity),
			...(status === 'completed' && activity.sources ? { sources: activity.sources } : {}),
			...(call.startedAt === undefined ? {} : { startedAt: call.startedAt }),
			...(call.endedAt === undefined ? {} : { endedAt: call.endedAt }),
		})
	}
	tools.sort((a, b) => a.order - b.order)
	// Each receipt goes with the first shortening after it.
	let after = 0
	const shortenings = historyShortenings(records, rows, page).map((item) => {
		const own = receipts.filter((receipt) => receipt.order > after && receipt.order < item.order)
		after = item.order
		return own.length ? { ...item, decisions: own } : item
	})
	const before = page?.start ? choiceBefore(records, page.all.slice(0, page.start)) : undefined
	return {
		v: 1 as const,
		partial,
		...(before ? { choiceBefore: before } : {}),
		messages: anchors.filter((anchor) => accepted.has(anchor.turnId)),
		turns: selectedTurns,
		tools,
		// A field of its own: an application that predates it refuses a longer `tools` list.
		...(decisions.length ? { decisions } : {}),
		...(shortenings.length ? { shortenings } : {}),
	}
}

/** A run's id as the engine mints it: `w` and eight base-36 characters. */
function workflowRunId(params: Record<string, unknown>): string {
	const id = params.runId
	if (typeof id !== 'string' || !/^w[0-9a-z]{8}$/.test(id)) throw new Error('Invalid workflow run.')
	return id
}

/** Folders of saved chats read side by side for one request. */
const FOLDERS_AT_ONCE = 8

/** The effort and speed a live message was sent with; `null` is the default one. */
function liveSettings({ effort, speed }: Record<string, unknown>): LiveSettings {
	if (effort !== undefined && effort !== null && !REASONING_LEVELS.has(effort as ReasoningEffort))
		throw new Error('Invalid reasoning effort.')
	if (speed !== undefined && speed !== null && speed !== 'fast' && speed !== 'ultrafast')
		throw new Error('Invalid speed choice.')
	return {
		...(effort === undefined ? {} : { effort: effort as ReasoningEffort | null }),
		...(speed === undefined ? {} : { speed }),
	}
}

/** The pasted ranges of a live message, held to the same rule as a sent message's. */
function livePastedRanges(value: unknown, prompt: string) {
	if (value === undefined) return undefined
	if (!Array.isArray(value) || value.length > 64) throw new Error('Invalid pasted ranges.')
	let floor = 0
	const ranges = value.map((item) => {
		const range = item as { start?: unknown; end?: unknown } | null
		const start = range?.start
		const end = range?.end
		if (
			!Number.isInteger(start) ||
			!Number.isInteger(end) ||
			(start as number) < floor ||
			(end as number) <= (start as number) ||
			(end as number) > prompt.length
		)
			throw new Error('Invalid pasted ranges.')
		floor = end as number
		return { start: start as number, end: end as number }
	})
	return ranges.length ? ranges : undefined
}

const GOAL_ACTIONS = ['line', 'replace', 'edit', 'pause', 'resume', 'clear', 'halt'] as const

/** What a side chat is doing while its question is answered. The app's half is `SIDE_CHAT_ACTIVITY_NOTIFICATION`. */
export const SIDE_CHAT_ACTIVITY_NOTIFICATION = 'namzu/side-chat/activity'

export function createDesktopHostExtensions(
	runtime: CliAcpRuntime,
	directory: string,
	publishedSessionCwd?: (sessionId: string) => string | undefined,
	retrySession?: (
		sessionId: string,
		turnId: string,
		checkpointId: string,
		options?: AcpSessionPromptParams['options'],
	) => Promise<AcpSessionPromptResult>,
	projectGit: (cwd: string) => Promise<ProjectGitState | null> = createProjectGit(),
	projectChanges: ReturnType<typeof createProjectChanges> = createProjectChanges(),
	palInboxStart?: CliPalInboxStarter,
	limits?: Pick<LimitsFeed, 'refresh'>,
	commit: ProjectCommit = createProjectCommit({
		// A folder added to the project was given by the person, and is committed in like the
		// project's own once that is trusted.
		isTrusted: (folder) =>
			isTrusted(folder) ||
			(isTrusted(canonicalProjectPath(directory)) &&
				addedFolderOf(canonicalProjectPath(directory), folder) !== undefined),
		suggest: (request, signal, sessionId) =>
			sessionId
				? (runtime.suggestCommitMessage?.(sessionId, request, signal) ?? Promise.resolve(undefined))
				: Promise.resolve(undefined),
	}),
	/** Progress of a long step (a marketplace read, a plugin plan) goes to the app through this. */
	notify?: (method: string, params: Record<string, unknown>) => void,
	repeatFailedPrompt?: (
		id: string,
		options: AcpSessionPromptParams['options'],
	) => Promise<AcpSessionPromptResult>,
	/** Whether the connected app named a capability at `initialize`; absent means it named none. */
	clientOffers: (capability: string) => boolean = () => false,
	runHostPrompt?: ACPServer['runHostPrompt'],
) {
	const cwd = canonicalProjectPath(directory)
	const pal = () => palAtWorkspace(cwd)
	const push = createProjectPush({
		suggest: (request, signal, sessionId) =>
			sessionId
				? (runtime.suggestPullRequest?.(sessionId, request, signal) ?? Promise.resolve(undefined))
				: Promise.resolve(undefined),
	})
	const projectBlame = createProjectBlame()
	const mcpActions = createDesktopMcpActions(
		cwd,
		() => Boolean(pal()),
		(name, folder) => runtime.retryPluginMcpServer?.(cwd, name, folder),
		(name, spec, folder) => runtime.retryMcpServer?.(cwd, name, spec, folder),
		// Declared later, and only asked while a request is being answered.
		(sessionId) => workFolderOf(sessionId),
	)
	const scheduleView = createDesktopScheduleMethods({ pal: () => Boolean(pal()) })
	if (!pal()) void migrateLegacyScheduleTask(schedulePaths(namzuHomePath())).catch(() => {})
	const scheduleAsk = createDesktopScheduleAsk({ pal: () => Boolean(pal()) })
	const scheduleEdit = createDesktopScheduleEdit({
		pal: () => Boolean(pal()),
		config: () => loadConfig({ cwd }),
	})
	const scheduleActions = createDesktopScheduleActions({
		pal: () => Boolean(pal()),
		config: () => loadConfig({ cwd }),
		// A task made by hand uses what new conversations open on, not only the saved preferences file.
		defaultModel: async () => {
			const status = (await runtime.providerStatus()) as {
				selected?: { id?: unknown; model?: unknown } | null
			} | null
			const chosen = status?.selected
			if (!chosen || typeof chosen.id !== 'string') return undefined
			return typeof chosen.model === 'string' && chosen.model
				? `${chosen.id}/${chosen.model}`
				: chosen.id
		},
	})
	const pluginActions = createDesktopPluginActions({
		cwd,
		pal: () => Boolean(pal()),
		isTrusted,
		...(notify ? { notify } : {}),
		// A settings file that cannot be read stops the step: a block list nobody could read is not "empty".
		blockedMarketplaces: () => loadConfig({ cwd }).plugins?.blockedMarketplaces ?? [],
		allowedMarketplaces: () => loadConfig({ cwd }).plugins?.allowedMarketplaces,
		loadingOn: () => {
			try {
				return loadConfig({ cwd }).plugins?.enabled === true
			} catch {
				return false
			}
		},
		enableLoading: () => {
			const plan = planSettingChange('plugins.enabled', 'true')
			if (!plan.ok) throw new Error(plan.error)
			return plan.apply().replace(/^Plugins is now/, 'Plugin loading is now')
		},
		extensions: () => sinkOf(sharedExtensionHost('desktop')),
		extensionViews: () =>
			sharedExtensionHost('desktop')
				.list()
				.map((view) => ({
					id: view.id,
					name: view.name,
					version: view.version,
					state: view.state,
				})),
	})
	/** A plugin list as the app draws it, after a read and after a switch alike. */
	// `saves` tells the app that a switch can be kept: it asks with `save` on the switch.
	const shownPlugins = async (view: Awaited<ReturnType<typeof runtime.plugins>>) => ({
		...(await pluginActions.enrichList(await pluginActions.withInstalled(view))),
		saves: true as const,
	})
	const skillActions = createDesktopSkillActions({
		cwd,
		pal: () => Boolean(pal()),
		isTrusted,
	})
	/** What the skill catalog reads: the project's skills and settings only once the folder is trusted. */
	const catalogOptions = async () => {
		const trusted = isTrusted(cwd)
		let config: SkillsConfig | undefined
		let plugins: readonly CatalogPlugin[] | undefined
		if (trusted) {
			try {
				config = loadConfig({ cwd }).skills
			} catch {
				// A settings file that cannot be read leaves every skill on.
			}
			try {
				plugins = (await runtime.plugins(cwd)).plugins
			} catch {
				// Plugins that cannot be listed add no skills.
			}
		}
		return {
			cwd,
			includeProject: trusted,
			...(config ? { config } : {}),
			...(plugins ? { plugins } : {}),
		}
	}
	const withState = async <T>(
		run: (state: Awaited<ReturnType<typeof openSessions>>) => Promise<T>,
		/** The home a request captured when it began; the one in force now where it kept none. */
		home?: string,
	): Promise<T> => {
		if (!(home === undefined ? isTrusted(cwd) : isTrustedAtStateRoot(cwd, home)))
			throw new Error('Trust this folder before opening its conversations.')
		const state = await openSessions(cwd, home === undefined ? undefined : { stateRoot: home })
		try {
			// Opening takes a while, and the trust may have been taken back during it.
			if (!isTrustedAtStateRoot(cwd, state.root))
				throw new Error('Trust this folder before opening its conversations.')
			return await run(state)
		} finally {
			closeSessions(state)
		}
	}
	/** Reads another folder's saved conversations, under that folder's own trust. */
	const openFolder = async (
		folder: string,
		index?: Parameters<typeof closeSessions>[0]['index'],
	) => {
		const directory = canonicalProjectPath(folder)
		if (palAtWorkspace(directory) || !isTrusted(directory))
			throw new Error('Trust this folder before opening its conversations.')
		return openSessions(directory, index ? { index } : {})
	}
	const withFolder = async <T>(
		folder: string,
		run: (state: Awaited<ReturnType<typeof openSessions>>) => Promise<T>,
	): Promise<T> => {
		const state = await openFolder(folder)
		try {
			return await run(state)
		} finally {
			closeSessions(state)
		}
	}
	/**
	 * The same read over many folders, a few at a time and answered in the order asked. One that
	 * cannot be read is named.
	 */
	const inFolders = async <T>(
		folders: readonly string[],
		run: (state: Awaited<ReturnType<typeof openSessions>>, folder: string) => Promise<T>,
	): Promise<{ read: { folder: string; value: T }[]; failed: string[] }> => {
		const answers: ({ value: T } | undefined)[] = []
		let next = 0
		// One installation index serves every folder: it reads the logs once for the whole batch.
		let shared: Awaited<ReturnType<typeof openSessions>> | undefined
		const readNext = async () => {
			const at = next++
			try {
				const state = await openFolder(folders[at] as string, shared?.index)
				shared ??= state
				answers[at] = { value: await run(state, folders[at] as string) }
			} catch {
				answers[at] = undefined
			}
		}
		const one = async () => {
			while (next < folders.length) await readNext()
		}
		try {
			// The first folder that opens brings the index; the others wait for it, not open their own.
			while (!shared && next < folders.length) await readNext()
			await Promise.all(Array.from({ length: Math.min(FOLDERS_AT_ONCE, folders.length) }, one))
		} finally {
			if (shared) closeSessions(shared)
		}
		const read: { folder: string; value: T }[] = []
		const failed: string[] = []
		folders.forEach((folder, at) => {
			const answer = answers[at]
			if (answer) read.push({ folder, value: answer.value })
			else failed.push(folder)
		})
		return { read, failed }
	}
	const searchRequest = (params: Record<string, unknown>, keys: readonly string[]) => {
		if (
			!params ||
			typeof params !== 'object' ||
			Array.isArray(params) ||
			Object.keys(params).some((key) => !keys.includes(key))
		)
			throw new Error('Invalid conversation search request.')
		const query = text(params, 'query', SEARCH_QUERY_MAX).trim()
		const limit = params.limit === undefined ? 20 : params.limit
		if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50)
			throw new Error('A search returns between 1 and 50 conversations.')
		const offset = pageOffset(params)
		const archived = params.archived === undefined ? false : params.archived
		if (archived !== true && archived !== false && archived !== 'both')
			throw new Error('Invalid archive filter.')
		return { query, limit, offset, archived: archived as boolean | 'both' }
	}
	/** Search names, the person's own words and indexed evidence of one project's conversations. */
	const searchSaved = async (
		state: Awaited<ReturnType<typeof openSessions>>,
		{ query, limit, offset, archived }: ReturnType<typeof searchRequest>,
	) => {
		const rows = await state.index.listSessions({ slug: state.slug, rootsOnly: true })
		rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
		const folded = foldSearchText(query)
		const includes = (value: string | undefined) =>
			value !== undefined && foldSearchText(value.replace(/\s+/g, ' ')).includes(folded)
		const hits: {
			sessionId: string
			excerpt: string
			archived: boolean
			title: string
			updatedAt: string
			/** Whether the words are in a message the conversation draws, so find can reach them. */
			findable: boolean
		}[] = []
		let skipped = 0
		for (const row of rows) {
			if (row.projectId !== state.projectId || (archived !== 'both' && row.archived !== archived))
				continue
			// The person's own words first: they remember what they asked, and it is what they
			// recognise in the list. Then what the engine indexed, then the name.
			const said = await readPersonWords(row.logPath, row.headSha256)
			const own = said.words.find(includes)
			// A match in a message is preferred to one in a tool's output, which find cannot show.
			// The index keeps what the conversation no longer shows, so those turns are dropped.
			type Sought = Omit<Parameters<typeof state.index.searchEvidence>[0], 'sessionId' | 'limit'>
			const search = (options: Sought) =>
				standingEvidence(state.index, { ...options, sessionId: row.id }, said.gone)
			const indexed = own ? [] : await search({ query, caseSensitive: false })
			let drawn = indexed.find((hit) => DRAWN_EVIDENCE.has(hit.source))
			// What the conversation draws is matched as find matches it, accents and all. The index
			// cannot narrow that, so only its replies are read again.
			if (!own && !drawn)
				drawn = (
					await search({
						query,
						caseSensitive: false,
						foldText: true,
						sources: [...DRAWN_EVIDENCE],
					})
				)[0]
			const evidence = drawn ?? indexed[0]
			const titleOf = (stored: string | undefined, named: boolean) =>
				stored && (named || stored !== 'Conversation')
					? stored
					: said.first
						? titleFromMessages([said.first], true)
						: 'Conversation'
			if (!own && !evidence && !includes(titleOf(row.title, false))) continue
			const facts = await readConversationFacts(state, row.id, 'tolerant').catch(() => null)
			if (
				!facts ||
				facts.started.projectId !== state.projectId ||
				(facts.started.tenantId !== undefined && facts.started.tenantId !== state.tenantId) ||
				(archived !== 'both' && facts.archived !== archived)
			)
				continue
			const title = titleOf(facts.title, facts.named)
			if (!own && !evidence && !includes(title)) continue
			if (skipped < offset) {
				skipped++
				continue
			}
			hits.push({
				sessionId: row.id,
				excerpt: own
					? searchExcerpt(own, query)
					: evidence
						? searchHitExcerpt(evidence, query)
						: title.slice(0, 240),
				archived: facts.archived,
				title: title.slice(0, 240),
				updatedAt: facts.updatedAt,
				findable: own ? !said.undrawn?.has(own) : drawn !== undefined,
			})
			if (hits.length >= limit) break
		}
		return { hits }
	}
	const savedHarness = (engine: string | undefined) =>
		engine === 'codex' ? 'codex-cli' : engine === 'claude' ? 'claude-code' : undefined
	// A scheduled run's conversation: the schedule keeps the model it ran on by its id, and a run
	// from before that is known by the title every run is given.
	const isScheduledRun = (id: string, title: string | undefined): boolean =>
		readRunModel(schedulePaths(namzuHomePath()), id) !== undefined ||
		/^(?:Scheduled: |⏲ ).+ · .+$/u.test(title ?? '')
	// Everything said of a row comes with it from the list: its log is not read a second time. A
	// damaged log shows what precedes the damage, as the list reads it; opening it still refuses.
	const conversationRows = (rows: Awaited<ReturnType<typeof listRecent>>) =>
		rows.map(({ engine, ...row }) => {
			const harness = savedHarness(engine)
			return {
				...row,
				...(harness ? { harness } : {}),
				...(isScheduledRun(row.id, row.title) ? { scheduled: true as const } : {}),
			}
		})
	const DIFFERENT_IDENTITY_MESSAGE = 'This conversation was saved by a different Namzu identity.'
	const withReadScope = async <T>(run: (state: CliSessionScope) => Promise<T>): Promise<T> => {
		const root = resolveNamzuHome()
		if (!isTrustedAtStateRoot(cwd, root))
			throw new Error('Trust this folder before opening its conversations.')
		const scope = await openSessionScope(cwd, { stateRoot: root })
		if (!isTrustedAtStateRoot(cwd, scope.root))
			throw new Error('Trust this folder before opening its conversations.')
		return await run(scope)
	}
	const ownedSessionIn = async (params: Record<string, unknown>, state: CliSessionScope) => {
		const id = session(params)
		// Every request that names a conversation asks this: the log's first record answers it.
		const durable = await state.store.ownsSession(asSessionId(id), state.tenantId)
		const currentPal = palAtWorkspace(cwd, state.root)
		if (!durable) {
			// New ordinary ACP sessions have no journal until their first turn.
			// Only a published slot on this connection can authorize preparation;
			// a client-supplied UUID or another workspace is never sufficient.
			let publishedHere = false
			const publishedCwd = publishedSessionCwd?.(id)
			if (!currentPal && publishedCwd !== undefined) {
				try {
					publishedHere = canonicalProjectPath(publishedCwd) === cwd
				} catch {
					/* A missing or redirected workspace grants no transient ownership. */
				}
			}
			if (!publishedHere) throw new Error('This conversation does not belong to this project.')
		}
		if (currentPal) {
			const binding = await palConversationBinding(cwd, id, state)
			if (!binding || binding.pal.id !== currentPal.id)
				throw new Error('This conversation is not claimed by this Pal.')
		}
		return id
	}
	/** The conversation as rows, oldest first: all of them, before a page is cut from them. */
	const shownConversation = async (
		state: CliSessionScope,
		id: string,
		includeForkPositions: boolean,
		snapshot: Awaited<ReturnType<typeof loadConversationSnapshot>>,
		ownedPal: boolean,
	) => {
		// What the person saw, which after a shortening is more than the model holds.
		const whole = await loadWholeConversation(state, asSessionId(id), snapshot.records)
		const messages = whole?.messages ?? snapshot.messages
		// A fork or a rewind counts the messages the model still holds.
		const held = whole
			? new Map(
					snapshot.messages
						.filter((message) => message.role === 'user')
						.flatMap((message, ordinal) =>
							message.id ? [[message.id as string, ordinal] as const] : [],
						),
				)
			: undefined
		const cancelled = ownedPal ? cancelledPalReplies(snapshot.records) : undefined
		const messageTime = recordedMessageTimes(snapshot.records)
		let userOrdinal = -1
		// A turn the app or the engine opened with context of its own (the project chat's
		// opening, a report from a thread or a finished background command) has no message of
		// the person's. Its starter is kept as a hidden row so the turn's work has an anchor.
		const startedByMessage = new Set(
			snapshot.records.flatMap((record) =>
				record.type === 'turn_started' && record.userMessageId ? [record.userMessageId] : [],
			),
		)
		const shown = messages.flatMap<{
			displayId?: string
			userOrdinal?: number
			messageId?: string
			hidden?: true
			/** A turn begins here: a page of history starts at one of these where it can. */
			starts?: true
			/** The model no longer holds it, so it cannot be forked or rewound from. */
			shortened?: true
			role: 'user' | 'assistant'
			content: string | null
			phase?: 'commentary' | 'final_answer'
			textParts?: AssistantTextPart[]
			time?: { at: number; source: 'journal' }
			stopReason?: 'cancelled'
			cutOff?: true
			turnId?: string
			seq?: number
			attachmentRefs?: ReturnType<typeof historyAttachmentRefs>
			citations?: Citation[]
			command?: true
			pasted?: { start: number; end: number }[]
			notice?: MessageNotice
		}>((message) => {
			if (message.role === 'assistant') {
				if (!ownedPal) {
					// A tool-only assistant has no public message body or media.
					if (message.content === null && message.toolCalls?.length) return []
					// Words said before a tool ran are narration of the work, folded with it as they
					// were live; a message that stored no phase of its own is read that way.
					const phase =
						storedAssistantPhase(message) ??
						(message.toolCalls?.length && message.content?.trim() ? 'commentary' : undefined)
					const textParts = storedTextParts(message)
					return [
						{
							messageId: message.id,
							role: message.role,
							content: message.content,
							...(phase ? { phase } : {}),
							...(textParts ? { textParts } : {}),
							...(historyCitations(message) ? { citations: historyCitations(message) } : {}),
							...(messageTime(message.id, message.role)
								? { time: messageTime(message.id, message.role) }
								: {}),
						},
					]
				}
				if (message.id && cancelled?.get(message.id) === message.content) return []
				const content = palPublicAssistantText(message)
				return content === undefined
					? []
					: [
							{
								messageId: message.id,
								role: message.role,
								content,
								...(messageTime(message.id, message.role)
									? { time: messageTime(message.id, message.role) }
									: {}),
							},
						]
			}
			if (message.role === 'user') userOrdinal += 1
			if (
				!ownedPal &&
				message.role === 'user' &&
				message.id &&
				// A turn the app opened itself: an Overview's first, a report, or a goal's own.
				(message.source?.type === 'goal-round' ||
					(message.source?.type === 'runtime-context' &&
						(message.source.kind === 'turn-context' ||
							message.source.kind === 'task-completion'))) &&
				startedByMessage.has(message.id)
			)
				return [
					{
						messageId: message.id,
						role: message.role,
						content: '',
						hidden: true,
						starts: true,
					},
				]
			const attachmentRefs = ownedPal ? [] : historyAttachmentRefs(message)
			const position =
				!held || message.role !== 'user'
					? userOrdinal
					: message.id
						? held.get(whole?.aliases.get(message.id) ?? message.id)
						: undefined
			// The record of a command the person ran is theirs to read, like what they wrote.
			return message.role === 'user' &&
				(!message.source ||
					isOperatorShellMessage(message) ||
					(message.source.type === 'runtime-context' && message.source.kind === 'steering'))
				? [
						{
							// Fork seeds have no journal message ids. Use a stable display identity
							// for their prompt actions, while keeping journal anchors separate.
							messageId: message.id,
							...(!ownedPal && !message.id
								? {
										displayId: `summary:${userOrdinal}:${createHash('sha256').update(message.content).digest('hex')}`,
									}
								: {}),
							...(includeForkPositions && position !== undefined ? { userOrdinal: position } : {}),
							...(position === undefined ? { shortened: true as const } : {}),
							...(!message.source || isOperatorShellMessage(message)
								? { starts: true as const }
								: {}),
							...(attachmentRefs.length ? { attachmentRefs } : {}),
							// A message that only names things with `@` also carries text for the model.
							...(message.commandText && !message.commandText.startsWith('<mentioned-')
								? { command: true as const }
								: {}),
							...(message.pasted?.length
								? { pasted: message.pasted.map(({ start, end }) => ({ start, end })) }
								: {}),
							...(message.notice ? { notice: message.notice } : {}),
							role: message.role,
							content: message.content,
							...(messageTime(message.id, message.role)
								? { time: messageTime(message.id, message.role) }
								: {}),
						},
					]
				: []
		})
		if (!ownedPal) {
			// Display-only: a stopped or cut partial reply has no committed message to fold.
			const stopped = unfinishedAssistantReplies(snapshot.records)
			// A turn whose message went back to the person leaves nothing behind, partial reply included.
			const withdrawn = withdrawnTurns(snapshot.records)
			for (const reply of stopped.replies) {
				if (withdrawn.has(reply.turnId)) continue
				let at = -1
				// A stopped reply ends its turn. One the turn wrote on after, cut or ended
				// for a message, stands where it happened.
				if (!reply.cutOff && !reply.wentOn)
					for (let index = 0; index < shown.length; index++)
						if ((shown[index]?.turnId ?? stopped.turnOf(shown[index]?.messageId)) === reply.turnId)
							at = index
				if (at < 0)
					for (let index = 0; index < shown.length; index++) {
						const seq = shown[index]?.seq ?? stopped.seqOf(shown[index]?.messageId)
						if (seq !== undefined && seq < reply.startSeq) at = index
					}
				shown.splice(at + 1, 0, {
					messageId: reply.messageId,
					role: 'assistant',
					content: reply.content,
					...(reply.phase ? { phase: reply.phase } : {}),
					...(reply.textParts ? { textParts: reply.textParts } : {}),
					...(reply.citations ? { citations: reply.citations } : {}),
					...(reply.time ? { time: reply.time } : {}),
					...(reply.cutOff ? { cutOff: true as const } : { stopReason: 'cancelled' as const }),
					turnId: reply.turnId,
					seq: reply.startSeq,
				})
			}
		}
		return { shown, messages: snapshot.messages }
	}
	const ownedSession = (params: Record<string, unknown>) =>
		withState((state) => ownedSessionIn(params, state))
	const ownedReadSession = (params: Record<string, unknown>) =>
		withReadScope((state) => ownedSessionIn(params, state))
	/**
	 * What limits a conversation's window when the figure comes from its log: the open engine's
	 * own answer where one holds it, else the saved settings.
	 */
	const storedLimits = (id: string, modelKey: string | undefined, modelWindow: number) =>
		runtime.autoCompactOf?.(id, modelWindow, modelKey) ?? {
			limits: savedContextLimits({ cwd, modelKey, modelWindow }),
			setting: undefined,
		}
	const contextReport = async (id: string, detail: ContextDetail) => {
		const live = runtime.contextUsage ? await runtime.contextUsage(id, detail) : null
		if (live || pal()) return live
		// No engine holds this conversation (it was reopened, not resumed): the log's last
		// count answers, read without starting one.
		return withReadScope(async (state) => {
			try {
				const { stored, modelKey } = await loadStoredContext(state, asSessionId(id))
				return await storedContextReport({
					sessionId: id,
					detail,
					stored,
					limitsAt: (modelWindow) => storedLimits(id, modelKey, modelWindow),
				})
			} catch {
				return null
			}
		})
	}
	/** The newest allowance list received for each conversation, by what the request named. */
	const latestAllows = new Map<unknown, symbol>()
	const withAgents = <T>(
		params: Record<string, unknown>,
		method: 'list' | 'read' | 'stop' | 'send' | 'pause',
		run: (id: string, history: ReturnType<typeof createSavedAgentHistory>) => Promise<T>,
	) => {
		const fields =
			method === 'list'
				? ['sessionId']
				: method === 'stop'
					? ['sessionId', 'childSessionId']
					: method === 'pause'
						? ['sessionId', 'childSessionId', 'paused']
						: method === 'send'
							? ['sessionId', 'childSessionId', 'message']
							: ['sessionId', 'childSessionId', 'cursor']
		if (
			!isEntityId(params.sessionId, 'session') ||
			Object.keys(params).some((field) => !fields.includes(field)) ||
			(method !== 'list' &&
				!isEntityId(params.childSessionId, 'session') &&
				!(
					typeof params.childSessionId === 'string' &&
					params.childSessionId.startsWith(THREAD_ONLY_PREFIX) &&
					params.childSessionId.length <= 260
				)) ||
			(params.cursor !== undefined &&
				(typeof params.cursor !== 'number' ||
					!Number.isSafeInteger(params.cursor) ||
					params.cursor < 0))
		) {
			throw new Error('Invalid delegated work request.')
		}
		return withState(async (state) => {
			const id = await ownedSessionIn(params, state)
			if (palAtWorkspace(cwd, state.root)) throw new Error('Delegated work is unavailable here.')
			return run(
				id,
				createSavedAgentHistory({
					index: state.index,
					paths: state.paths,
					session: { sessionId: asSessionId(id) },
				}),
			)
		})
	}
	const ownedPal = (params: Record<string, unknown>) => {
		const id = text(params, 'palId')
		if (!isTrusted(cwd) || pal()?.id !== id)
			throw new Error('This Pal does not own the current workspace.')
		return id
	}
	const sideChats = new Map<string, AbortController>()
	const sideChatTurns = (value: unknown): RecapTurn[] => {
		if (!Array.isArray(value) || value.length > SIDE_QUESTION_TURNS)
			throw new Error('Invalid side-chat messages.')
		return value.map((message) => {
			if (
				(message?.role !== 'user' && message?.role !== 'assistant') ||
				typeof message.text !== 'string' ||
				message.text.length > SIDE_QUESTION_MAX_CHARS
			)
				throw new Error('Invalid side-chat message.')
			return { role: message.role, text: message.text }
		})
	}
	const turnUndo = runtime.turnUndo
	const retryStatus = runtime.providerRetryStatus?.bind(runtime)
	const abandonPaused = runtime.abandonPausedTurn?.bind(runtime)
	const claimOutageRetry = runtime.claimOutageRetry?.bind(runtime)
	const liveInputStatus = runtime.liveInputStatus?.bind(runtime)
	const liveInput = runtime.liveInput?.bind(runtime)
	const liveInputWithdraw = runtime.liveInputWithdraw?.bind(runtime)
	const computerSession = runtime.computerSession?.bind(runtime)
	const computerScreenVoice = runtime.computerScreenVoice?.bind(runtime)
	const computerLiveSelect = runtime.computerLiveSelect?.bind(runtime)
	const computerLiveInput = runtime.computerLiveInput?.bind(runtime)
	const computerLiveEscapes = runtime.computerLiveEscapes?.bind(runtime)
	const computerLiveStop = runtime.computerLiveStop?.bind(runtime)
	const computerLiveEnd = runtime.computerLiveEnd?.bind(runtime)
	const computerAnswered = runtime.computerAnswered?.bind(runtime)
	const liveOwner = async (params: Record<string, unknown>, state: CliSessionScope) => {
		const id = await ownedSessionIn(params, state)
		const publishedCwd = publishedSessionCwd?.(id)
		if (
			publishedCwd === undefined ||
			canonicalProjectPath(publishedCwd) !== cwd ||
			palAtWorkspace(cwd, state.root) ||
			resolveNamzuHome() !== state.root ||
			!isTrustedAtStateRoot(cwd, state.root)
		)
			throw new Error('Live input requires this connection’s owned ordinary conversation.')
		return id
	}
	// -- A conversation's own worktree ------------------------------------------

	const checkoutOptions = () => ({
		project: cwd,
		config: loadConfig({ cwd }),
		say: (line: string) => cliLogger().warn(line),
	})
	const sessionDirOf = (state: Pick<CliSessionScope, 'paths'>, id: string) =>
		state.paths.sessionDir({ sessionId: asSessionId(id) })
	/** What a new worktree was given that the person should hear of, as the app is told it. */
	const preparedNews = (prepared: PreparedWorktree | undefined) =>
		prepared?.setup && !prepared.setup.ok ? { setupFailure: setupFailureText(prepared.setup) } : {}
	const shownCheckout = async (checkout: ConversationCheckout, folder: string) => ({
		label: checkout.label,
		path: checkout.path,
		folder,
		// The one it is on now: it may have been switched.
		branch: (await branchOn(checkout.path)) ?? checkout.branch,
		...(checkout.baseBranch !== undefined ? { baseBranch: checkout.baseBranch } : {}),
		baseCommit: checkout.baseCommit,
	})
	/**
	 * The folder a project's Git method works in: the worktree of the conversation it
	 * names, when that conversation has one, else the project folder as before.
	 */
	/** Conversations with a worktree that were deleted on this connection. */
	const deletedWithCopy = new Set<string>()
	const workFolderOf = async (sessionId: unknown): Promise<string> => {
		// A late request for one of those never lands in the project folder.
		if (typeof sessionId === 'string' && deletedWithCopy.has(sessionId))
			throw new ConversationCheckoutError(WORKTREE_MISSING, true)
		// An untrusted folder is each method's own to refuse, in the shape it answers in.
		if (typeof sessionId !== 'string' || !isEntityId(sessionId, 'session') || !isTrusted(cwd))
			return cwd
		return withReadScope(
			async (state) => (await conversationCopy(cwd, sessionDirOf(state, sessionId)))?.folder ?? cwd,
		)
	}
	/** Where a new worktree starts when the settings name the default branch: said for a menu label. */
	const withStartsFrom = async <T extends object>(found: T | null, folder: string) => {
		if (!found || loadConfig({ cwd }).worktrees?.baseRef !== 'default') return found
		const startsFrom = await recordedDefaultBranch(folder)
		return startsFrom ? { ...found, startsFrom } : found
	}
	/** The folder a Changes or Commit request is about: an added one it names, else the work folder. */
	const repositoryFolderOf = async (params: Record<string, unknown>): Promise<string> => {
		if (params.folder === undefined) return workFolderOf(params.sessionId)
		const added = addedFolderOf(cwd, params.folder)
		if (!added) throw new Error('That folder is not one of the folders of this project.')
		return added
	}
	/** Whether a conversation that is not archived works in the same worktree. */
	const sharedWithAnother = async (
		state: Awaited<ReturnType<typeof openSessions>>,
		checkout: ConversationCheckout,
		id: string,
	): Promise<boolean> => {
		for (const other of sessionsSharingCheckout(state.paths.projectDir(), checkout.path, id)) {
			const facts = await readConversationFacts(state, asSessionId(other)).catch(() => null)
			// One nothing was ever sent in was replaced, or goes with this one: it holds nothing.
			if (facts === null && !(await state.store.getSession(asSessionId(other), state.tenantId)))
				continue
			if (!facts?.archived) return true
		}
		return false
	}
	/**
	 * Remove the worktree of a conversation that is gone or put away, when no other
	 * conversation works in it and nothing in it would be lost. Kept otherwise.
	 */
	const releaseCheckout = async (
		state: Awaited<ReturnType<typeof openSessions>>,
		checkout: ConversationCheckout,
		id: string,
	): Promise<void> => {
		try {
			if (await sharedWithAnother(state, checkout, id)) return
			const records = [id, ...sessionsSharingCheckout(state.paths.projectDir(), checkout.path, id)]
			const kept = await removeConversationCheckout(
				// The holds that say who works in it are read from the home the conversation was.
				{ ...checkoutOptions(), stateRoot: state.root },
				checkout,
				records.map((session) => sessionDirOf(state, session)),
			)
			if (kept !== undefined)
				cliLogger().info('The conversation’s worktree was kept', {
					'namzu.worktree.path': checkout.path,
					'namzu.worktree.kept': kept,
				})
		} catch (error) {
			// The conversation is archived or deleted either way; the folder stays.
			cliLogger().warn('The conversation’s worktree was kept', {
				'namzu.worktree.path': checkout.path,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
		}
	}
	const closedConversation = <T>(id: string, run: () => Promise<T>): Promise<T> =>
		runtime.withConversationClosed ? runtime.withConversationClosed(id, run) : run()
	/** Conversations in a worktree run on Namzu's own engine: another one would not see it. */
	const ownEngine = async (id: string): Promise<boolean> => {
		const harness = runtime as Partial<CliHarnessRuntime>
		return !harness.harnesses || (await harness.harnesses(id)).selected === 'namzu'
	}

	/** A fork works in the worktree of the conversation it came from, or is not made. */
	const forkInWorktree = <T>(
		state: Awaited<ReturnType<typeof openSessions>>,
		source: string,
		fork: (options: ForkOptions) => Promise<T>,
	): Promise<T> => {
		// Read first: a record that cannot be read stops the fork before it exists.
		const checkout = readCheckoutRecord(sessionDirOf(state, source))
		if (!checkout) return fork({})
		return fork({
			// Before any history: a fork without its record would work in the project folder.
			created: async (id) => {
				try {
					await writeCheckoutRecord(sessionDirOf(state, id), checkout)
				} catch (error) {
					await discardConversation(state, id)
					throw error
				}
			},
		})
	}
	/** Refuses moving a conversation whose reply or background work would be left behind. */
	const assertMovable = async (
		state: Awaited<ReturnType<typeof openSessions>>,
		id: SessionId,
	): Promise<void> => {
		const facts = await readConversationFacts(state, id)
		if (!facts) throw new Error('This conversation has no verified session header.')
		if (facts.archived) throw new Error('An archived conversation cannot be moved.')
		if (facts.activeTurn)
			throw new Error('Wait for the current reply to finish before moving this conversation.')
		const jobs = runtime.jobs(id)
		if (
			!Array.isArray(jobs) ||
			jobs.some((job) => job.status === 'running' || job.recoveryRequired)
		)
			throw new Error('Stop this conversation’s background work before moving it.')
	}
	/** What the model is told on the first message after its conversation moved. */
	const movedIntoWorktreeNote = (
		from: string,
		to: string,
		prepared: PreparedWorktree | undefined,
	): string => {
		// Not said of what did not arrive: a hook's worktree is given nothing, and a copy can fail.
		const holds = !prepared
			? `A hook made it, so uncommitted changes in ${from} may not be in it.`
			: prepared.notes.length > 0
				? `It was given a copy of the uncommitted changes ${from} had when it moved, except as follows: ${prepared.notes.join(' ')}`
				: `It holds the project's files, with the uncommitted changes ${from} had when it moved.`
		return `The operator moved this conversation into a Git worktree of its own. Work in ${to} from now on. ${holds} ${from} is left as it was; do not change files there. Read a file again before you edit it.`
	}
	/** The engine and the worktree of a conversation are decided one at a time. */
	const deciding = new Set<string>()
	const decidingFor = async <T>(id: string, run: () => Promise<T>): Promise<T> => {
		if (deciding.has(id))
			throw new Error('This conversation is still opening. Wait a moment, then try again.')
		deciding.add(id)
		try {
			return await run()
		} finally {
			deciding.delete(id)
		}
	}
	/**
	 * Stops the conversation's development servers before it is put away. Nothing is stopped while
	 * anything else of it runs: the refusal that follows names that, with the servers left as they
	 * were. One that could not be stopped is still running, and refuses too.
	 */
	const stopNamedServers = async (id: string): Promise<void> => {
		const jobs = runtime.jobs(id)
		if (!Array.isArray(jobs)) return
		const running = jobs.filter((job) => job.status === 'running' || job.recoveryRequired)
		if (running.length === 0) return
		const listed = await runtime.devServers?.list(id)
		const served = new Set(
			listed?.servers.flatMap((server) => (server.live && server.jobId ? [server.jobId] : [])),
		)
		if (running.some((job) => job.recoveryRequired || !served.has(job.id))) return
		await runtime.devServers?.stopAll(id)
	}
	/** The archive every route shares: the sweep for idle conversations goes through the same gates. */
	const archiveConversationById = async (
		requestedId: string,
		home = resolveNamzuHome(),
		/** Asked for by a person: its development servers are stopped rather than refusing it. */
		stopServers = false,
	) => {
		const assertTrust = () => {
			if (!isTrustedAtStateRoot(cwd, home))
				throw new Error('Trust this folder before archiving its conversations.')
		}
		assertTrust()
		const state = await openSessions(cwd, { stateRoot: home })
		try {
			assertTrust()
			const id = asSessionId(requestedId)
			const facts = await readConversationFacts(state, id)
			const assertJobsIdle = () => {
				const jobs = runtime.jobs(id)
				if (
					!Array.isArray(jobs) ||
					jobs.some((job) => job.status === 'running' || job.recoveryRequired)
				)
					throw new Error('Stop this conversation’s background work before archiving it.')
			}
			if (!facts) {
				let absent = false
				try {
					await lstat(state.paths.sessionLog({ sessionId: id }))
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
					absent = true
				}
				if (!absent) throw new Error('This conversation’s journal has no verified session header.')
				const publishedCwd = publishedSessionCwd?.(id)
				if (publishedCwd !== undefined && canonicalProjectPath(publishedCwd) !== cwd)
					throw new Error('This conversation does not belong to this project.')
				if (stopServers) await stopNamedServers(id)
				assertJobsIdle()
				assertTrust()
				// Absence is an observation, never an archive or execution admission.
				return {
					sessionId: id,
					archived: false as const,
					missing: true as const,
				}
			}
			if (facts.started.tenantId !== undefined && facts.started.tenantId !== state.tenantId)
				throw new Error(DIFFERENT_IDENTITY_MESSAGE)
			await ownedSessionIn({ sessionId: requestedId }, state)
			if (facts.activeTurn)
				throw new Error('Resolve this conversation’s open turn before archiving it.')
			if (stopServers) await stopNamedServers(id)
			assertJobsIdle()
			assertTrust()
			const archive = async () => {
				assertJobsIdle()
				assertTrust()
				try {
					await archiveConversation(state, id)
				} catch (error) {
					// An idempotent retry still passes the real writer/scope gate.
					if (
						!(error instanceof Error) ||
						error.message !== `Conversation ${id} is already archived.`
					)
						throw error
					const current = await readConversationFacts(state, id)
					if (!current?.archived || current.activeTurn) throw error
				}
				// A task that went on here has nowhere to go on: it is switched off until turned on.
				try {
					pauseTasksContinuing(schedulePaths(home), id, new Date())
				} catch (error) {
					cliLogger().warn('A scheduled task of an archived conversation was not paused', {
						'exception.message': error instanceof Error ? error.message : String(error),
					})
				}
				return { sessionId: id, archived: true as const }
			}
			const harness = runtime as Partial<CliHarnessRuntime>
			return !palAtWorkspace(cwd, state.root) &&
				typeof harness.withIdleConversationForArchive === 'function'
				? await harness.withIdleConversationForArchive(id, state, archive)
				: await archive()
		} finally {
			closeSessions(state)
		}
	}
	/** Deleting for good, by either route; `onlyArchived` leaves one that was restored. */
	const deleteForGood = async (params: Record<string, unknown>, onlyArchived: boolean) => {
		if (
			!params ||
			params.confirmed !== true ||
			Object.keys(params).some((key) => key !== 'sessionId' && key !== 'confirmed')
		)
			throw new Error('Confirm permanent conversation deletion first.')
		return withState(async (state) => {
			if (palAtWorkspace(cwd, state.root))
				throw new Error('A Pal conversation cannot be deleted here.')
			const id = asSessionId(await ownedSessionIn(params, state))
			const assertJobsIdle = (sessionId: string) => {
				const jobs = runtime.jobs(sessionId)
				if (
					!Array.isArray(jobs) ||
					jobs.some((job) => job.status === 'running' || job.recoveryRequired)
				)
					throw new Error('Stop this conversation’s background work first, then delete it.')
			}
			const harness = runtime as Partial<CliHarnessRuntime>
			// An archived one has none running; before the others, its servers are stopped, once
			// nothing else would refuse the delete.
			if (!onlyArchived && isTrustedAtStateRoot(cwd, state.root)) {
				await assertDeletable(state, id)
				if (!(await readConversationFacts(state, id))?.activeTurn) await stopNamedServers(id)
			}
			// Read now: the record goes with the conversation's folder.
			const checkout = readCheckoutRecord(sessionDirOf(state, id))
			const remove = () =>
				deleteConversationForGood(state, id, {
					assertJobsIdle,
					...(onlyArchived ? { onlyArchived: true } : {}),
					guard: async (remove) => {
						const trusted = async () => {
							if (!isTrustedAtStateRoot(cwd, state.root))
								throw new Error('Trust this folder before deleting its conversations.')
							await remove()
						}
						await (harness.withIdleConversationForArchive
							? harness.withIdleConversationForArchive(id, state, trusted)
							: trusted())
					},
				})
			try {
				if (!checkout) await remove()
				else
					await closedConversation(id, async () => {
						await remove()
						deletedWithCopy.add(id)
						await releaseCheckout(state, checkout, id)
					})
			} catch (error) {
				if (!(error instanceof ConversationNotArchivedError)) throw error
				return { sessionId: id, deleted: false as const, reason: 'notArchived' as const }
			}
			return { sessionId: id, deleted: true as const }
		})
	}
	return {
		...createMemoryHost(cwd, pal),
		...(computerScreenVoice && publishedSessionCwd
			? {
					'namzu/computer/screen_voice': async (params: Record<string, unknown>) =>
						withReadScope(async (state) => {
							const id = await liveOwner(params, state)
							if (await state.store.getSession(asSessionId(id), state.tenantId))
								throw new Error('A saved conversation cannot use this request.')
							if (typeof params.sdp !== 'string') throw new Error('Invalid screen voice offer.')
							if (params.question !== undefined) {
								if (
									typeof params.question !== 'string' ||
									!params.question.trim() ||
									params.question.length > 4000
								)
									throw new Error('Invalid screen question.')
								return (await computerScreenVoice(id, params.sdp, params.question)) ?? {}
							}
							const resume = readScreenResume(params.resume)
							const cwd = publishedSessionCwd(id)
							// An older app names nothing it draws, and is offered nothing new.
							const draws =
								Array.isArray(params.draws) && params.draws.includes('ink')
									? ({ ink: true } as const)
									: undefined
							// Offered only where the person turned it on; only the one kept under the
							// sign-in this session uses is sent on.
							const earlier = readEarlierSessions(params.recall)
							// An older app offers nothing of the service's memory.
							const memory = readScreenMemory(params.memory)
							if (memory)
								return (
									(await computerScreenVoice(
										id,
										params.sdp,
										undefined,
										cwd,
										resume,
										draws,
										earlier,
										memory,
									)) ?? {}
								)
							if (earlier)
								return (
									(await computerScreenVoice(
										id,
										params.sdp,
										undefined,
										cwd,
										resume,
										draws,
										earlier,
									)) ?? {}
								)
							return (
								(draws
									? await computerScreenVoice(id, params.sdp, undefined, cwd, resume, draws)
									: resume
										? await computerScreenVoice(id, params.sdp, undefined, cwd, resume)
										: await computerScreenVoice(id, params.sdp, undefined, cwd)) ?? {}
							)
						}),
				}
			: {}),
		...(computerLiveSelect && runHostPrompt && publishedSessionCwd
			? {
					'namzu/computer/live-select': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'screenId', 'prompt', 'livePoint'].includes(key),
							)
						)
							throw new Error('Invalid live screen selection.')
						const screenId = text(params, 'screenId', 256)
						const prompt = text(params, 'prompt', 6 * 241)
						const id = await withReadScope(async (state) => {
							const owner = await liveOwner(params, state)
							if (await state.store.getSession(asSessionId(owner), state.tenantId))
								throw new Error('A saved conversation cannot use this request.')
							return owner
						})
						// Same permission, cancellation and single-turn admission as a normal host
						// prompt, without adding a coordinate field to general ACP prompts.
						return runHostPrompt(id, { permissionMode: 'prompt' }, (request) =>
							computerLiveSelect({ ...request, prompt }, screenId, params.livePoint),
						)
					},
				}
			: {}),
		...(computerLiveInput && publishedSessionCwd
			? {
					'namzu/computer/live-input': async (params: Record<string, unknown>) => {
						try {
							if (
								Object.keys(params).some((key) => !['sessionId', 'screenId', 'input'].includes(key))
							)
								throw new Error('Invalid live input.')
							const screenId = text(params, 'screenId', 256)
							const id = await withReadScope(async (state) => {
								const owner = await liveOwner(params, state)
								if (await state.store.getSession(asSessionId(owner), state.tenantId))
									throw new Error('A saved conversation cannot use this request.')
								return owner
							})
							const cwd = publishedSessionCwd(id)
							if (!cwd) throw new Error('Invalid live input.')
							return await computerLiveInput(id, screenId, params.input, cwd)
						} catch (error) {
							// These checks, and the live input itself, throw only before anything was sent. The
							// send's own failure is an `uncertain` answer, never a throw.
							throw liveInputNotSent(error)
						}
					},
				}
			: {}),
		...(computerLiveEscapes
			? {
					// Asked several times a second while a voice session is live. The live screen's own id is
					// the gate, so no conversation is read for it; the answer is only counts and an age.
					'namzu/computer/live-escapes': async (params: Record<string, unknown>) => {
						const { renew } = params
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'screenId', 'renew'].includes(key),
							) ||
							(renew !== undefined && !(Number.isSafeInteger(renew) && Number(renew) > 0))
						)
							throw new Error('Invalid live screen.')
						let person: LivePersonActivity | undefined
						const escapes = await computerLiveEscapes(
							text(params, 'sessionId', 256),
							text(params, 'screenId', 256),
							(activity) => {
								person = activity
							},
							renew as number | undefined,
						)
						return {
							...(escapes === undefined ? {} : { escapes }),
							...(person ? { person } : {}),
						}
					},
				}
			: {}),
		...(computerLiveStop
			? {
					// Stops a live drag under way, named by the expiry it was sent with, as when the voice reply
					// it belongs to is interrupted. The live screen's own id is the gate; the drag still answers
					// its own request.
					'namzu/computer/live-stop': async (params: Record<string, unknown>) => {
						const { expiresAt } = params
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'screenId', 'expiresAt'].includes(key),
							) ||
							typeof expiresAt !== 'number' ||
							!Number.isSafeInteger(expiresAt)
						)
							throw new Error('Invalid live screen.')
						await computerLiveStop(
							text(params, 'sessionId', 256),
							text(params, 'screenId', 256),
							expiresAt,
						)
						return {}
					},
				}
			: {}),
		...(computerLiveEnd
			? {
					// The live voice session of this screen is over: what is typed into the conversation
					// afterwards is an ordinary turn.
					'namzu/computer/live-end': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'screenId'].includes(key)))
							throw new Error('Invalid live screen.')
						await computerLiveEnd(text(params, 'sessionId', 256), text(params, 'screenId', 256))
						return {}
					},
				}
			: {}),
		...(computerAnswered
			? {
					// The person pressed an answer on a card of a computer session. Nothing is awaited
					// here: the client sends the answer itself right after, and this has to come first.
					'namzu/computer/answered': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => key !== 'sessionId'))
							throw new Error('Invalid computer answer.')
						computerAnswered(text(params, 'sessionId', 256))
						return {}
					},
				}
			: {}),
		...(computerSession && publishedSessionCwd
			? {
					'namzu/computer/session': async (params: Record<string, unknown>) => {
						const { action } = params
						if (action !== 'open' && action !== 'close')
							throw new Error('Invalid computer session action.')
						return withReadScope(async (state) => {
							const id = await liveOwner(params, state)
							if (await state.store.getSession(asSessionId(id), state.tenantId))
								throw new Error('A saved conversation cannot become a computer session.')
							if (
								params.fullAccess !== undefined &&
								(action !== 'open' || params.fullAccess !== true)
							)
								throw new Error('Invalid computer session access.')
							const access = await computerSession(id, action, params.fullAccess === true)
							return {
								sessionId: id,
								ephemeral: true,
								...(access === 'full' ? { fullAccess: true } : {}),
							}
						})
					},
				}
			: {}),
		...(liveInputStatus && liveInput && publishedSessionCwd
			? {
					'namzu/conversations/input/status': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'scopeId'].includes(key)))
							throw new Error('Live input status accepts only sessionId and scopeId.')
						const scopeId = params.scopeId === undefined ? undefined : text(params, 'scopeId')
						return withReadScope(async (state) =>
							liveInputStatus(await liveOwner(params, state), scopeId, state),
						)
					},
					'namzu/conversations/input': async (params: Record<string, unknown>) => {
						const taken = ['sessionId', 'scopeId', 'inputId', 'prompt', 'pasted', 'effort', 'speed']
						if (Object.keys(params).some((key) => !taken.includes(key)))
							throw new Error(
								'Live input accepts only sessionId, scopeId, inputId, prompt, pasted, effort and speed.',
							)
						const settings = liveSettings(params)
						const prompt = text(params, 'prompt', 1_000_000)
						const pasted = livePastedRanges(params.pasted, prompt)
						const input = {
							scopeId: text(params, 'scopeId'),
							inputId: text(params, 'inputId'),
							prompt,
							...(pasted ? { pasted } : {}),
							...settings,
						}
						return withReadScope(async (state) =>
							liveInput(await liveOwner(params, state), input, state),
						)
					},
				}
			: {}),
		...(liveInputWithdraw && publishedSessionCwd
			? {
					'namzu/conversations/input/withdraw': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some((key) => !['sessionId', 'scopeId', 'inputId'].includes(key))
						)
							throw new Error('Withdrawing accepts only sessionId, scopeId and inputId.')
						const input = { scopeId: text(params, 'scopeId'), inputId: text(params, 'inputId') }
						return withReadScope(async (state) =>
							liveInputWithdraw(await liveOwner(params, state), input, state),
						)
					},
				}
			: {}),
		...(turnUndo
			? {
					// Reads hash nothing the status call does not need; only `undo` writes.
					'namzu/turns/undo-status': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'turnIds'].includes(key)))
							throw new Error('Undo status accepts only sessionId and turnIds.')
						const turnIds = params.turnIds === undefined ? undefined : undoTurnIds(params.turnIds)
						return withReadScope(async (state) =>
							turnUndo.status(await ownedSessionIn(params, state), cwd, state, turnIds),
						)
					},
					'namzu/turns/undo-preview': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'turnId', 'alsoUndoLater'].includes(key),
							)
						)
							throw new Error('Undo preview accepts only sessionId, turnId and alsoUndoLater.')
						const turnId = undoTurnId(params)
						const alsoUndoLater = undoFlag(params, 'alsoUndoLater')
						return withReadScope(async (state) =>
							turnUndo.preview(await ownedSessionIn(params, state), cwd, state, turnId, {
								alsoUndoLater,
							}),
						)
					},
					'namzu/turns/undo': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some(
								(key) =>
									!['sessionId', 'turnId', 'planToken', 'resolutions', 'alsoUndoLater'].includes(
										key,
									),
							)
						)
							throw new Error(
								'Undo accepts only sessionId, turnId, planToken, resolutions and alsoUndoLater.',
							)
						const turnId = undoTurnId(params)
						const planToken = text(params, 'planToken', 200)
						const resolutions =
							params.resolutions === undefined ? undefined : undoResolutions(params.resolutions)
						const alsoUndoLater = undoFlag(params, 'alsoUndoLater')
						return withReadScope(async (state) =>
							turnUndo.undo(await ownedSessionIn(params, state), cwd, state, {
								turnId,
								planToken,
								...(resolutions ? { resolutions } : {}),
								...(alsoUndoLater ? { alsoUndoLater } : {}),
							}),
						)
					},
				}
			: {}),
		...(turnUndo?.redoPreview
			? {
					'namzu/turns/redo-preview': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'turnId'].includes(key)))
							throw new Error('Redo preview accepts only sessionId and turnId.')
						const turnId = undoTurnId(params)
						const preview = turnUndo.redoPreview
						return withReadScope(async (state) =>
							preview?.(await ownedSessionIn(params, state), cwd, state, turnId),
						)
					},
					'namzu/turns/redo': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some((key) => !['sessionId', 'turnId', 'planToken'].includes(key))
						)
							throw new Error('Redo accepts only sessionId, turnId and planToken.')
						const turnId = undoTurnId(params)
						const planToken = text(params, 'planToken', 200)
						return withReadScope(async (state) =>
							turnUndo.undo(await ownedSessionIn(params, state), cwd, state, {
								turnId,
								planToken,
								redo: true,
							}),
						)
					},
				}
			: {}),
		...(turnUndo?.rewind
			? {
					'namzu/turns/rewind': async (params: Record<string, unknown>) => {
						const { userOrdinal, expectedText } = params
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'userOrdinal', 'expectedText'].includes(key),
							) ||
							typeof userOrdinal !== 'number' ||
							!Number.isSafeInteger(userOrdinal) ||
							userOrdinal < 0 ||
							typeof expectedText !== 'string'
						)
							throw new Error('Invalid prompt rewind request.')
						const rewind = turnUndo.rewind
						return withReadScope(async (state) =>
							rewind?.(await ownedSessionIn(params, state), cwd, state, userOrdinal, expectedText),
						)
					},
				}
			: {}),
		...(turnUndo?.switchRewind
			? {
					'namzu/conversations/rewind-switch': async (params: Record<string, unknown>) => {
						const { rewindId, restoresSeq } = params
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'rewindId', 'restoresSeq'].includes(key),
							) ||
							typeof rewindId !== 'string' ||
							!rewindId ||
							rewindId.length > 200 ||
							typeof restoresSeq !== 'number' ||
							!Number.isSafeInteger(restoresSeq) ||
							restoresSeq < 1
						)
							throw new Error('Invalid rewind request.')
						const switchRewind = turnUndo.switchRewind
						return withReadScope(async (state) => {
							await switchRewind?.(await ownedSessionIn(params, state), cwd, state, {
								rewindId,
								restoresSeq,
							})
							return {}
						})
					},
				}
			: {}),
		...(turnUndo?.takeBack
			? {
					'namzu/conversations/take-back': async (params: Record<string, unknown>) => {
						const { userOrdinal, expectedText, messageId } = params
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'userOrdinal', 'expectedText', 'messageId'].includes(key),
							) ||
							typeof userOrdinal !== 'number' ||
							!Number.isSafeInteger(userOrdinal) ||
							userOrdinal < 0 ||
							typeof expectedText !== 'string' ||
							(messageId !== undefined && typeof messageId !== 'string')
						)
							throw new Error('Invalid take-back request.')
						const takeBack = turnUndo.takeBack
						return withReadScope(async (state) => {
							await takeBack?.(await ownedSessionIn(params, state), cwd, state, {
								ordinal: userOrdinal,
								content: expectedText,
								...(messageId ? { messageId: messageId as ReplacedUserMessage['messageId'] } : {}),
							})
							return {}
						})
					},
				}
			: {}),
		...(retryStatus && retrySession
			? {
					'namzu/sessions/retry-status': async (params: Record<string, unknown>) =>
						withReadScope(async (state) =>
							retryStatus(await ownedSessionIn(params, state), cwd, state),
						),
					'namzu/sessions/retry': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some(
								(key) =>
									!['sessionId', 'turnId', 'checkpointId', 'options', 'afterOutage'].includes(key),
							) ||
							(params.afterOutage !== undefined && params.afterOutage !== true)
						)
							throw new Error(
								'Retry accepts only the original turn, checkpoint and explicit settings; send a new message after the turn settles.',
							)
						const id = await ownedSession(params)
						const turnId = text(params, 'turnId')
						const checkpointId = text(params, 'checkpointId')
						if (!isEntityId(turnId, 'turn') || !isEntityId(checkpointId, 'checkpoint'))
							throw new Error('Invalid retry turn or checkpoint.')
						// Asked for by the network coming back, not by the person.
						if (params.afterOutage && !claimOutageRetry?.(id, turnId))
							return { stopReason: 'cancelled' as const, reason: 'paused' }
						return retrySession(
							id,
							turnId,
							checkpointId,
							params.options as AcpSessionPromptParams['options'],
						)
					},
				}
			: {}),
		...(repeatFailedPrompt
			? {
					'namzu/sessions/retry-last-turn': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => key !== 'sessionId' && key !== 'options'))
							throw new Error('Retry accepts a conversation and message settings.')
						return repeatFailedPrompt(
							await ownedSession(params),
							params.options as AcpSessionPromptParams['options'],
						)
					},
				}
			: {}),
		...(abandonPaused
			? {
					'namzu/sessions/abandon-paused': async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some(
								(key) => !['sessionId', 'turnId', 'withdrawMessages'].includes(key),
							)
						)
							throw new Error(
								'Closing a paused turn accepts only the conversation, its turn and whether its message goes back to the person.',
							)
						const id = await ownedSession(params)
						const turnId = params.turnId === undefined ? undefined : text(params, 'turnId')
						if (turnId !== undefined && !isEntityId(turnId, 'turn'))
							throw new Error('Invalid turn.')
						if (
							params.withdrawMessages !== undefined &&
							typeof params.withdrawMessages !== 'boolean'
						)
							throw new Error('Invalid choice for the message.')
						return abandonPaused(id, cwd, turnId, {
							withdrawMessages: params.withdrawMessages !== false,
						})
					},
				}
			: {}),
		'namzu/harnesses/list': async (params: Record<string, unknown>) => {
			if (pal())
				return {
					selected: 'namzu',
					locked: true,
					engines: [{ id: 'namzu', label: 'Namzu', available: true }],
				}
			const id = params.sessionId === undefined ? undefined : await ownedReadSession(params)
			const harness = runtime as Partial<CliHarnessRuntime>
			return harness.harnesses
				? harness.harnesses(id)
				: {
						selected: 'namzu',
						locked: false,
						engines: [{ id: 'namzu', label: 'Namzu', available: true }],
					}
		},
		'namzu/harnesses/select': async (params: Record<string, unknown>) => {
			if (pal()) throw new Error('External engines are available in normal conversations only.')
			const harness = runtime as Partial<CliHarnessRuntime>
			if (!harness.selectHarness) throw new Error('Update Namzu to use external engines.')
			const id = await ownedSession(params)
			const engine = text(params, 'engine')
			const select = harness.selectHarness.bind(harness)
			return decidingFor(id, async () => {
				if (
					engine !== 'namzu' &&
					(await withReadScope(async (state) => readCheckoutRecord(sessionDirOf(state, id))))
				)
					throw new Error('Only the Namzu engine can work in a worktree.')
				return select(id, engine)
			})
		},
		'namzu/harnesses/release': async (params: Record<string, unknown>) => {
			const harness = runtime as Partial<CliHarnessRuntime>
			if (!harness.releaseHarness) return { released: false as const }
			await harness.releaseHarness(text(params, 'engine'))
			return { released: true as const }
		},
		'namzu/project/status': () => ({
			cwd,
			trusted: isTrusted(cwd),
			// This engine can give a conversation a worktree of its own.
			...(pal()
				? { pal: pal() }
				: {
						conversationWorktrees: true as const,
						// And list, delete and set up worktrees, and move a conversation into one.
						worktreeManagement: true as const,
					}),
		}),
		...createDesktopPalCommunicationExtensions({ cwd, withState }),
		'namzu/pals/list': () => listPals(),
		'namzu/pals/get': (params: Record<string, unknown>) => getPal(text(params, 'id')),
		'namzu/pals/create': (params: Record<string, unknown>) =>
			createPal({
				name: text(params, 'name', 80),
				...(params.purpose === undefined ? {} : { purpose: params.purpose as string }),
				...(params.model === undefined ? {} : { model: params.model as never }),
				...(params.appearance === undefined ? {} : { appearance: params.appearance as never }),
			}),
		'namzu/pals/update': async (params: Record<string, unknown>) => {
			if (!Number.isSafeInteger(params.expectedRevision) || (params.expectedRevision as number) < 1)
				throw new Error('Invalid Pal revision.')
			const id = text(params, 'id')
			if (pal()?.id === id && (await getCliPalRuntime()).busy(id))
				throw new Error('Stop this Pal’s active work before changing it.')
			return updatePal(id, params.expectedRevision as number, {
				...(params.name === undefined ? {} : { name: params.name as string }),
				...(params.purpose === undefined ? {} : { purpose: params.purpose as string }),
				...(params.model === undefined ? {} : { model: params.model as never }),
				...(params.appearance === undefined ? {} : { appearance: params.appearance as never }),
				...(params.paused === undefined ? {} : { paused: params.paused as boolean }),
			})
		},
		'namzu/pals/delete': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'id' && key !== 'expectedRevision')
			)
				throw new Error('Invalid Pal deletion request.')
			const id = text(params, 'id')
			if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id))
				throw new Error('Invalid Pal id.')
			const expectedRevision = params.expectedRevision as number
			if (
				!Number.isSafeInteger(expectedRevision) ||
				expectedRevision < 1 ||
				!Number.isSafeInteger(expectedRevision + 1)
			)
				throw new Error('Invalid Pal revision.')
			const home = resolveNamzuHome()
			const active = await existingCliPalRuntime()
			const currentPal = palAtWorkspace(cwd, home)
			if (currentPal && currentPal.id !== id)
				throw new Error('This Pal does not own the current workspace.')
			if (active && (active.busy(id) || active.computer(id)))
				throw new Error('Stop this Pal’s active work and computer before deleting it.')
			deletePal(id, expectedRevision, home)
			return { id, deleted: true as const }
		},
		'namzu/pals/computer/status': (params: Record<string, unknown>) =>
			cliPalComputerStatus(ownedPal(params)),
		'namzu/pals/computer/start': (params: Record<string, unknown>) =>
			startCliPalComputer(ownedPal(params)),
		'namzu/pals/computer/stop': (params: Record<string, unknown>) =>
			stopCliPalComputer(ownedPal(params)),
		'namzu/pals/computer/screen': (params: Record<string, unknown>) =>
			cliPalScreen(
				ownedPal(params),
				params.generation === undefined ? undefined : text(params, 'generation', 16),
			),
		'namzu/pals/computer/stream': (params: Record<string, unknown>) =>
			cliPalScreenStream(ownedPal(params), text(params, 'generation', 16)),
		'namzu/pals/computer/take_over': (params: Record<string, unknown>) =>
			takeOverCliPalComputer(ownedPal(params), text(params, 'generation', 16)),
		'namzu/pals/computer/return_control': (params: Record<string, unknown>) =>
			returnCliPalComputerControl(ownedPal(params), text(params, 'generation', 16)),
		'namzu/pals/computer/input': (params: Record<string, unknown>) =>
			executeCliPalComputerInput(
				ownedPal(params),
				text(params, 'generation', 16),
				params.input as PalComputerInput,
			),
		...(palInboxStart
			? {
					'namzu/pals/inbox/status': async (params: Record<string, unknown>) =>
						palInboxStart.status(ownedPal(params)),
					'namzu/pals/inbox/start': async (params: Record<string, unknown>) =>
						palInboxStart.start(ownedPal(params), text(params, 'clickId', 80)),
				}
			: {}),
		'namzu/pals/conversations/claim': async (params: Record<string, unknown>) => {
			if (!isTrusted(cwd)) throw new Error('This Pal workspace is not trusted.')
			return claimPalConversation(cwd, text(params, 'palId'), session(params))
		},
		'namzu/pals/conversations/list': (params: Record<string, unknown>) =>
			listPalConversations(cwd, text(params, 'palId')),
		'namzu/project/trust': async (params: Record<string, unknown>) => {
			if (params.confirmed !== true || text(params, 'cwd', 32768) !== cwd)
				throw new Error('Folder confirmation does not match this project.')
			// The hooks and tool servers the folder's own files declare that the person was shown:
			// trusting approves those, and every other one waits for its own yes.
			const shown = params.approve === undefined ? [] : shownEntries(params.approve)
			// An older Desktop sends no list: for it a yes to the folder is a yes to all it declares now.
			const all = params.approve === undefined && isOlderDesktop(clientOffers)
			const trustedBefore = isTrusted(cwd)
			try {
				trustDir(cwd)
			} catch (error) {
				// The way out Desktop offers: the list is started anew from Settings, keeping the old one.
				if (error instanceof StateFileUnreadableError)
					throw error.withRemedy(DESKTOP_NEW_TRUST_LIST)
				throw error
			}
			if (all || shown.length > 0) {
				const { approveEntriesOnTrust, readFolderEntries } = await import(
					'../config/folder-entries.js'
				)
				const declaredNow = () => {
					try {
						return readFolderEntries({ cwd }, true)
					} catch (error) {
						// Worded so the older Desktop shows it as it is written: it takes a path as it is
						// only between these quotes.
						const file =
							error instanceof ConfigLoadError
								? error.path
								: error instanceof ConfigValueError && error.source.kind === 'file'
									? error.source.path
									: undefined
						const named =
							file === undefined
								? 'the settings of this folder'
								: `the settings in “${file.startsWith(`${cwd}${sep}`) ? relative(cwd, file) : shortHomePath(file)}”`
						throw new Error(`Namzu can’t read ${named}. Fix that, then trust the folder again.`, {
							cause: error,
						})
					}
				}
				try {
					// `off` here is also a no given in the main checkout of this worktree.
					// One that predates setup commands cannot have shown one: it keeps its own yes.
					const declared = all
						? declaredNow().filter(
								(entry) => entry.state !== 'off' && entry.event !== WORKTREE_SETUP_EVENT,
							)
						: shown
					approveEntriesOnTrust({ cwd }, declared)
				} catch (error) {
					// An older Desktop's yes is a yes to the folder and what it declares. Where that cannot
					// be read or saved, a folder it added here is not left trusted with none of it running.
					if (all && !trustedBefore) untrustDir(cwd)
					throw error
				}
			}
			return { cwd, trusted: true }
		},
		'namzu/project/folders': async (params: Record<string, unknown>) => {
			if (text(params, 'cwd', 32768) !== cwd)
				throw new Error('Folder list does not match this project.')
			if (!Array.isArray(params.folders)) throw new Error('Invalid folders.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			const folders = setProjectFolders(cwd, params.folders)
			// Answered once a removed folder is out of reach: the threads paused, their commands over.
			await projectFoldersSettled(cwd)
			// `whole`: this list replaces the one the engine was launched with and reaches open
			// conversations, so the app need not restart it.
			return { cwd, folders, whole: true }
		},
		'namzu/project/untrust': (params: Record<string, unknown>) => {
			if (params.confirmed !== true || text(params, 'cwd', 32768) !== cwd)
				throw new Error('Folder confirmation does not match this project.')
			const result = untrustDir(cwd)
			return { cwd, ...result, trusted: isTrusted(cwd) }
		},
		'namzu/conversations/list': (params: Record<string, unknown> = {}) =>
			withState(async (state) => {
				const currentPal = pal()
				if (currentPal) return listPalConversations(cwd, currentPal.id)
				const afterMs = archiveAfterMs(readArchiveInactive())
				// An app that asks whether there is more says how many rows it shows; one more is read
				// to answer. Without the question the answer is the 100 it always was.
				const asked = params?.moreRow === true
				const wanted =
					asked && Number.isSafeInteger(params.limit)
						? Math.min(Math.max(params.limit as number, 100), LISTING_DEPTH_MAX)
						: 100
				const pool = asked ? await listRecentUpTo(state, wanted + 1) : await listRecent(state, 100)
				const archived = await archiveIdleConversations({
					// Every conversation, not only the rows shown: the longest idle are the oldest.
					candidates: afterMs === undefined ? [] : await listConversationStamps(state, false),
					afterMs,
					now: Date.now(),
					// One no list shows is left alone, or it would turn up among the archived ones.
					archive: async (id) =>
						(await isListedConversation(state, asSessionId(id)))
							? archiveConversationById(id)
							: undefined,
					refused: refusedIdleArchives,
					protect: new Set([
						...(Array.isArray(params?.protect) ? params.protect : []),
						// A task still goes on in these, however long between its runs.
						...continuedConversationIds(schedulePaths(namzuHomePath())),
					]),
				})
				let kept = archived.length === 0 ? pool : pool.filter((row) => !archived.includes(row.id))
				// Rows the sweep took are made up from the older ones, or "no more" would be wrong.
				if (asked && archived.length > 0 && pool.length > wanted)
					kept = await listRecentUpTo(state, wanted + 1)
				const rows = conversationRows(kept.slice(0, wanted))
				// The app may still hold a row it drew earlier for a conversation just archived: naming it
				// lets the app drop that row the way it drops one the person archived. Only an app that asks
				// for these names gets them; an older one would draw each as an empty row.
				const missingDrafts: { id: string; archivedDraftMissing: true }[] = []
				// The bounded archive listing cannot prove deletion. Check the journal itself in
				// this project's storage and preserve drafts whenever absence is uncertain.
				if (Array.isArray(params?.archivedDraftIds)) {
					for (const id of new Set(params.archivedDraftIds.slice(0, 16_384))) {
						if (typeof id !== 'string' || !isEntityId(id, 'session')) continue
						try {
							await lstat(state.paths.sessionLog({ sessionId: asSessionId(id) }))
						} catch (error) {
							if ((error as NodeJS.ErrnoException).code === 'ENOENT')
								missingDrafts.push({ id, archivedDraftMissing: true })
						}
					}
				}
				return [
					...rows,
					...(params?.idleArchivedRows === true
						? archived.map((id) => ({ id, idleArchived: true as const }))
						: []),
					...missingDrafts,
					// Not a conversation: older ones exist beyond those listed.
					...(asked && kept.length > wanted ? [{ id: '', more: true as const }] : []),
				]
			}),
		/** Search names, the person's own words and indexed evidence. Queries and excerpts never enter logs. */
		'namzu/conversations/search': async (params: Record<string, unknown> = {}) => {
			const asked = searchRequest(params, ['query', 'limit', 'offset', 'archived'])
			if (asked.query.length < SEARCH_QUERY_MIN) return { hits: [] }
			return withState(async (state) => (pal() ? { hits: [] } : searchSaved(state, asked)))
		},
		/**
		 * The same search over the saved chats of other folders, for an application that lists a
		 * chat without starting an engine in its folder. Each folder answers under the same trust
		 * rule as its own engine would; one that cannot is named as failed.
		 */
		'namzu/folders/search': async (params: Record<string, unknown> = {}) => {
			const asked = searchRequest(params, ['query', 'limit', 'archived', 'folders'])
			const { folders } = params
			if (
				!Array.isArray(folders) ||
				folders.length > 16_384 ||
				folders.some((folder) => typeof folder !== 'string' || !folder || folder.length > 8_192)
			)
				throw new Error('Name the folders to search.')
			if (asked.query.length < SEARCH_QUERY_MIN) return { folders: [], failed: [] }
			const { read, failed } = await inFolders(folders as string[], (state) =>
				searchSaved(state, asked),
			)
			return {
				folders: read.flatMap(({ folder, value }) =>
					value.hits.length ? [{ folder, hits: value.hits }] : [],
				),
				failed,
			}
		},
		/** When the saved chats of other folders were last used, for a list drawn without them. */
		'namzu/folders/dates': async (params: Record<string, unknown> = {}) => {
			const folders = params?.folders
			if (
				Object.keys(params ?? {}).some((key) => key !== 'folders') ||
				!Array.isArray(folders) ||
				folders.length > 16_384 ||
				folders.some((folder) => typeof folder !== 'string' || !folder || folder.length > 8_192)
			)
				throw new Error('Name the folders to read.')
			const { read } = await inFolders(folders as string[], async (state) =>
				(await state.index.listSessions({ slug: state.slug, rootsOnly: true }))
					.filter((row) => row.projectId === state.projectId)
					.map((row) => ({ id: row.id, updatedAt: row.updatedAt })),
			)
			return { folders: read.map(({ folder, value }) => ({ folder, rows: value })) }
		},
		/** The files the saved chats of these folders produced, from the receipts their logs keep. */
		'namzu/folders/files': async (params: Record<string, unknown> = {}) => {
			const folders = params?.folders
			if (
				Object.keys(params ?? {}).some((key) => key !== 'folders') ||
				!Array.isArray(folders) ||
				folders.length > 16_384 ||
				folders.some((folder) => typeof folder !== 'string' || !folder || folder.length > 8_192)
			)
				throw new Error('Name the folders to read.')
			const { read, failed } = await inFolders(folders as string[], (state, folder) =>
				libraryFiles(state, canonicalProjectPath(folder)),
			)
			return {
				folders: read.flatMap(({ folder, value }) =>
					value.length ? [{ folder, files: value }] : [],
				),
				failed,
			}
		},
		'namzu/folders/markdown': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'folder' && key !== 'sessionId')
			)
				throw new Error('Invalid conversation markdown request.')
			return withFolder(text(params, 'folder', 8_192), async (state) => {
				const id = asSessionId(session(params))
				if (!(await state.store.getSession(id, state.tenantId)))
					throw new Error('This conversation does not belong to this project.')
				return capMarkdown((await conversationMarkdown(state, id)).markdown)
			})
		},
		'namzu/conversations/archived': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'offset' && key !== 'limit')
			)
				throw new Error('Invalid archived conversations request.')
			const offset = pageOffset(params)
			const limit = params.limit === undefined ? 100 : params.limit
			if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
				throw new Error('An archive page contains between 1 and 100 conversations.')
			return withState(async (state) => {
				if (pal()) return []
				return conversationRows(await listArchived(state, limit, offset))
			})
		},
		'namzu/conversations/delete': (params: Record<string, unknown>) => deleteForGood(params, false),
		/** The same removal, for a list of the archive: a conversation restored meanwhile is left. */
		'namzu/conversations/delete_archived': (params: Record<string, unknown>) =>
			deleteForGood(params, true),
		'namzu/conversations/unarchive': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid conversation restore request.')
			return withState(async (state) => {
				if (pal()) throw new Error('A Pal conversation cannot be restored here.')
				const id = asSessionId(await ownedSessionIn(params, state))
				const facts = await readConversationFacts(state, id)
				if (!facts) throw new Error('This conversation has no verified session header.')
				if (!facts.archived) throw new Error('This conversation is not archived.')
				if (!isTrusted(cwd)) throw new Error('Trust this folder before opening its conversations.')
				await unarchiveConversation(state, id)
				return conversationRows([await readRecentConversation(state, id)])[0]
			})
		},
		'namzu/tools/image': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => !['sessionId', 'toolCallId', 'index'].includes(key)))
				throw new Error('Invalid image parameters.')
			const toolCallId = text(params, 'toolCallId')
			const { index } = params
			if (
				/[\p{Cc}]/u.test(toolCallId) ||
				typeof index !== 'number' ||
				!Number.isSafeInteger(index) ||
				index < 0
			)
				throw new Error('Invalid tool image.')
			return withReadScope(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				const { records, messages } = await loadConversationSnapshot(state, id)
				const tool = records.filter(
					(record) => record.type === 'tool_completed' && record.toolUseId === toolCallId,
				)
				const completion = tool.length === 1 ? tool[0] : undefined
				const ref =
					completion?.type === 'tool_completed' && !completion.skipped
						? admitToolImageReferences(completion.attachments)?.find((ref) => ref.index === index)
						: undefined
				const results = messages.filter(
					(message) => message.role === 'tool' && message.toolCallId === toolCallId,
				)
				const result = results.length === 1 ? results[0] : undefined
				const image =
					result?.role === 'tool' && ref ? toolImageAt(result.content, index) : undefined
				if (!image || image.mediaType !== ref?.mediaType || image.size !== ref.size)
					throw new Error('This tool image is unavailable.')
				return { mediaType: image.mediaType, data: image.data }
			})
		},
		'namzu/conversations/attachment': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => !['sessionId', 'messageId', 'index'].includes(key)))
				throw new Error('Invalid attachment parameters.')
			const messageId = text(params, 'messageId')
			const { index } = params
			if (
				/[\p{Cc}]/u.test(messageId) ||
				typeof index !== 'number' ||
				!Number.isSafeInteger(index) ||
				index < 0
			)
				throw new Error('Invalid attachment.')
			return withReadScope(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				const snapshot = await loadConversationSnapshot(state, id)
				const read = (messages: typeof snapshot.messages) => {
					const found = messages.filter(
						(message) => message.role === 'user' && message.id === messageId,
					)
					return readHistoryAttachment(found.length === 1 ? found[0] : undefined, index)
				}
				// After a shortening the model no longer holds the message, but the person still sees it.
				const image =
					read(snapshot.messages) ??
					read((await loadWholeConversation(state, id, snapshot.records))?.messages ?? [])
				if (!image) throw new Error('This attachment is unavailable.')
				return image
			})
		},
		'namzu/tools/output': async (params: Record<string, unknown>) => {
			if (
				Object.keys(params).some(
					(key) => !['sessionId', 'turnId', 'toolCallId', 'byteOffset'].includes(key),
				)
			)
				throw new Error('Invalid output parameters.')
			const turnId = undoTurnId(params)
			const toolCallId = text(params, 'toolCallId')
			if (/[\p{Cc}]/u.test(toolCallId)) throw new Error('Invalid tool call.')
			const byteOffset = params.byteOffset === undefined ? 0 : params.byteOffset
			if (typeof byteOffset !== 'number' || !Number.isSafeInteger(byteOffset) || byteOffset < 0)
				throw new Error('Invalid byte offset.')
			return withReadScope(async (state) => {
				const sessionId = asSessionId(await ownedSessionIn(params, state))
				const journal = await readConversationRecords(state, sessionId, 'tolerant')
				let tool: Extract<SessionRecord, { type: 'tool_completed' }> | undefined
				for (const record of journal?.records ?? []) {
					if (
						record.type === 'tool_completed' &&
						record.turnId === turnId &&
						record.toolUseId === toolCallId &&
						(record.toolName === 'bash' || record.toolName === 'powershell')
					)
						tool = record
				}
				const expired = {
					text: '',
					totalBytes: 0,
					nextByteOffset: null,
					completeness: 'expired' as const,
				}
				if (!tool || tool.skipped) return expired
				const source = createSessionTextEvidenceSource({
					scope: { sessionId, turnId, tenantId: state.tenantId, projectId: state.projectId },
					logPath: conversationLogPath(state, sessionId),
					consistency: 'snapshot',
				})
				try {
					const query = { seq: tool.seq, part: 0, limit: 1 }
					let batch = await source.search(query)
					while (!batch.matches.length && batch.nextCursor) {
						// A bounded index page can end before reaching this record.
						// A refused read with no index progress cannot advance.
						if (!batch.cacheHit && batch.indexedRecords === 0) return expired
						batch = await source.search({ ...query, cursor: batch.nextCursor })
					}
					const match = batch.matches[0]
					if (!match) return expired
					let next: number | null = byteOffset
					let text = ''
					let bytes = 0
					let totalBytes = 0
					let partial =
						/truncated by the sandbox output cap|host output cap|maxBuffer length exceeded/i.test(
							tool.result,
						)
					while (next !== null && bytes < 64 * 1024) {
						const page = await source.read({ address: match.address, byteOffset: next })
						const size = Buffer.byteLength(page.text)
						if (bytes + size > 64 * 1024) break
						text += page.text
						bytes += size
						next = page.nextByteOffset
						totalBytes = page.totalBytes
						partial ||=
							page.retained === 'preview' ||
							(tool.facts?.kind === 'command' && tool.facts.background === true)
					}
					return {
						text,
						nextByteOffset: next,
						totalBytes,
						completeness: partial ? 'partial' : 'full',
					}
				} catch (error) {
					if (error instanceof SessionEvidenceOffsetError) throw error
					return expired
				}
			})
		},
		'namzu/conversations/history': async (params: Record<string, unknown>) => {
			return withReadScope(async (state) => {
				const id = await ownedSessionIn(params, state)
				const ownedPal = Boolean(palAtWorkspace(cwd, state.root))
				if (params.archived !== undefined && typeof params.archived !== 'boolean')
					throw new Error('Invalid archive flag.')
				const before = params.before
				if (
					before !== undefined &&
					(typeof before !== 'number' || !Number.isSafeInteger(before) || before < 0)
				)
					throw new Error('Invalid history position.')
				const snapshot = await loadConversationSnapshot(state, asSessionId(id), { kept: true })
				const verifyArchive = params.archived !== undefined
				if (verifyArchive && (ownedPal || params.archived !== snapshot.facts.archived))
					throw new Error('This conversation’s archive status changed. Search again.')
				const { shown, messages } = await shownConversation(
					state,
					id,
					!ownedPal && params.includeForkPositions === true,
					snapshot,
					ownedPal,
				)
				// One bounded page, the newest or the one that ends before `before`. No row is cut to
				// fit the page: what does not fit is on the page before it.
				const end = before === undefined ? shown.length : Math.min(before, shown.length)
				const page: ReturnType<typeof historyRow>[] = []
				// Asked for by an edit: cut, the person's last message would be saved without its end.
				let lastPrompt = -1
				if (params.fullLastPrompt === true)
					for (let index = shown.length - 1; index >= 0 && lastPrompt < 0; index--)
						if (shown[index]?.role === 'user' && !shown[index]?.hidden) lastPrompt = index
				let start = end
				let remaining = HISTORY_PAGE_CHARS
				while (start > 0 && end - start < HISTORY_PAGE_ROWS) {
					const whole = start - 1 === lastPrompt
					const row = historyRow(shown[start - 1] as (typeof shown)[number], whole)
					// The whole last prompt is taken while the page has any room, however long it is.
					if (row.size > remaining && start < end && !(whole && remaining > 0)) break
					remaining -= row.size
					page.unshift(row)
					start -= 1
				}
				if (start > 0) {
					// A turn split between two pages would lose its work on both.
					const first = page.findIndex((row) => row.starts)
					if (first > 0) {
						page.splice(0, first)
						start += first
					}
				}
				const retained = page.map((row) => ({
					messageId: row.messageId,
					role: row.wire.role,
				}))
				// Asked for when a message is gone back to: why one of these cannot be rewound to.
				const held = snapshot.messages.flatMap((message, at) =>
					message.role === 'user' ? [at] : [],
				)
				const byId = new Map(
					held.flatMap((at) => {
						const id = snapshot.messages[at]?.id
						return id ? [[id as string, at] as const] : []
					}),
				)
				const rows = page.map((row) => {
					// The app reads its pages without positions; a saved message is found by its id.
					const position = row.wire.userOrdinal
					const at =
						position === undefined
							? row.wire.role === 'user' && !row.wire.shortened
								? byId.get(row.wire.messageId ?? '')
								: undefined
							: held[position]
					const refusal =
						at === undefined ? undefined : rewindRefusal(snapshot.messages, snapshot.records, at)
					return refusal ? { ...row.wire, rewindRefusal: refusal } : row.wire
				})
				const partial = start > 0 || page.some((row) => row.wire.clipped)
				// What holds for the conversation now goes with its newest page only.
				const latest = before === undefined
				// What an undo or redo of a rewind left behind says nothing of the conversation now.
				const standing = standingRecords(snapshot.records)
				const stored = ownedPal || !latest ? null : storedContext(standing, messages)
				const cost = stored
					? await readDesktopSavedCost(
							state.paths.sessionLog({ sessionId: asSessionId(id) }),
							snapshot.records,
						).catch(() => undefined)
					: undefined
				const lastTurn = latest ? lastTurnStatus(standing) : undefined
				const started = latest
					? snapshot.records.find((record) => record.type === 'session_started')
					: undefined
				// The worktree the conversation works in, so an app that did not make it shows that
				// folder. An unreadable record is not told here; every open of the conversation says it.
				let worktree: ConversationCheckout | undefined
				if (latest && !ownedPal) {
					try {
						worktree = readCheckoutRecord(sessionDirOf(state, id))
					} catch {
						worktree = undefined
					}
				}
				return {
					...(worktree
						? {
								worktree: {
									label: worktree.label,
									path: worktree.path,
									branch: worktree.branch,
									...(worktree.baseBranch !== undefined ? { baseBranch: worktree.baseBranch } : {}),
								},
							}
						: {}),
					...(verifyArchive
						? {
								conversation: {
									title: displayTitleOf(snapshot.facts),
									updatedAt: snapshot.facts.updatedAt,
									harness: savedHarness(snapshot.facts.started.harness?.engineId),
								},
							}
						: {}),
					messages: rows,
					partial,
					// How many rows stand before these: 0 means the conversation starts here.
					start,
					...(!ownedPal
						? {
								work: {
									...historyWork(
										standing,
										retained,
										{ all: shown, start },
										standing.some(
											(record) =>
												(record.type === 'compaction' &&
													record.strategy !== 'fork' &&
													record.strategy !== EDIT_COMPACTION_STRATEGY) ||
												record.type === 'message_edited',
										),
										recordedJobEnds(snapshot.records, {
											paths: state.paths,
											sessionId: asSessionId(id),
										}),
									),
									...rewindWork(
										// A rewind inside a large copy is placed by what the copy holds.
										snapshot.records.some((record) => record.type === 'conversation_rewind')
											? await withSpilledCopies(state, asSessionId(id), snapshot.records)
											: snapshot.records,
										retained,
										{ all: shown, start },
									),
								},
							}
						: {}),
					// Display reads from the log: no engine is started to answer them.
					...(stored
						? {
								usage: {
									...historyUsage(stored),
									// The ring is measured against the window the conversation is summarised at.
									contextWindowTokens: limitedWindow(
										stored.windowTokens,
										storedLimits(
											id,
											lastStoredModelKey(snapshot.records, messages),
											stored.windowTokens,
										).limits.sizeTokens,
									),
									...cost,
								},
							}
						: {}),
					...(lastTurn ? { lastTurn } : {}),
					...(started?.type === 'session_started' ? { environment: { cwd: started.cwd } } : {}),
				}
			})
		},
		/** One message in full: a page sends only the start of a very long one. */
		'namzu/conversations/message': async (params: Record<string, unknown>) =>
			withReadScope(async (state) => {
				const id = await ownedSessionIn(params, state)
				const messageId = text(params, 'messageId', 512)
				const { shown } = await shownConversation(
					state,
					id,
					false,
					await loadConversationSnapshot(state, asSessionId(id), { kept: true }),
					Boolean(palAtWorkspace(cwd, state.root)),
				)
				const found = shown.find(
					(message) => (message.messageId ?? message.displayId) === messageId,
				)
				if (!found || typeof found.content !== 'string')
					throw new Error('This message is no longer in the conversation.')
				const parts = found.textParts
				const size = parts?.reduce((sum, part) => sum + part.text.length, 0) ?? 0
				return {
					messageId,
					role: found.role,
					text: found.content.slice(0, HISTORY_MESSAGE_CHARS),
					...(parts && size <= HISTORY_MESSAGE_CHARS ? { textParts: parts } : {}),
					...(found.content.length > HISTORY_MESSAGE_CHARS || size > HISTORY_MESSAGE_CHARS
						? { clipped: true as const }
						: {}),
				}
			}),
		'namzu/conversations/archive': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid conversation archive request.')
			const requested = session(params)
			// The sweep of idle ones removes nothing, and an app that then asks for the archive of
			// one it swept archives nothing new: only the archive made here lets a worktree go.
			// One home for the whole request: what is read, archived and released is the same.
			const home = resolveNamzuHome()
			const already = await withState(
				async (state) =>
					(await readConversationFacts(state, asSessionId(requested)))?.archived === true,
				home,
			).catch(() => false)
			const answer = await archiveConversationById(requested, home, true)
			// The conversation is archived by now, so nothing here may fail the answer.
			try {
				await withState(async (state) => {
					const checkout = already
						? undefined
						: readCheckoutRecord(sessionDirOf(state, answer.sessionId))
					if (!checkout) return
					await closedConversation(answer.sessionId, () =>
						releaseCheckout(state, checkout, answer.sessionId),
					)
				}, home)
			} catch (error) {
				cliLogger().warn('The conversation’s worktree was kept', {
					'exception.message': error instanceof Error ? error.message : String(error),
				})
			}
			return answer
		},
		/**
		 * Gives a conversation that has not started a worktree of its own, on the tip of
		 * `baseBranch` or where the worktree settings say. Everything it does from then on
		 * happens there; the project folder is not touched. Asked again, it answers the same.
		 */
		'namzu/conversations/checkout': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some(
					(key) => !['sessionId', 'baseBranch', 'from', 'continue'].includes(key),
				) ||
				(params.continue !== undefined &&
					(params.continue !== true ||
						params.baseBranch !== undefined ||
						params.from !== undefined)) ||
				(params.baseBranch !== undefined &&
					(typeof params.baseBranch !== 'string' ||
						params.baseBranch.length === 0 ||
						params.baseBranch.length > 255)) ||
				(params.from !== undefined &&
					(typeof params.from !== 'string' ||
						!isEntityId(params.from, 'session') ||
						params.baseBranch !== undefined))
			)
				throw new Error('Invalid worktree request.')
			const baseBranch = params.baseBranch as string | undefined
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			if (pal() || isDesktopChatFolder(cwd))
				throw new Error('Only a project’s conversation can work in a worktree.')
			const id = await ownedSession(params)
			const from = params.from as string | undefined
			const continued = params.continue === true
			return decidingFor(id, async () => {
				// A conversation nothing was sent in has no log to resume: after a restart its
				// replacement takes its worktree. The older record stays, for a request still on its way.
				if (from !== undefined)
					return withState(async (state) => {
						const checkout = readCheckoutRecord(sessionDirOf(state, from))
						// Asked for every replacement: the app's own record may be the one that was lost.
						if (!checkout) return null
						for (const either of [from, id])
							if (await state.store.getSession(asSessionId(either), state.tenantId))
								throw new Error('A conversation that has started keeps its folder.')
						await writeCheckoutRecord(sessionDirOf(state, id), checkout)
						return { label: checkout.label, path: checkout.path, branch: checkout.branch }
					})
				if (!(await ownEngine(id))) throw new Error('Only the Namzu engine can work in a worktree.')
				// A server the person ran before the first message runs in the project's folder, which
				// the conversation now leaves: it is stopped, not a reason to refuse the worktree.
				const unsent = await withState(
					async (state) =>
						!(await state.store.getSession(asSessionId(id), state.tenantId)) &&
						!(await conversationCopy(cwd, sessionDirOf(state, id))),
				)
				if (unsent) await stopNamedServers(id)
				return closedConversation(id, () =>
					withState(async (state) => {
						const dir = sessionDirOf(state, id)
						const existing = await conversationCopy(cwd, dir)
						if (existing) return shownCheckout(existing.checkout, existing.folder)
						const started = await state.store.getSession(asSessionId(id), state.tenantId)
						if (started) {
							if (!continued) throw new Error('A conversation that has started keeps its folder.')
							await assertMovable(state, asSessionId(id))
						}
						let prepared: PreparedWorktree | undefined
						const checkout = await createConversationCheckout({
							...checkoutOptions(),
							sessionDir: dir,
							...(baseBranch !== undefined ? { baseBranch } : {}),
							// A conversation that moves keeps what it was working on.
							...(continued ? { fromHead: true as const } : {}),
							prepared: (value) => {
								prepared = value
							},
						})
						const folder = await openConversationCheckout(cwd, checkout)
						if (started) runtime.noteOnNextTurn?.(id, movedIntoWorktreeNote(cwd, folder, prepared))
						else if (prepared && prepared.notes.length > 0)
							runtime.noteOnNextTurn?.(
								id,
								`This conversation works in a new Git worktree. Not everything was carried into it: ${prepared.notes.join(' ')}`,
							)
						return {
							...(await shownCheckout(checkout, folder)),
							...preparedNews(prepared),
						}
					}),
				)
			})
		},
		/** The worktrees Namzu made in this repository, each with what removing it would lose. */
		'namzu/worktrees/list': async (params: Record<string, unknown> = {}) => {
			if (Object.keys(params).length > 0) throw new Error('Invalid worktree request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			return { worktrees: await listWorktrees(cwd) }
		},
		/** Deletes one of those, in the state it was shown in. Branches and conversations stay. */
		'namzu/worktrees/remove': async (params: Record<string, unknown>) => {
			if (
				!params ||
				Object.keys(params).some((key) => key !== 'path' && key !== 'token') ||
				typeof params.path !== 'string' ||
				!params.path ||
				params.path.length > 8192 ||
				typeof params.token !== 'string'
			)
				throw new Error('Invalid worktree request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			const request = { path: params.path, token: params.token }
			const listed = (await listWorktrees(cwd)).find((item) => item.path === request.path)
			// The conversations that work in it are closed first, so none is left holding it.
			let remove = () => deleteListedWorktree(cwd, request)
			for (const id of listed?.conversations ?? []) {
				const inner = remove
				remove = () => closedConversation(id, inner)
			}
			await remove()
			return { removed: true as const }
		},
		/** The command run in each new worktree of this project; with `command`, saves it. */
		'namzu/worktrees/setup': async (params: Record<string, unknown> = {}) => {
			if (
				Object.keys(params).some((key) => key !== 'command') ||
				(params.command !== undefined &&
					(typeof params.command !== 'string' ||
						(params.command.trim() !== '' && setupCommandProblem(params.command) !== undefined)))
			)
				throw new Error('Invalid worktree request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			if (typeof params.command === 'string') await saveFolderSetup(cwd, params.command)
			return readFolderSetup(cwd)
		},
		/** Puts a conversation's missing worktree back on its branch. */
		'namzu/conversations/checkout-restore': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid worktree request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			const id = await ownedSession(params)
			return closedConversation(id, () =>
				withState(async (state) => {
					const checkout = readCheckoutRecord(sessionDirOf(state, id))
					if (!checkout) throw new Error('This conversation has no worktree.')
					let prepared: PreparedWorktree | undefined
					await restoreConversationCheckout(
						{
							...checkoutOptions(),
							prepared: (value) => {
								prepared = value
							},
						},
						checkout,
					)
					return {
						...(await shownCheckout(checkout, await openConversationCheckout(cwd, checkout))),
						...preparedNews(prepared),
					}
				}),
			)
		},
		'namzu/conversations/rename': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId' && key !== 'title') ||
				typeof params.title !== 'string' ||
				params.title.length > 200
			)
				throw new Error('Invalid conversation rename request.')
			const title = params.title
			return withState(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				// A running reply holds the conversation's log, and before the first reply there is no log
				// yet: either way the name is kept and written when a reply ends.
				const unwritten = !(await state.store.getSession(id, state.tenantId))
				const held = runtime.holdName?.(id, title, unwritten ? cwd : undefined) === true
				if (!held) await setTitle(state, id, title)
				const facts = await readConversationRecords(state, id)
				if (held && title.trim() !== '') return { title: title.trim() }
				// An empty name restores the title derived from the first message.
				return { title: facts ? displayTitleOf(facts) : title.trim() }
			})
		},
		...(runtime.goalState && runtime.changeGoal
			? {
					'namzu/goal/get': async (params: Record<string, unknown>) =>
						withState(async (state) => {
							const id = await ownedSessionIn(params, state)
							return (await runtime.goalState?.(id, state)) ?? { goal: null }
						}),
					'namzu/goal/change': async (params: Record<string, unknown>) => {
						const action = GOAL_ACTIONS.find((known) => known === params.action)
						if (!action) throw new Error('Invalid goal request.')
						const words =
							action === 'line' || action === 'replace' || action === 'edit'
								? text(params, 'text', 8_000)
								: ''
						const id = await withReadScope((state) => ownedSessionIn(params, state))
						return (
							(await runtime.changeGoal?.(id, cwd, action, words, AbortSignal.timeout(60_000))) ?? {
								goal: null,
							}
						)
					},
				}
			: {}),
		...(runtime.askSideChat
			? {
					'namzu/side-chat/ask': async (params: Record<string, unknown>) => {
						const id = session(params)
						const requestId = text(params, 'requestId', 64)
						const question = text(params, 'question', SIDE_QUESTION_MAX_CHARS)
						const turns = sideChatTurns(params.turns)
						const history = sideChatTurns(params.history)
						const key = JSON.stringify([id, requestId])
						if (sideChats.has(key)) throw new Error('This side conversation is already answering.')
						const controller = new AbortController()
						sideChats.set(key, controller)
						try {
							await withReadScope((state) => liveOwner(params, state))
							return (
								(await runtime.askSideChat?.(
									id,
									question,
									turns,
									history,
									controller.signal,
									notify
										? (activity) =>
												notify(SIDE_CHAT_ACTIVITY_NOTIFICATION, {
													sessionId: id,
													requestId,
													text: activity,
												})
										: undefined,
									publishedSessionCwd?.(id) ?? cwd,
								)) ?? null
							)
						} finally {
							sideChats.delete(key)
						}
					},
					'namzu/side-chat/cancel': (params: Record<string, unknown>) => {
						const key = JSON.stringify([session(params), text(params, 'requestId', 64)])
						sideChats.get(key)?.abort()
						return null
					},
				}
			: {}),
		/**
		 * A suggested next message after a reply: one small-model request over the last exchange,
		 * made only while the setting is on (the default) and no administrator switched it off.
		 * Nothing to suggest, no small model or a failed request answers null.
		 */
		...(runtime.suggestPrompt
			? {
					[PROMPT_SUGGESTION_METHOD]: async (params: Record<string, unknown>) => {
						if (
							!params ||
							typeof params !== 'object' ||
							Array.isArray(params) ||
							Object.keys(params).some((key) => key !== 'sessionId' && key !== 'turns')
						)
							throw new Error('Invalid prompt suggestion request.')
						const id = session(params)
						const turns = sideChatTurns(params.turns)
						if (turns.length > 2) throw new Error('Invalid prompt suggestion messages.')
						await withReadScope((state) => liveOwner(params, state))
						if (pal() || !isTrusted(cwd) || !promptSuggestionsOn(cwd)) return null
						return (await runtime.suggestPrompt?.(id, turns, AbortSignal.timeout(25_000))) ?? null
					},
				}
			: {}),
		...(runtime.cleanDictation
			? {
					/** Dictated text, tidied; it belongs to no conversation and no folder. */
					[DICTATION_CLEANUP_METHOD]: async (params: Record<string, unknown>) => {
						if (
							!params ||
							typeof params !== 'object' ||
							Array.isArray(params) ||
							Object.keys(params).some((key) => key !== 'text' && key !== 'words') ||
							typeof params.text !== 'string' ||
							!params.text.trim() ||
							Buffer.byteLength(params.text, 'utf8') > DICTATION_CLEANUP_MAX_BYTES ||
							!(params.words === undefined || spellingWords(params.words))
						)
							throw new Error('Invalid dictation clean-up request.')
						const text = await runtime.cleanDictation?.(
							params.text,
							spellingWords(params.words) ? params.words : [],
							AbortSignal.timeout(DICTATION_CLEANUP_DEADLINE_MS),
						)
						return { text: text ?? null }
					},
				}
			: {}),
		/** A name offered while the rename field stands empty; it is saved only if the person saves it. */
		'namzu/conversations/title/suggest': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid title suggestion request.')
			const id = session(params)
			if (pal() || !isTrusted(cwd) || !runtime.suggestTitle) return { title: null }
			const words = await withState(async (state) => {
				const owned = asSessionId(await ownedSessionIn(params, state))
				return ownWordsOfConversation(await loadConversation(state, owned))
			})
			const title = words
				? await runtime.suggestTitle(id, words, AbortSignal.timeout(25_000))
				: undefined
			return { title: title ?? null }
		},
		'namzu/conversations/fork': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some(
					(key) => !['sessionId', 'userOrdinal', 'expectedText'].includes(key),
				)
			)
				throw new Error('Invalid conversation fork request.')
			const { userOrdinal, expectedText } = params
			const before = 'userOrdinal' in params || 'expectedText' in params
			if (
				before &&
				(typeof userOrdinal !== 'number' ||
					!Number.isSafeInteger(userOrdinal) ||
					userOrdinal < 0 ||
					typeof expectedText !== 'string')
			)
				throw new Error('Invalid conversation fork request.')
			return withState(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				if (palAtWorkspace(cwd, state.root)) throw new Error('A Pal conversation cannot be forked.')
				const facts = await readConversationFacts(state, id)
				if (facts?.activeTurn)
					throw new Error('Wait for the current reply to finish before forking this conversation.')
				if (typeof userOrdinal === 'number') {
					const messages = await loadConversation(state, id)
					const selected = messages.filter((message) => message.role === 'user')[userOrdinal]
					if (!selected)
						throw new Error('The selected user message no longer exists in this conversation.')
					if (selected.content !== expectedText) throw new Error(FORK_PROMPT_CHANGED)
					const fork = await forkInWorktree(state, id, (options) =>
						forkConversationBeforeUser(state, id, userOrdinal, selected, options),
					)
					return { id: fork.id, title: fork.title, replied: hasReply(fork.messages) }
				}
				const fork = await forkInWorktree(state, id, (options) =>
					forkConversation(state, id, options),
				)
				return { id: fork.id, title: fork.title }
			})
		},
		/**
		 * Moves a settled conversation to another project's folder: its history is copied there under
		 * a new id with the same name, then the original is archived (kept, never deleted). If the
		 * original cannot be archived the copy is removed again, so a failure changes nothing.
		 */
		'namzu/conversations/move': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId' && key !== 'targetCwd') ||
				typeof params.targetCwd !== 'string' ||
				!params.targetCwd.trim() ||
				params.targetCwd.length > 8192
			)
				throw new Error('Invalid conversation move request.')
			const home = resolveNamzuHome()
			if (pal() || palAtWorkspace(params.targetCwd, home))
				throw new Error('A Pal conversation cannot be moved.')
			const target = canonicalProjectPath(params.targetCwd)
			if (target === cwd) throw new Error('This conversation is already in that project.')
			if (!isTrustedAtStateRoot(target, home))
				throw new Error('Trust the other project’s folder before moving a conversation there.')
			const moved = await withState(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				const facts = await readConversationFacts(state, id)
				if (!facts) throw new Error('This conversation has no verified session header.')
				if (facts.archived) throw new Error('An archived conversation cannot be moved.')
				if (readCheckoutRecord(sessionDirOf(state, id)))
					throw new Error('A conversation with its own worktree cannot be moved.')
				if (facts.activeTurn)
					throw new Error('Wait for the current reply to finish before moving this conversation.')
				const jobs = runtime.jobs(id)
				if (
					!Array.isArray(jobs) ||
					jobs.some((job) => job.status === 'running' || job.recoveryRequired)
				)
					throw new Error('Stop this conversation’s background work before moving it.')
				const destination = await openSessions(target, { stateRoot: state.root })
				try {
					const copy = await forkConversationInto(state, destination, id, { keepTitle: true })
					return { id: copy.id, title: copy.title, from: id, destination }
				} catch (error) {
					closeSessions(destination)
					throw error
				}
			})
			try {
				await archiveConversationById(moved.from)
			} catch (error) {
				try {
					await discardConversation(moved.destination, moved.id)
				} finally {
					closeSessions(moved.destination)
				}
				throw error
			}
			closeSessions(moved.destination)
			return { id: moved.id, title: moved.title }
		},
		'namzu/conversations/markdown': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid conversation markdown request.')
			return withState(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				return capMarkdown((await conversationMarkdown(state, id)).markdown)
			})
		},
		/** What each provider in use says about its account, read again (a request at most once a minute). */
		...(limits
			? {
					[LIMITS_REFRESH_METHOD]: async (params: Record<string, unknown> = {}) => {
						if (
							!params ||
							typeof params !== 'object' ||
							Array.isArray(params) ||
							Object.keys(params).some((key) => key !== 'force') ||
							(params.force !== undefined && typeof params.force !== 'boolean')
						)
							throw new Error('Invalid usage limits request.')
						return limits.refresh(params.force === true ? { force: true } : {})
					},
				}
			: {}),
		/** What the conversations on this machine cost, by day and by model, project or conversation; reads the record, writes nothing. */
		[USAGE_REPORT_METHOD]: async (params?: Record<string, unknown>) => {
			const request = readUsageRequest(params)
			if (!request) throw new Error('Invalid usage report request.')
			return buildUsageReport(request, { home: resolveNamzuHome(), clock: systemClock() })
		},
		/** What could be committed here, with one conversation's changes told apart; reads, writes nothing. */
		[COMMIT_PREVIEW_METHOD]: async (params: Record<string, unknown> = {}) => {
			const sessionId = params?.sessionId
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				!Array.isArray(params.paths) ||
				typeof sessionId !== 'string' ||
				params.paths.length > 5000
			)
				throw new Error('Invalid commit preview request.')
			const folder = await repositoryFolderOf(params)
			const preview = await commit.preview(folder, params.paths, sessionId, {
				others: params.others === true,
				// Only the older Desktop depends on the message here; any other client asks at commit.
				plain: !isOlderDesktop(clientOffers),
			})
			// Where a push would go, for a folder that is a repository (it named its commit).
			return preview.head && isTrusted(cwd)
				? { ...preview, push: await push.status(folder) }
				: preview
		},
		/** Where the branch would be pushed and a pull request opened; reads, writes nothing. */
		[PR_PREVIEW_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid pull request preview request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			return push.preview(await workFolderOf(params.sessionId))
		},
		/** Pushes the branch to where the person was shown, because they pressed to. */
		[PUSH_METHOD]: async (params: Record<string, unknown> = {}) => {
			const target = readPushTarget(params)
			if (!target) throw new Error('Invalid push request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			return push.push(await repositoryFolderOf(params), target)
		},
		/** Pushes what is left and opens the pull request the person asked for. */
		[PR_CREATE_METHOD]: async (params: Record<string, unknown> = {}) => {
			const request = readPrRequest(params)
			if (!request) throw new Error('Invalid pull request request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			const made = await push.create(
				await workFolderOf(params.sessionId),
				request,
				typeof params.sessionId === 'string' ? params.sessionId : undefined,
			)
			// The conversation it was made from links it, as when its reply runs `gh pr create`.
			const link = made.ok && 'url' in made && made.url ? parsePullRequestLink(made.url) : null
			const sessionId = params.sessionId
			if (link && typeof sessionId === 'string' && isEntityId(sessionId, 'session'))
				await withState((state) =>
					linkConversationToPullRequest(state, asSessionId(sessionId), link),
				).catch(() => {
					// A reply holds the log: the request is made either way, and the app keeps its address.
				})
			return made
		},
		/** How linked pull requests stand, asked by their own addresses. */
		[PULL_REQUEST_STATUS_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (!Array.isArray(params.urls)) throw new Error('Invalid pull request status request.')
			return pullRequestStatuses(params.urls)
		},
		/** Commits the confirmed files, writing a blank message first; never pushes. */
		[COMMIT_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (!params || typeof params !== 'object' || Array.isArray(params))
				throw new Error('Invalid commit request.')
			try {
				return {
					ok: true,
					...(await commit.commit(await repositoryFolderOf(params), {
						paths: Array.isArray(params.paths) ? params.paths : [],
						message: params.message,
						fingerprints: params.fingerprints,
						head: params.head,
						staged: params.staged,
						...(typeof params.sessionId === 'string' ? { sessionId: params.sessionId } : {}),
						...(typeof params.instructions === 'string' && params.instructions.trim()
							? { instructions: params.instructions.trim().slice(0, COMMIT_MESSAGE_MAX) }
							: {}),
					})),
				}
			} catch (failure) {
				// A refusal (an untrusted folder, a failing hook, no identity) is an answer with its words.
				if (failure instanceof CommitRefused) return { ok: false, reason: failure.message }
				throw failure
			}
		},
		'namzu/project/git': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid project git request.')
			// Never run git in a folder the person has not trusted: repository config can execute code.
			if (!isTrusted(cwd)) return null
			return projectGit(await workFolderOf(params.sessionId))
		},
		/** The tool servers this project knows and where each stands; reads files, starts nothing. */
		...(pal() ? {} : mcpActions.methods),
		'namzu/mcp/servers': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid connectors request.')
			// A folder nobody trusted reads none of its own files.
			if (!isTrusted(cwd) || pal()) return { servers: [] }
			// A conversation in a worktree starts the servers its own copy declares.
			const folder = await workFolderOf(params.sessionId)
			return listAllMcpServers({
				cwd: folder,
				live: runtime.mcpStatus?.(cwd, folder) ?? {
					connected: [],
					failed: [],
				},
				plugins: pluginConfigFor(folder),
				decorate: (row, spec) => mcpActions.row(row, spec, folder),
			})
		},
		/**
		 * The person's switch for one listed server. It writes the list of switched-off servers and
		 * nothing else: no server is started or contacted. An open conversation is built again for it
		 * at its next message, once it has no background work.
		 */
		'namzu/mcp/set-enabled': async (params: Record<string, unknown>) => {
			if (pal()) throw new Error('Pals do not change the host settings.')
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some(
					(key) => !['name', 'origin', 'enabled', 'own', 'sessionId'].includes(key),
				) ||
				typeof params.enabled !== 'boolean' ||
				(params.own !== undefined && typeof params.own !== 'boolean')
			)
				throw new Error('Choose the connector to turn on or off.')
			const origin = (['your-config', 'this-project', 'project-file', 'plugin'] as const).find(
				(item) => item === params.origin,
			)
			if (!origin) throw new Error('Choose the connector to turn on or off.')
			await switchListedMcpServer({
				// A folder nobody trusted reads none of its own files.
				cwd: isTrusted(cwd) ? await workFolderOf(params.sessionId) : undefined,
				name: text(params, 'name', 64),
				origin,
				on: params.enabled,
				...(params.own === true ? { own: true } : {}),
			})
			return { saved: true }
		},
		/** Which browser the engine would drive here, for the Connected browsers table; launches nothing. */
		'namzu/browser/status': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).length > 0
			)
				throw new Error('Invalid browser status request.')
			if (pal()) throw new Error('Pals do not read the host settings.')
			const saved = new Map(readSettings().settings.map((item) => [item.path, item.value]))
			const choice = <T extends string>(path: string, allowed: readonly T[]): T | undefined =>
				allowed.find((item) => item === saved.get(path))
			const engine = choice('browser.engine', ['auto', 'windows', 'local'] as const)
			const headless = choice('browser.headless', ['auto', 'always', 'never'] as const)
			const { browserStatus } = await import('../browser/status.js')
			return browserStatus({
				enabled: saved.get('browser.enabled') !== false,
				...(engine ? { engine } : {}),
				...(headless ? { headless } : {}),
			})
		},
		/** Stage, install, create and remove skills for the Customize page. */
		...skillActions.methods,
		/** Scheduled jobs for the Scheduled screen: the list, one job, its history, the service. Reads only. */
		...scheduleView.methods,
		/** Pause, resume, run now and delete for the Scheduled screen, through the terminal's own lifecycle functions. */
		...scheduleActions.methods,
		/** What a waiting scheduled run asks, and the person's answer to it. */
		...scheduleAsk.methods,
		...scheduleEdit.methods,
		/** Marketplaces and plugins for the Customize page: read, show, install, update, remove. */
		...pluginActions.methods,
		/** The person's own commands and skills, as `/` lists them; reads files, runs nothing. */
		'namzu/commands/list': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => key !== 'sessionId'))
				throw new Error('Invalid commands request.')
			const id = params.sessionId === undefined ? undefined : await ownedReadSession(params)
			if (pal() || !runtime.listCommands) return { commands: [] }
			// `init`: a submitted `/init` is expanded here into what writes the project's AGENTS.md.
			return { commands: await runtime.listCommands(cwd, id), init: true }
		},
		/** What `@` offers besides files. */
		'namzu/mentions/list': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => key !== 'sessionId'))
				throw new Error('Invalid mentions request.')
			const id = params.sessionId === undefined ? undefined : await ownedReadSession(params)
			const read = runtime.listNamed?.bind(runtime)
			if (pal() || !read) return { agents: [], skills: [], plugins: [], conversations: [] }
			return await withState((state) => read(cwd, id, state))
		},
		/** `/compact`: summarise the conversation now, holding it as a turn does. */
		...(runHostPrompt && runtime.compactConversation
			? {
					'namzu/conversations/compact': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => key !== 'sessionId' && key !== 'instructions'))
							throw new Error('Invalid summary request.')
						const instructions =
							params.instructions === undefined ? undefined : text(params, 'instructions', 4_000)
						if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
						const id = await ownedSession(params)
						let outcome: CompactOutcome = { outcome: 'nothing' }
						const settled = await runHostPrompt(id, undefined, async (request) => {
							const result = await runtime.compactConversation?.(request, instructions)
							if (result) outcome = result.outcome
							return {
								stopReason: 'end_turn',
								...(result?.history ? { history: result.history } : {}),
							}
						})
						if (settled.stopReason === 'cancelled') throw new Error('The summary was stopped.')
						return outcome
					},
				}
			: {}),
		/** The skills this folder's engine finds, names and tiers only; reads files, runs nothing. */
		'namzu/skills/list': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).length > 0
			)
				throw new Error('Invalid skills request.')
			const { listInstalledSkills } = await import('../skills/installed-list.js')
			return { skills: listInstalledSkills({ cwd, includeProject: isTrusted(cwd) && !pal() }) }
		},
		/** Every skill with what the Customize page shows of it: state, place, time, use. Reads files, runs nothing. */
		'namzu/skills/catalog': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).length > 0
			)
				throw new Error('Invalid skills request.')
			if (pal()) throw new Error('Pals do not read the host skills.')
			return { skills: buildSkillCatalog(await catalogOptions()) }
		},
		/** The files in one skill's folder: relative paths and sizes, at most 200. */
		'namzu/skills/files': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some((key) => key !== 'name')
			)
				throw new Error('Invalid skill files request.')
			if (pal()) throw new Error('Pals do not read the host skills.')
			return { files: skillFiles(text(params, 'name', 200), await catalogOptions()) }
		},
		/** One text file of a skill's folder, up to 256 KiB. */
		'namzu/skills/read_file': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some((key) => key !== 'name' && key !== 'path')
			)
				throw new Error('Invalid skill file request.')
			if (pal()) throw new Error('Pals do not read the host skills.')
			return readSkillFile(
				text(params, 'name', 200),
				text(params, 'path', 512),
				await catalogOptions(),
			)
		},
		...createDesktopImportMethods({ pal, isTrusted }),
		/** The tool servers in the user's own config file, as the Settings form edits them. */
		'namzu/mcp/user-servers': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'name') ||
				(params.name !== undefined &&
					(typeof params.name !== 'string' || params.name.length === 0 || params.name.length > 64))
			)
				throw new Error('Invalid connectors request.')
			if (pal()) throw new Error('Pals do not read the host settings.')
			return userServersAnswer(params.name as string | undefined)
		},
		/** Adds a server to the user's file, or changes the command or address of one in it. */
		'namzu/mcp/save-user-server': async (params: Record<string, unknown>) => {
			if (pal()) throw new Error('Pals do not change the host settings.')
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some(
					(key) => !['mode', 'name', 'command', 'args', 'url', 'headers', 'dryRun'].includes(key),
				)
			)
				throw new Error('Saving a connector names only the connector and what it runs or reaches.')
			if (params.mode !== 'add' && params.mode !== 'edit')
				throw new Error('Choose to add or to edit a connector.')
			const args = params.args
			if (
				args !== undefined &&
				(!Array.isArray(args) || args.length > 200 || args.some((arg) => typeof arg !== 'string'))
			)
				throw new Error('The arguments are a list of words.')
			if (params.dryRun !== undefined && typeof params.dryRun !== 'boolean')
				throw new Error('dryRun is true or false.')
			const headers = params.headers
			if (
				headers !== undefined &&
				(typeof headers !== 'object' ||
					headers === null ||
					Array.isArray(headers) ||
					Object.keys(headers).length > 20 ||
					Object.values(headers).some((value) => typeof value !== 'string' || value.length > 200))
			)
				throw new Error('Headers are names with a value written as an environment reference.')
			const input = {
				...(typeof params.command === 'string' ? { command: params.command } : {}),
				...(args ? { args: args as string[] } : {}),
				...(typeof params.url === 'string' ? { url: params.url } : {}),
				...(headers ? { headers: headers as Record<string, string> } : {}),
			}
			const name = text(params, 'name', 64)
			// A dry run says whether the change would be taken, and writes nothing.
			if (params.dryRun === true) checkUserMcpServerSave(params.mode, name, input)
			else saveUserMcpServer(params.mode, name, input)
			return userServersAnswer()
		},
		'namzu/mcp/remove-user-server': async (params: Record<string, unknown>) => {
			if (pal()) throw new Error('Pals do not change the host settings.')
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some((key) => key !== 'name')
			)
				throw new Error('Removing a connector names only the connector.')
			removeUserMcpServer(text(params, 'name', 64))
			return userServersAnswer()
		},
		/**
		 * What runs by itself in this folder: every hook from the config files, plugins, skills and
		 * agent files, with its state and where it came from. Reads files only. A folder nobody
		 * trusted is described too, as what would start once it is trusted: nothing of it is executed
		 * or imported, and no plugin module is loaded.
		 */
		'namzu/hooks/list': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid hooks request.')
			const { describeFolderHooks } = await import('../config/hooks-report.js')
			return describeFolderHooks({
				cwd: await workFolderOf(params.sessionId),
				trusted: isTrusted(cwd),
			})
		},
		/**
		 * The person's answer for entries of the folder's own files, as `namzu/hooks/list` showed
		 * them: `run` approves, `off` turns off. Conversations started from now on follow it.
		 */
		'namzu/hooks/answer': async (params: Record<string, unknown> = {}) => {
			const answer = params.answer
			if (params.confirmed !== true || (answer !== 'run' && answer !== 'off'))
				throw new Error('Invalid hooks answer.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			const { answerFolderEntries } = await import('../config/folder-entries.js')
			answerFolderEntries(
				{ cwd: await workFolderOf(params.sessionId) },
				answer,
				shownEntries(params.entries),
			)
			return { answered: true }
		},
		/** Approves servers `.mcp.json` declared, as they were listed, the way `namzu mcp approve` does. */
		'namzu/mcp/approve': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Object.keys(params).some((key) => key !== 'servers' && key !== 'sessionId')
			)
				throw new Error('Approving connectors names only the connectors.')
			if (!isTrusted(cwd) || pal()) throw new Error('Trust this folder first.')
			const shown = params.servers
			if (!Array.isArray(shown) || shown.length === 0 || shown.length > 64)
				throw new Error('Choose the connectors to approve.')
			const checked = shown.map((item) => {
				const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
				return { name: text(row, 'name', 64), fingerprint: text(row, 'fingerprint', 128) }
			})
			const folder = await workFolderOf(params.sessionId)
			const approved = await approveListedAnyMcpServers({
				cwd: folder,
				plugins: pluginConfigFor(folder),
				shown: checked,
			})
			// A plugin server just approved starts in the conversations that are open now.
			runtime.syncPluginServers?.(cwd)
			return { approved }
		},
		'namzu/project/pr': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid project pull request request.')
			// gh runs git, and repository config can execute code in a folder nobody trusted.
			if (!isTrusted(cwd)) return { pr: null }
			return projectBranchPr(await workFolderOf(params.sessionId))
		},
		/** The local branches, for the branch menu under the message box. */
		[BRANCHES_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid branches request.')
			if (!isTrusted(cwd)) return null
			const folder = await workFolderOf(params.sessionId)
			return withStartsFrom(await projectBranches(folder), folder)
		},
		/** Whether a new conversation can be given a worktree, without listing any branch. */
		[WORKTREE_BASE_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid worktree request.')
			if (!isTrusted(cwd)) return null
			const folder = await workFolderOf(params.sessionId)
			return withStartsFrom(await worktreeBase(folder), folder)
		},
		/** Switch to a branch, or create one and switch: only from the state the person was shown. */
		[SWITCH_BRANCH_METHOD]: async (params: Record<string, unknown> = {}) => {
			const from = params?.from as Record<string, unknown> | undefined
			const named = (value: unknown) => value === null || typeof value === 'string'
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some(
					(key) => !['branch', 'create', 'from', 'sessionId'].includes(key),
				) ||
				typeof params.branch !== 'string' ||
				params.branch.length === 0 ||
				params.branch.length > 255 ||
				typeof params.create !== 'boolean' ||
				!from ||
				!named(from.branch) ||
				!named(from.commit) ||
				(from.changes !== undefined && typeof from.changes !== 'string')
			)
				throw new Error('Invalid switch request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			return switchProjectBranch(
				await workFolderOf(params.sessionId),
				params as unknown as Parameters<typeof switchProjectBranch>[1],
			)
		},
		/** The failing checks and unresolved review comments, read when the person asks. */
		[PR_REVIEW_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId' && key !== 'number') ||
				(params.number !== undefined &&
					(!Number.isSafeInteger(params.number) || (params.number as number) <= 0))
			)
				throw new Error('Invalid pull request review request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			return projectPrReview(
				await workFolderOf(params.sessionId),
				undefined,
				params.number as number | undefined,
			)
		},
		/** One press of the person's on their pull request: ready, merge, reply, resolve, review. */
		[PR_ACTION_METHOD]: async (params: Record<string, unknown> = {}) => {
			const request = params && typeof params === 'object' ? readPrAction(params) : undefined
			if (!request) throw new Error('Invalid pull request action.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			return projectPrAction(await workFolderOf(params.sessionId), request)
		},
		/**
		 * The Browser pane's "Auto-verify changes", kept in the project's own server file. Without
		 * `on` it is read; a file it cannot be written to answers why.
		 */
		'namzu/project/auto-verify': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId' && key !== 'on') ||
				(params.on !== undefined && typeof params.on !== 'boolean')
			)
				throw new Error('Invalid auto-verify request.')
			if (pal() || !isTrusted(cwd)) return null
			const folder = await workFolderOf(params.sessionId)
			const { LAUNCH_FILE, autoVerifyOf, setAutoVerify } = await import(
				'../integrations/dev-servers/launch-file.js'
			)
			if (params.on === undefined) return { on: await autoVerifyOf(folder) }
			try {
				await setAutoVerify(folder, params.on)
			} catch {
				return {
					on: await autoVerifyOf(folder),
					reason: `Not saved. Check that ${LAUNCH_FILE} exists and is not a link.`,
				}
			}
			return { on: params.on }
		},
		/** What a review of the chosen target sends: the terminal's `/review`, asked from Desktop. */
		'namzu/project/review': async (params: Record<string, unknown> = {}) => {
			const target = params?.target as Record<string, unknown> | undefined
			if (
				!target ||
				Object.keys(params).some((key) => key !== 'target' && key !== 'sessionId') ||
				!(
					target.kind === 'uncommitted' ||
					(target.kind === 'branch' &&
						typeof target.branch === 'string' &&
						target.branch.length > 0 &&
						target.branch.length <= 255) ||
					(target.kind === 'commit' && typeof target.sha === 'string')
				)
			)
				throw new Error('Invalid review request.')
			if (!isTrusted(cwd)) return { reason: 'Trust this folder first.' }
			const { reviewRequest } = await import('../tui/review-request.js')
			return reviewRequest(
				await workFolderOf(params.sessionId),
				target as unknown as ReviewTarget,
				{
					trusted: (folder) => isTrusted(folder),
				},
			)
		},
		/** The repositories among the work folder and the added ones, for Changes to choose between. */
		[REPOSITORIES_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId')
			)
				throw new Error('Invalid project repositories request.')
			if (!isTrusted(cwd)) return { repositories: [] }
			await projectFoldersSettled(cwd).catch(() => undefined)
			return {
				repositories: await projectRepositories(
					cwd,
					await workFolderOf(params.sessionId),
					projectGit,
				),
			}
		},
		'namzu/project/changes': async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => key !== 'sessionId' && key !== 'folder')
			)
				throw new Error('Invalid project changes request.')
			// Same rule as project/git: repository config can execute code in an untrusted folder.
			if (!isTrusted(cwd)) return null
			return projectChanges.changes(await repositoryFolderOf(params))
		},
		'namzu/project/diff': async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => !['path', 'sessionId', 'folder'].includes(key)) ||
				typeof params.path !== 'string'
			)
				throw new Error('Invalid project diff request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder before reading its changes.')
			return projectChanges.diff(await repositoryFolderOf(params), params.path)
		},
		[BLAME_METHOD]: async (params: Record<string, unknown>) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => !['path', 'sessionId', 'folder'].includes(key)) ||
				typeof params.path !== 'string'
			)
				throw new Error('Invalid project blame request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder before reading its history.')
			return projectBlame(await repositoryFolderOf(params), params.path)
		},
		/** The staged and the unstaged changes apart, each file with what a write would check. */
		[INDEX_CHANGES_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some((key) => !['scope', 'sessionId', 'folder'].includes(key)) ||
				(params.scope !== 'staged' && params.scope !== 'unstaged')
			)
				throw new Error('Invalid staged changes request.')
			if (!isTrusted(cwd)) return null
			return indexChanges(await repositoryFolderOf(params), params.scope)
		},
		[INDEX_DIFF_METHOD]: async (params: Record<string, unknown> = {}) => {
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some(
					(key) => !['scope', 'path', 'sessionId', 'folder'].includes(key),
				) ||
				(params.scope !== 'staged' && params.scope !== 'unstaged')
			)
				throw new Error('Invalid staged diff request.')
			if (!isTrusted(cwd)) throw new Error('Trust this folder before reading its changes.')
			return indexDiff(await repositoryFolderOf(params), params.scope, params.path)
		},
		/** Stage, unstage, revert or take a revert back: one file or one block, as the person saw it. */
		[CHANGE_METHOD]: async (params: Record<string, unknown> = {}) => {
			const action = params?.action
			if (
				!params ||
				typeof params !== 'object' ||
				Array.isArray(params) ||
				Object.keys(params).some(
					(key) =>
						!['action', 'path', 'fingerprint', 'hunk', 'undo', 'sessionId', 'folder'].includes(key),
				) ||
				(action !== 'stage' && action !== 'unstage' && action !== 'revert' && action !== 'undo') ||
				(params.hunk !== undefined && !Number.isSafeInteger(params.hunk))
			)
				throw new Error('Invalid change request.')
			if (!isTrusted(cwd)) return { ok: false, reason: 'Trust this folder first.' }
			const { sessionId: _session, folder: _folder, ...change } = params
			return changeProjectFile(
				await repositoryFolderOf(params),
				change as unknown as Parameters<typeof changeProjectFile>[1],
			)
		},
		'namzu/tasks/list': async (params: Record<string, unknown>) => {
			return withReadScope(async (state) => {
				const id = asSessionId(await ownedSessionIn(params, state))
				let records: Awaited<ReturnType<typeof readConversationTasks>>
				try {
					records = await readConversationTasks({
						root: state.root,
						paths: state.paths,
						tenantId: state.tenantId,
						sessionId: id,
					})
				} catch {
					throw new Error('Task list unavailable; its records could not be read completely.')
				}
				const tasks = records.map((task) => ({
					taskId: task.id,
					subject: task.subject,
					status: task.status,
					blockedBy: [...task.blockedBy],
					...(task.owner === undefined ? {} : { owner: task.owner }),
					...(task.activeForm ? { activeForm: task.activeForm } : {}),
				}))
				return { tasks }
			})
		},
		'namzu/providers/status': async (params: Record<string, unknown>) => {
			const id = params.sessionId === undefined ? undefined : await ownedReadSession(params)
			const raw = await runtime.providerStatus(id)
			// A Pal keeps its own model: Auto is never offered inside one.
			const { auto: _auto, ...withoutAuto } = (raw ?? {}) as Record<string, unknown>
			const status = pal() ? withoutAuto : raw
			const model = id ? undefined : pal()?.model
			if (!model) return status
			return {
				...(status as Record<string, unknown>),
				selected: {
					id: model.provider,
					model: model.model,
				},
			}
		},
		'namzu/providers/models': (params: Record<string, unknown>) => {
			const provider = text(params, 'provider')
			if (params.sessionId === undefined) return runtime.models(provider)
			session(params)
			return ownedReadSession(params).then((id) => runtime.models(provider, id))
		},
		'namzu/providers/settings': async (params: Record<string, unknown>) =>
			runtime.modelSettings(
				text(params, 'provider'),
				text(params, 'model'),
				params.sessionId === undefined ? undefined : await ownedReadSession(params),
			),
		'namzu/plugins/list': async (params: Record<string, unknown>) => {
			const id = params.sessionId === undefined ? undefined : await ownedReadSession(params)
			if (pal())
				return {
					plugins: [],
					live: false,
					canChange: false,
					notice: 'Host plugins are not inherited by Pals.',
				}
			return shownPlugins(await runtime.plugins(cwd, id))
		},
		'namzu/plugins/set_enabled': async (params: Record<string, unknown>) => {
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			if (typeof params.enabled !== 'boolean') throw new Error('Invalid plugin choice.')
			return shownPlugins(
				await runtime.setPluginEnabled(
					await ownedSession(params),
					text(params, 'name'),
					params.enabled,
					cwd,
					params.save === true,
				),
			)
		},
		'namzu/providers/select': async (params: Record<string, unknown>) => {
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			await runtime.selectProvider(
				await ownedSession(params),
				text(params, 'provider'),
				params.model === undefined ? undefined : text(params, 'model'),
			)
			return { selected: true }
		},
		'namzu/providers/select_auto': async (params: Record<string, unknown>) => {
			if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
			if (!runtime.selectAuto) throw new Error('Auto is not available here.')
			await runtime.selectAuto(await ownedSession(params))
			return { selected: true }
		},
		...(pal()
			? {}
			: {
					...createProviderSignInMethods(
						undefined,
						// An open conversation may hold the account just signed out of. The sign-ins
						// changed, so it is built again at its next message.
						Object.fromEntries(
							Object.entries(providerSignOutDrivers).map(([provider, signOut]) => [
								provider,
								() => {
									signOut()
									void runtime.refreshProviders(true).catch(() => undefined)
								},
							]),
						),
						clientOffers,
					),
					...createCustomEndpointMethods(() => runtime.refreshProviders()),
					...createDecisionMethods({ ...(notify ? { notify } : {}) }),
				}),
		'namzu/providers/connections': async () => {
			const answer = await runtime.providerConnections()
			// An app that cannot finish Microsoft's sign-in is told so in the row, not left to a sign-in
			// it would start and never complete.
			if (pal() || clientOffers(MICROSOFT_SIGN_IN_CAPABILITY)) return answer
			return {
				...answer,
				providers: answer.providers.map((row) =>
					row.id === 'm365copilot' && row.state !== 'connected'
						? { ...row, help: UPDATE_DESKTOP_FOR_M365 }
						: row,
				),
			}
		},
		'namzu/providers/save_key': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => !['provider', 'apiKey'].includes(key)))
				throw new Error('Saving a key accepts only the provider and the key.')
			return runtime.saveProviderKey(text(params, 'provider'), text(params, 'apiKey', 4096))
		},
		'namzu/config/get': () => {
			if (pal()) throw new Error('Pals do not read the host settings.')
			// Only a read carries the merged list: it loads the settings files again.
			return { ...hostSettings(), deniedComputerApps: deniedComputerApps() }
		},
		// The merged list alone, for an app that shares or records the screen.
		'namzu/computer/denied-apps': () => {
			if (pal()) throw new Error('Pals do not read the host settings.')
			return { file: userConfigPath(), deniedComputerApps: deniedComputerApps() }
		},
		'namzu/config/set': (params: Record<string, unknown>) => {
			if (pal()) throw new Error('Pals do not change the host settings.')
			if (Object.keys(params).some((key) => !['path', 'value', 'dryRun'].includes(key)))
				throw new Error('A setting change names only the setting and its value.')
			if (params.dryRun !== undefined && typeof params.dryRun !== 'boolean')
				throw new Error('dryRun is true or false.')
			if (params.dryRun === true) {
				checkSetting({ path: text(params, 'path'), value: params.value })
				return hostSettings()
			}
			writeSetting({ path: text(params, 'path'), value: params.value })
			return hostSettings()
		},
		// An app that says nothing, as every app before this one, refreshes after a sign-in and for
		// other reasons alike: what each open conversation would use now is compared instead.
		'namzu/providers/refresh': (params: Record<string, unknown>) =>
			runtime.refreshProviders(typeof params?.signedIn === 'boolean' ? params.signedIn : undefined),
		'namzu/providers/remove_key': async (params: Record<string, unknown>) =>
			runtime.removeProviderKey(text(params, 'provider')),
		'namzu/providers/test': async (params: Record<string, unknown>) =>
			runtime.testProvider(text(params, 'provider')),
		/** Where this conversation's context window goes; null until the engine has reported one. */
		'namzu/session/context': async (params: Record<string, unknown>) => {
			const request = readContextRequest(params)
			const id = await ownedReadSession({ sessionId: request.sessionId })
			return contextReport(id, request.detail)
		},
		/** Keeps the size the conversation's model is summarised at, and answers with the new report. */
		...(runtime.setAutoCompact
			? {
					[SET_AUTO_COMPACT_REQUEST]: async (params: Record<string, unknown>) => {
						const request = readSetAutoCompactRequest(params)
						if (pal()) throw new Error('This conversation has no summary size to pick.')
						const id = await ownedSession({ sessionId: request.sessionId })
						await runtime.setAutoCompact?.(id, request.provider, request.model, request.value)
						return contextReport(id, 'full')
					},
				}
			: {}),
		/**
		 * The mode of the conversation's running turn, changed now: the next call it makes is
		 * decided under the new mode. A mode the settings close is refused with its reason.
		 */
		...(runtime.setPermissionMode
			? {
					'namzu/session/set-permission-mode': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'mode'].includes(key)))
							throw new Error('Setting the mode accepts only sessionId and mode.')
						const mode = text(params, 'mode')
						if (!isPermissionMode(mode)) throw new Error('Invalid permission mode.')
						return (runtime.setPermissionMode as NonNullable<CliAcpRuntime['setPermissionMode']>)(
							await ownedSession(params),
							mode,
						)
					},
				}
			: {}),
		...(runtime.openThreads
			? {
					[THREADS_OPEN_METHOD]: async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'permissionMode'].includes(key)))
							throw new Error('Opening threads accepts only sessionId and permissionMode.')
						if (!isTrusted(cwd)) throw new Error('Trust this folder first.')
						const mode =
							params.permissionMode === undefined ? undefined : text(params, 'permissionMode')
						if (mode !== undefined && !isPermissionMode(mode))
							throw new Error('Invalid permission mode.')
						return {
							opened: await runtime.openThreads?.(await ownedSession(params), cwd, mode),
						}
					},
				}
			: {}),
		/** The person's answer to a question the agent asked; see `acp-desktop-question.ts`. */
		...(runtime.answerQuestion
			? {
					[ANSWER_QUESTION_METHOD]: async (params: Record<string, unknown>) => {
						if (
							Object.keys(params).some((key) => !['sessionId', 'requestId', 'answer'].includes(key))
						)
							throw new Error('Answering a question accepts only sessionId, requestId and answer.')
						const sessionId = await ownedSession(params)
						const result = await runtime.answerQuestion?.(
							sessionId,
							text(params, 'requestId'),
							params.answer,
						)
						return { answered: true, ...result }
					},
				}
			: {}),
		/** The person took a browser's click-and-type yes back; the engine asks again. */
		...(runtime.revokeBrowserGrant
			? {
					'namzu/session/revoke-browser': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'app'].includes(key)))
							throw new Error('Revoking a browser accepts only sessionId and app.')
						const app = text(params, 'app')
						if (app.length > 120) throw new Error('Invalid application.')
						return {
							revoked: (
								runtime.revokeBrowserGrant as NonNullable<CliAcpRuntime['revokeBrowserGrant']>
							)(await ownedSession(params), app),
						}
					},
				}
			: {}),
		/** What the desktop keeps as allowed for this conversation; the whole list, every time. */
		...(runtime.holdAllows
			? {
					'namzu/session/conversation-allows': async (params: Record<string, unknown>) => {
						if (Object.keys(params).some((key) => !['sessionId', 'allows'].includes(key)))
							throw new Error('Keeping allowances accepts only sessionId and allows.')
						const allows = readHeldAllows(params.allows, builtinCommandArguments())
						// Each request carries the whole list, so only the last one received may land:
						// finding the session takes a while, and a slow older list would bring back
						// what a newer one took away.
						const order = Symbol()
						latestAllows.set(params.sessionId, order)
						const sessionId = await ownedSession(params)
						if (latestAllows.get(params.sessionId) === order)
							(runtime.holdAllows as NonNullable<CliAcpRuntime['holdAllows']>)(sessionId, allows)
						return { held: allows.length }
					},
				}
			: {}),
		'namzu/agents/list': (params: Record<string, unknown>) =>
			withAgents(params, 'list', async (id, history) => {
				const saved = await history.list()
				const live = runtime.liveAgents?.(id) ?? []
				return {
					...saved,
					live: live.flatMap((child) =>
						child.sessionId || child.toolUseId
							? [
									{
										sessionId: child.sessionId,
										toolUseId: child.toolUseId,
										status: child.status,
										running: child.completedAt === undefined,
										activity: child.latestActivity?.slice(0, 240),
										...(child.latestTool ? { latestTool: child.latestTool.slice(0, 120) } : {}),
										...(child.description ? { title: child.description.slice(0, 200) } : {}),
										...(child.model ? { model: child.model } : {}),
										...(child.tokens !== undefined ? { tokens: child.tokens } : {}),
										...(child.toolCalls !== undefined ? { toolCalls: child.toolCalls } : {}),
										...(child.startedAt !== undefined ? { startedAt: child.startedAt } : {}),
										...(child.completedAt !== undefined ? { completedAt: child.completedAt } : {}),
										...(child.stoppedBy ? { stoppedBy: child.stoppedBy } : {}),
										// Failed rows that only paused: the agent kept what it did.
										...(child.paused !== undefined ? { pausedCause: child.paused } : {}),
										...(child.waiting ? { waiting: child.waiting } : {}),
										...(child.unopened ? { unopened: true } : {}),
										...child.threadFields,
									},
								]
							: [],
					),
					agents: saved.agents.map((child) => ({
						...child,
						status: live.find((row) => row.sessionId === child.sessionId)?.status ?? child.status,
					})),
				}
			}),
		'namzu/agents/read': (params: Record<string, unknown>) =>
			withAgents(params, 'read', async (id, history) => {
				const childText = text(params, 'childSessionId')
				// A thread the app was relaunched under has no live conversation: its record names the
				// one it worked in (or, for an older record, the saved agent that matches it), and that
				// transcript is read like any other agent's. A record with no conversation to read is
				// shown from what it saved: the brief it was given and the result it left.
				const savedThread = childText.startsWith(THREAD_ONLY_PREFIX)
					? runtime.savedThread?.(id, childText.slice(THREAD_ONLY_PREFIX.length))
					: undefined
				if (childText.startsWith(THREAD_ONLY_PREFIX) && !savedThread)
					throw new Error('This thread is not part of the open project.')
				const linkedId = savedThread
					? (savedThread.sessionId ??
						linkedThreadSession(
							(await history.list().catch(() => ({ agents: [] }))).agents,
							savedThread,
						))
					: undefined
				const linkedTranscript =
					savedThread && linkedId && isEntityId(linkedId, 'session')
						? await history.transcript(asSessionId(linkedId)).catch(() => undefined)
						: undefined
				// What the thread did in a worktree of its own, shown beside its transcript.
				const copies = (params.cursor as number | undefined)
					? undefined
					: await runtime.threadCopies?.(id, childText)
				if (savedThread && !linkedTranscript) {
					const saved = savedThread
					return {
						...(copies ? { copies } : {}),
						messages: [
							{
								role: 'user' as const,
								text: saved.prompt.slice(0, 4_000),
								messageId: 'thread-brief',
							},
							...(saved.result
								? [
										{
											role: 'assistant' as const,
											text: saved.result.slice(0, 4_000),
											messageId: 'thread-result',
										},
									]
								: []),
						],
						work: historyWork([], []),
						running: false,
						task: saved.prompt.slice(0, 16_000),
						status: saved.status,
						title: saved.title.slice(0, 200),
						...(saved.model ? { model: saved.model } : {}),
						startedAt: saved.startedAt,
						completedAt: saved.updatedAt,
						stats: { toolCalls: 0, tokens: saved.tokens, durationMs: 0 },
						replayed: true,
					}
				}
				const child = asSessionId(linkedId ?? childText)
				const { messages, records } = linkedTranscript ?? (await history.transcript(child))
				const messageTime = recordedMessageTimes(records)
				const display = messages.flatMap((message) => {
					if (
						(message.role !== 'assistant' &&
							(message.role !== 'user' ||
								(message.source &&
									(message.source.type !== 'runtime-context' ||
										message.source.kind !== 'steering')))) ||
						(message.role === 'assistant' && message.content === null && message.toolCalls?.length)
					)
						return []
					const phase = message.role === 'assistant' ? storedAssistantPhase(message) : undefined
					const time = messageTime(message.id, message.role)
					// The reply's public parts, sent only whole and within this view's budget.
					const textParts = message.role === 'assistant' ? storedTextParts(message) : undefined
					const whole =
						textParts && textParts.reduce((sum, part) => sum + part.text.length, 0) <= 4_000
					return [
						{
							role: message.role,
							text:
								typeof message.content === 'string'
									? typedWords(message.content).slice(0, 4_000)
									: '[Media message]',
							messageId: message.id,
							...(phase ? { phase } : {}),
							...(whole ? { textParts } : {}),
							...(time ? { time } : {}),
						},
					]
				})
				// What a thread's record says it left (a cut-off thread's stop, a failure) closes the
				// transcript when the thread's own last words do not already say it.
				const left = savedThread?.result?.slice(0, 4_000)
				if (left && !(display.at(-1)?.text.trim() ?? '').startsWith(left.trim()))
					display.push({
						role: 'assistant',
						text: left,
						messageId: 'thread-result' as MessageId,
					})
				const live = runtime.liveAgents?.(id)?.find((row) => row.sessionId === child)
				// The task the child was given: its first message, which the list above leaves out.
				const first = messages.find((message) => message.role === 'user' && !message.source)
				const task =
					first && typeof first.content === 'string' ? first.content.slice(0, 16_000) : undefined
				// A thread's first message holds Namzu's framing around what the project chat wrote: the
				// marked task is sent on its own, from the whole message, so a long goal cannot cut it off.
				const whole =
					first && typeof first.content === 'string' ? threadTaskOf(first.content) : undefined
				// A closed thread the person wrote to carries their words in its brief: they are sent
				// apart and shown under the task. No row is added to the list, whose messages the
				// saved work hangs on.
				// A thread that could not go on in its earlier conversation says so where it is read.
				if (whole?.includes(STARTED_AFRESH))
					display.unshift({
						role: 'assistant',
						text: AFRESH_NOTICE,
						messageId: 'thread-afresh' as MessageId,
					})
				const carried = whole === undefined ? undefined : carriedWords(whole)
				const threadTask = (carried?.task ?? whole)?.slice(0, 16_000)
				const threadWords = carried?.words.slice(0, 4_000)
				const start = (params.cursor as number | undefined) ?? 0
				const rows = display.slice(start, start + 50)
				const end = start + rows.length
				return {
					messages: rows,
					work: historyWork(
						records,
						rows,
						{ all: display, start },
						false,
						recordedJobEnds(records),
					),
					running: live !== undefined && live.completedAt === undefined,
					...(end < display.length ? { nextCursor: end } : {}),
					...(start === 0 && task ? { task } : {}),
					...(start === 0 && threadTask ? { threadTask } : {}),
					...(start === 0 && threadWords ? { threadWords } : {}),
					...(copies ? { copies } : {}),
					...(live
						? {
								status: live.status,
								...(live.description ? { title: live.description.slice(0, 200) } : {}),
								...(live.model ? { model: live.model } : {}),
								...(live.startedAt !== undefined ? { startedAt: live.startedAt } : {}),
								...(live.runStartedAt !== undefined
									? { runStartedAt: live.runStartedAt, activeBeforeMs: live.activeBeforeMs ?? 0 }
									: {}),
								...(live.completedAt !== undefined ? { completedAt: live.completedAt } : {}),
								...(live.stoppedBy ? { stoppedBy: live.stoppedBy } : {}),
								stats: {
									toolCalls: live.toolCalls ?? 0,
									tokens: live.tokens ?? 0,
									// Active time: a continued agent counts the runs it worked, not the wait between them.
									durationMs:
										(live.activeBeforeMs ?? 0) +
										Math.max(
											0,
											(live.completedAt ?? Date.now()) -
												(live.runStartedAt ?? live.startedAt ?? Date.now()),
										),
								},
							}
						: {
								replayed: true,
								// A thread read after a relaunch carries what its record and its own log hold.
								...(savedThread
									? {
											status: savedThread.status,
											title: savedThread.title.slice(0, 200),
											...(savedThread.model || threadModelOf(records)
												? { model: savedThread.model ?? threadModelOf(records) }
												: {}),
											startedAt: savedThread.startedAt,
											completedAt: savedThread.updatedAt,
											stats: threadStatsOf(records, savedThread.tokens),
										}
									: {}),
							}),
				}
			}),
		'namzu/agents/send': (params: Record<string, unknown>) =>
			withAgents(params, 'send', async (id) => {
				const message = typeof params.message === 'string' ? params.message.trim() : ''
				if (message.length < 1 || message.length > 16_000)
					throw new Error('A message to an agent must be 1 to 16000 characters.')
				if (!runtime.messageAgent) throw new Error('This engine cannot message an agent.')
				const receipt = await runtime.messageAgent(id, text(params, 'childSessionId'), message)
				return { accepted: true, kind: receipt.kind }
			}),
		'namzu/agents/stop': (params: Record<string, unknown>) =>
			withAgents(params, 'stop', async (id) => ({
				stopped: runtime.stopAgent?.(id, text(params, 'childSessionId')) ?? false,
			})),
		/** Pauses or resumes one project thread; `changed` is false when the child is not a thread or is held by the project. */
		'namzu/agents/pause': (params: Record<string, unknown>) =>
			withAgents(params, 'pause', async (id) => {
				if (typeof params.paused !== 'boolean') throw new Error('Say whether to pause or resume.')
				const changed =
					(await runtime.setThreadPaused?.(id, text(params, 'childSessionId'), params.paused)) ??
					false
				return { changed, paused: changed ? params.paused : !params.paused }
			}),
		// Workflow runs: read like background jobs, stopped by the person's own click.
		'namzu/workflows/list': async (params: Record<string, unknown>) => {
			const id = await ownedReadSession(params)
			const open = await runtime.workflowRuns?.(id)
			if (open) return { runs: open }
			// No engine session is open for this conversation (the app was just started): its
			// saved runs are read from their journals, and one that never finished says so.
			return withReadScope(async (state) => ({
				runs: (
					await listWorkflowRuns(
						join(state.paths.sessionDir({ sessionId: asSessionId(id) }), 'runs'),
					).catch(() => [])
				).map((view) => projectWorkflowRun(view)),
			}))
		},
		'namzu/workflows/stop': async (params: Record<string, unknown>) => ({
			stopped: runtime.stopWorkflow?.(await ownedSession(params), workflowRunId(params)) ?? false,
		}),
		'namzu/workflows/skip': async (params: Record<string, unknown>) => {
			const index = params.index
			if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 1)
				throw new Error('Invalid agent.')
			return {
				skipped:
					runtime.skipWorkflowAgent?.(await ownedSession(params), workflowRunId(params), index) ??
					false,
			}
		},
		/**
		 * The project's development servers, as the Browser pane works them: where each stands, run
		 * one, stop one, read its output. Null where the project runs none from here.
		 */
		'namzu/dev-servers/list': async (params: Record<string, unknown>) => {
			devServerRequest(params, [])
			if (pal() || !isTrusted(cwd)) return null
			const id = await ownedReadSession(params)
			const listed = await runtime.devServers?.list(id)
			if (listed !== undefined) return listed
			// Nothing has opened the conversation yet, so none of its servers runs.
			const { stoppedServers } = await import('../integrations/dev-servers/servers.js')
			return stoppedServers(await workFolderOf(id))
		},
		'namzu/dev-servers/run': async (params: Record<string, unknown>) => {
			devServerRequest(params, ['name', 'permissionMode'])
			const mode = params.permissionMode === undefined ? undefined : text(params, 'permissionMode')
			if (mode !== undefined && !isPermissionMode(mode)) throw new Error('Invalid permission mode.')
			if (pal() || !runtime.devServers) throw new Error('No development server can run here.')
			await runtime.devServers.run(await ownedSession(params), cwd, text(params, 'name'), mode)
			return {}
		},
		'namzu/dev-servers/stop': async (params: Record<string, unknown>) => {
			devServerRequest(params, ['name'])
			await runtime.devServers?.stop(await ownedSession(params), text(params, 'name'))
			return {}
		},
		/** Stops the servers of a conversation nobody has looked at for a while; what each was. */
		'namzu/dev-servers/rest': async (params: Record<string, unknown>) => {
			devServerRequest(params, [])
			return { servers: (await runtime.devServers?.rest(await ownedSession(params))) ?? [] }
		},
		/** Starts one of those again, asking nobody, for the person who came back to its page. */
		'namzu/dev-servers/wake': async (params: Record<string, unknown>) => {
			devServerRequest(params, ['name', 'port', 'digest', 'approved', 'permissionMode'])
			const mode = params.permissionMode === undefined ? undefined : text(params, 'permissionMode')
			if (mode !== undefined && !isPermissionMode(mode)) throw new Error('Invalid permission mode.')
			const { port } = params
			if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535)
				throw new Error('Invalid development server request.')
			const rested = {
				name: text(params, 'name'),
				port,
				digest: text(params, 'digest'),
				...(params.approved === true ? { approved: true as const } : {}),
			}
			if (pal() || !runtime.devServers) return { started: false }
			return {
				started: await runtime.devServers.wake(await ownedSession(params), cwd, rested, mode),
			}
		},
		'namzu/dev-servers/log': async (params: Record<string, unknown>) => {
			devServerRequest(params, ['name'])
			if (pal()) return null
			return (
				(await runtime.devServers?.output(await ownedReadSession(params), text(params, 'name'))) ??
				null
			)
		},
		/**
		 * The servers the project's own files tell of, found without asking a model. Nothing is run.
		 */
		'namzu/dev-servers/detect': async (params: Record<string, unknown>) => {
			devServerRequest(params, [])
			if (pal() || !runtime.devServers || !isTrusted(cwd)) return null
			const folder = await workFolderOf(await ownedReadSession(params))
			const { findDevServers } = await import('../integrations/dev-servers/detect.js')
			return {
				candidates: (await findDevServers(folder)).map((found) => ({
					name: found.name,
					command: found.argv.join(' '),
					port: found.port,
					...(found.framework ? { framework: found.framework } : {}),
				})),
			}
		},
		/** Writes one of those into the project's server file; starting it is a request of its own. */
		'namzu/dev-servers/add': async (params: Record<string, unknown>) => {
			devServerRequest(params, ['name'])
			const name = text(params, 'name')
			if (pal() || !runtime.devServers || !isTrusted(cwd))
				throw new Error('No development server can run here.')
			const folder = await workFolderOf(await ownedSession(params))
			const { findDevServers } = await import('../integrations/dev-servers/detect.js')
			// What is written is what the files say now, not what the application was last told.
			const found = (await findDevServers(folder)).find((each) => each.name === name)
			if (!found) return { ok: false, reason: 'write-failed' }
			const { addLaunchEntry } = await import('../integrations/dev-servers/launch-file.js')
			const reason = await addLaunchEntry(folder, found)
			return reason ? { ok: false, reason } : { ok: true }
		},
		'namzu/jobs/list': async (params: Record<string, unknown>) =>
			runtime.jobs(await ownedReadSession(params)),
		'namzu/jobs/read': async (params: Record<string, unknown>) =>
			runtime.readJob(await ownedReadSession(params), text(params, 'jobId')),
		'namzu/jobs/stop': async (params: Record<string, unknown>) =>
			runtime.stopJob(await ownedSession(params), text(params, 'jobId')),
		'namzu/jobs/background': async (params: Record<string, unknown>) => ({
			moved: runtime.backgroundForeground?.(await ownedSession(params)) ?? 0,
		}),
		/** The person's own `!` command; it starts no turn, the app sends what comes back. */
		'namzu/shell/run': async (params: Record<string, unknown>) => {
			if (Object.keys(params).some((key) => !['sessionId', 'command', 'runId'].includes(key)))
				throw new Error('Invalid command request.')
			if (pal() || !runtime.runShell) throw new Error('No command can be run here.')
			const command = text(params, 'command', 50_000)
			const runId = text(params, 'runId')
			// The conversation is looked up by the run itself: a stop sent right behind this
			// request must find it.
			return await runtime.runShell(
				cwd,
				async () => (params.sessionId === undefined ? undefined : await ownedReadSession(params)),
				{ command, runId },
			)
		},
		'namzu/shell/stop': async (params: Record<string, unknown>) => {
			runtime.stopShell?.(text(params, 'runId'))
			return {}
		},
	}
}
