/**
 * Functions the host runs inside the page. Each is serialised by Playwright
 * and must not close over anything in this module.
 *
 * They run in the page's main world, so a hostile page can lie to them. They
 * are hygiene — counting password boxes, dropping text nobody can see — not a
 * boundary: the boundary is the gate, the origin check, the refusal to type
 * into a credential field (checked again right before typing), and the
 * untrusted envelope around everything the page says.
 */

/** Visible password and one-time-code fields on the page. */
export interface FieldCounts {
	readonly passwordFields: number
	readonly oneTimeCodeFields: number
}

// The body of this function is serialised; keep it self-contained.
export function countCredentialFields(): FieldCounts {
	const oneTime =
		/(?:^|[^a-z])(?:otp|totp|2fa|mfa|one[-_ ]?time[-_ ]?(?:code|password)|verification[-_ ]?code|passcode|security[-_ ]?code|auth(?:entication)?[-_ ]?code)(?:[^a-z]|$)/i
	const visible = (el: Element): boolean => {
		const rect = el.getBoundingClientRect()
		if (rect.width < 2 || rect.height < 2) return false
		const style = getComputedStyle(el)
		return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0
	}
	let passwordFields = 0
	let oneTimeCodeFields = 0
	for (const input of Array.from(document.querySelectorAll('input'))) {
		if (!visible(input)) continue
		const autocomplete = (input.getAttribute('autocomplete') ?? '').toLowerCase()
		if (input.type === 'password' || /\bcurrent-password\b/.test(autocomplete)) {
			passwordFields += 1
			continue
		}
		const label = [input.name, input.id, input.getAttribute('aria-label') ?? ''].join(' ')
		if (/\bone-time-code\b/.test(autocomplete) || oneTime.test(label)) oneTimeCodeFields += 1
	}
	return { passwordFields, oneTimeCodeFields }
}

/** What {@link fieldFacts} returns: the facts `isCredentialField` reads. */
export interface ElementFieldFacts {
	readonly tag: string
	readonly type: string
	readonly autocomplete: string
	readonly name: string
	readonly id: string
	readonly label: string
	/** `checkbox`, `radio`, `select`, `file`, or `text`. */
	readonly kind: 'checkbox' | 'radio' | 'select' | 'file' | 'text'
	/** The page draws what the field holds as dots, as it would a password. */
	readonly dots?: boolean
}

/**
 * Marks each field that is or was a password box in this document, so a page's "show password"
 * control does not turn it into an ordinary field. Run on every new document; the app's pane runs
 * its own copy from the moment a page loads.
 */
// Serialised; keep it self-contained.
export function rememberSecretFields(noteEdits?: boolean): void {
	const w = window as unknown as { __namzuSecretFields?: true }
	if (w.__namzuSecretFields) return
	w.__namzuSecretFields = true
	const note = (element: unknown): void => {
		const input = element as HTMLInputElement | null
		if (input?.tagName === 'INPUT' && input.type === 'password') {
			if (!input.hasAttribute('data-namzu-secret')) input.setAttribute('data-namzu-secret', '')
		}
	}
	const watched = new WeakSet<Node>()
	const scan = (root: ParentNode): void => {
		for (const element of Array.from(root.querySelectorAll('*'))) {
			note(element)
			const inner = element.shadowRoot
			if (inner) {
				observe(inner)
				scan(inner)
			}
		}
	}
	const changed = (records: MutationRecord[]): void => {
		try {
			for (const record of records) {
				if (record.type === 'attributes') {
					const input = record.target as HTMLInputElement
					if (record.oldValue?.toLowerCase() === 'password' && input.tagName === 'INPUT') {
						input.setAttribute('data-namzu-secret', '')
					}
					continue
				}
				for (const node of Array.from(record.addedNodes)) {
					if (node.nodeType !== 1) continue
					note(node)
					const added = node as Element
					if (added.shadowRoot) {
						observe(added.shadowRoot)
						scan(added.shadowRoot)
					}
					scan(added)
				}
			}
		} catch {
			// One node that cannot be asked does not stop the rest; a field is marked as it is used.
		}
	}
	// A shadow tree is watched like the document: a change in it is not seen from outside.
	function observe(root: Document | ShadowRoot): void {
		if (watched.has(root)) return
		watched.add(root)
		try {
			new MutationObserver(changed).observe(root, {
				subtree: true,
				childList: true,
				attributeFilter: ['type'],
				attributeOldValue: true,
			})
		} catch {
			// A tree that cannot be observed is marked as its fields are used.
		}
	}
	const seek = (): void => {
		try {
			observe(document)
			scan(document)
		} catch {
			// One node that cannot be asked does not stop the page.
		}
	}
	const use = (event: Event): void => {
		try {
			const target = event.composedPath()[0] as Node | undefined
			note(target)
			// A tree attached after its host was looked at is found before a press can change it.
			const key = (event as KeyboardEvent).key
			if (event.type === 'pointerdown' || key === 'Enter' || key === ' ') seek()
			// What the person writes or chooses is noted on the control, until its form is sent or cleared.
			if (
				noteEdits !== false &&
				event.isTrusted &&
				(event.type === 'input' || event.type === 'change')
			) {
				;(target as Element).setAttribute?.('data-namzu-edited', '')
			}
		} catch {
			// The page's own handling of the event goes on.
		}
	}
	for (const type of ['pointerdown', 'keydown', 'focusin', 'input', 'change']) {
		window.addEventListener(type, use, true)
	}
	// A form sent or cleared holds nothing of theirs; one the page kept to itself still does.
	const settled = (event: Event): void => {
		const form = event.target as HTMLFormElement
		setTimeout(() => {
			try {
				// Kept by the page, only a search it ran is no longer a draft.
				const kept = event.defaultPrevented
				for (const control of Array.from(form.elements)) {
					const searched =
						event.type === 'submit' && (control as HTMLInputElement).type === 'search'
					if (!kept || searched) control.removeAttribute('data-namzu-edited')
				}
			} catch {
				// Left noted.
			}
		})
	}
	window.addEventListener('submit', settled, true)
	window.addEventListener('reset', settled, true)
	seek()
}

// Serialised; keep it self-contained.
export function fieldFacts(target: Element): ElementFieldFacts {
	// Text written on a label, or inside one, goes into the label's control.
	const owner = target.closest('input, select, textarea, button, a')
		? undefined
		: (target.closest('label') as HTMLLabelElement | null)?.control
	const el = owner ?? target
	const tag = el.tagName.toLowerCase()
	const input = el as HTMLInputElement
	let type = tag === 'input' ? (input.type || 'text').toLowerCase() : ''
	if (tag === 'input' && type === 'password' && !el.hasAttribute('data-namzu-secret')) {
		el.setAttribute('data-namzu-secret', '')
	}
	if (tag === 'input' && el.hasAttribute('data-namzu-secret')) type = 'password'
	const labels =
		'labels' in input && input.labels
			? Array.from(input.labels)
					.map((l) => l.textContent ?? '')
					.join(' ')
			: ''
	const label = [el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? '', labels]
		.join(' ')
		.trim()
	const role = el.getAttribute('role') ?? ''
	const kind: ElementFieldFacts['kind'] =
		type === 'checkbox' || role === 'checkbox' || role === 'switch'
			? 'checkbox'
			: type === 'radio' || role === 'radio'
				? 'radio'
				: tag === 'select'
					? 'select'
					: type === 'file'
						? 'file'
						: 'text'
	const style = window.getComputedStyle(el) as CSSStyleDeclaration & {
		webkitTextSecurity?: string
	}
	const dots = !!style.webkitTextSecurity && style.webkitTextSecurity !== 'none'
	return {
		tag,
		type,
		autocomplete: el.getAttribute('autocomplete') ?? '',
		name: el.getAttribute('name') ?? '',
		id: el.id ?? '',
		label,
		kind,
		...(dots ? { dots } : {}),
	}
}

// Serialised; keep it self-contained.
export function focusedFieldFacts(): ElementFieldFacts | null {
	let el: Element | null = document.activeElement
	while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
	if (!el || el === document.body) return null
	const tag = el.tagName.toLowerCase()
	const input = el as HTMLInputElement
	const type =
		tag !== 'input'
			? ''
			: el.hasAttribute('data-namzu-secret')
				? 'password'
				: (input.type || 'text').toLowerCase()
	return {
		tag,
		type,
		autocomplete: el.getAttribute('autocomplete') ?? '',
		name: el.getAttribute('name') ?? '',
		id: el.id ?? '',
		label: [el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? ''].join(' '),
		kind: 'text',
	}
}

/** A rectangle in viewport CSS pixels, as `getBoundingClientRect` reports it. */
export interface Rect {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/** {@link invisibleBoxes}' answer: the boxes and the page's scroll offset. */
export interface InvisibleBoxes {
	readonly scrollX: number
	readonly scrollY: number
	readonly boxes: readonly Rect[]
}

/**
 * Boxes of elements that are in the accessibility tree but that no one can
 * see: fully transparent (themselves or through an ancestor), text too small
 * to read, or text drawn in a transparent colour. Hidden-text prompt
 * injection lives here; `aria-hidden`, `display: none` and `visibility:
 * hidden` are already out of the tree.
 */
// Serialised; keep it self-contained.
export function invisibleBoxes(limit: number): InvisibleBoxes {
	const out: Rect[] = []
	const push = (el: Element): void => {
		const r = el.getBoundingClientRect()
		out.push({ x: r.x, y: r.y, width: r.width, height: r.height })
	}
	const walk = (el: Element, hiddenAbove: boolean): void => {
		if (out.length >= limit) return
		const style = getComputedStyle(el)
		const fontSize = Number.parseFloat(style.fontSize)
		const transparentText = /rgba\([^)]*,\s*0\)$/.test(style.color) || style.color === 'transparent'
		const hidden =
			hiddenAbove ||
			Number(style.opacity) === 0 ||
			(Number.isFinite(fontSize) && fontSize < 2) ||
			transparentText
		if (hidden) push(el)
		for (const child of Array.from(el.children)) walk(child, hidden && !transparentText)
	}
	if (document.body) walk(document.body, false)
	return { scrollX: window.scrollX, scrollY: window.scrollY, boxes: out }
}

/**
 * Start a clock of the last change to the page: a mutation observer that
 * stamps every change to the document. Run on every new document (an init
 * script) so a change made right after an action is not missed.
 */
// Serialised; keep it self-contained.
export function installMutationClock(): void {
	const w = window as unknown as { __namzuChangedAt?: number }
	if (w.__namzuChangedAt !== undefined) return
	w.__namzuChangedAt = performance.now()
	try {
		new MutationObserver(() => {
			w.__namzuChangedAt = performance.now()
		}).observe(document, {
			subtree: true,
			childList: true,
			attributes: true,
			characterData: true,
		})
	} catch {
		// A document that cannot be observed counts as still.
	}
}

/** Milliseconds since the page last changed; a large number when the clock was never started. */
// Serialised; keep it self-contained.
export function msSinceLastChange(): number {
	const w = window as unknown as { __namzuChangedAt?: number }
	return w.__namzuChangedAt === undefined ? 1e9 : performance.now() - w.__namzuChangedAt
}

/** Whether the page has anything to read yet: text, or a control. */
// Serialised; keep it self-contained.
export function hasVisibleContent(): boolean {
	const body = document.body
	if (!body) return false
	if (body.innerText.trim().length > 0) return true
	return body.querySelector('input, button, select, textarea, img, a[href]') !== null
}

/** What {@link valueFacts} returns. */
export interface ValueFacts {
	readonly kind: 'select' | 'checkbox' | 'radio' | 'file' | 'text' | 'other'
	readonly value?: string
	readonly options?: readonly string[]
	readonly selected?: readonly string[]
	readonly state: readonly string[]
}

/** The current value and state of one element, read from the page itself. */
// Serialised; keep it self-contained.
export function valueFacts(el: Element): ValueFacts {
	const tag = el.tagName.toLowerCase()
	const input = el as HTMLInputElement
	const type = tag === 'input' ? (input.type || 'text').toLowerCase() : ''
	const state: string[] = []
	const aria = (name: string): string | null => el.getAttribute(name)
	if (aria('aria-expanded') === 'true') state.push('expanded')
	if (aria('aria-pressed') === 'true') state.push('pressed')
	if (aria('aria-invalid') === 'true') state.push('invalid')
	if ((el as HTMLInputElement).disabled || aria('aria-disabled') === 'true') state.push('disabled')
	if ((el as HTMLInputElement).readOnly || aria('aria-readonly') === 'true') state.push('readonly')
	if ((el as HTMLInputElement).required || aria('aria-required') === 'true') state.push('required')
	const clip = (text: string): string => {
		const t = text.replace(/\s+/g, ' ').trim()
		return t.length > 500 ? `${t.slice(0, 499)}…` : t
	}
	if (tag === 'select') {
		const select = el as HTMLSelectElement
		const labels = Array.from(select.options).map((o) => clip(o.label || o.text))
		const chosen = Array.from(select.selectedOptions).map((o) => clip(o.label || o.text))
		return {
			kind: 'select',
			...(chosen.length > 0 ? { value: chosen.join(', ') } : {}),
			options: labels.slice(0, 200),
			selected: chosen,
			state,
		}
	}
	if (type === 'checkbox' || type === 'radio') {
		if (input.checked) state.push('checked')
		else if (input.indeterminate) state.push('mixed')
		return { kind: type, state }
	}
	const role = aria('role') ?? ''
	if (role === 'checkbox' || role === 'radio' || role === 'switch') {
		const checked = aria('aria-checked')
		if (checked === 'true') state.push('checked')
		else if (checked === 'mixed') state.push('mixed')
		return { kind: role === 'radio' ? 'radio' : 'checkbox', state }
	}
	if (type === 'file') {
		const names = Array.from(input.files ?? []).map((f) => f.name)
		return {
			kind: 'file',
			...(names.length > 0 ? { value: names.join(', ') } : {}),
			state,
		}
	}
	if (tag === 'input' || tag === 'textarea') {
		return {
			kind: 'text',
			...(input.value !== '' ? { value: clip(input.value) } : {}),
			state,
		}
	}
	const now = aria('aria-valuenow')
	if (now !== null) return { kind: 'other', value: clip(aria('aria-valuetext') ?? now), state }
	if ((el as HTMLElement).isContentEditable) {
		const text = clip((el as HTMLElement).innerText ?? '')
		return { kind: 'text', ...(text ? { value: text } : {}), state }
	}
	const text = clip((el as HTMLElement).innerText ?? el.textContent ?? '')
	return { kind: 'other', ...(text ? { value: text } : {}), state }
}

/**
 * Notes that the page was pressed, typed or scrolled by an input of the browser's own, not one a
 * script made. On a tab Namzu only reads, such an input is the person's.
 */
// Serialised; keep it self-contained.
export function notePersonInput(): void {
	const w = window as unknown as { __namzuPersonUsed?: boolean; __namzuPersonWatched?: true }
	if (w.__namzuPersonWatched) return
	w.__namzuPersonWatched = true
	const use = (event: Event): void => {
		if (event.isTrusted) w.__namzuPersonUsed = true
	}
	for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
		window.addEventListener(type, use, { capture: true, passive: true })
	}
}

// Serialised; keep it self-contained.
export function personUsedPage(): boolean {
	return (window as unknown as { __namzuPersonUsed?: boolean }).__namzuPersonUsed === true
}

/**
 * Whether this document holds something the person wrote or chose that loading another page would
 * lose. Only controls noted as edited count, so what a page fills in by itself does not.
 */
// Serialised; keep it self-contained.
export function holdsTypedInput(sending?: Element): boolean {
	// With a press that sends a form, what that form holds goes with it and is not counted.
	const owner = (sending?.closest('button') ?? sending) as HTMLInputElement | undefined
	const sent = owner ? (owner.form ?? owner.closest('form')) : null
	const named = !!sent && Array.from(sent.elements).some((one) => !!(one as HTMLInputElement).name)
	const roots: (Document | ShadowRoot)[] = [document]
	for (let index = 0; index < roots.length; index++) {
		const root = roots[index] as Document | ShadowRoot
		for (const element of Array.from(root.querySelectorAll('*'))) {
			if (element.shadowRoot) roots.push(element.shadowRoot)
			if (!element.hasAttribute('data-namzu-edited')) continue
			const control = element as HTMLInputElement
			if (
				sent &&
				control.form === sent &&
				!control.matches(':disabled') &&
				// A form that names none of its controls is sent by the page itself, all of it.
				(control.name || !named)
			) {
				continue
			}
			const tag = element.tagName
			if (tag === 'TEXTAREA' || tag === 'INPUT') {
				const input = element as HTMLInputElement
				if (input.type === 'checkbox' || input.type === 'radio') {
					if (input.checked !== input.defaultChecked) return true
				} else if (input.type === 'file') {
					if (input.files && input.files.length > 0) return true
					// A page may keep the default in step with what was typed, so what is there counts.
				} else if (input.value !== '' || input.value !== input.defaultValue) {
					return true
				}
			} else if (tag === 'SELECT') {
				const select = element as HTMLSelectElement
				const options = Array.from(select.options)
				const given = options.some((option) => option.defaultSelected)
				if (
					options.some(
						(option, at) =>
							option.selected !== (given || select.multiple ? option.defaultSelected : at === 0),
					)
				) {
					return true
				}
			} else if ((element.textContent ?? '').trim() !== '') {
				return true
			}
		}
	}
	return false
}

/** Whether pressing `element` leaves this page or clears what is typed on it. */
// Serialised; keep it self-contained.
export function leavesPage(
	element: Element,
	key?: boolean,
): 'link' | 'reset' | 'submit' | undefined {
	const link = element.closest('a[href], area[href]') as HTMLAnchorElement | null
	if (link) {
		const href = link.getAttribute('href') ?? ''
		const target = link.target.toLowerCase()
		if (
			target === '_blank' ||
			link.hasAttribute('download') ||
			/^\s*javascript:/i.test(href) ||
			// A move within this document loads nothing; the same address without a fragment loads it again.
			(link.href.includes('#') && link.href.split('#')[0] === location.href.split('#')[0])
		) {
			return undefined
		}
		return 'link'
	}
	const control = element.closest('button, input') as HTMLInputElement | null
	if (control?.type === 'reset') return control.form ? 'reset' : undefined
	const sends = (one: Element): boolean =>
		(one.tagName === 'BUTTON' && (one as HTMLButtonElement).type === 'submit') ||
		(one.tagName === 'INPUT' && /^(?:submit|image)$/.test((one as HTMLInputElement).type))
	const field = element as HTMLInputElement
	const button = control && sends(control) ? control : undefined
	// Enter in a one-line field sends its form as its first button does.
	const form = button?.form ?? (key && field.tagName === 'INPUT' ? field.form : null)
	if (!form) return undefined
	const pressed = button ?? Array.from(form.elements).find(sends)
	const given = (name: string): string | null =>
		pressed?.getAttribute(`form${name}`) ?? form.getAttribute(name)
	if (given('method')?.toLowerCase() === 'dialog') return undefined
	return given('target') === '_blank' ? undefined : 'submit'
}

/** What {@link controlFacts} returns about one control. */
export interface ControlFacts {
	readonly kind: 'button' | 'link' | 'field' | 'checkbox' | 'radio' | 'list' | 'item'
	/** What the page shows for the control. */
	readonly name: string
}

/**
 * The control an act is on, as the page shows it. A field's value is not read here: whether it may
 * be given is decided from {@link fieldFacts} of each.
 */
// Serialised; keep it self-contained.
export function controlFacts(element: Element): ControlFacts {
	const clip = (text: string | null | undefined): string =>
		(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
	// A label's own words: what a control inside it shows is not its name.
	const labelText = (label: Element): string => {
		const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
		let text = ''
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const parent = node.parentElement
			const inside = parent?.closest('select, textarea, button')
			if (!parent || (inside && label.contains(inside))) continue
			if (parent.checkVisibility?.() === false) continue
			text += node.textContent ?? ''
		}
		return text
	}
	// What the control says names it, looked up in its own tree.
	const referred = (el: Element): string => {
		const tree = el.getRootNode() as Partial<Document>
		return (el.getAttribute('aria-labelledby') ?? '')
			.split(/\s+/)
			.map((id) => (id ? (tree.getElementById?.(id)?.textContent ?? '') : ''))
			.join(' ')
	}
	const labelled = (el: Element): string => {
		const input = el as HTMLInputElement
		const labels = input.labels ? Array.from(input.labels).map(labelText).join(' ') : ''
		const by = referred(el)
		return clip(
			clip(labels) ||
				clip(el.getAttribute('aria-label')) ||
				clip(by) ||
				clip(el.getAttribute('placeholder')) ||
				clip(el.getAttribute('title')),
		)
	}
	const tag = element.tagName
	const input = element as HTMLInputElement
	const role = element.getAttribute('role') ?? ''
	const button = element.closest('button, [role="button"]')
	const link = element.closest('a[href], [role="link"]')
	let kind: ControlFacts['kind'] = 'item'
	let name = ''
	if (tag === 'INPUT' && /^(?:submit|button|reset|image)$/.test(input.type)) {
		kind = 'button'
		name = clip(input.value) || clip(input.alt) || labelled(element)
	} else if (tag === 'INPUT' && (input.type === 'checkbox' || input.type === 'radio')) {
		kind = input.type
		name = labelled(element)
	} else if (tag === 'SELECT' || role === 'listbox' || role === 'combobox') {
		kind = 'list'
		name = labelled(element)
	} else if (
		tag === 'INPUT' ||
		tag === 'TEXTAREA' ||
		(element as HTMLElement).isContentEditable ||
		role === 'textbox' ||
		role === 'searchbox'
	) {
		kind = 'field'
		name = labelled(element)
	} else {
		const control = button ?? link ?? element
		kind = button ? 'button' : link ? 'link' : 'item'
		// What is seen comes before what the page only tells a screen reader.
		name =
			clip((control as HTMLElement).innerText) ||
			clip(control.getAttribute('aria-label')) ||
			clip(referred(control)) ||
			clip(control.getAttribute('title')) ||
			clip(control.querySelector('img[alt]')?.getAttribute('alt'))
	}
	return { kind, name }
}

/** The controls of the form `element` belongs to that hold something, `element` itself left out. */
// Serialised; keep it self-contained.
export function formControls(element: Element, butItself: boolean): Element[] {
	const owner = (element.closest('button') ??
		element.closest('label')?.control ??
		element) as HTMLInputElement
	const form = owner.form ?? element.closest('form')
	if (!form) return []
	const out: Element[] = []
	// Where the form names its controls, only those are sent by it.
	const named = Array.from(form.elements).some((field) => !!(field as HTMLInputElement).name)
	for (const field of Array.from(form.elements)) {
		const input = field as HTMLInputElement
		const tag = field.tagName
		if (butItself && field === owner) continue
		if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') continue
		if (/^(?:hidden|submit|button|reset|image)$/.test(input.type) && tag === 'INPUT') continue
		if (input.matches(':disabled') || (named && !input.name)) continue
		if (input.type === 'checkbox' || input.type === 'radio') {
			if (!input.checked) continue
		} else if (input.type === 'file') {
			if (!input.files?.length) continue
		} else if (input.value === '') {
			continue
		}
		out.push(field)
		if (out.length >= 40) break
	}
	return out
}

/** What a control holds, as it would be sent. */
// Serialised; keep it self-contained.
export function heldValue(element: Element): string {
	const input = element as HTMLInputElement
	if (input.type === 'checkbox' || input.type === 'radio') return 'checked'
	if (input.type === 'file') {
		return Array.from(input.files ?? [])
			.map((file) => file.name)
			.join(', ')
	}
	if (element.tagName === 'SELECT') {
		return Array.from((element as HTMLSelectElement).selectedOptions)
			.map((option) => option.label || option.text)
			.join(', ')
	}
	return input.value ?? element.textContent ?? ''
}

/** The address a press on `element` takes what it sends to, or nothing where the page does not say. */
// Serialised; keep it self-contained.
export function sendsTo(element: Element, key?: boolean): string {
	const link = element.closest('a[href], area[href]') as HTMLAnchorElement | null
	if (link) return link.href
	const owner = (element.closest('button') ?? element) as HTMLButtonElement
	const form = owner.form ?? element.closest('form')
	if (!form) return ''
	// Enter in a field presses the form's first button, which may name another address.
	const sends = (one: Element): boolean =>
		(one.tagName === 'BUTTON' && (one as HTMLButtonElement).type === 'submit') ||
		(one.tagName === 'INPUT' && /^(?:submit|image)$/.test((one as HTMLInputElement).type))
	const pressed = sends(owner) || !key ? owner : Array.from(form.elements).find(sends)
	const given = pressed?.getAttribute('formaction') ?? form.getAttribute('action') ?? ''
	try {
		return new URL(given, document.baseURI).href
	} catch {
		return ''
	}
}

/**
 * Everything a press would send, to be compared and never shown: the address and every control's
 * whole value. With `but`, the control pressed or typed into is left out. Empty without a form.
 */
// Serialised; keep it self-contained.
export function submissionState(element: Element, but: boolean): string {
	const owner = (element.closest('button') ??
		element.closest('label')?.control ??
		element) as HTMLInputElement
	const form = owner.form ?? element.closest('form')
	if (!form) return ''
	const controls = Array.from(form.elements) as HTMLInputElement[]
	const named = controls.some((one) => !!one.name)
	const parts: unknown[] = [
		owner.getAttribute('formaction') ?? form.getAttribute('action') ?? '',
		form.getAttribute('method') ?? '',
		// Each button's own address, one of which Enter or a press goes by.
		controls.map((one) => one.getAttribute('formaction') ?? ''),
	]
	for (const field of controls) {
		if (but && field === owner) continue
		const tag = field.tagName
		if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') continue
		// A page keeps its own hidden values turning over; what a person could see is compared.
		if (tag === 'INPUT' && /^(?:hidden|submit|button|reset|image)$/.test(field.type)) continue
		if (field.matches(':disabled') || (named && !field.name)) continue
		if ((field.type === 'checkbox' || field.type === 'radio') && !field.checked) continue
		const value =
			field.type === 'file'
				? Array.from(field.files ?? [], (file) => `${file.name}:${file.size}`)
				: tag === 'SELECT'
					? Array.from((field as unknown as HTMLSelectElement).selectedOptions, (o) => o.value)
					: field.value
		parts.push([field.name, value])
	}
	return JSON.stringify(parts)
}

/** What a `select` shows now. */
// Serialised; keep it self-contained.
export function selectionOf(element: Element): string {
	const target =
		element.tagName === 'LABEL' ? ((element as HTMLLabelElement).control ?? element) : element
	const select = target as HTMLSelectElement
	// Which option each place holds is part of it: a list the page reorders is another list.
	return select.options
		? JSON.stringify(
				Array.from(select.options, (option) => [option.value, option.label, option.selected]),
			)
		: ''
}

/** Whether a list offers every value that is to be chosen; true for what is no list. */
// Serialised; keep it self-contained.
export function offersOptions(element: Element, values: string[]): boolean {
	const target =
		element.tagName === 'LABEL' ? ((element as HTMLLabelElement).control ?? element) : element
	if (target.tagName !== 'SELECT') return true
	if (target.matches(':disabled') || target.checkVisibility?.() === false) return false
	const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim()
	const options = Array.from((target as HTMLSelectElement).options)
	return values.every((value) =>
		options.some(
			(option) =>
				!option.matches(':disabled') &&
				(option.value === value || spaced(option.label) === spaced(value)),
		),
	)
}

/**
 * Chooses options in one step of the page, only while the list still shows what it showed when the
 * choice was made, so what the person picks meanwhile is never written over.
 */
// Serialised; keep it self-contained.
export function chooseOptions(
	element: Element,
	wanted: { values: string[]; labelsOnly: boolean; before: string },
): 'chosen' | 'changed' | 'missing' | 'unfit' {
	const target =
		element.tagName === 'LABEL' ? ((element as HTMLLabelElement).control ?? element) : element
	const select = target as HTMLSelectElement
	if (select.tagName !== 'SELECT' || select.matches(':disabled')) return 'unfit'
	if (select.checkVisibility?.() === false) return 'unfit'
	const options = Array.from(select.options)
	const shown = JSON.stringify(
		options.map((option) => [option.value, option.label, option.selected]),
	)
	if (shown !== wanted.before) return 'changed'
	const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim()
	const picked: HTMLOptionElement[] = []
	for (const value of wanted.values) {
		const option = options.find(
			(one) =>
				!one.matches(':disabled') &&
				((!wanted.labelsOnly && one.value === value) || spaced(one.label) === spaced(value)),
		)
		if (!option) return 'missing'
		picked.push(option)
		if (!select.multiple) break
	}
	if (select.multiple) {
		for (const option of options) option.selected = picked.includes(option)
	} else if (picked[0]) {
		picked[0].selected = true
	}
	select.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
	select.dispatchEvent(new Event('change', { bubbles: true }))
	return 'chosen'
}

/**
 * The element at a point of this document, through every open shadow root; null where nothing is.
 * A frame is returned as its own element, for the caller to go into.
 */
export function elementAtPoint([x, y]: [number, number]): Element | null {
	let element = document.elementFromPoint(x, y)
	while (element?.shadowRoot) {
		const inner = element.shadowRoot.elementFromPoint(x, y)
		if (!inner || inner === element) break
		element = inner
	}
	return element
}

/**
 * Where a frame element's own document starts, in the pixels of the document that holds it, and how
 * large one of its pixels is drawn there.
 */
export function frameContentStart(frame: Element): {
	x: number
	y: number
	scaleX: number
	scaleY: number
} {
	const box = frame.getBoundingClientRect()
	const style = getComputedStyle(frame)
	const { offsetWidth, offsetHeight } = frame as HTMLElement
	// A box of a fraction of a pixel is not a scale.
	const scale = (drawn: number, laid: number) =>
		laid > 0 && Math.abs(drawn / laid - 1) > 0.01 ? drawn / laid : 1
	const scaleX = scale(box.width, offsetWidth)
	const scaleY = scale(box.height, offsetHeight)
	return {
		x: box.left + (frame.clientLeft + Number.parseFloat(style.paddingLeft || '0')) * scaleX,
		y: box.top + (frame.clientTop + Number.parseFloat(style.paddingTop || '0')) * scaleY,
		scaleX,
		scaleY,
	}
}

/** The control a press on this element reaches: the button, field or link around it, or its label's. */
export function controlAround(element: Element): Element {
	let node: Element | null = element
	while (node) {
		const found = node.closest('button, input, a[href], area[href], label')
		if (found) return (found as HTMLLabelElement).control ?? found
		node = (node.getRootNode() as ShadowRoot).host ?? null
	}
	return element
}

/** The nearest element that holds both, where a press on one released on the other is a click. */
export function holdsBoth(from: Element, to: Node): Element | null {
	let node: Element | null = from
	while (node && !node.contains(to)) {
		node = node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null
	}
	return node
}
