/**
 * What is left of a document's markup once it is drawn. The frame already cannot reach the network
 * or the app; this removes what has no business in a drawn document either, so a page that gets
 * past one layer meets the next.
 */

const REMOVED = new Set([
	'script',
	'iframe',
	'frame',
	'frameset',
	'object',
	'embed',
	'applet',
	'link',
	'meta',
	'form',
	'base',
	'input',
	'button',
	'textarea',
	'select',
	'audio',
	'video',
	'source',
	'track',
])

const LINK_ATTRS = new Set([
	'href',
	'src',
	'xlink:href',
	'srcset',
	'action',
	'formaction',
	'poster',
	'background',
])

/** An address that stays on the page: a fragment, or data held in the file itself. */
export function isLocalAddress(value: string): boolean {
	const v = value.trim().toLowerCase()
	return v.startsWith('#') || v.startsWith('data:image/') || v.startsWith('blob:')
}

/** Walks `root`, removing scripts, event handlers and every address that leaves the document. */
export function sanitizeTree(root: Element): void {
	const doomed: Element[] = []
	const visit = (element: Element) => {
		if (REMOVED.has(element.tagName.toLowerCase())) {
			doomed.push(element)
			return
		}
		for (const attribute of Array.from(element.attributes)) {
			const name = attribute.name.toLowerCase()
			// A link may only point inside the page: a data address in `href` would navigate the frame
			// to a document of the file's own making.
			const onlyFragment = name === 'href' || name === 'xlink:href'
			const allowed = onlyFragment
				? element.tagName.toLowerCase() !== 'a' && isLocalAddress(attribute.value)
					? true
					: attribute.value.trim().startsWith('#')
				: isLocalAddress(attribute.value)
			if (name.startsWith('on') || (LINK_ATTRS.has(name) && !allowed))
				element.removeAttribute(attribute.name)
			else if (name === 'target') element.removeAttribute(attribute.name)
			else if (name === 'style' && /url\s*\(\s*['"]?\s*(?!data:|blob:|#)/i.test(attribute.value))
				element.removeAttribute(attribute.name)
		}
		for (const child of Array.from(element.children)) visit(child)
	}
	visit(root)
	for (const element of doomed) element.parentNode?.removeChild(element)
}

const SIMPLE_TAGS = new Set([
	'p',
	'br',
	'strong',
	'b',
	'em',
	'i',
	'u',
	's',
	'sub',
	'sup',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'ul',
	'ol',
	'li',
	'table',
	'thead',
	'tbody',
	'tr',
	'td',
	'th',
	'blockquote',
	'img',
	'span',
	'div',
	'a',
])

/**
 * Rebuilds `source`'s content inside `target` using only a short list of plain tags. A tag outside the
 * list is replaced by its text; links become plain text; a picture stays only if its data is in the file.
 */
export function copySimple(source: Element, target: Element, doc: Document): void {
	for (let node = source.firstChild; node; node = node.nextSibling) {
		if (node.nodeType === 3) {
			target.appendChild(doc.createTextNode(node.textContent ?? ''))
			continue
		}
		if (node.nodeType !== 1) continue
		const element = node as Element
		const tag = element.tagName.toLowerCase()
		if (REMOVED.has(tag) || tag === 'style') continue
		if (!SIMPLE_TAGS.has(tag)) {
			copySimple(element, target, doc)
			continue
		}
		if (tag === 'a') {
			const span = doc.createElement('span')
			copySimple(element, span, doc)
			target.appendChild(span)
			continue
		}
		const copy = doc.createElement(tag)
		if (tag === 'img') {
			const src = element.getAttribute('src') ?? ''
			if (!src.toLowerCase().startsWith('data:image/')) continue
			copy.setAttribute('src', src)
			copy.setAttribute('alt', element.getAttribute('alt') ?? '')
		} else if (
			(tag === 'td' || tag === 'th') &&
			/^\d+$/.test(element.getAttribute('colspan') ?? '')
		)
			copy.setAttribute('colspan', element.getAttribute('colspan') as string)
		copySimple(element, copy, doc)
		target.appendChild(copy)
	}
}
