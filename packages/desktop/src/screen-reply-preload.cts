import { ipcRenderer } from 'electron'

// Only this window receives the answer. No bridge, HTML or renderer-to-main messages.
ipcRenderer.once('screen-reply', (_event, text: string) => {
	const note = document.querySelector('output')
	if (!note) return
	note.textContent = text
	// A wide script or enlarged system font can overflow even a short answer.
	if (note.offsetHeight <= window.innerHeight - 24 && note.scrollWidth <= note.clientWidth)
		document.body.classList.add('ready')
})
