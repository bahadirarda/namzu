import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { exchangeDataChannel } from '../realtime-peer.js'

const detect = vi.hoisted(() => vi.fn().mockReturnValue({ engine: 'local', browser: 'chromium' }))
vi.mock('@namzu/browser', () => ({ detectBrowserEnvironment: detect }))
const launch = vi.hoisted(() => vi.fn())
vi.mock('playwright-core', () => ({ chromium: { launch } }))

// The page has a blank canvas but no navigator or real devices.
function fakeBrowser(messages: (string | Uint8Array)[]) {
	const close = vi.fn(async () => {})
	const channel = { binaryType: '', onmessage: (_: { data: unknown }) => {} }
	const createDataChannel = vi.fn(() => channel)
	const addTransceiver = vi.fn()
	const track = { kind: 'video' }
	const document = {
		createElement: () => ({
			getContext: () => ({ fillRect: vi.fn() }),
			captureStream: () => ({ getVideoTracks: () => [track] }),
		}),
	}
	const setRemoteDescription = vi.fn(async () => {
		for (const data of messages) channel.onmessage({ data })
	})
	class RTCPeerConnection {
		addTransceiver = addTransceiver
		localDescription = { sdp: 'test offer' }
		iceGatheringState = 'complete'
		createDataChannel = createDataChannel
		createOffer = async () => this.localDescription
		setLocalDescription = async () => {}
		setRemoteDescription = setRemoteDescription
	}
	const page = {
		async evaluateHandle(script: string) {
			const peer = await runInNewContext(script, {
				RTCPeerConnection,
				TextDecoder,
				TextEncoder,
				document,
				setInterval: vi.fn(),
			})
			return {
				evaluate: (fn: (p: unknown, arg: unknown) => unknown, arg: unknown) => fn(peer, arg),
			}
		},
	}
	launch.mockResolvedValueOnce({ newPage: async () => page, close })
	return { close, createDataChannel, setRemoteDescription, addTransceiver, track }
}

describe('realtime decision peer', () => {
	it.each(['chrome', 'msedge', undefined])(
		'uses a fresh headless local browser with channel %s',
		async (channel) => {
			detect.mockReturnValueOnce({ engine: 'local', browser: channel ?? 'chromium', channel })
			const peer = fakeBrowser(['{}'])
			await exchangeDataChannel({
				signal: new AbortController().signal,
				signalOffer: async () => 'test answer',
				onEvent: () => 'ok',
			})
			expect(detect.mock.lastCall?.[3]).toMatchObject({ engine: 'local', headless: 'always' })
			expect(peer.addTransceiver.mock.calls).toEqual([
				['audio', { direction: 'sendrecv' }],
				[peer.track, { direction: 'sendrecv' }],
			])
			expect(launch.mock.lastCall?.[0]).toEqual({
				...(channel ? { channel } : {}),
				headless: true,
				chromiumSandbox: true,
				env: {},
				handleSIGINT: false,
				timeout: expect.any(Number),
			})
		},
	)

	it('does not signal if the local binary is unavailable', async () => {
		launch.mockRejectedValueOnce(new Error('Missing browser at a private path'))
		const signalOffer = vi.fn()
		await expect(
			exchangeDataChannel({ signal: new AbortController().signal, signalOffer, onEvent: vi.fn() }),
		).rejects.toThrow('Chromium is unavailable for realtime decisions.')
		expect(signalOffer).not.toHaveBeenCalled()
	})

	it('reads ordered text and binary events and stops at the first completed result', async () => {
		const browser = fakeBrowser([
			'{"type":"ready"}',
			new TextEncoder().encode('{"text":"ok"}'),
			'trailing data',
		])
		const signalOffer = vi.fn(async () => 'test answer')
		const onEvent = vi.fn((event: unknown) => (event as { text?: string }).text)
		await expect(
			exchangeDataChannel({ signal: new AbortController().signal, signalOffer, onEvent }),
		).resolves.toBe('ok')
		expect(browser.createDataChannel).toHaveBeenCalledWith('oai-events', {
			negotiated: true,
			ordered: true,
			id: 0,
		})
		expect(signalOffer).toHaveBeenCalledWith('test offer')
		expect(browser.setRemoteDescription).toHaveBeenCalledWith({
			type: 'answer',
			sdp: 'test answer',
		})
		expect(onEvent).toHaveBeenCalledTimes(2)
		expect(browser.close).toHaveBeenCalledOnce()
	})

	it.each([
		['not JSON', 'Invalid JSON'],
		[new Uint8Array([0xff]), 'encoding'],
		['ç'.repeat(524_289), 'too large'],
	] as const)('rejects invalid input and closes the browser (%#)', async (data, message) => {
		const { close } = fakeBrowser([data])
		const onEvent = vi.fn()
		await expect(
			exchangeDataChannel({
				signal: new AbortController().signal,
				signalOffer: async () => 'answer',
				onEvent,
			}),
		).rejects.toThrow(message)
		expect(onEvent).not.toHaveBeenCalled()
		expect(close).toHaveBeenCalledOnce()
	})

	it('starts cleanup without holding a cancelled call open until Chrome exits', async () => {
		const control = new AbortController()
		const { close } = fakeBrowser([])
		let finish!: () => void
		close.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve
				}),
		)
		await expect(
			exchangeDataChannel({
				signal: control.signal,
				signalOffer: async () => {
					control.abort(new Error('cancelled'))
					return 'unused'
				},
				onEvent: vi.fn(),
			}),
		).rejects.toThrow('cancelled')
		expect(close).toHaveBeenCalledOnce()
		finish()
	})

	it('lets the caller leave during launch and closes the late browser without signaling', async () => {
		const control = new AbortController()
		let finish!: () => void
		const launching = new Promise<void>((resolve) => {
			finish = resolve
		})
		let close!: () => void
		const closed = new Promise<void>((resolve) => {
			close = resolve
		})
		launch.mockImplementationOnce(async () => {
			control.abort(new Error('cancelled'))
			await launching
			return { close }
		})
		const signalOffer = vi.fn()
		await expect(
			exchangeDataChannel({ signal: control.signal, signalOffer, onEvent: vi.fn() }),
		).rejects.toThrow('cancelled')
		finish()
		await closed
		expect(signalOffer).not.toHaveBeenCalled()
	})
})
