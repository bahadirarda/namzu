import type { Message } from '@namzu/sdk'

// A follow-up may refer to a reply and the instruction just before it.
// The private bar carries only complete, short exchanges across new requests.
// Never reconstruct a request from an old tool result, a summary or an SDK log.
const MAX_EXCHANGES = 2
const MAX_TEXT = 1000

export class PanelHistory {
	private recent: { question: string; answer: string }[] = []
	private scope?: string

	begin(input: readonly Message[], scope: string) {
		const request = input.at(-1)
		if (request?.role !== 'user' || request.source || request.id !== undefined)
			throw new Error('The control bar needs a new user request.')
		if (scope !== this.scope) {
			this.clear()
			this.scope = scope
		}

		// This turn keeps its original attachments, paste boundaries and timing.
		// SDK message objects acquire log-specific IDs. Always build fresh ones.
		const messages = this.recent.flatMap<Message>(({ question, answer }) => [
			{ role: 'user', content: question },
			{ role: 'assistant', content: answer },
		])
		messages.push(request)
		return {
			messages,
			complete: (answer: string) => {
				if (scope !== this.scope) return
				// Do not turn pasted data into unframed instructions or truncate a
				// constraint. Break the chain rather than pairing unrelated turns.
				if (
					request.pasted?.length ||
					request.attachments?.length ||
					!request.content.trim() ||
					!answer.trim() ||
					request.content.length > MAX_TEXT ||
					answer.length > MAX_TEXT
				) {
					this.clear()
					return
				}
				this.recent.push({ question: request.content, answer })
				if (this.recent.length > MAX_EXCHANGES) this.recent.shift()
			},
		}
	}

	clear() {
		this.recent = []
		this.scope = undefined
	}
}
