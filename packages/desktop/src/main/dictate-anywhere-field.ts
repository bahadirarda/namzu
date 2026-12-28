/**
 * Speaking while one of Namzu's own windows has the keyboard: its field is asked what it is, and the
 * words are inserted into it as an input method would, never as key presses.
 */
import type { OwnDictationField } from './dictate-anywhere.js'

/** A world of its own, so that no page can see or change what is kept between the two questions. */
const WORLD = 1_719

interface Page {
	executeJavaScriptInIsolatedWorld(
		world: number,
		scripts: readonly { code: string }[],
	): Promise<unknown>
	insertText(text: string): Promise<void>
	/** The frame that has the keyboard, the page's own or one inside it. */
	focusedFrame?: { executeJavaScript(code: string): Promise<unknown> } | null
}

/** The element that has the keyboard, through open shadow roots and the frames a page can read. */
const DEEPEST = `() => {
	let field = document.activeElement
	while (field) {
		const inner = field.shadowRoot?.activeElement ?? field.contentDocument?.activeElement
		if (!inner) break
		field = inner
	}
	return field
}`

/**
 * Keeps the focused field and says what kind it is: `text`, `password`, `terminal` or `none`, or
 * `frame` for a frame of another site, which the page around it cannot look into.
 */
export const OWN_FIELD_SCRIPT = `(() => {
	const field = (${DEEPEST})()
	globalThis.namzuDictationField = undefined
	if (!field || field === field.ownerDocument.body) return 'none'
	if (field.closest('.xterm')) return 'terminal'
	const tag = field.tagName
	if (tag === 'IFRAME' || tag === 'FRAME') return 'frame'
	const type = tag === 'INPUT' ? field.type : undefined
	if (type === 'password') return 'password'
	const typed = tag === 'TEXTAREA' || ['text', 'search', 'url', 'email', 'tel'].includes(type)
	if (!(typed ? !field.readOnly && !field.disabled : field.isContentEditable)) return 'none'
	globalThis.namzuDictationField = field
	// One message box is the same element for every conversation of a window.
	globalThis.namzuDictationOwner = field.getAttribute('data-draft-owner')
	return 'text'
})()`

/**
 * Whether the kept field still has the keyboard and still holds the same conversation's words, and
 * the two characters before its caret.
 */
export const OWN_PLACE_SCRIPT = `(() => {
	const field = globalThis.namzuDictationField
	if (!field || !field.isConnected || (${DEEPEST})() !== field) return { same: false }
	if (field.type === 'password') return { same: false }
	if (field.getAttribute('data-draft-owner') !== globalThis.namzuDictationOwner) return { same: false }
	if (typeof field.selectionStart === 'number')
		return { same: true, before: field.value.slice(Math.max(0, field.selectionStart - 2), field.selectionStart) }
	const selection = field.getRootNode?.()?.getSelection?.() ?? field.ownerDocument.getSelection()
	if (!selection || !selection.rangeCount) return { same: true }
	const chosen = selection.getRangeAt(0)
	const range = field.ownerDocument.createRange()
	range.selectNodeContents(field)
	range.setEnd(chosen.startContainer, chosen.startOffset)
	return { same: true, before: range.toString().slice(-2) }
})()`

/** Asked of the focused frame itself: whether a password field has the keyboard in it. */
export const FRAME_PASSWORD_SCRIPT = `(() => {
	const field = (${DEEPEST})()
	return field?.tagName === 'INPUT' && field.type === 'password'
})()`

async function framed(page: Page): Promise<'password' | 'none'> {
	const secret = await page.focusedFrame
		?.executeJavaScript(FRAME_PASSWORD_SCRIPT)
		.catch(() => false)
	return secret === true ? 'password' : 'none'
}

const KINDS = ['text', 'password', 'terminal', 'none'] as const

/**
 * The field of a Namzu window that has the keyboard now. `stillHere` says whether that window and
 * page still have it: a page keeps its focused element after the keyboard has left the window.
 */
export async function ownDictationField(
	page: Page,
	stillHere: () => boolean,
): Promise<OwnDictationField> {
	const ask = (code: string) => page.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])
	const said = await ask(OWN_FIELD_SCRIPT).catch(() => 'none')
	const answered = said === 'frame' ? await framed(page) : said
	return {
		kind: KINDS.find((kind) => kind === answered) ?? 'none',
		async place() {
			const place = (await ask(OWN_PLACE_SCRIPT)) as {
				same?: unknown
				before?: unknown
			} | null
			return {
				same: place?.same === true && stillHere(),
				...(typeof place?.before === 'string' ? { before: place.before } : {}),
			}
		},
		insert: (text) => page.insertText(text),
	}
}
