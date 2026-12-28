import { contextBridge, ipcRenderer } from 'electron'
import type { MiniApi } from './shared/mini-window.js'

/**
 * The mini window reads its list, answers what waits, sends a short follow-up, opens a conversation
 * and puts a row away. Nothing else: it has no `window.namzu`, so no card in it can save a rule or
 * allow a folder. Main checks every call.
 */
async function call<T>(method: string, ...args: unknown[]): Promise<T> {
	const reply = await ipcRenderer.invoke(`mini:${method}`, ...args)
	if (typeof reply?.problem === 'string') throw new Error(reply.problem)
	return reply.value as T
}

const mini: MiniApi = {
	read: () => call('read'),
	onChanged: (listener) => {
		const handler = () => listener()
		ipcRenderer.on('mini:changed', handler)
		return () => ipcRenderer.removeListener('mini:changed', handler)
	},
	respond: (sessionId, requestId, response) => call('respond', sessionId, requestId, response),
	answer: (sessionId, requestId, response) => call('answer', sessionId, requestId, response),
	send: (sessionId, text) => call('send', sessionId, text),
	open: (sessionId) => ipcRenderer.send('mini:open', sessionId),
	dismiss: (sessionId, key) => ipcRenderer.send('mini:dismiss', sessionId, key),
	resize: (width, height) => ipcRenderer.send('mini:resize', width, height),
}
contextBridge.exposeInMainWorld('mini', mini)
