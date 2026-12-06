import { statSync } from 'node:fs'
import { join } from 'node:path'
import { type ResolvedBrand, brandAgentName, brandName, resolveBrand } from '@namzu/sdk/brand'
import { namzuHomePath } from '../state/home.js'

/**
 * The brand in force for this process: resolved again only when the brand folder changed (a pack added,
 * replaced or removed), so a long-running engine follows its person's change at the next turn without
 * reading the pack on every prompt. A process that cannot read it has no brand.
 */
const stamp = (path: string): string => {
	try {
		return String(statSync(path).mtimeMs)
	} catch {
		return '-'
	}
}

const cache = new Map<string, ResolvedBrand | null>()

export function activeBrand(env: NodeJS.ProcessEnv = process.env): ResolvedBrand | null {
	let home: string
	try {
		home = namzuHomePath()
	} catch {
		return null
	}
	const folder = join(home, 'brand')
	const key = [home, env.NAMZU_BRAND ?? '', env.NAMZU_BRAND_POLICY_DIR ?? '', stamp(folder), stamp(join(folder, 'pack'))].join('\u0000')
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
