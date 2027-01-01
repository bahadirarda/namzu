import type { ToolPresenter } from '../../registry/tool/presentation.js'
import { admitToolFacts } from '../../tools/admit-facts.js'
import { admitSearchSample } from '../../tools/search-sample.js'
import { limitOutputWindow } from '../../tools/shell-output-window.js'
import { admitToolImageReferences, toolShowsImages } from '../../tools/tool-images.js'
import type { AcpSessionUpdate, AcpStopReason, AcpTurnFailure } from '../../types/acp/index.js'
import type { PlatformError } from '../../types/common/index.js'
import type { ProviderErrorInfo, ProviderErrorKind } from '../../types/provider/error.js'
import type { ProviderErrorCode } from '../../types/provider/errors.js'
import type { SessionEvent } from '../../types/session/events.js'
import type { StopReason } from '../../types/session/stop-reason.js'
import type { ToolResultView } from '../../types/tool/presentation.js'
import { admitSearchSources } from '../../utils/search-sources.js'
import { isConnectorToolName, toolInputForDisplay, unframedResult } from './connector-call.js'
import { isNotLoadedAnswer, personResultText, writesForTheModel } from './person-text.js'
import { writtenContent } from './written-content.js'

// Leave room for the notification envelope and its session routing fields.
const MAX_SEARCH_UPDATE_BYTES = 3800

function clipSearchLabel(text: string): string {
	return Array.from(text.slice(0, 120)).slice(0, 60).join('')
}

function foregroundReceipt(name: unknown) {
	const receipt = { panelAppFrontmost: true } as const
	return typeof name === 'string' &&
		name.length <= 64 &&
		name === name.trim() &&
		/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(name)
		? { ...receipt, panelAppName: name }
		: receipt
}

/**
 * Internal session events, in the peer's vocabulary.
 *
 * Mirrors `bridge/sse/mapper.ts`: one pure function over one event,
 * returning `null` for the events this protocol has no word for. Pure so a
 * test can assert the whole mapping without a turn, and `null` rather than a
 * thrown error because "this protocol does not carry that" is an ordinary
 * answer — a turn emits far more than any one peer surface renders.
 *
 * The registry's presenter supplies the call view, including views for tools
 * from plugins and MCP servers. The computer screen already has a dedicated
 * notification, so its picture is not sent as a generic attachment.
 */

/**
 * The kernel's stop reasons, in the peer's.
 *
 * A table rather than a pass-through, because the two vocabularies are not
 * the same set and a peer receiving a word its own union does not contain
 * cannot render it. Anything unmapped becomes `error` rather than being
 * forwarded: an unrecognised terminal state is a state this bridge does not
 * understand, and saying so is more useful than inventing a word for it.
 */
const STOP_REASONS: Readonly<Record<string, AcpStopReason>> = {
	end_turn: 'end_turn',
	stop_condition: 'end_turn',
	max_iterations: 'max_turns',
	max_tokens: 'max_turns',
	token_budget: 'max_turns',
	cost_limit: 'max_turns',
	cost_unmeasurable: 'error',
	timeout: 'error',
	cancelled: 'cancelled',
	canceled: 'cancelled',
	aborted: 'cancelled',
	paused: 'cancelled',
	guardrail_blocked: 'refused',
	input_guardrail: 'refused',
	output_guardrail: 'refused',
	step_refused: 'refused',
	refused: 'refused',
	plan_rejected: 'refused',
	answer_rejected: 'refused',
	structured_output_failed: 'error',
	output_limit: 'error',
	error: 'error',
	provider_error: 'error',
}

export function toAcpStopReason(reason: StopReason | string | undefined): AcpStopReason {
	if (reason === undefined) return 'end_turn'
	return STOP_REASONS[reason] ?? 'error'
}

function messageIdentity(event: {
	messageId?: string
	turnId?: string
	iteration?: number
}) {
	return {
		...(event.messageId === undefined ? {} : { messageId: event.messageId }),
		...(event.turnId === undefined ? {} : { turnId: event.turnId }),
		...(event.iteration === undefined ? {} : { iteration: event.iteration }),
	}
}

function thoughtIdentity(event: {
	messageId?: string
	turnId?: string
	iteration?: number
	blockIndex?: number
}) {
	return {
		...messageIdentity(event),
		...(event.messageId === undefined || event.blockIndex === undefined
			? {}
			: { blockId: `${event.messageId}:${event.blockIndex}` }),
	}
}

/**
 * The browser's and the screen's answers, and the engine's for a tool not loaded yet, are written
 * for the model; a person reads what came back.
 */
function forPerson(
	toolName: string,
	view: ToolResultView,
	answer: string,
	failed: boolean,
): ToolResultView {
	if (!writesForTheModel(toolName) && !(failed && isNotLoadedAnswer(answer))) return view
	if (view.kind !== 'terminal' && view.kind !== 'generic') return view
	const shown = view.kind === 'terminal' ? view.output : view.label
	// Words the presenter wrote itself are already for a person; only the tool's answer is cleaned.
	if (!answer || !shown.startsWith(answer)) return view
	// What a presenter appended after the answer is its own and stays as written.
	const text = `${personResultText(answer)}${shown.slice(answer.length)}`
	return view.kind === 'terminal' ? { ...view, output: text } : { ...view, label: text }
}

/**
 * One session event as a session update, or `null`.
 *
 * Takes the presenter rather than reaching for a registry, so this stays
 * pure and so a caller with a narrowed registry gets that narrowing.
 */
export function toAcpSessionUpdate(
	event: SessionEvent,
	presenter: ToolPresenter,
): AcpSessionUpdate | null {
	switch (event.type) {
		case 'text_delta':
			return {
				kind: 'agent_message_chunk',
				text: event.text,
				...messageIdentity(event),
				...(event.textPart
					? {
							textPart: {
								id: event.textPart.id,
								...(event.textPart.phase === undefined ? {} : { phase: event.textPart.phase }),
							},
							...(event.textPart.phase === undefined ? {} : { phase: event.textPart.phase }),
						}
					: {}),
			}

		case 'message_completed':
			return {
				kind: 'agent_message',
				status: 'completed',
				...messageIdentity(event),
				stopReason: event.stopReason,
				...(event.content === undefined ? {} : { content: event.content }),
				...(event.citations?.length ? { citations: event.citations } : {}),
				...(event.textParts
					? {
							textParts: event.textParts.map((part) => ({
								id: part.id,
								text: part.text,
								...(part.phase === undefined ? {} : { phase: part.phase }),
							})),
						}
					: {}),
			}

		case 'reasoning_started':
			return { kind: 'agent_thought', status: 'pending', ...thoughtIdentity(event) }

		case 'reasoning_delta':
			return { kind: 'agent_thought_chunk', text: event.text, ...thoughtIdentity(event) }

		case 'reasoning_completed':
			// Readable text arrived as deltas. Never copy signed or opaque replay material.
			return { kind: 'agent_thought', status: 'completed', ...thoughtIdentity(event) }

		case 'tool_executing': {
			// A tool that does not exist has nothing but its arguments to say what was asked.
			const input = toolInputForDisplay(event.toolName, event.input, {
				unknownTool: presenter.holds?.(event.toolName) === false,
			})
			const written = writtenContent(event.toolName, event.input)
			return {
				kind: 'tool_call',
				toolCallId: event.toolUseId,
				title: event.toolName,
				status: 'pending',
				// The label is made from the same copy, so what the arguments hide it does not show.
				view: presenter.presentCall(event.toolName, input ?? event.input),
				...(input ? { input } : {}),
				...(written === undefined ? {} : { written }),
			}
		}

		case 'tool_progress':
			// A command that printed nothing has no line to say when its process ends.
			if (event.ended && !event.message && !event.output) return null
			return {
				kind: 'tool_call',
				toolCallId: event.toolUseId,
				title: event.toolName,
				status: 'pending',
				view: { kind: 'generic', label: event.toolName },
				...childFields(event),
				progress: {
					message: event.message,
					...(event.output ? { output: limitOutputWindow(event.output) } : {}),
					...(event.fraction === undefined ? {} : { fraction: event.fraction }),
				},
			}

		case 'tool_completed': {
			let facts = event.facts
			if (
				facts?.kind === 'delegate' ||
				facts?.kind === 'thread' ||
				facts?.kind === 'thread_suggestions' ||
				facts?.kind === 'async_questions' ||
				facts?.kind === 'task_suggestion' ||
				facts?.kind === 'task_withdrawn' ||
				facts?.kind === 'task_change' ||
				facts?.kind === 'search_sources'
			)
				facts = admitToolFacts(facts)
			else if (facts?.kind === 'search' || facts?.kind === 'list') {
				const { sample, ...search } = facts
				const admitted = admitSearchSample(sample)
				facts = admitted ? { ...search, sample: admitted } : search
			}
			const attachments = toolShowsImages(event.toolName)
				? admitToolImageReferences(event.attachments)
				: undefined
			let output = typeof event.result === 'string' ? event.result : String(event.result ?? '')
			// A connected server's answer is framed for the model; a person reads the answer.
			if (isConnectorToolName(event.toolName))
				output = unframedResult(output, event.isError === true)
			const update = {
				kind: 'tool_call',
				toolCallId: event.toolUseId,
				title: event.toolName,
				// The runtime already presented the result with its real input and
				// data. Older producers may only carry text; keep that fallback.
				status: event.isError === true ? 'failed' : 'completed',
				...(event.skipped ? { skipped: true as const } : {}),
				...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
				...(facts?.kind === 'delegate' ? childFields(facts) : {}),
				...(facts === undefined ? {} : { facts }),
				...(attachments ? { attachments } : {}),
				// A skipped call has no result of its own to present: the tool's words for a success
				// would claim it ran.
				view: event.skipped
					? { kind: 'generic', label: `Skipped ${event.toolName}` }
					: forPerson(
							event.toolName,
							event.presentation ??
								presenter.presentResult(event.toolName, undefined, {
									success: event.isError !== true,
									output,
								}),
							output,
							event.isError === true,
						),
			} satisfies AcpSessionUpdate
			if (
				(facts?.kind === 'search' || facts?.kind === 'list') &&
				facts.sample &&
				Buffer.byteLength(JSON.stringify(update)) >= MAX_SEARCH_UPDATE_BYTES
			) {
				// Search details already carry the useful preview. A large terminal result
				// would otherwise send the entire list again beside it.
				return {
					...update,
					facts: {
						...facts,
						pattern: clipSearchLabel(facts.pattern),
						...(facts.path === undefined ? {} : { path: clipSearchLabel(facts.path) }),
					},
					view: {
						kind: 'generic',
						label: event.toolName,
						presentation: 'activity',
					},
				}
			}
			return update
		}

		case 'hosted_tool': {
			// This is provider-executed activity, not a local tool request. Reuse
			// the peer's existing display-only tool row without exposing a raw
			// provider item or asking the host to execute or approve anything.
			const page = Boolean(event.tool.url && !event.tool.query)
			const title = page ? 'Web fetch' : 'Web search'
			const target = (page ? event.tool.url : event.tool.query)?.replace(/\s+/g, ' ').trim()
			// A running search already says what it is looking for.
			const label =
				event.tool.status === 'running' && !target
					? ''
					: `${title}${target ? `: ${target.slice(0, 200)}` : ''}${
							event.tool.status === 'failed'
								? ' failed'
								: !page &&
										Number.isSafeInteger(event.tool.results) &&
										(event.tool.results ?? -1) >= 0
									? ` · ${event.tool.results} ${event.tool.results === 1 ? 'source' : 'sources'}`
									: ''
						}`
			const sources =
				event.tool.status === 'completed' ? admitSearchSources(event.tool.sources) : undefined
			return {
				kind: 'tool_call',
				toolCallId: `provider-hosted-web-search:${event.iteration}:${event.tool.id}`,
				title,
				...(sources ? { sources } : {}),
				status:
					event.tool.status === 'running'
						? 'pending'
						: event.tool.status === 'completed'
							? 'completed'
							: 'failed',
				view: { kind: 'generic', label, presentation: 'activity' },
			}
		}

		case 'tool_auto_review':
			return {
				kind: 'auto_review',
				toolCallId: event.toolUseId,
				...(event.subject === undefined ? {} : { subject: event.subject }),
				status: event.status === 'started' ? 'started' : 'finished',
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
			}

		case 'provider_retry':
			return {
				kind: 'provider_retry',
				attempt: event.attempt,
				maxRetries: event.maxRetries,
				delayMs: event.delayMs,
				...(event.status === undefined ? {} : { status: event.status }),
				serverDirected: event.serverDirected,
				// A step's own retry counts its iteration from 1; 0 is a host
				// resuming the turn after it paused.
				...(event.iteration === 0 ? { resumed: true as const } : {}),
				...(event.waiting ? { waiting: event.waiting } : {}),
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
			}

		// A reply's own end only: a delegated agent's hooks are not this reply's.
		case 'plugin_hook_executing':
		case 'plugin_hook_completed':
			return event.hookEvent === 'turn_end' && !event.lineage
				? {
						kind: 'stop_hook',
						running: event.type === 'plugin_hook_executing',
						...(event.turnId === undefined ? {} : { turnId: event.turnId }),
					}
				: null

		case 'capability_warning':
			// Only the one a person must read: their own pictures left out of a request.
			return event.contentSource === 'media-budget'
				? {
						kind: 'media_omitted',
						text: event.message,
						...(event.turnId === undefined ? {} : { turnId: event.turnId }),
					}
				: null

		case 'turn_completed':
			return {
				kind: 'turn_ended',
				stopReason: toAcpStopReason(event.stopReason),
				...(event.panelReport && event.turnId && event.stopReason === 'end_turn'
					? {
							panelReport: event.panelReport,
							...(event.panelReport === 'app' &&
							event.panelAppFrontmost === true &&
							typeof event.turnId === 'string' &&
							event.turnId.trim().length > 0 &&
							typeof event.result === 'string' &&
							event.result.trim().length > 0 &&
							(!('error' in event) || event.error === undefined) &&
							event.panelEffect === undefined &&
							event.panelDraftInserted === undefined &&
							event.panelToggleOff === undefined
								? foregroundReceipt(event.panelAppName)
								: {}),
							...(event.panelReport === 'window' &&
							event.panelAppFrontmost === undefined &&
							event.panelDraftInserted === undefined &&
							(event.panelEffect === 'selected' || event.panelEffect === 'opened')
								? { panelEffect: event.panelEffect }
								: {}),
							...(event.panelReport === 'window' &&
							event.panelAppFrontmost === undefined &&
							event.panelEffect === undefined &&
							event.panelDraftInserted === undefined &&
							event.panelToggleOff === true
								? { panelToggleOff: true as const }
								: {}),
							...(event.panelReport === 'window' &&
							event.panelAppFrontmost === undefined &&
							event.panelEffect === undefined &&
							event.panelToggleOff === undefined &&
							event.panelDraftInserted === true &&
							typeof event.turnId === 'string' &&
							event.turnId.trim() &&
							typeof event.result === 'string' &&
							event.result.trim() &&
							(!('error' in event) || event.error === undefined)
								? { panelDraftInserted: true as const }
								: {}),
						}
					: {}),
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
				...(event.settlement?.resultMessageId === undefined
					? {}
					: { messageId: event.settlement.resultMessageId }),
				...(event.stopReason === undefined ? {} : { reason: event.stopReason }),
				...(event.result === undefined ? {} : { result: event.result }),
			}

		case 'turn_paused': {
			const failure = toAcpTurnFailure(event)
			return {
				kind: 'turn_ended',
				stopReason: 'cancelled',
				reason: 'paused',
				...(failure ? { failure } : {}),
				// A checkpointed provider fault is still a failure the operator
				// needs to see. Ordinary review/handoff pauses remain non-errors.
				...(event.failure || event.providerError
					? { error: event.failure?.message || event.reason }
					: {}),
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
			}
		}

		case 'turn_failed': {
			const failure = toAcpTurnFailure(event)
			return {
				kind: 'turn_ended',
				stopReason: 'error',
				reason: 'error',
				error: event.error,
				...(failure ? { failure } : {}),
				...(event.turnId === undefined ? {} : { turnId: event.turnId }),
			}
		}

		default:
			// Everything else: iteration boundaries, token accounting, plan and
			// activity events, compaction. Real events with no word in this
			// protocol, and forwarding them as a generic blob would put text on a
			// client's screen that nothing there knows how to lay out.
			return null
	}
}

/** A wait longer than this is a wrong number, not a reset time. */
const LONGEST_RETRY_AFTER_MS = 32 * 24 * 60 * 60_000

/**
 * The provider cause of a failed or paused turn, from a live event or a saved record. `undefined`
 * when no provider was involved, so a client never words a local failure as the provider's.
 */
export function toAcpTurnFailure(source: {
	readonly failure?: PlatformError
	/** The driver's classification; a saved record holds the same fields, unchecked. */
	readonly providerError?:
		| ProviderErrorInfo
		| {
				readonly kind: string
				readonly providerId: string
				readonly [field: string]: unknown
		  }
}): AcpTurnFailure | undefined {
	const provider = source.providerError
	const details =
		source.failure?.code === 'provider_error' ? (source.failure.details ?? {}) : undefined
	if (!provider && !details) return undefined
	const code = typeof details?.providerCode === 'string' ? details.providerCode : undefined
	const providerId = provider?.providerId ?? details?.providerId
	const status = provider?.status ?? details?.status
	const retryAfterMs = provider?.retryAfterMs ?? details?.retryAfterMs
	return {
		...(code ? { code: code as ProviderErrorCode } : {}),
		...(provider ? { kind: provider.kind as ProviderErrorKind } : {}),
		...(typeof providerId === 'string' ? { providerId } : {}),
		...(typeof status === 'number' ? { status } : {}),
		// The service was reached and had begun to answer: what broke is the line, part way.
		...(provider?.kind === 'network' && (provider.textShown || provider.replayRisk === 'shown_text')
			? { cutOff: true as const }
			: {}),
		retryable: source.failure?.retryable === true,
		...(typeof retryAfterMs === 'number' &&
		retryAfterMs > 0 &&
		retryAfterMs <= LONGEST_RETRY_AFTER_MS
			? { retryAfterMs }
			: {}),
	}
}

function childFields(value: { childSessionId?: string; childStatus?: string }) {
	const facts = admitToolFacts({
		kind: 'delegate',
		childSessionId: value.childSessionId,
		childStatus: value.childStatus,
	})
	return facts?.kind === 'delegate'
		? {
				...(facts.childSessionId ? { childSessionId: facts.childSessionId } : {}),
				...(facts.childStatus ? { childStatus: facts.childStatus } : {}),
			}
		: {}
}
