import { BrowserWindow } from 'electron'
import { brandWords } from './brand.js'
import type { UpdateNotice } from './update-lock.js'

const words = {
	en: {
		title: 'Namzu is updating',
		body: 'Namzu is updating and will open in a moment.',
	},
	tr: {
		title: 'Namzu güncelleniyor',
		body: 'Namzu güncelleniyor ve birazdan açılacak.',
	},
} as const

function page(raw: (typeof words)[keyof typeof words]): string {
	const text = { title: brandWords(raw.title), body: brandWords(raw.body) }
	const html = `<!doctype html><meta charset="utf-8"><title>${text.title}</title>
<style>
html,body{margin:0;height:100%;font:14px "Segoe UI",system-ui,sans-serif;background:#fff;color:#1b1b1f;overflow:hidden}
body{display:flex;flex-direction:column;justify-content:center;gap:14px;padding:0 24px;box-sizing:border-box}
.bar{height:4px;background:#e4e4ea;border-radius:2px;overflow:hidden;position:relative}
.bar i{position:absolute;inset:0 auto 0 -40%;width:40%;background:#4b6bfb;border-radius:2px;animation:run 1.4s ease-in-out infinite}
@keyframes run{to{left:100%}}
@media (prefers-color-scheme:dark){html,body{background:#1e1e22;color:#ececf1}.bar{background:#34343c}}
</style>
<div>${text.body}</div><div class="bar"><i></i></div>`
	return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/** The small "Namzu is updating" window of the launch guard. It has no menu and no taskbar entry. */
export function showUpdateNotice(locale: string): UpdateNotice {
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
	// Nothing is navigable: the page is text and a bar.
	window.webContents.on('will-navigate', (event) => event.preventDefault())
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	void window.loadURL(page(text))
	return {
		close: () => {
			if (!window.isDestroyed()) window.destroy()
		},
	}
}
