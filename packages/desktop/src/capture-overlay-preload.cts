import { contextBridge, ipcRenderer } from 'electron'

/** The sheet over the screen says where the person pointed, or that they let go of it. */
contextBridge.exposeInMainWorld('captureOverlay', {
	done: (selection: unknown) => ipcRenderer.send('namzu:capture-done', selection),
	cancel: () => ipcRenderer.send('namzu:capture-cancel'),
})
