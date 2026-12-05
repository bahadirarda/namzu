/** How a page turns XML text into a tree; the tests bring their own. */
export type XmlParser = (text: string) => Document

export const browserParser: XmlParser = (text) => {
	const doc = new DOMParser().parseFromString(text, 'application/xml')
	if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('Not valid XML.')
	return doc
}

/** Descendants whose name (without a prefix) is `name`. */
export function all(node: Element | Document, name: string): Element[] {
	const found: Element[] = []
	const list = node.getElementsByTagName('*')
	for (let index = 0; index < list.length; index += 1) {
		const element = list[index] as Element
		if (localName(element) === name) found.push(element)
	}
	return found
}

export function localName(element: Element): string {
	const name = element.localName || element.tagName
	const colon = name.indexOf(':')
	return colon === -1 ? name : name.slice(colon + 1)
}

/** Direct children named `name` (without a prefix). */
export function children(node: Element, name?: string): Element[] {
	const found: Element[] = []
	for (let child = node.firstChild; child; child = child.nextSibling) {
		if (child.nodeType === 1 && (!name || localName(child as Element) === name))
			found.push(child as Element)
	}
	return found
}

export function child(node: Element | undefined, name: string): Element | undefined {
	return node ? children(node, name)[0] : undefined
}

/** An attribute by name without its prefix ('id' finds r:id). */
export function attr(element: Element | undefined, name: string): string | undefined {
	if (!element) return undefined
	const direct = element.getAttribute(name)
	if (direct !== null && direct !== undefined && direct !== '') return direct
	for (let index = 0; index < element.attributes.length; index += 1) {
		const item = element.attributes[index] as Attr
		const full = item.name
		if (full === name || full.endsWith(`:${name}`)) return item.value
	}
	return undefined
}

/** An attribute that carries a prefix ('r:id'), never a plain one with the same local name. */
export function prefixedAttr(element: Element | undefined, name: string): string | undefined {
	if (!element) return undefined
	for (let index = 0; index < element.attributes.length; index += 1) {
		const item = element.attributes[index] as Attr
		if (item.name.endsWith(`:${name}`)) return item.value
	}
	return undefined
}
