import type { SubscriptionCompleteRequest, SubscriptionCompleteResult } from '@namzu/decision'
import { exchangeDataChannel } from './realtime-peer.js'
import type { SubscriptionCredential } from './subscription.js'

export type ScreenTaskExchange = (
	credential: SubscriptionCredential,
	request: SubscriptionCompleteRequest,
	spend: () => void,
) => Promise<SubscriptionCompleteResult>

const ENDPOINT = 'https://chatgpt.com/realtime/sd'
const MAX_ANSWER_BYTES = 128 * 1024
const NEGOTIATION_MS = 3000

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(): never {
	throw new Error('Unsupported realtime decision response')
}

const MAX_REFUSAL_BYTES = 16 * 1024

/** When a refused session says the allowance comes back, in ms, from its own body or headers. */
async function resetOf(response: Response): Promise<number | undefined> {
	const later = (seconds: unknown) =>
		typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
			? Date.now() + seconds * 1000
			: undefined
	const reader = response.body?.getReader()
	if (reader) {
		try {
			const bytes: Uint8Array[] = []
			let length = 0
			for (;;) {
				const part = await reader.read()
				if (part.done) break
				length += part.value.length
				if (length > MAX_REFUSAL_BYTES) break
				bytes.push(part.value)
			}
			const body: unknown = JSON.parse(Buffer.concat(bytes).toString('utf8'))
			const error = record(body) && record(body.error) ? body.error : body
			if (record(error)) {
				if (typeof error.resets_at === 'number' && error.resets_at > 0)
					return error.resets_at * 1000
				const after = later(error.resets_in_seconds)
				if (after !== undefined) return after
			}
		} catch {
			// A body that is not what was expected leaves the header.
		} finally {
			await reader.cancel().catch(() => {})
		}
	}
	const header = response.headers?.get('retry-after')?.trim()
	if (!header) return undefined
	if (/^\d+$/u.test(header)) return later(Number(header))
	const date = Date.parse(header)
	return Number.isNaN(date) ? undefined : date
}

/** How a service that takes no history in its session request says so. */
const UNSUPPORTED_HISTORY: ReadonlySet<unknown> = new Set([
	'Unsupported field in session.history.',
	'Unsupported field in session.state_snapshot.',
])

async function refusesHistory(response: Response): Promise<boolean> {
	const reader = response.body?.getReader()
	if (!reader) return false
	try {
		const bytes: Uint8Array[] = []
		let length = 0
		for (;;) {
			const part = await reader.read()
			if (part.done) break
			length += part.value.length
			if (length > MAX_REFUSAL_BYTES) return false
			bytes.push(part.value)
		}
		const body: unknown = JSON.parse(Buffer.concat(bytes).toString('utf8'))
		const error = record(body) && record(body.error) ? body.error : body
		return (
			record(error) && error.code === 'invalid_session' && UNSUPPORTED_HISTORY.has(error.message)
		)
	} catch {
		return false
	} finally {
		await reader.cancel().catch(() => {})
	}
}

async function readAnswer(response: Response) {
	if (response.status !== 201 || !response.body) {
		const spent = response.status === 402 || response.status === 429
		const resetsAt = spent ? await resetOf(response) : undefined
		const unsupported = !spent && response.status === 400 && (await refusesHistory(response))
		if (!spent && !response.bodyUsed) await response.body?.cancel().catch(() => {})
		throw Object.assign(new Error('Realtime screen session unavailable'), {
			status: response.status,
			...(resetsAt === undefined ? {} : { resetsAt }),
			...(unsupported ? { unsupportedHistory: true as const } : {}),
		})
	}
	const reader = response.body.getReader()
	const bytes: Uint8Array[] = []
	let length = 0
	try {
		for (;;) {
			const part = await reader.read()
			if (part.done) break
			length += part.value.length
			if (length > MAX_ANSWER_BYTES) invalid()
			bytes.push(part.value)
		}
	} finally {
		await reader.cancel().catch(() => {})
	}
	const body: unknown = JSON.parse(Buffer.concat(bytes).toString('utf8'))
	if (!record(body) || !record(body.session) || !record(body.transport)) invalid()
	const { id } = body.session
	const { type, sdp } = body.transport
	if (
		typeof id !== 'string' ||
		!id.trim() ||
		id.length > 256 ||
		type !== 'webrtc' ||
		typeof sdp !== 'string' ||
		!sdp.trim() ||
		sdp.length > MAX_ANSWER_BYTES
	)
		invalid()
	return { id, sdp }
}

/** A text reply is a classification supplied by a general model. It has no measured probability.
 * Never deliver service commands to the computer or accept any other part of their payload. */
function classification(text: string): string {
	const body: unknown = JSON.parse(text)
	if (!record(body) || !record(body.answers) || !record(body.answers.q1)) invalid()
	const { answer, confidence } = body.answers.q1
	if (answer !== 'yes' && answer !== 'no') invalid()
	if (confidence !== 'low' && confidence !== 'medium' && confidence !== 'high') invalid()
	return JSON.stringify({ answers: { q1: { answer, confidence } } })
}

/** The reasoning levels a screen session takes, lowest first. */
export const SCREEN_REASONING_EFFORTS = [
	'none',
	'xlow',
	'low',
	'medium',
	'high',
	'xhigh',
	'2xhigh',
	'3xhigh',
	'max',
] as const
export type ScreenReasoningEffort = (typeof SCREEN_REASONING_EFFORTS)[number]

/** The system shortcuts that are listed. `spotlight` is taken as well, without being listed. */
const SCREEN_HOTKEYS = ['space_left', 'space_right'] as const
type ScreenHotkey = (typeof SCREEN_HOTKEYS)[number]

export interface ScreenSessionOptions {
	readonly inspect?: true
	/** Sent when set; absent leaves the level to the service. */
	readonly reasoningEffort?: ScreenReasoningEffort
	/** Keys beyond letters and the usual named keys that this client can press, such as f5. */
	readonly keys?: readonly string[]
	/** System shortcuts this client can press by name. */
	readonly hotkeys?: readonly ScreenHotkey[]
	/** Commands beyond the standard set that this client runs. Only `hangup` exists here. */
	readonly extensions?: readonly 'hangup'[]
	/** What this client declares it can do with drawings beyond the standard shapes: freehand ink,
	 * where the app draws it, and clearing. It opens no canvas. */
	readonly drawing?: readonly ('ink' | 'annotations.clear')[]
	/** What this client shows while a command still streams: a label's words as they arrive. */
	readonly previews?: readonly 'label_text'[]
	/** What this computer keeps of the service's memory of the work, for it to go on from. */
	readonly memory?: {
		readonly history: Readonly<Record<string, unknown>>
		readonly state_snapshot: Readonly<Record<string, unknown>>
	}
}

/** Signaling only. The local peer owns all media and the credential stays here. */
export async function signalScreenSession(
	credential: SubscriptionCredential,
	sdp: string,
	signal: AbortSignal,
	context: string,
	brief?: string,
	options?: ScreenSessionOptions,
) {
	signal.throwIfAborted()
	if (credential.baseURL || !sdp.trim() || sdp.length > MAX_ANSWER_BYTES) invalid()
	const effort = options?.reasoningEffort
	if (effort !== undefined && !SCREEN_REASONING_EFFORTS.includes(effort)) invalid()
	const keys = options?.keys ?? []
	if (keys.length > 64 || !keys.every((key) => /^[a-z0-9_]{1,16}$/u.test(key))) invalid()
	const hotkeys = [...new Set(options?.hotkeys ?? [])]
	if (!hotkeys.every((name) => SCREEN_HOTKEYS.includes(name))) invalid()
	const extensions = [...new Set(options?.extensions ?? [])]
	if (!extensions.every((name) => name === 'hangup')) invalid()
	const drawing = [...new Set(options?.drawing ?? [])]
	if (!drawing.every((name) => name === 'ink' || name === 'annotations.clear')) invalid()
	const previews = [...new Set(options?.previews ?? [])]
	if (!previews.every((name) => name === 'label_text')) invalid()
	const session = {
		type: 'skydive',
		// A closer look is answered when the service reports having the sharper picture.
		...(options?.inspect ? { frame_telemetry: true } : {}),
		computer: {
			...(options?.inspect ? { inspect: true } : {}),
			platform:
				process.platform === 'darwin'
					? 'macos'
					: process.platform === 'win32'
						? 'windows'
						: 'linux',
			...(effort ? { reasoning_effort: effort } : {}),
			keyboard: { keys: [...keys], symbolic_hotkeys: hotkeys },
			drawing: { supported: drawing },
			previews,
			timing: { sleep_mode: 'relative', client_monotonic: true, client_action_freshness: true },
			command_extensions: extensions,
		},
		context,
		...(options?.memory
			? { history: options.memory.history, state_snapshot: options.memory.state_snapshot }
			: {}),
		input:
			brief === undefined
				? []
				: [
						{
							type: 'message',
							role: 'user',
							content: [{ type: 'input_text', text: brief }],
						},
					],
	}

	const response = await fetch(ENDPOINT, {
		method: 'POST',
		redirect: 'error',
		signal,
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${credential.accessToken}`,
			'ChatGPT-Account-ID': credential.accountId,
		},
		body: JSON.stringify({
			session,
			transport: { type: 'webrtc', dcid: 0, sdp },
		}),
	})
	return readAnswer(response)
}

/** This isolated classifier has only synthetic media and never executes commands. */
export const classifyScreenTask: ScreenTaskExchange = async (credential, request, spend) => {
	const timer = new AbortController()
	const deadline = setTimeout(() => timer.abort(), NEGOTIATION_MS)
	const signal = AbortSignal.any([request.signal, timer.signal])
	let expected: string | undefined
	let created = false
	try {
		const text = await exchangeDataChannel({
			signal,
			async signalOffer(sdp) {
				signal.throwIfAborted()
				if (credential.baseURL || !sdp.trim() || sdp.length > MAX_ANSWER_BYTES) invalid()
				spend()
				const answer = await signalScreenSession(
					credential,
					sdp,
					signal,
					`${request.system} This is a classification only. Return the JSON as one text command. No screen or tools are available.`,
					request.user,
				)
				expected = answer.id
				return answer.sdp
			},
			onEvent(event) {
				if (!record(event)) invalid()
				if (event.type === 'session.created') {
					if (!expected || created || !record(event.session) || event.session.id !== expected)
						invalid()
					created = true
					return
				}
				if (!created || event.type === 'error' || event.type === 'session.closed') invalid()
				if (event.type === 'computer.safety.finished' && event.outcome !== 'allowed')
					throw new ScreenTaskDeclined()
				if (event.type !== 'computer.commands') return
				if (!Array.isArray(event.updates)) invalid()
				let answer: string | undefined
				for (const update of event.updates) {
					if (!record(update)) invalid()
					if (update.op === 'begin' || update.op === 'delta') continue
					const command = update.command
					if (
						update.op !== 'ready' ||
						!record(command) ||
						command.type !== 'computer.text' ||
						typeof command.text !== 'string' ||
						answer !== undefined
					)
						invalid()
					answer = classification(command.text)
				}
				return answer
			},
		})
		return { text }
	} finally {
		clearTimeout(deadline)
	}
}

export class ScreenTaskDeclined extends Error {}
