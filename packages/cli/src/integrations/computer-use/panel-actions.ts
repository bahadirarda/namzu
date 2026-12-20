import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import type { ActionInput, LLMProvider } from '@namzu/sdk'
import { type FieldDraft, draftPrompt, fieldDraft } from './panel-draft.js'

type Box = { x: number; y: number; width: number; height: number }
type VisualObservation = 'changed' | 'unchanged' | 'unknown'
/** One turn only. The local tool supplies these observations after its own checks. */
export interface PanelEvidence {
	/** Require a visible press after a verified launch. */
	afterActivation?: true
	livePointExpiresAt?: number
	draftRequired?: boolean
	draftInserted?: true
	draftTarget?: FieldDraft &
		Center & {
			readonly windowId: string
			readonly pid: number
			readonly expiresAt: number
			readonly claimDraftWrite?: () => boolean
			readonly onPosted: (verified: boolean) => void
		}
	visual?: boolean
	frame?: { callId: string; id: string; width: number; height: number; window: WindowEvidence }
	visualTarget?: {
		readonly windowId: string
		readonly pid: number
		readonly imageWidth: number
		readonly imageHeight: number
		readonly x: number
		readonly y: number
		readonly label: string
		readonly expiresAt: number
		/** Copied from the session host's grant for one Full Access click. */
		readonly pointMode?: true
		readonly onPosted?: (observation: VisualObservation) => void
		/** Definite non-delivery only. An unlisted cause gets the generic message. */
		readonly onRefused?: (cause?: string) => void
	}
	settledResult?: string
	/** Present only for a verified live AX press from this turn. */
	panelEffect?: 'selected' | 'opened'
	/** Explicit on → off transition, never inferred from a missing state. */
	panelToggleOff?: true
	windowsCallId?: string
	windows?: readonly {
		bounds?: Box
		id: string
		pid?: number
		app: string
		title: string
		focused?: boolean
		minimized?: boolean
	}[]
	tree?: {
		callId: string
		windowId: string
		app?: string
		truncated: boolean
		query?: string
		rows: readonly {
			bounds?: Box
			role: string
			name: string
			ref?: string
			value?: string
			depth: number
			actions?: readonly string[]
			disabled?: boolean
			visible?: boolean
			checked?: boolean
			selected?: boolean
			expanded?: boolean
		}[]
	}
}

type Rows = NonNullable<PanelEvidence['tree']>['rows']
type Calculation = { left: string; right: string; operator: string; result: number }
type Request =
	| { app: string; tr: boolean; calculation?: Calculation; button?: string }
	| { label: string; tr: boolean; scope?: string; literalLabel?: string; foregroundOnly?: boolean }

const normal = (text: string) =>
	text
		.normalize('NFC')
		.toLowerCase()
		.replace(/\u0307/gu, '')
		.trim()
const calculator = (name: string) => ['calculator', 'hesap makinesi'].includes(normal(name))
const operators = [
	{ symbol: '+', words: ['+', 'plus', 'artı'], buttons: ['add', 'topla', 'artı', '+'] },
	{
		symbol: '-',
		words: ['-', '−', 'minus', 'eksi'],
		buttons: ['subtract', 'çıkar', 'eksi', '−', '-'],
	},
	{
		symbol: '×',
		words: ['×', '*', 'x', 'times', 'multiplied by', 'çarpı'],
		buttons: ['multiply', 'çarp', 'çarpı', '×'],
	},
	{ symbol: '÷', words: ['÷', '/', 'divided by', 'bölü'], buttons: ['divide', 'böl', 'bölü', '÷'] },
]

const units = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz']
const tens = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan']

/** Turkish uses “yüz” for 100, “iki yüz” through “dokuz yüz” for 200–900. */
function operand(text: string): string | undefined {
	if (/^(?:0|[1-9]\d{0,5})$/u.test(text)) return text
	if (text === 'sıfır') return '0'
	const words = text.split(' ')
	let index = 0
	let value = 0
	if (words[0] === 'yüz') {
		value = 100
		index++
	} else if (words[1] === 'yüz') {
		const hundreds = units.indexOf(words[0])
		if (hundreds < 2) return
		value = hundreds * 100
		index += 2
	}
	const ten = tens.indexOf(words[index])
	if (ten > 0) {
		value += ten * 10
		index++
	}
	const unit = units.indexOf(words[index])
	if (unit > 0) {
		value += unit
		index++
	}
	return value > 0 && index === words.length ? String(value) : undefined
}

function calculation(expression: string, tr: boolean): Calculation | undefined {
	// Strip a marked object suffix without dropping the last vowel of “iki”, “altı” or “yedi”.
	const input = tr ? expression.replace(/(?:[' ]|(?<=\d))y?[ıiuü]$/u, '') : expression
	const parts =
		/^(\d+) *([^\d]+?) *(\d+)$/u.exec(input) ??
		(tr && /^(.+?) (artı|eksi|çarpı|bölü|[-+×÷−*/x]) (.+)$/u.exec(input))
	if (!parts) return
	const left = operand(parts[1])
	const right = operand(parts[3])
	const operator = operators.find((op) => op.words.includes(parts[2]))?.symbol
	if (!left || !right || !operator) return
	const a = Number(left)
	const b = Number(right)
	const result =
		operator === '+' ? a + b : operator === '-' ? a - b : operator === '×' ? a * b : a / b
	if (!Number.isFinite(result)) return
	return { left, right, operator, result }
}

// Send descriptions, modifiers and consequential controls through the usual
// reasoning path. This filter does not grant permission to invoke a control.
const ordinalWords = new Set(
	'first second third fourth fifth sixth seventh eighth ninth tenth ilk ikinci üçüncü dördüncü beşinci'.split(
		' ',
	),
)
const wordsIn = (lines: string[]) => lines.flatMap((line) => line.split(' '))
// Effects that need a person's review under every kind of access.
const consequentialWords = new Set(
	wordsIn([
		'delete remove clear erase discard reset trash send submit post publish save share',
		'buy purchase order checkout pay transfer subscribe install download upload run execute',
		'confirm approve allow authorize accept agree continue apply yes ok close quit cancel',
		'disable enable grant access block report',
		'sil kaldır temizle sıfırla gönder paylaş yayınla yayımla kaydet satın öde aktar abone',
		'yükle indir kur çalıştır onayla izin kabul devam uygula evet tamam kapat iptal',
	]),
)
// Words that make an unpositioned or ordinary label ambiguous, not consequential.
const reviewWords = new Set([
	...consequentialWords,
	...wordsIn([
		'a an the this that it here there current selected other above below top bottom left right',
		'last next previous',
		'in on at with using from or and then if not never without again twice please',
		'button link tab window item result click press type mouse pointer cursor namzu',
		'bu şu o son diğer seçili önceki sonraki',
		've veya ile sonra sakın değil tekrar bas tıkla düğme buton fare imleç',
		'login sign enter return giriş çıkış',
	]),
])
// Full access drops the ambiguity filter, so it names these targets itself.
const protectedWords = new Set(
	wordsIn([
		'password passwords passcode passphrase pincode passkey otp cvv cvc',
		'credential credentials verification doğrulama',
		'payment revoke consent',
		'signout signoff logout logoff çıkış çık',
	]),
)
const credentialCode = /(?:^| )(?:(?:security|access|login|one time) codes?|güvenlik kodu)(?: |$)/u

/**
 * `ordinary` sends ambiguous wording to review. `fullAccess` is only for one
 * freshly positioned click in a granted session: the point, not the wording,
 * identifies the control. `framed` checks the request's form and grants nothing.
 */
export type LiveLabelPolicy = 'ordinary' | 'fullAccess' | 'framed'

/** The whole message for a well-formed click whose label was not admitted. The
 * desktop matches it exactly, so it must never carry the label or other data. */
export const liveLabelReviewMessage = 'The live click label requires review.'

/** Quoted text is the control's name. Only its possible effect matters here. */
function requiresFullAccessReview(words: string[]): boolean {
	if (credentialCode.test(words.join(' '))) return true
	return words.some(
		(word, index) =>
			consequentialWords.has(word) ||
			protectedWords.has(word) ||
			/^(?:şifre|parola)/u.test(word) ||
			// Opening a sign-in view is navigation. Signing a document is consent,
			// and signing out ends a session.
			(word === 'sign' && !/^(?:in|on)$/u.test(words[index + 1] ?? '')) ||
			(word === 'log' && words.slice(index + 1).some((next) => /^(?:out|off)$/u.test(next))) ||
			// “Pin tab” is not a credential. Every other use needs a person.
			(word === 'pin' &&
				!(index === 0 && /^(?:tab|message|chat|conversation|note)$/u.test(words[1] ?? ''))) ||
			/^e\d+$/u.test(word),
	)
}

function requiresLabelReview(words: string[], quoted: boolean, numbered = false): boolean {
	return words.some(
		(word, index) =>
			(ordinalWords.has(word) && !(numbered && index === 1)) ||
			(reviewWords.has(word) &&
				!(
					quoted &&
					words.length > 1 &&
					/^(?:tab|window|button|link|item|sekme|düğme|buton)$/u.test(word)
				)) ||
			/^(?:e\d+|\d+(?:st|nd|rd|th))$|(?:daki|deki)$/u.test(word),
	)
}

/** A whole, quoted display name from the live bar. Keep the literal for lookup;
 * punctuation and width variants must not hide a word that requires review. */
export function liveControlLabel(
	text: string,
	positioned = false,
	policy: LiveLabelPolicy = 'ordinary',
): string | undefined {
	if (typeof text !== 'string' || text.length > 180 || /[\p{C}\p{Zl}\p{Zp}]/u.test(text)) return
	const match = /^click (?:"([^"“”]+)"|“([^"“”]+)”)\.?$/iu.exec(text)
	const label = match?.[1] ?? match?.[2]
	if (!label || label.length > 160 || label.trim() !== label) return
	const numbered =
		positioned && /^\p{Nd}{1,4}(?:[.)]? \p{L}[\p{L}\p{M}\p{N} ,.&()_+’'\u002d…]*)?$/u.test(label)
	if (!numbered && (!/\p{L}/u.test(label) || /^\p{N}/u.test(label))) return
	if (label.toLowerCase().length > 200) return // ui_snapshot query bound
	const words = normal(label.normalize('NFKC')).match(/[\p{L}\p{M}\p{N}]+/gu)
	if (!words?.length) return
	if (policy === 'fullAccess' && requiresFullAccessReview(words)) return
	// An ordinal inside a literal numbered label is not a relative selection.
	if (policy === 'ordinary' && requiresLabelReview(words, true, numbered)) return
	return label
}

/** Match a short literal label in the current window. Never guess an inflection or a prefix. */
function foregroundClick(text: string): Request | undefined {
	const line = normal(text).replace(/[’‘]/gu, "'").replace(/[“”]/gu, '"').replace(/[.!]$/u, '')
	const en = /^click (.+)$/u.exec(line)
	const tr = /^(.+)'y?[ae] (?:bas|tıkla)$/u.exec(line)
	const target = (en ?? tr)?.[1]
	if (!target) return
	const quoted = /^"([^"]+)"$/u.exec(target)
	const label = quoted?.[1] ?? target
	if (label.length > 64 || !/^\p{L}[\p{L}\p{M}\p{N}]*(?:[ -][\p{L}\p{M}\p{N}]+)*$/u.test(label))
		return
	const words = label.split(/[ -]/u)
	if (words.length > (quoted ? 5 : 3) || requiresLabelReview(words, !!quoted)) return
	return { label, tr: !!tr }
}

function quotedClick(
	text: string,
	positioned = false,
	policy: LiveLabelPolicy = 'ordinary',
): Extract<Request, { label: string }> | undefined {
	if (text.length > 240 || /[\r\n]/u.test(text)) return
	const scoped = /^(click "[^"“”]+") in "([\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&-]{0,63})"\.?$/iu.exec(
		text,
	)
	const label = liveControlLabel(scoped?.[1] ?? text, positioned, policy)
	if (scoped) {
		if (!label || scoped[2].trim() !== scoped[2]) return
		return {
			label: label.toLowerCase(),
			tr: false,
			scope: normal(scoped[2]),
			literalLabel: label,
		}
	}
	// Match the host's substring filter, which lowercases without stripping marks.
	return label ? { label: label.toLowerCase(), tr: false, literalLabel: label } : undefined
}

// A spoken follow-up may put the app before the click or spell out "the … app".
// Retain both exact names. A bare location can be a document, tab or window.
// Never apply these variants to the stricter point or sequence protocol.
function spokenClick(text: string) {
	const suffix = /^click (?:on )?("[^"“”]+"|“[^"“”]+”)(?: in (.+?))?\.?$/iu.exec(text)
	const prefix = /^in (.+?), click (?:on )?("[^"“”]+"|“[^"“”]+”)\.?$/iu.exec(text)
	const literal = suffix?.[1] ?? prefix?.[2]
	if (!literal) return
	const click = `Click "${literal.slice(1, -1)}"`
	const destination = suffix?.[2] ?? prefix?.[1]
	if (!destination) return /^click on /iu.test(text) ? quotedClick(click) : undefined
	const app = /^(?:the )?(.+) (?:app|application)$/iu.exec(destination)?.[1]
	const quoted = /^(?:"([^"“”]+)"|“([^"“”]+)”)$/u.exec(app ?? destination)
	const scope = quoted?.[1] ?? quoted?.[2] ?? app
	if (!scope || scope.includes('  ') || /["“”]/u.test(scope)) return
	const words = normal(scope.normalize('NFKC')).match(/[\p{L}\p{M}\p{N}]+/gu)
	if (
		!words ||
		requiresLabelReview(words, false) ||
		words.some((word) =>
			/^(?:app|application|foreground|background|active|when|unless|after|before|while|only)$/u.test(
				word,
			),
		)
	)
		return
	return quotedClick(`${click} in "${scope}".`)
}

/** A point can only narrow the explicitly named live control. A policy other
 * than `ordinary` never applies to more than one click. */
export function liveSelectionPrompt(
	text: string,
	sequence = false,
	policy: LiveLabelPolicy = 'ordinary',
): boolean {
	if (typeof text !== 'string') return false
	if (!sequence) return quotedClick(text) !== undefined
	const lines = text.split('\n')
	const labels = new Set<string>()
	if (lines.length > 6) return false
	for (const line of lines) {
		const click = quotedClick(line, true, lines.length === 1 ? policy : 'ordinary')
		if (!click || !/^Click "[^"\r\n]+"(?: in "[^"\r\n]+")?\.$/u.test(line)) return false
		const label = normal(click.label)
		if (labels.has(label)) return false
		labels.add(label)
	}
	return true
}

/** Private post-activation selection. No point or general model fallback. */
export const isForegroundSelection = (text: string) =>
	/^Click "[^"\r\n]+" in foreground "/u.test(text)

// Recognize a complete instruction, never a fragment of a transcript or screen contents.
function parse(text: string, live: boolean): Request | undefined {
	if (text.length > 240 || /[\r\n]/u.test(text)) return
	if (live && isForegroundSelection(text)) {
		const click = quotedClick(text.replace('" in foreground "', '" in "'))
		return click?.scope ? { ...click, foregroundOnly: true } : undefined
	}
	if (live) {
		const click = quotedClick(text) ?? spokenClick(text)
		if (click || /^click ["“]/iu.test(text.trim())) return click
	}
	const line = normal(text)
		.replace(/[’‘]/gu, "'")
		.replace(/\s+/gu, ' ')
		.replace(/[.?!]+$/u, '')
		.replace(/^(?:lütfen|please|(?:can|could|would) you(?: please)?) /u, '')
		.replace(/ (?:lütfen|please)$/u, '')
	// A request to use a pointer is not permission to substitute a control invocation.
	if (/(?:^| )(?:mouse|pointer|cursor|fare|fareyle|fareyi|imleç|imleci|imleçle)(?: |$)/u.test(line))
		return
	const tr =
		/^(?:hesap makinesi|calculator)(?:'?nde|'?de| uygulamasında| kullanarak| üzerinden) ([^,]+?) (?:işlemini )?(?:hesapla|hesaplar mısın|hesaplayabilir misin)(?: ve (?:sonucu|sonucunu) (?:bana )?(?:söyle|oku|göster))?$/u.exec(
			line,
		)
	const en =
		/^(?:in (?:the )?calculator,? (?:calculate |compute )?|use (?:the )?calculator to (?:calculate|compute) )(.+?)(?: and tell me the result)?$/u.exec(
			line,
		) ??
		/^(?:calculate|compute) (.+?) (?:in|using) (?:the )?calculator(?: and tell me the result)?$/u.exec(
			line,
		)
	const expression = (tr ?? en)?.[1]
	if (expression) {
		const math = calculation(expression, !!tr)
		return math ? { app: 'calculator', tr: !!tr, calculation: math } : undefined
	}
	const clickEn = /^click (?:the )?(.+?) button in (.+)$/u.exec(line)
	const clickTr =
		/^(.+?)'?(?:nde|nda|da|de|ta|te) (.+?) (?:düğmesine|butonuna) (?:tıkla|bas)$/u.exec(line)
	const focusEn =
		/^(?:focus|switch to) (?:the )?(?!on )(.+?)(?: window)?$/u.exec(line) ??
		/^bring (?:the )?(.+?)(?: window)? to (?:the )?front$/u.exec(line)
	// Launches are resolved before this provider. Remaining "open" requests
	// can refer to arbitrary UI targets. Never reinterpret them as window names.
	const focusTr = /^(.+?)(?:'n?[ıiuü]| penceresini)? (?:öne getir|ön plana getir)$/u.exec(line)
	// Dictation can omit the apostrophe in “Terminal’i”. Don't strip a final vowel
	// from arbitrary application names.
	const app =
		clickEn?.[2] ??
		clickTr?.[1] ??
		focusEn?.[1] ??
		focusTr?.[1].replace(/^(terminal|textedit|finder) ?i$/u, '$1')
	if (!app) return foregroundClick(text)
	if (
		!/^[\p{L}\p{N}][\p{L}\p{N} .-]{0,47}$/u.test(app) ||
		/\b(?:namzu|and|then|not|without|ve|sonra|sakın)\b/u.test(app)
	)
		return
	const button = (clickEn?.[1] ?? clickTr?.[2])?.replace(/^["'](.+)["']$/u, '$1')
	if (
		button &&
		![
			'zoom in',
			'zoom out',
			'show sidebar',
			'hide sidebar',
			'yakınlaştır',
			'uzaklaştır',
			'kenar çubuğunu göster',
			'kenar çubuğunu gizle',
		].includes(button) &&
		!(calculator(app) && /^\d$/u.test(button))
	)
		return
	return { app: app === 'notlar' ? 'notes' : app, tr: !!(clickTr || focusTr), button }
}

const foregroundRole = /^(?:AX)?(?:Button|Link|Tab|CheckBox|RadioButton)$/iu
const liveRole =
	/^(?:AX)?(?:Button|Link|Tab|CheckBox|RadioButton|Switch|Toggle|DisclosureTriangle|PopUpButton|MenuButton|MenuItem)$/iu
const resultRowRole = /^(?:AX)?(?:Row|ListItem)$/iu
const scopedRole = new RegExp(`${liveRole.source}|${resultRowRole.source}`, 'iu')

const namedControl = (row: Rows[number], label: string, role = foregroundRole) =>
	(role.test(row.role) || row.actions?.length) && normal(row.name) === label

function controlRef(
	rows: Rows,
	names: string[],
	foreground = false,
	requireInvoke = true,
	role = foreground ? foregroundRole : /^(?:AX)?Button$/iu,
	point?: LivePoint,
): string | undefined {
	const named = rows.filter(
		(r) =>
			(role.test(r.role) || (foreground && r.actions?.length)) && names.includes(normal(r.name)),
	)
	if (point && named.some((r) => !validPointBox(r.bounds))) return
	const matches = point ? named.filter((r) => atPoint(r.bounds, point)) : named
	const hit = matches[0]
	// A substring query can also return a distinct control with a longer
	// name. Never resolve a point shared by two interactive rows.
	if (
		point &&
		rows.some(
			(r) =>
				r !== hit &&
				r.visible === true &&
				(role.test(r.role) || r.actions?.includes('invoke')) &&
				atPoint(r.bounds, point),
		)
	)
		return
	if (
		matches.length !== 1 ||
		!hit?.ref ||
		(point &&
			named.some((r) => r !== hit && r.bounds && hit.bounds && overlaps(r.bounds, hit.bounds))) ||
		!role.test(hit.role) ||
		// A point must not choose between people with identical names. A row
		// exposing selection alone is not a press target.
		(resultRowRole.test(hit.role) && (named.length !== 1 || !hit.actions?.includes('invoke'))) ||
		(foreground && hit.visible !== true) ||
		!/^e[1-9]\d{0,7}$/u.test(hit.ref) ||
		hit.disabled ||
		(requireInvoke && !hit.actions?.includes('invoke')) ||
		rows.filter((r) => r.ref === hit.ref).length !== 1
	)
		return
	return hit.ref
}

function keysFor(rows: Rows, math: Calculation): ActionInput | undefined {
	const op = operators.find((o) => o.symbol === math.operator)
	if (!op) return
	const names = [
		['all clear', 'tümünü temizle', 'ac'],
		...[...math.left].map((digit) => [digit]),
		op.buttons,
		...[...math.right].map((digit) => [digit]),
		['equals', 'eşittir', '='],
	]
	const actions = []
	for (const alternatives of names) {
		const ref = controlRef(rows, alternatives)
		if (!ref) return
		actions.push({ type: 'ui_act' as const, ref, action: 'invoke' as const })
	}
	return { type: 'batch', actions }
}

/** Only a single static display inside the specified calculator area counts as a reading. */
function display(rows: Rows, labels: string[]): string | undefined {
	const areas = rows.filter(
		(row) => /^(?:AX)?ScrollArea$/iu.test(row.role) && labels.includes(normal(row.name)),
	)
	if (areas.length !== 1) return
	const area = areas[0]
	const values = []
	for (const row of rows.slice(rows.indexOf(area) + 1)) {
		if (row.depth <= area.depth) break
		if (/^(?:AX)?StaticText$/iu.test(row.role))
			values.push(
				(row.value || row.name).replace(/[\u200e\u200f\u061c\s]/gu, '').replace(/−/gu, '-'),
			)
	}
	return values.length === 1 ? values[0] : undefined
}

function verifiedResult(rows: Rows, math: Calculation): string | undefined {
	const expression = display(rows, ['last expression', 'son ifade', 'son işlem'])
	const value = display(rows, ['edit field', 'düzenleme alanı', 'düzenleme sahası'])
	if (!expression || !value) return
	const shown = expression.replace(/[x*]/gu, '×').replace(/\//gu, '÷').replace(/=$/u, '')
	for (const locale of ['tr-TR', 'en-US']) {
		const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 12 })
		if (
			shown !==
				format.format(Number(math.left)) + math.operator + format.format(Number(math.right)) &&
			shown !== math.left + math.operator + math.right
		)
			continue
		if (value === format.format(math.result) || value === String(math.result)) return value
	}
	return
}

const coldActionDelays = [120, 310, 680, 890] as const
const coldWindowCheck = { type: 'list_windows' } as const
// A verified activation can precede the first window and the window's
// accessibility contents. Share one bounded series of observation-only
// probes between those two stages. Never schedule an input as a probe.
const readinessDelays = [80, 160, 320, 480] as const
const readinessCheck = { type: 'list_windows' } as const
// Filtering on macOS retains the window root even for an empty result.
function pendingLabel(rows: Rows) {
	return (
		!rows.length ||
		(rows.length === 1 &&
			rows[0].depth === 0 &&
			/^(?:AX)?Window$/iu.test(rows[0].role) &&
			!rows[0].actions?.includes('invoke'))
	)
}

class TargetReadiness {
	private attempts = 0
	private readonly until = performance.now() + 1_600
	constructor(private readonly limit: number = readinessDelays.length) {}
	get remaining() {
		const pause = this.attempts < this.limit ? readinessDelays[this.attempts] : undefined
		return pause !== undefined && performance.now() + pause < this.until
	}
	next() {
		return this.remaining ? readinessDelays[this.attempts++] : undefined
	}
	get expired() {
		return this.attempts > 0 && performance.now() >= this.until
	}
}
// A window, sheet, tab or toggle can publish its state late.
const postActionCheck = { type: 'list_windows' } as const
const isCold = (row: Rows[number]) =>
	!row.actions?.includes('invoke') &&
	(row.actions?.includes('expand') || row.actions?.includes('collapse'))

type WindowEvidence = NonNullable<PanelEvidence['windows']>[number]

function sameBox(a: Box | undefined, b: Box | undefined): boolean {
	if (!a || !b) return a === b
	return (
		[a.x, a.y, a.width, a.height].every(Number.isFinite) &&
		a.width > 0 &&
		a.height > 0 &&
		a.x === b.x &&
		a.y === b.y &&
		a.width === b.width &&
		a.height === b.height
	)
}

function isWindowInFront(
	windows: readonly WindowEvidence[] | undefined,
	target: WindowEvidence,
): boolean {
	const focused = windows?.filter((window) => window.focused === true)
	const front = focused?.[0]
	return Boolean(
		focused?.length === 1 &&
			front?.id === target.id &&
			normal(front.app) === normal(target.app) &&
			!front.minimized &&
			(target.pid === undefined || front.pid === target.pid) &&
			windows?.filter((window) => window.id === target.id).length === 1,
	)
}

type Center = { readonly x: number; readonly y: number }
type LivePoint = Center & {
	readonly expiresAt: number
	/** Set by the session host for one click, never read from a request. */
	readonly fullAccess?: true
	readonly following?: readonly Center[]
	readonly draft?: FieldDraft
	readonly claimDraftWrite?: () => boolean
}
type PanelActionOptions = {
	visiblePress?: boolean
	liveTargets?: boolean
	visualPointPress?: boolean
	/** Global window-list coordinates, valid only until this epoch millisecond. */
	livePoint?: LivePoint
}
type PanelStep =
	| ActionInput
	| {
			action: Extract<ActionInput, { type: 'mouse_click' }>
			visualTarget: NonNullable<PanelEvidence['visualTarget']>
	  }

const visualClickUnverified = 'I couldn’t verify the effect of the click.'
const visualRefused = 'I couldn’t confirm the target at that spot. Nothing was clicked.'
// The desktop matches these exactly, so they must never carry observed data.
const visualRefusals = new Map([
	['frame', 'I couldn’t verify the screen image. Nothing was clicked.'],
	['owner', 'The window changed. Nothing was clicked.'],
	['input', 'I couldn’t verify the input state. Nothing was clicked.'],
	['surface', 'I couldn’t verify the surface at that spot. Nothing was clicked.'],
	['label', 'I couldn’t confirm the label at that spot. Nothing was clicked.'],
	['patch', 'I couldn’t verify the area around that spot. Nothing was clicked.'],
	['event', 'I couldn’t prepare the click. Nothing was clicked.'],
])

function freshPoint(point: LivePoint): boolean {
	return (
		Number.isFinite(point.x) &&
		Number.isFinite(point.y) &&
		Number.isSafeInteger(point.expiresAt) &&
		point.expiresAt > Date.now()
	)
}

function validPointBox(box: Box | undefined): box is Box {
	return (
		!!box &&
		sameBox(box, box) &&
		Number.isFinite(box.x + box.width) &&
		Number.isFinite(box.y + box.height)
	)
}

function atPoint(box: Box | undefined, point: LivePoint): boolean {
	return (
		validPointBox(box) &&
		point.x >= box.x &&
		point.x < box.x + box.width &&
		point.y >= box.y &&
		point.y < box.y + box.height
	)
}

function imageAxis(offset: number, size: number, image: number): number | undefined {
	if (!Number.isSafeInteger(image) || image < 1) return
	const pixel = Math.min(image - 1, Math.floor(((offset + 0.5) * image) / size))
	const mapped = Math.min(size - 1, Math.floor(((pixel + 0.5) * size) / image))
	if (pixel >= 0 && Math.abs(offset - mapped) <= 1) return pixel
}

const panelApp = (app: string) => /^(?:namzu|electron)(?:\b|$)/iu.test(app.trim())

function contains(outer: Box, inner: Box): boolean {
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height
	)
}

function overlaps(a: Box, b: Box): boolean {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function sameWindowIdentity(window: WindowEvidence, prior: WindowEvidence): boolean {
	return (
		window.id === prior.id &&
		window.pid === prior.pid &&
		window.app === prior.app &&
		window.minimized === prior.minimized &&
		sameBox(window.bounds, prior.bounds)
	)
}

// An underlying window can be covered by several tiled windows together. For
// each vertical strip between their edges, check for a gap in the y intervals.
function fullyCovered(bounds: Box, front: readonly Box[]): boolean {
	const panes = front.filter((b) => overlaps(b, bounds))
	if (!panes.length) return false
	if (panes.some((b) => contains(b, bounds))) return true
	panes.sort((a, b) => a.y - b.y)
	const right = bounds.x + bounds.width
	const edges = [bounds.x, ...panes.flatMap((b) => [b.x, b.x + b.width])]
	return edges.every((x) => {
		if (x < bounds.x || x >= right) return true
		let bottom = bounds.y
		for (const b of panes) {
			if (b.y > bottom) break
			if (x >= b.x && x < b.x + b.width) bottom = Math.max(bottom, b.y + b.height)
		}
		return bottom >= bounds.y + bounds.height
	})
}

function visibleWindows(
	windows: readonly WindowEvidence[],
	exclude: WindowEvidence | undefined,
	live: boolean,
	point?: LivePoint,
	foregroundScope?: string,
): WindowEvidence[] | undefined {
	const front: Box[] = []
	const candidates: WindowEvidence[] = []
	if (live && windows.filter((w) => w.focused).length > 1) return
	if (
		point &&
		(!freshPoint(point) || windows.some((w) => !w.minimized && !validPointBox(w.bounds)))
	)
		return
	for (const target of windows) {
		if (target.minimized) continue
		const box = target.bounds
		if (!box || !sameBox(box, box)) {
			if (live) return
			continue
		}
		if (point) {
			// Ordered front to back. Never look through a panel or a different
			// application for a more convenient label in a window behind it.
			if (!atPoint(box, point)) continue
			if (target === exclude || panelApp(target.app)) return
		} else {
			if (live ? fullyCovered(box, front) : front.some((b) => contains(b, box))) continue
			front.push(box)
			// The caller already proved a unique foreground window. Other
			// apps can occlude it but are not targets to enumerate or inspect.
			if (foregroundScope && normal(target.app) !== foregroundScope) continue
			if (target === exclude || panelApp(target.app)) continue
		}
		if (
			!Number.isSafeInteger(target.pid) ||
			(target.pid ?? 0) <= 0 ||
			!/^[\w.:-]{1,64}$/u.test(target.id) ||
			(!live && !target.title.trim()) ||
			!target.app.trim() ||
			windows.filter((w) => w.id === target.id).length !== 1
		) {
			if (live) return
			continue
		}
		if (point) return [target]
		candidates.push(target)
		// Never search a prefix and claim a unique match on the desktop.
		if (candidates.length > (live ? 8 : 3)) return
	}
	return candidates
}

function exposed(box: Box | undefined, target: WindowEvidence, list: readonly WindowEvidence[]) {
	return (
		box &&
		sameBox(box, box) &&
		target.bounds &&
		contains(target.bounds, box) &&
		!list
			.slice(0, list.indexOf(target))
			.some(
				(w) =>
					!w.minimized && (!w.bounds || !sameBox(w.bounds, w.bounds) || overlaps(w.bounds, box)),
			)
	)
}

function matchingWindowOpened(
	before: readonly WindowEvidence[],
	after: readonly WindowEvidence[],
	target: WindowEvidence,
	label: string,
): boolean {
	const added = after.filter((w) => !before.some((old) => w.id === old.id))
	const opened = added[0]
	// A newly focused window can take focus away from the owner or from a
	// different frontmost app. Every original window must otherwise survive
	// unchanged, in the same relative order, through the observation.
	return Boolean(
		added.length === 1 &&
			opened &&
			/^[\w.:-]{1,64}$/u.test(opened.id) &&
			opened.app === target.app &&
			opened.pid === target.pid &&
			normal(opened.title) === label &&
			isWindowInFront(after, opened) &&
			isDeepStrictEqual(
				after.filter((window) => window !== opened),
				before.map((window) => (window.focused ? { ...window, focused: false } : window)),
			) &&
			exposed(opened.bounds, opened, after),
	)
}

function matchingSurfaceOpened(
	before: Rows,
	after: Rows,
	target: WindowEvidence,
	windows: readonly WindowEvidence[],
	label: string,
): boolean {
	const related = (row: Rows[number]) =>
		normal(row.name) === label && /^(?:AX)?(?:Sheet|Dialog|Popover|Menu|Tab)$/iu.test(row.role)
	if (before.some(related)) return false
	const opened = after.filter(related)
	return (
		opened.length === 1 &&
		opened[0].visible === true &&
		(!/^(?:AX)?Tab$/iu.test(opened[0].role) || opened[0].selected === true) &&
		!!exposed(opened[0].bounds, target, windows)
	)
}

// A scoped name query keeps the ancestors of a matching Close Tab button.
// That can include the tab itself even when its title is a document's name.
// Never infer a new tab from a changed window title or a close button alone.
const tabLabels = new Map([
	['new tab', ['tab', 'close tab']],
	['yeni sekme', ['sekme', 'sekmeyi kapat']],
	['neuer tab', ['tab', 'tab schließen']],
	['nouvel onglet', ['onglet', 'fermer l’onglet']],
	['nueva pestaña', ['pestaña', 'cerrar pestaña']],
	['nuova scheda', ['scheda', 'chiudi scheda']],
	['nova guia', ['guia', 'fechar guia']],
	['新しいタブ', ['タブ', 'タブを閉じる']],
	['新建标签页', ['标签页', '关闭标签页']],
	['새 탭', ['탭', '탭 닫기']],
])

function isTab(rows: Rows, index: number, closeLabel: string): boolean {
	const row = rows[index]
	if (/^(?:AX)?Tab$/iu.test(row.role)) return true
	if (!/^(?:AX)?RadioButton$/iu.test(row.role) || !row.actions?.includes('select')) return false
	// macOS can expose a tab as a radio button. Require its tab group or its
	// own close action, never a radio button elsewhere in the same window.
	for (let i = index - 1; i >= 0; i--) {
		if (rows[i].depth >= row.depth) continue
		if (/^(?:AX)?TabGroup$/iu.test(rows[i].role)) return true
		break
	}
	for (let i = index + 1; i < rows.length && rows[i].depth > row.depth; i++) {
		const child = rows[i]
		if (
			child.depth === row.depth + 1 &&
			/^(?:AX)?Button$/iu.test(child.role) &&
			normal(child.name) === closeLabel &&
			child.actions?.includes('invoke')
		)
			return true
	}
	return false
}

// A standalone activity spinner can change between adjacent AX reads.
// Compare only that decoration loosely. Never use this to resolve a window,
// relax its pid or geometry check, or skip the final native hit test.
function sameLiveTitle(a: string, b: string): boolean {
	if (a === b) return true
	const spinner = /(?:^|(?<=\s))[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏](?=\s|$)/u
	return spinner.test(a) && spinner.test(b) && a.replace(spinner, '⠋') === b.replace(spinner, '⠋')
}

function inTabBar(
	row: Rows[number],
	button: Rows[number],
	target: WindowEvidence,
	windows: readonly WindowEvidence[],
) {
	const anchor = button.bounds
	return (
		anchor &&
		row.bounds &&
		row.visible === true &&
		row.bounds.y < anchor.y + anchor.height &&
		row.bounds.y + row.bounds.height > anchor.y &&
		exposed(row.bounds, target, windows)
	)
}

// Only a complete, unchanged observation warrants waiting once. In particular,
// two equally empty strips provide no evidence about the active tab.
function unchangedTabStrip(
	before: Rows,
	after: Rows,
	button: Rows[number],
	target: WindowEvidence,
	windows: readonly WindowEvidence[],
	closeLabel: string,
) {
	if (!isDeepStrictEqual(before, after) || !exposed(button.bounds, target, windows)) return false
	const refs = after.flatMap((row) => (row.ref ? [row.ref] : []))
	if (new Set(refs).size !== refs.length) return false
	const tabs = after.filter((_, index) => isTab(after, index, closeLabel))
	return (
		tabs.filter((row) => row.checked || row.selected).length === 1 &&
		tabs.every(
			(row) =>
				row.ref &&
				/^e[1-9]\d{0,7}$/u.test(row.ref) &&
				(row.checked === undefined || row.selected === undefined || row.checked === row.selected) &&
				!row.disabled &&
				inTabBar(row, button, target, windows),
		)
	)
}

function selectedTabAdded(
	before: Rows,
	after: Rows,
	button: Rows[number],
	target: WindowEvidence,
	windows: readonly WindowEvidence[],
	closeLabel: string,
	replaced = false,
): boolean {
	const open = after.filter((r) =>
		replaced
			? r.role === button.role &&
				r.name === button.name &&
				sameBox(r.bounds, button.bounds) &&
				r.actions?.includes('invoke')
			: r.ref === button.ref,
	)
	const sameBar = (row: Rows[number]) => inTabBar(row, button, target, windows)
	if (
		open.length !== 1 ||
		open[0].role !== button.role ||
		open[0].name !== button.name ||
		open[0].depth !== button.depth ||
		!sameBar(open[0])
	)
		return false
	const selected = (r: Rows[number]) => !!(r.selected || r.checked)
	const tabs = (rows: Rows) => {
		const items = rows.filter((r, index) => sameBar(r) && isTab(rows, index, closeLabel))
		if (
			items.filter(selected).length !== 1 ||
			items.some((r) => !r.ref || !/^e[1-9]\d{0,7}$/u.test(r.ref)) ||
			new Set(items.map((r) => r.ref)).size !== items.length
		)
			return []
		return items
	}
	const prior = tabs(before)
	const current = tabs(after)
	if (replaced) {
		// A tab may be a different native window. Its element refs are fresh.
		// Require the complete prior strip in order plus one new selected tab.
		const retained = current.filter((r) => !selected(r))
		return (
			prior.length > 0 &&
			current.length === prior.length + 1 &&
			retained.length === prior.length &&
			prior.every(
				(old, i) =>
					!!old.name.trim() &&
					retained[i].role === old.role &&
					retained[i].depth === old.depth &&
					sameLiveTitle(retained[i].name, old.name),
			)
		)
	}
	return (
		prior.length > 0 &&
		current.length === prior.length + 1 &&
		prior.every((old) =>
			current.some(
				(r) =>
					r.ref === old.ref &&
					r.role === old.role &&
					sameLiveTitle(r.name, old.name) &&
					!selected(r),
			),
		) &&
		current.some((r) => selected(r) && !before.some((old) => old.ref === r.ref))
	)
}

// A macOS button can expose “Search… (⌘F)” when the picture only says
// “Search”. Count the plain name and every decorated variant together.
// A shortcut is display text only. The action remains one reviewed invoke.
function decoratedButton(rows: Rows, label: string): Rows[number] | undefined {
	if (!/^\p{L}/u.test(label) || !/[\p{L}\p{M}\p{N}]$/u.test(label)) return
	const matches = rows.filter((row) => {
		if (!scopedRole.test(row.role) && !row.actions?.length) return false
		const name = normal(row.name)
		return (
			name.startsWith(label) &&
			/^(?:…|\.{3})?(?: (?:\(⌃?⌥?⇧?⌘[a-z0-9]\)|⌃?⌥?⇧?⌘[a-z0-9]))?$/u.test(name.slice(label.length))
		)
	})
	const button = matches[0]
	if (
		matches.length === 1 &&
		normal(button.name) !== label &&
		/^(?:AX)?Button$/iu.test(button.role) &&
		button.visible === true &&
		!button.disabled &&
		button.actions?.includes('invoke')
	)
		return button
}

function* invokeVisible(
	query: string,
	windows: readonly WindowEvidence[],
	exclude: WindowEvidence | undefined,
	mode: 'ordinary' | 'live' | 'sequence',
	scope?: string,
	point?: LivePoint,
	readiness?: TargetReadiness,
): Generator<
	ActionInput,
	'selected' | 'opened' | 'unchecked' | 'no-control' | 'unverified' | undefined,
	PanelEvidence
> {
	const live = mode !== 'ordinary'
	const candidates = visibleWindows(
		windows,
		exclude,
		live,
		point,
		readiness && !point ? scope : undefined,
	)
	if (!candidates) return
	const label = normal(query)
	let controlLabel = label
	// A current point can identify the app for a row when the speaker
	// didn't name it. Require a unique foreground owner under that point.
	// Never infer the app from a name, a previous launch or a window behind it.
	const hit = candidates[0]
	const pointOwner =
		readiness &&
		point &&
		!scope &&
		hit &&
		isWindowInFront(windows, hit) &&
		windows.filter((w) => !w.minimized && normal(w.app) === normal(hit.app)).length === 1
	const role =
		mode === 'live' && (scope || pointOwner) ? scopedRole : live ? liveRole : foregroundRole
	const read = (target: WindowEvidence, filter = query) =>
		({ type: 'ui_snapshot', window_id: target.id, query: filter, full: true }) as const
	const rowsFor = ({ tree }: PanelEvidence, target: WindowEvidence, filter = query) =>
		tree?.truncated === false &&
		tree.query === filter &&
		tree.windowId === target.id &&
		tree.app &&
		normal(tree.app) === normal(target.app)
			? tree.rows
			: undefined
	let match: { target: WindowEvidence; item: Rows[number]; ref: string } | undefined
	for (const target of candidates) {
		// A named application narrows the search, never the occlusion check.
		if (scope && normal(target.app) !== scope) continue
		let rows = rowsFor(yield read(target), target)
		if (!rows) return
		// An empty, complete label query can be a view still being built.
		// Bind every re-read to the same foreground window. A mismatched,
		// covered, ambiguous or disabled control is never a loading signal.
		while (
			pendingLabel(rows) &&
			readiness?.remaining &&
			isWindowInFront(windows, target) &&
			(!point || (freshPoint(point) && point.expiresAt - Date.now() > 500))
		) {
			const { windows: next } = yield readinessCheck
			if (
				!next ||
				readiness.expired ||
				!isDeepStrictEqual(windows, next) ||
				(point && !freshPoint(point))
			)
				return
			rows = rowsFor(yield read(target), target)
			if (!rows || readiness.expired) return
		}
		const named = rows.filter((row) => namedControl(row, label, role) && row.visible === true)
		if (
			!named.length &&
			mode === 'live' &&
			point &&
			freshPoint(point) &&
			isWindowInFront(windows, target)
		) {
			const button = decoratedButton(rows, label)
			if (button) {
				named.push(button)
				controlLabel = normal(button.name)
			}
		}
		if (named.some((row) => !row.bounds || !sameBox(row.bounds, row.bounds))) return
		const visible = named.filter(
			(row) => (!point || atPoint(row.bounds, point)) && exposed(row.bounds, target, windows),
		)
		if (!visible.length) {
			// A complete snapshot can show text or a terminal surface without
			// exposing a clickable control. Report only a fresh, bound miss.
			if (live && point && freshPoint(point) && !named.length) {
				const possibleControl = rows.some(
					(row) =>
						(role.test(row.role) || row.actions?.includes('invoke')) &&
						(normal(row.name) === label ||
							(row.visible !== false &&
								(!validPointBox(row.bounds) || atPoint(row.bounds, point)))),
				)
				if (!possibleControl) return 'no-control'
			}
			continue
		}
		const ref = controlRef(rows, [controlLabel], true, !(live && isCold(visible[0])), role, point)
		if (match || !ref || visible.length !== 1 || visible[0].ref !== ref) return
		match = { target, item: visible[0], ref }
	}
	if (!match) return
	const { target, item, ref } = match
	const boundRef = (rows: Rows, requireInvoke: boolean) => {
		if (controlLabel !== label && decoratedButton(rows, label)?.ref !== ref) return
		return controlRef(rows, [controlLabel], true, requireInvoke, role, point)
	}
	const resultRow = resultRowRole.test(item.role)
	if (resultRow && item.selected) return
	const disclosure =
		live &&
		(/^(?:AX)?DisclosureTriangle$/iu.test(item.role) ||
			(item.expanded !== undefined &&
				/^(?:AX)?(?:Button|MenuButton|PopUpButton|MenuItem)$/iu.test(item.role)))
	const stateful =
		live &&
		(/^(?:AX)?(?:CheckBox|RadioButton|Switch|Toggle|Tab)$/iu.test(item.role) ||
			item.actions?.some((action) => action === 'toggle' || action === 'select'))
	const sameState = (a: Rows[number], b: Rows[number]) =>
		a.checked === b.checked && a.selected === b.selected
	const sameWindows = (latest: readonly WindowEvidence[], allowTabTitle = false) =>
		latest.length === windows.length &&
		latest.every(
			(w, index) =>
				w.focused === windows[index].focused &&
				sameWindowIdentity(w, windows[index]) &&
				// A window outside an explicit app scope contributes geometry
				// and occlusion only. Its changing document title is unrelated.
				(live
					? (allowTabTitle && w.id === target.id) ||
						(scope && normal(w.app) !== scope) ||
						sameLiveTitle(w.title, windows[index].title)
					: w.title === windows[index].title),
		)
	const tab =
		live && !disclosure && /^(?:AX)?Button$/iu.test(item.role) ? tabLabels.get(label) : undefined
	const readTarget = read(target, tab?.[0])
	let refreshed: Rows | undefined
	let current: Rows[number] | undefined
	for (let attempt = 0; ; attempt++) {
		if (point && !freshPoint(point)) return
		const { windows: latest } = yield attempt === 0 ? { type: 'list_windows' } : coldWindowCheck
		if (!latest || !sameWindows(latest)) return
		const refreshedTarget = latest[windows.indexOf(target)]
		if (point && visibleWindows(latest, exclude, live, point)?.[0] !== refreshedTarget) return
		refreshed = rowsFor(yield readTarget, target, readTarget.query)
		current = refreshed?.find((row) => row.ref === ref)
		if (
			!refreshed ||
			!current ||
			boundRef(refreshed, false) !== ref ||
			current.name !== item.name ||
			current.role !== item.role ||
			current.depth !== item.depth ||
			((disclosure || stateful || resultRow) && !sameState(item, current)) ||
			(live && item.expanded !== current.expanded) ||
			!sameBox(current.bounds, item.bounds) ||
			!exposed(current.bounds, refreshedTarget, latest)
		)
			return
		if (current.actions?.includes('invoke')) break
		if (!live || !isCold(item) || !isCold(current) || attempt >= coldActionDelays.length) return
	}
	if (point && !freshPoint(point)) return
	yield { type: 'ui_act', ref, action: 'invoke' }
	// Read immediately after dispatch. For both named and point-bound tabs,
	// delay a second observation only if the original strip is still intact.
	let { windows: after } = yield { type: 'list_windows' }
	if (!after) return 'unverified'
	if (disclosure || resultRow) {
		// Observe the exact requested state on the same control. A popup or
		// changed title cannot stand in for selection of a named result.
		if (disclosure && current.expanded !== false) return 'unverified'
		const expected = resultRow ? { ...current, selected: true } : { ...current, expanded: true }
		const opensSurface = disclosure && !/^(?:AX)?DisclosureTriangle$/iu.test(current.role)
		for (let attempt = 0; ; attempt++) {
			if (!after) return 'unverified'
			if (opensSurface && matchingWindowOpened(windows, after, target, label)) return 'opened'
			// A selected list entry can rename its own window. A matching title
			// only permits the new observation. The original row must still become
			// selected, with the same reference, owner, geometry and role.
			const owner = after[windows.indexOf(target)]
			if (
				!isDeepStrictEqual(windows, after) &&
				!(
					resultRow &&
					owner?.focused &&
					sameWindows(after, true) &&
					owner.title.split(/ [|–—-] /u).some((part) => normal(part) === label)
				)
			)
				return 'unverified'
			const rows = rowsFor(yield readTarget, owner, readTarget.query)
			if (!rows) return 'unverified'
			if (opensSurface && matchingSurfaceOpened(refreshed, rows, owner, after, label))
				return 'opened'
			if (boundRef(rows, true) !== ref) return 'unverified'
			const row = rows.find((r) => r.ref === ref)
			if (!row || !exposed(row.bounds, owner, after)) return 'unverified'
			if (isDeepStrictEqual(expected, row)) return resultRow ? 'selected' : 'opened'
			// A freshly opened list can publish selection after the first
			// refresh. Only re-observe an otherwise unchanged row, never press twice.
			if (attempt >= (readiness && resultRow ? 3 : 1) || !isDeepStrictEqual(refreshed, rows))
				return 'unverified'
			after = (yield postActionCheck).windows
		}
	}
	if (tab && sameWindows(after)) {
		const owner = after[windows.indexOf(target)]
		const rows = rowsFor(yield readTarget, owner, readTarget.query)
		if (!rows) return 'unverified'
		if (selectedTabAdded(refreshed, rows, current, owner, after, tab[1])) return 'opened'
		if (
			!isDeepStrictEqual(windows, after) ||
			boundRef(rows, true) !== ref ||
			!unchangedTabStrip(refreshed, rows, current, owner, after, tab[1])
		)
			return 'unverified'
		after = (yield postActionCheck).windows
		if (!after) return 'unverified'
	}
	const same = after.filter((w) => w.id === target.id)
	if (tab && same.length === 0) {
		const added = after.filter((w) => !windows.some((old) => old.id === w.id))
		const next = added[0]
		// AXPress can select a new tab without activating the application.
		// In that case the previous foreground window must still be in front.
		const focused = after.filter((w) => w.focused)
		const front = windows.find((w) => w.focused)
		if (
			added.length !== 1 ||
			focused.length !== 1 ||
			(!next.focused && (!front || target.focused || !sameWindowIdentity(focused[0], front))) ||
			after.length !== windows.length ||
			next.minimized ||
			next.pid !== target.pid ||
			next.app !== target.app ||
			!sameBox(next.bounds, target.bounds) ||
			!exposed(current.bounds, next, after)
		)
			return 'unverified'
		const query = read(next, tab[0])
		const updated = rowsFor(yield query, next, query.query)
		return updated && selectedTabAdded(refreshed, updated, current, next, after, tab[1], true)
			? 'opened'
			: 'unverified'
	}
	if (same.length === 1 && sameWindowIdentity(same[0], target)) {
		// A new document can reuse the same checkbox, role, reference and
		// geometry. Its state cannot verify a press in the old document.
		if (
			point &&
			stateful &&
			!/^(?:AX)?Tab$/iu.test(item.role) &&
			!sameLiveTitle(same[0].title, target.title)
		)
			return 'unverified'
		if (live && !tab && matchingWindowOpened(windows, after, target, label)) return 'opened'
		const updated = rowsFor(yield readTarget, target, readTarget.query)
		if (tab)
			return updated && selectedTabAdded(refreshed, updated, current, same[0], after, tab[1])
				? 'opened'
				: 'unverified'
		const before = current
		const sameControl = (
			rows: Rows | undefined,
			owner: WindowEvidence,
			list: readonly WindowEvidence[],
		) => {
			const row = rows?.find((r) => r.ref === ref)
			if (
				rows &&
				row &&
				boundRef(rows, false) === ref &&
				row.role === before.role &&
				row.name === before.name &&
				row.depth === before.depth &&
				sameBox(row.bounds, before.bounds) &&
				(!live || exposed(row.bounds, owner, list))
			)
				return row
		}
		const toggle = live && /^(?:AX)?(?:CheckBox|Switch|Toggle)$/iu.test(before.role)
		const watchingOff = toggle && before.checked === true
		const observedEffect = (
			row: Rows[number] | undefined,
		): 'unchecked' | 'selected' | undefined => {
			if (!row) return
			if (watchingOff)
				return row.checked === false && row.selected === before.selected ? 'unchecked' : undefined
			if (
				(row.checked === true && !before.checked) ||
				(!toggle && row.selected === true && !before.selected)
			)
				return 'selected'
		}
		const pressed = sameControl(updated, same[0], after)
		// A webview can update its title before it publishes which tab is
		// selected. Only the same tab's selection can verify that transition.
		const tabSelection = live && /^(?:AX)?Tab$/iu.test(before.role)
		if (tabSelection && !sameWindows(after, true)) return 'unverified'
		const effect = observedEffect(pressed)
		if (effect === 'unchecked') return sameWindows(after) ? effect : 'unverified'
		if (effect) return effect
		if (
			live &&
			updated &&
			sameWindows(after) &&
			matchingSurfaceOpened(refreshed, updated, same[0], after, label)
		)
			return 'opened'
		if (!pressed || !sameWindows(after, tabSelection)) return 'unverified'
		if (tabSelection && !isDeepStrictEqual(refreshed, updated)) return 'unverified'
		const visibleButton =
			live &&
			!stateful &&
			typeof target.focused === 'boolean' &&
			/^(?:AX)?(?:Button|Link|MenuButton|PopUpButton|MenuItem)$/iu.test(before.role) &&
			pressed.actions?.includes('invoke') &&
			isDeepStrictEqual(windows, after) &&
			isDeepStrictEqual(refreshed, updated)
		// Selection may arrive before a checkbox's explicit on state. Selection
		// itself cannot prove that the value changed.
		const awaitingCheck =
			toggle &&
			before.checked === false &&
			!before.selected &&
			pressed.selected === true &&
			isDeepStrictEqual({ ...before, selected: true }, pressed)
		// The invoke has already returned. Allow just one more observation of
		// an unchanged, still exposed control. Missing flags never prove "off".
		if (
			visibleButton ||
			awaitingCheck ||
			(stateful &&
				(watchingOff || (!before.checked && !before.selected)) &&
				sameState(before, pressed))
		) {
			const { windows: settled } = yield postActionCheck
			if (!settled) return 'unverified'
			if (visibleButton && matchingWindowOpened(windows, settled, target, label)) return 'opened'
			if (
				!sameWindows(settled, tabSelection) ||
				(visibleButton && !isDeepStrictEqual(windows, settled))
			)
				return 'unverified'
			const owner = settled[windows.indexOf(target)]
			if (
				tabSelection &&
				!sameLiveTitle(same[0].title, target.title) &&
				!sameLiveTitle(owner.title, same[0].title)
			)
				return 'unverified'
			if (!exposed(before.bounds, owner, settled)) return 'unverified'
			const rows = rowsFor(yield readTarget, owner, readTarget.query)
			if (visibleButton && rows && matchingSurfaceOpened(refreshed, rows, owner, settled, label))
				return 'opened'
			return observedEffect(sameControl(rows, owner, settled)) ?? 'unverified'
		}
	}
	return 'unverified'
}

/** Keep the candidate in the verified owner and the image returned by the screenshot
 * tool. The host verifies the label on that capture before sending input. */
function* visualPress(
	point: LivePoint,
	label: string,
	windows: readonly WindowEvidence[],
	exclude: WindowEvidence | undefined,
	scope?: string,
): Generator<PanelStep, boolean, PanelEvidence> {
	const target = visibleWindows(windows, exclude, true, point)?.[0]
	if (
		!target?.pid ||
		!target.focused ||
		(scope && normal(target.app) !== scope) ||
		!isWindowInFront(windows, target) ||
		!validPointBox(target.bounds)
	)
		return false
	const { frame } = yield { type: 'screenshot', window_id: target.id }
	if (
		!frame ||
		!/^s[1-9]\d*$/u.test(frame.id) ||
		!frame.window.focused ||
		frame.window.title !== target.title ||
		!sameWindowIdentity(frame.window, target) ||
		!freshPoint(point)
	)
		return false
	const bounds = target.bounds
	const x = imageAxis(point.x - bounds.x, bounds.width, frame.width)
	const y = imageAxis(point.y - bounds.y, bounds.height, frame.height)
	if (x === undefined || y === undefined) return false
	const { windows: current } = yield { type: 'list_windows' }
	const owner = current && visibleWindows(current, exclude, true, point)?.[0]
	if (
		!owner ||
		!isWindowInFront(current, target) ||
		owner.title !== target.title ||
		!sameWindowIdentity(owner, target)
	)
		return false
	yield {
		action: { type: 'mouse_click', button: 'left', screenshot_id: frame.id, at: { x, y } },
		visualTarget: {
			windowId: target.id,
			pid: target.pid,
			imageWidth: frame.width,
			imageHeight: frame.height,
			x: point.x,
			y: point.y,
			label,
			expiresAt: point.expiresAt,
			...(point.fullAccess === true && point.following === undefined && point.draft === undefined
				? { pointMode: true as const }
				: {}),
		},
	}
	return true
}

/** The kernel still validates, authorizes and executes each call. */
function* actions(
	request: Request | undefined,
	options: PanelActionOptions,
	receipt: Pick<PanelEvidence, 'panelEffect' | 'panelToggleOff'>,
	readiness?: TargetReadiness,
): Generator<PanelStep, string, PanelEvidence> {
	if (!request || (options.livePoint && !freshPoint(options.livePoint)))
		return 'I couldn’t verify a visible control at that point.'
	const { tr } = request
	const foreground = 'label' in request
	const scope = foreground ? request.scope : undefined
	const literalLabel = foreground ? request.literalLabel : undefined
	const math = foreground ? undefined : request.calculation
	const button = foreground ? request.label : request.button
	const failed = tr ? 'İşlemi doğrulayamadım.' : 'I couldn’t verify the action.'
	const unclear = tr
		? 'Tek bir görünür eşleşme bulamadım. Hangi öğeyi kastettiniz?'
		: 'I couldn’t find a single visible match. Which control do you mean?'
	let { windows } = yield { type: 'list_windows' }
	if (!windows) return failed
	// A launch invalidates every earlier position. Only the newly observed
	// foreground window may supply a target.
	if (foreground && request.foregroundOnly) {
		// A launch receipt proves the app, not that its window exists yet.
		// Never chase a new foreground app, a minimized owner or an
		// ambiguous match. No pre-launch coordinates are accepted here.
		while (
			readiness?.remaining &&
			scope &&
			!options.livePoint &&
			!windows.some((w) => w.focused || normal(w.app) === scope)
		) {
			windows = (yield readinessCheck).windows
			if (!windows || readiness.expired) return failed
		}
		const owners = windows.filter((w) => !w.minimized && normal(w.app) === scope)
		const owner = owners[0]
		if (
			!scope ||
			options.livePoint ||
			!options.visiblePress ||
			!options.liveTargets ||
			!owner ||
			owners.length !== 1 ||
			!isWindowInFront(windows, owner)
		)
			return 'I couldn’t verify a single foreground window for that control. Nothing was clicked.'
	}
	const visibleSearch = foreground && options.visiblePress === true
	const clickUnverified = tr
		? 'Tıklamanın sonucunu doğrulayamadım.'
		: 'I couldn’t verify the effect of the click.'
	function* search(label: string, candidates: readonly WindowEvidence[], exclude?: WindowEvidence) {
		const result = yield* invokeVisible(
			label,
			candidates,
			exclude,
			options.liveTargets === true ? 'live' : 'ordinary',
			scope,
			options.livePoint,
			readiness,
		)
		if (options.liveTargets && (result === 'selected' || result === 'opened'))
			receipt.panelEffect = result
		if (options.liveTargets && result === 'unchecked') {
			receipt.panelToggleOff = true
			return tr ? 'Seçenek kapatıldı.' : 'Control turned off.'
		}
		if (result === 'selected') return tr ? 'Öğe seçildi.' : 'Control selected.'
		if (result === 'opened') return tr ? 'İstenen görünüm açıldı.' : 'A matching view opened.'
		if (result === 'no-control') {
			const point = options.livePoint
			if (
				options.visualPointPress &&
				point &&
				literalLabel &&
				(yield* visualPress(point, literalLabel, candidates, exclude, scope))
			)
				return visualClickUnverified
			return 'I couldn’t find a clickable control at that spot. Nothing was clicked.'
		}
		return result === 'unverified' ? clickUnverified : unclear
	}
	if (visibleSearch && options.liveTargets) return yield* search(request.label, windows)
	if (foreground && request.scope) return unclear
	const targets = windows.filter((w) => {
		if (foreground) return w.focused === true
		return calculator(request.app) ? calculator(w.app) : normal(w.app) === request.app
	})
	const target = targets[0]
	if (visibleSearch && (!target || (targets.length === 1 && panelApp(target.app))))
		return yield* search(request.label, windows, target)
	if (
		targets.length !== 1 ||
		!target ||
		target.minimized ||
		!/^[\w.:-]{1,64}$/u.test(target.id) ||
		windows.filter((w) => w.id === target.id).length !== 1 ||
		(foreground
			? !normal(target.app) || normal(target.app) === 'namzu'
			: calculator(request.app) && !calculator(target.title))
	)
		return tr
			? 'Tek bir açık hedef penceresi bulamadım.'
			: 'I couldn’t identify one open target window.'
	if (!isWindowInFront(windows, target)) {
		if (foreground) return failed
		yield { type: 'focus_window', window_id: target.id }
		const { windows: afterFocus } = yield { type: 'list_windows' }
		if (!isWindowInFront(afterFocus, target))
			return tr
				? 'Pencerenin öne geldiğini doğrulayamadım.'
				: 'I couldn’t verify that the window came to the front.'
	}
	if (!math && !button) return tr ? 'Pencere önde.' : 'The window is in front.'
	const query = visibleSearch ? request.label : undefined
	const read = {
		type: 'ui_snapshot',
		window_id: target.id,
		full: true,
		...(query === undefined ? {} : { query }),
	} as const
	const trustedTarget = ({ tree }: PanelEvidence) =>
		tree &&
		tree.truncated === false &&
		(query === undefined || tree.query === query) &&
		tree.windowId === target.id &&
		tree.app &&
		normal(tree.app) === normal(target.app)
			? tree.rows
			: undefined
	let rows = trustedTarget(yield read)
	if (!rows) return foreground ? unclear : failed
	if (visibleSearch && !rows.some((row) => namedControl(row, request.label)))
		return yield* search(request.label, windows, target)
	if (button) {
		// A newly enabled Chromium tree can expose the control before AXPress.
		// Re-read only the same control, before the single invocation.
		if (foreground) {
			const initialRef = controlRef(rows, [button], true, false)
			const hit = rows.find((row) => row.ref === initialRef)
			if (initialRef && hit && isCold(hit)) {
				const unavailable = tr
					? 'Öğeyi buldum ancak henüz etkinleştiremedim.'
					: 'I found the control, but it wasn’t ready to activate.'
				for (let attempt = 0; attempt < coldActionDelays.length; attempt++) {
					const { windows: current } = yield coldWindowCheck
					const window = current?.find((entry) => entry.id === target.id)
					if (
						!window ||
						!isWindowInFront(current, target) ||
						window.title !== target.title ||
						window.pid !== target.pid ||
						!sameBox(target.bounds, window.bounds)
					)
						return unclear
					const refreshed = trustedTarget(yield read)
					if (!refreshed || controlRef(refreshed, [button], true, false) !== initialRef)
						return unclear
					const next = refreshed.find((row) => row.ref === initialRef)
					if (
						!next ||
						next.name !== hit.name ||
						next.role !== hit.role ||
						next.depth !== hit.depth ||
						!sameBox(hit.bounds, next.bounds)
					)
						return unclear
					rows = refreshed
					if (next.actions?.includes('invoke')) break
					if (!isCold(next) || attempt === coldActionDelays.length - 1) return unavailable
				}
			}
		}

		const ref = controlRef(rows, [button], foreground)
		if (!ref) return foreground ? unclear : failed
		yield { type: 'ui_act', ref, action: 'invoke' }
		// A browser can expose a pressed button as a checkbox. Verify the
		// same scoped control after delivery, without ever pressing twice.
		if (foreground) {
			const prior = rows.find((item) => item.ref === ref)
			const { windows: after } = yield { type: 'list_windows' }
			const currentWindow = after?.find((window) => window.id === target.id)
			if (
				prior &&
				isWindowInFront(after, target) &&
				(!visibleSearch || (currentWindow && sameWindowIdentity(currentWindow, target)))
			) {
				const updated = trustedTarget(yield read)
				const current = updated?.find((item) => item.ref === ref)
				if (
					updated &&
					current &&
					current.role === prior.role &&
					(!visibleSearch ||
						(current.name === prior.name &&
							current.depth === prior.depth &&
							sameBox(current.bounds, prior.bounds))) &&
					controlRef(updated, [button], true, false) === ref &&
					((current.checked && !prior.checked) || (current.selected && !prior.selected))
				)
					return tr ? 'Öğe seçildi.' : 'Control selected.'
			}
		}
		// This receipt confirms that the tool returned, but does not carry the control's delivery verdict.
		if (foreground) return clickUnverified
		return tr ? 'Düğmenin basıldığını doğrulayamadım.' : 'I couldn’t verify the button press.'
	}
	if (!math) return failed
	const alreadyShown = verifiedResult(rows, math)
	if (alreadyShown)
		return tr
			? `Hesap Makinesi’nde sonuç zaten ${alreadyShown} olarak görünüyor.`
			: `Calculator already shows ${alreadyShown}.`
	const batch = keysFor(rows, math)
	if (!batch) return failed
	yield batch
	const after = trustedTarget(yield read)
	const value = after && verifiedResult(after, math)
	if (!value) return failed
	return tr ? `Sonuç ${value}.` : `The result is ${value}.`
}

/** Bind every target to the original screen, but resolve each control again
 * after the previous effect. A partial receipt must not release queued work. */
function* clickSequence(
	text: string,
	point: LivePoint,
	evidence: PanelEvidence,
): Generator<ActionInput, string, PanelEvidence> {
	const unavailable = 'I couldn’t verify the requested controls.'
	if (!point.following?.length || !liveSelectionPrompt(text, true)) return unavailable
	const clicks = text.split('\n').map((line) => quotedClick(line, true))
	const points = [point, ...point.following].map(({ x, y }) => ({
		x,
		y,
		expiresAt: point.expiresAt,
	}))
	if (
		clicks.length !== points.length ||
		!points.every(freshPoint) ||
		new Set(points.map(({ x, y }) => `${x},${y}`)).size !== points.length
	)
		return unavailable

	const { windows: initial } = yield { type: 'list_windows' }
	if (!initial) return unavailable
	const owners = points.map((p) => visibleWindows(initial, undefined, true, p)?.[0])
	if (
		owners.some((owner, i) => !owner || (clicks[i]?.scope && normal(owner.app) !== clicks[i].scope))
	)
		return unavailable
	for (const [i, p] of points.entries()) {
		const incomplete =
			i === 0
				? unavailable
				: `I verified ${i} of ${points.length} clicks. Check the remaining controls.`
		if (!freshPoint(p)) return incomplete
		const windows = i === 0 ? initial : (yield { type: 'list_windows' }).windows
		const owner = windows && visibleWindows(windows, undefined, true, p)?.[0]
		const before = owners[i]
		const click = clicks[i]
		if (
			!click ||
			!windows ||
			!owner ||
			!before ||
			!sameWindowIdentity(owner, before) ||
			!sameLiveTitle(owner.title, before.title)
		)
			return incomplete
		const result = yield* invokeVisible(click.label, windows, undefined, 'sequence', click.scope, p)
		if (!result || result === 'unverified' || result === 'no-control') return incomplete
		if (i === points.length - 1) {
			if (result === 'unchecked') evidence.panelToggleOff = true
			else evidence.panelEffect = result
		}
	}
	return `Verified all ${points.length} clicks.`
}

/** A fresh picture selects the window. The adapter rechecks the focused
 * field under the point at dispatch and compares its value afterwards. */
function* insertFieldDraft(
	point: LivePoint,
	draft: FieldDraft | undefined,
	evidence: PanelEvidence,
): Generator<PanelStep, string, PanelEvidence> {
	const blocked = 'I couldn’t verify the focused text field. Nothing was typed.'
	if (!draft || point.following || !freshPoint(point)) return blocked
	const { windows } = yield { type: 'list_windows' }
	const target = windows && visibleWindows(windows, undefined, true, point)?.[0]
	if (
		!target?.pid ||
		!isWindowInFront(windows, target) ||
		target.app.normalize('NFC').toLowerCase() !== draft.app.normalize('NFC').toLowerCase()
	)
		return blocked
	const { frame } = yield { type: 'screenshot', window_id: target.id }
	if (
		!frame ||
		!/^s[1-9]\d*$/u.test(frame.id) ||
		!frame.window.focused ||
		frame.window.title !== target.title ||
		!sameWindowIdentity(frame.window, target) ||
		!freshPoint(point)
	)
		return blocked
	let observed: boolean | undefined
	const bound: NonNullable<PanelEvidence['draftTarget']> = {
		windowId: target.id,
		pid: target.pid,
		app: target.app,
		x: point.x,
		y: point.y,
		expiresAt: point.expiresAt,
		text: draft.text,
		...(draft.stamp ? { stamp: draft.stamp } : {}),
		...(point.claimDraftWrite ? { claimDraftWrite: point.claimDraftWrite } : {}),
		onPosted(verified) {
			if (evidence.draftTarget === bound && observed === undefined) observed = verified === true
		},
	}
	evidence.draftTarget = bound
	yield {
		type: 'type_text',
		screenshot_id: frame.id,
		delivery_mode: 'foreground',
		text: draft.text,
	}
	if (observed) evidence.draftInserted = true
	return observed
		? 'Draft inserted. Nothing was sent.'
		: 'I couldn’t verify the draft. Check the field before trying again.'
}

export function createPanelActions(
	text: string,
	evidence: PanelEvidence,
	options: PanelActionOptions = {},
): LLMProvider | undefined {
	const live = options.visiblePress === true && options.liveTargets === true
	const point = options.livePoint === undefined ? undefined : { ...options.livePoint }
	// A supplied point binds this turn. Even an invalid request gets a local
	// refusal instead of falling back to an unscoped search or another model.
	const draftTurn = point && (point.draft !== undefined || text === draftPrompt)
	const request = point
		? live && !draftTurn
			? quotedClick(
					text,
					true,
					point.fullAccess === true && point.following === undefined ? 'fullAccess' : 'ordinary',
				)
			: undefined
		: parse(text, live)
	if (!request && !point && !isForegroundSelection(text)) return
	if (request && 'foregroundOnly' in request && request.foregroundOnly)
		evidence.afterActivation = true
	const readiness =
		live &&
		!draftTurn &&
		(evidence.afterActivation || (point && !point.following && options.visualPointPress))
			? // A point with a visual fallback needs only one short check for a late control.
				new TargetReadiness(point && options.visualPointPress ? 1 : undefined)
			: undefined
	if (point) evidence.livePointExpiresAt = point.expiresAt
	evidence.panelEffect = undefined
	evidence.visualTarget = undefined
	if ('panelToggleOff' in evidence) evidence.panelToggleOff = undefined
	if (draftTurn) evidence.draftRequired = true
	const steps = draftTurn
		? insertFieldDraft(
				point,
				live && text === draftPrompt ? fieldDraft(point.draft) : undefined,
				evidence,
			)
		: live && point && (point.following !== undefined || text.includes('\n'))
			? clickSequence(text, point, evidence)
			: actions(request, point ? { ...options, livePoint: point } : options, evidence, readiness)
	const stopped = request?.tr ? 'İşlem durdu.' : 'The action stopped.'
	let pending: string | undefined
	let done: string | undefined
	let coldRetry = 0
	let effectChecks = 0
	let visualSignal: AbortSignal | undefined
	let pendingVisual = false
	let visualObservation: VisualObservation | { readonly refused: string } | undefined
	const clearVisualTarget = () => {
		evidence.visualTarget = undefined
		evidence.draftTarget = undefined
		visualObservation = undefined
		visualSignal?.removeEventListener('abort', clearVisualTarget)
		visualSignal = undefined
	}
	return {
		id: 'panel-actions',
		name: 'Computer Use',
		async *chatStream({ messages, signal, tools, toolChoice }) {
			const observed: PanelEvidence = {
				frame: pending && evidence.frame?.callId === pending ? evidence.frame : undefined,
				windows: pending && evidence.windowsCallId === pending ? evidence.windows : undefined,
				tree: pending && evidence.tree?.callId === pending ? evidence.tree : undefined,
			}
			const report = evidence.visualTarget ? visualObservation : undefined
			clearVisualTarget()
			evidence.frame = undefined
			evidence.windows = undefined
			evidence.windowsCallId = undefined
			evidence.tree = undefined
			if (signal?.aborted) {
				done = stopped
				signal.throwIfAborted()
			}
			if (pending && !done) {
				const replies = messages.filter((m) => m.role === 'tool' && m.toolCallId === pending)
				const reply = replies[0]
				if (
					pendingVisual &&
					report !== undefined &&
					replies.length === 1 &&
					reply?.role === 'tool' &&
					typeof reply.isError === 'boolean' &&
					reply.outcome === undefined
				) {
					if (typeof report === 'object')
						done = reply.isError ? report.refused : visualClickUnverified
					else
						done =
							report === 'changed'
								? 'Click sent. The target area changed.'
								: 'Click sent. I couldn’t verify the result.'
				} else if (
					replies.length !== 1 ||
					reply?.role !== 'tool' ||
					reply.isError !== false ||
					reply.outcome !== undefined
				)
					done =
						pendingVisual && !(reply?.role === 'tool' && reply.outcome !== undefined)
							? visualClickUnverified
							: stopped
			}
			const id = randomUUID()
			// A local turn incurs no model tokens, including the steps that ask for tools.
			const usage = {
				promptTokens: 0,
				completionTokens: 0,
				totalTokens: 0,
				cachedTokens: 0,
				cacheWriteTokens: 0,
			}
			if (!done) {
				const step = steps.next(observed)
				if (step.done) done = step.value
				else if (
					toolChoice !== 'none' &&
					(typeof toolChoice !== 'object' || toolChoice.function.name === 'computer_use') &&
					(!tools || tools.some((tool) => tool.function.name === 'computer_use'))
				) {
					const visual = 'visualTarget' in step.value ? step.value.visualTarget : undefined
					const action = 'visualTarget' in step.value ? step.value.action : step.value
					if (
						action === coldWindowCheck ||
						action === postActionCheck ||
						action === readinessCheck
					) {
						const ms =
							action === readinessCheck
								? readiness?.next()
								: action === postActionCheck
									? 120 * ++effectChecks
									: coldActionDelays[coldRetry++]
						try {
							if (ms === undefined) done = stopped
							else await delay(ms, undefined, { signal })
							signal?.throwIfAborted()
						} catch (error) {
							done = stopped
							throw error
						}
					}
					// A pre-press wait can outlive the observation. A post-action check, on
					// the other hand, verifies an already dispatched action.
					if (
						done ||
						(action === readinessCheck && readiness?.expired) ||
						(point &&
							(action === coldWindowCheck || action === readinessCheck || visual) &&
							(!freshPoint(point) || signal?.aborted))
					)
						done = stopped
					else {
						if (action.type === 'ui_act') {
							coldRetry = 0
							effectChecks = 0
						}
						pendingVisual = !!visual
						if (action.type === 'type_text' && evidence.draftTarget) {
							visualSignal = signal
							signal?.addEventListener('abort', clearVisualTarget, { once: true })
						}
						if (visual) {
							const record = (observation: NonNullable<typeof visualObservation>) => {
								if (
									evidence.visualTarget === target &&
									!signal?.aborted &&
									visualObservation === undefined
								)
									visualObservation = observation
							}
							const target: NonNullable<PanelEvidence['visualTarget']> = {
								...visual,
								onPosted: record,
								onRefused: (cause) =>
									record({ refused: visualRefusals.get(cause ?? '') ?? visualRefused }),
							}
							evidence.visualTarget = target
							visualSignal = signal
							signal?.addEventListener('abort', clearVisualTarget, { once: true })
						}
						const call = {
							index: 0,
							id,
							type: 'function' as const,
							function: { name: 'computer_use', arguments: JSON.stringify(action) },
						}
						pending = id
						yield { id, delta: { toolCalls: [call] }, finishReason: 'tool_calls', usage }
						return
					}
				} else done = request?.tr ? 'Bilgisayar kullanımı kapalı.' : 'Computer use is unavailable.'
			}
			evidence.settledResult = done
			yield { id, delta: { content: done }, finishReason: 'stop', usage }
		},
	}
}
