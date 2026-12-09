/**
 * Which operating-system driver this machine uses for `NAMZU_CREDENTIAL_STORE=os`, and the vault over it.
 *
 *  - macOS: the Keychain through `security`.
 *  - Linux: the Secret Service through `secret-tool`.
 *  - Anything else: no driver; `os` says plainly that it is not available and nothing is kept.
 *
 * On Linux without a running Secret Service (WSL, servers) the driver reports "no bus" or "not
 * installed" when it is first used, in plain words, and still nothing is written to a plain file.
 */

import { CredentialStoreError } from '../providers/credential-store.js'
import { createMacKeychainDriver } from './macos-keychain-driver.js'
import { type OsVault, createOsVault } from './os-backend.js'
import type { OsKeyDriver } from './os-store.js'
import { createSecretServiceDriver } from './secret-service-driver.js'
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

/** The vault for `os` where no driver exists: reads find nothing and a write says why it cannot be kept. */
export function createUnsupportedOsVault(mcp: CredentialVault, platform: string): OsVault {
	const sentence = `The operating system store is not available on this system (${platform}). Nothing was stored, and Namzu did not fall back to a plain file because NAMZU_CREDENTIAL_STORE is os.`
	const refuse = (): never => {
		throw new CredentialStoreError(sentence, { reason: 'os-store' })
	}
	return {
		backend: 'os',
		problem: () => sentence,
		get: (kind, name) => (kind === 'mcp-oauth' ? mcp.get(kind, name) : null),
		put: (kind, value, name) => (kind === 'mcp-oauth' ? mcp.put(kind, value, name) : refuse()),
		remove: (kind, name) => (kind === 'mcp-oauth' ? mcp.remove(kind, name) : false),
		removeIf: () => false,
		removeAll: () => undefined,
		replaceIf: () => ({ replaced: false, current: null }),
		readAll: () => Object.create(null) as Record<string, string>,
		list: (kind) => (kind === 'mcp-oauth' ? mcp.list(kind) : []),
		inspect: (kind, name) => (kind === 'mcp-oauth' ? mcp.inspect(kind, name) : 'absent'),
		where: (kind, name) => (kind === 'mcp-oauth' ? mcp.where(kind, name) : null),
	}
}

const opened = new Map<string, OsVault>()

/** The OS vault for one Namzu home, kept for the process so its last problem can be reported. */
export function openOsVault(home: string | undefined, mcp: CredentialVault): OsVault {
	const key = home ?? ''
	const held = opened.get(key)
	if (held !== undefined) return held
	const driver = osDriverFor(process.platform)
	const vault =
		driver === null
			? createUnsupportedOsVault(mcp, process.platform)
			: createOsVault({ driver, mcp, ...(home === undefined ? {} : { home }) })
	opened.set(key, vault)
	return vault
}

/** Test seam: forget the vaults opened so far. */
export function forgetOpenedOsVaults(): void {
	opened.clear()
}
