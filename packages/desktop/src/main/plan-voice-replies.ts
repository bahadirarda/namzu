import type { ControlBarState } from '../shared/control-bar.js'
import { screenReply } from './screen-replies.js'

// Closed grammar for standalone conversation. Unknown speech keeps the regular
// task path, including its separate intent, permission and foreground checks.
export function quickQuestion(text: string): boolean {
	if (!text.trim() || text.length > 160) return false
	const words = text
		.normalize('NFC')
		.replaceAll('İ', 'i')
		.toLowerCase()
		.replace(/[.,?!…]+/gu, ' ')
		.replace(/([+×÷*/=−-])/gu, ' $1 ')
		.trim()
		.split(/\s+/u)
	const phrase = words.join(' ')
	if (
		/^(?:(?:hi|hello|hey|selam|merhaba|günaydın|iyi akşamlar)(?: namzu| kanka| kankacığım)? ?)?(?:nasılsın|beni duyuyor musun|sesim geliyor mu|how are you|can you hear me)?$/u.test(
			phrase,
		)
	)
		return !!phrase
	if (/^(?:teşekkürler|teşekkür ederim|sağ ol|thanks|thank you)$/u.test(phrase)) return true

	// Require numbers on both sides. Never match a prefix of a longer request.
	const math = phrase
		.replace(/^(?:what is |what's |how much is )/u, '')
		.replace(
			/(?: kaç| kaç eder| nedir| equals| =)?(?: sadece sonucu söyle| yalnızca sonucu söyle| just the answer)?$/u,
			'',
		)
	const parts = math.split(' ')
	const op = parts.findIndex((w) =>
		/^(?:[+×÷*/−-]|artı|eksi|çarpı|bölü|plus|minus|times|over)$/u.test(w),
	)
	const number = (tokens: string[]) =>
		tokens.length > 0 &&
		tokens.every((w) =>
			/^(?:\d+|sıfır|bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yirmi|otuz|kırk|elli|altmış|yetmiş|seksen|doksan|yüz|bin|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)$/u.test(
				w,
			),
		)
	return op > 0 && number(parts.slice(0, op)) && number(parts.slice(op + 1))
}

/** One stream, no utterance IDs. Never associate a late response with a
 * newer question. If turns overlap or an answer is lost, retire this shortcut
 * for the stream. Only the regular user-dictation path can invoke a tool. */
export class PlanVoiceReplies {
	private phase: 'idle' | 'offered' | 'waiting' | 'retired' = 'idle'
	private deadline?: ReturnType<typeof setTimeout>
	private display?: ControlBarState
	private early?: string

	constructor(private readonly refresh: () => void) {}

	get view() {
		return this.display
	}

	observeUser(final: boolean) {
		if (this.phase === 'retired') return
		if (this.phase !== 'idle') {
			this.retire()
			return
		}
		if (final) {
			this.phase = 'offered'
			this.deadline = setTimeout(() => this.retire(), 2000)
		}
	}

	// Called only after the renderer claimed the exact authenticated user text.
	claim(text: string) {
		this.display = undefined
		if (this.phase !== 'offered' || !quickQuestion(text)) {
			this.retire()
			return false
		}
		this.phase = 'waiting'
		clearTimeout(this.deadline)
		if (this.early) {
			this.reply(this.early)
			return true
		}
		this.display = { running: true, step: 'Thinking…' }
		this.deadline = setTimeout(() => this.retire(), 5000)
		this.refresh()
		return true
	}

	reply(text: string) {
		// IPC can take longer than an answer. Wait for the matching dictation
		// claim before displaying it. A second final makes the pairing ambiguous.
		if (this.phase === 'offered' && !this.early) {
			this.early = screenReply(text)
			if (!this.early) this.retire()
			return
		}
		if (this.phase !== 'waiting') {
			this.retire()
			return
		}
		const result = screenReply(text)
		if (!result) {
			this.retire()
			return
		}
		clearTimeout(this.deadline)
		this.early = undefined
		this.phase = 'idle'
		this.display = { running: false, result }
		this.refresh()
	}

	private retire() {
		clearTimeout(this.deadline)
		this.early = undefined
		const waiting = this.phase === 'waiting'
		this.phase = 'retired'
		if (waiting) {
			this.display = { running: false, error: 'No clear reply. Please ask again.' }
			this.refresh()
		}
	}

	close() {
		clearTimeout(this.deadline)
		this.early = undefined
		this.phase = 'retired'
		this.display = undefined
	}
}
