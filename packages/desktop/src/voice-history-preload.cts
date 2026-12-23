import { contextBridge, ipcRenderer } from 'electron'
import type { VoiceHistoryApi } from './shared/voice-history.js'

/** The history window reads and clears what was kept, and opens Settings. Nothing else. */
async function call<T>(method: string): Promise<T> {
	const reply = await ipcRenderer.invoke(`voice-history:${method}`)
	if (typeof reply?.problem === 'string') throw new Error(reply.problem)
	return reply.value as T
}

const history: VoiceHistoryApi = {
	read: () => call('read'),
	clear: () => call('clear'),
	settings: () => ipcRenderer.send('voice-history:settings'),
	onChanged: (listener) => {
		const handler = () => listener()
		ipcRenderer.on('voice-history:changed', handler)
		return () => ipcRenderer.removeListener('voice-history:changed', handler)
	},
}
contextBridge.exposeInMainWorld('voiceHistory', history)
