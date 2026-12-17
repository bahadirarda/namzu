import { randomUUID } from 'node:crypto'
import type { ActionInput, LLMProvider } from '@namzu/sdk'

/** One turn only. The local tool supplies these observations after its own checks. */
export interface PanelEvidence {
	settledResult?: string
	windowsCallId?: string
	windows?: readonly {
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
		rows: readonly {
			role: string
			name: string
			ref?: string
			value?: string
			depth: number
			actions?: readonly string[]
			disabled?: boolean
		}[]
	}
}

type Rows = NonNullable<PanelEvidence['tree']>['rows']
type Calculation = { left: string; right: string; operator: string; result: number }
type Request = { app: string; tr: boolean; calculation?: Calculation; button?: string }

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
	if (
		!app ||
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

function buttonRef(rows: Rows, names: string[]): string | undefined {
	const matches = rows.filter(
		(r) => /^(?:AX)?Button$/iu.test(r.role) && names.includes(normal(r.name)),
	)
	const hit = matches[0]
	if (
		matches.length !== 1 ||
		!hit?.ref ||
		!/^e[1-9]\d{0,7}$/u.test(hit.ref) ||
		hit.disabled ||
		!hit.actions?.includes('invoke') ||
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
		const ref = buttonRef(rows, alternatives)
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

type WindowEvidence = NonNullable<PanelEvidence['windows']>[number]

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

/** At most six tool calls. The kernel still validates, authorizes and executes each call. */
function* actions(request: Request): Generator<ActionInput, string, PanelEvidence> {
	const { app, tr, calculation: math, button } = request
	const failed = tr ? 'İşlemi doğrulayamadım.' : 'I couldn’t verify the action.'
	const { windows } = yield { type: 'list_windows' }
	if (!windows) return failed
	const targets = windows.filter((w) =>
		calculator(app) ? calculator(w.app) : normal(w.app) === app,
	)
	const target = targets[0]
	if (
		targets.length !== 1 ||
		!target ||
		target.minimized ||
		!/^[\w.:-]{1,64}$/u.test(target.id) ||
		windows.filter((w) => w.id === target.id).length !== 1 ||
		(calculator(app) && !calculator(target.title))
	)
		return tr
			? 'Tek bir açık hedef penceresi bulamadım.'
			: 'I couldn’t identify one open target window.'
	if (!isWindowInFront(windows, target)) {
		yield { type: 'focus_window', window_id: target.id }
		const { windows: afterFocus } = yield { type: 'list_windows' }
		if (!isWindowInFront(afterFocus, target))
			return tr
				? 'Pencerenin öne geldiğini doğrulayamadım.'
				: 'I couldn’t verify that the window came to the front.'
	}
	if (!math && !button) return tr ? 'Pencere önde.' : 'The window is in front.'
	const read = { type: 'ui_snapshot', window_id: target.id, full: true } as const
	const trustedTarget = ({ tree }: PanelEvidence) =>
		tree &&
		!tree.truncated &&
		tree.windowId === target.id &&
		tree.app &&
		normal(tree.app) === normal(target.app)
			? tree.rows
			: undefined
	const rows = trustedTarget(yield read)
	if (!rows) return failed
	if (button) {
		const ref = buttonRef(rows, [button])
		if (!ref) return failed
		yield { type: 'ui_act', ref, action: 'invoke' }
		// This receipt confirms that the tool returned, but does not carry the control's delivery verdict.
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

export function createPanelActions(text: string, evidence: PanelEvidence): LLMProvider | undefined {
	const request = parse(text)
	if (!request) return
	const steps = actions(request)
	const stopped = request.tr ? 'İşlem durdu.' : 'The action stopped.'
	let pending: string | undefined
	let done: string | undefined
	return {
		id: 'panel-actions',
		name: 'Computer Use',
		async *chatStream({ messages, signal, tools, toolChoice }) {
			const observed: PanelEvidence = {
				windows: pending && evidence.windowsCallId === pending ? evidence.windows : undefined,
				tree: pending && evidence.tree?.callId === pending ? evidence.tree : undefined,
			}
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
