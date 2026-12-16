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
const NEGOTIATION_MS = 2000

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(): never {
	throw new Error('Unsupported realtime decision response')
}

async function readAnswer(response: Response) {
	if (response.status !== 201 || !response.body) {
		await response.body?.cancel().catch(() => {})
		throw Object.assign(new Error('Realtime screen session unavailable'), {
			status: response.status,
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
		type !== 'webrtc' ||
		typeof sdp !== 'string' ||
		!sdp.trim()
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

/** Experimental, data-only session. A successful offer alone does not establish support.
 * The service must return a matching session and a complete answer to the sizing question. */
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
				if (!sdp.trim() || sdp.length > MAX_ANSWER_BYTES) invalid()
				const session = {
					type: 'skydive',
					computer: {
						platform:
							process.platform === 'darwin'
								? 'macos'
								: process.platform === 'win32'
									? 'windows'
									: 'linux',
						keyboard: { keys: [], symbolic_hotkeys: [] },
						drawing: { supported: false },
						previews: false,
						timing: { sleep_mode: 'relative' },
						command_extensions: [],
					},
					context: `${request.system} This is a classification only. Return the JSON as one text command. No screen or tools are available.`,
					input: [
						{
							type: 'message',
							role: 'user',
							content: [{ type: 'input_text', text: request.user }],
						},
					],
				}
				spend()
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
				const answer = await readAnswer(response)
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
						command.type !== 'text' ||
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
