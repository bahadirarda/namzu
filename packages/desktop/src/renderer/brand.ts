import {
	DEFAULT_PRODUCT_NAME,
	type ResolvedBrand,
	brandAboutLines,
	brandText,
	brandName as nameOf,
} from '@namzu/sdk/brand/text'

/**
 * The brand in the window. Main reads the pack once at start and the preload hands it over; this file is
 * the one place the renderer asks what the product is called, which colour it wears, and rewrites the
 * remaining words of the interface (a demo-grade layer, see {@link installBrandTextLayer}).
 */

export type { ResolvedBrand }

/** The brand main gave this window, or none. */
export function readBrand(
	win: { namzu?: { brand?: ResolvedBrand | null } } | undefined = typeof window === 'undefined'
		? undefined
		: window,
): ResolvedBrand | null {
	return win?.namzu?.brand ?? null
}

export const productName = (brand: ResolvedBrand | null = readBrand()): string => nameOf(brand)
export const productShortName = (brand: ResolvedBrand | null = readBrand()): string =>
	brand?.shortName ?? DEFAULT_PRODUCT_NAME
export const brandWords = (text: string, brand: ResolvedBrand | null = readBrand()): string =>
	brandText(text, brand)
export const aboutLines = (brand: ResolvedBrand | null = readBrand()): string[] =>
	brandAboutLines(brand)

/** The colour variables a brand sets; none without an accent. */
export function accentVariables(brand: ResolvedBrand | null): Record<string, string> {
	if (!brand?.accent) return {}
	return {
		'--primary': brand.accent,
		'--ring': brand.accent,
		'--primary-foreground': brand.accentText ?? '#ffffff',
	}
}

/** Put the accent on the page and the name in the title. Without a brand it changes nothing. */
export function applyBrandTheme(doc: Document, brand: ResolvedBrand | null): void {
	if (!brand) return
	for (const [name, value] of Object.entries(accentVariables(brand)))
		doc.documentElement.style.setProperty(name, value)
	doc.documentElement.dataset.brand = brand.packId ?? 'local'
	doc.title = brand.productName
}

/** Where the text layer never reaches: what a person wrote or runs, code, paths and the conversation. */
export const BRAND_SKIP =
	'textarea, input, select, [contenteditable], pre, code, kbd, samp, script, style, .xterm, [data-brand-skip], [data-message-role], [data-message-phase], .transcript, .normal-transcript, .pal-chat-transcript, [data-thread-item], .sidebar-thread-item, .cm-editor, .monaco-editor, .file-text-preview, .file-source, .file-editor, .file-breadcrumb, .changes-diff-body, .document-preview'
const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt', 'aria-description'] as const

interface Rewritten {
	text: WeakMap<Node, string>
}

const FORM_FIELD = /^(?:textarea|input|select)$/i

/** A form field's own label (its placeholder, its name for a screen reader) is the interface's words, though what is typed in it is not. */
const isFormField = (element: Element): boolean =>
	FORM_FIELD.test(element.tagName ?? (element as { tag?: string }).tag ?? '')

function skipped(node: Node): boolean {
	const element = node.nodeType === 1 ? (node as Element) : node.parentElement
	if (!element) return false
	if (node.nodeType === 1 && isFormField(element))
		return element.parentElement?.closest(BRAND_SKIP) != null
	return element.closest(BRAND_SKIP) != null
}

function rewriteNode(node: Node, brand: ResolvedBrand, seen: Rewritten): void {
	if (node.nodeType === 3) {
		const text = node as Text
		if (seen.text.get(text) === text.data) return
		const next = brandText(text.data, brand)
		if (next !== text.data) {
			text.data = next
			seen.text.set(text, next)
		}
		return
	}
	if (node.nodeType !== 1) return
	const element = node as Element
	// Do not enter what a person wrote or runs; a form field's labels are still the interface's.
	const field = isFormField(element)
	if (element.matches(BRAND_SKIP) && !field) return
	for (const name of ATTRIBUTES) {
		const value = element.getAttribute(name)
		if (value) {
			const next = brandText(value, brand)
			if (next !== value) element.setAttribute(name, next)
		}
	}
	if (field) return
	for (const child of Array.from(element.childNodes)) rewriteNode(child, brand, seen)
}

/** Rewrite the text nodes and the labels under a node, once. Exported for tests. */
export function rewriteTree(
	root: Node,
	brand: ResolvedBrand,
	seen: Rewritten = { text: new WeakMap() },
): void {
	if (skipped(root)) return
	rewriteNode(root, brand, seen)
}

/**
 * The rest of the interface's words. There is no string table behind ~600 literal "Namzu" in the renderer, so
 * until they become a token this layer rewrites the name in visible text, tooltips and labels as the DOM
 * changes. It never enters the conversation, the composer, code, a terminal, a thread's title or an input,
 * and it leaves paths, packages and commands alone (see `brandText`). Returns a stop function.
 */
export function installBrandTextLayer(doc: Document, brand: ResolvedBrand | null): () => void {
	if (!brand || brand.productName === DEFAULT_PRODUCT_NAME) return () => undefined
	const seen: Rewritten = { text: new WeakMap() }
	const pending = new Set<Node>()
	let scheduled = false
	const flush = () => {
		scheduled = false
		const nodes = [...pending]
		pending.clear()
		for (const node of nodes) if (node.isConnected) rewriteTree(node, brand, seen)
	}
	const schedule = (node: Node) => {
		pending.add(node)
		if (!scheduled) {
			scheduled = true
			queueMicrotask(flush)
		}
	}
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			if (record.type === 'childList') for (const added of record.addedNodes) schedule(added)
			else if (record.type === 'characterData') schedule(record.target)
			else if (record.type === 'attributes') schedule(record.target)
		}
	})
	rewriteTree(doc.body, brand, seen)
	observer.observe(doc.body, {
		subtree: true,
		childList: true,
		characterData: true,
		attributes: true,
		attributeFilter: [...ATTRIBUTES],
	})
	return () => observer.disconnect()
}

/** Everything the window does for a brand, once, before the first render. */
export function startBrand(
	doc: Document = document,
	brand: ResolvedBrand | null = readBrand(),
): () => void {
	applyBrandTheme(doc, brand)
	return installBrandTextLayer(doc, brand)
}
