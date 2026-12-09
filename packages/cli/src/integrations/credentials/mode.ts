/**
 * Where Namzu keeps the sign-ins and keys it stores itself, as one choice a person can make.
 *
 * `NAMZU_CREDENTIAL_STORE` (or the `credentialStore` setting; the variable wins) is one of:
 *
 *  - `auto`: Namzu picks. In this build that is the plain owner-only file.
 *  - `file`: the plain owner-only file, by choice.
 *  - `os`: the operating system's store: Windows data protection through the Windows helper, the macOS
 *    Keychain, or the Linux Secret Service. It never falls back to a plain file: with no store to use,
 *    Namzu says so and keeps nothing.
 *  - `none`: nothing is stored and nothing stored is read. Credentials come only from environment
 *    variables, so a CI job or a shared machine leaves nothing behind.
 *
 * This module holds no secret and touches no file. It is read by the vault (`./index.ts`) and by the
 * one store that is not reached through the vault's callers (the MCP sign-in store).
 */

export const CREDENTIAL_STORE_ENV = 'NAMZU_CREDENTIAL_STORE'

export const CREDENTIAL_STORE_CHOICES = ['auto', 'file', 'os', 'none'] as const
export type CredentialStoreChoice = (typeof CREDENTIAL_STORE_CHOICES)[number]

/** The backend a choice resolves to in this build. `auto` is the file; `os` is chosen only on purpose. */
export type CredentialBackendId = 'file' | 'os' | 'none'

/** A choice as written, or `undefined` for anything else. Case and surrounding spaces do not matter. */
export function parseCredentialStoreChoice(raw: unknown): CredentialStoreChoice | undefined {
	if (typeof raw !== 'string') return undefined
	const word = raw.trim().toLowerCase()
	return (CREDENTIAL_STORE_CHOICES as readonly string[]).includes(word)
		? (word as CredentialStoreChoice)
		: undefined
}

let configured: CredentialStoreChoice | undefined

/**
 * The `credentialStore` setting, set once when the configuration is resolved (before any project is
 * trusted, so a project file never decides where a sign-in goes). The variable still wins.
 */
export function configureCredentialStore(choice: CredentialStoreChoice | undefined): void {
	configured = choice
}

export interface CredentialStoreSelection {
	readonly choice: CredentialStoreChoice
	/** Which layer decided: the variable, the setting, or neither (the default `auto`). */
	readonly source: 'environment' | 'setting' | 'default'
}

export function credentialStoreSelection(
	env: NodeJS.ProcessEnv = process.env,
): CredentialStoreSelection {
	const fromEnv = parseCredentialStoreChoice(env[CREDENTIAL_STORE_ENV])
	if (fromEnv !== undefined) return { choice: fromEnv, source: 'environment' }
	if (configured !== undefined) return { choice: configured, source: 'setting' }
	return { choice: 'auto', source: 'default' }
}

export function credentialBackendId(env: NodeJS.ProcessEnv = process.env): CredentialBackendId {
	const { choice } = credentialStoreSelection(env)
	return choice === 'none' ? 'none' : choice === 'os' ? 'os' : 'file'
}

/** What a person is told when something was not kept because storage is off. */
export const STORAGE_OFF_NOTE =
	'credential storage is turned off (NAMZU_CREDENTIAL_STORE=none), so nothing is stored or read from disk. Use an environment variable instead.'
