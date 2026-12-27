/**
 * A setting changed in the running terminal takes hold where the runtime allows it: the context the
 * app reads takes the new value of that one setting from the files, and nothing else moves (a launch
 * flag keeps its say over everything it set).
 */

import type { TuiContext } from './types.js'

/** The settings that are saved for the next start but take hold in this one as well. */
const AT_ONCE: ReadonlySet<string> = new Set([
	'composerTriggers.enabled',
	'promptSuggestions',
	'tui.continueAtUsageLimit',
	'tui.copyFullResponse',
	'tui.editorMode',
	'tui.leftArrowOpensAgents',
	'tui.notificationMethod',
	'tui.notifications',
	'tui.notifyWhen',
	'tui.recap',
	'tui.reducedMotion',
	'tui.resumeFolder',
	'tui.rightClickPaste',
	'tui.emojiCompletion',
	'tui.showTurnDuration',
	'tui.spinnerTips',
	'tui.terminalProgressBar',
])

export function appliesAtOnce(key: string): boolean {
	return AT_ONCE.has(key)
}

/** The context field a setting's value is read from. */
function fieldOf(key: string): string {
	if (key === 'effort') return 'savedEffort'
	return key.startsWith('permissions.') ? 'permissionSettings' : (key.split('.')[0] as string)
}

function copy(
	to: Record<string, unknown>,
	from: Readonly<Record<string, unknown>>,
	field: string,
): void {
	if (from[field] === undefined) delete to[field]
	else to[field] = from[field]
}

/** `current` with `key` as `fresh` (the context read from the files again) holds it. */
export function liveContext(current: TuiContext, fresh: TuiContext, key: string): TuiContext {
	const next = { ...current } as Record<string, unknown>
	const field = fieldOf(key)
	if (field === 'tui') {
		const name = key.slice('tui.'.length)
		const tui = { ...current.tui } as Record<string, unknown>
		copy(tui, (fresh.tui ?? {}) as Record<string, unknown>, name)
		next.tui = tui
		return next as unknown as TuiContext
	}
	copy(next, fresh as unknown as Record<string, unknown>, field)
	// A new conversation is built from the session options, so they hold it too.
	if (current.sessionOptions || fresh.sessionOptions) {
		const options = { ...current.sessionOptions } as Record<string, unknown>
		copy(options, (fresh.sessionOptions ?? {}) as Record<string, unknown>, field)
		next.sessionOptions = options
	}
	return next as unknown as TuiContext
}
