import { execFile } from 'node:child_process'
import { join } from 'node:path'

/**
 * Whether the system shows this app's notifications at all.
 *
 * Windows keeps two switches in the account's registry, one for every app and one for this one; a
 * value that is absent means on. macOS answers only the application that asks, through a call this
 * process cannot make from JavaScript: a small library loaded into it reads the setting
 * (native/mac-notification-state.m). Neither read asks the person for anything. Linux has no such
 * setting to read, so nothing is claimed there.
 */
const ALL_APPS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
const PER_APP = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings'

export type RegistryQuery = (key: string, value: string) => Promise<string | undefined>

export const queryRegistry: RegistryQuery = (key, value) => {
	const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
	return new Promise((resolve) => {
		execFile(
			reg,
			['query', key, '/v', value],
			{ timeout: 5_000, windowsHide: true },
			(error, stdout) => resolve(error ? undefined : stdout),
		)
	})
}

export async function windowsNotificationsBlocked(
	appId: string,
	query: RegistryQuery = queryRegistry,
): Promise<boolean> {
	const off = async (key: string, value: string) =>
		new RegExp(`\\s${value}\\s+REG_DWORD\\s+0x0\\b`, 'i').test((await query(key, value)) ?? '')
	const [everyApp, thisApp] = await Promise.all([
		off(ALL_APPS, 'ToastEnabled'),
		off(`${PER_APP}\\${appId}`, 'Enabled'),
	])
	return everyApp || thisApp
}

/** The library's name, beside the app's other native files. */
export const MAC_NOTIFICATION_LIBRARY = 'mac-notification-state.node'

/** Loads the library into this process and asks it. */
export type MacAuthorizationRead = (library: string) => unknown

const readThroughLibrary: MacAuthorizationRead = (library) => {
	const loaded: { exports: { read?: () => unknown } } = { exports: {} }
	process.dlopen(loaded, library)
	return loaded.exports.read?.()
}

/**
 * Only a refusal counts: a Mac that has not yet asked shows the first notification's own question,
 * and one that gives no answer (an app run from source has no library) is not told it is blocked.
 */
export function macNotificationsBlocked(
	library: string,
	read: MacAuthorizationRead = readThroughLibrary,
): boolean {
	try {
		return read(library) === 'denied'
	} catch {
		return false
	}
}

/** The Notifications pane of System Settings, opened at this app's own entry. */
export function macNotificationSettingsUrl(appId: string): string {
	return `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${encodeURIComponent(appId)}`
}
