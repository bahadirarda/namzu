/**
 * Password prompts of running commands, on their way to a window and back.
 *
 * The engine asks (`namzu/secret/ask`), a window draws a box that hides what is typed, and the
 * answer goes straight back to the engine that asked. It is held nowhere on the way: not in the
 * conversation, not in saved state, not in a log.
 */

import type { SecretPromptView } from '../shared/protocol.js'

interface Client {
	answer(id: string | number, result: unknown): void
}

interface Waiting {
	readonly client: Client
	readonly frame: string | number
	readonly sessionId: string
	/** What the box says; never the answer. */
	readonly prompt: SecretPromptView
}

const MAX_TEXT = 1_000
/** Longer than any password or token; a larger one is not sent. */
const MAX_ANSWER = 8 * 1024

const text = (value: unknown): string => (typeof value === 'string' ? value.slice(0, MAX_TEXT) : '')

export class SecretPrompts {
	private readonly waiting = new Map<string, Waiting>()

	constructor(
		private readonly said: (
			event:
				| { kind: 'secret-prompt'; sessionId: string; prompt: SecretPromptView }
				| { kind: 'secret-closed'; sessionId: string; requestId: string },
		) => void,
	) {}

	ask(
		client: Client,
		frame: string | number,
		sessionId: string,
		params: Record<string, unknown>,
	): void {
		const requestId = text(params.requestId)
		if (!requestId || this.waiting.has(requestId)) {
			client.answer(frame, {})
			return
		}
		const prompt = {
			requestId,
			prompt: text(params.prompt),
			program: text(params.program),
			command: text(params.command),
		}
		this.waiting.set(requestId, { client, frame, sessionId, prompt })
		this.said({ kind: 'secret-prompt', sessionId, prompt })
	}

	/** The boxes a conversation waits on, for a window that was not there when they were asked. */
	of(sessionId: string): SecretPromptView[] {
		return [...this.waiting.values()]
			.filter((held) => held.sessionId === sessionId)
			.map((held) => held.prompt)
	}

	/** The person's word, or nothing when they declined. */
	answer(sessionId: string, requestId: string, answer: string | null): void {
		const held = this.waiting.get(requestId)
		if (!held || held.sessionId !== sessionId) return
		this.close(requestId)
		held.client.answer(
			held.frame,
			typeof answer === 'string' && answer.length <= MAX_ANSWER ? { answer } : {},
		)
	}

	/** Nobody is left to answer: each waiting program is told so. */
	declineAll(): void {
		for (const [requestId, held] of [...this.waiting]) this.answer(held.sessionId, requestId, null)
	}

	/** The program that asked has gone, or nothing is left to take an answer. */
	close(requestId: string): void {
		const held = this.waiting.get(requestId)
		if (!held) return
		this.waiting.delete(requestId)
		this.said({ kind: 'secret-closed', sessionId: held.sessionId, requestId })
	}

	/** Every prompt of an engine that stopped, or of a conversation that went away. */
	drop(match: (held: { client: Client; sessionId: string }) => boolean): void {
		for (const [requestId, held] of this.waiting) if (match(held)) this.close(requestId)
	}
}
