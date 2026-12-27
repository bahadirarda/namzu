/**
 * What the question before a send, a delete or a payment says, in two parts: what will be done and
 * where, and why it is asked. What this host knows itself goes into the first where it can. Secrets
 * are cut out and long text is cut short.
 */

/** What the engine read of the target of a press or key, at the time of the question. */
export interface LiveTargetAbout {
	readonly app?: string
	readonly window?: string
	readonly hwnd?: number
	/** The name of the control at the point. */
	readonly control?: string
	/** What the dialog at the target says, where there is one. */
	readonly dialog?: string
	/** The name of that dialog's own default button. */
	readonly button?: string
}

const SECRETS: readonly RegExp[] = [
	/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/giu,
	// The name may be quoted, as in JSON, and a quoted value goes with all its words.
	/\b[\w.-]*(?:key|token|secret|passw(?:or)?d|passwd|auth|credential|cookie)[\w.-]*\\?["']?\s*[=:]\s*(?:"[^"]*"|'[^']*'|\\"[^"\\]*\\"|\S+)/giu,
	/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[a-z]|glpat|AKIA|AIza)[-_A-Za-z0-9]{8,}/gu,
	/\b[A-Fa-f0-9]{32,}\b/gu,
	/\b[A-Za-z0-9+/_-]{40,}={0,2}/gu,
	/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/giu,
]

/** One line of what was read or typed: secrets cut out, no control or hidden characters, and no
 * longer than `most` characters, with its start and its end where it is longer. */
export function shown(text: string | undefined, most: number): string | undefined {
	if (!text) return
	let line = text
	for (const secret of SECRETS) line = line.replace(secret, '…')
	line = line
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
		.replace(/ {2,}/gu, ' ')
		.trim()
	if (!line) return
	const characters = Array.from(line)
	if (characters.length <= most) return line
	const tail = Math.floor(most / 3)
	return `${characters.slice(0, most - tail).join('')}… ${characters.slice(-tail).join('')}`
}

const WHAT_LENGTH = 240
const WINDOW_LENGTH = 80
const NAME_LENGTH = 60
const WHY = 'It may send, delete or pay.'

/** The key as a person reads it, with what is held for it: `Command+Delete`. */
export function keyName(modifiers: readonly string[], label: string): string {
	return [...modifiers, label.trim() || 'space']
		.map((part) => `${part.charAt(0).toLocaleUpperCase('en-US')}${part.slice(1)}`)
		.join('+')
}

/** What is about to happen, in the host's words: a key or a click, and the control it is on. */
export function pressLine(act: string, control?: string, click?: boolean): string {
	const name = shown(control, NAME_LENGTH)
	if (!click) return name ? `${act} on “${name}”` : act
	return name ? `${act} “${name}”` : `${act} at the pointer`
}

/** The two parts of the card for what the voice model judged to send, delete or pay. */
export function questionDetail(what: string, about?: LiveTargetAbout): string {
	const where = [shown(about?.app, NAME_LENGTH), shown(about?.window, WINDOW_LENGTH)]
		.filter(Boolean)
		.join(' — ')
	// A task is said in the model's words: they are cut and cleared of secrets as the rest is.
	const line = shown(where ? `${where}: ${what}` : what, WHAT_LENGTH)
	return [line, WHY].filter(Boolean).join('\n')
}
