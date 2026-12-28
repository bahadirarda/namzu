// On its own because the terminal's start holds `/status`, which asks it; the rest of a refresh (the
// download, the unpacking, the install plan) is read only when one runs.
import { type SourcePolicy, sourceRefusal } from './fetch/policy.js'
import { isCommitId } from './fetch/source.js'
import type { KnownMarketplace } from './records.js'

/**
 * Why a refresh would never fetch a marketplace: the settings refuse its source, or it is
 * pinned to one commit. The message is the sentence `plugin marketplace update` prints, so
 * `/status` and the command say the same thing. `undefined` means a refresh would update it.
 * A local folder or file has no source to fetch, so it is never skipped here: a refresh reads
 * one again without consulting the settings, so a refused local marketplace would be named
 * with a reason the command never prints. The settings are asked about a remote source (github, git, url) only.
 */
export function marketplaceRefreshSkip(
	market: KnownMarketplace,
	policy: SourcePolicy,
): { readonly outcome: 'pinned' | 'failed'; readonly message: string } | undefined {
	const kind = market.source.source
	if (kind === 'directory' || kind === 'file') return undefined
	const refusal = sourceRefusal(market.source, policy)
	if (refusal !== undefined)
		return {
			outcome: 'failed',
			message:
				refusal === 'blocked'
					? 'refreshing it is turned off in your settings.'
					: 'refreshing it is not allowed: your settings do not name it among the marketplaces that may be used.',
		}
	const ref = typeof market.source.ref === 'string' ? market.source.ref : undefined
	if (ref !== undefined && isCommitId(ref))
		return { outcome: 'pinned', message: `pinned at ${ref.slice(0, 7)}` }
	return undefined
}
