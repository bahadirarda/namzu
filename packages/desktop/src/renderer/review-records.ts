import { type ReviewComparisonView, readReviewComparison } from '../shared/review-protocol.js'

/**
 * Which messages of a conversation asked for a review, and what each one compared against. A file
 * link in the reply to such a message opens in Changes on that comparison. Kept in this window's
 * view state; a review sent from elsewhere has no record and its links open the file.
 */
export interface ReviewRecord {
	message: string
	comparison: ReviewComparisonView
}

const KEPT = 30

/** A short name for a message's words, so the words themselves are not stored twice. */
export function messageKey(message: string): string {
	const words = message.trim()
	let hash = 5381
	for (let i = 0; i < words.length; i += 1) hash = ((hash * 33) ^ words.charCodeAt(i)) >>> 0
	return `${words.length}:${hash.toString(36)}`
}

export function readReviews(stored: string | null | undefined): ReviewRecord[] {
	try {
		const value: unknown = stored ? JSON.parse(stored) : []
		if (!Array.isArray(value)) return []
		return value.flatMap((item: { message?: unknown; comparison?: unknown } | null) => {
			const comparison = readReviewComparison(item?.comparison)
			return typeof item?.message === 'string' && comparison
				? [{ message: item.message, comparison }]
				: []
		})
	} catch {
		return []
	}
}

export function writeReviews(
	records: readonly ReviewRecord[],
	prompt: string,
	comparison: ReviewComparisonView,
): string {
	const message = messageKey(prompt)
	return JSON.stringify(
		[...records.filter((item) => item.message !== message), { message, comparison }].slice(-KEPT),
	)
}
