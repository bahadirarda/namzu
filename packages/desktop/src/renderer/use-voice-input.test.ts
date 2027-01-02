import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { DEFAULT_DESKTOP_SETTINGS } from '../shared/settings-protocol.js'
import type { VoiceInputEvent } from '../shared/voice-input-protocol.js'
import {
	BargeIn,
	ENDED_NOTICES,
	HELD_NOTICE,
	NOT_SENT_NOTICE,
	VoiceInputController,
	type VoiceInputRendererApi,
	canReadAloud,
	failedDictationNotice,
	lostMicrophoneNotice,
	replyJustFinished,
	spokenReplyTarget,
} from './use-voice-input.js'
import type { CaptureEnvironment, CaptureNode, CaptureTrack } from './voice-capture.js'

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

function setup(options: { microphone?: 'ok' | 'denied'; way?: 'dictate' | 'hands-free' } = {}) {
	const listeners = new Set<(event: VoiceInputEvent) => void>()
	const settingsListeners = new Set<(event: never) => void>()
	const track: CaptureTrack = { stop: vi.fn(), onended: null }
	const worklet = {
		port: { onmessage: null as ((event: { data: Float32Array }) => void) | null, close: vi.fn() },
		connect: vi.fn(),
		disconnect: vi.fn(),
	}
	const node = (): CaptureNode => ({
		port: { onmessage: null, close: vi.fn() },
		connect: vi.fn(),
		disconnect: vi.fn(),
	})
	const context = {
		sampleRate: 16_000,
		destination: {},
		audioWorklet: { addModule: vi.fn(async () => undefined) },
		createMediaStreamSource: vi.fn(() => node()),
		createGain: vi.fn(() => Object.assign(node(), { gain: { value: 1 } })),
		resume: vi.fn(async () => undefined),
		close: vi.fn(async () => undefined),
	}
	const environment: CaptureEnvironment = {
		getUserMedia: vi.fn(async () => {
			if (options.microphone === 'denied')
				throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
			return { getTracks: () => [track] }
		}),
		createContext: () => context,
		createWorkletNode: () => worklet as unknown as CaptureNode,
		workletUrl: 'file:///voice-capture-worklet.js',
	}
	const api = {
		voiceInputStart: vi.fn(async (_sessionId: string, _way?: string, _take?: number) => undefined),
		voiceInputFinish: vi.fn(async () => undefined),
		setSettings: vi.fn(async (_patch: object) => undefined),
		voiceInputAudio: vi.fn(async (_sessionId: string, _samples: Float32Array) => undefined),
		voiceInputStop: vi.fn(async () => undefined),
		onVoiceInputEvent: vi.fn((listener: (event: VoiceInputEvent) => void) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		}),
		// What is said here is about hands-free unless a test asks for dictation.
		settings: vi.fn(async () => ({
			...DEFAULT_DESKTOP_SETTINGS,
			voiceInputWay: options.way ?? ('hands-free' as const),
		})),
		openMicrophoneSettings: vi.fn(async () => undefined),
		onEvent: vi.fn((listener: (event: never) => void) => {
			settingsListeners.add(listener)
			return () => settingsListeners.delete(listener)
		}),
	} satisfies VoiceInputRendererApi
	const sent: string[] = []
	const stopped: string[] = []
	/** What a dictation told its box, in order. */
	const box: string[] = []
	/** Whether the box still has words in it. */
	const held = { words: true }
	/** The place the box a dictation writes in has gone to. */
	const moved = { to: '' }
	const controller = new VoiceInputController(
		api as unknown as VoiceInputRendererApi,
		{
			sent: (id) => sent.push(id),
			replyStopped: (id) => stopped.push(id),
			dictating: (owner) => {
				box.push(`began ${owner}`)
				return undefined
			},
			goesOn: (_owner, place) => place === moved.to,
			words: (owner, text) => box.push(`${owner}: ${text}`),
			cancelled: (owner) => box.push(`cancelled ${owner}`),
			cleaned: (owner, text) => box.push(`${owner} tidied: ${text}`),
			holds: () => held.words,
		},
		() => environment,
	)
	const disconnect = controller.connect()
	const emit = (event: VoiceInputEvent) => {
		for (const listener of [...listeners]) listener(event)
	}
	/** Lets pending promises settle. */
	const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
	return {
		controller,
		api,
		emit,
		track,
		worklet,
		context,
		sent,
		stopped,
		box,
		held,
		moved,
		disconnect,
		settle,
		environment,
	}
}

afterEach(() => vi.useRealTimers())

describe('pressing the microphone', () => {
	it('does nothing without a conversation', async () => {
		const { controller, api, settle } = setup()
		await settle()
		controller.toggle()
		expect(controller.getSnapshot().phase).toBe('off')
		expect(api.voiceInputStart).not.toHaveBeenCalled()
	})

	it('listens at the first press, asking nothing of its own', async () => {
		const { controller, api, settle, environment } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		expect(controller.getSnapshot().phase).toBe('listening')
		expect(api.voiceInputStart).toHaveBeenCalledWith('s1', 'hands-free', expect.any(Number))
		expect(environment.getUserMedia).toHaveBeenCalledOnce()
		// Main's side is opened before the microphone, so the first words are never lost.
		expect(api.voiceInputStart.mock.invocationCallOrder[0]).toBeLessThan(
			vi.mocked(environment.getUserMedia).mock.invocationCallOrder[0] as number,
		)
	})

	it('sends each 100 ms chunk to main for this conversation', async () => {
		const { controller, api, settle, worklet } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		// The filter holds back a few milliseconds, so the first full piece needs a little more.
		worklet.port.onmessage?.({ data: new Float32Array(1600).fill(0.1) })
		worklet.port.onmessage?.({ data: new Float32Array(1600).fill(0.1) })
		expect(api.voiceInputAudio).toHaveBeenCalledTimes(1)
		expect(api.voiceInputAudio.mock.calls[0]?.[0]).toBe('s1')
		expect(api.voiceInputAudio.mock.calls[0]?.[1]).toHaveLength(1600)
	})

	it('turns off from the same button, closing the microphone and main’s side', async () => {
		const { controller, api, settle, track, context } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		controller.toggle()
		expect(controller.getSnapshot().phase).toBe('off')
		expect(track.stop).toHaveBeenCalled()
		expect(context.close).toHaveBeenCalled()
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
	})

	it('turning it off while it is still starting leaves nothing open', async () => {
		const { controller, api, settle, track } = setup()
		const gate = deferred<undefined>()
		api.voiceInputStart.mockImplementationOnce(() => gate.promise)
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		expect(controller.getSnapshot().phase).toBe('starting')
		controller.toggle()
		gate.resolve(undefined)
		await settle()
		expect(controller.getSnapshot().phase).toBe('off')
		expect(api.voiceInputStop).toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		expect(vi.mocked(api.voiceInputAudio)).not.toHaveBeenCalled()
	})
})

describe('dictating into the message box', () => {
	const box = 'project:p:workspace:w:g'

	async function dictating() {
		const parts = setup({ way: 'dictate' })
		parts.controller.setOwner(box, false)
		await parts.settle()
		parts.controller.toggle()
		await parts.settle()
		return parts
	}

	it('starts in a box that has no conversation yet, and tells the box first', async () => {
		const { controller, api, box: told } = await dictating()
		expect(controller.getSnapshot()).toMatchObject({ phase: 'listening', way: 'dictate' })
		expect(api.voiceInputStart).toHaveBeenCalledWith(box, 'dictate', expect.any(Number))
		expect(told).toEqual([`began ${box}`])
	})

	it('hands-free asks for a conversation, and dictation is the way nobody has to choose', async () => {
		const parts = setup()
		parts.controller.setOwner(box, false)
		await parts.settle()
		parts.controller.toggle()
		await parts.settle()
		expect(parts.controller.getSnapshot().phase).toBe('off')
		expect(parts.api.voiceInputStart).not.toHaveBeenCalled()
		expect(DEFAULT_DESKTOP_SETTINGS.voiceInputWay).toBe('dictate')
	})

	it('sends the end of the last word before it asks for the words', async () => {
		const { controller, api, settle, worklet } = setup({ way: 'dictate' })
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		// Less than the 100 ms a piece takes.
		worklet.port.onmessage?.({ data: new Float32Array(640) })
		expect(api.voiceInputAudio).not.toHaveBeenCalled()
		controller.toggle()
		expect(api.voiceInputAudio).toHaveBeenCalledOnce()
		expect(api.voiceInputAudio.mock.invocationCallOrder[0]).toBeLessThan(
			api.voiceInputFinish.mock.invocationCallOrder[0] as number,
		)
	})

	it('keeps naming the running take’s way when another is chosen meanwhile', async () => {
		const { controller, api, settle } = setup({ way: 'dictate' })
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		// Picked in another window; this take goes on as it began.
		const tell = api.onEvent.mock.calls[0]?.[0] as (event: object) => void
		tell({
			kind: 'settings',
			settings: { ...DEFAULT_DESKTOP_SETTINGS, voiceInputWay: 'hands-free' },
		})
		expect(controller.getSnapshot()).toMatchObject({ way: 'hands-free', taking: 'dictate' })
		controller.cancel()
		expect(controller.getSnapshot()).toMatchObject({ phase: 'off', taking: undefined })
	})

	it('leaves a new take alone when main still speaks of the one before', async () => {
		const { controller, api, emit, box, settle } = setup({ way: 'dictate' })
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		const earlier = api.voiceInputStart.mock.calls[0]?.[2]
		controller.cancel()
		controller.toggle()
		await settle()
		emit({ type: 'words', sessionId: 's1', text: 'old', take: earlier })
		emit({ type: 'ended', sessionId: 's1', reason: 'stopped', take: earlier })
		expect(controller.getSnapshot().phase).toBe('listening')
		const take = api.voiceInputStart.mock.calls[1]?.[2]
		emit({ type: 'words', sessionId: 's1', text: 'new', take })
		emit({ type: 'ended', sessionId: 's1', reason: 'stopped', take })
		expect(controller.getSnapshot().phase).toBe('off')
		expect(box).toEqual(['began s1', 'cancelled s1', 'began s1', 's1: new'])
	})

	it('a second press closes the microphone and still takes the last words', async () => {
		const { controller, api, box: told, emit, settle, track } = await dictating()
		emit({ type: 'words', sessionId: box, text: 'one' })
		controller.toggle()
		expect(track.stop).toHaveBeenCalled()
		expect(api.voiceInputFinish).toHaveBeenCalledOnce()
		expect(api.voiceInputStop).not.toHaveBeenCalled()
		expect(controller.getSnapshot().phase).toBe('transcribing')
		// Pressing again while they are on their way drops nothing.
		controller.toggle()
		emit({ type: 'phase', sessionId: box, phase: 'listening' })
		emit({ type: 'words', sessionId: box, text: 'two' })
		expect(controller.getSnapshot().phase).toBe('transcribing')
		emit({ type: 'ended', sessionId: box, reason: 'stopped' })
		await settle()
		expect(controller.getSnapshot()).toMatchObject({ phase: 'off', notice: undefined })
		expect(told).toEqual([`began ${box}`, `${box}: one`, `${box}: two`])
		expect(api.voiceInputStop).not.toHaveBeenCalled()
		expect(api.voiceInputStart).toHaveBeenCalledOnce()
	})

	it('cancel closes the microphone, takes the words back out and lets no more in', async () => {
		const { controller, api, box: told, emit, track } = await dictating()
		emit({ type: 'words', sessionId: box, text: 'one' })
		controller.cancel()
		emit({ type: 'words', sessionId: box, text: 'late' })
		expect(controller.getSnapshot().phase).toBe('off')
		expect(track.stop).toHaveBeenCalled()
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
		expect(api.voiceInputFinish).not.toHaveBeenCalled()
		expect(told).toEqual([`began ${box}`, `${box}: one`, `cancelled ${box}`])
	})

	it('cancel also works while the last words are still being written', async () => {
		const { controller, box: told } = await dictating()
		controller.toggle()
		controller.cancel()
		expect(controller.getSnapshot().phase).toBe('off')
		expect(told.at(-1)).toBe(`cancelled ${box}`)
	})

	it('hands the tidied text to the box it was said into', async () => {
		const { controller, box: told, emit } = await dictating()
		controller.toggle()
		emit({ type: 'words', sessionId: box, text: 'um one' })
		emit({ type: 'tidying', sessionId: box })
		expect(controller.getSnapshot().phase).toBe('transcribing')
		emit({ type: 'cleaned', sessionId: box, text: 'One.' })
		emit({ type: 'ended', sessionId: box, reason: 'stopped' })
		expect(told).toEqual([`began ${box}`, `${box}: um one`, `${box} tidied: One.`])
		expect(controller.getSnapshot().phase).toBe('off')
	})

	it('cancel while it is being tidied keeps the words and gives the tidying up', async () => {
		const { controller, api, box: told, emit } = await dictating()
		controller.toggle()
		emit({ type: 'words', sessionId: box, text: 'um one' })
		emit({ type: 'tidying', sessionId: box })
		controller.cancel()
		emit({ type: 'cleaned', sessionId: box, text: 'One.' })
		expect(controller.getSnapshot().phase).toBe('off')
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
		expect(told).toEqual([`began ${box}`, `${box}: um one`])
	})

	it('cancel leaves a finished dictation and a hands-free session alone', async () => {
		const first = await dictating()
		first.emit({ type: 'ended', sessionId: box, reason: 'stopped' })
		first.controller.cancel()
		expect(first.box).toEqual([`began ${box}`])

		const free = setup()
		free.controller.setOwner('s1')
		await free.settle()
		free.controller.toggle()
		await free.settle()
		free.controller.cancel()
		expect(free.controller.getSnapshot().phase).toBe('listening')
		expect(free.box).toEqual([])
	})

	it('stops when the box changes, and words for the other box are not taken', async () => {
		const { controller, api, box: told, emit } = await dictating()
		controller.setOwner('s2')
		emit({ type: 'words', sessionId: box, text: 'one' })
		expect(controller.getSnapshot().phase).toBe('off')
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
		expect(told).toEqual([`began ${box}`])
	})

	it('goes on where its box went, and stops at any other', async () => {
		const { controller, api, moved, settle } = setup({ way: 'dictate' })
		controller.setOwner('home')
		await settle()
		controller.toggle()
		await settle()
		moved.to = 's1'
		controller.setOwner('s1')
		expect(controller.getSnapshot().phase).toBe('listening')
		expect(api.voiceInputStop).not.toHaveBeenCalled()
		controller.setOwner('s2')
		expect(controller.getSnapshot().phase).toBe('off')
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
	})

	it('hands-free stops with its conversation, wherever the box of it went', async () => {
		const { controller, api, moved, track, settle } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		expect(controller.getSnapshot().phase).toBe('listening')
		// An earlier dictation wrote in this box, and the box went along to another place.
		moved.to = 'home'
		controller.setOwner('home', false)
		expect(controller.getSnapshot().phase).toBe('off')
		expect(track.stop).toHaveBeenCalled()
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
	})

	it('the other way, picked beside the microphone, is remembered and used', async () => {
		const { controller, api, settle } = setup({ way: 'dictate' })
		controller.setOwner('s1')
		await settle()
		controller.choose('hands-free')
		expect(controller.getSnapshot().way).toBe('hands-free')
		expect(api.setSettings).toHaveBeenCalledWith({ voiceInputWay: 'hands-free' })
		controller.toggle()
		await settle()
		expect(api.voiceInputStart).toHaveBeenCalledWith('s1', 'hands-free', expect.any(Number))
	})

	it('choosing the other way ends the take and keeps what it wrote', async () => {
		const { controller, api, box: told } = await dictating()
		controller.choose('hands-free')
		expect(api.voiceInputFinish).toHaveBeenCalledOnce()
		expect(told).toEqual([`began ${box}`])
	})

	it('a press before the saved choice is read follows the saved choice', async () => {
		const parts = setup({ way: 'dictate' })
		parts.controller.setOwner(box, false)
		parts.controller.toggle()
		await parts.settle()
		expect(parts.api.voiceInputStart).toHaveBeenCalledWith(box, 'dictate', expect.any(Number))
	})
})

describe('what is shown while listening', () => {
	async function listening() {
		const parts = setup()
		parts.controller.setOwner('s1')
		await parts.settle()
		parts.controller.toggle()
		await parts.settle()
		return parts
	}

	it('follows main’s phases and clears a message when speech starts again', async () => {
		const { controller, emit } = await listening()
		emit({ type: 'held', sessionId: 's1', text: 'evet' })
		expect(controller.getSnapshot().notice?.text).toBe(HELD_NOTICE)
		emit({ type: 'phase', sessionId: 's1', phase: 'hearing' })
		expect(controller.getSnapshot()).toMatchObject({ phase: 'hearing', notice: undefined })
		emit({ type: 'phase', sessionId: 's1', phase: 'transcribing' })
		expect(controller.getSnapshot().phase).toBe('transcribing')
		emit({ type: 'phase', sessionId: 's1', phase: 'listening' })
		expect(controller.getSnapshot().phase).toBe('listening')
	})

	it('says plainly that a question on screen needs the person, with what they said', async () => {
		const { controller, emit } = await listening()
		emit({ type: 'held', sessionId: 's1', text: 'Evet, izin veriyorum' })
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'info',
			text: HELD_NOTICE,
			heard: 'Evet, izin veriyorum',
		})
		expect(HELD_NOTICE).toContain('can’t approve actions')
	})

	it('says plainly when a message could not be sent', async () => {
		const { controller, emit } = await listening()
		emit({ type: 'not-sent', sessionId: 's1', text: 'Bunu yap' })
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'error',
			text: NOT_SENT_NOTICE,
			heard: 'Bunu yap',
		})
	})

	it('ignores events for another conversation', async () => {
		const { controller, emit } = await listening()
		emit({ type: 'held', sessionId: 'other', text: 'hayır' })
		emit({ type: 'phase', sessionId: 'other', phase: 'hearing' })
		expect(controller.getSnapshot()).toMatchObject({ phase: 'listening', notice: undefined })
	})

	it('tells the app when a spoken message went out and when a stop word ended the reply', async () => {
		const { emit, sent, stopped } = await listening()
		emit({ type: 'sent', sessionId: 's1' })
		emit({ type: 'reply-stopped', sessionId: 's1' })
		expect(sent).toEqual(['s1'])
		expect(stopped).toEqual(['s1'])
	})

	it.each([
		['error', ENDED_NOTICES.error],
		['uninstalled', ENDED_NOTICES.uninstalled],
		['sleep', ENDED_NOTICES.sleep],
	] as const)('main ending for %s closes the microphone and says why', async (reason, text) => {
		const { controller, emit, track } = await listening()
		emit({ type: 'ended', sessionId: 's1', reason })
		expect(controller.getSnapshot()).toMatchObject({ phase: 'off', notice: { text } })
		expect(track.stop).toHaveBeenCalled()
	})

	it.each(['stopped', 'conversation', 'window', 'quit'] as const)(
		'main ending for %s closes the microphone quietly',
		async (reason) => {
			const { controller, emit, track } = await listening()
			emit({ type: 'ended', sessionId: 's1', reason })
			expect(controller.getSnapshot()).toMatchObject({ phase: 'off', notice: undefined })
			expect(track.stop).toHaveBeenCalled()
		},
	)

	it('closes the microphone when main stops accepting audio', async () => {
		const { controller, api, worklet, track, settle } = await listening()
		api.voiceInputAudio.mockRejectedValueOnce(new Error('Voice input isn’t listening.'))
		worklet.port.onmessage?.({ data: new Float32Array(1600) })
		worklet.port.onmessage?.({ data: new Float32Array(1600) })
		await settle()
		expect(track.stop).toHaveBeenCalled()
		expect(controller.getSnapshot().phase).toBe('off')
	})
})

describe('stopping', () => {
	it('stops when the conversation changes', async () => {
		const { controller, api, settle, track } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		controller.setOwner('s2')
		expect(controller.getSnapshot().phase).toBe('off')
		expect(track.stop).toHaveBeenCalled()
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
	})

	it('stops when the window goes away', async () => {
		const { controller, api, settle, track, disconnect } = setup()
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		disconnect()
		expect(track.stop).toHaveBeenCalled()
		expect(api.voiceInputStop).toHaveBeenCalledOnce()
	})

	it('says one plain sentence when the microphone is refused, and leaves nothing open', async () => {
		const { controller, api, settle, track } = setup({ microphone: 'denied' })
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		const snapshot = controller.getSnapshot()
		expect(snapshot.phase).toBe('off')
		expect(snapshot.notice?.kind).toBe('error')
		expect(snapshot.notice?.text).toBe(
			'Namzu can’t use the microphone. Allow microphone access in your system settings, then try again.',
		)
		expect(snapshot.notice?.text).not.toMatch(/NotAllowed|Permission denied|Error/)
		// The system refused: the notice leads to the page where access is given.
		expect(snapshot.notice?.settings).toBe(true)
		expect(api.openMicrophoneSettings).not.toHaveBeenCalled()
		controller.openMicrophoneSettings()
		expect(api.openMicrophoneSettings).toHaveBeenCalledOnce()
		expect(api.voiceInputStop).toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
	})

	it('can be dismissed', async () => {
		const { controller, settle } = setup({ microphone: 'denied' })
		controller.setOwner('s1')
		await settle()
		controller.toggle()
		await settle()
		controller.dismissNotice()
		expect(controller.getSnapshot().notice).toBeUndefined()
	})
})

describe('barge-in', () => {
	it('stops the reading when speech lasts 300 ms while it plays', () => {
		vi.useFakeTimers()
		const stop = vi.fn()
		const gate = new BargeIn(stop)
		gate.update('hearing', true)
		vi.advanceTimersByTime(299)
		expect(stop).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(stop).toHaveBeenCalledOnce()
	})
	it('ignores a short sound', () => {
		vi.useFakeTimers()
		const stop = vi.fn()
		const gate = new BargeIn(stop)
		gate.update('hearing', true)
		vi.advanceTimersByTime(200)
		gate.update('listening', true)
		vi.advanceTimersByTime(1000)
		expect(stop).not.toHaveBeenCalled()
	})
	it('does nothing when nothing is being read', () => {
		vi.useFakeTimers()
		const stop = vi.fn()
		const gate = new BargeIn(stop)
		gate.update('hearing', false)
		vi.advanceTimersByTime(5000)
		expect(stop).not.toHaveBeenCalled()
	})
	it('counts from when the reading begins if the person was already speaking', () => {
		vi.useFakeTimers()
		const stop = vi.fn()
		const gate = new BargeIn(stop)
		gate.update('hearing', false)
		vi.advanceTimersByTime(1000)
		gate.update('hearing', true)
		vi.advanceTimersByTime(299)
		expect(stop).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(stop).toHaveBeenCalledOnce()
	})
	it('stops when the reading ends first, and never twice', () => {
		vi.useFakeTimers()
		const stop = vi.fn()
		const gate = new BargeIn(stop)
		gate.update('hearing', true)
		vi.advanceTimersByTime(100)
		gate.update('hearing', false)
		vi.advanceTimersByTime(1000)
		expect(stop).not.toHaveBeenCalled()
		gate.update('hearing', true)
		gate.update('hearing', true)
		vi.advanceTimersByTime(300)
		expect(stop).toHaveBeenCalledOnce()
		gate.dispose()
	})
	it('is only about the reading: the delay is the only thing it can do', () => {
		vi.useFakeTimers()
		const stopPlayback = vi.fn()
		const gate = new BargeIn(stopPlayback, 50)
		gate.update('hearing', true)
		vi.advanceTimersByTime(50)
		expect(stopPlayback).toHaveBeenCalledOnce()
	})
})

const message = (over: Partial<ChatMessage>): ChatMessage => ({
	role: 'assistant',
	text: '',
	...over,
})

describe('reading a voice reply aloud', () => {
	it('picks the last answer after the person’s message', () => {
		const thread = {
			...emptyThread(),
			messages: [
				message({ role: 'user', text: 'selam' }),
				message({ text: 'Önce bakıyorum.', phase: 'commentary' }),
				message({ text: 'Merhaba, buyrun.', phase: 'final_answer' }),
			],
		}
		expect(spokenReplyTarget(thread)).toEqual({ key: 'message-2', text: 'Merhaba, buyrun.' })
	})
	it('skips commentary at the end and unfinished text', () => {
		const thread = {
			...emptyThread(),
			messages: [
				message({ role: 'user', text: 'selam' }),
				message({ text: 'Cevap', status: 'completed' }),
				message({ text: 'ara not', phase: 'commentary' }),
				message({ text: 'yarım', status: 'pending' }),
			],
		}
		expect(spokenReplyTarget(thread)).toEqual({ key: 'message-1', text: 'Cevap' })
	})
	it('reads nothing when there is no answer yet, an error, or the text is too long', () => {
		expect(spokenReplyTarget(emptyThread())).toBeUndefined()
		expect(
			spokenReplyTarget({ ...emptyThread(), messages: [message({ role: 'user', text: 'selam' })] }),
		).toBeUndefined()
		expect(
			spokenReplyTarget({
				...emptyThread(),
				error: 'x',
				messages: [message({ role: 'user', text: 'a' }), message({ text: 'b' })],
			}),
		).toBeUndefined()
		expect(
			spokenReplyTarget({
				...emptyThread(),
				messages: [message({ role: 'user', text: 'a' }), message({ text: 'b'.repeat(8_001) })],
			}),
		).toBeUndefined()
	})
	it('a reply has finished only in the same conversation with nothing queued behind it', () => {
		const before = { sessionId: 's1', running: true }
		expect(replyJustFinished(before, { sessionId: 's1', running: false, queued: 0 })).toBe(true)
		expect(replyJustFinished(before, { sessionId: 's1', running: false, queued: 1 })).toBe(false)
		expect(replyJustFinished(before, { sessionId: 's1', running: true, queued: 0 })).toBe(false)
		expect(replyJustFinished(before, { sessionId: 's2', running: false, queued: 0 })).toBe(false)
		expect(
			replyJustFinished(
				{ sessionId: 's1', running: false },
				{ sessionId: 's1', running: false, queued: 0 },
			),
		).toBe(false)
	})
	it('reads aloud only when the local voice is installed and switched on', () => {
		const state = (installation: 'ready' | 'missing', enabled: boolean) =>
			({ installation, settings: { enabled } }) as never
		expect(canReadAloud({ supported: true, busy: false, state: state('ready', true) })).toBe(true)
		expect(canReadAloud({ supported: true, busy: false, state: state('ready', false) })).toBe(false)
		expect(canReadAloud({ supported: true, busy: false, state: state('missing', true) })).toBe(
			false,
		)
		expect(canReadAloud({ supported: false, busy: false, state: state('ready', true) })).toBe(false)
		expect(canReadAloud({ supported: true, busy: true, state: state('ready', true) })).toBe(false)
		expect(canReadAloud({ supported: true, busy: false, state: null })).toBe(false)
	})
})

describe('a dictation that is cut off', () => {
	async function dictating(way: 'dictate' | 'hands-free' = 'dictate') {
		const run = setup({ way })
		run.controller.setOwner('s1')
		await run.settle()
		run.controller.toggle()
		await run.settle()
		const take = run.api.voiceInputStart.mock.calls[0]?.[2] as number
		const words = (text: string) => run.emit({ type: 'words', sessionId: 's1', text, take })
		const ended = (reason: 'stopped' | 'error' | 'sleep') =>
			run.emit({ type: 'ended', sessionId: 's1', reason, take })
		/** The system takes the microphone away. */
		const unplug = () => run.track.onended?.(undefined)
		return { ...run, words, ended, unplug }
	}

	it('names a lost microphone and says the words are in the box', async () => {
		const { controller, api, words, ended, unplug } = await dictating()
		words('first sentence')
		unplug()
		// What the engine had already heard is still asked for, not thrown away.
		expect(api.voiceInputFinish).toHaveBeenCalledOnce()
		expect(api.voiceInputStop).not.toHaveBeenCalled()
		expect(controller.getSnapshot().phase).toBe('transcribing')
		const notice = { kind: 'error', text: lostMicrophoneNotice(true), kept: true }
		expect(controller.getSnapshot().notice).toEqual(notice)
		ended('stopped')
		expect(controller.getSnapshot().phase).toBe('off')
		expect(controller.getSnapshot().notice).toEqual(notice)
	})

	it('says of the box only what arrived in it', async () => {
		const { controller, box, words, ended, unplug } = await dictating()
		unplug()
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'error',
			text: lostMicrophoneNotice(false),
		})
		words('the last words')
		ended('stopped')
		expect(box).toContain('s1: the last words')
		expect(controller.getSnapshot().notice?.text).toBe(lostMicrophoneNotice(true))
	})

	it('only asks to check the microphone when the box holds nothing', async () => {
		const { controller, held, words, ended, unplug } = await dictating()
		words('erased')
		held.words = false
		unplug()
		ended('stopped')
		expect(controller.getSnapshot().notice?.text).toBe(lostMicrophoneNotice(false))
		expect(lostMicrophoneNotice(false)).not.toContain('message box')
	})

	it('does not take words typed after the message went out for what was said', async () => {
		const { controller, words, ended, unplug } = await dictating()
		words('first sentence')
		// Sent: the box is emptied, then holds what was typed by hand.
		controller.boxEmptied()
		unplug()
		ended('stopped')
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'error',
			text: lostMicrophoneNotice(false),
		})
		const again = await dictating()
		again.words('first sentence')
		again.controller.boxEmptied()
		again.words('second sentence')
		again.unplug()
		expect(again.controller.getSnapshot().notice?.text).toBe(lostMicrophoneNotice(true))
		// Emptied once more, the notice about those words goes with them.
		again.controller.boxEmptied()
		expect(again.controller.getSnapshot().notice).toBeUndefined()
	})

	it('still says so when words that were sent already are followed by a failure', async () => {
		const { controller, words, ended } = await dictating()
		words('first sentence')
		controller.boxEmptied()
		ended('error')
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'info',
			text: failedDictationNotice(true),
		})
	})

	it('keeps naming the microphone when its last words then fail too', async () => {
		const { controller, words, ended, unplug } = await dictating()
		words('first sentence')
		unplug()
		ended('error')
		expect(controller.getSnapshot().phase).toBe('off')
		// The last words did not arrive, so nothing is said of the box.
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'error',
			text: lostMicrophoneNotice(false),
		})
	})

	it('does not bring back a notice the person dismissed', async () => {
		const { controller, words, ended, unplug } = await dictating()
		words('first sentence')
		unplug()
		controller.dismissNotice()
		ended('stopped')
		expect(controller.getSnapshot().notice).toBeUndefined()
	})

	it('says the end may be missing when voice input fails after words', async () => {
		const { controller, words, ended } = await dictating()
		words('first sentence')
		ended('error')
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'info',
			text: failedDictationNotice(true),
			kept: true,
		})
	})

	it('says nothing was added when voice input fails before any words', async () => {
		const { controller, ended } = await dictating()
		ended('error')
		expect(controller.getSnapshot().notice).toEqual({
			kind: 'info',
			text: failedDictationNotice(false),
		})
	})

	it('keeps the words for sleep and for hands-free', async () => {
		const asleep = await dictating()
		asleep.words('first sentence')
		asleep.ended('sleep')
		expect(asleep.controller.getSnapshot().notice?.text).toBe(ENDED_NOTICES.sleep)
		const free = await dictating('hands-free')
		free.unplug()
		expect(free.controller.getSnapshot().notice?.text).toBe(
			'No microphone was found. Connect one, then try again.',
		)
		expect(free.api.voiceInputFinish).not.toHaveBeenCalled()
		const failed = await dictating('hands-free')
		failed.ended('error')
		expect(failed.controller.getSnapshot().notice?.text).toBe(ENDED_NOTICES.error)
	})
})
