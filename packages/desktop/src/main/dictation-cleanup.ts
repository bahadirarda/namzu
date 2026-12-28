/**
 * The clean-up of what was said, before it is written. The words go to the small
 * model and nothing else goes with them. Whatever goes wrong, the words as they
 * were said are the answer: a longer wait, a failure, a reply that grew, and the
 * person asking for them.
 */

export const DICTATION_CLEANUP_METHOD = 'namzu/dictation/clean'
/** A longer text is written as it was said. */
export const DICTATION_CLEANUP_MAX_BYTES = 5_120

/** How long a text of this size is waited for. */
export function cleanupWaitMs(bytes: number): number {
	return Math.min(4_000 + 4 * bytes, 9_000)
}

/** A reply longer than this is not the same text tidied. */
export function cleanupMaxLength(length: number): number {
	return length * 1.25 + 10
}

/** Asks for the tidied text; anything but a text is no answer. */
export type AskCleanup = (text: string) => Promise<string | undefined>

export type DictationTidy = (text: string, signal: AbortSignal) => Promise<string>

/** The tidied text, or `plain`. Never rejects. */
export function tidyDictation(
	plain: string,
	signal: AbortSignal,
	ask: AskCleanup,
	record?: (error: unknown) => void,
): Promise<string> {
	const bytes = new TextEncoder().encode(plain).length
	if (!plain || bytes > DICTATION_CLEANUP_MAX_BYTES || signal.aborted) return Promise.resolve(plain)
	return new Promise((resolve) => {
		const over = (text: string) => {
			clearTimeout(late)
			signal.removeEventListener('abort', skip)
			resolve(text)
		}
		const skip = () => over(plain)
		const late = setTimeout(skip, cleanupWaitMs(bytes))
		signal.addEventListener('abort', skip, { once: true })
		void (async () => ask(plain))().then(
			(reply) => {
				// What is typed never holds Return, Tab or another control character.
				const tidy = reply?.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
				over(tidy && tidy.length <= cleanupMaxLength(plain.length) ? tidy : plain)
			},
			(error) => {
				record?.(error)
				over(plain)
			},
		)
	})
}
