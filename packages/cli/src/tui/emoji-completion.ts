/**
 * Emoji names in the message box: `:sm` offers the names that hold it, and the closing colon of a
 * whole name (`:smile:`) puts the emoji in its place. A `:` counts only at the start or after a
 * space, so a time, a path or `a:b` opens nothing.
 */

export interface EmojiRow {
	readonly name: string
	readonly emoji: string
}

export interface EmojiWord {
	/** Where its `:` stands. */
	readonly start: number
	/** The cursor. */
	readonly end: number
	readonly query: string
}

type Names = ReadonlyArray<readonly [name: string, emoji: string]>

const WORD = /(?:^|\s):([a-z0-9_+-]+)$/u
const NAME_CHAR = /[a-z0-9_+-]/u
/** Fewer characters than this and nothing is offered. */
const EMOJI_QUERY_MIN = 2

/** The `:word` that ends at the cursor, or null. */
export function emojiWord(value: string, cursor: number): EmojiWord | null {
	const query = WORD.exec(value.slice(0, cursor))?.[1]
	if (query === undefined || NAME_CHAR.test(value[cursor] ?? '')) return null
	return { start: cursor - query.length - 1, end: cursor, query }
}

/** Names that begin with the word first, then names that hold it; nothing for one character. */
export function matchEmoji(query: string, names: Names): EmojiRow[] {
	if (query.length < EMOJI_QUERY_MIN) return []
	const begins: EmojiRow[] = []
	const holds: EmojiRow[] = []
	for (const [name, emoji] of names) {
		if (name.startsWith(query)) begins.push({ name, emoji })
		else if (name.includes(query)) holds.push({ name, emoji })
	}
	return [...begins, ...holds]
}

/** The draft with the name the `:` at the cursor would close replaced, or null when none is whole. */
export function closeEmojiName(
	value: string,
	cursor: number,
	names: Names,
): { value: string; cursor: number } | null {
	const word = emojiWord(value, cursor)
	const emoji = word && names.find(([name]) => name === word.query)?.[1]
	if (!word || !emoji) return null
	return {
		value: value.slice(0, word.start) + emoji + value.slice(word.end),
		cursor: word.start + emoji.length,
	}
}

let loaded: Names | undefined

/** The names once they have been read; reading them is {@link loadEmojiNames}. */
export const emojiNames = (): Names | undefined => loaded

export async function loadEmojiNames(): Promise<Names> {
	loaded ??= (await import('./emoji-table.js')).EMOJI_NAMES
	return loaded
}
