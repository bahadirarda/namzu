import { contextBridge, ipcRenderer, webUtils } from 'electron'

/**
 * The Quick Entry box may do two things: start a conversation with what it holds (its words and the
 * files the person brought into it), or close. Main checks all of it and says when it cannot go.
 * Where a brought file lies is read here, where Electron allows it: one the conversation already
 * reaches is named by that path, as in the message box.
 */
contextBridge.exposeInMainWorld('quickEntry', {
	pathOf: (file: File) => webUtils.getPathForFile(file),
	submit: (entry: unknown) => ipcRenderer.invoke('namzu:quick-entry-submit', entry),
	cancel: () => ipcRenderer.send('namzu:quick-entry-cancel'),
})
