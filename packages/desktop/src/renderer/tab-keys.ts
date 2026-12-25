import {
	type CommandId,
	type CommandKey,
	type CommandShortcuts,
	commandPressed,
} from '../shared/commands.js'

export type TabChord =
	| { kind: 'close' }
	| { kind: 'reopen' }
	| { kind: 'next' }
	| { kind: 'previous' }
	/** One-based tab number; the ninth chord always means the last tab. */
	| { kind: 'select'; number: number }
	| { kind: 'move'; delta: -1 | 1 }
	| { kind: 'split-right' }
	/** The next or previous row of the sidebar, whether or not tabs show. */
	| { kind: 'conversation'; delta: -1 | 1 }

export type TabKeyEvent = CommandKey & { key: string; code: string }

const TAB_COMMANDS: readonly (readonly [CommandId, TabChord])[] = [
	['close-tab', { kind: 'close' }],
	['reopen-closed-tab', { kind: 'reopen' }],
	['next-tab', { kind: 'next' }],
	['previous-tab', { kind: 'previous' }],
	['move-tab-left', { kind: 'move', delta: -1 }],
	['move-tab-right', { kind: 'move', delta: 1 }],
	['terminal-right', { kind: 'split-right' }],
	['next-conversation', { kind: 'conversation', delta: 1 }],
	['previous-conversation', { kind: 'conversation', delta: -1 }],
	...([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map(
		(number) => [`select-tab-${number}`, { kind: 'select', number }] as const,
	),
]

export function tabChord(
	event: TabKeyEvent,
	options: { mac: boolean; overrides?: CommandShortcuts },
): TabChord | undefined {
	return TAB_COMMANDS.find(([id]) => commandPressed(id, event, options.mac, options.overrides))?.[1]
}

/** The tab number a chord of `select` picks among `count` tabs; the ninth is the last. */
export function selectedTabIndex(number: number, count: number): number | undefined {
	if (count === 0) return undefined
	const index = number >= 9 ? count - 1 : number - 1
	return index < count ? index : undefined
}

/** `delta` places along the strip, or `undefined` when the tab is already at that end. */
export function movedTabIndex(index: number, delta: -1 | 1, count: number): number | undefined {
	const next = index + delta
	return next >= 0 && next < count ? next : undefined
}

/**
 * The tab a next or previous step lands on, from the one at `at`. With none in front (-1), next is
 * the first and previous the last.
 */
export function steppedTab(ids: readonly string[], at: number, step: 1 | -1): string | undefined {
	const from = at < 0 && step < 0 ? 0 : at
	return ids[(from + step + ids.length) % ids.length]
}
