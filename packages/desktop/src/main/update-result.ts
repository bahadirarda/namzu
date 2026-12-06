import { existsSync, readFileSync, rmSync } from 'node:fs'
import { win32 } from 'node:path'

/**
 * The one line namzu-updater leaves in `<userData>/update-result.json` when an update did not end
 * in the new version (or ended after being cut short). The next start shows it once and deletes
 * the file. `conformance/namzu-updater/result.json` holds the cases the crate and this file share.
 */
export type UpdateResultKind = 'not-applied' | 'rolled-back' | 'restored' | 'finished'

export interface UpdateResult {
	kind: UpdateResultKind
	version: string
	message: string
	/** Which helper ran the update (`staged-helper` or `installed-helper`), when the app said. */
	via?: string
}

export const updateResultFile = 'update-result.json'

const kinds: readonly string[] = ['not-applied', 'rolled-back', 'restored', 'finished']

/** The file's text as a result, or `undefined` when it is not one. */
export function parseUpdateResult(text: string): UpdateResult | undefined {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return undefined
	}
	if (typeof value !== 'object' || value === null) return undefined
	const { kind, version, message, via } = value as Record<string, unknown>
	if (typeof kind !== 'string' || !kinds.includes(kind)) return undefined
	if (typeof version !== 'string' || typeof message !== 'string' || message === '') return undefined
	return {
		kind: kind as UpdateResultKind,
		version,
		message,
		...(typeof via === 'string' && via !== '' ? { via } : {}),
	}
}

export interface ResultDeps {
	exists?: (path: string) => boolean
	read?: (path: string) => string
	remove?: (path: string) => void
}

/** Reads the result and removes the file, whatever it held. */
export function consumeUpdateResult(
	userData: string,
	deps: ResultDeps = {},
): UpdateResult | undefined {
	const path = win32.join(userData, updateResultFile)
	if (!(deps.exists ?? existsSync)(path)) return undefined
	let text = ''
	try {
		text = (deps.read ?? ((p) => readFileSync(p, 'utf8')))(path)
	} catch {
		// Unreadable counts as nothing to show.
	}
	try {
		;(deps.remove ?? ((p) => rmSync(p, { force: true })))(path)
	} catch {
		// A file that cannot be removed is shown again, which is harmless.
	}
	return parseUpdateResult(text)
}
