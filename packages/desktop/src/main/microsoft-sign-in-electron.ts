import { BrowserWindow, session } from 'electron'
import { type SignInWindow, openMicrosoftSignIn } from './microsoft-sign-in-window.js'

/**
 * The real window behind `openMicrosoftSignIn`: a modal child of the window that asked, in a
 * throwaway in-memory session (no `persist:` prefix), so no Microsoft cookie stays in Namzu's
 * profile and every attempt starts from the account page. No preload, sandboxed, no Node.
 */
export function openMicrosoftSignInWindow(
	parent: BrowserWindow | undefined,
	url: string,
	attemptId: string,
	hooks: { onAddress(address: string): void; onClosed(): void },
): void {
	const partition = `m365-sign-in-${attemptId}`
	openMicrosoftSignIn({
		url,
		onAddress: hooks.onAddress,
		onClosed: () => {
			hooks.onClosed()
			void session
				.fromPartition(partition)
				.clearStorageData()
				.catch(() => {})
		},
		createWindow: () => {
			const window = new BrowserWindow({
				width: 520,
				height: 720,
				...(parent && !parent.isDestroyed() ? { parent, modal: true } : {}),
				minimizable: false,
				maximizable: false,
				fullscreenable: false,
				autoHideMenuBar: true,
				title: 'Sign in to Microsoft 365 Copilot',
				webPreferences: {
					partition,
					sandbox: true,
					contextIsolation: true,
					nodeIntegration: false,
					webSecurity: true,
					devTools: false,
				},
			})
			window.removeMenu()
			// Microsoft's page reads the platform to apply device rules. Drop only the shell's own
			// tokens; nothing else is changed.
			const contents = window.webContents
			contents.setUserAgent(
				contents
					.getUserAgent()
					.replace(/\s?Electron\/\S+/, '')
					.replace(/\s?namzu(?:-desktop)?\/\S+/i, ''),
			)
			// A download is never wanted here.
			contents.session.on('will-download', (event) => event.preventDefault())
			return window as unknown as SignInWindow
		},
	})
}
