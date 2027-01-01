/**
 * Which stretches of the message box were pasted.
 *
 * The box is plain text, so a paste is indistinguishable from typing once it
 * lands. This keeps the stretches a person pasted, moved along as they edit,
 * so the engine can tell their own words from the material they brought. What
 * the box shows never changes.
 */

export interface PasteRange {
	readonly start: number
	readonly end: number
	/** The pasted text itself, so a stretch that no longer matches the box is never trusted. */
	readonly text: string
}

/** A paste longer than this many characters is material. */
export const MATERIAL_PASTE_CHARS = 800
/** A paste with more newlines than this is material. */
export const MATERIAL_PASTE_NEWLINES = 2

export function isMaterialPaste(text: string): boolean {
	if (text.length > MATERIAL_PASTE_CHARS) return true
	let newlines = 0
	for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) newlines += 1
	return newlines > MATERIAL_PASTE_NEWLINES
}

/**
 * `ranges` after the box went from `previous` to `next`: stretches before the
 * change stay, stretches after it move by the change's length, and a stretch
 * the change touches is dropped, since part of it is no longer what was pasted.
 * `from` is where the change is known to begin. Without it, words put in front
 * of a paste that starts the same way read as a change inside the paste, so the
 * two ends are matched each on its own: a stretch stays if its text still
 * stands where it was, or as far from the end as it was.
 */
export function trackEdit(
	ranges: readonly PasteRange[],
	previous: string,
	next: string,
	from?: number,
): readonly PasteRange[] {
	if (ranges.length === 0 || previous === next) return ranges
	const shortest = Math.min(previous.length, next.length)
	const same = Math.min(shortest, from ?? shortest)
	let prefix = 0
	while (prefix < same && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix += 1
	const counted = from === undefined ? 0 : prefix
	let suffix = 0
	while (
		suffix < shortest - counted &&
		previous.charCodeAt(previous.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
	)
		suffix += 1
	const delta = next.length - previous.length
	const out: PasteRange[] = []
	for (const range of ranges) {
		if (range.end <= prefix) out.push(range)
		else if (range.start >= previous.length - suffix)
			out.push({ ...range, start: range.start + delta, end: range.end + delta })
	}
	return out
}

/**
 * `ranges` with the paste that was just put at `start` added, when `next`
 * really holds it there. The box cuts a paste at its limit, so a shorter
 * stretch than was pasted is kept as far as it goes.
 */
export function addPaste(
	ranges: readonly PasteRange[],
	next: string,
	start: number,
	pasted: string,
): readonly PasteRange[] {
	const held = next.slice(start, start + pasted.length)
	if (held.length === 0 || !pasted.startsWith(held)) return ranges
	return [...ranges, { start, end: start + held.length, text: held }].sort(
		(a, b) => a.start - b.start,
	)
}

/**
 * `ranges` of a draft that begins with `words` and goes on with blocks shown as chips: those among
 * the words, and those in the blocks. A paste that reaches across both is one of each.
 */
export function splitAtBlocks(
	ranges: readonly PasteRange[],
	draft: string,
	words: string,
): { inWords: PasteRange[]; behind: PasteRange[] } {
	const inWords: PasteRange[] = []
	const behind: PasteRange[] = []
	const cut = (start: number, end: number): PasteRange => ({
		start,
		end,
		text: draft.slice(start, end),
	})
	for (const range of ranges) {
		if (words === draft || range.end <= words.length) inWords.push(range)
		else if (range.start >= words.length) behind.push(range)
		else {
			inWords.push(cut(range.start, words.length))
			let from = words.length
			while (draft[from] === '\n') from += 1
			if (from < range.end) behind.push(cut(from, range.end))
		}
	}
	return { inWords, behind }
}

interface PastedPart {
	draft: string
	/** The words the draft begins with, before the blocks shown as chips. */
	words: string
	ranges: readonly PasteRange[]
}

/**
 * The ranges of two drafts put together in `box`, which begins with `words`: those of the first and,
 * at the end of them, those of the second. The blocks of both follow, in that order.
 */
export function joinRanges(
	first: PastedPart,
	second: PastedPart,
	box: string,
	words: string,
): readonly PasteRange[] {
	const joined: PasteRange[] = []
	let from = words.length
	for (const part of [first, second]) {
		// Behind the blocks of the first, one of which can read just as one of the second's.
		const before = part === second ? first.draft.slice(first.words.length) : ''
		const past = box.startsWith(before, words.length) ? words.length + before.length : 0
		const at = part === first ? 0 : words.length - part.words.length
		const { inWords, behind } = splitAtBlocks(part.ranges, part.draft, part.words)
		for (const range of inWords)
			joined.push({ ...range, start: range.start + at, end: range.end + at })
		for (const range of behind) {
			const behindFirst = box.indexOf(range.text, Math.max(from, past))
			const start = behindFirst < 0 ? box.indexOf(range.text, from) : behindFirst
			if (start < 0) continue
			from = start + range.text.length
			joined.push({ ...range, start, end: from })
		}
	}
	return joined.sort((a, b) => a.start - b.start)
}

/** The ranges that still hold exactly what was pasted, as the engine takes them. */
export function confirmedRanges(
	ranges: readonly PasteRange[] | undefined,
	draft: string,
): { start: number; end: number }[] {
	const out: { start: number; end: number }[] = []
	let floor = 0
	for (const range of ranges ?? []) {
		if (range.start < floor || draft.slice(range.start, range.end) !== range.text) continue
		out.push({ start: range.start, end: range.end })
		floor = range.end
	}
	return out
}
