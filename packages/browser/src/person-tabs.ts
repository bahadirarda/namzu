/**
 * What reading a page the person opened keeps back, on top of what the host keeps back on its own
 * pages. Nothing here changes the page: it decides what of the read tree is passed on and what a
 * picture covers.
 */

import type { Page } from 'playwright-core'
import { isCredentialField } from './classifier.js'
import { type ElementFieldFacts, fieldFacts } from './page-scripts.js'
import { type AriaNode, locateRef } from './snapshot.js'

/** `autocomplete` tokens a page puts on a field that takes payment-card details. */
const CARD_TOKENS = /(?:^|\s)cc-(?:number|csc|exp|exp-month|exp-year)(?:\s|$)/i

/** A password, a one-time code, a card detail, or a field the page draws as dots. */
export function isHiddenPersonField(facts: ElementFieldFacts): boolean {
	return isCredentialField(facts) || CARD_TOKENS.test(facts.autocomplete) || facts.dots === true
}

/** The same fields as one selector, for a picture: it covers every match, however many there are. */
export const HIDDEN_FIELD_SELECTOR = [
	'input[type="password" i]',
	// One that was a password box in this document, shown as text since.
	'input[data-namzu-secret]',
	...['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc', 'cc-exp'].map(
		(token) => `[autocomplete*="${token}" i]`,
	),
].join(', ')

/** The origin of a page: a web page's own, `file://` for a local file, empty for anything else. */
export function pageOrigin(url: string): string {
	try {
		const parsed = new URL(url)
		if (parsed.protocol === 'file:') return 'file://'
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
		// As the tool writes an origin: a host name's closing dot is not part of it.
		return parsed.origin.replace(/\.(?=(?::\d+)?$)/, '')
	} catch {
		return ''
	}
}

const VALUE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton', 'listbox', 'slider'])

const ASK_MS = 2000

const HIDDEN = '[value hidden]'

/**
 * Whether the frame element behind `ref` shows a document of another origin than the one that holds
 * it. The element itself is asked: a page is given no document for such a frame.
 */
async function foreignFrame(page: Page, ref: string): Promise<boolean> {
	try {
		return await locateRef(page, ref).evaluate(
			(element) => !(element as HTMLIFrameElement).contentDocument,
			undefined,
			{ timeout: ASK_MS },
		)
	} catch {
		return true
	}
}

async function hiddenValue(page: Page, ref: string): Promise<boolean> {
	try {
		const facts = await locateRef(page, ref).evaluate(fieldFacts, undefined, { timeout: ASK_MS })
		return isHiddenPersonField(facts)
	} catch {
		// A field that cannot be asked about is hidden.
		return true
	}
}

/** A field's node with nothing of what it holds: no text, and no chosen option. */
function emptied(node: AriaNode): AriaNode {
	const children = node.children
		?.filter((child): child is AriaNode => typeof child !== 'string')
		.map((child) => {
			const { selected: _selected, ...rest } = child
			return emptied({ ...rest, ...(child.text ? { text: HIDDEN } : {}) })
		})
	return { ...node, ...(node.text ? { text: HIDDEN } : {}), ...(children ? { children } : {}) }
}

/**
 * The tree of a person's page as it may be passed on: the contents of a frame from another origin
 * are left out, and a hidden field has neither its value nor its chosen option, so no later search,
 * diff or render can meet them. With `frames` false, as on the agent's own tabs that hold the
 * person's sign-ins, frames stay and only the fields are emptied.
 */
export async function personTree(
	page: Page,
	nodes: readonly (string | AriaNode)[],
	{ frames = true }: { frames?: boolean } = {},
): Promise<(string | AriaNode)[]> {
	const walk = async (item: string | AriaNode): Promise<string | AriaNode> => {
		if (typeof item === 'string') return item
		if (frames && item.role === 'iframe' && item.ref && (await foreignFrame(page, item.ref))) {
			return { ...item, children: [] }
		}
		// A field with no ref (one that takes no pointer) cannot be asked about, so it is hidden.
		// A field a page dresses as a button still carries what it holds.
		const holds = VALUE_ROLES.has(item.role) || (item.role === 'button' && item.text !== undefined)
		if (holds && (!item.ref || (await hiddenValue(page, item.ref)))) {
			return emptied(item)
		}
		return item.children ? { ...item, children: await Promise.all(item.children.map(walk)) } : item
	}
	return Promise.all(nodes.map(walk))
}
