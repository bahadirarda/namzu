/**
 * "Stored in", for a sign-in or key Namzu keeps itself: one sentence naming where it lives, shared by
 * `namzu auth status` and the Desktop Settings rows. Only the three discovery sources that read Namzu's
 * own store have an answer; an environment variable or a session another program keeps has none.
 * Never a secret: a place and a protection, nothing else.
 */

import { basename } from 'node:path'

import { credentialBackendId } from './mode.js'
import { osStoreLabel } from './os-select.js'
import { type VaultLocation, storedInSentence } from './vault.js'

/** The slice of a discovery source this reads, so it needs no import of discovery. */
export type StoredSourceShape =
	| { readonly kind: 'stored'; readonly path: string; readonly shared?: 'desktop' }
	| { readonly kind: 'stored-api-key'; readonly path: string }
	| { readonly kind: 'stored-gemini-key'; readonly path: string }
	| { readonly kind: string }

export function storedInForSource(source: StoredSourceShape): string | undefined {
	if (
		source.kind !== 'stored' &&
		source.kind !== 'stored-api-key' &&
		source.kind !== 'stored-gemini-key'
	)
		return undefined
	const held = source as { readonly path: string; readonly shared?: 'desktop' }
	// A protected entry's file is named `dpapi-...` (see `dpapi-file-backend.ts`); it is never a plain file.
	if (/^dpapi-.+\.json$/u.test(basename(held.path))) {
		return storedInSentence({
			backend: 'dpapi',
			protection: 'windows-dpapi',
			path: held.path,
			shared: null,
		})
	}
	if (credentialBackendId() === 'os') {
		// The store chosen on purpose holds it, whatever file the discovery named as a stand-in.
		const store = osStoreLabel()
		return store === null ? 'the operating system store (not available here)' : store
	}
	const where: VaultLocation = {
		backend: 'file',
		protection: 'owner-only-file',
		path: held.path,
		shared: source.kind === 'stored' ? (held.shared ?? null) : null,
	}
	return storedInSentence(where)
}
