import { contextBridge, ipcRenderer } from 'electron'
import type { DictatePillApi, DictatePillView } from './shared/dictate-anywhere.js'

/** The dictation pill records, draws and says what failed. Nothing else. */
const dictate: DictatePillApi = {
	ready: () => ipcRenderer.invoke('dictate-anywhere:ready'),
	onView: (listener) => {
		const handler = (_event: unknown, view: DictatePillView) => listener(view)
		ipcRenderer.on('dictate-anywhere:view', handler)
		return () => ipcRenderer.removeListener('dictate-anywhere:view', handler)
	},
	onEndSound: (listener) => {
		const handler = () => listener()
		ipcRenderer.on('dictate-anywhere:end-sound', handler)
		return () => ipcRenderer.removeListener('dictate-anywhere:end-sound', handler)
	},
	listening: (take) => ipcRenderer.send('dictate-anywhere:listening', take),
	audio: (take, samples) => ipcRenderer.send('dictate-anywhere:audio', take, samples),
	ended: (take) => ipcRenderer.send('dictate-anywhere:ended', take),
	failed: (take, kind) => ipcRenderer.send('dictate-anywhere:failed', take, kind),
	settings: () => ipcRenderer.send('dictate-anywhere:settings'),
	width: (pixels) => ipcRenderer.send('dictate-anywhere:width', pixels),
}
contextBridge.exposeInMainWorld('dictate', dictate)
