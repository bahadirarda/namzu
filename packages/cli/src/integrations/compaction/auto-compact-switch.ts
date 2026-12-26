import { resolveAutoCompactWindowSetting } from '@namzu/sdk'

/**
 * The automatic-compaction switch for the running conversation.
 *
 * `/autocompact` changes how the context-size trigger behaves for the rest of
 * this process without writing the config file; the saved settings
 * (`compaction.autoCompact`, `compaction.autoCompactPercent`,
 * `compaction.autoCompactWindowTokens`) say how a conversation starts. The
 * override is one process-wide value for the reason `setPromptCacheTtl` is:
 * the kernel configuration is built in several places and none has the
 * conversation's state in hand. A terminal runs one conversation per process.
 */
export interface AutoCompactOverride {
	/** `false` stops the size-triggered pass; `true` restores it. */
	readonly autoCompact?: boolean
	/** The summary window in tokens; `null` clears a window the settings chose. */
	readonly autoCompactWindowTokens?: number | null
}

let override: AutoCompactOverride = {}

export function setAutoCompactOverride(next: AutoCompactOverride): void {
	override = next
}

export function autoCompactOverride(): AutoCompactOverride {
	return override
}

/** A percent of the window, 1 to 100, as people write it (`70`, `70%`); anything else is `undefined`. */
export function parseAutoCompactPercent(raw: string | number): number | undefined {
	const text = String(raw).trim().replace(/%$/, '')
	if (!/^\d+(\.\d+)?$/.test(text)) return undefined
	const value = Number(text)
	return value >= 1 && value <= 100 ? value : undefined
}

export interface AutoCompactState {
	readonly autoCompact: boolean
	readonly windowTokens?: number
	readonly percent?: number
	/** Nothing has said the model's window yet, so where summarising starts cannot be named. */
	readonly windowUnknown?: boolean
}

function describe(state: AutoCompactState): string {
	if (!state.autoCompact) {
		return 'Automatic compaction is off. The conversation is only shortened by /compact, or when the provider refuses a prompt that is too large.'
	}
	const parts: string[] = []
	if (state.windowTokens !== undefined)
		parts.push(`at ${state.windowTokens.toLocaleString('en-US')} tokens`)
	if (state.percent !== undefined) parts.push(`at ${state.percent}% of the window`)
	if (parts.length === 0 && !state.windowUnknown) parts.push("at the model's own limit")
	return `Automatic compaction is on${parts.map((part) => `, ${part}`).join('')}.`
}

/**
 * Run `/autocompact <args>`: `on`, `off`, `auto` (the saved settings' window),
 * or a size such as `200k`. Returns the line to show. `state` is what the
 * saved settings say, so `auto` and the report can name it. `sizeInForce`
 * answers the size the running conversation summarises at, the override above
 * included, where the caller knows more than the settings: a size picked for
 * the model, one the environment fixes, or the default for the model's window.
 * `'unknown'` says the window is not known, so no size can be named.
 */
export function runAutoCompactCommand(
	args: readonly string[],
	saved: AutoCompactState,
	sizeInForce?: () => number | 'unknown' | undefined,
): string {
	const effective = (): AutoCompactState => {
		const now = autoCompactOverride()
		const window = sizeInForce
			? sizeInForce()
			: now.autoCompactWindowTokens === null
				? undefined
				: (now.autoCompactWindowTokens ?? saved.windowTokens)
		return {
			autoCompact: now.autoCompact ?? saved.autoCompact,
			...(window === 'unknown'
				? { windowUnknown: true }
				: window !== undefined
					? { windowTokens: window }
					: {}),
			...(saved.percent !== undefined ? { percent: saved.percent } : {}),
		}
	}
	const word = (args[0] ?? '').trim().toLowerCase()
	if (word === '') return describe(effective())
	if (args.length > 1)
		return 'Usage: /autocompact [on|off|auto|<tokens>], such as /autocompact 200k.'
	if (word === 'off') {
		setAutoCompactOverride({ ...autoCompactOverride(), autoCompact: false })
		return `${describe(effective())} Affects this conversation only.`
	}
	if (word === 'on') {
		setAutoCompactOverride({ ...autoCompactOverride(), autoCompact: true })
		return `${describe(effective())} Affects this conversation only.`
	}
	if (word === 'auto') {
		setAutoCompactOverride({})
		return `Back to the saved settings. ${describe(effective())}`
	}
	const size = resolveAutoCompactWindowSetting(word, '/autocompact')
	if (size.tokens === undefined) {
		return 'Usage: /autocompact [on|off|auto|<tokens>], such as /autocompact 200k (sizes from 100k to 1m).'
	}
	setAutoCompactOverride({ autoCompact: true, autoCompactWindowTokens: size.tokens })
	return `${size.warning ? `${size.warning} ` : ''}${describe(effective())} Affects this conversation only.`
}
