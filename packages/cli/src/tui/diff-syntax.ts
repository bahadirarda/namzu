/**
 * The syntax colour of the code in a diff: the grammars and the colours of a code block in a
 * reply (`code-highlight.ts`), picked by the file's extension.
 *
 * A hunk holds two texts, the old one (its unchanged and removed lines) and the new one (its
 * unchanged and added lines), and each is read as one block, so a comment or a string that
 * runs over several lines is read as one. A token keeps its colour on a row's background only
 * where it reads there at least as well as the row's plain text does; where the background is
 * one of the terminal's own named colours, whose shade is not known, the row is left as it is.
 *
 * Pure apart from what has been read, which is kept by hunk.
 */

import { extname } from 'node:path'

import type { ToolDiffHunk } from '@namzu/sdk'

import {
	type CodeKind,
	type CodeLine,
	MAX_BLOCK_CHARS,
	colourBlock,
	grammarOf,
	grammarState,
} from './code-highlight.js'
import { theme } from './theme.js'

/** The language word a file's extension names, or `undefined` when there is no grammar for it. */
export function diffLanguage(path: string | undefined): string | undefined {
	if (path === undefined) return undefined
	const word = extname(path).slice(1).toLowerCase()
	return grammarOf(word) === undefined ? undefined : word
}

/** The runs of each line of a hunk, by its place in `lines`; a line without runs is drawn plain. */
export type LineColours = readonly (CodeLine | undefined)[]

/**
 * The most code of one change that is read for colour, hunk by hunk from the top: the size of
 * one code block of a reply, so a large edit costs no more than a long block does. A hunk that
 * starts past it is drawn plain.
 */
export const MAX_CHANGE_CHARS = MAX_BLOCK_CHARS

/** The characters of code a hunk holds. */
export function hunkChars(hunk: ToolDiffHunk): number {
	return hunk.lines.reduce((sum, line) => sum + line.length, 0)
}

const read = new WeakMap<ToolDiffHunk, Map<string, LineColours>>()

/** One side of a hunk read as a block, its runs put where its lines are. */
function readSide(
	hunk: ToolDiffHunk,
	word: string,
	marker: '-' | '+',
	textOf: (code: string) => string,
	into: (CodeLine | undefined)[],
): void {
	// The old side gives only removed lines their runs, so without any it is not read.
	if (marker === '-' && !hunk.lines.some((line) => line.startsWith('-'))) return
	const places: number[] = []
	const code: string[] = []
	let chars = 0
	for (let i = 0; i < hunk.lines.length && chars <= MAX_BLOCK_CHARS; i++) {
		const line = hunk.lines[i] as string
		if (!line.startsWith(marker) && !line.startsWith(' ')) continue
		// Nothing past a line too long for a block is coloured: it is not even made ready.
		if (line.length > MAX_BLOCK_CHARS - chars) break
		const text = textOf(line.slice(1))
		places.push(i)
		code.push(text)
		chars += text.length + 1
	}
	if (code.length === 0) return
	const runs = colourBlock(word, code)
	if (!runs) return
	places.forEach((place, at) => {
		// The old side gives only its removed lines their runs.
		if (marker === '+' || hunk.lines[place]?.startsWith('-')) into[place] = runs[at]
	})
}

/**
 * The syntax runs of a hunk's lines, or `undefined` while its grammar is not read or where
 * nothing is coloured. `textOf` makes the line as it is drawn from the line without its marker;
 * `drawn` names that way of making it, so that two ways are not kept as one.
 */
export function hunkColours(
	hunk: ToolDiffHunk,
	path: string | undefined,
	textOf: (code: string) => string,
	drawn: string,
): LineColours | undefined {
	const word = diffLanguage(path)
	// Asked every time: it starts the read, and the setting can be turned off.
	if (word === undefined || grammarState(word) !== 'ready') return undefined
	const key = `${word} ${drawn}`
	let kept = read.get(hunk)
	const known = kept?.get(key)
	if (known) return known
	const out: (CodeLine | undefined)[] = new Array(hunk.lines.length)
	readSide(hunk, word, '+', textOf, out)
	readSide(hunk, word, '-', textOf, out)
	if (!kept) {
		kept = new Map()
		read.set(hunk, kept)
	}
	kept.set(key, out)
	return out
}

/** A piece of a drawn run, in one kind of code. */
export interface SyntaxPiece {
	readonly text: string
	readonly kind?: CodeKind
}

/**
 * Cuts the texts drawn for one line, handed over in order, into the kinds `line` gave its
 * characters. The texts are the line, except that a comparison by words may carry the blanks
 * of the other side: a blank that is not there takes no kind, and the reading goes on.
 */
export function syntaxCutter(line: CodeLine): (text: string) => SyntaxPiece[] {
	const source = line.map((run) => run.text).join('')
	const kinds: (CodeKind | undefined)[] = []
	for (const run of line) for (let i = 0; i < run.text.length; i++) kinds.push(run.kind)
	let at = 0
	return (text) => {
		const out: { text: string; kind?: CodeKind }[] = []
		for (const char of text) {
			let found = -1
			if (source.startsWith(char, at)) found = at
			else if (!/\s/u.test(char)) {
				let next = at
				while (/\s/u.test(source[next] ?? '')) next++
				if (source.startsWith(char, next)) found = next
			}
			const kind = found < 0 ? undefined : kinds[found]
			if (found >= 0) at = found + char.length
			const last = out.at(-1)
			if (last && last.kind === kind) last.text += char
			else out.push({ text: char, ...(kind ? { kind } : {}) })
		}
		return out
	}
}

// ── A token on a row's background ────────────────────────────────────────────────────

type Rgb = readonly [number, number, number]

const CUBE = [0, 95, 135, 175, 215, 255] as const

/** The red, green and blue of `rgb(…)` or of a fixed place in the 256 colours; else `undefined`. */
function rgbOf(color: string): Rgb | undefined {
	const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/u.exec(color)
	if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
	const index = Number(/^ansi256\((\d+)\)$/u.exec(color)?.[1] ?? Number.NaN)
	// The first sixteen are the terminal's own, and their shade is not known.
	if (!(index >= 16 && index <= 255)) return undefined
	if (index >= 232) {
		const grey = 8 + 10 * (index - 232)
		return [grey, grey, grey]
	}
	const n = index - 16
	return [
		CUBE[Math.floor(n / 36)] as number,
		CUBE[Math.floor(n / 6) % 6] as number,
		CUBE[n % 6] as number,
	]
}

function luminance([r, g, b]: Rgb): number {
	const channel = (value: number) => {
		const c = value / 255
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
	}
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: Rgb, b: Rgb): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
	return (light + 0.05) / (dark + 0.05)
}

/** The contrast body text is read at. */
const READABLE = 4.5

const onBackground = new Map<string, string | null>()

function fitted(color: string, background: string, text: string): string | null {
	const bg = rgbOf(background)
	const plain = rgbOf(text)
	const token = rgbOf(color)
	if (!bg || !plain || !token) return null
	const wanted = Math.min(READABLE, contrast(plain, bg))
	if (contrast(token, bg) >= wanted) return color
	// Toward the plain text's colour, as little as it takes.
	for (let step = 1; step < 10; step++) {
		const mixed = token.map((value, i) =>
			Math.round(value + (((plain[i] as number) - value) * step) / 10),
		) as unknown as Rgb
		if (contrast(mixed, bg) >= wanted) return `rgb(${mixed[0]},${mixed[1]},${mixed[2]})`
	}
	return text
}

/**
 * The colour a token of `kind` is drawn in: on the terminal's own background the theme's
 * colour, on a row's background that colour as far as it reads there, and `undefined` on a
 * background whose shade is not known.
 */
export function syntaxColor(
	kind: CodeKind,
	background: string | undefined,
	text: string,
): string | undefined {
	const color = theme.code[kind]
	if (background === undefined) return color
	const key = `${color} ${background} ${text}`
	let found = onBackground.get(key)
	if (found === undefined) {
		found = fitted(color, background, text)
		onBackground.set(key, found)
	}
	return found ?? undefined
}
