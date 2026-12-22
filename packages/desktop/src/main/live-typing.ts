const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** All of the text was typed, or no more of it may be. Symbols, so that no typed word can be one. */
export const DONE = Symbol('done')
export const DROPPED = Symbol('dropped')

/** The most units one input carries, so that each stays well inside the helper's own deadline. */
const MAX_PIECE = 160

/** The key that a line break or tab in typed text stands for. Each is a piece of its own. */
export function typedKey(piece: string): 'return' | 'tab' | undefined {
	return piece === '\n' || piece === '\r\n' ? 'return' : piece === '\t' ? 'tab' : undefined
}

/** Whether the keyboard can type the whole text: words, line breaks and tabs, and no other control. */
export function typeable(text: string): boolean {
	return !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text.replace(/\r?\n|\t/gu, ''))
}

/**
 * The text of a typing command, as it streams: the model's words go to the keyboard while it still
 * writes them types them. Whoever types takes one piece after another with `next`.
 */
export class LiveTyping {
	private state: 'open' | 'complete' | 'dropped' = 'open'
	private wake = () => {}

	constructor(private text = '') {}

	/** A whole text that does not stream. */
	static whole(text: string): LiveTyping {
		const typing = new LiveTyping(text)
		typing.state = 'complete'
		return typing
	}

	/** The text so far. It only ever grows. */
	update(text: string): void {
		if (this.state !== 'open' || !text.startsWith(this.text)) return
		this.text = text
		this.wake()
	}

	/** The command ended with this text. One that is not what streamed is dropped instead. */
	complete(text: string): void {
		if (this.state !== 'open') return
		const grew = text.startsWith(this.text)
		if (grew) this.text = text
		this.state = grew ? 'complete' : 'dropped'
		this.wake()
	}

	/** The command will never be complete: nothing more of it is typed. */
	drop(): void {
		if (this.state !== 'open') return
		this.state = 'dropped'
		this.wake()
	}

	/**
	 * What to type after the first `from` units: the next piece once there is one, DONE when the
	 * whole text is typed, or DROPPED. A character still being written is not split. Also answers
	 * DROPPED when `signal` ends.
	 */
	async next(from: number, signal: AbortSignal): Promise<string | typeof DONE | typeof DROPPED> {
		for (;;) {
			if (signal.aborted || this.state === 'dropped') return DROPPED
			const piece = this.piece(from)
			if (piece) return piece
			if (this.state === 'complete') return DONE
			await this.change(signal)
		}
	}

	/** Waits until the command has ended, so that its answer never comes before it. */
	async ended(signal: AbortSignal): Promise<void> {
		while (this.state === 'open' && !signal.aborted) await this.change(signal)
	}

	private piece(from: number): string {
		let ahead = this.text.slice(from, from + MAX_PIECE * 2)
		// Half of a character's two units says nothing about what it belongs to.
		if (this.state === 'open' && /[\ud800-\udbff]$/u.test(ahead)) ahead = ahead.slice(0, -1)
		const parts = [...graphemes.segment(ahead)]
		// More of the last character can still come: a letter's accent, or the rest of an emoji.
		if (this.state === 'open') parts.pop()
		let piece = ''
		for (const { segment } of parts) {
			const key = typedKey(segment) !== undefined
			if (piece && (key || piece.length + segment.length > MAX_PIECE)) break
			piece += segment
			if (key) break
		}
		return piece
	}

	private change(signal: AbortSignal): Promise<void> {
		return new Promise((resolve) => {
			const done = () => {
				signal.removeEventListener('abort', done)
				this.wake = () => {}
				resolve()
			}
			this.wake = done
			signal.addEventListener('abort', done, { once: true })
		})
	}
}

/** JSON as the model writes it: a line break, tab or other control character left raw inside a string
 * stands for itself. Nothing outside a string changes. */
export function repairJson(raw: string): string {
	return raw.replace(/"(?:[^"\\]+|\\[\s\S])*"?/gu, (string) =>
		string.replace(/\\[\s\S]|\p{Cc}/gu, (found) =>
			found.length > 1 ? found : JSON.stringify(found).slice(1, -1),
		),
	)
}

/**
 * The words of a text command that are not an envelope of any kind, to be typed as they are, as
 * the live session types the whole body of its text command. Undefined for what opens as an object, a list or
 * a code block, and for what the keyboard cannot type.
 */
export function bareText(raw: string): string | undefined {
	return raw && typeable(raw) && !/^\s*(?:[{[]|```)/u.test(raw) ? raw : undefined
}

/** `bareText` of words still arriving: nothing until enough has come to tell them from an envelope. */
export function streamedBare(raw: string): string | undefined {
	// A line break can arrive as its two halves.
	return raw.trimStart().length < 3 ? undefined : bareText(raw.replace(/\r$/u, ''))
}

/** The text of a whole typing command, or undefined when it cannot be typed. A field that this host does
 * not know is ignored once the words are on their way: they are what the command asked for. */
export function typedText(raw: string): string | undefined {
	try {
		const value: unknown = JSON.parse(repairJson(raw))
		if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'type') return
		return 'text' in value && typeof value.text === 'string' && typeable(value.text)
			? value.text
			: undefined
	} catch {
		return
	}
}

/**
 * The text so far of a typing command that is still being written, `{"kind":"type","text":"…`, or
 * undefined when what came is not, or not yet, one. Half an escape at the end is left for later.
 */
export function streamedTyping(raw: string): string | undefined {
	const head = /^\s*\{\s*"kind"\s*:\s*"type"\s*,\s*"text"\s*:\s*"/u.exec(raw)
	if (!head) return
	const body = /^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-f]{4}))*/iu.exec(raw.slice(head[0].length))
	try {
		const text: unknown = JSON.parse(repairJson(`"${body?.[0] ?? ''}"`))
		return typeof text === 'string' && typeable(text) ? text : undefined
	} catch {
		return
	}
}
