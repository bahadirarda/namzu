import { createHash } from 'node:crypto'

/** Plans one person holds for themselves; any other plan is a workspace's. */
const PERSONAL_PLANS = new Set(['free', 'go', 'plus', 'pro', 'prolite', 'promax'])

/**
 * Names a ChatGPT sign-in without holding its address, so that what was kept under one account is
 * not handed to another. A person's own plan and a workspace under the same address are two names.
 * The engine and an application reach the same name from what each is told of the sign-in.
 */
export function chatGptAccountScope(email: string, planType: string): string {
	const kind = PERSONAL_PLANS.has(planType.toLowerCase()) ? 'personal' : 'workspace'
	return createHash('sha256')
		.update(`chatgpt\n${email.trim().toLowerCase()}\n${kind}`)
		.digest('hex')
		.slice(0, 32)
}
