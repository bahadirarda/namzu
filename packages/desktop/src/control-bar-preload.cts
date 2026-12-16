import { contextBridge, ipcRenderer } from 'electron'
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
const panel: ControlBarApi = {
	state: () => call('state'),
	onState: (listener) => listen('control-bar:state', listener),
	send: (text) => call('send', text),
	close: () => ipcRenderer.send('control-bar:close'),
	stop: () => ipcRenderer.send('control-bar:stop'),
	resize: (height) => ipcRenderer.send('control-bar:resize', height),
	answer: (id, choice) => call('answer', id, choice),
	settings: () => ipcRenderer.send('control-bar:settings'),
	voiceStart: () => call('voice-start'),
	voiceAudio: (samples) => call('voice-audio', samples),
	voiceStop: () => call('voice-stop'),
	voiceCancel: () => call('voice-cancel'),
	onVoiceFailed: (listener) => listen('control-bar:voice-failed', listener),
	...(process.platform === 'darwin'
		? {
				macHelperPermissions: () => call<MacHelperStatus>('helper-check'),
				macHelperAction: (action) => call<void>('helper-action', action),
			}
		: {}),
}
contextBridge.exposeInMainWorld('controlBar', panel)
