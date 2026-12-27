/**
 * A call to a tool of a connected server, made ready for a host to show to a person: what was asked
 * of it, bounded and with secrets hidden, and what it answered, without the frame written around it
 * for the model.
 *
 * Only for those tools and for a skill load, whose row opens to what was asked. The row of any
 * other built-in tool already says what it acted on.
 */

import { redactSecrets } from '../../provider/errors.js'

const SKILL_TOOL = 'skill'
const MAX_CHARS = 16 * 1024
// What the whole copy may weigh as it is sent and saved: escaped and non-Latin text is several
// bytes a character.
const MAX_BYTES = 32 * 1024
const MAX_ENTRIES = 200
const MAX_DEPTH = 4
const MAX_KEY_CHARS = 120
// Read well past the cut before looking for secrets, so a cut cannot leave the first half of one
// behind, no longer recognisable.
const REDACTION_LOOKAHEAD = 64 * 1024

/** `mcp__<server>__<tool>`, or the same behind a plugin's name. */
export function isConnectorToolName(name: string): boolean {
	const parts = name.split('__')
	const at = parts[0] === 'mcp' ? 0 : parts[1] === 'mcp' ? 1 : -1
	return at >= 0 && Boolean(parts[at + 1]) && Boolean(parts[at + 2])
}

interface Budget {
	chars: number
	entries: number
}

function clipped(text: string, max: number): string {
	if (text.length <= max) return text
	// A cut between the two halves of one character would leave half of it.
	const last = text.charCodeAt(max - 1)
	return `${text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max)}…`
}

/** A string as a log would write it; a private key is hidden whole, not only its first line. */
function hidden(text: string): string {
	const redacted = redactSecrets(text)
	return redacted.includes('[REDACTED:private-key-block]')
		? '[REDACTED:private-key-block]'
		: redacted
}

// The end of a field's name that says its value is a credential: `client_secret`, `accessToken`,
// `x-api-key`. A plural `tokens` is a count, not a credential.
const SECRET_FIELD =
	/(?:token|secrets?|passwords?|passwd|passphrase|authorization|cookie|credentials?|(?:api|access|secret|private)_?key)$/

/** A value under a field named for a secret is hidden whatever it looks like. */
function namesSecret(key: string): boolean {
	const words = key
		.slice(-MAX_KEY_CHARS)
		.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
	if (SECRET_FIELD.test(words)) return true
	const probe = `${JSON.stringify(key)}:"x"`
	return redactSecrets(probe) !== probe
}

function copyText(text: string, budget: Budget): string {
	const room = Math.max(0, budget.chars)
	const copy = clipped(hidden(text.slice(0, room + REDACTION_LOOKAHEAD)), room)
	budget.chars -= copy.length
	return copy
}

function copyValue(value: unknown, depth: number, budget: Budget): unknown {
	if (typeof value === 'string') return copyText(value, budget)
	if (value === null || typeof value === 'number' || typeof value === 'boolean') {
		budget.chars -= String(value).length
		return value
	}
	if (typeof value !== 'object') return undefined
	if (depth >= MAX_DEPTH) return '…'
	if (!Array.isArray(value)) return copyObject(value, depth, budget)
	const copy: unknown[] = []
	for (const item of value) {
		if (budget.entries <= 0 || budget.chars <= 0) {
			copy.push('…')
			break
		}
		budget.entries--
		copy.push(copyValue(item, depth + 1, budget) ?? null)
	}
	return copy
}

function copyObject(value: object, depth: number, budget: Budget): Record<string, unknown> {
	const entries: [string, unknown][] = []
	// Not `Object.entries`: that reads every property before the first limit is looked at.
	for (const key in value) {
		if (!Object.hasOwn(value, key)) continue
		// What is left out is said, as it is for a list.
		if (budget.entries <= 0 || budget.chars <= 0) {
			entries.push(['…', '…'])
			break
		}
		budget.entries--
		const item = (value as Record<string, unknown>)[key]
		const name = clipped(hidden(key.slice(0, MAX_KEY_CHARS * 4)), MAX_KEY_CHARS)
		budget.chars -= name.length
		let copy: unknown
		const carries = item !== null && item !== undefined && item !== '' && typeof item !== 'boolean'
		if (carries && namesSecret(key)) {
			copy = '[REDACTED:json-secret-field]'
		} else copy = copyValue(item, depth + 1, budget)
		if (copy !== undefined) entries.push([name, copy])
	}
	// `fromEntries` defines each name as the copy's own, so no name can change its prototype.
	return Object.fromEntries(entries)
}

/**
 * The arguments of a connected server's tool or a skill load, for a host to show; undefined for any
 * other call. `unknownTool` copies them the same way for a name no tool answers to.
 */
export function toolInputForDisplay(
	toolName: string,
	input: unknown,
	options?: { unknownTool?: boolean },
): Readonly<Record<string, unknown>> | undefined {
	if (!isConnectorToolName(toolName) && toolName !== SKILL_TOOL && !options?.unknownTool)
		return undefined
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
	// A copy that weighs too much is made again with half the room, so it is cut where it reads.
	for (let chars = MAX_CHARS; chars > 0; chars = Math.floor(chars / 2)) {
		const copy = copyObject(input, 0, { chars, entries: MAX_ENTRIES })
		if (Object.keys(copy).length === 0) return undefined
		if (Buffer.byteLength(JSON.stringify(copy)) <= MAX_BYTES) return copy
	}
	return undefined
}

const OPENING = /<namzu-untrusted-([0-9a-f]+)(?: [^>]*)?>\n/g
const BETWEEN = '\n\nError: '

/**
 * A connected server's answer without the frames around it. Tolerant where the strict reader is
 * not: a failed call carries its frame twice, and a long answer can arrive with its end cut off.
 */
export function unframedResult(text: string, failed: boolean): string {
	if (!text.includes('<namzu-untrusted-')) return text
	let out = ''
	let at = 0
	for (const open of text.matchAll(OPENING)) {
		if (open.index < at) continue
		// The frame's own two lines come first, and one of them names the closing tag, so the tag
		// is looked for only after the blank line that ends them.
		const body = text.indexOf('\n\n', open.index + open[0].length)
		if (body < 0) continue
		const closing = `</namzu-untrusted-${open[1]}>`
		const end = text.indexOf(closing, body + 2)
		const inside = text.slice(body + 2, end < 0 ? text.length : end)
		// Only the line break the frame put before its closing tag is the frame's; the rest is the
		// server's, spaces and blank lines too.
		out += text.slice(at, open.index) + (end < 0 ? inside : inside.replace(/\n$/, ''))
		at = end < 0 ? text.length : end + closing.length
	}
	out += text.slice(at)
	// A failure the server explained once arrives as its words and then the same words as the error.
	const half = (out.length - BETWEEN.length) / 2
	if (
		failed &&
		Number.isInteger(half) &&
		out.slice(half, half + BETWEEN.length) === BETWEEN &&
		out.slice(0, half) === out.slice(half + BETWEEN.length)
	)
		return `Error: ${out.slice(0, half)}`
	return out
}
