// A drawn diagram is markup made from what a model wrote, so only shapes and words of it reach the
// page: an allow list of SVG, no links, no pictures, no animation, nothing fetched and no style
// rule that reaches past the drawing.

const ELEMENTS = new Set(
	[
		'svg g path rect circle ellipse line polyline polygon text tspan textPath title desc',
		'defs marker clipPath mask pattern linearGradient radialGradient stop symbol use style',
		'filter feDropShadow feGaussianBlur feOffset feMerge feMergeNode feFlood feComposite',
		'feColorMatrix feBlend',
	]
		.join(' ')
		.split(' '),
)

const DROPPED_ATTRIBUTES = new Set(['target', 'tabindex', 'href', 'xlink:href', 'src', 'xml:base'])

/** A style or a paint may point only at something inside the same drawing. */
function withoutOutsideUrls(value: string): string {
	return (
		value
			// An escape could spell what the next rules look for.
			.replace(/\\/g, '-')
			.replace(/\burl\((?!\s*["']?#)/gi, 'url-blocked(')
			.replace(/(?:-webkit-)?(?:image-set|image|cross-fade|src)\(/gi, 'url-blocked(')
	)
}

/** The rules of the drawing's own style sheet that are about the drawing and nothing else. */
function ownRules(css: string, id: string): string {
	const sheet = new CSSStyleSheet()
	try {
		sheet.replaceSync(css)
	} catch {
		return ''
	}
	const root = `#${id}`
	const own = (selector: string): boolean => {
		const one = selector.trim()
		if (!one.startsWith(root) || /[+~]/.test(one)) return false
		const next = one.charAt(root.length)
		return next === '' || ' .:[>'.includes(next)
	}
	const kept: string[] = []
	for (const rule of sheet.cssRules) {
		if (rule instanceof CSSStyleRule) {
			if (!rule.selectorText.split(',').every(own)) continue
			if (/^(?:fixed|sticky)$/.test(rule.style.position)) rule.style.removeProperty('position')
			kept.push(rule.cssText)
		} else if (rule instanceof CSSKeyframesRule) kept.push(rule.cssText)
	}
	return withoutOutsideUrls(kept.join('\n'))
}

function assertNoWords(removed: Element): void {
	if (removed.textContent?.trim()) throw new Error('Words of this diagram could not be drawn.')
}

function clean(element: Element, id: string): void {
	for (const attribute of [...element.attributes]) {
		const name = attribute.name.toLowerCase()
		const inner = name.endsWith('href') && element.localName === 'use'
		if (name.startsWith('on') || (DROPPED_ATTRIBUTES.has(name) && !inner))
			element.removeAttributeNode(attribute)
		else if (inner && !attribute.value.trim().startsWith('#'))
			element.removeAttributeNode(attribute)
		else if (/\\|url\(|image|src\(/i.test(attribute.value))
			attribute.value = withoutOutsideUrls(attribute.value)
	}
	for (const child of [...element.children]) {
		// A link's words stay; the link does not. A `switch` holds a label's plain words beside the
		// HTML form of it, which is removed: as a group it shows every line of them, not the first.
		if (child.localName === 'a' || child.localName === 'switch') {
			const choice = child.localName === 'switch'
			const plain = choice && !!child.querySelector('text')
			// Words that stand only in the HTML form would be lost without a sign of it.
			if (choice && !plain) assertNoWords(child)
			const group = element.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g')
			group.append(...child.childNodes)
			if (plain) group.setAttribute('data-plain-words', '')
			child.replaceWith(group)
			clean(group, id)
		} else if (child.localName === 'foreignObject') {
			if (element.localName !== 'g' || !element.hasAttribute('data-plain-words'))
				assertNoWords(child)
			child.remove()
		} else if (!ELEMENTS.has(child.localName)) child.remove()
		else if (child.localName === 'style') child.textContent = ownRules(child.textContent ?? '', id)
		else clean(child, id)
	}
}

/** The drawing with everything that is not a shape or a word taken out of it, in place. */
export function cleanDrawing(svg: SVGSVGElement): SVGSVGElement {
	clean(svg, svg.id)
	// Overrides of reading direction could make a label say something other than what it holds.
	const walker = svg.ownerDocument.createTreeWalker(svg, NodeFilter.SHOW_TEXT)
	for (let node = walker.nextNode(); node; node = walker.nextNode())
		if (node.nodeValue) node.nodeValue = node.nodeValue.replace(/[\u202d\u202e]/g, '\ufffd')
	return svg
}
