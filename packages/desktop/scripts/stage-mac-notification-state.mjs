// Build the library that reads, inside the app, whether macOS shows its notifications
// (native/mac-notification-state.m). It is built here, on the Mac that packs the app, so the person's
// Mac needs no compiler. electron-builder puts it into Contents/Resources/native, where the app signs
// it with the rest (mac-sign.cjs).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = resolve(
	dirname(fileURLToPath(import.meta.url)),
	'../native/mac-notification-state.m',
)

/** The oldest macOS the app runs on, as electron-builder.yml says. */
export const LIBRARY_MINIMUM_MACOS = '13.0'

export function clangArguments(target, output) {
	return [
		'-dynamiclib',
		'-fobjc-arc',
		'-O2',
		// The Node-API functions are the host process's own.
		'-undefined',
		'dynamic_lookup',
		'-arch',
		target.arch === 'x64' ? 'x86_64' : 'arm64',
		`-mmacosx-version-min=${LIBRARY_MINIMUM_MACOS}`,
		'-framework',
		'Foundation',
		'-framework',
		'UserNotifications',
		'-o',
		output,
		source,
	]
}

/** Builds <out>/extra/mac-native/mac-notification-state.node and returns its path. */
export function stageMacNotificationState(out, target, { run = execFileSync } = {}) {
	const folder = join(out, 'extra/mac-native')
	mkdirSync(folder, { recursive: true })
	const library = join(folder, 'mac-notification-state.node')
	run('clang', clangArguments(target, library), { stdio: 'inherit' })
	return library
}
