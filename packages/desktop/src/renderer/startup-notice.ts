import type { NotifyOptions } from './notify.js'

interface NoticeApi {
	boot?: { notice?: { id: string; text: string }; crashNotice?: { id: string; text: string } }
	acknowledgeNotice?(id: string): Promise<void>
	openDataFolder?(kind: 'crashes'): Promise<void>
}

const shown = new Set<string>()

/**
 * Shows main's one-time start-up sentence (a saved file that was damaged and set aside) and keeps
 * it on screen until it is dismissed. Only then is main told, so a window that crashes with the
 * sentence still showing is handed it again by the reloaded page. One document shows it once.
 */
export function showStartupNotice(
	api: NoticeApi | undefined,
	notify: (text: string, options: NotifyOptions) => string,
): void {
	const notice = api?.boot?.notice
	if (notice && !shown.has(notice.id)) {
		shown.add(notice.id)
		notify(notice.text, {
			tone: 'warning',
			timeoutMs: 0,
			onClose: () => void api?.acknowledgeNotice?.(notice.id).catch(() => undefined),
		})
	}
	// After a crash the sentence offers the folder the report is in. Nothing was sent anywhere.
	const crash = api?.boot?.crashNotice
	if (crash && !shown.has(crash.id)) {
		shown.add(crash.id)
		notify(crash.text, {
			tone: 'warning',
			timeoutMs: 0,
			...(api?.openDataFolder
				? {
						action: {
							label: 'Open crash folder',
							onClick: () => void api.openDataFolder?.('crashes').catch(() => undefined),
						},
					}
				: {}),
			onClose: () => void api?.acknowledgeNotice?.(crash.id).catch(() => undefined),
		})
	}
}
