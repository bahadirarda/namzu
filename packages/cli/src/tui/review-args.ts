/** What may stand before the instructions of `/review`: a level, `--fix` and `--comment`. */

export const REVIEW_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReviewLevel = (typeof REVIEW_LEVELS)[number]

export interface ReviewOptions {
	readonly level?: ReviewLevel
	/** Apply what the review found to the working tree. */
	readonly fix?: true
	/** Post what the review found on the branch's pull request. */
	readonly comment?: true
}

export interface ReviewArgs {
	readonly options: ReviewOptions
	readonly instructions?: string
}

/**
 * Flags are read where a command takes them: before the instructions or after them. One named in
 * the middle of a sentence ("check how --fix is parsed") is part of the sentence and turns nothing on.
 */
export function readReviewArgs(args: readonly string[]): ReviewArgs {
	const words = [...args]
	let level: ReviewLevel | undefined
	let fix = false
	let comment = false
	const flag = (word: string | undefined): boolean => {
		if (word === '--fix') fix = true
		else if (word === '--comment') comment = true
		else return false
		return true
	}
	while (words.length) {
		const known: ReviewLevel | undefined = level
			? undefined
			: REVIEW_LEVELS.find((item) => item === words[0])
		if (known) level = known
		else if (!flag(words[0])) break
		words.shift()
	}
	while (flag(words.at(-1))) words.pop()
	const instructions = words.join(' ').trim()
	return {
		options: {
			...(level ? { level } : {}),
			...(fix ? { fix: true as const } : {}),
			...(comment ? { comment: true as const } : {}),
		},
		...(instructions ? { instructions } : {}),
	}
}

/**
 * The flags the person typed themselves. `untyped` marks what the line holds that they did not
 * type (a paste, a recalled line): a flag that only stands there turns nothing on.
 */
export function typedReviewFlags(
	line: string,
	untyped: readonly { readonly start: number; readonly end: number }[],
): { fix: boolean; comment: boolean } {
	const words = [...line.matchAll(/\S+/gu)].slice(1).map((found) => ({
		word: found[0],
		typed: !untyped.some(
			(range) => found.index < range.end && found.index + found[0].length > range.start,
		),
	}))
	const isFlag = (word: string) => word === '--fix' || word === '--comment'
	// Before the instructions or after them, as `readReviewArgs` takes them.
	let start = 0
	while (
		start < words.length &&
		(isFlag(words[start]?.word ?? '') ||
			(REVIEW_LEVELS as readonly string[]).includes(words[start]?.word ?? ''))
	)
		start += 1
	let end = words.length
	while (end > start && isFlag(words[end - 1]?.word ?? '')) end -= 1
	const flags = [...words.slice(0, start), ...words.slice(end)].filter((item) => item.typed)
	return {
		fix: flags.some((item) => item.word === '--fix'),
		comment: flags.some((item) => item.word === '--comment'),
	}
}
