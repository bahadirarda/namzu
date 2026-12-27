// Test support: a page made of plain objects, enough for React to draw into. What a press or a key
// does is called on what React put there; nothing here needs a browser.
import { vi } from 'vitest'

export class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	attributes = new Map<string, string>()
	style = { setProperty() {} }
	nodeValue = ''
	value = ''
	scrollTop = 0
	nodeName: string
	tagName: string
	constructor(
		tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get children() {
		return this.childNodes.filter((child) => child.nodeType === 1)
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	get nextSibling() {
		const siblings = this.parentNode?.childNodes ?? []
		return siblings[siblings.indexOf(this) + 1] ?? null
	}
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		for (const child of this.childNodes) child.parentNode = null
		this.childNodes = []
		this.nodeValue = value
	}
	appendChild(child: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value)
	}
	removeAttribute(name: string) {
		this.attributes.delete(name)
	}
	getBoundingClientRect() {
		return { top: 0, bottom: 0, height: 0 }
	}
	setSelectionRange() {}
	focus() {}
	addEventListener() {}
	removeEventListener() {}
}

type Handler = (...args: unknown[]) => void
export type Props = Record<string, Handler> & { disabled?: boolean; value?: string }

export const reactProps = (node: MemoryNode) =>
	Object.entries(node).find(([key]) => key.startsWith('__reactProps'))?.[1] as Props

export const all = (node: MemoryNode): MemoryNode[] => [node, ...node.childNodes.flatMap(all)]

/** Stands the page up as the window's globals and answers its body. `vi.unstubAllGlobals` ends it. */
export function installMemoryPage(): MemoryNode {
	const view = {
		HTMLIFrameElement: class {},
		HTMLElement: class {},
		setTimeout,
		clearTimeout,
		addEventListener() {},
		removeEventListener() {},
	}
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
		createElement: (tag: string) => new MemoryNode(tag, document),
		createElementNS: (_namespace: string, tag: string) => new MemoryNode(tag, document),
		createTextNode: (text: string) => {
			const node = new MemoryNode('#text', document, 3)
			node.nodeValue = text
			return node
		},
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('document', document)
	vi.stubGlobal('Element', MemoryNode)
	vi.stubGlobal('HTMLElement', MemoryNode)
	return new MemoryNode('div', document)
}
