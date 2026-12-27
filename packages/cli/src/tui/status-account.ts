/** The `Account` row of `/status`: which sign-in or saved account the conversation runs under. */

import { accountProductName } from '../integrations/accounts/rows.js'
import type { AgentSession } from './agent.js'

/**
 * The name `/auth` shows and the plan, when it is known. Undefined for a plain API key, a key
 * helper or a local model: there is no account to name.
 */
export function statusAccount(
	session: Pick<AgentSession, 'account' | 'credentialKind' | 'providerId'> | null | undefined,
	plan?: string,
): string | undefined {
	if (!session) return undefined
	const saved = session.account?.label
	const named = saved !== undefined && saved !== 'default'
	if (!named && session.credentialKind !== 'sign-in') return undefined
	const provider = session.account?.provider ?? session.providerId
	if (!provider) return undefined
	return `${accountProductName(provider)} · ${saved ?? 'default'}${plan ? ` (${plan})` : ''}`
}
