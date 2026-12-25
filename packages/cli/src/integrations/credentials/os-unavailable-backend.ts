/**
 * The vault used when `NAMZU_CREDENTIAL_STORE=os` is chosen and the operating system's store cannot
 * be used on this platform in this build.
 *
 * It keeps nothing and finds nothing, and a write says plainly why (`os-store-unavailable`). It never
 * writes a plain file: the choice of `os` is a promise that a secret is not left in clear text, and a
 * silent downgrade would break it. A person who wants a file chooses `file`.
 */

import { CredentialStoreError } from '../providers/credential-store.js'
import type { OsVault } from './os-backend.js'

export function createUnavailableOsVault(message: string): OsVault {
	const refuse = (): never => {
		throw new CredentialStoreError(message, { reason: 'os-store-unavailable' })
	}
	return {
		backend: 'none',
		problem: () => message,
		get: () => null,
		put: refuse,
		remove: () => false,
		removeIf: () => false,
		removeAll: () => undefined,
		replaceIf: (_kind, _expected, _replacement) => ({ replaced: false, current: null }),
		checkWritable: refuse,
		readAll: () => Object.create(null),
		list: () => [],
		inspect: () => 'absent',
		where: () => null,
	}
}
