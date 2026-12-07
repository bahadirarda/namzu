/**
 * Numbered marks over the text of a window picture: what the model points at
 * in a window that has no accessibility tree (a canvas, a remote desktop, a
 * game, a thin Electron window).
 *
 * A mark is a run of words that belong together. Words on one line are kept
 * in one mark until a gap wider than a word-and-a-half of that line's height
 * separates them, so "File  Edit  View" in a menu bar is three marks, not one
 * that points between the words.
 *
 * Marks are in pixels of the picture the engine read. A click on a mark is a
 * click at its centre in that same picture: no scaling sits in between.
 */

import type { WindowMark } from '@namzu/sdk'
import type { OcrResult, OcrWord } from './ocr.js'
import { type Raster, decodePng, encodePng } from './png.js'

/** The most marks a picture carries; past it the picture would be mostly labels. */
export const MAX_MARKS = 80

/** The longest text a mark states; the rest is cut with an ellipsis. */
const MAX_TEXT = 60

export interface MarkSet {
	readonly marks: readonly WindowMark[]
	/** How many more runs of text the picture had than the marks carry. */
	readonly omitted: number
}

/** The point to click for a mark: its centre, inside the box. */
export function markPoint(mark: WindowMark): { x: number; y: number } {
	return {
		x: mark.x + Math.floor(mark.width / 2),
		y: mark.y + Math.floor(mark.height / 2),
	}
}

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

function clip(text: string): string {
	const chars = [...text]
	return chars.length > MAX_TEXT ? `${chars.slice(0, MAX_TEXT - 1).join('')}…` : text
}

function box(words: readonly OcrWord[]): { x: number; y: number; width: number; height: number } {
	const left = Math.min(...words.map((w) => w.x))
	const top = Math.min(...words.map((w) => w.y))
	const right = Math.max(...words.map((w) => w.x + w.width))
	const bottom = Math.max(...words.map((w) => w.y + w.height))
	return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Marks for what the engine read; nothing outside the picture, nothing that is only punctuation. */
export function buildMarks(result: OcrResult, max = MAX_MARKS): MarkSet {
	const runs: Array<{ text: string; x: number; y: number; width: number; height: number }> = []
	for (const line of result.lines) {
		const words = [...line.words]
			.filter((w) => w.width > 0 && w.height > 0)
			.sort((a, b) => a.x - b.x)
		let current: OcrWord[] = []
		const flush = (): void => {
			if (current.length === 0) return
			const text = current
				.map((w) => w.text)
				.join(' ')
				.trim()
			if (HAS_LETTER_OR_DIGIT.test(text)) {
				const b = box(current)
				// Kept inside the picture, so a click on the centre lands on it.
				const x = Math.max(0, Math.min(b.x, result.width - 1))
				const y = Math.max(0, Math.min(b.y, result.height - 1))
				const width = Math.max(1, Math.min(b.x + b.width, result.width) - x)
				const height = Math.max(1, Math.min(b.y + b.height, result.height) - y)
				runs.push({ text: clip(text), x, y, width, height })
			}
			current = []
		}
		for (const word of words) {
			const last = current[current.length - 1]
			if (last) {
				const gap = word.x - (last.x + last.width)
				const reference = Math.max(last.height, word.height)
				if (gap > reference * 1.5) flush()
			}
			current.push(word)
		}
		flush()
	}
	// Reading order: rows of about one text height, left to right inside a row.
	runs.sort((a, b) => {
		const rowA = Math.round((a.y + a.height / 2) / Math.max(1, Math.min(a.height, b.height)))
		const rowB = Math.round((b.y + b.height / 2) / Math.max(1, Math.min(a.height, b.height)))
		return rowA - rowB || a.x - b.x
	})
	const kept = runs.slice(0, max)
	return {
		marks: kept.map((r, i) => ({ n: i + 1, ...r })),
		omitted: runs.length - kept.length,
	}
}

// --- drawing -------------------------------------------------------------------

/** 3x5 digits, one row per number, bit 2 the left column. */
const DIGITS: readonly (readonly number[])[] = [
	[7, 5, 5, 5, 7],
	[2, 6, 2, 2, 7],
	[7, 1, 7, 4, 7],
	[7, 1, 7, 1, 7],
	[5, 5, 7, 1, 1],
	[7, 4, 7, 1, 7],
	[7, 4, 7, 5, 7],
	[7, 1, 1, 1, 1],
	[7, 5, 7, 5, 7],
	[7, 5, 7, 1, 7],
]

const COLORS: readonly (readonly [number, number, number])[] = [
	[230, 40, 140],
	[250, 140, 0],
	[0, 140, 255],
]

function paint(
	raster: Raster,
	x: number,
	y: number,
	color: readonly [number, number, number],
): void {
	if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) return
	const i = (y * raster.width + x) * 4
	raster.rgba[i] = color[0]
	raster.rgba[i + 1] = color[1]
	raster.rgba[i + 2] = color[2]
	raster.rgba[i + 3] = 255
}

function outline(raster: Raster, mark: WindowMark, color: readonly [number, number, number]): void {
	const right = mark.x + mark.width - 1
	const bottom = mark.y + mark.height - 1
	for (let x = mark.x - 1; x <= right + 1; x++) {
		paint(raster, x, mark.y - 1, color)
		paint(raster, x, bottom + 1, color)
	}
	for (let y = mark.y - 1; y <= bottom + 1; y++) {
		paint(raster, mark.x - 1, y, color)
		paint(raster, right + 1, y, color)
	}
}

function label(raster: Raster, mark: WindowMark, color: readonly [number, number, number]): void {
	const scale = Math.min(4, Math.max(2, Math.round(Math.max(raster.width, raster.height) / 600)))
	const digits = [...String(mark.n)].map(Number)
	const w = (digits.length * 4 + 1) * scale
	const h = 7 * scale
	// Above the box when there is room, else inside its top-left corner.
	const left = Math.max(0, Math.min(mark.x - 1, raster.width - w))
	const top = mark.y - 1 - h >= 0 ? mark.y - 1 - h : mark.y
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) paint(raster, left + x, top + y, color)
	digits.forEach((digit, index) => {
		const rows = DIGITS[digit] as readonly number[]
		for (let r = 0; r < 5; r++)
			for (let c = 0; c < 3; c++)
				if (((rows[r] as number) >> (2 - c)) & 1)
					for (let dy = 0; dy < scale; dy++)
						for (let dx = 0; dx < scale; dx++)
							paint(
								raster,
								left + (1 + index * 4 + c) * scale + dx,
								top + (1 + r) * scale + dy,
								[255, 255, 255],
							)
	})
}

/**
 * The picture with each mark boxed and numbered, or undefined when the PNG is
 * in a form that is not decoded here (then the marks are listed in words only).
 */
export function drawMarks(png: Buffer, marks: readonly WindowMark[]): Buffer | undefined {
	const raster = decodePng(png)
	if (!raster) return undefined
	marks.forEach((mark, i) => {
		const color = COLORS[i % COLORS.length] as readonly [number, number, number]
		outline(raster, mark, color)
		label(raster, mark, color)
	})
	return encodePng(raster)
}
