import { createHash } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'
import type { Span } from '@opentelemetry/api'
import type { AuthorizationGate } from '../../authorization/gate.js'
import { unknownProgramInLine } from '../../authorization/program.js'
import { withShellSession } from '../../authorization/shell-session-state.js'
import { type SkillGrantSet, compileSkillGrant } from '../../authorization/skill-grant.js'
import { toolInputForDisplay } from '../../bridge/acp/connector-call.js'
import { STOPPED_CALL_ADVICE } from '../../compaction/dangling.js'
import { extractFromToolCall, extractFromToolResult } from '../../compaction/extractor.js'
import type { WorkingStateManager } from '../../compaction/manager.js'
import { recordRestorable } from '../../compaction/restore.js'
import { GENAI, NAMZU } from '../../constants/telemetry/index.js'
import type { PluginLifecycleManager } from '../../plugin/lifecycle.js'
import { buildProbeContext } from '../../probe/context.js'
import { ProbeVetoError } from '../../probe/errors.js'
import { probe as defaultProbeRegistry } from '../../probe/registry.js'
import type { ProbeEnforcement } from '../../probe/registry.js'
import { genericPrimary } from '../../registry/tool/presentation.js'
import { ToolResultHalted } from '../../registry/tool/screen.js'
import { isExcludedCommandLine } from '../../sandbox/excluded-commands.js'
import type { ActivityStore } from '../../store/activity/memory.js'
import {
	effectiveBashWorkingDirectory,
	physicalWorkdir,
	pinBashWorkdir,
	pinBashWorkingDirectory,
} from '../../tools/builtins/bash-cwd.js'
import { BashTool } from '../../tools/builtins/bash.js'
import { BROWSER_ACT_TOOL_NAME, BROWSER_TOOL_NAME } from '../../tools/builtins/browser.js'
import { fingerprintContent } from '../../tools/builtins/content-fingerprint.js'
import { EditTool } from '../../tools/builtins/edit.js'
import { withoutCdToCurrent } from '../../tools/builtins/leading-cd.js'
import { PowerShellTool } from '../../tools/builtins/powershell.js'
import { ReadFileTool } from '../../tools/builtins/read-file.js'
import { RUN_CODE_TOOL_NAME } from '../../tools/builtins/run-code.js'
import { WriteFileTool } from '../../tools/builtins/write-file.js'
import { effectivePowerShellWorkingDirectory } from '../../tools/carried-directory.js'
import { sandboxShellSpawn, withoutBashStartup } from '../../tools/command-shell.js'
import { ASK_USER_QUESTION_TOOL_NAME } from '../../tools/coordinator/ask-user-question.js'
import { isAlwaysDestructive } from '../../tools/defineTool.js'
import { createFileReadTracker } from '../../tools/file-read-tracker.js'
import {
	isAllowedFile,
	pathOutsideRoots,
	resolveWithinAnyReal,
	toolRoots,
} from '../../tools/paths.js'
import { resolveJobOutput, resolveRetainedOutput } from '../../tools/retained-output.js'
import { toolImageReferences, toolShowsImages } from '../../tools/tool-images.js'
import { isTrustedReadOnly } from '../../tools/trusted-read-only.js'
import { type ToolManager, screenStoppedResult } from '../../toolsets/manager.js'
import type { ToolSourceRef } from '../../toolsets/types.js'
import type { ToolResultGuardrailSpec } from '../../types/guardrail/index.js'
import type {
	LaunchedScript,
	ToolCallDeclined,
	ToolCallEscalation,
} from '../../types/hitl/index.js'
import type { SessionId, ToolUseId, TurnId } from '../../types/ids/index.js'
import type { InvocationState } from '../../types/invocation/index.js'
import {
	type Message,
	type ToolCall,
	type ToolMessage,
	type ToolResultContent,
	type ToolResultOutcome,
	type ToolRevealReceipt,
	createToolMessage,
	escapeNoticeFrame,
} from '../../types/message/index.js'
import {
	PLAN_MODE_REFUSAL,
	PLAN_MODE_REFUSAL_WITH_PLAN_FILE,
	type PermissionMode,
	STRICT_MODE_REFUSAL,
	nestedCallModeRefusal,
} from '../../types/permission/index.js'
import type { PluginHookPermission, PluginHookResult } from '../../types/plugin/index.js'
import type { ChatCompletionResponse } from '../../types/provider/index.js'
import type { Sandbox } from '../../types/sandbox/index.js'
import type { AuditEventInput } from '../../types/session/audit.js'
import { cancelCauseOf, keepsCommands } from '../../types/session/cancel-cause.js'
import type { SessionRecord } from '../../types/session/records.js'
import type { CompletedToolRecord } from '../../types/session/tool-execution.js'
import type {
	FileReadTracker,
	PreparedToolExecution,
	RequestToolPause,
	ShellDialect,
	SkillHooksRecordFact,
	SkillRegistryRef,
	ToolCallView,
	ToolContext,
	ToolDefinition,
	ToolDispatchOptions,
	ToolFacts,
	ToolHandoff,
	ToolOutputWindow,
	ToolProgressDetails,
	ToolResult,
} from '../../types/tool/index.js'
import type { RepairToolCall } from '../../types/tool/repair.js'
import { abortReasonText } from '../../utils/abort.js'
import { awaitWithAbort } from '../../utils/await-with-abort.js'
import { type BackoffPolicy, backoffWithJitter, sleep } from '../../utils/backoff.js'
import { toErrorMessage } from '../../utils/error.js'
import { generateToolCallId } from '../../utils/id.js'
import type { Logger } from '../../utils/logger.js'
import { offerMayChange, readPrintedOutput } from '../../utils/printed-output.js'
import { compressShellOutput } from '../../utils/shell-compress.js'
import { parseStructuredResultJson } from '../../utils/structured-result-json.js'
import { ensureScratchpadDirectory } from '../../utils/temp.js'
import { type BackgroundJobRegistry, type JobProcess, bindOwner } from '../jobs/registry.js'
import {
	AUTO_REVIEW_BLOCKED_PREFIX,
	AUTO_REVIEW_UNAVAILABLE_PREFIX,
	autoReviewRefusalLine,
} from './auto-review/feedback.js'
import { gitStatusForLine } from './auto-review/git-status.js'
import {
	type ScriptEvidence,
	analyzeLaunches,
	analyzePowerShellLaunches,
	changedSinceRead,
	readLaunchedScripts,
} from './auto-review/script-evidence.js'
import { NOT_RUN_BEHIND_QUESTION, callsBehindQuestion } from './behind-question.js'
import { DECLINED_TOOL_CALL_FEEDBACK } from './declined.js'
import { type BatchDetach, stillRunningResult } from './detached-calls.js'
import { isExecutionBarrier } from './execution-barrier.js'
import { expandCallPathVariable } from './executor/path-variables.js'
import {
	type ToolAdmissionHost,
	formatFailedToolOutput,
	hookNote,
	isUnregistered,
	prepareDirectCall,
	runPreToolHook,
	unknownToolMessage,
} from './executor/tool-call-admission.js'
import {
	type FileEvidence,
	describeVisibleFileEvidence,
	visibleFileEvidence,
} from './file-evidence-context.js'
import { seedObservationLedger } from './file-evidence-seed.js'
import { DEFAULT_TOOL_RESULT_GUARDRAILS } from './guardrail-presets.js'
import {
	declaredWriteEscalation,
	powershellEscalations,
	protectedRoots,
	shellEscalations,
} from './path-escalation.js'
import type { ToolResultObservation } from './project-instructions.js'
import { isRepeatRefusal } from './repeat-call.js'
import { CLASSIFY_NESTED_REFUSAL, allowedCallTooWide } from './review-policy.js'
import { savedPresentation } from './saved-presentation.js'
import {
	type ReplySoFar,
	type StreamingAdmit,
	type StreamingStarts,
	actsBeforeReplyEnds,
	startsBeforeReplyEnds,
} from './streaming-starts.js'
import { ToolCallBudget, assertMaxToolCalls } from './tool-call-budget.js'
import {
	DEFAULT_MAX_TOOL_OUTPUT_CHARS,
	DEFAULT_MAX_TOOL_OUTPUT_CHARS_PER_MESSAGE,
	RICH_WITHHELD_MARKER,
	type RetainedOutputRoutes,
	type ToolOutputBudgetResult,
	applyToolOutputBudget,
	describeDroppedContent,
	fitResultsToMessageBudget,
	measureContentBytes,
} from './tool-output-budget.js'
import { APPROVAL_NOT_COMPLETED, STOPPED_BEFORE_START, UNANSWERED_REFUSALS } from './unanswered.js'

export type { EmitEvent } from './events.js'
import type { EmitEvent, SessionEventDraft } from './events.js'

/** Input and identity needed by the shared direct/nested safety checks. */
type PreparedSafetyCall = Pick<PreparedDirectCall, 'kind' | 'toolName' | 'input'>

export type PreparedDirectCall =
	| {
			readonly kind: 'ready'
			readonly toolCall: ToolCall
			readonly toolName: string
			readonly input: unknown
			readonly prepared: PreparedToolExecution
			readonly hook?: PreToolHookNotes
	  }
	| {
			readonly kind: 'legacy'
			readonly toolCall: ToolCall
			readonly toolName: string
			readonly input: unknown
			readonly inputFailure?: CompletedToolRecord['inputFailure']
			readonly hook?: PreToolHookNotes
	  }
	| {
			readonly kind: 'synthetic'
			readonly toolCall: ToolCall
			readonly toolName: string
			readonly input: unknown
			readonly message: string
			readonly isError: boolean
			readonly inputFailure?: CompletedToolRecord['inputFailure']
			readonly skipped?: true
			/** Why it never ran, as a kind; see `ToolFacts`. */
			readonly facts?: ToolFacts
	  }

/**
 * Executor-owned, single-use preparation of one provider tool-call batch.
 *
 * Consumers may inspect `reviewCalls`; only the creating executor can consume
 * the opaque call preparations. This keeps schema transforms, plugin rewrites,
 * authorization and execution on one value instead of reparsing between them.
 */
export interface PreparedToolBatch {
	readonly reviewCalls: readonly {
		readonly id: string
		readonly name: string
		readonly input: unknown
		/** What the prepared value reaches past the turn's boundary; see `ToolCallSummary.escalation`. */
		readonly escalation?: ToolCallEscalation
		/** What a `pre_tool_use` hook asked for this call's approval; see `ToolCallSummary.hookPermission`. */
		readonly hookPermission?: PluginHookPermission
		/** The call writes inside the session's scratch folder; see `ToolCallSummary.scratchpadWrite`. */
		readonly scratchpadWrite?: true
	}[]
}

interface OwnedPreparedToolBatch extends PreparedToolBatch {
	readonly calls: ReadonlyMap<string, PreparedDirectCall>
	readonly escalations: ReadonlyMap<string, ToolCallEscalation>
	readonly scratchpadWrites: ReadonlySet<string>
}

/** A call that came after a question, answered without running. */
function behindQuestionPreparation(
	toolCall: ToolCall,
): Extract<PreparedDirectCall, { kind: 'synthetic' }> {
	let input: unknown
	try {
		input = JSON.parse(toolCall.function.arguments || '{}')
	} catch {
		input = toolCall.function.arguments
	}
	return {
		kind: 'synthetic',
		toolCall,
		toolName: toolCall.function.name,
		input,
		message: NOT_RUN_BEHIND_QUESTION,
		isError: false,
		skipped: true,
	}
}

/**
 * A nested call cannot open a review from inside the tool that issued it, so
 * a hook that asked for a person to approve it can only be answered with a
 * refusal. Silence would run the call the hook wanted a person to see.
 */
function askedNestedMessage(toolName: string, outcome: PreToolHookOutcome): string | undefined {
	if (outcome.kind !== 'continue' || outcome.permission?.decision !== 'ask') return undefined
	return `Blocked: a hook asked that a person approve "${toolName}", and an approval cannot be requested from inside another tool. Call it directly.`
}

function assertUniqueToolCallIds(toolCalls: readonly ToolCall[]): void {
	const seen = new Set<string>()
	for (const [index, toolCall] of toolCalls.entries()) {
		if (seen.has(toolCall.id)) {
			throw new Error(
				`Provider returned duplicate tool call id "${toolCall.id}" at batch index ${index}; the batch is refused because review, denial and result ownership require one unique id per call.`,
			)
		}
		seen.add(toolCall.id)
	}
}

type PreparedNestedCall =
	| {
			readonly kind: 'ready'
			readonly input: unknown
			readonly prepared: PreparedToolExecution
	  }
	| { readonly kind: 'legacy'; readonly input: unknown }
	| {
			readonly kind: 'synthetic'
			readonly input: unknown
			readonly message: string
			readonly isError: boolean
			readonly skipped?: true
	  }

/**
 * Default per-tool deadline. Long enough for a real build or test run,
 * short enough that a wedged tool does not hold a turn open indefinitely.
 * A tool that legitimately runs longer declares its own `timeoutMs`.
 */
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000

/**
 * Cap on tools executing at once within a single batch.
 *
 * `executeBatch` used to `Promise.all` an unbounded fan-out, so a model
 * emitting fifty parallel reads opened fifty file handles and fifty
 * activity records at once. The serial chain is unaffected — it is
 * already one-at-a-time by construction.
 */
export const DEFAULT_TOOL_CONCURRENCY = 8

/** Maximum UTF-8 size of one ephemeral tool-progress update. */
const MAX_TOOL_PROGRESS_BYTES = 8 * 1024

/** A visible marker: this event is a display projection, not durable output. */
const TOOL_PROGRESS_OMISSION = '… '

function boundedToolProgress(message: string): string {
	if (Buffer.byteLength(message, 'utf8') <= MAX_TOOL_PROGRESS_BYTES) return message

	const tailBudget = MAX_TOOL_PROGRESS_BYTES - Buffer.byteLength(TOOL_PROGRESS_OMISSION, 'utf8')
	let low = 0
	let high = message.length
	while (low < high) {
		const middle = Math.floor((low + high) / 2)
		if (Buffer.byteLength(message.slice(middle), 'utf8') > tailBudget) low = middle + 1
		else high = middle
	}
	// Do not turn the low half of a retained surrogate pair into U+FFFD.
	if (
		low > 0 &&
		low < message.length &&
		message.charCodeAt(low) >= 0xdc00 &&
		message.charCodeAt(low) <= 0xdfff &&
		message.charCodeAt(low - 1) >= 0xd800 &&
		message.charCodeAt(low - 1) <= 0xdbff
	) {
		low += 1
	}
	return `${TOOL_PROGRESS_OMISSION}${message.slice(low)}`
}

/**
 * Latest-state publisher for one tool call.
 *
 * `ToolContext.report()` is synchronous by contract, while host event
 * listeners may be arbitrarily slow. Starting one promise per report makes a
 * chatty tool an unbounded allocation source. Progress is state rather than a
 * transcript, so one in-flight update plus the latest pending update is the
 * complete useful working set; intermediate states may be replaced.
 */
class ToolProgressPublisher {
	private pending:
		| (ToolProgressDetails & {
				readonly message: string
				readonly fraction?: number
		  })
		| undefined
	private draining: Promise<void> | null = null
	private accepting = true

	constructor(
		private readonly emitEvent: EmitEvent,
		private readonly base: Omit<
			Extract<SessionEventDraft, { type: 'tool_progress' }>,
			'message' | 'fraction' | 'outputLines' | 'output' | 'ended'
		>,
	) {}

	report(message: string, fraction?: number, details?: ToolProgressDetails): void {
		if (!this.accepting) return
		this.pending = {
			message,
			childSessionId: details?.childSessionId,
			childStatus: details?.childStatus,
			...(details?.output ? { output: details.output } : {}),
			...(details?.ended ? { ended: details.ended } : {}),
			...(fraction !== undefined ? { fraction: Math.min(1, Math.max(0, fraction)) } : {}),
			...(details?.outputLines !== undefined && Number.isFinite(details.outputLines)
				? { outputLines: Math.max(0, Math.floor(details.outputLines)) }
				: {}),
		}
		this.startDrain()
	}

	async close(): Promise<void> {
		this.accepting = false
		this.startDrain()
		while (this.draining) await this.draining
	}

	private startDrain(): void {
		if (this.draining || !this.pending) return
		const current = this.drain()
		this.draining = current
		void current.finally(() => {
			if (this.draining !== current) return
			this.draining = null
			// A report can land after the final loop check but before this
			// settlement callback. It is still an accepted update and must be
			// drained even when close() has since stopped new reports.
			this.startDrain()
		})
	}

	private async drain(): Promise<void> {
		while (this.pending) {
			const update = this.pending
			this.pending = undefined
			// A progress observer is diagnostic. Its failure cannot become a tool
			// failure, and report() never hands a rejection back to the tool.
			await this.emitEvent({
				...this.base,
				message: boundedToolProgress(update.message),
				...(update.childSessionId ? { childSessionId: update.childSessionId } : {}),
				...(update.childStatus ? { childStatus: update.childStatus } : {}),
				...(update.output ? { output: update.output } : {}),
				...(update.ended ? { ended: update.ended } : {}),
				...(update.fraction !== undefined ? { fraction: update.fraction } : {}),
				...(update.outputLines !== undefined ? { outputLines: update.outputLines } : {}),
			}).catch(() => {})
		}
	}
}

/**
 * How long a stop waits for what should answer at once: the answer of a command
 * that was handed over, and the screens over what a stopped call had printed.
 */
const STOP_ANSWER_GRACE_MS = 5_000

/** `work`, or nothing when it has not settled in time. */
async function settledWithin<T>(
	work: Promise<T>,
	ms: number,
): Promise<{ readonly value: T } | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			work.then((value) => ({ value })),
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), ms)
			}),
		])
	} finally {
		clearTimeout(timer)
	}
}

/** What a call that was made by another one tells its maker about a stop. */
interface StopListener {
	changing(): void
	moved(jobId: string): void
	printed(toolName: string, output: string): void
}

/** The tail of each stream a command or a program printed, as one text. */
function printedText(printed: ToolOutputWindow | undefined): string {
	if (!printed) return ''
	return [printed.stdout, printed.stderr]
		.flatMap((stream) => [
			stream.omitted > 0 ? `[${stream.omitted} earlier lines not shown]` : '',
			stream.lines.join('\n'),
		])
		.filter((part) => part.trim() !== '')
		.join('\n')
}

/** `text` ending as a sentence, so another can follow it. */
function asSentence(text: string): string {
	return /[.!?]$/.test(text) ? text : `${text}.`
}

/**
 * Re-runs granted to a `post_tool_use` hook that returns `{action:'retry'}`
 * on a tool which did not opt into {@link ToolDefinition.maxRetries}.
 *
 * Small on purpose. The hook is host code reacting to one specific result,
 * which is a more specific signal than the tool's blanket idempotency
 * declaration — but the tool still never said it was safe to re-run, so
 * this buys one correction, not a loop.
 */
export const HOOK_RETRY_BUDGET = 1

/**
 * Wait between in-loop tool retry attempts.
 *
 * There was none. A tool that declared itself retryable was re-run the
 * instant it failed, as many times as its budget allowed — and the failures
 * worth retrying are the ones an immediate retry makes worse: a rate limit
 * answers the second call faster than it recovers, a contended lock is still
 * held, a connection that has not finished opening has not finished opening.
 *
 * The numbers are the provider policy's, deliberately, and not because a tool
 * is a model call. Nothing here has been measured against tools specifically,
 * and inventing a second curve to look considered would be a guess wearing
 * different digits; the shared one is at least the curve this codebase has
 * already run in anger. Full jitter draws each wait from `[0, curve]`, so the
 * first retry of a tool with the shipped budget waits under half a second on
 * average.
 *
 * The ceiling is inert at the budgets anyone sets — a tool declaring
 * `maxRetries: 3` never reaches 2s — and binds only a host that sets a large
 * one. Override with {@link ToolExecutorConfig.toolRetryBackoff}; set
 * `initialDelayMs: 0` for the previous no-wait behaviour.
 */
export const DEFAULT_TOOL_RETRY_BACKOFF: BackoffPolicy = {
	initialDelayMs: 500,
	maxDelayMs: 16_000,
}

export interface ToolExecutorConfig {
	fileReadTracker?: FileReadTracker
	codeAnalysis?: import('../../types/code-analysis/index.js').CodeAnalysisProvider
	tools: ToolManager
	/** Exact runtime output-tool owner allowed to retain post-screen, post-hook JSON before preview capping. */
	durableStructuredOutputTool?: ToolDefinition
	sessionId: SessionId
	turnId: TurnId
	workingDirectory: string
	/** See `ToolContext.additionalDirectories`. */
	additionalDirectories?: readonly string[]
	/** Host-owned absolute file paths available to read, write and edit, including in a sandbox. */
	allowedFiles?: readonly string[]
	/**
	 * Where this session's own scratch folder is. It becomes a root of the file
	 * tools once it has been made and checked, a write inside it needs no review,
	 * and background jobs keep their output files in its `jobs` folder. Unset on a
	 * sandboxed turn and when the folder could not be made.
	 */
	scratchpadDirectory?: string
	/** See `QueryParams.outsideRootAccess`. Default `'refuse'`. */
	outsideRootAccess?: 'refuse' | 'review'
	/** See `QueryParams.sandboxEscape`. Default `'refuse'`. */
	sandboxEscape?: 'refuse' | 'review'
	/** See `QueryParams.sandboxExcludedCommands`. */
	sandboxExcludedCommands?: readonly string[]
	/** See `QueryParams.outsideRootRefusal`. */
	outsideRootRefusal?: string
	/** See `QueryParams.outsideRootRefused`. */
	outsideRootRefused?: () => boolean
	/**
	 * Read LIVE, not frozen at turn start.
	 *
	 * The mode used to be resolved once per turn and copied in here, so
	 * leaving plan mode meant ending the turn — discarding the in-flight step
	 * and the tool-schema context to change one enum. A function lets an
	 * approval flip it inside the same conversation.
	 *
	 * Sampled ONCE per batch and held for it: a toggle landing between two
	 * calls the model issued together would half-apply, and a batch where
	 * the first write is refused and the second succeeds is not a state
	 * anyone can reason about.
	 */
	permissionMode: PermissionMode | (() => PermissionMode)
	env: Record<string, string>
	abortSignal: AbortSignal
	allowedTools?: readonly string[]
	sandbox?: Sandbox
	/**
	 * Where background jobs this turn starts are held.
	 *
	 * The registry is host-owned and shared; the executor binds it to THIS
	 * turn's id before a tool ever sees it, so a tool cannot start a job
	 * billed to another turn, nor read or kill one. Absent means the host
	 * offers no background mode, and `bash run_in_background` refuses rather
	 * than falling back to `cmd &` — see `runtime/jobs/registry.ts` for why
	 * that fallback is a lie rather than a lesser version.
	 */
	backgroundJobs?: BackgroundJobRegistry
	/**
	 * Which owner the turn's jobs are bound to. The turn id by default, which
	 * scopes them to the turn; a host that wants jobs to outlive a turn (a
	 * dev server started in one, read in the next) binds them to its
	 * session and stops them itself when the session ends.
	 */
	backgroundJobOwner?: string
	/**
	 * Where `wait_for_job` records that the model is waiting on a job.
	 *
	 * A callback rather than the recorder itself: the executor's part is to
	 * hand the tools a bound ref, and what the turn does with the intent —
	 * hold itself open for the job — is the iteration loop's business. Absent
	 * means the bound ref has no `markAwaited` at all, so a host that wires no
	 * recorder gets no hold rather than a marking call that goes nowhere.
	 */
	onJobAwaited?: (id: string) => void
	/** Where a tool result that handed the model a job's exit says so; see `ToolContext.backgroundJobs.markCollected`. */
	onJobCollected?: (id: string) => void
	/** The longest a monitor may live in this turn; see `QueryParams.monitorTimeoutCapMs`. */
	monitorTimeoutCapMs?: number
	/** See `QueryParams.onWorkingDirectoryChange`. */
	onWorkingDirectoryChange?: (change: {
		readonly from: string
		readonly to: string
	}) => Promise<void> | void
	/**
	 * Where a monitor the turn owns itself is recorded, so the turn stays open
	 * for it. Passed only when the monitor's owner is the turn: a session-owned
	 * monitor is heard by the host, and holding the turn for it would delay the
	 * end of every turn for as long as the watch lives.
	 */
	onMonitorStarted?: (id: string) => void

	/**
	 * Where the `skill` tool reads from.
	 *
	 * Structural (`SkillRegistryRef`) rather than `SkillRegistry`, because
	 * this config is host-facing and a host may hold its skills anywhere.
	 */
	skills?: SkillRegistryRef
	/** How this turn reaches the web. See `ToolContext.web`. */
	web?: ToolContext['web']
	/** See `ToolContext.operatorWaiting`. */
	operatorWaiting?: ToolContext['operatorWaiting']
	invocationState?: InvocationState
	pluginManager?: PluginLifecycleManager
	/** Set for a teammate's turn: the task hooks name it. */
	teammate?: { readonly name: string; readonly team: string }
	/** Turn-level default deadline; per-tool `timeoutMs` overrides it. */
	toolTimeoutMs?: number
	/**
	 * Wait between in-loop retries of a failed tool call. Defaults to
	 * {@link DEFAULT_TOOL_RETRY_BACKOFF}.
	 *
	 * Applies only to a tool that opted into retrying at all
	 * ({@link ToolDefinition.maxRetries}) or to a `post_tool_use` hook that
	 * asked for one, so a turn whose tools all take the shipped default of
	 * zero retries never sleeps here.
	 */
	toolRetryBackoff?: Partial<BackoffPolicy>
	/** Max concurrently-executing concurrency-safe tools. */
	maxToolConcurrency?: number
	/**
	 * Start calls that need no question while the reply is still streaming. On
	 * unless `false`; `'read-only'` starts only plain reads. See
	 * `QueryParams.streamingToolStart`.
	 */
	streamingToolStart?: boolean | 'read-only'
	/** Per-turn cumulative attempt admission limit; unset is unlimited. */
	maxToolCalls?: number
	/** Complete strict session-log read for restoring a configured call budget. */
	readToolCallBudgetRecords?: () => Promise<readonly SessionRecord[]>

	/**
	 * Builds the durable-pause seam handed to one tool call.
	 *
	 * Absent when the turn has no route to a human, which is why
	 * {@link ToolContext.requestPause} is optional: a tool must be able to
	 * run in a headless context and decide what to do without one.
	 */
	toolPause?: (toolUseId: string) => RequestToolPause
	/**
	 * Model-visible size cap for a single tool result. Defaults to
	 * {@link DEFAULT_MAX_TOOL_OUTPUT_CHARS}; set `0` to disable.
	 */
	maxToolOutputChars?: number
	/** See QueryParams.maxToolOutputCharsPerMessage. */
	maxToolOutputCharsPerMessage?: number
	/** See QueryParams.retainedToolPreviewChars; applies to the recorded host output. */
	retainedToolPreviewChars?: number

	/**
	 * See QueryParams.toolResultGuardrails. Absent installs
	 * {@link DEFAULT_TOOL_RESULT_GUARDRAILS}; an empty array installs none.
	 */
	toolResultGuardrails?: readonly ToolResultGuardrailSpec[]

	/**
	 * Cap on the RICH channel of a single tool result, in base64
	 * characters. `0` or absent disables it.
	 *
	 * Separate from {@link maxToolOutputChars} because the two are different
	 * quantities with different costs: the text budget bounds characters the
	 * model reads, and an image block of any size passed it untouched — the
	 * single largest payload a tool result can carry was the one thing not
	 * bounded on the turn that produced it.
	 *
	 * **Off by default, deliberately.** The right number depends entirely on
	 * what a host's tools return and on the model's own image budget, and
	 * inventing one here would either break screenshot workflows or be so
	 * generous it bounds nothing. A host that knows its payloads sets it;
	 * the steady state is already bounded, because reclamation clears
	 * image-bearing results first.
	 */
	maxToolContentBytes?: number

	/**
	 * Where over-budget output is spilled so the model can read it back
	 * with `read`/`grep`. Absent ⇒ over-budget output is middle-elided and
	 * the overflow is lost.
	 */
	captureSessionEvidence?: ToolContext['captureSessionEvidence']
	toolOutputDir?: string | (() => string | undefined)
	/**
	 * Last chance to fix a tool call the model got wrong, before the error
	 * reaches it. See {@link RepairToolCall}.
	 */
	repairToolCall?: RepairToolCall
	/**
	 * Operator policy applied to calls dispatched by another tool.
	 *
	 * Model-issued calls are reviewed by the iteration orchestrator. Nested
	 * calls cannot open a second durable review while their parent is already
	 * executing, so only an explicit `allow` may proceed; `deny` and `review`
	 * both fail closed before the registry is touched.
	 */
	authorizationGate?: AuthorizationGate
	/** Durable refusal sink paired with {@link authorizationGate}. */
	recordAudit?: (input: AuditEventInput) => Promise<unknown>
	/** Where a skill's hooks are kept in the conversation's record; see `ToolContext.recordSkillHooks`. */
	recordSkillHooks?: (fact: SkillHooksRecordFact) => Promise<boolean>
	/**
	 * Where the `skill` tool's `allowed-tools` pre-approvals are recorded for
	 * this turn. The review phase reads the same set. Absent: a loaded skill
	 * grants nothing, and its tool says so.
	 */
	skillGrants?: SkillGrantSet
	/**
	 * The review mode this turn is decided under right now (`plan`, `strict`, …),
	 * read at each nested call. A call a tool makes from inside itself never goes
	 * to the review policy, so the mode's refusals are applied to it here. Absent
	 * or not a mode name: the mode has nothing to say about nested calls.
	 */
	reviewMode?: () => string | undefined
}

/**
 * What a `post_tool_use` hook decided to show the model instead.
 *
 * `isError` is the field this type exists for. The override used to be a bare
 * string, so the executor had no way to tell "the call failed" from "the call
 * succeeded and the model may not see all of it" — and it assumed the first,
 * which turned every redaction into a reported tool failure.
 */
interface PostToolOverride {
	readonly output: string
	readonly isError: boolean
	readonly content?: ToolResultContent
	/** A hook replaced a result that stood; the record says so beside it. */
	readonly replacedByHook?: true
}

/** What the record and the model are told beside a result a hook replaced. */
export const HOOK_REPLACED_RESULT_NOTE =
	"A hook replaced this tool result: the text above is the hook's, not the tool's own output."

/** What `pre_tool_use` hooks said about a call beyond running it or not. */
export interface PreToolHookNotes {
	/** The strictest permission answer among the hooks: `ask` outranks `allow`. */
	readonly permission?: PluginHookPermission
	/** Hook text for the model, appended to what it reads of this call. */
	readonly context?: string
}

export type PreToolHookOutcome =
	| ({ kind: 'continue'; input: unknown; modified: boolean } & PreToolHookNotes)
	| { kind: 'skip'; input: unknown; output: string }
	| { kind: 'error'; input: unknown; output: string }

/** What one tool call produced, before it becomes a message. */
export interface ToolCallOutcome {
	toolCallId: string
	/** Which tool produced it. */
	toolName: string
	/** Text form — what the host, the transcript and compaction see. */
	output: string
	/** Rich form for the model, when the tool supplied one. */
	content?: ToolResultContent
	isError?: boolean
	/**
	 * What the call was about and what came of it, as typed fields; the same value
	 * `tool_completed` carries. Absent when a post-tool hook replaced the output,
	 * so a reader never takes an exit status from a result the hook rewrote.
	 */
	facts?: ToolFacts
	/** Provider argument admission failure, never inferred from receipt text. */
	inputFailure?: CompletedToolRecord['inputFailure']
	/** A pre-tool hook deliberately skipped execution; its receipt is not an output candidate. */
	skipped?: true
	/**
	 * The call never ran: the person declined it, a rule refused it, its input
	 * was refused before it started, or the turn ended first. The outcome record
	 * does not count it as a call that may have changed files.
	 */
	notRun?: true
	/** The call only started work that goes on after it returned; see `ToolResult.launched`. */
	launched?: true
	/** Opt-in execution evidence, never provider content or accepted output. */
	structuredResultJson?: string
	/** The tool asked for a person; see `ToolResult.handoff`. */
	handoff?: ToolHandoff
	/**
	 * Source-bound receipts for names this successful call revealed
	 * (`ToolResult.reveals`, filtered to deferred names inside any active
	 * allow-list). Carried onto the persisted tool message
	 * (`ToolMessage.revealedTools`) so `ToolManager.availability`
	 * (`toolsets/manager.ts`) can derive activation from history instead of
	 * a mutable map.
	 */
	/** The model is given less than the tool returned; see `BaseMessage.contentShed`. */
	contentShed?: true
	revealedTools?: readonly ToolRevealReceipt[]
	/** See {@link ToolResult.revealNote}; present only with `revealedTools`. */
	revealNote?: string
	/**
	 * Why the call did not simply run, as the executor knows it where it made
	 * this result; carried onto `ToolMessage.outcome`. Absent: it ran.
	 */
	outcome?: ToolResultOutcome
}

/** What the per-call review decided about one call that reached the front of the walk. */
export type CallAdmission =
	| { readonly run: true }
	| {
			readonly run: false
			readonly reason: string
			readonly declined?: ToolCallDeclined
	  }

/**
 * The per-call review, as the executor sees it: a batch executed while its
 * calls are still being asked about.
 *
 * The executor walks the calls in the model's order. A call that is safe to run
 * beside others starts as soon as every call already in flight is also safe;
 * any other call starts only when nothing is in flight, so it never overlaps an
 * earlier call, and nothing after it starts before it does. Starting a call
 * means asking `admit` and, on a yes, running it right away.
 */
export interface ReviewedExecution {
	admit(call: ToolCall, index: number): Promise<CallAdmission>
	/**
	 * Aborts when a refusal ends the turn. Calls that are running are cancelled
	 * through it, and a call that has not started is refused without `admit`
	 * being consulted for a yes.
	 */
	readonly ended: AbortSignal
}

interface ReviewUnit {
	readonly index: number
	readonly toolCall: ToolCall
	readonly preparedCall?: PreparedDirectCall
	readonly safe: boolean
	readonly run: () => Promise<void>
}

/** A call that started while the reply streamed, as a review's walk counts it. */
interface ClaimedRun {
	readonly index: number
	/** May overlap other calls that may. */
	readonly safe: boolean
	/** Settles once its answer is in the call's place; rejects when the turn must stop. */
	readonly done: Promise<void>
	stop(reason: unknown): void
}

export interface ToolExecutionBatch {
	messages: Message[]
	results: ToolCallOutcome[]
	/** Actual registry executions, including calls dispatched by another tool. */
	observations: ToolResultObservation[]
}

/**
 * Denial reasons keyed by `tool_use` id. Any id present here is answered
 * with a synthetic `tool_result` carrying the reason INSTEAD of being
 * executed — see {@link ToolExecutor.executeBatch}.
 */
export type ToolCallDenials = ReadonlyMap<string, string>

/**
 * The subset of {@link ToolCallDenials} a person refused, keyed by the same
 * ids. Only the review answer fills it, so a call listed here was declined
 * by someone and a policy refusal is never in it.
 */
export type ToolCallDeclines = ReadonlyMap<string, ToolCallDeclined>

/** A person's note is kept whole up to this many characters. */
export const DECLINED_NOTE_MAX_CHARS = 4_000

/**
 * Results for calls that already ran, keyed by `toolUseId`.
 *
 * A batch's results reach the history only when the whole batch settles,
 * so a hard kill part-way through loses whatever had already come back and
 * the resumed turn re-executes those calls. Supplying them here answers
 * those `tool_use` blocks from the record instead of by running the tool
 * again — which for a payment or an email is the difference between
 * resuming and repeating.
 */
export type PriorToolResult = Pick<
	CompletedToolRecord,
	'result' | 'isError' | 'inputFailure' | 'skipped' | 'structuredResultJson'
>
export type PriorToolResults = ReadonlyMap<string, PriorToolResult>

/** One call, prepared: what the review reads and what runs. */
interface EarlyPrepared {
	readonly toolCall: ToolCall
	readonly call: PreparedDirectCall
	readonly escalation?: ToolCallEscalation
	readonly scratchpadWrite: boolean
}

/** What a call started while the reply streamed came to. */
interface EarlySettled {
	readonly outcome: ToolCallOutcome | undefined
	readonly observations: readonly ToolResultObservation[]
	/** A result screen stopped the turn: thrown again when the batch collects the run. */
	readonly halted?: ToolResultHalted
}

/** A call started while its reply streamed: the run, its own stop, and what it was started with. */
interface EarlyRun {
	readonly run: Promise<EarlySettled>
	/** Settles once the budget has answered the run's admission: true when it holds a slot. */
	readonly admission: Promise<boolean>
	readonly abort: AbortController
	readonly name: string
	readonly arguments: string
	/** May overlap other calls that may; one that may not holds the calls after it. */
	readonly safe: boolean
}

/** Marks a run that belongs to a reply still streaming. */
interface EarlyOrigin {
	/** Told once, with whether the budget admitted the call. */
	readonly admitted: (paid: boolean) => void
	readonly signal: AbortSignal
	readonly firstCallId: string
	/** Settles once the reply that wrote the call is in the conversation. */
	readonly replySaved: Promise<void>
	/** The provider declined the reply: a call that has not begun does not. */
	readonly declined: () => boolean
	/** The run is over, by an answer, its deadline or a Stop. */
	ended?: boolean
}

/**
 * A call a tool made, carried through the review and execution a model's call
 * gets (`ToolDispatchOptions.review`). It is not in the reply the model wrote,
 * so nothing about it goes to the conversation: its result goes back to the
 * tool that made it.
 */
export interface NestedCallOrigin {
	readonly source: NonNullable<ToolContext['source']>
	/** Aborted when the tool that made the call stops waiting for it. */
	readonly signal: AbortSignal
	/** A pause belongs to the model's own call, the one the transcript holds. */
	readonly requestPause?: ToolContext['requestPause']
	readonly recordObservation: (observation: ToolResultObservation) => void
	/** The call was put to whoever reviews the turn's calls. */
	readonly asked: () => void
	/**
	 * The fan-out limit of the calls one tool makes. Their own, so a tool that
	 * holds a place in the turn's limit while it waits for them cannot block them.
	 */
	readonly gate: Semaphore
}

/** A reviewed nested call that has its outcome. */
export interface SettledNestedCall {
	readonly call: ToolCall
	readonly outcome: ToolCallOutcome
	/** It was asked about and did not run. */
	readonly refusedOnReview?: true
}

/** The turn's review, offered to calls a tool makes. */
export type NestedCallReview = (
	response: ChatCompletionResponse,
	origin: NestedCallOrigin,
) => Promise<readonly ToolCallOutcome[]>

/**
 * The order of the calls one tool makes while it runs, kept as a reply's calls
 * are: those safe side by side run together, any other runs alone, in the order
 * they were made.
 */
class CallOrder {
	private alone: Promise<unknown> = Promise.resolve()
	private together: Promise<unknown>[] = []

	run<T>(sideBySide: boolean, work: () => Promise<T>): Promise<T> {
		if (sideBySide) {
			const result = this.alone.then(work)
			this.together.push(result.catch(() => {}))
			return result
		}
		const result = Promise.all([this.alone, ...this.together]).then(work)
		this.alone = result.catch(() => {})
		this.together = []
		return result
	}
}

interface StreamingState {
	readonly abort: AbortController
	readonly admit: StreamingAdmit
	readonly ids: Set<string>
	readonly earlierPaths: string[]
	/** Where the next closed block must sit for the calls so far to be a prefix. */
	expected: number
	firstId?: string
	closed: boolean
	chain: Promise<void>
	/** A call that changes something has started: nothing started is dropped from here on. */
	acted: boolean
	/** Runs waiting for an earlier one; they go back to the batch if the reply ends first. */
	readonly queued: Set<string>
	/** A result screen stopped the turn: nothing more is run. */
	halted?: boolean
	/** The provider declined the reply: nothing more is run. */
	declined?: boolean
	/** Every run so far, and the last one that may not overlap another. */
	readonly runs: Promise<unknown>[]
	unsafeRun?: Promise<unknown>
	/** What of the reply was whole when its last started call closed. */
	reply?: ReplySoFar
	/** Settles {@link EarlyOrigin.replySaved} for every run of the reply. */
	readonly replySaved: Promise<void>
	readonly markReplySaved: () => void
}

/**
 * Model-visible text for a tool call that was never executed.
 *
 * The reason travels INSIDE the `tool_result` rather than as a trailing
 * user message: a `tool_use` block must be answered by a `tool_result`
 * with the same id, and a denial is an answer, not an omission. Putting
 * the reason here is also what makes rejection *steer* — the model reads
 * it in the slot it already attends to for tool outcomes.
 */
/**
 * The kind of refusal a call met, for the person's view. A command that asks
 * for administrator rights is named as that; everything else is a plain block.
 * Read from the call's own argument, never from the refusal's wording.
 */
function refusalFacts(toolName: string, input: unknown, reason?: string): ToolFacts {
	const command =
		input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
	const elevated = typeof command === 'string' && /(^|[\s;&|(])(sudo|doas)\b/.test(command)
	const refusedBy = refusalSource(reason)
	return {
		kind: 'failure',
		reason: elevated ? 'needs_administrator' : 'blocked',
		subject: toolName,
		...(refusalNote(reason) ? { note: refusalNote(reason) } : {}),
		...(refusedBy ? { refusedBy } : {}),
	}
}

/**
 * Who wrote a refusal, told by the opening words the engine itself puts on each kind. A reason
 * that opens with none of them is somebody's own words and names nobody.
 */
function refusalSource(
	reason: string | undefined,
): 'permissions' | 'auto_mode' | 'hook' | undefined {
	if (!reason) return undefined
	if (
		reason.startsWith(AUTO_REVIEW_BLOCKED_PREFIX) ||
		reason.startsWith(AUTO_REVIEW_UNAVAILABLE_PREFIX)
	)
		return 'auto_mode'
	if (/^Blocked by an? [\w-]+ hook:/.test(reason)) return 'hook'
	if (isRepeatRefusal(reason)) return undefined
	return /^(?:Refused:|Blocked(?: by [^:]{1,60})?:)/.test(reason) ? 'permissions' : undefined
}

const REFUSAL_NOTE_MAX = 200

/**
 * The refusal's own reason as one line for the person's view: the first
 * non-empty line, the leading "Blocked:" label dropped, first letter up, bounded. The policy
 * wrote it; nothing here reads the model's text.
 */
function refusalNote(reason: string | undefined): string | undefined {
	const line = reason
		?.split(/\r?\n/)
		.map((part) => part.trim())
		.find(Boolean)
	if (!line) return undefined
	// The auto mode's refusal keeps saying it was the auto mode, without the words for the model.
	const auto = reason && autoReviewRefusalLine(reason)
	// The engine's own "Refused:" lines go on to tell the model what to do instead: the first
	// sentence is what a person is told.
	const stripped = line.startsWith('Refused:')
		? (line.slice('Refused:'.length).split(/(?<=[.!?])\s+(?=[A-Z])/)[0] ?? '')
		: line.replace(/^Blocked(?: by [^:]{1,60})?:\s*/i, '')
	const plain = auto || stripped.trim()
	if (!plain) return undefined
	const sentence = `${plain.charAt(0).toUpperCase()}${plain.slice(1)}`
	return sentence.length > REFUSAL_NOTE_MAX
		? `${sentence.slice(0, REFUSAL_NOTE_MAX - 1)}…`
		: sentence
}

/** How every refusal of a call that a refusal elsewhere in its batch stopped begins. */
const TURN_STOPPED_REFUSAL = 'An earlier call in this batch was refused and the turn was stopped'

/** The refusals a session's mode writes for a call it does not run (plan mode, `strict`). */
const MODE_REFUSALS: readonly string[] = [
	PLAN_MODE_REFUSAL,
	PLAN_MODE_REFUSAL_WITH_PLAN_FILE,
	STRICT_MODE_REFUSAL,
]

/**
 * How a refused call ended, from who refused it. `reason` is the review's or
 * the gate's own text, never a tool's: a person's no is told by `declined`
 * (or by the words a person's no carries when the host gave none of its
 * own), the auto mode's two kinds by the prefixes its policy writes, a
 * refusal that only followed a stopped turn or a question nobody answered by
 * its own words, a refusal by plan mode or `strict` by theirs, and everything
 * else is a rule, a hook or another guard.
 */
export function denialOutcome(
	reason: string,
	declined: ToolCallDeclined | undefined,
): ToolResultOutcome {
	if (declined !== undefined || reason === DECLINED_TOOL_CALL_FEEDBACK) return 'rejected'
	if (reason.startsWith(AUTO_REVIEW_BLOCKED_PREFIX)) return 'blocked_by_auto_mode'
	if (reason.startsWith(AUTO_REVIEW_UNAVAILABLE_PREFIX)) return 'auto_mode_unavailable'
	if (
		reason.startsWith(TURN_STOPPED_REFUSAL) ||
		reason === STOPPED_BEFORE_START ||
		UNANSWERED_REFUSALS.includes(reason)
	)
		return 'interrupted'
	if (MODE_REFUSALS.includes(reason)) return 'refused_by_mode'
	return 'blocked_by_permissions'
}

export function deniedToolOutput(toolName: string, reason: string): string {
	return `Error: Tool "${toolName}" was not executed. ${reason}`
}

/** Added directories already warned about in this process. */
const warnedProtectedDirectories = new Set<string>()

/** The tools whose write into the current session's own `workflows/` folder is not asked about. */
const WORKFLOW_FOLDER_TOOLS: ReadonlySet<string> = new Set(['edit', 'write', 'notebook_edit'])

export class ToolExecutor {
	/** The recovery routes this turn actually has, so a pointer never names a missing tool. */
	private recoveryRoutes(): RetainedOutputRoutes {
		const tools = this.config.tools
		return {
			read: tools.get('read') !== undefined,
			conversation:
				tools.get('search_conversation') !== undefined &&
				tools.get('read_conversation') !== undefined,
		}
	}

	/** Where this session's background jobs write their output files, the way the job registry is bound below. */
	private jobOutputDirectory(): string | undefined {
		return this.config.scratchpadDirectory !== undefined && !this.sandboxed
			? join(this.config.scratchpadDirectory, 'jobs')
			: undefined
	}

	private outputDirectory(): string | undefined {
		return typeof this.config.toolOutputDir === 'function'
			? this.config.toolOutputDir()
			: this.config.toolOutputDir
	}

	private config: ToolExecutorConfig
	private activityStore: ActivityStore
	private emitEvent: EmitEvent
	private log: Logger
	private workingStateManager?: WorkingStateManager
	private historyView?: () => readonly Message[]
	private systemPromptView?: () => string | undefined
	private probes: ProbeEnforcement
	private parentSpan?: Span
	private readonly toolCallBudget?: ToolCallBudget
	private readonly preparedBatches = new WeakSet<PreparedToolBatch>()
	private readonly preparedBashDirectories = new WeakMap<PreparedSafetyCall, string>()
	private readonly preparedBashWorkdirs = new WeakMap<PreparedSafetyCall, string | null>()
	/** Script files a classifier read for a call, by call id, to be checked again when it runs. */
	private readonly reviewedScripts = new Map<string, ScriptEvidence['watch']>()
	private readonly startedAt = Date.now()
	/** Ephemeral proof of actual execution; restored messages do not acquire it. */
	private readonly recordedObservations = new Map<
		string,
		{
			readonly toolName: string
			readonly definition: ToolDefinition
			readonly fingerprint: string
			readonly inputFingerprint: string
		}
	>()
	/** Set per turn by the orchestrator; see {@link setStepAllowedTools}. */
	private stepAllowedTools?: readonly string[]
	private nestedReview?: NestedCallReview
	/** Who made each reviewed nested call that is running, for its events. */
	private readonly viaByCall = new Map<
		string,
		{ tool: string; toolUseId: ToolUseId; runtimeToolCallId?: string }
	>()
	private readonly callQueues = new WeakMap<ToolContext, { order: CallOrder; gate: Semaphore }>()
	/** The reviewed calls each call made, by the id of the call that made them. */
	private readonly nestedCalls = new Map<string, SettledNestedCall[]>()
	/** A running nested call's prepared input, by its id. */
	private readonly preparedInputs = new Map<string, { readonly input: unknown }>()
	/** Running nested calls whose result a hook replaced. */
	private readonly replacedByHook = new Set<string>()
	/**
	 * For an answer the executor wrote itself because a call was stopped: what
	 * the model reads of it when the post-tool hooks can no longer review it.
	 */
	private readonly answersWithoutReview = new WeakMap<ToolResult, string>()
	/** What a running call hears from the calls it makes, by its tool use id. */
	private readonly stopListeners = new Map<string, StopListener>()
	/** What ended a nested call's batch, kept until the call that made it returns. */
	private readonly nestedFailures = new Map<string, { readonly error: unknown }>()
	private readonly fileReadTracker: FileReadTracker
	private sandboxGate?: () => Promise<void>
	/** A ledger is rebuilt from history at most once; a second pass would re-append its chains. */
	private fileObservationsSeeded = false

	constructor(
		config: ToolExecutorConfig,
		activityStore: ActivityStore,
		emitEvent: EmitEvent,
		log: Logger,
		probes: ProbeEnforcement = defaultProbeRegistry,
	) {
		assertMaxToolCalls(config.maxToolCalls)
		if (config.maxToolCalls !== undefined) {
			this.toolCallBudget = new ToolCallBudget(
				config.maxToolCalls,
				config.turnId,
				emitEvent,
				config.readToolCallBudgetRecords,
			)
		}
		this.fileReadTracker = config.fileReadTracker ?? createFileReadTracker()
		this.config = config
		this.activityStore = activityStore
		this.emitEvent = (event) => emitEvent(this.withVia(event))
		this.log = log
		this.probes = probes
		this.warnProtectedAddedDirectories()
	}

	/** Tell the operator once per folder that an added directory is itself protected. */
	private warnProtectedAddedDirectories(): void {
		const added = this.config.additionalDirectories
		if (added === undefined || added.length === 0) return
		for (const directory of protectedRoots(added)) {
			if (warnedProtectedDirectories.has(directory)) continue
			warnedProtectedDirectories.add(directory)
			this.log.warn('An added directory is a protected folder, so writes in it are asked about', {
				'namzu.runtime.added_directory': directory,
			})
		}
	}

	/** Set by the turn that owns the review; see `ToolDispatchOptions.review`. */
	setNestedReview(review: NestedCallReview): void {
		this.nestedReview = review
	}

	/** A reviewed nested call's events name the call that made it. */
	private withVia<E extends Parameters<EmitEvent>[0]>(event: E): E {
		if (event.type !== 'tool_executing' && event.type !== 'tool_completed') return event
		const via = this.viaByCall.get(event.toolUseId)
		return via ? { ...event, via } : event
	}

	/**
	 * A step's calls, with the reviewed calls its tools made. A program changes
	 * nothing by itself, so with `programs: 'replace'` its own call is left out
	 * and what it did stands in its place.
	 */
	withNestedCalls(
		calls: readonly ToolCall[],
		results: readonly ToolCallOutcome[],
		programs: 'replace' | 'keep' = 'replace',
	): { readonly calls: readonly ToolCall[]; readonly results: readonly ToolCallOutcome[] } {
		const made: ToolCall[] = []
		const expand = (result: ToolCallOutcome): readonly ToolCallOutcome[] => {
			const nested = this.nestedCalls.get(result.toolCallId) ?? []
			made.push(...nested.map((each) => each.call))
			const inner = nested.flatMap((each) => expand(each.outcome))
			const replaced =
				programs === 'replace' && nested.length > 0 && result.toolName === RUN_CODE_TOOL_NAME
			return replaced ? inner : [...inner, result]
		}
		const expanded = results.flatMap(expand)
		return { calls: [...calls, ...made], results: expanded }
	}

	/** Whether this call is a program whose reviewed calls are counted for it. */
	ranAsProgram(toolUseId: string, toolName: string): boolean {
		return toolName === RUN_CODE_TOOL_NAME && this.nestedCalls.has(toolUseId)
	}

	/**
	 * A No a person gave inside a program reaches the model in their words, as
	 * it would for a call of its own, even where the program caught it.
	 */
	private withRefusalsTold(outcome: ToolCallOutcome): ToolCallOutcome {
		const refused = this.nestedCalls.get(outcome.toolCallId)?.filter((each) => each.refusedOnReview)
		if (!refused?.length) return outcome
		const told = `\n\nRefused while this ran:\n${refused.map((each) => each.outcome.output).join('\n')}`
		return {
			...outcome,
			output: outcome.output + told,
			...(typeof outcome.content === 'string' ? { content: outcome.content + told } : {}),
		}
	}

	setWorkingStateManager(manager: WorkingStateManager): void {
		this.workingStateManager = manager
	}

	/**
	 * Read the conversation the model is shown, as it is now. Lets a tool ask
	 * whether an earlier receipt is still there (see `ToolContext.receiptVisible`)
	 * without being handed the history.
	 */
	setHistoryView(view: () => readonly Message[]): void {
		this.historyView = view
	}

	/** The system prompt assembled for the current iteration, for `ToolContext.conversation`. */
	setSystemPromptView(view: () => string | undefined): void {
		this.systemPromptView = view
	}

	private receiptVisible = (callId: string, renderedFingerprint: string): boolean => {
		const history = this.historyView?.()
		if (!history) return false
		for (let index = history.length - 1; index >= 0; index -= 1) {
			const message = history[index]
			if (message?.role !== 'tool' || message.toolCallId !== callId) continue
			return (
				typeof message.content === 'string' &&
				message.isError !== true &&
				fingerprintContent(message.content) === renderedFingerprint
			)
		}
		return false
	}

	setSandbox(sandbox: Sandbox): void {
		this.config = { ...this.config, sandbox }
		this.sandboxGate = undefined
	}

	/**
	 * Hold tool admission until a sandbox that is still being acquired exists.
	 * The gate rejects when none will, and the turn settles that rejection. It
	 * is cleared by {@link setSandbox}, so a turn pays the check once.
	 */
	setSandboxGate(gate: () => Promise<void>): void {
		this.sandboxGate = gate
	}

	private async awaitSandbox(): Promise<void> {
		await this.sandboxGate?.()
	}

	/** True once the turn has a sandbox, or is certain to get one before a tool runs. */
	/** The scratch folder, once a call has named it and it has been made and checked. */
	private scratchpadReady: string | undefined

	/** The tools' roots now: the turn's, plus the scratch folder once it is ready. */
	private rootsNow(): readonly string[] {
		return toolRoots({
			workingDirectory: this.config.workingDirectory,
			additionalDirectories: this.additionalDirectoriesNow(),
		})
	}

	/**
	 * The roots a file tool resolves a relative path against: the shell's carried
	 * directory first, as the tool itself does, so the review judges the same
	 * path the call will touch. Shell lines keep {@link rootsNow} and pass the
	 * directory they run in explicitly.
	 */
	private fileRootsNow(): readonly string[] {
		return toolRoots({
			workingDirectory: this.config.workingDirectory,
			additionalDirectories: this.additionalDirectoriesNow(),
			sessionId: this.config.sessionId,
			...(this.sandboxed ? { sandbox: true } : {}),
		})
	}

	private additionalDirectoriesNow(): readonly string[] | undefined {
		if (this.scratchpadReady === undefined) return this.config.additionalDirectories
		return [...(this.config.additionalDirectories ?? []), this.scratchpadReady]
	}

	/**
	 * Make the session's scratch folder a root of the file tools. The turn made
	 * it when it started; this checks it again (no link on the way, ours) before
	 * the first call trusts it, and leaves it outside the roots when it fails,
	 * so a path in it is asked about like any other.
	 */
	private admitScratchpad(call: PreparedSafetyCall): void {
		const directory = this.config.scratchpadDirectory
		if (directory === undefined || this.scratchpadReady !== undefined || this.sandboxed) return
		if (call.kind === 'synthetic') return
		try {
			this.scratchpadReady = ensureScratchpadDirectory(directory)
		} catch (error) {
			this.log.warn('The session scratch folder could not be made, so it stays outside the roots', {
				'exception.message': error instanceof Error ? error.message : String(error),
			})
		}
	}

	/** Whether `call` writes a file inside the ready scratch folder and nothing else about it is notable. */
	private async writesScratchpad(
		call: PreparedSafetyCall,
		escalation: ToolCallEscalation | undefined,
	): Promise<boolean> {
		const root = this.scratchpadReady
		if (root === undefined || escalation !== undefined || call.kind === 'synthetic') return false
		if (call.toolName !== 'write' && call.toolName !== 'edit') return false
		const tool = this.config.tools.get(call.toolName)
		if (!tool?.pathArgument || call.input === null || typeof call.input !== 'object') return false
		const value = (call.input as Record<string, unknown>)[tool.pathArgument]
		if (typeof value !== 'string' || !isAbsolute(value)) return false
		try {
			await resolveWithinAnyReal([root], value)
			return true
		} catch {
			return false
		}
	}

	private get sandboxed(): boolean {
		return this.config.sandbox !== undefined || this.sandboxGate !== undefined
	}

	/** Classify only the exact successful result executed by this executor. */
	recordedObservationKey(call: ToolCall, message: ToolMessage): string | undefined {
		const recorded = this.recordedObservations.get(call.id)
		return recorded !== undefined &&
			message.toolCallId === call.id &&
			!message.isError &&
			typeof message.content === 'string' &&
			this.config.tools.get(recorded.toolName) === recorded.definition &&
			recorded.fingerprint === this.observationFingerprint(call, message.content)
			? recorded.inputFingerprint
			: undefined
	}

	private observationFingerprint(call: ToolCall, content: string): string {
		return createHash('sha256')
			.update(JSON.stringify([call.function.name, call.function.arguments, content]))
			.digest('hex')
	}

	private recordExecutedObservation(
		call: ToolCall,
		toolName: string,
		definition: ToolDefinition,
		input: unknown,
		content: ToolResultContent,
	): void {
		if (typeof content !== 'string' || this.config.tools.get(toolName) !== definition) return
		try {
			if (definition.isReadOnly?.(input) !== true || definition.isDestructive?.(input) === true)
				return
			this.recordedObservations.set(call.id, {
				toolName,
				definition,
				fingerprint: this.observationFingerprint(call, content),
				inputFingerprint: createHash('sha256')
					.update(JSON.stringify([toolName, input]))
					.digest('hex'),
			})
		} catch {
			// Classification is advisory. A broken predicate preserves the
			// full evidence instead of failing an already completed call.
		}
	}

	/**
	 * Rebuild this turn's observation ledger from history a resume restored.
	 *
	 * Once, and only from a history that has already been repaired — the ledger
	 * has to describe what the model is about to be shown, not what was
	 * checkpointed before the repair removed an abandoned call. `sandboxed` is
	 * passed rather than read off this executor's config because a resumed turn
	 * restores its history before it acquires a sandbox, so the config does not
	 * know yet what the turn's tool paths will be keyed on.
	 *
	 * Awaited, and the only filesystem work anywhere in this feature: the seed
	 * has to write its entries under the keys the mutation tools will look them
	 * up under, which on a host means resolving each path through its symlinks
	 * the way `write` and `edit` do. No file's content is read.
	 */
	async seedFileObservations(messages: readonly Message[], sandboxed: boolean): Promise<void> {
		if (this.fileObservationsSeeded) return
		this.fileObservationsSeeded = true
		const report = await seedObservationLedger(messages, this.fileReadTracker, {
			workingDirectory: this.config.workingDirectory,
			...(this.config.additionalDirectories
				? { additionalDirectories: this.config.additionalDirectories }
				: {}),
			sandboxed,
		})
		this.log.info('Rebuilt the file observation ledger from restored history', {
			[NAMZU.TURN_ID]: this.config.turnId,
			'namzu.files.witnessed': report.pathsWitnessed,
			'namzu.files.seen': report.pathsSeen,
			'namzu.files.replayed_units': report.unitsReplayed,
		})
	}

	/**
	 * The entries that hold now, from the same ledger used by mutation
	 * admission. No filesystem I/O. The loop records the difference from what
	 * the conversation already says.
	 */
	fileEvidenceEntries(messages: readonly Message[]): FileEvidence[] {
		return visibleFileEvidence(
			messages,
			this.fileReadTracker,
			this.config.workingDirectory,
			this.sandboxed,
		)
	}

	/** The folder a shell line would start in now, for the review of it. */
	reviewedDirectory(language?: 'powershell'): string | undefined {
		try {
			return (
				language === 'powershell'
					? effectivePowerShellWorkingDirectory
					: effectiveBashWorkingDirectory
			)(this.config.sessionId, this.config.workingDirectory, { sandboxed: this.sandboxed })
		} catch {
			return undefined
		}
	}

	/**
	 * The script files a shell line launches that the agent wrote or that
	 * appeared during the session, read now for the auto-mode classifier.
	 * Remembers what was read for `callId`, so the file can be checked again
	 * just before the call runs.
	 */
	async launchedScripts(
		callId: string,
		line: string,
		dialect: ShellDialect,
		language?: 'powershell',
	): Promise<readonly LaunchedScript[]> {
		if (this.sandboxed) {
			// A sandbox's files are not on this host's disk. Say so rather than
			// letting a launch inside one look like a launch of nothing.
			const analysis =
				language === 'powershell' ? analyzePowerShellLaunches(line) : analyzeLaunches(line, dialect)
			const named = analysis.launches.map((l) => l.path)
			return named.length === 0 && analysis.unresolved.length === 0
				? []
				: [
						{
							path: named[0] ?? '(launch form not resolved)',
							origin: 'unknown',
							state: 'unreadable',
							note: 'the command runs in a sandbox whose files are not read for this review, so what the script does is not known',
						},
					]
		}
		const evidence = await readLaunchedScripts(
			line,
			dialect,
			{
				cwd: (language === 'powershell'
					? effectivePowerShellWorkingDirectory
					: effectiveBashWorkingDirectory)(this.config.sessionId, this.config.workingDirectory, {
					sandboxed: false,
				}),
				startedAt: this.fileReadTracker.startedAt ?? this.startedAt,
				...(this.fileReadTracker.authoredFingerprint
					? {
							authoredFingerprint: (key: string) => this.fileReadTracker.authoredFingerprint?.(key),
						}
					: {}),
			},
			language,
		)
		if (evidence.watch.length > 0) this.reviewedScripts.set(callId, evidence.watch)
		else this.reviewedScripts.delete(callId)
		return evidence.scripts
	}

	/**
	 * The working tree's short status where a shell line runs a destructive git
	 * command, read now for the auto-mode classifier; undefined for any other
	 * line, inside a sandbox (its files are not this host's), or when git does
	 * not answer. See `auto-review/git-status.ts`.
	 */
	async gitStatusForReview(line: string, dialect: ShellDialect): Promise<string | undefined> {
		if (this.sandboxed) return undefined
		return gitStatusForLine(
			line,
			dialect,
			effectiveBashWorkingDirectory(this.config.sessionId, this.config.workingDirectory, {
				sandboxed: false,
			}),
			{ signal: this.config.abortSignal },
		)
	}

	/** The whole of the evidence as one text, from the same ledger. No filesystem I/O. */
	describeFileEvidence(messages: readonly Message[]): string | undefined {
		return describeVisibleFileEvidence(
			messages,
			this.fileReadTracker,
			this.config.workingDirectory,
			this.sandboxed,
		)
	}

	/**
	 * Span that this executor's tool spans should hang off — the current
	 * iteration. Re-set each turn by the orchestrator, because a tool span
	 * belongs under the iteration that requested it.
	 */
	setParentSpan(span: Span | undefined): void {
		this.parentSpan = span
	}

	/**
	 * Narrow what this turn may call, or clear the narrowing.
	 *
	 * Re-set each turn by the orchestrator for the same reason the parent span
	 * is: `prepareStep` can hand a different list to every step, and the turn's
	 * own `allowedTools` is only the default when a step names none.
	 *
	 * Without this the executor could only ever see the TURN-level list, so a
	 * per-step narrowing reached the request that was sent and nothing else —
	 * the model was shown fewer tools and could still call all of them.
	 */
	setStepAllowedTools(names: readonly string[] | undefined): void {
		this.stepAllowedTools = names
	}

	/**
	 * Answer every `tool_use` block in `response` with exactly one
	 * `tool_result`.
	 *
	 * `denials` marks ids that must NOT run: each is answered with a
	 * synthetic error result carrying the caller's reason instead of being
	 * executed. A gate denial, a human rejection and a partial approval all
	 * leave the history valid, because there is exactly one place that turns
	 * a batch of tool calls into messages and it covers all of them.
	 *
	 * **That is a property of every path that RETURNS, not of the batch as
	 * a whole.** A per-call throw rejects the batch before the fill-the-holes
	 * loop below can run: `serial = serial.then(run)` means one rejection
	 * skips every LATER serial call, and `Promise.all([...parallel, serial])`
	 * then rejects — so this method produces no messages at all and the
	 * assistant turn keeps its `tool_use` blocks unanswered. A resume is what
	 * repairs that turn; see the `unfinished` step `iteration/index.ts`
	 * records for it.
	 *
	 * Reachable, not hypothetical, and demonstrated end to end by
	 * `a-throwing-batch-answers-nothing.test.ts`: `executeSingle` rethrows a
	 * retry's budget-admission error, and a `runPreToolHook` failure on a
	 * call whose preparation did not already run the hook.
	 *
	 * So do not read the guarantee below as covering a throw. The invariant
	 * holds for denials, for approvals, for a rejected batch and for a
	 * generation that partially failed while still returning: each of those
	 * leaves a hole that the fill-the-holes loop closes.
	 *
	 * Answering with `is_error` semantics rather than dropping the call is
	 * the universal contract across providers: an unanswered `tool_use`
	 * is a protocol violation, not a decline.
	 */
	/**
	 * The mode sampled for the batch currently running, if one is.
	 *
	 * Belt-and-braces, and worth saying so. The per-batch property is
	 * ALREADY structural: `buildToolContext()` runs once per batch and every
	 * per-call context spreads its result, so the mode is read once whether
	 * or not this field exists — removing it is an equivalent mutation
	 * today, measured.
	 *
	 * Kept because that guarantee is incidental to where the context happens
	 * to be built. Moving `permissionContext` into the per-call spread is a
	 * plausible refactor and would silently make the read per-call, which is
	 * a batch where the first write is refused and the second succeeds.
	 */
	private batchMode?: PermissionMode
	/** Batches (the early calls of a reply included) running now; the mode is sampled by the first and released by the last. */
	private batchModeDepth = 0
	/** The calls a reply started before it ended; see {@link beginStreamingStarts}. */
	private streaming?: StreamingState
	private readonly earlyPrepared = new Map<string, EarlyPrepared>()
	private readonly earlyRuns = new Map<string, EarlyRun>()
	/** Calls whose early run was admitted by the budget: the batch does not charge them a second time. */
	private readonly earlyPaid = new Set<string>()
	/** Calls started while their reply streamed: each already has its own start and finish on the log. */
	private readonly earlyStarted = new Set<string>()
	private toolGate?: Semaphore

	/**
	 * The step's list where it has one; the turn's is the default.
	 *
	 * A loaded skill no longer narrows this. Its `allowed-tools` used to be
	 * intersected in here from the next batch on, which read the field as a
	 * restriction when it is a pre-approval; see `grantSkillTools`.
	 */
	private effectiveAllowedTools(): readonly string[] | undefined {
		return this.stepAllowedTools ?? this.config.allowedTools
	}

	/**
	 * Compile a skill's `allowed-tools` into pre-approvals for the rest of the
	 * turn, say what they would be, and record them only on `commit()`.
	 *
	 * Names resolve against THIS turn's registry, case-insensitively and
	 * through the Agent Skills aliases (`Read` is `read`, `WebFetch` is
	 * `web_fetch`), so a grant can only ever name a tool the turn already has.
	 * An entry that resolves to nothing, or to a tool every call of which is
	 * destructive (and therefore always reviewed), is reported and grants
	 * nothing.
	 *
	 * Two steps because the `skill` tool can still fail after it knows what
	 * to say — its instructions may not fit the output budget — and a skill
	 * the model never received must not have approved anything.
	 */
	private grantSkillTools(grant: {
		readonly skill: string
		readonly allowedTools: readonly string[]
		readonly skillDirectory?: string
	}): {
		readonly granted: readonly string[]
		readonly ignored: readonly {
			readonly entry: string
			readonly reason: string
		}[]
		readonly commit: () => void
	} {
		const grants = this.config.skillGrants
		if (!grants) return { granted: [], ignored: [], commit: () => {} }
		const tools = this.config.tools
		const byLowerName = new Map<string, string>()
		for (const name of tools.listNames()) byLowerName.set(name.toLowerCase(), name)
		// A grant can only ever name a tool this turn — or this step — can call.
		// The registry holds more than that when `allowedTools` withholds some,
		// and telling the model a withheld tool is pre-approved is a promise the
		// executor will refuse to keep.
		const allowed = this.effectiveAllowedTools()
		const compiled = compileSkillGrant(grant.allowedTools, {
			resolveTool: (name) => {
				const registered = byLowerName.get(name.toLowerCase())
				if (registered === undefined) return undefined
				const definition = tools.get(registered)
				const commandArgument = definition?.commandArgument
				return {
					name: registered,
					...(allowed !== undefined && !allowed.includes(registered) ? { unavailable: true } : {}),
					...(commandArgument === undefined ? {} : { commandArgument }),
					...(definition && isAlwaysDestructive(definition) ? { alwaysDestructive: true } : {}),
				}
			},
			...(grant.skillDirectory ? { skillDirectory: grant.skillDirectory } : {}),
		})
		return {
			granted: compiled.entries.map((entry) =>
				entry.pattern === undefined ? entry.tool : entry.declared,
			),
			ignored: compiled.ignored,
			commit: () => {
				grants.grant(grant.skill, compiled)
				if (compiled.ignored.length > 0) {
					this.log.warn('Skill allowed-tools entries were ignored', {
						'namzu.skill.name': grant.skill,
						'namzu.skill.ignored': compiled.ignored.map((item) => item.entry),
					})
				}
			},
		}
	}

	/**
	 * The host folder this session's next shell command starts in, for the
	 * read-only decision on a git line. Undefined inside a sandbox, whose files
	 * are not this host's.
	 */
	private shellDirectory(): string | undefined {
		if (this.sandboxed) return undefined
		try {
			return effectiveBashWorkingDirectory(this.config.sessionId, this.config.workingDirectory, {
				sandboxed: false,
			})
		} catch {
			return undefined
		}
	}

	private resolvePermissionMode(): PermissionMode {
		const configured = this.config.permissionMode
		return typeof configured === 'function' ? configured() : configured
	}

	// Every line a call reads, to decide on it or to run it, is read with what
	// earlier lines of this session declared: see `shell-session-state.ts`.
	evaluatePreparedAuthorization(toolName: string, input: unknown) {
		return withShellSession(
			this.config.sessionId,
			() => this.evaluatePreparedAuthorizationIn(toolName, input),
			this.shellDirectory(),
		)
	}

	prepareBatchForReview(...args: Parameters<ToolExecutor['prepareBatchForReviewIn']>) {
		return withShellSession(
			this.config.sessionId,
			() => this.prepareBatchForReviewIn(...args),
			this.shellDirectory(),
		)
	}

	reprepareBatchForReview(...args: Parameters<ToolExecutor['reprepareBatchForReviewIn']>) {
		return withShellSession(
			this.config.sessionId,
			() => this.reprepareBatchForReviewIn(...args),
			this.shellDirectory(),
		)
	}

	executeBatch(...args: Parameters<ToolExecutor['executeBatchIn']>) {
		return withShellSession(
			this.config.sessionId,
			() => this.executeBatchIn(...args),
			this.shellDirectory(),
		)
	}

	/**
	 * Start the calls of a reply that need no question while it is still
	 * streaming. Returns undefined when the turn switched this off.
	 *
	 * A call starts only when every call before it in the reply has started
	 * too, so a later read never overtakes an earlier write or a shell line
	 * that changes where later lines run, and one that may not overlap another
	 * waits for the runs before it. A call that does not qualify closes the
	 * gate: it and everything after it waits for the end of the reply and goes
	 * through the review as before. `admit` is asked after the tool's own facts
	 * hold, and answers for the turn's rules and mode.
	 */
	beginStreamingStarts(admit: StreamingAdmit): StreamingStarts | undefined {
		this.discardStreamingStarts()
		if (this.config.streamingToolStart === false) return undefined
		let markReplySaved!: () => void
		const replySaved = new Promise<void>((resolve) => {
			markReplySaved = resolve
		})
		const state: StreamingState = {
			replySaved,
			markReplySaved,
			abort: new AbortController(),
			admit,
			ids: new Set(),
			earlierPaths: [],
			expected: 0,
			closed: false,
			chain: Promise.resolve(),
			acted: false,
			queued: new Set(),
			runs: [],
		}
		this.streaming = state
		return {
			offer: (call) => {
				if (this.streaming !== state || state.closed) return
				if (call.index !== state.expected || call.id === '' || state.ids.has(call.id)) {
					state.closed = true
					return
				}
				state.expected++
				state.ids.add(call.id)
				state.firstId ??= call.id
				const reply = call.reply ?? { content: '', reasoning: [] }
				const toolCall: ToolCall = {
					id: call.id,
					type: 'function',
					function: { name: call.name, arguments: call.arguments },
				}
				state.chain = state.chain
					.then(() =>
						withShellSession(
							this.config.sessionId,
							() => this.considerStartingEarly(state, toolCall, reply),
							this.shellDirectory(),
						),
					)
					.catch((error: unknown) => {
						state.closed = true
						this.log.debug('A call was not started while the reply streamed', {
							'exception.message': error instanceof Error ? error.message : String(error),
						})
					})
			},
			discard: () => {
				if (this.streaming !== state) return
				if (state.acted) state.closed = true
				else this.discardStreamingStarts()
			},
			close: () => {
				if (this.streaming !== state) return
				state.closed = true
				state.declined = true
				this.dropQueuedStarts(state)
			},
			acted: () => state.acted,
		}
	}

	/**
	 * Whether the call ran, or is running, from a reply in which a call that
	 * changes something started before the reply ended. Such a call is never
	 * asked about again, denied or run a second time.
	 */
	startedBeforeReply(id: string): boolean {
		return this.streaming?.acted === true && this.earlyStarted.has(id)
	}

	/**
	 * The calls that started while their reply streamed, one of them changing
	 * something, and that no batch has answered yet. The loop saves them when
	 * the reply is not going to be saved the ordinary way.
	 */
	unansweredStarts(): { calls: ToolCall[]; reply: ReplySoFar } | undefined {
		const state = this.streaming
		if (!state?.acted || !state.reply || this.earlyRuns.size === 0) return undefined
		const calls = [...this.earlyRuns].map(([id, early]) => ({
			id,
			type: 'function' as const,
			function: { name: early.name, arguments: early.arguments },
		}))
		return { calls, reply: state.reply }
	}

	/**
	 * The reply is over: nothing more starts from it, and the call being looked
	 * at is waited for, so a batch and a late start can never both run one call.
	 * Given ids, only for a batch that answers one of the reply's calls.
	 */
	async endStreamingStarts(ids?: readonly ToolCall[]): Promise<void> {
		const state = this.streaming
		if (state === undefined || ids?.some((call) => state.ids.has(call.id)) === false) return
		state.closed = true
		await state.chain
		this.dropQueuedStarts(state)
	}

	/**
	 * A call still waiting for an earlier one has not run: it goes back to the
	 * ordinary path, where the review, a refusal or a Stop answers it.
	 */
	private dropQueuedStarts(state: StreamingState): void {
		for (const id of state.queued) {
			this.earlyRuns.delete(id)
			this.earlyStarted.delete(id)
		}
		state.queued.clear()
	}

	/** Wait for the calls of {@link unansweredStarts}, so their results are on the log. */
	async settleStarts(): Promise<void> {
		if (this.streaming?.acted !== true) return
		this.streaming.markReplySaved()
		const settled = await Promise.all([...this.earlyRuns.values()].map((early) => early.run))
		// A result screen that stopped the turn stops it before anything is asked.
		const halted = settled.find((run) => run.halted)?.halted
		if (halted) throw halted
	}

	/**
	 * Drop what the last reply started, unless it changed something: stop the
	 * calls still running and forget the rest. Their records stay in the log; nothing answers the model with
	 * them.
	 */
	discardStreamingStarts(): void {
		const state = this.streaming
		this.earlyPrepared.clear()
		this.earlyPaid.clear()
		this.earlyStarted.clear()
		this.abandonStreamingStarts()
		this.streaming = undefined
		if (state === undefined) return
		state.closed = true
		state.queued.clear()
		// A call that changed something is never cut off by the next reply: one
		// handed back as still running goes on.
		if (state.acted) return
		state.abort.abort(
			new DOMException('The reply that started this call was dropped.', 'AbortError'),
		)
	}

	/**
	 * Stop the calls this reply started that no batch claimed. A claimed call
	 * has left the table and is not touched, so a call handed back as still
	 * running keeps going.
	 */
	abandonStreamingStarts(): void {
		const reason = new DOMException('The reply that started this call was dropped.', 'AbortError')
		// What has changed something is let finish, so the log says what it came to.
		if (this.streaming?.acted !== true) {
			for (const early of this.earlyRuns.values()) early.abort.abort(reason)
		}
		this.earlyRuns.clear()
		this.earlyPrepared.clear()
		if (this.streaming) {
			this.streaming.closed = true
			this.streaming.queued.clear()
			this.streaming.markReplySaved()
		}
	}

	/**
	 * Keep, of the calls started early, only those the arriving batch answers
	 * with what they were started with: same name, same arguments, no denial.
	 * Any other early run is stopped, and its call goes through the batch as if
	 * it had not started.
	 */
	private reconcileEarlyRuns(
		toolCalls: readonly ToolCall[],
		denials: ToolCallDenials | undefined,
	): readonly EarlyRun[] {
		const reason = new DOMException('The reply that started this call was changed.', 'AbortError')
		const mine = new Map(toolCalls.map((call) => [call.id, call]))
		const dropped: EarlyRun[] = []
		for (const [id, early] of [...this.earlyRuns]) {
			if (this.startedBeforeReply(id)) continue
			const call = mine.get(id)
			const keep =
				call !== undefined &&
				call.function.name === early.name &&
				call.function.arguments === early.arguments &&
				!denials?.has(id)
			if (keep) continue
			early.abort.abort(reason)
			this.earlyRuns.delete(id)
			dropped.push(early)
		}
		return dropped
	}

	private async considerStartingEarly(
		state: StreamingState,
		toolCall: ToolCall,
		reply: ReplySoFar,
	): Promise<void> {
		if (state.closed || this.streaming !== state || state.abort.signal.aborted) return
		const name = toolCall.function.name
		const tool = this.config.tools.get(name)
		if (!tool) {
			state.closed = true
			return
		}
		// Asked before anything runs for the call, hooks included: a call that
		// cannot start early waits for the end of the reply with nothing done
		// on its behalf, so a reply that is retried or refused leaves no trace.
		let raw: unknown
		try {
			raw = JSON.parse(toolCall.function.arguments)
		} catch {
			state.closed = true
			return
		}
		// Only the tool's own facts are read here: validation, hooks and the
		// gate still see the call in their usual order, after this.
		// Under a tool-call budget a batch is admitted as one: a call that changes
		// something never runs ahead of a batch that may be refused whole.
		const acting =
			this.config.streamingToolStart !== 'read-only' && !this.toolCallBudget
				? state.admit.acting
				: undefined
		const early = (called: string, definition: ToolDefinition | undefined, input: unknown) => {
			if (startsBeforeReplyEnds(called, definition, input, this.toolSource(called))) return 'reads'
			// A terminal tool's result ends the turn: it waits for the whole reply.
			if (!acting || definition?.terminal) return undefined
			return actsBeforeReplyEnds(called, definition, input) ? 'acts' : undefined
		}
		const written = this.allowedNow(name) ? early(name, tool, raw) : undefined
		if (
			written === undefined ||
			(written === 'acts' &&
				!acting?.({
					id: toolCall.id,
					name,
					input: raw,
					review: { id: toolCall.id, name, input: raw },
				}))
		) {
			state.closed = true
			return
		}
		await this.awaitSandbox()
		const prepared = await this.prepareOne(toolCall, state.earlierPaths, true)
		if (this.streaming !== state) return
		// Kept even when the reply has just ended: its hooks ran, and run once.
		this.earlyPrepared.set(toolCall.id, prepared)
		if (state.closed) return
		const call = prepared.call
		const ready =
			call.kind === 'ready' &&
			prepared.escalation === undefined &&
			!prepared.scratchpadWrite &&
			call.hook?.permission === undefined &&
			this.allowedNow(call.toolName)
		const definition = ready ? this.config.tools.get(call.toolName) : undefined
		const kind = ready ? early(call.toolName, definition, call.input) : undefined
		if (kind === undefined) {
			state.closed = true
			return
		}
		const single = this.publishPreparedBatch(new Map([[toolCall.id, call]]), new Map(), new Set())
		const asked = {
			id: toolCall.id,
			name: call.toolName,
			input: call.input,
			...(kind === 'acts' ? { review: single.reviewCalls[0] } : {}),
		}
		const admitted = await state.admit(asked)
		if (!admitted) {
			state.closed = true
			return
		}
		// Nothing starts after a Stop, or once the reply is over.
		if (state.closed || this.streaming !== state || this.config.abortSignal.aborted) return
		const safe = definition?.isConcurrencySafe?.(call.input) === true
		const response = {
			message: { role: 'assistant', content: '', toolCalls: [toolCall] },
		} as unknown as ChatCompletionResponse
		const own = new AbortController()
		const stopWithReply = () => own.abort(state.abort.signal.reason)
		if (state.abort.signal.aborted) stopWithReply()
		else state.abort.signal.addEventListener('abort', stopWithReply, { once: true })
		let settleAdmission!: (paid: boolean) => void
		const admission = new Promise<boolean>((resolve) => {
			settleAdmission = resolve
		})
		let admissionReported = false
		const origin: EarlyOrigin = {
			admitted: (paid) => {
				if (admissionReported) return
				admissionReported = true
				if (paid) this.earlyPaid.add(toolCall.id)
				settleAdmission(paid)
			},
			signal: own.signal,
			firstCallId: state.firstId ?? toolCall.id,
			replySaved: state.replySaved,
			declined: () => state.declined === true,
		}
		const notRun = (): EarlySettled => {
			origin.admitted(false)
			return { outcome: undefined, observations: [] }
		}
		// Calls that may not run side by side run in the order written: this one
		// after every run before it, or, if it may overlap, after the last that
		// may not.
		const before = safe ? state.unsafeRun : state.runs.length > 0 && Promise.all(state.runs)
		const start = (): Promise<EarlySettled> => {
			// Dropped while it waited for an earlier call, or stopped with the reply.
			if (!state.queued.delete(toolCall.id) || own.signal.aborted || state.halted) {
				return Promise.resolve(notRun())
			}
			// The mode or an approval may have changed while it waited.
			if (before && kind === 'acts' && !state.admit.acting?.(asked)) {
				state.closed = true
				this.earlyRuns.delete(toolCall.id)
				this.earlyStarted.delete(toolCall.id)
				this.dropQueuedStarts(state)
				return Promise.resolve(notRun())
			}
			return this.executeBatch(
				response,
				undefined,
				undefined,
				single,
				undefined,
				undefined,
				undefined,
				origin,
			).then(
				(batch): EarlySettled => {
					origin.admitted(false)
					origin.ended = true
					return {
						outcome: batch.results[0],
						observations: batch.observations,
					}
				},
				(error: unknown): EarlySettled => {
					origin.ended = true
					if (!(error instanceof ToolResultHalted)) return notRun()
					state.halted = true
					return { ...notRun(), halted: error }
				},
			)
		}
		if (kind === 'acts') state.acted = true
		state.reply = reply
		this.earlyStarted.add(toolCall.id)
		state.queued.add(toolCall.id)
		const run = before ? before.then(start) : start()
		state.runs.push(run)
		if (!safe) state.unsafeRun = run
		this.earlyRuns.set(toolCall.id, {
			run,
			admission,
			abort: own,
			name: toolCall.function.name,
			arguments: toolCall.function.arguments,
			safe,
		})
	}

	/** Whether the step may call this tool now (the step's own list, else the turn's). */
	private allowedNow(toolName: string): boolean {
		const list = this.effectiveAllowedTools()
		return list === undefined || list.includes(toolName)
	}

	/** The review mode the turn is decided under, for the gate to read; empty when the turn names none. */
	private reviewModeFor(): { readonly reviewMode?: string } {
		const mode = this.config.reviewMode?.()
		return mode === undefined ? {} : { reviewMode: mode }
	}

	/**
	 * A shell call that names a `workdir` is read as the `cd <folder> &&` line it
	 * stands for, so every rule that reads a leading cd (the path check, the
	 * read-only allow, the git -C rules) reads this call the same way and a
	 * folder outside the roots is asked about exactly as a cd to it would be.
	 */
	private foldWorkdir(toolName: string, input: unknown): unknown {
		const asRecord = input as Record<string, unknown> | null
		if (
			toolName !== 'bash' ||
			asRecord === null ||
			typeof asRecord !== 'object' ||
			typeof asRecord.command !== 'string'
		) {
			return input
		}
		// A leading `cd` to the folder the call runs in is dropped when it runs, so it is read
		// without it here too: the compound it would make is not one.
		const named =
			typeof asRecord.workdir === 'string'
				? resolve(this.config.workingDirectory, asRecord.workdir)
				: undefined
		const bare = withoutCdToCurrent(
			asRecord.command,
			this.sandboxed ? undefined : (named ?? this.shellDirectory()),
		)
		if (named === undefined) return bare.dropped ? { ...asRecord, command: bare.command } : input
		return {
			...asRecord,
			command: `cd -- '${named.replace(/'/g, `'\\''`)}' && ${bare.command}`,
		}
	}

	/** Evaluate the turn's operator policy against one already-prepared value. */
	private evaluatePreparedAuthorizationIn(toolName: string, input: unknown) {
		return this.config.authorizationGate?.evaluate({
			toolName,
			toolInput: this.foldWorkdir(toolName, input),
			toolDef: this.config.tools.get(toolName),
			commandDialect: this.commandDialect(toolName),
			toolSource: this.toolSource(toolName),
			...this.reviewModeFor(),
		})
	}

	/**
	 * The shell a tool's command line will run in this turn, for the
	 * permission rules to read it in. A tool that does not say is `sh`, the
	 * reading that holds for any POSIX shell.
	 */
	commandDialect(toolName: string): ShellDialect {
		const tool = this.config.tools.get(toolName)
		return (
			tool?.commandDialect?.({
				sandboxed: this.sandboxed,
			}) ?? 'sh'
		)
	}

	/**
	 * Where `toolName` came from, for the gate's `allow_read_only` rule to
	 * tell an operator-trusted MCP server's `readOnlyHint` from an untrusted
	 * one's. `sourceOf` throws for a name the manager does not have, so this
	 * checks first rather than let an unknown nested-call name throw here
	 * instead of being refused by the gate itself.
	 */
	toolSource(toolName: string): ToolSourceRef | undefined {
		return this.config.tools.has(toolName) ? this.config.tools.sourceOf(toolName) : undefined
	}

	/**
	 * Resolve repairs and pre-tool hooks, then decode each call exactly once.
	 * The returned projection is what policy and a human review; execution later
	 * consumes the registry-owned preparations rather than parsing again.
	 */
	private async prepareBatchForReviewIn(
		response: ChatCompletionResponse,
		hostModifiedCallIds?: ReadonlySet<string>,
		/** A resumed batch's held calls, decided from the record; see `heldOnResume`. */
		held?: ReadonlySet<string>,
	): Promise<PreparedToolBatch> {
		assertUniqueToolCallIds(response.message.toolCalls ?? [])
		await this.endStreamingStarts(response.message.toolCalls ?? [])
		if ((response.message.toolCalls ?? []).length > 0) await this.awaitSandbox()
		const calls = new Map<string, PreparedDirectCall>()
		const escalations = new Map<string, ToolCallEscalation>()
		const scratchpadWrites = new Set<string>()
		const earlierPaths: string[] = []
		let asked = false
		for (const toolCall of response.message.toolCalls ?? []) {
			// Behind a question nothing is prepared: no hook runs, and nobody is asked
			// to approve a call that will not run.
			if (held ? held.has(toolCall.id) : asked) {
				calls.set(toolCall.id, behindQuestionPreparation(toolCall))
				continue
			}
			// A call the reply already prepared is not prepared again: its
			// `pre_tool_use` hooks have run once and run no second time.
			const early = this.earlyPrepared.get(toolCall.id)
			this.earlyPrepared.delete(toolCall.id)
			const same =
				early !== undefined &&
				early.toolCall.function.name === toolCall.function.name &&
				early.toolCall.function.arguments === toolCall.function.arguments &&
				!hostModifiedCallIds?.has(toolCall.id)
			const one = same
				? early
				: await this.prepareOne(toolCall, earlierPaths, !hostModifiedCallIds?.has(toolCall.id))
			if (same) {
				const path = changedByEarlier(one.call)
				if (path !== undefined) earlierPaths.push(path)
			}
			calls.set(toolCall.id, one.call)
			if (one.escalation) escalations.set(toolCall.id, one.escalation)
			if (one.scratchpadWrite) scratchpadWrites.add(toolCall.id)
			asked = one.call.toolName === ASK_USER_QUESTION_TOOL_NAME && one.call.kind !== 'synthetic'
		}
		this.config.abortSignal.throwIfAborted()
		return this.publishPreparedBatch(calls, escalations, scratchpadWrites)
	}

	/**
	 * One call, from what the model wrote to what the review reads. Shared by
	 * the batch and by a call started while the reply streams, so both see the
	 * same answer and the hooks run once.
	 */
	private async prepareOne(
		toolCall: ToolCall,
		earlierPaths: string[],
		repair: boolean,
	): Promise<EarlyPrepared> {
		const prepared = await this.prepareCall(this.withExcludedEscape(toolCall), repair)
		const beforeReview = await this.refusedBeforeReview(prepared, earlierPaths)
		const path = changedByEarlier(prepared)
		if (path !== undefined) earlierPaths.push(path)
		this.admitScratchpad(beforeReview)
		const rooted = await this.refusedOutsideRoot(beforeReview)
		const found = await this.escalationOrUnfinished(rooted)
		const call = this.withoutRefusedReach(rooted, found)
		const escalation = call === rooted ? this.withRetryOffer(toolCall, found) : undefined
		const scratchpadWrite = await this.writesScratchpad(call, escalation)
		return { toolCall, call, ...(escalation ? { escalation } : {}), scratchpadWrite }
	}

	private isAllowedToolFile(tool: ToolDefinition, path: string): boolean {
		return (
			(tool.execute === ReadFileTool.execute ||
				tool.execute === WriteFileTool.execute ||
				tool.execute === EditTool.execute) &&
			isAllowedFile(
				{
					workingDirectory: this.config.workingDirectory,
					allowedFiles: this.config.allowedFiles,
				},
				path,
			)
		)
	}

	/**
	 * A file tool's path outside the roots, refused with the host's own words
	 * (`QueryParams.outsideRootRefusal`) instead of the tool's generic one.
	 *
	 * It takes the place of the call like any refusal found while preparing it,
	 * so it holds in every permission mode and reaches no reviewer. Only a turn
	 * that refuses (`outsideRootAccess: 'refuse'`) and has no sandbox is looked
	 * at, and only a tool that declares `pathArgument`. The exemptions are the
	 * review's: the scratch folder is a root, and so is this session's retained
	 * output for `read`.
	 */
	/**
	 * {@link prepareDirectCall}, after a path that starts with a variable has been
	 * settled: `$NAMZU_SCRATCH/x` becomes the scratch folder's real path before any
	 * check sees it, and any other `$NAME` path is refused with the path to use.
	 */
	private async prepareCall(toolCall: ToolCall, providerInput = true): Promise<PreparedDirectCall> {
		const pathArgument = this.config.tools.get(toolCall.function.name)?.pathArgument
		const outcome =
			pathArgument === undefined
				? ({ kind: 'unchanged' } as const)
				: expandCallPathVariable(
						toolCall,
						pathArgument,
						this.config.scratchpadDirectory !== undefined && !this.sandboxed
							? this.config.scratchpadDirectory
							: undefined,
						this.config.workingDirectory,
					)
		const prepared = await prepareDirectCall(
			this.admissionHost(),
			outcome.kind === 'rewritten' ? outcome.toolCall : toolCall,
			providerInput,
		)
		if (this.viaByCall.has(toolCall.id))
			this.preparedInputs.set(toolCall.id, { input: prepared.input })
		if (this.viaByCall.has(toolCall.id) && prepared.toolName !== toolCall.function.name) {
			return {
				kind: 'synthetic',
				toolCall,
				toolName: toolCall.function.name,
				input: prepared.input,
				message: formatFailedToolOutput(
					undefined,
					`Tool "${toolCall.function.name}" was not run: a call made by a tool is not turned into a call to another tool.`,
				),
				isError: true,
			}
		}
		if (outcome.kind === 'refused' && prepared.kind !== 'synthetic') {
			return {
				kind: 'synthetic',
				toolCall: prepared.toolCall,
				toolName: prepared.toolName,
				input: prepared.input,
				message: formatFailedToolOutput(undefined, outcome.message),
				isError: true,
			}
		}
		return prepared
	}

	/**
	 * The offer's wording belongs to the one call it was made for: the same id
	 * AND the same arguments. A later call that borrows the id (the model picks
	 * ids) is an ordinary request and is worded as one.
	 */
	private withRetryOffer(
		toolCall: ToolCall,
		escalation: ToolCallEscalation | undefined,
	): ToolCallEscalation | undefined {
		const offer = this.retryOffers.get(toolCall.id)
		if (
			offer === undefined ||
			offer.arguments !== toolCall.function.arguments ||
			escalation?.sandboxEscape !== true
		) {
			return escalation
		}
		return { ...escalation, afterSandboxFailure: offer.kind }
	}

	/** Calls that failed inside the sandbox for a sandbox reason, by call id, with the arguments that failed. */
	private readonly sandboxViolations = new Map<
		string,
		{ kind: 'network-cut' | 'denial'; arguments: string }
	>()
	/** Calls being re-offered outside the sandbox after such a failure, by the new call id. */
	private readonly retryOffers = new Map<
		string,
		{ kind: 'network-cut' | 'denial'; arguments: string }
	>()

	private noteSandboxViolation(
		id: string,
		toolName: string,
		input: unknown,
		data: unknown,
		sent: string,
	): void {
		if (this.config.sandboxEscape !== 'review' || !this.sandboxed) return
		const argument = this.config.tools.get(toolName)?.sandboxEscapeArgument
		if (argument === undefined || input === null || typeof input !== 'object') return
		const given = input as Record<string, unknown>
		if (given[argument] === true || given.run_in_background === true) return
		const kind = (data as { sandboxAttribution?: unknown } | null | undefined)?.sandboxAttribution
		if (kind === 'network-cut' || kind === 'denial') {
			this.sandboxViolations.set(id, { kind, arguments: sent })
		}
	}

	/**
	 * The call that failed on a sandbox boundary, as the same call asking to run
	 * outside it. `undefined` when the failure was not the sandbox's, or the call
	 * already asked. Reading it forgets it: one offer per failed call.
	 */
	takeSandboxRetry(
		toolCall: ToolCall,
	): { toolCall: ToolCall; kind: 'network-cut' | 'denial' } | undefined {
		const failed = this.sandboxViolations.get(toolCall.id)
		if (failed === undefined) return undefined
		this.sandboxViolations.delete(toolCall.id)
		// Only the call that failed is offered: a different call under the same
		// id is not what the failure was about.
		if (failed.arguments !== toolCall.function.arguments) return undefined
		const kind = failed.kind
		const argument = this.config.tools.get(toolCall.function.name)?.sandboxEscapeArgument
		if (argument === undefined) return undefined
		let input: unknown
		try {
			input = JSON.parse(toolCall.function.arguments || '{}')
		} catch {
			return undefined
		}
		if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined
		const id = sandboxRetryId(toolCall.id)
		const asked = JSON.stringify({ ...(input as Record<string, unknown>), [argument]: true })
		this.retryOffers.set(id, { kind, arguments: asked })
		return {
			kind,
			toolCall: {
				...toolCall,
				id,
				function: { ...toolCall.function, arguments: asked },
			},
		}
	}

	/**
	 * A sandboxed shell call whose whole line is named in
	 * `sandbox.excludedCommands`, as the same call asking to leave the sandbox:
	 * its arguments carry the tool's escape argument before the call is
	 * prepared, so the preparation, the review, the confirmation by id and the
	 * audit record are the ones an explicit request gets. The setting only
	 * chooses where an approved call runs; it approves nothing.
	 */
	private withExcludedEscape(toolCall: ToolCall): ToolCall {
		const entries = this.config.sandboxExcludedCommands
		if (!entries?.length) return toolCall
		if (this.config.sandboxEscape !== 'review' || !this.sandboxed) return toolCall
		const tool = this.config.tools.get(toolCall.function.name)
		const argument = tool?.sandboxEscapeArgument
		if (tool === undefined || argument === undefined || tool.name !== 'bash') return toolCall
		let input: unknown
		try {
			input = JSON.parse(toolCall.function.arguments || '{}')
		} catch {
			return toolCall
		}
		if (input === null || typeof input !== 'object' || Array.isArray(input)) return toolCall
		const given = input as Record<string, unknown>
		if (given[argument] === true || given.run_in_background === true) return toolCall
		if (typeof given.command !== 'string' || !isExcludedCommandLine(given.command, entries)) {
			return toolCall
		}
		return {
			...toolCall,
			function: {
				...toolCall.function,
				arguments: JSON.stringify({ ...given, [argument]: true }),
			},
		}
	}

	/**
	 * Why a call that reaches outside the roots no longer may: the person refused that after the
	 * turn began (`QueryParams.outsideRootRefused`). Asked when the call is prepared and again
	 * when it is about to run, since a review can stand between the two.
	 */
	private refusedReach(escalation: ToolCallEscalation | undefined): string | undefined {
		const paths = escalation?.outsidePaths
		if (!paths?.length || this.config.outsideRootRefused?.() !== true) return undefined
		return `${paths.join(', ')} is outside the working directory. ${this.config.outsideRootRefusal ?? 'Files outside it are now refused.'}`
	}

	/** A ready call answered with that refusal, so that no reviewer is asked about it. */
	private withoutRefusedReach(
		call: PreparedDirectCall,
		escalation: ToolCallEscalation | undefined,
	): PreparedDirectCall {
		const why = call.kind === 'ready' ? this.refusedReach(escalation) : undefined
		if (call.kind !== 'ready' || why === undefined) return call
		return {
			kind: 'synthetic',
			toolCall: call.toolCall,
			toolName: call.toolName,
			input: call.input,
			message: formatFailedToolOutput(undefined, why),
			isError: true,
		}
	}

	private async refusedOutsideRoot(call: PreparedDirectCall): Promise<PreparedDirectCall> {
		const note = this.config.outsideRootRefusal
		if (call.kind !== 'ready' || note === undefined) return call
		if (this.config.outsideRootAccess !== 'refuse' || this.sandboxed) return call
		const tool = this.config.tools.get(call.toolName)
		if (tool?.pathArgument === undefined) return call
		if (call.input === null || typeof call.input !== 'object') return call
		const value = (call.input as Record<string, unknown>)[tool.pathArgument]
		if (typeof value !== 'string') return call
		try {
			const retained =
				tool.name === 'read' &&
				((await resolveRetainedOutput(this.outputDirectory(), value)) ||
					(await resolveJobOutput(this.jobOutputDirectory(), value)))
			if (retained || this.isAllowedToolFile(tool, value)) return call
			const outside = await pathOutsideRoots(this.fileRootsNow(), value)
			if (outside === undefined) return call
			return {
				kind: 'synthetic',
				toolCall: call.toolCall,
				toolName: call.toolName,
				input: call.input,
				message: formatFailedToolOutput(
					undefined,
					`${outside} is outside the working directory. ${note}`,
				),
				isError: true,
			}
		} catch {
			this.config.abortSignal.throwIfAborted()
			return call
		}
	}

	/**
	 * A ready call the tool already knows cannot run, answered now instead of
	 * after a reviewer has been asked about it (`ToolDefinition.refuseBeforeReview`).
	 *
	 * The refusal takes the place of the call, as any other refusal found while
	 * preparing it does: it reaches no reviewer, runs nothing and answers the
	 * model with the tool's own text. A hook that throws objects to nothing.
	 */
	private async refusedBeforeReview(
		call: PreparedDirectCall,
		earlierPaths: readonly string[],
	): Promise<PreparedDirectCall> {
		if (call.kind !== 'ready') return call
		const tool = this.config.tools.get(call.toolName)
		if (!tool?.refuseBeforeReview) return call
		// An earlier call in the same batch may read or write this path first,
		// which can make the call valid by the time it runs; the tool's own
		// check at run time answers it then.
		const path = changedByEarlier(call)
		if (path !== undefined) {
			const target = resolve(this.config.workingDirectory, path)
			if (earlierPaths.some((p) => resolve(this.config.workingDirectory, p) === target)) return call
		}
		try {
			const refusal = await tool.refuseBeforeReview(call.input, this.buildToolContext())
			this.config.abortSignal.throwIfAborted()
			if (!refusal) return call
			return {
				kind: 'synthetic',
				toolCall: call.toolCall,
				toolName: call.toolName,
				input: call.input,
				message: formatFailedToolOutput(undefined, refusal.error),
				isError: true,
				...(refusal.facts ? { facts: refusal.facts } : {}),
			}
		} catch {
			this.config.abortSignal.throwIfAborted()
			return call
		}
	}

	/**
	 * {@link escalationOf}, except that a check which itself throws is not
	 * read as "nothing found". The failure becomes an escalation of its own
	 * (`unfinishedCheck`), which no mode approves in advance: a call whose
	 * safety checks did not run is the one a person must look at.
	 */
	private async escalationOrUnfinished(
		call: PreparedSafetyCall,
	): Promise<ToolCallEscalation | undefined> {
		try {
			return await this.escalationOf(call)
		} catch (error) {
			this.config.abortSignal.throwIfAborted()
			// A fixed sentence and a code, never the error's own message: this text
			// goes into the audit trail and the prompt a person or the classifier
			// reads, and a message can carry a path or a command line.
			const code = (error as { code?: unknown } | null)?.code
			const label =
				typeof code === 'string' && /^[\w.-]{1,40}$/.test(code)
					? code
					: error instanceof Error && /^\w{1,40}$/.test(error.name)
						? error.name
						: 'unknown'
			return { unfinishedCheck: `the safety checks did not finish (${label})` }
		}
	}

	/**
	 * What a prepared call reaches past the turn's boundary, decided on the
	 * value that will execute — after repairs and pre-tool hooks, so a hook
	 * that rewrites a path is reviewed under the path it wrote.
	 *
	 * Each half is computed only when the turn asked for it; with neither,
	 * this is `undefined` for every call and the tools refuse as they always
	 * have. Paths are looked at only without a sandbox: inside one the tools
	 * resolve against the sandbox's own root, and a host path outside the
	 * roots is not mounted there to be approved. The escape is looked at only
	 * WITH one, since without one there is nothing to escape.
	 */
	private async escalationOf(call: PreparedSafetyCall): Promise<ToolCallEscalation | undefined> {
		if (call.kind === 'synthetic') return undefined
		const tool = this.config.tools.get(call.toolName)
		if (!tool || call.input === null || typeof call.input !== 'object') return undefined
		const input = call.input as Record<string, unknown>
		const sandboxed = this.sandboxed
		const shellCwd =
			tool.execute === BashTool.execute
				? effectiveBashWorkingDirectory(this.config.sessionId, this.config.workingDirectory, {
						sandboxed,
					})
				: tool.execute === PowerShellTool.execute
					? effectivePowerShellWorkingDirectory(
							this.config.sessionId,
							this.config.workingDirectory,
							{ sandboxed },
						)
					: undefined
		if (shellCwd !== undefined) this.preparedBashDirectories.set(call, shellCwd)
		if (shellCwd !== undefined && typeof input.workdir === 'string') {
			this.preparedBashWorkdirs.set(
				call,
				physicalWorkdir(this.config.workingDirectory, input.workdir),
			)
		}
		let outsidePaths: string[] | undefined
		if (
			this.config.outsideRootAccess === 'review' &&
			!sandboxed &&
			tool.pathArgument !== undefined
		) {
			const value = input[tool.pathArgument]
			if (typeof value === 'string') {
				// This session's own retained output is not "outside": it is where the
				// result that was cut told the model to look.
				const retained =
					tool.name === 'read' &&
					((await resolveRetainedOutput(this.outputDirectory(), value)) ||
						(await resolveJobOutput(this.jobOutputDirectory(), value)))
				const outside =
					retained || this.isAllowedToolFile(tool, value)
						? undefined
						: await pathOutsideRoots(this.fileRootsNow(), value)
				if (outside !== undefined) outsidePaths = [outside]
			}
		}
		const sandboxEscape =
			this.config.sandboxEscape === 'review' &&
			sandboxed &&
			tool.sandboxEscapeArgument !== undefined &&
			input[tool.sandboxEscapeArgument] === true
		const unknownProgram = this.unknownProgramOf(tool, input, sandboxed)
		const reaches = await this.pathEscalationsOf(tool, input, sandboxed, shellCwd)
		if (reaches.outsidePaths.length > 0) {
			outsidePaths = [...new Set([...(outsidePaths ?? []), ...reaches.outsidePaths])]
		}
		const protectedPaths = reaches.protectedPaths
		const removal = reaches.dangerousRemoval
		if (
			!outsidePaths &&
			!sandboxEscape &&
			unknownProgram === undefined &&
			protectedPaths.length === 0 &&
			removal === undefined
		) {
			return undefined
		}
		return {
			...(outsidePaths ? { outsidePaths } : {}),
			...(sandboxEscape ? { sandboxEscape: true as const } : {}),
			...(unknownProgram !== undefined ? { unknownProgram } : {}),
			...(protectedPaths.length > 0 ? { protectedPaths } : {}),
			...(removal !== undefined ? { dangerousRemoval: removal } : {}),
		}
	}

	/**
	 * What the call's own arguments write or remove that no mode may approve in
	 * advance, and, for a shell line, the paths outside the roots it names.
	 *
	 * The protected-path and removal floors hold whether or not the turn reviews
	 * outside paths and whether or not it is sandboxed: they are about what the
	 * write plants and what the removal destroys, not about where the turn is
	 * allowed to look. The outside-path half follows `outsideRootAccess`, as the
	 * file tools' own does.
	 */
	private async pathEscalationsOf(
		tool: Pick<
			ToolDefinition,
			| 'name'
			| 'pathArgument'
			| 'commandArgument'
			| 'commandDialect'
			| 'commandLanguage'
			| 'isReadOnly'
		>,
		input: Record<string, unknown>,
		sandboxed: boolean,
		shellCwd?: string,
	): Promise<{
		outsidePaths: readonly string[]
		protectedPaths: readonly string[]
		dangerousRemoval?: string
	}> {
		const roots = this.rootsNow()
		const protectedPaths: string[] = []
		let outsidePaths: readonly string[] = []
		let removal: string | undefined
		if (tool.pathArgument !== undefined && tool.isReadOnly?.(input) !== true) {
			const value = input[tool.pathArgument]
			if (typeof value === 'string') {
				const hit = await declaredWriteEscalation(
					this.fileRootsNow(),
					value,
					this.config.outsideRootAccess === 'review' && !sandboxed,
					WORKFLOW_FOLDER_TOOLS.has(tool.name) ? this.config.sessionId : undefined,
				)
				if (hit !== undefined) protectedPaths.push(hit)
			}
		}
		if (tool.commandArgument !== undefined) {
			// A `workdir` is read as the `cd` it stands for, so a folder outside the roots is asked about.
			const line = (this.foldWorkdir(tool.name, input) as Record<string, unknown>)[
				tool.commandArgument
			]
			if (typeof line === 'string') {
				const dialect = tool.commandDialect?.({ sandboxed }) ?? 'sh'
				const find =
					tool.commandLanguage === 'powershell'
						? (
								text: string,
								_dialect: ShellDialect,
								context: Parameters<typeof shellEscalations>[2],
							) => powershellEscalations(text, context)
						: shellEscalations
				const found = await find(line, dialect, {
					roots,
					...(shellCwd !== undefined ? { cwd: shellCwd } : {}),
					reviewOutside: this.config.outsideRootAccess === 'review' && !sandboxed,
					...(this.scratchpadReady !== undefined && !sandboxed
						? { scratchpadDirectory: this.scratchpadReady }
						: {}),
					topLevel: this.config.outsideRootAccess === 'review' && !sandboxed,
				})
				protectedPaths.push(...found.protectedPaths)
				outsidePaths = found.outsidePaths
				removal = found.dangerousRemoval
			}
		}
		return {
			outsidePaths,
			protectedPaths: [...new Set(protectedPaths)],
			...(removal !== undefined ? { dangerousRemoval: removal } : {}),
		}
	}

	/**
	 * Why a command's own program name is not knowable ahead of running it,
	 * in a tool's `commandArgument`, or undefined. Delegates to
	 * {@link unknownProgramInLine} — the SDK's one answer to this question,
	 * shared with that function's own tests so they cannot drift from what
	 * this method actually calls the way an independent test mirror once
	 * did. Checked whether or not the turn is sandboxed: a program nobody
	 * can name before it runs is exactly as unverifiable inside a sandbox as
	 * outside one.
	 */
	private unknownProgramOf(
		tool: {
			commandArgument?: string
			commandDialect?: ToolDefinition['commandDialect']
		},
		input: Record<string, unknown>,
		sandboxed: boolean,
	): string | undefined {
		if (tool.commandArgument === undefined) return undefined
		const value = input[tool.commandArgument]
		if (typeof value !== 'string') return undefined
		const dialect = tool.commandDialect?.({ sandboxed }) ?? 'sh'
		return unknownProgramInLine(value, dialect)
	}

	/** Re-prepare only calls whose raw input a reviewer actually changed. */
	private async reprepareBatchForReviewIn(
		response: ChatCompletionResponse,
		previous: PreparedToolBatch,
		changedCallIds: ReadonlySet<string>,
	): Promise<PreparedToolBatch> {
		assertUniqueToolCallIds(response.message.toolCalls ?? [])
		if (!this.preparedBatches.has(previous)) {
			throw new Error('Prepared tool batch is not owned by this executor.')
		}
		const calls = new Map((previous as OwnedPreparedToolBatch).calls)
		const escalations = new Map((previous as OwnedPreparedToolBatch).escalations)
		const scratchpadWrites = new Set((previous as OwnedPreparedToolBatch).scratchpadWrites)
		const earlierPaths: string[] = []
		for (const toolCall of response.message.toolCalls ?? []) {
			if (changedCallIds.has(toolCall.id)) {
				const beforeReview = await this.refusedBeforeReview(
					await this.prepareCall(this.withExcludedEscape(toolCall), false),
					earlierPaths,
				)
				this.admitScratchpad(beforeReview)
				const rooted = await this.refusedOutsideRoot(beforeReview)
				const found = await this.escalationOrUnfinished(rooted)
				const call = this.withoutRefusedReach(rooted, found)
				calls.set(toolCall.id, call)
				const escalation = call === rooted ? found : undefined
				if (escalation) escalations.set(toolCall.id, escalation)
				else escalations.delete(toolCall.id)
				if (await this.writesScratchpad(call, escalation)) scratchpadWrites.add(toolCall.id)
				else scratchpadWrites.delete(toolCall.id)
			}
			const prepared = calls.get(toolCall.id)
			const path = prepared ? inputPathOf(prepared) : undefined
			if (path !== undefined) earlierPaths.push(path)
		}
		this.config.abortSignal.throwIfAborted()
		return this.publishPreparedBatch(calls, escalations, scratchpadWrites)
	}

	private publishPreparedBatch(
		calls: ReadonlyMap<string, PreparedDirectCall>,
		escalations: ReadonlyMap<string, ToolCallEscalation>,
		scratchpadWrites: ReadonlySet<string>,
	): PreparedToolBatch {
		const reviewCalls = [...calls.values()]
			.filter(
				(call): call is Exclude<PreparedDirectCall, { kind: 'synthetic' }> =>
					call.kind !== 'synthetic',
			)
			.map((call) => {
				const escalation = escalations.get(call.toolCall.id)
				const hookPermission = call.hook?.permission
				return {
					id: call.toolCall.id,
					name: call.toolName,
					input: call.input,
					...(escalation ? { escalation } : {}),
					...(hookPermission ? { hookPermission } : {}),
					...(scratchpadWrites.has(call.toolCall.id) ? { scratchpadWrite: true as const } : {}),
				}
			})
		const batch: OwnedPreparedToolBatch = Object.freeze({
			reviewCalls: Object.freeze(reviewCalls),
			calls: new Map(calls),
			escalations: new Map(escalations),
			scratchpadWrites: new Set(scratchpadWrites),
		})
		this.preparedBatches.add(batch)
		return batch
	}

	private async executeBatchIn(
		response: ChatCompletionResponse,
		denials?: ToolCallDenials,
		prior?: PriorToolResults,
		preparedBatch?: PreparedToolBatch,
		declines?: ToolCallDeclines,
		review?: ReviewedExecution,
		detach?: BatchDetach,
		origin?: EarlyOrigin,
		nested?: NestedCallOrigin,
	): Promise<ToolExecutionBatch> {
		const toolCalls = response.message.toolCalls
		if (!toolCalls) {
			return { messages: [], results: [], observations: [] }
		}
		assertUniqueToolCallIds(toolCalls)
		if (toolCalls.length > 0) await this.awaitSandbox()

		// Sampled here, once, and held for every call below. See the note on
		// `permissionMode` in the config type.
		if (this.batchModeDepth++ === 0) this.batchMode = this.resolvePermissionMode()
		try {
			// A nested call's batch is not the reply's, so it says nothing about what
			// the reply started early.
			if (origin === undefined && nested === undefined) {
				await this.endStreamingStarts(toolCalls)
				// A call collected from the reply keeps what it has already dispatched.
				for (const call of toolCalls)
					if (!this.earlyRuns.has(call.id)) this.nestedCalls.delete(call.id)
				// A dropped run's call is charged once: by the slot the run took, if
				// the budget gave it one, else here. So its admission is awaited.
				const dropped = this.reconcileEarlyRuns(toolCalls, denials)
				if (dropped.length > 0) await Promise.all(dropped.map((early) => early.admission))
			}
			const owned = preparedBatch as OwnedPreparedToolBatch | undefined
			if (owned && !this.preparedBatches.has(owned)) {
				throw new Error('Prepared tool batch is not owned by this executor.')
			}
			const unpaid = toolCalls.filter(
				(call) =>
					prior?.get(call.id) === undefined &&
					!(
						origin === undefined &&
						(this.earlyRuns.has(call.id) || this.earlyPaid.delete(call.id))
					),
			).length
			// A batch that only collects calls already running asks for nothing,
			// which a stopped turn must still be able to do.
			const refusal =
				this.toolCallBudget && !(unpaid === 0 && this.earlyRuns.size > 0)
					? await this.toolCallBudget.admit(
							unpaid,
							nested ? 'nested' : 'batch',
							this.config.abortSignal,
						)
					: undefined
			origin?.admitted(refusal === undefined)
			if (refusal) {
				const refused = new Map(denials)
				for (const call of toolCalls) if (!refused.has(call.id)) refused.set(call.id, refusal)
				return await this.runBatch(
					toolCalls,
					refused,
					prior,
					owned,
					declines,
					review,
					detach,
					origin,
					nested,
				)
			}
			return await this.runBatch(
				toolCalls,
				denials,
				prior,
				owned,
				declines,
				review,
				detach,
				origin,
				nested,
			)
		} finally {
			// Cleared so a later single execution outside a batch resolves
			// live rather than inheriting the last batch's sample.
			if (--this.batchModeDepth === 0) this.batchMode = undefined
			// A run that never reached the budget holds no slot.
			origin?.admitted(false)
		}
	}

	/**
	 * A call that started while its reply streamed asks only once the reply is
	 * saved: a turn that waits for the answer must hold the call that asked.
	 */
	private pauseFor(
		toolUseId: string,
		toolPause: NonNullable<ToolExecutorConfig['toolPause']>,
		origin: EarlyOrigin | undefined,
	): RequestToolPause {
		const pause = toolPause(toolUseId)
		if (!origin) return pause
		return async (request) => {
			await origin.replySaved
			// Nobody is asked for a call that ended while it waited.
			if (origin.ended || this.config.abortSignal.aborted || origin.signal.aborted)
				return { status: 'aborted' }
			return pause(request)
		}
	}

	private async runBatch(
		toolCalls: readonly ToolCall[],
		denials?: ToolCallDenials,
		prior?: PriorToolResults,
		preparedBatch?: OwnedPreparedToolBatch,
		declines?: ToolCallDeclines,
		review?: ReviewedExecution,
		detach?: BatchDetach,
		origin?: EarlyOrigin,
		nested?: NestedCallOrigin,
	): Promise<ToolExecutionBatch> {
		this.log.debug('Executing tool batch', {
			[NAMZU.TURN_ID]: this.config.turnId,
			'namzu.runtime.tool_count': toolCalls.length,
			'namzu.runtime.denied_count': denials?.size ?? 0,
			'namzu.runtime.recovered_count': prior?.size ?? 0,
			'namzu.tool.names': toolCalls.map((tc) => tc.function.name),
		})

		// One context per call so each execution can see its own
		// `toolUseId`. The base context is built once; we spread + add
		// per-call to keep allocations cheap.
		// A call this reply already ran keeps the record its own run made.
		for (const call of toolCalls) {
			if (origin !== undefined || !this.earlyRuns.has(call.id)) {
				this.recordedObservations.delete(call.id)
			}
		}
		const observations: ToolResultObservation[] = []
		const recordObservation = (observation: ToolResultObservation): void => {
			observations.push(observation)
			nested?.recordObservation(observation)
		}
		const baseContext = this.buildToolContext(recordObservation)
		// A model response is the ownership boundary for concurrent siblings.
		// Scope the first call id to its durable turn: custom providers are not
		// required to make call ids globally unique, so the raw id alone could
		// collide with a later turn retained by a host-side activity monitor.
		const firstToolUseId = origin?.firstCallId ?? toolCalls[0]?.id
		const toolBatchId =
			firstToolUseId && !nested
				? JSON.stringify([String(baseContext.turnId), firstToolUseId])
				: undefined

		// Respect each tool's `concurrencySafe` flag. Read-only tools
		// (ls/grep/glob/…) run in parallel; tools that mutate shared state
		// (edit/write/bash — `concurrencySafe: false`) are serialized in
		// a single chain, so e.g. several `edit` calls to the SAME file in one
		// turn apply one-after-another instead of racing read→modify→write
		// (which let the last writer clobber the rest). Results are written by
		// index to preserve the original tool-call order.
		const results: ToolCallOutcome[] = new Array(toolCalls.length)
		// Calls handed back to the model as still running (see `detach`), and the
		// ones among them whose real outcome has been reported.
		const handedBack = new Set<string>()
		const reported = new Set<string>()
		// Calls that have begun; one queued behind a serial or barrier call has not.
		const started = new Set<string>()
		const reportLate = (outcome: ToolCallOutcome): void => {
			if (reported.has(outcome.toolCallId)) return
			reported.add(outcome.toolCallId)
			detach?.calls.settle(outcome)
		}
		const parallel: Promise<void>[] = []
		let serial: Promise<void> = Promise.resolve()
		let barrier: Promise<void> | undefined
		const schedule = (run: () => Promise<void>, safe: boolean, isBarrier: boolean): void => {
			if (isBarrier) {
				// Settle the entire preceding segment, even when host plumbing
				// rejects. A rejected host operation prevents dependent execution.
				barrier = Promise.allSettled([...parallel, serial]).then(async (settled) => {
					const failed = settled.find((entry) => entry.status === 'rejected')
					if (failed?.status === 'rejected') throw failed.reason
					await run()
				})
				parallel.length = 0
				serial = barrier
			} else if (safe) {
				parallel.push(barrier ? barrier.then(run) : run())
			} else {
				serial = serial.then(run)
			}
		}
		// Bounded fan-out. A model emitting fifty parallel reads used to open
		// fifty file handles and fifty activity records simultaneously; the
		// gate keeps that at a working-set size while preserving completion
		// order independence.
		this.toolGate ??= new Semaphore(this.config.maxToolConcurrency ?? DEFAULT_TOOL_CONCURRENCY)
		const gate = nested?.gate ?? this.toolGate
		// Under a per-call review the calls to run are collected here and walked
		// afterwards; refusals that were settled before the review need no walk.
		const reviewUnits: ReviewUnit[] = []
		// A prepared batch already says which calls are held behind a question.
		const behind =
			origin !== undefined || nested !== undefined
				? undefined
				: preparedBatch
					? new Set(
							[...preparedBatch.calls.values()].flatMap((call) =>
								call.kind === 'synthetic' && call.message === NOT_RUN_BEHIND_QUESTION
									? [call.toolCall.id]
									: [],
							),
						)
					: callsBehindQuestion(toolCalls)
		/** Runs from the reply that a review's walk finds in flight. */
		const claimed: ClaimedRun[] = []
		toolCalls.forEach((toolCall, i) => {
			const preparedCall = preparedBatch?.calls.get(toolCall.id)
			const tool = this.config.tools.get(preparedCall?.toolName ?? toolCall.function.name)
			let input: unknown = preparedCall?.input ?? {}
			let isBarrier = tool?.executionBarrier === true
			try {
				if (!preparedBatch?.calls.has(toolCall.id)) {
					input = JSON.parse(toolCall.function.arguments || '{}')
				}
				isBarrier = isExecutionBarrier(tool, input)
			} catch {
				// non-JSON args → treat as unsafe (serialize), the conservative path
			}
			const earlyRun = origin === undefined ? this.earlyRuns.get(toolCall.id) : undefined
			if (earlyRun !== undefined) {
				// This call already started while the reply streamed. Its real
				// answer is awaited here and lands in the call's own place, so the
				// results stay in the model's order whatever finished first.
				this.earlyRuns.delete(toolCall.id)
				started.add(toolCall.id)
				this.streaming?.markReplySaved()
				const claim = () =>
					earlyRun.run.then(async (settled) => {
						if (settled.halted) throw settled.halted
						const outcome: ToolCallOutcome = settled.outcome ?? {
							toolCallId: toolCall.id,
							toolName: toolCall.function.name,
							output: `Error: Tool "${toolCall.function.name}" did not complete — it was stopped before it produced a result.`,
							isError: true,
						}
						for (const observation of settled.observations) recordObservation(observation)
						// A run that never began wrote no end of its own.
						if (settled.outcome === undefined) {
							await this.emitEvent({
								type: 'tool_completed',
								turnId: this.config.turnId,
								toolUseId: toolCall.id,
								toolName: outcome.toolName,
								result: outcome.output,
								isError: true,
							})
						}
						if (handedBack.has(toolCall.id)) reportLate(outcome)
						else results[i] = outcome
					})
				// A run that may not overlap holds what comes after it, as it
				// does in a batch nothing started early.
				if (review) {
					claimed.push({
						index: i,
						safe: earlyRun.safe,
						done: claim(),
						stop: (reason) => earlyRun.abort.abort(reason),
					})
				} else if (earlyRun.safe) parallel.push(claim())
				else schedule(claim, true, true)
				return
			}
			const recovered = prior?.get(toolCall.id)
			if (recovered !== undefined) {
				// This call already ran, in a process that died before the
				// batch settled. Re-running it would be a second charge, a
				// second email, a second row deleted — so the recorded result
				// answers the `tool_use` block and the tool is not touched.
				results[i] = {
					toolCallId: toolCall.id,
					toolName: toolCall.function.name,
					output: recovered.result,
					isError: recovered.isError,
					...(recovered.inputFailure ? { inputFailure: recovered.inputFailure } : {}),
					...(recovered.skipped ? { skipped: true as const } : {}),
					...(recovered.structuredResultJson !== undefined
						? { structuredResultJson: recovered.structuredResultJson }
						: {}),
				}
				if (isBarrier && !review) schedule(async () => {}, true, true)
				return
			}

			if (behind?.has(toolCall.id)) {
				const recordSkipped = async () => {
					results[i] = await this.recordSyntheticPreparation(behindQuestionPreparation(toolCall))
				}
				// It depends on nothing before it, a barrier included.
				parallel.push(recordSkipped())
				return
			}

			const denialReason = denials?.get(toolCall.id)
			if (denialReason !== undefined) {
				// Denied calls never touch the tool; they still get a result
				// message so the assistant turn stays fully answered. They can
				// overlap other calls within a segment, respecting its barriers.
				const recordDenied = async () => {
					results[i] = await this.recordDenial(
						toolCall,
						denialReason,
						preparedCall,
						declines?.get(toolCall.id),
					)
				}
				if (review) parallel.push(recordDenied())
				else schedule(recordDenied, true, isBarrier)
				return
			}
			// Per-call, because the event has to name which call it is about:
			// a batch can run several tools at once and a host rendering them
			// side by side needs to know whose progress this is.
			const progress = new ToolProgressPublisher(this.emitEvent, {
				type: 'tool_progress',
				turnId: this.config.turnId,
				toolUseId: toolCall.id as ToolUseId,
				toolName: toolCall.function.name,
			})
			// Reached only by a call that was not denied, and a call carrying an
			// escalation cannot skip review (`runToolReview` routes it to a
			// decision, and refuses an escape the decision did not confirm), so
			// this grants what a reviewer approved for THIS call and nothing
			// more. A batch executed without a preparation carries none.
			const escalation = preparedBatch?.escalations.get(toolCall.id)
			const ctx: ToolContext = {
				...baseContext,
				toolUseId: toolCall.id,
				...(toolBatchId ? { toolBatchId } : {}),
				...(escalation?.outsidePaths ? { approvedPaths: escalation.outsidePaths } : {}),
				...(escalation?.sandboxEscape ? { sandboxEscapeApproved: true } : {}),
				source: nested?.source ?? { kind: 'direct' },
				// What a tool reads never reaches the conversation by itself, so no
				// earlier receipt stands in for the text it was asked for.
				...(nested ? { receiptVisible: () => false } : {}),
				// The mode may have changed since the program started; each of its
				// calls runs under the one in force now.
				...(nested && baseContext.permissionContext
					? {
							permissionContext: {
								...baseContext.permissionContext,
								mode: this.resolvePermissionMode(),
							},
						}
					: {}),
				// A refusal that ends the turn cancels what is running, through the
				// same signal a tool already honours for a cancelled turn.
				...(review || origin || nested
					? {
							abortSignal: AbortSignal.any([
								baseContext.abortSignal,
								...(review ? [review.ended] : []),
								...(origin ? [origin.signal] : []),
								...(nested ? [nested.signal] : []),
							]),
						}
					: {}),
				// Overridden per call, so a nested dispatch can name the call
				// that made it. The base context has no `toolUseId`, and a
				// closure built there would report every nested call as
				// parentless.
				dispatchTool: (name, input, options) =>
					this.dispatchNested(name, input, ctx, recordObservation, toolCall.function.name, options),
				// Per-call for the same reason: a pause has to be routed back
				// to the call that raised it, and a batch can raise several.
				...(nested
					? nested.requestPause
						? { requestPause: nested.requestPause }
						: {}
					: this.config.toolPause
						? { requestPause: this.pauseFor(toolCall.id, this.config.toolPause, origin) }
						: {}),
				report: (message: string, fraction?: number, details?: ToolProgressDetails) =>
					progress.report(message, fraction, details),
			}
			if (preparedCall) {
				const cwd = this.preparedBashDirectories.get(preparedCall)
				if (cwd !== undefined) pinBashWorkingDirectory(ctx, cwd)
				const workdir = this.preparedBashWorkdirs.get(preparedCall)
				if (workdir !== undefined) pinBashWorkdir(ctx, workdir)
			}
			const run = async () => {
				try {
					let outcome: ToolCallOutcome
					started.add(toolCall.id)
					try {
						const reviewedScripts = this.reviewedScripts.get(toolCall.id)
						this.reviewedScripts.delete(toolCall.id)
						const moved =
							reviewedScripts === undefined ? undefined : await changedSinceRead(reviewedScripts)
						const withdrawn = this.refusedReach(escalation)
						outcome =
							withdrawn !== undefined
								? await this.recordDenial(toolCall, withdrawn, preparedCall)
								: moved !== undefined
									? {
											toolCallId: toolCall.id,
											toolName: toolCall.function.name,
											output: `Error: ${moved} changed after the safety check read it, so the command was not run. Run it again and it will be checked against the new text.`,
											isError: true,
										}
									: await this.executeSingle(
											toolCall,
											ctx,
											recordObservation,
											() => progress.close(),
											preparedCall,
										)
						// A call it made ended the turn's own way; the program could
						// catch that, so it is raised again here.
						const fatal = this.nestedFailures.get(toolCall.id)
						if (fatal) {
							this.nestedFailures.delete(toolCall.id)
							throw fatal.error
						}
						outcome = this.withRefusalsTold(outcome)
					} catch (error) {
						// A call already answered with the placeholder has no batch
						// left to fail; its failure is its outcome.
						if (!handedBack.has(toolCall.id)) throw error
						reportLate({
							toolCallId: toolCall.id,
							toolName: toolCall.function.name,
							output: `Error: Tool "${toolCall.function.name}" did not complete — ${
								error instanceof Error ? error.message : String(error)
							}`,
							isError: true,
						})
						return
					}
					if (handedBack.has(toolCall.id)) reportLate(outcome)
					else results[i] = outcome
				} finally {
					await progress.close()
				}
			}
			const gated = async () => {
				await gate.acquire()
				try {
					// It waited for a slot while the provider declined its reply.
					if (origin?.declined()) return
					await run()
				} finally {
					gate.release()
				}
			}
			const safe = tool?.isConcurrencySafe?.(input) === true
			if (review) {
				reviewUnits.push({
					index: i,
					toolCall,
					...(preparedCall ? { preparedCall } : {}),
					safe: safe && !isBarrier,
					run: safe ? gated : run,
				})
				return
			}
			schedule(safe ? gated : run, safe, isBarrier)
		})
		if (review) {
			await this.walkReviewed(reviewUnits, results, review, claimed)
		}
		const completion = Promise.all([...parallel, serial])
		if (detach && !review) {
			const first = await Promise.race([
				completion.then(() => 'finished' as const),
				detach.requested.then(() => 'requested' as const),
			])
			if (first === 'requested' && toolCalls.some((_, i) => results[i] === undefined)) {
				// The operator wrote while calls were still running. Answer each
				// unfinished call with the placeholder so the model can read the
				// message now; the calls keep running and report themselves.
				toolCalls.forEach((toolCall, i) => {
					if (results[i]) return
					handedBack.add(toolCall.id)
					detach.calls.begin(toolCall.id, toolCall.function.name)
					results[i] = {
						toolCallId: toolCall.id,
						toolName: toolCall.function.name,
						output: stillRunningResult(toolCall.function.name, started.has(toolCall.id)),
						isError: false,
					}
				})
				const settleRest = (): void => {
					for (const id of handedBack) {
						if (reported.has(id)) continue
						const name = toolCalls.find((call) => call.id === id)?.function.name ?? 'tool'
						reportLate({
							toolCallId: id,
							toolName: name,
							output: `Error: Tool "${name}" did not complete — the batch failed before it produced a result.`,
							isError: true,
						})
					}
				}
				completion.then(settleRest, settleRest)
			} else {
				await completion
			}
		} else {
			await completion
		}

		// Whatever failed above left a hole in `results`; fill every one, so
		// the invariant holds by construction rather than by everything having
		// gone well.
		for (let i = 0; i < toolCalls.length; i++) {
			if (results[i]) continue
			const toolCall = toolCalls[i] as ToolCall
			const toolName = toolCall.function.name
			const message = `Error: Tool "${toolName}" did not complete — the batch failed before it produced a result.`
			results[i] = {
				toolCallId: toolCall.id,
				toolName,
				output: message,
				isError: true,
			}
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: toolCall.id,
				toolName,
				result: message,
				isError: true,
			})
		}

		this.fitBatchToMessageBudget(results)

		// isError and rich content were computed and then discarded here: the
		// tuple narrowed to {toolCallId, output} BEFORE the message was built,
		// so the failure signal and any image block were structurally lost at
		// the last possible moment.
		const messages: Message[] = results.map((r) => {
			const message = createToolMessage(
				r.content ?? r.output,
				r.toolCallId,
				r.isError,
				r.revealedTools,
				r.outcome,
			)
			const kept = r.contentShed ? { ...message, contentShed: true as const } : message
			// The note reaches a model outside the result it came with.
			return r.revealNote === undefined
				? kept
				: { ...kept, revealNote: escapeNoticeFrame(r.revealNote) }
		})

		return { messages, results, observations }
	}

	/**
	 * Walk the calls of a batch in the model's order, asking about each as it
	 * reaches the front and running it right after a yes.
	 *
	 * A call may start when nothing is in flight, or when it and every call in
	 * flight are safe to run side by side. The walk stops at the first call that
	 * may not start yet, so an unsafe call is never overtaken by one that came
	 * after it. A call `claimed` from the reply is in flight from the beginning.
	 * Once a refusal has ended the turn, nothing waits: every call that has not
	 * started is refused at once and the ones in flight are cancelled.
	 */
	private async walkReviewed(
		units: readonly ReviewUnit[],
		results: ToolCallOutcome[],
		review: ReviewedExecution,
		claimed: readonly ClaimedRun[],
	): Promise<void> {
		const inFlight = new Set<{ readonly safe: boolean }>(claimed)
		/** A claimed run stopped the turn: nothing more starts. */
		let stopped = false
		let cursor = 0
		let failure: { readonly error: unknown } | undefined
		// Once the turn has ended, a refusal is written only after every call
		// before it has settled, so the transcript lists the calls in the order the
		// model wrote them: the declined call before the ones refused unasked.
		const settledUnits = new Map<number, Promise<void>>()
		const refusedAfterEnd = `${TURN_STOPPED_REFUSAL}, so this call was not run.`
		await new Promise<void>((resolve) => {
			const start = (unit: ReviewUnit): void => {
				inFlight.add(unit)
				let settledUnit!: () => void
				settledUnits.set(
					unit.index,
					new Promise<void>((done) => {
						settledUnit = done
					}),
				)
				void (async () => {
					try {
						let admission: CallAdmission
						try {
							admission = await review.admit(unit.toolCall, unit.index)
						} catch {
							// An answer that could not be obtained is not a yes.
							admission = {
								run: false,
								reason: APPROVAL_NOT_COMPLETED,
							}
						}
						if (admission.run && !review.ended.aborted) {
							await unit.run()
						} else {
							const refusal = admission.run
								? { reason: refusedAfterEnd }
								: { reason: admission.reason, declined: admission.declined }
							if (review.ended.aborted) {
								await Promise.all(
									[...settledUnits].filter(([index]) => index < unit.index).map(([, done]) => done),
								)
							}
							results[unit.index] = await this.recordDenial(
								unit.toolCall,
								refusal.reason,
								unit.preparedCall,
								'declined' in refusal ? refusal.declined : undefined,
							)
						}
					} catch (error) {
						failure ??= { error }
					} finally {
						this.reviewedScripts.delete(unit.toolCall.id)
						settledUnit()
						inFlight.delete(unit)
						pump()
					}
				})()
			}
			const pump = (): void => {
				while (!stopped && cursor < units.length) {
					const unit = units[cursor] as ReviewUnit
					if (!review.ended.aborted) {
						const mayStart =
							inFlight.size === 0 || (unit.safe && [...inFlight].every((other) => other.safe))
						if (!mayStart) break
					}
					cursor++
					start(unit)
				}
				if ((stopped || cursor >= units.length) && inFlight.size === 0) resolve()
			}
			for (const run of claimed) {
				const settled = run.done
					.catch((error: unknown) => {
						stopped = true
						failure ??= { error }
					})
					.finally(() => {
						inFlight.delete(run)
						pump()
					})
				settledUnits.set(run.index, settled)
			}
			const end = (): void => {
				for (const run of claimed) if (inFlight.has(run)) run.stop(review.ended.reason)
				pump()
			}
			review.ended.addEventListener('abort', end, { once: true })
			pump()
		})
		if (failure) throw failure.error
	}

	/**
	 * Hold the batch's combined result text under the per-message cap.
	 *
	 * Runs once, on the settled batch and before the results become history
	 * messages, so what it writes is what every later request replays.
	 */
	private fitBatchToMessageBudget(results: ToolCallOutcome[]): void {
		const maxChars =
			this.config.maxToolOutputCharsPerMessage ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS_PER_MESSAGE
		const replacements = fitResultsToMessageBudget(
			results.map((r) => ({
				toolCallId: r.toolCallId,
				toolName: r.toolName,
				output: r.output,
				// A result carrying rich content or a structured-output copy is
				// not text the model reads alone, and a self-limiting tool has
				// already decided its own size.
				replaceable:
					r.content === undefined &&
					r.structuredResultJson === undefined &&
					this.config.tools.get(r.toolName)?.selfLimitingOutput !== true,
			})),
			{
				maxChars,
				spillDir: this.outputDirectory(),
				recoveryRoutes: this.recoveryRoutes(),
				onError: (message) =>
					this.log.warn('Failed to retain a tool output replaced for the message budget', {
						[NAMZU.TURN_ID]: this.config.turnId,
						'exception.message': message,
					}),
			},
		)
		if (replacements.size === 0) return
		for (const [i, r] of results.entries()) {
			const replacement = replacements.get(r.toolCallId)
			if (replacement === undefined) continue
			results[i] = { ...r, output: replacement.output, contentShed: true }
		}
		this.log.warn("Tool results exceeded the message's combined budget", {
			[NAMZU.TURN_ID]: this.config.turnId,
			'namzu.runtime.replaced_count': replacements.size,
			'namzu.runtime.message_budget_chars': maxChars,
		})
	}

	/**
	 * Run a tool on behalf of another tool, and put it on the record.
	 *
	 * These used to go straight to `registry.execute`, so they reached the
	 * permission gate and reached the event stream not at all — a turn whose
	 * transcript showed one `run_code` call and nothing about the eleven
	 * writes it performed is a transcript nobody can audit.
	 *
	 * `via` names the dispatching call rather than merely marking this one
	 * nested, and that is the load-bearing part: without it a consumer
	 * counting tool calls double-counts the parent AND each child, and one
	 * rendering a timeline draws eleven siblings where there is one call with
	 * eleven children.
	 */
	private async dispatchNested(
		name: string,
		input: unknown,
		context: ToolContext,
		recordObservation: (observation: ToolResultObservation) => void,
		parentToolName?: string,
		options?: ToolDispatchOptions,
	): Promise<ToolResult> {
		const signal = options?.signal
			? AbortSignal.any([context.abortSignal, options.signal])
			: context.abortSignal
		// Authority is checked before an id, activity or event is created. A
		// retained closure must be observationally inert after its invocation
		// ends, not merely unable to finish the registry call it already started.
		signal.throwIfAborted()
		if (options?.review === true && this.nestedReview && context.toolUseId && parentToolName) {
			return this.dispatchReviewed(name, input, context, recordObservation, {
				review: this.nestedReview,
				parent: context.toolUseId as ToolUseId,
				parentToolName,
				runtimeToolCallId: options.runtimeToolCallId,
				signal,
			})
		}
		// Preparation detaches input synchronously before its first await.
		// Admission must not add an earlier yield where the caller can mutate it.
		const preparedCall = {
			...(await this.prepareNestedCall(name, input, signal)),
			toolName: name,
		}
		signal.throwIfAborted()
		if (this.toolCallBudget) {
			const refusal = await this.toolCallBudget.admit(1, 'nested', signal)
			if (refusal) return { success: false, output: '', error: refusal }
		}
		const preparedInput = preparedCall.input

		const parent = context.toolUseId
		const via =
			parent && parentToolName
				? {
						tool: parentToolName,
						toolUseId: parent as ToolUseId,
						...(options?.runtimeToolCallId ? { runtimeToolCallId: options.runtimeToolCallId } : {}),
					}
				: undefined
		// Its own id, minted here. Reusing the parent's would make two
		// different calls indistinguishable in any log keyed by it, which is
		// exactly how a nested write gets attributed to the program that ran
		// it rather than to itself.
		const nestedId = generateToolCallId() as unknown as ToolUseId
		const startedAt = Date.now()
		const source = parent
			? options?.runtimeToolCallId
				? {
						kind: 'code' as const,
						parentToolUseId: parent,
						runtimeToolCallId: options.runtimeToolCallId,
					}
				: { kind: 'nested' as const, parentToolUseId: parent }
			: { kind: 'direct' as const }
		const progress = new ToolProgressPublisher(this.emitEvent, {
			type: 'tool_progress',
			turnId: this.config.turnId,
			toolUseId: nestedId,
			toolName: name,
		})
		if (preparedCall.kind === 'synthetic') {
			await this.emitEvent({
				type: 'tool_executing',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				input: preparedInput,
				...(via ? { via } : {}),
			})
			await progress.close()
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				result: preparedCall.message,
				isError: preparedCall.isError,
				...(preparedCall.skipped ? { skipped: true as const } : {}),
				durationMs: Date.now() - startedAt,
				outputLength: preparedCall.message.length,
				...(via ? { via } : {}),
			})
			return preparedCall.isError
				? { success: false, output: '', error: preparedCall.message }
				: { success: true, output: preparedCall.message }
		}

		const gateResult = this.config.authorizationGate?.evaluate({
			toolName: name,
			toolInput: this.foldWorkdir(name, preparedInput),
			toolDef: this.config.tools.get(name),
			commandDialect: this.commandDialect(name),
			toolSource: this.toolSource(name),
			...this.reviewModeFor(),
		})
		// A tool that declares `requiresApproval` for this input needs a person's
		// yes for every call, and no rule outranks that. An operator review cannot
		// be opened from inside another tool, so a nested call to it is refused
		// even when a rule allows it (the direct path turns that allow into a review).
		const nestedTool = this.config.tools.get(name)
		let needsApproval = false
		try {
			needsApproval = nestedTool?.requiresApproval?.(preparedInput as never) === true
		} catch {
			needsApproval = true
		}
		this.admitScratchpad(preparedCall)
		const nestedEscalation = await this.escalationOrUnfinished(preparedCall)
		// A host-owned pre-approval for this one dispatch (a skill's `allowed-tools`
		// while its text loads) answers only what no rule decided: a call a rule
		// denied, or sent to review on purpose, or that the dangerous-command floor
		// stopped, stays stopped.
		// The mode the turn is decided under answers a nested call as it answers the same
		// call made directly: the tool that made this one reads, so the policy never saw it.
		// Asked only when there is a mode to answer to: with none, the call is decided as before.
		// Asked again right before the call starts (below), because a hook or the person can
		// change the mode while the earlier steps wait.
		const askMode = (): string | undefined => {
			const mode = this.config.reviewMode?.()
			return mode === undefined
				? undefined
				: nestedCallModeRefusal(mode, {
						readOnly: isTrustedReadOnly(nestedTool, preparedInput, this.toolSource(name)),
						allowedByRule: gateResult?.decision === 'allow' && gateResult.matchedRule !== null,
						ruleTooWide:
							gateResult?.decision === 'allow' &&
							allowedCallTooWide({
								name,
								tool: nestedTool,
								input: preparedInput,
								allowRule: gateResult.matchedRule,
							}),
					})
		}
		const modeRefusal = askMode()
		// A model loaded the text that made this call, and auto mode would have sent the call
		// to its reviewer: it is not run and not a failure. The model is asked to make the call
		// itself (see `ToolDispatchOptions.handOff`), where the reviewer does see it. A rule's
		// deny still fails the load, and so does every other mode's refusal.
		const handedOff =
			options?.handOff === true &&
			modeRefusal === CLASSIFY_NESTED_REFUSAL &&
			gateResult?.decision !== 'deny'
		const runGranted =
			modeRefusal === undefined &&
			gateResult?.decision === 'review' &&
			gateResult.matchedRule === null &&
			options?.allow?.({ name, input: preparedInput }) === true
		if (
			nestedEscalation ||
			needsApproval ||
			modeRefusal !== undefined ||
			(gateResult && gateResult.decision !== 'allow' && !runGranted)
		) {
			// A hand-off still asks the caller's last word first: a guard that refuses the
			// command at load must not lose to the model's own call, which the classifier
			// decides without that guard. A refusal is the answer, and nothing is handed off.
			if (handedOff && options?.beforeRun) {
				const refusal = await options.beforeRun({
					name,
					input: preparedInput,
					toolUseId: nestedId,
				})
				signal.throwIfAborted()
				if (refusal !== undefined) {
					await progress.close()
					return { success: false, output: '', error: refusal }
				}
			}
			const reason =
				modeRefusal !== undefined &&
				!(modeRefusal === CLASSIFY_NESTED_REFUSAL && gateResult?.decision === 'deny')
					? `Blocked: ${modeRefusal}.`
					: nestedEscalation
						? 'Blocked: this nested call reaches a protected path, removal floor, outside-root boundary or another safety escalation. Call it directly so it can be reviewed.'
						: needsApproval
							? `Blocked: "${name}" requires the person's approval for every call, and an approval cannot be requested from inside another tool. Call it directly.`
							: gateResult?.decision === 'deny'
								? `Blocked by the authorization gate: ${gateResult.reason}`
								: gateResult?.matchedRule === null
									? `Blocked by the authorization gate: this nested call requires an explicit allow rule because an operator review cannot be opened from inside another tool. ${gateResult.reason}`
									: `Blocked by the authorization gate: a rule or safety check asked for this call, an operator review cannot be opened from inside another tool, and no allow rule lifts that: call it directly so a person can review it. ${gateResult?.reason}`
			const output = deniedToolOutput(name, reason)
			// Same fail-closed durability rule as a direct gate denial: if the
			// configured session log cannot record the refusal, do not quietly carry
			// on with an unaudited execution.
			if (!this.config.recordAudit) {
				throw new Error(
					`Nested tool "${name}" was refused, but no durable audit recorder is configured.`,
				)
			}
			await this.config.recordAudit({
				what: { action: 'tool_call', tool: name },
				outcome: 'refused',
				reason,
			})
			await progress.close()
			await this.emitEvent({
				type: 'tool_executing',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				input: preparedInput,
				...(via ? { via } : {}),
			})
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				result: output,
				isError: true,
				durationMs: Date.now() - startedAt,
				outputLength: output.length,
				...(via ? { via } : {}),
			})
			return {
				success: false,
				output: '',
				error: reason,
				...(handedOff ? { data: { handedOff: true } } : {}),
			}
		}

		// A review approved the PARENT's escalation, as the parent's input
		// showed it. A nested call is a different call nobody reviewed, so it
		// inherits neither the parent's approved paths nor its sandbox escape.
		const {
			toolBatchId: directBatch,
			approvedPaths: parentPaths,
			sandboxEscapeApproved: parentEscape,
			...contextWithoutDirectBatch
		} = context
		void directBatch
		void parentPaths
		void parentEscape
		const childContext: ToolContext = {
			...contextWithoutDirectBatch,
			abortSignal: signal,
			toolUseId: nestedId,
			source,
			dispatchTool: (childName, childInput, childOptions) =>
				this.dispatchNested(
					childName,
					childInput,
					childContext,
					recordObservation,
					name,
					childOptions,
				),
			// A nested execution has its own event/progress identity, but its
			// durable pause belongs to the nearest model-issued ancestor. The
			// checkpoint transcript contains that ancestor call and not this
			// ephemeral child id; minting a pause route for `nestedId` makes the
			// answer impossible to match after process restart. `...context`
			// intentionally preserves the ancestor route here.
			report: (message: string, fraction?: number, details?: ToolProgressDetails) =>
				progress.report(message, fraction, details),
		}

		const nestedCwd = this.preparedBashDirectories.get(preparedCall)
		if (nestedCwd !== undefined) pinBashWorkingDirectory(childContext, nestedCwd)
		const nestedWorkdir = this.preparedBashWorkdirs.get(preparedCall)
		if (nestedWorkdir !== undefined) pinBashWorkdir(childContext, nestedWorkdir)
		// The caller's last word, after every rule has allowed the call and before
		// anything starts: a refusal here is an answer, not a failure of the tool.
		if (options?.beforeRun) {
			const refusal = await options.beforeRun({
				name,
				input: preparedInput,
				toolUseId: nestedId,
			})
			signal.throwIfAborted()
			if (refusal !== undefined) {
				await progress.close()
				return { success: false, output: '', error: refusal }
			}
		}
		await this.emitEvent({
			type: 'tool_executing',
			turnId: this.config.turnId,
			toolUseId: nestedId,
			toolName: name,
			input: preparedInput,
			...(via ? { via } : {}),
		})

		const vetoOutcome = this.probes.queryVeto(
			{
				type: 'tool_executing',
				sessionId: this.config.sessionId,
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				input: preparedInput,
				...(via ? { via } : {}),
			},
			buildProbeContext({
				sessionId: this.config.sessionId,
				turnId: this.config.turnId,
			}),
		)
		if (vetoOutcome.action === 'deny') {
			const probeName = vetoOutcome.probeName ?? 'unnamed'
			const reason = vetoOutcome.reason ?? 'no reason provided'
			const message = new ProbeVetoError(probeName, reason, 'tool_executing').message
			await progress.close()
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				result: `Error: ${message}`,
				isError: true,
				durationMs: Date.now() - startedAt,
				outputLength: message.length + 7,
				...(via ? { via } : {}),
			})
			return { success: false, output: '', error: message }
		}

		// The mode is read once more, after the hooks and the veto had their time: a switch
		// to a stricter one in that window must still stop this call before it starts.
		const lateRefusal = askMode()
		if (lateRefusal !== undefined) {
			const message = `Blocked: ${lateRefusal}.`
			if (this.config.recordAudit) {
				await this.config.recordAudit({
					what: { action: 'tool_call', tool: name },
					outcome: 'refused',
					reason: message,
				})
			}
			await progress.close()
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: nestedId,
				toolName: name,
				result: deniedToolOutput(name, message),
				isError: true,
				durationMs: Date.now() - startedAt,
				outputLength: message.length,
				...(via ? { via } : {}),
			})
			return { success: false, output: '', error: message }
		}

		let result: ToolResult
		try {
			// Use the same deadline layer as a model-issued call. Calling the
			// registry directly made nested tools the only tools whose own
			// `timeoutMs` declaration was ignored.
			result = await this.runOnce(
				name,
				preparedInput,
				childContext,
				preparedCall.kind === 'ready' ? preparedCall.prepared : undefined,
			)
		} finally {
			await progress.close()
		}

		// What a stopped call had printed is new to the program: it gets none of it
		// where a hook would want a say and, on this path, has none.
		const stoppedNote = this.answersWithoutReview.get(result)
		const rawOutput = result.success
			? result.output
			: stoppedNote !== undefined && this.hasPostToolHooks()
				? stoppedNote
				: formatFailedToolOutput(result.output, result.error)
		const budgeted = applyToolOutputBudget({
			toolName: name,
			toolUseId: nestedId,
			output: rawOutput,
			maxChars: this.toolOutputCap(this.config.tools.get(name), false),
			retainedPreviewChars: this.config.retainedToolPreviewChars,
			spillDir: this.outputDirectory(),
			recoveryRoutes: this.recoveryRoutes(),
			onError: (message) =>
				this.log.warn('Failed to spill oversized nested tool output', {
					[NAMZU.TURN_ID]: this.config.turnId,
					[GENAI.TOOL_NAME]: name,
					'exception.message': message,
				}),
		})
		const visibleResult: ToolResult = result.success
			? { ...result, output: budgeted.output }
			: {
					...result,
					output: '',
					// `run_code` sends `error`, not `output`, across the worker
					// bridge on a failed host call. Leaving the raw error here would
					// make the success path bounded and the failure path unbounded.
					error: budgeted.output,
				}

		await this.emitEvent({
			type: 'tool_completed',
			turnId: this.config.turnId,
			toolUseId: nestedId,
			toolName: name,
			result: budgeted.output,
			...this.resultPresentation(name, preparedInput, result, budgeted.truncated),
			...(result.facts !== undefined ? { facts: result.facts } : {}),
			isError: !result.success,
			durationMs: Date.now() - startedAt,
			outputLength: budgeted.originalLength,
			...(budgeted.truncated ? { outputTruncated: true } : {}),
			...(budgeted.spillPath ? { outputSpillPath: budgeted.spillPath } : {}),
			...(budgeted.spillIntegrity ? { outputSpillIntegrity: budgeted.spillIntegrity } : {}),
			...(via ? { via } : {}),
		})
		recordObservation({
			sessionId: this.config.sessionId,
			turnId: this.config.turnId,
			toolUseId: nestedId,
			toolName: name,
			input: preparedInput,
			result,
			...(parent ? { parentToolUseId: parent } : {}),
		})

		return visibleResult
	}

	/**
	 * A nested call that is checked and reviewed as a model's call is: one call,
	 * through the same preparation, rules, hooks, question, execution and events.
	 */
	private async dispatchReviewed(
		name: string,
		input: unknown,
		context: ToolContext,
		recordObservation: (observation: ToolResultObservation) => void,
		call: {
			readonly review: NestedCallReview
			readonly parent: ToolUseId
			readonly parentToolName: string
			readonly runtimeToolCallId: string | undefined
			readonly signal: AbortSignal
		},
	): Promise<ToolResult> {
		const { parent, signal, runtimeToolCallId } = call
		const id = generateToolCallId()
		// Serialized before the first await, so the caller cannot change it after.
		const toolCall: ToolCall = {
			id,
			type: 'function',
			function: { name, arguments: JSON.stringify(input ?? {}) },
		}
		// The one retry a sandbox failure may be offered runs under this id.
		const outsideId = sandboxRetryId(id)
		let executed: ToolResult | undefined
		let reviewed = false
		const asked: Omit<NestedCallOrigin, 'gate'> = {
			source: runtimeToolCallId
				? { kind: 'code', parentToolUseId: parent, runtimeToolCallId }
				: { kind: 'nested', parentToolUseId: parent },
			signal,
			...(context.requestPause ? { requestPause: context.requestPause } : {}),
			asked: () => {
				reviewed = true
			},
			recordObservation: (observation) => {
				if (observation.toolUseId === id || observation.toolUseId === outsideId)
					executed = observation.result
				recordObservation({
					...observation,
					parentToolUseId: observation.parentToolUseId ?? parent,
					// The review it ran under counted it, before the next call was checked.
					settled: true,
				})
			},
		}
		const definition = this.config.tools.get(name)
		let sideBySide = false
		try {
			sideBySide =
				!isExecutionBarrier(definition, input) &&
				definition?.isConcurrencySafe?.(input as never) === true &&
				// A hook may rewrite the input after this place in the queue is taken.
				!this.config.pluginManager?.listHooks?.().some((hook) => hook.event === 'pre_tool_use')
		} catch {
			// An input the tool cannot judge runs alone.
		}
		let queue = this.callQueues.get(context)
		if (!queue) {
			queue = {
				order: new CallOrder(),
				gate: new Semaphore(this.config.maxToolConcurrency ?? DEFAULT_TOOL_CONCURRENCY),
			}
			this.callQueues.set(context, queue)
		}
		const origin: NestedCallOrigin = { ...asked, gate: queue.gate }
		const outcomes = await queue.order.run(sideBySide, async () => {
			signal.throwIfAborted()
			const earlier = this.nestedFailures.get(parent)
			if (earlier) throw earlier.error
			const via = {
				tool: call.parentToolName,
				toolUseId: parent,
				...(runtimeToolCallId ? { runtimeToolCallId } : {}),
			}
			this.viaByCall.set(id, via)
			this.viaByCall.set(outsideId, via)
			try {
				return await call.review(
					{
						id,
						model: '',
						message: {
							role: 'assistant',
							content: null,
							toolCalls: [toolCall],
						},
						finishReason: 'tool_calls',
						usage: {
							promptTokens: 0,
							completionTokens: 0,
							totalTokens: 0,
							cachedTokens: 0,
							cacheWriteTokens: 0,
						},
					},
					origin,
				)
			} catch (error) {
				if (!signal.aborted) this.nestedFailures.set(parent, { error })
				throw error
			} finally {
				this.viaByCall.delete(id)
				this.viaByCall.delete(outsideId)
			}
		})
		const outcome = outcomes.find((each) => each.toolCallId === id)
		if (!outcome)
			return {
				success: false,
				output: '',
				error: `Tool "${name}" was not run.`,
			}
		const made = this.nestedCalls.get(parent) ?? []
		// What the call was checked and run with, after any hook or edit of it.
		const prepared = this.preparedInputs.get(id)
		this.preparedInputs.delete(id)
		this.preparedInputs.delete(outsideId)
		const replaced = this.replacedByHook.delete(id) || this.replacedByHook.delete(outsideId)
		made.push({
			call: prepared
				? {
						...toolCall,
						function: { name, arguments: JSON.stringify(prepared.input ?? {}) },
					}
				: toolCall,
			outcome,
			...(reviewed && outcome.notRun === true ? { refusedOnReview: true as const } : {}),
		})
		this.nestedCalls.set(parent, made)
		// The program is written by the model, so it is handed what the model
		// would be: a hook may give the two a text of their own.
		const shown = modelText(outcome)
		if (outcome.isError === true)
			return { success: false, output: '', error: shown.replace(/^Error: /, '') }
		// The tool's structured fields stand only while its words do: a hook that
		// replaced the output replaced them too.
		return executed && !replaced && executed.output === shown
			? { ...executed, success: true }
			: { success: true, output: shown }
	}

	private resultPresentation(name: string, input: unknown, result: ToolResult, savedOnly = false) {
		try {
			const view = this.config.tools.get(name)?.presentResult?.(input, result)
			// A failed call carries one view only: the person's No on the tool's
			// own screen, which a host draws as cancelled rather than failed and
			// cannot tell apart from the result text alone.
			if (!result.success) {
				if (!savedOnly && view?.kind === 'generic' && view.outcome === 'cancelled')
					return {
						presentation: {
							kind: 'generic',
							label: view.label,
							outcome: 'cancelled',
						} as const,
					}
				const shown = toolInputForDisplay(name, input) ?? input
				const saved = savedPresentation(
					shown,
					this.config.tools.get(name)?.presentCall?.(shown),
					undefined,
				)
				return saved ? { savedPresentation: saved } : {}
			}
			// A terminal view that carries a pane fallback is drawn live too: the host shows a
			// notice beside the call, and the generic result view has no field for it.
			const liveView = view?.kind === 'diff' || (view?.kind === 'terminal' && view.paneFallback)
			if (savedOnly || !liveView) {
				// Journal-only: the live event keeps drawing the real result.
				const tool = this.config.tools.get(name)
				// A connected server's saved label is made from its hidden copy, never the raw call.
				const shown = toolInputForDisplay(name, input) ?? input
				const saved = savedPresentation(shown, tool?.presentCall?.(shown), view)
				return saved ? { savedPresentation: saved } : {}
			}
			const serialized = JSON.stringify(view)
			if (serialized.length > (this.config.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS))
				return {}
			return { presentation: view }
		} catch {
			// A presentation hook must not fail an already completed mutation.
			return {}
		}
	}

	private buildToolContext(
		recordObservation: (observation: ToolResultObservation) => void = () => {},
	): ToolContext {
		const context: ToolContext = {
			sessionId: this.config.sessionId,
			turnId: this.config.turnId,
			workingDirectory: this.config.workingDirectory,
			...(this.config.onWorkingDirectoryChange
				? { workingDirectoryChanged: this.config.onWorkingDirectoryChange }
				: {}),
			...(this.additionalDirectoriesNow()?.length
				? { additionalDirectories: this.additionalDirectoriesNow() }
				: {}),
			...(this.config.allowedFiles?.length ? { allowedFiles: this.config.allowedFiles } : {}),
			...(this.config.authorizationGate
				? {
						readDenied: (absolutePath: string) =>
							this.evaluatePreparedAuthorization('read', { path: absolutePath })?.decision ===
							'deny',
					}
				: {}),
			...(this.outputDirectory()
				? { retainedOutputDirectory: this.outputDirectory() as string }
				: {}),
			...(this.jobOutputDirectory()
				? { jobOutputDirectory: this.jobOutputDirectory() as string }
				: {}),
			abortSignal: this.config.abortSignal,
			env: this.config.env,
			...(this.config.pluginManager && !this.config.sandbox
				? {
						pluginBinDirs: () => this.config.pluginManager?.enabledBinDirs() ?? [],
					}
				: {}),
			log: (level, message) => this.log[level](message),
			permissionContext: {
				mode: this.batchMode ?? this.resolvePermissionMode(),
				sessionId: this.config.sessionId,
				turnId: this.config.turnId,
				workingDirectory: this.config.workingDirectory,
			},
			invocationState: this.config.invocationState,
			captureSessionEvidence: this.config.captureSessionEvidence,
			toolRegistry: this.config.tools,
			// The step's list wins where it has one; the turn's is the default.
			// Same precedence the request already uses when it decides which
			// schemas to send, so the menu and the kitchen agree.
			allowedTools: this.effectiveAllowedTools(),
			// A skill loaded during this batch pre-approves calls from the NEXT
			// review on; this batch was already reviewed. See `grantSkillTools`.
			...(this.config.skillGrants
				? { grantSkillTools: (grant) => this.grantSkillTools(grant) }
				: {}),
			...(this.config.recordSkillHooks ? { recordSkillHooks: this.config.recordSkillHooks } : {}),
			maxToolOutputChars: this.config.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS,
			// The turn's screens, defaulted HERE rather than on the registry: a
			// host builds the registry and hands it over, so a registry-side
			// default is the host's to write and the shipped one reaches
			// nobody. `[]` survives the `??` and is how a turn says "none".
			toolResultGuardrails: this.config.toolResultGuardrails ?? DEFAULT_TOOL_RESULT_GUARDRAILS,
			...(this.config.skills ? { skills: this.config.skills } : {}),
			...(this.config.web ? { web: this.config.web } : {}),
			...(this.config.operatorWaiting ? { operatorWaiting: this.config.operatorWaiting } : {}),
			// The SAME registry and the SAME context a model-issued call
			// takes. Not a parallel path: a second dispatch is a second place
			// for the permission gate to be forgotten, and the one that forgot
			// it would be the one a model reached through a program.
			// Bound to the BASE context, which has no `toolUseId` — a caller
			// dispatching outside a batch has no parent call to name. The
			// per-call context below overrides it with one that does; see
			// `dispatchNested`.
			dispatchTool: (name, input, options) =>
				this.dispatchNested(name, input, context, recordObservation, undefined, options),
			sandbox: this.config.sandbox,
			...(this.outputDirectory() !== undefined && !this.sandboxed
				? { toolOutputDirectory: this.outputDirectory() as string }
				: {}),
			fileReadTracker: this.fileReadTracker,
			receiptVisible: this.receiptVisible,
			...(this.historyView
				? {
						conversation: {
							messages: () => this.historyView?.() ?? [],
							systemPrompt: () => this.systemPromptView?.(),
						},
					}
				: {}),
			...(this.config.codeAnalysis ? { codeAnalysis: this.config.codeAnalysis } : {}),
			// Bound to this turn, once. Binding here rather than passing the
			// owner from the tool is what makes the scoping structural: there
			// is no argument a tool could pass to reach another turn's jobs.
			//
			// The registry's process substrate is the HOST. It must not coexist
			// with a Sandbox in one tool context: handing both to every tool lets
			// any of them call `backgroundJobs.start()` and escape the boundary
			// that its foreground work would use. A sandbox-aware persistent
			// process capability needs its own execution seam; until one exists,
			// the safe composition is to withhold this host capability entirely.
			//
			// That seam now exists: a sandbox that can `spawnDetached` starts
			// the job inside its boundary, and the registry only keeps it. A
			// sandbox without it still withholds the capability.
			...(this.config.backgroundJobs &&
			(!this.config.sandbox || this.config.sandbox.spawnDetached !== undefined)
				? {
						backgroundJobs: bindOwner(
							this.config.backgroundJobs,
							this.config.backgroundJobOwner ?? this.config.turnId,
							{
								// Every job's output is also saved to a file the model is told
								// about, so it has no reason to redirect it into the project.
								...(this.config.scratchpadDirectory !== undefined && !this.sandboxed
									? {
											outputDirectory: join(this.config.scratchpadDirectory, 'jobs'),
										}
									: {}),
								workingDirectory: this.config.workingDirectory,
								env: this.config.env,
								...(this.config.pluginManager && !this.config.sandbox
									? {
											pathDirs: () => this.config.pluginManager?.enabledBinDirs() ?? [],
										}
									: {}),
								...(this.config.sandbox?.spawnDetached
									? {
											spawn: (job: {
												readonly command: string
												readonly workingDirectory: string
												readonly env?: Record<string, string>
											}): JobProcess =>
												(this.config.sandbox as Sandbox).spawnDetached?.(
													sandboxShellSpawn(job.command).file,
													sandboxShellSpawn(job.command).args,
													{
														cwd: job.workingDirectory,
														...(job.env ? { env: withoutBashStartup(job.env) } : {}),
													},
												) as JobProcess,
										}
									: {}),
								...(this.config.onJobAwaited ? { onAwaited: this.config.onJobAwaited } : {}),
								...(this.config.onJobCollected ? { onCollected: this.config.onJobCollected } : {}),
								...(this.config.monitorTimeoutCapMs !== undefined
									? { monitorTimeoutCapMs: this.config.monitorTimeoutCapMs }
									: {}),
								...(this.config.onMonitorStarted
									? { onMonitorStarted: this.config.onMonitorStarted }
									: {}),
							},
						),
					}
				: {}),
			...(this.parentSpan ? { parentSpan: this.parentSpan } : {}),
		}
		return context
	}

	private async executeSingle(
		toolCall: ToolCall,
		toolContext: ToolContext,
		recordObservation: (observation: ToolResultObservation) => void,
		settleProgress: () => Promise<void>,
		preparedCall?: PreparedDirectCall,
	): Promise<ToolCallOutcome> {
		if (this.config.abortSignal.aborted) {
			return this.recordCancelledBeforeExecution(toolCall.id, toolCall.function.name, {})
		}
		if (preparedCall?.kind === 'synthetic') {
			return this.recordSyntheticPreparation(preparedCall)
		}

		let toolName = preparedCall?.toolName ?? toolCall.function.name
		let input: unknown
		let prepared: PreparedToolExecution | undefined
		let inputFailure: ToolCallOutcome['inputFailure']
		let preparedHookContext: string | undefined

		if (preparedCall?.kind === 'ready' || preparedCall?.kind === 'legacy') {
			preparedHookContext = preparedCall.hook?.context
			input = preparedCall.input
			prepared = preparedCall.kind === 'ready' ? preparedCall.prepared : undefined
			if (preparedCall.kind === 'legacy') inputFailure = preparedCall.inputFailure
		} else {
			// The unreviewed executor path uses the same preparation as a
			// reviewed call. Parsing here and again in the registry would run
			// transforms twice and reject asynchronous schemas.
			let admitted: PreparedDirectCall
			try {
				admitted = await this.prepareCall(toolCall)
				this.config.abortSignal.throwIfAborted()
			} catch (error) {
				if (!this.config.abortSignal.aborted) throw error
				// Keep earlier settled siblings' receipts when a later
				// preparation is interrupted.
				return this.recordCancelledBeforeExecution(toolCall.id, toolName, {})
			}
			if (admitted.kind === 'synthetic') return this.recordSyntheticPreparation(admitted)
			toolName = admitted.toolName
			input = admitted.input
			preparedHookContext = admitted.hook?.context
			prepared = admitted.kind === 'ready' ? admitted.prepared : undefined
			if (admitted.kind === 'legacy') inputFailure = admitted.inputFailure
		}
		const executedDefinition = this.config.tools.get(toolName)

		const activity = this.activityStore.create({
			type: 'tool_call',
			description: toolName,
			input,
			toolName,
			toolCallId: toolCall.id,
		})
		if (activity) {
			this.activityStore.start(activity.id)
		}

		await this.emitEvent({
			type: 'tool_executing',
			turnId: this.config.turnId,
			toolUseId: toolCall.id,
			toolName,
			input,
			// The reply that wrote this call is saved only when it ends: a later
			// turn reads this to learn what ran if it never was.
			...(this.startedBeforeReply(toolCall.id) ? { beforeReply: true as const } : {}),
		})

		const via = this.viaByCall.get(toolCall.id)
		const vetoOutcome = this.probes.queryVeto(
			{
				type: 'tool_executing',
				sessionId: this.config.sessionId,
				turnId: this.config.turnId,
				toolUseId: toolCall.id,
				toolName,
				input,
				...(via ? { via } : {}),
			},
			buildProbeContext({
				sessionId: this.config.sessionId,
				turnId: this.config.turnId,
			}),
		)
		if (vetoOutcome.action === 'deny') {
			const probeName = vetoOutcome.probeName ?? 'unnamed'
			const reason = vetoOutcome.reason ?? 'no reason provided'
			const veto = new ProbeVetoError(probeName, reason, 'tool_executing')
			this.log.warn('Tool call denied by probe', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.runtime.probe_name': probeName,
				'namzu.runtime.reason': reason,
			})
			if (activity) {
				this.activityStore.fail(activity.id, veto.message)
			}
			// probe veto used to skip tool_completed entirely.
			// Emit the terminal event with isError so UI cards finalize.
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: toolCall.id,
				toolName,
				result: `Error: ${veto.message}`,
				isError: true,
			})
			return {
				toolCallId: toolCall.id,
				toolName,
				output: `Error: ${veto.message}`,
				// The event emitted just above says this failed; the RESULT
				// has to say so too. This was the only result-producing
				// branch in the file that left it off, and `isError` being
				// optional meant the compiler could not notice.
				//
				// Four things degraded off the omission, not one. Two drivers
				// emit their failure marker only when this is true, so the
				// model read a SUCCESSFUL result whose body begins "Error: …"
				// and the failure-recovery path it was trained on never
				// fired. The persisted step recorded a literal
				// `isError: false`, so the turn record contradicted its own
				// event stream. And compaction's guard against clearing error
				// results silently excluded vetoed ones.
				isError: true,
			}
		}

		if (this.workingStateManager) {
			extractFromToolCall(this.workingStateManager, toolName, JSON.stringify(input))
		}

		const startMs = Date.now()
		// an unhandled throw from `tools.execute(...)` used to
		// propagate up to `result.ts` as `turn_failed` without emitting a
		// terminal `tool_completed`, leaving UI cards stuck in `executing`.
		// Wrap so any throw materialises as an error result.
		// Typed as the full ToolResult, not a narrowed literal: the narrow
		// version silently DROPPED `content`, so a tool returning an image
		// block had it discarded here — before the wire mapper that was
		// built to carry it ever saw it.
		let result: ToolResult = await this.runOnce(toolName, input, toolContext, prepared)
		let post = await this.runPostToolHook(toolName, input, result, toolCall.id)

		// In-loop retry. A transient failure used to cost a full model round
		// trip: the error went back as a `tool_result`, the model read it and
		// decided (or didn't) to call again. Strictly opt-in per tool,
		// because the SDK cannot know a tool is idempotent — silently
		// re-running a write or a payment is worse than never retrying.
		const maxRetries = Math.max(0, this.config.tools.get(toolName)?.maxRetries ?? 0)
		const backoff: BackoffPolicy = {
			...DEFAULT_TOOL_RETRY_BACKOFF,
			...this.config.toolRetryBackoff,
		}
		for (let attempt = 1; ; attempt++) {
			if (this.config.abortSignal.aborted) break
			// A missing file will not appear on the second attempt; burning
			// the budget on it only delays the error the model needs to see.
			const toolWants = !result.success && result.retryable === true
			// A `post_tool_use` hook asking for a retry gets its OWN budget.
			// Bounding it by `maxRetries` made it a silent no-op at the
			// shipped default of 0: the hook's answer was read and discarded
			// on every tool that had not separately opted in. The hook is
			// host code looking at this specific result — a more specific
			// signal than the tool's blanket idempotency declaration — so it
			// is honored, but still bounded so a plugin cannot spin the
			// executor.
			if (!toolWants && !post.retry) break
			const budget = post.retry ? Math.max(maxRetries, HOOK_RETRY_BUDGET) : maxRetries
			if (attempt > budget) break

			// Wait before trying again, on the curve the provider path has
			// used all along. This loop had NO delay: a tool failing on a
			// transient condition — a rate-limited HTTP call, a lock, a cold
			// connection — was re-run immediately, several times, which is the
			// pattern most likely to prolong the very condition it is retrying
			// against.
			//
			// Full jitter rather than a fixed wait, and the concurrency that
			// makes it matter is one this loop creates itself: a model emits a
			// batch of parallel calls, `executeBatch` runs up to
			// DEFAULT_TOOL_CONCURRENCY of them at once, they hit the same
			// rate-limited endpoint and fail together. A fixed backoff would
			// resynchronise that batch on every attempt.
			//
			// `attempt` is 1-based here and `backoffWithJitter` is 0-based, so
			// the first retry draws from `[0, initialDelayMs]`.
			const delayMs = backoffWithJitter(attempt - 1, backoff)

			this.log.info('Retrying a failed tool call', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.retry.attempt': attempt,
				'namzu.runtime.budget': budget,
				'namzu.runtime.requested_by_hook': post.retry,
				'namzu.runtime.delay_ms': delayMs,
				'exception.message': result.error,
			})

			try {
				await sleep(delayMs, this.config.abortSignal)
			} catch {
				// Stopped mid-backoff. Give up retrying and let the failure
				// already in `result` be this call's answer, rather than
				// throwing: every `tool_use` must be answered by a
				// `tool_result` with the same id, and an abort escaping from
				// here would leave this one open in the transcript for a
				// resume to trip over.
				break
			}

			let refusal: string | undefined
			try {
				if (this.toolCallBudget)
					refusal = await this.toolCallBudget.admit(1, 'retry', this.config.abortSignal)
			} catch (error) {
				if (this.config.abortSignal.aborted) break
				throw error
			}
			// A stop that arrived meanwhile keeps the attempt that did run as the answer.
			if (toolContext.abortSignal.aborted) break
			if (refusal) {
				result = { success: false, output: '', error: refusal }
				post = { override: null, retry: false }
				break
			}
			result = await this.runOnce(toolName, input, toolContext, prepared)
			post = await this.runPostToolHook(toolName, input, result, toolCall.id)
		}
		const durationMs = Date.now() - startMs

		const rawOutput = result.success
			? result.output
			: formatFailedToolOutput(result.output, result.error)

		const postOverride = post.override
		if (postOverride && this.viaByCall.has(toolCall.id)) this.replacedByHook.add(toolCall.id)
		let output = postOverride?.output ?? rawOutput
		const preview = !postOverride && result.success ? this.maybeCompress(toolName, output) : output
		let selectedContent = postOverride?.isError
			? undefined
			: (postOverride?.content ?? result.content)
		if (postOverride && !postOverride.isError && postOverride.content === undefined) {
			// A text redaction must reach both text channels. Only the image or
			// document blocks survive implicitly; explicit replacement content
			// remains the hook's complete model-visible decision.
			if (typeof selectedContent === 'string') selectedContent = postOverride.output
			else if (selectedContent) {
				selectedContent = [
					{ type: 'text', text: postOverride.output },
					...selectedContent.filter((block) => block.type !== 'text'),
				]
			}
		}
		const maxToolOutputChars = this.toolOutputCap(executedDefinition, true)
		const sourceOutput = output
		// This owner-bound channel follows the selected receipt after both result
		// screening and post-tool replacement. ToolResult.data and raw input can
		// still carry pre-redaction values and must never be promoted here.
		let structuredResultJson: string | undefined
		if (
			prepared &&
			executedDefinition !== undefined &&
			executedDefinition === this.config.durableStructuredOutputTool &&
			toolName === 'structured_output' &&
			toolCall.function.name === 'structured_output' &&
			result.success &&
			!postOverride?.isError &&
			!this.config.abortSignal.aborted
		) {
			try {
				parseStructuredResultJson(sourceOutput)
				structuredResultJson = sourceOutput
			} catch {
				// Keep the completion receipt: malformed host output fails at the
				// normal candidate-integrity boundary, never as a schema correction.
			}
		}

		// Compression is opportunistic and shell-only; the budget is the
		// hard bound that applies to every final tool result, including a
		// post-tool hook's replacement and the rich-content omission notice.
		const budgeted = applyToolOutputBudget({
			toolName,
			toolUseId: toolCall.id,
			output,
			preview,
			maxChars: maxToolOutputChars,
			retainedPreviewChars: this.config.retainedToolPreviewChars,
			spillDir: this.outputDirectory(),
			recoveryRoutes: this.recoveryRoutes(),
			onError: (message) =>
				this.log.warn('Failed to retain original tool output', {
					[NAMZU.TURN_ID]: this.config.turnId,
					[GENAI.TOOL_NAME]: toolName,
					'exception.message': message,
				}),
		})
		if (
			budgeted.truncated &&
			maxToolOutputChars > 0 &&
			budgeted.originalLength > maxToolOutputChars
		) {
			this.log.warn('Tool output exceeded the model-visible budget', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.runtime.original_length': budgeted.originalLength,
				'namzu.runtime.spill_path': budgeted.spillPath,
			})
		}
		output = budgeted.output
		let modelContent =
			selectedContent === undefined
				? undefined
				: this.budgetContent(selectedContent, toolName, toolCall.id, {
						sourceOutput,
						budgeted,
					})
		// Asked before hook notes are added: whether the model's copy, rich or
		// text, is less than what there was.
		const contentShed =
			selectedContent === undefined ? budgeted.truncated : modelContent !== selectedContent
		// What hooks said about this call rides with its result, in the model's
		// receipt and the host's alike, framed as a hook's words. Added after
		// the output budget so a bounded result is never trimmed to make room
		// for it; the note has its own bound (`hookNote`).
		// The mark comes first so the bound on hook text never cuts it off.
		const hookTexts = [
			postOverride?.replacedByHook === true ? HOOK_REPLACED_RESULT_NOTE : undefined,
			preparedHookContext,
			post.context,
		].filter((text): text is string => text !== undefined && text.length > 0)
		if (hookTexts.length > 0) {
			const note = hookNote(hookTexts)
			output = `${output}\n\n${note}`
			if (typeof modelContent === 'string') modelContent = `${modelContent}\n\n${note}`
			else if (modelContent) modelContent = [...modelContent, { type: 'text', text: note }]
		}

		// A failed call, or an override that says the call failed. A `replace`
		// says the opposite, and reading it as a failure is what made redaction
		// unusable: the model was told a successful call had gone wrong, and
		// routed around it.
		const effectiveIsError = !result.success || (postOverride?.isError ?? false)
		const visibleInputFailure =
			!result.success && !postOverride && !this.config.abortSignal.aborted
				? inputFailure
				: undefined

		if (this.workingStateManager) {
			extractFromToolResult(this.workingStateManager, toolName, output, effectiveIsError)
			// What the model was shown, kept whole so a compaction can put it back.
			recordRestorable(this.workingStateManager, {
				toolName,
				input,
				output: typeof modelContent === 'string' ? modelContent : output,
				success: !effectiveIsError,
				unchanged: result.facts?.kind === 'read' && result.facts.unchanged === true,
				workingDirectory: this.config.workingDirectory,
			})
			for (const pin of this.config.abortSignal.aborted ? [] : (result.workingState ?? [])) {
				this.workingStateManager.pin(pin.key, pin.text, toolName)
			}
		}

		// A reveal loads a deferred schema after a successful call. Host-owned
		// readiness remains a separate gate: a suspended tool cannot be found
		// or revealed, and a prior receipt cannot make it ready. Bind the
		// receipt to the current owner so a later source reusing the same name
		// does not inherit it.
		//
		// `revealedTools` is written onto the persisted tool message; nothing
		// here mutates the manager itself, because `ToolManager.availability`
		// (`toolsets/manager.ts`) DERIVES availability from this field the
		// next time it reads the turn's post-compaction history — compaction
		// is the one boundary that resets it. There is no `activate()` call
		// to make: the manager has no mutable membership to activate.
		let revealedTools: readonly ToolRevealReceipt[] | undefined
		if (!this.config.abortSignal.aborted && !effectiveIsError && result.reveals?.length) {
			const revealed = result.reveals.filter(
				(name) =>
					this.config.tools.availability(name) === 'deferred' &&
					(toolContext.allowedTools === undefined || toolContext.allowedTools.includes(name)),
			)
			if (revealed.length > 0) {
				revealedTools = revealed.map((name) => this.config.tools.revealReceipt(name))
			}
		}

		if (result.success) {
			this.log.debug('Tool executed successfully', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.duration_ms': durationMs,
				'namzu.runtime.output_length': output.length,
			})
		} else {
			this.log.warn('Tool execution failed', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.duration_ms': durationMs,
				'exception.message': postOverride ? output : (result.error ?? 'unknown'),
			})
		}

		this.noteSandboxViolation(
			toolCall.id,
			toolName,
			input,
			result.data,
			toolCall.function.arguments,
		)

		if (activity) {
			if (effectiveIsError) {
				this.activityStore.fail(activity.id, output)
			} else {
				this.activityStore.complete(activity.id, output)
			}
		}

		// The terminal event closes the live row. Every accepted progress update
		// must settle before it, otherwise a slow host can receive an update for a
		// call it has already removed. Detached work reporting after a timeout is
		// ignored because close() also revokes the publisher.
		await settleProgress()
		if (this.config.abortSignal.aborted) structuredResultJson = undefined
		const attachments = toolShowsImages(toolName) ? toolImageReferences(modelContent) : []
		await this.emitEvent({
			type: 'tool_completed',
			turnId: this.config.turnId,
			toolUseId: toolCall.id,
			toolName,
			result: output,
			...(attachments.length ? { attachments } : {}),
			// The result view only describes an output the host will show as is; the
			// saved label never depended on the output, so it is kept regardless.
			...this.resultPresentation(
				toolName,
				input,
				result,
				Boolean(postOverride) || budgeted.truncated || rawOutput !== output,
			),
			// Typed fields for the person's view. A replaced output is a redaction
			// the host chose, and a structured copy of the original would undo it.
			...(result.facts !== undefined && !postOverride ? { facts: result.facts } : {}),
			isError: effectiveIsError,
			...(visibleInputFailure ? { inputFailure: visibleInputFailure } : {}),
			...(structuredResultJson !== undefined ? { structuredResultJson } : {}),
			durationMs,
			// Pre-truncation size, so a host can show "returned 2.1 MB" even
			// though the model only ever saw a preview.
			outputLength: budgeted.originalLength,
			...(budgeted.truncated ? { outputTruncated: true } : {}),
			...(budgeted.spillPath ? { outputSpillPath: budgeted.spillPath } : {}),
			...(budgeted.spillIntegrity ? { outputSpillIntegrity: budgeted.spillIntegrity } : {}),
		})
		recordObservation({
			sessionId: this.config.sessionId,
			turnId: this.config.turnId,
			toolUseId: toolCall.id,
			toolName,
			input,
			result,
		})

		if (prepared && executedDefinition && !effectiveIsError && !this.config.abortSignal.aborted) {
			this.recordExecutedObservation(
				toolCall,
				toolName,
				executedDefinition,
				input,
				modelContent ?? output,
			)
		}

		return {
			toolCallId: toolCall.id,
			toolName,
			output,
			isError: effectiveIsError,
			...(visibleInputFailure ? { inputFailure: visibleInputFailure } : {}),
			...(structuredResultJson !== undefined ? { structuredResultJson } : {}),
			// Rich content follows the override's own decision.
			//
			// An ERROR override drops it: the payload is no longer the tool's,
			// and shipping an image beside a failure message describes something
			// the model was just told did not happen.
			//
			// A REPLACE keeps it, because the common case is redacting text from
			// a result whose image is unaffected — and a hook that needs it gone
			// says so with `content`, which wins over both.
			...(modelContent !== undefined ? { content: modelContent } : {}),
			// Carried whatever a post-tool hook did to the text: the request is
			// the tool's statement about the world, not about its output, and a
			// hook that redacts a sign-in page has not signed anyone in.
			...(result.handoff !== undefined && !this.config.abortSignal.aborted
				? { handoff: result.handoff }
				: {}),
			...(result.launched === true && !effectiveIsError ? { launched: true as const } : {}),
			...(revealedTools !== undefined ? { revealedTools } : {}),
			// A hook that replaced the output, or added to it, made it something
			// other than a listing of what was loaded: it is sent as it reads, so
			// what the hook said reaches the model. Hook words stay in the result.
			...(revealedTools !== undefined &&
			result.revealNote !== undefined &&
			!postOverride &&
			hookTexts.length === 0
				? { revealNote: result.revealNote }
				: {}),
			...(contentShed ? { contentShed: true as const } : {}),
			...(result.facts !== undefined && !postOverride ? { facts: result.facts } : {}),
			// A call that failed while the turn was being stopped was cut short, not
			// a tool that failed on its own.
			...(effectiveIsError && this.config.abortSignal.aborted
				? { outcome: 'interrupted' as const }
				: {}),
		}
	}

	/**
	 * Run a tool under a deadline, with the turn abort folded in.
	 *
	 * `ToolContext.abortSignal` existed but was produced and consumed by
	 * nothing: a Stop tore down the model stream and then parked inside
	 * `Promise.all` waiting for a tool that had no idea it should quit. A
	 * hung MCP stdio server or a `bash` with the old one-hour default
	 * could hold a turn open long after the user cancelled.
	 *
	 * Two mechanisms, because neither alone is enough:
	 *
	 * 1. The composed signal (run abort OR deadline) is handed to the tool
	 *    so a cooperative tool actually stops working.
	 * 2. The `race` bounds the *executor's* wait regardless, so an
	 *    uncooperative tool becomes detached rather than blocking.
	 *
	 * A timeout is reported as a normal failed result, not a throw: the
	 * model sees "this timed out" as a `tool_result` and can route around
	 * it. A throw would end the turn over one slow tool.
	 */
	private async executeWithDeadline(
		toolName: string,
		input: unknown,
		toolContext: ToolContext,
		prepared?: PreparedToolExecution,
	): Promise<ToolResult> {
		const timeoutMs =
			this.config.tools.get(toolName)?.timeoutMs ??
			this.config.toolTimeoutMs ??
			DEFAULT_TOOL_TIMEOUT_MS

		const controller = new AbortController()
		const parentSignal = toolContext.abortSignal
		const onParentAbort = () => controller.abort(parentSignal.reason)
		if (parentSignal.aborted) controller.abort(parentSignal.reason)
		else parentSignal.addEventListener('abort', onParentAbort, { once: true })

		let timer: ReturnType<typeof setTimeout> | undefined
		let timedOut = false
		let invocationOpen = true
		const nestedDispatches = new Set<Promise<ToolResult>>()
		// What a stop has to say about this call: whether one it made began to change
		// something, the commands it or one of those moved to the background, and what
		// those printed.
		let dispatched = false
		let nestedMayChange = false
		const movedJobs: string[] = []
		const printedInside: string[] = []
		const callId = toolContext.toolUseId
		const origin = toolContext.source
		const maker =
			origin && origin.kind !== 'direct'
				? this.stopListeners.get(origin.parentToolUseId)
				: undefined
		const heard: StopListener = {
			changing: () => {
				nestedMayChange = true
				maker?.changing()
			},
			moved: (jobId) => {
				movedJobs.push(jobId)
				maker?.moved(jobId)
			},
			printed: (name, output) => {
				printedInside.push(`[printed by ${name}, which this call ran]\n${output}`)
			},
		}
		if (callId) this.stopListeners.set(callId, heard)
		offerMayChange(controller.signal, () => nestedMayChange)
		// A program changes nothing but through the calls it makes.
		const mayChange = () =>
			nestedMayChange || (toolName !== RUN_CODE_TOOL_NAME && !this.onlyReads(toolName, input))

		try {
			const expired =
				Number.isFinite(timeoutMs) && timeoutMs > 0
					? new Promise<'timeout'>((resolve) => {
							timer = setTimeout(() => {
								timedOut = true
								controller.abort(new Error(`Tool "${toolName}" exceeded ${timeoutMs}ms`))
								resolve('timeout')
							}, timeoutMs)
						})
					: undefined

			const aborted = new Promise<'aborted'>((resolve) => {
				if (controller.signal.aborted && !timedOut) {
					resolve('aborted')
					return
				}
				controller.signal.addEventListener(
					'abort',
					() => {
						if (!timedOut) resolve('aborted')
					},
					{ once: true },
				)
			})

			const inheritedDispatch = toolContext.dispatchTool
			const scopedDispatch = inheritedDispatch
				? (name: string, nestedInput: unknown, options?: ToolDispatchOptions) => {
						if (!invocationOpen) {
							return Promise.reject(
								new Error(`Tool "${toolName}" invocation has settled; nested dispatch is closed.`),
							)
						}
						dispatched = true
						const nested = inheritedDispatch(name, nestedInput, {
							...options,
							signal: options?.signal
								? AbortSignal.any([controller.signal, options.signal])
								: controller.signal,
						})
						nestedDispatches.add(nested)
						// `finally()` creates a second promise. Observe that promise too, or a
						// rejected nested call which its owner intentionally awaits later would
						// also create an unhandled cleanup rejection here.
						void nested.finally(() => nestedDispatches.delete(nested)).catch(() => {})
						return nested
					}
				: undefined

			if (controller.signal.aborted) {
				const why = abortReasonText(controller.signal.reason)
				const message = `${asSentence(`Tool "${toolName}" was cancelled before it started${why ? `: ${why}` : ''}`)} It did not run.`
				const notStarted: ToolResult = { success: false, output: '', error: message }
				this.answersWithoutReview.set(
					notStarted,
					`Error: Tool "${toolName}" was cancelled before it started. It did not run.`,
				)
				return notStarted
			}

			const inheritedCapture = toolContext.captureSessionEvidence
			const scopedCapture: ToolContext['captureSessionEvidence'] = inheritedCapture
				? async (maxReadBytes, signal) => {
						const combined = signal
							? AbortSignal.any([controller.signal, signal])
							: controller.signal
						combined.throwIfAborted()
						return awaitWithAbort(inheritedCapture(maxReadBytes, combined), combined)
					}
				: undefined
			const jobs = toolContext.backgroundJobs
			const adopt = jobs?.adopt
			const openTerminal = jobs?.openTerminal
			const context = {
				...toolContext,
				abortSignal: controller.signal,
				...(scopedCapture ? { captureSessionEvidence: scopedCapture } : {}),
				...(scopedDispatch ? { dispatchTool: scopedDispatch } : {}),
				...(jobs && (adopt || openTerminal)
					? {
							backgroundJobs: {
								...jobs,
								...(adopt
									? {
											adopt: (params: Parameters<typeof adopt>[0]) => {
												const job = adopt(params)
												heard.moved(job.id)
												return job
											},
										}
									: {}),
								// A command in a terminal becomes a job through `keep`, not `adopt`.
								...(openTerminal
									? {
											openTerminal: async (params: Parameters<typeof openTerminal>[0]) => {
												const terminal = await openTerminal.call(jobs, params)
												return {
													exited: terminal.exited,
													get ending() {
														return terminal.ending
													},
													takeOutput: () => terminal.takeOutput(),
													onOutput: (listener: (chunk: string) => void) =>
														terminal.onOutput(listener),
													kill: () => terminal.kill(),
													keep: (kept: Parameters<typeof terminal.keep>[0]) => {
														const job = terminal.keep(kept)
														heard.moved(job.id)
														return job
													},
												}
											},
										}
									: {}),
							},
						}
					: {}),
			}
			// Said here, where the call starts with the input the hooks and the review
			// left it. A program changes nothing itself; its own calls say so.
			if (maker && toolName !== RUN_CODE_TOOL_NAME && !this.onlyReads(toolName, input))
				maker.changing()
			const execution = prepared
				? this.config.tools.executePrepared(prepared, context)
				: this.config.tools.execute(toolName, input, context)
			// The loser of the race may still reject later; neutralize it so
			// it is never an unhandled rejection.
			execution.catch(() => {})

			const outcome = await Promise.race(
				expired ? [execution, expired, aborted] : [execution, aborted],
			)

			if (outcome === 'timeout') {
				this.log.warn('Tool timed out', {
					[NAMZU.TURN_ID]: this.config.turnId,
					[GENAI.TOOL_NAME]: toolName,
					'namzu.runtime.timeout_ms': timeoutMs,
				})
				await Promise.allSettled([...nestedDispatches])
				return await this.stoppedAnswer({
					toolName,
					input,
					context: toolContext,
					headline: `Tool "${toolName}" timed out after ${timeoutMs}ms and was abandoned. It may still be running.`,
					advice: mayChange()
						? STOPPED_CALL_ADVICE
						: 'Try a narrower input, or a different approach.',
					printed: readPrintedOutput(controller.signal),
					printedInside,
					movedJobs,
					maker,
				})
			}

			if (outcome === 'aborted') {
				const reason = controller.signal.reason
				// A reply ended for a waiting message leaves the command running as a
				// job: the tool's own answer says so and names it, so it is waited for.
				if (keepsCommands(reason) && movedJobs.length > 0 && !dispatched) {
					// A tool that keeps its answer back is answered for below.
					const moved = await settledWithin(execution, STOP_ANSWER_GRACE_MS)
					if (moved) {
						const running: ToolResult =
							moved.value.success || moved.value.content !== undefined
								? moved.value
								: {
										...moved.value,
										error: `${moved.value.error} The command was moved to background job ${movedJobs.join(', ')} and was not stopped: do not start a second copy while it runs.`,
									}
						this.answersWithoutReview.set(
							running,
							`Tool "${toolName}" is still running: its command was moved to background job ${movedJobs.join(', ')} and was not stopped. Do not start a second copy while it runs. Output withheld because post-tool review was interrupted.`,
						)
						return running
					}
				}
				// Say WHY, when the caller said why. The reason has been
				// available on this signal all along — it is forwarded into
				// `controller` a few lines above — and the message threw it
				// away, so a deadline, a budget and an operator pressing stop
				// were all reported to the model with the same four words.
				// Those want different next moves.
				const given = abortReasonText(reason)
				const why =
					given ??
					(cancelCauseOf(reason) === 'user' && !keepsCommands(reason)
						? 'the user stopped it'
						: undefined)
				// Waited for here as they are below, so a job one of them left is named.
				await Promise.allSettled([...nestedDispatches])
				return await this.stoppedAnswer({
					toolName,
					input,
					context: toolContext,
					headline: asSentence(`Tool "${toolName}" was cancelled${why ? `: ${why}` : ''}`),
					// The caller's own words are not repeated where nothing can review them.
					...(given ? { unreviewed: `Tool "${toolName}" was cancelled.` } : {}),
					advice: mayChange() ? STOPPED_CALL_ADVICE : undefined,
					printed: readPrintedOutput(controller.signal),
					printedInside,
					movedJobs,
					maker,
				})
			}

			return outcome
		} finally {
			// Revoke synchronously before awaiting anything. A retained closure
			// called from another microtask is refused here; the aborted signal is
			// the structural backstop inside dispatchNested itself.
			invocationOpen = false
			if (callId && this.stopListeners.get(callId) === heard) this.stopListeners.delete(callId)
			if (!controller.signal.aborted) {
				controller.abort(new Error(`Tool "${toolName}" invocation has settled.`))
			}
			// Calls already admitted before closure own event rows and registry
			// work. Their executor races observe the abort, emit a terminal result,
			// and settle before the parent is allowed to report completion.
			while (nestedDispatches.size > 0) {
				await Promise.allSettled([...nestedDispatches])
			}
			if (timer !== undefined) clearTimeout(timer)
			parentSignal.removeEventListener('abort', onParentAbort)
		}
	}

	/** Whether a call only reads; anything that cannot be judged may change things. */
	private onlyReads(toolName: string, input: unknown): boolean {
		try {
			return isTrustedReadOnly(this.config.tools.get(toolName), input, this.toolSource(toolName))
		} catch {
			return false
		}
	}

	/**
	 * The answer for a call that had started and that the executor stopped
	 * waiting for: what had been printed, then what the model needs to know
	 * before it does anything about it.
	 */
	private async stoppedAnswer(stopped: {
		readonly toolName: string
		readonly input: unknown
		readonly context: ToolContext
		readonly headline: string
		/** The headline without words a caller supplied. */
		readonly unreviewed?: string
		readonly advice: string | undefined
		readonly printed: ToolOutputWindow | undefined
		readonly printedInside: readonly string[]
		readonly movedJobs: readonly string[]
		readonly maker: StopListener | undefined
	}): Promise<ToolResult> {
		const said = (headline: string) =>
			[
				headline,
				stopped.advice,
				stopped.movedJobs.length > 0
					? `A command it started was moved to background job ${stopped.movedJobs.join(', ')} and was not stopped: do not start a second copy while it runs.`
					: undefined,
			]
				.filter(Boolean)
				.join(' ')
		const message = said(stopped.headline)
		const bare: ToolResult = { success: false, output: '', error: message }
		const output = [printedText(stopped.printed), ...stopped.printedInside]
			.filter(Boolean)
			.join('\n\n')
		const result = output
			? await this.screenedStop(stopped, bare, {
					success: false,
					output,
					error: `${message} What it printed before then is above.`,
				})
			: bare
		// A hook that can no longer run cannot vouch for what was printed.
		this.answersWithoutReview.set(result, `Error: ${said(stopped.unreviewed ?? stopped.headline)}`)
		// Handed to the call that made this one only where no hook had a say on it.
		if (result.output && !this.hasPostToolHooks())
			stopped.maker?.printed(stopped.toolName, result.output)
		return result
	}

	/** `full` as the result screens leave it; `bare` when they cannot say. */
	private async screenedStop(
		stopped: {
			readonly toolName: string
			readonly input: unknown
			readonly context: ToolContext
		},
		bare: ToolResult,
		full: ToolResult,
	): Promise<ToolResult> {
		const withheld = (why: string) => {
			this.log.warn('Withheld the output of a stopped call that could not be screened', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: stopped.toolName,
				'namzu.runtime.reason': why,
			})
			return bare
		}
		try {
			const screened = await settledWithin(
				screenStoppedResult(
					this.config.tools,
					stopped.toolName,
					stopped.input,
					full,
					stopped.context,
				),
				STOP_ANSWER_GRACE_MS,
			)
			if (!screened) return withheld('the result screen did not answer in time')
			const { value } = screened
			// A rewrite carries its own content; a refusal does not.
			if (value === full || value.content !== undefined) return value
			return { ...bare, error: `${bare.error} What it printed is withheld: ${value.error}` }
		} catch (error) {
			// The turn that is being stopped has nothing left to halt.
			if (error instanceof ToolResultHalted && !this.config.abortSignal.aborted) throw error
			return withheld(toErrorMessage(error))
		}
	}

	private hasPostToolHooks(): boolean {
		if (!this.config.pluginManager) return false
		return (
			this.config.pluginManager
				.listHooks?.()
				.some((hook) => hook.event.startsWith('post_tool_use')) !== false
		)
	}

	/**
	 * The four things the admission family reads off this executor.
	 *
	 * Built per call rather than held: `setSandbox` REPLACES `config`, so a
	 * host captured once would hand the next admission a stale sandbox. The
	 * allow-list is the step's, taken the same way and for a like reason:
	 * `setStepAllowedTools` replaces it every step.
	 *
	 * The one way this differs from the inline code it replaced, which
	 * re-read `this.config` at every use: an admission that spans a
	 * `setSandbox()` now finishes against the config it STARTED with rather
	 * than against the new one. Distinguishing the two readings needs
	 * `setSandbox` to be called from a hook awaited in the middle of one
	 * admission — its only call site is the turn's sandbox acquisition,
	 * before the loop, so nothing in this tree can tell them apart.
	 */
	private admissionHost(): ToolAdmissionHost {
		return {
			config: this.config,
			emitEvent: this.emitEvent,
			log: this.log,
			allowedTools: this.effectiveAllowedTools(),
			requestHalt: (reason) => this.requestHalt(reason),
		}
	}

	/** Why a hook asked for the turn to stop, until the iteration loop reads it. */
	private haltReason: string | undefined

	/** The first request wins: a later hook does not rewrite why the turn stopped. */
	requestHalt(reason: string): void {
		this.haltReason ??= reason
	}

	/** Read and clear a hook's request to stop the turn. */
	takeHalt(): string | undefined {
		const reason = this.haltReason
		this.haltReason = undefined
		return reason
	}

	private async prepareNestedCall(
		toolName: string,
		input: unknown,
		signal: AbortSignal,
	): Promise<PreparedNestedCall> {
		signal.throwIfAborted()
		const prepare = this.config.tools.prepareExecutionAsync ?? this.config.tools.prepareExecution
		const executePrepared = this.config.tools.executePrepared
		if (typeof prepare !== 'function' || typeof executePrepared !== 'function') {
			if (this.config.authorizationGate) {
				return {
					kind: 'synthetic',
					input,
					message: `Tool "${toolName}" was not executed because its registry cannot bind authorization to one prepared input.`,
					isError: true,
				}
			}
			const preOutcome = await runPreToolHook(this.admissionHost(), toolName, input, signal)
			if (preOutcome.kind === 'skip' || preOutcome.kind === 'error') {
				return {
					kind: 'synthetic',
					input: preOutcome.input,
					message: preOutcome.output,
					isError: preOutcome.kind === 'error',
					...(preOutcome.kind === 'skip' ? { skipped: true as const } : {}),
				}
			}
			const nestedAsk = askedNestedMessage(toolName, preOutcome)
			if (nestedAsk)
				return {
					kind: 'synthetic',
					input: preOutcome.input,
					message: nestedAsk,
					isError: true,
				}
			return { kind: 'legacy', input: preOutcome.input }
		}

		let preparation: Awaited<ReturnType<typeof prepare>>
		try {
			preparation = await prepare.call(this.config.tools, toolName, input, signal)
			signal.throwIfAborted()
		} catch (err) {
			signal.throwIfAborted()
			// A name the registry does not hold is answered with what this step
			// can call, as a model's own call is; the registry's "Not found"
			// lists everything it holds.
			const host = this.admissionHost()
			return {
				kind: 'synthetic',
				input,
				message: isUnregistered(host, toolName)
					? unknownToolMessage(host, toolName)
					: `Tool "${toolName}" could not be prepared: ${toErrorMessage(err)}`,
				isError: true,
			}
		}
		if (!preparation.success) {
			return {
				kind: 'synthetic',
				input,
				message: formatFailedToolOutput(preparation.result.output, preparation.result.error),
				isError: true,
			}
		}
		const preOutcome = await runPreToolHook(
			this.admissionHost(),
			toolName,
			preparation.prepared.input,
			signal,
		)
		if (preOutcome.kind === 'skip' || preOutcome.kind === 'error') {
			return {
				kind: 'synthetic',
				input: preOutcome.input,
				message: preOutcome.output,
				isError: preOutcome.kind === 'error',
				...(preOutcome.kind === 'skip' ? { skipped: true as const } : {}),
			}
		}
		const nestedAsk = askedNestedMessage(toolName, preOutcome)
		if (nestedAsk) {
			return {
				kind: 'synthetic',
				input: preOutcome.input,
				message: nestedAsk,
				isError: true,
			}
		}
		if (!preOutcome.modified) {
			return {
				kind: 'ready',
				input: preparation.prepared.input,
				prepared: preparation.prepared,
			}
		}
		const modified = await prepare.call(this.config.tools, toolName, preOutcome.input, signal)
		signal.throwIfAborted()
		if (!modified.success) {
			return {
				kind: 'synthetic',
				input: preOutcome.input,
				message: formatFailedToolOutput(modified.result.output, modified.result.error),
				isError: true,
			}
		}
		return {
			kind: 'ready',
			input: modified.prepared.input,
			prepared: modified.prepared,
		}
	}

	/**
	 * One execution attempt, with a throw materialized as an error result —
	 * except `ToolResultHalted`, which this deliberately lets through.
	 *
	 * an unhandled throw from `tools.execute(...)` used to
	 * propagate up to `result.ts` as `turn_failed` without emitting a
	 * terminal `tool_completed`, leaving UI cards stuck in `executing`. That
	 * is still right for a tool that merely broke. It is wrong for a screen
	 * that said `halt`: `screen.ts` throws `ToolResultHalted` instead of
	 * returning it so a catch this generic cannot flatten it into a failed
	 * `ToolResult` the model reads and works around.
	 *
	 * The return is the full `ToolResult`, not a narrowed literal: the
	 * narrow version silently DROPPED `content`, so a tool returning an
	 * image block had it discarded here — before the wire mapper built to
	 * carry it ever saw it.
	 */
	private async runOnce(
		toolName: string,
		input: unknown,
		toolContext: ToolContext,
		prepared?: PreparedToolExecution,
	): Promise<ToolResult> {
		try {
			return await this.executeWithDeadline(toolName, input, toolContext, prepared)
		} catch (err) {
			if (err instanceof ToolResultHalted) throw err

			const message = toErrorMessage(err)
			this.log.warn('Tool execution threw', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'exception.message': message,
			})
			return { success: false, output: '', error: message }
		}
	}

	/**
	 * @returns `override` — text replacing the tool's output, or `null`.
	 *   `retry` — the hook asked for the tool to run again.
	 *   `context` — what the hooks want the model to read beside the result.
	 */
	private async runPostToolHook(
		toolName: string,
		input: unknown,
		toolResult: ToolResult,
		toolCallId?: string,
	): Promise<{
		override: PostToolOverride | null
		retry: boolean
		context?: string
	}> {
		if (!this.config.pluginManager) return { override: null, retry: false }
		// With no hook to review the result there is no review a stop can interrupt.
		if (this.config.abortSignal.aborted && !this.hasPostToolHooks()) {
			return { override: null, retry: false }
		}
		let results: PluginHookResult[]
		try {
			results = await this.config.pluginManager.executeHooks(
				'post_tool_use',
				{
					sessionId: this.config.sessionId,
					turnId: this.config.turnId,
					toolName,
					...(toolCallId !== undefined ? { toolCallId } : {}),
					toolInput: input,
					toolResult,
					signal: this.config.abortSignal,
				},
				this.emitEvent,
			)
			// A failed call is announced a second time, by name, so a hook that
			// only cares about failures need not read every result. After
			// `post_tool_use`, so the existing hooks see exactly what they saw.
			if (!toolResult.success) {
				results = [
					...results,
					...(await this.config.pluginManager.executeHooks(
						'post_tool_use_failure',
						{
							sessionId: this.config.sessionId,
							turnId: this.config.turnId,
							toolName,
							...(toolCallId !== undefined ? { toolCallId } : {}),
							toolInput: input,
							toolResult,
							signal: this.config.abortSignal,
						},
						this.emitEvent,
					)),
				]
			}
		} catch (error) {
			if (!this.config.abortSignal.aborted) throw error
			const unreviewed = this.answersWithoutReview.get(toolResult)
			if (unreviewed !== undefined) {
				return {
					override: { output: unreviewed, isError: !toolResult.success },
					retry: false,
				}
			}
			// The tool has already returned. Cancellation of a later redaction
			// cannot erase that execution or turn it into a safe-to-repeat call.
			// Withhold both channels until their post-tool policy has completed.
			const outcome = toolResult.success
				? 'reported success before cancellation. The call already executed.'
				: 'reported failure while cancellation was in progress. Side effects are possible.'
			const output = `Tool "${toolName}" ${outcome} Output withheld because post-tool review was interrupted. Inspect external state before any retry.`
			return {
				override: { output, content: output, isError: !toolResult.success },
				retry: false,
			}
		}
		let override: PostToolOverride | null = null
		let retry = false
		const contexts: string[] = []
		for (const result of results) {
			switch (result.action) {
				case 'continue':
					if (result.context) contexts.push(result.context)
					if (result.halt) this.requestHalt(result.halt.reason)
					continue
				case 'error':
					override = { output: `Error: ${result.message}`, isError: true }
					continue
				// A redaction, not a failure. The call stood; the model is shown
				// less of it. Rich content survives unless the hook replaced it —
				// see the variant's own documentation for why that default, and
				// for what a hook redacting a secret in an image has to do.
				case 'replace':
					override = {
						output: result.output,
						isError: false,
						...(result.disclose === true ? { replacedByHook: true as const } : {}),
						...(result.content !== undefined ? { content: result.content } : {}),
					}
					if (result.context) contexts.push(result.context)
					if (result.halt) this.requestHalt(result.halt.reason)
					continue
				// `retry` was a declared variant with no implementation: every
				// site that consumed it threw. Here it finally means something
				// — the hook saw the result and wants the tool run again —
				// and it is bounded by the same per-tool retry budget, so a
				// plugin cannot spin the executor.
				case 'retry':
					retry = true
					continue
				case 'skip':
				case 'modify':
				case 'annotate':
					throw new Error(
						`Plugin hook post_tool_use returned unsupported action '${result.action}' for tool ${toolName}`,
					)
				default: {
					const _exhaustive: never = result
					throw new Error(`Unknown PluginHookResult: ${JSON.stringify(_exhaustive)}`)
				}
			}
		}
		return {
			override,
			retry,
			...(contexts.length > 0 ? { context: contexts.join('\n') } : {}),
		}
	}

	/**
	 * Answer a tool call that policy or a human refused, without executing
	 * it. Emits the same `tool_executing` → `tool_completed` pair as a real
	 * execution so UI cards reach a terminal state instead of hanging in
	 * `executing`, and records a failed activity for the trace.
	 */
	private async recordDenial(
		toolCall: ToolCall,
		reason: string,
		preparedCall?: PreparedDirectCall,
		declined?: ToolCallDeclined,
	): Promise<ToolCallOutcome> {
		// A call that does not run has no use for what a review read of its scripts.
		this.reviewedScripts.delete(toolCall.id)
		const toolName = preparedCall?.toolName ?? toolCall.function.name
		let input: unknown = preparedCall?.input ?? {}
		if (!preparedCall) {
			try {
				input = JSON.parse(toolCall.function.arguments || '{}')
			} catch {
				input = toolCall.function.arguments
			}
		}

		const output = deniedToolOutput(toolName, reason)
		const outcome = denialOutcome(reason, declined)

		this.log.info('Tool call denied — synthesizing tool_result', {
			[NAMZU.TURN_ID]: this.config.turnId,
			[GENAI.TOOL_NAME]: toolName,
			'namzu.runtime.tool_use_id': toolCall.id,
			'namzu.runtime.reason': reason,
		})

		const activity = this.activityStore.create({
			type: 'tool_call',
			description: toolName,
			input,
			toolName,
			toolCallId: toolCall.id,
		})
		if (activity) {
			this.activityStore.start(activity.id)
			this.activityStore.fail(activity.id, output)
		}

		// A call that started while its reply streamed already has its start and
		// its finish on the log; one pair per call id, so the refusal adds none.
		if (!this.earlyStarted.has(toolCall.id)) {
			await this.emitEvent({
				type: 'tool_executing',
				turnId: this.config.turnId,
				toolUseId: toolCall.id,
				toolName,
				input,
			})
			await this.emitEvent({
				type: 'tool_completed',
				turnId: this.config.turnId,
				toolUseId: toolCall.id,
				toolName,
				result: output,
				// Shown live only for a person's No. A refusal by policy says what kind it was,
				// and keeps what it was about for a saved conversation alone.
				...(declined
					? { presentation: this.declinedPresentation(toolName, input, declined) }
					: {
							// A call nobody refused is not reported as blocked.
							...(outcome === 'interrupted'
								? {}
								: { facts: refusalFacts(toolName, input, reason) }),
							savedPresentation: {
								kind: 'generic' as const,
								label: this.refusedTarget(toolName, input),
							},
						}),
				isError: true,
			})
		}

		return {
			toolCallId: toolCall.id,
			toolName,
			output,
			isError: true,
			notRun: true,
			outcome,
		}
	}

	/**
	 * What a call that did not run was about: a path, a command, a query. Taken from the call's
	 * own arguments, never from the refusal's text; the tool's name when nothing names it.
	 */
	private refusedTarget(toolName: string, input: unknown): string {
		let target: string | undefined
		try {
			const view = this.config.tools.get(toolName)?.presentCall?.(input)
			// A file read's caption is a sentence about the file; the file itself is what was asked.
			const read = view?.kind === 'generic' && view.facts?.kind === 'read' ? view.facts.path : ''
			target =
				read ||
				(view?.kind === 'generic'
					? view.label
					: view?.kind === 'diff'
						? view.path || view.label
						: view?.kind === 'terminal'
							? view.command
							: genericPrimary(toolInputForDisplay(toolName, input) ?? input))
		} catch {
			// A presentation hook must not turn a refusal into a failure.
		}
		const line = target
			?.split(/\r?\n/)
			.find((part) => part.trim())
			?.trim()
			.slice(0, 200)
		return line || toolName
	}

	/**
	 * What a host replays for a call the person declined. The label names the
	 * target of the call (a path, a command) and nothing is inferred from the
	 * refusal text: the note comes from the review answer.
	 */
	private declinedPresentation(
		toolName: string,
		input: unknown,
		declined: ToolCallDeclined,
	): ToolCallView {
		// Cut by code point so a surrogate pair is never split.
		const note = Array.from(declined.note?.trim() ?? '')
			.slice(0, DECLINED_NOTE_MAX_CHARS)
			.join('')
		return {
			kind: 'generic',
			label: this.refusedTarget(toolName, input),
			declined: note ? { note } : {},
		}
	}

	private recordCancelledBeforeExecution(
		toolCallId: string,
		toolName: string,
		input: unknown,
	): Promise<ToolCallOutcome> {
		const reason = abortReasonText(this.config.abortSignal.reason)
		return this.recordSyntheticHookOutcome(toolCallId, toolName, input, {
			kind: 'error',
			notRun: true,
			output: `Tool "${toolName}" was not started because the turn was cancelled${reason ? `: ${reason}` : '.'}`,
			outcome: 'interrupted',
		})
	}

	private async recordSyntheticHookOutcome(
		toolCallId: string,
		toolName: string,
		input: unknown,
		outcome: {
			kind: 'skip' | 'error'
			output: string
			inputFailure?: ToolCallOutcome['inputFailure']
			skipped?: true
			notRun?: true
			facts?: ToolFacts
			outcome?: ToolResultOutcome
		},
	): Promise<ToolCallOutcome> {
		const activity = this.activityStore.create({
			type: 'tool_call',
			description: toolName,
			input,
			toolName,
			toolCallId,
		})
		if (activity) {
			this.activityStore.start(activity.id)
			if (outcome.kind === 'skip') {
				this.activityStore.complete(activity.id, outcome.output)
			} else {
				this.activityStore.fail(activity.id, outcome.output)
			}
		}
		await this.emitEvent({
			type: 'tool_executing',
			turnId: this.config.turnId,
			toolUseId: toolCallId,
			toolName,
			input,
		})
		await this.emitEvent({
			type: 'tool_completed',
			turnId: this.config.turnId,
			toolUseId: toolCallId,
			toolName,
			result: outcome.output,
			isError: outcome.kind === 'error',
			...(outcome.facts ? { facts: outcome.facts } : {}),
			...(outcome.inputFailure ? { inputFailure: outcome.inputFailure } : {}),
			...(outcome.skipped ? { skipped: true as const } : {}),
		})
		return {
			toolCallId,
			toolName,
			output: outcome.output,
			isError: outcome.kind === 'error',
			...(outcome.facts ? { facts: outcome.facts } : {}),
			...(outcome.inputFailure ? { inputFailure: outcome.inputFailure } : {}),
			...(outcome.skipped ? { skipped: true as const } : {}),
			...(outcome.notRun ? { notRun: true as const } : {}),
			...(outcome.outcome ? { outcome: outcome.outcome } : {}),
		}
	}

	private recordSyntheticPreparation(call: Extract<PreparedDirectCall, { kind: 'synthetic' }>) {
		return this.recordSyntheticHookOutcome(call.toolCall.id, call.toolName, call.input, {
			kind: call.isError ? 'error' : 'skip',
			...(call.isError ? { notRun: true as const } : {}),
			output: call.message,
			...(call.facts ? { facts: call.facts } : {}),
			...(call.inputFailure ? { inputFailure: call.inputFailure } : {}),
			...(call.skipped ? { skipped: true as const } : {}),
		})
	}

	/**
	 * The per-result character cap for one tool: the turn's cap, tightened by
	 * the tool's own `maxOutputChars`. A tool that bounds its own output is
	 * exempt from the DEFAULT cap only (`exemptSelfLimiting`); a host that set
	 * the cap explicitly still gets it. 0 means no cap.
	 */
	private toolOutputCap(
		definition: ToolDefinition | undefined,
		exemptSelfLimiting: boolean,
	): number {
		const turn =
			this.config.maxToolOutputChars ??
			(exemptSelfLimiting && definition?.selfLimitingOutput === true
				? 0
				: DEFAULT_MAX_TOOL_OUTPUT_CHARS)
		const own = definition?.maxOutputChars
		if (own === undefined || !Number.isFinite(own) || own <= 0) return turn
		return turn > 0 ? Math.min(turn, Math.floor(own)) : Math.floor(own)
	}

	/**
	 * The host preview and model text may differ; each gets its own text
	 * budget. Rich bytes are measured separately and withheld whole when
	 * over their cap, with a notice inside the model text's same hard bound.
	 */
	private budgetContent(
		content: ToolResultContent,
		toolName: string,
		toolUseId: string,
		host: { sourceOutput: string; budgeted: ToolOutputBudgetResult },
	): ToolResultContent {
		const cap = this.config.maxToolContentBytes ?? 0
		const size = measureContentBytes(content)
		const richWithheld = cap > 0 && size > cap
		const text =
			typeof content === 'string'
				? content
				: content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
		const notice = richWithheld
			? `${RICH_WITHHELD_MARKER} ${size} base64 chars exceeds this turn's ${cap} cap] ${describeDroppedContent(content) ?? ''}`
			: undefined
		if (richWithheld) {
			this.log.warn('Tool result content exceeded the rich-content budget', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.runtime.content_bytes': size,
				'namzu.runtime.cap': cap,
			})
		}
		const budgeted =
			text === host.sourceOutput && !notice
				? host.budgeted
				: applyToolOutputBudget({
						toolName,
						toolUseId,
						output: text,
						maxChars: this.toolOutputCap(this.config.tools.get(toolName), false),
						...(notice ? { notice } : {}),
						// A tool may return different host and model text. They must
						// never compete for the same exclusive spill filename.
						spillDir: this.outputDirectory()
							? join(this.outputDirectory() as string, 'content')
							: undefined,
						recoveryRoutes: this.recoveryRoutes(),
						onError: (message) =>
							this.log.warn('Failed to spill oversized model tool content', {
								[NAMZU.TURN_ID]: this.config.turnId,
								[GENAI.TOOL_NAME]: toolName,
								'exception.message': message,
							}),
					})
		if (budgeted.truncated && budgeted !== host.budgeted) {
			this.log.warn('Model tool text exceeded the model-visible budget', {
				[NAMZU.TURN_ID]: this.config.turnId,
				[GENAI.TOOL_NAME]: toolName,
				'namzu.runtime.original_length': budgeted.originalLength,
				'namzu.runtime.spill_path': budgeted.spillPath,
			})
		}
		if (!budgeted.truncated && !richWithheld) return content
		if (typeof content === 'string') return budgeted.output
		return [
			...(budgeted.output ? [{ type: 'text' as const, text: budgeted.output }] : []),
			...(richWithheld ? [] : content.filter((block) => block.type !== 'text')),
		]
	}

	private maybeCompress(toolName: string, output: string): string {
		const tool = this.config.tools.get(toolName)
		if (!tool || tool.category !== 'shell') {
			return output
		}

		const compressed = compressShellOutput(output)
		if (compressed.length < output.length) {
			this.log.debug('Shell output compressed', {
				[GENAI.TOOL_NAME]: toolName,
				'namzu.runtime.original_length': output.length,
				'namzu.runtime.compressed_length': compressed.length,
				'namzu.runtime.reduction_percent': Math.round(
					(1 - compressed.length / output.length) * 100,
				),
			})
		}
		return compressed
	}
}

/** The text of what the model is given for a call: its own, where it has one. */
function modelText(outcome: ToolCallOutcome): string {
	const { content } = outcome
	if (content === undefined) return outcome.output
	if (typeof content === 'string') return content
	return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

/** The id of the same call asked again outside the sandbox. */
function sandboxRetryId(id: string): ToolCall['id'] {
	return `${id}-outside`
}

/** Minimal counting semaphore. FIFO, no timeout — the deadline is per-tool. */
class Semaphore {
	private available: number
	private readonly waiters: Array<() => void> = []

	constructor(permits: number) {
		this.available = Math.max(1, permits)
	}

	acquire(): Promise<void> {
		if (this.available > 0) {
			this.available--
			return Promise.resolve()
		}
		return new Promise<void>((resolve) => {
			this.waiters.push(resolve)
		})
	}

	release(): void {
		const next = this.waiters.shift()
		if (next) next()
		else this.available++
	}
}

/** Stands for the page the browser tools share: any of their calls may change what a later one finds. */
const BROWSER_PAGE = 'browser:page'

/** What a call reads or changes that a later call of the same batch may depend on. */
function changedByEarlier(call: PreparedDirectCall): string | undefined {
	if (call.toolName === BROWSER_TOOL_NAME || call.toolName === BROWSER_ACT_TOOL_NAME) {
		return BROWSER_PAGE
	}
	return inputPathOf(call)
}

/** The `path` argument a prepared call carries, when it has one. */
function inputPathOf(call: PreparedDirectCall): string | undefined {
	const input = call.input as { readonly path?: unknown } | null | undefined
	return input !== null && typeof input === 'object' && typeof input.path === 'string'
		? input.path
		: undefined
}
