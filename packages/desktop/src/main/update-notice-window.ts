import { BrowserWindow } from 'electron'
import type { UpdateNotice } from './update-lock.js'

const words = {
	en: {
		title: 'Namzu is updating',
		body: 'Namzu is updating and will open in a moment.',
		slow: 'The update is taking longer than expected.',
		quit: 'Quit',
	},
	tr: {
		title: 'Namzu güncelleniyor',
		body: 'Namzu güncelleniyor ve birazdan açılacak.',
		slow: 'Güncelleme beklenenden uzun sürüyor.',
		quit: 'Kapat',
	},
} as const

const quitUrl = 'namzu-update-quit://now'

function page(text: (typeof words)[keyof typeof words], slow: boolean): string {
	const html = `<!doctype html><meta charset="utf-8"><title>${text.title}</title>
<style>
html,body{margin:0;height:100%;font:14px "Segoe UI",system-ui,sans-serif;background:#fff;color:#1b1b1f;overflow:hidden}
body{display:flex;flex-direction:column;justify-content:center;gap:14px;padding:0 24px;box-sizing:border-box}
.bar{height:4px;background:#e4e4ea;border-radius:2px;overflow:hidden;position:relative}
.bar i{position:absolute;inset:0 auto 0 -40%;width:40%;background:#4b6bfb;border-radius:2px;animation:run 1.4s ease-in-out infinite}
@keyframes run{to{left:100%}}
a{align-self:flex-start;color:#1b1b1f;border:1px solid #c9c9d2;border-radius:6px;padding:5px 14px;text-decoration:none}
@media (prefers-color-scheme:dark){html,body{background:#1e1e22;color:#ececf1}.bar{background:#34343c}a{color:#ececf1;border-color:#4a4a54}}
</style>
<div>${slow ? text.slow : text.body}</div><div class="bar"><i></i></div>${slow ? `<a href="${quitUrl}">${text.quit}</a>` : ''}`
	return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/** The small "Namzu is updating" window of the launch guard. It has no menu and no taskbar entry. */
export function showUpdateNotice(locale: string, onQuit: () => void): UpdateNotice {
	const text = locale.toLowerCase().startsWith('tr') ? words.tr : words.en
	const window = new BrowserWindow({
		width: 380,
		height: 130,
		frame: true,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		skipTaskbar: true,
		alwaysOnTop: true,
		autoHideMenuBar: true,
		title: text.title,
		webPreferences: { sandbox: true, contextIsolation: true },
	})
	window.removeMenu()
	// The Quit link is the only navigation this window allows; it never leaves the page otherwise.
	window.webContents.on('will-navigate', (event, url) => {
		event.preventDefault()
		if (url === quitUrl) onQuit()
	})
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	void window.loadURL(page(text, false))
	return {
		slow: () => {
			if (!window.isDestroyed()) void window.loadURL(page(text, true))
		},
		close: () => {
			if (!window.isDestroyed()) window.destroy()
		},
	}
}
