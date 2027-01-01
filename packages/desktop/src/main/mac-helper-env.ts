import { join, resolve } from 'node:path'
import { MAC_HELPER_APP_ENV, MAC_HELPER_NAME } from '@namzu/computer-use'

/** Where a packaged Namzu.app keeps the screen control helper, from its resources folder. */
export function carriedMacHelper(resourcesPath: string): string {
	return resolve(join(resourcesPath, '..', 'Helpers', `${MAC_HELPER_NAME}.app`))
}

/**
 * What a packaged Mac app puts into its own environment so that it and the engines it starts use the
 * helper built into it instead of compiling one. A value a person set stays, except one that names
 * the helper of another copy of the app, as an update would inherit it.
 */
export function macHelperEnvironment(options: {
	platform: NodeJS.Platform
	env: NodeJS.ProcessEnv
	resourcesPath: string
	isPackaged: boolean
	exists: (path: string) => boolean
}): Record<string, string> {
	if (options.platform !== 'darwin' || !options.isPackaged) return {}
	const named = options.env[MAC_HELPER_APP_ENV]
	if (named !== undefined && !named.endsWith(`/Contents/Helpers/${MAC_HELPER_NAME}.app`)) return {}
	const helper = carriedMacHelper(options.resourcesPath)
	return options.exists(helper) ? { [MAC_HELPER_APP_ENV]: helper } : {}
}
