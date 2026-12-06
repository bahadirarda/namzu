import { type ResolvedBrand, brandAgentName, brandName, resolveBrand } from '@namzu/sdk/brand'
import { namzuHomePath } from '../state/home.js'

/**
 * The brand in force for this process: resolved once per home folder, because a pack added or removed
 * takes effect at the next start. A process that cannot read it has no brand.
 */
const cache = new Map<string, ResolvedBrand | null>()

export function activeBrand(env: NodeJS.ProcessEnv = process.env): ResolvedBrand | null {
	let home: string
	try {
		home = namzuHomePath()
	} catch {
		return null
	}
	const key = `${home}\u0000${env.NAMZU_BRAND ?? ''}\u0000${env.NAMZU_BRAND_POLICY_DIR ?? ''}`
	const hit = cache.get(key)
	if (hit !== undefined) return hit
	let brand: ResolvedBrand | null = null
	try {
		brand = resolveBrand({ home, env }).brand
	} catch {
		brand = null
	}
	cache.set(key, brand)
	return brand
}

/** What the agent calls itself: the brand's agent name, or Namzu. */
export const activeAgentName = (env?: NodeJS.ProcessEnv): string => brandAgentName(activeBrand(env))

/** The product name for the host line ("<name> Desktop"). */
export const activeProductName = (env?: NodeJS.ProcessEnv): string => brandName(activeBrand(env))

/** Forget what was resolved (a test that changes the home folder). */
export function forgetActiveBrand(): void {
	cache.clear()
}
