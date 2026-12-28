import { contextBridge, ipcRenderer, webUtils } from 'electron'

/**
 * The Quick Entry box may do three things: start a conversation with what it holds (its words and the
 * files the person brought into it), take a picture of the screen into it, or close. Main checks all
 * of it and says when it cannot go.
 * Where a brought file lies is read here, where Electron allows it: one the conversation already
 * reaches is named by that path, as in the message box.
 */
contextBridge.exposeInMainWorld('quickEntry', {
	pathOf: (file: File) => webUtils.getPathForFile(file),
	submit: (entry: unknown) => ipcRenderer.invoke('namzu:quick-entry-submit', entry),
	cancel: () => ipcRenderer.send('namzu:quick-entry-cancel'),
	/** A picture of the window in front or of what the person points at, or the way to allow it. */
	capture: (kind: string, app?: string) =>
		ipcRenderer.invoke('namzu:quick-entry-capture', kind, app),
})
