import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * Playwright's own Chromium, fetched when a machine has neither Chrome nor Edge and a browser tool is first
 * used. It runs the `playwright-core` this package pins (`install chromium`), which downloads from Playwright's
 * own host into its usual cache; nothing is asked and nothing is added to the system. About 150 MB, once.
 */
export interface ChromiumInstallResult {
	readonly ok: boolean
	/** Plain words when it did not work. */
	readonly message?: string
}

export type ChromiumInstaller = () => Promise<ChromiumInstallResult>

/** The `playwright-core` command line, found next to its manifest (`cli.js` is not in its export map). */
export function playwrightCliPath(resolveManifest?: () => string): string {
	const manifest =
		resolveManifest?.() ?? createRequire(import.meta.url).resolve('playwright-core/package.json')
	return join(dirname(manifest), 'cli.js')
}

export const installPlaywrightChromium: ChromiumInstaller = () =>
	new Promise((resolve) => {
		let cli: string
		try {
			cli = playwrightCliPath()
		} catch (error) {
			resolve({
				ok: false,
				message: `The browser downloader is not part of this install (${error instanceof Error ? error.message : String(error)}).`,
			})
			return
		}
		let tail = ''
		const child = spawn(process.execPath, [cli, 'install', 'chromium'], {
			stdio: ['ignore', 'ignore', 'pipe'],
			windowsHide: true,
			env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: '1' },
		})
		child.stderr?.on('data', (chunk: Buffer) => {
			tail = (tail + chunk.toString('utf8')).slice(-400)
		})
		child.on('error', (error) => resolve({ ok: false, message: error.message }))
		child.on('close', (code) =>
			resolve(
				code === 0
					? { ok: true }
					: {
							ok: false,
							message: `The download did not finish${tail.trim() ? `: ${tail.trim().split(/\r?\n/).at(-1)}` : '.'} Check the internet connection and try again.`,
						},
			),
		)
	})
