/**
 * The no-storage backend: credential storage is turned off.
 *
 * Reads find nothing, so a credential can only come from an environment variable. A write is refused
 * in plain words (`CredentialStoreError`, reason `storage-off`) rather than dropped, so a sign-in that
 * finished says it was not stored. Nothing here touches a file, including to remove one: files an
 * earlier run left on disk are neither read nor deleted.
 */

import { CredentialStoreError } from '../providers/credential-store.js'
import { STORAGE_OFF_NOTE } from './mode.js'
import type { CredentialVault } from './vault.js'

export function createNoStorageVault(): CredentialVault {
	const refuse = (): never => {
		throw new CredentialStoreError(`Nothing was stored: ${STORAGE_OFF_NOTE}`, {
			reason: 'storage-off',
		})
	}
	return {
		backend: 'none',
		get: () => null,
		put: refuse,
		remove: () => false,
		removeIf: () => false,
		removeAll: () => undefined,
		replaceIf: () => ({ replaced: false, current: null }),
		checkWritable: refuse,
		readAll: () => Object.create(null) as Record<string, string>,
		list: () => [],
		inspect: () => 'absent',
		where: () => null,
	}
}
