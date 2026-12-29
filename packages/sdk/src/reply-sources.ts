/**
 * The cited addresses of a reply, in its words: taken off where a screen or a file lists the reply's
 * sources itself, and put back for a reader that is not given the reply's citations.
 *
 * The block is the one a driver with hosted search adds under a reply's words: an empty line, the
 * line `Sources:`, then one `- address` line for each, to the end. The heading is that constant of
 * our own code, so no word of a reply's language decides anything. Any other list is the reply's
 * own, whatever its shape, and is left alone.
 *
 * Pure and dependency-free, so a screen can import it from `@namzu/sdk/reply-sources` without
 * pulling in the engine.
 */

const HEAD = '\n\nSources:\n'
const LINE = /^- (https?:\/\/\S+)$/i

/** One address as two spellings of it compare. Undefined for what is not an http(s) address. */
function addressKey(value: string): string | undefined {
	try {
		const url = new URL(value)
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
	} catch {
		return undefined
	}
}

/**
 * `text` without the block of addresses added under it, when every one of them is in `listed`, the
 * addresses the caller shows itself.
 */
export function withoutListedSources(text: string, listed: Iterable<string>): string {
	const at = text.lastIndexOf(HEAD)
	if (at < 0) return text
	const known = new Set<string>()
	for (const value of listed) {
		const key = addressKey(value)
		if (key) known.add(key)
	}
	const repeated = text
		.slice(at + HEAD.length)
		.split('\n')
		.every((line) => {
			const address = LINE.exec(line)?.[1]
			const key = address ? addressKey(address) : undefined
			return key !== undefined && known.has(key)
		})
	if (!repeated) return text
	const kept = text.slice(0, at).trimEnd()
	// A reply that is only the block is the answer itself.
	return kept ? kept : text
}

/** `text` followed by the addresses in `cited` it does not say, as the same block. */
export function withCitedAddresses(text: string, cited: Iterable<string>): string {
	const missing = [...new Set(cited)].filter(
		(address) => addressKey(address) !== undefined && !text.includes(address),
	)
	if (missing.length === 0) return text
	return `${text}${HEAD}${missing.map((address) => `- ${address}`).join('\n')}`
}
