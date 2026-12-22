import { contextBridge, ipcRenderer } from 'electron'

/**
 * The Quick Entry box may do two things: start a conversation with what it holds (its words and the
 * files the person brought into it), or close. Main checks all of it and says when it cannot go.
 */
contextBridge.exposeInMainWorld('quickEntry', {
	submit: (entry: unknown) => ipcRenderer.invoke('namzu:quick-entry-submit', entry),
	cancel: () => ipcRenderer.send('namzu:quick-entry-cancel'),
})
