import { execFileSync } from 'node:child_process'

let asked: string | undefined

/**
 * What System Settings calls the Accessibility switch on this Mac: macOS 27 renamed it
 * "Device Control and Data Access". `systemVersion` is the product version ("27.1"); without it
 * the system is asked once. An unreadable version, and a system that is not a Mac, get the older
 * name.
 */
export function macAccessibilityName(systemVersion?: string): string {
	return Number.parseInt(systemVersion ?? productVersion(), 10) >= 27
		? 'Device Control and Data Access'
		: 'Accessibility'
}

function productVersion(): string {
	if (asked !== undefined) return asked
	asked = ''
	if (process.platform !== 'darwin') return asked
	try {
		asked = execFileSync('/usr/bin/sw_vers', ['-productVersion'], {
			encoding: 'utf8',
			timeout: 2_000,
			stdio: ['ignore', 'pipe', 'ignore'],
		}).trim()
	} catch {
		// Without an answer the older name stands.
	}
	return asked
}
