import { contextBridge, ipcRenderer } from 'electron'

/**
 * The script of a page in the Browser pane, in its isolated world: the page sees nothing of it. It
 * does two things. The mouse's back and forward side buttons move the page, as in a browser; the
 * engine hands them to the page as ordinary buttons (3 and 4) and moves nothing. And a local page
 * without web access is shut off from the ways out that no request rule sees.
 */

/**
 * What the request rules cannot refuse: a worker that belongs to no tab, and a local frame, which
 * would not be shut off itself. Frames made from this document inherit it. No rule here can name a
 * peer connection, which this engine has no directive for: the constructors are taken from this
 * window below, and a window the page makes for itself still has them. What that one connects is
 * held by the app: UDP only through a proxy; in the person's tabs a proxy that is not there; in a
 * tab Namzu opened, a response header under which no window of the document makes a peer
 * connection (`shutDocument` in `main/browser-pane.ts`). A host name handed to the engine to look
 * up is still looked up, by a `dns-prefetch` link or, in the person's tabs, by a peer connection:
 * neither a policy nor a proxy stands before that.
 */
const SHUT = "worker-src 'none'; frame-src blob: data: http: https:; object-src 'none'"

function fence(): boolean {
	const head = document.head
	if (!head) return false
	const meta = document.createElement('meta')
	meta.httpEquiv = 'Content-Security-Policy'
	meta.content = SHUT
	head.prepend(meta)
	return true
}

if (
	location.protocol === 'file:' &&
	ipcRenderer.sendSync('namzu:page-offline', location.href) === true
) {
	// A document with no head takes no policy this way: the peer connection is taken from it instead.
	contextBridge.executeInMainWorld({
		func: () => {
			for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'SharedWorker'])
				Reflect.deleteProperty(window, name)
		},
	})
	// What that policy refuses never reaches the request rules, so the notice hears of it here.
	document.addEventListener('securitypolicyviolation', (event) => {
		// A rule of the page's own is not this one's to tell of.
		if (event.originalPolicy !== SHUT) return
		if (/^https?:/.test(event.blockedURI)) ipcRenderer.send('namzu:page-refused', event.blockedURI)
	})
	if (/html/.test(document.contentType) && !fence())
		new MutationObserver((_changes, observer) => {
			if (fence()) observer.disconnect()
		}).observe(document, { childList: true, subtree: true })
}

// Fields are marked from the first moment, so what is typed while a page still loads is known.
window.addEventListener(
	'input',
	(event) => {
		const target = event.composedPath()[0]
		if (event.isTrusted && target instanceof Element) target.setAttribute('data-namzu-edited', '')
	},
	true,
)

const SIDE_BUTTONS: Readonly<Record<number, 'back' | 'forward'>> = { 3: 'back', 4: 'forward' }

const keep = (event: MouseEvent): void => {
	if (!SIDE_BUTTONS[event.button]) return
	event.preventDefault()
	event.stopPropagation()
}

window.addEventListener('mousedown', keep, true)
window.addEventListener('auxclick', keep, true)
window.addEventListener(
	'mouseup',
	(event) => {
		const direction = SIDE_BUTTONS[event.button]
		// Only the person's own button: an event a page's script made moves nothing.
		if (!direction || !event.isTrusted) return
		event.preventDefault()
		ipcRenderer.send('namzu:page-mouse-navigation', direction)
	},
	true,
)
