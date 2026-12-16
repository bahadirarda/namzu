import { ipcRenderer } from 'electron'

ipcRenderer.on('control-pointer', (_event, x: number, y: number, kind: string) => {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return
	if (!['move', 'click', 'drag', 'scroll', 'control'].includes(kind)) return
	const pointer = document.getElementById('pointer')
	if (!pointer) return
	pointer.style.transform = `translate(${x}px, ${y}px)`
	pointer.classList.remove('click')
	void pointer.offsetWidth
	if (kind === 'click') pointer.classList.add('click')
	requestAnimationFrame(() => pointer.classList.add('visible'))
})
