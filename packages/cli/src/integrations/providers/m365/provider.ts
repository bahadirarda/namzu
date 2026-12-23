/**
 * Microsoft 365 Copilot as a provider, over the person's own sign-in.
 *
 * Namzu speaks to the chat service the way Microsoft's own web client does (see `protocol.ts` and
 * `identity.ts` for whose identity that is). The service has no tool calls, so tools are emulated
 * (`tools.ts`), and it keeps the conversation itself, so only new messages are sent
 * (`conversation.ts`). Everything the service refuses is turned into one plain sentence and is not
 * retried (`chat-errors.ts`): a retry can spend a counted message from a small allowance.
 */

import { ProviderRequestError, isProviderRequestError } from '@namzu/sdk'
import type {
	ChatCompletionParams,
	LLMProvider,
	LLMToolSchema,
	ModelInfo,
	ProviderCapabilities,
	ProviderLimits,
	StreamChunk,
} from '@namzu/sdk'

import { randomUUID } from 'node:crypto'
import { leanTools } from '../m365-proxy.js'
import {
	type ChatEffect,
	DAILY_TEXT,
	GONE_TEXT,
	LULL_TEXT,
	M365_PROVIDER_ID,
	NOT_SIGNED_IN_TEXT,
	THROTTLED_TEXT,
	type TurnEnd,
	classifyTurn,
	lullError,
	modelFamily,
	networkError,
} from './chat-errors.js'
import {
	type Plan,
	chunkText,
	commitTurn,
	markLean,
	markRollover,
	planTurn,
	pushNote,
	renderMessage,
	takeNotes,
} from './conversation.js'
import type { StoredM365Credential } from './credential.js'
import { type HubOptions, type HubSocketFactory, runHubTurn } from './hub.js'
import { m365HubOrigin } from './identity.js'
import {
	type M365Model,
	M365_DEFAULT_MODEL,
	M365_MODELS,
	findM365Model,
	m365ModelTags,
} from './models.js'
import { M365SignInError, decodeJwtClaims } from './oauth.js'
import type { Clientside, HubTurn } from './protocol.js'
import { ensureFreshM365Credential } from './refresh.js'
import { buildToolsBlock, looksLikeGiveUp, parseFencedReply } from './tools.js'

/** Planned around, not measured: one reply is cut near 11-12 thousand characters. */
export const M365_NATIVE_CONTEXT_TOKENS = 200_000
export const M365_NATIVE_MAX_OUTPUT_TOKENS = 3_000
/** A reply this long was probably cut by the service. */
export const M365_REPLY_CUT_CHARS = 10_500
/** Tools offered at once on a normal conversation, and on one started after an empty reply. */
export const M365_NATIVE_TOOL_LIMIT = 6
export const M365_LEAN_RETRY_TOOL_LIMIT = 4
const SYSTEM_LIMIT = 12_000
const FIVE_MINUTES = 5 * 60_000

export const M365_CONTINUE_REQUEST =
	'Continue exactly where you stopped. Do not repeat what you already wrote.'
const NUDGE_FIRST =
	'Your blocks really run on this machine. Please send one block for the first step.'
const NUDGE_LATER =
	'Your earlier blocks really ran on this machine and their results are above. Please continue with one block for the next step.'
const WAIT_TEXT =
	'Microsoft ended several replies without an answer. Wait a few minutes before trying again. Namzu will not send anything until then.'

export interface M365ProviderOptions {
	readonly home?: string
	/** A loopback address standing in for the service (tests). Anything else throws. */
	readonly hubOrigin?: string
	readonly socketFactory?: HubSocketFactory
	readonly fetch?: typeof fetch
	readonly now?: () => number
	readonly idleMs?: number
	readonly client?: Clientside
	/** Offer at most six tools. Default true. */
	readonly leanTools?: boolean
	/** One soft follow-up when a reply gives up on the tools. Default true. */
	readonly nudge?: boolean
	/** Replaces reading and renewing the stored sign-in (tests). */
	readonly credential?: () => Promise<StoredM365Credential>
}

/** What the driver remembers about an account for the life of the process. */
interface Ledger {
	accountLullUntil: number
	accountLullText: string
	accountLullCode: string
	readonly modelLullUntil: Map<string, number>
	readonly refusedFamilies: Map<string, ProviderRequestError>
	readonly hidden: Set<string>
	disengagedStreak: number
	lastTurns?: { used: number; max: number }
	dailyRemaining?: { value: number; at: number }
}

const ledgers = new Map<string, Ledger>()

function ledgerFor(account: string): Ledger {
	let found = ledgers.get(account)
	if (!found) {
		found = {
			accountLullUntil: 0,
			accountLullText: '',
			accountLullCode: '',
			modelLullUntil: new Map(),
			refusedFamilies: new Map(),
			hidden: new Set(),
			disengagedStreak: 0,
		}
		ledgers.set(account, found)
	}
	return found
}

/** Tests only. */
export function resetM365LedgerForTest(): void {
	ledgers.clear()
	currentAccount = undefined
}

function leanSystem(system: string): string {
	if (system === '') return ''
	const cut =
		system.length > SYSTEM_LIMIT ? `${system.slice(0, SYSTEM_LIMIT)}\n[shortened]` : system
	return `${cut}\n\nWork in the project folder, make the smallest change that does the job, and say plainly what you did.`
}

function firstSentence(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim()
	const end = flat.search(/[.!?](\s|$)/)
	return end === -1 ? flat.slice(0, 160) : flat.slice(0, Math.min(end + 1, 200))
}

function shortened(tools: readonly LLMToolSchema[]): LLMToolSchema[] {
	return tools.map((tool) => ({
		...tool,
		function: { ...tool.function, description: firstSentence(tool.function.description) },
	}))
}

export class M365Provider implements LLMProvider {
	readonly id = M365_PROVIDER_ID
	readonly name = 'Microsoft 365 Copilot'
	readonly capabilities: ProviderCapabilities = {
		supportsTools: true,
		supportsStreaming: true,
		supportsFunctionCalling: true,
		// Every message takes from the account's allowance, answered or not.
		requestsAreCounted: true,
		supportsVision: false,
		maxOutputTokens: M365_NATIVE_MAX_OUTPUT_TOKENS,
		reportsRequestCost: false,
	}
	constructor(private readonly options: M365ProviderOptions = {}) {}

	private now(): number {
		return (this.options.now ?? Date.now)()
	}

	supportsImageInputFor(): boolean {
		return false
	}

	private async credential(signal?: AbortSignal): Promise<StoredM365Credential> {
		try {
			if (this.options.credential) return await this.options.credential()
			return await ensureFreshM365Credential({
				...(this.options.home ? { home: this.options.home } : {}),
				...(this.options.fetch ? { fetch: this.options.fetch } : {}),
				...(signal ? { signal } : {}),
				...(this.options.now ? { now: this.options.now } : {}),
			})
		} catch (error) {
			if (error instanceof M365SignInError && error.kind !== 'transient')
				throw new ProviderRequestError({
					kind: 'auth',
					providerId: M365_PROVIDER_ID,
					providerCode: 'm365_sign_in',
					status: 401,
					detail: error.message || NOT_SIGNED_IN_TEXT,
					shouldRetry: false,
				})
			throw new ProviderRequestError({
				kind: 'network',
				providerId: M365_PROVIDER_ID,
				providerCode: 'm365_renew',
				detail: 'Namzu could not renew your Microsoft sign-in just now. Check your connection.',
				shouldRetry: true,
			})
		}
	}

	async listModels(): Promise<ModelInfo[]> {
		const hidden = currentAccount ? ledgerFor(currentAccount).hidden : new Set<string>()
		return M365_MODELS.filter((model) => !hidden.has(model.id)).map((model) => ({
			id: model.id,
			name:
				[model.name, ...m365ModelTags(model)].length > 1
					? `${model.name} (${m365ModelTags(model).join(', ')})`
					: model.name,
			contextWindow: M365_NATIVE_CONTEXT_TOKENS,
			maxOutputTokens: M365_NATIVE_MAX_OUTPUT_TOKENS,
			inputModalities: ['text'],
			supportsToolUse: model.tools === 'emulated',
			supportsStreaming: true,
		}))
	}

	/** What the last turns reported. No network call; nothing before the first turn. */
	async readLimits(): Promise<ProviderLimits | undefined> {
		if (!currentAccount) return undefined
		const ledger = ledgerFor(currentAccount)
		if (!ledger.lastTurns && !ledger.dailyRemaining) return undefined
		const now = this.now()
		return {
			asOf: now,
			...(ledger.lastTurns
				? {
						windows: [
							{
								label: 'Conversation messages',
								usedFraction: Math.min(1, ledger.lastTurns.used / ledger.lastTurns.max),
							},
						],
					}
				: {}),
			...(ledger.dailyRemaining
				? {
						credit: {
							currency: 'turns',
							remaining: ledger.dailyRemaining.value,
						},
					}
				: {}),
		}
	}

	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		const now = this.now()
		const model: M365Model =
			findM365Model(params.model) ?? (findM365Model(M365_DEFAULT_MODEL) as M365Model)
		const credential = await this.credential(params.signal)
		const claims = decodeJwtClaims(credential.accessToken)
		const oid = typeof claims?.oid === 'string' ? claims.oid : ''
		const tid = typeof claims?.tid === 'string' ? claims.tid : credential.tenantId
		const account = `${oid}@${tid}`
		currentAccount = account
		const ledger = ledgerFor(account)
		this.refuseLocally(ledger, model, now)

		const offered = this.toolsFor(params.tools, model, false)
		const plan = planTurn(params.messages, account, now)
		const tools =
			plan.lean && params.tools && model.tools === 'emulated'
				? this.toolsFor(params.tools, model, true)
				: offered
		const live = tools.length === 0

		const hubOptions: HubOptions = {
			origin: m365HubOrigin(this.options.hubOrigin),
			...(this.options.socketFactory ? { socketFactory: this.options.socketFactory } : {}),
			...(this.options.idleMs ? { idleMs: this.options.idleMs } : {}),
			...(this.options.client ? { client: this.options.client } : {}),
			...(params.onStreamActivity ? { onFrame: params.onStreamActivity } : {}),
		}
		const turnBase = {
			oid,
			tid,
			token: credential.accessToken,
			conversationId: plan.state.conversationId,
			sessionId: plan.state.sessionId,
			model,
		}

		let counted = 0
		let first = plan.isStartOfSession
		// The thought block being written, and whether it is still open.
		let thought = 0
		let thinking = false
		const emit = (text: string, reasoning: boolean): StreamChunk => ({
			id: `m365-${randomUUID()}`,
			delta: reasoning
				? { reasoning: { index: thought, type: 'thinking', text } }
				: { content: text },
		})

		/** One counted turn. Streams answer text live when asked, and returns the finished turn. */
		const runOne = async function* (
			prompt: string,
			streamLive: boolean,
		): AsyncGenerator<StreamChunk, TurnEnd> {
			const turn: HubTurn = {
				...turnBase,
				requestId: randomUUID(),
				prompt,
				isStartOfSession: first,
			}
			first = false
			counted += 1
			let end: TurnEnd | undefined
			try {
				for await (const event of runHubTurn(turn, hubOptions, params.signal)) {
					if (event.type === 'reasoning') {
						thinking = true
						yield emit(event.text, true)
					} else if (event.type === 'delta' && streamLive) yield emit(event.text, false)
					else if (event.type === 'delta' && thinking) {
						// The answer is being written and held back: the thought is over,
						// and whatever is thought after it is a block of its own.
						thinking = false
						yield {
							id: `m365-${randomUUID()}`,
							delta: { reasoning: { index: thought, type: 'thinking', done: true } },
						}
						thought++
					} else if (event.type === 'end') end = event.end
				}
			} catch (error) {
				// An earlier message of this reply is already out. That this one never
				// left does not let the whole reply be asked for again.
				if (counted > 1 && isProviderRequestError(error) && error.kind === 'network')
					throw networkError(false)
				throw error
			}
			if (!end) throw networkError(false)
			return end
		}

		const pieces = chunkText(this.composePrompt(plan, params, tools, model))
		for (let i = 0; i < pieces.length - 1; i++) {
			const primer = `Part ${i + 1} of ${pieces.length} of the material for this conversation. Reply with the single word ok.\n\n${pieces[i]}`
			const end = yield* runOne(primer, false)
			this.settle(end, model, plan, ledger, now)
		}
		const prompt = pieces.at(-1) as string
		let end = yield* runOne(prompt, live)
		this.settle(end, model, plan, ledger, now)
		let text = end.reading.text

		let parsed = tools.length > 0 ? parseFencedReply(text, tools) : undefined
		const nudge = this.options.nudge !== false
		if (
			parsed &&
			!parsed.call &&
			!parsed.truncated &&
			nudge &&
			looksLikeGiveUp(text) &&
			end.reading.text.trim() !== ''
		) {
			end = yield* runOne(
				plan.nonSystem.some((m) => m.role === 'tool') ? NUDGE_LATER : NUDGE_FIRST,
				false,
			)
			this.settle(end, model, plan, ledger, now)
			text = end.reading.text
			parsed = parseFencedReply(text, tools)
		}

		let cut = text.length >= M365_REPLY_CUT_CHARS && !parsed?.call
		if (cut && !parsed?.truncated) {
			const more = yield* runOne(M365_CONTINUE_REQUEST, live)
			this.settle(more, model, plan, ledger, now)
			text += more.reading.text
			cut = more.reading.text.length >= M365_REPLY_CUT_CHARS
			if (tools.length > 0) parsed = parseFencedReply(text, tools)
			end = { ...more, reading: { ...more.reading, text } }
		}

		const serverCount = end.userMessages
		if (serverCount !== undefined || end.reading.throttling) {
			ledger.lastTurns = {
				used: serverCount ?? end.reading.throttling?.used ?? plan.state.turns + counted,
				max: end.reading.throttling?.max ?? 600,
			}
		}
		if (end.dailyTurnsRemaining !== undefined)
			ledger.dailyRemaining = { value: end.dailyTurnsRemaining, at: now }
		ledger.disengagedStreak = 0
		commitTurn(plan, serverCount, counted - 1)

		const usage = estimateUsage(prompt, text)
		if (parsed?.call) {
			if (parsed.dropped > 0 || parsed.inventedResult)
				pushNote(plan.key, 'Only the first block you wrote was run; the others were not.')
			const id = `m365_${++callSequence}`
			yield {
				id: `m365-${id}`,
				delta: {
					toolCalls: [
						{
							index: 0,
							id,
							type: 'function',
							function: {
								name: parsed.call.name,
								arguments: JSON.stringify(parsed.call.args),
							},
						},
					],
				},
			}
			yield { id: `m365-${id}-end`, delta: { toolCallEnd: { index: 0, id } } }
			yield { id: `m365-${id}-stop`, delta: {}, finishReason: 'tool_calls', usage }
			return
		}
		if (!live) {
			const shown = parsed?.text ?? text
			if (shown !== '') yield { id: `m365-${randomUUID()}`, delta: { content: shown } }
		}
		yield {
			id: `m365-${randomUUID()}`,
			delta: {},
			finishReason: cut ? 'length' : 'stop',
			usage,
		}
	}

	/** Refuse without opening a socket while a lull or a remembered refusal applies. */
	private refuseLocally(ledger: Ledger, model: M365Model, now: number): void {
		if (ledger.accountLullUntil > now)
			throw lullError(ledger.accountLullCode, ledger.accountLullText || LULL_TEXT)
		const modelUntil = ledger.modelLullUntil.get(model.id)
		if (modelUntil !== undefined && modelUntil > now)
			throw lullError(
				'm365_model_limit',
				'The allowance for this model is used up for now. Pick another model.',
			)
		const refused = ledger.refusedFamilies.get(modelFamily(model))
		if (refused) throw refused
		if (ledger.hidden.has(model.id))
			throw new ProviderRequestError({
				kind: 'bad_request',
				providerId: M365_PROVIDER_ID,
				providerCode: 'm365_model_gone',
				status: 400,
				detail: GONE_TEXT,
				shouldRetry: false,
			})
	}

	private toolsFor(
		offered: readonly LLMToolSchema[] | undefined,
		model: M365Model,
		lean: boolean,
	): LLMToolSchema[] {
		if (!offered || offered.length === 0 || model.tools !== 'emulated') return []
		const cap = lean
			? M365_LEAN_RETRY_TOOL_LIMIT
			: this.options.leanTools === false
				? offered.length
				: M365_NATIVE_TOOL_LIMIT
		return shortened(leanTools(offered, cap))
	}

	private composePrompt(
		plan: Plan,
		params: ChatCompletionParams,
		tools: readonly LLMToolSchema[],
		model: M365Model,
	): string {
		const all = params.messages
		const render = (messages: readonly (typeof all)[number][]) =>
			messages.map((message) => renderMessage(message, { tools, all })).filter((t) => t !== '')
		let lastAssistant = -1
		plan.send.forEach((message, index) => {
			if (message.role === 'assistant') lastAssistant = index
		})
		const history = plan.send.slice(0, lastAssistant + 1)
		const latest = plan.send.slice(lastAssistant + 1)
		const sections: string[] = []
		if (plan.system) sections.push(leanSystem(plan.system))
		if (history.length > 0)
			sections.push(
				`The conversation so far:\n\n${history
					.map((message) =>
						message.role === 'user'
							? `User: ${renderMessage(message, { tools, all })}`
							: renderMessage(message, { tools, all }),
					)
					.join('\n\n')}`,
			)
		if (tools.length > 0) {
			sections.push(
				buildToolsBlock(tools, {
					framing: model.framing,
					firstTurn: plan.isStartOfSession && !plan.send.some((m) => m.role === 'tool'),
					...(model.sandbox ? { sandbox: model.sandbox } : {}),
				}),
			)
		}
		const notes = takeNotes(plan.key)
		if (notes.length > 0) sections.push(notes.join('\n'))
		sections.push(...render(latest))
		return sections.join('\n\n')
	}

	/** Read a finished turn. Throws the failure it amounts to, after remembering what it means. */
	private settle(end: TurnEnd, model: M365Model, plan: Plan, ledger: Ledger, now: number): void {
		const failed = classifyTurn(end, model, now)
		if (!failed) return
		this.remember(failed.effect, model, plan, ledger, now, failed.error)
		if (failed.effect.kind === 'lean') {
			ledger.disengagedStreak += 1
			if (ledger.disengagedStreak >= 2) {
				ledger.accountLullUntil = now + FIVE_MINUTES
				ledger.accountLullText = WAIT_TEXT
				ledger.accountLullCode = 'm365_disengaged'
				throw new ProviderRequestError({
					kind: 'bad_request',
					providerId: M365_PROVIDER_ID,
					providerCode: 'm365_disengaged',
					status: 422,
					detail: WAIT_TEXT,
					shouldRetry: false,
				})
			}
		}
		throw failed.error
	}

	private remember(
		effect: ChatEffect,
		model: M365Model,
		plan: Plan,
		ledger: Ledger,
		_now: number,
		error: ProviderRequestError,
	): void {
		switch (effect.kind) {
			case 'account-lull':
				ledger.accountLullUntil = effect.untilMs
				ledger.accountLullCode = error.providerCode ?? 'm365_throttled'
				ledger.accountLullText =
					error.detail ?? (error.providerCode === 'm365_daily_limit' ? DAILY_TEXT : THROTTLED_TEXT)
				break
			case 'model-lull':
				ledger.modelLullUntil.set(model.id, effect.untilMs)
				break
			case 'model-refused':
				ledger.refusedFamilies.set(effect.family, error)
				break
			case 'model-hidden':
				ledger.hidden.add(model.id)
				break
			case 'lean':
				markLean(plan.key)
				break
			case 'rollover':
				markRollover(plan.key)
				break
			case 'none':
				break
		}
	}
}

let callSequence = 0

/** The account the last turn ran on: a provider is built again for each turn, the readout is not. */
let currentAccount: string | undefined

function estimateUsage(prompt: string, reply: string) {
	const promptTokens = Math.ceil(prompt.length / 4)
	const completionTokens = Math.ceil(reply.length / 4)
	return {
		promptTokens,
		completionTokens,
		totalTokens: promptTokens + completionTokens,
		cachedTokens: 0,
		cacheWriteTokens: 0,
	}
}
