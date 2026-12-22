/**
 * Put a driver package into the SDK's `ProviderRegistry`, once per process.
 *
 * This is the only place the wired driver packages are imported, so it decides
 * what a `namzu` invocation actually pulls in and when. The imports are dynamic
 * for that reason: a turn on one provider does not load the other drivers, and a
 * command that never touches a model loads none.
 *
 * ## Why it lives here rather than in the session module
 *
 * It used to be module-private inside the interactive session, which made
 * reading what a provider DECLARES a privilege of having started a session.
 * Registration is a precondition of that read — the SDK cannot report the
 * capabilities of a package nobody imported — so `namzu doctor`, whose whole
 * job is to answer questions about the setup before a session exists, could not
 * ask. The alternative was for the diagnostic to import the session module and
 * with it the query runtime, the subagent runtime, MCP, memory and skills, for
 * one map lookup.
 *
 * So it sits beside `PROVIDER_REGISTRY`, which is the data it switches over,
 * and both the session and the doctor reach it without either importing the
 * other.
 *
 * ## One set, and that is load-bearing
 *
 * `registered` makes registration idempotent. It must exist exactly once: two
 * copies would each believe a provider was unregistered and register it twice,
 * and the SDK's registry rejects that with a duplicate-provider error. That is
 * the whole reason this is a module rather than a function anyone may copy —
 * the state is the API as much as the function is.
 */

import { ProviderRegistry } from '@namzu/sdk'
import type { ResolvedProviderCapabilities } from '@namzu/sdk'
import { resolveProviderCapabilities } from '@namzu/sdk'

import type { MemberCapabilities } from './chain-capabilities.js'
import type { ProviderChoice } from './preferences.js'
import { PROVIDER_REGISTRY, type ProviderId, unsupportedProviderMessage } from './registry.js'

const registered = new Set<ProviderId>()
// The shared `http` driver, kept apart from `registered` so that asking for the id `http` itself
// is still refused after a custom endpoint or the Microsoft 365 row registered the driver.
let httpDriverRegistered = false

/**
 * Each driver this build ships: import its package and hand back what registers it.
 */
const DRIVERS: Partial<Record<ProviderId, () => Promise<() => void>>> = {
	anthropic: async () => (await import('@namzu/anthropic')).registerAnthropic,
	google: async () => (await import('@namzu/google')).registerGoogle,
	openai: async () => (await import('@namzu/openai')).registerOpenAI,
	codex: async () => (await import('@namzu/openai')).registerCodex,
	deepseek: async () => (await import('@namzu/deepseek')).registerDeepSeek,
	openrouter: async () => (await import('@namzu/openrouter')).registerOpenRouter,
	zen: async () => (await import('@namzu/zen')).registerZen,
	'zen-go': async () => (await import('@namzu/zen')).registerZenGo,
	ollama: async () => (await import('@namzu/ollama')).registerOllama,
}

/** Whether `id` speaks through the shared `http` driver. */
function usesHttpDriver(id: ProviderId): boolean {
	return id.startsWith('custom:') || id === 'm365copilot'
}

/**
 * Load the code a turn on `id` needs, without registering anything, so that the session build
 * finds it loaded. A provider with no driver in this build loads nothing.
 */
export async function preloadDriver(id: ProviderId): Promise<void> {
	if (!usesHttpDriver(id)) {
		await DRIVERS[id]?.()
		return
	}
	await import('@namzu/http')
	// Its chat service is reached over a socket, whose library the first turn would load.
	if (id === 'm365copilot') await import('undici')
}

/**
 * Import and register the driver for `id`, unless it is already registered.
 *
 * Throws for a provider this build ships no driver for — the drivers above are
 * exactly the entries flagged `constructible` in `PROVIDER_REGISTRY`, and
 * `register.test.ts` holds the two in agreement.
 *
 * **This is the last line of defence, not the first.** By the time a session
 * reaches it the operator has already chosen, and a refusal here lands them on
 * a screen with a disabled composer where the advice "pick another" cannot be
 * followed. The refusals that matter are earlier: `describeInvalidChain`
 * refuses a saved primary at READ time, which routes to the picker with the
 * reason, and the picker declines to offer the row at all.
 */
export async function ensureRegistered(id: ProviderId): Promise<void> {
	if (usesHttpDriver(id)) {
		if (!httpDriverRegistered) {
			const mod = await import('@namzu/http')
			if (!httpDriverRegistered) {
				mod.registerHttp()
				httpDriverRegistered = true
			}
		}
		return
	}
	if (registered.has(id)) return
	const load = DRIVERS[id]
	if (!load) throw new Error(unsupportedProviderMessage(id))
	const register = await load()
	register()
	registered.add(id)
}

/**
 * Has this provider's driver been registered in THIS process?
 *
 * Read by the chain builder to skip a member whose registration failed, so the
 * failure is reported once — as an unresolved capability — rather than twice in
 * different words.
 */
export function isRegistered(id: ProviderId): boolean {
	return usesHttpDriver(id) ? httpDriverRegistered : registered.has(id)
}

/**
 * What each member of the chain DECLARES it can do.
 *
 * Type-level, via the registry, so nothing is constructed and no credential is
 * needed — which is the whole point: the member most worth checking is the
 * fallback nobody has set up yet, and a check that demanded a key would be
 * unusable in exactly that case.
 *
 * A member that cannot be registered is reported as unresolved rather than
 * assumed to agree. Registration is also why this cannot be a pure function: a
 * provider package is only imported when something needs it.
 */
export async function resolveChainCapabilities(
	members: readonly ProviderChoice[],
): Promise<readonly MemberCapabilities[]> {
	const out: MemberCapabilities[] = []
	for (const member of members) {
		if (!(member.id in PROVIDER_REGISTRY)) {
			out.push({
				kind: 'unresolved',
				reason: `"${member.id}" is not a provider namzu knows`,
			})
			continue
		}
		try {
			await ensureRegistered(member.id)
			out.push({
				kind: 'known',
				capabilities: resolveProviderCapabilities({
					capabilities: ProviderRegistry.getCapabilities(
						member.id.startsWith('custom:') || member.id === 'm365copilot' ? 'http' : member.id,
					),
				} as { capabilities: ResolvedProviderCapabilities | undefined }),
			})
		} catch (err) {
			out.push({
				kind: 'unresolved',
				reason: err instanceof Error ? err.message : String(err),
			})
		}
	}
	return out
}
