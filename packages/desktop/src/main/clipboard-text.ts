import { type RichCopyPayload, copyRichPayload, copyTextPayload } from '../shared/clipboard-text.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'

/** Four admitted writes, including the active one; newer copies finish last. */
export class ClipboardTextWriter {
	private pending = 0
	private tail: Promise<void> = Promise.resolve()
	constructor(
		private readonly writeText: (text: string) => Promise<void>,
		private readonly writeRich: (payload: RichCopyPayload) => Promise<void> = (payload) =>
			this.writeText(payload.text),
	) {}
	async copy(input: unknown): Promise<void> {
		const text = copyTextPayload(input)
		await this.admit(() => this.writeText(text))
	}
	/** Both the HTML and the plain text of a reply, written together so one paste target picks its kind. */
	async copyRich(input: unknown): Promise<void> {
		const payload = copyRichPayload(input)
		await this.admit(() => this.writeRich(payload))
	}
	private async admit(write: () => Promise<void>): Promise<void> {
		if (this.pending >= 4) throw new ExpectedHostAnswer('Copy is busy. Try again.')
		this.pending++
		const operation = this.tail.catch(() => {}).then(write)
		this.tail = operation
		try {
			await operation
		} finally {
			this.pending--
		}
	}
}
