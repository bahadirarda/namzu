import { createHash } from 'node:crypto'

/** Plans one person holds for themselves; any other plan is a workspace's. */
const PERSONAL_PLANS = new Set(['free', 'go', 'plus', 'pro', 'prolite', 'promax'])

/**
 * Names a subscription sign-in without holding its address, so that what was kept under one account is
 * not handed to another. A person's own plan and each workspace under the same address are names of
 * their own. A workspace takes the account id too; without it there is no name, since two
 * workspaces under one address could not be told apart. The engine and an application reach the
 * same name from what each is told of the sign-in.
 */
export function subscriptionAccountScope(
	email: string,
	planType: string,
	accountId?: string,
): string | undefined {
	const personal = PERSONAL_PLANS.has(planType.toLowerCase())
	if (!personal && !accountId) return undefined
	const kind = personal ? 'personal' : `workspace\n${accountId}`
	return createHash('sha256')
		.update(`chatgpt\n${email.trim().toLowerCase()}\n${kind}`)
		.digest('hex')
		.slice(0, 32)
}
