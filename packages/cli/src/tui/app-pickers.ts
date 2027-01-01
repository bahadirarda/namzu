/**
 * The choices App offers in a picker, built from what it knows: permission modes, reasoning effort,
 * memories and workflow runs.
 */

import type { ReasoningEffort } from '@namzu/sdk'

import type { SubagentActivity } from '../integrations/subagents/activity.js'
import { type WorkflowRunView, countAgents, runTokens } from '../integrations/workflows/view.js'
import {
	type ManagedMemory,
	memoryDescription,
	memoryLabel,
	memoryListChoices,
	recordedMemories,
} from '../memory/manage.js'
import {
	renderMemoryReport,
	renderStoredMemorySection,
	renderWaitingClaims,
} from '../memory/presentation.js'
import type { memoryHeadRows } from '../memory/screen-rows.js'
import { readMemory } from '../memory/store.js'
import { BYPASS_CONSENT_BODY, BYPASS_CONSENT_TITLE } from '../permissions/consent.js'
import {
	type ModeAvailability,
	type PermissionMode,
	permissionModeDescription,
	permissionModeLabel,
} from '../permissions/mode.js'
import type { ChoicePickerOption } from './ChoicePicker.js'
import { formatElapsed } from './LiveActivity.js'
import { wroteBy, wroteLineText, wroteOf } from './agent-tokens.js'
import { workflowAgentProgress } from './agent-transcript-rows.js'
import type { AgentSession } from './agent.js'
import type { ChoicePickerState } from './app-state.js'
import { HYPERMODE_ROW_LABEL, HYPERMODE_SUMMARY } from './hypermode.js'
import { explainFailure } from './plain-failure.js'
import { relativeStart } from './relative-start.js'
import { endWord } from './system-rows.js'
import { scriptText } from './terminal-display.js'
import { formatCompactCount } from './units.js'

/** A run that is not going and was not saved before resuming was possible can be picked up again. */
export function canResumeRun(run: WorkflowRunView): boolean {
	return run.status !== 'running' && run.resumable !== 'legacy'
}

/** `1 running, 2 finished`: the runs of the list, by whether they are still going. */
export function workflowRunsSubtitle(runs: readonly Pick<WorkflowRunView, 'status'>[]): string {
	const running = runs.filter((run) => run.status === 'running').length
	return `${running} running, ${runs.length - running} finished`
}

/** The `/workflows` list's own key hints: Enter opens a run, `x` stops one that is going. */
export function workflowRunsHints(
	canStop: boolean,
	canResume: boolean,
): { text: string; rank: number }[] {
	return [
		{ text: 'enter to view', rank: 5 },
		...(canStop ? [{ text: 'x to stop', rank: 3 }] : []),
		...(canResume ? [{ text: 'r to resume', rank: 3 }] : []),
		{ text: 'esc to close', rank: 4 },
	]
}

/** One `/workflows` row: the name, then how it stands, how many agents, when it began and how long it took. */
export function workflowRunOption(
	run: WorkflowRunView,
	agents: readonly SubagentActivity[] = [],
): ChoicePickerOption {
	const counts = countAgents(run)
	const tokens = runTokens(run)
	// What the agents wrote is known only for those still in this process; the
	// journal keeps the cumulative figure. Say the written number only when it
	// covers every agent that spent anything, so it is never an undercount.
	const members = agents.filter((agent) => agent.workflowRunId === run.runId)
	const wrote = wroteBy(members)
	const covered =
		wrote !== undefined &&
		run.agents.filter((agent) => agent.tokens > 0).length <=
			members.filter((agent) => wroteOf(agent) !== undefined).length
	// The word a finished run wears in the transcript, and the duration straight
	// after it, so a narrow row drops the tail rather than a number.
	const columns = [
		run.status === 'running' ? 'running' : endWord(run.status),
		formatElapsed((run.endedAt ?? Date.now()) - run.startedAt),
		workflowAgentProgress(counts),
		...(run.pass !== undefined && run.pass > 1
			? [`pass ${run.pass}, ${run.agents.filter((agent) => agent.cached).length} saved`]
			: []),
		// Otherwise the journal's cumulative usage (prompts sent again on every
		// request included) is all there is, and the list says what it is.
		...(covered
			? [wroteLineText(wrote) as string]
			: tokens > 0
				? [`${formatCompactCount(tokens)} tokens in all`]
				: []),
		relativeStart(run.startedAt),
	]
	return { label: scriptText(run.name, { maxCells: 48 }), description: columns.join(' · ') }
}

export function choicePickerSearchable(picker: ChoicePickerState): boolean {
	if (picker.kind === 'panel') return picker.panel.searchable === true
	return [
		'keymap',
		'command',
		'plugin',
		'review-branch',
		'review-commit',
		'account',
		'model-live',
		'denied-calls',
	].includes(picker.kind)
}

/** The text `/memory show` prints: curated files, then what the store holds. */
export async function memoryReport(
	session: AgentSession | null | undefined,
	cwd: string,
): Promise<{ readonly text: string; readonly failed?: true }> {
	const curated = renderMemoryReport(readMemory(undefined, cwd), { cwd })
	const stored = session?.storedMemoryIndex
	// Claims waiting for a small model are said once, at the end of the report.
	let waiting: string | undefined
	try {
		const held = await session?.memoryWaiting?.()
		if (held) waiting = renderWaitingClaims(held.count, held.reason)
	} catch {
		// A status line is never worth failing the report.
	}
	const withWaiting = (text: string): string => (waiting ? `${text}\n\n${waiting}` : text)
	if (!stored) return { text: withWaiting(curated) }
	try {
		const { directory, index, derived } = await stored()
		const section = renderStoredMemorySection(directory, index, derived)
		if (!section) return { text: withWaiting(curated) }
		return {
			text: withWaiting(
				curated.startsWith('No saved memory.') ? section : `${section}\n\n${curated}`,
			),
		}
	} catch (err) {
		return {
			text: explainFailure(err, `${curated}\n\nStored memories not loaded.`),
			failed: true,
		}
	}
}

export function pushMemoryReport(
	report: { readonly text: string; readonly failed?: true },
	push: (role: 'system', text: string) => unknown,
	pushError: (kind: 'error', text: string) => unknown,
): void {
	if (report.failed) pushError('error', report.text)
	else push('system', report.text)
}

export function memoryListPicker(
	owner: AgentSession,
	items: readonly ManagedMemory[],
	head?: ReturnType<typeof memoryHeadRows>,
): ChoicePickerState {
	const { values, options } = memoryListChoices(items, Date.now(), head)
	return {
		kind: 'memory',
		step: 'list',
		owner,
		items,
		title: 'Memory',
		notice: head
			? 'Select one to switch, edit, read or delete it'
			: 'Select one to read or delete it',
		values,
		options,
	}
}

export function memoryActionsPicker(
	owner: AgentSession,
	items: readonly ManagedMemory[],
	target: ManagedMemory,
): ChoicePickerState {
	return {
		kind: 'memory',
		step: 'actions',
		owner,
		items,
		target,
		title: memoryLabel(target),
		notice: memoryDescription(target),
		values: target.state ? ['show', 'restore', 'delete'] : ['show', 'delete'],
		options: [
			{ label: 'Show', description: 'Print the whole memory.' },
			...(target.state
				? [
						{
							label: 'Restore',
							description:
								target.state === 'set-aside'
									? 'Let Namzu recall it again.'
									: 'Make it active again so Namzu may recall it.',
						},
					]
				: []),
			{
				label: 'Delete',
				description: 'Remove it so Namzu does not recall it again.',
			},
		],
	}
}

export function memoryDeleteConfirm(
	owner: AgentSession,
	items: readonly ManagedMemory[],
	target: ManagedMemory,
): ChoicePickerState {
	return {
		kind: 'memory',
		step: 'confirm',
		owner,
		items,
		target,
		title: `Delete “${memoryLabel(target)}”?`,
		notice: memoryDescription(target),
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave it as it is.' },
			{
				label: 'Delete',
				description: 'Remove it so Namzu does not recall it again.',
			},
		],
	}
}

export function memoryAllConfirm(
	owner: AgentSession,
	items: readonly ManagedMemory[],
): ChoicePickerState {
	const count = items.length
	return {
		kind: 'memory',
		step: 'confirm-all',
		owner,
		items,
		title: count === 1 ? 'Delete the 1 memory?' : `Delete all ${count} memories?`,
		notice: 'Also those you or Namzu saved. MEMORY.md and USER.md stay.',
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave them as they are.' },
			{
				label: `Delete ${count}`,
				description: 'Remove every memory of this project so Namzu does not recall them again.',
			},
		],
	}
}

export function memoryRecordedConfirm(
	owner: AgentSession,
	items: readonly ManagedMemory[],
): ChoicePickerState {
	const count = recordedMemories(items).length
	return {
		kind: 'memory',
		step: 'confirm-recorded',
		owner,
		items,
		title:
			count === 1
				? 'Delete the memory recorded by a turn?'
				: `Delete all ${count} memories recorded by turns?`,
		notice: 'Memories you or Namzu saved stay.',
		values: ['keep', 'delete'],
		options: [
			{ label: 'Keep', description: 'Leave them as they are.' },
			{
				label: `Delete ${count}`,
				description: 'Remove every memory a turn recorded on its own.',
			},
		],
	}
}

/** Why bypass cannot be entered, in the words a person can act on. */
export const BYPASS_UNAVAILABLE_NOTICE =
	'Bypass mode is not available in this session. Start Namzu with --allow-dangerously-skip-permissions, or set permissions.allowBypassMode to true in your own config file, to use it, unless permissions.disableBypassMode is set.'

export const AUTO_UNAVAILABLE_NOTICE = 'Auto mode is not available in this session.'

/** Said when the turn ended because auto mode kept getting no verdict. */
export const AUTO_MODE_STOPPED_NOTICE =
	'Auto mode could not get a safety decision, so nothing was run and Namzu stopped. Send a message to try again, or press Shift+Tab to change the mode.'

/** The same, for a terminal that was in auto only by default: it goes back to asking. */
export const AUTO_MODE_DEFAULT_STOPPED_NOTICE =
	'Auto mode could not get a safety decision, so nothing was run and Namzu stopped. This terminal now asks before changes: send a message to carry on, or use /permissions auto to go back to auto mode.'

/** Said when a later session takes a terminal that is in its default out of auto. */
export const AUTO_MODE_DEFAULT_LEFT_NOTICE =
	'Auto mode cannot check actions with this model, so this terminal now asks before changes.'

/** Said when a later session puts a terminal that is in its default back in auto. */
export const AUTO_MODE_DEFAULT_RESUMED_NOTICE =
	'This model can check actions, so this terminal is in auto mode now.'

export function permissionPicker(
	mode: PermissionMode,
	more = false,
	availability: ModeAvailability = { bypass: true, auto: true },
	sandboxedShell = false,
): Extract<ChoicePickerState, { kind: 'permission-mode' }> {
	const current = mode
	const values = more
		? (['strict', 'rules'] as const)
		: (['prompt', 'accept-edits', 'plan', 'bypass', 'classify', 'more'] as const)
	const unavailable = (value: PermissionMode): string | undefined => {
		if (value === 'bypass' && !availability.bypass) return BYPASS_UNAVAILABLE_NOTICE
		if (value === 'classify' && !availability.auto) return AUTO_UNAVAILABLE_NOTICE
		return undefined
	}
	return {
		kind: 'permission-mode',
		title: more ? 'More permission options' : 'Permissions',
		notice: `Current: ${permissionModeLabel(current)} · this conversation`,
		values,
		options: values.map((value) => {
			if (value === 'more')
				return {
					label: 'More options',
					description: 'Preapproved-only mode and permission rules',
					current: current === 'strict',
				}
			if (value === 'rules')
				return {
					label: 'View rules',
					description: 'Show the permission rules in use',
				}
			const disabledReason = unavailable(value)
			return {
				label: permissionModeLabel(value),
				description: permissionModeDescription(value, { sandboxedShell }),
				current: value === current,
				...(disabledReason ? { disabledReason } : {}),
			}
		}),
	}
}

/** The one-time question before the first switch into bypass. */
export function bypassConsentPicker(
	announce: boolean,
): Extract<ChoicePickerState, { kind: 'bypass-consent' }> {
	return {
		kind: 'bypass-consent',
		title: BYPASS_CONSENT_TITLE,
		notice: BYPASS_CONSENT_BODY,
		announce,
		values: ['decline', 'accept'],
		options: [
			{ label: 'No, keep asking', description: 'Stay in the current mode.' },
			{
				label: 'Yes, bypass permissions',
				description: 'Remembered; you will not be asked again.',
			},
		],
	}
}

/**
 * The picker's sentinel for the hypermode row, below the rule.
 *
 * A plain string outside the `ReasoningEffort` union by construction — never
 * added to any model's published menu — so it can share the same picker
 * without ever being mistaken for a level `/effort <token>` could select.
 */
export const HYPERMODE_VALUE = 'hypermode' as const

/** Last entry of a low-to-high menu every provider publishes in that order; `undefined` when none is known. */
export function highestReasoningEffort(
	levels: readonly ReasoningEffort[] | undefined,
): ReasoningEffort | undefined {
	return levels && levels.length > 0 ? levels[levels.length - 1] : undefined
}

export function reasoningEffortPicker(
	session: AgentSession,
	current: ReasoningEffort | undefined,
	afterModelSelection = false,
	hypermodeOn = false,
	workflowsOff = false,
	saves = false,
): Extract<ChoicePickerState, { kind: 'reasoning-effort' }> | undefined {
	const levels = session.reasoningEffortLevels
	if (!session.hasProvider || levels === undefined) return undefined
	const effortValues: readonly (ReasoningEffort | undefined)[] = [undefined, ...levels]
	const values: readonly (ReasoningEffort | undefined | typeof HYPERMODE_VALUE)[] = [
		...effortValues,
		HYPERMODE_VALUE,
	]
	return {
		kind: 'reasoning-effort',
		hypermodePending: hypermodeOn,
		workflowsOff,
		saves,
		title: `Select Reasoning Level for ${session.modelSummary ?? 'current model'}`,
		...(afterModelSelection
			? {
					selectedSession: session,
					notice: 'Model selected. Esc keeps this model at its default effort.',
				}
			: {}),
		values,
		options: [
			...effortValues.map((effort) => ({
				label: effort ?? 'default',
				description: reasoningEffortDescription(effort),
				current: effort === current,
				default: effort === undefined,
			})),
			{
				// Below a rule, visually apart from the levels above: a session
				// setting, not a sixth level the provider published. The label
				// names the level it pins, then the mode.
				label: HYPERMODE_ROW_LABEL,
				description: workflowsOff
					? 'Off in Settings: dynamic workflows are off'
					: `${hypermodeOn ? 'On' : 'Off'} · ${HYPERMODE_SUMMARY}`,
				current: hypermodeOn,
				ruleBefore: true,
			},
		],
	}
}

/** The picker with its hypermode row redrawn for the state Enter would leave it in. */
export function withHypermodePending(
	picker: Extract<ChoicePickerState, { kind: 'reasoning-effort' }>,
	pending: boolean,
): Extract<ChoicePickerState, { kind: 'reasoning-effort' }> {
	const last = picker.options.length - 1
	return {
		...picker,
		hypermodePending: pending,
		hypermodeTabbed: true,
		options: picker.options.map((option, index) =>
			index === last
				? {
						...option,
						description: `${pending ? 'On' : 'Off'} · ${HYPERMODE_SUMMARY}`,
						current: pending,
					}
				: option,
		),
	}
}

export function reasoningEffortDescription(effort: ReasoningEffort | undefined): string {
	switch (effort) {
		case undefined:
			return 'Use the provider and model default'
		case 'none':
			return 'No deliberate reasoning where the model supports it'
		case 'minimal':
			return 'Fastest responses with minimal reasoning'
		case 'low':
			return 'Fast responses with light reasoning'
		case 'medium':
			return 'Balance speed and reasoning depth'
		case 'high':
			return 'Deeper reasoning for complex problems'
		case 'xhigh':
			return 'Very deep reasoning for hard problems'
		case 'max':
			return 'Maximum reasoning depth offered by this model'
		case 'ultra':
			return 'Highest reasoning setting, when the model supports it'
	}
}
