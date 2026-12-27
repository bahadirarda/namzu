import { createRuntimeContextMessage } from '../../types/message/index.js'
import type { Message, UserMessage } from '../../types/message/index.js'
import type { SessionRecord } from '../../types/session/records.js'

/** How much of a call's input and of its result is repeated to the model. */
const MAX_TOLD_CHARS = 400

/** The `source.key` of the note: once the log holds it, the calls it names are told. */
const UNSAVED_CALLS_KEY = 'unsaved-calls'

interface UnsavedCall {
	readonly name: string
	readonly input: unknown
	result?: string
}

/**
 * The calls of a log that ran before the reply that wrote them was saved, and
 * whose reply never was: the process ended while the reply was still arriving.
 * Fed one record at a time; only a `tool_executing` marked `beforeReply`
 * counts.
 */
export class UnsavedCalls {
	readonly #calls = new Map<string, UnsavedCall>()
	/**
	 * Calls the reply of this request holds once it is saved: one of them may
	 * start after it, and a later reply may use the id again.
	 */
	readonly #saved = new Set<string>()

	apply(record: SessionRecord): void {
		const fields = record as SessionRecord & Record<string, unknown>
		if (record.type === 'tool_executing') {
			if (fields.beforeReply !== true) return
			if (this.#saved.has(String(fields.toolUseId))) return
			this.#calls.set(String(fields.toolUseId), {
				name: String(fields.toolName),
				input: fields.input,
			})
		} else if (record.type === 'tool_completed') {
			const call = this.#calls.get(String(fields.toolUseId))
			if (call) call.result = String(fields.result)
		} else if (record.type === 'iteration_started') {
			this.#saved.clear()
		} else if (record.type === 'message') {
			const content = record.content as Message
			// A reply too large for its record names no calls here: it is the one
			// that was waited for.
			if (content.role === 'assistant' && fields.spill !== undefined) {
				this.#calls.clear()
			} else if (content.role === 'assistant') {
				for (const call of content.toolCalls ?? []) {
					this.#calls.delete(call.id)
					this.#saved.add(call.id)
				}
			} else if (
				content.role === 'user' &&
				content.source?.type === 'runtime-context' &&
				content.source.key === UNSAVED_CALLS_KEY
			) {
				this.#calls.clear()
			}
		}
	}

	/** What the model is told about them, or undefined when there is nothing to tell. */
	note(): UserMessage | undefined {
		if (this.#calls.size === 0) return undefined
		const lines = [...this.#calls.values()].map(
			(call) =>
				`- ${call.name} ${told(JSON.stringify(call.input))}: ${
					call.result === undefined
						? 'no result was recorded, so it may or may not have happened.'
						: told(call.result)
				}`,
		)
		const note = createRuntimeContextMessage(
			[
				'A reply was cut off before it was saved. These calls from it had already been started:',
				...lines,
				'Check what they did before making any of them again.',
			].join('\n'),
			'host-observation',
		)
		return {
			...note,
			source: { type: 'runtime-context', kind: 'host-observation', key: UNSAVED_CALLS_KEY },
		}
	}
}

function told(text: string | undefined): string {
	const value = text ?? ''
	return value.length > MAX_TOLD_CHARS ? `${value.slice(0, MAX_TOLD_CHARS)}...` : value
}
