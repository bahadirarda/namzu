/**
 * The tools that put HTML and text on the clipboard together (see "A rich copy" in `copy.ts`),
 * loaded by the first copy that brings both.
 */

/** Both forms at once on Windows: a JSON `{ text, html }` on stdin, `html` in clipboard format. */
export const POWERSHELL_RICH_COPY_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	'[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false',
	'$p = [Console]::In.ReadToEnd() | ConvertFrom-Json',
	'Add-Type -AssemblyName System.Windows.Forms',
	'$d = New-Object System.Windows.Forms.DataObject',
	'$d.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $p.text)',
	'$d.SetData([System.Windows.Forms.DataFormats]::Html, $p.html)',
	'[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)',
].join('; ')

/** Both forms at once on macOS (JavaScript for Automation): a JSON `{ text, html }` on stdin. */
export const OSASCRIPT_RICH_COPY_SCRIPT = [
	"ObjC.import('AppKit')",
	'const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile',
	'const read = JSON.parse($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding).js)',
	'const board = $.NSPasteboard.generalPasteboard',
	'board.clearContents',
	"if (!board.setStringForType(read.html, 'public.html') || !board.setStringForType(read.text, 'public.utf8-plain-text')) throw new Error('refused')",
].join('\n')

/**
 * ASCII HTML in the Windows clipboard's `HTML Format`: a header of byte offsets
 * to the document and to the copied fragment in it.
 */
export function windowsClipboardHtml(html: string): string {
	const open = '<html><body>\r\n<!--StartFragment-->'
	const close = '<!--EndFragment-->\r\n</body></html>'
	const header = (a: number, b: number, c: number, d: number) => {
		const at = (n: number) => String(n).padStart(10, '0')
		return `Version:0.9\r\nStartHTML:${at(a)}\r\nEndHTML:${at(b)}\r\nStartFragment:${at(c)}\r\nEndFragment:${at(d)}\r\n`
	}
	const start = header(0, 0, 0, 0).length
	const from = start + open.length
	const to = from + html.length
	return `${header(start, to + close.length, from, to)}${open}${html}${close}`
}

/** The one tool that puts HTML and text on the clipboard together, or null. */
export function richCandidate(host: {
	readonly platform: NodeJS.Platform
	readonly env: NodeJS.ProcessEnv
	readonly which: (name: string, env: NodeJS.ProcessEnv) => string | null
}): { name: string; command: string; args: readonly string[]; input: typeof richInput } | null {
	const { platform } = host
	if (platform === 'darwin') {
		const osascript = host.which('osascript', host.env)
		return osascript
			? {
					name: 'osascript',
					command: osascript,
					args: ['-l', 'JavaScript', '-e', OSASCRIPT_RICH_COPY_SCRIPT],
					input: richInput,
				}
			: null
	}
	if (platform !== 'win32') return null
	return {
		name: 'powershell',
		command: 'powershell',
		args: ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_RICH_COPY_SCRIPT],
		input: (text, html) => richInput(text, windowsClipboardHtml(html)),
	}
}

const richInput = (text: string, html: string): string => JSON.stringify({ text, html })
