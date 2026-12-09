/**
 * SignalR-JSON framing and the assembly of a reply from the chat service's frames.
 *
 * Every frame ends with the record separator byte; one socket message can hold several frames and
 * a frame can be split across messages, so a {@link FrameSplitter} keeps the unfinished tail.
 *
 * A reply can hold several bot messages. They are assembled per message: a snapshot names its
 * message id, a delta belongs to the message the last cursor named. Folding everything into one
 * string would drop the head of every later message.
 */

export const RECORD_SEPARATOR = '\u001e'

/**
 * Text from the service, made safe to print in a terminal row: every control character goes except
 * the line break and the tab (the escape byte, the C1 controls and the bell included), so a
 * reply cannot carry a sequence that moves the cursor, sets the title or rewrites the screen.
 */
export function stripControls(text: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
	return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

/** Splits a stream of socket messages into parsed JSON frames. */
export class FrameSplitter {
	private tail = ''

	push(chunk: string): unknown[] {
		const parts = (this.tail + chunk).split(RECORD_SEPARATOR)
		this.tail = parts.pop() ?? ''
		const frames: unknown[] = []
		for (const part of parts) {
			if (part.trim() === '') continue
			try {
				frames.push(JSON.parse(part))
			} catch {
				// A frame that is not JSON carries nothing the turn can use.
			}
		}
		return frames
	}
}

export function encodeFrame(value: unknown): string {
	return JSON.stringify(value) + RECORD_SEPARATOR
}

/** The message id a cursor path such as `$['abc'].adaptiveCards[0].body[0].text` points into. */
export function cursorMessageId(path: unknown): string | null {
	if (typeof path !== 'string') return null
	const match = /^\$\['([^']+)'\]/.exec(path)
	return match?.[1] ?? null
}

interface BotMessage {
	messageId?: unknown
	author?: unknown
	text?: unknown
	messageType?: unknown
	contentOrigin?: unknown
}

export interface ThrottlingInfo {
	readonly used?: number
	readonly max?: number
}

/** What the turn's frames said once the last one arrived. */
export interface TurnReading {
	/** The answer text, assembled per message. */
	readonly text: string
	readonly disengaged: boolean
	/** The service answered with a canned apology from a model that is registered but not served. */
	readonly botConnection: boolean
	readonly throttling?: ThrottlingInfo
}

/** Collects the answer, the reasoning summary and the control signals of one turn. */
export class TurnComposer {
	private readonly order: string[] = []
	private readonly texts = new Map<string, string>()
	private readonly deltaSeen = new Set<string>()
	private cursor: string | null = null
	private disengagedFlag = false
	private botConnectionFlag = false
	private throttling: ThrottlingInfo | undefined

	/** Answer text appended by this update, when it is a straight continuation. */
	private emitted = ''

	/** Reasoning text carried by this update, for the caller to forward. */
	reasoningDelta = ''

	/** Feed one `update` argument. Returns the new answer suffix, when there is one. */
	update(arg: unknown): string {
		this.reasoningDelta = ''
		if (typeof arg !== 'object' || arg === null) return ''
		const record = arg as Record<string, unknown>
		const throttling = record.throttling
		if (typeof throttling === 'object' && throttling !== null) {
			this.readThrottling(throttling as Record<string, unknown>)
		}
		const cursor = record.cursor
		if (typeof cursor === 'object' && cursor !== null) {
			this.cursor = cursorMessageId((cursor as Record<string, unknown>).j) ?? this.cursor
		}
		if (typeof record.writeAtCursor === 'string') {
			if (this.cursor === null) return ''
			this.deltaSeen.add(this.cursor)
			this.texts.set(
				this.cursor,
				(this.texts.get(this.cursor) ?? '') + stripControls(record.writeAtCursor),
			)
		}
		if (Array.isArray(record.messages)) {
			for (const message of record.messages) this.snapshot(message as BotMessage)
		}
		return this.suffix()
	}

	/** The final item's message list: the state of the turn. */
	finish(messages: unknown): void {
		if (!Array.isArray(messages)) return
		for (const message of messages) this.snapshot(message as BotMessage, true)
	}

	private snapshot(message: BotMessage, final = false): void {
		if (message.author !== 'bot') return
		const id = typeof message.messageId === 'string' ? message.messageId : null
		const text = typeof message.text === 'string' ? stripControls(message.text) : ''
		const type = typeof message.messageType === 'string' ? message.messageType : ''
		if (type !== '') {
			if (type === 'Disengaged') this.disengagedFlag = true
			if (type === 'Progress' && message.contentOrigin === 'ChainOfThoughtSummary' && text !== '')
				this.reasoningDelta += text
			return
		}
		if (message.contentOrigin === 'BotConnection') {
			this.botConnectionFlag = true
			return
		}
		if (id === null) return
		if (!this.texts.has(id)) this.order.push(id)
		const current = this.texts.get(id)
		if (current === undefined || current === '') {
			this.texts.set(id, text)
			return
		}
		// A snapshot only ever extends what deltas wrote. The service strips a bracketed word and
		// its colon from a final snapshot (`row[col]:`), so a shorter or different one is not trusted.
		if (!final && text.startsWith(current)) this.texts.set(id, text)
		else if (final && !this.deltaSeen.has(id)) this.texts.set(id, text)
	}

	private readThrottling(info: Record<string, unknown>): void {
		const used = info.numUserMessagesInConversation
		const max = info.maxNumUserMessagesInConversation
		this.throttling = {
			...(typeof used === 'number' ? { used } : {}),
			...(typeof max === 'number' ? { max } : {}),
		}
	}

	private suffix(): string {
		const full = this.text()
		if (!full.startsWith(this.emitted)) return ''
		const added = full.slice(this.emitted.length)
		this.emitted = full
		return added
	}

	text(): string {
		return this.order
			.map((id) => this.texts.get(id) ?? '')
			.filter((part) => part !== '')
			.join('\n')
	}

	reading(): TurnReading {
		return {
			text: this.text(),
			disengaged: this.disengagedFlag,
			botConnection: this.botConnectionFlag,
			...(this.throttling ? { throttling: this.throttling } : {}),
		}
	}

	/** Used by the final item, which carries the authoritative count. */
	noteThrottling(info: Record<string, unknown>): void {
		this.readThrottling(info)
	}
}
