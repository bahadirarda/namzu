import { execFile } from 'node:child_process'
import { join } from 'node:path'

/**
 * Whether Windows shows this app's notifications at all. Windows keeps two switches in the
 * account's registry, one for every app and one for this one; a value that is absent means on.
 * macOS offers no way to read this from here, so it is never claimed there.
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
