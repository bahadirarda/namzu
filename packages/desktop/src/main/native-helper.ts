import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The native Windows helper an installed Desktop carries at `<resources>/native/namzu-native.exe`
 * (built from crates/namzu-native, packed by electron-builder.yml, required by
 * scripts/check-packed.mjs). With it the engine reads and drives the desktop through the helper
 * instead of PowerShell scripts.
 */

/** The folder and file under `<resources>`. */
export const NATIVE_HELPER_FOLDER = 'native'
export const NATIVE_HELPER_FILE = 'namzu-native.exe'

/** The packed helper's path on Windows when the file is there; undefined on any other platform or when it is not packed. */
export function packedNativeHelper(
	resourcesPath: string | undefined,
	platform: NodeJS.Platform = process.platform,
	exists: (path: string) => boolean = existsSync,
): string | undefined {
	if (platform !== 'win32' || !resourcesPath) return undefined
	const file = join(resourcesPath, NATIVE_HELPER_FOLDER, NATIVE_HELPER_FILE)
	return exists(file) ? file : undefined
}

/**
 * The engine's environment with `NAMZU_NATIVE_HELPER` pointing at the packed helper. A path the
 * person or the machine already set (either name, not blank) wins; with no packed helper the
 * environment is returned unchanged, so development and every other platform are as before.
 */
export function withPackedNativeHelper(
	env: NodeJS.ProcessEnv,
	resourcesPath: string | undefined,
	platform: NodeJS.Platform = process.platform,
	exists: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
	if (env.NAMZU_NATIVE_HELPER?.trim() || env.NAMZU_WIN_HELPER?.trim()) return env
	const packed = packedNativeHelper(resourcesPath, platform, exists)
	return packed ? { ...env, NAMZU_NATIVE_HELPER: packed } : env
}
