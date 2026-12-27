/**
 * What the person's pointing reads from a page of the Browser pane: the element under a point, and a
 * picture of the page or of a part of it. The scripts run in the pane's isolated world, which shares
 * the page's document and none of its JavaScript. No script here reads what a field holds, so a
 * password never leaves its page; one a page has made visible is painted out of the picture.
 */
import type { NativeImage, Rectangle, WebContents, WebFrameMain, nativeImage } from 'electron'
import type { PageElement } from '../shared/page-context.js'

/** The isolated world of the pane's own scripts. */
export const PANE_WORLD = 1001

/** How much of the page around a picked element its picture shows, in the page's own pixels. */
const AROUND = 80
/** The longest side of an element's picture. */
const ELEMENT_PICTURE_MAX = 1200

export type ImageMaker = Pick<typeof nativeImage, 'createFromBuffer' | 'createFromBitmap'>

export interface PageBox {
	x: number
	y: number
	width: number
	height: number
}

/** What the pointer is over, for the highlight. */
export interface PagePointed extends PageBox {
	label: string
}

/** Shared by the scripts below; written as page code. */
const HELPERS = `
	// A page scaled or panned inside its view (a phone's layout, a pinch) is drawn apart from where it
	// is laid out. Points come in and boxes go out as drawn.
	const visual = window.visualViewport || { scale: 1, offsetLeft: 0, offsetTop: 0 }
	const laidX = (x) => x / visual.scale + visual.offsetLeft
	const laidY = (y) => y / visual.scale + visual.offsetTop
	const drawn = (box) => ({
		x: (box.x - visual.offsetLeft) * visual.scale,
		y: (box.y - visual.offsetTop) * visual.scale,
		width: box.width * visual.scale,
		height: box.height * visual.scale,
	})
	// A field that holds a password or a one-time code, or did: the page may say so by its type, by
	// what it asks to be filled with, or by the mark the pane put on it.
	const secretField = (node) =>
		node.localName === 'input' &&
		(node.hasAttribute('data-namzu-secret') ||
			(node.getAttribute('type') || '').toLowerCase() === 'password' ||
			/(^|\\s)(current-password|new-password|one-time-code)(\\s|$)/i.test(node.getAttribute('autocomplete') || ''))
	// Whether a frame element is drawn as its page is laid out: moved at most, never scaled or turned.
	const plain = (node) => {
		for (let each = node; each; each = each.parentElement || each.getRootNode().host) {
			const style = getComputedStyle(each)
			if ((style.zoom && style.zoom !== '1') || style.rotate !== 'none' || style.scale !== 'none') return false
			if (style.transform === 'none') continue
			const matrix = new DOMMatrixReadOnly(style.transform)
			if (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1) return false
		}
		return true
	}
	// The document of a frame of the page's own origin, and where it starts in the holding one.
	const inside = (frame) => {
		let inner = null
		try {
			inner = frame.contentDocument
		} catch {}
		if (!inner || !plain(frame)) return { inner }
		const box = frame.getBoundingClientRect()
		const style = getComputedStyle(frame)
		return {
			inner,
			left: box.x + frame.clientLeft + (parseFloat(style.paddingLeft) || 0),
			top: box.y + frame.clientTop + (parseFloat(style.paddingTop) || 0),
		}
	}
	const at = (x, y) => {
		let element = document.elementFromPoint(x, y)
		let left = 0
		let top = 0
		while (element) {
			if (element.shadowRoot) {
				const inner = element.shadowRoot.elementFromPoint(x - left, y - top)
				if (inner && inner !== element) {
					element = inner
					continue
				}
			}
			if (element.localName !== 'iframe' && element.localName !== 'frame') break
			const frame = inside(element)
			const inner = frame.left === undefined ? null : frame.inner.elementFromPoint(x - left - frame.left, y - top - frame.top)
			if (!inner) break
			left += frame.left
			top += frame.top
			element = inner
		}
		return element ? { element, left, top } : null
	}
	const clip = (text, length) => {
		const value = String(text || '')
		return value.length > length ? value.slice(0, length) + '…' : value
	}
	const named = (element, written) => {
		const tag = element.localName
		const id = element.getAttribute('id')
		if (id) return tag + '#' + written(id)
		const first = (element.getAttribute('class') || '').trim().split(/\\s+/)[0]
		return first ? tag + '.' + written(first) : tag
	}
	const short = (element) => clip(named(element, (name) => name), 64)
	// One step of a selector, its name written so that CSS reads it as a name; a very long one is left out.
	const step = (element) => {
		const whole = named(element, (name) => CSS.escape(name))
		return whole.length > 120 ? element.localName : whole
	}
	const boxOf = (element, left, top) => {
		const box = element.getBoundingClientRect()
		return { x: box.x + left, y: box.y + top, width: box.width, height: box.height }
	}
`

const POINTED = (x: number, y: number) => `(() => {${HELPERS}
	const found = at(laidX(${x}), laidY(${y}))
	if (!found) return null
	return { ...drawn(boxOf(found.element, found.left, found.top)), label: short(found.element) }
})()`

const ELEMENT = (x: number, y: number) => `(() => {${HELPERS}
	const found = at(laidX(${x}), laidY(${y}))
	if (!found) return null
	const { element, left, top } = found
	// What a person can put into a field stays in the page; only a control's own label goes.
	const held = (node) =>
		node.localName === 'input' &&
		!['button', 'submit', 'reset', 'checkbox', 'radio', 'image'].includes((node.getAttribute('type') || '').toLowerCase())
	// Copied into a document of its own: a copy in the page's would run the page's custom elements.
	const inert = document.implementation.createHTMLDocument('')
	const markup = (node, length) => {
		const copy = inert.importNode(node, true)
		for (const each of [copy, ...copy.querySelectorAll('*')]) {
			if (held(each) || secretField(each)) each.removeAttribute('value')
			// A text area keeps what it holds as its content, and a framework writes the typing there.
			if (each.localName === 'textarea') each.textContent = ''
			// A document written into an attribute, or kept in a template, can hold fields of its own.
			each.removeAttribute('srcdoc')
			if (each.localName === 'template') each.innerHTML = ''
			if (/^data:/i.test(each.getAttribute('src') || '')) each.setAttribute('src', 'data:…')
			each.removeAttribute('data-namzu-secret')
			each.removeAttribute('data-namzu-edited')
		}
		for (const code of copy.querySelectorAll('script, style')) code.textContent = ''
		return clip(copy.outerHTML, length)
	}
	const attributes = {}
	const names = ['id', 'class', 'data-testid', 'data-test-id', 'aria-label', 'name', 'type', 'href', 'role', 'placeholder', 'title', 'alt', 'onclick', 'value', 'src']
	for (const name of names) {
		if (name === 'value' && (held(element) || secretField(element))) continue
		const value = element.getAttribute(name)
		if (value !== null && value !== '') attributes[name] = /^data:/i.test(value) ? 'data:…' : clip(value, 500)
	}
	const styles = {}
	const computed = getComputedStyle(element)
	for (const name of ['display', 'position', 'flex-direction', 'justify-content', 'align-items', 'width', 'height', 'padding', 'margin', 'background-color', 'color', 'font-size', 'font-weight', 'border-radius', 'border-width', 'border-style', 'border-color']) {
		const value = computed.getPropertyValue(name)
		if (value) styles[name] = clip(value, 200)
	}
	const path = [step(element)]
	const owner = element.ownerDocument
	let up = element.parentElement
	while (up && up !== owner.body && up !== owner.documentElement && path.length < 5) {
		path.unshift(step(up))
		up = up.parentElement
	}
	// A long one loses its outermost steps whole.
	while (path.length > 1 && path.join(' > ').length > 400) path.shift()
	const link = element.closest('a[href]')
	const press = element.getAttribute('onclick')
	const beside = element.parentElement ? [...element.parentElement.children] : []
	const siblings = beside.slice(0, 40).map((each) => {
		if (each === element) return '<!-- SELECTED -->' + markup(each, 300)
		const id = each.getAttribute('id')
		const classes = (each.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(' ')
		return '<' + each.localName + (id ? ' id="' + clip(id, 60) + '"' : '') + (classes ? ' class="' + clip(classes, 120) + '"' : '') + ' />'
	})
	const box = drawn(boxOf(element, left, top))
	return {
		label: short(element),
		selector: path.join(' > '),
		text: clip((element.innerText !== undefined ? element.innerText : element.textContent || '').trim(), 200),
		attributes,
		styles,
		box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
		action: link ? 'navigates to: ' + clip(link.getAttribute('href'), 500) : press ? 'onclick: ' + clip(press, 100) : undefined,
		html: markup(element, 2000),
		siblings: siblings.length > 1 ? clip(siblings.join('\\n'), 2000) : undefined,
	}
})()`

/** The fields a page has made show what was typed as a password, and its frames. */
const HIDDEN_PARTS = `(() => {${HELPERS}
	const frames = []
	const shown = (node) => secretField(node) && node.type !== 'password'
	const walk = (root, left, top, secrets) => {
		for (const node of root.querySelectorAll('*')) {
			if (shown(node)) secrets.push(boxOf(node, left, top))
			if (node.shadowRoot) walk(node.shadowRoot, left, top, secrets)
			if (node.localName !== 'iframe' && node.localName !== 'frame') continue
			const box = boxOf(node, left, top)
			frames.push(box)
			const frame = inside(node)
			if (!frame.inner) continue
			if (frame.left !== undefined) walk(frame.inner, left + frame.left, top + frame.top, secrets)
			// Where a field of a scaled or turned frame is drawn is not worked out: the frame is covered.
			else if (walk(frame.inner, 0, 0, []).length) secrets.push(box)
		}
		return secrets
	}
	const secrets = walk(document, 0, 0, [])
	return { secrets: secrets.map(drawn), frames: frames.map(drawn) }
})()`

/** Whether a frame the walk above cannot enter shows such a field. */
const FRAME_SHOWS_SECRET = `(() => {${HELPERS}
	const walk = (root) =>
		[...root.querySelectorAll('*')].some(
			(node) =>
				(secretField(node) && node.type !== 'password') || (node.shadowRoot && walk(node.shadowRoot)),
		)
	return walk(document)
})()`

function run(contents: WebContents, code: string): Promise<unknown> {
	return contents.executeJavaScriptInIsolatedWorld(PANE_WORLD, [{ code }])
}

const isNumber = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value)

function isBox(value: unknown): value is PageBox {
	const box = value as PageBox | null
	return Boolean(box && [box.x, box.y, box.width, box.height].every(isNumber))
}

export async function pointedAt(
	contents: WebContents,
	x: number,
	y: number,
): Promise<PagePointed | undefined> {
	const found = (await run(contents, POINTED(x, y))) as PagePointed | null
	return isBox(found) && typeof found.label === 'string' ? found : undefined
}

export async function elementAt(
	contents: WebContents,
	x: number,
	y: number,
): Promise<PageElement | undefined> {
	const found = (await run(contents, ELEMENT(x, y))) as PageElement | null
	return found && isBox(found.box) && typeof found.label === 'string' ? found : undefined
}

/** What must not show in a picture of the page, in the page's own pixels. */
async function hiddenBoxes(contents: WebContents): Promise<PageBox[]> {
	const parts = (await run(contents, HIDDEN_PARTS)) as {
		secrets: PageBox[]
		frames: PageBox[]
	}
	const secrets = parts.secrets.filter(isBox)
	const frames = parts.frames.filter(isBox)
	if (!frames.length) return secrets
	const main = contents.mainFrame
	// A frame of the page's own origin, held only by such frames, was walked above.
	const walked = (frame: WebFrameMain): boolean =>
		frame === main ||
		(frame.origin !== 'null' &&
			frame.origin === main.origin &&
			!!frame.parent &&
			walked(frame.parent))
	for (const frame of main.framesInSubtree) {
		if (walked(frame)) continue
		let shows = true
		try {
			shows = (await frame.executeJavaScript(FRAME_SHOWS_SECRET)) === true
		} catch {
			// A frame that cannot be asked is taken to show one.
		}
		// Which frame element holds it is not known from here, so none of them shows.
		if (shows) return [...secrets, ...frames]
	}
	return secrets
}

/** Paints `boxes`, given in pixels of the picture, over with a flat grey. */
export function paintOut(image: NativeImage, images: ImageMaker, boxes: PageBox[]): NativeImage {
	if (!boxes.length) return image
	const flat = images.createFromBuffer(image.toPNG())
	const { width, height } = flat.getSize()
	const pixels = Buffer.from(flat.toBitmap())
	for (const box of boxes) {
		const left = Math.max(0, Math.floor(box.x))
		const right = Math.min(width, Math.ceil(box.x + box.width))
		const bottom = Math.min(height, Math.ceil(box.y + box.height))
		for (let row = Math.max(0, Math.floor(box.y)); row < bottom; row++)
			for (let column = left; column < right; column++)
				pixels.set([128, 128, 128, 255], (row * width + column) * 4)
	}
	return images.createFromBitmap(pixels, { width, height })
}

/** The part of the view that shows `box` with the page around it, in the view's own points. */
export function around(box: PageBox, factor: number, view: Rectangle): Rectangle | undefined {
	const left = Math.max(0, Math.floor((box.x - AROUND) * factor))
	const top = Math.max(0, Math.floor((box.y - AROUND) * factor))
	const right = Math.min(view.width, Math.ceil((box.x + box.width + AROUND) * factor))
	const bottom = Math.min(view.height, Math.ceil((box.y + box.height + AROUND) * factor))
	return right > left && bottom > top
		? { x: left, y: top, width: right - left, height: bottom - top }
		: undefined
}

/**
 * A PNG of the page as its view shows it, whole or one part. `factor` is how many of the view's
 * points one of the page's pixels takes.
 */
export async function pagePicture(
	contents: WebContents,
	images: ImageMaker,
	view: Rectangle,
	factor: number,
	part?: Rectangle,
): Promise<Uint8Array | undefined> {
	// The picture is painted by where the fields were; one that moved while it was taken is taken
	// again, and a page that does not hold still gives none.
	let hidden = await hiddenBoxes(contents)
	let image: NativeImage
	for (let attempt = 1; ; attempt++) {
		image = await contents.capturePage(part)
		const after = await hiddenBoxes(contents)
		if (JSON.stringify(after) === JSON.stringify(hidden)) break
		if (attempt === 3) return undefined
		hidden = after
	}
	if (image.isEmpty()) return undefined
	// Read once as pixels: a picture of a dense screen says its size in points.
	const flat = hidden.length || part ? images.createFromBuffer(image.toPNG()) : image
	const pixels = flat.getSize().width / (part?.width ?? view.width)
	let out = paintOut(
		flat,
		images,
		hidden.map((box) => ({
			x: (box.x * factor - (part?.x ?? 0)) * pixels,
			y: (box.y * factor - (part?.y ?? 0)) * pixels,
			width: box.width * factor * pixels,
			height: box.height * factor * pixels,
		})),
	)
	if (part) {
		const { width, height } = out.getSize()
		const longest = Math.max(width, height)
		if (longest > ELEMENT_PICTURE_MAX)
			out = out.resize({
				width: Math.round((width * ELEMENT_PICTURE_MAX) / longest),
				height: Math.round((height * ELEMENT_PICTURE_MAX) / longest),
				quality: 'best',
			})
	}
	return out.toPNG()
}
