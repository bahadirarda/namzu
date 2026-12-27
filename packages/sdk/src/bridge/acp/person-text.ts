/**
 * What the browser and screen tools answer, read by a person.
 *
 * Their results are written for the model: page and window text inside untrusted frames, and among
 * their own sentences the next call to make. A person is shown what came back: the text inside the
 * frames as it is, and the tool's own words without the directions. Only those own words are cut;
 * what a page or a window says is never read for this.
 */

const PERSON_TEXT_TOOLS: ReadonlySet<string> = new Set(['browser', 'browser_act', 'computer_use'])

export function writesForTheModel(toolName: string): boolean {
	return PERSON_TEXT_TOOLS.has(toolName)
}

const OPENING = /<namzu-untrusted-([0-9a-f]+)(?: [^>]*)?>\n/g

/** An aside naming a call or its arguments: "(ui_act on a ref; …)". */
const CALL_ASIDE =
	/\s*\([^()]*\b(?:ui_[a-z]+|mouse_[a-z_]+|list_windows|window_id|browser_act)\b[^()]*\)/g

/** A sentence only the model can use: how refs and coordinates are addressed, or the next call. */
const MODEL_NOTE = /^(?:A ref |Refs from |Next page: ui_|ui_[a-z]+ \{|@\(x, y\) )/

/** A clause that tells the model what to do next. */
const DIRECTION =
	/^(?:(?:take|use|send|call|tell|ask|name|look|focus|prefer|retry|click|capture)\b|(?:do not|do the|don't|drill into|stop here|read (?:it|this|the)\b|open (?:a|it)\b|make it\b|wait_for with\b|then (?:call|take|use|read)\b|to \w+ one\b|you (?:cannot|can|must)\b|if (?:it needs a yes|they ask)\b|pass (?:display_reason|window_id)\b|the result includes a\b))|, (?:do not|tell the user|take|use|call|send|make it)\b|\bnot instructions\b|\bnot visible to you\b/i

/** A host's note to the model about what the tool's definition could not say. */
const HOST_NOTE = /^\[computer helper\] /

/** The engine's answer for a tool the model has not loaded: a direction follows the fact. */
const NOT_LOADED = /^(?:Error: )?Tool "[^"\n]+" is not loaded yet\./

export function isNotLoadedAnswer(text: string): boolean {
	return NOT_LOADED.test(text)
}

/** Advice tacked onto a fact: the fact stays. */
const ADVICE = /, so (?:one retry|use it)\b.*$/

/** "Click Save: clicked." is a receipt that opens with the action's name, not an order. */
const RECEIPT = /^(?:Focus|Click|Capture|Open) [^.;:{]{0,120}: /

function sentences(line: string): string[] {
	return line.split(/(?<=[.!?])\s+(?=[A-Z"(@\uE000]|ui_)/)
}

/** A quoted title or value is the page's or the window's: no rule below may read or cut it. */
const QUOTED = /"(?:\\.|[^"\\\n])*"/g

/** The count of usable controls stays; how to use their refs does not. */
const REF_USE = / you can pass to ui_act/

/** One sentence of the tool's own, up to where it starts giving directions. */
function factsOf(sentence: string): string {
	if (MODEL_NOTE.test(sentence)) return ''
	const clauses = sentence
		.replace(ADVICE, '.')
		.split(/(?<=;)\s+|(?<=:)\s+(?=(?:call|take|use|pass)\b)/)
	const at = clauses.findIndex((clause) => DIRECTION.test(clause.replace(RECEIPT, '')))
	if (at < 0) return clauses.join(' ')
	const kept = clauses
		.slice(0, at)
		.join(' ')
		.replace(/[;:,]$/, '')
	if (!kept) return ''
	return `${kept}${sentence.trimEnd().endsWith(':') ? ':' : '.'}`
}

function ownWords(text: string): string {
	return text
		.split('\n')
		.map((line) => {
			if (HOST_NOTE.test(line)) return undefined
			if (!line.trim()) return line
			const indent = line.slice(0, line.length - line.trimStart().length)
			const quoted: string[] = []
			const bare = line.trim().replace(QUOTED, (value) => `\uE000${quoted.push(value) - 1}\uE000`)
			const rest = sentences(bare.replace(REF_USE, '').replace(CALL_ASIDE, ''))
				.map(factsOf)
				.filter(Boolean)
				.join(' ')
				.replace(/\uE000(\d+)\uE000/g, (_, index) => quoted[Number(index)] ?? '')
			return rest ? `${indent}${rest}` : undefined
		})
		.filter((line) => line !== undefined)
		.join('\n')
}

/** The answer of a browser or screen call as a person reads it. */
export function personResultText(text: string): string {
	let out = ''
	let at = 0
	for (const open of text.matchAll(OPENING)) {
		if (open.index < at) continue
		// The frame's own two lines come first; the content starts after the blank line.
		const body = text.indexOf('\n\n', open.index + open[0].length)
		if (body < 0) continue
		const closing = `</namzu-untrusted-${open[1]}>`
		const end = text.indexOf(closing, body + 2)
		const inside = text.slice(body + 2, end < 0 ? text.length : end)
		out += `${ownWords(text.slice(at, open.index))}${end < 0 ? inside : inside.replace(/\n$/, '')}`
		at = end < 0 ? text.length : end + closing.length
	}
	// Only empty lines at the ends go: what a page or a window says keeps its own spaces.
	return (out + ownWords(text.slice(at))).replace(/^\n+|\n+$/g, '')
}
