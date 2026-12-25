import { screenReply } from './screen-replies.js'

/** Only completed, displayable answers live for the lifetime of one panel.
 * The phrases below cover only English and Turkish. The model behind the bar remembers
 * just its own last two exchanges, so it cannot serve a request for the other answers. */
export class PanelRecall {
	private answers: string[] = []

	/** `kept` is told each answer as it is shown. */
	constructor(private readonly kept?: (answer: string) => void) {}

	add(text: string | undefined) {
		const answer = screenReply(text)
		if (!answer) return
		this.kept?.(answer)
		this.answers.unshift(answer)
		if (this.answers.length > 12) this.answers.pop()
	}

	clear() {
		this.answers = []
	}

	lookup(text: string): string | undefined {
		const turkish = /^(?:son|yan[ıi]tlarda)\s/iu.test(text.trim())
		const normalize = (s: string) => s.normalize('NFC').toLocaleLowerCase(turkish ? 'tr' : 'en')
		const request = normalize(text.trim()).replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'")
		const last =
			/^(?:son (?:yanıtı|yanıtını|cevabı|cevabını) (?:tekrar )?göster|show (?:me )?the last answer)[.!?]?$/u.test(
				request,
			)
		// Dictation often omits quotation marks. Keep the entire search local,
		// including a malformed search that happens to contain an action verb.
		if (!last && !/^(?:yanıtlarda|search answers for)(?:\s|$)/u.test(request)) return undefined
		const term = turkish
			? /^yanıtlarda +(.+) +ara[.!?]?$/u.exec(request)?.[1]
			: /^search answers for +(.+?)[.!?]?$/u.exec(request)?.[1]
		const query = term
			?.trim()
			.replace(/^(["'])(.*)\1$/u, '$2')
			.trim()
		const answer = last
			? this.answers[0]
			: query && this.answers.find((item) => normalize(item).includes(query))
		if (!answer) return turkish ? 'Önceki yanıt bulunamadı.' : 'No previous answer found.'
		return `${turkish ? 'Önceki yanıt' : 'Previous answer'} · ${answer}`
	}
}
