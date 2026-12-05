import { execFile } from 'node:child_process'
import { join } from 'node:path'

/**
 * Namzu reads `NAMZU_HOME` once, when the app starts, and its engine inherits it. A person (or a
 * tool call in a conversation) who sets it afterwards, in Windows' account settings, changes
 * nothing for the app that is already running. This compares the value the app runs with against
 * the one the account now holds, so the window can say so plainly instead of leaving two
 * different ideas of where the settings live.
 */
export interface HomeChange {
	/** What the running app uses. */
	readonly running: string
	/** What the account holds now; empty when it holds none. */
	readonly saved: string
}

const norm = (value: string): string =>
	value
		.trim()
		.replace(/[\\/]+$/u, '')
		.toLowerCase()

/** The account stores `%NAME%` references unexpanded; the running value is already expanded. */
const expand = (value: string): string =>
	value.replace(/%([^%]+)%/gu, (whole, name: string) => process.env[name] ?? whole)

/** The change to name, or `undefined` when the running app and the account agree. */
export function homeChange(
	running: string | undefined,
	saved: string | undefined,
): HomeChange | undefined {
	const was = running ?? ''
	// The account holding nothing does not say the running value is wrong: it may come from the
	// machine's settings or from the program that started the app.
	const now = expand(saved ?? '')
	if (!now) return undefined
	return norm(was) === norm(now) ? undefined : { running: was, saved: now }
}

/** The sentence for a window; plain words, what to do. */
export function homeChangeText(change: HomeChange): string {
	if (change.saved)
		return `The Namzu folder was changed to ${change.saved}, but Namzu is still using ${
			change.running || 'its usual folder'
		}. Restart Namzu to use the new one.`
	return `The Namzu folder setting was removed, but Namzu is still using ${change.running}. Restart Namzu to go back to its usual folder.`
}

/** Reads the account's own `NAMZU_HOME` (Windows only), never blocking the app. */
export function readSavedHome(): Promise<string | undefined> {
	if (process.platform !== 'win32') return Promise.resolve(undefined)
	const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
	return new Promise((resolve) => {
		execFile(
			reg,
			['query', 'HKCU\\Environment', '/v', 'NAMZU_HOME'],
			{ timeout: 5_000, windowsHide: true },
			(error, stdout) => {
				if (error) return resolve('')
				const match = /NAMZU_HOME\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/mu.exec(stdout)
				resolve(match?.[1]?.trim() ?? '')
			},
		)
	})
}
