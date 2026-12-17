import { afterEach, expect, it, vi } from 'vitest'
import { MicrophoneTurns, prepareMicrophoneObserver } from './control-bar-turns.js'
it('distinguishes fresh sustained microphone activity from quiet, stale and single impulses', () => {
	const turns = new MicrophoneTurns()
	for (const at of [50, 100, 150]) turns.sample(0.001, at)
	expect(turns.recent(150)).toBeUndefined()
	turns.sample(0.1, 200)
	expect(turns.recent(200)).toBeUndefined()
	for (const at of [800, 850, 900, 950]) turns.sample(0.03, at)
	expect(turns.recent(1200)).toBe(1)
	expect(turns.recent(5480)).toBe(1)
	expect(turns.recent(6951)).toBeUndefined()
	for (const at of [7000, 7050, 7100]) turns.sample(0.06, at)
	expect(turns.recent(7300)).toBe(2)
})

it('invalidates an old turn immediately when a separate utterance starts', () => {
	const turns = new MicrophoneTurns()
	for (const at of [100, 132, 164]) turns.sample(0.03, at)
	expect(turns.recent(164)).toBe(1)
	turns.sample(0.03, 850)
	expect(turns.recent(850)).toBeUndefined()
	turns.sample(0.03, 882)
	turns.sample(0.03, 914)
	expect(turns.recent(914)).toBe(2)
})

it('requires fresh, distinct samples after an interruption', () => {
	const turns = new MicrophoneTurns()
	for (const at of [100, 132, 164]) turns.sample(0.1, at)
	turns.interrupt(220)
	for (const at of [132, 164, 196, 220, 252, 252, 252, 284]) turns.sample(0.1, at)
	expect(turns.recent(284)).toBeUndefined()
	turns.sample(0.1, 316)
	expect(turns.recent(316)).toBe(2)
})

afterEach(() => vi.unstubAllGlobals())

function fakeMeter() {
	let loaded!: () => void
	const ready = new Promise<void>((resolve) => {
		loaded = resolve
	})
	const port = {
		onmessage: undefined as ((event: { data: number[] }) => void) | undefined,
		close: vi.fn(),
	}
	const node = { port, disconnect: vi.fn() }
	const source = { connect: vi.fn(), disconnect: vi.fn() }
	const mic = Object.assign(new EventTarget(), { readyState: 'live', enabled: true, muted: false })
	const context = Object.assign(new EventTarget(), {
		state: 'running',
		currentTime: 0,
		resume: vi.fn(async () => {}),
		close: vi.fn(async () => {}),
		createMediaStreamSource: vi.fn(() => source),
		audioWorklet: { addModule: vi.fn(async () => {}) },
	})
	vi.stubGlobal('document', { baseURI: 'file:///namzu/' })
	vi.stubGlobal('AudioContext', function FakeAudioContext() {
		return context
	})
	vi.stubGlobal('MediaStream', function FakeMediaStream() {})
	vi.stubGlobal('AudioWorkletNode', function FakeAudioWorkletNode() {
		loaded()
		return node
	})
	const lifetime = new AbortController()
	const attach = prepareMicrophoneObserver(lifetime.signal)
	const connect = () => attach?.(mic as unknown as MediaStreamTrack)
	return { context, lifetime, mic, connect, source, node, port, ready }
}

it('preloads a meter without a media source and invalidates old speech after mute or suspension', async () => {
	const { context, lifetime, mic, connect, source, node, port, ready } = fakeMeter()
	expect(context.audioWorklet.addModule).toHaveBeenCalledOnce()
	await ready
	expect(context.createMediaStreamSource).not.toHaveBeenCalled()
	const recent = connect()
	expect(source.connect).toHaveBeenCalledExactlyOnceWith(node)
	for (const seconds of [0.1, 0.132, 0.164]) port.onmessage?.({ data: [0.1, seconds] })
	context.currentTime = 0.2
	expect(recent?.()).toBe(1)
	mic.muted = true
	mic.dispatchEvent(new Event('mute'))
	expect(recent?.()).toBeUndefined()
	mic.muted = false
	mic.dispatchEvent(new Event('unmute'))
	expect(recent?.()).toBeUndefined()
	for (const seconds of [0.3, 0.332, 0.364]) port.onmessage?.({ data: [0.1, seconds] })
	context.currentTime = 0.4
	expect(recent?.()).toBe(2)
	context.dispatchEvent(new Event('statechange'))
	expect(recent?.()).toBeUndefined()
	lifetime.abort()
	expect(context.close).toHaveBeenCalledOnce()
	expect(source.disconnect).toHaveBeenCalledOnce()
	expect(port.close).toHaveBeenCalledOnce()
})

it('releases an unconnected worklet when negotiation was cancelled', async () => {
	const { context, lifetime, connect, source } = fakeMeter()
	lifetime.abort()
	await Promise.resolve()
	expect(connect()).toBeUndefined()
	expect(context.close).toHaveBeenCalledOnce()
	expect(context.createMediaStreamSource).not.toHaveBeenCalled()
	expect(source.connect).not.toHaveBeenCalled()
})

it('also connects exactly once if the microphone is ready first', async () => {
	const { connect, ready, source, node, lifetime } = fakeMeter()
	connect()
	expect(source.connect).not.toHaveBeenCalled()
	await ready
	expect(source.connect).toHaveBeenCalledExactlyOnceWith(node)
	expect(connect()).toBeUndefined()
	lifetime.abort()
})
