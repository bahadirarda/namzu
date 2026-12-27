import { contextBridge, ipcRenderer } from 'electron'
import type {
	ScreenClickResult,
	ScreenDenied,
	ScreenInput,
	ScreenInputNotice,
	ScreenInspection,
	ScreenMemoryReply,
	ScreenSet,
	ScreenViewRequest,
	ScreenVoiceHealthStage,
} from './shared/control-bar-voice.js'
import type { ControlBarApi } from './shared/control-bar.js'
import type { MacHelperStatus } from './shared/protocol.js'

/** One fixed panel with its own session. No general IPC, paths, URLs or conversation ids. */
async function call<T>(method: string, ...args: unknown[]): Promise<T> {
	const reply = await ipcRenderer.invoke(`control-bar:${method}`, ...args)
	if (typeof reply?.problem === 'string') throw new Error(reply.problem)
	return reply.value as T
}
function listen<T>(channel: string, listener: (value: T) => void) {
	const handler = (_event: unknown, value: T) => listener(value)
	ipcRenderer.on(channel, handler)
	return () => ipcRenderer.removeListener(channel, handler)
}
// A speech token is valid only for the listener's immediate decision. Ignored
// speech (hidden window, draft, or stale session) must not block the next phrase.
let offered: number | undefined
const panel: ControlBarApi = {
	state: () => call('state'),
	onState: (listener) => listen('control-bar:state', listener),
	send: (text, dictation) => {
		if (dictation !== undefined) {
			if (dictation !== offered) return Promise.reject(new Error('Voice input stopped. Try again.'))
			offered = undefined
		}
		return call('send', text, dictation)
	},
	close: () => ipcRenderer.send('control-bar:close'),
	draftPresence: (present, typing) =>
		ipcRenderer.send(
			'control-bar:draft-presence',
			present === true,
			// Left out, it stays out: the main process then counts the draft itself as typing.
			...(typing === undefined ? [] : [typing === true]),
		),
	keepDraft: (text) => ipcRenderer.send('control-bar:draft', text),
	queuePresence: (present) => ipcRenderer.send('control-bar:queue-presence', present),
	stop: () => ipcRenderer.send('control-bar:stop'),
	resize: (height) => ipcRenderer.send('control-bar:resize', height),
	answer: (id, choice) => call('answer', id, choice),
	settings: () => ipcRenderer.send('control-bar:settings'),
	history: () => ipcRenderer.send('control-bar:history'),
	// The two systems with a page for it.
	...(process.platform === 'darwin' || process.platform === 'win32'
		? { microphoneSettings: () => ipcRenderer.send('control-bar:microphone-settings') }
		: {}),
	voiceAskTaken: (id) => ipcRenderer.send('control-bar:voice-ask-taken', id),
	voiceShareDeclined: () => ipcRenderer.send('control-bar:voice-share-declined'),
	voiceListening: () => ipcRenderer.send('control-bar:voice-listening'),
	planVoiceStart: (offer, confirmed, language) =>
		call('plan-voice-start', offer, confirmed, language),
	onPlanProgress: (listener) => listen('control-bar:plan-progress', listener),
	// A dropped subscription connection, with a shared screen or without one, on every system.
	screenVoiceLost: () => call<boolean>('screen-voice-lost'),
	onScreenVoiceLost: (listener) => listen('control-bar:screen-voice-lost', listener),
	voiceStart: (continuous) => call('voice-start', continuous === true),
	voiceAudio: (samples) => call('voice-audio', samples),
	voiceStop: () => call('voice-stop'),
	voiceAtRest: () => call<boolean>('voice-at-rest'),
	voiceCancel: (done) => call('voice-cancel', done),
	onVoiceTranscript: (listener) =>
		listen<{ text: string; dictation: number }>('control-bar:voice-transcript', (value) => {
			offered = value.dictation > 0 ? value.dictation : undefined
			try {
				listener(value.text, value.dictation)
			} finally {
				if (offered !== undefined) ipcRenderer.send('control-bar:voice-release', offered)
				offered = undefined
			}
		}),
	onVoiceFailed: (listener) => listen('control-bar:voice-failed', listener),
	...(process.platform === 'darwin'
		? {
				screenAccess: () => call<{ appName: string; granted: boolean }>('screen-access'),
				screenAccessAction: (action: 'settings' | 'reveal' | 'drag') =>
					call<void>('screen-access-action', action),
				screenVoicePrepare: (others) =>
					call<ScreenSet | undefined>('screen-voice-prepare', others === true),
				chooseScreens: (choice) => ipcRenderer.send('control-bar:screens-choice', choice),
				screensShared: (numbers) => ipcRenderer.send('control-bar:screens-shared', numbers),
				onScreenView: (listener) => listen<ScreenViewRequest>('control-bar:screen-view', listener),
				screenViewed: (request, shown) =>
					ipcRenderer.send('control-bar:screen-viewed', request, shown === true),
				screenDenied: () => call<ScreenDenied>('screen-denied'),
				onScreenDeniedChanged: (listener) => listen('control-bar:screen-denied-changed', listener),
				onScreenInspect: (listener) =>
					listen<ScreenInspection>('control-bar:screen-inspect', listener),
				onScreenClickResult: (listener) =>
					listen<ScreenClickResult>('control-bar:screen-click-result', listener),
				onScreenMemory: (listener) =>
					listen<ScreenMemoryReply>('control-bar:screen-memory', listener),
				onScreenVoiceActed: (listener) =>
					listen<number | undefined>('control-bar:screen-voice-acted', listener),
				onScreenInputNotice: (listener) =>
					listen<ScreenInputNotice>('control-bar:screen-input-notice', listener),
				screenPictureGap: (sessionId) =>
					ipcRenderer.send('control-bar:screen-picture-gap', sessionId),
				screenSpeechSettled: (turn, size, sessionId) =>
					ipcRenderer.send('control-bar:screen-speech-settled', turn, size, sessionId),
				screenVoiceStart: (offer: string) => call<string>('screen-voice-start', offer),
				screenVoiceReady: () => call<boolean>('screen-voice-ready'),
				screenVoiceAsk: (text: string) => call<ScreenInput>('screen-voice-ask', text),
				screenVoiceType: (text: string) => call<ScreenInput>('screen-voice-type', text),
				screenVoiceApprove: (cardId: string) => call<ScreenInput>('screen-voice-approve', cardId),
				screenVoiceBlocked: (cardId: string, outcome: 'dismissed' | 'sent' | 'unsent') =>
					ipcRenderer.send('control-bar:screen-voice-blocked', cardId, outcome),
				screenVoiceUnsent: (eventId: string) =>
					ipcRenderer.send('control-bar:screen-voice-unsent', eventId),
				onScreenVoiceAnswer: (listener) =>
					listen<{ eventId: string; answered: boolean }>(
						'control-bar:screen-voice-answer',
						listener,
					),
				screenQuestionStart: (offer: string, question: string) =>
					call<string>('screen-question-start', offer, question),
				screenQuestionEvent: (data: unknown) =>
					ipcRenderer.send('control-bar:screen-question-event', data),
				onScreenQuestionEnded: (listener) => listen('control-bar:screen-question-ended', listener),
				screenVoiceEvent: (data, turn, size, reviewOnly) => {
					if (
						data &&
						typeof data === 'object' &&
						'type' in data &&
						data.type === 'computer.command.cancelled' &&
						'command_id' in data &&
						typeof data.command_id === 'string'
					)
						return call<boolean>('screen-voice-cancellation', data.command_id, turn)
					const channel = 'control-bar:screen-voice-event'
					if (reviewOnly === true) ipcRenderer.send(channel, data, turn, size, true)
					else
						ipcRenderer.send(
							channel,
							data,
							...(size ? [turn, size] : turn === undefined ? [] : [turn]),
						)
				},
				screenVoiceHealth: (stage: ScreenVoiceHealthStage) =>
					ipcRenderer.send('control-bar:screen-voice-health', stage),
				position: {
					hitRegions: (regions) => ipcRenderer.send('control-bar:hit-regions', regions),
					dragStart: () => ipcRenderer.send('control-bar:drag-start'),
					dragEnd: () => ipcRenderer.send('control-bar:drag-end'),
					pointerHeld: (held) => ipcRenderer.send('control-bar:pointer-held', held === true),
				},
				macHelperPermissions: () => call<MacHelperStatus>('helper-check'),
				macHelperAction: (action) => call<void>('helper-action', action),
			}
		: {}),
}
contextBridge.exposeInMainWorld('controlBar', panel)
