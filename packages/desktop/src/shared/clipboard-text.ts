/** Clipboard writes are bounded and never silently truncate authored text. */
export const MAX_COPY_TEXT_BYTES = 4 * 1024 * 1024

export function copyTextPayload(value: unknown): string {
	if (typeof value !== 'string') throw new Error('Copy requires plain text.')
	if (value.length > MAX_COPY_TEXT_BYTES)
		throw new Error('That is too large to copy. The limit is 4 MB.')
	// Native text clipboards terminate at NUL. Invalid UTF-16 would also be
	// replaced on UTF-8 conversion, so neither can promise an exact text copy.
	for (let index = 0; index < value.length; index++) {
		const unit = value.charCodeAt(index)
		if (unit === 0) throw new Error('This text cannot be copied without truncation.')
		if (unit >= 0xd800 && unit <= 0xdbff) {
			const next = value.charCodeAt(++index)
			if (!(next >= 0xdc00 && next <= 0xdfff))
				throw new Error('This text contains an incomplete Unicode character.')
		} else if (unit >= 0xdc00 && unit <= 0xdfff)
			throw new Error('This text contains an incomplete Unicode character.')
	}
	if (new TextEncoder().encode(value).byteLength > MAX_COPY_TEXT_BYTES)
		throw new Error('That is too large to copy. The limit is 4 MB.')
	return value
}

/** A reply copied in two spellings at once: the rendered HTML and the same text with no marks. */
export interface RichCopyPayload {
	readonly text: string
	readonly html: string
}

/** Both halves obey the plain-text bounds; the HTML half is never an executable document. */
export function copyRichPayload(value: unknown): RichCopyPayload {
	if (typeof value !== 'object' || value === null) throw new Error('Copy requires text and HTML.')
	const { text, html } = value as { text?: unknown; html?: unknown }
	const plain = copyTextPayload(text)
	const markup = copyTextPayload(html)
	if (
		/<\s*(?:script|iframe|object|embed|img|link|style)\b|<[^>]*\son[a-z]+\s*=|href\s*=\s*"\s*javascript:/i.test(
			markup,
		)
	)
		throw new Error('This text cannot be copied as formatted text.')
	return { text: plain, html: markup }
}
