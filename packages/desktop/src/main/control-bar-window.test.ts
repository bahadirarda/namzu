import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LiveInputReply, LiveInputRequest } from '../shared/control-bar-voice.js'
import type { ControlBarApi } from '../shared/control-bar.js'
import { LiveInputNotSent } from '../shared/expected-host-answer.js'
import { ControlBarVoice } from './control-bar-voice.js'
import { ControlBar, DictationGate, activityTitle, isDisplayRequest } from './control-bar-window.js'
import { ControlInk } from './control-ink.js'
import { ControlSession } from './control-session.js'
import { LiveBoard } from './live-board.js'
import type { LiveScreenSession } from './live-screen-session.js'
import { PlanVoiceReplies } from './plan-voice-replies.js'
import * as replyWindow from './screen-reply-window.js'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<unknown>>())
const listeners = vi.hoisted(() => new Map<string, (...args: unknown[]) => void>())
const openPanel = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
	BrowserWindow: openPanel,
	session: { fromPartition: () => ({}) },
	ipcMain: {
		handle: handlers.set.bind(handlers),
		on: listeners.set.bind(listeners),
	},
	screen: {
		removeListener: vi.fn(),
		getAllDisplays: () => [{ id: 42, bounds: { x: -500, y: 0, width: 500, height: 400 } }],
		getDisplayMatching: () => ({
			id: 42,
			bounds: { x: -500, y: 0, width: 500, height: 400 },
		}),
	},
}))

afterEach(() => {
	vi.useRealTimers()
	vi.clearAllMocks()
	handlers.clear()
	listeners.clear()
	vi.unstubAllGlobals()
})

it('lets the renderer shape both sides of the Mac notch without native corner clipping', async () => {
	vi.stubGlobal('process', { ...process, platform: 'darwin' })
	const bar = new ControlBar({
		page: 'file:///app/index.html',
	} as ConstructorParameters<typeof ControlBar>[0])
	const created = new Error('Stop at window creation')
	openPanel.mockImplementationOnce(function Panel() {
		throw created
	})
	await expect(bar.toggle({} as Parameters<ControlBar['toggle']>[0], 'project')).rejects.toBe(
		created,
	)
	expect(openPanel).toHaveBeenCalledWith(
		expect.objectContaining({
			type: 'panel',
			frame: false,
			transparent: true,
			roundedCorners: false,
			acceptFirstMouse: true,
		}),
	)
})

it('binds icon paint to a running visible task and the display that stayed shared', async () => {
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		computerAllowed: () => true,
	} as unknown as ConstructorParameters<typeof ControlBar>[0])
	const state = { running: true, paused: false }
	const panel = {
		session: { id: 'active', state },
		visible: true,
		shared: {},
		display: { selected: true, id: 42 },
		sharedTaskTarget: { current: () => true },
		window: { isDestroyed: () => false, isVisible: () => true },
	}
	const preview = vi.fn(async () => true)
	Object.assign(bar, { panel, pointer: { preview } })
	const point = { x: -33.25, y: 70 }
	await expect(bar.previewApplicationIcon('old', point)).resolves.toBe(false)
	await expect(bar.previewApplicationIcon('active', { x: 0, y: 70 })).resolves.toBe(false)
	state.paused = true
	await expect(bar.previewApplicationIcon('active', point)).resolves.toBe(false)
	state.paused = false
	expect(preview).not.toHaveBeenCalled()
	await expect(bar.previewApplicationIcon('active', point)).resolves.toBe(true)
	expect(preview).toHaveBeenCalledExactlyOnceWith({ ...point, kind: 'move' })
	preview.mockImplementationOnce(async () => {
		panel.visible = false
		return true
	})
	await expect(bar.previewApplicationIcon('active', point)).resolves.toBe(false)
})

it('shows the delivered press only while its task and shared display are still current', () => {
	let allowed = true
	let current = true
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		computerAllowed: () => allowed,
	} as unknown as ConstructorParameters<typeof ControlBar>[0])
	const pointer = { show: vi.fn(), clear: vi.fn() }
	const panel = {
		session: { id: 'active', state: { running: true }, observe: vi.fn() },
		visible: true,
		shared: {},
		display: { selected: true, id: 42 },
		sharedTaskTarget: { current: () => current },
		window: { isDestroyed: () => false, isVisible: () => true },
	}
	Object.assign(bar, { panel, pointer })
	const press = (x: number, sessionId = 'active') =>
		bar.observe({
			kind: 'computer-pointer',
			sessionId,
			point: { kind: 'control', x, y: 358 },
		})
	press(-100)
	press(-100, 'old')
	expect(pointer.clear).not.toHaveBeenCalled()
	press(30)
	current = false
	press(-100)
	current = true
	allowed = false
	press(-100)
	expect(pointer.clear).toHaveBeenCalledTimes(3)
	expect(pointer.show).toHaveBeenCalledExactlyOnceWith({
		kind: 'control',
		x: -100,
		y: 358,
	})
})

it('accepts one allowlisted voice health stage only from a visible authorized shared session', () => {
	vi.stubGlobal('process', {
		...process,
		platform: 'darwin',
		getSystemVersion: () => '15.6',
	})
	const voiceHealth = vi.fn()
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		continuous: () => true,
		computerAllowed: () => true,
		voiceHealth,
	} as unknown as ConstructorParameters<typeof ControlBar>[0])
	const frame = { url: 'file:///app/control-bar.html' }
	const sender = { mainFrame: frame }
	const panel = {
		window: {
			webContents: sender,
			isDestroyed: () => false,
			isVisible: () => true,
		},
		visible: true,
		projectId: 'project',
		shared: { signaled: true },
	}
	Object.assign(bar, { panel })
	const report = listeners.get('control-bar:screen-voice-health')
	if (!report) throw new Error('Health listener not registered')
	const event = { sender, senderFrame: frame }
	report(event, 'listening')
	report(event, 'listening')
	report(event, 'firstBuffer')
	report(event, 'transcript text')
	expect(voiceHealth.mock.calls).toEqual([['voiceHealth.listening'], ['voiceHealth.firstBuffer']])
	panel.visible = false
	report(event, 'input')
	expect(voiceHealth).toHaveBeenCalledTimes(2)
	panel.visible = true
	panel.shared.signaled = false
	report(event, 'input')
	expect(voiceHealth).toHaveBeenCalledTimes(2)
})

/** The bar with its real dictation over a stand-in for the downloaded model, and no voice yet. */
function localVoiceBar(installation: 'ready' | 'missing') {
	const rememberVoiceSource = vi.fn()
	const openMicrophoneSettings = vi.fn()
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		continuous: () => true,
		rememberVoiceSource,
		openMicrophoneSettings,
	} as unknown as ConstructorParameters<typeof ControlBar>[0])
	const senderFrame = { url: 'file:///app/control-bar.html' }
	const sender = { mainFrame: senderFrame }
	const stream = {
		feed: async () => ({ detected: false, segments: [] }),
		flush: async () => ({ detected: false, segments: [] }),
		close: () => {},
	}
	const voice = new ControlBarVoice({
		service: {
			state: async () => ({ installation }),
			openVad: async () => stream,
			transcribe: async () => '',
		},
		failed: vi.fn(),
		transcript: vi.fn(),
	})
	Object.assign(bar, {
		panel: {
			window: {
				isDestroyed: () => false,
				isVisible: () => true,
				isFocused: () => true,
				webContents: sender,
			},
			session: { state: { running: false }, prepare: vi.fn() },
			dictation: new DictationGate(),
			visible: true,
			voice,
		},
	})
	const event = { sender, senderFrame }
	return {
		bar,
		voice,
		rememberVoiceSource,
		openMicrophoneSettings,
		start: () => handlers.get('control-bar:voice-start')!(event, true),
		listening: () => listeners.get('control-bar:voice-listening')!(event),
		settings: () => listeners.get('control-bar:microphone-settings')!(event),
	}
}

it('keeps "on this device" as the choice only once its microphone listens', async () => {
	const missing = localVoiceBar('missing')
	await expect(missing.start()).resolves.toEqual({
		problem: 'Download voice input in Settings → Desktop app to use the microphone.',
	})
	missing.listening()
	expect(missing.rememberVoiceSource).not.toHaveBeenCalled()

	const ready = localVoiceBar('ready')
	await expect(ready.start()).resolves.toEqual({ value: undefined })
	// The recognizer runs; the page has yet to open its microphone, which may be refused.
	expect(ready.rememberVoiceSource).not.toHaveBeenCalled()
	ready.listening()
	expect(ready.rememberVoiceSource).toHaveBeenCalledExactlyOnceWith('local')
	ready.voice.cancel()
})

it('keeps the subscription as the choice once the page says its microphone listens', () => {
	const { bar, rememberVoiceSource, listening } = localVoiceBar('missing')
	listening()
	expect(rememberVoiceSource).not.toHaveBeenCalled()
	Object.assign((bar as unknown as { panel: object }).panel, {
		plan: { connected: true },
	})
	listening()
	expect(rememberVoiceSource).toHaveBeenCalledExactlyOnceWith('plan')
})

it('opens the system’s microphone page only when the bar asks for it', () => {
	const bar = localVoiceBar('ready')
	expect(bar.openMicrophoneSettings).not.toHaveBeenCalled()
	bar.settings()
	expect(bar.openMicrophoneSettings).toHaveBeenCalledOnce()
})

function planVoiceBar() {
	const bar = new ControlBar({
		page: 'file:///app/index.html',
		continuous: () => true,
	} as ConstructorParameters<typeof ControlBar>[0])
	const senderFrame = { url: 'file:///app/control-bar.html' }
	const sender = { mainFrame: senderFrame }
	const create = vi.fn()
	const send = vi.fn()
	const session = new ControlSession({
		create,
		send,
		cancel: vi.fn(),
		release: vi.fn(async () => {}),
		paint: vi.fn(),
		approval: vi.fn(),
		provider: vi.fn(),
		answer: vi.fn(),
	})
	const replies = new PlanVoiceReplies(vi.fn(), (answer) => session.answers.add(answer))
	const dictation = new DictationGate()
	Object.assign(bar, {
		panel: {
			window: {
				isDestroyed: () => false,
				isVisible: () => true,
				webContents: sender,
			},
			session,
			dictation,
			visible: true,
			voice: { active: false },
			plan: { connected: true, replies },
		},
	})
	const sendFromBar = handlers.get('control-bar:send')
	if (!sendFromBar) throw new Error('The panel did not register a send handler')
	const submit = (text: string, token?: number) => sendFromBar({ sender, senderFrame }, text, token)
	return { create, send, session, dictation, replies, submit }
}

describe('a sentence finished after a pause, in the bar’s local voice', () => {
	/** The words arrive as the recognizer's sentence does; the page sends the ones it is offered. */
	function speaking() {
		const control = new ControlBar({
			page: 'file:///app/index.html',
			continuous: () => true,
		} as ConstructorParameters<typeof ControlBar>[0])
		const senderFrame = { url: 'file:///app/control-bar.html' }
		const webContents = { mainFrame: senderFrame, send: vi.fn() }
		const host = {
			create: vi.fn(async () => ({ id: 'own' })),
			send: vi.fn(async (_id: string, _text: string) => {}),
			cancel: vi.fn(async (_id: string) => {}),
			release: vi.fn(async () => {}),
			paint: vi.fn(),
			approval: vi.fn(),
			provider: vi.fn(),
			answer: vi.fn(),
		}
		const session = new ControlSession(host)
		const panel = {
			window: { isDestroyed: () => false, isVisible: () => true, webContents },
			session,
			dictation: new DictationGate(),
			visible: true,
			voice: { active: true, continuous: true },
		}
		Object.assign(control, { panel })
		const event = { sender: webContents, senderFrame }
		const hear = (text: string, overCard = false) =>
			(
				control as unknown as {
					transcript(p: object, text: string, review: boolean, overCard: boolean): void
				}
			).transcript(panel, text, session.state.running, overCard)
		/** The tokens the page was offered for what was heard. */
		const offered = () =>
			webContents.send.mock.calls
				.filter(([channel]) => channel === 'control-bar:voice-transcript')
				.map(([, value]) => value as { text: string; dictation: number })
		const submit = (text: string, token?: number) =>
			handlers.get('control-bar:send')!(event, text, token)
		async function begin(text = 'open the notes') {
			hear(text)
			await submit(text, offered().at(-1)?.dictation)
			webContents.send.mockClear()
		}
		/** The engine says the cancelled turn is over, and what follows from that has run. */
		async function over() {
			session.observe({
				kind: 'update',
				sessionId: 'own',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'cancelled',
					turnId: String(host.cancel.mock.calls.length),
				},
			})
			session.observe({ kind: 'state', sessionId: 'own', running: false, queued: [] })
			await Promise.resolve()
		}
		return { control, host, session, hear, offered, submit, begin, over, panel }
	}

	const requests = (host: ReturnType<typeof speaking>['host']) =>
		host.send.mock.calls.map(([, text]) => text)

	it('runs as one request while nothing has been done, with nothing asked', async () => {
		const bar = speaking()
		await bar.begin()
		bar.hear('and write tomorrow’s list')
		expect(bar.host.cancel).toHaveBeenCalledExactlyOnceWith('own')
		// Nothing new goes out before the first is really over.
		expect(requests(bar.host)).toEqual(['open the notes'])
		await bar.over()
		expect(requests(bar.host)).toEqual([
			'open the notes',
			'open the notes and write tomorrow’s list',
		])
		expect(bar.offered()).toEqual([])
	})

	it('takes more that is said while it is being stopped, and more after it went again', async () => {
		const bar = speaking()
		await bar.begin()
		bar.hear('and write')
		bar.hear('tomorrow’s list')
		expect(bar.host.cancel).toHaveBeenCalledOnce()
		await bar.over()
		expect(requests(bar.host).at(-1)).toBe('open the notes and write tomorrow’s list')
		await vi.waitFor(() => expect(bar.session.state.running).toBe(true))
		bar.hear('in bold')
		await bar.over()
		expect(requests(bar.host).at(-1)).toBe('open the notes and write tomorrow’s list in bold')
		expect(requests(bar.host)).toHaveLength(3)
	})

	it('asks to say it again, as before, once the task has done something', async () => {
		const bar = speaking()
		await bar.begin()
		bar.session.observe({
			kind: 'computer-pointer',
			sessionId: 'own',
			point: { kind: 'control', x: 1, y: 1 },
		})
		bar.hear('and write tomorrow’s list')
		expect(bar.host.cancel).not.toHaveBeenCalled()
		expect(bar.offered()).toEqual([{ text: 'and write tomorrow’s list', dictation: 0 }])
	})

	it('changes nothing with what was said while a card waited', async () => {
		const bar = speaking()
		await bar.begin()
		bar.hear('yes', true)
		expect(bar.host.cancel).not.toHaveBeenCalled()
		expect(bar.offered()).toEqual([{ text: 'yes', dictation: 0 }])
	})

	it('leaves a typed task alone', async () => {
		const bar = speaking()
		await bar.submit('open the notes')
		bar.hear('and write tomorrow’s list')
		expect(bar.host.cancel).not.toHaveBeenCalled()
		expect(bar.offered()).toEqual([{ text: 'and write tomorrow’s list', dictation: 0 }])
	})

	it('a press of Stop meanwhile keeps it stopped, and nothing is asked', async () => {
		const bar = speaking()
		await bar.begin()
		bar.hear('and write tomorrow’s list')
		bar.session.stop()
		await bar.over()
		await vi.waitFor(() => expect(bar.session.state.running).toBe(false))
		expect(requests(bar.host)).toEqual(['open the notes'])
		expect(bar.offered()).toEqual([])
	})
})

it('resolves a typed or authenticated spoken search locally even when the term is a device instruction', async () => {
	const { create, send, session, dictation, replies, submit } = planVoiceBar()
	await session.showReply(async () => 'Ekranı aç yazıyor.')
	const text = 'Yanıtlarda ekranı aç ara'
	await expect(submit(text, 0)).resolves.toMatchObject({
		problem: expect.any(String),
	})
	replies.observeUser(true)
	replies.reply('Unclaimed response')
	await expect(submit(text, dictation.offer(text, false))).resolves.toEqual({
		value: undefined,
	})
	expect(session.state.result).toBe('Önceki yanıt · Ekranı aç yazıyor.')
	expect(replies.view).toBeUndefined()
	await submit('Son yanıtı tekrar göster')
	expect(session.state.result).toBe('Önceki yanıt · Ekranı aç yazıyor.')
	const ambiguous = 'Teams’i aç?'
	replies.observeUser(true)
	replies.reply('Teams’i açtım.')
	await submit(ambiguous, dictation.offer(ambiguous, false))
	expect(session.state.result).toContain('soru olarak')
	expect(replies.view).toBeUndefined()
	expect(session.answers.lookup('Son yanıtı tekrar göster')).toBe(
		'Önceki yanıt · Ekranı aç yazıyor.',
	)
	expect(create).not.toHaveBeenCalled()
	expect(send).not.toHaveBeenCalled()
	session.close()
})

it.each([
	'Can you use my computer?',
	'Bilgisayarımı kullanabilir misin?',
	'Kannst du meinen Computer benutzen?',
	'¿Puedes ver mi pantalla?',
	'パソコンを操作できますか？',
	'Please type hello into the Terminal window.',
	'Terminal’e Selam yaz.',
	'Schreib Hallo ins Terminal',
])('leaves a question about computer use to the model in any language: %s', async (text) => {
	const { create, send, session, submit } = planVoiceBar()
	create.mockResolvedValue({ id: 'private' })
	await expect(submit(text)).resolves.toEqual({ value: undefined })
	expect(send).toHaveBeenCalledExactlyOnceWith('private', text)
	expect(session.state).toEqual({ running: true })
	session.close()
})

it.each([
	'Kannst du meinen Computer benutzen?',
	'¿Puedes ver mi pantalla?',
	'パソコンを操作できますか？',
])(
	'shows the voice model’s own answer to a spoken question about computer use: %s',
	async (text) => {
		const { send, session, dictation, replies, submit } = planVoiceBar()
		replies.observeUser(true)
		await expect(submit(text, dictation.offer(text, false))).resolves.toEqual({
			value: undefined,
		})
		replies.reply('Access is checked for each task.')
		expect(replies.view).toEqual({
			running: false,
			result: 'Access is checked for each task.',
		})
		expect(send).not.toHaveBeenCalled()
		session.close()
	},
)

it('offers recovery for a follow-up after a local reply without forwarding its transcript', async () => {
	const { create, send, session, dictation, replies, submit } = planVoiceBar()
	session.answers.add('Eight tabs.')
	const first = 'Show the last answer'
	replies.observeUser(true)
	await submit(first, dictation.offer(first, false))
	expect(session.state.result).toBe('Previous answer · Eight tabs.')
	const next = 'Türkiye’nin başkenti neresi?'
	replies.observeUser(true)
	replies.reply('The delayed assistant answer to the first utterance.')
	await expect(submit('Open Calendar', dictation.offer(next, false))).resolves.toMatchObject({
		problem: expect.any(String),
	})
	expect(send).not.toHaveBeenCalled()
	await expect(submit(next, dictation.offer(next, false))).resolves.toEqual({
		value: undefined,
	})
	replies.reply('Another uncorrelated final.')
	expect(replies.view).toBeUndefined()
	// The microphone button mutes now, so the line asks for no restart.
	expect(session.state.result).toContain('Voice replies paused. Ask again in a moment.')
	expect(session.answers.lookup('Show the last answer')).toBe('Previous answer · Eight tabs.')
	const ambiguous = 'Teams’i aç?'
	replies.observeUser(true)
	await submit(ambiguous, dictation.offer(ambiguous, false))
	expect(session.state.result).toContain('soru olarak')
	expect(create).not.toHaveBeenCalled()
	expect(send).not.toHaveBeenCalled()
	session.close()
})

it('uses a short current action in the floating title without pointer coordinates', () => {
	const view = {
		sessionId: 's',
		app: 'TextEdit',
		step: 'Click left at (300, 76)',
	}
	expect(activityTitle(view)).toBe('Clicking')
	expect(activityTitle({ ...view, step: 'Double-click left at (300, 76)' })).toBe('Double-clicking')
	expect(activityTitle({ ...view, waiting: true })).toBe('Working…')
	expect(activityTitle({ ...view, step: 'Typing' })).toBe('Typing')
	for (const step of [
		'Finding a window',
		'Checking controls',
		'Checking the pointer',
		'Inspecting detail',
		'Reading the screen',
	])
		expect(activityTitle({ ...view, step })).toBe(step)
})

describe('one-shot voice offers', () => {
	it('reserves the first final through a burst and never replays held or consumed requests', () => {
		const gate = new DictationGate()
		const first = gate.offer('Göster', false)
		expect(first).toBeGreaterThan(0)
		expect(gate.offer('second', false)).toBe(0)
		expect(gate.offer('held', true)).toBe(0)
		expect(gate.claim(0, 'held')).toBe(false)
		expect(gate.claim(first, 'Göster')).toBe(true)
		expect(gate.claim(first, 'Göster')).toBe(false)
		expect(gate.claim(0, 'second')).toBe(false)
	})

	it('releases skipped speech immediately and ignores stale sends or releases', () => {
		const gate = new DictationGate()
		const old = gate.offer('next', false)
		gate.release(old)
		const next = gate.offer('next', false)
		expect(next).toBeGreaterThan(old)
		gate.release(old)
		expect(gate.claim(old, 'next')).toBe(false)
		expect(gate.claim(next, 'next')).toBe(true)
	})

	it('rejects changed, cleared or delayed offers even if the original text arrives later', () => {
		vi.useFakeTimers()
		const gate = new DictationGate()
		const first = gate.offer('first', false)
		expect(gate.claim(first, 'different')).toBe(false)
		expect(gate.claim(first, 'first')).toBe(false)
		const muted = gate.offer('second', false)
		gate.clear()
		expect(gate.claim(muted, 'second')).toBe(false)
		const delayed = gate.offer('third', false)
		vi.advanceTimersByTime(3000)
		expect(gate.claim(delayed, 'third')).toBe(false)
		expect(gate.offer('review', true)).toBe(0)
		const next = gate.offer('fourth', false)
		expect(gate.claim(next, 'fourth')).toBe(true)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('releases an ignored renderer offer but preserves a synchronous send and the empty-final signal', async () => {
		const ipcRenderer = Object.assign(new EventEmitter(), {
			invoke: vi.fn(async () => ({ value: undefined })),
			send: vi.fn(),
		})
		const contextBridge = { exposeInMainWorld: vi.fn() }
		const source = readFileSync(new URL('../control-bar-preload.cts', import.meta.url), 'utf8')
		const js = ts.transpileModule(source, {
			compilerOptions: {
				module: ts.ModuleKind.CommonJS,
				target: ts.ScriptTarget.ES2022,
			},
		}).outputText
		runInNewContext(js, {
			exports: {},
			process: { platform: 'darwin' },
			require: () => ({ ipcRenderer, contextBridge }),
			Error,
			Promise,
		})
		const api = contextBridge.exposeInMainWorld.mock.calls[0]?.[1] as ControlBarApi
		api.draftPresence(true)
		expect(ipcRenderer.send).toHaveBeenCalledExactlyOnceWith('control-bar:draft-presence', true)
		ipcRenderer.send.mockClear()
		const progress = vi.fn()
		const offProgress = api.onPlanProgress?.(progress)
		ipcRenderer.emit('control-bar:plan-progress', {}, true)
		expect(progress).toHaveBeenCalledExactlyOnceWith(true)
		offProgress?.()
		let sent: Promise<void> | undefined
		const off = api.onVoiceTranscript?.((text, token) => {
			if (text === 'send') sent = api.send(text, token)
		})
		const deliver = (text: string, dictation: number) =>
			ipcRenderer.emit('control-bar:voice-transcript', {}, { text, dictation })
		deliver('skip', 1)
		expect(ipcRenderer.send).toHaveBeenCalledExactlyOnceWith('control-bar:voice-release', 1)
		await expect(api.send('skip', 1)).rejects.toThrow()
		deliver('blocked', 0)
		await expect(api.send('blocked', 0)).rejects.toThrow()
		deliver('send', 2)
		await sent
		expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('control-bar:send', 'send', 2)
		expect(ipcRenderer.send).toHaveBeenCalledOnce()
		await expect(api.send('send', 2)).rejects.toThrow()
		await api.send('typed')
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('control-bar:send', 'typed', undefined)
		off?.()
		await api.screenVoicePrepare?.()
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('control-bar:screen-voice-prepare', false)
		await api.screenVoicePrepare?.(true)
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('control-bar:screen-voice-prepare', true)
		await api.screenVoiceAsk?.('What is visible?')
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
			'control-bar:screen-voice-ask',
			'What is visible?',
		)
		await api.screenAccess?.()
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('control-bar:screen-access')
		await api.screenAccessAction?.('settings')
		expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
			'control-bar:screen-access-action',
			'settings',
		)
	})
})

describe('screen and microphone on a private panel', () => {
	const screenQuestion = 'Ekranda ne görüyorsun?'
	const created = { type: 'session.created', session: { id: 'private' } }
	const batch = (intent: object, seq = 1) => ({
		type: 'computer.commands',
		batch_seq: seq,
		updates: [
			{
				op: 'begin',
				command_id: seq === 1 ? 'c' : `c${seq}`,
				command_type: 'computer.text',
				input_video_capture_ntp_ms: Date.now() + 2208988800000,
			},
			{
				op: 'ready',
				command_id: seq === 1 ? 'c' : `c${seq}`,
				input_video_capture_ntp_ms: Date.now() + 2208988800000,
				command: { type: 'computer.text', text: JSON.stringify(intent) },
			},
		],
	})

	type DraftFocus = NonNullable<ConstructorParameters<typeof ControlBar>[0]['focusDraftAtPoint']>
	function setup(direct = false, drafts = false, focusDraftAtPoint?: DraftFocus) {
		let fullAccess = direct
		vi.useFakeTimers()
		vi.stubGlobal('process', {
			...process,
			platform: 'darwin',
			getSystemVersion: () => '15.6',
		})
		const frame = { url: 'file:///app/control-bar.html' }
		const sender = { mainFrame: frame, send: vi.fn() }
		const event = { sender, senderFrame: frame }
		let allowed = true
		const computerScreenVoice = vi.fn(async () => ({
			id: 'private',
			sdp: 'answer',
			...(drafts ? { terminalDraft: true } : {}),
		}))
		const readDraftBoundary = vi.fn(async (_input: { focusIfNeeded?: () => boolean }) => ({
			stamp: 'b'.repeat(64),
			atEnd: true,
			boundary: 'word',
		}))
		const clearPermit = {
			x: -210,
			y: 230,
			characters: 7,
			clear: vi.fn(async () => true),
			close: vi.fn(async () => {}),
		}
		const prepareClear = vi.fn(async () => clearPermit)
		const draftPermit = {
			x: -210,
			y: 230,
			insert: vi.fn(async () => true),
			close: vi.fn(async () => {}),
		}
		const prepareDraft = vi.fn(async (_input: { focusIfNeeded?: () => boolean }) => draftPermit)
		const voiceHealth = vi.fn()
		const screenIssue = vi.fn()
		const send = vi.fn()
		const cancel = vi.fn(async () => {})
		const computerLiveEscapes = vi.fn(
			async (_id: string, _screen: string): Promise<number | undefined> => 0,
		)
		const computerLiveInput = vi.fn(
			async (_id: string, _screen: string, _input: LiveInputRequest): Promise<LiveInputReply> => ({
				status: 'sent',
			}),
		)
		const computerLiveStop = vi.fn(
			async (_id: string, _screen: string, _expiresAt: number): Promise<void> => {},
		)
		const bar = new ControlBar({
			page: 'file:///app/index.html',
			continuous: () => true,
			computerAllowed: () => allowed,
			fullAccess: () => fullAccess,
			focusDraftAtPoint,
			readDraftBoundary,
			prepareClear,
			prepareDraft,
			voiceHealth,
			screenIssue,
			operator: {
				computerScreenVoice,
				computerLiveEscapes,
				computerLiveInput,
				computerLiveStop,
			},
		} as unknown as ConstructorParameters<typeof ControlBar>[0])
		const session = new ControlSession({
			create: async () => ({ id: 'reserved' }),
			send,
			cancel,
			finished: (outcome, app) =>
				(panel as { live?: LiveScreenSession }).live?.settled(outcome, app),
			release: vi.fn(),
			paint: vi.fn(),
			approval: vi.fn(),
			provider: vi.fn(),
			answer: vi.fn(),
		})
		const panel = {
			window: {
				isDestroyed: () => false,
				isVisible: () => true,
				getBounds: () => ({ x: -400, y: 0, width: 300, height: 40 }),
				webContents: sender,
			},
			voice: { active: false, noteTask: vi.fn(), cancel: vi.fn() },
			display: {
				id: 42,
				selected: true,
				clear: vi.fn(),
				taskContext: vi.fn(() => '42:current'),
				// One shared screen: it is the one shown large, and the whole picture is it.
				shownDisplay: vi.fn(() => ({ id: 42, bounds: { x: 0, y: 0, width: 1500, height: 800 } })),
				large: vi.fn((at: { x: number; y: number }) => at),
				pictureSize: vi.fn((size: unknown) => size),
				pointerPoint: vi.fn(({ x, y }: { x: number; y: number }) => ({
					x: x / 2,
					y: y / 2,
				})),
				controlPoint: vi.fn(
					(_at: { x: number; y: number }): { x: number; y: number } | undefined => ({
						x: 1500,
						y: 800,
					}),
				),
			},
			session,
			dictation: new DictationGate(),
			position: { docked: false },
			visible: true,
			ready: true,
		}
		// The ring round the place a question is about: recorded, never drawn.
		const askingInk = { show: vi.fn(async () => true), clear: vi.fn() }
		Object.assign(bar, { panel, askingInk })
		const call = (method: string, ...args: unknown[]) =>
			handlers.get(`control-bar:${method}`)!(event, ...args)
		const wire = (data: unknown, turn?: number, size?: unknown) =>
			listeners.get('control-bar:screen-voice-event')!(event, data, turn, size)
		const start = async () => {
			expect(await call('screen-voice-start', 'offer')).toEqual({
				value: 'answer',
			})
			wire(created)
		}
		const task = (turn?: number, text = 'Open Calculator.') =>
			wire(batch({ kind: 'task', text }), turn)
		const questionEvent = (data: unknown) =>
			listeners.get('control-bar:screen-question-event')!(event, data)
		const ask = async () => {
			expect(await call('screen-question-start', 'offer', ` ${screenQuestion} `)).toEqual({
				value: 'answer',
			})
			questionEvent(created)
		}
		const ended = () =>
			sender.send.mock.calls
				.filter(([channel]) => channel === 'control-bar:screen-question-ended')
				.map(([, success]) => success)
		const revoke = () => {
			allowed = false
			bar.interruptVoice()
		}
		return {
			askingInk,
			event,
			call,
			wire,
			ask,
			questionEvent,
			ended,
			start,
			task,
			revoke,
			send,
			cancel,
			session,
			computerScreenVoice,
			computerLiveEscapes,
			computerLiveInput,
			computerLiveStop,
			readDraftBoundary,
			prepareClear,
			prepareDraft,
			draftPermit,
			clearPermit,
			disableFullAccess: () => {
				fullAccess = false
			},
			voiceHealth,
			screenIssue,
			bar,
			display: panel.display,
		}
	}

	describe("the service's memory across live sessions", () => {
		type Offer = {
			history: { id: string }
			state_snapshot: { tasks: unknown[] }
		}
		type Sent = { owner?: string; offer: Offer; fresh: Offer }
		function remembering(direct = false) {
			const made = setup(direct)
			const sent: Sent[] = []
			const resumes: ({ unfinished: boolean; stopped?: boolean } | undefined)[] = []
			const answers: { owner: string; memory: string }[] = []
			made.computerScreenVoice.mockImplementation((async (...args: unknown[]) => {
				resumes.push(args[3] as never)
				sent.push(args[5] as Sent)
				return {
					id: 'private',
					sdp: 'answer',
					...(answers.shift() ?? { memory: 'offered', owner: 'me' }),
					context: { bytes: 900 },
				}
			}) as never)
			const update = (id: string, state: string, revision = 0) =>
				made.wire({
					type: 'memory.update',
					update: {
						update_id: id,
						base_revision: revision,
						next_task_id: 2,
						upsert_tasks: [{ id: 1, state }],
					},
				})
			const lose = () => made.call('screen-voice-lost')
			const marks = () => made.screenIssue.mock.calls.map(([word]) => word)
			const sentTo = (channel: string) =>
				made.event.sender.send.mock.calls.filter(([name]) => name === channel)
			/** A session that is ready and restored what it was offered. */
			const open = async () => {
				const answered = answers[0]?.memory
				await made.call('screen-voice-start', 'offer')
				const last = sent.at(-1) as Sent & {
					offer: { state_snapshot: { revision: number } }
					fresh: { state_snapshot: { revision: number } }
				}
				const offered = answered === 'fresh' ? last.fresh : last.offer
				made.wire({
					type: 'session.created',
					session: { id: 'private' },
					state_revision: (offered as typeof last.offer).state_snapshot.revision,
					history: { id: offered.history.id },
				})
				expect(await made.call('screen-voice-ready')).toEqual({ value: true })
			}
			return {
				...made,
				open,
				sent,
				resumes,
				answers,
				update,
				lose,
				marks,
				sentTo,
			}
		}

		it('commits an update, answers it and offers it to the session that takes over', async () => {
			const { open, update, lose, sent, resumes, sentTo, marks, wire, screenIssue } = remembering()
			await open()
			update('u-1', 'active')
			expect(sentTo('control-bar:screen-memory')).toEqual([
				[
					'control-bar:screen-memory',
					{
						sessionId: 'private',
						answer: expect.objectContaining({
							type: 'memory.updated',
							update_id: 'u-1',
							outcome: 'committed',
							revision: 1,
						}),
					},
				],
			])
			await lose()
			await open()
			expect(sent[1]?.owner).toBe('me')
			expect(sent[1]?.offer.history.id).toBe(sent[0]?.offer.history.id)
			expect(sent[1]?.offer.state_snapshot.tasks).toEqual([{ id: 1, state: 'active' }])
			expect(resumes[1]?.unfinished).toBe(true)
			// Reading a batch is not work: one with nothing in it says nothing about going on.
			wire({ type: 'computer.commands', batch_seq: 1, updates: [] })
			expect(marks()).not.toContain('screenWentOn')
			expect(screenIssue).toHaveBeenCalledWith('screenContextBytes', {
				bytes: 900,
			})
			expect(screenIssue).toHaveBeenCalledWith('screenTasksCarried', {
				count: 1,
			})
		})

		it('marks that work went on at the first task the replacing session hands on', async () => {
			const { open, update, lose, task, marks } = remembering(true)
			await open()
			update('u-1', 'active')
			await lose()
			await open()
			expect(marks()).not.toContain('screenWentOn')
			task(1)
			await vi.advanceTimersByTimeAsync(0)
			expect(marks().filter((word) => word === 'screenWentOn')).toHaveLength(1)
		})

		it('does not rest a muted voice while a lost session with open work is replaced', async () => {
			const { open, update, call, lose } = remembering()
			await open()
			update('u-1', 'active')
			await lose()
			await expect(call('voice-at-rest')).resolves.toEqual({ value: false })
		})

		it('keeps a task stopped that the service records only after the stop', async () => {
			const { open, update, lose, resumes, sent, bar } = remembering()
			await open()
			bar['personStopped'](bar['panel'] as never)
			update('u-1', 'active')
			await lose()
			await open()
			expect(resumes[1]).toMatchObject({ unfinished: false, stopped: true })
			expect(sent[1]?.offer.state_snapshot.tasks).toEqual([])
		})

		it('takes back what a session changed that did not restore its offer', async () => {
			const { open, update, call, wire, lose, sent } = remembering()
			await open()
			update('u-1', 'active')
			await lose()
			await call('screen-voice-start', 'offer')
			wire({
				type: 'memory.update',
				update: { update_id: 'u-2', base_revision: 1, delete_task_ids: [1] },
			})
			wire({ type: 'session.created', session: { id: 'private' } })
			await lose()
			await open()
			expect(sent[2]?.offer.state_snapshot).toMatchObject({
				revision: 1,
				tasks: [{ id: 1, state: 'active' }],
			})
		})

		it('offers a session started by hand nothing of earlier ones unless the person allows it', async () => {
			for (const recall of [false, true]) {
				const made = remembering()
				Object.assign(made.bar['options'], { historyRecall: () => recall })
				await made.open()
				made.update('u-1', 'done')
				await made.call('voice-cancel')
				await made.open()
				const [first, second] = made.sent
				expect(second?.offer.history.id === first?.offer.history.id).toBe(recall)
				expect(second?.offer.state_snapshot.tasks).toHaveLength(recall ? 1 : 0)
				vi.unstubAllGlobals()
				handlers.clear()
				listeners.clear()
			}
		})

		it('drops the record and the memory with the cleared voice history', async () => {
			const made = remembering()
			const history = {
				generation: 0,
				voice: vi.fn(),
				add: vi.fn(),
				account: vi.fn(),
				end: vi.fn(),
				recall: vi.fn(() => []),
				abandoned: vi.fn(),
			}
			Object.assign(made.bar['options'], { history })
			await made.open()
			made.update('u-1', 'active')
			made.bar['panel']?.recap?.requested('Send the private note.')
			history.generation = 1
			await made.lose()
			await made.open()
			expect(made.resumes[1]).not.toHaveProperty('request')
			expect(made.resumes[1]?.unfinished).toBe(false)
			expect(made.sent[1]?.offer.state_snapshot.tasks).toEqual([])
		})

		it('does not send the memory again to a service that refused it over the request', async () => {
			const { open, lose, sent, answers, marks } = remembering()
			answers.push({ memory: 'unsupported', owner: 'me' })
			await open().catch(() => {})
			await lose()
			await open().catch(() => {})
			expect(sent[1]).toBeUndefined()
			expect(marks()).toContain('screenMemoryRefused')
		})

		it('does not rest a muted voice while the service holds a task as under way', async () => {
			const { open, update, call } = remembering()
			await open()
			await expect(call('voice-at-rest')).resolves.toEqual({ value: true })
			update('u-1', 'queued')
			await expect(call('voice-at-rest')).resolves.toEqual({ value: false })
			update('u-2', 'done', 1)
			await expect(call('voice-at-rest')).resolves.toEqual({ value: true })
		})

		it('goes on with nothing the person stopped', async () => {
			const { open, update, lose, resumes, screenIssue, bar } = remembering()
			await open()
			update('u-1', 'active')
			const panel = bar['panel'] as never
			bar['personStopped'](panel)
			await lose()
			await open()
			expect(resumes[1]).toMatchObject({ unfinished: false, stopped: true })
			expect(screenIssue).toHaveBeenCalledWith('screenTaskStopped', {
				count: 1,
			})
		})

		it('takes the empty memory where the engine says the sign-in is another one', async () => {
			const { open, update, lose, sent, answers, resumes } = remembering()
			await open()
			update('u-1', 'active')
			answers.push({ memory: 'fresh', owner: 'other' })
			await lose()
			await open()
			await lose()
			await open()
			expect(sent[2]?.owner).toBe('other')
			expect(sent[2]?.offer.history.id).toBe(sent[1]?.fresh.history.id)
			expect(sent[2]?.offer.state_snapshot.tasks).toEqual([])
			// Nothing of the first sign-in's record is told to the sessions of the other.
			expect(resumes[2]).toMatchObject({ unfinished: false, done: [], unsure: [] })
		})

		it('starts another history after one that was not restored, and after two goes without', async () => {
			const { call, event, wire, sent, sentTo, marks, lose } = remembering()
			const open = async () => {
				await call('screen-voice-start', 'offer')
				wire({ type: 'session.created', session: { id: 'private' } })
			}
			await open()
			expect(sentTo('control-bar:screen-voice-lost')).toEqual([
				['control-bar:screen-voice-lost', true],
			])
			await lose()
			await open()
			await lose()
			await open()
			expect(sent[1]?.offer.history.id).not.toBe(sent[0]?.offer.history.id)
			expect(sent[2]).toBeUndefined()
			expect(marks()).toContain('screenMemoryNotRestored')
			expect(event.sender.send).not.toHaveBeenCalledWith(
				'control-bar:voice-failed',
				expect.anything(),
			)
			// Neither is it offered to a session they start anew, so voice does not drop twice each time.
			await call('voice-cancel')
			await open()
			expect(sent[3]).toBeUndefined()
		})
	})

	it('with Full access, one Escape on the keyboard interrupts the live session and two quick ones stop it', async () => {
		const { start, computerLiveEscapes, bar, event } = setup(true)
		await start()
		await vi.advanceTimersByTimeAsync(100)
		expect(computerLiveEscapes).toHaveBeenCalledWith(expect.any(String), 'private')
		const shared = bar['panel']?.shared
		if (!shared) throw new Error('Expected a shared voice session')
		const pressed = vi.spyOn(shared, 'escapePressed')
		computerLiveEscapes.mockResolvedValue(1)
		await vi.advanceTimersByTimeAsync(100)
		expect(pressed).toHaveBeenCalledExactlyOnceWith(false)
		expect(bar['panel']?.shared).toBe(shared)
		computerLiveEscapes.mockResolvedValue(2)
		await vi.advanceTimersByTimeAsync(100)
		expect(pressed).toHaveBeenLastCalledWith(true)
		expect(bar['panel']?.shared).toBeUndefined()
		expect(event.sender.send).toHaveBeenCalledWith(
			'control-bar:voice-failed',
			'Voice input stopped.',
		)
		// Nothing is read once the session has stopped.
		const reads = computerLiveEscapes.mock.calls.length
		await vi.advanceTimersByTimeAsync(1000)
		expect(computerLiveEscapes).toHaveBeenCalledTimes(reads)
	})

	it.each(['clear', 'a second Escape', 'stop', 'session end'])(
		'keeps what the model writes on the shared display through a task, until %s',
		async (end) => {
			const draw = vi.spyOn(LiveBoard.prototype, 'draw').mockResolvedValue(true)
			const clear = vi.spyOn(LiveBoard.prototype, 'clear').mockReturnValue()
			try {
				const { start, wire, bar, send, computerLiveEscapes, revoke } = setup(true)
				await start()
				clear.mockClear()
				const size = { width: 1600, height: 900 }
				const drawing = (batch_seq: number, command_id: string, command: object) =>
					wire(
						{
							type: 'computer.commands',
							batch_seq,
							updates: [{ op: 'ready', command_id, command }],
						},
						1,
						size,
					)
				drawing(1, 'words', {
					type: 'computer.label',
					at: [800, 450],
					text: 'Here',
				})
				await vi.advanceTimersByTimeAsync(50)
				expect(draw).toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining({ id: 42 }),
					expect.objectContaining({ kind: 'label', text: 'Here' }),
					size,
					expect.any(Function),
				)
				expect((draw.mock.calls[0]?.[3] as () => boolean)()).toBe(true)
				const begun = batch({ kind: 'task', text: 'Open Calculator.' })
				wire({ ...begun, batch_seq: 2 }, 1, size)
				await vi.advanceTimersByTimeAsync(50)
				expect(send).toHaveBeenCalledOnce()
				expect(clear).not.toHaveBeenCalled()
				if (end === 'clear') drawing(3, 'clear', { type: 'computer.annotations.clear' })
				if (end === 'a second Escape') {
					// One Escape interrupts and leaves the drawings; two quickly end the session.
					computerLiveEscapes.mockResolvedValue(1)
					await vi.advanceTimersByTimeAsync(150)
					expect(clear).not.toHaveBeenCalled()
					computerLiveEscapes.mockResolvedValue(2)
				}
				if (end === 'stop') bar.stop()
				if (end === 'session end') revoke()
				await vi.advanceTimersByTimeAsync(150)
				expect(clear).toHaveBeenCalled()
			} finally {
				draw.mockRestore()
				clear.mockRestore()
			}
		},
	)

	it('shows the session pointer where a live drag starts and, once it went out, where it ends', async () => {
		const { start, bar, computerLiveInput } = setup(true)
		const show = vi.fn()
		Object.assign(bar, { pointer: { show, clear: vi.fn(), prepare: vi.fn() } })
		await start()
		const shared = bar['panel']?.shared
		if (!shared) throw new Error('Expected a shared voice session')
		const liveInput = shared['host'].liveInput
		if (!liveInput) throw new Error('Expected live input with Full access')
		const drag: LiveInputRequest = {
			kind: 'drag',
			path: [
				{ x: 100, y: 200 },
				{ x: 140, y: 220 },
				{ x: 300, y: 400 },
			],
			durations: [0, 250],
			modifiers: [],
			expiresAt: Date.now() + 4000,
		}
		await expect(liveInput(drag, new AbortController().signal)).resolves.toEqual({
			status: 'sent',
		})
		expect(computerLiveInput).toHaveBeenCalledExactlyOnceWith('reserved', 'private', drag)
		// The person's own pointer stays put; the session's own one shows the drag.
		expect(show.mock.calls).toEqual([
			[{ kind: 'move', x: 50, y: 100 }],
			[{ kind: 'drag', x: 150, y: 200 }, true],
		])
		// A drag that was refused, or may not have gone out, shows only where it would start.
		show.mockClear()
		computerLiveInput.mockResolvedValueOnce({
			status: 'refused',
			cause: 'path',
		})
		await liveInput(drag, new AbortController().signal)
		expect(show.mock.calls).toEqual([[{ kind: 'move', x: 50, y: 100 }]])
	})

	it('marks a live input it refuses before asking the engine as one that sent nothing', async () => {
		const { start, bar, computerLiveInput, display } = setup(true)
		await start()
		const liveInput = bar['panel']?.shared?.['host'].liveInput
		if (!liveInput) throw new Error('Expected live input with Full access')
		display.selected = false
		const key: LiveInputRequest = {
			kind: 'key',
			key: 'a',
			modifiers: [],
			expiresAt: Date.now() + 4000,
		}
		await expect(liveInput(key, new AbortController().signal)).rejects.toBeInstanceOf(
			LiveInputNotSent,
		)
		expect(computerLiveInput).not.toHaveBeenCalled()
	})

	it('sends live text only to a well-formed window, and refuses any other before asking the engine', async () => {
		const { start, bar, computerLiveInput } = setup(true)
		await start()
		const liveInput = bar['panel']?.shared?.['host'].liveInput
		if (!liveInput) throw new Error('Expected live input with Full access')
		const text = (window: unknown) =>
			({
				kind: 'text',
				text: 'Hello',
				modifiers: [],
				expiresAt: Date.now() + 4000,
				window,
			}) as LiveInputRequest
		for (const window of [
			{ hwnd: 0, pid: 501, app: 'Notes' },
			{ hwnd: 7, pid: 2 ** 31, app: 'Notes' },
			{ hwnd: 7, pid: 501, app: ' Notes' },
			{ hwnd: 7, pid: 501, app: 'Notes\nmore' },
			{ hwnd: 7, pid: 501, app: 'Notes', extra: true },
			null,
		])
			await expect(liveInput(text(window), new AbortController().signal)).rejects.toBeInstanceOf(
				LiveInputNotSent,
			)
		expect(computerLiveInput).not.toHaveBeenCalled()
		const window = { hwnd: 7, pid: 501, app: 'Notes' }
		await liveInput(text(window), new AbortController().signal)
		expect(computerLiveInput).toHaveBeenCalledExactlyOnceWith(
			'reserved',
			'private',
			expect.objectContaining({ kind: 'text', window }),
		)
	})

	it('moves the session pointer along a live drag as it runs, and stops it in the engine when the session does', async () => {
		const { start, bar, computerLiveInput, computerLiveStop } = setup(true)
		const show = vi.fn()
		Object.assign(bar, { pointer: { show, clear: vi.fn(), prepare: vi.fn() } })
		await start()
		const liveInput = bar['panel']?.shared?.['host'].liveInput
		if (!liveInput) throw new Error('Expected live input with Full access')
		const drag: LiveInputRequest = {
			kind: 'drag',
			path: [
				{ x: 100, y: 200 },
				{ x: 140, y: 220 },
				{ x: 300, y: 400 },
			],
			durations: [0, 250],
			modifiers: [],
			expiresAt: Date.now() + 4000,
		}
		let answer: (reply: LiveInputReply) => void = () => {}
		computerLiveInput.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = resolve
				}),
		)
		const controller = new AbortController()
		const pending = liveInput(drag, controller.signal)
		await vi.advanceTimersByTimeAsync(0)
		// The pointer sets off for a point as the drag does, and takes as long as the drag takes: the
		// first leg is about 22 points at the helper's pace, about 4 ms; the second takes its 250.
		const move = [{ kind: 'move', x: 50, y: 100 }]
		const first = [{ kind: 'drag', x: 70, y: 110 }, false, expect.closeTo(4.3, 0)]
		const second = [{ kind: 'drag', x: 150, y: 200 }, false, expect.closeTo(250, 0)]
		expect(show.mock.calls).toEqual([move, first])
		await vi.advanceTimersByTimeAsync(5)
		expect(show.mock.calls).toEqual([move, first, second])
		expect(computerLiveStop).not.toHaveBeenCalled()
		// The reply it belongs to is interrupted: the engine stops the drag where it is.
		controller.abort()
		expect(computerLiveStop).toHaveBeenCalledExactlyOnceWith('reserved', 'private', drag.expiresAt)
		answer({ status: 'uncertain', cause: 'drag_stopped' })
		await expect(pending).resolves.toEqual({
			status: 'uncertain',
			cause: 'drag_stopped',
		})
		expect(show).toHaveBeenCalledTimes(3)
		// A drag refused after its pointer set off goes back to where it would have started, and one
		// that answered at once never sets off.
		show.mockClear()
		computerLiveInput.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = resolve
				}),
		)
		const refused = liveInput(drag, new AbortController().signal)
		await vi.advanceTimersByTimeAsync(5)
		answer({ status: 'refused', cause: 'visual_input' })
		await expect(refused).resolves.toEqual({
			status: 'refused',
			cause: 'visual_input',
		})
		await vi.advanceTimersByTimeAsync(1000)
		expect(show.mock.calls).toEqual([move, first, second, move])
		expect(computerLiveStop).toHaveBeenCalledOnce()
	})

	it('reads the Escape count without Full access too, so that Escape interrupts in every mode', async () => {
		const { start, computerLiveEscapes, bar } = setup(false)
		await start()
		await vi.advanceTimersByTimeAsync(100)
		expect(computerLiveEscapes).toHaveBeenCalledWith(expect.any(String), 'private')
		const shared = bar['panel']?.shared
		if (!shared) throw new Error('Expected a shared voice session')
		const pressed = vi.spyOn(shared, 'escapePressed')
		computerLiveEscapes.mockResolvedValue(1)
		await vi.advanceTimersByTimeAsync(100)
		expect(pressed).toHaveBeenCalledExactlyOnceWith(false)
		expect(bar['panel']?.shared).toBe(shared)
	})

	it.each([false, true])(
		'reports only a current typed drawing failure (newer reply: %s)',
		async (newer) => {
			const { call, event, session, send } = setup()
			let settle!: (shown: boolean) => void
			const show = vi.spyOn(ControlInk.prototype, 'show').mockReturnValueOnce(
				new Promise((resolve) => {
					settle = resolve
				}),
			)
			try {
				const pending = call('send', 'Draw a line')
				const current = show.mock.calls[0]?.[2]
				expect(current?.()).toBe(true)
				if (newer) await session.showReply(async () => 'A newer answer.')
				expect(current?.()).toBe(!newer)
				settle(false)
				await pending
				const visibleError = event.sender.send.mock.calls.some(
					([channel, state]) =>
						channel === 'control-bar:state' && state?.error === 'I couldn’t show the drawing.',
				)
				expect(visibleError).toBe(!newer)
				if (newer) expect(session.state.result).toBe('A newer answer.')
				expect(send).not.toHaveBeenCalled()
			} finally {
				show.mockRestore()
			}
		},
	)

	it('binds a complete route to the local microphone boundary and waits for activation and idle', async () => {
		const { event, start, send, session, voiceHealth } = setup(true)
		await start()
		const size = { width: 1024, height: 664 }
		const command = batch({
			kind: 'navigate',
			start: 'launch',
			app: 'Chat',
			steps: ['People', 'Ada'],
		})
		listeners.get('control-bar:screen-voice-event')!(
			event,
			command,
			{ speaking: 1, live: true },
			size,
		)
		const settle = listeners.get('control-bar:screen-speech-settled')!
		settle(event, 1, size, 'old')
		expect(send).not.toHaveBeenCalled()
		settle(event, 1, size, 'private')
		settle(event, 1, size, 'private')
		await vi.advanceTimersByTimeAsync(0)
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Launch Chat.')
		for (const [i, result] of [
			'Work Chat is in front.',
			'Control selected.',
			'A matching view opened.',
		].entries()) {
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'end_turn',
					turnId: `route-${i}`,
					result,
					...(i === 0
						? {
								panelReport: 'app' as const,
								panelAppName: 'Work Chat',
								panelAppFrontmost: true as const,
							}
						: {
								panelReport: 'window' as const,
								panelEffect: i === 1 ? ('selected' as const) : ('opened' as const),
							}),
				},
			})
			expect(send).toHaveBeenCalledTimes(i + 1)
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
			await vi.advanceTimersByTimeAsync(0)
		}
		expect(send.mock.calls).toEqual([
			['reserved', 'Launch Chat.'],
			['reserved', 'Click "People" in foreground "Work Chat".'],
			['reserved', 'Click "Ada" in foreground "Work Chat".'],
		])
		expect(voiceHealth.mock.calls.flat()).toContain('voiceNavigationComplete')
	})

	it.each(['live', 'reviewed', 'typed', 'unverified'])(
		'only hides the verified automatic voice activation (%s)',
		async (mode) => {
			const { start, call, task, wire, session, send, voiceHealth } = setup(mode !== 'reviewed')
			await start()
			if (mode === 'typed') await call('send', 'Launch ChatGPT.')
			else task(1, 'Launch ChatGPT.')
			if (mode === 'reviewed') {
				const { value } = (await call('state')) as {
					value: { approval: { id: string } }
				}
				expect(send).not.toHaveBeenCalled()
				await call('answer', value.approval.id, 'allow')
			}
			await vi.advanceTimersByTimeAsync(0)
			expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Launch ChatGPT.')
			const result = 'ChatGPT is in front.'
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'end_turn',
					turnId: 'launch',
					panelReport: 'app',
					panelAppName: 'ChatGPT',
					panelAppFrontmost: mode === 'unverified' ? undefined : true,
					result,
				},
			})
			expect(voiceHealth.mock.calls.flat()).not.toContain('voiceAppActivated')
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
			const state = await call('state')
			expect(state).toHaveProperty('value.running', false)
			if (mode === 'live') {
				expect(state).not.toHaveProperty('value.result')
				expect(voiceHealth.mock.calls.flat()).toContain('voiceAppActivated')
				wire(batch({ kind: 'reply', text: 'Eight tabs are open.' }, 2), 2)
				expect(await call('state')).toHaveProperty('value.result', 'Eight tabs are open.')
			} else expect(state).toHaveProperty('value.result', result)
		},
	)

	it.each(['mute', 'interruption', 'restart'])(
		'never revives an earlier app result after a spoken visibility question and %s',
		async (end) => {
			const { start, call, wire, session, send } = setup(true)
			await start()
			wire(batch({ kind: 'task', text: 'Launch Teams.' }), 1)
			await vi.advanceTimersByTimeAsync(0)
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'end_turn',
					result: 'Teams is in front.',
					turnId: 'first',
					panelReport: 'app',
					panelAppFrontmost: true,
				},
			})
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
			expect(await call('state')).toHaveProperty('value.result', 'Teams is in front.')
			const answer = batch({ kind: 'reply', text: 'Codex görünüyor.' })
			wire(
				{
					...answer,
					batch_seq: 2,
					updates: answer.updates.map((item) => ({
						...item,
						command_id: 'answer',
					})),
				},
				2,
			)
			expect(await call('state')).toHaveProperty('value.result', 'Codex görünüyor.')
			if (end === 'interruption') wire({ type: 'computer.input.nack' }, 2)
			else await call('voice-cancel')
			if (end === 'restart') await start()
			expect(await call('state')).not.toHaveProperty('value.result', 'Teams is in front.')
			expect(send).toHaveBeenCalledOnce()
		},
	)

	it('records repeated answers and accepted tasks without their content or identifiers', async () => {
		const { start, event, wire, session, voiceHealth, send } = setup(true)
		await start()
		const report = listeners.get('control-bar:screen-voice-health')!
		for (const turn of [1, 2, 3, 4]) {
			vi.advanceTimersByTime(1000)
			report(event, 'input')
			report(event, 'outbound')
			const intent =
				turn <= 2
					? { kind: 'reply', text: 'Private answer' }
					: { kind: 'task', text: 'Open Notes.' }
			const command = batch(intent)
			wire(
				{
					...command,
					batch_seq: turn,
					updates: command.updates.map((u) => ({
						...u,
						command_id: `private-${turn}`,
					})),
				},
				turn,
			)
			if (turn <= 2) continue
			await vi.advanceTimersByTimeAsync(0)
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'end_turn',
					result: 'Private result',
				},
			})
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
		}
		expect(send).toHaveBeenCalledTimes(2)
		expect(voiceHealth.mock.calls).toEqual([
			['voiceSessionVerified'],
			...['voiceAnswer', 'voiceAnswer', 'voiceTask', 'voiceTask'].flatMap((result) => [
				['voiceHealth.input'],
				['voiceHealth.outbound'],
				[result],
				...(result === 'voiceTask' ? [['voiceEffectUnverified']] : []),
			]),
		])
	})

	it('counts every answer sent, and always records one that did not succeed', async () => {
		const { start, event, voiceHealth, screenIssue } = setup(true)
		await start()
		const report = listeners.get('control-bar:screen-voice-health')!
		voiceHealth.mockClear()
		screenIssue.mockClear()
		report(event, 'input')
		for (const stage of [
			'resultSent.succeeded',
			'resultHasTimestamp',
			'resultSent.succeeded',
			'resultHasTimestamp',
			'resultSent.failed',
			'resultSent.failed',
			'resultSent.skipped',
		])
			report(event, stage)
		// None of them is folded into one per burst of input.
		expect(voiceHealth.mock.calls.flat()).toEqual([
			'voiceHealth.input',
			'voiceHealth.resultSent.succeeded',
			'voiceHealth.resultHasTimestamp',
			'voiceHealth.resultSent.succeeded',
			'voiceHealth.resultHasTimestamp',
			'voiceHealth.resultSent.failed',
			'voiceHealth.resultSent.failed',
			'voiceHealth.resultSent.skipped',
		])
		// The ones that say a command did not succeed reach the log a packaged app keeps.
		expect(screenIssue.mock.calls.flat()).toEqual([
			'voiceHealth.resultSent.failed',
			'voiceHealth.resultSent.failed',
			'voiceHealth.resultSent.skipped',
		])
	})

	it.each(['verified', 'unverified', 'unknown app', 'intervened'])(
		'binds a spoken launch and selection to a fresh view of the verified application (%s)',
		async (scenario) => {
			const { start, task, session, send, bar } = setup(true)
			await start()
			task(1, 'Launch Chat then click "Ada Yılmaz (You)".')
			await vi.advanceTimersByTimeAsync(0)
			expect(send.mock.calls).toEqual([['reserved', 'Launch Chat.']])
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					stopReason: 'end_turn',
					turnId: 'activate',
					result: 'Untrusted App is in front.',
					panelReport: 'app',
					panelAppFrontmost: scenario === 'unverified' ? undefined : true,
					panelAppName: scenario === 'unknown app' ? undefined : 'Work Chat',
				},
			})
			expect(send).toHaveBeenCalledOnce()
			if (scenario === 'intervened')
				bar.observe({
					kind: 'activity',
					phase: 'computer-paused',
					at: Date.now(),
					sessionId: 'reserved',
				})
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
			await vi.advanceTimersByTimeAsync(0)
			if (scenario === 'verified') {
				expect(send.mock.calls[1]).toEqual([
					'reserved',
					'Click "Ada Yılmaz (You)" in foreground "Work Chat".',
				])
				expect(send).toHaveBeenCalledTimes(2)
			} else expect(send).toHaveBeenCalledOnce()
		},
	)

	it.each([true, false])(
		'tracks each host receipt in one spoken navigation goal (verified=%s)',
		async (verified) => {
			const { start, task, session, send, voiceHealth, call } = setup(true)
			await start()
			task(1, 'Click "People" then click "Ada Yılmaz" in foreground "Work Chat".')
			await vi.advanceTimersByTimeAsync(0)
			const finish = async (turnId: string, selected: boolean) => {
				session.observe({
					kind: 'update',
					sessionId: 'reserved',
					projectId: 'project',
					update: {
						kind: 'turn_ended',
						stopReason: 'end_turn',
						turnId,
						result: 'Control selected.',
						panelReport: 'window',
						panelEffect: selected ? 'selected' : undefined,
					},
				})
				session.observe({
					kind: 'state',
					sessionId: 'reserved',
					running: false,
					queued: [],
				})
				await vi.advanceTimersByTimeAsync(0)
			}
			expect(send.mock.calls).toEqual([['reserved', 'Click "People" in foreground "Work Chat".']])
			await finish('first', verified)
			if (verified) {
				expect(send.mock.calls[1]).toEqual([
					'reserved',
					'Click "Ada Yılmaz" in foreground "Work Chat".',
				])
				await finish('second', true)
				expect(await call('state')).not.toHaveProperty('value.result')
			} else {
				expect(session.state.result).toBe('Control selected.')
			}
			expect(send).toHaveBeenCalledTimes(verified ? 2 : 1)
			expect(voiceHealth.mock.calls.flat()).toEqual([
				'voiceSessionVerified',
				'voiceNavigationStarted',
				'voiceTask',
				...(verified
					? ['voiceEffectVerified', 'voiceTask', 'voiceEffectVerified', 'voiceNavigationComplete']
					: ['voiceEffectUnverified', 'voiceNavigationStopped']),
			])
		},
	)
	it('keeps a live cursor across an app launch and the next window target without inventing a press', async () => {
		const { bar, start, task, send, wire, session, voiceHealth } = setup(true)
		const preview = vi.fn(async () => true)
		const show = vi.fn()
		const clear = vi.fn()
		const prepare = vi.fn()
		Object.assign(bar, { pointer: { preview, show, clear, prepare } })
		send.mockImplementation((sessionId: string, prompt: string) =>
			bar.observe({ kind: 'prompt', sessionId, prompt }),
		)
		await start()
		task(1)
		await vi.advanceTimersByTimeAsync(0)
		const dock = { x: -200, y: 378 }
		await expect(bar.previewApplicationIcon('reserved', dock)).resolves.toBe(true)
		expect(show).not.toHaveBeenCalled()
		expect(voiceHealth.mock.calls.at(-1)).toEqual(['voicePointerPreview'])
		expect(voiceHealth.mock.calls.flat()).not.toContain('voicePointerControlReported')
		bar.observe({
			kind: 'computer-pointer',
			sessionId: 'reserved',
			point: { ...dock, kind: 'control' },
		})
		expect(show).toHaveBeenCalledExactlyOnceWith({ ...dock, kind: 'control' }, true)
		expect(voiceHealth.mock.calls.at(-1)).toEqual(['voicePointerControlReported'])
		expect(voiceHealth.mock.calls.flat()).not.toContain('voiceClickVerified')
		session.observe({
			kind: 'update',
			sessionId: 'reserved',
			projectId: 'project',
			update: {
				kind: 'turn_ended',
				stopReason: 'end_turn',
				turnId: 'launch',
				result: 'Calculator is in front.',
				panelReport: 'app',
				panelAppFrontmost: true,
				panelAppName: 'Calculator',
			},
		})
		session.observe({
			kind: 'state',
			sessionId: 'reserved',
			running: false,
			queued: [],
		})
		expect(session.state.result).toBeUndefined()
		clear.mockClear()
		const command = batch({ kind: 'task', text: 'Click "History".' })
		wire(
			{
				...command,
				batch_seq: 2,
				updates: command.updates.map((update) => ({
					...update,
					command_id: 'history',
				})),
			},
			2,
		)
		await vi.advanceTimersByTimeAsync(0)
		expect(send).toHaveBeenCalledTimes(2)
		expect(clear.mock.calls).toEqual([['live'], ['live']])
		const button = { x: -420, y: 44 }
		await expect(bar.previewApplicationIcon('reserved', button)).resolves.toBe(true)
		expect(preview).toHaveBeenLastCalledWith({ ...button, kind: 'move' })
		expect(show).toHaveBeenCalledOnce()
		expect(voiceHealth.mock.calls.flat()).toContain('voicePointerPreview')
		bar.stop()
		// The session still controls the screen: its pointer stays until the voice ends.
		expect(clear).toHaveBeenLastCalledWith('live')
		await expect(bar.previewApplicationIcon('reserved', button)).resolves.toBe(false)
		expect(preview).toHaveBeenCalledTimes(2)
		bar.interruptVoice()
		expect(clear).toHaveBeenLastCalledWith()
	})

	it.each(['denied', 'paint failed', 'painted', 'diagnostics unavailable'])(
		'limits preview checks to the current live step (%s)',
		async (mode) => {
			const { bar, start, task, voiceHealth } = setup(true)
			const preview = vi.fn(async () => mode !== 'paint failed')
			Object.assign(bar, { pointer: { preview, clear: vi.fn() } })
			await start()
			task(1)
			await vi.advanceTimersByTimeAsync(0)
			voiceHealth.mockClear()
			const point = { x: mode === 'denied' ? 0 : -200, y: 64 }
			expect(await bar.previewApplicationIcon('stale', point)).toBe(false)
			expect(voiceHealth).not.toHaveBeenCalled()
			if (mode === 'diagnostics unavailable')
				voiceHealth.mockImplementation(() => {
					throw new Error('unavailable')
				})
			const reached = mode === 'painted' || mode === 'diagnostics unavailable'
			for (let i = 0; i < 2; i++)
				expect(await bar.previewApplicationIcon('reserved', point)).toBe(reached)
			expect(preview).toHaveBeenCalledTimes(mode === 'denied' ? 0 : 2)
			expect(voiceHealth.mock.calls).toEqual([
				['voicePointerPreviewAttempt'],
				[reached ? 'voicePointerPreview' : 'voicePointerPreviewFailed'],
			])
		},
	)

	it('records only the first current control report per burst, without coordinates or click status', async () => {
		const { bar, start, task, voiceHealth } = setup(true)
		Object.assign(bar, { pointer: { show: vi.fn(), clear: vi.fn() } })
		await start()
		task(1)
		await vi.advanceTimersByTimeAsync(0)
		voiceHealth.mockClear()
		const report = (x: number, sessionId = 'reserved') =>
			bar.observe({
				kind: 'computer-pointer',
				sessionId,
				point: { kind: 'control', x, y: 64 },
			})
		report(-200, 'stale')
		report(0)
		expect(voiceHealth).not.toHaveBeenCalled()
		report(-200)
		report(-180)
		expect(voiceHealth.mock.calls).toEqual([['voicePointerControlReported']])
	})

	it('bounds repeated voice checks per live session and ignores duplicate or forged stages', async () => {
		const { start, event, voiceHealth, call } = setup()
		await start()
		const report = listeners.get('control-bar:screen-voice-health')!
		for (let i = 0; i < 68; i++) {
			for (const stage of [
				'firstBuffer',
				'listening',
				'noiseAdapted',
				'input',
				'outbound',
				'meterStale',
				'commandReadySpeaking',
				'unanswered',
			]) {
				report(event, stage)
				report(event, stage)
			}
			report(event, 'voiceAnswer')
			report(event, 'voiceTask')
			report(event, 'voiceClickVerified')
			report(event, 'voiceTaskQueued')
			report(event, 'voiceClickSkipped')
			report(event, 'voicePointerPreview')
			report(event, 'voicePointerPreviewAttempt')
			report(event, 'voicePointerPreviewFailed')
			report(event, 'voiceWindowNoMatch')
			report(event, 'voiceAppUnverified')
			report(event, 'voicePointerControlReported')
			report(event, 'voiceSessionVerified')
			report(event, 'commandReadyPrivate')
			vi.advanceTimersByTime(499)
			report(event, 'input')
			vi.advanceTimersByTime(1)
		}
		const burst = [
			['voiceHealth.input'],
			['voiceHealth.outbound'],
			['voiceHealth.meterStale'],
			['voiceHealth.commandReadySpeaking'],
			['voiceHealth.unanswered'],
		]
		expect(voiceHealth.mock.calls).toEqual([
			['voiceSessionVerified'],
			['voiceHealth.firstBuffer'],
			['voiceHealth.listening'],
			['voiceHealth.noiseAdapted'],
			...Array(64).fill(burst).flat(),
		])
		await call('voice-cancel')
		voiceHealth.mockClear()
		await start()
		report(event, 'firstBuffer')
		report(event, 'input')
		expect(voiceHealth.mock.calls).toEqual([
			['voiceSessionVerified'],
			['voiceHealth.firstBuffer'],
			['voiceHealth.input'],
		])
	})

	it.each(['reply', 'clarify'])(
		'takes a late cancellation of a published %s, and a repeat of it, without ending the session',
		async (kind) => {
			const { call, start, wire, bar } = setup()
			await start()
			const shared = bar['panel']?.shared
			wire(batch({ kind, text: 'Which one?' }), 1)
			expect(await call('screen-voice-cancellation', 'c', 2)).toEqual({
				value: true,
			})
			expect(await call('screen-voice-cancellation', 'c', 2)).toEqual({
				value: true,
			})
			expect(bar['panel']?.shared).toBe(shared)
			expect(await call('state')).toMatchObject({
				value: { result: 'Which one?' },
			})
		},
	)

	it('does not treat an unfinished command as a published answer', async () => {
		const { call, start, wire } = setup()
		await start()
		const partial = batch({ kind: 'reply', text: 'pending' })
		wire({ ...partial, updates: partial.updates.slice(0, 1) }, 1)
		expect(await call('screen-voice-cancellation', 'c', 1)).toEqual({
			value: false,
		})
	})

	it('reports readiness only after the host verifies the live session, in either order', async () => {
		const { call, wire, revoke } = setup()
		expect(await call('screen-voice-ready')).toEqual({ value: false })
		await call('screen-voice-start', 'offer')
		const settled = vi.fn()
		const result = call('screen-voice-ready').then(settled)
		await Promise.resolve()
		await Promise.resolve()
		expect(settled).not.toHaveBeenCalled()
		wire(created)
		await result
		expect(settled).toHaveBeenCalledExactlyOnceWith({ value: true })
		expect(await call('screen-voice-ready')).toEqual({ value: true })
		revoke()
		expect(await call('screen-voice-ready')).toEqual({ value: false })
	})

	it.each(['mismatch', 'cancel', 'revoked after receipt'])(
		'does not reuse a handshake on %s',
		async (mode) => {
			const { call, wire, revoke } = setup()
			await call('screen-voice-start', 'offer')
			const result = call('screen-voice-ready')
			if (mode === 'mismatch') wire({ ...created, session: { id: 'another' } })
			else {
				if (mode !== 'cancel') wire(created)
				revoke()
			}
			expect(await result).toEqual({ value: false })
		},
	)

	describe('action note ownership', () => {
		afterEach(() => vi.restoreAllMocks())

		async function placed(source: 'shared' | 'plan') {
			const { bar, start, wire, call } = setup()
			if (source === 'shared') await start()
			const panel = bar['panel']
			if (!panel) throw new Error('Expected a private panel')
			Object.assign(panel.window, {
				getBounds: () => ({ x: 0, y: 0, width: 200, height: 48 }),
			})
			const refresh = () => bar['showState'](panel, panel.session.state)
			const replies = new PlanVoiceReplies(refresh)
			if (source === 'plan')
				Object.assign(panel, {
					plan: {
						replies,
						input: { noteTask: vi.fn() },
						server: { close: vi.fn() },
					},
				})
			const dismiss = vi.fn()
			const show = vi.spyOn(replyWindow, 'showActionReply').mockReturnValue(dismiss)
			const result = 'Control selected.'
			await panel.session.showReply(async () => result)
			panel.anchor = {
				point: { kind: 'click', x: 475, y: 380 },
				at: Date.now(),
			}
			bar['placeReply'](panel, result)
			refresh()
			const [, , , fail, expired] = show.mock.calls[0]
			const state = () => call('state')
			expect(await state()).toMatchObject({ value: { result: undefined } })
			return {
				call,
				wire,
				state,
				replies,
				fail,
				expired,
				dismiss,
				result,
				panel,
				refresh,
			}
		}

		it.each(['shared', 'plan'] as const)(
			'shows a new %s answer immediately and never restores the previous action note',
			async (source) => {
				const { call, wire, state, replies, fail, expired, dismiss } = await placed(source)
				const next = 'The active tab is Overview.'
				if (source === 'shared') wire(batch({ kind: 'reply', text: next }))
				else {
					replies.observeUser(true)
					expect(replies.claim('What is visible?')).toBe(true)
					replies.reply(next)
				}
				expect(dismiss).toHaveBeenCalledOnce()
				expect(await state()).toMatchObject({ value: { result: next } })
				// Neither delayed callback owns the new answer.
				expired?.()
				fail()
				await call('voice-cancel')
				expect(await state()).toMatchObject({ value: { result: undefined } })
			},
		)

		it('shows the answer in the bar again when its note ran out, and allows identical new answers', async () => {
			const { state, wire, expired, dismiss, result, panel, refresh } = await placed('shared')
			expired?.()
			refresh()
			expect(await state()).toMatchObject({ value: { result } })
			wire(batch({ kind: 'reply', text: result }))
			expect(await state()).toMatchObject({ value: { result } })
			expect(dismiss).not.toHaveBeenCalled()
			panel.shared?.skip()
			expect(await state()).toMatchObject({ value: { result: undefined } })
		})

		it('restores the host answer only on failure of the current note', async () => {
			const { state, fail, expired, result } = await placed('shared')
			fail()
			expired?.()
			expect(await state()).toMatchObject({ value: { result } })
		})

		it('allows a later host turn to return the same text without a floating note', async () => {
			const { state, result, panel, refresh, expired } = await placed('shared')
			expired?.()
			const pending = panel.session.showReply(async () => result)
			refresh()
			await pending
			refresh()
			expect(await state()).toMatchObject({ value: { result } })
		})
	})

	it('shows a live follow-up independently while a task runs, only on the same display', async () => {
		const { call, start, task, wire, send, display } = setup(true)
		await start()
		task(1, 'Open TextEdit.')
		const reply = batch({ kind: 'reply', text: 'Four.' })
		wire(
			{
				...reply,
				batch_seq: 2,
				updates: reply.updates.map((u) => ({ ...u, command_id: 'second' })),
			},
			2,
		)
		expect(await call('state')).toMatchObject({
			value: { running: true, voiceNote: { text: 'Four.' } },
		})
		display.taskContext.mockReturnValue('different')
		expect(await call('state')).not.toHaveProperty('value.voiceNote')
		expect(send).toHaveBeenCalledOnce()
	})

	it('binds a read-only typed question to the current live display without new signaling', async () => {
		const { call, start, wire, send, computerScreenVoice, display, event } = setup(true)
		const ask = (text: unknown) => call('screen-voice-ask', text)
		expect(await ask(screenQuestion)).toHaveProperty('problem')
		await start()
		for (const invalid of [null, '   ', 'a\0b', 'x'.repeat(4001)])
			expect(await ask(invalid)).toHaveProperty('problem')
		// Under 4000 UTF-16 units, but past the service's 8192 bytes: refused here, by bytes alone.
		expect(await ask('界'.repeat(2731))).toMatchObject({
			problem: expect.stringMatching(/too long/u),
		})
		const response = (await ask(` ${screenQuestion} `)) as {
			value: { eventId: string }
		}
		expect(response).toEqual({
			value: {
				sessionId: 'private',
				eventId: expect.any(String),
				text: screenQuestion,
			},
		})
		expect(await ask('other')).toHaveProperty('problem')
		wire({
			type: 'input.accepted',
			client_event_id: response.value.eventId,
			delivery: 'inference_transport',
		})
		wire(batch({ kind: 'reply', text: 'Visible text.' }))
		expect(event.sender.send).toHaveBeenCalledWith('control-bar:screen-voice-answer', {
			eventId: response.value.eventId,
			answered: true,
		})
		expect(await call('state')).toMatchObject({
			value: { running: false, result: 'Visible text.' },
		})
		display.taskContext.mockReturnValue('new')
		expect(await ask(screenQuestion)).toHaveProperty('problem')
		expect(computerScreenVoice).toHaveBeenCalledOnce()
		expect(send).not.toHaveBeenCalled()
	})
	/** A move, a click and then a name for them, as one streamed reply brings them. */
	async function pointerAndName(
		panel: ReturnType<typeof setup>,
		scenario: string,
		turns: { pointer?: number; name?: number },
	) {
		const { start, wire, call, display } = panel
		await start()
		const size = { width: 2720, height: 900 }
		const ntp = Date.now() + 2_208_988_800_000 - 100
		if (scenario === 'typed') {
			const response = (await call('screen-voice-ask', 'Which one?')) as {
				value: { eventId: string }
			}
			wire({
				type: 'input.accepted',
				client_event_id: response.value.eventId,
				delivery: 'inference_transport',
			})
		}
		let seq = 0
		const part = (update: object, turn: number | undefined) =>
			wire(
				{
					type: 'computer.commands',
					batch_seq: ++seq,
					size,
					updates: [{ input_video_capture_ntp_ms: ntp, ...update }],
				},
				turn,
				scenario === 'no local size' ? undefined : size,
			)
		part(
			{
				op: 'ready',
				command_id: 'location',
				command: {
					type: 'computer.move',
					x: { absolute: 2140 },
					y: { absolute: 610 },
				},
			},
			turns.pointer,
		)
		part(
			{
				op: 'ready',
				command_id: 'press',
				command: { type: 'computer.click', button: 'left' },
			},
			turns.pointer,
		)
		if (scenario === 'different display') display.taskContext.mockReturnValue('other')
		part({ op: 'begin', command_type: 'computer.text', command_id: 'name' }, turns.name)
		part(
			{
				op: 'ready',
				command_id: 'name',
				command: {
					type: 'computer.text',
					text: JSON.stringify({ kind: 'target', text: 'Vento' }),
				},
			},
			turns.name,
		)
		await vi.advanceTimersByTimeAsync(0)
	}
	const clickResults = (event: ReturnType<typeof setup>['event']) =>
		event.sender.send.mock.calls
			.filter(([channel]) => channel === 'control-bar:screen-click-result')
			.map(([, data]) => data)
	const answered = (commandId: string, status: string, code?: string) =>
		expect.objectContaining({
			sessionId: 'private',
			commandId,
			status,
			...(code ? { code } : {}),
		})

	// With Full access a move and a click are commands of their own: no name completes them.
	it.each(['heard', 'no audio', 'different turn', 'different display', 'no local size', 'typed'])(
		'runs a streamed move and click itself and lets no name after them aim anything (%s)',
		async (scenario) => {
			const panel = setup(true)
			const { send, event, computerLiveInput, bar } = panel
			const show = vi.fn()
			Object.assign(bar, {
				pointer: { show, clear: vi.fn(), prepare: vi.fn() },
			})
			await pointerAndName(panel, scenario, {
				pointer: scenario === 'no audio' ? undefined : 7,
				name: scenario === 'different turn' ? 8 : scenario === 'no audio' ? undefined : 7,
			})
			// The move and the click are bound to their picture, not to an utterance. Nothing goes to a
			// screen that is no longer shared, without a picture size, or during a typed question.
			const sent = ['typed', 'no local size', 'different display'].includes(scenario)
				? []
				: ['move', 'click']
			expect(computerLiveInput.mock.calls.map(([, , input]) => input.kind)).toEqual(sent)
			for (const [, , input] of computerLiveInput.mock.calls)
				expect(input).toMatchObject({ x: 1500, y: 800 })
			// Every command is answered once, and the name starts no task.
			const results = clickResults(event)
			expect(results).toHaveLength(3)
			expect(results).toEqual(
				expect.arrayContaining(
					scenario === 'typed'
						? [
								answered('location', 'skipped', 'stale_context'),
								answered('press', 'failed', 'execution_failed'),
								answered('name', 'failed', 'execution_failed'),
							]
						: [
								// A move places the session's own pointer, which presses nothing.
								scenario === 'no local size' || scenario === 'different display'
									? answered('location', 'skipped', 'stale_context')
									: answered('location', 'succeeded'),
								sent.includes('click')
									? answered('press', 'succeeded')
									: answered('press', 'skipped', 'stale_context'),
								answered('name', 'failed', 'invalid_command'),
							],
				),
			)
			// No pointer is drawn from a point of a display that is no longer the shared one.
			if (scenario === 'different display') expect(show).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		},
	)

	// Without Full access the name still aims the streamed pointer, for the person to approve.
	it.each(['verified', 'refused', 'unanswered', 'different display', 'no local size', 'typed'])(
		'binds a streamed pointer and name to one intent that waits for approval (%s)',
		async (scenario) => {
			const panel = setup(false)
			const { send, event, computerLiveInput, bar, call, session, display, voiceHealth } = panel
			const show = vi.fn()
			const clear = vi.fn()
			const prepare = vi.fn()
			Object.assign(bar, { pointer: { show, clear, prepare } })
			send.mockImplementation((sessionId: string, prompt: string) => {
				clear.mockClear()
				bar.observe({ kind: 'prompt', sessionId, prompt })
			})
			// The renderer forwards only text turns in review mode.
			await pointerAndName(panel, scenario, { name: 7 })
			const receipts = () => clickResults(event)
			expect(send).not.toHaveBeenCalled()
			expect(show).not.toHaveBeenCalled()
			expect(computerLiveInput).not.toHaveBeenCalled()
			const state = (await call('state')) as {
				value: { approval?: { id: string } }
			}
			if (['different display', 'no local size', 'typed'].includes(scenario)) {
				expect(state.value.approval).toBeUndefined()
				expect(receipts()).toHaveLength(3)
				expect(receipts()).toEqual(
					expect.arrayContaining([
						scenario === 'different display'
							? answered('location', 'succeeded')
							: answered('location', 'skipped', 'stale_context'),
						answered('press', 'failed', 'execution_failed'),
						answered('name', 'failed', 'execution_failed'),
					]),
				)
				return
			}
			expect(state.value.approval).toMatchObject({ detail: 'Click "Vento".' })
			// Only the move is answered while the person decides.
			expect(receipts()).toEqual([answered('location', 'succeeded')])
			if (scenario === 'unanswered') {
				// An unanswered card is never a yes, and does not go away by itself.
				await vi.advanceTimersByTimeAsync(10 * 60_000)
				expect(receipts()).toEqual([answered('location', 'succeeded')])
				expect(await call('state')).toMatchObject({
					value: { approval: { id: state.value.approval?.id } },
				})
				expect(computerLiveInput).not.toHaveBeenCalled()
				expect(send).not.toHaveBeenCalled()
				return
			}
			await call('answer', state.value.approval?.id, 'allow')
			await vi.advanceTimersByTimeAsync(0)
			expect(show).toHaveBeenCalledExactlyOnceWith({
				kind: 'move',
				x: 750,
				y: 400,
			})
			expect(show).toHaveBeenCalledBefore(send)
			expect(clear).not.toHaveBeenCalled()
			expect(prepare).not.toHaveBeenCalled()
			expect(display.controlPoint).toHaveBeenCalledWith({
				x: 787,
				y: 678,
				pixel: { x: 2140, y: 610, width: 2720, height: 900 },
			})
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Click "Vento".',
				expect.objectContaining({ x: 1500, y: 800, screenId: 'private' }),
			)
			const verified = scenario === 'verified'
			const result = verified
				? 'Selected Vento.'
				: 'I couldn’t find a clickable control at that spot. Nothing was clicked.'
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					turnId: 't1',
					stopReason: 'end_turn',
					result,
					panelReport: 'window',
					panelEffect: verified ? 'selected' : undefined,
				},
			})
			if (verified) expect(receipts()).toHaveLength(1)
			const idle: Parameters<typeof session.observe>[0] = {
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			}
			session.observe(idle)
			session.observe(idle)
			if (!verified) {
				// The peer learns that nothing was pressed, once, instead of guessing.
				// Never told as done, and each command once: an approved step that is not confirmed is
				// failed with what to look at, and is not said to be the person's doing.
				expect(receipts().slice(1)).toHaveLength(2)
				expect(receipts().slice(1)).toEqual(
					expect.arrayContaining([
						answered('press', 'failed', 'execution_failed'),
						answered('name', 'failed', 'execution_failed'),
					]),
				)
				expect(voiceHealth.mock.calls.flat()).not.toContain('voiceClickVerified')
				return
			}
			expect(receipts().slice(1)).toEqual([
				{ sessionId: 'private', commandId: 'press', status: 'succeeded' },
				{
					sessionId: 'private',
					commandId: 'name',
					status: 'succeeded',
					timestamp: expect.any(Number),
				},
			])
			expect(voiceHealth.mock.calls.flat()).toEqual([
				'voiceSessionVerified',
				'voiceTask',
				'voicePointerAim',
				'voiceEffectVerified',
				'voiceClickVerified',
			])
			bar.observe({
				kind: 'prompt',
				sessionId: 'reserved',
				prompt: 'Open Notes.',
			})
			expect(clear).toHaveBeenCalledOnce()
			expect(prepare).toHaveBeenCalledExactlyOnceWith(42)
			expect(show).toHaveBeenCalledOnce()
		},
	)
	// The bar waited for a reply in vain and then hears the person again: what was planned for the
	// request that got none is not run against the next one.
	it.each([true, false])(
		'runs no command begun before the person asked again after no reply (reported: %s)',
		async (reported) => {
			const { start, wire, send, event } = setup(true)
			await start()
			const command = batch({ kind: 'task', text: 'Open Calculator.' })
			const [begun, ready] = command.updates
			wire({ ...command, updates: [begun] }, 1)
			await vi.advanceTimersByTimeAsync(100)
			if (reported)
				for (const stage of ['unanswered', 'turnBegan'])
					listeners.get('control-bar:screen-voice-health')!(event, stage)
			wire({ ...command, batch_seq: 2, updates: [ready] }, 1)
			await vi.advanceTimersByTimeAsync(0)
			expect(send).toHaveBeenCalledTimes(reported ? 0 : 1)
			if (reported)
				expect(event.sender.send).toHaveBeenCalledWith(
					'control-bar:screen-click-result',
					expect.objectContaining({
						commandId: 'c',
						status: 'skipped',
						code: 'stale_context',
					}),
				)
		},
	)

	it('keeps a muted voice from ending while the host still has something under way', async () => {
		const { start, call, task, bar, session } = setup(true)
		await start()
		await expect(call('voice-at-rest')).resolves.toEqual({ value: true })
		// Said just before the mute and not yet written down.
		const voice = bar['panel']?.voice as unknown as { unfinished?: boolean }
		voice.unfinished = true
		await expect(call('voice-at-rest')).resolves.toEqual({ value: false })
		voice.unfinished = false
		// A reply of the conversation that still runs, and nothing else.
		const shown = bar['panel']?.session.state as { running: boolean }
		shown.running = true
		await expect(call('voice-at-rest')).resolves.toEqual({ value: false })
		shown.running = false
		await expect(call('voice-at-rest')).resolves.toEqual({ value: true })
		task(1)
		await vi.advanceTimersByTimeAsync(0)
		session.observe({
			kind: 'state',
			sessionId: 'reserved',
			running: true,
			queued: [],
		})
		await expect(call('voice-at-rest')).resolves.toEqual({ value: false })
	})

	it.each(['changed display', 'dispatch failed', 'paused', 'muted', 'stop', 'video gap'])(
		'retires an aim for a named location without a click ID on %s',
		async (scenario) => {
			const { start, wire, send, display, bar, call, event } = setup(true)
			const clear = vi.fn()
			const show = vi.fn()
			const prepare = vi.fn()
			Object.assign(bar, { pointer: { show, clear, prepare } })
			await start()
			send.mockImplementation((sessionId: string, prompt: string) => {
				clear.mockClear()
				if (scenario === 'dispatch failed') throw new Error('dispatch failed')
				if (scenario === 'changed display') display.taskContext.mockReturnValue('other')
				bar.observe({ kind: 'prompt', sessionId, prompt })
			})
			wire(batch({ kind: 'select', text: 'Overview', at: '510,242' }), 1)
			await vi.advanceTimersByTimeAsync(0)
			expect(show).toHaveBeenCalledExactlyOnceWith({
				kind: 'move',
				x: 750,
				y: 400,
			})
			expect(show).toHaveBeenCalledBefore(send)
			if (!['dispatch failed', 'changed display'].includes(scenario)) {
				expect(clear).not.toHaveBeenCalled()
				expect(prepare).not.toHaveBeenCalled()
			}
			if (scenario === 'paused')
				bar.observe({
					kind: 'activity',
					phase: 'computer-paused',
					at: Date.now(),
					sessionId: 'reserved',
				})
			if (scenario === 'muted') await call('voice-cancel')
			if (scenario === 'stop') bar.stop()
			if (scenario === 'video gap')
				listeners.get('control-bar:screen-picture-gap')!(event, 'private')
			expect(clear).toHaveBeenCalled()
		},
	)
	it.each(['screen-question', 'screen-voice'])(
		'keeps detail requests on the same selected display during %s',
		async (op) => {
			const { call, wire, questionEvent, event, display, send } = setup(true)
			const typed = op === 'screen-question'
			const receive = typed ? questionEvent : wire
			expect(await call(`${op}-start`, 'offer', ...(typed ? [screenQuestion] : []))).toEqual({
				value: 'answer',
			})
			receive({
				...created,
				session: { ...created.session, computer: { inspect: true } },
			})
			const stamp = Date.now() + 2_208_988_800_000 - 20
			const inspect = (seq: number) =>
				receive({
					type: 'computer.commands',
					batch_seq: seq,
					updates: [
						{
							op: 'ready',
							command_id: `detail-${seq}`,
							input_video_capture_ntp_ms: stamp + seq,
							command: { type: 'computer.inspect' },
						},
					],
				})
			inspect(1)
			display.taskContext.mockReturnValue('43:other')
			inspect(2)
			expect(
				event.sender.send.mock.calls.filter(
					([channel]) => channel === 'control-bar:screen-inspect',
				),
			).toEqual([
				[
					'control-bar:screen-inspect',
					{
						sessionId: 'private',
						commandId: 'detail-1',
						captureNtp: stamp + 1,
					},
				],
			])
			expect(send).not.toHaveBeenCalled()
		},
	)
	it.each([true, false])(
		'keeps one review decision for a verified set of display points (direct=%s)',
		async (direct) => {
			const { start, wire, send, display, call } = setup(direct)
			await start()
			display.controlPoint.mockImplementation(({ x, y }) => ({
				x: x * 2,
				y: y * 2,
			}))
			wire(
				batch({
					kind: 'sequence',
					steps: [
						{ text: 'Bold', at: '17,28' },
						{ text: 'Italic', at: '39,28' },
					],
				}),
				1,
			)
			if (!direct) {
				const { value } = (await call('state')) as {
					value: { approval: { id: string; detail: string } }
				}
				expect(value.approval.detail).toBe('Click "Bold".\nClick "Italic".')
				expect(send).not.toHaveBeenCalled()
				await call('answer', value.approval.id, 'allow')
				await call('answer', value.approval.id, 'allow')
			}
			await vi.advanceTimersByTimeAsync(0)
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Click "Bold".\nClick "Italic".',
				expect.objectContaining({
					x: 34,
					y: 56,
					following: [{ x: 78, y: 56 }],
					screenId: 'private',
				}),
			)
		},
	)
	describe('typed screen questions', () => {
		it.each([
			{ kind: 'reply', text: 'Sağ üstte iki düğme görüyorum.' },
			{ kind: 'clarify', text: 'Hangi pencereyi kastediyorsun?' },
		])('shows one read-only $kind without starting a computer task', async (intent) => {
			const { ask, call, questionEvent, ended, computerScreenVoice, send, display } = setup(true)
			await ask()
			expect(computerScreenVoice).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'offer',
				screenQuestion,
			)
			await expect(call('state')).resolves.toMatchObject({
				value: { running: true },
			})
			await expect(call('send', 'Click Save.')).resolves.toHaveProperty('problem')
			await expect(call('screen-voice-start', 'other')).resolves.toHaveProperty('problem')
			questionEvent(batch(intent))
			questionEvent(batch({ kind: 'task', text: 'Click Save.' }))
			await Promise.resolve()
			await expect(call('state')).resolves.toMatchObject({
				value: { running: false, result: intent.text },
			})
			expect(ended()).toEqual([true])
			expect(display.clear).toHaveBeenCalledOnce()
			expect(send).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		})

		it.each([
			{ kind: 'task', text: 'Open Calculator.' },
			{ kind: 'point', text: '300,600' },
			{ kind: 'mark', shape: 'clear' },
			{ kind: 'mark', shape: 'box', at: '500,500', to: '700,700' },
			{ kind: 'select', text: 'Save' },
			{ kind: 'reply', text: 'I clicked Save.' },
			{ kind: 'reply', text: 'https://example.com/' },
		])(
			'rejects $kind ($text) without dispatch or a review card even in Full access',
			async (intent) => {
				const { ask, call, questionEvent, ended, send, display } = setup(true)
				await ask()
				questionEvent(batch(intent))
				const { value } = (await call('state')) as {
					value: { running: boolean; approval?: unknown; result?: string }
				}
				expect(value.running).toBe(false)
				expect(value.approval).toBeUndefined()
				expect(value.result).toBeUndefined()
				expect(ended()).toEqual([false])
				expect(display.clear).toHaveBeenCalledOnce()
				expect(send).not.toHaveBeenCalled()
			},
		)

		it.each(['changed display', 'stop', 'cancel', 'revoke', 'timeout'])(
			'discards late results and releases the screen on %s',
			async (reason) => {
				const { ask, call, questionEvent, ended, display, revoke, bar, send } = setup()
				await ask()
				if (reason === 'changed display') display.taskContext.mockReturnValue('43:replacement')
				if (reason === 'stop') bar.stop()
				if (reason === 'cancel') await call('voice-cancel')
				if (reason === 'revoke') revoke()
				if (reason === 'timeout') vi.advanceTimersByTime(30_000)
				questionEvent(batch({ kind: 'reply', text: 'Late reply' }))
				await Promise.resolve()
				expect(ended()).toEqual([false])
				expect(display.clear).toHaveBeenCalled()
				await expect(call('state')).resolves.toMatchObject({
					value: { running: false },
				})
				expect(send).not.toHaveBeenCalled()
				expect(vi.getTimerCount()).toBe(0)
			},
		)

		it('ignores a delayed offer for a cancelled question while its replacement is active', async () => {
			const { ask, call, questionEvent, computerScreenVoice, ended, send } = setup()
			let complete!: (answer: { id: string; sdp: string }) => void
			computerScreenVoice.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						complete = resolve
					}),
			)
			const first = call('screen-question-start', 'previous', screenQuestion)
			await vi.advanceTimersByTimeAsync(0)
			expect(computerScreenVoice).toHaveBeenCalledOnce()
			await call('voice-cancel')
			await ask()
			complete({ id: 'old', sdp: 'obsolete' })
			await expect(first).resolves.toHaveProperty('problem')
			expect(ended()).toEqual([false])
			questionEvent(batch({ kind: 'reply', text: 'Pencerede bir düğme var.' }))
			await Promise.resolve()
			expect(ended()).toEqual([false, true])
			expect(send).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		})

		it('does not signal without a selected display and project permission', async () => {
			const { call, display, revoke, computerScreenVoice } = setup()
			const ask = () => call('screen-question-start', 'offer', screenQuestion)
			display.selected = false
			await expect(ask()).resolves.toHaveProperty('problem')
			display.selected = true
			revoke()
			await expect(ask()).resolves.toHaveProperty('problem')
			expect(computerScreenVoice).not.toHaveBeenCalled()
		})
	})

	it('sends a fresh spoken task straight to the private session only in Full access', async () => {
		const { start, task, send, call } = setup(true)
		await start()
		task(1)
		await Promise.resolve()
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Open Calculator.')
		const state = (await call('state')) as {
			value: { running: boolean; approval?: unknown }
		}
		expect(state.value.running).toBe(true)
		expect(state.value.approval).toBeUndefined()
	})
	it.each(['prompt', 'quiet', 'draft'])('does not auto-run %s input', async (mode) => {
		const { start, task, send, call, event } = setup(mode !== 'prompt')
		await start()
		if (mode === 'draft') listeners.get('control-bar:draft-presence')!(event, true)
		task(mode === 'quiet' ? undefined : 1)
		const state = (await call('state')) as {
			value: { approval?: { id: string } }
		}
		if (mode === 'prompt') expect(state.value.approval?.id).toMatch(/^voice-proposal:/)
		else expect(state.value.approval).toBeUndefined()
		expect(send).not.toHaveBeenCalled()
	})
	it.each([true, false])(
		'keeps a live control location private and tied to the screen peer (direct=%s)',
		async (direct) => {
			const { start, wire, send, display, call } = setup(direct)
			await start()
			const before = Date.now()
			wire(
				batch({
					kind: 'select',
					text: 'Overview',
					app: 'Editor',
					at: '510,242',
				}),
				1,
			)
			if (!direct) {
				const { value } = (await call('state')) as {
					value: { approval: { id: string; detail: string } }
				}
				expect(value.approval.detail).toBe('Click "Overview" in "Editor".')
				expect(value.approval).not.toHaveProperty('point')
				expect(send).not.toHaveBeenCalled()
				await call('answer', value.approval.id, 'allow')
				await call('answer', value.approval.id, 'allow')
			}
			await vi.advanceTimersByTimeAsync(0)
			expect(display.controlPoint).toHaveBeenCalledWith({ x: 510, y: 242 })
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Click "Overview" in "Editor".',
				expect.objectContaining({
					x: 1500,
					y: 800,
					screenId: 'private',
					expiresAt: before + 5000,
				}),
			)
			const point = send.mock.calls[0][2]
			expect(point.current()).toBe(true)
			display.taskContext.mockReturnValue('43:other')
			expect(point.current()).toBe(false)
		},
	)
	it('sends the complete spoken lookup to the operator once, without a separate launch', async () => {
		const { start, task, send } = setup(true)
		await start()
		const request = 'Search for "Ada Lovelace" in Work Chat.'
		task(1, request)
		await vi.advanceTimersByTimeAsync(0)
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', request)
	})
	it.each([true, false])(
		'limits raising the editor to a current direct literal draft (direct=%s)',
		async (direct) => {
			const { start, wire, send, prepareDraft, draftPermit, display, bar, call } = setup(
				direct,
				true,
			)
			const show = vi.fn()
			Object.assign(bar, {
				pointer: { show, clear: vi.fn(), prepare: vi.fn() },
			})
			await start()
			wire(batch({ kind: 'draft', app: 'Terminal', text: 'Hello', at: '510,242' }), 1, {
				width: 1408,
				height: 914,
			})
			await vi.advanceTimersByTimeAsync(0)
			expect(prepareDraft).toHaveBeenCalledOnce()
			const current = prepareDraft.mock.calls[0]?.[0].focusIfNeeded
			if (direct) {
				expect(current?.()).toBe(true)
				expect(show).toHaveBeenCalledBefore(prepareDraft)
			} else expect(current).toBeUndefined()
			const { value } = (await call('state')) as {
				value: { approval?: { title: string } }
			}
			expect(value.approval?.title).toMatch(/without sending/)
			display.taskContext.mockReturnValue('changed')
			if (direct) expect(current?.()).toBe(false)
			expect(draftPermit.insert).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		},
	)
	const editPoint = { x: -210, y: 230 }
	const focused = {
		...editPoint,
		stamp: 'a'.repeat(64),
		boundary: 'word' as const,
		atEnd: true,
		pressed: false,
	}
	const picture = { width: 1408, height: 914 }
	const editor = {
		kind: 'draft',
		app: 'Editor',
		at: '510,242',
		text: '  Hello!  ',
	}
	function focusSetup(direct = true, enabled = true) {
		const focus = vi.fn<DraftFocus>(async () => focused)
		const panel = setup(direct, enabled, focus)
		panel.display.controlPoint.mockReturnValue({ x: -420, y: 460 })
		const pointer = {
			preview: vi.fn(async () => true),
			show: vi.fn(),
			clear: vi.fn(),
			prepare: vi.fn(),
		}
		Object.assign(panel.bar, { pointer })
		return { ...panel, focus, pointer }
	}
	it.each(['draft', 'prose'])(
		'paints a single virtual focus click before handing off the stamped %s',
		async (kind) => {
			const { start, focus, pointer, wire, send, readDraftBoundary, voiceHealth } = focusSetup()
			let painted!: (shown: boolean) => void
			pointer.preview.mockReturnValueOnce(
				new Promise((resolve) => {
					painted = resolve
				}),
			)
			focus.mockImplementationOnce(async ({ preview }) => {
				expect(await preview(editPoint)).toBe(true)
				return { ...focused, pressed: true }
			})
			await start()
			wire(batch({ ...editor, kind }), 1, picture)
			expect(focus).toHaveBeenCalledExactlyOnceWith(
				{
					x: -420,
					y: 460,
					app: 'Editor',
					expiresAt: Date.now() + 5000,
					current: expect.any(Function),
					preview: expect.any(Function),
				},
				expect.any(AbortSignal),
			)
			const [request] = focus.mock.calls[0]
			expect(request.current()).toBe(true)
			expect(pointer.preview).toHaveBeenCalledExactlyOnceWith({
				kind: 'move',
				...editPoint,
			})
			expect(pointer.show).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
			painted(true)
			await vi.advanceTimersByTimeAsync(0)
			expect(request.current()).toBe(false)
			expect(await request.preview(editPoint)).toBe(false)
			expect(pointer.show).toHaveBeenCalledExactlyOnceWith({ kind: 'click', ...editPoint }, true)
			expect(pointer.show).toHaveBeenCalledBefore(send)
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Type the draft in the focused text field without sending.',
				expect.objectContaining({
					draft: {
						app: editor.app,
						text: kind === 'draft' ? editor.text : ' Hello!',
						stamp: focused.stamp,
					},
				}),
			)
			expect(readDraftBoundary).not.toHaveBeenCalled()
			expect(voiceHealth).toHaveBeenCalledWith('voiceDraftPressed')
			expect(voiceHealth).not.toHaveBeenCalledWith('voiceDraftAlreadyFocused')
		},
	)
	it('uses the checked stamp without clicking or simulating a press on an already focused field', async () => {
		const { start, focus, pointer, wire, send, voiceHealth } = focusSetup()
		await start()
		wire(batch(editor), 1, picture)
		await vi.advanceTimersByTimeAsync(0)
		expect(focus).toHaveBeenCalledOnce()
		expect(pointer.preview).not.toHaveBeenCalled()
		expect(pointer.show).not.toHaveBeenCalled()
		expect(send.mock.calls[0]?.[2].draft).toEqual({
			app: editor.app,
			text: editor.text,
			stamp: focused.stamp,
		})
		expect(voiceHealth).toHaveBeenCalledWith('voiceDraftAlreadyFocused')
		expect(voiceHealth).not.toHaveBeenCalledWith('voiceDraftPressed')
	})
	it.each([
		'failed paint',
		'new turn',
		'changed display',
		'expired',
		'access revoked',
		'wrong display',
		'wrong point',
		'unpainted press',
		'different receipt',
		'helper refused',
	])('never shows a click or falls through to an edit after %s', async (reason) => {
		const {
			start,
			wire,
			send,
			pointer,
			focus,
			display,
			disableFullAccess,
			readDraftBoundary,
			prepareDraft,
			voiceHealth,
		} = focusSetup()
		pointer.preview.mockImplementationOnce(async () => {
			if (reason === 'new turn') wire(batch({ kind: 'reply', text: 'OK' }, 2), 2, picture)
			if (reason === 'changed display') display.taskContext.mockReturnValue('different')
			if (reason === 'expired') vi.advanceTimersByTime(5000)
			if (reason === 'access revoked') disableFullAccess()
			return reason !== 'failed paint'
		})
		focus.mockImplementationOnce(async ({ preview }) => {
			if (reason === 'unpainted press') return { ...focused, pressed: true }
			const x = reason === 'wrong display' ? 1 : reason === 'wrong point' ? -99 : editPoint.x
			const shown = await preview({ ...editPoint, x })
			if (!shown || reason === 'helper refused') throw new Error('private')
			return {
				...focused,
				pressed: true,
				x: reason === 'different receipt' ? x + 0.5 : x,
			}
		})
		await start()
		wire(batch(editor), 1, picture)
		await vi.advanceTimersByTimeAsync(0)
		expect(focus).toHaveBeenCalledOnce()
		expect(focus.mock.calls[0][0].current()).toBe(false)
		expect(pointer.show).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
		expect(readDraftBoundary).not.toHaveBeenCalled()
		expect(prepareDraft).not.toHaveBeenCalled()
		expect(voiceHealth).not.toHaveBeenCalledWith('voiceDraftPressed')
		expect(voiceHealth).not.toHaveBeenCalledWith('voiceDraftAlreadyFocused')
	})
	it.each([
		['the helper refused after the preview', 'focus_timeout'],
		['the receipt changed after the preview', 'after_press'],
	])(
		'never clicks a draft point again once its press was shown, and answers it as one to look at: %s',
		async (_, check) => {
			const { start, wire, focus, computerLiveInput, screenIssue, event } = focusSetup()
			focus.mockImplementationOnce(async ({ preview }) => {
				expect(await preview(editPoint)).toBe(true)
				if (check === 'focus_timeout')
					throw Object.assign(new Error('private'), {
						code: 'draft_boundary_unverified',
						check,
					})
				return { ...focused, pressed: true, x: editPoint.x + 0.5 }
			})
			await start()
			wire(batch(editor), 1, picture)
			await vi.advanceTimersByTimeAsync(500)
			expect(focus).toHaveBeenCalledOnce()
			expect(computerLiveInput).not.toHaveBeenCalled()
			expect(screenIssue).toHaveBeenCalledWith(`voiceDraftCheck.${check}`)
			expect(screenIssue).toHaveBeenCalledWith('voiceDraftPressUncertain')
			expect(screenIssue).toHaveBeenCalledWith('voiceDraftUnanswered')
			// The press may have gone out: the answer says to look before doing it again.
			const unseen =
				'It may or may not have happened: check the next picture before you do it again.'
			expect(
				event.sender.send.mock.calls.filter(
					([channel]) => channel === 'control-bar:screen-click-result',
				),
			).toEqual([
				[
					'control-bar:screen-click-result',
					{
						sessionId: 'private',
						commandId: 'c',
						status: 'failed',
						code: 'execution_failed',
						output: unseen,
						reason: unseen,
					},
				],
			])
			expect(JSON.stringify(screenIssue.mock.calls)).not.toContain('private')
		},
	)
	it('falls back to one virtual click and types into the window it went to when no press was shown', async () => {
		const { start, wire, focus, computerLiveInput, screenIssue, event } = focusSetup()
		focus.mockRejectedValueOnce(
			Object.assign(new Error('private'), {
				code: 'draft_boundary_unverified',
			}),
		)
		computerLiveInput.mockImplementation(async (_id, _screen, input) =>
			input.kind === 'click' ? { status: 'sent', hwnd: 9, pid: 501 } : { status: 'sent' },
		)
		await start()
		wire(batch(editor), 1, picture)
		await vi.advanceTimersByTimeAsync(0)
		expect(computerLiveInput).toHaveBeenCalledExactlyOnceWith(
			'reserved',
			'private',
			expect.objectContaining({
				kind: 'click',
				x: -420,
				y: 460,
				modifiers: [],
			}),
		)
		await vi.advanceTimersByTimeAsync(80)
		expect(computerLiveInput).toHaveBeenLastCalledWith(
			'reserved',
			'private',
			expect.objectContaining({
				kind: 'text',
				text: editor.text,
				window: { hwnd: 9, pid: 501, app: 'Editor' },
			}),
		)
		expect(computerLiveInput).toHaveBeenCalledTimes(2)
		expect(screenIssue.mock.calls.map(([word]) => word)).toEqual([
			'voiceDraftFallbackClick',
			'voiceDraftClickSent',
			'voiceDraftAnswered.succeeded',
		])
		expect(
			event.sender.send.mock.calls.filter(
				([channel]) => channel === 'control-bar:screen-click-result',
			),
		).toEqual([
			[
				'control-bar:screen-click-result',
				expect.objectContaining({ commandId: 'c', status: 'succeeded' }),
			],
		])
	})
	it.each(['review', 'clear', 'no grant'])('avoids automatic focus in %s mode', async (mode) => {
		const { start, wire, send, focus, call, prepareClear } = focusSetup(
			mode !== 'review',
			mode !== 'no grant',
		)
		await start()
		wire(
			batch(mode === 'clear' ? { kind: 'clearDraft', app: 'Editor', at: editor.at } : editor),
			1,
			picture,
		)
		await vi.advanceTimersByTimeAsync(0)
		expect(focus).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
		expect(prepareClear).toHaveBeenCalledTimes(mode === 'clear' ? 1 : 0)
		if (mode === 'review')
			expect(await call('state')).toHaveProperty(
				'value.approval.detail',
				JSON.stringify(editor.text),
			)
	})
	it.each(['allow', 'revoked'])(
		'reviews a stamped in-place Terminal insertion before %s',
		async (mode) => {
			const {
				start,
				wire,
				send,
				focus,
				call,
				disableFullAccess,
				prepareDraft,
				draftPermit,
				pointer,
			} = focusSetup()
			focus.mockResolvedValueOnce({ ...focused, atEnd: false })
			await start()
			wire(batch({ ...editor, app: 'Terminal' }), 1, picture)
			await vi.advanceTimersByTimeAsync(0)
			expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(
				{
					x: -420,
					y: 460,
					text: editor.text,
					stamp: focused.stamp,
					literal: true,
				},
				expect.any(AbortSignal),
			)
			expect(pointer.show).not.toHaveBeenCalled()
			expect(draftPermit.insert).not.toHaveBeenCalled()
			const { value } = (await call('state')) as {
				value: { approval: { id: string; detail: string } }
			}
			expect(value.approval.detail).toBe(JSON.stringify(editor.text))
			if (mode === 'revoked') disableFullAccess()
			await call('answer', value.approval.id, 'allow')
			await vi.advanceTimersByTimeAsync(0)
			expect(draftPermit.insert).toHaveBeenCalledTimes(mode === 'allow' ? 1 : 0)
			expect(send).not.toHaveBeenCalled()
		},
	)
	it.each(['granted', 'revoked while the field is checked'])(
		'writes into a drawn editor with no card, and not at all once Full access goes (%s)',
		async (mode) => {
			const {
				start,
				wire,
				send,
				focus,
				call,
				disableFullAccess,
				prepareDraft,
				draftPermit,
				pointer,
			} = focusSetup()
			focus.mockImplementationOnce(async ({ preview }) => {
				expect(await preview(editPoint)).toBe(true)
				return { ...focused, atEnd: false, pressed: true, review: true }
			})
			if (mode !== 'granted')
				prepareDraft.mockImplementationOnce(async () => {
					disableFullAccess()
					return draftPermit
				})
			await start()
			wire(batch(editor), 1, picture)
			await vi.advanceTimersByTimeAsync(0)
			expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(
				{
					x: -420,
					y: 460,
					text: editor.text,
					stamp: focused.stamp,
					literal: true,
					app: editor.app,
				},
				expect.any(AbortSignal),
			)
			expect(pointer.show).toHaveBeenCalledExactlyOnceWith({ kind: 'click', ...editPoint }, true)
			const { value } = (await call('state')) as {
				value: { approval?: { id: string; detail: string } }
			}
			if (mode === 'granted') {
				expect(value.approval).toBeUndefined()
				expect(draftPermit.insert).toHaveBeenCalledOnce()
			} else {
				// Full access went away before the write: the permit is given up, and nothing is left
				// on the bar to say yes to.
				expect(value.approval).toBeUndefined()
				expect(draftPermit.insert).not.toHaveBeenCalled()
				expect(draftPermit.close).toHaveBeenCalledOnce()
			}
			expect(send).not.toHaveBeenCalled()
		},
	)
	it('keeps the next fresh draft separate from a rejected prompt and a stray ready update', async () => {
		const { start, wire, send, call, bar, prepareDraft, draftPermit, voiceHealth } = setup(
			true,
			true,
		)
		Object.assign(bar, {
			pointer: { show: vi.fn(), clear: vi.fn(), prepare: vi.fn() },
		})
		const picture = { width: 1408, height: 914 }
		const target = { app: 'Terminal', at: '510,242' }
		await start()
		prepareDraft.mockRejectedValueOnce(
			Object.assign(new Error(), { code: 'terminal_prompt_unverified' }),
		)
		wire(batch({ ...target, kind: 'draft', text: 'First' }), 1, picture)
		await vi.advanceTimersByTimeAsync(2)
		expect(voiceHealth).toHaveBeenCalledWith('voiceDraftPrompt')
		wire(
			{
				type: 'computer.commands',
				batch_seq: 2,
				updates: [
					{
						op: 'ready',
						command_id: 'orphan',
						command: { type: 'computer.scroll' },
					},
				],
			},
			2,
			picture,
		)
		await vi.advanceTimersByTimeAsync(2)
		expect(prepareDraft).toHaveBeenCalledOnce()
		wire(batch({ ...target, kind: 'prose', text: 'Second.' }, 3), 3, picture)
		await vi.advanceTimersByTimeAsync(2)
		expect(prepareDraft).toHaveBeenCalledTimes(2)
		expect(await call('state')).toHaveProperty('value.approval.detail', '" Second."')
		expect(voiceHealth).toHaveBeenCalledWith('voiceDraftReview')
		expect(draftPermit.insert).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
	})
	it.each([true, false])(
		'only allows direct Terminal focus before reading the first prose boundary (direct=%s)',
		async (direct) => {
			const {
				start,
				wire,
				send,
				call,
				readDraftBoundary,
				prepareDraft,
				draftPermit,
				bar,
				voiceHealth,
			} = setup(direct, true)
			const show = vi.fn()
			Object.assign(bar, {
				pointer: { show, clear: vi.fn(), prepare: vi.fn() },
			})
			await start()
			wire(
				batch({
					kind: 'prose',
					app: 'Terminal',
					at: '510,242',
					text: 'Selam!',
				}),
				1,
				{
					width: 1408,
					height: 914,
				},
			)
			if (direct) {
				expect(show).toHaveBeenCalledBefore(readDraftBoundary)
				expect(readDraftBoundary.mock.calls[0]?.[0].focusIfNeeded?.()).toBe(true)
			} else expect(readDraftBoundary.mock.calls[0]?.[0].focusIfNeeded).toBeUndefined()
			await vi.advanceTimersByTimeAsync(0)
			expect(readDraftBoundary).toHaveBeenCalledOnce()
			expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(
				{ x: 1500, y: 800, stamp: 'b'.repeat(64), text: ' Selam!' },
				expect.any(AbortSignal),
			)
			if (direct) expect(readDraftBoundary.mock.calls[0]?.[0].focusIfNeeded?.()).toBe(false)
			expect(await call('state')).toHaveProperty('value.approval.detail', '" Selam!"')
			expect(voiceHealth).toHaveBeenCalledWith('voiceDraftReview')
			expect(draftPermit.insert).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		},
	)
	it.each([true, false])(
		'checks the focused draft before forwarding only the insert (direct=%s)',
		async (direct) => {
			const { start, wire, send, call, readDraftBoundary } = setup(direct, true)
			await start()
			wire(batch({ kind: 'prose', app: 'Editor', at: '510,242', text: 'Selam!' }), 1, {
				width: 1408,
				height: 914,
			})
			await vi.advanceTimersByTimeAsync(0)
			expect(readDraftBoundary).toHaveBeenCalledExactlyOnceWith(
				{ app: 'Editor', x: 1500, y: 800 },
				expect.any(AbortSignal),
			)
			if (!direct) {
				const { value } = (await call('state')) as {
					value: { approval: { id: string; detail: string } }
				}
				expect(value.approval.detail).toBe('" Selam!"')
				expect(JSON.stringify(value)).not.toContain('b'.repeat(64))
				expect(send).not.toHaveBeenCalled()
				await call('answer', value.approval.id, 'allow')
				await vi.advanceTimersByTimeAsync(0)
			}
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Type the draft in the focused text field without sending.',
				expect.objectContaining({
					draft: { app: 'Editor', text: ' Selam!', stamp: 'b'.repeat(64) },
					x: 1500,
					y: 800,
					screenId: 'private',
				}),
			)
		},
	)
	it.each(['allow', 'deny', 'changed screen', 'no grant', 'other display'])(
		'binds a voice clear to a reviewed field on the same display (%s)',
		async (scenario) => {
			const { start, wire, bar, prepareClear, clearPermit, display, send, call, askingInk } = setup(
				true,
				scenario !== 'no grant',
			)
			const show = vi.fn()
			Object.assign(bar, {
				pointer: { show, clear: vi.fn(), prepare: vi.fn() },
			})
			if (scenario === 'other display') clearPermit.x = 12
			await start()
			wire(batch({ kind: 'clearDraft', app: 'Editor', at: '510,242' }), 1, {
				width: 1408,
				height: 914,
			})
			await vi.advanceTimersByTimeAsync(0)
			expect(clearPermit.clear).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
			if (scenario === 'no grant') {
				expect(prepareClear).not.toHaveBeenCalled()
				expect(show).not.toHaveBeenCalled()
				return
			}
			expect(prepareClear).toHaveBeenCalledExactlyOnceWith(
				{ app: 'Editor', x: 1500, y: 800 },
				expect.any(AbortSignal),
			)
			if (scenario === 'other display') {
				expect(clearPermit.close).toHaveBeenCalledOnce()
				expect(show).not.toHaveBeenCalled()
				return
			}
			expect(show).toHaveBeenCalledExactlyOnceWith({
				kind: 'move',
				x: -210,
				y: 230,
			})
			const { value } = (await call('state')) as {
				value: { approval: { id: string; detail: string } }
			}
			expect(value.approval.detail).toContain('7 characters')
			// The field it asks about has a ring round it, at the place on the shared screen.
			expect(askingInk.show).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ id: 42 }),
				[{ kind: 'circle', x: 500, y: 500, radius: 24, color: 'cyan' }],
				expect.any(Function),
			)
			const cleared = askingInk.clear.mock.calls.length
			if (scenario === 'changed screen') display.taskContext.mockReturnValue('43:other')
			await call('answer', value.approval.id, scenario === 'deny' ? 'deny' : 'allow')
			await vi.advanceTimersByTimeAsync(0)
			expect(askingInk.clear.mock.calls.length).toBeGreaterThan(cleared)
			expect(clearPermit.clear).toHaveBeenCalledTimes(scenario === 'allow' ? 1 : 0)
			expect(clearPermit.close).toHaveBeenCalledOnce()
			expect(send).not.toHaveBeenCalled()
		},
	)
	it.each(['allow', 'deny'])(
		'retires pictures on a verified direct draft edit, preserving them on dismissal (%s)',
		async (choice) => {
			const { start, wire, send, call, clearPermit, bar } = setup(true, true)
			Object.assign(bar, {
				pointer: { show: vi.fn(), clear: vi.fn(), prepare: vi.fn() },
			})
			await start()
			wire(batch({ kind: 'clearDraft', app: 'Editor', at: '510,242' }), 1, {
				width: 1408,
				height: 914,
			})
			await vi.advanceTimersByTimeAsync(5)
			const { value } = (await call('state')) as {
				value: { approval: { id: string } }
			}
			const earlier = batch({
				kind: 'select',
				text: 'Overview',
				at: '510,242',
			})
			await vi.advanceTimersByTimeAsync(5)
			await call('answer', value.approval.id, choice)
			await vi.advanceTimersByTimeAsync(1)
			expect(clearPermit.clear).toHaveBeenCalledTimes(choice === 'allow' ? 1 : 0)
			wire(
				{
					...earlier,
					batch_seq: 2,
					updates: earlier.updates.map((item) => ({
						...item,
						command_id: 'later',
					})),
				},
				2,
			)
			await vi.advanceTimersByTimeAsync(0)
			expect(send).toHaveBeenCalledTimes(choice === 'allow' ? 0 : 1)
		},
	)
	it('does not probe a text field without the session capability', async () => {
		const { start, wire, send, readDraftBoundary } = setup(true)
		await start()
		wire(batch({ kind: 'prose', app: 'Editor', at: '510,242', text: 'Selam!' }), 1, {
			width: 1408,
			height: 914,
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(readDraftBoundary).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
	})
	it.each(['queued', 'delayed', 'activation'])(
		'retires old locations at the verified effect without stopping the next turn (%s)',
		async (scenario) => {
			const { start, wire, session, send, cancel, voiceHealth } = setup(true)
			await start()
			const location = (turn: number) => {
				const packet = batch({
					kind: 'select',
					text: 'Overview',
					at: '510,242',
				})
				return {
					...packet,
					batch_seq: turn,
					updates: packet.updates.map((item) => ({
						...item,
						command_id: String(turn),
					})),
				}
			}
			const launching = scenario === 'activation'
			wire(launching ? batch({ kind: 'task', text: 'Open Notes.' }) : location(1), 1)
			await vi.advanceTimersByTimeAsync(10)
			expect(send).toHaveBeenCalledOnce()
			const old = location(2)
			if (scenario === 'queued') {
				wire(old, 2)
				expect(voiceHealth.mock.calls.flat()).toContain('voiceTaskQueued')
			}
			await vi.advanceTimersByTimeAsync(10)
			session.observe({
				kind: 'update',
				sessionId: 'reserved',
				projectId: 'project',
				update: {
					kind: 'turn_ended',
					turnId: 'verified',
					stopReason: 'end_turn',
					result: launching ? 'Notes is in front.' : 'Selected Overview.',
					...(launching
						? { panelReport: 'app' as const, panelAppFrontmost: true as const }
						: {
								panelReport: 'window' as const,
								panelEffect: 'selected' as const,
							}),
				},
			})
			if (!launching) expect(send.mock.calls[0][2].current()).toBe(true)
			session.observe({
				kind: 'state',
				sessionId: 'reserved',
				running: false,
				queued: [],
			})
			if (!launching) expect(send.mock.calls[0][2].current()).toBe(false)
			if (scenario !== 'queued') wire(old, 2)
			await vi.advanceTimersByTimeAsync(1)
			expect(send).toHaveBeenCalledOnce()
			wire(location(3), 3)
			await vi.advanceTimersByTimeAsync(0)
			expect(send).toHaveBeenCalledTimes(2)
			expect(send.mock.calls[1][2].current()).toBe(true)
			expect(cancel).not.toHaveBeenCalled()
		},
	)
	it('retires a running location only for a local gap on its own screen peer', async () => {
		const { start, wire, send, cancel, event } = setup(true)
		await start()
		wire(batch({ kind: 'select', text: 'Overview', at: '510,242' }), 1)
		await vi.advanceTimersByTimeAsync(0)
		expect(send).toHaveBeenCalledOnce()
		const point = send.mock.calls[0][2]
		const gap = listeners.get('control-bar:screen-picture-gap')!
		gap(event, 'different')
		expect(point.current()).toBe(true)
		expect(cancel).not.toHaveBeenCalled()
		gap(event, 'private')
		expect(point.current()).toBe(false)
		expect(cancel).toHaveBeenCalledExactlyOnceWith('reserved')
	})
	it.each(['unmapped', 'expired', 'interrupted', 'moved', 'video gap'])(
		'does not retry a %s point as an unscoped search',
		async (reason) => {
			const { start, wire, send, display, call, event } = setup(false)
			await start()
			if (reason === 'unmapped') display.controlPoint.mockReturnValue(undefined)
			wire(batch({ kind: 'select', text: 'Overview', at: '510,242' }), 1)
			const { value } = (await call('state')) as {
				value: { approval?: { id: string } }
			}
			if (reason === 'unmapped') expect(value.approval).toBeUndefined()
			else {
				expect(value.approval).toBeDefined()
				if (reason === 'expired') await vi.advanceTimersByTimeAsync(5001)
				if (reason === 'interrupted') wire({ type: 'computer.input.nack' }, 1)
				if (reason === 'video gap')
					listeners.get('control-bar:screen-picture-gap')!(event, 'private')
				if (reason === 'moved') display.controlPoint.mockReturnValue({ x: 122, y: 426 })
				await call('answer', value.approval?.id, 'allow')
			}
			expect(send).not.toHaveBeenCalled()
		},
	)
	it.each(['nack', 'stop'])('interrupts only the approved task on %s', async (reason) => {
		const { start, task, call, send, wire, cancel } = setup()
		await start()
		task(1, 'Click "Save".')
		const state = (await call('state')) as {
			value: { approval: { id: string } }
		}
		await expect(call('answer', state.value.approval.id, 'allow')).resolves.toEqual({
			value: undefined,
		})
		expect(send).toHaveBeenCalledOnce()
		const stop = batch({ kind: 'stop', text: '' })
		if (reason === 'stop')
			wire(
				{
					...stop,
					batch_seq: 2,
					updates: stop.updates.map((update) => ({
						...update,
						command_id: 'new',
					})),
				},
				2,
			)
		else wire({ type: 'computer.input.nack' }, 1)
		expect(cancel).toHaveBeenCalledExactlyOnceWith('reserved')
		wire({ type: 'computer.input.nack' }, 2)
		expect(cancel).toHaveBeenCalledExactlyOnceWith('reserved')
	})
	it('runs a reviewed implicit click only once while the shared target is unchanged', async () => {
		const { start, task, call, send } = setup()
		await start()
		task(1, 'Click "Save".')
		const state = (await call('state')) as {
			value: { approval: { id: string } }
		}
		const id = state.value.approval.id
		await expect(call('answer', id, 'allow')).resolves.toEqual({
			value: undefined,
		})
		await expect(call('answer', id, 'allow')).resolves.toHaveProperty('problem')
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Click "Save".')
	})

	it.each([
		{ start: 'launch', delayed: false },
		{ start: 'foreground', delayed: false },
		{ start: 'launch', delayed: true },
		{ start: 'foreground', delayed: true },
	])(
		'offers only reviewable steps for $start navigation (delayed=$delayed)',
		async ({ start, delayed }) => {
			const { start: connect, event, call, send, wire } = setup(delayed)
			await connect()
			const route = {
				kind: 'navigate',
				start,
				app: 'Work Chat',
				steps: ['People', 'Ada'],
			}
			listeners.get('control-bar:screen-voice-event')!(event, batch(route), 1, undefined, delayed)
			const state = (await call('state')) as {
				value: { running: boolean; approval?: unknown; error?: string }
			}
			expect(state.value.running).toBe(false)
			expect(state.value.approval).toBeUndefined()
			// The bar says nothing of it: the voice model hears that it did not run, and proposes a step.
			expect(state.value.error).toBeUndefined()
			expect(
				event.sender.send.mock.calls
					.filter(([channel]) => channel === 'control-bar:screen-click-result')
					.map(([, data]) => data),
			).toEqual([
				{
					sessionId: 'private',
					commandId: 'c',
					status: 'failed',
					code: 'execution_failed',
				},
			])
			expect(send).not.toHaveBeenCalled()
			wire(batch({ ...route, start: 'foreground', steps: ['People'] }, 2), 2)
			const next = (await call('state')) as {
				value: { approval: { id: string } }
			}
			expect(send).not.toHaveBeenCalled()
			await expect(call('answer', next.value.approval.id, 'allow')).resolves.toEqual({
				value: undefined,
			})
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'reserved',
				'Click "People" in foreground "Work Chat".',
			)
		},
	)

	it.each([
		'Click "Save".',
		'Click Suggestion.',
		'Suggestion’a bas',
		'Click "New tab" in "Editor".',
		'Click on "People".',
		'Click on “People” in “Work Chat”.',
		'Click "People" in the Work Chat app.',
		'Click on "People" in the Work Chat application.',
		'In the Work Chat app, click on "People".',
		'Click "People" in foreground "Work Chat".',
		'Launch Work Chat then click "People".',
	])(
		'consumes a reviewed implicit click once when the shared display changes (%s)',
		async (request) => {
			const { start, task, call, send, display } = setup()
			await start()
			task(1, request)
			const state = (await call('state')) as {
				value: { approval: { id: string } }
			}
			const id = state.value.approval.id
			display.taskContext.mockReturnValue('42:changed')
			await expect(call('answer', id, 'allow')).resolves.toMatchObject({
				problem: expect.stringContaining('shared display or task session changed'),
			})
			display.taskContext.mockReturnValue('42:current')
			await expect(call('answer', id, 'allow')).resolves.toHaveProperty('problem')
			expect(send).not.toHaveBeenCalled()
		},
	)

	it.each(
		[
			'Click “Save”.',
			'Click Suggestion.',
			'Suggestion’a bas',
			'Open Notes.',
			'Click "New tab" in "Editor".',
		].flatMap((request) => [false, true].map((fullAccess) => ({ request, fullAccess }))),
	)(
		'refuses a stale screen task without creating a Run card ($request, Full access=$fullAccess)',
		async ({ request, fullAccess }) => {
			const { start, task, call, send, display } = setup(fullAccess)
			await start()
			display.taskContext.mockReturnValue('42:changed')
			task(1, request)
			const state = (await call('state')) as {
				value: { approval?: unknown; error?: string }
			}
			expect(state.value.approval).toBeUndefined()
			expect(state.value.error).toContain('shared display or task session changed')
			expect(send).not.toHaveBeenCalled()
		},
	)

	it('preserves an explicitly named destination after a change to the shared display', async () => {
		const { start, task, call, send, display } = setup()
		await start()
		const request = 'Click "Save" in TextEdit.'
		task(1, request)
		const state = (await call('state')) as {
			value: { approval: { id: string } }
		}
		display.taskContext.mockReturnValue('42:changed')
		await expect(call('answer', state.value.approval.id, 'allow')).resolves.toEqual({
			value: undefined,
		})
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', request)
	})

	it('ends on an error the service cannot go on from in its own words, and records why', async () => {
		const { start, wire, event, bar, voiceHealth } = setup(true)
		const screenIssue = vi.fn()
		Object.assign(bar['options'], { screenIssue })
		await start()
		wire({
			type: 'error',
			error: { type: 'x', code: 'history_writer_fenced', message: 'private' },
		})
		const failure = event.sender.send.mock.calls.find(
			([channel]) => channel === 'control-bar:voice-failed',
		)
		expect(failure?.[1]).toBe(
			'The voice service stopped this session. Start voice input again to go on.',
		)
		expect(failure?.[1]).not.toMatch(/lost/u)
		expect(screenIssue).toHaveBeenCalledWith('screenEndService')
		expect(screenIssue).toHaveBeenLastCalledWith('voiceHealth.endHostFailure.service')
		expect(voiceHealth).toHaveBeenCalledWith('voiceHealth.endHostFailure.service')
		expect(JSON.stringify(screenIssue.mock.calls)).not.toContain('private')
	})

	it('goes on after a session error event or an error the service reads on from', async () => {
		const { start, wire, event, bar } = setup(true)
		await start()
		wire({ type: 'session.error' })
		wire({ type: 'computer.error' })
		wire({
			type: 'error',
			error: {
				type: 'service_unavailable_error',
				code: 'model_busy',
				message: 'busy',
			},
		})
		wire({
			type: 'error',
			error: { type: 'invalid_request_error', code: 'other', message: 'm' },
		})
		expect(event.sender.send).not.toHaveBeenCalledWith(
			'control-bar:voice-failed',
			expect.anything(),
		)
		expect(bar['panel']?.shared).toBeDefined()
	})

	it('does not report a command sequence problem as a network failure', async () => {
		const { start, wire, event } = setup(true)
		await start()
		wire({ type: 'computer.commands', batch_seq: 3, updates: [] }, 1)
		expect(event.sender.send).toHaveBeenCalledWith(
			'control-bar:voice-failed',
			expect.stringContaining('out of sync'),
		)
	})
	it.each([
		{ kind: 'task', text: 'Open Notes.' },
		{ kind: 'clearDraft', app: 'Editor', at: '510,242' },
		{ kind: 'draft', app: 'Terminal', text: 'Hello', at: '510,242' },
	])('keeps a delayed $kind card past a reply, until the next request', async (intent) => {
		const { start, event, wire, send, call, bar, clearPermit, draftPermit, prepareDraft } = setup(
			true,
			true,
		)
		Object.assign(bar, {
			pointer: { show: vi.fn(), clear: vi.fn(), prepare: vi.fn() },
		})
		await start()
		const receive = listeners.get('control-bar:screen-voice-event')
		if (!receive) throw new Error('Missing voice receiver')
		receive(event, batch(intent), 6, { width: 1408, height: 914 }, true)
		await vi.advanceTimersByTimeAsync(0)
		const state = (await call('state')) as {
			value: { approval: { id: string; title: string } }
		}
		if (intent.kind === 'task') expect(state.value.approval.title).toContain('delayed')
		if (intent.kind === 'draft') {
			expect(prepareDraft).toHaveBeenCalledOnce()
			expect(prepareDraft.mock.calls[0][0].focusIfNeeded).toBeUndefined()
		}
		wire(batch({ kind: 'reply', text: 'Nine.' }, 2), 6)
		// The answer shows under the card, which stays: nothing runs without a press on it.
		expect(await call('state')).toMatchObject({
			value: { approval: { id: state.value.approval.id }, voiceNote: { text: 'Nine.' } },
		})
		expect(clearPermit.clear).not.toHaveBeenCalled()
		expect(draftPermit.insert).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
		// What is asked for next is planned on a later picture, so it takes the card's place.
		await vi.advanceTimersByTimeAsync(1)
		wire(batch({ kind: 'task', text: 'Open Notes.' }, 3), 7)
		const next = (await call('state')) as {
			value: { approval: { id: string } }
		}
		expect(next.value.approval.id).not.toBe(state.value.approval.id)
		await expect(call('answer', state.value.approval.id, 'allow')).resolves.toHaveProperty(
			'problem',
		)
		await vi.advanceTimersByTimeAsync(0)
		expect(clearPermit.clear).not.toHaveBeenCalled()
		expect(draftPermit.insert).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
		await call('answer', next.value.approval.id, 'allow')
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Open Notes.')
	})
	it('keeps the server id private and only runs a reviewed task once', async () => {
		const { start, call, task, send, computerScreenVoice } = setup()
		await start()
		expect(computerScreenVoice).toHaveBeenCalledExactlyOnceWith(
			'reserved',
			'offer',
			undefined,
			undefined,
			undefined,
			{ offer: expect.any(Object), fresh: expect.any(Object) },
		)
		task()
		expect(send).not.toHaveBeenCalled()
		const state = (await call('state')) as {
			value: { approval: { id: string } }
		}
		const id = state.value.approval.id
		expect(id).toMatch(/^voice-proposal:/)
		await expect(call('answer', id, 'once')).resolves.toHaveProperty('problem')
		await call('answer', id, 'allow')
		expect(send).toHaveBeenCalledExactlyOnceWith('reserved', 'Open Calculator.')
		await expect(call('answer', id, 'allow')).resolves.toHaveProperty('problem')
		expect(send).toHaveBeenCalledOnce()
	})
	it.each(['stop', 'cancel', 'revoke', 'deny', 'session'])(
		'invalidates an old Run button on %s',
		async (reason) => {
			const { start, call, task, send, revoke, bar } = setup()
			await start()
			task()
			const state = (await call('state')) as {
				value: { approval: { id: string } }
			}
			const id = state.value.approval.id
			if (reason === 'stop') bar.stop()
			if (reason === 'cancel') await call('voice-cancel')
			if (reason === 'revoke') revoke()
			if (reason === 'deny') await call('answer', id, 'deny')
			if (reason === 'session')
				bar.observe({
					kind: 'conversation-removed',
					sessionId: 'reserved',
					projectId: 'project',
					archived: false,
				})
			await expect(call('answer', id, 'allow')).resolves.toHaveProperty('problem')
			expect(send).not.toHaveBeenCalled()
		},
	)
	it('rejects the offer until the requested screen has been selected', async () => {
		const { call, computerScreenVoice, display } = setup()
		display.selected = false
		await expect(call('screen-voice-start', 'offer')).resolves.toHaveProperty('problem')
		expect(computerScreenVoice).not.toHaveBeenCalled()
		await call('voice-cancel')
		expect(display.clear).toHaveBeenCalledOnce()
	})
	it('checks the active panel and project before signaling', async () => {
		const { event, call, revoke, computerScreenVoice } = setup()
		const start = handlers.get('control-bar:screen-voice-start')!
		await expect(
			start({ ...event, senderFrame: { ...event.senderFrame } }, 'offer'),
		).resolves.toHaveProperty('problem')
		revoke()
		await expect(call('screen-voice-start', 'offer')).resolves.toHaveProperty('problem')
		expect(computerScreenVoice).not.toHaveBeenCalled()
	})
})

it('recognizes macOS display requests without granting camera or microphone requests', () => {
	expect(isDisplayRequest('media', { mediaTypes: [] })).toBe(true)
	expect(isDisplayRequest('display-capture', {})).toBe(true)
	for (const details of [
		{},
		{ mediaTypes: undefined },
		{ mediaTypes: ['audio'] },
		{ mediaTypes: ['video'] },
		{ mediaTypes: ['video', 'audio'] },
	]) {
		expect(isDisplayRequest('media', details)).toBe(false)
	}
	expect(isDisplayRequest('notifications', { mediaTypes: [] })).toBe(false)
})
