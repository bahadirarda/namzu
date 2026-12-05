import type { ProviderView } from './protocol.js'

/**
 * The provider list the engine last answered with, kept so the next start can show the same rows at
 * once, marked as being checked. It never decides whether a provider can be used: the live answer
 * does, and a send waits for it.
 */
export interface ProviderSnapshot {
	v: 1
	savedAt: number
	view: ProviderView
}

const VIA = new Set(['sign-in', 'key', 'local', 'free'])

/** The snapshot a value holds, rebuilt field by field; undefined when it is not one. */
export function readProviderSnapshot(value: unknown): ProviderSnapshot | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	if (raw.v !== 1 || typeof raw.savedAt !== 'number' || !Number.isFinite(raw.savedAt))
		return undefined
	const view = raw.view as Record<string, unknown> | undefined
	if (!view || typeof view !== 'object' || !Array.isArray(view.available)) return undefined
	const available: ProviderView['available'] = []
	for (const item of (view.available as unknown[]).slice(0, 60)) {
		if (!item || typeof item !== 'object') return undefined
		const row = item as Record<string, unknown>
		if (
			typeof row.id !== 'string' ||
			typeof row.label !== 'string' ||
			typeof row.defaultModel !== 'string' ||
			row.id.length > 200 ||
			row.label.length > 200 ||
			row.defaultModel.length > 400
		)
			return undefined
		available.push({
			id: row.id,
			label: row.label,
			defaultModel: row.defaultModel,
			...(typeof row.identity === 'string' && row.identity.length <= 400
				? { identity: row.identity }
				: {}),
			...(row.anonymous === true ? { anonymous: true as const } : {}),
			...(typeof row.via === 'string' && VIA.has(row.via)
				? { via: row.via as 'sign-in' | 'key' | 'local' | 'free' }
				: {}),
		})
	}
	const picked = view.selected as Record<string, unknown> | null | undefined
	let selected: ProviderView['selected'] = null
	if (
		picked &&
		typeof picked === 'object' &&
		typeof picked.id === 'string' &&
		picked.id.length <= 400
	)
		selected = {
			id: picked.id,
			...(typeof picked.model === 'string' && picked.model.length <= 400
				? { model: picked.model }
				: {}),
			...(picked.automatic === true ? { automatic: true as const } : {}),
		}
	return { v: 1, savedAt: raw.savedAt, view: { available, selected } }
}
