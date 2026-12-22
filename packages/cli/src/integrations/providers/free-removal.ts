/**
 * The free Zen models were removed. A saved choice that named one of them (Zen with no key,
 * on a free model or on Zen's old default) points at nothing that can answer any more, so it is
 * cleared once, at the next start, and the person is told in one sentence.
 *
 * A saved choice that names a free model while Zen has a key of its own stays: that is an
 * ordinary Zen model the person pays for.
 */

import { unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { backupStateFile } from '@namzu/sdk'
import { findZenModel } from '@namzu/zen/models'

import { hasApiCredential } from './access.js'
import type { DetectedProvider } from './discover.js'
import {
	type Preferences,
	type ProviderChoice,
	preferencesPath,
	writePreferences,
} from './preferences.js'
import { PROVIDER_REGISTRY } from './registry.js'

export const FREE_MODELS_REMOVED_NOTICE =
	'The free models were removed. Connect a model to continue.'

/** Zen's default before the removal: the one free model a choice without a model meant. */
const FORMER_ZEN_DEFAULT = 'space-bunny-free'

function namesFreeZenModel(choice: ProviderChoice): boolean {
	if (choice.id !== 'zen') return false
	const model = choice.model ?? FORMER_ZEN_DEFAULT
	// A free model the catalogue has since dropped is still a free model by its id.
	if (model === FORMER_ZEN_DEFAULT || model.endsWith('-free')) return true
	const known = findZenModel('zen', model)
	return known !== undefined && known.inputPrice === 0 && known.outputPrice === 0
}

/**
 * Clears a saved free Zen choice that has no Zen key behind it. Returns the sentence to show
 * when something was cleared, `null` when nothing was. The chain loses only those members; when
 * none is left the file goes, so the next start is a first open. The previous file is kept in
 * the state backups first.
 */
export function retireFreeZenSelection(
	prefs: Preferences,
	detected: readonly DetectedProvider[],
	home?: string,
): string | null {
	const zen = detected.find((item) => item.entry.id === 'zen')
	if (zen && hasApiCredential(PROVIDER_REGISTRY.zen, zen.apiKey)) return null
	const kept = prefs.providers.filter((choice) => !namesFreeZenModel(choice))
	if (kept.length === prefs.providers.length) return null
	try {
		if (kept.length > 0) {
			writePreferences({ ...prefs, providers: kept }, home)
		} else {
			const path = preferencesPath(home)
			// The state backups hold the file that is about to go.
			backupStateFile(path, { home: dirname(path) })
			unlinkSync(path)
		}
	} catch {
		// A file that cannot be changed is left as it is; the choice is still not used this run.
		return FREE_MODELS_REMOVED_NOTICE
	}
	return FREE_MODELS_REMOVED_NOTICE
}
