import { SERIF_FACE_RANGES } from './serif-face-coverage.js'

/**
 * Which names the serif face can draw. The home heading is set in that face, and the one name of a
 * person's own in it is a project folder's, which can be named with any characters. So a name is
 * drawn in the serif only when every one of its characters is in the face; otherwise the whole name
 * is drawn in the interface face, never a mix inside one name. The covered code points are read
 * from the font file itself (`scripts/generate-serif-coverage.mjs` writes `serif-face-coverage.ts`).
 */

const covered = (() => {
	const ranges: [number, number][] = []
	for (let i = 0; i + 1 < SERIF_FACE_RANGES.length; i += 2) {
		ranges.push([SERIF_FACE_RANGES[i] as number, SERIF_FACE_RANGES[i + 1] as number])
	}
	return ranges
})()

function hasCodePoint(point: number): boolean {
	let low = 0
	let high = covered.length - 1
	while (low <= high) {
		const middle = (low + high) >> 1
		const [first, last] = covered[middle] as [number, number]
		if (point < first) high = middle - 1
		else if (point > last) low = middle + 1
		else return true
	}
	return false
}

/**
 * Whether a whole name can be drawn in the serif face. Composed (NFC) form is judged: a folder name
 * that arrives as a base letter plus a combining mark is the same text, and the face draws the
 * composed letter when it has one.
 */
export function serifFaceCovers(name: string): boolean {
	const text = name.normalize('NFC')
	if (text.length === 0) return false
	for (const char of text) {
		if (!hasCodePoint(char.codePointAt(0) as number)) return false
	}
	return true
}
