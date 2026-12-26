// The typesetter. This module is loaded the first time a reply holds a formula, never at the start:
// it brings KaTeX, its style sheet and its typefaces with it.
import katex from 'katex'
import 'katex/dist/katex.min.css'

/** A formula longer than this is shown as its source. */
export const FORMULA_LIMIT = 5000
/** A typeset tree deeper than this is not put on the page. */
const DEPTH_LIMIT = 256
/** Commands that define others: a definition can grow without end, so it is not typeset. */
const DEFINES =
	/\\(?:(?:def|gdef|edef|xdef|global|long|let|futurelet|newcommand|renewcommand|providecommand)(?![A-Za-z@])|[A-Za-z]*@)/

export type Typeset =
	| { html: string }
	/** It cannot be read; the source is shown and this says why. */
	| { error: string }

function deeperThan(html: string, limit: number): boolean {
	let depth = 0
	for (const tag of html.matchAll(/<(\/?)[a-z][^>]*?(\/?)>/g)) {
		if (tag[1]) depth--
		else if (!tag[2] && ++depth > limit) return true
	}
	return false
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" }

function decoded(text: string): string {
	return text.replace(/&(amp|lt|gt|quot|#x27);/g, (whole, name) => ENTITIES[name] ?? whole)
}

function typesetNow(tex: string, display: boolean): Typeset | undefined {
	if (tex.length > FORMULA_LIMIT || DEFINES.test(tex)) return undefined
	try {
		const html = katex.renderToString(
			// A percent after a digit is a percent, not the start of a TeX comment.
			tex.replace(/(\d)%/g, '$1\\%'),
			{
				displayMode: display,
				output: 'htmlAndMathml',
				errorColor: 'inherit',
				// No links, classes, styles or pictures from a formula.
				trust: false,
				strict: false,
				maxSize: 100,
				maxExpand: 1000,
				// A command it does not know is written out inside the formula; only a formula that
				// cannot be parsed at all comes back as an error.
				throwOnError: false,
			},
		)
		const failed = /^<span class="katex-error" title="([^"]*)"/.exec(html)
		if (failed) return { error: decoded(failed[1] ?? '') }
		return deeperThan(html, DEPTH_LIMIT) ? undefined : { html }
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) }
	}
}

const CACHE_LIMIT = 2_000_000

const weight = (key: string, result: Typeset | undefined): number =>
	key.length + (result && 'html' in result ? result.html.length : 0)

const cache = new Map<string, Typeset | undefined>()
let cached = 0

/** The formula typeset, `undefined` when it is refused and stays source. */
export function typeset(tex: string, display: boolean): Typeset | undefined {
	const key = `${display ? 'd' : 'i'}${tex}`
	if (cache.has(key)) return cache.get(key)
	const result = typesetNow(tex, display)
	cached += weight(key, result)
	cache.set(key, result)
	// The oldest go first: emptying it all would typeset a long reply's formulas again on every step.
	for (const [old, kept] of cache) {
		if (cached <= CACHE_LIMIT || old === key) break
		cache.delete(old)
		cached -= weight(old, kept)
	}
	return result
}

/** The faces most formulas are set in, fetched before the first one is drawn. */
export function typefaces(): Promise<unknown> {
	const fonts = typeof document === 'undefined' ? undefined : document.fonts
	if (!fonts) return Promise.resolve()
	return Promise.all(
		[
			'1em KaTeX_Main',
			'italic 1em KaTeX_Math',
			'bold 1em KaTeX_Main',
			'1em KaTeX_Size1',
			'1em KaTeX_Size2',
			'1em KaTeX_AMS',
		].map((face) => fonts.load(face)),
	).catch(() => undefined)
}
