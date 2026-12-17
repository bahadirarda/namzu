import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { ActionInput, LLMProvider } from '@namzu/sdk'

type Box = { x: number; y: number; width: number; height: number }
/** One turn only. The local tool supplies these observations after its own checks. */
export interface PanelEvidence {
	visual?: boolean
	frame?: { callId: string; id: string; width: number; height: number; window: WindowEvidence }
	settledResult?: string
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
		}[]
	}
}

type Rows = NonNullable<PanelEvidence['tree']>['rows']
type Calculation = { left: string; right: string; operator: string; result: number }
type Request =
	| { app: string; tr: boolean; calculation?: Calculation; button?: string }
	| { label: string; tr: boolean }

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
const reviewWords = new Set(
	[
		'a an the this that it here there current selected other above below top bottom left right',
		'first second third fourth fifth sixth seventh eighth ninth tenth last next previous',
		'in on at with using from or and then if not never without again twice please',
		'button link tab window item result click press type mouse pointer cursor namzu',
		'bu şu o ilk son diğer seçili ikinci üçüncü dördüncü beşinci önceki sonraki',
		've veya ile sonra sakın değil tekrar bas tıkla düğme buton fare imleç',
		'delete remove clear erase discard reset trash send submit post publish save share',
		'buy purchase order checkout pay transfer subscribe install download upload run execute',
		'confirm approve allow authorize accept agree continue apply yes ok close quit cancel',
		'login sign enter return disable enable grant access block report',
		'sil kaldır temizle sıfırla gönder paylaş yayınla yayımla kaydet satın öde aktar abone',
		'yükle indir kur çalıştır onayla izin kabul devam uygula evet tamam kapat iptal giriş çıkış',
	].flatMap((line) => line.split(' ')),
)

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
	if (words.length > (quoted ? 5 : 3)) return
	if (
		words.some(
			(word) =>
				(reviewWords.has(word) &&
					!(
						quoted &&
						words.length > 1 &&
						/^(?:tab|window|button|link|item|sekme|düğme|buton)$/u.test(word)
					)) ||
				/^(?:e\d+|\d+(?:st|nd|rd|th))$|(?:daki|deki)$/u.test(word),
		)
	)
		return
	return { label, tr: !!tr }
}

// Recognize a complete instruction, never a fragment of a transcript or screen contents.
function parse(text: string): Request | undefined {
	if (text.length > 240 || /[\r\n]/u.test(text)) return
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

const namedControl = (row: Rows[number], label: string) =>
	(foregroundRole.test(row.role) || row.actions?.length) && normal(row.name) === label

function controlRef(
	rows: Rows,
	names: string[],
	foreground = false,
	requireInvoke = true,
): string | undefined {
	const role = foreground ? foregroundRole : /^(?:AX)?Button$/iu
	const matches = rows.filter(
		(r) =>
			(role.test(r.role) || (foreground && r.actions?.length)) && names.includes(normal(r.name)),
	)
	const hit = matches[0]
	if (
		matches.length !== 1 ||
		!hit?.ref ||
		!role.test(hit.role) ||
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

type PanelActionOptions = { visiblePress?: boolean }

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

function* invokeVisible(
	label: string,
	windows: readonly WindowEvidence[],
	exclude: WindowEvidence | undefined,
): Generator<ActionInput, 'selected' | 'unverified' | undefined, PanelEvidence> {
	const candidates = windows.filter((target, index) => {
		const bounds = target.bounds
		return (
			target !== exclude &&
			!target.minimized &&
			Number.isSafeInteger(target.pid) &&
			(target.pid ?? 0) > 0 &&
			/^[\w.:-]{1,64}$/u.test(target.id) &&
			target.title.trim() &&
			target.app.trim() &&
			!panelApp(target.app) &&
			windows.filter((w) => w.id === target.id).length === 1 &&
			bounds &&
			sameBox(bounds, bounds) &&
			!windows.slice(0, index).some((w) => !w.minimized && w.bounds && contains(w.bounds, bounds))
		)
	})
	// Querying only a subset could hide a second visible match.
	if (candidates.length > 3) return
	const read = (target: WindowEvidence) =>
		({ type: 'ui_snapshot', window_id: target.id, query: label, full: true }) as const
	const rowsFor = ({ tree }: PanelEvidence, target: WindowEvidence) =>
		tree?.truncated === false &&
		tree.query === label &&
		tree.windowId === target.id &&
		tree.app &&
		normal(tree.app) === normal(target.app)
			? tree.rows
			: undefined
	const exposed = (box: Box | undefined, target: WindowEvidence, list: readonly WindowEvidence[]) =>
		box &&
		sameBox(box, box) &&
		target.bounds &&
		contains(target.bounds, box) &&
		!list
			.slice(0, list.indexOf(target))
			.some((w) => !w.minimized && (!w.bounds || overlaps(w.bounds, box)))
	let match: { target: WindowEvidence; item: Rows[number]; ref: string } | undefined
	for (const target of candidates) {
		const rows = rowsFor(yield read(target), target)
		if (!rows) return
		const named = rows.filter((row) => namedControl(row, label) && row.visible === true)
		if (named.some((row) => !row.bounds || !sameBox(row.bounds, row.bounds))) return
		const visible = named.filter((row) => exposed(row.bounds, target, windows))
		if (!visible.length) continue
		const ref = controlRef(rows, [label], true)
		if (match || !ref || visible.length !== 1 || visible[0].ref !== ref) return
		match = { target, item: visible[0], ref }
	}
	if (!match) return
	const { target, item, ref } = match
	const { windows: latest } = yield { type: 'list_windows' }
	if (
		!latest ||
		latest.length !== windows.length ||
		latest.some(
			(w, index) =>
				w.focused !== windows[index].focused ||
				w.title !== windows[index].title ||
				!sameWindowIdentity(w, windows[index]),
		)
	)
		return
	const refreshedTarget = latest[windows.indexOf(target)]
	const readTarget = read(target)
	const refreshed = rowsFor(yield readTarget, target)
	const current = refreshed?.find((row) => row.ref === ref)
	if (
		!refreshed ||
		!current ||
		controlRef(refreshed, [label], true) !== ref ||
		current.name !== item.name ||
		current.role !== item.role ||
		current.depth !== item.depth ||
		!sameBox(current.bounds, item.bounds) ||
		!exposed(current.bounds, refreshedTarget, latest)
	)
		return
	yield { type: 'ui_act', ref, action: 'invoke' }
	const { windows: after } = yield { type: 'list_windows' }
	const same = after?.filter((w) => w.id === target.id)
	if (same?.length === 1 && sameWindowIdentity(same[0], target)) {
		const updated = rowsFor(yield readTarget, target)
		const pressed = updated?.find((row) => row.ref === ref)
		if (
			updated &&
			pressed &&
			controlRef(updated, [label], true, false) === ref &&
			pressed.role === current.role &&
			pressed.name === current.name &&
			pressed.depth === current.depth &&
			sameBox(pressed.bounds, current.bounds) &&
			((pressed.checked && !current.checked) || (pressed.selected && !current.selected))
		)
			return 'selected'
	}
	return 'unverified'
}

/** The kernel still validates, authorizes and executes each call. */
function* actions(
	request: Request,
	options: PanelActionOptions,
): Generator<ActionInput, string, PanelEvidence> {
	const { tr } = request
	const foreground = 'label' in request
	const math = foreground ? undefined : request.calculation
	const button = foreground ? request.label : request.button
	const failed = tr ? 'İşlemi doğrulayamadım.' : 'I couldn’t verify the action.'
	const unclear = tr
		? 'Tek bir görünür eşleşme bulamadım. Hangi öğeyi kastettiniz?'
		: 'I couldn’t find a single visible match. Which control do you mean?'
	const { windows } = yield { type: 'list_windows' }
	if (!windows) return failed
	const visibleSearch = foreground && options.visiblePress === true
	const clickUnverified = tr
		? 'Tıklamanın sonucunu doğrulayamadım.'
		: 'I couldn’t verify the effect of the click.'
	function* search(label: string, candidates: readonly WindowEvidence[], exclude?: WindowEvidence) {
		const result = yield* invokeVisible(label, candidates, exclude)
		if (result === 'selected') return tr ? 'Öğe seçildi.' : 'Control selected.'
		return result === 'unverified' ? clickUnverified : unclear
	}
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
			const isCold = (row: Rows[number]) =>
				!row.actions?.includes('invoke') &&
				(row.actions?.includes('expand') || row.actions?.includes('collapse'))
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

export function createPanelActions(
	text: string,
	evidence: PanelEvidence,
	options: PanelActionOptions = {},
): LLMProvider | undefined {
	const request = parse(text)
	if (!request) return
	const steps = actions(request, options)
	const stopped = request.tr ? 'İşlem durdu.' : 'The action stopped.'
	let pending: string | undefined
	let done: string | undefined
	let coldRetry = 0
	return {
		id: 'panel-actions',
		name: 'Computer Use',
		async *chatStream({ messages, signal, tools, toolChoice }) {
			const observed: PanelEvidence = {
				windows: pending && evidence.windowsCallId === pending ? evidence.windows : undefined,
				tree: pending && evidence.tree?.callId === pending ? evidence.tree : undefined,
			}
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
					replies.length !== 1 ||
					reply?.role !== 'tool' ||
					reply.isError !== false ||
					reply.outcome !== undefined
				)
					done = stopped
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
					if (step.value === coldWindowCheck) {
						try {
							await delay(coldActionDelays[coldRetry++], undefined, { signal })
							signal?.throwIfAborted()
						} catch (error) {
							done = stopped
							throw error
						}
					}
					const call = {
						index: 0,
						id,
						type: 'function' as const,
						function: { name: 'computer_use', arguments: JSON.stringify(step.value) },
					}
					pending = id
					yield { id, delta: { toolCalls: [call] }, finishReason: 'tool_calls', usage }
					return
				} else done = request.tr ? 'Bilgisayar kullanımı kapalı.' : 'Computer use is unavailable.'
			}
			evidence.settledResult = done
			yield { id, delta: { content: done }, finishReason: 'stop', usage }
		},
	}
}
