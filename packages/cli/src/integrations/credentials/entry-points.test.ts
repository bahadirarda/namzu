/**
 * Every place that keeps or reads a stored sign-in goes through the vault.
 *
 * The stores behind the file backend (`credential-store.ts`, `m365/credential.ts`, `mcp/oauth-store.ts`)
 * are its engine. A caller that imported one of the entry functions straight from the engine would
 * keep working with the file and silently ignore `NAMZU_CREDENTIAL_STORE=none`. This reads the source and
 * fails on such an import, so a new caller cannot skip the vault by accident.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The entry functions: reading, writing, swapping and removing a stored secret. */
const ENTRY_FUNCTIONS = [
	'readStoredSubscriptionCredential',
	'readStoredCodexCredential',
	'locateStoredSubscriptionCredential',
	'locateStoredCodexCredential',
	'inspectStoredSubscriptionCredential',
	'inspectStoredCodexCredential',
	'writeStoredSubscriptionCredential',
	'writeStoredCodexCredential',
	'replaceStoredSubscriptionCredential',
	'replaceStoredCodexCredential',
	'clearStoredSubscriptionCredential',
	'clearStoredCodexCredential',
	'clearAllStoredCredentials',
	'readStoredApiKey',
	'readOwnStoredApiKey',
	'readStoredApiKeys',
	'listStoredApiKeyProviders',
	'writeStoredApiKey',
	'clearStoredApiKey',
	'clearStoredApiKeyIf',
	'clearAllStoredApiKeys',
	'readStoredGeminiApiKey',
	'writeStoredGeminiApiKey',
	'clearStoredGeminiApiKey',
	'clearStoredGeminiApiKeyIf',
	'readStoredM365Credential',
	'writeStoredM365Credential',
	'replaceStoredM365Credential',
	'clearStoredM365Credential',
	'hasMcpOAuthTokens',
	'clearMcpOAuthCredentials',
]

const ENGINE = /(credential-store|m365\/credential|oauth-store|^\.\/credential)\.js$/u

function sourceFiles(dir: string): string[] {
	const found: string[] = []
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name)
		if (entry.isDirectory()) {
			if (entry.name === 'node_modules' || entry.name === '__tests__') continue
			found.push(...sourceFiles(path))
		} else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\.(ts|tsx)$/u.test(entry.name)) {
			found.push(path)
		}
	}
	return found
}

/** The names a file imports or re-exports from a module whose path matches `ENGINE`. */
function engineNames(source: string): string[] {
	const names: string[] = []
	for (const match of source.matchAll(
		/(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']+)'/gu,
	)) {
		if (!ENGINE.test(match[2] ?? '')) continue
		for (const item of (match[1] ?? '').split(',')) {
			const word = item.trim().replace(/^type\s+/u, '')
			if (word !== '' && !item.trim().startsWith('type '))
				names.push(word.split(/\s+as\s+/u)[0] as string)
		}
	}
	return names
}

describe('stored sign-ins are reached only through the vault', () => {
	it('no file outside the vault imports an entry function from a store engine', () => {
		const allowed = (path: string) => {
			const where = relative(SRC, path).split(sep).join('/')
			return (
				where.startsWith('integrations/credentials/') ||
				where === 'integrations/providers/credential-store.ts' ||
				where === 'integrations/providers/m365/credential.ts' ||
				where === 'integrations/mcp/oauth-store.ts'
			)
		}
		const offenders: string[] = []
		for (const path of sourceFiles(SRC)) {
			if (allowed(path)) continue
			const used = engineNames(readFileSync(path, 'utf8')).filter((name) =>
				ENTRY_FUNCTIONS.includes(name),
			)
			if (used.length > 0) offenders.push(`${relative(SRC, path)}: ${used.join(', ')}`)
		}
		expect(offenders).toEqual([])
	})

	it('the check sees an engine import (so a pass means something)', () => {
		const sample =
			"import { readStoredApiKey, restrictToOwner } from '../providers/credential-store.js'"
		expect(engineNames(sample).filter((name) => ENTRY_FUNCTIONS.includes(name))).toEqual([
			'readStoredApiKey',
		])
		const viaVault = "import { readStoredApiKey } from '../credentials/index.js'"
		expect(engineNames(viaVault)).toEqual([])
	})
})
