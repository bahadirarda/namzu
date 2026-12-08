import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow } from 'electron'
import { brandName } from './brand.js'
import { checkPrintPages, printPageHtml } from './document-print-html.js'

/**
 * Opens the system print dialog for a PDF the viewer drew as page pictures. The pictures go into a
 * folder of their own and a window nobody sees; the window has no preload and no access to the app,
 * and everything is removed when the dialog closes.
 */
export async function printDocumentPages(name: unknown, pages: unknown): Promise<void> {
	const checked = checkPrintPages(pages)
	if (typeof checked === 'string') throw new Error(checked)
	const folder = await mkdtemp(join(tmpdir(), 'namzu-print-'))
	const window = new BrowserWindow({
		show: false,
		title: typeof name === 'string' ? name.slice(0, 120) : brandName(),
		webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
	})
	try {
		await Promise.all(
			checked.map((page, index) => writeFile(join(folder, `page-${index + 1}.jpg`), page.bytes)),
		)
		await writeFile(join(folder, 'print.html'), printPageHtml(checked.length))
		await window.loadURL(pathToFileURL(join(folder, 'print.html')).href)
		await window.webContents.executeJavaScript(
			'Promise.all(Array.from(document.images, (i) => i.decode().catch(() => undefined))).then(() => true)',
		)
		await new Promise<void>((done, fail) => {
			window.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
				// A person closing the dialog is not a failure.
				if (success || reason === 'cancelled' || reason === 'Print job canceled') done()
				else fail(new Error('The page could not be sent to the printer.'))
			})
		})
	} finally {
		if (!window.isDestroyed()) window.destroy()
		await Promise.all(
			checked.map((_, index) => rm(join(folder, `page-${index + 1}.jpg`), { force: true })),
		)
		await rm(join(folder, 'print.html'), { force: true })
		await rm(folder, { recursive: false, force: true }).catch(() => undefined)
	}
}
