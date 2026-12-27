/**
 * What `/statusline` and `/title` let a person tick: facts this terminal
 * already has, drawn as a line above the footer and as the terminal's title
 * without writing a script. The list is pure; the screen supplies the values.
 */

import stringWidth from 'string-width'

export const FOOTER_ITEM_IDS = [
	'model',
	'reasoning',
	'folder',
	'branch',
	'pull-request',
	'context-left',
	'five-hour-limit',
	'weekly-limit',
	'tokens',
	'cost',
	'name',
	'activity',
] as const

export type FooterItemId = (typeof FOOTER_ITEM_IDS)[number]

export type FooterSurface = 'status' | 'title'

export const isFooterItemId = (value: unknown): value is FooterItemId =>
	(FOOTER_ITEM_IDS as readonly unknown[]).includes(value)

const DESCRIPTIONS: Readonly<Record<FooterItemId, string>> = {
	model: 'The model in use',
	reasoning: 'The reasoning level',
	folder: 'The working folder',
	branch: 'Git branch (left out outside a repository)',
	'pull-request': 'Open pull request of the branch (left out when there is none)',
	'context-left': 'How much of the context window is free (left out until known)',
	'five-hour-limit': 'What is left of the 5-hour usage limit (left out when unknown)',
	'weekly-limit': 'What is left of the weekly usage limit (left out when unknown)',
	tokens: 'Tokens used in this conversation (left out while none)',
	cost: 'Estimated cost of this conversation (left out when unknown)',
	name: 'The conversation’s name (left out until it has one)',
	activity: 'Whether Namzu is ready, thinking, working or waiting for you',
}

export function footerItemDescription(id: FooterItemId, surface: FooterSurface): string {
	if (id === 'activity' && surface === 'title') return 'A mark that moves while Namzu works'
	return DESCRIPTIONS[id]
}

/** What has to be read for these items to say anything: the repository, the record, the account. */
export function footerReads(items: readonly FooterItemId[]) {
	return {
		branch: items.includes('branch'),
		spend: items.includes('tokens') || items.includes('cost'),
		limits: items.includes('five-hour-limit') || items.includes('weekly-limit'),
	}
}

/** A title has no pull request item. */
export function footerItemsOf(surface: FooterSurface): readonly FooterItemId[] {
	return surface === 'status'
		? FOOTER_ITEM_IDS
		: FOOTER_ITEM_IDS.filter((id) => id !== 'pull-request')
}

/** What the preview shows for an item that has no value right now. */
const SAMPLES: Readonly<Record<FooterItemId, string>> = {
	model: 'model-name',
	reasoning: 'medium',
	folder: '~/project',
	branch: 'feature/login',
	'pull-request': 'PR #12',
	'context-left': '100% context left',
	'five-hour-limit': '5h 100% left',
	'weekly-limit': 'weekly 100% left',
	tokens: '0 used',
	cost: '$0.00',
	name: 'conversation name',
	activity: 'Ready',
}

export interface FooterFacts {
	readonly model?: string | null | undefined
	readonly reasoning?: string | undefined
	/** Already shortened for the screen. */
	readonly folder?: string | undefined
	readonly branch?: string | null | undefined
	readonly pullRequest?: number | undefined
	/** Percentages, 0 to 100. */
	readonly contextLeft?: number | undefined
	readonly fiveHourUsed?: number | undefined
	readonly weeklyUsed?: number | undefined
	readonly tokens?: string | undefined
	readonly costUsd?: number | undefined
	readonly name?: string | undefined
	readonly activity?: 'Ready' | 'Thinking' | 'Working' | 'Waiting for you' | undefined
}

/** The text of one item, or undefined when there is nothing to say. */
export function footerItemText(id: FooterItemId, facts: FooterFacts): string | undefined {
	const left = (used: number | undefined): number | undefined =>
		used === undefined ? undefined : Math.max(0, Math.min(100, 100 - Math.round(used)))
	switch (id) {
		case 'model':
			return facts.model || undefined
		case 'reasoning':
			return facts.reasoning || undefined
		case 'folder':
			return facts.folder || undefined
		case 'branch':
			return facts.branch || undefined
		case 'pull-request':
			return facts.pullRequest === undefined ? undefined : `PR #${facts.pullRequest}`
		case 'context-left':
			return facts.contextLeft === undefined
				? undefined
				: `${Math.round(facts.contextLeft)}% context left`
		case 'five-hour-limit': {
			const value = left(facts.fiveHourUsed)
			return value === undefined ? undefined : `5h ${value}% left`
		}
		case 'weekly-limit': {
			const value = left(facts.weeklyUsed)
			return value === undefined ? undefined : `weekly ${value}% left`
		}
		case 'tokens':
			return facts.tokens ? `${facts.tokens} used` : undefined
		case 'cost':
			return facts.costUsd === undefined ? undefined : `$${facts.costUsd.toFixed(2)}`
		case 'name':
			return facts.name || undefined
		case 'activity':
			return facts.activity
	}
}

const STATUS_SEPARATOR = ' · '

/** Texts on one line of the status line. Those that do not fit are left out whole, from the end. */
export function joinFitting(texts: readonly string[], columns: number): string {
	let line = ''
	for (const each of texts) {
		const text = each.replace(/\s+/g, ' ')
		const next = line ? `${line}${STATUS_SEPARATOR}${text}` : text
		if (stringWidth(next) > columns) break
		line = next
	}
	return line
}

/** The chosen items on one line, those that have something to say. */
export function footerLine(
	chosen: readonly FooterItemId[],
	facts: FooterFacts,
	columns: number,
): string | undefined {
	const texts = chosen.flatMap((id) => footerItemText(id, facts) || [])
	return joinFitting(texts, columns) || undefined
}

// ---- the list ----------------------------------------------------------------

export interface FooterSetupState {
	readonly surface: FooterSurface
	readonly entries: readonly { readonly id: FooterItemId; readonly on: boolean }[]
	readonly query: string
	/** Which of the rows that match the search is chosen. */
	readonly selected: number
}

/** The saved items first, ticked and in their order; the rest after them. */
export function openFooterSetup(
	surface: FooterSurface,
	saved: readonly string[] | undefined,
): FooterSetupState {
	const offered = footerItemsOf(surface)
	const on = [...new Set(saved ?? [])].filter(
		(id): id is FooterItemId => isFooterItemId(id) && offered.includes(id),
	)
	return {
		surface,
		query: '',
		selected: 0,
		entries: [
			...on.map((id) => ({ id, on: true })),
			...offered.filter((id) => !on.includes(id)).map((id) => ({ id, on: false })),
		],
	}
}

export function visibleFooterEntries(state: FooterSetupState): FooterSetupState['entries'] {
	const query = state.query.trim().toLowerCase()
	if (!query) return state.entries
	return state.entries.filter(
		(entry) =>
			entry.id.includes(query) ||
			footerItemDescription(entry.id, state.surface).toLowerCase().includes(query),
	)
}

export const chosenFooterItems = (state: FooterSetupState): FooterItemId[] =>
	state.entries.filter((entry) => entry.on).map((entry) => entry.id)

/** The line the preview shows: sample words stand in for what has no value yet. */
export function footerPreviewParts(
	state: FooterSetupState,
	facts: FooterFacts,
): { readonly id: FooterItemId; readonly text: string }[] {
	return chosenFooterItems(state).map((id) => ({
		id,
		text: footerItemText(id, facts) ?? SAMPLES[id],
	}))
}

export interface FooterSetupKey {
	readonly upArrow?: boolean
	readonly downArrow?: boolean
	readonly leftArrow?: boolean
	readonly rightArrow?: boolean
	readonly return?: boolean
	readonly escape?: boolean
	readonly backspace?: boolean
	readonly delete?: boolean
	readonly ctrl?: boolean
	readonly meta?: boolean
	readonly tab?: boolean
}

export type FooterSetupStep =
	| { readonly kind: 'show'; readonly state: FooterSetupState }
	| { readonly kind: 'save'; readonly items: readonly FooterItemId[] }
	| { readonly kind: 'close' }

export function footerSetupKey(
	state: FooterSetupState,
	input: string,
	key: FooterSetupKey,
): FooterSetupStep {
	const rows = visibleFooterEntries(state)
	const show = (next: Partial<FooterSetupState>): FooterSetupStep => ({
		kind: 'show',
		state: { ...state, ...next },
	})
	if (key.escape || (key.ctrl && input === 'c')) return { kind: 'close' }
	if (key.return) return { kind: 'save', items: chosenFooterItems(state) }
	const move = (by: number) =>
		show({ selected: rows.length ? (state.selected + by + rows.length) % rows.length : 0 })
	if (key.upArrow || (key.ctrl && input === 'p')) return move(-1)
	if (key.downArrow || (key.ctrl && input === 'n')) return move(1)
	const current = rows[state.selected]
	if (key.leftArrow || key.rightArrow) {
		// The order is changed on the whole list only: a search hides what a row would pass.
		const to = state.selected + (key.leftArrow ? -1 : 1)
		if (state.query || !current || to < 0 || to >= state.entries.length) return show({})
		const entries = [...state.entries]
		entries.splice(state.selected, 1)
		entries.splice(to, 0, current)
		return show({ entries, selected: to })
	}
	if (input === ' ') {
		if (!current) return show({})
		return show({
			entries: state.entries.map((entry) =>
				entry.id === current.id ? { ...entry, on: !entry.on } : entry,
			),
		})
	}
	if (key.backspace || key.delete) return show({ query: state.query.slice(0, -1), selected: 0 })
	if (input && !key.ctrl && !key.meta && !key.tab && !/\p{Cc}/u.test(input))
		return show({ query: state.query + input, selected: 0 })
	return show({})
}

// ---- the setup by words ------------------------------------------------------

/** What `/statusline <words>` sends: the model writes the script and the setting. */
export function statusLineSetupPrompt(request: string): string {
	return [
		'Set up my status line in this terminal app: a line above the footer, drawn by a command of mine.',
		'',
		`What I want: ${request}`,
		'',
		'How it works here:',
		'- The setting is `statusLine` in my own config file, `config.yaml` in the Namzu home (`$NAMZU_HOME`, else `~/.namzu`): `statusLine: { type: command, command: "<command>", padding: 0 }`. Keep every other key and comment in that file.',
		'- Put a short command in the setting itself, or write a script in the Namzu home (for example `statusline.sh`), make it executable and name it there.',
		'- The command gets one JSON object on stdin and runs in the working folder. Each line it prints is shown; a failure or no output shows nothing.',
		'- Fields: session_id, cwd, transcript_path, permission_mode, model.display_name, workspace.current_dir, workspace.project_dir, workspace.git_worktree, workspace.repo, version, effort.level, vim.mode, agent.name, cost.total_cost_usd, cost.total_duration_ms, context_window.used_percentage, context_window.remaining_percentage, rate_limits.five_hour.used_percentage, rate_limits.seven_day.used_percentage, pr.number, pr.url. Only session_id, cwd, model, workspace and version are always there.',
		'- If I ask for my shell prompt, read PS1 or PROMPT from my shell start-up files and reproduce it, without the closing `$` or `>`.',
		'- git commands in the script take --no-optional-locks.',
		'',
		'Run the command once on sample JSON before you point the setting at it. Then say what you changed, and that I can ask you to change the line again. It appears once your reply ends.',
	].join('\n')
}
