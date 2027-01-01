/**
 * The keys of the `/hooks` list: Space or Enter turns the chosen hook off or on,
 * `t` opens the review of a folder's new or changed one, where it is approved. A folder's entry
 * is answered in the approvals record that `namzu hooks` writes; a hook of the person's own or a
 * plugin's goes in the record of turned-off hooks.
 */

import { describeHookRuns } from '../config/hook-runs.js'
import { hookOffKey, readHooksOff, setHookOff } from '../config/hooks-off.js'
import type { HookRow, HooksReport } from '../config/hooks-report.js'
import type { HookEntry } from '../config/schema.js'
import type { PluginHookEntryView } from '../integrations/plugins/runtime.js'
import type { JudgedProjectEntry } from '../integrations/trust/project-entries.js'
import { consentPress } from './consent-timing.js'

export interface HooksListState {
	readonly rows: readonly HookRow[]
	readonly selected: number
	/** What `/hooks` says that is not about one entry. */
	readonly notes: readonly string[]
	/** The hook entries of the plugins this session loaded. */
	readonly live: readonly PluginHookEntryView[]
	/** The folder's entries that wait for a yes, with all of what each runs. */
	readonly waiting?: readonly JudgedProjectEntry[]
}

export interface HooksHost {
	readonly say: (text: string) => void
	/** Show the list, or close it. */
	readonly show: (state: HooksListState | null) => void
	readonly read: () => Promise<HooksReport>
	/** Record the person's answer for one of the folder's entries. */
	readonly answer: (
		answer: 'run' | 'off',
		entry: { readonly key: string; readonly fingerprint: string },
	) => void
	/** Have the open session pass over a folder's entry, or run it from now on. */
	readonly apply: (key: string, off: boolean) => void
	/** The folder's entries as they are judged now. */
	readonly waiting?: () => readonly JudgedProjectEntry[]
}

/** `[x]` on, `[ ]` off, `[!]` waiting for the person's approval. */
export function hookMark(row: HookRow): '[x]' | '[ ]' | '[!]' {
	if (row.approval?.state === 'waiting' && row.why?.code === 'needs-approval') return '[!]'
	return row.state === 'runs' || row.state === 'attaches-when-used' ? '[x]' : '[ ]'
}

/** Why Space does nothing on this row; undefined when it turns it off or on. */
export function hookFixed(row: HookRow): string | undefined {
	if (row.origin.scope === 'managed' || row.alwaysOn) return 'Managed (always on)'
	const on = row.state === 'runs' || row.state === 'attaches-when-used'
	const offByThem = row.why?.code === 'turned-off'
	if (on || offByThem) {
		if (row.approval || row.offKey) return undefined
		return row.origin.kind === 'agent' ? 'Set by its agent file' : 'Set by its skill'
	}
	return row.why?.text ?? 'It does not run now.'
}

/**
 * The report's rows, with the entries of the plugins the session loaded that the
 * report does not find itself: one given with `--plugin-dir`, or installed.
 */
export function listedHookRows(
	report: HooksReport,
	live: readonly PluginHookEntryView[],
	off: ReadonlySet<string>,
): readonly HookRow[] {
	const rows = [...report.hooks]
	const added = new Set<string>()
	for (const view of live) {
		const offKey = hookOffKey(view.offOwner ?? `plugin:${view.plugin}`, view.event, view.entry)
		const at = rows.findIndex((row) => row.offKey === offKey)
		const row = rows[at]
		if (row) {
			// Turned on for this conversation alone: the session says it runs, the files do not.
			if (row.why?.code === 'plugin-disabled' || row.why?.code === 'plugins-disabled') {
				const { why: _why, ...rest } = row
				rows[at] = off.has(offKey)
					? {
							...rest,
							state: 'off',
							why: { code: 'turned-off', text: 'You turned it off.' },
						}
					: { ...rest, state: 'runs' }
			}
			continue
		}
		if (added.has(offKey)) continue
		added.add(offKey)
		rows.push(liveRow(view, offKey, off.has(offKey)))
	}
	return rows
}

function liveRow(view: PluginHookEntryView, offKey: string, turnedOff: boolean): HookRow {
	const entry: HookEntry = view.entry
	const type = entry.type ?? 'command'
	const runs = describeHookRuns(entry)
	return {
		id: offKey,
		event: view.event as HookRow['event'],
		origin: { kind: 'plugin', label: `plugin ${view.plugin}`, name: view.plugin },
		type,
		runs: runs.replace(/\s+/g, ' '),
		...(entry.matcher ? { matcher: entry.matcher } : {}),
		...(entry.timeoutMs !== undefined ? { timeoutMs: entry.timeoutMs } : {}),
		offKey,
		...(entry.if ? { condition: entry.if } : {}),
		...(view.off !== undefined
			? {
					state: 'off' as const,
					why: {
						code:
							view.off === 'managed-only'
								? ('hooksManagedOnly' as const)
								: ('disableHooks' as const),
						text: 'A switch has the hooks plugins ship off.',
					},
				}
			: turnedOff
				? {
						state: 'off' as const,
						why: { code: 'turned-off' as const, text: 'You turned it off.' },
					}
				: { state: 'runs' as const }),
	}
}

export function openHooksList(
	host: HooksHost,
	report: HooksReport,
	list: Pick<HooksListState, 'notes' | 'live'>,
	selected = 0,
): void {
	const rows = listedHookRows(report, list.live, readHooksOff())
	const waiting = host.waiting?.().filter((entry) => entry.state === 'waiting') ?? []
	host.show({
		rows,
		selected: Math.max(0, Math.min(rows.length - 1, selected)),
		notes: list.notes,
		live: list.live,
		...(waiting.length > 0 ? { waiting } : {}),
	})
}

/** The entry `t` reviews for this row: one of the folder's that waits for a yes. */
export function waitingEntry(
	list: Pick<HooksListState, 'waiting'>,
	row: HookRow | undefined,
): JudgedProjectEntry | undefined {
	const approval = row && hookMark(row) === '[!]' ? row.approval : undefined
	if (!approval) return undefined
	return list.waiting?.find(
		(entry) => entry.key === approval.key && entry.fingerprint === approval.fingerprint,
	)
}

/** A key on the review of one waiting entry; null for a key that answers nothing. */
export function hookReviewKey(
	input: string,
	key: {
		readonly escape?: boolean
		readonly return?: boolean
		readonly ctrl?: boolean
		readonly meta?: boolean
		readonly super?: boolean
		readonly hyper?: boolean
		readonly eventType?: 'press' | 'repeat' | 'release'
	},
	interrupt: boolean,
	shownAt: { current: number | null },
	now: number,
): 'run' | 'off' | 'back' | null {
	if (interrupt || key.escape) return 'back'
	// A key already on its way when the question appeared answers nothing.
	if (!consentPress(shownAt, now)) return null
	// An editing chord is not the letter it is made with.
	if (key.ctrl || key.meta || key.super || key.hyper) return null
	if (key.eventType !== undefined && key.eventType !== 'press') return null
	const ch = input.toLowerCase()
	if (ch === 'y') return 'run'
	if (ch === 'x') return 'off'
	return ch === 'n' || key.return ? 'back' : null
}

/** Whether the same words run from a hook that is not the folder's: turning this one off leaves it. */
function runsElsewhere(rows: readonly HookRow[], row: HookRow): boolean {
	return rows.some(
		(each) => each !== row && !each.approval && each.offKey === row.offKey && each.state === 'runs',
	)
}

/** Record the person's answer from the review, and have the open session follow it. */
export function answerWaiting(
	host: HooksHost,
	rows: readonly HookRow[],
	row: HookRow,
	entry: JudgedProjectEntry,
	answer: 'run' | 'off',
): void {
	host.answer(answer, entry)
	if (row.offKey) host.apply(row.offKey, answer === 'off' && !runsElsewhere(rows, row))
}

/** Turn the row off or on. False when the key changes nothing on it. */
export function changeHook(host: HooksHost, rows: readonly HookRow[], row: HookRow): boolean {
	const approval = row.approval
	// The same words written in the person's own file are one hook in the session:
	// turning the folder's copy off leaves theirs running.
	const theirs = runsElsewhere(rows, row)
	if (hookMark(row) === '[!]' || hookFixed(row) !== undefined) return false
	const turnOn = row.why?.code === 'turned-off'
	if (approval) {
		host.answer(turnOn ? 'run' : 'off', approval)
		if (row.offKey) host.apply(row.offKey, !turnOn && !theirs)
	} else if (row.offKey) setHookOff(row.offKey, !turnOn)
	return true
}
