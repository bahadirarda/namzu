/**
 * Which operating-system driver this machine uses for `NAMZU_CREDENTIAL_STORE=os`, and the vault over it.
 *
 *  - macOS: the Keychain through `security`.
 *  - Linux: the Secret Service through `secret-tool`.
 *  - Windows: Windows data protection through the Windows helper (`dpapi`).
 *  - Anything else: no driver; `os` says plainly that it is not available and nothing is kept.
 *
 * On Linux without a running Secret Service (WSL, servers) the driver reports "no bus" or "not
 * installed" when it is first used, in plain words, and still nothing is written to a plain file.
 */

import { createDpapiFileVault } from './dpapi-file-backend.js'
import { createMacKeychainDriver } from './macos-keychain-driver.js'
import { createOsVault } from './os-backend.js'
import type { OsKeyDriver } from './os-store.js'
import { createSecretServiceDriver } from './secret-service-driver.js'
import { createUnavailableOsVault } from './os-unavailable-backend.js'
import type { CredentialVault } from './vault.js'

/** The driver for a platform, or `null` when the platform has none in this build. */
export function osDriverFor(platform: NodeJS.Platform): OsKeyDriver | null {
	if (platform === 'darwin') return createMacKeychainDriver()
	if (platform === 'linux') return createSecretServiceDriver()
	return null
}

/** The store's name as a person says it, for `namzu auth status`; `null` where there is none. */
export function osStoreLabel(platform: NodeJS.Platform = process.platform): string | null {
	if (platform === 'darwin') return 'macOS Keychain'
	if (platform === 'linux') return 'Secret Service'
	return null
}

const opened = new Map<string, CredentialVault>()

/** The sentence for a platform that has no operating system store in this build. */
function noStoreOnPlatform(platform: string): string {
	return `the operating system store is not available on this platform (${platform}) in this build, so nothing was stored. Set NAMZU_CREDENTIAL_STORE=file for a plain file only your account can open.`
}

/**
 * The vault for `NAMZU_CREDENTIAL_STORE=os` on one platform, for one Namzu home. Windows uses Windows
 * data protection (`dpapi`), macOS the Keychain and Linux the Secret Service. Any other platform gets a
 * vault that says plainly it has no store and keeps nothing. None of them ever writes a plain file,
 * and MCP server sign-ins are refused (the MCP sign-in store refuses first; the vault refuses too).
 */
export function openOsVault(
	home: string | undefined,
	platform: NodeJS.Platform = process.platform,
): CredentialVault {
	if (platform === 'win32') return createDpapiFileVault(home)
	const key = `${platform}:${home ?? ''}`
	const held = opened.get(key)
	if (held !== undefined) return held
	const driver = osDriverFor(platform)
	const vault: CredentialVault =
		driver === null
			? createUnavailableOsVault(noStoreOnPlatform(platform))
			: createOsVault({
					driver,
					mcp: createUnavailableOsVault(
						'MCP sign-ins are not held by the operating system store, and no plain file is written. Set NAMZU_CREDENTIAL_STORE=file to keep a plain file instead.',
					),
					...(home === undefined ? {} : { home }),
				})
	opened.set(key, vault)
	return vault
}

/** Test seam: forget the vaults opened so far. */
export function forgetOpenedOsVaults(): void {
	opened.clear()
}
