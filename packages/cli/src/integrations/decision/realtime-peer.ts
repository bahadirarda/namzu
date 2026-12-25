import type { Browser } from 'playwright-core'

interface Peer {
	offer: string
	accept(sdp: string): Promise<void>
	read(): Promise<string>
}

// A fixed script for the blank page. No DOM types or bundler helpers cross the
// Node boundary. Both SDP and incoming messages cross as data, never as source.
const CREATE_PEER = `(async () => {
	const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle', iceCandidatePoolSize: 1 })
	// The session requires both media sections and waits for a frame. The
	// sizing peer can only see this blank canvas. Never request device access.
	pc.addTransceiver('audio', { direction: 'sendrecv' })
	const canvas = document.createElement('canvas')
	canvas.width = canvas.height = 64
	const ctx = canvas.getContext('2d')
	const draw = () => ctx.fillRect(0, 0, 64, 64)
	draw()
	const track = canvas.captureStream(2).getVideoTracks()[0]
	pc.addTransceiver(track, { direction: 'sendrecv' })
	setInterval(draw, 500)
	const channel = pc.createDataChannel('oai-events', { negotiated: true, ordered: true, id: 0 })
	channel.binaryType = 'arraybuffer'

	// Bound the whole exchange, including messages queued while Node handles an event.
	const pending = []
	const decoder = new TextDecoder('utf-8', { fatal: true })
	let remaining = 1024 * 1024
	let wake
	let failure
	const fail = message => {
		failure ??= new Error(message)
		wake?.()
	}
	channel.onclose = channel.onerror = () => fail('The decision data channel closed.')
	pc.onconnectionstatechange = () => {
		if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
			fail('The decision peer disconnected.')
		}
	}
	channel.onmessage = ({ data }) => {
		if (failure) return
		try {
			const text = typeof data === 'string'
			const size = text ? data.length : data.byteLength
			if (size > remaining || pending.length >= 256) return fail('Decision reply too large.')
			remaining -= text ? new TextEncoder().encode(data).byteLength : size
			if (remaining < 0) return fail('Decision reply too large.')
			pending.push(text ? data : decoder.decode(data))
			wake?.()
		} catch {
			fail('Invalid decision event encoding.')
		}
	}

	// The signaling exchange has one offer and one answer, with no later ICE messages.
	await pc.setLocalDescription(await pc.createOffer())
	if (pc.iceGatheringState !== 'complete') {
		await new Promise(resolve => {
			pc.onicegatheringstatechange = () => {
				if (pc.iceGatheringState === 'complete') resolve()
			}
		})
	}
	return {
		offer: pc.localDescription.sdp,
		accept: sdp => pc.setRemoteDescription({ type: 'answer', sdp }),
		async read() {
			if (!pending.length && !failure) await new Promise(resolve => { wake = resolve })
			if (!pending.length) throw failure
			return pending.shift()
		}
	}
})()`

/** One receive-only decision exchange. The caller owns signaling, credentials and the deadline. */
export async function exchangeDataChannel(options: {
	signal: AbortSignal
	signalOffer: (sdp: string) => Promise<string>
	onEvent: (event: unknown) => string | undefined
}): Promise<string> {
	const { signal, signalOffer, onEvent } = options
	signal.throwIfAborted()
	let browser: Browser | undefined
	async function run(): Promise<string> {
		const [{ chromium }, { detectBrowserEnvironment }] = await Promise.all([
			import('playwright-core'),
			import('@namzu/browser'),
		])
		signal.throwIfAborted()
		// Reuse the installed browser binary only. launch() creates a temporary profile.
		const plan = detectBrowserEnvironment(process.env, process.platform, undefined, {
			engine: 'local',
			headless: 'always',
			mode: 'unattended',
		})
		if (plan.engine !== 'local' || plan.unavailableReason) {
			throw new Error('No local browser is available for realtime decisions.')
		}
		const launched = await chromium
			.launch({
				...(plan.channel ? { channel: plan.channel } : {}),
				headless: true,
				chromiumSandbox: true,
				env: {},
				handleSIGINT: false,
				timeout: 4_000,
			})
			.catch(() => {
				throw new Error('Chromium is unavailable for realtime decisions.')
			})
		// Playwright cannot cancel a pending launch. Close even when the caller already left.
		if (signal.aborted) {
			await launched.close()
			signal.throwIfAborted()
		}
		browser = launched
		const page = await browser.newPage({ acceptDownloads: false })
		const peer = await page.evaluateHandle<Peer>(CREATE_PEER)
		const offer = await peer.evaluate((p) => p.offer)
		signal.throwIfAborted()
		const answer = await signalOffer(offer)
		signal.throwIfAborted()
		await peer
			.evaluate((p, sdp) => p.accept(sdp), answer)
			.catch(() => {
				// Playwright may include the offending SDP line in the error.
				throw new Error('Invalid realtime decision answer.')
			})
		for (;;) {
			const raw = await peer.evaluate((p) => p.read())
			signal.throwIfAborted()
			let event: unknown
			try {
				event = JSON.parse(raw)
			} catch {
				throw new Error('Invalid JSON in a decision event.')
			}
			const text = onEvent(event)
			if (text !== undefined) return text
		}
	}

	let abort!: () => void
	const cancelled = new Promise<never>((_, reject) => {
		abort = () => reject(signal.reason)
		signal.addEventListener('abort', abort, { once: true })
	})
	try {
		return await Promise.race([run(), cancelled])
	} finally {
		if (browser) {
			// A full Chrome process may take a while to exit. Start cleanup even on
			// cancellation, but let the caller leave at its deadline.
			const closing = browser.close().catch(() => undefined)
			await Promise.race([closing, cancelled.catch(() => undefined)])
		}
		signal.removeEventListener('abort', abort)
	}
}
