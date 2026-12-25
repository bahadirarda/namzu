/**
 * Which saved settings a conversation is built from, so that an open one takes a change at its next
 * message instead of only a new one.
 */

import { permissionLayersOf } from '../permissions/rules.js'
import type { NamzuCliConfig } from './schema.js'
import { type AppliesWhen, SETTING_DESCRIPTORS, appliesWhenFor } from './settings-descriptors.js'

/** A row may say its own apply time, which wins over the one traced from its path. */
const DECLARED = new Map(SETTING_DESCRIPTORS.map((entry) => [entry.path, entry.appliesWhen]))

/** Read at the call that needs them, not when the conversation is built. */
const READ_LIVE = new Set(['teams.enabled', 'coordinator.enabled', 'promptSuggestions'])

/** Whether a host that rebuilds an open conversation between messages picks this setting up. */
export function rebuildsAtNextMessage(path: string): boolean {
	return (
		(DECLARED.get(path) ?? appliesWhenFor(path)) === 'next-conversation' ||
		path === 'routing' ||
		path === 'progressNudge' ||
		path.startsWith('progressNudge.')
	)
}

/** A settings row as the Desktop host should describe it: that host rebuilds an open conversation. */
export function asTheDesktopReads<T extends { readonly path: string; appliesWhen: AppliesWhen }>(
	row: T,
): T {
	return rebuildsAtNextMessage(row.path) || READ_LIVE.has(row.path)
		? { ...row, appliesWhen: 'next-turn' }
		: row
}

/** Equal for two configurations that would build the same conversation, whatever order they list keys in. */
export function conversationStamp(config: NamzuCliConfig): string {
	const built: [string, unknown][] = []
	for (const [key, value] of Object.entries(config)) {
		const whole = rebuildsAtNextMessage(key)
		if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
			for (const [name, part] of Object.entries(value))
				if (whole || rebuildsAtNextMessage(`${key}.${name}`)) built.push([`${key}.${name}`, part])
		} else if (whole) built.push([key, value])
	}
	built.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
	// The folder boundary is kept apart from the permission rules, and builds a conversation too.
	const outsideRoot = config.permissionSettings?.outsideRoot ?? null
	return JSON.stringify([built, permissionLayersOf(config), outsideRoot], (_key, value: unknown) =>
		value !== null && typeof value === 'object' && !Array.isArray(value)
			? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
			: value,
	)
}
